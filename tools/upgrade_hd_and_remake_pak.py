#!/usr/bin/env python3
"""
Upgrades port/assets/rich4.pak in-place with true upstream HD assets & missing remake content:
  1. All 15 Ghibli HD ground packs (ground/{0..7,100..104,106,107}/ghibli) -> POT 512x512 tiles
     (transforms classic 8 maps + Japan maps + Kabukicho dark wet neon night + Jiqing!)
  2. Missing remake art & SFX:
     - maps/remake/maker/pads/* (80 custom Song/Tang/Ming/Sea ground pads)
     - maps/remake/qingming/{moves,games,ui,dice,dock,magic,liangshan-flag}
     - maps/remake/changan/{moves,cock,dice,exam,magic,post,sfx}
     - maps/remake/nanjing/magic/*, maps/remake/maker/sea-games/*, maps/remake/events/*
  3. True HD sprites for ALL hd/Panel (109) + hd/Data (598) resources at Vita-native 1.5x HD
     density, re-packed with AtomicLocalityPacker (1px extruded bleed gutters + index.r4a)
  4. Pre-baked Kabukicho neon glow mask atlas (hd_ui/kb_neon_glow.png + .json) using upstream's
     exact kabukicho.ts neonMask() + giant video screen (1763) cyan screen mask
  5. Pre-baked procedural casino SFX OGGs (audio/effect/casino_*.ogg) matching casino-sfx.ts
"""
import concurrent.futures
import io
import json
import math
import os
import struct
import subprocess
import sys
import time
import wave
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

import build_vita_pak as bvp
import repack_pak_locality as rpl

SCRATCH = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch"
INDEX_PATH = os.path.join(SCRATCH, "apk_142_index.json")
CACHE_DIR = os.path.join(SCRATCH, "raw_assets")
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")

# Upstream ground.ts: DEFAULT_GROUND_STYLE = 'ghibli'; STALE_STYLES = Set([105])
GHIBLI_MAPS = [0, 1, 2, 3, 4, 5, 6, 7, 100, 101, 102, 103, 104, 106, 107]

REMAKE_ART_PREFIXES = (
    "maps/remake/maker/pads/",
    "maps/remake/qingming/moves/",
    "maps/remake/changan/moves/",
    "maps/remake/qingming/liangshan-flag.webp",
    "maps/remake/qingming/games/",
    "maps/remake/qingming/ui/",
    "maps/remake/qingming/dice/",
    "maps/remake/qingming/dock/",
    "maps/remake/qingming/magic/",
    "maps/remake/changan/cock/",
    "maps/remake/changan/dice/",
    "maps/remake/changan/exam/",
    "maps/remake/changan/magic/",
    "maps/remake/changan/post/",
    "maps/remake/changan/sfx/",
    "maps/remake/nanjing/magic/",
    "maps/remake/maker/sea-games/",
    "maps/remake/events/",
)

# Upstream kabukicho.ts:331-335 glowing resource IDs
KB_GLOW_PROPS = {2501, 2502, 2506, 2507, 2508, 2510}


def is_kb_glow_res(res_id: int) -> bool:
    return (
        (1751 <= res_id <= 1767)
        or (1771 <= res_id <= 1800)
        or (1811 <= res_id <= 1874)
        or (res_id in KB_GLOW_PROPS)
    )


def has_meaningful_alpha(im: Image.Image) -> bool:
    if im.mode not in ("RGBA", "LA", "PA"):
        return False
    a = np.asarray(im.split()[-1], dtype=np.uint8)
    return bool(np.any(a < 250))


