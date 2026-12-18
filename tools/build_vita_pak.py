#!/usr/bin/env python3
"""
build_vita_pak.py -- Downloads needed v1.4.0 assets via coalesced parallel HTTP Range
requests from rich4-1.4.0.apk, converts & downscales them specifically for PS Vita
(960x544, SceGxm hardware batching + stb_vorbis/minimp3 fixed-point audio), and
packages everything into a single fast indexed binary archive: port/assets/rich4.pak.
"""
import concurrent.futures
import io
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zlib
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
APK_INDEX_CANDIDATES = [
    "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/apk_index.json",
    r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\apk_index.json",
]
CACHE_DIR_CANDIDATES = [
    "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/raw_assets",
    r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\raw_assets",
]
OUT_PAK = os.path.join(ROOT, "port", "assets", "rich4.pak")


def get_index_path() -> str:
    for p in APK_INDEX_CANDIDATES:
        if os.path.isfile(p):
            return p
    raise FileNotFoundError("apk_index.json not found")


def get_cache_dir() -> str:
    for p in CACHE_DIR_CANDIDATES:
        parent = os.path.dirname(p)
        if os.path.isdir(parent):
            os.makedirs(p, exist_ok=True)
            return p
    p = os.path.join(ROOT, ".asset_cache")
    os.makedirs(p, exist_ok=True)
    return p


HD_UI_PREFIXES = (
    "hd/Data/0001-SMP/",
    "hd/Data/0002-SMP/",
    "hd/Data/0517-SMP/",
    "hd/Panel/0000-SMP/",
    "hd/Panel/0001-SMP/",
    "hd/Panel/0002-SMP/",
    "hd/Panel/0003-SPR/",
    "hd/Panel/0004-FLC/",
    "hd/Panel/0005-FLC/",
    "hd/Panel/0006-FLC/",
    "hd/Panel/0007-SMP/",
    "hd/Panel/0011-SMP/",
    "hd/Panel/0066-SMP/",
    "hd/Panel/0067-SMP/",
    "hd/Panel/0068-SMP/",
    "hd/Panel/0069-SMP/",
    "hd/Panel/0070-SMP/",
    "hd/Panel/0071-SMP/",
)

HD_UI_DENSITY = {
    "Data/0001": 2.0,
    "Data/0002": 2.0,
    "Data/0517": 1.5,
    "Panel/0000": 1.5,
    "Panel/0001": 2.0,
    "Panel/0002": 1.5,
    "Panel/0003": 1.5,
    "Panel/0004": 1.5,
    "Panel/0005": 1.5,
    "Panel/0006": 1.5,
    "Panel/0007": 2.0,
    "Panel/0011": 2.0,
    "Panel/0066": 1.1,
    "Panel/0067": 1.5,
    "Panel/0068": 1.5,
    "Panel/0069": 1.5,
    "Panel/0070": 1.5,
    "Panel/0071": 1.5,
}


def want_entry(rel: str) -> bool:
    # Skip web bundles, fonts, and huge 4K ground style packs
    if "/" not in rel:
        return False
    if rel.startswith("ground/"):
        return False
    # Core manifests & classic maps
    if rel.startswith("maps/") and not rel.startswith("maps/remake/"):
        return True
    # All original sprites (Data, map, Panel)
    if rel.startswith("orig/"):
        return True
    # HD manifest + HD map buildings + HD redrawn UI sprites (Data/Panel) + HD classic cards (Data/0571..0600)
    if rel == "hd/manifest-hd.json" or rel.startswith("hd/map/") or rel.startswith(HD_UI_PREFIXES):
        return True
    if rel.startswith("hd/Data/0") and "-raw-" in rel:
        try:
            rid = int(rel.split("/")[2][:4])
            if 571 <= rid <= 600:
                return True
        except (ValueError, IndexError):
            pass
    # All audio (SFX, Voices, BGM/Themes)
    if rel.startswith("audio/"):
        return True
    # Remake maps & sprites (Tycoon 5 cities, RichMan City, Kabukicho, Jiqing, Chang'an, Qingming, Shengshi)
    if rel.startswith("maps/remake/"):
        parts = rel.split("/")
        # Root JSONs, ground PNG/WebPs, and map postcards
        if len(parts) == 3:
            return True
        sub = parts[2]
        if sub in (
            "sprites",
            "faces",
            "cards",
            "tools",
            "rewards",
            "stats",
            "title",
            "onway",
            "icbm",
            "cinema",
            "ranks",
            "kabukicho",
            "casino",
        ):
            return True
        if sub == "jiqing" and (len(parts) == 4 or (len(parts) >= 4 and parts[3] == "music")):
            return True
        if sub in ("changan", "qingming") and len(parts) >= 4 and parts[3] == "exam" and rel.endswith(".json"):
            return True
    return False


def resolve_redirect(url: str) -> str:
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.url


