#!/usr/bin/env python3
"""
build_vita_icons.py -- Produces an ultra-smooth, zero-burr, 3-tier pre-filtered
mip atlas of the user's PS Vita controller icons (port/assets_src/vita_icons.png
+ vita_icons.json).

Root-cause fixes for PS Vita (vita2d / SceGxm without hardware mipmaps):
1. Analytic SDF perimeter anti-aliasing on each cropped raw icon removes the
   jagged 1-bit cutout staircase on the outer silhouette while preserving 100%
   of the original Sony dark-gloss bevels and white glyphs inside.
2. Pre-filters every icon with high-order Lanczos resampling into 3 exact 1:1
   display tiers ('sm', 'md', 'lg') so runtime draws never minify >1.2x.
3. 2-pass RGB edge bleeding into transparent gutter pixels eliminates bilinear
   dark/white fringes on both bright gold buttons and dark blue dialogs.
"""
import json
import math
import os
import shutil
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_UPLOAD = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\.user_uploaded\media_1796752183447_3405e4f3.png"
ASSETS_SRC = os.path.join(ROOT, "port", "assets_src")
RAW_COPY = os.path.join(ASSETS_SRC, "vita_icons_raw.png")
OUT_PNG = os.path.join(ASSETS_SRC, "vita_icons.png")
OUT_JSON = os.path.join(ASSETS_SRC, "vita_icons.json")

# (x0, y0, x1, y1, shape_kind) inside 1024x225 source sheet
ICON_SPECS = {
    "circle":   (10, 18, 102, 112, "circle"),
    "cross":    (108, 18, 199, 112, "circle"),
    "triangle": (205, 18, 296, 112, "circle"),
    "square":   (300, 18, 391, 112, "circle"),
    "l":        (396, 33, 481, 99,  "rrect"),
    "rear_tl":  (485, 31, 577, 103, "rrect"),
    "r":        (582, 33, 670, 99,  "rrect"),
    "rear_tr":  (674, 31, 765, 103, "rrect"),
    "start":    (770, 36, 890, 96,  "pill"),
    "select":   (895, 36, 1020, 96, "pill"),
    "rear_br":  (396, 131, 487, 209, "rrect"),
    "rear_bl":  (486, 131, 576, 209, "rrect"),
    "arrow":    (595, 135, 648, 202, "soft"),
    "lstick":   (672, 116, 761, 208, "circle"),
    "rstick":   (783, 115, 872, 208, "circle"),
    "dpad":     (895, 123, 986, 217, "dpad"),
}

WIDE_ICONS = {"l", "r", "start", "select", "rear_tl", "rear_tr", "rear_bl", "rear_br"}

# Exact 1:1 runtime display heights (circular/square vs wide pill/shoulder)
# Matching bridge.ts inlineIconHeight + floating GO! button (26px)
MIP_TIERS = [
    ("sm", 17, 15),   # px=12 hints & chips
    ("md", 20, 17),   # px=15 buttons & pills
    ("lg", 26, 21),   # px=20 large candy buttons & GO! badge
]


def sd_round_box(xx: np.ndarray, yy: np.ndarray, cx: float, cy: float, hx: float, hy: float, r: float) -> np.ndarray:
    rad = min(r, hx, hy)
    qx = np.abs(xx - cx) - (hx - rad)
    qy = np.abs(yy - cy) - (hy - rad)
    ox = np.maximum(qx, 0.0)
    oy = np.maximum(qy, 0.0)
    return np.hypot(ox, oy) + np.minimum(np.maximum(qx, qy), 0.0) - rad


