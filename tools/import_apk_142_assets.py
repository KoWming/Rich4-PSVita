#!/usr/bin/env python3
"""Imports missing Android 1.4.2 gameplay assets from rich4-1.4.2.apk into port/assets/rich4.pak.

Assets imported & optimized for PS Vita (960x544 OLED, SGX543 <=1024px textures, MP3 BGM):
  1. maps/remake/rt/*                   -> 26 RGBA PNGs (stopwatch clock-face/hand + 12x2 wait animations)
  2. maps/remake/{changan,qingming,nanjing}/intro/* -> JPEG city scroll paintings & ink vortexes
  3. maps/remake/{changan,qingming,nanjing,jiqing}/places/* -> 215 period-authentic Panel overrides + places.json
  4. maps/remake/{changan,qingming,nanjing}/music/* -> 35 exclusive regional MP3 BGM tracks (96kbps 44.1kHz)
  5. maps/remake/qingming/ling/*        -> 324 Water Margin hero cards (hans/hant/thumb JPEG)
  6. maps/remake/qingming/exam/examiner.png + qingming/games/chars.json + maps/remake/quit/*
"""
import concurrent.futures
import io
import json
import os
import struct
import subprocess
import tempfile
import time
import zipfile
from PIL import Image

ROOT = "/vol1/1000/DeepSeek Work/Rich4/rich4_v12/rich4"
APK_PATH = "/vol1/1000/DeepSeek Work/Rich4/rich4-1.4.2.apk"
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")
PREFIX = "assets/public/assets/"


def has_real_alpha(im: Image.Image) -> bool:
    if im.mode not in ("RGBA", "LA", "PA"):
        return False
    a = im.convert("RGBA").getchannel("A")
    return a.getextrema()[0] < 250


def encode_img(im: Image.Image, target_w: int, target_h: int, force_png: bool = False, quality: int = 85) -> tuple[bytes, str]:
    if im.size != (target_w, target_h):
        im = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    if force_png or has_real_alpha(im):
        im.convert("RGBA").save(buf, format="PNG", optimize=True)
        return buf.getvalue(), ".png"
    im.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue(), ".jpg"


def fit_size(w: int, h: int, max_w: int, max_h: int) -> tuple[int, int]:
    scale = min(1.0, max_w / max(1, w), max_h / max(1, h))
    return max(2, int(round(w * scale))), max(2, int(round(h * scale)))


def transcode_m4a_to_mp3(args: tuple[str, bytes]) -> tuple[str, bytes]:
    out_key, raw = args
    with tempfile.NamedTemporaryFile(suffix=".m4a", delete=False) as tf_in:
        tf_in.write(raw)
        in_path = tf_in.name
    out_path = in_path + ".mp3"
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-i", in_path,
                "-vn", "-c:a", "libmp3lame", "-b:a", "96k", "-ac", "2", "-ar", "44100",
                out_path,
            ],
            check=True,
        )
        with open(out_path, "rb") as f:
            return out_key, f.read()
    finally:
        for p in (in_path, out_path):
            if os.path.exists(p):
                os.remove(p)


def convert_img_job(args: tuple[str, bytes, int, int, bool, int]) -> tuple[str, bytes]:
    base_key, raw, max_w, max_h, force_png, quality = args
    im = Image.open(io.BytesIO(raw))
    tw, th = fit_size(im.width, im.height, max_w, max_h)
    data, ext = encode_img(im, tw, th, force_png=force_png, quality=quality)
    return base_key + ext, data


