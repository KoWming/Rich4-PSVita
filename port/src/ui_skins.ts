/**
 * Analytic Signed-Distance-Field (SDF) UI Skin Generator for PS Vita (vita2d / SceGxm).
 * Generates ultra-smooth, zero-fringe, zero-jaggie 9-slice & 3-slice RGBA textures once at boot
 * (< 400 KiB VRAM total, < 35 ms CPU even on ARMv7 QuickJS-ng) matching upstream RichMan 4 CSS.
 */
import type { CandyVariant, R4Host } from './bridge';

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Exact analytic signed distance to axis-aligned rounded box centered at (cx, cy), half-extents (hx, hy), corner radius r. */
function sdRoundBox(x: number, y: number, cx: number, cy: number, hx: number, hy: number, r: number): number {
  const rad = Math.min(r, hx, hy);
  const qx = Math.abs(x - cx) - (hx - rad);
  const qy = Math.abs(y - cy) - (hy - rad);
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  return (ox > 0 || oy > 0 ? Math.sqrt(ox * ox + oy * oy) : 0) + Math.min(qx > qy ? qx : qy, 0) - rad;
}

/** Exact analytic signed distance to a line segment AB. */
function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay || 1;
  const h = clamp01((pax * bax + pay * bay) / denom);
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Exact analytic signed distance to a CCW triangle (a, b, c). */
function sdTriangle(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;
  const pq0 = clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y || 1));
  const pq1 = clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y || 1));
  const pq2 = clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y || 1));
  const d0 = (v0x - e0x * pq0) ** 2 + (v0y - e0y * pq0) ** 2;
  const d1 = (v1x - e1x * pq1) ** 2 + (v1y - e1y * pq1) ** 2;
  const d2 = (v2x - e2x * pq2) ** 2 + (v2y - e2y * pq2) ** 2;
  const s = Math.sign(e0x * e2y - e0y * e2x) || 1;
  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);
  const inside = c0 >= 0 && c1 >= 0 && c2 >= 0;
  return (inside ? -1 : 1) * Math.sqrt(Math.min(d0, d1, d2));
}

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Alpha-over compositing in premultiplied space (prevents dark halos completely!). */
function over(dst: RGBA, sr: number, sg: number, sb: number, sa: number) {
  if (sa <= 0) return;
  const inv = 1 - sa;
  dst.r = sr * sa + dst.r * inv;
  dst.g = sg * sa + dst.g * inv;
  dst.b = sb * sa + dst.b * inv;
  dst.a = sa + dst.a * inv;
}

function hexRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

const _lerpOut: [number, number, number] = [0, 0, 0];
function lerp3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = clamp01(t);
  _lerpOut[0] = a[0] + (b[0] - a[0]) * k;
  _lerpOut[1] = a[1] + (b[1] - a[1]) * k;
  _lerpOut[2] = a[2] + (b[2] - a[2]) * k;
  return _lerpOut;
}

/**
 * Bakes an analytic SDF texture.
 * sym = 0: full (w x h); sym = 1: left-right mirrored (2x faster); sym = 2: 4-way mirrored (4x faster)!
 */
function bakeTex(
  host: R4Host,
  w: number,
  h: number,
  fallbackRgb: [number, number, number],
  fn: (x: number, y: number, out: RGBA) => void,
  sym: 0 | 1 | 2 = 0,
  skinName?: string,
): number {
  const buf = new ArrayBuffer(w * h * 4);
  const u8 = new Uint8Array(buf);
  const out: RGBA = { r: 0, g: 0, b: 0, a: 0 };
  const fb0 = fallbackRgb[0];
  const fb1 = fallbackRgb[1];
  const fb2 = fallbackRgb[2];
  const xLim = sym > 0 ? (w + 1) >> 1 : w;
  const yLim = sym === 2 ? (h + 1) >> 1 : h;
  for (let y = 0; y < yLim; y++) {
    const my = h - 1 - y;
    for (let x = 0; x < xLim; x++) {
      out.r = out.g = out.b = out.a = 0;
      fn(x + 0.5, y + 0.5, out);
      let r: number, g: number, b: number, a: number;
      if (out.a > 1e-4) {
        const inv = 1 / out.a;
        const rr = Math.round(out.r * inv);
        const gg = Math.round(out.g * inv);
        const bb = Math.round(out.b * inv);
        const aa = Math.round(out.a * 255);
        r = rr < 0 ? 0 : rr > 255 ? 255 : rr;
        g = gg < 0 ? 0 : gg > 255 ? 255 : gg;
        b = bb < 0 ? 0 : bb > 255 ? 255 : bb;
        a = aa < 0 ? 0 : aa > 255 ? 255 : aa;
      } else {
        r = fb0;
        g = fb1;
        b = fb2;
        a = 0;
      }
      const off = (y * w + x) * 4;
      u8[off] = r; u8[off + 1] = g; u8[off + 2] = b; u8[off + 3] = a;
      if (sym > 0) {
        const mx = w - 1 - x;
        const offX = (y * w + mx) * 4;
        u8[offX] = r; u8[offX + 1] = g; u8[offX + 2] = b; u8[offX + 3] = a;
        if (sym === 2) {
          const offY = (my * w + x) * 4;
          u8[offY] = r; u8[offY + 1] = g; u8[offY + 2] = b; u8[offY + 3] = a;
          const offXY = (my * w + mx) * 4;
          u8[offXY] = r; u8[offXY + 1] = g; u8[offXY + 2] = b; u8[offXY + 3] = a;
        }
      }
    }
  }
  if (skinName) host.dump_skin?.(skinName, buf, w, h, 1);
  return host.tex_rgba(buf, w, h, 1);
}

export interface SliceTex {
  id: number;
  w: number;
  h: number;
  slice: number;
  padL: number;
  padT: number;
  padR: number;
  padB: number;
  /** Supersampling scale factor for 9-slice textures (default 1; e.g. 1.5 or 2 for 2x retina SDF corners!). */
  scale?: number;
}

export type WeatherTexKey = 'sunny' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog' | 'typhoon';

export class UiSkins {
  circle = 0;
  circleMd = 0;
  circleSm = 0;
  circleAdd = 0;
  glowAdd = 0;
  softGlow = 0;
  cloudPuff = 0;
  seaCloud = 0;
  sunburst = 0;
  line = 0;
  whitePill!: SliceTex;
  whiteRoundBox = 0;
  whiteRoundBoxSm = 0;
  roundRingAtlas = 0;
  triAtlas = 0;
  triSmAtlas = 0;
  msgFrame!: SliceTex;
  msgNoRing!: SliceTex;
  ribbon!: SliceTex;
  focusHalo!: SliceTex;
  chipOn!: SliceTex;
  chipOff!: SliceTex;
  cardTile!: SliceTex;
  cardTileSel!: SliceTex;
  cardTileDis!: SliceTex;
  innerBox!: SliceTex;
  innerBoxFocus!: SliceTex;
  cloud!: SliceTex;
  infoBox!: SliceTex;
  frameCutout!: SliceTex;
  circleCutout = 0;
  stepperBtn = 0;
  stepperPill = 0;
  slotBadgeBlue = 0;
  slotBadgePink = 0;
  slotEmpty!: SliceTex;
  viewToolsAtlas = 0;
  candy: Record<CandyVariant | 'disabled', SliceTex> = {} as Record<CandyVariant | 'disabled', SliceTex>;
  weather: Record<WeatherTexKey, number> = {} as Record<WeatherTexKey, number>;

  private ready = false;

