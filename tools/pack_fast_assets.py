#!/usr/bin/env python3
"""
Builds and packs fast-boot binary acceleration assets for PS Vita & Desktop:
  1. hd_ui/ui_skins.r4s  -- zlib-compressed bit-exact dump of all 35 UiSkins SDF textures (< 8ms load on Vita!)
  2. atlases/index.r4a   -- zlib-compressed compact binary Int16 sprite index (eliminates 20k+ JS arrays & 950 KiB JSON.parse!)
  3. port/assets/rich4_bundle.qbc -- pre-compiled stripped QuickJS-ng bytecode (zero JS parse/compile on Vita!)
Updates port/assets/rich4.pak cleanly in-place (preserving sorted R4PK v1 index!).
"""
import glob
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib

ROOT_WIN = r"c:\Users\14218\Documents\GitHub\rich4"
ROOT_WSL = "/mnt/c/Users/14218/Documents/GitHub/rich4"
PAK_PATH = os.path.join(ROOT_WIN, "port", "assets", "rich4.pak")
BUNDLE_JS_WSL = f"{ROOT_WSL}/port/assets/rich4_bundle.js"
BUNDLE_QBC_WSL = f"{ROOT_WSL}/port/assets/rich4_bundle.qbc"
DESKTOP_BIN_WSL = f"{ROOT_WSL}/port/build-desktop/rich4_game"

ARCH_TO_ID = {"Data": 0, "map": 1, "Panel": 2, "remake": 3}


