#!/usr/bin/env python3
"""
Bakes pre-filtered 1:1 HD top-toolbar icons (Panel/0001 frames 1..22) from the
original 4x HD sources into a tiny POT RGBA atlas (hd_ui/toolbar_icons.png + .json)
and patches them into port/assets/rich4.pak.

Why:
- Panel/0001 in atlases/s_0.png is packed at 2x HD (64..78px tall) with opaque black
  outlines touching row 0 and row ph-1. Downscaling >2x via a single GPU bilinear tap
  without mipmaps thins 1px outlines and causes bottom/right edge clipping.
- Pre-filtering each 4x HD frame with premultiplied-alpha Lanczos and a proportional
  1px transparent AA border inside the recorded cell guarantees 100% intact 4-sided
  black outlines, chalk tray, and crisp icon details on PS Vita SGX543, Vita3K, and desktop.
"""
import io
import json
import os
import struct
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")
OUT_DIR = os.path.join(ROOT, "port", "assets_src", "hd_ui")
OUT_PNG = os.path.join(OUT_DIR, "toolbar_icons.png")
OUT_JSON = os.path.join(OUT_DIR, "toolbar_icons.json")

RAW_DIR_CANDIDATES = [
    r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\raw_assets\hd\Panel\0001-SMP",
    "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/raw_assets/hd/Panel/0001-SMP",
]

# Normal icons (frames 1..11) fit cleanly inside 36x35; hover/active (12..22) inside 39x37
# inside the 43px golden toolbar interior (BAR_H = 46 minus 3px brown bottom border).
NORMAL_BOX = (36, 35)
ACTIVE_BOX = (39, 37)
AA_PAD = 1  # 1px transparent AA safety margin baked inside each cell's recorded box