  init(host: R4Host) {
    if (this.ready) return;
    this.ready = true;

    const bakeSmallCircles = () => {
      // Exact 32 / 29.5 outer-to-inner radius ratio matching circle (128x128, r=59.0): eliminates 18x minification aliasing on tiny dots/rings!
      this.circleMd = bakeTex(host, 48, 48, [255, 255, 255], (x, y, o) => {
        const dx = x - 24, dy = y - 24;
        const d = Math.sqrt(dx * dx + dy * dy) - 22.125;
        over(o, 255, 255, 255, clamp01(0.5 - d / 1.25));
      }, 2);
      this.circleSm = bakeTex(host, 24, 24, [255, 255, 255], (x, y, o) => {
        const dx = x - 12, dy = y - 12;
        const d = Math.sqrt(dx * dx + dy * dy) - 11.0625;
        over(o, 255, 255, 255, clamp01(0.5 - d / 1.15));
      }, 2);
      // 64x64 small-radius SDF 9-slice rounded box (pad=2, R=12 -> identical 4/24 ratio & 896/3200 UVs as whiteRoundBox!)
      this.whiteRoundBoxSm = bakeTex(host, 64, 64, [255, 255, 255], (x, y, o) => {
        const d = sdRoundBox(x, y, 32, 32, 30, 30, 12);
        over(o, 255, 255, 255, clamp01(0.5 - d / 1.25));
      }, 2);
      // 512x64 (8 x 64x64) analytic SDF hollow rounded-rect ring atlas: replaces jagged 36-chord polygon strokeRoundRect globally!
      // Each 64x64 cell: hx=hy=23, R=19, pad=9 -> exact integer 0..4096 UVs (slice=28 -> +224/+288 in U, 1792/2304 in V)!
      const ringSpecs: readonly [number, number][] = [
        [0.055, 1.00],
        [0.085, 1.25],
        [0.115, 1.42],
        [0.155, 1.55],
        [0.205, 1.70],
        [0.275, 1.88],
        [0.380, 2.05],
        [0.550, 2.25],
      ];
      const W = 512, H = 64, CELL = 64, HALF = 32;
      const rBuf = new ArrayBuffer(W * H * 4);
      const rU8 = new Uint8Array(rBuf);
      // Pre-fill RGB=255 so linear GPU filtering never bleeds dark fringes into edges!
      for (let i = 0; i < W * H * 4; i += 4) {
        rU8[i] = 255; rU8[i + 1] = 255; rU8[i + 2] = 255;
      }
      for (let ti = 0; ti < 8; ti++) {
        const [ratio, aa] = ringSpecs[ti];
        const halfT = ratio * 19.0 * 0.5;
        const xOff = ti * CELL;
        for (let y = 0; y < HALF; y++) {
          const my = H - 1 - y;
          const py = y + 0.5;
          for (let x = 0; x < HALF; x++) {
            const mx = CELL - 1 - x;
            const d = sdRoundBox(x + 0.5, py, 32, 32, 23, 23, 19);
            const a = Math.round(clamp01(0.5 - (Math.abs(d) - halfT) / aa) * 255);
            if (a > 0) {
              rU8[(y * W + xOff + x) * 4 + 3] = a;
              rU8[(y * W + xOff + mx) * 4 + 3] = a;
              rU8[(my * W + xOff + x) * 4 + 3] = a;
              rU8[(my * W + xOff + mx) * 4 + 3] = a;
            }
          }
        }
      }
      this.roundRingAtlas = host.tex_rgba(rBuf, W, H, 1);
      // 4-direction axis-aligned 4x-supersampled analytic SDF triangle atlases (cells: 0=right, 1=left, 2=down, 3=up)
      // Uses standard axis-aligned draw.quad in all 4 directions -> zero winding issues, identical silky AA on Vita & desktop!
      const bakeTriAtlas = (cell: number, aa: number): number => {
        const sc = cell / 48;
        const rTip = 1.1 * sc;
        return bakeTex(host, cell * 4, cell, [255, 255, 255], (px, py, o) => {
          const ci = Math.min(3, Math.floor(px / cell));
          const lx = px - ci * cell;
          const ly = py;
          // Map each cell's local (lx, ly) into canonical right-pointing triangle space [0..cell]^2
          let u = lx, v = ly;
          if (ci === 1) { u = cell - lx; v = ly; }          // left
          else if (ci === 2) { u = ly; v = cell - lx; }     // down
          else if (ci === 3) { u = cell - ly; v = lx; }     // up
          const d = sdTriangle(u, v, 12.2 * sc, 7.5 * sc, 40.7 * sc, 24.0 * sc, 12.2 * sc, 40.5 * sc) - rTip;
          over(o, 255, 255, 255, clamp01(0.5 - d / aa));
        }, 0);
      };
      this.triAtlas = bakeTriAtlas(48, 1.55);
      this.triSmAtlas = bakeTriAtlas(24, 1.15);
    };

    // Fast path: load all 35 pre-baked bit-exact SDF skins from hd_ui/ui_skins.r4s (< 8ms on Vita vs ~12s in JS!)
    const pre = host.load_ui_skins?.();
    if (pre && pre.circle > 0 && pre.sunburst > 0 && pre.wx_typhoon > 0 && pre.candy_gold > 0) {
      this.circle = pre.circle;
      bakeSmallCircles();
      this.circleAdd = pre.circleAdd;
      this.glowAdd = pre.glowAdd;
      this.softGlow = pre.softGlow;
      this.cloudPuff = pre.cloudPuff > 0 ? pre.cloudPuff : pre.softGlow;
      this.seaCloud = pre.seaCloud > 0 ? pre.seaCloud : pre.softGlow;
      this.sunburst = pre.sunburst;
      this.line = pre.line;
      this.whitePill = { id: pre.whitePill, w: 128, h: 64, slice: 32, padL: 4, padT: 4, padR: 4, padB: 4 };
      this.whiteRoundBox = pre.whiteRoundBox;
      this.msgFrame = { id: pre.msgFrame, w: 144, h: 144, slice: 48, padL: 13.5, padT: 12, padR: 13.5, padB: 18, scale: 1.5 };
      this.msgNoRing = { id: pre.msgNoRing, w: 144, h: 144, slice: 48, padL: 9, padT: 7.5, padR: 9, padB: 13.5, scale: 1.5 };
      const cKeys: (CandyVariant | 'disabled')[] = ['gold', 'yes', 'no', 'ghost', 'purple', 'disabled'];
      for (const ck of cKeys) {
        this.candy[ck] = { id: pre[`candy_${ck}`], w: 128, h: 88, slice: 42, padL: 9, padT: 8, padR: 9, padB: 15 };
      }
      this.ribbon = { id: pre.ribbon, w: 128, h: 80, slice: 40, padL: 9, padT: 8, padR: 9, padB: 14 };
      this.focusHalo = { id: pre.focusHalo, w: 128, h: 88, slice: 42, padL: 12, padT: 9.8, padR: 12, padB: 16 };
      this.chipOn = { id: pre.chipOn, w: 96, h: 58, slice: 29, padL: 6, padT: 6, padR: 6, padB: 9 };
      this.chipOff = { id: pre.chipOff, w: 96, h: 58, slice: 29, padL: 6, padT: 6, padR: 6, padB: 9 };
      this.cardTile = { id: pre.cardTile, w: 108, h: 108, slice: 33, padL: 9, padT: 9, padR: 9, padB: 13.5, scale: 1.5 };
      this.cardTileSel = { id: pre.cardTileSel, w: 108, h: 108, slice: 33, padL: 9, padT: 9, padR: 9, padB: 13.5, scale: 1.5 };
      this.cardTileDis = { id: pre.cardTileDis, w: 108, h: 108, slice: 33, padL: 9, padT: 9, padR: 9, padB: 13.5, scale: 1.5 };
      this.innerBox = { id: pre.innerBox, w: 96, h: 96, slice: 32, padL: 8, padT: 8, padR: 8, padB: 8, scale: 2 };
      this.innerBoxFocus = { id: pre.innerBoxFocus, w: 96, h: 96, slice: 32, padL: 8, padT: 8, padR: 8, padB: 8, scale: 2 };
      this.cloud = { id: pre.cloud, w: 108, h: 108, slice: 36, padL: 10.5, padT: 12, padR: 10.5, padB: 18, scale: 1.5 };
      this.infoBox = { id: pre.infoBox, w: 96, h: 96, slice: 30, padL: 9, padT: 9, padR: 9, padB: 15, scale: 1.5 };
      this.frameCutout = { id: pre.frameCutout, w: 96, h: 96, slice: 28, padL: 0, padT: 0, padR: 0, padB: 0, scale: 2 };
      this.stepperBtn = pre.stepperBtn;
      // Always bake compact, optically-centered 34px viewToolsAtlas (takes < 3ms desktop / < 40ms Vita once at boot!)
      this.viewToolsAtlas = this.bakeViewToolsAtlas(host);
      this.circleCutout = pre.circleCutout;
      this.stepperPill = pre.stepperPill;
      this.slotBadgeBlue = pre.slotBadgeBlue;
      this.slotBadgePink = pre.slotBadgePink;
      this.slotEmpty = { id: pre.slotEmpty, w: 96, h: 96, slice: 32, padL: 6, padT: 6, padR: 6, padB: 6, scale: 2 };
      const wKeys: WeatherTexKey[] = ['sunny', 'cloudy', 'rain', 'storm', 'snow', 'fog', 'typhoon'];
      for (const wk of wKeys) this.weather[wk] = pre[`wx_${wk}`];
      return;
    }

    // Fallback (and --dump-skins generator): analytic SDF CPU bake
    // 1. 2x supersampled 128x128 analytic SDF pure-white circle (4-way mirrored!) + small-radius mip tiers
    this.circle = bakeTex(host, 128, 128, [255, 255, 255], (x, y, o) => {
      const dx = x - 64, dy = y - 64;
      const d = Math.sqrt(dx * dx + dy * dy) - 59.0;
      const a = clamp01(0.5 - d / 1.65);
      over(o, 255, 255, 255, a);
    }, 2, 'circle');
    bakeSmallCircles();

    // 1b. Premultiplied 64x64 SDF circle & silky quadratic radial glow (additive ONE,ONE + straight-alpha softGlow!)
    {
      const cBuf = new ArrayBuffer(64 * 64 * 4);
      const cU8 = new Uint8Array(cBuf);
      const gBuf = new ArrayBuffer(64 * 64 * 4);
      const gU8 = new Uint8Array(gBuf);
      const sBuf = new ArrayBuffer(64 * 64 * 4);
      const sU8 = new Uint8Array(sBuf);
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const dist = Math.hypot(x + 0.5 - 32, y + 0.5 - 32);
          const ca = Math.round(clamp01(0.5 - (dist - 29.5) / 1.15) * 255);
          const gk = clamp01(1 - dist / 30.5);
          const ga = Math.round(gk * gk * (3 - 2 * gk) * gk * 255);
          const idx = (y * 64 + x) * 4;
          cU8[idx] = cU8[idx + 1] = cU8[idx + 2] = cU8[idx + 3] = ca;
          gU8[idx] = gU8[idx + 1] = gU8[idx + 2] = gU8[idx + 3] = ga;
          sU8[idx] = sU8[idx + 1] = sU8[idx + 2] = 255;
          sU8[idx + 3] = ga;
        }
      }
      host.dump_skin?.('circleAdd', cBuf, 64, 64, 1);
      host.dump_skin?.('glowAdd', gBuf, 64, 64, 1);
      host.dump_skin?.('softGlow', sBuf, 64, 64, 1);
      this.circleAdd = host.tex_rgba(cBuf, 64, 64, 1);
      this.glowAdd = host.tex_rgba(gBuf, 64, 64, 1);
      this.softGlow = host.tex_rgba(sBuf, 64, 64, 1);
      this.cloudPuff = this.softGlow;
      this.seaCloud = this.softGlow;
    }

    // 1c. Exact upstream CSS .cfx-rays / .sm-rays analytic radial-masked 16-ray starburst (256x256 straight-alpha!)
    // Matches: repeating-conic-gradient(rgba(255,232,120,.5) 0 9deg, transparent 9deg 22.5deg)
    //        + mask: radial-gradient(circle, #000 18%, transparent 68%) (zero scissor-cut outer ends!)
    {
      const N = 256;
      const half = N * 0.5;
      const buf = new ArrayBuffer(N * N * 4);
      const u8 = new Uint8Array(buf);
      const RAD2DEG = 180 / Math.PI;
      for (let y = 0; y < half; y++) {
        const dy = y + 0.5 - half;
        for (let x = 0; x < N; x++) {
          const dx = x + 0.5 - half;
          const distPx = Math.hypot(dx, dy);
          const rn = distPx / half;
          let a = 0;
          if (rn < 0.96) {
            // Exact CSS radial-gradient(circle, #000 18%, transparent 68%) across farthest-corner (~0.24..0.96 of half)
            const radMask = rn <= 0.24 ? 1 : Math.pow(clamp01(1 - (rn - 0.24) / 0.72), 1.35);
            let deg = Math.atan2(dy, dx) * RAD2DEG;
            if (deg < 0) deg += 360;
            const p = deg % 22.5;
            // Smooth pixel-scale angular AA (~0.6px width) so ray edges are silky & never stair-stepped
            const aa = Math.min(2.2, 60 / Math.max(6, distPx));
            let beam: number;
            if (p < aa) {
              beam = smoothstep(0, aa, p);
            } else if (p < 9.0 - aa) {
              beam = 1;
            } else if (p < 9.0 + aa) {
              beam = 1 - smoothstep(9.0 - aa, 9.0 + aa, p);
            } else if (p > 22.5 - aa) {
              beam = smoothstep(22.5 - aa, 22.5 + aa, p);
            } else {
              beam = 0;
            }
            // Gentle inner core blend (r < 0.24) merges seamlessly into the central golden halo
            const coreFill = rn < 0.28 ? (1 - rn / 0.28) * 0.45 : 0;
            a = Math.round(clamp01(radMask * Math.max(beam, coreFill)) * 255);
          }
          const i0 = (y * N + x) * 4;
          const i1 = ((N - 1 - y) * N + (N - 1 - x)) * 4;
          u8[i0] = u8[i0 + 1] = u8[i0 + 2] = 255;
          u8[i0 + 3] = a;
          u8[i1] = u8[i1 + 1] = u8[i1 + 2] = 255;
          u8[i1 + 3] = a;
        }
      }
      host.dump_skin?.('sunburst', buf, N, N, 1);
      this.sunburst = host.tex_rgba(buf, N, N, 1);
    }

    // 2. Smooth 8x16 anti-aliased line bar texture for charts & vector edges
    this.line = bakeTex(host, 8, 16, [255, 255, 255], (_x, y, o) => {
      const d = Math.abs(y - 8) - 4.5;
      const a = clamp01(0.5 - d / 1.8);
      over(o, 255, 255, 255, a);
    }, 0, 'line');

    // 2b. 2x supersampled 128x64 pure-white analytic SDF 3-slice capsule (4-way mirrored!)
    this.whitePill = {
      id: bakeTex(host, 128, 64, [255, 255, 255], (x, y, o) => {
        const d = sdRoundBox(x, y, 64, 32, 60, 28, 28);
        const a = clamp01(0.5 - d / 1.65);
        over(o, 255, 255, 255, a);
      }, 2, 'whitePill'),
      w: 128,
      h: 64,
      slice: 32,
      padL: 4,
      padT: 4,
      padR: 4,
      padB: 4,
    };

    // 2c. 2x supersampled 128x128 pure-white analytic SDF 9-slice rounded box (4-way mirrored!)
    this.whiteRoundBox = bakeTex(host, 128, 128, [255, 255, 255], (x, y, o) => {
      const d = sdRoundBox(x, y, 64, 64, 60, 60, 24);
      const a = clamp01(0.5 - d / 1.65);
      over(o, 255, 255, 255, a);
    }, 2, 'whiteRoundBox');

    // 3. Upstream .msg 9-slice frame (1.5x supersampled 144x144 for buttery-smooth dialog corners!)
    this.msgFrame = this.bakeMsg(host, true, 'msgFrame');
    this.msgNoRing = this.bakeMsg(host, false, 'msgNoRing');

    // 4. Upstream glossy 3D-lipped .candy pill buttons (1.52x supersampled 128x88 3-slice horizontal)
    const candySpecs: Record<CandyVariant | 'disabled', { top: number; bot: number; lip: number; border: number; gloss: number }> = {
      gold: { top: 0xfff8cf, bot: 0xffd23f, lip: 0xc98a00, border: 0xffffff, gloss: 0.34 },
      yes: { top: 0x9af5a4, bot: 0x2dbb48, lip: 0x157a2a, border: 0xffffff, gloss: 0.34 },
      no: { top: 0xffaaaa, bot: 0xf04848, lip: 0xa01d1d, border: 0xffffff, gloss: 0.32 },
      ghost: { top: 0xffffff, bot: 0xdfe8ff, lip: 0x8a9cc9, border: 0xffffff, gloss: 0.25 },
      purple: { top: 0xd8b4ff, bot: 0x8b48e0, lip: 0x522094, border: 0xffffff, gloss: 0.32 },
      disabled: { top: 0x90a4c8, bot: 0x6276a0, lip: 0x3b4a6c, border: 0xc8d6ee, gloss: 0.1 },
    };
    for (const [k, sp] of Object.entries(candySpecs)) {
      this.candy[k as CandyVariant | 'disabled'] = this.bakePill(host, 128, 88, 42, sp.top, sp.bot, sp.lip, sp.border, 3.6, 4.6, sp.gloss, 1.52, `candy_${k}`);
    }

    // 5. Golden .ribbon pill (1.52x supersampled 128x80 3-slice — crisp rim & balanced lip)
    this.ribbon = this.bakePill(host, 128, 80, 40, 0xfff58a, 0xffbf2e, 0xc97a00, 0xffffff, 3.4, 3.8, 0.32, 1.52, 'ribbon');

    // 6. Radiant golden-yellow focus halo (1.52x supersampled 128x88 3-slice, L-R mirrored)
    this.focusHalo = {
      id: bakeTex(host, 128, 88, [255, 242, 74], (x, y, o) => {
        const d = sdRoundBox(x, y, 64, 41, 52, 31.2, 31.2);
        const a = clamp01(1 - smoothstep(-2.2, 8.0, d));
        over(o, 255, 242, 74, a * 0.94);
      }, 1, 'focusHalo'),
      w: 128,
      h: 88,
      slice: 42,
      padL: 12,
      padT: 9.8,
      padR: 12,
      padB: 16,
    };

    // 7. Upstream .chip.on & .chip pills (1.5x supersampled 96x58 3-slice — identical height & slim 2px lip!)
    const chipTop: [number, number, number] = [255, 243, 136];
    const chipBot: [number, number, number] = [255, 194, 48];
    this.chipOn = {
      id: bakeTex(host, 96, 58, [201, 122, 0], (x, y, o) => {
        const ds = sdRoundBox(x, y, 48, 31.2, 42, 21.5, 21.5);
        over(o, 12, 16, 36, clamp01(1 - smoothstep(-1.2, 4.5, ds)) * 0.24);
        const dl = sdRoundBox(x, y, 48, 29.8, 42, 21.5, 21.5);
        over(o, 201, 122, 0, clamp01(0.5 - dl / 1.5));
        const d = sdRoundBox(x, y, 48, 27.5, 42, 21.5, 21.5);
        over(o, 255, 255, 255, clamp01(0.5 - d / 1.5));
        const di = d + 2.4;
        const inner = clamp01(0.5 - di / 1.5);
        if (inner > 0) {
          const t = clamp01((y - 8.4) / 38.2);
          const col = lerp3(chipTop, chipBot, t);
          over(o, col[0], col[1], col[2], inner);
          const dg = sdRoundBox(x, y, 48, 19.5, 34, 7.2, 7.2);
          over(o, 255, 255, 255, clamp01(0.5 - dg / 2.2) * inner * 0.28);
        }
      }, 1, 'chipOn'),
      w: 96,
      h: 58,
      slice: 29,
      padL: 6,
      padT: 6,
      padR: 6,
      padB: 9,
    };
    this.chipOff = {
      id: bakeTex(host, 96, 58, [22, 60, 134], (x, y, o) => {
        const d = sdRoundBox(x, y, 48, 27.5, 42, 21.5, 21.5);
        const outer = clamp01(0.5 - d / 1.5);
        const inner = clamp01(0.5 - (d + 2.7) / 1.5);
        over(o, 22, 60, 134, outer * 0.72);
        over(o, 255, 255, 255, Math.max(0, outer - inner) * 0.58);
      }, 1, 'chipOff'),
      w: 96,
      h: 58,
      slice: 29,
      padL: 6,
      padT: 6,
      padR: 6,
      padB: 9,
    };

    // 8. Cream-gold .candy.tile / .slot-row cards (1.5x supersampled 108x108 9-slice)
    this.cardTile = this.bakeCardTile(host, 0xfffde8, 0xffe296, 0xc98a00, 0xffffff, false, 1, 'cardTile');
    this.cardTileSel = this.bakeCardTile(host, 0xfffff4, 0xffdb68, 0xc98a00, 0xfff45c, true, 1, 'cardTileSel');
    this.cardTileDis = this.bakeCardTile(host, 0x6c80a8, 0x4c5e84, 0x2c3a58, 0xa8bcd8, false, 0.75, 'cardTileDis');

    // 9. Rounded translucent navy glass .innerBox (2x supersampled 96x96 9-slice)
    this.innerBox = this.bakeGlassBox(host, false, 'innerBox');
    this.innerBoxFocus = this.bakeGlassBox(host, true, 'innerBoxFocus');

    // 10. Upstream coral-red .cloud speech bubble (1.5x supersampled 108x108 9-slice, L-R mirrored)
    this.cloud = {
      id: bakeTex(host, 108, 108, [20, 10, 40], (x, y, o) => {
        const ds = sdRoundBox(x, y, 54, 58.5, 43.5, 39, 24);
        over(o, 20, 10, 40, clamp01(1 - smoothstep(-1.5, 7.5, ds)) * 0.34);
        const d = sdRoundBox(x, y, 54, 51, 43.5, 39, 24);
        over(o, 255, 80, 80, clamp01(0.5 - d / 1.55));
        over(o, 255, 253, 243, clamp01(0.5 - (d + 5.1) / 1.55));
      }, 1, 'cloud'),
      w: 108,
      h: 108,
      slice: 36,
      padL: 10.5,
      padT: 12,
      padR: 10.5,
      padB: 18,
      scale: 1.5,
    };

    // 11. Sky-blue map info tooltip box (1.5x supersampled 96x96 9-slice, L-R mirrored)
    const infoTop: [number, number, number] = [78, 166, 255];
    const infoBot: [number, number, number] = [25, 78, 178];
    this.infoBox = {
      id: bakeTex(host, 96, 96, [8, 18, 48], (x, y, o) => {
        const ds = sdRoundBox(x, y, 48, 52.5, 39, 36, 19.5);
        over(o, 8, 18, 48, clamp01(1 - smoothstep(-1.5, 6.75, ds)) * 0.36);
        const d = sdRoundBox(x, y, 48, 45, 39, 36, 19.5);
        over(o, 255, 255, 255, clamp01(0.5 - d / 1.55));
        const di = d + 3.9;
        const inner = clamp01(0.5 - di / 1.55);
        if (inner > 0) {
          const t = clamp01((y - 9) / 72);
          const col = lerp3(infoTop, infoBot, t);
          over(o, col[0], col[1], col[2], inner);
        }
      }, 1, 'infoBox'),
      w: 96,
      h: 96,
      slice: 30,
      padL: 9,
      padT: 9,
      padR: 9,
      padB: 15,
      scale: 1.5,
    };

    // 12. 2x supersampled 96x96 pure-white rounded bezel mask (4-way mirrored)
    this.frameCutout = {
      id: bakeTex(host, 96, 96, [255, 255, 255], (x, y, o) => {
        const dOut = sdRoundBox(x, y, 48, 48, 48, 48, 10.0);
        const dIn = sdRoundBox(x, y, 48, 48, 42.0, 42.0, 16.4);
        const outer = clamp01(0.5 - dOut / 1.6);
        const hole = clamp01(0.5 - dIn / 1.6);
        over(o, 255, 255, 255, clamp01(outer - hole));
      }, 2, 'frameCutout'),
      w: 96,
      h: 96,
      slice: 28,
      padL: 0,
      padT: 0,
      padR: 0,
      padB: 0,
      scale: 2,
    };

    // 13. 2x supersampled 80x80 glossy yellow circular mini stepper button (L-R mirrored)
    const stepTop: [number, number, number] = [255, 246, 152];
    const stepBot: [number, number, number] = [255, 198, 42];
    this.stepperBtn = bakeTex(host, 80, 80, [90, 50, 0], (x, y, o) => {
      const ds = Math.hypot(x - 40, y - 44) - 32;
      over(o, 90, 50, 0, clamp01(1 - smoothstep(-2, 6, ds)) * 0.38);
      const dl = Math.hypot(x - 40, y - 42) - 32;
      over(o, 201, 122, 0, clamp01(0.5 - dl / 1.65));
      const d = Math.hypot(x - 40, y - 38) - 32;
      const fill = clamp01(0.5 - d / 1.65);
      if (fill > 0) {
        const c = lerp3(stepTop, stepBot, clamp01((y - 6) / 64));
        over(o, c[0], c[1], c[2], fill);
        const dg = Math.hypot((x - 40) * 0.9, (y - 24) * 1.45) - 18;
        over(o, 255, 255, 255, clamp01(0.5 - dg / 3.2) * fill * 0.42);
      }
    }, 1, 'stepperBtn');

    // 14. 2x supersampled 264x88 combined atlas of all 3 yellow circular map view tools (1 single draw call!)
    this.viewToolsAtlas = this.bakeViewToolsAtlas(host);

    // 15. 2x supersampled 96x96 circular ring cutout mask (4-way mirrored)
    this.circleCutout = bakeTex(host, 96, 96, [255, 255, 255], (x, y, o) => {
      const r = Math.hypot(x - 48, y - 48);
      const hole = clamp01(0.5 - (r - 39.2) / 1.65);
      const rim = clamp01(0.5 - (r - 46.4) / 1.65);
      over(o, 255, 255, 255, clamp01(rim - hole));
    }, 2, 'circleCutout');

    // 16. 2x supersampled 80x64 slim glossy golden stepper pill (.stepper button — face dead-center at y=31!)
    const pillTop: [number, number, number] = [255, 246, 178];
    const pillBot: [number, number, number] = [255, 200, 52];
    this.stepperPill = bakeTex(host, 80, 64, [20, 12, 0], (x, y, o) => {
      const ds = sdRoundBox(x, y, 40, 35.5, 33, 22.5, 22.5);
      over(o, 20, 12, 0, clamp01(1 - smoothstep(-1.5, 5.2, ds)) * 0.26);
      const dl = sdRoundBox(x, y, 40, 33.8, 33, 22.5, 22.5);
      over(o, 201, 132, 0, clamp01(0.5 - dl / 1.55));
      const d = sdRoundBox(x, y, 40, 31.0, 33, 22.5, 22.5);
      over(o, 255, 255, 255, clamp01(0.5 - d / 1.55));
      const di = d + 2.2;
      const fill = clamp01(0.5 - di / 1.55);
      if (fill > 0) {
        const c = lerp3(pillTop, pillBot, clamp01((y - 10) / 42));
        over(o, c[0], c[1], c[2], fill);
        const dg = sdRoundBox(x, y, 40, 21.5, 24, 7.2, 7.2);
        over(o, 255, 255, 255, clamp01(0.5 - dg / 2.2) * fill * 0.34);
      }
    }, 1, 'stepperPill');

    // 17. 2x supersampled 96x96 circular glossy 3D save-slot badges
    this.slotBadgeBlue = this.bakeSlotBadge(host, 0x6fbcff, 0x2a6fe0, 0x1a4aa0, 'slotBadgeBlue');
    this.slotBadgePink = this.bakeSlotBadge(host, 0xff9ad0, 0xe2459a, 0x9a1f62, 'slotBadgePink');

    // 18. 2x supersampled 96x96 frosted translucent empty save slot (4-way mirrored)
    this.slotEmpty = {
      id: bakeTex(host, 96, 96, [255, 255, 255], (x, y, o) => {
        const d = sdRoundBox(x, y, 48, 48, 42, 42, 24);
        const outer = clamp01(0.5 - d / 1.65);
        over(o, 255, 255, 255, outer * 0.14);
      }, 2, 'slotEmpty'),
      w: 96,
      h: 96,
      slice: 32,
      padL: 6,
      padT: 6,
      padR: 6,
      padB: 6,
      scale: 2,
    };

    // 19. 2x supersampled 96x96 cute toy weather icons (downsampled to 59x59 -> crisp retina vector quality!)
    const wKinds: WeatherTexKey[] = ['sunny', 'cloudy', 'rain', 'storm', 'snow', 'fog', 'typhoon'];
    for (const wk of wKinds) {
      this.weather[wk] = this.bakeWeather(host, wk);
    }
  }

  private bakeMsg(host: R4Host, purpleRing: boolean, skinName?: string): SliceTex {
    const sc = 1.5;
    const w = 144;
    const h = 144;
    const padL = (purpleRing ? 9 : 6) * sc;
    const padT = (purpleRing ? 8 : 5) * sc;
    const padR = (purpleRing ? 9 : 6) * sc;
    const padB = (purpleRing ? 12 : 9) * sc;
    const cx = w * 0.5;
    const cy = (h - 6) * 0.5;
    const hx = w * 0.5 - padL;
    const hy = (h - padT - padB) * 0.5;
    const rad = (purpleRing ? 20 : 14) * sc;
    const aa = 1.55;

    const ocTop: [number, number, number] = [255, 186, 60];
    const ocBot: [number, number, number] = [248, 146, 18];
    const bTop: [number, number, number] = [75, 149, 245];
    const bMid: [number, number, number] = [33, 96, 207];
    const bBot: [number, number, number] = [23, 70, 158];

    const id = bakeTex(host, w, h, [42, 14, 76], (x, y, o) => {
      const ds = sdRoundBox(x, y, cx, cy + 4.5 * sc, hx + (purpleRing ? 3.8 : 0.5) * sc, hy + (purpleRing ? 3.8 : 0.5) * sc, rad + (purpleRing ? 3.8 : 0.5) * sc);
      over(o, 42, 14, 76, clamp01(1 - smoothstep(-2.2, 7.8, ds)) * 0.58);

      if (purpleRing) {
        const dp = sdRoundBox(x, y, cx, cy, hx + 3.6 * sc, hy + 3.6 * sc, rad + 3.6 * sc);
        over(o, 138, 59, 209, clamp01(0.5 - dp / aa));
      }

      const d = sdRoundBox(x, y, cx, cy, hx, hy, rad);
      const frameCov = clamp01(0.5 - d / aa);
      if (frameCov > 0) {
        const oc = lerp3(ocTop, ocBot, clamp01((y - padT) / (hy * 2)));
        over(o, oc[0], oc[1], oc[2], frameCov);
      }

      const db = d + 4.2 * sc;
      over(o, 255, 244, 214, clamp01(0.5 - db / aa) * 0.45);

      const di = d + 5.2 * sc;
      const inCov = clamp01(0.5 - di / aa);
      if (inCov > 0) {
        const t = clamp01((y - (cy - hy + 5 * sc)) / Math.max(1, hy * 2 - 10 * sc));
        const col = t < 0.55 ? lerp3(bTop, bMid, t / 0.55) : lerp3(bMid, bBot, (t - 0.55) / 0.45);
        over(o, col[0], col[1], col[2], inCov);
        const topSheen = clamp01(1 - smoothstep(0, 0.24, t)) * 0.14;
        over(o, 255, 255, 255, topSheen * inCov);
      }
    }, 1, skinName);

    return { id, w, h, slice: 48, padL, padT, padR, padB, scale: sc };
  }

  private bakePill(
    host: R4Host,
    w: number,
    h: number,
    slice: number,
    topHex: number,
    botHex: number,
    lipHex: number,
    borderHex: number,
    borderW: number,
    lipH: number,
    gloss: number,
    sc = 1,
    skinName?: string,
  ): SliceTex {
    const padL = Math.round(6 * sc);
    const padR = Math.round(6 * sc);
    const padT = Math.round(5 * sc);
    const padB = Math.round(lipH + 7 * sc);
    const cx = w * 0.5;
    const pillH = h - padT - padB;
    const cy = padT + pillH * 0.5;
    const hx = w * 0.5 - padL;
    const hy = pillH * 0.5;
    const rad = hy;
    const aa = 1.15 * Math.max(1, sc * 0.92);

    const topC = hexRgb(topHex);
    const botC = hexRgb(botHex);
    const lipC = hexRgb(lipHex);
    const bdrC = hexRgb(borderHex);

    const id = bakeTex(host, w, h, [12, 16, 36], (x, y, o) => {
      const ds = sdRoundBox(x, y, cx, cy + lipH + 1.8 * sc, hx, hy, rad);
      over(o, 12, 16, 36, clamp01(1 - smoothstep(-1.0 * sc, 4.5 * sc, ds)) * 0.36);

      const dl = sdRoundBox(x, y, cx, cy + lipH, hx, hy, rad);
      over(o, lipC[0], lipC[1], lipC[2], clamp01(0.5 - dl / aa));

      const d = sdRoundBox(x, y, cx, cy, hx, hy, rad);
      over(o, bdrC[0], bdrC[1], bdrC[2], clamp01(0.5 - d / aa));

      const di = d + borderW;
      const inCov = clamp01(0.5 - di / aa);
      if (inCov > 0) {
        const t = clamp01((y - (cy - hy + borderW)) / Math.max(1, pillH - borderW * 2));
        const col = lerp3(topC, botC, t);
        over(o, col[0], col[1], col[2], inCov);

        if (gloss > 0) {
          const dg = sdRoundBox(x, y, cx, cy - hy * 0.38, Math.max(2, hx - borderW - 4 * sc), Math.max(2, hy * 0.34), hy * 0.34);
          const gc = clamp01(0.5 - dg / (1.6 * sc));
          over(o, 255, 255, 255, gc * inCov * gloss);
        }
      }
    }, 1, skinName);

    return { id, w, h, slice, padL, padT, padR, padB };
  }

  private bakeCardTile(
    host: R4Host,
    topHex: number,
    botHex: number,
    lipHex: number,
    borderHex: number,
    glow: boolean,
    alphaMul = 1,
    skinName?: string,
  ): SliceTex {
    const sc = 1.5;
    const w = 108;
    const h = 108;
    const padL = 9;
    const padR = 9;
    const padT = 9;
    const padB = 13.5;
    const cx = w * 0.5;
    const boxH = h - padT - padB;
    const cy = padT + boxH * 0.5;
    const hx = w * 0.5 - padL;
    const hy = boxH * 0.5;
    const rad = 18;
    const aa = 1.55;

    const topC = hexRgb(topHex);
    const botC = hexRgb(botHex);
    const lipC = hexRgb(lipHex);
    const bdrC = hexRgb(borderHex);

    const id = bakeTex(host, w, h, glow ? [255, 242, 74] : [12, 16, 40], (x, y, o) => {
      if (glow) {
        const dg = sdRoundBox(x, y, cx, cy + 1.5, hx + 3.75, hy + 3.75, rad + 3.75);
        over(o, 255, 242, 74, clamp01(1 - smoothstep(-1.5, 6.3, dg)) * 0.92);
      } else {
        const ds = sdRoundBox(x, y, cx, cy + 6.75, hx, hy, rad);
        over(o, 12, 16, 40, clamp01(1 - smoothstep(-1.5, 6.0, ds)) * 0.32 * alphaMul);
      }
      const dl = sdRoundBox(x, y, cx, cy + 4.8, hx, hy, rad);
      over(o, lipC[0], lipC[1], lipC[2], clamp01(0.5 - dl / aa) * alphaMul);
      const d = sdRoundBox(x, y, cx, cy, hx, hy, rad);
      over(o, bdrC[0], bdrC[1], bdrC[2], clamp01(0.5 - d / aa) * alphaMul);
      const di = d + 3.45;
      const inCov = clamp01(0.5 - di / aa);
      if (inCov > 0) {
        const t = clamp01((y - (cy - hy + 3)) / Math.max(1, boxH - 6));
        const col = lerp3(topC, botC, t);
        over(o, col[0], col[1], col[2], inCov * alphaMul);
      }
    }, 1, skinName);
    return { id, w, h, slice: 33, padL, padT, padR, padB, scale: sc };
  }

  private bakeGlassBox(host: R4Host, focused: boolean, skinName?: string): SliceTex {
    const sc = 2;
    const w = 96;
    const h = 96;
    const pad = 8;
    const cx = 48;
    const cy = 48;
    const hx = 40;
    const hy = 40;
    const rad = 22;
    const aa = 1.65;

    const id = bakeTex(host, w, h, focused ? [255, 242, 84] : [6, 20, 62], (x, y, o) => {
      const d = sdRoundBox(x, y, cx, cy, hx, hy, rad);
      const outer = clamp01(0.5 - d / aa);
      const inner = clamp01(0.5 - (d + (focused ? 4.4 : 3.0)) / aa);
      if (focused) {
        const dg = sdRoundBox(x, y, cx, cy, hx + 2.8, hy + 2.8, rad + 2.8);
        const halo = clamp01(1 - smoothstep(-1.2, 6.8, dg)) * (1 - outer);
        over(o, 255, 242, 84, halo * 0.85);
        over(o, 42, 82, 168, inner * 0.72);
        over(o, 255, 224, 108, inner * 0.24);
        over(o, 255, 242, 84, Math.max(0, outer - inner));
      } else {
        over(o, 6, 20, 62, outer * 0.36);
        over(o, 255, 255, 255, Math.max(0, outer - inner) * 0.42);
      }
    }, 2, skinName);
    return { id, w, h, slice: 32, padL: pad, padT: pad, padR: pad, padB: pad, scale: sc };
  }

  private bakeViewToolsAtlas(host: R4Host): number {
    // 352x88 (4 x 88x88 = EXACT 2.0x supersampling for 44x44 quads holding compact 34px Android .view-tools circles!)
    // Matches Android 1.4.2 CSS: compact circular button, 2.5px pure-white rim, rich butter-gold gradient
    // (#fff2ae -> #ffcb2b so top rim never bleeds into fill), 2.4px #c98a00 bottom 3D lip, and optically centered icons!
    const cell = 88;
    const kinds: readonly ('ccw' | 'cw' | 'zoomIn' | 'zoomOut')[] = ['ccw', 'cw', 'zoomIn', 'zoomOut'];
    const cx = 43.5;         // exact pixel-grid center of 0..87 -> 100% symmetric left/right white rim
    const cy = 39.5;
    const R = 34.0;          // 17px radius -> compact 34px visible outer circle on 960x544
    const border = 5.0;      // 2.5px crisp uniform white rim
    const lipDy = 4.8;       // 2.4px #c98a00 bottom 3D lip
    const shDy = 8.4;        // 4.2px soft drop shadow offset
    const iconSz = 38.0;     // 19px SVG viewport inside 29px inner gold disc (exact Android 20/32 ratio!)
    const aa = 1.2;          // razor-sharp + silky smooth after GPU 2x bilinear downsampling
    const vtTop: [number, number, number] = [255, 242, 174]; // #fff2ae (clear contrast against pure white border)
    const vtBot: [number, number, number] = [255, 203, 43];  // #ffcb2b
    const arcCx = 12.0;
    const arcCy = 12.0079;   // exact W3C SVG arc center for M3 12 a9 9 0 1 0 3 -6.7
    const arcR = 9.0;
    const endAng = Math.atan2(5.3 - arcCy, 6.0 - arcCx); // -2.3005 rad (-131.81 deg)
    const hw = 1.38;         // crisp round stroke-width ~2.76 in 24x24 viewBox

    return bakeTex(host, cell * 4, cell, [0, 0, 0], (px, py, o) => {
      const idx = Math.min(3, Math.floor(px / cell));
      const x = px - idx * cell;
      const y = py;
      // Fast bounding-box early-out skips empty corners (cuts Vita boot bake to < 40ms!)
      if (x < cx - R - 8 || x > cx + R + 8 || y < cy - R - 4 || y > cy + R + 16) return;
      const kind = kinds[idx];

      // 1. Soft drop shadow: 0 4px 6px rgba(0,0,0,0.28)
      const sdx = x - cx, sdy = y - (cy + shDy);
      const ds = Math.sqrt(sdx * sdx + sdy * sdy) - R;
      over(o, 0, 0, 0, clamp01(1 - smoothstep(-2.5, 9.5, ds)) * 0.28);

      // 2. Crisp 3D bottom lip: 0 2.4px 0 #c98a00
      const ldx = x - cx, ldy = y - (cy + lipDy);
      const dl = Math.sqrt(ldx * ldx + ldy * ldy) - R;
      over(o, 201, 138, 0, clamp01(0.5 - dl / aa));

      // 3. Crisp 2.5px solid pure-white circular border
      const cdx = x - cx, cdy = y - cy;
      const d = Math.sqrt(cdx * cdx + cdy * cdy) - R;
      over(o, 255, 255, 255, clamp01(0.5 - d / aa));

      // 4. Clean Android butter-gold vertical gradient (#fff2ae -> #ffcb2b)
      const di = d + border;
      const inCov = clamp01(0.5 - di / aa);
      if (inCov > 0) {
        const ri = R - border;
        const t = clamp01((y - (cy - ri)) / (ri * 2));
        const col = lerp3(vtTop, vtBot, t);
        over(o, col[0], col[1], col[2], inCov);

        // 5. Crisp optically-centered #5a2d00 icon in 24x24 SVG viewBox
        const u = (x - (cx - iconSz * 0.5)) * (24 / iconSz);
        const v = (y - (cy - iconSz * 0.5)) * (24 / iconSz);
        if (u >= -1 && u <= 25 && v >= -1 && v <= 25) {
          let dSvg: number;
          if (kind === 'ccw' || kind === 'cw') {
            const sx = kind === 'ccw' ? u : 24 - u;
            const sv = v - 0.15;
            const dx = sx - arcCx;
            const dy = sv - arcCy;
            const ang = Math.atan2(dy, dx);
            const rr = Math.sqrt(dx * dx + dy * dy);
            let dArc: number;
            if (ang >= endAng) {
              dArc = Math.abs(rr - arcR) - hw;
            } else {
              const d0 = Math.hypot(sx - 3.0, sv - 12.0) - hw;
              const d1 = Math.hypot(sx - 6.0, sv - 5.3) - hw;
              dArc = d0 < d1 ? d0 : d1;
            }
            const dV = sdSegment(sx, sv, 3.0, 4.0, 3.0, 9.0) - hw;
            const dH = sdSegment(sx, sv, 3.0, 9.0, 8.0, 9.0) - hw;
            dSvg = Math.min(dArc, dV, dH);
          } else {
            // Optically dead-centered ZoomIn / ZoomOut: lens r=6.6 at (11.35, 11.35), handle to (19.6, 19.6)
            const lc = 11.35;
            const lr = 6.6;
            const dRing = Math.abs(Math.hypot(u - lc, v - lc) - lr) - hw;
            const hs = lc + lr * 0.70710678;
            const dHand = sdSegment(u, v, hs, hs, 19.6, 19.6) - hw;
            const dBarH = sdSegment(u, v, lc - 2.9, lc, lc + 2.9, lc) - hw * 0.88;
            if (kind === 'zoomIn') {
              const dBarV = sdSegment(u, v, lc, lc - 2.9, lc, lc + 2.9) - hw * 0.88;
              dSvg = Math.min(dRing, dHand, dBarH, dBarV);
            } else {
              dSvg = Math.min(dRing, dHand, dBarH);
            }
          }
          const icCov = clamp01(0.5 - (dSvg * (iconSz / 24)) / aa) * inCov;
          if (icCov > 0) over(o, 90, 45, 0, icCov);
        }
      }
    }, 0, 'viewToolsAtlas');
  }

  private bakeSlotBadge(host: R4Host, topHex: number, botHex: number, lipHex: number, skinName?: string): number {
    const topC = hexRgb(topHex);
    const botC = hexRgb(botHex);
    const lipC = hexRgb(lipHex);
    return bakeTex(host, 96, 96, [10, 16, 40], (x, y, o) => {
      const ds = Math.hypot(x - 48, y - 53) - 37;
      over(o, 10, 16, 40, clamp01(1 - smoothstep(-2, 7.6, ds)) * 0.34);
      const dl = Math.hypot(x - 48, y - 50) - 37;
      over(o, lipC[0], lipC[1], lipC[2], clamp01(0.5 - dl / 1.65));
      const d = Math.hypot(x - 48, y - 45) - 37;
      over(o, 255, 255, 255, clamp01(0.5 - d / 1.65));
      const di = d + 5.2;
      const fill = clamp01(0.5 - di / 1.65);
      if (fill > 0) {
        const c = lerp3(topC, botC, clamp01((y - 12) / 64));
        over(o, c[0], c[1], c[2], fill);
        const dg = Math.hypot((x - 48) * 0.85, (y - 28) * 1.45) - 20;
        over(o, 255, 255, 255, clamp01(0.5 - dg / 3.6) * fill * 0.38);
      }
    }, 1, skinName);
  }

  private bakeWeather(host: R4Host, kind: WeatherTexKey): number {
    // 2x supersampled 96x96 cartoon toy weather badge (downsampled to 59x59 -> crisp retina vector art!)
    const aa = 0.72; // 0.72 logical units = 1.44 texels in 96x96 -> ultra-smooth bilinear edge!
    const sdCloud = (x: number, y: number, dy: number) => {
      const b = sdRoundBox(x, y, 24.5, 27 + dy, 13.0, 5.5, 5.5);
      const c1 = Math.hypot(x - 16.5, y - (24.5 + dy)) - 6.6;
      const c2 = Math.hypot(x - 24.5, y - (20.5 + dy)) - 8.2;
      const c3 = Math.hypot(x - 33.0, y - (24.5 + dy)) - 6.8;
      return Math.min(b, c1, c2, c3);
    };
    const drawSun = (x: number, y: number, cx: number, cy: number, r: number, o: RGBA) => {
      let dRay = 999;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const x1 = cx + Math.cos(a) * (r + 2.8);
        const y1 = cy + Math.sin(a) * (r + 2.8);
        const x2 = cx + Math.cos(a) * (r + 7.2);
        const y2 = cy + Math.sin(a) * (r + 7.2);
        dRay = Math.min(dRay, sdSegment(x, y, x1, y1, x2, y2) - 1.5);
      }
      over(o, 224, 106, 16, clamp01(0.5 - dRay / aa));
      const d = Math.hypot(x - cx, y - cy) - r;
      over(o, 42, 29, 16, clamp01(0.5 - (d - 1.8) / aa));
      const fill = clamp01(0.5 - d / aa);
      if (fill > 0) {
        over(o, 255, 210, 63, fill);
        const dh = Math.hypot(x - (cx - r * 0.32), y - (cy - r * 0.32)) - r * 0.34;
        over(o, 255, 248, 200, clamp01(0.5 - dh / 1.1) * fill * 0.85);
      }
    };
    const drawCloud = (x: number, y: number, dy: number, fillHex: number, o: RGBA) => {
      const d = sdCloud(x, y, dy);
      over(o, 42, 29, 16, clamp01(0.5 - (d - 1.8) / aa));
      const c = hexRgb(fillHex);
      over(o, c[0], c[1], c[2], clamp01(0.5 - d / aa));
    };

    return bakeTex(host, 96, 96, [255, 255, 255], (px, py, o) => {
      const x = px * 0.5;
      const y = py * 0.5;
      // Soft radial white halo plate (.cal-wx svg)
      const dp = Math.hypot(x - 24, y - 24);
      const plate = clamp01(1 - smoothstep(13, 22.5, dp)) * 0.86;
      over(o, 255, 255, 255, plate);

      if (kind === 'sunny') {
        drawSun(x, y, 24, 24, 9.2, o);
      } else if (kind === 'cloudy') {
        drawSun(x, y, 31, 15.5, 6.4, o);
        drawCloud(x, y, 3, 0xf4f6fa, o);
      } else if (kind === 'rain') {
        drawCloud(x, y, -4, 0xdfe5ee, o);
        let dDrop = 999;
        for (const rx of [16, 25, 34]) {
          dDrop = Math.min(dDrop, sdSegment(x, y, rx + 1.5, 33, rx - 1.5, 40.5) - 1.5);
        }
        over(o, 47, 127, 224, clamp01(0.5 - dDrop / aa));
      } else if (kind === 'storm') {
        drawCloud(x, y, -4, 0x8d97a8, o);
        const l1 = sdSegment(x, y, 25, 28, 20, 35.5) - 1.8;
        const l2 = sdSegment(x, y, 20, 35.5, 26.5, 35.5) - 1.6;
        const l3 = sdSegment(x, y, 26.5, 35.5, 21.5, 43.5) - 1.8;
        const dl = Math.min(l1, l2, l3);
        over(o, 42, 29, 16, clamp01(0.5 - (dl - 1.4) / aa));
        over(o, 255, 210, 63, clamp01(0.5 - dl / aa));
      } else if (kind === 'snow') {
        drawCloud(x, y, -5, 0xffffff, o);
        let dFlake = 999;
        for (const [fx, fy] of [
          [16, 37],
          [25, 40],
          [34, 37],
        ]) {
          dFlake = Math.min(
            dFlake,
            sdSegment(x, y, fx, fy - 3.6, fx, fy + 3.6) - 1.0,
            sdSegment(x, y, fx - 3.1, fy - 1.8, fx + 3.1, fy + 1.8) - 1.0,
            sdSegment(x, y, fx - 3.1, fy + 1.8, fx + 3.1, fy - 1.8) - 1.0,
          );
        }
        over(o, 90, 127, 176, clamp01(0.5 - dFlake / aa));
      } else if (kind === 'fog') {
        drawSun(x, y, 24, 16, 6.8, o);
        const w1 = Math.abs(y - (28.5 + Math.sin(x * 0.42) * 1.6)) - 1.5;
        const w2 = Math.abs(y - (35.0 + Math.sin(x * 0.42 + 1.1) * 1.6)) - 1.5;
        const w3 = Math.abs(y - (41.0 + Math.sin(x * 0.42 + 2.2) * 1.4)) - 1.4;
        const box1 = Math.max(w1, Math.abs(x - 24) - 14);
        const box2 = Math.max(w2, Math.abs(x - 24) - 14);
        const box3 = Math.max(w3, Math.abs(x - 24) - 11);
        over(o, 138, 150, 166, clamp01(0.5 - Math.min(box1, box2, box3) / aa));
      } else {
        const dx = x - 24;
        const dy = y - 24;
        const rr = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx);
        const spiral1 = Math.abs(rr - (6 + ((a + Math.PI * 3) % (Math.PI * 2)) * 2.1)) - 2.0;
        const spiral2 = Math.abs(rr - (6 + ((a + Math.PI * 4) % (Math.PI * 2)) * 2.1)) - 2.0;
        const dSp = Math.max(Math.min(spiral1, spiral2), rr - 16.5);
        over(o, 42, 29, 16, clamp01(0.5 - (dSp - 1.4) / aa));
        over(o, 47, 127, 224, clamp01(0.5 - dSp / aa));
        const eye = rr - 4.2;
        over(o, 42, 29, 16, clamp01(0.5 - (eye - 1.5) / aa));
        over(o, 191, 224, 255, clamp01(0.5 - eye / aa));
      }
    }, 0, `wx_${kind}`);
  }
}
