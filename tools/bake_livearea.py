#!/usr/bin/env python3
"""
Generates PlayStation Vita LiveArea & Boot Splash 8-bit indexed-palette PNG assets for RichMan 4:
- port/sce_sys/icon0.png (128x128 8-bit PNG — circular-safe PS Vita Home Screen bubble icon)
- port/sce_sys/pic0.png (960x544 8-bit PNG — seamless HD Title Screen + bottom loading bar)
- port/sce_sys/livearea/contents/bg.png (840x500 8-bit PNG — LiveArea a1 panorama with zero gate overlap)
- port/sce_sys/livearea/contents/startup.png (280x158 8-bit PNG — official HD Rich4 logo gate clear of Start pill)
Also syncs port/build-vita/sce_sys_clean/sce_sys when present and optionally writes a 1:1 Vita mockup preview.
"""
import math
import os
import shutil
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW_CANDIDATES = [
    "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/raw_assets",
    r"C:\Users\14218\.gemini\antigravity\brain\4c131d84-031b-454c-94fc-39dd4abe28c6\scratch\raw_assets",
]
RAW = next((p for p in RAW_CANDIDATES if os.path.isdir(p)), RAW_CANDIDATES[0])
SCE = os.path.join(ROOT, "port", "sce_sys")
SCE_CLEAN = os.path.join(ROOT, "port", "build-vita", "sce_sys_clean", "sce_sys")
LIVEAREA_SRC = os.path.join(ROOT, "port", "assets_src", "livearea")
FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
]


def get_font(sz: int):
    for p in FONT_CANDIDATES:
        if os.path.isfile(p):
            return ImageFont.truetype(p, sz)
    return ImageFont.load_default()


