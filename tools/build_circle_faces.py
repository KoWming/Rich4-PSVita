#!/usr/bin/env python3
"""
Bakes true analytic-SDF circular-alpha-masked character portrait atlases for PS Vita:
  1. port/assets_src/circle_faces.png + .json (512x512 POT):
     All 12 base portraits (Data/0002 frames 0..11) with 4x-supersampled SDF circular clip
     across 3 exact pre-filtered Lanczos mip tiers ('sm' 24px, 'md' 44px, 'lg' 72px).
  2. port/assets_src/circle_exprs.png + .json (1024x512 POT):
     All 96 speech-bubble expression portraits (maps/remake/faces/{0..11}-{0..7}.png)
     fitted & cleanly SDF circular-clipped at 64x64 so no corners or hat brims poke past rings.

Zero square corners can ever appear at any radius or over any background!
"""
import io
import json
import os
import struct
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")
OUT_DIR = os.path.join(ROOT, "port", "assets_src")

FACE_TIERS = [
    ("sm", 24),
    ("md", 44),
    ("lg", 72),
]

ROUNDSQ_TIERS = [
    ("sm", 54),
    ("lg", 104),
]

# Every Data/0002 portrait (142x142) has a baked-in 4-6px white square picture frame around all 4 edges.
# Cropping 7px on each side yields 100% pure full-bleed character artwork + background with ZERO white edge pixels!
PORTRAIT_WHITE_BORDER_CROP = 7


def read_pak_entries(pak_path: str) -> tuple[bytes, dict[str, tuple[int, int]]]:
    with open(pak_path, "rb") as f:
        data = f.read()
    magic, ver, count, _str_sz = struct.unpack_from("<4s3I", data, 0)
    assert magic == b"R4PK" and ver == 1, f"Invalid PAK header: {magic} v{ver}"
    str_base = 16 + count * 16
    entries: dict[str, tuple[int, int]] = {}
    for i in range(count):
        noff, nlen, doff, dlen = struct.unpack_from("<4I", data, 16 + i * 16)
        name = data[str_base + noff : str_base + noff + nlen].decode("utf-8")
        entries[name] = (doff, dlen)
    return data, entries


