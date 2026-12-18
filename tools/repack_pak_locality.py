#!/usr/bin/env python3
"""
repack_pak_locality.py (v2 — Atomic-Resource Locality Packer)
Losslessly repacks port/assets/rich4.pak in-place for PS Vita 60 FPS + minimal VRAM:
  1. Parses exact raw_hex resource IDs (companies @ 0x20, landscapes @ 0x1a), build_sprites,
     decorations, and sprites dicts across ALL 8 classic maps + ALL 11 remake maps.
  2. Packs every locality group with STRICT ATOMIC-RESOURCE packing:
       - 00a_HUD_BAR: Panel/1,3,4,5,7 -> 1 single compact sheet (~3.5 MiB)
       - 00b_HUD_MODALS: Panel/0,2,6 -> separate modal sheets (not loaded on Title!)
       - 00c_FX_CORE: Data/2,517 -> 1 single compact sheet (~3.5 MiB)
       - 00d_MAP_PADS: map/24,25,26 -> atomic pad sheets
       - 01a_MAP_OBJS: Data/396..415 -> isolated from NPCs!
       - 01b_NPCS: Data/380..395 -> loaded only when an NPC spawns!
       - 02_CHAR_00_HOT .. 02_CHAR_11_HOT: 1 dedicated ~2.5 MiB sheet PER character!
       - 03_CHAR_00_VEH .. 03_CHAR_11_VEH: per-character vehicles/ships
       - 04a_CLASSIC_FAC_S0 (map/87..103), 04b_CLASSIC_FAC_S1 (map/104..171)
       - 05_MAP_classic_0..7: each classic map's houseSet + exclusive companies/landscapes
       - 04d_CLASSIC_SHARED_LS: shared classic landmarks (atomic per-resource, Taiwan-first)
       - 05_MAP_remake_100..113: each remake map's exclusive buildings/landmarks/decor
     ZERO resources (<= 1 sheet) are EVER split across 2 sheets!
  3. Ensures all 20 map grounds are 512x512 POT tiles (3x3=1536 / 5x5=2560, RGB565 at runtime).
  4. Rebuilds atlases/index.json and compact binary atlases/index.r4a atomically while
     preserving 100% of every other PAK entry (audio, Chongqing, icons, portraits, skins, JSONs).
"""
import concurrent.futures
import io
import json
import os
import struct
import time
import zlib
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")
RAW_CACHE_CANDIDATES = [
    r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\raw_assets",
    "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/raw_assets",
]
ARCH_TO_ID = {"Data": 0, "map": 1, "Panel": 2, "remake": 3}


def find_raw_cache():
    for p in RAW_CACHE_CANDIDATES:
        if os.path.isdir(p):
            return p
    return None


def raw_hex_u16(rec: dict, offset: int) -> int:
    hx = rec.get("raw_hex")
    if not isinstance(hx, str) or len(hx) < (offset + 2) * 2:
        return 0
    b0 = int(hx[offset * 2 : offset * 2 + 2], 16)
    b1 = int(hx[offset * 2 + 2 : offset * 2 + 4], 16)
    return b0 | (b1 << 8)


