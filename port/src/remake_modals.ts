/**
 * Dedicated Interactive PS Vita UIs & Result Cutscenes for ALL 6 Remake Themed Maps:
 *  - 105 大富翁城 (Casino: Baccarat, Blackjack, Hold'em, ZJH, Niuniu, Roulette, Sic Bo, Hi-Lo, 5-Reel Slots)
 *  - 106 歌舞伎町 (Kabukicho: Pachinko/Pachislot machines, Prize Exchange, Kakuhen Dice Keep, Gang/Incident FX)
 *  - 107 激情歲月 (Jiqing: Era Cards, Verdicts, Study, Free FX)
 *  - 110 開元盛世 (Chang'an: Tang Imperial Exam with real question bank, Cockfight odds, Dice Hall, Post)
 *  - 111 清明上河 (Qingming: Bianhe Dock, Tiger Hunt, Boar Forest, Yanqing Wrestling, Sun Erniang Shell Bowls, 5-Reel Gang Slot)
 *  - 112/113 盛世起航 (Shengshi: Sea Dock, Course Chart, Sea Encounters, Multi-Mode Port/Gate/Yard/Guild/Bank/Shop Desk, 4 Sea Mini-Games)
 */
import { argb, bank, BTN, draw, host, input, lang, popEase, rgb, SCREEN_H, SCREEN_W, T, texts } from './bridge';
import { SS_FAR_PORT, SS_HOME_KINDS, SS_HOME_REP, SS_HOME_WEALTH, SS_PORTS } from '../../upstream/game/src/core/shengshi-data';
import { audio, casinoSfx, cnSound, Sfx } from './audio';
import { createSsDeskModal as createRichSsDeskModal, createSsSailModal } from './shengshi_ui';
import { getPlayableMaps } from './maps';
import { drawCardArt, drawPortrait, drawToolArt, fmtInt, money, type ModalView } from './modals';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { cardDef, cardName } from '../../upstream/game/src/core/modules/cards';
import { KB_TOOLS } from '../../upstream/game/src/core/modules/kb-data';
import { toolDef } from '../../upstream/game/src/core/modules/tools';
import type { Game } from '../../upstream/game/src/core/game';
import { Rng } from '../../upstream/game/src/core/rng';
import {
  BALLS_PER_BUY,
  BUY_POINTS,
  HIGH_GAMES,
  MEDALS_PER_BUY,
  PACHI,
  Pachinko,
  Pachislot,
  SLOT_BET,
  SLOT_BIG,
  SLOT_BIG_BOOST,
  SLOT_CAP,
  startChance,
  type Role,
} from '../../upstream/game/src/core/modules/kb-machines';
import { JQ_FAC_PLATE } from '../../upstream/game/src/core/modules/jq-data';
import { HOLD_SECS, HOLD_WRESTLE } from '../../upstream/game/src/core/qingming';
import { JUYI_SETS, LING, gradeOf, lingText } from '../../upstream/game/src/core/qingming-ling';
import {
  bandAt,
  bandsAt,
  boarKind,
  BOARS,
  boarWave,
  HIT_DAMAGE,
  MIN_RUN,
  pickSpot,
  redZone,
  sliderAt,
  spotXY,
  STRIKE_RECOVER,
  sweepSecs,
  THROW_STUN,
  tigerPace,
  WRESTLE_SECS,
  YAN_AT,
  YAN_DAMAGE,
  type Area,
  type Band,
  type SpotAt,
} from '../../upstream/game/src/ui/screens/qm-logic';
import {
  CANNON_FLY,
  CANNON_HULL,
  cannonAim,
  cannonHit,
  cannonLand,
  cannonSail,
  cannonSpeed,
  flagCount,
  flagPace,
  flagString,
  helmGeo,
  helmPace,
  helmPrize,
  helmSpawn,
  helmWrecked,
  starAt,
  starGrade,
  starPoints,
  starRounds,
  starWorth,
  type HelmRock,
} from '../../upstream/game/src/ui/screens/ss-games-logic';
import {
  COCK_NAMES,
  COCK_PICKS,
  COCK_TYPES,
  cockOdds,
  EXAM_RANKS,
  type CockAsk,
  type CockType,
  type DiceBetAsk,
  type ExamAsk,
} from '../../upstream/game/src/core/changan';
import {
  BANKER_TABLE,
  bestHand,
  betLabel,
  bjValue,
  GAME_NAMES,
  RED,
  rouletteWins,
  tableLine,
  WHEEL,
  type CasinoGame,
  type CasinoResult,
  type RouletteBet,
  type ZjhHandRecord,
} from '../../upstream/game/src/core/modules/casino';
import {
  HALL_GAME,
  HALL_NAMES,
  HILO_MAX,
  SICBO_TRIPLE,
  SLOT_AUTO,
  WATER,
  type SlotSpinShow,
} from '../../upstream/game/src/core/casino-rules';
import { zjhHand } from '../../upstream/game/src/core/modules/zjh';
import * as Slot5 from '../../upstream/game/src/core/modules/slot5';
import {
  type SsChoiceAsk,
  type SsCourseAsk,
  type SsDeskAnswer,
  type SsDeskAsk,
  type SsGameAsk,
} from '../../upstream/game/src/core/shengshi';
import { SS_CANNON, SS_FLAGS, SS_GAME_NAME, SS_HELM, SS_STAR } from '../../upstream/game/src/core/shengshi-data';
import type { Answer, Ask, GameEvent } from '../../upstream/game/src/core/types';

type FxEvent = Extract<GameEvent, { t: 'fx' }>;
const STAGE_W = 733;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Formats casino amounts as 「籌碼」 inside 大富翁城 (chipsOnly), or standard $ elsewhere. */
function isChipMode(game: Game): boolean {
  return Boolean((game.rules as { chipsOnly?: boolean } | undefined)?.chipsOnly || game.settings.mapId === 105);
}

function fmtCasino(game: Game, n: number): string {
  const rules = game.rules as { price?: (v: number) => string } | undefined;
  return rules?.price ? rules.price(n) : money(n);
}

function chipShort(game: Game, v: number): string {
  if (isChipMode(game)) return Math.round(v / 100).toLocaleString('en-US');
  return v >= 10000 ? `${Math.round(v / 10000)}萬` : v >= 1000 ? `${Math.round(v / 1000)}千` : String(v);
}

const LUX_BTN_PICS: Record<'gold' | 'red' | 'black' | 'green' | 'off', string> = {
  gold: 'maps/remake/casino/lux/ui-btn-gold.png',
  red: 'maps/remake/casino/lux/ui-btn-red.png',
  black: 'maps/remake/casino/lux/ui-btn-black.png',
  green: 'maps/remake/casino/lux/ui-btn-green.png',
  off: 'maps/remake/casino/lux/ui-btn-off.png',
};

/** 1:1 Android 1.4.2 Luxury Hall / Square Button using the real drawn `ui-btn-*.png` textures! */
function drawLuxBtn(
  bx: number,
  by: number,
  bw: number,
  bh: number,
  label: string,
  style: 'gold' | 'red' | 'black' | 'green' | 'off' = 'gold',
  opts?: { px?: number; focused?: boolean; disabled?: boolean },
) {
  const eff = opts?.disabled ? 'off' : style;
  const px = opts?.px ?? 16;
  const picPath = LUX_BTN_PICS[eff];
  const drew = bank.drawPicInBox(picPath, bx, by, bw, bh, 'stretch');
  if (!drew) {
    const r = 11;
    if (eff === 'off') {
      draw.roundRect(bx, by, bw, bh, r, 0xff44403a);
    } else if (eff === 'black') {
      draw.roundRect(bx, by + 3, bw, bh, r, argb(150, 0, 0, 0));
      draw.roundRect(bx, by, bw, bh, r, argb(190, 241, 207, 115));
      draw.roundRect(bx + 1.5, by + 1.5, bw - 3, bh - 3, r - 1.5, argb(215, 14, 12, 10));
    } else if (eff === 'red') {
      draw.roundRect(bx, by + 3, bw, bh, r, 0xff5a0a0e);
      draw.roundRectGradV(bx + 1, by + 1, bw - 2, bh - 2, r - 1, 0xffe8413a, 0xff921218);
    } else if (eff === 'green') {
      draw.roundRect(bx, by + 3, bw, bh, r, 0xff0d4a22);
      draw.roundRectGradV(bx + 1, by + 1, bw - 2, bh - 2, r - 1, 0xff36c868, 0xff147036);
    } else {
      draw.roundRect(bx, by + 3, bw, bh, r, 0xff6b4510);
      draw.roundRectGradV(bx + 1, by + 1, bw - 2, bh - 2, r - 1, 0xfffff1b0, 0xffc4902c, 0xfff1cf73);
    }
  }
  if (opts?.focused && !opts?.disabled) {
    draw.strokeRoundRect(bx - 1, by - 1, bw + 2, bh + 2, 12, 2.2, 0xfffff6b8);
  }
  const textCol = eff === 'gold' ? 0xff2a1804 : eff === 'off' ? 0xffa8a298 : eff === 'black' ? 0xfffff3c8 : 0xffffffff;
  const stroke = eff === 'gold' || eff === 'off' ? 0 : 1;
  draw.textFit(T(label), bx + 8, by + Math.round((bh - px) * 0.5) - 1, bw - 16, px, textCol, stroke, 'center');
}

const CARD_RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const CARD_SUITS = ['♠', '♥', '♦', '♣'];
const CARD_SUIT_FILES = ['s', 'h', 'd', 'c'];

type CasinoDeck = 'blackjack' | 'baccarat' | 'holdem' | 'zjh' | 'niuniu';
const DECK_OF_GAME: Record<CasinoGame, CasinoDeck> = {
  roulette: 'blackjack',
  blackjack: 'blackjack',
  baccarat: 'baccarat',
  holdem: 'holdem',
  sicbo: 'zjh',
  zjh: 'zjh',
  niuniu: 'niuniu',
};
const HALL_TYPE_OF_GAME: Record<CasinoGame, number> = {
  niuniu: 5,
  blackjack: 6,
  baccarat: 7,
  holdem: 8,
  zjh: 9,
  roulette: 5,
  sicbo: 9,
};

/** Shared persistent Casino visual state across consecutive ask/fx modals (1:1 Android 1.4.2). */
const CASINO_DECKS: CasinoDeck[] = ['blackjack', 'baccarat', 'holdem', 'zjh', 'niuniu'];
let hiloDeck: CasinoDeck = 'baccarat';
let hiloPrevLen = 0;
let hiloPrevCard = -1;
let hiloFlipCard = -1;
let hiloFlipStartMs = 0;
const DEFAULT_SLOT_GRID: number[][] = [
  [3, 7, 4],
  [5, 2, 6],
  [8, 0, 3],
  [4, 6, 1],
  [7, 3, 10],
];
let lastSlotGrid: number[][] = DEFAULT_SLOT_GRID.map(c => c.slice());
let lastSlotCoins: Slot5.Coins = DEFAULT_SLOT_GRID.map(c => c.map(() => null));

/** Renders a luxury playing card with optional highlight, dim, 3D rotateY flip, diagonal 咪牌 corner peel, fly-in deal, or slam/toss reaction! */
function drawPlayingCard(
  cardIdx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  faceDown = false,
  deck: CasinoDeck = 'baccarat',
  opts?: {
    highlight?: boolean;
    dim?: boolean;
    peel?: number;
    flip?: number;
    fly?: { fromX: number; fromY: number; t: number };
    react?: { kind: 'slam' | 'toss'; t: number };
  },
) {
  let dx = x;
  let dy = y;
  let dw = w;
  let dh = h;
  let ang = 0;
  let alpha = 255;

  // 1. Fly-in deal from card shoe
  if (opts?.fly && opts.fly.t < 1) {
    const t = clamp(opts.fly.t, 0, 1);
    const e = 1 - Math.pow(1 - t, 3);
    dx = opts.fly.fromX + (x - opts.fly.fromX) * e;
    dy = opts.fly.fromY + (y - opts.fly.fromY) * e - Math.sin(e * Math.PI) * 18;
    const sc = 0.58 + 0.42 * e;
    dw = w * sc;
    dh = h * sc;
    dx += (w - dw) * 0.5;
    dy += (h - dh) * 0.5;
    ang = (1 - e) * 0.28;
  }

  // 2. Slam (lift + smash down onto felt) or Toss (limp slide + tilt away)
  if (opts?.react && opts.react.t > 0) {
    const rt = clamp(opts.react.t, 0, 1);
    if (opts.react.kind === 'slam') {
      if (rt < 0.36) {
        const u = rt / 0.36;
        const e = u * u * (3 - 2 * u);
        dy -= 24 * e;
        const sc = 1 + 0.16 * e;
        dw *= sc;
        dh *= sc;
        dx -= (dw - w) * 0.5;
        dy -= (dh - h) * 0.5;
        ang -= 0.08 * e;
      } else if (rt < 0.54) {
        const u = (rt - 0.36) / 0.18;
        const e = 1 - u;
        dy -= 24 * e * e;
        const sc = 1 + 0.16 * e * e - Math.sin(u * Math.PI) * 0.04;
        dw *= sc;
        dh *= sc;
        dx -= (dw - w) * 0.5;
        dy -= (dh - h) * 0.5;
        ang -= 0.08 * e;
      } else {
        const b = Math.exp(-(rt - 0.54) * 12) * Math.sin((rt - 0.54) * 32) * 3.5;
        dy += b;
      }
    } else {
      const e = 1 - Math.pow(1 - rt, 2);
      dx += 26 * e;
      dy += 20 * e;
      ang += 0.32 * e;
      alpha = Math.round(255 * (1 - 0.32 * e));
    }
  }

  // 3. 3D rotateY flip (0 = full back, 0.5 = edge, 1 = full face)
  let effFaceDown = faceDown || cardIdx < 0;
  let flipScaleX = 1;
  if (opts?.flip !== undefined && opts.flip >= 0 && opts.flip < 1) {
    const f = clamp(opts.flip, 0, 1);
    effFaceDown = f < 0.5 ? true : cardIdx < 0;
    flipScaleX = Math.max(0.05, Math.abs(Math.cos(f * Math.PI)));
    dy -= Math.sin(f * Math.PI) * 8;
  }

  const drawW = Math.max(4, dw * flipScaleX);
  const drawX = dx + (dw - drawW) * 0.5;
  const tint = opts?.dim ? argb(alpha, 122, 122, 134) : argb(alpha, 255, 255, 255);

  if (opts?.highlight && !effFaceDown && flipScaleX > 0.65) {
    // Soft golden aura + crisp thin rectangular gold rim tightly matching the sharp-cornered poker card!
    draw.softGlowCircle(drawX + drawW * 0.5, dy + dh * 0.5, Math.max(drawW, dh) * 0.56, 0xffe05a, Math.round(alpha * 0.36), true);
    if (Math.abs(ang) <= 0.008) {
      draw.outlineRect(drawX - 1.5, dy - 1.5, drawW + 3, dh + 3, 1.5, argb(Math.round(alpha * 0.94), 255, 224, 108));
    }
  }

  const peel = opts?.peel;
  if (peel !== undefined && peel > 0 && peel < 1 && cardIdx >= 0 && flipScaleX > 0.85) {
    // 1:1 咪牌 diagonal corner squeeze: card face exposed from bottom-right corner diagonally as back peels back!
    drawPlayingCard(cardIdx, dx, dy, dw, dh, false, deck, { dim: opts?.dim });
    const p = clamp(peel, 0, 1);
    const revFrac = p;
    const coverH = Math.max(4, Math.round(dh * (1 - revFrac * 0.88)));
    const cornerCut = Math.round(dw * revFrac * 0.95);
    // Top untouched back strip + left unpeeled wedge
    draw.pushClip(dx, dy, dw, coverH);
    drawPlayingCard(-1, dx, dy, dw, dh, true, deck);
    draw.popClip();
    if (cornerCut < dw - 4) {
      draw.pushClip(dx, dy + coverH, Math.max(2, dw - cornerCut), dh - coverH);
      drawPlayingCard(-1, dx, dy, dw, dh, true, deck);
      draw.popClip();
    }
    // Curled diagonal corner fold crease (metallic cream-gold triangle reflecting light!)
    const fx0 = dx + Math.max(2, dw - cornerCut);
    const fy0 = dy + dh;
    const fx1 = dx + dw;
    const fy1 = dy + coverH;
    const foldW = Math.min(dw - 4, cornerCut * 0.58 + 10);
    const foldH = Math.min(dh - 4, (dh - coverH) * 0.58 + 10);
    draw.fillTri(fx0, fy1, fx1, fy1, fx0, fy0, argb(230, 246, 232, 198));
    draw.fillTri(fx0, fy1, fx0 + foldW * 0.65, fy1 - foldH * 0.45, fx1, fy1, argb(215, 212, 176, 108));
    draw.smoothLine(fx0, fy0, fx1, fy1, 2.4, 0xffffea98);
    bank.drawPicInBox('maps/remake/casino/lux/p-squeeze-frame.png', dx - 4, dy - 4, dw + 8, dh + 8, 'contain', argb(210, 255, 255, 255));
    return;
  }

  const drawTex = (picPath: string): boolean => {
    const tex = bank.pic(picPath, false);
    if (!tex) return false;
    if (Math.abs(ang) > 0.008) {
      drawRotatedQuad4(tex.id, drawX + drawW * 0.5, dy + dh * 0.5, drawW, dh, ang, tint);
      return true;
    }
    return bank.drawPicInBox(picPath, drawX, dy, drawW, dh, 'stretch', tint);
  };

  if (effFaceDown) {
    if (drawTex(`maps/remake/casino/deck/${deck}/back.png`)) return;
    if (drawTex('maps/remake/casino/deck/baccarat/back.png')) return;
    draw.roundRectGradV(drawX, dy, drawW, dh, 8, argb(alpha, 34, 68, 152), argb(alpha, 18, 36, 86));
    draw.strokeRoundRect(drawX, dy, drawW, dh, 8, 2, argb(alpha, 255, 220, 120));
    if (drawW > 22) draw.textCenter('★', drawX + drawW * 0.5, dy + dh * 0.5 - 10, 18, argb(alpha, 255, 226, 120), 0);
    return;
  }
  const r = cardIdx % 13;
  const s = Math.floor(cardIdx / 13) % 4;
  const rStr = CARD_RANKS[r] ?? 'A';
  if (drawTex(`maps/remake/casino/deck/${deck}/${rStr}${CARD_SUIT_FILES[s]}.png`)) return;
  if (deck !== 'baccarat' && drawTex(`maps/remake/casino/deck/baccarat/${rStr}${CARD_SUIT_FILES[s]}.png`)) return;

  const isRed = s === 1 || s === 2;
  draw.roundRect(drawX, dy, drawW, dh, 8, opts?.dim ? argb(alpha, 150, 150, 160) : argb(alpha, 255, 253, 248));
  draw.strokeRoundRect(drawX, dy, drawW, dh, 8, 2, opts?.highlight ? 0xffffd840 : 0xffc8b898);
  if (drawW > 24) {
    const col = isRed ? 0xffd01c28 : 0xff1c2230;
    draw.text(rStr, drawX + 6, dy + 4, 15, col, 0, false);
    draw.textCenter(CARD_SUITS[s] ?? '♠', drawX + drawW * 0.5, dy + dh * 0.5 - 10, 22, col, 0, false);
  }
}

/** Visual Slam (dual gold shockwave + 18 radiating gold sparks) / Toss (8 warm dust puffs) matching casino.ts:235-245! */
function drawCardReactFx(cx: number, cy: number, kind: 'slam' | 'toss', t: number) {
  if (t <= 0 || t >= 1) return;
  if (kind === 'slam') {
    if (t < 0.36) return;
    const u = clamp((t - 0.36) / 0.64, 0, 1);
    const r1 = 18 + u * 116;
    const a1 = Math.round((1 - u) * 235);
    draw.strokeEllipse(cx, cy, r1, r1 * 0.62, 3.6 * (1 - u * 0.5), argb(a1, 255, 226, 112), 24);
    if (u > 0.1) {
      const u2 = clamp((u - 0.1) / 0.9, 0, 1);
      const r2 = 12 + u2 * 96;
      draw.strokeEllipse(cx, cy, r2, r2 * 0.62, 2.4 * (1 - u2 * 0.5), argb(Math.round((1 - u2) * 195), 255, 246, 196), 20);
    }
    for (let k = 0; k < 18; k++) {
      const ang = (k * 20 + ((k * 37) % 11)) * (Math.PI / 180);
      const dist = (56 + ((k * 29) % 68)) * (1 - Math.pow(1 - u, 2.2));
      const sx = cx + Math.cos(ang) * dist;
      const sy = cy + Math.sin(ang) * dist * 0.72;
      const sz = (3.4 + (k % 3) * 1.4) * (1 - u * 0.75);
      const sa = Math.round((1 - u) * 245);
      draw.circle(sx, sy, sz, k % 3 === 0 ? argb(sa, 255, 250, 210) : argb(sa, 255, 206, 72));
    }
  } else {
    if (t < 0.14) return;
    const u = clamp((t - 0.14) / 0.86, 0, 1);
    for (let k = 0; k < 8; k++) {
      const ang = (-0.5 + (k / 7) * Math.PI * 1.4);
      const dist = (24 + (k % 3) * 16) * u;
      const px = cx + 16 + Math.cos(ang) * dist;
      const py = cy + 12 + Math.sin(ang) * dist * 0.7;
      const rad = 7 + u * 16;
      draw.circle(px, py, rad, argb(Math.round((1 - u) * 90), 210, 198, 176));
    }
  }
}

/** Festive falling gold & crimson casino confetti ribbons across full 960x544 stage! */
function drawCasinoConfetti(elMs: number, count = 28) {
  if (elMs <= 0) return;
  const cols = [0xffffd84a, 0xffff4d6d, 0xff5ce684, 0xff4dd2ff, 0xfffff2b8, 0xffff9f1c];
  for (let i = 0; i < count; i++) {
    const seed = (i * 197 + 53) % 997;
    const speed = 0.11 + (seed % 7) * 0.022;
    const x0 = ((seed * 13) % (SCREEN_W - 40)) + 20;
    const sway = Math.sin(elMs * 0.004 + i * 1.3) * 26;
    const y = ((elMs * speed + (seed * 7) % 580) % (SCREEN_H + 40)) - 20;
    const w = 6 + (i % 4) * 2;
    const h = 3 + (i % 3) * 2;
    const col = cols[i % cols.length];
    draw.rect(x0 + sway, y, w, h, col);
  }
}

/** Crisp rounded Chinese/Casino pip die (1 & 4 crimson, 2/3/5/6 ink), shared across Casino/Chang'an/Kabukicho. */
function drawPipDie(val: number, dx: number, dy: number, sz: number, opts?: { glow?: boolean; dropped?: boolean; alpha?: number }) {
  const a = opts?.alpha ?? 255;
  const v = clamp(Math.round(val), 1, 6);
  if (opts?.glow) {
    draw.softGlowCircle(dx + sz * 0.5, dy + sz * 0.5, sz * 0.85, 0xffe04a, 185, true);
  }
  const r = Math.max(6, Math.round(sz * 0.2));
  draw.roundRect(dx - 2, dy - 2, sz + 4, sz + 4, r + 2, opts?.glow ? argb(a, 255, 226, 72) : argb(a, 138, 106, 64));
  draw.roundRect(dx, dy, sz, sz, r, opts?.dropped ? argb(a, 180, 178, 186) : argb(a, 251, 245, 232));
  const isRed = v === 1 || v === 4;
  const pipCol = opts?.dropped ? argb(a, 110, 108, 118) : isRed ? argb(a, 206, 36, 28) : argb(a, 30, 22, 18);
  const pr = v === 1 ? sz * 0.145 : sz * 0.095;
  const P: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [[0.28, 0.28], [0.72, 0.72]],
    3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
    4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
    5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
    6: [[0.28, 0.24], [0.72, 0.24], [0.28, 0.5], [0.72, 0.5], [0.28, 0.76], [0.72, 0.76]],
  };
  for (const [px, py] of P[v]) {
    draw.circle(dx + sz * px, dy + sz * py, pr, pipCol);
  }
  if (opts?.dropped) {
    draw.smoothLine(dx + 6, dy + 6, dx + sz - 6, dy + sz - 6, 4, argb(235, 228, 42, 42));
    draw.smoothLine(dx + sz - 6, dy + 6, dx + 6, dy + sz - 6, 4, argb(235, 228, 42, 42));
  }
}

// ===========================================================================
// 1. 105 大富翁城 (Hall Picker, Luxury Tables, Square Games & Animated Results)
// ===========================================================================
type BaccSide = 'B' | 'P' | 'T';
const baccaratRoad: BaccSide[] = [];

export function resetBaccaratRoad() {
  baccaratRoad.length = 0;
  lastSlotGrid = DEFAULT_SLOT_GRID.map(c => c.slice());
  lastSlotCoins = DEFAULT_SLOT_GRID.map(c => c.map(() => null));
  hiloPrevLen = 0;
  hiloPrevCard = -1;
  hiloFlipCard = -1;
  hiloFlipStartMs = 0;
}

export function recordBaccaratOutcome(winner: 'banker' | 'player' | 'tie' | string) {
  const s: BaccSide = winner === 'banker' ? 'B' : winner === 'player' ? 'P' : 'T';
  baccaratRoad.push(s);
  if (baccaratRoad.length > 120) baccaratRoad.shift();
}

function getGameBaccaratRoad(game: Game): readonly BaccSide[] {
  const r = (game.rules as { road?: BaccSide[] } | undefined)?.road;
  return Array.isArray(r) ? r : baccaratRoad;
}

interface BigRoadCell {
  c: number;
  r: number;
  w: 'B' | 'P';
  ties: number;
  last: boolean;
}

/** Exact upstream baccarat-road.ts algorithm: 6-row columns with dragon-tail right turns at the bottom! */
function buildDragonBigRoad(road: readonly BaccSide[]): BigRoadCell[] {
  const ROWS = 6;
  const cells: BigRoadCell[] = [];
  const used = new Set<string>();
  let start = -1;
  let cur: { c: number; r: number } | null = null;
  let last: 'B' | 'P' | null = null;
  let lead = 0;
  for (let i = 0; i < road.length; i++) {
    const m = road[i];
    if (m === 'T') {
      const x = cells[cells.length - 1];
      if (x) x.ties++;
      else lead++;
      continue;
    }
    if (m !== last || !cur) {
      start += 1;
      while (used.has(`${start},0`)) start += 1;
      cur = { c: start, r: 0 };
    } else {
      cur = cur.r < ROWS - 1 && !used.has(`${cur.c},${cur.r + 1}`)
        ? { c: cur.c, r: cur.r + 1 }
        : { c: cur.c + 1, r: cur.r };
    }
    used.add(`${cur.c},${cur.r}`);
    cells.push({ c: cur.c, r: cur.r, w: m, ties: cells.length === 0 ? lead : 0, last: i === road.length - 1 });
    last = m;
  }
  if (road[road.length - 1] === 'T' && cells.length) cells[cells.length - 1].last = true;
  return cells;
}

let _baccMemoRoad: readonly BaccSide[] | null = null;
let _baccMemoLen = -1;
let _baccMemoTail: BaccSide | undefined = undefined;
let _baccMemoCells: BigRoadCell[] = [];
function buildDragonBigRoadCached(road: readonly BaccSide[]): BigRoadCell[] {
  const n = road.length;
  const tail = n > 0 ? road[n - 1] : undefined;
  if (_baccMemoRoad === road && _baccMemoLen === n && _baccMemoTail === tail) {
    return _baccMemoCells;
  }
  _baccMemoRoad = road;
  _baccMemoLen = n;
  _baccMemoTail = tail;
  _baccMemoCells = buildDragonBigRoad(road);
  return _baccMemoCells;
}

const _rlCos = new Float32Array(38);
const _rlSin = new Float32Array(38);

/** Upstream Dark-Glass Baccarat Road Board: stats header + 珠盤路 (莊/閒/和 beads) + dragon-tail 大路 (ties digits & pulse)! */
function drawBaccaratRoad(x: number, y: number, w: number, h: number, road: readonly BaccSide[], nowMs = 0) {
  draw.roundRectGradV(x, y, w, h, 11, argb(218, 16, 14, 12), argb(232, 8, 7, 6));
  draw.strokeRoundRect(x, y, w, h, 11, 1.5, argb(180, 241, 207, 115));

  const n = road.length;
  let bCnt = 0;
  let pCnt = 0;
  for (let i = 0; i < n; i++) {
    if (road[i] === 'B') bCnt++;
    else if (road[i] === 'P') pCnt++;
  }
  const tCnt = n - bCnt - pCnt;
  const compact = w < 360;
  const maxRows = 6;
  const gy = y + 22;
  const gh = h - 28;
  const cellSz = Math.max(9, Math.min(compact ? 14 : 26, Math.floor(gh / maxRows)));
  const gridH = cellSz * maxRows;
  const pulse = 0.55 + 0.45 * Math.sin((nowMs || host.now()) * 0.008);

  const beadCols = compact ? 5 : 6;
  const bx0 = x + 8;
  const bw = beadCols * cellSz;
  const gx = bx0 + bw + 8;
  const gw = Math.max(cellSz * 4, x + w - 8 - gx);
  const bigCols = Math.max(4, Math.floor(gw / cellSz));
  const realGw = bigCols * cellSz;
  const totalBeadCols = Math.ceil(n / maxRows);
  const beadStart = totalBeadCols <= beadCols ? 0 : (totalBeadCols - beadCols) * maxRows;
  const rad = Math.max(3.5, cellSz * 0.4);

  const cells = buildDragonBigRoadCached(road);
  let maxC = -1;
  for (let i = 0; i < cells.length; i++) if (cells[i].c > maxC) maxC = cells[i].c;
  const off = Math.max(0, maxC + 1 - bigCols);

  // Pass 1: Both dark grids + gridlines together (1 untextured batch!)
  const gridBg = argb(120, 4, 6, 8);
  const gridLn = argb(42, 241, 207, 115);
  draw.rect(bx0, gy, bw, gridH, gridBg);
  draw.rect(gx, gy, realGw, gridH, gridBg);
  for (let c = 0; c <= beadCols; c++) draw.rect(bx0 + c * cellSz, gy, 1, gridH, gridLn);
  for (let r = 0; r <= maxRows; r++) draw.rect(bx0, gy + r * cellSz, bw, 1, gridLn);
  for (let c = 0; c <= bigCols; c++) draw.rect(gx + c * cellSz, gy, 1, gridH, gridLn);
  for (let r = 0; r <= maxRows; r++) draw.rect(gx, gy + r * cellSz, realGw, 1, gridLn);

  // Pass 2: ALL Bead Plate circles + Big Road pulse/rings/tie slashes (zero interleaving with text!)
  for (let i = beadStart; i < n; i++) {
    const idx = i - beadStart;
    const c = Math.floor(idx / maxRows);
    const r = idx % maxRows;
    const cx = bx0 + (c + 0.5) * cellSz;
    const cy = gy + (r + 0.5) * cellSz;
    const m = road[i];
    const col = m === 'B' ? 0xffd6242a : m === 'P' ? 0xff2266dc : 0xff1c9844;
    if (i === n - 1) draw.circle(cx, cy, rad + 1.8 + pulse * 1.4, argb(Math.round(140 + 100 * pulse), 255, 226, 92));
    draw.circle(cx, cy, rad, col);
  }
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.c < off) continue;
    if (cell.last) {
      const cx = gx + (cell.c - off + 0.5) * cellSz;
      const cy = gy + (cell.r + 0.5) * cellSz;
      draw.circle(cx, cy, rad + 1.8 + pulse * 1.4, argb(Math.round(135 + 105 * pulse), 255, 224, 82));
    }
  }
  const ringTh = Math.max(1.8, cellSz * 0.14);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.c < off) continue;
    const cx = gx + (cell.c - off + 0.5) * cellSz;
    const cy = gy + (cell.r + 0.5) * cellSz;
    draw.strokeEllipse(cx, cy, rad, rad, ringTh, cell.w === 'B' ? 0xffff424a : 0xff4694ff, 14);
  }
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.c < off || cell.ties <= 0) continue;
    const cx = gx + (cell.c - off + 0.5) * cellSz;
    const cy = gy + (cell.r + 0.5) * cellSz;
    draw.smoothLine(cx - rad * 0.72, cy + rad * 0.72, cx + rad * 0.72, cy - rad * 0.72, 2.0, 0xff3ee074);
  }

  // Pass 3: ALL text (header + bead letters + Big Road tie counts) batched in shared text atlas!
  if (compact) {
    draw.text(`莊${bCnt}`, x + 8, y + 5, 11, 0xffff6a72, 0);
    draw.text(`閒${pCnt}`, x + 46, y + 5, 11, 0xff6cb4ff, 0);
    draw.text(`和${tCnt}`, x + 84, y + 5, 11, 0xff5ce68a, 0);
    draw.textRight(n ? `${n}局` : '路單', x + w - 8, y + 5, 11, 0xffd9c79a, 0);
  } else {
    const pct = (v: number) => (n ? `${Math.round((v * 100) / n)}%` : '—');
    draw.text('路單', x + 10, y + 4, 12, 0xfff1cf73, 0);
    draw.text(`莊 ${bCnt} (${pct(bCnt)})`, x + 52, y + 4, 12, 0xffff6a72, 0);
    draw.text(`閒 ${pCnt} (${pct(pCnt)})`, x + 154, y + 4, 12, 0xff6cb4ff, 0);
    draw.text(`和 ${tCnt} (${pct(tCnt)})`, x + 256, y + 4, 12, 0xff5ce68a, 0);
    draw.textRight(n ? `全圖 ${n} 局` : '首局開牌後自動紀錄', x + w - 10, y + 4, 12, 0xffd9c79a, 0);
  }
  if (cellSz >= 13) {
    const fs = Math.max(8, Math.round(cellSz * 0.52));
    for (let i = beadStart; i < n; i++) {
      const idx = i - beadStart;
      const c = Math.floor(idx / maxRows);
      const r = idx % maxRows;
      const cx = bx0 + (c + 0.5) * cellSz;
      const cy = gy + (r + 0.5) * cellSz;
      const m = road[i];
      const ch = m === 'B' ? '莊' : m === 'P' ? '閒' : '和';
      draw.textCenter(ch, cx, cy - fs * 0.52, fs, 0xffffffff, 0, false);
    }
  }
  if (cellSz >= 12) {
    const ts = Math.max(8, Math.round(cellSz * 0.48));
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell.c < off || cell.ties <= 1) continue;
      const cx = gx + (cell.c - off + 0.5) * cellSz;
      const cy = gy + (cell.r + 0.5) * cellSz;
      draw.textCenter(String(cell.ties), cx, cy - ts * 0.5, ts, 0xff88ffaa, 1, false);
    }
  }
}

function drawRotatedQuad4(
  texId: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad: number,
  color = 0xffffffff,
  flipX = false,
) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);
  const hwc = hw * ca, hws = hw * sa;
  const hhc = hh * ca, hhs = hh * sa;
  draw.quad4v(
    texId,
    cx - hwc + hhs, cy - hws - hhc,
    cx + hwc + hhs, cy + hws - hhc,
    cx - hwc - hhs, cy - hws + hhc,
    cx + hwc - hhs, cy + hws + hhc,
    flipX ? 1 : 0, 0, flipX ? 0 : 1, 1,
    color,
  );
}

/** Crisp visible golden-red reticle for Vita stick/D-pad aiming in Tiger Hunt & Boar Forest. */
function drawAimCrosshair(x: number, y: number, nowMs: number) {
  const pulse = 1 + 0.08 * Math.sin(nowMs * 0.012);
  const r = Math.round(18 * pulse);
  draw.softGlowCircle(x, y, r + 10, 0xffe060, 95, true);
  draw.strokeEllipse(x, y, r, r, 2.6, 0xff2b0e06, 20);
  draw.strokeEllipse(x, y, r, r, 1.8, 0xffffea72, 20);
  draw.line(x - r - 8, y, x - 6, y, 2.2, 0xffffea72);
  draw.line(x + 6, y, x + r + 8, y, 2.2, 0xffffea72);
  draw.line(x, y - r - 8, x, y - 6, 2.2, 0xffffea72);
  draw.line(x, y + 6, x, y + r + 8, 2.2, 0xffffea72);
  draw.circle(x, y, 3.2, 0xffff3b30);
}

/** Plays the pre-baked G4–G5 triangle-wave flag tone (matching upstream ss-games.ts FLAG_HZ). */
function playFlagTone(idx: number) {
  const i = clamp(idx | 0, 0, 7);
  if (!audio.sfxPath(`audio/effect/flag_${i}.ogg`)) {
    audio.sfx(Sfx.key);
  }
}

function drawRouletteWheel(
  cx: number,
  cy: number,
  size: number,
  wheelAngle: number,
  ballAngle: number,
  ballFrac: number,
  highlightNum = -1,
) {
  const bowl = bank.pic('maps/remake/casino/lux/p-roulette-bowl.png', false)
    ?? bank.pic('maps/remake/casino/props/roulette-bowl.png', false);
  const turret = bank.pic('maps/remake/casino/lux/p-roulette-turret.png', false);
  const ball = bank.pic('maps/remake/casino/lux/p-roulette-ball.png', false);

  draw.softGlowCircle(cx, cy, size * 0.56, 0xffd25a, 75, false);

  // 1. Stationary wooden outer bowl with brass rim & silver deflectors
  draw.circle(cx, cy, size * 0.44, 0xff1a0c08);
  if (bowl) {
    draw.quad(bowl.id, cx - size * 0.5, cy - size * 0.5, size, size);
  } else {
    draw.circle(cx, cy, size * 0.48, 0xff5a2814);
    draw.strokeEllipse(cx, cy, size * 0.48, size * 0.48, 4, 0xffffd25a, 24);
  }

  // 2. Rotating 37-pocket European number rotor batched in 3 passes (111 -> 4 GXM draws!)
  const rOut = size * 0.355;
  const rNumIn = size * 0.285;
  const rIn = size * 0.22;
  const step = (Math.PI * 2) / 37;
  const showNums = size >= 115;
  const numPx = clamp(Math.round(size * 0.042), 8, 15);
  const baseA = wheelAngle - Math.PI * 0.5 - 0.5 * step;
  for (let i = 0; i <= 37; i++) {
    const a = baseA + i * step;
    _rlCos[i] = Math.cos(a);
    _rlSin[i] = Math.sin(a);
  }
  // Pass 2a: ALL 37 pocket trapezoids (1 untextured batch)
  for (let i = 0; i < 37; i++) {
    const num = WHEEL[i];
    const c0 = _rlCos[i], s0 = _rlSin[i];
    const c1 = _rlCos[i + 1], s1 = _rlSin[i + 1];
    const col = num === highlightNum ? 0xffffd842 : num === 0 ? 0xff169044 : RED.has(num) ? 0xffc81e28 : 0xff1a1d24;
    draw.fillPoly4(
      cx + c0 * rOut, cy + s0 * rOut,
      cx + c1 * rOut, cy + s1 * rOut,
      cx + c1 * rIn, cy + s1 * rIn,
      cx + c0 * rIn, cy + s0 * rIn,
      col,
    );
  }
  // Pass 2b: ALL 37 radial dividers + rings + center disc (1 untextured batch)
  for (let i = 0; i < 37; i++) {
    const c0 = _rlCos[i], s0 = _rlSin[i];
    draw.smoothLine(cx + c0 * rIn, cy + s0 * rIn, cx + c0 * rOut, cy + s0 * rOut, 1.0, WHEEL[i] === highlightNum ? 0xffffffff : 0xffd8b24c);
  }
  draw.strokeEllipse(cx, cy, rOut, rOut, 1.8, 0xffffd864, 28);
  draw.strokeEllipse(cx, cy, rNumIn, rNumIn, 1.0, argb(160, 255, 224, 120), 26);
  draw.circle(cx, cy, rIn, 0xff462210);
  draw.strokeEllipse(cx, cy, rIn, rIn, 1.8, 0xffffd864, 24);
  // Pass 2c: ALL 37 pocket numbers batched in shared text atlas
  if (showNums) {
    const nr = (rOut + rNumIn) * 0.5;
    const halfStep = step * 0.5;
    for (let i = 0; i < 37; i++) {
      const num = WHEEL[i];
      const am = baseA + i * step + halfStep;
      const nx = cx + Math.cos(am) * nr;
      const ny = cy + Math.sin(am) * nr;
      draw.textCenter(String(num), nx, ny - numPx * 0.52, numPx, num === highlightNum ? 0xff3a1800 : 0xfffff6d8, 0, false);
    }
  }

  // 3. Rotating brass center turret
  if (turret) {
    const ts = size * 0.42;
    drawRotatedQuad4(turret.id, cx, cy, ts, ts, wheelAngle * 1.12);
  } else {
    draw.circle(cx, cy, size * 0.12, 0xffffcf4a);
  }

  // 4. Orbiting ivory-silver roulette ball
  const br = size * ballFrac;
  const bx = cx + Math.cos(ballAngle) * br;
  const by = cy + Math.sin(ballAngle) * br;
  const bSz = Math.max(10, Math.round(size * 0.082));
  if (ball) {
    draw.quad(ball.id, bx - bSz * 0.5, by - bSz * 0.5, bSz, bSz);
  } else {
    draw.circle(bx, by, bSz * 0.5, 0xfff8fcff);
  }
}

/** Draws luxury room/table photo clipped cleanly inside a casino modal with subtle scrim. */
function drawCasinoBackdrop(picPath: string, x: number, y: number, w: number, h: number, scrimAlpha = 148) {
  draw.roundRectGradV(x, y, w, h, 24, 0xff165238, 0xff0a261c);
  const pic = bank.pic(picPath, false);
  if (pic) {
    bank.drawPicInBox(picPath, x + 4, y + 4, w - 8, h - 8, 'cover');
    draw.rect(x + 4, y + 4, w - 8, h - 8, argb(scrimAlpha, 8, 14, 16));
  }
  draw.strokeRoundRect(x, y, w, h, 24, 3.5, 0xffffd25a);
  draw.strokeRoundRect(x + 8, y + 8, w - 16, h - 16, 18, 1.4, argb(125, 255, 224, 120));
}

/**
 * Upstream `choose:casino-hall` (casino-hall.ts): 5 horizontal hall plates (plate-5..9.png) +
 * banker big-hand rules preview bar (`GAME_NAMES[game] · 莊家大牌：${BANKER_TABLE[game]}`).
 */
export function createCasinoHallPickerModal(
  game: Game,
  ask: Extract<Ask, { t: 'choose' }>,
  resolve: (ans: number) => void,
): ModalView {
  const opts = ask.options;
  const pl = ask.p !== undefined ? game.players[ask.p] : undefined;
  let sel = Math.max(0, opts.findIndex(o => !o.disabled));
  if (sel < 0) sel = 0;

  for (const o of opts) bank.pic(`maps/remake/casino/plate-${o.value}.png`, false);

  const w = 708;
  const h = 336;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
  const cardGap = 10;
  const n = Math.max(1, opts.length);
  const cardW = Math.min(124, Math.floor((w - 44 - cardGap * (n - 1)) / n));
  const rowW = n * cardW + (n - 1) * cardGap;
  const rowX = Math.round(x + (w - rowW) * 0.5);
  const cardY = y + 72;
  const cardH = 132;

  return {
    blocksBoard: true,
    update() {
      if (input.left || input.up) {
        sel = (sel - 1 + opts.length) % opts.length;
        audio.ui('hover');
      } else if (input.right || input.down) {
        sel = (sel + 1) % opts.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        const o = opts[sel];
        if (o && !o.disabled) {
          audio.ui('yes');
          resolve(o.value);
          return;
        }
        audio.ui('error');
      }
      if (ask.cancellable && input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      for (let i = 0; i < opts.length; i++) {
        const cx = rowX + i * (cardW + cardGap);
        if (input.hitTap(cx, cardY, cardW, cardH)) {
          input.consumeTap();
          sel = i;
          if (opts[i].disabled) {
            audio.ui('error');
          } else {
            audio.ui('yes');
            resolve(opts[i].value);
          }
          return;
        }
      }
      if (ask.cancellable && input.hitTap(x + (w - 136) * 0.5, y + h - 48, 136, 36)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(140, 8, 12, 26));
      drawCasinoBackdrop('maps/remake/casino/lux/r-lobby.png', x, y, w, h, 168);
      draw.ribbon(x + w * 0.5, y + 6, 260, 38, T(ask.title || '選擇賭場'), pl ? { charId: pl.character } : undefined);
      if (ask.text) {
        draw.textCenter(T(ask.text), x + w * 0.5, y + 46, 14, 0xfffff0b8, 1);
      }

      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        const cx = rowX + i * (cardW + cardGap);
        const foc = i === sel;
        const dis = !!o.disabled;
        draw.roundRectGradV(
          cx,
          cardY,
          cardW,
          cardH,
          14,
          dis ? 0xff303646 : foc ? 0xfffff0a6 : 0xff1e344e,
          dis ? 0xff1c202a : foc ? 0xffe6a42a : 0xff101c2e,
        );
        draw.strokeRoundRect(cx, cardY, cardW, cardH, 14, foc ? 3 : 1.6, foc ? 0xffffffff : dis ? 0xff5a6070 : 0xffd2a442);
        const platePath = `maps/remake/casino/plate-${o.value}.png`;
        if (!bank.drawPicInBox(platePath, cx + 8, cardY + 8, cardW - 16, 84, 'contain', dis ? argb(120, 200, 200, 200) : 0xffffffff)) {
          const gKind = HALL_GAME[o.value] ?? 'baccarat';
          draw.textCenter(GAME_NAMES[gKind], cx + cardW * 0.5, cardY + 38, 16, 0xffffea80, 1);
        }
        draw.textFit(T(o.label), cx + 6, cardY + 98, cardW - 12, 15, foc ? 0xff4a1e00 : dis ? 0xff8a92a4 : 0xfffff4d6, foc ? 0 : 1, 'center');
      }

      const cur = opts[sel];
      const curGame = cur ? (HALL_GAME[cur.value] ?? 'baccarat') : 'baccarat';
      const ruleTxt = `${GAME_NAMES[curGame]} · 莊家大牌：${BANKER_TABLE[curGame].replace(/現金/g, '籌碼')}`;
      draw.roundRect(x + 22, y + 216, w - 44, 48, 12, argb(228, 14, 24, 38));
      draw.strokeRoundRect(x + 22, y + 216, w - 44, 48, 12, 1.8, 0xffffd25a);
      draw.textFit(T(ruleTxt), x + 34, y + 231, w - 68, 14, 0xffffea88, 1, 'center');

      if (ask.cancellable) {
        draw.candyButton(x + (w - 136) * 0.5, y + h - 48, 136, 36, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

const ROULETTE_OUT_BETS: { key: string; label: string; pay: string; bet: RouletteBet; style: 'no' | 'ghost' | 'gold' | 'yes' }[] = [
  { key: 'red', label: '紅 Red', pay: '1:1', bet: { kind: 'red' }, style: 'no' },
  { key: 'black', label: '黑 Black', pay: '1:1', bet: { kind: 'black' }, style: 'ghost' },
  { key: 'odd', label: '單 Odd', pay: '1:1', bet: { kind: 'odd' }, style: 'gold' },
  { key: 'even', label: '雙 Even', pay: '1:1', bet: { kind: 'even' }, style: 'yes' },
  { key: 'low', label: '小 1–18', pay: '1:1', bet: { kind: 'low' }, style: 'gold' },
  { key: 'high', label: '大 19–36', pay: '1:1', bet: { kind: 'high' }, style: 'yes' },
  { key: 'd1', label: '第1打 1–12', pay: '2:1', bet: { kind: 'dozen', n: 1 }, style: 'gold' },
  { key: 'd2', label: '第2打 13–24', pay: '2:1', bet: { kind: 'dozen', n: 2 }, style: 'yes' },
  { key: 'd3', label: '第3打 25–36', pay: '2:1', bet: { kind: 'dozen', n: 3 }, style: 'gold' },
];

function formatRouletteBet(b: RouletteBet): string {
  if (b.kind === 'number') return `單號 ${b.n}（1賠35）`;
  if (b.kind === 'dozen') return `第${b.n}打（1賠2）`;
  const o = ROULETTE_OUT_BETS.find(x => x.key === b.kind);
  return o ? `${o.label}（1賠1）` : '紅（1賠1）';
}

const CASINO_GAME_RULES: Record<CasinoGame, string[]> = {
  roulette: ['紅黑・單雙・大小 1賠1', '押一打 1賠2', '押單號 1賠35', '開 0 莊家通吃'],
  blackjack: ['比莊家接近 21 點', '超 21 點爆牌', '黑傑克 1賠1.5', '頭兩張可加倍'],
  baccarat: ['押閒／押莊 1賠1', '莊贏抽水 5%', '押和 1賠8', '標準補牌規則'],
  holdem: ['先下底注看翻牌', '跟注再押一份', '七張取最好五張', '贏兩份 1賠1'],
  sicbo: ['莊家搖三顆骰子', '押大 11–17', '押小 4–10', '豹子莊家通殺'],
  zjh: ['比三張牌連玩三局', '悶牌跟注出一半', '豹子最大', '235 吃豹子'],
  niuniu: ['五張牌湊三張成十', '看四張押 1–3 倍', '牛牛 ×3', '五花牛／炸彈 ×5'],
};

function createCasinoTableModal(game: Game, ask: Record<string, unknown>, resolve: (ans: unknown) => void): ModalView {
  // 1:1 Android 1.4.2 Luxury Hall (casino.ts + casino-lux.css): Full 960x544 VIP Room & Overhead Felt Stage!
  const phase = String(ask.phase ?? 'choose');
  const gameKind = String(
    ask.game ??
      (phase === 'zjh'
        ? 'zjh'
        : phase === 'niuniu'
          ? 'niuniu'
          : phase === 'blackjack' || phase === 'bj-dealer'
            ? 'blackjack'
            : phase === 'holdem' || phase === 'he-banker'
              ? 'holdem'
              : 'baccarat'),
  ) as CasinoGame;
  const deck = DECK_OF_GAME[gameKind] ?? 'baccarat';
  const hall = String(ask.hall ?? GAME_NAMES[gameKind] ?? '賭場');
  const hallPrefix = String(ask.name ?? '');
  const hallLevel = clamp(Number(ask.level ?? 1), 1, 5);
  const pl = game.players[Number(ask.p ?? 0)];
  const bankerPl = game.players[Number(ask.banker ?? -1)];
  const minStake = Math.max(100, Number(ask.min ?? 1000));
  const capVal = Math.max(minStake, Number(ask.cap ?? minStake * 10));
  const maxStake = Math.max(minStake, Math.min(capVal, Number(ask.max ?? capVal)));
  const isFree = Boolean(ask.free);
  const mult = Math.max(1, Number(ask.mult ?? 1));
  const trayVals = [1000, 5000, 10000, 50000].map(v => v * mult).filter(v => v <= Math.max(maxStake, minStake * 10));
  const chips = trayVals.length > 0 ? trayVals.slice(0, 4) : [minStake, minStake * 5, minStake * 10];
  let stake = isFree
    ? minStake
    : clamp(Math.round(Math.min(Number(ask.cash ?? pl?.cash ?? capVal), capVal) / 2 / 1000) * 1000 || minStake, minStake, maxStake);

  const bgPic = phase === 'choose'
    ? `maps/remake/casino/lux/r-${gameKind === 'roulette' || gameKind === 'sicbo' ? 'lobby' : gameKind}.png`
    : `maps/remake/casino/lux/t-${gameKind}.png`;
  const feltPic = `maps/remake/casino/lux/t-${gameKind}.png`;
  const CHIP_PICS = [
    'maps/remake/casino/lux/p-chip-blue.png',
    'maps/remake/casino/lux/p-chip-red.png',
    'maps/remake/casino/lux/p-chip-green.png',
    'maps/remake/casino/lux/p-chip-purple.png',
  ];
  bank.pic(bgPic, false);
  bank.pic(feltPic, false);
  bank.pic('maps/remake/casino/lux/p-card-shoe.png', false);
  bank.pic('maps/remake/casino/lux/ui-bet-plate.png', false);
  bank.pic(`maps/remake/casino/plate-${HALL_TYPE_OF_GAME[gameKind] ?? 7}.png`, false);
  for (const cp of CHIP_PICS) bank.pic(cp, false);
  for (const bp of Object.values(LUX_BTN_PICS)) bank.pic(bp, false);
  if (gameKind === 'sicbo') {
    bank.pic('maps/remake/casino/lux/p-dice-cup.png', false);
    bank.pic('maps/remake/casino/lux/p-dice-plate.png', false);
  }
  if (gameKind === 'roulette') {
    bank.pic('maps/remake/casino/lux/p-roulette-bowl.png', false);
    bank.pic('maps/remake/casino/lux/p-roulette-turret.png', false);
  }
  if (phase === 'blackjack' || phase === 'holdem' || phase === 'zjh' || phase === 'niuniu') {
    casinoSfx.deal();
  }

  // Choose-phase selected zone state (1:1 casino.ts)
  let bacBet: 'banker' | 'player' | 'tie' = 'banker';
  let sicBet: 'big' | 'small' = 'big';
  let roulBet: RouletteBet = { kind: 'red' };
  // 2D Roulette table cursor: row 0..2 = 0/1..36 (col 0 = zero, 1..12 = 1..36), row 3 = dozens (0..2), row 4 = RL_OUT6 (0..5)
  let roulRow = 4;
  let roulCol = 2; // 'red'
  const syncHallRoulFromCursor = () => {
    if (roulRow <= 2) {
      if (roulCol <= 0) roulBet = { kind: 'number', n: 0 };
      else roulBet = { kind: 'number', n: (roulCol - 1) * 3 + (3 - roulRow) };
    } else if (roulRow === 3) {
      roulBet = { kind: 'dozen', n: (clamp(roulCol, 0, 2) + 1) as 1 | 2 | 3 };
    } else {
      roulBet = { kind: RL_OUT6[clamp(roulCol, 0, RL_OUT6.length - 1)].key };
    }
  };
  const playOpenAt = host.now();

  type PlayAction = { label: string; style: 'gold' | 'red' | 'black' | 'off'; val: unknown; disabled?: boolean };
  let actIdx = 0;

  const getPlayActions = (): PlayAction[] => {
    if (phase === 'open') {
      const openWord = gameKind === 'roulette' ? '轉動輪盤' : gameKind === 'sicbo' ? '搖骰子' : '發牌開牌';
      return [{ label: openWord, style: 'gold', val: true }];
    }
    if (phase === 'blackjack' || phase === 'bj-dealer') {
      const canDouble = phase === 'blackjack' && Boolean(ask.canDouble);
      const dblCost = Number(ask.double ?? ask.stake ?? 0);
      const btns: PlayAction[] = [
        { label: '要牌', style: 'gold', val: 'hit' },
        { label: '停牌', style: 'red', val: 'stand' },
      ];
      if (canDouble) btns.push({ label: `加倍 +${fmtCasino(game, dblCost)}`, style: 'black', val: 'double' });
      return btns;
    }
    if (phase === 'holdem' || phase === 'he-banker') {
      const callCost = Number(ask.call ?? ask.stake ?? 0);
      return [
        { label: phase === 'holdem' ? `跟注 +${fmtCasino(game, callCost)}` : '開牌比大小', style: 'gold', val: 'call' },
        { label: phase === 'holdem' ? '棄牌' : '認輸（只賠底注）', style: 'red', val: 'fold' },
      ];
    }
    if (phase === 'zjh') {
      const moves = (Array.isArray(ask.moves) ? ask.moves : ['call', 'fold']) as string[];
      const cost = Number(ask.cost ?? ask.unit ?? ask.stake ?? 0);
      const unit = Number(ask.unit ?? cost);
      const seen = Boolean(ask.seen);
      const map: Record<string, [string, 'gold' | 'red' | 'black']> = {
        look: ['看牌', 'black'],
        call: [`跟注 ${fmtCasino(game, cost)}`, 'gold'],
        raise: [`加注 ${fmtCasino(game, seen ? unit * 2 : unit)}`, 'gold'],
        show: [`開牌 ${fmtCasino(game, cost)}`, 'gold'],
        fold: ['棄牌', 'red'],
      };
      const out: PlayAction[] = moves.map(m => ({ label: map[m]?.[0] ?? m, style: map[m]?.[1] ?? 'gold', val: m }));
      if (!moves.includes('fold')) out.push({ label: '棄牌', style: 'off', val: 'fold', disabled: true });
      return out;
    }
    if (phase === 'niuniu') {
      if (ask.side === 'banker') {
        return [
          { label: '加倍', style: 'gold', val: 'double' },
          { label: '不加倍', style: 'red', val: 'keep' },
        ];
      }
      const bets = Array.isArray(ask.bets) && ask.bets.length > 0 ? (ask.bets as number[]) : [1, 2, 3];
      const baseStake = Number(ask.stake ?? minStake);
      return bets.map(m => ({ label: `押 ${m} 倍 ${fmtCasino(game, baseStake * m)}`, style: 'gold', val: m }));
    }
    return [{ label: '確定', style: 'gold', val: 'ok' }];
  };

  const submitChoose = () => {
    if (stake < minStake && !isFree) {
      audio.ui('error');
      return;
    }
    casinoSfx.chips();
    if (gameKind === 'baccarat') resolve({ game: gameKind, stake, bet: bacBet });
    else if (gameKind === 'sicbo') resolve({ game: gameKind, stake, bet: sicBet });
    else if (gameKind === 'roulette') resolve({ game: gameKind, stake, bet: roulBet });
    else resolve({ game: gameKind, stake });
  };

  const submitPlay = (idx: number) => {
    const acts = getPlayActions();
    const b = acts[idx] ?? acts[0];
    if (!b || b.disabled) {
      audio.ui('error');
      return;
    }
    if (phase === 'zjh' && b.val === 'look') casinoSfx.flip();
    else if (phase === 'zjh' && (b.val === 'call' || b.val === 'raise')) casinoSfx.chips();
    else audio.ui(b.style === 'red' ? 'no' : 'yes');
    resolve(b.val);
  };

  // Layout geometry (960x544 landscape 1:1 casino.ts + casino-lux.css)
  const HEAD_H = 66;
  const CARD_X = 12, CARD_Y = HEAD_H + 8, CARD_W = 248, CARD_H = SCREEN_H - HEAD_H - 18; // 248x460
  const PLAY_X = CARD_X + CARD_W + 12, PLAY_W = SCREEN_W - PLAY_X - 12; // x=272, w=676
  const HINT_Y = CARD_Y, HINT_H = 30;
  const FELT_Y = HINT_Y + HINT_H + 6, FELT_H = 278;
  const TRAY_Y = FELT_Y + FELT_H + 8, TRAY_H = 62;
  const BAR_Y = TRAY_Y + TRAY_H + 8, BAR_H = 68;

  // Unified Roulette 0-36 + Dozens + Outside inside FELT (PLAY_X..PLAY_X+PLAY_W, FELT_Y..FELT_Y+FELT_H)
  const rlPad = 10;
  const rlX = PLAY_X + rlPad, rlY = FELT_Y + rlPad;
  const rlW = PLAY_W - rlPad * 2, rlH = FELT_H - rlPad * 2;
  const rlGap = 3;
  const rlCellW = Math.floor((rlW - rlGap * 12) / 13.15);
  const rlZeroW = rlW - rlCellW * 12 - rlGap * 12;
  const rlRowH = Math.floor((rlH - rlGap * 4) / 5.1);
  const rlDozenY = rlY + 3 * (rlRowH + rlGap);
  const rlOutY = rlDozenY + rlRowH + rlGap;
  const rlOutH = rlY + rlH - rlOutY;
  const RL_OUT6: { key: 'low' | 'even' | 'red' | 'black' | 'odd' | 'high'; label: string }[] = [
    { key: 'low', label: '1–18' },
    { key: 'even', label: '雙' },
    { key: 'red', label: '紅' },
    { key: 'black', label: '黑' },
    { key: 'odd', label: '單' },
    { key: 'high', label: '19–36' },
  ];

  // Shared Top Black-Glass VIP Header (.cs-head)
  const drawLuxHead = () => {
    // Full-screen room / felt backdrop
    draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0a08);
    bank.drawPicInBox(bgPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
    draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(phase === 'choose' ? 128 : 42, 0, 0, 0));
    draw.strokeRoundRect(1.5, 1.5, SCREEN_W - 3, SCREEN_H - 3, 6, 2, 0xffc4902c);

    // Left Black-Glass Plate (.cs-plate)
    const px = 12, py = 8, pw = 456, ph = 52;
    draw.roundRectGradV(px, py, pw, ph, 13, argb(232, 24, 19, 12), argb(242, 8, 6, 4));
    draw.strokeRoundRect(px, py, pw, ph, 13, 1.4, argb(190, 241, 207, 115));
    const titleStr = `${hallPrefix}${hall}`;
    draw.textFit(T(titleStr), px + 14, py + 11, 224, 24, 0xfff7df8f, 1, 'left');
    // Lv badge
    const lvX = px + 244, lvY = py + 14;
    draw.roundRectGradV(lvX, lvY, 46, 24, 10, 0xfffff1b0, 0xffc4902c);
    draw.strokeRoundRect(lvX, lvY, 46, 24, 10, 1, 0xfffff2bf);
    draw.textCenter(`Lv${hallLevel}`, lvX + 23, lvY + 4, 14, 0xff2a1804, 0, false);
    // Cap + Water
    draw.textRight(`贏錢上限 ${fmtCasino(game, capVal)}`, px + pw - 12, py + 9, 12, 0xfff1cf73, 0);
    draw.textRight(`贏了抽水錢 ${Math.round(WATER * 100)}%`, px + pw - 12, py + 28, 12, 0xffd9c79a, 0);

    // Right 2 Player Plates (.cs-people: Banker + Guest)
    const drawPerson = (rx: number, rw: number, person: Game['players'][number] | undefined, topLbl: string, botVal: string, goldVal: boolean, tag?: string) => {
      if (person) {
        draw.circlePortrait(person.character, rx + 24, py + 26, 22, rgb(CHARACTERS[person.character]?.color ?? 0x4890e0, 255), 0xfff1cf73);
      }
      const bx = rx + 50, bw = rw - 50;
      draw.roundRect(bx, py + 4, bw, 44, 10, argb(215, 8, 6, 4));
      draw.strokeRoundRect(bx, py + 4, bw, 44, 10, 1.2, argb(180, 241, 207, 115));
      draw.textFit(topLbl, bx + 9, py + 8, bw - 16, 11, 0xffd9c79a, 0, 'left');
      draw.textFit(botVal, bx + 9, py + 23, bw - 16, 15, goldVal ? 0xfff1cf73 : 0xffffffff, 0, 'left');
      if (tag) {
        draw.roundRectGradV(bx + 12, py + 44, bw - 24, 18, 9, 0xffff8a5a, 0xffe0204a);
        draw.strokeRoundRect(bx + 12, py + 44, bw - 24, 18, 9, 1.2, 0xffffffff);
        draw.textFit(tag, bx + 16, py + 46, bw - 32, 11, 0xffffffff, 0, 'center');
      }
    };
    const isHumanBanker = bankerPl?.human && !pl?.human;
    drawPerson(480, 222, bankerPl, isHumanBanker ? '你是莊家' : '莊家', bankerPl ? T(game.name(bankerPl.id)) : '莊家', false);
    drawPerson(
      714,
      234,
      pl,
      pl ? T(game.name(pl.id)) : '訪客',
      fmtCasino(game, Number(ask.cash ?? pl?.cash ?? 0)),
      true,
      ask.godLine ? T(String(ask.godLine)) : undefined,
    );
  };

  // Chip stack indicator drawn onto selected felt zone
  const drawZoneStack = (cx: number, cy: number) => {
    if (stake <= 0) return;
    for (let k = 0; k < 3; k++) {
      bank.drawPicInBox('maps/remake/casino/lux/p-chip-red.png', cx - 14, cy - 14 - k * 4, 28, 28, 'contain');
    }
    const tagTxt = fmtCasino(game, stake);
    const tw = Math.max(54, texts.measure(tagTxt, 11, 0) + 12);
    draw.roundRectGradV(cx - tw * 0.5, cy + 12, tw, 18, 8, 0xfffff1b0, 0xffc4902c);
    draw.strokeRoundRect(cx - tw * 0.5, cy + 12, tw, 18, 8, 1, 0xfffff2bf);
    draw.textCenter(tagTxt, cx, cy + 14, 11, 0xff2a1804, 0, false);
  };

  return {
    blocksBoard: true,
    update() {
      if (phase === 'choose') {
        if (!isFree) {
          if (input.pressed & BTN.L) { stake = clamp(stake - chips[0], minStake, maxStake); casinoSfx.chips(); }
          if (input.pressed & BTN.R) { stake = clamp(stake + chips[0], minStake, maxStake); casinoSfx.chips(); }
        }
        if (input.dirX !== 0 || input.dirY !== 0) {
          if (gameKind === 'baccarat') {
            const ord: ('tie' | 'player' | 'banker')[] = ['tie', 'player', 'banker'];
            const d = input.dirY !== 0 ? input.dirY : input.dirX;
            bacBet = ord[(ord.indexOf(bacBet) + d + 3) % 3];
            audio.ui('hover');
          } else if (gameKind === 'sicbo') {
            sicBet = sicBet === 'small' ? 'big' : 'small';
            audio.ui('hover');
          } else if (gameKind === 'roulette') {
            if (input.dirY !== 0) {
              const prevR = roulRow;
              roulRow = clamp(roulRow + input.dirY, 0, 4);
              if (prevR !== roulRow) {
                if (roulRow === 3) roulCol = prevR <= 2 ? clamp(Math.floor(Math.max(0, roulCol - 1) / 4), 0, 2) : clamp(Math.floor(roulCol / 2), 0, 2);
                else if (roulRow === 4) roulCol = prevR === 3 ? clamp(roulCol * 2, 0, 5) : clamp(Math.floor(Math.max(0, roulCol - 1) / 2), 0, 5);
                else if (prevR === 3) roulCol = clamp(roulCol * 4 + 1, 1, 12);
                else if (prevR === 4) roulCol = clamp(roulCol * 2 + 1, 1, 12);
              }
            }
            if (input.dirX !== 0) {
              const maxC = roulRow <= 2 ? 12 : roulRow === 3 ? 2 : RL_OUT6.length - 1;
              roulCol = (roulCol + input.dirX + (maxC + 1)) % (maxC + 1);
            }
            syncHallRoulFromCursor();
            audio.ui('hover');
          }
        }
        if (input.confirm) {
          submitChoose();
          return;
        }
        if (!input.tapped) return;

        // 1. Chip Tray taps
        if (!isFree) {
          const totalChipW = chips.length * 56 + 18 + 3 * 58;
          const tx0 = PLAY_X + Math.round((PLAY_W - totalChipW) * 0.5);
          for (let i = 0; i < chips.length; i++) {
            if (input.hitTap(tx0 + i * 56, TRAY_Y + 6, 50, 50)) {
              input.consumeTap();
              stake = clamp(stake + chips[i], 0, maxStake);
              casinoSfx.chips();
              return;
            }
          }
          const bx0 = tx0 + chips.length * 56 + 12;
          if (input.hitTap(bx0, TRAY_Y + 13, 54, 36)) { input.consumeTap(); stake = 0; casinoSfx.chips(); return; }
          if (input.hitTap(bx0 + 60, TRAY_Y + 13, 54, 36)) { input.consumeTap(); stake = minStake; casinoSfx.chips(); return; }
          if (input.hitTap(bx0 + 120, TRAY_Y + 13, 54, 36)) { input.consumeTap(); stake = maxStake; casinoSfx.chips(); return; }
        }

        // 2. Start Button tap (.cs-go)
        const goX = PLAY_X + PLAY_W * 0.5 + 34;
        if (input.hitTap(goX, BAR_Y + 4, 196, 58)) {
          input.consumeTap();
          submitChoose();
          return;
        }

        // 3. Felt Betting Zone taps
        if (gameKind === 'baccarat') {
          const aw = PLAY_W - 80;
          const ax = PLAY_X + 40;
          if (input.hitTap(ax + 40, FELT_Y + 88, aw - 80, 52)) { input.consumeTap(); bacBet = 'tie'; audio.ui('click'); return; }
          if (input.hitTap(ax + 20, FELT_Y + 148, aw - 40, 54)) { input.consumeTap(); bacBet = 'player'; audio.ui('click'); return; }
          if (input.hitTap(ax, FELT_Y + 210, aw, 56)) { input.consumeTap(); bacBet = 'banker'; audio.ui('click'); return; }
        } else if (gameKind === 'sicbo') {
          const zw = Math.floor((PLAY_W - 60) * 0.5);
          if (input.hitTap(PLAY_X + 20, FELT_Y + 98, zw, 128)) { input.consumeTap(); sicBet = 'small'; audio.ui('click'); return; }
          if (input.hitTap(PLAY_X + 40 + zw, FELT_Y + 98, zw, 128)) { input.consumeTap(); sicBet = 'big'; audio.ui('click'); return; }
        } else if (gameKind === 'roulette') {
          if (input.hitTap(rlX, rlY, rlZeroW, rlRowH * 3 + rlGap * 2)) {
            input.consumeTap();
            roulBet = { kind: 'number', n: 0 };
            audio.ui('click');
            return;
          }
          for (let n = 1; n <= 36; n++) {
            const col = Math.floor((n - 1) / 3);
            const row = 2 - ((n - 1) % 3);
            const nx = rlX + rlZeroW + rlGap + col * (rlCellW + rlGap);
            const ny = rlY + row * (rlRowH + rlGap);
            if (input.hitTap(nx, ny, rlCellW, rlRowH)) {
              input.consumeTap();
              roulBet = { kind: 'number', n };
              audio.ui('click');
              return;
            }
          }
          const dozStartX = rlX + rlZeroW + rlGap;
          const dozSpan = 4 * rlCellW + 3 * rlGap;
          for (let d = 1; d <= 3; d++) {
            const dx = dozStartX + (d - 1) * (dozSpan + rlGap);
            if (input.hitTap(dx, rlDozenY, dozSpan, rlRowH)) {
              input.consumeTap();
              roulBet = { kind: 'dozen', n: d as 1 | 2 | 3 };
              audio.ui('click');
              return;
            }
          }
          const outSpan = 2 * rlCellW + rlGap;
          for (let i = 0; i < RL_OUT6.length; i++) {
            const ox = dozStartX + i * (outSpan + rlGap);
            if (input.hitTap(ox, rlOutY, outSpan, rlOutH)) {
              input.consumeTap();
              roulBet = { kind: RL_OUT6[i].key };
              audio.ui('click');
              return;
            }
          }
        }
        return;
      }

      // Play phases (blackjack / holdem / zjh / niuniu / open)
      const acts = getPlayActions();
      if (input.dirX !== 0 || input.dirY !== 0) {
        const d = input.dirX !== 0 ? input.dirX : input.dirY;
        actIdx = (actIdx + d + acts.length * 4) % acts.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        submitPlay(actIdx);
        return;
      }
      if (input.cancel && (phase === 'holdem' || phase === 'he-banker' || (phase === 'zjh' && acts.some(a => a.val === 'fold' && !a.disabled)))) {
        audio.ui('no');
        resolve('fold');
        return;
      }
      if (!input.tapped) return;
      const bw = Math.min(182, Math.floor((580 - (acts.length - 1) * 10) / Math.max(1, acts.length)));
      const totalBW = acts.length * bw + (acts.length - 1) * 10;
      const bx0 = SCREEN_W - 22 - totalBW;
      for (let i = 0; i < acts.length; i++) {
        if (input.hitTap(bx0 + i * (bw + 10), 474, bw, 52)) {
          input.consumeTap();
          actIdx = i;
          submitPlay(i);
          return;
        }
      }
    },
    render(nowMs) {
      drawLuxHead();

      if (phase === 'choose') {
        // 1. Left Column: Luxury Hall Card (.cs-hallcard)
        draw.roundRectGradV(CARD_X, CARD_Y, CARD_W, CARD_H, 16, argb(195, 22, 16, 10), argb(232, 6, 4, 2));
        bank.drawPicInBox(bgPic, CARD_X + 2, CARD_Y + 2, CARD_W - 4, CARD_H - 4, 'cover', argb(115, 255, 255, 255));
        draw.gradRectV(CARD_X + 2, CARD_Y + 2, CARD_W - 4, CARD_H - 4, argb(120, 14, 10, 6), argb(225, 6, 4, 2));
        draw.strokeRoundRect(CARD_X, CARD_Y, CARD_W, CARD_H, 16, 1.4, argb(195, 241, 207, 115));

        // Hall plate + name
        bank.drawPicInBox(`maps/remake/casino/plate-${HALL_TYPE_OF_GAME[gameKind] ?? 7}.png`, CARD_X + 12, CARD_Y + 12, 54, 54, 'contain');
        draw.textFit(T(hall), CARD_X + 74, CARD_Y + 16, CARD_W - 84, 21, 0xfffff3c8, 1, 'left');
        draw.text(GAME_NAMES[gameKind] ?? '', CARD_X + 74, CARD_Y + 44, 12, 0xffd9c79a, 0);

        let curY = CARD_Y + 76;
        if (gameKind === 'roulette') {
          drawRouletteWheel(CARD_X + CARD_W * 0.5, curY + 70, 134, (nowMs / 1000) * 0.45, -(nowMs / 1000) * 1.4, 0.39, -1);
          curY += 146;
        }

        // Banker Big Hand Card (.cs-big)
        const bigRows = BANKER_TABLE[gameKind]
          .replace(/現金/g, isChipMode(game) ? '籌碼' : '現金')
          .split('・')
          .map(s => s.trim())
          .filter(Boolean);
        const bigH = 28 + bigRows.length * 22;
        draw.roundRect(CARD_X + 10, curY, CARD_W - 20, bigH, 11, argb(208, 8, 6, 4));
        draw.strokeRoundRect(CARD_X + 10, curY, CARD_W - 20, bigH, 11, 1.2, argb(165, 241, 207, 115));
        draw.text('莊家大牌・不設上限', CARD_X + 18, curY + 7, 11, 0xfff1cf73, 0);
        bigRows.forEach((row, idx) => {
          const m = /^(.*?)\s*(×\d+(?:\.\d+)?|全部\S+)$/.exec(row);
          const ry = curY + 25 + idx * 22;
          draw.textFit(T(m ? m[1] : row), CARD_X + 18, ry, CARD_W - 96, 12, 0xfff7ecd0, 0, 'left');
          if (m?.[2]) {
            const bw2 = Math.max(40, texts.measure(m[2], 11, 0) + 12);
            draw.roundRectGradV(CARD_X + CARD_W - 18 - bw2, ry - 1, bw2, 18, 7, 0xfff1cf73, 0xffb98a2c);
            draw.textCenter(m[2], CARD_X + CARD_W - 18 - bw2 * 0.5, ry + 1, 11, 0xff2a1804, 0, false);
          }
        });
        curY += bigH + 8;

        // Baccarat Road inside Hall Card (.cs-road)
        if (gameKind === 'baccarat') {
          const roadH = Math.max(96, CARD_Y + CARD_H - curY - 76);
          drawBaccaratRoad(CARD_X + 10, curY, CARD_W - 20, roadH, getGameBaccaratRoad(game), nowMs);
          curY += roadH + 8;
        }

        // Rule Chips (.cs-rule)
        const rules = CASINO_GAME_RULES[gameKind] ?? [];
        const rGap = 5;
        let rx = CARD_X + 10, ry = Math.min(curY, CARD_Y + CARD_H - 64);
        for (const rTxt of rules) {
          const rw = Math.min(CARD_W - 20, texts.measure(T(rTxt), 11, 0) + 14);
          if (rx + rw > CARD_X + CARD_W - 10) {
            rx = CARD_X + 10;
            ry += 24;
          }
          if (ry + 20 > CARD_Y + CARD_H - 4) break;
          draw.roundRect(rx, ry, rw, 20, 9, argb(190, 8, 6, 4));
          draw.strokeRoundRect(rx, ry, rw, 20, 9, 1, argb(120, 241, 207, 115));
          draw.textCenter(T(rTxt), rx + rw * 0.5, ry + 3, 11, 0xffe9dcb8, 0);
          rx += rw + rGap;
        }

        // 2. Right Column: Hint Pill + Real Felt Table + Chip Tray + Plaque & 開始！
        const hintTxt =
          stake < minStake && !isFree
            ? `點下面的籌碼加注（最低 ${fmtCasino(game, minStake)}）`
            : gameKind === 'roulette'
              ? '點桌上的格子換押注・好了按「開始！」'
              : gameKind === 'baccarat'
                ? '點 閒／莊／和 換押注・好了按「開始！」'
                : gameKind === 'sicbo'
                  ? '點 小／大 換押注・好了按「開始！」'
                  : '點下面的籌碼加注・好了按「開始！」';
        const hw = Math.min(PLAY_W - 40, texts.measure(T(hintTxt), 14, 0) + 34);
        draw.roundRect(PLAY_X + (PLAY_W - hw) * 0.5, HINT_Y, hw, HINT_H, 14, argb(205, 8, 6, 4));
        draw.strokeRoundRect(PLAY_X + (PLAY_W - hw) * 0.5, HINT_Y, hw, HINT_H, 14, 1.2, argb(145, 241, 207, 115));
        draw.textCenter(T(hintTxt), PLAY_X + PLAY_W * 0.5, HINT_Y + 6, 14, 0xfff7ecd0, 0);

        // Real Table Felt Panel (.cs-felt-l)
        draw.roundRect(PLAY_X, FELT_Y, PLAY_W, FELT_H, 18, 0xff102620);
        bank.drawPicInBox(feltPic, PLAY_X + 2, FELT_Y + 2, PLAY_W - 4, FELT_H - 4, 'cover');
        draw.rect(PLAY_X + 2, FELT_Y + 2, PLAY_W - 4, FELT_H - 4, argb(56, 0, 0, 0));
        draw.strokeRoundRect(PLAY_X, FELT_Y, PLAY_W, FELT_H, 18, 1.6, argb(200, 241, 207, 115));

        if (gameKind === 'baccarat') {
          // 閒 / 莊 3-card slots at top
          const drawSlotBox = (sx: number, lbl: string) => {
            draw.roundRect(sx, FELT_Y + 14, 244, 62, 10, argb(72, 0, 0, 0));
            draw.strokeRoundRect(sx, FELT_Y + 14, 244, 62, 10, 1.2, argb(170, 241, 207, 115));
            draw.text(lbl, sx + 14, FELT_Y + 32, 22, 0xfff1cf73, 1);
            for (let i = 0; i < 3; i++) {
              draw.strokeRoundRect(sx + 56 + i * 58, FELT_Y + 21, 46, 48, 6, 1.2, argb(120, 241, 207, 115));
            }
          };
          drawSlotBox(PLAY_X + 54, '閒');
          drawSlotBox(PLAY_X + PLAY_W - 298, '莊');

          // 3 Stacked Luxury Felt Arcs: 押和 (green) / 押閒 (blue) / 押莊 (crimson)
          const arcs: { key: 'tie' | 'player' | 'banker'; label: string; pay: string; y: number; inset: number; h: number; bg: number }[] = [
            { key: 'tie', label: '押和', pay: '贏 8 倍', y: FELT_Y + 88, inset: 80, h: 52, bg: argb(155, 10, 80, 40) },
            { key: 'player', label: '押閒', pay: '贏 1 倍', y: FELT_Y + 148, inset: 60, h: 54, bg: argb(155, 20, 60, 140) },
            { key: 'banker', label: '押莊', pay: '贏 0.95 倍', y: FELT_Y + 210, inset: 40, h: 56, bg: argb(155, 140, 20, 30) },
          ];
          for (const a of arcs) {
            const on = bacBet === a.key;
            const ax = PLAY_X + a.inset, aw = PLAY_W - a.inset * 2;
            draw.roundRect(ax, a.y, aw, a.h, 24, a.bg);
            draw.strokeRoundRect(ax, a.y, aw, a.h, 24, on ? 3.2 : 1.4, on ? 0xfffff3c0 : argb(200, 241, 207, 115));
            draw.textCenter(a.label, PLAY_X + PLAY_W * 0.5 - 48, a.y + Math.round((a.h - 24) * 0.5), 24, 0xfffff3c8, 1);
            draw.roundRect(PLAY_X + PLAY_W * 0.5 + 16, a.y + Math.round((a.h - 24) * 0.5), 86, 24, 12, argb(165, 0, 0, 0));
            draw.textCenter(a.pay, PLAY_X + PLAY_W * 0.5 + 59, a.y + Math.round((a.h - 24) * 0.5) + 4, 12, 0xfff1cf73, 0);
            if (on) drawZoneStack(ax + aw - 44, a.y + a.h * 0.5 - 6);
          }
        } else if (gameKind === 'sicbo') {
          bank.drawPicInBox('maps/remake/casino/lux/p-dice-plate.png', PLAY_X + PLAY_W * 0.5 - 88, FELT_Y + 30, 176, 62, 'contain');
          bank.drawPicInBox('maps/remake/casino/lux/p-dice-cup.png', PLAY_X + PLAY_W * 0.5 - 38, FELT_Y + 6, 76, 74, 'contain');
          const zw = Math.floor((PLAY_W - 60) * 0.5);
          const szs: { key: 'small' | 'big'; lbl: string; rng: string; x: number; bg: number }[] = [
            { key: 'small', lbl: '押小', rng: '4 – 10 點', x: PLAY_X + 20, bg: argb(155, 20, 60, 140) },
            { key: 'big', lbl: '押大', rng: '11 – 17 點', x: PLAY_X + 40 + zw, bg: argb(155, 140, 20, 30) },
          ];
          for (const sz of szs) {
            const on = sicBet === sz.key;
            draw.roundRect(sz.x, FELT_Y + 98, zw, 128, 18, sz.bg);
            draw.strokeRoundRect(sz.x, FELT_Y + 98, zw, 128, 18, on ? 3.2 : 1.5, on ? 0xfffff3c0 : argb(200, 241, 207, 115));
            draw.textCenter(sz.lbl, sz.x + zw * 0.5, FELT_Y + 114, 30, 0xfffff3c8, 1);
            draw.textCenter(sz.rng, sz.x + zw * 0.5, FELT_Y + 156, 15, 0xfff7ecd0, 0);
            draw.roundRect(sz.x + zw * 0.5 - 40, FELT_Y + 184, 80, 24, 12, argb(165, 0, 0, 0));
            draw.textCenter('贏 1 倍', sz.x + zw * 0.5, FELT_Y + 188, 12, 0xfff1cf73, 0);
            if (on) drawZoneStack(sz.x + zw - 42, FELT_Y + 150);
          }
          draw.roundRect(PLAY_X + 110, FELT_Y + 238, PLAY_W - 220, 28, 14, argb(195, 8, 6, 4));
          draw.strokeRoundRect(PLAY_X + 110, FELT_Y + 238, PLAY_W - 220, 28, 14, 1, argb(160, 241, 207, 115));
          draw.textCenter('豹子（三顆一樣）莊家通殺', PLAY_X + PLAY_W * 0.5, FELT_Y + 244, 13, 0xfff1cf73, 0);
        } else if (gameKind === 'roulette') {
          const activeK = roulBet.kind === 'number' ? `n${roulBet.n}` : roulBet.kind === 'dozen' ? `d${roulBet.n}` : roulBet.kind;
          let chipCx = -1, chipCy = -1;
          const zOn = activeK === 'n0';
          const dozStartX = rlX + rlZeroW + rlGap;
          const dozSpan = 4 * rlCellW + 3 * rlGap;
          const outSpan = 2 * rlCellW + rlGap;
          const borderDef = argb(145, 255, 230, 160);
          // Pass 1a: ALL cell fills together (roundRectGradV / roundRect)
          draw.roundRectGradV(rlX, rlY, rlZeroW, rlRowH * 3 + rlGap * 2, 6, 0xff1a9a50, 0xff0a5a2a);
          if (zOn) { chipCx = rlX + rlZeroW * 0.5; chipCy = rlY + (rlRowH * 3 + rlGap * 2) * 0.5; }
          for (let n = 1; n <= 36; n++) {
            const col = Math.floor((n - 1) / 3);
            const row = 2 - ((n - 1) % 3);
            const nx = dozStartX + col * (rlCellW + rlGap);
            const ny = rlY + row * (rlRowH + rlGap);
            const isRed = RED.has(n);
            draw.roundRectGradV(nx, ny, rlCellW, rlRowH, 5, isRed ? 0xffc8202e : 0xff2a2a30, isRed ? 0xff8a0c16 : 0xff0c0c10);
            if (activeK === `n${n}`) { chipCx = nx + rlCellW * 0.5; chipCy = ny + rlRowH * 0.5; }
          }
          for (let d = 1; d <= 3; d++) {
            const dx = dozStartX + (d - 1) * (dozSpan + rlGap);
            draw.roundRect(dx, rlDozenY, dozSpan, rlRowH, 6, argb(145, 0, 0, 0));
            if (activeK === `d${d}`) { chipCx = dx + dozSpan - 32; chipCy = rlDozenY + rlRowH * 0.5 - 4; }
          }
          for (let i = 0; i < RL_OUT6.length; i++) {
            const ox = dozStartX + i * (outSpan + rlGap);
            const o = RL_OUT6[i];
            const bgC = o.key === 'red' ? 0xffa81824 : o.key === 'black' ? 0xff1c1c22 : argb(145, 0, 0, 0);
            draw.roundRect(ox, rlOutY, outSpan, rlOutH, 6, bgC);
            if (activeK === o.key) { chipCx = ox + outSpan * 0.5; chipCy = rlOutY + rlOutH * 0.5 - 8; }
          }
          // Pass 1b: ALL 46 strokeRoundRect borders in 1 single roundRingAtlas GXM draw!
          draw.strokeRoundRect(rlX, rlY, rlZeroW, rlRowH * 3 + rlGap * 2, 6, zOn ? 3 : 1.1, zOn ? 0xfffff3c0 : argb(150, 255, 230, 160));
          for (let n = 1; n <= 36; n++) {
            const col = Math.floor((n - 1) / 3);
            const row = 2 - ((n - 1) % 3);
            const nx = dozStartX + col * (rlCellW + rlGap);
            const ny = rlY + row * (rlRowH + rlGap);
            const on = activeK === `n${n}`;
            draw.strokeRoundRect(nx, ny, rlCellW, rlRowH, 5, on ? 2.8 : 1, on ? 0xfffff3c0 : borderDef);
          }
          for (let d = 1; d <= 3; d++) {
            const dx = dozStartX + (d - 1) * (dozSpan + rlGap);
            const on = activeK === `d${d}`;
            draw.strokeRoundRect(dx, rlDozenY, dozSpan, rlRowH, 6, on ? 2.8 : 1.1, on ? 0xfffff3c0 : borderDef);
          }
          for (let i = 0; i < RL_OUT6.length; i++) {
            const ox = dozStartX + i * (outSpan + rlGap);
            const on = activeK === RL_OUT6[i].key;
            draw.strokeRoundRect(ox, rlOutY, outSpan, rlOutH, 6, on ? 2.8 : 1.1, on ? 0xfffff3c0 : borderDef);
          }
          // Pass 2: ALL cell labels batched in shared text atlas!
          draw.textCenter('0', rlX + rlZeroW * 0.5, rlY + Math.round((rlRowH * 3 - 20) * 0.5), 20, 0xffffffff, 1, false);
          const numOffY = Math.round((rlRowH - 16) * 0.5);
          for (let n = 1; n <= 36; n++) {
            const col = Math.floor((n - 1) / 3);
            const row = 2 - ((n - 1) % 3);
            const nx = dozStartX + col * (rlCellW + rlGap);
            const ny = rlY + row * (rlRowH + rlGap);
            draw.textCenter(String(n), nx + rlCellW * 0.5, ny + numOffY, 15, 0xffffffff, 0, false);
          }
          const dozNames = ['第一打', '第二打', '第三打'];
          for (let d = 1; d <= 3; d++) {
            const dx = dozStartX + (d - 1) * (dozSpan + rlGap);
            draw.textCenter(dozNames[d - 1], dx + dozSpan * 0.5, rlDozenY + 6, 13, 0xfff1cf73, 0);
            draw.textCenter('贏 2 倍', dx + dozSpan * 0.5, rlDozenY + 25, 10, 0xffe8d9a8, 0);
          }
          for (let i = 0; i < RL_OUT6.length; i++) {
            const ox = dozStartX + i * (outSpan + rlGap);
            const o = RL_OUT6[i];
            draw.textCenter(o.label, ox + outSpan * 0.5, rlOutY + 6, 14, o.key === 'red' || o.key === 'black' ? 0xffffffff : 0xfff1cf73, 0);
            draw.textCenter('贏 1 倍', ox + outSpan * 0.5, rlOutY + 25, 10, 0xffe8d9a8, 0);
          }
          if (chipCx >= 0) drawZoneStack(chipCx, chipCy);
        } else {
          // Blackjack / Hold'em / Niuniu / ZJH printed felt layout (.cs-darc + .cs-circles + .cs-pays)
          bank.drawPicInBox('maps/remake/casino/lux/p-card-shoe.png', PLAY_X + PLAY_W - 104, FELT_Y + 12, 86, 66, 'contain');
          const arcTxt =
            gameKind === 'niuniu'
              ? '跟莊家比五張牌的「牛」'
              : gameKind === 'zjh'
                ? '跟莊家比三張牌・連玩三局'
                : gameKind === 'blackjack'
                  ? '莊家拿到 17 點以上就停牌'
                  : '莊家　與你比最好的五張牌';
          draw.strokeRoundRect(PLAY_X + 90, FELT_Y + 18, PLAY_W - 180, 44, 22, 1.5, argb(185, 241, 207, 115));
          draw.textCenter(arcTxt, PLAY_X + PLAY_W * 0.5, FELT_Y + 30, 16, 0xfffff3c8, 1);

          const twoCirc = gameKind !== 'blackjack';
          const c1x = twoCirc ? PLAY_X + PLAY_W * 0.5 - 104 : PLAY_X + PLAY_W * 0.5;
          const cy = FELT_Y + 148;
          draw.circle(c1x, cy, 52, argb(90, 0, 0, 0));
          draw.strokeEllipse(c1x, cy, 52, 52, 2.8, 0xfffff3c0, 28);
          draw.textCenter(gameKind === 'blackjack' ? '下注' : '底注', c1x, cy - 26, 16, 0xfffff3c8, 1);
          drawZoneStack(c1x, cy + 4);

          if (twoCirc) {
            const c2x = PLAY_X + PLAY_W * 0.5 + 104;
            const c2Main = gameKind === 'niuniu' ? '押 1–3 倍' : gameKind === 'zjh' ? '跟注・加注' : '跟注';
            const c2Sub = gameKind === 'niuniu' ? '看四張牌後決定' : gameKind === 'zjh' ? '看牌後決定' : '看翻牌後決定';
            draw.circle(c2x, cy, 52, argb(60, 0, 0, 0));
            draw.strokeEllipse(c2x, cy, 52, 52, 1.8, argb(150, 241, 207, 115), 28);
            draw.textCenter(c2Main, c2x, cy - 16, 15, 0xfffff3c8, 0);
            draw.textCenter(c2Sub, c2x, cy + 8, 11, 0xffd9c79a, 0);
          }

          const payStr =
            gameKind === 'niuniu'
              ? '牛七到牛九 ×2・牛牛 ×3   |   五花牛・炸彈・五小牛 ×5'
              : gameKind === 'zjh'
                ? '豹子＞同花順＞同花＞順子＞對子   |   悶牌跟注只出一半'
                : gameKind === 'blackjack'
                  ? '黑傑克 贏 1.5 倍   |   其他贏 1 倍   |   頭兩張可加倍'
                  : '贏了兩份 1 賠 1   |   棄牌只輸底注';
          draw.roundRect(PLAY_X + 54, FELT_Y + 230, PLAY_W - 108, 30, 14, argb(195, 8, 6, 4));
          draw.strokeRoundRect(PLAY_X + 54, FELT_Y + 230, PLAY_W - 108, 30, 14, 1, argb(150, 241, 207, 115));
          draw.textFit(payStr, PLAY_X + 64, FELT_Y + 237, PLAY_W - 128, 13, 0xfff1cf73, 0, 'center');
        }

        // Luxury Chip Tray (.cs-tray)
        draw.roundRect(PLAY_X, TRAY_Y, PLAY_W, TRAY_H, 16, argb(200, 8, 6, 4));
        draw.strokeRoundRect(PLAY_X, TRAY_Y, PLAY_W, TRAY_H, 16, 1.2, argb(150, 241, 207, 115));
        const totalChipW = chips.length * 56 + 18 + 3 * 58;
        const tx0 = PLAY_X + Math.round((PLAY_W - totalChipW) * 0.5);
        for (let i = 0; i < chips.length; i++) {
          const cx = tx0 + i * 56;
          bank.drawPicInBox(CHIP_PICS[i % 4], cx, TRAY_Y + 6, 50, 50, 'contain', isFree ? argb(120, 255, 255, 255) : 0xffffffff);
          draw.textCenter(chipShort(game, chips[i]), cx + 25, TRAY_Y + 24, 12, 0xff2a1c08, 0, false);
        }
        const bx0 = tx0 + chips.length * 56 + 12;
        const tBtns: [string, boolean][] = [['清除', false], ['最低', false], [maxStake < capVal ? '全押' : '上限', true]];
        tBtns.forEach(([lbl, gold], i) => {
          const bx = bx0 + i * 60;
          if (gold) {
            draw.roundRectGradV(bx, TRAY_Y + 13, 54, 36, 10, 0xfffff1b0, 0xffc4902c);
            draw.textCenter(lbl, bx + 27, TRAY_Y + 23, 13, 0xff2a1804, 0);
          } else {
            draw.roundRect(bx, TRAY_Y + 13, 54, 36, 10, argb(160, 0, 0, 0));
            draw.strokeRoundRect(bx, TRAY_Y + 13, 54, 36, 10, 1.2, argb(155, 241, 207, 115));
            draw.textCenter(lbl, bx + 27, TRAY_Y + 23, 13, 0xfff1cf73, 0);
          }
        });

        // Bottom Stake Plaque + Big Gold 開始！ Button (.cs-betbar)
        const plqW = 264, plqX = PLAY_X + PLAY_W * 0.5 - plqW - 10;
        if (!bank.drawPicInBox('maps/remake/casino/lux/ui-bet-plate.png', plqX, BAR_Y, plqW, BAR_H - 2, 'stretch')) {
          draw.roundRectGradV(plqX, BAR_Y, plqW, BAR_H - 2, 14, 0xff2a2114, 0xff120d06);
          draw.strokeRoundRect(plqX, BAR_Y, plqW, BAR_H - 2, 14, 1.5, 0xffb98a2c);
        }
        draw.text(isFree ? '免費注' : isChipMode(game) ? '下注・籌碼' : '下注', plqX + 28, BAR_Y + 15, 11, 0xffd9c79a, 0);
        draw.textFit(`${fmtCasino(game, minStake)} - ${fmtCasino(game, maxStake)}`, plqX + 28, BAR_Y + 37, 108, 10, 0xffa9987a, 0, 'left');
        draw.textRight(fmtCasino(game, stake), plqX + plqW - 26, BAR_Y + 20, 20, 0xfff1cf73, 0, false);

        const canGo = isFree || stake >= minStake;
        drawLuxBtn(PLAY_X + PLAY_W * 0.5 + 34, BAR_Y + 4, 196, 58, '開始！', 'gold', { px: 22, disabled: !canGo });
        return;
      }

      // ---------------------------------------------------------------- Play Phase Overhead Felt Table!
      if (gameKind !== 'roulette' && gameKind !== 'sicbo') {
        bank.drawPicInBox('maps/remake/casino/lux/p-card-shoe.png', SCREEN_W - 134, 80, 108, 80, 'contain');
      }
      const cx = SCREEN_W * 0.5;
      const drawWhoTag = (tx: number, ty: number, txt: string) => {
        const tw = Math.max(96, texts.measure(T(txt), 14, 0) + 26);
        draw.roundRect(tx - tw * 0.5, ty, tw, 28, 12, argb(205, 8, 6, 4));
        draw.strokeRoundRect(tx - tw * 0.5, ty, tw, 28, 12, 1.2, argb(180, 241, 207, 115));
        draw.textCenter(T(txt), tx, ty + 5, 14, 0xfff7ecd0, 0);
      };

      if (phase === 'blackjack' || phase === 'bj-dealer') {
        const pCards = (Array.isArray(ask.player) ? ask.player : []) as number[];
        const dCards = Array.isArray(ask.dealer) ? (ask.dealer as number[]) : typeof ask.up === 'number' ? [ask.up, -1] : [];
        const pVal = bjValue(pCards);
        const dVis = dCards.filter(c => c >= 0);
        const dVal = bjValue(dVis);
        drawWhoTag(cx, 84, phase === 'bj-dealer' ? `莊家（${dVal.total} 點）` : `莊家明牌（${dVal.total} 點 + 暗牌）`);
        const dStart = cx - (dCards.length * 84 - 10) * 0.5;
        dCards.forEach((c, i) => drawPlayingCard(c, dStart + i * 84, 122, 74, 106, c < 0, 'blackjack'));
        drawWhoTag(cx, 266, `${pl ? T(game.name(pl.id)) : '你的手牌'}（${pVal.soft && pVal.total <= 21 ? '軟 ' : ''}${pVal.total} 點${pVal.total > 21 ? '・爆牌' : ''}）`);
        const pStart = cx - (pCards.length * 84 - 10) * 0.5;
        pCards.forEach((c, i) => drawPlayingCard(c, pStart + i * 84, 304, 74, 106, false, 'blackjack'));
      } else if (phase === 'holdem' || phase === 'he-banker') {
        const hole = (Array.isArray(ask.hole) ? ask.hole : Array.isArray(ask.dealer) ? ask.dealer : []) as number[];
        const board = (Array.isArray(ask.board) ? ask.board : []) as number[];
        const curName = hole.length + board.length >= 5 ? bestHand([...hole, ...board]).name : '';
        // Top: Opponent's 2 face-down cards (1:1 casino.ts 3-row Hold'em table!)
        drawWhoTag(cx, 74, phase === 'he-banker' ? '閒家底牌（暗牌）' : '莊家底牌（暗牌）');
        drawPlayingCard(-1, cx - 64, 106, 56, 78, true, 'holdem');
        drawPlayingCard(-1, cx + 8, 106, 56, 78, true, 'holdem');
        // Middle: 5 Community Board Cards
        drawWhoTag(cx, 194, '公共牌（翻牌 + 轉牌 / 河牌）');
        const bStart = cx - (5 * 78 - 10) * 0.5;
        for (let i = 0; i < 5; i++) {
          const c = i < board.length ? board[i] : -1;
          drawPlayingCard(c, bStart + i * 78, 226, 68, 94, c < 0, 'holdem');
        }
        // Bottom: Player's own 2 hole cards
        drawWhoTag(cx, 328, `${phase === 'he-banker' ? '莊家底牌' : '你的底牌'}${curName ? `・【${curName}】` : ''}`);
        const hStart = cx - (hole.length * 82 - 12) * 0.5;
        hole.forEach((c, i) => drawPlayingCard(c, hStart + i * 82, 360, 70, 96, false, 'holdem'));
      } else if (phase === 'zjh') {
        const cards = Array.isArray(ask.cards) ? (ask.cards as number[]) : [-1, -1, -1];
        const handNo = Number(ask.hand ?? 1);
        const totalHands = Number(ask.hands ?? 3);
        const put = (ask.put ?? {}) as { guest?: number; banker?: number };
        const seen = Boolean(ask.seen);
        const handName = seen && cards.length === 3 && cards.every(c => c >= 0) ? zjhHand(cards).name : '';
        // Top: Opponent's 3 face-down cards (1:1 casino.ts!)
        drawWhoTag(cx, 76, `對手手牌（${ask.otherSeen ? '已看牌' : '悶牌未看'}）`);
        const oStart = cx - (3 * 72 - 10) * 0.5;
        for (let i = 0; i < 3; i++) drawPlayingCard(-1, oStart + i * 72, 110, 62, 88, true, 'zjh');
        // Middle: Status + own 3 cards
        drawWhoTag(cx, 212, `第 ${handNo} / ${totalHands} 局 · ${ask.side === 'banker' ? '莊家回合' : '閒家回合'} · 投入 客${fmtCasino(game, Number(put.guest ?? 0))} / 莊${fmtCasino(game, Number(put.banker ?? 0))}`);
        const cStart = cx - (3 * 88 - 12) * 0.5;
        cards.forEach((c, i) => drawPlayingCard(c, cStart + i * 88, 250, 76, 110, !seen, 'zjh'));
        draw.textCenter(
          seen ? `已看牌・牌型【${handName}】` : '悶牌狀態（跟注僅需一半籌碼）',
          cx,
          372,
          17,
          seen ? 0xff9dffb0 : 0xfffff3c8,
          1,
        );
        // Animated ROUND splash during opening 950ms (1:1 casino.ts roundSplash!)
        const rEl = nowMs - playOpenAt;
        if (rEl < 950) {
          const alpha = rEl < 220 ? Math.round((rEl / 220) * 255) : rEl > 700 ? Math.round(((950 - rEl) / 250) * 255) : 255;
          const sc = rEl < 220 ? 0.65 + 0.35 * (rEl / 220) : 1;
          const bw2 = Math.round(300 * sc), bh2 = Math.round(76 * sc);
          draw.roundRectGradV(cx - bw2 * 0.5, 224 - bh2 * 0.5, bw2, bh2, 18, argb(Math.round(alpha * 0.94), 48, 28, 8), argb(Math.round(alpha * 0.96), 14, 8, 2));
          draw.strokeRoundRect(cx - bw2 * 0.5, 224 - bh2 * 0.5, bw2, bh2, 18, 2.4, argb(alpha, 241, 207, 115));
          draw.textCenter(`ROUND ${handNo} / ${totalHands}`, cx, 224 - 28, 24, argb(alpha, 255, 243, 192), 1, false);
          draw.textCenter(`第 ${handNo} 局開始`, cx, 224 + 4, 15, argb(alpha, 241, 207, 115), 0);
        }
      } else if (phase === 'niuniu') {
        const four = (Array.isArray(ask.four) ? ask.four : []) as number[];
        const isBanker = ask.side === 'banker';
        // Top: Opponent's 5 face-down cards (1:1 casino.ts!)
        drawWhoTag(cx, 76, isBanker ? `閒家手牌（已押 ${Number(ask.bet ?? 1)} 倍）` : '莊家手牌（暗牌）');
        const oStart = cx - (5 * 70 - 10) * 0.5;
        for (let i = 0; i < 5; i++) drawPlayingCard(-1, oStart + i * 70, 110, 60, 86, true, 'niuniu');
        // Bottom: Own 4 open cards + 5th card in squeeze-frame
        drawWhoTag(cx, 212, isBanker ? '莊家看四張決定是否加倍（第 5 張即將咪牌）' : '牛牛看四張搶倍率（第 5 張即將咪牌開出）');
        const cStart = cx - (5 * 90 - 12) * 0.5;
        four.forEach((c, i) => drawPlayingCard(c, cStart + i * 90, 250, 78, 112, false, 'niuniu'));
        drawPlayingCard(-1, cStart + 4 * 90, 250, 78, 112, true, 'niuniu');
        bank.drawPicInBox('maps/remake/casino/lux/p-squeeze-frame.png', cStart + 4 * 90 - 4, 246, 86, 120, 'contain', argb(195, 255, 255, 255));
        draw.textCenter('牛七~九 ×2・牛牛 ×3・五花牛 / 炸彈 / 五小牛 ×5', cx, 376, 13, 0xfff1cf73, 0);
      } else {
        drawWhoTag(cx, 232, '莊家開牌時刻！請按下按鈕揭曉結果');
      }

      // Bottom Black-Glass Action Bar (.cs-bar)
      draw.roundRectGradV(12, 466, SCREEN_W - 24, 68, 14, argb(232, 22, 18, 12), argb(244, 8, 6, 4));
      draw.strokeRoundRect(12, 466, SCREEN_W - 24, 68, 14, 1.3, argb(165, 241, 207, 115));
      const betPill = `${GAME_NAMES[gameKind]}・底注 ${fmtCasino(game, Number(ask.stake ?? minStake))}`;
      draw.roundRect(24, 480, 300, 40, 12, argb(165, 0, 0, 0));
      draw.strokeRoundRect(24, 480, 300, 40, 12, 1.1, argb(145, 241, 207, 115));
      draw.textFit(T(betPill), 34, 491, 280, 15, 0xfff7ecd0, 0, 'center');

      const acts = getPlayActions();
      const bw = Math.min(182, Math.floor((580 - (acts.length - 1) * 10) / Math.max(1, acts.length)));
      const totalBW = acts.length * bw + (acts.length - 1) * 10;
      const bx0 = SCREEN_W - 22 - totalBW;
      for (let i = 0; i < acts.length; i++) {
        const a = acts[i];
        drawLuxBtn(bx0 + i * (bw + 10), 474, bw, 52, a.label, a.style, { px: 15, focused: i === actIdx, disabled: a.disabled });
      }
    },
  };
}

/** Jewel tile colors per symbol (exact slot-show.css:18-21!). */
const SLOT5_TILE_PAL: Record<number, [number, number]> = {
  0: [0xffffcf4a, 0xffa3121c],
  1: [0xff4a3a10, 0xff140e02],
  2: [0xff5a0a10, 0xff1a0204],
  3: [0xffb04ad0, 0xff3a0a50],
  4: [0xffff86b0, 0xff6a1a3a],
  5: [0xff4aa8ff, 0xff0a2a6a],
  6: [0xffd8c040, 0xff4a3a06],
  7: [0xffff6a4a, 0xff6a1406],
  8: [0xff3ad8c8, 0xff064a44],
  10: [0xffffe27a, 0xff8a5a08],
  11: [0xff8a5a2a, 0xff2a1406],
};

/** 1:1 Android 1.4.2 slot-show.ts/.css jewel symbol tile with unframed character faces, dancing wobble & tags! */
function drawSlot5SymCell(
  sym: number,
  x: number,
  y: number,
  w: number,
  h: number,
  nowMs: number,
  opts?: { dancing?: boolean; dim?: boolean; coinVal?: number | string | null; scale?: number },
) {
  const dancing = !!opts?.dancing;
  const dim = !!opts?.dim;
  const danceSc = dancing ? 1 + 0.08 * (0.5 + 0.5 * Math.sin(nowMs * 0.011)) : 1;
  const sc = (opts?.scale ?? 1) * danceSc;
  const dw = w * sc;
  const dh = h * sc;
  const dx = x + (w - dw) * 0.5;
  const dy = y + (h - dh) * 0.5;

  // Jewel tile inset 5% 4%
  const ix = dx + dw * 0.04;
  const iy = dy + dh * 0.05;
  const iw = dw * 0.92;
  const ih = dh * 0.9;
  const rad = Math.max(5, Math.round(Math.min(iw, ih) * 0.16));
  const [cTop, cBot] = SLOT5_TILE_PAL[sym] ?? [0xff3a2a14, 0xff120c04];

  if (dancing) {
    draw.softGlowCircle(dx + dw * 0.5, dy + dh * 0.5, Math.max(iw, ih) * 0.65, 0xffdc6e, 155, true);
  }
  draw.roundRectGradV(ix, iy, iw, ih, rad, cTop, cBot);
  draw.strokeRoundRect(ix, iy, iw, ih, rad, dancing ? 2.2 : 1.3, dancing ? 0xfffff3b0 : argb(150, 255, 225, 140));

  const tint = dim ? argb(255, 115, 110, 118) : 0xffffffff;
  const padX = Math.max(3, iw * 0.07);
  const padY = Math.max(3, ih * 0.08);
  const artW = iw - padX * 2;
  const artH = ih - padY * 2;
  const artX = ix + padX;
  const artY = iy + padY;

  if (sym === Slot5.WILD) {
    const fr = dancing ? Math.floor(nowMs / 110) % 8 : 0;
    bank.drawSpriteInBox('Data', 397, fr, artX, artY - 2, artW, artH, tint, false, 'contain');
    const tw = Math.min(iw - 6, 42);
    draw.roundRectGradV(ix + (iw - tw) * 0.5, iy + ih - 15, tw, 13, 6, 0xfffff1b0, 0xffc4902c);
    draw.textCenter('WILD', ix + iw * 0.5, iy + ih - 14, 10, 0xff2a1804, 0, false);
  } else if (sym === Slot5.COIN) {
    const fr = dancing ? Math.floor(nowMs / 110) % 8 : 0;
    bank.drawSpriteInBox('Data', 396, fr, artX, artY - 2, artW, artH, tint, false, 'contain');
    const cv = opts?.coinVal;
    const tag = cv !== null && cv !== undefined ? (typeof cv === 'number' ? `×${cv}` : String(cv)) : '';
    if (tag) {
      const isNamed = typeof cv === 'string';
      if (isNamed) {
        const tw = Math.min(iw - 4, Math.max(36, texts.measure(tag, 10, 0) + 10));
        draw.roundRect(ix + (iw - tw) * 0.5, iy + ih - 16, tw, 14, 6, argb(200, 0, 0, 0));
      }
      draw.textCenter(tag, ix + iw * 0.5, iy + ih - 15, 11, isNamed ? 0xffff4d6d : 0xfffff7c8, 1, false);
    }
  } else if (sym === Slot5.BONUS) {
    bank.drawSpriteInBox('Data', 409, 0, artX, artY - 2, artW, artH, tint, false, 'contain');
    const tw = Math.min(iw - 4, 46);
    draw.roundRectGradV(ix + (iw - tw) * 0.5, iy + ih - 15, tw, 13, 6, 0xffffd0a0, 0xff8a3a06);
    draw.textCenter('BONUS', ix + iw * 0.5, iy + ih - 14, 10, 0xffffffff, 0, false);
  } else {
    const cid = Slot5.SYMBOL_CHAR[sym];
    if (cid !== undefined) {
      // Unframed HD character face (exact slot-show.ts:49 — laugh/star-eyed on win!)
      const expr = dancing ? (Math.floor(nowMs / 110) % 2 ? 7 : 3) : 0;
      const fPic = `maps/remake/faces/${cid}-${expr}.png`;
      if (!bank.drawPicInBox(fPic, artX, artY, artW, artH, 'contain', tint)) {
        bank.drawPicInBox(`maps/remake/faces/${cid}-0.png`, artX, artY, artW, artH, 'contain', tint);
      }
    } else {
      bank.drawPicInBox(`maps/remake/casino/lux/sym-${clamp(sym, 0, 8)}.png`, artX, artY, artW, artH, 'contain', tint);
      if (sym === Slot5.SCATTER) {
        const tw = Math.min(iw - 6, 40);
        draw.roundRectGradV(ix + (iw - tw) * 0.5, iy + ih - 15, tw, 13, 6, 0xffb0ffb0, 0xff0a5a1a);
        draw.textCenter('FREE', ix + iw * 0.5, iy + ih - 14, 10, 0xffffffff, 0, false);
      }
    }
  }

  if (dim) {
    draw.roundRect(ix, iy, iw, ih, rad, argb(138, 6, 4, 10));
  }
}

/** Shared 1:1 Android 1.4.2 5x3 Slot Cabinet chrome (slot-cabinet.png + marquee 4 jackpots + panel + 集元寶 meter with 福神!). */
function drawSlot5CabinetChrome(
  game: Game,
  cabX: number,
  cabY: number,
  cabW: number,
  cabH: number,
  stake: number,
  points: number,
  msgLeft: string,
  amtRight: string,
  opts?: { freeMode?: boolean; meterPulse?: number },
) {
  if (opts?.freeMode) {
    draw.softGlowCircle(cabX + cabW * 0.5, cabY + cabH * 0.5, cabW * 0.56, 0x50ff78, 130, true);
  }
  bank.drawPicInBox(
    'maps/remake/casino/lux/slot-cabinet.png',
    cabX,
    cabY,
    cabW,
    cabH,
    'stretch',
    opts?.freeMode ? 0xffd2ffe0 : 0xffffffff,
  );

  // 4 Jackpots embedded ON the cabinet top marquee (exact slot-show.css:43-47: left 17%..83%, top 5%..16.5%)
  const jpX = cabX + cabW * 0.17;
  const jpY = cabY + cabH * 0.05;
  const jpW = cabW * 0.66;
  const jpH = cabH * 0.115;
  const jpDefs: { name: keyof typeof Slot5.NAMED; bg: number }[] = [
    { name: 'MINI', bg: 0xff2a8a3a },
    { name: 'MINOR', bg: 0xff2a5ac8 },
    { name: 'MAJOR', bg: 0xffa02ac8 },
    { name: 'GRAND', bg: 0xffc8202a },
  ];
  const cellW = jpW / 4;
  for (let i = 0; i < 4; i++) {
    const jp = jpDefs[i];
    const cx = jpX + (i + 0.5) * cellW;
    const pw = Math.min(cellW - 8, 52);
    draw.roundRect(cx - pw * 0.5, jpY + 1, pw, 14, 6, jp.bg);
    draw.textCenter(jp.name, cx, jpY + 2, 10, 0xffffffff, 0, false);
    draw.textFit(fmtCasino(game, Slot5.NAMED[jp.name] * stake), jpX + i * cellW + 2, jpY + Math.max(16, jpH * 0.44), cellW - 4, 13, 0xfffff3c0, 1, 'center');
  }

  // Cabinet Panel (.sx-panel: left 18%..82%, top 79%, height 8%)
  const panX = cabX + cabW * 0.18;
  const panY = cabY + cabH * 0.788;
  const panW = cabW * 0.64;
  if (msgLeft) draw.textFit(T(msgLeft), panX + 8, panY + 5, panW * 0.56, 13, 0xfff1cf73, 1, 'left');
  if (amtRight) draw.textFit(amtRight, panX + panW * 0.48, panY + 2, panW * 0.5 - 8, 19, 0xffffffff, 1, 'right');

  // 集元寶 Meter (.sx-meter: left 20%..80%, top 89.8%, height 6.8%) + Data#399 福神 sprite on right end!
  const mX = cabX + cabW * 0.2;
  const mY = cabY + cabH * 0.896;
  const mW = cabW * 0.6;
  const mH = Math.max(20, cabH * 0.068);
  const pulse = opts?.meterPulse ?? 0;
  if (pulse > 0) {
    draw.softGlowCircle(mX + mW * 0.5, mY + mH * 0.5, mW * 0.45, 0xffdc6e, Math.round(160 * pulse), true);
  }
  draw.roundRect(mX, mY, mW, mH, mH * 0.5, argb(205, 0, 0, 0));
  const fillFrac = clamp(points / Slot5.METER, 0, 1);
  if (fillFrac > 0.005) {
    const fw = Math.max(mH, mW * fillFrac);
    draw.roundRectGradV(mX + 1, mY + 1, fw - 2, mH - 2, (mH - 2) * 0.5, 0xfffff3b0, 0xffa86a08, 0xffffd24a);
  }
  draw.strokeRoundRect(mX, mY, mW, mH, mH * 0.5, pulse > 0 ? 2 : 1.2, pulse > 0 ? 0xfffff3b0 : 0xffc99a3a);
  draw.textCenter(`集元寶 ${Math.min(Slot5.METER, Math.max(0, Math.round(points)))}/${Slot5.METER}`, mX + mW * 0.5, mY + Math.round((mH - 12) * 0.5), 11, 0xffffffff, 1, false);
  const godSz = Math.round(mH * 2.1);
  bank.drawSpriteInBox('Data', 399, 0, mX + mW - godSz * 0.32, mY + mH * 0.5 - godSz * 0.56, godSz, godSz, 0xffffffff, false, 'contain');
}

function createCasinoSquareModal(game: Game, ask: Record<string, unknown>, resolve: (ans: unknown) => void): ModalView {
  // 1:1 Android 1.4.2 casino-square.ts + casino-square.css: full 960x544 Black-Glass & Gold Luxury Stage!
  const t = String(ask.t);
  const pl = game.players[Number(ask.p ?? 0)];
  const minStake = Math.max(100, Number(ask.min ?? 100));
  const maxStake = Math.max(minStake, Number(ask.max ?? minStake * 10));
  const cashVal = Number(ask.cash ?? pl?.cash ?? 0);
  const poolVal = Number(ask.pool ?? -1);
  const slotLevels = [1, 2, 3, 5, 10, 20, 30, 50, 100].map(k => k * minStake).filter(v => v <= maxStake);
  if (!slotLevels.length) slotLevels.push(minStake);
  let stake = clamp(Number(ask.stake ?? minStake), minStake, maxStake);
  if (t === 'casino-slot') {
    let bestLv = slotLevels[0];
    for (const lv of slotLevels) if (lv <= stake) bestLv = lv;
    stake = bestLv;
  }

  const kindKey = t === 'casino-roulette' ? 'roulette' : t === 'casino-sicbo' ? 'sicbo' : t === 'casino-hilo' ? 'hilo' : 'slot';
  const bgPic = kindKey === 'slot' ? 'maps/remake/casino/lux/r-lobby.png' : `maps/remake/casino/lux/t-${kindKey}.png`;
  const CHIP_PICS = [
    'maps/remake/casino/lux/p-chip-blue.png',
    'maps/remake/casino/lux/p-chip-red.png',
    'maps/remake/casino/lux/p-chip-green.png',
    'maps/remake/casino/lux/p-chip-purple.png',
  ];
  const CHIP_COLS = [0xff1f5fd0, 0xffc81e2c, 0xff18924a, 0xff6a2fd8];
  const chips = [minStake, minStake * 5, minStake * 10, minStake * 50].filter(v => v <= Math.max(minStake, maxStake));

  bank.pic(bgPic, false);
  bank.pic('maps/remake/casino/lux/ui-bet-plate.png', false);
  bank.pic('maps/remake/casino/lux/ui-spin.png', false);
  bank.pic('maps/remake/casino/lux/ui-minus.png', false);
  bank.pic('maps/remake/casino/lux/ui-plus.png', false);
  for (const bp of Object.values(LUX_BTN_PICS)) bank.pic(bp, false);
  for (const cp of CHIP_PICS) bank.pic(cp, false);
  if (kindKey === 'slot') {
    bank.pic('maps/remake/casino/lux/slot-cabinet.png', false);
    for (let si = 0; si <= 8; si++) bank.pic(`maps/remake/casino/lux/sym-${si}.png`, false);
    for (const cid of Object.values(Slot5.SYMBOL_CHAR)) bank.pic(`maps/remake/faces/${cid}-0.png`, false);
    bank.warmSprite('Data', 397, false);
    bank.warmSprite('Data', 396, false);
    bank.warmSprite('Data', 399, false);
    bank.warmSprite('Data', 409, false);
  } else if (kindKey === 'sicbo') {
    bank.pic('maps/remake/casino/lux/p-dice-cup.png', false);
    bank.pic('maps/remake/casino/lux/p-dice-plate.png', false);
  } else if (kindKey === 'roulette') {
    bank.pic('maps/remake/casino/lux/p-roulette-turret.png', false);
  } else if (kindKey === 'hilo') {
    casinoSfx.flip();
  }

  const SQ_TITLE: Record<string, string> = { roulette: '輪盤', sicbo: '骰寶', hilo: '比大小', slot: '拉霸機' };
  const SQ_SUB: Record<string, string> = {
    roulette: '紅黑單雙大小 1賠1・一打 1賠2・單號 1賠35',
    sicbo: `大小 1賠1・豹子 1賠${Number(ask.triple ?? SICBO_TRIPLE)}・豹子通殺大小`,
    hilo: `猜下一張大還是小・猜對翻倍・最多 ${Number(ask.max_steps ?? HILO_MAX)} 次`,
    slot: '財神百搭・三顆金骰子送免費遊戲・元寶聚寶盆・五個 7 頭獎',
  };

  // Shared 960x544 Black-Glass Header + Gold Frame Renderer (exact casino-square.css!)
  const HEAD_H = 58;
  const FOOT_H = 104;
  const FOOT_Y = SCREEN_H - FOOT_H; // 440

  const drawSqShell = () => {
    const bgFallTop = kindKey === 'roulette' ? 0xff5a1626 : kindKey === 'sicbo' ? 0xff1a2a5a : kindKey === 'hilo' ? 0xff3e1a5a : 0xff3a2a10;
    const bgFallBot = kindKey === 'roulette' ? 0xff180408 : kindKey === 'sicbo' ? 0xff060a1c : kindKey === 'hilo' ? 0xff12061c : 0xff0c0802;
    draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, bgFallTop, bgFallBot);
    bank.drawPicInBox(bgPic, 0, HEAD_H, SCREEN_W, FOOT_Y - HEAD_H, 'cover', kindKey === 'slot' ? argb(145, 255, 255, 255) : 0xffffffff);
    draw.rect(0, HEAD_H, SCREEN_W, FOOT_Y - HEAD_H, argb(kindKey === 'slot' ? 118 : 68, 0, 0, 0));

    // Top Black-Glass Header (.sq-head)
    draw.gradRectV(0, 0, SCREEN_W, HEAD_H, argb(236, 22, 18, 12), argb(242, 8, 6, 4));
    draw.rect(0, HEAD_H - 1.5, SCREEN_W, 1.5, argb(170, 241, 207, 115));
    draw.text(SQ_TITLE[kindKey], 20, 10, 26, 0xfff6df8c, 1);
    const titleW = texts.measure(SQ_TITLE[kindKey], 26, 1) + 34;
    draw.textFit(SQ_SUB[kindKey], titleW, 20, 560 - titleW, 12, 0xffd9c79a, 0, 'left');

    // Top-right 2 Stat Cards (Player Cash + Public Pool)
    const poolStr = poolVal < 0 ? '獎金無限' : fmtCasino(game, poolVal);
    const poolLbl = poolVal < 0 ? '莊家' : '公共獎池';
    const cashStr = fmtCasino(game, cashVal);
    const whoLbl = `${pl ? T(game.name(pl.id)) : ''}・現金`;
    const drawStat = (sx: number, sw: number, lbl: string, val: string, goldVal: boolean) => {
      draw.roundRect(sx, 8, sw, 42, 9, argb(145, 0, 0, 0));
      draw.strokeRoundRect(sx, 8, sw, 42, 9, 1.2, argb(135, 241, 207, 115));
      draw.textRight(lbl, sx + sw - 10, 11, 11, 0xffcdbb8c, 0);
      draw.textRight(val, sx + sw - 10, 26, 16, goldVal ? 0xfff1cf73 : 0xffffffff, 0, false);
    };
    drawStat(SCREEN_W - 156, 140, poolLbl, poolStr, true);
    drawStat(SCREEN_W - 318, 152, whoLbl, cashStr, false);

    // Bottom Black-Glass Footer (.sq-foot)
    draw.gradRectV(0, FOOT_Y, SCREEN_W, FOOT_H, argb(236, 22, 18, 12), argb(246, 8, 6, 4));
    draw.rect(0, FOOT_Y, SCREEN_W, 1.5, argb(170, 241, 207, 115));

    // Outer subtle luxury gold rim
    draw.strokeRoundRect(1.5, 1.5, SCREEN_W - 3, SCREEN_H - 3, 6, 2, 0xffc4902c);
  };

  // Shared Luxury Action Button (.sq-btn) using real `ui-btn-*.png` textures!
  const drawSqBtn = (bx: number, by: number, bw: number, bh: number, label: string, style: 'gold' | 'ghost' | 'hi' | 'lo' | 'stop' = 'gold', disabled = false) => {
    if (style === 'lo' && !disabled) {
      draw.roundRect(bx, by + 3, bw, bh, 11, 0xff0a1e5a);
      draw.roundRect(bx, by, bw, bh, 11, 0xffc8dcff);
      draw.roundRectGradV(bx + 1.5, by + 1.5, bw - 3, bh - 3, 9.5, 0xff3a7ae8, 0xff14389a);
      draw.textCenter(label, bx + bw * 0.5, by + Math.round((bh - 17) * 0.5), 16, 0xffffffff, 1);
      return;
    }
    const luxStyle = style === 'ghost' ? 'black' : style === 'hi' || style === 'stop' ? 'red' : 'gold';
    drawLuxBtn(bx, by, bw, bh, label, luxStyle, { px: 16, disabled });
  };

  // Shared Chip Tray + Stake Plaque in footer (x = 18..572)
  const drawChipTray = (startX: number) => {
    const cy = FOOT_Y + 26;
    for (let i = 0; i < chips.length; i++) {
      const cx = startX + i * 56;
      if (!bank.drawPicInBox(CHIP_PICS[i % 4], cx, cy, 50, 50, 'contain')) {
        draw.circle(cx + 25, cy + 25, 24, CHIP_COLS[i % 4]);
        draw.circle(cx + 25, cy + 25, 16, 0xfff6efe0);
      }
      draw.textCenter(chipShort(game, chips[i]), cx + 25, cy + 18, 12, 0xff2a1c08, 0, false);
    }
    const mx = startX + chips.length * 56 + 6;
    draw.roundRect(mx, cy + 8, 52, 34, 8, argb(175, 0, 0, 0));
    draw.strokeRoundRect(mx, cy + 8, 52, 34, 8, 1.2, argb(170, 241, 207, 115));
    draw.textCenter('最低', mx + 26, cy + 17, 13, 0xfff1cf73, 0);

    draw.roundRect(mx + 58, cy + 8, 52, 34, 8, argb(175, 0, 0, 0));
    draw.strokeRoundRect(mx + 58, cy + 8, 52, 34, 8, 1.2, argb(170, 241, 207, 115));
    draw.textCenter('全押', mx + 84, cy + 17, 13, 0xfff1cf73, 0);

    const px = mx + 122;
    const pw = 166;
    draw.roundRectGradV(px, FOOT_Y + 14, pw, 76, 12, 0xff2a2114, 0xff120d06);
    draw.strokeRoundRect(px, FOOT_Y + 14, pw, 76, 12, 1.4, 0xffb98a2c);
    draw.textCenter('下注', px + pw * 0.5, FOOT_Y + 20, 11, 0xffcdbb8c, 0);
    draw.textFit(fmtCasino(game, stake), px + 8, FOOT_Y + 38, pw - 16, 21, 0xfff1cf73, 0, 'center');
    draw.textFit(`${fmtCasino(game, minStake)} - ${fmtCasino(game, maxStake)}`, px + 8, FOOT_Y + 68, pw - 16, 10, 0xffa9987a, 0, 'center');
  };

  const hitChipTray = (startX: number): boolean => {
    const cy = FOOT_Y + 26;
    for (let i = 0; i < chips.length; i++) {
      if (input.hitTap(startX + i * 56, cy, 50, 50)) {
        input.consumeTap();
        stake = clamp(stake + chips[i], minStake, maxStake);
        casinoSfx.chips();
        return true;
      }
    }
    const mx = startX + chips.length * 56 + 6;
    if (input.hitTap(mx, cy + 8, 52, 34)) {
      input.consumeTap();
      stake = minStake;
      casinoSfx.chips();
      return true;
    }
    if (input.hitTap(mx + 58, cy + 8, 52, 34)) {
      input.consumeTap();
      stake = maxStake;
      casinoSfx.chips();
      return true;
    }
    return false;
  };

  // ------------------------------------------------------------------ C1. 歐式單零輪盤 (ONE unified 0-36 + Outside Bets cloth, ZERO tabs!)
  if (t === 'casino-roulette') {
    let curBet: RouletteBet = { kind: 'red' };
    const boardX = 326, boardY = 82, boardW = 616, boardH = 336;
    const gridX = boardX + 14, gridY = boardY + 18;
    const cellW = 42, cellH = 54, gapG = 3;
    const outY = gridY + 3 * (cellH + gapG) + 18;
    const outW = Math.floor((boardW - 28 - 8 * 5) / 9);
    const outH = 56;
    const ROUL_OUT_9: { key: string; label: string; pay: string; bet: RouletteBet; bgTop: number; bgBot: number }[] = [
      { key: 'red', label: '紅', pay: '1:1', bet: { kind: 'red' }, bgTop: 0xffc8202e, bgBot: 0xff8a0c16 },
      { key: 'black', label: '黑', pay: '1:1', bet: { kind: 'black' }, bgTop: 0xff2a2a30, bgBot: 0xff0c0c10 },
      { key: 'odd', label: '單', pay: '1:1', bet: { kind: 'odd' }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'even', label: '雙', pay: '1:1', bet: { kind: 'even' }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'low', label: '1-18', pay: '1:1', bet: { kind: 'low' }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'high', label: '19-36', pay: '1:1', bet: { kind: 'high' }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'd1', label: '第1打', pay: '2:1', bet: { kind: 'dozen', n: 1 }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'd2', label: '第2打', pay: '2:1', bet: { kind: 'dozen', n: 2 }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
      { key: 'd3', label: '第3打', pay: '2:1', bet: { kind: 'dozen', n: 3 }, bgTop: 0xff24402e, bgBot: 0xff0e2416 },
    ];
    const betKeyOf = (b: RouletteBet) => (b.kind === 'number' ? `n${b.n}` : b.kind === 'dozen' ? `d${b.n}` : b.kind);
    // 2D cursor across full 0-36 grid (row 0..2, col 0=0, 1..12=1..36) + 9 outside bets row (row 3, col 0..8)
    let rRow = 3;
    let rCol = 0;
    const syncSqRoul = () => {
      if (rRow <= 2) {
        curBet = rCol <= 0 ? { kind: 'number', n: 0 } : { kind: 'number', n: (rCol - 1) * 3 + (3 - rRow) };
      } else {
        curBet = ROUL_OUT_9[clamp(rCol, 0, ROUL_OUT_9.length - 1)].bet;
      }
    };

    return {
      blocksBoard: true,
      update() {
        if (input.pressed & BTN.L) { stake = clamp(stake - minStake, minStake, maxStake); casinoSfx.chips(); }
        if (input.pressed & BTN.R) { stake = clamp(stake + minStake, minStake, maxStake); casinoSfx.chips(); }
        if (input.dirX !== 0 || input.dirY !== 0) {
          if (input.dirY !== 0) {
            const prevR = rRow;
            rRow = clamp(rRow + input.dirY, 0, 3);
            if (prevR !== rRow) {
              if (rRow === 3) rCol = clamp(Math.floor((rCol / 13) * ROUL_OUT_9.length), 0, ROUL_OUT_9.length - 1);
              else if (prevR === 3) rCol = clamp(Math.round((rCol / Math.max(1, ROUL_OUT_9.length - 1)) * 12), 0, 12);
            }
          }
          if (input.dirX !== 0) {
            const maxC = rRow <= 2 ? 12 : ROUL_OUT_9.length - 1;
            rCol = (rCol + input.dirX + (maxC + 1)) % (maxC + 1);
          }
          syncSqRoul();
          audio.ui('hover');
        }
        if (input.confirm) {
          casinoSfx.chips();
          resolve({ bet: curBet, stake });
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve(null);
          return;
        }
        if (!input.tapped) return;
        if (hitChipTray(24)) return;
        // 0 green cell
        if (input.hitTap(gridX, gridY, cellW, cellH * 3 + gapG * 2)) {
          input.consumeTap();
          curBet = { kind: 'number', n: 0 };
          audio.ui('click');
          return;
        }
        // 1..36 numbers (exact European roulette 12×3 layout: col = floor((n-1)/3), row = 2 - (n-1)%3)
        for (let n = 1; n <= 36; n++) {
          const col = Math.floor((n - 1) / 3);
          const row = 2 - ((n - 1) % 3);
          const nx = gridX + (col + 1) * (cellW + gapG);
          const ny = gridY + row * (cellH + gapG);
          if (input.hitTap(nx, ny, cellW, cellH)) {
            input.consumeTap();
            curBet = { kind: 'number', n };
            audio.ui('click');
            return;
          }
        }
        // 9 outside bets row
        for (let i = 0; i < ROUL_OUT_9.length; i++) {
          const ox = gridX + i * (outW + 5);
          if (input.hitTap(ox, outY, outW, outH)) {
            input.consumeTap();
            rRow = 3;
            rCol = i;
            curBet = ROUL_OUT_9[i].bet;
            audio.ui('click');
            return;
          }
        }
        // Footer buttons: 不玩 / 轉輪盤
        if (input.hitTap(SCREEN_W - 268, FOOT_Y + 28, 110, 48)) {
          input.consumeTap();
          audio.ui('no');
          resolve(null);
          return;
        }
        if (input.hitTap(SCREEN_W - 146, FOOT_Y + 28, 126, 48)) {
          input.consumeTap();
          casinoSfx.chips();
          resolve({ bet: curBet, stake });
        }
      },
      render(nowMs) {
        drawSqShell();
        // Left: Live luxury European wheel + turret
        const wAng = (nowMs / 1000) * 0.55;
        const bAng = -(nowMs / 1000) * 1.95;
        drawRouletteWheel(164, 248, 282, wAng, bAng, 0.39, curBet.kind === 'number' ? curBet.n : -1);

        // Right: Unified 0-36 + 9 Outside Bets Felt Board (.sq-board)
        draw.roundRect(boardX, boardY, boardW, boardH, 14, argb(110, 0, 0, 0));
        draw.strokeRoundRect(boardX, boardY, boardW, boardH, 14, 1.4, argb(120, 241, 207, 115));

        const activeKey = betKeyOf(curBet);
        // Pass 1a: ALL 0-36 + 9 Outside Bets gradient fills
        const zOn = activeKey === 'n0';
        draw.roundRectGradV(gridX, gridY, cellW, cellH * 3 + gapG * 2, 6, 0xff1a9a50, 0xff0a5a2a);
        for (let n = 1; n <= 36; n++) {
          const col = Math.floor((n - 1) / 3);
          const row = 2 - ((n - 1) % 3);
          const nx = gridX + (col + 1) * (cellW + gapG);
          const ny = gridY + row * (cellH + gapG);
          const isRed = RED.has(n);
          draw.roundRectGradV(nx, ny, cellW, cellH, 5, isRed ? 0xffc8202e : 0xff2a2a30, isRed ? 0xff8a0c16 : 0xff0c0c10);
        }
        for (let i = 0; i < ROUL_OUT_9.length; i++) {
          const o = ROUL_OUT_9[i];
          const ox = gridX + i * (outW + 5);
          draw.roundRectGradV(ox, outY, outW, outH, 8, o.bgTop, o.bgBot);
        }
        // Pass 1b: ALL 46 strokeRoundRect borders merged into 1 single roundRingAtlas GXM draw!
        draw.strokeRoundRect(gridX, gridY, cellW, cellH * 3 + gapG * 2, 6, zOn ? 3 : 1.2, zOn ? 0xfff1cf73 : argb(150, 255, 230, 160));
        const cellRim = argb(140, 255, 230, 160);
        for (let n = 1; n <= 36; n++) {
          const col = Math.floor((n - 1) / 3);
          const row = 2 - ((n - 1) % 3);
          const nx = gridX + (col + 1) * (cellW + gapG);
          const ny = gridY + row * (cellH + gapG);
          const on = activeKey === `n${n}`;
          draw.strokeRoundRect(nx, ny, cellW, cellH, 5, on ? 3 : 1, on ? 0xfff1cf73 : cellRim);
        }
        const outRim = argb(145, 255, 230, 160);
        for (let i = 0; i < ROUL_OUT_9.length; i++) {
          const ox = gridX + i * (outW + 5);
          const on = activeKey === ROUL_OUT_9[i].key;
          draw.strokeRoundRect(ox, outY, outW, outH, 8, on ? 3 : 1.2, on ? 0xfff1cf73 : outRim);
        }
        // Pass 2: ALL 0-36 numbers & Outside Bet labels batched in shared text atlas!
        draw.textCenter('0', gridX + cellW * 0.5, gridY + Math.round((cellH * 3 + gapG * 2 - 20) * 0.5), 20, 0xffffffff, 1, false);
        for (let n = 1; n <= 36; n++) {
          const col = Math.floor((n - 1) / 3);
          const row = 2 - ((n - 1) % 3);
          const nx = gridX + (col + 1) * (cellW + gapG);
          const ny = gridY + row * (cellH + gapG);
          draw.textCenter(String(n), nx + cellW * 0.5, ny + 18, 16, 0xffffffff, 0, false);
        }
        for (let i = 0; i < ROUL_OUT_9.length; i++) {
          const o = ROUL_OUT_9[i];
          const ox = gridX + i * (outW + 5);
          draw.textFit(o.label, ox + 3, outY + 11, outW - 6, 14, 0xffffffff, 0, 'center');
        }
        for (let i = 0; i < ROUL_OUT_9.length; i++) {
          const o = ROUL_OUT_9[i];
          const ox = gridX + i * (outW + 5);
          draw.textCenter(o.pay, ox + outW * 0.5, outY + 34, 11, 0xffe8d9a8, 0, false);
        }

        draw.textCenter(`當前押注：${formatRouletteBet(curBet)}`, boardX + boardW * 0.5, boardY + boardH - 36, 16, 0xfff1cf73, 1);

        // Luxury Chip Tray + Buttons in Footer
        drawChipTray(24);
        drawSqBtn(SCREEN_W - 268, FOOT_Y + 28, 110, 48, '不玩', 'ghost');
        drawSqBtn(SCREEN_W - 146, FOOT_Y + 28, 126, 48, '轉輪盤', 'gold');
      },
    };
  }

  // ------------------------------------------------------------------ C2. 豪華骰寶 (Full Felt Table + 3 Stacked Luxury Zones + Chip Tray!)
  if (t === 'casino-sicbo') {
    const triplePay = Number(ask.triple ?? SICBO_TRIPLE);
    const zones: { key: 'small' | 'big' | 'triple'; big: string; span: string; sub: string; crimson?: boolean }[] = [
      { key: 'small', big: '小', span: '總和 4–10 點', sub: '1 賠 1（豹子通殺）' },
      { key: 'big', big: '大', span: '總和 11–17 點', sub: '1 賠 1（豹子通殺）' },
      { key: 'triple', big: '豹子', span: '三顆同點', sub: `1 賠 ${triplePay}`, crimson: true },
    ];
    let zSel = 1; // default 大
    const zx = 508, zw = 382, zh = 92, zGap = 14, zy0 = 96;

    return {
      blocksBoard: true,
      update() {
        if (input.pressed & BTN.L) { stake = clamp(stake - minStake, minStake, maxStake); casinoSfx.chips(); }
        if (input.pressed & BTN.R) { stake = clamp(stake + minStake, minStake, maxStake); casinoSfx.chips(); }
        if (input.dirY !== 0) { zSel = (zSel + input.dirY + 3) % 3; audio.ui('hover'); }
        if (input.confirm) {
          casinoSfx.chips();
          resolve({ bet: zones[zSel].key, stake });
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve(null);
          return;
        }
        if (!input.tapped) return;
        if (hitChipTray(24)) return;
        for (let i = 0; i < 3; i++) {
          if (input.hitTap(zx, zy0 + i * (zh + zGap), zw, zh)) {
            input.consumeTap();
            zSel = i;
            audio.ui('click');
            return;
          }
        }
        if (input.hitTap(SCREEN_W - 268, FOOT_Y + 28, 110, 48)) {
          input.consumeTap();
          audio.ui('no');
          resolve(null);
          return;
        }
        if (input.hitTap(SCREEN_W - 146, FOOT_Y + 28, 126, 48)) {
          input.consumeTap();
          casinoSfx.chips();
          resolve({ bet: zones[zSel].key, stake });
        }
      },
      render(nowMs) {
        drawSqShell();
        // Left: Luxury Dice Plate + Floating Dice Cup (.sq-dicebox)
        const dcx = 256;
        const bob = Math.sin(nowMs * 0.004) * 3.5;
        bank.drawPicInBox('maps/remake/casino/lux/p-dice-plate.png', dcx - 165, 206, 330, 198, 'contain');
        bank.drawPicInBox('maps/remake/casino/lux/p-dice-cup.png', dcx - 104, 108 + bob, 208, 208, 'contain');

        // Right: 3 Stacked Luxury Gold-Trimmed Betting Zones (.sq-zones)
        for (let i = 0; i < 3; i++) {
          const z = zones[i];
          const zy = zy0 + i * (zh + zGap);
          const on = i === zSel;
          draw.roundRectGradV(
            zx,
            zy,
            zw,
            zh,
            14,
            z.crimson ? argb(235, 96, 20, 32) : argb(225, 22, 34, 78),
            z.crimson ? argb(242, 34, 6, 12) : argb(235, 6, 10, 32),
          );
          draw.strokeRoundRect(zx, zy, zw, zh, 14, on ? 3.2 : 1.4, on ? 0xfff1cf73 : argb(165, 255, 230, 160));
          draw.textCenter(z.big, zx + 66, zy + 26, z.big.length > 1 ? 28 : 34, 0xfff1cf73, 1);
          draw.text(z.span, zx + 136, zy + 22, 18, 0xffffffff, 0);
          draw.text(z.sub, zx + 136, zy + 52, 13, 0xffd9c79a, 0);
        }

        drawChipTray(24);
        drawSqBtn(SCREEN_W - 268, FOOT_Y + 28, 110, 48, '不玩', 'ghost');
        drawSqBtn(SCREEN_W - 146, FOOT_Y + 28, 126, 48, '搖骰子', 'gold');
      },
    };
  }

  // ------------------------------------------------------------------ C3. 撲克比大小 (5-deck random + smooth 650ms between-step 3D card flip!)
  if (t === 'casino-hilo') {
    const curCard = Number(ask.card ?? -1);
    const step = Number(ask.step ?? 0);
    const maxSteps = Number(ask.max_steps ?? HILO_MAX);
    const pot = Number(ask.pot ?? 0);
    const hist = (Array.isArray(ask.history) ? ask.history : []) as { card: number; guess?: string; right?: boolean }[];
    let sel = 1; // 0 = low, 1 = high
    let chimePlayed = false;
    if (step === 0) {
      hiloDeck = CASINO_DECKS[Math.floor(Math.random() * CASINO_DECKS.length)];
      hiloPrevLen = hist.length;
      hiloPrevCard = curCard;
      hiloFlipCard = -1;
      hiloFlipStartMs = 0;
    } else if (hist.length > hiloPrevLen) {
      const lastEntry = hist[hist.length - 1];
      hiloFlipCard = lastEntry ? lastEntry.card : curCard;
      hiloFlipStartMs = host.now();
      hiloPrevLen = hist.length;
      casinoSfx.flip();
    }
    const FLIP_HOLD_MS = 650;

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (hiloFlipCard >= 0) {
          const flEl = nowMs - hiloFlipStartMs;
          if (flEl >= 480 && !chimePlayed) {
            chimePlayed = true;
            audio.sfx(Sfx.points);
          }
          if (flEl >= FLIP_HOLD_MS) {
            hiloPrevCard = curCard;
            hiloFlipCard = -1;
          }
        }
        if (step === 0) {
          if (input.pressed & BTN.L) { stake = clamp(stake - minStake, minStake, maxStake); casinoSfx.chips(); }
          if (input.pressed & BTN.R) { stake = clamp(stake + minStake, minStake, maxStake); casinoSfx.chips(); }
        }
        if (input.dirX !== 0) { sel = 1 - sel; audio.ui('hover'); }
        if (input.confirm) {
          audio.ui('yes');
          if (step === 0) resolve({ stake, guess: sel === 0 ? 'low' : 'high' });
          else if (step >= maxSteps) resolve('stop');
          else resolve(sel === 0 ? 'low' : 'high');
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve(step > 0 ? 'stop' : null);
          return;
        }
        if (!input.tapped) return;
        if (step === 0) {
          if (hitChipTray(20)) return;
          if (input.hitTap(SCREEN_W - 350, FOOT_Y + 28, 96, 48)) { input.consumeTap(); audio.ui('no'); resolve(null); return; }
          if (input.hitTap(SCREEN_W - 244, FOOT_Y + 28, 108, 48)) { input.consumeTap(); audio.ui('yes'); resolve({ stake, guess: 'low' }); return; }
          if (input.hitTap(SCREEN_W - 126, FOOT_Y + 28, 108, 48)) { input.consumeTap(); audio.ui('yes'); resolve({ stake, guess: 'high' }); }
        } else {
          const canCont = step < maxSteps;
          const takeW = 216;
          const actW = canCont ? takeW + 10 + 116 + 10 + 116 : takeW;
          const ax0 = Math.round(SCREEN_W - actW - 28);
          if (input.hitTap(ax0, FOOT_Y + 28, takeW, 48)) { input.consumeTap(); audio.ui('yes'); resolve('stop'); return; }
          if (canCont && input.hitTap(ax0 + takeW + 10, FOOT_Y + 28, 116, 48)) { input.consumeTap(); audio.ui('yes'); resolve('low'); return; }
          if (canCont && input.hitTap(ax0 + takeW + 136, FOOT_Y + 28, 116, 48)) { input.consumeTap(); audio.ui('yes'); resolve('high'); }
        }
      },
      render(nowMs) {
        drawSqShell();
        const flipping = hiloFlipCard >= 0 && nowMs - hiloFlipStartMs < FLIP_HOLD_MS;
        // History strip at top
        const histList = flipping ? hist.slice(0, -2) : hist.slice(0, -1);
        if (histList.length > 0) {
          const shown = histList.slice(-8);
          const hx0 = Math.round((SCREEN_W - shown.length * 56) * 0.5);
          shown.forEach((hItem, idx) => {
            const hx = hx0 + idx * 56;
            drawPlayingCard(hItem.card, hx, 72, 46, 66, false, hiloDeck);
            if (hItem.guess) {
              draw.roundRect(hx + 3, 130, 40, 17, 8, hItem.right ? 0xff0d3a1e : 0xff3a0d10);
              draw.strokeRoundRect(hx + 3, 130, 40, 17, 8, 1, hItem.right ? 0xff3fa060 : 0xffa03a3a);
              draw.textCenter(`${hItem.guess === 'high' ? '大' : '小'}${hItem.right ? '√' : '×'}`, hx + 23, 132, 11, hItem.right ? 0xff8ff0a8 : 0xffff9a90, 0);
            }
          });
        }
        const cy = hist.length > 1 ? 168 : 114;
        const cx = SCREEN_W * 0.5;
        const leftCard = flipping && hiloPrevCard >= 0 ? hiloPrevCard : curCard;
        drawPlayingCard(leftCard, cx - 188, cy, 132, 186, false, hiloDeck);
        draw.textCenter('這張牌', cx - 122, cy + 194, 14, 0xffd9c79a, 0);
        draw.textCenter(step > 0 ? `×${1 << step}` : 'VS', cx, cy + 72, 32, 0xfff1cf73, 1, false);
        if (flipping) {
          const fu = clamp((nowMs - hiloFlipStartMs) / 380, 0, 1);
          drawPlayingCard(hiloFlipCard, cx + 56, cy, 132, 186, false, hiloDeck, { flip: fu, highlight: fu >= 0.85 });
          if (fu >= 0.85) draw.textCenter('猜對！', cx + 122, cy - 26, 18, 0xff7cff98, 1);
        } else {
          drawPlayingCard(-1, cx + 56, cy, 132, 186, true, hiloDeck);
        }
        draw.textCenter('下一張', cx + 122, cy + 194, 14, 0xffd9c79a, 0);
        draw.textCenter('A 最大 · 2 最小 · 猜對獎金翻倍 · 一樣大算輸', cx, FOOT_Y - 28, 13, 0xffcdbb8c, 0);

        if (step === 0) {
          drawChipTray(20);
          drawSqBtn(SCREEN_W - 350, FOOT_Y + 28, 96, 48, '不玩', 'ghost');
          drawSqBtn(SCREEN_W - 244, FOOT_Y + 28, 108, 48, '猜小', 'lo');
          drawSqBtn(SCREEN_W - 126, FOOT_Y + 28, 108, 48, '猜大', 'hi');
          const fx = sel === 0 ? SCREEN_W - 244 : SCREEN_W - 126;
          draw.strokeRoundRect(fx - 2, FOOT_Y + 26, 112, 52, 12, 2.6, 0xffffea72);
        } else {
          // Pot plaque on left + 收手拿走 / 猜小 / 猜大 on right
          const px = 36, pw = 240;
          draw.roundRectGradV(px, FOOT_Y + 14, pw, 76, 12, 0xff2a2114, 0xff120d06);
          draw.strokeRoundRect(px, FOOT_Y + 14, pw, 76, 12, 1.4, 0xffb98a2c);
          draw.textCenter('獎金', px + pw * 0.5, FOOT_Y + 20, 11, 0xffcdbb8c, 0);
          draw.textCenter(fmtCasino(game, pot), px + pw * 0.5, FOOT_Y + 37, 24, 0xfff1cf73, 0, false);
          draw.textCenter(`第 ${step} / ${maxSteps} 次猜對`, px + pw * 0.5, FOOT_Y + 69, 11, 0xffa9987a, 0);

          const canCont = step < maxSteps;
          const takeW = 216;
          const actW = canCont ? takeW + 10 + 116 + 10 + 116 : takeW;
          const ax0 = Math.round(SCREEN_W - actW - 28);
          drawSqBtn(ax0, FOOT_Y + 28, takeW, 48, `收手 拿走 ${fmtCasino(game, pot)}`, 'gold');
          if (canCont) {
            drawSqBtn(ax0 + takeW + 10, FOOT_Y + 28, 116, 48, '猜小', 'lo');
            drawSqBtn(ax0 + takeW + 136, FOOT_Y + 28, 116, 48, '猜大', 'hi');
            const fx = sel === 0 ? ax0 + takeW + 10 : ax0 + takeW + 136;
            draw.strokeRoundRect(fx - 2, FOOT_Y + 26, 120, 52, 12, 2.6, 0xffffea72);
          } else {
            draw.strokeRoundRect(ax0 - 2, FOOT_Y + 26, takeW + 4, 52, 12, 2.6, 0xffffea72);
          }
        }
      },
    };
  }

  // ------------------------------------------------------------------ C4. 五軸財神元寶拉霸機 (Exact slot-cabinet.png 5x3 Console + Round SPIN!)
  const running = ask.phase === 'running';
  const autos = Array.isArray(ask.autos) && ask.autos.length > 0 ? (ask.autos as number[]) : [...SLOT_AUTO];
  let autoPick = false;
  let autoCount = autos[0] ?? 10;
  const adjustSlotStake = (dir: number) => {
    let idx = slotLevels.findIndex(v => v >= stake);
    if (idx < 0) idx = slotLevels.length - 1;
    stake = slotLevels[clamp(idx + dir, 0, slotLevels.length - 1)];
    casinoSfx.chips();
  };
  const betIdx = () => {
    const i = slotLevels.findIndex(v => v >= stake);
    return i < 0 ? slotLevels.length - 1 : i;
  };

  return {
    blocksBoard: true,
    update() {
      if (!running) {
        if (input.pressed & BTN.L) adjustSlotStake(-1);
        if (input.pressed & BTN.R) adjustSlotStake(1);
      }
      if (input.confirm) {
        audio.ui('yes');
        if (running) resolve('keep');
        else if (autoPick) resolve({ stake, auto: autoCount });
        else if (stake <= cashVal) resolve({ spin: stake });
        else audio.ui('error');
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        if (running) resolve('stop');
        else if (autoPick) autoPick = false;
        else resolve('leave');
        return;
      }
      if (!input.tapped) return;
      if (running) {
        if (input.hitTap(SCREEN_W - 294, FOOT_Y + 28, 130, 48)) { input.consumeTap(); audio.ui('yes'); resolve('keep'); return; }
        if (input.hitTap(SCREEN_W - 152, FOOT_Y + 28, 130, 48)) { input.consumeTap(); audio.ui('no'); resolve('stop'); }
        return;
      }
      // BET - / + circular buttons
      if (input.hitTap(32, FOOT_Y + 28, 46, 46)) { input.consumeTap(); adjustSlotStake(-1); return; }
      if (input.hitTap(260, FOOT_Y + 28, 46, 46)) { input.consumeTap(); adjustSlotStake(1); return; }

      if (autoPick) {
        // Auto spin count chips
        for (let i = 0; i < autos.length; i++) {
          if (input.hitTap(364 + i * 64, FOOT_Y + 34, 58, 36)) {
            input.consumeTap();
            autoCount = autos[i];
            audio.ui('click');
            return;
          }
        }
        if (input.hitTap(SCREEN_W - 268, FOOT_Y + 28, 100, 48)) { input.consumeTap(); autoPick = false; audio.ui('click'); return; }
        if (input.hitTap(SCREEN_W - 156, FOOT_Y + 28, 136, 48)) { input.consumeTap(); audio.ui('yes'); resolve({ stake, auto: autoCount }); }
      } else {
        if (input.hitTap(SCREEN_W - 368, FOOT_Y + 28, 108, 48)) { input.consumeTap(); audio.ui('no'); resolve('leave'); return; }
        if (input.hitTap(SCREEN_W - 248, FOOT_Y + 28, 108, 48)) { input.consumeTap(); autoPick = true; audio.ui('click'); return; }
        if (input.hitTap(SCREEN_W - 122, FOOT_Y + 6, 94, 94)) {
          input.consumeTap();
          if (stake <= cashVal) { audio.ui('yes'); resolve({ spin: stake }); }
          else audio.ui('error');
        }
      }
    },
    render(nowMs) {
      drawSqShell();
      const meter = Number(ask.meter ?? 0);
      const lines = Slot5.linesFor(stake, minStake);
      const runStake = running && (ask.run as { stake?: number } | undefined)?.stake ? Number((ask.run as { stake: number }).stake) : stake;

      // Centered Real 5x3 Luxury Slot Cabinet (exact slot-show.css: marquee 4 jackpots + jewel tiles + 福神 meter!)
      const cabW = 590, cabH = 374;
      const cabX = Math.round((SCREEN_W - cabW) * 0.5);
      const cabY = HEAD_H + Math.round((FOOT_Y - HEAD_H - cabH) * 0.5);
      drawSlot5CabinetChrome(game, cabX, cabY, cabW, cabH, runStake, meter, `${lines}/20 條有效線`, '');

      // 5×3 Live Symbol Grid INSIDE the Cabinet Window (preserves last spun grid across spins!)
      const winX = cabX + Math.round(cabW * 0.158);
      const winY = cabY + Math.round(cabH * 0.234);
      const winW = Math.round(cabW * 0.696);
      const winH = Math.round(cabH * 0.47);
      const colW = winW / 5;
      const rowH = winH / 3;
      for (let c = 0; c < 5; c++) {
        for (let r = 0; r < 3; r++) {
          const sym = lastSlotGrid[c]?.[r] ?? DEFAULT_SLOT_GRID[c][r];
          drawSlot5SymCell(sym, winX + c * colW, winY + r * rowH, colW, rowH, nowMs, {
            coinVal: lastSlotCoins[c]?.[r] ?? null,
          });
        }
      }

      // Footer Console (.sq-foot for slot)
      if (running) {
        const r = (ask.run ?? {}) as { left?: number; won?: number; paid?: number; spins?: number; stake?: number };
        const px = 30, pw = 560;
        draw.roundRectGradV(px, FOOT_Y + 14, pw, 76, 12, 0xff2a2114, 0xff120d06);
        draw.strokeRoundRect(px, FOOT_Y + 14, pw, 76, 12, 1.4, 0xffb98a2c);
        draw.textCenter(`自動轉中・每局 ${fmtCasino(game, Number(r.stake ?? stake))}`, px + pw * 0.5, FOOT_Y + 18, 12, 0xffcdbb8c, 0);
        draw.textCenter((r.left ?? 0) < 0 ? '無限局' : `還剩 ${r.left ?? 0} 局`, px + pw * 0.5, FOOT_Y + 36, 20, 0xfff1cf73, 0);
        draw.textCenter(`已轉 ${r.spins ?? 0} 局・押 ${fmtCasino(game, r.paid ?? 0)}・贏 ${fmtCasino(game, r.won ?? 0)}`, px + pw * 0.5, FOOT_Y + 68, 12, 0xffa9987a, 0);
        drawSqBtn(SCREEN_W - 294, FOOT_Y + 28, 130, 48, '繼續自動', 'gold');
        drawSqBtn(SCREEN_W - 152, FOOT_Y + 28, 130, 48, '停止拉霸', 'stop');
      } else {
        // BET circular - / plaque / circular +
        const drawPm = (cx: number, cy: number, sym: '-' | '+', dis: boolean) => {
          const pic = sym === '-' ? 'maps/remake/casino/lux/ui-minus.png' : 'maps/remake/casino/lux/ui-plus.png';
          if (!bank.drawPicInBox(pic, cx - 23, cy - 23, 46, 46, 'contain', dis ? argb(120, 180, 180, 180) : 0xffffffff)) {
            draw.circle(cx, cy + 3, 22, dis ? 0xff2a2824 : 0xff6b4510);
            draw.circle(cx, cy, 22, dis ? 0xff625e58 : 0xfffff2bf);
            draw.circle(cx, cy, 20, dis ? 0xff46423d : 0xffe4b64c);
            draw.textCenter(sym, cx, cy - 13, 24, dis ? 0xff8a8478 : 0xff2a1804, 0, false);
          }
        };
        drawPm(55, FOOT_Y + 51, '-', betIdx() <= 0);
        const px = 84, pw = 170;
        if (!bank.drawPicInBox('maps/remake/casino/lux/ui-bet-plate.png', px, FOOT_Y + 14, pw, 76, 'stretch')) {
          draw.roundRectGradV(px, FOOT_Y + 14, pw, 76, 12, 0xff2a2114, 0xff120d06);
          draw.strokeRoundRect(px, FOOT_Y + 14, pw, 76, 12, 1.4, 0xffb98a2c);
        }
        draw.textCenter('每局下注 BET', px + pw * 0.5, FOOT_Y + 25, 10, 0xffcdbb8c, 0);
        draw.textFit(fmtCasino(game, stake), px + 22, FOOT_Y + 40, pw - 44, 19, 0xfff1cf73, 0, 'center');
        draw.textCenter(`${lines} 條線${lines < 20 ? '・20倍全開' : '・全開'}`, px + pw * 0.5, FOOT_Y + 62, 10, 0xffa9987a, 0);
        drawPm(283, FOOT_Y + 51, '+', betIdx() >= slotLevels.length - 1);

        if (autoPick) {
          draw.text('自動轉', 318, FOOT_Y + 44, 13, 0xffcdbb8c, 0);
          for (let i = 0; i < autos.length; i++) {
            const n = autos[i];
            const on = n === autoCount;
            const ax = 364 + i * 64;
            draw.roundRect(ax, FOOT_Y + 34, 58, 36, 18, on ? 0xfffff2bf : argb(145, 241, 207, 115));
            draw.roundRectGradV(ax + 1.5, FOOT_Y + 35.5, 55, 33, 16.5, on ? 0xfffff1b0 : argb(200, 18, 16, 12), on ? 0xffc4902c : argb(215, 8, 6, 4));
            draw.textCenter(`${n}局`, ax + 29, FOOT_Y + 44, 13, on ? 0xff2a1804 : 0xffe9dcb8, 0);
          }
          drawSqBtn(SCREEN_W - 268, FOOT_Y + 28, 100, 48, '返回', 'ghost');
          drawSqBtn(SCREEN_W - 156, FOOT_Y + 28, 136, 48, '開始自動轉', 'gold');
        } else {
          drawSqBtn(SCREEN_W - 368, FOOT_Y + 28, 108, 48, '離開', 'ghost');
          drawSqBtn(SCREEN_W - 248, FOOT_Y + 28, 108, 48, '自動', 'ghost');
          // Huge pulsing crimson round SPIN button (.sq-spin) using real ui-spin.png!
          const scx = SCREEN_W - 75, scy = FOOT_Y + 52;
          const canSpin = stake <= cashVal;
          const pulse = canSpin ? 0.55 + 0.45 * Math.sin(nowMs * 0.004) : 0;
          if (canSpin) draw.softGlowCircle(scx, scy, 56, 0xff5a3a, Math.round(115 + 75 * pulse), true);
          if (!bank.drawPicInBox('maps/remake/casino/lux/ui-spin.png', scx - 48, scy - 48, 96, 96, 'contain', canSpin ? 0xffffffff : argb(145, 160, 160, 160))) {
            draw.circle(scx, scy + 4, 46, 0xff4a2a06);
            draw.circle(scx, scy, 46, 0xffb98a2c);
            draw.circle(scx, scy, 42, 0xfffff2bf);
            draw.circle(scx, scy, 39, canSpin ? 0xffd21c26 : 0xff524c48);
          }
          draw.textCenter('SPIN', scx, scy - 17, 22, 0xffffffff, 1, false);
          draw.textCenter('轉一局', scx, scy + 10, 12, 0xfffff0d8, 0);
        }
      }
    },
  };
}

// ===========================================================================
// 2. 106 歌舞伎町 (Real Pachinko / Pachislot via kb-machines.ts, Prize Exchange 1:1, Shop & JQ Fac Pickers)
// ===========================================================================
export function createKbShopModal(game: Game, ask: Extract<Ask, { t: 'choose' }>, resolve: (v: number) => void): ModalView {
  const pl = game.players[ask.p];
  const opts = ask.options;
  const isJq = ask.screen === 'jq-fac';
  let sel = Math.max(0, opts.findIndex(o => !o.disabled));
  for (const o of opts) {
    const p = isJq
      ? `maps/remake/jiqing/plate-${JQ_FAC_PLATE[Number(o.value)] ?? 'park'}.png`
      : `maps/remake/kabukicho/plate-${o.value}.png`;
    bank.pic(p, false);
  }
  const w = 684;
  const h = ask.cancellable ? 330 : 286;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
  const n = Math.max(1, opts.length);
  const gap = 10;
  const cardW = Math.min(124, Math.floor((w - 44 - (n - 1) * gap) / n));
  const cardH = 126;
  const rowX = x + Math.round((w - (n * cardW + (n - 1) * gap)) * 0.5);
  const cardY = y + 70;
  const openAt = host.now();

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (input.dirX !== 0 && opts.length > 0) {
        sel = (sel + input.dirX + opts.length) % opts.length;
        audio.ui('hover');
      }
      if (nowMs - openAt < 320) {
        if (input.tapped) input.consumeTap();
        return;
      }
      if (input.confirm) {
        const o = opts[sel];
        if (o && !o.disabled) {
          audio.ui('yes');
          resolve(o.value);
        } else {
          audio.ui('error');
        }
        return;
      }
      if (input.cancel && ask.cancellable) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      for (let i = 0; i < opts.length; i++) {
        const cx = rowX + i * (cardW + gap);
        if (input.hitTap(cx, cardY, cardW, cardH)) {
          input.consumeTap();
          sel = i;
          if (!opts[i].disabled) {
            audio.ui('yes');
            resolve(opts[i].value);
          } else {
            audio.ui('error');
          }
          return;
        }
      }
      if (ask.cancellable && input.hitTap(x + (w - 136) * 0.5, y + h - 48, 136, 36)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(132, isJq ? 26 : 16, 10, isJq ? 12 : 28));
      draw.msgBox(x, y, w, h, {
        ribbon: T(ask.title || (isJq ? '選擇設施' : '選擇店舖')),
        ribbonChar: pl?.character,
        radius: 22,
        purpleRing: !isJq,
        dashed: true,
      });
      if (ask.text) {
        draw.textCenter(T(ask.text), x + w * 0.5, y + 34, 14, draw.msgSubColor(false), draw.msgStroke(false));
      }

      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        const cx = rowX + i * (cardW + gap);
        const foc = i === sel;
        const dis = !!o.disabled;
        draw.cardTile(cx, cardY, cardW, cardH, { focused: foc, disabled: dis });
        const platePath = isJq
          ? `maps/remake/jiqing/plate-${JQ_FAC_PLATE[Number(o.value)] ?? 'park'}.png`
          : `maps/remake/kabukicho/plate-${o.value}.png`;
        if (!bank.drawPicInBox(platePath, cx + 6, cardY + 6, cardW - 12, 84, 'contain', dis ? argb(120, 200, 200, 200) : 0xffffffff)) {
          draw.textCenter(T(o.label.slice(0, 3)), cx + cardW * 0.5, cardY + 38, 16, 0xff5a2d00, 0);
        }
        draw.textFit(T(o.label), cx + 4, cardY + 96, cardW - 8, 14, dis ? argb(180, 180, 195, 220) : foc ? 0xffa83800 : 0xff5a2d00, 0, 'center');
      }

      const cur = opts[sel];
      const ruleTxt = cur?.detail ? `${cur.label}：${cur.detail}` : '輕點選擇';
      draw.roundRect(x + 22, y + 208, w - 44, 52, 12, isJq ? argb(32, 158, 27, 20) : 0xffe5b95b);
      draw.roundRect(x + 24, y + 210, w - 48, 48, 10, 0xfffff8e2);
      draw.textWrap(T(ruleTxt), x + 36, y + 218, w - 72, 13, isJq ? 0xff7a1010 : 0xff5a2d00, 4, 0, true, 2);

      if (ask.cancellable) {
        draw.candyButton(x + (w - 136) * 0.5, y + h - 48, 136, 36, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

function createKbMachineModal(game: Game, ask: Record<string, unknown>, resolve: (ans: unknown) => void): ModalView {
  const isPachinko = ask.kind === 'pachinko';
  const pl = game.players[Number(ask.p ?? 0)];
  const maxBuys = Math.max(0, Number(ask.maxBuys ?? 5));
  const stored = Math.max(0, Number(ask.stored ?? 0));
  const boost = Boolean(ask.boost);
  const rng = new Rng(Number(ask.seed ?? 1) || 1);

  const syms = ['sym-seven-red', 'sym-seven-blue', 'sym-bell', 'sym-cherry', 'sym-watermelon', 'sym-replay'];
  bank.pic(isPachinko ? 'maps/remake/kabukicho/machines/pachinko.png' : 'maps/remake/kabukicho/machines/slot.png', false);
  bank.pic(isPachinko ? 'maps/remake/kabukicho/machines/sym-ball.png' : 'maps/remake/kabukicho/machines/sym-medal.png', false);
  for (const s of syms) bank.pic(`maps/remake/kabukicho/machines/${s}.png`, false);

  // Shared 1:1 Android 1.4.2 helpers matching kb-machine.css + style.css (.candy / .kbm-head / .kbm-btn)
  const grayDimCol = (c: number, alphaMul = 0.5, grayAmt = 0.85): number => {
    const a = Math.round(((c >>> 24) & 255) * alphaMul);
    const r = (c >>> 16) & 255;
    const g = (c >>> 8) & 255;
    const b = c & 255;
    const lum = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
    const rr = Math.round(r + (lum - r) * grayAmt);
    const gg = Math.round(g + (lum - g) * grayAmt);
    const bb = Math.round(b + (lum - b) * grayAmt);
    return argb(a, rr, gg, bb);
  };

  const drawKbmHead = (
    hx: number,
    hy: number,
    hw: number,
    padRes: number,
    fallbackPic: string,
    titleTxt: string,
    stats: [string, string, boolean][],
    showBoost = false,
  ) => {
    // .kbm-head: height 84px, align-items center, gap 10px
    const signH = 64;
    const signY = hy + 10;
    const titleStr = T(titleTxt);
    const titleTw = texts.measure(titleStr, 28, 1, false);
    const signW = Math.max(152, Math.min(200, Math.round(6 + 70 + 4 + titleTw + 18)));
    // box-shadow: 0 0 0 3px #2a1250, 0 5px 0 3px #2a1250; border: 4px solid #fff;
    draw.roundRect(hx - 3, signY + 2, signW + 6, signH + 6, 25, 0xff2a1250);
    draw.roundRect(hx - 3, signY - 3, signW + 6, signH + 6, 25, 0xff2a1250);
    draw.roundRect(hx, signY, signW, signH, 22, 0xffffffff);
    draw.roundRectGradV(hx + 4, signY + 4, signW - 8, signH - 8, 18, 0xffff5f8f, 0xffb8104f, 0xffe5266b);
    // inset 0 6px 0 rgba(255,255,255,.25) cleanly inset inside the r=18 top curve
    draw.roundRect(hx + 18, signY + 5, signW - 36, 5, 2.5, argb(64, 255, 255, 255));
    if (!bank.drawSpriteInBox('map', padRes, 0, hx + 6, signY + 6, 70, 52)) {
      bank.drawPicInBox(fallbackPic, hx + 12, signY + 10, 48, 44, 'contain');
    }
    draw.text(titleStr, hx + 76, signY + 17, 28, 0xff2a1250, 0, false);
    draw.text(titleStr, hx + 76, signY + 14, 28, 0xffffffff, 0, false);
    if (showBoost) {
      draw.roundRect(hx + signW - 60, signY - 8, 56, 18, 9, 0xffffd23f);
      draw.textCenter(T('設定6'), hx + signW - 32, signY - 7, 11, 0xff6a1a00, 0, false);
    }

    // .kbm-stats: flex 1, gap 6px, height 60px centered vertically (y = hy + 12)
    const statY = hy + 12;
    const statH = 60;
    const gap = 6;
    const sx0 = hx + signW + 10;
    const availW = hx + hw - sx0;
    const s2W = 92;
    const s3W = 104;
    const s1W = Math.min(170, Math.max(120, availW - s2W - s3W - gap * 2));
    const rem = availW - s1W - gap * 2;
    const w2 = Math.floor(rem * 0.47);
    const w3 = rem - w2;
    const widths = [s1W, w2, w3];
    let cx = sx0;
    for (let i = 0; i < stats.length; i++) {
      const [lbl, val, isMain] = stats[i];
      const sw = widths[i] ?? 100;
      draw.roundRect(cx, statY + 4, sw, statH, 16, argb(90, 0, 0, 0));
      if (isMain) {
        draw.roundRect(cx, statY, sw, statH, 16, 0xffffffff);
        draw.roundRectGradV(cx + 3, statY + 3, sw - 6, statH - 6, 13, 0xfffff6b8, 0xffffcf3a);
        draw.textCenter(T(lbl), cx + sw * 0.5, statY + 6, 13, 0xff8a4b00, 0, false);
        draw.textFit(val, cx + 6, statY + 23, sw - 12, 26, 0xff2a1250, 0, 'center', false);
      } else {
        draw.roundRect(cx, statY, sw, statH, 16, 0xffffd23f);
        draw.roundRect(cx + 3, statY + 3, sw - 6, statH - 6, 13, argb(200, 20, 6, 50));
        draw.textCenter(T(lbl), cx + sw * 0.5, statY + 7, 13, 0xffffe9a6, 0, false);
        draw.textFit(val, cx + 6, statY + 26, sw - 12, 21, 0xffffffff, 0, 'center', false);
      }
      cx += sw + gap;
    }
  };

  const drawKbmCandyBtn = (
    bx: number,
    by: number,
    bw: number,
    bh: number,
    main: string,
    sub: string,
    topC: number,
    botC: number,
    lipC: number,
    fgC: number,
    shadowC: number,
    opts: { mainPx?: number; pressed?: boolean; glowCol?: number; disabled?: boolean } = {},
  ) => {
    const disabled = !!opts.disabled;
    const touchDownOn =
      !disabled &&
      input.touchDown &&
      input.touchX >= bx &&
      input.touchX <= bx + bw &&
      input.touchY >= by &&
      input.touchY <= by + bh;
    const pressed = !disabled && (!!opts.pressed || touchDownOn);
    const dy = pressed ? 4 : 0;
    const r = 20;

    if (pressed && opts.glowCol) {
      draw.roundRect(bx - 4, by + dy - 4, bw + 8, bh + 8, r + 4, opts.glowCol);
    }

    const dTop = disabled ? grayDimCol(topC) : topC;
    const dBot = disabled ? grayDimCol(botC) : botC;
    const dLip = disabled ? grayDimCol(lipC) : lipC;
    const dRim = disabled ? argb(128, 255, 255, 255) : 0xffffffff;
    const dFg = disabled ? grayDimCol(fgC, 0.58, 0.85) : fgC;
    const dSh = disabled ? 0 : shadowC;

    // Drop shadow + exact 5px 3D candy lip (collapses to 1px when pressed!)
    if (!pressed) {
      draw.roundRect(bx, by + 8, bw, bh, r, argb(disabled ? 34 : 74, 0, 0, 0));
      draw.roundRect(bx, by + 5, bw, bh, r, dLip);
    } else {
      draw.roundRect(bx, by + dy + 1, bw, bh, r, dLip);
    }

    // Crisp 3px solid #fff candy border + smooth vertical gradient fill (NO corner seam, NO artificial top bar!)
    if (disabled) {
      // Avoid double-blending translucent fill over translucent white box: draw fill + perimeter stroke matching CSS opacity: 0.5!
      draw.roundRectGradV(bx + 2, by + dy + 2, bw - 4, bh - 4, r - 2, dTop, dBot);
      draw.strokeRoundRect(bx + 1.5, by + dy + 1.5, bw - 3, bh - 3, r - 1.5, 3, dRim);
    } else {
      draw.roundRect(bx, by + dy, bw, bh, r, dRim);
      draw.roundRectGradV(bx + 3, by + dy + 3, bw - 6, bh - 6, r - 3, dTop, dBot);
    }

    const mainStr = T(main);
    const mainPx = opts.mainPx ?? 25;
    const mainH = texts.lineHeight(mainPx, 0);
    if (sub) {
      const subStr = T(sub);
      const subPx = 14;
      const subH = texts.lineHeight(subPx, 0);
      const gap = 4;
      const totalH = mainH + gap + subH;
      const ty = Math.round(by + dy + (bh - totalH) * 0.5);
      if (dSh) draw.textFit(mainStr, bx + 6, ty + 2, bw - 12, mainPx, dSh, 0, 'center', false);
      draw.textFit(mainStr, bx + 6, ty, bw - 12, mainPx, dFg, 0, 'center', false);
      const subCol = disabled ? dFg : argb(230, (fgC >>> 16) & 255, (fgC >>> 8) & 255, fgC & 255);
      draw.textFit(subStr, bx + 6, ty + mainH + gap, bw - 12, subPx, subCol, 0, 'center', false);
    } else {
      const ty = Math.round(by + dy + (bh - mainH) * 0.5);
      if (dSh) draw.textFit(mainStr, bx + 6, ty + 2, bw - 12, mainPx, dSh, 0, 'center', false);
      draw.textFit(mainStr, bx + 6, ty, bw - 12, mainPx, dFg, 0, 'center', false);
    }
  };

  if (isPachinko) {
    // 1:1 Android 1.4.2 柏青哥 (kb-machine.css + kb-pachinko.ts): full 960x544 neon-night stage!
    bank.warmSprite('map', 9019, false);
    audio.ui('click');
    const seedNum = Number(ask.seed ?? 1) || 1;
    const m = new Pachinko(rng, maxBuys, boost ? 1 / 40 : PACHI.hit);
    m.buy();
    m.balls += stored;
    const off = ((seedNum >>> 4) % 4) + 1;
    const hintStrength = clamp(m.sweet + ((seedNum >>> 2) & 1 ? off : -off), 0, 100);

    type PachiSpin = { hit: false; reach: boolean } | { hit: true; chain: ('kakuhen' | 'jitan' | 'end')[] };
    interface PachiBall {
      t0: number;
      dur: number;
      pocket: boolean;
      pts: [number, number][];
      litDone: boolean;
    }

    let strength = 50;
    let firing = false;
    let autoFire = false;
    let paused = false;
    let ending = false;
    let finished = false;
    let endAt = 0;
    let fireAcc = 0;
    let touchFiredPress = false;
    let hiddenBalls = 0;
    let digits = [7, 3, 5];
    let rolling = [false, false, false];
    let modeLamp: 'normal' | 'kakuhen' | 'jitan' = 'normal';
    let msg = boost ? '新機上市！調好力度，按住「發射」' : '調好力度，按住「發射」';
    let lcdSay = '';
    let pocketLitUntil = 0;
    let winFlashUntil = 0;
    let bannerMain = '';
    let bannerSub = '';
    let bannerKind: 'win' | 'end' = 'win';
    let bannerStartAt = 0;
    let bannerUntil = 0;
    let sliderDragging = false;
    const queue: PachiSpin[] = [];
    const ballsAnim: PachiBall[] = [];

    // Spin & fanfare state machine (frame-driven for deterministic 60 FPS!)
    type ReelPhase = 'idle' | 's0' | 's2' | 'reach' | 's1' | 'post' | 'chain_roll' | 'chain_count' | 'chain_wait';
    let rPhase: ReelPhase = 'idle';
    let rAt = 0;
    let rDur = 0;
    let rSpin: PachiSpin | null = null;
    let rFin = [7, 3, 5];
    let chainIdx = 0;
    let countStartHidden = 0;
    let lastRollTick = 0;

    const shownBalls = () => Math.max(0, m.balls - hiddenBalls);
    const r9 = () => 1 + Math.floor(Math.random() * 9);
    const tripleFor = (next: 'kakuhen' | 'jitan' | 'end') => {
      const set = next === 'kakuhen' ? [1, 3, 5, 7, 9] : [2, 4, 6, 8];
      return set[Math.floor(Math.random() * set.length)];
    };

    const launchBall = (nowMs: number, pocket: boolean) => {
      const pts: [number, number][] = [[0.11, 0.74], [0.075, 0.5], [0.09, 0.22], [0.2, 0.07]];
      let bx = 0.22 + (strength / 100) * 0.56;
      let by = 0.08;
      pts.push([bx, by]);
      const endY = pocket ? 0.55 : 0.75;
      while (by < endY - 0.07) {
        by += 0.06;
        bx = clamp(bx + (Math.random() - 0.5) * 0.1, 0.12, 0.88);
        if (by > 0.25 && by < 0.52 && bx > 0.27 && bx < 0.73) {
          bx = bx < 0.5 ? 0.24 + Math.random() * 0.03 : 0.73 + Math.random() * 0.03;
        }
        pts.push([bx, by]);
      }
      pts.push(pocket ? [0.5, 0.55] : [bx + (Math.random() - 0.5) * 0.08, 0.76]);
      ballsAnim.push({ t0: nowMs, dur: 1450 + Math.random() * 300, pocket, pts, litDone: false });
      if (ballsAnim.length > 24) ballsAnim.shift();
    };

    const beginNextSpin = (nowMs: number) => {
      if (queue.length === 0) {
        rPhase = 'idle';
        rSpin = null;
        if (ending && !finished && endAt === 0) {
          hiddenBalls = 0;
          bannerMain = '收手';
          bannerSub = `剩 ${fmtInt(m.balls)} 顆`;
          bannerKind = 'end';
          bannerStartAt = nowMs;
          bannerUntil = nowMs + 1000;
          endAt = nowMs + 1050;
        }
        return;
      }
      rSpin = queue[0];
      const fast = ending || queue.length > 2;
      const reach = rSpin.hit || rSpin.reach;
      if (rSpin.hit) {
        const d = tripleFor(rSpin.chain[0]);
        rFin = [d, d, d];
      } else if (reach) {
        const a = r9();
        let c = r9();
        while (c === a) c = r9();
        rFin = [a, c, a];
      } else {
        const a = r9();
        let b = r9();
        while (b === a) b = r9();
        rFin = [a, r9(), b];
      }
      rolling = [true, true, true];
      lcdSay = '';
      rPhase = 's0';
      rAt = nowMs;
      rDur = fast ? 130 : 450;
    };

    const beginStop = (nowMs: number) => {
      if (ending) return;
      ending = true;
      firing = false;
      autoFire = false;
      if (rPhase === 'idle' && queue.length === 0 && endAt === 0) {
        hiddenBalls = 0;
        bannerMain = '收手';
        bannerSub = `剩 ${fmtInt(m.balls)} 顆`;
        bannerKind = 'end';
        bannerUntil = nowMs + 1000;
        endAt = nowMs + 1050;
      }
    };

    const buyBalls = () => {
      if (ending || !m.buy()) {
        audio.ui('error');
        return;
      }
      audio.sfx(Sfx.points);
      msg = `買了 ${BALLS_PER_BUY} 顆鋼珠`;
    };

    const tickFire = (nowMs: number) => {
      if (ending || paused || !(firing || autoFire)) return;
      if (m.done) {
        beginStop(nowMs);
        return;
      }
      if (m.balls === 0) {
        autoFire = false;
        firing = false;
        msg = '鋼珠用完了：買珠，或收手';
        audio.ui('error');
        return;
      }
      const r = m.fire(strength);
      if (r.kind === 'none') return;
      launchBall(nowMs, r.kind !== 'out');
      if (r.kind === 'start') {
        queue.push({ hit: false, reach: r.reach });
      } else if (r.kind === 'hit') {
        hiddenBalls += r.chain.length * PACHI.payout;
        queue.push({ hit: true, chain: r.chain });
        paused = true;
      }
      if (r.kind !== 'out' && rPhase === 'idle') {
        beginNextSpin(nowMs);
      }
      if (m.done) {
        msg = m.fired >= PACHI.cap ? `已發射 ${PACHI.cap} 顆，本局結束` : '鋼珠和點券都用完了';
        beginStop(nowMs);
      }
    };

    // Exact kb-machine.css landscape 960x540 proportions cleanly framed inside 960x544 neon border!
    const machX = 20, machY = 10, machW = 350, machH = 524;
    const headX = 390, headY = 14, headW = 552;
    const panelX = 390, panelY = 106, panelW = 552;
    const infoY = panelY, infoH = 150;
    const powY = infoY + infoH + 8, powH = 78;
    const btnsY = powY + powH + 8, btnsH = 166;
    const trackX = panelX + 114, trackW = panelW - 134, trackY = powY + 31;
    const btnGap = 12;
    // All 4 bottom buttons 100% equal width & flush with panel edges: 129*4 + 12*3 = 552px!
    const bFireW = 129;
    const bOtherW = 129;
    const bFireX = panelX;
    const bAutoX = bFireX + bFireW + btnGap;
    const bBuyX = bAutoX + bOtherW + btnGap;
    const bStopX = bBuyX + bOtherW + btnGap;

    return {
      blocksBoard: true,
      update(dtMs, nowMs) {
        if (finished) return;
        if (endAt > 0 && nowMs >= endAt) {
          finished = true;
          resolve({ buys: m.bought, left: m.balls, a: m.firstHits, b: m.hits, played: m.fired });
          return;
        }

        // Gamepad strength adjust (analog or D-pad)
        const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
        if (ax !== 0) strength = Math.round(clamp(strength + ax * dtMs * 0.055, 0, 100));

        // Direct touch drag on rainbow power slider (with release click SFX!)
        const onSlider = input.touchDown && input.touchX >= trackX - 18 && input.touchX <= trackX + trackW + 18 && input.touchY >= powY && input.touchY <= powY + powH;
        if (onSlider) {
          sliderDragging = true;
          strength = Math.round(clamp(((input.touchX - trackX) / Math.max(1, trackW)) * 100, 0, 100));
        } else if (sliderDragging && !input.touchDown) {
          sliderDragging = false;
          audio.ui('click');
        }

        // Hold-to-fire via touch on 發射 button OR Cross button
        const touchHoldingFire =
          !ending &&
          input.touchDown &&
          input.touchX >= bFireX &&
          input.touchX <= bFireX + bFireW &&
          input.touchY >= btnsY &&
          input.touchY <= btnsY + btnsH;
        const padHoldingFire = !ending && Boolean(input.held & BTN.CROSS);
        firing = touchHoldingFire || padHoldingFire;
        if (!touchHoldingFire && !input.touchReleased) touchFiredPress = false;

        if (input.pressed & BTN.SQUARE) {
          if (!ending) { autoFire = !autoFire; audio.ui('click'); }
        }
        if (input.pressed & BTN.TRIANGLE) buyBalls();
        if (input.cancel) {
          audio.ui('no');
          beginStop(nowMs);
        }

        if (input.tapped) {
          if (!ending && input.hitTap(bFireX, btnsY, bFireW, btnsH)) {
            input.consumeTap();
            // Avoid double-fire when holding already fired a ball during this press
            if (!touchFiredPress) {
              const prevF = firing;
              firing = true;
              tickFire(nowMs);
              firing = prevF;
            }
            touchFiredPress = false;
          } else if (!ending && input.hitTap(bAutoX, btnsY, bOtherW, btnsH)) {
            input.consumeTap();
            autoFire = !autoFire;
            audio.ui('click');
          } else if (!ending && input.hitTap(bBuyX, btnsY, bOtherW, btnsH)) {
            input.consumeTap();
            buyBalls();
          } else if (input.hitTap(bStopX, btnsY, bOtherW, btnsH)) {
            input.consumeTap();
            audio.ui('no');
            beginStop(nowMs);
          }
        }

        // Fire loop (FIRE_MS = 150ms -> 6.7 balls/sec)
        if (firing || autoFire) {
          fireAcc += dtMs;
          if (fireAcc >= 150) {
            fireAcc = 0;
            if (touchHoldingFire) touchFiredPress = true;
            tickFire(nowMs);
          }
        } else {
          fireAcc = 140;
        }

        // Check flying balls finishing into start pocket
        for (const b of ballsAnim) {
          if (!b.litDone && nowMs - b.t0 >= b.dur) {
            b.litDone = true;
            if (b.pocket) pocketLitUntil = nowMs + 500;
          }
        }
        while (ballsAnim.length > 0 && nowMs - ballsAnim[0].t0 > ballsAnim[0].dur + 60) ballsAnim.shift();

        // Update rolling LCD digits
        if ((rolling[0] || rolling[1] || rolling[2]) && nowMs - lastRollTick >= 65) {
          lastRollTick = nowMs;
          digits = digits.map((d, i) => (rolling[i] ? r9() : d));
        }

        // Spin & 大當たり chain choreography
        if (rPhase !== 'idle' && rSpin) {
          const el = nowMs - rAt;
          const fast = ending || queue.length > 2;
          const k = ending ? 0.4 : 1;
          if (rPhase === 's0' && el >= rDur) {
            rolling[0] = false;
            digits[0] = rFin[0];
            audio.ui('click');
            rPhase = 's2';
            rAt = nowMs;
            rDur = fast ? 95 : 315;
          } else if (rPhase === 's2' && el >= rDur) {
            rolling[2] = false;
            digits[2] = rFin[2];
            audio.ui('click');
            const reach = rSpin.hit || rSpin.reach;
            if (reach) {
              lcdSay = 'リーチ！';
              rPhase = 'reach';
              rAt = nowMs;
              rDur = fast ? 350 : 1400;
            } else {
              rPhase = 's1';
              rAt = nowMs;
              rDur = fast ? 65 : 225;
            }
          } else if ((rPhase === 'reach' || rPhase === 's1') && el >= rDur) {
            rolling[1] = false;
            digits[1] = rFin[1];
            audio.ui('click');
            lcdSay = '';
            rPhase = 'post';
            rAt = nowMs;
            rDur = fast ? 80 : 220;
          } else if (rPhase === 'post' && el >= rDur) {
            queue.shift();
            if (rSpin.hit) {
              chainIdx = 0;
              audio.sfx(Sfx.fireworks);
              winFlashUntil = nowMs + Math.round(1350 * k);
              bannerMain = '大當たり！';
              bannerSub = '';
              bannerKind = 'win';
              bannerStartAt = nowMs;
              bannerUntil = nowMs + 950 * k;
              countStartHidden = hiddenBalls;
              rPhase = 'chain_count';
              rAt = nowMs;
              rDur = Math.max(200, Math.round(900 * k));
            } else {
              beginNextSpin(nowMs);
            }
          } else if (rPhase === 'chain_roll' && el >= rDur && rSpin.hit) {
            const d = tripleFor(rSpin.chain[chainIdx]);
            rolling = [false, false, false];
            digits = [d, d, d];
            audio.sfx(Sfx.fireworks);
            winFlashUntil = nowMs + Math.round(1350 * k);
            bannerMain = '大當たり！';
            bannerSub = `${chainIdx + 1} 連`;
            bannerKind = 'win';
            bannerStartAt = nowMs;
            bannerUntil = nowMs + 950 * k;
            countStartHidden = hiddenBalls;
            rPhase = 'chain_count';
            rAt = nowMs;
            rDur = Math.max(200, Math.round(900 * k));
          } else if (rPhase === 'chain_count' && rSpin.hit) {
            const u = clamp(el / Math.max(1, rDur), 0, 1);
            hiddenBalls = Math.max(0, countStartHidden - Math.round(PACHI.payout * u));
            if (u >= 1) {
              hiddenBalls = Math.max(0, countStartHidden - PACHI.payout);
              const next = rSpin.chain[chainIdx];
              modeLamp = next === 'end' ? 'normal' : next;
              msg = next === 'kakuhen' ? '確變！下次必定大當たり' : next === 'jitan' ? `時短 ${PACHI.jitan} 回…又中了！` : '大當たり結束';
              rPhase = 'chain_wait';
              rAt = nowMs;
              rDur = Math.max(150, Math.round(450 * k));
            }
          } else if (rPhase === 'chain_wait' && el >= rDur && rSpin.hit) {
            chainIdx++;
            if (chainIdx < rSpin.chain.length) {
              rolling = [true, true, true];
              rPhase = 'chain_roll';
              rAt = nowMs;
              rDur = Math.max(160, Math.round(420 * k));
            } else {
              modeLamp = 'normal';
              msg = `大當たり ${rSpin.chain.length} 次，+${fmtInt(rSpin.chain.length * PACHI.payout)} 顆`;
              paused = false;
              beginNextSpin(nowMs);
            }
          }
        }
      },
      render(nowMs) {
        // Exact kb-machine.css neon night purple background with top violet spotlight + polka dot matrix!
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff5a20b5, 0xff1a0740);
        draw.softGlowCircle(SCREEN_W * 0.5, 40, 420, 0x8836f0, 110, false);
        const pDotCol = argb(20, 255, 255, 255);
        for (let py = 14; py < SCREEN_H; py += 26) {
          for (let px = 14; px < SCREEN_W; px += 26) draw.rect(px, py, 3, 3, pDotCol);
        }
        draw.strokeRoundRect(2, 2, SCREEN_W - 4, SCREEN_H - 4, 18, 4, 0xffff4fa3);
        draw.strokeRoundRect(6, 6, SCREEN_W - 12, SCREEN_H - 12, 14, 2, 0xffffffff);

        const winFlash = nowMs < winFlashUntil && Math.floor(nowMs / 150) % 2 === 0;

        // 1. Left: Real Portrait Pachinko Cabinet (16, 2, 360x540) with ALL overlays inside cabinet!
        bank.drawPicInBox('maps/remake/kabukicho/machines/pachinko.png', machX, machY, machW, machH, 'stretch', winFlash ? 0xfffff0d8 : 0xffffffff);

        // Start pocket golden glow pulse (.kbp-pocket.lit at 50%, 55%)
        if (nowMs < pocketLitUntil) {
          const u = clamp((pocketLitUntil - nowMs) / 500, 0, 1);
          draw.softGlowCircle(machX + machW * 0.5, machY + machH * 0.55, 22 + (1 - u) * 14, 0xffe850, Math.round(230 * u), true);
        }

        // Attacker golden flash during 大當たり (.kbp-attacker at 34.3%, 66.9%, 31%, 3.1%)
        if (winFlash) {
          draw.roundRect(machX + machW * 0.343, machY + machH * 0.669, machW * 0.31, machH * 0.031, 4, argb(235, 255, 245, 160));
        }

        // In-Cabinet LCD Window (.kbp-lcd: left 30.6%, top 27.2%, width 39.2%, height 22.6%)
        const lx = Math.round(machX + machW * 0.306);
        const ly = Math.round(machY + machH * 0.272);
        const lw = Math.round(machW * 0.392);
        const lh = Math.round(machH * 0.226);
        draw.roundRectGradV(lx, ly, lw, lh, 8, 0xff2a1060, 0xff0b0420);

        // Mode lamp inside LCD top-left (.kbp-mode)
        if (modeLamp !== 'normal') {
          const blink = modeLamp === 'kakuhen' ? Math.floor(nowMs / 250) % 2 === 0 : true;
          draw.roundRect(lx + 4, ly + 4, 48, 16, 4, modeLamp === 'kakuhen' ? argb(blink ? 255 : 140, 255, 42, 90) : 0xff1a8cff);
          draw.textCenter(modeLamp === 'kakuhen' ? '確變中' : '時短中', lx + 28, ly + 5, 11, 0xffffffff, 0);
        }

        // 3 Glossy Colored Reels inside LCD (pink / blue / green, exact kb-machine.css:79-83!)
        const dw = Math.round(lw * 0.27);
        const dh = Math.round(lw * 0.40);
        const dGap = Math.round(lw * 0.04);
        const dRowW = dw * 3 + dGap * 2;
        const dx0 = Math.round(lx + (lw - dRowW) * 0.5);
        const dy0 = Math.round(ly + (lh - dh) * 0.44);
        const reelGrad: [number, number][] = [
          [0xffff7ac0, 0xffc0146a],
          [0xff7ad8ff, 0xff1460c0],
          [0xff9af5a4, 0xff1e9a3c],
        ];
        for (let i = 0; i < 3; i++) {
          const rx = dx0 + i * (dw + dGap);
          const ry = dy0 + (rolling[i] ? -2 : 0);
          draw.roundRect(rx, ry, dw, dh, 6, 0xffffffff);
          draw.roundRectGradV(rx + 2, ry + 2, dw - 4, dh - 4, 4, reelGrad[i][0], reelGrad[i][1]);
          draw.textCenter(String(digits[i]), rx + dw * 0.5, ry + Math.round((dh - 28) * 0.5), 26, 0xffffffff, 1, false);
        }

        // 4 Held-Spin Golden Dots (.kbp-held)
        const heldN = Math.min(4, queue.length);
        const hy = dy0 + dh + 8;
        for (let i = 0; i < 4; i++) {
          const hx = lx + lw * 0.5 + (i - 1.5) * 14;
          draw.circle(hx, hy, 4, i < heldN ? 0xffffe14a : 0xff3a2a60);
        }

        // Pulsing 「リーチ！」 inside LCD bottom (.kbp-say.reach)
        if (lcdSay) {
          const pulse = 1 + 0.08 * Math.sin(nowMs * 0.015);
          draw.textCenter(lcdSay, lx + lw * 0.5, ly + lh - 22, Math.round(14 * pulse), 0xffffe14a, 1);
        }

        // Animated Silver Balls along Nail Field (.kbp-board)
        for (const b of ballsAnim) {
          const u = clamp((nowMs - b.t0) / b.dur, 0, 1);
          if (u >= 1) continue;
          const easeU = u * u * 0.45 + u * 0.55;
          const segF = easeU * (b.pts.length - 1);
          const idx = Math.min(b.pts.length - 2, Math.floor(segF));
          const frac = segF - idx;
          const px = b.pts[idx][0] + (b.pts[idx + 1][0] - b.pts[idx][0]) * frac;
          const py = b.pts[idx][1] + (b.pts[idx + 1][1] - b.pts[idx][1]) * frac;
          const bSz = 13;
          if (!bank.drawPicInBox('maps/remake/kabukicho/machines/sym-ball.png', machX + px * machW - bSz * 0.5, machY + py * machH - bSz * 0.5, bSz, bSz, 'contain')) {
            draw.circle(machX + px * machW, machY + py * machH, 5, 0xffe4eef8);
          }
        }

        // Rotary Chrome Knob Indicator (.kbp-knob at 82.6%, 87.4%)
        const kx = machX + machW * 0.826;
        const ky = machY + machH * 0.874;
        const kAng = ((-135 + strength * 2.7 - 90) * Math.PI) / 180;
        draw.smoothLine(kx + Math.cos(kAng) * 8, ky + Math.sin(kAng) * 8, kx + Math.cos(kAng) * 23, ky + Math.sin(kAng) * 23, 4.5, 0xffffe14a);

        // Lower Tray Ball Counter (.kbp-tray at 9%, 84%, 54%)
        const trayCx = machX + machW * 0.36;
        const trayCy = machY + machH * 0.868;
        bank.drawPicInBox('maps/remake/kabukicho/machines/sym-ball.png', trayCx - 46, trayCy - 11, 22, 22, 'contain');
        draw.text(fmtInt(shownBalls()), trayCx - 18, trayCy - 12, 22, 0xffffffff, 1, false);

        // Pop-up Fanfare / End Banner over Machine (.kbm-banner.kbp-bn with pop-in & fade-out!)
        if (nowMs < bannerUntil + 200 && bannerMain) {
          const age = Math.max(0, nowMs - bannerStartAt);
          const fadeOut = nowMs > bannerUntil ? clamp(1 - (nowMs - bannerUntil) / 200, 0, 1) : 1;
          const popSc = age < 160 ? 0.55 + 0.45 * popEase(age, 160) : 1;
          const a = Math.round(255 * fadeOut);
          const bw = Math.round(248 * popSc), bh = Math.round((bannerSub ? 82 : 62) * popSc);
          const bx = Math.round(machX + (machW - bw) * 0.5);
          const by = Math.round(machY + machH * 0.61 - bh * 0.5 - (1 - fadeOut) * 14);
          draw.roundRect(bx - 4, by - 4, bw + 8, bh + 8, 22, argb(Math.round(a * 0.85), 42, 18, 80));
          draw.roundRect(bx, by, bw, bh, 18, argb(a, 255, 255, 255));
          draw.roundRectGradV(
            bx + 3,
            by + 3,
            bw - 6,
            bh - 6,
            15,
            bannerKind === 'end' ? argb(a, 223, 232, 255) : argb(a, 255, 227, 106),
            bannerKind === 'end' ? argb(a, 154, 182, 255) : argb(a, 255, 159, 28),
          );
          draw.textCenter(bannerMain, bx + bw * 0.5, by + 10, 28, bannerKind === 'end' ? argb(a, 26, 42, 106) : argb(a, 106, 26, 0), 0);
          if (bannerSub) {
            draw.textCenter(bannerSub, bx + bw * 0.5, by + 48, 18, bannerKind === 'end' ? argb(a, 26, 42, 106) : argb(a, 106, 26, 0), 0);
          }
        }

        // 2. Right Top Header (.kbm-head: Pink glossy 柏青哥 sign + 3 stat cards!)
        drawKbmHead(
          headX,
          headY,
          headW,
          9019,
          'maps/remake/kabukicho/machines/sym-ball.png',
          '柏青哥',
          [
            ['鋼珠', fmtInt(shownBalls()), true],
            ['點券', `-${m.bought * BUY_POINTS}`, false],
            ['發射', `${m.fired}/${PACHI.cap}`, false],
          ],
          boost,
        );

        // 3. Right Panel Info Box (.kbm-info: inline/centered message + yellow 「今日推薦力度 約 XX」 pill!)
        draw.roundRect(panelX, infoY, panelW, infoH, 14, argb(184, 20, 6, 50));
        draw.strokeRoundRect(panelX, infoY, panelW, infoH, 14, 2, argb(90, 255, 255, 255));
        const pMsgStr = T(msg);
        const hintTxt = T(`今日推薦力度 約 ${hintStrength}`);
        const msgW = texts.measure(pMsgStr, 21, 0, false);
        const pillW = Math.max(156, texts.measure(hintTxt, 15, 0, false) + 22);
        const pillH = 26;
        if (msgW + 10 + pillW <= panelW - 28) {
          const rowW = msgW + 10 + pillW;
          const rx0 = Math.round(panelX + (panelW - rowW) * 0.5);
          const cy = Math.round(infoY + infoH * 0.5);
          draw.text(pMsgStr, rx0, cy - 12, 21, 0xffffffff, 0, false);
          draw.roundRect(rx0 + msgW + 10, cy - Math.round(pillH * 0.5), pillW, pillH, 10, 0xffffe14a);
          draw.textCenter(hintTxt, rx0 + msgW + 10 + pillW * 0.5, cy - 8, 15, 0xff6a3a00, 0, false);
        } else {
          draw.textWrap(pMsgStr, panelX + 20, infoY + Math.round(infoH * 0.24), panelW - 40, 20, 0xffffffff, 5, 0, true, 2);
          draw.roundRect(panelX + (panelW - pillW) * 0.5, infoY + infoH - 42, pillW, pillH, 10, 0xffffe14a);
          draw.textCenter(hintTxt, panelX + panelW * 0.5, infoY + infoH - 37, 15, 0xff6a3a00, 0, false);
        }

        // 4. Rainbow Power Slider (.kbp-power)
        draw.roundRect(panelX, powY, panelW, powH, 18, argb(184, 20, 6, 50));
        draw.strokeRoundRect(panelX, powY, panelW, powH, 18, 2, argb(90, 255, 255, 255));
        draw.text('力度', panelX + 16, powY + 26, 19, 0xffffffff, 0);
        draw.text(String(strength), panelX + 64, powY + 21, 26, 0xffffe14a, 0, false);
        // Cyan -> Yellow -> Pink track with white rim
        draw.roundRect(trackX - 2, trackY - 2, trackW + 4, 20, 10, 0xffffffff);
        const halfTW = Math.round(trackW * 0.5);
        draw.gradRectH(trackX, trackY, halfTW, 16, 0xff5ad0ff, 0xffffe14a);
        draw.gradRectH(trackX + halfTW, trackY, trackW - halfTW, 16, 0xffffe14a, 0xffff4a6a);
        const thumbX = trackX + Math.round((strength / 100) * trackW);
        draw.circle(thumbX, trackY + 10, 23, argb(105, 0, 0, 0));
        draw.circle(thumbX, trackY + 8, 23, 0xffffffff);
        draw.circle(thumbX, trackY + 8, 19, 0xffb8c2d4);
        draw.circle(thumbX - 5, trackY + 3, 7, 0xffffffff);

        // 5. Four Tall Glossy Candy Buttons (.kbm-btns: 發射, 自動, 買珠, 收手 — exact kb-machine.css!)
        drawKbmCandyBtn(bFireX, btnsY, bFireW, btnsH, '發射', '按住', 0xffff8a8a, 0xffe0283c, 0xff8a1020, 0xffffffff, 0xff8a1020, {
          mainPx: 28,
          pressed: firing || autoFire,
          glowCol: argb(140, 255, 120, 120),
          disabled: ending,
        });
        drawKbmCandyBtn(
          bAutoX,
          btnsY,
          bOtherW,
          btnsH,
          '自動',
          autoFire ? 'ON' : 'OFF',
          autoFire ? 0xff9af5a4 : 0xfffff8cf,
          autoFire ? 0xff2dbb48 : 0xffffd23f,
          autoFire ? 0xff157a2a : 0xffc98a00,
          autoFire ? 0xffffffff : 0xff5a2d00,
          autoFire ? 0xff157a2a : 0,
          { mainPx: 25, disabled: ending },
        );
        const buyDis = m.bought >= maxBuys || ending;
        drawKbmCandyBtn(
          bBuyX,
          btnsY,
          bOtherW,
          btnsH,
          `買珠 +${BALLS_PER_BUY}`,
          buyDis ? '已達上限' : `${BUY_POINTS} 點券・剩 ${maxBuys - m.bought} 次`,
          0xfffff8cf,
          0xffffd23f,
          0xffc98a00,
          0xff5a2d00,
          0,
          { mainPx: 21, disabled: buyDis },
        );
        drawKbmCandyBtn(bStopX, btnsY, bOtherW, btnsH, '收手', '', 0xff8fb6ff, 0xff3b63d8, 0xff1a2f80, 0xffffffff, 0xff1a2f80, {
          mainPx: 25,
        });
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 1:1 Android 1.4.2 Kabukicho Pachislot (kb-machine.ts + kb-machine.css + kb-pachislot.ts)
  // Full 960x540 landscape neon-purple stage, real 21-symbol strips inside slot.png's 3 windows,
  // 4-symbol slide (4コマ滑り), 目押し ±4 + 持ち越し + ▶ assist arrows, GOGO! strobe,
  // チャンス!/高確率, BIG/REG count-up celebration, + optional Vita 自動打 convenience toggle!
  // ---------------------------------------------------------------------------
  type PSym = 'r7' | 'b7' | 'bell' | 'cherry' | 'melon' | 'replay';
  const SYM_ART: Record<PSym, string> = {
    r7: 'sym-seven-red',
    b7: 'sym-seven-blue',
    bell: 'sym-bell',
    cherry: 'sym-cherry',
    melon: 'sym-watermelon',
    replay: 'sym-replay',
  };
  const BASE: PSym[] = [
    'r7', 'replay', 'bell', 'cherry', 'melon', 'replay', 'bell',
    'b7', 'replay', 'bell', 'melon', 'cherry', 'replay', 'bell',
    'r7', 'melon', 'replay', 'bell', 'b7', 'replay', 'bell',
  ];
  const STRIP_N = BASE.length; // 21
  const STRIPS: PSym[][] = [0, 7, 14].map(off => BASE.map((_, i) => BASE[(i + off) % STRIP_N]));
  const ROLE_SYM: Partial<Record<Role, PSym>> = {
    replay: 'replay', bell: 'bell', suika: 'melon', cherry: 'cherry', BIG: 'r7', REG: 'b7',
  };
  const ROLE_NAME: Partial<Record<Role, string>> = {
    replay: 'Replay', bell: '鈴鐺', cherry: '櫻桃', suika: '西瓜',
  };
  const SLIDE = 4;
  const modN = (i: number) => ((i % STRIP_N) + STRIP_N) % STRIP_N;
  const isBonusRole = (r: Role | null) => r === 'BIG' || r === 'REG';
  // Uses imported fmtInt from ./modals

  bank.warmSprite('map', 9020, false);
  audio.ui('click');

  const m = new Pachislot(rng, maxBuys, boost ? SLOT_BIG_BOOST : SLOT_BIG);
  m.buy();
  m.medals += stored;

  const pos = [3, 9, 16];
  const turning = [false, false, false];
  const target: (number | null)[] = [null, null, null];
  const lined = [false, false, false];
  let role: Role | null = null;
  let assist = false;
  let hidden = 0;
  let ending = false;
  let endNextStopAt = 0;
  let finishAt = 0;
  let finished = false;
  let busyUntil = 0;
  let bonusFlashUntil = 0;
  let lastTickMs = host.now();
  let msg = boost
    ? '★ 全台設定6（BIG 機率 1.5 倍）！按「開始」拉桿開轉'
    : 'チャンス：西瓜・櫻桃／BONUS後高確率10回';

  let bannerSt: { title: string; sub: string; style: 'big' | 'reg' | 'chance' | 'end'; t0: number; dur: number } | null = null;
  let payPop: { text: string; t0: number } | null = null;
  let countUpSt: { startHidden: number; pay: number; t0: number; dur: number } | null = null;

  const isSpinning = () => turning[0] || turning[1] || turning[2];
  const isGogo = () => isBonusRole(role) && m.pending !== null;
  const isBusy = (now: number) => now < busyUntil || countUpSt !== null;

  const findSym = (r: number, sym: PSym, both = false): number | null => {
    const b = Math.floor(pos[r]);
    for (let d = 0; d <= SLIDE; d++) {
      if (STRIPS[r][modN(b - d)] === sym) return modN(b - d);
      if (both && d > 0 && STRIPS[r][modN(b + d)] === sym) return modN(b + d);
    }
    return null;
  };

  const doBuy = () => {
    if (ending || !m.buy()) {
      audio.ui('error');
      return;
    }
    audio.sfx(Sfx.points);
    msg = `買了 ${MEDALS_PER_BUY} 枚代幣`;
  };

  const doStart = (now: number) => {
    if (isSpinning() || isBusy(now) || ending) return;
    if (m.done) {
      beginStop(now);
      return;
    }
    if (m.medals < SLOT_BET) {
      msg = '代幣不夠：買幣，或收手';
      audio.ui('error');
      return;
    }
    const r = m.start();
    if (!r) {
      beginStop(now);
      return;
    }
    role = r;
    turning[0] = turning[1] = turning[2] = true;
    target[0] = target[1] = target[2] = null;
    lined[0] = lined[1] = lined[2] = false;
    payPop = null;
    audio.sfx(Sfx.slot);
    msg = isGogo()
      ? (r === 'BIG' ? 'GOGO！對準紅 7 按停' : 'GOGO！對準藍 7 按停')
      : m.high > 0
        ? `高確率剩餘 ${m.high} 回！按「停」`
        : '按「停」';
  };

  const doStopReel = (r: number) => {
    if (r < 0 || r > 2 || !turning[r] || target[r] !== null || role === null) return;
    audio.ui('click');
    const cur = role;
    const strip = STRIPS[r];
    const b = Math.floor(pos[r]);
    const want = cur === 'cherry' ? (r === 0 ? 'cherry' : null) : (ROLE_SYM[cur] ?? null);
    let tg: number | null = null;
    if (isBonusRole(cur)) {
      tg = findSym(r, want!, true);
      lined[r] = tg !== null;
    } else if (want) {
      tg = findSym(r, want, false);
      for (let d = SLIDE + 1; tg === null && d < STRIP_N; d++) {
        if (strip[modN(b - d)] === want) tg = modN(b - d);
      }
    }
    if (tg === null) {
      const shownSyms: PSym[] = [];
      for (let i = 0; i < 3; i++) {
        if (i !== r && !turning[i]) shownSyms.push(STRIPS[i][modN(Math.round(pos[i]))]);
      }
      const bad = new Set<PSym>();
      if (r === 0) bad.add('cherry');
      if (isBonusRole(cur)) {
        bad.add('r7');
        bad.add('b7');
      }
      if (shownSyms.length === 2 && shownSyms[0] === shownSyms[1]) bad.add(shownSyms[0]);
      for (let d = 0; d < STRIP_N && tg === null; d++) {
        if (!bad.has(strip[modN(b - d)])) tg = modN(b - d);
      }
    }
    target[r] = tg ?? b;
  };

  const settleSpin = (now: number) => {
    if (role === null) return;
    const cur = role;
    const bonus = isBonusRole(cur);
    const allLined = !bonus || (lined[0] && lined[1] && lined[2]);
    const before = m.medals;
    const pay = m.settle(cur, allLined);
    hidden += Math.max(0, m.medals - before);
    role = bonus && !allLined ? cur : null;

    if (bonus && allLined) {
      assist = false;
      const big = cur === 'BIG';
      const dur = Math.round((big ? 2400 : 1500) * (ending ? 0.45 : 1));
      audio.sfx(Sfx.fireworks);
      msg = big ? 'BIG BONUS！' : 'REG BONUS！';
      bannerSt = { title: big ? 'BIG BONUS' : 'REG BONUS', sub: `+${pay} 枚`, style: big ? 'big' : 'reg', t0: now, dur };
      countUpSt = { startHidden: hidden, pay, t0: now, dur };
      bonusFlashUntil = now + dur;
      busyUntil = now + dur;
    } else if (bonus) {
      assist = true;
      audio.ui('error');
      msg = '沒對齊！獎勵保留到下一局（看 ▶ 箭頭亮時按停）';
      hidden = 0;
      busyUntil = now + 260;
    } else if (pay > 0) {
      hidden = 0;
      audio.sfx(cur === 'replay' ? Sfx.couponFlip : Sfx.points);
      payPop = { text: `+${pay}`, t0: now };
      msg = cur === 'replay' ? 'Replay：免費再一局' : `${ROLE_NAME[cur] ?? ''} +${pay} 枚`;
      if (m.chance) {
        msg = `${ROLE_NAME[cur] ?? ''}！チャンス：下一局 ${cur === 'cherry' ? '1/2' : '1/3'} 中 BONUS`;
        audio.sfx(Sfx.fireworks);
        bannerSt = { title: 'チャンス！', sub: cur === 'cherry' ? '下一局 1/2 中大獎' : '下一局 1/3 中大獎', style: 'chance', t0: now, dur: 950 };
        busyUntil = now + 600;
      } else {
        busyUntil = now + 240;
      }
    } else {
      hidden = 0;
      msg = m.high > 0 ? `沒中（高確率剩 ${m.high} 回）` : '沒中';
      busyUntil = now + 140;
    }

    if (m.done && !ending) {
      msg = m.games >= SLOT_CAP ? `已玩 ${SLOT_CAP} 局，本局結束` : '代幣和點券都用完了';
      beginStop(now);
    } else if (m.medals < SLOT_BET) {
      msg = '代幣不夠：買幣，或收手';
    }
  };

  const beginStop = (now: number) => {
    if (ending) return;
    ending = true;
    endNextStopAt = now;
  };

  // Exact kb-machine.css landscape 960x540 proportions cleanly framed inside 960x544 neon border!
  const CAB_X = 20;
  const CAB_Y = 10;
  const CAB_W = 350;
  const CAB_H = 524;
  const WIN_Y = CAB_Y + CAB_H * 0.362;
  const WIN_H = CAB_H * 0.255;
  const WIN_XS = [CAB_X + CAB_W * 0.148, CAB_X + CAB_W * 0.404, CAB_X + CAB_W * 0.659];
  const WIN_WS = [CAB_W * 0.194, CAB_W * 0.189, CAB_W * 0.188];
  const RX = 390;
  const RW = 552;
  const INFO_Y = 106;
  const INFO_H = 136;
  const STOP_Y = 250;
  const STOP_H = 94;
  const STOP_GAP = 12;
  const STOP_WS = [176, 176, 176];
  const STOP_XS = [RX, RX + 176 + STOP_GAP, RX + (176 + STOP_GAP) * 2];
  const ACT_Y = 352;
  const ACT_H = 166;
  const ACT_GAP = 12;
  // All 3 bottom buttons 100% equal width (176px) & vertically aligned with the 3 停 buttons above!
  const START_W = 176;
  const BUY_W = 176;
  const EXIT_W = 176;
  const BUY_X = RX + START_W + ACT_GAP;
  const EXIT_X = BUY_X + BUY_W + ACT_GAP;

  return {
    blocksBoard: true,
    update() {
      if (finished) return;
      const now = host.now();
      const dt = Math.min(0.05, Math.max(0, (now - lastTickMs) / 1000));
      lastTickMs = now;

      // 1. Advance active medal count-up pour animation
      if (countUpSt) {
        const k = Math.min(1, (now - countUpSt.t0) / Math.max(1, countUpSt.dur));
        hidden = Math.max(0, countUpSt.startHidden - Math.round(countUpSt.pay * k));
        if (k >= 1) {
          hidden = 0;
          countUpSt = null;
          if (m.high === HIGH_GAMES && !ending) {
            msg = `高確率 ${HIGH_GAMES} 回！每局 1/4 中 BONUS`;
          }
        }
      }
      if (bannerSt && now - bannerSt.t0 > bannerSt.dur + 220) {
        bannerSt = null;
      }
      if (payPop && now - payPop.t0 > 900) {
        payPop = null;
      }

      // 2. Advance 3 scrolling 21-symbol reels (exact kb-pachislot.ts:110-122 physics)
      const speed = isGogo() ? 8 : 12;
      let anyJustStopped = false;
      for (let r = 0; r < 3; r++) {
        const tg = target[r];
        if (tg !== null) {
          let d = tg - pos[r];
          if (d > STRIP_N / 2) d -= STRIP_N;
          if (d < -STRIP_N / 2) d += STRIP_N;
          const step = Math.sign(d) * Math.min(Math.abs(d), 16 * dt);
          pos[r] = modN(pos[r] + step);
          if (Math.abs(d) < 0.02) {
            pos[r] = tg;
            target[r] = null;
            turning[r] = false;
            anyJustStopped = true;
          }
        } else if (turning[r]) {
          pos[r] = modN(pos[r] - speed * dt);
        }
      }
      if (anyJustStopped && !isSpinning() && role !== null) {
        settleSpin(now);
      }

      // 3. Ending sequence (收手): auto-stop turning reels, show 收手 banner, then resolve to Exchange!
      if (ending) {
        if (isSpinning()) {
          if (now >= endNextStopAt) {
            const r = turning.findIndex((t, i) => t && target[i] === null);
            if (r >= 0) {
              doStopReel(r);
              endNextStopAt = now + 110;
            }
          }
          return;
        }
        if (isBusy(now)) return;
        if (finishAt === 0) {
          hidden = 0;
          bannerSt = { title: '收手', sub: `剩 ${fmtInt(m.medals)} 枚`, style: 'end', t0: now, dur: 900 };
          finishAt = now + 950;
          return;
        }
        if (now >= finishAt || input.confirm || input.cancel) {
          finished = true;
          resolve({ buys: m.bought, left: m.medals, a: m.big, b: m.reg, played: m.games });
        }
        return;
      }

      // 4. Authentic manual 目押し controller inputs: {OK} start/stop-next, {L}/{SQ}/{R} direct reel stops, {TR} buy, {NO} 收手
      if (input.pressed & BTN.L) {
        doStopReel(0);
        return;
      }
      if (input.pressed & BTN.SQUARE) {
        doStopReel(1);
        return;
      }
      if (input.pressed & BTN.R) {
        doStopReel(2);
        return;
      }
      if (input.confirm) {
        if (isSpinning()) {
          const nextR = turning.findIndex((t, i) => t && target[i] === null);
          if (nextR >= 0) doStopReel(nextR);
        } else {
          doStart(now);
        }
        return;
      }
      if (input.pressed & BTN.TRIANGLE) {
        doBuy();
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        beginStop(now);
        return;
      }

      // 5. Touchscreen inputs: right panel buttons + direct cabinet Lever & 3 Stop Buttons
      // 3 right-hand pink 停 buttons
      for (let r = 0; r < 3; r++) {
        if (input.hitTap(STOP_XS[r], STOP_Y, STOP_WS[r], STOP_H)) {
          input.consumeTap();
          doStopReel(r);
          return;
        }
      }
      // Cabinet direct 3 stop buttons (kb-machine.css: top 72.4%, left 36.9% / 55.8% / 74.5%)
      const cabStopXs = [0.369, 0.558, 0.745];
      for (let r = 0; r < 3; r++) {
        const cx = CAB_X + CAB_W * cabStopXs[r];
        const cy = CAB_Y + CAB_H * 0.724;
        if (input.hitTap(cx - 33, cy - 35, 66, 70) || input.hitTap(WIN_XS[r], WIN_Y, WIN_WS[r], WIN_H)) {
          input.consumeTap();
          doStopReel(r);
          return;
        }
      }
      // Cabinet direct Lever (left 13%, top 69%)
      if (input.hitTap(CAB_X + CAB_W * 0.03, CAB_Y + CAB_H * 0.62, CAB_W * 0.20, CAB_H * 0.14)) {
        input.consumeTap();
        doStart(now);
        return;
      }
      // Right bottom 3 big buttons: 開始 / 買幣 / 收手
      if (input.hitTap(RX, ACT_Y, START_W, ACT_H)) {
        input.consumeTap();
        doStart(now);
        return;
      }
      if (input.hitTap(BUY_X, ACT_Y, BUY_W, ACT_H)) {
        input.consumeTap();
        doBuy();
        return;
      }
      if (input.hitTap(EXIT_X, ACT_Y, EXIT_W, ACT_H)) {
        input.consumeTap();
        audio.ui('no');
        beginStop(now);
      }
    },
    render(nowMs) {
      const gogo = isGogo();
      const shown = Math.max(0, m.medals - hidden);
      const idle = !isSpinning() && !isBusy(nowMs) && !ending;

      // 1. Fullscreen glossy neon-purple stage (exact kb-machine.css .kbm-bg + triple border)
      draw.roundRectGradV(0, 0, SCREEN_W, SCREEN_H, 0, 0xff4c18a8, 0xff1a0740);
      draw.softGlowCircle(SCREEN_W * 0.5, 40, 420, 0x8836f0, 110, false);
      // Subtle polka dot matrix matching radial-gradient 26px pattern
      const dotCol = argb(20, 255, 255, 255);
      for (let py = 14; py < SCREEN_H; py += 26) {
        for (let px = 14; px < SCREEN_W; px += 26) {
          draw.rect(px, py, 3, 3, dotCol);
        }
      }
      draw.strokeRoundRect(3, 3, SCREEN_W - 6, SCREEN_H - 6, 18, 4, 0xffff4fa3);
      draw.strokeRoundRect(7, 7, SCREEN_W - 14, SCREEN_H - 14, 15, 2.5, 0xffffffff);

      // 2. Left Full-Height Pachislot Cabinet (slot.png at 16, 2, 360x540)
      draw.roundRect(CAB_X + 6, CAB_Y + 12, CAB_W - 6, CAB_H - 12, 24, argb(120, 0, 0, 0));
      const bonusFlash = nowMs < bonusFlashUntil && (Math.floor(nowMs / 150) & 1) === 0;
      if (bonusFlash) {
        draw.softGlowCircle(CAB_X + CAB_W * 0.5, CAB_Y + CAB_H * 0.45, 230, 0xffe060, 130, true);
      }
      bank.drawPicInBox('maps/remake/kabukicho/machines/slot.png', CAB_X, CAB_Y, CAB_W, CAB_H, 'contain');

      // 2a. 3 Clip-Masked 21-Symbol Scrolling Reel Windows INSIDE slot.png!
      for (let r = 0; r < 3; r++) {
        const wx = WIN_XS[r];
        const wy = WIN_Y;
        const ww = WIN_WS[r];
        const wh = WIN_H;
        const cellH = wh / 3;
        draw.roundRect(wx, wy, ww, wh, 5, 0xfffffdf8);
        draw.pushClip(wx, wy, ww, wh);
        const p = pos[r];
        const baseIdx = Math.floor(p);
        const frac = p - baseIdx;
        for (let off = -2; off <= 2; off++) {
          const sym = STRIPS[r][modN(baseIdx + off)];
          const sy = wy + (1 + off - frac) * cellH;
          if (sy + cellH < wy - 4 || sy > wy + wh + 4) continue;
          bank.drawPicInBox(`maps/remake/kabukicho/machines/${SYM_ART[sym]}.png`, wx + 5, sy + 3, ww - 10, cellH - 6, 'contain');
        }
        // Subtle spin blur sheen while turning freely
        if (turning[r] && target[r] === null) {
          draw.rect(wx, wy, ww, wh, argb(34, 255, 255, 255));
        }
        // Cylindrical curved drum inset shadows (top & bottom)
        draw.gradRectV(wx, wy, ww, 16, argb(96, 12, 6, 24), argb(0, 12, 6, 24), 4);
        draw.gradRectV(wx, wy + wh - 16, ww, 16, argb(0, 12, 6, 24), argb(96, 12, 6, 24), 4);
        draw.popClip();

        // 目押し補助 ▶ timing arrow on left edge of reel window (lights glowing crimson when 7 is within ±4!)
        if (assist && gogo) {
          const hitNow = turning[r] && target[r] === null && role !== null && findSym(r, ROLE_SYM[role]!, true) !== null;
          if (hitNow) {
            draw.softGlowCircle(wx + 8, wy + wh * 0.5, 14, 0xff2a5a, 185, true);
          }
          draw.triIcon(wx + 8, wy + wh * 0.5, 11, 'right', hitNow ? 0xffff2a5a : argb(175, 205, 205, 222));
        }
      }

      // 2b. Red Center Payline (kbs-line: left 13%, width 74%, top 48.7%)
      draw.roundRect(CAB_X + CAB_W * 0.13, CAB_Y + CAB_H * 0.487 - 1.5, CAB_W * 0.74, 3, 1.5, argb(160, 255, 40, 90));

      // 2c. Flashing Top Neon Lamp Strip (kbs-lamps: top 28.6%)
      if (gogo) {
        const alt = (Math.floor(nowMs / 160) & 1) === 0;
        const lampCol = alt ? 0xff3c78 : 0xffe63c;
        const ly = CAB_Y + CAB_H * 0.305;
        for (let lx = CAB_X + 46; lx <= CAB_X + CAB_W - 46; lx += 44) {
          draw.softGlowCircle(lx, ly, 26, lampCol, 175, true);
        }
      }

      // 2d. Pulsing GOGO! Neon Lamp (kbs-gogo: left 50%, top 13%)
      if (gogo) {
        const pulse = 1 + 0.07 * Math.sin(nowMs / 160);
        const gw = Math.round(166 * pulse);
        const gh = Math.round(48 * pulse);
        const gx = Math.round(CAB_X + CAB_W * 0.5 - gw * 0.5);
        const gy = Math.round(CAB_Y + CAB_H * 0.13 - gh * 0.5);
        draw.softGlowCircle(CAB_X + CAB_W * 0.5, CAB_Y + CAB_H * 0.13, 86, Math.sin(nowMs / 160) > 0 ? 0xffdc3c : 0xff3c78, 175, true);
        draw.roundRect(gx, gy, gw, gh, 16, 0xffff2a5a);
        draw.strokeRoundRect(gx, gy, gw, gh, 16, 3.5, 0xffffffff);
        draw.textCenter('GOGO!', CAB_X + CAB_W * 0.5, gy + 8, 30, 0xffffffff, 2, false);
      }

      // 2e. Cabinet Mode Pill (kbs-mode: チャンス！ or 高確率 N 回 at top 22.6%)
      const showChance = !!m.chance && !m.pending && !isSpinning();
      const showHigh = m.high > 0 && !isBusy(nowMs);
      if (showChance || showHigh) {
        const mTxt = showChance ? 'チャンス！' : T(`高確率 ${m.high} 回`);
        const mw = Math.max(122, texts.measure(mTxt, 18, 1, false) + 28);
        const mh = 32;
        const mx = Math.round(CAB_X + CAB_W * 0.5 - mw * 0.5);
        const my = Math.round(CAB_Y + CAB_H * 0.226 - mh * 0.5);
        const blinkA = showChance && (Math.floor(nowMs / 225) & 1) === 1 ? 155 : 255;
        if (showChance) {
          draw.softGlowCircle(CAB_X + CAB_W * 0.5, my + mh * 0.5, 62, 0xffd23c, Math.round(145 * (blinkA / 255)), true);
          draw.roundRectGradV(mx, my, mw, mh, 13, argb(blinkA, 255, 227, 106), argb(blinkA, 255, 159, 28));
          draw.strokeRoundRect(mx, my, mw, mh, 13, 2.5, argb(blinkA, 255, 255, 255));
          draw.textCenter(mTxt, CAB_X + CAB_W * 0.5, my + 6, 18, argb(blinkA, 106, 26, 0), 0, false);
        } else {
          draw.softGlowCircle(CAB_X + CAB_W * 0.5, my + mh * 0.5, 58, 0xbe78ff, 120, true);
          draw.roundRectGradV(mx, my, mw, mh, 13, 0xffc58aff, 0xff7a2ad8);
          draw.strokeRoundRect(mx, my, mw, mh, 13, 2.5, 0xffffffff);
          draw.textCenter(mTxt, CAB_X + CAB_W * 0.5, my + 6, 18, 0xffffffff, 1, false);
        }
      }

      // 2f. Bottom Medal Tray (kbs-tray: left 14%, top 84.5%)
      const trayCy = CAB_Y + CAB_H * 0.875;
      const trayTxt = fmtInt(shown);
      const trayTw = texts.measure(trayTxt, 24, 2, false);
      const trayX0 = CAB_X + CAB_W * 0.5 - (28 + trayTw) * 0.5;
      bank.drawPicInBox('maps/remake/kabukicho/machines/sym-medal.png', trayX0, trayCy - 13, 24, 24, 'contain');
      draw.text(trayTxt, trayX0 + 28, trayCy - 12, 24, 0xffffffff, 2, false);

      // 2g. Floating +pay Gold Pop (kbs-pay: top 66%)
      if (payPop) {
        const u = Math.min(1, (nowMs - payPop.t0) / 900);
        const alpha = u < 0.25 ? Math.round((u / 0.25) * 255) : Math.round((1 - (u - 0.25) / 0.75) * 255);
        const py = CAB_Y + CAB_H * 0.66 + 18 - u * 48;
        draw.textCenter(payPop.text, CAB_X + CAB_W * 0.5, py, 30, argb(alpha, 255, 225, 74), 2, false);
      }

      // 2h. Pop-In Celebration Banner over cabinet top (kbm-banner.kbs-bn: top 19%)
      if (bannerSt) {
        const age = nowMs - bannerSt.t0;
        const fadeOut = age > bannerSt.dur ? Math.max(0, 1 - (age - bannerSt.dur) / 220) : 1;
        const popScale = age < 160 ? 0.55 + 0.45 * (age / 160) : 1;
        const a255 = Math.round(fadeOut * 255);
        const bw = Math.round(284 * popScale);
        const bh = Math.round(84 * popScale);
        const bx = Math.round(CAB_X + CAB_W * 0.5 - bw * 0.5);
        const by = Math.round(CAB_Y + CAB_H * 0.19 - bh * 0.5 - (1 - fadeOut) * 14);
        const [cTop, cBot, fg] =
          bannerSt.style === 'big'
            ? [argb(a255, 255, 138, 168), argb(a255, 229, 38, 107), argb(a255, 255, 255, 255)]
            : bannerSt.style === 'reg'
              ? [argb(a255, 143, 208, 255), argb(a255, 42, 106, 216), argb(a255, 255, 255, 255)]
              : bannerSt.style === 'end'
                ? [argb(a255, 223, 232, 255), argb(a255, 154, 182, 255), argb(a255, 26, 42, 106)]
                : [argb(a255, 255, 243, 106), argb(a255, 255, 178, 28), argb(a255, 106, 26, 0)];
        draw.roundRect(bx - 4, by - 4, bw + 8, bh + 8, 24, argb(Math.round(a255 * 0.85), 42, 18, 80));
        draw.roundRectGradV(bx, by, bw, bh, 20, cTop, cBot);
        draw.strokeRoundRect(bx, by, bw, bh, 20, 3.5, argb(a255, 255, 255, 255));
        draw.textCenter(T(bannerSt.title), CAB_X + CAB_W * 0.5, by + 12, 30, fg, bannerSt.style === 'big' || bannerSt.style === 'reg' ? 2 : 0, false);
        if (bannerSt.sub) {
          draw.textCenter(T(bannerSt.sub), CAB_X + CAB_W * 0.5, by + 50, 18, fg, 0, false);
        }
      }

      // 3. Right Top Header (.kbm-head: x=390, y=14, w=552, h=84)
      drawKbmHead(
        RX,
        14,
        RW,
        9020,
        'maps/remake/kabukicho/machines/sym-medal.png',
        '拉霸',
        [
          ['代幣', fmtInt(shown), true],
          ['點券', `-${m.bought * BUY_POINTS}`, false],
          ['遊戲', `${m.games}/${SLOT_CAP}`, false],
        ],
        boost,
      );

      // 4. Right Status Info Bar (.kbm-info: x=392, y=110, w=554, h=138 — inline flex-centered GOGO lamp + message!)
      draw.roundRect(RX, INFO_Y, RW, INFO_H, 14, argb(184, 20, 6, 50));
      draw.strokeRoundRect(RX, INFO_Y, RW, INFO_H, 14, 2, argb(90, 255, 255, 255));
      const lampOn = gogo;
      const lampPulse = lampOn && (Math.floor(nowMs / 200) & 1) === 0;
      const lampW = 76;
      const lampH = 30;
      const msgStr = T(msg).replace(/\n+/g, ' ');
      const msgPx = 21;
      const msgTw = texts.measure(msgStr, msgPx, 0, false);
      const drawGogoLamp = (lx: number, ly: number) => {
        if (lampOn) draw.softGlowCircle(lx + lampW * 0.5, ly + lampH * 0.5, 36, 0xff3c78, lampPulse ? 175 : 105, true);
        draw.roundRect(lx, ly, lampW, lampH, 12, lampOn ? 0xffff2a5a : 0xff3a2a60);
        draw.strokeRoundRect(lx, ly, lampW, lampH, 12, 2, lampOn ? 0xffffffff : 0xff5a4a80);
        draw.textCenter('GOGO', lx + lampW * 0.5, ly + 5, 17, lampOn ? 0xffffffff : 0xff8a7aa8, 0, false);
      };
      if (lampW + 8 + msgTw <= RW - 28) {
        const rowW = lampW + 8 + msgTw;
        const rx0 = Math.round(RX + (RW - rowW) * 0.5);
        const cy = Math.round(INFO_Y + INFO_H * 0.5);
        drawGogoLamp(rx0, cy - Math.round(lampH * 0.5));
        draw.text(msgStr, rx0 + lampW + 8, cy - 12, msgPx, 0xffffffff, 0, false);
      } else {
        // Wrap just like CSS flex-wrap: wrap + align-content: center (GOGO pill centered above wrapped message!)
        const cy = Math.round(INFO_Y + INFO_H * 0.5);
        drawGogoLamp(Math.round(RX + (RW - lampW) * 0.5), cy - 36);
        draw.textWrap(msgStr, RX + 18, cy + 4, RW - 36, msgPx, 0xffffffff, 4, 0, true, 2);
      }

      // 5. Three Equal Pink 停 Stop Buttons (.kbs-stops: y=256, h=96, gap=12, exact .candy:disabled 50% grayscale!)
      for (let r = 0; r < 3; r++) {
        const canStop = turning[r] && target[r] === null && !ending;
        drawKbmCandyBtn(
          STOP_XS[r],
          STOP_Y,
          STOP_WS[r],
          STOP_H,
          '停',
          '',
          0xffff8ac0,
          0xffe0287a,
          0xff8a1048,
          0xffffffff,
          0xff8a1048,
          { mainPx: 26, disabled: !canStop },
        );
      }

      // 6. Three Tall Bottom Candy Buttons (.kbm-btns: y=360, h=168, flex 1.3 : 1 : 1 = 210 / 162 / 162!)
      const canStart = idle && !m.done && m.medals >= SLOT_BET;
      const canBuy = m.bought < maxBuys && !ending;
      drawKbmCandyBtn(
        RX,
        ACT_Y,
        START_W,
        ACT_H,
        '開始',
        `押 ${SLOT_BET} 枚`,
        0xff9af5a4,
        0xff2dbb48,
        0xff157a2a,
        0xffffffff,
        0xff157a2a,
        { mainPx: 25, disabled: !canStart },
      );
      drawKbmCandyBtn(
        BUY_X,
        ACT_Y,
        BUY_W,
        ACT_H,
        `買幣 +${MEDALS_PER_BUY}`,
        m.bought >= maxBuys ? '已達上限' : `${BUY_POINTS} 點券・剩 ${maxBuys - m.bought} 次`,
        0xfffff8cf,
        0xffffd23f,
        0xffc98a00,
        0xff5a2d00,
        0,
        { mainPx: 21, disabled: !canBuy },
      );
      drawKbmCandyBtn(
        EXIT_X,
        ACT_Y,
        EXIT_W,
        ACT_H,
        '收手',
        '',
        0xff8fb6ff,
        0xff3b63d8,
        0xff1a2f80,
        0xffffffff,
        0xff1a2f80,
        { mainPx: 25 },
      );
    },
  };
}

function createKbExchangeModal(game: Game, ask: Record<string, unknown>, resolve: (ans: unknown) => void): ModalView {
  interface KbPrize {
    id: number;
    name: string;
    price: number;
    card: boolean;
    have: number;
    max: number;
    stock: number;
  }
  const options = (Array.isArray(ask.options) ? ask.options : []) as KbPrize[];
  const kind = String(ask.kind ?? 'pachinko');
  const unit = kind === 'pachinko' ? '顆' : '枚';
  const left = Math.max(0, Number(ask.left ?? 0));
  const per = Math.max(1, Number(ask.per ?? 25));
  const value = Math.max(0, Number(ask.value ?? Math.floor(left / per)));
  const odd = left % per;
  const sale = Boolean(ask.sale);
  const counts: Record<number, number> = {};
  for (const o of options) counts[o.id] = 0;
  let store = false;
  let sel = 0;

  bank.pic('maps/remake/kabukicho/machines/counter.png', false);
  bank.pic(kind === 'pachinko' ? 'maps/remake/kabukicho/machines/sym-ball.png' : 'maps/remake/kabukicho/machines/sym-medal.png', false);

  const spent = () => options.reduce((s, o) => s + (o.price || 0) * (counts[o.id] || 0), 0);
  const rest = () => Math.max(0, value - spent());
  const canAdd = (o: KbPrize) => (counts[o.id] || 0) < (o.max ?? 9) && (o.price || 0) <= rest();

  const finish = () => {
    const tools: number[] = [];
    for (const o of options) {
      const n = counts[o.id] || 0;
      for (let k = 0; k < n; k++) tools.push(o.id);
    }
    audio.sfx(tools.length ? Sfx.points : Sfx.cardFlip);
    resolve({ tools, store });
  };

  // Exact kb-exchange.css landscape 960x544 layout: clerk visible on left, pale pink/gold board on right!
  const bx = 124, by = 8, bw = 828, bh = 528;
  const cols = 6;
  const gapX = 6, gapY = 6;
  const cellW = Math.floor((bw - 24 - (cols - 1) * gapX) / cols); // 129
  const cellH = 148;
  const gx0 = bx + 12;
  const gy0 = by + 84;
  let infoLine = `點景品換一個・點右上角 - 退回・剩下的換回點券（${per}${unit} = 1 點券）`;

  return {
    blocksBoard: true,
    update() {
      if (input.dirX !== 0 && options.length > 0) {
        sel = (sel + input.dirX + options.length) % options.length;
        audio.ui('hover');
      }
      if (input.dirY !== 0 && options.length > 0) {
        sel = (sel + input.dirY * cols + options.length * 2) % options.length;
        audio.ui('hover');
      }
      if (input.confirm && options[sel]) {
        const o = options[sel];
        if (canAdd(o)) {
          counts[o.id] = (counts[o.id] || 0) + 1;
          audio.ui('click');
        } else {
          audio.ui('error');
        }
        infoLine = `${o.name}：${o.price} 點券（持有 ${o.have}${o.id <= 8 ? `・庫存 ${o.stock}` : ''}）`;
        return;
      }
      if (input.pressed & BTN.SQUARE && options[sel]) {
        const o = options[sel];
        if ((counts[o.id] || 0) > 0) {
          counts[o.id] -= 1;
          audio.ui('click');
        }
        return;
      }
      if (input.pressed & BTN.TRIANGLE) {
        store = !store;
        audio.ui('click');
        return;
      }
      if (input.pressed & BTN.START || input.cancel) {
        finish();
        return;
      }
      for (let i = 0; i < Math.min(12, options.length); i++) {
        const o = options[i];
        const cx = gx0 + (i % cols) * (cellW + gapX);
        const cy = gy0 + Math.floor(i / cols) * (cellH + gapY);
        // Corner blue minus button (generous touch area matching kb-exchange.css:50)
        if ((counts[o.id] || 0) > 0 && input.hitTap(cx + cellW - 36, cy - 2, 38, 38)) {
          input.consumeTap();
          sel = i;
          counts[o.id] -= 1;
          audio.ui('click');
          return;
        }
        if (input.hitTap(cx, cy, cellW, cellH)) {
          input.consumeTap();
          sel = i;
          if (canAdd(o)) {
            counts[o.id] = (counts[o.id] || 0) + 1;
            audio.ui('click');
          } else {
            audio.ui('error');
          }
          infoLine = `${o.name}：${o.price} 點券（持有 ${o.have}${o.id <= 8 ? `・庫存 ${o.stock}` : ''}）`;
          return;
        }
      }
      if (input.hitTap(bx + bw - 266, by + bh - 68, 118, 56)) {
        input.consumeTap();
        store = !store;
        audio.ui('click');
        return;
      }
      if (input.hitTap(bx + bw - 138, by + bh - 68, 126, 56)) {
        input.consumeTap();
        finish();
      }
    },
    render() {
      // Full 960x544 Prize Counter scene (kb-exchange.css:6-13)
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff5a1238);
      bank.drawPicInBox('maps/remake/kabukicho/machines/counter.png', 0, 0, SCREEN_W, SCREEN_H, 'cover');
      draw.strokeRoundRect(2, 2, SCREEN_W - 4, SCREEN_H - 4, 18, 4, 0xffff4fa3);
      draw.strokeRoundRect(6, 6, SCREEN_W - 12, SCREEN_H - 12, 14, 2, 0xffffffff);

      // Right pale cream board (.kbx-board)
      draw.roundRect(bx - 3, by - 3, bw + 6, bh + 6, 22, 0xffffffff);
      draw.roundRect(bx, by, bw, bh, 20, 0xffffcf3a);
      draw.roundRect(bx + 4, by + 4, bw - 8, bh - 8, 16, argb(244, 255, 252, 240));

      // Header: pink glossy 「景品兌換所」 title pill + ball/medal value
      const titleW = sale ? 214 : 162;
      draw.roundRect(bx + 12, by + 13, titleW, 42, 14, 0xff6a1238);
      draw.roundRect(bx + 12, by + 10, titleW, 42, 14, 0xffffffff);
      draw.roundRectGradV(bx + 15, by + 13, titleW - 6, 36, 11, 0xffff5f8f, 0xffb8104f, 0xffe5266b);
      draw.text('景品兌換所', bx + 28, by + 19, 22, 0xffffffff, 1);
      if (sale) {
        draw.roundRect(bx + 152, by + 19, 52, 22, 9, 0xffffd23f);
        draw.textCenter('七折', bx + 178, by + 22, 13, 0xff8a1048, 0);
      }

      const haveTxt = `${fmtInt(left)}${unit} = ${value} 點券價值`;
      const haveW = texts.measure(haveTxt, 18, 0);
      bank.drawPicInBox(
        kind === 'pachinko' ? 'maps/remake/kabukicho/machines/sym-ball.png' : 'maps/remake/kabukicho/machines/sym-medal.png',
        bx + bw - haveW - 46,
        by + 16,
        28,
        28,
        'contain',
      );
      draw.textRight(haveTxt, bx + bw - 14, by + 20, 18, 0xffe5266b, 0);

      draw.textFit(T(infoLine), bx + 16, by + 58, bw - 32, 13, 0xff7a4a5a, 0, 'center');

      // 2×6 Pink-Bordered White Prize Cards (.kbx-cell)
      for (let i = 0; i < Math.min(12, options.length); i++) {
        const o = options[i];
        const cx = gx0 + (i % cols) * (cellW + gapX);
        const cy = gy0 + Math.floor(i / cols) * (cellH + gapY);
        const n = counts[o.id] || 0;
        const foc = i === sel;
        const dim = n === 0 && !canAdd(o);

        draw.roundRect(cx, cy + 3, cellW, cellH, 14, n > 0 ? argb(120, 229, 38, 107) : argb(55, 160, 40, 90));
        draw.roundRect(cx, cy, cellW, cellH, 14, n > 0 ? 0xffff4fa3 : foc ? 0xffff9fc8 : 0xffffd7e6);
        draw.roundRect(cx + 3, cy + 3, cellW - 6, cellH - 6, 11, dim ? 0xffebe6e8 : n > 0 ? 0xfffff2f8 : 0xffffffff);

        if (o.card) drawCardArt(o.id, cx + Math.round((cellW - 40) * 0.5), cy + 10, 40, 62);
        else drawToolArt(o.id, cx + Math.round((cellW - 58) * 0.5), cy + 10, 58, 58);

        if (n > 0) {
          // Pink ×n badge top-left (.kbx-n) + Blue round − top-right (.kbx-minus)
          draw.roundRect(cx + 5, cy + 5, 36, 22, 9, 0xffffffff);
          draw.roundRect(cx + 7, cy + 7, 32, 18, 7, 0xffe5266b);
          draw.textCenter(`×${n}`, cx + 23, cy + 8, 13, 0xffffffff, 0, false);

          draw.circle(cx + cellW - 18, cy + 20, 14, 0xff1a2f80);
          draw.circle(cx + cellW - 18, cy + 18, 14, 0xffffffff);
          draw.circle(cx + cellW - 18, cy + 18, 12, 0xff3b63d8);
          draw.roundRect(cx + cellW - 24, cy + 16.5, 12, 3, 1.5, 0xffffffff);
        }
        draw.textFit(T(o.name), cx + 6, cy + 76, cellW - 12, 14, dim ? 0xff9a8a92 : 0xff3a1020, 0, 'center');
        draw.textCenter(`${o.price} ${T('點券')}`, cx + cellW * 0.5, cy + 98, 13, dim ? 0xff9a7a8a : 0xffe5266b, 0, false);
        draw.textCenter(`${T('持有')} ${o.have}${o.id <= 8 ? `・${T('庫存')} ${o.stock}` : ''}`, cx + cellW * 0.5, cy + 120, 11, 0xff9a7a8a, 0, false);
      }

      // Pink dashed summary strip (.kbx-sel)
      const selY = gy0 + 2 * (cellH + gapY) + 4;
      draw.roundRect(bx + 12, selY, bw - 24, 30, 10, 0xfffff2f8);
      draw.dashedBorder(bx + 14, selY + 2, bw - 28, 26, 8, 0xffff9fc8, 6, 4, 1.5);
      const pickedList = options.filter(o => (counts[o.id] || 0) > 0);
      const selStr = pickedList.length
        ? `已選：${pickedList.map(o => `${o.name}×${counts[o.id]}`).join('、')}・共 ${spent()} 點券`
        : '還沒選景品：點一下景品卡換一個';
      draw.textFit(T(selStr), bx + 22, selY + 6, bw - 44, 14, 0xff5a1a3a, 0, 'center');

      // Footer rest conversion + 存玉/存幣 + 兌換
      const rPts = rest();
      const restMain = store
        ? `存在店裡 ${fmtInt(rPts * per + odd)}${unit}`
        : `剩下換回 ${rPts} 點券`;
      const restSub = store
        ? '下次來接著玩'
        : odd ? `零頭 ${odd}${unit} 換糖果` : '';
      draw.textFit(T(restMain), bx + 20, by + bh - 62, bw - 300, 18, 0xffe5266b, 0, 'left');
      if (restSub) {
        draw.textFit(T(restSub), bx + 20, by + bh - 36, bw - 300, 13, 0xff9a7a8a, 0, 'left');
      }

      // 存玉/存幣 toggle button
      const stX = bx + bw - 266, stY = by + bh - 68, stW = 118, stH = 56;
      draw.candyButton(stX, stY, stW, stH, '', store ? 'gold' : 'ghost', { px: 16 });
      draw.textCenter(kind === 'pachinko' ? '存玉' : '存幣', stX + stW * 0.5, stY + 8, 18, store ? 0xffffffff : 0xff24408a, store ? 1 : 0);
      draw.textCenter(store ? 'ON' : 'OFF', stX + stW * 0.5, stY + 32, 12, store ? 0xfffff6d0 : 0xff5a6a98, 0, false);

      draw.candyButton(bx + bw - 138, by + bh - 68, 126, 56, '兌換', 'yes', { focused: true, px: 22 });
    },
  };
}

function createKbDiceKeepModal(ask: Record<string, unknown>, resolve: (ans: number[]) => void): ModalView {
  // 1:1 Android 1.4.2 kb-dice.ts: tap the `keep` dice to KEEP using real Panel#3 dice sprites; auto-confirms when enough picked!
  const values = (Array.isArray(ask.values) ? ask.values : [1, 2]) as number[];
  const keep = Math.max(1, Math.min(values.length, Number(ask.keep ?? values.length - 1)));
  bank.warmSprite('Panel', 3, false);
  const kept = new Set<number>();
  let cur = 0;
  let doneAt = 0;
  let resolved = false;

  const w = 520;
  const h = 294;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
  const bw = 96;
  const gap = 18;
  const gx0 = x + Math.round((w - (values.length * bw + (values.length - 1) * gap)) * 0.5);
  const diceY = y + 96;

  const toggle = (idx: number, nowMs: number) => {
    if (doneAt > 0) return;
    if (kept.has(idx)) kept.delete(idx);
    else kept.add(idx);
    audio.ui('click');
    if (kept.size === keep) {
      doneAt = nowMs;
    }
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (doneAt > 0) {
        if (!resolved && nowMs - doneAt >= 520) {
          resolved = true;
          audio.ui('yes');
          resolve([...kept].sort((a, b) => a - b));
        }
        return;
      }
      if (input.dirX !== 0) {
        cur = (cur + input.dirX + values.length) % values.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        toggle(cur, nowMs);
        return;
      }
      for (let i = 0; i < values.length; i++) {
        if (input.hitTap(gx0 + i * (bw + gap), diceY, bw, bw)) {
          input.consumeTap();
          cur = i;
          toggle(i, nowMs);
          return;
        }
      }
    },
    render(nowMs) {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 16, 6, 36));
      draw.roundRect(x - 4, y - 4, w + 8, h + 8, 26, 0xffff4fa3);
      draw.roundRect(x, y, w, h, 22, 0xffffffff);
      draw.roundRectGradV(x + 4, y + 4, w - 8, h - 8, 18, 0xff5a20b5, 0xff220a50);

      draw.textCenter('確變骰子', x + w * 0.5, y + 18, 24, 0xffffe14a, 1);
      draw.textCenter(`點你要的骰子（選 ${keep} 顆）`, x + w * 0.5, y + 54, 15, 0xffffffff, 0);

      const flyU = doneAt > 0 ? clamp((nowMs - doneAt) / 500, 0, 1) : 0;
      const p3Meta = bank.frameSize('Panel', 3, 0);
      const p3Base = p3Meta ? Math.min((bw - 20) / Math.max(1, p3Meta.w), (bw - 20) / Math.max(1, p3Meta.h)) : 1;
      for (let i = 0; i < values.length; i++) {
        const on = kept.has(i);
        const gone = doneAt > 0 && !on;
        const flyE = flyU * flyU;
        const bx = gx0 + i * (bw + gap) + (gone ? flyE * 80 : 0);
        const by = diceY - (gone ? flyE * 160 : on ? 6 : 0);
        const sc = gone ? 1 - 0.6 * flyE : 1;
        const alpha = gone ? Math.round((1 - flyE) * 230) : 255;
        if (alpha <= 10) continue;

        const frame = clamp(values[i] - 1, 0, 5);
        if (gone) {
          // Diagonal rotating shrink fly-away (translate(80,-160) rotate(220deg) scale(0.4))!
          const rot = flyE * (220 * Math.PI / 180);
          bank.drawSpriteRot('Panel', 3, frame, bx + bw * 0.5, by + bw * 0.5, rot, p3Base * sc, p3Base * sc, argb(alpha, 255, 255, 255), true);
          continue;
        }
        // Golden outer ring on kept die + crisp white/purple inner tile!
        if (on) {
          draw.softGlowCircle(bx + bw * 0.5, by + bw * 0.5, bw * 0.64, 0xffe14a, 145, true);
          draw.roundRect(bx - 4, by - 4, bw + 8, bw + 8, 22, 0xffffe14a);
        }
        draw.roundRect(bx, by, bw, bw, 18, on ? 0xfffff6b8 : i === cur ? 0xffa8d8ff : 0xffffffff);
        draw.roundRect(bx + 3, by + 3, bw - 6, bw - 6, 15, on ? 0xfffff8c8 : 0xff221248);
        if (!bank.drawSpriteInBox('Panel', 3, frame, bx + 10, by + 10, bw - 20, bw - 20, 0xffffffff, false, 'contain')) {
          draw.textCenter(String(values[i]), bx + bw * 0.5, by + 30, 32, on ? 0xff3a1d00 : 0xffffffff, 0, false);
        }
        // Protruding top-right green ✓ badge matching kb-dice.css!
        if (on) {
          draw.circle(bx + bw - 4, by + 4, 15, 0xffffffff);
          draw.circle(bx + bw - 4, by + 4, 12.5, 0xff2dbb48);
          draw.textCenter('✓', bx + bw - 4, by - 5, 16, 0xffffffff, 0, false);
        }
      }

      const sumSteps = [...kept].reduce((acc, idx) => acc + (values[idx] ?? 0), 0);
      draw.textCenter(`走 ${sumSteps} 步`, x + w * 0.5, y + h - 46, 22, 0xffffe14a, 1);
    },
  };
}

// ===========================================================================
// 3. 110 開元盛世 (1:1 Android 1.4.2 Tang Lacquer & Xuan-Paper Chrome + Exam/Cock/Dice/Post)
// ===========================================================================

/** 1:1 Android 1.4.2 cn-ui.css `.cn-frame`: Crimson lacquer with triple gold rim + side gold diamonds! */
function drawCnFrame(x: number, y: number, w: number, h: number, opts?: { r?: number; silver?: boolean; diamonds?: boolean }) {
  const r = opts?.r ?? 12;
  const silver = !!opts?.silver;
  draw.roundRect(x - 4, y - 4, w + 8, h + 8, r + 4, silver ? 0xff222833 : 0xff5a3208);
  draw.roundRect(x - 2.5, y - 2.5, w + 5, h + 5, r + 2.5, silver ? 0xffb8c4d4 : 0xffe6b448);
  draw.roundRect(x - 1, y - 1, w + 2, h + 2, r + 1, silver ? 0xff3a4250 : 0xff7a4a10);
  draw.roundRectGradV(x, y, w, h, r, silver ? 0xff55606e : 0xffa3221a, silver ? 0xff2c333d : 0xff6e0f0b);
  draw.strokeRoundRect(x + 2, y + 2, w - 4, h - 4, Math.max(4, r - 2), 1.4, silver ? 0xffe4ecf6 : 0xffffe08a);
  if (opts?.diamonds !== false) {
    const cy = y + h * 0.5;
    const dCol = silver ? 0xffd6e0ec : 0xfff6cf72;
    const dOut = silver ? 0xff3a4250 : 0xff7a4a10;
    for (const cx of [x - 5, x + w + 5]) {
      draw.fillPoly4(cx, cy - 7, cx + 7, cy, cx, cy + 7, cx - 7, cy, dOut);
      draw.fillPoly4(cx, cy - 5, cx + 5, cy, cx, cy + 5, cx - 5, cy, dCol);
    }
  }
}

/** 1:1 Android 1.4.2 cn-ui.css `.cn-card`: Warm Xuan-paper card with crimson border & outer gold trim! */
function drawCnCard(x: number, y: number, w: number, h: number, opts?: { selected?: boolean; focused?: boolean; r?: number }) {
  const r = opts?.r ?? 12;
  if (opts?.selected) {
    draw.roundRect(x - 4, y - 4, w + 8, h + 8, r + 4, 0xffffd34a);
  } else if (opts?.focused) {
    draw.roundRect(x - 3, y - 3, w + 6, h + 6, r + 3, 0xffe0b24a);
  }
  draw.roundRect(x - 2, y - 2, w + 4, h + 4, r + 2, 0xffe0b24a);
  draw.roundRect(x, y, w, h, r, 0xff9e1b14);
  draw.roundRectGradV(x + 2.5, y + 2.5, w - 5, h - 5, Math.max(4, r - 2), 0xfffffaf0, 0xfff0dfba);
}

/** 1:1 Android 1.4.2 cn-ui.css `.cn-btn`: Tang crimson / gold-selected / dark-ink lacquer button! */
function drawCnBtn(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  style: 'red' | 'gold' | 'ghost' = 'red',
  opts?: { px?: number; disabled?: boolean; iconPic?: string },
) {
  const r = 10;
  const px = opts?.px ?? 15;
  const dis = !!opts?.disabled;
  draw.roundRect(x, y + 3, w, h, r, dis ? 0xff221c18 : style === 'ghost' ? 0xff0c0908 : 0xff3e0a06);
  draw.roundRect(x - 1.5, y - 1.5, w + 3, h + 3, r + 1.5, dis ? 0xff5a5248 : 0xff6e4512);
  if (dis) {
    draw.roundRectGradV(x, y, w, h, r, 0xff5a544e, 0xff3a3532);
    draw.strokeRoundRect(x, y, w, h, r, 1.5, 0xff8a8278);
  } else if (style === 'gold') {
    draw.roundRectGradV(x, y, w, h, r, 0xffffe9a8, 0xffe0b24a);
    draw.strokeRoundRect(x, y, w, h, r, 2, 0xfffff1c8);
  } else if (style === 'ghost') {
    draw.roundRectGradV(x, y, w, h, r, 0xff3a302a, 0xff16110e);
    draw.strokeRoundRect(x, y, w, h, r, 1.8, 0xffc9962c);
  } else {
    draw.roundRectGradV(x, y, w, h, r, 0xffb42a20, 0xff7a120c);
    draw.strokeRoundRect(x, y, w, h, r, 2, 0xfff0c860);
  }
  const textCol = dis ? 0xffa8a098 : style === 'gold' ? 0xff5a2a00 : style === 'ghost' ? 0xfff6e7c0 : 0xfffff1c8;
  const stroke = style === 'gold' || dis ? 0 : 1;
  if (opts?.iconPic) {
    const ic = Math.min(26, h - 10);
    bank.drawPicInBox(opts.iconPic, x + 10, y + Math.round((h - ic) * 0.5), ic, ic, 'contain');
    draw.textFit(T(label), x + ic + 14, y + Math.round((h - px) * 0.5) - 1, w - ic - 22, px, textCol, stroke, 'center');
  } else {
    draw.textFit(T(label), x + 8, y + Math.round((h - px) * 0.5) - 1, w - 16, px, textCol, stroke, 'center');
  }
}

/** 1:1 Android 1.4.2 qm-games.css / ss-games.css Top HUD Strip (.qmg-who + .qmg-title + .qmg-score). */
function drawQmgTopHud(
  pl: Game['players'][number] | undefined,
  game: Game,
  title: string,
  scoreLabel: string,
  scoreVal: string,
  clockFrac?: number,
  clockText?: string,
) {
  // Left player chip (.qmg-who)
  draw.roundRect(14, 12, 234, 46, 11, argb(214, 30, 16, 8));
  draw.strokeRoundRect(14, 12, 234, 46, 11, 1.8, 0xffc9962c);
  if (pl) {
    draw.circlePortrait(pl.character, 38, 35, 18, rgb(CHARACTERS[pl.character]?.color ?? 0xd84040, 255), 0xffe0b24a);
    draw.textFit(T(game.name(pl.id)), 64, 24, 174, 17, 0xffffe9b8, 1, 'left');
  }
  // Center Tang/Song lacquer title plaque (.qmg-title)
  const tw = 272;
  drawCnFrame(Math.round((SCREEN_W - tw) * 0.5), 10, tw, 50, { r: 12 });
  draw.textFit(T(title), Math.round((SCREEN_W - tw) * 0.5) + 12, 21, tw - 24, 23, 0xfffff1b8, 1, 'center');
  // Right score pill (.qmg-score)
  draw.roundRect(SCREEN_W - 248, 12, 234, 46, 11, argb(214, 30, 16, 8));
  draw.strokeRoundRect(SCREEN_W - 248, 12, 234, 46, 11, 1.8, 0xffc9962c);
  draw.text(T(scoreLabel), SCREEN_W - 236, 25, 14, 0xffffe9b8, 0);
  draw.textFit(T(scoreVal), SCREEN_W - 168, 20, 144, 22, 0xffffffff, 1, 'right');

  // Optional golden countdown bar directly under title (.qmg-clock)
  if (clockFrac !== undefined) {
    const cx = 290, cw = 380, cy = 70, ch = 22;
    draw.roundRect(cx, cy, cw, ch, 11, argb(210, 20, 10, 4));
    const fillW = Math.max(8, Math.round((cw - 4) * clamp(clockFrac, 0, 1)));
    draw.gradRectH(cx + 2, cy + 2, fillW, ch - 4, 0xffd0281a, 0xffffe27a, 12);
    draw.strokeRoundRect(cx, cy, cw, ch, 11, 1.6, 0xffe0b24a);
    if (clockText) draw.textCenter(T(clockText), SCREEN_W * 0.5, cy + 3, 13, 0xffffffff, 1);
  }
}

interface ExamQuestion {
  q: string;
  options: string[];
  note: string;
}
const examBankCache = new Map<string, ExamQuestion[]>();
function loadExamQuestion(tier: number, qIdx: number, set?: string): ExamQuestion {
  const key = `${set === 'qingming' ? 'qingming' : 'changan'}:${tier}`;
  let list = examBankCache.get(key);
  if (!list) {
    const raw = host.read_text(`maps/remake/${set === 'qingming' ? 'qingming' : 'changan'}/exam/tier${tier}.json`);
    if (raw) {
      try {
        list = JSON.parse(raw) as ExamQuestion[];
      } catch {
        list = [];
      }
    } else {
      list = [];
    }
    examBankCache.set(key, list);
  }
  if (list.length > 0) {
    return list[Math.abs(qIdx) % list.length];
  }
  return {
    q: `第 ${tier} 級科舉試題（請擇其一作答）`,
    options: ['文治武功，海納百川', '閉關鎖國，寸步難行', '捨本逐末，勞民傷財', '因循守舊，不思進取'],
    note: '盛唐氣象，以開放包容著稱。',
  };
}

function createCnExamModal(game: Game, ask: ExamAsk & { set?: string }, resolve: (v: number) => void): ModalView {
  // 1:1 Android 1.4.2 cn-exam.css + cn-exam.ts: Full 960x544 Imperial Hall + Examiner + Wide Xuan-Paper Scroll + Upright Incense!
  const pl = game.players[ask.p];
  const question = loadExamQuestion(ask.tier || 1, ask.q || 0, ask.set);
  const order = Array.isArray(ask.order) && ask.order.length === 4 ? ask.order : [0, 1, 2, 3];
  const offSet = new Set<number>(Array.isArray(ask.off) ? ask.off : []);
  const STEMS = ['甲', '乙', '丙', '丁'];
  let sel = Math.max(0, order.findIndex(orig => !offSet.has(orig)));
  const t0 = host.now();
  const limitMs = Math.max(8, ask.secs || 20) * 1000;
  let done = false;

  const isQmExam = ask.set === 'qingming';
  const examHallPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/hall.png') ? 'maps/remake/qingming/exam/hall.png' : 'maps/remake/changan/exam/hall.png';
  const examWhoPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/examiner.png') ? 'maps/remake/qingming/exam/examiner.png' : 'maps/remake/changan/exam/examiner.png';
  const examScrollPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/scroll-wide.png') ? 'maps/remake/qingming/exam/scroll-wide.png' : 'maps/remake/changan/exam/scroll-wide.png';
  bank.pic(examHallPic, false);
  bank.pic(examWhoPic, false);
  bank.pic(examScrollPic, false);
  bank.pic('maps/remake/changan/exam/cinnabar-oval.png', false);
  let pushedExamMusic = audio.pushMusicPath(isQmExam ? 'maps/remake/qingming/music/qm-exam.mp3' : 'maps/remake/changan/music/cn-exam.mp3');
  const popExamMusic = () => {
    if (pushedExamMusic) {
      pushedExamMusic = false;
      audio.popTheme();
    }
  };
  audio.ui('click');

  const commit = (bankIdx: number) => {
    if (done) return;
    done = true;
    popExamMusic();
    resolve(bankIdx);
  };

  // Full 960x544 scroll geometry (1:1 cn-exam.css scaled 1600x900 -> 960x544)
  const sx = 248, sy = 36, sw = 702, sh = 468;
  const paperX = sx + 98, paperY = sy + 86, paperW = sw - 196, paperH = sh - 172;
  const optX = paperX + 8, optW = paperW - 16, optY0 = paperY + 106, optH = 44, optGap = 6;

  return {
    blocksBoard: true,
    onDispose: popExamMusic,
    update(_dt, nowMs) {
      if (nowMs - t0 >= limitMs) {
        cnSound('boo');
        commit(-1);
        return;
      }
      if (input.dirY !== 0) {
        for (let tries = 0; tries < 4; tries++) {
          sel = (sel + input.dirY + 4) % 4;
          if (!offSet.has(order[sel])) {
            audio.ui('hover');
            break;
          }
        }
      }
      if (input.confirm) {
        const bankIdx = order[sel];
        if (!offSet.has(bankIdx)) {
          audio.ui('yes');
          commit(bankIdx);
        }
        return;
      }
      for (let i = 0; i < 4; i++) {
        if (input.hitTap(optX, optY0 + i * (optH + optGap), optW, optH)) {
          input.consumeTap();
          if (!offSet.has(order[i])) {
            sel = i;
            audio.ui('click');
            commit(order[i]);
          }
          return;
        }
      }
    },
    render(nowMs) {
      // Full-screen Imperial Hall background + dark atmospheric grade
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff140c08);
      bank.drawPicInBox(examHallPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(104, 16, 10, 6));

      // Top-left dark-gold status bar (.cne-status)
      const rankName = EXAM_RANKS[clamp((ask.run || 1) - 1, 0, EXAM_RANKS.length - 1)] ?? '白身';
      const tierName = EXAM_RANKS[clamp((ask.tier || 1) - 1, 0, EXAM_RANKS.length - 1)] ?? '進士';
      const statusTxt = `${pl ? T(game.name(pl.id)) : ''}・${rankName}・賞銀 ${money(ask.prize || 0)}`;
      const statW = Math.min(540, Math.max(290, texts.measure(statusTxt, 14, 0) + (ask.god ? 132 : 70)));
      draw.roundRect(12, 10, statW, 38, 10, argb(208, 30, 16, 8));
      draw.strokeRoundRect(12, 10, statW, 38, 10, 1.5, 0xffc9962c);
      if (pl) {
        draw.circlePortrait(pl.character, 31, 29, 14, rgb(CHARACTERS[pl.character]?.color ?? 0xd84040, 255), 0xffe0b24a);
      }
      draw.text(statusTxt, 52, 20, 14, 0xffffe9b8, 0);
      if (ask.god) {
        draw.textRight(`${T(ask.god)}相助`, 12 + statW - 12, 20, 13, 0xffffd34d, 0);
      }

      // Left full-height Examiner portrait (.cne-examiner)
      bank.drawPicInBox(examWhoPic, 4, 46, 252, 504, 'contain');

      // Right full-size Xuan-Paper Scroll (.cne-scroll)
      if (!bank.drawPicInBox(examScrollPic, sx, sy, sw, sh, 'stretch')) {
        drawCnCard(sx + 16, sy + 20, sw - 32, sh - 40, { r: 16 });
      }
      // Top scroll crimson-gold title tag (.cne-tag)
      const tagTxt = `貢 院 科 舉 ・ ${tierName} 題`;
      const tagW = Math.max(220, texts.measure(tagTxt, 17, 1) + 36);
      draw.roundRectGradV(sx + (sw - tagW) * 0.5, sy + 18, tagW, 34, 6, 0xffa3221a, 0xff6e0f0b);
      draw.strokeRoundRect(sx + (sw - tagW) * 0.5, sy + 18, tagW, 34, 6, 1.6, 0xffe0b24a);
      draw.textCenter(tagTxt, sx + sw * 0.5, sy + 24, 17, 0xffffe6b0, 1);

      // Question text directly on the Xuan-paper scroll
      draw.text(`${tierName}試題`, paperX + 10, paperY + 2, 13, 0xffb01e18, 0);
      draw.textWrap(T(question.q), paperX + 10, paperY + 22, paperW - 20, 19, 0xff1a1410, 6, 0, false, 3);
      draw.rect(paperX + 10, paperY + 96, paperW - 20, 1.2, argb(75, 160, 110, 60));

      // 4 Options (甲乙丙丁 crimson rings on Xuan paper, strikethrough on eliminated!)
      for (let i = 0; i < 4; i++) {
        const bankIdx = order[i];
        const eliminated = offSet.has(bankIdx);
        const ry = optY0 + i * (optH + optGap);
        const isSel = i === sel && !eliminated;
        if (isSel) {
          draw.roundRect(optX, ry, optW, optH, 10, argb(36, 176, 30, 24));
          draw.strokeRoundRect(optX, ry, optW, optH, 10, 1.8, 0xffb01e18);
        }
        // Cinnabar circle stem (.cne-opt i)
        const stemCx = optX + 24, stemCy = ry + optH * 0.5;
        draw.strokeEllipse(stemCx, stemCy, 15, 15, 2, eliminated ? argb(100, 176, 30, 24) : 0xffb01e18, 18);
        draw.textCenter(STEMS[i], stemCx, stemCy - 10, 16, eliminated ? argb(110, 176, 30, 24) : 0xffb01e18, 0);

        const optTxt = T(question.options[bankIdx] ?? '');
        draw.textFit(optTxt, optX + 50, ry + 11, optW - 62, 18, eliminated ? argb(105, 42, 24, 12) : 0xff1a1410, 0, 'left');
        if (eliminated) {
          const strikeW = Math.min(optW - 64, Math.max(48, texts.measure(optTxt, 18, 0) + 12));
          draw.rect(optX + 46, ry + optH * 0.5 - 1.5, strikeW, 3, 0xffb01e18);
        }
      }

      // Burning upright incense bowl & ember at bottom-right (.cne-incense)
      const remSec = Math.max(0, Math.ceil((limitMs - (nowMs - t0)) / 1000));
      const frac = clamp(1 - (nowMs - t0) / limitMs, 0, 1);
      const icx = SCREEN_W - 62, ibaseY = SCREEN_H - 42;
      const stickH = Math.max(6, Math.round(68 * frac));
      draw.rect(icx - 2, ibaseY - 22 - stickH, 4, stickH, 0xffb9a98a);
      draw.circle(icx, ibaseY - 22 - stickH, 4, remSec <= 5 ? 0xffff3820 : 0xffff7a28);
      // Gentle rising smoke wisp
      const smk = ((nowMs * 0.0008) % 1);
      draw.circle(icx + Math.sin(nowMs * 0.003) * 5, ibaseY - 28 - stickH - smk * 26, 5 + smk * 6, argb(Math.round((1 - smk) * 110), 240, 240, 236));
      // Bronze incense bowl
      draw.roundRectGradV(icx - 26, ibaseY - 22, 52, 22, 10, 0xffc8963c, 0xff6e4618);
      draw.fillEllipse(icx, ibaseY - 22, 26, 5, 0xff8a5a22, 16);
      draw.textCenter(`剩 ${remSec} 秒`, icx, ibaseY + 6, 13, remSec <= 5 ? 0xffff6a5a : 0xffffe9b8, 1);
    },
  };
}

function createCnCockModal(game: Game, ask: CockAsk, resolve: (ans: unknown) => void): ModalView {
  // 1:1 Android 1.4.2 cn-cock.css + cn-cock.ts: Full 960x544 Tang Arena + 4 Xuan-Paper Rooster Cards + Tang Lacquer Chrome!
  const pl = game.players[ask.p];
  let typeIdx = 0;
  let usePoints = !ask.canCash && ask.canPoints;
  const picks: number[] = [0];
  let curRooster = 0;
  const roosterNames = ['赤冠將軍', '烏金劍', '白玉翎', '花斑虎'];

  bank.pic('maps/remake/changan/cock/arena.png', false);
  bank.pic('maps/remake/changan/cock/star.png', false);
  bank.pic('maps/remake/changan/cock/star-empty.png', false);
  bank.pic('maps/remake/changan/cock/token-coins.png', false);
  bank.pic('maps/remake/changan/cock/token-pts.png', false);
  for (let i = 1; i <= 4; i++) bank.pic(`maps/remake/changan/cock/r${i}-ready.png`, false);
  let pushedCockMusic = audio.pushMusicPath('maps/remake/changan/music/cn-cock.mp3');
  const popCockMusic = () => {
    if (pushedCockMusic) {
      pushedCockMusic = false;
      audio.popTheme();
    }
  };
  cnSound('crow');

  const curType = (): CockType => COCK_TYPES[typeIdx];
  const needPicks = () => COCK_PICKS[curType()];

  const syncPickLen = () => {
    while (picks.length > needPicks()) picks.pop();
    for (let r = 0; picks.length < needPicks() && r < 4; r++) {
      if (!picks.includes(r)) picks.push(r);
    }
  };

  const toggleRooster = (r: number) => {
    const idx = picks.indexOf(r);
    if (idx >= 0) {
      if (picks.length > 1) picks.splice(idx, 1);
    } else {
      if (picks.length >= needPicks()) picks.shift();
      picks.push(r);
    }
    audio.ui('click');
  };

  // Full 960x544 layout (1:1 cn-cock.css scaled 1600x900 -> 960x544)
  const cardW = 198, cardH = 240, cardGap = 16;
  const cardsX0 = Math.round((SCREEN_W - (4 * cardW + 3 * cardGap)) * 0.5);
  const cardsY = 96;
  const typeW = 120, typeH = 38, typeGap = 10;
  const typesX0 = Math.round((SCREEN_W - (COCK_TYPES.length * typeW + (COCK_TYPES.length - 1) * typeGap)) * 0.5);
  const typesY = 352;
  const stakeY = 406, stakeW = 186, stakeH = 38;
  const footY = 468, footH = 54;

  return {
    blocksBoard: true,
    update() {
      if (input.pressed & BTN.L) {
        typeIdx = (typeIdx + COCK_TYPES.length - 1) % COCK_TYPES.length;
        syncPickLen();
        audio.ui('hover');
      }
      if (input.pressed & BTN.R) {
        typeIdx = (typeIdx + 1) % COCK_TYPES.length;
        syncPickLen();
        audio.ui('hover');
      }
      if (input.pressed & BTN.TRIANGLE && ask.canCash && ask.canPoints) {
        usePoints = !usePoints;
        audio.ui('click');
      }
      if (input.dirX !== 0) {
        curRooster = (curRooster + input.dirX + 4) % 4;
        audio.ui('hover');
      }
      if (input.pressed & BTN.SQUARE) {
        toggleRooster(curRooster);
        return;
      }
      if (input.confirm) {
        syncPickLen();
        const odds = cockOdds(ask.stars, ask.pairs, curType(), picks);
        if (odds > 0 && (usePoints ? ask.canPoints : ask.canCash)) {
          cnSound('coins');
          resolve({ type: curType(), picks: [...picks], stake: usePoints ? 'points' : 'cash' });
        } else {
          audio.ui('error');
        }
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(null);
        return;
      }
      if (!input.tapped) return;
      for (let i = 0; i < 4; i++) {
        if (input.hitTap(cardsX0 + i * (cardW + cardGap), cardsY, cardW, cardH)) {
          input.consumeTap();
          curRooster = i;
          toggleRooster(i);
          return;
        }
      }
      for (let i = 0; i < COCK_TYPES.length; i++) {
        if (input.hitTap(typesX0 + i * (typeW + typeGap), typesY, typeW, typeH)) {
          input.consumeTap();
          typeIdx = i;
          syncPickLen();
          audio.ui('click');
          return;
        }
      }
      if (ask.canCash && input.hitTap(SCREEN_W * 0.5 - stakeW - 8, stakeY, stakeW, stakeH)) {
        input.consumeTap();
        usePoints = false;
        audio.ui('click');
        return;
      }
      if (ask.canPoints && input.hitTap(SCREEN_W * 0.5 + 8, stakeY, stakeW, stakeH)) {
        input.consumeTap();
        usePoints = true;
        audio.ui('click');
        return;
      }
      if (input.hitTap(SCREEN_W - 356, footY, 184, footH)) {
        input.consumeTap();
        syncPickLen();
        const odds = cockOdds(ask.stars, ask.pairs, curType(), picks);
        if (odds > 0 && (usePoints ? ask.canPoints : ask.canCash)) {
          cnSound('coins');
          popCockMusic();
          resolve({ type: curType(), picks: [...picks], stake: usePoints ? 'points' : 'cash' });
        } else {
          audio.ui('error');
        }
        return;
      }
      if (input.hitTap(SCREEN_W - 158, footY, 132, footH)) {
        input.consumeTap();
        audio.ui('no');
        popCockMusic();
        resolve(null);
      }
    },
    render() {
      // Full-screen Arena + Warm Vignette
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1b120c);
      bank.drawPicInBox('maps/remake/changan/cock/arena.png', 0, 0, SCREEN_W, SCREEN_H, 'cover');
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(122, 24, 10, 6));

      // Top-left status Tang frame + Top-center 「鬥 雞 場」 Tang plaque (.cnk-status / .cnk-plaque)
      drawCnFrame(20, 14, 300, 40, { r: 10, diamonds: false });
      draw.textFit(
        `${pl ? T(game.name(pl.id)) : ''}・銀 ${Math.round(pl?.cash ?? 0).toLocaleString('en-US')}文・${pl?.points ?? 0}點`,
        30,
        25,
        280,
        13,
        0xffffe3a0,
        1,
        'center',
      );
      drawCnFrame(SCREEN_W * 0.5 - 110, 10, 220, 50, { r: 12 });
      draw.textCenter('鬥 雞 場', SCREEN_W * 0.5, 20, 26, 0xfffff1b8, 1);

      const p0 = ask.pairs[0] ?? [0, 1];
      const p1 = ask.pairs[1] ?? [2, 3];
      draw.textCenter(
        `首輪對陣：${p0[0] + 1}號 ${roosterNames[p0[0]]} VS ${p0[1] + 1}號 ${roosterNames[p0[1]]}　｜　${p1[0] + 1}號 ${roosterNames[p1[0]]} VS ${p1[1] + 1}號 ${roosterNames[p1[1]]}`,
        SCREEN_W * 0.5,
        69,
        13,
        0xfffff1cc,
        1,
      );

      // 4 Xuan-Paper Rooster Cards (.cnk-card)
      for (let i = 0; i < 4; i++) {
        const cx = cardsX0 + i * (cardW + cardGap);
        const pIdx = picks.indexOf(i);
        const on = pIdx >= 0;
        const cy = cardsY - (on ? 6 : 0);
        drawCnCard(cx, cy, cardW, cardH, { selected: on, focused: i === curRooster, r: 12 });

        // Top-left crimson number seal (.cnk-no)
        draw.circle(cx + 28, cy + 26, 17, 0xff9e1b14);
        draw.strokeEllipse(cx + 28, cy + 26, 17, 17, 1.5, 0xffe0b24a, 18);
        draw.textCenter(String(i + 1), cx + 28, cy + 16, 18, 0xffffe7a8, 0, false);

        // Top-right green picked badge (.cnk-pick)
        if (on) {
          draw.roundRectGradV(cx + cardW - 76, cy + 12, 64, 24, 12, 0xff3d9a3d, 0xff1f5f1f);
          draw.strokeRoundRect(cx + cardW - 76, cy + 12, 64, 24, 12, 1.4, 0xffd6f5c0);
          draw.textCenter(needPicks() > 1 ? `第${pIdx + 1}位` : '已選', cx + cardW - 44, cy + 16, 13, 0xffffffff, 0);
        }

        bank.drawPicInBox(`maps/remake/changan/cock/r${i + 1}-ready.png`, cx + 38, cy + 36, 122, 108, 'contain');
        draw.textCenter(roosterNames[i], cx + cardW * 0.5, cy + 148, 19, 0xff7a1a10, 0);

        const st = clamp(ask.stars[i] ?? 3, 1, 5);
        for (let s = 0; s < 5; s++) {
          const sx2 = cx + 44 + s * 22;
          if (!bank.drawPicInBox(`maps/remake/changan/cock/${s < st ? 'star' : 'star-empty'}.png`, sx2, cy + 176, 20, 20, 'contain')) {
            draw.textCenter(s < st ? '★' : '☆', sx2 + 10, cy + 178, 14, 0xffd4961a, 0);
          }
        }
        const singleOdds = cockOdds(ask.stars, ask.pairs, 'win', [i]);
        draw.textCenter(`獨贏約 ${singleOdds.toFixed(1)} 倍`, cx + cardW * 0.5, cy + 206, 13, 0xff7a5530, 0);
      }

      // 5 Tang Lacquer Bet-Type Buttons (.cnk-types)
      for (let i = 0; i < COCK_TYPES.length; i++) {
        const k = COCK_TYPES[i];
        drawCnBtn(typesX0 + i * (typeW + typeGap), typesY, typeW, typeH, `${COCK_NAMES[k]}(選${COCK_PICKS[k]})`, i === typeIdx ? 'gold' : 'red', { px: 13 });
      }

      // Stake Toggle Buttons (.cnk-stake) with real token-coins / token-pts PNGs!
      drawCnBtn(SCREEN_W * 0.5 - stakeW - 8, stakeY, stakeW, stakeH, `押 ${Math.round(ask.cash).toLocaleString('en-US')} 文`, !usePoints ? 'gold' : 'ghost', {
        px: 14,
        disabled: !ask.canCash,
        iconPic: 'maps/remake/changan/cock/token-coins.png',
      });
      drawCnBtn(SCREEN_W * 0.5 + 8, stakeY, stakeW, stakeH, `押 ${ask.points} 點券`, usePoints ? 'gold' : 'ghost', {
        px: 14,
        disabled: !ask.canPoints,
        iconPic: 'maps/remake/changan/cock/token-pts.png',
      });

      // Bottom Odds Lacquer Bar + 下注開打 + 不賭 (.cnk-foot)
      const odds = cockOdds(ask.stars, ask.pairs, curType(), picks);
      const payoutTxt = usePoints ? `${Math.round(ask.points * odds)} 點券` : `${Math.round(ask.cash * odds).toLocaleString('en-US')} 文`;
      const canBet = odds > 0 && (usePoints ? ask.canPoints : ask.canCash);
      drawCnFrame(26, footY + 3, 558, footH - 6, { r: 10 });
      draw.textFit(
        odds > 0
          ? `${COCK_NAMES[curType()]}・賠率 ${odds.toFixed(1)} 倍・猜中返還 ${payoutTxt}`
          : '同一半區的兩隻不會同時進決賽，請改選其他雄雞',
        38,
        footY + 17,
        534,
        16,
        odds > 0 ? 0xffffe3a0 : 0xffffa090,
        1,
        'center',
      );
      drawCnBtn(SCREEN_W - 356, footY, 184, footH, '下注開打', 'gold', { px: 19, disabled: !canBet });
      drawCnBtn(SCREEN_W - 158, footY, 132, footH, '不賭', 'ghost', { px: 18 });
    },
    onDispose: popCockMusic,
  };
}

function createCnDiceBetModal(game: Game, ask: DiceBetAsk, resolve: (ans: number) => void): ModalView {
  // 1:1 Android 1.4.2 cn-dice.css + cn-dice.ts: Full 960x544 Hall + Left Dealer + Center Tray/Cup + Right Stacked Big/Small Tiles!
  const pl = game.players[ask.p];
  const isQm = game.settings.mapId === 111;
  const hallPic = isQm ? 'maps/remake/qingming/dice/hall.png' : 'maps/remake/changan/dice/hall.png';
  const dealerPic = isQm ? 'maps/remake/qingming/dice/dealer.png' : 'maps/remake/changan/dice/dealer.png';
  bank.pic(hallPic, false);
  bank.pic(dealerPic, false);
  bank.pic('maps/remake/changan/dice/tray.png', false);
  bank.pic('maps/remake/changan/dice/cup.png', false);
  bank.pic('maps/remake/changan/dice/tile-big.png', false);
  bank.pic('maps/remake/changan/dice/tile-small.png', false);
  let pushedDiceMusic = audio.pushMusicPath('maps/remake/changan/music/cn-dice.mp3');
  const popDiceMusic = () => {
    if (pushedDiceMusic) {
      pushedDiceMusic = false;
      audio.popTheme();
    }
  };
  cnSound('hall');

  let sel = 1; // 1 = 大, 0 = 小
  const t0 = host.now();
  const limitMs = 8000;
  let done = false;
  const commit = (v: number) => {
    if (done) return;
    done = true;
    cnSound('coins');
    popDiceMusic();
    resolve(v);
  };
  const tileX = 748, tileSz = 148;
  const bigY = 176, smallY = 346;

  return {
    blocksBoard: true,
    onDispose: popDiceMusic,
    update(_dt, nowMs) {
      if (nowMs - t0 >= limitMs) {
        commit(sel);
        return;
      }
      if (input.dirX !== 0 || input.dirY !== 0) {
        sel = sel ? 0 : 1;
        audio.ui('hover');
      }
      if (input.confirm) {
        commit(sel);
        return;
      }
      if (input.hitTap(tileX, bigY, tileSz, tileSz)) {
        input.consumeTap();
        commit(1);
        return;
      }
      if (input.hitTap(tileX, smallY, tileSz, tileSz)) {
        input.consumeTap();
        commit(0);
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff140c08);
      bank.drawPicInBox(hallPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(76, 20, 8, 4));

      // Top-left status + Top-center plaque (.cnd-status / .cnd-plaque)
      drawCnFrame(20, 14, 300, 40, { r: 10, diamonds: false });
      draw.textFit(
        `${pl ? T(game.name(pl.id)) : ''}・銀 ${Math.round(pl?.cash ?? 0).toLocaleString('en-US')} 文`,
        30,
        25,
        280,
        14,
        0xffffe3a0,
        1,
        'center',
      );
      const hallName = T(ask.name || (isQm ? '瓦舍勾欄' : '博戲坊')).split('').join(' ');
      drawCnFrame(SCREEN_W * 0.5 - 120, 10, 240, 50, { r: 12 });
      draw.textCenter(hallName, SCREEN_W * 0.5, 21, 24, 0xfffff1b8, 1);

      // Left tall Dealer (.cnd-dealer)
      bank.drawPicInBox(dealerPic, 12, 96, 236, 456, 'contain');

      // Top-middle Dealer speech frame (.cnd-say)
      drawCnFrame(258, 84, 466, 86, { r: 12 });
      draw.textCenter(`莊家 ${T(game.name(ask.owner))}：三骰猜大小，請落注！`, 491, 98, 16, 0xfffff1cc, 1);
      draw.textCenter(
        `猜中贏 ${Math.round(ask.win).toLocaleString('en-US')} 文　｜　猜錯賠 ${Math.round(ask.lose).toLocaleString('en-US')} 文`,
        491,
        130,
        15,
        0xffffd872,
        1,
      );

      // Center wooden tray & shaking dice cup (.cnd-table)
      const sway = Math.sin(nowMs * 0.008) * 4;
      bank.drawPicInBox('maps/remake/changan/dice/tray.png', 348, 250, 290, 206, 'contain');
      bank.drawPicInBox('maps/remake/changan/dice/cup.png', 402 + sway, 198, 182, 182, 'contain');

      // Right stacked Big / Small carved tiles (.cnd-bets)
      const tiles: [number, string, string, string, number][] = [
        [1, 'maps/remake/changan/dice/tile-big.png', '大', '11 ~ 18 點', bigY],
        [0, 'maps/remake/changan/dice/tile-small.png', '小', '3 ~ 10 點', smallY],
      ];
      for (const [val, pic, bigCh, sub, ty] of tiles) {
        const foc = sel === val;
        if (foc) draw.softGlowCircle(tileX + tileSz * 0.5, ty + tileSz * 0.5, tileSz * 0.68, 0xffd34a, 185, true);
        if (!bank.drawPicInBox(pic, tileX, ty, tileSz, tileSz, 'contain')) {
          drawCnFrame(tileX + 8, ty + 8, tileSz - 16, tileSz - 16, { r: 16, diamonds: false });
        }
        draw.textCenter(bigCh, tileX + tileSz * 0.5, ty + 34, 52, 0xfffff7d0, 2);
        draw.textCenter(sub, tileX + tileSz * 0.5, ty + tileSz - 10, 14, 0xffffe7b0, 1);
      }

      // Bottom countdown lacquer bar (.cnd-timer)
      const rem = Math.max(0, Math.ceil((limitMs - (nowMs - t0)) / 1000));
      drawCnFrame(320, 474, 346, 46, { r: 10 });
      draw.textCenter(`點擊「大」或「小」落注（${rem} 秒）`, 493, 488, 15, rem <= 3 ? 0xffff8878 : 0xffffe3a0, 1);
    },
  };
}

function createCnPostModal(game: Game, ask: Record<string, unknown>, resolve: (node: number) => void): ModalView {
  // 1:1 Android 1.4.2 cn-post.css: Full 960x544 Post Yard + Station Master + Xuan-Paper Map & Cards + Tang Lacquer Buttons!
  interface PostDest { key: string; node: number; name: string; text: string }
  const pl = game.players[Number(ask.p ?? 0)];
  const at = String(ask.at ?? 'post-c');
  const fare = Number(ask.fare ?? 0);
  const can = Boolean(ask.can);
  const dests = (Array.isArray(ask.dests) ? ask.dests : []) as PostDest[];
  const POST_NAME: Record<string, string> = { 'post-w': '臨皋驛', 'post-c': '都亭驛', 'post-e': '長樂驛' };
  const POST_AT: Record<string, [number, number]> = { 'post-w': [295, 497], 'post-c': [1155, 694], 'post-e': [1705, 295] };

  bank.pic('maps/remake/changan/post/yard.png', false);
  bank.pic('maps/remake/changan/post/station-master.png', false);
  bank.pic('maps/remake/changan/post/map.png', false);
  bank.pic('maps/remake/changan/post/pin.png', false);
  bank.pic('maps/remake/changan/post/station-gate.png', false);
  bank.pic('maps/remake/changan/post/ride-icon.png', false);

  let sel = 0;
  const rx = 258, rw = 680;
  const dW = 326, dH = 148, dY = 304;

  return {
    blocksBoard: true,
    update() {
      if (input.dirX !== 0 && dests.length > 0) {
        sel = (sel + input.dirX + dests.length) % dests.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        if (can && dests[sel]) {
          cnSound('whoosh');
          resolve(dests[sel].node);
        } else {
          audio.ui('no');
          resolve(0);
        }
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(0);
        return;
      }
      if (!input.tapped) return;
      for (let i = 0; i < dests.length; i++) {
        if (input.hitTap(rx + i * (dW + 24), dY, dW, dH)) {
          input.consumeTap();
          sel = i;
          if (can) {
            cnSound('whoosh');
            resolve(dests[i].node);
          } else {
            audio.ui('error');
          }
          return;
        }
      }
      if (input.hitTap(SCREEN_W - 364, 474, 152, 48)) {
        input.consumeTap();
        audio.ui('no');
        resolve(0);
        return;
      }
      if (input.hitTap(SCREEN_W - 196, 474, 172, 48)) {
        input.consumeTap();
        if (can && dests[sel]) {
          cnSound('whoosh');
          resolve(dests[sel].node);
        } else {
          audio.ui('error');
        }
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff140c08);
      bank.drawPicInBox('maps/remake/changan/post/yard.png', 0, 0, SCREEN_W, SCREEN_H, 'cover');
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(92, 22, 12, 8));

      // Top lacquer plaque + station master on left
      drawCnFrame(SCREEN_W * 0.5 - 150, 10, 300, 48, { r: 12 });
      draw.textCenter(`${POST_NAME[at] ?? '長安驛站'}・驛站快馬`, SCREEN_W * 0.5, 22, 22, 0xfffff1b8, 1);
      bank.drawPicInBox('maps/remake/changan/post/station-master.png', 6, 78, 242, 466, 'contain');

      // Station master speech Xuan-paper card
      drawCnCard(rx, 74, rw, 66, { r: 12 });
      const words = can
        ? `客官辛苦！要換匹快馬嗎？到別處驛站一趟 ${Math.round(fare).toLocaleString('en-US')} 文，馬上就到！`
        : `客官，快馬一趟要 ${Math.round(fare).toLocaleString('en-US')} 文，盤纏不夠，下回再來吧。`;
      draw.textWrap(T(words), rx + 18, 86, rw - 36, 15, 0xff3b1e08, 5, 0, false, 2);

      // Post route map with gold frame & 3 station pins
      const my = 152, mh = 138;
      draw.roundRect(rx, my, rw, mh, 12, 0xff3b2a18);
      draw.pushClip(rx + 2, my + 2, rw - 4, mh - 4);
      bank.drawPicInBox('maps/remake/changan/post/map.png', rx + 2, my + 2, rw - 4, mh - 4, 'cover');
      for (const k of ['post-w', 'post-c', 'post-e']) {
        const [px0, py0] = POST_AT[k];
        const px = rx + (px0 / 2000) * rw;
        const py = my + (py0 / 959) * mh;
        bank.drawPicInBox('maps/remake/changan/post/pin.png', px - 14, py - 28, 28, 32, 'contain');
        if (k === at) {
          draw.roundRect(px - 30, py + 2, 60, 18, 9, 0xffb82018);
          draw.textCenter('你在這裡', px, py + 4, 11, 0xffffffff, 0);
        }
      }
      draw.popClip();
      draw.strokeRoundRect(rx, my, rw, mh, 12, 2.2, 0xffe0b24a);

      // 2 Xuan-paper destination cards
      dests.forEach((d, i) => {
        const cx = rx + i * (dW + 24);
        const foc = i === sel;
        drawCnCard(cx, dY, dW, dH, { selected: can && foc, r: 12 });
        bank.drawPicInBox('maps/remake/changan/post/station-gate.png', cx + 12, dY + 18, 96, 108, 'contain');
        draw.text(T(d.name), cx + 116, dY + 22, 20, 0xff8a1812, 0);
        draw.textWrap(T(d.text), cx + 116, dY + 54, dW - 130, 14, 0xff4a2a10, 5, 0, false, 3);
      });

      // Bottom Tang Lacquer Buttons (ZERO Vita icon tags!)
      drawCnBtn(SCREEN_W - 364, 474, 152, 48, '不騎了', 'ghost', { px: 17 });
      drawCnBtn(SCREEN_W - 196, 474, 172, 48, '騎快馬', 'gold', { px: 18, disabled: !can, iconPic: 'maps/remake/changan/post/ride-icon.png' });
    },
  };
}

// Shared human-play dedupe & 1:1 Android .qmg-intro / .qmg-banner / starburst helpers for all 8 Qingming & Shengshi action minigames!
let lastHumanMiniKey = '';
let lastHumanMiniAt = 0;
function markHumanMiniPlayed(key: string) {
  lastHumanMiniKey = key;
  lastHumanMiniAt = host.now();
}
function consumeHumanMiniPlayed(key: string): boolean {
  if (lastHumanMiniKey === key && host.now() - lastHumanMiniAt < 4000) {
    lastHumanMiniKey = '';
    return true;
  }
  return false;
}

/** 1:1 qm-games.css / ss-games.css .qmg-intro rules card with 5-second auto-start bar & tap-to-begin! */
function drawQmgIntro(title: string, subtitle: string, rules: string[], leftFrac: number, seaTheme = false) {
  draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(156, 12, 8, 6));
  const w = 580, h = 292;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5);
  if (seaTheme) {
    draw.roundRectGradV(x, y, w, h, 18, 0xfffdf5e4, 0xfff0dfbe);
    draw.strokeRoundRect(x, y, w, h, 18, 3, 0xffc6943c);
    draw.strokeRoundRect(x + 5, y + 5, w - 10, h - 10, 14, 1.2, argb(135, 168, 122, 48));
    draw.roundRectGradV(x + w * 0.5 - 128, y - 22, 256, 44, 22, 0xff1f4f82, 0xff102c4d);
    draw.strokeRoundRect(x + w * 0.5 - 128, y - 22, 256, 44, 22, 2.2, 0xffe6ba58);
    draw.textCenter(T(title), x + w * 0.5, y - 10, 22, 0xfffff2c6, 1);
  } else {
    drawCnCard(x, y, w, h, { r: 16 });
    drawCnFrame(x + w * 0.5 - 128, y - 22, 256, 44, { r: 10 });
    draw.textCenter(T(title), x + w * 0.5, y - 10, 22, 0xffffe3a0, 1);
  }
  draw.textCenter(T(subtitle), x + w * 0.5, y + 36, 17, 0xff8a1e12, 0);
  rules.forEach((ln, i) => {
    draw.textFit(T(ln), x + 36, y + 72 + i * 32, w - 72, 16, 0xff3b1e08, 0, 'center');
  });
  // Auto-start countdown bar + Start button
  const bx = x + 64, bw = w - 128, by = y + h - 94;
  draw.roundRect(bx, by, bw, 10, 5, 0xffd8c298);
  const fw = Math.max(4, Math.round(bw * clamp(leftFrac, 0, 1)));
  draw.gradRectH(bx, by, fw, 10, seaTheme ? 0xff2266b4 : 0xffb82018, 0xfff0b238);
  const btnW = 204, btnH = 48, btnX = Math.round(x + (w - btnW) * 0.5), btnY = y + h - 68;
  drawCnBtn(btnX, btnY, btnW, btnH, '開始挑戰', 'gold', { px: 20 });
}

/** 1:1 qm-games.css .qmg-banner end stamp verdict! */
function drawQmgBanner(good: boolean, mainTxt: string, subTxt: string, prog: number) {
  const u = clamp(prog / 0.28, 0, 1);
  const sc = u < 0.7 ? 1.5 - (u / 0.7) * 0.56 : 0.94 + ((u - 0.7) / 0.3) * 0.06;
  const w = Math.round(520 * sc);
  const h = Math.round(134 * sc);
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5);
  draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(108, 10, 6, 4));
  if (good) {
    drawCnFrame(x, y, w, h, { r: 16 });
  } else {
    draw.roundRectGradV(x, y, w, h, 16, 0xff465062, 0xff202632);
    draw.strokeRoundRect(x, y, w, h, 16, 2.8, 0xff9aa8be);
  }
  draw.textFit(T(mainTxt), x + 20, y + Math.round(h * 0.2), w - 40, 28, good ? 0xfffff280 : 0xffffc0b8, 1, 'center');
  if (subTxt) {
    draw.textFit(T(subTxt), x + 20, y + Math.round(h * 0.6), w - 40, 17, good ? 0xffffe6a8 : 0xffc8d4e6, 1, 'center');
  }
}

/** Radial 12-spike comic starburst for Tiger/Wrestle/Shell hit feedback! */
function drawStarburst(cx: number, cy: number, r: number, colOuter: number, colInner: number, rot = 0) {
  const spikes = 12;
  for (let i = 0; i < spikes; i++) {
    const a0 = rot + (i * Math.PI * 2) / spikes;
    const aMid = a0 + Math.PI / spikes;
    const a1 = a0 + (Math.PI * 2) / spikes;
    draw.fillTri(
      cx, cy,
      cx + Math.cos(a0) * r, cy + Math.sin(a0) * r,
      cx + Math.cos(aMid) * (r * 0.48), cy + Math.sin(aMid) * (r * 0.48),
      colOuter,
    );
    draw.fillTri(
      cx, cy,
      cx + Math.cos(aMid) * (r * 0.48), cy + Math.sin(aMid) * (r * 0.48),
      cx + Math.cos(a1) * r, cy + Math.sin(a1) * r,
      colOuter,
    );
  }
  draw.circle(cx, cy, r * 0.44, colInner);
}

// ===========================================================================
// 4. 111 清明上河 (4 Liangshan Mini-Games — Full 960x544 1:1 qm-games.css!)
// ===========================================================================
function createQmMiniModal(game: Game, ask: Record<string, unknown>, resolve: (ans: unknown) => void): ModalView {
  const t = String(ask.t);
  const pl = game.players[Number(ask.p ?? 0)];
  const charId = pl?.character ?? 0;

  // ------------------------------------------------------------------ 4A. 十字坡 孫二娘鬼手 (1:1 qm-games.ts:645-789!)
  if (t === 'qm-shell') {
    const bowls = (Array.isArray(ask.bowls) && ask.bowls.length > 0 ? ask.bowls : [3, 4, 5, 6, 7]) as number[];
    const per = Number(ask.per ?? 20);
    const SHELL_SWAPS = [4, 5, 6, 10, 12];
    const SHELL_MS = [520, 460, 400, 260, 210];
    const SHELL_PICK_SECS = 8;
    bank.pic('maps/remake/qingming/games/shell-wide.png', false);
    bank.pic('maps/remake/qingming/games/shell-bowl.png', false);
    let pushedShellMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-slot.mp3');
    const popShellMusic = () => { if (pushedShellMusic) { pushedShellMusic = false; audio.popTheme(); } };

    let introUntil = host.now() + 5000;
    let inIntro = true;
    let round = 0;
    let cleared = 0;
    let phase: 'show' | 'shuffle' | 'pick' | 'reveal' | 'banner' = 'show';
    let phaseT = host.now();
    let order: number[] = [];
    let sel = 0;
    let pickedSlot = -1;
    let timedOut = false;
    let activePairs: [number, number][] = [];
    let swapsLeft = 0;
    let swapStart = 0;
    let swapDur = 450;
    let msg = '盯緊沒下蒙汗藥的清水碗！';
    let hitFx: { x: number; y: number; born: number; txt: string } | null = null;
    let dizzyStart = 0;
    let bannerGood = false;
    let bannerMain = '';
    let bannerSub = '';

    const startSwap = (nowMs: number) => {
      const n = order.length;
      const twoPairs = round >= 3 && n >= 4;
      const slots = Array.from({ length: n }, (_, i) => i);
      const pickPair = (): [number, number] => {
        const a = slots.splice(Math.floor(Math.random() * slots.length), 1)[0];
        const b = slots.splice(Math.floor(Math.random() * slots.length), 1)[0];
        return [a, b];
      };
      activePairs = twoPairs ? [pickPair(), pickPair()] : [pickPair()];
      swapStart = nowMs;
      swapDur = SHELL_MS[Math.min(round, SHELL_MS.length - 1)];
      cnSound('kick'); // Matches upstream qm-games.ts:722!
    };

    const startRound = (r: number, nowMs: number) => {
      round = r;
      const n = bowls[r] ?? 5;
      order = Array.from({ length: n }, (_, i) => i);
      const initSlot = Math.floor(Math.random() * n);
      [order[0], order[initSlot]] = [order[initSlot], order[0]];
      sel = initSlot;
      pickedSlot = -1;
      timedOut = false;
      activePairs = [];
      phase = 'show';
      phaseT = nowMs;
      msg = `第 ${r + 1}/${bowls.length} 局（${n} 碗）：記住金色標記的清水碗！`;
    };

    const enterBanner = (good: boolean, main: string, sub: string, nowMs: number) => {
      phase = 'banner';
      phaseT = nowMs;
      bannerGood = good;
      bannerMain = main;
      bannerSub = sub;
      cnSound(good ? 'cheer' : 'boo');
      if (good) cnSound('coins');
    };

    const slotX = (slot: number, n: number) => {
      const span = SCREEN_W - 220;
      return 110 + (n <= 1 ? span * 0.5 : (slot / (n - 1)) * span);
    };
    const baseY = 408;

    const commitPick = (slot: number, nowMs: number) => {
      if (phase !== 'pick') return;
      pickedSlot = slot;
      phase = 'reveal';
      phaseT = nowMs;
      const bx = slotX(slot, order.length);
      if (order[slot] === 0) {
        cleared++;
        cnSound('coins');
        hitFx = { x: bx, y: baseY - 26, born: nowMs, txt: `+${per}` };
        msg = `好眼力！識破清水碗！+${per} 點券！`;
      } else {
        dizzyStart = nowMs;
        cnSound('ko');
        msg = '喝到蒙汗藥了… 天旋地轉！';
      }
    };

    return {
      blocksBoard: true,
      onDispose: popShellMusic,
      update(_dt, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            startRound(0, nowMs);
          }
          return;
        }
        if (phase === 'banner') {
          if (nowMs - phaseT >= 1450 || (nowMs - phaseT >= 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('qm-inn');
            resolve({ cleared });
          }
          return;
        }
        const n = order.length;
        if (phase === 'show' && nowMs - phaseT >= 1450) {
          phase = 'shuffle';
          swapsLeft = SHELL_SWAPS[Math.min(round, SHELL_SWAPS.length - 1)];
          msg = '孫二娘鬼手換碗中，盯緊！';
          startSwap(nowMs);
        } else if (phase === 'shuffle') {
          if (nowMs - swapStart >= swapDur) {
            for (const [a, b] of activePairs) {
              const tmp = order[a];
              order[a] = order[b];
              order[b] = tmp;
            }
            activePairs = [];
            swapsLeft--;
            if (swapsLeft > 0) startSwap(nowMs);
            else {
              phase = 'pick';
              phaseT = nowMs;
              msg = '點選沒下蒙汗藥的清水碗！';
            }
          }
        } else if (phase === 'pick') {
          if ((nowMs - phaseT) / 1000 >= SHELL_PICK_SECS) {
            // Reveal the safe bowl briefly before banner (matches qm-games.ts:782!)
            timedOut = true;
            pickedSlot = -1;
            phase = 'reveal';
            phaseT = nowMs;
            dizzyStart = nowMs;
            cnSound('boo');
            msg = '猶豫太久，清水碗就在這裡！';
            return;
          }
          if (input.dirX !== 0) {
            sel = (sel + input.dirX + n) % n;
            audio.ui('hover');
          }
          if (input.confirm) {
            commitPick(sel, nowMs);
            return;
          }
          for (let i = 0; i < n; i++) {
            const bx = slotX(i, n);
            if (input.hitTap(bx - 56, baseY - 62, 112, 116)) {
              input.consumeTap();
              sel = i;
              commitPick(i, nowMs);
              return;
            }
          }
        } else if (phase === 'reveal') {
          const revDur = !timedOut && order[pickedSlot] === 0 ? 900 : 1250;
          if (nowMs - phaseT >= revDur) {
            if (!timedOut && order[pickedSlot] === 0 && round + 1 < bowls.length) {
              startRound(round + 1, nowMs);
            } else {
              const fullClear = !timedOut && pickedSlot >= 0 && order[pickedSlot] === 0 && cleared >= bowls.length;
              enterBanner(
                fullClear,
                fullClear ? '五局全過！孫二娘甘拜下風！' : '中了蒙汗藥… 昏睡送醫',
                fullClear ? `共得 ${cleared * per + 20} 點券（含全通加獎 +20）` : `過關 ${cleared} 局・得 ${cleared * per} 點券・休養 2 天`,
                nowMs,
              );
            }
          }
        }
      },
      render(nowMs) {
        // Drugged dizzy shake + greenish veil when picking poison bowl (1:1 qm-games.ts:775)
        const dizzyEl = dizzyStart > 0 ? nowMs - dizzyStart : -1;
        const shX = dizzyEl >= 0 && dizzyEl < 650 ? Math.sin(dizzyEl * 0.06) * 12 * (1 - dizzyEl / 650) : 0;
        const shY = dizzyEl >= 0 && dizzyEl < 650 ? Math.cos(dizzyEl * 0.08) * 8 * (1 - dizzyEl / 650) : 0;
        const zoom = dizzyEl >= 0 && dizzyEl < 1200 ? 1 + 0.07 * Math.sin(Math.min(1, dizzyEl / 1200) * Math.PI) : 1;

        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0806);
        const bgW = Math.round(SCREEN_W * zoom), bgH = Math.round(SCREEN_H * zoom);
        const bgX = Math.round((SCREEN_W - bgW) * 0.5 + shX), bgY = Math.round((SCREEN_H - bgH) * 0.5 + shY);
        bank.drawPicInBox('maps/remake/qingming/games/shell-wide.png', bgX, bgY, bgW, bgH, 'cover');
        if (dizzyEl >= 0) {
          draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(88 * clamp(dizzyEl / 350, 0, 1)), 48, 128, 38));
        }

        if (inIntro) {
          drawQmgIntro(
            '十字坡・鬼手',
            '孫二娘開黑店，盯緊唯一沒下蒙汗藥的清水碗！',
            ['共 5 局（3 → 7 碗），每識破 1 局得 20 點券', '第 4 局起孫二娘會雙手同時換兩對碗！', '全過額外 +20 點券；喝錯或超時將送醫休養 2 天'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
          );
          return;
        }

        // Left-aligned HUD over doorway so Sun Erniang's face in top-center is 100% UNOBSTRUCTED (1:1 qm-games.css:197-199)!
        drawCnFrame(18, 14, 248, 42, { r: 10, diamonds: false });
        draw.textFit(`十字坡・第 ${round + 1}/${bowls.length} 局`, 28, 25, 228, 16, 0xffffe3a0, 1, 'left');
        drawCnFrame(SCREEN_W - 196, 14, 178, 42, { r: 10, diamonds: false });
        draw.textCenter(`點券 ${cleared * per}`, SCREEN_W - 107, 24, 17, 0xfffff280, 1);

        // Doorway left prompt & pick countdown
        draw.roundRect(18, 66, 294, 54, 10, argb(190, 22, 10, 4));
        draw.strokeRoundRect(18, 66, 294, 54, 10, 1.5, 0xffe0b24a);
        draw.textWrap(T(msg), 28, 74, 274, 14, 0xfffff1cc, 4, 0, false, 2);
        if (phase === 'pick') {
          const remFrac = clamp(1 - (nowMs - phaseT) / (SHELL_PICK_SECS * 1000), 0, 1);
          draw.roundRect(18, 126, 294, 18, 9, argb(200, 24, 12, 6));
          draw.gradRectH(20, 128, Math.max(6, Math.round(290 * remFrac)), 14, 0xffd0281a, 0xffffe27a);
          draw.textCenter(`限時 ${Math.max(0, SHELL_PICK_SECS - (nowMs - phaseT) / 1000).toFixed(1)} 秒`, 165, 128, 12, 0xffffffff, 1);
        }

        const n = order.length;
        const bw = Math.min(116, Math.floor((SCREEN_W - 120) / n));
        const bh = Math.round(bw * 0.86);
        const swapU = phase === 'shuffle' ? clamp((nowMs - swapStart) / Math.max(1, swapDur), 0, 1) : 0;
        const easeU = swapU < 0.5 ? 2 * swapU * swapU : 1 - Math.pow(-2 * swapU + 2, 2) / 2;

        for (let slot = 0; slot < n; slot++) {
          let bx = slotX(slot, n) + shX;
          let by = baseY + shY;
          // Staggered bowl drop-in at round start
          if (phase === 'show') {
            const du = clamp((nowMs - phaseT - slot * 55) / 260, 0, 1);
            by -= (1 - du) * 52;
          }
          if (phase === 'shuffle') {
            for (const [a, b] of activePairs) {
              if (slot === a || slot === b) {
                const other = slot === a ? b : a;
                const x0 = slotX(slot, n);
                const x1 = slotX(other, n);
                bx = x0 + (x1 - x0) * easeU + shX;
                const arc = Math.sin(easeU * Math.PI) * (slot === a ? -64 : 46);
                by = baseY + arc + shY;
              }
            }
          }
          const isSafe = order[slot] === 0;
          const showGold = (phase === 'show' || phase === 'reveal') && isSafe;
          const isPoisonPick = phase === 'reveal' && slot === pickedSlot && !isSafe;
          const isSel = phase === 'pick' && slot === sel;
          if (showGold) draw.softGlowCircle(bx, by, bw * 0.78, 0xffe858, 210, true);
          if (isPoisonPick) draw.softGlowCircle(bx, by, bw * 0.72, 0x58d840, 185, true);
          if (isSel) draw.strokeEllipse(bx, by + bh * 0.25, bw * 0.54, bh * 0.22, 3, 0xffffea55, 20);
          const bowlTint = isPoisonPick ? 0xff98f078 : 0xffffffff;
          if (!bank.drawPicInBox('maps/remake/qingming/games/shell-bowl.png', bx - bw * 0.5, by - bh * 0.5, bw, bh, 'contain', bowlTint)) {
            draw.roundRect(bx - bw * 0.45, by - bh * 0.4, bw * 0.9, bh * 0.8, 14, showGold ? 0xffffd84a : 0xff704224);
          }
          if (showGold) {
            // Bobbing golden downward pointer ▼ (1:1 qm-games.css:184, silky SDF!)
            const bob = Math.sin(nowMs * 0.012) * 5;
            draw.triIcon(bx, by - bh * 0.5 - 16 + bob, 22, 'down', 0xff4a2400);
            draw.triIcon(bx, by - bh * 0.5 - 16.5 + bob, 17, 'down', 0xffffea55);
          } else if (isPoisonPick) {
            draw.roundRect(bx - 32, by - bh * 0.5 - 26, 64, 24, 10, 0xff2e8a28);
            draw.textCenter('蒙汗藥', bx, by - bh * 0.5 - 22, 12, 0xffe0ff88, 0);
          }
        }

        if (hitFx && nowMs - hitFx.born < 650) {
          const hu = (nowMs - hitFx.born) / 650;
          drawStarburst(hitFx.x, hitFx.y, 44 * (0.5 + 0.6 * hu), argb(Math.round(230 * (1 - hu)), 255, 212, 56), argb(Math.round(240 * (1 - hu)), 255, 250, 200), hu * 0.5);
          draw.textCenter(hitFx.txt, hitFx.x, hitFx.y - 16 - hu * 36, 24, 0xfffff278, 1);
        }
        if (phase === 'banner') {
          drawQmgBanner(bannerGood, bannerMain, bannerSub, clamp((nowMs - phaseT) / 1450, 0, 1));
        }
      },
    };
  }

  // ------------------------------------------------------------------ 4B. 相撲擂台 戰燕青 (1:1 qm-games.ts:504-641!)
  if (t === 'qm-wrestle') {
    bank.pic('maps/remake/qingming/games/stage-wide.png', false);
    for (const p of ['ready', 'push', 'hit', 'down']) bank.pic(`maps/remake/qingming/games/chars/${charId}-${p}.png`, false);
    for (const p of ['ready', 'throw', 'hit', 'down', 'win']) bank.pic(`maps/remake/qingming/games/yanqing-${p}.png`, false);
    let pushedWrestleMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-wrestle.mp3');
    const popWrestleMusic = () => { if (pushedWrestleMusic) { pushedWrestleMusic = false; audio.popTheme(); } };

    let introUntil = host.now() + 5000;
    let inIntro = true;
    let t0 = host.now();
    let yanHp = 100;
    let youHp = 100;
    let dealt = 0;
    let strikeN = 0;
    let yanIdx = 0;
    let won = false;
    let phase: 'play' | 'banner' = 'play';
    let bannerAt = 0;
    let busyTill = 0;
    let aimAt = -1;
    let bands = bandsAt(0);
    let redLeft = redZone(Math.random, bands);
    let sweep = sweepSecs(0);
    let youPose: 'ready' | 'push' | 'hit' | 'down' = 'ready';
    let yanPose: 'ready' | 'throw' | 'hit' | 'down' | 'win' = 'ready';
    let actionKind: 'idle' | 'strike' | 'yanthrow' | 'yanwin' = 'idle';
    let actionAt = 0;
    let lastBand: Band = 'red';
    let shakeUntil = 0;
    let shakeAmp = 0;
    let bannerTxt = '滑塊進紅區時點擊畫面出手！';
    let fxFloat = '';
    let fxFloatSub = '';
    let fxFloatCol = 0xfffff6c0;
    let fxUntil = 0;
    let fxAt = 0;
    let fxBurstX = SCREEN_W * 0.5;
    let fxBurstR = 0;

    const BAND_LABEL: Record<Band, string> = { red: '正中紅區！', orange: '好推！', yellow: '推中了', miss: '擦到一下' };
    const BAND_COL: Record<Band, number> = { red: 0xffff5248, orange: 0xffffae38, yellow: 0xffffe868, miss: 0xffd0d8e4 };

    const startAim = (sec: number) => {
      aimAt = sec;
      bands = bandsAt(strikeN);
      redLeft = redZone(Math.random, bands);
      sweep = sweepSecs(strikeN);
    };

    const doStrike = (sec: number, nowMs: number) => {
      if (aimAt < 0 || phase !== 'play') return;
      const run = sec - aimAt;
      if (run < MIN_RUN) return;
      const pos = sliderAt(run, sweep);
      const b = bandAt(pos, redLeft, bands);
      const dmg = Math.min(yanHp, HIT_DAMAGE[b]);
      yanHp -= dmg;
      dealt += dmg;
      strikeN++;
      lastBand = b;
      aimAt = -1;
      busyTill = sec + STRIKE_RECOVER;
      youPose = 'push';
      yanPose = yanHp <= 0 ? 'down' : 'hit';
      actionKind = 'strike';
      actionAt = nowMs;
      cnSound('kick');
      if (dmg >= 34) cnSound('cheer');
      shakeAmp = b === 'red' ? 12 : 6;
      shakeUntil = nowMs + 280;
      fxFloat = `${BAND_LABEL[b]} -${HIT_DAMAGE[b]}%`;
      fxFloatSub = `+${dmg} 點券`;
      fxFloatCol = BAND_COL[b];
      fxAt = nowMs;
      fxUntil = nowMs + 950;
      fxBurstX = 560;
      fxBurstR = b === 'red' ? 92 : b === 'orange' ? 74 : 56;
      bannerTxt = `${fxFloat} (${fxFloatSub})`;
      if (yanHp <= 0) {
        won = true;
        phase = 'banner';
        bannerAt = nowMs + 850;
        cnSound('ko');
        bannerTxt = '打贏浪子燕青！獲得 100 點券！';
      }
    };

    const doYanThrow = (sec: number, nowMs: number, final: boolean) => {
      aimAt = -1;
      busyTill = sec + THROW_STUN;
      yanPose = final ? 'win' : 'throw';
      youPose = 'down';
      actionKind = final ? 'yanwin' : 'yanthrow';
      actionAt = nowMs;
      youHp = final ? 0 : Math.max(0, youHp - YAN_DAMAGE);
      cnSound('whoosh');
      cnSound(final ? 'ko' : 'land');
      shakeAmp = 14;
      shakeUntil = nowMs + 420;
      fxFloat = final ? '燕青最後一摔！' : `燕青過肩摔！-${YAN_DAMAGE}%`;
      fxFloatSub = '';
      fxFloatCol = 0xffff7a70;
      fxAt = nowMs;
      fxUntil = nowMs + 1000;
      fxBurstX = 360;
      fxBurstR = 82;
      bannerTxt = fxFloat;
      if (final) {
        phase = 'banner';
        bannerAt = nowMs + 950;
      }
    };

    // Feet-anchored sprite renderer (1:1 qm-games.ts:118-130 — keeps `down` grounded on the mat!)
    const drawFeetSprite = (pic: string, footCx: number, footY: number, scaleK: number, angRad = 0) => {
      const tex = bank.pic(pic, false);
      if (!tex || !tex.w || !tex.h) return;
      const dw = tex.w * scaleK;
      const dh = tex.h * scaleK;
      const cy = footY - dh * 0.5;
      if (Math.abs(angRad) > 0.001) {
        drawRotatedQuad4(tex.id, footCx, cy, dw, dh, angRad);
      } else {
        draw.quad(tex.id, footCx - dw * 0.5, footY - dh, dw, dh);
      }
    };

    return {
      blocksBoard: true,
      onDispose: popWrestleMusic,
      update(_dt, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            t0 = nowMs;
            startAim(0);
          }
          return;
        }
        if (phase === 'banner') {
          if (nowMs >= bannerAt + 1450 || (nowMs >= bannerAt + 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('qm-wrestle');
            resolve({ won, points: Math.min(won ? 100 : 99, dealt) });
          }
          return;
        }
        const sec = (nowMs - t0) / 1000;
        if (actionKind !== 'idle' && nowMs - actionAt >= (actionKind === 'strike' ? 760 : 1020)) {
          actionKind = 'idle';
          youPose = 'ready';
          yanPose = 'ready';
        }
        if (sec >= WRESTLE_SECS) {
          doYanThrow(sec, nowMs, true);
          return;
        }
        if (sec >= busyTill) {
          if (yanIdx < YAN_AT.length && sec >= YAN_AT[yanIdx]) {
            yanIdx++;
            doYanThrow(sec, nowMs, false);
            return;
          }
          if (aimAt < 0) {
            startAim(sec);
            bannerTxt = `第 ${strikeN + 1} 下！抓準紅區點擊出手！`;
          }
        }
        if (input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          doStrike(sec, nowMs);
        }
      },
      render(nowMs) {
        const shX = nowMs < shakeUntil ? Math.sin(nowMs * 0.22) * shakeAmp : 0;
        const shY = nowMs < shakeUntil ? Math.cos(nowMs * 0.26) * (shakeAmp * 0.4) : 0;
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0806);
        bank.drawPicInBox('maps/remake/qingming/games/stage-wide.png', shX, shY, SCREEN_W, SCREEN_H, 'cover');

        if (inIntro) {
          drawQmgIntro(
            '相撲擂台・戰燕青',
            '15 秒內打倒浪子燕青，滑塊停在紅區傷害最高！',
            ['紅區 -50% / 橙區 -34% / 黃區 -25% / 失手 -10%', '燕青在第 4、8、12 秒會出手過肩摔反擊！', '擊倒燕青贏得 100 點券；超時落敗送醫休養 3 天'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
          );
          return;
        }

        const sec = Math.min(WRESTLE_SECS, (nowMs - t0) / 1000);
        const rem = Math.max(0, WRESTLE_SECS - sec);

        // Top HP bars + Title plaque
        const hpW = 304;
        draw.circlePortrait(charId, 34, 28, 16, rgb(CHARACTERS[charId]?.color ?? 0x4890e0, 255), 0xffe0b24a);
        draw.text(`${pl ? T(game.name(pl.id)) : '你'} ${youHp}%`, 58, 18, 16, 0xfffff1cc, 1);
        draw.roundRect(18, 46, hpW, 22, 8, argb(220, 40, 16, 8));
        if (youHp > 0) draw.gradRectH(20, 48, Math.round((hpW - 4) * (youHp / 100)), 18, 0xffc8461a, 0xffffe27a, 10);
        draw.strokeRoundRect(18, 46, hpW, 22, 8, 2, 0xffe0b24a);

        draw.textRight(`浪子 燕青 ${yanHp}%`, SCREEN_W - 22, 18, 16, 0xfffff1cc, 1);
        draw.roundRect(SCREEN_W - 18 - hpW, 46, hpW, 22, 8, argb(220, 40, 16, 8));
        if (yanHp > 0) {
          const yFill = Math.round((hpW - 4) * (yanHp / 100));
          draw.gradRectH(SCREEN_W - 20 - yFill, 48, yFill, 18, 0xffffe27a, 0xffc8461a, 10);
        }
        draw.strokeRoundRect(SCREEN_W - 18 - hpW, 46, hpW, 22, 8, 2, 0xffe0b24a);

        drawCnFrame(SCREEN_W * 0.5 - 102, 8, 204, 34, { r: 8, diamonds: false });
        draw.textCenter('相 撲 擂 台', SCREEN_W * 0.5, 16, 17, 0xffffe3a0, 1);
        draw.roundRect(356, 46, 248, 22, 11, argb(210, 20, 10, 4));
        draw.gradRectH(358, 48, Math.max(4, Math.round(244 * (rem / WRESTLE_SECS))), 18, 0xffd0281a, 0xffffe27a, 10);
        draw.strokeRoundRect(356, 46, 248, 22, 11, 1.5, 0xffe0b24a);
        draw.textCenter(`${rem.toFixed(1)} 秒 · ${dealt} 點券`, SCREEN_W * 0.5, 49, 13, 0xffffffff, 1);

        // Smooth Feet-Anchored Choreography (Rush Lunge / Recoil / 360° Shoulder-Throw Flip!)
        const floorY = 418 + shY;
        let youX = 310 + shX, youY = floorY, youAng = 0;
        let yanX = 650 + shX, yanY = floorY;
        const aEl = nowMs - actionAt;
        if (actionKind === 'strike') {
          const u = clamp(aEl / 700, 0, 1);
          youX += Math.sin(u * Math.PI) * 155;
          if (aEl >= 180) {
            const ru = clamp((aEl - 180) / 560, 0, 1);
            const recoil = lastBand === 'red' ? 76 : lastBand === 'orange' ? 54 : 30;
            yanX += won ? 100 * Math.min(1, ru * 1.4) : Math.sin(ru * Math.PI) * recoil;
          }
        } else if (actionKind === 'yanthrow' || actionKind === 'yanwin') {
          const rushU = clamp(aEl / 320, 0, 1);
          const backU = clamp((aEl - 320) / 560, 0, 1);
          yanX -= (rushU < 1 ? rushU : 1 - backU) * 190;
          if (aEl >= 260) {
            // 360° Over-the-Shoulder Flying Arc (qm-games.ts:595-610)!
            const fu = clamp((aEl - 260) / 580, 0, 1);
            youX -= Math.sin(fu * Math.PI * 0.85) * 90;
            youY -= Math.sin(fu * Math.PI) * 156;
            youAng = fu < 1 ? -fu * Math.PI * 2 : 0;
          }
        }
        const refTex = bank.pic(`maps/remake/qingming/games/chars/${charId}-ready.png`, false);
        const charK = refTex && refTex.h > 0 ? 256 / refTex.h : 0.45;
        const yanRef = bank.pic('maps/remake/qingming/games/yanqing-ready.png', false);
        const yanK = yanRef && yanRef.h > 0 ? 270 / yanRef.h : 0.45;

        drawFeetSprite(`maps/remake/qingming/games/yanqing-${yanPose}.png`, yanX, yanY, yanK);
        drawFeetSprite(`maps/remake/qingming/games/chars/${charId}-${youPose}.png`, youX, youY, charK, youAng);

        // Starburst + Floating Damage Callout
        if (nowMs < fxUntil && fxFloat) {
          const fu = clamp((nowMs - fxAt) / 900, 0, 1);
          if (fu < 0.45 && fxBurstR > 0) {
            const bu = fu / 0.45;
            drawStarburst(fxBurstX, 270, fxBurstR * (0.45 + 0.7 * bu), argb(Math.round(235 * (1 - bu)), 255, 196, 48), argb(Math.round(240 * (1 - bu)), 255, 248, 210), bu * 0.6);
          }
          draw.textCenter(T(fxFloat), SCREEN_W * 0.5, 108 - fu * 28, 24, fxFloatCol, 1);
          if (fxFloatSub) draw.textCenter(T(fxFloatSub), SCREEN_W * 0.5, 138 - fu * 28, 17, 0xfffff280, 1);
        }

        // Bottom Power Bar box (.qmg-power, dimmed when busy!)
        const barActive = aimAt >= 0 && phase === 'play';
        const pBoxX = 140, pBoxW = SCREEN_W - 280, pBoxY = SCREEN_H - 104, pBoxH = 88;
        draw.roundRect(pBoxX, pBoxY, pBoxW, pBoxH, 16, argb(barActive ? 220 : 140, 20, 10, 4));
        draw.strokeRoundRect(pBoxX, pBoxY, pBoxW, pBoxH, 16, 2, barActive ? 0xffc9962c : 0xff6e5630);
        const barX = pBoxX + 20, barW = pBoxW - 40, barY = pBoxY + 14, barH = 34;
        draw.roundRectGradV(barX, barY, barW, barH, 8, 0xff5a4a3a, 0xff2a2018);
        const drawBand = (l: number, bw2: number, col: number) => {
          const x0 = Math.max(barX + 4, barX + Math.round(clamp(l, 0, 1) * barW));
          const x1 = Math.min(barX + barW - 4, barX + Math.round(clamp(l + bw2, 0, 1) * barW));
          if (x1 > x0) {
            draw.rect(x0, barY + 2, x1 - x0, barH - 4, barActive ? col : (col & 0x00ffffff) | 0x88000000);
          }
        };
        drawBand(redLeft - bands.orange - bands.yellow, bands.yellow, 0xfff2d43a);
        drawBand(redLeft - bands.orange, bands.orange, 0xfff08a1a);
        drawBand(redLeft, bands.red, 0xffe01a10);
        drawBand(redLeft + bands.red, bands.orange, 0xfff08a1a);
        drawBand(redLeft + bands.red + bands.orange, bands.yellow, 0xfff2d43a);
        draw.strokeRoundRect(barX, barY, barW, barH, 8, 2, 0xffffe27a);
        if (barActive) {
          const pos = sliderAt(Math.max(0, sec - aimAt), sweep);
          const nx = barX + Math.round(pos * barW);
          draw.roundRect(nx - 4, barY - 8, 8, barH + 16, 4, 0xffffffff);
          draw.strokeRoundRect(nx - 4, barY - 8, 8, barH + 16, 4, 1.5, 0xff2a1a10);
        }
        draw.textCenter(T(bannerTxt), SCREEN_W * 0.5, pBoxY + 58, 15, 0xffffe9b8, 1);

        if (phase === 'banner' && nowMs >= bannerAt) {
          drawQmgBanner(
            won,
            won ? '打贏浪子燕青！' : '不敵浪子燕青…',
            won ? '獲得滿額 100 點券！' : `共打掉 ${dealt}%・獲得 ${Math.min(99, dealt)} 點券・送醫休養 3 天`,
            clamp((nowMs - bannerAt) / 1450, 0, 1),
          );
        }
      },
    };
  }

  // ------------------------------------------------------------------ 4C. 景陽岡打虎 (1:1 qm-games.ts:273-358!)
  if (t === 'qm-tiger') {
    const secs = Number(ask.secs ?? 15);
    const per = Number(ask.per ?? 5);
    const TIGER_AREAS: Area[] = [
      { part: 'head', x: 0.263, y: 0.37, rx: 0.045, ry: 0.07 },
      { part: 'shoulder', x: 0.42, y: 0.39, rx: 0.04, ry: 0.06 },
      { part: 'back', x: 0.575, y: 0.41, rx: 0.05, ry: 0.05 },
      { part: 'rump', x: 0.72, y: 0.44, rx: 0.035, ry: 0.06 },
      { part: 'tail', x: 0.935, y: 0.27, rx: 0.012, ry: 0.05 },
      { part: 'front paw', x: 0.205, y: 0.71, rx: 0.025, ry: 0.025 },
      { part: 'front paw', x: 0.375, y: 0.765, rx: 0.025, ry: 0.025 },
      { part: 'hind paw', x: 0.63, y: 0.755, rx: 0.025, ry: 0.025 },
      { part: 'hind paw', x: 0.84, y: 0.78, rx: 0.025, ry: 0.025 },
    ];
    bank.pic('maps/remake/qingming/games/tiger-wide.png', false);
    let pushedTigerMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-tiger.mp3');
    const popTigerMusic = () => { if (pushedTigerMusic) { pushedTigerMusic = false; audio.popTheme(); } };

    const tigerImgW = SCREEN_W;
    const tigerImgH = Math.round((SCREEN_W * 1024) / 1536); // 640px
    const tigerImgY = Math.round((SCREEN_H - tigerImgH) * 0.5); // -48px

    interface LitSpot { spot: SpotAt; born: number; life: number; x: number; y: number }
    interface FistFx { x: number; y: number; born: number }
    const spots: LitSpot[] = [];
    const fistFxs: FistFx[] = [];
    let introUntil = host.now() + 5000;
    let inIntro = true;
    let t0 = host.now();
    let hits = 0;
    let lastArea = -1;
    let nextSpawn = 0.45;
    let curX = 480;
    let curY = 272;
    let showCrosshair = true;
    let flinchUntil = 0;
    let phase: 'play' | 'pounce' | 'banner' = 'play';
    let pounceAt = 0;
    let bannerAt = 0;
    let won = false;

    const tryHit = (hx: number, hy: number, nowMs: number) => {
      for (let i = spots.length - 1; i >= 0; i--) {
        if (Math.hypot(hx - spots[i].x, hy - spots[i].y) <= 62) {
          fistFxs.push({ x: spots[i].x, y: spots[i].y, born: nowMs });
          spots.splice(i, 1);
          hits++;
          flinchUntil = nowMs + 160;
          cnSound('kick');
          return;
        }
      }
    };

    return {
      blocksBoard: true,
      onDispose: popTigerMusic,
      update(dtMs, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            t0 = nowMs;
          }
          return;
        }
        if (phase === 'banner') {
          if (nowMs - bannerAt >= 1450 || (nowMs - bannerAt >= 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('qm-tiger');
            resolve({ hits, full: won, lasted: won ? secs : Math.min(secs, (pounceAt - t0) / 1000) });
          }
          return;
        }
        if (phase === 'pounce') {
          if (nowMs >= pounceAt + 920) {
            phase = 'banner';
            bannerAt = nowMs;
            cnSound('boo');
          }
          return;
        }
        const sec = (nowMs - t0) / 1000;
        const dt = Math.min(0.08, dtMs / 1000);
        if (sec >= secs) {
          won = true;
          phase = 'banner';
          bannerAt = nowMs;
          cnSound('cheer');
          cnSound('coins');
          return;
        }
        const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
        const ay = (Math.abs(input.ly) > 0.14 ? input.ly : 0) + ((input.held & BTN.DOWN) ? 1 : 0) - ((input.held & BTN.UP) ? 1 : 0);
        if (ax !== 0 || ay !== 0) showCrosshair = true;
        curX = clamp(curX + ax * 560 * dt, 36, SCREEN_W - 36);
        curY = clamp(curY + ay * 560 * dt, 96, SCREEN_H - 36);

        const pace = tigerPace(sec, secs);
        if (sec >= nextSpawn && spots.length < pace.max) {
          nextSpawn = sec + pace.every;
          for (let b = 0; b < pace.burst && spots.length < pace.max; b++) {
            const s = pickSpot(TIGER_AREAS, spots.map(o => o.spot), lastArea, Math.random);
            lastArea = s.area;
            const pt = spotXY(TIGER_AREAS, s);
            spots.push({
              spot: s,
              born: sec,
              life: pace.life,
              x: pt.x * tigerImgW,
              y: clamp(tigerImgY + pt.y * tigerImgH, 100, SCREEN_H - 34),
            });
          }
        }
        for (const s of spots) {
          if (sec - s.born >= s.life) {
            phase = 'pounce';
            pounceAt = nowMs;
            cnSound('ko');
            return;
          }
        }
        if (input.confirm) {
          showCrosshair = true;
          tryHit(curX, curY, nowMs);
        }
        if (input.tapped) {
          const tx = input.tapX, ty = input.tapY;
          input.consumeTap();
          curX = tx;
          curY = ty;
          showCrosshair = false;
          tryHit(tx, ty, nowMs);
        }
      },
      render(nowMs) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0806);
        // Tiger head 2.3x zoom + screen shake on pounce OR subtle flinch on hit!
        let bgX = 0, bgY = 0, bgW = SCREEN_W, bgH = SCREEN_H;
        if (phase === 'pounce' || (phase === 'banner' && !won)) {
          const pu = clamp((nowMs - pounceAt) / 480, 0, 1);
          const z = 1 + 1.25 * pu;
          const headX = 0.263 * SCREEN_W, headY = 0.37 * SCREEN_H;
          const sh = pu < 1 ? Math.sin(nowMs * 0.25) * 16 * (1 - pu * 0.5) : 0;
          bgW = Math.round(SCREEN_W * z);
          bgH = Math.round(SCREEN_H * z);
          bgX = Math.round(SCREEN_W * 0.5 - headX * z + sh);
          bgY = Math.round(SCREEN_H * 0.5 - headY * z + sh * 0.4);
        } else if (nowMs < flinchUntil) {
          const fu = (flinchUntil - nowMs) / 160;
          bgW = Math.round(SCREEN_W * (1 - 0.025 * fu));
          bgH = Math.round(SCREEN_H * (1 - 0.025 * fu));
          bgX = Math.round((SCREEN_W - bgW) * 0.5 + 4 * fu);
          bgY = Math.round((SCREEN_H - bgH) * 0.5 + 6 * fu);
        }
        bank.drawPicInBox('maps/remake/qingming/games/tiger-wide.png', bgX, bgY, bgW, bgH, 'cover');

        if (inIntro) {
          drawQmgIntro(
            '景陽岡打虎',
            '15 秒內連續擊打猛虎身上的紅點，切勿漏掉！',
            ['每打中一個紅點得 5 點券（倒數環縮完前必點）', '撐滿 15 秒安全過關；漏掉任意紅點立刻被虎撲倒！', '可使用觸屏直點，或用左搖桿/十字鍵瞄準按確認鍵'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
          );
          return;
        }

        const sec = phase === 'play' ? (nowMs - t0) / 1000 : won ? secs : (pounceAt - t0) / 1000;
        const rem = Math.max(0, secs - sec);
        drawQmgTopHud(pl, game, '景陽岡打虎', '點券', `${hits * per}`, rem / secs, `${rem.toFixed(1)} 秒`);

        // Weak-spot red glossy dots + shrinking countdown rings (1:1 qm-games.css:66-75)
        if (phase === 'play') {
          for (const s of spots) {
            const leftK = clamp(1 - (sec - s.born) / s.life, 0, 1);
            const rOuter = 26 + leftK * 28;
            draw.softGlowCircle(s.x, s.y, 46, 0xff3828, 175, true);
            draw.circle(s.x, s.y, 28, 0xffffffff);
            draw.circle(s.x, s.y, 24, 0xffe02626);
            draw.circle(s.x - 6, s.y - 6, 8, argb(145, 255, 210, 200));
            draw.strokeEllipse(s.x, s.y, rOuter, rOuter, 4, leftK < 0.28 ? 0xffff3020 : 0xffffe27a, 24);
          }
          if (showCrosshair) drawAimCrosshair(curX, curY, nowMs);
        }

        // Hit Starburst + Punch Fist + Floating +5!
        for (let i = fistFxs.length - 1; i >= 0; i--) {
          const f = fistFxs[i];
          const fu = (nowMs - f.born) / 480;
          if (fu >= 1) { fistFxs.splice(i, 1); continue; }
          const fa = Math.round(255 * (1 - fu));
          drawStarburst(f.x, f.y, 46 * (0.55 + 0.65 * fu), argb(fa, 255, 196, 38), argb(fa, 255, 248, 200), fu * 0.5);
          // Bold stylized punch fist badge inside burst
          draw.circle(f.x, f.y, 17 * (1.15 - 0.3 * fu), argb(fa, 245, 196, 146));
          draw.strokeEllipse(f.x, f.y, 17 * (1.15 - 0.3 * fu), 17 * (1.15 - 0.3 * fu), 2.5, argb(fa, 90, 28, 10), 16);
          draw.textCenter(`+${per}`, f.x, f.y - 26 - fu * 34, 22, argb(fa, 255, 242, 112), 1);
        }

        // 3 Staggered Diagonal Crimson Claw Slashes on Tiger Pounce (.qmg-claws.on)!
        if (phase === 'pounce' || (phase === 'banner' && !won)) {
          const pel = nowMs - pounceAt;
          draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(115 * clamp(pel / 260, 0, 1)), 190, 16, 16));
          for (let ci = 0; ci < 3; ci++) {
            const cu = clamp((pel - ci * 75) / 260, 0, 1);
            if (cu <= 0) continue;
            const x0 = 220 + ci * 135;
            const y0 = 70 + ci * 28;
            const x1 = x0 + 360 * cu;
            const y1 = y0 + 370 * cu;
            draw.line(x0, y0, x1, y1, 16, argb(235, 220, 18, 22));
            draw.line(x0 + 2, y0 - 2, x1 + 2, y1 - 2, 6, argb(235, 255, 226, 210));
          }
        }

        if (phase === 'banner') {
          drawQmgBanner(
            won,
            won ? '撐滿 15 秒！武松打虎！' : '被老虎撲倒了…',
            won ? `共擊中 ${hits} 拳・獲得 ${hits * per} 點券！` : `擊中 ${hits} 拳・得 ${hits * per} 點券・送醫休養 3 天`,
            clamp((nowMs - bannerAt) / 1450, 0, 1),
          );
        }
      },
    };
  }

  // ------------------------------------------------------------------ 4D. 野豬林射野豬 (1:1 qm-games.ts:362-500!)
  const secs = Number(ask.secs ?? 15);
  const bowPic = `maps/remake/qingming/games/chars/${charId}-bow.png`;
  bank.pic('maps/remake/qingming/games/forest-wide.png', false);
  bank.pic('maps/remake/qingming/games/boar-1.png', false);
  bank.pic('maps/remake/qingming/games/boar-2.png', false);
  bank.pic('maps/remake/qingming/games/boar-3.png', false);
  bank.pic(bowPic, false);
  let pushedBoarMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-boar.mp3');
  const popBoarMusic = () => { if (pushedBoarMusic) { pushedBoarMusic = false; audio.popTheme(); } };

  interface BoarEnt { kind: 0 | 1 | 2; hp: number; maxHp: number; lane: number; prog: number; cross: number; hitFlash: number; stuck: number; bornAt: number }
  interface ArrowFx { x0: number; y0: number; x1: number; y1: number; born: number }
  interface DeadBoarFx { kind: 0 | 1 | 2; x: number; y: number; sz: number; pts: number; born: number; flip: boolean }
  const boars: BoarEnt[] = [];
  const arrows: ArrowFx[] = [];
  const deadBoars: DeadBoarFx[] = [];
  let introUntil = host.now() + 5000;
  let inIntro = true;
  let t0 = host.now();
  let points = 0;
  let lastSpawn = -1;
  let curX = 480;
  let curY = 300;
  let showCrosshair = true;
  let phase: 'play' | 'breach' | 'banner' = 'play';
  let breachAt = 0;
  let breachBoar: { kind: 0 | 1 | 2; x: number; y: number; sz: number } | null = null;
  let bannerAt = 0;
  let won = false;

  const boarPos = (b: BoarEnt) => {
    const p = 0.35 * b.prog + 0.65 * b.prog * b.prog;
    const vx = SCREEN_W * 0.5;
    const vy = SCREEN_H * 0.34;
    const lineY = SCREEN_H * 0.82;
    const spread = SCREEN_W * 0.43;
    const bx = vx + b.lane * spread * (0.22 + 0.78 * p);
    const by = vy + (lineY - vy) * p;
    const scale = 0.28 + 0.72 * p;
    const sz = (b.kind === 2 ? 156 : b.kind === 1 ? 128 : 104) * scale;
    return { bx, by, sz };
  };

  const shootAt = (hx: number, hy: number, nowMs: number) => {
    // Always fire a visible 110ms flying arrow from archer's bow!
    arrows.push({ x0: SCREEN_W * 0.5, y0: SCREEN_H - 68, x1: hx, y1: hy, born: nowMs });
    cnSound('whoosh');
    let best = -1;
    let bestP = -1;
    for (let i = 0; i < boars.length; i++) {
      const { bx, by, sz } = boarPos(boars[i]);
      if (Math.hypot(hx - bx, hy - by) <= Math.max(52, sz * 0.62) && boars[i].prog > bestP) {
        best = i;
        bestP = boars[i].prog;
      }
    }
    if (best >= 0) {
      const b = boars[best];
      const { bx, by, sz } = boarPos(b);
      b.hp--;
      b.stuck++;
      b.hitFlash = nowMs + 150;
      if (b.hp > 0) {
        b.prog = Math.max(0, b.prog - 0.05);
        cnSound('peck');
      } else {
        cnSound('kick');
        const pts = BOARS[b.kind].points;
        points += pts;
        deadBoars.push({ kind: b.kind, x: bx, y: by, sz, pts, born: nowMs, flip: b.lane < -0.15 });
        boars.splice(best, 1);
      }
    }
  };

  return {
    blocksBoard: true,
    onDispose: popBoarMusic,
    update(dtMs, nowMs) {
      if (inIntro) {
        if (nowMs >= introUntil || input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          audio.ui('click');
          inIntro = false;
          t0 = nowMs;
        }
        return;
      }
      if (phase === 'banner') {
        if (nowMs - bannerAt >= 1450 || (nowMs - bannerAt >= 380 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          markHumanMiniPlayed('qm-boar');
          resolve({ points, full: won, lasted: won ? secs : Math.min(secs, (breachAt - t0) / 1000) });
        }
        return;
      }
      if (phase === 'breach') {
        if (nowMs >= breachAt + 860) {
          phase = 'banner';
          bannerAt = nowMs;
          cnSound('boo');
        }
        return;
      }
      const sec = (nowMs - t0) / 1000;
      const dt = Math.min(0.08, dtMs / 1000);
      if (sec >= secs) {
        won = true;
        phase = 'banner';
        bannerAt = nowMs;
        cnSound('cheer');
        cnSound('coins');
        return;
      }
      const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
      const ay = (Math.abs(input.ly) > 0.14 ? input.ly : 0) + ((input.held & BTN.DOWN) ? 1 : 0) - ((input.held & BTN.UP) ? 1 : 0);
      if (ax !== 0 || ay !== 0) showCrosshair = true;
      curX = clamp(curX + ax * 560 * dt, 36, SCREEN_W - 36);
      curY = clamp(curY + ay * 560 * dt, 96, SCREEN_H - 36);

      const wave = boarWave(sec);
      if (boars.length < wave.target && sec - lastSpawn >= wave.gap) {
        lastSpawn = sec;
        const k = boarKind(wave, Math.random);
        let lane = (Math.random() - 0.5) * 1.85;
        for (let tries = 0; tries < 6; tries++) {
          const cand = (Math.random() - 0.5) * 1.85;
          if (!boars.some(o => Math.abs(o.lane - cand) < 0.35)) {
            lane = cand;
            break;
          }
        }
        boars.push({ kind: k, hp: BOARS[k].arrows, maxHp: BOARS[k].arrows, lane, prog: 0, cross: wave.cross, hitFlash: 0, stuck: 0, bornAt: nowMs });
      }
      for (const b of boars) {
        b.prog += dt / b.cross;
        if (b.prog >= 1) {
          const { bx, by, sz } = boarPos(b);
          breachBoar = { kind: b.kind, x: bx, y: by, sz };
          phase = 'breach';
          breachAt = nowMs;
          cnSound('ko');
          return;
        }
      }
      if (input.confirm) {
        showCrosshair = true;
        shootAt(curX, curY, nowMs);
      }
      if (input.tapped) {
        const tx = input.tapX, ty = input.tapY;
        input.consumeTap();
        curX = tx;
        curY = ty;
        showCrosshair = false;
        shootAt(tx, ty, nowMs);
      }
    },
    render(nowMs) {
      const shX = phase === 'breach' ? Math.sin(nowMs * 0.24) * 18 * clamp(1 - (nowMs - breachAt) / 550, 0, 1) : 0;
      const shY = phase === 'breach' ? Math.cos(nowMs * 0.28) * 10 * clamp(1 - (nowMs - breachAt) / 550, 0, 1) : 0;
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0806);
      bank.drawPicInBox('maps/remake/qingming/games/forest-wide.png', shX, shY, SCREEN_W, SCREEN_H, 'cover');

      if (inIntro) {
        drawQmgIntro(
          '野豬林射豬',
          '守住紅黃警戒線 15 秒，點射衝來的山林野豬！',
          ['小野豬 1 箭（3點）、大野豬 2 箭（5點）、豬王 3 箭（10點）', '撐滿 15 秒額外加獎 +30 點券！', '任一野豬衝破警戒線即遭頂翻，送醫休養 3 天'],
          clamp((introUntil - nowMs) / 5000, 0, 1),
        );
        return;
      }

      const sec = phase === 'play' ? (nowMs - t0) / 1000 : won ? secs : (breachAt - t0) / 1000;
      // Striped warning defense line (.qmg-line)
      const lineY = Math.round(SCREEN_H * 0.82 + shY);
      for (let lx = 0; lx < SCREEN_W; lx += 44) {
        draw.rect(lx + shX, lineY - 3, 22, 6, argb(215, 255, 222, 96));
        draw.rect(lx + 22 + shX, lineY - 3, 22, 6, argb(215, 192, 32, 26));
      }

      // Live boars (spawn fade-in, horizontal flip for left lane, stagger tilt on hit, pinned stuck arrows!)
      const sorted = [...boars].sort((a, b) => a.prog - b.prog);
      for (const b of sorted) {
        const { bx, by, sz } = boarPos(b);
        const fade = clamp((nowMs - b.bornAt) / 220, 0, 1);
        const winFade = phase === 'banner' && won ? clamp(1 - (nowMs - bannerAt) / 400, 0, 1) : 1;
        const alpha = Math.round(255 * fade * winFade);
        const stagger = nowMs < b.hitFlash ? (b.lane < 0 ? -0.18 : 0.18) : 0;
        const tint = nowMs < b.hitFlash ? argb(alpha, 255, 136, 136) : argb(alpha, 255, 255, 255);
        const bTex = bank.pic(`maps/remake/qingming/games/boar-${b.kind + 1}.png`, false);
        if (bTex) {
          drawRotatedQuad4(bTex.id, bx + shX, by - sz * 0.22 + shY, sz, sz, stagger, tint, b.lane < -0.15);
        }
        // Stuck arrows embedded in surviving multi-arrow boars (.qmg-stuck)
        for (let si = 0; si < b.stuck; si++) {
          const ax2 = bx + (si - (b.stuck - 1) * 0.5) * 14 + shX;
          const ay2 = by - sz * 0.34 + shY;
          draw.line(ax2, ay2, ax2 - 8, ay2 - 22, 2.6, 0xffe8c878);
          draw.circle(ax2 - 8, ay2 - 22, 3.2, 0xffff4238);
        }
      }

      // Dying boars tumbling in smoke puff + floating +3/+5/+10!
      for (let i = deadBoars.length - 1; i >= 0; i--) {
        const db = deadBoars[i];
        const du = (nowMs - db.born) / 620;
        if (du >= 1) { deadBoars.splice(i, 1); continue; }
        const da = Math.round(255 * (1 - du));
        const bTex = bank.pic(`maps/remake/qingming/games/boar-${db.kind + 1}.png`, false);
        if (bTex) {
          drawRotatedQuad4(bTex.id, db.x, db.y - db.sz * 0.22 - Math.sin(du * Math.PI) * 28, db.sz * (1 - 0.3 * du), db.sz * (1 - 0.3 * du), du * 2.2, argb(da, 255, 255, 255), db.flip);
        }
        draw.softGlowCircle(db.x, db.y - 16, 42 * (0.5 + 0.8 * du), 0xe6ddd0, Math.round(140 * (1 - du)), false);
        draw.textCenter(`+${db.pts}`, db.x, db.y - db.sz * 0.5 - du * 34, 22, argb(da, 255, 242, 112), 1);
      }

      // 110ms Flying Arrows from archer's bow to tap point (.qmg-arrow)!
      for (let i = arrows.length - 1; i >= 0; i--) {
        const ar = arrows[i];
        const au = (nowMs - ar.born) / 115;
        if (au >= 1) { arrows.splice(i, 1); continue; }
        const tipX = ar.x0 + (ar.x1 - ar.x0) * au;
        const tipY = ar.y0 + (ar.y1 - ar.y0) * au;
        const tailU = Math.max(0, au - 0.24);
        const tailX = ar.x0 + (ar.x1 - ar.x0) * tailU;
        const tailY = ar.y0 + (ar.y1 - ar.y0) * tailU;
        draw.line(tailX, tailY, tipX, tipY, 3.2, 0xfff4d88c);
        draw.circle(tipX, tipY, 3.5, 0xffffffff);
      }

      // Real Player Back-View Bow Archer 立繪 at bottom-center (all 12 chars/0..11-bow.png!)
      bank.drawPicInBox(bowPic, SCREEN_W * 0.5 - 78 + shX, SCREEN_H - 134 + shY, 156, 144, 'contain');

      // Breaching boar 2.6x zoom-in + crimson flash!
      if ((phase === 'breach' || (phase === 'banner' && !won)) && breachBoar) {
        const bu = clamp((nowMs - breachAt) / 480, 0, 1);
        const bSz = breachBoar.sz * (1 + 1.6 * bu);
        const bx = breachBoar.x + (SCREEN_W * 0.5 - breachBoar.x) * bu + shX;
        const by = breachBoar.y + (SCREEN_H * 0.52 - breachBoar.y) * bu + shY;
        bank.drawPicInBox(`maps/remake/qingming/games/boar-${breachBoar.kind + 1}.png`, bx - bSz * 0.5, by - bSz * 0.5, bSz, bSz, 'contain');
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(125 * bu), 205, 22, 22));
      }

      if (phase === 'play' && showCrosshair) drawAimCrosshair(curX, curY, nowMs);
      const rem = Math.max(0, secs - sec);
      drawQmgTopHud(pl, game, '野豬林射豬', '點券', `${points}`, rem / secs, `${rem.toFixed(1)} 秒`);

      if (phase === 'banner') {
        drawQmgBanner(
          won,
          won ? '守住防線 15 秒！神箭無雙！' : '被野豬頂翻了…',
          won ? `共得 ${points + 30} 點券（含守線加獎 +30）` : `擊殺得分 ${points} 點券・送醫休養 3 天`,
          clamp((nowMs - bannerAt) / 1450, 0, 1),
        );
      }
    },
  };
}

// ===========================================================================
// 5. 112/113 盛世起航 (1:1 ss-course.css, ss-choice.css, ss-games.css!)
// ===========================================================================
function createSsCourseModal(game: Game, ask: SsCourseAsk, resolve: (idx: number) => void): ModalView {
  // 1:1 Android 1.4.2 ss-course.css: Cream-and-Gold Ming Nautical route discs + red-gold countdown pill!
  const pl = game.players[ask.p];
  const opts = ask.options;
  let sel = Math.max(0, opts.findIndex(o => !o.shut));
  const t0 = host.now();
  const autoMs = 5500;
  let done = false;
  const pick = (idx: number) => {
    if (done) return;
    done = true;
    resolve(idx);
  };
  const w = 560;
  const h = Math.min(436, 152 + opts.length * 60);
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= autoMs) {
        pick(-1);
        return;
      }
      if (input.dirY !== 0 && opts.length > 0) {
        sel = (sel + input.dirY + opts.length) % opts.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        audio.ui('yes');
        pick(sel);
        return;
      }
      for (let i = 0; i < opts.length; i++) {
        if (input.hitTap(x + 26, y + 74 + i * 58, w - 52, 50)) {
          input.consumeTap();
          audio.ui('yes');
          pick(i);
          return;
        }
      }
    },
    render(nowMs) {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(128, 6, 18, 36));
      // Warm cream & gold Ming nautical card
      draw.roundRect(x, y + 6, w, h, 24, 0xffcaa04a);
      draw.roundRect(x - 3, y - 3, w + 6, h + 6, 26, 0xffd8a842);
      draw.roundRectGradV(x, y, w, h, 23, 0xfffffdf6, 0xfff8efd6);
      // Crimson pill header tag
      const headTxt = `啟航航線・${T(ask.fromName)}`;
      const hw = Math.max(200, texts.measure(headTxt, 18, 0) + 42);
      draw.roundRectGradV(x + (w - hw) * 0.5, y + 18, hw, 36, 18, 0xffe8473c, 0xffb01d22);
      draw.strokeRoundRect(x + (w - hw) * 0.5, y + 18, hw, 36, 18, 1.8, 0xffffd98a);
      draw.textCenter(headTxt, x + w * 0.5, y + 26, 18, 0xfffff3cf, 0);

      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        const ry = y + 74 + i * 58;
        const isSel = i === sel;
        draw.roundRect(x + 26, ry, w - 52, 50, 25, o.shut ? 0xffeae2d6 : isSel ? 0xfffff2cf : 0xfffffbf0);
        draw.strokeRoundRect(x + 26, ry, w - 52, 50, 25, isSel ? 2.5 : 1.6, o.shut ? 0xffb8a490 : isSel ? 0xffc82420 : 0xffe2c58a);
        // Red lacquer compass disc (.ssc-arrow)
        const dc = x + 52, dcy = ry + 25;
        draw.circle(dc, dcy, 17, 0xffffd98a);
        draw.circle(dc, dcy, 14.5, o.shut ? 0xff8a6f5a : isSel ? 0xfff0652d : 0xffc82420);
        draw.textCenter('➤', dc + 1, dcy - 9, 14, 0xfffff6d4, 0);

        draw.text(`${T(o.dir)} → ${T(o.name)}`, x + 80, ry + 14, 16, o.shut ? 0xff8a4030 : 0xff4a2c12, 0);
        draw.textRight(`${o.steps} 格・${T(o.region)}${o.shut ? '（封關）' : ''}`, x + w - 44, ry + 16, 13, o.shut ? 0xffa03a2a : 0xff8a6a45, 0);
      }

      // Bottom crimson-gold countdown pill (.ssc-bar)
      const rem = Math.max(0, Math.ceil((autoMs - (nowMs - t0)) / 1000));
      const barFrac = clamp(1 - (nowMs - t0) / autoMs, 0, 1);
      const bx = x + Math.round((w - 260) * 0.5), by = y + h - 46;
      draw.roundRectGradV(bx, by, 260, 32, 16, 0xffe8473c, 0xffb01d22);
      draw.strokeRoundRect(bx, by, 260, 32, 16, 1.6, 0xffffd98a);
      draw.rect(bx + 14, by + 27, Math.round(232 * barFrac), 3, 0xffffd98a);
      draw.textCenter(`請選擇航線（${rem} 秒）`, x + w * 0.5, by + 7, 13, 0xfffff3cf, 0);
    },
  };
}

function createSsChoiceModal(game: Game, ask: SsChoiceAsk, resolve: (idx: number) => void): ModalView {
  // 1:1 Android 1.4.2 ss-choice.css: Warm Cream-Gold Card over the Sea + Large Left Framed Illustration + Colored Pill Choices!
  const pl = game.players[ask.p];
  const opts = ask.options;
  let sel = Math.max(0, opts.findIndex(o => !o.off));
  const picPath = ask.id ? `maps/remake/events/${ask.id}.png` : '';
  if (picPath) bank.pic(picPath, false);

  const w = 886, h = 446;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5);
  const leftW = 398, picH = 264;
  const rightX = x + 28 + leftW + 24;
  const rightW = w - (rightX - x) - 28;
  const optH = 48, optGap = 10;
  const optY0 = y + h - 26 - opts.length * (optH + optGap) + optGap;

  return {
    blocksBoard: true,
    update() {
      if (input.dirY !== 0 && opts.length > 0) {
        sel = (sel + input.dirY + opts.length) % opts.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        if (!opts[sel]?.off) { audio.ui('yes'); resolve(sel); }
        else audio.ui('error');
        return;
      }
      for (let i = 0; i < opts.length; i++) {
        if (input.hitTap(rightX, optY0 + i * (optH + optGap), rightW, optH)) {
          input.consumeTap();
          if (!opts[i].off) { audio.ui('yes'); resolve(i); }
          else audio.ui('error');
          return;
        }
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(145, 10, 22, 38));
      // Warm cream card with gold frame & drop lip (.ssx-card)
      draw.roundRect(x, y + 7, w, h, 24, 0xffcaa04a);
      draw.roundRect(x - 3, y - 3, w + 6, h + 6, 26, 0xffd8a842);
      draw.roundRectGradV(x, y, w, h, 24, 0xfffffdf6, 0xfff8efd6);

      // Left column: Gold-framed illustration (.ssx-pic) + Luck bar pill (.ssx-luck)
      const lx = x + 26, ly = y + 36;
      draw.roundRect(lx - 3, ly - 3, leftW + 6, picH + 6, 18, 0xffd8a842);
      draw.roundRectGradV(lx, ly, leftW, picH, 16, 0xff6ab8e2, 0xff17558c);
      if (picPath) {
        bank.drawPicInBox(picPath, lx, ly, leftW, picH, 'cover');
      }
      if (ask.luck) {
        const lkY = ly + picH + 20;
        draw.roundRect(lx, lkY, leftW, 38, 19, 0xffffffff);
        draw.strokeRoundRect(lx, lkY, leftW, 38, 19, 1.5, 0xffe4cfa0);
        draw.text('運氣成算', lx + 16, lkY + 11, 14, 0xffb82420, 0);
        draw.text(`${ask.luck}%`, lx + 86, lkY + 9, 17, 0xff1c6b34, 0, false);
        const barX = lx + 144, barW = leftW - 160;
        draw.roundRect(barX, lkY + 13, barW, 12, 6, 0xfff3d9d2);
        draw.roundRectGradV(barX, lkY + 13, Math.max(8, Math.round(barW * clamp(ask.luck / 100, 0, 1))), 12, 6, 0xff8fd97a, 0xff3fa552);
      }

      // Right column: Crimson tag + Title + Narrative + Colored Pill Buttons (.ssx-opt, .c1, .c2)
      draw.roundRect(rightX, y + 30, 106, 26, 13, 0xffb82420);
      draw.textCenter('海上奇遇', rightX + 53, y + 35, 13, 0xffffffff, 0);
      draw.textFit(T(ask.title || '海上奇遇'), rightX, y + 66, rightW, 28, 0xffb82420, 0, 'left');
      draw.textWrap(T(ask.text), rightX, y + 106, rightW, 16, 0xff3b2410, 6, 0, false, 5);

      const pillPal: [number, number, number][] = [
        [0xfff2503f, 0xffb82420, 0xff8f1418], // crimson
        [0xff3f8fe0, 0xff1c5fae, 0xff123f78], // cobalt blue (.c1)
        [0xff4db56a, 0xff23803f, 0xff165a2a], // emerald green (.c2)
      ];
      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        const ry = optY0 + i * (optH + optGap);
        const dis = !!o.off;
        const [topC, botC, shC] = dis ? [0xffb9aca6, 0xff8d817c, 0xff6b605b] : pillPal[i % pillPal.length];
        draw.roundRect(rightX, ry + 4, rightW, optH, 24, shC);
        draw.roundRectGradV(rightX, ry, rightW, optH, 24, topC, botC);
        draw.strokeRoundRect(rightX, ry, rightW, optH, 24, i === sel && !dis ? 3 : 2, i === sel && !dis ? 0xffffffff : 0xffffd98a);
        draw.textFit(T(o.label), rightX + 20, ry + 13, rightW - 140, 18, 0xffffffff, dis ? 0 : 1, 'left');
        const badge = o.off ? T(o.off) : o.cost ? T(o.cost) : '';
        if (badge) {
          const bw2 = Math.min(130, Math.max(66, texts.measure(badge, 12, 0) + 20));
          draw.roundRect(rightX + rightW - bw2 - 14, ry + 11, bw2, 26, 13, o.off ? argb(100, 0, 0, 0) : 0xffffe9b8);
          draw.textFit(badge, rightX + rightW - bw2 - 10, ry + 16, bw2 - 8, 12, o.off ? 0xffffffff : 0xff7a4a00, 0, 'center');
        }
      }
    },
  };
}

function createSsDeskModal(game: Game, ask: SsDeskAsk, resolve: (ans: SsDeskAnswer) => void): ModalView {
  return createRichSsDeskModal(game, ask, resolve);
}

function createSsGameModal(game: Game, ask: SsGameAsk, resolve: (ans: { score: number }) => void): ModalView {
  // 1:1 Android 1.4.2 ss-games.css + ss-games.ts: Full 960x544 Edge-to-Edge Sea Mini-Games + Intro + Banner!
  const pl = game.players[ask.p];
  const kind = ask.game;
  const title = SS_GAME_NAME[kind] ?? '海上小遊戲';
  const ART = 'maps/remake/maker/sea-games';

  // Helper: 4-point faceted twinkling star matching ss-games.css:32-40!
  const drawFacetedStar = (cx: number, cy: number, r: number, rotRad: number, colOuter: number, colInner: number) => {
    for (let i = 0; i < 4; i++) {
      const a0 = rotRad + (i * Math.PI) / 2;
      const a1 = a0 + Math.PI / 4;
      const a2 = a0 - Math.PI / 4;
      draw.fillTri(
        cx, cy,
        cx + Math.cos(a0) * r, cy + Math.sin(a0) * r,
        cx + Math.cos(a1) * (r * 0.28), cy + Math.sin(a1) * (r * 0.28),
        colOuter,
      );
      draw.fillTri(
        cx, cy,
        cx + Math.cos(a0) * r, cy + Math.sin(a0) * r,
        cx + Math.cos(a2) * (r * 0.28), cy + Math.sin(a2) * (r * 0.28),
        colOuter,
      );
    }
    draw.circle(cx, cy, r * 0.26, colInner);
  };

  // ------------------------------------------------------------------ 5A. 牽星定位 (1:1 ss-games.ts:82-139!)
  if (kind === 'star') {
    bank.pic(`${ART}/star-wide.png`, false);
    bank.pic(`${ART}/board.png`, false);
    const rounds = starRounds(Math.random);
    const worths: number[] = [];
    const grades: ('bull' | 'near' | 'off' | 'far')[] = [];
    let introUntil = host.now() + 5000;
    let inIntro = true;
    let k = 0;
    let roundT = host.now();
    let holdUntil = 0;
    let holdStart = 0;
    let frozenElapsed = 0;
    let prevLineFrac = rounds[0]?.line ?? 0.5;
    let slideT = 0;
    let heldPos = 0.5;
    let gradeTxt = '';
    let gradeCol = 0xfffff07a;
    let phase: 'play' | 'banner' = 'play';
    let bannerAt = 0;
    let finalPts = 0;
    const LIMIT = 6;
    const GRADE_LABEL = { bull: '正中！', near: '很近', off: '差一點', far: '偏了' } as const;
    const GRADE_COL = { bull: 0xffffe868, near: 0xff98f078, off: 0xffffae42, far: 0xffff8880 } as const;

    const lockSight = (pos: number, elapsedSec: number, nowMs: number) => {
      const r = rounds[k];
      const d = pos - r.line;
      const worth = starWorth(d);
      const gr = starGrade(d);
      worths.push(worth);
      grades.push(gr);
      heldPos = pos;
      frozenElapsed = elapsedSec;
      holdStart = nowMs;
      holdUntil = nowMs + 850;
      gradeTxt = GRADE_LABEL[gr];
      gradeCol = GRADE_COL[gr];
      if (gr === 'bull') cnSound('coins');
      else audio.ui(gr === 'far' ? 'no' : 'yes');
    };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            roundT = nowMs;
            slideT = nowMs;
            prevLineFrac = rounds[0]?.line ?? 0.5;
          }
          return;
        }
        if (phase === 'banner') {
          if (nowMs - bannerAt >= 1450 || (nowMs - bannerAt >= 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('ss-star');
            resolve({ score: finalPts });
          }
          return;
        }
        if (holdUntil > 0) {
          if (nowMs >= holdUntil) {
            holdUntil = 0;
            prevLineFrac = rounds[k]?.line ?? 0.5;
            k++;
            if (k >= SS_STAR.tries) {
              finalPts = starPoints(worths, SS_STAR.tries);
              phase = 'banner';
              bannerAt = nowMs;
              cnSound(finalPts > 0 ? 'cheer' : 'boo');
              if (finalPts > 0) cnSound('coins');
              return;
            }
            roundT = nowMs + 350; // Upstream 350ms settle pause while board slides!
            slideT = nowMs;
          }
          return;
        }
        if (nowMs < roundT) return; // Waiting for board slide settle
        const elapsed = (nowMs - roundT) / 1000;
        const r = rounds[k];
        const pos = starAt(elapsed, r.period, r.phase);
        if (elapsed >= LIMIT || input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          lockSight(pos, Math.min(LIMIT, elapsed), nowMs);
        }
      },
      render(nowMs) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c1836);
        bank.drawPicInBox(`${ART}/star-wide.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover');

        if (inIntro) {
          drawQmgIntro(
            '牽星定位',
            '共 3 次觀星，星星經過牽星板上緣金線時點擊鎖定！',
            ['正中金線得分最高，依序共測 3 次取總分', '每次觀星限時 6 秒，越後面星星上下擺動越快', '準確定位可獲得豐厚航海點券獎勵！'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
            true,
          );
          return;
        }

        const r = rounds[Math.min(k, rounds.length - 1)];
        const liveElapsed = nowMs < roundT ? 0 : (nowMs - roundT) / 1000;
        const elapsed = holdUntil > 0 ? frozenElapsed : liveElapsed; // Freeze countdown during hold!
        const pos = holdUntil > 0 ? heldPos : starAt(elapsed, r.period, r.phase);
        const curPts = worths.length ? starPoints(worths, SS_STAR.tries) : 0;
        drawQmgTopHud(pl, game, title, '點券', `${curPts}`, clamp(1 - elapsed / LIMIT, 0, 1), `第 ${Math.min(k + 1, SS_STAR.tries)}/${SS_STAR.tries} 次觀星`);

        // 3 Try Pips (.ssg-pips)
        const pipCol = { bull: 0xffffd23a, near: 0xff9be06a, off: 0xfff0a02a, far: 0xff7a7a7a } as const;
        for (let i = 0; i < SS_STAR.tries; i++) {
          const px = SCREEN_W * 0.5 + (i - (SS_STAR.tries - 1) * 0.5) * 34;
          draw.circle(px, 112, 10, grades[i] ? pipCol[grades[i]] : argb(175, 20, 10, 4));
          draw.strokeEllipse(px, 112, 10, 10, 2, 0xffffe08a, 16);
        }

        // Smooth 0.45s cubic-eased board slide between rounds + exact 60.6% board offset (ss-games.css:26)!
        const cx = SCREEN_W * 0.5;
        const topY = 148;
        const trackLen = 276;
        const slideU = clamp((nowMs - slideT) / 450, 0, 1);
        const slideEase = 1 - Math.pow(1 - slideU, 3);
        const curLineFrac = prevLineFrac + (r.line - prevLineFrac) * slideEase;
        const lineY = topY + Math.round(curLineFrac * trackLen);
        const starY = topY + Math.round(pos * trackLen);

        for (let dy = 0; dy < trackLen; dy += 12) draw.rect(cx - 1.5, topY + dy, 3, 6, argb(135, 255, 240, 190));
        const boardW = 192, boardH = 148;
        bank.drawPicInBox(`${ART}/board.png`, cx - Math.round(boardW * 0.606), lineY, boardW, boardH, 'contain');
        for (let dx = -190; dx < 190; dx += 24) draw.rect(cx + dx, lineY - 2, 15, 4, 0xffffe27a);

        // Twinkling 4-point faceted star + 45deg scale(1.9) lock burst (.ssg-held)!
        const twinkle = 1 + 0.14 * Math.sin(nowMs * 0.008);
        const holdU = holdUntil > 0 ? clamp((nowMs - holdStart) / 300, 0, 1) : 0;
        const starSc = holdUntil > 0 ? 1 + 0.9 * Math.sin(holdU * Math.PI) : twinkle;
        const starRot = holdUntil > 0 ? holdU * (Math.PI / 4) : 0;
        draw.softGlowCircle(cx, starY, Math.round(34 * starSc), 0xffe27a, 210, true);
        drawFacetedStar(cx, starY, 17 * starSc, starRot, 0xfffff8d0, 0xffffe260);

        if (holdUntil > 0 && gradeTxt) {
          const fu = clamp((nowMs - holdStart) / 760, 0, 1);
          draw.textCenter(gradeTxt, cx, starY - 46 - fu * 26, 26, gradeCol, 1);
        }
        draw.textCenter('星星落到牽星板上緣金線時點擊畫面！', cx, SCREEN_H - 34, 15, 0xfffff1cc, 1);

        if (phase === 'banner') {
          drawQmgBanner(
            finalPts > 0,
            finalPts >= 70 ? '星象精準！' : finalPts > 0 ? '定位完成！' : '偏離航線…',
            `本次觀星獲得 ${finalPts} 點券！`,
            clamp((nowMs - bannerAt) / 1450, 0, 1),
          );
        }
      },
    };
  }

  // ------------------------------------------------------------------ 5B. 炮打海盜船 (1:1 ss-games.ts:225-328!)
  if (kind === 'cannon') {
    const ROAM_ART = 'maps/remake/maker/sea-roam';
    bank.pic(`${ART}/cannon-wide.png`, false);
    bank.pic(`${ART}/cannon.png`, false);
    bank.pic(`${ROAM_ART}/chen-6.png`, false);
    bank.pic(`${ROAM_ART}/chen-1.png`, false);
    bank.pic(`${ART}/boom.png`, false);
    bank.pic(`${ART}/splash.png`, false);

    const laneY = Math.round(SCREEN_H * 0.45);
    const gunCx = SCREEN_W * 0.5;
    const gunCy = SCREEN_H - 58;
    const shipW = 178;
    const TURN = 58;
    let introUntil = host.now() + 5000;
    let inIntro = true;
    let t0 = host.now();
    let deg = 0;
    let sx = SCREEN_W * 0.5;
    let vx = SCREEN_W * cannonSpeed(0, Math.random);
    let hits = 0;
    let shots = 0;
    const shotOutcomes: ('hit' | 'miss')[] = [];
    let changeAt = 1.2;
    let shotStart = 0;
    let touchAiming = false;
    let recoilAt = 0;
    let shipShakeUntil = 0;
    let sinkAt = 0;
    let shot: { t0: number; x0: number; y0: number; land: number } | null = null;
    let puffFx: { kind: 'boom' | 'splash'; px: number; py: number; born: number; dur: number; label: string } | null = null;
    let phase: 'play' | 'banner' = 'play';
    let bannerAt = 0;
    const LIMIT = 8;

    const aimFromPoint = (px: number, py: number) => {
      const dy = Math.max(16, gunCy - Math.min(py, gunCy - 16));
      const projX = gunCx + ((px - gunCx) * (gunCy - laneY)) / dy;
      return cannonAim(gunCx, gunCy, laneY, projX, TURN);
    };

    const fireBall = (sec: number, nowMs: number) => {
      if (shot || phase !== 'play') return;
      shots++;
      recoilAt = nowMs;
      const rad = (deg * Math.PI) / 180;
      shot = {
        t0: sec,
        x0: gunCx + Math.sin(rad) * 76,
        y0: gunCy - Math.cos(rad) * 76,
        land: cannonLand(gunCx, gunCy, laneY, deg),
      };
      audio.sfx(Sfx.missile);
    };

    return {
      blocksBoard: true,
      update(dtMs, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            t0 = nowMs;
            shotStart = 0;
          }
          return;
        }
        if (phase === 'banner') {
          if (nowMs >= bannerAt + 1450 || (nowMs >= bannerAt + 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('ss-cannon');
            resolve({ score: hits });
          }
          return;
        }
        const sec = (nowMs - t0) / 1000;
        const dt = Math.min(0.08, dtMs / 1000);
        if (sec >= changeAt && !shot) {
          changeAt = sec + 1.0 + Math.random() * 1.3;
          vx = (Math.random() < 0.3 ? -Math.sign(vx) : Math.sign(vx)) * SCREEN_W * cannonSpeed(shots, Math.random);
        }
        const half = shipW * 0.5;
        if (sinkAt === 0) ({ x: sx, v: vx } = cannonSail(sx, vx, dt, half + 18, SCREEN_W - half - 18));

        if (!shot) {
          const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
          if (ax !== 0) deg = clamp(deg + ax * 85 * dt, -TURN, TURN);
          if (input.touchDown) {
            touchAiming = true;
            deg = aimFromPoint(input.touchX, input.touchY);
          }
          if (input.touchReleased && touchAiming) {
            touchAiming = false;
            deg = aimFromPoint(input.touchX, input.touchY);
            if (input.tapped) input.consumeTap();
            fireBall(sec, nowMs);
          } else if (input.confirm || input.tapped || sec - shotStart >= LIMIT) {
            touchAiming = false;
            if (input.tapped) {
              deg = aimFromPoint(input.tapX, input.tapY);
              input.consumeTap();
            }
            fireBall(sec, nowMs);
          }
        } else {
          touchAiming = false;
          if (input.tapped) input.consumeTap();
          const k = (sec - shot.t0) / CANNON_FLY;
          if (k >= 1) {
            const hit = cannonHit(shot.land, sx, shipW * CANNON_HULL);
            shotOutcomes.push(hit ? 'hit' : 'miss');
            if (hit) {
              hits++;
              shipShakeUntil = nowMs + 320;
              audio.sfx(Sfx.smallBlast);
              puffFx = { kind: 'boom', px: shot.land, py: laneY, born: nowMs, dur: 760, label: `+${money(SS_CANNON.per * ask.index)}` };
            } else {
              cnSound('land');
              puffFx = { kind: 'splash', px: shot.land, py: laneY + 12, born: nowMs, dur: 680, label: '沒打中' };
            }
            shot = null;
            shotStart = sec;
            if (shots >= SS_CANNON.shots) {
              if (hits >= SS_CANNON.shots) sinkAt = nowMs;
              phase = 'banner';
              bannerAt = nowMs + (hits >= SS_CANNON.shots ? 1050 : 750);
              cnSound(hits > 0 ? 'cheer' : 'boo');
              if (hits > 0) cnSound('coins');
            } else {
              vx = Math.sign(vx) * SCREEN_W * cannonSpeed(shots, Math.random);
              changeAt = sec + 1.1 + Math.random() * 1.2;
            }
          }
        }
      },
      render(nowMs) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0d2240);
        bank.drawPicInBox(`${ART}/cannon-wide.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover');

        if (inIntro) {
          drawQmgIntro(
            '炮打海盜船',
            '共 3 發炮彈，按住拖動瞄準、鬆手開炮擊沉海盜船！',
            ['炮彈飛行需要 1 秒，請往海盜船航向的前方提前開炮', '每發限時 8 秒，海盜船會隨機變速與折返', '每命中 1 發贏得豐厚賞銀，3 發全中直接擊沉！'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
            true,
          );
          return;
        }

        const sec = (nowMs - t0) / 1000;
        // Pirate ship (chen-6 left / chen-1 right) with hit shake & 3/3 24deg sinking tilt+fade!
        const shipShX = nowMs < shipShakeUntil ? Math.sin(nowMs * 0.28) * 11 : 0;
        const sinkU = sinkAt > 0 ? clamp((nowMs - sinkAt) / 1050, 0, 1) : 0;
        const shipAng = sinkU * ((24 * Math.PI) / 180);
        const shipY = laneY - 8 + sinkU * 38;
        const shipAlpha = Math.round(255 * (1 - sinkU * 0.85));
        const shipPic = vx < 0 ? `${ROAM_ART}/chen-6.png` : `${ROAM_ART}/chen-1.png`;
        const shipTex = bank.pic(shipPic, false) ?? bank.pic(`${ART}/junk.png`, false);
        if (shipTex) {
          drawRotatedQuad4(shipTex.id, sx + shipShX, shipY, shipW, 134, shipAng, argb(shipAlpha, 255, 255, 255));
        }

        // Upstream short dotted white barrel aim line (42% length, NO water target reticle, ss-games.css:52!)
        if (!shot && phase === 'play') {
          const rad = (deg * Math.PI) / 180;
          const fullDist = (gunCy - laneY) / Math.max(0.2, Math.cos(rad));
          const aimDist = fullDist * 0.42;
          for (let d = 58; d < aimDist; d += 18) {
            const dx0 = gunCx + Math.sin(rad) * d;
            const dy0 = gunCy - 14 - Math.cos(rad) * d;
            draw.circle(dx0, dy0, 2.6, argb(200, 255, 255, 255));
          }
        }

        // Parabolic 1s cannonball
        if (shot) {
          const k = clamp((sec - shot.t0) / CANNON_FLY, 0, 1);
          const bx = shot.x0 + (shot.land - shot.x0) * k;
          const by = shot.y0 + (laneY - shot.y0) * k - Math.sin(k * Math.PI) * 82;
          const br = 13 * (1 - 0.55 * k);
          draw.circle(bx, by, br, 0xff1e222a);
          draw.circle(bx - 2, by - 2, br * 0.4, 0xff98a4b8);
        }

        // Animated scale-pop boom/splash puff + rising label!
        if (puffFx && nowMs - puffFx.born < puffFx.dur) {
          const pu = (nowMs - puffFx.born) / puffFx.dur;
          const sc = pu < 0.3 ? 0.35 + (pu / 0.3) * 0.78 : 1.13 - ((pu - 0.3) / 0.7) * 0.13;
          const pa = Math.round(255 * (pu < 0.7 ? 1 : 1 - (pu - 0.7) / 0.3));
          const pSz = Math.round((puffFx.kind === 'boom' ? 142 : 98) * sc);
          bank.drawPicInBox(`${ART}/${puffFx.kind}.png`, puffFx.px - pSz * 0.5, puffFx.py - pSz * 0.78, pSz, pSz, 'contain', argb(pa, 255, 255, 255));
          draw.textCenter(puffFx.label, puffFx.px, puffFx.py - 68 - pu * 30, 22, puffFx.kind === 'boom' ? argb(pa, 255, 240, 112) : argb(pa, 207, 228, 255), 1);
        }

        // Rotated cannon with 260ms 18px recoil kickback!
        const recU = recoilAt > 0 ? clamp((nowMs - recoilAt) / 260, 0, 1) : 1;
        const recKick = recU < 1 ? Math.sin(recU * Math.PI) * 18 : 0;
        const radG = (deg * Math.PI) / 180;
        const cannonTex = bank.pic(`${ART}/cannon.png`, false);
        if (cannonTex) {
          drawRotatedQuad4(cannonTex.id, gunCx - Math.sin(radG) * recKick, gunCy - 14 + Math.cos(radG) * recKick, 116, 116, radG);
        } else {
          bank.drawPicInBox(`${ART}/cannon.png`, gunCx - 58, gunCy - 72 + recKick, 116, 116, 'contain');
        }

        // 3 Circular Shot Pips below HUD (.ssg-shots)
        for (let i = 0; i < SS_CANNON.shots; i++) {
          const px = SCREEN_W * 0.5 + (i - (SS_CANNON.shots - 1) * 0.5) * 34;
          const res = shotOutcomes[i];
          const col = res === 'hit' ? 0xffffd23a : res === 'miss' ? 0xff707c8c : argb(180, 16, 28, 48);
          draw.circle(px, 110, 10, col);
          draw.strokeEllipse(px, 110, 10, 10, 2, 0xffffe08a, 16);
        }

        drawQmgTopHud(pl, game, title, '獎金', money(hits * SS_CANNON.per * ask.index), clamp(1 - (sec - shotStart) / LIMIT, 0, 1), `剩 ${Math.max(0, SS_CANNON.shots - shots)} 發・命中 ${hits}`);
        draw.textCenter('按住拖動瞄準、鬆手開炮（炮彈飛行 1 秒，請提前瞄準船頭）', SCREEN_W * 0.5, SCREEN_H - 28, 14, 0xfffff4cc, 1);

        if (phase === 'banner' && nowMs >= bannerAt) {
          drawQmgBanner(
            hits > 0,
            hits >= SS_CANNON.shots ? '三發全中！擊沉海盜船！' : hits > 0 ? `命中 ${hits} 發！` : '海盜船逃走了…',
            hits > 0 ? `贏得賞銀 ${money(hits * SS_CANNON.per * ask.index)}！` : '下次抓準提前量再開炮',
            clamp((nowMs - bannerAt) / 1450, 0, 1),
          );
        }
      },
    };
  }

  // ------------------------------------------------------------------ 5C. 記旗號 (1:1 ss-games.css 2×4 Circular Discs + G4-G5 Scale!)
  if (kind === 'flags') {
    const FLAGS = ['red', 'yellow', 'blue', 'green', 'purple', 'white', 'black', 'orange'] as const;
    const FLAG_ZH = ['紅', '黃', '藍', '綠', '紫', '白', '黑', '橙'];
    const FLAG_COL = [0xffe03232, 0xffe8b824, 0xff2874d8, 0xff28a852, 0xff8c44c8, 0xffeef2f8, 0xff2c303a, 0xffe87822];
    bank.pic(`${ART}/flags-wide.png`, false);
    for (const c of FLAGS) bank.pic(`${ART}/flag-${c}.png`, false);

    const all = flagString(Math.random, SS_FLAGS.rounds, SS_FLAGS.first, SS_FLAGS.kinds, SS_FLAGS.step);
    let introUntil = host.now() + 5000;
    let inIntro = true;
    let round = 1;
    let doneRounds = 0;
    let mode: 'show' | 'input' | 'pause' | 'fail' | 'banner' = 'show';
    let showIdx = -1;
    let lit = false;
    let stepT = host.now() + 360;
    let failAt = 0;
    let bannerAt = 0;
    let inputIdx = 0;
    let sel = 0;
    let lastLit = -1;
    let lastLitUntil = 0;
    let wrongFlag = -1;
    const LIMIT = 5;

    const wantLen = () => flagCount(round, SS_FLAGS.first, SS_FLAGS.step);
    const pressFlag = (f: number, nowMs: number) => {
      if (mode !== 'input') return;
      lastLit = f;
      lastLitUntil = nowMs + 220;
      if (f === all[inputIdx]) {
        playFlagTone(f);
        inputIdx++;
        stepT = nowMs;
        if (inputIdx >= wantLen()) {
          doneRounds = round;
          audio.ui('yes');
          cnSound('coins');
          if (round >= SS_FLAGS.rounds) {
            mode = 'banner';
            bannerAt = nowMs;
            cnSound('cheer');
            return;
          }
          round++;
          mode = 'pause';
          stepT = nowMs + 600;
        }
      } else {
        wrongFlag = f;
        mode = 'fail';
        failAt = nowMs;
        stepT = nowMs + 950;
        audio.ui('no');
      }
    };

    const discPos = (i: number) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cx = SCREEN_W * (0.17 + col * 0.22);
      const cy = row === 0 ? 248 : 418;
      return { cx, cy, r: 68 };
    };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (inIntro) {
          if (nowMs >= introUntil || input.confirm || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            inIntro = false;
            showIdx = -1;
            lit = false;
            stepT = nowMs + 320;
          }
          return;
        }
        if (mode === 'banner') {
          if (nowMs - bannerAt >= 1450 || (nowMs - bannerAt >= 380 && (input.confirm || input.tapped))) {
            if (input.tapped) input.consumeTap();
            markHumanMiniPlayed('ss-flags');
            resolve({ score: doneRounds });
          }
          return;
        }
        if (mode === 'fail') {
          if (nowMs >= stepT) {
            mode = 'banner';
            bannerAt = nowMs;
            cnSound(doneRounds > 0 ? 'cheer' : 'boo');
          }
          return;
        }
        if (mode === 'pause') {
          if (nowMs >= stepT) {
            mode = 'show';
            showIdx = -1;
            lit = false;
            stepT = nowMs;
          }
          return;
        }
        if (mode === 'show') {
          const pace = flagPace(round, SS_FLAGS.rounds);
          const dur = showIdx < 0 ? 0 : (lit ? pace.on : pace.off) * 1000;
          if (nowMs >= stepT + dur) {
            stepT = nowMs;
            if (lit) lit = false;
            else {
              showIdx++;
              if (showIdx >= wantLen()) {
                mode = 'input';
                inputIdx = 0;
                stepT = nowMs;
              } else {
                lit = true;
                playFlagTone(all[showIdx]);
              }
            }
          }
          return;
        }
        if ((nowMs - stepT) / 1000 >= LIMIT) {
          wrongFlag = -1;
          mode = 'fail';
          failAt = nowMs;
          stepT = nowMs + 850;
          audio.ui('no');
          return;
        }
        if (input.dirX !== 0) { sel = (sel + input.dirX + 8) % 8; audio.ui('hover'); }
        if (input.dirY !== 0) { sel = (sel + input.dirY * 4 + 8) % 8; audio.ui('hover'); }
        if (input.confirm) {
          pressFlag(sel, nowMs);
          return;
        }
        for (let i = 0; i < 8; i++) {
          const { cx, cy, r } = discPos(i);
          if (input.tapped && Math.hypot(input.tapX - cx, input.tapY - cy) <= r + 8) {
            input.consumeTap();
            sel = i;
            pressFlag(i, nowMs);
            return;
          }
        }
      },
      render(nowMs) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0d2240);
        bank.drawPicInBox(`${ART}/flags-wide.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover');

        if (inIntro) {
          drawQmgIntro(
            '記旗號',
            '記住旗手依序亮起的信號旗與音階，按順序點擊回報！',
            ['共 5 輪（5 → 7 → 9 → 11 → 13 面旗），每輪過關得點券', '每面旗都有專屬音階輔助記憶，每步限時 5 秒', '按錯或超時即結束本場演武！'],
            clamp((introUntil - nowMs) / 5000, 0, 1),
            true,
          );
          return;
        }

        const len = wantLen();
        const statusStr =
          mode === 'show'
            ? `第 ${round}/${SS_FLAGS.rounds} 輪・記住旗號（${Math.max(1, showIdx + 1)}/${len}）`
            : mode === 'input'
              ? `第 ${round}/${SS_FLAGS.rounds} 輪・依序點擊（${inputIdx}/${len}）`
              : mode === 'fail'
                ? '點錯或超時了…'
                : '記對了！準備下一輪…';
        drawQmgTopHud(pl, game, title, '點券', `${doneRounds * SS_FLAGS.per}`, mode === 'input' ? clamp(1 - (nowMs - stepT) / (LIMIT * 1000), 0, 1) : undefined, mode === 'input' ? `${Math.max(0, LIMIT - (nowMs - stepT) / 1000).toFixed(1)} 秒` : undefined);
        const sw2 = Math.min(540, Math.max(260, texts.measure(statusStr, 16, 1) + 40));
        draw.roundRect(SCREEN_W * 0.5 - sw2 * 0.5, 102, sw2, 32, 10, argb(180, 10, 22, 48));
        draw.textCenter(statusStr, SCREEN_W * 0.5, 109, 16, 0xffffea72, 1);

        // 2×4 Circular Gold-Rimmed Signal Flag Discs (dimmed when watching; wrong shake + double green flash!)
        const activeFlag = mode === 'show' && lit && showIdx >= 0 && showIdx < len ? all[showIdx] : nowMs < lastLitUntil ? lastLit : -1;
        const failEl = mode === 'fail' ? nowMs - failAt : 0;
        const rightFlashOn = mode === 'fail' && (Math.floor(failEl / 220) % 2 === 0);
        for (let i = 0; i < 8; i++) {
          const p = discPos(i);
          const isLit = activeFlag === i;
          const isWrong = mode === 'fail' && i === wrongFlag;
          const isRightHint = mode === 'fail' && i === all[inputIdx] && rightFlashOn;
          const isSel = mode === 'input' && i === sel;
          const shakeX = isWrong && failEl < 320 ? Math.sin(failEl * 0.08) * 10 : 0;
          const cx = p.cx + shakeX, cy = p.cy, r = p.r;
          const rad = isLit ? r + 8 : r;
          const dimShow = mode === 'show' && !isLit;
          if (isLit) draw.softGlowCircle(cx, cy, rad + 22, 0xffd23a, 210, true);
          else if (isRightHint) draw.softGlowCircle(cx, cy, rad + 20, 0x5fd23a, 210, true);
          else if (isWrong) draw.softGlowCircle(cx, cy, rad + 18, 0xd0281a, 195, true);
          draw.circle(cx, cy, rad, isWrong ? argb(225, 150, 22, 24) : isRightHint ? argb(230, 32, 148, 58) : isLit ? argb(240, 255, 240, 170) : argb(dimShow ? 145 : 200, 12, 26, 52));
          draw.strokeEllipse(cx, cy, rad, rad, isLit || isSel ? 4 : 2.5, isLit ? 0xfffff3c0 : isSel ? 0xffffffff : argb(dimShow ? 115 : 190, 255, 224, 138), 28);
          const sz = Math.round(rad * 1.32);
          const flagTint = dimShow ? 0xaab8c4d8 : 0xffffffff;
          if (!bank.drawPicInBox(`${ART}/flag-${FLAGS[i]}.png`, cx - sz * 0.5, cy - sz * 0.54, sz, sz, 'contain', flagTint)) {
            draw.roundRect(cx - 28, cy - 28, 56, 48, 8, FLAG_COL[i]);
          }
          draw.textCenter(`${FLAG_ZH[i]}旗`, cx, cy + rad - 22, 13, isLit ? 0xff3b1c00 : dimShow ? 0xaa9cb0cc : 0xfffff4cc, isLit ? 0 : 1);
        }

        if (mode === 'banner') {
          drawQmgBanner(
            doneRounds > 0,
            doneRounds >= SS_FLAGS.rounds ? '五輪全過！旗語大師！' : doneRounds > 0 ? `成功記住 ${doneRounds} 輪！` : '記錯旗號了…',
            `獲得 ${doneRounds * SS_FLAGS.per} 點券！`,
            clamp((nowMs - bannerAt) / 1450, 0, 1),
          );
        }
      },
    };
  }

  // ------------------------------------------------------------------ 5D. 掌舵過礁 (Exact 1600x900 virtual helmGeo + Crash Tilt-Sink!)
  bank.pic(`${ART}/water.png`, false);
  bank.pic(`${ART}/junk.png`, false);
  bank.pic(`${ART}/rock-a.png`, false);
  bank.pic(`${ART}/rock-b.png`, false);
  bank.pic(`${ART}/rock-c.png`, false);
  bank.pic(`${ART}/boom.png`, false);

  const VW = 1600;
  const VH = 900;
  const SX = SCREEN_W / VW;
  const SY = SCREEN_H / VH;
  const geo = helmGeo(VW, VH, false);
  let introUntil = host.now() + 5000;
  let inIntro = true;
  let t0 = host.now();
  let shipX = VW * 0.5;
  let shipBankDeg = 0;
  let drift = 0;
  let nextSpawn = 0;
  let openLane = Math.floor(geo.lanes / 2);
  let phase: 'play' | 'wreck' | 'banner' = 'play';
  let wreckAt = 0;
  let wreckDir = 1;
  let bannerAt = 0;
  let won = false;
  const rocks: (HelmRock & { kind: string })[] = [];

  return {
    blocksBoard: true,
    update(dtMs, nowMs) {
      if (inIntro) {
        if (nowMs >= introUntil || input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          audio.ui('click');
          inIntro = false;
          t0 = nowMs;
        }
        return;
      }
      if (phase === 'banner') {
        if (nowMs - bannerAt >= 1450 || (nowMs - bannerAt >= 380 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          markHumanMiniPlayed('ss-helm');
          resolve({ score: won ? SS_HELM.secs : Math.floor(Math.min(SS_HELM.secs, (wreckAt - t0) / 1000)) });
        }
        return;
      }
      if (phase === 'wreck') {
        if (nowMs >= wreckAt + 900) {
          phase = 'banner';
          bannerAt = nowMs;
          cnSound('boo');
        }
        return;
      }
      const sec = (nowMs - t0) / 1000;
      const dt = Math.min(0.08, dtMs / 1000);
      if (sec >= SS_HELM.secs) {
        won = true;
        phase = 'banner';
        bannerAt = nowMs;
        cnSound('cheer');
        cnSound('coins');
        return;
      }
      const pace = helmPace(sec);
      const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
      let want = shipX + ax * geo.max * 0.55;
      if (input.touchDown) want = input.touchX / SX;
      const step = clamp(want - shipX, -geo.max * dt, geo.max * dt);
      shipX = clamp(shipX + step, geo.sw * 0.4, VW - geo.sw * 0.4);
      const vxNorm = dt > 0 ? clamp(step / (geo.max * dt), -1, 1) : 0;
      shipBankDeg += (vxNorm * 14 - shipBankDeg) * Math.min(1, dt * 14);
      drift += pace.speed * SCREEN_H * dt;

      if (sec >= nextSpawn && sec < SS_HELM.secs - 0.8) {
        const row = helmSpawn(Math.random, sec, geo, openLane);
        openLane = row.open;
        nextSpawn = sec + pace.gap;
        for (const r of row.rocks) rocks.push({ ...r, kind: 'abc'[Math.floor(Math.random() * 3)] });
      }
      for (let i = rocks.length - 1; i >= 0; i--) {
        rocks[i].y += pace.speed * VH * dt;
        if (rocks[i].y > VH + geo.rw) rocks.splice(i, 1);
      }
      if (helmWrecked(shipX, geo, rocks)) {
        phase = 'wreck';
        wreckAt = nowMs;
        wreckDir = shipBankDeg >= 0 ? 1 : -1;
        audio.sfx(Sfx.smallBlast);
      }
    },
    render(nowMs) {
      const shX = phase === 'wreck' ? Math.sin(nowMs * 0.24) * 14 * clamp(1 - (nowMs - wreckAt) / 420, 0, 1) : 0;
      const shY = phase === 'wreck' ? Math.cos(nowMs * 0.28) * 8 * clamp(1 - (nowMs - wreckAt) / 420, 0, 1) : 0;
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0d2240);
      const tileY = Math.round(drift % SCREEN_H);
      bank.drawPicInBox(`${ART}/water.png`, shX, tileY - SCREEN_H + shY, SCREEN_W, SCREEN_H, 'stretch');
      bank.drawPicInBox(`${ART}/water.png`, shX, tileY + shY, SCREEN_W, SCREEN_H, 'stretch');

      if (inIntro) {
        drawQmgIntro(
          '掌舵過礁',
          '左右拖動船身閃避暗礁，平安航行 20 秒！',
          ['每平安航行一段時間即累積賞銀，撐滿 20 秒得大獎', '可手指按住螢幕左右拖舵，或用左搖桿/十字鍵操控', '撞上暗礁立即觸礁結束！'],
          clamp((introUntil - nowMs) / 5000, 0, 1),
          true,
        );
        return;
      }

      const sec = Math.min(SS_HELM.secs, ((phase === 'play' ? nowMs : won ? t0 + SS_HELM.secs * 1000 : wreckAt) - t0) / 1000);
      const prize = helmPrize(Math.floor(sec), ask.index, SS_HELM.every, SS_HELM.per);
      const rwDraw = geo.rw * SX;
      const rhDraw = geo.rw * SY;
      for (const r of rocks) {
        bank.drawPicInBox(`${ART}/rock-${r.kind}.png`, r.x * SX - rwDraw * 0.5 + shX, r.y * SY - rhDraw * 0.5 + shY, rwDraw, rhDraw, 'contain');
      }

      const wreckU = phase !== 'play' && !won ? clamp((nowMs - wreckAt) / 700, 0, 1) : 0;
      const sc = 1 - 0.14 * wreckU;
      const swDraw = geo.sw * SX * sc;
      const shDraw = geo.sw * 1.16 * SY * sc;
      const scx = shipX * SX + shX;
      const scy = geo.sy * SY + shY + wreckU * 14;
      const angRad = ((shipBankDeg + wreckDir * 38 * wreckU) * Math.PI) / 180;
      const shipAlpha = Math.round(255 * (1 - 0.72 * wreckU));
      const junkTex = bank.pic(`${ART}/junk.png`, false);
      if (junkTex) {
        drawRotatedQuad4(junkTex.id, scx, scy, swDraw, shDraw, angRad, argb(shipAlpha, 255, 255, 255));
      } else {
        bank.drawPicInBox(`${ART}/junk.png`, scx - swDraw * 0.5, scy - shDraw * 0.5, swDraw, shDraw, 'contain', argb(shipAlpha, 255, 255, 255));
      }
      if (phase === 'wreck' || (phase === 'banner' && !won)) {
        const bu = clamp((nowMs - wreckAt) / 860, 0, 1);
        const bSc = bu < 0.3 ? 0.35 + (bu / 0.3) * 0.8 : 1.15 - ((bu - 0.3) / 0.7) * 0.15;
        const bAlpha = Math.round(255 * (bu < 0.65 ? 1 : 1 - (bu - 0.65) / 0.35));
        const bSz = Math.round(164 * bSc);
        bank.drawPicInBox(`${ART}/boom.png`, scx - bSz * 0.5, scy - bSz * 0.54, bSz, bSz, 'contain', argb(bAlpha, 255, 255, 255));
      }
      drawQmgTopHud(pl, game, title, '獎金', money(prize), clamp(1 - sec / SS_HELM.secs, 0, 1), `${sec.toFixed(1)} / ${SS_HELM.secs} 秒`);

      if (phase === 'banner') {
        drawQmgBanner(
          won,
          won ? '平安過礁 20 秒！神舵手！' : '撞上暗礁了！',
          `航行 ${Math.floor(sec)} 秒・贏得賞銀 ${money(prize)}`,
          clamp((nowMs - bannerAt) / 1450, 0, 1),
        );
      }
    },
  };
}

// ===========================================================================
// 6. Unified Remake Ask & FX Routers
// ===========================================================================
export function createRemakeAskModal(
  game: Game,
  rawAsk: Ask,
  resolve: (ans: Answer) => void,
): ModalView | null {
  const a = rawAsk as unknown as Record<string, unknown>;
  const t = String(a.t);

  if (t === 'casino') return createCasinoTableModal(game, a, ans => resolve(ans as Answer));
  if (t === 'casino-roulette' || t === 'casino-sicbo' || t === 'casino-hilo' || t === 'casino-slot') {
    return createCasinoSquareModal(game, a, ans => resolve(ans as Answer));
  }
  if (t === 'kb-machine') return createKbMachineModal(game, a, ans => resolve(ans as Answer));
  if (t === 'kb-exchange') return createKbExchangeModal(game, a, ans => resolve(ans as Answer));
  if (t === 'kb-dice-keep') return createKbDiceKeepModal(a, ans => resolve(ans as unknown as Answer));
  if (t === 'cn-exam') return createCnExamModal(game, a as unknown as ExamAsk & { set?: string }, v => resolve(v));
  if (t === 'cn-cock') return createCnCockModal(game, a as unknown as CockAsk, ans => resolve(ans as Answer));
  if (t === 'cn-dice-bet') return createCnDiceBetModal(game, a as unknown as DiceBetAsk, v => resolve(v));
  if (t === 'cn-post') return createCnPostModal(game, a, v => resolve(v));
  if (t === 'qm-tiger' || t === 'qm-boar' || t === 'qm-wrestle' || t === 'qm-shell') {
    return createQmMiniModal(game, a, ans => resolve(ans as Answer));
  }
  if (t === 'ss-course') return createSsCourseModal(game, a as unknown as SsCourseAsk, v => resolve(v));
  if (t === 'ss-choice') return createSsChoiceModal(game, a as unknown as SsChoiceAsk, v => resolve(v));
  if (t === 'ss-desk') return createRichSsDeskModal(game, a as unknown as SsDeskAsk, ans => resolve(ans as unknown as Answer));
  if (t === 'ss-game') return createSsGameModal(game, a as unknown as SsGameAsk, ans => resolve(ans as unknown as Answer));
  return null;
}

/** Shared 1:1 Android 1.4.2 Seamless Fullscreen 960x544 Casino Result Shell (VIP Hall or Street Square). */
function drawCasinoResultStage(
  game: Game,
  opts: {
    isHall: boolean;
    gameKind: CasinoGame | 'hilo';
    title: string;
    sub?: string;
    hallLevel?: number;
    capVal?: number;
    poolVal?: number;
    pl?: Game['players'][number];
    bankerPl?: Game['players'][number];
    guestMood?: number;
    bankerMood?: number;
    settled?: boolean;
    hint?: string;
    footLeft?: string;
  },
) {
  const bgPic = `maps/remake/casino/lux/t-${opts.gameKind}.png`;
  draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0c0a08);
  bank.drawPicInBox(bgPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
  draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(62, 0, 0, 0));
  draw.strokeRoundRect(1.5, 1.5, SCREEN_W - 3, SCREEN_H - 3, 6, 2, 0xffc4902c);

  if (opts.isHall) {
    // Exact .cs-head black-glass top bar with live mood expressions (7=happy, 2=sad)!
    const px = 12, py = 8, pw = 456, ph = 52;
    draw.roundRectGradV(px, py, pw, ph, 13, argb(232, 24, 19, 12), argb(242, 8, 6, 4));
    draw.strokeRoundRect(px, py, pw, ph, 13, 1.4, argb(190, 241, 207, 115));
    draw.textFit(T(opts.title), px + 14, py + 11, 224, 24, 0xfff7df8f, 1, 'left');
    const lvX = px + 244, lvY = py + 14;
    draw.roundRectGradV(lvX, lvY, 46, 24, 10, 0xfffff1b0, 0xffc4902c);
    draw.strokeRoundRect(lvX, lvY, 46, 24, 10, 1, 0xfffff2bf);
    draw.textCenter(`Lv${clamp(opts.hallLevel ?? 1, 1, 5)}`, lvX + 23, lvY + 4, 14, 0xff2a1804, 0, false);
    if (opts.capVal !== undefined && opts.capVal > 0) {
      draw.textRight(`贏錢上限 ${fmtCasino(game, opts.capVal)}`, px + pw - 12, py + 9, 12, 0xfff1cf73, 0);
    }
    draw.textRight(`贏了抽水錢 ${Math.round(WATER * 100)}%`, px + pw - 12, py + 28, 12, 0xffd9c79a, 0);

    const drawPerson = (
      rx: number,
      rw: number,
      person: Game['players'][number] | undefined,
      mood: number | undefined,
      topLbl: string,
      botVal: string,
      goldVal: boolean,
    ) => {
      if (person) {
        const ring = rgb(CHARACTERS[person.character]?.color ?? 0x4890e0, 255);
        if (mood !== undefined && opts.settled) {
          draw.circlePortraitExpr(person.character, mood, rx + 24, py + 26, 22, ring, 0xfff1cf73);
        } else {
          draw.circlePortrait(person.character, rx + 24, py + 26, 22, ring, 0xfff1cf73);
        }
      }
      const bx = rx + 50, bw = rw - 50;
      draw.roundRect(bx, py + 4, bw, 44, 10, argb(215, 8, 6, 4));
      draw.strokeRoundRect(bx, py + 4, bw, 44, 10, 1.2, argb(180, 241, 207, 115));
      draw.textFit(topLbl, bx + 9, py + 8, bw - 16, 11, 0xffd9c79a, 0, 'left');
      draw.textFit(botVal, bx + 9, py + 23, bw - 16, 15, goldVal ? 0xfff1cf73 : 0xffffffff, 0, 'left');
    };
    const isHumanBanker = !!opts.bankerPl?.human && !opts.pl?.human;
    drawPerson(480, 222, opts.bankerPl, opts.bankerMood, isHumanBanker ? '你是莊家' : '莊家', opts.bankerPl ? T(game.name(opts.bankerPl.id)) : '莊家', false);
    drawPerson(714, 234, opts.pl, opts.guestMood, opts.pl ? T(game.name(opts.pl.id)) : '訪客', fmtCasino(game, opts.pl?.cash ?? 0), true);

    // Bottom Black-Glass Dock (.cs-bar)
    draw.roundRectGradV(12, 474, SCREEN_W - 24, 58, 14, argb(232, 22, 18, 12), argb(244, 8, 6, 4));
    draw.strokeRoundRect(12, 474, SCREEN_W - 24, 58, 14, 1.3, argb(165, 241, 207, 115));
    if (opts.footLeft) {
      draw.roundRect(24, 486, 268, 34, 11, argb(165, 0, 0, 0));
      draw.strokeRoundRect(24, 486, 268, 34, 11, 1.1, argb(145, 241, 207, 115));
      draw.textFit(T(opts.footLeft), 34, 495, 248, 13, 0xfff7ecd0, 0, 'center');
    }
    draw.textRight(opts.hint ?? '點一下繼續', SCREEN_W - 28, 494, 14, 0xfff1cf73, 1);
  } else {
    // Exact .sq-head + .sq-foot black-glass Street Square chrome!
    const HEAD_H = 58, FOOT_Y = 472;
    draw.gradRectV(0, 0, SCREEN_W, HEAD_H, argb(236, 22, 18, 12), argb(242, 8, 6, 4));
    draw.rect(0, HEAD_H - 1.5, SCREEN_W, 1.5, argb(170, 241, 207, 115));
    draw.text(T(opts.title), 20, 10, 26, 0xfff6df8c, 1);
    const titleW = texts.measure(T(opts.title), 26, 1) + 34;
    if (opts.sub) draw.textFit(T(opts.sub), titleW, 20, 560 - titleW, 12, 0xffd9c79a, 0, 'left');
    const poolVal = opts.poolVal ?? -1;
    const drawStat = (sx: number, sw: number, lbl: string, val: string, goldVal: boolean) => {
      draw.roundRect(sx, 8, sw, 42, 9, argb(145, 0, 0, 0));
      draw.strokeRoundRect(sx, 8, sw, 42, 9, 1.2, argb(135, 241, 207, 115));
      draw.textRight(lbl, sx + sw - 10, 11, 11, 0xffcdbb8c, 0);
      draw.textRight(val, sx + sw - 10, 26, 16, goldVal ? 0xfff1cf73 : 0xffffffff, 0, false);
    };
    drawStat(SCREEN_W - 156, 140, poolVal < 0 ? '莊家' : '公共獎池', poolVal < 0 ? '獎金無限' : fmtCasino(game, poolVal), true);
    drawStat(SCREEN_W - 318, 152, `${opts.pl ? T(game.name(opts.pl.id)) : ''}・現金`, fmtCasino(game, opts.pl?.cash ?? 0), false);

    draw.gradRectV(0, FOOT_Y, SCREEN_W, SCREEN_H - FOOT_Y, argb(236, 22, 18, 12), argb(246, 8, 6, 4));
    draw.rect(0, FOOT_Y, SCREEN_W, 1.5, argb(170, 241, 207, 115));
    if (opts.footLeft) draw.textFit(T(opts.footLeft), 24, FOOT_Y + 24, 580, 15, 0xfff7ecd0, 0, 'left');
    draw.textRight(opts.hint ?? '點一下繼續', SCREEN_W - 24, FOOT_Y + 24, 15, 0xfff1cf73, 1);
  }
}

/** Shared perspective-aware Hall Payout Banner (pops in center then smoothly docks onto bottom bar — 1:1 casino.ts:963-1018!). */
function drawCasinoHallBanner(
  game: Game,
  opts: {
    pl?: Game['players'][number];
    bankerPl?: Game['players'][number];
    net: number;
    water: number;
    why?: string;
    all?: boolean;
    mult?: number;
    lineTxt?: string;
    sinceSettleMs: number;
    dockAtMs?: number;
  },
) {
  const { pl, bankerPl, net, water, why, all, mult, lineTxt, sinceSettleMs } = opts;
  const dockAt = opts.dockAtMs ?? 900;
  const iBank = !!bankerPl?.human && !pl?.human;
  const iPlay = !!pl?.human;
  const who = pl ? T(game.name(pl.id)) : '訪客';
  const bkName = bankerPl ? T(game.name(bankerPl.id)) : '莊家';

  let title = '平手';
  let amtStr = '';
  let good = false;
  let neutral = net === 0;
  let sub = '退回賭注';
  const bigPrefix = why ? `${why}${all ? `（全部${isChipMode(game) ? '籌碼' : '現金'}）` : mult && mult > 1 ? ` ×${mult}` : ''}・` : '';

  if (net !== 0) {
    if (iBank) {
      good = net < 0;
      title = net > 0 ? `${who} 贏了你` : `${who} 輸給你`;
      amtStr = net > 0 ? `−${fmtCasino(game, net - water)}` : `+${fmtCasino(game, -net)}`;
      sub = net > 0 ? '你（莊家）付出' : `${bigPrefix}你（莊家）收下`;
    } else if (iPlay) {
      good = net > 0;
      title = net > 0 ? '你贏了' : `你輸給${bkName}`;
      amtStr = net > 0 ? `+${fmtCasino(game, net - water)}` : `−${fmtCasino(game, -net)}`;
      sub = net > 0 ? `${bkName}付出` : `${bigPrefix}付給${bkName}`;
    } else {
      good = net > 0;
      title = net > 0 ? `${who} 贏` : `${who} 輸`;
      amtStr = net > 0 ? `+${fmtCasino(game, net - water)}` : `−${fmtCasino(game, -net)}`;
      sub = net > 0 ? `${bkName}付出` : `${bigPrefix}付給${bkName}`;
    }
  }

  const waterBreakdown =
    water > 0 && net > 0
      ? `${iBank ? `${who}贏` : iPlay ? '你贏' : `${who}贏`} ${fmtCasino(game, net)} − 水錢 ${Math.round((water / net) * 100)}% ${fmtCasino(game, water)}（歸${iBank ? '你' : bkName}）= ${iBank ? '你付' : iPlay ? '你實得' : '實得'} ${fmtCasino(game, net - water)}`
      : '';

  // Pop in center (0..240ms), hold center, then smoothly glide to bottom-right dock (dockAt..dockAt+340ms)!
  const dockU = clamp((sinceSettleMs - dockAt) / 340, 0, 1);
  const dockEase = dockU * dockU * (3 - 2 * dockU);

  const bwFull = waterBreakdown ? 560 : 468;
  const bhFull = waterBreakdown ? 114 : 92;
  const cxFull = SCREEN_W * 0.5;
  const cyFull = 278;

  const bwDock = 516;
  const bhDock = 48;
  const cxDock = 572;
  const cyDock = 503;

  const scPop = 0.72 + 0.28 * popEase(sinceSettleMs, 240);
  const bw = (bwFull + (bwDock - bwFull) * dockEase) * scPop;
  const bh = (bhFull + (bhDock - bhFull) * dockEase) * scPop;
  const cx = cxFull + (cxDock - cxFull) * dockEase;
  const cy = cyFull + (cyDock - cyFull) * dockEase;
  const bx = cx - bw * 0.5;
  const by = cy - bh * 0.5;

  const bgTop = neutral ? argb(238, 36, 46, 66) : good ? argb(242, 18, 92, 44) : argb(242, 110, 22, 28);
  const bgBot = neutral ? argb(246, 16, 22, 34) : good ? argb(248, 8, 42, 20) : argb(248, 48, 8, 12);
  const rim = neutral ? 0xffb8d0e8 : good ? 0xfffff078 : 0xffff9a98;
  const amtCol = neutral ? 0xffe0eeff : good ? 0xff7cff98 : 0xffff7878;

  draw.roundRectGradV(bx, by, bw, bh, 13, bgTop, bgBot);
  draw.strokeRoundRect(bx, by, bw, bh, 13, 2, rim);

  if (dockEase > 0.65) {
    // Compact dual-line docked bar neatly centered inside [479..527] between left bet pill and right continue hint!
    const l1Y = Math.round(by + bh * 0.31 - texts.inkMid(16, 1));
    const l2Y = Math.round(by + bh * 0.74 - texts.inkMid(11, 0));
    draw.textFit(T(`${title}${amtStr ? ` ${amtStr}` : ''}`), bx + 14, l1Y, bw - 28, 16, amtCol, 1, 'center');
    draw.textFit(T(waterBreakdown || (lineTxt ? `${lineTxt} · ${sub}` : sub)), bx + 14, l2Y, bw - 28, 11, 0xfffff2cc, 0, 'center');
  } else {
    draw.textFit(T(`${title}${amtStr ? `  ${amtStr}` : ''}`), bx + 14, by + 10, bw - 28, 25, amtCol, 1, 'center');
    if (lineTxt) draw.textFit(T(lineTxt), bx + 14, by + 44, bw - 28, 13, 0xfffff4cc, 0, 'center');
    if (waterBreakdown) {
      draw.textFit(T(waterBreakdown), bx + 14, by + 66, bw - 28, 12, 0xfff1cf73, 0, 'center');
      draw.textFit(T(sub), bx + 14, by + 88, bw - 28, 12, 0xffdfd2b0, 0, 'center');
    } else {
      draw.textFit(T(sub), bx + 14, by + 64, bw - 28, 13, 0xffdfd2b0, 0, 'center');
    }
  }
}

/**
 * 1:1 Android 1.4.2 5x3 Luxury Video Slot Show (slot-show.ts + slot-show.css):
 * Fullscreen 960x544 cabinet with real vertical scrolling strips, bounce overshoot, scatter/bonus tease glow,
 * 財神降臨, flying 元寶 meter collection, interactive 12-chest picker, full Hold & Spin with coin-by-coin collection,
 * full Free Games (scatter + wheel in exact upstream order), 12-slice 福神轉盤 with center 福神, and fullscreen 6-tier Big Win!
 */
function createSlot5ShowModal(game: Game, ev: FxEvent, resolve: () => void): ModalView {
  const d = (ev.data ?? {}) as Record<string, unknown>;
  const pl = ev.p !== undefined && game.isPlayerId(ev.p) ? game.players[ev.p] : undefined;
  const rawSpins = Array.isArray(d.spins) ? (d.spins as Partial<SlotSpinShow>[]) : [];
  const spins: Partial<SlotSpinShow>[] = rawSpins.length > 0 ? rawSpins : [{ grid: lastSlotGrid, coins: lastSlotCoins, win: 0, points: 0, got: 0, lines: 20 }];
  const stake = Math.max(100, Number(d.stake ?? 1000));
  const poolVal = Number(d.pool ?? -1);
  const autoPickChests = !pl?.human || !!pl.autopilot;
  const fastBatch = spins.length > 1 || !!d.auto;

  type SlotTier = '' | 'big' | 'mega' | 'super' | 'epic' | 'jackpot' | 'grand';
  const TIER_TEXT: Record<Exclude<SlotTier, ''>, [string, string]> = {
    big: ['大獎', 'BIG WIN'],
    mega: ['巨獎', 'MEGA WIN'],
    super: ['超級巨獎', 'SUPER WIN'],
    epic: ['史詩巨獎', 'EPIC WIN'],
    jackpot: ['頭獎', 'JACKPOT'],
    grand: ['聚寶盆巨獎', 'GRAND'],
  };
  const TIER_RANK: Record<Exclude<SlotTier, ''>, number> = { big: 1, mega: 2, super: 3, epic: 4, jackpot: 5, grand: 6 };
  const TIER_RAIN: Record<Exclude<SlotTier, ''>, number> = { big: 22, mega: 30, super: 38, epic: 46, jackpot: 54, grand: 62 };
  const tierOfSpin = (sp: Partial<SlotSpinShow>): SlotTier => {
    const w = Number(sp.win ?? 0);
    return sp.grand
      ? 'grand'
      : sp.jackpot
        ? 'jackpot'
        : w >= stake * 100
          ? 'epic'
          : w >= stake * 50
            ? 'super'
            : w >= stake * 25
              ? 'mega'
              : w >= stake * 10
                ? 'big'
                : '';
  };
  const LINE_COLS = [
    0xffffd23f, 0xffff4d6d, 0xff4dd2ff, 0xff7dff6a, 0xffff9f1c, 0xffc77dff, 0xffff6ad5, 0xff5cffc4, 0xffffe066, 0xff6a8dff,
    0xffff7b54, 0xffa0ff4d, 0xff4dffea, 0xffff4da6, 0xffffb84d, 0xff9dffb0, 0xffd0a0ff, 0xffff8080, 0xff80c0ff, 0xfffff080,
  ];

  // Preload all cabinet, symbol, face, god & tier textures
  bank.pic('maps/remake/casino/lux/r-lobby.png', false);
  bank.pic('maps/remake/casino/lux/slot-cabinet.png', false);
  for (let si = 0; si <= 8; si++) bank.pic(`maps/remake/casino/lux/sym-${si}.png`, false);
  for (const cid of Object.values(Slot5.SYMBOL_CHAR)) {
    bank.pic(`maps/remake/faces/${cid}-0.png`, false);
    bank.pic(`maps/remake/faces/${cid}-3.png`, false);
    bank.pic(`maps/remake/faces/${cid}-7.png`, false);
  }
  bank.warmSprite('Data', 397, false);
  bank.warmSprite('Data', 396, false);
  bank.warmSprite('Data', 399, false);
  bank.warmSprite('Data', 409, false);
  for (const sp of spins) {
    const tr = tierOfSpin(sp);
    if (tr) {
      bank.pic(`maps/remake/casino/lux/burst-${tr}.png`, false);
      bank.pic(`maps/remake/casino/lux/emblem-${tr}.png`, false);
    }
  }

  // Cabinet geometry (960x544 fullscreen continuous stage!)
  const HEAD_H = 58;
  const FOOT_Y = 494;
  const cabW = 656;
  const cabH = 420;
  const cabX = Math.round((SCREEN_W - cabW) * 0.5);
  const cabY = HEAD_H + Math.round((FOOT_Y - HEAD_H - cabH) * 0.5);
  const winX = cabX + Math.round(cabW * 0.158);
  const winY = cabY + Math.round(cabH * 0.234);
  const winW = Math.round(cabW * 0.696);
  const winH = Math.round(cabH * 0.47);
  const colW = winW / 5;
  const rowH = winH / 3;
  const skipBtnRect = { x: SCREEN_W - 122, y: HEAD_H + 8, w: 108, h: 32 };

  type Phase =
    | 'spin'
    | 'collect'
    | 'wins'
    | 'chest-intro'
    | 'chest-pick'
    | 'chest-reveal'
    | 'hold-intro'
    | 'hold-start'
    | 'hold-roll'
    | 'hold-land'
    | 'hold-collect'
    | 'hold-done'
    | 'free-intro'
    | 'free-spin'
    | 'free-win'
    | 'free-outro'
    | 'wheel-intro'
    | 'wheel-spin'
    | 'wheel-done'
    | 'bigwin'
    | 'spin-end';

  let spinIdx = 0;
  let phase: Phase = 'spin';
  let phaseT0 = host.now();
  let skipAll = false;
  let done = false;

  // Live cabinet display state
  let curGrid: number[][] = lastSlotGrid.map(c => c.slice());
  let curCoins: Slot5.Coins = lastSlotCoins.map(c => c.slice());
  let meterPts = 0;
  let meterTargetPts = 0;
  let meterPulseUntil = 0;
  let msgLeft = fastBatch ? '' : '祝你好運！';
  let amtRight = '';
  let freeMode = false;

  // Vertical scrolling strip state (shared by main spin & free spins!)
  let stripData: number[][] = [];
  let stripTargetGrid: number[][] = curGrid;
  let stripTargetCoins: Slot5.Coins = curCoins;
  let stripStops: number[] = [500, 650, 800, 950, 1100];
  let stripTense: boolean[] = [false, false, false, false, false];
  let stripLanded: boolean[] = [false, false, false, false, false];
  let stripWildFlashAt: number[] = [0, 0, 0, 0, 0];
  let stripActiveWilds = new Set<number>();
  let caishenDropAt = 0;

  // Win display state
  let winEv: Slot5.SpinResult | null = null;
  let winCells = new Set<string>();
  let winTargetAmt = 0;
  let winBaseAmt = 0;
  let winCountMs = 600;
  let winHoldMs = 900;

  // Collect coins flying state
  let flyCoins: { x0: number; y0: number }[] = [];

  // Interactive 12-chest picker state
  let chestOpen: number[] = []; // prize multiplier per index (-1 = closed)
  let chestMissed = new Set<number>();
  let chestPickedCnt = 0;
  let chestTotal = 0;
  let chestFocus = 0;
  let chestNextAutoAt = 0;
  let chestAllOpenedAt = 0;

  // Hold & Spin state
  let holdStepIdx = 0;
  let holdBoard: Slot5.Coins = DEFAULT_SLOT_GRID.map(c => c.map(() => null));
  let holdFresh = new Set<string>();
  let holdLamps = Slot5.HOLD_RESPINS;
  let holdColList: { c: number; r: number; val: number | Slot5.Named }[] = [];
  let holdColIdx = 0;
  let holdColNextAt = 0;
  let holdTotal = 0;

  // Free Games runner state (runs BOTH scatterFrees AND post-wheel wheelFrees!)
  let freeQueue: { grid: number[][]; coins: Slot5.Coins }[] = [];
  let freeTitle = '免費遊戲';
  let freeIdx = 0;
  let freeTotal = 0;
  let freePhaseKind: 'scatter' | 'wheel' = 'scatter';

  // Big Win state
  let bigWinTier: Exclude<SlotTier, ''> = 'big';
  let bigWinAmt = 0;
  let bigWinNextFwAt = 0;
  let bigWinSeeds: { x: number; dur: number; delay: number; sc: number; fr: number; rotSpd: number }[] = [];

  const curSpin = () => spins[spinIdx] ?? spins[spins.length - 1];
  const gridOf = (sp: Partial<SlotSpinShow>): number[][] =>
    Array.isArray(sp.grid) && sp.grid.length >= 5 ? sp.grid : DEFAULT_SLOT_GRID.map(c => c.slice());
  const coinsOf = (sp: Partial<SlotSpinShow>, g: number[][]): Slot5.Coins =>
    Array.isArray(sp.coins) && sp.coins.length >= 5 ? sp.coins : g.map(col => col.map(() => null));

  const persistLast = () => {
    const sp = spins[spins.length - 1];
    if (sp?.grid && sp.grid.length >= 5) {
      lastSlotGrid = sp.grid.map(c => c.slice());
      lastSlotCoins = coinsOf(sp, lastSlotGrid).map(c => c.slice());
    } else {
      lastSlotGrid = curGrid.map(c => c.slice());
      lastSlotCoins = curCoins.map(c => c.slice());
    }
  };

  const finish = () => {
    if (done) return;
    done = true;
    audio.stopSfx(Sfx.slot);
    persistLast();
    resolve();
  };

  const startReelSpin = (
    targetGrid: number[][],
    targetCoins: Slot5.Coins,
    baseMs: number,
    allowTease: boolean,
    wildReels: number[] | undefined,
    nowMs: number,
  ) => {
    const ms = skipAll ? 140 : baseMs;
    stripTargetGrid = targetGrid.map(c => c.slice());
    stripTargetCoins = targetCoins.map(c => c.slice());
    stripData = [];
    stripStops = [];
    stripTense = [];
    stripLanded = [false, false, false, false, false];
    stripWildFlashAt = [0, 0, 0, 0, 0];
    stripActiveWilds = new Set<number>(wildReels ?? []);
    caishenDropAt = wildReels && wildReels.length > 0 ? nowMs : 0;
    if (caishenDropAt > 0) audio.sfx(Sfx.fireworks);

    let at = ms * 0.45;
    let scat = 0;
    let bonus = 0;
    for (let r = 0; r < Slot5.REELS; r++) {
      const tense = allowTease && !skipAll && r >= 2 && (scat >= 2 || (bonus >= 2 && r === 4));
      at += tense ? ms * 1.1 : ms * 0.14;
      stripStops.push(at);
      stripTense.push(tense);
      scat += targetGrid[r].filter(sym => sym === Slot5.SCATTER).length;
      if (r % 2 === 0) bonus += targetGrid[r].includes(Slot5.BONUS) ? 1 : 0;
      const n = Math.max(8, Math.round(at / 48));
      const strip = Slot5.STRIPS[r];
      const col: number[] = [...targetGrid[r]];
      for (let i = 0; i < n; i++) col.push(strip[Math.floor(Math.random() * strip.length)]);
      col.push(...curGrid[r]);
      stripData.push(col);
    }
    winEv = null;
    winCells.clear();
    audio.sfx(Sfx.slot, true);
  };

  const enterBigWinOrEnd = (nowMs: number) => {
    const sp = curSpin();
    meterPts = Number(sp.points ?? meterPts);
    const t = tierOfSpin(sp);
    if (t && !skipAll) {
      bigWinTier = t;
      bigWinAmt = Number(sp.win ?? 0);
      phase = 'bigwin';
      phaseT0 = nowMs;
      bigWinNextFwAt = nowMs + 1400;
      const cnt = TIER_RAIN[t];
      bigWinSeeds = Array.from({ length: cnt }, (_, i) => ({
        x: ((i * 73 + 19) % 94) + 3,
        dur: 1650 + ((i * 239) % 1700),
        delay: ((i * 157) % 1800),
        sc: 0.55 + ((i * 31) % 65) / 100,
        fr: i % 8,
        rotSpd: (i % 2 ? 1 : -1) * (2.2 + (i % 4) * 0.8),
      }));
      audio.sfx(Sfx.fireworks);
      return;
    }
    const w = Number(sp.win ?? 0);
    msgLeft = w > 0 ? '本局贏' : '';
    amtRight = w > 0 ? fmtCasino(game, w) : '';
    phase = 'spin-end';
    phaseT0 = nowMs;
  };

  const enterWheelOrBigWin = (nowMs: number) => {
    const sp = curSpin();
    if (sp.wheel && !skipAll) {
      meterPts = Slot5.METER;
      phase = 'wheel-intro';
      phaseT0 = nowMs;
      audio.sfx(Sfx.fireworks);
      return;
    }
    enterBigWinOrEnd(nowMs);
  };

  const enterScatterFreesOrWheel = (nowMs: number) => {
    const sp = curSpin();
    const sf = Number(sp.scatterFrees ?? 0);
    const list = Array.isArray(sp.frees) ? sp.frees.slice(0, sf) : [];
    if (sf > 0 && list.length > 0 && !skipAll) {
      freeQueue = list;
      freeTitle = '免費遊戲';
      freeIdx = 0;
      freeTotal = 0;
      freePhaseKind = 'scatter';
      phase = 'free-intro';
      phaseT0 = nowMs;
      audio.sfx(Sfx.fireworks);
      return;
    }
    enterWheelOrBigWin(nowMs);
  };

  const enterHoldOrScatterFrees = (nowMs: number) => {
    const sp = curSpin();
    if (sp.hold && !skipAll) {
      holdStepIdx = 0;
      holdBoard = sp.hold.start.map(c => c.slice());
      holdFresh = new Set<string>();
      holdLamps = Slot5.HOLD_RESPINS;
      holdTotal = 0;
      phase = 'hold-intro';
      phaseT0 = nowMs;
      audio.sfx(Sfx.fireworks);
      return;
    }
    enterScatterFreesOrWheel(nowMs);
  };

  const enterChestOrHold = (nowMs: number) => {
    const sp = curSpin();
    if (sp.chest && !skipAll) {
      chestOpen = Array(sp.chest.chests.length).fill(-1);
      chestMissed = new Set<number>();
      chestPickedCnt = 0;
      chestTotal = 0;
      chestFocus = 0;
      chestAllOpenedAt = 0;
      phase = 'chest-intro';
      phaseT0 = nowMs;
      audio.sfx(Sfx.fireworks);
      return;
    }
    enterHoldOrScatterFrees(nowMs);
  };

  const enterMainWins = (nowMs: number) => {
    const sp = curSpin();
    const linesPlayed = clamp(Number(sp.lines ?? 20), 1, 20);
    const evRes = Slot5.evaluate(curGrid, 1, curCoins, false, linesPlayed);
    const amt = Math.round((evRes.pay * stake) / 100) * 100;
    if ((evRes.wins.length === 0 && evRes.scatters < 3) || skipAll) {
      enterChestOrHold(nowMs);
      return;
    }
    winEv = evRes;
    winCells = new Set<string>();
    for (const wl of evRes.wins) {
      const rows = Slot5.LINES[wl.line];
      for (let r = 0; r < wl.count; r++) winCells.add(`${r}-${rows[r]}`);
    }
    if (evRes.scatters >= 3) {
      curGrid.forEach((col, r) => col.forEach((sym, row) => { if (sym === Slot5.SCATTER) winCells.add(`${r}-${row}`); }));
    }
    winBaseAmt = 0;
    winTargetAmt = amt;
    winCountMs = Math.min(1300, 300 + (amt / stake) * 60);
    winHoldMs = fastBatch ? 480 : 900;
    if (amt > 0) {
      audio.sfx(amt >= stake * 5 ? Sfx.fireworks : Sfx.points);
      msgLeft = evRes.wins.length > 1
        ? `${evRes.wins.length} 條線中獎`
        : evRes.wins.length
          ? `${Slot5.SYMBOLS[evRes.wins[0].symbol]} ×${evRes.wins[0].count}`
          : '金骰子';
    }
    phase = 'wins';
    phaseT0 = nowMs;
  };

  const startSpinAt = (idx: number, nowMs: number) => {
    spinIdx = idx;
    const sp = curSpin();
    const g = gridOf(sp);
    const cs = coinsOf(sp, g);
    const ptsBefore = Math.max(0, (sp.wheel ? Number(sp.points ?? 0) + Slot5.METER : Number(sp.points ?? 0)) - Number(sp.got ?? 0));
    meterPts = ptsBefore;
    meterTargetPts = Math.min(Slot5.METER, ptsBefore + g.flat().filter(sym => sym === Slot5.COIN).length);
    msgLeft = fastBatch ? `第 ${idx + 1}/${spins.length} 局` : '祝你好運！';
    amtRight = '';
    freeMode = false;
    phase = 'spin';
    phaseT0 = nowMs;
    startReelSpin(g, cs, fastBatch ? 700 : 1100, true, sp.wildReels, nowMs);
  };

  const openChestAt = (idx: number, nowMs: number) => {
    const ch = curSpin().chest;
    if (!ch || idx < 0 || idx >= chestOpen.length || chestOpen[idx] >= 0 || chestPickedCnt >= ch.picks.length) return;
    const prize = ch.chests[ch.picks[chestPickedCnt]];
    chestOpen[idx] = prize;
    chestPickedCnt++;
    chestTotal += prize * stake;
    audio.sfx(prize >= 10 ? Sfx.fireworks : Sfx.points);
    if (chestPickedCnt >= ch.picks.length) {
      chestAllOpenedAt = nowMs;
    } else {
      chestNextAutoAt = nowMs + (skipAll ? 80 : autoPickChests ? 650 : 3500);
    }
  };

  // Start Spin 0 immediately!
  startSpinAt(0, phaseT0);

  const triggerSkipAll = (nowMs: number) => {
    if (skipAll) return;
    skipAll = true;
    audio.stopSfx(Sfx.slot);
    // Jump cleanly to the final spin settled state!
    const lastSp = spins[spins.length - 1];
    spinIdx = spins.length - 1;
    curGrid = gridOf(lastSp).map(c => c.slice());
    curCoins = coinsOf(lastSp, curGrid).map(c => c.slice());
    meterPts = Number(lastSp.points ?? meterPts);
    freeMode = false;
    winEv = null;
    winCells.clear();
    const w = Number(lastSp.win ?? 0);
    msgLeft = w > 0 ? '本局贏' : '';
    amtRight = w > 0 ? fmtCasino(game, w) : '';
    phase = 'spin-end';
    phaseT0 = nowMs;
  };

  return {
    blocksBoard: true,
    onDispose: () => {
      audio.stopSfx(Sfx.slot);
      persistLast();
    },
    update(_dt, nowMs) {
      const el = nowMs - phaseT0;
      const sp = curSpin();

      // Top-right 跳過 ▶▶ button tap (or cancel key) skips entire show immediately!
      if (input.tapped && !skipAll && phase !== 'spin-end' && input.hitTap(skipBtnRect.x, skipBtnRect.y, skipBtnRect.w, skipBtnRect.h)) {
        input.consumeTap();
        audio.ui('click');
        triggerSkipAll(nowMs);
        return;
      }
      if (input.cancel && el >= 220) {
        triggerSkipAll(nowMs);
        return;
      }

      // Interactive 12-Chest Picker input handling!
      if (phase === 'chest-pick' && sp.chest) {
        const ch = sp.chest;
        if (chestAllOpenedAt > 0) {
          if (nowMs - chestAllOpenedAt >= 750 || input.tapped || input.confirm) {
            if (input.tapped) input.consumeTap();
            // Fill missed chests greyed out!
            const rest = ch.chests.filter((_, i) => !ch.picks.includes(i));
            let ri = 0;
            for (let i = 0; i < chestOpen.length; i++) {
              if (chestOpen[i] < 0) {
                chestOpen[i] = rest[ri++] ?? 1;
                chestMissed.add(i);
              }
            }
            phase = 'chest-reveal';
            phaseT0 = nowMs;
          }
          return;
        }
        if (input.dirX !== 0) {
          const row = Math.floor(chestFocus / 6);
          const col = (chestFocus % 6 + input.dirX + 6) % 6;
          chestFocus = row * 6 + col;
          audio.ui('hover');
        }
        if (input.dirY !== 0) {
          chestFocus = (chestFocus + 6) % 12;
          audio.ui('hover');
        }
        if (input.confirm) {
          if (chestOpen[chestFocus] < 0) openChestAt(chestFocus, nowMs);
          else {
            const nxt = chestOpen.findIndex(v => v < 0);
            if (nxt >= 0) openChestAt(nxt, nowMs);
          }
          return;
        }
        if (input.tapped) {
          const cellW = 104, cellH = 104, gap = 14;
          const gx0 = Math.round((SCREEN_W - (6 * cellW + 5 * gap)) * 0.5);
          const gy0 = 176;
          for (let i = 0; i < 12; i++) {
            const cx = gx0 + (i % 6) * (cellW + gap);
            const cy = gy0 + Math.floor(i / 6) * (cellH + gap);
            if (input.hitTap(cx, cy, cellW, cellH)) {
              input.consumeTap();
              chestFocus = i;
              if (chestOpen[i] < 0) openChestAt(i, nowMs);
              return;
            }
          }
        }
        if (nowMs >= chestNextAutoAt) {
          const freeIdxs = chestOpen.map((v, i) => (v < 0 ? i : -1)).filter(i => i >= 0);
          if (freeIdxs.length > 0) {
            const pick = freeIdxs[Math.floor(Math.random() * freeIdxs.length)];
            openChestAt(pick, nowMs);
          }
        }
        return;
      }

      // Generic tap-to-advance wait phases (not during spin/roll/wheel-spin unless user taps 跳過)
      const tappedNow = input.tapped || input.confirm;
      if (input.tapped) input.consumeTap();

      if (phase === 'spin' || phase === 'free-spin') {
        let allLanded = true;
        for (let r = 0; r < Slot5.REELS; r++) {
          if (!stripLanded[r]) {
            if (el >= stripStops[r]) {
              stripLanded[r] = true;
              audio.ui('click');
              if (stripActiveWilds.has(r)) stripWildFlashAt[r] = nowMs;
              if (stripTargetGrid[r].includes(Slot5.SCATTER) || stripTargetGrid[r].includes(Slot5.BONUS)) {
                audio.sfx(Sfx.points);
              }
            } else {
              allLanded = false;
            }
          }
        }
        if (allLanded) {
          audio.stopSfx(Sfx.slot);
          curGrid = stripTargetGrid.map(c => c.slice());
          curCoins = stripTargetCoins.map(c => c.slice());
          if (phase === 'spin') {
            // Check for flying coins into meter
            flyCoins = [];
            curGrid.forEach((col, r) =>
              col.forEach((sym, row) => {
                if (sym === Slot5.COIN) {
                  flyCoins.push({ x0: winX + (r + 0.5) * colW, y0: winY + (row + 0.5) * rowH });
                }
              }),
            );
            if (flyCoins.length > 0 && !skipAll) {
              audio.sfx(Sfx.points);
              phase = 'collect';
              phaseT0 = nowMs;
            } else {
              meterPts = meterTargetPts;
              enterMainWins(nowMs);
            }
          } else {
            // Free game spin landed -> evaluate with FREE_MULT!
            const linesPlayed = clamp(Number(sp.lines ?? 20), 1, 20);
            const evRes = Slot5.evaluate(curGrid, Slot5.FREE_MULT, curCoins, true, linesPlayed);
            const won = Math.round((evRes.pay * stake) / 100) * 100;
            winEv = evRes;
            winCells = new Set<string>();
            for (const wl of evRes.wins) {
              const rows = Slot5.LINES[wl.line];
              for (let r = 0; r < wl.count; r++) winCells.add(`${r}-${rows[r]}`);
            }
            winBaseAmt = freeTotal;
            freeTotal += won;
            winTargetAmt = freeTotal;
            winCountMs = Math.min(900, 260 + (won / stake) * 50);
            winHoldMs = won > 0 ? 520 : 280;
            if (won > 0) audio.sfx(won >= stake * 5 ? Sfx.fireworks : Sfx.points);
            msgLeft = `${freeTitle} ${freeIdx + 1} / ${freeQueue.length}`;
            amtRight = freeTotal > 0 ? fmtCasino(game, freeTotal) : '';
            phase = 'free-win';
            phaseT0 = nowMs;
          }
        }
        return;
      }

      if (phase === 'collect') {
        if (el >= 650 || (el >= 220 && tappedNow)) {
          meterPts = meterTargetPts;
          meterPulseUntil = nowMs + 550;
          enterMainWins(nowMs);
        }
        return;
      }

      if (phase === 'wins') {
        const countU = clamp(el / Math.max(1, winCountMs), 0, 1);
        const disp = Math.round((winTargetAmt * (1 - (1 - countU) * (1 - countU))) / 100) * 100;
        amtRight = winTargetAmt > 0 ? fmtCasino(game, countU >= 1 ? winTargetAmt : disp) : '';
        if (el >= winCountMs + winHoldMs || (el >= 260 && tappedNow)) {
          amtRight = winTargetAmt > 0 ? fmtCasino(game, winTargetAmt) : '';
          winEv = null;
          winCells.clear();
          enterChestOrHold(nowMs);
        }
        return;
      }

      if (phase === 'chest-intro') {
        if (el >= 1400 || (el >= 260 && tappedNow)) {
          phase = 'chest-pick';
          phaseT0 = nowMs;
          chestNextAutoAt = nowMs + (autoPickChests ? 650 : 3500);
        }
        return;
      }

      if (phase === 'chest-reveal') {
        if (el >= 1450 || (el >= 260 && tappedNow)) {
          msgLeft = '寶箱';
          amtRight = fmtCasino(game, chestTotal);
          enterHoldOrScatterFrees(nowMs);
        }
        return;
      }

      if (phase === 'hold-intro') {
        if (el >= 1700 || (el >= 260 && tappedNow)) {
          phase = 'hold-start';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'hold-start' && sp.hold) {
        if (el >= 800 || (el >= 240 && tappedNow)) {
          if (sp.hold.steps.length > 0) {
            holdStepIdx = 0;
            audio.sfx(Sfx.slot, true);
            phase = 'hold-roll';
            phaseT0 = nowMs;
          } else {
            // Collect immediately
            holdColList = [];
            holdBoard.forEach((col, c) => col.forEach((v, r) => { if (v !== null) holdColList.push({ c, r, val: v }); }));
            holdColIdx = 0;
            holdColNextAt = nowMs + 140;
            msgLeft = '聚寶盆';
            amtRight = fmtCasino(game, 0);
            phase = 'hold-collect';
            phaseT0 = nowMs;
          }
        }
        return;
      }

      if (phase === 'hold-roll' && sp.hold) {
        if (el >= (skipAll ? 120 : 650)) {
          audio.stopSfx(Sfx.slot);
          const stepBoard = sp.hold.steps[holdStepIdx];
          holdFresh = new Set<string>();
          stepBoard.forEach((col, c) =>
            col.forEach((v, r) => {
              if (v !== null && holdBoard[c]?.[r] === null) holdFresh.add(`${c}-${r}`);
            }),
          );
          holdLamps = holdFresh.size > 0 ? Slot5.HOLD_RESPINS : Math.max(0, holdLamps - 1);
          holdBoard = stepBoard.map(c => c.slice());
          if (holdFresh.size > 0) audio.sfx(Sfx.points);
          else audio.ui('click');
          phase = 'hold-land';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'hold-land' && sp.hold) {
        const waitMs = holdFresh.size > 0 ? 780 : 440;
        if (el >= waitMs || (el >= 200 && tappedNow)) {
          holdStepIdx++;
          if (holdStepIdx < sp.hold.steps.length) {
            audio.sfx(Sfx.slot, true);
            phase = 'hold-roll';
            phaseT0 = nowMs;
          } else {
            holdColList = [];
            holdBoard.forEach((col, c) => col.forEach((v, r) => { if (v !== null) holdColList.push({ c, r, val: v }); }));
            holdColIdx = 0;
            holdTotal = 0;
            holdColNextAt = nowMs + 120;
            msgLeft = '聚寶盆';
            amtRight = fmtCasino(game, 0);
            phase = 'hold-collect';
            phaseT0 = nowMs;
          }
        }
        return;
      }

      if (phase === 'hold-collect' && sp.hold) {
        if (holdColIdx < holdColList.length && nowMs >= holdColNextAt) {
          const item = holdColList[holdColIdx++];
          const add = (typeof item.val === 'number' ? item.val : Slot5.NAMED[item.val]) * stake;
          holdTotal += add;
          msgLeft = typeof item.val === 'string' ? `${item.val}！` : '聚寶盆';
          amtRight = fmtCasino(game, holdTotal);
          audio.sfx(typeof item.val === 'string' ? Sfx.fireworks : Sfx.points);
          holdColNextAt = nowMs + (typeof item.val === 'string' ? 620 : 160);
        } else if (holdColIdx >= holdColList.length && nowMs >= holdColNextAt) {
          if (sp.hold.grand) {
            holdTotal += Slot5.NAMED.GRAND * stake;
            msgLeft = '全滿！GRAND';
            amtRight = fmtCasino(game, holdTotal);
            audio.sfx(Sfx.fireworks);
          }
          phase = 'hold-done';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'hold-done') {
        if (el >= 900 || (el >= 220 && tappedNow)) {
          enterScatterFreesOrWheel(nowMs);
        }
        return;
      }

      if (phase === 'free-intro') {
        if (el >= 1650 || (el >= 260 && tappedNow)) {
          freeMode = true;
          freeIdx = 0;
          const fg = freeQueue[0];
          msgLeft = `${freeTitle} 1 / ${freeQueue.length}`;
          amtRight = '';
          phase = 'free-spin';
          phaseT0 = nowMs;
          startReelSpin(fg.grid, fg.coins, 600, false, undefined, nowMs);
        }
        return;
      }

      if (phase === 'free-win') {
        const countU = clamp(el / Math.max(1, winCountMs), 0, 1);
        const disp = Math.round((winBaseAmt + (winTargetAmt - winBaseAmt) * countU) / 100) * 100;
        amtRight = winTargetAmt > 0 ? fmtCasino(game, countU >= 1 ? winTargetAmt : disp) : '';
        if (el >= winCountMs + winHoldMs || (el >= 200 && tappedNow)) {
          amtRight = freeTotal > 0 ? fmtCasino(game, freeTotal) : '';
          winEv = null;
          winCells.clear();
          freeIdx++;
          if (freeIdx < freeQueue.length) {
            const fg = freeQueue[freeIdx];
            msgLeft = `${freeTitle} ${freeIdx + 1} / ${freeQueue.length}`;
            phase = 'free-spin';
            phaseT0 = nowMs;
            startReelSpin(fg.grid, fg.coins, 580, false, undefined, nowMs);
          } else {
            freeMode = false;
            audio.sfx(Sfx.fireworks);
            phase = 'free-outro';
            phaseT0 = nowMs;
          }
        }
        return;
      }

      if (phase === 'free-outro') {
        if (el >= 1550 || (el >= 260 && tappedNow)) {
          if (freePhaseKind === 'scatter') enterWheelOrBigWin(nowMs);
          else enterBigWinOrEnd(nowMs);
        }
        return;
      }

      if (phase === 'wheel-intro') {
        if (el >= 1350 || (el >= 260 && tappedNow)) {
          audio.sfx(Sfx.slot, true);
          phase = 'wheel-spin';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'wheel-spin' && sp.wheel) {
        if (el >= 3800) {
          audio.stopSfx(Sfx.slot);
          audio.sfx(Sfx.fireworks);
          phase = 'wheel-done';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'wheel-done' && sp.wheel) {
        if (el >= 1750 || (el >= 260 && tappedNow)) {
          const sf = Number(sp.scatterFrees ?? 0);
          const wfList = Array.isArray(sp.frees) ? sp.frees.slice(sf) : [];
          if (wfList.length > 0 && !skipAll) {
            freeQueue = wfList;
            freeTitle = '福神送的免費遊戲';
            freeIdx = 0;
            freeTotal = 0;
            freePhaseKind = 'wheel';
            phase = 'free-intro';
            phaseT0 = nowMs;
            audio.sfx(Sfx.fireworks);
          } else {
            enterBigWinOrEnd(nowMs);
          }
        }
        return;
      }

      if (phase === 'bigwin') {
        const rank = TIER_RANK[bigWinTier];
        const rollMs = [0, 2200, 2800, 3400, 4000, 4600, 5200][rank];
        if (nowMs >= bigWinNextFwAt && el < rollMs + 600) {
          bigWinNextFwAt = nowMs + 1400;
          audio.sfx(Sfx.fireworks);
        }
        if (el >= rollMs + 1500 || (el >= 340 && tappedNow)) {
          const w = Number(sp.win ?? 0);
          msgLeft = w > 0 ? '本局贏' : '';
          amtRight = w > 0 ? fmtCasino(game, w) : '';
          phase = 'spin-end';
          phaseT0 = nowMs;
        }
        return;
      }

      if (phase === 'spin-end') {
        if (el >= (skipAll ? 220 : spins.length > 1 ? 360 : 620) || (el >= 160 && tappedNow)) {
          if (!skipAll && spinIdx + 1 < spins.length) {
            startSpinAt(spinIdx + 1, nowMs);
          } else {
            finish();
          }
        }
      }
    },
    render(nowMs) {
      const el = nowMs - phaseT0;
      const sp = curSpin();
      const linesPlayed = clamp(Number(sp.lines ?? 20), 1, 20);

      // 1. Fullscreen 960x544 r-lobby + Black-Glass Square Header & Footer (continuous with idle console!)
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff3a2a10, 0xff0c0802);
      bank.drawPicInBox('maps/remake/casino/lux/r-lobby.png', 0, HEAD_H, SCREEN_W, FOOT_Y - HEAD_H, 'cover', argb(145, 255, 255, 255));
      draw.rect(0, HEAD_H, SCREEN_W, FOOT_Y - HEAD_H, argb(118, 0, 0, 0));

      draw.gradRectV(0, 0, SCREEN_W, HEAD_H, argb(236, 22, 18, 12), argb(242, 8, 6, 4));
      draw.rect(0, HEAD_H - 1.5, SCREEN_W, 1.5, argb(170, 241, 207, 115));
      draw.text('拉霸機', 20, 10, 26, 0xfff6df8c, 1);
      draw.textFit(`下注 ${fmtCasino(game, stake)} · ${linesPlayed}/20 條線${spins.length > 1 ? ` · 第 ${spinIdx + 1}/${spins.length} 局` : ''}`, 114, 20, 460, 13, 0xffd9c79a, 0, 'left');
      const drawStat = (sx: number, sw: number, lbl: string, val: string, goldVal: boolean) => {
        draw.roundRect(sx, 8, sw, 42, 9, argb(145, 0, 0, 0));
        draw.strokeRoundRect(sx, 8, sw, 42, 9, 1.2, argb(135, 241, 207, 115));
        draw.textRight(lbl, sx + sw - 10, 11, 11, 0xffcdbb8c, 0);
        draw.textRight(val, sx + sw - 10, 26, 16, goldVal ? 0xfff1cf73 : 0xffffffff, 0, false);
      };
      drawStat(SCREEN_W - 156, 140, poolVal < 0 ? '莊家' : '公共獎池', poolVal < 0 ? '獎金無限' : fmtCasino(game, poolVal), true);
      drawStat(SCREEN_W - 318, 152, `${pl ? T(game.name(pl.id)) : ''}・現金`, fmtCasino(game, pl?.cash ?? 0), false);

      draw.gradRectV(0, FOOT_Y, SCREEN_W, SCREEN_H - FOOT_Y, argb(236, 22, 18, 12), argb(246, 8, 6, 4));
      draw.rect(0, FOOT_Y, SCREEN_W, 1.5, argb(170, 241, 207, 115));
      draw.textFit(T(msgLeft || '財神元寶 5×3 拉霸機'), 24, FOOT_Y + 15, 560, 15, 0xfff7ecd0, 0, 'left');
      draw.textRight(phase === 'chest-pick' ? '點寶箱打開（或按確認鍵）' : '點一下快進 · 跳過 ▶▶ 結束本局', SCREEN_W - 24, FOOT_Y + 16, 13, 0xfff1cf73, 0);
      draw.strokeRoundRect(1.5, 1.5, SCREEN_W - 3, SCREEN_H - 3, 6, 2, 0xffc4902c);

      // 2. Centered Full-Size 5x3 Cabinet Chrome (exact slot-show.css marquee + panel + 福神 meter!)
      const mPulse = nowMs < meterPulseUntil ? (meterPulseUntil - nowMs) / 550 : 0;
      drawSlot5CabinetChrome(game, cabX, cabY, cabW, cabH, stake, meterPts, msgLeft, amtRight, { freeMode, meterPulse: mPulse });

      // 3. Inside Cabinet Reel Window (.sx-win)
      const isHoldBoard = phase === 'hold-start' || phase === 'hold-roll' || phase === 'hold-land' || phase === 'hold-collect' || phase === 'hold-done';
      if (isHoldBoard) {
        // 聚寶盆 5x3 Hold & Spin Grid + 3 Re-spin Lamps (exact slot-show.css:86-104!)
        draw.roundRectGradV(winX, winY, winW, winH, 6, 0xff3a2406, 0xff0a0602);
        const rolling = phase === 'hold-roll';
        const flashOn = rolling && Math.floor(nowMs / 65) % 2 === 0;
        const collectedSet = new Set<string>();
        const takingKey = phase === 'hold-collect' && holdColIdx > 0 && holdColIdx <= holdColList.length
          ? `${holdColList[holdColIdx - 1].c}-${holdColList[holdColIdx - 1].r}`
          : '';
        if (phase === 'hold-collect' || phase === 'hold-done') {
          for (let i = 0; i < Math.min(holdColIdx, holdColList.length); i++) {
            const it = holdColList[i];
            if (`${it.c}-${it.r}` !== takingKey) collectedSet.add(`${it.c}-${it.r}`);
          }
        }
        for (let c = 0; c < 5; c++) {
          for (let r = 0; r < 3; r++) {
            const cx = winX + c * colW + 3;
            const cy = winY + r * rowH + 3;
            const cw = colW - 6;
            const ch = rowH - 6;
            const val = holdBoard[c]?.[r];
            const key = `${c}-${r}`;
            if (val === null || val === undefined) {
              draw.roundRect(cx, cy, cw, ch, 8, flashOn ? argb(62, 255, 220, 120) : argb(16, 255, 255, 255));
              draw.strokeRoundRect(cx, cy, cw, ch, 8, 1, argb(72, 255, 220, 120));
            } else {
              const isFresh = phase === 'hold-land' && holdFresh.has(key);
              const sc = isFresh ? 2.1 - 1.1 * popEase(el, 360) : key === takingKey ? 1.18 : collectedSet.has(key) ? 0.92 : 1;
              drawSlot5SymCell(Slot5.COIN, cx, cy, cw, ch, nowMs, {
                dancing: key === takingKey || isFresh,
                dim: collectedSet.has(key),
                coinVal: typeof val === 'number' ? fmtCasino(game, val * stake) : val,
                scale: sc,
              });
            }
          }
        }
        // Re-spin Lamps Bar (.sx-lamps at top 18.5% of cabinet)
        const lW = 112, lH = 22, lX = Math.round(cabX + (cabW - lW) * 0.5), lY = cabY + Math.round(cabH * 0.175);
        draw.roundRect(lX, lY, lW, lH, 11, argb(220, 0, 0, 0));
        draw.strokeRoundRect(lX, lY, lW, lH, 11, 1.2, 0xffc99a3a);
        draw.text('重轉', lX + 10, lY + 4, 12, 0xfff1cf73, 0);
        for (let li = 0; li < 3; li++) {
          const lx = lX + 52 + li * 20;
          const ly = lY + 11;
          const lit = li < holdLamps;
          if (lit) draw.softGlowCircle(lx, ly, 11, 0xffd24a, 165, true);
          draw.circle(lx, ly, 6.5, lit ? 0xffffea88 : 0xff3a2a10);
          draw.strokeEllipse(lx, ly, 6.5, 6.5, 1.2, lit ? 0xffffffff : 0xff8a6a2a, 12);
        }
      } else {
        // Real Vertical Scrolling Reel Strips (clipped cleanly inside winX..winX+winW, winY..winY+winH!)
        const spinning = phase === 'spin' || phase === 'free-spin';
        const showWinners = (phase === 'wins' || phase === 'free-win') && winCells.size > 0;
        draw.pushClip(winX, winY, winW, winH);
        for (let r = 0; r < Slot5.REELS; r++) {
          const rx = winX + r * colW;
          if (spinning && !stripLanded[r] && stripData[r]) {
            const strip = stripData[r];
            const stopMs = Math.max(1, stripStops[r]);
            const u = clamp(el / stopMs, 0, 1);
            // Overshoot bounce curve matching cubic-bezier(.2, .05, .25, 1.06)
            const baseE = 1 - Math.pow(1 - u, 2.75);
            const overshoot = u > 0.72 ? Math.sin(((u - 0.72) / 0.28) * Math.PI) * 0.045 : 0;
            const prog = baseE + overshoot;
            const travelRows = strip.length - 3;
            const startRow = travelRows * (1 - prog);
            const firstIdx = Math.max(0, Math.floor(startRow) - 1);
            const lastIdx = Math.min(strip.length - 1, firstIdx + 5);
            for (let idx = firstIdx; idx <= lastIdx; idx++) {
              const sy = winY + (idx - startRow) * rowH;
              const coinV = idx < 3 ? stripTargetCoins[r]?.[idx] : null;
              drawSlot5SymCell(strip[idx], rx, sy, colW, rowH, nowMs, { coinVal: coinV });
            }
            // Golden pulsing .tease glow when >=2 scatters or >=2 bonuses already landed!
            if (stripTense[r]) {
              const tp = 0.5 + 0.5 * Math.sin(nowMs * 0.022);
              draw.strokeRoundRect(rx + 2, winY + 2, colW - 4, winH - 4, 6, 3, argb(Math.round(170 + 85 * tp), 255, 232, 128));
              draw.rect(rx + 2, winY + 2, colW - 4, winH - 4, argb(Math.round(32 + 34 * tp), 255, 215, 90));
            }
          } else {
            const gCol = spinning ? stripTargetGrid[r] : curGrid[r];
            const cCol = spinning ? stripTargetCoins[r] : curCoins[r];
            for (let row = 0; row < 3; row++) {
              const isWin = showWinners && winCells.has(`${r}-${row}`);
              const isDim = showWinners && !isWin;
              drawSlot5SymCell(gCol[row], rx, winY + row * rowH, colW, rowH, nowMs, {
                dancing: isWin,
                dim: isDim,
                coinVal: cCol?.[row] ?? null,
              });
            }
            // Wild-reel golden landing flash (.sx-reel.wild-reel)
            if (stripWildFlashAt[r] > 0 && nowMs - stripWildFlashAt[r] < 900) {
              const fa = 1 - (nowMs - stripWildFlashAt[r]) / 900;
              draw.rect(rx, winY, colW, winH, argb(Math.round(fa * 165), 255, 230, 120));
            }
          }
        }
        draw.popClip();

        // Draw Glowing Winning Paylines progressively across the 5 reels!
        if (showWinners && winEv && winEv.wins.length > 0) {
          for (let wi = 0; wi < winEv.wins.length; wi++) {
            const wl = winEv.wins[wi];
            const lineU = clamp((el - wi * 80) / 480, 0, 1);
            if (lineU <= 0) continue;
            const rows = Slot5.LINES[wl.line];
            const lCol = LINE_COLS[wl.line % LINE_COLS.length];
            const segs = 4 * lineU;
            for (let c = 0; c < 4; c++) {
              const segF = clamp(segs - c, 0, 1);
              if (segF <= 0) break;
              const x0 = winX + (c + 0.5) * colW;
              const y0 = winY + (rows[c] + 0.5) * rowH;
              const x1 = winX + (c + 1 + 0.5) * colW;
              const y1 = winY + (rows[c + 1] + 0.5) * rowH;
              draw.smoothLine(x0, y0, x0 + (x1 - x0) * segF, y0 + (y1 - y0) * segF, 4.2, lCol);
            }
          }
        }
      }

      // 4. 財神降臨 drop-in overlay while wildReels spin!
      if (caishenDropAt > 0 && nowMs - caishenDropAt < 1800 && sp.wildReels?.length) {
        const cEl = nowMs - caishenDropAt;
        const dropU = clamp(cEl / 480, 0, 1);
        const exitU = cEl > 1400 ? clamp((cEl - 1400) / 400, 0, 1) : 0;
        const cY = cabY + cabH * 0.44 - (1 - popEase(cEl, 480)) * 220 - exitU * 180;
        const cA = Math.round(255 * Math.min(1, dropU * 2.5) * (1 - exitU));
        const fr = Math.floor(cEl / 80) % 8;
        draw.softGlowCircle(SCREEN_W * 0.5, cY - 20, 130, 0xffdc64, Math.round(cA * 0.65), true);
        bank.drawSpriteInBox('Data', 397, fr, SCREEN_W * 0.5 - 92, cY - 120, 184, 184, argb(cA, 255, 255, 255), false, 'contain');
        draw.textCenter('財神降臨！', SCREEN_W * 0.5, cY + 56, 32, argb(cA, 255, 243, 176), 2);
        draw.textCenter(`第 ${sp.wildReels.map(r => r + 1).join('、')} 軸變成財神`, SCREEN_W * 0.5, cY + 96, 15, argb(cA, 255, 255, 255), 1);
      }

      // 5. Flying 元寶 into 集元寶 meter!
      if (phase === 'collect' && flyCoins.length > 0) {
        const u = clamp(el / 650, 0, 1);
        const e = u * u * (3 - 2 * u);
        const tx = cabX + cabW * (0.2 + 0.6 * clamp(meterTargetPts / Slot5.METER, 0, 1));
        const ty = cabY + cabH * 0.93;
        for (let i = 0; i < flyCoins.length; i++) {
          const fc = flyCoins[i];
          const fx = fc.x0 + (tx - fc.x0) * e;
          const fy = fc.y0 + (ty - fc.y0) * e - Math.sin(e * Math.PI) * 56;
          const sz = Math.round(38 * (1 - 0.45 * e));
          bank.drawSpriteInBox('Data', 396, (Math.floor(nowMs / 90) + i) % 8, fx - sz * 0.5, fy - sz * 0.5, sz, sz, argb(Math.round(255 * (1 - 0.25 * e)), 255, 255, 255));
        }
      }

      // 6. Feature Intro/Outro Banners (.sx-banner)
      const drawSxBanner = (title: string, sub: string, borderCol: number, spriteRes?: number, picPath?: string) => {
        const sc = 0.45 + 0.55 * popEase(el, 360);
        const bw = Math.round(440 * sc), bh = Math.round(120 * sc);
        const bx = Math.round((SCREEN_W - bw) * 0.5), by = Math.round(cabY + cabH * 0.47 - bh * 0.5);
        const hasIcon = Boolean(spriteRes || picPath);
        draw.softGlowCircle(SCREEN_W * 0.5, by + bh * 0.5, bw * 0.55, borderCol & 0xffffff, 130, true);
        draw.roundRectGradV(bx, by, bw, bh, 18, argb(246, 80, 50, 10), argb(250, 14, 8, 2));
        draw.strokeRoundRect(bx, by, bw, bh, 18, 2.6, borderCol);
        const bob = Math.sin(nowMs * 0.008) * 4;
        const icoSz = Math.round((spriteRes ? 72 : 68) * Math.min(1, sc));
        if (spriteRes) bank.drawSpriteInBox('Data', spriteRes, 0, SCREEN_W * 0.5 - icoSz * 0.5, by - Math.round(icoSz * 0.62) + bob, icoSz, icoSz, 0xffffffff, false, 'contain');
        else if (picPath) bank.drawPicInBox(picPath, SCREEN_W * 0.5 - icoSz * 0.5, by - Math.round(icoSz * 0.6) + bob, icoSz, icoSz, 'contain');
        const txtA = Math.round(255 * clamp((el - 45) / 140, 0, 1));
        if (txtA > 4) {
          const tPx = hasIcon ? 28 : 30;
          const sPx = hasIcon ? 15 : 16;
          const titleCy = by + bh * (hasIcon ? 0.49 : 0.36);
          const subCy = by + bh * (hasIcon ? 0.79 : 0.71);
          draw.textFit(T(title), bx + 16, Math.round(titleCy - texts.inkMid(tPx, 2)), bw - 32, tPx, argb(txtA, 255, 243, 192), 2, 'center');
          draw.textFit(T(sub), bx + 16, Math.round(subCy - texts.inkMid(sPx, 0)), bw - 32, sPx, argb(txtA, 247, 236, 208), 0, 'center');
        }
      };
      if (phase === 'chest-intro') drawSxBanner('寶箱獎勵！', '十二個寶箱裡選三個打開', 0xfff1cf73, 409);
      else if (phase === 'hold-intro') drawSxBanner('聚寶盆！', '元寶留下・重轉三次・填滿 15 格拿 GRAND', 0xfff1cf73, 396);
      else if (phase === 'free-intro') drawSxBanner(freeTitle, `${freeQueue.length} 局・獎金 ×${Slot5.FREE_MULT}`, 0xff6aff8a, undefined, 'maps/remake/casino/lux/sym-1.png');
      else if (phase === 'free-outro') drawSxBanner('免費遊戲結束', `共贏 ${fmtCasino(game, freeTotal)}`, 0xff6aff8a);
      else if (phase === 'wheel-intro') drawSxBanner('集滿元寶！', '福神轉盤', 0xfff1cf73, 399);

      // 7. Fullscreen 960x544 Interactive 12-Chest Bonus Stage (.sx-chests, 6x2 grid!)
      if ((phase === 'chest-pick' || phase === 'chest-reveal') && sp.chest) {
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, argb(242, 60, 36, 8), argb(248, 6, 4, 1));
        draw.textCenter('選三個寶箱', SCREEN_W * 0.5, 44, 32, 0xfff1cf73, 2);
        draw.textCenter(
          phase === 'chest-pick' ? `點寶箱打開（已開 ${chestPickedCnt}/3・不點會自己開）` : '其餘寶箱獎勵一併揭曉',
          SCREEN_W * 0.5,
          90,
          14,
          0xffd9c79a,
          0,
        );
        const cellW = 104, cellH = 104, gap = 14;
        const gx0 = Math.round((SCREEN_W - (6 * cellW + 5 * gap)) * 0.5);
        const gy0 = 152;
        const chMeta = bank.frameSize('Data', 409, 0);
        const chScale = chMeta ? Math.min((cellW - 20) / Math.max(1, chMeta.w), (cellH - 20) / Math.max(1, chMeta.h)) : 1.5;
        // Pass 1: All 12 chest cell frames & strokes (1 SDF batch!)
        for (let i = 0; i < 12; i++) {
          const cx = gx0 + (i % 6) * (cellW + gap);
          const cy = gy0 + Math.floor(i / 6) * (cellH + gap);
          const opened = chestOpen[i] >= 0;
          const missed = chestMissed.has(i);
          const foc = phase === 'chest-pick' && !opened && i === chestFocus;
          draw.roundRect(cx, cy, cellW, cellH, 14, opened && !missed ? argb(145, 255, 200, 72) : argb(42, 255, 210, 100));
          draw.strokeRoundRect(cx, cy, cellW, cellH, 14, foc ? 3 : opened && !missed ? 2.4 : 1, foc ? 0xfffff6b8 : opened && !missed ? 0xffffd24a : argb(75, 241, 207, 115));
        }
        // Pass 2: All 12 chest sprites (1 sprite texture batch!)
        for (let i = 0; i < 12; i++) {
          const cx = gx0 + (i % 6) * (cellW + gap);
          const cy = gy0 + Math.floor(i / 6) * (cellH + gap);
          const opened = chestOpen[i] >= 0;
          const missed = chestMissed.has(i);
          const wig = !opened ? Math.sin(nowMs * 0.008 + i * 0.65) * 0.07 : 0;
          const chTint = missed ? argb(150, 115, 110, 105) : 0xffffffff;
          const cCenterX = cx + cellW * 0.5;
          const cCenterY = cy + cellH * 0.5 + (opened && !missed ? 8 : 0);
          if (Math.abs(wig) > 0.005) {
            bank.drawSpriteRot('Data', 409, 0, cCenterX, cCenterY, wig, chScale, chScale, chTint, true);
          } else {
            bank.drawSpriteInBox('Data', 409, 0, cx + 10, cy + (opened && !missed ? 18 : 10), cellW - 20, cellH - 20, chTint, false, 'contain');
          }
        }
        // Pass 3: All opened chest prize labels (1 text atlas batch!)
        for (let i = 0; i < 12; i++) {
          if (chestOpen[i] < 0) continue;
          const cx = gx0 + (i % 6) * (cellW + gap);
          const cy = gy0 + Math.floor(i / 6) * (cellH + gap);
          const missed = chestMissed.has(i);
          const pTxt = fmtCasino(game, chestOpen[i] * stake);
          draw.textCenter(pTxt, cx + cellW * 0.5, cy + (missed ? 40 : 12), missed ? 14 : 18, missed ? 0xff9a8a6a : 0xfffff3b0, missed ? 0 : 2, false);
        }
        draw.textCenter(fmtCasino(game, chestTotal), SCREEN_W * 0.5, 424, 38, 0xffffffff, 2, false);
      }

      // 8. Fullscreen 960x544 福神轉盤 Stage (.sx-wheel with center Data#399 福神!)
      if ((phase === 'wheel-spin' || phase === 'wheel-done') && sp.wheel) {
        const wh = sp.wheel;
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, argb(242, 70, 20, 10), argb(248, 6, 2, 1));
        draw.textCenter('福神轉盤', SCREEN_W * 0.5, 26, 32, 0xfff1cf73, 2);

        const u = phase === 'wheel-done' ? 1 : clamp(el / 3800, 0, 1);
        const ease = 1 - Math.pow(1 - u, 3.2);
        const nSlices = Slot5.WHEEL.length;
        const perRad = (Math.PI * 2) / nSlices;
        const targetRot = Math.PI * 12 - wh.stop * perRad;
        const rot = targetRot * ease;
        const wCx = SCREEN_W * 0.5;
        const wCy = 266;
        const R = 166;
        const sliceCols = [0xffb3121e, 0xff1a1a20, 0xffc8901a, 0xff0c6a34];

        draw.softGlowCircle(wCx, wCy, R + 36, 0xffc850, 120, false);
        const wBaseA = rot - Math.PI * 0.5 - 0.5 * perRad;
        // Pass 1: All wheel wedges (1 untextured batch)
        for (let i = 0; i < nSlices; i++) {
          const val = Slot5.WHEEL[i];
          const a0 = wBaseA + i * perRad;
          const a1 = a0 + perRad;
          const isSp = typeof val !== 'number';
          const col = phase === 'wheel-done' && i === wh.stop ? 0xffffdf58 : isSp ? 0xff7a1ac8 : sliceCols[i % 4];
          draw.fillTri(wCx, wCy, wCx + Math.cos(a0) * R, wCy + Math.sin(a0) * R, wCx + Math.cos(a1) * R, wCy + Math.sin(a1) * R, col);
        }
        // Pass 2: All radial dividers + outer golden rim (1 untextured batch)
        for (let i = 0; i < nSlices; i++) {
          const a0 = wBaseA + i * perRad;
          draw.smoothLine(wCx, wCy, wCx + Math.cos(a0) * R, wCy + Math.sin(a0) * R, 1.8, 0xfff6da86);
        }
        draw.strokeEllipse(wCx, wCy, R, R, 8, 0xfff1cf73, 36);
        // Pass 3: All slice prize labels (1 text atlas batch)
        for (let i = 0; i < nSlices; i++) {
          const val = Slot5.WHEEL[i];
          const am = wBaseA + (i + 0.5) * perRad;
          const lbl = val === 'FREE' ? '免費10局' : val === 'MINI' ? 'MINI' : fmtCasino(game, val * stake);
          draw.textCenter(lbl, wCx + Math.cos(am) * (R * 0.68), wCy + Math.sin(am) * (R * 0.68) - 7, 12, phase === 'wheel-done' && i === wh.stop ? 0xff3a1800 : 0xfffff6d8, 1, false);
        }
        // Center Data#399 福神 sprite!
        bank.drawSpriteInBox('Data', 399, 0, wCx - 58, wCy - 64, 116, 116, 0xffffffff, false, 'contain');
        // Top gold pointer triangle (silky SDF!)
        draw.triIcon(wCx, wCy - R + 2, 26, 'down', 0xfffff3b0);

        if (phase === 'wheel-done') {
          const pWord = wh.prize === 'FREE' ? '免費遊戲 10 局！' : wh.prize === 'MINI' ? `MINI ${fmtCasino(game, Slot5.NAMED.MINI * stake)}` : fmtCasino(game, wh.pay * stake);
          draw.textCenter(pWord, SCREEN_W * 0.5, 460, 34, 0xffffffff, 2);
        }
      }

      // 9. Full-Screen 960x544 6-Tier Big Win (.sx-big: quake, flash, firework sparks, rain, spinning 財神, count-up!)
      if (phase === 'bigwin') {
        const rank = TIER_RANK[bigWinTier];
        const rollMs = [0, 2200, 2800, 3400, 4000, 4600, 5200][rank];
        const qkX = rank >= 3 && el >= 280 && el < 1300 ? Math.sin(el * 0.085) * 6 : 0;
        const qkY = rank >= 3 && el >= 280 && el < 1300 ? Math.cos(el * 0.095) * 4 : 0;

        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, argb(232, 60, 30, 4), argb(244, 0, 0, 0));
        const cx = SCREEN_W * 0.5 + qkX;
        const cy = 248 + qkY;
        const rayCol = bigWinTier === 'jackpot' || bigWinTier === 'grand' ? 0xff6258 : bigWinTier === 'epic' ? 0xb878ff : 0xffd76e;
        draw.sunburstRays(cx, cy, 480, el * 0.0014, rayCol, 175);

        // Rotating burst-*.png behind emblem!
        const burstTex = bank.pic(`maps/remake/casino/lux/burst-${bigWinTier}.png`, false);
        if (burstTex) {
          const bSz = (320 + rank * 48) * (0.25 + 0.75 * popEase(el, 620)) * (1 + 0.04 * Math.sin(el * 0.003));
          drawRotatedQuad4(burstTex.id, cx, cy, bSz, bSz, el * 0.00055);
        }

        // Firework spark bursts (rank >= 3)
        if (rank >= 3) {
          const fwCnt = rank * 3;
          for (let fi = 0; fi < fwCnt; fi++) {
            const fPeriod = 1300;
            const ft = ((el + fi * 290) % fPeriod) / fPeriod;
            const fx = 76 + ((fi * 173) % (SCREEN_W - 152));
            const fy = 48 + ((fi * 97) % 300);
            const fr = 12 + ft * 68;
            const fa = Math.round((ft < 0.7 ? 1 : (1 - ft) / 0.3) * 235);
            const fCol = LINE_COLS[fi % LINE_COLS.length];
            const rgbCol = (fCol & 0x00ffffff) | (fa << 24);
            for (let k = 0; k < 8; k++) {
              const ka = (k * Math.PI) / 4;
              draw.circle(fx + Math.cos(ka) * fr, fy + Math.sin(ka) * fr, 3.6 * (1 - ft * 0.4), rgbCol);
            }
          }
        }

        // Raining rotating Data#396 gold ingots across full 960x544 screen (exact 64px * sc)!
        const ingMeta = bank.frameSize('Data', 396, 0);
        const ingBase = ingMeta ? 60 / Math.max(1, Math.max(ingMeta.w, ingMeta.h)) : 1.1;
        for (let i = 0; i < bigWinSeeds.length; i++) {
          const s = bigWinSeeds[i];
          const lt = el - s.delay;
          if (lt < 0) continue;
          const py = ((lt % s.dur) / s.dur) * (SCREEN_H + 120) - 60;
          const px = (s.x / 100) * SCREEN_W;
          const fr = (s.fr + Math.floor(el / 120)) % 8;
          const isc = s.sc * ingBase;
          bank.drawSpriteRot('Data', 396, fr, px, py, (lt / 1000) * s.rotSpd, isc, isc, 0xffffffff, true);
        }

        // Spinning 8-frame Data#397 財神 at top for JACKPOT / GRAND!
        const hasGod = bigWinTier === 'jackpot' || bigWinTier === 'grand';
        if (hasGod) {
          const gBob = Math.sin(el * 0.006) * 6;
          bank.drawSpriteInBox('Data', 397, Math.floor(el / 90) % 8, cx - 108, 16 + gBob, 216, 216, 0xffffffff, false, 'contain');
        }

        // Popping emblem-*.png + zh/en + rolling gold amount count-up!
        const textBaseY = hasGod ? 316 : 256;
        const emSc = (el < 560 ? 2.2 - 1.2 * popEase(el, 560) : 1 + 0.04 * Math.sin(el * 0.006));
        const ew = Math.round((270 + rank * 26) * emSc);
        const eh = Math.round(108 * emSc);
        const drewEm = bank.drawPicInBox(`maps/remake/casino/lux/emblem-${bigWinTier}.png`, cx - ew * 0.5, textBaseY - eh * 0.5 - 32, ew, eh, 'contain');
        const [zh, en] = TIER_TEXT[bigWinTier];
        if (!drewEm) {
          draw.textCenter(zh, cx, textBaseY - 74, 52, 0xfffff278, 3);
          draw.textCenter(en, cx, textBaseY - 12, 24, 0xfffff3c0, 2, false);
        } else {
          draw.textCenter(zh, cx, textBaseY + 18, 32, 0xfffff278, 2);
        }

        const countU = clamp(el / rollMs, 0, 1);
        const shownAmt = countU >= 1 ? bigWinAmt : Math.round((bigWinAmt * (1 - (1 - countU) * (1 - countU))) / 100) * 100;
        const amtThump = countU >= 1 && el - rollMs < 380 ? 1 + Math.sin(((el - rollMs) / 380) * Math.PI) * 0.16 : 1;
        draw.textCenter(`+${fmtCasino(game, shownAmt)}`, cx, textBaseY + (drewEm ? 62 : 34), Math.round(46 * amtThump), 0xffffffff, 3, false);

        // White flash on rank >= 4 (epic / jackpot / grand)!
        if (rank >= 4 && el < 700) {
          draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round((1 - el / 700) * 235), 255, 255, 255));
        }
      }

      // 10. Top-Right 跳過 ▶▶ Gold Pill Button (always clickable while playing!)
      if (!skipAll && phase !== 'spin-end') {
        draw.roundRectGradV(skipBtnRect.x, skipBtnRect.y, skipBtnRect.w, skipBtnRect.h, 14, 0xfffff1b0, 0xffc4902c, 0xfff1cf73);
        draw.strokeRoundRect(skipBtnRect.x, skipBtnRect.y, skipBtnRect.w, skipBtnRect.h, 14, 1.4, 0xfffff2bf);
        const sLbl = T('跳過');
        const sTw = texts.measure(sLbl, 13, 0, false);
        const sCy = skipBtnRect.y + skipBtnRect.h * 0.5;
        const sSx = Math.round(skipBtnRect.x + (skipBtnRect.w - (sTw + 18)) * 0.5);
        draw.text(sLbl, sSx, Math.round(sCy - texts.inkMid(13, 0)), 13, 0xff2a1804, 0, false);
        draw.triIcon(sSx + sTw + 6.5, sCy, 7.5, 'right', 0xff2a1804);
        draw.triIcon(sSx + sTw + 13.5, sCy, 7.5, 'right', 0xff2a1804);
      }
    },
  };
}

/** Handles themed remake result / event FX banners (Casino, Kabukicho, Jiqing, Chang'an, Qingming, Shengshi). */
export function createRemakeFxModal(
  game: Game,
  ev: FxEvent,
  resolve: () => void,
): ModalView | null {
  const k = ev.kind;
  const d = (ev.data ?? {}) as Record<string, unknown>;
  const pl = ev.p !== undefined && game.isPlayerId(ev.p) ? game.players[ev.p] : undefined;
  const bankerPl = ev.target !== undefined && game.isPlayerId(ev.target) ? game.players[ev.target] : undefined;
  const rawRes = (d.result ?? null) as Record<string, unknown> | null;

  // 0. AI-vs-AI VIP Hall Quick Result Card (1:1 casino.ts:1189-1230 — fast 2.8s summary card, no long table animation!)
  if (k === 'casino-result' && rawRes && pl && bankerPl && !pl.human && !bankerPl.human) {
    if (rawRes.game === 'baccarat') recordBaccaratOutcome(String(rawRes.winner ?? 'tie'));
    const gk = (rawRes.game as CasinoGame) ?? 'baccarat';
    const net = Number(d.net ?? 0);
    const water = Number(d.water ?? 0);
    const who = T(game.name(pl.id));
    const bk = T(game.name(bankerPl.id));
    const hallNm = `${String(d.name ?? '')}${GAME_NAMES[gk] ?? '賭場'}館`;
    const where = `${who} 在 ${bk} 的 ${T(hallNm)}`;
    const outcome = net > 0 ? `贏 +${fmtCasino(game, net - water)}` : net < 0 ? `輸 −${fmtCasino(game, -net)}` : '平手';
    const sub = net > 0 ? `${water ? `抽水錢 ${fmtCasino(game, water)}・` : ''}${bk}付出` : net < 0 ? `付給${bk}` : '退回賭注';
    audio.sfx(net > 0 ? Sfx.points : net < 0 ? Sfx.monthlyLow : Sfx.couponFlip);
    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: false,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2800 || (nowMs - t0 >= 220 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        const fadeOut = el > 2500 ? clamp((2800 - el) / 300, 0, 1) : 1;
        const sc = 0.85 + 0.15 * popEase(el, 220);
        const bw = Math.round(490 * sc), bh = Math.round(124 * sc);
        const bx = Math.round((STAGE_W - bw) * 0.5);
        const by = Math.round(190 - bh * 0.5);
        const a = Math.round(244 * fadeOut);
        draw.roundRectGradV(bx, by, bw, bh, 18, argb(a, 34, 24, 14), argb(a, 12, 8, 4));
        draw.strokeRoundRect(bx, by, bw, bh, 18, 2.2, net > 0 ? argb(a, 124, 255, 152) : net < 0 ? argb(a, 255, 120, 120) : argb(a, 241, 207, 115));
        draw.circlePortraitExpr(pl.character, net > 0 ? 7 : net < 0 ? 2 : 0, bx + 54, by + bh * 0.5, 36, rgb(CHARACTERS[pl.character]?.color ?? 0x4890e0, 255), 0xfff1cf73);
        draw.textFit(where, bx + 104, by + 16, bw - 122, 14, 0xfff1cf73, 0, 'left');
        draw.textFit(outcome, bx + 104, by + 42, bw - 122, 28, net > 0 ? 0xff7cff98 : net < 0 ? 0xffff7a7a : 0xffffffff, 1, 'left');
        draw.textFit(sub, bx + 104, by + 84, bw - 122, 13, 0xffdfd2b0, 0, 'left');
      },
    };
  }

  // 1. Luxury Spinning European Roulette Result (1:1 Fullscreen 960x544, always pocket nums, sparks+shake+pill, net profit!)
  if (k === 'croulette-result' || (k === 'casino-result' && rawRes?.game === 'roulette')) {
    const isHall = k === 'casino-result';
    const winNum = clamp(Number(rawRes?.number ?? d.number ?? 0), 0, 36);
    const pocketIdx = Math.max(0, WHEEL.indexOf(winNum));
    const pocketColName = winNum === 0 ? '零（綠）' : `${RED.has(winNum) ? '紅' : '黑'}・${winNum % 2 ? '單' : '雙'}・${winNum <= 18 ? '小' : '大'}`;
    const pocketColor = winNum === 0 ? 0xff1c9448 : RED.has(winNum) ? 0xffcc222a : 0xff22262e;
    const stake = Number(d.stake ?? 0);
    const got = Number(d.got ?? 0);
    const water = Number(d.water ?? 0);
    const net = isHall ? Number(d.net ?? rawRes?.net ?? 0) : got - stake;
    const iBank = isHall && !!bankerPl?.human && !pl?.human;
    const goodSide = iBank ? net < 0 : net > 0;
    const isHuman = !!(pl?.human || bankerPl?.human);
    const t0 = host.now();
    const spinMs = isHuman ? 2750 : 1550;
    const totalMs = spinMs + (isHuman ? 2800 : 1700);
    let lastFret = -1;
    let lastClickMs = 0;
    let settledSfx = false;
    let verdictSfx = false;
    let done = false;
    bank.pic('maps/remake/casino/lux/t-roulette.png', false);
    audio.sfx(Sfx.wheel, true);

    const finish = () => {
      if (done) return;
      done = true;
      audio.stopSfx(Sfx.wheel);
      resolve();
    };

    return {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.wheel),
      update(_dt, nowMs) {
        const el = nowMs - t0;
        const u = clamp(el / spinMs, 0, 1);
        if (u > 0.36 && u < 0.78 && nowMs - lastClickMs > 62) {
          const fret = Math.floor(u * 42);
          if (fret !== lastFret) {
            lastFret = fret;
            lastClickMs = nowMs;
            audio.ui('click');
          }
        }
        if (el >= spinMs && !settledSfx) {
          settledSfx = true;
          audio.stopSfx(Sfx.wheel);
          audio.sfx(Sfx.auctionHammer);
        }
        if (el >= spinMs + 420 && !verdictSfx) {
          verdictSfx = true;
          if (net === 0) audio.sfx(Sfx.couponFlip);
          else if (goodSide) casinoSfx.win(Math.abs(net) >= stake * 5);
          else casinoSfx.lose();
        }
        if (el >= totalMs || (el >= 480 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        const u = clamp(el / spinMs, 0, 1);
        const settled = u >= 1;
        const shakeEl = settled ? el - spinMs : -1;
        const shX = shakeEl >= 0 && shakeEl < 320 ? Math.sin(shakeEl * 0.085) * 6 * (1 - shakeEl / 320) : 0;
        const shY = shakeEl >= 0 && shakeEl < 320 ? Math.cos(shakeEl * 0.095) * 4 * (1 - shakeEl / 320) : 0;

        drawCasinoResultStage(game, {
          isHall,
          gameKind: 'roulette',
          title: isHall ? `${String(d.name ?? '')}${String(d.hall ?? '輪盤館')}` : '輪盤',
          sub: '歐式單零輪盤 · 開獎',
          hallLevel: Number(d.level ?? 1),
          capVal: Number(d.cap ?? 0),
          poolVal: Number(d.pool ?? -1),
          pl,
          bankerPl,
          guestMood: net > 0 ? 7 : net < 0 ? 2 : 0,
          bankerMood: net < 0 ? 7 : net > 0 ? 2 : 0,
          settled,
          footLeft: `下注 ${fmtCasino(game, stake)}${rawRes ? ` · ${tableLine(rawRes as unknown as CasinoResult)}` : ''}`,
        });

        const ease = 1 - Math.pow(1 - u, 3);
        const wheelAng = 0.6 + ease * (Math.PI * 3.8);
        const targetPocketAng = wheelAng - Math.PI * 0.5 + (pocketIdx / 37) * Math.PI * 2;
        const dropStart = 0.38;
        const landAt = 0.7;
        let ballAng: number;
        let ballFrac: number;
        if (u < landAt) {
          const bRem = 1 - u / landAt;
          ballAng = targetPocketAng - bRem * bRem * Math.PI * 7.5;
          if (u < dropStart) ballFrac = 0.415;
          else {
            const de = (u - dropStart) / (landAt - dropStart);
            ballFrac = 0.415 - de * 0.135 + Math.abs(Math.sin(de * Math.PI * 5)) * (1 - de) * 0.032;
            ballAng += Math.sin(de * Math.PI * 8) * (1 - de) * 0.11;
          }
        } else {
          const be = (u - landAt) / 0.12;
          ballAng = targetPocketAng;
          ballFrac = 0.28 + Math.abs(Math.sin(be * Math.PI)) * 0.018 * Math.exp(-be * 1.6);
        }

        // Smooth 2.15x drama zoom-in on the landing pocket
        const zoomIn = isHuman ? clamp((u - 0.46) / 0.22, 0, 1) : 0;
        const zoomOut = el > spinMs + 1050 ? clamp((el - (spinMs + 1050)) / 420, 0, 1) : 0;
        const zk = zoomIn * zoomIn * (3 - 2 * zoomIn) * (1 - zoomOut * zoomOut * (3 - 2 * zoomOut));
        const camScale = 1 + 1.15 * zk;
        const baseCx = 286;
        const baseCy = 268;
        const baseSz = 316;
        const wSz = baseSz * camScale;
        const ballOffX = Math.cos(ballAng) * wSz * ballFrac;
        const ballOffY = Math.sin(ballAng) * wSz * ballFrac;
        const goalX = SCREEN_W * 0.5;
        const goalY = 278;
        const drawCx = baseCx + (goalX - ballOffX - baseCx) * zk + shX;
        const drawCy = baseCy + (goalY - ballOffY - baseCy) * zk + shY;

        draw.pushClip(0, 62, SCREEN_W, 410);
        if (zk > 0.04) draw.rect(0, 62, SCREEN_W, 410, argb(Math.round(zk * 135), 4, 6, 12));
        drawRouletteWheel(drawCx, drawCy, wSz, wheelAng, ballAng, ballFrac, u >= 0.96 ? winNum : -1);
        draw.popClip();

        // Zoom reveal: gold sunburst + 14 gold sparks + big number + 紅・單・小 pill!
        if (settled && zk > 0.15) {
          const pop = clamp((el - spinMs) / 260, 0, 1);
          const bx = SCREEN_W * 0.5 + shX;
          const by = 186 + shY;
          draw.sunburstRays(bx, by, 175 * pop, (el - spinMs) * 0.0024, 0xffe46e, 155);
          // 14 bursting gold sparks
          const spU = clamp((el - spinMs) / 760, 0, 1);
          if (spU < 1) {
            for (let s = 0; s < 14; s++) {
              const sa = (s / 14) * Math.PI * 2 + 0.15;
              const sd = 48 + spU * (86 + (s % 3) * 28);
              draw.circle(bx + Math.cos(sa) * sd, by + Math.sin(sa) * sd * 0.72, (4.2 - spU * 2.8), argb(Math.round((1 - spU) * 245), 255, 224, 96));
            }
          }
          draw.roundRect(bx - 60, by - 46, 120, 86, 18, pocketColor);
          draw.strokeRoundRect(bx - 60, by - 46, 120, 86, 18, 3.5, 0xffffef72);
          draw.textCenter(String(winNum), bx, by - 28, 48, 0xffffffff, 1, false);
          draw.roundRect(bx - 74, by + 46, 148, 28, 14, argb(228, 14, 10, 6));
          draw.strokeRoundRect(bx - 74, by + 46, 148, 28, 14, 1.6, 0xfff1cf73);
          draw.textCenter(pocketColName, bx, by + 51, 14, 0xfffff0b8, 1);
        }

        // Right outcome card (visible before zoom & after zoom-out)
        if (zk < 0.35) {
          const rx = 508, rw = 420;
          if (!settled) {
            draw.roundRectGradV(rx, 166, rw, 156, 18, argb(210, 20, 16, 10), argb(232, 8, 6, 4));
            draw.strokeRoundRect(rx, 166, rw, 156, 18, 1.6, argb(180, 241, 207, 115));
            draw.textCenter('銀珠飛轉中……', rx + rw * 0.5, 210, 24, 0xfffff09a, 1);
            draw.textCenter(`押注 ${fmtCasino(game, stake)}`, rx + rw * 0.5, 258, 16, 0xffdfd2b0, 0);
          } else {
            draw.roundRect(rx + rw * 0.5 - 72, 118, 144, 102, 18, pocketColor);
            draw.strokeRoundRect(rx + rw * 0.5 - 72, 118, 144, 102, 18, 3, 0xffffdf66);
            draw.textCenter(String(winNum), rx + rw * 0.5, 130, 50, 0xffffffff, 1, false);
            draw.textCenter(pocketColName, rx + rw * 0.5, 190, 13, 0xfffff0b8, 0);

            if (!isHall) {
              const poolSrc = Number(d.pool ?? -1) >= 0 ? '公共獎池' : '莊家';
              const resTxt = net > 0 ? `贏了！+${fmtCasino(game, net)}` : `沒中… −${fmtCasino(game, Math.abs(net))}`;
              draw.roundRectGradV(rx + 12, 244, rw - 24, 88, 16, net > 0 ? 0xff1c7638 : 0xff7a2228, net > 0 ? 0xff0d3c1c : 0xff3c0e12);
              draw.strokeRoundRect(rx + 12, 244, rw - 24, 88, 16, 2.2, net > 0 ? 0xfffff078 : 0xffffa0a0);
              draw.textFit(resTxt, rx + 20, 258, rw - 40, 24, net > 0 ? 0xff7cff98 : 0xffff9898, 1, 'center');
              draw.textFit(net > 0 ? `從${poolSrc}付出` : `輸的進了${poolSrc}`, rx + 20, 298, rw - 40, 14, 0xfffff2cc, 0, 'center');
            }
          }
        }
        if (settled && goodSide) drawCasinoConfetti(el - spinMs, 26);
        if (settled && isHall) {
          drawCasinoHallBanner(game, {
            pl,
            bankerPl,
            net,
            water,
            why: String(d.why ?? ''),
            all: !!d.all,
            mult: Number(d.mult ?? 1),
            lineTxt: rawRes ? tableLine(rawRes as unknown as CasinoResult) : '',
            sinceSettleMs: el - spinMs,
            dockAtMs: 1100,
          });
        }
      },
    };
  }

  // 2. Luxury Sic Bo Result (1:1 Fullscreen 960x544, rotating ±14° cup shake + tilted lift + staggered 3D tumbling dice drop + net profit!)
  if (k === 'csicbo-result' || (k === 'casino-result' && rawRes?.game === 'sicbo')) {
    const isHall = k === 'casino-result';
    const dice = (Array.isArray(rawRes?.dice ?? d.dice) ? (rawRes?.dice ?? d.dice) : [3, 4, 5]) as number[];
    const total = Number(rawRes?.total ?? d.total ?? dice.reduce((a, b) => a + b, 0));
    const triple = Boolean(rawRes?.triple ?? d.triple ?? (dice[0] === dice[1] && dice[1] === dice[2]));
    const bet = String(rawRes?.bet ?? d.bet ?? 'big');
    const win = Boolean(rawRes?.win ?? d.win);
    const stake = Number(d.stake ?? 0);
    const got = Number(d.got ?? 0);
    const water = Number(d.water ?? 0);
    const net = isHall ? Number(d.net ?? 0) : (win ? got - stake : -stake);
    const iBank = isHall && !!bankerPl?.human && !pl?.human;
    const goodSide = iBank ? net < 0 : net > 0;
    bank.pic('maps/remake/casino/lux/t-sicbo.png', false);
    bank.pic('maps/remake/casino/lux/p-dice-plate.png', false);
    bank.pic('maps/remake/casino/lux/p-dice-cup.png', false);
    const t0 = host.now();
    const shakeMs = 1150;
    audio.sfx(Sfx.dice, true);
    let lifted = false;
    let verdictSfx = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.stopSfx(Sfx.dice);
      resolve();
    };
    const betWord = bet === 'triple' ? '豹子' : bet === 'small' ? '小' : '大';

    return {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.dice),
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (el >= shakeMs && !lifted) {
          lifted = true;
          audio.stopSfx(Sfx.dice);
          audio.ui('click');
        }
        if (el >= shakeMs + 480 && !verdictSfx) {
          verdictSfx = true;
          if (goodSide) casinoSfx.win(triple);
          else casinoSfx.lose();
        }
        if (el >= shakeMs + 2800 || (el >= 360 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          if (el < shakeMs) {
            lifted = true;
            audio.stopSfx(Sfx.dice);
            verdictSfx = true;
            if (goodSide) casinoSfx.win(triple);
            else casinoSfx.lose();
            return;
          }
          finish();
        }
      },
      render(nowMs) {
        const el = lifted && nowMs - t0 < shakeMs ? shakeMs + 560 : nowMs - t0;
        const settled = el >= shakeMs + 420;

        drawCasinoResultStage(game, {
          isHall,
          gameKind: 'sicbo',
          title: isHall ? `${String(d.name ?? '')}${String(d.hall ?? '骰寶館')}` : '骰寶',
          sub: '澳門骰寶 · 開盅',
          hallLevel: Number(d.level ?? 1),
          capVal: Number(d.cap ?? 0),
          poolVal: Number(d.pool ?? -1),
          pl,
          bankerPl,
          guestMood: net > 0 ? 7 : net < 0 ? 2 : 0,
          bankerMood: net < 0 ? 7 : net > 0 ? 2 : 0,
          settled,
          footLeft: `${pl ? T(game.name(pl.id)) : ''} 押「${betWord}」· 注額 ${fmtCasino(game, stake)}`,
        });

        const cx = SCREEN_W * 0.5;
        const cy = 228;
        if (!bank.drawPicInBox('maps/remake/casino/lux/p-dice-plate.png', cx - 168, cy - 16, 336, 146, 'contain')) {
          draw.fillEllipse(cx, cy + 44, 160, 48, 0xff3b1c0c, 24);
          draw.strokeEllipse(cx, cy + 44, 160, 48, 3, 0xffffd25a, 24);
        }

        // Staggered 3D tumbling dice drop after cup lifts!
        if (el >= shakeMs) {
          for (let i = 0; i < 3; i++) {
            const dropEl = el - shakeMs - i * 95;
            if (dropEl < 0) continue;
            const du = clamp(dropEl / 320, 0, 1);
            const bounce = du < 0.7 ? 1 - Math.pow(1 - du / 0.7, 2) : 1 - Math.abs(Math.sin(((du - 0.7) / 0.3) * Math.PI)) * 0.22;
            const dyOff = -(1 - bounce) * 58;
            const sc = du < 0.5 ? 0.74 + 0.26 * (du / 0.5) : 1 + Math.sin(du * Math.PI) * 0.08;
            const showFace = du < 0.65 ? ((Math.floor(dropEl / 45) + i * 2) % 6) + 1 : dice[i] ?? 1;
            const sz = Math.round(64 * sc);
            drawPipDie(showFace, cx - 114 + i * 82 + (64 - sz) * 0.5, cy - 16 + dyOff + (64 - sz) * 0.5, sz, {
              glow: settled && (goodSide || triple),
            });
          }
        }

        // Rotating ±14° cup shake -> upward tilted -14° lift!
        const cupTex = bank.pic('maps/remake/casino/lux/p-dice-cup.png', false);
        const cupAlpha = el < shakeMs ? 255 : Math.round(255 * clamp(1 - (el - shakeMs) / 420, 0, 1));
        if (cupAlpha > 8) {
          let cupX = cx, cupY = cy - 14, cupAng = 0;
          if (el < shakeMs) {
            const ph = (el / 360) * Math.PI * 2;
            cupX = cx + Math.sin(ph) * 24;
            cupY = cy - 14 - Math.abs(Math.cos(ph)) * 18;
            cupAng = Math.sin(ph) * (14 * Math.PI / 180);
          } else {
            const lu = clamp((el - shakeMs) / 420, 0, 1);
            const le = lu * lu * (3 - 2 * lu);
            cupX = cx - le * 145;
            cupY = cy - 14 - le * 96;
            cupAng = -le * (20 * Math.PI / 180);
          }
          if (cupTex) {
            drawRotatedQuad4(cupTex.id, cupX, cupY, 178, 174, cupAng, argb(cupAlpha, 255, 255, 255));
          }
        }

        // 3 Zones Strip (小 / 豹子 / 大)
        const zones: [string, string, boolean][] = [
          ['small', '小 4–10', !triple && total <= 10],
          ['triple', '豹子（通殺）', triple],
          ['big', '大 11–17', !triple && total >= 11],
        ];
        zones.forEach(([zk, lbl, hit], i) => {
          const zx = 156 + i * 224;
          const zy = 330;
          const active = settled && hit;
          const mine = bet === zk;
          draw.roundRect(zx, zy, 200, 42, 12, active ? 0xffd89614 : mine ? 0xff284e88 : argb(190, 14, 18, 28));
          draw.strokeRoundRect(zx, zy, 200, 42, 12, active || mine ? 2.6 : 1.3, active ? 0xffffffff : mine ? 0xffffea72 : argb(145, 241, 207, 115));
          draw.textCenter(`${lbl}${mine ? ' (已押)' : ''}`, zx + 100, zy + 11, 14, active ? 0xff3a1800 : 0xffffffff, active ? 0 : 1);
        });

        if (settled) {
          const headTxt = triple ? `豹子 ${dice.join('・')}！` : `${dice.join(' + ')} = ${total} 點（開${total >= 11 ? '大' : '小'}）`;
          draw.textCenter(headTxt, cx, 92, 24, 0xfffff3b8, 1);
          if (goodSide) drawCasinoConfetti(el - (shakeMs + 420), 26);
          if (isHall) {
            drawCasinoHallBanner(game, {
              pl,
              bankerPl,
              net,
              water,
              why: String(d.why ?? ''),
              all: !!d.all,
              mult: Number(d.mult ?? 1),
              lineTxt: headTxt,
              sinceSettleMs: el - (shakeMs + 420),
            });
          } else {
            const poolSrc = Number(d.pool ?? -1) >= 0 ? '公共獎池' : '莊家';
            const resWord = net > 0 ? `贏了！+${fmtCasino(game, net)}（從${poolSrc}付出）` : `沒中… −${fmtCasino(game, Math.abs(net))}（進${poolSrc}）`;
            draw.roundRectGradV(170, 392, 620, 56, 18, net > 0 ? 0xff1e7834 : 0xff7c2428, net > 0 ? 0xff0d3c1c : 0xff3c0e12);
            draw.strokeRoundRect(170, 392, 620, 56, 18, 2.2, net > 0 ? 0xfffff078 : 0xffffa0a0);
            draw.textFit(resWord, 184, 408, 592, 20, net > 0 ? 0xff7cff98 : 0xffffa0a0, 1, 'center');
          }
        } else {
          draw.textCenter('搖骰開盅中……', cx, 92, 22, 0xffffea98, 1);
        }
      },
    };
  }

  // 3. Luxury Hi-Lo Showdown (`chilo-result`) — Fullscreen 960x544, 5-deck synced, 3D card flips + intermediate points chimes!
  if (k === 'chilo-result') {
    const cards = (Array.isArray(d.cards) ? d.cards : []) as { card: number; guess?: string; right?: boolean }[];
    const stake = Number(d.stake ?? 0);
    const got = Number(d.got ?? 0);
    const net = got - stake;
    const win = got > 0;
    const winsCount = cards.filter(c => c.right === true).length;
    bank.pic('maps/remake/casino/lux/t-hilo.png', false);
    const t0 = host.now();
    const stepMs = 460;
    const revealDoneMs = Math.max(460, cards.length * stepMs);
    let shownN = 1;
    let verdictSfx = false;
    let done = false;
    casinoSfx.flip();
    const finish = () => { if (!done) { done = true; resolve(); } };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        const targetN = Math.min(cards.length, 1 + Math.floor(el / stepMs));
        if (targetN > shownN) {
          shownN = targetN;
          casinoSfx.flip();
          const curItem = cards[shownN - 1];
          if (curItem?.right === true) audio.sfx(Sfx.points);
        }
        if (el >= revealDoneMs && !verdictSfx) {
          verdictSfx = true;
          if (win) casinoSfx.win(winsCount >= 3);
          else casinoSfx.lose();
        }
        if (el >= revealDoneMs + 2600 || (el >= 340 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          if (shownN < cards.length) {
            shownN = cards.length;
            if (!verdictSfx) {
              verdictSfx = true;
              if (win) casinoSfx.win(winsCount >= 3);
              else casinoSfx.lose();
            }
            return;
          }
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        const settled = shownN >= cards.length;
        drawCasinoResultStage(game, {
          isHall: false,
          gameKind: 'hilo',
          title: '比大小',
          sub: `下注 ${fmtCasino(game, stake)} · 連中 ${winsCount} 關`,
          poolVal: Number(d.pool ?? -1),
          pl,
          settled,
          footLeft: `A 最大 · 2 最小 · 猜對獎金翻倍`,
        });

        const n = Math.max(1, Math.min(7, cards.length));
        const cw = 98, ch = 142, gap = 14;
        const sx0 = Math.round((SCREEN_W - (n * cw + (n - 1) * gap)) * 0.5);
        for (let i = 0; i < n; i++) {
          const item = cards[i];
          const cx = sx0 + i * (cw + gap);
          const cy = 128;
          const rev = i < shownN;
          const flipT = rev ? clamp((el - i * stepMs) / 280, 0, 1) : 0;
          drawPlayingCard(item.card, cx, cy, cw, ch, !rev, hiloDeck, {
            flip: rev && flipT < 1 ? flipT : undefined,
            highlight: rev && item.right === true,
          });
          if (rev && flipT >= 0.7 && item.guess) {
            const ok = item.right === true;
            draw.roundRect(cx + 8, cy + ch + 10, cw - 16, 26, 10, ok ? 0xff1e7834 : 0xff9a2028);
            draw.strokeRoundRect(cx + 8, cy + ch + 10, cw - 16, 26, 10, 1.4, ok ? 0xff7cff98 : 0xffff9898);
            draw.textCenter(`${item.guess === 'high' ? '大' : '小'} ${ok ? '✓' : '✗'}`, cx + cw * 0.5, cy + ch + 15, 13, 0xffffffff, 1);
          }
        }

        if (settled) {
          const poolSrc = Number(d.pool ?? -1) >= 0 ? '公共獎池' : '莊家';
          if (win) drawCasinoConfetti(Math.max(0, el - revealDoneMs), 24);
          draw.roundRectGradV(170, 344, 620, 82, 18, win ? 0xff1e7834 : 0xff7c2428, win ? 0xff0d3c1c : 0xff3c0e12);
          draw.strokeRoundRect(170, 344, 620, 82, 18, 2.2, win ? 0xfffff078 : 0xffffa0a0);
          draw.textCenter(
            win ? `贏了！+${fmtCasino(game, net)}（共拿 ${fmtCasino(game, got)} · ×${1 << winsCount}）` : `猜錯了… −${fmtCasino(game, stake)}`,
            SCREEN_W * 0.5,
            358,
            22,
            win ? 0xff7cff98 : 0xffffa0a0,
            1,
          );
          draw.textCenter(win ? `從${poolSrc}付出` : `輸的進了${poolSrc}`, SCREEN_W * 0.5, 396, 14, 0xfffff2cc, 0);
        }
      },
    };
  }

  // 4. 炸金花 Single-Hand Showdown (`zjh-hand`) — Fullscreen 960x544 VIP stage, 3D flips, visual slam/toss FX!
  if (k === 'zjh-hand') {
    const rec = (d.rec ?? {}) as Partial<ZjhHandRecord>;
    const guestCards = Array.isArray(rec.guest) ? rec.guest : [-1, -1, -1];
    const bankerCards = Array.isArray(rec.banker) ? rec.banker : [-1, -1, -1];
    const handNo = Number(d.hand ?? 1);
    const totalHands = Number(d.hands ?? 3);
    const hNet = Number(rec.net ?? 0);
    const totNet = Number(d.net ?? hNet);
    const iBank = !!bankerPl?.human && !pl?.human;
    const goodSide = iBank ? hNet < 0 : hNet > 0;
    const gName = guestCards.length === 3 && guestCards[0] >= 0 ? zjhHand(guestCards).name : '';
    const bName = bankerCards.length === 3 && bankerCards[0] >= 0 ? zjhHand(bankerCards).name : '';
    bank.pic('maps/remake/casino/lux/t-zjh.png', false);
    bank.pic('maps/remake/casino/lux/p-card-shoe.png', false);
    const t0 = host.now();
    casinoSfx.flip();
    let reacted = false;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (el >= 420 && !reacted) {
          reacted = true;
          if (goodSide) casinoSfx.slam();
          else if (hNet !== 0) casinoSfx.toss();
        }
        if (el >= 2800 || (el >= 340 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        const flipU = clamp(el / 380, 0, 1);
        const reactU = el >= 420 ? clamp((el - 420) / 760, 0, 1) : 0;
        const reactKind: 'slam' | 'toss' | null = hNet === 0 ? null : goodSide ? 'slam' : 'toss';

        drawCasinoResultStage(game, {
          isHall: true,
          gameKind: 'zjh',
          title: `炸金花 · 第 ${handNo}/${totalHands} 局開牌`,
          hallLevel: Number(d.level ?? 1),
          capVal: Number(d.cap ?? 0),
          pl,
          bankerPl,
          guestMood: hNet > 0 ? 7 : hNet < 0 ? 2 : 0,
          bankerMood: hNet < 0 ? 7 : hNet > 0 ? 2 : 0,
          settled: el >= 420,
          footLeft: `三局累計：${totNet >= 0 ? '+' : '−'}${fmtCasino(game, Math.abs(totNet))}`,
          hint: '點一下下一局',
        });
        bank.drawPicInBox('maps/remake/casino/lux/p-card-shoe.png', SCREEN_W - 134, 80, 108, 80, 'contain');

        const cx = SCREEN_W * 0.5;
        // Banker hand (top)
        const bStart = cx - (3 * 88 - 12) * 0.5;
        draw.textCenter(`莊家手牌【${bName}】`, cx, 84, 17, rec.winner === 'banker' ? 0xffffea72 : 0xffffc8c8, 1);
        bankerCards.forEach((c, i) =>
          drawPlayingCard(c, bStart + i * 88, 114, 76, 110, false, 'zjh', {
            flip: flipU < 1 ? flipU : undefined,
            highlight: el >= 420 && rec.winner === 'banker',
            react: iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
          }),
        );
        if (iBank && reactKind && reactU > 0) drawCardReactFx(cx, 168, reactKind, reactU);

        // Guest hand (bottom)
        const gStart = cx - (3 * 88 - 12) * 0.5;
        draw.textCenter(`${pl ? T(game.name(pl.id)) : '閒家'}手牌【${gName}】`, cx, 246, 17, rec.winner === 'guest' ? 0xffffea72 : 0xffbfe4ff, 1);
        guestCards.forEach((c, i) =>
          drawPlayingCard(c, gStart + i * 88, 276, 76, 110, false, 'zjh', {
            flip: flipU < 1 ? flipU : undefined,
            highlight: el >= 420 && rec.winner === 'guest',
            react: !iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
          }),
        );
        if (!iBank && reactKind && reactU > 0) drawCardReactFx(cx, 330, reactKind, reactU);

        const howTxt = rec.how === 'fold' ? '（棄牌亮牌）' : rec.why ? `（${rec.why} ×${rec.mult ?? 1}）` : '（比牌決勝）';
        const showAmt = iBank ? -hNet : hNet;
        const resWord = showAmt > 0
          ? `本局勝出 +${fmtCasino(game, showAmt)}`
          : showAmt < 0
            ? `本局落敗 −${fmtCasino(game, Math.abs(showAmt))}`
            : '本局平手退注';
        draw.roundRectGradV(190, 404, 580, 52, 16, showAmt > 0 ? 0xff1e7834 : showAmt < 0 ? 0xff7c2428 : 0xff364c6e, showAmt > 0 ? 0xff0c3a1a : showAmt < 0 ? 0xff3a0e12 : 0xff1c283a);
        draw.strokeRoundRect(190, 404, 580, 52, 16, 2, showAmt > 0 ? 0xfffff078 : 0xffffb0b0);
        draw.textFit(`${resWord} ${howTxt}`, 204, 420, 552, 18, showAmt > 0 ? 0xff7cff98 : showAmt < 0 ? 0xffff9898 : 0xffffffff, 1, 'center');
      },
    };
  }

  // 5. Luxury Baccarat Result (`casino-result` baccarat) — Fullscreen 960x544, fly-in from shoe, 3D flips, diagonal 咪牌 squeeze, 天生贏家, slam/toss, dark-glass road!
  if (k === 'casino-result' && rawRes?.game === 'baccarat') {
    const winner = String(rawRes.winner ?? 'tie');
    const betSide = String(rawRes.bet ?? 'banker');
    recordBaccaratOutcome(winner);
    const pCards = (Array.isArray(rawRes.player) ? rawRes.player : []) as number[];
    const bCards = (Array.isArray(rawRes.banker) ? rawRes.banker : []) as number[];
    const pt = Number(rawRes.pt ?? 0);
    const bt = Number(rawRes.bt ?? 0);
    const net = Number(d.net ?? 0);
    const water = Number(d.water ?? 0);
    const hall = `${String(d.name ?? '')}${String(d.hall ?? '百家樂館')}`;
    const iBank = !!bankerPl?.human && !pl?.human;
    const goodSide = iBank ? net < 0 : net > 0;
    const naturalP = pCards.length === 2 && pt >= 8;
    const naturalB = bCards.length === 2 && bt >= 8;
    const mineSide: 'player' | 'dealer' = betSide === 'banker' ? 'dealer' : 'player';
    const squeezeSide: '' | 'player' | 'dealer' = betSide === 'tie' ? '' : mineSide;
    const squeezeStart = 580;
    const squeezeEnd = squeezeSide ? 1680 : 960;
    bank.pic('maps/remake/casino/lux/t-baccarat.png', false);
    bank.pic('maps/remake/casino/lux/p-card-shoe.png', false);
    bank.pic('maps/remake/casino/lux/p-squeeze-frame.png', false);
    const t0 = host.now();
    casinoSfx.deal();
    let squeezePlayed = false;
    let verdictSfx = false;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (squeezeSide && el >= squeezeStart && !squeezePlayed) {
          squeezePlayed = true;
          casinoSfx.squeeze();
        }
        if (el >= squeezeEnd && !verdictSfx) {
          verdictSfx = true;
          if (net === 0) {
            audio.sfx(Sfx.couponFlip);
          } else if (goodSide) {
            casinoSfx.slam();
            casinoSfx.win(naturalP || naturalB);
          } else {
            casinoSfx.toss();
            casinoSfx.lose();
          }
        }
        if (el >= squeezeEnd + 3200 || (el > 380 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          if (el < squeezeEnd) {
            squeezePlayed = true;
            verdictSfx = true;
            if (net === 0) audio.sfx(Sfx.couponFlip);
            else if (goodSide) casinoSfx.win(naturalP || naturalB);
            else casinoSfx.lose();
            return;
          }
          finish();
        }
      },
      render(nowMs) {
        const el = verdictSfx && nowMs - t0 < squeezeEnd ? squeezeEnd + 200 : nowMs - t0;
        const settled = el >= squeezeEnd;
        const sinceSettle = Math.max(0, el - squeezeEnd);
        const peel = squeezeSide ? clamp((el - squeezeStart) / (squeezeEnd - squeezeStart), 0, 1) : 1;
        const reactU = settled ? clamp(sinceSettle / 760, 0, 1) : 0;
        const reactKind: 'slam' | 'toss' | null = betSide === 'tie' || winner === 'tie' ? null : winner === betSide ? 'slam' : 'toss';

        drawCasinoResultStage(game, {
          isHall: true,
          gameKind: 'baccarat',
          title: hall,
          hallLevel: Number(d.level ?? 1),
          capVal: Number(d.cap ?? 0),
          pl,
          bankerPl,
          guestMood: net > 0 ? 7 : net < 0 ? 2 : 0,
          bankerMood: net < 0 ? 7 : net > 0 ? 2 : 0,
          settled,
          footLeft: `下注 ${fmtCasino(game, Number(d.stake ?? 0))} · 押${betSide === 'banker' ? '莊' : betSide === 'player' ? '閒' : '和'}`,
        });
        bank.drawPicInBox('maps/remake/casino/lux/p-card-shoe.png', SCREEN_W - 134, 78, 108, 80, 'contain');

        const shoeX = SCREEN_W - 96;
        const shoeY = 112;

        // Player hand (left)
        const px0 = 84;
        draw.text(
          `閒家${settled ? ` (${pt} 點)${naturalP ? ' ★天生贏家' : ''}` : ''}`,
          px0,
          82,
          17,
          settled && winner === 'player' ? 0xffffef72 : 0xffbfe4ff,
          1,
        );
        pCards.forEach((c, i) => {
          const dealAt = i * 160;
          const flyT = clamp((el - dealAt) / 260, 0, 1);
          const isLast = i === pCards.length - 1;
          const doPeel = squeezeSide === 'player' && isLast && peel < 1;
          const flipT = !doPeel && el >= dealAt + 220 ? clamp((el - (dealAt + 220)) / 260, 0, 1) : 0;
          drawPlayingCard(c, px0 + i * 92, 110, 82, 118, !doPeel && el < dealAt + 220, 'baccarat', {
            fly: flyT < 1 ? { fromX: shoeX, fromY: shoeY, t: flyT } : undefined,
            flip: !doPeel && flipT > 0 && flipT < 1 ? flipT : undefined,
            peel: doPeel ? peel : undefined,
            highlight: settled && winner === 'player',
            react: mineSide === 'player' && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
          });
        });
        if (mineSide === 'player' && reactKind && reactU > 0) drawCardReactFx(px0 + 130, 168, reactKind, reactU);

        // Banker hand (right)
        const bx0 = 516;
        draw.text(
          `莊家${settled ? ` (${bt} 點)${naturalB ? ' ★天生贏家' : ''}` : ''}`,
          bx0,
          82,
          17,
          settled && winner === 'banker' ? 0xffffef72 : 0xffffc0c0,
          1,
        );
        bCards.forEach((c, i) => {
          const dealAt = i * 160 + 80;
          const flyT = clamp((el - dealAt) / 260, 0, 1);
          const isLast = i === bCards.length - 1;
          const doPeel = squeezeSide === 'dealer' && isLast && peel < 1;
          const flipT = !doPeel && el >= dealAt + 220 ? clamp((el - (dealAt + 220)) / 260, 0, 1) : 0;
          drawPlayingCard(c, bx0 + i * 92, 110, 82, 118, !doPeel && el < dealAt + 220, 'baccarat', {
            fly: flyT < 1 ? { fromX: shoeX, fromY: shoeY, t: flyT } : undefined,
            flip: !doPeel && flipT > 0 && flipT < 1 ? flipT : undefined,
            peel: doPeel ? peel : undefined,
            highlight: settled && winner === 'banker',
            react: mineSide === 'dealer' && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
          });
        });
        if (mineSide === 'dealer' && reactKind && reactU > 0) drawCardReactFx(bx0 + 130, 168, reactKind, reactU);

        // Center Status Pill
        const midWord = settled
          ? (naturalP || naturalB ? '★ 天生贏家！ ' : '') + (winner === 'tie' ? '和局' : winner === 'banker' ? '莊贏' : '閒贏')
          : '咪牌開牌中……';
        draw.textCenter(midWord, SCREEN_W * 0.5, 240, 18, settled ? 0xfffff3b8 : 0xffffea88, 1);

        // Dark-Glass Baccarat Road (roadLag = 1 until settled!)
        const fullRoad = getGameBaccaratRoad(game);
        const shownRoad = settled || fullRoad.length === 0 ? fullRoad : fullRoad.slice(0, -1);
        drawBaccaratRoad(84, 272, SCREEN_W - 168, 188, shownRoad, nowMs);

        if (settled) {
          if (goodSide) drawCasinoConfetti(sinceSettle, 28);
          drawCasinoHallBanner(game, {
            pl,
            bankerPl,
            net,
            water,
            why: String(d.why ?? ''),
            all: !!d.all,
            mult: Number(d.mult ?? 1),
            lineTxt: tableLine(rawRes as unknown as CasinoResult),
            sinceSettleMs: sinceSettle,
          });
        }
      },
    };
  }

  // 6. Luxury Hall Card Showdowns (`casino-result` for blackjack, holdem, niuniu, zjh) — Fullscreen 960x544, 3D flips, sequential Niuniu, dim non-best-5 Hold'em, slam/toss!
  if (
    k === 'casino-result' &&
    rawRes &&
    (rawRes.game === 'blackjack' || rawRes.game === 'holdem' || rawRes.game === 'niuniu' || rawRes.game === 'zjh')
  ) {
    const gk = rawRes.game as CasinoGame;
    const deck = DECK_OF_GAME[gk];
    const net = Number(d.net ?? 0);
    const water = Number(d.water ?? 0);
    const hall = `${String(d.name ?? '')}${String(d.hall ?? GAME_NAMES[gk])}`;
    const why = String(d.why ?? '');
    const mult = Number(d.mult ?? 1);
    const iBank = !!bankerPl?.human && !pl?.human;
    const goodSide = iBank ? net < 0 : net > 0;
    bank.pic(`maps/remake/casino/lux/t-${gk}.png`, false);
    bank.pic('maps/remake/casino/lux/p-card-shoe.png', false);
    if (gk === 'niuniu') bank.pic('maps/remake/casino/lux/p-squeeze-frame.png', false);

    // Precompute Hold'em winning 5-card highlight set
    const winFiveSet = new Set<number>();
    if (gk === 'holdem' && rawRes.called && !rawRes.bankerFold) {
      const board = (Array.isArray(rawRes.board) ? rawRes.board : []) as number[];
      const winSide = rawRes.outcome === 'lose' ? (rawRes.dealer as number[]) : (rawRes.hole as number[]);
      if (Array.isArray(winSide) && winSide.length + board.length >= 5) {
        for (const c of bestHand([...winSide, ...board]).five) winFiveSet.add(c);
      }
    }

    const t0 = host.now();
    const bjDealerLen = gk === 'blackjack' && Array.isArray(rawRes.dealer) ? rawRes.dealer.length : 2;
    const wentShowdown = gk === 'holdem' && !!rawRes.called && !rawRes.bankerFold;
    // Niuniu sequential timing: 260..1360 own 5th squeeze -> 1420..1860 opponent 5th flip!
    const revealMs =
      gk === 'niuniu'
        ? 1880
        : gk === 'holdem'
          ? (wentShowdown ? 1320 : 520)
          : gk === 'blackjack'
            ? Math.max(880, bjDealerLen * 320 + 220)
            : 540;
    if (gk === 'niuniu') casinoSfx.squeeze();
    else casinoSfx.flip();
    let lastFlipStage = 0;
    let settledSfx = false;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };

    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        // Per-hit / per-street / sequential opponent flip SFX (1:1 casino.ts!)
        if (gk === 'blackjack') {
          const hitIdx = Math.min(bjDealerLen, 1 + Math.floor(el / 320));
          if (hitIdx > lastFlipStage && hitIdx > 1) {
            lastFlipStage = hitIdx;
            casinoSfx.flip();
          }
        } else if (gk === 'holdem' && wentShowdown) {
          const st = el >= 960 ? 3 : el >= 640 ? 2 : el >= 340 ? 1 : 0;
          if (st > lastFlipStage) {
            lastFlipStage = st;
            casinoSfx.flip();
          }
        } else if (gk === 'niuniu') {
          if (el >= 1420 && lastFlipStage < 1) {
            lastFlipStage = 1;
            casinoSfx.flip();
          }
        }

        if (el >= revealMs && !settledSfx) {
          settledSfx = true;
          if (net === 0) {
            audio.sfx(Sfx.couponFlip);
          } else if (goodSide) {
            casinoSfx.slam();
            casinoSfx.win(Math.abs(net) >= Number(d.cap ?? 999999) * 0.5);
          } else {
            casinoSfx.toss();
            casinoSfx.lose();
          }
        }
        if (el >= revealMs + 3200 || (el >= 360 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          if (el < revealMs) {
            settledSfx = true;
            if (net === 0) audio.sfx(Sfx.couponFlip);
            else if (goodSide) casinoSfx.win();
            else casinoSfx.lose();
            return;
          }
          finish();
        }
      },
      render(nowMs) {
        const el = settledSfx && nowMs - t0 < revealMs ? revealMs + 120 : nowMs - t0;
        const settled = el >= revealMs;
        const sinceSettle = Math.max(0, el - revealMs);
        const reactU = settled ? clamp(sinceSettle / 760, 0, 1) : 0;
        const reactKind: 'slam' | 'toss' | null = net === 0 ? null : goodSide ? 'slam' : 'toss';

        drawCasinoResultStage(game, {
          isHall: true,
          gameKind: gk,
          title: hall,
          hallLevel: Number(d.level ?? 1),
          capVal: Number(d.cap ?? 0),
          pl,
          bankerPl,
          guestMood: net > 0 ? 7 : net < 0 ? 2 : 0,
          bankerMood: net < 0 ? 7 : net > 0 ? 2 : 0,
          settled,
          footLeft: `${GAME_NAMES[gk]} · 底注 ${fmtCasino(game, Number(d.stake ?? 0))}`,
        });
        if (gk !== 'zjh') bank.drawPicInBox('maps/remake/casino/lux/p-card-shoe.png', SCREEN_W - 134, 78, 108, 80, 'contain');

        const cx = SCREEN_W * 0.5;
        const shoeX = SCREEN_W - 96;
        const shoeY = 112;

        if (gk === 'blackjack') {
          const pCards = (Array.isArray(rawRes.player) ? rawRes.player : []) as number[];
          const dCards = (Array.isArray(rawRes.dealer) ? rawRes.dealer : []) as number[];
          const pv = bjValue(pCards).total;
          const dv = bjValue(dCards).total;
          const dShown = Math.min(dCards.length, 1 + Math.floor(el / 320));
          const bjStampMap: Record<string, string> = {
            blackjack: '黑傑克！',
            win: '贏了',
            push: '平手',
            lose: '輸了',
            bust: '爆牌',
            'dealer-blackjack': '莊家黑傑克',
          };
          const stamp = bjStampMap[String(rawRes.outcome ?? '')] ?? '';

          draw.textCenter(
            `莊家 ${bankerPl ? T(game.name(bankerPl.id)) : ''}（${settled ? `${dv} 點${dv > 21 ? '・爆牌' : ''}` : '補牌中…'}）`,
            cx,
            84,
            17,
            settled && net < 0 ? 0xffffea72 : 0xffffc8c8,
            1,
          );
          const dStart = cx - (dCards.length * 88 - 10) * 0.5;
          dCards.forEach((c, i) => {
            const shown = i < dShown;
            const flT = i > 0 && shown ? clamp((el - i * 320) / 260, 0, 1) : 1;
            const flyT = i >= 2 && shown ? clamp((el - i * 320) / 220, 0, 1) : 1;
            drawPlayingCard(c, dStart + i * 88, 114, 78, 112, !shown, deck, {
              fly: flyT < 1 ? { fromX: shoeX, fromY: shoeY, t: flyT } : undefined,
              flip: shown && flT < 1 ? flT : undefined,
              highlight: settled && net < 0,
              react: iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            });
          });
          if (iBank && reactKind && reactU > 0) drawCardReactFx(cx, 170, reactKind, reactU);

          if (settled && stamp) {
            draw.roundRect(cx - 88, 240, 176, 32, 14, argb(220, 18, 12, 6));
            draw.strokeRoundRect(cx - 88, 240, 176, 32, 14, 1.8, 0xffffea72);
            draw.textCenter(stamp, cx, 246, 17, 0xfffff3b8, 1);
          }

          draw.textCenter(
            `${pl ? T(game.name(pl.id)) : '閒家'}（${pv} 點${rawRes.doubled ? ' · 加倍' : ''}${pv > 21 ? ' · 爆牌' : ''}）`,
            cx,
            286,
            17,
            settled && net > 0 ? 0xff98ffb8 : 0xffbfe4ff,
            1,
          );
          const pStart = cx - (pCards.length * 88 - 10) * 0.5;
          pCards.forEach((c, i) =>
            drawPlayingCard(c, pStart + i * 88, 316, 78, 112, false, deck, {
              highlight: settled && net > 0,
              react: !iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            }),
          );
          if (!iBank && reactKind && reactU > 0) drawCardReactFx(cx, 372, reactKind, reactU);
        } else if (gk === 'holdem') {
          const hole = (Array.isArray(rawRes.hole) ? rawRes.hole : []) as number[];
          const dealer = (Array.isArray(rawRes.dealer) ? rawRes.dealer : []) as number[];
          const board = (Array.isArray(rawRes.board) ? rawRes.board : []) as number[];
          const bVis = !wentShowdown ? Math.min(3, board.length) : el >= 640 ? 5 : el >= 340 ? 4 : 3;
          const dimNonBest = settled && winFiveSet.size >= 5;

          // Top: Dealer 2 hole cards
          draw.textCenter(`莊家【${settled ? String(rawRes.dealerHand ?? (rawRes.bankerFold ? '莊家認輸' : '')) : '暗牌'}】`, cx, 74, 15, 0xffffc8c8, 1);
          const dFlip = wentShowdown && el >= 960 ? clamp((el - 960) / 300, 0, 1) : 0;
          const dShow = wentShowdown && el >= 960 || (!!rawRes.bankerFold && el >= 300);
          dealer.forEach((c, i) =>
            drawPlayingCard(c, cx - 72 + i * 76, 98, 66, 92, !dShow, deck, {
              flip: wentShowdown && dFlip > 0 && dFlip < 1 ? dFlip : undefined,
              highlight: dimNonBest && winFiveSet.has(c),
              dim: dimNonBest && !winFiveSet.has(c),
              react: iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            }),
          );
          if (iBank && reactKind && reactU > 0) drawCardReactFx(cx, 144, reactKind, reactU);

          // Middle: 5 Community Board Cards (Turn & River flip cleanly with SFX!)
          draw.textCenter(wentShowdown ? '公共牌（轉牌 / 河牌開出）' : '公共牌（棄牌結算）', cx, 200, 14, 0xffffea9a, 1);
          const bStart = cx - (5 * 82 - 10) * 0.5;
          for (let i = 0; i < 5; i++) {
            const c = i < board.length && i < bVis ? board[i] : -1;
            const stFlip = i === 3 && el >= 340 ? clamp((el - 340) / 260, 0, 1) : i === 4 && el >= 640 ? clamp((el - 640) / 260, 0, 1) : 1;
            drawPlayingCard(c, bStart + i * 82, 224, 72, 102, c < 0, deck, {
              flip: i >= 3 && c >= 0 && stFlip < 1 ? stFlip : undefined,
              highlight: dimNonBest && c >= 0 && winFiveSet.has(c),
              dim: dimNonBest && c >= 0 && !winFiveSet.has(c),
            });
          }

          // Bottom: Player 2 hole cards
          draw.textCenter(`${pl ? T(game.name(pl.id)) : '閒家'}【${settled ? String(rawRes.playerHand ?? (!rawRes.called ? '棄牌' : '')) : '…'}】`, cx, 334, 15, 0xffa8ffc4, 1);
          hole.forEach((c, i) =>
            drawPlayingCard(c, cx - 72 + i * 76, 358, 66, 92, false, deck, {
              highlight: dimNonBest && winFiveSet.has(c),
              dim: dimNonBest && !winFiveSet.has(c),
              react: !iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            }),
          );
          if (!iBank && reactKind && reactU > 0) drawCardReactFx(cx, 404, reactKind, reactU);
        } else if (gk === 'niuniu') {
          const guest = (Array.isArray(rawRes.guest) ? rawRes.guest : []) as number[];
          const banker = (Array.isArray(rawRes.banker) ? rawRes.banker : []) as number[];
          // Sequential 1:1 reveal: own 5th card diagonal corner 咪牌 FIRST (260..1360ms), then opponent's 5th card 3D flip (1420..1860ms)!
          const ownPeel = clamp((el - 260) / 1100, 0, 1);
          const oppFlip = clamp((el - 1420) / 420, 0, 1);
          const bankerDone = iBank ? ownPeel >= 1 : oppFlip >= 1;
          const guestDone = iBank ? oppFlip >= 1 : ownPeel >= 1;

          const bStart = cx - (5 * 90 - 12) * 0.5;
          draw.textCenter(
            `莊家【${bankerDone ? String(rawRes.bankerHand ?? '') : iBank ? '咪牌中…' : '待開第 5 張…'}】${rawRes.double ? '（莊家加倍 ×2）' : ''}`,
            cx,
            82,
            17,
            settled && rawRes.winner === 'banker' ? 0xffffea72 : 0xffffc8c8,
            1,
          );
          banker.forEach((c, i) =>
            drawPlayingCard(c, bStart + i * 90, 112, 78, 112, i === 4 && !iBank && el < 1420, deck, {
              highlight: settled && rawRes.winner === 'banker',
              peel: i === 4 && iBank && ownPeel < 1 ? ownPeel : undefined,
              flip: i === 4 && !iBank && el >= 1420 && oppFlip < 1 ? oppFlip : undefined,
              react: iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            }),
          );
          if (iBank && reactKind && reactU > 0) drawCardReactFx(cx, 168, reactKind, reactU);

          const gStart = cx - (5 * 90 - 12) * 0.5;
          draw.textCenter(
            `${pl ? T(game.name(pl.id)) : '閒家'}【${guestDone ? String(rawRes.guestHand ?? '') : !iBank ? '咪牌中…' : '待開第 5 張…'}】（押 ${Number(rawRes.bet ?? 1)} 倍）`,
            cx,
            258,
            17,
            settled && rawRes.winner === 'guest' ? 0xff98ffb8 : 0xffbfe4ff,
            1,
          );
          guest.forEach((c, i) =>
            drawPlayingCard(c, gStart + i * 90, 288, 78, 112, i === 4 && iBank && el < 1420, deck, {
              highlight: settled && rawRes.winner === 'guest',
              peel: i === 4 && !iBank && ownPeel < 1 ? ownPeel : undefined,
              flip: i === 4 && iBank && el >= 1420 && oppFlip < 1 ? oppFlip : undefined,
              react: !iBank && reactKind && reactU > 0 ? { kind: reactKind, t: reactU } : undefined,
            }),
          );
          if (!iBank && reactKind && reactU > 0) drawCardReactFx(cx, 344, reactKind, reactU);
        } else {
          // ZJH 3-hand visit luxury scorecard (generous card spacing, crisp rectangular highlight, centered row metrics!)
          const hands = (Array.isArray(rawRes.hands) ? rawRes.hands : []) as ZjhHandRecord[];
          draw.textCenter(`炸金花三局總結（共 ${hands.length} 局）`, cx, 84, 20, 0xffffea9a, 1);
          const cw = 48, ch = 68, step = 62; // 14px clean gap between cards!
          const ink16 = texts.inkMid(16, 1);
          const ink18 = texts.inkMid(18, 1);
          hands.slice(0, 3).forEach((hr, idx) => {
            const ry = 122 + idx * 102;
            const rh = 88;
            const rx = 80, rw = SCREEN_W - 160;
            const rowCy = ry + rh * 0.5;
            const dispNet = iBank ? -hr.net : hr.net;
            draw.roundRectGradV(rx, ry, rw, rh, 14, argb(215, 22, 18, 14), argb(232, 10, 8, 6));
            draw.strokeRoundRect(rx, ry, rw, rh, 14, 1.8, dispNet > 0 ? 0xff5ce684 : dispNet < 0 ? 0xffff6868 : 0xfff1cf73);
            draw.text(`第 ${idx + 1} 局`, rx + 24, Math.round(rowCy - ink16), 16, 0xffffea9a, 1);
            hr.guest.forEach((c, ci) => drawPlayingCard(c, rx + 114 + ci * step, ry + 10, cw, ch, false, 'zjh', { highlight: hr.winner === 'guest' }));
            draw.textCenter('VS', rx + 332, Math.round(rowCy - ink18), 18, 0xffffdf66, 1, false);
            hr.banker.forEach((c, ci) => drawPlayingCard(c, rx + 378 + ci * step, ry + 10, cw, ch, false, 'zjh', { highlight: hr.winner === 'banker' }));
            const sign = dispNet > 0 ? `+${fmtCasino(game, dispNet)}` : dispNet < 0 ? `−${fmtCasino(game, Math.abs(dispNet))}` : '平手';
            draw.textRight(`${hr.how === 'fold' ? '棄牌 ' : ''}${sign}`, rx + rw - 24, Math.round(rowCy - ink18), 18, dispNet > 0 ? 0xff7cff98 : dispNet < 0 ? 0xffff8888 : 0xffd0e0f0, 1);
          });
        }

        if (settled) {
          if (goodSide) drawCasinoConfetti(sinceSettle, 28);
          drawCasinoHallBanner(game, {
            pl,
            bankerPl,
            net,
            water,
            why,
            all: !!d.all,
            mult,
            lineTxt: tableLine(rawRes as unknown as CasinoResult),
            sinceSettleMs: sinceSettle,
          });
        }
      },
    };
  }

  // 7. 莊家不在！Dedicated Panel#67 4-Digit+0 Smooth Vertical Scrolling Drum Slot (`casino-auto`)!
  if (k === 'casino-auto') {
    const digits = Array.isArray(d.digits) && d.digits.length >= 4 ? (d.digits as number[]) : [0, 1, 0, 0];
    const amount = Number(d.amount ?? 1000);
    const cap = Number(d.cap ?? 10000);
    const level = clamp(Number(d.level ?? 1), 1, 5);
    const away = String(d.away ?? '不在');
    const topD0 = [0, 1, 2, 3, 5, 8][level];
    bank.warmSprite('Panel', 67, false);
    audio.sfx(Sfx.slot, true);
    const t0 = host.now();
    let stoppedCnt = 0;
    const stopTimes = [0, 0, 0, 0];
    let landedAt = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.stopSfx(Sfx.slot);
      resolve();
    };
    return {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.slot),
      update(_dt, nowMs) {
        const el = nowMs - t0;
        const target = Math.min(4, Math.floor(Math.max(0, el - 540) / 360));
        while (stoppedCnt < target) {
          stopTimes[stoppedCnt] = nowMs;
          stoppedCnt++;
          audio.ui('click');
          if (stoppedCnt >= 4 && landedAt === 0) {
            landedAt = nowMs;
            audio.stopSfx(Sfx.slot);
            audio.sfx(amount >= cap * 0.5 ? Sfx.fireworks : Sfx.points);
          }
        }
        if (landedAt > 0 && nowMs - landedAt >= 2000) {
          finish();
          return;
        }
        if (el >= 280 && (input.confirm || input.cancel || input.tapped)) {
          if (input.tapped) input.consumeTap();
          if (stoppedCnt < 4) {
            for (let i = stoppedCnt; i < 4; i++) stopTimes[i] = nowMs;
            stoppedCnt = 4;
            landedAt = nowMs;
            audio.stopSfx(Sfx.slot);
            audio.sfx(amount >= cap * 0.5 ? Sfx.fireworks : Sfx.points);
          } else {
            finish();
          }
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(136, 12, 10, 28));
        const totalW = 580;
        const startX = Math.round((STAGE_W - totalW) * 0.5);
        const midY = 46 + Math.round((SCREEN_H - 46) * 0.5);
        const machCx = startX + 270 + 150;
        const machCy = midY + 12;

        const bx = startX;
        const bw = 264;
        const bh = 196;
        const by = Math.round(midY - bh * 0.5);
        draw.msgBox(bx, by, bw, bh, { ribbon: '莊家不在！', ribbonPx: 16, radius: 22 });
        if (landedAt > 0) {
          draw.textCenter('自動獲勝！', bx + bw * 0.5, by + 50, 20, 0xffffef88, 1);
          draw.textCenter(fmtCasino(game, amount), bx + bw * 0.5, by + 88, 26, 0xff7cff98, 1, false);
          draw.textCenter('點一下繼續', bx + bw * 0.5, by + bh - 34, 12, 0xfff1cf73, 0);
        } else {
          draw.textWrap(`莊家${away}\n拉霸決定自動彩金\n最高 ${fmtCasino(game, cap)}`, bx + 20, by + 54, bw - 40, 15, 0xffffffff, 6, 1, true, 4);
          draw.textCenter('點一下快進', bx + bw * 0.5, by + bh - 34, 12, 0xfffff07a, 0);
        }

        const scale = 1.24;
        bank.drawSprite('Panel', 67, 0, machCx, machCy, scale);
        const wLeft = machCx - 96 * scale;
        const drumW = 34 * scale;
        const drumH = 44 * scale;
        draw.roundRect(wLeft - 4, machCy - drumH * 0.5 - 3, drumW * 5 + 8, drumH + 6, 8, 0xff1c1008);
        // Smooth vertical drum ribbon scrolling per digit (batched into 1 outer clip instead of 5 stencil passes!)
        const drumY = machCy - drumH * 0.5;
        const rw = drumW - 4;
        for (let i = 0; i < 5; i++) {
          const locked = i === 4 || i < stoppedCnt;
          const rx = wLeft + i * drumW + 2;
          draw.roundRectGradV(rx, drumY, rw, drumH, 6, locked ? 0xfffffce8 : 0xffe4dcd0, locked ? 0xfff0d494 : 0xffc6bcb0);
        }
        draw.pushClip(wLeft, drumY, drumW * 5, drumH);
        for (let i = 0; i < 5; i++) {
          const isZero = i === 4;
          const locked = isZero || i < stoppedCnt;
          const rx = wLeft + i * drumW + 2;
          if (isZero) {
            draw.textCenter('0', rx + rw * 0.5, drumY + 11, 28, 0xff7a5a28, 0, false);
          } else {
            const mod = i === 0 ? topD0 + 1 : 10;
            if (locked) {
              const settleT = clamp((nowMs - stopTimes[i]) / 160, 0, 1);
              const bounceY = Math.sin(settleT * Math.PI) * 5 * (1 - settleT);
              draw.textCenter(String(digits[i]), rx + rw * 0.5, drumY + 11 + bounceY, 28, 0xff281608, 0, false);
            } else {
              const pos = ((nowMs - t0) * 0.022 + i * 2.3) % mod;
              const base = Math.floor(pos);
              const frac = pos - base;
              for (let k = -1; k <= 1; k++) {
                const dig = (base + k + mod * 4) % mod;
                const dy = drumY + 11 + (k - frac) * drumH * 0.86;
                draw.textCenter(String(dig), rx + rw * 0.5, dy, 28, argb(205, 42, 24, 10), 0, false);
              }
            }
          }
        }
        draw.popClip();
        for (let i = 0; i < 5; i++) {
          const locked = i === 4 || i < stoppedCnt;
          const rx = wLeft + i * drumW + 2;
          draw.strokeRoundRect(rx, drumY, rw, drumH, 6, 1.5, locked ? 0xffffb820 : 0xff786248);
        }
        bank.drawSprite('Panel', 67, landedAt > 0 ? 2 : 3, machCx + 97 * scale, machCy - 80 * scale, scale);
      },
    };
  }

  // -------------------------------------------------------------------------
  // A. 111 清明上河 黃泥岡 智取生辰綱 5-Reel Slot (Upstream qm-slot.ts)
  // -------------------------------------------------------------------------
  if (k === 'qm-slot') {
    const value = clamp(Math.floor(Number(d.value ?? 0)), 0, 99999);
    const digits = String(value).padStart(5, '0').split('').map(Number);
    const human = d.human !== false && (!pl || !pl.autopilot);
    bank.warmSprite('Panel', 67, false);
    let pushedQmSlotMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-slot.mp3');
    const popQmSlotMusic = () => { if (pushedQmSlotMusic) { pushedQmSlotMusic = false; audio.popTheme(); } };
    audio.sfx(Sfx.slot, true);
    const t0 = host.now();
    let pulledAt = human ? 0 : t0 + 550;
    let stoppedCount = 0;
    let landedAt = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.stopSfx(Sfx.slot);
      popQmSlotMusic();
      resolve();
    };
    return {
      blocksBoard: true,
      onDispose: () => { audio.stopSfx(Sfx.slot); popQmSlotMusic(); },
      update(_dt, nowMs) {
        if (!pulledAt && nowMs - t0 >= 4500) {
          pulledAt = nowMs;
          audio.ui('click');
        }
        if (input.confirm || input.cancel || input.tapped) {
          if (input.tapped) input.consumeTap();
          if (!pulledAt) {
            pulledAt = nowMs;
            audio.ui('click');
            return;
          }
          if (landedAt > 0 && nowMs - landedAt >= 260) {
            finish();
            return;
          }
          if (stoppedCount < 5) {
            stoppedCount = 5;
            landedAt = nowMs;
            audio.stopSfx(Sfx.slot);
            audio.sfx(value >= 50000 ? Sfx.fireworks : Sfx.points);
            return;
          }
        }
        if (pulledAt > 0 && stoppedCount < 5) {
          const nextCnt = Math.min(5, Math.floor((nowMs - pulledAt) / 310));
          if (nextCnt > stoppedCount) {
            stoppedCount = nextCnt;
            audio.sfx(Sfx.key);
            if (stoppedCount >= 5) {
              landedAt = nowMs;
              audio.stopSfx(Sfx.slot);
              audio.sfx(value >= 50000 ? Sfx.fireworks : Sfx.points);
            }
          }
        }
        if (landedAt > 0 && nowMs - landedAt >= 2300) {
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(122, 14, 10, 26));
        const totalW = 580;
        const startX = Math.round((STAGE_W - totalW) * 0.5);
        const midY = 46 + Math.round((SCREEN_H - 46) * 0.5);
        const machCx = startX + 270 + 150;
        const machCy = midY + 12;

        if (landedAt > 0 && value >= 50000) {
          const rot = ((nowMs - landedAt) / 6000) * Math.PI * 2;
          draw.softGlowCircle(machCx, machCy, 195, 0xffd040, 130, true);
          draw.sunburstRays(machCx, machCy, 250, rot, 0xffe26e, 145);
        }

        const bx = startX;
        const bw = 264;
        const bh = 196;
        const by = Math.round(midY - bh * 0.5);
        draw.msgBox(bx, by, bw, bh, { ribbon: '黃泥岡 · 生辰綱', ribbonPx: 15, radius: 22 });
        if (landedAt > 0) {
          draw.textCenter('劫得生辰綱！', bx + bw * 0.5, by + 48, 20, 0xffffef88, 1);
          draw.textCenter(`${money(value)}`, bx + bw * 0.5, by + 84, 28, 0xffffd84a, 1, false);
          draw.roundRect(bx + 26, by + bh - 44, bw - 52, 28, 14, argb(150, 8, 22, 68));
          draw.textCenter('點一下繼續', bx + bw * 0.5, by + bh - 39, 12, 0xffd2f2ff, 0);
        } else {
          draw.textWrap('智取生辰綱\n楊志押送的十萬貫金珠寶貝', bx + 20, by + 50, bw - 40, 15, 0xffffffff, 6, 1, true, 3);
          draw.roundRect(bx + 22, by + bh - 44, bw - 44, 28, 14, argb(165, 8, 22, 68));
          draw.textCenter(!pulledAt ? '點一下拉下拉桿！' : '五軸依次開獎中…', bx + bw * 0.5, by + bh - 39, 12, 0xfffff07a, 0);
        }

        // Right: Panel#67 body + 5 crisp digit drums!
        const scale = 1.24;
        bank.drawSprite('Panel', 67, 0, machCx, machCy, scale);
        const wLeft = machCx - 96 * scale;
        const drumW = 34 * scale;
        const drumH = 44 * scale;
        draw.roundRect(wLeft - 4, machCy - drumH * 0.5 - 3, drumW * 5 + 8, drumH + 6, 8, 0xff1c1008);
        for (let i = 0; i < 5; i++) {
          const locked = i < stoppedCount;
          const dVal = locked ? digits[i] : Math.floor((nowMs / 45 + i * 3) % 10);
          const rx = wLeft + i * drumW + 2;
          const ry = machCy - drumH * 0.5;
          draw.roundRectGradV(rx, ry, drumW - 4, drumH, 6, locked ? 0xfffffce8 : 0xffe4dcd0, locked ? 0xfff0d494 : 0xffc6bcb0);
          draw.strokeRoundRect(rx, ry, drumW - 4, drumH, 6, 1.5, locked ? 0xffffb820 : 0xff786248);
          draw.textCenter(String(dVal), rx + (drumW - 4) * 0.5, ry + 11, 28, dVal === 7 ? 0xffcc1e24 : 0xff281608, 0, false);
        }
        const leverDown = pulledAt > 0 && landedAt === 0;
        bank.drawSprite('Panel', 67, leverDown ? 3 : 2, machCx + 97 * scale, machCy - 80 * scale, scale);
      },
    };
  }

  // -------------------------------------------------------------------------
  // B. 105 大富翁城 5-Reel Video Slot Show (`cslot-spins`) — 1:1 Android 1.4.2 slot-show.ts!
  // -------------------------------------------------------------------------
  if (k === 'cslot-spins') {
    return createSlot5ShowModal(game, ev, resolve);
  }

  // -------------------------------------------------------------------------
  // C. 110 長安 博戲坊 / 111 瓦舍勾欄 開盅 (1:1 Android 1.4.2 cn-dice.ts + cn-dice.css!)
  // -------------------------------------------------------------------------
  if (k === 'cn-dice-roll') {
    const dice = Array.isArray(d.dice) && d.dice.length >= 3 ? (d.dice as number[]) : [3, 4, 5];
    const sumVal = Number(d.sum ?? dice.reduce((a, b) => a + b, 0));
    const isBig = d.isBig !== undefined ? !!d.isBig : sumVal >= 11;
    const betBig = d.big !== undefined ? !!d.big : isBig;
    const hit = d.hit !== undefined ? !!d.hit : !!d.won;
    const amount = Number(d.amount ?? 0);
    const isQm = game.settings.mapId === 111;
    const hall = game.rules?.facilityNames?.[0] ?? (isQm ? '瓦舍勾欄' : '博戲坊');
    const hallPic = isQm ? 'maps/remake/qingming/dice/hall.png' : 'maps/remake/changan/dice/hall.png';
    const dealerPic = isQm ? 'maps/remake/qingming/dice/dealer.png' : 'maps/remake/changan/dice/dealer.png';
    bank.pic(hallPic, false);
    bank.pic(dealerPic, false);
    bank.pic('maps/remake/changan/dice/tray.png', false);
    bank.pic('maps/remake/changan/dice/cup.png', false);
    bank.pic('maps/remake/changan/dice/tile-big.png', false);
    bank.pic('maps/remake/changan/dice/tile-small.png', false);
    bank.pic('maps/remake/changan/dice/win-pouch.png', false);
    bank.pic('maps/remake/changan/dice/win-ingot.png', false);
    bank.pic('maps/remake/changan/dice/token-coins.png', false);
    bank.pic('maps/remake/changan/dice/confetti.png', false);
    bank.pic('maps/remake/changan/dice/lose-purse.png', false);
    bank.pic('maps/remake/changan/dice/rain-cloud.png', false);

    let pushedDiceRollMusic = audio.pushMusicPath('maps/remake/changan/music/cn-dice.mp3');
    const popDiceRollMusic = () => { if (pushedDiceRollMusic) { pushedDiceRollMusic = false; audio.popTheme(); } };

    // Deterministic 20 falling spinning coins/ingots on win
    const coins = Array.from({ length: 20 }, (_, i) => ({
      x: 56 + ((i * 197 + 43) % (SCREEN_W - 112)),
      delay: i * 85,
      dur: 1550 + (i % 5) * 160,
      sz: 42 + (i % 4) * 9,
      rotSpd: (i % 2 === 0 ? 1 : -1) * (3.6 + (i % 3) * 1.4),
      ingot: i % 4 === 0,
    }));

    const SHAKE_MS = 1320;
    const LIFT_MS = 600;
    const SUM_AT = SHAKE_MS + 460;
    const RES_AT = SHAKE_MS + LIFT_MS + 320;
    const CLOSE_AT = RES_AT + 2700;

    const t0 = host.now();
    let skipOffset = 0;
    cnSound('rattle');
    let revealedSfx = false;
    let verdictSfx = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      popDiceRollMusic();
      resolve();
    };
    return {
      blocksBoard: true,
      onDispose: popDiceRollMusic,
      update(_dt, nowMs) {
        const el = nowMs - t0 + skipOffset;
        if (el >= SHAKE_MS && !revealedSfx) {
          revealedSfx = true;
          cnSound('land');
        }
        if (el >= RES_AT && !verdictSfx) {
          verdictSfx = true;
          audio.ui(hit ? 'yes' : 'no');
          cnSound(hit ? 'cheer' : 'boo');
          if (hit) cnSound('coins');
        }
        if (el >= CLOSE_AT) {
          finish();
          return;
        }
        if (nowMs - t0 >= 320 && (input.confirm || input.cancel || input.tapped)) {
          if (input.tapped) input.consumeTap();
          if (el < RES_AT) {
            // Fast-forward cleanly straight to revealed verdict state!
            skipOffset = RES_AT - (nowMs - t0);
            if (!revealedSfx) { revealedSfx = true; cnSound('land'); }
            if (!verdictSfx) {
              verdictSfx = true;
              audio.ui(hit ? 'yes' : 'no');
              cnSound(hit ? 'cheer' : 'boo');
              if (hit) cnSound('coins');
            }
            return;
          }
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0 + skipOffset;
        // Fullscreen 960x544 seamless Hall + Dealer + Stacked Big/Small Tiles!
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1c0c08);
        bank.drawPicInBox(hallPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(78, 18, 6, 4));
        bank.drawPicInBox(dealerPic, 10, 68, 250, 470, 'contain');

        // Top-left status + Top-center Hall plaque
        drawCnFrame(20, 14, 280, 40, { r: 10, diamonds: false });
        draw.textFit(`${pl ? T(game.name(pl.id)) : '客官'}・押「${betBig ? '大' : '小'}」`, 30, 25, 260, 14, 0xffffe3a0, 1, 'left');
        drawCnFrame(SCREEN_W * 0.5 - 122, 10, 244, 48, { r: 10 });
        draw.textCenter(T(hall), SCREEN_W * 0.5, 22, 22, 0xffffe3a0, 1);

        // Dealer speech bubble reacting to roll & verdict (.cnd-say)
        const sayText =
          el < RES_AT
            ? `${pl ? T(game.name(pl.id)) : '客官'}押「${betBig ? '大' : '小'}」！買定離手——開搖！`
            : hit
              ? '哎呀，客官好手氣…… 莊家這回賠了！'
              : '多謝客官捧場～ 下回再來試試手氣！';
        drawCnCard(220, 74, 466, 56, { r: 12 });
        draw.textFit(T(sayText), 234, 92, 438, 16, 0xff4a1e0a, 0, 'center');

        // Right stacked Big/Small medallions (selected glowing, unselected dimmed, with gold 大/小 calligraphy matching cn-dice.ts:73-74!)
        const tileX = 758, tileSz = 136, bigY = 178, smallY = 344;
        const drawMedallion = (pic: string, ty: number, active: boolean, bigCh: string, sub: string) => {
          if (active) draw.softGlowCircle(tileX + tileSz * 0.5, ty + tileSz * 0.5, tileSz * 0.62, 0xffd24a, 155, true);
          bank.drawPicInBox(pic, tileX, ty, tileSz, tileSz, 'contain', active ? 0xffffffff : 0x88999999);
          draw.textCenter(bigCh, tileX + tileSz * 0.5, ty + 28, 46, active ? 0xfffff7d0 : 0xbbccc0a0, 2);
          draw.textCenter(sub, tileX + tileSz * 0.5, ty + tileSz - 32, 13, active ? 0xffffe7b0 : 0xaa9e9278, 1);
        };
        drawMedallion('maps/remake/changan/dice/tile-big.png', bigY, betBig, '大', '11–18 點');
        drawMedallion('maps/remake/changan/dice/tile-small.png', smallY, !betBig, '小', '3–10 點');

        // Center wooden tray + 3 pip dice
        const trayCx = 494, trayCy = 278;
        bank.drawPicInBox('maps/remake/changan/dice/tray.png', trayCx - 178, trayCy - 56, 356, 146, 'contain');
        if (el >= SHAKE_MS) {
          for (let i = 0; i < 3; i++) {
            drawPipDie(dice[i], trayCx - 108 + i * 78, trayCy - 24, 60, { glow: hit && el >= RES_AT });
          }
        }

        // Rotating Cup Shake (3 cycles ±14°) -> Tilted -30° Lift-Aside staying visible beside tray!
        const cupTex = bank.pic('maps/remake/changan/dice/cup.png', false);
        let cupX = trayCx, cupY = trayCy - 12, cupAng = 0;
        if (el < SHAKE_MS) {
          const phase = ((el % 440) / 440) * Math.PI * 2;
          cupX = trayCx + Math.sin(phase) * 20;
          cupY = trayCy - 12 - Math.abs(Math.sin(phase)) * 22;
          cupAng = (Math.sin(phase) * 14 * Math.PI) / 180;
        } else {
          const u = clamp((el - SHAKE_MS) / LIFT_MS, 0, 1);
          const ease = 1 - Math.pow(1 - u, 3);
          cupX = trayCx - 168 * ease;
          cupY = trayCy - 12 - 34 * ease;
          cupAng = (-30 * ease * Math.PI) / 180;
        }
        if (cupTex) {
          drawRotatedQuad4(cupTex.id, cupX, cupY, 152, 152, cupAng);
        } else {
          bank.drawPicInBox('maps/remake/changan/dice/cup.png', cupX - 76, cupY - 76, 152, 152, 'contain');
        }

        // Popping Sum Readout (.cnd-sum)
        if (el >= SUM_AT) {
          const su = clamp((el - SUM_AT) / 340, 0, 1);
          const pop = su < 0.65 ? 0.5 + (su / 0.65) * 0.62 : 1.12 - ((su - 0.65) / 0.35) * 0.12;
          const sumW = Math.round(330 * pop);
          const sumH = Math.round(44 * pop);
          drawCnFrame(trayCx - sumW * 0.5, 344 - sumH * 0.5, sumW, sumH, { r: 12, diamonds: false });
          draw.textCenter(`${dice.join(' + ')} = ${sumVal}　開${isBig ? '大' : '小'}`, trayCx, 333, 20, 0xfffff298, 1);
        }

        // Verdict Tang Gold/Crimson (win) or Silver/Slate (lose) Plaque + Pouch/Purse + Coin Rain / Rain Cloud!
        if (el >= RES_AT) {
          const rEl = el - RES_AT;
          const ru = clamp(rEl / 320, 0, 1);
          const scale = ru < 0.7 ? 0.4 + (ru / 0.7) * 0.68 : 1.08 - ((ru - 0.7) / 0.3) * 0.08;
          const pw = Math.round(480 * scale);
          const ph = Math.round(108 * scale);
          const px = Math.round(trayCx - pw * 0.5);
          const py = Math.round(448 - ph * 0.5);

          if (hit) {
            drawCnFrame(px, py, pw, ph, { r: 14 });
            // Confetti burst + 20 falling spinning coins/ingots
            if (rEl < 1400) {
              const cu = rEl / 1400;
              const cSz = Math.round(280 * (0.35 + 0.95 * cu));
              const cAlpha = Math.round(255 * (1 - cu));
              bank.drawPicInBox('maps/remake/changan/dice/confetti.png', trayCx - cSz * 0.5, 240 - cSz * 0.5, cSz, cSz, 'contain', argb(cAlpha, 255, 255, 255));
            }
            for (const c of coins) {
              if (rEl < c.delay) continue;
              const cu = (rEl - c.delay) / c.dur;
              if (cu > 1) continue;
              const cy = -40 + (SCREEN_H + 90) * cu;
              const cTex = bank.pic(c.ingot ? 'maps/remake/changan/dice/win-ingot.png' : 'maps/remake/changan/dice/token-coins.png', false);
              if (cTex) drawRotatedQuad4(cTex.id, c.x, cy, c.sz, c.sz, cu * c.rotSpd);
            }
          } else {
            // Silver/slate lose frame (.cnd-result.lose)
            draw.roundRectGradV(px, py, pw, ph, 14, 0xff465062, 0xff222834);
            draw.strokeRoundRect(px, py, pw, ph, 14, 2.5, 0xff9aa8be);
            draw.strokeRoundRect(px + 4, py + 4, pw - 8, ph - 8, 11, 1.2, argb(140, 210, 224, 244));
          }

          // Bobbing win-pouch or wobbling lose-purse + hovering rain-cloud!
          const iconCx = px + 68;
          const iconCy = py + ph * 0.5 + (hit ? Math.sin(rEl * 0.009) * 5 : 0);
          const iconAng = hit ? 0 : rEl < 1500 ? Math.sin(rEl * 0.024) * 0.14 : 0;
          const iconTex = bank.pic(hit ? 'maps/remake/changan/dice/win-pouch.png' : 'maps/remake/changan/dice/lose-purse.png', false);
          if (iconTex) drawRotatedQuad4(iconTex.id, iconCx, iconCy, 108, 108, iconAng);
          if (!hit) {
            const cloudAlpha = Math.round(255 * clamp(rEl / 400, 0, 1) * clamp((2700 - rEl) / 400, 0, 1));
            bank.drawPicInBox('maps/remake/changan/dice/rain-cloud.png', iconCx - 64, py - 54, 128, 76, 'contain', argb(cloudAlpha, 255, 255, 255));
          }

          draw.text(hit ? '押中了！' : '押錯了…', px + 132, py + 16, 26, hit ? 0xfffff280 : 0xffd8e4f6, 1);
          draw.textFit(
            `開${isBig ? '大' : '小'}・${sumVal} 點　${hit ? '莊家付' : '付莊家'} ${Math.round(amount).toLocaleString('en-US')} 文`,
            px + 132,
            py + 56,
            pw - 148,
            17,
            hit ? 0xffffe6a8 : 0xffb8c6dc,
            1,
            'left',
          );
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // D. 110 長安 鬥雞大賽 (1:1 Android 1.4.2 cn-cock.ts + cn-cock.css!)
  //    Full 960x544 multi-turn combat choreography + tournament bracket + 8x fast-forward + true podium ceremony!
  // -------------------------------------------------------------------------
  if (k === 'cn-cock-fight') {
    const ROOSTERS = [
      { no: '一號', name: '赤冠將軍', sp: '烈焰爪', fx: 'fx-fire', col: 0xffd8402a, glow: 0xffffd040 },
      { no: '二號', name: '烏金劍', sp: '黑風斬', fx: 'fx-wind', col: 0xff28483c, glow: 0xff7fff9a },
      { no: '三號', name: '白玉翎', sp: '白鶴旋', fx: 'fx-crane', col: 0xffd8d8e6, glow: 0xffffd040 },
      { no: '四號', name: '花斑虎', sp: '猛虎撲', fx: 'fx-tiger', col: 0xffb8742a, glow: 0xffffd040 },
    ];
    const bouts = Array.isArray(d.bouts) ? (d.bouts as number[][]) : [[0, 1, 0], [2, 3, 2], [1, 3, 1], [0, 2, 0]];
    const rank = Array.isArray(d.rank) && d.rank.length >= 4 ? (d.rank as number[]) : [0, 2, 1, 3];
    const hit = !!d.hit;
    const prize = Number(d.prize ?? 0);
    const cashLost = Number(d.cash ?? 0);
    const oddsVal = Number(d.odds ?? 0);
    const betType = String(d.type ?? 'win') as CockType;
    const picksArr = Array.isArray(d.picks) ? (d.picks as number[]) : [];
    const stakeKind = String(d.stake ?? 'cash');
    const human = d.human !== false;

    const COCK_ART = 'maps/remake/changan/cock';
    bank.pic(`${COCK_ART}/arena.png`, false);
    bank.pic(`${COCK_ART}/podium.png`, false);
    bank.pic(`${COCK_ART}/vs.png`, false);
    bank.pic(`${COCK_ART}/fx-impact.png`, false);
    bank.pic(`${COCK_ART}/fx-spark.png`, false);
    bank.pic(`${COCK_ART}/fx-dust.png`, false);
    bank.pic(`${COCK_ART}/fx-dizzy.png`, false);
    bank.pic(`${COCK_ART}/confetti.png`, false);
    bank.pic(`${COCK_ART}/win-pouch.png`, false);
    bank.pic(`${COCK_ART}/win-ingot.png`, false);
    bank.pic(`${COCK_ART}/token-coins.png`, false);
    bank.pic(`${COCK_ART}/lose-purse.png`, false);
    bank.pic(`${COCK_ART}/rain-cloud.png`, false);
    bank.pic(`${COCK_ART}/lose-chick.png`, false);
    for (let r = 1; r <= 3; r++) bank.pic(`${COCK_ART}/rosette-${r}.png`, false);
    for (const r of ROOSTERS) bank.pic(`${COCK_ART}/${r.fx}.png`, false);
    for (let i = 1; i <= 4; i++) {
      for (const p of ['ready', 'charge', 'peck', 'kick', 'dodge', 'hurt', 'win', 'ko', 'second', 'third']) {
        bank.pic(`${COCK_ART}/r${i}-${p}.png`, false);
      }
    }
    const champPose = Math.random() < 0.5 ? 'boss' : 'boss2';
    const lastPose = (['last', 'crutch', 'bandaid', 'brace'] as const)[Math.floor(Math.random() * 4)];
    bank.pic(`${COCK_ART}/r${(rank[0] ?? 0) + 1}-${champPose}.png`, false);
    bank.pic(`${COCK_ART}/r${(rank[3] ?? 3) + 1}-${lastPose}.png`, false);

    let pushedCockFightMusic = audio.pushMusicPath('maps/remake/changan/music/cn-cock.mp3');
    const popCockFightMusic = () => { if (pushedCockFightMusic) { pushedCockFightMusic = false; audio.popTheme(); } };

    // Pre-generate authentic multi-turn combat timeline per bout (matches cn-cock.ts:157-231!)
    type BeatKind = 'intro' | 'special' | 'dodge' | 'kick' | 'peck' | 'ko';
    interface FightBeat {
      kind: BeatKind;
      att: 0 | 1;
      dur: number;
      hpAfter: [number, number];
      callout: string;
      sfxFired: boolean;
      impactSfxFired: boolean;
    }
    interface BoutScript {
      title: string;
      a: number;
      b: number;
      winner: 0 | 1;
      beats: FightBeat[];
    }
    const BOUT_TITLES = ['半決賽一', '半決賽二', '季軍賽', '總決賽'];
    const scripts: BoutScript[] = [];
    if (human) {
      for (let bi = 0; bi < Math.min(4, bouts.length); bi++) {
        const [a, b, wId] = bouts[bi];
        const winner: 0 | 1 = wId === a ? 0 : 1;
        const hp: [number, number] = [100, 100];
        const used = [false, false];
        const beats: FightBeat[] = [
          { kind: 'intro', att: 0, dur: 1150, hpAfter: [100, 100], callout: '', sfxFired: false, impactSfxFired: false },
        ];
        let turn: 0 | 1 = Math.random() < 0.5 ? 0 : 1;
        let guard = 0;
        while (hp[0] > 0 && hp[1] > 0 && guard++ < 16) {
          const att = turn;
          const def: 0 | 1 = att === 0 ? 1 : 0;
          turn = def;
          const special = !used[att] && (att === winner ? hp[att] < hp[def] || Math.random() < 0.22 : Math.random() < 0.12) && hp[def] > 20;
          const dodge = !special && Math.random() < (def === winner ? 0.28 : 0.14);
          const kick = !special && Math.random() < 0.42;
          let kind: BeatKind = 'peck';
          let dur = 820;
          let callout = '';
          if (special) {
            used[att] = true;
            kind = 'special';
            dur = 1750;
            callout = ROOSTERS[att === 0 ? a : b].sp;
            hp[def] = Math.max(def === winner ? 1 : 0, hp[def] - 45 - Math.floor(Math.random() * 10));
          } else if (dodge) {
            kind = 'dodge';
            dur = 860;
            callout = '閃！';
          } else if (kick) {
            kind = 'kick';
            dur = 920;
            callout = '飛踢！';
            hp[def] = Math.max(def === winner ? 1 : 0, hp[def] - 24 - Math.floor(Math.random() * 8));
          } else {
            kind = 'peck';
            dur = 780;
            callout = ['啄！', '連啄！', '啄眼！'][Math.floor(Math.random() * 3)];
            hp[def] = Math.max(def === winner ? 1 : 0, hp[def] - 15 - Math.floor(Math.random() * 8));
          }
          if (hp[1 - winner] === 1 && def === 1 - winner) hp[def] = 0;
          beats.push({ kind, att, dur, hpAfter: [hp[0], hp[1]], callout, sfxFired: false, impactSfxFired: false });
          if (hp[1 - winner] <= 1 && turn !== winner) turn = winner;
        }
        hp[1 - winner] = 0;
        beats.push({ kind: 'ko', att: winner, dur: 1450, hpAfter: [hp[0], hp[1]], callout: `${ROOSTERS[winner === 0 ? a : b].no} 勝！`, sfxFired: false, impactSfxFired: false });
        scripts.push({ title: BOUT_TITLES[bi] ?? '激戰中', a, b, winner, beats });
      }
    }

    // Feathers + Podium Coins
    interface FeatherP { x: number; y: number; vx: number; vy: number; col: number; born: number; dur: number; rot: number }
    const feathers: FeatherP[] = [];
    const spawnFeathers = (x: number, y: number, col: number, n: number, nowMs: number) => {
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 70 + Math.random() * 145;
        feathers.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 45, col, born: nowMs, dur: 950, rot: Math.random() * 6 });
      }
    };
    const podiumCoins = Array.from({ length: 24 }, (_, i) => ({
      x: 42 + ((i * 179 + 31) % (SCREEN_W - 84)),
      delay: 1450 + i * 80,
      dur: 1600 + (i % 5) * 180,
      sz: 40 + (i % 4) * 8,
      rotSpd: (i % 2 === 0 ? 1 : -1) * (3.8 + (i % 3) * 1.2),
      ingot: i % 4 === 0,
    }));

    let boutIdx = 0;
    let beatIdx = 0;
    let beatMs = 0;
    let curHp: [number, number] = [100, 100];
    let fast = false;
    let onPodium = !human || scripts.length === 0;
    let podiumMs = 0;
    let podiumSfx = false;
    let shakeUntil = 0;
    let shakeAmp = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      popCockFightMusic();
      resolve();
    };
    const skipBtnX = SCREEN_W - 146, skipBtnY = SCREEN_H - 54, skipBtnW = 128, skipBtnH = 38;

    return {
      blocksBoard: true,
      onDispose: popCockFightMusic,
      update(dtMs, nowMs) {
        if (onPodium) {
          podiumMs += dtMs;
          if (podiumMs >= 1450 && !podiumSfx) {
            podiumSfx = true;
            audio.ui(hit ? 'yes' : 'no');
            cnSound(hit ? 'cheer' : 'boo');
            if (hit) cnSound('coins');
          }
          if (podiumMs >= 4600 || (podiumMs >= 420 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            if (podiumMs < 1450) {
              podiumMs = 1450;
              return;
            }
            finish();
          }
          return;
        }

        // Toggle 8x fast-forward via 快轉 button or tap/confirm (matches cn-cock.ts:235!)
        if (input.tapped) {
          input.consumeTap();
          if (input.hitTap(skipBtnX, skipBtnY, skipBtnW, skipBtnH) || !fast) {
            fast = true;
            audio.ui('click');
          } else {
            onPodium = true;
            podiumMs = 0;
            return;
          }
        } else if (input.confirm || input.cancel) {
          if (!fast) { fast = true; audio.ui('click'); }
          else { onPodium = true; podiumMs = 0; return; }
        }

        const sc = scripts[boutIdx];
        const bt = sc.beats[beatIdx];
        const stepDt = dtMs * (fast ? 6.5 : 1.0);
        beatMs += stepDt;

        // Fire synchronized beat SFX & feather bursts
        if (!bt.sfxFired) {
          bt.sfxFired = true;
          if (bt.kind === 'intro') cnSound('crow');
          else if (bt.kind === 'special') { cnSound('special'); cnSound('flap'); }
          else if (bt.kind === 'ko') { cnSound('ko'); cnSound('cheer'); }
        }
        const impactAt = bt.kind === 'special' ? 920 : bt.kind === 'kick' ? 320 : bt.kind === 'peck' ? 240 : bt.kind === 'dodge' ? 240 : 99999;
        if (!bt.impactSfxFired && beatMs >= impactAt) {
          bt.impactSfxFired = true;
          curHp = [bt.hpAfter[0], bt.hpAfter[1]];
          const defIdx = bt.att === 0 ? sc.b : sc.a;
          const impactX = bt.att === 0 ? 590 : 370;
          if (bt.kind === 'special') {
            cnSound('kick');
            cnSound('cheer');
            shakeAmp = 14;
            shakeUntil = nowMs + 300;
            spawnFeathers(impactX, 300, ROOSTERS[defIdx].col, 20, nowMs);
          } else if (bt.kind === 'dodge') {
            cnSound('whoosh');
            cnSound('flap');
          } else if (bt.kind === 'kick') {
            cnSound('kick');
            cnSound('flap');
            shakeAmp = 8;
            shakeUntil = nowMs + 220;
            spawnFeathers(impactX, 300, ROOSTERS[defIdx].col, 14, nowMs);
          } else if (bt.kind === 'peck') {
            cnSound('peck');
            spawnFeathers(impactX, 300, ROOSTERS[defIdx].col, 8, nowMs);
          }
        }

        if (beatMs >= bt.dur) {
          curHp = [bt.hpAfter[0], bt.hpAfter[1]];
          beatMs = 0;
          beatIdx++;
          if (beatIdx >= sc.beats.length) {
            beatIdx = 0;
            boutIdx++;
            curHp = [100, 100];
            if (boutIdx >= scripts.length) {
              onPodium = true;
              podiumMs = 0;
            }
          }
        }
      },
      render(nowMs) {
        if (!onPodium) {
          const sc = scripts[boutIdx];
          const bt = sc.beats[beatIdx];
          const u = clamp(beatMs / bt.dur, 0, 1);
          const shX = nowMs < shakeUntil ? Math.sin(nowMs * 0.19) * shakeAmp : 0;
          const shY = nowMs < shakeUntil ? Math.cos(nowMs * 0.23) * (shakeAmp * 0.45) : 0;

          draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1a0a06);
          bank.drawPicInBox(`${COCK_ART}/arena.png`, shX, shY, SCREEN_W, SCREEN_H, 'cover');
          if (bt.kind === 'special' && u < 0.85) {
            draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(135 * Math.sin(Math.min(1, u / 0.85) * Math.PI)), 8, 2, 2));
          }

          // Top-center round plaque + Tang crimson/gold inward-draining HP bars
          const rA = ROOSTERS[sc.a];
          const rB = ROOSTERS[sc.b];
          drawCnFrame(SCREEN_W * 0.5 - 104, 10, 208, 44, { r: 10 });
          draw.textCenter(bt.kind === 'ko' ? bt.callout : sc.title, SCREEN_W * 0.5, 22, 20, 0xffffe3a0, 1);

          // Left HP bar (drains inward right->left)
          drawCnFrame(18, 12, 326, 48, { r: 8, diamonds: false });
          draw.text(`${rA.no} ${rA.name}`, 28, 17, 14, 0xfffff0c8, 1);
          draw.roundRect(28, 37, 306, 15, 7, 0xff281010);
          if (curHp[0] > 0) draw.gradRectH(28, 37, Math.round(306 * (curHp[0] / 100)), 15, 0xffc82018, 0xfff8b830);

          // Right HP bar (drains inward left->right)
          drawCnFrame(SCREEN_W - 344, 12, 326, 48, { r: 8, diamonds: false });
          draw.textRight(`${rB.no} ${rB.name}`, SCREEN_W - 28, 17, 14, 0xfffff0c8, 1);
          draw.roundRect(SCREEN_W - 334, 37, 306, 15, 7, 0xff281010);
          if (curHp[1] > 0) {
            const rw = Math.round(306 * (curHp[1] / 100));
            draw.gradRectH(SCREEN_W - 28 - rw, 37, rw, 15, 0xfff8b830, 0xffc82018);
          }

          // Tournament bracket card on top-right below HP bar (.cnk-bracket)
          const bx = SCREEN_W - 196, by = 70, bw = 180, bh = 138;
          draw.roundRect(bx, by, bw, bh, 10, argb(185, 26, 10, 6));
          draw.strokeRoundRect(bx, by, bw, bh, 10, 1.5, 0xffe6b448);
          for (let i = 0; i < Math.min(4, bouts.length); i++) {
            const [ba, bb, bwId] = bouts[i];
            const showPair = i < 2 || boutIdx >= 2;
            const doneB = i < boutIdx;
            const label = showPair ? `${ROOSTERS[ba].no}對${ROOSTERS[bb].no}${doneB ? `→${ROOSTERS[bwId].no}` : ''}` : '？';
            draw.textFit(`${BOUT_TITLES[i]}：${label}`, bx + 8, by + 10 + i * 31, bw - 16, 12, i === boutIdx ? 0xffffea72 : 0xffe8d6b8, i === boutIdx ? 1 : 0, 'left');
          }

          // Compute dynamic rooster positions, poses, and horizontal mirroring (right rooster flipX=true!)
          let lx = 296 + shX, ly = 342 + shY, rx = 664 + shX, ry = 342 + shY;
          let poseL = 'ready', poseR = 'ready', scaleL = 1, scaleR = 1;
          const setSide = (side: 0 | 1, dx: number, dy: number, p: string, sc2 = 1) => {
            if (side === 0) { lx += dx; ly += dy; poseL = p; scaleL = sc2; }
            else { rx -= dx; ry += dy; poseR = p; scaleR = sc2; }
          };

          if (bt.kind === 'intro') {
            const slide = clamp(beatMs / 420, 0, 1);
            const ease = 1 - Math.pow(1 - slide, 3);
            lx -= (1 - ease) * 380;
            rx += (1 - ease) * 380;
          } else if (bt.kind === 'special') {
            const def: 0 | 1 = bt.att === 0 ? 1 : 0;
            if (beatMs < 760) {
              const cu = beatMs / 760;
              setSide(bt.att, 0, 0, 'charge', 1 + 0.14 * Math.sin(cu * Math.PI));
              const auraX = bt.att === 0 ? lx : rx;
              draw.softGlowCircle(auraX, 342, 130, ROOSTERS[bt.att === 0 ? sc.a : sc.b].glow & 0xffffff, 150, true);
            } else {
              const lu = clamp((beatMs - 760) / 760, 0, 1);
              const arcX = Math.sin(lu * Math.PI) * 210;
              const arcY = -Math.sin(lu * Math.PI) * 95;
              setSide(bt.att, arcX, arcY, 'kick');
              if (beatMs >= 920) setSide(def, -36 * Math.sin(clamp((beatMs - 920) / 420, 0, 1) * Math.PI), -8, 'hurt');
            }
          } else if (bt.kind === 'dodge') {
            const def: 0 | 1 = bt.att === 0 ? 1 : 0;
            const lu = clamp(beatMs / 560, 0, 1);
            setSide(bt.att, Math.sin(lu * Math.PI) * 140, -Math.sin(lu * Math.PI) * 40, 'kick');
            if (beatMs >= 200) {
              const du = clamp((beatMs - 200) / 520, 0, 1);
              setSide(def, -Math.sin(du * Math.PI) * 86, 18 * Math.sin(du * Math.PI), 'dodge');
            }
          } else if (bt.kind === 'kick' || bt.kind === 'peck') {
            const def: 0 | 1 = bt.att === 0 ? 1 : 0;
            const isK = bt.kind === 'kick';
            const lu = clamp(beatMs / (isK ? 640 : 480), 0, 1);
            setSide(bt.att, Math.sin(lu * Math.PI) * (isK ? 180 : 140), isK ? -Math.sin(lu * Math.PI) * 82 : -Math.sin(lu * Math.PI) * 14, bt.kind);
            const imp = isK ? 320 : 240;
            if (beatMs >= imp) {
              const hu = clamp((beatMs - imp) / 360, 0, 1);
              setSide(def, -Math.sin(hu * Math.PI) * 44, -8 * Math.sin(hu * Math.PI), 'hurt');
            }
          } else if (bt.kind === 'ko') {
            const loser: 0 | 1 = sc.winner === 0 ? 1 : 0;
            setSide(sc.winner, 0, 0, 'win');
            setSide(loser, -24, 18, 'ko');
          }

          const drawRooster = (idx: number, poseName: string, cx: number, cy: number, sc2: number, flipX: boolean) => {
            const sz = Math.round(236 * sc2);
            const tex = bank.pic(`${COCK_ART}/r${idx + 1}-${poseName}.png`, false);
            if (tex) drawRotatedQuad4(tex.id, cx, cy, sz, sz, 0, 0xffffffff, flipX);
          };
          // Draw defender behind attacker
          if (bt.att === 0) {
            drawRooster(sc.b, poseR, rx, ry, scaleR, true);
            drawRooster(sc.a, poseL, lx, ly, scaleL, false);
          } else {
            drawRooster(sc.a, poseL, lx, ly, scaleL, false);
            drawRooster(sc.b, poseR, rx, ry, scaleR, true);
          }

          // Beat-specific FX sprites & callouts
          if (bt.kind === 'intro' && beatMs >= 320) {
            const vu = clamp((beatMs - 320) / 760, 0, 1);
            const vSz = Math.round(168 * (vu < 0.35 ? 0.3 + (vu / 0.35) * 0.85 : 1.15 - (vu - 0.35) * 0.2));
            const vTex = bank.pic(`${COCK_ART}/vs.png`, false);
            if (vTex) drawRotatedQuad4(vTex.id, SCREEN_W * 0.5, 250, vSz, vSz, (1 - vu) * -0.4, argb(Math.round(255 * (1 - clamp((vu - 0.78) / 0.22, 0, 1))), 255, 255, 255));
          } else if (bt.kind === 'special') {
            if (beatMs < 1150) {
              const spU = clamp(beatMs / 1150, 0, 1);
              draw.textCenter(bt.callout, SCREEN_W * 0.5, 118, 44, 0xffffea60, 2);
              if (spU > 0.78) draw.rect(0, 0, 0, 0, 0);
            }
            if (beatMs >= 920) {
              const fu = clamp((beatMs - 920) / 760, 0, 1);
              const fxX = bt.att === 0 ? 580 : 380;
              const fSz = Math.round(270 * (0.4 + 0.85 * fu));
              const fAlpha = Math.round(255 * (1 - clamp((fu - 0.55) / 0.45, 0, 1)));
              bank.drawPicInBox(`${COCK_ART}/${ROOSTERS[bt.att === 0 ? sc.a : sc.b].fx}.png`, fxX - fSz * 0.5, 310 - fSz * 0.5, fSz, fSz, 'contain', argb(fAlpha, 255, 255, 255));
              bank.drawPicInBox(`${COCK_ART}/fx-impact.png`, fxX - 96, 310 - 96, 192, 192, 'contain', argb(fAlpha, 255, 255, 255));
            }
          } else if (bt.kind === 'dodge' && beatMs >= 240) {
            const du = clamp((beatMs - 240) / 560, 0, 1);
            const dX = bt.att === 0 ? 640 : 320;
            bank.drawPicInBox(`${COCK_ART}/fx-dust.png`, dX - 72, 340 - 44, 144, 110, 'contain', argb(Math.round(255 * (1 - du)), 255, 255, 255));
            draw.textCenter('閃！', dX, 200 - du * 28, 30, 0xff62d4ff, 1);
          } else if ((bt.kind === 'kick' || bt.kind === 'peck') && beatMs >= (bt.kind === 'kick' ? 320 : 240)) {
            const hu = clamp((beatMs - (bt.kind === 'kick' ? 320 : 240)) / 460, 0, 1);
            const hX = bt.att === 0 ? 570 : 390;
            const sz = bt.kind === 'kick' ? 168 : 118;
            bank.drawPicInBox(`${COCK_ART}/${bt.kind === 'kick' ? 'fx-impact' : 'fx-spark'}.png`, hX - sz * 0.5, 290 - sz * 0.5, sz, sz, 'contain', argb(Math.round(255 * (1 - hu)), 255, 255, 255));
            draw.textCenter(bt.callout, hX, 188 - hu * 30, 26, 0xffffea72, 1);
          } else if (bt.kind === 'ko') {
            const ku = clamp(beatMs / 1400, 0, 1);
            const winX = sc.winner === 0 ? lx : rx;
            const loseX = sc.winner === 0 ? rx : lx;
            const dizzyTex = bank.pic(`${COCK_ART}/fx-dizzy.png`, false);
            if (dizzyTex) drawRotatedQuad4(dizzyTex.id, loseX, 268, 128, 128, ku * Math.PI * 2, argb(Math.round(255 * (1 - clamp((ku - 0.8) / 0.2, 0, 1))), 255, 255, 255));
            const cSz = Math.round(220 * (0.4 + 0.85 * ku));
            bank.drawPicInBox(`${COCK_ART}/confetti.png`, winX - cSz * 0.5, 250 - cSz * 0.5, cSz, cSz, 'contain', argb(Math.round(255 * (1 - ku)), 255, 255, 255));
          }

          // Flying feather particles
          for (let i = feathers.length - 1; i >= 0; i--) {
            const f = feathers[i];
            const fu = (nowMs - f.born) / f.dur;
            if (fu >= 1) { feathers.splice(i, 1); continue; }
            const fx2 = f.x + f.vx * fu;
            const fy2 = f.y + f.vy * fu + 120 * fu * fu;
            const fa = Math.round(255 * (1 - fu));
            draw.fillEllipse(fx2, fy2, 7, 3.5, (f.col & 0x00ffffff) | (fa << 24), 8);
          }

          // Bottom-right 快轉 ▶▶ button
          drawCnBtn(skipBtnX, skipBtnY, skipBtnW, skipBtnH, fast ? '快轉中 ▶▶' : '快轉 ▶▶', fast ? 'gold' : 'ghost', { px: 14 });
          return;
        }

        // ---- TRUE FULLSCREEN PODIUM CEREMONY (1:1 cn-cock.ts:249-286!) ----
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1c0c08);
        bank.drawPicInBox(`${COCK_ART}/podium.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover');

        // Exact podium.png aspect (1471/957) step coordinates mapped onto 960x544!
        const rAsp = 1471 / 957;
        const pw = Math.min(SCREEN_W, 430 * rAsp);
        const ph = pw / rAsp;
        const PX = (f: number) => (SCREEN_W - pw) * 0.5 + f * pw;
        const PY = (f: number) => 438 - ph + f * ph;
        const SLOTS = [
          { k: 1, x: 0.145, y: 0.465, f: 0.6, pose: 'second', medal: '亞軍' },
          { k: 0, x: 0.405, y: 0.42, f: 0.585, pose: champPose, medal: '冠軍' },
          { k: 2, x: 0.65, y: 0.525, f: 0.64, pose: 'third', medal: '季軍' },
          { k: 3, x: 0.875, y: 0.57, f: 0.665, pose: lastPose, medal: '殿軍' },
        ];
        for (const s of SLOTS) {
          const idx = rank[s.k] ?? s.k;
          const delay = 140 + (3 - s.k) * 200;
          const su = clamp((podiumMs - delay) / 420, 0, 1);
          if (su <= 0) continue;
          const dropY = (1 - (su < 0.75 ? su / 0.75 : 1 + Math.sin(((su - 0.75) / 0.25) * Math.PI) * 0.08)) * -200;
          const sx = PX(s.x);
          const sy = PY(s.y) + dropY;
          const sz = s.k === 0 ? 186 : 152;
          const swag = s.k === 0 && su >= 1 ? Math.sin(podiumMs * 0.006) * 0.05 : 0;
          const cTex = bank.pic(`${COCK_ART}/r${idx + 1}-${s.pose}.png`, false);
          if (cTex) drawRotatedQuad4(cTex.id, sx, sy - sz * 0.46, sz, sz, swag);
          if (s.k < 3) bank.drawPicInBox(`${COCK_ART}/rosette-${s.k + 1}.png`, sx + sz * 0.18, sy - sz * 0.34, 44, 44, 'contain');
          const tagY = PY(s.f);
          drawCnFrame(sx - 66, tagY, 132, 42, { r: 8, diamonds: false });
          draw.textCenter(`${s.medal}・${ROOSTERS[idx].no}`, sx, tagY + 4, 13, 0xffffea72, 1);
          draw.textCenter(ROOSTERS[idx].name, sx, tagY + 22, 12, 0xfffff2d0, 0);
        }

        // Bottom verdict banner (win-pouch + 24 coins OR lose-purse + rain-cloud + lose-chick!)
        if (podiumMs >= 1150) {
          const vu = clamp((podiumMs - 1150) / 360, 0, 1);
          const vw = Math.round(580 * (0.5 + 0.5 * vu));
          const vh = 96;
          const vx = Math.round((SCREEN_W - vw) * 0.5);
          const vy = SCREEN_H - vh - 12;
          if (hit) drawCnFrame(vx, vy, vw, vh, { r: 14 });
          else {
            draw.roundRectGradV(vx, vy, vw, vh, 14, 0xff444e60, 0xff202632);
            draw.strokeRoundRect(vx, vy, vw, vh, 14, 2.5, 0xff9aa8be);
          }
          const iconCx = vx + 62;
          const iconCy = vy + vh * 0.5 + (hit ? Math.sin(podiumMs * 0.009) * 5 : 0);
          const iconAng = hit ? 0 : Math.sin(podiumMs * 0.022) * 0.12;
          const vTex = bank.pic(`${COCK_ART}/${hit ? 'win-pouch' : 'lose-purse'}.png`, false);
          if (vTex) drawRotatedQuad4(vTex.id, iconCx, iconCy, 96, 96, iconAng);

          const unit = (v: number) => (stakeKind === 'points' ? `${v} 點券` : `${Math.round(v).toLocaleString('en-US')} 文`);
          const pickTxt = picksArr.map(i => ROOSTERS[i]?.no ?? '').join(betType === 'quin' ? '、' : '→');
          draw.text(hit ? `押中了！得 ${unit(prize)}` : '沒押中，血本無歸', vx + 122, vy + 14, 24, hit ? 0xfffff280 : 0xffd8e4f6, 1);
          draw.textFit(
            `${COCK_NAMES[betType] ?? ''}　${pickTxt}　${hit ? `${oddsVal.toFixed(1)} 倍` : `輸掉 ${unit(stakeKind === 'points' ? 10 : cashLost)}`}`,
            vx + 122,
            vy + 52,
            vw - 138,
            15,
            hit ? 0xffffe6a8 : 0xffb8c6dc,
            1,
            'left',
          );

          if (hit) {
            for (const c of podiumCoins) {
              if (podiumMs < c.delay) continue;
              const cu = (podiumMs - c.delay) / c.dur;
              if (cu > 1) continue;
              const cTex = bank.pic(`${COCK_ART}/${c.ingot ? 'win-ingot' : 'token-coins'}.png`, false);
              if (cTex) drawRotatedQuad4(cTex.id, c.x, -40 + (SCREEN_H + 90) * cu, c.sz, c.sz, cu * c.rotSpd);
            }
          } else if (podiumMs >= 1450) {
            const rEl = podiumMs - 1450;
            bank.drawPicInBox(`${COCK_ART}/rain-cloud.png`, iconCx - 58, vy - 50, 116, 68, 'contain');
            const chickY = SCREEN_H - 120 + (1 - clamp(rEl / 320, 0, 1)) * 120;
            const chTex = bank.pic(`${COCK_ART}/lose-chick.png`, false);
            if (chTex) drawRotatedQuad4(chTex.id, SCREEN_W - 86, chickY, 108, 108, Math.sin(rEl * 0.008) * 0.1);
          }
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // D2. 110 長安 驛站快馬飛馳地圖 (`cn-post-ride`, upstream cn-post.ts)
  // -------------------------------------------------------------------------
  if (k === 'cn-post-ride') {
    const AT: Record<string, [number, number]> = { 'post-w': [295, 497], 'post-c': [1155, 694], 'post-e': [1705, 295] };
    const NAME: Record<string, string> = { 'post-w': '臨皋驛', 'post-c': '都亭驛', 'post-e': '長樂驛' };
    const WAY: [number, number][] = [[295, 497], [330, 565], [470, 610], [615, 665], [800, 610], [1062, 540], [1155, 694]];
    const WAY2: [number, number][] = [[1155, 694], [1062, 540], [1190, 497], [1380, 445], [1570, 385], [1640, 330], [1705, 295]];
    const ORDER = ['post-w', 'post-c', 'post-e'];
    const fromK = String(d.from ?? 'post-w');
    const toK = String(d.to ?? 'post-e');
    const fare = Number(d.fare ?? 0);
    const getPath = (a: string, b: string): [number, number][] => {
      const i = ORDER.indexOf(a);
      const j = ORDER.indexOf(b);
      if (i === 0 && j === 1) return WAY;
      if (i === 1 && j === 0) return [...WAY].reverse();
      if (i === 1 && j === 2) return WAY2;
      if (i === 2 && j === 1) return [...WAY2].reverse();
      const w2 = [...WAY.slice(0, -1), ...WAY2.slice(2)];
      return i === 0 ? w2 : w2.reverse();
    };
    const pts = getPath(fromK, toK);
    bank.pic('maps/remake/changan/post/map.png', false);
    bank.pic('maps/remake/changan/post/pin.png', false);
    bank.pic('maps/remake/changan/post/rider-1.png', false);
    bank.pic('maps/remake/changan/post/rider-2.png', false);
    bank.pic('maps/remake/changan/post/fx-dust.png', false);
    cnSound('whoosh');

    const t0 = host.now();
    const rideMs = 1750;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= rideMs + 1250 || (nowMs - t0 >= 360 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(156, 20, 14, 8));
        const w = 660;
        const h = 368;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        const mx = x + 14;
        const my = y + 48;
        const mw = w - 28;
        const mh = h - 98;
        draw.roundRect(x, y, w, h, 20, 0xff2b1a0e);
        draw.strokeRoundRect(x, y, w, h, 20, 3, 0xffffd258);
        draw.ribbon(x + w * 0.5, y + 6, 250, 36, `驛站快馬 · ${NAME[fromK] ?? ''} → ${NAME[toK] ?? ''}`, pl ? { charId: pl.character } : undefined);

        draw.pushClip(mx, my, mw, mh);
        bank.drawPicInBox('maps/remake/changan/post/map.png', mx, my, mw, mh, 'cover');
        const mapPt = (p: [number, number]): [number, number] => [mx + (p[0] / 2000) * mw, my + (p[1] / 959) * mh];
        for (let i = 0; i < pts.length - 1; i++) {
          const [x1, y1] = mapPt(pts[i]);
          const [x2, y2] = mapPt(pts[i + 1]);
          draw.line(x1, y1, x2, y2, 4, 0xffffd36a);
        }
        for (const k2 of ORDER) {
          const [px, py] = mapPt(AT[k2]);
          bank.drawPicInBox('maps/remake/changan/post/pin.png', px - 14, py - 30, 28, 32, 'contain');
        }
        const u = clamp((nowMs - t0) / rideMs, 0, 1);
        const ease = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        const idxF = ease * (pts.length - 1);
        const segI = Math.min(pts.length - 2, Math.floor(idxF));
        const segU = idxF - segI;
        const [sx1, sy1] = mapPt(pts[segI]);
        const [sx2, sy2] = mapPt(pts[segI + 1]);
        const rx2 = sx1 + (sx2 - sx1) * segU;
        const ry2 = sy1 + (sy2 - sy1) * segU + Math.sin(nowMs * 0.03) * (u < 1 ? 4 : 0);
        if (u < 0.96) {
          bank.drawPicInBox('maps/remake/changan/post/fx-dust.png', rx2 - 36, ry2 - 14, 34, 24, 'contain', argb(190, 255, 255, 255));
        }
        const rFrame = Math.floor(nowMs / 100) % 2 === 0 ? 'rider-1' : 'rider-2';
        bank.drawPicInBox(`maps/remake/changan/post/${rFrame}.png`, rx2 - 28, ry2 - 44, 56, 52, 'contain');
        draw.popClip();
        draw.strokeRoundRect(mx, my, mw, mh, 10, 2, 0xffd49a42);

        const doneMsg = u >= 1
          ? `抵達 ${NAME[toK] ?? ''}！付費 ${Math.round(fare).toLocaleString('en-US')} 文，本回合在此結束`
          : `快馬飛馳前往 ${NAME[toK] ?? ''}…`;
        draw.textCenter(T(doneMsg), x + w * 0.5, y + h - 38, 14, 0xffffea88, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // D3. 110 長安 / 111 清明 科舉發榜 (2-Phase Fullscreen 1:1 Android 1.4.2 cn-exam.ts!)
  //     Phase 1: Scroll review fading wrong choices + clip-path cinnabar-oval + commentary note
  //     Phase 2: Fullscreen d.scene + 248px popping badge-9741..9746 + 18 falling spinning coins!
  // -------------------------------------------------------------------------
  if (k === 'cn-exam-result') {
    const right = !!d.right;
    const tierNum = clamp(Number(d.tier ?? d.rank ?? 1), 1, 5);
    const runNum = Number(d.run ?? (right ? tierNum : 0));
    const titleStr = String(d.title ?? EXAM_RANKS[tierNum - 1] ?? '');
    const prize = Number(d.prize ?? 0);
    const human = d.human !== false;
    const setStr = typeof d.set === 'string' ? d.set : undefined;
    const isQmExam = setStr === 'qingming';
    const hasQ = typeof d.tier === 'number' && typeof d.q === 'number';
    const question = hasQ ? loadExamQuestion(d.tier as number, d.q as number, setStr) : null;
    const order = Array.isArray(d.order) && (d.order as number[]).length === 4 ? (d.order as number[]) : [0, 1, 2, 3];
    const STEMS = ['甲', '乙', '丙', '丁'];
    const noteStr = typeof d.note === 'string' && d.note ? d.note : question?.note ?? '';

    const RANK_PICS = [
      'rank-0-commoner', 'rank-1-jinshi', 'rank-2-tanhua', 'rank-3-bangyan',
      'rank-4-zhuangyuan', 'rank-5-yanta', 'rank-6-fail', 'rank-7-feast',
    ];
    const rawScene = typeof d.scene === 'string' && /^[a-z0-9-]+$/.test(d.scene) ? d.scene : '';
    const picName = rawScene && host.pak_exists(`maps/remake/changan/exam/${rawScene}.png`)
      ? rawScene
      : right
        ? RANK_PICS[clamp(tierNum - 1, 0, 7)]
        : 'rank-6-fail';
    const badgeId = right ? 9741 + clamp(tierNum - 1, 0, 4) : 9746;

    const examHallPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/hall.png') ? 'maps/remake/qingming/exam/hall.png' : 'maps/remake/changan/exam/hall.png';
    const examWhoPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/examiner.png') ? 'maps/remake/qingming/exam/examiner.png' : 'maps/remake/changan/exam/examiner.png';
    const examScrollPic = isQmExam && host.pak_exists('maps/remake/qingming/exam/scroll-wide.png') ? 'maps/remake/qingming/exam/scroll-wide.png' : 'maps/remake/changan/exam/scroll-wide.png';
    bank.pic(examHallPic, false);
    bank.pic(examWhoPic, false);
    bank.pic(examScrollPic, false);
    bank.pic(`maps/remake/changan/exam/${picName}.png`, false);
    bank.pic(`maps/remake/changan/exam/badge-${badgeId}.png`, false);
    bank.pic('maps/remake/changan/exam/cinnabar-oval.png', false);
    bank.pic('maps/remake/changan/exam/badge-9747.png', false);
    bank.pic('maps/remake/changan/exam/badge-9748.png', false);

    let pushedExamResMusic = audio.pushMusicPath(isQmExam ? 'maps/remake/qingming/music/qm-exam.mp3' : 'maps/remake/changan/music/cn-exam.mp3');
    const popExamResMusic = () => { if (pushedExamResMusic) { pushedExamResMusic = false; audio.popTheme(); } };

    const coins = Array.from({ length: 18 }, (_, i) => ({
      x: 48 + ((i * 211 + 37) % (SCREEN_W - 96)),
      delay: i * 85,
      dur: 1750 + (i % 5) * 160,
      sz: 42 + (i % 4) * 10,
      rotSpd: (i % 2 === 0 ? 1 : -1) * (3.4 + (i % 3) * 1.1),
      gold: i % 3 === 0,
    }));

    const showPhase1 = human && question !== null;
    let phase: 1 | 2 = showPhase1 ? 1 : 2;
    let phaseT = host.now();
    let phase2Sfx = false;
    if (phase === 1) {
      audio.ui(right ? 'yes' : 'no');
    } else {
      phase2Sfx = true;
      audio.ui(right ? 'yes' : 'no');
      cnSound(right ? 'cheer' : 'boo');
      if (right) cnSound('coins');
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      popExamResMusic();
      resolve();
    };
    const enterPhase2 = (nowMs: number) => {
      phase = 2;
      phaseT = nowMs;
      if (!phase2Sfx) {
        phase2Sfx = true;
        audio.ui(right ? 'yes' : 'no');
        cnSound(right ? 'cheer' : 'boo');
        if (right) cnSound('coins');
      }
    };

    const sx = 248, sy = 36, sw = 702, sh = 468;
    const paperX = sx + 98, paperY = sy + 86, paperW = sw - 196;
    const optX = paperX + 8, optW = paperW - 16, optY0 = paperY + 106, optH = 44, optGap = 6;

    return {
      blocksBoard: true,
      onDispose: popExamResMusic,
      update(_dt, nowMs) {
        const el = nowMs - phaseT;
        if (phase === 1) {
          if (el >= 5600 || (el >= 450 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            enterPhase2(nowMs);
          }
          return;
        }
        if (el >= 3200 || (el >= 360 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - phaseT;
        if (phase === 1 && question) {
          // Phase 1: Fullscreen Scroll Answer Review + Clip-Path Cinnabar Oval + Note!
          draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1c0c08);
          bank.drawPicInBox(examHallPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
          draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(76, 20, 8, 6));
          bank.drawPicInBox(examWhoPic, 8, 96, 250, 440, 'contain');
          bank.drawPicInBox(examScrollPic, sx, sy, sw, sh, 'stretch');

          drawCnFrame(sx + sw * 0.5 - 118, sy + 14, 236, 40, { r: 10, diamonds: false });
          draw.textCenter(right ? '答對了！典故批註' : '答案揭曉・典故批註', sx + sw * 0.5, sy + 24, 17, 0xffffe3a0, 1);

          draw.textWrap(T(question.q), paperX + 8, paperY + 14, paperW - 16, 18, 0xff2b1408, 6, 0, false, 3);
          const fadeOut = clamp(1 - el / 420, 0, 1);
          const ovalProg = clamp((el - 360) / 560, 0, 1);
          const rightSlot = order.indexOf(0);
          for (let i = 0; i < 4; i++) {
            const bankIdx = order[i];
            const isAns = bankIdx === 0;
            const oy = optY0 + i * (optH + optGap);
            const alpha = isAns ? 255 : Math.round(255 * fadeOut * 0.45);
            if (alpha > 8) {
              draw.strokeEllipse(optX + 24, oy + optH * 0.5, 15, 15, 2, argb(alpha, 168, 22, 14), 16);
              draw.textCenter(STEMS[i], optX + 24, oy + 12, 15, argb(alpha, 168, 22, 14), 0);
              draw.textFit(T(question.options[bankIdx] ?? ''), optX + 50, oy + 11, optW - 60, 17, argb(alpha, 42, 18, 8), 0, 'left');
            }
            if (isAns && ovalProg > 0) {
              const txtW = Math.min(optW - 58, Math.max(88, texts.measure(T(question.options[0] ?? ''), 17, 0) + 34));
              draw.pushClip(optX + 38, oy - 6, Math.round(txtW * ovalProg), optH + 12);
              bank.drawPicInBox('maps/remake/changan/exam/cinnabar-oval.png', optX + 38, oy - 2, txtW, optH + 4, 'stretch');
              draw.popClip();
            }
          }
          // Unfolding commentary note beside/below right answer
          if (noteStr && el >= 450) {
            const nu = clamp((el - 450) / 420, 0, 1);
            const ny = rightSlot >= 2 ? optY0 + 2 : optY0 + 110;
            draw.roundRect(optX + 8, ny, optW - 16, 86, 10, argb(Math.round(228 * nu), 252, 240, 212));
            draw.strokeRoundRect(optX + 8, ny, optW - 16, 86, 10, 1.8, argb(Math.round(220 * nu), 168, 28, 18));
            draw.textWrap(T(noteStr), optX + 20, ny + 10, optW - 40, 14, argb(Math.round(255 * nu), 72, 26, 10), 5, 0, false, 3);
          }
          draw.textCenter('點一下查看發榜', sx + sw * 0.5, sy + sh - 34, 14, 0xffffe3a0, 1);
          return;
        }

        // Phase 2: Fullscreen 960x544 Rank Scene + Huge Centered Popping Badge + 18 Spinning Coins!
        const fadeIn = clamp(el / 420, 0, 1);
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff160a06);
        bank.drawPicInBox(`maps/remake/changan/exam/${picName}.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover', argb(Math.round(255 * fadeIn), 255, 255, 255));
        draw.gradRectV(0, SCREEN_H * 0.42, SCREEN_W, SCREEN_H * 0.58, argb(0, 18, 8, 4), argb(228, 18, 8, 4));

        // Top-left status frame
        drawCnFrame(20, 14, 280, 40, { r: 10, diamonds: false });
        draw.textFit(`${pl ? T(game.name(pl.id)) : ''}・${runNum > 0 ? `連中 ${runNum} 次` : '貢院應試'}`, 30, 25, 260, 14, 0xffffe3a0, 1, 'left');

        // Huge centered cubic-bezier popping Badge (badge-9741..9746)
        const bu = clamp(el / 460, 0, 1);
        const bPop = bu < 0.7 ? 0.25 + (bu / 0.7) * 0.88 : 1.13 - ((bu - 0.7) / 0.3) * 0.13;
        const bSz = Math.round(248 * bPop);
        if (right) draw.softGlowCircle(SCREEN_W * 0.5, 214, 156, 0xffe268, 150, true);
        bank.drawPicInBox(`maps/remake/changan/exam/badge-${badgeId}.png`, SCREEN_W * 0.5 - bSz * 0.5, 214 - bSz * 0.5, bSz, bSz, 'contain');

        // 18 falling rotating coins/ingots on win (badge-9747 / badge-9748)
        if (right) {
          for (const c of coins) {
            if (el < c.delay) continue;
            const cu = (el - c.delay) / c.dur;
            if (cu > 1) continue;
            const cTex = bank.pic(`maps/remake/changan/exam/${c.gold ? 'badge-9748' : 'badge-9747'}.png`, false);
            if (cTex) drawRotatedQuad4(cTex.id, c.x, -44 + (SCREEN_H + 96) * cu, c.sz, c.sz, cu * c.rotSpd);
          }
        }

        // Bottom Tang verdict plaque
        const wasStr = typeof d.was === 'string' && d.was && d.was !== '平民' ? d.was : '';
        const headLine = right
          ? tierNum === 1
            ? '答對了！'
            : tierNum === 5 && runNum > 5
              ? '蟬聯狀元！'
              : `升為 ${titleStr}！`
          : wasStr
            ? '落第！'
            : '答錯了…';
        const subLine = right
          ? `賞銀 +${Math.round(prize).toLocaleString('en-US')} 文`
          : wasStr
            ? `${wasStr}打回平民`
            : '下回再來';
        const vx = 180, vw = 600, vy = 374, vh = 120;
        if (right) drawCnFrame(vx, vy, vw, vh, { r: 16 });
        else {
          draw.roundRectGradV(vx, vy, vw, vh, 16, 0xff444e60, 0xff202632);
          draw.strokeRoundRect(vx, vy, vw, vh, 16, 2.5, 0xff9aa8be);
        }
        draw.textCenter(T(headLine), SCREEN_W * 0.5, vy + 14, 30, right ? 0xfffff280 : 0xffffc0b8, 1);
        draw.textCenter(T(subLine), SCREEN_W * 0.5, vy + 58, 20, right ? 0xffffe6a8 : 0xffc8d4e6, 1);
        if (noteStr && !showPhase1) {
          draw.textFit(T(noteStr), vx + 20, vy + 92, vw - 40, 12, 0xffe6d4b2, 0, 'center');
        }
        draw.textCenter('點一下繼續', SCREEN_W * 0.5, SCREEN_H - 26, 13, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // E. 106 歌舞伎町 住院轉盤 (`kb-hospital-wheel` — #2a1250 outer rim, unskippable until landed!)
  // -------------------------------------------------------------------------
  if (k === 'kb-hospital-wheel') {
    const days = clamp(Number(d.days ?? 0), 0, 3);
    const SECT_COLS = [0xff5ad07a, 0xffffd23f, 0xffff9f1c, 0xffff4a6a];
    const spinMs = 1450;
    const t0 = host.now();
    audio.sfx(Sfx.wheel, true);
    let landedSfx = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.stopSfx(Sfx.wheel);
      resolve();
    };
    return {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.wheel),
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (el >= spinMs && !landedSfx) {
          landedSfx = true;
          audio.stopSfx(Sfx.wheel);
          audio.sfx(days > 0 ? Sfx.ambulance : Sfx.points);
        }
        // Unskippable until landed (matches upstream kb-events.ts!)
        if (el >= spinMs + 1450 || (el >= spinMs + 120 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(136, 18, 8, 34));
        const el = nowMs - t0;
        const u = clamp(el / spinMs, 0, 1);
        const ease = 1 - Math.pow(1 - u, 3);
        const targetDeg = 360 * 4 - (days * 90 + 45);
        const rotRad = ((targetDeg * ease) * Math.PI) / 180;

        const w = 408;
        const h = 352;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.roundRect(x - 4, y - 4, w + 8, h + 8, 26, 0xffff4fa3);
        draw.roundRect(x, y, w, h, 22, 0xffffffff);
        draw.roundRectGradV(x + 4, y + 4, w - 8, h - 8, 18, 0xff5a20b5, 0xff220a50);
        draw.ribbon(x + w * 0.5, y + 6, 196, 36, '住院轉盤', pl ? { charId: pl.character } : undefined);

        const cx = x + w * 0.5;
        const cy = y + 172;
        const R = 98;
        draw.circle(cx, cy + 5, R + 12, argb(130, 0, 0, 0));
        draw.circle(cx, cy, R + 10, 0xff2a1250);
        draw.circle(cx, cy, R + 5, 0xffffffff);
        // 4 quarter sectors drawn smoothly via triangle fan
        for (let s = 0; s < 4; s++) {
          const base0 = rotRad + ((s * 90 - 90) * Math.PI) / 180;
          const segs = 12;
          for (let j = 0; j < segs; j++) {
            const a0 = base0 + (j / segs) * (Math.PI * 0.5);
            const a1 = base0 + ((j + 1) / segs) * (Math.PI * 0.5);
            draw.fillTri(cx, cy, cx + Math.cos(a0) * R, cy + Math.sin(a0) * R, cx + Math.cos(a1) * R, cy + Math.sin(a1) * R, SECT_COLS[s]);
          }
          // Radial pill label revolving smoothly with sector!
          const am = base0 + Math.PI * 0.25;
          const lx = cx + Math.cos(am) * 58;
          const ly = cy + Math.sin(am) * 58;
          draw.circle(lx, ly, 20, argb(82, 255, 255, 255));
          draw.textCenter(`${s} 天`, lx, ly - 10, 18, 0xff2a1250, 0);
        }
        // Crisp white dividers & hub
        for (let s = 0; s < 4; s++) {
          const a = rotRad + ((s * 90 - 90) * Math.PI) / 180;
          draw.line(cx, cy, cx + Math.cos(a) * R, cy + Math.sin(a) * R, 3, 0xffffffff);
        }
        draw.circle(cx, cy, 19, 0xff2a1250);
        draw.circle(cx, cy, 14, 0xffffffff);
        // Red top pointer triangle with dark rim (silky SDF!)
        draw.triIcon(cx, cy - R - 1, 26, 'down', 0xff2a1250);
        draw.triIcon(cx, cy - R - 2, 20, 'down', 0xffe82838);

        if (u >= 1) {
          draw.roundRect(x + 74, y + h - 58, w - 148, 38, 19, days > 0 ? 0xffc8243a : 0xff1e8442);
          draw.strokeRoundRect(x + 74, y + h - 58, w - 148, 38, 19, 2, 0xffffffff);
          draw.textCenter(days > 0 ? `住院 ${days} 天` : '0 天：沒事！', cx, y + h - 49, 20, 0xffffffff, 1);
        } else {
          draw.textCenter('命運轉盤轉動中…', cx, y + h - 46, 15, 0xffffea9a, 1);
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // F. 106 歌舞伎町 確變骰子 (`kb-kakuhen` — neon purple-gold kba-card, golden tumbling arc, -35° crimson slash!)
  // -------------------------------------------------------------------------
  if (k === 'kb-kakuhen') {
    const vals = Array.isArray(d.values) ? (d.values as number[]) : [4, 6];
    const drop = Number(d.drop ?? 0);
    const steps = vals.reduce((acc, v, idx) => acc + (idx === drop ? 0 : v), 0);
    const t0 = host.now();
    audio.sfx(Sfx.dice);
    let specialSfx = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (el >= 680 && !specialSfx) {
          specialSfx = true;
          audio.sfx(Sfx.special);
        }
        if (el >= 2600 || (el >= 300 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 18, 6, 36));
        const el = nowMs - t0;
        const w = 510;
        const h = 268;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        // Exact neon purple-gold kba-card (#6a3bf5 -> #2a0f80, gold rim, magenta glow!)
        draw.softGlowCircle(x + w * 0.5, y + h * 0.5, w * 0.55, 0xff4fa3, 95, false);
        draw.roundRect(x - 5, y - 5, w + 10, h + 10, 26, 0xffff4fa3);
        draw.roundRect(x - 2, y - 2, w + 4, h + 4, 24, 0xffffdf60);
        draw.roundRectGradV(x + 2, y + 2, w - 4, h - 4, 20, 0xff6a3bf5, 0xff2a0f80);
        draw.textCenter('確變骰子', x + w * 0.5, y + 18, 25, 0xffffe868, 2);

        const sz = 66;
        const gap = 18;
        const total = vals.length * sz + Math.max(0, vals.length - 1) * gap;
        const sx0 = x + Math.round((w - total) * 0.5);
        const baseY = y + 86;
        vals.forEach((v, idx) => {
          const isExtra = idx === vals.length - 1;
          const isDrop = idx === drop && el >= 680;
          let dx = sx0 + idx * (sz + gap);
          let dy = baseY;
          let drawSz = sz;
          let showVal = v;
          if (isExtra) {
            // Golden extra die tumbling along curved arc from (+220, -160) over 240..620ms!
            const tu = clamp((el - 220) / 380, 0, 1);
            if (tu <= 0) return;
            const te = 1 - Math.pow(1 - tu, 2.5);
            dx += (1 - te) * 220;
            dy += -(1 - te) * 160 - Math.sin(tu * Math.PI) * 32;
            if (tu < 0.85) showVal = ((Math.floor(el / 45) + idx) % 6) + 1;
          } else {
            // Staggered drop-and-spin entry for normal dice (i * 80ms)
            const du = clamp((el - idx * 80) / 260, 0, 1);
            if (du <= 0) return;
            const de = 1 - Math.pow(1 - du, 2.4);
            dy -= (1 - de) * 68;
            if (du < 0.78) showVal = ((Math.floor(el / 45) + idx * 2) % 6) + 1;
          }

          if (isDrop) {
            // Greyscale + shrink 0.8 + subtle tilt + animated diagonal crimson slash (-35°)!
            const du = clamp((el - 680) / 260, 0, 1);
            const sc = 1 - 0.2 * du;
            drawSz = Math.round(sz * sc);
            dx += (sz - drawSz) * 0.5 + du * 4;
            dy += (sz - drawSz) * 0.5 + du * 6;
            drawPipDie(showVal, dx, dy, drawSz, { dropped: true, alpha: 215 });
            // Animated diagonal crimson slash (-35°) sweeping cleanly across the dropped die
            const su = clamp((el - 700) / 240, 0, 1);
            const lx0 = dx - 8, ly0 = dy + drawSz - 4;
            const lx1 = dx + drawSz + 8, ly1 = dy + 4;
            draw.smoothLine(lx0, ly0, lx0 + (lx1 - lx0) * su, ly0 + (ly1 - ly0) * su, 6, 0xffff2638);
            draw.smoothLine(lx0, ly0, lx0 + (lx1 - lx0) * su, ly0 + (ly1 - ly0) * su, 2.4, 0xffffc0c8);
          } else if (isExtra) {
            // Golden gradient highlight rim on extra kakuhen die!
            draw.softGlowCircle(dx + drawSz * 0.5, dy + drawSz * 0.5, drawSz * 0.78, 0xffe850, 185, true);
            draw.roundRectGradV(dx - 4, dy - 4, drawSz + 8, drawSz + 8, 16, 0xfffff6a8, 0xffd88810);
            drawPipDie(showVal, dx, dy, drawSz, { glow: true });
          } else {
            drawPipDie(showVal, dx, dy, drawSz);
          }
        });

        draw.textCenter(
          el >= 680 ? `${vals[drop] ?? ''} 不算 · 總共走 ${steps} 步！` : '多擲一顆確變骰子…',
          x + w * 0.5,
          y + 180,
          21,
          0xfffff07a,
          1,
        );
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 30, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // F2. 106 歌舞伎町 柏青哥 / 拉霸店結算 (`kb-machine-result` — 1:1 kb-machine.ts:111-131!)
  // -------------------------------------------------------------------------
  if (k === 'kb-machine-result') {
    const isP = d.kind !== 'pachislot';
    const rawTxt = String(d.text ?? '');
    const skipped = Boolean(d.skipped);
    const items = Array.isArray(d.items) ? (d.items as { id: number; card?: boolean; n?: number }[]) : [];
    const padRes = isP ? 9019 : 9020;
    bank.warmSprite('map', padRes, false);

    // Split 「忍太郎　柏青哥　花 30 點券 → 大當たり 2 次 → ...」 into who + step lines
    const parts = rawTxt.split('　');
    const whoStr = parts.length > 1 ? parts[0] : (pl ? T(game.name(pl.id)) : '');
    const restStr = parts.length > 1 ? parts.slice(1).join('　') : rawTxt;
    let steps = restStr.split(/\s*→\s*/).map(s => s.trim()).filter(Boolean);
    if (steps.length === 0) {
      const aN = Number(d.a ?? 0);
      const bN = Number(d.b ?? 0);
      steps = [
        `遊玩 ${Number(d.played ?? 0)} ${isP ? '發' : '局'} · 結餘 ${Number(d.left ?? 0)} ${isP ? '顆' : '枚'}`,
        isP ? `初當 ${aN} 次 · 累計大當 ${bN} 連` : `BIG ${aN} · REG ${bN}`,
      ];
    }

    const itemDescOf = (id: number, isCard: boolean): string => {
      if (isCard) return cardDef(id)?.text ?? '';
      const kb = KB_TOOLS.find(t => t.id === id);
      if (kb) return kb.text;
      const td = toolDef(id);
      return td ? td.name : '';
    };

    // Exact upstream SFX: silent when skipped, points when profitable else couponFlip!
    if (!skipped) {
      audio.sfx(Number(d.left ?? 0) > Number(d.cost ?? 0) * (isP ? 25 : 5) ? Sfx.points : Sfx.couponFlip);
    }

    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        const holdMs = items.length > 0 ? 3400 : 2500;
        if (nowMs - t0 >= holdMs || (nowMs - t0 >= 280 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render() {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(142, 12, 8, 30));
        const shownItems = items.slice(0, 4);
        const w = 552;
        const h = Math.min(436, 178 + Math.min(4, steps.length) * 24 + (shownItems.length > 0 ? 18 + shownItems.length * 52 : 0));
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);

        // Distinct purple Pachinko / royal-blue Pachislot neon card!
        const cTop = isP ? 0xff5a1fb0 : 0xff1c4cb8;
        const cBot = isP ? 0xff22084c : 0xff0a1c52;
        const outerCol = isP ? 0xffff4fa3 : 0xff5ad0ff;
        draw.roundRect(x - 4, y - 4, w + 8, h + 8, 25, outerCol);
        draw.roundRect(x, y, w, h, 22, 0xffffffff);
        draw.roundRectGradV(x + 3.5, y + 3.5, w - 7, h - 7, 19, cTop, cBot);
        draw.ribbon(x + w * 0.5, y + 4, 210, 36, isP ? '柏青哥店' : '拉霸店', pl ? { charId: pl.character } : undefined);

        // Left real pad sprite (map#9019 / map#9020) + right step-by-step summary
        draw.roundRect(x + 20, y + 50, 96, 96, 16, argb(150, 14, 6, 36));
        draw.strokeRoundRect(x + 20, y + 50, 96, 96, 16, 1.8, 0xffffe14a);
        bank.drawSpriteInBox('map', padRes, 0, x + 26, y + 56, 84, 84);

        const tx = x + 130;
        const tw = w - 150;
        if (pl) {
          draw.circlePortrait(pl.character, tx + 16, y + 66, 16, rgb(CHARACTERS[pl.character]?.color ?? 0x4890e0, 255), 0xffffffff);
        }
        draw.textFit(T(whoStr), tx + (pl ? 40 : 0), y + 55, tw - 40, 18, 0xffffe878, 1, 'left');
        steps.slice(0, 4).forEach((st, idx) => {
          const isLast = idx === Math.min(4, steps.length) - 1 && !skipped;
          draw.textFit(T(`${idx > 0 ? '→ ' : ''}${st}`), tx, y + 88 + idx * 24, tw, isLast ? 15 : 14, isLast ? 0xff8cffb8 : 0xffffffff, isLast ? 1 : 0, 'left');
        });

        // Full Prize List (icon + name + ×n + description!)
        if (shownItems.length > 0) {
          const iy0 = y + Math.max(158, 96 + Math.min(4, steps.length) * 24);
          shownItems.forEach((it, idx) => {
            const iy = iy0 + idx * 52;
            const isCard = Boolean(it.card);
            const nm = (isCard ? cardName(it.id) : toolDef(it.id)?.name) ?? `#${it.id}`;
            const desc = itemDescOf(it.id, isCard);
            draw.roundRect(x + 20, iy, w - 40, 46, 12, argb(165, 10, 6, 28));
            draw.strokeRoundRect(x + 20, iy, w - 40, 46, 12, 1.2, argb(145, 255, 225, 100));
            if (isCard) drawCardArt(it.id, x + 28, iy + 5, 34, 36);
            else drawToolArt(it.id, x + 28, iy + 5, 36, 36);
            const cnt = (it.n ?? 1) > 1 ? ` ×${it.n}` : '';
            draw.textFit(T(`${nm}${cnt}`), x + 74, iy + 6, w - 106, 15, 0xffffe878, 1, 'left');
            if (desc) draw.textFit(T(desc), x + 74, iy + 25, w - 106, 11, 0xffe4daf8, 0, 'left');
          });
        }
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 24, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // G. 106 歌舞伎町 計程車 / 保鑣 / 暴走 / 店內事件 / 周邊 / 遊樂場 / 黑幫通知
  // -------------------------------------------------------------------------
  if (k === 'kb-taxi-ride' || (k === 'kb-tool' && Number(d.tool) === 18)) {
    const rider = game.players[ev.target ?? ev.p ?? 0];
    const banner = k === 'kb-taxi-ride'
      ? '計程車來了！強制擲 5 顆骰子'
      : ev.target !== undefined && ev.target !== ev.p
        ? `${T(game.name(ev.target))}被塞上計程車！`
        : '計程車出發！擲 5 顆骰子！';
    bank.warmSprite('map', 1901, false);
    audio.sfx(Sfx.car);
    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2200 || (nowMs - t0 >= 260 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(140, 14, 10, 32));
        const u = clamp((nowMs - t0) / 2200, 0, 1);
        const w = 540;
        const h = 270;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.msgBox(x, y, w, h, { ribbon: '歌舞伎町計程車', ribbonPx: 20, radius: 22 });

        // Road track
        draw.roundRect(x + 28, y + 66, w - 56, 106, 14, 0xff282b3a);
        for (let i = 0; i < 6; i++) {
          draw.rect(x + 48 + i * 76, y + 116, 38, 6, 0xffffd84a);
        }
        const tx = x + 46 + (w - 160) * Math.min(1, u * 1.25);
        if (!bank.drawSpriteInBox('map', 1901, 2, tx, y + 72, 112, 86)) {
          draw.roundRect(tx, y + 92, 92, 46, 10, 0xffffd234);
          draw.textCenter('TAXI', tx + 46, y + 106, 15, 0xff2a1400, 0, false);
        }
        if (rider) {
          draw.circlePortrait(rider.character, tx + 24, y + 86, 18, 0xffffe664, 0xffffffff);
        }
        if (u > 0.25 && u < 0.72) {
          draw.roundRect(tx + 82, y + 64, 68, 24, 12, 0xfffff264);
          draw.textCenter('叭叭！', tx + 116, y + 68, 12, 0xff4a1800, 0);
        }
        // 5 dice row
        for (let i = 0; i < 5; i++) {
          drawPipDie(((i + Math.floor(nowMs / 160)) % 6) + 1, x + 132 + i * 58, y + 184, 42);
        }
        draw.textCenter(banner, x + w * 0.5, y + h - 34, 15, 0xfffff07a, 1);
      },
    };
  }

  if (k === 'kb-bodyguard' || k === 'kb-rampage') {
    const isGuard = k === 'kb-bodyguard';
    bank.warmSprite('Data', isGuard ? 607 : 608, false);
    if (isGuard) bank.warmSprite('map', 1768, false);
    audio.sfx(isGuard ? Sfx.special : Sfx.scooter);
    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2300 || (nowMs - t0 >= 260 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 22, 8, 34));
        const u = clamp((nowMs - t0) / 550, 0, 1);
        const ease = 1 - Math.pow(1 - u, 3);
        const w = 520;
        const h = 296;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.msgBox(x, y, w, h, { ribbon: isGuard ? '保鑣卡發動' : '暴走卡發動', ribbonPx: 20, radius: 22 });

        if (isGuard) {
          const gang = game.players[ev.target ?? -1];
          // Owner on left, Gang retreating on right, Bodyguard card slamming in center!
          if (pl) {
            draw.circlePortrait(pl.character, x + 98, y + 148, 34, rgb(CHARACTERS[pl.character]?.color ?? 0x4688d8, 255), 0xffffffff);
            draw.textCenter(T(game.name(pl.id)), x + 98, y + 190, 15, 0xffffffff, 1);
          }
          const gx = x + w - 98 + ease * 24;
          if (!bank.drawSpriteInBox('map', 1768, 1, gx - 42, y + 104, 84, 84)) {
            if (gang) draw.circlePortrait(gang.character, gx, y + 148, 30, 0xffa83232, 0xffffffff);
          }
          if (gang) draw.textCenter(T(game.name(gang.id)), gx, y + 190, 15, 0xffffa0a0, 1);
          bank.drawSpriteInBox('Data', 607, 0, x + w * 0.5 - 52, y + 66 + (1 - ease) * 48, 104, 154);
          draw.textCenter('保鑣出面！保護費免了！', x + w * 0.5, y + h - 52, 20, 0xff98ffb8, 1);
        } else {
          // Flame starburst behind Rampage card + portrait
          const cx = x + w * 0.5;
          const cy = y + 144;
          draw.softGlowCircle(cx, cy, 130, 0xff6220, 165, true);
          bank.drawSpriteInBox('Data', 608, 0, cx - 108, y + 68, 102, 150);
          if (pl) {
            draw.circlePortrait(pl.character, cx + 66, cy, 42, 0xffff5420, 0xfffff078);
          }
          draw.textCenter('暴走！再來一回合！', cx, y + h - 52, 28, 0xfffff07a, 1);
        }
      },
    };
  }

  if (k === 'kb-incident' || k === 'kb-merch' || k === 'kb-park') {
    const picKey = typeof d.pic === 'string' && /^[a-z0-9-]+$/.test(d.pic) ? d.pic : '';
    const picPath = k === 'kb-incident'
      ? (picKey ? `maps/remake/events/${picKey}.png` : '')
      : k === 'kb-merch'
        ? (picKey ? `maps/remake/kabukicho/merch-${picKey}.png` : 'maps/remake/events/kb-k-merch.png')
        : 'maps/remake/events/kb-k-park.png';
    if (picPath) bank.pic(picPath, false);
    audio.sfx(k === 'kb-incident' ? Sfx.special : Sfx.points);
    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const vis = game.players[ev.p ?? -1];
    const own = game.players[ev.target ?? -1];
    const headTxt = k === 'kb-park'
      ? `${vis ? T(game.name(vis.id)) : ''} · 遊樂場`
      : `${String(d.name ?? '')}${String(d.shop ?? '') || '歌舞伎町'}`;
    const titleTxt = k === 'kb-incident'
      ? String(d.title ?? '店內事件')
      : k === 'kb-merch'
        ? String(d.item ?? '購買周邊商品')
        : `去遊樂場玩 ${Number(d.days ?? 1)} 天！`;
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 3200 || (nowMs - t0 >= 320 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render() {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(144, 18, 8, 32));
        const w = 520;
        const h = k === 'kb-incident' ? 378 : 326;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.msgBox(x, y, w, h, {
          ribbon: headTxt,
          ribbonPx: 15,
          radius: 22,
          frameColor: 0xffff4fa3,
          topColor: 0xff6a24c9,
          midColor: 0xff3a1286,
          botColor: 0xff1a0740,
        });
        draw.textCenter(T(titleTxt), x + w * 0.5, y + 44, 20, 0xffffef88, 1);

        // Illustration box
        const px = x + 56;
        const py = y + 76;
        const pw = w - 112;
        const ph = 136;
        draw.roundRect(px, py, pw, ph, 12, 0xff161028);
        draw.strokeRoundRect(px, py, pw, ph, 12, 2, 0xffff70d0);
        if (!picPath || !bank.drawPicInBox(picPath, px + 4, py + 4, pw - 8, ph - 8, 'contain')) {
          draw.textCenter(k === 'kb-incident' ? '歌舞伎町店內事件' : '未成年禁止入場', x + w * 0.5, py + ph * 0.5 - 10, 15, 0xffe8c8ff, 1);
        }

        if (k === 'kb-incident') {
          const rows: [string, typeof vis, string][] = [
            ['訪客', vis, String(d.visitor ?? '')],
            ['店主', own, String(d.owner ?? '')],
          ];
          rows.forEach(([lbl, rp, txt], idx) => {
            const ry = py + ph + 14 + idx * 54;
            draw.roundRect(x + 28, ry, w - 56, 46, 12, argb(195, 22, 10, 52));
            if (rp) draw.circlePortrait(rp.character, x + 54, ry + 23, 16, rgb(CHARACTERS[rp.character]?.color ?? 0x4688d8, 255), 0xffffffff);
            draw.text(`${lbl} ${rp ? T(game.name(rp.id)) : ''}`, x + 78, ry + 5, 12, 0xffffea9a, 0);
            draw.textFit(T(txt), x + 78, ry + 23, w - 118, 15, 0xffffffff, 0, 'left');
          });
        } else {
          const amt = Number(d.amount ?? 0);
          draw.textCenter(
            k === 'kb-merch' ? `未成年轉買周邊 -${money(amt)}` : `未成年轉去遊樂場 -${money(amt)}`,
            x + w * 0.5,
            py + ph + 26,
            20,
            0xffffc878,
            1,
          );
        }
        draw.textCenter('點擊繼續', x + w * 0.5, y + h - 28, 12, 0xffffc8e8, 0);
      },
    };
  }

  // -------------------------------------------------------------------------
  // H. 110 / 111 / 112 小事件 3D 翻轉卡 (`cn-move`)
  // -------------------------------------------------------------------------
  if (k === 'cn-move') {
    const id = typeof d.id === 'string' && /^[a-z0-9-]+$/.test(d.id) ? d.id : '';
    const setKind = String(d.set ?? '');
    const isQm = setKind === 'qingming';
    const isSea = setKind === 'sea';
    const artPath = id
      ? isSea
        ? `maps/remake/events/${id}.png`
        : isQm
          ? `maps/remake/qingming/moves/${id}.png`
          : `maps/remake/changan/moves/${id}.png`
      : '';
    if (artPath) bank.pic(artPath, false);
    audio.ui('yes');
    const t0 = host.now();
    const holdMs = isSea ? 3800 : 2800;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const head = String(d.head ?? (isSea ? String(d.tag ?? '航海事件') : '小事件'));
    const text = String(d.text ?? '');
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= holdMs || (nowMs - t0 >= 320 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(132, 10, 14, 30));
        const u = clamp((nowMs - t0) / 480, 0, 1);
        const deg = u < 0.72 ? 90 - (u / 0.72) * 98 : -8 + ((u - 0.72) / 0.28) * 8;
        const sxScale = Math.max(0.08, Math.abs(Math.cos((deg * Math.PI) / 180)));
        const baseW = isSea ? 520 : 420;
        const w = Math.round(baseW * sxScale);
        const h = isSea ? 336 : 360;
        const cx = Math.round(STAGE_W * 0.5);
        const x = Math.round(cx - w * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);

        const bgTop = isSea ? 0xff164478 : isQm ? 0xff5a221c : 0xff6e3c14;
        const bgBot = isSea ? 0xff0c2448 : isQm ? 0xff2c100e : 0xff341a08;
        const rim = isSea ? 0xff6ad8ff : isQm ? 0xffff8872 : 0xffffd864;
        draw.roundRectGradV(x, y, w, h, 20, bgTop, bgBot);
        draw.strokeRoundRect(x, y, w, h, 20, 3, rim);

        if (sxScale > 0.55) {
          draw.ribbon(cx, y + 6, Math.min(w - 40, 210), 34, isSea ? String(d.tag ?? '航海事件') : '小事件');
          const px = x + 26;
          const py = y + 48;
          const pw = w - 52;
          const ph = 154;
          draw.roundRect(px, py, pw, ph, 12, 0xff12101c);
          if (artPath) bank.drawPicInBox(artPath, px + 3, py + 3, pw - 6, ph - 6, 'cover');
          draw.strokeRoundRect(px, py, pw, ph, 12, 2, rim);

          const hy = py + ph + 14;
          if (pl) {
            draw.circlePortrait(pl.character, x + 52, hy + 18, 18, rgb(CHARACTERS[pl.character]?.color ?? 0x4688d8, 255), 0xffffffff);
          }
          draw.textFit(T(head), x + (pl ? 80 : 28), hy + 6, w - (pl ? 108 : 56), 20, 0xfffff09a, 1, 'left');
          draw.textWrap(T(text), x + 28, hy + 44, w - 56, 15, 0xffffffff, 6, 1, false, 4);
          draw.textCenter('點一下繼續', cx, y + h - 26, 12, 0xffffe3a0, 1);
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // I. 112 盛世起航 海上遊船奇遇 (`ss-roam`)
  // -------------------------------------------------------------------------
  if (k === 'ss-roam') {
    const kind = String(d.kind ?? '');
    const tone = String(d.tone ?? 'good');
    const name = String(d.name ?? '海上商船');
    const lines = String(d.text ?? '').split('\n').filter(Boolean);
    const sayLine = lines[0] ?? '';
    const chips = lines.slice(1);
    const shipPath = kind ? `maps/remake/maker/sea-roam/${kind}-7.png` : '';
    if (shipPath) bank.pic(shipPath, false);
    audio.ui(tone === 'bad' ? 'no' : 'yes');
    const t0 = host.now();
    const holdMs = d.human ? 3600 : 2100;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const rim = tone === 'bad' ? 0xffff5c6c : tone === 'odd' ? 0xffb878ff : 0xffffd85a;
    const bgTop = tone === 'bad' ? 0xff5a1824 : tone === 'odd' ? 0xff361c62 : 0xff144878;
    const bgBot = tone === 'bad' ? 0xff280a10 : tone === 'odd' ? 0xff180c34 : 0xff0a2040;
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= holdMs || (nowMs - t0 >= 300 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(136, 6, 16, 36));
        const w = 540;
        const h = 326;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.roundRectGradV(x, y, w, h, 22, bgTop, bgBot);
        draw.strokeRoundRect(x, y, w, h, 22, 3, rim);
        draw.ribbon(x + w * 0.5, y + 6, 250, 38, T(name));

        // Animated rocking sea strip + roaming ship
        const seaX = x + 28;
        const seaY = y + 52;
        const seaW = w - 56;
        const seaH = 112;
        draw.roundRectGradV(seaX, seaY, seaW, seaH, 14, 0xff1e6cb0, 0xff0c3866);
        const bob = Math.sin(nowMs * 0.006) * 5;
        if (!shipPath || !bank.drawPicInBox(shipPath, seaX + seaW * 0.5 - 64, seaY + 8 + bob, 128, 92, 'contain')) {
          draw.textCenter('⛵', seaX + seaW * 0.5, seaY + 38 + bob, 28, 0xffffffff, 1);
        }
        draw.roundRect(seaX + 8, seaY + seaH - 18, seaW - 16, 10, 5, argb(110, 130, 215, 255));

        draw.textWrap(T(sayLine), x + 30, seaY + seaH + 16, w - 60, 15, 0xffffffff, 6, 1, true, 3);
        if (chips.length > 0) {
          const cw = Math.min(220, Math.floor((w - 64) / chips.length) - 8);
          const cx0 = x + Math.round((w - (chips.length * cw + (chips.length - 1) * 8)) * 0.5);
          chips.slice(0, 3).forEach((ch, idx) => {
            const bx = cx0 + idx * (cw + 8);
            const by = y + h - 72;
            draw.roundRect(bx, by, cw, 30, 15, argb(200, 14, 24, 52));
            draw.strokeRoundRect(bx, by, cw, 30, 15, 1.5, rim);
            draw.textFit(T(ch), bx + 8, by + 6, cw - 16, 12, 0xfffff09a, 0, 'center');
          });
        }
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 26, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // I2. 重慶 扶梯 / 直梯三層過場動畫 (`cq-link`, matching upstream cq-link.ts)
  // -------------------------------------------------------------------------
  if (k === 'cq-link') {
    const fromLv = Math.min(3, Math.max(1, Number(d.from ?? 1)));
    const toLv = Math.min(3, Math.max(1, Number(d.to ?? 2)));
    const how = String(d.how ?? '扶梯');
    const isLift = how === '直梯';
    const floorNames = ['', '一層', '二層', '三層'];
    audio.ui('click');
    const t0 = host.now();
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2300 || (nowMs - t0 >= 320 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const elapsed = nowMs - t0;
        const moveT = Math.max(0, Math.min(1, (elapsed - 260) / 1150));
        const ease = 1 - Math.pow(1 - moveT, 3);

        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(148, 6, 14, 28));
        const w = 500;
        const h = 274;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        // Navy hillside cutaway card with cream + steel-blue/amber double border (cq-link.css!)
        draw.roundRect(x - 8, y - 8, w + 16, h + 16, 26, isLift ? 0xff4a90d8 : 0xffe09630);
        draw.roundRect(x - 4, y - 4, w + 8, h + 8, 24, 0xfff4e3b0);
        draw.roundRectGradV(x, y, w, h, 20, 0xff18365c, 0xff0a1b34);
        draw.textCenter(isLift ? '山城重慶 · 直梯換層' : '山城重慶 · 扶梯換層', x + w * 0.5, y + 14, 20, 0xfff8ecd0, 1);

        // Left 3-floor terraced hillside cutaway (三層 red / 二層 amber / 一層 cyan!)
        const hillX = x + 22;
        const hillY = y + 48;
        const hillW = 266;
        const hillH = 186;
        draw.innerBox(hillX, hillY, hillW, hillH, { r: 14, bg: argb(185, 8, 18, 40), border: argb(120, 244, 227, 176) });

        const floorYs = [0, hillY + 148, hillY + 94, hillY + 40];
        const floorCols = [0, 0xff36c8e8, 0xffffb840, 0xffff5858]; // cyan / amber / red terraced borders
        const arrived = moveT >= 0.85;

        // Slanted escalator shaft (skewX parallelogram!) OR straight vertical elevator shaft!
        const shaftBotX = isLift ? hillX + 204 : hillX + 166;
        const shaftTopX = isLift ? hillX + 204 : hillX + 228;
        const shaftHalfW = 20;
        const topY = hillY + 14;
        const botY = hillY + hillH - 14;
        draw.fillPoly4(
          shaftTopX - shaftHalfW, topY,
          shaftTopX + shaftHalfW, topY,
          shaftBotX + shaftHalfW, botY,
          shaftBotX - shaftHalfW, botY,
          argb(145, 32, 86, 152),
        );
        const railCol = isLift ? 0xff7ce8ff : 0xffffd868;
        draw.smoothLine(shaftTopX - shaftHalfW, topY, shaftBotX - shaftHalfW, botY, 2.2, railCol);
        draw.smoothLine(shaftTopX + shaftHalfW, topY, shaftBotX + shaftHalfW, botY, 2.2, railCol);
        // Animated escalator steps moving along the slanted shaft!
        if (!isLift) {
          const dir = toLv > fromLv ? -1 : 1;
          const phase = ((elapsed * 0.002 * dir) % 1 + 1) % 1;
          for (let s = 0; s < 8; s++) {
            const frac = ((s / 8) + phase) % 1;
            const sy = topY + frac * (botY - topY);
            const sx = shaftTopX + frac * (shaftBotX - shaftTopX);
            draw.smoothLine(sx - shaftHalfW + 4, sy, sx + shaftHalfW - 4, sy, 2, argb(160, 255, 232, 150));
          }
        }

        // 3 Terraced floor ledges (staggered hillside widths!)
        for (let lv = 3; lv >= 1; lv--) {
          const fy = floorYs[lv];
          const isFrom = lv === fromLv;
          const isTo = lv === toLv;
          const ledgeW = 104 + (3 - lv) * 16;
          const glowTo = isTo && arrived;
          if (glowTo) draw.softGlowCircle(hillX + 14 + ledgeW * 0.5, fy, 68, 0x7cffb8, 125, true);
          draw.roundRect(hillX + 12, fy - 18, ledgeW, 36, 10, glowTo ? 0xff227a4e : isFrom ? 0xff2c589c : argb(185, 18, 36, 72));
          draw.strokeRoundRect(hillX + 12, fy - 18, ledgeW, 36, 10, glowTo ? 2.8 : 2, glowTo ? 0xff98ffc8 : floorCols[lv]);
          draw.textCenter(floorNames[lv], hillX + 12 + ledgeW * 0.5, fy - 9, 15, glowTo ? 0xfffff8c0 : 0xffffffff, 1);
        }

        // Rider gliding smoothly along vertical or slanted shaft!
        const riderY = floorYs[fromLv] + (floorYs[toLv] - floorYs[fromLv]) * ease;
        const shaftFrac = clamp((riderY - topY) / Math.max(1, botY - topY), 0, 1);
        const riderX = shaftTopX + shaftFrac * (shaftBotX - shaftTopX);
        draw.softGlowCircle(riderX, riderY, 26, isLift ? 0x7ce8ff : 0xffe27a, 145, true);
        if (pl) {
          draw.circlePortrait(pl.character, riderX, riderY, 19, rgb(CHARACTERS[pl.character]?.color ?? 0x4688d8, 255), 0xffffffff);
        } else {
          draw.circle(riderX, riderY, 16, 0xffffd85a);
        }

        // Right info card
        const rx = hillX + hillW + 14;
        const rw = x + w - rx - 22;
        draw.innerBox(rx, hillY, rw, hillH, { r: 14, bg: argb(145, 10, 26, 58), border: argb(115, 244, 227, 176) });
        const icx = rx + rw * 0.5;
        const icy = hillY + 52;
        draw.circle(icx, icy, 32, isLift ? 0xff2874c8 : 0xffc87e18);
        draw.strokeRoundRect(icx - 32, icy - 32, 64, 64, 32, 2.5, 0xffffe680);
        draw.textCenter(how, icx, icy - 10, 16, 0xffffffff, 1);
        draw.textCenter(`搭${how}`, icx, hillY + 98, 20, 0xffffe678, 1);
        const arrow = toLv > fromLv ? '▲' : '▼';
        draw.textCenter(`${floorNames[fromLv]} ${arrow} ${floorNames[toLv]}`, icx, hillY + 130, 15, arrived ? 0xff94ffbe : 0xfff8ecd0, 1);
        if (pl) draw.textCenter(game.name(pl.id), icx, hillY + 156, 12, 0xffd2e6ff, 0);
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 24, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // J. 重慶 麻將館聽牌結果 (`cq-mahjong-result`)
  // -------------------------------------------------------------------------
  if (k === 'cq-mahjong-result') {
    const res = String(d.result ?? 'wrong');
    const waits = Array.isArray(d.waits) ? (d.waits as string[]) : [];
    for (const id of waits) bank.pic(`maps/remake/mahjong/${id}.png`, false);
    const head = res === 'right' ? '答對了！' : res === 'part' ? '只對一部分' : '答錯了！';
    audio.sfx(res === 'right' ? Sfx.monthlyHigh : Sfx.monthlyLow);
    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2200 || (nowMs - t0 >= 280 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render() {
        // Matching Green-Felt Table with Cream + Sichuan Crimson Double Border (cq-mahjong.css!)
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 4, 18, 10));
        const w = 528;
        const h = 256;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        draw.roundRect(x - 8, y - 8, w + 16, h + 16, 26, 0xffb8322a);
        draw.roundRect(x - 4, y - 4, w + 8, h + 8, 24, 0xfff4e3b0);
        draw.roundRectGradV(x, y, w, h, 22, 0xff2f8f5a, 0xff11502e);
        draw.textCenter('麻將聽牌結果', x + w * 0.5, y + 14, 18, 0xfffff2c0, 1);
        draw.textCenter(head, x + w * 0.5, y + 46, 28, res === 'right' ? 0xff8cffaa : res === 'part' ? 0xffffdf66 : 0xffff8c88, 1);
        draw.textCenter('聽牌正解：', x + w * 0.5, y + 86, 15, 0xffe8f8ec, 0);
        const n = Math.min(8, waits.length);
        const tw = 48;
        const th = 68;
        const tx0 = x + Math.round((w - (n * tw + Math.max(0, n - 1) * 8)) * 0.5);
        for (let i = 0; i < n; i++) {
          drawMahjongTile(tx0 + i * (tw + 8), y + 114, tw, th, waits[i]);
        }
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 26, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // J2. 111 清明上河 梁山聚義廳 (1:1 Android 1.4.2 qm-juyi.ts + qm-juyi.css!)
  // -------------------------------------------------------------------------
  if (k === 'qm-juyi') {
    const p = ev.p ?? 0;
    const got = new Set((Array.isArray(d.got) ? d.got : []).map(Number));
    const readyIds = Array.isArray(d.ready) ? d.ready.map(String) : [];
    const readySet = new Set(readyIds);
    const rulesObj = game.rules as unknown as { ling?: { done?: string[][] } } | undefined;
    const doneSet = new Set<string>(rulesObj?.ling?.done?.[p] ?? []);
    const rewardsArr = Array.isArray(d.rewards) ? d.rewards.map(String) : [];
    const human = d.human !== false && (!pl || !pl.autopilot);
    let shortMode = readyIds.length === 0;
    let zoomSeat = 0;

    bank.pic('maps/remake/qingming/ui/title.png', false);
    bank.pic('maps/remake/qingming/ui/dialog.png', false);
    bank.pic('maps/remake/qingming/ui/tag.png', false);
    bank.pic('maps/remake/qingming/ui/btn-gold.png', false);
    bank.pic('maps/remake/qingming/ui/btn-ink.png', false);

    let pushedJuyiMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-juyi.mp3');
    const popJuyiMusic = () => { if (pushedJuyiMusic) { pushedJuyiMusic = false; audio.popTheme(); } };

    if (readyIds.length > 0) {
      audio.ui('yes');
      cnSound('cheer');
      cnSound('coins');
    } else {
      audio.ui('click');
    }

    type SetItem =
      | { kind: 'news'; h: number; lines: { name: string; reward: string }[] }
      | { kind: 'tag'; h: number; group: string }
      | { kind: 'set'; h: number; s: (typeof JUYI_SETS)[number]; have: number; isReady: boolean; isDone: boolean };
    const setItems: SetItem[] = [];
    if (readyIds.length > 0) {
      const lines = readyIds.map((id, i) => {
        const s = JUYI_SETS.find(x => x.id === id);
        return { name: s?.name ?? id, reward: rewardsArr[i] ?? (s ? lingText(s.reward, game.priceIndex) : '') };
      });
      setItems.push({ kind: 'news', h: 36 + lines.length * 26 + 10, lines });
    }
    const groups: string[] = [];
    for (const s of JUYI_SETS) if (!groups.includes(s.group)) groups.push(s.group);
    for (const gr of groups) {
      setItems.push({ kind: 'tag', h: 32, group: gr });
      for (const s of JUYI_SETS) {
        if (s.group !== gr) continue;
        const have = s.seats.filter(x => got.has(x)).length;
        const isReady = readySet.has(s.id);
        const isDone = !isReady && doneSet.has(s.id);
        const heroRows = s.seats.length <= 8 ? Math.ceil(s.seats.length / 4) : 1;
        setItems.push({ kind: 'set', h: 52 + heroRows * 22 + 20, s, have, isReady, isDone });
      }
    }
    const totalLeftH = setItems.reduce((acc, it) => acc + it.h + 6, 8);

    const bodyY = 62, bodyH = 408;
    const leftX = 18, leftW = 524;
    const rightX = leftX + leftW + 14, rightW = SCREEN_W - rightX - 18;
    const innerTop = bodyY + 34, innerH = bodyH - 42;

    const hCols = 4;
    const hGap = 6;
    const hCellW = Math.floor((rightW - 18 - hGap * (hCols - 1)) / hCols);
    const hCellH = 92;
    const totalRightH = Math.ceil(108 / hCols) * (hCellH + hGap) + 8;

    let leftScroll = 0;
    let rightScroll = 0;
    let focusPane: 0 | 1 = 0;
    let dragPane: -1 | 0 | 1 = -1;
    let dragLastY = 0;
    const maxLeftScroll = Math.max(0, totalLeftH - innerH);
    const maxRightScroll = Math.max(0, totalRightH - innerH);

    const t0 = host.now();
    const aiCloseMs = readyIds.length > 0 ? 3600 : 2200;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      popJuyiMusic();
      resolve();
    };

    const btnW = 196, btnH = 52, btnY = SCREEN_H - 62;
    const lookX = SCREEN_W * 0.5 - btnW - 20;
    const okXShort = SCREEN_W * 0.5 + 20;
    const okXFull = Math.round((SCREEN_W - btnW) * 0.5);

    const GRADE_BORDER: Record<string, number> = {
      common: 0xfff4f1e8,
      high: 0xff4aa3ff,
      rare: 0xffba60ff,
      legend: 0xffffce3a,
    };

    return {
      blocksBoard: true,
      onDispose: popJuyiMusic,
      update(dtMs, nowMs) {
        const dt = Math.min(0.08, dtMs / 1000);
        if (!human) {
          if (nowMs - t0 >= aiCloseMs || (nowMs - t0 >= 300 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            finish();
          }
          return;
        }
        if (zoomSeat > 0) {
          if (input.confirm || input.cancel || input.tapped) {
            if (input.tapped) input.consumeTap();
            audio.ui('click');
            zoomSeat = 0;
          }
          return;
        }
        if (shortMode) {
          if (input.confirm || input.cancel) {
            audio.ui('yes');
            finish();
            return;
          }
          if (input.pressed & (BTN.SQUARE | BTN.TRIANGLE)) {
            audio.ui('click');
            shortMode = false;
            return;
          }
          if (input.tapped) {
            if (input.hitTap(lookX, btnY, btnW, btnH)) {
              input.consumeTap();
              audio.ui('click');
              shortMode = false;
              return;
            }
            if (input.hitTap(okXShort, btnY, btnW, btnH)) {
              input.consumeTap();
              audio.ui('yes');
              finish();
              return;
            }
          }
          return;
        }

        if (input.pressed & (BTN.L | BTN.R)) {
          focusPane = focusPane === 0 ? 1 : 0;
          audio.ui('hover');
        }
        const ay = (Math.abs(input.ly) > 0.16 ? input.ly : 0) + ((input.held & BTN.DOWN) ? 1 : 0) - ((input.held & BTN.UP) ? 1 : 0);
        if (ay !== 0) {
          if (focusPane === 0) leftScroll = clamp(leftScroll + ay * 340 * dt, 0, maxLeftScroll);
          else rightScroll = clamp(rightScroll + ay * 340 * dt, 0, maxRightScroll);
        }
        if (input.touchDown) {
          if (dragPane < 0) {
            if (input.touchX >= leftX && input.touchX <= leftX + leftW && input.touchY >= innerTop && input.touchY <= innerTop + innerH) {
              dragPane = 0;
              dragLastY = input.touchY;
            } else if (input.touchX >= rightX && input.touchX <= rightX + rightW && input.touchY >= innerTop && input.touchY <= innerTop + innerH) {
              dragPane = 1;
              dragLastY = input.touchY;
            }
          } else {
            const dy = dragLastY - input.touchY;
            dragLastY = input.touchY;
            if (dragPane === 0) leftScroll = clamp(leftScroll + dy, 0, maxLeftScroll);
            else rightScroll = clamp(rightScroll + dy, 0, maxRightScroll);
          }
        } else {
          dragPane = -1;
        }

        if (input.confirm || input.cancel) {
          audio.ui('yes');
          finish();
          return;
        }
        if (input.tapped) {
          if (input.hitTap(okXFull, btnY, btnW, btnH)) {
            input.consumeTap();
            audio.ui('yes');
            finish();
            return;
          }
          if (input.tapX >= rightX + 8 && input.tapX <= rightX + rightW - 8 && input.tapY >= innerTop && input.tapY <= innerTop + innerH) {
            const relX = input.tapX - (rightX + 9);
            const relY = input.tapY - innerTop + rightScroll;
            const col = Math.floor(relX / (hCellW + hGap));
            const row = Math.floor(relY / (hCellH + hGap));
            if (col >= 0 && col < hCols && row >= 0) {
              const seat = row * hCols + col + 1;
              if (seat >= 1 && seat <= 108 && got.has(seat)) {
                input.consumeTap();
                audio.ui('click');
                zoomSeat = seat;
                const suf = lang.mode === 'hans' ? 'hans' : 'hant';
                bank.pic(`maps/remake/qingming/ling/${String(seat).padStart(3, '0')}-${suf}.jpg`, false);
                return;
              }
            }
          }
        }
      },
      render(nowMs) {
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff5a1410, 0xff1a0604);
        draw.softGlowCircle(SCREEN_W * 0.5, 40, 320, 0xffbe6e, 68, true);
        for (let px = 0; px < SCREEN_W; px += 72) draw.rect(px, 0, 2, SCREEN_H, argb(42, 0, 0, 0));

        const tW = 312, tH = 50, tX = Math.round((SCREEN_W - tW) * 0.5);
        if (!bank.drawPicInBox('maps/remake/qingming/ui/title.png', tX, 6, tW, tH, 'stretch')) {
          drawCnFrame(tX, 8, tW, 44, { r: 10 });
        }
        draw.textCenter('聚 義 廳', SCREEN_W * 0.5, 18, 24, 0xffffe3a0, 1);
        draw.text(`${T(game.name(p))}　好漢 ${got.size} / 108`, 20, 18, 16, 0xffffe3a0, 1);

        if (shortMode) {
          const dx = 150, dy = 178, dw = 660, dh = 192;
          if (!bank.drawPicInBox('maps/remake/qingming/ui/dialog.png', dx, dy, dw, dh, 'stretch')) {
            drawCnCard(dx, dy, dw, dh, { r: 14 });
          }
          draw.textCenter('還沒有湊齊的檔口', SCREEN_W * 0.5, dy + 54, 24, 0xff5a1a08, 0);
          draw.textCenter(`已集 ${got.size} / 108 位好漢，湊齊一個檔口再來換獎勵`, SCREEN_W * 0.5, dy + 106, 16, 0xff7a5532, 0);

          if (!bank.drawPicInBox('maps/remake/qingming/ui/btn-ink.png', lookX, btnY, btnW, btnH, 'stretch')) {
            drawCnBtn(lookX, btnY, btnW, btnH, '看看收藏', 'ghost', { px: 19 });
          } else {
            draw.textCenter('看看收藏', lookX + btnW * 0.5, btnY + 14, 19, 0xfffff3c0, 1);
          }
          if (!bank.drawPicInBox('maps/remake/qingming/ui/btn-gold.png', okXShort, btnY, btnW, btnH, 'stretch')) {
            drawCnBtn(okXShort, btnY, btnW, btnH, '知道了', 'gold', { px: 19 });
          } else {
            draw.textCenter('知道了', okXShort + btnW * 0.5, btnY + 14, 19, 0xfffff3c0, 1);
          }
          return;
        }

        draw.roundRect(leftX, bodyY, leftW, bodyH, 12, argb(190, 28, 10, 6));
        draw.strokeRoundRect(leftX, bodyY, leftW, bodyH, 12, focusPane === 0 ? 2.6 : 1.8, focusPane === 0 ? 0xffffe39a : 0xffe6b448);
        draw.textCenter('檔　口', leftX + leftW * 0.5, bodyY + 6, 19, 0xffffe39a, 1);

        draw.pushClip(leftX + 6, innerTop, leftW - 12, innerH);
        let curY = innerTop - leftScroll;
        const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);
        for (const it of setItems) {
          if (curY + it.h >= innerTop - 10 && curY <= innerTop + innerH + 10) {
            const ix = leftX + 10;
            const iw = leftW - 22;
            if (it.kind === 'news') {
              draw.roundRectGradV(ix, curY, iw, it.h, 10, 0xfffff4cf, 0xfff3d98e);
              draw.strokeRoundRect(ix, curY, iw, it.h, 10, 2.2, 0xffb8860b);
              draw.textCenter('換得獎勵', ix + iw * 0.5, curY + 6, 17, 0xffa8160e, 0);
              it.lines.forEach((ln, li) => {
                draw.textFit(`${T(ln.name)}  ${T(ln.reward)}`, ix + 12, curY + 32 + li * 25, iw - 24, 14, 0xff5a1a08, 0, 'left');
              });
            } else if (it.kind === 'tag') {
              if (!bank.drawPicInBox('maps/remake/qingming/ui/tag.png', ix, curY + 2, 138, 28, 'stretch')) {
                drawCnFrame(ix, curY + 2, 138, 28, { r: 8, diamonds: false });
              }
              draw.textCenter(it.group, ix + 69, curY + 8, 14, 0xffffe3a0, 1);
            } else {
              const s = it.s;
              const bgTop = it.isReady ? 0xfffff6d4 : 0xfffbf1da;
              const bgBot = it.isReady ? 0xfff6d77c : 0xffefdcb4;
              draw.roundRectGradV(ix, curY, iw, it.h, 8, bgTop, bgBot);
              draw.strokeRoundRect(ix, curY, iw, it.h, 8, it.isReady ? 2.4 : 1.4, it.isReady ? argb(Math.round(180 + 75 * pulse), 255, 200, 40) : 0xffc9a35a);
              draw.text(s.name, ix + 10, curY + 7, 16, it.isDone ? 0xff8a6a4a : 0xff6a1408, 0);
              if (it.isReady) {
                draw.roundRect(ix + iw - 72, curY + 6, 62, 22, 7, 0xffc0180e);
                draw.textCenter('湊齊！', ix + iw - 41, curY + 9, 13, 0xfffff3c0, 0);
              } else if (it.isDone) {
                draw.strokeRoundRect(ix + iw - 58, curY + 6, 48, 22, 6, 2, 0xffa8160e);
                draw.textCenter('已換', ix + iw - 34, curY + 9, 13, 0xffa8160e, 0);
              } else {
                draw.textRight(`${it.have} / ${s.seats.length}`, ix + iw - 10, curY + 8, 14, 0xff7a5532, 0, false);
              }
              if (s.seats.length <= 8) {
                s.seats.forEach((seat, si) => {
                  const col = si % 4;
                  const row = Math.floor(si / 4);
                  const chipW = Math.floor((iw - 20 - 18) / 4);
                  const cx = ix + 10 + col * (chipW + 6);
                  const cy = curY + 32 + row * 22;
                  const on = got.has(seat);
                  draw.roundRect(cx, cy, chipW, 19, 5, on ? 0xffa8160e : 0xffe2d3b0);
                  draw.textFit(T(LING[seat - 1]?.name ?? `${seat}`), cx + 2, cy + 2, chipW - 4, 12, on ? 0xffffe9b0 : 0xff9a8a70, 0, 'center');
                });
              } else {
                const barY = curY + 36;
                draw.roundRect(ix + 10, barY, iw - 20, 12, 6, 0xffd8c6a0);
                const fillW = Math.round(((iw - 20) * it.have) / Math.max(1, s.seats.length));
                if (fillW > 0) draw.gradRectH(ix + 10, barY, fillW, 12, 0xffc0180e, 0xfff0a020);
              }
              draw.textFit(T(lingText(s.reward, game.priceIndex)), ix + 10, curY + it.h - 21, iw - 20, 12, 0xff7a5532, 0, 'left');
            }
          }
          curY += it.h + 6;
        }
        draw.popClip();

        draw.roundRect(rightX, bodyY, rightW, bodyH, 12, argb(190, 28, 10, 6));
        draw.strokeRoundRect(rightX, bodyY, rightW, bodyH, 12, focusPane === 1 ? 2.6 : 1.8, focusPane === 1 ? 0xffffe39a : 0xffe6b448);
        draw.textCenter(`一百單八將  ${got.size}/108`, rightX + rightW * 0.5, bodyY + 6, 18, 0xffffe39a, 1);

        draw.pushClip(rightX + 6, innerTop, rightW - 12, innerH);
        const startRow = Math.max(0, Math.floor(rightScroll / (hCellH + hGap)) - 1);
        const endRow = Math.min(Math.ceil(108 / hCols) - 1, Math.ceil((rightScroll + innerH) / (hCellH + hGap)) + 1);
        for (let r = startRow; r <= endRow; r++) {
          for (let c = 0; c < hCols; c++) {
            const seat = r * hCols + c + 1;
            if (seat > 108) break;
            const hx = rightX + 9 + c * (hCellW + hGap);
            const hy = innerTop + r * (hCellH + hGap) - rightScroll;
            const on = got.has(seat);
            const gr = gradeOf(seat);
            const bd = on ? (GRADE_BORDER[gr] ?? 0xfff4f1e8) : 0xff6a5a48;
            draw.roundRect(hx, hy, hCellW, hCellH, 8, 0xff2a1a10);
            draw.strokeRoundRect(hx, hy, hCellW, hCellH, 8, on ? 2.2 : 1.2, bd);
            const imgSz = Math.min(hCellW - 10, 62);
            const thumbPath = `maps/remake/qingming/ling/thumb/${String(seat).padStart(3, '0')}.jpg`;
            bank.drawPicInBox(thumbPath, hx + (hCellW - imgSz) * 0.5, hy + 4, imgSz, imgSz, 'cover', on ? 0xffffffff : 0xff443c36);
            draw.roundRect(hx + 3, hy + 3, 24, 15, 4, argb(170, 0, 0, 0));
            draw.textCenter(String(seat), hx + 15, hy + 4, 10, 0xffffe39a, 0, false);
            draw.textFit(on ? T(LING[seat - 1]?.name ?? '') : '？', hx + 2, hy + hCellH - 22, hCellW - 4, 12, on ? 0xfffff3d0 : 0xff8a7a68, 0, 'center');
          }
        }
        draw.popClip();

        const okLbl = readyIds.length > 0 ? '好！' : '知道了';
        if (!bank.drawPicInBox('maps/remake/qingming/ui/btn-gold.png', okXFull, btnY, btnW, btnH, 'stretch')) {
          drawCnBtn(okXFull, btnY, btnW, btnH, okLbl, 'gold', { px: 19 });
        } else {
          draw.textCenter(okLbl, okXFull + btnW * 0.5, btnY + 14, 19, 0xfffff3c0, 1);
        }

        if (zoomSeat > 0) {
          draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(206, 6, 4, 4));
          const cw = 304, ch = 456;
          const cx = Math.round((SCREEN_W - cw) * 0.5);
          const cy = Math.round((SCREEN_H - ch) * 0.5) - 6;
          const suf = lang.mode === 'hans' ? 'hans' : 'hant';
          const cardPath = `maps/remake/qingming/ling/${String(zoomSeat).padStart(3, '0')}-${suf}.jpg`;
          draw.softGlowCircle(SCREEN_W * 0.5, cy + ch * 0.5, 220, 0xffdc8c, 110, true);
          draw.roundRect(cx - 4, cy - 4, cw + 8, ch + 8, 16, 0xffe6b448);
          bank.drawPicInBox(cardPath, cx, cy, cw, ch, 'cover');
          const info = LING[zoomSeat - 1];
          if (info) {
            draw.roundRect(cx + 12, cy + ch - 78, cw - 24, 66, 10, argb(235, 248, 236, 206));
            draw.strokeRoundRect(cx + 12, cy + ch - 78, cw - 24, 66, 10, 1.8, 0xff9a2a14);
            draw.textWrap(T(lingText(info.text, game.priceIndex)), cx + 20, cy + ch - 70, cw - 40, 13, 0xff3b1808, 4, 0, true, 3);
          }
          draw.textCenter('點一下返回聚義廳', SCREEN_W * 0.5, SCREEN_H - 28, 13, 0xffffe3a0, 1);
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // J3. 111 清明上河 梁山令抽卡 (1:1 Android 1.4.2 qm-ling.ts + qm-ling.css!)
  //     Left deck -> 900ms 3D flip -> 4-tier rarity glow & rays + 34 legend sparks + live .qml-slip!
  // -------------------------------------------------------------------------
  if (k === 'qm-ling') {
    const seat = clamp(Math.floor(Number(d.seat ?? 1)), 1, 108);
    const grade = (typeof d.grade === 'string' ? d.grade : gradeOf(seat)) as 'common' | 'high' | 'rare' | 'legend';
    const cardInfo = LING[seat - 1];
    const ruleText = typeof d.text === 'string' && d.text ? d.text : lingText(cardInfo?.text ?? '', game.priceIndex);
    const human = d.human !== false && (!pl || !pl.autopilot);
    const suf = lang.mode === 'hans' ? 'hans' : 'hant';
    const cardPic = `maps/remake/qingming/ling/${String(seat).padStart(3, '0')}-${suf}.jpg`;

    bank.pic(cardPic, false);
    bank.pic('maps/remake/qingming/ui/title.png', false);
    bank.pic('maps/remake/qingming/ui/dialog.png', false);
    bank.pic('maps/remake/qingming/ui/tag.png', false);

    let pushedLingMusic = audio.pushMusicPath('maps/remake/qingming/music/qm-ling.mp3');
    const popLingMusic = () => { if (pushedLingMusic) { pushedLingMusic = false; audio.popTheme(); } };

    const GRADE_META: Record<string, { label: string; col: number; rgbHex: number }> = {
      common: { label: '普通令', col: 0xfff4f1e8, rgbHex: 0xf4f1e8 },
      high: { label: '高級令', col: 0xff4aa3ff, rgbHex: 0x4aa3ff },
      rare: { label: '稀有令', col: 0xffba60ff, rgbHex: 0xba60ff },
      legend: { label: '傳說令', col: 0xffffce3a, rgbHex: 0xffce3a },
    };
    const gm = GRADE_META[grade] ?? GRADE_META.common;

    const sparks = grade === 'legend'
      ? Array.from({ length: 34 }, (_, i) => ({
          x: SCREEN_W * 0.5 + (((i * 157 + 19) % 380) - 190),
          y: 260 + (((i * 113 + 7) % 240) - 90),
          delay: (i * 75) % 1400,
          dur: 1200 + (i % 5) * 240,
          rise: 90 + (i % 4) * 38,
        }))
      : [];

    const t0 = host.now();
    cnSound('whoosh');
    let revealSfx = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      popLingMusic();
      resolve();
    };
    const closeMs = human ? 5800 : 2800;

    return {
      blocksBoard: true,
      onDispose: popLingMusic,
      update(_dt, nowMs) {
        const el = nowMs - t0;
        if (el >= 900 && !revealSfx) {
          revealSfx = true;
          audio.ui(grade === 'common' ? 'click' : 'yes');
          if (grade === 'legend' || grade === 'rare') cnSound('special');
        }
        if (el >= closeMs || (el >= 950 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        // Dark Song crimson-lacquer backdrop
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff3b0e0a, 0xff120504);
        draw.softGlowCircle(SCREEN_W * 0.5, 226, 260, gm.rgbHex, el >= 900 ? 130 : 45, true);

        // Top painted Title Plaque
        const tW = 280, tH = 48, tX = Math.round((SCREEN_W - tW) * 0.5);
        if (!bank.drawPicInBox('maps/remake/qingming/ui/title.png', tX, 8, tW, tH, 'stretch')) {
          drawCnFrame(tX, 10, tW, 42, { r: 10 });
        }
        draw.textCenter('梁 山 令', SCREEN_W * 0.5, 19, 23, 0xffffe3a0, 1);

        // Left 3-card ornate crimson-gold deck stack (.qml-deck)
        const deckX = 88, deckY = 178, deckW = 104, deckH = 156;
        for (let i = 2; i >= 0; i--) {
          draw.roundRectGradV(deckX + i * 4, deckY - i * 4, deckW, deckH, 10, 0xff7a140c, 0xff3e0806);
          draw.strokeRoundRect(deckX + i * 4, deckY - i * 4, deckW, deckH, 10, 2, 0xffe6b448);
        }
        draw.textCenter('梁山令', deckX + deckW * 0.5, deckY + deckH * 0.5 - 10, 18, 0xffffe3a0, 1);

        // Rotating rarity rays behind revealed card!
        const cardCx = SCREEN_W * 0.5, cardCy = 228;
        const cardW = 224, cardH = 336;
        if (el >= 820) {
          const rayA = Math.round((grade === 'legend' ? 165 : grade === 'rare' ? 130 : grade === 'high' ? 105 : 65) * clamp((el - 820) / 280, 0, 1));
          draw.sunburstRays(cardCx, cardCy, 230, nowMs * 0.0014, gm.rgbHex, rayA);
        }

        // 900ms Fly-from-Deck + 3D Horizontal Flip (rotateY 180deg -> 0deg via cos!)
        const flyU = clamp(el / 900, 0, 1);
        const posU = clamp(flyU / 0.58, 0, 1);
        const posEase = 1 - Math.pow(1 - posU, 3);
        const flipU = clamp((flyU - 0.52) / 0.48, 0, 1);
        const cx = (deckX + deckW * 0.5) + (cardCx - (deckX + deckW * 0.5)) * posEase;
        const cy = (deckY + deckH * 0.5) + (cardCy - (deckY + deckH * 0.5)) * posEase - Math.sin(posU * Math.PI) * 24;
        const sc = (deckW / cardW) + (1 - deckW / cardW) * posEase;
        const cosFlip = Math.cos((1 - flipU) * Math.PI); // -1 (back) -> 0 (edge) -> +1 (front)
        const showFront = cosFlip >= 0;
        const drawW = Math.max(4, Math.round(cardW * sc * Math.abs(cosFlip)));
        const drawH = Math.round(cardH * sc);
        const rx = Math.round(cx - drawW * 0.5);
        const ry = Math.round(cy - drawH * 0.5);

        if (showFront) {
          draw.roundRect(rx - 3, ry - 3, drawW + 6, drawH + 6, 12, gm.col);
          bank.drawPicInBox(cardPic, rx, ry, drawW, drawH, 'cover');
          // Live .qml-slip paper footer overlay (always reflects core/qingming-ling.ts live rule text!)
          if (drawW > 96) {
            const slipH = Math.round(drawH * 0.19);
            const slipY = ry + drawH - slipH - 8;
            draw.roundRect(rx + 8, slipY, drawW - 16, slipH, 6, argb(238, 248, 238, 210));
            draw.strokeRoundRect(rx + 8, slipY, drawW - 16, slipH, 6, 1.4, 0xff9a2a14);
            draw.textWrap(T(ruleText), rx + 12, slipY + 5, drawW - 24, 11, 0xff3b1808, 3, 0, true, 3);
          }
        } else {
          draw.roundRectGradV(rx, ry, drawW, drawH, 12, 0xff7a140c, 0xff3e0806);
          draw.strokeRoundRect(rx, ry, drawW, drawH, 12, 2.5, 0xffe6b448);
          if (drawW > 56) draw.textCenter('梁山令', cx, cy - 12, 22, 0xffffe3a0, 1);
        }

        // 34 Rising Golden Sparks on Legend cards!
        if (el >= 900 && sparks.length > 0) {
          const sEl = el - 900;
          for (const sp of sparks) {
            const tLoc = ((sEl - sp.delay) % sp.dur + sp.dur) % sp.dur;
            if (sEl < sp.delay) continue;
            const su = tLoc / sp.dur;
            const alpha = Math.round(255 * Math.sin(su * Math.PI));
            draw.circle(sp.x, sp.y - sp.rise * su, 3.2 * (0.5 + 0.6 * su), argb(alpha, 255, 234, 112));
          }
        }

        // Bottom Painted Song Dialog + Rarity Tag (appears at 1150ms)
        if (el >= 1150) {
          const du = clamp((el - 1150) / 260, 0, 1);
          const dx = 110, dw = 740, dh = 122, dy = 402 + Math.round((1 - du) * 26);
          if (!bank.drawPicInBox('maps/remake/qingming/ui/dialog.png', dx, dy, dw, dh, 'stretch')) {
            drawCnCard(dx, dy, dw, dh, { r: 14 });
          }
          // Rarity grade tag overlapping top-left of dialog
          const tagX = dx + 26, tagY = dy - 16, tagW = 132, tagH = 34;
          if (!bank.drawPicInBox('maps/remake/qingming/ui/tag.png', tagX, tagY, tagW, tagH, 'stretch')) {
            drawCnFrame(tagX, tagY, tagW, tagH, { r: 8, diamonds: false });
          }
          draw.textCenter(gm.label, tagX + tagW * 0.5, tagY + 8, 15, gm.col, 1);

          const hdr = `${pl ? T(game.name(pl.id)) : ''} 抽到第 ${seat} 位${cardInfo ? `・${T(cardInfo.name)}` : ''}`;
          draw.text(hdr, dx + 42, dy + 26, 15, 0xff8a1e12, 0);
          draw.textWrap(T(ruleText), dx + 42, dy + 54, dw - 84, 18, 0xff3b1808, 5, 0, false, 2);
          if (human) draw.textCenter('點一下繼續', SCREEN_W * 0.5, SCREEN_H - 18, 12, 0xffffe3a0, 1);
        }
      },
    };
  }

  // -------------------------------------------------------------------------
  // J4. 111 清明上河 梁山演武結算 (1:1 Android 1.4.2 qm-games.ts:793-846!)
  // -------------------------------------------------------------------------
  if (k === 'qm-game-result') {
    const gKey = String(d.game ?? 'tiger');
    const human = d.human !== false && (!pl || !pl.autopilot);
    if (human && consumeHumanMiniPlayed(`qm-${gKey}`)) return null;
    const ok = Boolean(d.ok);
    const held = d.held !== undefined ? Boolean(d.held) : ok;
    const good = ok || held;
    const pts = Number(d.points ?? 0);
    const charId = pl?.character ?? 0;

    const BG_MAP: Record<string, string> = {
      tiger: 'maps/remake/qingming/games/tiger-wide.png',
      boar: 'maps/remake/qingming/games/forest-wide.png',
      wrestle: 'maps/remake/qingming/games/stage-wide.png',
      inn: 'maps/remake/qingming/games/inn.png',
    };
    const TITLE_MAP: Record<string, string> = {
      tiger: '景陽岡打虎',
      boar: '野豬林射豬',
      wrestle: '相撲擂台',
      inn: '十字坡黑店',
    };
    const bgPic = BG_MAP[gKey] ?? BG_MAP.tiger;
    const playerPosePic = `maps/remake/qingming/games/chars/${charId}-${good ? 'ready' : 'down'}.png`;
    const facePic = `maps/remake/faces/${charId}-${good ? 7 : 2}.png`;
    bank.pic(bgPic, false);
    bank.pic(playerPosePic, false);
    bank.pic(facePic, false);
    if (gKey === 'wrestle') bank.pic(`maps/remake/qingming/games/yanqing-${good ? 'down' : 'win'}.png`, false);
    if (gKey === 'boar') bank.pic('maps/remake/qingming/games/boar-3.png', false);

    cnSound(good ? 'cheer' : 'boo');
    if (good && pts > 0) cnSound('coins');

    const hospDays = gKey === 'inn' ? 2 : 3;
    const headStr = ok ? '大獲全勝！' : held ? '順利撐過！' : '惜敗退場…';
    const subStr = good
      ? `${pl ? T(game.name(pl.id)) : ''} 獲得 ${pts} 點券！`
      : `${pl ? T(game.name(pl.id)) : ''} 獲得 ${pts} 點券・送醫休養 ${hospDays} 天`;

    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2800 || (nowMs - t0 >= 320 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const el = nowMs - t0;
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff160a06);
        bank.drawPicInBox(bgPic, 0, 0, SCREEN_W, SCREEN_H, 'cover');
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(104, 18, 8, 6));

        // Full-body character + opponent 立繪
        bank.drawPicInBox(playerPosePic, 130, 126, 260, 320, 'contain');
        if (gKey === 'wrestle') {
          bank.drawPicInBox(`maps/remake/qingming/games/yanqing-${good ? 'down' : 'win'}.png`, 560, 126, 260, 320, 'contain');
        } else if (gKey === 'boar') {
          bank.drawPicInBox('maps/remake/qingming/games/boar-3.png', 590, 210, 220, 210, 'contain');
        }

        // Top Tang Title Plaque
        drawCnFrame(SCREEN_W * 0.5 - 140, 14, 280, 46, { r: 10 });
        draw.textCenter(TITLE_MAP[gKey] ?? '梁山演武', SCREEN_W * 0.5, 25, 22, 0xffffe3a0, 1);

        // Bottom Xuan-paper Verdict Card with Happy/Sad HD Face Portrait
        const u = clamp(el / 320, 0, 1);
        const cw = 640, ch = 132, cx = Math.round((SCREEN_W - cw) * 0.5), cy = 382 + Math.round((1 - u) * 28);
        drawCnCard(cx, cy, cw, ch, { r: 14 });
        draw.roundRect(cx + 20, cy + 18, 96, 96, 12, good ? 0xffffe07a : 0xff8a96a8);
        if (!bank.drawPicInBox(facePic, cx + 23, cy + 21, 90, 90, 'cover') && pl) {
          drawPortrait(pl.character, cx + 23, cy + 21, 90, 90);
        }
        draw.text(headStr, cx + 134, cy + 24, 28, good ? 0xffa8160e : 0xff4a5466, 0);
        draw.textFit(T(subStr), cx + 134, cy + 72, cw - 154, 18, 0xff4a2a10, 0, 'left');
        draw.textCenter('點一下繼續', SCREEN_W * 0.5, SCREEN_H - 22, 12, 0xffffe3a0, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // J5. 112/113 盛世起航 海上演武結算 (1:1 Android 1.4.2 ss-games.ts:417-444!)
  // -------------------------------------------------------------------------
  if (k === 'ss-game-result') {
    const gKey = String(d.game ?? 'star');
    const human = d.human !== false && (!pl || !pl.autopilot);
    if (human && consumeHumanMiniPlayed(`ss-${gKey}`)) return null;
    const gains = Array.isArray(d.gains) ? (d.gains as string[]) : [];
    const good = gains.length > 0;
    const howStr = String(d.how ?? d.text ?? '');
    const titleStr = SS_GAME_NAME[gKey as keyof typeof SS_GAME_NAME] ?? '海上演武';
    const BG_MAP: Record<string, string> = {
      star: 'maps/remake/maker/sea-games/star-wide.png',
      cannon: 'maps/remake/maker/sea-games/cannon-wide.png',
      flags: 'maps/remake/maker/sea-games/flags-wide.png',
      helm: 'maps/remake/maker/sea-games/water.png',
    };
    const ICON_MAP: Record<string, string> = {
      star: 'maps/remake/maker/sea-games/board.png',
      cannon: 'maps/remake/maker/sea-roam/chen-6.png',
      flags: 'maps/remake/maker/sea-games/flag-red.png',
      helm: 'maps/remake/maker/sea-games/junk.png',
    };
    const bgPic = BG_MAP[gKey] ?? BG_MAP.star;
    const iconPic = ICON_MAP[gKey] ?? ICON_MAP.star;
    bank.pic(bgPic, false);
    bank.pic(iconPic, false);
    audio.ui(good ? 'yes' : 'no');

    const t0 = host.now();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    return {
      blocksBoard: true,
      update(_dt, nowMs) {
        if (nowMs - t0 >= 2800 || (nowMs - t0 >= 300 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finish();
        }
      },
      render(nowMs) {
        const u = clamp((nowMs - t0) / 260, 0, 1);
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(150, 8, 18, 34));
        const w = 540, h = 328;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5) + Math.round((1 - u) * 20);
        // Ming nautical cream-gold card
        draw.roundRectGradV(x, y, w, h, 18, 0xfffdf5e4, 0xffeedbb6);
        draw.strokeRoundRect(x, y, w, h, 18, 3, good ? 0xffc6943c : 0xff7a889e);
        draw.strokeRoundRect(x + 5, y + 5, w - 10, h - 10, 14, 1.2, argb(135, 168, 122, 48));

        // Framed sea thumbnail with backdrop + floating featured sprite
        const tx = x + 24, ty = y + 22, tw = w - 48, th = 148;
        draw.roundRect(tx, ty, tw, th, 12, 0xff102644);
        draw.pushClip(tx + 2, ty + 2, tw - 4, th - 4);
        bank.drawPicInBox(bgPic, tx + 2, ty + 2, tw - 4, th - 4, 'cover');
        draw.rect(tx + 2, ty + 2, tw - 4, th - 4, argb(48, 8, 18, 36));
        bank.drawPicInBox(iconPic, tx + tw * 0.5 - 64, ty + th * 0.5 - 58, 128, 116, 'contain');
        draw.popClip();
        draw.strokeRoundRect(tx, ty, tw, th, 12, 2, 0xffd8ab54);

        // Title + result summary + reward chips
        draw.textCenter(`${pl ? `${T(game.name(pl.id))} · ` : ''}${titleStr}`, x + w * 0.5, y + 182, 20, 0xff1b3a62, 0);
        if (howStr) draw.textFit(T(howStr), x + 28, y + 214, w - 56, 15, 0xff4a3216, 0, 'center');
        const chipList = good ? gains : ['什麼也沒得到'];
        const chipW = Math.min(220, Math.floor((w - 64) / Math.max(1, chipList.length)) - 8);
        const cx0 = x + Math.round((w - (chipList.length * (chipW + 8) - 8)) * 0.5);
        chipList.forEach((gTxt, gi) => {
          const gx = cx0 + gi * (chipW + 8);
          draw.roundRect(gx, y + 250, chipW, 34, 17, good ? 0xff1f5b3a : 0xff626c7a);
          draw.strokeRoundRect(gx, y + 250, chipW, 34, 17, 1.5, good ? 0xfff0c862 : 0xffa8b4c4);
          draw.textFit(T(gTxt), gx + 8, y + 258, chipW - 16, 14, 0xfffff8dc, 0, 'center');
        });
        draw.textCenter('點一下繼續', x + w * 0.5, y + h - 24, 12, 0xff7a5c32, 0);
      },
    };
  }

  // -------------------------------------------------------------------------
  // K. Unified Portrait / Art Banner Cards for ALL Remaining Themed FX (25/25 parity!)
  // -------------------------------------------------------------------------
  let title = '';
  let body = '';
  let sub = '';
  let accent = 0xffffd85a;
  let durMs = 2400;
  let artPic = '';
  let rewardCardId = -1;

  if (k === 'casino-result' || k === 'cslot-stop' || k === 'casino-fee' || k === 'finale-square') {
    const isTax = k === 'finale-square' && d.kind === 'tax';
    title = k === 'casino-fee' ? '賭場門票' : k === 'finale-square' ? (isTax ? '過路稅' : '籌碼券') : String(d.hall ?? d.name ?? '大富翁城 · 結算');
    body = String(d.text ?? d.line ?? '');
    if (!body && k === 'cslot-stop') {
      const spN = Number(d.spins ?? 0);
      body = `自動拉霸結束${spN > 0 ? `（共轉 ${spN} 局）` : ''}：累計贏得 ${fmtCasino(game, Number(d.won ?? 0))} / 投入 ${fmtCasino(game, Number(d.paid ?? 0))}`;
    }
    if (!body && k === 'casino-fee') {
      body = `繳納賭場門票 ${fmtCasino(game, Number(d.fee ?? d.amount ?? 0))}`;
    }
    if (!body && k === 'finale-square') {
      const amt = Number(d.amount ?? 0);
      body = `${pl ? T(game.name(pl.id)) : ''} ${isTax ? `繳納過路稅 −${fmtCasino(game, amt)}` : `獲得籌碼券 +${fmtCasino(game, amt)}`}`;
    }
    const net = k === 'cslot-stop' ? Number(d.won ?? 0) - Number(d.paid ?? 0) : Number(d.net ?? 0);
    if (net !== 0) sub = `${net > 0 ? '淨贏' : '淨輸'} ${fmtCasino(game, Math.abs(net))}`;
    accent = isTax || net < 0 ? 0xffff7272 : 0xff62f098;
    if (k === 'casino-fee' || isTax) audio.sfx(Sfx.rent);
    else if (k === 'finale-square') audio.sfx(Sfx.points);
    else if (net >= 0) casinoSfx.win();
    else casinoSfx.lose();
  } else if (k.startsWith('kb-')) {
    if (k === 'kb-smash') {
      title = '店被砸了！';
      body = `${ev.target !== undefined ? `${T(game.name(ev.target))} ` : ''}沒錢付保護費${d.hit ? ' · 店舖降 1 級！' : ''}`;
      accent = 0xffff6666;
      audio.sfx(Sfx.smallBlast);
    } else if (k === 'kb-gang-arrest') {
      title = '違反暴力團對策法！';
      body = `${pl ? `${T(game.name(pl.id))} ` : ''}遭警方逮捕！沒收 ${money(Number(d.take ?? 0))} · 坐牢 7 天`;
      accent = 0xffff5868;
      audio.sfx(Sfx.police);
    } else if (k === 'kb-protection') {
      const amt = money(Number(d.amount ?? 0));
      title = '黑幫收保護費';
      body = `${pl ? T(game.name(pl.id)) : '黑幫'} 向 ${ev.target !== undefined ? T(game.name(ev.target)) : '店主'} 收取保護費 ${amt}`;
      sub = `+${amt} / −${amt}`;
      accent = 0xffff96e0;
      audio.sfx(Sfx.special);
    } else if (k === 'kb-gang') {
      if (!d.on) return null;
      title = '黑幫附身！';
      body = `${pl ? T(game.name(pl.id)) : ''} 獲得黑幫撐腰，7 天內可向店舖收取保護費！`;
      accent = 0xffff78e0;
      audio.sfx(Sfx.special);
    } else if (k === 'kb-tout') {
      title = d.ok ? '被拉客仔拉走！' : '拉客失敗';
      body = d.ok ? `被帶進了 ${String(d.name ?? '')}${String(d.shop ?? '')}！` : '附近沒有可拉客的店舖';
      accent = 0xffffc066;
      audio.sfx(Sfx.special);
    } else if (k === 'kb-tool') {
      if (Number(d.tool) !== 17) return null;
      title = '確變骰子啟動';
      body = '下次擲骰多擲一顆，可挑一顆不算！';
      accent = 0xff7cffb4;
      audio.sfx(Sfx.cardUse);
    } else if (k === 'kb-busy') {
      if (d.sitting) return null;
      title = '處理事務中';
      body = `因店內事務繁忙，暫停行動 ${Number(d.turns ?? 1)} 回合`;
      accent = 0xffffd864;
      audio.sfx(Sfx.special);
    } else {
      const isP = d.kind === 'pachinko';
      title = k === 'kb-machine-result' ? (isP ? '柏青哥結算' : '拉霸店結算') : '歌舞伎町事件';
      artPic = k === 'kb-machine-result' ? (isP ? 'maps/remake/kabukicho/machines/pachinko.png' : 'maps/remake/kabukicho/machines/slot.png') : '';
      body = String(d.text ?? d.line ?? d.msg ?? d.name ?? '');
      if (!body && k === 'kb-machine-result') {
        const aN = Number(d.a ?? 0);
        const bN = Number(d.b ?? 0);
        const stat = isP ? `初當 ${aN} 次 · 累計大當 ${bN} 連` : `BIG ${aN} · REG ${bN}`;
        body = `本次遊玩 ${Number(d.played ?? 0)} ${isP ? '發' : '局'}，結餘 ${Number(d.left ?? 0)}${isP ? '顆' : '枚'}！`;
        sub = stat;
      }
      accent = 0xffff52be;
      audio.sfx(Sfx.special);
    }
  } else if (k.startsWith('jq-')) {
    if (k === 'jq-study') {
      if (d.start === false) return null;
      title = '學習班開課啦！';
      artPic = 'maps/remake/events/jq-x-class.png';
      body = String(d.text ?? `原地學習 ${Number(d.turns ?? 2)} 回合：今天學習《為人民服務》`);
      accent = 0xffff9868;
      audio.sfx(Sfx.special);
    } else if (k === 'jq-free') {
      title = '免費卡生效';
      artPic = 'maps/remake/events/jq-x-free.png';
      body = String(d.text ?? '罰款免了，學習可免不了！');
      accent = 0xff88e8ff;
      audio.sfx(Sfx.cardUse);
    } else if (k === 'jq-verdict') {
      const veh = Number(d.vehicle ?? 1);
      const dice = Number(d.dice ?? 0);
      const mult = Number(d.k ?? 1);
      const amt = Number(d.amount ?? 0);
      title = `宣傳站判決 · ${Number(d.level ?? 1)}級`;
      artPic = 'maps/remake/events/jq-x-verdict.png';
      body = `${veh === 1 ? '騎幸福摩托逛大街？走資本主義道路！' : '坐上海轎車兜風？資產階級作風！'}\n罰款 500×${veh === 1 ? 1 : 2}×骰子${dice}${game.priceIndex > 1 ? `×物價${game.priceIndex}` : ''}×${mult}倍 ＝ ${money(amt)}`;
      sub = '學習班 2 天（原地學習）';
      accent = 0xffff5848;
      audio.sfx(Sfx.special);
    } else {
      title = k === 'jq-card' ? (d.good ? '人民公園 · 好事卡' : '人民公園 · 壞事卡') : '激情歲月';
      if (typeof d.pic === 'string' && /^[a-z0-9-]+$/.test(d.pic)) {
        artPic = `maps/remake/events/${d.pic}.png`;
      }
      body = String(d.text ?? d.line ?? d.title ?? d.name ?? '');
      accent = d.good ? 0xff7cff98 : 0xffff5848;
      audio.sfx(d.good ? Sfx.points : Sfx.special);
    }
  } else if (k.startsWith('cq-')) {
    title = '山城重慶';
    body = String(d.text ?? d.line ?? '');
    accent = 0xff7cffc0;
    audio.sfx(Sfx.special);
  } else if (k.startsWith('cn-')) {
    title = k === 'cn-exile' ? '發配邊疆' : '長安見聞';
    body = String(d.text ?? d.line ?? d.head ?? '');
    accent = 0xffffc848;
    audio.sfx(Sfx.special);
  } else if (k.startsWith('qm-')) {
    title = k === 'qm-juyi' ? '梁山聚義廳' : k === 'qm-ling' ? '梁山號令' : k === 'qm-sail' ? '汴河漕運' : k === 'qm-game-result' ? '梁山演武結算' : '清明上河';
    if (k === 'qm-sail') {
      artPic = 'maps/remake/qingming/dock/dock-wide.png';
      audio.sfx(Sfx.boat);
    } else if (k === 'qm-ling' && typeof d.seat === 'number' && d.seat >= 1 && d.seat <= 108) {
      const suf = lang.mode === 'hans' ? 'hans' : 'hant';
      artPic = `maps/remake/qingming/ling/${String(d.seat | 0).padStart(3, '0')}-${suf}.jpg`;
      cnSound('cheer');
    } else if (k === 'qm-game-result') {
      const qmWon = Boolean(d.ok || d.held);
      cnSound(qmWon ? 'cheer' : 'boo');
      if (qmWon && Number(d.points ?? 0) > 0) cnSound('coins');
    } else {
      cnSound(d.ok ? 'cheer' : 'coins');
    }
    body = String(d.text ?? d.line ?? d.name ?? '');
    if (!body && k === 'qm-game-result') {
      body = `${d.ok ? '大獲全勝！' : d.held ? '順利撐過！' : '惜敗退場'} 獲得 ${Number(d.points ?? 0)} 點券`;
      if (d.held === false && !d.ok) {
        const hospDays = d.game === 'inn' ? 2 : 3;
        sub = `送醫休養 ${hospDays} 天`;
      }
    }
    accent = 0xffffd25a;
  } else if (k === 'ss-sail') {
    return createSsSailModal(game, d, ev.p ?? 0, resolve);
  } else if (k.startsWith('ss-')) {
    title = k === 'ss-card' ? String(d.title ?? '航海奇遇') : k === 'ss-sail' ? '寶船出航' : k === 'ss-game-result' ? `海上演武 · ${SS_GAME_NAME[String(d.game ?? '') as keyof typeof SS_GAME_NAME] ?? '結算'}` : '盛世起航';
    if (k === 'ss-card' && typeof d.id === 'string' && d.id) {
      artPic = `maps/remake/events/${d.id}.png`;
    }
    if (k === 'ss-card' && typeof d.card === 'number' && d.card >= 0) {
      rewardCardId = d.card;
    }
    body = String(d.text ?? d.how ?? d.line ?? '');
    if (Array.isArray(d.gains) && d.gains.length > 0) sub = (d.gains as string[]).join(' · ');
    accent = 0xff62d8ff;
    if (k === 'ss-game-result') {
      const good = Array.isArray(d.gains) && d.gains.length > 0;
      audio.ui(good ? 'yes' : 'no');
    } else {
      cnSound('coins');
    }
  } else {
    return null;
  }

  if (!body) return null;
  if (artPic) bank.pic(artPic, false);
  const isJqFx = k.startsWith('jq-');
  const jqBad = isJqFx && (k === 'jq-study' || k === 'jq-verdict' || (k === 'jq-card' && !d.good));
  if (isJqFx) bank.pic('maps/remake/jiqing/paper-kraft.png', false);
  let pushedLingMusic = k === 'qm-ling' ? audio.pushMusicPath('maps/remake/qingming/music/qm-ling.mp3') : false;
  const popLingMusic = () => { if (pushedLingMusic) { pushedLingMusic = false; audio.popTheme(); } };
  const t0 = host.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    popLingMusic();
    resolve();
  };

  return {
    blocksBoard: true,
    onDispose: popLingMusic,
    update(_dt, nowMs) {
      if (nowMs - t0 >= durMs || (nowMs - t0 > 240 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render() {
      // 1:1 Android 1.4.2 jq-fx.css: Kraft paper card with triple red/cream/red (or charcoal) border!
      if (isJqFx) {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 40, 10, 5));
        const w = 446;
        const h = artPic ? 416 : 254;
        const x = Math.round((STAGE_W - w) * 0.5);
        const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
        const rimCol = jqBad ? 0xff333333 : 0xffb3131b;
        draw.roundRect(x - 10, y - 10, w + 20, h + 20, 12, rimCol);
        draw.roundRect(x - 6, y - 6, w + 12, h + 12, 10, 0xfff3e2b8);
        draw.roundRect(x - 3, y - 3, w + 6, h + 6, 9, rimCol);
        draw.roundRect(x, y, w, h, 8, 0xffe9d3a6);
        bank.drawPicInBox('maps/remake/jiqing/paper-kraft.png', x, y, w, h, 'cover');

        // Header: Portrait + Location + Crimson/Charcoal Tag (.jqc-head)
        if (pl) {
          draw.circlePortrait(pl.character, x + 30, y + 27, 16, rgb(CHARACTERS[pl.character]?.color ?? 0xc8161d, 255), rimCol);
        }
        draw.textFit(T(title), x + 54, y + 17, w - 166, 17, 0xff7a1010, 0, 'left');
        const tagLbl = k === 'jq-verdict' ? '通報批評' : k === 'jq-study' ? '學習班' : k === 'jq-free' ? '免費卡' : d.good ? '好事卡' : '壞事卡';
        draw.roundRect(x + w - 104, y + 14, 90, 26, 4, jqBad ? 0xff3a3a3a : 0xffc8161d);
        draw.textCenter(tagLbl, x + w - 59, y + 19, 13, jqBad ? 0xffffffff : 0xffffe58a, 0);

        let ty = y + 54;
        if (artPic) {
          const px = x + 16, pw = w - 32, ph = 204;
          draw.roundRect(px - 2, ty - 2, pw + 4, ph + 4, 6, rimCol);
          draw.roundRect(px, ty, pw, ph, 5, 0xfffff7e0);
          bank.drawPicInBox(artPic, px + 3, ty + 3, pw - 6, ph - 6, 'cover');
          ty += ph + 10;
        }
        // Dashed cream narrative box (.jqc-line)
        const boxH = Math.max(76, y + h - ty - 34);
        draw.roundRect(x + 16, ty, w - 32, boxH, 6, argb(232, 255, 249, 230));
        draw.dashedBorder(x + 16, ty, w - 32, boxH, 6, rimCol, 6, 4, 1.5);
        draw.textWrap(T(body), x + 28, ty + 10, w - 56, 15, 0xff3a1a0a, 5, 0, true, 4);
        if (sub) {
          draw.textCenter(T(sub), x + w * 0.5, ty + boxH - 22, 13, 0xffc8161d, 0);
        }
        draw.textRight('點一下繼續', x + w - 16, y + h - 22, 12, 0xff7a1010, 0);
        return;
      }

      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(136, 8, 14, 34));
      const hasArt = !!artPic || rewardCardId >= 0;
      const w = hasArt ? 580 : 520;
      const h = hasArt ? (sub ? 338 : 306) : sub ? 216 : 186;
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
      draw.msgBox(x, y, w, h, { radius: 20, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 260, 36, T(title), pl ? { charId: pl.character } : undefined);
      let bodyY = y + 54;
      if (hasArt) {
        const isTallLingCard = !!artPic && artPic.includes('/qingming/ling/');
        if (isTallLingCard) {
          const cw = 104;
          const ch = 156;
          const cx = x + Math.round((w - cw) * 0.5);
          const cy = y + 44;
          draw.sunburstRays(cx + cw * 0.5, cy + ch * 0.5, 118, (host.now() - t0) * 0.0014, 0xffe478, 130);
          draw.roundRect(cx - 3, cy - 3, cw + 6, ch + 6, 10, 0xffffd85a);
          bank.drawPicInBox(artPic!, cx, cy, cw, ch, 'cover');
          bodyY = y + 210;
        } else {
          const picX = x + Math.round((w - 220) * 0.5);
          if (artPic && bank.drawPicInBox(artPic, picX, y + 48, 220, 128, 'cover')) {
            draw.strokeRoundRect(picX, y + 48, 220, 128, 10, 2, 0xffffd85a);
            bodyY = y + 186;
          } else if (rewardCardId >= 0) {
            drawCardArt(rewardCardId, x + w * 0.5 - 42, y + 52, 84, 112);
            bodyY = y + 174;
          }
        }
      }
      draw.textWrap(T(body), x + 28, bodyY, w - 56, 15, draw.msgTextColor(false), 6, draw.msgStroke(false), false, 4);
      if (sub) {
        draw.textCenter(T(sub), x + w * 0.5, y + h - 54, 15, draw.isLightThemeBox(false) ? 0xff9e1b14 : accent, draw.msgStroke(false));
      }
      draw.textCenter('點一下繼續', x + w * 0.5, y + h - 26, 12, draw.msgSubColor(false), draw.msgStroke(false));
    },
  };
}

// ===========================================================================
// 7. P2: Themed Remake Map Opening Scrolls (107 激情歲月, 110 開元盛世, 111 清明上河, 112 盛世起航)
// ===========================================================================
interface MapIntroSpec {
  title: string;
  era: string;
  postcard: string;
  lines: string[];
  accent: number;
  bgTop: number;
  bgBot: number;
}

const MAP_INTROS: Record<number, MapIntroSpec> = {
  107: {
    title: '激情歲月',
    era: '火紅年代 · 建設與風雲',
    postcard: 'maps/remake/jiqing-postcard.jpg',
    lines: [
      '歡迎來到《激情歲月》！工分、紅旗、供銷社與街道宣傳站構成獨特時代風貌。',
      '留意公園活動卡與大喇叭廣播，在時代浪潮中穩健積累資產與群眾口碑。',
    ],
    accent: 0xffff6a52,
    bgTop: 0xff5a1814,
    bgBot: 0xff280a08,
  },
  109: {
    title: '山城重慶',
    era: '魔幻 8D · 三層錯層都市',
    postcard: 'maps/remake/chongqing-postcard.jpg',
    lines: [
      '江邊一層、城區二層、山頂三層錯層疊立，搭扶梯、直梯或盤山高架公路穿梭山城！',
      '挑戰麻將館 5 秒聽牌拼手速，品嚐重慶火鍋與夜市小吃，縱橫立體大都會！',
    ],
    accent: 0xffff8c42,
    bgTop: 0xff20264c,
    bgBot: 0xff0d1024,
  },
  110: {
    title: '開元盛世',
    era: '盛唐長安 · 坊市與科舉',
    postcard: 'maps/remake/changan-postcard.jpg',
    lines: [
      '長安一百零八坊車水馬龍！可赴貢院應考科舉奪功名，或在鬥雞場、博戲坊一試手氣。',
      '善用驛站跨坊快行，留神發配所與胡商行情，問鼎大唐首富！',
    ],
    accent: 0xffffd258,
    bgTop: 0xff4c2410,
    bgBot: 0xff1e0e06,
  },
  111: {
    title: '清明上河',
    era: '大宋東京 · 汴河與梁山',
    postcard: 'maps/remake/qingming-postcard.jpg',
    lines: [
      '汴京繁華盛景盡收眼底！既可在城中經營商鋪、赴考貢院，亦可搭汴河漕船前往梁山泊。',
      '挑戰景陽岡打虎、黃泥岡搶生辰綱、相撲擂台與梁山聚義廳，書寫江湖傳奇！',
    ],
    accent: 0xff9ad8a0,
    bgTop: 0xff18382c,
    bgBot: 0xff0a1c16,
  },
  112: {
    title: '盛世起航',
    era: '大明南京 · 寶船下西洋',
    postcard: 'maps/remake/nanjing-postcard.jpg',
    lines: [
      '城區與海上雙圖聯動！前往龍江寶船廠造船出海，撥開五海雲霧、解鎖各海關口。',
      '穿梭各港低買高賣特產、承接行會任務、呈報發現物並累積聲望，滿載榮耀歸返南京！',
    ],
    accent: 0xff6ad8ff,
    bgTop: 0xff102c52,
    bgBot: 0xff08162c,
  },
};

interface CnIntroThemeSpec {
  dir: 'changan' | 'qingming' | 'nanjing';
  title: string;
  sub: string;
  year: number;
  era: string;
  eraSmall: string;
  edgeCol: number;
  subTop: number;
  subBot: number;
  yearCol: number;
  quips: Record<number, string>;
  goal?: { head: string; lines: string[]; go: string };
}

const CN_INTRO_THEMES: Record<number, CnIntroThemeSpec> = {
  110: {
    dir: 'changan',
    title: '開元盛世',
    sub: '長安・公元七三二年',
    year: 732,
    era: '開元',
    eraSmall: '二十年',
    edgeCol: 0xff8a1c12,
    subTop: 0xffa3221a,
    subBot: 0xff6e0f0b,
    yearCol: 0xff9e1b14,
    quips: {
      0: '這身圓領袍還挺合身',
      1: '胡商的酒肆在哪？來杯葡萄酒！',
      2: '忍者裝怎麼變成不良人的衣服了？',
      3: '我的名牌包呢？怎麼變成錢袋了！',
      4: '這年頭種田要交租庸調啊',
      5: '本公主的皇冠……換成步搖了？',
      6: '我的武士刀變成唐橫刀了！',
      7: '這髮髻好重啊',
      8: '喵～長安的魚好便宜',
      9: '走，去曲江看賽龍舟！',
      10: '手機呢？怎麼變成算籌了？',
      11: '我的金幣全換成開元通寶了？',
    },
  },
  111: {
    dir: 'qingming',
    title: '清明上河',
    sub: '汴京・宣和二年（公元一一二〇年）',
    year: 1120,
    era: '宣和',
    eraSmall: '二年',
    edgeCol: 0xff1f4a48,
    subTop: 0xff1f4a48,
    subBot: 0xff0f2a28,
    yearCol: 0xff1f4a48,
    quips: {
      0: '換上斗笠，俺也是梁山好漢了！',
      1: '市舶司在哪？我的香料要報關！',
      2: '時遷兄，飛簷走壁我也會！',
      3: '樊樓的酒菜，給我全上一遍！',
      4: '這年頭還要還青苗錢啊',
      5: '本公主要去金明池看龍舟爭標！',
      6: '我要上景陽岡會一會那隻大蟲',
      7: '虹橋上人好多，尾巴要被踩到了！',
      8: '喵～汴河的魚好肥',
      9: '走，去瓦子看雜劇！',
      10: '手機呢？怎麼變成一疊交子了？',
      11: '我的金幣全換成宣和通寶了？',
    },
  },
  112: {
    dir: 'nanjing',
    title: '盛世起航',
    sub: '南京・永樂三年（公元一四〇五年）',
    year: 1405,
    era: '永樂',
    eraSmall: '三年',
    edgeCol: 0xff1c4470,
    subTop: 0xff1c4470,
    subBot: 0xff0c2340,
    yearCol: 0xff1c4470,
    goal: {
      head: '大航海時代，開始了！',
      go: '揚帆出海',
      lines: [
        '從南洋的海上啟航，到港口買進特產，運到別的港口賣個好價錢',
        '宴請沿岸村民找發現物、接行會的任務，累積聲望',
        `到過最遠的${SS_PORTS[SS_FAR_PORT].name}，帶著 ${SS_HOME_REP} 聲望、${SS_HOME_WEALTH / 10000} 萬總資產和 ${SS_HOME_KINDS} 種特產，第一個回到南京的人獲勝`,
      ],
    },
    quips: {
      0: '我的牛仔帽怎麼變成烏紗帽了？',
      1: '下西洋？我老家就在那邊啊！',
      2: '這身飛魚服，比忍者裝帥多了',
      3: '雲錦、青花瓷，全給我裝上船！',
      4: '種田不如跑船，俺也要出海！',
      5: '本公主要坐最大的那艘寶船',
      6: '我的武士刀變成雁翎刀了！',
      7: '秦淮河的花燈好漂亮啊',
      8: '喵～船上有魚吃嗎？',
      9: '走，去秦淮河坐畫舫！',
      10: '手機導航沒了，只剩一個羅盤？',
      11: '我的金幣全換成永樂通寶了？',
    },
  },
};

export function createMapIntroModal(mapId: number, resolve: () => void, game?: Game | null): ModalView | null {
  // Upstream Android 1.4.2 animated time-travel cutscene (cn-intro.ts + cn-intro.css) for 110/111/112/113!
  const cnTheme = CN_INTRO_THEMES[mapId === 113 ? 112 : mapId];
  if (cnTheme) {
    const vortexPath = host.pak_exists(`maps/remake/${cnTheme.dir}/intro/vortex.png`)
      ? `maps/remake/${cnTheme.dir}/intro/vortex.png`
      : `maps/remake/${cnTheme.dir}/intro/vortex.jpg`;
    const cityPath = `maps/remake/${cnTheme.dir}/intro/city.jpg`;
    bank.pic(vortexPath, true);
    bank.pic(cityPath, true);

    const players = (game?.players.filter(p => !p.bankrupt) ?? []).slice(0, 8);
    const goalLines = [...(cnTheme.goal?.lines ?? [])];
    if (cnTheme.dir === 'nanjing' && goalLines.length && game) {
      const mins = Math.round((game.settings.realtime?.length ?? 0) / 60_000);
      const last = goalLines.length - 1;
      if (mins) goalLines[last] = `對局 ${mins} 分鐘：時間到了，總資產最多的人獲勝`;
      else if (game.players.length === 1) goalLines[last] = goalLines[last].replace('第一個回到南京的人獲勝', '回到南京就獲勝');
    }

    const t0 = host.now();
    const hasGoal = !!cnTheme.goal;
    const GOAL_AT = 7600;
    const END_AT = hasGoal ? 16500 : 8800;
    let jumpedToGoalAt = -1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      audio.ui('yes');
      resolve();
    };
    const effectiveMs = (nowMs: number) => (jumpedToGoalAt >= 0 ? GOAL_AT + (nowMs - jumpedToGoalAt) : nowMs - t0);

    return {
      blocksBoard: true,
      opaqueFullScreen: false,
      update(_dt, nowMs) {
        const el = effectiveMs(nowMs);
        if (el >= END_AT) {
          finish();
          return;
        }
        if (nowMs - t0 < 220) {
          if (input.tapped) input.consumeTap();
          return;
        }
        const acted = input.confirm || input.cancel || input.tapped;
        if (!acted) return;
        if (input.tapped) input.consumeTap();
        // Shengshi: tap before goal card jumps straight to goal card (so voyage rules aren't skipped accidentally!)
        if (hasGoal && el < GOAL_AT) {
          jumpedToGoalAt = nowMs;
          audio.ui('click');
          return;
        }
        if (jumpedToGoalAt >= 0 && nowMs - jumpedToGoalAt < 350) return;
        finish();
      },
      render(nowMs) {
        const el = effectiveMs(nowMs);
        const cx = SCREEN_W * 0.5;
        const cy = SCREEN_H * 0.5;

        // Phase 0-1: Spreading ink-wash darkness over today's board
        const inkAlpha =
          el < 4400
            ? Math.min(238, Math.round(clamp(el / 1200, 0, 1) * 238))
            : Math.max(210, 238 - Math.round(clamp((el - 4400) / 800, 0, 1) * 28));
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(inkAlpha, 16, 13, 10));

        // Phase 1-3: Spinning ink-wash vortex (0.5s .. 5.2s)
        if (el >= 450 && el < 5500) {
          const vIn = clamp((el - 450) / 1100, 0, 1);
          const vOut = el > 4300 ? clamp((el - 4300) / 900, 0, 1) : 0;
          const vScale = (0.28 + 0.72 * (1 - Math.pow(1 - vIn, 3))) * (1 + vOut * 1.4);
          const vAlpha = Math.round(clamp(vIn * 2.2, 0, 1) * (1 - vOut) * 235);
          const vTex = bank.pic(vortexPath, false);
          if (vTex && vAlpha > 4) {
            const r = 260 * vScale;
            const ang = (el / 2600) * Math.PI * 2;
            const c = Math.cos(ang) * r;
            const s = Math.sin(ang) * r;
            draw.quad4v(
              vTex.id,
              cx - c + s, cy - s - c,
              cx + c + s, cy + s - c,
              cx - c - s, cy - s + c,
              cx + c - s, cy + s + c,
              0, 0, 1, 1,
              argb(vAlpha, 255, 255, 255),
              false,
            );
          }
        }

        // Phase 2: Round silk fans (團扇) orbiting the whirl with player portraits & Tang/Song/Ming quips (1.4s..4.7s)
        if (el >= 1350 && el < 5100 && players.length > 0) {
          const fanOut = el > 4250 ? clamp((el - 4250) / 650, 0, 1) : 0;
          const fanAlpha = Math.round((1 - fanOut) * 255);
          if (fanAlpha > 6) {
            const rx = players.length <= 4 ? 268 : 318;
            const ry = players.length <= 4 ? 148 : 168;
            for (let i = 0; i < players.length; i++) {
              const p = players[i];
              const u = clamp((el - 1350 - i * 240) / 560, 0, 1);
              if (u <= 0.01) continue;
              const sp = popEase(el - 1350 - i * 240, 520);
              const ang = (i / Math.max(1, players.length)) * Math.PI * 2 - Math.PI * 0.5;
              const fx = cx + Math.cos(ang) * rx * sp;
              const fy = cy + Math.sin(ang) * ry * sp - 10;
              // Wooden fan handle
              draw.roundRect(fx - 3.5, fy + 26, 7, 30, 3.5, argb(fanAlpha, 146, 98, 42));
              // Gold outer ring + era-colored silk rim + circular character portrait
              draw.circle(fx, fy, 36, argb(fanAlpha, 224, 178, 74));
              draw.circlePortrait(p.character, fx, fy, 33, argb(fanAlpha, (cnTheme.edgeCol >> 16) & 255, (cnTheme.edgeCol >> 8) & 255, cnTheme.edgeCol & 255), 0xfffffaf0);
              // Character name above fan
              draw.textCenter(T(game!.name(p.id)), fx, fy - 52, 12, argb(fanAlpha, 255, 233, 168), 1, false);
              // Humorous era quip card below fan handle
              const quip = T(cnTheme.quips[p.character] ?? '這是哪一年？');
              const qw = Math.min(206, Math.max(122, texts.measure(quip, 12, 0, false) + 18));
              const qx = Math.max(12, Math.min(SCREEN_W - qw - 12, Math.round(fx - qw * 0.5)));
              const qy = Math.min(SCREEN_H - 46, Math.round(fy + 52));
              draw.roundRect(qx - 2, qy - 2, qw + 4, 24, 10, argb(fanAlpha, 224, 178, 74));
              draw.roundRect(qx, qy, qw, 20, 8, argb(fanAlpha, (cnTheme.edgeCol >> 16) & 255, (cnTheme.edgeCol >> 8) & 255, cnTheme.edgeCol & 255));
              draw.roundRect(qx + 1.5, qy + 1.5, qw - 3, 17, 6.5, argb(fanAlpha, 255, 250, 240));
              draw.textFit(quip, qx + 6, qy + 3, qw - 12, 12, argb(fanAlpha, 58, 26, 10), 0, 'center', false);
            }
          }
        }

        // Phase 3-5: City painting scroll unrolling between two golden-capped wooden rollers (4.4s+)
        if (el >= 4350) {
          const unrollU = clamp((el - 4350) / 1250, 0, 1);
          const unrollEase = 1 - Math.pow(1 - unrollU, 3);
          const fullW = 796;
          const fullH = 460;
          const sx0 = Math.round(cx - fullW * 0.5);
          const sy0 = Math.round(cy - fullH * 0.5);
          const curHalf = Math.max(12, Math.round(fullW * 0.5 * unrollEase));
          const clipX = Math.round(cx - curHalf);
          const clipW = curHalf * 2;

          // Unrolling painting + top/bottom silk mounting borders
          draw.pushClip(clipX, sy0 - 12, clipW, fullH + 24);
          draw.rect(sx0, sy0 - 8, fullW, fullH + 16, cnTheme.edgeCol);
          draw.rect(sx0, sy0, fullW, fullH, 0xfff3e6c8);
          bank.drawPicInBox(cityPath, sx0, sy0, fullW, fullH, 'cover');
          // Subtle readability vignette once goal card appears
          if (hasGoal && el >= GOAL_AT) {
            const gU = clamp((el - GOAL_AT) / 400, 0, 1);
            draw.rect(sx0, sy0, fullW, fullH, argb(Math.round(gU * 115), 8, 20, 42));
          }
          draw.popClip();

          // Left & right golden-capped wooden scroll rollers (ci-rod l / r)
          const rodW = 18;
          for (const rx of [clipX - rodW * 0.5, clipX + clipW - rodW * 0.5]) {
            draw.roundRect(rx, sy0 - 14, rodW, fullH + 28, 8, 0xff5a2e12);
            draw.roundRect(rx + 4, sy0 - 12, 6, fullH + 24, 3, 0xff9a6230);
            // Top & bottom gilded finials
            draw.roundRect(rx - 3, sy0 - 20, rodW + 6, 13, 5, 0xffd8a436);
            draw.roundRect(rx - 3, sy0 + fullH + 7, rodW + 6, 13, 5, 0xffd8a436);
          }

          // Phase 4: Calligraphic golden title + era plaque (5.4s+)
          if (el >= 5300) {
            const tPop = popEase(el - 5300, 520);
            const goalSlide = hasGoal && el >= GOAL_AT ? clamp((el - GOAL_AT) / 420, 0, 1) : 0;
            const titleY = Math.round((cy - 72) * (1 - goalSlide) + 66 * goalSlide - (1 - tPop) * 20);
            const titlePx = goalSlide > 0.5 ? 26 : 36;
            const titleLabel = T(cnTheme.title).split('').join(' ');
            // Soft golden halo behind title
            draw.softGlowCircle(cx, titleY + 20, goalSlide > 0.5 ? 110 : 170, 0xffb43c, Math.round(135 * Math.min(1, tPop)), true);
            draw.textCenter(titleLabel, cx, titleY, titlePx, 0xfffff3c0, 2, false);

            if (goalSlide < 0.65) {
              const subTxt = T(cnTheme.sub);
              const subW = Math.max(230, texts.measure(subTxt, 15, 1, false) + 38);
              const subY = titleY + 52;
              draw.roundRect(cx - subW * 0.5 - 2, subY - 2, subW + 4, 34, 8, 0xfff0c860);
              draw.roundRectGradV(cx - subW * 0.5, subY, subW, 30, 6, cnTheme.subTop, cnTheme.subBot);
              draw.textCenter(subTxt, cx, subY + 6, 15, 0xfffff1c8, 1, false);
            }
          }
        }

        // Top-right hanging bamboo-slip year counter (rolls back 2026 -> 732 / 1120 / 1405!)
        {
          const rollU = clamp((el - 600) / 3600, 0, 1);
          const curYear = Math.round(2026 - (2026 - cnTheme.year) * (1 - Math.pow(1 - rollU, 2.2)));
          const arrived = rollU >= 0.99;
          const shakeX = el >= 600 && el < 4350 ? Math.sin(nowMs * 0.08) * 1.6 : 0;
          const bx = SCREEN_W - 108 + shakeX;
          const by = 14;
          draw.roundRect(bx - 2, by - 2, 94, 72, 8, 0xff7a5a20);
          draw.roundRectGradV(bx, by, 90, 68, 6, 0xfff6e7bd, 0xffe4cb8e);
          if (arrived) {
            draw.textCenter(T(cnTheme.era), bx + 45, by + 10, 20, cnTheme.yearCol, 0, false);
            draw.textCenter(T(cnTheme.eraSmall), bx + 45, by + 40, 15, 0xff5a4020, 0, false);
          } else {
            draw.textCenter('公元', bx + 45, by + 6, 12, 0xff5a4020, 0);
            draw.textCenter(String(curYear), bx + 45, by + 23, 20, cnTheme.yearCol, 0, false);
            draw.textCenter('年', bx + 45, by + 48, 12, 0xff5a4020, 0);
          }
        }

        // Phase 5 (Shengshi 112/113): 「大航海時代，開始了！」 voyage goal card (cn-intro.css:127-136)
        if (hasGoal && el >= GOAL_AT && cnTheme.goal) {
          const gPop = popEase(el - GOAL_AT, 420);
          const gw = 640;
          const gh = 278;
          const gx = Math.round(cx - gw * 0.5);
          const gy = Math.round(cy - gh * 0.5 + 34 + (1 - gPop) * 24);
          draw.roundRect(gx - 4, gy - 4, gw + 8, gh + 8, 18, 0xff08182c);
          draw.roundRect(gx - 2, gy - 2, gw + 4, gh + 4, 16, 0xffe0b24a);
          draw.roundRectGradV(gx, gy, gw, gh, 14, argb(246, 16, 44, 82), argb(248, 8, 24, 48));
          draw.textCenter(T(cnTheme.goal.head), cx, gy + 18, 26, 0xffffd76a, 1, false);
          for (let i = 0; i < goalLines.length; i++) {
            const ly = gy + 68 + i * 48;
            draw.circle(gx + 34, ly + 11, 11, 0xffffd76a);
            draw.textCenter(String(i + 1), gx + 34, ly + 3, 12, 0xff0c2340, 0, false);
            draw.textWrap(T(goalLines[i]), gx + 54, ly, gw - 74, 15, 0xfffff1c8, 4, 0, false, 2);
          }
          draw.candyButton(cx - 96, gy + gh - 52, 192, 38, T(cnTheme.goal.go), 'gold', { focused: true, px: 15 });
        } else {
          draw.textCenter('點一下跳過', SCREEN_W - 84, SCREEN_H - 28, 12, argb(200, 255, 255, 255), 1);
        }
      },
    };
  }

  const spec = MAP_INTROS[mapId];
  if (!spec) return null;
  const postcardPath = getPlayableMaps().find(m => m.id === mapId)?.postcardPath ?? spec.postcard;
  bank.pic(postcardPath, false);
  const t0 = host.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    audio.ui('yes');
    resolve();
  };
  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 5500 || (nowMs - t0 >= 220 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      const pop = popEase(nowMs - t0, 220);
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(165 * Math.min(1, pop)), 6, 10, 22));
      const w = 680;
      const h = 384;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5) + Math.round((1 - pop) * 18);
      draw.roundRectGradV(x, y, w, h, 22, spec.bgTop, spec.bgBot);
      draw.strokeRoundRect(x, y, w, h, 22, 3.5, spec.accent);
      draw.strokeRoundRect(x + 8, y + 8, w - 16, h - 16, 16, 1.2, argb(130, 255, 236, 175));
      draw.ribbon(x + w * 0.5, y + 6, 240, 38, spec.title);

      // Postcard banner
      const px = x + 36;
      const py = y + 54;
      const pw = w - 72;
      const ph = 152;
      if (bank.drawPicInBox(postcardPath, px, py, pw, ph, 'cover')) {
        draw.strokeRoundRect(px, py, pw, ph, 10, 2, spec.accent);
      }
      draw.roundRect(px + 12, py + ph - 32, 220, 24, 12, argb(200, 10, 14, 28));
      draw.text(T(spec.era), px + 24, py + ph - 27, 12, spec.accent, 0);

      // Intro body lines
      draw.textWrap(T(spec.lines.join('\n')), x + 38, y + 220, w - 76, 15, 0xfff8f2e4, 7, 1, true, 4);
      draw.candyButton(x + w * 0.5 - 96, y + h - 54, 192, 38, '開始征程', 'gold', { focused: true, px: 15 });
    },
  };
}

// ===========================================================================
// 8. 重慶 麻將館 5 秒聽牌小遊戲 (`cq-mahjong`, exact upstream screens/cq-mahjong.ts)
// ===========================================================================
const MJ_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

/** Crisp 3D ivory-and-jade Mahjong tile renderer (prefers PAK art if present, else clean vector tile). */
export function drawMahjongTile(
  x: number,
  y: number,
  w: number,
  h: number,
  id: string,
  opts: { focused?: boolean; picked?: boolean } = {},
) {
  // Soft drop shadow + 3D jade backing lip
  draw.roundRect(x, y + 3, w, h, 8, argb(115, 0, 0, 0));
  draw.roundRect(x, y + 2, w, h, 8, opts.picked ? 0xff168a44 : 0xff1d6c46);
  // Crisp ivory tile face
  draw.roundRect(x, y, w, h - 3, 8, opts.picked ? 0xfffff8d6 : 0xfffffcf2);
  draw.strokeRoundRect(
    x,
    y,
    w,
    h - 3,
    8,
    opts.focused ? 2.6 : opts.picked ? 2.2 : 1.3,
    opts.focused ? 0xffffe64a : opts.picked ? 0xff28c868 : 0xffc8bfa8,
  );

  if (bank.drawPicInBox(`maps/remake/mahjong/${id}.png`, x + 3, y + 3, w - 6, h - 9, 'contain')) {
    return;
  }

  const suit = id[0];
  const num = Math.max(1, Math.min(9, Number(id.slice(1)) || 1));
  const cx = x + w * 0.5;
  const fh = h - 4;

  if (suit === 'm') {
    // 萬子: bold charcoal/blue numeral on top + vivid crimson 萬 below
    const numPx = w >= 50 ? 20 : 15;
    const suitPx = w >= 50 ? 20 : 15;
    draw.textCenter(MJ_CN[num], cx, Math.round(y + fh * 0.12), numPx, 0xff1a2a54, 0);
    draw.textCenter('萬', cx, Math.round(y + fh * 0.52), suitPx, 0xffc81c24, 0);
  } else if (suit === 's') {
    // 條子 (索子): emerald bamboo numeral + crisp bamboo stalks graphic
    const topPx = w >= 50 ? 15 : 12;
    draw.textCenter(`${num}條`, cx, Math.round(y + 4), topPx, num === 1 ? 0xffc81c24 : 0xff147a38, 0);
    const cols = num <= 3 ? num : num <= 6 ? 3 : 3;
    const rows = Math.ceil(num / cols);
    const areaY = y + (w >= 50 ? 26 : 21);
    const areaH = fh - (w >= 50 ? 31 : 25);
    const cellW = (w - 14) / Math.max(1, cols);
    const cellH = areaH / Math.max(1, rows);
    for (let i = 0; i < num; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const bx = x + 7 + c * cellW + cellW * 0.5;
      const by = areaY + r * cellH + cellH * 0.5;
      const bw = Math.max(3.5, Math.min(6, cellW * 0.42));
      const bh = Math.max(6, cellH * 0.72);
      const bCol = num === 1 ? 0xffc81c24 : (i % 3 === 1 && num >= 5 ? 0xffc81c24 : 0xff1a8840);
      draw.roundRect(bx - bw * 0.5, by - bh * 0.5, bw, bh, bw * 0.45, bCol);
    }
  } else {
    // 筒子: royal-blue / crimson / emerald concentric dot patterns
    const topPx = w >= 50 ? 15 : 12;
    draw.textCenter(`${num}筒`, cx, Math.round(y + 4), topPx, 0xff1a4898, 0);
    const cols = num === 1 ? 1 : num <= 4 ? 2 : 3;
    const rows = Math.ceil(num / cols);
    const areaY = y + (w >= 50 ? 26 : 21);
    const areaH = fh - (w >= 50 ? 31 : 25);
    const cellW = (w - 14) / Math.max(1, cols);
    const cellH = areaH / Math.max(1, rows);
    const rad = num === 1 ? Math.min(w * 0.28, areaH * 0.38) : Math.max(3.2, Math.min(cellW, cellH) * 0.36);
    for (let i = 0; i < num; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const px = x + 7 + c * cellW + cellW * 0.5;
      const py = areaY + r * cellH + cellH * 0.5;
      const ringCol = num === 1 || i % 3 === 0 ? 0xffc81c24 : i % 3 === 1 ? 0xff1852a8 : 0xff16823e;
      draw.circle(px, py, rad, ringCol);
      draw.circle(px, py, rad * 0.48, 0xfffffcf2);
      draw.circle(px, py, rad * 0.24, ringCol);
    }
  }

  if (opts.picked) {
    draw.circle(x + w - 9, y + 9, 8.5, 0xffffffff);
    draw.circle(x + w - 9, y + 9, 7, 0xff1ba854);
    draw.textCenter('✓', x + w - 9, y + 2, 12, 0xffffffff, 0, false);
  }
}

export interface CqMahjongAsk {
  t: 'cq-mahjong';
  p: number;
  level: number;
  name: string;
  hand: string[];
  choices: string[];
  many: boolean;
  seconds: number;
}

export function createCqMahjongModal(
  _game: Game,
  ask: CqMahjongAsk,
  resolve: (picked: number[]) => void,
): ModalView {
  for (const id of [...ask.hand, ...ask.choices]) {
    bank.pic(`maps/remake/mahjong/${id}.png`, false);
  }
  const picked = new Set<number>();
  let cursor = 0;
  let okFocused = false;
  let done = false;
  let finishAt = 0;
  const t0 = host.now();
  const durMs = Math.max(1500, (ask.seconds || 5) * 1000);

  const commit = () => {
    if (done) return;
    done = true;
    finishAt = host.now() + 220;
  };

  const w = 668;
  const h = 368;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);

  const choiceN = Math.min(8, ask.choices.length);
  const cw = 64;
  const ch = 88;
  const cGap = 10;
  const cx0 = x + Math.round((w - (choiceN * cw + Math.max(0, choiceN - 1) * cGap)) * 0.5);
  const cy = y + 188;

  const okW = 132;
  const okH = 38;
  const okX = x + w - okW - 24;
  const okY = y + h - 54;

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (done) {
        if (nowMs >= finishAt) {
          resolve([...picked].sort((a, b) => a - b));
        }
        return;
      }
      if (nowMs - t0 >= durMs) {
        audio.ui('no');
        commit();
        return;
      }
      if (ask.many && (input.down || input.up)) {
        okFocused = !okFocused;
        audio.ui('hover');
      } else if (input.left) {
        okFocused = false;
        cursor = (cursor - 1 + choiceN) % Math.max(1, choiceN);
        audio.ui('hover');
      } else if (input.right) {
        okFocused = false;
        cursor = (cursor + 1) % Math.max(1, choiceN);
        audio.ui('hover');
      } else if (input.confirm) {
        if (ask.many && okFocused) {
          audio.ui('yes');
          commit();
          return;
        }
        audio.ui('click');
        if (!ask.many) {
          picked.add(cursor);
          commit();
        } else {
          if (picked.has(cursor)) picked.delete(cursor);
          else picked.add(cursor);
        }
        return;
      } else if (ask.many && (input.btnPressed(BTN.START) || input.btnPressed(BTN.SQUARE))) {
        audio.ui('yes');
        commit();
        return;
      }

      // Touch candidate tiles
      for (let i = 0; i < choiceN; i++) {
        const tx = cx0 + i * (cw + cGap);
        if (input.hitTap(tx, cy, cw, ch)) {
          input.consumeTap();
          cursor = i;
          audio.ui('click');
          if (!ask.many) {
            picked.add(i);
            commit();
          } else {
            if (picked.has(i)) picked.delete(i);
            else picked.add(i);
          }
          return;
        }
      }
      if (ask.many && input.hitTap(okX, okY, okW, okH)) {
        input.consumeTap();
        audio.ui('yes');
        commit();
      }
    },
    render(nowMs) {
      // 1:1 Android 1.4.2 cq-mahjong.css: Green Felt Table with Cream + Sichuan Crimson Double Border!
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(145, 4, 18, 10));
      draw.roundRect(x - 8, y - 8, w + 16, h + 16, 26, 0xffb8322a);
      draw.roundRect(x - 4, y - 4, w + 8, h + 8, 24, 0xfff4e3b0);
      draw.roundRectGradV(x, y, w, h, 22, 0xff2f8f5a, 0xff11502e);

      draw.textCenter(`${T(ask.name)}麻將館・${ask.level}級`, x + w * 0.5, y + 14, 22, 0xffffffff, 1);

      const hint = ask.many ? '聽哪幾張？全部點選後按「確定」' : '再摸哪一張能胡？請直接點選聽牌';
      const hintW = Math.min(w - 60, Math.max(240, texts.measure(hint, 14, 0) + 34));
      draw.roundRect(x + (w - hintW) * 0.5, y + 44, hintW, 24, 12, argb(46, 255, 255, 255));
      draw.textCenter(hint, x + w * 0.5, y + 48, 14, 0xfffff2c0, 0);

      // Top 13-tile hand
      const handN = Math.min(13, ask.hand.length);
      const hw = 44;
      const hh = 64;
      const hGap = 3;
      const hx0 = x + Math.round((w - (handN * hw + Math.max(0, handN - 1) * hGap)) * 0.5);
      const hy = y + 82;
      draw.innerBox(x + 18, hy - 8, w - 36, hh + 16, { r: 12, bg: argb(95, 6, 28, 18), border: argb(85, 255, 240, 180) });
      for (let i = 0; i < handN; i++) {
        drawMahjongTile(hx0 + i * (hw + hGap), hy, hw, hh, ask.hand[i]);
      }

      // 8 interactive candidate tiles (.cqm-pick translucent felt slots + golden selected glow!)
      for (let i = 0; i < choiceN; i++) {
        const tx = cx0 + i * (cw + cGap);
        const sel = picked.has(i);
        const foc = i === cursor;
        draw.roundRect(
          tx - 4,
          cy - 4 - (sel ? 6 : 0),
          cw + 8,
          ch + 8,
          12,
          sel ? argb(95, 255, 225, 90) : argb(34, 255, 255, 255),
        );
        draw.strokeRoundRect(
          tx - 4,
          cy - 4 - (sel ? 6 : 0),
          cw + 8,
          ch + 8,
          12,
          sel || foc ? 2.6 : 1.6,
          sel ? 0xffffe14a : foc ? 0xffffffff : argb(140, 255, 255, 255),
        );
        drawMahjongTile(tx, cy - (sel ? 6 : 0), cw, ch, ask.choices[i], { focused: foc, picked: sel });
      }

      // Bottom 5-second countdown bar + crimson 「確定」 button (.cqm-time + .cqm-ok)
      const rem = Math.max(0, 1 - (nowMs - t0) / durMs);
      const low = rem < 0.35;
      const barX = x + 24;
      const barY = y + h - 40;
      const barW = ask.many ? okX - barX - 18 : w - 48;
      const barH = 16;
      draw.roundRect(barX, barY, barW, barH, 8, argb(110, 0, 0, 0));
      const fillW = Math.round((barW - 4) * rem);
      if (fillW > 2) {
        draw.roundRect(barX + 2, barY + 2, fillW, barH - 4, 6, low ? 0xffff5a4a : 0xffffe14a);
      }
      const secTxt = `${Math.max(0, (durMs - (nowMs - t0)) / 1000).toFixed(1)}s`;
      draw.textRight(secTxt, barX + barW - 4, barY - 18, 12, low ? 0xffff8888 : 0xfffff29a, 1, false);

      if (ask.many) {
        if (okFocused) draw.roundRect(okX - 3, okY - 3, okW + 6, okH + 6, 15, 0xffffe14a);
        draw.roundRect(okX, okY, okW, okH, 12, 0xffffffff);
        draw.roundRect(okX + 2.5, okY + 2.5, okW - 5, okH - 5, 10, picked.size > 0 || okFocused ? 0xffb8322a : 0xff7a423e);
        draw.textCenter('確定', okX + okW * 0.5, okY + 9, 18, 0xffffffff, 0);
      }
    },
  };
}