def download_missing(entries: list, apk_url: str, cache_dir: str):
    missing = []
    for rel, method, comp_sz, uncomp_sz, lh_off in entries:
        dst = os.path.join(cache_dir, rel)
        if not os.path.isfile(dst) or os.path.getsize(dst) != uncomp_sz:
            # Local header is 30 bytes + filename_len + extra_len (<= 256 bytes margin)
            est_end = lh_off + 30 + len(("assets/public/assets/" + rel).encode("utf-8")) + 128 + comp_sz
            missing.append((lh_off, est_end, rel, method, comp_sz, uncomp_sz))

    if not missing:
        print(f"[pak] All {len(entries)} raw asset files already cached!")
        return

    missing.sort(key=lambda x: x[0])
    # Coalesce adjacent byte ranges within 64 KB gap, up to 8 MB per HTTP Range request
    batches = []
    cur_start, cur_end, cur_items = missing[0][0], missing[0][1], [missing[0]]
    for item in missing[1:]:
        s, e = item[0], item[1]
        if s - cur_end <= 65536 and (max(cur_end, e) - cur_start) <= 8 * 1024 * 1024:
            cur_end = max(cur_end, e)
            cur_items.append(item)
        else:
            batches.append((cur_start, cur_end, cur_items))
            cur_start, cur_end, cur_items = s, e, [item]
    batches.append((cur_start, cur_end, cur_items))

    total_dl = sum(e - s for s, e, _ in batches)
    print(f"[pak] Downloading {len(missing)} files in {len(batches)} HTTP Range batches ({total_dl/1048576:.1f} MiB)...")

    cdn_url = resolve_redirect(apk_url)
    url_lock = threading.Lock()
    state = {"cdn": cdn_url, "done_batches": 0, "done_files": 0, "t0": time.time()}

    def fetch_batch(batch):
        b_start, b_end, items = batch
        for attempt in range(4):
            try:
                with url_lock:
                    u = state["cdn"]
                req = urllib.request.Request(u, headers={"Range": f"bytes={b_start}-{b_end}"})
                with urllib.request.urlopen(req, timeout=45) as resp:
                    buf = resp.read()
                break
            except Exception as exc:
                if attempt == 2:
                    try:
                        new_u = resolve_redirect(apk_url)
                        with url_lock:
                            state["cdn"] = new_u
                    except Exception:
                        pass
                if attempt == 3:
                    raise RuntimeError(f"Failed batch {b_start}-{b_end}: {exc}") from exc
                time.sleep(1.0 * (attempt + 1))

        for lh_off, _, rel, method, comp_sz, uncomp_sz in items:
            off = lh_off - b_start
            if buf[off : off + 4] != b"PK\x03\x04":
                raise RuntimeError(f"Bad ZIP local header at {lh_off} for {rel}")
            fn_len, ex_len = struct.unpack_from("<HH", buf, off + 26)
            data_off = off + 30 + fn_len + ex_len
            comp_data = buf[data_off : data_off + comp_sz]
            if method == 0:
                raw = comp_data
            elif method == 8:
                raw = zlib.decompress(comp_data, -15)
            else:
                raise RuntimeError(f"Unsupported ZIP method {method} for {rel}")
            dst = os.path.join(cache_dir, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, "wb") as f:
                f.write(raw)

        with url_lock:
            state["done_batches"] += 1
            state["done_files"] += len(items)
            db = state["done_batches"]
            if db % 10 == 0 or db == len(batches):
                dt = time.time() - state["t0"]
                print(f"[pak] Progress: {db}/{len(batches)} batches ({state['done_files']}/{len(missing)} files) in {dt:.1f}s")

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(fetch_batch, b) for b in batches]
        for fut in concurrent.futures.as_completed(futs):
            fut.result()


