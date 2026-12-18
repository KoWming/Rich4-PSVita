/**
 * Upstream-Aligned Cutscenes, Letterbox Cinematics, Card/Tool Reveals & Vector Event FX for PS Vita.
 * Faithful native 960x544 port of upstream:
 * - tool-cinema.ts (18 painted 4-shot letterbox cinematics for tools & high-tier cards)
 * - icbm-flight.ts (5-shot orbital ICBM launch -> re-entry -> target city map zoom -> Data#530 nuke)
 * - screens/card-fx.ts (3D horizontal flip-in card/tool announcement with starburst rays)
 * - screens/event-result.ts + screens/card-result.ts + event-fx.ts (result box + live vector board FX)
 */
import {
  argb,
  bank,
  brighten,
  draw,
  host,
  input,
  rgb,
  SCREEN_H,
  SCREEN_W,
  T,
  texts,
} from './bridge';
import { audio, Sfx } from './audio';
import type { BoardRenderer } from './board_renderer';
import { drawCardArt, drawToolArt, fmtInt, type ModalView } from './modals';
import { CHARACTERS, playerName } from '../../upstream/game/src/core/characters';
import type { Game } from '../../upstream/game/src/core/game';
import { cardDef, cardName } from '../../upstream/game/src/core/modules/cards';
import { toolDef, toolIcon, TOOLS } from '../../upstream/game/src/core/modules/tools';
import { CARD_KEY, TOOL_KEY } from '../../upstream/game/src/core/cinema-steps';
import { formatPrice } from '../../upstream/game/src/core/modules/stocks';
import type { EventResult, ResultLine } from '../../upstream/game/src/core/modules/events';
import type { GameEvent } from '../../upstream/game/src/core/types';

type Cam = 'push' | 'pull' | 'panl' | 'panr' | 'rise' | 'sink' | 'dive';
type CinemaFx = 'sparks' | 'fall' | 'speed' | 'glow' | 'beam' | 'swirl' | 'flash' | 'flicker' | 'aim' | 'shake' | 'quake' | 'sepia';
interface Shot {
  cam: Cam;
  fx?: CinemaFx[];
  c?: number;
  ms?: number;
  title?: [string, string?];
  sfx?: number;
}
interface Script {
  name: string;
  verb: string;
  shots: [Shot, Shot, Shot, Shot];
}

const GOLD = 0xffd36a;
const CYAN = 0x7ff0ff;
const RED = 0xff4a3a;
const PURPLE = 0xc48aff;
const ICE = 0xe8f6ff;

export const CINEMA_SCRIPTS: Record<string, Script> = {
  missile: {
    name: '飛彈',
    verb: '發射',
    shots: [
      { cam: 'rise', fx: ['sparks', 'shake', 'glow'], c: 0xff9a3a, sfx: Sfx.missile },
      { cam: 'panr', fx: ['speed'], title: ['飛越市區'] },
      { cam: 'push', fx: ['speed', 'shake'] },
      { cam: 'dive', fx: ['aim', 'speed'], title: ['目標鎖定'] },
    ],
  },
  nuke: {
    name: '核子飛彈',
    verb: '發射',
    shots: [
      { cam: 'rise', fx: ['sparks', 'quake', 'glow'], c: 0xff7a2a, sfx: Sfx.missile },
      { cam: 'panr', fx: ['glow'], c: 0xffb070, title: ['劃破天際'] },
      { cam: 'push', fx: ['flash', 'quake'], sfx: Sfx.smallBlast },
      { cam: 'pull', fx: ['quake', 'glow', 'sparks'], c: 0xff8a2a, ms: 1300, title: ['毀滅打擊'] },
    ],
  },
  teleporter: {
    name: '傳送機',
    verb: '啟動',
    shots: [
      { cam: 'push', fx: ['glow', 'sparks'], c: CYAN, sfx: Sfx.magic },
      { cam: 'rise', fx: ['beam', 'sparks'], c: CYAN, title: ['光束鎖定'] },
      { cam: 'push', fx: ['sparks', 'glow'], c: CYAN },
      { cam: 'pull', fx: ['flash', 'glow'], c: CYAN, title: ['瞬間移動'] },
    ],
  },
  construction: {
    name: '工程車',
    verb: '出動',
    shots: [
      { cam: 'push', fx: ['shake', 'glow'], c: 0xffd040, sfx: Sfx.truck },
      { cam: 'dive', fx: ['quake', 'sparks'], c: 0xd8b080, title: ['開路先鋒'] },
      { cam: 'rise', fx: ['shake'] },
      { cam: 'pull', fx: ['flash', 'quake', 'sparks'], c: 0xffcf90, sfx: Sfx.demolishCar, title: ['橫衝直撞'] },
    ],
  },
  'robot-worker': {
    name: '機器工人',
    verb: '出動',
    shots: [
      { cam: 'push', fx: ['sparks', 'glow'], c: GOLD, sfx: Sfx.robot },
      { cam: 'panr', fx: ['glow'], c: 0xfff0b0, title: ['搬運建材'] },
      { cam: 'push', fx: ['sparks', 'shake'], c: GOLD },
      { cam: 'pull', fx: ['glow', 'sparks'], c: 0xffe6a0, title: ['加蓋一層！'] },
    ],
  },
  'super-worker': {
    name: '超級工人',
    verb: '出動',
    shots: [
      { cam: 'pull', fx: ['flash', 'quake', 'glow'], c: GOLD, sfx: Sfx.robot },
      { cam: 'rise', fx: ['glow', 'sparks'], c: GOLD, title: ['力拔山河'] },
      { cam: 'push', fx: ['swirl', 'sparks', 'shake'], c: GOLD },
      { cam: 'rise', fx: ['sparks', 'glow'], c: 0xffd080, title: ['連蓋兩層！'] },
    ],
  },
  'time-machine': {
    name: '時光機',
    verb: '啟動',
    shots: [
      { cam: 'push', fx: ['glow', 'sparks'], c: 0x8ac8ff, sfx: Sfx.magic },
      { cam: 'pull', fx: ['swirl', 'glow'], c: 0xa8d0ff, title: ['時鐘倒轉'] },
      { cam: 'dive', fx: ['speed', 'swirl'], c: 0xb090ff },
      { cam: 'push', fx: ['sepia', 'glow'], c: 0xffd8a0, title: ['時光倒流'] },
    ],
  },
  'space-time': {
    name: '時空機',
    verb: '啟動',
    shots: [
      { cam: 'push', fx: ['swirl', 'glow'], c: PURPLE, sfx: Sfx.magic },
      { cam: 'dive', fx: ['speed', 'swirl'], c: PURPLE, title: ['穿越蟲洞'] },
      { cam: 'panr', fx: ['glow'], c: 0xffe6a0 },
      { cam: 'pull', fx: ['flash', 'glow', 'sparks'], c: PURPLE, title: ['時空穿越'] },
    ],
  },
  car: {
    name: '汽車',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['glow'], c: 0xffe0a0, sfx: Sfx.car },
      { cam: 'push', fx: ['shake', 'glow'], c: 0x7ab0ff, title: ['引擎轟鳴'] },
      { cam: 'panl', fx: ['speed', 'shake'] },
      { cam: 'dive', fx: ['speed'], title: ['三顆骰子！'] },
    ],
  },
  scooter: {
    name: '機車',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['fall'], c: 0xffd0e0, sfx: Sfx.scooter },
      { cam: 'push', fx: ['shake', 'fall'], c: 0xffd0e0, title: ['噗噗出發'] },
      { cam: 'panr', fx: ['speed'] },
      { cam: 'dive', fx: ['speed', 'fall'], c: 0xffc0d8, title: ['兩顆骰子！'] },
    ],
  },
  'card-1': {
    name: '均富卡',
    verb: '發動',
    shots: [
      { cam: 'rise', fx: ['glow', 'sparks'], c: GOLD },
      { cam: 'push', fx: ['fall', 'glow'], c: GOLD, title: ['金幣湧出'] },
      { cam: 'pull', fx: ['swirl', 'sparks'], c: GOLD },
      { cam: 'sink', fx: ['fall', 'glow'], c: GOLD, title: ['財富均分'] },
    ],
  },
  'card-2': {
    name: '均貧卡',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['glow', 'flicker', 'shake'], c: PURPLE },
      { cam: 'dive', fx: ['swirl', 'speed'], c: PURPLE, title: ['錢財吸走'] },
      { cam: 'panr', fx: ['fall'], c: 0xf0e8b0 },
      { cam: 'push', fx: ['glow'], c: GOLD, title: ['一人一半'] },
    ],
  },
  'card-9': {
    name: '天使卡',
    verb: '發動',
    shots: [
      { cam: 'sink', fx: ['glow', 'fall'], c: 0xfff6d0 },
      { cam: 'sink', fx: ['glow', 'fall'], c: 0xffffff, title: ['天使降臨'] },
      { cam: 'push', fx: ['fall', 'glow'], c: GOLD },
      { cam: 'rise', fx: ['sparks', 'glow'], c: 0xfff0b0, title: ['整條街加蓋！'] },
    ],
  },
  'card-10': {
    name: '惡魔卡',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['flicker', 'glow'], c: RED },
      { cam: 'push', fx: ['glow', 'shake'], c: RED, title: ['惡魔降臨'] },
      { cam: 'dive', fx: ['flicker', 'quake'], c: 0xd070ff, sfx: Sfx.devilDust },
      { cam: 'pull', fx: ['sparks', 'quake'], c: 0xff7a3a, title: ['整條街崩塌'] },
    ],
  },
  'card-11': {
    name: '怪獸卡',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['shake'] },
      { cam: 'sink', fx: ['quake'], sfx: Sfx.monsterCard, title: ['怪獸出現'] },
      { cam: 'dive', fx: ['quake', 'flash'] },
      { cam: 'panr', fx: ['quake', 'sparks'], c: 0xffb070, title: ['大肆破壞'] },
    ],
  },
  'card-15': {
    name: '冬眠卡',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['glow', 'fall'], c: ICE },
      { cam: 'panr', fx: ['fall', 'shake'], c: ICE, title: ['暴風雪來襲'] },
      { cam: 'push', fx: ['fall'], c: ICE },
      { cam: 'pull', fx: ['fall', 'glow'], c: ICE, title: ['全員冬眠'] },
    ],
  },
  'card-34': {
    name: '獨裁卡',
    verb: '發動',
    shots: [
      { cam: 'rise', fx: ['glow'], c: RED },
      { cam: 'push', fx: ['glow', 'shake'], c: 0xffd890, title: ['獨裁統治'] },
      { cam: 'panr', fx: ['speed'], sfx: Sfx.airplane },
      { cam: 'pull', fx: ['glow'], c: RED, title: ['全部離開！'] },
    ],
  },
  'card-39': {
    name: '複製卡',
    verb: '發動',
    shots: [
      { cam: 'push', fx: ['glow', 'swirl'], c: CYAN },
      { cam: 'panr', fx: ['beam', 'sparks'], c: CYAN, title: ['掃描中'] },
      { cam: 'dive', fx: ['swirl', 'speed'], c: 0xb0d8ff },
      { cam: 'push', fx: ['flash', 'sparks'], c: GOLD, title: ['完美複製'] },
    ],
  },
};

const TOOL_TEXT: Record<number, string> = {
  1: '放於路上令經過者停下',
  2: '埋於路上踩中炸傷住院',
  3: '貼於對手身上38步後爆炸',
  4: '向前清除10步內障礙物',
  5: '擲1～2顆骰子快速行進',
  6: '擲1～3顆骰子高速行進',
  7: '轟炸指定玩家送進醫院',
  8: '操控下次擲出的骰子點數',
  9: '替指定房屋免費加蓋一層',
  10: '倒轉時光回到上一回合',
  11: '傳送人物、建築或障礙',
  12: '開路並拆除沿途對手房屋',
  13: '核彈轟炸大片區域夷為平地',
  14: '超級建造一次連蓋兩層',
  15: '跨城洲際打擊指定城市',
  16: '跨越城市傳送至目標地點',
};

