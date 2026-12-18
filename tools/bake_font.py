#!/usr/bin/env python3
"""
bake_font.py -- Scans all characters used across rich4-renew-app (Traditional +
Simplified via OpenCC + GB2312/Big5 common CJK + Japanese Kana/Kanji + ASCII/symbols)
and bakes a multi-size L4A4 font_atlas.bin (RFTA v3) for PS Vita 960x544 1:1 rendering.

Container layout (little endian, RFTA v3):
  char magic[4] "RFTA";
  int32 version = 3, num_sizes, num_glyphs, atlas_w, atlas_h;
  num_sizes  x int32[5] = px, stroke, ascent, descent, lineh (device px)
  num_glyphs x int32[9] = cp, size_index, x, y, w, h, xoff, yoff, advance (1/4 game px)
  atlas_w * atlas_h bytes L4A4: high nibble = luminance (0..15), low nibble = alpha (0..15)
"""
import glob
import json
import math
import os
import struct
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
UPSTREAM_SRC = os.path.join(ROOT, "upstream", "game", "src")
PORT_SRC = os.path.join(ROOT, "port", "src")
OUT_BIN = os.path.join(ROOT, "port", "assets", "font_atlas.bin")
PAK_PATH = os.path.join(ROOT, "port", "assets", "rich4.pak")

FONT_CANDIDATES = [
    os.environ.get("R4_FONT_PATH", ""),
    "C:/Windows/Fonts/msyhbd.ttc",
    "/mnt/c/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "/mnt/c/Windows/Fonts/msyh.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
]

# Symbol / pan-Unicode fallback fonts consulted strictly when the primary CJK font lacks a glyph
FALLBACK_FONT_CANDIDATES = [
    "C:/Windows/Fonts/seguisym.ttf",
    "/mnt/c/Windows/Fonts/seguisym.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/noto/NotoSansCJK-Bold.ttc",
    "C:/Windows/Fonts/segoeui.ttf",
    "/mnt/c/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/malgunbd.ttf",
    "/mnt/c/Windows/Fonts/malgunbd.ttf",
    "C:/Windows/Fonts/simsun.ttc",
    "/mnt/c/Windows/Fonts/simsun.ttc",
    "C:/Windows/Fonts/msgothic.ttc",
    "/mnt/c/Windows/Fonts/msgothic.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
]

# Sizes in PS Vita native 960x544 device pixels: (px, stroke_flag)
SIZES = [
    (12, 0),
    (12, 1),
    (15, 0),
    (15, 1),
    (20, 0),
    (20, 1),
    (26, 1),
    (44, 0),
]