def key_out_flc(im: Image.Image) -> Image.Image:
    """Upstream sprites.ts keyOut(): FLC frames store palette index 0 (top-left pixel) as transparent key color.
    Uses vectorized NumPy to strip the key color (with WebP drift tolerance) and bleed adjacent opaque RGB
    into transparent fringe pixels so GPU bilinear filtering never shows a green/teal halo."""
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    arr = np.asarray(im, dtype=np.uint8)
    h, w, _ = arr.shape
    if w <= 0 or h <= 0 or arr[0, 0, 3] == 0:
        return im
    arr = arr.copy()
    r0, g0, b0 = int(arr[0, 0, 0]), int(arr[0, 0, 1]), int(arr[0, 0, 2])
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    a = arr[:, :, 3]
    dist = np.abs(r - r0) + np.abs(g - g0) + np.abs(b - b0)
    mask = (a > 0) & (dist <= 26)
    if g0 >= 220 and r0 <= 30 and b0 <= 30:
        mask |= (a > 0) & (g >= 210) & (r <= 50) & (b <= 50) & ((g - np.maximum(r, b)) >= 165)
    arr[mask, 3] = 0
    # 1-pass RGB bleed into transparent border pixels to prevent green/key bilinear fringing
    opaque = arr[:, :, 3] > 0
    if np.any(opaque) and not np.all(opaque):
        pad_rgb = np.pad(arr[:, :, :3].astype(np.uint16) * opaque[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="constant")
        pad_cnt = np.pad(opaque.astype(np.uint16), ((1, 1), (1, 1)), mode="constant")
        sr = np.zeros((h, w, 3), dtype=np.uint16)
        sc = np.zeros((h, w), dtype=np.uint16)
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                if dy == 1 and dx == 1:
                    continue
                sr += pad_rgb[dy:dy + h, dx:dx + w, :]
                sc += pad_cnt[dy:dy + h, dx:dx + w]
        trans = ~opaque
        fill = trans & (sc > 0)
        arr[fill, :3] = (sr[fill] // sc[fill, None]).astype(np.uint8)
        arr[trans & (sc == 0), :3] = 0
    return Image.fromarray(arr, mode="RGBA")


def resize_premul_lanczos(im: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """Premultiplied-alpha Lanczos resize so transparent edges never pick up dark or white fringes."""
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    nw = max(1, int(target_w))
    nh = max(1, int(target_h))
    if im.width == nw and im.height == nh:
        return im
    arr = np.asarray(im, dtype=np.float32)
    a = arr[:, :, 3:4] * (1.0 / 255.0)
    pm = np.zeros_like(arr)
    pm[:, :, :3] = arr[:, :, :3] * a
    pm[:, :, 3:4] = arr[:, :, 3:4]
    out = np.zeros((nh, nw, 4), dtype=np.float32)
    for c in range(4):
        ch = Image.fromarray(pm[:, :, c], mode="F").resize((nw, nh), Image.Resampling.LANCZOS)
        out[:, :, c] = np.clip(np.asarray(ch, dtype=np.float32), 0.0, 255.0)
    oa = out[:, :, 3:4]
    safe = oa > 1.0
    rgb = np.where(safe, np.clip(out[:, :, :3] * 255.0 / np.maximum(oa, 1.0), 0.0, 255.0), 0.0)
    res = np.concatenate([rgb, oa], axis=2)
    res_u8 = np.clip(np.rint(res), 0, 255).astype(np.uint8)
    res_u8[res_u8[:, :, 3] <= 2, 3] = 0
    return Image.fromarray(res_u8, mode="RGBA")


def defringe_and_bleed_rgba(arr: np.ndarray, passes: int = 2, defringe_white: bool = True) -> np.ndarray:
    """Removes white-matted semi-transparent outer fringes (where interior neighbors are darker)
    and bleeds opaque RGB into alpha=0 gutter pixels so SceGxm linear filtering never shows white/black halos."""
    out = arr.copy()
    h, w, _ = out.shape
    a = out[:, :, 3]
    if not np.any(a > 0) or np.all(a >= 250):
        return out

    # Step 1: Defringe white-matted semi-transparent boundary pixels next to alpha==0
    if defringe_white:
        zero = a == 0
        opaque = a >= 210
        if np.any(zero) and np.any(opaque):
            z_nb = np.zeros((h, w), dtype=bool)
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                y0, y1 = max(0, -dy), min(h, h - dy)
                x0, x1 = max(0, -dx), min(w, w - dx)
                z_nb[y0:y1, x0:x1] |= zero[y0 + dy : y1 + dy, x0 + dx : x1 + dx]

            # Average RGB of nearby opaque pixels (radius 2) to distinguish white halo from genuine white art
            pad_rgb = np.pad(out[:, :, :3].astype(np.uint32) * opaque[:, :, None], ((2, 2), (2, 2), (0, 0)), mode="constant")
            pad_cnt = np.pad(opaque.astype(np.uint32), ((2, 2), (2, 2)), mode="constant")
            sr = np.zeros((h, w, 3), dtype=np.uint32)
            sc = np.zeros((h, w), dtype=np.uint32)
            for dy in range(5):
                for dx in range(5):
                    if dy == 2 and dx == 2:
                        continue
                    sr += pad_rgb[dy : dy + h, dx : dx + w, :]
                    sc += pad_cnt[dy : dy + h, dx : dx + w]

            has_op = sc > 0
            avg_rgb = np.zeros((h, w, 3), dtype=np.uint8)
            avg_rgb[has_op] = (sr[has_op] // sc[has_op, None]).astype(np.uint8)
            avg_luma = (avg_rgb[:, :, 0].astype(np.int16) + avg_rgb[:, :, 1].astype(np.int16) + avg_rgb[:, :, 2].astype(np.int16)) // 3
            r = out[:, :, 0].astype(np.int16)
            g = out[:, :, 1].astype(np.int16)
            b = out[:, :, 2].astype(np.int16)
            px_luma = (r + g + b) // 3
            # Semi-transparent boundary pixel that is much brighter & whiter than its opaque interior -> white matte!
            is_pale = (r >= 190) & (g >= 190) & (b >= 190) & (np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b) <= 45)
            fix = (a > 0) & (a < 225) & z_nb & has_op & is_pale & (avg_luma < 175) & (px_luma - avg_luma >= 45)
            if np.any(fix):
                out[fix, :3] = avg_rgb[fix]

    # Step 2: Bleed opaque RGB into alpha==0 gutter pixels (prevents both white & black bilinear halos!)
    cur_rgb = out[:, :, :3].copy()
    cur_valid = a >= 180
    if not np.any(cur_valid):
        cur_valid = a > 16
    for _ in range(passes):
        pad_rgb = np.pad(cur_rgb.astype(np.uint16) * cur_valid[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="constant")
        pad_cnt = np.pad(cur_valid.astype(np.uint16), ((1, 1), (1, 1)), mode="constant")
        sr = np.zeros((h, w, 3), dtype=np.uint16)
        sc = np.zeros((h, w), dtype=np.uint16)
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                if dy == 1 and dx == 1:
                    continue
                sr += pad_rgb[dy : dy + h, dx : dx + w, :]
                sc += pad_cnt[dy : dy + h, dx : dx + w]
        fill = (~cur_valid) & (a == 0) & (sc > 0)
        if not np.any(fill):
            break
        cur_rgb[fill] = (sr[fill] // sc[fill, None]).astype(np.uint8)
        cur_valid = cur_valid | fill
    out[:, :, :3] = cur_rgb
    return out


def trim_and_scale_rgba(im: Image.Image, target_w: int, target_h: int):
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    if target_w > 0 and target_h > 0 and (im.width != target_w or im.height != target_h):
        im = resize_premul_lanczos(im, target_w, target_h)
    bbox = im.getbbox()
    if bbox is None:
        return None, 0, 0, 0, 0
    x0, y0, x1, y1 = bbox
    cropped = im.crop(bbox)
    arr = defringe_and_bleed_rgba(np.asarray(cropped, dtype=np.uint8), passes=2, defringe_white=True)
    return Image.fromarray(arr, mode="RGBA"), x0, y0, x1 - x0, y1 - y0


class AtlasPacker:
    """Packs trimmed RGBA frames into 1024x1024 PNG sprite sheets."""

    def __init__(self, max_side=1024):
        self.max_side = max_side
        self.sheets: list[Image.Image] = []
        self.cur_im: Image.Image | None = None
        self.cx = 1
        self.cy = 1
        self.row_h = 0

    def _new_sheet(self, min_w=1, min_h=1):
        w = max(self.max_side, (min_w + 7) & ~7)
        h = max(self.max_side, (min_h + 7) & ~7)
        self.cur_im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        self.sheets.append(self.cur_im)
        self.cx = 2
        self.cy = 2
        self.row_h = 0

    def add(self, im: Image.Image) -> tuple[int, int, int, int, int]:
        gw, gh = im.width, im.height
        if gw >= self.max_side - 2 or gh >= self.max_side - 2:
            # Dedicated oversized sheet
            s_im = Image.new("RGBA", (gw + 2, gh + 2), (0, 0, 0, 0))
            s_im.paste(im, (1, 1))
            self.sheets.append(s_im)
            # Keep previous current sheet active if it wasn't oversized
            return len(self.sheets) - 1, 1, 1, gw, gh

        if self.cur_im is None:
            self._new_sheet()
        if self.cx + gw + 2 > self.cur_im.width:
            self.cy += self.row_h + 2
            self.cx = 2
            self.row_h = 0
        if self.cy + gh + 2 > self.cur_im.height:
            self._new_sheet()

        px, py = self.cx, self.cy
        self.cur_im.paste(im, (px, py))
        self.cx += gw + 2
        if gh > self.row_h:
            self.row_h = gh
        return len(self.sheets) - 1, px, py, gw, gh

    def export_sheets(self) -> list[tuple[int, bytes]]:
        print(f"[pak] Encoding {len(self.sheets)} sprite atlas PNG sheets...")

        def enc_one(idx_im):
            idx, im = idx_im
            # Crop unused bottom rows of the sheet to save VRAM!
            bbox = im.getbbox()
            if bbox:
                used_h = min(im.height, max(8, ((bbox[3] + 8) & ~7)))
                if used_h < im.height:
                    im = im.crop((0, 0, im.width, used_h))
            buf = io.BytesIO()
            im.save(buf, format="PNG", optimize=False, compress_level=6)
            return idx, buf.getvalue()

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            return list(ex.map(enc_one, enumerate(self.sheets)))


def process_grounds(cache_dir: str, pak_files: dict[str, bytes]):
    maps_json = json.load(open(os.path.join(cache_dir, "maps/maps.json"), "r", encoding="utf-8"))
    ground_jobs = []
    for m in maps_json["maps"]:
        mid = m["id"]
        ground_jobs.append((str(mid), os.path.join(cache_dir, f"maps/map-{mid}.png"), 2304))

    remake_idx_path = os.path.join(cache_dir, "maps/remake/index.json")
    if os.path.isfile(remake_idx_path):
        remake_idx = json.load(open(remake_idx_path, "r", encoding="utf-8"))
        for m in remake_idx.get("maps", []):
            mid = m["id"]
            img_p = os.path.join(cache_dir, "maps", m["image"])
            data_p = os.path.join(cache_dir, "maps", m["data"])
            w_sz = 2304
            if os.path.isfile(data_p):
                raw_d = json.load(open(data_p, "r", encoding="utf-8"))
                w_sz = raw_d.get("width", 2304)
            if os.path.isfile(img_p):
                ground_jobs.append((str(mid), img_p, w_sz))

    print(f"[pak] Slicing {len(ground_jobs)} map grounds into 384x384 Vita GXM tiles...")
    for key, img_p, world_sz in ground_jobs:
        if not os.path.isfile(img_p):
            continue
        im = Image.open(img_p).convert("RGB")
        grid = 6 if world_sz > 2500 else 4
        tile_px = 384
        full_px = grid * tile_px
        scaled = im.resize((full_px, full_px), Image.Resampling.LANCZOS)

        # Minimap & fallback 256x256 preview
        prev = im.resize((256, 256), Image.Resampling.BILINEAR)
        pbuf = io.BytesIO()
        prev.save(pbuf, format="JPEG", quality=85)
        pak_files[f"grounds/{key}/preview.jpg"] = pbuf.getvalue()

        for r in range(grid):
            for c in range(grid):
                tile = scaled.crop((c * tile_px, r * tile_px, (c + 1) * tile_px, (r + 1) * tile_px))
                tbuf = io.BytesIO()
                tile.save(tbuf, format="JPEG", quality=88)
                pak_files[f"grounds/{key}/t_{r}_{c}.jpg"] = tbuf.getvalue()

        meta = {"worldSize": world_sz, "grid": grid, "tilePx": tile_px}
        pak_files[f"grounds/{key}/meta.json"] = json.dumps(meta).encode("utf-8")


def process_sprites(cache_dir: str, pak_files: dict[str, bytes]):
    orig_man = json.load(open(os.path.join(cache_dir, "orig/manifest.json"), "r", encoding="utf-8"))
    hd_man_p = os.path.join(cache_dir, "hd/manifest-hd.json")
    hd_res = json.load(open(hd_man_p, "r", encoding="utf-8")).get("resources", {}) if os.path.isfile(hd_man_p) else {}
    orig_ext = orig_man.get("ext", "webp")

    # Collect unified resource frame specs: key -> list of (img_path, orig_w, orig_h, orig_ax, orig_ay, density)
    resources: dict[str, list] = {}
    whole_pics: dict[str, tuple[str, float, float]] = {}

    for arch_mkf, entries in orig_man.get("archives", {}).items():
        arch = arch_mkf.replace(".mkf", "")
        if arch not in ("Data", "map", "Panel"):
            continue
        for e in entries:
            rid = e["id"]
            key = f"{arch}/{rid:04d}"
            # Prefer HD map buildings & HD redrawn UI sprites when available in hd/
            use_hd = (arch == "map") or (key in HD_UI_DENSITY)
            if use_hd and key in hd_res and hd_res[key].get("frames"):
                he = hd_res[key]
                dens = HD_UI_DENSITY.get(key, 1.5)
                flist = []
                ok_all = True
                for f_idx, hf in enumerate(he["frames"]):
                    p = os.path.join(cache_dir, f"hd/{key}-{he['type']}/{hf['file']}")
                    if not os.path.isfile(p):
                        ok_all = False
                        break
                    # Data/0001 frame 0 (title bg) is exported as standalone hd_ui/title_bg.jpg so it stays crisp 960x720
                    # without inflating an RGBA atlas sheet; store a small placeholder or skip oversize in atlas
                    f_dens = 0.5 if (key == "Data/0001" and f_idx == 0) else dens
                    flist.append((p, hf["width"] / 4.0, hf["height"] / 4.0, hf["anchor_x"] / 4.0, hf["anchor_y"] / 4.0, f_dens, False))
                if ok_all and flist:
                    resources[key] = flist
                    continue

            if e.get("file") and not e.get("frames"):
                fn = e["file"]
                if orig_ext == "webp" and fn.endswith(".png"):
                    fn = fn[:-4] + ".webp"
                p = os.path.join(cache_dir, f"orig/{arch}/{fn}")
                # Prefer clean HD card illustrations for Data/0571..0600 (also fixes corrupted orig/Data/0584 Stay card!)
                if arch == "Data" and 571 <= rid <= 600:
                    hd_card = os.path.join(cache_dir, f"hd/Data/{rid:04d}-raw-660x1024.webp")
                    if os.path.isfile(hd_card):
                        p = hd_card
                if os.path.isfile(p):
                    whole_pics[key] = (p, float(e.get("width", 0)), float(e.get("height", 0)))
                continue

            if e.get("frames"):
                flist = []
                for f in e["frames"]:
                    fn = f.get("file")
                    if not fn:
                        flist.append(None)
                        continue
                    if orig_ext == "webp" and fn.endswith(".png"):
                        fn = fn[:-4] + ".webp"
                    p = os.path.join(cache_dir, f"orig/{arch}/{fn}")
                    if os.path.isfile(p):
                        flist.append((p, float(f["width"]), float(f["height"]), float(f["anchor_x"]), float(f["anchor_y"]), 1.0, False))
                    else:
                        flist.append(None)
                if any(x is not None for x in flist):
                    resources[key] = flist
            elif e.get("frames_dir") and e.get("frame_count"):
                flist = []
                is_flc = e.get("type") == "FLC"
                for i in range(e["frame_count"]):
                    p = os.path.join(cache_dir, f"orig/{arch}/{e['frames_dir']}/frame-{i:03d}.{orig_ext}")
                    if os.path.isfile(p):
                        # FLC animations use top-left anchor (0, 0) and palette index 0 chroma-key (upstream sprites.ts:300)
                        flist.append((p, 0.0, 0.0, 0.0, 0.0, 1.0, is_flc))
                    else:
                        flist.append(None)
                if any(x is not None for x in flist):
                    resources[key] = flist

    # Remake map custom sprites (maps/remake/*.json "sprites" + maps/remake/sprites/*/frames.json)
    remake_spr_root = os.path.join(cache_dir, "maps/remake/sprites")
    if os.path.isdir(remake_spr_root):
        for dname in sorted(os.listdir(remake_spr_root)):
            fj = os.path.join(remake_spr_root, dname, "frames.json")
            if not os.path.isfile(fj):
                continue
            jdata = json.load(open(fj, "r", encoding="utf-8"))
            frames = jdata if isinstance(jdata, list) else jdata.get("frames", [])
            key = f"map/{int(dname):04d}" if dname.isdigit() else f"remake/{dname}"
            if key in resources:
                continue
            flist = []
            for hf in frames:
                p = os.path.join(remake_spr_root, dname, hf["file"])
                if os.path.isfile(p):
                    flist.append((p, hf["width"] / 4.0, hf["height"] / 4.0, hf["anchor_x"] / 4.0, hf["anchor_y"] / 4.0, 1.35))
                else:
                    flist.append(None)
            if any(x is not None for x in flist):
                resources[key] = flist

    # Also register any inline sprites declared in remake/*.json
    remake_idx_path = os.path.join(cache_dir, "maps/remake/index.json")
    if os.path.isfile(remake_idx_path):
        remake_idx = json.load(open(remake_idx_path, "r", encoding="utf-8"))
        for m in remake_idx.get("maps", []):
            dp = os.path.join(cache_dir, "maps", m["data"])
            if not os.path.isfile(dp):
                continue
            mraw = json.load(open(dp, "r", encoding="utf-8"))
            for key, s in (mraw.get("sprites") or {}).items():
                if key in resources:
                    continue
                flist = []
                for hf in s.get("frames", []):
                    p = os.path.join(cache_dir, "maps", s["dir"], hf["file"])
                    if os.path.isfile(p):
                        flist.append((p, hf["width"] / 4.0, hf["height"] / 4.0, hf["anchor_x"] / 4.0, hf["anchor_y"] / 4.0, 1.35))
                    else:
                        flist.append(None)
                if any(x is not None for x in flist):
                    resources[key] = flist

    print(f"[pak] Packing {len(resources)} multi-frame sprite resources + {len(whole_pics)} single pictures into 1024x1024 atlases...")
    packer = AtlasPacker(max_side=1024)
    atlas_index: dict[str, list] = {}

    # Sort keys so Panel, map, Data, remake stay tightly grouped in shared atlases!
    def sort_key(k: str):
        if k.startswith("Panel/"):
            return (0, k)
        if k.startswith("map/"):
            return (1, k)
        if k.startswith("Data/"):
            return (2, k)
        return (3, k)

    # Decode & trim in parallel first
    decode_tasks = []
    for key in sorted(resources.keys(), key=sort_key):
        for f_idx, spec in enumerate(resources[key]):
            if spec is not None:
                decode_tasks.append((key, f_idx, spec))

    decoded_results = {}

    def decode_one(task):
        key, f_idx, spec = task
        p, ow, oh, oax, oay, dens = spec[:6]
        is_flc = spec[6] if len(spec) > 6 else False
        im = Image.open(p)
        if is_flc:
            im = key_out_flc(im)
        if ow <= 0 or oh <= 0:
            ow, oh = float(im.width), float(im.height)
            oax, oay = (0.0, 0.0) if is_flc else (ow * 0.5, oh * 0.5)
        tw = max(1, int(round(ow * dens)))
        th = max(1, int(round(oh * dens)))
        # Never upscale beyond what the source file holds
        if tw >= im.width and th >= im.height:
            tw, th = im.width, im.height
            eff_dens_x = im.width / ow if ow > 0 else 1.0
            eff_dens_y = im.height / oh if oh > 0 else 1.0
        else:
            eff_dens_x = tw / ow if ow > 0 else 1.0
            eff_dens_y = th / oh if oh > 0 else 1.0
        cropped, tx, ty, cw, ch = trim_and_scale_rgba(im, tw, th)
        if cropped is None:
            return key, f_idx, None
        final_ow = round(cw / eff_dens_x, 3)
        final_oh = round(ch / eff_dens_y, 3)
        final_ax = round(oax - tx / eff_dens_x, 3)
        final_ay = round(oay - ty / eff_dens_y, 3)
        return key, f_idx, (cropped, final_ow, final_oh, final_ax, final_ay)

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for key, f_idx, res in ex.map(decode_one, decode_tasks, chunksize=64):
            decoded_results[(key, f_idx)] = res

    for key in sorted(resources.keys(), key=sort_key):
        specs = resources[key]
        out_frames = []
        for f_idx in range(len(specs)):
            res = decoded_results.get((key, f_idx))
            if res is None:
                out_frames.append(None)
            else:
                cropped, fow, foh, fax, fay = res
                sid, px, py, pw, ph = packer.add(cropped)
                out_frames.append([sid, px, py, pw, ph, fow, foh, fax, fay])
        atlas_index[key] = out_frames

    # Pack whole pictures (card illustrations, holiday photos) too!
    for key, (p, ow, oh) in sorted(whole_pics.items()):
        im = Image.open(p).convert("RGBA")
        if ow <= 0 or oh <= 0:
            ow, oh = float(im.width), float(im.height)
        # Keep classic card textures at canonical 165x256 (matching orig/Data/0571..0600 & atlas density)
        # and cap other photos at 320px for Vita UI panels
        if key.startswith("Data/") and ow == 165.0 and oh == 256.0:
            tw, th = 165, 256
        else:
            scale = min(1.0, 320.0 / max(im.width, im.height))
            tw = max(1, int(round(im.width * scale)))
            th = max(1, int(round(im.height * scale)))
        if im.width != tw or im.height != th:
            im = im.resize((tw, th), Image.Resampling.LANCZOS)
        sid, px, py, pw, ph = packer.add(im)
        atlas_index[key] = [[sid, px, py, pw, ph, ow, oh, 0.0, 0.0]]

    for sid, png_bytes in packer.export_sheets():
        pak_files[f"atlases/s_{sid}.png"] = png_bytes

    pak_files["atlases/index.json"] = json.dumps(atlas_index, separators=(",", ":")).encode("utf-8")
    print(f"[pak] Packed {len(atlas_index)} resources into {len(packer.sheets)} atlas sheets")


def process_ui_pics_and_json(cache_dir: str, pak_files: dict[str, bytes]):
    # Export full-resolution standalone HD Title Backdrop & News/Fate Boards for Vita 960x544
    title_src = os.path.join(cache_dir, "hd/Data/0001-SMP/frame-000.webp")
    if os.path.isfile(title_src):
        im = Image.open(title_src).convert("RGB").resize((960, 720), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=92)
        pak_files["hd_ui/title_bg.jpg"] = buf.getvalue()
    for nf_idx, nf_name in ((0, "news"), (1, "fate")):
        nf_src = os.path.join(cache_dir, f"hd/Panel/0066-SMP/frame-{nf_idx:03d}.webp")
        if os.path.isfile(nf_src):
            im = Image.open(nf_src).convert("RGBA").resize((462, 504), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, format="PNG", compress_level=6)
            pak_files[f"hd_ui/{nf_name}.png"] = buf.getvalue()

    # Copy JSON files
    for root_dir, _, files in os.walk(cache_dir):
        for fn in files:
            full = os.path.join(root_dir, fn)
            rel = os.path.relpath(full, cache_dir).replace("\\", "/")
            if fn.endswith(".json"):
                # Skip individual remake sprites frames.json (already merged into atlases/index.json)
                if rel.startswith("maps/remake/sprites/"):
                    continue
                pak_files[rel] = open(full, "rb").read()

    # Convert standalone thumbnails, postcards, faces, remake cards/tools/rewards/icons to PNG/JPG
    pic_prefixes = (
        "maps/thumb-",
        "maps/remake/orig-",
        "maps/remake/faces/",
        "maps/remake/cards/",
        "maps/remake/tools/",
        "maps/remake/rewards/",
        "maps/remake/stats/",
        "maps/remake/title/",
        "maps/remake/onway/",
        "maps/remake/icbm/",
        "maps/remake/ranks/",
        "maps/remake/kabukicho/",
        "maps/remake/casino/",
    )
    for root_dir, _, files in os.walk(cache_dir):
        for fn in files:
            if not (fn.endswith(".webp") or fn.endswith(".png")):
                continue
            full = os.path.join(root_dir, fn)
            rel = os.path.relpath(full, cache_dir).replace("\\", "/")
            is_postcard = rel.startswith("maps/remake/") and rel.endswith("-postcard.webp")
            if not is_postcard and not any(rel.startswith(pfx) for pfx in pic_prefixes):
                continue
            im = Image.open(full)
            max_dim = 360 if is_postcard or "thumb-" in rel else 480
            if max(im.width, im.height) > max_dim:
                sc = max_dim / max(im.width, im.height)
                im = im.resize((max(1, int(im.width * sc)), max(1, int(im.height * sc))), Image.Resampling.LANCZOS)
            out_rel = rel.rsplit(".", 1)[0] + (".jpg" if is_postcard or "thumb-" in rel else ".png")
            buf = io.BytesIO()
            if out_rel.endswith(".jpg"):
                im.convert("RGB").save(buf, format="JPEG", quality=86)
            else:
                im.convert("RGBA").save(buf, format="PNG", compress_level=6)
            pak_files[out_rel] = buf.getvalue()

    # Bundle custom PS Vita controller button icons & true SDF circular portrait atlases
    for fn in ("vita_icons.png", "vita_icons.json", "circle_faces.png", "circle_faces.json", "circle_exprs.png", "circle_exprs.json", "roundsq_faces.png", "roundsq_faces.json"):
        vp = os.path.join(ROOT, "port", "assets_src", fn)
        if os.path.isfile(vp):
            pak_files[f"hd_ui/{fn}"] = open(vp, "rb").read()


def process_audio(cache_dir: str, pak_files: dict[str, bytes]):
    m4a_files = []
    for root_dir, _, files in os.walk(cache_dir):
        for fn in files:
            if fn.endswith(".m4a"):
                full = os.path.join(root_dir, fn)
                rel = os.path.relpath(full, cache_dir).replace("\\", "/")
                m4a_files.append((rel, full))

    print(f"[pak] Transcoding {len(m4a_files)} .m4a audio files via ffmpeg (Ogg Vorbis SFX/Voices + MP3 BGM)...")
    transcode_cache = os.path.join(cache_dir, "_vita_audio")
    os.makedirs(transcode_cache, exist_ok=True)

    def transcode_one(item):
        rel, full = item
        is_music = "/music/" in rel
        ext = ".mp3" if is_music else ".ogg"
        out_rel = rel[:-4] + ext
        cached_out = os.path.join(transcode_cache, out_rel)
        if os.path.isfile(cached_out) and os.path.getsize(cached_out) > 64:
            return out_rel, open(cached_out, "rb").read()
        os.makedirs(os.path.dirname(cached_out), exist_ok=True)
        if is_music:
            cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", full, "-vn", "-ar", "44100", "-ac", "2", "-c:a", "libmp3lame", "-q:a", "6", cached_out]
        else:
            cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", full, "-vn", "-ar", "22050", "-ac", "1", "-c:a", "libvorbis", "-q:a", "1", cached_out]
        subprocess.run(cmd, check=True)
        return out_rel, open(cached_out, "rb").read()

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for out_rel, data in ex.map(transcode_one, m4a_files):
            pak_files[out_rel] = data


def write_pak(pak_files: dict[str, bytes], out_path: str):
    keys = sorted(pak_files.keys())
    str_buf = bytearray()
    name_meta = []
    for k in keys:
        kb = k.encode("utf-8")
        name_meta.append((len(str_buf), len(kb)))
        str_buf.extend(kb)
        str_buf.append(0)

    header_sz = 16
    table_sz = len(keys) * 16
    data_start = (header_sz + table_sz + len(str_buf) + 7) & ~7

    cur_off = data_start
    entries_bin = bytearray()
    for i, k in enumerate(keys):
        noff, nlen = name_meta[i]
        blob = pak_files[k]
        entries_bin.extend(struct.pack("<4I", noff, nlen, cur_off, len(blob)))
        cur_off = (cur_off + len(blob) + 7) & ~7

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(b"R4PK")
        f.write(struct.pack("<3I", 1, len(keys), len(str_buf)))
        f.write(entries_bin)
        f.write(str_buf)
        pad0 = data_start - (header_sz + table_sz + len(str_buf))
        if pad0 > 0:
            f.write(b"\x00" * pad0)
        pos = data_start
        for k in keys:
            blob = pak_files[k]
            f.write(blob)
            pos += len(blob)
            aligned = (pos + 7) & ~7
            if aligned > pos:
                f.write(b"\x00" * (aligned - pos))
                pos = aligned

    print(f"[pak] Successfully wrote {out_path}: {len(keys)} entries, {os.path.getsize(out_path)/1048576:.2f} MiB")


def patch_icons_only(out_path: str):
    """Fast incremental patch: reads existing rich4.pak, inserts/updates hd_ui/vita_icons.* and rewrites."""
    with open(out_path, "rb") as f:
        data = f.read()
    magic, ver, count, str_sz = struct.unpack_from("<4s3I", data, 0)
    assert magic == b"R4PK" and ver == 1
    str_base = 16 + count * 16
    pak_files: dict[str, bytes] = {}
    for i in range(count):
        noff, nlen, doff, dlen = struct.unpack_from("<4I", data, 16 + i * 16)
        name = data[str_base + noff : str_base + noff + nlen].decode("utf-8")
        pak_files[name] = data[doff : doff + dlen]
    for fn in ("vita_icons.png", "vita_icons.json", "circle_faces.png", "circle_faces.json", "circle_exprs.png", "circle_exprs.json", "roundsq_faces.png", "roundsq_faces.json"):
        vp = os.path.join(ROOT, "port", "assets_src", fn)
        if not os.path.isfile(vp):
            raise FileNotFoundError(f"Missing {vp}; run tools/build_vita_icons.py and tools/build_circle_faces.py first")
        pak_files[f"hd_ui/{fn}"] = open(vp, "rb").read()
    write_pak(pak_files, out_path)


def patch_ui_edges(out_path: str):
    """Fast incremental PAK patcher: embeds regenerated vita_icons/circle_faces AND defringes + RGB-bleeds
    all UI sprite atlas sheets and standalone UI PNGs to eliminate white/black bilinear edge halos."""
    with open(out_path, "rb") as f:
        data = f.read()
    magic, ver, count, _ = struct.unpack_from("<4s3I", data, 0)
    assert magic == b"R4PK" and ver == 1
    str_base = 16 + count * 16
    pak_files: dict[str, bytes] = {}
    for i in range(count):
        noff, nlen, doff, dlen = struct.unpack_from("<4I", data, 16 + i * 16)
        name = data[str_base + noff : str_base + noff + nlen].decode("utf-8")
        pak_files[name] = data[doff : doff + dlen]

    # 1. Embed regenerated SDF icons & circular portrait atlases
    for fn in ("vita_icons.png", "vita_icons.json", "circle_faces.png", "circle_faces.json", "circle_exprs.png", "circle_exprs.json", "roundsq_faces.png", "roundsq_faces.json"):
        vp = os.path.join(ROOT, "port", "assets_src", fn)
        if os.path.isfile(vp):
            pak_files[f"hd_ui/{fn}"] = open(vp, "rb").read()

    # 2. Defringe white-matted boundaries + 2-pass opaque-RGB bleed across UI PNGs & Panel/Data atlas sheets
    ui_prefixes = (
        "maps/remake/ranks/",
        "maps/remake/title/",
        "maps/remake/tools/",
        "maps/remake/cards/",
        "maps/remake/faces/",
        "maps/remake/rewards/",
        "maps/remake/kabukicho/",
        "maps/remake/casino/",
    )
    targets = []
    for name in sorted(pak_files.keys()):
        if not name.endswith(".png"):
            continue
        if name.startswith("atlases/s_"):
            sid = int(name.split("s_")[1].split(".")[0])
            if sid <= 11:  # Panel/0000..0016 UI sheets (toolbar, HUD, GO!, dice, tools, wheels)
                targets.append(name)
        elif name in ("hd_ui/news.png", "hd_ui/fate.png") or any(name.startswith(p) for p in ui_prefixes):
            targets.append(name)

    print(f"[pak] Defringing & RGB-bleeding {len(targets)} UI PNGs/sheets in parallel...")

    def clean_one(name: str) -> tuple[str, bytes]:
        im = Image.open(io.BytesIO(pak_files[name])).convert("RGBA")
        arr = np.asarray(im, dtype=np.uint8)
        cleaned = defringe_and_bleed_rgba(arr, passes=2, defringe_white=True)
        buf = io.BytesIO()
        Image.fromarray(cleaned, mode="RGBA").save(buf, format="PNG", compress_level=6)
        return name, buf.getvalue()

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for name, blob in ex.map(clean_one, targets):
            pak_files[name] = blob

    write_pak(pak_files, out_path)


def patch_hd_cards(out_path: str):
    """Fast incremental PAK patcher: downloads clean hd/Data/0571..0600-raw-660x1024.webp
    (fixing corrupted orig/Data/0584 Stay card and unifying all 30 classic cards to crisp HD art)
    and patches their exact 165x256 slots in existing atlas sheets in rich4.pak."""
    idx_path = get_index_path()
    cache_dir = get_cache_dir()
    apk_idx = json.load(open(idx_path, "r", encoding="utf-8"))
    hd_card_entries = []
    for e in apk_idx["entries"]:
        rel = e[0]
        if rel.startswith("hd/Data/0") and "-raw-" in rel:
            try:
                rid = int(rel.split("/")[2][:4])
                if 571 <= rid <= 600:
                    hd_card_entries.append(e)
            except (ValueError, IndexError):
                pass
    assert len(hd_card_entries) == 30, f"Expected 30 HD card entries, got {len(hd_card_entries)}"
    download_missing(hd_card_entries, apk_idx["url"], cache_dir)

    with open(out_path, "rb") as f:
        data = f.read()
    magic, ver, count, _ = struct.unpack_from("<4s3I", data, 0)
    assert magic == b"R4PK" and ver == 1
    str_base = 16 + count * 16
    pak_files: dict[str, bytes] = {}
    for i in range(count):
        noff, nlen, doff, dlen = struct.unpack_from("<4I", data, 16 + i * 16)
        name = data[str_base + noff : str_base + noff + nlen].decode("utf-8")
        pak_files[name] = data[doff : doff + dlen]

    atlas_index = json.loads(pak_files["atlases/index.json"])
    sheets: dict[int, Image.Image] = {}
    patched = 0
    for rid in range(571, 601):
        key = f"Data/{rid:04d}"
        hd_path = os.path.join(cache_dir, f"hd/Data/{rid:04d}-raw-660x1024.webp")
        fr = atlas_index[key][0]
        sid, px, py, pw, ph = fr[0], fr[1], fr[2], fr[3], fr[4]
        if sid not in sheets:
            sheets[sid] = Image.open(io.BytesIO(pak_files[f"atlases/s_{sid}.png"])).convert("RGBA")
        card_im = Image.open(hd_path).convert("RGBA").resize((pw, ph), Image.Resampling.LANCZOS)
        sheets[sid].paste(card_im, (px, py))
        patched += 1

    for sid, sim in sheets.items():
        buf = io.BytesIO()
        sim.save(buf, format="PNG", optimize=False, compress_level=6)
        pak_files[f"atlases/s_{sid}.png"] = buf.getvalue()
        print(f"[pak] Patched atlases/s_{sid}.png ({len(buf.getvalue())/1024:.1f} KiB)")

    print(f"[pak] Upgraded {patched} classic cards (Data/0571..0600, including Stay card Data/0584) to crisp HD art")
    write_pak(pak_files, out_path)


def patch_exam_banks(out_path: str):
    """Fast incremental PAK patcher: downloads all 10 Tang & Song Imperial Exam JSON banks
    (maps/remake/changan/exam/tier1..5.json and maps/remake/qingming/exam/tier1..5.json)
    from apk_index.json and embeds them into port/assets/rich4.pak."""
    idx_path = get_index_path()
    cache_dir = get_cache_dir()
    apk_idx = json.load(open(idx_path, "r", encoding="utf-8"))
    exam_entries = []
    for e in apk_idx["entries"]:
        rel = e[0]
        if (
            rel.startswith("maps/remake/changan/exam/")
            or rel.startswith("maps/remake/qingming/exam/")
        ) and rel.endswith(".json"):
            exam_entries.append(e)
    assert len(exam_entries) >= 10, f"Expected >=10 exam JSON entries, got {len(exam_entries)}"
    download_missing(exam_entries, apk_idx["url"], cache_dir)

    with open(out_path, "rb") as f:
        data = f.read()
    magic, ver, count, _ = struct.unpack_from("<4s3I", data, 0)
    assert magic == b"R4PK" and ver == 1
    str_base = 16 + count * 16
    pak_files: dict[str, bytes] = {}
    for i in range(count):
        noff, nlen, doff, dlen = struct.unpack_from("<4I", data, 16 + i * 16)
        name = data[str_base + noff : str_base + noff + nlen].decode("utf-8")
        pak_files[name] = data[doff : doff + dlen]

    added = 0
    for e in exam_entries:
        rel = e[0]
        raw_path = os.path.join(cache_dir, rel)
        pak_files[rel] = open(raw_path, "rb").read()
        added += 1

    print(f"[pak] Embedded {added} Tang/Song Imperial Exam JSON banks into {out_path}")
    write_pak(pak_files, out_path)


def main():
    if "--patch-exam-banks" in sys.argv and os.path.isfile(OUT_PAK):
        patch_exam_banks(OUT_PAK)
        return
    if "--patch-hd-cards" in sys.argv and os.path.isfile(OUT_PAK):
        patch_hd_cards(OUT_PAK)
        return
    if "--fix-ui-edges" in sys.argv and os.path.isfile(OUT_PAK):
        patch_ui_edges(OUT_PAK)
        return
    if "--patch-icons" in sys.argv and os.path.isfile(OUT_PAK):
        patch_icons_only(OUT_PAK)
        return
    idx_path = get_index_path()
    cache_dir = get_cache_dir()
    idx = json.load(open(idx_path, "r", encoding="utf-8"))
    wanted = [e for e in idx["entries"] if want_entry(e[0])]
    total_comp = sum(e[2] for e in wanted)
    print(f"[pak] Selected {len(wanted)} / {len(idx['entries'])} files ({total_comp/1048576:.2f} MiB in APK)")

    download_missing(wanted, idx["url"], cache_dir)

    pak_files: dict[str, bytes] = {}
    process_ui_pics_and_json(cache_dir, pak_files)
    process_grounds(cache_dir, pak_files)
    process_sprites(cache_dir, pak_files)
    process_audio(cache_dir, pak_files)
    write_pak(pak_files, OUT_PAK)


if __name__ == "__main__":
    main()