def main():
    t0 = time.time()
    z = zipfile.ZipFile(APK_PATH, "r")
    names = set(z.namelist())
    updates: dict[str, bytes] = {}
    img_jobs: list[tuple[str, bytes, int, int, bool, int]] = []
    audio_jobs: list[tuple[str, bytes]] = []

    # 1. Realtime Mode sprites (rt/*.webp -> PNG)
    for n in sorted(names):
        if n.startswith(PREFIX + "maps/remake/rt/") and n.endswith(".webp"):
            rel = n[len(PREFIX):]
            base = rel[:-5]
            is_clock = "clock-" in rel
            sz = 200 if is_clock else 160
            img_jobs.append((base, z.read(n), sz, sz, True, 90))

    # 2. Time-travel Intros (changan, qingming, nanjing)
    for m in ("changan", "qingming", "nanjing"):
        for stem, mw, mh in (("city", 960, 640), ("vortex", 512, 512)):
            p = f"{PREFIX}maps/remake/{m}/intro/{stem}.webp"
            if p in names:
                img_jobs.append((f"maps/remake/{m}/intro/{stem}", z.read(p), mw, mh, False, 86))

    # 3. Qingming examiner, chars.json, quit icons
    p_exam = PREFIX + "maps/remake/qingming/exam/examiner.webp"
    if p_exam in names:
        img_jobs.append(("maps/remake/qingming/exam/examiner", z.read(p_exam), 340, 520, True, 90))
    p_chars = PREFIX + "maps/remake/qingming/games/chars.json"
    if p_chars in names:
        updates["maps/remake/qingming/games/chars.json"] = z.read(p_chars)
    for n in sorted(names):
        if n.startswith(PREFIX + "maps/remake/quit/") and n.endswith(".webp"):
            rel = n[len(PREFIX):]
            img_jobs.append((rel[:-5], z.read(n), 256, 256, True, 90))

    # 4. Qingming Water Margin Hero Cards (ling/*.webp + ling/thumb/*.webp -> JPEG)
    for n in sorted(names):
        if n.startswith(PREFIX + "maps/remake/qingming/ling/") and n.endswith(".webp"):
            rel = n[len(PREFIX):]
            is_thumb = "/thumb/" in rel
            mw, mh = (96, 96) if is_thumb else (260, 390)
            img_jobs.append((rel[:-5], z.read(n), mw, mh, False, 84))

    # 5. Period-Authentic Place Scene Overrides (changan, qingming, nanjing, jiqing)
    #    Convert each frame at ~1.25x logical stage resolution (capped at 800x600 / 768px) and rewrite places.json!
    place_json_records: dict[str, dict[str, list]] = {}
    place_file_targets: dict[tuple[str, str], tuple[int, int]] = {}
    for m in ("changan", "qingming", "nanjing", "jiqing"):
        jp = f"{PREFIX}maps/remake/{m}/places/places.json"
        if jp not in names:
            continue
        raw_j = json.loads(z.read(jp))
        place_json_records[m] = raw_j
        for key, arr in raw_j.items():
            fn, lw, lh = arr[0], float(arr[1]), float(arr[2])
            # Supersample 1.25x over 640x480 logical coords (Vita stage is 1.133x), clamp safely under 800x600!
            tw = min(800, max(32, int(round(lw * 1.25))))
            th = min(600, max(32, int(round(lh * 1.25))))
            k = (m, fn)
            prev = place_file_targets.get(k)
            if prev is None or (tw * th > prev[0] * prev[1]):
                place_file_targets[k] = (tw, th)

    place_ext_map: dict[tuple[str, str], str] = {}
    def convert_place_job(args):
        m, fn, raw, mw, mh = args
        im = Image.open(io.BytesIO(raw))
        tw, th = fit_size(im.width, im.height, mw, mh)
        data, ext = encode_img(im, tw, th, force_png=False, quality=86)
        new_fn = fn.rsplit(".", 1)[0] + ext
        pak_key = f"maps/remake/{m}/places/{new_fn}"
        return m, fn, new_fn, pak_key, data

    place_jobs = []
    for (m, fn), (mw, mh) in sorted(place_file_targets.items()):
        ap = f"{PREFIX}maps/remake/{m}/places/{fn}"
        if ap in names:
            place_jobs.append((m, fn, z.read(ap), mw, mh))

    # 6. Exclusive Regional BGM (.m4a -> 96kbps .mp3 for Vita audio_vita.c)
    for m in ("changan", "qingming", "nanjing"):
        pre = f"{PREFIX}maps/remake/{m}/music/"
        for n in sorted(names):
            if n.startswith(pre) and n.endswith(".m4a"):
                rel = n[len(PREFIX):-4] + ".mp3"
                audio_jobs.append((rel, z.read(n)))

    print(f"[apk142] Queued: {len(img_jobs)} images, {len(place_jobs)} place sprites, {len(audio_jobs)} music tracks")

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for k, data in ex.map(convert_img_job, img_jobs):
            updates[k] = data
        for m, fn, new_fn, pak_key, data in ex.map(convert_place_job, place_jobs):
            updates[pak_key] = data
            place_ext_map[(m, fn)] = new_fn

    # Write updated places.json with actual .png / .jpg filenames
    for m, raw_j in place_json_records.items():
        rewritten = {}
        for key, arr in raw_j.items():
            fn = arr[0]
            new_fn = place_ext_map.get((m, fn), fn)
            rewritten[key] = [new_fn, *arr[1:]]
        updates[f"maps/remake/{m}/places/places.json"] = json.dumps(rewritten, separators=(",", ":")).encode("utf-8")

    img_mb = sum(len(v) for v in updates.values()) / 1048576
    print(f"[apk142] Encoded {len(updates)} image/json files ({img_mb:.1f} MiB) in {time.time()-t0:.1f}s. Transcoding {len(audio_jobs)} MP3s...")

    t_aud = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for k, data in ex.map(transcode_m4a_to_mp3, audio_jobs):
            updates[k] = data
    aud_mb = sum(len(updates[k]) for k, _ in audio_jobs) / 1048576
    print(f"[apk142] Transcoded {len(audio_jobs)} MP3 tracks ({aud_mb:.1f} MiB) in {time.time()-t_aud:.1f}s. Repacking R4PK...")

    # Read existing R4PK TOC and merge cleanly
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1
        ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        pool = f.read(str_sz)
        entry_meta = [(pool[noff:noff + nlen].decode("utf-8"), doff, dsz) for noff, nlen, doff, dsz in ents]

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
    tmp_pak = PAK_PATH + ".apk142.tmp"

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
    print(
        f"[apk142] DONE! {PAK_PATH} ({os.path.getsize(PAK_PATH)/1048576:.1f} MiB, {new_count} files, "
        f"+{len(updates)} imported) in {time.time()-t0:.1f}s"
    )


if __name__ == "__main__":
    main()