def collect_charset() -> tuple[list[int], set[int]]:
    chars = set()
    game_chars = set()
    # Printable ASCII & common punctuation / currency / arrows / symbols / dice / stars
    for cp in range(0x20, 0x7F):
        chars.add(chr(cp))
        game_chars.add(chr(cp))
    extra_symbols = (
        "　、。，．・：；？！゛゜´｀¨＾￣＿ヽヾゝゞ〃仝々〆〇ー―‐／＼～∥｜…‥"
        "‘’“”（）〔〕［］｛｝〈〉《》「」『』【】＋－±×÷＝≠＜＞≦≧∞∴♂♀°′″℃￥＄¢£％＃＆＊＠§"
        "☆★○●◎◇◆□■△▲▽▼※〒→←↑↓↔⇒⇐⇑⇓⇔∀∃∧∨¬∩∪∫∬∮√∽∝∵∈∋⊆⊇⊂⊃∪∩"
        "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ"
        "♠♡♢♣♤♥♦♧♨♩♪♫♬♭♮♯✓✔✕✖✗✘✚✛✜✝✞✟✠✡✢✣✤✥✦✧✩✪✫✬✭✮✯✰"
        "─━│┃┄┅┆┇┈┉┊┋┌┍┎┏┐┑┒┓└┕┖┗┘┙┚┛├┝┞┟┠┣┤┥┦┧┨┫┬┭┮┯┰┱┲┳┴┵┶┷┸┹┺┻┼┽┾┿╀╁╂╃╄╅╆╇╈╉╊╋"
        "╔╦╗╠╬╣╚╩╝╒╤╕╞╪╡╘╧╛╓╥╖╟╫╢╙╨╜═║╭╮╯╰╱╲╳"
        "▀▁▂▃▄▅▆▇█▉▊▋▌▍▎▏▐░▒▓▔▕■□▢▣▤▥▦▧▨▩▪▫▬▭▮▯▰▱▲△▴▵▶▷▸▹►▻▼▽▾▿◀◁◂◃◄◅◆◇◈◉◊○◌◍◎●◐◑◒◓◔◕◖◗"
        "日元圓萬億兆元角分￥¥$€£₩฿↺↻⇄‹›«»∼⋯﹒﹗﹖︰﹔﹐﹑⚡✈☎☽☾⛵✉⌊⌋✶✷✸✹✺❂"
    )
    chars.update(extra_symbols)
    game_chars.update(extra_symbols)
    # Hiragana + Katakana + Fullwidth ASCII
    for cp in range(0x3040, 0x30FF + 1):
        chars.add(chr(cp))
        game_chars.add(chr(cp))
    for cp in range(0xFF01, 0xFF60 + 1):
        chars.add(chr(cp))
        game_chars.add(chr(cp))

    # Scan all upstream & port TS/JSON/MD files
    for base in [UPSTREAM_SRC, PORT_SRC, os.path.join(ROOT, "upstream", "docs", "rules")]:
        if not os.path.isdir(base):
            continue
        for pat in ("**/*.ts", "**/*.json", "**/*.js", "**/*.md"):
            for path in glob.glob(os.path.join(base, pat), recursive=True):
                try:
                    with open(path, "r", encoding="utf-8", errors="ignore") as f:
                        t = f.read()
                        chars.update(t)
                        game_chars.update(t)
                except OSError:
                    pass

    # Scan all map/remake JSON files inside rich4.pak so every landmark, street, stock, and event
    # character across all 18 maps (e.g. 噌, 岬) is covered in EVERY font size (12/15/20/26)!
    if os.path.isfile(PAK_PATH):
        try:
            with open(PAK_PATH, "rb") as pf:
                pdata = pf.read()
            magic, ver, count, _ = struct.unpack_from("<4s3I", pdata, 0)
            if magic == b"R4PK" and ver == 1:
                str_base = 16 + count * 16
                pak_json_count = 0
                for i in range(count):
                    noff, nlen, doff, dlen = struct.unpack_from("<4I", pdata, 16 + i * 16)
                    name = pdata[str_base + noff : str_base + noff + nlen].decode("utf-8", errors="ignore")
                    if name.endswith(".json") and (name.startswith("maps/") or name.startswith("hd_ui/")):
                        txt = pdata[doff : doff + dlen].decode("utf-8", errors="ignore")
                        chars.update(txt)
                        game_chars.update(txt)
                        pak_json_count += 1
                print(f"[bake_font] Scanned {pak_json_count} map/UI JSON files from rich4.pak")
        except OSError:
            pass

    # Scan opencc-js dictionaries so Traditional <-> Simplified live conversion never misses a char
    opencc_dir = os.path.join(ROOT, "upstream", "game", "node_modules", "opencc-js")
    if os.path.isdir(opencc_dir):
        for path in glob.glob(os.path.join(opencc_dir, "**", "*.js"), recursive=True):
            try:
                with open(path, "r", encoding="utf-8", errors="ignore") as f:
                    txt = f.read()
                    chars.update(txt)
                    # Also add simplified counterparts of game_chars lines from opencc pairs
                    for line in txt.splitlines():
                        if any(c in game_chars for c in line if ord(c) > 0x2E80):
                            game_chars.update(c for c in line if ord(c) > 0x2E80)
            except OSError:
                pass

    # Add GB2312 Level-1 + Level-2 & Big5 Level-1 via Python codecs to guarantee full daily CJK coverage
    # Keep ribbon_cps tightly scoped to characters actually used in game/port source + map JSONs + OpenCC (~3,000 chars)
    # so font_atlas.bin stays lean (~22 MiB) for real PS Vita 256 MiB RAM!
    ribbon_chars = set(game_chars)
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                s = bytes([hi, lo]).decode("gb2312")
                chars.update(s)
                if hi < 0xD8:  # GB2312 Level-1 (3,755 most common simplified chars)
                    game_chars.update(s)
            except UnicodeDecodeError:
                pass
    for hi in range(0xA4, 0xC7):
        for lo in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
            try:
                s = bytes([hi, lo]).decode("big5")
                chars.update(s)
                game_chars.update(s)  # Big5 Level-1 (5,401 common traditional chars)
            except UnicodeDecodeError:
                pass

    valid = lambda c: ord(c) >= 0x20 and not (0xD800 <= ord(c) <= 0xDFFF) and ord(c) <= 0xFFFF and c not in "\r\n\t"
    cps = sorted(ord(c) for c in chars if valid(c))
    banner_cps = {ord(c) for c in game_chars if valid(c)}
    ribbon_cps = {ord(c) for c in ribbon_chars if valid(c)}
    return cps, banner_cps, ribbon_cps