def save_8bit_png(im: Image.Image, out_path: str, transparent=False):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if transparent:
        rgba = im.convert("RGBA")
        q = rgba.quantize(colors=255, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
    else:
        rgb = im.convert("RGB")
        q = rgb.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    q.save(out_path, format="PNG", optimize=True)
    print(f"[livearea] Wrote {out_path} ({im.width}x{im.height}, mode={q.mode}, {os.path.getsize(out_path)} bytes)")


def lerp_rgb(c0, c1, t):
    return (
        int(round(c0[0] + (c1[0] - c0[0]) * t)),
        int(round(c0[1] + (c1[1] - c0[1]) * t)),
        int(round(c0[2] + (c1[2] - c0[2]) * t)),
    )


def make_sunburst_overlay(w: int, h: int, cx: float, cy: float, radius: float, rays=16, max_alpha=68, color=(255, 240, 165)):
    """Analytic 16-ray radial-masked golden sunburst glow (smooth fade, zero banding)."""
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = ov.load()
    r2_max = radius * radius
    two_pi = math.pi * 2.0
    for y in range(h):
        dy = y - cy
        dy2 = dy * dy
        for x in range(w):
            dx = x - cx
            d2 = dx * dx + dy2
            if d2 >= r2_max or d2 < 1e-4:
                continue
            d = math.sqrt(d2)
            rn = d / radius
            # Radial envelope: bright near center, smooth falloff to 0 at edge
            if rn < 0.14:
                rad_env = 1.0
            else:
                t = (rn - 0.14) / 0.86
                rad_env = (1.0 - t) ** 1.45
            ang = math.atan2(dy, dx)
            # Smooth alternating rays
            wave = 0.5 + 0.5 * math.cos(ang * rays)
            ray_f = 0.25 + 0.75 * (wave ** 1.35)
            a = int(round(max_alpha * rad_env * ray_f))
            if a > 0:
                px[x, y] = (color[0], color[1], color[2], a)
    return ov


def make_sticker(src: Image.Image, target_px: int, outline_px: int = 8, angle_deg: float = 0.0, shadow_offset=(0, 8)):
    """Turns a transparent HD character cutout into a crisp white-outlined comic sticker with soft drop shadow."""
    im = src.convert("RGBA")
    sc = min(target_px / im.width, target_px / im.height)
    im = im.resize((max(1, int(round(im.width * sc))), max(1, int(round(im.height * sc)))), Image.Resampling.LANCZOS)
    if abs(angle_deg) > 0.1:
        im = im.rotate(angle_deg, resample=Image.Resampling.BICUBIC, expand=True)

    pad = outline_px + max(abs(shadow_offset[0]), abs(shadow_offset[1])) + 16
    cw, ch = im.width + pad * 2, im.height + pad * 2
    canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    alpha = im.split()[3]

    # Expanded crisp white comic sticker outline via circular MaxFilter passes
    padded_a = Image.new("L", (cw, ch), 0)
    padded_a.paste(alpha, (pad, pad))
    # Iterative 3px max filter approximates smooth Euclidean dilation cleanly
    dil = padded_a
    steps = max(1, outline_px // 2)
    for _ in range(steps):
        dil = dil.filter(ImageFilter.MaxFilter(5))
    dil = dil.filter(ImageFilter.GaussianBlur(radius=1.1))
    # Harden alpha ramp for a clean anti-aliased comic rim
    lut = [min(255, max(0, int((v - 45) * 2.2))) for v in range(256)]
    rim_a = dil.point(lut)

    # Soft dark-navy drop shadow underneath the white sticker
    sh_a = rim_a.filter(ImageFilter.GaussianBlur(radius=6.0)).point(lambda v: int(v * 0.42))
    shadow = Image.new("RGBA", (cw, ch), (10, 20, 50, 0))
    shadow.putalpha(sh_a)
    canvas.alpha_composite(shadow, (shadow_offset[0], shadow_offset[1]))

    # Crisp white sticker backing
    white_rim = Image.new("RGBA", (cw, ch), (255, 255, 255, 0))
    white_rim.putalpha(rim_a)
    canvas.alpha_composite(white_rim, (0, 0))

    # Crisp original character artwork on top
    canvas.alpha_composite(im, (pad, pad))
    return canvas


def draw_sparkle(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill=(255, 252, 220, 245)):
    """4-point gleaming star glint."""
    ir = r * 0.24
    pts = [
        (cx, cy - r),
        (cx + ir, cy - ir),
        (cx + r, cy),
        (cx + ir, cy + ir),
        (cx, cy + r),
        (cx - ir, cy + ir),
        (cx - r, cy),
        (cx - ir, cy - ir),
    ]
    d.polygon(pts, fill=fill)


def draw_rich4_ribbon(base: Image.Image, x: int, y: int, w: int, h: int, text: str, font_sz: int):
    """Exact Rich4 glossy golden pill ribbon (.ribbon) rendered at 2x coordinates."""
    d = ImageDraw.Draw(base)
    r = h // 2
    # Drop shadow
    d.rounded_rectangle([x, y + 6, x + w, y + h + 6], radius=r, fill=(22, 16, 48, 125))
    # White crisp outer stroke
    d.rounded_rectangle([x - 4, y - 4, x + w + 4, y + h + 4], radius=r + 4, fill=(255, 255, 255, 255))
    # Lower warm orange-gold 3D lip
    d.rounded_rectangle([x, y, x + w, y + h], radius=r, fill=(226, 134, 8, 255))
    # Main golden vertical gradient fill inside pill
    grad = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    for dy in range(h):
        t = dy / max(1, h - 1)
        if t < 0.52:
            c = lerp_rgb((255, 248, 178), (255, 206, 54), t / 0.52)
        else:
            c = lerp_rgb((255, 206, 54), (242, 152, 14), (t - 0.52) / 0.48)
        gd.line([(0, dy), (w - 1, dy)], fill=(c[0], c[1], c[2], 255))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 5], radius=r, fill=255)
    base.paste(grad, (x, y), mask)
    # Soft top specular gloss strip
    gloss = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).rounded_rectangle([r // 2, 4, w - r // 2, int(h * 0.44)], radius=int(h * 0.22), fill=(255, 255, 232, 105))
    base.alpha_composite(gloss, (x, y))
    # Crisp dark-chestnut centered title text
    f = get_font(font_sz)
    bb = d.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    tx = x + (w - tw) // 2 - bb[0]
    ty = y + (h - 4 - th) // 2 - bb[1]
    d.text((tx, ty + 2), text, font=f, fill=(255, 246, 198, 170))
    d.text((tx, ty), text, font=f, fill=(92, 42, 0, 255))


def draw_rich4_msg_bar(base: Image.Image, x: int, y: int, w: int, h: int, radius: int = 36):
    """Exact Rich4 toy-UI blue-gold framed capsule panel (.msg style) with inner dashed border."""
    d = ImageDraw.Draw(base)
    # Outer soft shadow + purple aura rim
    d.rounded_rectangle([x - 8, y + 6, x + w + 8, y + h + 14], radius=radius + 8, fill=(20, 12, 52, 130))
    d.rounded_rectangle([x - 6, y - 6, x + w + 6, y + h + 6], radius=radius + 6, fill=(138, 60, 208, 235))
    # Golden bevel frame
    d.rounded_rectangle([x, y, x + w, y + h], radius=radius, fill=(255, 176, 36, 255))
    d.rounded_rectangle([x + 2, y + 2, x + w - 2, y + h - 4], radius=radius - 2, fill=(255, 224, 110, 255))
    # Sky-blue to royal-blue interior gradient
    pad = 8
    iw, ih = w - pad * 2, h - pad * 2
    grad = Image.new("RGBA", (iw, ih), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    for dy in range(ih):
        t = dy / max(1, ih - 1)
        c = lerp_rgb((72, 148, 244), (24, 72, 168), t)
        gd.line([(0, dy), (iw - 1, dy)], fill=(c[0], c[1], c[2], 246))
    mask = Image.new("L", (iw, ih), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, iw - 1, ih - 1], radius=radius - pad, fill=255)
    base.paste(grad, (x + pad, y + pad), mask)
    # Crisp inner white dashed stitching tracing the FULL closed rounded rectangle perimeter (matching in-game UI!)
    bx0, by0 = x + pad + 10, y + pad + 10
    bw, bh = w - (pad + 10) * 2, h - (pad + 10) * 2
    br = max(6, radius - pad - 10)
    sw, sh = max(0, bw - br * 2), max(0, bh - br * 2)
    arc = math.pi * 0.5 * br
    perim = sw * 2 + sh * 2 + arc * 4
    dash_col = (230, 245, 255, 175)
    segs = [sw, arc, sh, arc, sw, arc, sh, arc]
    cum = []
    acc = 0.0
    for sl in segs:
        acc += sl
        cum.append(acc)

    def sample_pt(dist: float):
        d0 = dist % perim
        if d0 < cum[0]:
            return (bx0 + br + d0, by0)
        if d0 < cum[1]:
            a = -math.pi * 0.5 + (d0 - cum[0]) / br
            return (bx0 + bw - br + math.cos(a) * br, by0 + br + math.sin(a) * br)
        if d0 < cum[2]:
            return (bx0 + bw, by0 + br + (d0 - cum[1]))
        if d0 < cum[3]:
            a = (d0 - cum[2]) / br
            return (bx0 + bw - br + math.cos(a) * br, by0 + bh - br + math.sin(a) * br)
        if d0 < cum[4]:
            return (bx0 + bw - br - (d0 - cum[3]), by0 + bh)
        if d0 < cum[5]:
            a = math.pi * 0.5 + (d0 - cum[4]) / br
            return (bx0 + br + math.cos(a) * br, by0 + bh - br + math.sin(a) * br)
        if d0 < cum[6]:
            return (bx0, by0 + bh - br - (d0 - cum[5]))
        a = math.pi + (d0 - cum[6]) / br
        return (bx0 + br + math.cos(a) * br, by0 + br + math.sin(a) * br)

    n_dash = max(12, int(round(perim / 24.0)))
    pitch = perim / n_dash
    d_len = pitch * 0.56
    for i in range(n_dash):
        s0 = i * pitch
        pts = [sample_pt(s0 + d_len * k / 4.0) for k in range(5)]
        d.line(pts, fill=dash_col, width=3, joint="curve")


def bake_icon0():
    """128x128 (rendered at 4x 512x512) circular-safe PS Vita Home Screen bubble icon (ZERO character heads!)."""
    ss = 4
    S = 128 * ss  # 512
    cx = cy = S // 2

    # 1. Full-bleed vibrant radial azure-royal sky background (zero clipped edges under Vita circular bubble crop!)
    ic = Image.new("RGBA", (S, S), (22, 78, 178, 255))
    px = ic.load()
    max_r = S * 0.65
    for y in range(S):
        dy = y - (S * 0.42)
        for x in range(S):
            dx = x - cx
            t = min(1.0, math.hypot(dx, dy) / max_r)
            if t < 0.55:
                c = lerp_rgb((66, 166, 248), (28, 108, 224), t / 0.55)
            else:
                c = lerp_rgb((28, 108, 224), (16, 46, 138), (t - 0.55) / 0.45)
            px[x, y] = (c[0], c[1], c[2], 255)

    # 2. Bespoke non-character 3D RichMan 4 emblem art (twin red-pip dice + monopoly tiles + yuanbao ingot + coins + villa)
    art_path = os.path.join(LIVEAREA_SRC, "icon_art.jpg")
    if os.path.isfile(art_path):
        art = Image.open(art_path).convert("RGBA")
        # Scale slightly smaller than full 512 and shift upward so dice/tiles/ingot/coins/villa sit cleanly
        # above the bottom golden "大富翁 4" badge, with soft radial fade into the seamless full-bleed blue sky!
        art_sz = 468
        art_rs = art.resize((art_sz, art_sz), Image.Resampling.LANCZOS)
        # Smooth circular feather mask so art blends seamlessly into outer blue sky near edges
        fade = Image.new("L", (art_sz, art_sz), 255)
        fpx = fade.load()
        half = art_sz * 0.5
        for y in range(art_sz):
            dy = (y - half) / half
            for x in range(art_sz):
                dx = (x - half) / half
                r = math.hypot(dx, dy)
                if r > 0.78:
                    u = min(1.0, (r - 0.78) / 0.22)
                    fpx[x, y] = int(round(255 * (1.0 - u * u)))
        art_rs.putalpha(fade)
        ic.alpha_composite(art_rs, ((S - art_sz) // 2, -36))
    else:
        rays = make_sunburst_overlay(S, S, cx, S * 0.44, S * 0.58, rays=16, max_alpha=92, color=(255, 244, 176))
        ic = Image.alpha_composite(ic, rays)

    # Gentle bottom royal-blue vignette bed behind the lower title pill for crisp contrast
    vig = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    for y in range(320, S):
        t = (y - 320) / float(S - 320)
        vd.line([(0, y), (S - 1, y)], fill=(12, 34, 108, int(round(135 * (t ** 1.25)))))
    ic = Image.alpha_composite(ic, vig)

    # 3. Circular 3D metallic golden medallion rim snugly inside PS Vita's circular bubble safe zone (r = 242 at 4x)
    d = ImageDraw.Draw(ic)
    ring_r = 242
    d.ellipse([cx - ring_r - 6, cy - ring_r - 6, cx + ring_r + 6, cy + ring_r + 6], outline=(14, 34, 96, 150), width=14)
    d.ellipse([cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r], outline=(228, 132, 10, 255), width=22)
    d.ellipse([cx - ring_r + 2, cy - ring_r + 2, cx + ring_r - 2, cy + ring_r - 2], outline=(255, 224, 96, 255), width=12)
    d.ellipse([cx - ring_r + 8, cy - ring_r + 8, cx + ring_r - 8, cy + ring_r - 8], outline=(255, 252, 218, 220), width=4)

    # Subtle golden star sparkles in upper sky inside the medallion
    draw_sparkle(d, 106, 118, 18, (255, 252, 218, 235))
    draw_sparkle(d, 412, 126, 16, (255, 250, 206, 225))

    # 4. Sleek glossy Rich4 golden pill banner "大富翁 4" tucked cleanly inside the circular ring (zero rim kiss!)
    draw_rich4_ribbon(ic, 108, 358, 296, 80, "大富翁 4", 52)

    out_im = ic.resize((128, 128), Image.Resampling.LANCZOS)
    save_8bit_png(out_im, os.path.join(SCE, "icon0.png"), transparent=False)


def bake_startup():
    """280x158 (rendered at 3x 840x474) PS Vita LiveArea gate — official HD Rich4 3D logo clear of Vita '开始' pill!"""
    ss = 3
    W, H = 280 * ss, 158 * ss  # 840 x 474

    # 1. Crop genuine 1920x1440 HD Data#1/frame-000.webp so the giant 3D blue-gold "大富翁 4" logo sits grandly
    # in TOP y=6..104 (3x: 18..312), leaving BOTTOM y=106..158 (3x: 318..474) unobstructed for Vita OS "开始" pill!
    title_src = os.path.join(RAW, "hd/Data/0001-SMP/frame-000.webp")
    if os.path.isfile(title_src):
        src = Image.open(title_src).convert("RGBA")
        cw = 1860
        ch = int(round(cw * H / W))  # 1050
        x0 = (src.width - cw) // 2
        y0 = 64
        gate = src.crop((x0, y0, x0 + cw, y0 + ch)).resize((W, H), Image.Resampling.LANCZOS)
    else:
        gate = Image.new("RGBA", (W, H), (22, 82, 186, 255))

    # 2. Radiant golden sunburst glow behind the logo + crisp deep-azure bottom ocean gradient for Vita "开始" pill
    glow = make_sunburst_overlay(W, H, W * 0.5, H * 0.36, W * 0.44, rays=16, max_alpha=52, color=(255, 246, 186))
    gate = Image.alpha_composite(gate, glow)

    vig = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    vh = int(H * 0.38)
    for dy in range(vh):
        t = dy / max(1, vh - 1)
        a = int(round(150 * (t ** 1.35)))
        vd.line([(0, H - vh + dy), (W - 1, H - vh + dy)], fill=(10, 32, 92, a))
    gate = Image.alpha_composite(gate, vig)

    # 3. Delicate gleaming golden sparkles flanking the 3D logo (clean corners, ZERO character heads or flat stickers!)
    dg = ImageDraw.Draw(gate)
    draw_sparkle(dg, 198, 84, 22, (255, 252, 224, 245))
    draw_sparkle(dg, 642, 92, 20, (255, 250, 214, 240))
    draw_sparkle(dg, 162, 152, 11, (255, 246, 192, 215))
    draw_sparkle(dg, 678, 162, 12, (255, 246, 192, 215))
    draw_sparkle(dg, 118, 396, 14, (255, 242, 174, 195))
    draw_sparkle(dg, W - 118, 396, 14, (255, 242, 174, 195))

    # 4. Sleek jewel-like triple-bevel golden frame (crisp & refined to hug PS Vita's rounded glass gate cleanly)
    dg.rectangle([0, 0, W - 1, H - 1], outline=(198, 118, 12, 255), width=12)
    dg.rectangle([4, 4, W - 5, H - 5], outline=(255, 218, 90, 255), width=7)
    dg.rectangle([10, 10, W - 11, H - 11], outline=(255, 250, 214, 220), width=3)

    out_im = gate.resize((280, 158), Image.Resampling.LANCZOS)
    save_8bit_png(out_im, os.path.join(SCE, "livearea", "contents", "startup.png"), transparent=False)


def draw_clean_corner_text(base: Image.Image, text: str, x: int, y: int, font_sz: int, align: str = "left"):
    """Crisp floating text with soft drop shadow and tight dark contour — ZERO box or capsule background."""
    f = get_font(font_sz)
    # Soft dark drop shadow layer
    sh = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    bb = sd.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    tx = (x - tw - bb[0]) if align == "right" else (x - bb[0])
    ty = y - th - bb[1]
    sd.text((tx, ty + 3), text, font=f, fill=(6, 18, 42, 200), stroke_width=5, stroke_fill=(6, 18, 42, 200))
    sh = sh.filter(ImageFilter.GaussianBlur(radius=2.5))
    base.alpha_composite(sh)
    # Crisp outlined foreground text
    d = ImageDraw.Draw(base)
    d.text((tx, ty), text, font=f, fill=(255, 252, 236, 255), stroke_width=3, stroke_fill=(10, 28, 56, 235))


def bake_bg():
    """840x500 (rendered at 2x 1680x1000) LiveArea a1 panorama — official 3D Rich4 logo directly on sky, zero capsules!"""
    ss = 2
    W, H = 840 * ss, 500 * ss  # 1680 x 1000

    # 1. Bespoke non-character RichMan 4 world landmarks + colorful board path + dice + ingots panorama
    art_path = os.path.join(LIVEAREA_SRC, "bg_art.jpg")
    if os.path.isfile(art_path):
        sc = Image.open(art_path).convert("RGBA")
        ratio = max(W / sc.width, H / sc.height)
        sc = sc.resize((int(round(sc.width * ratio)), int(round(sc.height * ratio))), Image.Resampling.LANCZOS)
        ox = (sc.width - W) // 2
        oy = (sc.height - H) // 2
        bg = sc.crop((ox, oy, ox + W, oy + H))
    else:
        bg = Image.new("RGBA", (W, H), (28, 92, 198, 255))

    # 2. Gentle bottom edge darkening (subtle ~48px gradient) so corner credits read crisply with ZERO box background
    foot_vig = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    fd = ImageDraw.Draw(foot_vig)
    vh = 96
    for dy in range(vh):
        t = dy / max(1, vh - 1)
        fd.line([(0, H - vh + dy), (W - 1, H - vh + dy)], fill=(6, 18, 38, int(round(115 * (t ** 1.6)))))
    bg = Image.alpha_composite(bg, foot_vig)

    # 3. BOTTOM CORNERS (ZERO background boxes/capsules; top sky stays clean so startup.png's "大富翁 4" logo is the sole title!):
    #    Bottom-left:  PlayStation®Vita 原生移植版
    #    Bottom-right: 上游原作：github.com/iam567/rich4-renew-app
    draw_clean_corner_text(bg, "PlayStation®Vita 原生移植版", 28, H - 22, 26, align="left")
    draw_clean_corner_text(bg, "上游原作：github.com/iam567/rich4-renew-app", W - 28, H - 22, 26, align="right")

    out_im = bg.resize((840, 500), Image.Resampling.LANCZOS)
    save_8bit_png(out_im, os.path.join(SCE, "livearea", "contents", "bg.png"), transparent=False)


def bake_pic0():
    w, h = 960, 544
    title_src = os.path.join(RAW, "hd/Data/0001-SMP/frame-000.webp")
    if os.path.isfile(title_src):
        src = Image.open(title_src).convert("RGBA").resize((960, 720), Image.Resampling.LANCZOS)
        vis_h = (h / w) * (src.width / src.height)
        v0 = max(0.0, min(1.0 - vis_h, 0.01))
        y0 = int(round(v0 * src.height))
        y1 = min(src.height, y0 + int(round(vis_h * src.height)))
        pic = src.crop((0, y0, src.width, y1)).resize((w, h), Image.Resampling.LANCZOS)
    else:
        pic = Image.new("RGBA", (w, h), (22, 72, 160, 255))

    vig = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    vig_h = 188
    for dy in range(vig_h):
        t = dy / max(1, vig_h - 1)
        a = int(round(188 * t))
        vd.line([(0, h - vig_h + dy), (w - 1, h - vig_h + dy)], fill=(8, 20, 52, a))
    pic = Image.alpha_composite(pic, vig)

    bar_x, bar_y, bar_w, bar_h = 200, 472, 560, 24
    ss = 2
    ov = Image.new("RGBA", (w * ss, h * ss), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    od.rounded_rectangle(
        [(bar_x - 1) * ss, (bar_y + 1) * ss, (bar_x + bar_w + 1) * ss, (bar_y + bar_h + 3) * ss],
        radius=13 * ss,
        fill=(4, 10, 26, 120),
    )
    od.rounded_rectangle(
        [bar_x * ss, bar_y * ss, (bar_x + bar_w) * ss, (bar_y + bar_h) * ss],
        radius=12 * ss,
        fill=(14, 30, 66, 224),
        outline=(250, 210, 90, 255),
        width=2 * ss,
    )
    fill_x, fill_y, fill_w, fill_h = bar_x + 5, bar_y + 5, 28, 14
    od.rounded_rectangle(
        [fill_x * ss, fill_y * ss, (fill_x + fill_w) * ss, (fill_y + fill_h) * ss],
        radius=7 * ss,
        fill=(252, 188, 34, 255),
    )
    od.rounded_rectangle(
        [(fill_x + 2) * ss, (fill_y + 1) * ss, (fill_x + fill_w - 2) * ss, (fill_y + 6) * ss],
        radius=3 * ss,
        fill=(255, 244, 180, 175),
    )
    pic = Image.alpha_composite(pic, ov.resize((w, h), Image.Resampling.LANCZOS))

    dr = ImageDraw.Draw(pic)
    f_main = get_font(16)
    f_sub = get_font(13)
    dr.text(
        (bar_x + 6, bar_y - 25),
        "正在启动大富翁4...",
        font=f_main,
        fill=(255, 248, 226, 255),
        stroke_width=2,
        stroke_fill=(12, 20, 44, 255),
    )
    pct_txt = "5%"
    pbb = dr.textbbox((0, 0), pct_txt, font=f_main)
    dr.text(
        (bar_x + bar_w - 6 - (pbb[2] - pbb[0]), bar_y - 25),
        pct_txt,
        font=f_main,
        fill=(255, 228, 92, 255),
        stroke_width=2,
        stroke_fill=(12, 20, 44, 255),
    )
    foot_txt = "大富翁 4 高清重制版 · PlayStation Vita"
    fbb = dr.textbbox((0, 0), foot_txt, font=f_sub)
    dr.text(
        ((w - (fbb[2] - fbb[0])) // 2, bar_y + bar_h + 9),
        foot_txt,
        font=f_sub,
        fill=(208, 228, 255, 255),
        stroke_width=1,
        stroke_fill=(10, 18, 40, 255),
    )
    save_8bit_png(pic, os.path.join(SCE, "pic0.png"), transparent=False)


def sync_sce_clean():
    """Keep port/build-vita/sce_sys_clean/sce_sys synchronized so incremental VPK repacks always pack the new art."""
    if os.path.isdir(SCE_CLEAN):
        for rel in [
            "icon0.png",
            "pic0.png",
            os.path.join("livearea", "contents", "bg.png"),
            os.path.join("livearea", "contents", "startup.png"),
        ]:
            src = os.path.join(SCE, rel)
            dst = os.path.join(SCE_CLEAN, rel)
            if os.path.isfile(src):
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(src, dst)
        print(f"[livearea] Synced updated art into {SCE_CLEAN}")


def render_vita_preview(out_path: str):
    """Generates a realistic 1:1 PS Vita LiveArea a1 + Circular Home Bubble composite mockup for QA."""
    bg = Image.open(os.path.join(SCE, "livearea", "contents", "bg.png")).convert("RGBA")
    st = Image.open(os.path.join(SCE, "livearea", "contents", "startup.png")).convert("RGBA")
    ic = Image.open(os.path.join(SCE, "icon0.png")).convert("RGBA")

    # 1. Realistic LiveArea a1 mockup (bg 840x500 + rounded startup.png at (280,148) + Vita OS "开始" pill!)
    la = bg.copy()
    gx, gy = 280, 148
    # Soft drop shadow + Vita rounded glass border around startup.png
    sh = Image.new("RGBA", la.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([gx - 2, gy + 4, gx + 282, gy + 162], radius=12, fill=(0, 0, 0, 125))
    sh = sh.filter(ImageFilter.GaussianBlur(radius=6))
    la = Image.alpha_composite(la, sh)

    st_mask = Image.new("L", (280, 158), 0)
    ImageDraw.Draw(st_mask).rounded_rectangle([0, 0, 279, 157], radius=10, fill=255)
    la.paste(st, (gx, gy), st_mask)
    d = ImageDraw.Draw(la)
    d.rounded_rectangle([gx, gy, gx + 279, gy + 157], radius=10, outline=(235, 240, 248, 235), width=2)

    # Simulate exact PS Vita OS cyan-blue "开始" pill button (centered at bottom of startup.png)
    bx, by, bw, bh = gx + 76, gy + 112, 128, 34
    d.rounded_rectangle([bx, by + 2, bx + bw, by + bh + 2], radius=17, fill=(0, 42, 72, 120))
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=17, fill=(24, 166, 224, 242), outline=(145, 228, 255, 220), width=1)
    f_st = get_font(16)
    bb = d.textbbox((0, 0), "开始", font=f_st)
    d.text((bx + (bw - (bb[2] - bb[0])) // 2 - bb[0], by + (bh - (bb[3] - bb[1])) // 2 - bb[1]), "开始", font=f_st, fill=(255, 255, 255, 255))

    # 2. Side panel showing raw icon0.png + realistic PS Vita circular bubble crop with glass highlight
    sheet = Image.new("RGBA", (840 + 210, 500), (14, 26, 52, 255))
    sheet.paste(la, (0, 0))
    sd = ImageDraw.Draw(sheet)
    f_lbl = get_font(14)

    # Raw 128x128 icon0
    sheet.paste(ic, (840 + 41, 42))
    sd.text((840 + 44, 178), "icon0.png (128)", font=f_lbl, fill=(210, 228, 255, 255))

    # Vita circular bubble preview (r=60px mask + subtle top glass dome sheen)
    bub_mask = Image.new("L", (128, 128), 0)
    ImageDraw.Draw(bub_mask).ellipse([4, 4, 123, 123], fill=255)
    bub = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    bub.paste(ic, (0, 0), bub_mask)
    # Soft top glass bubble reflection
    gloss = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).ellipse([18, 8, 110, 56], fill=(255, 255, 255, 42))
    bub = Image.alpha_composite(bub, gloss)
    sheet.alpha_composite(bub, (840 + 41, 226))
    sd.text((840 + 42, 364), "Vita 气泡实机效果", font=f_lbl, fill=(255, 232, 128, 255))

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    sheet.convert("RGB").save(out_path, format="PNG")
    print(f"[livearea] Wrote preview mockup {out_path}")


def main():
    bake_icon0()
    bake_bg()
    bake_startup()
    if "--no-pic0" not in sys.argv:
        bake_pic0()
    sync_sce_clean()
    if "--preview" in sys.argv:
        idx = sys.argv.index("--preview")
        out = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else os.path.join(ROOT, "livearea_preview.png")
        render_vita_preview(out)


if __name__ == "__main__":
    if "--pic0-only" in sys.argv:
        bake_pic0()
        sync_sce_clean()
    else:
        main()