const cinemaShotPath = (key: string, n: number) => `maps/remake/cinema/${key}/shot-${n}.jpg`;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

/** Queues the 4 painted shots of a tool/card cinema for idle pre-frame streaming (zero frame drop!). */
export function warmCinemaShots(key: string) {
  if (!CINEMA_SCRIPTS[key]) return;
  for (let n = 1; n <= 4; n++) {
    bank.queueBgPic(cinemaShotPath(key, n));
  }
}

/** Draws a full-viewport film frame with smooth animated camera UV transform (push/pull/pan/rise/sink/dive). */
function drawCinemaCameraImage(
  path: string,
  cam: Cam,
  u: number,
  jx: number,
  jy: number,
  fallbackColor: number,
  viewY: number,
  viewH: number,
) {
  const tex = bank.pic(path, false);
  const t = clamp01(u);
  let sc = 1.08;
  let ox = 0;
  let oy = 0;
  switch (cam) {
    case 'push':
      sc = 1.02 + 0.14 * t;
      break;
    case 'pull':
      sc = 1.18 - 0.14 * t;
      break;
    case 'panr':
      sc = 1.14;
      ox = -0.055 + 0.11 * t;
      break;
    case 'panl':
      sc = 1.14;
      ox = 0.055 - 0.11 * t;
      break;
    case 'rise':
      sc = 1.14;
      oy = 0.055 - 0.11 * t;
      break;
    case 'sink':
      sc = 1.14;
      oy = -0.055 + 0.11 * t;
      break;
    case 'dive':
      sc = 1.04 + 0.22 * t * t;
      oy = -0.02 + 0.04 * t;
      break;
  }

  if (tex) {
    // Cover-fit 960 x viewH with camera zoom & pan
    const boxAr = SCREEN_W / Math.max(1, viewH);
    const texAr = tex.w / Math.max(1, tex.h);
    let visW = 1 / sc;
    let visH = 1 / sc;
    if (texAr > boxAr) visW *= boxAr / texAr;
    else visH *= texAr / boxAr;
    const cx = Math.max(visW * 0.5, Math.min(1 - visW * 0.5, 0.5 + ox));
    const cy = Math.max(visH * 0.5, Math.min(1 - visH * 0.5, 0.5 + oy));
    draw.quad(
      tex.id,
      jx,
      viewY + jy,
      SCREEN_W,
      viewH,
      cx - visW * 0.5,
      cy - visH * 0.5,
      cx + visW * 0.5,
      cy + visH * 0.5,
      0xffffffff,
    );
  } else {
    draw.gradRectV(0, viewY, SCREEN_W, viewH, 0xff0d1832, rgb(fallbackColor, 255));
  }
}

/** Draws shared cinema atmospheric overlays (sparks, fall, speed, glow, beam, swirl, flash, flicker, aim, sepia). */
function drawCinemaFxLayers(fxList: CinemaFx[], cHex: number, u: number, nowMs: number, viewY: number, viewH: number) {
  const cy = viewY + viewH * 0.5;
  const cx = SCREEN_W * 0.5;
  for (let fi = 0; fi < fxList.length; fi++) {
    const fx = fxList[fi];
    if (fx === 'glow') {
      const pulse = 0.55 + 0.45 * Math.sin(u * Math.PI);
      draw.softGlowCircle(cx, cy, 240, cHex, Math.round(92 * pulse), true);
    } else if (fx === 'sepia') {
      draw.rect(0, viewY, SCREEN_W, viewH, argb(72, 168, 118, 48));
    } else if (fx === 'flicker') {
      const fl = (Math.floor(nowMs / 85) & 1) === 0 ? 78 : 24;
      draw.rect(0, viewY, SCREEN_W, viewH, rgb(cHex, fl), true);
    } else if (fx === 'flash') {
      const fa = u < 0.28 ? Math.round((1 - u / 0.28) * 235) : Math.max(0, Math.round((1 - u) * 55));
      if (fa > 4) draw.rect(0, viewY, SCREEN_W, viewH, argb(fa, 255, 255, 255), true);
    } else if (fx === 'beam') {
      const bw = 110 + Math.sin(nowMs / 65) * 18;
      draw.rect(cx - bw, viewY, bw * 2, viewH, rgb(cHex, 48), true);
      draw.rect(cx - bw * 0.45, viewY, bw * 0.9, viewH, rgb(cHex, 110), true);
      draw.rect(cx - 18, viewY, 36, viewH, argb(190, 255, 255, 255), true);
    } else if (fx === 'swirl') {
      for (let r = 0; r < 3; r++) {
        const rad = 70 + r * 54 + Math.sin(u * Math.PI) * 16;
        draw.strokeEllipse(cx, cy, rad, rad * 0.72, 2.5, rgb(cHex, 135 - r * 30), 20);
      }
      for (let k = 0; k < 14; k++) {
        const a = nowMs / 240 + (k * Math.PI * 2) / 14;
        const rad = 60 + ((k * 37) % 140) * (1 - u * 0.35);
        draw.circle(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.68, 3.5 + (k % 3), rgb(cHex, 195), true);
      }
    } else if (fx === 'speed') {
      for (let i = 0; i < 22; i++) {
        const ang = (i * Math.PI * 2) / 22 + Math.sin(nowMs / 180 + i) * 0.04;
        const r0 = 165 + ((i * 53 + Math.floor(nowMs * 0.35)) % 95);
        const r1 = 560;
        draw.line(
          cx + Math.cos(ang) * r0,
          cy + Math.sin(ang) * r0 * 0.65,
          cx + Math.cos(ang) * r1,
          cy + Math.sin(ang) * r1 * 0.65,
          2.2,
          argb(128, 255, 255, 255),
        );
      }
    } else if (fx === 'aim') {
      const r = 115 - easeOut(u) * 52;
      const col = argb(230, 255, 76, 62);
      draw.strokeEllipse(cx, cy, r, r, 3, col, 24);
      draw.strokeEllipse(cx, cy, r * 0.55, r * 0.55, 2, argb(200, 255, 232, 120), 20);
      draw.line(cx - r - 24, cy, cx - r * 0.32, cy, 2.5, col);
      draw.line(cx + r * 0.32, cy, cx + r + 24, cy, 2.5, col);
      draw.line(cx, cy - r - 24, cx, cy - r * 0.32, 2.5, col);
      draw.line(cx, cy + r * 0.32, cx, cy + r + 24, 2.5, col);
    } else if (fx === 'sparks') {
      for (let i = 0; i < 24; i++) {
        const ph = (u * 1.35 + (i * 0.13) % 1) % 1;
        const sx = ((i * 89 + 41) % (SCREEN_W - 40)) + 20 + Math.sin(ph * 6 + i) * 18;
        const sy = viewY + viewH - ph * (viewH + 30);
        const sz = 2.2 + (i % 4) * 1.1;
        const a = Math.round(Math.sin(ph * Math.PI) * 235);
        draw.circle(sx, sy, sz, rgb(cHex, a), true);
      }
    } else if (fx === 'fall') {
      for (let i = 0; i < 28; i++) {
        const ph = (u * 1.25 + (i * 0.17) % 1) % 1;
        const sx = ((i * 73 + 29) % (SCREEN_W - 30)) + 15 + Math.sin(ph * 5 + i) * 16;
        const sy = viewY + ph * (viewH + 20) - 10;
        const sz = 2.4 + (i % 4) * 1.0;
        const a = Math.round(Math.sin(ph * Math.PI) * 225);
        draw.circle(sx, sy, sz, rgb(cHex, a), true);
      }
    }
  }
}

/** Draws letterbox cinema bars, crisp 1:1 native-baked title/subtitle typography, and bottom-right skip pill. */
function drawCinemaChrome(
  barH: number,
  bigTitle: string,
  subTitle: string,
  titleT: number,
  fadeAlpha: number,
) {
  const bH = Math.round(barH);
  // Soft lower cinema vignette so title & subtitle read cleanly over bright paintings without double-stroke jaggies
  if (bigTitle || subTitle) {
    draw.gradRectV(
      0,
      SCREEN_H - bH - 118,
      SCREEN_W,
      118,
      argb(0, 4, 6, 14),
      argb(Math.round(196 * fadeAlpha), 4, 6, 14),
    );
  }
  draw.rect(0, 0, SCREEN_W, bH, argb(Math.round(248 * fadeAlpha), 4, 6, 14));
  draw.rect(0, SCREEN_H - bH, SCREEN_W, bH, argb(Math.round(248 * fadeAlpha), 4, 6, 14));
  draw.rect(0, bH, SCREEN_W, 1.5, argb(Math.round(90 * fadeAlpha), 255, 224, 130));
  draw.rect(0, SCREEN_H - bH - 1.5, SCREEN_W, 1.5, argb(Math.round(90 * fadeAlpha), 255, 224, 130));

  if (bigTitle || subTitle) {
    const pop = easeOut(clamp01(titleT / 260));
    const a = Math.round(255 * pop * fadeAlpha);
    // Strictly use exact 1:1 baked font sizes from font_atlas.bin (26/20/15, stroke=1) -> zero nearest-neighbor jaggies or bottom clipping!
    const bigPx = bigTitle && texts.measure(bigTitle, 26, 1) > SCREEN_W - 80 ? 20 : 26;
    const bigH = bigPx === 26 ? 39 : 31;
    const subPx = bigTitle ? 15 : 20;
    const subLineH = subPx === 20 ? 31 : 23;
    const pillH = subPx === 20 ? 36 : 30;
    const gap = bigTitle && subTitle ? 8 : 0;
    const blockH = (bigTitle ? bigH : 0) + gap + (subTitle ? pillH : 0);
    const baseY = SCREEN_H - bH - 14 - blockH + Math.round((1 - pop) * 14);

    if (bigTitle) {
      draw.textCenter(bigTitle, SCREEN_W * 0.5, baseY, bigPx, argb(a, 255, 246, 206), 1);
    }
    if (subTitle) {
      const sy = baseY + (bigTitle ? bigH + gap : 0);
      const sw = Math.min(SCREEN_W - 64, texts.measure(subTitle, subPx, 1) + 40);
      const sx = Math.round(SCREEN_W * 0.5 - sw * 0.5);
      draw.roundRect(sx - 1, sy - 1, sw + 2, pillH + 2, pillH * 0.5, argb(Math.round(135 * pop * fadeAlpha), 255, 218, 112));
      draw.roundRect(sx, sy, sw, pillH, pillH * 0.5, argb(Math.round(200 * pop * fadeAlpha), 8, 16, 40));
      draw.textCenter(subTitle, SCREEN_W * 0.5, sy + Math.round((pillH - subLineH) * 0.5), subPx, argb(a, 255, 226, 98), 1);
    }
  }

  // Bottom-right skip hint inside lower letterbox bar
  const skipTxt = '點一下跳過';
  const skW = draw.measureRichText(skipTxt, 12, 0) + 20;
  draw.roundRect(SCREEN_W - skW - 14, SCREEN_H - bH + Math.round((bH - 22) * 0.5), skW, 22, 11, argb(150, 255, 255, 255));
  draw.roundRect(SCREEN_W - skW - 13, SCREEN_H - bH + Math.round((bH - 20) * 0.5), skW - 2, 20, 10, argb(200, 12, 18, 36));
  draw.richTextCenter(skipTxt, SCREEN_W - skW * 0.5 - 14, SCREEN_H - bH + Math.round((bH - 16) * 0.5), 12, 0xffe8eef8, 0);
}