def convert_remake_image(src_path: str, rel: str) -> tuple[str, bytes]:
    """Converts a remake .webp/.png into Vita-optimal PNG (alpha) or JPEG-in-.png (opaque RGB565 fast decode)."""
    im = Image.open(src_path)
    out_rel = rel[:-5] + ".png" if rel.endswith(".webp") else rel
    is_pad = rel.startswith("maps/remake/maker/pads/")
    is_event = rel.startswith("maps/remake/events/")
    is_move = "/moves/" in rel
    max_side = 256 if is_pad else (384 if is_event else 480)
    if max(im.width, im.height) > max_side:
        sc = max_side / max(im.width, im.height)
        nw = max(1, int(round(im.width * sc)))
        nh = max(1, int(round(im.height * sc)))
        if im.mode == "RGBA":
            im = bvp.resize_premul_lanczos(im, nw, nh)
        else:
            im = im.convert("RGB").resize((nw, nh), Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    if (is_event or is_move) and not has_meaningful_alpha(im):
        # r4_img.c dispatches by JPEG magic bytes (FF D8) -> NEON libjpeg-turbo RGB565 fast decode!
        im.convert("RGB").save(buf, format="JPEG", quality=87, optimize=True)
    elif not is_pad and not has_meaningful_alpha(im) and max(im.width, im.height) >= 240:
        im.convert("RGB").save(buf, format="JPEG", quality=88, optimize=True)
    else:
        im.convert("RGBA").save(buf, format="PNG", optimize=False, compress_level=6)
    return out_rel, buf.getvalue()


def build_ghibli_grounds(cache_dir: str, needed_metas: dict[str, bytes]) -> tuple[dict[str, bytes], set[str]]:
    """Stitches upstream ground/<id>/ghibli tiles and re-slices to Vita POT 512x512 RGB JPEGs."""
    updates: dict[str, bytes] = {}
    removals: set[str] = set()

    def build_one(mid: int):
        gdir = os.path.join(cache_dir, "ground", str(mid), "ghibli")
        man_p = os.path.join(gdir, "manifest.json")
        if not os.path.isfile(man_p):
            return mid, None, None
        man = json.load(open(man_p, "r", encoding="utf-8"))
        # Read existing worldSize from PAK meta if available
        meta_key = f"grounds/{mid}/meta.json"
        world_sz = 2304
        if meta_key in needed_metas:
            world_sz = int(json.loads(needed_metas[meta_key].decode("utf-8")).get("worldSize", 2304))
        elif "worldSize" in man:
            world_sz = int(man["worldSize"])
        elif "width" in man:
            world_sz = int(man["width"])

        # Detect tile grid (manifest usually has grid / cols / rows / tileSize, or infer from tile-r-c.webp / c_r)
        tile_files = sorted(f for f in os.listdir(gdir) if f.endswith((".webp", ".jpg", ".png")) and "preview" not in f)
        parsed = []
        for fn in tile_files:
            stem = os.path.splitext(fn)[0]
            # Supported patterns: t_r_c, r_c, tile-r-c, tile_r_c, x-y
            nums = [int(p) for p in stem.replace("-", "_").split("_") if p.isdigit()]
            if len(nums) >= 2:
                parsed.append((nums[-2], nums[-1], os.path.join(gdir, fn)))
        if not parsed:
            return mid, None, None

        # Check manifest layout (row-major vs col-major: upstream ground.ts uses tile-c-r or t_r_c — inspect manifest!)
        sample = Image.open(parsed[0][2]).convert("RGB")
        tw, th = sample.size
        max_a = max(x[0] for x in parsed) + 1
        max_b = max(x[1] for x in parsed) + 1
        # Check manifest keys to be 100% sure of axis ordering
        # Upstream ground.ts: `${base}/t_${c}_${r}.webp` or `${base}/${r}_${c}.webp`
        is_col_row = False
        pat = str(man.get("pattern", man.get("tilePattern", "")))
        if "{x}" in pat and "{y}" in pat and pat.index("{x}") < pat.index("{y}"):
            is_col_row = True
        elif "{c}" in pat and "{r}" in pat and pat.index("{c}") < pat.index("{r}"):
            is_col_row = True
        elif "files" in man and isinstance(man["files"], list) and man["files"] and isinstance(man["files"][0], list):
            # 2D matrix files[row][col]
            rows = len(man["files"])
            cols = len(man["files"][0])
            full = Image.new("RGB", (cols * tw, rows * th))
            for rr in range(rows):
                for cc in range(cols):
                    tp = os.path.join(gdir, man["files"][rr][cc])
                    if os.path.isfile(tp):
                        full.paste(Image.open(tp).convert("RGB"), (cc * tw, rr * th))
            parsed = []
        if parsed:
            # Verify via preview.webp if present! Compare stitched canvas vs preview.webp in BOTH (r,c) and (c,r)
            # so axis transposition is mathematically impossible!
            def stitch(swap_xy: bool) -> Image.Image:
                cols = max_a if swap_xy else max_b
                rows = max_b if swap_xy else max_a
                cv = Image.new("RGB", (cols * tw, rows * th))
                for a, b, fp in parsed:
                    c, r = (a, b) if swap_xy else (b, a)
                    cv.paste(Image.open(fp).convert("RGB"), (c * tw, r * th))
                return cv

            prev_p = next(
                (os.path.join(gdir, f) for f in ("preview.webp", "preview.jpg", "preview.png") if os.path.isfile(os.path.join(gdir, f))),
                None,
            )
            cv_rc = stitch(False)
            if prev_p:
                pv = np.asarray(Image.open(prev_p).convert("RGB").resize((128, 128), Image.Resampling.BILINEAR), dtype=np.float32)
                e_rc = float(np.mean(np.abs(np.asarray(cv_rc.resize((128, 128), Image.Resampling.BILINEAR), dtype=np.float32) - pv)))
                cv_cr = stitch(True)
                e_cr = float(np.mean(np.abs(np.asarray(cv_cr.resize((128, 128), Image.Resampling.BILINEAR), dtype=np.float32) - pv)))
                full = cv_cr if e_cr < e_rc else cv_rc
            else:
                full = stitch(True) if is_col_row else cv_rc

        # Slice to Vita POT 512x512 grid (4x4 = 2048px for <=2500 world, 6x6 = 3072px for >2500 world)
        grid = 6 if world_sz > 2500 else 4
        tile_px = 512
        full_px = grid * tile_px
        scaled = full.resize((full_px, full_px), Image.Resampling.LANCZOS)

        lupd = {}
        prev_buf = io.BytesIO()
        scaled.resize((256, 256), Image.Resampling.LANCZOS).save(prev_buf, format="JPEG", quality=88)
        lupd[f"grounds/{mid}/preview.jpg"] = prev_buf.getvalue()
        for rr in range(grid):
            for cc in range(grid):
                tile = scaled.crop((cc * tile_px, rr * tile_px, (cc + 1) * tile_px, (rr + 1) * tile_px))
                tbuf = io.BytesIO()
                tile.save(tbuf, format="JPEG", quality=88)
                lupd[f"grounds/{mid}/t_{rr}_{cc}.jpg"] = tbuf.getvalue()
        lupd[f"grounds/{mid}/meta.json"] = json.dumps({"worldSize": world_sz, "grid": grid, "tilePx": tile_px}).encode("utf-8")
        return mid, lupd, (full.size, grid)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for mid, lupd, info in ex.map(build_one, GHIBLI_MAPS):
            if lupd:
                updates.update(lupd)
                print(f"  [ghibli] map {mid:3d}: src={info[0]} -> {info[1]}x{info[1]} 512px POT tiles")
    return updates, removals


def bake_kb_neon_glow_atlas(aidx: dict, sheet_imgs: dict[int, Image.Image]) -> tuple[bytes, bytes]:
    """
    Pre-bakes upstream kabukicho.ts:396-425 neonMask() + 1763 giant video screen cyan mask
    into a single compact additive-premultiplied RGBA atlas (hd_ui/kb_neon_glow.png + .json).
    """
    masks: list[tuple[str, Image.Image]] = []

    for key in sorted(aidx.keys()):
        if not key.startswith("map/"):
            continue
        rid_s = key[4:]
        if not rid_s.isdigit():
            continue
        rid = int(rid_s)
        if not is_kb_glow_res(rid):
            continue
        frames = aidx[key]
        for fi, fr in enumerate(frames):
            if not fr:
                continue
            sid, px, py, pw, ph = fr[0], fr[1], fr[2], fr[3], fr[4]
            if sid not in sheet_imgs or pw < 4 or ph < 4:
                continue
            crop = sheet_imgs[sid].crop((px, py, px + pw, py + ph))
            hw = max(1, (pw + 1) // 2)
            hh = max(1, (ph + 1) // 2)
            small = crop.resize((hw, hh), Image.Resampling.BILINEAR)
            arr = np.asarray(small, dtype=np.float32)
            r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
            mx = np.maximum(np.maximum(r, g), b)
            mn = np.minimum(np.minimum(r, g), b)
            sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1.0), 0.0)
            k = np.where(
                a < 128.0,
                0.0,
                np.clip((mx - 170.0) / 60.0, 0.0, 1.0) * np.clip((sat - 0.35) / 0.3, 0.0, 1.0),
            )
            if float(np.max(k)) < 0.08:
                continue

            # Sharp neon pixels (RGB kept, alpha = a * k)
            sharp = np.zeros((hh, hw, 4), dtype=np.uint8)
            sharp[:, :, :3] = np.clip(arr[:, :, :3], 0, 255).astype(np.uint8)
            sharp[:, :, 3] = np.clip(a * k, 0, 255).astype(np.uint8)

            # Pad by 4px so Gaussian bloom halo never clips at frame edge!
            pad = 4
            pm_canvas = np.zeros((hh + pad * 2, hw + pad * 2, 4), dtype=np.float32)
            sa = sharp[:, :, 3:4].astype(np.float32) / 255.0
            pm_canvas[pad : pad + hh, pad : pad + hw, :3] = sharp[:, :, :3].astype(np.float32) * sa
            pm_canvas[pad : pad + hh, pad : pad + hw, 3:4] = sharp[:, :, 3:4].astype(np.float32)

            # Gaussian blur pass composited behind sharp mask (matching kabukicho.ts:418-423)
            blur_rad = max(1.5, pw / 120.0)
            pm_im = Image.fromarray(np.clip(pm_canvas, 0, 255).astype(np.uint8), mode="RGBA")
            blurred = np.asarray(pm_im.filter(ImageFilter.GaussianBlur(radius=blur_rad)), dtype=np.float32)
            # Combine blurred glow + sharp core (premultiplied RGB for Vita/SW additive (ONE, ONE)!)
            comb_rgb = np.clip(blurred[:, :, :3] * 1.15 + pm_canvas[:, :, :3] * 0.95, 0, 255)
            comb_a = np.clip(np.maximum(blurred[:, :, 3], pm_canvas[:, :, 3]), 0, 255)
            # Store premultiplied RGB with alpha=255 where luminous (or comb_a so tint alpha multiplies cleanly!)
            # Note: render_vita2d.c & render_sw.c multiply src RGB by tint_alpha in additive mode, so storing
            # premultiplied RGB in RGB channels (alpha = 255) gives exact additive bloom!
            out_arr = np.zeros_like(sharp, shape=(hh + pad * 2, hw + pad * 2, 4))
            out_arr[:, :, :3] = comb_rgb.astype(np.uint8)
            out_arr[:, :, 3] = np.where(np.max(comb_rgb, axis=2) > 2, 255, 0).astype(np.uint8)
            masks.append((f"{rid}:{fi}", Image.fromarray(out_arr, mode="RGBA"), pad / float(hw), pad / float(hh)))

            # Also bake 1763 Giant Video Screen cyan mask (kb-ambient.ts screenMask: a>200, b>190, g>170, r<150, b-r>80)
            if rid == 1763:
                sc_ok = (a > 200) & (b > 190) & (g > 170) & (r < 150) & ((b - r) > 80)
                if np.any(sc_ok):
                    sm = np.zeros((hh, hw, 4), dtype=np.uint8)
                    sm[sc_ok] = [255, 255, 255, 255]
                    masks.append((f"screen_{rid}:{fi}", Image.fromarray(sm, mode="RGBA"), 0.0, 0.0))

    # Shelf-pack into 1024xH POT texture (sorted tallest first)
    masks.sort(key=lambda x: (-x[1].height, -x[1].width))
    aw = 1024
    cx, cy, rh = 2, 2, 0
    placements = []
    for k, im, px_frac, py_frac in masks:
        if cx + im.width + 2 > aw:
            cx = 2
            cy += rh + 2
            rh = 0
        placements.append((k, im, cx, cy, px_frac, py_frac))
        cx += im.width + 2
        rh = max(rh, im.height)
    need_h = cy + rh + 2
    ah = 128
    while ah < need_h:
        ah *= 2
    atlas = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))
    meta = {"w": aw, "h": ah, "rects": {}}
    for k, im, x, y, pxf, pyf in placements:
        atlas.paste(im, (x, y))
        meta["rects"][k] = [x, y, im.width, im.height, round(pxf, 4), round(pyf, 4)]

    pbuf = io.BytesIO()
    atlas.save(pbuf, format="PNG", optimize=False, compress_level=6)
    jbytes = json.dumps(meta, separators=(",", ":")).encode("utf-8")
    print(f"  [kb_neon] Baked {len(placements)} Kabukicho neon masks into {aw}x{ah} ({len(pbuf.getvalue())/1024:.1f} KiB)")
    return pbuf.getvalue(), jbytes