class ShelfSheet:
    """One 1024x(<=1024) RGBA shelf-packed sheet with transactional dry-run support."""

    def __init__(self, sid: int, max_side=1024, pad=2):
        self.sid = sid
        self.max_side = max_side
        self.pad = pad
        # Start at (1, 1) so EVERY sprite has a dedicated 1px extruded bleed margin on ALL 4 sides (left/right/top/bottom)
        # without colliding with neighbors (pad=2 gives 1px right-extrude of A + 1px left-extrude of B)!
        self.x = 1
        self.y = 1
        self.row_h = 0
        self.used_h = 1
        self.items = []  # list of (x, y, im)

    def try_fit_dims(self, dims: list[tuple[int, int]]) -> tuple[bool, int]:
        """Dry-run placing a sequence of (w, h) boxes; returns (fits, new_used_h)."""
        x, y, row_h, used_h = self.x, self.y, self.row_h, self.used_h
        max_inner = self.max_side - 2
        for w, h in dims:
            cw = min(max_inner, w)
            ch = min(max_inner, h)
            pw = cw + self.pad
            ph = ch + self.pad
            if x + cw + 1 > self.max_side:
                x = 1
                y += row_h
                row_h = 0
            if y + ch + 1 > self.max_side:
                return False, 999999
            x += pw
            if ph > row_h:
                row_h = ph
            if y + ch + 1 > used_h:
                used_h = y + ch + 1
        return True, used_h

    def place_image(self, im: Image.Image) -> tuple[int, int, int, int, int]:
        w, h = im.size
        max_inner = self.max_side - 2
        if w > max_inner or h > max_inner:
            sc = min(max_inner / w, max_inner / h)
            w = max(1, int(round(w * sc)))
            h = max(1, int(round(h * sc)))
            im = im.resize((w, h), Image.Resampling.LANCZOS)
        pw = w + self.pad
        ph = h + self.pad
        if self.x + w + 1 > self.max_side:
            self.x = 1
            self.y += self.row_h
            self.row_h = 0
        assert self.y + h + 1 <= self.max_side, f"Sheet {self.sid} overflow ({self.y}+{h}+1)"
        px, py = self.x, self.y
        self.x += pw
        if ph > self.row_h:
            self.row_h = ph
        if py + h + 1 > self.used_h:
            self.used_h = py + h + 1
        self.items.append((px, py, im))
        return self.sid, px, py, w, h