def build_ui_skins_r4s() -> bytes:
    tmp_win = os.path.join(ROOT_WIN, "port", "build-desktop", "_tmp_skins")
    tmp_wsl = f"{ROOT_WSL}/port/build-desktop/_tmp_skins"
    shutil.rmtree(tmp_win, ignore_errors=True)
    os.makedirs(tmp_win, exist_ok=True)
    try:
        # Remove stale QBC temporarily if present so desktop runs our newest bundle.js cleanly
        cmd = [
            "wsl", "--exec", DESKTOP_BIN_WSL,
            "--root", f"{ROOT_WSL}/port",
            "--dump-skins", tmp_wsl,
            "--frames", "1",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if res.returncode != 0:
            print(res.stderr[-2000:])
            raise RuntimeError("dump-skins failed")
        files = sorted(glob.glob(os.path.join(tmp_win, "*.bin")))
        if len(files) < 30:
            raise RuntimeError(f"Expected >= 30 skin dumps, got {len(files)}")
        payload = bytearray()
        for fp in files:
            name = os.path.splitext(os.path.basename(fp))[0].encode("utf-8")
            with open(fp, "rb") as f:
                raw = f.read()
            w, h, lin = struct.unpack_from("<HHH", raw, 0)
            px = raw[6:]
            assert len(px) == w * h * 4, f"Bad pixel size for {name}"
            payload += struct.pack("<HHHH", len(name), w, h, lin)
            payload += name
            payload += px
        comp = zlib.compress(bytes(payload), level=6)
        out = struct.pack("<4sIII", b"R4SK", 1, len(files), len(payload)) + comp
        print(f"  [OK] hd_ui/ui_skins.r4s: {len(files)} skins, raw={len(payload)/1024:.1f} KiB -> zlib={len(out)/1024:.1f} KiB")
        return out
    finally:
        shutil.rmtree(tmp_win, ignore_errors=True)


def build_atlas_index_r4a(index_json_bytes: bytes) -> bytes:
    idx = json.loads(index_json_bytes.decode("utf-8"))
    res_records = bytearray()
    frames_arr = bytearray()
    num_res = 0
    total_frames = 0

    for k, arr in idx.items():
        if "/" not in k:
            continue
        arch_s, rest = k.split("/", 1)
        arch = ARCH_TO_ID.get(arch_s)
        if arch is None:
            continue
        is_num = rest.isdigit()
        res_num = int(rest) if is_num else -1
        # Keep string name only when non-numeric (or leading-zero mismatch isn't needed since numeric uses res_num!)
        name_bytes = b"" if is_num else rest.encode("utf-8")
        first = total_frames
        count = len(arr)
        assert count < 4096, f"Too many frames ({count}) in {k}"
        res_records += struct.pack("<BBHiII", arch, 0, len(name_bytes), res_num, first, count)
        if name_bytes:
            res_records += name_bytes
        for fr in arr:
            if fr is None:
                frames_arr += struct.pack("<9h", -1, 0, 0, 0, 0, 0, 0, 0, 0)
            else:
                assert len(fr) == 9, f"Unexpected frame tuple len in {k}"
                for v in fr:
                    assert -32768 <= int(v) <= 32767, f"Out-of-int16 value {v} in {k}"
                frames_arr += struct.pack("<9h", *(int(v) for v in fr))
            total_frames += 1
        num_res += 1

    raw = bytearray(struct.pack("<II", num_res, total_frames))
    raw += res_records
    if len(raw) & 1:
        raw.append(0)
    raw += frames_arr

    comp = zlib.compress(bytes(raw), level=6)
    out = struct.pack("<4sII", b"R4AX", 1, len(raw)) + comp
    print(f"  [OK] atlases/index.r4a: {num_res} resources, {total_frames} frames, raw={len(raw)/1024:.1f} KiB -> zlib={len(out)/1024:.1f} KiB")
    return out


def update_pak(pak_path: str, updates: dict[str, bytes]) -> None:
    """Safely updates/inserts entries into R4PK v1 without touching existing data blobs (only rewrites header+index+new blobs!)."""
    with open(pak_path, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1, "Not R4PK v1"
        raw_ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        entries = []
        for noff, nlen, doff, dsz in raw_ents:
            name = strs[noff : noff + nlen].decode("utf-8")
            entries.append((name, doff, dsz))

    # Build fresh sorted map (existing unmodified entries keep original bytes; updated/new entries come from `updates`)
    keep = [(nm, doff, dsz) for (nm, doff, dsz) in entries if nm not in updates]
    all_names = sorted([nm for nm, _, _ in keep] + list(updates.keys()))

    new_str_pool = bytearray()
    name_meta = {}
    for nm in all_names:
        b = nm.encode("utf-8")
        name_meta[nm] = (len(new_str_pool), len(b))
        new_str_pool += b + b"\x00"

    new_count = len(all_names)
    new_str_sz = len(new_str_pool)
    new_hdr_end = 16 + new_count * 16 + new_str_sz
    # Align data start to 16 bytes
    data_start = (new_hdr_end + 15) & ~15

    # Stream-copy into sibling temp file then atomic replace (safe even for 660 MiB PAK!)
    tmp_pak = pak_path + ".tmp"
    old_map = {nm: (doff, dsz) for nm, doff, dsz in keep}

    print(f"  [PAK] Rewriting {pak_path} ({new_count} files)...")
    with open(pak_path, "rb") as src, open(tmp_pak, "wb") as dst:
        # Reserve header + table + strings
        dst.write(b"\x00" * data_start)
        final_ents = []
        cur_off = data_start
        for nm in all_names:
            noff, nlen = name_meta[nm]
            if nm in updates:
                blob = updates[nm]
                dst.write(blob)
                final_ents.append((noff, nlen, cur_off, len(blob)))
                cur_off += len(blob)
            else:
                old_off, old_sz = old_map[nm]
                src.seek(old_off)
                rem = old_sz
                while rem > 0:
                    chunk = src.read(min(4 * 1024 * 1024, rem))
                    if not chunk:
                        raise RuntimeError(f"Unexpected EOF reading {nm}")
                    dst.write(chunk)
                    rem -= len(chunk)
                final_ents.append((noff, nlen, cur_off, old_sz))
                cur_off += old_sz

        # Write real header, entry table, and string table at offset 0
        dst.seek(0)
        dst.write(struct.pack("<4s3I", b"R4PK", 1, new_count, new_str_sz))
        for noff, nlen, doff, dsz in final_ents:
            dst.write(struct.pack("<4I", noff, nlen, doff, dsz))
        dst.write(new_str_pool)

    os.replace(tmp_pak, pak_path)
    print(f"  [OK] Updated {pak_path}: {new_count} files, {os.path.getsize(pak_path)/1048576:.2f} MiB")


def main():
    # 1. Compile rich4_bundle.qbc FIRST (ensures --dump-skins and future boots use the latest bundle!)
    qbc_win = os.path.join(ROOT_WIN, "port", "assets", "rich4_bundle.qbc")
    if os.path.exists(qbc_win):
        os.remove(qbc_win)
    r = subprocess.run(
        ["wsl", "--exec", DESKTOP_BIN_WSL, "--compile-bc", BUNDLE_JS_WSL, BUNDLE_QBC_WSL],
        capture_output=True, text=True, timeout=60,
    )
    if r.returncode != 0:
        print(r.stderr)
        sys.exit(r.returncode)
    print(" ", r.stderr.strip())

    # 2. Extract atlases/index.json from rich4.pak -> build atlases/index.r4a
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        idx_bytes = None
        for noff, nlen, doff, dsz in ents:
            if strs[noff : noff + nlen] == b"atlases/index.json":
                f.seek(doff)
                idx_bytes = f.read(dsz)
                break
    assert idx_bytes is not None, "atlases/index.json not found in PAK"
    r4a_bytes = build_atlas_index_r4a(idx_bytes)

    # 3. Dump bit-exact UiSkins SDF textures -> build hd_ui/ui_skins.r4s
    r4s_bytes = build_ui_skins_r4s()

    # 4. Pack both into port/assets/rich4.pak
    update_pak(PAK_PATH, {
        "hd_ui/ui_skins.r4s": r4s_bytes,
        "atlases/index.r4a": r4a_bytes,
    })


if __name__ == "__main__":
    main()
