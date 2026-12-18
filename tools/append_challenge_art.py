#!/usr/bin/env python3
"""
Fetches the 431 official HD Challenge Collection card artworks (maps/remake/challenge/*)
from rich4-1.4.2.apk via coalesced parallel HTTP Range requests, converts them to crisp
Vita-sized assets (144x192 JPEG Q82 for cards, RGBA PNG for star/icon), and appends them
directly into port/assets/rich4.pak (R4PK v1) without rebuilding existing entries.
"""
import concurrent.futures
import io
import json
import os
import struct
import time
import urllib.request
import zlib
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
IDX_PATH = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\apk_142_index.json"
CACHE_DIR = r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\raw_assets"
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")
PREFIX = "assets/public/assets/"


def fetch_missing(entries, url):
    todo = []
    for e in entries:
        rel, method, comp_sz, uncomp_sz, lh_off = e
        dst = os.path.join(CACHE_DIR, rel)
        if not (os.path.isfile(dst) and os.path.getsize(dst) == uncomp_sz):
            todo.append(e)
    if not todo:
        print(f"[challenge-art] All {len(entries)} raw webp files already cached!")
        return

    print(f"[challenge-art] Downloading {len(todo)}/{len(entries)} files via coalesced HTTP Range...")
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "rich4-vita"})
    with urllib.request.urlopen(req, timeout=20) as r:
        cdn_url = r.url

    # Sort by file offset and coalesce adjacent entries into <=2 MiB spans (fast, few HTTP roundtrips!)
    todo.sort(key=lambda e: e[4])
    spans = []
    cur = []
    span_start = 0
    span_end = 0
    for e in todo:
        rel, method, comp_sz, uncomp_sz, lh_off = e
        est_end = lh_off + 30 + len((PREFIX + rel).encode("utf-8")) + 128 + comp_sz
        if not cur:
            cur = [e]
            span_start = lh_off
            span_end = est_end
        elif est_end - span_start <= 2 * 1024 * 1024 and lh_off - span_end <= 64 * 1024:
            cur.append(e)
            span_end = max(span_end, est_end)
        else:
            spans.append((span_start, span_end, cur))
            cur = [e]
            span_start = lh_off
            span_end = est_end
    if cur:
        spans.append((span_start, span_end, cur))
    print(f"[challenge-art] Coalesced into {len(spans)} HTTP Range spans")

    def download_span(span):
        s0, s1, items = span
        greq = urllib.request.Request(cdn_url, headers={"Range": f"bytes={s0}-{s1}"})
        with urllib.request.urlopen(greq, timeout=45) as r:
            buf = r.read()
        ok = 0
        for rel, method, comp_sz, uncomp_sz, lh_off in items:
            o = lh_off - s0
            sig, _, _, _, _, _, _, _, _, fn_len, ex_len = struct.unpack_from("<I5H3I2H", buf, o)
            assert sig == 0x04034B50, f"Bad local header sig for {rel}"
            d0 = o + 30 + fn_len + ex_len
            raw = buf[d0 : d0 + comp_sz]
            if method == 8:
                raw = zlib.decompress(raw, -15)
            assert len(raw) == uncomp_sz, f"Size mismatch {rel}: {len(raw)} != {uncomp_sz}"
            dst = os.path.join(CACHE_DIR, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, "wb") as wf:
                wf.write(raw)
            ok += 1
        return ok

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for n in ex.map(download_span, spans):
            done += n
    print(f"[challenge-art] Downloaded {done} files cleanly.")


