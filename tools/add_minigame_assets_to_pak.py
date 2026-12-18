#!/usr/bin/env python3
"""Adds missing official Android 1.4.2 minigame assets to port/assets/rich4.pak:
1. All 81 maps/remake/maker/sea-roam/*.png (converted from APK .webp)
2. maps/remake/maker/sea-games/games.json
3. Pre-baked 8-note triangle-wave scale audio/effect/flag_0..7.ogg matching ss-games.ts FLAG_HZ.
"""
import io
import math
import os
import struct
import subprocess
import tempfile
import time
import wave
import zipfile
from PIL import Image

ROOT = "/vol1/1000/DeepSeek Work/Rich4/rich4_v12/rich4"
APK_PATH = "/vol1/1000/DeepSeek Work/Rich4/rich4-1.4.2.apk"
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")

FLAG_HZ = [392, 440, 494, 523, 587, 659, 698, 784]


def synth_flag_ogg(hz: float, secs: float = 0.24, vol: float = 0.42, sr: int = 22050) -> bytes:
    """Synthesizes a crisp triangle wave matching ss-games.ts tone(hz, 0.22, vol) -> OGG Vorbis."""
    n_samples = int(sr * (secs + 0.04))
    pcm = bytearray(n_samples * 2)
    attack = int(0.02 * sr)
    decay_end = int(secs * sr)
    for i in range(n_samples):
        t = i / sr
        phase = (t * hz) % 1.0
        # Pure triangle wave in [-1, 1]
        tri = 4.0 * abs(phase - 0.5) - 1.0
        if i < attack:
            env = i / max(1, attack)
        elif i < decay_end:
            u = (i - attack) / max(1, decay_end - attack)
            env = math.pow(0.001, u)
        else:
            env = 0.0
        sample = max(-32767, min(32767, int(tri * env * vol * 32767)))
        struct.pack_into("<h", pcm, i * 2, sample)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as wf:
        wav_path = wf.name
    ogg_path = wav_path + ".ogg"
    try:
        with wave.open(wav_path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(bytes(pcm))
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", wav_path, "-c:a", "libvorbis", "-q:a", "4", ogg_path],
            check=True,
        )
        with open(ogg_path, "rb") as f:
            return f.read()
    finally:
        for p in (wav_path, ogg_path):
            if os.path.exists(p):
                os.unlink(p)


def main():
    t0 = time.time()
    updates: dict[str, bytes] = {}

    # 1. Extract sea-roam/*.webp -> PNG & sea-games/games.json from Android 1.4.2 APK
    with zipfile.ZipFile(APK_PATH, "r") as zf:
        for name in sorted(zf.namelist()):
            if name.startswith("assets/public/assets/maps/remake/maker/sea-roam/") and name.endswith(".webp"):
                rel = name[len("assets/public/assets/"):].rsplit(".", 1)[0] + ".png"
                im = Image.open(io.BytesIO(zf.read(name))).convert("RGBA")
                buf = io.BytesIO()
                im.save(buf, format="PNG", optimize=True)
                updates[rel] = buf.getvalue()
            elif name == "assets/public/assets/maps/remake/maker/sea-games/games.json":
                updates["maps/remake/maker/sea-games/games.json"] = zf.read(name)

    # 2. Synthesize 8 musical scale flag notes
    for i, hz in enumerate(FLAG_HZ):
        updates[f"audio/effect/flag_{i}.ogg"] = synth_flag_ogg(hz)

    add_mb = sum(len(v) for v in updates.values()) / (1024 * 1024)
    print(f"[minigame-pak] Prepared {len(updates)} files ({add_mb:.2f} MiB) in {time.time() - t0:.1f}s")

    # 3. Repack R4PK atomically
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1
        raw_ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        entry_meta = [
            (strs[noff : noff + nlen].decode("utf-8"), doff, dsz)
            for noff, nlen, doff, dsz in raw_ents
        ]

    keep_map = {nm: (doff, dsz) for nm, doff, dsz in entry_meta if nm not in updates}
    all_names = sorted(list(keep_map.keys()) + list(updates.keys()))
    str_pool = bytearray()
    name_meta = {}
    for nm in all_names:
        b = nm.encode("utf-8")
        name_meta[nm] = (len(str_pool), len(b))
        str_pool.extend(b)
        str_pool.append(0)

    hdr_size = 16 + len(all_names) * 16 + len(str_pool)
    data_off = (hdr_size + 15) & ~15
    tmp_path = PAK_PATH + ".tmp"
    ents_out = []
    cur_off = data_off

    with open(PAK_PATH, "rb") as fin, open(tmp_path, "wb") as fout:
        fout.write(b"\x00" * data_off)
        for nm in all_names:
            noff, nlen = name_meta[nm]
            if nm in updates:
                blob = updates[nm]
                fout.write(blob)
                dsz = len(blob)
            else:
                old_off, dsz = keep_map[nm]
                fin.seek(old_off)
                rem = dsz
                while rem > 0:
                    chunk = fin.read(min(rem, 4 * 1024 * 1024))
                    if not chunk:
                        raise EOFError(f"Unexpected EOF reading {nm}")
                    fout.write(chunk)
                    rem -= len(chunk)
            ents_out.append((noff, nlen, cur_off, dsz))
            cur_off += dsz
            pad = (-cur_off) & 15
            if pad:
                fout.write(b"\x00" * pad)
                cur_off += pad

        fout.seek(0)
        fout.write(struct.pack("<4s3I", b"R4PK", 1, len(all_names), len(str_pool)))
        for e in ents_out:
            fout.write(struct.pack("<4I", *e))
        fout.write(str_pool)

    os.replace(tmp_path, PAK_PATH)
    print(f"[minigame-pak] Repacked {PAK_PATH}: {len(all_names)} files ({cur_off / (1024*1024):.1f} MiB) in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