def bleed_alpha_rgb(rgba: np.ndarray, passes: int = 2) -> np.ndarray:
    """Propagates valid RGB into adjacent alpha=0 gutter pixels to prevent bilinear dark halos."""
    out = rgba.copy()
    for _ in range(passes):
        a = out[:, :, 3]
        zero = a == 0
        if not np.any(zero):
            break
        rgb = out[:, :, :3].astype(np.float32)
        h, w = a.shape
        acc = np.zeros((h, w, 3), dtype=np.float32)
        wt = np.zeros((h, w), dtype=np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == 0 and dx == 0:
                    continue
                y0, y1 = max(0, -dy), min(h, h - dy)
                x0, x1 = max(0, -dx), min(w, w - dx)
                sy0, sy1 = y0 + dy, y1 + dy
                sx0, sx1 = x0 + dx, x1 + dx
                na = a[sy0:sy1, sx0:sx1]
                valid = (na >= 200).astype(np.float32)
                acc[y0:y1, x0:x1] += rgb[sy0:sy1, sx0:sx1] * valid[:, :, None]
                wt[y0:y1, x0:x1] += valid
        fill = zero & (wt > 0)
        out[fill, :3] = np.clip(np.round(acc[fill] / wt[fill, None]), 0, 255).astype(np.uint8)
    return out


def make_circle_masked(src: Image.Image, size: int, fit_mode: str = "cover", zoom: float = 1.0) -> np.ndarray:
    """
    Renders `src` into a `size x size` RGBA tile masked by a silky 4x-supersampled analytic SDF circle.
    Pixels outside radius (size/2 - 0.5) have exact alpha = 0!
    """
    ss = size * 2
    src_rgba = src.convert("RGBA")
    sw, sh = src_rgba.size

    if fit_mode == "cover":
        scale = max(ss / max(1, sw), ss / max(1, sh)) * zoom
    else:
        scale = min(ss / max(1, sw), ss / max(1, sh)) * zoom

    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    # Premultiplied alpha Lanczos resize to avoid dark fringes around transparent pixels
    arr = np.asarray(src_rgba, dtype=np.float32)
    alpha = arr[:, :, 3:4] / 255.0
    pm = np.concatenate([arr[:, :, :3] * alpha, arr[:, :, 3:4]], axis=2)
    pm_im = Image.fromarray(np.clip(np.round(pm), 0, 255).astype(np.uint8), mode="RGBA")
    res_pm = np.asarray(pm_im.resize((nw, nh), Image.Resampling.LANCZOS), dtype=np.float32)
    ra = res_pm[:, :, 3:4]
    res_rgb = np.where(ra > 0.5, np.clip(res_pm[:, :, :3] * 255.0 / np.maximum(ra, 1.0), 0, 255), 0.0)
    res_rgba = np.concatenate([res_rgb, ra], axis=2)

    canvas = np.zeros((ss, ss, 4), dtype=np.float32)
    ox = (ss - nw) // 2
    oy = (ss - nh) // 2
    dx0, dy0 = max(0, ox), max(0, oy)
    dx1, dy1 = min(ss, ox + nw), min(ss, oy + nh)
    sx0, sy0 = dx0 - ox, dy0 - oy
    sx1, sy1 = sx0 + (dx1 - dx0), sy0 + (dy1 - dy0)
    if dx1 > dx0 and dy1 > dy0:
        canvas[dy0:dy1, dx0:dx1] = res_rgba[sy0:sy1, sx0:sx1]

    # Analytic SDF circular mask on supersampled grid (radius leaves 0.45px AA margin at final resolution)
    yy, xx = np.mgrid[0:ss, 0:ss].astype(np.float32)
    cx = (ss - 1) * 0.5
    cy = (ss - 1) * 0.5
    dist = np.hypot(xx - cx, yy - cy)
    rad = ss * 0.5 - 1.1
    # Smooth anti-aliased edge over 1.8 supersampled px (= 0.9 final px)
    mask = np.clip(0.5 - (dist - rad) / 1.8, 0.0, 1.0)

    canvas[:, :, 3] *= mask

    # Downsample 2x via premultiplied box/Lanczos for ultra-silky final circle perimeter
    ca = canvas[:, :, 3:4] / 255.0
    cpm = np.concatenate([canvas[:, :, :3] * ca, canvas[:, :, 3:4]], axis=2)
    cpm_im = Image.fromarray(np.clip(np.round(cpm), 0, 255).astype(np.uint8), mode="RGBA")
    final_pm = np.asarray(cpm_im.resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)
    fa = final_pm[:, :, 3:4]
    final_rgb = np.where(fa > 0.5, np.clip(final_pm[:, :, :3] * 255.0 / np.maximum(fa, 1.0), 0, 255), 0.0)
    out = np.concatenate([final_rgb, fa], axis=2)
    out_u8 = np.clip(np.round(out), 0, 255).astype(np.uint8)
    # Guarantee strict alpha=0 at outer corners
    out_u8[out_u8[:, :, 3] < 4, 3] = 0
    return out_u8


def make_roundsq_masked(src: Image.Image, size: int, radius_ratio: float = 0.15) -> np.ndarray:
    """
    Renders `src` into a `size x size` RGBA tile masked by a silky 4x-supersampled analytic SDF rounded-square.
    Pixels outside the rounded-square corners have exact alpha = 0 so ZERO white corner pixels can ever appear!
    """
    ss = size * 2
    src_rgba = src.convert("RGBA")
    arr = np.asarray(src_rgba, dtype=np.float32)
    alpha = arr[:, :, 3:4] / 255.0
    pm = np.concatenate([arr[:, :, :3] * alpha, arr[:, :, 3:4]], axis=2)
    pm_im = Image.fromarray(np.clip(np.round(pm), 0, 255).astype(np.uint8), mode="RGBA")
    res_pm = np.asarray(pm_im.resize((ss, ss), Image.Resampling.LANCZOS), dtype=np.float32)
    ra = res_pm[:, :, 3:4]
    res_rgb = np.where(ra > 0.5, np.clip(res_pm[:, :, :3] * 255.0 / np.maximum(ra, 1.0), 0, 255), 0.0)
    canvas = np.concatenate([res_rgb, ra], axis=2)

    yy, xx = np.mgrid[0:ss, 0:ss].astype(np.float32)
    cx = (ss - 1) * 0.5
    cy = (ss - 1) * 0.5
    hx = ss * 0.5 - 0.7
    hy = ss * 0.5 - 0.7
    rad = ss * radius_ratio
    qx = np.abs(xx - cx) - (hx - rad)
    qy = np.abs(yy - cy) - (hy - rad)
    sd = np.hypot(np.maximum(qx, 0.0), np.maximum(qy, 0.0)) + np.minimum(np.maximum(qx, qy), 0.0) - rad
    mask = np.clip(0.5 - sd / 1.8, 0.0, 1.0)
    canvas[:, :, 3] *= mask

    ca = canvas[:, :, 3:4] / 255.0
    cpm = np.concatenate([canvas[:, :, :3] * ca, canvas[:, :, 3:4]], axis=2)
    cpm_im = Image.fromarray(np.clip(np.round(cpm), 0, 255).astype(np.uint8), mode="RGBA")
    final_pm = np.asarray(cpm_im.resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)
    fa = final_pm[:, :, 3:4]
    final_rgb = np.where(fa > 0.5, np.clip(final_pm[:, :, :3] * 255.0 / np.maximum(fa, 1.0), 0, 255), 0.0)
    out = np.concatenate([final_rgb, fa], axis=2)
    out_u8 = np.clip(np.round(out), 0, 255).astype(np.uint8)
    out_u8[out_u8[:, :, 3] < 4, 3] = 0
    return out_u8


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    data, entries = read_pak_entries(PAK_PATH)

    def read_entry(k: str) -> bytes:
        doff, dlen = entries[k]
        return data[doff : doff + dlen]

    # -----------------------------------------------------------------------
    # 1. Base 12 portraits (Data/0002) -> hd_ui/circle_faces.png (512x512 POT)
    # -----------------------------------------------------------------------
    atlas_idx = json.loads(read_entry("atlases/index.json"))
    d2 = atlas_idx["Data/0002"]
    assert len(d2) == 12, f"Expected 12 Data/0002 portraits, got {len(d2)}"

    sheet_cache: dict[int, Image.Image] = {}
    base_crops: list[Image.Image] = []
    for fr in d2:
        s_idx, fx, fy, fw, fh = int(fr[0]), int(fr[1]), int(fr[2]), int(fr[3]), int(fr[4])
        if s_idx not in sheet_cache:
            sheet_cache[s_idx] = Image.open(io.BytesIO(read_entry(f"atlases/s_{s_idx}.png"))).convert("RGBA")
        ins = PORTRAIT_WHITE_BORDER_CROP
        base_crops.append(sheet_cache[s_idx].crop((fx + ins, fy + ins, fx + fw - ins, fy + fh - ins)))

    fw_a, fh_a = 512, 512
    face_atlas = np.zeros((fh_a, fw_a, 4), dtype=np.uint8)
    face_meta: dict = {"w": fw_a, "h": fh_a, "mips": {}}

    cx, cy, row_h = 3, 3, 0
    for tier_name, sz in FACE_TIERS:
        face_meta["mips"][tier_name] = {}
        for char_id, crop in enumerate(base_crops):
            tile = make_circle_masked(crop, sz, fit_mode="cover", zoom=1.0)
            padded = np.zeros((sz + 4, sz + 4, 4), dtype=np.uint8)
            padded[2 : 2 + sz, 2 : 2 + sz] = tile
            padded = bleed_alpha_rgb(padded, passes=2)
            ph, pw, _ = padded.shape
            if cx + pw + 3 > fw_a:
                cx = 3
                cy += row_h + 3
                row_h = 0
            assert cy + ph + 3 <= fh_a, f"circle_faces overflow at {tier_name}/{char_id}"
            face_atlas[cy : cy + ph, cx : cx + pw] = padded
            face_meta["mips"][tier_name][str(char_id)] = [cx + 2, cy + 2, sz, sz]
            cx += pw + 3
            row_h = max(row_h, ph)

    out_faces_png = os.path.join(OUT_DIR, "circle_faces.png")
    out_faces_json = os.path.join(OUT_DIR, "circle_faces.json")
    Image.fromarray(face_atlas, mode="RGBA").save(out_faces_png, "PNG", optimize=True)
    with open(out_faces_json, "w", encoding="utf-8") as f:
        json.dump(face_meta, f, separators=(",", ":"))
    print(f"[circle_faces] Wrote {out_faces_png} ({os.path.getsize(out_faces_png)//1024} KiB)")

    # -----------------------------------------------------------------------
    # 2. 96 Speech Expression Faces (maps/remake/faces/c-e.png) -> circle_exprs.png (1024x512 POT)
    # -----------------------------------------------------------------------
    ew_a, eh_a = 1024, 512
    expr_sz = 64
    expr_atlas = np.zeros((eh_a, ew_a, 4), dtype=np.uint8)
    expr_meta: dict = {"w": ew_a, "h": eh_a, "size": expr_sz, "faces": {}}

    cx, cy = 2, 2
    cell = expr_sz + 4
    count_expr = 0
    for char_id in range(12):
        for expr in range(8):
            key = f"maps/remake/faces/{char_id}-{expr}.png"
            if key not in entries:
                continue
            im = Image.open(io.BytesIO(read_entry(key))).convert("RGBA")
            # Contain inside circle with slight 0.94 margin so hats/ears frame nicely inside the circular ring
            tile = make_circle_masked(im, expr_sz, fit_mode="contain", zoom=0.95)
            padded = np.zeros((cell, cell, 4), dtype=np.uint8)
            padded[2 : 2 + expr_sz, 2 : 2 + expr_sz] = tile
            padded = bleed_alpha_rgb(padded, passes=2)
            if cx + cell > ew_a:
                cx = 2
                cy += cell
            assert cy + cell <= eh_a, f"circle_exprs overflow at {char_id}-{expr}"
            expr_atlas[cy : cy + cell, cx : cx + cell] = padded
            expr_meta["faces"][f"{char_id}-{expr}"] = [cx + 2, cy + 2, expr_sz, expr_sz]
            cx += cell
            count_expr += 1

    out_exprs_png = os.path.join(OUT_DIR, "circle_exprs.png")
    out_exprs_json = os.path.join(OUT_DIR, "circle_exprs.json")
    Image.fromarray(expr_atlas, mode="RGBA").save(out_exprs_png, "PNG", optimize=True)
    with open(out_exprs_json, "w", encoding="utf-8") as f:
        json.dump(expr_meta, f, separators=(",", ":"))
    print(f"[circle_exprs] Packed {count_expr} expression circles into {out_exprs_png} ({os.path.getsize(out_exprs_png)//1024} KiB)")

    # -----------------------------------------------------------------------
    # 3. Rounded-Square Base Portraits -> hd_ui/roundsq_faces.png (512x512 POT)
    # -----------------------------------------------------------------------
    rw_a, rh_a = 512, 512
    rs_atlas = np.zeros((rh_a, rw_a, 4), dtype=np.uint8)
    rs_meta: dict = {"w": rw_a, "h": rh_a, "mips": {}}
    cx, cy, row_h = 3, 3, 0
    for tier_name, sz in ROUNDSQ_TIERS:
        rs_meta["mips"][tier_name] = {}
        for char_id, crop in enumerate(base_crops):
            tile = make_roundsq_masked(crop, sz, radius_ratio=0.145)
            padded = np.zeros((sz + 4, sz + 4, 4), dtype=np.uint8)
            padded[2 : 2 + sz, 2 : 2 + sz] = tile
            padded = bleed_alpha_rgb(padded, passes=2)
            ph, pw, _ = padded.shape
            if cx + pw + 3 > rw_a:
                cx = 3
                cy += row_h + 3
                row_h = 0
            assert cy + ph + 3 <= rh_a, f"roundsq_faces overflow at {tier_name}/{char_id}"
            rs_atlas[cy : cy + ph, cx : cx + pw] = padded
            rs_meta["mips"][tier_name][str(char_id)] = [cx + 2, cy + 2, sz, sz]
            cx += pw + 3
            row_h = max(row_h, ph)

    out_rs_png = os.path.join(OUT_DIR, "roundsq_faces.png")
    out_rs_json = os.path.join(OUT_DIR, "roundsq_faces.json")
    Image.fromarray(rs_atlas, mode="RGBA").save(out_rs_png, "PNG", optimize=True)
    with open(out_rs_json, "w", encoding="utf-8") as f:
        json.dump(rs_meta, f, separators=(",", ":"))
    print(f"[roundsq_faces] Wrote {out_rs_png} ({os.path.getsize(out_rs_png)//1024} KiB)")


if __name__ == "__main__":
    main()