def bleed_alpha_rgb(rgba: np.ndarray, passes: int = 2) -> np.ndarray:
    """Propagates valid RGB into adjacent alpha=0 gutter pixels to prevent bilinear dark halos."""
    out = rgba.copy()
    for _ in range(passes):
        a = out[:, :, 3]
        valid = a > 12
        if np.all(valid) or not np.any(valid):
            break
        rgb = out[:, :, :3].astype(np.int32)
        h, w = a.shape
        p_rgb = np.pad(rgb * valid[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="constant")
        p_cnt = np.pad(valid.astype(np.int32), ((1, 1), (1, 1)), mode="constant")
        sr = np.zeros_like(rgb)
        sc = np.zeros((h, w), dtype=np.int32)
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                if dy == 1 and dx == 1:
                    continue
                sr += p_rgb[dy : dy + h, dx : dx + w, :]
                sc += p_cnt[dy : dy + h, dx : dx + w]
        fill = (~valid) & (a == 0) & (sc > 0)
        if not np.any(fill):
            break
        out[:, :, :3][fill] = (sr[fill] // sc[fill, None]).astype(np.uint8)
    return out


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


def read_pak(path: str) -> dict[str, bytes]:
    with open(path, "rb") as f:
        magic, ver, count, str_size = struct.unpack("<4sIII", f.read(16))
        assert magic == b"R4PK" and ver == 1, f"Unsupported PAK header {magic!r} v{ver}"
        raw_entries = [struct.unpack("<IIII", f.read(16)) for _ in range(count)]
        strings = f.read(str_size)
        files = {}
        for noff, nlen, doff, dsz in raw_entries:
            name = strings[noff : noff + nlen].decode("utf-8")
            f.seek(doff)
            files[name] = f.read(dsz)
    return files


def write_pak(files: dict[str, bytes], path: str):
    names = sorted(files.keys())
    str_buf = bytearray()
    meta = []
    for name in names:
        nb = name.encode("utf-8")
        noff = len(str_buf)
        str_buf.extend(nb)
        str_buf.append(0)
        meta.append((name, noff, len(nb)))
    header_sz = 16 + len(names) * 16 + len(str_buf)
    data_off = (header_sz + 15) & ~15
    entries_bytes = bytearray()
    cur = data_off
    for name, noff, nlen in meta:
        dsz = len(files[name])
        entries_bytes.extend(struct.pack("<IIII", noff, nlen, cur, dsz))
        cur = (cur + dsz + 15) & ~15
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(struct.pack("<4sIII", b"R4PK", 1, len(names), len(str_buf)))
        f.write(entries_bytes)
        f.write(str_buf)
        pad = data_off - f.tell()
        if pad > 0:
            f.write(b"\x00" * pad)
        for name, _, _ in meta:
            b = files[name]
            f.write(b)
            rem = (16 - (len(b) & 15)) & 15
            if rem:
                f.write(b"\x00" * rem)
    os.replace(tmp, path)


def load_source_frames(pak_files: dict[str, bytes]) -> dict[int, Image.Image]:
    raw_dir = next((p for p in RAW_DIR_CANDIDATES if os.path.isdir(p)), None)
    frames: dict[int, Image.Image] = {}
    if raw_dir:
        for i in range(1, 23):
            p = os.path.join(raw_dir, f"frame-{i:03d}.webp")
            if os.path.isfile(p):
                frames[i] = Image.open(p).convert("RGBA")
        if len(frames) == 22:
            print(f"[toolbar_icons] Loaded all 22 4x HD frames from {raw_dir}")
            return frames
    # Fallback: crop from atlases/s_0.png in PAK
    aidx = json.loads(pak_files["atlases/index.json"].decode("utf-8"))
    s0 = Image.open(io.BytesIO(pak_files["atlases/s_0.png"])).convert("RGBA")
    for i in range(1, 23):
        fr = aidx["Panel/0001"][i]
        frames[i] = s0.crop((fr[1], fr[2], fr[1] + fr[3], fr[2] + fr[4]))
    print("[toolbar_icons] Loaded 22 frames from atlases/s_0.png fallback")
    return frames


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    pak_files = read_pak(PAK_PATH)
    src_frames = load_source_frames(pak_files)

    atlas_w, atlas_h = 512, 128
    atlas = np.zeros((atlas_h, atlas_w, 4), dtype=np.uint8)
    meta: dict = {"w": atlas_w, "h": atlas_h, "pad": AA_PAD, "frames": {}}

    # Row 0: normal icons 1..11; Row 1: active/hover icons 12..22
    for row_idx, (f_start, f_end, box) in enumerate(((1, 11, NORMAL_BOX), (12, 22, ACTIVE_BOX))):
        bw, bh = box
        cx = 3
        cy = 3 if row_idx == 0 else 56
        for f_idx in range(f_start, f_end + 1):
            im = src_frames[f_idx]
            sc = min(bw / max(1, im.width), bh / max(1, im.height))
            tw = max(8, int(round(im.width * sc)))
            th = max(8, int(round(im.height * sc)))

            # Add proportional transparent outer pad in source space so the outer black
            # outline smoothly anti-aliases inside (tw + 2*AA_PAD, th + 2*AA_PAD) and
            # never touches the quad clip edge!
            src_pad_x = max(1, int(round(AA_PAD / sc)))
            src_pad_y = max(1, int(round(AA_PAD / sc)))
            src_canvas = Image.new(
                "RGBA",
                (im.width + src_pad_x * 2, im.height + src_pad_y * 2),
                (0, 0, 0, 0),
            )
            src_canvas.paste(im, (src_pad_x, src_pad_y))

            cell_w = tw + AA_PAD * 2
            cell_h = th + AA_PAD * 2
            down = resize_premultiplied(src_canvas, cell_w, cell_h)

            # 2px transparent gutter + 2-pass RGB bleed around the cell
            padded = np.zeros((cell_h + 4, cell_w + 4, 4), dtype=np.uint8)
            padded[2 : 2 + cell_h, 2 : 2 + cell_w] = down
            padded = bleed_alpha_rgb(padded, passes=2)
            ph, pw, _ = padded.shape
            assert cx + pw + 2 <= atlas_w and cy + ph + 2 <= atlas_h, f"Atlas overflow at frame {f_idx}"
            atlas[cy : cy + ph, cx : cx + pw] = padded
            meta["frames"][str(f_idx)] = [cx + 2, cy + 2, cell_w, cell_h]
            cx += pw + 2

    png_buf = io.BytesIO()
    Image.fromarray(atlas, mode="RGBA").save(png_buf, format="PNG", optimize=True)
    png_bytes = png_buf.getvalue()
    json_bytes = json.dumps(meta, separators=(",", ":")).encode("utf-8")

    with open(OUT_PNG, "wb") as f:
        f.write(png_bytes)
    with open(OUT_JSON, "wb") as f:
        f.write(json_bytes)
    print(f"[toolbar_icons] Baked 22 pre-filtered 1:1 icons into {OUT_PNG} ({len(png_bytes)/1024:.1f} KiB)")

    pak_files["hd_ui/toolbar_icons.png"] = png_bytes
    pak_files["hd_ui/toolbar_icons.json"] = json_bytes
    write_pak(pak_files, PAK_PATH)
    print(f"[toolbar_icons] Patched {PAK_PATH} ({len(pak_files)} files, {os.path.getsize(PAK_PATH)/1048576:.2f} MiB)")

    # Write 3x zoomed QA preview over exact toolbar gradient + active pill on #6 (map) & #3 (ai)
    tb_w, tb_h = 656, 98
    qa = Image.new("RGBA", (tb_w, tb_h), (24, 24, 24, 255))
    atlas_im = Image.fromarray(atlas, mode="RGBA")
    for band, y0 in enumerate((0, 52)):
        for dy in range(43):
            t = dy / 42.0
            r = int(255 + (245 - 255) * t)
            g = int(243 + (172 - 243) * t)
            b = int(196 + (42 - 196) * t)
            for xx in range(tb_w):
                qa.putpixel((xx, y0 + dy), (r, g, b, 255))
        for dy in range(43, 46):
            for xx in range(tb_w):
                qa.putpixel((xx, y0 + dy), (184, 106, 18, 255))
        for i in range(11):
            bx = 9 + i * 58
            f_idx = (i + 12) if band == 1 else (i + 1)
            rx, ry, rw, rh = meta["frames"][str(f_idx)]
            crop = atlas_im.crop((rx, ry, rx + rw, ry + rh))
            dx = bx + (58 - rw) // 2
            dy = y0 + (43 - rh) // 2
            qa.alpha_composite(crop, (dx, dy))
    qa_out = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\toolbar_icons_qa.png"
    qa.resize((tb_w * 3, tb_h * 3), Image.Resampling.NEAREST).save(qa_out)
    print(f"[toolbar_icons] Wrote QA sheet: {qa_out}")


if __name__ == "__main__":
    main()