def synthesize_casino_sfx(cache_dir: str) -> dict[str, bytes]:
    """Synthesizes all 9 upstream casino-sfx.ts procedural WebAudio clips as 44.1kHz Ogg Vorbis."""
    sr = 44100
    rng = np.random.default_rng(42)

    def biquad_sweep(noise_sig: np.ndarray, f0: float, f1: float, q: float, ftype: str) -> np.ndarray:
        n = len(noise_sig)
        out = np.zeros(n, dtype=np.float32)
        # Piecewise-constant 64-sample blocks for fast time-varying filter sweep
        blk = 64
        x1 = x2 = y1 = y2 = 0.0
        for s in range(0, n, blk):
            e = min(n, s + blk)
            t = (s + e) * 0.5 / max(1, n)
            freq = max(40.0, min(sr * 0.45, f0 * ((max(40.0, f1) / max(40.0, f0)) ** t)))
            w0 = 2.0 * math.pi * freq / sr
            cw = math.cos(w0)
            sw = math.sin(w0)
            alpha = sw / (2.0 * max(0.1, q))
            if ftype == "bandpass":
                b0, b1, b2 = alpha, 0.0, -alpha
                a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
            elif ftype == "highpass":
                b0, b1, b2 = (1.0 + cw) * 0.5, -(1.0 + cw), (1.0 + cw) * 0.5
                a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
            else:  # lowpass
                b0, b1, b2 = (1.0 - cw) * 0.5, 1.0 - cw, (1.0 - cw) * 0.5
                a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
            b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
            for i in range(s, e):
                x0 = float(noise_sig[i])
                y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
                x2 = x1; x1 = x0; y2 = y1; y1 = y0
                out[i] = y0
        return out

    def add_hiss(buf: np.ndarray, at: float, dur: float, vol: float, ftype: str, f0: float, f1: float = None, q: float = 1.0):
        if f1 is None:
            f1 = f0
        i0 = int(at * sr)
        n = max(1, int(dur * sr))
        if i0 + n > len(buf):
            n = max(0, len(buf) - i0)
        if n <= 0:
            return
        ns = rng.uniform(-1.0, 1.0, n).astype(np.float32)
        flt = biquad_sweep(ns, f0, f1, q, ftype)
        t = np.linspace(0.0, dur, n, dtype=np.float32)
        atk = min(0.01, dur / 4.0)
        env = np.where(
            t < atk,
            0.0001 * ((vol / 0.0001) ** (t / max(1e-5, atk))),
            vol * ((0.0001 / max(1e-5, vol)) ** ((t - atk) / max(1e-5, dur - atk))),
        )
        buf[i0 : i0 + n] += flt * env

    def add_tone(buf: np.ndarray, at: float, dur: float, vol: float, f0: float, f1: float = None, wtype: str = "sine"):
        if f1 is None:
            f1 = f0
        i0 = int(at * sr)
        n = max(1, int(dur * sr))
        if i0 + n > len(buf):
            n = max(0, len(buf) - i0)
        if n <= 0:
            return
        t = np.linspace(0.0, dur, n, dtype=np.float32)
        f1c = max(20.0, f1)
        if abs(f1c - f0) < 0.5:
            phase = 2.0 * math.pi * f0 * t
        else:
            k = math.log(f1c / max(20.0, f0)) / max(1e-5, dur)
            phase = 2.0 * math.pi * f0 * (np.exp(k * t) - 1.0) / k
        if wtype == "triangle":
            sig = (2.0 / math.pi) * np.arcsin(np.sin(phase))
        else:
            sig = np.sin(phase)
        atk = min(0.008, dur / 3.0)
        env = np.where(
            t < atk,
            0.0001 * ((vol / 0.0001) ** (t / max(1e-5, atk))),
            vol * ((0.0001 / max(1e-5, vol)) ** ((t - atk) / max(1e-5, dur - atk))),
        )
        buf[i0 : i0 + n] += (sig * env).astype(np.float32)

    clips: dict[str, np.ndarray] = {}

    b = np.zeros(int(0.28 * sr), dtype=np.float32)
    add_hiss(b, 0.0, 0.2, 0.9, "bandpass", 5200, 900, 1.6)
    add_hiss(b, 0.02, 0.16, 0.35, "highpass", 6000, 2500)
    add_hiss(b, 0.18, 0.05, 0.45, "bandpass", 1600, 1200, 1.0)
    clips["casino_deal"] = b

    b = np.zeros(int(0.10 * sr), dtype=np.float32)
    add_hiss(b, 0.0, 0.05, 0.35, "highpass", 2800, 5000)
    add_tone(b, 0.0, 0.04, 0.07, 900, 500, "triangle")
    clips["casino_flip"] = b

    b = np.zeros(int(0.45 * sr), dtype=np.float32)
    add_tone(b, 0.0, 0.22, 0.65, 120, 45)
    add_tone(b, 0.0, 0.12, 0.40, 220, 80, "triangle")
    add_hiss(b, 0.0, 0.09, 0.60, "bandpass", 1800, 900, 0.8)
    for i in range(6):
        add_tone(b, 0.06 + i * 0.038, 0.07, 0.10, 2600 + (i * 293) % 1600, 2400, "triangle")
    clips["casino_slam"] = b

    b = np.zeros(int(0.62 * sr), dtype=np.float32)
    add_hiss(b, 0.0, 0.42, 0.24, "bandpass", 900, 3200, 0.7)
    add_hiss(b, 0.38, 0.08, 0.18, "lowpass", 700)
    add_tone(b, 0.05, 0.50, 0.09, 330, 180, "sine")
    clips["casino_toss"] = b

    b = np.zeros(int(1.70 * sr), dtype=np.float32)
    n_beats = 4
    for i in range(n_beats):
        tt = 1.55 * (1.0 - (0.82 ** (i + 1))) / (1.0 - (0.82 ** n_beats))
        add_tone(b, tt, 0.12, 0.42, 70, 45)
        add_tone(b, tt + 0.11, 0.10, 0.28, 62, 42)
    clips["casino_squeeze"] = b

    b = np.zeros(int(0.55 * sr), dtype=np.float32)
    for i in range(8):
        add_tone(b, i * 0.048, 0.09, 0.14, 2200 + (i * 419) % 2200, 2000, "triangle")
    clips["casino_chips"] = b

    for big_flag, cname in ((False, "casino_win"), (True, "casino_win_big")):
        b = np.zeros(int((1.55 if big_flag else 0.90) * sr), dtype=np.float32)
        notes = [523, 659, 784, 1047, 1319, 1568, 2093] if big_flag else [659, 784, 1047, 1319]
        for i, f in enumerate(notes):
            add_tone(b, i * 0.07, 0.35, 0.22, f, f, "triangle")
            add_tone(b, i * 0.07, 0.25, 0.08, f * 2, f * 2, "sine")
        for i in range(14 if big_flag else 7):
            add_tone(b, 0.2 + i * 0.05, 0.12, 0.08, 3000 + (i * 521) % 3000, 4000, "sine")
        if big_flag:
            for f, v in ((262, 0.16), (392, 0.14), (523, 0.14)):
                add_tone(b, 0.5, 0.9, v, f, f, "triangle")
        clips[cname] = b

    b = np.zeros(int(0.95 * sr), dtype=np.float32)
    add_tone(b, 0.0, 0.35, 0.18, 392, 300, "triangle")
    add_tone(b, 0.30, 0.60, 0.18, 330, 200, "triangle")
    add_hiss(b, 0.05, 0.60, 0.08, "lowpass", 800, 300)
    clips["casino_lose"] = b

    sfx_dir = os.path.join(cache_dir, "_casino_sfx")
    os.makedirs(sfx_dir, exist_ok=True)
    out_files: dict[str, bytes] = {}
    for name, sig in clips.items():
        peak = float(np.max(np.abs(sig)))
        if peak > 0.92:
            sig = sig * (0.92 / peak)
        pcm = np.clip(sig * 32767.0, -32768, 32767).astype(np.int16)
        wav_p = os.path.join(sfx_dir, f"{name}.wav")
        ogg_p = os.path.join(sfx_dir, f"{name}.ogg")
        with wave.open(wav_p, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        w_wsl = "/mnt/c" + wav_p[2:].replace("\\", "/")
        o_wsl = "/mnt/c" + ogg_p[2:].replace("\\", "/")
        subprocess.run(
            ["wsl", "ffmpeg", "-y", "-v", "error", "-i", w_wsl, "-c:a", "libvorbis", "-q:a", "3", o_wsl],
            check=True,
        )
        out_files[f"audio/effect/{name}.ogg"] = open(ogg_p, "rb").read()
    print(f"  [casino_sfx] Synthesized & encoded {len(out_files)} OGG clips ({sum(len(v) for v in out_files.values())/1024:.1f} KiB)")
    return out_files


def transcode_changan_sfx(cache_dir: str) -> dict[str, bytes]:
    src_dir = os.path.join(cache_dir, "maps", "remake", "changan", "sfx")
    if not os.path.isdir(src_dir):
        return {}
    out_dir = os.path.join(cache_dir, "_changan_sfx_ogg")
    os.makedirs(out_dir, exist_ok=True)
    out: dict[str, bytes] = {}
    for fn in sorted(os.listdir(src_dir)):
        if not fn.endswith(".m4a"):
            continue
        stem = os.path.splitext(fn)[0]
        src_p = os.path.join(src_dir, fn)
        ogg_p = os.path.join(out_dir, f"{stem}.ogg")
        if not os.path.isfile(ogg_p):
            s_wsl = "/mnt/c" + src_p[2:].replace("\\", "/")
            o_wsl = "/mnt/c" + ogg_p[2:].replace("\\", "/")
            subprocess.run(
                ["wsl", "ffmpeg", "-y", "-v", "error", "-i", s_wsl, "-ar", "44100", "-ac", "1", "-c:a", "libvorbis", "-q:a", "3", o_wsl],
                check=True,
            )
        out[f"maps/remake/changan/sfx/{stem}.ogg"] = open(ogg_p, "rb").read()
    print(f"  [changan_sfx] Transcoded {len(out)} OGG clips ({sum(len(v) for v in out.values())/1024:.1f} KiB)")
    return out


def main():
    t0 = time.time()
    apk_idx = json.load(open(INDEX_PATH, "r", encoding="utf-8"))
    apk_url = apk_idx["url"]
    all_ents = apk_idx["entries"]

    # Read existing PAK directory & atlas index
    print(f"[upgrade] Reading {PAK_PATH} ...")
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1
        raw_ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        entry_meta = []
        for noff, nlen, doff, dsz in raw_ents:
            entry_meta.append((strs[noff : noff + nlen].decode("utf-8"), doff, dsz))

        needed = {}
        for name, doff, dsz in entry_meta:
            if (
                name.startswith("atlases/")
                or (name.startswith("grounds/") and name.endswith("/meta.json"))
                or (name.startswith("maps/") and name.endswith(".json"))
            ):
                f.seek(doff)
                needed[name] = f.read(dsz)

    old_aidx = json.loads(needed["atlases/index.json"].decode("utf-8"))
    hd_man = json.load(open(os.path.join(CACHE_DIR, "hd", "manifest-hd.json"), "r", encoding="utf-8"))["resources"]

    # Determine which hd/Data and hd/Panel keys to upgrade (all in old_aidx & hd_man, excluding already-HD keys)
    already_hd = set(bvp.HD_UI_DENSITY.keys()) | {f"Data/{i:04d}" for i in range(571, 601)}
    upgrade_hd_keys = set()
    upgrade_hd_prefixes = set()
    for k in old_aidx:
        if (k.startswith("Data/") or k.startswith("Panel/")) and k in hd_man and k not in already_hd:
            he = hd_man[k]
            if he.get("frames"):
                upgrade_hd_keys.add(k)
                upgrade_hd_prefixes.add(f"hd/{k}-{he['type']}/")

    ghibli_prefixes = tuple(f"ground/{m}/ghibli/" for m in GHIBLI_MAPS)

    # Phase 1: Select all needed APK entries & download missing ones via fast parallel HTTP Range requests
    wanted = []
    for e in all_ents:
        rel = e[0]
        if rel.startswith(ghibli_prefixes):
            wanted.append(e)
        elif rel.startswith(REMAKE_ART_PREFIXES):
            wanted.append(e)
        elif rel.startswith("hd/"):
            # Match prefix hd/<Arch>/<NNNN>-<TYPE>/
            p3 = "/".join(rel.split("/")[:3]) + "/"
            if p3 in upgrade_hd_prefixes:
                wanted.append(e)

    print(f"[upgrade] Phase 1: Ensuring {len(wanted)} upstream HD & remake assets are cached ({sum(e[2] for e in wanted)/1048576:.1f} MiB compressed)...")
    bvp.download_missing(wanted, apk_url, CACHE_DIR)
    print(f"[upgrade] Phase 1 complete in {time.time()-t0:.1f}s")

    updates: dict[str, bytes] = {}
    removals: set[str] = set()

    # Phase 2: Build all 15 Ghibli HD ground tile sets
    print("[upgrade] Phase 2: Stitching & slicing 15 Ghibli HD ground packs (512x512 POT)...")
    g_upd, g_rem = build_ghibli_grounds(CACHE_DIR, needed)
    updates.update(g_upd)
    removals.update(g_rem)

    # Phase 3: Convert all missing remake art & SFX
    print("[upgrade] Phase 3: Converting missing remake art (pads, moves, games, events)...")
    rem_img_jobs = []
    for e in wanted:
        rel = e[0]
        if rel.startswith(REMAKE_ART_PREFIXES) and rel.endswith((".webp", ".png")):
            src_p = os.path.join(CACHE_DIR, rel)
            if os.path.isfile(src_p):
                rem_img_jobs.append((src_p, rel))
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for out_rel, raw_b in ex.map(lambda x: convert_remake_image(x[0], x[1]), rem_img_jobs, chunksize=16):
            updates[out_rel] = raw_b
    print(f"  [remake] Converted {len(rem_img_jobs)} remake art assets ({sum(len(updates[k]) for k in updates if k.startswith('maps/remake/'))/1048576:.2f} MiB)")
    updates.update(transcode_changan_sfx(CACHE_DIR))
    updates.update(synthesize_casino_sfx(CACHE_DIR))

    # Phase 4: Decode existing sheets + upgrade all hd/Data & hd/Panel frames at Vita 1.5x HD density -> AtomicLocalityPacker!
    print(f"[upgrade] Phase 4: Upgrading {len(upgrade_hd_keys)} Data/Panel resources to 1.5x HD & repacking atomic sheets...")
    old_sheet_keys = sorted(k for k in needed if k.startswith("atlases/s_") and k.endswith(".png"))

    def decode_sheet(k: str):
        return int(k[10:-4]), Image.open(io.BytesIO(needed[k])).convert("RGBA")

    old_sheets: dict[int, Image.Image] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for sid, im in ex.map(decode_sheet, old_sheet_keys):
            old_sheets[sid] = im

    # Decode & resize all upgraded HD frames in parallel
    hd_tasks = []
    for k in sorted(upgrade_hd_keys):
        he = hd_man[k]
        dens = 1.5
        for fi, hf in enumerate(he["frames"]):
            p = os.path.join(CACHE_DIR, f"hd/{k}-{he['type']}/{hf['file']}")
            if os.path.isfile(p):
                hd_tasks.append((k, fi, p, hf["width"] / 4.0, hf["height"] / 4.0, hf["anchor_x"] / 4.0, hf["anchor_y"] / 4.0, dens))

    def decode_hd_one(task):
        k, fi, p, ow, oh, oax, oay, dens = task
        im = Image.open(p)
        tw = max(1, int(round(ow * dens)))
        th = max(1, int(round(oh * dens)))
        if tw >= im.width and th >= im.height:
            tw, th = im.width, im.height
            ex_d = im.width / ow if ow > 0 else 1.0
            ey_d = im.height / oh if oh > 0 else 1.0
        else:
            ex_d = tw / ow if ow > 0 else 1.0
            ey_d = th / oh if oh > 0 else 1.0
        cropped, tx, ty, cw, ch = bvp.trim_and_scale_rgba(im, tw, th)
        if cropped is None:
            return k, fi, None
        return k, fi, (
            cropped,
            round(cw / ex_d, 3),
            round(ch / ey_d, 3),
            round(oax - tx / ex_d, 3),
            round(oay - ty / ey_d, 3),
        )

    hd_decoded: dict[tuple[str, int], tuple] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for k, fi, res in ex.map(decode_hd_one, hd_tasks, chunksize=64):
            if res is not None:
                hd_decoded[(k, fi)] = res
    print(f"  [hd_sprites] Decoded & resized {len(hd_decoded)} HD frames in {time.time()-t0:.1f}s")

    # Pack everything using AtomicLocalityPacker (using virtual sid=-1 for upgraded HD frames)
    groups = rpl.classify_resources(needed, old_aidx)
    packer = rpl.AtomicLocalityPacker(max_side=1024, pad=2)
    new_aidx: dict[str, list] = {}

    # Extend pack_group support by injecting upgraded frames into a fast synthetic sheet table
    # Better: crop existing frames & pair with HD frames directly into ShelfSheet!
    for gname, keys in groups:
        res_items = []
        for k in keys:
            arr = old_aidx[k]
            if k in upgrade_hd_keys:
                he_len = len(hd_man[k]["frames"])
                n_len = max(len(arr), he_len)
                new_aidx[k] = [None] * n_len
                flist = []
                for fi in range(n_len):
                    hd_r = hd_decoded.get((k, fi))
                    if hd_r is not None:
                        cim, fow, foh, fax, fay = hd_r
                        flist.append((fi, cim, fow, foh, fax, fay))
                    elif fi < len(arr) and arr[fi] is not None:
                        sid, px, py, pw, ph, ow, oh, ax, ay = arr[fi]
                        if sid in old_sheets and pw > 0 and ph > 0:
                            cim = old_sheets[sid].crop((px, py, px + pw, py + ph))
                            flist.append((fi, cim, ow, oh, ax, ay))
                if flist:
                    res_items.append((k, flist))
            else:
                new_aidx[k] = [None] * len(arr)
                flist = []
                for fi, fr in enumerate(arr):
                    if fr is None:
                        continue
                    sid, px, py, pw, ph, ow, oh, ax, ay = fr
                    if sid in old_sheets and pw > 0 and ph > 0:
                        cim = old_sheets[sid].crop((px, py, px + pw, py + ph))
                        flist.append((fi, cim, ow, oh, ax, ay))
                if flist:
                    res_items.append((k, flist))

        # Pack group atomically (same rules as AtomicLocalityPacker.pack_group)
        if not res_items:
            continue
        all_items = [(k, it) for k, fl in res_items for it in fl]
        all_sorted = sorted(all_items, key=lambda x: (-x[1][1].height, -x[1][1].width, x[0], x[1][0]))
        probe = rpl.ShelfSheet(0, packer.max_side, packer.pad)
        fits_one, _ = probe.try_fit_dims([(it[1].width, it[1].height) for _, it in all_sorted])
        if fits_one:
            sh = packer._new_sheet()
            for k, (fi, cim, ow, oh, ax, ay) in all_sorted:
                sid_n, x, y, w, h = sh.place_image(cim)
                new_aidx[k][fi] = [sid_n, x, y, w, h, ow, oh, ax, ay]
            continue

        cur_sh = packer._new_sheet()
        for k, flist in res_items:
            fl_sorted = sorted(flist, key=lambda it: (-it[1].height, -it[1].width, it[0]))
            dims = [(it[1].width, it[1].height) for it in fl_sorted]
            ok_cur, _ = cur_sh.try_fit_dims(dims)
            if ok_cur:
                for fi, cim, ow, oh, ax, ay in fl_sorted:
                    sid_n, x, y, w, h = cur_sh.place_image(cim)
                    new_aidx[k][fi] = [sid_n, x, y, w, h, ow, oh, ax, ay]
                continue
            empty_probe = rpl.ShelfSheet(0, packer.max_side, packer.pad)
            ok_fresh, _ = empty_probe.try_fit_dims(dims)
            if ok_fresh:
                cur_sh = packer._new_sheet()
                for fi, cim, ow, oh, ax, ay in fl_sorted:
                    sid_n, x, y, w, h = cur_sh.place_image(cim)
                    new_aidx[k][fi] = [sid_n, x, y, w, h, ow, oh, ax, ay]
            else:
                if cur_sh.items:
                    cur_sh = packer._new_sheet()
                for fi, cim, ow, oh, ax, ay in fl_sorted:
                    ok_one, _ = cur_sh.try_fit_dims([(cim.width, cim.height)])
                    if not ok_one:
                        cur_sh = packer._new_sheet()
                    sid_n, x, y, w, h = cur_sh.place_image(cim)
                    new_aidx[k][fi] = [sid_n, x, y, w, h, ow, oh, ax, ay]

    old_sheets.clear()
    hd_decoded.clear()

    # Phase 5: Bake Kabukicho Neon Glow Atlas directly from newly packed sheets (before compressing!)
    print(f"[upgrade] Phase 5: Rendering {len(packer.sheets)} atomic HD sheets & baking Kabukicho neon masks...")
    new_sheet_pngs: dict[int, bytes] = {}
    kb_sheet_sids = set()
    for k, frames in new_aidx.items():
        if k.startswith("map/") and k[4:].isdigit() and is_kb_glow_res(int(k[4:])):
            for fr in frames:
                if fr:
                    kb_sheet_sids.add(fr[0])

    kb_sheets_pil: dict[int, Image.Image] = {}

    def render_and_enc(sh):
        h = min(sh.max_side, max(8, ((sh.used_h + 7) // 8) * 8))
        canvas = Image.new("RGBA", (sh.max_side, h), (0, 0, 0, 0))
        for x, y, im in sh.items:
            w, ih = im.size
            canvas.paste(im, (x, y))
            if y > 0:
                canvas.paste(im.crop((0, 0, w, 1)), (x, y - 1))
            if y + ih < h:
                canvas.paste(im.crop((0, ih - 1, w, ih)), (x, y + ih))
            if x > 0:
                canvas.paste(im.crop((0, 0, 1, ih)), (x - 1, y))
            if x + w < sh.max_side:
                canvas.paste(im.crop((w - 1, 0, w, ih)), (x + w, y))
            if x > 0 and y > 0:
                canvas.putpixel((x - 1, y - 1), im.getpixel((0, 0)))
            if x + w < sh.max_side and y > 0:
                canvas.putpixel((x + w, y - 1), im.getpixel((w - 1, 0)))
            if x > 0 and y + ih < h:
                canvas.putpixel((x - 1, y + ih), im.getpixel((0, ih - 1)))
            if x + w < sh.max_side and y + ih < h:
                canvas.putpixel((x + w, y + ih), im.getpixel((w - 1, ih - 1)))
        buf = io.BytesIO()
        canvas.save(buf, format="PNG", optimize=False, compress_level=6)
        keep_pil = canvas if sh.sid in kb_sheet_sids else None
        sh.items.clear()
        return sh.sid, buf.getvalue(), keep_pil

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for sid, pbytes, kpil in ex.map(render_and_enc, packer.sheets):
            new_sheet_pngs[sid] = pbytes
            if kpil is not None:
                kb_sheets_pil[sid] = kpil

    kb_png, kb_json = bake_kb_neon_glow_atlas(new_aidx, kb_sheets_pil)
    kb_sheets_pil.clear()
    updates["hd_ui/kb_neon_glow.png"] = kb_png
    updates["hd_ui/kb_neon_glow.json"] = kb_json

    removals.update(old_sheet_keys)
    for sid, pbytes in new_sheet_pngs.items():
        k = f"atlases/s_{sid}.png"
        updates[k] = pbytes
        removals.discard(k)
    updates["atlases/index.json"] = json.dumps(new_aidx, separators=(",", ":")).encode("utf-8")
    updates["atlases/index.r4a"] = rpl.build_atlas_index_r4a(new_aidx)

    # Phase 6: Write upgraded PAK atomically
    keep = [(nm, doff, dsz) for (nm, doff, dsz) in entry_meta if nm not in updates and nm not in removals]
    all_names = sorted([nm for nm, _, _ in keep] + list(updates.keys()))
    str_pool = bytearray()
    name_meta = {}
    for nm in all_names:
        b = nm.encode("utf-8")
        name_meta[nm] = (len(str_pool), len(b))
        str_pool += b + b"\x00"

    new_count = len(all_names)
    new_str_sz = len(str_pool)
    data_start = (16 + new_count * 16 + new_str_sz + 15) & ~15
    old_map = {nm: (doff, dsz) for nm, doff, dsz in keep}
    tmp_pak = PAK_PATH + ".upgrade.tmp"

    print(f"[upgrade] Phase 6: Writing {tmp_pak} ({new_count} files, {len(new_sheet_pngs)} atomic HD sheets)...")
    with open(PAK_PATH, "rb") as src, open(tmp_pak, "wb") as dst:
        dst.write(b"\x00" * data_start)
        final_ents = []
        cur_off = data_start
        for nm in all_names:
            noff, nlen = name_meta[nm]
            if nm in updates:
                data = updates[nm]
            else:
                doff, dsz = old_map[nm]
                src.seek(doff)
                data = src.read(dsz)
            dst.write(data)
            dsz = len(data)
            pad = (16 - (dsz & 15)) & 15
            if pad:
                dst.write(b"\x00" * pad)
            final_ents.append((noff, nlen, cur_off, dsz))
            cur_off += dsz + pad
        dst.seek(0)
        dst.write(struct.pack("<4s3I", b"R4PK", 1, new_count, new_str_sz))
        for ent in final_ents:
            dst.write(struct.pack("<4I", *ent))
        dst.write(str_pool)

    os.replace(tmp_pak, PAK_PATH)
    print(f"[upgrade] SUCCESS! {PAK_PATH} ({os.path.getsize(PAK_PATH)/1048576:.2f} MiB, {new_count} files) in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
