/**
 * Complete 960x544 Interactive Modal & Overlay Suite for PS Vita:
 * - All core Ask handlers: yesno, facility-type, choose (cards/tools/forks/magic/events),
 *   bank (ATM + Counter + Special Finance), shop (buy/sell cards & tools),
 *   stock-market (12-stock + 60-stock Tycoon nationwide market with 60-day sparkline & leverage),
 *   lottery (1..36 6x6 grid), black-market, wheel, slot-machine, playable mini-games (6/7/8),
 *   pick-player, travel (Shinkansen / Airport), amount, plus remake special asks.
 * - Illustrated News & Fate newspaper/card boards (Panel#66 + Data#441..516), Monthly Report,
 *   Player & Property Ledger, Pause / Save-Load Menu, and Game Over Victory Rankings.
 */
import {
  argb,
  ASK_TAP_GUARD_MS,
  bank,
  brighten,
  BTN,
  draw,
  input,
  popEase,
  rgb,
  SCREEN_H,
  SCREEN_W,
  sessionTimer,
  T,
  texts,
} from './bridge';
import { audio, boardVoice, Sfx, Theme } from './audio';
import { createSsDockModal } from './shengshi_ui';
import type { SsDockAsk } from '../../upstream/game/src/core/shengshi-voyage';
import { getMapList, loadMapArt, mapNameOf } from './maps';
import { CQ_FAC_NAMES, CQ_MAP } from '../../upstream/game/src/core/chongqing';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { day, daysBetween, format, month, year } from '../../upstream/game/src/core/date';
import type { Game } from '../../upstream/game/src/core/game';
import { cardDef, cardName, cardPrice, HAND_LIMIT, handRoom, handSlots, handStacks, stackOf } from '../../upstream/game/src/core/modules/cards';
import { MAX_HELD, sellPrice, toolDef, toolIcon, TOOLS, TYCOON_TOOLS } from '../../upstream/game/src/core/modules/tools';
import { CHANGAN_MAP } from '../../upstream/game/src/core/changan';
import { QINGMING_MAP } from '../../upstream/game/src/core/qingming';
import { OBJECT_NAMES } from '../../upstream/game/src/core/modules/objects';
import { SLOT_FRAME_MS } from '../../upstream/game/src/core/modules/slot-machine';
import { WHEEL_FRAME_MS, WHEEL_HOLD_FRAMES, WHEEL_TEXT } from '../../upstream/game/src/core/modules/wheel';
import { formatPrice, LEVERAGE, Trend, trendOf, type Stock } from '../../upstream/game/src/core/modules/stocks';
import type { Answer, Ask, Option, TravelOption } from '../../upstream/game/src/core/types';
import { autoAnswer, CITY_NAMES, type World } from '../../upstream/game/src/core/world';

export const fmtInt = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  const iv = Math.trunc(n);
  const neg = iv < 0 ? '-' : '';
  return neg + String(Math.abs(iv)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

let currencyWen = false;
export function setCurrencyWen(on: boolean) {
  currencyWen = on;
}
export function isCurrencyWen(): boolean {
  return currencyWen;
}
export const money = (n: number): string => (currencyWen ? `${fmtInt(n)} 文` : `$${fmtInt(n)}`);

export function drawPortrait(charId: number, x: number, y: number, w: number, h: number, expr = 0) {
  const ch = CHARACTERS[charId];
  const col = ch?.color ?? 0x4a78b8;
  if (expr <= 0) {
    draw.roundedPortrait(charId, x, y, w, h, rgb(col, 255));
    return;
  }
  draw.roundRect(x + 2, y + 2, w - 4, h - 4, 8, 0xffffffff);
  const facePath = `maps/remake/faces/${charId}-${Math.max(0, Math.min(7, expr))}.png`;
  if (!bank.drawPicInBox(facePath, x + 3, y + 3, w - 6, h - 6, 'contain')) {
    draw.roundedPortrait(charId, x, y, w, h, rgb(col, 255));
    return;
  }
  draw.roundedCutout(x, y, w, h, rgb(col, 255));
}

export function drawCardArt(cardId: number, x: number, y: number, w: number, h: number) {
  // Clamp bevel box to the natural ~0.65 trading-card aspect ratio so wider slots never show gray sidebars
  const cw = Math.min(w, Math.round(h * 0.67));
  const cx = x + Math.round((w - cw) * 0.5);
  draw.roundRect(cx, y + 1, cw, h, 6, argb(72, 12, 16, 36));
  if (!bank.drawSpriteInBox('Data', 570 + cardId, 0, cx + 1, y + 1, cw - 2, h - 2)) {
    const p = `maps/remake/cards/${String(570 + cardId).padStart(4, '0')}.png`;
    if (!bank.drawPicInBox(p, cx + 1, y + 1, cw - 2, h - 2, 'contain')) {
      const def = cardDef(cardId);
      draw.roundRect(cx + 1, y + 1, cw - 2, h - 2, 6, 0xfff5e4bc);
      draw.textCenter(def?.name.slice(0, 2) ?? '卡', cx + cw * 0.5, y + h * 0.5 - 8, 15, 0xff5a2d00, 0);
    }
  }
}

export function drawToolArt(toolId: number, x: number, y: number, w: number, h: number) {
  // Upstream floats raw transparent tool artwork cleanly with soft shadow (no opaque white square box!)
  const ic = toolIcon(toolId);
  const pad = Math.max(1, Math.round(Math.min(w, h) * 0.04));
  if (!bank.drawSpriteInBox(ic.archive, ic.id, ic.frame ?? 0, x + pad, y + pad, w - pad * 2, h - pad * 2)) {
    if (ic.archive === 'Data') {
      const p = `maps/remake/tools/${String(ic.id).padStart(4, '0')}.png`;
      if (!bank.drawPicInBox(p, x + pad, y + pad, w - pad * 2, h - pad * 2, 'contain')) {
        const def = toolDef(toolId);
        draw.roundRect(x + 1, y + 1, w - 2, h - 2, 8, argb(190, 224, 238, 255));
        draw.textCenter(def?.name.slice(0, 2) ?? '具', x + w * 0.5, y + h * 0.5 - 8, 15, 0xff1e4088, 0);
      }
    }
  }
}

export interface ModalView {
  blocksBoard: boolean;
  /** When true (full-screen letterbox cinematics), skips rendering hidden board & HUD behind it for locked 60 FPS! */
  opaqueFullScreen?: boolean;
  /** Optional camera vertical focus fraction (0..1) while open (upstream hud.ts onModal lifts actor above ask boxes). */
  focusY?: number;
  /** Optional cleanup hook invoked automatically on close OR autopilot/realtime abort (e.g., pop pushed BGM/loops). */
  onDispose?: () => void;
  update(dtMs: number, nowMs: number): void;
  render(nowMs: number): void;
}

const STAGE_W = 733;

function drawBackdrop(alpha = 115) {
  draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(alpha, 10, 22, 64));
}