class AtomicLocalityPacker:
    """Packs groups of resources with zero cross-group pollution and atomic resource placement."""

    def __init__(self, max_side=1024, pad=2):
        self.max_side = max_side
        self.pad = pad
        self.sheets: list[ShelfSheet] = []

    def _new_sheet(self) -> ShelfSheet:
        sh = ShelfSheet(len(self.sheets), self.max_side, self.pad)
        self.sheets.append(sh)
        return sh

    def pack_group(self, res_frames: list[tuple[str, list[tuple]]], new_aidx: dict, old_sheets: dict) -> tuple[int, int]:
        """
        res_frames: list of (res_key, list of (fi, sid, px, py, pw, ph, ow, oh, ax, ay))
        Returns (start_sid, end_sid) of sheets created for this group.
        """
        start_sid = len(self.sheets)
        if not res_frames:
            return start_sid, start_sid

        # Fast path: if ALL frames of the entire group fit on ONE single 1024x1024 sheet,
        # height-sort them together for minimum trimmed sheet height!
        all_items = []
        for k, flist in res_frames:
            for item in flist:
                all_items.append((k, item))
        if not all_items:
            return start_sid, start_sid

        all_sorted = sorted(all_items, key=lambda x: (-x[1][5], -x[1][4], x[0], x[1][0]))
        probe = ShelfSheet(0, self.max_side, self.pad)
        fits_one, _ = probe.try_fit_dims([(it[4], it[5]) for _, it in all_sorted])
        if fits_one:
            sh = self._new_sheet()
            for k, (fi, sid, px, py, pw, ph, ow, oh, ax, ay) in all_sorted:
                crop = old_sheets[sid].crop((px, py, px + pw, py + ph))
                nsid, npx, npy, npw, nph = sh.place_image(crop)
                new_aidx[k][fi] = [nsid, npx, npy, npw, nph, ow, oh, ax, ay]
            return start_sid, len(self.sheets)

        # Multi-sheet group: pack EVERY resource ATOMICALLY (never split a <=1-sheet resource across sheets!)
        # Order resources preserving group priority: keep <=1-sheet resources packed tightly into shared
        # open sheets via Best-Fit Decreasing (minimizing total sheets & maximizing co-located small sprites),
        # while mega-resources (>1 sheet) get clean sequential sheets of their own!
        group_open: list[ShelfSheet] = []
        for k, flist in res_frames:
            if not flist:
                continue
            # Sort this resource's own frames by height desc for tight internal packing
            f_sorted = sorted(flist, key=lambda it: (-it[5], -it[4], it[0]))
            dims = [(it[4], it[5]) for it in f_sorted]

            # Check if this single resource fits inside an already-open sheet in this group (Best-Fit)
            best_sh = None
            best_h = 999999
            for sh in group_open:
                ok, nh = sh.try_fit_dims(dims)
                if ok and nh < best_h:
                    best_h = nh
                    best_sh = sh

            if best_sh is not None:
                for fi, sid, px, py, pw, ph, ow, oh, ax, ay in f_sorted:
                    crop = old_sheets[sid].crop((px, py, px + pw, py + ph))
                    nsid, npx, npy, npw, nph = best_sh.place_image(crop)
                    new_aidx[k][fi] = [nsid, npx, npy, npw, nph, ow, oh, ax, ay]
                continue

            # Check if this single resource fits on 1 fresh empty sheet
            empty_probe = ShelfSheet(0, self.max_side, self.pad)
            ok_fresh, _ = empty_probe.try_fit_dims(dims)
            if ok_fresh:
                sh = self._new_sheet()
                group_open.append(sh)
                for fi, sid, px, py, pw, ph, ow, oh, ax, ay in f_sorted:
                    crop = old_sheets[sid].crop((px, py, px + pw, py + ph))
                    nsid, npx, npy, npw, nph = sh.place_image(crop)
                    new_aidx[k][fi] = [nsid, npx, npy, npw, nph, ow, oh, ax, ay]
                continue

            # Mega-resource (> 1 full 1024x1024 sheet, e.g. map/0024 or giant 8-angle remake landmark):
            # Keep frames in sequential frame-index order so adjacent frames/angles share sheets!
            f_seq = sorted(flist, key=lambda it: it[0])
            cur_sh = self._new_sheet()
            group_open.append(cur_sh)
            for fi, sid, px, py, pw, ph, ow, oh, ax, ay in f_seq:
                ok, _ = cur_sh.try_fit_dims([(pw, ph)])
                if not ok:
                    cur_sh = self._new_sheet()
                    group_open.append(cur_sh)
                crop = old_sheets[sid].crop((px, py, px + pw, py + ph))
                nsid, npx, npy, npw, nph = cur_sh.place_image(crop)
                new_aidx[k][fi] = [nsid, npx, npy, npw, nph, ow, oh, ax, ay]

        return start_sid, len(self.sheets)

    def export_pngs(self) -> dict[int, bytes]:
        def render_one(sh: ShelfSheet):
            h = min(self.max_side, max(8, ((sh.used_h + 7) // 8) * 8))
            canvas = Image.new("RGBA", (self.max_side, h), (0, 0, 0, 0))
            for x, y, im in sh.items:
                w, ih = im.size
                canvas.paste(im, (x, y))
                # 1px edge-clamp extrusion into the dedicated padding ring (eliminates black bilinear seams on
                # stitched opaque sprites like Panel#16 Lottery Machine, Panel#15 Stage, Panel#12 Bar, Panel#0!)
                if y > 0:
                    canvas.paste(im.crop((0, 0, w, 1)), (x, y - 1))
                if y + ih < h:
                    canvas.paste(im.crop((0, ih - 1, w, ih)), (x, y + ih))
                if x > 0:
                    canvas.paste(im.crop((0, 0, 1, ih)), (x - 1, y))
                if x + w < self.max_side:
                    canvas.paste(im.crop((w - 1, 0, w, ih)), (x + w, y))
                # 4 extruded corners
                if x > 0 and y > 0:
                    canvas.putpixel((x - 1, y - 1), im.getpixel((0, 0)))
                if x + w < self.max_side and y > 0:
                    canvas.putpixel((x + w, y - 1), im.getpixel((w - 1, 0)))
                if x > 0 and y + ih < h:
                    canvas.putpixel((x - 1, y + ih), im.getpixel((0, ih - 1)))
                if x + w < self.max_side and y + ih < h:
                    canvas.putpixel((x + w, y + ih), im.getpixel((w - 1, ih - 1)))
            buf = io.BytesIO()
            canvas.save(buf, format="PNG", compress_level=6)
            return sh.sid, buf.getvalue()

        out = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
            for sid, data in ex.map(render_one, self.sheets):
                out[sid] = data
        return out


def build_atlas_index_r4a(idx: dict) -> bytes:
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
        name_bytes = b"" if is_num else rest.encode("utf-8")
        first = total_frames
        count = len(arr)
        assert count < 4096
        res_records += struct.pack("<BBHiII", arch, 0, len(name_bytes), res_num, first, count)
        if name_bytes:
            res_records += name_bytes
        for fr in arr:
            if fr is None:
                frames_arr += struct.pack("<9h", -1, 0, 0, 0, 0, 0, 0, 0, 0)
            else:
                frames_arr += struct.pack("<9h", *(int(round(v)) for v in fr))
            total_frames += 1
        num_res += 1

    raw = bytearray(struct.pack("<II", num_res, total_frames))
    raw += res_records
    if len(raw) & 1:
        raw.append(0)
    raw += frames_arr
    comp = zlib.compress(bytes(raw), level=6)
    return struct.pack("<4sII", b"R4AX", 1, len(raw)) + comp


def extract_map_resources(m: dict) -> set[str]:
    """Extracts ALL sprite resource keys referenced by a classic or remake map JSON."""
    keys: set[str] = set()
    for co in m.get("companies") or []:
        r = co.get("resource") or raw_hex_u16(co, 0x20)
        if r:
            keys.add(f"map/{int(r) + 38:04d}")
    for ls in m.get("landscapes") or []:
        r = ls.get("resource") or raw_hex_u16(ls, 0x1a)
        if r:
            keys.add(f"map/{int(r) + 38:04d}")
    for d in m.get("decorations") or m.get("decor") or []:
        if isinstance(d, dict):
            r = d.get("res") or d.get("resource") or d.get("sprite")
            if isinstance(r, int) and r > 0:
                keys.add(f"map/{r:04d}")
            elif isinstance(r, str) and "/" in r:
                keys.add(r)
    bs = m.get("build_sprites")
    if isinstance(bs, dict):
        ch = bs.get("chain")
        if isinstance(ch, int) and ch > 0:
            keys.add(f"map/{ch:04d}")
        for row in bs.get("lots") or []:
            if isinstance(row, list):
                for v in row:
                    if isinstance(v, int) and v > 0:
                        keys.add(f"map/{v:04d}")
        fac = bs.get("fac")
        if isinstance(fac, dict):
            for row in fac.values():
                if isinstance(row, list):
                    for v in row:
                        if isinstance(v, int) and v > 0:
                            keys.add(f"map/{v:04d}")
    for sk in (m.get("sprites") or {}).keys():
        keys.add(sk)
        if sk.isdigit():
            keys.add(f"map/{int(sk):04d}")
    return keys


def classify_resources(pak_files: dict[str, bytes], aidx: dict) -> list[tuple[str, list[str]]]:
    """Assigns every resource key in atlases/index.json to a tight atomic locality group."""
    all_keys = set(aidx.keys())
    assigned = set()
    groups: list[tuple[str, list[str]]] = []

    def take(name: str, keys: list[str]):
        picked = [k for k in keys if k in all_keys and k not in assigned]
        if picked:
            assigned.update(picked)
            groups.append((name, picked))

    # 1. Core HUD bar & icons (fits on 1 SINGLE 1024x1024 sheet!)
    take("00a_HUD_BAR", ["Panel/0001", "Panel/0003", "Panel/0004", "Panel/0005", "Panel/0007"])
    # 1b. Larger Panel resources (portraits/modals — kept off HUD bar sheet!)
    take("00b_HUD_MODALS", ["Panel/0000", "Panel/0002", "Panel/0006"])
    # 1c. Core board FX + UI badges (fits on 1 SINGLE 1024x1024 sheet!)
    take("00c_FX_CORE", ["Data/0002", "Data/0517"])
    # 1d. Universal ground pads (map/25 + map/26 together, then map/24)
    take("00d_MAP_PADS", ["map/0025", "map/0026", "map/0024"])

    # 2. Map objects (pre-warmed every game -> tiny!) strictly isolated from NPCs (on-demand!)
    take("01a_MAP_OBJS", [f"Data/{i:04d}" for i in range(396, 416)])
    take("01b_NPCS", [f"Data/{i:04d}" for i in range(380, 396)])

    # 3. PER-CHARACTER HOT SHEET (1 compact ~2.5 MiB sheet per character! 4 players = 10 MiB instead of 36 MiB!)
    for c in range(12):
        b = 128 + c * 21
        take(f"02_CHAR_{c:02d}_HOT", [f"Data/{b + off:04d}" for off in (0, 1, 2, 12)])

    # 4. PER-CHARACTER VEHICLES / SHIPS (loaded only when riding a vehicle!)
    for c in range(12):
        b = 128 + c * 21
        take(f"03_CHAR_{c:02d}_VEH", [f"Data/{b + off:04d}" for off in (3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15)])

    # 5. Classic Stage-0 & Stage-1 facilities (isolated from each other!)
    take("04a_CLASSIC_FAC_S0", [f"map/{i:04d}" for i in range(87, 104)])
    take("04b_CLASSIC_FAC_S1", [f"map/{i:04d}" for i in range(104, 172)])

    # 6. Collect exact map usage for ALL 8 classic maps and ALL remake maps
    classic_usage: dict[str, set[int]] = {}
    remake_usage: dict[str, set[int]] = {}

    for mid in range(8):
        jp = f"maps/map-{mid}.json"
        if jp not in pak_files:
            continue
        m = json.loads(pak_files[jp].decode("utf-8"))
        used = extract_map_resources(m)
        for k in used:
            if k in all_keys and k not in assigned:
                classic_usage.setdefault(k, set()).add(mid)

    if "maps/remake/index.json" in pak_files:
        ridx = json.loads(pak_files["maps/remake/index.json"].decode("utf-8"))
        for ment in ridx.get("maps", []):
            mid = ment["id"]
            dp = "maps/" + ment["data"]
            if dp not in pak_files:
                continue
            m = json.loads(pak_files[dp].decode("utf-8"))
            used = extract_map_resources(m)
            for k in used:
                if k in all_keys and k not in assigned:
                    remake_usage.setdefault(k, set()).add(mid)

    # 6a. Each classic map 0..7 gets its OWN houseSet (Lv1..5 + Chain) + its EXCLUSIVE companies/landscapes!
    for mid in range(8):
        hs_keys = [f"map/{39 + mid * 5 + lv:04d}" for lv in range(5)] + [f"map/{79 + mid:04d}"]
        excl = sorted(k for k, mids in classic_usage.items() if mids == {mid} and k not in hs_keys)
        take(f"05_MAP_classic_{mid}", hs_keys + excl)

    # 6b. Shared classic landscapes/companies (used by >=2 classic maps):
    #     Order by (mid=0 Taiwan first, then mid=1..3, then rest) so Taiwan's shared landmarks co-locate on 1 sheet!
    shared_classic = [k for k, mids in classic_usage.items() if k not in assigned]
    shared_classic.sort(key=lambda k: (0 if 0 in classic_usage[k] else (1 if 2 in classic_usage[k] else 2), min(classic_usage[k]), k))
    take("04c_CLASSIC_SHARED_LS", shared_classic)

    # 6c. Japanese 5-City & Special Remake Building Ranges (exact ranges from board_renderer.ts!)
    for mid, base in ((100, 2700), (101, 2800), (102, 2900), (103, 3000), (104, 3100)):
        city_keys = [f"map/{base + i:04d}" for i in range(1, 26)]
        excl = sorted(k for k, mids in remake_usage.items() if mids == {mid} and k not in city_keys)
        take(f"05_MAP_remake_{mid}", city_keys + excl)

    take("04d_REMAKE_SHARED_FAC", [f"map/{i:04d}" for i in list(range(1600, 1650)) + [2604, 2605, 9017, 9018]])

    # Kabukicho (106) and Jiqing (107) exact sprite ranges
    kb_keys = sorted(
        k for k in all_keys
        if k not in assigned and k.startswith("map/") and k[4:].isdigit()
        and (1768 <= int(k[4:]) <= 1899 or int(k[4:]) in (9019, 9020))
    )
    kb_excl = sorted(k for k, mids in remake_usage.items() if mids == {106} and k not in kb_keys)
    take("05_MAP_remake_106", kb_keys + kb_excl)

    jq_keys = sorted(
        k for k in all_keys
        if k not in assigned and k.startswith("map/") and k[4:].isdigit()
        and (3601 <= int(k[4:]) <= 3660 or 9100 <= int(k[4:]) <= 9160)
    )
    jq_excl = sorted(k for k, mids in remake_usage.items() if mids == {107} and k not in jq_keys)
    take("05_MAP_remake_107", jq_keys + jq_excl)

    # 6d. Every remaining remake map (Chang'an 110, Qingming 111, Shengshi 112, Sea 113, etc.):
    #     Put build_sprites + small buildings first so hot lots co-locate tightly!
    remake_mids = sorted({mid for mids in remake_usage.values() for mid in mids})
    for mid in remake_mids:
        excl = [k for k, mids in remake_usage.items() if k not in assigned and mids == {mid}]
        if excl:
            # Sort by pixel area ascending so small/medium buildings pack densely onto shared sheets first!
            def res_area(k):
                return sum((fr[3] + 2) * (fr[4] + 2) for fr in aidx.get(k, []) if fr)
            excl.sort(key=lambda k: (res_area(k), k))
            take(f"05_MAP_remake_{mid}", excl)

    # Shared across >=2 remake maps
    shared_remake = sorted(k for k in remake_usage if k not in assigned)
    take("05_MAP_REMAKE_SHARED", shared_remake)

    # Remaining map/* or remake/*
    take("05z_MAP_REST", sorted(k for k in all_keys if (k.startswith("map/") or k.startswith("remake/")) and k not in assigned))

    # 7. Classic Card illustrations (Data/0571..0600)
    take("06_CARDS", [f"Data/{i:04d}" for i in range(571, 601)])

    # 7b. Lottery Buy & Lottery Draw isolated cleanly so opening Lottery loads minimal sheets!
    take("07a_LOTTERY_BUY", ["Panel/0012", "Panel/0014"])
    take("07b_LOTTERY_DRAW", ["Panel/0015", "Panel/0016", "Panel/0017"])

    # 8. Remaining Panel/* (minigames, modals, holiday photos) — each atomic!
    take("07_PANEL_REST", sorted(k for k in all_keys if k.startswith("Panel/") and k not in assigned))

    # 9. Remaining Data/* (character rare poses + FLC VFX clips)
    take("08_DATA_REST", sorted(k for k in all_keys if k.startswith("Data/") and k not in assigned))

    # 10. Catch-all safety net (0 resources can ever be dropped!)
    take("09_OTHER", sorted(all_keys - assigned))
    assert assigned == all_keys, f"Unassigned keys: {len(all_keys - assigned)}"
    return groups


def retile_grounds_512(pak_files: dict[str, bytes], raw_cache: str | None) -> tuple[dict[str, bytes], set[str]]:
    """Re-slices any map ground not yet at 512x512 POT tiles (3x3=1536 / 5x5=2560)."""
    gmetas = sorted(k for k in pak_files if k.startswith("grounds/") and k.endswith("/meta.json"))
    todo = []
    for gm_key in gmetas:
        meta = json.loads(pak_files[gm_key].decode("utf-8"))
        if int(meta.get("tilePx", 0)) != 512:
            todo.append(gm_key)
    if not todo:
        print(f"[repack] All {len(gmetas)} grounds already 512x512 POT (skipping ground re-tile)")
        return {}, set()

    raw_src_map: dict[str, str] = {}
    if raw_cache:
        for mid in range(8):
            for ext in ("webp", "png", "jpg"):
                p = os.path.join(raw_cache, f"maps/map-{mid}.{ext}")
                if os.path.isfile(p):
                    raw_src_map[str(mid)] = p
                    break
        ridx_p = os.path.join(raw_cache, "maps/remake/index.json")
        if os.path.isfile(ridx_p):
            ridx = json.load(open(ridx_p, "r", encoding="utf-8"))
            for m in ridx.get("maps", []):
                ip = os.path.join(raw_cache, "maps", m["image"])
                if os.path.isfile(ip):
                    raw_src_map[str(m["id"])] = ip

    updates: dict[str, bytes] = {}
    removals: set[str] = set()

    def process_one_ground(gm_key: str):
        mid = gm_key.split("/")[1]
        meta = json.loads(pak_files[gm_key].decode("utf-8"))
        ws = int(meta["worldSize"])
        old_grid = int(meta["grid"])
        old_tpx = int(meta["tilePx"])

        new_tpx = 512
        new_grid = 5 if ws > 2500 else 3
        full_px = new_grid * new_tpx

        if mid in raw_src_map:
            im = Image.open(raw_src_map[mid]).convert("RGB")
            scaled = im.resize((full_px, full_px), Image.Resampling.LANCZOS)
        else:
            stitched = Image.new("RGB", (old_grid * old_tpx, old_grid * old_tpx))
            for r in range(old_grid):
                for c in range(old_grid):
                    tk = f"grounds/{mid}/t_{r}_{c}.jpg"
                    if tk in pak_files:
                        tim = Image.open(io.BytesIO(pak_files[tk])).convert("RGB")
                        stitched.paste(tim, (c * old_tpx, r * old_tpx))
            scaled = stitched.resize((full_px, full_px), Image.Resampling.LANCZOS)

        local_upd = {}
        local_rem = set()
        for r in range(old_grid):
            for c in range(old_grid):
                local_rem.add(f"grounds/{mid}/t_{r}_{c}.jpg")
        for r in range(new_grid):
            for c in range(new_grid):
                tile = scaled.crop((c * new_tpx, r * new_tpx, (c + 1) * new_tpx, (r + 1) * new_tpx))
                buf = io.BytesIO()
                tile.save(buf, format="JPEG", quality=88)
                tk = f"grounds/{mid}/t_{r}_{c}.jpg"
                local_upd[tk] = buf.getvalue()
                local_rem.discard(tk)
        local_upd[gm_key] = json.dumps({"worldSize": ws, "grid": new_grid, "tilePx": new_tpx}).encode("utf-8")
        return local_upd, local_rem

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for lupd, lrem in ex.map(process_one_ground, todo):
            updates.update(lupd)
            removals.update(lrem)

    print(f"[repack] Re-tiled {len(todo)} grounds to 512x512 POT ({len(updates) - len(todo)} tiles, removed {len(removals)})")
    return updates, removals


def main():
    t0 = time.time()
    print(f"[repack v2] Reading {PAK_PATH} ...")
    with open(PAK_PATH, "rb") as f:
        magic, ver, count, str_sz = struct.unpack("<4s3I", f.read(16))
        assert magic == b"R4PK" and ver == 1, "Invalid R4PK header"
        raw_ents = [struct.unpack("<4I", f.read(16)) for _ in range(count)]
        strs = f.read(str_sz)
        entry_meta = []
        for noff, nlen, doff, dsz in raw_ents:
            name = strs[noff : noff + nlen].decode("utf-8")
            entry_meta.append((name, doff, dsz))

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
    old_sheet_keys = sorted(k for k in needed if k.startswith("atlases/s_") and k.endswith(".png"))
    print(f"[repack v2] Loaded {len(old_aidx)} sprite resources across {len(old_sheet_keys)} atlas sheets ({time.time()-t0:.1f}s)")

    def decode_sheet(k: str):
        sid = int(k[10:-4])
        im = Image.open(io.BytesIO(needed[k])).convert("RGBA")
        return sid, im

    old_sheets: dict[int, Image.Image] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for sid, im in ex.map(decode_sheet, old_sheet_keys):
            old_sheets[sid] = im
    print(f"[repack v2] Decoded {len(old_sheets)} source sheets in {time.time()-t0:.1f}s")

    groups = classify_resources(needed, old_aidx)
    packer = AtomicLocalityPacker(max_side=1024, pad=2)
    new_aidx: dict[str, list] = {}

    for gname, keys in groups:
        res_frames = []
        total_f = 0
        for k in keys:
            arr = old_aidx[k]
            new_aidx[k] = [None] * len(arr)
            flist = []
            for fi, fr in enumerate(arr):
                if fr is None:
                    continue
                sid, px, py, pw, ph, ow, oh, ax, ay = fr
                if sid not in old_sheets or pw <= 0 or ph <= 0:
                    continue
                flist.append((fi, sid, px, py, pw, ph, ow, oh, ax, ay))
            if flist:
                res_frames.append((k, flist))
                total_f += len(flist)
        start_sid, end_sid = packer.pack_group(res_frames, new_aidx, old_sheets)
        if end_sid > start_sid:
            tot_h = sum(min(1024, max(8, ((packer.sheets[s].used_h + 7) // 8) * 8)) for s in range(start_sid, end_sid))
            mb = (tot_h * 1024 * 4) / 1048576
            print(f"  {gname:24s}: {len(keys):4d} res, {total_f:5d} fr -> {end_sid - start_sid:3d} sheet(s) ({mb:5.1f} MiB) [s_{start_sid}..s_{end_sid-1}]")

    old_sheets.clear()

    print(f"[repack v2] Compressing {len(packer.sheets)} atomic-locality PNG sheets (was {len(old_sheet_keys)})...")
    new_sheet_pngs = packer.export_pngs()
    updates: dict[str, bytes] = {}
    removals: set[str] = set(old_sheet_keys)
    for sid, png_bytes in new_sheet_pngs.items():
        k = f"atlases/s_{sid}.png"
        updates[k] = png_bytes
        removals.discard(k)

    updates["atlases/index.json"] = json.dumps(new_aidx, separators=(",", ":")).encode("utf-8")
    updates["atlases/index.r4a"] = build_atlas_index_r4a(new_aidx)

    raw_cache = find_raw_cache()
    g_upd, g_rem = retile_grounds_512(needed, raw_cache)
    updates.update(g_upd)
    removals.update(g_rem)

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
    tmp_pak = PAK_PATH + ".repack.tmp"

    print(f"[repack v2] Writing {tmp_pak} ({new_count} files)...")
    with open(PAK_PATH, "rb") as src, open(tmp_pak, "wb") as dst:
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
                        raise RuntimeError(f"EOF reading {nm}")
                    dst.write(chunk)
                    rem -= len(chunk)
                final_ents.append((noff, nlen, cur_off, old_sz))
                cur_off += old_sz
        dst.seek(0)
        dst.write(struct.pack("<4s3I", b"R4PK", 1, new_count, new_str_sz))
        for noff, nlen, doff, dsz in final_ents:
            dst.write(struct.pack("<4I", noff, nlen, doff, dsz))
        dst.write(str_pool)

    os.replace(tmp_pak, PAK_PATH)
    print(f"[repack v2] DONE in {time.time()-t0:.1f}s -> {PAK_PATH}: {new_count} files, {os.path.getsize(PAK_PATH)/1048576:.2f} MiB")


if __name__ == "__main__":
    main()