def smooth_perimeter_rgba(tight: np.ndarray, shape: str) -> np.ndarray:
    """Replace jagged 1-bit outer perimeter with silky analytic SDF anti-aliased alpha."""
    arr = tight.copy()
    h, w, _ = arr.shape
    a_orig = arr[:, :, 3].astype(np.float32) / 255.0
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xx += 0.5
    yy += 0.5
    cx, cy = w * 0.5, h * 0.5

    if shape == "circle":
        # Measure clean interior radius slightly inside the noisy 1-bit outer stair-step (-1.0px)
        r = min(w, h) * 0.5 - 1.35
        d = np.hypot(xx - cx, yy - cy) - r
        mask = np.clip(0.5 - d / 1.35, 0.0, 1.0)
        # Keep interior 100%, softly clip noisy outer fringe
        new_a = np.where(d < -2.0, a_orig, np.minimum(a_orig, mask))
    elif shape == "pill":
        hx = w * 0.5 - 1.35
        hy = h * 0.5 - 1.35
        d = sd_round_box(xx, yy, cx, cy, hx, hy, hy)
        mask = np.clip(0.5 - d / 1.35, 0.0, 1.0)
        new_a = np.where(d < -2.0, a_orig, np.minimum(a_orig, mask))
    elif shape == "rrect":
        hx = w * 0.5 - 1.35
        hy = h * 0.5 - 1.35
        rad = min(hx, hy) * 0.42
        d = sd_round_box(xx, yy, cx, cy, hx, hy, rad)
        mask = np.clip(0.5 - d / 1.35, 0.0, 1.0)
        new_a = np.where(d < -2.0, a_orig, np.minimum(a_orig, mask))
    elif shape == "dpad":
        # Cross of two rounded bars (measured on raw 87x88 D-pad: arm width ~32, span ~85)
        arm_half = min(w, h) * 0.195
        len_half = min(w, h) * 0.5 - 1.4
        d_h = sd_round_box(xx, yy, cx, cy, len_half, arm_half, 6.2)
        d_v = sd_round_box(xx, yy, cx, cy, arm_half, len_half, 6.2)
        d = np.minimum(d_h, d_v)
        mask = np.clip(0.5 - d / 1.35, 0.0, 1.0)
        new_a = np.where(d < -2.0, a_orig, np.minimum(a_orig, mask))
    else:
        # Soft Gaussian alpha feather on generic shapes (e.g. arrow)
        a_im = Image.fromarray((a_orig * 255).astype(np.uint8), mode="L").filter(ImageFilter.GaussianBlur(0.65))
        new_a = np.minimum(a_orig, np.asarray(a_im, dtype=np.float32) / 255.0)

    # First strip any residual white-background matte from the raw PNG's outer 2.2px rim
    # on dark Sony buttons so bilinear filtering NEVER shows a pale grey/white halo on dark UI!
    arr[:, :, 3] = np.clip(np.rint(new_a * 255.0), 0, 255).astype(np.uint8)
    if shape in ("circle", "pill", "rrect", "dpad"):
        # Interior opaque pixels strictly inside the dark bezel (d < -2.0) supply clean dark RGB
        inner_ok = (d < -2.0) & (arr[:, :, 3] >= 220)
        rim_zone = (d >= -2.4) & (d <= 2.5)
        if np.any(inner_ok):
            # Pull clean bezel color outward from inner_ok across the outer rim & transparent gutter
            cur_rgb = arr[:, :, :3].copy()
            cur_valid = inner_ok.copy()
            for _ in range(5):
                pad_rgb = np.pad(cur_rgb.astype(np.uint16) * cur_valid[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="constant")
                pad_cnt = np.pad(cur_valid.astype(np.uint16), ((1, 1), (1, 1)), mode="constant")
                sr = np.zeros((h, w, 3), dtype=np.uint16)
                sc = np.zeros((h, w), dtype=np.uint16)
                for dy in (0, 1, 2):
                    for dx in (0, 1, 2):
                        if dy == 1 and dx == 1:
                            continue
                        sr += pad_rgb[dy:dy + h, dx:dx + w, :]
                        sc += pad_cnt[dy:dy + h, dx:dx + w]
                fill = (~cur_valid) & (sc > 0)
                cur_rgb[fill] = (sr[fill] // sc[fill, None]).astype(np.uint8)
                cur_valid = cur_valid | fill
            # Replace pale white-matted rim pixels (or transparent exterior) with clean bled bezel RGB
            luma = (arr[:, :, 0].astype(np.int16) + arr[:, :, 1].astype(np.int16) + arr[:, :, 2].astype(np.int16)) // 3
            fix_rim = rim_zone & ((arr[:, :, 3] < 245) | (luma > 135))
            arr[fix_rim, :3] = cur_rgb[fix_rim]
            arr[arr[:, :, 3] <= 3, :3] = cur_rgb[arr[:, :, 3] <= 3]
            arr[arr[:, :, 3] <= 3, 3] = 0
    arr = bleed_alpha_rgb(arr, passes=3)
    return arr


def bleed_alpha_rgb(arr: np.ndarray, passes: int = 2) -> np.ndarray:
    """Bleed adjacent opaque RGB into transparent pixels so GPU bilinear filtering never creates halos."""
    arr = arr.copy()
    h, w, _ = arr.shape
    opaque = arr[:, :, 3] >= 200
    if not np.any(opaque) or np.all(opaque):
        return arr
    cur_rgb = arr[:, :, :3].copy()
    cur_valid = opaque.copy()
    for _ in range(passes):
        pad_rgb = np.pad(cur_rgb.astype(np.uint16) * cur_valid[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="constant")
        pad_cnt = np.pad(cur_valid.astype(np.uint16), ((1, 1), (1, 1)), mode="constant")
        sr = np.zeros((h, w, 3), dtype=np.uint16)
        sc = np.zeros((h, w), dtype=np.uint16)
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                if dy == 1 and dx == 1:
                    continue
                sr += pad_rgb[dy:dy + h, dx:dx + w, :]
                sc += pad_cnt[dy:dy + h, dx:dx + w]
        fill = (~cur_valid) & (sc > 0)
        cur_rgb[fill] = (sr[fill] // sc[fill, None]).astype(np.uint8)
        cur_valid = cur_valid | fill
    arr[:, :, :3] = cur_rgb
    arr[arr[:, :, 3] <= 3, 3] = 0
    return arr


def resize_premultiplied(im_rgba: Image.Image, nw: int, nh: int) -> np.ndarray:
    """Premultiplied-alpha Lanczos downsample so edge RGB never mixes with transparent exterior."""
    arr = np.asarray(im_rgba, dtype=np.float32)
    a = arr[:, :, 3:4] / 255.0
    pm = np.zeros_like(arr)
    pm[:, :, :3] = arr[:, :, :3] * a
    pm[:, :, 3:4] = arr[:, :, 3:4]
    out = np.zeros((nh, nw, 4), dtype=np.float32)
    for c in range(4):
        ch = Image.fromarray(pm[:, :, c], mode="F").resize((nw, nh), Image.Resampling.LANCZOS)
        out[:, :, c] = np.clip(np.asarray(ch, dtype=np.float32), 0.0, 255.0)
    oa = out[:, :, 3:4] / 255.0
    safe = oa > 1e-3
    rgb = np.zeros((nh, nw, 3), dtype=np.float32)
    rgb[safe[:, :, 0]] = np.clip(out[:, :, :3][safe[:, :, 0]] / oa[safe[:, :, 0]], 0.0, 255.0)
    res = np.zeros((nh, nw, 4), dtype=np.uint8)
    res[:, :, :3] = np.rint(rgb).astype(np.uint8)
    res[:, :, 3] = np.clip(np.rint(out[:, :, 3]), 0, 255).astype(np.uint8)
    return res


def main():
    os.makedirs(ASSETS_SRC, exist_ok=True)
    if os.path.isfile(SRC_UPLOAD):
        shutil.copy2(SRC_UPLOAD, RAW_COPY)
    if not os.path.isfile(RAW_COPY):
        raise FileNotFoundError(f"Missing {RAW_COPY}")

    src_arr = np.asarray(Image.open(RAW_COPY).convert("RGBA"))

    # 1. Cleanly crop & SDF-smooth each base icon
    base_icons = {}
    for name, (x0, y0, x1, y1, shape) in ICON_SPECS.items():
        sub = src_arr[y0:y1, x0:x1].copy()
        mask = sub[:, :, 3] > 20
        ys, xs = np.where(mask)
        iy0, iy1 = max(0, int(ys.min()) - 1), min(sub.shape[0], int(ys.max()) + 2)
        ix0, ix1 = max(0, int(xs.min()) - 1), min(sub.shape[1], int(xs.max()) + 2)
        tight = sub[iy0:iy1, ix0:ix1]
        clean = smooth_perimeter_rgba(tight, shape)
        base_icons[name] = Image.fromarray(clean, mode="RGBA")

    # 2. Pack 3 exact pre-filtered mip tiers ('sm', 'md', 'lg') + crisp 'hd' (48px) into 512x256 POT RGBA atlas
    atlas_w, atlas_h = 512, 256
    atlas = np.zeros((atlas_h, atlas_w, 4), dtype=np.uint8)
    meta: dict = {"w": atlas_w, "h": atlas_h, "icons": {}, "mips": {}}

    cx, cy, row_h = 3, 3, 0
    all_tiers = list(MIP_TIERS) + [("hd", 48, 38)]
    for tier_name, h_circ, h_wide in all_tiers:
        meta["mips"][tier_name] = {}
        for name, im in base_icons.items():
            target_h = h_wide if name in WIDE_ICONS else h_circ
            target_w = max(10, int(round(target_h * im.width / max(1, im.height))))
            down = resize_premultiplied(im, target_w, target_h)
            # 2px transparent gutter + 2-pass RGB edge bleed
            padded = np.zeros((target_h + 4, target_w + 4, 4), dtype=np.uint8)
            padded[2:2 + target_h, 2:2 + target_w] = down
            padded = bleed_alpha_rgb(padded, passes=2)
            ph, pw, _ = padded.shape
            if cx + pw + 3 > atlas_w:
                cx = 3
                cy += row_h + 3
                row_h = 0
            assert cy + ph + 3 <= atlas_h, f"Atlas overflow at {tier_name}/{name}"
            atlas[cy:cy + ph, cx:cx + pw] = padded
            box = [cx + 2, cy + 2, target_w, target_h]
            meta["mips"][tier_name][name] = box
            if tier_name == "lg":
                meta["icons"][name] = box
            cx += pw + 3
            row_h = max(row_h, ph)

    Image.fromarray(atlas, mode="RGBA").save(OUT_PNG, "PNG", optimize=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    print(f"[vita_icons] Packed {len(base_icons)} icons x {len(all_tiers)} pre-filtered mip tiers into {OUT_PNG} ({os.path.getsize(OUT_PNG)//1024} KiB)")

    # Generate zoomed visual QA preview over blue & gold backgrounds!
    qa = Image.new("RGBA", (620, 260), (33, 96, 207, 255))
    for y in range(130, 260):
        for x in range(620):
            qa.putpixel((x, y), (255, 215, 70, 255))
    atlas_im = Image.fromarray(atlas, mode="RGBA")
    for row_i, y_off in enumerate((12, 142)):
        px = 14
        for tier in ("sm", "md", "lg", "hd"):
            for nm in ("circle", "cross", "l", "start", "dpad"):
                bx, by, bw, bh = meta["mips"][tier][nm]
                crop = atlas_im.crop((bx, by, bx + bw, by + bh))
                # Draw at 1x native on top of band and 2x nearest below to inspect smooth anti-aliased edges!
                qa.alpha_composite(crop, (px, y_off))
                if tier == "md":
                    c2 = crop.resize((bw * 2, bh * 2), Image.Resampling.NEAREST)
                    qa.alpha_composite(c2, (px, y_off + 58))
                px += bw + 8
                if px > 580:
                    break
    qa_path = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\vita_icons_qa.png"
    qa.save(qa_path)
    print(f"[vita_icons] Wrote QA sheet: {qa_path}")


if __name__ == "__main__":
    main()