def read_font_cmap(font_path: str, face_index: int = 0) -> set[int]:
    """Read exact supported Unicode BMP codepoints (gid != 0) from TTF/OTF/TTC cmap table."""
    with open(font_path, "rb") as f:
        data = f.read()
    if data[:4] == b"ttcf":
        num_fonts = struct.unpack_from(">I", data, 8)[0]
        idx = min(face_index, max(0, num_fonts - 1))
        sfnt_off = struct.unpack_from(">I", data, 12 + idx * 4)[0]
    else:
        sfnt_off = 0
    num_tables = struct.unpack_from(">H", data, sfnt_off + 4)[0]
    cmap_off = None
    for i in range(num_tables):
        rec = sfnt_off + 12 + i * 16
        tag = data[rec : rec + 4]
        if tag == b"cmap":
            cmap_off = struct.unpack_from(">I", data, rec + 8)[0]
            break
    if cmap_off is None:
        return set()
    n_sub = struct.unpack_from(">H", data, cmap_off + 2)[0]
    subtables = []
    for i in range(n_sub):
        pid, eid, rel = struct.unpack_from(">HHI", data, cmap_off + 4 + i * 8)
        sub_off = cmap_off + rel
        fmt = struct.unpack_from(">H", data, sub_off)[0]
        # Prefer Unicode / Windows UCS-4 (fmt 12) and BMP (fmt 4)
        if pid in (0, 3) and fmt in (4, 12):
            prio = (0 if fmt == 12 else 1, 0 if pid == 3 else 1)
            subtables.append((prio, fmt, sub_off))
    subtables.sort()
    supported: set[int] = set()
    for _, fmt, sub_off in subtables:
        if fmt == 12:
            n_groups = struct.unpack_from(">I", data, sub_off + 12)[0]
            pos = sub_off + 16
            for _ in range(n_groups):
                start_cp, end_cp, start_gid = struct.unpack_from(">III", data, pos)
                pos += 12
                if start_cp > 0xFFFF:
                    continue
                hi = min(end_cp, 0xFFFF)
                for cp in range(start_cp, hi + 1):
                    gid = start_gid + (cp - start_cp)
                    if gid != 0:
                        supported.add(cp)
            if supported:
                return supported
        elif fmt == 4:
            seg_count = struct.unpack_from(">H", data, sub_off + 6)[0] // 2
            end_base = sub_off + 14
            start_base = end_base + seg_count * 2 + 2
            delta_base = start_base + seg_count * 2
            range_base = delta_base + seg_count * 2
            for s in range(seg_count):
                end_c = struct.unpack_from(">H", data, end_base + s * 2)[0]
                start_c = struct.unpack_from(">H", data, start_base + s * 2)[0]
                if start_c == 0xFFFF and end_c == 0xFFFF:
                    continue
                delta = struct.unpack_from(">h", data, delta_base + s * 2)[0]
                ro_pos = range_base + s * 2
                ro = struct.unpack_from(">H", data, ro_pos)[0]
                for cp in range(start_c, end_c + 1):
                    if ro == 0:
                        gid = (cp + delta) & 0xFFFF
                    else:
                        gid_off = ro_pos + ro + (cp - start_c) * 2
                        if gid_off + 2 > len(data):
                            gid = 0
                        else:
                            gid = struct.unpack_from(">H", data, gid_off)[0]
                            if gid != 0:
                                gid = (gid + delta) & 0xFFFF
                    if gid != 0:
                        supported.add(cp)
            if supported:
                return supported
    return supported


def find_fonts() -> list[tuple[str, set[int]]]:
    primary = None
    for p in FONT_CANDIDATES:
        if os.path.isfile(p):
            primary = p
            break
    if not primary:
        raise FileNotFoundError("No CJK TrueType/OpenType font found in FONT_CANDIDATES")
    fonts: list[tuple[str, set[int]]] = [(primary, read_font_cmap(primary))]
    seen = {os.path.realpath(primary)}
    for p in FALLBACK_FONT_CANDIDATES:
        if os.path.isfile(p):
            rp = os.path.realpath(p)
            if rp in seen:
                continue
            seen.add(rp)
            cm = read_font_cmap(p)
            if cm:
                fonts.append((p, cm))
    return fonts


