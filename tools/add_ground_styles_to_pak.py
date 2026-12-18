#!/usr/bin/env python3
"""Adds orig / monopoly / genshin map ground styles to port/assets/rich4.pak.

Existing grounds/{mid}/ tiles stay untouched (default 'ghibli' style).
Adds grounds/{mid}_orig/, grounds/{mid}_monopoly/, grounds/{mid}_genshin/
matching each map's exact grid & 512x512 POT tilePx from grounds/{mid}/meta.json.
"""
import concurrent.futures
import io
import json
import os
import struct
import time
from PIL import Image

ROOT = "/vol1/1000/DeepSeek Work/Rich4/rich4_v12/rich4"
RAW_ASSETS = "/vol1/1000/DeepSeek Work/Rich4/assets-raw/assets"
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")

STYLED_MAPS = [0, 1, 2, 3, 4, 5, 6, 7, 100, 101, 102, 103, 104, 106, 107]
ORIG_REMAKE_PNG = {
    100: "tokyo.png",
    101: "osaka.png",
    102: "kyushu.png",
    103: "sapporo.png",
    104: "okinawa.png",
    106: "kabukicho.png",
    107: "jiqing.png",
}


def slice_img(img: Image.Image, prefix: str, grid: int, tile_px: int, quality: int = 84) -> dict[str, bytes]:
    full_px = grid * tile_px
    scaled = img.convert("RGB").resize((full_px, full_px), Image.Resampling.LANCZOS)
    out: dict[str, bytes] = {}
    pbuf = io.BytesIO()
    scaled.resize((256, 256), Image.Resampling.LANCZOS).save(pbuf, format="JPEG", quality=84)
    out[f"{prefix}/preview.jpg"] = pbuf.getvalue()
    for rr in range(grid):
        for cc in range(grid):
            tile = scaled.crop((cc * tile_px, rr * tile_px, (cc + 1) * tile_px, (rr + 1) * tile_px))
            tbuf = io.BytesIO()
            tile.save(tbuf, format="JPEG", quality=quality)
            out[f"{prefix}/t_{rr}_{cc}.jpg"] = tbuf.getvalue()
    return out


def build_style_job(args):
    mid, style, grid, tile_px = args
    prefix = f"grounds/{mid}_{style}"
    if style == "orig":
        if mid < 8:
            src_path = os.path.join(RAW_ASSETS, "maps", f"map-{mid}.png")
        else:
            src_path = os.path.join(RAW_ASSETS, "maps", "remake", ORIG_REMAKE_PNG[mid])
        if not os.path.isfile(src_path):
            raise FileNotFoundError(src_path)
        img = Image.open(src_path)
        return mid, style, slice_img(img, prefix, grid, tile_px, quality=84)

    gdir = os.path.join(RAW_ASSETS, "ground", str(mid), style)
    man_p = os.path.join(gdir, "manifest.json")
    if not os.path.isfile(man_p):
        raise FileNotFoundError(man_p)
    man = json.load(open(man_p, "r", encoding="utf-8"))
    tiles = man["tiles"]
    rows = len(tiles)
    cols = len(tiles[0])
    sample = Image.open(os.path.join(gdir, tiles[0][0])).convert("RGB")
    tw, th = sample.size
    full = Image.new("RGB", (cols * tw, rows * th))
    for rr in range(rows):
        for cc in range(cols):
            tp = os.path.join(gdir, tiles[rr][cc])
            full.paste(Image.open(tp).convert("RGB"), (cc * tw, rr * th))
    return mid, style, slice_img(full, prefix, grid, tile_px, quality=84)


def main():
    t0 = time.time()
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1
        raw_ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        entry_meta = [
            (strs[noff : noff + nlen].decode("utf-8"), doff, dsz)
            for noff, nlen, doff, dsz in raw_ents
        ]
        metas = {}
        for nm, doff, dsz in entry_meta:
            if nm.startswith("grounds/") and nm.endswith("/meta.json"):
                f.seek(doff)
                metas[nm] = json.loads(f.read(dsz).decode("utf-8"))

    jobs = []
    for mid in STYLED_MAPS:
        m = metas[f"grounds/{mid}/meta.json"]
        grid = int(m.get("grid", 4))
        tile_px = int(m.get("tilePx", 512))
        for style in ("orig", "monopoly", "genshin"):
            jobs.append((mid, style, grid, tile_px))

    print(f"[styles] Building {len(jobs)} style tile packs across {len(STYLED_MAPS)} maps...")
    updates: dict[str, bytes] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for mid, style, files in ex.map(build_style_job, jobs):
            updates.update(files)
            kb = sum(len(v) for v in files.values()) / 1024
            print(f"  map {mid:3d} [{style:8s}]: {len(files):2d} files ({kb:.0f} KiB)")

    add_mb = sum(len(v) for v in updates.values()) / (1024 * 1024)
    print(f"[styles] Generated {len(updates)} files ({add_mb:.1f} MiB) in {time.time() - t0:.1f}s. Repacking R4PK...")

    keep = [(nm, doff, dsz) for (nm, doff, dsz) in entry_meta if nm not in updates]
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
    tmp_pak = PAK_PATH + ".styles.tmp"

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
    print(f"[styles] DONE! {PAK_PATH} ({os.path.getsize(PAK_PATH)/1048576:.1f} MiB, {new_count} files) in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