// ---------------------------------------------------------------------------
// 1. Yes / No Modal (Exact upstream .msg + .ribbon + green .yes / red .no over Map Stage!)
// ---------------------------------------------------------------------------
export function createYesNoModal(
  game: Game,
  ask: Extract<Ask, { t: 'yesno' }>,
  resolve: (ans: boolean) => void,
): ModalView {
  let sel = 0; // 0 = Yes, 1 = No
  const pl = game.players[ask.p];
  const ch = CHARACTERS[pl?.character ?? 0];
  audio.speakLine(pl?.character, ask.text);

  // Exact Android 1.4.2 compact .msg.ask:has(.choices.yesno) (max-width:360px, tighter height so map & lot stay clear!)
  const hasPriceInText = ask.text.includes('費用') || ask.text.includes('费用') || ask.text.includes('$');
  const showPricePill = ask.price !== undefined && !hasPriceInText;
  const w = 348;
  const h = showPricePill ? 162 : 146;
  const bx = Math.round((STAGE_W - w) * 0.5);
  const by = 46 + Math.round((SCREEN_H - 46) * 0.58 - h * 0.5);
  const btnY = by + h - 50;
  const openAt = performance.now();

  return {
    blocksBoard: true,
    focusY: 0.27,
    update(_dt, nowMs) {
      if (input.left || input.right) {
        sel = 1 - sel;
        audio.ui('hover');
      }
      // Upstream Android 1.4.2 ASK_TAP_GUARD_MS = 350ms: ignore accidental double-taps on newly opened asks!
      if (nowMs - openAt < ASK_TAP_GUARD_MS) {
        if (input.tapped) input.consumeTap();
        return;
      }
      if (input.confirm) {
        audio.ui(sel === 0 ? 'yes' : 'no');
        resolve(sel === 0);
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(false);
        return;
      }
      if (input.hitTap(bx + 32, btnY, 132, 36)) {
        input.consumeTap();
        audio.ui('yes');
        resolve(true);
      } else if (input.hitTap(bx + w - 164, btnY, 132, 36)) {
        input.consumeTap();
        audio.ui('no');
        resolve(false);
      }
    },
    render(nowMs) {
      const pop = popEase(nowMs - openAt, 180);
      // Subtle dim over map stage only so the right-hand RichMan 4 PlayerPanel + Calendar stay crisp & legible!
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(Math.round(72 * Math.min(1, pop)), 10, 22, 64));
      const yOff = Math.round((1 - pop) * 16);
      const ry = by + yOff;
      draw.msgBox(bx, ry, w, h, {
        ribbon: pl ? game.name(pl.id) : '提示',
        ribbonChar: pl?.character,
        ribbonCharColor: ch?.color,
        radius: 22,
      });

      const ink = draw.msgTextColor(false);
      const inkSt = draw.msgStroke(false);
      const isLight = draw.isLightThemeBox(false);
      draw.textWrap(ask.text, bx + 20, ry + (showPricePill ? 24 : 32), w - 40, 15, ink, 5, inkSt, true, 3);

      if (showPricePill) {
        const afford = !pl || pl.cash >= ask.price!;
        const priceTxt = `${T('費用')} ${money(ask.price!)}`;
        const pw = Math.max(122, texts.measure(priceTxt, 15, inkSt, false) + 22);
        draw.roundRect(bx + (w - pw) * 0.5, ry + 72, pw, 24, 12, isLight ? argb(36, 158, 27, 20) : argb(120, 8, 22, 68));
        const pCol = isLight ? (afford ? 0xff9e1b14 : 0xffc81818) : (afford ? 0xfffff07a : 0xffff7878);
        draw.textCenter(priceTxt, bx + w * 0.5, ry + 75, 15, pCol, inkSt, false);
      }

      draw.candyButton(bx + 32, ry + h - 50, 132, 36, 'YES 是', 'yes', {
        focused: sel === 0,
        px: 15,
      });
      draw.candyButton(bx + w - 164, ry + h - 50, 132, 36, 'NO 否', 'no', {
        focused: sel === 1,
        px: 15,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Large Facility Type Construction Modal
// ---------------------------------------------------------------------------
const DEFAULT_FAC_TYPES = [
  { type: 0, name: '公園', desc: '免費休憩地，免收過路費，為市民提供綠地' },
  { type: 1, name: '旅館', desc: '對手停留需轉輪盤入住1～7天並支付高額住宿費' },
  { type: 2, name: '購物中心', desc: '對手停留轉輪盤決定消費倍數，最高可升至五級' },
  { type: 3, name: '加油站', desc: '向持有汽車／機車的對手收取燃料與保養費' },
  { type: 4, name: '研究所', desc: '可持續研發核子飛彈、工程車、傳送機等高科技道具' },
];

const FAC_ICON_X = [9, 78, 147, 215, 283];

export function createFacilityModal(
  game: Game,
  ask: Extract<Ask, { t: 'facility-type' }>,
  resolve: (ans: number) => void,
): ModalView {
  bank.warmSprite('Data', 517, false);
  const customNames = game.settings.mapId === CQ_MAP ? CQ_FAC_NAMES : game.rules?.facilityNames;
  const mapArtFac = game.rules?.facilityNames ? loadMapArt(game.settings.mapId).builds?.fac : undefined;
  const JQ_FAC_PLATES = [
    'maps/remake/jiqing/plate-park.png',
    'maps/remake/jiqing/plate-guesthouse.png',
    'maps/remake/jiqing/plate-coop.png',
    'maps/remake/jiqing/plate-xuanchuan.png',
    'maps/remake/jiqing/plate-institute.png',
  ];
  const isJqMap = game.settings.mapId === 107;
  if (isJqMap) {
    for (const p of JQ_FAC_PLATES) bank.pic(p, false);
  }
  const plotTypes = game.settings.plots ?? [0, 1, 2, 3, 4];
  const HALL_NAMES: Record<number, [string, string]> = {
    5: ['牛牛館', '大富翁城娛樂場館，對手進入對局贏取彩金'],
    6: ['二十一點館', '經典 21 點娛樂場館，等級越高賭注上限越高'],
    7: ['百家樂館', '豪華百家樂場館，吸引對手高額下注'],
    8: ['德州撲克館', '德州撲克競技館，升級提高彩池上限'],
    9: ['炸金花館', '刺激炸金花場館，高報酬大型設施'],
  };
  const items = plotTypes.map(t => {
    const hall = HALL_NAMES[t];
    const base = DEFAULT_FAC_TYPES[t] ?? { type: t, name: hall?.[0] ?? '大型設施', desc: hall?.[1] ?? '' };
    const ownIds = t < 5 ? mapArtFac?.[String(t)] : undefined;
    const ownSpriteId = ownIds?.length ? ownIds[ownIds.length >> 1] : 0;
    if (ownSpriteId > 0) bank.warmSprite('map', ownSpriteId, false);
    return {
      type: t,
      name: (t < 5 ? customNames?.[t] : undefined) ?? base.name,
      desc: base.desc,
      ownSpriteId,
    };
  });
  let sel = Math.min(1, items.length - 1);
  const pl = game.players[ask.p];

  // Upstream hud.ts:519-538 horizontal 5-card tile grid + direct single-tap confirm!
  const w = 656;
  const h = ask.cancellable ? 296 : 254;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 14;
  const cardGap = 10;
  const cardW = Math.min(114, Math.floor((w - 44 - cardGap * Math.max(0, items.length - 1)) / Math.max(1, items.length)));
  const rowW = items.length * cardW + Math.max(0, items.length - 1) * cardGap;
  const rowX = Math.round(x + (w - rowW) * 0.5);
  const cardY = y + 60;
  const cardH = 122;
  const openAt = performance.now();

  return {
    blocksBoard: true,
    focusY: 0.25,
    update(_dt, nowMs) {
      if (input.left || input.up) {
        sel = (sel - 1 + items.length) % items.length;
        audio.ui('hover');
      } else if (input.right || input.down) {
        sel = (sel + 1) % items.length;
        audio.ui('hover');
      }
      if (nowMs - openAt < ASK_TAP_GUARD_MS) {
        if (input.tapped) input.consumeTap();
        return;
      }
      if (input.confirm) {
        audio.ui('yes');
        resolve(items[sel].type);
        return;
      }
      if (ask.cancellable && input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      for (let i = 0; i < items.length; i++) {
        const cx = rowX + i * (cardW + cardGap);
        if (input.hitTap(cx, cardY, cardW, cardH)) {
          input.consumeTap();
          sel = i;
          audio.ui('yes');
          resolve(items[i].type);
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
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(96, 10, 22, 64));
      const ch = pl ? CHARACTERS[pl.character] : undefined;
      draw.msgBox(x, y, w, h, {
        ribbon: ask.title ?? '請選擇設施類別',
        ribbonChar: pl?.character,
        ribbonCharColor: ch?.color,
      });
      draw.textCenter(
        ask.price > 0 ? `${T('建設費用')} ${money(ask.price)}   ·   ${T('現金')} ${money(pl?.cash ?? 0)}` : T('免費建設'),
        x + w * 0.5,
        y + 30,
        15,
        draw.msgSubColor(false),
        draw.msgStroke(false),
        false,
      );

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const cx = rowX + i * (cardW + cardGap);
        const foc = i === sel;
        draw.cardTile(cx, cardY, cardW, cardH, { focused: foc });
        const iconSz = 70;
        const iconX = Math.round(cx + (cardW - iconSz) * 0.5);
        const iconY = cardY + 12;
        if (it.type >= 0 && it.type < 5) {
          let drawn = false;
          if (isJqMap && JQ_FAC_PLATES[it.type]) {
            drawn = bank.drawPicInBox(JQ_FAC_PLATES[it.type], iconX, iconY, iconSz, iconSz, 'contain');
          } else if (it.ownSpriteId > 0) {
            drawn = bank.drawSpriteInBox('map', it.ownSpriteId, 0, iconX, iconY, iconSz, iconSz, 0xffffffff, false, 'contain');
          }
          if (!drawn) {
            const ix = FAC_ICON_X[it.type];
            drawn = bank.drawSpriteSubInBox(
              'Data',
              517,
              4,
              (ix + 3.0) / 355,
              12 / 83,
              (ix + 59.0) / 355,
              72 / 83,
              iconX,
              iconY,
              iconSz,
              iconSz,
            );
            if (drawn) {
              draw.roundedCutout(iconX - 2, iconY - 2, iconSz + 4, iconSz + 4, foc ? 0xffffec92 : 0xfffff7dc);
            }
          }
          if (!drawn) {
            draw.roundRect(cx + 22, cardY + 14, cardW - 44, 68, 12, 0xffeed6a0);
            draw.textCenter(it.name.slice(0, 2), cx + cardW * 0.5, cardY + 38, 15, 0xff5a2d00, 0);
          }
        } else {
          if (!bank.drawPicInBox(`maps/remake/casino/plate-${it.type}.png`, iconX, iconY, iconSz, iconSz, 'contain')) {
            draw.roundRectGradV(cx + 18, cardY + 14, cardW - 36, 68, 12, 0xffffe598, 0xffdf9a2c);
            draw.textCenter(it.name.slice(0, 2), cx + cardW * 0.5, cardY + 38, 15, 0xff5a2d00, 0);
          }
        }
        draw.textFit(it.name, cx + 4, cardY + 94, cardW - 8, 14, foc ? 0xffa83800 : 0xff5a2d00, 0, 'center');
      }

      // Warm cream .tile-info description pill (matching upstream style.css:844-848)
      const cur = items[sel];
      if (cur) {
        draw.roundRect(x + 22, y + 194, w - 44, 42, 12, 0xffe5b95b);
        draw.roundRect(x + 24, y + 196, w - 48, 38, 10, 0xfffff8e2);
        draw.textFit(`${T(cur.name)}：${T(cur.desc)}`, x + 36, y + 206, w - 72, 14, 0xff5a2d00, 0);
      }

      if (ask.cancellable) {
        draw.candyButton(x + (w - 136) * 0.5, y + h - 48, 136, 36, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 2b. Custom-Map Plot-Kind Building Picker (1:1 Upstream screens/plot-kind.ts)
// ---------------------------------------------------------------------------
export function createPlotKindModal(
  game: Game,
  ask: Extract<Ask, { t: 'choose' }>,
  resolve: (ans: number) => void,
): ModalView {
  bank.warmSprite('Data', 517, false);
  const opts = ask.options;
  for (const o of opts) {
    if (o.value >= 5) bank.pic(`maps/remake/casino/plate-${o.value}.png`, false);
  }
  let sel = Math.max(0, opts.findIndex(o => !o.disabled));
  if (sel < 0) sel = 0;
  const pl = ask.p !== undefined ? game.players[ask.p] : undefined;

  const w = 668;
  const h = 308;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 14;
  const cardGap = 10;
  const n = Math.max(1, opts.length);
  const cardW = Math.min(116, Math.floor((w - 44 - cardGap * Math.max(0, n - 1)) / n));
  const rowW = n * cardW + Math.max(0, n - 1) * cardGap;
  const rowX = Math.round(x + (w - rowW) * 0.5);
  const cardY = y + 60;
  const cardH = 122;
  const openAt = performance.now();

  return {
    blocksBoard: true,
    focusY: 0.25,
    update(_dt, nowMs) {
      if (!opts.length) {
        resolve(-1);
        return;
      }
      if (input.left || input.up) {
        sel = (sel - 1 + opts.length) % opts.length;
        audio.ui('hover');
      } else if (input.right || input.down) {
        sel = (sel + 1) % opts.length;
        audio.ui('hover');
      }
      if (nowMs - openAt < ASK_TAP_GUARD_MS) {
        if (input.tapped) input.consumeTap();
        return;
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
      if (!input.tapped) return;
      for (let i = 0; i < opts.length; i++) {
        const cx = rowX + i * (cardW + cardGap);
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
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(105, 10, 22, 64));
      const ch = pl ? CHARACTERS[pl.character] : undefined;
      draw.msgBox(x, y, w, h, {
        ribbon: ask.title || '選擇大型建築',
        ribbonChar: pl?.character,
        ribbonCharColor: ch?.color,
      });
      if (ask.text) {
        draw.textFit(ask.text, x + 26, y + 30, w - 52, 14, draw.msgSubColor(false), draw.msgStroke(false), 'center');
      }

      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        const cx = rowX + i * (cardW + cardGap);
        const foc = i === sel;
        draw.cardTile(cx, cardY, cardW, cardH, { focused: foc, disabled: o.disabled });
        const iconSz = 70;
        const iconX = Math.round(cx + (cardW - iconSz) * 0.5);
        const iconY = cardY + 12;
        if (o.value >= 0 && o.value < 5) {
          const ix = FAC_ICON_X[o.value] ?? 9;
          const drawn = bank.drawSpriteSubInBox(
            'Data',
            517,
            4,
            (ix + 3.0) / 355,
            12 / 83,
            (ix + 59.0) / 355,
            72 / 83,
            iconX,
            iconY,
            iconSz,
            iconSz,
          );
          if (drawn) {
            draw.roundedCutout(iconX - 2, iconY - 2, iconSz + 4, iconSz + 4, foc ? 0xffffec92 : 0xfffff7dc);
          } else {
            draw.roundRect(cx + 22, cardY + 14, cardW - 44, 68, 12, 0xffeed6a0);
            draw.textCenter(o.label.slice(0, 2), cx + cardW * 0.5, cardY + 38, 15, 0xff5a2d00, 0);
          }
        } else if (!bank.drawPicInBox(`maps/remake/casino/plate-${o.value}.png`, iconX, iconY, iconSz, iconSz, 'contain')) {
          draw.roundRectGradV(cx + 18, cardY + 14, cardW - 36, 68, 12, 0xffffe598, 0xffdf9a2c);
          draw.textCenter(o.label.slice(0, 2), cx + cardW * 0.5, cardY + 38, 15, 0xff5a2d00, 0);
        }
        draw.textFit(o.label, cx + 4, cardY + 93, cardW - 8, 14, o.disabled ? argb(180, 180, 195, 220) : foc ? 0xffa83800 : 0xff5a2d00, 0, 'center');
      }

      // Warm cream description pill (upstream .ch-rule)
      const cur = opts[sel];
      draw.roundRect(x + 22, y + 194, w - 44, 46, 12, 0xffe5b95b);
      draw.roundRect(x + 24, y + 196, w - 48, 42, 10, 0xfffff8e2);
      const descTxt = cur?.detail ? `${T(cur.label)}：${T(cur.detail)}` : T('點擊卡片直接選擇');
      draw.textFit(descTxt, x + 36, y + 208, w - 72, 14, 0xff5a2d00, 0, 'left', false);

      if (ask.cancellable) {
        draw.candyButton(x + (w - 136) * 0.5, y + h - 48, 136, 36, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Universal Choose Modal (Cards Drawer, Tools Bag, Magic House, Forks, Events)
// ---------------------------------------------------------------------------
export function createChooseModal(
  game: Game,
  ask: Extract<Ask, { t: 'choose' }>,
  resolve: (ans: number) => void,
): ModalView {
  const opts = ask.options;
  const isGallery = ask.layout === 'cards' || ask.layout === 'tiles' || ask.layout === 'lab';
  const isCardsLayout = ask.layout === 'cards';
  const isGrid = isGallery || opts.length >= 7;
  const cols = isGallery
    ? Math.min(Math.max(opts.length, 1), isCardsLayout ? 7 : 6)
    : isGrid
      ? opts.length > 9
        ? 4
        : 3
      : 1;
  let sel = Math.max(
    0,
    opts.findIndex(o => !o.disabled),
  );
  if (sel < 0) sel = 0;
  let scrollRow = 0;
  const totalRowsAll = Math.max(1, Math.ceil(opts.length / Math.max(1, cols)));
  const compactGallery = isGallery && totalRowsAll >= 3;
  const visibleRows = isGallery ? Math.min(totalRowsAll, 3) : isGrid ? Math.min(totalRowsAll, 3) : Math.min(opts.length, 6);

  // Adaptive Android 1.4.2 .msg.card-grid / .msg.card-grid.short shrink-wrap geometry (zero empty blue void!)
  const galCellW = isCardsLayout ? (compactGallery ? 96 : 98) : compactGallery ? 108 : 112;
  const galCellH = isCardsLayout ? (compactGallery ? 108 : 132) : compactGallery ? 96 : 110;
  const galGapX = compactGallery ? 9 : 10;
  const galGapY = compactGallery ? 8 : 10;
  const galGridW = cols * galCellW + Math.max(0, cols - 1) * galGapX;
  const galGridH = visibleRows * galCellH + Math.max(0, visibleRows - 1) * galGapY;
  const topPad = ask.text ? 68 : 48;

  const w = isGallery
    ? Math.max(520, Math.min(820, galGridW + 56))
    : isGrid
      ? 820
      : 580;
  const h = isGallery
    ? Math.min(468, topPad + galGridH + 72)
    : isGrid
      ? Math.min(458, topPad + visibleRows * 98 + Math.max(0, visibleRows - 1) * 8 + 70)
      : Math.min(420, topPad + visibleRows * 44 + Math.max(0, visibleRows - 1) * 6 + 68);
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5 + 8);
  const galGridX0 = Math.round(x + (w - galGridW) * 0.5);

  const finish = (v: number) => {
    resolve(v);
  };

  function ensureVisible() {
    const row = Math.floor(sel / cols);
    if (row < scrollRow) scrollRow = row;
    else if (row >= scrollRow + visibleRows) scrollRow = row - visibleRows + 1;
  }

  function resolveOptionDesc(o: (typeof opts)[number]): { countTag: string; desc: string } {
    const rawDetail = (o.detail || '').trim();
    const isCountOnly = /^×\d+$/.test(rawDetail);
    const countTag = o.badge || (isCountOnly ? rawDetail : '');
    let desc = isCountOnly ? '' : rawDetail;
    if (!desc && o.hint) desc = o.hint.trim();
    if (!desc && isGallery) {
      if (isCardsLayout || (o.icon?.archive === 'Data' && o.icon.id > 570 && o.icon.id < 613)) {
        const cid = o.icon && o.icon.id > 570 && o.icon.id < 613 ? o.icon.id - 570 : o.value;
        desc = cardDef(cid)?.text || '';
      } else {
        const extra = (game.rules?.extraTools as { id: number; name: string; text?: string }[] | undefined)?.find(
          t => t.id === o.value,
        );
        desc = extra?.text || SHOP_TOOL_TEXT[o.value] || '';
      }
    }
    return { countTag, desc };
  }

  const openAt = performance.now();

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (!opts.length) {
        finish(-1);
        return;
      }
      if (input.left && cols > 1) {
        sel = (sel - 1 + opts.length) % opts.length;
        ensureVisible();
        audio.ui('hover');
      } else if (input.right && cols > 1) {
        sel = (sel + 1) % opts.length;
        ensureVisible();
        audio.ui('hover');
      } else if (input.up) {
        sel = (sel - cols + opts.length) % opts.length;
        ensureVisible();
        audio.ui('hover');
      } else if (input.down) {
        sel = (sel + cols) % opts.length;
        ensureVisible();
        audio.ui('hover');
      }
      if (nowMs - openAt < ASK_TAP_GUARD_MS) {
        if (input.tapped) input.consumeTap();
        return;
      }

      if (input.confirm) {
        const o = opts[sel];
        if (o && !o.disabled) {
          audio.ui('yes');
          finish(o.value);
          return;
        }
        audio.ui('error');
      }
      if (ask.cancellable && input.cancel) {
        audio.ui('no');
        finish(-1);
        return;
      }

      if (ask.cancellable && input.hitTap(x + w - 138, y + h - 54, 112, 38)) {
        input.consumeTap();
        audio.ui('no');
        finish(-1);
        return;
      }

      const listY = y + topPad;
      if (isGallery) {
        for (let r = 0; r < visibleRows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = (scrollRow + r) * cols + c;
            if (idx >= opts.length) continue;
            const cx = galGridX0 + c * (galCellW + galGapX);
            const cy = listY + r * (galCellH + galGapY);
            if (input.hitTap(cx, cy, galCellW, galCellH)) {
              input.consumeTap();
              sel = idx;
              if (!opts[idx].disabled) {
                audio.ui('yes');
                finish(opts[idx].value);
              } else {
                audio.ui('error');
              }
              return;
            }
          }
        }
      } else if (isGrid) {
        const cellW = Math.floor((w - 48 - (cols - 1) * 10) / cols);
        const cellH = 98;
        for (let r = 0; r < visibleRows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = (scrollRow + r) * cols + c;
            if (idx >= opts.length) continue;
            const cx = x + 24 + c * (cellW + 10);
            const cy = listY + r * (cellH + 8);
            if (input.hitTap(cx, cy, cellW, cellH)) {
              input.consumeTap();
              sel = idx;
              if (!opts[idx].disabled) {
                audio.ui('yes');
                finish(opts[idx].value);
              } else {
                audio.ui('error');
              }
              return;
            }
          }
        }
      } else {
        const rowH = 44;
        for (let r = 0; r < visibleRows; r++) {
          const idx = scrollRow + r;
          if (idx >= opts.length) continue;
          const ry = listY + r * (rowH + 6);
          if (input.hitTap(x + 24, ry, w - 48, rowH)) {
            input.consumeTap();
            sel = idx;
            if (!opts[idx].disabled) {
              audio.ui('yes');
              finish(opts[idx].value);
            } else {
              audio.ui('error');
            }
            return;
          }
        }
      }
    },
    render(nowMs) {
      const pop = popEase(nowMs - openAt, 170);
      drawBackdrop(Math.round(130 * Math.min(1, pop)));
      const ry0 = y + Math.round((1 - pop) * 14);
      const pl = game.players[ask.p];
      const ch = pl ? CHARACTERS[pl.character] : undefined;

      const isDarkSheet = isGallery || isGrid;
      draw.msgBox(x, ry0, w, h, {
        ribbon: ask.title,
        ribbonChar: pl?.character,
        ribbonCharColor: ch?.color,
        sheet: isDarkSheet,
      });
      if (pl) {
        draw.textRight(
          `${T('現金')} ${money(pl.cash)} · ${T('點券')} ${pl.points}`,
          x + w - 24,
          ry0 + 22,
          12,
          draw.msgSubColor(isDarkSheet),
          draw.msgStroke(isDarkSheet),
          false,
        );
      }
      if (ask.text) {
        draw.textFit(ask.text, x + 26, ry0 + 38, w - 52, 15, draw.msgTextColor(isDarkSheet), draw.msgStroke(isDarkSheet));
      }

      const listY = ry0 + topPad;
      if (isGallery) {
        // Exact Android 1.4.2 .msg.card-grid .choices.tiles: tight card proportions, crisp count badges & zero dead void!
        for (let r = 0; r < visibleRows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = (scrollRow + r) * cols + c;
            if (idx >= opts.length) continue;
            const o = opts[idx];
            const foc = idx === sel;
            const cx = galGridX0 + c * (galCellW + galGapX);
            const cy = listY + r * (galCellH + galGapY);
            draw.cardTile(cx, cy, galCellW, galCellH, { focused: foc, disabled: o.disabled });

            const isCard = isCardsLayout || (o.icon && o.icon.archive === 'Data' && o.icon.id > 570 && o.icon.id < 613);
            if (isCard) {
              const ah = compactGallery ? 72 : 92;
              const aw = Math.round(ah * 0.65);
              const ax = Math.round(cx + (galCellW - aw) * 0.5);
              const ay = Math.round(cy + (compactGallery ? 6 : 8));
              draw.roundRect(ax + 1, ay + 3, aw, ah, 6, argb(72, 42, 24, 6));
              if (o.icon && o.icon.archive === 'Data' && o.icon.id > 570 && o.icon.id < 613) {
                drawCardArt(o.icon.id - 570, ax, ay, aw, ah);
              } else if (o.icon) {
                bank.drawSpriteInBox(o.icon.archive, o.icon.id, o.icon.frame ?? 0, ax, ay, aw, ah, 0xffffffff, false, 'contain');
              } else if (o.value > 0) {
                drawCardArt(o.value, ax, ay, aw, ah);
              }
            } else {
              const aw = compactGallery ? 56 : 66;
              const ah = compactGallery ? 48 : 58;
              const ax = Math.round(cx + (galCellW - aw) * 0.5);
              const ay = Math.round(cy + (compactGallery ? 10 : 14));
              draw.fillEllipse(cx + galCellW * 0.5, ay + ah - 2, aw * 0.34, 5, argb(48, 60, 32, 0), 10);
              if (o.icon) {
                if (!bank.drawSpriteInBox(o.icon.archive, o.icon.id, o.icon.frame ?? 0, ax, ay, aw, ah, 0xffffffff, false, 'contain')) {
                  if (o.icon.archive === 'Data' && o.icon.id >= 614) {
                    bank.drawPicInBox(`maps/remake/tools/0${o.icon.id}.png`, ax, ay, aw, ah, 'contain');
                  }
                }
              }
            }

            const { countTag } = resolveOptionDesc(o);
            if (countTag) {
              const bw = Math.max(26, texts.measure(countTag, 12, 0, false) + 10);
              draw.roundRect(cx + galCellW - bw - 5, cy + 4, bw, 18, 9, 0xffe85838);
              draw.textCenter(countTag, cx + galCellW - bw * 0.5 - 5, cy + 5, 12, 0xffffffff, 0, false);
            }

            const fg = o.disabled ? argb(195, 224, 234, 255) : 0xff4a2a00;
            const lblY = isCard ? (compactGallery ? 82 : 104) : compactGallery ? 70 : 81;
            draw.textFit(o.label, cx + 5, cy + lblY, galCellW - 10, compactGallery ? 12 : 15, fg, 0, 'center');
          }
        }
      } else if (isGrid) {
        const cellW = Math.floor((w - 48 - (cols - 1) * 10) / cols);
        const cellH = 98;
        for (let r = 0; r < visibleRows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = (scrollRow + r) * cols + c;
            if (idx >= opts.length) continue;
            const o = opts[idx];
            const foc = idx === sel;
            const cx = x + 24 + c * (cellW + 10);
            const cy = listY + r * (cellH + 8);
            draw.cardTile(cx, cy, cellW, cellH, { focused: foc, disabled: o.disabled });

            let tx = cx + 10;
            if (o.icon) {
              draw.roundRect(cx + 8, cy + 10, 52, 52, 8, 0xffffffff);
              if (!bank.drawSpriteInBox(o.icon.archive, o.icon.id, o.icon.frame ?? 0, cx + 10, cy + 12, 48, 48)) {
                if (o.icon.archive === 'Data' && o.icon.id > 570 && o.icon.id < 613) {
                  drawCardArt(o.icon.id - 570, cx + 8, cy + 10, 52, 52);
                } else if (o.icon.archive === 'Data' && o.icon.id >= 614) {
                  bank.drawPicInBox(`maps/remake/tools/0${o.icon.id}.png`, cx + 10, cy + 12, 48, 48, 'contain');
                }
              }
              tx = cx + 66;
            } else if (isCardsLayout && o.value > 0) {
              drawCardArt(o.value, cx + 8, cy + 10, 52, 52);
              tx = cx + 66;
            }

            const fg = o.disabled ? argb(195, 224, 234, 255) : 0xff4a2a00;
            draw.textFit(o.label, tx, cy + 10, cx + cellW - tx - 8, 15, fg, 0);
            if (o.badge) {
              const bw = texts.measure(o.badge, 12, 0) + 12;
              draw.roundRect(cx + cellW - bw - 6, cy + 6, bw, 17, 8, 0xffe85838);
              draw.textCenter(o.badge, cx + cellW - bw * 0.5 - 6, cy + 7, 12, 0xffffffff, 0);
            }
            const sub = o.hint || o.detail || '';
            if (sub) {
              draw.textWrap(
                sub.replace(/\n/g, ' '),
                tx,
                cy + 33,
                cx + cellW - tx - 8,
                12,
                o.disabled ? argb(165, 210, 224, 250) : 0xff7a521a,
                3,
                0,
                false,
                3,
              );
            }
          }
        }
      } else {
        const rowH = 44;
        for (let r = 0; r < visibleRows; r++) {
          const idx = scrollRow + r;
          if (idx >= opts.length) continue;
          const o = opts[idx];
          const foc = idx === sel;
          const ry = listY + r * (rowH + 6);
          draw.cardTile(x + 24, ry, w - 48, rowH, { focused: foc, disabled: o.disabled });
          const fg = o.disabled ? argb(195, 224, 234, 255) : 0xff4a2a00;
          draw.textFit(o.label, x + 38, ry + 11, w - 220, 15, fg, 0);
          if (o.detail) {
            draw.textRight(o.detail, x + w - 38, ry + 13, 12, o.disabled ? argb(175, 210, 224, 250) : 0xff7a521a, 0);
          }
        }
      }

      const cur = opts[sel];
      if (isGallery && cur) {
        // Upstream warm cream .tile-info description pill at bottom left with full card/tool explanation!
        const { countTag, desc } = resolveOptionDesc(cur);
        const infoW = w - (ask.cancellable ? 182 : 56);
        draw.roundRect(x + 26, ry0 + h - 54, infoW, 38, 12, 0xfffffbe8);
        const titlePart = countTag ? `${T(cur.label)} (${countTag})` : T(cur.label);
        const fullDesc = desc ? `${titlePart}：${T(desc.replace(/\n/g, ' '))}` : titlePart;
        draw.textFit(fullDesc, x + 40, ry0 + h - 44, infoW - 28, 15, 0xff4a2a00, 0, 'left', false);
      } else {
        const footText = cur?.detail || cur?.hint || '';
        if (footText) {
          draw.textFit(footText.replace(/\n/g, ' · '), x + 26, ry0 + h - 44, w - 180, 15, draw.msgSubColor(isDarkSheet), draw.msgStroke(isDarkSheet));
        }
      }
      if (ask.cancellable) {
        draw.candyButton(x + w - 138, ry0 + h - 54, 112, 38, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Bank Modal (ATM Deposit/Withdraw + Counter Loan/Repay + Chairman Special Finance)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 4. 1:1 Upstream Bank ATM (Panel#24) & Bank Counter Hall / Chairman Room (Panel#23 + Panel#21)
// ---------------------------------------------------------------------------
const BK_ATM_KEYS: readonly [string, number, number, number][] = [
  ['7', 5, 58, 211], ['8', 6, 97, 211], ['9', 7, 136, 211],
  ['4', 8, 58, 230], ['5', 9, 97, 230], ['6', 10, 136, 230],
  ['1', 11, 58, 249], ['2', 12, 97, 249], ['3', 13, 136, 249],
  ['C', 14, 58, 268], ['0', 15, 97, 268], ['←', 16, 136, 268],
];

const BK_PAD_KEYS: readonly [string, number, number, number][] = [
  ['C', 4, 8, 95], ['0', 5, 48, 95], ['←', 6, 88, 95],
  ['7', 7, 8, 119], ['8', 8, 48, 119], ['9', 9, 88, 119],
  ['4', 10, 8, 143], ['5', 11, 48, 143], ['6', 12, 88, 143],
  ['1', 13, 8, 167], ['2', 14, 48, 167], ['3', 15, 88, 167],
];

const BK_CLERK = {
  hello: '歡迎光臨\n大富翁銀行！',
  serve: '需要我為您\n服務嗎？',
  askLoan: '請輸入您要貸款\n的金額！',
  loanDone: '您的貸款手續\n已經完成。',
  loanTerm: '請於三個月內\n還清貸款。',
  overLimit: '很抱歉！\n金額已超過\n許可額度。',
  askRepay: '請輸入您預備\n還款的金額！',
  noCash: '很抱歉！\n您的現金不足。',
  repayDone: '您的還款手續\n已完成。',
  bye: '謝謝您的惠顧！',
  noLoan: (d: number) => `銀行暫停放款\n還剩${d}天！`,
  hi: (name: string) => `${name}您好`,
};

const BK_CHAIRMAN = {
  hello: '董事長親自蒞臨\n不知有何指教？',
  askLend: '請輸入您要\n週轉的金額～',
  empty: '行裡現在沒有\n這麼多現金。',
  askRepay: '請輸入您要\n還款的金額～',
  joke: '董事長您別開玩笑了～',
  bye: '董事長慢走！',
};

function bkShortAmt(n: number): string {
  return n >= 10000 && n % 10000 === 0 ? `${n / 10000}萬` : fmtInt(n);
}

function bkQuickAmounts(max: number): { label: string; v: number }[] {
  const round = [1000, 5000, 10000, 50000, 100000, 500000, 1000000, 5000000].filter(v => v <= max);
  const out = round.slice(-3).map(v => ({ label: bkShortAmt(v), v }));
  if (max >= 2000) out.push({ label: '一半', v: Math.floor(max / 2 / 100) * 100 });
  return out;
}

class BkEntry {
  digits = '';
  constructor(public max: number) {}
  get value(): number {
    return Number(this.digits || 0);
  }
  set(v: number) {
    const c = Math.max(0, Math.min(this.max, Math.trunc(v)));
    this.digits = c > 0 ? String(c) : '';
  }
  key(k: string) {
    if (/^[0-9]$/.test(k)) {
      if (this.digits.length >= 10) return;
      const next = (this.digits + k).replace(/^0+/, '');
      this.digits = Number(next) > this.max ? String(this.max) : next;
    } else if (k === 'C') {
      this.digits = '';
    } else if (k === '←') {
      this.digits = this.digits.slice(0, -1);
    } else if (k === 'MAX') {
      this.digits = this.max > 0 ? String(this.max) : '';
    }
  }
  get frac(): number {
    return this.max > 0 ? Math.min(1, this.value / this.max) : 0;
  }
}

function drawBankPurpleBackdrop() {
  draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff5a3d9c, 0xff1d1240, 14);
  draw.softGlowCircle(SCREEN_W * 0.5, SCREEN_H * 0.28, 340, 0x8d68dc, 95, true);
  // Subtle upstream dot grid
  for (let gx = 20; gx < SCREEN_W; gx += 32) {
    for (let gy = 18; gy < SCREEN_H; gy += 32) {
      draw.rect(gx, gy, 2, 2, argb(26, 255, 255, 255));
    }
  }
}

function drawBankTitlePill(x: number, y: number, w: number, h: number, label: string, px = 18) {
  draw.roundRect(x, y + 4, w, h, h * 0.5, 0xffc97a00);
  draw.roundRect(x, y, w, h, h * 0.5, 0xffffffff);
  draw.roundRectGradV(x + 3, y + 3, w - 6, h - 6, Math.max(4, h * 0.5 - 3), 0xfffff07a, 0xffffbf2e);
  const th = texts.get(T(label), px, 0, false)?.h ?? px;
  draw.textCenter(label, x + w * 0.5, Math.round(y + (h - th) * 0.5), px, 0xff5a2d00, 0);
}

function drawBankChip(x: number, y: number, w: number, h: number, label: string, focused = false, px = 14) {
  draw.roundRect(x, y + 3, w, h, h * 0.5, focused ? 0xff9a5400 : 0xffc98a00);
  draw.roundRect(x, y, w, h, h * 0.5, focused ? 0xfffff254 : 0xffffffff);
  draw.roundRectGradV(x + 2, y + 2, w - 4, h - 4, Math.max(4, h * 0.5 - 2), focused ? 0xfffffce0 : 0xfffff8cf, focused ? 0xffffdf58 : 0xffffd23f);
  const th = texts.get(T(label), px, 0, false)?.h ?? px;
  draw.textCenter(label, x + w * 0.5, Math.round(y + (h - th) * 0.5), px, 0xff5a2d00, 0);
}

function drawBankAccountCard(
  x: number,
  y: number,
  scale: number,
  charId: number,
  name: string,
  shown: { cash: number; bank: number; loan: number },
  bumped?: { cash: boolean; bank: boolean; loan: boolean },
) {
  const cw = 200 * scale;
  const ch = 280 * scale;
  draw.roundRect(x + 3, y + 6, cw, ch, 12 * scale, argb(105, 0, 0, 0));
  if (!bank.drawSpriteInBox('Panel', 23, 15, x, y, cw, ch, 0xffffffff, true, 'stretch')) {
    draw.roundRect(x, y, cw, ch, 12 * scale, 0xffe5b95b);
    draw.roundRect(x + 3, y + 3, cw - 6, ch - 6, 10 * scale, 0xfffff6dc);
  }
  const chInfo = CHARACTERS[charId];
  const fCol = rgb(chInfo?.color ?? 0x4a78b8, 255);
  const fx = x + 8 * scale;
  const fy = y + 6 * scale;
  const fw = 66 * scale;
  draw.roundRect(fx, fy + 3 * scale, fw, fw, 16 * scale, argb(90, 90, 60, 0));
  draw.roundRect(fx, fy, fw, fw, 16 * scale, 0xffffffff);
  draw.roundRect(fx + 3 * scale, fy + 3 * scale, fw - 6 * scale, fw - 6 * scale, 13 * scale, fCol);
  bank.drawSpriteInBox('Data', 2, charId, fx + 3 * scale, fy + 3 * scale, fw - 6 * scale, fw - 6 * scale, 0xffffffff, true, 'contain');

  const namePx = Math.max(14, Math.round(20 * scale));
  draw.textFit(name, x + 82 * scale, y + 18 * scale, 110 * scale, namePx, 0xff2d1a05, 0, 'left');

  const lblPx = Math.max(11, Math.round(13 * scale));
  const rows: [string, number, number, number, boolean][] = [
    ['現　金', 78, 101, shown.cash, !!bumped?.cash],
    ['存　款', 142, 165, shown.bank, !!bumped?.bank],
    ['貸　款', 205, 229, shown.loan, !!bumped?.loan],
  ];
  for (const [lbl, ly, vy, val, isBump] of rows) {
    draw.text(lbl, x + 12 * scale, y + ly * scale, lblPx, 0xffffffff, 1);
    const s = money(val);
    const valPx = Math.max(13, Math.round((s.length > 10 ? 16 : 20) * scale));
    draw.textFit(s, x + 16 * scale, y + vy * scale, 166 * scale, valPx, isBump ? 0xffc2186b : 0xff101010, 0, 'right', false);
  }
}

export function createBankModal(
  game: Game,
  ask: Extract<Ask, { t: 'bank' }>,
  resolve: (ans: Answer) => void,
): ModalView {
  audio.pushTheme(Theme.bank);
  bank.warmSprite('Panel', 23, false);
  bank.warmSprite('Panel', ask.counter ? 21 : 24, false);
  const pl = game.players[ask.p];

  const finishNow = (ans: Answer) => {
    audio.stopSpeech();
    audio.popTheme();
    resolve(ans);
  };

  // =========================================================================
  // MODE A: ATM (Panel#24, exact 600x392 upstream landscape canvas!)
  // =========================================================================
  if (!ask.counter) {
    let mode: 'withdraw' | 'deposit' =
      !ask.canWithdraw || pl.bank <= 0
        ? 'deposit'
        : pl.cash > 0 && pl.cash >= pl.bank
          ? 'deposit'
          : 'withdraw';
    if (pl.cash <= 0 && pl.bank > 0 && ask.canWithdraw) mode = 'withdraw';
    const limit = () => (mode === 'withdraw' ? Math.max(0, pl.bank) : Math.max(0, pl.cash));
    const entry = new BkEntry(limit());
    let keyDown = '';
    let keyDownUntil = 0;
    let shakeUntil = 0;
    let noticeText = '';
    let noticeUntil = 0;

    let busy = false;
    let doneMode: 'withdraw' | 'deposit' | null = null;
    let doneAmt = 0;
    let doneStart = 0;
    const shown = { cash: pl.cash, bank: pl.bank, loan: pl.loan };
    const targetShown = { cash: pl.cash, bank: pl.bank, loan: pl.loan };

    // 600x392 scaled cleanly into 960x544 (leaving 22px bottom strip for Vita hints)
    const DW = 600;
    const DH = 392;
    const S = Math.min((SCREEN_W - 24) / DW, (SCREEN_H - 36) / DH);
    const OX = Math.round((SCREEN_W - DW * S) * 0.5);
    const OY = Math.round((SCREEN_H - 22 - DH * S) * 0.5);
    const ax = (lx: number) => OX + (8 + lx) * S;
    const ay = (ly: number) => OY + (30 + ly) * S;
    const sx = (lx: number) => OX + lx * S;
    const sy = (ly: number) => OY + ly * S;

    const R_MODE: readonly [number, number, number, number][] = [
      [49, 56, 83, 46],   // withdraw
      [136, 56, 85, 46],  // deposit
      [226, 56, 46, 46],  // exit
    ];

    const triggerConfirm = (nowMs: number) => {
      const v = entry.value;
      if (v <= 0 || busy) {
        shakeUntil = nowMs + 320;
        audio.ui('error');
        return;
      }
      busy = true;
      doneMode = mode;
      doneAmt = v;
      doneStart = nowMs;
      targetShown.cash = mode === 'withdraw' ? pl.cash + v : pl.cash - v;
      targetShown.bank = mode === 'withdraw' ? pl.bank - v : pl.bank + v;
      targetShown.loan = pl.loan;
      audio.ui('yes');
    };

    const pressAtmKey = (k: string, nowMs: number) => {
      if (busy) return;
      keyDown = k;
      keyDownUntil = nowMs + 130;
      audio.sfx(k === 'withdraw' || k === 'deposit' ? 1 : Sfx.key);
      if (k === 'ENTER') {
        triggerConfirm(nowMs);
        return;
      }
      if (k === 'EXIT') {
        finishNow(undefined);
        return;
      }
      if (k === 'withdraw' || k === 'deposit') {
        if (k === 'withdraw' && !ask.canWithdraw) {
          noticeText = '銀行暫停放款中，只能存款';
          noticeUntil = nowMs + 1400;
          audio.ui('error');
          return;
        }
        if (mode !== k) {
          mode = k;
          entry.max = limit();
          entry.digits = '';
        }
        return;
      }
      entry.max = limit();
      entry.key(k);
    };

    return {
      blocksBoard: true,
      opaqueFullScreen: true,
      update(_dt, nowMs) {
        if (busy) {
          const el = nowMs - doneStart;
          const f = Math.min(1, el / 650);
          const e = 1 - Math.pow(1 - f, 3);
          shown.cash = Math.round(pl.cash + (targetShown.cash - pl.cash) * e);
          shown.bank = Math.round(pl.bank + (targetShown.bank - pl.bank) * e);
          if (el >= 1050 || (el >= 220 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            finishNow(doneMode === 'withdraw' ? { withdraw: doneAmt } : { deposit: doneAmt });
          }
          return;
        }

        entry.max = limit();
        if (entry.value > entry.max) entry.set(entry.max);

        // Gamepad: L/R switch mode, Left/Right adjust amount, Up/Down quick presets, TR=half, SQ=MAX, OK=confirm, NO=exit
        if (input.btnPressed(BTN.L)) {
          pressAtmKey('withdraw', nowMs);
          return;
        }
        if (input.btnPressed(BTN.R)) {
          pressAtmKey('deposit', nowMs);
          return;
        }
        if (input.left || input.right) {
          const dir = input.right ? 1 : -1;
          const step = Math.max(100, Math.floor(entry.max / 20 / 100) * 100 || 500);
          entry.set(entry.value + dir * step);
          audio.sfx(Sfx.slider);
        }
        if (input.up || input.down) {
          const qs = [...bkQuickAmounts(entry.max).slice(-3).map(q => q.v), entry.max];
          const uniq = Array.from(new Set([0, ...qs])).sort((a, b) => a - b);
          let idx = uniq.findIndex(v => v >= entry.value);
          if (idx < 0) idx = uniq.length - 1;
          if (input.up) idx = Math.min(uniq.length - 1, idx + 1);
          else idx = Math.max(0, idx - (uniq[idx] === entry.value ? 1 : 0));
          entry.set(uniq[idx] ?? 0);
          audio.sfx(Sfx.key);
        }
        if (input.btnPressed(BTN.TRIANGLE)) {
          entry.set(Math.floor(entry.max / 2 / 100) * 100 || Math.floor(entry.max * 0.5));
          audio.sfx(Sfx.key);
        } else if (input.btnPressed(BTN.SQUARE)) {
          pressAtmKey('MAX', nowMs);
        } else if (input.confirm) {
          pressAtmKey('ENTER', nowMs);
          return;
        } else if (input.cancel) {
          audio.ui('no');
          finishNow(undefined);
          return;
        }

        // Touch: bar drag/tap
        const bx = ax(51);
        const by = ay(142);
        const bw = 219 * S;
        const bh = 28 * S;
        if (input.touchDown && input.tx >= bx - 8 && input.tx <= bx + bw + 8 && input.ty >= by - 6 && input.ty <= by + bh + 6) {
          const f = Math.max(0, Math.min(1, (input.tx - bx) / bw));
          const nv = f >= 0.99 ? entry.max : Math.round((entry.max * f) / 100) * 100;
          if (nv !== entry.value) {
            entry.set(nv);
            audio.sfx(Sfx.slider);
          }
          if (input.tapped) input.consumeTap();
          return;
        }

        if (!input.tapped) return;
        // Mode & EXIT screen buttons
        const modeKeys: readonly string[] = ['withdraw', 'deposit', 'EXIT'];
        for (let i = 0; i < 3; i++) {
          const [rx, ry, rw, rh] = R_MODE[i];
          if (input.hitTap(ax(rx), ay(ry), rw * S, rh * S)) {
            input.consumeTap();
            pressAtmKey(modeKeys[i], nowMs);
            return;
          }
        }
        // 12 keypad keys
        for (const [k, , kx, ky] of BK_ATM_KEYS) {
          if (input.hitTap(ax(kx), ay(ky), 33 * S, 17 * S)) {
            input.consumeTap();
            pressAtmKey(k, nowMs);
            return;
          }
        }
        // MAX & ENTER keys
        if (input.hitTap(ax(183), ay(233), 49 * S, 25 * S)) {
          input.consumeTap();
          pressAtmKey('MAX', nowMs);
          return;
        }
        if (input.hitTap(ax(175), ay(260), 57 * S, 25 * S)) {
          input.consumeTap();
          pressAtmKey('ENTER', nowMs);
          return;
        }
        // Quick amount chips on right side
        const qList = [...bkQuickAmounts(entry.max).slice(-3), { label: '全部', v: entry.max }];
        const chipW = 58 * S;
        const chipH = 26 * S;
        const chipGap = 5 * S;
        const qx0 = sx(356);
        const qy0 = sy(356);
        for (let i = 0; i < qList.length; i++) {
          if (input.hitTap(qx0 + i * (chipW + chipGap), qy0, chipW, chipH)) {
            input.consumeTap();
            entry.set(qList[i].v);
            audio.sfx(Sfx.key);
            return;
          }
        }
      },
      render(nowMs) {
        drawBankPurpleBackdrop();

        // Left: Full-size Panel#24.0 ATM body at (8, 30) 320x338
        draw.roundRect(ax(4), ay(8), 320 * S, 338 * S, 16 * S, argb(115, 0, 0, 0));
        bank.drawSpriteInBox('Panel', 24, 0, ax(0), ay(0), 320 * S, 338 * S, 0xffffffff, true, 'stretch');

        // Recessed dark keypad panel + 5 silver rivets (matches upstream bank.ts:233-235!)
        draw.roundRect(ax(51), ay(204), 125 * S, 88 * S, 8 * S, 0xff05060f);
        draw.roundRect(ax(166), ay(226), 73 * S, 66 * S, 8 * S, 0xff05060f);
        for (const [rx, ry] of [[56, 209], [170, 209], [56, 287], [233, 231], [233, 287]]) {
          draw.circle(ax(rx + 2), ay(ry + 2), 2 * S, 0xffe8e8f0);
        }

        // Physical keypad keys (Panel#24.5..18)
        for (const [k, f, kx, ky] of BK_ATM_KEYS) {
          const dn = keyDown === k && nowMs < keyDownUntil;
          const off = dn ? 1.5 : 0;
          bank.drawSpriteInBox('Panel', 24, f, ax(kx) + off, ay(ky) + off, 33 * S, 17 * S, dn ? 0xffcccccc : 0xffffffff, true, 'stretch');
        }
        const maxDn = keyDown === 'MAX' && nowMs < keyDownUntil;
        bank.drawSpriteInBox('Panel', 24, 17, ax(183) + (maxDn ? 1.5 : 0), ay(233) + (maxDn ? 1.5 : 0), 49 * S, 25 * S, maxDn ? 0xffcccccc : 0xffffffff, true, 'stretch');
        const entDn = keyDown === 'ENTER' && nowMs < keyDownUntil;
        bank.drawSpriteInBox('Panel', 24, 18, ax(175) + (entDn ? 1.5 : 0), ay(260) + (entDn ? 1.5 : 0), 57 * S, 25 * S, entDn ? 0xffcccccc : 0xffffffff, true, 'stretch');

        // Screen mode buttons (Panel#24.1 withdraw, #24.2 deposit, #24.3 EXIT)
        const modeMeta: readonly [string, number, string][] = [
          ['withdraw', 1, '提款'],
          ['deposit', 2, '存款'],
          ['EXIT', 3, ''],
        ];
        for (let i = 0; i < 3; i++) {
          const [mk, mf, mLbl] = modeMeta[i];
          const [rx, ry, rw, rh] = R_MODE[i];
          const isOn = mk === mode;
          const tint = mk === 'EXIT' ? 0xffd6c89a : isOn ? 0xffffffff : 0xff8088a0;
          if (isOn) {
            draw.strokeRoundRect(ax(rx) - 2, ay(ry) - 2, rw * S + 4, rh * S + 4, 4, 2.5, 0xfffff7a0);
          }
          bank.drawSpriteInBox('Panel', 24, mf, ax(rx), ay(ry), rw * S, rh * S, tint, true, 'stretch');
          if (mLbl) {
            draw.textRight(mLbl, ax(rx + rw - 4), ay(ry + rh - 14), Math.max(11, Math.round(11 * S)), isOn ? 0xffffffff : 0xffa8bce8, 1);
          }
        }
        if (!ask.canWithdraw) {
          bank.drawSprite('Panel', 24, 29, ax(R_MODE[0][0] + R_MODE[0][2] * 0.5), ay(R_MODE[0][1] + R_MODE[0][3] * 0.5), S * 1.1, 0xffffffff, false, true);
        }

        // Green CRT LCD display ([47, 104, 228, 40])
        const shakeX = nowMs < shakeUntil ? Math.sin((shakeUntil - nowMs) * 0.08) * 5 : 0;
        const lcdX = ax(47) + shakeX;
        const lcdY = ay(104);
        const lcdW = 228 * S;
        draw.text(mode === 'withdraw' ? '提款' : '存款', lcdX + 6 * S, lcdY + 11 * S, Math.max(13, Math.round(14 * S)), 0xff0d5a3c, 0);
        if (busy && doneMode) {
          const blink = Math.floor((nowMs - doneStart) / 220) % 2 === 0;
          if (blink) {
            const msg = `${doneMode === 'withdraw' ? T('提領') : T('存入')} ${money(doneAmt)}`;
            draw.textCenter(msg, lcdX + lcdW * 0.56, lcdY + 8 * S, Math.max(15, Math.round(18 * S)), 0xff0d5a3c, 0, false);
          }
        } else {
          // Real Panel#24.19..28 big ATM LCD digits, right-aligned!
          const str = String(entry.value);
          const dw = 18 * S;
          const dh = 32 * S;
          const gap = 1 * S;
          const totalW = str.length * dw + Math.max(0, str.length - 1) * gap;
          let dx = lcdX + lcdW - 6 * S - totalW;
          for (let ci = 0; ci < str.length; ci++) {
            const d = Number(str[ci]);
            bank.drawSpriteInBox('Panel', 24, 19 + d, dx, lcdY + 4 * S, dw, dh, 0xffffffff, true, 'stretch');
            dx += dw + gap;
          }
        }

        // 34-Segment CRT Gauge Bar (Panel#24.4 at [51, 146, 219, 18])
        const barX = ax(51);
        const barY = ay(146);
        const barW = 219 * S;
        const barH = 18 * S;
        bank.drawSpriteInBox('Panel', 24, 4, barX, barY, barW, barH, 0xff6e8e78, true, 'stretch');
        const fillFrac = Math.floor(entry.frac * 34) / 34;
        if (fillFrac > 0) {
          bank.drawSpriteSubRect('Panel', 24, 4, 0, 0, fillFrac, 1, barX, barY, barW * fillFrac, barH, 0xffffffff);
        }

        // Animated green '$' bill sliding in/out of cash slot on confirm
        if (busy && doneMode) {
          const t = Math.min(1, (nowMs - doneStart) / 900);
          const u = doneMode === 'withdraw' ? t : 1 - t;
          const bx2 = ax(252 + 38 * u);
          const by2 = ay(230 + 44 * u);
          const aBill = Math.round(255 * Math.sin(Math.min(1, t) * Math.PI));
          if (aBill > 10) {
            draw.roundRect(bx2, by2, 34 * S, 18 * S, 4, argb(aBill, 31, 122, 53));
            draw.roundRect(bx2 + 2, by2 + 2, 34 * S - 4, 18 * S - 4, 3, argb(aBill, 132, 232, 148));
            draw.textCenter('$', bx2 + 17 * S, by2 + 2 * S, Math.round(13 * S), argb(aBill, 26, 90, 42), 0, false);
          }
        }

        // Right Column (x=348, w=252)
        drawBankTitlePill(sx(374), sy(0), 200 * S, 36 * S, '自動提款機', Math.round(19 * S));
        drawBankAccountCard(sx(374), sy(46), S, pl.character, game.name(pl.id), shown, {
          cash: busy && shown.cash !== pl.cash,
          bank: busy && shown.bank !== pl.bank,
          loan: false,
        });

        // Help badge & max limit
        const helpY = sy(330);
        const badgeW = 46 * S;
        const badgeH = 20 * S;
        draw.roundRect(sx(356), helpY, badgeW, badgeH, 7 * S, 0xff2dbb48);
        draw.textCenter(mode === 'withdraw' ? '提款' : '存款', sx(356) + badgeW * 0.5, helpY + 2 * S, Math.round(13 * S), 0xffffffff, 0);
        const maxDesc = `${mode === 'withdraw' ? T('最多可提') : T('最多可存')} ${money(entry.max)}`;
        draw.textFit(maxDesc, sx(356) + badgeW + 6 * S, helpY + 2 * S, 192 * S, Math.round(14 * S), 0xffffe07a, 1, 'left', false);

        // Quick-amount chips
        const qList = [...bkQuickAmounts(entry.max).slice(-3), { label: '全部', v: entry.max }];
        const chipW = 58 * S;
        const chipH = 26 * S;
        const chipGap = 5 * S;
        const qx0 = sx(356);
        const qy0 = sy(356);
        for (let i = 0; i < qList.length; i++) {
          drawBankChip(qx0 + i * (chipW + chipGap), qy0, chipW, chipH, qList[i].label, entry.value === qList[i].v && entry.max > 0, Math.round(13 * S));
        }

        if (noticeText && nowMs < noticeUntil) {
          draw.roundRect(SCREEN_W * 0.5 - 160, 14, 320, 34, 17, argb(225, 160, 22, 54));
          draw.strokeRoundRect(SCREEN_W * 0.5 - 160, 14, 320, 34, 17, 2, 0xffffb0c8);
          draw.textCenter(noticeText, SCREEN_W * 0.5, 22, 15, 0xffffffff, 0);
        }

        // Clean touch-first bank view (Vita buttons L/R/D-pad/Cross/Circle remain silently mapped)
      },
    };
  }

  // =========================================================================
  // MODE B: Bank Counter Hall (Panel#23 + Chairman Room #23.2 + Pad #21)
  // Exact 868x480 upstream landscape canvas!
  // =========================================================================
  type PadKind = 'borrow' | 'repay' | 'finance' | 'financeRepay';
  const fin = ask.finance;
  const isCnHall = game.settings.mapId === CHANGAN_MAP || game.settings.mapId === QINGMING_MAP;
  let inRoom = false;
  let padFor: PadKind | null = null;
  let busy = false;
  let hallFocus = 0; // Hall: [borrow, repay, (room?), EXIT]; Room: [finance, financeRepay, EXIT]
  let keyDown = '';
  let keyDownUntil = 0;
  let shakeUntil = 0;

  let sayText = `${BK_CLERK.hi(game.name(pl.id))}\n${BK_CLERK.hello}`;
  let sayAt = performance.now();
  let greetNextAt = sayAt + 1500;
  let greeted = false;
  audio.speakLine(undefined, BK_CLERK.hello);

  let pendingFinish: {
    ans: Answer;
    stage: 'done' | 'bye';
    stageAt: number;
    byeLine: string;
    byeDelay: number;
    rollFrom: { cash: number; bank: number; loan: number };
    rollTo: { cash: number; bank: number; loan: number };
  } | null = null;
  let leaveRoomAt = 0;
  const shown = { cash: pl.cash, bank: pl.bank, loan: pl.loan };
  const entry = new BkEntry(0);

  const DW = 868;
  const DH = 480;
  const S = Math.min((SCREEN_W - 12) / DW, (SCREEN_H - 22) / DH);
  const OX = Math.round((SCREEN_W - DW * S) * 0.5);
  const OY = Math.round((SCREEN_H - 18 - DH * S) * 0.5);
  const sx = (lx: number) => OX + lx * S;
  const sy = (ly: number) => OY + ly * S;
  const hx = (lx: number) => OX + (228 + lx) * S;
  const hy = (ly: number) => OY + ly * S;

  const getFinance = () => (fin ? { total: fin.total, used: pl.specialFinance, left: Math.max(0, fin.total - pl.specialFinance) } : null);
  let roomFinShown = getFinance();

  const say = (text: string, nowMs: number) => {
    sayText = text;
    sayAt = nowMs;
    greeted = true;
    const secondLine = text.split('\n').slice(1).join('\n');
    audio.speakLine(undefined, secondLine || text);
  };

  const getHallActions = (): ('borrow' | 'repay' | 'room' | 'EXIT')[] =>
    fin ? ['borrow', 'repay', 'room', 'EXIT'] : ['borrow', 'repay', 'EXIT'];
  const getRoomActions = (): ('finance' | 'financeRepay' | 'EXIT')[] => ['finance', 'financeRepay', 'EXIT'];

  const openPad = (kind: PadKind, nowMs: number) => {
    padFor = kind;
    const f = getFinance();
    entry.max =
      kind === 'borrow'
        ? Math.max(0, ask.maxLoan)
        : kind === 'repay'
          ? Math.max(0, pl.loan)
          : kind === 'finance'
            ? Math.max(0, f?.left ?? 0)
            : Math.max(0, pl.specialFinance);
    entry.digits = '';
    say(
      kind === 'borrow'
        ? BK_CLERK.askLoan
        : kind === 'repay'
          ? BK_CLERK.askRepay
          : kind === 'finance'
            ? BK_CHAIRMAN.askLend
            : BK_CHAIRMAN.askRepay,
      nowMs,
    );
  };

  const closePad = (nowMs: number) => {
    padFor = null;
    if (!inRoom) say(BK_CLERK.serve, nowMs);
  };

  const confirmPad = (nowMs: number) => {
    const v = entry.value;
    if (!padFor || busy) return;
    if (v <= 0) {
      shakeUntil = nowMs + 320;
      audio.ui('error');
      return;
    }
    const rollFrom = { cash: pl.cash, bank: pl.bank, loan: pl.loan };
    if (padFor === 'borrow') {
      if (v > ask.maxLoan) {
        say(BK_CLERK.overLimit, nowMs);
        audio.ui('error');
        return;
      }
      busy = true;
      padFor = null;
      say(BK_CLERK.loanDone, nowMs);
      audio.ui('yes');
      pendingFinish = {
        ans: { borrow: v },
        stage: 'done',
        stageAt: nowMs,
        byeLine: BK_CLERK.loanTerm,
        byeDelay: 1100,
        rollFrom,
        rollTo: { cash: pl.cash, bank: pl.bank + v, loan: pl.loan + v },
      };
    } else if (padFor === 'repay') {
      if (v > pl.cash + pl.bank) {
        say(BK_CLERK.noCash, nowMs);
        audio.ui('error');
        return;
      }
      busy = true;
      padFor = null;
      const fromBank = Math.min(v, pl.bank);
      say(BK_CLERK.repayDone, nowMs);
      audio.ui('yes');
      pendingFinish = {
        ans: { repay: v },
        stage: 'done',
        stageAt: nowMs,
        byeLine: BK_CLERK.bye,
        byeDelay: 1100,
        rollFrom,
        rollTo: { cash: pl.cash - (v - fromBank), bank: pl.bank - fromBank, loan: pl.loan - v },
      };
    } else if (padFor === 'finance') {
      busy = true;
      padFor = null;
      const f = getFinance()!;
      roomFinShown = { total: f.total, used: f.used + v, left: f.left - v };
      say(BK_CHAIRMAN.bye, nowMs);
      audio.ui('yes');
      pendingFinish = {
        ans: { finance: v },
        stage: 'bye',
        stageAt: nowMs,
        byeLine: BK_CHAIRMAN.bye,
        byeDelay: 900,
        rollFrom,
        rollTo: { cash: pl.cash, bank: pl.bank + v, loan: pl.loan },
      };
    } else {
      if (v > pl.cash + pl.bank) {
        say(BK_CHAIRMAN.joke, nowMs);
        audio.ui('error');
        return;
      }
      busy = true;
      padFor = null;
      const f = getFinance()!;
      roomFinShown = { total: f.total, used: f.used - v, left: f.left + v };
      const fromBank = Math.min(v, pl.bank);
      say(BK_CHAIRMAN.bye, nowMs);
      audio.ui('yes');
      pendingFinish = {
        ans: { financeRepay: v },
        stage: 'bye',
        stageAt: nowMs,
        byeLine: BK_CHAIRMAN.bye,
        byeDelay: 900,
        rollFrom,
        rollTo: { cash: pl.cash - (v - fromBank), bank: pl.bank - fromBank, loan: pl.loan },
      };
    }
  };

  const pressCounter = (k: string, nowMs: number) => {
    if (busy) return;
    keyDown = k;
    keyDownUntil = nowMs + 130;
    audio.sfx(['borrow', 'repay', 'room', 'finance', 'financeRepay'].includes(k) ? 1 : k === 'EXIT' || k === 'ESC' ? 4 : Sfx.key);
    if (padFor) {
      if (k === 'ENTER') {
        confirmPad(nowMs);
        return;
      }
      if (k === 'ESC' || k === 'EXIT') {
        closePad(nowMs);
        return;
      }
      entry.key(k);
      return;
    }
    if (inRoom) {
      if (k === 'EXIT' || k === 'ESC') {
        busy = true;
        say(BK_CHAIRMAN.bye, nowMs);
        leaveRoomAt = nowMs + 750;
        return;
      }
      const f = getFinance()!;
      if (k === 'finance') {
        if (pl.noLoan) {
          audio.ui('error');
          return;
        }
        if (f.left <= 0) {
          say(BK_CHAIRMAN.empty, nowMs);
          audio.ui('error');
          return;
        }
        openPad('finance', nowMs);
      } else if (k === 'financeRepay') {
        if (pl.specialFinance <= 0) {
          audio.ui('error');
          return;
        }
        openPad('financeRepay', nowMs);
      }
      return;
    }
    if (k === 'EXIT' || k === 'ESC') {
      busy = true;
      say(BK_CLERK.bye, nowMs);
      pendingFinish = {
        ans: undefined,
        stage: 'bye',
        stageAt: nowMs,
        byeLine: BK_CLERK.bye,
        byeDelay: 700,
        rollFrom: { ...shown },
        rollTo: { ...shown },
      };
      return;
    }
    if (k === 'room' && fin) {
      inRoom = true;
      hallFocus = 0;
      roomFinShown = getFinance();
      say(BK_CHAIRMAN.hello, nowMs);
      return;
    }
    if (k === 'borrow') {
      if (!ask.canBorrow) {
        say(BK_CLERK.noLoan((pl.noLoan & 0x7f) + 1), nowMs);
        audio.ui('error');
        return;
      }
      if (ask.maxLoan <= 0) {
        say(BK_CLERK.overLimit, nowMs);
        audio.ui('error');
        return;
      }
      openPad('borrow', nowMs);
    } else if (k === 'repay') {
      if (pl.loan <= 0) {
        say('您目前沒有\n任何貸款喔！', nowMs);
        audio.ui('error');
        return;
      }
      openPad('repay', nowMs);
    }
  };

  // Number pad screen rect (Panel#21 scaled 1.62x at design (652, 30) -> head + pad)
  const PK = 1.62 * S;
  const padBoxX = sx(652 + (212 - 128 * 1.62) * 0.5);
  const padBoxY = sy(64);

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (!greeted && !busy && !padFor && !inRoom && nowMs >= greetNextAt) {
        say(pl.noLoan ? BK_CLERK.noLoan((pl.noLoan & 0x7f) + 1) : BK_CLERK.serve, nowMs);
      }

      if (leaveRoomAt > 0) {
        if (nowMs >= leaveRoomAt || input.confirm || input.cancel || input.tapped) {
          if (input.tapped) input.consumeTap();
          leaveRoomAt = 0;
          busy = false;
          inRoom = false;
          hallFocus = 0;
          say(BK_CLERK.serve, nowMs);
        }
        return;
      }

      if (pendingFinish) {
        const pf = pendingFinish;
        const el = nowMs - pf.stageAt;
        const f = Math.min(1, el / 650);
        const e = 1 - Math.pow(1 - f, 3);
        shown.cash = Math.round(pf.rollFrom.cash + (pf.rollTo.cash - pf.rollFrom.cash) * e);
        shown.bank = Math.round(pf.rollFrom.bank + (pf.rollTo.bank - pf.rollFrom.bank) * e);
        shown.loan = Math.round(pf.rollFrom.loan + (pf.rollTo.loan - pf.rollFrom.loan) * e);
        const skip = el >= 200 && (input.confirm || input.cancel || input.tapped);
        if (skip && input.tapped) input.consumeTap();
        if (pf.stage === 'done') {
          if (el >= 1150 || skip) {
            pf.stage = 'bye';
            pf.stageAt = nowMs;
            say(pf.byeLine, nowMs);
          }
        } else if (el >= pf.byeDelay || skip) {
          finishNow(pf.ans);
        }
        return;
      }

      // Gamepad controls
      if (padFor) {
        if (input.left || input.right) {
          const dir = input.right ? 1 : -1;
          const step = Math.max(100, Math.floor(entry.max / 20 / 100) * 100 || 500);
          entry.set(entry.value + dir * step);
          audio.sfx(Sfx.slider);
        }
        if (input.up || input.down) {
          const qs = [...bkQuickAmounts(entry.max).map(q => q.v), entry.max];
          const uniq = Array.from(new Set([0, ...qs])).sort((a, b) => a - b);
          let idx = uniq.findIndex(v => v >= entry.value);
          if (idx < 0) idx = uniq.length - 1;
          if (input.up) idx = Math.min(uniq.length - 1, idx + 1);
          else idx = Math.max(0, idx - (uniq[idx] === entry.value ? 1 : 0));
          entry.set(uniq[idx] ?? 0);
          audio.sfx(Sfx.key);
        }
        if (input.btnPressed(BTN.TRIANGLE)) {
          entry.set(Math.floor(entry.max / 2 / 100) * 100 || Math.floor(entry.max * 0.5));
          audio.sfx(Sfx.key);
        } else if (input.btnPressed(BTN.SQUARE)) {
          pressCounter('MAX', nowMs);
        } else if (input.confirm) {
          pressCounter('ENTER', nowMs);
          return;
        } else if (input.cancel) {
          pressCounter('ESC', nowMs);
          return;
        }
      } else {
        const acts = inRoom ? getRoomActions() : getHallActions();
        if (input.left || input.up) {
          hallFocus = (hallFocus - 1 + acts.length) % acts.length;
          audio.ui('hover');
        } else if (input.right || input.down) {
          hallFocus = (hallFocus + 1) % acts.length;
          audio.ui('hover');
        }
        if (input.confirm) {
          pressCounter(acts[hallFocus], nowMs);
          return;
        }
        if (input.cancel) {
          pressCounter('EXIT', nowMs);
          return;
        }
      }

      // Touch hits when number pad is open
      if (padFor) {
        // Slider drag
        const slX = padBoxX + 12 * PK;
        const slY = padBoxY + 40 * PK;
        const slW = 103 * PK;
        const slH = 22 * PK;
        if (input.touchDown && input.tx >= slX - 8 && input.tx <= slX + slW + 8 && input.ty >= slY - 4 && input.ty <= slY + slH + 4) {
          const f = Math.max(0, Math.min(1, (input.tx - slX) / slW));
          const nv = f >= 0.99 ? entry.max : Math.round((entry.max * f) / 100) * 100;
          if (nv !== entry.value) {
            entry.set(nv);
            audio.sfx(Sfx.slider);
          }
          if (input.tapped) input.consumeTap();
          return;
        }
        if (!input.tapped) return;
        // Close red X
        if (input.hitTap(padBoxX + 108 * PK, padBoxY - 12 * PK, 28 * PK, 28 * PK)) {
          input.consumeTap();
          pressCounter('ESC', nowMs);
          return;
        }
        // MAX / ENTER
        if (input.hitTap(padBoxX + 8 * PK, padBoxY + 63 * PK, 49 * PK, 25 * PK)) {
          input.consumeTap();
          pressCounter('MAX', nowMs);
          return;
        }
        if (input.hitTap(padBoxX + 64 * PK, padBoxY + 63 * PK, 57 * PK, 25 * PK)) {
          input.consumeTap();
          pressCounter('ENTER', nowMs);
          return;
        }
        for (const [k, , kx, ky] of BK_PAD_KEYS) {
          if (input.hitTap(padBoxX + kx * PK, padBoxY + ky * PK, 33 * PK, 17 * PK)) {
            input.consumeTap();
            pressCounter(k, nowMs);
            return;
          }
        }
        // Left-side 2x2 quick chips
        const qs = bkQuickAmounts(entry.max);
        for (let i = 0; i < qs.length; i++) {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const cx = sx(6 + col * 104);
          const cy = sy(344 + row * 44);
          if (input.hitTap(cx, cy, 96 * S, 36 * S)) {
            input.consumeTap();
            entry.set(qs[i].v);
            audio.sfx(Sfx.key);
            return;
          }
        }
        return;
      }

      if (!input.tapped) return;
      if (inRoom) {
        if (input.hitTap(hx(11), hy(305), 114 * S, 40 * S)) {
          input.consumeTap();
          pressCounter('finance', nowMs);
        } else if (input.hitTap(hx(11), hy(362), 114 * S, 40 * S)) {
          input.consumeTap();
          pressCounter('financeRepay', nowMs);
        } else if (input.hitTap(hx(11), hy(419), 80 * S, 40 * S)) {
          input.consumeTap();
          pressCounter('EXIT', nowMs);
        }
      } else {
        if (input.hitTap(hx(297), hy(324), 125 * S, 42 * S)) {
          input.consumeTap();
          pressCounter('borrow', nowMs);
        } else if (input.hitTap(hx(476), hy(326), 122 * S, 42 * S)) {
          input.consumeTap();
          pressCounter('repay', nowMs);
        } else if (input.hitTap(hx(481), hy(406), 142 * S, 62 * S)) {
          input.consumeTap();
          pressCounter('EXIT', nowMs);
        } else if (fin && input.hitTap(hx(266), hy(30), 336 * S, 266 * S)) {
          input.consumeTap();
          pressCounter('room', nowMs);
        }
      }
    },
    render(nowMs) {
      drawBankPurpleBackdrop();
      const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.005);

      // Left column (x=0, w=212): Title Pill + Panel#23.15 Account Card + Tags OR Quick Chips
      drawBankTitlePill(sx(24), sy(0), 164 * S, 36 * S, inRoom ? '董事長室' : '銀行櫃台', Math.round(19 * S));
      drawBankAccountCard(sx(6), sy(48), S, pl.character, game.name(pl.id), shown, {
        cash: !!pendingFinish && shown.cash !== pl.cash,
        bank: !!pendingFinish && shown.bank !== pl.bank,
        loan: !!pendingFinish && shown.loan !== pl.loan,
      });

      if (padFor) {
        // 2x2 quick amount chips under card (upstream .bk-dock-quick)
        const qs = bkQuickAmounts(entry.max);
        for (let i = 0; i < qs.length; i++) {
          const col = i % 2;
          const row = Math.floor(i / 2);
          drawBankChip(sx(6 + col * 104), sy(344 + row * 44), 96 * S, 36 * S, qs[i].label, entry.value === qs[i].v && entry.max > 0, Math.round(16 * S));
        }
      } else {
        // Info tags (due date / credit limit / suspended lending)
        const tagList: { b: string; v: string; em?: string; kind: 'norm' | 'ok' | 'warn' }[] = [];
        if (inRoom) {
          tagList.push({ b: '特別融資', v: '無利息', em: '無期限', kind: 'norm' });
          if (pl.noLoan) tagList.push({ b: '暫停放款', v: '不能週轉', kind: 'warn' });
        } else {
          if (pl.loan > 0 && pl.loanDue > 0) {
            const d = Math.max(0, daysBetween(game.date, pl.loanDue));
            tagList.push({ b: '還款日', v: format(pl.loanDue), em: `剩${d}天`, kind: d <= 3 ? 'warn' : 'norm' });
          } else if (pl.loan > 0) {
            tagList.push({ b: '貸款中', v: '無期限', kind: 'norm' });
          } else {
            tagList.push({ b: '無貸款', v: '每月1日加息10%', kind: 'ok' });
          }
          tagList.push({ b: '可貸額度', v: money(ask.maxLoan), kind: 'norm' });
          if (pl.noLoan) {
            tagList.push({ b: '暫停放款', v: `剩${(pl.noLoan & 0x7f) + 1}天`, kind: 'warn' });
          }
        }
        let ty = sy(340);
        for (const tg of tagList) {
          const th = 30 * S;
          const tw = 212 * S;
          const bg = tg.kind === 'warn' ? argb(195, 160, 20, 60) : argb(145, 20, 10, 50);
          const bd = tg.kind === 'warn' ? 0xffffb0c8 : argb(150, 255, 255, 255);
          draw.roundRect(sx(0), ty, tw, th, 13 * S, bd);
          draw.roundRect(sx(0) + 1.5, ty + 1.5, tw - 3, th - 3, 12 * S, bg);
          const bCol = tg.kind === 'ok' ? 0xff8af59a : 0xffffd84a;
          const px = Math.round(13 * S);
          draw.text(tg.b, sx(10), ty + 6 * S, px, bCol, 0);
          draw.textRight(tg.em ? `${T(tg.v)} ${T(tg.em)}` : T(tg.v), sx(202), ty + 6 * S, px, tg.em ? 0xff9ef0ff : 0xffffffff, 0, false);
          ty += th + 6 * S;
        }
      }

      // Right: 640x480 Bank Hall (Panel#23.0) or Chairman Room (Panel#23.2) at (228, 0)
      draw.roundRect(hx(0) - 2, hy(0) - 2, 640 * S + 4, 480 * S + 4, 12 * S, argb(140, 0, 0, 0));
      draw.pushClip(hx(0), hy(0), 640 * S, 480 * S);
      if (!inRoom) {
        bank.drawSpriteInBox('Panel', 23, 0, hx(0), hy(0), 640 * S, 480 * S, 0xffffffff, true, 'stretch');
        if (!fin) {
          // Closed Venetian blinds over chairman window (anchored at (320, 240))
          bank.drawSprite('Panel', 23, 1, hx(320), hy(240), S, 0xffffffff, false, true);
        } else {
          // Open chairman window + golden glow + desk plate
          const roomFoc = !padFor && getHallActions()[hallFocus] === 'room';
          const ga = Math.round((roomFoc ? 240 : 120 * pulse));
          draw.strokeRoundRect(hx(266), hy(30), 336 * S, 266 * S, 5, roomFoc ? 4 : 2.5, argb(ga, 255, 210, 63));
          draw.textCenter('特別融資', hx(487), hy(254), Math.round(13 * S), 0xff808080, 0);
        }

        // Two counter paper slips: 申請貸款 [297,324,125,42] & 償還貸款 [476,326,122,42]
        if (!padFor) {
          const acts = getHallActions();
          const curAct = acts[hallFocus];
          const canLoan = ask.canBorrow && ask.maxLoan > 0;
          const slipDefs: readonly ['borrow' | 'repay', number, number, number, number, string, boolean][] = [
            ['borrow', 297, 324, 125, 42, '申請貸款', canLoan],
            ['repay', 476, 326, 122, 42, '償還貸款', pl.loan > 0],
          ];
          for (const [k, rx, ry, rw, rh, lbl, ok] of slipDefs) {
            const foc = curAct === k;
            if (ok || foc) {
              const a = foc ? 250 : Math.round(160 * pulse);
              draw.strokeRoundRect(hx(rx + 4), hy(ry + 2), (rw - 8) * S, (rh - 4) * S, 6, foc ? 3.5 : 2.5, argb(a, 255, 210, 63));
            }
            const px = Math.round(23 * S);
            const th = texts.get(T(lbl), px, 0, false)?.h ?? px;
            draw.textCenter(lbl, hx(rx + rw * 0.5), Math.round(hy(ry) + (rh * S - th) * 0.5), px, ok ? 0xff101010 : argb(100, 16, 16, 16), 0);
          }
          if (!ask.canBorrow) {
            bank.drawSprite('Panel', 23, 23, hx(359), hy(345), S * 1.45, 0xffffffff, false, true);
          }

          // EXIT area over painted hall EXIT [481, 406, 142, 62]
          const exitFoc = curAct === 'EXIT';
          if (isCnHall) {
            draw.roundRect(hx(487), hy(410), 130 * S, 54 * S, 8, 0xffe6b448);
            draw.roundRectGradV(hx(489), hy(412), 126 * S, 50 * S, 7, 0xff8e1c15, 0xff560b08);
            draw.textCenter('離　開', hx(552), hy(422), Math.round(24 * S), 0xffffe3a0, 1);
          }
          draw.strokeRoundRect(hx(481), hy(406), 142 * S, 62 * S, 8, exitFoc ? 3.5 : 2, argb(exitFoc ? 255 : Math.round(150 * pulse), 255, 210, 63));
        }

        // Clerk's heart speech bubble (Panel#23.21 at (240, 80, 195, 142), optical center 0.568, 0.5)
        const talkT = Math.min(1, (nowMs - sayAt) / 260);
        const pop = 0.86 + 0.14 * Math.min(1, talkT * 1.15);
        const bw = 195 * S * pop;
        const bh = 142 * S * pop;
        const bx = hx(240);
        const by = hy(80 + 71 * (1 - pop));
        bank.drawSpriteInBox('Panel', 23, 21, bx, by, bw, bh, 0xffffffff, true, 'stretch');
        const lns = T(sayText).split('\n').filter(Boolean);
        const px = Math.round(16 * S);
        const lh = Math.round(21 * S);
        const cx = bx + bw * 0.568;
        const cy0 = Math.round(by + bh * 0.5 - (lns.length * lh) * 0.5);
        for (let i = 0; i < lns.length; i++) {
          draw.textFit(lns[i], Math.round(cx - 72 * S), cy0 + i * lh, Math.round(144 * S), px, 0xff2a0a10, 0, 'center', false);
        }
      } else {
        // Chairman's Room (Panel#23.2 full 640x480)
        bank.drawSpriteInBox('Panel', 23, 2, hx(0), hy(0), 640 * S, 480 * S, 0xffffffff, true, 'stretch');
        draw.textCenter('特別融資', hx(433), hy(424), Math.round(21 * S), 0xff101010, 0);

        // Statistics board (Panel#23.20 at (10, 125, 137, 165))
        bank.drawSpriteInBox('Panel', 23, 20, hx(10), hy(125), 137 * S, 165 * S, 0xffffffff, true, 'stretch');
        const rf = roomFinShown ?? { total: 0, used: 0, left: 0 };
        const boardRows: [string, number][] = [
          ['客戶存款總額', rf.total],
          ['目前融資金額', rf.used],
          ['尚可融資金額', rf.left],
        ];
        boardRows.forEach(([lbl, val], idx) => {
          draw.textCenter(lbl, hx(78), hy(139 + 48 * idx), Math.round(14 * S), 0xff202020, 0);
          draw.textFit(money(val), hx(16), hy(162 + 48 * idx), 112 * S, Math.round(14 * S), 0xfff0f0f0, 1, 'right', false);
        });

        // Room action buttons: 週轉現金 (11,305), 歸還款項 (11,362), EXIT (11,419)
        const rAct = getRoomActions()[hallFocus];
        const canLend = !pl.noLoan && rf.left > 0;
        const rBtns: readonly ['finance' | 'financeRepay', number, string, boolean][] = [
          ['finance', 305, '週轉現金', canLend],
          ['financeRepay', 362, '歸還款項', rf.used > 0],
        ];
        for (const [rk, ry, rLbl, rOk] of rBtns) {
          const foc = !padFor && rAct === rk;
          bank.drawSpriteInBox('Panel', 23, foc ? 17 : 16, hx(11), hy(ry), 114 * S, 40 * S, 0xffffffff, true, 'stretch');
          if (rOk || foc) {
            draw.strokeRoundRect(hx(11), hy(ry), 114 * S, 40 * S, 8, foc ? 3 : 2, argb(foc ? 255 : Math.round(150 * pulse), 255, 210, 63));
          }
          draw.textCenter(rLbl, hx(68), hy(ry + 10), Math.round(18 * S), rOk ? 0xfff0f0f0 : argb(128, 240, 240, 240), 1);
        }
        if (pl.noLoan) {
          bank.drawSprite('Panel', 23, 23, hx(67), hy(324), S * 1.45, 0xffffffff, false, true);
        }
        const reFoc = !padFor && rAct === 'EXIT';
        bank.drawSpriteInBox('Panel', 23, reFoc ? 19 : 18, hx(11), hy(419), 80 * S, 40 * S, 0xffffffff, true, 'stretch');
        if (reFoc) draw.strokeRoundRect(hx(11), hy(419), 80 * S, 40 * S, 8, 3, 0xffffd23f);

        // Chairman's speech box (Panel#23.22 at (214, 50, 250, 110), optical center 0.499, 0.43)
        bank.drawSpriteInBox('Panel', 23, 22, hx(214), hy(50), 250 * S, 110 * S, 0xffffffff, true, 'stretch');
        const lns = T(sayText).split('\n').filter(Boolean);
        const px = Math.round(18 * S);
        const lh = Math.round(23 * S);
        const cy0 = Math.round(hy(50) + 110 * S * 0.43 - (lns.length * lh) * 0.5);
        for (let i = 0; i < lns.length; i++) {
          draw.textFit(lns[i], Math.round(hx(224)), cy0 + i * lh, Math.round(230 * S), px, 0xff101010, 0, 'center', false);
        }
      }
      draw.popClip();

      // Panel#21 Number Pad overlay dock at design (652, 30) when active!
      if (padFor) {
        const headLbl =
          padFor === 'borrow'
            ? `${T('申請貸款')} ${T('上限')} ${money(ask.maxLoan)}`
            : padFor === 'repay'
              ? `${T('償還貸款')} ${money(pl.loan)}`
              : padFor === 'finance'
                ? `${T('週轉現金')} ${money(entry.max)}`
                : `${T('歸還款項')} ${money(pl.specialFinance)}`;
        drawBankTitlePill(sx(646), sy(26), 218 * S, 30 * S, headLbl, Math.round(13 * S));

        const shakeX = nowMs < shakeUntil ? Math.sin((shakeUntil - nowMs) * 0.08) * 5 : 0;
        const px0 = padBoxX + shakeX;
        const py0 = padBoxY;
        draw.roundRect(px0 + 4, py0 + 6, 128 * PK, 192 * PK, 10, argb(125, 0, 0, 0));
        bank.drawSpriteInBox('Panel', 21, 0, px0, py0, 128 * PK, 192 * PK, 0xffffffff, true, 'stretch');

        // LCD readout window [13, 12, 101, 21]
        const lcdPx = Math.round(15 * PK);
        draw.textRight('8888888888', px0 + 112 * PK, py0 + 13 * PK, lcdPx, argb(28, 11, 61, 39), 0, false);
        draw.textFit(String(entry.value), px0 + 14 * PK, py0 + 13 * PK, 98 * PK, lcdPx, 0xff0b3d27, 0, 'right', false);

        // Slider (Panel#21.1 at [12, 44, 103, 13])
        bank.drawSpriteInBox('Panel', 21, 1, px0 + 12 * PK, py0 + 44 * PK, 103 * PK, 13 * PK, 0xff6e8e78, true, 'stretch');
        if (entry.frac > 0) {
          bank.drawSpriteSubRect('Panel', 21, 1, 0, 0, entry.frac, 1, px0 + 12 * PK, py0 + 44 * PK, 103 * PK * entry.frac, 13 * PK, 0xffffffff);
        }

        // Pressed key overlays (Panel#21.2..15)
        if (keyDown === 'MAX' && nowMs < keyDownUntil) {
          bank.drawSpriteInBox('Panel', 21, 2, px0 + 8 * PK, py0 + 63 * PK, 49 * PK, 25 * PK, 0xffffffff, true, 'stretch');
        }
        if (keyDown === 'ENTER' && nowMs < keyDownUntil) {
          bank.drawSpriteInBox('Panel', 21, 3, px0 + 64 * PK, py0 + 63 * PK, 57 * PK, 25 * PK, 0xffffffff, true, 'stretch');
        }
        for (const [k, f, kx, ky] of BK_PAD_KEYS) {
          if (keyDown === k && nowMs < keyDownUntil) {
            bank.drawSpriteInBox('Panel', 21, f, px0 + kx * PK, py0 + ky * PK, 33 * PK, 17 * PK, 0xffffffff, true, 'stretch');
          }
        }

        // Glossy red circular close button at (113, -9)
        const cx = px0 + 124 * PK;
        const cy = py0 + 2 * PK;
        const cr = 11 * PK;
        draw.circle(cx, cy + 2, cr, 0xff4a1010);
        draw.circle(cx, cy, cr - 1.5, 0xfff2433a);
        draw.textCenter('×', cx, cy - Math.round(9 * PK), Math.round(14 * PK), 0xffffffff, 0, false);
      }

      // Clean touch-first bank counter view (Vita buttons remain silently mapped)
    },
  };
}

// ---------------------------------------------------------------------------
// 5. 1:1 Upstream Card & Tool Shop (Panel#10 + Panel#11, 640x480 Landscape!)
// ---------------------------------------------------------------------------
const SHOP_LINES = [
  {
    hello: '有什麼我能\n為你服務的嗎？',
    pick: '請挑選你想要\n兌換的卡片。',
    poor: '抱歉！\n你的點數不足！',
    full: '對不起！\n您的卡片欄已滿！',
    bye: '歡迎下次再來！',
  },
  {
    hello: '歡迎光臨\n道具店！',
    pick: '您要兌換\n什麼道具？',
    poor: '對不起，\n您的點券不夠！',
    full: '很抱歉！您的\n道具欄已滿！',
    bye: '謝謝惠顧！',
  },
] as const;

const SHOP_TOOL_TEXT: Record<number, string> = {
  1: '往前走九步，清掉路上的路障、地雷與炸彈',
  2: '放在路上，經過的人會被擋下來',
  3: '埋在路上，停在上面的人被炸傷住院',
  4: '放在路上，停下的人會背著它走，時間到就爆炸',
  5: '騎上機車，可以擲兩顆骰子',
  6: '開上汽車，可以擲三顆骰子',
  7: '炸毀目標一帶的建築，附近的人送醫',
  8: '指定下一次擲出的點數',
  9: '替一塊土地加蓋一層房子',
  10: '時光倒流，回到擲骰之前',
  11: '把人物或建築傳送到別的地方',
  12: '開工程車上路，幾回合內只能慢慢走',
  13: '整個畫面範圍內，建築全部充公',
};

const shopSession = {
  playerId: -1,
  page: 0 as 0 | 1,
  pane: 0 as 0 | 1, // 0 = shelf, 1 = bag
  shelfIdx: 0,
  bagIdx: 0,
  visited: [false, false] as [boolean, boolean],
  lastAt: 0,
  floatTxt: '',
  floatPlus: false,
  floatAt: 0,
};

export function createShopModal(
  game: Game,
  ask: Extract<Ask, { t: 'shop' }>,
  resolve: (ans: Answer) => void,
): ModalView {
  audio.pushTheme(Theme.shop);
  bank.warmSprite('Panel', 10, false);
  bank.warmSprite('Panel', 11, false);
  const pl = game.players[ask.p];
  const nowInit = performance.now();
  const continuing = shopSession.playerId === ask.p && nowInit - shopSession.lastAt < 12000;
  if (!continuing) {
    shopSession.playerId = ask.p;
    shopSession.page = 0;
    shopSession.pane = 0;
    shopSession.shelfIdx = 0;
    shopSession.bagIdx = 0;
    shopSession.visited = [false, false];
    shopSession.floatTxt = '';
  }
  shopSession.lastAt = nowInit;

  let page: 0 | 1 = shopSession.page;
  let pane: 0 | 1 = shopSession.pane;
  let shelfIdx = shopSession.shelfIdx;
  let bagIdx = shopSession.bagIdx;
  let showInfo = false;
  let sayText = '';
  let sayUntil = 0;
  let sayAt = nowInit;
  let nextSayText = '';
  let crossUntil = 0;
  let hopAt = continuing ? nowInit : 0;
  let slideAt = 0;
  let tabDownUntil = 0;
  let exitDownUntil = 0;
  let leavingAt = 0;

  const say = (text: string, ms: number, cross = false, thenText = '') => {
    const t = performance.now();
    sayText = text;
    sayAt = t;
    sayUntil = t + ms;
    nextSayText = thenText;
    if (cross) crossUntil = t + 650;
    audio.speakLine(undefined, text);
  };

  const enterPage = (first: boolean) => {
    const L = SHOP_LINES[page];
    shopSession.visited[page] = true;
    if (first) {
      slideAt = performance.now();
      say(L.hello, 1700, false, L.pick);
    } else {
      say(L.pick, 1800);
    }
  };

  if (!continuing) {
    enterPage(true);
  }

  // Exact 640x480 landscape stage centered in 960x544!
  const S = SCREEN_H / 480; // 1.13333
  const STAGE_W640 = Math.round(640 * S); // 725
  const OX = Math.round((SCREEN_W - STAGE_W640) * 0.5); // 117
  const sx = (lx: number) => OX + lx * S;
  const sy = (ly: number) => ly * S;

  // Build shelf entries for current page
  const getShelfRows = () => {
    if (page === 0) {
      const stack = stackOf(game);
      return ask.cards.map((id, idx) => {
        const price = id > 0 ? cardPrice(id) : 0;
        const hellBlocked = id > 0 && game.cards.hellHeld(pl, id);
        const full = id > 0 && (!handRoom(pl.cards, id, stack) || hellBlocked);
        return {
          kind: 'card' as const,
          idx,
          id,
          name: id > 0 ? cardName(id) : '已售出',
          price,
          sold: id <= 0,
          poor: id > 0 && ask.points < price,
          full,
          hellBlocked,
          always: id > 0 && !!ask.always?.includes(id),
          desc: id > 0 ? (cardDef(id)?.text ?? '') : '此欄位已售出',
        };
      });
    }
    return ask.tools.map((id, idx) => {
      const d = id > 0 ? TOOLS[id - 1] : undefined;
      const held = id > 0 ? (pl.tools[id - 1] ?? 0) : 0;
      const price = d?.price ?? 0;
      return {
        kind: 'tool' as const,
        idx,
        id,
        name: d?.name ?? '已售出',
        price,
        held,
        sold: id <= 0 || !d,
        poor: id > 0 && ask.points < price,
        full: id > 0 && held >= MAX_HELD,
        hellBlocked: false,
        always: false,
        desc: id > 0 ? (SHOP_TOOL_TEXT[id] ?? d?.name ?? '') : '此欄位已售出',
      };
    });
  };

  const getBagItems = () => {
    if (page === 0) {
      const stacks = handStacks(pl.cards, stackOf(game));
      return stacks.slice(0, 15).map(st => ({
        kind: 'card' as const,
        id: st.id,
        firstIdx: st.first,
        count: st.n,
        name: cardName(st.id),
        price: cardPrice(st.id),
        sell: sellPrice(cardPrice(st.id)),
        locked: false,
        desc: cardDef(st.id)?.text ?? '',
      }));
    }
    const list: {
      kind: 'tool';
      id: number;
      firstIdx: number;
      count: number;
      name: string;
      price: number;
      sell: number;
      locked: boolean;
      desc: string;
    }[] = [];
    for (const d of TOOLS) {
      const n = pl.tools[d.id - 1] ?? 0;
      if (n <= 0) continue;
      list.push({
        kind: 'tool',
        id: d.id,
        firstIdx: d.id,
        count: n,
        name: d.name,
        price: d.price,
        sell: sellPrice(d.price),
        locked: game.tools.unsellable(d.id),
        desc: SHOP_TOOL_TEXT[d.id] ?? d.name,
      });
      if (list.length >= 15) break;
    }
    return list;
  };

  const finishAnswer = (ans: Answer, floatTxt?: string, floatPlus = false) => {
    if (ans === -1) {
      shopSession.playerId = -1;
    } else {
      shopSession.playerId = ask.p;
      shopSession.page = page;
      shopSession.pane = pane;
      shopSession.shelfIdx = shelfIdx;
      shopSession.bagIdx = bagIdx;
      shopSession.lastAt = performance.now();
      if (floatTxt) {
        shopSession.floatTxt = floatTxt;
        shopSession.floatPlus = floatPlus;
        shopSession.floatAt = performance.now();
      }
    }
    audio.popTheme();
    resolve(ans);
  };

  const switchPage = (nowMs: number) => {
    if (leavingAt > 0) return;
    tabDownUntil = nowMs + 130;
    page = page === 0 ? 1 : 0;
    shelfIdx = 0;
    bagIdx = 0;
    showInfo = false;
    audio.ui('click');
    enterPage(!shopSession.visited[page]);
  };

  const startLeave = (nowMs: number) => {
    if (leavingAt > 0) return;
    exitDownUntil = nowMs + 160;
    hopAt = nowMs;
    say(SHOP_LINES[page].bye, 1500);
    audio.ui('no');
    leavingAt = nowMs + 680;
  };

  const tryBuy = (idx: number) => {
    if (leavingAt > 0) return;
    const rows = getShelfRows();
    const it = rows[idx];
    if (!it || it.sold) return;
    const L = SHOP_LINES[page];
    if (it.poor) {
      say(L.poor, 2000, true);
      audio.ui('error');
      return;
    }
    if (it.hellBlocked) {
      say('地獄難度：\n這種卡每人只能有一張！', 2000, true);
      audio.ui('error');
      return;
    }
    if (it.full) {
      say(L.full, 2000, true);
      audio.ui('error');
      return;
    }
    audio.ui('yes');
    finishAnswer({ buy: it.kind, index: it.idx }, `-${it.price}`, false);
  };

  const trySell = (idx: number) => {
    if (leavingAt > 0) return;
    const items = getBagItems();
    const it = items[idx];
    if (!it) return;
    if (it.locked) {
      say('地獄難度：\n研究所的道具\n不能賣回商店', 2400, true);
      audio.ui('error');
      return;
    }
    audio.ui('yes');
    if (it.kind === 'card') {
      finishAnswer({ sell: 'card', index: it.firstIdx }, `+${it.sell}`, true);
    } else {
      finishAnswer({ sell: 'tool', id: it.id }, `+${it.sell}`, true);
    }
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (leavingAt > 0) {
        if (nowMs >= leavingAt || (nowMs >= leavingAt - 480 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          audio.stopSpeech();
          finishAnswer(-1);
        }
        return;
      }

      if (sayText && nowMs >= sayUntil) {
        if (nextSayText) {
          const nxt = nextSayText;
          nextSayText = '';
          say(nxt, 1900);
        } else {
          sayText = '';
        }
      }

      const rows = getShelfRows();
      const bag = getBagItems();
      const manyCards = page === 0 && rows.length > 15;
      const perCol = manyCards ? Math.ceil(rows.length / 2) : rows.length;
      if (rows.length > 0) shelfIdx = Math.max(0, Math.min(rows.length - 1, shelfIdx));
      if (bag.length > 0) bagIdx = Math.max(0, Math.min(bag.length - 1, bagIdx));

      // L/R switches Card Room <-> Tool Room
      if (input.btnPressed(BTN.L) || input.btnPressed(BTN.R)) {
        switchPage(nowMs);
        return;
      }
      // TRIANGLE toggles big item description card
      if (input.btnPressed(BTN.TRIANGLE)) {
        showInfo = !showInfo;
        audio.ui('click');
      }
      // SQUARE / SELECT toggles Shelf <-> Bag focus
      if (input.btnPressed(BTN.SQUARE) || input.btnPressed(BTN.SELECT)) {
        pane = pane === 0 ? 1 : 0;
        audio.ui('hover');
      }

      if (pane === 0) {
        if (rows.length > 0) {
          if (input.up) {
            shelfIdx = (shelfIdx - 1 + rows.length) % rows.length;
            audio.ui('hover');
          } else if (input.down) {
            shelfIdx = (shelfIdx + 1) % rows.length;
            audio.ui('hover');
          } else if (input.right) {
            if (manyCards && shelfIdx < perCol && shelfIdx + perCol < rows.length) {
              shelfIdx += perCol;
            } else if (bag.length > 0) {
              pane = 1;
            }
            audio.ui('hover');
          } else if (input.left) {
            if (manyCards && shelfIdx >= perCol) {
              shelfIdx -= perCol;
              audio.ui('hover');
            }
          }
        }
        if (input.confirm) {
          tryBuy(shelfIdx);
          return;
        }
      } else {
        if (!bag.length) {
          if (input.left) {
            pane = 0;
            audio.ui('hover');
          }
        } else {
          if (input.left) {
            if (bagIdx % 5 === 0) pane = 0;
            else bagIdx--;
            audio.ui('hover');
          } else if (input.right) {
            bagIdx = (bagIdx + 1) % bag.length;
            audio.ui('hover');
          } else if (input.up) {
            bagIdx = (bagIdx - 5 + bag.length) % bag.length;
            audio.ui('hover');
          } else if (input.down) {
            bagIdx = (bagIdx + 5) % bag.length;
            audio.ui('hover');
          }
          if (input.confirm) {
            trySell(bagIdx);
            return;
          }
        }
      }

      if (input.cancel) {
        startLeave(nowMs);
        return;
      }

      if (!input.tapped) return;
      // Corner switch tab (542, 13, 85, 85)
      if (input.hitTap(sx(542), sy(13), 85 * S, 85 * S)) {
        input.consumeTap();
        switchPage(nowMs);
        return;
      }
      // EXIT button (556, 246, 80, 40)
      if (input.hitTap(sx(556), sy(246), 80 * S, 40 * S)) {
        input.consumeTap();
        startLeave(nowMs);
        return;
      }
      // Shelf rows touch hits
      if (page === 0) {
        const step = manyCards ? Math.min(25, Math.floor(378 / Math.max(1, perCol))) : 25;
        for (let i = 0; i < rows.length; i++) {
          const rx = 5 + (manyCards ? 13 + 99 * Math.floor(i / perCol) : 14);
          const ry = 10 + (manyCards ? 70 + step * (i % perCol) : 70 + 25 * i);
          const rw = manyCards ? 97 : 194;
          const rh = manyCards ? step - 2 : 23;
          if (input.hitTap(sx(rx), sy(ry), rw * S, rh * S)) {
            input.consumeTap();
            pane = 0;
            shelfIdx = i;
            tryBuy(i);
            return;
          }
        }
      } else {
        for (let i = 0; i < rows.length; i++) {
          const rx = 5 + 18;
          const ry = 10 + 83 + 45 * i;
          if (input.hitTap(sx(rx), sy(ry), 186 * S, 42 * S)) {
            input.consumeTap();
            pane = 0;
            shelfIdx = i;
            tryBuy(i);
            return;
          }
        }
      }
      // Bag 5x3 touch hits (bag at 227, 293; cell k at 7 + 80*(k%5), 7 + 56*floor(k/5), 76x52)
      for (let k = 0; k < bag.length; k++) {
        const cx = 227 + 7 + 80 * (k % 5);
        const cy = 293 + 7 + 56 * Math.floor(k / 5);
        if (input.hitTap(sx(cx), sy(cy), 76 * S, 52 * S)) {
          input.consumeTap();
          pane = 1;
          bagIdx = k;
          trySell(k);
          return;
        }
      }
    },
    render(nowMs) {
      // Ambient purple side bezels matching upstream shop.css
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, page === 0 ? 0xff2b1d4a : 0xff3b2618, 0xff140c24, 10);
      draw.roundRect(OX - 6, 0, STAGE_W640 + 12, SCREEN_H, 4, 0xff8a3bd1);
      draw.roundRect(OX - 3, 0, STAGE_W640 + 6, SCREEN_H, 2, 0xffffa21f);

      const rows = getShelfRows();
      const bag = getBagItems();
      const manyCards = page === 0 && rows.length > 15;
      const perCol = manyCards ? Math.ceil(rows.length / 2) : rows.length;

      // Slide-in animation on first visit to a page (0.45s cubic ease-out)
      const slideU = slideAt > 0 ? Math.min(1, (nowMs - slideAt) / 450) : 1;
      const slideEase = 1 - Math.pow(1 - slideU, 3);
      const shelfOffX = (1 - slideEase) * -230;
      const bagOffX = (1 - slideEase) * 420;

      draw.pushClip(OX, 0, STAGE_W640, SCREEN_H);
      // 1. Room background (Panel#10.0 Card / Panel#10.16 Tool)
      bank.drawSpriteInBox('Panel', 10, page * 16, sx(0), sy(0), 640 * S, 480 * S, 0xffffffff, true, 'stretch');

      // 2. Shopkeeper (Panel#10.2 witch at (372, 32) 173x448 / Panel#10.18 cap girl at (341, 11) 182x256)
      const kPos = page === 0 ? { x: 372, y: 32, w: 173, h: 448 } : { x: 341, y: 11, w: 182, h: 256 };
      let kDx = 0;
      let kDy = 0;
      if (nowMs < crossUntil) {
        kDx = Math.sin((crossUntil - nowMs) * 0.09) * 3;
      } else if (hopAt > 0 && nowMs - hopAt < 450) {
        kDy = -Math.sin(((nowMs - hopAt) / 450) * Math.PI) * 10;
      } else if (sayText && nowMs < sayUntil) {
        kDy = -Math.abs(Math.sin((nowMs - sayAt) * 0.011)) * 4;
      }
      bank.drawSpriteInBox('Panel', 10, 2 + page * 16, sx(kPos.x + kDx), sy(kPos.y + kDy), kPos.w * S, kPos.h * S, 0xffffffff, true, 'stretch');
      // Red anger mark when refusing
      if (nowMs < crossUntil) {
        const mx = sx(kPos.x + (page === 0 ? kPos.w * 0.3 : kPos.w * 0.76));
        const my = sy(kPos.y + (page === 0 ? 12 : 26));
        draw.strokeRoundRect(mx, my, 10 * S, 10 * S, 3, 2.5, 0xffff2a55);
        draw.strokeRoundRect(mx + 12 * S, my + 12 * S, 10 * S, 10 * S, 3, 2.5, 0xffff2a55);
      }

      // 3. Shelf (Panel#10.1 / 10.17 at (5, 10), 222x462)
      const shX = 5 + shelfOffX;
      const shY = 10;
      bank.drawSpriteInBox('Panel', 10, 1 + page * 16, sx(shX), sy(shY), 222 * S, 462 * S, 0xffffffff, true, 'stretch');
      if (page === 0) {
        // Amber card shelf face (10, 66, 202, 386)
        draw.roundRectGradV(sx(shX + 10), sy(shY + 66), 202 * S, 386 * S, 4 * S, 0xffffc76a, 0xfff79a3c, 0xffffb24e);
        const step = manyCards ? Math.min(25, Math.floor(378 / Math.max(1, perCol))) : 25;
        rows.forEach((it, i) => {
          const rx = shX + (manyCards ? 13 + 99 * Math.floor(i / perCol) : 14);
          const ry = shY + (manyCards ? 70 + step * (i % perCol) : 70 + 25 * i);
          const rw = manyCards ? 97 : 194;
          const rh = manyCards ? step - 2 : 23;
          const foc = pane === 0 && i === shelfIdx;
          const bgTop = it.sold
            ? argb(46, 255, 255, 255)
            : foc
              ? 0xfffffbe8
              : it.always
                ? argb(190, 226, 255, 232)
                : i % 2 === 0
                  ? argb(145, 255, 250, 230)
                  : argb(120, 255, 244, 214);
          const bgBot = it.sold
            ? argb(36, 255, 255, 255)
            : foc
              ? 0xffffe9b0
              : it.always
                ? argb(150, 170, 232, 190)
                : argb(95, 255, 226, 170);
          draw.roundRectGradV(sx(rx), sy(ry), rw * S, rh * S, 4 * S, bgTop, bgBot);
          if (foc) {
            draw.strokeRoundRect(sx(rx), sy(ry), rw * S, rh * S, 4 * S, 2, 0xffffffff);
            draw.strokeRoundRect(sx(rx) - 1, sy(ry) - 1, rw * S + 2, rh * S + 2, 5 * S, 1.5, 0xffc96a12);
          } else {
            draw.strokeRoundRect(sx(rx), sy(ry), rw * S, rh * S, 4 * S, 1, argb(90, 150, 70, 10));
          }

          const fontPx = Math.max(11, Math.round((manyCards ? 12 : 15) * S));
          const textY = Math.round(sy(ry) + (rh * S - fontPx) * 0.44);
          if (it.sold) {
            draw.text(it.name, sx(rx + 8), textY, fontPx, 0xff8a7a64, 0);
            draw.roundRect(sx(rx + rw - 44), sy(ry + 3), 40 * S, (rh - 6) * S, 5 * S, 0xffffffff);
            draw.roundRect(sx(rx + rw - 43), sy(ry + 4), 38 * S, (rh - 8) * S, 4 * S, 0xffd84a6a);
            draw.textCenter('SOLD', sx(rx + rw - 24), Math.round(sy(ry + 4) + ((rh - 8) * S - 10) * 0.4), Math.max(9, Math.round(10 * S)), 0xffffffff, 0, false);
          } else {
            const nmCol = it.poor || it.full ? argb(165, 90, 38, 0) : 0xff5a2600;
            const nmStr = it.always ? `${T(it.name)}∞` : T(it.name);
            draw.textFit(nmStr, sx(rx + (manyCards ? 4 : 9)), textY, (rw - (manyCards ? 36 : 58)) * S, fontPx, nmCol, 0, 'left', false);
            draw.textRight(money(it.price), sx(rx + rw - (manyCards ? 4 : 8)), textY, fontPx, it.poor ? 0xff9a9a9a : 0xffc22a1c, 0, false);
          }
        });
        if (!rows.length) {
          draw.textCenter('卡片賣完了', sx(shX + 111), sy(shY + 110), Math.round(17 * S), 0xff6a3a10, 0);
        }
      } else {
        // Cream tool shelf face (14, 80, 194, 367)
        draw.roundRectGradV(sx(shX + 14), sy(shY + 80), 194 * S, 367 * S, 4 * S, 0xffe9e2c9, 0xffd8cfb1);
        rows.forEach((it, i) => {
          const rx = shX + 18;
          const ry = shY + 83 + 45 * i;
          const rw = 186;
          const rh = 42;
          const foc = pane === 0 && i === shelfIdx;
          draw.roundRectGradV(
            sx(rx),
            sy(ry),
            rw * S,
            rh * S,
            5 * S,
            it.sold ? argb(50, 255, 255, 255) : foc ? 0xfffffbe8 : argb(165, 255, 255, 255),
            it.sold ? argb(30, 255, 255, 255) : foc ? 0xffffe9b0 : argb(95, 255, 255, 255),
          );
          if (foc) {
            draw.strokeRoundRect(sx(rx), sy(ry), rw * S, rh * S, 5 * S, 2, 0xffffffff);
            draw.strokeRoundRect(sx(rx) - 1, sy(ry) - 1, rw * S + 2, rh * S + 2, 6 * S, 1.5, 0xffc96a12);
          } else {
            draw.strokeRoundRect(sx(rx), sy(ry), rw * S, rh * S, 5 * S, 1, argb(95, 110, 85, 35));
          }
          if (it.sold) {
            draw.text('已售出', sx(rx + 46), sy(ry + 12), Math.round(15 * S), 0xff8a7a64, 0);
            draw.roundRect(sx(rx + rw - 52), sy(ry + 11), 46 * S, 20 * S, 6 * S, 0xffffffff);
            draw.roundRect(sx(rx + rw - 50), sy(ry + 13), 42 * S, 16 * S, 5 * S, 0xffd84a6a);
            draw.textCenter('SOLD', sx(rx + rw - 29), sy(ry + 15), Math.round(10 * S), 0xffffffff, 0, false);
          } else {
            draw.softGlowCircle(sx(rx + 23), sy(ry + 21), 19 * S, 0xffffff, 200, false);
            bank.drawSpriteInBox('Panel', 11, it.id + 1, sx(rx + 5), sy(ry + 3), 36 * S, 36 * S, 0xffffffff, true, 'contain');
            const nmCol = it.poor || it.full ? argb(160, 58, 42, 16) : 0xff3a2a10;
            draw.textFit(it.name, sx(rx + 46), sy(ry + 4), 86 * S, Math.round(16 * S), nmCol, 0, 'left');
            draw.textRight(money(it.price), sx(rx + rw - 8), sy(ry + 4), Math.round(15 * S), it.poor ? 0xff9a9a9a : 0xffc22a1c, 0, false);
            const heldTxt = `${T('持有')} ${it.held}/${MAX_HELD}`;
            draw.text(heldTxt, sx(rx + 46), sy(ry + 24), Math.round(12 * S), it.full ? 0xffc0203a : 0xff6a5530, 0, false);
          }
        });
        if (!rows.length) {
          draw.textCenter('道具賣完了', sx(shX + 111), sy(shY + 120), Math.round(17 * S), 0xff6a3a10, 0);
        }
      }

      // 4. Points Box (Panel#10.37 at (230, 246, 90, 40)), Owner Label Pill (326, 248, 224, 36), EXIT (556, 246, 80, 40)
      bank.drawSpriteInBox('Panel', 10, 37, sx(230), sy(246), 90 * S, 40 * S, 0xffffffff, true, 'stretch');
      draw.textRight(String(ask.points), sx(311), sy(255), Math.round(19 * S), 0xffffffff, 1, false);

      // Owner pill
      const lx = sx(326);
      const ly = sy(248);
      const lw = 224 * S;
      const lh = 36 * S;
      draw.roundRect(lx, ly + 3, lw, lh, lh * 0.5, 0xffc97a00);
      draw.roundRect(lx, ly, lw, lh, lh * 0.5, 0xffffffff);
      draw.roundRectGradV(lx + 2.5, ly + 2.5, lw - 5, lh - 5, lh * 0.5 - 2.5, 0xfffff07a, 0xffffbf2e);
      draw.circlePortrait(pl.character, lx + 17 * S, ly + lh * 0.5, 13 * S, 0xffffffff, 0xffffffff);
      const usedStr = page === 0 ? `${handSlots(pl.cards, stackOf(game))}/${HAND_LIMIT}` : `${bag.length}${T('種')}`;
      draw.textFit(game.name(pl.id), lx + 33 * S, ly + 9 * S, 64 * S, Math.round(13.5 * S), 0xffb3261e, 0, 'left');
      draw.text(page === 0 ? '卡片' : '道具', lx + 99 * S, ly + 9 * S, Math.round(13 * S), 0xff5a2d00, 0);
      draw.text(usedStr, lx + 131 * S, ly + 9 * S, Math.round(13 * S), 0xff2160cf, 0, false);
      draw.roundRect(lx + lw - 57 * S, ly + 8 * S, 51 * S, 20 * S, 10 * S, 0xffffffff);
      draw.textCenter('9折收購', lx + lw - 31.5 * S, ly + 10 * S, Math.round(11.5 * S), 0xff10a040, 0);

      // EXIT (Panel#10.35 / 36)
      bank.drawSpriteInBox('Panel', 10, nowMs < exitDownUntil ? 36 : 35, sx(556), sy(246), 80 * S, 40 * S, 0xffffffff, true, 'stretch');

      // 5. Ornate Gold 5x3 Bag at (227, 293, 412, 180)
      const bgX = 227 + bagOffX;
      const bgY = 293;
      draw.roundRect(sx(bgX - 2), sy(bgY - 2), 416 * S, 184 * S, 13 * S, 0xff6a3206);
      draw.roundRect(sx(bgX), sy(bgY), 412 * S, 180 * S, 12 * S, 0xfff6c445);
      draw.roundRect(sx(bgX + 3), sy(bgY + 3), 406 * S, 174 * S, 10 * S, 0xff8a4a0c);
      draw.roundRect(sx(bgX + 5), sy(bgY + 5), 402 * S, 170 * S, 9 * S, 0xffffe48a);
      draw.roundRectGradV(
        sx(bgX + 7),
        sy(bgY + 7),
        398 * S,
        166 * S,
        8 * S,
        page === 0 ? 0xff1f4f74 : 0xff7a4320,
        page === 0 ? 0xff133352 : 0xff4e2812,
      );

      for (let k = 0; k < 15; k++) {
        const cx = bgX + 7 + 80 * (k % 5);
        const cy = bgY + 7 + 56 * Math.floor(k / 5);
        draw.roundRect(sx(cx), sy(cy), 76 * S, 52 * S, 8 * S, argb(72, 0, 0, 0));
        draw.strokeRoundRect(sx(cx), sy(cy), 76 * S, 52 * S, 8 * S, 1, argb(40, 255, 255, 255));
      }

      if (!bag.length) {
        draw.textCenter(page === 0 ? '沒有卡片' : '沒有道具', sx(bgX + 206), sy(bgY + 80), Math.round(17 * S), 0xffffffff, 1);
      } else {
        bag.forEach((it, k) => {
          const cx = bgX + 7 + 80 * (k % 5);
          const cy = bgY + 7 + 56 * Math.floor(k / 5);
          const foc = pane === 1 && k === bagIdx;
          if (foc) {
            draw.roundRect(sx(cx), sy(cy), 76 * S, 52 * S, 8 * S, argb(78, 255, 255, 255));
            draw.strokeRoundRect(sx(cx), sy(cy), 76 * S, 52 * S, 8 * S, 2, 0xffffffff);
          }
          if (it.kind === 'card') {
            drawCardArt(it.id, sx(cx + 3), sy(cy + 3), 29 * S, 46 * S);
            draw.textFit(it.name, sx(cx + 33), sy(cy + 7), 41 * S, Math.round(12 * S), 0xffffffff, 1, 'center');
            draw.roundRectGradV(sx(cx + 35), sy(cy + 27), 38 * S, 16 * S, 7 * S, 0xffffe98a, 0xfff6b93a);
            draw.textCenter(`+${it.sell}`, sx(cx + 54), sy(cy + 28), Math.round(11.5 * S), 0xff4a2a00, 0, false);
            if (it.count > 1) {
              draw.roundRect(sx(cx + 14), sy(cy + 31), 22 * S, 15 * S, 7 * S, 0xffffffff);
              draw.roundRect(sx(cx + 15), sy(cy + 32), 20 * S, 13 * S, 6 * S, 0xffe2459a);
              draw.textCenter(`×${it.count}`, sx(cx + 25), sy(cy + 32), Math.round(10.5 * S), 0xffffffff, 0, false);
            }
          } else {
            bank.drawSpriteInBox('Panel', 11, it.id + 1, sx(cx + 17), sy(cy + 3), 42 * S, 34 * S, it.locked ? 0xff909090 : 0xffffffff, true, 'contain');
            if (!it.locked) {
              draw.roundRectGradV(sx(cx + 3), sy(cy + 33), 36 * S, 16 * S, 7 * S, 0xffffe98a, 0xfff6b93a);
              draw.textCenter(`+${it.sell}`, sx(cx + 21), sy(cy + 34), Math.round(11.5 * S), 0xff4a2a00, 0, false);
            }
            draw.textRight(`×${it.count}`, sx(cx + 72), sy(cy + 33), Math.round(13.5 * S), it.locked ? argb(170, 255, 255, 255) : 0xffffffff, 1, false);
          }
        });
      }

      // 6. Corner Room-Switch Tab (Panel#10.13/14 Card->Tool, Panel#10.29/30 Tool->Card at (542, 13, 85, 85))
      const tabFrame = (page === 0 ? 13 : 29) + (nowMs < tabDownUntil ? 1 : 0);
      bank.drawSpriteInBox('Panel', 10, tabFrame, sx(542), sy(13), 85 * S, 85 * S, 0xffffffff, true, 'stretch');

      // 7. Floating +/- points text above points box
      if (shopSession.floatTxt && nowMs - shopSession.floatAt < 1050) {
        const u = (nowMs - shopSession.floatAt) / 1050;
        const a = Math.round(255 * (1 - Math.max(0, (u - 0.5) * 2)));
        const fy = sy(240 - 34 * u);
        draw.textCenter(shopSession.floatTxt, sx(275), fy, Math.round(22 * S), shopSession.floatPlus ? argb(a, 16, 176, 72) : argb(a, 232, 36, 68), 1, false);
      }

      // 8. Shopkeeper Speech Bubble (positioned cleanly between shelf & shopkeeper so neither shelf nor face is blocked!)
      if (sayText && nowMs < sayUntil && !showInfo) {
        const bFrame = page === 0 ? 15 : 34;
        const bx = page === 0 ? 226 : 224;
        const by = page === 0 ? 10 : 14;
        const bk = page === 0 ? 0.75 : 0.73;
        const bw = (page === 0 ? 270 : 235) * bk * S;
        const bh = (page === 0 ? 219 : 172) * bk * S;
        bank.drawSpriteInBox('Panel', 10, bFrame, sx(bx), sy(by), bw, bh, 0xffffffff, true, 'stretch');
        const cxF = page === 0 ? 0.428 : 0.41;
        const cyF = page === 0 ? 0.502 : 0.476;
        const lns = T(sayText).split('\n').filter(Boolean);
        const px = Math.round((page === 0 ? 16 : 16) * S);
        const lh = Math.round(21 * S);
        const cx = sx(bx) + bw * cxF;
        const cy0 = Math.round(sy(by) + bh * cyF - (lns.length * lh) * 0.5);
        for (let i = 0; i < lns.length; i++) {
          draw.textFit(lns[i], Math.round(cx - 66 * S), cy0 + i * lh, Math.round(132 * S), px, 0xff101010, 0, 'center', false);
        }
      }

      // 9. Optional Item Description Board (.shop-info.msg toggled via TRIANGLE)
      const focusItem = pane === 0 ? rows[shelfIdx] : bag[bagIdx];
      if (showInfo && focusItem && focusItem.id > 0) {
        const ix = sx(238);
        const iy = sy(22);
        const iw = 300 * S;
        const ih = 206 * S;
        draw.msgBox(ix, iy, iw, ih, {});
        if (focusItem.kind === 'card') {
          drawCardArt(focusItem.id, ix + 16, iy + 22, 84 * S, 130 * S);
        } else {
          draw.circle(ix + 56 * S, iy + 96 * S, 36 * S, 0xffffffff);
          draw.circle(ix + 56 * S, iy + 96 * S, 33 * S, 0xffffe588);
          bank.drawSpriteInBox('Panel', 11, focusItem.id + 1, ix + 26 * S, iy + 66 * S, 60 * S, 60 * S, 0xffffffff, true, 'contain');
        }
        const tx = ix + 112 * S;
        const tw = iw - 126 * S;
        draw.textFit(focusItem.name, tx, iy + 26, tw, Math.round(20 * S), 0xffffe46b, 1, 'left');
        draw.textWrap(focusItem.desc, tx, iy + 58, tw, Math.round(14 * S), 0xffffffff, 4, 1, true, 5);
        const priceNote =
          pane === 0
            ? `${T('售價')} ${focusItem.price} ${T('點')}`
            : (focusItem as ReturnType<typeof getBagItems>[number]).locked
              ? T('地獄難度不能賣回')
              : `${T('賣出得')} ${(focusItem as ReturnType<typeof getBagItems>[number]).sell} ${T('點')}`;
        draw.text(priceNote, tx, iy + ih - 34, Math.round(13 * S), 0xffbfe0ff, 0, false);
      }
      draw.popClip();

      // Left Ambient Bezel: clean shop title & subtitle (no Vita icon clutter!)
      const lcx = OX * 0.5;
      draw.textCenter(page === 0 ? '卡片屋' : '道具屋', lcx, 26, 16, 0xffffe46b, 1);
      draw.textCenter('點選貨架買進', lcx, 66, 12, 0xffd8d0ff, 0);
      draw.textCenter('點選背包賣出', lcx, 92, 12, 0xffd8d0ff, 0);

      // Right bezel: live preview of focused card/tool so players always see what they're buying!
      const rx = OX + STAGE_W640 + 8;
      const rw = SCREEN_W - rx - 8;
      if (focusItem && focusItem.id > 0) {
        draw.roundRect(rx, 18, rw, 250, 10, argb(120, 255, 210, 88));
        draw.roundRect(rx + 1.5, 19.5, rw - 3, 247, 9, argb(175, 18, 10, 42));
        if (focusItem.kind === 'card') {
          drawCardArt(focusItem.id, rx + Math.round((rw - 68) * 0.5), 28, 68, 104);
        } else {
          bank.drawSpriteInBox('Panel', 11, focusItem.id + 1, rx + Math.round((rw - 60) * 0.5), 42, 60, 60, 0xffffffff, true, 'contain');
        }
        draw.textFit(focusItem.name, rx + 5, 138, rw - 10, 13, 0xffffe46b, 1, 'center');
        draw.textWrap(focusItem.desc, rx + 6, 158, rw - 12, 11, 0xffe4e8ff, 3, 0, true, 6);
      }
      draw.textCenter(pane === 0 ? '焦點: 貨架' : '焦點: 背包', rx + rw * 0.5, SCREEN_H - 44, 12, 0xffffe89a, 0);
    },
  };
}

// ---------------------------------------------------------------------------
// 6. Stock Market Screen (12 Local Stocks + 60 Nationwide Tycoon Stocks + Sparkline + Leverage)
// ---------------------------------------------------------------------------
export function createStockModal(
  game: Game,
  world: World | null,
  playerId: number,
  resolve: (ans: Answer) => void,
): ModalView {
  let cityIdx = world ? Math.max(0, world.cities.indexOf(game)) : 0;
  let row = 0;
  let actionIdx = 0; // 0=Buy, 1=Sell, 2=Long 2x, 3=Short 2x, 4=Close Pos
  let view: 'prices' | 'holders' = 'prices';
  let qty = 500;
  const qtySteps = [100, 500, 1000, 2000, 5000];
  let qtyStepIdx = 1;

  const activeCities = () => (world ? world.cities.slice(0, 5) : [game]);
  const curCityGame = () => activeCities()[cityIdx] ?? game;

  return {
    blocksBoard: true,
    update() {
      const cities = activeCities();
      const cg = curCityGame();
      const stMod = cg.stocks;
      const pl = cg.players[playerId];

      if (input.btnPressed(BTN.SELECT)) {
        view = view === 'prices' ? 'holders' : 'prices';
        audio.ui('click');
      }
      if (cities.length > 1) {
        if (input.btnPressed(BTN.L)) {
          cityIdx = (cityIdx - 1 + cities.length) % cities.length;
          audio.ui('hover');
        } else if (input.btnPressed(BTN.R)) {
          cityIdx = (cityIdx + 1) % cities.length;
          audio.ui('hover');
        }
      }

      if (input.up) {
        row = (row + 11) % 12;
        audio.ui('hover');
      } else if (input.down) {
        row = (row + 1) % 12;
        audio.ui('hover');
      } else if (input.left) {
        actionIdx = (actionIdx + 4) % 5;
        audio.ui('hover');
      } else if (input.right) {
        actionIdx = (actionIdx + 1) % 5;
        audio.ui('hover');
      }

      if (input.btnPressed(BTN.SQUARE)) {
        qtyStepIdx = (qtyStepIdx + 1) % qtySteps.length;
        qty = qtySteps[qtyStepIdx];
        audio.ui('click');
      } else if (input.btnPressed(BTN.TRIANGLE)) {
        const s = stMod.stocks[row];
        const h = stMod.holdings[playerId]?.[row];
        if (actionIdx === 1) {
          qty = Math.max(100, h?.shares ?? 0);
        } else if (s && s.price > 0) {
          const funds = pl.cash + pl.bank;
          const maxAfford = Math.floor(funds / s.price);
          qty = Math.max(100, Math.min(s.floatPool, maxAfford));
        }
        audio.ui('click');
      }

      const globalSlot = world ? cityIdx * 12 + row : row;
      const myPos = stMod.positions.find(p => p.p === playerId && p.slot === row);

      const execTrade = () => {
        if (stMod.restDays > 0) {
          audio.ui('error');
          return;
        }
        const s = stMod.stocks[row];
        if (!s || s.suspendDays > 0) {
          audio.ui('error');
          return;
        }
        if (actionIdx === 4) {
          if (myPos) {
            audio.sfx(Sfx.stockSell);
            resolve({ close: myPos.id });
          } else audio.ui('error');
          return;
        }
        if (actionIdx === 0) {
          const n = Math.min(qty, s.floatPool, Math.floor((pl.cash + pl.bank) / Math.max(1, s.price)));
          if (n > 0) {
            audio.sfx(Sfx.stockBuy);
            resolve({ slot: globalSlot, buy: true, n });
          } else audio.ui('error');
        } else if (actionIdx === 1) {
          const held = stMod.holdings[playerId]?.[row]?.shares ?? 0;
          const n = Math.min(qty, held);
          if (n > 0) {
            audio.sfx(Sfx.stockSell);
            resolve({ slot: globalSlot, buy: false, n });
          } else audio.ui('error');
        } else if (actionIdx === 2 || actionIdx === 3) {
          if (game.settings.noLeverage) {
            audio.ui('error');
            return;
          }
          const lev = LEVERAGE[1] ?? 3;
          const maxN = Math.floor(((pl.cash + pl.bank) * lev) / Math.max(1, s.price));
          const n = Math.min(qty, maxN);
          if (n >= 100) {
            audio.sfx(Sfx.stockBuy);
            resolve({ slot: globalSlot, buy: actionIdx === 2, n, lev });
          } else audio.ui('error');
        }
      };

      if (input.confirm) {
        execTrade();
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }

      // Touch support
      const x = 24;
      const y = 26;
      const w = SCREEN_W - 48;
      const h = SCREEN_H - 42;
      if (input.hitTap(x + w - 124, y + 18, 102, 32)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
        return;
      }
      const viewToggleX = cities.length > 1 ? x + w - 256 : x + 22;
      if (input.hitTap(viewToggleX, y + 18, 122, 30)) {
        input.consumeTap();
        view = view === 'prices' ? 'holders' : 'prices';
        audio.ui('click');
        return;
      }
      if (cities.length > 1) {
        for (let i = 0; i < cities.length; i++) {
          if (input.hitTap(x + 22 + i * 84, y + 20, 78, 26)) {
            input.consumeTap();
            cityIdx = i;
            audio.ui('click');
            return;
          }
        }
      }
      for (let i = 0; i < 12; i++) {
        if (input.hitTap(x + 20, y + 80 + i * 33, 512, 30)) {
          input.consumeTap();
          row = i;
          audio.ui('click');
          return;
        }
      }
      const rx = x + 550;
      for (let i = 0; i < 5; i++) {
        const bx = rx + (i % 3) * 116;
        const by = y + 340 + Math.floor(i / 3) * 44;
        if (input.hitTap(bx, by, 110, 36)) {
          input.consumeTap();
          actionIdx = i;
          execTrade();
          return;
        }
      }
      if (input.hitTap(rx, y + 294, 168, 34)) {
        input.consumeTap();
        qtyStepIdx = (qtyStepIdx + 1) % qtySteps.length;
        qty = qtySteps[qtyStepIdx];
        audio.ui('click');
      } else if (input.hitTap(rx + 178, y + 294, 164, 34)) {
        input.consumeTap();
        const s = stMod.stocks[row];
        const held = stMod.holdings[playerId]?.[row]?.shares ?? 0;
        qty =
          actionIdx === 1
            ? Math.max(100, held)
            : Math.max(100, Math.min(s.floatPool, Math.floor((pl.cash + pl.bank) / Math.max(1, s.price))));
        audio.ui('click');
      }
    },
    render() {
      drawBackdrop(145);
      const x = 24;
      const y = 26;
      const w = SCREEN_W - 48;
      const h = SCREEN_H - 42;
      const cities = activeCities();
      const cg = curCityGame();
      const stMod = cg.stocks;
      const pl = cg.players[playerId];

      draw.msgBox(x, y, w, h, { ribbon: world ? '全國證券交易所' : '股市', sheet: true });

      if (cities.length > 1) {
        for (let i = 0; i < cities.length; i++) {
          const cid = cities[i].settings.mapId;
          const cname = CITY_NAMES[cid] ?? mapNameOf(cid);
          draw.chipButton(x + 22 + i * 84, y + 20, 78, 26, cname, i === cityIdx, false, 12);
        }
      }
      const viewToggleX = cities.length > 1 ? x + w - 256 : x + 22;
      draw.chipButton(
        viewToggleX,
        y + 18,
        122,
        30,
        view === 'prices' ? '持股表' : '股價表',
        view === 'holders',
        false,
        12,
      );
      draw.candyButton(x + w - 124, y + 18, 102, 32, '離開', 'ghost', { px: 15 });

      // Translucent stock table backdrop (.stk-table)
      draw.innerBox(x + 16, y + 54, 520, 424, { r: 12, bg: argb(82, 6, 18, 56) });

      // Header row + crisp header divider
      const hy = y + 60;
      if (view === 'prices') {
        draw.text('股票名稱', x + 26, hy, 12, 0xffffe27a, 1);
        draw.textRight('成交價', x + 224, hy, 12, 0xffffe27a, 1);
        draw.textRight('漲跌', x + 306, hy, 12, 0xffffe27a, 1);
        draw.textRight('交易量', x + 388, hy, 12, 0xffffe27a, 1);
        draw.textRight('持股 / 成本', x + 526, hy, 12, 0xffffe27a, 1);
        draw.rect(x + 22, y + 77, 508, 1, argb(72, 255, 255, 255));

        for (let i = 0; i < Math.min(12, stMod.stocks.length); i++) {
          const s: Stock = stMod.stocks[i];
          const held = stMod.holdings[playerId]?.[i];
          const foc = i === row;
          const ry = y + 80 + i * 33;
          if (foc) {
            draw.roundRect(x + 20, ry, 512, 30, 6, argb(56, 255, 255, 255));
            draw.strokeRoundRect(x + 20, ry, 512, 30, 6, 1.5, 0xfffff254);
          } else {
            if (i % 2 === 1) draw.roundRect(x + 20, ry, 512, 30, 6, argb(30, 0, 0, 0));
            if (i > 0) draw.rect(x + 24, ry, 504, 1, argb(24, 255, 255, 255));
          }

          const tr = trendOf(s);
          const isHq = s.companyId > 0 && !!cg.board.companies[s.companyId - 1];
          const pCol =
            s.suspendDays > 0
              ? 0xffb8c4e0
              : tr === Trend.Up || tr === Trend.LimitUp
                ? foc
                  ? 0xffff9696
                  : 0xffff6a6a
                : tr === Trend.Down || tr === Trend.LimitDown
                  ? foc
                    ? 0xff80ff9a
                    : 0xff5cf07a
                  : 0xffffffff;

          const nameCol = s.suspendDays > 0 ? 0xffb8c4e0 : isHq ? 0xff6ff3f3 : foc ? 0xfffff4b8 : 0xffffffff;
          draw.textFit(s.name, x + 28, ry + 6, 134, 15, nameCol, 0);

          const pStr = formatPrice(s.price);
          if (s.suspendDays <= 0 && (tr === Trend.LimitUp || tr === Trend.LimitDown)) {
            const pw = Math.max(46, texts.measure(pStr, 15, 0, false) + 12);
            draw.roundRect(x + 226 - pw, ry + 4, pw, 22, 6, tr === Trend.LimitUp ? 0xffd00000 : 0xff00b000);
            draw.textRight(pStr, x + 220, ry + 4.5, 15, tr === Trend.LimitUp ? 0xffffffff : 0xff101010, 0, false);
          } else {
            draw.textRight(pStr, x + 224, ry + 6, 15, pCol, 0, false);
          }

          const diff = s.price - s.prevClose;
          const diffStr =
            s.suspendDays > 0
              ? T('停牌')
              : tr === Trend.LimitUp
                ? `▲${formatPrice(Math.abs(diff))}`
                : tr === Trend.LimitDown
                  ? `▼${formatPrice(Math.abs(diff))}`
                  : diff > 0.001
                    ? `+${formatPrice(diff)}`
                    : diff < -0.001
                      ? `-${formatPrice(Math.abs(diff))}`
                      : '0.0';
          draw.textRight(diffStr, x + 306, ry + 7, 12, pCol, foc ? 1 : 0, false);
          draw.textRight(s.suspendDays > 0 ? T('停牌') : fmtInt(s.floatPool), x + 388, ry + 7, 12, 0xffdceaff, 0, false);

          const hStr = held && held.shares > 0 ? `${fmtInt(held.shares)} (${formatPrice(held.avgCost)})` : '-';
          draw.textRight(hStr, x + 524, ry + 7, 12, held?.shares ? 0xffffe47a : 0xff9cb6e0, 0, false);
        }
      } else {
        // Upstream .stk-table.holders multi-player holdings table with Chairman (.ctl) highlight!
        const allPs = cg.players.length > 4
          ? cg.players.filter(q => stMod.holdings[q.id]?.some(h => h.shares > 0)).slice(0, 4)
          : cg.players.slice(0, 4);
        const ps = allPs.length ? allPs : cg.players.slice(0, 4);
        const pColW = Math.floor(300 / Math.max(1, ps.length));
        draw.text('股票名稱', x + 26, hy, 12, 0xffffe27a, 1);
        ps.forEach((q, pi) => {
          const base = CHARACTERS[q.character]?.color ?? 0xffffff;
          const rr = Math.round(((base >> 16) & 255) * 0.42 + 255 * 0.58);
          const gg = Math.round(((base >> 8) & 255) * 0.42 + 255 * 0.58);
          const bb = Math.round((base & 255) * 0.42 + 255 * 0.58);
          draw.textRight(cg.name(q.id), x + 160 + (pi + 1) * pColW, hy, 12, argb(255, rr, gg, bb), 1);
        });
        draw.textRight('餘股', x + 526, hy, 12, 0xffffe27a, 1);
        draw.rect(x + 22, y + 77, 508, 1, argb(72, 255, 255, 255));

        for (let i = 0; i < Math.min(12, stMod.stocks.length); i++) {
          const s: Stock = stMod.stocks[i];
          const co = s.companyId > 0 ? cg.board.companies[s.companyId - 1] : undefined;
          const foc = i === row;
          const ry = y + 80 + i * 33;
          if (foc) {
            draw.roundRect(x + 20, ry, 512, 30, 6, argb(56, 255, 255, 255));
            draw.strokeRoundRect(x + 20, ry, 512, 30, 6, 1.5, 0xfffff254);
          } else {
            if (i % 2 === 1) draw.roundRect(x + 20, ry, 512, 30, 6, argb(30, 0, 0, 0));
            if (i > 0) draw.rect(x + 24, ry, 504, 1, argb(24, 255, 255, 255));
          }
          draw.textFit(s.name, x + 28, ry + 6, 126, 15, co ? 0xff6ff3f3 : 0xffffffff, 0);
          ps.forEach((q, pi) => {
            const sh = stMod.holdings[q.id]?.[i]?.shares ?? 0;
            const isCtl = co ? co.controller === q.id + 1 && sh > 0 : false;
            const cellRight = x + 160 + (pi + 1) * pColW;
            if (isCtl) {
              draw.roundRect(cellRight - pColW + 6, ry + 4, pColW - 4, 22, 6, 0xffe09d12);
              draw.textRight(`★${fmtInt(sh)}`, cellRight - 2, ry + 7, 12, 0xff2c1200, 0, false);
            } else {
              draw.textRight(sh > 0 ? fmtInt(sh) : '-', cellRight - 2, ry + 7, 12, sh > 0 ? 0xffffffff : 0xff7e96bd, 0, false);
            }
          });
          draw.textRight(fmtInt(s.floatPool), x + 524, ry + 7, 12, 0xffc8e0ff, 0, false);
        }
      }

      // Right Detail & Upstream Candlestick + 5-Day MA Chart Pane (.stk-chart)
      const rx = x + 550;
      const rw = w - 566;
      const s = stMod.stocks[row];
      if (s) {
        draw.innerBox(rx, y + 54, rw, 228, {
          r: 12,
          bg: argb(92, 6, 18, 56),
          border: argb(95, 255, 255, 255),
        });
        draw.text(s.name, rx + 14, y + 64, 20, s.companyId > 0 ? 0xff6ff3f3 : 0xfffff07a, 1);
        draw.textRight(
          `${T('可用資金')} ${money(pl.cash + pl.bank)}`,
          rx + rw - 12,
          y + 68,
          12,
          0xffc8e8ff,
          1,
          false,
        );

        const pts: number[] = [];
        for (let k = 0; k < 144; k++) {
          const v = s.history[(stMod.cursor + k) % 144];
          if (v > 0) pts.push(v);
        }
        if (!pts.length || pts[pts.length - 1] !== s.price) pts.push(s.price);
        // Day 1 fix: prepend prevClose when a stock already moved on Day 1 so candlestick & trend render immediately!
        if (pts.length === 1 && s.prevClose > 0 && Math.abs(s.prevClose - s.price) > 0.001) {
          pts.unshift(s.prevClose);
        }
        const recent = pts.slice(-36);
        let lo = Math.min(...recent);
        let hi = Math.max(...recent);
        if (hi - lo < 1) {
          lo -= 1;
          hi += 1;
        }

        const cx0 = rx + 16;
        const cy0 = y + 98;
        const cw = rw - 32;
        const ch = 122;
        draw.innerBox(cx0, cy0, cw, ch);
        const padT = 24;
        const padB = 22;
        const plotH = Math.max(12, ch - padT - padB);
        const mapY = (v: number) => cy0 + padT + plotH - ((v - lo) / (hi - lo)) * plotH;

        // Subtle dashed high/mid/low gridlines (upstream .stk-chart .g)
        for (let gx = cx0 + 8; gx < cx0 + cw - 12; gx += 10) {
          draw.rect(gx, cy0 + padT, 5, 1, argb(52, 255, 255, 255));
          draw.rect(gx, cy0 + padT + plotH * 0.5, 5, 1, argb(38, 255, 255, 255));
          draw.rect(gx, cy0 + padT + plotH, 5, 1, argb(52, 255, 255, 255));
        }

        if (recent.length >= 2) {
          // Fixed 36-day candlestick window right-aligned (newest on right, matching upstream stock-screen.ts:294)
          const slots = Math.max(recent.length, 24);
          const step = (cw - 16) / slots;
          const bw = Math.max(4, Math.floor(step * 0.65));
          const xStart = cx0 + cw - 8 - recent.length * step;
          for (let i = 1; i < recent.length; i++) {
            const o = recent[i - 1];
            const c = recent[i];
            const up = c >= o;
            const bx = Math.round(xStart + (i + 0.5) * step - bw * 0.5);
            const yTop = mapY(Math.max(o, c));
            const yBot = mapY(Math.min(o, c));
            draw.rect(bx, Math.round(yTop), bw, Math.max(3, Math.round(yBot - yTop)), up ? 0xffff4d4d : 0xff3fd65f);
          }
          // Smooth golden 5-day moving average line (or crisp Day 1..4 trend line + live endpoint dot)
          if (recent.length >= 5) {
            for (let i = 5; i < recent.length; i++) {
              const avg0 = (recent[i - 1] + recent[i - 2] + recent[i - 3] + recent[i - 4] + recent[i - 5]) / 5;
              const avg1 = (recent[i] + recent[i - 1] + recent[i - 2] + recent[i - 3] + recent[i - 4]) / 5;
              const x0 = xStart + (i - 0.5) * step;
              const x1 = xStart + (i + 0.5) * step;
              draw.smoothLine(x0, mapY(avg0), x1, mapY(avg1), 2.0, 0xffffe27a);
            }
          } else {
            for (let i = 0; i < recent.length - 1; i++) {
              const x0 = xStart + (i + 0.5) * step;
              const x1 = xStart + (i + 1.5) * step;
              draw.smoothLine(x0, mapY(recent[i]), x1, mapY(recent[i + 1]), 2.2, 0xffffe27a);
            }
          }
          const lastX = xStart + (recent.length - 0.5) * step;
          const lastY = mapY(recent[recent.length - 1]);
          draw.circle(lastX, lastY, 3.6, 0xffffffff);
          draw.circle(lastX, lastY, 2.2, s.price >= s.prevClose ? 0xffff4d4d : 0xff3fd65f);
        } else {
          // Exact Android 1.4.2 .stk-chart.empty placeholder
          draw.textCenter('還沒有走勢資料', cx0 + cw * 0.5, cy0 + ch * 0.5 - 8, 12, argb(165, 200, 222, 255), 0);
        }
        draw.text(`${T('最高')} ${formatPrice(hi)}`, cx0 + 8, cy0 + 3, 12, 0xffd2e4ff, 0, false);
        draw.text(`${T('最低')} ${formatPrice(lo)}`, cx0 + 8, cy0 + ch - 18, 12, 0xffd2e4ff, 0, false);
        const pct = s.prevClose > 0 ? ((s.price - s.prevClose) / s.prevClose) * 100 : 0;
        draw.textRight(
          `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
          cx0 + cw - 8,
          cy0 + 3,
          12,
          pct > 0.01 ? 0xffff7878 : pct < -0.01 ? 0xff5cf07a : 0xffd2e4ff,
          0,
          false,
        );

        const myPos = stMod.positions.find(p => p.p === playerId && p.slot === row);
        const myHold = stMod.holdings[playerId]?.[row];
        if (myPos) {
          const pnl = Math.round((s.price - myPos.entry) * myPos.shares * (myPos.long ? 1 : -1));
          draw.textFit(
            `${myPos.long ? '做多' : '做空'}${myPos.lev}x ${myPos.shares}股 @${formatPrice(myPos.entry)} (${pnl >= 0 ? '+' : ''}${money(pnl)})`,
            rx + 14,
            y + 228,
            rw - 24,
            12,
            pnl >= 0 ? 0xffff8888 : 0xff6ef09e,
            1,
          );
        } else if (myHold && myHold.shares > 0) {
          const pnl = Math.round((s.price - myHold.avgCost) * myHold.shares);
          draw.textFit(
            `持有 ${fmtInt(myHold.shares)}股 · 均價 ${formatPrice(myHold.avgCost)} · 盈虧 ${pnl >= 0 ? '+' : ''}${money(pnl)}`,
            rx + 14,
            y + 228,
            rw - 24,
            12,
            pnl >= 0 ? 0xffff8a80 : 0xff7dffa0,
            1,
          );
        } else if (s.companyId > 0) {
          const co = cg.board.companies[s.companyId - 1];
          const boss = co?.controller ? cg.name(co.controller - 1) : '暫無';
          draw.textFit(`關聯企業：${co?.name ?? s.name} · 董事長：${boss}`, rx + 14, y + 228, rw - 24, 12, 0xfffff09a, 1);
        } else if (stMod.restDays > 0) {
          draw.text('今日股市休市，暫停交易', rx + 14, y + 228, 12, 0xffff8888, 1);
        }

        // Android 1.4.2 .stk-holders colored shareholder ownership bar strip
        const holders = cg.players
          .map(q => ({ q, sh: stMod.holdings[q.id]?.[row]?.shares ?? 0 }))
          .filter(h => h.sh > 0)
          .sort((a, b) => b.sh - a.sh);
        if (holders.length > 0) {
          const totalIssued = Math.max(1, s.floatPool + holders.reduce((a, b) => a + b.sh, 0));
          const barX = rx + 16;
          const barY = y + 252;
          const barW = rw - 32;
          draw.roundRect(barX, barY, barW, 8, 4, argb(56, 255, 255, 255));
          draw.pushClip(barX, barY, barW, 8);
          let curBx = barX;
          for (const h of holders) {
            const remW = barX + barW - curBx;
            if (remW < 3) break;
            const segW = Math.min(remW, Math.max(6, Math.round((h.sh / totalIssued) * barW)));
            const col = rgb(CHARACTERS[h.q.character]?.color ?? 0xffe27a, 255);
            draw.roundRect(curBx, barY, segW, 8, Math.min(4, segW * 0.5), col);
            curBx += segW + 2;
          }
          draw.popClip();
          const topSummary = holders
            .slice(0, 3)
            .map(h => `${cg.name(h.q.id)} ${Math.round((h.sh / totalIssued) * 100)}%`)
            .join(' · ');
          draw.textFit(topSummary, barX, y + 263, barW, 12, 0xffd2e8ff, 0, 'left', false);
        }

        draw.chipButton(rx, y + 294, 168, 34, `股數：${fmtInt(qty)}`, true, false, 15);
        draw.chipButton(rx + 178, y + 294, 164, 34, '最大可交易', false, false, 15);

        const actLabels: [string, 'yes' | 'no' | 'gold' | 'purple'][] = [
          ['買進現股', 'yes'],
          ['賣出現股', 'no'],
          ['3x 做多', 'gold'],
          ['3x 做空', 'gold'],
          ['槓桿平倉', 'purple'],
        ];
        for (let i = 0; i < 5; i++) {
          const bx = rx + (i % 3) * 116;
          const by = y + 340 + Math.floor(i / 3) * 44;
          const dis = (i === 4 && !myPos) || ((i === 2 || i === 3) && !!game.settings.noLeverage);
          draw.candyButton(bx, by, 110, 36, actLabels[i][0], actLabels[i][1], {
            focused: actionIdx === i,
            disabled: dis,
            px: 15,
          });
        }
        draw.text(
          cities.length > 1 ? '點選股票與交易按鈕下單・上方可切換城市' : '點選左側股票與下方交易按鈕直接下單',
          rx + 6,
          y + 436,
          12,
          0xffd2e4ff,
          0,
        );
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 7. Lottery 1..36 Bar & 9x4 Board Modal (Upstream Panel#12 + Panel#14)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 7. 1:1 Upstream Lottery Ticket Bar (Panel#12 + Panel#14, 640x480 Landscape!)
// ---------------------------------------------------------------------------
export function createLotteryModal(
  game: Game,
  ask: Extract<Ask, { t: 'lottery' }>,
  resolve: (ans: number) => void,
): ModalView {
  audio.pushTheme(Theme.lottery);
  bank.warmSprite('Panel', 12, false);
  bank.warmSprite('Panel', 14, false);
  const takenSet = new Set(ask.taken);
  let sel = 1;
  while (sel <= 36 && takenSet.has(sel)) sel++;
  if (sel > 36) sel = 1;
  let girlSay = '哈囉！\n一券在手，\n希望無窮！';
  let sayAt = performance.now();
  let waving = false;
  let buyStampAt = 0;
  let finishAt = 0;
  let finishVal = -1;
  audio.speakLine(undefined, '哈囉！一券在手，希望無窮！');

  const beginFinish = (v: number, line: string, delayMs: number, nowMs: number) => {
    if (finishAt > 0) return;
    finishVal = v;
    girlSay = line;
    sayAt = nowMs;
    audio.speakLine(undefined, line);
    if (v > 0) {
      waving = true;
      buyStampAt = nowMs;
    }
    finishAt = nowMs + delayMs;
  };
  const finishNow = (v: number) => {
    audio.stopSpeech();
    audio.popTheme();
    resolve(v);
  };

  // Exact 640x480 landscape stage scaled to 725x544 centered at OX=117!
  const S = SCREEN_H / 480;
  const STAGE_W640 = Math.round(640 * S);
  const OX = Math.round((SCREEN_W - STAGE_W640) * 0.5);
  const sx = (lx: number) => OX + lx * S;
  const sy = (ly: number) => ly * S;
  const cols = 9;
  const cellOf = (n: number) => ({
    x: 31 + 64 * ((n - 1) % 9),
    y: 272 + 48 * Math.floor((n - 1) / 9),
    w: 62,
    h: 46,
  });

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (finishAt > 0) {
        if (nowMs >= finishAt || (nowMs >= finishAt - 650 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          finishNow(finishVal);
        }
        return;
      }
      if (input.left) sel = ((sel - 2 + 36) % 36) + 1;
      else if (input.right) sel = (sel % 36) + 1;
      else if (input.up) sel = ((sel - 1 - cols + 36) % 36) + 1;
      else if (input.down) sel = ((sel - 1 + cols) % 36) + 1;
      if (input.navPressed) {
        audio.ui('hover');
        sayAt = nowMs;
        girlSay = takenSet.has(sel)
          ? `${String(sel).padStart(2, '0')} 號已經賣出了，\n換一個號碼吧！`
          : `${String(sel).padStart(2, '0')} 號，\n要買這張嗎？`;
      }

      if (input.confirm) {
        if (!takenSet.has(sel)) {
          audio.sfx(Sfx.lotteryBuy);
          beginFinish(sel, '拜拜！\n祝您中獎！', 1000, nowMs);
          return;
        }
        sayAt = nowMs;
        girlSay = `${String(sel).padStart(2, '0')} 號已經賣出了，\n換一個號碼吧！`;
        audio.ui('error');
      }
      if (input.cancel) {
        audio.sfx(4);
        beginFinish(-1, '下次再來吧！', 650, nowMs);
        return;
      }

      if (!input.tapped) return;
      // Buy button (14, 168, 192, 38)
      if (input.hitTap(sx(14), sy(168), 192 * S, 38 * S)) {
        input.consumeTap();
        if (!takenSet.has(sel)) {
          audio.sfx(Sfx.lotteryBuy);
          beginFinish(sel, '拜拜！\n祝您中獎！', 1000, nowMs);
        } else {
          sayAt = nowMs;
          girlSay = `${String(sel).padStart(2, '0')} 號已經賣出了，\n換一個號碼吧！`;
          audio.ui('error');
        }
        return;
      }
      // Leave button (14, 214, 192, 38)
      if (input.hitTap(sx(14), sy(214), 192 * S, 38 * S)) {
        input.consumeTap();
        audio.sfx(4);
        beginFinish(-1, '下次再來吧！', 650, nowMs);
        return;
      }
      // 36 cells on rose-marble board
      for (let n = 1; n <= 36; n++) {
        const c = cellOf(n);
        if (input.hitTap(sx(c.x), sy(c.y), c.w * S, c.h * S)) {
          input.consumeTap();
          if (takenSet.has(n)) {
            sel = n;
            sayAt = nowMs;
            girlSay = `${String(n).padStart(2, '0')} 號已經賣出了，\n換一個號碼吧！`;
            audio.ui('error');
          } else if (sel === n) {
            audio.sfx(Sfx.lotteryBuy);
            beginFinish(n, '拜拜！\n祝您中獎！', 1000, nowMs);
          } else {
            sel = n;
            sayAt = nowMs;
            girlSay = `${String(n).padStart(2, '0')} 號，\n要買這張嗎？`;
            audio.ui('click');
          }
          return;
        }
      }
    },
    render(nowMs) {
      const pl = game.players[ask.p];
      // Ambient velvet burgundy-purple side bezels
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff2c1038, 0xff11061c, 10);
      draw.roundRect(OX - 4, 0, STAGE_W640 + 8, SCREEN_H, 2, 0xfff2cc6a);

      draw.pushClip(OX, 0, STAGE_W640, SCREEN_H);
      // 1. Full-size Panel#12.0 Red Velvet Lottery Bar (640x480)
      bank.drawSpriteInBox('Panel', 12, 0, sx(0), sy(0), 640 * S, 480 * S, 0xffffffff, true, 'stretch');

      // 2. Top-left Prize Bar: Panel#14 animated flashing marquee (8,8) + Panel#12.9 blue bar (28,27)
      const lightFrame = Math.floor(nowMs / 160) % 5;
      bank.drawSpriteInBox('Panel', 14, lightFrame, sx(8), sy(8), 212 * S, 67 * S, 0xffffffff, true, 'stretch');
      bank.drawSpriteInBox('Panel', 12, 9, sx(28), sy(27), 172 * S, 28 * S, 0xffffffff, true, 'stretch');
      const poolStr = money(ask.pool);
      const poolPx = Math.round(20 * S);
      draw.textFit(poolStr, sx(32), sy(29), 164 * S, poolPx, 0xffffe46a, 1, 'right', false);
      draw.textCenter('累積獎金', sx(114), sy(70), Math.round(13 * S), 0xffffe9a6, 1);

      // 3. Cheetah Girl host (Panel#12.1 at (210,-5) bobbing / Panel#12.2 waving at (154,-8))
      const gBob = Math.sin(nowMs * 0.005) * 2.5;
      if (waving) {
        bank.drawSpriteInBox('Panel', 12, 2, sx(154), sy(-8 + gBob), 414 * S, 302 * S, 0xffffffff, true, 'stretch');
      } else {
        bank.drawSpriteInBox('Panel', 12, 1, sx(211), sy(-5 + gBob), 357 * S, 298 * S, 0xffffffff, true, 'stretch');
      }

      // 4. Striped Speech Bubble (Panel#12.8 at (360, 20, 237, 192), optical center 0.575, 0.502)
      const popT = Math.min(1, (nowMs - sayAt) / 220);
      const bPop = 0.88 + 0.12 * popT;
      const sbW = 237 * S * bPop;
      const sbH = 192 * S * bPop;
      const sbX = sx(360);
      const sbY = sy(20) + (192 * S - sbH) * 0.5;
      bank.drawSpriteInBox('Panel', 12, 8, sbX, sbY, sbW, sbH, 0xffffffff, true, 'stretch');
      const sbLines = T(girlSay).split('\n').filter(Boolean);
      const sbCx = sbX + sbW * 0.575;
      const sbCy = sbY + sbH * 0.502;
      const sbPx = Math.round(17 * S);
      const sbLh = Math.round(24 * S);
      const sbY0 = Math.round(sbCy - (sbLines.length * sbLh) * 0.5);
      for (let i = 0; i < sbLines.length; i++) {
        draw.textFit(sbLines[i], Math.round(sbCx - 80 * S), sbY0 + i * sbLh, Math.round(160 * S), sbPx, 0xff2a1608, 0, 'center', false);
      }

      // 5. Left Info Box (12, 96, 196, 62) & Buy / Leave Candy Buttons (14, 168 / 14, 214)
      draw.roundRect(sx(12), sy(96), 196 * S, 62 * S, 12 * S, argb(205, 255, 191, 46));
      draw.roundRect(sx(14), sy(98), 192 * S, 58 * S, 10 * S, argb(195, 20, 8, 30));
      draw.text('每張', sx(24), sy(104), Math.round(14 * S), 0xffffffff, 0);
      draw.textRight(`${money(ask.price)} ${T('元')}`, sx(196), sy(104), Math.round(14 * S), 0xffffd84a, 0, false);
      draw.circlePortrait(pl.character, sx(33), sy(139), 11 * S, 0xffffffff, 0xffffffff);
      draw.text('現金', sx(48), sy(131), Math.round(14 * S), 0xffffffff, 0);
      draw.textRight(`${money(pl.cash)} ${T('元')}`, sx(196), sy(131), Math.round(14 * S), 0xff9ef5b8, 0, false);

      const canBuy = !takenSet.has(sel);
      draw.candyButton(sx(14), sy(168), 192 * S, 38 * S, canBuy ? `買 ${String(sel).padStart(2, '0')} 號` : '請選未售號碼', 'yes', {
        disabled: !canBuy,
        px: Math.round(16 * S),
      });
      draw.candyButton(sx(14), sy(214), 192 * S, 38 * S, '下次再來吧', 'ghost', {
        px: Math.round(15 * S),
      });

      // 6. Full Rose-Marble 9x4 36-Number Board (22, 262, 596, 212)
      draw.roundRect(sx(22), sy(262), 596 * S, 212 * S, 7 * S, 0xfff2cc6a);
      draw.roundRect(sx(24), sy(264), 592 * S, 208 * S, 6 * S, 0xff7a2235);
      draw.roundRectGradV(sx(26), sy(266), 588 * S, 204 * S, 5 * S, 0xffc0607a, 0xffa84866, 0xffc46d84);

      for (let n = 1; n <= 36; n++) {
        const c = cellOf(n);
        const sold = takenSet.has(n);
        const foc = n === sel;
        const owner = (game.places.lottery[n - 1] ?? 0) - 1;
        const cx = sx(c.x);
        const cy = sy(c.y);
        const cw = c.w * S;
        const ch = c.h * S;

        if (foc && !sold) {
          draw.roundRect(cx - 2, cy - 2, cw + 4, ch + 4, 7 * S, argb(210, 255, 230, 120));
          draw.roundRect(cx, cy, cw, ch, 6 * S, 0xffffffff);
          draw.roundRectGradV(cx + 2, cy + 2, cw - 4, ch - 4, 5 * S, 0xfffff6c8, 0xffffd36b);
        } else if (sold) {
          draw.roundRect(cx, cy, cw, ch, 6 * S, argb(95, 242, 204, 106));
          draw.roundRect(cx + 1.5, cy + 1.5, cw - 3, ch - 3, 5 * S, argb(175, 34, 4, 16));
          if (foc) draw.strokeRoundRect(cx, cy, cw, ch, 6 * S, 2, 0xffffe46a);
        } else {
          draw.roundRect(cx, cy, cw, ch, 6 * S, argb(215, 242, 204, 106));
          draw.roundRectGradV(cx + 1.5, cy + 1.5, cw - 3, ch - 3, 5 * S, 0xffd2728e, 0xffa44260);
        }

        const numStr = String(n).padStart(2, '0');
        const numPx = Math.round(24 * S);
        const numCol = foc && !sold ? 0xffd8202a : sold ? argb(105, 255, 228, 106) : 0xffffe46a;
        const th = texts.get(numStr, numPx, foc && !sold ? 0 : 1, false)?.h ?? numPx;
        draw.textCenter(numStr, cx + cw * 0.5 - (sold && owner >= 0 ? 7 * S : 0), Math.round(cy + (ch - th) * 0.5), numPx, numCol, foc && !sold ? 0 : 1, false);

        if (sold && owner >= 0 && game.players[owner]) {
          const op = game.players[owner];
          const och = CHARACTERS[op.character];
          if (owner === ask.p) {
            bank.drawSprite('Panel', 12, 7, cx + cw * 0.5, cy + ch * 0.5, S * 0.96, argb(215, 255, 255, 255), false, true);
          }
          draw.circlePortrait(op.character, cx + cw - 13 * S, cy + ch - 13 * S, 11 * S, rgb(och?.color ?? 0xffffff, 255), 0xffffffff);
        }
        if (foc && !sold) {
          const stampScale = buyStampAt > 0 ? Math.max(1, 1.8 - 0.8 * Math.min(1, (nowMs - buyStampAt) / 360)) : 1;
          bank.drawSprite('Panel', 12, 7, cx + cw * 0.5, cy + ch * 0.5, S * 1.04 * stampScale, 0xffffffff, false, true);
        }
      }
      draw.popClip();

      // Side bezel status (clean Android-style, no Vita icons)
      draw.textCenter('樂透彩券行', OX * 0.5, 24, 15, 0xffffe46a, 1);
      draw.textCenter('每月15日開獎', OX * 0.5, 50, 12, 0xffe8c8f0, 0);
      draw.textCenter(`已售 ${ask.taken.length}/36`, OX * 0.5, 82, 13, 0xffffd84a, 0);
    },
  };
}

// ---------------------------------------------------------------------------
// 8. Black Market Modal (Upstream Night-Market Stall with Lanterns & 3x2 Cards)
// ---------------------------------------------------------------------------
const BM_LAND_STAGES = ['空地', '平房', '店舖', '商場', '商業大樓', '摩天大樓'];

export function createBlackMarketModal(
  game: Game,
  ask: Extract<Ask, { t: 'black-market' }>,
  resolve: (ans: Answer) => void,
): ModalView {
  audio.pushTheme(Theme.shop);
  const bm = game.blackMarket;
  const pl = game.players[ask.p];
  let sel = 0;

  const finish = (ans: Answer) => {
    audio.popTheme();
    resolve(ans);
  };

  const x = 40;
  const y = 26;
  const w = SCREEN_W - 80;
  const h = SCREEN_H - 46;
  const cellGap = 12;
  const cellW = Math.floor((w - 44 - cellGap * 2) / 3);
  const cellH = 154;

  return {
    blocksBoard: true,
    update() {
      const list = bm.listings;
      if (!list.length) {
        if (input.confirm || input.cancel || input.tapped) {
          if (input.tapped) input.consumeTap();
          finish(-1);
        }
        return;
      }
      if (input.left) sel = (sel - 1 + list.length) % list.length;
      else if (input.right) sel = (sel + 1) % list.length;
      else if (input.up) sel = (sel - 3 + list.length) % list.length;
      else if (input.down) sel = (sel + 3) % list.length;
      if (input.navPressed) audio.ui('hover');

      if (input.confirm) {
        const it = list[sel];
        if (it && !bm.blocked(pl, it)) {
          audio.sfx(Sfx.lotteryBuy);
          finish({ buy: sel });
          return;
        }
        audio.ui('error');
      }
      if (input.cancel) {
        audio.ui('no');
        finish(-1);
        return;
      }

      if (input.hitTap(x + w - 154, y + h - 46, 134, 36)) {
        input.consumeTap();
        audio.ui('no');
        finish(-1);
        return;
      }
      for (let i = 0; i < list.length; i++) {
        const cx = x + 22 + (i % 3) * (cellW + cellGap);
        const cy = y + 106 + Math.floor(i / 3) * (cellH + 12);
        if (input.hitTap(cx, cy, cellW, cellH)) {
          input.consumeTap();
          sel = i;
          if (!bm.blocked(pl, list[i])) {
            audio.sfx(Sfx.lotteryBuy);
            finish({ buy: i });
          } else audio.ui('error');
          return;
        }
      }
    },
    render(nowMs) {
      drawBackdrop(158);
      const list = bm.listings;
      const ch = CHARACTERS[pl.character];

      // Upstream midnight-violet night-market stall frame (.bm)
      draw.msgBox(x, y, w, h, {
        topColor: 0xff4a2a8a,
        midColor: 0xff241452,
        botColor: 0xff140b33,
        frameColor: 0xffffb84a,
        radius: 26,
      });

      // Top lantern string & 4 framing glowing red-gold lanterns (.bm-lanterns with sway, caps & crimson tassels!)
      draw.rect(x + 24, y + 18, w - 48, 2, 0xffc9a26a);
      const lanternXs = [x + 68, x + 226, x + w - 226, x + w - 68];
      for (let i = 0; i < lanternXs.length; i++) {
        const lx = lanternXs[i];
        const phase = nowMs * 0.0021 + (i % 2 === 1 ? Math.PI : 0) + i * 0.35;
        const sway = Math.sin(phase) * 3.4;
        const gx = lx + sway;
        // Soft warm radial night-market halo
        draw.softGlowCircle(gx, y + 38, 30, 0xff8036, 135, true);
        // Hanging cord from wire to top cap
        draw.smoothLine(lx, y + 19, gx, y + 23, 1.5, 0xffd2a458);
        // Brass top cap
        draw.roundRect(gx - 6, y + 21, 12, 4, 2, 0xff7a3412);
        // Glowing crimson-gold lantern body with vertical rib highlights
        draw.roundRectGradV(gx - 12, y + 24, 24, 29, 11, 0xffffea88, 0xffc2201a, 0xffff6a3c);
        draw.roundRect(gx - 5, y + 27, 10, 14, 5, argb(115, 255, 248, 190));
        // Gold bottom ring & swaying crimson tassel
        draw.roundRect(gx - 5.5, y + 52, 11, 3.5, 1.5, 0xffffcf58);
        draw.smoothLine(gx, y + 55.5, gx + sway * 0.45, y + 66, 2.2, 0xffe03228);
        draw.circle(gx + sway * 0.45, y + 66.5, 2.1, 0xffffcf58);
      }

      // Centered glowing 黑市 signboard (.bm-sign)
      const signW = 166;
      const signX = Math.round(x + (w - signW) * 0.5);
      draw.roundRect(signX - 3, y + 10, signW + 6, 46, 16, 0xffffd27a);
      draw.roundRectGradV(signX, y + 13, signW, 40, 13, 0xff2a0f4a, 0xff12052a);
      draw.textCenter('黑  市', signX + signW * 0.5, y + 18, 26, 0xfffff6d0, 1);

      // Player portrait & cash header (.bm-who, cleanly cleared below lantern tassels!)
      draw.circlePortrait(pl.character, x + w - 246, y + 84, 17, rgb(ch?.color ?? 0xffffff, 255), 0xffffffff);
      draw.text(game.name(pl.id), x + w - 220, y + 75, 15, 0xffffffff, 1);
      draw.textRight(`${T('現金')} ${money(pl.cash)}`, x + w - 22, y + 75, 15, 0xffffe27a, 1, false);

      // 3x2 Grid (always 6 stalls, empty slots frosted dashed "每月一日進新貨")
      for (let i = 0; i < 6; i++) {
        const cx = x + 22 + (i % 3) * (cellW + cellGap);
        const cy = y + 106 + Math.floor(i / 3) * (cellH + 12);
        if (i >= list.length) {
          draw.roundRect(cx, cy, cellW, cellH, 16, argb(70, 0, 0, 0));
          draw.dashedBorder(cx + 3, cy + 3, cellW - 6, cellH - 6, 12, argb(120, 169, 155, 214), 8, 6, 1.5);
          draw.textCenter('每月一日進新貨', cx + cellW * 0.5, cy + cellH * 0.5 - 8, 15, 0xff9b8ec8, 0);
          continue;
        }
        const it = list[i];
        const why = bm.blocked(pl, it);
        const foc = i === sel;

        draw.roundRect(cx, cy, cellW, cellH, 16, foc ? 0xffffe27a : argb(128, 255, 210, 122));
        draw.roundRectGradV(
          cx + 2,
          cy + 2,
          cellW - 4,
          cellH - 4,
          14,
          foc ? argb(235, 92, 58, 148) : argb(195, 58, 36, 102),
          foc ? argb(235, 52, 28, 92) : argb(205, 32, 18, 62),
        );

        // Category pill (.bm-tag)
        const tagLabel = it.kind === 'tool' ? '道具' : it.kind === 'card' ? '卡片' : '土地';
        const tagCol = it.kind === 'tool' ? 0xff2fa0ff : it.kind === 'card' ? 0xffff5a8a : 0xff2dbb48;
        draw.roundRect(cx + 10, cy - 8, 44, 20, 8, tagCol);
        draw.textCenter(tagLabel, cx + 32, cy - 6, 12, 0xffffffff, 0);
        draw.textRight(`${format(it.since)} 上架`, cx + cellW - 10, cy + 6, 12, 0xffa99bd6, 0, false);

        if (it.kind === 'card') drawCardArt(it.id, cx + 10, cy + 24, 68, 92);
        else if (it.kind === 'tool') drawToolArt(it.id, cx + 10, cy + 28, 68, 68);
        else {
          const lot = game.board.lands[it.id - 1];
          draw.roundRect(cx + 10, cy + 28, 70, 68, 12, 0xffffffff);
          draw.roundRectGradV(cx + 12, cy + 30, 66, 64, 10, 0xff7bd88a, 0xff2f8f45);
          draw.textCenter((lot?.name ?? '土地').slice(0, 4), cx + 45, cy + 40, 12, 0xff0c3014, 0);
          draw.textCenter(BM_LAND_STAGES[lot?.level ?? 0] ?? '空地', cx + 45, cy + 64, 12, 0xff0c3014, 0);
        }

        const tx = cx + 88;
        const tw = cellW - 98;
        draw.textFit(bm.name(it), tx, cy + 24, tw, 15, 0xfffff6d0, 1);
        const desc =
          it.kind === 'card'
            ? (cardDef(it.id)?.text ?? '')
            : it.kind === 'tool'
              ? `${TOOLS[it.id - 1]?.name ?? ''}（持有 ${pl.tools[it.id - 1] ?? 0}/9）`
              : '流標土地 · 現金特價搶購';
        draw.textWrap(desc, tx, cy + 48, tw, 12, 0xffd7cdf5, 3, 0, false, 2);
        draw.text(money(bm.price(it)), tx, cy + 88, 20, why ? 0xffff7878 : 0xffffe27a, 1, false);

        draw.candyButton(tx, cy + 116, Math.min(118, tw), 28, why ? why : '買下', why ? 'ghost' : 'yes', {
          focused: foc && !why,
          disabled: !!why,
          px: 12,
        });
      }

      draw.text(
        '只收現金 · 每月進一個道具與一張卡片；長期未售土地特價上架',
        x + 24,
        y + h - 36,
        12,
        0xffc9bdf0,
        0,
      );
      draw.candyButton(x + w - 154, y + h - 46, 134, 36, '離開黑市', 'ghost', { px: 15 });
    },
  };
}

// ---------------------------------------------------------------------------
// 9. Wheel & God Slot-Machine Stateful Controllers (Exact Upstream wheel.ts & slot-machine.ts)
// ---------------------------------------------------------------------------
const WHEEL_UNITS = [(v: number) => `${v}天`, (v: number) => `${v}天`, (v: number) => `×${v}`, (v: number) => `${v}天`];

interface WheelTimeline {
  cells: number[];
  start: number;
  stop: number;
  result: number;
  end: number;
  value: number;
  human: boolean;
}

interface WheelLiveState {
  kind: number;
  res: number;
  head: string;
  body: string;
  start: number;
  t0: number;
  frameMs: number;
  shown: number;
  waiting: boolean;
  stopped: boolean;
  stoppedAt: number;
  landed: boolean;
  landedAt: number;
  holdUntil: number;
  orphanUntil: number;
  closed: boolean;
  moves: [number, number][];
  timeline: WheelTimeline | null;
  resolveAsk: ((frame: number) => void) | null;
  resolveFx: (() => void) | null;
  modal: ModalView | null;
  setModal: ((m: ModalView | null) => void) | null;
}

export class WheelController {
  private live: WheelLiveState | null = null;

  private buildText(kind: number, name: string): { head: string; body: string } {
    const k = kind & 3;
    const tmpl = WHEEL_TEXT[k] ?? '%s';
    const full = (k === 1 || k === 2) && name.includes('的')
      ? tmpl.replace(/^[^\n]*/, name)
      : tmpl.replace('%s', name);
    const parts = full.split('\n');
    return {
      head: parts[0] || '幸運轉盤',
      body: parts.slice(1).filter(Boolean).join('\n') || '轉盤轉動中…',
    };
  }

  private turned(st: WheelLiveState, phi: number): number {
    if (!st.timeline) return st.start + 1 + phi;
    const m = st.moves;
    let prev: [number, number] = [-1, st.start];
    for (let i = 0; i < m.length; i++) {
      const [f, n] = m[i];
      if (phi < f) {
        let k = (phi - prev[0]) / Math.max(0.001, f - prev[0]);
        if (i === m.length - 1) k = 1 - (1 - k) * (1 - k);
        return prev[1] + k * (n - prev[1]);
      }
      prev = m[i];
    }
    return prev[1];
  }

  private closeState(st: WheelLiveState) {
    if (st.closed) return;
    st.closed = true;
    audio.stopSfx(Sfx.wheel);
    if (this.live === st) this.live = null;
    // Upstream wheel.ts:237 guard — late wheel loop playback can never outlive all wheels
    for (const ms of [400, 1500]) {
      sessionTimer.after(ms, () => {
        if (!this.live) audio.stopSfx(Sfx.wheel);
      });
    }
    st.setModal?.(null);
    const ra = st.resolveAsk;
    st.resolveAsk = null;
    ra?.(0);
    const rf = st.resolveFx;
    st.resolveFx = null;
    rf?.();
  }

  private openState(
    kind: number,
    name: string,
    start: number,
    frameMs: number,
    setModal: (m: ModalView | null) => void,
    pace: number,
  ): WheelLiveState {
    if (this.live) this.closeState(this.live);
    const k = kind & 3;
    const res = 68 + k;
    bank.warmSprite('Panel', res, false);
    const { head, body } = this.buildText(k, name);
    const now = performance.now();
    const st: WheelLiveState = {
      kind: k,
      res,
      head,
      body,
      start,
      t0: now,
      frameMs,
      shown: start,
      waiting: false,
      stopped: false,
      stoppedAt: 0,
      landed: false,
      landedAt: 0,
      holdUntil: 0,
      orphanUntil: 0,
      closed: false,
      moves: [],
      timeline: null,
      resolveAsk: null,
      resolveFx: null,
      modal: null,
      setModal,
    };

    audio.sfx(Sfx.wheel, true);

    const modal: ModalView = {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.wheel),
      update: (_dtMs, nowMs) => {
        if (st.closed) return;
        const phi = (nowMs - st.t0) / st.frameMs;
        st.shown = Math.max(st.shown, this.turned(st, phi));

        // Watchdog if ask resolved but fx never came (e.g., cancelled session)
        if (!st.timeline && st.orphanUntil > 0 && nowMs >= st.orphanUntil) {
          this.closeState(st);
          return;
        }

        const t = st.timeline;
        if (t) {
          if (!st.stopped && phi >= t.stop) {
            st.stopped = true;
            st.stoppedAt = nowMs;
            st.waiting = false;
            if (!t.human) audio.ui('click');
          }
          if (!st.landed && phi >= t.result) {
            st.landed = true;
            st.landedAt = nowMs;
            if (st.moves.length) st.shown = st.moves[st.moves.length - 1][1];
            audio.stopSfx(Sfx.wheel);
            audio.ui('yes');
            st.holdUntil = Math.max(
              st.holdUntil,
              nowMs + WHEEL_HOLD_FRAMES * WHEEL_FRAME_MS * Math.max(0.5, pace),
            );
          }
          if (st.landed && nowMs >= st.holdUntil) {
            this.closeState(st);
            return;
          }
        }

        const tapped = input.confirm || input.cancel || input.tapped;
        if (!tapped) return;
        if (input.tapped) input.consumeTap();

        if (st.waiting && st.resolveAsk) {
          const stop = Math.max(1, Math.floor(phi) + 1);
          st.stopped = true;
          st.stoppedAt = nowMs;
          st.waiting = false;
          st.orphanUntil = nowMs + 6000;
          audio.ui('click');
          const ra = st.resolveAsk;
          st.resolveAsk = null;
          ra(stop);
          return;
        }

        if (t) {
          if (st.landed) {
            this.closeState(st);
          } else if (!t.human) {
            st.t0 = nowMs - t.result * st.frameMs;
          }
        }
      },
      render: (nowMs) => {
        // Subtle dim over Map Stage only so right-hand PlayerPanel + Calendar stay crisp!
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(96, 10, 22, 64));

        // Upstream .wh-scene.side side-by-side layout centered over Map Stage
        const totalW = 556;
        const startX = Math.round((STAGE_W - totalW) * 0.5);
        const midY = 46 + Math.round((SCREEN_H - 46) * 0.5);

        // Left: Upstream toy .msg box with golden ribbon & prompt / result hint
        const bx = startX;
        const bw = 278;
        const bh = 186;
        const by = Math.round(midY - bh * 0.5);
        draw.msgBox(bx, by, bw, bh, { ribbon: st.head, radius: 22 });
        draw.textWrap(st.body, bx + 20, by + 44, bw - 40, 20, 0xffffffff, 6, 1, true, 3);

        if (st.waiting) {
          const blinkA = Math.round(145 + 110 * (0.5 + 0.5 * Math.sin(nowMs * 0.0057)));
          draw.roundRect(bx + 16, by + bh - 46, bw - 32, 30, 15, argb(155, 8, 22, 68));
          draw.textCenter('點一下畫面，停止轉盤！', bx + bw * 0.5, by + bh - 40, 13, argb(blinkA, 255, 225, 74), 1);
        } else if (st.landed && st.timeline) {
          const unitTxt = (WHEEL_UNITS[st.kind] ?? ((v: number) => String(v)))(st.timeline.value);
          draw.roundRect(bx + 26, by + bh - 48, bw - 52, 32, 16, argb(190, 24, 58, 128));
          draw.textCenter(`結果：${unitTxt}`, bx + bw * 0.5, by + bh - 42, 20, 0xfffff07a, 1);
        } else {
          draw.roundRect(bx + 26, by + bh - 46, bw - 52, 30, 15, argb(145, 8, 22, 68));
          draw.textCenter(st.stopped ? '減速定位中…' : '轉盤轉動中…', bx + bw * 0.5, by + bh - 40, 12, 0xffd2e8ff, 0);
        }

        // Right: Smoothly rotating HD RichMan 4 Wheel (Panel#68..71 frame 2 rotated 30°/cell via quad4v!)
        const wCx = startX + bw + 126;
        const wCy = midY + 12;
        const wRad = 104;
        draw.circle(wCx + 4, wCy + 8, wRad + 4, argb(105, 0, 0, 0));
        if (st.landed) {
          // Warm golden landing halo ring
          const pulse = 0.5 + 0.5 * Math.sin((nowMs - st.landedAt) * 0.014);
          draw.softGlowCircle(wCx, wCy, wRad + 20 + pulse * 6, 0xffd648, Math.round(130 + pulse * 65), true);
        }

        const wheelRad = st.shown * (Math.PI / 6);
        const zoom = (wRad * 2) / 165;
        if (!bank.drawSpriteRot('Panel', st.res, 2, wCx, wCy, wheelRad, zoom, zoom, 0xffffffff, false)) {
          const cell = ((Math.round(st.shown) % 12) + 12) % 12;
          if (!bank.drawSpriteInBox('Panel', st.res, 2 + cell, wCx - wRad, wCy - wRad, wRad * 2, wRad * 2)) {
            draw.circle(wCx, wCy, wRad, 0xff285ca8);
            draw.textCenter(`${cell + 1}`, wCx, wCy - 14, 28, 0xffffe680, 1, false);
          }
        }

        // Upstream .wh-scene.landed .wh-wheel brightness flash (360ms, peak at 40%)
        if (st.landed && nowMs - st.landedAt < 360) {
          const lu = (nowMs - st.landedAt) / 360;
          const flash = lu < 0.4 ? lu / 0.4 : (1 - lu) / 0.6;
          draw.softGlowCircle(wCx, wCy, wRad + 6, 0xfff4c8, Math.round(flash * 140), true);
        }

        // Upstream .wh-hub: compact 22px metallic gold axle cap (scaled to wheel zoom)
        const hubR = Math.round(11 * zoom);
        draw.circle(wCx, wCy + 2, hubR + 1, argb(135, 0, 0, 0));
        draw.circle(wCx, wCy, hubR, 0xff7a4f00);
        draw.circle(wCx, wCy, Math.max(4, hubR - 2), 0xffc98b00);
        draw.circle(wCx, wCy - 1, Math.max(3, hubR - 4), 0xffffd34a);
        draw.circle(wCx - Math.round(hubR * 0.24), wCy - Math.round(hubR * 0.28), Math.max(2, Math.round(hubR * 0.34)), 0xfffff6c4);

        // Upstream .wh-badge.on: borderless bold golden value popping cleanly over the center hub
        if (st.landed && st.timeline) {
          const age = Math.min(1, (nowMs - st.landedAt) / 420);
          const pop = age < 0.58 ? 0.35 + (age / 0.58) * 0.78 : 1.13 - ((age - 0.58) / 0.42) * 0.13;
          const unitTxt = (WHEEL_UNITS[st.kind] ?? ((v: number) => String(v)))(st.timeline.value);
          const alpha = Math.round(Math.min(1, age * 3.5) * 255);
          const byOff = Math.round((1 - pop) * -10);
          draw.softGlowCircle(wCx, wCy + byOff, Math.round(46 * pop), 0xffbe3c, Math.round(alpha * 0.68), true);
          const tx = wCx;
          const ty = wCy - 17 + byOff;
          const rimCol = argb(alpha, 106, 42, 0);
          draw.textCenter(unitTxt, tx + 2, ty, 30, rimCol, 0);
          draw.textCenter(unitTxt, tx - 2, ty, 30, rimCol, 0);
          draw.textCenter(unitTxt, tx, ty + 2, 30, rimCol, 0);
          draw.textCenter(unitTxt, tx, ty - 2, 30, rimCol, 0);
          draw.textCenter(unitTxt, tx, ty, 30, argb(alpha, 255, 242, 122), 0);
        }

        // Upstream .wh-angel at exact (265, 230) relative to wheel (220, 320): anchor-preserving + -8° wave on stop!
        const bob = Math.sin(nowMs * 0.0039) * 2.5;
        const waveAge = st.stopped && nowMs - st.stoppedAt < 400 ? (nowMs - st.stoppedAt) / 400 : 1;
        const waveEase = waveAge < 1 ? (1 - waveAge) * (1 - waveAge) : 0;
        const waveRad = waveEase * (-8 * Math.PI / 180);
        const waveSc = 1 + waveEase * 0.06;
        const angelX = wCx + 45 * zoom;
        const angelY = wCy - 90 * zoom + bob;
        const angelFrame = st.stopped ? 1 : 0;
        if (!bank.drawSpriteRot('Panel', st.res, angelFrame, angelX, angelY, waveRad, zoom * waveSc, zoom * waveSc, 0xffffffff, false)) {
          bank.drawSpriteInBox('Panel', st.res, angelFrame, wCx + 32, wCy - wRad - 32 + bob, 108, 88);
        }
      },
    };

    st.modal = modal;
    this.live = st;
    setModal(modal);
    return st;
  }

  ask(ask: Extract<Ask, { t: 'wheel' }>, setModal: (m: ModalView | null) => void, pace = 1): Promise<number> {
    const st = this.openState(ask.kind, ask.name, ask.start, WHEEL_FRAME_MS, setModal, pace);
    st.waiting = true;
    return new Promise(resolve => {
      st.resolveAsk = resolve;
    });
  }

  fx(d: Record<string, unknown>, pace: number, setModal: (m: ModalView | null) => void, quickMs = 0): Promise<void> {
    const cells = Array.isArray(d.cells) ? (d.cells as number[]) : [];
    if (!cells.length) return Promise.resolve();
    const t: WheelTimeline = {
      cells,
      start: Number(d.start) || 0,
      stop: Number(d.stop) || 1,
      result: Number(d.result) || Math.max(1, cells.length - 1),
      end: Number(d.end) || cells.length - 1,
      value: Number(d.value) || 1,
      human: quickMs > 0 ? false : !!d.human,
    };
    const kind = Number(d.wheel) & 3;
    let st = this.live && !this.live.closed && this.live.kind === kind && quickMs <= 0 ? this.live : null;
    if (!st) {
      const fms = quickMs > 0
        ? Math.max(8, quickMs / Math.max(1, t.result))
        : WHEEL_FRAME_MS * (t.human ? 1 : Math.max(0.5, pace));
      st = this.openState(kind, String(d.name ?? ''), t.start, fms, setModal, pace);
    }
    st.timeline = t;
    st.orphanUntil = 0;
    st.moves = [];
    let n = t.start;
    let prev = t.start;
    for (let f = 0; f < t.cells.length; f++) {
      const c = t.cells[f];
      if (c !== prev) {
        n += (c - prev + 12) % 12;
        st.moves.push([f, n]);
        prev = c;
      }
    }
    if (st.stopped) st.waiting = false;
    return new Promise(resolve => {
      st!.resolveFx = resolve;
    });
  }

  forceClose() {
    if (this.live) this.closeState(this.live);
  }
}

interface SlotTimeline {
  reels: number[][];
  pull: number;
  leverUp: number;
  result: number;
  end: number;
  amount: number;
  mult: number;
  human: boolean;
}

interface SlotCoin {
  x: number;
  y: number;
  vy: number;
  phase: number;
  delay: number;
}

interface SlotLiveState {
  god: number;
  big: boolean;
  small: 0 | 1;
  title: string;
  prompt: string;
  f: number;
  pos: number[];
  prevPos: number[];
  landBounce: number[];
  lever: boolean;
  waiting: boolean;
  clicked: boolean;
  amount: number | null;
  mult: number;
  jackpotAt: number;
  holdUntil: number;
  orphanUntil: number;
  lastTickMs: number;
  closed: boolean;
  timeline: SlotTimeline | null;
  coins: SlotCoin[];
  resolveAsk: ((frame: number) => void) | null;
  resolveFx: (() => void) | null;
  setModal: ((m: ModalView | null) => void) | null;
}

const SLOT_TEXTS: Record<number, string> = {
  1: '向所有對手收...',
  2: '送您...',
  5: '付給每個人...',
  6: '損失...',
};

export class SlotMachineController {
  private live: SlotLiveState | null = null;

  private closeState(st: SlotLiveState) {
    if (st.closed) return;
    st.closed = true;
    audio.stopSfx(Sfx.slot);
    if (this.live === st) this.live = null;
    st.setModal?.(null);
    const ra = st.resolveAsk;
    st.resolveAsk = null;
    ra?.(0);
    const rf = st.resolveFx;
    st.resolveFx = null;
    rf?.();
  }

  private applyFrame(st: SlotLiveState, f: number, nowMs: number) {
    const t = st.timeline;
    if (!t) return;
    const row = t.reels[Math.min(Math.max(0, f), t.reels.length - 1)] ?? st.pos;
    for (let r = st.small; r < 4; r++) {
      const next = row[r] ?? 0;
      const wasMoving = st.prevPos[r] !== st.pos[r];
      if (next === st.pos[r] && wasMoving && next % 2 === 0 && f > t.pull) {
        st.landBounce[r] = nowMs;
        audio.sfx(Sfx.key);
      }
      st.prevPos[r] = st.pos[r];
      st.pos[r] = next;
    }
    st.lever = f >= t.pull && f < t.leverUp;
    if (f >= t.pull && !st.clicked) {
      st.clicked = true;
      audio.ui('click');
    }
    if (f >= t.result && st.amount === null) {
      st.amount = t.amount;
      st.mult = t.mult;
      audio.stopSfx(Sfx.slot);
      if (t.mult > 1) {
        st.jackpotAt = nowMs;
        audio.sfx(Sfx.fireworks);
        st.coins = Array.from({ length: 24 }, (_, idx) => ({
          x: (idx * 37 + 19) % 300 - 150,
          y: -140 - (idx % 5) * 32,
          vy: 150 + (idx % 6) * 28,
          phase: idx * 0.9,
          delay: (idx % 8) * 90,
        }));
      } else {
        audio.ui('yes');
      }
    }
  }

  private openState(
    god: number,
    big: boolean,
    setModal: (m: ModalView | null) => void,
  ): SlotLiveState {
    if (this.live) this.closeState(this.live);
    bank.warmSprite('Panel', 67, false);
    bank.warmSprite('Data', 395 + god, false);
    const godName = OBJECT_NAMES[god - 1] ?? '神明';
    const now = performance.now();
    const st: SlotLiveState = {
      god,
      big,
      small: big ? 0 : 1,
      title: `${godName}附身`,
      prompt: SLOT_TEXTS[god] ?? '神明拉霸中…',
      f: 0,
      pos: [1, 1, 1, 1],
      prevPos: [0, 0, 0, 0],
      landBounce: [0, 0, 0, 0],
      lever: false,
      waiting: false,
      clicked: false,
      amount: null,
      mult: 1,
      jackpotAt: 0,
      holdUntil: 0,
      orphanUntil: 0,
      lastTickMs: now,
      closed: false,
      timeline: null,
      coins: [],
      resolveAsk: null,
      resolveFx: null,
      setModal,
    };

    audio.sfx(Sfx.slot, true);

    const modal: ModalView = {
      blocksBoard: true,
      onDispose: () => audio.stopSfx(Sfx.slot),
      update: (_dtMs, nowMs) => {
        if (st.closed) return;

        if (!st.timeline && st.orphanUntil > 0 && nowMs >= st.orphanUntil) {
          this.closeState(st);
          return;
        }

        const tapped = input.confirm || input.cancel || input.tapped;
        if (tapped) {
          if (input.tapped) input.consumeTap();
          if (st.waiting && st.resolveAsk) {
            st.waiting = false;
            st.lever = true;
            st.clicked = true;
            st.orphanUntil = nowMs + 5000;
            audio.ui('click');
            const pull = Math.max(1, st.f);
            const ra = st.resolveAsk;
            st.resolveAsk = null;
            ra(pull);
            return;
          }
          if (st.timeline) {
            if (st.amount !== null) {
              // Upstream slot-machine.ts:264 preserves 1500ms jackpot celebration hold
              if (st.mult > 1 && st.jackpotAt > 0 && nowMs - st.jackpotAt < 1500) {
                st.f = st.timeline.end;
                if (st.holdUntil === 0) st.holdUntil = st.jackpotAt + 1500;
                return;
              }
              this.closeState(st);
              return;
            }
            if (!st.timeline.human) {
              st.f = st.timeline.result;
              this.applyFrame(st, st.f, nowMs);
              st.lastTickMs = nowMs;
              return;
            }
          }
        }

        // Advance at exact 30ms upstream SLOT_FRAME_MS cadence
        let n = Math.floor((nowMs - st.lastTickMs) / SLOT_FRAME_MS);
        if (n > 0) {
          st.lastTickMs += n * SLOT_FRAME_MS;
          if (n > 8) n = 8;
          while (n-- > 0) {
            if (!st.timeline) {
              for (let r = 0; r < 4; r++) st.prevPos[r] = st.pos[r];
              if (st.f % 10 === 0) {
                for (let r = 0; r < 4; r++) {
                  st.pos[r] = Math.floor(Math.random() * 10) * 2 + 1;
                  st.prevPos[r] = st.pos[r];
                }
              }
              for (let r = st.small; r < 4; r++) st.pos[r] = (st.pos[r] + 1) % 20;
              st.f++;
            } else {
              this.applyFrame(st, st.f, nowMs);
              if (st.f >= st.timeline.end) {
                if (st.holdUntil === 0) {
                  st.holdUntil = nowMs + (st.mult > 1 ? 1500 : 120);
                }
                break;
              }
              st.f++;
            }
          }
        }

        if (st.timeline && st.holdUntil > 0 && nowMs >= st.holdUntil) {
          this.closeState(st);
        }
      },
      render: (nowMs) => {
        draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(108, 10, 22, 64));

        // Upstream .sm-scene.side layout centered over Map Stage
        const totalW = 568;
        const startX = Math.round((STAGE_W - totalW) * 0.5);
        const midY = 46 + Math.round((SCREEN_H - 46) * 0.5);
        const machCx = startX + 266 + 144;
        const machCy = midY + 14;

        // Exact upstream CSS .sm-rays radial-masked starburst behind the machine (豹子號 ×2 / 777 大獎 ×3)
        if (st.mult > 1 && st.jackpotAt > 0) {
          const rot = ((nowMs - st.jackpotAt) / 6000) * Math.PI * 2;
          const scIn = 0.72 + 0.28 * Math.min(1, (nowMs - st.jackpotAt) / 380);
          const is777 = st.mult > 2;
          draw.softGlowCircle(machCx, machCy, 225 * scIn, is777 ? 0xff6240 : 0xffdc5a, 155, true);
          draw.sunburstRays(machCx, machCy, 295 * scIn, rot, is777 ? 0xff5a3c : 0xffe26e, 190);
          if (is777) {
            // Secondary golden ray layer offset by 8° matching .sm-777 .sm-rays!
            draw.sunburstRays(machCx, machCy, 285 * scIn, rot + (8 * Math.PI) / 180, 0xffdc5a, 175);
          }
        }

        // Left: Toy .msg box with God ribbon + God sprite + prompt or final golden payout
        const bx = startX;
        const bw = 266;
        const bh = 196;
        const by = Math.round(midY - bh * 0.5);
        draw.msgBox(bx, by, bw, bh, { ribbon: st.title, radius: 22 });
        bank.drawSpriteInBox('Data', 395 + st.god, 0, bx + 18, by + 44, 66, 78);

        if (st.amount === null) {
          draw.textWrap(st.prompt, bx + 92, by + 56, bw - 108, 20, 0xffffffff, 6, 1, false, 3);
        } else {
          if (st.mult > 1) {
            const bonusTxt = st.mult > 2 ? `777 大獎！×${st.mult}` : `豹子號！×${st.mult}`;
            draw.roundRect(bx + 90, by + 46, bw - 106, 26, 13, st.mult > 2 ? 0xffd82626 : 0xffe08408);
            draw.textCenter(bonusTxt, bx + 90 + (bw - 106) * 0.5, by + 51, 15, 0xfffff8a8, 1);
          } else {
            draw.text(st.god === 5 || st.god === 6 ? '金額結算' : '幸運獎金', bx + 94, by + 48, 15, 0xffc8e8ff, 0);
          }
          const amtStr = `${money(st.amount)}元`;
          const amtPx = amtStr.length > 8 ? 20 : 28;
          draw.textFit(amtStr, bx + 92, by + 82, bw - 104, amtPx, 0xfffff07a, 1, 'left');
        }

        if (st.waiting) {
          const blinkA = Math.round(145 + 110 * (0.5 + 0.5 * Math.sin(nowMs * 0.0057)));
          draw.roundRect(bx + 16, by + bh - 46, bw - 32, 30, 15, argb(165, 8, 22, 68));
          draw.textCenter('點一下畫面，拉下拉桿！', bx + bw * 0.5, by + bh - 40, 13, argb(blinkA, 255, 225, 74), 1);
        } else if (st.amount !== null) {
          draw.roundRect(bx + 26, by + bh - 46, bw - 52, 30, 15, argb(155, 8, 22, 68));
          draw.textCenter('點一下繼續', bx + bw * 0.5, by + bh - 40, 12, 0xffd2f2ff, 0);
        } else {
          draw.roundRect(bx + 26, by + bh - 46, bw - 52, 30, 15, argb(145, 8, 22, 68));
          draw.textCenter('滾輪轉動開獎中…', bx + bw * 0.5, by + bh - 40, 12, 0xffd2e8ff, 0);
        }

        // Right: REAL RichMan 4 HD Slot Machine (Panel#67 f0=4-reel / f1=3-reel, f2/3=lever)
        // + Upstream smooth 60fps white cylindrical digit drums (slot-machine.css .sm-reel, red 7, cylinder shade)!
        const scale = 1.24;
        const drawnBody = bank.drawSprite('Panel', 67, st.small, machCx, machCy, scale);
        if (drawnBody) {
          const reelOffsets = st.big ? [-75, -38, -1, 36] : [-57, -20, 17];
          const rw = Math.round(36 * scale);
          const rh = Math.round(36 * scale);
          const isJack = st.mult > 1 && st.jackpotAt > 0;
          const flashOn = isJack && Math.floor((nowMs - st.jackpotAt) / 160) % 2 === 0;
          const subFrac = Math.max(0, Math.min(1, (nowMs - st.lastTickMs) / SLOT_FRAME_MS));
          for (let i = 0; i < reelOffsets.length; i++) {
            const r = st.small + i;
            const curPos = ((st.pos[r] ?? 0) % 20 + 20) % 20;
            const prevPos = ((st.prevPos[r] ?? curPos) % 20 + 20) % 20;
            const isStep = ((curPos - prevPos + 20) % 20) === 1;
            const posVal = isStep ? ((prevPos + subFrac) % 20) : curPos;
            const bounceAge = st.landBounce[r] > 0 ? Math.min(1, (nowMs - st.landBounce[r]) / 240) : 1;
            const bounceY = bounceAge < 1 ? Math.sin(bounceAge * Math.PI) * -5 : 0;
            const rx = Math.round(machCx + reelOffsets[i] * scale);
            const ry = Math.round(machCy);
            // White cylindrical drum background (grey side rims + bright white center)
            draw.roundRect(rx, ry, rw, rh, 4, flashOn ? 0xfffff8c8 : 0xffd8d8d8);
            draw.rect(rx + Math.round(rw * 0.22), ry + 1, Math.round(rw * 0.56), rh - 2, flashOn ? 0xffffffe8 : 0xffffffff);
            // Smoothly scrolling 60fps adjacent digits (0..9, red 7!)
            const rawDigit = posVal * 0.5;
            const d0 = Math.floor(rawDigit) % 10;
            const d1 = (d0 + 1) % 10;
            const frac = rawDigit - Math.floor(rawDigit);
            draw.pushClip(rx + 1, ry + 1, rw - 2, rh - 2);
            const y0 = Math.round(ry + (rh - 30) * 0.5 - frac * rh + bounceY);
            const fastBlur = isStep && st.amount === null;
            const c0 = d0 === 7 ? (fastBlur ? 0xb8d4121a : 0xffd4121a) : (fastBlur ? 0xb81b1b1b : 0xff1b1b1b);
            const c1 = d1 === 7 ? (fastBlur ? 0xb8d4121a : 0xffd4121a) : (fastBlur ? 0xb81b1b1b : 0xff1b1b1b);
            if (fastBlur) {
              draw.textCenter(String(d0), rx + rw * 0.5, y0 - 3, 28, d0 === 7 ? 0x44d4121a : 0x441b1b1b, 0, false);
              draw.textCenter(String(d0), rx + rw * 0.5, y0 + 3, 28, d0 === 7 ? 0x44d4121a : 0x441b1b1b, 0, false);
            }
            draw.textCenter(String(d0), rx + rw * 0.5, y0, 28, c0, 0, false);
            if (frac > 0.01) {
              if (fastBlur) {
                draw.textCenter(String(d1), rx + rw * 0.5, y0 + rh - 3, 28, d1 === 7 ? 0x44d4121a : 0x441b1b1b, 0, false);
              }
              draw.textCenter(String(d1), rx + rw * 0.5, y0 + rh, 28, c1, 0, false);
            }
            // Top & bottom cylindrical shadow bands + center specular highlight (.sm-reel::after)
            draw.gradRectV(rx, ry, rw, Math.round(rh * 0.32), argb(140, 0, 0, 0), argb(0, 0, 0, 0));
            draw.rect(rx + 1, ry + Math.round(rh * 0.42), rw - 2, Math.max(4, Math.round(rh * 0.14)), argb(62, 255, 255, 255));
            draw.gradRectV(rx, ry + Math.round(rh * 0.66), rw, Math.round(rh * 0.34), argb(0, 0, 0, 0), argb(140, 0, 0, 0));
            draw.popClip();
            draw.strokeRoundRect(
              rx,
              ry,
              rw,
              rh,
              4,
              isJack ? 2.2 : 1.2,
              isJack ? (st.mult > 2 ? 0xffff503c : 0xffffe65a) : argb(105, 0, 0, 0),
            );
          }
          const levDx = (st.big ? 97 : 78) * scale;
          const levDy = -80 * scale;
          if (st.waiting) {
            const gp = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
            draw.softGlowCircle(machCx + levDx, machCy + levDy + 18, 30 + gp * 8, 0xffe15c, Math.round(90 + gp * 75), true);
          }
          bank.drawSprite('Panel', 67, st.lever ? 3 : 2, machCx + levDx, machCy + levDy, scale);
        } else {
          const reels = st.big ? 4 : 3;
          const rw = reels * 58 + (reels - 1) * 10;
          const rx0 = machCx - rw * 0.5;
          for (let i = 0; i < reels; i++) {
            const r = st.small + i;
            const digit = Math.floor((((st.pos[r] ?? 0) % 20 + 20) % 20) / 2);
            draw.cardTile(rx0 + i * 68, machCy - 44, 58, 88, { focused: false });
            draw.textCenter(String(digit), rx0 + i * 68 + 29, machCy - 14, 28, digit === 7 ? 0xffcc1e24 : 0xff2b1c08, 0, false);
          }
        }

        // Jackpot falling gold coins + upstream borderless slam-down .sm-banner
        if (st.mult > 1 && st.jackpotAt > 0) {
          const elapsed = nowMs - st.jackpotAt;
          for (const c of st.coins) {
            const tSec = Math.max(0, (elapsed - c.delay) / 1000);
            if (tSec <= 0) continue;
            const cy = machCy + c.y + c.vy * tSec;
            if (cy > SCREEN_H + 20) continue;
            const cx = machCx + c.x + Math.sin(tSec * 4 + c.phase) * 14;
            const squash = Math.max(0.22, Math.abs(Math.cos(tSec * 8 + c.phase)));
            draw.fillEllipse(cx, cy, 8 * squash, 8, 0xffffcf30, 10);
            draw.fillEllipse(cx, cy, 5 * squash, 5, 0xfffff2a8, 8);
          }
          const is777 = st.mult > 2;
          const slamT = Math.min(1, elapsed / 320);
          // Slam-down ease with slight overshoot bounce on impact (zero glyph-cache churn: fixed crisp 40px/44px)
          const slamDrop = slamT < 0.72
            ? -56 * (1 - (slamT / 0.72) * (slamT / 0.72))
            : Math.sin(((slamT - 0.72) / 0.28) * Math.PI) * 6;
          const pulseY = elapsed > 450 ? Math.sin((elapsed - 450) * 0.008) * 2.5 : 0;
          const banAlpha = Math.round(Math.min(1, elapsed / 110) * 255);
          const banY = Math.round(machCy - 166 + slamDrop + pulseY);
          // Impact shockwave halo at slam moment
          if (elapsed > 180 && elapsed < 580) {
            const sw = (elapsed - 180) / 400;
            draw.strokeEllipse(machCx, banY + 20, 72 + sw * 135, 18 + sw * 34, 2.6 * (1 - sw), argb(Math.round((1 - sw) * 210), 255, is777 ? 105 : 225, 74), 24);
          }
          draw.softGlowCircle(machCx, banY + 20, 138, is777 ? 0xff3c28 : 0xffa028, Math.round(banAlpha * 0.65), true);
          const banTxt = is777 ? '777 大獎！' : '豹子號！';
          const banPx = is777 ? 42 : 38;
          // 3D layered text-shadow matching .sm-banner (0 6px, 0 3px, outline + main bright text)
          draw.textCenter(banTxt, machCx, banY + 6, banPx, argb(banAlpha, is777 ? 90 : 90, is777 ? 0 : 24, is777 ? 6 : 0), 0);
          draw.textCenter(banTxt, machCx, banY + 3, banPx, argb(banAlpha, is777 ? 196 : 163, is777 ? 22 : 58, is777 ? 28 : 0), 0);
          draw.textCenter(banTxt, machCx, banY, banPx, argb(banAlpha, 255, is777 ? 255 : 225, is777 ? 255 : 74), 1);
        }
      },
    };

    this.live = st;
    setModal(modal);
    return st;
  }

  ask(ask: Extract<Ask, { t: 'slot-machine' }>, setModal: (m: ModalView | null) => void): Promise<number> {
    const st = this.openState(ask.god, !!ask.big, setModal);
    st.waiting = true;
    return new Promise(resolve => {
      st.resolveAsk = resolve;
    });
  }

  fx(d: Record<string, unknown>, setModal: (m: ModalView | null) => void): Promise<void> {
    const reels = Array.isArray(d.reels) ? (d.reels as number[][]) : [];
    if (!reels.length) return Promise.resolve();
    const t: SlotTimeline = {
      reels,
      pull: Number(d.pull) || 1,
      leverUp: Number(d.leverUp) || 6,
      result: Number(d.result) || Math.max(1, reels.length - 1),
      end: Number(d.end) || reels.length - 1,
      amount: Number(d.amount) || 0,
      mult: Number(d.mult) || 1,
      human: !!d.human,
    };
    const god = Number(d.god) || 1;
    let st = this.live && !this.live.closed && this.live.god === god ? this.live : null;
    let from = 0;
    if (st) {
      from = Math.min(t.pull + 1, t.reels.length - 1);
      st.clicked = true;
    } else {
      st = this.openState(god, !!d.big, setModal);
      from = 0;
    }
    st.timeline = t;
    st.orphanUntil = 0;
    st.waiting = false;
    st.f = from;
    st.lastTickMs = performance.now();
    this.applyFrame(st, from, st.lastTickMs);
    return new Promise(resolve => {
      st!.resolveFx = resolve;
    });
  }

  forceClose() {
    if (this.live) this.closeState(this.live);
  }
}

// ---------------------------------------------------------------------------
// 11. Pick-Player, Tycoon Travel & Amount Stepper Modals (Upstream .msg + .cardTile)
// ---------------------------------------------------------------------------
export function createPickPlayerModal(
  game: Game,
  ask: Extract<Ask, { t: 'pick-player' }>,
  resolve: (ans: number) => void,
): ModalView {
  let sel = 0;
  const ids = ask.players;
  const w = 640;
  const h = 368;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 8;

  return {
    blocksBoard: true,
    update() {
      if (!ids.length) {
        resolve(-1);
        return;
      }
      if (input.left || input.up) {
        sel = (sel - 1 + ids.length) % ids.length;
        audio.ui('hover');
      } else if (input.right || input.down) {
        sel = (sel + 1) % ids.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        audio.ui('yes');
        resolve(ids[sel]);
        return;
      }
      if (ask.cancellable && input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      for (let i = 0; i < ids.length; i++) {
        const cx = x + 26 + (i % 3) * 198;
        const cy = y + 58 + Math.floor(i / 3) * 90;
        if (input.hitTap(cx, cy, 188, 80)) {
          input.consumeTap();
          audio.ui('yes');
          resolve(ids[i]);
          return;
        }
      }
      if (ask.cancellable && input.hitTap(x + w - 144, y + h - 50, 118, 38)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      drawBackdrop(145);
      draw.msgBox(x, y, w, h, { ribbon: ask.title || '選擇目標角色' });

      for (let i = 0; i < ids.length; i++) {
        const pl = game.players[ids[i]];
        if (!pl) continue;
        const ch = CHARACTERS[pl.character];
        const foc = i === sel;
        const cx = x + 26 + (i % 3) * 198;
        const cy = y + 58 + Math.floor(i / 3) * 90;
        draw.cardTile(cx, cy, 188, 80, { focused: foc });
        draw.circlePortrait(pl.character, cx + 36, cy + 40, 26, rgb(ch?.color ?? 0x4a78b8, 255), 0xffffffff);
        draw.textFit(game.name(pl.id), cx + 70, cy + 16, 110, 15, 0xff4a2a00, 0);
        draw.text(money(pl.cash + pl.bank), cx + 70, cy + 44, 12, 0xff8a5210, 0, false);
      }

      if (ask.cancellable) {
        draw.candyButton(x + w - 144, y + h - 50, 118, 38, '取消', 'ghost', { px: 15 });
      }
    },
  };
}

export function createTravelModal(
  game: Game,
  ask: Extract<Ask, { t: 'travel' }>,
  resolve: (ans: number) => void,
): ModalView {
  let sel = Math.max(
    0,
    ask.options.findIndex(o => o.affordable),
  );
  if (sel < 0) sel = 0;
  const pl = game.players[ask.p];
  const mapList = getMapList();
  const w = 680;
  const h = 408;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 8;

  return {
    blocksBoard: true,
    update() {
      const opts = ask.options;
      if (input.up) {
        sel = (sel - 1 + opts.length) % opts.length;
        audio.ui('hover');
      } else if (input.down) {
        sel = (sel + 1) % opts.length;
        audio.ui('hover');
      }
      if (input.confirm) {
        const o = opts[sel];
        if (o && o.affordable) {
          audio.sfx(ask.via === 'airport' ? Sfx.airplane : Sfx.car);
          resolve(o.map);
          return;
        }
        audio.ui('error');
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      for (let i = 0; i < opts.length; i++) {
        if (input.hitTap(x + 24, y + 66 + i * 62, w - 48, 56)) {
          input.consumeTap();
          sel = i;
          if (opts[i].affordable) {
            audio.sfx(ask.via === 'airport' ? Sfx.airplane : Sfx.car);
            resolve(opts[i].map);
          } else audio.ui('error');
          return;
        }
      }
      if (input.hitTap(x + w - 156, y + h - 48, 132, 36)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      drawBackdrop(148);
      const ch = CHARACTERS[pl.character];
      const title = ask.via === 'airport' ? `航空櫃檯（自 ${ask.from} 出發）` : `新幹線車站（自 ${ask.from} 出發）`;
      draw.msgBox(x, y, w, h, {
        ribbon: title,
        ribbonChar: pl.character,
        ribbonCharColor: ch?.color,
      });
      draw.textRight(`${T('持有現金')} ${money(pl.cash)}`, x + w - 26, y + 32, 15, draw.msgSubColor(false), draw.msgStroke(false), false);

      ask.options.forEach((o: TravelOption, i: number) => {
        const foc = i === sel;
        const ry = y + 66 + i * 62;
        draw.cardTile(x + 24, ry, w - 48, 56, { focused: foc, disabled: !o.affordable });
        const pc = mapList.find(m => m.id === o.mapId)?.postcardPath;
        if (pc) {
          draw.roundRect(x + 32, ry + 6, 76, 44, 6, 0xffffffff);
          bank.drawPicInBox(pc, x + 34, ry + 8, 72, 40, 'cover');
        }
        const tx = pc ? x + 120 : x + 40;
        draw.text(o.name, tx, ry + 8, 20, o.affordable ? 0xff4a2a00 : 0xff8a7a6a, 0);
        draw.text(
          `${T('地產')} ${o.owned} · ${T('對手')} ${o.rivals}人${o.landIndex ? ` · ${T('地價')}×${o.landIndex}` : ''}`,
          tx,
          ry + 33,
          12,
          0xff7a5220,
          0,
          false,
        );
        const fareStr = o.price > 0 ? money(o.price) : T('免費');
        draw.roundRect(x + w - 134, ry + 15, 98, 26, 13, o.affordable ? 0xfff6b93a : argb(180, 210, 68, 76));
        draw.textCenter(fareStr, x + w - 85, ry + 19, 15, o.affordable ? 0xff4a2a00 : 0xffffffff, 0, false);
      });

      draw.candyButton(x + w - 156, y + h - 48, 132, 36, '留在本地', 'ghost', { px: 15 });
    },
  };
}

export function createAmountModal(
  ask: Extract<Ask, { t: 'amount' }>,
  resolve: (ans: number) => void,
): ModalView {
  const step = Math.max(1, ask.step || 100);
  const snapVal = (raw: number) => {
    const clamped = Math.max(ask.min, Math.min(ask.max, raw));
    return Math.max(ask.min, Math.min(ask.max, ask.min + Math.round((clamped - ask.min) / step) * step));
  };
  let val = snapVal(Math.round((ask.min + ask.max) * 0.5));
  const w = 510;
  const h = 304;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 6;
  const barX = x + 60;
  const barY = y + 128;
  const barW = w - 120;

  // Exact upstream hud.ts:604-616 quick-pick chips!
  const quickChips: { label: string; apply: () => number }[] = [];
  if (ask.max > ask.min) {
    if (ask.max - ask.min >= 20 * step) quickChips.push({ label: `+${fmtInt(10 * step)}`, apply: () => snapVal(val + 10 * step) });
    if (ask.max - ask.min >= 200 * step) quickChips.push({ label: `+${fmtInt(100 * step)}`, apply: () => snapVal(val + 100 * step) });
    quickChips.push({ label: '一半', apply: () => snapVal(Math.floor((ask.min + ask.max) / 2)) });
    quickChips.push({ label: `最多 ${fmtInt(ask.max)}`, apply: () => ask.max });
  }

  const chipRects = () => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    const gap = 8;
    const ch = 28;
    const cy = y + 162;
    const widths = quickChips.map(c => Math.max(66, texts.measure(c.label, 12, 0) + 22));
    const totW = widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * gap;
    let cx = Math.round(x + (w - totW) * 0.5);
    for (const cw of widths) {
      out.push({ x: cx, y: cy, w: cw, h: ch });
      cx += cw + gap;
    }
    return out;
  };

  return {
    blocksBoard: true,
    update() {
      if (input.left) {
        val = snapVal(val - step);
        audio.sfx(Sfx.slider);
      } else if (input.right) {
        val = snapVal(val + step);
        audio.sfx(Sfx.slider);
      } else if (input.up) {
        val = snapVal(val + step * 5);
        audio.sfx(Sfx.slider);
      } else if (input.down) {
        val = snapVal(val - step * 5);
        audio.sfx(Sfx.slider);
      }
      if (input.btnPressed(BTN.SQUARE)) {
        val = ask.max;
        audio.ui('click');
      }
      if (input.btnPressed(BTN.TRIANGLE)) {
        val = ask.min;
        audio.ui('click');
      }

      if (input.confirm) {
        audio.ui('yes');
        resolve(val);
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }

      // Direct touch-drag on slider bar
      if (input.touchDown && input.touchX >= barX - 8 && input.touchX <= barX + barW + 8 && input.touchY >= barY - 12 && input.touchY <= barY + 30) {
        const ratio = Math.max(0, Math.min(1, (input.touchX - barX) / Math.max(1, barW)));
        const next = snapVal(ask.min + ratio * (ask.max - ask.min));
        if (next !== val) {
          val = next;
          audio.sfx(Sfx.slider);
        }
      }

      // Touch - / + buttons
      if (input.hitTap(x + 42, y + 78, 42, 36)) {
        input.consumeTap();
        val = snapVal(val - step);
        audio.sfx(Sfx.slider);
        return;
      }
      if (input.hitTap(x + w - 84, y + 78, 42, 36)) {
        input.consumeTap();
        val = snapVal(val + step);
        audio.sfx(Sfx.slider);
        return;
      }
      // Quick-pick chips
      const rects = chipRects();
      for (let i = 0; i < rects.length; i++) {
        const rc = rects[i];
        if (input.hitTap(rc.x, rc.y, rc.w, rc.h)) {
          input.consumeTap();
          val = quickChips[i].apply();
          audio.sfx(Sfx.slider);
          return;
        }
      }

      if (input.hitTap(x + 86, y + h - 56, 156, 40)) {
        input.consumeTap();
        audio.ui('yes');
        resolve(val);
      } else if (input.hitTap(x + w - 242, y + h - 56, 156, 40)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      drawBackdrop(140);
      draw.msgBox(x, y, w, h, { ribbon: ask.title || '輸入金額' });
      const ink = draw.msgTextColor(false);
      const inkSt = draw.msgStroke(false);
      const isLight = draw.isLightThemeBox(false);
      if (ask.text) draw.textCenter(ask.text, x + w * 0.5, y + 36, 15, ink, inkSt);

      draw.roundRect(x + 32, y + 66, w - 64, 134, 14, isLight ? argb(28, 120, 48, 18) : argb(165, 8, 24, 58));
      draw.strokeRoundRect(x + 32, y + 66, w - 64, 134, 14, 1.5, isLight ? argb(115, 160, 100, 36) : 0xffffe27a);

      // Touchable - / amount / +
      draw.candyButton(x + 42, y + 78, 42, 36, '-', 'ghost', { px: 20 });
      draw.textCenter(money(val), x + w * 0.5, y + 82, 26, isLight ? 0xff9e1b14 : 0xfffff07a, inkSt, false);
      draw.candyButton(x + w - 84, y + 78, 42, 36, '+', 'ghost', { px: 20 });

      // Draggable slider track + handle knob
      draw.roundRect(barX, barY, barW, 16, 8, isLight ? argb(70, 60, 30, 12) : argb(200, 6, 18, 42));
      const span = Math.max(1, ask.max - ask.min);
      const ratio = Math.max(0, Math.min(1, (val - ask.min) / span));
      if (ratio > 0.01) {
        draw.roundRectGradV(barX + 2, barY + 2, Math.max(14, (barW - 4) * ratio), 12, 6, 0xff9af5a4, 0xff2dbb48);
      }
      const knobX = barX + Math.round(barW * ratio);
      draw.circle(knobX, barY + 8, 11, 0xffffffff);
      draw.circle(knobX, barY + 8, 8, isLight ? 0xffb42a20 : 0xffffc42e);

      // Quick-pick chips (+10, +100, 一半, 最多)
      const rects = chipRects();
      for (let i = 0; i < rects.length; i++) {
        const rc = rects[i];
        draw.chipButton(rc.x, rc.y, rc.w, rc.h, quickChips[i].label, false, false, 12);
      }

      draw.candyButton(x + 86, y + h - 56, 156, 40, '確定', 'yes', { focused: true, px: 18 });
      draw.candyButton(x + w - 242, y + h - 56, 156, 40, '取消', 'no', { px: 18 });
    },
  };
}

// ---------------------------------------------------------------------------
// 12. Remake Special Ask Interactive Adapter (Chang'an / Qingming / Kabukicho / Casino)
// ---------------------------------------------------------------------------
export function createSpecialRemakeModal(game: Game, rawAsk: Ask, resolve: (ans: Answer) => void): ModalView | null {
  const anyAsk = rawAsk as unknown as Record<string, unknown>;
  const t = String(anyAsk.t);

  // Chang'an Post Horse Station
  if (t === 'cn-post') {
    const dests = (anyAsk.dests as { name: string; text: string; node: number }[]) ?? [];
    const fare = Number(anyAsk.fare ?? 0);
    const can = Boolean(anyAsk.can);
    const options: Option[] = dests.map(d => ({
      label: d.name,
      value: d.node,
      detail: `${d.text} (${money(fare)})`,
      disabled: !can,
    }));
    return createChooseModal(
      game,
      { t: 'choose', p: rawAsk.p, title: '長安驛站乘馬', text: `驛馬資費 ${money(fare)}`, options, cancellable: true },
      v => resolve(v > 0 ? v : -1),
    );
  }

  // Qingming Bianhe Canal Dock (1:1 Android 1.4.2 qm-dock.css + qm-ui.css using real painted qingming/ui/*.png!)
  if (t === 'qm-dock') {
    const isBoss = Boolean(anyAsk.boss);
    const isFull = Boolean(anyAsk.full);
    const isOpen = Boolean(anyAsk.open);
    const isFree = Boolean(anyAsk.free);
    const can = Boolean(anyAsk.can) && isOpen && (!isFull || isBoss);
    const fare = Number(anyAsk.fare ?? 0);
    bank.pic('maps/remake/qingming/dock/dock-wide.png', false);
    bank.pic('maps/remake/qingming/ui/title.png', false);
    bank.pic('maps/remake/qingming/ui/dialog.png', false);
    bank.pic('maps/remake/qingming/ui/tag.png', false);
    bank.pic('maps/remake/qingming/ui/btn-gold.png', false);
    bank.pic('maps/remake/qingming/ui/btn-ink.png', false);
    const promptText =
      isFull && !isBoss
        ? '梁山泊人數已滿，暫時無法登船。'
        : !isOpen
          ? `汴河漕運尚未開航（還剩 ${anyAsk.daysLeft ?? 0} 天）。`
          : isBoss && isFull
            ? `梁山泊雖已客滿，但東家可乘專船${isFree ? '免費' : `（${money(fare)}）`}前往！`
            : isFree
              ? '東家親臨，免費乘漕船前往梁山泊嗎？'
              : `客官要去梁山泊嗎？船資 ${money(fare)}，順水揚帆馬上就到！`;
    let focusYes = can;
    let done = false;
    const finish = (v: number) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    // Exact qm-dock.css landscape 960x544 geometry (scaled from 1600x900)
    const dlgX = 252, dlgW = 674, dlgH = 158, dlgY = 304;
    const btnW = 216, btnH = 58, btnY = 472;
    const yesX = dlgX + Math.round(dlgW * 0.5) - btnW - 22;
    const noX = can ? dlgX + Math.round(dlgW * 0.5) + 22 : dlgX + Math.round((dlgW - btnW) * 0.5);

    return {
      blocksBoard: true,
      update() {
        if (input.left || input.right) {
          if (can) { focusYes = !focusYes; audio.ui('hover'); }
        }
        if (input.confirm) {
          if (focusYes && can) { audio.sfx(Sfx.boat); finish(1); }
          else { audio.ui('no'); finish(-1); }
          return;
        }
        if (input.cancel) { audio.ui('no'); finish(-1); return; }
        if (can && input.hitTap(yesX, btnY, btnW, btnH)) {
          input.consumeTap(); audio.sfx(Sfx.boat); finish(1); return;
        }
        if (input.hitTap(noX, btnY, btnW, btnH)) {
          input.consumeTap(); audio.ui('no'); finish(-1);
        }
      },
      render() {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0d1620);
        bank.drawPicInBox('maps/remake/qingming/dock/dock-wide.png', 0, 0, SCREEN_W, SCREEN_H, 'cover');

        // Top-center Dragon Title Board (qingming/ui/title.png)
        const tw = 368, th = 50, tx = Math.round((SCREEN_W - tw) * 0.5);
        if (!bank.drawPicInBox('maps/remake/qingming/ui/title.png', tx, 14, tw, th, 'stretch')) {
          draw.roundRectGradV(tx, 14, tw, th, 12, 0xffa3221a, 0xff6e0f0b);
          draw.strokeRoundRect(tx, 14, tw, th, 12, 2, 0xffe6b448);
        }
        draw.textCenter('汴 河 漕 運', SCREEN_W * 0.5, 25, 24, 0xffffe39a, 1);

        // Top-right Fare Tag (qingming/ui/tag.png)
        const badge = isBoss ? '東家專船' : isFree ? '免費通行' : `船資 ${money(fare)}`;
        const tagW = 248, tagH = 54, tagX = SCREEN_W - tagW - 18, tagY = 72;
        if (!bank.drawPicInBox('maps/remake/qingming/ui/tag.png', tagX, tagY, tagW, tagH, 'stretch')) {
          draw.roundRectGradV(tagX, tagY, tagW, tagH, 10, 0xff9e1b14, 0xff6e0f0b);
        }
        draw.textFit(badge, tagX + 26, tagY + 17, tagW - 52, 16, 0xffffe6a6, 1, 'center');

        // Bottom-right Painted Scroll Dialog (qingming/ui/dialog.png) + 「船 夫」 tag above it!
        if (!bank.drawPicInBox('maps/remake/qingming/ui/dialog.png', dlgX, dlgY, dlgW, dlgH, 'stretch')) {
          draw.roundRectGradV(dlgX, dlgY, dlgW, dlgH, 14, 0xfffffaf0, 0xfff0dfba);
          draw.strokeRoundRect(dlgX, dlgY, dlgW, dlgH, 14, 2.5, 0xff9e1b14);
        }
        const whoX = dlgX + 46, whoY = dlgY - 22, whoW = 128, whoH = 38;
        if (!bank.drawPicInBox('maps/remake/qingming/ui/tag.png', whoX, whoY, whoW, whoH, 'stretch')) {
          draw.roundRectGradV(whoX, whoY, whoW, whoH, 8, 0xff9e1b14, 0xff6e0f0b);
        }
        draw.textCenter('船 夫', whoX + whoW * 0.5, whoY + 9, 17, 0xffffe6a6, 1);

        draw.textWrap(T(promptText), dlgX + 54, dlgY + 42, dlgW - 108, 21, 0xff4a2a12, 8, 0, true, 3);

        // Painted Song Lacquer Buttons (btn-gold.png & btn-ink.png) — ZERO Vita icons or box outlines!
        if (can) {
          if (!bank.drawPicInBox('maps/remake/qingming/ui/btn-gold.png', yesX, btnY, btnW, btnH, 'stretch')) {
            draw.roundRectGradV(yesX, btnY, btnW, btnH, 12, 0xffb42a20, 0xff7a120c);
          }
          draw.textCenter('登船啟航', yesX + btnW * 0.5, btnY + 16, 20, 0xffffeab0, 1);
        }
        if (!bank.drawPicInBox('maps/remake/qingming/ui/btn-ink.png', noX, btnY, btnW, btnH, 'stretch')) {
          draw.roundRectGradV(noX, btnY, btnW, btnH, 12, 0xff3a302a, 0xff16110e);
        }
        draw.textCenter('改日再來', noX + btnW * 0.5, btnY + 16, 20, 0xfff3e2b8, 1);
      },
    };
  }

  // Shengshi Ship Dock (1:1 Android 1.4.2 南京龍江寶船廠)
  if (t === 'ss-dock') {
    return createSsDockModal(game, rawAsk as unknown as SsDockAsk, v => resolve(v));
  }

  // Fallback for any other non-standard ask using upstream autoAnswer so engine never stalls
  resolve(autoAnswer(rawAsk));
  return null;
}

// ---------------------------------------------------------------------------
// 13. Illustrated News & Fate Board Modal (Panel#66 + Data#441..516)
// ---------------------------------------------------------------------------
const FATE_PICS = [
  477, 478, 479, 480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493,
  494, 495, 496, 497, 497, 497, 498, 498, 499, 500, 501, 501, 501, 502, 503, 504,
  505, 506, 507, 508, 505, 509, 510, 511, 512, 506, 507, 513, 514, 515, 510, 516,
];

export function createNewsFateModal(
  game: Game,
  kind: 'news' | 'fate',
  data: Record<string, unknown>,
  resolve: () => void,
  actorId?: number,
): ModalView {
  const id = Number(data.id ?? -1);
  const text = String(data.text ?? '');
  const title = kind === 'news' ? String(data.category ?? '新聞快報') : String(data.title ?? '命運');
  const localId = typeof data.local === 'string' && /^[a-z0-9-]+$/.test(data.local) ? data.local : '';
  const localCity = typeof data.city === 'string' ? data.city : '';
  const localPicPath = localId ? `maps/remake/events/${localId}.png` : '';
  const mapId = game.settings.mapId;
  const whoId = actorId !== undefined ? actorId : typeof data.p === 'number' ? data.p : undefined;
  const whoPl = whoId !== undefined ? game.players[whoId] : undefined;
  const isJqBoard = Boolean(data.jq) || mapId === 107;
  const isCnFrame = mapId === CHANGAN_MAP || mapId === QINGMING_MAP || mapId === 112 || mapId === 113;
  const isQmBoard = mapId === QINGMING_MAP;
  const isMsBoard = mapId === 112;
  const isSeaBoard = mapId === 113 || (mapId === 112 && Boolean(game.board.voyage && whoPl && whoPl.node > game.board.voyage.base));
  const picId = localPicPath ? 0 : id < 0 ? 0 : kind === 'news' ? 441 + id : (FATE_PICS[id < 33 ? id : id + 4 * (game.mapSlot & 3)] ?? 0);
  if (localPicPath) bank.pic(localPicPath, false);
  else if (picId) bank.warmSprite('Data', picId, false);
  if (isJqBoard) {
    bank.pic(kind === 'news' ? 'maps/remake/jiqing/paper-newsprint.png' : 'maps/remake/jiqing/frame-fate.png', false);
    if (kind === 'news') bank.warmSprite('map', 9103, false);
  }
  bank.warmSprite('Panel', 66, false);

  const rawFaces = Array.isArray(data.faces) ? (data.faces as { p: number; amount?: number }[]) : [];
  const faces = rawFaces.filter(f => game.players[f.p]);
  const manyFaces = faces.length > 4;
  if (manyFaces) faces.sort((a, b) => Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0));

  const vid = localPicPath ? undefined : boardVoice(kind, id, game.mapSlot);
  if (isJqBoard && kind === 'news') audio.sfx(Sfx.special);
  const voiceMs = audio.speak(vid);
  const livingHumans = game.players.filter(p => p.human && !p.bankrupt);
  const allAuto = livingHumans.length > 0 && livingHumans.every(p => p.autopilot);
  const openAt = performance.now();
  const safeVoiceMs = Number.isFinite(voiceMs) && voiceMs > 0 ? Math.min(8000, voiceMs) : 1400;
  // Upstream Android 1.4.2 news.ts: MIN_SHOW_MS = 4000ms readable hold + ARM_MS accidental-tap guard!
  const armMs = allAuto ? 320 : 850;
  const holdMs = allAuto
    ? Math.max(2000, Math.min(3600, safeVoiceMs + 250))
    : Math.max(4000, Math.min(8500, safeVoiceMs + 500));
  const untilMs = openAt + holdMs;

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs >= untilMs) {
        audio.stopSpeech();
        resolve();
        return;
      }
      if (nowMs - openAt < armMs) {
        if (input.tapped) input.consumeTap();
        return;
      }
      if (input.confirm || input.cancel || input.tapped) {
        if (input.tapped) input.consumeTap();
        audio.stopSpeech();
        resolve();
      }
    },
    render(nowMs) {
      const elapsed = Math.max(0, nowMs - openAt);
      const dropPop = popEase(elapsed, 420);
      // Dim Map Stage only (keep top toolbar & right-hand PlayerPanel + Calendar untouched!)
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(Math.round(118 * Math.min(1, dropPop)), 10, 12, 38));
      const isNews = kind === 'news';
      const boardPath = isNews ? 'hd_ui/news.png' : 'hd_ui/fate.png';

      // Exact upstream 462:504 board positioned cleanly BELOW top toolbar (y >= 56), with nw-drop entrance!
      const h = 468;
      const w = Math.round((h * 462) / 504); // 429
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5) - Math.round((1 - dropPop) * 44);

      // Exact upstream .nw-board outer border & theme background (news.css + theme-cn.css + theme-jq.css)!
      const outerGlow = isJqBoard ? (isNews ? 0xffb3131b : 0xff3a3a3a) : isNews ? 0xffffa21f : 0xffc04bff;
      const innerRim = isJqBoard ? (isNews ? 0xfff3e2b8 : 0xff3a3a3a) : 0xffffffff;
      draw.roundRect(x - 7, y - 5, w + 14, h + 14, isJqBoard ? 10 : 24, argb(110, 0, 0, 0));
      draw.roundRect(x - 6, y - 6, w + 12, h + 12, isJqBoard ? 9 : 23, outerGlow);
      draw.roundRect(x - 3, y - 3, w + 6, h + 6, isJqBoard ? 7 : 20, innerRim);

      const hasEraOverride = bank.hasArtOverride('Panel', 66, isNews ? 0 : 1);
      const drewJqBoard = isJqBoard && bank.drawPicInBox(isNews ? 'maps/remake/jiqing/paper-newsprint.png' : 'maps/remake/jiqing/frame-fate.png', x, y, w, h, 'stretch');
      const drewEraBoard = !drewJqBoard && hasEraOverride && bank.drawSpriteInBox('Panel', 66, isNews ? 0 : 1, x, y, w, h, 0xffffffff, false, 'stretch');
      const drewHdBoard = !drewJqBoard && !drewEraBoard && bank.drawPicInBox(boardPath, x, y, w, h, 'stretch');
      const drewBoard =
        drewJqBoard ||
        drewEraBoard ||
        drewHdBoard ||
        bank.drawSpriteInBox('Panel', 66, isNews ? 0 : 1, x, y, w, h, 0xffffffff, false, 'stretch');

      if (!drewBoard) {
        draw.roundRectGradV(
          x,
          y,
          w,
          h,
          isJqBoard ? 6 : 18,
          isJqBoard ? 0xffefe2c2 : isNews ? 0xff28a8f0 : 0xffc438b8,
          isJqBoard ? 0xffe4d2a6 : isNews ? 0xff164a9a : 0xff6e1458,
        );
      }

      // 1. Photo window (.nw-pic) drawn BEFORE header badges so nothing can ever paint over the header!
      // Exact measured white window of all 8 HD & Era frames (hd_ui/news.png, hd_ui/fate.png,
      // changan/qingming/nanjing places/0066): [41, 72 .. 399, 294] in 440x480 space (qingming fate: h=258).
      const sxB = w / 440;
      const syB = h / 480;
      const useInsetWindow = drewHdBoard || (drewEraBoard && isCnFrame);
      const px = x + Math.round((useInsetWindow ? 41 : isJqBoard ? (isNews ? 28 : 44) : 25) * sxB);
      const py = y + Math.round((useInsetWindow ? 72 : isJqBoard ? (isNews ? 52 : 58) : 46) * syB);
      const pw = Math.round((useInsetWindow ? 358 : isJqBoard ? (isNews ? 384 : 352) : 388) * sxB);
      const ph = Math.round((useInsetWindow ? (isQmBoard && !isNews ? 258 : 222) : isJqBoard ? (isNews ? 238 : 244) : 249) * syB);
      const tvU = Math.max(0, Math.min(1, (elapsed - 120) / 360));
      const tvScaleY = tvU < 1 ? Math.max(0.05, 1 - Math.pow(1 - tvU, 3)) : 1;
      const curPh = Math.max(4, Math.round(ph * tvScaleY));
      const curPy = py + Math.round((ph - curPh) * 0.5);
      if (isJqBoard) {
        draw.roundRect(px - 4, py - 4, pw + 8, ph + 8, 4, isNews ? 0xffb3131b : 0xff3a3a3a);
        draw.roundRect(px - 2, py - 2, pw + 4, ph + 4, 3, 0xfffff8e4);
      }
      if (tvU < 1) {
        draw.rect(px, py, pw, ph, argb(235, 12, 16, 28));
      }
      if (localPicPath) {
        if (!bank.drawPicInBox(localPicPath, px, curPy, pw, curPh, 'cover')) {
          draw.roundRectGradV(px, curPy, pw, curPh, 6, 0xff28385a, 0xff162038);
        }
      } else if (picId > 0) {
        bank.drawSpriteInBox('Data', picId, 0, px, curPy, pw, curPh, 0xffffffff, false, 'cover');
      }
      if (tvU > 0.01 && tvU < 0.85) {
        const flashA = Math.round((1 - tvU / 0.85) * 145);
        draw.rect(px, curPy, pw, curPh, argb(flashA, 255, 255, 255));
      }
      if (localCity) {
        const cw = Math.max(54, texts.measure(T(localCity), 12, 0, false) + 18);
        draw.roundRect(px + pw - cw - 6, py + ph - 26, cw, 20, 10, isJqBoard ? 0xffc8161d : argb(210, 18, 28, 62));
        draw.strokeRoundRect(px + pw - cw - 6, py + ph - 26, cw, 20, 10, 1.2, 0xffffd85a);
        draw.textCenter(T(localCity), px + pw - cw * 0.5 - 6, py + ph - 23, 12, isJqBoard ? 0xffffe58a : 0xffffef9a, 0, false);
      }

      // 2. Top Header Band (Jiqing red strip + Title + Concerned Player pill + Blinking LIVE badge)
      // Positioned cleanly ABOVE the photo bezel (py >= y+70 on HD/Era frames, py >= y+51 on Jiqing)!
      const titleU = Math.max(0, Math.min(1, (elapsed - 140) / 280));
      const titleSlide = Math.round((1 - titleU) * 18);
      const hdrMidY = isJqBoard ? (isNews ? y + 20 : y + 32) : useInsetWindow ? y + 38 : y + 23;
      const liveW = 74;
      const liveH = 24;
      const liveX = x + w - (useInsetWindow ? 36 : 22) - liveW;
      const liveY = Math.round(hdrMidY - liveH * 0.5);

      let whoX = x + w - (useInsetWindow ? 36 : 22);
      if (isNews) whoX = liveX - 8;
      if (whoPl) {
        const ch = CHARACTERS[whoPl.character];
        const pname = T(game.name(whoPl.id));
        const badgeW = Math.max(78, Math.min(134, texts.measure(pname, 12, 0, false) + 38));
        const badgeH = 26;
        const wx = whoX - badgeW;
        const wy = Math.round(hdrMidY - badgeH * 0.5);
        whoX = wx - 8;
        if (isJqBoard && isNews) {
          draw.roundRectGradV(x, y, w, 40, 4, 0xffc8161d, 0xffa50f15);
          bank.drawSpriteInBox('map', 9103, 0, x + 6, y + 2, 36, 36, 0xffffffff, false, 'contain');
        }
        draw.roundRect(wx, wy, badgeW, badgeH, 13, 0xffffffff);
        draw.roundRectGradV(wx + 2, wy + 2, badgeW - 4, badgeH - 4, 11, 0xfffff07a, 0xffffbf2e);
        draw.circlePortrait(whoPl.character, wx + 14, wy + badgeH * 0.5, 11, rgb(ch?.color ?? 0x4a78b8, 255), 0xffffffff);
        draw.textFit(pname, wx + 28, wy + 5, badgeW - 34, 12, 0xff5a2d00, 0, 'left');
      } else if (isJqBoard && isNews) {
        draw.roundRectGradV(x, y, w, 40, 4, 0xffc8161d, 0xffa50f15);
        bank.drawSpriteInBox('map', 9103, 0, x + 6, y + 2, 36, 36, 0xffffffff, false, 'contain');
      }

      if (isNews) {
        draw.roundRect(liveX, liveY, liveW, liveH, 9, isJqBoard ? 0xffb3131b : 0xffffffff);
        draw.roundRect(liveX + 2, liveY + 2, liveW - 4, liveH - 4, 7, isJqBoard ? 0xfffff3cf : 0xffe8243c);
        const blinkOn = Math.floor(nowMs / 480) % 2 === 0;
        draw.circle(liveX + 13, liveY + liveH * 0.5, 3.8, isJqBoard ? argb(blinkOn ? 255 : 95, 179, 19, 27) : argb(blinkOn ? 255 : 95, 255, 255, 255));
        draw.text('NEWS', liveX + 23, liveY + 5, 12, isJqBoard ? 0xffb3131b : 0xffffffff, 0, false);
      }

      const titleX = (isJqBoard && isNews ? x + 46 : isJqBoard ? x + 44 : useInsetWindow ? x + 36 : x + 24) - titleSlide;
      const titleMaxW = Math.max(96, whoX - (titleX + titleSlide));
      const titleSize = useInsetWindow ? 24 : 24;
      const titleY = Math.round(hdrMidY - titleSize * 0.58);
      if (isJqBoard && isNews) {
        draw.textFit(title, titleX, titleY, titleMaxW, 22, 0xffffe58a, 1, 'left');
      } else if (isJqBoard && !isNews) {
        draw.textFit(title, titleX, titleY, titleMaxW, 24, 0xffb3131b, 0, 'left');
      } else if (isMsBoard && isNews) {
        // theme-cn.css:153 南京城 邸報: cobalt title on white glow!
        draw.textFit(title, titleX - 1, titleY, titleMaxW, titleSize, 0xffffffff, 0, 'left');
        draw.textFit(title, titleX + 1, titleY, titleMaxW, titleSize, 0xffffffff, 0, 'left');
        draw.textFit(title, titleX, titleY - 1, titleMaxW, titleSize, 0xffffffff, 0, 'left');
        draw.textFit(title, titleX, titleY + 1, titleMaxW, titleSize, 0xffffffff, 0, 'left');
        draw.textFit(title, titleX, titleY, titleMaxW, titleSize, 0xff0f3a94, 0, 'left');
      } else {
        draw.textFit(title, titleX, titleY, titleMaxW, titleSize, isNews ? 0xffffffff : 0xffffe14a, 1, 'left');
      }

      // 5. Body Text Panel (exact theme-cn.css:99-109, theme-jq.css:59-61,213-214, news.css:73-78)!
      const hasRightFaces = faces.length > 0 && !manyFaces;
      const textLeft = isCnFrame && hasEraOverride ? Math.round(44 * sxB) : isJqBoard && !isNews ? Math.round(44 * sxB) : 26;
      const textTopRaw = isCnFrame && hasEraOverride
        ? (isNews ? 308 : isQmBoard ? 344 : 312)
        : isJqBoard && !isNews ? 324 : 308;
      const textX = x + textLeft;
      const textY = y + Math.round(textTopRaw * syB);
      const textW = hasRightFaces ? w - textLeft - 148 : w - textLeft * 2;
      const textH = manyFaces ? 58 : Math.max(56, y + h - 38 - textY);

      let bodyCol = 0xffffffff;
      let bodyStroke = 1;
      let bodyCenter = false;
      if (isCnFrame && hasEraOverride) {
        if (isNews && !isSeaBoard) {
          draw.roundRect(textX, textY, textW, textH, 6, argb(244, 255, 250, 236));
          draw.strokeRoundRect(textX, textY, textW, textH, 6, 1.5, isMsBoard ? 0xff1b4ca8 : 0xff8a5a2a);
          bodyCol = isMsBoard ? 0xff0f295c : 0xff2a1406;
          bodyStroke = 0;
        } else {
          draw.roundRect(textX, textY, textW, textH, 6, argb(240, 12, 18, 40));
          draw.strokeRoundRect(textX, textY, textW, textH, 6, 1.5, 0xffd9b24a);
          bodyCol = 0xfffff4d8;
          bodyStroke = 0;
        }
      } else if (isSeaBoard) {
        draw.roundRect(textX, textY, textW, textH, 6, argb(238, 8, 14, 40));
        draw.strokeRoundRect(textX, textY, textW, textH, 6, 1.5, 0xffd9b24a);
      } else if (isJqBoard) {
        bodyCol = isNews ? 0xff2a1406 : 0xff111111;
        bodyStroke = 0;
        bodyCenter = !isNews;
        if (isNews) {
          draw.roundRect(textX, textY, textW, textH, 6, argb(200, 255, 248, 230));
        }
      } else {
        draw.roundRect(
          textX,
          textY,
          textW,
          textH,
          11,
          isNews ? argb(156, 8, 28, 78) : argb(156, 62, 10, 56),
        );
      }
      const bodyPx = manyFaces ? 14 : text.length > 42 ? 15 : 19;
      draw.textWrap(
        text,
        textX + 10,
        textY + (manyFaces ? 6 : 8),
        textW - 20,
        bodyPx,
        bodyCol,
        manyFaces ? 3 : 5,
        bodyStroke,
        bodyCenter,
        manyFaces ? 2 : bodyPx >= 19 ? 4 : 5,
      );

      // 6. Affected player cards (<=4 down right side with staggered slide-in .nw-face; >4 Tycoon compact grid!)
      if (hasRightFaces) {
        const fxBase = x + w - 144;
        const fw = 122;
        const fh = Math.min(40, Math.floor((textH - (faces.length - 1) * 5) / faces.length));
        faces.forEach((f, idx) => {
          const fp = game.players[f.p];
          if (!fp) return;
          const fU = Math.max(0, Math.min(1, (elapsed - 380 - idx * 105) / 260));
          if (fU <= 0.02) return;
          const fx = fxBase + Math.round((1 - (1 - Math.pow(1 - fU, 3))) * 22);
          const fch = CHARACTERS[fp.character];
          const fy = textY + idx * (fh + 5);
          draw.roundRect(fx, fy, fw, fh, 10, argb(Math.round(242 * fU), 255, 255, 255));
          draw.circlePortrait(fp.character, fx + 18, fy + fh * 0.5, Math.min(13, fh * 0.38), 0xff8ea6d0, 0xffffffff);
          const nmH = texts.get('孫小美', 12, 0)?.h ?? 15;
          const nmY = f.amount ? fy + 4 : Math.round(fy + (fh - nmH) * 0.5);
          const nmW = draw.textFit(game.name(fp.id), fx + 35, nmY, fw - 54, 12, 0xff2a1a0a, 0);
          draw.charDot(fx + 35 + nmW + 8, nmY + nmH * 0.5, fch?.color ?? 0x4a78b8, 3.8, true);
          if (f.amount) {
            const amtStr = `${f.amount > 0 ? '+' : '−'}${fmtInt(Math.abs(f.amount))}`;
            draw.text(amtStr, fx + 35, fy + 20, 12, f.amount > 0 ? 0xff138a36 : 0xffd0202e, 0, false);
          }
        });
      } else if (manyFaces) {
        const cols = faces.length <= 6 ? 3 : 4;
        const rows = Math.min(3, Math.ceil(faces.length / cols));
        const perPage = cols * rows;
        const pages = Math.max(1, Math.ceil(faces.length / perPage));
        const pg = Math.floor(nowMs / 1800) % pages;
        const slice = faces.slice(pg * perPage, (pg + 1) * perPage);
        const gx0 = textX;
        const gy0 = textY + textH + 6;
        const cellW = Math.floor((textW - (cols - 1) * 4) / cols);
        const cellH = Math.min(26, Math.floor((y + h - 40 - gy0 - (rows - 1) * 3) / rows));
        slice.forEach((f, idx) => {
          const fp = game.players[f.p];
          if (!fp) return;
          const fch = CHARACTERS[fp.character];
          const cx = gx0 + (idx % cols) * (cellW + 4);
          const cy = gy0 + Math.floor(idx / cols) * (cellH + 3);
          draw.roundRect(cx, cy, cellW, cellH, 7, argb(236, 255, 255, 255));
          draw.circlePortrait(fp.character, cx + 12, cy + cellH * 0.5, Math.min(9, cellH * 0.36), rgb(fch?.color ?? 0x4a78b8, 255), 0xffffffff);
          const label = f.amount ? `${f.amount > 0 ? '+' : '−'}${fmtInt(Math.abs(f.amount))}` : game.name(fp.id);
          draw.textFit(label, cx + 23, cy + Math.max(2, Math.floor((cellH - 13) * 0.5)), cellW - 26, 12, f.amount ? (f.amount > 0 ? 0xff138a36 : 0xffd0202e) : 0xff2a1a0a, 0, 'left');
        });
      }

      // 7. Bottom translucent continue pill (.nw-tap with gentle horizontal bob once armed!)
      const armed = elapsed >= armMs;
      const bobX = armed ? Math.round(Math.sin(nowMs * 0.006) * 2.5) : 0;
      const tapW = 92;
      const tapX = (hasRightFaces ? x + 22 : x + w - tapW - 18) + bobX;
      const tapY = y + h - 32;
      draw.roundRect(tapX, tapY, tapW, 22, 11, isJqBoard ? argb(180, 255, 248, 228) : argb(armed ? 145 : 85, 0, 0, 0));
      draw.textCenter('點擊繼續', tapX + tapW * 0.5, tapY + 4, 12, isJqBoard ? 0xff7a1010 : armed ? 0xffffffff : argb(150, 255, 255, 255), 0);
    },
  };
}

// ---------------------------------------------------------------------------
// 13b. Monthly Bank Interest & Ranking Report Modal (Upstream Panel#25 month-report.ts)
// ---------------------------------------------------------------------------
export function createMonthReportModal(
  game: Game,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  audio.pushTheme(Theme.monthly);
  bank.warmSprite('Panel', 25, false);
  const livingHumans = game.players.filter(p => p.human && !p.bankrupt);
  const allAuto = livingHumans.length > 0 && livingHumans.every(p => p.autopilot);
  const isJiqing = game.settings.mapId === 107;
  const playAnim = data.animation !== false;

  interface ReportRow {
    p: number;
    character: number;
    bank: number;
    loan: boolean;
    interest: number;
  }
  const rows = Array.isArray(data.rows)
    ? (data.rows as ReportRow[])
    : game.players
        .filter(p => !p.bankrupt)
        .map(p => ({
          p: p.id,
          character: p.character,
          bank: p.bank,
          loan: p.loan > 0,
          interest: p.loan > 0 ? 0 : Math.trunc(p.bank * 0.1),
        }));
  const champion = typeof data.champion === 'number' ? data.champion : -1;
  const unlucky = typeof data.unlucky === 'number' ? data.unlucky : -1;
  const champStats = data.championStats as { cash: number; bank: number; wealth: number } | undefined;
  const unluckyStats = data.unluckyStats as { loss: number; gain: number; badDays: number } | undefined;

  if (champion >= 0 && rows[champion]) bank.warmSprite('Data', 416 + 2 * rows[champion].character, false);
  if (unlucky >= 0 && unlucky !== champion && rows[unlucky]) bank.warmSprite('Data', 417 + 2 * rows[unlucky].character, false);

  type Step = {
    pose: number;
    phase: 'intro' | 'deposits' | 'unlucky' | 'champion';
    balloon: number;
    line: string;
    voice: number;
    sfx?: number;
    ms: number;
  };
  const steps: Step[] = [];
  if (playAnim) {
    steps.push({ pose: 19, phase: 'intro', balloon: 1, line: '各位客戶辛苦了！\n又到了每月銀行\n結算的日子。', voice: 92, ms: allAuto ? 1100 : 2100 });
  }
  steps.push({ pose: 31, phase: 'deposits', balloon: 1, line: '大富翁銀行將\n根據您的存款，\n加發 10% 儲金利息。', voice: 93, ms: allAuto ? 1400 : 2600 });
  if (playAnim && unlucky >= 0 && unlucky !== champion && rows[unlucky]) {
    const uc = rows[unlucky].character;
    const uname = game.name(rows[unlucky].p);
    steps.push({ pose: 32, phase: 'unlucky', balloon: 1, line: `本月悲情人物是…\n${uname}！`, voice: 96 + uc, sfx: Sfx.monthly, ms: allAuto ? 1300 : 2600 });
    steps.push({ pose: 38, phase: 'unlucky', balloon: 3, line: '別灰心，\n再加油喔！', voice: 108, ms: allAuto ? 900 : 1700 });
  }
  if (playAnim && champion >= 0 && rows[champion]) {
    const cc = rows[champion].character;
    const cname = game.name(rows[champion].p);
    steps.push({ pose: 42, phase: 'champion', balloon: 1, line: `${isJiqing ? '本月勞動模範' : '本月冠軍'}是…\n${cname}！`, voice: 110 + cc, sfx: Sfx.monthlyLow, ms: allAuto ? 1400 : 2800 });
    steps.push({ pose: 45, phase: 'champion', balloon: 4, line: '其他人還要\n更努力喔！', voice: 122, ms: allAuto ? 900 : 1700 });
  }

  let stepIdx = 0;
  let stepStart = performance.now();
  let page = 0;
  const enterStep = (idx: number, nowMs: number) => {
    stepIdx = idx;
    stepStart = nowMs;
    const st = steps[idx];
    if (!st) return;
    if (st.sfx !== undefined) audio.sfx(st.sfx);
    if (st.voice > 0 && !allAuto) audio.speak(st.voice);
  };
  enterStep(0, stepStart);

  const finish = () => {
    audio.stopSpeech();
    audio.popTheme();
    resolve();
  };

  // Optical centers from upstream bubble-text.ts for Panel/25/{1,3,4}
  const BUBBLE_CENTER: Record<number, readonly [number, number]> = {
    1: [0.5, 0.374],
    3: [0.578, 0.497],
    4: [0.57, 0.5],
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      const st = steps[stepIdx];
      if (!st) {
        finish();
        return;
      }
      if (input.cancel) {
        finish();
        return;
      }
      if (rows.length > 4 && input.dirX !== 0) {
        const pages = Math.ceil(rows.length / 4);
        page = (page + input.dirX + pages) % pages;
        audio.ui('hover');
      }
      const skipBtnHit = input.hitTap(16, SCREEN_H - 54, 108, 38);
      if (skipBtnHit) {
        input.consumeTap();
        finish();
        return;
      }
      if (input.confirm || input.tapped || nowMs - stepStart >= st.ms) {
        if (input.tapped) input.consumeTap();
        if (stepIdx + 1 < steps.length) {
          enterStep(stepIdx + 1, nowMs);
        } else {
          finish();
        }
      }
    },
    render(nowMs) {
      const st = steps[Math.min(stepIdx, steps.length - 1)];
      const STAGE_SCALE = SCREEN_H / 480;
      const STAGE_W640 = Math.round(640 * STAGE_SCALE);
      const STAGE_OX = Math.round((SCREEN_W - STAGE_W640) * 0.5);
      const sx = (px: number) => STAGE_OX + px * STAGE_SCALE;
      const sy = (py: number) => py * STAGE_SCALE;

      // Side bezels
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff162244, 0xff090f22);
      draw.roundRect(STAGE_OX - 3, 0, STAGE_W640 + 6, SCREEN_H, 2, 0xffffd25a);

      // Authentic 640x480 Bank Stage (Panel#25.0)
      draw.pushClip(STAGE_OX, 0, STAGE_W640, SCREEN_H);
      if (!bank.drawSprite('Panel', 25, 0, STAGE_OX, 0, STAGE_SCALE, 0xffffffff, false, true)) {
        draw.gradRectV(STAGE_OX, 0, STAGE_W640, SCREEN_H, 0xff284688, 0xff122048);
      }

      // 激情歲月 red cloth banner across top
      if (isJiqing) {
        draw.rect(STAGE_OX, 0, STAGE_W640, Math.round(52 * STAGE_SCALE), 0xffb81818);
        draw.rect(STAGE_OX, Math.round(50 * STAGE_SCALE), STAGE_W640, 2, 0xffffd84d);
        draw.textCenter(`熱烈慶祝 ${month(game.date)}月份先進工作者評比大會`, STAGE_OX + STAGE_W640 * 0.5, Math.round(14 * STAGE_SCALE), 20, 0xffffffff, 1);
      }

      // Spotlight cone during champion / unlucky reveal
      const activeIdx = st.phase === 'unlucky' ? unlucky : st.phase === 'champion' ? champion : -1;
      if (activeIdx >= 0 && rows[activeIdx]) {
        const scx = sx(448);
        draw.softGlowCircle(scx, sy(220), 175 * STAGE_SCALE, st.phase === 'champion' ? 0xfff4a8 : 0x9ec8ff, 110, true);
        draw.fillEllipse(scx, sy(330), 108 * STAGE_SCALE, 24 * STAGE_SCALE, argb(145, 255, 250, 200), 18);
      }

      // Bank Girl Host (Panel#25 pose 19 / 31 / 32 / 38 / 42 / 45)
      const poseFrame = st.pose === 24 ? 31 : st.pose;
      bank.drawSprite('Panel', 25, poseFrame, sx(22), sy(64), STAGE_SCALE, 0xffffffff, false, true);

      // Speech Balloon (Panel#25.1 / 3 / 4) with optical BUBBLE_BODY centering
      if (st.line) {
        const bx = sx(196);
        const by = sy(isJiqing ? 68 : 12);
        const bw = 258 * STAGE_SCALE;
        const bh = 138 * STAGE_SCALE;
        const drewB = bank.drawSpriteInBox('Panel', 25, st.balloon, bx, by, bw, bh, 0xffffffff, false, 'contain');
        if (!drewB) {
          draw.cloudBox(bx, by, bw, bh);
        }
        const [cxF, cyF] = BUBBLE_CENTER[st.balloon] ?? [0.5, 0.45];
        const lines = T(st.line).split('\n');
        const lH = 22;
        const cy0 = by + bh * cyF - (lines.length * lH) * 0.5;
        lines.forEach((ln, li) => {
          draw.textCenter(ln, bx + bw * cxF, cy0 + li * lH, 16, 0xff3b1c08, 0, false);
        });
      }

      // Right side of stage: Deposits list OR Stage Award Reveal (Data#416+2c / #417+2c + Panel#25.2 stats board!)
      if (st.phase === 'intro' || st.phase === 'deposits') {
        const pages = Math.max(1, Math.ceil(rows.length / 4));
        const curPage = Math.min(page, pages - 1);
        const slice = rows.slice(curPage * 4, curPage * 4 + 4);
        const n = Math.max(1, slice.length);
        const topY = isJiqing ? 186 : 156;
        const gap = Math.min(76, Math.floor((312 - n * 64) / Math.max(1, n - 1)) + 64);
        slice.forEach((r, idx) => {
          const pl = game.players[r.p];
          if (!pl) return;
          const ry = topY + idx * Math.min(76, gap);
          const faceFrame = (st.phase === 'intro' ? 47 : 49) + 3 * r.character;
          bank.drawSpriteInBox('Panel', 25, faceFrame, sx(556), sy(ry - 8), 72 * STAGE_SCALE, 72 * STAGE_SCALE);
          if (st.phase === 'deposits') {
            const px = sx(342);
            const py = sy(ry - 6);
            const pw = 204 * STAGE_SCALE;
            const ph = 66 * STAGE_SCALE;
            if (!bank.drawSpriteInBox('Panel', 25, 11 + (idx % 4), px, py, pw, ph, 0xffffffff, false, 'stretch')) {
              draw.roundRect(px, py, pw, ph, 10, 0xfffff8e2);
              draw.strokeRoundRect(px, py, pw, ph, 10, 2, 0xffe2aa3a);
            }
            draw.textFit(T(game.name(pl.id)), px + 14, py + 7, pw * 0.48, 13, 0xff5a2c00, 0, 'left');
            draw.textRight(`${T('存款')} ${money(r.bank)}`, px + pw - 12, py + 7, 13, 0xff1c4a98, 0, false);
            const intTxt = r.loan ? T('貸款中無息') : `+${money(r.interest)}`;
            draw.textRight(`${T('利息')} ${intTxt}`, px + pw - 12, py + 43, 14, r.loan ? 0xffc82020 : 0xff147a32, 0, false);
          }
        });
      } else if (activeIdx >= 0 && rows[activeIdx]) {
        const r = rows[activeIdx];
        const flcId = (st.phase === 'champion' ? 416 : 417) + 2 * r.character;
        const fc = bank.frameCount('Data', flcId);
        const fi = fc > 0 ? Math.floor((nowMs - stepStart) / 75) % fc : 0;
        const ax = sx(354);
        const ay = sy(154);
        if (!bank.drawSpriteInBox('Data', flcId, fi, ax, ay, 188 * STAGE_SCALE, 178 * STAGE_SCALE)) {
          bank.drawSpriteInBox('Panel', 25, 47 + 3 * r.character, ax + 24, ay + 24, 140 * STAGE_SCALE, 140 * STAGE_SCALE);
        }
        // Stats board (Panel#25.2 at (440, 405))
        const sbx = sx(286);
        const sby = sy(346);
        const sbw = 320 * STAGE_SCALE;
        const sbh = 114 * STAGE_SCALE;
        if (!bank.drawSpriteInBox('Panel', 25, 2, sbx, sby, sbw, sbh, 0xffffffff, false, 'stretch')) {
          draw.roundRect(sbx, sby, sbw, sbh, 12, 0xfffff8e6);
          draw.strokeRoundRect(sbx, sby, sbw, sbh, 12, 2.5, 0xffe2aa3a);
        }
        const statLines: [string, string][] =
          st.phase === 'unlucky' && unluckyStats
            ? [
                ['獲獎原因', '本月最倒楣'],
                ['意外損失', money(unluckyStats.loss)],
                ['意外之財', money(unluckyStats.gain)],
                ['倒楣天數', `${unluckyStats.badDays}天`],
              ]
            : champStats
              ? [
                  ['獲獎原因', '總資產最多'],
                  ['目前現金', money(champStats.cash)],
                  ['銀行存款', money(champStats.bank)],
                  ['總資產額', money(champStats.wealth)],
                ]
              : [
                  ['獲獎人物', game.name(r.p)],
                  ['銀行存款', money(r.bank)],
                ];
        statLines.forEach(([k, v], j) => {
          const ly2 = sby + 16 + j * 23;
          draw.text(T(k), sbx + 26, ly2, 13, 0xff5a2c00, 0, false);
          draw.textRight(T(v), sbx + sbw - 24, ly2, 14, 0xff16489a, 0, false);
        });
      }
      draw.popClip();

      // Side bezel info & Skip button
      draw.textCenter(`${month(game.date)}月結算`, 58, 34, 15, 0xffffe88a, 1);
      draw.textCenter('存款加發 10%', 58, 62, 12, 0xffc0dcf8, 0);
      draw.candyButton(12, SCREEN_H - 52, 92, 38, '跳過', 'ghost', { px: 13 });
      draw.textCenter('點一下繼續', STAGE_OX + STAGE_W640 + 58, SCREEN_H - 36, 12, 0xffbfe0ff, 0);
    },
  };
}

// ---------------------------------------------------------------------------
// 14. Player Query / Info Screen (Exact Upstream info.ts 3-Page Assets/Property/Stocks)
// ---------------------------------------------------------------------------
const INFO_PAGES = ['資產', '地產', '股票'] as const;
const INFO_FILTERS = ['全部', '住宅區', '商業區', '房屋', '連鎖店'] as const;
const INFO_LAND_STAGES = ['空地', '平房', '店舖', '商場', '商業大樓', '摩天大樓'];
const INFO_FAC_TYPES = [
  '公園', '旅館', '購物中心', '加油站', '研究所',
  '牛牛館', '二十一點館', '百家樂館', '德州撲克館', '炸金花館',
  '居酒屋', '陪酒店', '泡泡浴', '情人酒店',
];

export function createLedgerModal(game: Game, world: World | null, onClose: () => void): ModalView {
  let who = Math.max(0, game.current < game.players.length ? game.current : 0);
  let page = 0; // 0 = 資產, 1 = 地產, 2 = 股票
  let filter = 0; // 0..4 for 地產
  let scrollRow = 0;
  let tipKey = ''; // 't:<id>' or 'c:<id>'
  let tipLine = '';
  const openAt = performance.now();
  const isChipMap = game.settings.mapId === 105 && !world;
  const fmtInfoMoney = (n: number) => (isChipMap ? `${fmtInt(Math.trunc(n / 100))}${T('籌碼')}` : money(n));
  const toolRects: { id: number; name: string; x: number; y: number; w: number; h: number }[] = [];
  const cardRects: { id: number; name: string; x: number; y: number; w: number; h: number }[] = [];

  const cities = world ? world.cities : [game];
  const x = 28;
  const y = 26;
  const w = SCREEN_W - 56;
  const h = SCREEN_H - 46;
  const sideX = x + 20;
  const sideW = 148;
  const bodyX = x + 180;
  const bodyY = y + 94;
  const bodyW = w - 200;
  const bodyH = h - 134;

  function totalStockVal(pid: number): number {
    let sum = 0;
    for (const cg of cities) {
      cg.stocks.stocks.forEach((s, slot) => {
        const sh = cg.stocks.holdings[pid]?.[slot]?.shares ?? 0;
        if (sh > 0) sum += sh * s.price;
      });
      for (const pos of cg.stocks.positions) {
        if (pos.p === pid) sum += cg.stocks.positionValue(pos);
      }
    }
    return Math.round(sum);
  }

  function buildPropRows(pid: number) {
    const me = pid + 1;
    const F = game.priceIndex;
    const lease = (d: number) => (d ? `${String(year(d) % 100).padStart(2, '0')}/${month(d)}/${day(d)}` : '無限期');
    const rows: { name: string; stage: string; price: number; fee: number; lease: string; fac: boolean }[] = [];
    for (const cg of cities) {
      if (filter !== 2) {
        for (const l of cg.board.lands) {
          if (l.owner !== me) continue;
          if (filter === 3 && (!l.level || l.chain)) continue;
          if (filter === 4 && !l.chain) continue;
          rows.push({
            name: l.name,
            stage: l.chain ? '連鎖店' : (INFO_LAND_STAGES[l.level] ?? '空地'),
            price: (l.price + l.level * l.perLevel) * F,
            fee: (l.chain ? 2000 : (l.tolls[l.level] ?? 0)) * F,
            lease: lease(l.expire),
            fac: false,
          });
        }
      }
      if (filter === 0 || filter === 2) {
        for (const f of cg.board.facilities) {
          if ((f.heldBy || f.owner) !== me) continue;
          const fn = (f.type < 5 ? cg.rules?.facilityNames?.[f.type] : undefined) ?? INFO_FAC_TYPES[f.type] ?? '設施';
          rows.push({
            name: f.name,
            stage: f.level ? `${fn}${f.level > 1 ? ` ${f.level}級` : ''}` : '空地',
            price: f.price * F,
            fee: (f.fees[f.level] ?? 0) * F,
            lease: lease(f.expire),
            fac: true,
          });
        }
      }
    }
    return rows;
  }

  function buildStockRows(pid: number) {
    const rows: { name: string; shares: number; value: number; active: boolean }[] = [];
    let total = 0;
    for (const cg of cities) {
      const prefix = world ? `[${CITY_NAMES[cg.settings.mapId] ?? mapNameOf(cg.settings.mapId)}] ` : '';
      cg.stocks.stocks.forEach((s, i) => {
        const sh = cg.stocks.holdings[pid]?.[i]?.shares ?? 0;
        if (world && sh <= 0) return;
        const val = Math.trunc(sh * s.price);
        total += val;
        rows.push({ name: `${prefix}${s.name}`, shares: sh, value: val, active: sh > 0 });
      });
      for (const pos of cg.stocks.positions) {
        if (pos.p !== pid) continue;
        const s = cg.stocks.stocks[pos.slot];
        const val = Math.trunc(cg.stocks.positionValue(pos));
        total += val;
        rows.push({
          name: `${prefix}${s?.name ?? ''} · ${pos.long ? '做多' : '做空'}${pos.lev}x`,
          shares: pos.shares,
          value: val,
          active: true,
        });
      }
    }
    return { rows, total };
  }

  // Warm god icon sprite if active on initial player
  const warmGod = () => {
    const p = game.players[who];
    if (p?.god) {
      const gs = game.objects.slots[p.god - 1];
      if (gs) bank.warmSprite('Data', 395 + gs.type, false);
    }
  };
  warmGod();

  return {
    blocksBoard: true,
    update() {
      const n = game.players.length;
      if (input.btnPressed(BTN.L)) {
        who = (who - 1 + n) % n;
        scrollRow = 0;
        warmGod();
        audio.ui('hover');
      } else if (input.btnPressed(BTN.R)) {
        who = (who + 1) % n;
        scrollRow = 0;
        warmGod();
        audio.ui('hover');
      }
      if (input.btnPressed(BTN.TRIANGLE)) {
        page = (page + 1) % 3;
        scrollRow = 0;
        audio.ui('click');
      }
      if (input.btnPressed(BTN.SQUARE) && page === 1) {
        filter = (filter + 1) % INFO_FILTERS.length;
        scrollRow = 0;
        audio.ui('click');
      }

      if (page === 0) {
        if (input.up) {
          page = (page + 2) % 3;
          scrollRow = 0;
          audio.ui('hover');
        } else if (input.down) {
          page = (page + 1) % 3;
          scrollRow = 0;
          audio.ui('hover');
        } else if (input.left) {
          who = (who - 1 + n) % n;
          warmGod();
          audio.ui('hover');
        } else if (input.right) {
          who = (who + 1) % n;
          warmGod();
          audio.ui('hover');
        }
      } else if (page === 1) {
        const rows = buildPropRows(who);
        const maxScroll = Math.max(0, rows.length - 8);
        if (input.left) {
          filter = (filter - 1 + INFO_FILTERS.length) % INFO_FILTERS.length;
          scrollRow = 0;
          audio.ui('hover');
        } else if (input.right) {
          filter = (filter + 1) % INFO_FILTERS.length;
          scrollRow = 0;
          audio.ui('hover');
        } else if (input.up) {
          if (scrollRow > 0) scrollRow--;
          else {
            page = 0;
            scrollRow = 0;
          }
          audio.ui('hover');
        } else if (input.down) {
          if (scrollRow < maxScroll) scrollRow++;
          else {
            page = 2;
            scrollRow = 0;
          }
          audio.ui('hover');
        }
      } else {
        const { rows } = buildStockRows(who);
        const maxScroll = Math.max(0, rows.length - 9);
        if (input.up) {
          if (scrollRow > 0) scrollRow--;
          else {
            page = 1;
            scrollRow = 0;
          }
          audio.ui('hover');
        } else if (input.down) {
          if (scrollRow < maxScroll) scrollRow++;
          else {
            page = 0;
            scrollRow = 0;
          }
          audio.ui('hover');
        } else if (input.left) {
          who = (who - 1 + n) % n;
          scrollRow = 0;
          warmGod();
          audio.ui('hover');
        } else if (input.right) {
          who = (who + 1) % n;
          scrollRow = 0;
          warmGod();
          audio.ui('hover');
        }
      }

      if (input.cancel || input.btnPressed(BTN.START)) {
        audio.ui('no');
        onClose();
        return;
      }

      // Touch hits
      if (input.hitTap(x + w - 122, y + 10, 100, 32)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
        return;
      }
      // Top player tabs
      const showN = Math.min(n, 8);
      const tabGap = 6;
      const tabW = Math.floor((w - 40 - tabGap * (showN - 1)) / showN);
      for (let i = 0; i < showN; i++) {
        if (input.hitTap(x + 20 + i * (tabW + tabGap), y + 50, tabW, 34)) {
          input.consumeTap();
          who = i;
          scrollRow = 0;
          warmGod();
          audio.ui('click');
          return;
        }
      }
      // Left 3 vertical page tabs
      for (let i = 0; i < 3; i++) {
        if (input.hitTap(sideX + 10, bodyY + 222 + i * 42, sideW - 20, 36)) {
          input.consumeTap();
          page = i;
          scrollRow = 0;
          audio.ui('click');
          return;
        }
      }
      // Property filter chips
      if (page === 1) {
        const fw = Math.floor((bodyW - 44) / INFO_FILTERS.length);
        for (let i = 0; i < INFO_FILTERS.length; i++) {
          if (input.hitTap(bodyX + 12 + i * (fw + 5), bodyY + 12, fw, 30)) {
            input.consumeTap();
            filter = i;
            scrollRow = 0;
            audio.ui('click');
            return;
          }
        }
      }
      // Page 0: Tap any tool or card to inspect its effect in the tip strip (upstream info.ts:39-44!)
      if (page === 0) {
        for (const r of toolRects) {
          if (input.hitTap(r.x, r.y, r.w, r.h)) {
            input.consumeTap();
            tipKey = `t:${r.id}`;
            const extra = (game.rules?.extraTools as { id: number; name: string; text?: string }[] | undefined)?.find(t => t.id === r.id);
            const desc = extra?.text || SHOP_TOOL_TEXT[r.id] || toolDef(r.id)?.name || '';
            tipLine = `${T(r.name)}：${T(desc)}`;
            audio.ui('click');
            return;
          }
        }
        for (const r of cardRects) {
          if (input.hitTap(r.x, r.y, r.w, r.h)) {
            input.consumeTap();
            tipKey = `c:${r.id}`;
            const desc = cardDef(r.id)?.text || '';
            tipLine = `${T(r.name)}：${T(desc)}`;
            audio.ui('click');
            return;
          }
        }
      }
    },
    render(nowMs) {
      const pop = popEase(nowMs - openAt, 180);
      drawBackdrop(Math.round(145 * Math.min(1, pop)));
      const ry = y + Math.round((1 - pop) * 14);
      const rBodyY = bodyY + Math.round((1 - pop) * 14);
      draw.msgBox(x, ry, w, h, { ribbon: world ? '全國資產查詢' : '角色資料查詢', sheet: true });
      draw.candyButton(x + w - 120, ry + 14, 98, 28, '關閉', 'ghost', { px: 15 });

      // Exact Android 1.4.2 .info-tab strip: glossy gold/ice-white tabs with 5px signature character-color bottom bar!
      const n = game.players.length;
      const showN = Math.min(n, 8);
      const tabGap = 6;
      const tabW = Math.floor((w - 40 - tabGap * (showN - 1)) / showN);
      const tabTextH = texts.get('孫小美', 15, 0)?.h ?? 18;
      for (let i = 0; i < showN; i++) {
        const q = game.players[i];
        const ch = CHARACTERS[q.character];
        const on = i === who;
        const tx = x + 20 + i * (tabW + tabGap);
        const ty = ry + (on ? 47 : 50);
        const charHex = ch?.color ?? 0x4a78b8;
        const charCol = rgb(charHex, 255);
        // Subtle 3D tab drop shadow
        draw.roundRect(tx, ty + 3, tabW, 35, 10, argb(76, 0, 0, 0));
        // Outer white/frosted frame
        draw.roundRect(tx, ty, tabW, 35, 10, on ? 0xffffffff : argb(215, 210, 228, 255));
        // Signature Android 5px character-color bottom accent bar cleanly embedded inside exact r=8.5 inner rounded corners!
        // Draw full inner rounded silhouette in charCol, then clip upper 27.5px for the glossy vertical gradient -> ZERO overhang!
        draw.roundRect(tx + 1.5, ty + 1.5, tabW - 3, 32, 8.5, charCol);
        draw.pushClip(tx, ty, tabW, 29);
        draw.roundRectGradV(
          tx + 1.5,
          ty + 1.5,
          tabW - 3,
          32,
          8.5,
          on ? 0xfffff07a : 0xffffffff,
          on ? 0xffffbf2e : 0xffdfe8ff,
        );
        draw.popClip();
        draw.circlePortrait(q.character, tx + 19, ty + 15.5, 11, on ? 0xffb87608 : charCol, 0xffffffff);
        const tabLabel = `${game.name(q.id)}${q.bankrupt ? '(破)' : ''}`;
        const textY = Math.round(ty + 15.5 - texts.inkMid(15, 0));
        draw.textFit(
          tabLabel,
          tx + 36,
          textY,
          Math.max(24, tabW - 44),
          15,
          on ? 0xff5a2d00 : 0xff24408a,
          0,
        );
      }

      const pl = game.players[who];
      if (!pl) return;
      const ch = CHARACTERS[pl.character];
      const pCol = rgb(ch?.color ?? 0x4a78b8, 255);

      // Left Sidebar (.info-side): Portrait + God / Status + 3 Vertical Page Pills
      draw.innerBox(sideX, rBodyY, sideW, bodyH, { r: 14, bg: argb(86, 6, 18, 56), border: argb(95, 255, 255, 255) });
      draw.roundRect(sideX + 18, rBodyY + 14, 112, 112, 16, pCol);
      drawPortrait(pl.character, sideX + 22, rBodyY + 18, 104, 104);
      draw.textCenter(game.name(pl.id), sideX + sideW * 0.5, rBodyY + 132, 15, 0xfffff088, 1);

      // God or status badge
      const godSlot = pl.god ? game.objects.slots[pl.god - 1] : undefined;
      const godName = game.objects.godName(pl);
      if (godName && godSlot) {
        draw.roundRect(sideX + 12, rBodyY + 158, sideW - 24, 68, 12, argb(130, 20, 48, 102));
        bank.drawSpriteInBox('Data', 395 + godSlot.type, 0, sideX + 18, rBodyY + 166, 44, 50);
        draw.text(godName, sideX + 66, rBodyY + 172, 15, 0xffffe680, 1);
        draw.text(`${godSlot.life} 天`, sideX + 66, rBodyY + 196, 12, 0xffb8f5d0, 0, false);
      } else {
        const statusParts: string[] = [];
        if (pl.bankrupt) statusParts.push('已破產');
        if (pl.prison > 0) statusParts.push(`坐牢 ${pl.prison & 0x3f}天`);
        if (pl.hospital > 0) statusParts.push(`住院 ${pl.hospital & 0x3f}天`);
        if (pl.sleep > 0) statusParts.push(`冬眠 ${pl.sleep & 0x3f}天`);
        draw.roundRect(sideX + 12, rBodyY + 166, sideW - 24, 42, 12, argb(115, 16, 42, 92));
        draw.textCenter(statusParts.join('·') || '狀態正常', sideX + sideW * 0.5, rBodyY + 178, 12, 0xffa8f5c8, 0);
      }

      // 3 Vertical Page Pills (exact upstream .info-page.on: sky-blue glossy #5fb7ff -> #2a6fe0, white rim, 3D shadow!)
      for (let i = 0; i < 3; i++) {
        const px = sideX + 10;
        const py = rBodyY + 222 + i * 42;
        const pw = sideW - 20;
        const ph = 36;
        const on = page === i;
        const pageTxtY = Math.round(py + (ph - 1) * 0.5 - texts.inkMid(15, on ? 1 : 0));
        if (on) {
          draw.roundRect(px, py + 3, pw, ph, 14, 0xff1a4aa0);
          draw.roundRect(px, py, pw, ph, 14, 0xffffffff);
          draw.roundRectGradV(px + 2, py + 2, pw - 4, ph - 4, 12, 0xff5fb7ff, 0xff2a6fe0);
          draw.textCenter(INFO_PAGES[i], px + pw * 0.5, pageTxtY, 15, 0xffffffff, 1);
        } else {
          draw.roundRect(px, py, pw, ph, 14, argb(92, 255, 255, 255));
          draw.roundRect(px + 1.5, py + 1.5, pw - 3, ph - 3, 12.5, argb(128, 14, 38, 96));
          draw.textCenter(INFO_PAGES[i], px + pw * 0.5, pageTxtY, 15, 0xffd2e2ff, 0);
        }
      }

      // Right Content Body (.info-body)
      draw.innerBox(bodyX, rBodyY, bodyW, bodyH, { r: 14, bg: argb(88, 6, 18, 56), border: argb(95, 255, 255, 255) });

      if (page === 0) {
        // Page 0: 資產 (2x4 metric cells + 4x1 property count cells + visual tool shelf + golden card chips)
        const me = who + 1;
        let landCnt = 0;
        let chainCnt = 0;
        let houseCnt = 0;
        let facCnt = 0;
        let facBuilt = 0;
        let companies = 0;
        for (const cg of cities) {
          for (const l of cg.board.lands) {
            if (l.owner !== me) continue;
            landCnt++;
            if (l.chain) chainCnt++;
            else if (l.level > 0) houseCnt++;
          }
          for (const f of cg.board.facilities) {
            if ((f.heldBy || f.owner) !== me) continue;
            facCnt++;
            if (f.level > 0) facBuilt++;
          }
          for (const co of cg.board.companies) {
            if (co.controller === me) companies++;
          }
        }
        const stVal = totalStockVal(pl.id);
        const wealth = Math.round(game.wealth(pl));

        const cells: [string, string, number][] = isChipMap
          ? [
              ['籌碼', fmtInfoMoney(pl.cash), 0xffffffff],
              ['點券', `${fmtInt(pl.points)} ${T('點')}`, 0xfff0c8ff],
              ['總資產', fmtInfoMoney(wealth), 0xfffff07a],
              ['保險', `${pl.insurance & 0x7f} ${T('天')}`, 0xffa8f5c8],
              ['現金', money(pl.cash), 0xffb8e4ff],
              ['貸款', money(pl.loan), pl.loan > 0 ? 0xffff8484 : 0xffb8cbe6],
              ['股票', money(stVal), 0xffffd494],
              ['企業', `×${companies}`, 0xff7df0f0],
            ]
          : [
              ['現金', money(pl.cash), 0xffffffff],
              ['股票', money(stVal), 0xffffd494],
              ['存款', money(pl.bank), 0xffb8e4ff],
              ['點券', `${fmtInt(pl.points)} ${T('點')}`, 0xfff0c8ff],
              ['貸款', money(pl.loan), pl.loan > 0 ? 0xffff8484 : 0xffb8cbe6],
              ['保險', `${pl.insurance & 0x7f} ${T('天')}`, 0xffa8f5c8],
              ['總資產', money(wealth), 0xfffff07a],
              ['企業', `×${companies}`, 0xff7df0f0],
            ];
        const cellGap = 8;
        const cW = Math.floor((bodyW - 28 - cellGap) / 2);
        const cH = 28;
        const cTxtOff = Math.round(cH * 0.5 - texts.inkMid(15, 0));
        for (let i = 0; i < 8; i++) {
          const r = Math.floor(i / 2);
          const c = i % 2;
          const cx = bodyX + 14 + c * (cW + cellGap);
          const cy = rBodyY + 8 + r * (cH + 4);
          draw.roundRect(cx, cy, cW, cH, 8, argb(105, 18, 48, 108));
          draw.text(cells[i][0], cx + 14, cy + cTxtOff, 15, 0xffc8e0ff, 0);
          draw.textRight(cells[i][1], cx + cW - 14, cy + cTxtOff, 15, cells[i][2], 1, false);
        }

        // 4x1 Property counts strip (.info-grid.four)
        const four: [string, string][] = [
          ['土地', `×${landCnt + facCnt}`],
          ['連鎖店', `×${chainCnt}`],
          ['房屋', `×${houseCnt}`],
          ['設施', `×${facBuilt}`],
        ];
        const fW = Math.floor((bodyW - 28 - 3 * 8) / 4);
        const fY = rBodyY + 139;
        for (let i = 0; i < 4; i++) {
          const fx = bodyX + 14 + i * (fW + 8);
          draw.roundRect(fx, fY, fW, 28, 8, argb(120, 26, 62, 128));
          draw.text(four[i][0], fx + 12, fY + cTxtOff, 15, 0xffd2e8ff, 0);
          draw.textRight(four[i][1], fx + fW - 12, fY + cTxtOff, 15, 0xfffff088, 1, false);
        }

        // Visual Tool Icon Shelf (frosted translucent dark-glass pills + raw transparent drawToolArt + golden count!)
        toolRects.length = 0;
        cardRects.length = 0;
        draw.text('持有道具', bodyX + 16, rBodyY + 173, 12, 0xffffe27a, 1);
        const allTools = [
          ...TOOLS,
          ...(world ? TYCOON_TOOLS : []),
          ...((game.rules?.extraTools as { id: number; name: string }[] | undefined) ?? []),
        ].filter(t => (pl.tools[t.id - 1] ?? 0) > 0);
        if (!allTools.length) {
          draw.roundRect(bodyX + 14, rBodyY + 190, bodyW - 28, 42, 10, argb(70, 0, 0, 0));
          draw.textCenter('沒有道具', bodyX + bodyW * 0.5, rBodyY + 202, 15, 0xff9cb4dc, 0);
        } else {
          const maxShow = Math.min(allTools.length, 10);
          for (let i = 0; i < maxShow; i++) {
            const t = allTools[i];
            const tx = bodyX + 14 + i * 68;
            const ty = rBodyY + 190;
            const active = tipKey === `t:${t.id}`;
            draw.roundRect(tx, ty + 1.5, 62, 44, 10, argb(72, 0, 0, 0));
            draw.roundRect(tx, ty, 62, 44, 10, active ? 0xffffe268 : argb(115, 180, 215, 255));
            draw.roundRectGradV(
              tx + 1.5,
              ty + 1.5,
              59,
              41,
              8.5,
              active ? argb(190, 62, 118, 212) : argb(145, 22, 58, 126),
              active ? argb(205, 36, 78, 168) : argb(165, 12, 34, 84),
            );
            drawToolArt(t.id, tx + 6, ty + 3, 37, 37);
            draw.textRight(`×${pl.tools[t.id - 1]}`, tx + 58, ty + 26, 12, 0xffffef88, 1, false);
            toolRects.push({ id: t.id, name: t.name, x: tx, y: ty, w: 62, h: 44 });
          }
        }

        // Golden Card Chips (2-3 rows unclipped so all 15 cards display cleanly!)
        draw.text(`持有卡片 (${pl.cards.length}/15)`, bodyX + 16, rBodyY + 240, 12, 0xffffe27a, 1);
        const stacks = handStacks(pl.cards, stackOf(game));
        if (!stacks.length) {
          draw.roundRect(bodyX + 14, rBodyY + 258, bodyW - 28, 42, 10, argb(70, 0, 0, 0));
          draw.textCenter('沒有卡片', bodyX + bodyW * 0.5, rBodyY + 270, 15, 0xff9cb4dc, 0);
        } else {
          let cx = bodyX + 14;
          let cy = rBodyY + 258;
          for (const st of stacks) {
            const cname = cardName(st.id);
            const label = `${T(cname)}${st.n > 1 ? `×${st.n}` : ''}`;
            const pw = Math.max(64, texts.measure(label, 12, 0, false) + 16);
            if (cx + pw > bodyX + bodyW - 14) {
              cx = bodyX + 14;
              cy += 25;
              if (cy > rBodyY + bodyH - 58) break;
            }
            const active = tipKey === `c:${st.id}`;
            draw.roundRect(cx, cy, pw, 22, 11, active ? 0xffffffff : 0xfff6c445);
            draw.roundRect(cx + 1.5, cy + 1.5, pw - 3, 19, 9.5, active ? 0xfffff07a : 0xfffff4cc);
            draw.textCenter(label, cx + pw * 0.5, cy + 3, 12, 0xff5a2d00, 0, false);
            cardRects.push({ id: st.id, name: cname, x: cx, y: cy, w: pw, h: 22 });
            cx += pw + 6;
          }
        }

        // Interactive Tooltip Bar (upstream .info-tip: 「點一下道具或卡片看用途」!)
        const tipY = rBodyY + bodyH - 32;
        draw.roundRect(bodyX + 14, tipY, bodyW - 28, 24, 8, argb(128, 8, 22, 58));
        draw.textFit(
          tipLine || T('點一下道具或卡片看用途'),
          bodyX + 24,
          tipY + 5,
          bodyW - 48,
          12,
          tipLine ? 0xfffff29a : 0xffa8c4ea,
          0,
          'left',
          false,
        );
      } else if (page === 1) {
        // Page 1: 地產 (5 filter chips + 5-column table)
        const fw = Math.floor((bodyW - 44) / INFO_FILTERS.length);
        for (let i = 0; i < INFO_FILTERS.length; i++) {
          draw.chipButton(bodyX + 12 + i * (fw + 5), bodyY + 12, fw, 30, INFO_FILTERS[i], filter === i, false, 12);
        }
        const rows = buildPropRows(who);
        const hy = bodyY + 52;
        draw.text('地名', bodyX + 18, hy, 12, 0xffffe27a, 1);
        draw.text('開發狀況', bodyX + 206, hy, 12, 0xffffe27a, 1);
        draw.textRight('價格', bodyX + 436, hy, 12, 0xffffe27a, 1);
        draw.textRight('收費', bodyX + 558, hy, 12, 0xffffe27a, 1);
        draw.textRight('租期', bodyX + bodyW - 16, hy, 12, 0xffffe27a, 1);
        draw.rect(bodyX + 14, hy + 18, bodyW - 28, 1, argb(80, 255, 255, 255));

        if (!rows.length) {
          draw.textCenter('此分類下沒有地產', bodyX + bodyW * 0.5, bodyY + 180, 20, 0xffa8c0e4, 0);
        } else {
          const perPage = 8;
          const clamped = Math.min(scrollRow, Math.max(0, rows.length - perPage));
          for (let i = 0; i < perPage; i++) {
            const r = rows[clamped + i];
            if (!r) break;
            const ry = bodyY + 76 + i * 34;
            if (i % 2 === 1) draw.rect(bodyX + 14, ry, bodyW - 28, 32, argb(32, 0, 0, 0));
            draw.textFit(r.name, bodyX + 18, ry + 7, 180, 15, r.fac ? 0xff7df0f0 : 0xffffffff, 0);
            draw.textFit(r.stage, bodyX + 206, ry + 7, 120, 15, 0xffffe8a4, 0);
            draw.textRight(money(r.price), bodyX + 436, ry + 7, 15, 0xffd8ecff, 0, false);
            draw.textRight(money(r.fee), bodyX + 558, ry + 7, 15, 0xff8ef4b6, 0, false);
            draw.textRight(r.lease, bodyX + bodyW - 16, ry + 7, 12, 0xffb8d4f4, 0, false);
          }
          if (rows.length > perPage) {
            draw.textRight(
              `${clamped + 1}～${Math.min(rows.length, clamped + perPage)} / ${rows.length}`,
              bodyX + bodyW - 16,
              bodyY + bodyH - 22,
              12,
              0xffd2e4ff,
              0,
              false,
            );
          }
        }
      } else {
        // Page 2: 股票 (holdings + leverage positions + total)
        const { rows, total } = buildStockRows(who);
        const hy = bodyY + 14;
        draw.text(world ? '股票（全國股市）' : '股票名稱', bodyX + 18, hy, 12, 0xffffe27a, 1);
        draw.textRight('持有張數', bodyX + 470, hy, 12, 0xffffe27a, 1);
        draw.textRight('目前市值', bodyX + bodyW - 18, hy, 12, 0xffffe27a, 1);
        draw.rect(bodyX + 14, hy + 18, bodyW - 28, 1, argb(80, 255, 255, 255));

        const perPage = 9;
        const clamped = Math.min(scrollRow, Math.max(0, rows.length - perPage));
        if (!rows.length) {
          draw.textCenter('目前沒有持股', bodyX + bodyW * 0.5, bodyY + 170, 20, 0xffa8c0e4, 0);
        } else {
          for (let i = 0; i < perPage; i++) {
            const r = rows[clamped + i];
            if (!r) break;
            const ry = bodyY + 38 + i * 32;
            if (i % 2 === 1) draw.rect(bodyX + 14, ry, bodyW - 28, 30, argb(32, 0, 0, 0));
            const col = r.active ? 0xffffffff : argb(120, 190, 210, 238);
            draw.textFit(r.name, bodyX + 18, ry + 6, 320, 15, col, 0);
            draw.textRight(r.shares > 0 ? fmtInt(r.shares) : '-', bodyX + 470, ry + 6, 15, r.active ? 0xfffff088 : col, 0, false);
            draw.textRight(r.shares > 0 ? money(r.value) : '-', bodyX + bodyW - 18, ry + 6, 15, r.active ? 0xff8ef4b6 : col, 0, false);
          }
        }
        draw.roundRect(bodyX + 14, bodyY + bodyH - 40, bodyW - 28, 30, 8, argb(135, 24, 58, 122));
        draw.text('股票總市值', bodyX + 26, bodyY + bodyH - 33, 15, 0xffffe27a, 1);
        draw.textRight(money(total), bodyX + bodyW - 24, bodyY + bodyH - 33, 15, 0xfffff07a, 1, false);
      }

      draw.text('點選上方分頁與角色切換檢視', x + 24, y + h - 30, 12, 0xffd2e4ff, 0);
    },
  };
}

// ---------------------------------------------------------------------------
// 15. Game Over Victory Rankings Modal
// ---------------------------------------------------------------------------
export function createGameOverModal(
  game: Game,
  world: World | null,
  winner: number,
  onReturnTitle: () => void,
): ModalView {
  audio.playTheme(Theme.ending);
  audio.sfx(Sfx.fireworks);

  const standings = game.players
    .map(p => {
      const cities = world ? world.cities : [game];
      let stocks = 0;
      let lands = 0;
      for (const cg of cities) {
        cg.stocks.stocks.forEach((s, slot) => {
          stocks += (cg.stocks.holdings[p.id]?.[slot]?.shares ?? 0) * s.price;
        });
        for (const l of cg.board.lands) if (l.owner === p.id + 1) lands += l.price * (l.level + 1);
      }
      return {
        p,
        total: Math.round(p.cash + p.bank - p.loan + stocks + lands),
        isWin: p.id === winner,
      };
    })
    .sort((a, b) => (a.isWin !== b.isWin ? (a.isWin ? -1 : 1) : b.total - a.total));

  return {
    blocksBoard: true,
    update() {
      if (input.confirm || input.btnPressed(BTN.START) || input.hitTap(SCREEN_W * 0.5 - 120, SCREEN_H - 78, 240, 44)) {
        if (input.tapped) input.consumeTap();
        audio.ui('yes');
        onReturnTitle();
      }
    },
    render() {
      drawBackdrop(165);
      const w = 720;
      const h = 468;
      const x = (SCREEN_W - w) * 0.5;
      const y = (SCREEN_H - h) * 0.5 + 8;
      draw.msgBox(x, y, w, h, { ribbon: '對局結算' });

      const winPlayer = game.players[winner];
      const title = winPlayer ? `恭喜 ${game.name(winner)} 榮登大富翁寶座！` : '本局遊戲結束！';
      draw.textCenter(title, x + w * 0.5, y + 32, 26, 0xfffff07a, 1);
      draw.textCenter(
        `${T('結算日期')}：${format(game.date)} · ${T('歷時')} ${game.daysElapsed} ${T('天')}`,
        x + w * 0.5,
        y + 68,
        15,
        0xffd8eaff,
        1,
        false,
      );

      for (let i = 0; i < Math.min(standings.length, 8); i++) {
        const s = standings[i];
        const ry = y + 102 + i * 38;
        if (s.isWin) {
          draw.cardTile(x + 36, ry, w - 72, 34, { focused: false, selected: true, r: 10 });
          draw.text(`#${i + 1}`, x + 52, ry + 7, 15, 0xffa85200, 0, false);
          draw.text(`${game.name(s.p.id)}`, x + 104, ry + 7, 15, 0xff4a2a00, 0, false);
          draw.textRight(money(s.total), x + w - 54, ry + 7, 15, 0xff8a3c00, 0, false);
        } else {
          draw.innerBox(x + 36, ry, w - 72, 34, { r: 10, bg: argb(82, 6, 18, 56) });
          draw.text(`#${i + 1}`, x + 52, ry + 7, 15, 0xffc8dcff, 1, false);
          draw.text(
            `${game.name(s.p.id)}${s.p.bankrupt ? ` (${T('破產')})` : ''}`,
            x + 104,
            ry + 7,
            15,
            s.p.bankrupt ? argb(165, 200, 214, 238) : 0xffffffff,
            1,
            false,
          );
          draw.textRight(money(s.total), x + w - 54, ry + 7, 15, 0xfffff088, 1, false);
        }
      }

      draw.candyButton(SCREEN_W * 0.5 - 120, SCREEN_H - 74, 240, 44, '返回標題畫面', 'yes', {
        focused: true,
        px: 20,
      });
    },
  };
}