def bake():
    font_chain = find_fonts()
    print(f"[bake_font] Primary font: {font_chain[0][0]} ({len(font_chain[0][1])} BMP glyphs)")
    for fp, cm in font_chain[1:]:
        print(f"[bake_font] Fallback font: {fp} ({len(cm)} BMP glyphs)")
    cps, banner_cps, ribbon_cps = collect_charset()
    print(f"[bake_font] Collected {len(cps)} unique codepoints ({len(banner_cps)} banner, {len(ribbon_cps)} ribbon subset)")

    # Pre-render all glyphs across SIZES
    size_meta = []
    rendered_items = []  # (cp, size_idx, w, h, xoff, yoff, adv_q4, l4a4_bytes)

    total_area = 0
    for s_idx, (px, stroke) in enumerate(SIZES):
        loaded_fonts = [ImageFont.truetype(fp, px) for fp, _ in font_chain]
        primary_font = loaded_fonts[0]
        ascent, descent = primary_font.getmetrics()
        pad = 1 if stroke else 0
        lineh = max(px + 2 + pad * 2, int(round((ascent + descent) * 1.05)) + pad * 2)
        size_meta.append((px, stroke, ascent + pad, descent + pad, lineh))
        if px >= 40:
            use_cps = [ord(c) for c in "0123456789+-.,/$%"]
        elif px >= 20 and stroke == 0:
            use_cps = sorted(ribbon_cps)
        else:
            use_cps = cps if px <= 16 else sorted(banner_cps)

        fb_hits = 0
        skipped_notdef = 0
        for cp in use_cps:
            # Always keep ASCII space even if some unusual cmap omits it
            if cp == 0x20:
                adv_q4 = max(4, int(round(primary_font.getlength(" ") * 4.0)))
                rendered_items.append((cp, s_idx, 0, 0, 0, 0, adv_q4, b""))
                continue

            font = None
            for fi, (_, cm) in enumerate(font_chain):
                if cp in cm:
                    font = loaded_fonts[fi]
                    if fi > 0:
                        fb_hits += 1
                    break
            if font is None:
                skipped_notdef += 1
                continue

            ch = chr(cp)
            adv = font.getlength(ch)
            adv_q4 = max(4, int(round(adv * 4.0)))
            bbox = font.getbbox(ch)
            if bbox is None or bbox[2] <= bbox[0] or bbox[3] <= bbox[1]:
                # Whitespace glyph
                rendered_items.append((cp, s_idx, 0, 0, 0, 0, adv_q4, b""))
                continue

            # Align fallback font baseline vertically with primary font ascent
            f_asc, _ = font.getmetrics()
            y_shift = ascent - f_asc if font is not primary_font else 0

            x0, y0, x1, y1 = bbox
            gw = x1 - x0
            gh = y1 - y0
            if stroke:
                # Silky CSS-style soft drop-shadow + subtle translucent rim instead of chunky hard black outline!
                sw = gw + 2
                sh = gh + 2
                im_fill = Image.new("L", (sw, sh), 0)
                ImageDraw.Draw(im_fill).text((-x0 + 1, -y0 + 1), ch, font=font, fill=255)
                fa = np.asarray(im_fill, dtype=np.float32) * (1.0 / 255.0)
                sh_w = 0.65 if px <= 16 else 0.75
                rim_w = 0.26 if px <= 16 else 0.36
                sa = np.zeros_like(fa)
                # Drop shadow directly below (+y) and down-right (+x, +y)
                sa[1:, :] = np.maximum(sa[1:, :], fa[:-1, :] * sh_w)
                sa[1:, 1:] = np.maximum(sa[1:, 1:], fa[:-1, :-1] * (sh_w * 0.72))
                # Subtle soft rim around thin edges for crisp legibility on bright backgrounds
                sa[:, 1:] = np.maximum(sa[:, 1:], fa[:, :-1] * rim_w)
                sa[:, :-1] = np.maximum(sa[:, :-1], fa[:, 1:] * rim_w)
                sa[:-1, :] = np.maximum(sa[:-1, :], fa[1:, :] * (rim_w * 1.1))
                out_a = fa + sa * (1.0 - fa)
                mask = out_a > 1e-4
                lum = np.zeros_like(out_a)
                lum[mask] = fa[mask] / out_a[mask]
                l4 = np.clip(np.rint(lum * 15.0), 0, 15).astype(np.uint8)
                a4 = np.clip(np.rint(out_a * 15.0), 0, 15).astype(np.uint8)
                packed = np.where(mask, (l4 << 4) | a4, 0).astype(np.uint8)
                gw, gh = sw, sh
                x0 -= 1
                y0 -= 1
                data = packed.tobytes()
            else:
                # Render 8-bit grayscale mask: luminance = 15 (white), alpha rounded to 4-bit
                im = Image.new("L", (gw, gh), 0)
                ImageDraw.Draw(im).text((-x0, -y0), ch, font=font, fill=255)
                raw = np.asarray(im, dtype=np.float32)
                a4 = np.clip(np.rint(raw * (15.0 / 255.0)), 0, 15).astype(np.uint8)
                packed = np.where(a4 > 0, (0xF0 | a4), 0).astype(np.uint8)
                data = packed.tobytes()

            rendered_items.append((cp, s_idx, gw, gh, x0, y0 + y_shift, adv_q4, data))
            total_area += (gw + 1) * (gh + 1)
        print(
            f"[bake_font] Rasterized size[{s_idx}] px={px} stroke={stroke} "
            f"({len(use_cps) - skipped_notdef} glyphs, {fb_hits} fallback, {skipped_notdef} skipped-notdef) lineh={lineh}"
        )

    # Pack into shelf atlas of width 4096
    atlas_w = 4096
    # Sort packing order by height descending for tight shelf packing, while preserving (cp, size_idx) sort for glyph table!
    pack_indices = [i for i, it in enumerate(rendered_items) if it[2] > 0 and it[3] > 0]
    pack_indices.sort(key=lambda i: (-rendered_items[i][3], -rendered_items[i][2]))

    coords = [(0, 0)] * len(rendered_items)
    cur_x = 1
    cur_y = 1
    row_h = 0
    for idx in pack_indices:
        _, _, gw, gh, _, _, _, _ = rendered_items[idx]
        if cur_x + gw + 1 > atlas_w:
            cur_y += row_h + 1
            cur_x = 1
            row_h = 0
        coords[idx] = (cur_x, cur_y)
        cur_x += gw + 1
        if gh > row_h:
            row_h = gh

    atlas_h = cur_y + row_h + 2
    # Align atlas_h to multiple of 8
    atlas_h = (atlas_h + 7) & ~7
    print(f"[bake_font] Packed {len(rendered_items)} glyphs into {atlas_w}x{atlas_h} L4A4 atlas ({atlas_w * atlas_h / 1048576:.2f} MiB)")

    atlas_buf = bytearray(atlas_w * atlas_h)
    for idx in pack_indices:
        _, _, gw, gh, _, _, _, data = rendered_items[idx]
        px_x, px_y = coords[idx]
        for row in range(gh):
            dst_off = (px_y + row) * atlas_w + px_x
            src_off = row * gw
            atlas_buf[dst_off : dst_off + gw] = data[src_off : src_off + gw]

    # Sort glyph records strictly by (cp, size_idx) as required by rf3_font.c binary search!
    order = sorted(range(len(rendered_items)), key=lambda i: (rendered_items[i][0], rendered_items[i][1]))

    os.makedirs(os.path.dirname(OUT_BIN), exist_ok=True)
    with open(OUT_BIN, "wb") as f:
        # Header: magic "RFTA", version=3, num_sizes, num_glyphs, atlas_w, atlas_h
        f.write(b"RFTA")
        f.write(struct.pack("<5i", 3, len(size_meta), len(order), atlas_w, atlas_h))
        for px, stroke, asc, desc, lh in size_meta:
            f.write(struct.pack("<5i", px, stroke, asc, desc, lh))
        for idx in order:
            cp, s_idx, gw, gh, xoff, yoff, adv_q4, _ = rendered_items[idx]
            gx, gy = coords[idx]
            f.write(struct.pack("<9i", cp, s_idx, gx, gy, gw, gh, xoff, yoff, adv_q4))
        f.write(atlas_buf)

    sz_mb = os.path.getsize(OUT_BIN) / 1048576.0
    print(f"[bake_font] Wrote {OUT_BIN} ({sz_mb:.2f} MiB)")


if __name__ == "__main__":
    bake()