// ---------------------------------------------------------------------------
// 1. Upstream Tool & High-Tier Card 4-Shot Letterbox Cinematic (tool-cinema.ts)
// ---------------------------------------------------------------------------
export function createToolCinemaModal(
  game: Game,
  key: string,
  pid: number | undefined,
  paceScale: number,
  resolve: () => void,
): ModalView {
  const sc = CINEMA_SCRIPTS[key];
  if (!sc) {
    resolve();
    return { blocksBoard: true, update() {}, render() {} };
  }

  // Queue all 4 painted shots immediately (M58-safe pre-frame streaming)
  for (let n = 1; n <= 4; n++) bank.pic(cinemaShotPath(key, n), false);

  const who = pid !== undefined ? game.players[pid] : undefined;
  const ch = who ? CHARACTERS[who.character] : undefined;
  const toolId = Number(Object.keys(TOOL_KEY).find(t => TOOL_KEY[+t] === key) ?? 0);
  const cardId = Number(Object.keys(CARD_KEY).find(c => CARD_KEY[+c] === key) ?? 0);
  const titleName = cardId ? cardName(cardId) : sc.name;
  const kScale = Math.max(0.7, Math.min(1.15, paceScale));

  let shotIdx = 0;
  let shotElapsed = 0;
  let totalElapsed = 0;
  let titleBig = who ? game.name(who.id) : '';
  let titleSub = `${titleName}　${sc.verb}`;
  let titleAge = 0;
  let sfxPlayed = -1;
  let closing = false;
  let closeMs = 0;
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(dtMs) {
      if (done) return;
      totalElapsed += dtMs;
      // Allow skip after 180ms so the triggering confirm press doesn't accidentally skip frame 1
      if (totalElapsed >= 180 && (input.confirm || input.cancel || input.tapped)) {
        if (input.tapped) input.consumeTap();
        finish();
        return;
      }
      if (closing) {
        closeMs += dtMs;
        if (closeMs >= 220) finish();
        return;
      }
      const cur = sc.shots[shotIdx];
      if (sfxPlayed !== shotIdx) {
        sfxPlayed = shotIdx;
        if (cur.sfx !== undefined) audio.sfx(cur.sfx);
      }
      const dur = (cur.ms ?? 1050) * kScale;
      shotElapsed += dtMs;
      titleAge += dtMs;
      if (shotElapsed >= dur) {
        shotIdx++;
        shotElapsed = 0;
        if (shotIdx >= sc.shots.length) {
          closing = true;
          closeMs = 0;
        } else {
          const next = sc.shots[shotIdx];
          if (next.title) {
            titleBig = next.title[0];
            titleSub = next.title[1] ?? '';
            titleAge = 0;
          } else {
            titleBig = '';
            titleSub = '';
          }
        }
      }
    },
    render(nowMs) {
      const idx = Math.min(shotIdx, sc.shots.length - 1);
      const cur = sc.shots[idx];
      const dur = (cur.ms ?? 1050) * kScale;
      const u = clamp01(shotElapsed / Math.max(1, dur));
      const fade = closing ? 1 - clamp01(closeMs / 220) : clamp01(totalElapsed / 160);
      const barH = 54;
      const viewY = barH;
      const viewH = SCREEN_H - barH * 2;
      const fxList = cur.fx ?? [];

      let jx = 0;
      let jy = 0;
      if (fxList.includes('quake')) {
        const amp = 7 * (1 - u * 0.45);
        jx = Math.sin(nowMs * 0.14) * amp;
        jy = Math.cos(nowMs * 0.19) * amp * 0.65;
      } else if (fxList.includes('shake')) {
        const amp = 3.8 * (1 - u * 0.4);
        jx = Math.sin(nowMs * 0.11) * amp;
        jy = Math.cos(nowMs * 0.15) * amp * 0.6;
      }

      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff05070e);
      drawCinemaCameraImage(cinemaShotPath(key, idx + 1), cur.cam, u, jx, jy, cur.c ?? GOLD, viewY, viewH);
      drawCinemaFxLayers(fxList, cur.c ?? GOLD, u, nowMs, viewY, viewH);

      // Top-left speaker circular portrait & raw transparent tool/card icon badge (upstream tool-cinema.css:66-68)
      if (who) {
        const px = 22;
        const py = barH + 16;
        draw.circlePortrait(who.character, px + 29, py + 29, 29, rgb(ch?.color ?? 0xffe14a, 255), 0xffffffff);
        if (toolId > 0) {
          draw.softGlowCircle(px + 94, py + 29, 34, cur.c ?? GOLD, 130, true);
          drawToolArt(toolId, px + 69, py + 4, 50, 50);
        } else if (cardId > 0) {
          drawCardArt(cardId, px + 68, py - 2, 46, 62);
        }
      }

      // Shot progress dots along bottom edge of upper letterbox bar
      for (let i = 0; i < 4; i++) {
        const dx = SCREEN_W * 0.5 - 27 + i * 18;
        draw.circle(dx, barH * 0.5, i === idx ? 4.5 : 3, i <= idx ? 0xffffe14a : argb(95, 255, 255, 255));
      }

      drawCinemaChrome(barH, titleBig, titleSub, titleAge, fade);
      if (closing) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round((1 - fade) * 230), 0, 0, 0));
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Upstream 5-Shot Orbital ICBM Flight Cutscene (icbm-flight.ts)
// ---------------------------------------------------------------------------
export function createIcbmFlightModal(
  data: { from?: string; city?: string; target?: string; mapId?: number; x?: number; y?: number; size?: number },
  paceScale: number,
  resolve: () => void,
): ModalView {
  for (let n = 1; n <= 4; n++) bank.pic(`maps/remake/icbm/shot-${n}.png`, false);
  bank.warmSprite('Data', 530);
  const mapPreview = data.mapId !== undefined ? `grounds/${data.mapId}/preview.jpg` : '';
  if (mapPreview) bank.pic(mapPreview, false);

  const size = data.size ?? 2304;
  const fx = clamp01((data.x ?? size * 0.5) / Math.max(1, size));
  const fy = clamp01((data.y ?? size * 0.5) / Math.max(1, size));
  const kScale = Math.max(0.7, Math.min(1.15, paceScale));

  const stages: { ms: number; big: string; sub: string; sfx?: number }[] = [
    { ms: 2000 * kScale, big: data.from ?? '發射基地', sub: '洲際飛彈　發射', sfx: Sfx.missile },
    { ms: 1900 * kScale, big: `${data.from ?? ''} → ${data.city ?? ''}`, sub: '大氣層外　飛行中' },
    { ms: 1450 * kScale, big: '重返大氣層', sub: '', sfx: Sfx.missile },
    { ms: 1100 * kScale, big: data.city ?? '', sub: '目標鎖定' },
    { ms: 1250 * kScale, big: `${data.city ?? ''}・${data.target ?? ''}`, sub: '' },
    { ms: 26 * 75 + 550, big: `${data.city ?? ''} 核爆衝擊`, sub: '', sfx: Sfx.nuke },
  ];

  let stage = 0;
  let stageMs = 0;
  let totalMs = 0;
  let sfxStage = -1;
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(dtMs) {
      if (done) return;
      totalMs += dtMs;
      if (totalMs >= 200 && (input.confirm || input.cancel || input.tapped)) {
        if (input.tapped) input.consumeTap();
        finish();
        return;
      }
      if (sfxStage !== stage) {
        sfxStage = stage;
        if (stages[stage]?.sfx !== undefined) audio.sfx(stages[stage].sfx!);
      }
      stageMs += dtMs;
      if (stageMs >= stages[stage].ms) {
        stage++;
        stageMs = 0;
        if (stage >= stages.length) finish();
      }
    },
    render(nowMs) {
      const barH = 54;
      const viewY = barH;
      const viewH = SCREEN_H - barH * 2;
      const s = Math.min(stage, stages.length - 1);
      const u = clamp01(stageMs / Math.max(1, stages[s].ms));

      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff04060d);

      if (s < 4) {
        const cams: Cam[] = ['rise', 'panr', 'push', 'dive'];
        const amp = s === 0 ? 5.5 : s === 2 ? 7 : s === 3 ? 4 : 0;
        const jx = amp ? Math.sin(nowMs * 0.14) * amp : 0;
        const jy = amp ? Math.cos(nowMs * 0.18) * amp * 0.65 : 0;
        drawCinemaCameraImage(`maps/remake/icbm/shot-${s + 1}.png`, cams[s], u, jx, jy, 0xff7a2a, viewY, viewH);
        const fxByShot: CinemaFx[][] = [
          ['sparks', 'glow'],
          ['glow'],
          ['sparks', 'glow'],
          ['speed', 'aim'],
        ];
        const colByShot = [0xff8a2a, 0xffe490, 0xff5422, 0xff4a3a];
        drawCinemaFxLayers(fxByShot[s], colByShot[s], u, nowMs, viewY, viewH);
      } else {
        // Shot 5 & 6: Target city ground preview zooming into (fx, fy) + crosshair -> Data#530 nuclear blast + white flash!
        const zoomProg = s === 4 ? easeOut(u) : 1;
        const sc = 1.15 + zoomProg * 1.45;
        const shakeAmp = s === 5 ? 9 * (1 - u * 0.65) : 0;
        const jx = shakeAmp ? Math.sin(nowMs * 0.17) * shakeAmp : 0;
        const jy = shakeAmp ? Math.cos(nowMs * 0.21) * shakeAmp * 0.7 : 0;
        const tex = mapPreview ? bank.pic(mapPreview, false) : null;
        if (tex) {
          const visW = Math.min(1, 1 / sc);
          const visH = Math.min(1, (viewH / SCREEN_W) / sc * (tex.w / Math.max(1, tex.h)));
          const cx = Math.max(visW * 0.5, Math.min(1 - visW * 0.5, fx));
          const cy = Math.max(visH * 0.5, Math.min(1 - visH * 0.5, fy));
          draw.quad(
            tex.id,
            jx,
            viewY + jy,
            SCREEN_W,
            viewH,
            cx - visW * 0.5,
            cy - visH * 0.5,
            cx + visW * 0.5,
            cy + visH * 0.5,
          );
        } else {
          draw.gradRectV(0, viewY, SCREEN_W, viewH, 0xff122848, 0xff0a1628);
        }
        const mcx = SCREEN_W * 0.5;
        const mcy = viewY + viewH * 0.5;
        if (s === 4) {
          drawCinemaFxLayers(['aim'], 0xff4a3a, u, nowMs, viewY, viewH);
        } else {
          const cnt = bank.frameCount('Data', 530) || 26;
          const fr = Math.min(cnt - 1, Math.floor(stageMs / 75));
          // Data#530 is a 440x440 FLC clip packed with top-left origin (0,0); shift by (-220, -220)*scale so blast centers on crosshair!
          const blastSc = 1.25;
          bank.drawSprite('Data', 530, fr, mcx - 220 * blastSc + jx, mcy - 220 * blastSc - 16 + jy, blastSc);
          // Nuclear white flash peaking right at detonation
          const flashCurve = stageMs < 950 ? Math.sin((stageMs / 950) * Math.PI) : 0;
          if (flashCurve > 0.04) {
            draw.rect(0, viewY, SCREEN_W, viewH, argb(Math.round(flashCurve * 245), 255, 255, 255), true);
          }
        }
      }

      drawCinemaChrome(barH, stages[s].big, stages[s].sub, stageMs, 1);
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Upstream Card / Tool 3D Flip-In Reveal Overlay (exact screens/card-fx.ts + card-fx.css)
// ---------------------------------------------------------------------------
function drawFourPointStar(cx: number, cy: number, r: number, rotRad: number, col: number) {
  if (r < 1.2) return;
  const c0 = Math.cos(rotRad);
  const s0 = Math.sin(rotRad);
  const c1 = -s0;
  const s1 = c0;
  const w = r * 0.24;
  // Horizontal-axis diamond
  draw.fillPoly4(
    cx + c0 * r, cy + s0 * r,
    cx + c1 * w, cy + s1 * w,
    cx - c0 * r, cy - s0 * r,
    cx - c1 * w, cy - s1 * w,
    col,
  );
  // Perpendicular-axis diamond
  draw.fillPoly4(
    cx + c1 * r, cy + s1 * r,
    cx - c0 * w, cy - s0 * w,
    cx - c1 * r, cy - s1 * r,
    cx + c0 * w, cy + s0 * w,
    col,
  );
}

export function createCardRevealModal(
  game: Game,
  opts: {
    who?: number;
    cardId?: number;
    toolId?: number;
    mode: 'use' | 'get' | 'chairman';
  },
  paceScale: number,
  resolve: () => void,
): ModalView {
  const isTool = opts.toolId !== undefined && opts.toolId > 0;
  const card = opts.cardId ? cardDef(opts.cardId) : undefined;
  const tool = opts.toolId ? toolDef(opts.toolId) : undefined;
  if (!card && !tool) {
    resolve();
    return { blocksBoard: true, update() {}, render() {} };
  }
  const itemName = isTool ? tool!.name : cardName(opts.cardId!);
  const desc = isTool ? (TOOL_TEXT[opts.toolId!] ?? '') : (card?.text ?? '');
  const who = opts.who !== undefined ? game.players[opts.who] : undefined;
  const ch = who ? CHARACTERS[who.character] : undefined;
  const verbLine =
    opts.mode === 'use' ? '使用' : opts.mode === 'get' ? '得到' : '歡迎董事長光臨 送您';
  const bigItemName = opts.mode === 'use' ? itemName : `${itemName}！`;

  if (opts.mode === 'use') audio.sfx(Sfx.cardUse);

  if (!isTool && opts.cardId) bank.warmSprite('Data', 570 + opts.cardId, false);
  else if (isTool && opts.toolId) {
    const ic = toolIcon(opts.toolId);
    bank.warmSprite(ic.archive as 'Data' | 'map' | 'Panel', ic.id, false);
  }

  // Exact upstream timing (card-fx.ts:78): use = max(1600, 1950 * pace), get/chairman = 2600ms
  const totalDur = opts.mode === 'use' ? Math.max(1600, Math.round(1950 * paceScale)) : 2600;
  const t0 = host.now();
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  // 6 crisp star sparkle offsets placed cleanly around card perimeter (never overlapping card label!)
  const STAR_SLOTS: readonly [number, number, number, number][] = [
    [-0.10, 0.08, 11, 350],
    [1.04, 0.04, 14, 500],
    [1.06, 0.62, 11, 650],
    [-0.12, 0.72, 14, 800],
    [0.42, -0.09, 9, 950],
    [0.98, 1.02, 10, 1100],
  ];

  return {
    blocksBoard: true,
    update(_dtMs, nowMs) {
      if (done) return;
      const elapsed = nowMs - t0;
      if (elapsed >= 180 && (input.confirm || input.cancel || input.tapped)) {
        if (input.tapped) input.consumeTap();
        finish();
        return;
      }
      if (elapsed >= totalDur) finish();
    },
    render(nowMs) {
      const elapsed = Math.max(0, nowMs - t0);
      const stageW = 733;
      const cx = stageW * 0.5;
      const cy = 46 + (SCREEN_H - 46) * 0.5;
      const enter = easeOut(clamp01(elapsed / 240));
      const exit = elapsed > totalDur - 180 ? clamp01((totalDur - elapsed) / 180) : 1;
      const alpha = enter * exit;

      // 1. Upstream deep-violet stage backdrop (.cfx-ov) merged into 1 single gradRectV (saves 336kpx radial overdraw!)
      draw.gradRectV(
        0, 46, stageW, SCREEN_H - 46,
        argb(Math.round(178 * alpha), 28, 14, 62),
        argb(Math.round(164 * alpha), 10, 5, 30),
        10,
      );

      // 2. Exact upstream CSS .cfx-rays: radial-masked 16-ray golden starburst (8s/turn, smooth fade-out!)
      const cardCx = Math.round(cx - 166);
      const cardCy = Math.round(cy);
      const raysScale = 0.3 + 0.7 * easeOut(clamp01(elapsed / 500));
      const spinAng = (nowMs / 8000) * Math.PI * 2;
      draw.softGlowCircle(cardCx, cardCy, 145 * raysScale, 0xffe46b, Math.round(118 * alpha), true);
      draw.sunburstRays(cardCx, cardCy, 232 * raysScale, spinAng, 0xffe878, Math.round(145 * alpha));

      // 3. Elastic 3D Y-axis card flip (.cfx-flip 620ms: 0%->60% overshoot -> 100% settle)
      const baseW = 186;
      const baseH = 260;
      const ft = clamp01(elapsed / 620);
      let liftY = 0;
      let sc = 1;
      let degY = 0;
      if (ft < 0.6) {
        const u = easeOut(ft / 0.6);
        liftY = 60 * (1 - u) - 6 * u;
        sc = 0.35 + 0.71 * u;
        degY = 180 * (1 - u) - 12 * u;
      } else {
        const u = easeOut((ft - 0.6) / 0.4);
        liftY = -6 * (1 - u);
        sc = 1.06 - 0.06 * u;
        degY = -12 * (1 - u);
      }
      const radY = (degY * Math.PI) / 180;
      const cosY = Math.cos(radY);
      const showFront = degY <= 90;
      const cw = Math.max(8, Math.round(baseW * sc * Math.abs(cosY)));
      const chH = Math.round(baseH * sc);
      const cardX = Math.round(cardCx - cw * 0.5);
      const cardY = Math.round(cardCy - chH * 0.5 + liftY);

      // Soft drop shadow + outer golden glow halo + 3px orange-gold rim + 5px crisp white border
      draw.roundRect(cardX + 4, cardY + 12, cw, chH, 16, argb(Math.round(135 * alpha), 0, 0, 0));
      draw.roundRect(cardX - 7, cardY - 7, cw + 14, chH + 14, 18, argb(Math.round(115 * alpha), 255, 220, 90));
      draw.roundRect(cardX - 3, cardY - 3, cw + 6, chH + 6, 15, 0xffffb21f);
      draw.roundRect(cardX, cardY, cw, chH, 13, 0xffffffff);

      const inX = cardX + 5;
      const inY = cardY + 5;
      const inW = Math.max(2, cw - 10);
      const inH = Math.max(2, chH - 10);

      if (!showFront) {
        // Upstream Royal Purple Card Back (.cfx-back: #7a3fd8 -> #3b1580 + diagonal stripes + gold bullseye!)
        draw.roundRectGradV(inX, inY, inW, inH, 9, 0xff7a3fd8, 0xff3b1580);
        if (inW > 24) {
          draw.pushClip(inX, inY, inW, inH);
          for (let si = -4; si < 12; si++) {
            const sx0 = inX + si * 28;
            draw.fillPoly4(
              sx0, inY,
              sx0 + 10, inY,
              sx0 - inH * 0.4 + 10, inY + inH,
              sx0 - inH * 0.4, inY + inH,
              argb(34, 255, 255, 255),
            );
          }
          draw.popClip();
          const mRx = Math.min(20, inW * 0.24);
          draw.fillEllipse(cardCx, cardY + chH * 0.5, mRx, 20 * sc, 0xffc27a00, 16);
          draw.fillEllipse(cardCx, cardY + chH * 0.5, mRx * 0.8, 16 * sc, 0xffffd84a, 16);
        }
      } else {
        if (isTool && opts.toolId) {
          // Upstream glowing sunburst tool card (.cfx-card.tool .cfx-front: #fff8d0 -> #ffd860 -> #e8862a -> #7a2f8f)
          draw.roundRect(inX, inY, inW, inH, 9, 0xff7a2f8f);
          draw.pushClip(inX, inY, inW, inH);
          const tCy = inY + inH * 0.42;
          draw.softGlowCircle(cardCx, tCy, Math.max(inW, inH) * 0.65, 0xe8862a, 240, false);
          draw.softGlowCircle(cardCx, tCy, Math.max(inW, inH) * 0.44, 0xffd860, 245, false);
          draw.softGlowCircle(cardCx, tCy, Math.max(inW, inH) * 0.26, 0xfff8d0, 240, false);
          if (inW > 36) {
            const ic = toolIcon(opts.toolId);
            bank.drawSpriteInBox(
              ic.archive as 'Data' | 'map' | 'Panel',
              ic.id,
              ic.frame ?? 0,
              inX + 12,
              inY + 18,
              inW - 24,
              Math.round(inH * 0.62),
            );
            // Upstream dark-violet bottom pill (.cfx-tool-name: rgba(60,10,90,.55))
            draw.roundRect(inX + 6, inY + inH - 44, inW - 12, 34, 10, argb(155, 60, 10, 90));
            draw.textFit(T(itemName), inX + 10, inY + inH - 38, inW - 20, 20, 0xffffffff, 1, 'center');
          }
          draw.popClip();
        } else if (opts.cardId) {
          // Clean FULL original card artwork Data#(570 + cardId) edge-to-edge (UV-cropped by 'cover', ZERO stencil clip, async!)
          draw.roundRect(inX, inY, inW, inH, 9, 0xfff8f2dc);
          if (!bank.drawSpriteInBox('Data', 570 + opts.cardId, 0, inX, inY, inW, inH, 0xffffffff, false, 'cover')) {
            drawCardArt(opts.cardId, inX, inY, inW, inH);
          }
        }

        // Soft feathered diagonal white specular light sweep (.cfx-front::after, 520ms..1480ms)
        // Clamped cleanly to [inX..inX+inW] without full-screen 960x544 stencil clears!
        if (elapsed >= 520 && elapsed <= 1480 && inW > 32) {
          const sh = (elapsed - 520) / 960;
          const sx = inX - inW * 0.45 + sh * (inW * 1.9);
          const bandW = inW * 0.48;
          const xMax = inX + inW;
          const tlX = Math.max(inX, Math.min(xMax, sx));
          const trX = Math.max(inX, Math.min(xMax, sx + bandW));
          const skew = Math.min(inW * 0.45, inH * 0.28);
          const blX = Math.max(inX, Math.min(xMax, sx - skew));
          const brX = Math.max(inX, Math.min(xMax, sx + bandW - skew));
          if (trX > tlX + 2 || brX > blX + 2) {
            const env = Math.sin(sh * Math.PI);
            if (draw.skins.line > 0) {
              draw.quad4v(
                draw.skins.line,
                tlX, inY,
                blX, inY + inH,
                trX, inY,
                brX, inY + inH,
                0, 0, 1, 1,
                argb(Math.round(130 * env * alpha), 255, 255, 255),
                false,
              );
            } else {
              draw.fillPoly4(
                tlX, inY,
                trX, inY,
                brX, inY + inH,
                blX, inY + inH,
                argb(Math.round(58 * env * alpha), 255, 255, 255),
                false,
              );
            }
          }
        }
      }

      // 4. Six twinkling rotating 4-point diamond stars around card (.cfx-star) — 2-pass batched (12 -> 1 shader/blend switch!)
      const cardLeft0 = cardCx - baseW * 0.5;
      const cardTop0 = cardCy - baseH * 0.5;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < STAR_SLOTS.length; i++) {
          const [fx, fy, maxR, delay] = STAR_SLOTS[i];
          if (elapsed < delay) continue;
          const ph = ((elapsed - delay) % 1100) / 1100;
          const starSc = ph < 0.4 ? 0.2 + (ph / 0.4) * 0.9 : 1.1 - ((ph - 0.4) / 0.6) * 0.7;
          const starA = ph < 0.4 ? ph / 0.4 : 1 - (ph - 0.4) / 0.6;
          const sx = cardLeft0 + fx * baseW;
          const sy = cardTop0 + fy * baseH;
          const sa = Math.round(clamp01(starA) * alpha * 255);
          if (sa <= 8) continue;
          if (pass === 0) {
            draw.softGlowCircle(sx, sy, maxR * starSc * 1.4, 0xffd84a, Math.round(sa * 0.45), true);
          } else {
            const starRot = (ph * Math.PI) * 0.5;
            drawFourPointStar(sx, sy, maxR * starSc, starRot, argb(sa, 255, 246, 168));
          }
        }
      }

      // 5. Right-hand upstream blue candy .cfx-msg box (200ms..600ms slide-in + 44px popping gold name!)
      const msgIn = easeOut(clamp01((elapsed - 160) / 380));
      if (msgIn > 0.02) {
        const mw = 342;
        const mh = desc ? 216 : 172;
        const mx = Math.round(cx - 46 - (1 - msgIn) * 28);
        const my = Math.round(cy - mh * 0.5);
        draw.msgBox(mx, my, mw, mh, {
          ribbon: who ? game.name(who.id) : isTool ? '道具' : '卡片',
          ribbonChar: who?.character,
          ribbonCharColor: ch?.color,
          radius: 24,
        });

        // Tier 1: Verb line ("得到" / "使用" / "歡迎董事長光臨 送您")
        draw.textCenter(T(verbLine), mx + mw * 0.5, my + 32, 20, 0xffffffff, 1);

        // Tier 2: Crisp popping golden card/tool name (28px native CJK tier; 20px auto-fit for long names!)
        const namePop = clamp01((elapsed - 380) / 420);
        const popScale =
          namePop < 0.65
            ? 0.35 + (namePop / 0.65) * 0.78
            : 1.13 - ((namePop - 0.65) / 0.35) * 0.13;
        const nameAlpha = Math.round(clamp01(namePop * 2.5) * alpha * 255);
        if (nameAlpha > 8) {
          const bigTxt = T(bigItemName);
          const namePx = texts.measure(bigTxt, 28, 1) <= mw - 28 ? 28 : 20;
          const nameY = my + (namePx === 28 ? 70 : 74) + Math.round((1 - Math.min(1, popScale)) * 12);
          draw.softGlowCircle(mx + mw * 0.5, nameY + namePx * 0.5, 86 * Math.min(1.1, popScale), 0xffdc50, Math.round(nameAlpha * 0.32), true);
          draw.textCenter(bigTxt, mx + mw * 0.5, nameY + 3, namePx, argb(nameAlpha, 154, 74, 0), 0, false);
          draw.textCenter(bigTxt, mx + mw * 0.5, nameY, namePx, argb(nameAlpha, 255, 225, 74), 1, false);
        }

        // Tier 3: Functional description
        if (desc) {
          draw.textWrap(T(desc), mx + 22, my + 122, mw - 44, 15, 0xffe8f1ff, 5, 1, true, 3);
        }

        // Subtle pulsing tap hint tucked cleanly inside bottom dashed border
        const tapA = Math.round((0.45 + 0.45 * Math.sin(nowMs / 320)) * alpha * 220);
        draw.textCenter('點一下繼續', mx + mw * 0.5, my + mh - 32, 12, argb(tapA, 232, 244, 255), 0);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Upstream Card Result Box Builder (exact port of screens/card-result.ts)
// ---------------------------------------------------------------------------
export interface ResultBoxData {
  fx: string;
  title: string;
  head: string;
  lines: ResultLine[];
  tag?: string;
  stockHero?: { up: boolean; badge: string; name: string; oldP: string; newP: string; deltaTxt: string };
}

function lotNameOf(g: Game, ref: number): string {
  const b = g.board;
  return ref > 4000 && ref < 6000
    ? (b.facilities[ref - 4001]?.name ?? '')
    : ref > 2000 && ref < 4000
      ? (b.lands[ref - 2001]?.name ?? '')
      : '';
}

function lotRecOf(g: Game, ref: number): { owner: number; level: number } | undefined {
  return (ref > 4000 ? g.board.facilities[ref - 4001] : g.board.lands[ref - 2001]) as
    | { owner: number; level: number }
    | undefined;
}

export function buildCardResultBox(g: Game, s: Extract<GameEvent, { t: 'fx' }>): ResultBoxData | null {
  const d = (s.data ?? {}) as Record<string, unknown>;
  const card = Number(
    d.card ??
      (s.kind === 'angel'
        ? 9
        : s.kind === 'devil'
          ? 10
          : s.kind === 'monster'
            ? 11
            : s.kind === 'demolish'
              ? 12
              : s.kind === 'hibernate'
                ? 15
                : 0),
  );
  if (!card || s.p === undefined || !g.isPlayerId(s.p)) return null;
  const me = s.p;
  const t = s.target ?? -1;
  const who = g.name(me);
  const whom = g.isPlayerId(t) ? g.name(t) : '';
  const base = { title: '卡片', tag: cardName(card) };
  const lines: ResultLine[] = [];
  const yuan = (n: number) => `${fmtInt(Math.abs(n))}元`;

  switch (card) {
    case 1: {
      const avg = Number(d.avg);
      if (!Number.isFinite(avg)) return null;
      const before = (d.before as [number, number][]) ?? [];
      for (const [p, cash] of before) {
        const c = Number.isFinite(cash) ? cash : 0;
        lines.push({ p, text: `現金 ${fmtInt(c)} → ${fmtInt(avg)}`, amount: avg - c });
      }
      return { ...base, fx: 'card-info', head: `${who}使用均富卡：現金平均分配，每人${yuan(avg)}`, lines };
    }
    case 2: {
      const avg = Number(d.avg);
      if (!Number.isFinite(avg)) return null;
      for (const [p, cash] of (d.before as [number, number][]) ?? []) {
        const c = Number.isFinite(cash) ? cash : 0;
        lines.push({ p, text: `現金 ${fmtInt(c)} → ${fmtInt(avg)}`, amount: avg - c });
      }
      return { ...base, fx: 'card-bad', head: `${who}對${whom}使用均貧卡：兩人現金平分，各得${yuan(avg)}`, lines };
    }
    case 3: {
      const name = lotNameOf(g, Number(d.ref));
      const price = Number(d.price);
      if (!Number.isFinite(price)) return null;
      lines.push({ p: me, text: `以原價買下${name}`, amount: -price }, { p: t, text: `${name}被強行收購`, amount: price });
      return { ...base, fx: 'card-bad', head: `${who}用購地卡買下${whom}的${name}`, lines };
    }
    case 4:
    case 5: {
      const a = Number(d.a);
      const b = Number(d.b);
      if (!Number.isFinite(a) || !Number.isFinite(b) || !a || !b) return null;
      const na = lotNameOf(g, a);
      const nb = lotNameOf(g, b);
      const ow = (o: number) => (o ? g.name(o - 1) : '無人');
      if (card === 4) {
        lines.push(
          { p: Number(d.ownerB) ? Number(d.ownerB) - 1 : undefined, text: `${na}：${ow(Number(d.ownerA))} → ${ow(Number(d.ownerB))}` },
          { p: Number(d.ownerA) ? Number(d.ownerA) - 1 : undefined, text: `${nb}：${ow(Number(d.ownerB))} → ${ow(Number(d.ownerA))}` },
        );
        return { ...base, fx: 'card-info', head: `${who}交換了${na}與${nb}的地主`, lines };
      }
      lines.push(
        { p: Number(d.ownerA) ? Number(d.ownerA) - 1 : undefined, text: `${na}房屋：${Number(d.levelA ?? 0)}級 → ${Number(d.levelB ?? 0)}級` },
        { p: Number(d.ownerB) ? Number(d.ownerB) - 1 : undefined, text: `${nb}房屋：${Number(d.levelB ?? 0)}級 → ${Number(d.levelA ?? 0)}級` },
      );
      return { ...base, fx: 'card-info', head: `${who}交換了${na}與${nb}的房屋`, lines };
    }
    case 9:
    case 10: {
      const refs = (d.lots as number[]) ?? [];
      const was = (d.was as number[]) ?? [];
      const name = lotNameOf(g, Number(d.ref));
      const street = refs.length > 1 ? `${name}路段` : name;
      const m = new Map<number, number>();
      refs.forEach((r, i) => {
        const l = lotRecOf(g, r);
        if (!l || !l.owner || l.level === was[i]) return;
        m.set(l.owner - 1, (m.get(l.owner - 1) ?? 0) + 1);
      });
      for (const [p, n] of m) lines.push({ p, text: card === 9 ? `${n}處房屋加蓋一層` : `${n}處建築被夷為平地` });
      if (!lines.length) lines.push({ text: card === 9 ? '沒有房屋可以加蓋' : '沒有建築受損' });
      return {
        ...base,
        fx: card === 9 ? 'card-good' : 'card-bad',
        head: card === 9 ? `${who}對${street}使用天使卡：整條路段加蓋一層` : `${who}對${street}使用惡魔卡：整條路段夷為平地`,
        lines,
      };
    }
    case 11:
    case 12: {
      const ref = Number(d.ref);
      const from = Number(d.from);
      if (!Number.isFinite(ref) || !ref || !Number.isFinite(from)) return null;
      const name = lotNameOf(g, ref);
      const l = lotRecOf(g, ref);
      const owner = l?.owner ? l.owner - 1 : undefined;
      lines.push({ p: owner, text: card === 11 ? `${name}建築（${from}級）被夷為平地` : `${name}建築 ${from}級 → ${l?.level ?? 0}級` });
      return { ...base, fx: 'card-bad', head: `${who}對${owner !== undefined ? g.name(owner) + '的' : ''}${name}使用${cardName(card)}`, lines };
    }
    case 13: {
      const item = d.tool ? (TOOLS[Number(d.tool) - 1]?.name ?? '道具') : cardName(Number(d.got));
      lines.push({ p: t, text: `失去${item}` }, { p: me, text: `得到${item}` });
      return { ...base, fx: 'card-bad', head: `${who}搶走${whom}的${item}`, lines };
    }
    case 15: {
      for (const p of (d.who as number[]) ?? []) lines.push({ p, text: '冬眠5天，不能行動' });
      if (!lines.length) lines.push({ text: '沒有人被催眠' });
      return { ...base, fx: 'card-bad', head: `${who}使用冬眠卡：其他人冬眠5天`, lines };
    }
    case 24:
    case 25: {
      const up = card === 24;
      const st = g.stocks.stocks[Number(d.slot)];
      const before = Number(d.before);
      const after = Number(d.after);
      if (!st || !Number.isFinite(before) || !Number.isFinite(after)) return null;
      const diff = after - before;
      const pct = before ? (diff / before) * 100 : 0;
      for (const [p, shares] of (d.holders as [number, number][]) ?? []) {
        const sh = Number.isFinite(shares) ? shares : 0;
        lines.push({ p, text: `持有${fmtInt(sh)}股${diff ? '' : '，市值不變'}`, amount: Math.round(sh * diff) });
      }
      if (!lines.length) lines.push({ text: '沒有玩家持有這支股票' });
      const sign = diff > 0 ? '+' : diff < 0 ? '-' : '';
      return {
        ...base,
        fx: 'card-info',
        head: `${who}對${st.name}使用${cardName(card)}！`,
        lines,
        stockHero: {
          up,
          badge: cardName(card),
          name: st.name,
          oldP: formatPrice(before),
          newP: formatPrice(after),
          deltaTxt: `${diff ? `${sign}${formatPrice(Math.abs(diff))}（${sign}${Math.abs(pct).toFixed(1)}%）` : '已在'}${up ? '強制漲停' : '強制跌停'}`,
        },
      };
    }
    case 26: {
      const tax = Number(d.tax);
      if (!Number.isFinite(tax)) return null;
      lines.push({ p: t, text: '繳納現金的兩成作為稅金', amount: -tax }, { p: me, text: '收到稅金（存入存款）', amount: tax });
      return { ...base, fx: 'card-bad', head: `${who}對${whom}查稅：抽取${yuan(tax)}稅金！`, lines };
    }
    case 29: {
      if (!whom) return null;
      lines.push({ p: me, text: `與${whom}同盟7天` }, { p: t, text: `與${who}同盟7天` });
      return { ...base, fx: 'card-info', head: `${who}與${whom}結盟：7天內互不收過路費`, lines };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 5. Upstream Event Result Box + Live Vector Event FX (event-result.ts + event-fx.ts)
// ---------------------------------------------------------------------------
const ER_TONE: Record<string, 'good' | 'bad' | 'info'> = {
  award: 'good',
  subsidy: 'good',
  gain: 'good',
  bonus: 'good',
  release: 'good',
  blessed: 'good',
  'stock-up': 'good',
  'company-up': 'good',
  'price-up': 'good',
  birthday: 'good',
  'stock-resume': 'good',
  'stock-sell': 'info',
  auction: 'info',
  'card-good': 'good',
  'card-info': 'info',
  none: 'info',
};

const ER_TAG: Record<string, string> = {
  award: '表揚',
  subsidy: '補助',
  gain: '進帳',
  bonus: '紅利',
  tax: '繳稅',
  fine: '罰款',
  steal: '挪用',
  quake: '地震',
  flood: '山洪',
  rain: '豪雨',
  jam: '塞車',
  'price-up': '漲價',
  haunt: '鬧鬼',
  auction: '拍賣',
  'bank-stop': '銀行',
  'bank-refuse': '銀行',
  loan: '貸款',
  'stock-halt': '股市',
  'stock-resume': '股市',
  'stock-up': '股市',
  'stock-down': '股市',
  'company-up': '企業',
  'company-down': '企業',
  'stock-loss': '股票',
  'stock-sell': '股票',
  release: '釋放',
  extend: '延長',
  blessed: '保佑',
  cursed: '作祟',
  vehicle: '交通',
  birthday: '生日',
  cards: '點券',
  alien: '外星人',
  monster: '怪獸',
  explosion: '氣爆',
  typhoon: '颱風',
  tornado: '龍捲風',
  prison: '坐牢',
  hospital: '住院',
  abroad: '出國',
  abduct: '綁架',
  demolish: '拆除',
  expropriate: '徵收',
};

const STAMP_DEF: Record<string, [string, number]> = {
  'bank-stop': ['停止放款', 0xffe8243c],
  'bank-refuse': ['拒絕往來', 0xffe8243c],
  loan: ['冒名貸款', 0xffc0392b],
  'stock-halt': ['暫停交易', 0xffe8243c],
  'stock-resume': ['恢復交易', 0xff1f9d55],
  extend: ['延長3天', 0xffc0392b],
};

function mergeResultLines(lines: ResultLine[]): ResultLine[] {
  const out: (ResultLine & { n?: number })[] = [];
  for (const l of lines) {
    const cleanAmt = typeof l.amount === 'number' && Number.isFinite(l.amount) ? l.amount : undefined;
    const same = out.find(o => o.p === l.p && o.text === l.text);
    if (same) {
      same.n = (same.n ?? 1) + 1;
      if (cleanAmt !== undefined) same.amount = (same.amount ?? 0) + cleanAmt;
    } else {
      out.push({ ...l, amount: cleanAmt });
    }
  }
  return out.map(o => (o.n ? { ...o, text: `${o.text}（${o.n}處）` } : o));
}

function drawSpinCoin(x: number, y: number, r: number, spin: number, alpha: number) {
  const sx = Math.max(0.18, Math.abs(Math.cos(spin)));
  const a = Math.round(clamp01(alpha) * 255);
  if (a < 8) return;
  draw.fillEllipse(x, y, r * sx, r, argb(a, 202, 138, 0), 10);
  draw.fillEllipse(x, y, r * sx * 0.84, r * 0.84, argb(a, 255, 214, 66), 10);
  if (sx > 0.52) {
    draw.textCenter('$', x, y - 6, 12, argb(a, 138, 84, 0), 0, false);
  }
}

function drawEventVectorFx(
  fx: string,
  u: number,
  nowMs: number,
  stageW: number,
  pts: { x: number; y: number }[],
  centerPt: { x: number; y: number },
  board: BoardRenderer,
  hasWinner: boolean,
) {
  const fade = clamp01((1 - u) * 4.5);
  const cx = centerPt.x;
  const cy = centerPt.y;

  if (fx === 'award' || fx === 'subsidy' || fx === 'gain' || fx === 'bonus' || fx === 'stock-sell' || fx === 'card-good') {
    const targets = pts.length ? pts : [centerPt];
    for (let ti = 0; ti < targets.length; ti++) {
      const q = targets[ti];
      const glow = Math.sin(clamp01(u * 1.4) * Math.PI);
      draw.softGlowCircle(q.x, q.y - 26, 66, 0xffe65a, Math.round(145 * glow), true);
      for (let i = 0; i < 12; i++) {
        const d = (i * 0.038 + ti * 0.06) % 0.45;
        const t = (u - d) / 0.42;
        if (t < 0) continue;
        const dx = (((i * 47) % 68) - 34) * 0.85;
        const gy = q.y - 14;
        const py = t < 1 ? gy - (1 - t * t) * 185 : gy - Math.max(0, Math.sin(Math.min(1, (t - 1) * 2.2) * Math.PI)) * 20;
        const a = t < 1 ? 1 : clamp01(1.85 - (t - 1) * 1.1);
        drawSpinCoin(q.x + dx, py, 8.5, i * 1.2 + u * 16, a);
      }
    }
    return;
  }

  if (fx === 'tax' || fx === 'fine' || fx === 'steal') {
    const isSteal = fx === 'steal' && pts.length >= 2;
    const dst = isSteal ? pts[0] : null;
    const targets = isSteal ? pts.slice(1) : pts.length ? pts : [centerPt];
    for (let ti = 0; ti < targets.length; ti++) {
      const q = targets[ti];
      const pulse = Math.sin(clamp01(u * 2) * Math.PI);
      draw.strokeEllipse(q.x, q.y - 4, 24 + 32 * u, 10 + 13 * u, 3, argb(Math.round(165 * pulse), 255, 79, 79), 18);
      for (let i = 0; i < 12; i++) {
        const t = (u - (i * 0.028)) / 0.6;
        if (t < 0 || t > 1.35) continue;
        const ang = -Math.PI * (0.18 + (i / 11) * 0.64);
        const sp = 75 + (i % 3) * 24;
        let px: number;
        let py: number;
        if (dst) {
          const m = easeOut(clamp01(t));
          px = q.x + (dst.x - q.x) * m + Math.cos(ang) * sp * 0.32 * Math.sin(m * Math.PI);
          py = (q.y - 26) + ((dst.y - 26) - (q.y - 26)) * m - Math.sin(m * Math.PI) * 92;
        } else {
          px = q.x + Math.cos(ang) * sp * t;
          py = q.y - 24 + Math.sin(ang) * sp * t - t * t * 120;
        }
        drawSpinCoin(px, py, 7.5, i + u * 18, clamp01(1.35 - t));
      }
      if (u > 0.08) {
        const a = Math.round(clamp01((u - 0.08) * 5) * fade * 255);
        draw.textCenter('-$', q.x, q.y - (64 + 28 * u), 20, argb(a, 255, 108, 108), 1, false);
      }
    }
    return;
  }

  if (fx === 'quake') {
    if (u < 0.82) {
      const amp = 6.5 * (1 - easeOut(u));
      board.setShake(Math.sin(nowMs * 0.16) * amp, Math.cos(nowMs * 0.21) * amp * 0.65);
    } else {
      board.setShake(0, 0);
    }
    const grow = easeOut(u * 1.6);
    const targets = pts.length ? pts : [centerPt];
    for (let ti = 0; ti < Math.min(4, targets.length); ti++) {
      const q = targets[ti];
      for (let arm = 0; arm < 4; arm++) {
        const a0 = arm * 1.57 + ti * 0.7 + 0.35;
        let lx = q.x;
        let ly = q.y;
        const steps = Math.max(1, Math.round(5 * grow));
        for (let k = 1; k <= steps; k++) {
          const a = a0 + Math.sin(k * 2.1 + arm) * 0.45;
          const nx = lx + Math.cos(a) * 14;
          const ny = ly + Math.sin(a) * 8;
          draw.line(lx, ly, nx, ny, 5.5, argb(Math.round(175 * fade), 255, 242, 214));
          draw.line(lx, ly, nx, ny, 2.8, argb(Math.round(235 * fade), 30, 14, 4));
          lx = nx;
          ly = ny;
        }
      }
      for (let i = 0; i < 6; i++) {
        const s = clamp01(u * 1.5 - i * 0.06);
        const a = Math.round(120 * Math.sin(s * Math.PI) * fade);
        draw.circle(q.x + Math.cos(i * 1.7) * 32 * s, q.y - 10 - 38 * s, 8 + 13 * s, argb(a, 204, 176, 138));
      }
    }
    return;
  }

  if (fx === 'flood') {
    const rise = Math.sin(clamp01(u * 1.15) * Math.PI);
    const rx = 115 * (0.4 + 0.6 * rise);
    const ry = 56 * (0.4 + 0.6 * rise);
    draw.fillEllipse(cx, cy, rx * 1.07, ry * 1.08, argb(Math.round(185 * rise), 122, 88, 46), 22);
    draw.fillEllipse(cx, cy, rx, ry, argb(Math.round(220 * rise), 38, 108, 176), 22);
    draw.fillEllipse(cx - rx * 0.18, cy - ry * 0.22, rx * 0.48, ry * 0.34, argb(Math.round(135 * rise), 126, 198, 245), 16);
    for (let r = 0; r < 3; r++) {
      const f = 0.45 + r * 0.22 + Math.sin(nowMs / 160 + r) * 0.03;
      draw.strokeEllipse(cx, cy, rx * f, ry * f, 2.2, argb(Math.round(190 * rise), 255, 255, 255), 20);
    }
    return;
  }

  if (fx === 'rain') {
    const rf = Math.pow(Math.sin(clamp01(u) * Math.PI), 0.4);
    draw.rect(0, 46, stageW, SCREEN_H - 46, argb(Math.round(115 * rf), 16, 24, 52));
    if (u > 0.22 && u < 0.27) draw.rect(0, 46, stageW, SCREEN_H - 46, argb(95, 255, 255, 255), true);
    for (let i = 0; i < 72; i++) {
      const py = 46 + (((i * 59 + nowMs * 0.72) % (SCREEN_H - 20)));
      const px = ((i * 97 + py * 0.18) % (stageW + 40)) - 20;
      draw.line(px, py, px - 6, py + 19, 1.8, argb(Math.round(215 * rf), 210, 232, 255));
    }
    return;
  }

  if (fx === 'jam') {
    const blink = (Math.floor(nowMs / 250) & 1) === 1;
    const a = Math.round((blink ? 85 : 32) * fade);
    draw.gradRectV(0, 46, stageW, 56, argb(a, 255, 170, 0), argb(0, 255, 170, 0));
    draw.gradRectV(0, SCREEN_H - 64, stageW, 64, argb(0, 255, 170, 0), argb(a, 255, 170, 0));
    // Upstream event-fx.ts:330: 3 colorful honking cars with blinking amber hazard lights around each jammed driver!
    const targets = pts.length ? pts : [centerPt];
    const carCols = [0xffe8243c, 0xff2d7ff9, 0xff2bb673];
    const carOffs: readonly [number, number][] = [[-56, -8], [54, 4], [-8, 30]];
    for (const q of targets) {
      carOffs.forEach(([dx, dy], ci) => {
        const ca = Math.round(clamp01(u * 4 - ci * 0.3) * fade * 255);
        if (ca < 10) return;
        const x = q.x + dx;
        const y = q.y + dy;
        const bodyCol = (carCols[ci] & 0x00ffffff) | (ca << 24);
        draw.roundRect(x - 19, y - 10, 38, 18, 6, bodyCol);
        draw.roundRect(x - 9, y - 16, 18, 8, 3, argb(Math.round(ca * 0.88), 255, 255, 255));
        draw.circle(x - 10, y + 8, 4.5, argb(ca, 34, 34, 34));
        draw.circle(x + 10, y + 8, 4.5, argb(ca, 34, 34, 34));
        const hazCol = blink ? argb(ca, 255, 207, 58) : argb(ca, 122, 90, 0);
        draw.rect(x - 19, y - 5, 5, 5, hazCol);
        draw.rect(x + 14, y - 5, 5, 5, hazCol);
      });
      if (blink) {
        const ha = Math.round(fade * 240);
        for (let hi = 0; hi < 3; hi++) {
          const hr = 12 + hi * 9;
          for (let s = 0; s < 5; s++) {
            const a0 = -2.35 + (s / 5) * 1.55;
            const a1 = -2.35 + ((s + 1) / 5) * 1.55;
            draw.smoothLine(
              q.x + Math.cos(a0) * hr, q.y - 46 + Math.sin(a0) * hr,
              q.x + Math.cos(a1) * hr, q.y - 46 + Math.sin(a1) * hr,
              2.6, argb(ha, 255, 225, 74),
            );
          }
        }
      }
    }
    if (blink) {
      draw.textCenter('交通壅塞！', cx, cy - 86, 20, argb(Math.round(240 * fade), 255, 214, 68), 1);
    }
    return;
  }

  if (fx === 'price-up' || fx === 'haunt') {
    const up = fx === 'price-up';
    if (!up) draw.rect(0, 46, stageW, SCREEN_H - 46, argb(Math.round(115 * Math.sin(u * Math.PI)), 42, 0, 74));
    const targets = pts.length ? pts : [centerPt];
    const col = up ? 0xffffd23f : 0xffb98cff;
    for (let i = 0; i < Math.min(6, targets.length); i++) {
      const q = targets[i];
      const s = clamp01(u * 1.3 - i * 0.06);
      const y = q.y - 18 - (up ? s : 1 - s) * 66;
      const a = Math.round(Math.sin(s * Math.PI) * 245);
      if (a > 8) {
        const c = (col & 0x00ffffff) | (a << 24);
        if (up) {
          draw.fillTri(q.x, y - 16, q.x - 13, y, q.x + 13, y, c);
          draw.rect(q.x - 5, y, 10, 14, c);
        } else {
          draw.fillTri(q.x, y + 16, q.x - 13, y, q.x + 13, y, c);
          draw.rect(q.x - 5, y - 14, 10, 14, c);
          // Upstream event-fx.ts:388: swaying translucent white cartoon ghost rising from each haunted lot!
          const gx = q.x + Math.sin(nowMs / 220 + i) * 12;
          const gy = q.y - 32 - s * 62;
          const ga = Math.round(a * 0.88);
          draw.circle(gx, gy, 15, argb(ga, 244, 240, 255));
          draw.rect(gx - 15, gy, 30, 15, argb(ga, 244, 240, 255));
          for (let w = 0; w < 3; w++) {
            const wx = gx - 10 + w * 10;
            const wy = gy + 15 + Math.sin(nowMs / 95 + w * 1.7 + i) * 2.5;
            draw.circle(wx, wy, 5.2, argb(ga, 244, 240, 255));
          }
          draw.circle(gx - 5.5, gy - 1, 2.8, argb(ga, 42, 22, 64));
          draw.circle(gx + 5.5, gy - 1, 2.8, argb(ga, 42, 22, 64));
          draw.fillEllipse(gx, gy + 7, 3, 4.2, argb(ga, 42, 22, 64), 10);
        }
      }
    }
    const ta = Math.round(clamp01(u * 4) * fade * 255);
    draw.textCenter(up ? '地價 ▲30%' : '地價 ▼30%', cx, cy - 96, 28, up ? argb(ta, 255, 225, 74) : argb(ta, 218, 180, 255), 1);
    return;
  }

  if (fx === 'stock-up' || fx === 'stock-down' || fx === 'company-up' || fx === 'company-down' || fx === 'stock-loss') {
    const up = fx === 'stock-up' || fx === 'company-up';
    const cw = 360;
    const chH = 148;
    const x0 = Math.round((stageW - cw) * 0.5);
    const y0 = 66;
    draw.roundRect(x0 - 12, y0 - 12, cw + 24, chH + 24, 14, argb(Math.round(178 * fade), 8, 16, 42));
    for (let i = 1; i < 4; i++) {
      draw.rect(x0, y0 + (chH * i) / 4, cw, 1, argb(Math.round(70 * fade), 160, 186, 255));
    }
    const col = up ? argb(Math.round(245 * fade), 255, 62, 62) : argb(Math.round(245 * fade), 24, 198, 108);
    const gProg = easeOut(u * 1.45);
    const segs = 8;
    const maxSeg = gProg * segs;
    let prevX = x0;
    let prevY = y0 + (up ? 0.85 : 0.18) * chH;
    let tipX = prevX;
    let tipY = prevY;
    let lastDx = 1;
    let lastDy = up ? -0.5 : 0.5;
    for (let i = 1; i <= segs; i++) {
      if (i - 1 >= maxSeg) break;
      const frac = Math.min(1, maxSeg - (i - 1));
      const tr = i / segs;
      const val = (up ? 1 - tr : tr) * 0.7 + 0.15 + (i % 2 ? -0.07 : 0.06) * (i < segs ? 1 : 0);
      const tx = x0 + (cw * i) / segs;
      const ty = y0 + val * chH;
      const nx = prevX + (tx - prevX) * frac;
      const ny = prevY + (ty - prevY) * frac;
      draw.smoothLine(prevX, prevY, nx, ny, 5.0, col);
      lastDx = tx - prevX;
      lastDy = ty - prevY;
      tipX = nx;
      tipY = ny;
      prevX = tx;
      prevY = ty;
    }
    // Upstream event-fx.ts:463: crisp directional arrowhead at the advancing chart tip!
    const ang = Math.atan2(lastDy, lastDx);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    draw.fillTri(
      tipX + ca * 14, tipY + sa * 14,
      tipX - ca * 7 - sa * 10, tipY - sa * 7 + ca * 10,
      tipX - ca * 7 + sa * 10, tipY - sa * 7 - ca * 10,
      col,
    );
    draw.textCenter(up ? '▲ 上漲' : '▼ 下跌', x0 + cw * 0.5, y0 + 10, 20, col, 1);
    return;
  }

  if (fx === 'auction' || STAMP_DEF[fx]) {
    const [txt, col] = fx === 'auction' ? [hasWinner ? '成交' : '流標', hasWinner ? 0xffe8243c : 0xff6b6b6b] : STAMP_DEF[fx];
    const t = clamp01(u / 0.18);
    const sc = 2.1 - 1.1 * easeOut(t);
    const a = Math.round(clamp01(t * 2) * fade * 255);
    const sx = stageW * 0.5;
    const sy = 152;
    if (t >= 1 && u < 0.45) {
      const r = (u - 0.18) / 0.27;
      draw.strokeEllipse(sx, sy, 90 + r * 72, 42 + r * 38, 4 * (1 - r), (col & 0x00ffffff) | (Math.round((1 - r) * 180) << 24), 22);
    }
    // Upstream event-fx.ts:408: tilted diagonal rubber stamp (-10°) slamming onto screen!
    const tilt = -0.17;
    const ca = Math.cos(tilt);
    const sa = Math.sin(tilt);
    const hw = ((txt.length * 28 + 38) * sc) * 0.5;
    const hh = (56 * sc) * 0.5;
    const pt = (lx: number, ly: number) => ({ x: sx + lx * ca - ly * sa, y: sy + lx * sa + ly * ca });
    const p0 = pt(-hw, -hh), p1 = pt(hw, -hh), p2 = pt(hw, hh), p3 = pt(-hw, hh);
    const colA = (col & 0x00ffffff) | (a << 24);
    draw.fillPoly4(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y, p3.x, p3.y, argb(Math.round(a * 0.9), 255, 255, 255));
    draw.smoothLine(p0.x, p0.y, p1.x, p1.y, 4.5, colA);
    draw.smoothLine(p1.x, p1.y, p2.x, p2.y, 4.5, colA);
    draw.smoothLine(p2.x, p2.y, p3.x, p3.y, 4.5, colA);
    draw.smoothLine(p3.x, p3.y, p0.x, p0.y, 4.5, colA);
    const q0 = pt(-hw + 6, -hh + 6), q1 = pt(hw - 6, -hh + 6), q2 = pt(hw - 6, hh - 6), q3 = pt(-hw + 6, hh - 6);
    draw.smoothLine(q0.x, q0.y, q1.x, q1.y, 1.8, colA);
    draw.smoothLine(q1.x, q1.y, q2.x, q2.y, 1.8, colA);
    draw.smoothLine(q2.x, q2.y, q3.x, q3.y, 1.8, colA);
    draw.smoothLine(q3.x, q3.y, q0.x, q0.y, 1.8, colA);
    draw.textCenter(txt, sx, sy - 12, 20, colA, 0);
    return;
  }

  if (fx === 'blessed' || fx === 'release') {
    const targets = pts.length ? pts : [centerPt];
    for (const q of targets) {
      const glow = Math.sin(clamp01(u) * Math.PI);
      draw.softGlowCircle(q.x, q.y - 30, 62, 0xffe870, Math.round(160 * glow), true);
      draw.strokeEllipse(q.x, q.y - 54, 24, 8, 3, argb(Math.round(230 * glow), 255, 244, 150), 18);
    }
    return;
  }

  if (fx === 'cursed' || fx === 'vehicle') {
    const targets = pts.length ? pts : [centerPt];
    const colHex = fx === 'cursed' ? 0x6a2ca8 : 0x5a5a5a;
    for (const q of targets) {
      for (let i = 0; i < 8; i++) {
        const s = clamp01(u * 1.4 - i * 0.06);
        const a = Math.round(150 * Math.sin(s * Math.PI) * fade);
        draw.circle(q.x + Math.cos(i * 1.9) * 28 * s, q.y - 16 - 48 * s, 10 + 14 * s, rgb(colHex, a));
      }
    }
    return;
  }

  if (fx === 'cards') {
    // Upstream event-fx.ts:545: 8 cards flying up from player & spinning into golden coupons!
    const targets = pts.length ? pts : [centerPt];
    for (const q of targets) {
      for (let i = 0; i < 8; i++) {
        const t = clamp01((u - i * 0.05) / 0.7);
        if (t <= 0) continue;
        const dx = (i - 3.5) * 16;
        const px = q.x + dx * (1 + t);
        const py = q.y - 40 - 94 * easeOut(t);
        const ca = Math.round(clamp01((1 - t) * 3) * 255);
        const spinW = Math.max(2, Math.round(18 * Math.abs(Math.cos(t * Math.PI * 3))));
        const h = 24;
        const fill = t < 0.5 ? argb(ca, 255, 255, 255) : argb(ca, 255, 225, 74);
        const rim = t < 0.5 ? argb(ca, 33, 96, 207) : argb(ca, 185, 130, 0);
        draw.roundRect(px - spinW * 0.5 - 1.5, py - h * 0.5 - 1.5, spinW + 3, h + 3, 4, rim);
        draw.roundRect(px - spinW * 0.5, py - h * 0.5, spinW, h, 3, fill);
      }
    }
    return;
  }

  if (fx === 'birthday') {
    const cols = [0xffffd84a, 0xffff5c8a, 0xff5cd6ff, 0xff9dff7a, 0xffc38cff];
    for (let i = 0; i < 32; i++) {
      const ph = (u * 1.2 + (i * 0.09) % 0.6) % 1;
      const px = 20 + ((i * 67) % (stageW - 40)) + Math.sin(ph * 6 + i) * 18;
      const py = 54 + ph * (SCREEN_H - 90);
      const a = Math.round(Math.sin(ph * Math.PI) * 240);
      draw.rect(px, py, 8, 5, (cols[i % 5] & 0x00ffffff) | (a << 24));
    }
  }
}

export function createEventResultModal(
  game: Game,
  r: ResultBoxData,
  board: BoardRenderer,
  opts: { spot?: { x: number; y: number } | null; refs?: number[]; players?: number[] },
  paceScale: number,
  resolve: () => void,
): ModalView {
  const lines = mergeResultLines(r.lines);
  const tone = ER_TONE[r.fx] ?? 'bad';
  const tag = r.tag ?? ER_TAG[r.fx] ?? '';
  const hasWinner = lines.some(l => l.p !== undefined);

  const stageW = 733;
  const maxVisibleRows = Math.min(5, Math.max(1, lines.length));
  const heroH = r.stockHero ? 82 : 0;
  const rowH = 36;
  const boxW = Math.min(504, stageW - 44);
  const titleLinesEst = r.head.length > 26 ? 2 : 1;
  const headH = titleLinesEst === 2 ? 48 : 28;
  const boxH = Math.min(SCREEN_H - 96, 36 + headH + heroH + maxVisibleRows * rowH + 30);
  const bx = Math.round((stageW - boxW) * 0.5);
  const subjectInit = opts.spot ? board.project(opts.spot.x, opts.spot.y) : null;
  const atTop = !!(subjectInit && subjectInit.y > SCREEN_H - boxH - 42);
  const by = atTop ? 64 : SCREEN_H - boxH - 18;

  // Upstream Android 1.4.2 event-result.ts: RESULT_MIN_MS = 2000 (+1s readable hold!)
  const extra = Math.max(0, lines.length - 1);
  const minMs = 2000;
  const autoMs = Math.max(minMs + 350 * extra, Math.round((2800 + 500 * extra) * paceScale));
  const t0 = host.now();
  let scrollRow = 0;
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    board.setShake(0, 0);
    resolve();
  };

  const preferLots =
    r.fx === 'haunt' ||
    r.fx === 'price-up' ||
    r.fx === 'demolish' ||
    r.fx === 'expropriate' ||
    r.fx === 'quake' ||
    r.fx === 'burn';

  return {
    blocksBoard: true,
    focusY: atTop ? 0.68 : 0.28,
    update(_dtMs, nowMs) {
      if (done) return;
      const elapsed = nowMs - t0;
      if (lines.length > 5) {
        if (input.down) scrollRow = Math.min(lines.length - 5, scrollRow + 1);
        else if (input.up) scrollRow = Math.max(0, scrollRow - 1);
      }
      if (elapsed >= minMs && (input.confirm || input.cancel || input.tapped)) {
        if (input.tapped) input.consumeTap();
        finish();
        return;
      }
      if (elapsed >= autoMs) finish();
    },
    render(nowMs) {
      const elapsed = Math.max(0, nowMs - t0);
      // 1. Live upstream vector event FX over the map board (2000ms)
      const fxU = clamp01(elapsed / 2000);
      const pts: { x: number; y: number }[] = [];
      if (preferLots && opts.refs?.length) {
        for (const ref of opts.refs) {
          const lp = board.lotWorldPos(ref);
          if (lp) pts.push(board.project(lp.x, lp.y));
        }
      } else if (opts.players?.length) {
        for (const pid of opts.players) {
          const pos = board.actorWorldPos(pid);
          if (pos) pts.push(board.project(pos.x, pos.y));
        }
      } else if (opts.refs?.length) {
        for (const ref of opts.refs) {
          const lp = board.lotWorldPos(ref);
          if (lp) pts.push(board.project(lp.x, lp.y));
        }
      }
      const centerPt = opts.spot ? board.project(opts.spot.x, opts.spot.y) : { x: stageW * 0.5, y: 210 };
      if (elapsed < 2100) {
        drawEventVectorFx(r.fx, fxU, nowMs, stageW, pts, centerPt, board, hasWinner);
      }

      // 2. Exact upstream .msg.er-box (event-result.css + card-result.css + theme-jq.css 獎狀 + theme-cn.css)!
      const pop = easeOut(clamp01(elapsed / 180));
      const ry = by + Math.round((1 - pop) * (atTop ? -14 : 18));
      const isJq = draw.uiTheme === 'jq';
      const isLight = draw.isLightThemeBox(false);
      const rowPadX = isJq ? Math.round(boxW * 0.092) + 4 : 14;

      if (isJq) {
        // Exact theme-jq.css:66-77 獎狀 certificate frame!
        draw.roundRect(bx - 3, ry - 3, boxW + 6, boxH + 6, 12, 0xffc8161d);
        draw.pushClip(bx, ry, boxW, boxH);
        if (!bank.drawPicInBox('maps/remake/jiqing/frame-award.png', bx, ry, boxW, boxH, 'stretch')) {
          draw.roundRectGradV(bx, ry, boxW, boxH, 10, 0xfffbf2d8, 0xfff0e0b6);
        }
        draw.popClip();
      } else {
        draw.msgBox(bx, ry, boxW, boxH, { radius: 22, purpleRing: true, jewels: false, dashed: false });
      }

      // Overlapping top pill pair (.er-head: golden/banner .er-cat + green/blue/red .er-tag)
      const catW = Math.max(76, texts.measure(r.title, 15, 0) + 28);
      const tagW = tag ? Math.max(58, texts.measure(tag, 15, 1) + 26) : 0;
      const pillGap = tag ? (isJq ? 14 : 8) : 0;
      const pairW = catW + pillGap + tagW;
      const pairX = Math.round(bx + (boxW - pairW) * 0.5);
      const pairY = ry - 17;
      if (isJq) {
        if (!bank.drawPicInBox('maps/remake/jiqing/banner.png', pairX - 6, pairY - 2, catW + 12, 34, 'stretch')) {
          draw.roundRectGradV(pairX, pairY, catW, 30, 3, 0xffd21c22, 0xffa00f15);
        }
        draw.textCenter(r.title, pairX + catW * 0.5, pairY + 6, 15, 0xffffe58a, 1);
      } else {
        draw.candyButton(pairX, pairY, catW, 30, r.title, 'gold', { px: 15 });
      }
      if (tag) {
        const tagX = pairX + catW + pillGap;
        if (tone === 'info') {
          draw.roundRect(tagX, pairY + 3, tagW, 30, 15, 0xff1a4fa8);
          draw.roundRect(tagX, pairY, tagW, 30, 15, 0xffffffff);
          draw.roundRectGradV(tagX + 2.5, pairY + 2.5, tagW - 5, 25, 12.5, 0xff8ec5ff, 0xff2d7ff9);
          draw.textCenter(tag, tagX + tagW * 0.5, pairY + 5, 15, 0xffffffff, 1);
        } else {
          draw.candyButton(tagX, pairY, tagW, 30, tag, tone === 'good' ? 'yes' : 'no', { px: 15 });
        }
      }

      // Centered headline (.er-title: #ffe14a on classic, #b3131b on JQ 獎狀, theme accent on CN/QM/MS)
      const headCol = isJq ? 0xffb3131b : isLight ? draw.msgSubColor(false) : 0xffffe14a;
      draw.textWrap(r.head, bx + rowPadX, ry + 22, boxW - rowPadX * 2, 15, headCol, 4, isLight ? 0 : 1, true, 2);

      // Optional Stock Red/Black Card Hero Panel (exact upstream .sc-hero, card-result.css)
      let listY = ry + 24 + headH;
      if (r.stockHero) {
        const sh = r.stockHero;
        const hx = bx + rowPadX;
        const hw = boxW - rowPadX * 2;
        const hh = 74;
        const topC = sh.up ? 0xffff6b6b : 0xff43d37f;
        const botC = sh.up ? 0xffd7192b : 0xff12894a;
        const badgeInk = sh.up ? 0xffd7192b : 0xff12894a;
        draw.roundRect(hx, listY + 3, hw, hh, 14, argb(72, 0, 0, 0));
        draw.roundRect(hx, listY, hw, hh, 14, 0xffffffff);
        draw.roundRectGradV(hx + 2.5, listY + 2.5, hw - 5, hh - 5, 11.5, topC, botC);
        // Top row: white badge pill + bold stock name
        const bW = Math.max(48, texts.measure(sh.badge, 12, 0) + 18);
        const nameW = texts.measure(sh.name, 15, 1);
        const topRowX = Math.round(hx + (hw - (bW + 8 + nameW)) * 0.5);
        draw.roundRect(topRowX, listY + 7, bW, 20, 10, 0xffffffff);
        draw.textCenter(sh.badge, topRowX + bW * 0.5, listY + 8, 12, badgeInk, 0);
        draw.text(sh.name, topRowX + bW + 8, listY + 7, 15, 0xffffffff, 1);
        // Middle row: oldPrice ▲/▼ newPrice
        const pxStr = `${sh.oldP}  ${sh.up ? '▲' : '▼'}  ${sh.newP}`;
        draw.textCenter(pxStr, hx + hw * 0.5, listY + 28, 20, 0xffffffff, 1, false);
        // Bottom row: dark translucent delta pill
        const dW = Math.min(hw - 24, texts.measure(sh.deltaTxt, 12, 0) + 22);
        draw.roundRect(Math.round(hx + (hw - dW) * 0.5), listY + 52, dW, 18, 9, argb(75, 0, 0, 0));
        draw.textCenter(sh.deltaTxt, hx + hw * 0.5, listY + 53, 12, 0xffffffff, 0);
        listY += heroH;
      }

      // Result rows (.er-row: crisp white rounded pills + 6px left player-color stripe + dark ink!)
      for (let i = 0; i < maxVisibleRows; i++) {
        const l = lines[scrollRow + i];
        if (!l) break;
        const rowSlide = easeOut(clamp01((elapsed - i * 85) / 220));
        const rowX = bx + rowPadX - Math.round((1 - rowSlide) * 14);
        const rowW = boxW - rowPadX * 2;
        const rowY = listY + i * rowH;
        const rh = rowH - 6;
        const pl = l.p !== undefined ? game.players[l.p] : undefined;
        const ch = pl ? CHARACTERS[pl.character] : undefined;

        // Crisp white pill card + solid character-color dot right after character name
        draw.roundRect(rowX, rowY + 1.5, rowW, rh, 12, argb(48, 0, 0, 0));
        draw.roundRect(rowX, rowY, rowW, rh, 12, argb(244, 255, 255, 255));

        let tx = rowX + 16;
        if (pl) {
          draw.circlePortrait(pl.character, rowX + 20, rowY + rh * 0.5, 11.5, 0xff8ea6d0, 0xffffffff);
          const nm = playerName(pl);
          const nmW = draw.text(nm, rowX + 37, rowY + 6, 15, 0xff1b1208, 0);
          draw.charDot(rowX + 37 + nmW + 9.5, rowY + rh * 0.5, ch?.color ?? 0xffbf2e, 4.4, true);
          tx = rowX + 37 + Math.min(82, nmW) + 22;
        } else {
          draw.circle(rowX + 18, rowY + rh * 0.5, 4.5, 0xffc97a00);
          draw.circle(rowX + 18, rowY + rh * 0.5, 3.2, 0xffffbf2e);
          tx = rowX + 30;
        }
        const hasAmt = typeof l.amount === 'number' && Number.isFinite(l.amount) && l.amount !== 0;
        const amtStr = hasAmt ? `${l.amount! > 0 ? '+' : '-'}${fmtInt(Math.abs(l.amount!))}元` : '';
        const amtW = hasAmt ? texts.measure(amtStr, 15, 0, false) + 12 : 0;
        draw.textFit(l.text, tx, rowY + 6, Math.max(40, rowX + rowW - 12 - amtW - tx), 15, 0xff2a1a0a, 0);
        if (hasAmt) {
          draw.textRight(amtStr, rowX + rowW - 10, rowY + 6, 15, l.amount! > 0 ? 0xff138a36 : 0xffd0202e, 0, false);
        }
      }

      // Footer prompt (.er-tap with gentle er-bob once RESULT_MIN_MS elapses!)
      const canClose = elapsed >= minMs;
      const bobY = canClose ? Math.round(Math.sin(nowMs * 0.0065) * 1.8) : 0;
      const foot = lines.length > 5 ? '上下滑動檢視 · 點擊繼續' : canClose ? '點擊繼續' : '事件結算中…';
      const footCol = isJq ? 0xff7a1010 : isLight ? draw.msgSubColor(false) : (canClose ? 0xffdfe8ff : argb(150, 220, 232, 250));
      draw.textCenter(foot, bx + boxW * 0.5, ry + boxH - 22 + bobY, 12, footCol, 0);
    },
  };
}