def convert_assets(entries):
    """Converts cached maps/remake/challenge/*.webp into Vita-friendly JPEG/PNG bytes."""
    converted = {}
    for rel, *_ in entries:
        src = os.path.join(CACHE_DIR, rel)
        if not os.path.isfile(src):
            continue
        base = os.path.basename(rel)
        stem = os.path.splitext(base)[0]
        im = Image.open(src)
        buf = io.BytesIO()
        if stem in ("star", "icon"):
            im = im.convert("RGBA")
            target = (64, 64) if stem == "star" else (96, 96)
            im.thumbnail(target, Image.Resampling.LANCZOS)
            im.save(buf, format="PNG", optimize=True)
            pak_key = f"maps/remake/challenge/{stem}.png"
        else:
            # 3:4 card artwork -> crisp 144x192 JPEG Q82 (~7 KB each, 430 cards ≈ 3 MiB!)
            im = im.convert("RGB")
            if im.width > 144 or im.height > 192:
                im.thumbnail((144, 192), Image.Resampling.LANCZOS)
            im.save(buf, format="JPEG", quality=82, optimize=True)
            pak_key = f"maps/remake/challenge/{stem}.jpg"
        converted[pak_key] = buf.getvalue()
    return converted


def update_pak(new_items: dict[str, bytes]):
    t0 = time.time()
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1
        table = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        str_blob = f.read(str_sz)
        old_entries = []
        for noff, nlen, doff, dlen in table:
            name = str_blob[noff : noff + nlen].decode("utf-8")
            if name not in new_items:
                old_entries.append((name, doff, dlen))

        all_names = [name for name, _, _ in old_entries] + sorted(new_items.keys())
        # Build sorted index for deterministic O(log N) binary search in r4_pak.c!
        old_map = {name: (doff, dlen) for name, doff, dlen in old_entries}
        all_names.sort()

        str_parts = []
        name_meta = []
        cur_str = 0
        for name in all_names:
            b = name.encode("utf-8")
            name_meta.append((cur_str, len(b)))
            str_parts.append(b + b"\x00")
            cur_str += len(b) + 1
        new_str_blob = b"".join(str_parts)
        header_sz = 16 + len(all_names) * 16 + len(new_str_blob)
        data_start = (header_sz + 15) & ~15

        # Compute exact output offsets (16-byte aligned for fast Vita DMA reads)
        records = []
        cur_off = data_start
        for i, name in enumerate(all_names):
            dlen = len(new_items[name]) if name in new_items else old_map[name][1]
            records.append((name_meta[i][0], name_meta[i][1], cur_off, dlen))
            cur_off = (cur_off + dlen + 15) & ~15

        tmp_path = PAK_PATH + ".tmp"
        with open(tmp_path, "wb") as out:
            out.write(struct.pack("<4s3I", b"R4PK", 1, len(all_names), len(new_str_blob)))
            for rec in records:
                out.write(struct.pack("<4I", *rec))
            out.write(new_str_blob)
            if out.tell() < data_start:
                out.write(b"\x00" * (data_start - out.tell()))
            for i, name in enumerate(all_names):
                target_off = records[i][2]
                if out.tell() < target_off:
                    out.write(b"\x00" * (target_off - out.tell()))
                if name in new_items:
                    out.write(new_items[name])
                else:
                    src_off, src_len = old_map[name]
                    f.seek(src_off)
                    rem = src_len
                    while rem > 0:
                        chunk = f.read(min(rem, 1024 * 1024))
                        out.write(chunk)
                        rem -= len(chunk)
    os.replace(tmp_path, PAK_PATH)
    add_mb = sum(len(v) for v in new_items.values()) / 1024 / 1024
    print(f"[challenge-art] Updated {PAK_PATH}: {len(all_names)} files (+{len(new_items)} challenge arts, +{add_mb:.2f} MiB) in {time.time()-t0:.1f}s")


def main():
    idx = json.load(open(IDX_PATH, encoding="utf-8"))
    ch_entries = [e for e in idx["entries"] if e[0].startswith("maps/remake/challenge/") and e[0].endswith(".webp")]
    print(f"[challenge-art] Found {len(ch_entries)} challenge assets in v1.4.2 index")
    fetch_missing(ch_entries, idx["url"])
    converted = convert_assets(ch_entries)
    print(f"[challenge-art] Converted {len(converted)} assets")
    update_pak(converted)


if __name__ == "__main__":
    main()
