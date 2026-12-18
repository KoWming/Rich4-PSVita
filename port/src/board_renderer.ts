/**
 * 960x544 8-Way Rotatable 45° Oblique Board & Sprite Animation Renderer for PS Vita.
 * Renders sheared 384x384 ground tiles via CMD_QUAD_4V, owner plates, event pads,
 * fork directional arrows, Y-sorted buildings/landscapes/decor/objects/actors,
 * tumbling dice, character speech clouds (with expression portraits & @NN icons),
 * floating money popups, square inspector, corner minimap, and gamepad+touch target picker.
 */
import {
  argb,
  bank,
  brighten,
  BTN,
  draw,
  host,
  input,
  rgb,
  SCREEN_H,
  SCREEN_W,
  sessionTimer,
  T,
  texts,
  withAlpha,
} from './bridge';
import { audio, Sfx } from './audio';
import type { VitaMapArt } from './maps';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { eventName, Game } from '../../upstream/game/src/core/game';
import { nodeById, worldSize, type Board, type BoardNode } from '../../upstream/game/src/core/board';
import { AH11_SPOTS } from '../../upstream/game/src/ui/ah11-spots';
import { forkSpot } from '../../upstream/game/src/ui/fork-arrows';
import { month } from '../../upstream/game/src/core/date';
import { OBJECT_NAMES } from '../../upstream/game/src/core/modules/objects';
import { toolDef } from '../../upstream/game/src/core/modules/tools';
import { EDITOR_MADE_MAPS } from '../../upstream/game/src/core/modules/stocks';
import { kbRules } from '../../upstream/game/src/core/kabukicho';
import { jqRules } from '../../upstream/game/src/core/jiqing';
import { JQ_WORK_POINTS } from '../../upstream/game/src/core/modules/jq-data';
import { POSTS } from '../../upstream/game/src/core/changan';
import { QINGMING_MAP } from '../../upstream/game/src/core/qingming';
import { plotRules } from '../../upstream/game/src/core/plots';
import type { PickSpot } from '../../upstream/game/src/core/types';
import { ORIG_FACE } from '../../upstream/game/src/ui/reactions';
import { climateOf } from '../../upstream/game/src/ui/climate';
import { onWeatherMode, todayWeather, type Weather, type WeatherKind } from '../../upstream/game/src/ui/weather';
import { describe as describeUpstream } from '../../upstream/game/src/ui/map-info';
import { angleDiff, BIKE, buildTracks, nearestView, prng as kbPrng, StreetCrowd as Crowd, viewAngle } from './street_crowd';

// Exact visually-verified per-sprite walker row orientation table (contact-sheet audited across all 4 living-street maps):
// Default 4 rows correspond to blockout views [1, 3, 5, 7] (RIGHT-DOWN, UP-RIGHT, LEFT-UP, FRONT-LEFT-DOWN).
// Sprites whose AI redraw row 0 faces LEFT-DOWN instead of RIGHT-DOWN are mirrored in ROW0_LEFT;
// Sprites whose row 3 came out as a back view are excluded in ROW3_BACK so walkers never walk toward viewer showing their back!
const WALKER_ROW_ANGLES = [viewAngle(1), viewAngle(3), viewAngle(5), viewAngle(7)] as const;
const WALKER_ROW0_LEFT = new Set([1802, 1803, 1804, 1805, 9762, 9767]);
const WALKER_ROW3_BACK = new Set([1803, 3404, 3405, 3407, 9761]);
const _wfOut = { row: 0, flip: false };
function walkerFacingForRes(res: number, deg: number): { row: number; flip: boolean } {
  let bestRow = 0;
  let bestFlip = false;
  let bestErr = 999;
  const r0Left = WALKER_ROW0_LEFT.has(res);
  const r3Back = WALKER_ROW3_BACK.has(res);
  for (let r = 0; r < 4; r++) {
    if (r === 3 && r3Back) continue;
    const a = r === 0 && r0Left ? 180 - WALKER_ROW_ANGLES[0] : WALKER_ROW_ANGLES[r];
    const e0 = angleDiff(a, deg);
    if (e0 < bestErr) {
      bestErr = e0;
      bestRow = r;
      bestFlip = false;
    }
    const e1 = angleDiff(180 - a, deg);
    if (e1 < bestErr) {
      bestErr = e1;
      bestRow = r;
      bestFlip = true;
    }
  }
  _wfOut.row = bestRow;
  _wfOut.flip = bestFlip;
  return _wfOut;
}

// Upstream board-view.ts:128-134 custom square pads (Casino 21..24 + Maker small/minigame pad scaling)
const CASINO_PAD: Record<number, string> = { 21: 'slot', 22: 'sicbo', 23: 'roulette', 24: 'hilo' };
const MINI_GAME_PAD_RE = /\/pad-(tiger|pig|wrestle|gang|inn)\./;

// Upstream kabukicho.ts:331-335 glowing resource sets + kb-ambient.ts outer road/plaza constants
const KB_GLOW_PROPS = new Set([2501, 2502, 2506, 2507, 2508, 2510]);
function isKbGlowRes(res: number): boolean {
  return (
    (res >= 1751 && res <= 1767) ||
    (res >= 1771 && res <= 1800) ||
    (res >= 1811 && res <= 1874) ||
    KB_GLOW_PROPS.has(res)
  );
}
function kbHash01(id: number, salt: number): number {
  return ((Math.imul((id ^ salt) | 0, 2654435761) >>> 0) / 4294967296);
}
function kbNeonLevel(id: number, stepT: number, blackout: boolean): number {
  let v: number;
  if (id >= 9000) {
    v = 0.95;
    if (kbHash01(id, 0x5c) < 0.34) {
      const p = 10 + kbHash01(id, 0x5d) * 15;
      const u = (stepT + kbHash01(id, 0x5e) * p) % p;
      if (u < 0.6 && Math.floor(u / 0.083) % 3 !== 1) v = 0.15;
    }
  } else {
    const p = 2 + kbHash01(id, 0x11) * 2;
    v = 0.875 + 0.125 * Math.sin((stepT / p + kbHash01(id, 0x22)) * Math.PI * 2);
    if (kbHash01(id, 0x3a) < 0.2) {
      const bp = 8 + kbHash01(id, 0x3b) * 7;
      const u = (stepT + kbHash01(id, 0x3c) * bp) % bp;
      if (u < 0.1 || (u >= 0.2 && u < 0.3)) v = 0;
    }
  }
  return blackout ? v * 0.5 : v;
}
function kbCovers(x: number, y: number): boolean {
  return (
    Math.abs(y - 150) < 33 ||
    Math.abs(y - 2185) < 33 ||
    Math.abs(x - 2240) < 33 ||
    (Math.abs(x - 200) < 46 && y < 1140)
  );
}
// Exact upstream kb-ambient.ts:119-136 plaza folk [x, y, res, fps, flip], loiterers & ground crows
const KB_PLAZA_FOLK: readonly [number, number, number, number, boolean][] = [
  [1060, 1300, 1908, 5, false],   // busker at Cine City Square
  [745, 1965, 1909, 3, false],    // Ichibangai gate square wavers
  [1035, 2020, 1909, 3, true],
  [300, 1690, 1909, 3, false],    // Seibu-Shinjuku forecourt waver
  [1236, 1452, 1910, 0.7, false], // Toyoko sitters
  [1262, 1470, 1910, 0.6, true],
  [1415, 1440, 1910, 0.8, false],
];
const KB_CROW_SPOTS: readonly [number, number][] = [
  [660, 905], [1745, 1352], [1150, 1480], [470, 1250], [1880, 1500],
];
const KB_LOITER: readonly [number, number, number, number][] = [
  [1046, 1332, 3, -100], [1078, 1330, 1, -80], [1098, 1306, 2, -150],
  [1284, 1418, 3, 20], [1312, 1430, 1, 200], [1376, 1426, 3, 120],
  [1398, 1454, 1, -60], [158, 1240, 0, 90], [188, 1236, 1, 100],
  [886, 1990, 2, -90], [916, 1986, 2, -100],
];
// Exact upstream kb-ambient.ts:63-99 rounded-corner left-hand traffic routes (6 straight + 4 turning!)
const KB_VEH_ROUTES_RAW: readonly (readonly [number, number][])[] = [
  [[-160, 142], [2464, 142]],                    // 0: 職安通り eastbound
  [[2464, 158], [-160, 158]],                    // 1: 職安通り westbound
  [[-160, 2177], [2464, 2177]],                  // 2: 靖國通り eastbound
  [[2464, 2193], [-160, 2193]],                  // 3: 靖國通り westbound
  [[2248, -160], [2248, 2464]],                  // 4: 明治通り southbound
  [[2232, 2464], [2232, -160]],                  // 5: 明治通り northbound
  [[-160, 142], [2248, 142], [2248, 2464]],      // 6: 職安通り E -> 明治通り S
  [[2232, 2464], [2232, 158], [-160, 158]],      // 7: 明治通り N -> 職安通り W
  [[2248, -160], [2248, 2193], [-160, 2193]],    // 8: 明治通り S -> 靖國通り W
  [[-160, 2177], [2232, 2177], [2232, -160]],    // 9: 靖國通り E -> 明治通り N
];
const KB_AMBULANCE_ROUTES = [0, 1, 7] as const;
interface KbVehLine { pts: [number, number][]; cum: number[]; len: number; }
function kbBuildVehLine(raw: readonly [number, number][], r = 26): KbVehLine {
  const pts: [number, number][] = [[raw[0][0], raw[0][1]]];
  for (let i = 1; i < raw.length - 1; i++) {
    const p = raw[i - 1], c = raw[i], n = raw[i + 1];
    const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1;
    const l2 = Math.hypot(n[0] - c[0], n[1] - c[1]) || 1;
    const ax = c[0] + ((p[0] - c[0]) * r) / l1, ay = c[1] + ((p[1] - c[1]) * r) / l1;
    const bx = c[0] + ((n[0] - c[0]) * r) / l2, by = c[1] + ((n[1] - c[1]) * r) / l2;
    for (let j = 0; j <= 8; j++) {
      const t = j / 8, u = 1 - t;
      pts.push([u * u * ax + 2 * u * t * c[0] + t * t * bx, u * u * ay + 2 * u * t * c[1] + t * t * by]);
    }
  }
  pts.push([raw[raw.length - 1][0], raw[raw.length - 1][1]]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return { pts, cum, len: cum[cum.length - 1] };
}
const KB_VEH_LINES: KbVehLine[] = KB_VEH_ROUTES_RAW.map(p => kbBuildVehLine(p));
function kbAlongLine(l: KbVehLine, s: number, out: { x: number; y: number; dx: number; dy: number }) {
  const pts = l.pts, cum = l.cum;
  let i = 1;
  while (i < pts.length - 1 && cum[i] < s) i++;
  const a = pts[i - 1], b = pts[i];
  const seg = cum[i] - cum[i - 1] || 1;
  const k = Math.max(0, Math.min(1, (s - cum[i - 1]) / seg));
  out.x = a[0] + (b[0] - a[0]) * k;
  out.y = a[1] + (b[1] - a[1]) * k;
  out.dx = (b[0] - a[0]) / seg;
  out.dy = (b[1] - a[1]) / seg;
}
// Exact upstream kb-ambient.ts:150-160 Kaiju (1753) per-frame eyes [dx,dy,r] & mouth [dx,dy] (frames 3 & 4 are rear views!)
const KB_KAIJU_EYES: readonly (readonly [number, number, number][])[] = [
  [[-10, -52.8, 6.2], [18.2, -60.8, 3.8]],
  [[20, -52, 5.5], [36.5, -64.5, 1.8]],
  [[44, -76.2, 2]],
  [],
  [],
  [[-33.8, -85.2, 3.5]],
  [[-23.8, -56.2, 5.2], [-37, -69.8, 2.5]],
  [[-6.2, -53, 5.5], [-33.5, -59, 4.8]],
];
const KB_KAIJU_MOUTH: readonly (readonly [number, number] | null)[] = [
  [7.8, -42.8], [36.8, -38.5], null, null, null, null, [-34.5, -40], [-21, -35.8],
];
// Upstream jq-street.ts:45-66 Jiqing Loudspeaker slogan ticker lines
const JQ_ANNOUNCEMENTS: readonly string[] = [
  '社員同志們，今天的工分已經記好了，請不要再去找記工員',
  '供銷社到了一批暖水瓶，每戶限購一個，請帶好購貨本',
  '最新消息：本市自行車突破一百萬輛，請大家注意靠右行駛',
  '現在開始做第五套廣播體操，預備——起！',
  '今晚七點，廣場放映露天電影，請自帶小板凳',
  '冬儲大白菜到貨了，請各戶憑本領取',
  '愛國衛生運動：明天上午大掃除，每戶出一人',
  '糧店通知：本月細糧供應不變，請按時購買',
  '請騎自行車的同志注意：車鈴要響，車閘要靈',
  '大字報欄即將更換，請同志們抓緊時間抄寫',
  '理髮店通知：本週推出新髮型「青年頭」，歡迎同志們來理髮',
  '副食店到了一批鹹菜，數量有限，先到先得',
];
interface Ah11Tower { x: number; y: number; res: number; facing: number; }
interface JqLane { ax: number; ay: number; dx: number; dy: number; len: number; avenue: boolean; }
interface JqVehicle { laneIdx: number; s: number; speed: number; res: number; }
interface KbVehicle {
  res: number;
  line: KbVehLine;
  s: number;
  speed: number;
  pace: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  kind: 'car' | 'police' | 'ambulance';
}
interface KbCrow { x: number; y: number; frame: number; t: number; }
interface KbTrainState { state: 'away' | 'in' | 'dwell' | 'out'; t: number; front: number; wait: number; }

interface WxLook {
  r: number;
  g: number;
  b: number;
  a: number;
  warm: number;
  overcast: number;
  sheen: number;
  cloud: number;
  clouds: number;
  fog: number;
  rain: number;
  snow: number;
  slant: number;
  drift: number;
  bolts: number;
  gust: number;
  patter: number;
}

const WX_ZERO: WxLook = {
  r: 0, g: 0, b: 0, a: 0,
  warm: 0, overcast: 0, sheen: 0,
  cloud: 0, clouds: 0, fog: 0,
  rain: 0, snow: 0, slant: 0, drift: 0,
  bolts: 0, gust: 0, patter: 0,
};
const WX_KEYS = Object.keys(WX_ZERO) as (keyof WxLook)[];

function wxLookOf(w: Weather | null, bright: boolean, night = false): WxLook {
  const L: WxLook = { ...WX_ZERO };
  if (!w) return L;
  const i = w.intensity ?? 0.6;
  const slant = Math.cos(w.wind ?? 0.35);
  switch (w.kind as WeatherKind) {
    case 'sunny':
      if (!night) {
        L.r = 255; L.g = 226; L.b = 158; L.a = 0.04;
        L.warm = 0.72 + 0.28 * (1 - 0.3 * i);
      }
      L.drift = 14;
      break;
    case 'cloudy':
      // Upstream weather-fx.ts:58-63: 晴 & 多雲 never cast grey overcast veils or white daytime cloud blobs over the board
      // (especially critical on neon night maps like Kabukicho 106 & Chongqing 109!). Keeps only subtle breeze audio.
      if (!night) {
        L.r = 255; L.g = 226; L.b = 160; L.a = 0.03;
        L.warm = 0.55 * (1 - 0.3 * i);
      }
      L.drift = 14;
      L.gust = 0.05;
      break;
    case 'rain':
      L.r = 28; L.g = 44; L.b = 74; L.a = night ? 0.06 + 0.05 * i : (bright ? 0.12 : 0.16) + 0.11 * i;
      L.sheen = night ? 0.28 + 0.22 * i : 0.5 + 0.4 * i;
      if (!night) { L.cloud = 0.15 + 0.06 * i; L.clouds = 5; }
      L.drift = 24;
      L.rain = 0.30 + 0.70 * i;
      L.slant = slant * (0.10 + 0.12 * i);
      L.patter = 0.38 + 0.62 * i;
      L.gust = 0.10 * i;
      break;
    case 'storm':
      L.r = 18; L.g = 24; L.b = 48; L.a = night ? 0.10 : bright ? 0.20 : 0.26;
      L.sheen = night ? 0.42 : 0.8;
      if (!night) { L.cloud = 0.23; L.clouds = 6; }
      L.drift = 36;
      L.rain = 0.82 + 0.18 * i;
      L.slant = slant * 0.24;
      L.bolts = 5.5 + 4 * i;
      L.patter = 0.94;
      L.gust = 0.38;
      break;
    case 'typhoon':
      L.r = 22; L.g = 34; L.b = 56; L.a = night ? 0.12 : bright ? 0.22 : 0.29;
      L.sheen = night ? 0.48 : 0.9;
      if (!night) { L.cloud = 0.28; L.clouds = 7; }
      L.drift = 90;
      L.rain = 1.0;
      L.slant = (slant >= 0 ? 1 : -1) * 0.52;
      L.bolts = 2.0;
      L.patter = 0.98;
      L.gust = 0.92;
      break;
    case 'snow':
      L.r = bright ? 82 : 158; L.g = bright ? 98 : 174; L.b = bright ? 132 : 204;
      L.a = night ? 0.05 + 0.04 * i : (bright ? 0.12 : 0.10) + 0.07 * i;
      if (!night) { L.cloud = 0.11; L.clouds = 4; }
      L.drift = 12;
      L.snow = 0.30 + 0.70 * i;
      L.slant = slant * (0.15 + 0.35 * i);
      L.gust = 0.16 + 0.24 * i;
      break;
    case 'fog':
      L.r = night ? 150 : 218; L.g = night ? 168 : 228; L.b = night ? 196 : 238;
      L.a = night ? 0.06 + 0.05 * i : 0.11 + 0.09 * i;
      L.fog = night ? 0.32 + 0.28 * i : 0.55 + 0.45 * i;
      L.drift = 12;
      L.gust = 0.05;
      break;
  }
  return L;
}

const S = 1.2175;
const K = Math.SQRT1_2;
const VIEW = 440;
const CHAR_BASE = 128;
const CHAR_STRIDE = 21;
const DICE_SCALE = 0.65;

const ATTACH: readonly [number, number][] = [
  [-10, -22], [-22, -10], [-22, 10], [-10, 22],
  [10, 22], [22, 10], [22, -10], [10, -22],
];
const ATTACH_FAR: readonly [number, number][] = [
  [-18, -44], [-44, -18], [-44, 18], [-18, 44],
  [18, 44], [44, 18], [44, -18], [18, -44],
];
const DICE_T: readonly [number, number][] = [
  [4, 12], [12, 12], [8, 6], [-4, -6],
  [-12, -12], [-24, -12], [-20, -6], [-12, 6],
];
const FORK_ALONGS = [-12, 2.5, 2.5, 15.5, 2.5, 2.5, -12] as const;
const FORK_SIDES = [-3.8, -3.8, -9.2, 0, 9.2, 3.8, 3.8] as const;

const Layer = {
  mark: -1,
  building: 0,
  npc: 8,
  player: 12,
  current: 13,
  zzz: 14,
  fx: 20,
} as const;

/** Upstream FLC dimensions in original px (440x440 unless listed, effects.ts:478). */
const FLC_SIZE: Record<number, readonly [number, number]> = {
  524: [440, 74],
  526: [110, 110],
  536: [28, 40],
  537: [31, 39],
};

/** Upstream FLC frame delays quantized cleanly to 60Hz VSync multiples (16.667ms) for zero 3:2 pulldown judder. */
const FLC_DELAY: Record<number, number> = {
  523: 50, 524: 100, 525: 116.7, 526: 116.7, 527: 66.7, 528: 116.7, 529: 66.7, 530: 116.7,
  531: 116.7, 532: 116.7, 533: 66.7, 534: 66.7, 535: 66.7, 536: 66.7, 537: 66.7, 538: 66.7,
  539: 66.7, 540: 100, 541: 100, 542: 133.3, 543: 100, 544: 100, 545: 100, 546: 100,
  547: 100, 548: 100, 549: 100, 550: 66.7, 551: 100, 552: 66.7, 553: 50, 554: 83.3,
  555: 66.7, 556: 66.7, 557: 66.7, 558: 50,
};

/** Known HD AI-upscaled parachute frames that flash a hallucinated close-up canopy right at touchdown (verified in APK). */
const AIRDROP_SKIP_FRAME: Record<number, number> = {
  559: 33, // John Joe: f33 giant blue canopy flash
  560: 33, // Salambas: f33 giant brown canopy pop before f34
  561: 33, // Ninja: f33 giant purple canopy flash
  567: 29, // Wumi: f29 giant yellow-striped canopy flash
};

export function flcDelayMs(res: number): number {
  return FLC_DELAY[res] ?? (res >= 559 && res <= 570 ? 50 : 66.7);
}

function isFlcClip(arch: 'Data' | 'map' | 'Panel', res: number): boolean {
  return arch === 'Data' && res >= 523 && res <= 570;
}

export const screenDir = (dir: number, rot: number) => (dir + 8 - rot) & 7;
export const buildingFrame = (facing: number, rot: number) => (8 - facing - rot) & 7;
const houseSet = (b: { mapId: number; stockGroup?: number }) =>
  b.mapId >= 5000 ? (((b.stockGroup ?? 0) % 8) + 8) % 8 : b.mapId & 7;
const plotless = (mapId: number) => mapId >= 5000 || EDITOR_MADE_MAPS.has(mapId);

// ---------------------------------------------------------------------------
// Remake Building & Pad Sprite Selectors (matching upstream ui/*)
// ---------------------------------------------------------------------------
const CITY_LOT_BASE: Record<number, number> = { 100: 2700, 101: 2800, 102: 2900, 103: 3000, 104: 3100 };
const CITY_TIERS: Record<number, number[]> = {
  1: [1, 2, 3, 4, 5, 6],
  2: [7, 8, 9, 10, 11, 12],
  3: [13, 14, 15, 16],
  4: [17, 18, 19, 20],
  5: [21, 22, 23, 24],
};
const KB_SHOP_SPRITE: Record<number, number> = { 10: 1771, 11: 1776, 12: 1781, 13: 1786, 4: 1791 };
const KB_LOT_SHOPS: [number, number][] = [
  ...[0, 1, 2, 3, 4].map(s => [1811 + 3 * s, 1813 + 3 * s] as [number, number]),
  ...[0, 1, 2, 3, 4, 5, 6].map(s => [1861 + 2 * s, 1862 + 2 * s] as [number, number]),
];
const KB_TALL_FIRST: Record<number, number> = { 3: 1851, 4: 1831, 5: 1841 };
const JQ_FAC_FIRST: Record<number, number> = { 0: 3631, 1: 3632, 2: 3637, 14: 3642, 4: 3647 };
const JQ_TALL: Record<number, number> = { 3: 3617, 4: 3620, 5: 3623 };
const JQ_PAD_AUX = new Set([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31]);

function stableHash(a: number, b: number): number {
  let h = (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

const _cityTierCache = new Map<number, number[]>();
const _landSelOut = { res: 0, useRoadDoor: false };
const _facSelOut = { res: 0, useRoadDoor: false, zeroFacing: false };

function selectLandRes(game: Game, art: VitaMapArt, l: { id: number; level: number; chain: number | boolean }): {
  res: number;
  useRoadDoor: boolean;
} {
  if (l.chain && art.builds?.chain && bank.has('map', art.builds.chain)) {
    _landSelOut.res = art.builds.chain;
    _landSelOut.useRoadDoor = true;
    return _landSelOut;
  }
  const buildRow = !l.chain ? art.builds?.lots?.[Math.min(5, l.level) - 1] : undefined;
  if (buildRow?.length) {
    const h = Math.imul(l.id ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
    const cand = buildRow[(h >>> 7) % buildRow.length];
    if (bank.has('map', cand)) {
      _landSelOut.res = cand;
      _landSelOut.useRoadDoor = true;
      return _landSelOut;
    }
  }
  if (!l.chain && kbRules(game)) {
    const lv = Math.max(1, Math.min(5, l.level));
    const h = stableHash(game.settings.mapId, l.id);
    const st = h % KB_LOT_SHOPS.length;
    const tv = (h >>> 8) % 6;
    const cand = lv <= 2 ? KB_LOT_SHOPS[st][lv - 1] : KB_TALL_FIRST[lv] + tv;
    if (bank.has('map', cand)) {
      _landSelOut.res = cand;
      _landSelOut.useRoadDoor = false;
      return _landSelOut;
    }
  }
  if (!l.chain && jqRules(game)) {
    const lv = Math.max(1, Math.min(5, l.level));
    const h = stableHash(game.settings.mapId, l.id);
    const st = h % 8;
    const tv = (h >>> 8) % 3;
    const cand = lv === 1 ? 3601 + st : lv === 2 ? 3609 + st : JQ_TALL[lv] + tv;
    if (bank.has('map', cand)) {
      _landSelOut.res = cand;
      _landSelOut.useRoadDoor = false;
      return _landSelOut;
    }
  }
  if (!l.chain && CITY_LOT_BASE[game.settings.mapId]) {
    const base = CITY_LOT_BASE[game.settings.mapId];
    const lv = Math.max(1, Math.min(5, l.level));
    const ck = (game.settings.mapId << 4) | lv;
    let tier = _cityTierCache.get(ck);
    if (!tier) {
      tier = CITY_TIERS[lv].filter(n => bank.has('map', base + n));
      _cityTierCache.set(ck, tier);
    }
    if (tier.length) {
      const h = stableHash(l.id, game.settings.seed >>> 0);
      _landSelOut.res = base + tier[h % tier.length];
      _landSelOut.useRoadDoor = false;
      return _landSelOut;
    }
  }
  const hs = houseSet(game.board);
  _landSelOut.res = l.chain ? 79 + hs : 39 + hs * 5 + Math.max(1, Math.min(5, l.level)) - 1;
  _landSelOut.useRoadDoor = false;
  return _landSelOut;
}

function selectFacilityRes(
  game: Game,
  art: VitaMapArt,
  fa: { id: number; type: number; level: number },
): { res: number; useRoadDoor: boolean; zeroFacing: boolean } {
  const mkRow = art.builds?.fac?.[String(fa.type)];
  if (mkRow?.length) {
    const cand = mkRow[Math.min(fa.level, mkRow.length) - 1];
    if (bank.has('map', cand)) {
      _facSelOut.res = cand;
      _facSelOut.useRoadDoor = true;
      _facSelOut.zeroFacing = false;
      return _facSelOut;
    }
  }
  if (jqRules(game) && JQ_FAC_FIRST[fa.type] !== undefined) {
    const first = JQ_FAC_FIRST[fa.type];
    const cand = fa.type === 0 ? first : first + Math.max(1, Math.min(5, fa.level)) - 1;
    if (bank.has('map', cand)) {
      _facSelOut.res = cand;
      _facSelOut.useRoadDoor = false;
      _facSelOut.zeroFacing = true;
      return _facSelOut;
    }
  }
  if (fa.type >= 5 && fa.type <= 9) {
    const cand = 1600 + (fa.type - 5) * 10 + Math.max(1, Math.min(5, fa.level));
    if (bank.has('map', cand)) {
      _facSelOut.res = cand;
      _facSelOut.useRoadDoor = false;
      _facSelOut.zeroFacing = true;
      return _facSelOut;
    }
  }
  if (kbRules(game) && KB_SHOP_SPRITE[fa.type]) {
    const cand = KB_SHOP_SPRITE[fa.type] + Math.max(1, Math.min(5, fa.level)) - 1;
    if (bank.has('map', cand)) {
      _facSelOut.res = cand;
      _facSelOut.useRoadDoor = false;
      _facSelOut.zeroFacing = true;
      return _facSelOut;
    }
  }
  const mapId = game.settings.mapId;
  if (fa.type === 1 && (fa.level === 4 || fa.level === 5) && !(mapId >= 4 && mapId <= 7)) {
    const nightCand = mapId === 109 ? 2620 + fa.level : 0;
    const cand = nightCand && bank.has('map', nightCand) ? nightCand : 2600 + fa.level;
    if (bank.has('map', cand)) {
      _facSelOut.res = cand;
      _facSelOut.useRoadDoor = true;
      _facSelOut.zeroFacing = false;
      return _facSelOut;
    }
  }
  const hs = houseSet(game.board);
  const stage = hs >> 2;
  const inStage = hs & 3;
  const i =
    fa.type === 0 ? 0 : fa.type === 1 ? fa.level : fa.type === 2 ? 5 + fa.level : fa.type === 3 ? 11 : 11 + fa.level;
  _facSelOut.res = stage === 0 ? 87 + i : 104 + inStage * 17 + i;
  _facSelOut.useRoadDoor = false;
  _facSelOut.zeroFacing = true;
  return _facSelOut;
}

// Fallback pad labels for editor special squares without custom PNGs (tile inspect uses upstream map-info.ts describe() 1:1!)
const SPECIAL_DESC: Record<string, string[]> = {
  exam: ['貢院', '停留時應試答題'],
  cock: ['鬥雞場', '停留可押注鬥雞'],
  exile: ['發配所'],
  move: ['小事件', '停留抽一張小事件：前進、後退、轉向……'],
  boat: ['汴河漕運', '停留可乘漕船去梁山'],
  juyi: ['聚義廳', '集齊檔口來此兌換'],
  ling: ['梁山令', '停留抽一張梁山令'],
  tiger: ['景陽岡', '停留上岡打虎'],
  wrestle: ['相撲擂台', '停留上台比試'],
  gang: ['黃泥岡', '停留可拉霸搶生辰綱'],
  inn: ['十字坡', '孫二娘的黑店，會被送回城'],
  pig: ['野豬林', '停留射野豬'],
  land: ['金沙灘', '梁山泊的渡口'],
  yard: ['龍江寶船廠'],
  ...Object.fromEntries(Object.entries(POSTS).map(([k, v]) => [k, [v.name, '停留可乘驛馬']])),
};

// ---------------------------------------------------------------------------
// Actor, Speech, Popup & Effect Types
// ---------------------------------------------------------------------------
interface WalkSeg {
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  t0: number;
  ms: number;
  dir: number;
  done: () => void;
}

interface ActorState {
  x: number;
  y: number;
  px: number;
  py: number;
  dir: number;
  phase: number; // 0 still, 1 walk, 2 dice throw, 3 demolish
  anim: number;
  zzz: number;
  visible: boolean;
  poseOverride: number | null;
  segs?: WalkSeg[];
  idleAt?: number;
  animAcc?: number;
  zzzAcc?: number;
  carryDist?: number;
}

interface MoveJob {
  tx: number;
  ty: number;
  speed: number;
  pxPerSec: number;
  done: () => void;
}

interface GlideJob {
  x0: number;
  y0: number;
  tx: number;
  ty: number;
  elapsed: number;
  ms: number;
  easeOutOnly?: boolean;
  done?: () => void;
}

interface SortItem {
  key: number;
  kind: 0 | 1 | 2; // 0 = sprite, 1 = mark disc, 2 = train gangway bellows quad
  arch: 'Data' | 'map' | 'Panel';
  res: number;
  fr: number;
  x: number;
  y: number;
  sc: number;
  col: number;
  r: number;
  flip: boolean;
  rot: number;
  // Optional 4-point screen quad for kind === 2 (zero extra allocation per frame!)
  qx0?: number; qy0?: number; qx1?: number; qy1?: number;
  qx2?: number; qy2?: number; qx3?: number; qy3?: number;
}

interface DiceAnim {
  actorId: number;
  values: number[];
  stage: 'throw' | 'tumble' | 'faces';
  /** Frozen throw-spot world coordinates & facing so dice NEVER follow a moving character! */
  wx: number;
  wy: number;
  dir: number;
  t0: number;
  playMs: number;
  durMs: number;
  sounded: boolean;
  waitReady: boolean;
  readySince: number;
  rtMode: boolean;
  fadeStartMs?: number;
  done: () => void;
}

export interface SpeechBubble {
  actorId?: number;
  character?: number;
  expr: number;
  speakerName: string;
  speakerColor: number;
  text: string;
  t0: number;
  untilMs: number;
  done?: () => void;
}

// ---------------------------------------------------------------------------
// Upstream 11-Shell Fireworks Engine (Zero-GC typed-array port of ui/fireworks.ts)
// ---------------------------------------------------------------------------
const FW_END_S = 2.772;
const FW_CAP = 720;
const FW_COLORS_RGB = [
  0xffd23c, // 0 gold
  0xff3c54, // 1 red
  0x3ce4ff, // 2 cyan
  0xff50d6, // 3 magenta
  0x5cff6e, // 4 green
  0xfff6de, // 5 silver
  0xff8e28, // 6 orange
  0xa87aff, // 7 violet
];
const FW_TAIL_RGB = [
  0xffe06e,
  0xff6c7f,
  0x6cebff,
  0xff7ce0,
  0x84ff92,
  0xfff8e6,
  0xffaa5e,
  0xbe9bff,
];
const FW_BRIGHT = [1, 2, 3, 4, 7, 0, 6];
type FwKind = 'peony' | 'chrys' | 'ring' | 'willow' | 'crackle';
interface FwShell { t: number; kind: FwKind; x: number; h: number; rise: number }
interface FwRocket { t0: number; rise: number; x0: number; y0: number; x1: number; y1: number; kind: FwKind; c1: number; c2: number; r: number; acc: number }
interface FwFlash { x: number; y: number; r: number; c: number; t0: number }
const FW_SHOW: readonly FwShell[] = [
  { t: 0.00, kind: 'peony', x: -0.12, h: 0.72, rise: 0.36 },
  { t: 0.15, kind: 'ring', x: 0.62, h: 0.50, rise: 0.38 },
  { t: 0.32, kind: 'chrys', x: -0.66, h: 0.45, rise: 0.40 },
  { t: 0.47, kind: 'willow', x: 0.12, h: 0.98, rise: 0.48 },
  { t: 0.66, kind: 'peony', x: 0.70, h: 0.82, rise: 0.42 },
  { t: 0.82, kind: 'crackle', x: -0.42, h: 0.90, rise: 0.44 },
  { t: 0.98, kind: 'ring', x: -0.80, h: 0.62, rise: 0.40 },
  { t: 1.10, kind: 'chrys', x: 0.42, h: 0.55, rise: 0.40 },
  { t: 1.27, kind: 'peony', x: -0.05, h: 0.86, rise: 0.40 },
  { t: 1.31, kind: 'crackle', x: 0.74, h: 0.72, rise: 0.38 },
  { t: 1.35, kind: 'peony', x: -0.72, h: 0.78, rise: 0.38 },
];
const FW_KINDS: Record<FwKind, { n: number; r: number; drag: number; grav: number; life: [number, number]; tail: number; size: number }> = {
  peony: { n: 88, r: 104, drag: 2.7, grav: 70, life: [1.0, 1.2], tail: 0.055, size: 4.0 },
  chrys: { n: 78, r: 112, drag: 2.5, grav: 64, life: [1.05, 1.3], tail: 0.11, size: 3.5 },
  ring: { n: 56, r: 96, drag: 2.9, grav: 60, life: [0.95, 1.08], tail: 0.05, size: 4.0 },
  willow: { n: 68, r: 116, drag: 1.7, grav: 92, life: [1.5, 1.7], tail: 0.16, size: 3.3 },
  crackle: { n: 60, r: 96, drag: 2.7, grav: 70, life: [0.72, 0.86], tail: 0.045, size: 3.6 },
};
const FW_STAR = 0, FW_EMBER = 1, FW_SPARK = 2;
const FW_TRAIL = 1, FW_POP = 2, FW_TWINKLE = 4, FW_SHIFT = 8;
const FW_BUCKET_COLORS = (() => {
  const out = new Int32Array(24);
  const tiers = [82, 168, 245];
  for (let c = 0; c < 8; c++) {
    const hex = FW_COLORS_RGB[c] ?? 0xffd23c;
    for (let t = 0; t < 3; t++) out[c * 3 + t] = rgb(hex, tiers[t]);
  }
  return out;
})();

class FireworkBurst {
  wx: number;
  wy: number;
  t = 0;
  wall = 0;
  endS: number;
  private shells: FwShell[];
  rockets: FwRocket[] = [];
  flashes: FwFlash[] = [];
  private level = 0.56;
  n = 0;
  x = new Float32Array(FW_CAP);
  y = new Float32Array(FW_CAP);
  vx = new Float32Array(FW_CAP);
  vy = new Float32Array(FW_CAP);
  age = new Float32Array(FW_CAP);
  life = new Float32Array(FW_CAP);
  drag = new Float32Array(FW_CAP);
  grav = new Float32Array(FW_CAP);
  tail = new Float32Array(FW_CAP);
  size = new Float32Array(FW_CAP);
  col = new Uint8Array(FW_CAP);
  col2 = new Uint8Array(FW_CAP);
  kind = new Uint8Array(FW_CAP);
  flag = new Uint8Array(FW_CAP);

  constructor(wx: number, wy: number, durMs = 2772) {
    this.wx = wx;
    this.wy = wy;
    this.endS = Math.max(1.2, durMs / 1000);
    const scale = this.endS / FW_END_S;
    this.shells = FW_SHOW.map(s => ({
      ...s,
      t: s.t * scale + (s.t ? (Math.random() - 0.5) * 0.05 : 0),
      x: s.x + (Math.random() - 0.5) * 0.14,
      h: Math.min(1, s.h + (Math.random() - 0.5) * 0.1),
    }));
  }

  get over(): boolean {
    return this.t >= this.endS || this.wall >= this.endS * 1000 + 500;
  }

  rocketAt(r: FwRocket, t: number) {
    const u = Math.min(1, Math.max(0, (t - r.t0) / r.rise));
    const e = 1 - (1 - u) * (1 - u);
    return { x: r.x0 + (r.x1 - r.x0) * e + Math.sin(u * 9 + r.x0) * 1.5 * (1 - u), y: r.y0 + (r.y1 - r.y0) * e, u };
  }

  step(ms: number, up: number, left: number, right: number) {
    this.wall += ms;
    const dt = Math.min(0.08, Math.max(0, ms / 1000));
    const t = (this.t = Math.min(this.endS, this.t + dt));
    while (this.shells.length && this.shells[0].t <= t) {
      this.launch(this.shells.shift()!, up, left, right);
    }
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      if (!this.stepRocket(this.rockets[i], t, dt)) this.rockets.splice(i, 1);
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      if (t - this.flashes[i].t0 >= 0.3) this.flashes.splice(i, 1);
    }
    this.stepParticles(t, dt);
  }

  private launch(s: FwShell, up: number, left: number, right: number) {
    const k = FW_KINDS[s.kind];
    const r = Math.max(36, Math.min(k.r * (0.9 + Math.random() * 0.2), (up - 30) * 0.56, Math.min(left, right) * 0.62));
    const top = Math.max(70, Math.min(250, up - r - 6));
    const low = Math.min(top, 78);
    const y1 = -(low + (top - low) * s.h);
    const side = s.x < 0 ? left : right;
    const x1 = s.x * Math.max(0, Math.min(185, side - r - 6));
    const x0 = x1 * 0.45 + (Math.random() - 0.5) * 48;
    const y0 = 6 + Math.random() * 16;
    let c1: number;
    let c2: number;
    if (s.kind === 'willow') {
      c1 = 0;
      c2 = 6;
    } else if (s.kind === 'crackle') {
      c1 = Math.random() < 0.5 ? 0 : 5;
      c2 = c1 === 0 ? 5 : 0;
    } else {
      c1 = FW_BRIGHT[Math.floor(Math.random() * FW_BRIGHT.length)];
      do c2 = FW_BRIGHT[Math.floor(Math.random() * FW_BRIGHT.length)];
      while (c2 === c1);
    }
    this.rockets.push({ t0: s.t, rise: s.rise, x0, y0, x1, y1, kind: s.kind, c1, c2, r, acc: 0 });
  }

  private stepRocket(r: FwRocket, t: number, dt: number): boolean {
    const p = this.rocketAt(r, t);
    r.acc += dt * 54 * this.level;
    while (r.acc >= 1) {
      r.acc--;
      const q = this.rocketAt(r, t - Math.random() * dt);
      this.spawn(
        FW_EMBER,
        q.x + (Math.random() - 0.5) * 2,
        q.y,
        (Math.random() - 0.5) * 22,
        10 + Math.random() * 28,
        0.22 + Math.random() * 0.2,
        2.2,
        150,
        0,
        1.7,
        Math.random() < 0.6 ? 0 : 6,
        0,
        FW_TWINKLE,
      );
    }
    if (p.u < 1) return true;
    this.burst(r, t);
    return false;
  }

  private burst(r: FwRocket, t: number) {
    const k = FW_KINDS[r.kind];
    const cx = r.x1;
    const cy = r.y1;
    this.flashes.push({ x: cx, y: cy, r: r.r, c: r.c1, t0: t });
    const cnt = Math.max(14, Math.round(k.n * this.level));
    const left = Math.max(0.25, this.endS - t - 0.04);
    const pickLife = () =>
      Math.max(0.2, Math.min(k.life[0] + Math.random() * (k.life[1] - k.life[0]), left - (r.kind === 'crackle' ? 0.28 : 0)));
    const v = r.r * k.drag;
    if (r.kind === 'ring') {
      const tilt = 0.45 + Math.random() * 0.5;
      const turn = Math.random() * Math.PI;
      const ct = Math.cos(turn);
      const st = Math.sin(turn);
      const a0 = Math.random() * 6.283;
      for (let i = 0; i < cnt; i++) {
        const a = a0 + (i / cnt) * Math.PI * 2;
        const spd = v * (0.97 + Math.random() * 0.06);
        const ux = Math.cos(a) * spd;
        const uy = Math.sin(a) * spd * tilt;
        this.spawn(FW_STAR, cx, cy, ux * ct - uy * st, ux * st + uy * ct, pickLife(), k.drag, k.grav, k.tail, k.size, r.c1, 0, FW_TWINKLE);
      }
      for (let i = 0, m = Math.round(cnt / 4); i < m; i++) {
        this.sphere(cx, cy, v * 0.35, pickLife(), k, r.c2, 0, FW_TWINKLE);
      }
      return;
    }
    for (let i = 0; i < cnt; i++) {
      if (r.kind === 'peony') this.sphere(cx, cy, v, pickLife(), k, r.c1, r.c2, FW_TWINKLE | FW_SHIFT);
      else if (r.kind === 'chrys') this.sphere(cx, cy, v, pickLife(), k, i % 5 ? r.c1 : r.c2, 0, FW_TRAIL | FW_TWINKLE);
      else if (r.kind === 'willow') this.sphere(cx, cy, v, pickLife(), k, i % 3 ? r.c1 : r.c2, 0, FW_TRAIL);
      else this.sphere(cx, cy, v, pickLife(), k, r.c1, 0, FW_POP);
    }
  }

  private sphere(cx: number, cy: number, v: number, life: number, k: typeof FW_KINDS[FwKind], c: number, c2: number, fl: number) {
    const a = Math.random() * Math.PI * 2;
    const z = Math.random() * 2 - 1;
    const spd = v * Math.sqrt(Math.max(0, 1 - z * z)) * (0.9 + Math.random() * 0.1);
    this.spawn(FW_STAR, cx, cy, Math.cos(a) * spd, Math.sin(a) * spd, life, k.drag, k.grav, k.tail, k.size, c, c2, fl);
  }

  private spawn(kind: number, x: number, y: number, vx: number, vy: number, life: number, drag: number, grav: number, tail: number, size: number, c: number, c2: number, fl: number) {
    const i = this.n;
    if (i >= FW_CAP) return;
    this.n++;
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.age[i] = 0; this.life[i] = life; this.drag[i] = drag; this.grav[i] = grav; this.tail[i] = tail;
    this.size[i] = size; this.col[i] = c; this.col2[i] = c2; this.flag[i] = fl;
  }

  private stepParticles(t: number, dt: number) {
    const left = Math.max(0.05, this.endS - t - 0.02);
    for (let i = 0; i < this.n; ) {
      const age = (this.age[i] += dt);
      if (age >= this.life[i]) {
        if (this.flag[i] & FW_POP && left > 0.08) {
          const px = this.x[i];
          const py = this.y[i];
          for (let j = 0; j < 2; j++) {
            const a = Math.random() * 6.283;
            const s = 40 + Math.random() * 48;
            this.spawn(FW_SPARK, px, py, Math.cos(a) * s, Math.sin(a) * s, Math.min(left, 0.16 + Math.random() * 0.16), 5, 40, 0.03, 2.0, Math.random() < 0.5 ? 5 : 0, 0, FW_TWINKLE);
          }
        }
        const j = --this.n;
        if (i !== j) {
          this.kind[i] = this.kind[j]; this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
          this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j];
          this.tail[i] = this.tail[j]; this.size[i] = this.size[j]; this.col[i] = this.col[j]; this.col2[i] = this.col2[j]; this.flag[i] = this.flag[j];
        }
        continue;
      }
      const d = 1 / (1 + this.drag[i] * dt);
      this.vx[i] *= d;
      this.vy[i] = this.vy[i] * d + this.grav[i] * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      if (this.flag[i] & FW_TRAIL && age > 0.08 && Math.random() < dt * 7 * this.level) {
        this.spawn(FW_EMBER, this.x[i], this.y[i], 0, 6, Math.min(left, 0.22 + Math.random() * 0.18), 2, 30, 0, 1.5, this.col[i], 0, FW_TWINKLE);
      }
      i++;
    }
  }

  alphaOf(i: number, fade: number): number {
    const k = this.age[i] / (this.life[i] > 0.01 ? this.life[i] : 0.01);
    const u = k >= 1 ? 0 : 1 - k;
    let a = (this.kind[i] === FW_STAR ? u * (0.85 + 0.15 * u) : u * u) * fade;
    if (this.flag[i] & FW_TWINKLE && k > 0.6 && ((i * 17 + ((this.t * 30) | 0)) & 3) === 0) a *= 0.3;
    return a;
  }

  colorIdx(i: number): number {
    return this.flag[i] & FW_SHIFT && this.age[i] > this.life[i] * 0.5 ? this.col2[i] : this.col[i];
  }
}

interface FloatingPopup {
  wx: number;
  wy: number;
  text: string;
  color: number;
  t0: number;
  durMs: number;
}

interface SpriteFx {
  wx: number;
  wy: number;
  tx?: number;
  ty?: number;
  arch: 'Data' | 'map' | 'Panel';
  res: number;
  t0: number;
  durMs: number;
  holdMs?: number;
  skippable?: boolean;
  sorted?: boolean;
  origin?: readonly [number, number];
  offset?: readonly [number, number];
  scale?: number;
  offsetY?: number;
  risePx?: number;
  liftPx?: number;
  fallFromPx?: number;
  fixedFrame?: number;
  dir?: number;
  spin?: boolean;
  fadeOut?: boolean;
  caption?: string;
  shakeAmp?: number;
  at?: Record<number, () => void>;
  atPairs?: [number, () => void][];
  fired?: Set<number>;
  waitReady?: boolean;
  readySince?: number;
  playMs: number;
  stallMs: number;
  firstFr: number;
  lastValidFr: number;
  skipFr?: number;
  done?: () => void;
}

interface FrozenLotSnap {
  lands: { owner: number; level: number; chain: number }[];
  facilities: { owner: number; heldBy: number; type: number; level: number }[];
}

export interface ActivePick {
  title: string;
  spots: PickSpot[];
  cancellable: boolean;
  onScreen: boolean;
  selectedIdx: number;
  resolve: (idx: number) => void;
}

interface InfoPopup {
  wx: number;
  wy: number;
  lines: string[];
  t0: number;
  untilMs: number;
}

// ---------------------------------------------------------------------------
// BoardRenderer Class
// ---------------------------------------------------------------------------
export class BoardRenderer {
  game!: Game;
  art!: VitaMapArt;

  cam = { x: 1152, y: 1152 };
  rot = 0;
  userZoom = 1.0;
  zoom = 1.132;
  fy = 0.52;
  focusY = 0.52;
  /** Left map stage viewport inside the 960x544 RichMan 4 shell (top 46px toolbar, right 227px side column). */
  viewX = 0;
  viewY = 46;
  viewW = 733;
  viewH = 498;
  follow: number | null = 0;
  current = 0;
  tickMs = 55; // Configurable by Game Speed (85 slow, 55 normal, 30 fast, 14 turbo)
  stepsLeft: number | null = null;
  showMinimap = false; // Right-bottom slot defaults to classic Photo Calendar; toolbar 地圖 or SELECT toggles Minimap!
  lastMinimapRect: { x: number; y: number; w: number; h: number } | null = null;
  minimapVisible = false;
  weatherEnabled = true; // Respects prefs.weather !== 2 (開 / 只有畫面 / 關)
  weatherAudioEnabled = true; // Respects prefs.weather === 0 (開 -> 畫面+音效)
  cameraMinimal = false; // Respects prefs.camera === 1 (少動)
  mapAnimEnabled = true; // Respects prefs.mapAnim === 0 (開 / 關)
  walkersEnabled = true; // Respects prefs.mapAnim === 0 && prefs.walkers === 0 (街頭行人：開 / 關)
  jqLoudspeakerEnabled = true; // Respects prefs.jqLoudspeaker === 0 (開 / 關)
  groundStyle = 'ghibli'; // ''=原版, 'ghibli'=吉卜力, 'monopoly'=桌遊, 'genshin'=原神
  canPan = false;

  get isGliding(): boolean {
    return this.glide !== null;
  }

  private actors = new Map<number, ActorState>();
  private movers = new Map<number, MoveJob>();
  private glide: GlideJob | null = null;
  private diceAnim: DiceAnim | null = null;
  speech: SpeechBubble | null = null;
  private popups: FloatingPopup[] = [];
  private fxList: SpriteFx[] = [];
  private fireworks: FireworkBurst[] = [];
  private flashing: { refs: Set<number>; t0: number; durMs: number } | null = null;
  private shakeX = 0;
  private shakeY = 0;
  private whiteFlash: { t0: number; durMs: number } | null = null;
  private lotsFrozen = false;
  // Flat TypedArray lot snapshots + cached visual resource IDs (zero per-frame selectLandRes/roadFacing/object allocs!)
  private snapLandOwner = new Int16Array(0);
  private snapLandLevel = new Int16Array(0);
  private snapLandChain = new Int16Array(0);
  private landResCache = new Int32Array(0);
  private landRoadDir = new Int8Array(0);
  private snapFacOwner = new Int16Array(0);
  private snapFacHeldBy = new Int16Array(0);
  private snapFacType = new Int16Array(0);
  private snapFacLevel = new Int16Array(0);
  private facResCache = new Int32Array(0);
  private facRoadDir = new Int8Array(0);
  private decorCntCache = new Int16Array(0);

  // Static 384px spatial chunk grid (built once per map in bindGame; skips 70-85% of off-screen JS iterations!)
  private spCell = 384;
  private spOrigin = -384;
  private spCols = 1;
  private spR0 = 0;
  private spR1 = 0;
  private spC0 = 0;
  private spC1 = 0;
  private spLands: (Int16Array | null)[] = [];
  private spFacs: (Int16Array | null)[] = [];
  private spCos: (Int16Array | null)[] = [];
  private spLandscapes: (Int16Array | null)[] = [];
  private spDecor: (Int16Array | null)[] = [];
  private spPadNodes: (Int16Array | null)[] = [];
  private spStepSegs: (Float32Array | null)[] = [];
  private demolishWait: { id: number; done: () => void } | null = null;
  readonly hiddenObjects = new Set<number>();
  readonly marks = new Set<number>();
  readonly markNodes = new Set<number>();
  picking: ActivePick | null = null;
  infoPopup: InfoPopup | null = null;

  // Fixed pre-allocated weather particle pools (zero per-frame allocations on QuickJS-ng / PS Vita!)
  private readonly wxRainX = new Float32Array(96);
  private readonly wxRainY = new Float32Array(96);
  private readonly wxRainLen = new Float32Array(96);
  private readonly wxSplashX = new Float32Array(18);
  private readonly wxSplashY = new Float32Array(18);
  private readonly wxSplashT = new Float32Array(18);
  private readonly wxSnowX = new Float32Array(72);
  private readonly wxSnowY = new Float32Array(72);
  private readonly wxSnowR = new Float32Array(72);
  private readonly wxSnowPh = new Float32Array(72);
  // World-space drifting cloud shadows (7 × [wx, wy, scale, phase]) and fog banks (8 × [wx, wy, scale, phase])
  private readonly wxClouds = new Float32Array(7 * 4);
  private readonly wxFog = new Float32Array(8 * 4);
  private readonly wxBolt = new Float32Array(12 * 2);
  private wxBoltN = 0;
  private wxBoltAt = -1e9;
  private wxFlashAt = -1e9;
  private wxNextBolt = 0;
  private wxSoftSeeded = false;
  private wxWorldCx = NaN;
  private wxWorldCy = NaN;
  private wxCamProjX = NaN;
  private wxCamProjY = NaN;
  private wxInit = false;
  private wxListenerSet = false;
  private wxCovered = false;
  private wxBright = false;
  private wxNight = false;
  private wxSnapNext = true;
  private wxConverged = false;
  private wxNow: WxLook = { ...WX_ZERO };
  private wxTarget: WxLook = { ...WX_ZERO };
  private wxCacheDate = -1;
  private wxCacheMap = -1;
  private wxCacheSeed = -1;
  private wxCacheVal: ReturnType<typeof todayWeather> | null = null;
  private pickCancelRect: { x: number; y: number; w: number; h: number } | null = null;

  private tickAcc = 0;
  private alpha = 0;
  private ba = 1;
  private bsRot = -1;
  private bsZoom = -1;
  private bsVx = NaN;
  private bsVy = NaN;
  private bsVw = NaN;
  private bsVh = NaN;
  private bsFy = NaN;
  private bsCamX = NaN;
  private bsCamY = NaN;
  private bsShakeX = NaN;
  private bsShakeY = NaN;
  private bb = 0;
  private bc = 0;
  private bd = 1;
  private ox = 0;
  private oy = 0;
  private px0 = 0;
  private py0 = 0;
  private groundPts = new Float32Array(128);
  private visTileId = new Int32Array(64);
  private visTileEps = new Float32Array(64);
  private visTileQ = new Float32Array(64 * 8);
  private forkPts = new Float32Array(28 * 32);
  private fwBucketHead = new Int16Array(24);
  private fwBucketNext = new Int16Array(FW_CAP);
  private tilePaths: string[] = [];
  private loadedGroundMapId = -1;
  private loadedGroundPrefix = '';
  private orderedTilePaths: string[] = [];
  private settleFrames = 0;

  /** Clamps camera dt for the first few frames after a modal/minigame closes so viewport transitions stay silky 60 FPS! */
  resetFrameClock(frames = 3) {
    this.settleFrames = Math.max(this.settleFrames, frames);
  }

  /** Returns active map's preview path & full preload manifest for the authentic Android 1.4.2 LoadingScreen! */
  getPreloadManifest(clips: number[] = []): {
    previewPath: string;
    groundTiles: string[];
    coreSprites: ['Data' | 'map' | 'Panel', number, boolean][];
    clipSprites: ['Data', number][];
  } {
    const g = this.game;
    const pfx = this.loadedGroundPrefix || `grounds/${this.art?.mapId ?? 0}`;
    const coreSprites: ['Data' | 'map' | 'Panel', number, boolean][] = [
      ['Panel', 0, true],
      ['Panel', 1, true],
      ['Panel', 2, true],
      ['Panel', 3, true],
      ['Panel', 4, true],
      ['Panel', 5, true],
      ['Panel', 6, true],
      ['Panel', 7, true],
      ['Data', 2, true],
      ['Data', 517, true],
      ['map', 24, false],
      ['map', 25, false],
    ];
    if (g) {
      for (const p of g.players) {
        if (!p.placed && g.world) continue;
        const b = CHAR_BASE + p.character * CHAR_STRIDE;
        coreSprites.push(['Data', b, true], ['Data', b + 1, true], ['Data', b + 2, true]);
      }
      const hs = houseSet(g.board);
      for (let lv = 0; lv < 5; lv++) coreSprites.push(['map', 39 + hs * 5 + lv, false]);
    }
    const clipSprites: ['Data', number][] = [];
    for (const c of clips) {
      if (bank.has('Data', c)) clipSprites.push(['Data', c]);
    }
    return {
      previewPath: `${pfx}/preview.jpg`,
      groundTiles: [...this.orderedTilePaths],
      coreSprites,
      clipSprites,
    };
  }

  /** Pre-warms ground tiles surrounding a camera destination so long glides & turn switches never stall mid-pan! */
  warmCameraTarget(wx: number, wy: number) {
    if (!this.art || !this.tilePaths.length) return;
    const grid = this.art.ground.grid;
    const span = this.art.ground.worldSize / Math.max(1, grid);
    const cr = Math.max(0, Math.min(grid - 1, Math.floor(wy / span)));
    const cc = Math.max(0, Math.min(grid - 1, Math.floor(wx / span)));
    for (let dr = -1; dr <= 1; dr++) {
      const r = cr + dr;
      if (r < 0 || r >= grid) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = cc + dc;
        if (c < 0 || c >= grid) continue;
        const p = this.tilePaths[r * grid + c];
        if (p && !bank.isPicResident(p)) bank.pic(p, false, true);
      }
    }
  }
  private forkArrowTex = 0;

  private groundPrefixFor(mapId: number, style = this.groundStyle): string {
    if (style !== 'ghibli') {
      const suf = style === '' ? 'orig' : style;
      const cand = `grounds/${mapId}_${suf}`;
      if (host.pak_exists(`${cand}/preview.jpg`)) return cand;
    }
    return `grounds/${mapId}`;
  }

  applyGroundStyle(style: string) {
    if (this.groundStyle === style && this.loadedGroundPrefix === (this.art ? this.groundPrefixFor(this.art.mapId, style) : '')) {
      return;
    }
    this.groundStyle = style;
    if (!this.art) return;
    this.loadGroundTilesFor(this.art);
  }

  private loadGroundTilesFor(art: VitaMapArt) {
    const nextPrefix = this.groundPrefixFor(art.mapId, this.groundStyle);
    bank.clearBgQueues();
    if (this.loadedGroundPrefix && this.loadedGroundPrefix !== nextPrefix) {
      bank.freePicsPrefix(`${this.loadedGroundPrefix}/`);
    }
    this.loadedGroundMapId = art.mapId;
    this.loadedGroundPrefix = nextPrefix;
    const grid = art.ground.grid;
    const ws = art.ground.worldSize;
    const span = ws / Math.max(1, grid);
    const needPts = (grid + 1) * (grid + 1) * 2;
    if (this.groundPts.length < needPts) this.groundPts = new Float32Array(needPts);
    this.tilePaths = new Array(grid * grid);
    const tileOrder: { path: string; d2: number }[] = [];
    for (let r = 0; r < grid; r++) {
      const cy = (r + 0.5) * span;
      for (let c = 0; c < grid; c++) {
        const cx = (c + 0.5) * span;
        const p = `${nextPrefix}/t_${r}_${c}.jpg`;
        this.tilePaths[r * grid + c] = p;
        const dx = cx - this.cam.x;
        const dy = cy - this.cam.y;
        tileOrder.push({ path: p, d2: dx * dx + dy * dy });
      }
    }
    tileOrder.sort((a, b) => a.d2 - b.d2);
    this.orderedTilePaths = tileOrder.map(t => t.path);
    bank.pic(`${nextPrefix}/preview.jpg`, true, true);
    // Pin all BC1-compressed ground tiles for the active map (~8-18 MiB total, freed cleanly on map exit!)
    // so minigames & long camera pans NEVER evict or stall on ground tiles!
    for (let i = 0; i < tileOrder.length; i++) {
      if (i < 4) bank.pic(tileOrder[i].path, true, true);
      else bank.queueBgPic(tileOrder[i].path, true);
    }
  }

  releaseMapGrounds() {
    if (this.loadedGroundMapId >= 0) {
      if (this.loadedGroundMapId === 106) bank.releaseKbNeon();
      if (this.loadedGroundPrefix) bank.freePicsPrefix(`${this.loadedGroundPrefix}/`);
      else bank.freePicsPrefix(`grounds/${this.loadedGroundMapId}/`);
      this.loadedGroundMapId = -1;
      this.loadedGroundPrefix = '';
    }
  }
  private sortPool: SortItem[] = [];
  private sortCount = 0;
  private plateCorners = new Float32Array(256 * 8);
  private plateCols = new Uint32Array(256);
  private tmpMetrics = new Float32Array(4);
  // Zero-alloc batched Kabukicho neon bloom pool (quantized to 16 alpha buckets -> <= 6 GXM draws!)
  private readonly kbGlowRes = new Int32Array(220);
  private readonly kbGlowFr = new Int16Array(220);
  private readonly kbGlowX = new Float32Array(220);
  private readonly kbGlowY = new Float32Array(220);
  private readonly kbGlowSc = new Float32Array(220);
  private readonly kbGlowBuck = new Uint8Array(220);
  private kbGlowBuckMask = 0;
  private kbGlowCount = 0;
  private kbCrowd: Crowd | null = null;
  private kbVehicles: KbVehicle[] = [];
  private kbCrows: KbCrow[] = [];
  private kbTrain: KbTrainState = { state: 'away', t: 0, front: -900, wait: 4 };
  private kbAmbRnd: () => number = kbPrng(0x61626d62);
  private kbNextCar = 0;
  private kbNextSiren = 28;
  private kbClock = 0;
  private kbLastAmbMs = 0;
  private readonly kbPhoneX = new Float32Array(48);
  private readonly kbPhoneY = new Float32Array(48);
  private kbPhoneCount = 0;
  private readonly kbStrobeX = new Float32Array(8);
  private readonly kbStrobeY = new Float32Array(8);
  private kbStrobeCount = 0;
  private kbKaijuX = NaN;
  private kbKaijuY = NaN;
  private kbKaijuFr = 0;
  private kbVideoX = NaN;
  private kbVideoY = NaN;
  private kbVideoFr = 0;
  private readonly kbSteamX = new Float32Array(24);
  private readonly kbSteamY = new Float32Array(24);
  private kbSteamCount = 0;
  private ah11Towers: Ah11Tower[] = [];
  private jqCrowd: Crowd | null = null;
  private jqClock = 0;
  private jqLanes: JqLane[] = [];
  private jqVehicles: JqVehicle[] = [];
  private jqLastAmbMs = 0;
  private mkCrowd: Crowd | null = null;
  private mkKinds: number[] = [];
  private mkAreas: [number, number, number, number, number[]][] = [];
  private mkClock = 0;
  private mkLastAmbMs = 0;
  // Shared street clearance geometry (event pads, all road nodes & segments) spatially indexed so walkers never trample pads/tokens!
  private streetNodePts: Float32Array = new Float32Array(0);
  private streetPadPts: Float32Array = new Float32Array(0);
  private streetSegs: Float32Array = new Float32Array(0);
  private streetGridCols = 0;
  private streetGridRows = 0;
  private streetGridCell = 200;
  private streetNodeGrid: (Float32Array | null)[] = [];
  private streetPadGrid: (Float32Array | null)[] = [];
  private streetSegGrid: (Float32Array | null)[] = [];
  private readonly streetTokenX = new Float32Array(32);
  private readonly streetTokenY = new Float32Array(32);
  private streetTokenN = 0;
  private plateAngles = new Map<number, number>();
  private plateTrig = new Map<number, [number, number]>();
  private forkSpots = new Map<number, { x: number; y: number }>();
  private forkAngles = new Map<number, number>();
  private forkPlanCache: { who: number; node: number; lastNode: number; dir: number; sk: string; plan: Map<number, number> } | null = null;
  private jiqingBranchId: number | null = null;

  // P2: Shengshi Sea Chart billowing clouds (incremental fogLog + ship delta, zero per-frame allocs!)
  private readonly seaFogN = 26;
  private readonly seaFogOpen = new Float32Array(26 * 26);
  private readonly seaFogWant = new Float32Array(26 * 26);
  private readonly seaFogNoise = new Float32Array(26 * 26);
  private readonly seaVisX = new Float32Array(256);
  private readonly seaVisY = new Float32Array(256);
  private readonly seaVisRad = new Float32Array(256);
  private readonly seaVisBuck = new Uint8Array(256);
  private readonly seaShipX = new Float32Array(16);
  private readonly seaShipY = new Float32Array(16);
  private readonly seaShipPrevQ = new Int32Array(32);
  private seaShipPrevN = 0;
  private seaFogLogDone = 0;
  private seaFogLitDone = 0;
  private seaFogFirstSync = true;
  private seaFogOpening = false;
  private readonly seaSeenIds = new Set<number>();
  private readonly seaLitSet = new Set<string>();
  private seaFogNoiseInit = false;
  // Pre-resolved event pad metadata (avoids regex/string replace in 60Hz renderEventPads!)
  private padMetaSrc: Record<number, string> | undefined = undefined;
  private padMetaMap = new Map<number, { path: string; isGate: boolean; gateOpenPath: string; isMini: boolean; isGateLike: boolean }>();
  // Zero-alloc scratch buffers for renderSideMinimap lot & player batching
  private readonly mmMarkX = new Float32Array(192);
  private readonly mmMarkY = new Float32Array(192);
  private readonly mmMarkSz = new Float32Array(192);
  private readonly mmMarkCol = new Uint32Array(192);
  private readonly mmPlX = new Float32Array(8);
  private readonly mmPlY = new Float32Array(8);
  private readonly mmPlR = new Float32Array(8);
  private readonly mmPlChar = new Int8Array(8);
  private readonly mmPlCol = new Uint32Array(8);
  private readonly facTagPool: { tag: string; qx: number; y0: number; tw: number }[] = [];

  bindGame(game: Game, art: VitaMapArt) {
    this.finishAllWaits();
    this.game = game;
    this.art = art;
    this.rot = 0;
    this.userZoom = 1.0;
    this.fy = 0.52;
    this.focusY = 0.52;
    this.stepsLeft = null;
    this.plateAngles.clear();
    this.plateTrig.clear();
    this.forkSpots.clear();
    this.forkAngles.clear();
    this.forkPlanCache = null;
    this.jiqingBranchId = null;
    this.seaFogOpen.fill(0);
    this.seaFogWant.fill(0);
    this.seaFogLogDone = 0;
    this.seaFogLitDone = 0;
    this.seaFogFirstSync = true;
    this.seaFogOpening = false;
    this.seaShipPrevN = 0;
    this.seaShipPrevQ.fill(-999999);
    this.seaSeenIds.clear();
    this.padMetaSrc = undefined;
    this.padMetaMap.clear();
    this.bsRot = -1;
    if (!this.seaFogNoiseInit) {
      let s = 1234567;
      for (let i = 0; i < this.seaFogNoise.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        this.seaFogNoise[i] = s / 4294967296;
      }
      this.seaFogNoiseInit = true;
    }
    this.actors.clear();
    this.marks.clear();
    this.markNodes.clear();
    this.hiddenObjects.clear();
    this.lotsFrozen = false;
    this.initLotCachesAndSpatialGrid(game, art);
    this.popups.length = 0;
    this.fxList.length = 0;
    this.fireworks.length = 0;
    this.infoPopup = null;
    this.wxBright = climateOf(game.settings.mapId) === 'sapporo';
    this.wxCacheDate = -1;
    this.wxCacheMap = -1;
    this.wxCacheSeed = -1;
    this.wxCacheVal = null;
    this.wxSnapNext = true;
    this.wxConverged = false;
    this.wxBoltN = 0;
    this.wxBoltAt = -1e9;
    this.wxFlashAt = -1e9;
    this.wxNextBolt = 0;
    this.wxWorldCx = NaN;
    this.wxWorldCy = NaN;
    this.wxCamProjX = NaN;
    this.wxCamProjY = NaN;
    this.initWeatherPools();

    for (const p of game.players) {
      this.actors.set(p.id, {
        x: 1152,
        y: 1152,
        px: 1152,
        py: 1152,
        dir: p.dir,
        phase: 0,
        anim: 0,
        zzz: 0,
        visible: false,
        poseOverride: null,
      });
    }
    this.syncActors();

    // Snap camera onto current or first placed player
    const cur = game.players[game.current] ?? game.players.find(p => p.placed && !p.bankrupt) ?? game.players[0];
    if (cur && cur.node) {
      const n = nodeById(game.board, cur.node);
      if (n) {
        this.cam.x = n.x;
        this.cam.y = n.y;
      }
    } else {
      const ws = art.ground.worldSize;
      this.cam.x = ws * 0.5;
      this.cam.y = ws * 0.5;
    }
    this.current = cur ? cur.id : 0;
    this.follow = this.current;
    this.updateZoom();
    this.keepOnBoard();
    this.syncBasis();

    // Pre-cache ground tile path strings (zero per-frame string concat) & pre-warm map tiles nearest-first!
    this.loadGroundTilesFor(art);
    // Pre-bake fork-arrow SDF atlas during map load (eliminates first-frame 114K-op SDF hitch!)
    if (!art.sea) this.ensureForkArrowTex();
    for (const d of [0, 1, 2, 3, 4, 5, 6, 7]) bank.warmSprite('Panel', d, d === 0, true);
    bank.warmSprite('Data', 2, false, true);
    bank.warmSprite('map', 24);
    bank.warmSprite('map', 25);
    bank.warmSprite('Data', 517, false, true);
    for (const p of game.players) {
      if (!p.placed && game.world) continue;
      const b = CHAR_BASE + p.character * CHAR_STRIDE;
      if (p.id === this.current) {
        bank.warmSprite('Data', b);
        bank.warmSprite('Data', b + 1);
        bank.queueBgSprite('Data', b + 2);
      } else {
        // Warm standing, walking & dice-throw sheets silently on idle frames so turn switches never stall!
        bank.queueBgSprite('Data', b);
        bank.queueBgSprite('Data', b + 1);
        bank.queueBgSprite('Data', b + 2);
      }
    }
    // Pre-warm map buildings, landmarks, companies & map objects silently in background (fits easily within 92 MiB!)
    const hs = houseSet(game.board);
    for (let lv = 0; lv < 5; lv++) bank.queueBgSprite('map', 39 + hs * 5 + lv);
    bank.queueBgSprite('map', 79 + hs);
    for (const co of game.board.companies) {
      if (co.resource) bank.queueBgSprite('map', co.resource + 38);
    }
    for (const ls of game.board.landscapes) {
      if (ls.resource) bank.queueBgSprite('map', ls.resource + 38);
    }
    for (const fa of game.board.facilities) {
      if (fa.level > 0) bank.queueBgSprite('map', selectFacilityRes(game, art, fa).res);
    }
    for (let obj = 1; obj <= 20; obj++) bank.queueBgSprite('Data', 395 + obj);
    for (const pr of [10, 11, 23, 24, 25, 26, 66, 67, 72]) bank.queueBgSprite('Panel', pr);

    // Pre-compute fork arrow spots & road angles once at map load so panning across forks NEVER stalls mid-glide!
    for (const l of game.board.lands) this.plotAngle(l.id + 2000, l.x, l.y);
    for (const fa of game.board.facilities) this.plotAngle(fa.id + 4000, fa.x, fa.y);
    for (const n of game.board.nodes) {
      let deg = 0;
      for (let k = 0; k < n.adjacent.length; k++) if (n.adjacent[k] > 0) deg++;
      if (deg >= 3) this.forkSpotOf(n);
    }
  }

  finishAllWaits() {
    for (const [id, m] of [...this.movers.entries()]) {
      this.movers.delete(id);
      const a = this.actors.get(id);
      if (a) {
        a.x = a.px = m.tx;
        a.y = a.py = m.ty;
        a.phase = 0;
      }
      m.done();
    }
    for (const a of this.actors.values()) {
      this.endGlides(a);
      a.idleAt = undefined;
    }
    if (this.glide) {
      const g = this.glide;
      this.glide = null;
      this.cam.x = g.tx;
      this.cam.y = g.ty;
      g.done?.();
    }
    if (this.diceAnim) {
      const d = this.diceAnim;
      this.diceAnim = null;
      d.done();
    }
    if (this.speech) {
      const s = this.speech;
      this.speech = null;
      s.done?.();
    }
    for (const fx of this.fxList) fx.done?.();
    this.fxList.length = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.whiteFlash = null;
    this.lotsFrozen = false;
    this.hiddenObjects.clear();
    if (this.demolishWait) {
      const dw = this.demolishWait;
      this.demolishWait = null;
      dw.done();
    }
  }

  setShake(dx: number, dy: number) {
    this.shakeX = dx;
    this.shakeY = dy;
  }

  triggerWhiteFlash(durMs = 1900) {
    this.whiteFlash = { t0: performance.now(), durMs };
  }

  private initLotCachesAndSpatialGrid(game: Game, art: VitaMapArt) {
    const b = game.board;
    const nL = b.lands.length;
    const nF = b.facilities.length;
    this.snapLandOwner = new Int16Array(nL);
    this.snapLandLevel = new Int16Array(nL);
    this.snapLandChain = new Int16Array(nL);
    this.landResCache = new Int32Array(nL);
    this.landRoadDir = new Int8Array(nL);
    this.landRoadDir.fill(-1);

    this.snapFacOwner = new Int16Array(nF);
    this.snapFacHeldBy = new Int16Array(nF);
    this.snapFacType = new Int16Array(nF);
    this.snapFacLevel = new Int16Array(nF);
    this.facResCache = new Int32Array(nF);
    this.facRoadDir = new Int8Array(nF);
    this.facRoadDir.fill(-1);

    for (let i = 0; i < nL; i++) {
      const l = b.lands[i];
      this.snapLandOwner[i] = l.owner;
      this.snapLandLevel[i] = l.level;
      this.snapLandChain[i] = l.chain ? 1 : 0;
      if (l.level > 0) {
        const sel = selectLandRes(game, art, l);
        this.landResCache[i] = sel.res;
        this.landRoadDir[i] = sel.useRoadDoor ? this.roadFacing(l.id + 2000, l.x, l.y) : -1;
      }
    }
    for (let i = 0; i < nF; i++) {
      const f = b.facilities[i];
      this.snapFacOwner[i] = f.owner;
      this.snapFacHeldBy[i] = f.heldBy ?? 0;
      this.snapFacType[i] = f.type;
      this.snapFacLevel[i] = f.level;
      if (f.level > 0) {
        const sel = selectFacilityRes(game, art, f);
        this.facResCache[i] = sel.res;
        this.facRoadDir[i] = sel.useRoadDoor ? this.roadFacing(f.id + 4000, f.x, f.y) : -1;
      }
    }

    const cell = 384;
    const ws = art.ground.worldSize || 2304;
    const cols = Math.max(2, Math.ceil(ws / cell) + 2);
    const total = cols * cols;
    this.spCell = cell;
    this.spOrigin = -cell;
    this.spCols = cols;
    const cellIdx = (wx: number, wy: number) => {
      const c = Math.max(0, Math.min(cols - 1, Math.floor((wx + cell) / cell)));
      const r = Math.max(0, Math.min(cols - 1, Math.floor((wy + cell) / cell)));
      return r * cols + c;
    };
    const packBuckets = (tmp: number[][]): (Int16Array | null)[] => {
      const out: (Int16Array | null)[] = new Array(total);
      for (let i = 0; i < total; i++) out[i] = tmp[i].length > 0 ? Int16Array.from(tmp[i]) : null;
      return out;
    };
    const mkTmp = () => Array.from({ length: total }, () => [] as number[]);

    const bL = mkTmp();
    for (let i = 0; i < nL; i++) bL[cellIdx(b.lands[i].x, b.lands[i].y)].push(i);
    this.spLands = packBuckets(bL);

    const bF = mkTmp();
    for (let i = 0; i < nF; i++) bF[cellIdx(b.facilities[i].x, b.facilities[i].y)].push(i);
    this.spFacs = packBuckets(bF);

    const bCo = mkTmp();
    for (let i = 0; i < b.companies.length; i++) bCo[cellIdx(b.companies[i].x, b.companies[i].y)].push(i);
    this.spCos = packBuckets(bCo);

    const bLs = mkTmp();
    for (let i = 0; i < b.landscapes.length; i++) {
      if (b.landscapes[i].resource) bLs[cellIdx(b.landscapes[i].x, b.landscapes[i].y)].push(i);
    }
    this.spLandscapes = packBuckets(bLs);

    const decors = art.decor;
    this.decorCntCache = new Int16Array(decors.length);
    const bDec = mkTmp();
    for (let i = 0; i < decors.length; i++) {
      const cnt = bank.frameCount('map', decors[i].res);
      this.decorCntCache[i] = cnt;
      if (cnt > 0) bDec[cellIdx(decors[i].x, decors[i].y)].push(i);
    }
    this.spDecor = packBuckets(bDec);

    // Precompute shared street clearance geometry (all nodes, event/aux pads, and road segments) for living-street maps
    const isKb = !!kbRules(game);
    const isJq = !!jqRules(game);
    const hasMkStreet = !isKb && !isJq && !!art.walkerKinds?.length && (art.walkers?.length ?? 0) > 0;
    if (isKb || isJq || hasMkStreet) {
      const nodes = b.nodes;
      const nPts = new Float32Array(nodes.length * 2);
      const padTmp: number[] = [];
      const segTmp: number[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        nPts[i * 2] = n.x;
        nPts[i * 2 + 1] = n.y;
        if (n.event > 0 || n.aux || b.specials?.[n.id]) {
          padTmp.push(n.x, n.y);
        }
        for (let j = 0; j < n.adjacent.length; j++) {
          const aid = n.adjacent[j];
          if (aid > n.id) {
            const m = nodeById(b, aid);
            if (m) segTmp.push(n.x, n.y, m.x, m.y);
          }
        }
      }
      this.streetNodePts = nPts;
      this.streetPadPts = Float32Array.from(padTmp);
      this.streetSegs = Float32Array.from(segTmp);
      // Build spatial grid (200px cells) so streetClearAlpha inspects only nearby nodes/segments (~15x faster!)
      const sCell = 200;
      const sCols = Math.max(1, Math.ceil((ws + 200) / sCell));
      const sRows = Math.max(1, Math.ceil((ws + 200) / sCell));
      const totalC = sCols * sRows;
      const gNodes: number[][] = Array.from({ length: totalC }, () => []);
      const gPads: number[][] = Array.from({ length: totalC }, () => []);
      const gSegs: number[][] = Array.from({ length: totalC }, () => []);
      const sIdx = (x: number, y: number) => {
        const cc = Math.max(0, Math.min(sCols - 1, Math.floor(x / sCell)));
        const rr = Math.max(0, Math.min(sRows - 1, Math.floor(y / sCell)));
        return rr * sCols + cc;
      };
      for (let i = 0; i < nPts.length; i += 2) {
        const bkt = gNodes[sIdx(nPts[i], nPts[i + 1])];
        bkt.push(nPts[i], nPts[i + 1]);
      }
      for (let i = 0; i < padTmp.length; i += 2) {
        const bkt = gPads[sIdx(padTmp[i], padTmp[i + 1])];
        bkt.push(padTmp[i], padTmp[i + 1]);
      }
      for (let i = 0; i < segTmp.length; i += 4) {
        const ax = segTmp[i], ay = segTmp[i + 1], bx = segTmp[i + 2], by = segTmp[i + 3];
        const c0 = Math.max(0, Math.min(sCols - 1, Math.floor(Math.min(ax, bx) / sCell)));
        const c1 = Math.max(0, Math.min(sCols - 1, Math.floor(Math.max(ax, bx) / sCell)));
        const r0 = Math.max(0, Math.min(sRows - 1, Math.floor(Math.min(ay, by) / sCell)));
        const r1 = Math.max(0, Math.min(sRows - 1, Math.floor(Math.max(ay, by) / sCell)));
        for (let r = r0; r <= r1; r++) {
          const ro = r * sCols;
          for (let c = c0; c <= c1; c++) {
            gSegs[ro + c].push(ax, ay, bx, by);
          }
        }
      }
      this.streetGridCols = sCols;
      this.streetGridRows = sRows;
      this.streetGridCell = sCell;
      this.streetNodeGrid = gNodes.map(a => (a.length > 0 ? Float32Array.from(a) : null));
      this.streetPadGrid = gPads.map(a => (a.length > 0 ? Float32Array.from(a) : null));
      this.streetSegGrid = gSegs.map(a => (a.length > 0 ? Float32Array.from(a) : null));
    } else {
      this.streetNodePts = new Float32Array(0);
      this.streetPadPts = new Float32Array(0);
      this.streetSegs = new Float32Array(0);
      this.streetGridCols = 0;
      this.streetGridRows = 0;
      this.streetNodeGrid = [];
      this.streetPadGrid = [];
      this.streetSegGrid = [];
    }

    this.kbCrowd = null;
    this.kbVehicles.length = 0;
    this.kbCrows.length = 0;
    this.kbTrain = { state: 'away', t: 0, front: -900, wait: 4 };
    this.kbClock = 0;
    this.kbLastAmbMs = 0;
    if (isKb) {
      bank.ensureKbNeon();
      // Queue Kabukicho walkers, vehicles, train, plaza folk, street figures in background (0 frame stalls!)
      for (const r of [1768, 1769, 1801, 1802, 1803, 1804, 1805, 1806, 1901, 1902, 1903, 1904, 1905, 1906, 1907, 1908, 1909, 1910, 1911]) {
        bank.queueBgSprite('map', r);
      }
      const kbSeed = ((game.settings.seed ^ 0x6b61626b) >>> 0) || 1;
      this.kbAmbRnd = kbPrng((kbSeed ^ 0x61626d62) >>> 0);
      this.kbNextCar = 0;
      this.kbNextSiren = 25 + this.kbAmbRnd() * 35;
      // Push every 2-pt sidewalk line SIDEWALK=13 px away from its across-street partner / nearest road node
      // so walkers stay crisply on the outer sidewalk rather than clipping road squares & event pads
      const wPaths = art.walkers ?? [];
      if (wPaths.length > 0) {
        const nodes = b.nodes;
        const roadDir = (x: number, y: number): [number, number] | null => {
          let best: [number, number] | null = null;
          let bd = 90 * 90;
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            const d = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
            if (d < bd) {
              bd = d;
              best = [n.x - x, n.y - y];
            }
          }
          return best;
        };
        const SIDEWALK = 13;
        const side: [number, number][][] = wPaths.map(raw => {
          const p = raw as [number, number][];
          if (p.length !== 2) return p.map(([x, y]) => [x, y] as [number, number]);
          const a = p[0], bPt = p[1];
          const l = Math.hypot(bPt[0] - a[0], bPt[1] - a[1]) || 1;
          const nx = -(bPt[1] - a[1]) / l;
          const ny = (bPt[0] - a[0]) / l;
          const mx = (a[0] + bPt[0]) * 0.5, my = (a[1] + bPt[1]) * 0.5;
          let best: [number, number] | null = null;
          let bd = Infinity;
          for (let qi = 0; qi < wPaths.length; qi++) {
            const q = wPaths[qi];
            if (q === raw || q.length !== 2) continue;
            const qmx = (q[0][0] + q[1][0]) * 0.5, qmy = (q[0][1] + q[1][1]) * 0.5;
            const off = (qmx - mx) * nx + (qmy - my) * ny;
            const along = Math.abs((qmx - mx) * ny - (qmy - my) * nx);
            if (Math.abs(Math.abs(off) - 46) < 8 && along < 30 && along < bd) {
              bd = along;
              best = [qmx, qmy];
            }
          }
          const d = best ? [best[0] - mx, best[1] - my] : roadDir(mx, my);
          const s = d && d[0] * nx + d[1] * ny > 0 ? -SIDEWALK : SIDEWALK;
          return [
            [a[0] + nx * s, a[1] + ny * s],
            [bPt[0] + nx * s, bPt[1] + ny * s],
          ];
        });
        const busy = (x: number, y: number) =>
          0.55 + 1.15 * Math.exp(-(((x - 1100) * (x - 1100) + (y - 1400) * (y - 1400)) / (720 * 720)));
        this.kbCrowd = new Crowd(buildTracks(side), 26, kbSeed, roadDir, 3, busy);
      }
      // Seed ground crows at exact upstream CROW_SPOTS (2..3 per spot)
      for (let i = 0; i < KB_CROW_SPOTS.length; i++) {
        const [cx, cy] = KB_CROW_SPOTS[i];
        for (let j = 0; j < 2 + (i % 2); j++) {
          this.kbCrows.push({
            x: cx + (this.kbAmbRnd() - 0.5) * 24,
            y: cy + (this.kbAmbRnd() - 0.5) * 14,
            frame: 0,
            t: this.kbAmbRnd() * 2,
          });
        }
      }
      // Seed 10 initial vehicles spread along the 10 rounded left-hand routes
      for (let i = 0; i < 10; i++) {
        this.spawnKbVehicle(this.kbAmbRnd() * 0.9, i === 0 ? 'police' : i === 1 ? 'ambulance' : 'car');
      }
    }
    // Upstream ah11.ts: APARTMENT HOTEL 11 decorative towers (map/2611..2615) on Map 2 & Japan Maps 100..104.
    // IMPORTANT: Must key by game.settings.mapId (NOT b.mapId), because remake maps 100..107 all inherit binary
    // map_id=2 in their JSON headers; using b.mapId wrongly spawned classic Japan (map 2) towers onto roads in
    // Kabukicho (106), Jiqing (107), Casino (105), and at wrong coordinates in Tokyo/Osaka/Sapporo/Kyushu/Okinawa!
    this.ah11Towers.length = 0;
    const ahSpots = AH11_SPOTS[game.settings.mapId];
    if (ahSpots && ahSpots.length > 0) {
      const AH_RES = [2611, 2612, 2613, 2614, 2615];
      if (AH_RES.every(r => bank.frameCount('map', r) > 0)) {
        const arrows = b.nodes
          .filter(n => n.adjacent.filter(Boolean).length >= 3)
          .map(n => forkSpot(b, n, art.decor));
        const coversArrow = (tx0: number, ty0: number, ax: number, ay: number): boolean => {
          for (let r = 0; r < 8; r++) {
            const th = ((-22.5 + 45 * r) * Math.PI) / 180;
            const c = Math.cos(th);
            const sn = Math.sin(th);
            const tx = 1.2175 * (c * tx0 - sn * ty0);
            const ty = 1.2175 * Math.SQRT1_2 * (sn * tx0 + c * ty0);
            const sx = 1.2175 * (c * ax - sn * ay);
            const sy = 1.2175 * Math.SQRT1_2 * (sn * ax + c * ay);
            if (Math.abs(sx - tx) < 66 && sy > ty - 125 && sy < ty + 50) return true;
          }
          return false;
        };
        const freeSpots = ahSpots.filter(([sx, sy]) => !arrows.some(a => coversArrow(sx, sy, a.x, a.y)));
        let s = ((game.settings.seed ^ 0xa11a11) >>> 0) || 1;
        const rnd = () => {
          s = (s + 0x6d2b79f5) >>> 0;
          let t = Math.imul(s ^ (s >>> 15), s | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const order = freeSpots.map(pt => ({ pt, k: rnd() })).sort((a, c) => a.k - c.k).map(x => x.pt);
        const want = Math.min(order.length, 3 + Math.floor(rnd() * 3) + (worldSize(b) > 2304 ? 1 : 0));
        const taken: [number, number][] = [];
        for (const far of [420, 260, 0]) {
          for (const pt of order) {
            if (taken.length >= want) break;
            if (!taken.includes(pt) && taken.every(t => Math.hypot(t[0] - pt[0], t[1] - pt[1]) >= far)) taken.push(pt);
          }
        }
        let bag: number[] = [];
        for (const [tx, ty] of taken) {
          if (!bag.length) bag = AH_RES.map(r => ({ r, k: rnd() })).sort((a, c) => a.k - c.k).map(x => x.r);
          const res = bag.pop()!;
          this.ah11Towers.push({ x: tx, y: ty, res, facing: 2 * Math.floor(rnd() * 4) });
          bank.queueBgSprite('map', res);
        }
      }
    }
    // Upstream jq-street.ts: Jiqing Map 107 Living Street using exact Crowd (keepRight: true, SIDEWALK=18, clearance!)
    this.jqCrowd = null;
    this.jqClock = 0;
    this.jqLanes.length = 0;
    this.jqVehicles.length = 0;
    this.jqLastAmbMs = 0;
    if (isJq) {
      for (const r of [3401, 3402, 3403, 3404, 3405, 3406, 3407, 3411, 3412, 3413, 3414, 3415, 3416, 3417, 3418, 3419, 3420, 3421, 3422, 3424, 3425, 3426, 3427, 3428, 3429]) {
        bank.queueBgSprite('map', r);
      }
      const wPaths = art.walkers ?? [];
      if (wPaths.length > 0) {
        const nodes = b.nodes;
        const jqSeed = ((game.settings.seed ^ 0x6a71) >>> 0) || 1;
        const roadDir = (x: number, y: number): [number, number] | null => {
          let best: [number, number] | null = null;
          let bd = 90 * 90;
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            const d = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
            if (d < bd) { bd = d; best = [n.x - x, n.y - y]; }
          }
          return best;
        };
        const JQ_SIDEWALK = 18;
        const JQ_LANE_OFF = 37;
        const centres: { ax: number; ay: number; bx: number; by: number }[] = [];
        const side: [number, number][][] = wPaths.map((raw, pi) => {
          const p = raw as [number, number][];
          if (p.length !== 2) return p.map(([x, y]) => [x, y] as [number, number]);
          const a = p[0], bPt = p[1];
          const l = Math.hypot(bPt[0] - a[0], bPt[1] - a[1]) || 1;
          const nx = -(bPt[1] - a[1]) / l;
          const ny = (bPt[0] - a[0]) / l;
          const mx = (a[0] + bPt[0]) * 0.5, my = (a[1] + bPt[1]) * 0.5;
          let bestQ: number[][] | null = null;
          let bestIdx = -1;
          let bestMid: [number, number] | null = null;
          let bd = Infinity;
          for (let qi = 0; qi < wPaths.length; qi++) {
            const q = wPaths[qi];
            if (qi === pi || q.length !== 2) continue;
            const qmx = (q[0][0] + q[1][0]) * 0.5, qmy = (q[0][1] + q[1][1]) * 0.5;
            const off = (qmx - mx) * nx + (qmy - my) * ny;
            const along = Math.abs((qmx - mx) * ny - (qmy - my) * nx);
            if (Math.abs(Math.abs(off) - 46) < 8 && along < 30 && along < bd) {
              bd = along;
              bestQ = q;
              bestIdx = qi;
              bestMid = [qmx, qmy];
            }
          }
          // Upstream jq-street.ts:141-145: pair opposite sidewalks to reconstruct true road centerline!
          if (bestQ && bestIdx > pi) {
            const sameDir = Math.hypot(bestQ[0][0] - a[0], bestQ[0][1] - a[1]) < Math.hypot(bestQ[1][0] - a[0], bestQ[1][1] - a[1]);
            const q0 = sameDir ? bestQ[0] : bestQ[1];
            const q1 = sameDir ? bestQ[1] : bestQ[0];
            centres.push({
              ax: (a[0] + q0[0]) * 0.5,
              ay: (a[1] + q0[1]) * 0.5,
              bx: (bPt[0] + q1[0]) * 0.5,
              by: (bPt[1] + q1[1]) * 0.5,
            });
          }
          const d = bestMid ? [bestMid[0] - mx, bestMid[1] - my] : roadDir(mx, my);
          const s = d && d[0] * nx + d[1] * ny > 0 ? -JQ_SIDEWALK : JQ_SIDEWALK;
          return [[a[0] + nx * s, a[1] + ny * s], [bPt[0] + nx * s, bPt[1] + ny * s]];
        });
        // Upstream jq-street.ts:152-164: curb lanes offset LANE_OFF=37px from true road CENTERLINE (never on playable road/pads!)
        const bankYs = nodes.filter(n => n.event === 14).map(n => n.y);
        for (let ci = 0; ci < centres.length; ci++) {
          const c = centres[ci];
          const len = Math.hypot(c.bx - c.ax, c.by - c.ay);
          if (len < 240) continue;
          const horiz = Math.abs(c.by - c.ay) < 20;
          const cy = (c.ay + c.by) * 0.5;
          const avenue = horiz && bankYs.some(y => Math.abs(y - cy) < 40);
          for (let d = 0; d < 2; d++) {
            const sx = d === 0 ? c.ax : c.bx;
            const sy = d === 0 ? c.ay : c.by;
            const ex = d === 0 ? c.bx : c.ax;
            const ey = d === 0 ? c.by : c.ay;
            const dx = (ex - sx) / len;
            const dy = (ey - sy) / len;
            const ox = -dy * JQ_LANE_OFF;
            const oy = dx * JQ_LANE_OFF;
            this.jqLanes.push({ ax: sx + ox, ay: sy + oy, dx, dy, len, avenue });
          }
        }
        const jqPace: [number, number][] = [[14, 19], [11, 16], [13, 18], [10, 14], [12, 17], [14, 19], [8, 12], [28, 36]];
        const busy = (x: number, y: number) =>
          0.55 +
          1.0 * Math.exp(-(((x - 1500) * (x - 1500) + (y - 800) * (y - 800)) / (480 * 480))) +
          0.9 * Math.exp(-(((x - 1250) * (x - 1250) + (y - 1300) * (y - 1300)) / (520 * 520)));
        this.jqCrowd = new Crowd(buildTracks(side), 20, jqSeed, roadDir, 2, busy, { kinds: 7, pace: jqPace, keepRight: true });
        const aveIdxs = this.jqLanes.map((l, idx) => (l.avenue ? idx : -1)).filter(idx => idx >= 0);
        const allIdxs = this.jqLanes.map((_, idx) => idx);
        const pool = aveIdxs.length > 0 ? aveIdxs : allIdxs;
        const vehRes = [3417, 3418, 3411, 3412, 3413, 3414];
        for (let i = 0; i < Math.min(6, allIdxs.length); i++) {
          const laneIdx = i < 4 ? pool[i % pool.length] : allIdxs[(i * 7) % allIdxs.length];
          const lane = this.jqLanes[laneIdx];
          const res = lane.avenue ? vehRes[i % vehRes.length] : (i % 2 === 0 ? 3414 : 3412);
          this.jqVehicles.push({
            laneIdx,
            s: ((i * 0.23 + 0.12) % 0.85) * lane.len,
            speed: res === 3414 ? 32 : 44 + (i % 3) * 10,
            res,
          });
        }
      }
    }
    // Upstream mk-street.ts: Chang'an (110, 8 hawkers 9761..9768) & Qingming (111, 18 folk 9961..9978 + 2 Liangshan bandits 9979..9980)!
    this.mkCrowd = null;
    this.mkKinds = [];
    this.mkAreas = [];
    this.mkClock = 0;
    this.mkLastAmbMs = 0;
    if (hasMkStreet) {
      this.mkKinds = art.walkerKinds ?? [];
      this.mkAreas = art.walkerAreas ?? [];
      for (const r of this.mkKinds) bank.queueBgSprite('map', r);
      for (const area of this.mkAreas) {
        for (const r of area[4]) bank.queueBgSprite('map', r);
      }
      const mkSeed = ((game.settings.seed ^ 0x7c41) >>> 0) || 1;
      const r = kbPrng(mkSeed);
      const pace = this.mkKinds.map(() => [8 + r() * 3, 14 + r() * 5] as [number, number]);
      const hot = art.walkerHot ?? [];
      const busy = (x: number, y: number) => {
        let s = 0.7;
        for (let i = 0; i < hot.length; i++) {
          const [hx, hy, hr, hw] = hot[i];
          const d2 = (x - hx) * (x - hx) + (y - hy) * (y - hy);
          s += hw * 0.65 * Math.exp(-d2 / (hr * hr));
        }
        return s;
      };
      const mkPaths = (art.walkers ?? []).map(p => p.map(([x, y]) => [x, y] as [number, number]));
      this.mkCrowd = new Crowd(buildTracks(mkPaths, 30), 34, mkSeed, () => null, 0, busy, {
        kinds: this.mkKinds.length,
        pace,
        keepRight: true,
        spread: 11,
        idle: 1.5,
      });
    }
    // Pre-warm Casino luxury ground pads on map 105 (so 0 frame pop-in!)
    const isCasinoMap = !!(game.rules as unknown as { slots?: unknown } | undefined)?.slots || game.settings.mapId === 105;
    if (isCasinoMap) {
      for (const k of ['slot', 'sicbo', 'roulette', 'hilo']) {
        bank.pic(`maps/remake/casino/lux/pad-${k}.png`, false);
      }
    }
    if (game.settings.mapId === QINGMING_MAP) {
      bank.pic('maps/remake/qingming/liangshan-flag.png', false);
    }
    const bPad = mkTmp();
    const padImages = art.padImages;
    const nodeBase = b.nodeBase ?? 0;
    const specials = b.specials;
    for (let i = 0; i < b.nodes.length; i++) {
      const n = b.nodes[i];
      if (
        n.event === 17 ||
        n.event === 18 ||
        (isKb && (n.event === 19 || n.event === 20)) ||
        (isCasinoMap && n.event >= 21 && n.event <= 24) ||
        n.aux ||
        padImages?.[n.id - nodeBase] ||
        specials?.[n.id]
      ) {
        bPad[cellIdx(n.x, n.y)].push(i);
      }
    }
    this.spPadNodes = packBuckets(bPad);

    // Precompute step-mark line endpoints in world coordinates (0 Math.hypot per frame!)
    const bSeg = mkTmp();
    if (art.stepMarks) {
      for (let i = 0; i < b.nodes.length; i++) {
        const n = b.nodes[i];
        if (n.noDrop) continue;
        for (let j = 0; j < n.adjacent.length; j++) {
          const id = n.adjacent[j];
          if (!id || id < n.id) continue;
          const m = b.nodes[id - 1];
          if (!m || m.noDrop) continue;
          const dx = m.x - n.x;
          const dy = m.y - n.y;
          const L = Math.hypot(dx, dy);
          if (L < 1) continue;
          const mx = (n.x + m.x) * 0.5;
          const my = (n.y + m.y) * 0.5;
          const px = -dy / L;
          const py = dx / L;
          const arr = bSeg[cellIdx(mx, my)];
          arr.push(
            mx, my,
            mx - px * 20, my - py * 20, mx - px * 11, my - py * 11,
            mx + px * 20, my + py * 20, mx + px * 11, my + py * 11,
          );
        }
      }
    }
    this.spStepSegs = new Array(total);
    for (let i = 0; i < total; i++) {
      this.spStepSegs[i] = bSeg[i].length > 0 ? Float32Array.from(bSeg[i]) : null;
    }
  }

  private computeVisibleChunks() {
    const padX = 320;
    const padY = 420;
    const vx0 = this.viewX - padX;
    const vx1 = this.viewX + this.viewW + padX;
    const vy0 = this.viewY - padX;
    const vy1 = this.viewY + this.viewH + padY;
    const p00 = this.unproject(vx0, vy0);
    const p10 = this.unproject(vx1, vy0);
    const p01 = this.unproject(vx0, vy1);
    const p11 = this.unproject(vx1, vy1);
    const wxMin = Math.min(p00.x, p10.x, p01.x, p11.x);
    const wxMax = Math.max(p00.x, p10.x, p01.x, p11.x);
    const wyMin = Math.min(p00.y, p10.y, p01.y, p11.y);
    const wyMax = Math.max(p00.y, p10.y, p01.y, p11.y);
    const inv = 1 / this.spCell;
    const org = this.spOrigin;
    const maxI = this.spCols - 1;
    this.spC0 = Math.max(0, Math.min(maxI, Math.floor((wxMin - org) * inv)));
    this.spC1 = Math.max(0, Math.min(maxI, Math.floor((wxMax - org) * inv)));
    this.spR0 = Math.max(0, Math.min(maxI, Math.floor((wyMin - org) * inv)));
    this.spR1 = Math.max(0, Math.min(maxI, Math.floor((wyMax - org) * inv)));
  }

  private captureLotSnap() {
    if (!this.game) return;
    const g = this.game;
    const b = g.board;
    const lands = b.lands;
    const slo = this.snapLandOwner;
    const sll = this.snapLandLevel;
    const slc = this.snapLandChain;
    for (let i = 0; i < lands.length; i++) {
      const l = lands[i];
      const ch = l.chain ? 1 : 0;
      if (sll[i] !== l.level || slc[i] !== ch) {
        sll[i] = l.level;
        slc[i] = ch;
        if (l.level > 0) {
          const sel = selectLandRes(g, this.art, l);
          this.landResCache[i] = sel.res;
          this.landRoadDir[i] = sel.useRoadDoor ? this.roadFacing(l.id + 2000, l.x, l.y) : -1;
        } else {
          this.landResCache[i] = 0;
          this.landRoadDir[i] = -1;
        }
      }
      if (slo[i] !== l.owner) slo[i] = l.owner;
    }
    const facs = b.facilities;
    const sfo = this.snapFacOwner;
    const sfh = this.snapFacHeldBy;
    const sft = this.snapFacType;
    const sfl = this.snapFacLevel;
    for (let i = 0; i < facs.length; i++) {
      const f = facs[i];
      const hb = f.heldBy ?? 0;
      if (sfl[i] !== f.level || sft[i] !== f.type) {
        sfl[i] = f.level;
        sft[i] = f.type;
        if (f.level > 0) {
          const sel = selectFacilityRes(g, this.art, f);
          this.facResCache[i] = sel.res;
          this.facRoadDir[i] = sel.useRoadDoor ? this.roadFacing(f.id + 4000, f.x, f.y) : -1;
        } else {
          this.facResCache[i] = 0;
          this.facRoadDir[i] = -1;
        }
      }
      if (sfo[i] !== f.owner) sfo[i] = f.owner;
      if (sfh[i] !== hb) sfh[i] = hb;
    }
  }

  /** Freezes land/facility visual state at the LAST RENDERED pre-mutation snapshot until thawLots() (upstream board-view.ts:2385). */
  freezeLots() {
    this.lotsFrozen = true;
  }

  thawLots() {
    this.lotsFrozen = false;
  }

  hideActor(id: number) {
    const a = this.actors.get(id);
    if (a) a.visible = false;
  }

  showActor(id: number) {
    const a = this.actors.get(id);
    if (a) a.visible = true;
  }

  actorWorldPos(id: number): { x: number; y: number } | null {
    const a = this.actors.get(id);
    if (a && (a.x || a.y)) return this.atActor(a);
    const p = this.game?.players[id];
    const n = p?.node ? nodeById(this.game.board, p.node) : undefined;
    return n ? { x: n.x, y: n.y } : null;
  }

  lotWorldPos(ref: number): { x: number; y: number } | null {
    const b = this.game?.board;
    if (!b) return null;
    if (ref > 2000 && ref < 4000) {
      const l = b.lands[ref - 2001];
      return l ? { x: l.x, y: l.y } : null;
    }
    if (ref > 4000 && ref < 6000) {
      const f = b.facilities[ref - 4001];
      return f ? { x: f.x, y: f.y } : null;
    }
    if (ref > 6000 && ref < 8000) {
      const co = b.companies[ref - 6001];
      return co ? { x: co.x, y: co.y } : null;
    }
    return null;
  }

  private updateZoom() {
    const base = Math.min(this.viewW, this.viewH) / VIEW;
    this.zoom = base * this.userZoom;
  }

  /** Projected screen position & zoom of an actor inside the map stage (for anchoring the floating GO! button). */
  actorScreenPos(id: number): { x: number; y: number; zoom: number } | null {
    const a = this.actors.get(id);
    if (!a || !a.visible) return null;
    const w = this.atActor(a);
    const p = this.project(w.x, w.y);
    return { x: p.x, y: p.y, zoom: this.zoom };
  }

  cycleZoom() {
    const levels = [0.82, 1.0, 1.24];
    const idx = levels.findIndex(z => Math.abs(z - this.userZoom) < 0.06);
    this.userZoom = levels[(idx + 1) % levels.length];
    this.updateZoom();
    this.keepOnBoard();
    audio.ui('click');
  }

  rotateBy(delta: number) {
    this.rot = (this.rot + delta + 8) & 7;
    this.keepOnBoard();
    audio.ui('hover');
  }

  private syncBasis() {
    if (
      this.bsRot === this.rot &&
      this.bsZoom === this.zoom &&
      this.bsVx === this.viewX &&
      this.bsVy === this.viewY &&
      this.bsVw === this.viewW &&
      this.bsVh === this.viewH &&
      this.bsFy === this.fy &&
      this.bsCamX === this.cam.x &&
      this.bsCamY === this.cam.y &&
      this.bsShakeX === this.shakeX &&
      this.bsShakeY === this.shakeY
    ) {
      return;
    }
    this.bsRot = this.rot;
    this.bsZoom = this.zoom;
    this.bsVx = this.viewX;
    this.bsVy = this.viewY;
    this.bsVw = this.viewW;
    this.bsVh = this.viewH;
    this.bsFy = this.fy;
    this.bsCamX = this.cam.x;
    this.bsCamY = this.cam.y;
    this.bsShakeX = this.shakeX;
    this.bsShakeY = this.shakeY;
    const th = ((-22.5 + 45 * this.rot) * Math.PI) / 180;
    const z = this.zoom;
    const cos = Math.cos(th);
    const sin = Math.sin(th);
    this.ba = z * S * cos;
    this.bb = z * K * S * sin;
    this.bc = -z * S * sin;
    this.bd = z * K * S * cos;
    this.ox = this.viewX + this.viewW * 0.5 + this.shakeX;
    this.oy = this.viewY + this.viewH * this.fy + this.shakeY;
    this.px0 = this.ox - this.ba * this.cam.x - this.bc * this.cam.y;
    this.py0 = this.oy - this.bb * this.cam.x - this.bd * this.cam.y;
  }

  private projX(wx: number, wy: number): number {
    return this.px0 + this.ba * wx + this.bc * wy;
  }

  private projY(wx: number, wy: number): number {
    return this.py0 + this.bb * wx + this.bd * wy;
  }

  basis() {
    this.syncBasis();
    return { a: this.ba, b: this.bb, c: this.bc, d: this.bd };
  }

  project(wx: number, wy: number): { x: number; y: number } {
    this.syncBasis();
    return {
      x: this.projX(wx, wy),
      y: this.projY(wx, wy),
    };
  }

  unproject(sx: number, sy: number): { x: number; y: number } {
    this.syncBasis();
    const { ba: a, bb: b, bc: c, bd: d } = this;
    const det = a * d - b * c || 1;
    const u = sx - this.ox;
    const v = sy - this.oy;
    return {
      x: this.cam.x + (d * u - c * v) / det,
      y: this.cam.y + (-b * u + a * v) / det,
    };
  }

  clampCam(x: number, y: number): { x: number; y: number } {
    this.syncBasis();
    const { ba: a, bb: b, bc: c, bd: d } = this;
    const det = a * d - b * c || 1;
    let lx = Infinity;
    let hx = -Infinity;
    let ly = Infinity;
    let hy = -Infinity;
    for (let i = 0; i < 4; i++) {
      const u = (i & 1 ? this.viewW : 0) - this.viewW * 0.5;
      const v = (i & 2 ? this.viewH : 0) - this.viewH * this.fy;
      const ox = (d * u - c * v) / det;
      const oy = (-b * u + a * v) / det;
      lx = Math.min(lx, ox);
      hx = Math.max(hx, ox);
      ly = Math.min(ly, oy);
      hy = Math.max(hy, oy);
    }
    const ws = this.art?.ground.worldSize ?? 2304;
    const loX = -lx;
    const hiX = ws - hx;
    const loY = -ly;
    const hiY = ws - hy;
    return {
      x: loX > hiX ? ws * 0.5 : Math.max(loX, Math.min(hiX, x)),
      y: loY > hiY ? ws * 0.5 : Math.max(loY, Math.min(hiY, y)),
    };
  }

  keepOnBoard() {
    const c = this.clampCam(this.cam.x, this.cam.y);
    this.cam.x = c.x;
    this.cam.y = c.y;
  }

  private actor(id: number): ActorState {
    let a = this.actors.get(id);
    if (!a) {
      a = { x: 0, y: 0, px: 0, py: 0, dir: 0, phase: 0, anim: 0, zzz: 0, visible: false, poseOverride: null };
      this.actors.set(id, a);
    }
    return a;
  }

  private npcs(): [number, { node: number; dir: number; where: number }][] {
    const list =
      (this.game as unknown as { places?: { npcs?: { node: number; dir: number; where: number }[] } }).places?.npcs ??
      [];
    const base = this.game.npcBase;
    return list.map((n, i) => [base + i, n] as [number, typeof n]).filter(([id]) => id < base + 4);
  }

  syncActors() {
    if (!this.game) return;
    for (const p of this.game.players) {
      const a = this.actor(p.id);
      if (a.phase !== 0 || this.movers.has(p.id) || (a.segs && a.segs.length > 0) || a.idleAt !== undefined) continue;
      const n = p.placed && p.node ? nodeById(this.game.board, p.node) : undefined;
      a.visible = !!n && p.placed && (!this.game.offRoad(p) || p.bankrupt);
      if (n) {
        a.x = a.px = n.x;
        a.y = a.py = n.y;
      }
      a.dir = p.dir;
    }
    for (const [id, npc] of this.npcs()) {
      const a = this.actor(id);
      if (a.phase !== 0 || this.movers.has(id) || (a.segs && a.segs.length > 0) || a.idleAt !== undefined) continue;
      const n = npc.where === 0 && npc.node > 0 ? nodeById(this.game.board, npc.node) : undefined;
      a.visible = !!n;
      if (n) {
        a.x = a.px = n.x;
        a.y = a.py = n.y;
        a.dir = npc.dir;
      }
    }
  }

  /** Ends an actor's queued Realtime glide segments at their final destination (upstream board-view.ts:1226). */
  private endGlides(a: ActorState) {
    const q = a.segs;
    if (!q || q.length === 0) return;
    const last = q[q.length - 1];
    a.x = a.px = last.tx;
    a.y = a.py = last.ty;
    a.segs = [];
    a.idleAt = undefined;
    for (const s of q) s.done();
  }

  /**
   * Realtime Mode (即時制) smooth time-indexed segment walk (exact upstream board-view.ts:1182-1197):
   * Queues segments slightly behind the rules clock (RT_VIEW_DELAY=140ms) so the next square is already
   * queued before the current square ends — zero stop-and-go pauses and zero teleport snaps!
   */
  walkTimed(id: number, toNode: number, dir: number, ms: number, startAt: number, clockNowMs: number): Promise<void> {
    const n = nodeById(this.game.board, toNode);
    if (!n) return Promise.resolve();
    this.dismissDiceOnWalk(id);
    const a = this.actor(id);
    const prev = this.movers.get(id);
    if (prev) {
      this.movers.delete(id);
      a.x = a.px = prev.tx;
      a.y = a.py = prev.ty;
      prev.done();
    }
    a.poseOverride = null;
    const q = a.segs ?? (a.segs = []);
    const last = q.length > 0 ? q[q.length - 1] : undefined;
    const fx = last ? last.tx : a.x;
    const fy = last ? last.ty : a.y;
    const safeMs = Math.max(40, ms);
    const t0 = Math.max(last ? last.t0 + last.ms : clockNowMs, startAt, clockNowMs - 30);
    const behind = t0 - clockNowMs;
    const dur = behind > safeMs ? Math.max(safeMs * 0.35, safeMs - (behind - safeMs) * 0.5) : safeMs;
    a.visible = true;
    a.idleAt = undefined;
    if (a.phase !== 1 && clockNowMs >= t0) {
      a.phase = 1;
      a.anim = 0;
      a.animAcc = 0;
    }
    return new Promise<void>(done => {
      q.push({ fx, fy, tx: n.x, ty: n.y, t0, ms: dur, dir, done });
    });
  }

  /** Advances every Realtime-gliding actor smoothly every 60 FPS frame (exact upstream board-view.ts:1200-1223). */
  private glideFrame(clockNowMs: number, dtMs: number) {
    for (const [id, a] of this.actors) {
      const q = a.segs;
      if (!q) continue;
      if (q.length === 0) {
        if (a.idleAt !== undefined && clockNowMs - a.idleAt > 150) {
          if (a.phase === 1) {
            a.phase = 0;
            a.anim = 0;
          }
          a.idleAt = undefined;
        }
        continue;
      }
      while (q.length > 0 && clockNowMs >= q[0].t0 + q[0].ms) {
        const s = q.shift()!;
        a.x = a.px = s.tx;
        a.y = a.py = s.ty;
        a.dir = s.dir;
        s.done();
      }
      const s = q[0];
      if (!s) {
        if (a.idleAt === undefined) a.idleAt = clockNowMs;
        continue;
      }
      a.idleAt = undefined;
      const elapsed = clockNowMs - s.t0;
      const k = Math.max(0, Math.min(1, elapsed / Math.max(1, s.ms)));
      a.x = a.px = s.fx + (s.tx - s.fx) * k;
      a.y = a.py = s.fy + (s.ty - s.fy) * k;
      a.dir = s.dir;
      if (elapsed >= 0) {
        if (a.phase !== 1) {
          a.phase = 1;
          a.anim = 0;
          a.animAcc = 0;
        }
        const fpd = this.fpd(id);
        if (fpd > 1) {
          a.animAcc = (a.animAcc ?? 0) + dtMs;
          const frameMs = Math.max(32, Math.min(58, s.ms / Math.max(3, fpd)));
          if (a.animAcc >= frameMs) {
            a.animAcc %= frameMs;
            a.anim = (a.anim + 1) % fpd;
          }
        }
        if (id < this.game.npcBase && this.game.players[id]?.sleepwalk > 0) {
          a.zzz = Math.floor(clockNowMs / 90) % 6;
        }
      }
    }
  }

  placeActor(id: number, nodeId: number) {
    const a = this.actor(id);
    const m = this.movers.get(id);
    if (m) {
      this.movers.delete(id);
      m.done();
    }
    this.endGlides(a);
    const n = nodeId ? nodeById(this.game.board, nodeId) : undefined;
    if (!n) {
      a.visible = false;
      return;
    }
    a.x = a.px = n.x;
    a.y = a.py = n.y;
    a.phase = 0;
    a.anim = 0;
    a.visible = true;
    a.poseOverride = null;
  }

  setPose(id: number, slot: number | null) {
    this.actor(id).poseOverride = slot;
  }

  followActor(id: number, snap = false) {
    const alreadyFollowing = this.follow === id;
    this.current = id;
    this.follow = id;
    const a = this.actors.get(id);
    let tx: number;
    let ty: number;
    if (a && a.visible) {
      tx = a.x;
      ty = a.y;
    } else {
      // Fallback to player's board node (e.g. hospital/prison/hotel or pre-release turn start)
      // so turn switches NEVER stay stuck on the previous player's viewport!
      const pl = this.game?.players[id];
      const n = pl && pl.placed && !pl.bankrupt && !pl.vanish && pl.node ? nodeById(this.game.board, pl.node) : undefined;
      if (!n) return;
      tx = n.x;
      ty = n.y;
    }
    if (snap) {
      if (this.glide?.done) this.glide.done();
      this.glide = null;
      this.cam.x = tx;
      this.cam.y = ty;
      this.keepOnBoard();
    } else {
      // If already smoothly following this actor continuously (e.g. Realtime walking), do NOT restart an ease-in-out glide!
      if (alreadyFollowing && !this.glide) {
        const sp0 = this.project(tx, ty);
        const cx0 = this.viewX + this.viewW * 0.5;
        const cy0 = this.viewY + this.viewH * this.fy;
        if (Math.hypot(sp0.x - cx0, sp0.y - cy0) < 180) return;
      }
      const clamped = this.clampCam(tx, ty);
      // Do NOT restart an already-in-flight glide to the exact same player (e.g. turn event + turn ask)!
      if (this.glide && Math.hypot(this.glide.tx - clamped.x, this.glide.ty - clamped.y) < 6) {
        return;
      }
      // Cancel any stale panTo glide targeting a different spot so it cannot pull camera away!
      if (this.glide) {
        if (this.glide.done) this.glide.done();
        this.glide = null;
      }
      const sp = this.project(tx, ty);
      // Respect '少動' camera mode: skip panning if actor is already comfortably inside the viewport
      if (
        this.cameraMinimal &&
        sp.x >= this.viewX + this.viewW * 0.18 &&
        sp.x <= this.viewX + this.viewW * 0.82 &&
        sp.y >= this.viewY + this.viewH * 0.18 &&
        sp.y <= this.viewY + this.viewH * 0.82
      ) {
        return;
      }
      const cx = this.viewX + this.viewW * 0.5;
      const cy = this.viewY + this.viewH * this.fy;
      const dist = Math.hypot(sp.x - cx, sp.y - cy);
      if (dist > 48) {
        this.warmCameraTarget(clamped.x, clamped.y);
        this.glide = {
          x0: this.cam.x,
          y0: this.cam.y,
          tx: clamped.x,
          ty: clamped.y,
          elapsed: 0,
          ms: Math.min(480, 220 + dist * 0.28),
          easeOutOnly: false,
        };
      }
    }
  }

  /** Smoothly returns the camera to the active turn player after an off-site panTo FX (upstream BoardView.refollow). */
  refollow() {
    if (this.current >= 0) {
      this.followActor(this.current, false);
    }
  }

  panTo(wx: number, wy: number, durMs = 340): Promise<void> {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return Promise.resolve();
    this.follow = null;
    const clamped = this.clampCam(wx, wy);
    const sp = this.project(clamped.x, clamped.y);
    const cx = this.viewX + this.viewW * 0.5;
    const cy = this.viewY + this.viewH * this.fy;
    const dist = Math.hypot(sp.x - cx, sp.y - cy);
    if (dist < 18 || durMs <= 16) {
      this.cam.x = clamped.x;
      this.cam.y = clamped.y;
      this.keepOnBoard();
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      this.warmCameraTarget(clamped.x, clamped.y);
      if (this.glide?.done) this.glide.done();
      this.glide = {
        x0: this.cam.x,
        y0: this.cam.y,
        tx: clamped.x,
        ty: clamped.y,
        elapsed: 0,
        ms: Math.max(80, durMs * this.paceFactor()),
        easeOutOnly: false,
        done: resolve,
      };
    });
  }

  paceFactor(): number {
    return Math.max(0.25, Math.min(1.1, this.tickMs / 55));
  }

  /** Decouples/fades any dice belonging to `id` once `id` begins moving so dice NEVER chase a walking actor! */
  private dismissDiceOnWalk(id: number) {
    const d = this.diceAnim;
    if (!d || d.actorId !== id) return;
    if (d.stage === 'throw') {
      this.diceAnim = null;
      d.done();
    } else if (d.fadeStartMs === undefined) {
      d.fadeStartMs = host.now();
    }
  }

  moveActorToNode(id: number, toNode: number, dir: number, speedPxPerTick = 12): Promise<void> {
    const n = nodeById(this.game.board, toNode);
    if (!n) return Promise.resolve();
    this.dismissDiceOnWalk(id);
    const a = this.actor(id);
    this.endGlides(a);
    const prev = this.movers.get(id);
    if (prev) {
      this.movers.delete(id);
      a.x = a.px = prev.tx;
      a.y = a.py = prev.ty;
      prev.done();
    }
    a.dir = dir;
    a.visible = true;
    a.poseOverride = null;
    if (a.phase !== 1) {
      a.phase = 1;
      a.anim = 0;
      a.animAcc = 0;
      a.carryDist = 0;
    }
    const dx0 = n.x - a.x;
    const dy0 = n.y - a.y;
    const dist = Math.hypot(dx0, dy0);
    if (dist < 1) {
      a.x = a.px = n.x;
      a.y = a.py = n.y;
      return Promise.resolve();
    }
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, speedPxPerTick)));
    const evenSpeed = dist / steps;
    const pxPerSec = (evenSpeed / Math.max(12, this.tickMs)) * 1000;
    // Consume tiny sub-frame carry-over from previous square so consecutive tile walks NEVER pause for even 1ms!
    const carry = a.carryDist ?? 0;
    a.carryDist = 0;
    if (carry > 0.05 && carry < dist - 0.5) {
      const k = carry / dist;
      a.x = a.px = a.x + dx0 * k;
      a.y = a.py = a.y + dy0 * k;
    }
    return new Promise<void>(resolve => {
      this.movers.set(id, { tx: n.x, ty: n.y, speed: evenSpeed, pxPerSec, done: resolve });
    });
  }

  stopActor(id: number) {
    const a = this.actor(id);
    const pending = this.movers.get(id);
    if (pending) {
      this.movers.delete(id);
      a.x = a.px = pending.tx;
      a.y = a.py = pending.ty;
      pending.done();
    }
    this.endGlides(a);
    a.phase = 0;
    a.anim = 0;
    a.animAcc = 0;
    a.carryDist = 0;
  }

  /** Smooth off-road walk between two world points (enter-hotel / leave-hotel, upstream map-fx.ts:1221). */
  walkToWorld(id: number, to: { x: number; y: number }, dir: number, speedPxPerTick = 8, from?: { x: number; y: number }): Promise<void> {
    this.dismissDiceOnWalk(id);
    const a = this.actor(id);
    this.endGlides(a);
    const prev = this.movers.get(id);
    if (prev) {
      this.movers.delete(id);
      a.x = a.px = prev.tx;
      a.y = a.py = prev.ty;
      prev.done();
    }
    if (from) {
      a.x = a.px = from.x;
      a.y = a.py = from.y;
    }
    a.dir = dir;
    a.visible = true;
    a.poseOverride = null;
    a.phase = 1;
    a.anim = 0;
    a.animAcc = 0;
    a.carryDist = 0;
    const dist = Math.hypot(to.x - a.x, to.y - a.y);
    if (dist < 1) {
      a.x = a.px = to.x;
      a.y = a.py = to.y;
      return Promise.resolve();
    }
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, speedPxPerTick)));
    const evenSpeed = dist / steps;
    const pxPerSec = (evenSpeed / Math.max(12, this.tickMs)) * 1000;
    return new Promise<void>(resolve => {
      this.movers.set(id, { tx: to.x, ty: to.y, speed: evenSpeed, pxPerSec, done: resolve });
    });
  }

  /** Plays engineering car demolish action (B+12) one frame per tick; resolves on last frame (upstream board-view.ts:1260). */
  demolishPose(id: number, dir?: number): Promise<void> {
    const a = this.actor(id);
    if (dir !== undefined) a.dir = dir;
    a.phase = 3;
    a.anim = 0;
    if (this.demolishWait) {
      const old = this.demolishWait;
      this.demolishWait = null;
      old.done();
    }
    const res = this.spriteResOf(id, a);
    if (res >= 0) bank.warmSprite('Data', res, false);
    const fpd = this.fpd(id) || 8;
    const maxMs = Math.max(320, fpd * this.tickMs * 2 + 1200);
    return new Promise<void>(resolve => {
      let settled = false;
      let tid: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (settled) return;
        settled = true;
        sessionTimer.cancel(tid);
        tid = null;
        if (this.demolishWait?.id === id) this.demolishWait = null;
        resolve();
      };
      this.demolishWait = { id, done };
      tid = sessionTimer.after(maxMs, done);
    });
  }

  /** Robot doll sweeps a road object spinning away off screen (upstream board-view.ts:2920). */
  knockAway(nodeId: number, fromNodeId: number) {
    if (!this.game) return;
    const slots = this.game.objects?.slots ?? [];
    const o = slots.find(x => x.type > 0 && !x.owner && x.node === nodeId);
    const a = nodeById(this.game.board, nodeId);
    if (!o || !a) return;
    const b = fromNodeId ? nodeById(this.game.board, fromNodeId) : undefined;
    let dx = b ? (a.x - b.x) * 0.5 : 0;
    let dy = b ? (a.y - b.y) * 0.5 : 16;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) dy = 16;
    const mag = Math.max(Math.abs(dx), Math.abs(dy), 1);
    const dist = 420;
    const tx = a.x + (dx / mag) * dist;
    const ty = a.y + (dy / mag) * dist;
    this.hiddenObjects.add(nodeId);
    void this.playSpriteFx('Data', 395 + o.type, a.x, a.y, 680, false, tx, ty, {
      dir: o.dir,
      spin: true,
      fadeOut: true,
      liftPx: 46,
    }).finally(() => {
      this.hiddenObjects.delete(nodeId);
    });
  }

  playDice(actorId: number, values: number[], rtMode = false): Promise<void> {
    if (this.diceAnim) {
      const old = this.diceAnim;
      this.diceAnim = null;
      old.done();
    }
    const a = this.actor(actorId);
    const spot = this.atActor(a);
    const wx = spot.x;
    const wy = spot.y;
    const dir = a.dir;
    a.phase = 2;
    a.anim = 0;
    const throwRes = this.spriteResOf(actorId, a);
    const tumbleRes1 = 3 + Math.min(3, values.length);
    const tumbleRes2 = values.length > 3 ? 3 + Math.min(2, values.length - 3) : -1;
    if (throwRes >= 0) bank.warmSprite('Data', throwRes, false, true);
    bank.warmSprite('Panel', 3, false, true);
    bank.warmSprite('Panel', tumbleRes1, false, true);
    if (tumbleRes2 > 0) bank.warmSprite('Panel', tumbleRes2, false, true);

    const ready =
      (throwRes < 0 || bank.isSpriteReady('Data', throwRes, 4, 4)) &&
      bank.isSpriteReady('Panel', 3, 4, 4) &&
      bank.isSpriteReady('Panel', tumbleRes1, 6, 4) &&
      (tumbleRes2 < 0 || bank.isSpriteReady('Panel', tumbleRes2, 6, 4));

    const fpd = this.fpd(actorId) || 6;
    const throwDur = rtMode ? 180 : Math.max(150, Math.min(360, fpd * Math.min(50, this.tickMs)));
    const now = host.now();
    return new Promise<void>(resolve => {
      this.diceAnim = {
        actorId,
        values,
        stage: 'throw',
        wx,
        wy,
        dir,
        t0: now,
        playMs: 0,
        durMs: throwDur,
        sounded: false,
        waitReady: !ready,
        readySince: now,
        rtMode,
        done: resolve,
      };
    });
  }

  showSpeech(opts: {
    actorId?: number;
    character?: number;
    expr?: number;
    speakerName: string;
    speakerColor: number;
    text: string;
    holdMs?: number;
    blocking?: boolean;
  }): Promise<void> {
    if (this.speech?.done) {
      const prev = this.speech;
      this.speech = null;
      prev.done?.();
    }
    const now = performance.now();
    const rawHold = opts.holdMs ?? Math.max(950, Math.round(1650 * this.paceFactor()));
    const hold = Number.isFinite(rawHold) ? Math.max(300, Math.min(8000, rawHold)) : 1500;
    if (!opts.blocking) {
      this.speech = {
        actorId: opts.actorId,
        character: opts.character,
        expr: opts.expr ?? 0,
        speakerName: opts.speakerName,
        speakerColor: opts.speakerColor,
        text: opts.text,
        t0: now,
        untilMs: now + hold,
      };
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      this.speech = {
        actorId: opts.actorId,
        character: opts.character,
        expr: opts.expr ?? 0,
        speakerName: opts.speakerName,
        speakerColor: opts.speakerColor,
        text: opts.text,
        t0: now,
        untilMs: now + hold,
        done: resolve,
      };
    });
  }

  addPopup(wx: number, wy: number, text: string, color: number, durMs = 1350) {
    this.popups.push({ wx, wy, text, color, t0: performance.now(), durMs });
  }

  triggerFireworks(wx: number, wy: number, durMs = 2772) {
    this.fireworks.push(new FireworkBurst(wx, wy, durMs));
  }

  flashLots(refs: number[], durMs = 700) {
    this.flashing = { refs: new Set(refs), t0: performance.now(), durMs };
  }

  playSpriteFx(
    arch: 'Data' | 'map' | 'Panel',
    res: number,
    wx: number,
    wy: number,
    durMs = 750,
    blocking = false,
    tx?: number,
    ty?: number,
    opts?: {
      scale?: number;
      offsetY?: number;
      origin?: readonly [number, number];
      offset?: readonly [number, number];
      holdMs?: number;
      skippable?: boolean;
      sorted?: boolean;
      risePx?: number;
      liftPx?: number;
      fallFromPx?: number;
      fixedFrame?: number;
      dir?: number;
      spin?: boolean;
      fadeOut?: boolean;
      caption?: string;
      shakeAmp?: number;
      at?: Record<number, () => void>;
    },
  ): Promise<void> {
    bank.warmSprite(arch, res);
    const pace = this.paceFactor();
    const scaledDur = blocking ? Math.max(180, durMs * pace) : durMs;
    const now = host.now();
    const flc = isFlcClip(arch, res);
    const firstFr = flc ? bank.firstValidFrame(arch, res) : 0;
    const skipFr = flc ? AIRDROP_SKIP_FRAME[res] : undefined;
    const item: SpriteFx = {
      arch,
      res,
      wx,
      wy,
      tx,
      ty,
      t0: now,
      durMs: scaledDur,
      holdMs: opts?.holdMs ? Math.max(200, Math.round(opts.holdMs * pace)) : undefined,
      skippable: opts?.skippable,
      sorted: opts?.sorted,
      origin: opts?.origin,
      offset: opts?.offset,
      scale: opts?.scale,
      offsetY: opts?.offsetY,
      risePx: opts?.risePx,
      liftPx: opts?.liftPx,
      fallFromPx: opts?.fallFromPx,
      fixedFrame: opts?.fixedFrame,
      dir: opts?.dir,
      spin: opts?.spin,
      fadeOut: opts?.fadeOut,
      caption: opts?.caption,
      shakeAmp: opts?.shakeAmp,
      at: opts?.at,
      atPairs: opts?.at ? Object.entries(opts.at).map(([k, fn]) => [Number(k), fn] as [number, () => void]) : undefined,
      fired: opts?.at ? new Set<number>() : undefined,
      waitReady: flc && !bank.isSpriteReady(arch, res, 8, 4),
      readySince: now,
      playMs: 0,
      stallMs: 0,
      firstFr,
      lastValidFr: firstFr,
      skipFr,
    };
    if (!blocking) {
      this.fxList.push(item);
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      item.done = resolve;
      this.fxList.push(item);
    });
  }

  /**
   * Plays an upstream Data.mkf FLC clip (Data/524..570) with exact upstream frame rate,
   * center origin ([220,220] or custom), optional bake redraw frame, sound on frame 0,
   * hold duration + caption, and top-of-world layering (upstream effects.ts + map-fx.ts).
   */
  playClipFx(
    res: number,
    wx: number,
    wy: number,
    opts: {
      origin?: readonly [number, number];
      offset?: readonly [number, number];
      scale?: number;
      delayMs?: number;
      holdMs?: number;
      skippable?: boolean;
      sorted?: boolean;
      bake?: number;
      sound?: number;
      caption?: string;
      shakeAmp?: number;
      blocking?: boolean;
      at?: Record<number, () => void>;
    } = {},
  ): Promise<void> {
    const cnt = bank.frameCount('Data', res);
    if (cnt <= 0) {
      if (opts.bake) this.thawLots();
      if (opts.at) {
        for (const fn of Object.values(opts.at)) fn();
      }
      return Promise.resolve();
    }
    const frames: Record<number, () => void> = { ...(opts.at ?? {}) };
    if (opts.sound !== undefined) {
      const prev0 = frames[0];
      const sid = opts.sound;
      frames[0] = () => {
        audio.sfx(sid);
        prev0?.();
      };
    }
    if (opts.bake && opts.bake > 0) {
      const bIdx = Math.max(0, opts.bake - 1);
      const prevB = frames[bIdx];
      frames[bIdx] = () => {
        prevB?.();
        this.thawLots();
      };
    }
    const perFrame = opts.delayMs ?? flcDelayMs(res);
    // Keep real-time FLC duration authentic to upstream (scaled smoothly by paceFactor inside playSpriteFx)
    const rawDur = Math.max(260, Math.min(4800, cnt * perFrame));
    return this.playSpriteFx('Data', res, wx, wy, rawDur, opts.blocking !== false, undefined, undefined, {
      origin: opts.origin,
      offset: opts.offset,
      scale: opts.scale,
      holdMs: opts.holdMs,
      skippable: opts.skippable ?? !!opts.caption,
      sorted: opts.sorted,
      caption: opts.caption,
      shakeAmp: opts.shakeAmp,
      at: Object.keys(frames).length ? frames : undefined,
    });
  }

  startPick(title: string, spots: PickSpot[], cancellable: boolean, onScreen = false): Promise<number> {
    if (this.picking) {
      const old = this.picking;
      this.picking = null;
      old.resolve(-1);
    }
    const validIndices = spots
      .map((s, idx) => ({ s, idx, pos: this.spotPos(s) }))
      .filter(x => {
        if (!x.pos) return false;
        if (!onScreen) return true;
        const sp = this.project(x.pos.x, x.pos.y);
        return sp.x >= this.viewX + 16 && sp.x <= this.viewX + this.viewW - 16 && sp.y >= this.viewY + 12 && sp.y <= this.viewY + this.viewH - 12;
      });

    if (validIndices.length === 0) {
      return Promise.resolve(-1);
    }

    const first = validIndices[0];
    if (!onScreen && first.pos) {
      this.follow = null;
      this.cam.x = first.pos.x;
      this.cam.y = first.pos.y;
      this.keepOnBoard();
    }

    return new Promise<number>(resolve => {
      this.picking = {
        title,
        spots,
        cancellable,
        onScreen,
        selectedIdx: first.idx,
        resolve: idx => {
          this.picking = null;
          resolve(idx);
        },
      };
    });
  }

  spotPos(s: PickSpot): { x: number; y: number } | null {
    const b = this.game.board;
    if (s.at === 'actor') {
      const a = this.actors.get(s.id);
      if (!a || !a.visible) return null;
      return this.atActor(a);
    }
    if (s.at === 'plot') {
      const rec =
        s.id > 2000 && s.id < 4000
          ? b.lands[s.id - 2001]
          : s.id > 4000 && s.id < 6000
            ? b.facilities[s.id - 4001]
            : s.id > 6000 && s.id < 8000
              ? b.companies[s.id - 6001]
              : undefined;
      return rec ? { x: rec.x, y: rec.y } : null;
    }
    const n = nodeById(b, s.id);
    return n ? { x: n.x, y: n.y } : null;
  }

  private atActor(a: ActorState): { x: number; y: number } {
    if (Math.abs(a.x - a.px) + Math.abs(a.y - a.py) > 84) return { x: a.x, y: a.y };
    return {
      x: a.px + (a.x - a.px) * this.alpha,
      y: a.py + (a.y - a.py) * this.alpha,
    };
  }

  private spriteResOf(id: number, a?: ActorState): number {
    const ac = a ?? this.actor(id);
    const base = this.game.npcBase;
    if (id === this.game.dollId) {
      return ac.phase === 1 ? 522 : 521;
    }
    if (id >= base) {
      const npcList = (this.game as unknown as { places?: { npcs?: { node: number }[] } }).places?.npcs;
      const npc = npcList?.[id - base];
      const water = npc?.node ? (nodeById(this.game.board, npc.node)?.noDrop ?? false) : false;
      return 0x16c + (id - base + 4) * 4 + (water ? 2 : ac.phase === 1 ? 1 : 0);
    }
    const p = this.game.players[id];
    if (!p) return -1;
    const B = CHAR_BASE + p.character * CHAR_STRIDE;
    if (p.bankrupt) return B + 18;
    if (ac.poseOverride !== null && ac.phase === 0) return B + ac.poseOverride;
    if (ac.phase === 3) return B + 12;
    const water = !!this.art.sea || (p.node ? (nodeById(this.game.board, p.node)?.noDrop ?? false) : false);
    let slot: number;
    if (p.sleepwalk) slot = ac.phase === 1 ? 17 : ac.phase === 2 ? 2 : 16;
    else if (water) slot = 13 + (ac.phase === 1 ? 1 : ac.phase === 2 ? 2 : 0);
    else slot = (p.traffic & 3) * 3 + (ac.phase === 1 ? 1 : ac.phase === 2 ? 2 : 0);
    return B + slot;
  }

  private fpd(id: number): number {
    const res = this.spriteResOf(id);
    if (res < 0) return 0;
    const cnt = bank.frameCount('Data', res);
    return cnt > 0 ? Math.max(1, cnt >> 3) : 0;
  }

  // -------------------------------------------------------------------------
  // Per-Frame Update (Animations, Camera, Board Input, Picker, Info Inspect)
  // -------------------------------------------------------------------------
  update(dtMs: number, nowMs: number, modalBlocksBoard: boolean, wxCovered = false, wxFreeze = false, rtClockMs?: number) {
    if (!this.game || !this.art) return;

    // 1. Continuous 60 FPS turn-based actor walking (ZERO per-tile discrete tick stalls!) + Realtime glides
    const stepDt = Math.min(dtMs, 40);
    if (this.movers.size > 0) {
      for (const [id, m] of this.movers) {
        const a = this.actors.get(id);
        if (!a || a.phase !== 1) {
          this.movers.delete(id);
          if (a) {
            a.x = a.px = m.tx;
            a.y = a.py = m.ty;
            a.carryDist = 0;
          }
          m.done();
          continue;
        }
        const dx = m.tx - a.x;
        const dy = m.ty - a.y;
        const dist = Math.hypot(dx, dy);
        const moveStep = m.pxPerSec * (stepDt * 0.001);
        if (!Number.isFinite(dist) || dist <= moveStep + 1e-4) {
          a.x = a.px = m.tx;
          a.y = a.py = m.ty;
          a.carryDist = Number.isFinite(dist) ? Math.min(m.pxPerSec * 0.02, Math.max(0, moveStep - dist)) : 0;
          this.movers.delete(id);
          m.done();
        } else {
          const inv = moveStep / dist;
          a.x = a.px = a.x + dx * inv;
          a.y = a.py = a.y + dy * inv;
        }
        const fpd = this.fpd(id);
        if (fpd > 1) {
          a.animAcc = (a.animAcc ?? 0) + stepDt;
          const frameMs = Math.max(36, Math.min(78, this.tickMs));
          if (a.animAcc >= frameMs) {
            a.animAcc %= frameMs;
            a.anim = (a.anim + 1) % fpd;
          }
        }
        if (id < this.game.npcBase && this.game.players[id]?.sleepwalk > 0) {
          a.zzzAcc = (a.zzzAcc ?? 0) + stepDt;
          if (a.zzzAcc >= 90) {
            a.zzzAcc %= 90;
            a.zzz = (a.zzz + 1) % 6;
          }
        }
      }
    }
    this.tickAcc += dtMs;
    if (this.tickAcc > 600) this.tickAcc = this.tickMs;
    while (this.tickAcc >= this.tickMs) {
      this.tickAcc -= this.tickMs;
      this.stepTick();
    }
    this.alpha = Math.min(1, this.tickAcc / Math.max(1, this.tickMs));
    if (rtClockMs !== undefined && !wxFreeze) {
      this.glideFrame(rtClockMs, Math.min(dtMs, 50));
    }

    // 2. Advance dice throw -> tumble -> faces state machine (VSync-locked 60 FPS, frozen world coords, zero follow!)
    if (this.diceAnim) {
      const d = this.diceAnim;
      if (d.fadeStartMs !== undefined) {
        if (nowMs - d.fadeStartMs >= 140) {
          this.diceAnim = null;
          d.done();
        }
      } else if (d.waitReady) {
        const a = this.actor(d.actorId);
        const throwRes = this.spriteResOf(d.actorId, a);
        const tumbleRes1 = 3 + Math.min(3, d.values.length);
        const tumbleRes2 = d.values.length > 3 ? 3 + Math.min(2, d.values.length - 3) : -1;
        const ok =
          (throwRes < 0 || bank.isSpriteReady('Data', throwRes, 4, 4)) &&
          bank.isSpriteReady('Panel', 3, 4, 4) &&
          bank.isSpriteReady('Panel', tumbleRes1, 6, 4) &&
          (tumbleRes2 < 0 || bank.isSpriteReady('Panel', tumbleRes2, 6, 4));
        if (ok || nowMs - d.readySince >= 600) {
          d.waitReady = false;
          d.t0 = nowMs;
          d.playMs = 0;
        }
      } else {
        d.playMs += Math.min(dtMs, 33.3);
        const elapsed = d.playMs;
        if (d.stage === 'throw') {
          const fpd = this.fpd(d.actorId) || 6;
          const a = this.actor(d.actorId);
          a.anim = Math.min(fpd - 1, Math.floor((elapsed / Math.max(1, d.durMs)) * fpd));
          if (elapsed >= d.durMs) {
            a.phase = 0;
            a.anim = 0;
            const tumbleCnt = bank.frameCount('Panel', 3 + Math.min(3, d.values.length)) || 36;
            // Exact 60Hz VSync cadence (16.667ms = 1 frame/VSync at normal/fast, 25ms at slow) -> zero 3:2 judder!
            const frameMs = d.rtMode ? 16.667 : this.tickMs >= 80 ? 25 : 16.667;
            d.stage = 'tumble';
            d.t0 = nowMs;
            d.playMs = 0;
            d.durMs = tumbleCnt * frameMs;
          }
        } else if (d.stage === 'tumble') {
          if (!d.sounded && elapsed >= d.durMs * 0.55) {
            d.sounded = true;
            audio.sfx(Sfx.dice);
          }
          if (elapsed >= d.durMs) {
            audio.sfx(Sfx.dice);
            d.stage = 'faces';
            d.t0 = nowMs;
            d.playMs = 0;
            d.durMs = d.rtMode ? 360 : Math.max(380, Math.round(760 * this.paceFactor()));
          }
        } else if (d.stage === 'faces') {
          if (elapsed >= d.durMs || (!d.rtMode && (input.confirm || input.tapped))) {
            if (!d.rtMode && input.tapped) input.consumeTap();
            this.diceAnim = null;
            d.done();
          }
        }
      }
    }

    // 3. Speech cloud timeout / tap-or-confirm skip
    if (this.speech) {
      const skip = !modalBlocksBoard && (input.confirm || input.cancel || input.tapped);
      if (nowMs >= this.speech.untilMs || skip) {
        if (skip && input.tapped) input.consumeTap();
        const s = this.speech;
        this.speech = null;
        s.done?.();
      }
    }

    // 4. Clean up expired popups (zero-alloc in-place compaction), flashes, sprite FX, fireworks, info tooltip & advance weather
    if (this.popups.length > 0) {
      let w = 0;
      for (let i = 0; i < this.popups.length; i++) {
        const p = this.popups[i];
        if (nowMs - p.t0 < p.durMs) this.popups[w++] = p;
      }
      this.popups.length = w;
    }
    if (this.fireworks.length > 0) {
      const z = Math.max(0.5, this.zoom);
      for (let i = this.fireworks.length - 1; i >= 0; i--) {
        const fw = this.fireworks[i];
        const q = this.project(fw.wx, fw.wy);
        const up = Math.max(96, (q.y - this.viewY) / z);
        const left = Math.max(96, (q.x - this.viewX) / z);
        const right = Math.max(96, (this.viewX + this.viewW - q.x) / z);
        fw.step(dtMs, up, left, right);
        if (fw.over) this.fireworks.splice(i, 1);
      }
    }
    if (this.flashing && nowMs - this.flashing.t0 >= this.flashing.durMs) this.flashing = null;
    if (this.infoPopup && nowMs >= this.infoPopup.untilMs) this.infoPopup = null;
    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const fx = this.fxList[i];
      const flc = isFlcClip(fx.arch, fx.res);
      if (fx.waitReady) {
        if (bank.isSpriteReady(fx.arch, fx.res, 8, 4) || nowMs - (fx.readySince ?? fx.t0) >= 1200) {
          fx.waitReady = false;
          fx.t0 = nowMs;
          fx.playMs = 0;
          fx.stallMs = 0;
        } else {
          continue;
        }
      }
      const advDt = Math.min(dtMs, 50);
      if (flc && fx.fixedFrame === undefined) {
        const cnt = bank.frameCount(fx.arch, fx.res) || 1;
        const nextK = Math.max(0, Math.min(1, (fx.playMs + advDt) / Math.max(1, fx.durMs)));
        const span = Math.max(1, cnt - fx.firstFr);
        let wantFr = Math.min(cnt - 1, fx.firstFr + Math.floor(nextK * span));
        if (fx.skipFr !== undefined && wantFr === fx.skipFr) {
          wantFr = wantFr === cnt - 1 ? Math.max(fx.firstFr, wantFr - 1) : Math.min(cnt - 1, wantFr + 1);
        }
        // Upstream effects.ts:406-408: pause clip clock if next frame's sheet is still decoding (never blank/skip!)
        if (nextK < 1 && !bank.isFrameResident(fx.arch, fx.res, wantFr) && fx.stallMs < 2400) {
          fx.stallMs += advDt;
        } else {
          fx.playMs += advDt;
        }
      } else {
        fx.playMs += advDt;
      }
      const elapsed = fx.playMs;
      const totalDur = fx.durMs + (fx.holdMs ?? 0);
      const k = Math.max(0, Math.min(1, elapsed / Math.max(1, fx.durMs)));
      if (fx.atPairs && fx.fired) {
        const cnt = bank.frameCount(fx.arch, fx.res) || 1;
        const curFr = Math.min(cnt - 1, fx.firstFr + Math.floor(k * Math.max(1, cnt - fx.firstFr)));
        const pairs = fx.atPairs;
        for (let pi = 0; pi < pairs.length; pi++) {
          const targetFr = pairs[pi][0];
          if (curFr >= targetFr && !fx.fired.has(targetFr)) {
            fx.fired.add(targetFr);
            pairs[pi][1]();
          }
        }
      }
      const skip =
        !!fx.skippable &&
        !modalBlocksBoard &&
        elapsed >= 200 &&
        (input.confirm || input.cancel || input.tapped);
      if (skip && input.tapped) input.consumeTap();
      if (elapsed >= totalDur || skip) {
        if (fx.atPairs && fx.fired) {
          const pairs = fx.atPairs;
          for (let pi = 0; pi < pairs.length; pi++) {
            const targetFr = pairs[pi][0];
            if (!fx.fired.has(targetFr)) {
              fx.fired.add(targetFr);
              pairs[pi][1]();
            }
          }
        }
        if (fx.shakeAmp) {
          this.shakeX = 0;
          this.shakeY = 0;
        }
        this.fxList.splice(i, 1);
        fx.done?.();
      } else if (fx.shakeAmp && elapsed < fx.durMs) {
        const amp = fx.shakeAmp * (1 - k * 0.65);
        this.shakeX = Math.sin(nowMs * 0.16) * amp;
        this.shakeY = Math.cos(nowMs * 0.21) * amp * 0.65;
      } else if (fx.shakeAmp) {
        this.shakeX = 0;
        this.shakeY = 0;
      }
    }
    if (this.whiteFlash && nowMs - this.whiteFlash.t0 >= this.whiteFlash.durMs) {
      this.whiteFlash = null;
    }
    this.wxCovered = wxCovered;
    if (this.weatherEnabled) {
      if (wxFreeze) {
        // Paused: keep current weather look frozen on screen (never snap away!) while silencing weather audio
        audio.setWeather(0, 0, false);
      } else {
        // Keep weather running smoothly behind floating dialogs (duck audio softly to 55% behind dialogs / 30% indoors)
        const audioScale = wxCovered ? 0.3 : modalBlocksBoard ? 0.55 : 1.0;
        this.updateWeatherFx(dtMs, nowMs, audioScale);
      }
    } else {
      audio.setWeather(0, 0, false);
    }

    // 5. Board target picker input (pick-node / pick-map)
    if (this.picking && !modalBlocksBoard) {
      this.updatePicker();
    } else if (!modalBlocksBoard && this.canPan) {
      this.updateFreeBoardInput(dtMs, nowMs);
    }

    // 6. Camera glide & smooth actor tracking (C2 quintic smootherstep + post-modal settle clock clamp!)
    const camDt = this.settleFrames > 0 ? Math.min(dtMs, 16.67) : Math.min(dtMs, 33.3);
    if (this.settleFrames > 0) this.settleFrames--;
    this.fy += (this.focusY - this.fy) * (1 - Math.pow(0.88, camDt / 16.7));
    if (this.glide) {
      const g = this.glide;
      // Clamp very first frame of a new glide to 16.67ms so a turn-setup tick never causes a Frame-1 jump!
      const stepDt = g.elapsed === 0 ? Math.min(camDt, 16.67) : camDt;
      g.elapsed += stepDt;
      const u = Math.min(1, g.elapsed / Math.max(1, g.ms));
      const e = g.easeOutOnly
        ? 1 - Math.pow(1 - u, 3)
        : u * u * u * (u * (u * 6 - 15) + 10);
      this.cam.x = g.x0 + (g.tx - g.x0) * e;
      this.cam.y = g.y0 + (g.ty - g.y0) * e;
      if (u >= 1) {
        this.glide = null;
        g.done?.();
      }
    } else if (this.follow !== null) {
      const a = this.actors.get(this.follow);
      if (a && a.visible) {
        const q = this.atActor(a);
        const k = 1 - Math.pow(0.78, camDt / 16.7);
        this.cam.x += (q.x - this.cam.x) * k;
        this.cam.y += (q.y - this.cam.y) * k;
      }
    }
    this.keepOnBoard();
  }

  private stepTick() {
    for (const [id, a] of this.actors) {
      if (a.phase === 3) {
        const fpd = this.fpd(id) || 8;
        if (a.anim + 1 < fpd) {
          a.anim++;
        } else if (this.demolishWait?.id === id) {
          const dw = this.demolishWait;
          this.demolishWait = null;
          dw.done();
        }
      }
    }
  }

  private updatePicker() {
    const pk = this.picking!;
    // L / R rotate board when not locked to onScreen
    if (!pk.onScreen) {
      if (input.btnPressed(BTN.L)) this.rotateBy(-1);
      if (input.btnPressed(BTN.R)) this.rotateBy(1);
      if (Math.abs(input.rx) > 0.18 || Math.abs(input.ry) > 0.18) {
        this.follow = null;
        const w0 = this.unproject(SCREEN_W * 0.5, SCREEN_H * this.fy);
        const w1 = this.unproject(SCREEN_W * 0.5 + input.rx * 10, SCREEN_H * this.fy + input.ry * 10);
        this.cam.x += w1.x - w0.x;
        this.cam.y += w1.y - w0.y;
      }
      if (input.touchDown && (input.touchDx !== 0 || input.touchDy !== 0)) {
        this.follow = null;
        const w0 = this.unproject(0, 0);
        const w1 = this.unproject(input.touchDx, input.touchDy);
        this.cam.x -= w1.x - w0.x;
        this.cam.y -= w1.y - w0.y;
      }
    }

    const allowed: number[] = [];
    for (let i = 0; i < pk.spots.length; i++) {
      const pos = this.spotPos(pk.spots[i]);
      if (!pos) continue;
      if (pk.onScreen) {
        const sp = this.project(pos.x, pos.y);
        if (sp.x < this.viewX + 14 || sp.x > this.viewX + this.viewW - 14 || sp.y < this.viewY + 10 || sp.y > this.viewY + this.viewH - 10) continue;
      }
      allowed.push(i);
    }
    if (!allowed.length) {
      pk.resolve(-1);
      return;
    }
    if (!allowed.includes(pk.selectedIdx)) pk.selectedIdx = allowed[0];

    // D-pad / Left-stick cycles targets spatially or sequentially
    if (input.left || input.up) {
      const curPos = allowed.indexOf(pk.selectedIdx);
      pk.selectedIdx = allowed[(curPos - 1 + allowed.length) % allowed.length];
      audio.ui('hover');
      if (!pk.onScreen) {
        const p = this.spotPos(pk.spots[pk.selectedIdx]);
        if (p) void this.panTo(p.x, p.y, 220);
      }
    } else if (input.right || input.down) {
      const curPos = allowed.indexOf(pk.selectedIdx);
      pk.selectedIdx = allowed[(curPos + 1) % allowed.length];
      audio.ui('hover');
      if (!pk.onScreen) {
        const p = this.spotPos(pk.spots[pk.selectedIdx]);
        if (p) void this.panTo(p.x, p.y, 220);
      }
    }

    if (input.confirm) {
      audio.ui('yes');
      pk.resolve(pk.selectedIdx);
      return;
    }
    if (pk.cancellable && input.cancel) {
      audio.ui('no');
      pk.resolve(-1);
      return;
    }

    // Touch tap on cancel button inside golden .pick-hint pill or directly on any allowed target spot
    const cr = this.pickCancelRect;
    if (pk.cancellable && cr && input.hitTap(cr.x, cr.y, cr.w, cr.h)) {
      input.consumeTap();
      audio.ui('no');
      pk.resolve(-1);
      return;
    }
    if (input.tapped) {
      let bestIdx = -1;
      let bestDist = 44;
      for (const idx of allowed) {
        const pos = this.spotPos(pk.spots[idx]);
        if (!pos) continue;
        const sp = this.project(pos.x, pos.y);
        const sy = pk.spots[idx].at === 'actor' ? sp.y - 24 * this.zoom : sp.y;
        const d = Math.hypot(input.tapX - sp.x, input.tapY - sy);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      if (bestIdx >= 0) {
        input.consumeTap();
        audio.ui('yes');
        pk.resolve(bestIdx);
      }
    }
  }

  private updateFreeBoardInput(dtMs: number, nowMs: number) {
    if (input.btnPressed(BTN.L)) this.rotateBy(-1);
    if (input.btnPressed(BTN.R)) this.rotateBy(1);

    // Right analog stick smooth camera panning (0.24 deadzone prevents micro stick drift killing turn glides)
    if (Math.abs(input.rx) > 0.24 || Math.abs(input.ry) > 0.24) {
      if (this.glide?.done) this.glide.done();
      this.follow = null;
      this.glide = null;
      const speed = (dtMs / 16.7) * 11;
      const cx = this.viewX + this.viewW * 0.5;
      const cy = this.viewY + this.viewH * this.fy;
      const w0 = this.unproject(cx, cy);
      const w1 = this.unproject(cx + input.rx * speed, cy + input.ry * speed);
      this.cam.x += w1.x - w0.x;
      this.cam.y += w1.y - w0.y;
    }

    // Front touch drag panning inside map stage (require >= 10px genuine drag so tap jitter never aborts turn glides!)
    if (input.isDragging && (input.touchDx !== 0 || input.touchDy !== 0)) {
      if (
        input.touchX >= this.viewX &&
        input.touchX < this.viewX + this.viewW &&
        input.touchY >= this.viewY &&
        input.touchY < this.viewY + this.viewH
      ) {
        if (this.glide?.done) this.glide.done();
        this.follow = null;
        this.glide = null;
        const w0 = this.unproject(0, 0);
        const w1 = this.unproject(input.touchDx, input.touchDy);
        this.cam.x -= w1.x - w0.x;
        this.cam.y -= w1.y - w0.y;
      }
    }

    // Minimap tap inside side column -> Android .mm-rot rotate buttons OR jump camera (works in both 小地圖 & 全部 layouts!)
    if (this.showMinimap || this.minimapVisible) {
      const mm = this.lastMinimapRect ?? this.minimapRect();
      if (input.hitTap(mm.x + 2, mm.y + 2, 26, 26)) {
        input.consumeTap();
        this.rotateBy(-1);
        return;
      }
      if (input.hitTap(mm.x + 30, mm.y + 2, 26, 26)) {
        input.consumeTap();
        this.rotateBy(1);
        return;
      }
      if (input.hitTap(mm.x, mm.y, mm.w, mm.h)) {
        const ws = this.art.ground.worldSize;
        const wx = ((input.tapX - mm.x) / mm.w) * ws;
        const wy = ((input.tapY - mm.y) / mm.h) * ws;
        input.consumeTap();
        audio.ui('click');
        void this.panTo(wx, wy, 260);
        return;
      }
    }

    // Tap inside map stage -> exact Android 1.4.2 Map InfoBubble (board-view.ts:967-973 & map-info.ts)!
    if (
      input.tapped &&
      input.tapX >= this.viewX &&
      input.tapX < this.viewX + this.viewW &&
      input.tapY >= this.viewY &&
      input.tapY < this.viewY + this.viewH
    ) {
      const wp = this.unproject(input.tapX, input.tapY);
      const info = this.describeAt(wp.x, wp.y);
      if (info) {
        input.consumeTap();
        audio.ui('click');
        const many = Math.max(0, info.lines.length - 4);
        this.infoPopup = {
          wx: wp.x,
          wy: wp.y,
          lines: info.lines,
          t0: nowMs,
          untilMs: nowMs + (many > 0 ? 6000 : 3000),
        };
      } else if (this.infoPopup) {
        this.infoPopup = null;
      }
    }
  }

  minimapRect() {
    // Fits directly into the bottom-right 227x227 side slot (when Calendar is toggled to Minimap)
    return { x: 736, y: 320, w: 221, h: 221 };
  }

  /**
   * 100% 1:1 Android 1.4.2 tile inspector (upstream/game/src/ui/map-info.ts describe()):
   * covers players/ships (with playerNote), road objects (with godNote), Shengshi sea squareNote,
   * lands, facilities (with CQ_FAC_NAMES / facilityNames / labTool / village notes), companies,
   * landscapes & pieceName (palaces, towers, walls, gates), specials, Jiqing work points, and event squares!
   */
  describeAt(wx: number, wy: number): { x: number; y: number; lines: string[] } | null {
    const g = this.game;
    const seaRules = this.art.sea ? (g.rules as unknown as { sea?: Game['rules'] } | undefined)?.sea : undefined;
    const seenGame: Game =
      this.art.sea || this.art.board !== g.board
        ? (Object.create(g, {
            board: { value: this.art.board },
            ...(seaRules ? { rules: { value: seaRules } } : {}),
          }) as Game)
        : g;
    let d = describeUpstream(seenGame, { x: wx, y: wy }, id => {
      const ac = this.actors.get(id);
      return ac?.visible ? this.atActor(ac) : undefined;
    });
    if (!d && (g.rules as unknown as { slots?: unknown } | undefined)?.slots) {
      const CASINO_SQ: Record<number, string[]> = {
        21: ['拉霸機', '停留可轉五軸拉霸或設定自動轉'],
        22: ['骰寶', '停留可押大小或豹子'],
        23: ['輪盤', '停留可押紅黑、單雙或號碼'],
        24: ['比大小', '停留猜牌大小，連勝翻倍'],
      };
      let bestN: { x: number; y: number; event: number } | undefined;
      let bestD = 26;
      for (const n of seenGame.board.nodes) {
        if (!CASINO_SQ[n.event]) continue;
        const dist = Math.hypot(n.x - wx, n.y - wy);
        if (dist < bestD) { bestD = dist; bestN = n; }
      }
      if (bestN) d = { pos: bestN, lines: CASINO_SQ[bestN.event] };
    }
    if (!d) return null;
    // Upstream board-view.ts:970: hide tile info under unexplored Shengshi sea fog!
    if (this.art.sea) {
      const ws = this.art.ground.worldSize || 2304;
      const pad = 220, lo = -pad, span = ws + pad * 2, N = this.seaFogN, cell = span / N;
      const col = Math.floor((d.pos.x - lo) / cell), row = Math.floor((d.pos.y - lo) / cell);
      if (col >= 0 && col < N && row >= 0 && row < N && this.seaFogOpen[row * N + col] < 0.25) {
        return null;
      }
    }
    return { x: d.pos.x, y: d.pos.y, lines: d.lines };
  }

  // -------------------------------------------------------------------------
  // Plot Road Angle & Fork Arrow Helpers
  // -------------------------------------------------------------------------
  private plotAngle(ref: number, x: number, y: number): number {
    let a = this.plateAngles.get(ref);
    if (a !== undefined) return a;
    const b = this.game.board;
    const own = b.nodes.filter(n => n.ref === ref);
    let tx = 0;
    let ty = 0;
    if (own.length) {
      for (const n of own) {
        tx += n.x;
        ty += n.y;
      }
      tx /= own.length;
      ty /= own.length;
    } else {
      let best = Infinity;
      for (const n of b.nodes) {
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < best) {
          best = d;
          tx = n.x;
          ty = n.y;
        }
      }
    }
    a = Math.atan2(y - ty, x - tx);
    this.plateAngles.set(ref, a);
    return a;
  }

  private roadFacing(ref: number, x: number, y: number): number {
    const toRoad = (this.plotAngle(ref, x, y) * 180) / Math.PI + 180;
    return (((Math.round((toRoad - 90) / 45) % 8) + 8) % 8);
  }

  private getJiqingBranchId(): number {
    if (this.jiqingBranchId !== null) return this.jiqingBranchId;
    const banks = this.game.board.nodes.filter(x => x.event === 14);
    this.jiqingBranchId = banks.length > 1 ? banks.reduce((a, b) => (b.x + b.y > a.x + a.y ? b : a)).id : -1;
    return this.jiqingBranchId;
  }

  private forkSpotOf(n: BoardNode): { x: number; y: number } {
    const hit = this.forkSpots.get(n.id);
    if (hit) return hit;
    const b = this.game.board;
    const ws = this.art.ground.worldSize;
    const nodes = b.nodes;
    const lands = b.lands;
    const facs = b.facilities;
    let bestX = n.x + 56;
    let bestY = n.y;
    let bestScore = Infinity;
    for (let r = 56; r <= 128; r += 12) {
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        const x = n.x + Math.cos(ang) * r;
        const y = n.y + Math.sin(ang) * r;
        if (x < 40 || y < 40 || x > ws - 40 || y > ws - 40) continue;
        let pen = r * 0.02;
        for (let i = 0; i < nodes.length; i++) {
          const dx = nodes[i].x - x;
          const dy = nodes[i].y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 1600) pen += (40 - Math.sqrt(d2)) * 3;
        }
        for (let i = 0; i < lands.length; i++) {
          const dx = lands[i].x - x;
          const dy = lands[i].y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 2116) pen += (46 - Math.sqrt(d2)) * 4;
        }
        for (let i = 0; i < facs.length; i++) {
          const dx = facs[i].x - x;
          const dy = facs[i].y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 6084) pen += (78 - Math.sqrt(d2)) * 4;
        }
        if (pen < bestScore) {
          bestScore = pen;
          bestX = x;
          bestY = y;
        }
      }
    }
    const out = { x: Math.round(bestX), y: Math.round(bestY) };
    this.forkSpots.set(n.id, out);
    return out;
  }

  private pushSortSprite(
    sy: number,
    layer: number,
    arch: 'Data' | 'map' | 'Panel',
    res: number,
    fr: number,
    x: number,
    y: number,
    sc: number,
    col = 0xffffffff,
    flip = false,
    rot = 0,
  ) {
    const idx = this.sortCount++;
    let it = this.sortPool[idx];
    if (!it) {
      it = { key: 0, kind: 0, arch: 'map', res: 0, fr: 0, x: 0, y: 0, sc: 1, col: 0xffffffff, r: 0, flip: false, rot: 0 };
      this.sortPool[idx] = it;
    }
    it.key = sy * 16 + layer;
    it.kind = 0;
    it.arch = arch;
    it.res = res;
    it.fr = fr;
    it.x = x;
    it.y = y;
    it.sc = sc;
    it.col = col;
    it.flip = flip;
    it.rot = rot;
  }

  private pushSortMark(sy: number, x: number, y: number, r: number) {
    const idx = this.sortCount++;
    let it = this.sortPool[idx];
    if (!it) {
      it = { key: 0, kind: 1, arch: 'map', res: 0, fr: 0, x: 0, y: 0, sc: 1, col: 0xffffffff, r: 0, flip: false, rot: 0 };
      this.sortPool[idx] = it;
    }
    it.key = sy * 16 + Layer.mark;
    it.kind = 1;
    it.x = x;
    it.y = y;
    it.r = r;
    it.flip = false;
    it.rot = 0;
  }

  private pushSortPoly4(
    sy: number,
    layer: number,
    x0: number, y0: number,
    x1: number, y1: number,
    x2: number, y2: number,
    x3: number, y3: number,
    col: number,
  ) {
    const idx = this.sortCount++;
    let it = this.sortPool[idx];
    if (!it) {
      it = { key: 0, kind: 2, arch: 'map', res: 0, fr: 0, x: 0, y: 0, sc: 1, col, r: 0, flip: false, rot: 0 };
      this.sortPool[idx] = it;
    }
    it.key = sy * 16 + layer;
    it.kind = 2;
    it.col = col;
    it.qx0 = x0; it.qy0 = y0;
    it.qx1 = x1; it.qy1 = y1;
    it.qx2 = x2; it.qy2 = y2;
    it.qx3 = x3; it.qy3 = y3;
  }

  private sortItemsInPlace(n: number) {
    const a = this.sortPool;
    // Ciura gap sequence Shellsort: O(N log N), zero recursion, zero heap allocations!
    let gap = 1;
    while (gap < n) gap = gap * 3 + 1;
    for (gap = Math.floor(gap / 3); gap >= 1; gap = Math.floor(gap / 3)) {
      for (let i = gap; i < n; i++) {
        const tmp = a[i];
        const k = tmp.key;
        let j = i;
        while (j >= gap && a[j - gap].key > k) {
          a[j] = a[j - gap];
          j -= gap;
        }
        a[j] = tmp;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Main Render Pass (Zero Stencil Clip + Zero Per-Frame Closure Allocations!)
  // -------------------------------------------------------------------------
  render(nowMs: number) {
    if (!this.game || !this.art) return;
    const g = this.game;
    const b = g.board;

    // Cache camera projection basis + visible spatial chunk bounds ONCE for the entire frame!
    // No stencil clip needed: renderHud() immediately paints opaque Top Toolbar (y<46) & Right Column (x>=733)!
    this.syncBasis();
    this.computeVisibleChunks();

    // 1. Sheared 45° Oblique Ground Tiles (skips redundant preview overdraw once visible tiles are resident)
    this.renderGround();
    const kbR = kbRules(g);
    const isKb = !!kbR;
    if (isKb && this.mapAnimEnabled) {
      bank.ensureKbNeon();
      this.renderKbOuterRoads();
    }

    // 2. Step marks & Owner Colored Ground Plates (2-pass batched fills + 1-draw-call batched borders)
    if (this.art.stepMarks) this.renderStepMarks();
    this.renderOwnerPlates(nowMs);

    // 3. Flat Ground Event Pads & Fork Directional Arrows (on Kabukicho & Jiqing, glowing enlarged fork arrows draw AFTER crowd!)
    const jqR = jqRules(g);
    const isJq = !!jqR;
    this.renderEventPads(nowMs);
    if (!this.art.sea && !isKb && !isJq) this.renderForkArrows(nowMs, 1, false);

    // 4. Collect Y-Sorted World Sprites into pre-allocated pool (ZERO closure/object allocations!)
    this.sortCount = 0;
    this.kbGlowCount = 0;
    this.kbGlowBuckMask = 0;
    this.kbPhoneCount = 0;
    this.kbStrobeCount = 0;
    this.kbSteamCount = 0;
    this.kbKaijuX = NaN;
    this.kbVideoX = NaN;
    const kbStepT = Math.floor(nowMs / 83) * 0.083;
    const kbBlackout = isKb && ((kbR.s?.mods?.blackout ?? 0) > 0);
    const vx0 = this.viewX;
    const vx1 = this.viewX + this.viewW;
    const vy0 = this.viewY;
    const vy1 = this.viewY + this.viewH;
    const z = this.zoom;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;
    const alpha = this.alpha;

    // Collect actor screen positions for Chang'an/Qingming tall-wall reveal fade
    const actorPts: { x: number; y: number }[] = [];
    if (this.art.reveal) {
      for (const [id, a] of this.actors) {
        if (!a.visible) continue;
        const jump = Math.abs(a.x - a.px) + Math.abs(a.y - a.py) > 84;
        const awx = jump ? a.x : a.px + (a.x - a.px) * alpha;
        const awy = jump ? a.y : a.py + (a.y - a.py) * alpha;
        const sx = px0 + ba * awx + bc * awy;
        const sy = py0 + bb * awx + bd * awy;
        if (sx > vx0 - 120 && sx < vx1 + 120 && sy > vy0 - 120 && sy < vy1 + 168 && (id >= g.npcBase || g.players[id])) {
          actorPts.push({ x: sx, y: sy });
        }
      }
    }

    // 4a. Effect mark discs lying under buildings
    if (this.marks.size > 0 || this.markNodes.size > 0) {
      for (const sp of this.getMarkSpots()) {
        const sx = px0 + ba * sp.x + bc * sp.y;
        const sy = py0 + bb * sp.x + bd * sp.y;
        if (sx > vx0 - 120 && sx < vx1 + 120 && sy > vy0 - 120 && sy < vy1 + 168) {
          this.pushSortMark(sy, sx, sy, sp.r);
        }
      }
    }

    // 4b. Lands (spatial chunk culled + cached res/roadFacing + flat pre-mutation freezeLots!)
    if (!this.lotsFrozen) this.captureLotSnap();
    const cols = this.spCols;
    const r0 = this.spR0;
    const r1 = this.spR1;
    const c0 = this.spC0;
    const c1 = this.spC1;
    const lands = b.lands;
    const sll = this.snapLandLevel;
    const slo = this.snapLandOwner;
    const lRes = this.landResCache;
    const lRDir = this.landRoadDir;
    const rot = this.rot;
    const vxL0 = vx0 - 180, vxL1 = vx1 + 180, vyL0 = vy0 - 180, vyL1 = vy1 + 252;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spLands[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const i = idxs[k];
          const l = lands[i];
          const lx = l.x, ly = l.y;
          const sx = px0 + ba * lx + bc * ly;
          const sy = py0 + bb * lx + bd * ly;
          if (sx <= vxL0 || sx >= vxL1 || sy <= vyL0 || sy >= vyL1) continue;
          const level = sll[i];
          const owner = slo[i];
          if (l.tmpState) {
            const col = l.tmpState & 1 ? argb(190, 40, 120, 255) : argb(190, 255, 48, 48);
            bank.drawSprite('map', 26, buildingFrame(l.facing, rot) & 1, sx, sy, z, col, true);
          }
          if (level > 0) {
            const rd = lRDir[i];
            const fr = buildingFrame(rd >= 0 ? rd : l.facing, rot);
            const resId = lRes[i];
            this.pushSortSprite(sy, Layer.building, 'map', resId, fr, sx, sy, z);
            if (isKb && isKbGlowRes(resId)) {
              const lv = kbNeonLevel(l.id + 2000, kbStepT, kbBlackout);
              if (lv > 0.04) this.pushKbGlow(resId, fr, sx, sy, z, 0.85 * lv);
              if (resId >= 1823 && resId <= 1825 && this.kbSteamCount < 24) {
                this.kbSteamX[this.kbSteamCount] = sx;
                this.kbSteamY[this.kbSteamCount++] = sy - (26 + level * 8) * z;
              }
            }
          } else if (owner > 0) {
            const ch = g.players[owner - 1]?.character ?? 0;
            this.pushSortSprite(sy, Layer.building, 'map', 25, ch, sx, sy, z);
          }
        }
      }
    }

    // 4c. Large Facilities (spatial chunk culled + cached res/roadFacing + flat freezeLots!)
    const facs = b.facilities;
    const sfl = this.snapFacLevel;
    const sfo = this.snapFacOwner;
    const sfh = this.snapFacHeldBy;
    const fRes = this.facResCache;
    const fRDir = this.facRoadDir;
    const vxF0 = vx0 - 260, vxF1 = vx1 + 260, vyF0 = vy0 - 260, vyF1 = vy1 + 364;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spFacs[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const i = idxs[k];
          const fa = facs[i];
          const fx = fa.x, fy = fa.y;
          const sx = px0 + ba * fx + bc * fy;
          const sy = py0 + bb * fx + bd * fy;
          if (sx <= vxF0 || sx >= vxF1 || sy <= vyF0 || sy >= vyF1) continue;
          const level = sfl[i];
          const owner = sfo[i];
          const heldBy = sfh[i];
          if (fa.tmpState) {
            const fr0 = buildingFrame(0, rot);
            const col = fa.tmpState & 1 ? argb(190, 40, 120, 255) : argb(190, 255, 48, 48);
            bank.drawSprite('map', 26, 2 + (fr0 & 1), sx, sy, z, col, true);
          }
          if (level > 0) {
            const rd = fRDir[i];
            const fr = buildingFrame(rd >= 0 ? rd : 0, rot);
            const resId = fRes[i];
            this.pushSortSprite(sy, Layer.building, 'map', resId, fr, sx, sy, z);
            if (isKb && isKbGlowRes(resId)) {
              const lv = kbNeonLevel(fa.id + 4000, kbStepT, kbBlackout);
              if (lv > 0.04) this.pushKbGlow(resId, fr, sx, sy, z, 0.85 * lv);
              if (fa.type === 10 && this.kbSteamCount < 24) {
                this.kbSteamX[this.kbSteamCount] = sx;
                this.kbSteamY[this.kbSteamCount++] = sy - (36 + level * 12) * z;
              }
            }
          } else if (owner > 0 || heldBy) {
            const ow = heldBy || owner;
            const ch = g.players[ow - 1]?.character ?? 0;
            this.pushSortSprite(sy, Layer.building, 'map', 25, ch, sx, sy, z);
          }
        }
      }
    }

    // 4d. Companies (spatial chunk culled)
    const cos = b.companies;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spCos[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const co = cos[idxs[k]];
          if (!co.resource) continue;
          const sx = px0 + ba * co.x + bc * co.y;
          const sy = py0 + bb * co.x + bd * co.y;
          if (sx <= vxF0 || sx >= vxF1 || sy <= vyF0 || sy >= vyF1) continue;
          this.pushSortSprite(sy, Layer.building, 'map', co.resource + 38, buildingFrame(co.facing, rot), sx, sy, z);
        }
      }
    }

    // 4e. Landscapes (spatial chunk culled + tall-wall reveal fade when actors stand behind!)
    const lScale = this.art.landscapeScale;
    const lss = b.landscapes;
    const vxS0 = vx0 - 300, vxS1 = vx1 + 300, vyS0 = vy0 - 300, vyS1 = vy1 + 420;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spLandscapes[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const li = idxs[k];
          const ls = lss[li];
          const sx = px0 + ba * ls.x + bc * ls.y;
          const sy = py0 + bb * ls.x + bd * ls.y;
          if (sx <= vxS0 || sx >= vxS1 || sy <= vyS0 || sy >= vyS1) continue;
          const sz = lScale?.[li] ?? 1;
          const resId = ls.resource + 38;
          const fr = buildingFrame(ls.facing, rot);
          let col = 0xffffffff;
          if (actorPts.length > 0 && bank.frameMetrics('map', resId, fr, this.tmpMetrics)) {
            // Exact sprite-AABB occlusion check: ONLY fade tall foreground walls/gatehouses whose
            // actual rendered top edge (y0) rises above & covers an actor behind them!
            const sc = z * sz;
            const x0 = sx - this.tmpMetrics[2] * sc;
            const y0 = sy - this.tmpMetrics[3] * sc;
            const x1 = x0 + this.tmpMetrics[0] * sc;
            for (let ai = 0; ai < actorPts.length; ai++) {
              const q = actorPts[ai];
              if (q.y < sy - 4 * z && y0 < q.y - 8 * z && x0 < q.x + 18 * z && x1 > q.x - 18 * z) {
                col = argb(150, 255, 255, 255);
                break;
              }
            }
          }
          this.pushSortSprite(sy, Layer.building, 'map', resId, fr, sx, sy, z * sz, col);
          if (isKb) {
            if (isKbGlowRes(resId)) {
              const lv = kbNeonLevel(8000 + li, kbStepT, kbBlackout);
              if (lv > 0.04) this.pushKbGlow(resId, fr, sx, sy, z * sz, 0.85 * lv);
            }
            if (resId === 1753) {
              this.kbKaijuX = sx;
              this.kbKaijuY = sy;
              this.kbKaijuFr = fr;
            } else if (resId === 1763) {
              this.kbVideoX = sx;
              this.kbVideoY = sy;
              this.kbVideoFr = fr;
            } else if (resId === 1764 && this.kbSteamCount < 24) {
              this.kbSteamX[this.kbSteamCount] = sx;
              this.kbSteamY[this.kbSteamCount++] = sy - 22 * z;
            }
          }
        }
      }
    }

    // 4f. Seasonal Decorations (spatial chunk culled + pre-cached frameCount!)
    if (this.art.decor.length > 0) {
      const m = month(g.date);
      const season = m >= 3 && m <= 5 ? 0 : m >= 6 && m <= 8 ? 1 : m >= 9 && m <= 11 ? 2 : 3;
      const decors = this.art.decor;
      const dCnts = this.decorCntCache;
      const vxD0 = vx0 - 100, vxD1 = vx1 + 100, vyD0 = vy0 - 100, vyD1 = vy1 + 140;
      for (let sr = r0; sr <= r1; sr++) {
        const rowOff = sr * cols;
        for (let sc = c0; sc <= c1; sc++) {
          const idxs = this.spDecor[rowOff + sc];
          if (!idxs) continue;
          for (let k = 0; k < idxs.length; k++) {
            const di = idxs[k];
            const d = decors[di];
            if (isKb && this.mapAnimEnabled && kbCovers(d.x, d.y)) continue;
            if (this.ah11Towers.length > 0) {
              let blocked = false;
              for (let ti = 0; ti < this.ah11Towers.length; ti++) {
                const t = this.ah11Towers[ti];
                const dx = t.x - d.x;
                const dy = t.y - d.y;
                if ((dx < 0 ? -dx : dx) <= 72 && (dy < 0 ? -dy : dy) <= 72) {
                  blocked = true;
                  break;
                }
              }
              if (blocked) continue;
            }
            const sx = px0 + ba * d.x + bc * d.y;
            const sy = py0 + bb * d.x + bd * d.y;
            if (sx <= vxD0 || sx >= vxD1 || sy <= vyD0 || sy >= vyD1) continue;
            const cnt = dCnts[di];
            const dfr = season < cnt ? season : cnt - 1;
            const dsc = z * (d.s ?? 1);
            this.pushSortSprite(sy, Layer.building, 'map', d.res, dfr, sx, sy, dsc);
            if (isKb && KB_GLOW_PROPS.has(d.res)) {
              const lv = kbNeonLevel(9000 + di, kbStepT, kbBlackout);
              if (lv > 0.04) this.pushKbGlow(d.res, dfr, sx, sy, dsc, 0.92 * lv);
            }
          }
        }
      }
    }

    // 4f-bis. APARTMENT HOTEL 11 decorative towers (Map 2 & Japan Maps 100..104)
    for (let i = 0; i < this.ah11Towers.length; i++) {
      const tw = this.ah11Towers[i];
      const sx = px0 + ba * tw.x + bc * tw.y;
      const sy = py0 + bb * tw.x + bd * tw.y;
      if (sx <= vxS0 || sx >= vxS1 || sy <= vyS0 || sy >= vyS1) continue;
      this.pushSortSprite(sy, Layer.building, 'map', tw.res, buildingFrame(tw.facing, rot), sx, sy, z);
    }

    // 4g. Kabukicho street figures (黑幫 1768 / 拉客仔 1769) + Animated Street Life (walkers, cyclists, taxis, Seibu train, plaza folk)
    if (kbR) {
      const fr = buildingFrame(0, rot);
      const ks = kbR.s;
      // Upstream kabukicho.ts:100: gang.holder === -1 when free on road (0..n-1 when attached to a player!)
      if (ks?.gang && ks.gang.node > 0 && ks.gang.holder < 0) {
        const n = nodeById(b, ks.gang.node);
        if (n) {
          const sx = px0 + ba * n.x + bc * n.y;
          const sy = py0 + bb * n.x + bd * n.y;
          if (sx > vx0 - 120 && sx < vx1 + 120 && sy > vy0 - 120 && sy < vy1 + 168) {
            this.pushSortSprite(sy, Layer.building, 'map', 1768, fr, sx, sy, z);
          }
        }
      }
      if (ks?.tout && ks.tout.node > 0 && !(ks.tout.gone > 0)) {
        const n = nodeById(b, ks.tout.node);
        if (n) {
          const sx = px0 + ba * n.x + bc * n.y;
          const sy = py0 + bb * n.x + bd * n.y;
          if (sx > vx0 - 120 && sx < vx1 + 120 && sy > vy0 - 120 && sy < vy1 + 168) {
            this.pushSortSprite(sy, Layer.building, 'map', 1769, fr, sx, sy, z);
          }
        }
      }
      if (this.mapAnimEnabled) this.collectKbAmbientSprites(nowMs, vx0, vx1, vy0, vy1, z);
    }
    if (jqR && this.mapAnimEnabled) {
      this.collectJqAmbientSprites(nowMs, vx0, vx1, vy0, vy1, z);
    }
    if (this.mkCrowd && this.walkersEnabled) {
      this.collectMkStreetSprites(nowMs, vx0, vx1, vy0, vy1, z);
    }

    // 4h. Map Objects (Gods, Bombs, Mines, Roadblocks, Dogs, Gifts, Chests)
    const slots = g.objects?.slots ?? [];
    for (let i = 0; i < slots.length; i++) {
      const o = slots[i];
      if (!o.type) continue;
      if (o.owner) {
        const pl = g.players[o.owner - 1];
        const a = pl && this.actors.get(pl.id);
        if (!pl || !a?.visible || g.offRoad(pl)) continue;
        const sd = screenDir(a.dir, rot);
        const jump = Math.abs(a.x - a.px) + Math.abs(a.y - a.py) > 84;
        const awx = jump ? a.x : a.px + (a.x - a.px) * alpha;
        const awy = jump ? a.y : a.py + (a.y - a.py) * alpha;
        const qx = px0 + ba * awx + bc * awy;
        const qy = py0 + bb * awx + bd * awy;
        const far = o.type === 18 && pl.god > 0;
        const [aox, aoy] = (far ? ATTACH_FAR : ATTACH)[sd];
        const sx = qx + aox * z;
        const sy = qy + aoy * z;
        this.pushSortSprite(sy, Layer.building, 'Data', 395 + o.type, (sd + 4) & 7, sx, sy, z);
      } else if (o.node) {
        if (this.hiddenObjects.has(o.node)) continue;
        const n = nodeById(b, o.node);
        if (!n) continue;
        const sx = px0 + ba * n.x + bc * n.y;
        const sy = py0 + bb * n.x + bd * n.y;
        if (sx > vx0 - 140 && sx < vx1 + 140 && sy > vy0 - 140 && sy < vy1 + 196) {
          this.pushSortSprite(sy, Layer.building, 'Data', 395 + o.type, screenDir(o.dir, rot), sx, sy, z);
        }
      }
    }

    // 4i. Players, NPCs (Thief/Robber/Hooligan/Spy), and Robot Doll
    const vxA0 = vx0 - 160, vxA1 = vx1 + 160, vyA0 = vy0 - 160, vyA1 = vy1 + 224;
    for (const [id, a] of this.actors) {
      if (!a.visible) continue;
      const pl = id < g.npcBase ? g.players[id] : undefined;
      if (id < g.npcBase && !pl) continue;
      const jump = Math.abs(a.x - a.px) + Math.abs(a.y - a.py) > 84;
      const awx = jump ? a.x : a.px + (a.x - a.px) * alpha;
      const awy = jump ? a.y : a.py + (a.y - a.py) * alpha;
      const sx = px0 + ba * awx + bc * awy;
      const sy = py0 + bb * awx + bd * awy;
      if (sx <= vxA0 || sx >= vxA1 || sy <= vyA0 || sy >= vyA1) continue;
      const res = this.spriteResOf(id, a);
      if (res < 0) continue;
      const cnt = bank.frameCount('Data', res);
      if (!cnt) {
        bank.warmSprite('Data', res);
        continue;
      }
      const fpd = cnt >= 16 ? cnt >> 3 : 1;
      const anim = a.anim < fpd ? a.anim : fpd - 1;
      const scale = res === 394 ? 0.6 : 1.0;
      const col = pl && pl.sleep > 0 && a.phase === 0 ? argb(255, 165, 205, 255) : 0xffffffff;
      const layer = id === this.current ? Layer.current : id < g.npcBase ? Layer.player : Layer.npc;
      this.pushSortSprite(sy, layer, 'Data', res, screenDir(a.dir, rot) * fpd + anim, sx, sy, z * scale, col);
      if (pl?.sleepwalk) {
        this.pushSortSprite(sy, Layer.zzz, 'Data', 414, a.zzz, sx, sy, z);
      }
    }

    // 4j. On-map Sprite FX (explosions, ambulance, police, gods, UFO, missiles, parachutes, robot worker, cards)
    let activeFxCaption = '';
    for (let i = 0; i < this.fxList.length; i++) {
      const fx = this.fxList[i];
      if (fx.waitReady) continue;
      const elapsed = fx.playMs;
      const k = Math.max(0, Math.min(1, elapsed / Math.max(1, fx.durMs)));
      const wx = fx.tx !== undefined ? fx.wx + (fx.tx - fx.wx) * k : fx.wx;
      const wy = fx.ty !== undefined ? fx.wy + (fx.ty - fx.wy) * k : fx.wy;
      const sx = px0 + ba * wx + bc * wy;
      const sy = py0 + bb * wx + bd * wy;
      if (fx.caption && (!fx.holdMs || elapsed >= fx.durMs * 0.72)) activeFxCaption = fx.caption;
      if (sx <= vx0 - 320 || sx >= vx1 + 320 || sy <= vy0 - 320 || sy >= vy1 + 420) continue;
      const cnt = bank.frameCount(fx.arch, fx.res);
      if (cnt <= 0) continue;

      let fr: number;
      if (fx.fixedFrame !== undefined) {
        fr = Math.max(0, Math.min(cnt - 1, fx.fixedFrame));
      } else if (fx.dir !== undefined) {
        const base = screenDir(fx.dir, this.rot);
        fr = (fx.spin ? (base + Math.floor(elapsed / 50)) & 7 : base) % cnt;
      } else if (fx.risePx) {
        fr = Math.floor(k * 24) % cnt;
      } else if (isFlcClip(fx.arch, fx.res)) {
        const endFr = fx.skipFr === cnt - 1 ? Math.max(fx.firstFr, cnt - 2) : cnt - 1;
        const span = Math.max(1, endFr - fx.firstFr + 1);
        fr = Math.min(endFr, fx.firstFr + Math.floor(k * span));
        if (fx.skipFr !== undefined && fr === fx.skipFr) {
          fr = Math.min(endFr, fr + 1);
        }
        // Hold last decoded frame if next sheet is mid-decode so FLC clips NEVER flicker blank!
        if (bank.isFrameResident(fx.arch, fx.res, fr)) fx.lastValidFr = fr;
        else fr = fx.lastValidFr;
      } else {
        fr = Math.min(cnt - 1, Math.floor(k * cnt));
      }

      const gScale = fx.scale ?? 1;
      let drawX: number;
      let drawY: number;
      if (isFlcClip(fx.arch, fx.res)) {
        // Upstream effects.ts:417-419: FLC frames are packed with top-left origin (0,0) in [cw, ch],
        // so shift by (offset - origin) and grow around bottom-center to align pixel-for-pixel with upstream!
        const sz = FLC_SIZE[fx.res];
        const cw = sz ? sz[0] : 440;
        const ch = sz ? sz[1] : 440;
        const ox = fx.origin ? fx.origin[0] : cw * 0.5;
        const oy = fx.origin ? fx.origin[1] : ch * 0.5;
        const dx = fx.offset ? fx.offset[0] : 0;
        const dy = fx.offset ? fx.offset[1] : fx.offsetY ?? 0;
        drawX = sx + (dx - ox) * z - (gScale - 1) * cw * z * 0.5;
        drawY = sy + (dy - oy) * z - (gScale - 1) * ch * z;
      } else {
        const dx = fx.offset ? fx.offset[0] : 0;
        let fallY = 0;
        if (fx.fallFromPx) {
          // Gravity drop from sky + slight touchdown bounce + soft ground shadow ellipse
          if (k < 0.86) {
            const fk = k / 0.86;
            fallY = -fx.fallFromPx * (1 - fk * fk);
          } else {
            const bk = (k - 0.86) / 0.14;
            fallY = -Math.sin(bk * Math.PI) * 14;
          }
          const shScale = Math.max(0.25, Math.min(1, k / 0.86));
          draw.fillEllipse(sx, sy + 2 * z, 18 * shScale * z, 9 * shScale * z, argb(Math.round(96 * shScale), 12, 16, 28), 10);
        }
        const dy =
          (fx.offset ? fx.offset[1] : fx.offsetY ?? 0) -
          (fx.risePx ? fx.risePx * k : 0) -
          (fx.liftPx ? fx.liftPx * 4 * k * (1 - k) : 0) +
          fallY;
        drawX = sx + dx * z;
        drawY = sy + dy * z;
      }

      const alpha = fx.fadeOut
        ? Math.round(Math.max(0, 1 - k * k) * 255)
        : fx.risePx && k > 0.72
          ? Math.round((1 - (k - 0.72) / 0.28) * 255)
          : 255;
      // Upstream effects.ts:431: FLC clips & flying effects draw at TOP over all buildings unless sorted is set!
      const sortY = fx.sorted ? sy + 4 : 1e6;
      this.pushSortSprite(sortY, Layer.fx, fx.arch, fx.res, fr, drawX, drawY, z * gScale, argb(alpha, 255, 255, 255));
    }

    const nItems = this.sortCount;
    if (nItems > 1) this.sortItemsInPlace(nItems);
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 210);
    for (let i = 0; i < nItems; i++) {
      const it = this.sortPool[i];
      if (it.kind === 0) {
        if (it.rot !== 0) {
          bank.drawSpriteRot(it.arch, it.res, it.fr, it.x, it.y, it.rot, it.sc, it.sc, it.col);
        } else {
          bank.drawSprite(it.arch, it.res, it.fr, it.x, it.y, it.sc, it.col, false, false, it.flip);
        }
      } else if (it.kind === 1) {
        const r = (it.r + 4 * pulse) * z;
        draw.fillEllipse(it.x, it.y, r, r * K, argb(76 + Math.round(38 * pulse), 255, 226, 60));
        draw.strokeEllipse(it.x, it.y, r, r * K, 2.5, argb(230, 255, 246, 150));
      } else {
        draw.fillPoly4(it.qx0!, it.qy0!, it.qx1!, it.qy1!, it.qx2!, it.qy2!, it.qx3!, it.qy3!, it.col);
      }
    }

    // 4j-bis. Kabukicho & Jiqing Overlays: Neon Bloom, Video Screen, Kaiju Eyes, Steam, Enlarged Fork Arrows & Head Badges!
    if (isKb) {
      if (this.mapAnimEnabled) this.renderKbLightAndFx(nowMs, z);
      if (!this.art.sea) this.renderForkArrows(nowMs, 1.55, true);
      this.renderKbHeadBadges(g, kbR, z);
    } else if (isJq) {
      if (!this.art.sea) this.renderForkArrows(nowMs, 1.45, true);
      this.renderJqHeadBadgesAndTicker(g, jqR, nowMs, z);
    }

    // 4j-ter. Qingming Liangshan Flag markers on occupied lands
    if (g.settings.mapId === QINGMING_MAP) {
      this.renderQingmingFlags(g, z);
    }

    // 4j-quad. P2: Shengshi Sea Chart billowing cloud fog over unexplored waters (ui/sea-fog.ts)
    if (this.art.sea) {
      this.renderSeaFog(nowMs);
    }

    // 4k. Live Upstream Weather Atmosphere & Particle Layer (after world sprites, strictly UNDER dialogs/HUD!)
    if (this.weatherEnabled && !this.wxCovered) {
      this.renderWeatherFx(nowMs);
    }

    // 5. Over-World Overlays inside Map Stage
    this.renderFacilityTags();
    this.renderBombCounts();
    if (this.marks.size > 0 || this.markNodes.size > 0) this.renderMarkPointers(nowMs);
    if (this.fireworks.length > 0) this.renderFireworks(nowMs);
    if (this.picking) this.renderPicker(nowMs);
    if (this.diceAnim) this.renderDice(nowMs);
    if (this.stepsLeft !== null && this.stepsLeft > 0) this.renderStepsLeft();
    if (this.popups.length > 0) this.renderPopups(nowMs);
    if (this.infoPopup) this.renderInfoPopup(nowMs);
    if (this.speech) this.renderSpeechBubble(nowMs);
    if (activeFxCaption) {
      const lines = activeFxCaption.split(/\n+/).filter(Boolean);
      const bw = Math.min(this.viewW - 48, 430);
      const bh = lines.length * 24 + 26;
      const bx = Math.round(this.viewX + (this.viewW - bw) * 0.5);
      const by = SCREEN_H - bh - 26;
      draw.msgBox(bx, by, bw, bh, { radius: 16, purpleRing: false, jewels: false, dashed: false });
      for (let i = 0; i < lines.length; i++) {
        draw.textCenter(lines[i], bx + bw * 0.5, by + 13 + i * 24, 15, 0xfffff4a8, 1);
      }
    }
    if (this.whiteFlash) {
      const u = Math.max(0, Math.min(1, (nowMs - this.whiteFlash.t0) / Math.max(1, this.whiteFlash.durMs)));
      const k = u < 0.28 ? u / 0.28 : 1 - (u - 0.28) / 0.72;
      const a = Math.round(Math.max(0, Math.min(1, k)) * 242);
      if (a > 4) draw.rect(this.viewX, this.viewY, this.viewW, this.viewH, argb(a, 255, 255, 255), true);
    }
  }

  private renderGround() {
    const ws = this.art.ground.worldSize;
    const grid = this.art.ground.grid;
    const mapId = this.art.mapId;
    const span = ws / grid;
    const cols1 = grid + 1;
    const pts = this.groundPts;

    // Project (grid+1)^2 shared grid vertices ONCE into flat Float32Array (zero object allocations!)
    const camX = this.cam.x;
    const camY = this.cam.y;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;
    const ox = this.ox;
    const oy = this.oy;
    for (let r = 0; r <= grid; r++) {
      const dy = r * span - camY;
      const bcDy = ox + bc * dy;
      const bdDy = oy + bd * dy;
      const rowOff = r * cols1 * 2;
      for (let c = 0; c <= grid; c++) {
        const dx = c * span - camX;
        pts[rowOff + c * 2] = bcDy + ba * dx;
        pts[rowOff + c * 2 + 1] = bdDy + bb * dx;
      }
    }

    const vxMax = this.viewX + this.viewW + 24;
    const vyMin = this.viewY - 24;
    const vyMax = this.viewY + this.viewH + 24;

    // Single-pass visibility culling + tile lookup (zero duplicate loop or double Map.get!)
    let needPreview = false;
    let nVis = 0;
    const vId = this.visTileId;
    const vEps = this.visTileEps;
    const vQ = this.visTileQ;
    for (let r = 0; r < grid; r++) {
      const o0 = r * cols1 * 2;
      const o1 = (r + 1) * cols1 * 2;
      const rOff = r * grid;
      for (let c = 0; c < grid; c++) {
        const c2 = c * 2;
        const x00 = pts[o0 + c2], y00 = pts[o0 + c2 + 1];
        const x10 = pts[o0 + c2 + 2], y10 = pts[o0 + c2 + 3];
        const x01 = pts[o1 + c2], y01 = pts[o1 + c2 + 1];
        const x11 = pts[o1 + c2 + 2], y11 = pts[o1 + c2 + 3];
        if (Math.max(x00, x10, x01, x11) < -24 || Math.min(x00, x10, x01, x11) > vxMax) continue;
        if (Math.max(y00, y10, y01, y11) < vyMin || Math.min(y00, y10, y01, y11) > vyMax) continue;
        const tile = bank.pic(this.tilePaths[rOff + c]);
        if (tile) {
          if (nVis < 64) {
            vId[nVis] = tile.id;
            vEps[nVis] = 0.4 / tile.w;
            const qo = nVis * 8;
            vQ[qo] = x00; vQ[qo + 1] = y00;
            vQ[qo + 2] = x10; vQ[qo + 3] = y10;
            vQ[qo + 4] = x01; vQ[qo + 5] = y01;
            vQ[qo + 6] = x11; vQ[qo + 7] = y11;
            nVis++;
          }
        } else {
          needPreview = true;
        }
      }
    }

    if (needPreview) {
      const prev = bank.pic(`${this.loadedGroundPrefix || `grounds/${mapId}`}/preview.jpg`);
      if (prev) {
        const iTL = 0;
        const iTR = grid * 2;
        const iBL = grid * cols1 * 2;
        const iBR = (grid * cols1 + grid) * 2;
        draw.quad4v(prev.id, pts[iTL], pts[iTL + 1], pts[iTR], pts[iTR + 1], pts[iBL], pts[iBL + 1], pts[iBR], pts[iBR + 1]);
      }
    }

    for (let i = 0; i < nVis; i++) {
      const eps = vEps[i];
      const e1 = 1 - eps;
      const qo = i * 8;
      draw.quad4v(vId[i], vQ[qo], vQ[qo + 1], vQ[qo + 2], vQ[qo + 3], vQ[qo + 4], vQ[qo + 5], vQ[qo + 6], vQ[qo + 7], eps, eps, e1, e1);
    }
  }

  private renderStepMarks() {
    const col = argb(210, 255, 246, 214);
    const vxMax = this.viewX + this.viewW + 30;
    const vyMin = this.viewY - 30;
    const lw = Math.max(1.5, 2.2 * this.zoom);
    const cols = this.spCols;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;
    for (let sr = this.spR0; sr <= this.spR1; sr++) {
      const rowOff = sr * cols;
      for (let sc = this.spC0; sc <= this.spC1; sc++) {
        const segs = this.spStepSegs[rowOff + sc];
        if (!segs) continue;
        for (let k = 0; k < segs.length; k += 10) {
          const mx = segs[k], my = segs[k + 1];
          const pmx = px0 + ba * mx + bc * my;
          const pmy = py0 + bb * mx + bd * my;
          if (pmx < -30 || pmx > vxMax || pmy < vyMin || pmy > SCREEN_H + 30) continue;
          const ax0 = segs[k + 2], ay0 = segs[k + 3];
          const ax1 = segs[k + 4], ay1 = segs[k + 5];
          const bx0 = segs[k + 6], by0 = segs[k + 7];
          const bx1 = segs[k + 8], by1 = segs[k + 9];
          draw.line(
            px0 + ba * ax0 + bc * ay0, py0 + bb * ax0 + bd * ay0,
            px0 + ba * ax1 + bc * ay1, py0 + bb * ax1 + bd * ay1,
            lw, col,
          );
          draw.line(
            px0 + ba * bx0 + bc * by0, py0 + bb * bx0 + bd * by0,
            px0 + ba * bx1 + bc * by1, py0 + bb * bx1 + bd * by1,
            lw, col,
          );
        }
      }
    }
  }

  private emitOwnerPlate(
    g: Game,
    nowMs: number,
    vxMax: number,
    vyMin: number,
    count: number,
    ref: number,
    wx: number,
    wy: number,
    owner: number,
    side: number,
  ): number {
    const p = g.players[owner - 1];
    if (!p || p.bankrupt) return count;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;
    const cx = px0 + ba * wx + bc * wy;
    const cy = py0 + bb * wx + bd * wy;
    if (cx < -90 || cx > vxMax || cy < vyMin || cy > SCREEN_H + 90) return count;

    let trig = this.plateTrig.get(ref);
    if (!trig) {
      const ang = this.plotAngle(ref, wx, wy);
      trig = [Math.cos(ang), Math.sin(ang)];
      this.plateTrig.set(ref, trig);
    }
    const h = side * 0.5;
    const hca = h * trig[0];
    const hsa = h * trig[1];
    const ux = ba * hca + bc * hsa;
    const uy = bb * hca + bd * hsa;
    const vx = ba * hsa - bc * hca;
    const vy = bb * hsa - bd * hca;
    const x0 = cx - ux + vx;
    const y0 = cy - uy + vy;
    const x1 = cx + ux + vx;
    const y1 = cy + uy + vy;
    const x2 = cx + ux - vx;
    const y2 = cy + uy - vy;
    const x3 = cx - ux - vx;
    const y3 = cy - uy - vy;

    const baseHex = CHARACTERS[p.character]?.color ?? 0xffaa22;
    let alpha = 108;
    if (this.flashing?.refs.has(ref)) {
      const k = ((nowMs - this.flashing.t0) / 140) * Math.PI;
      alpha = Math.min(220, 115 + Math.round(Math.abs(Math.sin(k)) * 105));
    }
    draw.fillPoly4(x0, y0, x1, y1, x2, y2, x3, y3, rgb(baseHex, alpha));

    if (count < 256) {
      const o = count * 8;
      const pc = this.plateCorners;
      pc[o] = x0; pc[o + 1] = y0;
      pc[o + 2] = x1; pc[o + 3] = y1;
      pc[o + 4] = x2; pc[o + 5] = y2;
      pc[o + 6] = x3; pc[o + 7] = y3;
      this.plateCols[count++] = rgb(brighten(baseHex, 1.18), 235);
    }
    return count;
  }

  private renderOwnerPlates(nowMs: number) {
    const g = this.game;
    const b = g.board;
    const vxMax = this.viewX + this.viewW + 90;
    const vyMin = this.viewY - 90;
    const cols = this.spCols;
    const r0 = this.spR0;
    const r1 = this.spR1;
    const c0 = this.spC0;
    const c1 = this.spC1;
    let count = 0;

    const lands = b.lands;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spLands[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const l = lands[idxs[k]];
          if (l.owner) count = this.emitOwnerPlate(g, nowMs, vxMax, vyMin, count, l.id + 2000, l.x, l.y, l.owner, 44);
        }
      }
    }
    const facs = b.facilities;
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spFacs[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const f = facs[idxs[k]];
          if (f.heldBy || f.owner) {
            count = this.emitOwnerPlate(g, nowMs, vxMax, vyMin, count, f.id + 4000, f.x, f.y, f.heldBy || f.owner, 86);
          } else if (b.mapId === 7 && f.id === 7) {
            // Upstream board-view.ts:75, 2111-2119 MISSING_PLOT_ART: Map 7 unowned facility #7 dark ground square under Ghibli ground
            const hs = 43;
            const c0x = this.projX(f.x - hs, f.y - hs), c0y = this.projY(f.x - hs, f.y - hs);
            const c1x = this.projX(f.x + hs, f.y - hs), c1y = this.projY(f.x + hs, f.y - hs);
            const c2x = this.projX(f.x - hs, f.y + hs), c2y = this.projY(f.x - hs, f.y + hs);
            const c3x = this.projX(f.x + hs, f.y + hs), c3y = this.projY(f.x + hs, f.y + hs);
            const darkCol = argb(140, 12, 58, 6);
            draw.fillTri(c0x, c0y, c1x, c1y, c3x, c3y, darkCol);
            draw.fillTri(c0x, c0y, c3x, c3y, c2x, c2y, darkCol);
          }
        }
      }
    }
    const cos = b.companies;
    const isPlotless = plotless(g.settings.mapId);
    for (let sr = r0; sr <= r1; sr++) {
      const rowOff = sr * cols;
      for (let sc = c0; sc <= c1; sc++) {
        const idxs = this.spCos[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const co = cos[idxs[k]];
          if (co.controller && (!isPlotless || co.resource)) {
            count = this.emitOwnerPlate(g, nowMs, vxMax, vyMin, count, co.id + 6000, co.x, co.y, co.controller, 86);
          }
        }
      }
    }

    // Pass 2: Draw ALL crisp owner-plate borders together -> merges into SAME single GXM color-batch draw call as fills!
    if (count > 0) {
      const lw = Math.max(1.6, 2.2 * this.zoom);
      const pc = this.plateCorners;
      for (let i = 0; i < count; i++) {
        const o = i * 8;
        const bc = this.plateCols[i];
        draw.line(pc[o], pc[o + 1], pc[o + 2], pc[o + 3], lw, bc);
        draw.line(pc[o + 2], pc[o + 3], pc[o + 4], pc[o + 5], lw, bc);
        draw.line(pc[o + 4], pc[o + 5], pc[o + 6], pc[o + 7], lw, bc);
        draw.line(pc[o + 6], pc[o + 7], pc[o], pc[o + 1], lw, bc);
      }
    }
  }

  private renderEventPads(nowMs: number) {
    const g = this.game;
    const b = g.board;
    const isKb = !!kbRules(g);
    const isJq = !!jqRules(g);
    const vxMax = this.viewX + this.viewW + 70;
    const vyMin = this.viewY - 70;
    const z = this.zoom;
    const padSc = this.art.padScale ?? 1;
    const padImages = this.art.padImages;
    if (padImages && this.padMetaSrc !== padImages) {
      this.padMetaSrc = padImages;
      this.padMetaMap.clear();
      for (const [kStr, p] of Object.entries(padImages)) {
        const ki = Number(kStr);
        if (!Number.isInteger(ki) || !p) continue;
        const isGate = /pad-gate\.png$/i.test(p);
        this.padMetaMap.set(ki, {
          path: p,
          isGate,
          gateOpenPath: isGate ? p.replace(/pad-gate\.png$/i, 'pad-gate-open.png') : p,
          isMini: MINI_GAME_PAD_RE.test(p),
          isGateLike: isGate || /pad-gate-open\.png$/i.test(p),
        });
      }
    }
    const isClassicCutout = g.settings.mapId < 100;
    const BIG_PAD_SCALE = isClassicCutout ? 1.0 : 0.58;
    const hasCasinoPads = !!((g.rules as unknown as { slots?: unknown } | undefined)?.slots || g.settings.mapId === 105);
    const gateShownOpen = this.art.sea ? (g.rules as unknown as { gateShownOpen?: (id: number) => boolean } | undefined)?.gateShownOpen : undefined;
    const nodeBase = b.nodeBase ?? 0;
    const specials = b.specials;
    const nodes = b.nodes;
    const cols = this.spCols;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;

    for (let sr = this.spR0; sr <= this.spR1; sr++) {
      const rowOff = sr * cols;
      for (let sc = this.spC0; sc <= this.spC1; sc++) {
        const idxs = this.spPadNodes[rowOff + sc];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const n = nodes[idxs[k]];
          const px = px0 + ba * n.x + bc * n.y;
          const py = py0 + bb * n.x + bd * n.y;
          if (px < -70 || px > vxMax || py < vyMin || py > SCREEN_H + 70) continue;

          if (n.event === 17 || n.event === 18) {
            bank.drawSprite('map', n.event === 17 ? 9017 : 9018, 0, px, py, z * BIG_PAD_SCALE);
            continue;
          }
          if (isKb && (n.event === 19 || n.event === 20)) {
            bank.drawSprite('map', n.event === 19 ? 9019 : 9020, 0, px, py, z * BIG_PAD_SCALE);
            continue;
          }
          if (isJq && n.aux) {
            let jqPad = 0;
            if (n.aux === 27 && n.id === this.getJiqingBranchId()) jqPad = 9150;
            else if (n.aux === 19 || n.aux === 21) jqPad = 9100 + n.aux + 2;
            else if (JQ_PAD_AUX.has(n.aux)) jqPad = 9100 + n.aux;
            if (jqPad) {
              const jfs = bank.frameSize('map', jqPad, 0);
              const jSc = jfs && jfs.w >= 95 ? BIG_PAD_SCALE : 1;
              if (bank.drawSprite('map', jqPad, 0, px, py, z * jSc)) continue;
            }
          }

          // Upstream board-view.ts:2291-2301: 大富翁城 (map 105) custom luxury pads (21=slot, 22=sicbo, 23=roulette, 24=hilo)
          const cpad = hasCasinoPads ? CASINO_PAD[n.event] : '';
          if (cpad) {
            const tex = bank.pic(`maps/remake/casino/lux/pad-${cpad}.png`);
            if (tex) {
              const dw = 50 * z;
              const dh = dw * (tex.h * tex.invW) * 0.74;
              draw.quad(tex.id, px - dw * 0.5, py - dh * 0.5, dw, dh);
            }
            continue;
          }

          const pm = padImages ? this.padMetaMap.get(n.id - nodeBase) : undefined;
          if (pm) {
            const ownPadPath = pm.isGate && gateShownOpen?.call(g.rules, n.id) ? pm.gateOpenPath : pm.path;
            const tex = bank.pic(ownPadPath);
            if (tex) {
              const targetWorldW = pm.isMini ? 54 : tex.w <= 200 ? tex.w * 1.05 * 0.25 : pm.isGateLike ? 78 : 96;
              const dw = targetWorldW * z * padSc;
              const dh = dw * (tex.h * tex.invW);
              if (specials?.[n.id] === 'yard') {
                const pulse = 0.5 + 0.5 * Math.sin(nowMs / 700);
                draw.fillEllipse(px, py, dw * 0.68, dh * 0.68, argb(95 + Math.round(75 * pulse), 255, 215, 90), 12, true);
              }
              draw.quad(tex.id, px - dw * 0.5, py - dh * 0.5, dw, dh);
              continue;
            }
          }

          if (n.aux) {
            const mfs = bank.frameSize('map', 24, n.aux - 1);
            const isBigDisc = !!mfs && mfs.w >= 95 && mfs.w <= 135;
            const effSc = isClassicCutout ? padSc : isBigDisc ? (padSc < 0.9 ? padSc : BIG_PAD_SCALE) : padSc;
            bank.drawSprite('map', 24, n.aux - 1, px, py, z * effSc);
          } else if (specials?.[n.id]) {
            const label = SPECIAL_DESC[specials[n.id]]?.[0];
            if (label) {
              const rx = 18 * z;
              draw.fillEllipse(px, py, rx, rx * K, argb(200, 142, 48, 32));
              draw.strokeEllipse(px, py, rx, rx * K, 1.8, argb(235, 255, 215, 110));
              draw.textCenter(label, px, py - 7, 12, 0xfffff0c8, 1);
            }
          }
        }
      }
    }
  }

  /** Bakes a 512x256 (4x2 cells of 128x128) analytical-SDF smooth fork-arrow atlas ONCE (100% upstream fork-arrows.ts look!). */
  private ensureForkArrowTex(): number {
    if (this.forkArrowTex > 0) return this.forkArrowTex;
    const W = 512;
    const H = 256;
    const buf = new Uint8Array(W * H * 4);
    // Exact upstream fork-arrows.ts:41, 179-181 arrow polygon in canonical map px
    const VX = [-13, 2, 2, 13, 2, 2, -13];
    const VY = [-3.6, -3.6, -8.5, 0, 8.5, 3.6, 3.6];
    const ss = (e0: number, e1: number, x: number) => {
      const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };
    const sdPoly = (px: number, py: number): number => {
      let minD2 = 1e9;
      let inside = false;
      for (let i = 0, j = 6; i < 7; j = i++) {
        const ax = VX[j], ay = VY[j], bx = VX[i], by = VY[i];
        const ex = bx - ax, ey = by - ay;
        const wx = px - ax, wy = py - ay;
        const l2 = ex * ex + ey * ey || 1;
        const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / l2));
        const dx = wx - ex * t, dy = wy - ey * t;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) minD2 = d2;
        if ((ay > py) !== (by > py) && px < ax + ((py - ay) * ex) / (by - ay)) inside = !inside;
      }
      const d = Math.sqrt(minD2);
      return inside ? -d : d;
    };
    const put = (col: number, row: number, lx: number, ly: number, r: number, g: number, b: number, a01: number) => {
      const a = Math.max(0, Math.min(255, Math.round(a01 * 255)));
      if (a <= 0) return;
      const o = ((row * 128 + ly) * W + col * 128 + lx) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = a;
    };

    for (let ly = 0; ly < 128; ly++) {
      const v = ((ly + 0.5) / 128 - 0.5) * 48;
      for (let lx = 0; lx < 128; lx++) {
        const u = ((lx + 0.5) / 128 - 0.5) * 48;
        const d = sdPoly(u, v);
        // Cell (0,0): Soft feathered ground shadow
        if (d < 2.2) put(0, 0, lx, ly, 0, 0, 0, ss(2.1, -0.5, d));
        // Cell (1,0): Rounded-join pale cream halo (normal maps)
        if (d < 2.6) put(1, 0, lx, ly, 255, 255, 255, ss(2.35, 1.55, d));
        // Cell (2,0): Rounded-join pale cream halo + soft radial glow (Kabukicho / Jiqing)
        if (d < 11.5) {
          const core = ss(3.0, 2.0, d);
          const dd = d > 1.7 ? d - 1.7 : 0;
          const bloom = 0.65 * Math.exp(-(dd * dd) / 22.0);
          put(2, 0, lx, ly, 255, 255, 255, Math.min(1, core + bloom * (1 - core * 0.35)));
        }
        // Cell (0,1): Ultra-smooth anti-aliased solid arrow fill
        if (d < 0.7) {
          const fillA = ss(0.42, -0.42, d);
          put(0, 1, lx, ly, 255, 255, 255, fillA);
          // Cell (1,1): Tail-to-tip glossy highlight gradient + subtle top inner bevel
          const grad = Math.max(0, Math.min(1, 1 - (u + 13) / 26));
          const bevel = ss(-0.35, -2.2, d) * 0.16;
          put(1, 1, lx, ly, 255, 255, 255, fillA * Math.min(1, grad * 0.92 + bevel));
        }
        // Cell (2,1): Crisp delicate rounded-join ink outline (matches upstream lineWidth 1.4, smooth round joins!)
        const ad = Math.abs(d);
        if (ad < 0.95) put(2, 1, lx, ly, 255, 255, 255, ss(0.76, 0.26, ad));
      }
    }
    this.forkArrowTex = host.tex_rgba(buf.buffer, W, H, 1);
    return this.forkArrowTex;
  }

  private renderForkArrows(nowMs: number, scaleMul = 1, glow = false) {
    const g = this.game;
    const who = g.current;
    const pl = g.isPlayerId(who) ? g.players[who] : undefined;
    if (!pl || !pl.placed || !g.forks) return;

    const tex = this.ensureForkArrowTex();
    if (tex <= 0) return;

    const sk = g.forks.stateKey(who);
    let fc = this.forkPlanCache;
    if (!fc || fc.who !== who || fc.node !== pl.node || fc.lastNode !== pl.lastNode || fc.dir !== pl.dir || fc.sk !== sk) {
      const ways = new Map<number, number>();
      const plan = g.forks.plan(who, 500, ways);
      for (const [id, n] of ways) if (n < 2) plan.delete(id);
      fc = { who, node: pl.node, lastNode: pl.lastNode, dir: pl.dir, sk, plan };
      this.forkPlanCache = fc;
    }

    // Exact upstream fork-arrows.ts:149-151 color ramp
    const baseHex = CHARACTERS[pl.character]?.color ?? 0xff9a1a;
    const baseCol = rgb(baseHex, 255);
    const darkCol = rgb(brighten(baseHex, 0.5), 255);
    const rimCol = rgb(brighten(baseHex, 0.25), 235);
    const haloCol = glow ? argb(242, 255, 253, 218) : argb(232, 255, 250, 230);
    const shCol = argb(82, 0, 0, 0);
    const hiCol = argb(102, 255, 255, 255);

    const unit = Math.max(Math.hypot(this.ba, this.bb), Math.hypot(this.bc, this.bd)) || this.zoom;
    const bob = Math.sin(nowMs / 260) * 1.2;
    const floatH = Math.max(2.5, 4.5 * unit) + Math.sin(nowMs / 300) * 1.2 * unit;
    const extrude = Math.max(1.5, 2.6 * unit) * (scaleMul > 1.2 ? 1.15 : 1);
    const R = 24 * scaleMul;
    const fp = this.forkPts;
    let nArrows = 0;

    for (const [id, to] of fc.plan) {
      if (nArrows >= 32) break;
      const n = g.board.nodes[id - 1];
      const m = g.board.nodes[to - 1];
      if (!n || !m) continue;
      const spot = this.forkSpotOf(n);
      const cx = this.projX(spot.x, spot.y);
      const cy = this.projY(spot.x, spot.y);
      if (cx < -60 || cx > this.viewX + this.viewW + 60 || cy < this.viewY - 60 || cy > SCREEN_H + 60) continue;

      const want = Math.atan2(m.y - n.y, m.x - n.x);
      let cur = this.forkAngles.get(id) ?? want;
      let diff = want - cur;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      cur += diff * 0.22;
      this.forkAngles.set(id, cur);

      const ux = Math.cos(cur) * R;
      const uy = Math.sin(cur) * R;
      const vx = -uy;
      const vy = ux;
      const sx0 = spot.x;
      const sy0 = spot.y;
      const bx0 = sx0 + Math.cos(cur) * bob * scaleMul;
      const by0 = sy0 + Math.sin(cur) * bob * scaleMul;
      const o = nArrows * 16;

      // Ground-plane projected corners (TL, TR, BL, BR) for shadow [0..7] and floating arrow [8..15]
      fp[o + 0] = this.projX(sx0 - ux - vx, sy0 - uy - vy);
      fp[o + 1] = this.projY(sx0 - ux - vx, sy0 - uy - vy);
      fp[o + 2] = this.projX(sx0 + ux - vx, sy0 + uy - vy);
      fp[o + 3] = this.projY(sx0 + ux - vx, sy0 + uy - vy);
      fp[o + 4] = this.projX(sx0 - ux + vx, sy0 - uy + vy);
      fp[o + 5] = this.projY(sx0 - ux + vx, sy0 - uy + vy);
      fp[o + 6] = this.projX(sx0 + ux + vx, sy0 + uy + vy);
      fp[o + 7] = this.projY(sx0 + ux + vx, sy0 + uy + vy);

      fp[o + 8] = this.projX(bx0 - ux - vx, by0 - uy - vy);
      fp[o + 9] = this.projY(bx0 - ux - vx, by0 - uy - vy) - floatH;
      fp[o + 10] = this.projX(bx0 + ux - vx, by0 + uy - vy);
      fp[o + 11] = this.projY(bx0 + ux - vx, by0 + uy - vy) - floatH;
      fp[o + 12] = this.projX(bx0 - ux + vx, by0 - uy + vy);
      fp[o + 13] = this.projY(bx0 - ux + vx, by0 - uy + vy) - floatH;
      fp[o + 14] = this.projX(bx0 + ux + vx, by0 + uy + vy);
      fp[o + 15] = this.projY(bx0 + ux + vx, by0 + uy + vy) - floatH;
      nArrows++;
    }
    if (nArrows === 0) return;

    // Sub-cell UVs (inset by 0.5 texel so bilinear filter never bleeds across cells!)
    const padU = 0.5 / 512, padV = 0.5 / 256;
    const uS0 = 0 + padU, uS1 = 0.25 - padU;
    const uH0 = (glow ? 0.5 : 0.25) + padU, uH1 = (glow ? 0.75 : 0.5) - padU;
    const uF0 = 0 + padU, uF1 = 0.25 - padU;
    const uG0 = 0.25 + padU, uG1 = 0.5 - padU;
    const uO0 = 0.5 + padU, uO1 = 0.75 - padU;
    const vR0 = 0 + padV, vR01 = 0.5 - padV;
    const vR1 = 0.5 + padV, vR11 = 1.0 - padV;

    // Pass 1: Soft ground shadow
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16;
      draw.quad4v(tex, fp[o], fp[o + 1], fp[o + 2], fp[o + 3], fp[o + 4], fp[o + 5], fp[o + 6], fp[o + 7], uS0, vR0, uS1, vR01, shCol);
    }
    // Pass 2: Pale cream rounded-join halo (+ soft golden glow on Kabukicho/Jiqing) at extruded & top heights
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1] + extrude, fp[o + 2], fp[o + 3] + extrude, fp[o + 4], fp[o + 5] + extrude, fp[o + 6], fp[o + 7] + extrude, uH0, vR0, uH1, vR01, haloCol);
      draw.quad4v(tex, fp[o], fp[o + 1], fp[o + 2], fp[o + 3], fp[o + 4], fp[o + 5], fp[o + 6], fp[o + 7], uH0, vR0, uH1, vR01, haloCol);
    }
    // Pass 3: Solid 3D extruded dark body + bottom outline, batched by tint (3*N -> 3 GXM draws!)
    const halfExt = extrude * 0.5;
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1] + extrude, fp[o + 2], fp[o + 3] + extrude, fp[o + 4], fp[o + 5] + extrude, fp[o + 6], fp[o + 7] + extrude, uF0, vR1, uF1, vR11, darkCol);
    }
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1] + extrude, fp[o + 2], fp[o + 3] + extrude, fp[o + 4], fp[o + 5] + extrude, fp[o + 6], fp[o + 7] + extrude, uO0, vR1, uO1, vR11, rimCol);
    }
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1] + halfExt, fp[o + 2], fp[o + 3] + halfExt, fp[o + 4], fp[o + 5] + halfExt, fp[o + 6], fp[o + 7] + halfExt, uF0, vR1, uF1, vR11, darkCol);
    }
    // Pass 4: Bright top face -> highlight gradient -> rounded-join ink outline, batched by tint (3*N -> 3 GXM draws!)
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1], fp[o + 2], fp[o + 3], fp[o + 4], fp[o + 5], fp[o + 6], fp[o + 7], uF0, vR1, uF1, vR11, baseCol);
    }
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1], fp[o + 2], fp[o + 3], fp[o + 4], fp[o + 5], fp[o + 6], fp[o + 7], uG0, vR1, uG1, vR11, hiCol);
    }
    for (let a = 0; a < nArrows; a++) {
      const o = a * 16 + 8;
      draw.quad4v(tex, fp[o], fp[o + 1], fp[o + 2], fp[o + 3], fp[o + 4], fp[o + 5], fp[o + 6], fp[o + 7], uO0, vR1, uO1, vR11, rimCol);
    }
  }

  private pushKbGlow(res: number, fr: number, sx: number, sy: number, sc: number, a01: number) {
    if (this.kbGlowCount >= 220 || a01 <= 0.02) return;
    const i = this.kbGlowCount++;
    const bk = a01 >= 1 ? 15 : Math.max(0, Math.min(15, (a01 * 15 + 0.5) | 0));
    this.kbGlowRes[i] = res;
    this.kbGlowFr[i] = fr;
    this.kbGlowX[i] = sx;
    this.kbGlowY[i] = sy;
    this.kbGlowSc[i] = sc;
    this.kbGlowBuck[i] = bk;
    this.kbGlowBuckMask |= 1 << bk;
  }

  /** Upstream kb-ambient.ts:376-435: Outer avenues (職安通り / 靖國通り / 明治通り) & Seibu-Shinjuku rail + platform. */
  private renderKbOuterRoads() {
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const vxMin = this.viewX - 48;
    const vxMax = this.viewX + this.viewW + 48;
    const vyMin = this.viewY - 48;
    const vyMax = this.viewY + this.viewH + 48;
    const boxVis = (x0: number, y0: number, x1: number, y1: number): boolean => {
      const sx0 = px0 + ba * x0 + bc * y0, sy0 = py0 + bb * x0 + bd * y0;
      const sx1 = px0 + ba * x1 + bc * y0, sy1 = py0 + bb * x1 + bd * y0;
      const sx2 = px0 + ba * x1 + bc * y1, sy2 = py0 + bb * x1 + bd * y1;
      const sx3 = px0 + ba * x0 + bc * y1, sy3 = py0 + bb * x0 + bd * y1;
      if (Math.max(sx0, sx1, sx2, sx3) < vxMin || Math.min(sx0, sx1, sx2, sx3) > vxMax) return false;
      if (Math.max(sy0, sy1, sy2, sy3) < vyMin || Math.min(sy0, sy1, sy2, sy3) > vyMax) return false;
      return true;
    };
    const wQuad = (x0: number, y0: number, x1: number, y1: number, col: number) => {
      draw.fillPoly4(
        px0 + ba * x0 + bc * y0, py0 + bb * x0 + bd * y0,
        px0 + ba * x1 + bc * y0, py0 + bb * x1 + bd * y0,
        px0 + ba * x1 + bc * y1, py0 + bb * x1 + bd * y1,
        px0 + ba * x0 + bc * y1, py0 + bb * x0 + bd * y1,
        col,
      );
    };
    const wLine = (x0: number, y0: number, x1: number, y1: number, lw: number, col: number) => {
      draw.line(
        px0 + ba * x0 + bc * y0, py0 + bb * x0 + bd * y0,
        px0 + ba * x1 + bc * y1, py0 + bb * x1 + bd * y1,
        lw, col,
      );
    };
    const kerb = argb(230, 70, 64, 78);
    const asphalt = 0xff2a2433;
    const edgeY = argb(215, 245, 214, 90);
    const dashW = argb(190, 240, 240, 240);
    const lw = Math.max(1.2, 1.8 * this.zoom);

    // 職安通り (y=150) & 靖國通り (y=2185) — skip entire avenue when offscreen!
    for (let ri = 0; ri < 2; ri++) {
      const ry = ri === 0 ? 150 : 2185;
      if (!boxVis(-40, ry - 27, 2344, ry + 27)) continue;
      wQuad(-40, ry - 27, 2344, ry + 27, kerb);
      wQuad(-40, ry - 24, 2344, ry + 24, asphalt);
      wLine(-40, ry - 21, 2344, ry - 21, lw, edgeY);
      wLine(-40, ry + 21, 2344, ry + 21, lw, edgeY);
      for (let x = 20; x < 2300; x += 64) {
        const sx = px0 + ba * x + bc * ry;
        const sy = py0 + bb * x + bd * ry;
        if (sx < vxMin - 40 || sx > vxMax + 40 || sy < vyMin - 40 || sy > vyMax + 40) continue;
        wLine(x, ry, x + 28, ry, lw, dashW);
      }
    }
    // 明治通り (x=2240)
    if (boxVis(2213, -40, 2267, 2344)) {
      wQuad(2213, -40, 2267, 2344, kerb);
      wQuad(2216, -40, 2264, 2344, asphalt);
      wLine(2219, -40, 2219, 2344, lw, edgeY);
      wLine(2261, -40, 2261, 2344, lw, edgeY);
      for (let y = 20; y < 2300; y += 64) {
        const sx = px0 + ba * 2240 + bc * y;
        const sy = py0 + bb * 2240 + bd * y;
        if (sx < vxMin - 40 || sx > vxMax + 40 || sy < vyMin - 40 || sy > vyMax + 40) continue;
        wLine(2240, y, 2240, y + 28, lw, dashW);
      }
    }

    // Seibu-Shinjuku Railway (x=200, y=-40..1120) + Raised Platform (x=215..244, y=700..1115)
    if (boxVis(186, -40, 245, 1131)) {
      wQuad(186, -40, 214, 1130, argb(242, 92, 84, 92));
      const slCol = argb(242, 60, 46, 40);
      const slW = Math.max(1.2, 2.2 * this.zoom);
      for (let y = -36; y < 1126; y += 9) {
        const sx = px0 + ba * 200 + bc * y;
        const sy = py0 + bb * 200 + bd * y;
        if (sx < vxMin - 24 || sx > vxMax + 24 || sy < vyMin - 24 || sy > vyMax + 24) continue;
        wLine(189, y, 211, y, slW, slCol);
      }
      const railCol = argb(242, 200, 200, 210);
      wLine(194, -40, 194, 1126, lw, railCol);
      wLine(206, -40, 206, 1126, lw, railCol);
      // Soft ground shadow directly beneath the 4-car consist when present
      if (this.kbTrain.state !== 'away') {
        const shY1 = Math.min(1124, this.kbTrain.front + 4);
        const shY0 = Math.max(-40, this.kbTrain.front - 360);
        if (shY1 > shY0) wQuad(186, shY0, 214, shY1, argb(105, 8, 10, 18));
      }
      // 3D beveled platform: dark rail-side curb edge, concrete deck, subtle slab joints & vivid inset yellow tactile line
      if (boxVis(214, 700, 245, 1115)) {
        wQuad(214, 700, 217, 1115, argb(248, 112, 106, 108));
        wQuad(217, 700, 244, 1115, argb(248, 186, 180, 176));
        const jointCol = argb(115, 134, 128, 126);
        for (let y = 742; y < 1110; y += 42) wLine(217, y, 244, y, Math.max(1.0, 1.2 * this.zoom), jointCol);
        wQuad(219.5, 702, 222.5, 1113, argb(242, 250, 212, 54));
        wQuad(243, 700, 245, 1115, argb(220, 128, 122, 124));
      }
      wQuad(190, 1126, 210, 1131, 0xffcc3333);
    }

    // Zebra crossings beside the two Meiji-dori junctions (exact upstream kb-ambient.ts:413-418)
    const zbCol = argb(180, 240, 240, 240);
    const zw = Math.max(1.8, 3.0 * this.zoom);
    for (let yi = 0; yi < 2; yi++) {
      const yc = yi === 0 ? 150 : 2185;
      if (!boxVis(2190, yc - 50, 2290, yc + 50)) continue;
      for (let xi = 0; xi < 2; xi++) {
        const xc = xi === 0 ? 2240 - 38 : 2240 + 38;
        for (let k = -20; k < 20; k += 7) wLine(xc - 6, yc + k, xc + 6, yc + k, zw, zbCol);
      }
      for (let zi = 0; zi < 2; zi++) {
        const yy = zi === 0 ? yc - 38 : yc + 38;
        for (let k = -20; k < 20; k += 7) wLine(2240 + k, yy - 6, 2240 + k, yy + 6, zw, zbCol);
      }
    }
  }

  private spawnKbVehicle(at = 0, kind: KbVehicle['kind'] = 'car') {
    const r = this.kbAmbRnd;
    const li = kind === 'ambulance'
      ? KB_AMBULANCE_ROUTES[Math.floor(r() * KB_AMBULANCE_ROUTES.length)]
      : Math.floor(r() * KB_VEH_LINES.length);
    const line = KB_VEH_LINES[li];
    const res =
      kind === 'police'
        ? 1902
        : kind === 'ambulance'
          ? 1904
          : [1901, 1901, 1903, 1903, 1906][Math.floor(r() * 5)];
    const speed = kind === 'car' ? (res === 1906 ? 55 + r() * 15 : 70 + r() * 35) : 135 + r() * 20;
    const s = at * line.len;
    for (let i = 0; i < this.kbVehicles.length; i++) {
      const o = this.kbVehicles[i];
      if (o.line === line && Math.abs(o.s - s) < 60) return;
    }
    const tmp = { x: 0, y: 0, dx: 1, dy: 0 };
    kbAlongLine(line, s, tmp);
    this.kbVehicles.push({ res, line, s, speed, pace: speed, x: tmp.x, y: tmp.y, dx: tmp.dx, dy: tmp.dy, kind });
  }

  private syncStreetTokens() {
    let n = 0;
    const alpha = this.alpha;
    for (const [, a] of this.actors) {
      if (!a.visible || n >= 32) continue;
      const jump = Math.abs(a.x - a.px) + Math.abs(a.y - a.py) > 84;
      this.streetTokenX[n] = jump ? a.x : a.px + (a.x - a.px) * alpha;
      this.streetTokenY[n] = jump ? a.y : a.py + (a.y - a.py) * alpha;
      n++;
    }
    this.streetTokenN = n;
  }

  /** Smooth 0..1 visibility clearance for dynamic street walkers (spatially indexed + squared-dist early reject!). */
  private streetClearAlpha(
    wx: number,
    wy: number,
    nodeClear: number,
    roadClear: number,
    tokenClear: number,
    padOnly: boolean,
  ): number {
    let k = 1;
    const tn = this.streetTokenN;
    const tc8 = tokenClear + 8;
    const tc8sq = tc8 * tc8;
    for (let i = 0; i < tn; i++) {
      const dx = this.streetTokenX[i] - wx;
      const dy = this.streetTokenY[i] - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 < tc8sq) {
        const d = Math.sqrt(d2);
        const f = Math.max(0, Math.min(1, (d - tokenClear) * 0.125));
        if (f < k) k = f;
        if (k <= 0.04) return 0;
      }
    }
    const cols = this.streetGridCols;
    const rows = this.streetGridRows;
    if (cols <= 0 || rows <= 0) return k;
    const invCell = 1 / this.streetGridCell;

    const ptGrid = padOnly ? this.streetPadGrid : this.streetNodeGrid;
    const nc8 = nodeClear + 8;
    const nc8sq = nc8 * nc8;
    const pc0 = Math.max(0, Math.min(cols - 1, Math.floor((wx - nc8) * invCell)));
    const pc1 = Math.max(0, Math.min(cols - 1, Math.floor((wx + nc8) * invCell)));
    const pr0 = Math.max(0, Math.min(rows - 1, Math.floor((wy - nc8) * invCell)));
    const pr1 = Math.max(0, Math.min(rows - 1, Math.floor((wy + nc8) * invCell)));
    for (let r = pr0; r <= pr1; r++) {
      const ro = r * cols;
      for (let c = pc0; c <= pc1; c++) {
        const pts = ptGrid[ro + c];
        if (!pts) continue;
        for (let i = 0, pn = pts.length; i < pn; i += 2) {
          const dx = pts[i] - wx;
          const dy = pts[i + 1] - wy;
          const d2 = dx * dx + dy * dy;
          if (d2 < nc8sq) {
            const d = Math.sqrt(d2);
            const f = Math.max(0, Math.min(1, (d - nodeClear) * 0.125));
            if (f < k) k = f;
            if (k <= 0.04) return 0;
          }
        }
      }
    }
    if (roadClear > 0) {
      const segGrid = this.streetSegGrid;
      const rc8 = roadClear + 8;
      const rc8sq = rc8 * rc8;
      const sc0 = Math.max(0, Math.min(cols - 1, Math.floor((wx - rc8) * invCell)));
      const sc1 = Math.max(0, Math.min(cols - 1, Math.floor((wx + rc8) * invCell)));
      const sr0 = Math.max(0, Math.min(rows - 1, Math.floor((wy - rc8) * invCell)));
      const sr1 = Math.max(0, Math.min(rows - 1, Math.floor((wy + rc8) * invCell)));
      for (let r = sr0; r <= sr1; r++) {
        const ro = r * cols;
        for (let c = sc0; c <= sc1; c++) {
          const segs = segGrid[ro + c];
          if (!segs) continue;
          for (let i = 0, sn = segs.length; i < sn; i += 4) {
            const ax = segs[i], ay = segs[i + 1], bx = segs[i + 2], by = segs[i + 3];
            const minX = ax < bx ? ax : bx, maxX = ax < bx ? bx : ax;
            if (wx < minX - rc8 || wx > maxX + rc8) continue;
            const minY = ay < by ? ay : by, maxY = ay < by ? by : ay;
            if (wy < minY - rc8 || wy > maxY + rc8) continue;
            const dx = bx - ax, dy = by - ay;
            const l2 = dx * dx + dy * dy || 1;
            const u = Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / l2));
            const ex = ax + dx * u - wx;
            const ey = ay + dy * u - wy;
            const d2 = ex * ex + ey * ey;
            if (d2 < rc8sq) {
              const d = Math.sqrt(d2);
              const f = Math.max(0, Math.min(1, (d - roadClear) * 0.125));
              if (f < k) k = f;
              if (k <= 0.04) return 0;
            }
          }
        }
      }
    }
    return k;
  }

  /** Steps & pushes Kabukicho sidewalk crowd, cyclists, street vehicles, Seibu train, and plaza folk into sortPool. */
  private collectKbAmbientSprites(nowMs: number, vx0: number, vx1: number, vy0: number, vy1: number, z: number) {
    const dt = this.kbLastAmbMs > 0 ? Math.min(0.08, Math.max(0, (nowMs - this.kbLastAmbMs) * 0.001)) : 0.016;
    this.kbLastAmbMs = nowMs;
    this.kbClock += dt;
    const t = this.kbClock;
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const RAD2DEG = 180 / Math.PI;
    const ZUP = S * K;
    const walkOn = this.walkersEnabled;

    // 1. Sidewalk walkers (1801..1806) + cyclists (1905) via Crowd + exact per-sprite walkerFacingForRes + pad/token clearance!
    const crowd = this.kbCrowd;
    if (crowd && walkOn) {
      this.syncStreetTokens();
      crowd.step(dt, t);
      const ws = crowd.walkers;
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        const sx = px0 + ba * w.x + bc * w.y;
        const sy = py0 + bb * w.x + bd * w.y;
        if (sx <= vx0 - 70 || sx >= vx1 + 70 || sy <= vy0 - 70 || sy >= vy1 + 110) continue;
        // Fade cleanly around event pads (?, CARD, GAME, 777) & live player/NPC tokens so nobody ever touches a pad rim!
        const clr = this.streetClearAlpha(w.x, w.y, 34, 20, 38, true);
        if (clr <= 0.05) continue;
        const col = clr >= 0.99 ? 0xffffffff : argb(Math.round(clr * 255), 255, 255, 255);
        const h = crowd.facing(w);
        const hx = Math.cos(h), hy = Math.sin(h);
        const deg = Math.atan2(bb * hx + bd * hy, ba * hx + bc * hy) * RAD2DEG;
        if (w.kind === BIKE) {
          const cnt = bank.frameCount('map', 1905);
          if (cnt > 0) this.pushSortSprite(sy, Layer.building, 'map', 1905, nearestView(deg) % cnt, sx, sy, z, col);
          continue;
        }
        const res = 1801 + w.kind;
        const cnt = bank.frameCount('map', res);
        if (cnt <= 0) continue;
        const f = walkerFacingForRes(res, deg);
        const phase = w.stop > 0 ? 0 : Math.floor(w.anim) & 3;
        this.pushSortSprite(sy, Layer.building, 'map', res, (f.row * 4 + phase) % cnt, sx, sy, z, col, f.flip);
        if (w.stop > 0 && w.why === 'phone' && clr > 0.65 && this.kbPhoneCount < 48) {
          const a = deg / RAD2DEG;
          this.kbPhoneX[this.kbPhoneCount] = sx + Math.cos(a) * 4 * z;
          this.kbPhoneY[this.kbPhoneCount++] = sy - 21 * z + Math.sin(a) * 2 * z;
        }
      }
    }

    // 2. Outer avenue traffic (taxis 1901, police 1902, cars 1903, ambulance 1904, scooters 1906) on 10 rounded left-hand routes!
    const r = this.kbAmbRnd;
    let carCount = 0;
    let hasEmerg = false;
    for (let i = 0; i < this.kbVehicles.length; i++) {
      if (this.kbVehicles[i].kind === 'car') carCount++;
      else hasEmerg = true;
    }
    if ((this.kbNextCar -= dt) <= 0 && carCount < 10) {
      this.spawnKbVehicle(0, 'car');
      this.kbNextCar = 1.5 + r() * 4;
    }
    if ((this.kbNextSiren -= dt) <= 0) {
      if (!hasEmerg) this.spawnKbVehicle(0, r() < 0.25 ? 'ambulance' : 'police');
      this.kbNextSiren = 60 + r() * 60;
    }
    const tmpPos = { x: 0, y: 0, dx: 1, dy: 0 };
    for (let i = this.kbVehicles.length - 1; i >= 0; i--) {
      const c = this.kbVehicles[i];
      c.pace = c.speed;
      for (let j = 0; j < this.kbVehicles.length; j++) {
        if (j === i) continue;
        const o = this.kbVehicles[j];
        const ax = o.x - c.x, ay = o.y - c.y;
        const ahead = ax * c.dx + ay * c.dy;
        const side = Math.abs(-ax * c.dy + ay * c.dx);
        if (ahead > 0 && ahead < 48 && side < 6) c.pace = Math.min(c.pace, ahead < 30 ? 0 : o.pace);
      }
      c.s += c.pace * dt;
      if (c.s >= c.line.len) {
        this.kbVehicles.splice(i, 1);
        continue;
      }
      kbAlongLine(c.line, c.s, tmpPos);
      c.x = tmpPos.x; c.y = tmpPos.y; c.dx = tmpPos.dx; c.dy = tmpPos.dy;
      const sx = px0 + ba * c.x + bc * c.y;
      const sy = py0 + bb * c.x + bd * c.y;
      if (sx <= vx0 - 110 || sx >= vx1 + 110 || sy <= vy0 - 110 || sy >= vy1 + 140) continue;
      const cnt = bank.frameCount('map', c.res);
      if (cnt <= 0) continue;
      const vDeg = Math.atan2(bb * c.dx + bd * c.dy, ba * c.dx + bc * c.dy) * RAD2DEG;
      this.pushSortSprite(sy, Layer.building, 'map', c.res, nearestView(vDeg) % cnt, sx, sy, z);
      if (c.kind !== 'car' && this.kbStrobeCount < 8) {
        this.kbStrobeX[this.kbStrobeCount] = sx;
        this.kbStrobeY[this.kbStrobeCount++] = sy - (c.kind === 'police' ? 19 : 23) * ZUP * z;
      }
    }

    // 3. 4-Car Seibu-Shinjuku Train (1907) — silhouette-coupled pitch (84 steep / 94 shallow) + Y-sorted dark rubber gangway bellows!
    const tr = this.kbTrain;
    tr.t += dt;
    if (tr.state === 'away' && tr.t > tr.wait) {
      tr.state = 'in';
      tr.t = 0;
    }
    if (tr.state === 'in') {
      const u = Math.min(1, tr.t / 16);
      const e = 1 - (1 - u) * (1 - u);
      tr.front = -900 + (1120 - 12 + 900) * e;
      if (u >= 1) {
        tr.state = 'dwell';
        tr.t = 0;
      }
    } else if (tr.state === 'dwell' && tr.t > 9) {
      tr.state = 'out';
      tr.t = 0;
    } else if (tr.state === 'out') {
      const u = tr.t / 16;
      tr.front = 1120 - 12 - (1120 + 900) * u * u;
      if (u >= 1) {
        tr.state = 'away';
        tr.t = 0;
        tr.wait = 18 + r() * 25;
        tr.front = -900;
      }
    }
    const trCnt = bank.frameCount('map', 1907);
    if (trCnt > 0 && tr.state !== 'away') {
      const heading = tr.state === 'out' ? -1 : 1;
      const trDeg = Math.atan2(bd * heading, bc * heading) * RAD2DEG;
      const trFr = nearestView(trDeg) % trCnt;
      const isSteep = trFr === 0 || trFr === 3 || trFr === 4 || trFr === 7;
      // Pixel-measured painted body-edge angles of map/1907 frames 0..7 so every car rotates by the tiny residual
      // delta (0.1°..3.6°) onto the EXACT projected rail vector — zero sawtooth/stair-step in all 8 rotations!
      const KB_TRAIN_SPRITE_DEG = [56.02, 17.55, -17.29, -58.90, -123.00, -162.42, 163.82, 121.59];
      const spDeg = KB_TRAIN_SPRITE_DEG[trFr] ?? trDeg;
      const deltaDeg = ((((trDeg - spDeg) + 90) % 180) + 180) % 180 - 90;
      const trRot = (deltaDeg * Math.PI) / 180;
      const carPitch = isSteep ? 88 : 92;
      const halfCar = carPitch * 0.5;
      let prevWy = NaN;
      let prevSy = NaN;
      for (let i = 0; i < 4; i++) {
        const wy = tr.front - halfCar - i * carPitch;
        if (wy < -120 || wy > 1120) {
          prevWy = NaN;
          continue;
        }
        const sx = px0 + ba * 200 + bc * wy;
        const sy = py0 + bb * 200 + bd * wy;
        const vis = sx > vx0 - 160 && sx < vx1 + 160 && sy > vy0 - 160 && sy < vy1 + 200;
        if (vis) {
          this.pushSortSprite(sy, Layer.building, 'map', 1907, trFr, sx, sy, z, 0xffffffff, false, trRot);
        }
        // Y-sorted dark rubber accordion gangway bellows tucked strictly inside the inter-car coupling seam
        if (!Number.isNaN(prevWy)) {
          const midY = (prevWy + wy) * 0.5;
          const msx = px0 + ba * 200 + bc * midY;
          const msy = (prevSy + sy) * 0.5;
          if (msx > vx0 - 160 && msx < vx1 + 160 && msy > vy0 - 160 && msy < vy1 + 200) {
            const xA = px0 + ba * 196 + bc * (midY - 3.5);
            const yA = py0 + bb * 196 + bd * (midY - 3.5);
            const xB = px0 + ba * 204 + bc * (midY - 3.5);
            const yB = py0 + bb * 204 + bd * (midY - 3.5);
            const xC = px0 + ba * 204 + bc * (midY + 3.5);
            const yC = py0 + bb * 204 + bd * (midY + 3.5);
            const xD = px0 + ba * 196 + bc * (midY + 3.5);
            const yD = py0 + bb * 196 + bd * (midY + 3.5);
            let lx = xA, ly = yA, rx = xA, ry = yA;
            if (xB < lx) { lx = xB; ly = yB; } if (xB > rx) { rx = xB; ry = yB; }
            if (xC < lx) { lx = xC; ly = yC; } if (xC > rx) { rx = xC; ry = yC; }
            if (xD < lx) { lx = xD; ly = yD; } if (xD > rx) { rx = xD; ry = yD; }
            const hTop = 21 * ZUP * z;
            const hBot = 4 * ZUP * z;
            this.pushSortPoly4(
              msy,
              Layer.building,
              lx, ly - hTop,
              rx, ry - hTop,
              rx, ry - hBot,
              lx, ly - hBot,
              0xe81c202c,
            );
          }
        }
        prevWy = wy;
        prevSy = sy;
      }
    }

    // 4. Plaza Folk (busker 1908, wavers 1909, Toyoko sitters 1910), Standing Loiterers & Ground Crows (1911)
    if (walkOn) {
      for (let i = 0; i < KB_PLAZA_FOLK.length; i++) {
        const pf = KB_PLAZA_FOLK[i];
        const sx = px0 + ba * pf[0] + bc * pf[1];
        const sy = py0 + bb * pf[0] + bd * pf[1];
        if (sx <= vx0 - 70 || sx >= vx1 + 70 || sy <= vy0 - 70 || sy >= vy1 + 110) continue;
        const cnt = bank.frameCount('map', pf[2]);
        if (cnt <= 0) continue;
        const fr = Math.floor(t * pf[3] + i * 1.7) % cnt;
        this.pushSortSprite(sy, Layer.building, 'map', pf[2], fr, sx, sy, z, 0xffffffff, pf[4]);
      }
      for (let i = 0; i < KB_LOITER.length; i++) {
        const lt = KB_LOITER[i];
        const sx = px0 + ba * lt[0] + bc * lt[1];
        const sy = py0 + bb * lt[0] + bd * lt[1];
        if (sx <= vx0 - 70 || sx >= vx1 + 70 || sy <= vy0 - 70 || sy >= vy1 + 110) continue;
        const res = 1801 + (lt[2] % 6);
        const cnt = bank.frameCount('map', res);
        if (cnt <= 0) continue;
        const glance = Math.sin(t * 0.37 + i * 2.1) > 0.82 ? 50 : 0;
        const a = (lt[3] + glance) / RAD2DEG;
        const hx = Math.cos(a), hy = Math.sin(a);
        const deg = Math.atan2(bb * hx + bd * hy, ba * hx + bc * hy) * RAD2DEG;
        const f = walkerFacingForRes(res, deg);
        this.pushSortSprite(sy, Layer.building, 'map', res, (f.row * 4) % cnt, sx, sy, z, 0xffffffff, f.flip);
        if (Math.sin(t * 0.21 + i) > 0.3 && this.kbPhoneCount < 48) {
          const dr = deg / RAD2DEG;
          this.kbPhoneX[this.kbPhoneCount] = sx + Math.cos(dr) * 4 * z;
          this.kbPhoneY[this.kbPhoneCount++] = sy - 21 * z + Math.sin(dr) * 2 * z;
        }
      }
    }
    const crowCnt = bank.frameCount('map', 1911);
    if (crowCnt > 0) {
      for (let i = 0; i < this.kbCrows.length; i++) {
        const cr = this.kbCrows[i];
        if ((cr.t -= dt) <= 0) {
          const u = r();
          cr.frame = u < 0.5 ? 1 : u < 0.75 ? 2 : 0;
          cr.t = 0.4 + r() * 1.4;
        }
        const sx = px0 + ba * cr.x + bc * cr.y;
        const sy = py0 + bb * cr.x + bd * cr.y;
        if (sx > vx0 - 40 && sx < vx1 + 40 && sy > vy0 - 40 && sy < vy1 + 60) {
          this.pushSortSprite(sy, Layer.building, 'map', 1911, cr.frame % crowCnt, sx, sy, z);
        }
      }
    }
  }

  /** Steps & pushes Jiqing Map 107 Living Street (Crowd walkers 3401..3407 + cyclists 3415 + era vehicles 3411..3418) with clearance! */
  private collectJqAmbientSprites(nowMs: number, vx0: number, vx1: number, vy0: number, vy1: number, z: number) {
    const dt = this.jqLastAmbMs > 0 ? Math.min(0.08, Math.max(0, (nowMs - this.jqLastAmbMs) * 0.001)) : 0.016;
    this.jqLastAmbMs = nowMs;
    this.jqClock += dt;
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const RAD2DEG = 180 / Math.PI;
    const wPaths = this.art.walkers ?? [];

    if (this.jqCrowd && this.walkersEnabled) {
      this.syncStreetTokens();
      this.jqCrowd.step(dt, this.jqClock);
      const ws = this.jqCrowd.walkers;
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        const sx = px0 + ba * w.x + bc * w.y;
        const sy = py0 + bb * w.x + bd * w.y;
        if (sx <= vx0 - 80 || sx >= vx1 + 80 || sy <= vy0 - 80 || sy >= vy1 + 120) continue;
        const clr = this.streetClearAlpha(w.x, w.y, 34, 32, 42, false);
        if (clr <= 0.05) continue;
        const col = clr >= 0.99 ? 0xffffffff : argb(Math.round(clr * 255), 255, 255, 255);
        const h = this.jqCrowd.facing(w);
        const hx = Math.cos(h), hy = Math.sin(h);
        const deg = Math.atan2(bb * hx + bd * hy, ba * hx + bc * hy) * RAD2DEG;
        if (w.kind === this.jqCrowd.bike) {
          const cnt = bank.frameCount('map', 3415);
          if (cnt > 0) this.pushSortSprite(sy, Layer.building, 'map', 3415, nearestView(deg) % cnt, sx, sy, z, col);
          continue;
        }
        const res = 3401 + (w.kind % 7);
        const cnt = bank.frameCount('map', res);
        if (cnt <= 0) continue;
        const f = walkerFacingForRes(res, deg);
        const phase = w.stop > 0 ? 0 : Math.floor(w.anim) & 3;
        this.pushSortSprite(sy, Layer.building, 'map', res, (f.row * 4 + phase) % cnt, sx, sy, z, col, f.flip);
      }
    }
    if (this.jqVehicles.length > 0) this.syncStreetTokens();
    for (let i = 0; i < this.jqVehicles.length; i++) {
      const v = this.jqVehicles[i];
      const lane = this.jqLanes[v.laneIdx];
      if (!lane) continue;
      let pace = v.speed;
      for (let j = 0; j < this.jqVehicles.length; j++) {
        if (j === i || this.jqVehicles[j].laneIdx !== v.laneIdx) continue;
        const ahead = this.jqVehicles[j].s - v.s;
        if (ahead > 0 && ahead < 84) pace = Math.min(pace, ahead < 68 ? 0 : this.jqVehicles[j].speed * 0.95);
      }
      v.s = (v.s + pace * dt) % lane.len;
      const wx = lane.ax + lane.dx * v.s;
      const wy = lane.ay + lane.dy * v.s;
      const sx = px0 + ba * wx + bc * wy;
      const sy = py0 + bb * wx + bd * wy;
      if (sx <= vx0 - 120 || sx >= vx1 + 120 || sy <= vy0 - 120 || sy >= vy1 + 140) continue;
      const endFade = Math.max(0, Math.min(1, v.s / 30, (lane.len - v.s) / 30));
      const clr = endFade * this.streetClearAlpha(wx, wy, 36, 0, 44, false);
      if (clr <= 0.05) continue;
      const cnt = bank.frameCount('map', v.res);
      if (cnt <= 0) continue;
      const deg = Math.atan2(bb * lane.dx + bd * lane.dy, ba * lane.dx + bc * lane.dy) * RAD2DEG;
      const col = clr >= 0.99 ? 0xffffffff : argb(Math.round(clr * 255), 255, 255, 255);
      this.pushSortSprite(sy, Layer.building, 'map', v.res, nearestView(deg) % cnt, sx, sy, z, col);
    }
  }

  /** Steps & pushes Chang'an (110, 9761..9768) & Qingming (111, 9961..9980) MkStreet sidewalk hawkers & walkers! */
  private collectMkStreetSprites(nowMs: number, vx0: number, vx1: number, vy0: number, vy1: number, z: number) {
    const crowd = this.mkCrowd;
    if (!crowd || !this.mkKinds.length) return;
    const dt = this.mkLastAmbMs > 0 ? Math.min(0.08, Math.max(0, (nowMs - this.mkLastAmbMs) * 0.001)) : 0.016;
    this.mkLastAmbMs = nowMs;
    this.mkClock += dt;
    this.syncStreetTokens();
    crowd.step(dt, this.mkClock);
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const RAD2DEG = 180 / Math.PI;
    const ws = crowd.walkers;
    const kinds = this.mkKinds;
    const areas = this.mkAreas;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      const sx = px0 + ba * w.x + bc * w.y;
      const sy = py0 + bb * w.x + bd * w.y;
      if (sx <= vx0 - 70 || sx >= vx1 + 70 || sy <= vy0 - 70 || sy >= vy1 + 110) continue;
      const clr = this.streetClearAlpha(w.x, w.y, 30, 26, 40, false);
      if (clr <= 0.05) continue;
      let res = kinds[w.kind % kinds.length];
      for (let ai = 0; ai < areas.length; ai++) {
        const ar = areas[ai];
        if (w.x >= ar[0] && w.x <= ar[2] && w.y >= ar[1] && w.y <= ar[3] && ar[4].length > 0) {
          res = ar[4][w.kind % ar[4].length];
          break;
        }
      }
      const cnt = bank.frameCount('map', res);
      if (cnt <= 0) continue;
      const h = crowd.facing(w);
      const hx = Math.cos(h), hy = Math.sin(h);
      const deg = Math.atan2(bb * hx + bd * hy, ba * hx + bc * hy) * RAD2DEG;
      const f = walkerFacingForRes(res, deg);
      const phase = w.stop > 0 ? 0 : Math.floor(w.anim) & 3;
      const col = clr >= 0.99 ? 0xffffffff : argb(Math.round(clr * 255), 255, 255, 255);
      this.pushSortSprite(sy, Layer.building, 'map', res, (f.row * 4 + phase) % cnt, sx, sy, z, col, f.flip);
    }
  }

  /** Renders Kabukicho batched pre-baked neon bloom + video screen + Kaiju eyes + steam + phone/strobe lights. */
  private renderKbLightAndFx(nowMs: number, z: number) {
    // Pass 1: Quantize neon blooms into 16 alpha buckets -> collapses 40-100 GXM draws to <= 8 batched draws!
    if (this.kbGlowCount > 0 && (bank.kbNeonTex || bank.ensureKbNeon())) {
      const n = this.kbGlowCount;
      const mask = this.kbGlowBuckMask;
      const bks = this.kbGlowBuck;
      for (let bk = 0; bk < 16; bk++) {
        if ((mask & (1 << bk)) === 0) continue;
        const a01 = (bk + 1) / 16;
        for (let i = 0; i < n; i++) {
          if (bks[i] !== bk) continue;
          bank.drawKbNeon(this.kbGlowRes[i], this.kbGlowFr[i], this.kbGlowX[i], this.kbGlowY[i], this.kbGlowSc[i], a01);
        }
      }
      this.kbGlowBuckMask = 0;
    }

    // Pass 2: Giant Video Screen (map/1763) animated hue-cycling rainbow + white sweep strictly inside cyan mask!
    if (!Number.isNaN(this.kbVideoX)) {
      const st = Math.floor(nowMs / 83) * 0.083;
      const h = (st * 48) % 360;
      const seg = Math.floor(h / 60) % 6;
      const f = h / 60 - Math.floor(h / 60);
      const q = 1 - f;
      let rr = 1, gg = 0.25, bb = q;
      if (seg === 0) { rr = 1; gg = f; bb = 0.25; }
      else if (seg === 1) { rr = q; gg = 1; bb = 0.25; }
      else if (seg === 2) { rr = 0.25; gg = 1; bb = f; }
      else if (seg === 3) { rr = 0.25; gg = q; bb = 1; }
      else if (seg === 4) { rr = f; gg = 0.25; bb = 1; }
      const flash = (st % 6) < 0.16 ? 0.55 : 0;
      const r = Math.min(255, Math.round(rr * 220 + flash * 255));
      const g = Math.min(255, Math.round(gg * 220 + flash * 255));
      const b = Math.min(255, Math.round(bb * 220 + flash * 255));
      bank.drawKbVideoScreen(this.kbVideoFr, this.kbVideoX, this.kbVideoY, z, argb(190, r, g, b), true);
    }

    // Pass 3: Additive point lights batched together (Kaiju eye halos + phoneGlow + 6Hz roof strobe -> 0 blend toggles!)
    const t = nowMs * 0.001;
    let kaijuBlinking = false;
    let kaijuACore = 0;
    let kaijuEyes: readonly [number, number, number][] | null = null;
    if (!Number.isNaN(this.kbKaijuX)) {
      const kFr = this.kbKaijuFr & 7;
      const eyes = KB_KAIJU_EYES[kFr];
      if (eyes && eyes.length > 0) {
        kaijuEyes = eyes;
        kaijuBlinking = (t % 5.6) > 5.44;
        if (!kaijuBlinking) {
          const g0 = 0.6 + 0.4 * Math.sin(2.2 * t);
          const aHalo = Math.round(185 * g0);
          kaijuACore = Math.round((0.35 + 0.35 * g0) * 255);
          for (let ei = 0; ei < eyes.length; ei++) {
            const e = eyes[ei];
            draw.softGlowCircle(this.kbKaijuX + e[0] * z, this.kbKaijuY + e[1] * z, e[2] * 2.1 * z, 0xffc440, aHalo, true);
          }
        }
      }
    }
    for (let i = 0; i < this.kbPhoneCount; i++) {
      draw.softGlowCircle(this.kbPhoneX[i], this.kbPhoneY[i], 7 * z, 0x8ce4ff, 195, true);
    }
    if (this.kbStrobeCount > 0) {
      const onLeft = (Math.floor(t * 12) & 1) === 0;
      const offX = (onLeft ? -4 : 4) * z;
      for (let i = 0; i < this.kbStrobeCount; i++) {
        draw.softGlowCircle(this.kbStrobeX[i] + offX, this.kbStrobeY[i], 15 * z, 0xff2626, 230, true);
      }
    }

    // Pass 3b: Non-additive Kaiju eye cores / blink lids + mouth smoke
    if (!Number.isNaN(this.kbKaijuX)) {
      const kx = this.kbKaijuX;
      const ky = this.kbKaijuY;
      if (kaijuEyes) {
        if (kaijuBlinking) {
          for (let ei = 0; ei < kaijuEyes.length; ei++) {
            const e = kaijuEyes[ei];
            draw.fillEllipse(kx + e[0] * z, ky + e[1] * z, e[2] * z, e[2] * 0.42 * z, 0xff5b4bb5, 8);
          }
        } else {
          const coreCol = argb(kaijuACore, 255, 224, 96);
          for (let ei = 0; ei < kaijuEyes.length; ei++) {
            const e = kaijuEyes[ei];
            draw.circle(kx + e[0] * z, ky + e[1] * z, Math.max(1.8, e[2] * 0.46 * z), coreCol);
          }
        }
      }
      const mouth = KB_KAIJU_MOUTH[this.kbKaijuFr & 7];
      if (mouth) {
        const smk = t % 8.5;
        if (smk < 2.2) {
          const mx = kx + mouth[0] * z;
          const my = ky + mouth[1] * z;
          for (let k = 0; k < 3; k++) {
            const u = (smk - k * 0.25) / 1.7;
            if (u <= 0 || u >= 1) continue;
            const a = Math.round((1 - u) * 95);
            draw.circle(mx + (k - 1) * 4 * z + Math.sin(u * 4 + k) * 4 * z, my - u * 34 * z, (4 + u * 8) * z, argb(a, 215, 210, 225));
          }
        }
      }
    }

    // Pass 4: Rising translucent steam puffs quantized to 4 alpha buckets (collapses ~30 draws -> <= 4 GXM draws!)
    if (this.kbSteamCount > 0) {
      const STEAM_A = [20, 40, 60, 78];
      for (let bk = 0; bk < 4; bk++) {
        const col = argb(STEAM_A[bk], 240, 244, 255);
        for (let i = 0; i < this.kbSteamCount; i++) {
          const sx = this.kbSteamX[i];
          const sy = this.kbSteamY[i];
          for (let p = 0; p < 2; p++) {
            const u = (t * 0.55 + i * 0.31 + p * 0.5) % 1;
            const sn = Math.sin(u * Math.PI);
            if (sn <= 0.08) continue;
            const ubk = sn >= 0.8 ? 3 : sn >= 0.55 ? 2 : sn >= 0.3 ? 1 : 0;
            if (ubk !== bk) continue;
            draw.circle(sx + Math.sin(u * 5 + i) * 5 * z, sy - u * 26 * z, (3.2 + u * 5.2) * z, col);
          }
        }
      }
    }
  }

  /** Upstream kabukicho.ts:106-114: stacked player head pill badges (計程車 / 黑幫附身 / 處理事務中). */
  private renderKbHeadBadges(g: Game, kbR: NonNullable<ReturnType<typeof kbRules>>, z: number) {
    const ks = kbR.s;
    const gangHolder = ks?.gang?.holder ?? -1;
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    for (const p of g.players) {
      if (p.bankrupt || !p.placed) continue;
      const a = this.actors.get(p.id);
      if (!a?.visible) continue;
      const pills: { lbl: string; bg: number; bd: number; fg: number }[] = [];
      if ((ks?.taxi?.[p.id] ?? 0) > 0) pills.push({ lbl: '計程車', bg: 0xe6ffd23f, bd: 0xff7a4400, fg: 0xff4a2400 });
      if (gangHolder === p.id) pills.push({ lbl: '黑幫附身', bg: 0xe6201828, bd: 0xffffcc44, fg: 0xffffde68 });
      if ((ks?.busy?.[p.id] ?? 0) > 0) pills.push({ lbl: '處理事務中', bg: 0xe6b81c48, bd: 0xffffd880, fg: 0xffffffff });
      if (!pills.length) continue;
      const sx = px0 + ba * a.x + bc * a.y;
      const baseY = py0 + bb * a.x + bd * a.y - 52 * z;
      if (sx < this.viewX - 50 || sx > this.viewX + this.viewW + 50 || baseY < this.viewY - 40 || baseY > SCREEN_H + 20) continue;
      for (let pi = 0; pi < pills.length; pi++) {
        const pl = pills[pi];
        const tw = texts.measure(pl.lbl, 11, 0) + 14;
        const bx = Math.round(sx - tw * 0.5);
        const by = Math.round(baseY - 14 - pi * 20);
        draw.roundRect(bx, by, tw, 18, 9, pl.bg);
        draw.strokeRoundRect(bx, by, tw, 18, 9, 1.3, pl.bd);
        draw.textCenter(pl.lbl, sx, by + 2, 11, pl.fg, 0);
      }
    }
  }

  /** Upstream jiqing.ts:93-97 & jq-street.ts:45-66: 學習班中 head badge + periodic 大喇叭 red broadcast banner. */
  private renderJqHeadBadgesAndTicker(g: Game, jqR: NonNullable<ReturnType<typeof jqRules>>, nowMs: number, z: number) {
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    for (const p of g.players) {
      if (p.bankrupt || !p.placed) continue;
      if (!((jqR.s.study?.[p.id] ?? 0) > 0)) continue;
      const a = this.actors.get(p.id);
      if (!a?.visible) continue;
      const sx = px0 + ba * a.x + bc * a.y;
      const sy = py0 + bb * a.x + bd * a.y - 52 * z;
      if (sx < this.viewX - 50 || sx > this.viewX + this.viewW + 50 || sy < this.viewY - 20 || sy > SCREEN_H + 20) continue;
      const lbl = '學習班中';
      const tw = texts.measure(lbl, 11, 0) + 14;
      const bx = Math.round(sx - tw * 0.5), by = Math.round(sy - 14);
      draw.roundRect(bx, by, tw, 18, 9, 0xe8b81818);
      draw.strokeRoundRect(bx, by, tw, 18, 9, 1.3, 0xffffe680);
      draw.textCenter(lbl, sx, by + 2, 11, 0xfffff2b0, 0);
    }
    // Periodic red loudspeaker announcement strip at bottom-left of map stage (6s visible every 22s)
    if (!this.jqLoudspeakerEnabled) return;
    const cyc = (nowMs * 0.001) % 22;
    if (cyc < 6.5) {
      const idx = Math.floor((nowMs * 0.001) / 22) % JQ_ANNOUNCEMENTS.length;
      const msg = `大喇叭廣播：${JQ_ANNOUNCEMENTS[idx]}`;
      const fade = cyc < 0.4 ? cyc / 0.4 : cyc > 6.0 ? (6.5 - cyc) / 0.5 : 1;
      const aBg = Math.round(215 * fade);
      const aFg = Math.round(255 * fade);
      const bw = Math.min(this.viewW - 44, texts.measure(T(msg), 12, 0) + 32);
      const bx = Math.round(this.viewX + (this.viewW - bw) * 0.5);
      const by = this.viewY + this.viewH - 36;
      draw.roundRect(bx, by, bw, 24, 12, argb(aBg, 168, 22, 18));
      draw.strokeRoundRect(bx, by, bw, 24, 12, 1.4, argb(aFg, 255, 226, 110));
      draw.textFit(T(msg), bx + 12, by + 4, bw - 24, 12, argb(aFg, 255, 246, 198), 0, 'center');
    }
  }

  /** Upstream board-view.ts:2803-2812: Liangshan hero flags on occupied Qingming lands & facilities (h = 92 * z!). */
  private renderQingmingFlags(g: Game, z: number) {
    const tex = bank.pic('maps/remake/qingming/liangshan-flag.png', false);
    if (!tex) return;
    const lotFlag = (g.rules as unknown as { lotFlag?: (ref: number) => boolean } | undefined)?.lotFlag;
    if (typeof lotFlag !== 'function') return;
    const px0 = this.px0, py0 = this.py0;
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const fh = 92 * z;
    const fw = fh * (tex.w * tex.invH);
    const halfW = fw * 0.5;
    const vxMin = this.viewX - 60, vxMax = this.viewX + this.viewW + 60;
    const vyMin = this.viewY - 100, vyMax = SCREEN_H + 60;
    const lands = g.board.lands;
    for (let i = 0; i < lands.length; i++) {
      const l = lands[i];
      if (!lotFlag.call(g.rules, l.id + 2000)) continue;
      const sx = px0 + ba * l.x + bc * l.y;
      const sy = py0 + bb * l.x + bd * l.y;
      if (sx < vxMin || sx > vxMax || sy < vyMin || sy > vyMax) continue;
      draw.quad(tex.id, sx - halfW, sy - fh, fw, fh);
    }
    const facs = g.board.facilities;
    for (let i = 0; i < facs.length; i++) {
      const fa = facs[i];
      if (!lotFlag.call(g.rules, fa.id + 4000)) continue;
      const sx = px0 + ba * fa.x + bc * fa.y;
      const sy = py0 + bb * fa.x + bd * fa.y;
      if (sx < vxMin || sx > vxMax || sy < vyMin || sy > vyMax) continue;
      draw.quad(tex.id, sx - halfW, sy - fh, fw, fh);
    }
  }

  private stampSeaFogPoint(px: number, py: number, openR: number, lo: number, cell: number, N: number) {
    const soft = 64;
    const far = openR + soft + 48;
    const farSq = far * far;
    const q = Math.imul(Math.floor(px / 48) + 9973, 73856093) ^ Math.imul(Math.floor(py / 48) + 7919, 19349663);
    const ph1 = ((q >>> 0) % 628) * 0.01;
    const ph2 = (((q >>> 10) >>> 0) % 628) * 0.01;
    const invCell = 1 / cell;
    const c0 = Math.max(0, Math.floor((px - far - lo) * invCell));
    const c1 = Math.min(N - 1, Math.ceil((px + far - lo) * invCell));
    const r0 = Math.max(0, Math.floor((py - far - lo) * invCell));
    const r1 = Math.min(N - 1, Math.ceil((py + far - lo) * invCell));
    const want = this.seaFogWant;
    const noise = this.seaFogNoise;
    const invSoft = 1 / soft;
    const baseReach = openR + soft;
    let grew = false;
    for (let r = r0; r <= r1; r++) {
      const cy = lo + (r + 0.5) * cell;
      const dy = cy - py;
      const dy2 = dy * dy;
      const rowBase = r * N;
      for (let c = c0; c <= c1; c++) {
        const cx = lo + (c + 0.5) * cell;
        const dx = cx - px;
        const d2 = dx * dx + dy2;
        if (d2 > farSq) continue;
        const idx = rowBase + c;
        if (want[idx] >= 0.999) continue;
        const d = Math.sqrt(d2);
        const ang = Math.atan2(dy, dx);
        const reach = baseReach * (1 + 0.24 * (0.62 * Math.sin(2 * ang + ph1) + 0.38 * Math.sin(5 * ang + ph2)));
        let v = (reach - d + (noise[idx] - 0.5) * 34) * invSoft;
        if (v <= want[idx]) continue;
        if (v > 1) v = 1;
        want[idx] = v;
        grew = true;
      }
    }
    if (grew) this.seaFogOpening = true;
  }

  private renderSeaFog(nowMs: number) {
    const g = this.game;
    const b = this.art.board;
    const ws = this.art.ground.worldSize || 2304;
    const pad = 220;
    const lo = -pad;
    const span = ws + pad * 2;
    const N = this.seaFogN;
    const cell = span / N;

    type SeaRuleLike = {
      sea?: {
        s?: { fogLog?: number[]; lit?: string[] };
        regionOf?: Map<number, string>;
      } | null;
    };
    const sea = (g.rules as unknown as SeaRuleLike | undefined)?.sea;
    const fogLog = sea?.s?.fogLog ?? [];
    const lit = sea?.s?.lit ?? [];
    const regionOf = sea?.regionOf;

    // 1. Incrementally stamp ONLY newly visited fogLog nodes & newly lit regions (O(1) per step instead of O(512*100)!)
    if (fogLog.length < this.seaFogLogDone || lit.length < this.seaFogLitDone) {
      this.seaFogWant.fill(0);
      this.seaFogOpen.fill(0);
      this.seaSeenIds.clear();
      this.seaFogLogDone = 0;
      this.seaFogLitDone = 0;
      this.seaFogFirstSync = true;
      this.seaShipPrevN = 0;
    }
    if (fogLog.length > this.seaFogLogDone) {
      for (let i = this.seaFogLogDone; i < fogLog.length; i++) {
        const nid = fogLog[i];
        if (!nid || this.seaSeenIds.has(nid)) continue;
        const n = nodeById(b, nid);
        if (n) {
          this.seaSeenIds.add(nid);
          this.stampSeaFogPoint(n.x, n.y, 148, lo, cell, N);
        }
      }
      this.seaFogLogDone = fogLog.length;
    }
    if (lit.length > this.seaFogLitDone && regionOf) {
      this.seaLitSet.clear();
      for (let i = this.seaFogLitDone; i < lit.length; i++) this.seaLitSet.add(lit[i]);
      for (let i = 0; i < b.nodes.length; i++) {
        const n = b.nodes[i];
        const r = regionOf.get(n.id);
        if (r && this.seaLitSet.has(r)) {
          this.stampSeaFogPoint(n.x, n.y, 336, lo, cell, N);
        }
      }
      this.seaFogLitDone = lit.length;
    }

    // 2. Incrementally stamp ONLY ships whose quantized 24px cell changed (zero shipSig string alloc!)
    let nShips = 0;
    const shX = this.seaShipX;
    const shY = this.seaShipY;
    const prevQ = this.seaShipPrevQ;
    for (let i = 0; i < g.players.length; i++) {
      const p = g.players[i];
      if (!p.bankrupt && p.placed) {
        const ac = this.actors.get(p.id);
        const pos = ac?.visible ? this.atActor(ac) : nodeById(b, p.node);
        if (pos && nShips < 16) {
          shX[nShips] = pos.x;
          shY[nShips] = pos.y;
          const qx = Math.round(pos.x / 24);
          const qy = Math.round(pos.y / 24);
          if (nShips >= this.seaShipPrevN || prevQ[nShips * 2] !== qx || prevQ[nShips * 2 + 1] !== qy) {
            prevQ[nShips * 2] = qx;
            prevQ[nShips * 2 + 1] = qy;
            this.stampSeaFogPoint(pos.x, pos.y, 164, lo, cell, N);
          }
          nShips++;
        }
      }
    }
    this.seaShipPrevN = nShips;

    if (this.seaFogFirstSync) {
      this.seaFogOpen.set(this.seaFogWant);
      this.seaFogFirstSync = false;
      this.seaFogOpening = false;
    } else if (this.seaFogOpening) {
      // Smoothly part newly-explored clouds over ~0.4s, then early-out once converged!
      let stillOpening = false;
      const open = this.seaFogOpen;
      const want = this.seaFogWant;
      const noise = this.seaFogNoise;
      for (let i = 0; i < open.length; i++) {
        const w = want[i];
        if (open[i] < w) {
          const nv = open[i] + 0.045 + 0.03 * noise[i];
          if (nv < w) {
            open[i] = nv;
            stillOpening = true;
          } else {
            open[i] = w;
          }
        }
      }
      this.seaFogOpening = stillOpening;
    }

    // 3. Inline zero-alloc 4-corner inverse projection for visible fog grid window
    const z = this.zoom;
    const vx0 = this.viewX;
    const vx1 = this.viewX + this.viewW;
    const vy0 = this.viewY;
    const vy1 = this.viewY + this.viewH;
    const margin = cell * 1.45 * z;
    const a = this.ba, bb = this.bb, c = this.bc, d = this.bd;
    const invDet = 1 / (a * d - bb * c || 1);
    const ox = this.ox, oy = this.oy, camX = this.cam.x, camY = this.cam.y;
    const u0 = vx0 - margin - ox, u1 = vx1 + margin - ox;
    const v0 = vy0 - margin - oy, v1 = vy1 + margin - oy;
    const x00 = camX + (d * u0 - c * v0) * invDet, y00 = camY + (-bb * u0 + a * v0) * invDet;
    const x10 = camX + (d * u1 - c * v0) * invDet, y10 = camY + (-bb * u1 + a * v0) * invDet;
    const x01 = camX + (d * u0 - c * v1) * invDet, y01 = camY + (-bb * u0 + a * v1) * invDet;
    const x11 = camX + (d * u1 - c * v1) * invDet, y11 = camY + (-bb * u1 + a * v1) * invDet;
    const wxMin = Math.min(x00, x10, x01, x11);
    const wxMax = Math.max(x00, x10, x01, x11);
    const wyMin = Math.min(y00, y10, y01, y11);
    const wyMax = Math.max(y00, y10, y01, y11);
    const invCell = 1 / cell;
    const rMin = Math.max(0, Math.floor((wyMin - lo) * invCell) - 1);
    const rMax = Math.min(N - 1, Math.ceil((wyMax - lo) * invCell) + 1);
    const cMin = Math.max(0, Math.floor((wxMin - lo) * invCell) - 1);
    const cMax = Math.min(N - 1, Math.ceil((wxMax - lo) * invCell) + 1);
    const t = nowMs * 0.00032;

    let nVis = 0;
    const visX = this.seaVisX;
    const visY = this.seaVisY;
    const visRad = this.seaVisRad;
    const visBuck = this.seaVisBuck;
    const jitterSpan = cell * 0.45;
    const cloudSpan = 1.12;
    const px0 = this.px0, py0 = this.py0;
    const open = this.seaFogOpen;
    const noise = this.seaFogNoise;
    const baseRadZ = cell * 0.96 * z * cloudSpan;
    for (let r = rMin; r <= rMax; r++) {
      const baseWy = lo + (r + 0.5) * cell;
      const rowBase = r * N;
      for (let col = cMin; col <= cMax; col++) {
        const idx = rowBase + col;
        const fog = 1 - open[idx];
        if (fog <= 0.08) continue;
        const h = noise[idx];
        const jx = (h - 0.5) * jitterSpan + Math.sin(t + h * 12.56) * 14;
        const jy = (((h * 7.31) % 1) - 0.5) * jitterSpan + Math.cos(t * 0.8 + h * 9.42) * 9;
        const wx = lo + (col + 0.5) * cell + jx;
        const wy = baseWy + jy;
        const sx = px0 + a * wx + c * wy;
        const sy = py0 + bb * wx + d * wy;
        const drawR = baseRadZ * (0.92 + h * 0.36);
        if (sx + drawR <= vx0 || sx - drawR >= vx1 || sy + drawR <= vy0 || sy - drawR >= vy1) continue;
        if (nVis < 256) {
          visX[nVis] = sx;
          visY[nVis] = sy;
          visRad[nVis] = drawR;
          const fClamped = fog >= 0.89 ? 1 : fog * 1.12;
          visBuck[nVis] = fClamped >= 0.87 ? 3 : fClamped >= 0.62 ? 2 : fClamped >= 0.37 ? 1 : 0;
          nVis++;
        }
      }
    }
    if (nVis === 0) return;

    const BUCK_ALPHA = [64, 128, 192, 255];
    const cloudTex = draw.skins.seaCloud;
    if (cloudTex > 0 && cloudTex !== draw.skins.softGlow) {
      // Single-pass pre-composited top-lit billowing cloud puffs (max 4 GXM draws total!)
      for (let bk = 0; bk < 4; bk++) {
        const tint = (BUCK_ALPHA[bk] << 24) | 0x00ffffff;
        for (let i = 0; i < nVis; i++) {
          if (visBuck[i] !== bk) continue;
          const dr = visRad[i];
          draw.quad(cloudTex, visX[i] - dr, visY[i] - dr, dr * 2, dr * 2, 0, 0, 1, 1, tint, false);
        }
      }
      return;
    }

    // Fallback when running without prebaked seaCloud skin
    const BUCK_SCALE = [0.25, 0.5, 0.75, 1.0];
    for (let bk = 0; bk < 4; bk++) {
      const aBody = Math.round(BUCK_SCALE[bk] * 238);
      for (let i = 0; i < nVis; i++) {
        if (visBuck[i] !== bk) continue;
        draw.softGlowCircle(visX[i], visY[i], visRad[i], 0xe8f2fe, aBody, false);
      }
    }
  }

  private renderFacilityTags() {
    const facs = this.game.board.facilities;
    const pool = this.facTagPool;
    let nTags = 0;
    for (let i = 0; i < facs.length; i++) {
      const f = facs[i];
      if (!f.tag) continue;
      const qx = this.projX(f.x, f.y);
      const qy = this.projY(f.x, f.y);
      if (qx < -60 || qx > SCREEN_W + 60 || qy < -20 || qy > SCREEN_H + 40) continue;
      const tw = texts.measure(f.tag, 12, 1) + 14;
      const y0 = qy - 38 * this.zoom - 20;
      if (nTags < pool.length) {
        const e = pool[nTags];
        e.tag = f.tag; e.qx = qx; e.y0 = y0; e.tw = tw;
      } else {
        pool.push({ tag: f.tag, qx, y0, tw });
      }
      nTags++;
    }
    if (nTags === 0) return;
    // Insertion sort on active slice [0..nTags) (zero array allocation, nTags <= ~12!)
    for (let i = 1; i < nTags; i++) {
      const cur = pool[i];
      let j = i - 1;
      while (j >= 0 && pool[j].y0 > cur.y0) {
        pool[j + 1] = pool[j];
        j--;
      }
      pool[j + 1] = cur;
    }
    for (let i = 1; i < nTags; i++) {
      const cur = pool[i];
      for (let j = 0; j < i; j++) {
        const prev = pool[j];
        if (Math.abs(cur.qx - prev.qx) < (cur.tw + prev.tw) * 0.5 + 4 && Math.abs(cur.y0 - prev.y0) < 22) {
          cur.y0 = prev.y0 - 22;
        }
      }
    }
    const bg = argb(230, 16, 34, 68);
    const bd = argb(240, 255, 215, 106);
    for (let i = 0; i < nTags; i++) {
      const t = pool[i];
      draw.panel(t.qx - t.tw * 0.5, t.y0, t.tw, 20, { bg, border: bd, shadow: false, borderWidth: 1.5 });
    }
    for (let i = 0; i < nTags; i++) {
      draw.textCenter(pool[i].tag, pool[i].qx, pool[i].y0 + 2, 12, 0xffffe9a8, 1);
    }
  }

  private renderBombCounts() {
    const slots = this.game.objects?.slots ?? [];
    for (const o of slots) {
      if (o.type !== 18 || !o.owner) continue;
      const pl = this.game.players[o.owner - 1];
      const a = pl && this.actors.get(pl.id);
      if (!a?.visible) continue;
      const w = this.atActor(a);
      const q = this.project(w.x, w.y);
      const life = (o as { life?: number }).life ?? 0;
      draw.panel(q.x - 14, q.y - 68 * this.zoom, 28, 20, {
        bg: argb(225, 150, 22, 22),
        border: argb(255, 255, 216, 96),
        shadow: false,
        borderWidth: 1.5,
      });
      draw.textCenter(String(life), q.x, q.y - 68 * this.zoom + 2, 12, 0xffffffff, 1, false);
    }
  }

  private getMarkSpots(): { x: number; y: number; r: number; up: number }[] {
    const b = this.game.board;
    const out: { x: number; y: number; r: number; up: number }[] = [];
    for (const ref of this.marks) {
      const l = ref > 2000 && ref < 4000 ? b.lands[ref - 2001] : undefined;
      const f = ref > 4000 && ref < 6000 ? b.facilities[ref - 4001] : undefined;
      if (l) out.push({ x: l.x, y: l.y, r: 30, up: 38 + 12 * Math.min(5, l.level) });
      else if (f) out.push({ x: f.x, y: f.y, r: 50, up: f.level ? 105 : 42 });
    }
    for (const id of this.markNodes) {
      const n = nodeById(b, id);
      if (n) out.push({ x: n.x, y: n.y, r: 32, up: 72 });
    }
    return out;
  }

  private renderMarkPointers(nowMs: number) {
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 210);
    const z = this.zoom;
    for (const sp of this.getMarkSpots()) {
      const q = this.project(sp.x, sp.y);
      if (q.x < -80 || q.x > SCREEN_W + 80 || q.y < -120 || q.y > SCREEN_H + 80) continue;
      const y = q.y - (sp.up + 8 * pulse) * z;
      draw.triIcon(q.x, y + 7 * z, Math.max(10, 17 * z), 'down', argb(248, 255, 214, 40));
    }
  }

  private renderPicker(nowMs: number) {
    const pk = this.picking!;
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 200);
    const z = this.zoom;

    for (let i = 0; i < pk.spots.length; i++) {
      const s = pk.spots[i];
      const pos = this.spotPos(s);
      if (!pos) continue;
      const q = this.project(pos.x, pos.y);
      if (pk.onScreen && (q.x < 16 || q.x > SCREEN_W - 16 || q.y < 40 || q.y > SCREEN_H - 44)) continue;

      const isSel = i === pk.selectedIdx;
      const baseR = s.at === 'plot' ? 32 : s.at === 'actor' ? 22 : 17;
      const rz = Math.max(14, (baseR + (isSel ? 7 : 3) * pulse) * z);
      const fillCol = isSel ? argb(135, 255, 232, 64) : argb(72, 255, 236, 96);
      const rimCol = isSel ? argb(255, 255, 250, 180) : argb(190, 255, 224, 96);
      draw.fillEllipse(q.x, q.y, rz, rz * K, fillCol);
      draw.strokeEllipse(q.x, q.y, rz, rz * K, isSel ? 3 : 2, rimCol);

      if (isSel || s.at === 'actor') {
        const py = q.y - ((s.at === 'actor' ? 68 : 42) + 7 * pulse) * z;
        draw.triIcon(
          q.x,
          py + 6.5 * z,
          Math.max(10, 16 * z),
          'down',
          isSel ? argb(255, 255, 196, 24) : argb(220, 255, 232, 88),
        );
      }
    }

    // Upstream .pick-hint (style.css:816-820): compact translucent golden pill at top-left so board stays fully open!
    const curSpot = pk.spots[pk.selectedIdx];
    const bannerTxt = `${T(pk.title)}：${T(curSpot?.label ?? '')}`;
    const txtW = texts.measure(bannerTxt, 15, 0, false);
    const cancelW = pk.cancellable ? 72 : 0;
    const bw = Math.min(this.viewW - 20, txtW + 30 + (cancelW ? cancelW + 8 : 0));
    const bx = this.viewX + 10;
    const by = this.viewY + 8;
    const bh = 36;
    draw.roundRect(bx, by + 3, bw, bh, 18, argb(195, 196, 122, 0));
    draw.roundRect(bx, by, bw, bh, 18, argb(235, 255, 255, 255));
    draw.roundRectGradV(bx + 2, by + 2, bw - 4, bh - 4, 16, argb(228, 255, 240, 122), argb(228, 255, 191, 46));
    draw.text(bannerTxt, bx + 14, by + 8, 15, 0xff5a2d00, 0, false);

    if (pk.cancellable) {
      const cx = bx + bw - cancelW - 5;
      const cy = by + 4;
      this.pickCancelRect = { x: cx, y: cy, w: cancelW, h: 28 };
      draw.candyButton(cx, cy, cancelW, 28, '取消', 'no', { px: 12 });
    } else {
      this.pickCancelRect = null;
    }
  }

  private renderDice(nowMs: number) {
    const d = this.diceAnim!;
    if (d.stage === 'throw' || d.waitReady) return;
    // Always project from frozen throw-time world coords (d.wx, d.wy, d.dir) — NEVER chase a walking actor!
    const q = this.project(d.wx, d.wy);
    const sd = screenDir(d.dir, this.rot);
    const [tx, ty] = DICE_T[sd];
    const ox = 136 + tx - 220;
    const oy = 48 + ty - 260;
    const z = this.zoom * DICE_SCALE;
    const ROW2: [number, number] = [24, 66];
    let col = 0xffffffff;
    if (d.fadeStartMs !== undefined) {
      const a = Math.round(Math.max(0, 1 - (nowMs - d.fadeStartMs) / 140) * 255);
      if (a <= 4) return;
      col = argb(a, 255, 255, 255);
    }

    if (d.stage === 'tumble') {
      const res1 = 3 + Math.min(3, d.values.length);
      const cnt1 = bank.frameCount('Panel', res1) || 1;
      const k = Math.max(0, Math.min(0.999, d.playMs / Math.max(1, d.durMs)));
      const fIdx = Math.floor(k * cnt1);
      bank.drawSprite('Panel', res1, fIdx, q.x + ox * z, q.y + oy * z, z, col);
      if (d.values.length > 3) {
        const res2 = 3 + Math.min(2, d.values.length - 3);
        const cnt2 = bank.frameCount('Panel', res2) || 1;
        bank.drawSprite('Panel', res2, Math.min(cnt2 - 1, fIdx), q.x + (ox + ROW2[0]) * z, q.y + (oy + ROW2[1]) * z, z, col);
      }
    } else if (d.stage === 'faces') {
      d.values.forEach((v, i) => {
        const dx = 85 + (i >= 3 ? ROW2[0] : 0);
        const dy = 145 + (i >= 3 ? ROW2[1] : 0);
        bank.drawSprite('Panel', 3, (i % 3) * 6 + (v - 1), q.x + (ox + dx) * z, q.y + (oy + dy) * z, z, col);
      });
    }
  }

  private renderStepsLeft() {
    const digits = String(this.stepsLeft ?? 0);
    const z = this.zoom;
    const y = Math.min(this.viewY + this.viewH - 42, this.viewY + this.viewH * this.fy + 118 * z);
    for (let i = 0; i < digits.length; i++) {
      const ch = Number(digits[i]);
      const x = this.viewX + this.viewW * 0.5 + (22 - digits.length * 22 + 44 * i) * z;
      bank.drawSprite('Data', 517, 8 + ch, x, y, z * 0.9);
    }
  }

  invalidateWeather(snap = true) {
    this.wxCacheDate = -1;
    this.wxConverged = false;
    if (snap) this.wxSnapNext = true;
  }

  private initWeatherPools() {
    this.wxInit = true;
    if (!this.wxListenerSet) {
      this.wxListenerSet = true;
      onWeatherMode(() => this.invalidateWeather(true));
    }
    for (let i = 0; i < this.wxRainX.length; i++) {
      this.wxRainX[i] = Math.random() * this.viewW;
      this.wxRainY[i] = Math.random() * this.viewH;
      this.wxRainLen[i] = 11 + Math.random() * 15;
    }
    for (let i = 0; i < this.wxSplashX.length; i++) {
      this.wxSplashX[i] = Math.random() * this.viewW;
      this.wxSplashY[i] = Math.random() * this.viewH;
      this.wxSplashT[i] = Math.random();
    }
    for (let i = 0; i < this.wxSnowX.length; i++) {
      this.wxSnowX[i] = Math.random() * this.viewW;
      this.wxSnowY[i] = Math.random() * this.viewH;
      this.wxSnowR[i] = 2.0 + Math.random() * 2.6;
      this.wxSnowPh[i] = Math.random() * Math.PI * 2;
    }
    this.wxSoftSeeded = false;
  }

  private spawnSoftBank(pool: Float32Array, i: number, count: number, cx: number, cy: number, reach: number, edge: boolean, wind: number) {
    const o = i * 4;
    if (edge) {
      const a = wind + Math.PI + (Math.random() - 0.5) * 1.35;
      pool[o] = cx + Math.cos(a) * reach;
      pool[o + 1] = cy + Math.sin(a) * reach;
    } else {
      // Stratified placement: guarantee rich coverage inside the visible viewport + surrounding rim after any camera jump!
      const inner = i < Math.ceil(count * 0.62);
      const frac = inner ? 0.12 + ((i + Math.random() * 0.7) / Math.max(1, Math.ceil(count * 0.62))) * 0.42 : 0.54 + Math.random() * 0.34;
      const a = ((i * 2.399963) + (Math.random() - 0.5) * 0.65) % (Math.PI * 2); // golden-angle spread -> zero clumping!
      pool[o] = cx + Math.cos(a) * reach * frac;
      pool[o + 1] = cy + Math.sin(a) * reach * frac;
    }
    pool[o + 2] = 0.78 + Math.random() * 0.54;
    pool[o + 3] = Math.random() * Math.PI * 2;
  }

  private ensureSoftBanks(wind: number): { cx: number; cy: number; reach: number; camJump: boolean } {
    const centre = this.unproject(this.viewX + this.viewW * 0.5, this.viewY + this.viewH * 0.5);
    const reach = (Math.max(this.viewW, this.viewH) / Math.max(0.4, this.zoom) / S) * 0.68 + 320;
    const camJump =
      !Number.isFinite(this.wxWorldCx) ||
      Math.hypot(centre.x - this.wxWorldCx, centre.y - this.wxWorldCy) > reach * 0.30;
    this.wxWorldCx = centre.x;
    this.wxWorldCy = centre.y;
    if (!this.wxSoftSeeded) {
      this.wxSoftSeeded = true;
      for (let i = 0; i < 7; i++) this.spawnSoftBank(this.wxClouds, i, 7, centre.x, centre.y, reach, false, wind);
      for (let i = 0; i < 8; i++) this.spawnSoftBank(this.wxFog, i, 8, centre.x, centre.y, reach, false, wind);
    }
    return { cx: centre.x, cy: centre.y, reach, camJump };
  }

  private cachedWeather(): ReturnType<typeof todayWeather> | null {
    const g = this.game;
    const d = g.date;
    const m = g.settings.mapId;
    const s = g.settings.seed;
    if (d !== this.wxCacheDate || m !== this.wxCacheMap || s !== this.wxCacheSeed) {
      this.wxCacheDate = d;
      this.wxCacheMap = m;
      this.wxCacheSeed = s;
      this.wxBright = climateOf(m) === 'sapporo';
      this.wxNight = m === 106 || m === 109;
      this.wxCacheVal = todayWeather(g);
      this.wxTarget = wxLookOf(this.wxCacheVal, this.wxBright, this.wxNight);
      if (this.wxSnapNext) {
        this.wxNow = { ...this.wxTarget };
        this.wxSnapNext = false;
        this.wxConverged = true;
      } else {
        this.wxConverged = false;
      }
      if (this.wxCacheVal) this.wxNextBolt = 0;
    }
    return this.wxCacheVal;
  }

  private triggerLightningBolt(nowMs: number, forceBolt = false) {
    this.wxFlashAt = nowMs;
    const near = forceBolt ? 0.9 : Math.random();
    if (near > 0.35) {
      const B = this.wxBolt;
      const n = 12;
      let x = this.viewX + this.viewW * (0.16 + Math.random() * 0.68);
      let y = this.viewY - 8;
      const endY = this.viewY + this.viewH * (0.36 + Math.random() * 0.32);
      const step = (endY - y) / (n - 1);
      for (let i = 0; i < n; i++) {
        B[i * 2] = x;
        B[i * 2 + 1] = y;
        x += (Math.random() - 0.5) * 32;
        y += step * (0.72 + Math.random() * 0.56);
      }
      this.wxBoltN = n;
      this.wxBoltAt = nowMs;
    }
  }

  private updateWeatherFx(dtMs: number, nowMs: number, audioScale = 1.0) {
    if (!this.wxInit) this.initWeatherPools();
    const wx = this.cachedWeather();
    const dt = Math.min(0.08, dtMs / 1000);
    const L = this.wxNow;
    if (!this.wxConverged) {
      // Smooth day-to-day easing (~2.2s full transition, matching upstream weather-fx.ts:352)
      const easeK = 1 - Math.exp(-dt / 0.85);
      const T = this.wxTarget;
      let done = true;
      for (let i = 0; i < WX_KEYS.length; i++) {
        const key = WX_KEYS[i];
        const v = L[key] + (T[key] - L[key]) * easeK;
        if (Math.abs(v - T[key]) < 1e-4) {
          L[key] = T[key];
        } else {
          L[key] = v;
          done = false;
        }
      }
      this.wxConverged = done;
    }

    // Screen-space camera displacement (zero-alloc scalar projection!)
    this.syncBasis();
    const refX = this.projX(1152, 1152);
    const refY = this.projY(1152, 1152);
    let mx = 0;
    let my = 0;
    if (Number.isFinite(this.wxCamProjX)) {
      mx = refX - this.wxCamProjX;
      my = refY - this.wxCamProjY;
      if (Math.abs(mx) > 220 || Math.abs(my) > 220) {
        mx = 0;
        my = 0;
      }
    }
    this.wxCamProjX = refX;
    this.wxCamProjY = refY;

    let thunderHit = false;
    const wind = wx?.wind ?? 0.35;

    if (!this.wxCovered) {
      // 1. World-space drifting clouds & fog banks (wrap inside viewport on camera jump so switching characters NEVER loses fog/clouds!)
      if (L.cloud > 0.004 || L.fog > 0.004) {
        const { cx, cy, reach, camJump } = this.ensureSoftBanks(wind);
        const drift = Math.max(6, L.drift) * dt;
        const vx = Math.cos(wind) * drift;
        const vy = Math.sin(wind) * drift;
        if (L.cloud > 0.004) {
          for (let i = 0; i < 7; i++) {
            const o = i * 4;
            this.wxClouds[o] += vx;
            this.wxClouds[o + 1] += vy;
            const dist = Math.hypot(this.wxClouds[o] - cx, this.wxClouds[o + 1] - cy);
            if (dist > reach) {
              const respawnEdge = !camJump && dist < reach * 1.15;
              this.spawnSoftBank(this.wxClouds, i, 7, cx, cy, reach * 0.92, respawnEdge, wind);
            }
          }
        }
        if (L.fog > 0.004) {
          const fvx = vx * 0.85;
          const fvy = vy * 0.85;
          for (let i = 0; i < 8; i++) {
            const o = i * 4;
            this.wxFog[o] += fvx;
            this.wxFog[o + 1] += fvy;
            const dist = Math.hypot(this.wxFog[o] - cx, this.wxFog[o + 1] - cy);
            if (dist > reach) {
              const respawnEdge = !camJump && dist < reach * 1.15;
              this.spawnSoftBank(this.wxFog, i, 8, cx, cy, reach * 0.92, respawnEdge, wind);
            }
          }
        }
      }

      // 2. Rain streaks & splashes
      if (L.rain > 0.005) {
        const vy = 440 + 230 * L.rain;
        const vx = vy * L.slant;
        const rx = this.wxRainX;
        const ry = this.wxRainY;
        for (let i = 0; i < rx.length; i++) {
          const depthMul = (i & 1) === 0 ? 0.78 : 1.12;
          rx[i] += vx * depthMul * dt + mx;
          ry[i] += vy * depthMul * dt + my;
          if (ry[i] > this.viewH + 22) {
            ry[i] -= this.viewH + 34;
            rx[i] = Math.random() * this.viewW;
          } else if (ry[i] < -26) {
            ry[i] += this.viewH + 34;
          }
          if (rx[i] < -30) rx[i] += this.viewW + 60;
          else if (rx[i] > this.viewW + 30) rx[i] -= this.viewW + 60;
        }
        const spX = this.wxSplashX;
        const spY = this.wxSplashY;
        const spT = this.wxSplashT;
        for (let i = 0; i < spT.length; i++) {
          spX[i] += mx;
          spY[i] += my;
          spT[i] += dt * 3.2;
          if (spT[i] >= 1 || spX[i] < 0 || spX[i] > this.viewW || spY[i] < 0 || spY[i] > this.viewH) {
            spT[i] = spT[i] >= 1 ? spT[i] - 1 : Math.random() * 0.35;
            spX[i] = Math.random() * this.viewW;
            spY[i] = 24 + Math.random() * (this.viewH - 36);
          }
        }
      }

      // 3. Snowflakes
      if (L.snow > 0.005) {
        const vy = 38 + 38 * L.snow;
        const vx = L.slant * 40;
        const snX = this.wxSnowX;
        const snY = this.wxSnowY;
        const snR = this.wxSnowR;
        const snPh = this.wxSnowPh;
        for (let i = 0; i < snX.length; i++) {
          snPh[i] += dt * 1.9;
          snX[i] += (vx + Math.sin(snPh[i]) * 18) * dt + mx;
          snY[i] += vy * (0.75 + snR[i] * 0.14) * dt + my;
          if (snY[i] > this.viewH + 10) {
            snY[i] = -8;
            snX[i] = Math.random() * this.viewW;
          } else if (snY[i] < -16) {
            snY[i] += this.viewH + 20;
          }
          if (snX[i] < -12) snX[i] += this.viewW + 24;
          else if (snX[i] > this.viewW + 12) snX[i] -= this.viewW + 24;
        }
      }

      // 4. Lightning scheduler (storm & typhoon: jagged bolt + double-flicker flash + thunder!)
      if (L.bolts > 0.2) {
        if (!this.wxNextBolt) {
          this.wxNextBolt = nowMs + 1600 + Math.random() * 3400;
        }
        if (nowMs >= this.wxNextBolt) {
          this.triggerLightningBolt(nowMs);
          thunderHit = true;
          this.wxNextBolt = nowMs + (60000 / L.bolts) * (0.45 + Math.random() * 1.1);
        }
      } else {
        this.wxNextBolt = 0;
      }
    }

    if (this.weatherAudioEnabled) {
      audio.setWeather(L.patter * audioScale, L.gust * audioScale, thunderHit && audioScale > 0.4);
    } else {
      audio.setWeather(0, 0, false);
    }
  }

  private renderWeatherFx(nowMs: number) {
    if (!this.wxInit) this.initWeatherPools();
    const wx = this.cachedWeather();
    const L = this.wxNow;
    const x0 = this.viewX;
    const y0 = this.viewY;
    const w = this.viewW;
    const h = this.viewH;

    // 1. Ambient atmospheric tint + color-shader upper sky washes batched together (1 color GXM draw!)
    if (L.a > 0.004) {
      draw.rect(x0, y0, w, h, argb(Math.round(Math.min(1, L.a) * 255), Math.round(L.r), Math.round(L.g), Math.round(L.b)));
    }
    if (L.warm > 0.01) {
      draw.gradRectV(x0, y0, w, 130, argb(Math.round(Math.min(1, L.warm) * 26), 255, 222, 128), argb(0, 255, 210, 100), 8);
    }
    if (L.overcast > 0.01) {
      draw.gradRectV(x0, y0, w, 118, argb(Math.round(Math.min(1, L.overcast) * 34), 210, 224, 240), argb(0, 184, 202, 224), 6);
    }
    if (L.sheen > 0.01) {
      draw.gradRectV(x0, y0, w, 98, argb(Math.round(Math.min(1, L.sheen) * 38), 185, 210, 245), argb(0, 160, 185, 230), 6);
    }

    // 2. Sunny warm top-left sunlight beam (UV-clipped strictly to stage [x0..x0+w, y0..y0+h] -> 0 HUD overdraw!)
    const x1 = x0 + w;
    const y1 = y0 + h;
    if (L.warm > 0.01) {
      const glowA = Math.round(Math.min(1, L.warm) * 46);
      if (glowA > 2 && draw.skins.softGlow > 0) {
        const sr = Math.max(w, h) * 0.56;
        const scx = x0 + w * 0.08;
        const scy = y0 - h * 0.08;
        draw.quadClipped(draw.skins.softGlow, scx - sr, scy - sr, sr * 2, sr * 2, x0, y0, x1, y1, rgb(0xffd670, glowA), false);
      }
    }

    const cloudTex = draw.skins.cloudPuff > 0 ? draw.skins.cloudPuff : draw.skins.softGlow;
    const wind = wx?.wind ?? 0.35;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;
    const z = this.zoom;

    // 5. World-space drifting cloud shadows + overcast cumulus puffs using baked 1-quad multi-lobe cloudPuff!
    // UV-clipped strictly to [x0..x1, y0..y1] -> cuts SGX543 overdraw by ~75% (from 2.6Mpx -> ~0.6Mpx) with fluffier clouds!
    if (L.cloud > 0.005 && cloudTex > 0) {
      this.ensureSoftBanks(wind);
      const nClouds = Math.min(5, Math.max(1, Math.ceil(L.clouds * 0.8)));
      const isStormy = L.rain > 0.25;
      const aMain = Math.round(Math.min(116, L.cloud * 255 * (isStormy ? 1.55 : 1.72)));
      const cr = isStormy ? 14 : 22;
      const cg = isStormy ? 20 : 36;
      const cb = isStormy ? 36 : 62;
      const colMain = argb(aMain, cr, cg, cb);
      const cld = this.wxClouds;
      // Pass 0: Ground dappled cloud shadows (1 tight UV-clipped multi-lobe quad per cloud -> 1 GXM draw!)
      for (let i = 0; i < nClouds; i++) {
        const o = i * 4;
        const cxw = cld[o], cyw = cld[o + 1];
        const rx = 205 * cld[o + 2] * z * S;
        const ry = rx * 0.58;
        const sx = px0 + ba * cxw + bc * cyw + 18 * z;
        const sy = py0 + bb * cxw + bd * cyw + 14 * z;
        draw.quadClipped(cloudTex, sx - rx, sy - ry, rx * 2, ry * 2, x0, y0, x1, y1, colMain, false);
      }
      // Pass 1 (多雲 overcast): translucent floating white-silver cumulus clouds (1 quad per cloud -> 1 GXM draw!)
      if (L.overcast > 0.02) {
        const aPuff = Math.round(Math.min(114, L.overcast * 102));
        const colPuff = argb(aPuff, 240, 246, 255);
        for (let i = 0; i < nClouds; i++) {
          const o = i * 4;
          const cxw = cld[o], cyw = cld[o + 1];
          const rx = 165 * cld[o + 2] * z * S;
          const ry = rx * 0.56;
          const cxp = px0 + ba * cxw + bc * cyw - 34 * z;
          const cyp = py0 + bb * cxw + bd * cyw - 32 * z;
          draw.quadClipped(cloudTex, cxp - rx, cyp - ry, rx * 2, ry * 2, x0, y0, x1, y1, colPuff, false);
        }
      }
    }

    // 6. World-space breathing fog banks (fog) — 1 tight UV-clipped multi-lobe quad per bank (1 GXM draw!)
    if (L.fog > 0.005 && cloudTex > 0) {
      this.ensureSoftBanks(wind);
      const avgBreath = 0.76 + 0.20 * Math.sin(nowMs / 2400);
      const aMain = Math.round(Math.min(96, L.fog * avgBreath * 94));
      const colMain = argb(aMain, 238, 246, 254);
      const fog = this.wxFog;
      for (let i = 0; i < 6; i++) {
        const o = i * 4;
        const fxw = fog[o], fyw = fog[o + 1];
        const qx = px0 + ba * fxw + bc * fyw;
        const qy = py0 + bb * fxw + bd * fyw;
        const rx = 230 * fog[o + 2] * z * S;
        const ry = rx * 0.58;
        draw.quadClipped(cloudTex, qx - rx, qy - ry, rx * 2, ry * 2, x0, y0, x1, y1, colMain, false);
      }
    }

    // 7. 2-depth slanted rain streaks & landing splashes (Sapporo bright-ground dark blue-grey contrast!)
    if (L.rain > 0.005) {
      const nDrops = Math.min(this.wxRainX.length, Math.max(18, Math.round(28 + 68 * L.rain)));
      const sx = L.slant;
      const lineTex = draw.skins.line;
      const invHyp = 1 / Math.hypot(sx, 1);
      const rxArr = this.wxRainX;
      const ryArr = this.wxRainY;
      const rlArr = this.wxRainLen;
      const rr = this.wxBright ? 68 : 214;
      const rg = this.wxBright ? 96 : 234;
      const rb = this.wxBright ? 138 : 255;

      // Pass 0: far thin drops; Pass 1: near bright drops -> 2 GXM draws total (direct buffer emit)!
      for (let layer = 0; layer < 2; layer++) {
        const half = layer === 0 ? 0.85 : 1.30;
        const lenScale = (layer === 0 ? 0.78 : 1.18) * (0.85 + 0.30 * L.rain);
        const dropA = Math.round(Math.min(1, L.rain * 1.25) * (layer === 0 ? 115 : 185));
        const dropCol = argb(dropA, rr, rg, rb);
        const nx = -invHyp * half;
        const ny = sx * invHyp * half;
        if (lineTex > 0) {
          draw.rainStreaks(lineTex, x0, y0, rxArr, ryArr, rlArr, nDrops, layer, sx, lenScale, nx, ny, dropCol);
        } else {
          for (let i = layer; i < nDrops; i += 2) {
            const px = x0 + rxArr[i];
            const py = y0 + ryArr[i];
            const len = rlArr[i] * lenScale;
            draw.line(px, py, px + len * sx, py + len, half * 1.1, dropCol);
          }
        }
      }

      // Quantized 4-tier landing splash ripples
      const nSplashes = Math.min(this.wxSplashT.length, Math.round(8 + 10 * L.rain));
      const spX = this.wxSplashX;
      const spY = this.wxSplashY;
      const spT = this.wxSplashT;
      for (let bk = 0; bk < 4; bk++) {
        const a = Math.round((1 - (bk + 0.5) * 0.25) * 120 * Math.min(1, L.rain * 1.3));
        const col = argb(a, this.wxBright ? 70 : 224, this.wxBright ? 98 : 242, this.wxBright ? 140 : 255);
        for (let i = 0; i < nSplashes; i++) {
          const t = spT[i];
          if ((t >= 0.75 ? 3 : t >= 0.5 ? 2 : t >= 0.25 ? 1 : 0) !== bk) continue;
          const rx = 2.5 + t * 7.5;
          draw.fillEllipse(x0 + spX[i], y0 + spY[i], rx, rx * 0.45, col);
        }
      }
    }

    // 8. Swaying snowflakes with Sapporo high-contrast dark blue-grey rim — 2 batched GXM draws (direct buffer emit)!
    if (L.snow > 0.005) {
      const nFlakes = Math.min(this.wxSnowX.length, Math.max(16, Math.round(24 + 48 * L.snow)));
      const snowA = Math.min(1, 0.35 + L.snow * 0.85);
      const rimCol = this.wxBright
        ? argb(Math.round(162 * snowA), 58, 82, 126)
        : argb(Math.round(108 * snowA), 88, 114, 158);
      const puffCol = argb(Math.round(238 * snowA), 252, 254, 255);
      draw.snowFlakes(x0, y0, this.wxSnowX, this.wxSnowY, this.wxSnowR, nFlakes, rimCol, puffCol);
    }

    // 9. Lightning double-flicker screen flash (520ms) + 3-pass jagged lightning bolt (220ms)!
    const flashAge = nowMs - this.wxFlashAt;
    if (flashAge >= 0 && flashAge < 520) {
      const fa =
        flashAge < 70
          ? 0.52
          : flashAge < 140
            ? 0.12
            : flashAge < 210
              ? 0.38
              : 0.38 * (1 - (flashAge - 210) / 310);
      if (fa > 0.01) {
        draw.rect(x0, y0, w, h, argb(Math.round(fa * 255), 238, 243, 255));
      }
    }
    const boltAge = nowMs - this.wxBoltAt;
    if (boltAge >= 0 && boltAge < 280 && this.wxBoltN >= 2) {
      const B = this.wxBolt;
      const fade = boltAge < 110 ? 1.0 : 0.65 * (1 - (boltAge - 110) / 170);
      const passes: readonly [number, number][] = [
        [9.0, argb(Math.round(98 * fade), 150, 185, 255)],
        [4.5, argb(Math.round(178 * fade), 208, 228, 255)],
        [2.2, argb(Math.round(255 * fade), 255, 255, 255)],
      ];
      for (let p = 0; p < passes.length; p++) {
        const [lw, col] = passes[p];
        for (let i = 0; i < this.wxBoltN - 1; i++) {
          draw.smoothLine(B[i * 2], B[i * 2 + 1], B[(i + 1) * 2], B[(i + 1) * 2 + 1], lw, col, p === 2);
        }
      }
    }
  }

  private renderFireworks(_nowMs: number) {
    const z = this.zoom;
    const vx0 = this.viewX;
    const vy0 = this.viewY;
    const vx1 = vx0 + this.viewW;
    const vy1 = vy0 + this.viewH;
    const px0 = this.px0;
    const py0 = this.py0;
    const ba = this.ba;
    const bb = this.bb;
    const bc = this.bc;
    const bd = this.bd;

    // 1. Stage dim + ALL non-additive velocity tails in ONE contiguous GXM color batch!
    let maxDim = 0;
    for (let fwi = 0; fwi < this.fireworks.length; fwi++) {
      const fw = this.fireworks[fwi];
      const d = 0.36 * Math.min(1, fw.t / 0.3) * Math.min(1, (fw.endS - fw.t) / 0.55);
      if (d > maxDim) maxDim = d;
    }
    if (maxDim > 0.01) {
      draw.rect(vx0, vy0, this.viewW, this.viewH, argb(Math.round(maxDim * 255), 10, 12, 42));
    }

    const lineW = Math.max(1.2, 1.8 * z);
    const bHead = this.fwBucketHead;
    const bNext = this.fwBucketNext;

    for (let fwi = 0; fwi < this.fireworks.length; fwi++) {
      const fw = this.fireworks[fwi];
      const qx = px0 + ba * fw.wx + bc * fw.wy;
      const qy = py0 + bb * fw.wx + bd * fw.wy - 36 * z;
      const fade = Math.min(1, Math.max(0, (fw.endS - fw.t) / 0.25));
      const n = fw.n;
      const fx = fw.x, fy = fw.y, fvx = fw.vx, fvy = fw.vy, ftl = fw.tail;
      const fAge = fw.age, fLife = fw.life, fKind = fw.kind, fFlag = fw.flag, fCol = fw.col, fCol2 = fw.col2;
      const twkPhase = (fw.t * 30) | 0;

      // Reset 24 color x alpha buckets (8 colors x 3 tiers) — ZERO heap allocs!
      for (let b = 0; b < 24; b++) bHead[b] = -1;

      // Single pass over live particles: emit velocity tails (1 color batch) + link into 24 additive dot buckets!
      for (let i = 0; i < n; i++) {
        const lf = fLife[i];
        const k = fAge[i] / (lf > 0.01 ? lf : 0.01);
        const u = k >= 1 ? 0 : 1 - k;
        let a = (fKind[i] === FW_STAR ? u * (0.85 + 0.15 * u) : u * u) * fade;
        if (fFlag[i] & FW_TWINKLE && k > 0.6 && ((i * 17 + twkPhase) & 3) === 0) a *= 0.3;
        if (a < 0.04) continue;
        const ci = (fFlag[i] & FW_SHIFT && fAge[i] > lf * 0.5 ? fCol2[i] : fCol[i]) & 7;
        const tl = ftl[i];
        if (tl > 0 && a >= 0.08) {
          const px = qx + fx[i] * z;
          const py = qy + fy[i] * z;
          if (px >= vx0 - 40 && px <= vx1 + 40 && py >= vy0 - 40 && py <= vy1 + 40) {
            draw.line(
              px - fvx[i] * tl * z,
              py - fvy[i] * tl * z,
              px,
              py,
              lineW,
              rgb(FW_TAIL_RGB[ci] ?? 0xffe06e, Math.round(Math.min(1, a * 0.85) * 255)),
              false,
            );
          }
        }
        const tier = a >= 0.66 ? 2 : a >= 0.32 ? 1 : 0;
        const bk = ci * 3 + tier;
        bNext[i] = bHead[bk];
        bHead[bk] = i;
      }

      // Rising rocket streaks (additive color batch)
      for (let ri = 0; ri < fw.rockets.length; ri++) {
        const r = fw.rockets[ri];
        if (fw.t < r.t0) continue;
        const p = fw.rocketAt(r, fw.t);
        const o = fw.rocketAt(r, Math.max(r.t0, fw.t - 0.07));
        draw.line(qx + o.x * z, qy + o.y * z, qx + p.x * z, qy + p.y * z, Math.max(1.5, 2.2 * z), argb(230, 255, 224, 162), true);
      }

      // ALL additive glowAdd draws together (flashes + rocket heads + 24 quantized buckets -> <= 20 GXM draws instead of 500+!)
      for (let fi = 0; fi < fw.flashes.length; fi++) {
        const f = fw.flashes[fi];
        const u = (fw.t - f.t0) / 0.3;
        if (u < 0 || u >= 1) continue;
        const a = Math.round((1 - u) * (1 - u) * 0.48 * fade * 255);
        if (a <= 4) continue;
        const rad = f.r * z * (0.62 + u * 0.48);
        draw.softGlowCircle(qx + f.x * z, qy + f.y * z, rad, FW_COLORS_RGB[f.c] ?? 0xffd23c, a, true);
      }
      for (let ri = 0; ri < fw.rockets.length; ri++) {
        const r = fw.rockets[ri];
        if (fw.t < r.t0) continue;
        const p = fw.rocketAt(r, fw.t);
        draw.softGlowCircle(qx + p.x * z, qy + p.y * z, 9.5 * z, 0xfff6de, 245, true);
      }
      draw.fireworkBuckets(qx, qy, z, fx, fy, fw.size, fAge, fKind, bHead, bNext, FW_BUCKET_COLORS, vx0, vy0, vx1, vy1);
    }
  }

  private renderPopups(nowMs: number) {
    for (const p of this.popups) {
      const k = Math.max(0, Math.min(1, (nowMs - p.t0) / Math.max(1, p.durMs)));
      const q = this.project(p.wx, p.wy);
      const popIn = k < 0.14 ? k / 0.14 : 1;
      const fadeOut = k < 0.72 ? 1 : 1 - (k - 0.72) / 0.28;
      const alpha = Math.round(255 * popIn * fadeOut);
      const easeRise = 1 - Math.pow(1 - k, 2);
      const sy = q.y - 52 * this.zoom - easeRise * 42;
      const tw = texts.measure(p.text, 20, 1, false);
      draw.roundRect(q.x - tw * 0.5 - 10, sy - 3, tw + 20, 28, 14, argb(Math.round(alpha * 0.52), 10, 18, 42));
      draw.textCenter(p.text, q.x, sy, 20, withAlpha(p.color, alpha), 1);
    }
  }

  private renderInfoPopup(nowMs: number) {
    // 1:1 Android 1.4.2 Map InfoBubble (map-info.ts:165-204 + style.css:856-862):
    // Data#517 frames 0..3 stretched to exact (189|236)x(116 + many*21)*zoom, auto-wrapping & auto-shrinking crisp #f0f0f0 text inside PANEL!
    const info = this.infoPopup!;
    const q = this.project(info.wx, info.wy);
    const lines = info.lines.map(l => T(l).trim()).filter(Boolean);
    if (!lines.length) return;

    const PANEL: [number, number, number, number][] = [
      [0.13, 0.27, 0.94, 0.90],
      [0.14, 0.09, 0.94, 0.72],
      [0.05, 0.27, 0.87, 0.90],
      [0.06, 0.09, 0.87, 0.72],
    ];
    const many = Math.max(0, lines.length - 4);
    const sc = Math.max(0.92, Math.min(1.22, this.zoom));
    const popK = Math.min(1, Math.max(0, (nowMs - info.t0) / 150));
    const easeK = 1 - (1 - popK) * (1 - popK);
    const animSc = 0.92 + 0.08 * easeK;
    const alpha = Math.round(255 * Math.min(1, popK * 1.35));

    const baseW = Math.round((many > 0 ? 236 : 189) * sc);
    const baseH = Math.round((116 + many * 21) * sc);
    const above = q.y >= this.viewY + baseH + 4;
    const left = q.x > this.viewX + this.viewW * (251 / 440);
    const frame = (above ? 1 : 0) + (left ? 2 : 0);

    const w = Math.round(baseW * animSc);
    const h = Math.round(baseH * animSc);
    let bx = Math.round(left ? q.x - w : q.x);
    let by = Math.round(above ? q.y - h : q.y);
    bx = Math.max(this.viewX + 4, Math.min(this.viewX + this.viewW - w - 4, bx));
    by = Math.max(this.viewY + 4, Math.min(this.viewY + this.viewH - h - 4, by));

    const tint = argb(alpha, 255, 255, 255);
    if (!bank.drawSpriteInBox('Data', 517, frame, bx, by, w, h, tint, false, 'stretch')) {
      draw.infoBox(bx, by, w, h);
    }

    const [pl, pt, pr, pb] = PANEL[frame];
    const px0 = bx + w * pl;
    const py0 = by + h * pt;
    const pw = w * (pr - pl);
    const ph = h * (pb - pt);

    // Auto-wrap long lines & shrink font size until all lines fit cleanly INSIDE the white dashed inner border!
    const startPx = Math.round((lines.length > 3 ? 13 : 15) * sc);
    const candidates = [16, 15, 14, 13, 12, 11, 10].filter(p => p <= startPx);
    if (!candidates.length) candidates.push(10);
    let bestPx = candidates[candidates.length - 1];
    let bestWrapped: string[] = lines;
    let bestLineH = Math.round(bestPx * 1.24);
    const maxW = Math.max(40, pw - 22);
    const maxH = Math.max(24, ph - 14);
    for (const px of candidates) {
      const wrapped: string[] = [];
      for (const l of lines) {
        const wLines = draw.wrapLines(l, maxW, px, 1, 3);
        for (const wl of wLines) wrapped.push(wl);
      }
      const lh = Math.round(px * 1.22);
      const totalH = wrapped.length * lh;
      if (totalH <= maxH) {
        bestPx = px;
        bestWrapped = wrapped;
        bestLineH = lh;
        break;
      }
      bestPx = px;
      bestWrapped = wrapped;
      bestLineH = lh;
    }

    const totalH = bestWrapped.length * bestLineH;
    const startY = Math.round(py0 + (ph - totalH) * 0.5);
    const cx = Math.round(px0 + pw * 0.5);
    const txtCol = argb(alpha, 244, 244, 244);
    for (let i = 0; i < bestWrapped.length; i++) {
      draw.textFit(bestWrapped[i], px0 + 11, startY + i * bestLineH, maxW, bestPx, txtCol, 1, 'center', false);
    }
  }

  private renderSpeechBubble(nowMs: number) {
    const s = this.speech!;
    const enterK = Math.max(0, Math.min(1, (nowMs - s.t0) / 150));
    const popOffsetY = Math.round((1 - (1 - Math.pow(1 - enterK, 3))) * 10);
    let ax = this.viewX + this.viewW * 0.5;
    let ay = this.viewY + this.viewH * 0.48;
    if (s.actorId !== undefined) {
      const ac = this.actors.get(s.actorId);
      if (ac?.visible) {
        const w = this.atActor(ac);
        ax = this.projX(w.x, w.y);
        ay = this.projY(w.x, w.y) - 54 * this.zoom;
      }
    }

    const hasFace = s.character !== undefined && s.character >= 0 && s.character <= 11;
    const iconMatch = /^@(\d+)$/.exec(s.text.trim());
    const faceBox = hasFace ? 68 : 0;
    const padX = 16;
    const maxTextW = 286;

    let contentW = 120;
    let wrapped: string[] = [];
    if (iconMatch) {
      contentW = 72;
    } else {
      wrapped = draw.wrapLines(s.text, maxTextW, 15, 0, 4);
      let widest = texts.measure(s.speakerName, 12, 0) + 18;
      for (const l of wrapped) widest = Math.max(widest, texts.measure(l, 15, 0, false));
      contentW = Math.min(maxTextW, Math.max(110, widest));
    }

    const bw = faceBox + contentW + padX * 2 + (hasFace ? 10 : 0);
    const bh = Math.max(hasFace ? 86 : 62, 36 + (iconMatch ? 44 : wrapped.length * 21));
    let bx = Math.round(ax - bw * 0.5);
    let by = Math.round(ay - bh - 16) + popOffsetY;
    bx = Math.max(this.viewX + 12, Math.min(this.viewX + this.viewW - bw - 12, bx));
    by = Math.max(this.viewY + 10, Math.min(this.viewY + this.viewH - bh - 16, by));

    // Exact upstream .cloud speech bubble via analytic SDF 9-slice
    draw.cloudBox(bx, by, bw, bh);

    // Coral-red pointer tail toward speaker (silky SDF double triangle!)
    const tailX = Math.max(bx + 24, Math.min(bx + bw - 24, ax));
    if (ay > by + bh) {
      draw.triIcon(tailX, by + bh + 4, 17, 'down', 0xffff5050);
      draw.triIcon(tailX, by + bh + 1, 11.5, 'down', 0xfffffdf3);
    }

    let textX = bx + padX;
    if (hasFace) {
      const ch = s.character!;
      const fcx = Math.round(bx + 44);
      const fcy = Math.round(by + bh * 0.5);
      // Upstream .cloud-face: true SDF circular-clipped expression portrait with golden #ffcf3a border ring!
      draw.circlePortraitExpr(ch, s.expr, fcx, fcy, 33, 0xffffcf3a, 0xffffffff);
      textX = bx + 86;
    }

    // Speaker name in coral-red (#d83030), matching upstream .cloud-name
    draw.text(s.speakerName, textX, by + 10, 12, 0xffd83030, 0);

    if (iconMatch) {
      const iconFrame = Math.max(0, Number(iconMatch[1]) - 1);
      bank.drawSpriteInBox('Data', 519, iconFrame, textX + 8, by + 30, 42, 42);
    } else {
      for (let i = 0; i < wrapped.length; i++) {
        draw.text(wrapped[i], textX, by + 30 + i * 21, 15, 0xff2a1a0a, 0, false);
      }
    }
  }

  /** Renders the square minimap into the side column's bottom slot (or an optional override rect for layout='全部'). */
  renderSideMinimap(overrideRect?: { x: number; y: number; w: number; h: number }) {
    if (!this.game || !this.art) return;
    const mm = overrideRect ?? this.minimapRect();
    this.lastMinimapRect = mm;
    this.minimapVisible = true;
    const ws = this.art.ground.worldSize;
    draw.roundRect(mm.x - 3, mm.y - 3, mm.w + 6, mm.h + 6, 8, 0xffffc842);
    draw.rect(mm.x, mm.y, mm.w, mm.h, 0xff0d1c34);
    bank.drawPicInBox(`${this.loadedGroundPrefix || `grounds/${this.art.mapId}`}/preview.jpg`, mm.x, mm.y, mm.w, mm.h, 'stretch');

    // Zero-alloc batched owned-lot squares & portraits (cuts minimap draws by ~70%!)
    const mmX = mm.x, mmY = mm.y, mmW = mm.w, mmH = mm.h;
    const minX = mmX + 1, maxX = mmX + mmW - 1;
    const minY = mmY + 1, maxY = mmY + mmH - 1;
    const sxMul = mmW / ws;
    const syMul = mmH / ws;
    const players = this.game.players;
    const mX = this.mmMarkX, mY = this.mmMarkY, mSz = this.mmMarkSz, mCol = this.mmMarkCol;
    let mN = 0;

    const lands = this.game.board.lands;
    for (let i = 0; i < lands.length && mN < 192; i++) {
      const l = lands[i];
      if (!l.owner) continue;
      const pOwner = players[l.owner - 1];
      if (!pOwner || pOwner.bankrupt) continue;
      const px = mmX + l.x * sxMul;
      const py = mmY + l.y * syMul;
      mX[mN] = px < minX ? minX : px > maxX ? maxX : px;
      mY[mN] = py < minY ? minY : py > maxY ? maxY : py;
      mSz[mN] = 5;
      mCol[mN] = rgb(CHARACTERS[pOwner.character]?.color ?? 0xffffff, 245);
      mN++;
    }
    const facs = this.game.board.facilities;
    for (let i = 0; i < facs.length && mN < 192; i++) {
      const f = facs[i];
      const own = f.heldBy || f.owner;
      if (!own) continue;
      const pOwner = players[own - 1];
      if (!pOwner || pOwner.bankrupt) continue;
      const px = mmX + f.x * sxMul;
      const py = mmY + f.y * syMul;
      mX[mN] = px < minX ? minX : px > maxX ? maxX : px;
      mY[mN] = py < minY ? minY : py > maxY ? maxY : py;
      mSz[mN] = 8;
      mCol[mN] = rgb(CHARACTERS[pOwner.character]?.color ?? 0xffffff, 245);
      mN++;
    }
    const cos = this.game.board.companies;
    for (let i = 0; i < cos.length && mN < 192; i++) {
      const co = cos[i];
      if (!co.controller) continue;
      const pOwner = players[co.controller - 1];
      if (!pOwner || pOwner.bankrupt) continue;
      const px = mmX + co.x * sxMul;
      const py = mmY + co.y * syMul;
      mX[mN] = px < minX ? minX : px > maxX ? maxX : px;
      mY[mN] = py < minY ? minY : py > maxY ? maxY : py;
      mSz[mN] = 8;
      mCol[mN] = rgb(CHARACTERS[pOwner.character]?.color ?? 0xffffff, 245);
      mN++;
    }
    // Pass 1: all white borders + Pass 2: all colored interiors (all merged into 1 single GXM color batch!)
    const whiteRim = argb(225, 255, 255, 255);
    for (let i = 0; i < mN; i++) {
      const s = mSz[i];
      const h = s * 0.5;
      draw.rect(mX[i] - h - 0.8, mY[i] - h - 0.8, s + 1.6, s + 1.6, whiteRim);
    }
    for (let i = 0; i < mN; i++) {
      const s = mSz[i];
      const h = s * 0.5;
      draw.rect(mX[i] - h, mY[i] - h, s, s, mCol[i]);
    }

    // Camera viewport polygon (zero-alloc scalar inverse projection!)
    this.syncBasis();
    const ba = this.ba, bb = this.bb, bc = this.bc, bd = this.bd;
    const invDet = 1 / (ba * bd - bb * bc || 1);
    const ox = this.ox, oy = this.oy, camX = this.cam.x, camY = this.cam.y;
    const u0 = this.viewX - ox, u1 = this.viewX + this.viewW - ox;
    const v0 = this.viewY - oy, v1 = this.viewY + this.viewH - oy;
    const qx0 = Math.max(minX, Math.min(maxX, mmX + (camX + (bd * u0 - bc * v0) * invDet) * sxMul));
    const qy0 = Math.max(minY, Math.min(maxY, mmY + (camY + (-bb * u0 + ba * v0) * invDet) * syMul));
    const qx1 = Math.max(minX, Math.min(maxX, mmX + (camX + (bd * u1 - bc * v0) * invDet) * sxMul));
    const qy1 = Math.max(minY, Math.min(maxY, mmY + (camY + (-bb * u1 + ba * v0) * invDet) * syMul));
    const qx2 = Math.max(minX, Math.min(maxX, mmX + (camX + (bd * u1 - bc * v1) * invDet) * sxMul));
    const qy2 = Math.max(minY, Math.min(maxY, mmY + (camY + (-bb * u1 + ba * v1) * invDet) * syMul));
    const qx3 = Math.max(minX, Math.min(maxX, mmX + (camX + (bd * u0 - bc * v1) * invDet) * sxMul));
    const qy3 = Math.max(minY, Math.min(maxY, mmY + (camY + (-bb * u0 + ba * v1) * invDet) * syMul));
    const vpCol = argb(215, 255, 255, 255);
    draw.smoothLine(qx0, qy0, qx1, qy1, 1.6, vpCol);
    draw.smoothLine(qx1, qy1, qx2, qy2, 1.6, vpCol);
    draw.smoothLine(qx2, qy2, qx3, qy3, 1.6, vpCol);
    draw.smoothLine(qx3, qy3, qx0, qy0, 1.6, vpCol);

    // Upstream minimap.ts:134-158: Batched mini circular character portraits (16 -> 4 GXM draws!)
    const pX = this.mmPlX, pY = this.mmPlY, pR = this.mmPlR, pCh = this.mmPlChar, pCol = this.mmPlCol;
    let pN = 0;
    let curX = NaN, curY = NaN;
    for (let i = 0; i < players.length && pN < 8; i++) {
      const pl = players[i];
      if (pl.bankrupt || !pl.placed || pl.vanish) continue;
      const ac = this.actors.get(pl.id);
      let wx: number, wy: number;
      if (ac?.visible) {
        const w = this.atActor(ac);
        wx = w.x; wy = w.y;
      } else if (pl.id === this.current && pl.node) {
        const n = nodeById(this.game.board, pl.node);
        if (!n) continue;
        wx = n.x; wy = n.y;
      } else {
        continue;
      }
      const rx = mmX + wx * sxMul;
      const ry = mmY + wy * syMul;
      const cx = rx < minX ? minX : rx > maxX ? maxX : rx;
      const cy = ry < minY ? minY : ry > maxY ? maxY : ry;
      pX[pN] = (cx + 0.5) | 0;
      pY[pN] = (cy + 0.5) | 0;
      pR[pN] = pl.id === this.current ? 10 : 8;
      pCh[pN] = pl.character;
      pCol[pN] = rgb(CHARACTERS[pl.character]?.color ?? 0xffffff, 255);
      if (pl.id === this.current) { curX = cx; curY = cy; }
      pN++;
    }
    if (pN > 0) {
      const shCol = argb(76, 0, 0, 0);
      for (let i = 0; i < pN; i++) draw.circle(pX[i], pY[i] + 1.2, pR[i] + 1.0, shCol);
      for (let i = 0; i < pN; i++) draw.circle(pX[i], pY[i], pR[i], pCol[i]);
      for (let i = 0; i < pN; i++) {
        const r = pR[i];
        const innerR = Math.max(4, r - (r >= 10 ? 1.8 : 1.3));
        draw.circle(pX[i], pY[i], innerR, 0xffffffff);
      }
      for (let i = 0; i < pN; i++) draw.circlePortraitFace(pCh[i], pX[i], pY[i], pR[i]);
    }
    if (!Number.isNaN(curX)) {
      const fx = Math.max(mmX + 1, Math.min(mmX + mmW - 31, Math.round(curX - 15)));
      const fy = Math.max(mmY + 1, Math.min(mmY + mmH - 31, Math.round(curY - 15)));
      draw.outlineRect(fx, fy, 30, 30, 1.4, 0xffffffff);
    }

    // Android 1.4.2 .mm-rot corner circular rotate buttons (left: 3px & 28px, 24px circles from viewToolsAtlas!)
    const vtTex = draw.skins.viewToolsAtlas;
    if (vtTex > 0) {
      const sz = 30; // 30x30 quad holds a crisp 23.2px circular button matching Android 22px * 1.13 = 25px!
      draw.quad(vtTex, mm.x + 1, mm.y + 1, sz, sz, 0, 0, 0.25, 1);
      draw.quad(vtTex, mm.x + 27, mm.y + 1, sz, sz, 0.25, 0, 0.5, 1);
    }
  }
}
