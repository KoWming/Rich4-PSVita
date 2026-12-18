/**
 * 1:1 Android 1.4.2 Shengshi (盛世起航) Red-and-Gold Illustrated UI Screens:
 *  - createSsDockModal : 南京龍江寶船廠 (ss-dock) with full-bleed harbour painting, hostess, deposit progress, & liquidation sheet
 *  - createSsDeskModal : All Sea Counters (port 2-level menu, sell/buy steppers, supply 10-col hold grid, prices/塘報,
 *                        gate checks, shipyard upgrades, guild 3-card quests + pickers, academy/village finds,
 *                        sea bank cash/deposit/loan sliders, sea card/tool shop, and done popup)
 *  - createSsSailModal : Red-sails departure painting cutscene (sea-intro/2.jpg) + 揚帆出海 summary card
 */
import { argb, bank, BTN, draw, input, rgb, SCREEN_H, SCREEN_W, T, texts } from './bridge';
import { audio } from './audio';
import type { ModalView } from './modals';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { worldSize } from '../../upstream/game/src/core/board';
import type { Game } from '../../upstream/game/src/core/game';
import { cardName, handStacks, stackOf } from '../../upstream/game/src/core/modules/cards';
import { TOOLS } from '../../upstream/game/src/core/modules/tools';
import type { ShengshiSeaRules, SsDeskAnswer, SsDeskAsk, SsQuest, SsRow } from '../../upstream/game/src/core/shengshi';
import {
  SS_FAR_PORT,
  SS_GOODS,
  SS_HOME_KINDS,
  SS_HOME_REP,
  SS_HOME_WEALTH,
  SS_PORTS,
  SS_QUESTS_MAX,
  SS_VILLAGE_KINDS,
  SS_YARD,
  type SsUpgrade,
  type SsVillageKind,
} from '../../upstream/game/src/core/shengshi-data';
import { SS_DISCOVERIES } from '../../upstream/game/src/core/shengshi-finds';
import { SS_LAST_FUNDS, type SsDockAsk } from '../../upstream/game/src/core/shengshi-voyage';
import type { Player } from '../../upstream/game/src/core/types';

const BG_DIR = 'maps/remake/maker/sea-bg';
const HOST_DIR = 'maps/remake/maker/sea-hosts';
const UI_DIR = 'maps/remake/maker/sea-ui';
const GOODS_DIR = 'maps/remake/maker/goods';
const FIND_DIR = 'maps/remake/maker/discoveries';
const INTRO_PIC = 'maps/remake/maker/sea-intro/2.jpg';

const C_CREAM = 0xfffff8ea;
const C_CREAM_HI = 0xffffe9b8;
const C_LINE = 0xfff1d9a6;
const C_GOLD = 0xfff6c453;
const C_GOLD_DK = 0xffcaa04a;
const C_INK = 0xff4a2c12;
const C_SOFT = 0xff8a6a45;
const C_RED = 0xffd8322d;
const C_RED_HI = 0xfff2503f;
const C_RED_DK = 0xffb01d22;
const C_RED_SH = 0xff8f1418;
const C_GREEN = 0xff1f8a46;

const numFmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** Exact upstream gainTone (ss-desk.ts:626): green deepens with profit, red deepens with loss. */
function gainToneArgb(price: number, cost?: number): number {
  const g = cost ? (price - cost) / cost : 1;
  if (!g) return 0xff6b5a48;
  const t = Math.min(1, g > 0 ? g : -g * 2);
  const r = g > 0 ? Math.round(104 + (8 - 104) * t) : Math.round(236 + (150 - 236) * t);
  const gr = g > 0 ? Math.round(190 + (92 - 190) * t) : Math.round(138 + (14 - 138) * t);
  const b = g > 0 ? Math.round(112 + (38 - 112) * t) : Math.round(126 + (10 - 126) * t);
  return argb(255, r, gr, b);
}

/** Draws a cover-fit background image inside a rounded card (with sea-sky gradient fallback). */
function drawSeaSceneBase(
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  bgKey: string,
  hostKey: string,
  title: string,
  say: string,
  pills: { label: string; value: string; accent?: number }[],
) {
  draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(168, 6, 18, 34));
  // Rounded scene backdrop + ocean-sky gradient fallback
  draw.gradRectV(sx, sy, sw, sh * 0.48, 0xff9bd6f2, 0xff6ab8e2);
  draw.gradRectV(sx, sy + sh * 0.48, sw, sh * 0.52, 0xff2a7bb4, 0xff17558c);

  const bgPic = bgKey ? bank.pic(`${BG_DIR}/${bgKey}.jpg`, true) : null;
  if (bgPic && bgPic.w > 0 && bgPic.h > 0) {
    const scale = Math.max(sw / bgPic.w, sh / bgPic.h);
    const dw = bgPic.w * scale;
    const dh = bgPic.h * scale;
    draw.pushClip(sx, sy, sw, sh);
    draw.quad(bgPic.id, sx + (sw - dw) * 0.5, sy + (sh - dh) * 0.5, dw, dh);
    draw.popClip();
  }

  // Soft cream right-side panel wash matching ss-desk.css .ssd-panel::before
  const washX = sx + 380;
  const washW = sx + sw - washX;
  draw.rect(washX, sy, 44, sh, argb(92, 255, 246, 228));
  draw.rect(washX + 44, sy, washW - 44, sh, argb(226, 255, 246, 228));

  // Large hostess standing at bottom-left
  const hostPic = hostKey ? bank.pic(`${HOST_DIR}/${hostKey}.png`, true) : null;
  if (hostPic && hostPic.w > 0 && hostPic.h > 0) {
    const maxH = sh - 54;
    const maxW = 376;
    const sc = Math.min(maxW / hostPic.w, maxH / hostPic.h);
    const hw = hostPic.w * sc;
    const hh = hostPic.h * sc;
    const hx = sx + Math.max(2, (360 - hw) * 0.38);
    const hy = sy + sh - hh;
    draw.quad(hostPic.id, hx, hy, hw, hh);
  }

  // Outer scene frame border
  draw.strokeRoundRect(sx, sy, sw, sh, 16, 2.5, 0xffeec97a);

  // Top bar: crimson-gold title pill on left, cream resource pills on right
  const titleText = T(title);
  const titleW = Math.min(280, Math.max(150, texts.measure(titleText, 18, 0, false) + 42));
  draw.roundRect(sx + 16, sy + 14, titleW, 34, 17, C_RED_SH);
  draw.roundRect(sx + 16, sy + 11, titleW, 34, 17, C_RED_DK);
  draw.roundRect(sx + 18, sy + 12, titleW - 4, 17, 15, C_RED_HI);
  draw.strokeRoundRect(sx + 16, sy + 11, titleW, 34, 17, 2.2, 0xffffd98a);
  draw.textFit(titleText, sx + 26, sy + 17, titleW - 20, 17, 0xfffff3cf, 1, 'center');

  let px = sx + sw - 16;
  for (let i = pills.length - 1; i >= 0; i--) {
    const p = pills[i];
    const lbl = T(p.label);
    const val = T(p.value);
    const pw = Math.max(76, texts.measure(lbl, 12, 0, false) + texts.measure(val, 14, 0, false) + 26);
    px -= pw;
    draw.roundRect(px, sy + 14, pw, 28, 14, argb(244, 255, 250, 238));
    draw.strokeRoundRect(px, sy + 14, pw, 28, 14, 1.5, C_LINE);
    draw.text(lbl, px + 10, sy + 21, 12, C_SOFT, 0);
    draw.text(val, px + 10 + texts.measure(lbl, 12, 0, false) + 5, sy + 19, 14, p.accent ?? C_INK, 0);
    px -= 7;
  }

  // Hostess white speech bubble with tail
  if (say) {
    const bx = sx + 220;
    const by = sy + 56;
    const bw = 200;
    const lines = draw.wrapLines(T(say), bw - 22, 13);
    const visLines = lines.slice(0, 4);
    const bh = Math.max(38, visLines.length * 18 + 14);
    draw.roundRect(bx + 2, by + 3, bw, bh, 14, argb(56, 80, 40, 0));
    draw.roundRect(bx, by, bw, bh, 14, 0xffffffff);
    draw.fillPoly4(bx + 18, by + bh - 2, bx + 34, by + bh - 2, bx + 20, by + bh + 11, bx + 10, by + bh + 8, 0xffffffff);
    draw.strokeRoundRect(bx, by, bw, bh, 14, 1.5, C_LINE);
    for (let i = 0; i < visLines.length; i++) {
      draw.text(visLines[i], bx + 11, by + 8 + i * 18, 13, 0xffb3262b, 0);
    }
  }
}

function drawRedCta(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  sub: string,
  opts?: { disabled?: boolean; focused?: boolean; goldStyle?: boolean },
) {
  const dis = !!opts?.disabled;
  const foc = !!opts?.focused;
  const gold = !!opts?.goldStyle;
  if (dis) {
    draw.roundRect(x, y, w, h, h * 0.5, 0xffb8afa2);
    draw.strokeRoundRect(x, y, w, h, h * 0.5, 2, 0xffd8d0c4);
    draw.textFit(T(label), x + 12, y + (h - 16) * 0.5, w - 24, 16, 0xffeeeae2, 0, 'center');
    return;
  }
  if (gold) {
    draw.roundRect(x, y + 3, w, h, h * 0.5, C_GOLD_DK);
    draw.roundRect(x, y, w, h, h * 0.5, C_CREAM);
    draw.strokeRoundRect(x, y, w, h, h * 0.5, foc ? 3 : 2.2, foc ? C_RED : C_GOLD);
    const text = sub ? `${T(label)} (${T(sub)})` : T(label);
    draw.textFit(text, x + 10, y + (h - 15) * 0.5, w - 20, 15, C_RED_DK, 0, 'center');
    return;
  }
  draw.roundRect(x, y + 4, w, h, h * 0.5, C_RED_SH);
  draw.roundRect(x, y, w, h, h * 0.5, C_RED_DK);
  draw.roundRect(x + 2, y + 2, w - 4, h * 0.48, h * 0.4, C_RED_HI);
  draw.strokeRoundRect(x, y, w, h, h * 0.5, foc ? 3 : 2.2, foc ? 0xffffffff : 0xffffd98a);
  if (sub) {
    const mainW = texts.measure(T(label), 17, 0, false);
    const subW = texts.measure(T(sub), 12, 0, false) + 14;
    const tot = mainW + subW + 8;
    const tx = x + Math.max(12, (w - tot) * 0.5);
    draw.text(T(label), tx, y + (h - 18) * 0.5, 17, 0xffffffff, 1);
    draw.roundRect(tx + mainW + 8, y + (h - 20) * 0.5, subW, 20, 10, argb(65, 0, 0, 0));
    draw.text(T(sub), tx + mainW + 15, y + (h - 13) * 0.5, 12, 0xfffff3cf, 0);
  } else {
    draw.textFit(T(label), x + 14, y + (h - 18) * 0.5, w - 28, 18, 0xffffffff, 1, 'center');
  }
}

function drawCreamCard(x: number, y: number, w: number, h: number, opts?: { highlight?: boolean; selected?: boolean; dim?: boolean; r?: number }) {
  const r = opts?.r ?? 12;
  draw.roundRect(x, y + 2, w, h, r, argb(36, 110, 60, 10));
  draw.roundRect(x, y, w, h, r, opts?.dim ? argb(185, 245, 238, 224) : opts?.highlight ? C_CREAM_HI : C_CREAM);
  draw.strokeRoundRect(
    x,
    y,
    w,
    h,
    r,
    opts?.selected ? 2.5 : 1.5,
    opts?.selected ? C_RED : opts?.highlight ? C_GOLD : C_LINE,
  );
}

// ===========================================================================
// 1. 南京龍江寶船廠 (ss-dock) — 1:1 Android 1.4.2
// ===========================================================================
export function createSsDockModal(
  _game: Game,
  ask: SsDockAsk,
  resolve: (v: number) => void,
): ModalView {
  const s0 = ask.sheet;
  const short = Math.max(0, s0.price - s0.bank);
  const refund = (ask.lines ?? []).filter(l => l.unit === '點券').reduce((n, l) => n + l.amount, 0);
  const gift = ask.forced ? Math.max(0, SS_LAST_FUNDS - s0.cashAfter - s0.bankAfter) : 0;
  const sold = s0.lotsCash + s0.stocks;
  const canBuy = !ask.opens && (ask.can || !!ask.forced);
  const waitDays = Math.max(0, (ask.opens ?? 0) - ask.day);

  let showDetail = false;
  let detailScroll = 0;
  let focusPrimary = canBuy;

  const SX = 14, SY = 10, SW = 932, SH = 524;
  const PX = 440, PW = 490;

  return {
    blocksBoard: true,
    update() {
      if (showDetail) {
        const maxScr = Math.max(0, s0.detail.length - 6);
        if (input.dirY !== 0 && maxScr > 0) {
          detailScroll = Math.max(0, Math.min(maxScr, detailScroll + input.dirY));
          audio.ui('hover');
        }
        if (input.cancel || input.confirm || input.hitTap(PX + PW - 92, SY + 132, 84, 28)) {
          input.consumeTap();
          audio.ui('click');
          showDetail = false;
        }
        return;
      }

      if (input.dirX !== 0 && canBuy && !ask.forced) {
        focusPrimary = !focusPrimary;
        audio.ui('hover');
      }
      if ((input.pressed & BTN.TRIANGLE) && s0.detail.length > 0) {
        audio.ui('yes');
        showDetail = true;
        detailScroll = 0;
        return;
      }

      // Tap 變賣明細 row
      const detailRowY = ask.opens ? -1 : SY + 284;
      if (s0.detail.length > 0 && detailRowY > 0 && input.hitTap(PX, detailRowY, PW, 36)) {
        input.consumeTap();
        audio.ui('yes');
        showDetail = true;
        detailScroll = 0;
        return;
      }

      // Bottom buttons
      const btnY = SY + SH - 54;
      if (ask.forced) {
        if (input.confirm || input.hitTap(PX + 115, btnY, 260, 42)) {
          input.consumeTap();
          audio.ui('yes');
          resolve(1);
        }
      } else if (canBuy) {
        if (input.hitTap(PX + 28, btnY, 252, 42)) {
          input.consumeTap();
          audio.ui('yes');
          resolve(1);
          return;
        }
        if (input.hitTap(PX + 296, btnY, 166, 42)) {
          input.consumeTap();
          audio.ui('no');
          resolve(0);
          return;
        }
        if (input.confirm) {
          audio.ui(focusPrimary ? 'yes' : 'no');
          resolve(focusPrimary ? 1 : 0);
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve(0);
          return;
        }
      } else {
        if (input.confirm || input.cancel || input.hitTap(PX + 145, btnY, 200, 40)) {
          input.consumeTap();
          audio.ui('no');
          resolve(0);
        }
      }
    },
    render() {
      drawSeaSceneBase(SX, SY, SW, SH, ask.bg || 'port-NJ', ask.host || 'NJ-yard', ask.title || '龍江寶船廠', ask.say, [
        { label: '存款', value: numFmt(s0.bank) },
        { label: '第', value: `${Math.max(1, ask.day)} 天` },
      ]);

      // 1. Ship Price Hero Card (y=58..126)
      const cardY = SY + 54;
      drawCreamCard(PX, cardY, PW, 68, { highlight: true, r: 16 });
      draw.strokeRoundRect(PX, cardY, PW, 68, 16, 2.2, C_GOLD);
      draw.circle(PX + 38, cardY + 34, 24, 0xffffefc4);
      draw.strokeEllipse(PX + 38, cardY + 34, 24, 24, 2, C_GOLD, 18);
      const shipIco = bank.pic(`${UI_DIR}/icon-sail.png`, true);
      if (shipIco) draw.quad(shipIco.id, PX + 18, cardY + 14, 40, 40);
      else draw.textCenter('船', PX + 38, cardY + 23, 20, C_RED_DK, 0);

      draw.text(T('海船一艘'), PX + 74, cardY + 8, 12, C_SOFT, 0);
      draw.text(numFmt(s0.price), PX + 74, cardY + 25, 28, canBuy ? C_RED_DK : C_SOFT, 0);
      const priceW = texts.measure(numFmt(s0.price), 28, 0, false);
      draw.text(T('元'), PX + 78 + priceW, cardY + 38, 14, C_SOFT, 0);

      const tagTxt = ask.opens ? `第 ${ask.opens} 天開賣` : ask.forced ? '朝廷撥船' : ask.can ? '存款夠了' : `還差 ${numFmt(short)} 元`;
      const tagW = Math.min(165, Math.max(94, texts.measure(T(tagTxt), 13, 0, false) + 22));
      draw.roundRect(PX + PW - tagW - 12, cardY + 20, tagW, 28, 14, canBuy ? 0xffdff3d6 : 0xfffde3dc);
      draw.strokeRoundRect(PX + PW - tagW - 12, cardY + 20, tagW, 28, 14, 1.5, canBuy ? 0xff9fd08a : 0xfff0a79b);
      draw.textFit(T(tagTxt), PX + PW - tagW - 6, cardY + 27, tagW - 12, 13, canBuy ? 0xff1c6b34 : 0xffa32620, 0, 'center');

      // 2. Detail sub-view OR main sheet (y=130..456)
      const bodyY = cardY + 76;
      if (showDetail) {
        draw.roundRect(PX, bodyY, 108, 26, 13, C_RED_DK);
        draw.textCenter(T('變賣明細'), PX + 54, bodyY + 6, 13, 0xffffffff, 0);
        drawCreamCard(PX + PW - 86, bodyY, 86, 26, { highlight: true, r: 13 });
        draw.textCenter(T('‹ 返回'), PX + PW - 43, bodyY + 6, 13, C_RED_DK, 0);

        drawCreamCard(PX, bodyY + 34, PW, 42, { highlight: true, r: 12 });
        draw.text(T('合計'), PX + 14, bodyY + 40, 15, C_INK, 0);
        draw.text(T('買船出海的時候才賣，賣得的現金跟著上船'), PX + 14, bodyY + 59, 11, C_SOFT, 0);
        draw.textRight(`${numFmt(sold)} 元`, PX + PW - 14, bodyY + 45, 19, C_RED_DK, 0);

        const maxVis = 6;
        for (let i = 0; i < Math.min(maxVis, s0.detail.length - detailScroll); i++) {
          const l = s0.detail[detailScroll + i];
          const ry = bodyY + 84 + i * 38;
          drawCreamCard(PX, ry, PW, 34, { r: 10 });
          draw.textFit(T(l.label), PX + 12, ry + 5, 290, 13, C_INK, 0, 'left');
          if (l.note) draw.textFit(T(l.note), PX + 12, ry + 20, 290, 10, C_SOFT, 0, 'left');
          const sign = l.amount < 0 ? '−' : '+';
          draw.textRight(`${sign}${numFmt(Math.abs(l.amount))} 元`, PX + PW - 12, ry + 9, 14, l.amount < 0 ? C_RED_DK : C_GREEN, 0);
        }
        draw.textCenter('點選明細或按返回總覽', PX + PW * 0.5, SY + SH - 28, 12, C_SOFT, 0);
        return;
      }

      // Status pill + Progress bar
      const headText = ask.opens
        ? '海船還沒開賣'
        : ask.year
          ? '在城裡滿一年了，朝廷撥船'
          : ask.forced
            ? '城裡只剩您了，朝廷撥船'
            : ask.can
              ? '可以出海了'
              : '存款還不夠';
      const headW = Math.min(260, texts.measure(T(headText), 13, 0, false) + 28);
      draw.roundRect(PX, bodyY, headW, 25, 12, canBuy ? 0xff2c8a47 : C_RED_DK);
      draw.textCenter(T(headText), PX + headW * 0.5, bodyY + 5, 13, 0xffffffff, 0);

      // Progress bar
      const barY = bodyY + 32;
      const pct = ask.opens
        ? Math.max(0.03, Math.min(1, ask.day / Math.max(1, ask.opens)))
        : Math.max(0.03, Math.min(1, s0.bank / Math.max(1, s0.price)));
      draw.roundRect(PX, barY, PW, 28, 14, 0xffffffff);
      draw.roundRect(PX + 2, barY + 2, Math.max(18, (PW - 4) * pct), 24, 12, 0xfff5b532);
      draw.strokeRoundRect(PX, barY, PW, 28, 14, 2, C_GOLD);
      const barLabel = ask.opens
        ? `第 ${Math.max(1, ask.day)} 天 / 第 ${ask.opens} 天開賣`
        : `存款 ${numFmt(s0.bank)} / ${numFmt(s0.price)}`;
      draw.textCenter(T(barLabel), PX + PW * 0.5, barY + 6, 14, C_INK, 0);

      // Two key rows (compact 34px each with 4px gap so 變賣明細 at SY+284 has clean breathing room!)
      const r1Y = barY + 34;
      if (ask.opens) {
        drawCreamCard(PX, r1Y, PW, 34, { r: 10 });
        draw.text(T('還要等'), PX + 14, r1Y + 9, 14, C_INK, 0);
        draw.textRight(`${waitDays} 天`, PX + PW - 14, r1Y + 7, 17, C_RED_DK, 0);

        drawCreamCard(PX, r1Y + 38, PW, 34, { r: 10 });
        draw.text(T('錢莊存款'), PX + 14, r1Y + 47, 14, C_INK, 0);
        draw.textRight(`${numFmt(s0.bank)} 元`, PX + PW - 14, r1Y + 45, 17, C_GREEN, 0);
      } else if (canBuy) {
        drawCreamCard(PX, r1Y, PW, 35, { highlight: true, r: 10 });
        draw.text(T('帶上船的現金'), PX + 14, r1Y + 9, 14, C_INK, 0);
        draw.textRight(`${numFmt(s0.cashAfter + gift)} 元`, PX + PW - 14, r1Y + 7, 18, C_RED_DK, 0);

        drawCreamCard(PX, r1Y + 39, PW, 34, { highlight: true, r: 10 });
        draw.text(T('買船後剩下的存款'), PX + 14, r1Y + 48, 14, C_INK, 0);
        draw.textRight(`${numFmt(s0.bankAfter)} 元`, PX + PW - 14, r1Y + 46, 17, C_RED_DK, 0);
      } else {
        drawCreamCard(PX, r1Y, PW, 34, { r: 10 });
        draw.text(T('錢莊存款'), PX + 14, r1Y + 9, 14, C_INK, 0);
        draw.textRight(`${numFmt(s0.bank)} 元`, PX + PW - 14, r1Y + 7, 17, C_GREEN, 0);

        drawCreamCard(PX, r1Y + 38, PW, 34, { r: 10 });
        draw.text(T('還差'), PX + 14, r1Y + 47, 14, C_INK, 0);
        draw.textRight(`${numFmt(short)} 元`, PX + PW - 14, r1Y + 45, 17, C_RED_DK, 0);
      }

      // Clickable 變賣明細 row (y=SY+284, strictly below r1Y+73!)
      let noteTop = r1Y + 80;
      if (!ask.opens && s0.detail.length > 0) {
        const dY = SY + 284;
        drawCreamCard(PX, dY, PW, 36, { r: 10 });
        draw.strokeRoundRect(PX, dY, PW, 36, 10, 1.8, C_GOLD);
        draw.text(T('變賣明細'), PX + 14, dY + 4, 13, C_INK, 0);
        draw.text(
          T(`房地產 ${s0.lots} 處${s0.stocks ? '、股票' : ''}，賣掉換成現金（按 △ 查看）`),
          PX + 14,
          dY + 20,
          10,
          C_SOFT,
          0,
        );
        draw.textRight(`+${numFmt(sold)} 元 ›`, PX + PW - 12, dY + 9, 15, C_GREEN, 0);
        noteTop = dY + 42;
      }

      // Dashed notes card
      const notes: { text: string; warn?: boolean }[] = [];
      if (ask.opens) {
        notes.push({ text: `第 ${ask.opens} 天開賣，一艘 ${numFmt(s0.price)} 元；第 100 天起每天漲 2,000 元。` });
        notes.push({ text: '船價從錢莊的存款裡扣，手上的現金不動。' });
        notes.push({ text: '買了船，城裡的房地產和股票會換成現金帶上船。' });
      } else if (canBuy) {
        notes.push({ text: '船價從錢莊的存款裡扣，手上的現金不動；城裡房產與股票全數變現帶上船。' });
        if (refund) notes.push({ text: `帶不上船的卡片和道具折成 ${numFmt(refund)} 點券。` });
        if (s0.aboard.length) notes.push({ text: `帶上船：${s0.aboard.join('、')}` });
        if (s0.loan) notes.push({ text: `欠錢莊的 ${numFmt(s0.loan)} 元跟著上船，到期照樣要還。`, warn: true });
        notes.push({ text: '出了海就不再回城裡，第一站是南京港。' });
      } else {
        notes.push({ text: '船價從錢莊的存款裡扣，現金要先存進錢莊。' });
        notes.push({ text: ask.falling ? '已經有人出海了，船價每天便宜 1%。' : '第 100 天起，船價每天漲 2,000 元，越早買越便宜。' });
        notes.push({ text: '買了船，城裡的房地產和股票會換成現金帶上船。' });
      }
      const noteH = Math.max(66, SY + SH - 64 - noteTop);
      draw.roundRect(PX, noteTop, PW, noteH, 12, argb(236, 255, 248, 234));
      draw.strokeRoundRect(PX, noteTop, PW, noteH, 12, 1.5, C_LINE);
      let ny = noteTop + 8;
      for (const n of notes) {
        if (ny > noteTop + noteH - 18) break;
        const wl = draw.wrapLines(T(n.text), PW - 22, 12);
        for (const ln of wl) {
          if (ny > noteTop + noteH - 16) break;
          draw.text(ln, PX + 11, ny, 12, n.warn ? 0xffa32620 : C_SOFT, 0);
          ny += 17;
        }
      }

      // Bottom buttons
      const btnY = SY + SH - 54;
      if (ask.forced) {
        drawRedCta(PX + 115, btnY, 260, 42, '揚帆出海', '', { focused: true });
      } else if (canBuy) {
        drawRedCta(PX + 28, btnY, 252, 42, '買船出海', `${numFmt(s0.price)} 元`, { focused: focusPrimary });
        drawRedCta(PX + 296, btnY, 166, 42, '再等等', '', { goldStyle: true, focused: !focusPrimary });
      } else {
        drawRedCta(PX + 145, btnY, 200, 40, '知道了', '', { goldStyle: true, focused: true });
      }
    },
  };
}

// ===========================================================================
// 2. 盛世 6+ 大航海櫃檯 (ss-desk) — 1:1 Android 1.4.2
// ===========================================================================
type PortPage = 'menu' | 'sell' | 'buy' | 'supply' | 'prices';
let ssLastShopPick = { title: '', mine: false, kind: '', id: 0 };

export function createSsDeskModal(
  _game: Game,
  ask: SsDeskAsk,
  resolve: (ans: SsDeskAnswer) => void,
): ModalView {
  const SX = 14, SY = 10, SW = 932, SH = 524;
  const PX = 436, PW = 494;

  const sells = (ask.rows ?? []).filter(r => r.side === 'sell');
  const buys = (ask.rows ?? []).filter(r => r.side === 'buy');
  const sups = (ask.rows ?? []).filter(r => r.side === 'supply');

  // Determine initial mode
  const isPort = ask.kind === 'port';
  let portPage: PortPage = 'menu';

  // Trade quantities (buyMany / sellMany / supply)
  const picked = new Map<string, number>();
  let storyRow: SsRow | null = null;

  // Scroll / selection cursors
  let selIdx = 0;
  let scroll = 0;

  // Guild quest sub-picker (submit or drop-when-full)
  let questPickMode: null | { kind: 'submit' } | { kind: 'drop'; takeIdx: number } = null;
  let questPickSel = 0;

  // Sea bank slider state
  const bk = ask.bank;
  const bankTotal0 = bk ? bk.cash + bk.bank : 0;
  let bankRepay = 0;
  let bankKeep = bk ? bk.cash : 0;
  let bankTouched = false;
  let bankRowFocus = 0; // 0 = cash split, 1 = loan repay

  // Sea shop unified items list (shelf + own)
  type ShopEntry = { it: NonNullable<SsDeskAsk['shop']>['shelf'][number]; mine: boolean; origIdx: number };
  const shopAll: ShopEntry[] = [];
  if (ask.shop) {
    ask.shop.shelf.forEach((it, i) => shopAll.push({ it, mine: false, origIdx: i }));
    ask.shop.own.forEach((it, i) => shopAll.push({ it, mine: true, origIdx: i }));
    const same = (m: boolean) => shopAll.findIndex(x => x.mine === m && x.it.kind === ssLastShopPick.kind && x.it.id === ssLastShopPick.id);
    const again = ssLastShopPick.title === ask.title ? (same(ssLastShopPick.mine) >= 0 ? same(ssLastShopPick.mine) : same(!ssLastShopPick.mine)) : -1;
    const firstOk = shopAll.findIndex(x => !x.it.off);
    selIdx = again >= 0 ? again : firstOk >= 0 ? firstOk : 0;
  }

  // Leave medallion detection (離港 / 離開)
  const leaveAct = (ask.actions ?? []).find(b => b.value === 0 && (b.label === '離港' || b.label === '離開') && !b.disabled);
  const footActions = (ask.actions ?? []).filter(b => b !== leaveAct);

  const activeMode = (): 'done' | 'port-menu' | 'sell' | 'buy' | 'supply' | 'prices' | 'checks' | 'upgrade' | 'quests' | 'finds' | 'bank' | 'shop' | 'actions' => {
    if (ask.done) return 'done';
    if (isPort) return portPage === 'menu' ? 'port-menu' : portPage;
    if (ask.quests?.length) return 'quests';
    if (ask.bank) return 'bank';
    if (ask.shop) return 'shop';
    if (ask.checks) return 'checks';
    if (ask.finds) return 'finds';
    if (ask.rows?.length && ask.rows.every(r => r.side === 'supply')) return 'supply';
    if (ask.rows?.length && ask.rows.every(r => r.side === 'upgrade')) return 'upgrade';
    if (ask.rows?.length) return (ask.rows[0].side as 'buy' | 'sell' | 'supply') || 'buy';
    return 'actions';
  };

  const tradeTotals = (rows: SsRow[], side: 'buy' | 'sell' | 'supply') => {
    let boxes = 0, cost = 0;
    for (const r of rows) {
      const k = picked.get(r.key) ?? 0;
      boxes += k;
      cost += k * r.price;
    }
    const free = Math.max(0, (ask.hold ?? 0) - (ask.used ?? 0));
    const over = side !== 'sell' ? (cost > (ask.cash ?? 0) ? '錢不夠' : boxes > free ? '貨倉放不下' : '') : '';
    return { boxes, cost, free, over };
  };

  const setPick = (r: SsRow, next: number) => {
    const clamped = Math.max(0, Math.min(r.max, next));
    picked.set(r.key, clamped);
    audio.ui('hover');
  };

  const bankStepOf = (max: number) => Math.max(1000, Math.pow(10, Math.max(2, Math.floor(Math.log10(Math.max(1000, max) / 15)))));
  const syncBankBounds = () => {
    if (!bk) return;
    const total = bankTotal0 - bankRepay;
    const natural = bk.cash - Math.max(0, bankRepay - bk.bank);
    if (!bankTouched) bankKeep = natural;
    bankKeep = Math.max(0, Math.min(bankKeep, total));
    if (!bk.canWithdraw) bankKeep = Math.min(bankKeep, natural);
  };

  const openPortPage = (p: PortPage) => {
    portPage = p;
    picked.clear();
    storyRow = null;
    selIdx = 0;
    scroll = 0;
    audio.ui('click');
  };

  const showLeaveMedallion = () => !!leaveAct && !ask.done && (!isPort || portPage === 'menu');

  const topPills = (): { label: string; value: string; accent?: number }[] => {
    if (ask.shop) return [{ label: '點券', value: `${ask.shop.points}`, accent: C_RED_DK }];
    return [
      { label: '現金', value: numFmt(ask.cash ?? 0), accent: C_RED_DK },
      { label: '貨倉', value: `${ask.used ?? 0}/${ask.hold ?? 0}` },
      { label: '補給', value: `${ask.supplies ?? 0}` },
      { label: '聲望', value: `${ask.rep ?? 0}` },
    ];
  };

  // Precompute guild lists
  const allQuests = ask.quests ?? [];
  const mineQuests = allQuests.filter(q => q.tag === '手上的任務');
  const offerQuests = allQuests.filter(q => q.tag !== '手上的任務');
  const maxQuests = ask.questsMax ?? 3;

  return {
    blocksBoard: true,
    update() {
      const mode = activeMode();

      // Done popup blocks everything else
      if (mode === 'done') {
        if (input.confirm || input.cancel || input.hitTap(SX, SY, SW, SH)) {
          input.consumeTap();
          audio.ui(ask.done?.bad ? 'no' : 'yes');
          resolve({ act: 0 });
        }
        return;
      }

      // Guild quest sub-picker overlay
      if (questPickMode) {
        if (input.dirY !== 0 && mineQuests.length > 0) {
          questPickSel = (questPickSel + input.dirY + mineQuests.length) % mineQuests.length;
          audio.ui('hover');
        }
        if (input.cancel) {
          audio.ui('no');
          questPickMode = null;
          return;
        }
        const cw = 420, ch = 104 + mineQuests.length * 54;
        const cx = Math.round((SCREEN_W - cw) * 0.5);
        const cy = Math.round((SCREEN_H - ch) * 0.5);
        for (let i = 0; i < mineQuests.length; i++) {
          if (input.hitTap(cx + 18, cy + 48 + i * 52, cw - 36, 46)) {
            input.consumeTap();
            audio.ui('yes');
            const m = questPickMode;
            questPickMode = null;
            resolve(m.kind === 'submit' ? { submit: i } : { take: m.takeIdx, drop: i });
            return;
          }
        }
        if (input.hitTap(cx + cw * 0.5 - 64, cy + ch - 44, 128, 32)) {
          input.consumeTap();
          audio.ui('no');
          questPickMode = null;
          return;
        }
        if (input.confirm && mineQuests[questPickSel]) {
          audio.ui('yes');
          const m = questPickMode;
          questPickMode = null;
          resolve(m.kind === 'submit' ? { submit: questPickSel } : { take: m.takeIdx, drop: questPickSel });
          return;
        }
        return;
      }

      // Top-left red back pill on Port sub-pages
      if (isPort && portPage !== 'menu') {
        if (input.hitTap(PX, SY + 56, 86, 30) || input.cancel) {
          input.consumeTap();
          openPortPage('menu');
          return;
        }
      }

      // Prominent 出航 medallion (top-right corner of painting above right panel OR bottom-left next to hostess)
      if (showLeaveMedallion() && input.hitTap(SX + 340, SY + SH - 88, 86, 76)) {
        input.consumeTap();
        audio.ui('no');
        resolve({ act: 0 });
        return;
      }

      // ---- Mode-specific input ----
      if (mode === 'port-menu') {
        if (input.dirX !== 0) { selIdx ^= 1; audio.ui('hover'); }
        if (input.dirY !== 0) { selIdx ^= 2; audio.ui('hover'); }
        const keys: PortPage[] = ['sell', 'buy', 'supply', 'prices'];
        const tileW = 240, tileH = 112, gap = 12;
        const gy0 = SY + 150;
        for (let i = 0; i < 4; i++) {
          const tx = PX + (i & 1) * (tileW + gap);
          const ty = gy0 + (i >> 1) * (tileH + gap);
          if (input.hitTap(tx, ty, tileW, tileH)) {
            input.consumeTap();
            openPortPage(keys[i]);
            return;
          }
        }
        if (input.confirm) {
          openPortPage(keys[selIdx & 3]);
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'sell' || mode === 'buy') {
        const rows = mode === 'sell' ? sells : buys;
        const vis = 4;
        if (input.dirY !== 0 && rows.length > 0) {
          selIdx = (selIdx + input.dirY + rows.length) % rows.length;
          if (selIdx < scroll) scroll = selIdx;
          if (selIdx >= scroll + vis) scroll = selIdx - vis + 1;
          audio.ui('hover');
        }
        const curR = rows[selIdx];
        if (curR && curR.max > 0) {
          if (input.dirX !== 0) setPick(curR, (picked.get(curR.key) ?? 0) + input.dirX);
          if (input.pressed & BTN.L) setPick(curR, (picked.get(curR.key) ?? 0) - 5);
          if (input.pressed & BTN.R) setPick(curR, (picked.get(curR.key) ?? 0) + 5);
          if (input.pressed & BTN.SQUARE) setPick(curR, (picked.get(curR.key) ?? 0) > 0 ? 0 : curR.max);
        }

        // Row touch hitboxes (-5, -1, +1, +5, MAX, and icon for story)
        const listY0 = SY + (isPort ? 94 : 60);
        for (let i = 0; i < Math.min(vis, rows.length - scroll); i++) {
          const idx = scroll + i;
          const r = rows[idx];
          const ry = listY0 + i * 74;
          if (input.hitTap(PX + 8, ry + 6, 220, 56)) {
            input.consumeTap();
            selIdx = idx;
            storyRow = storyRow === r ? null : (r.about ? r : null);
            audio.ui('click');
            return;
          }
          if (r.max > 0) {
            const cur = picked.get(r.key) ?? 0;
            const bx = PX + 256;
            const by = ry + 34;
            if (input.hitTap(bx, by, 34, 26)) { input.consumeTap(); selIdx = idx; setPick(r, cur - 5); return; }
            if (input.hitTap(bx + 38, by, 30, 26)) { input.consumeTap(); selIdx = idx; setPick(r, cur - 1); return; }
            if (input.hitTap(bx + 122, by, 30, 26)) { input.consumeTap(); selIdx = idx; setPick(r, cur + 1); return; }
            if (input.hitTap(bx + 156, by, 34, 26)) { input.consumeTap(); selIdx = idx; setPick(r, cur + 5); return; }
            if (input.hitTap(bx + 194, by, 36, 26)) { input.consumeTap(); selIdx = idx; setPick(r, cur >= r.max ? 0 : r.max); return; }
          }
        }

        const tot = tradeTotals(rows, mode);
        const sellAllOk = mode === 'sell' ? sells.filter(r => Math.max(0, r.max - (r.keep ?? 0)) > 0) : [];
        const hasSellAll = mode === 'sell' && sellAllOk.length >= 2;
        const btnY = SY + SH - 52;
        const goX = hasSellAll ? PX + 210 : PX + 110;
        const goW = hasSellAll ? 274 : 274;
        if (hasSellAll && input.hitTap(PX + 8, btnY, 190, 42)) {
          input.consumeTap();
          audio.ui('yes');
          resolve({ sellAll: true });
          return;
        }
        if (!tot.over && tot.boxes > 0 && (input.confirm || input.hitTap(goX, btnY, goW, 42))) {
          input.consumeTap();
          const mapObj: Record<string, number> = {};
          for (const r of rows) {
            const k = picked.get(r.key) ?? 0;
            if (k > 0) mapObj[r.key] = k;
          }
          audio.ui('yes');
          resolve(mode === 'buy' ? { buyMany: mapObj } : { sellMany: mapObj });
          return;
        }
        if (!isPort && input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'supply') {
        const supR = sups[0];
        if (supR && supR.max > 0) {
          const cur = picked.get(supR.key) ?? 0;
          if (input.dirX !== 0) setPick(supR, cur + input.dirX);
          if (input.pressed & BTN.L) setPick(supR, cur - 5);
          if (input.pressed & BTN.R) setPick(supR, cur + 5);
          const bx = PX + 256, by = SY + (isPort ? 272 : 244);
          if (input.hitTap(bx, by, 34, 28)) { input.consumeTap(); setPick(supR, cur - 5); return; }
          if (input.hitTap(bx + 38, by, 32, 28)) { input.consumeTap(); setPick(supR, cur - 1); return; }
          if (input.hitTap(bx + 124, by, 32, 28)) { input.consumeTap(); setPick(supR, cur + 1); return; }
          if (input.hitTap(bx + 160, by, 34, 28)) { input.consumeTap(); setPick(supR, cur + 5); return; }
          if (input.hitTap(bx + 198, by, 36, 28)) { input.consumeTap(); setPick(supR, cur >= supR.max ? 0 : supR.max); return; }
        }
        // Tap any supply slot in hold grid to sell back 1 when supplyBack enabled
        if (ask.supplyBack && (ask.supplies ?? 0) > 0) {
          const gridY0 = SY + (isPort ? 124 : 96);
          const cargoCount = (ask.cargo ?? []).reduce((s, c) => s + c.n, 0);
          const cellSz = 36, cellGap = 5;
          for (let i = 0; i < (ask.supplies ?? 0); i++) {
            const slot = cargoCount + i;
            if (slot >= 30) break;
            const cx = PX + 14 + (slot % 10) * (cellSz + cellGap);
            const cy = gridY0 + Math.floor(slot / 10) * (cellSz + cellGap);
            if (input.hitTap(cx, cy, cellSz, cellSz)) {
              input.consumeTap();
              audio.ui('yes');
              resolve({ unsupply: 1 });
              return;
            }
          }
        }
        const tot = tradeTotals(sups, 'supply');
        const btnY = SY + SH - 52;
        if (supR && supR.max > 0 && input.hitTap(PX + 10, btnY, 178, 42)) {
          input.consumeTap();
          setPick(supR, supR.max);
          return;
        }
        if (!tot.over && tot.boxes > 0 && (input.confirm || input.hitTap(PX + 204, btnY, 280, 42))) {
          input.consumeTap();
          audio.ui('yes');
          resolve({ supply: picked.get(supR.key) ?? 0 });
          return;
        }
        if (!isPort && input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'prices') {
        const list = ask.buys ?? [];
        const rowsN = Math.ceil(list.length / 2);
        const maxScr = Math.max(0, rowsN - 6);
        if (input.dirY !== 0 && maxScr > 0) {
          scroll = Math.max(0, Math.min(maxScr, scroll + input.dirY));
          audio.ui('hover');
        }
      } else if (mode === 'upgrade') {
        const rows = ask.rows ?? [];
        if (input.dirY !== 0 && rows.length > 0) {
          selIdx = (selIdx + input.dirY + rows.length) % rows.length;
          audio.ui('hover');
        }
        const y0 = SY + 64;
        for (let i = 0; i < rows.length; i++) {
          const ry = y0 + i * 96;
          if (input.hitTap(PX, ry, PW, 88)) {
            input.consumeTap();
            selIdx = i;
            if (rows[i].max > 0) {
              audio.ui('yes');
              resolve({ upgrade: rows[i].key as 'hold' | 'sail' | 'mazu' });
            } else audio.ui('error');
            return;
          }
        }
        if (input.confirm && rows[selIdx]) {
          if (rows[selIdx].max > 0) {
            audio.ui('yes');
            resolve({ upgrade: rows[selIdx].key as 'hold' | 'sail' | 'mazu' });
          } else audio.ui('error');
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'quests') {
        if (input.dirX !== 0 && offerQuests.length > 0) {
          selIdx = (selIdx + input.dirX + offerQuests.length) % offerQuests.length;
          audio.ui('hover');
        }
        const cardY0 = SY + (mineQuests.length ? 106 : 64);
        const cw = Math.floor((PW - 16) / Math.max(1, Math.min(3, offerQuests.length || 1)));
        for (let i = 0; i < Math.min(3, offerQuests.length); i++) {
          if (input.hitTap(PX + i * (cw + 8), cardY0, cw, 138)) {
            input.consumeTap();
            selIdx = i;
            audio.ui('click');
            return;
          }
        }
        const btnY = SY + SH - 52;
        const submitAct = footActions.find(b => b.value === 3 && !b.disabled);
        const takeX = submitAct ? PX + 10 : PX + 112;
        const takeW = submitAct ? 228 : 270;
        if (offerQuests.length > 0 && (input.confirm || input.hitTap(takeX, btnY, takeW, 42))) {
          input.consumeTap();
          if (mineQuests.length >= maxQuests) {
            audio.ui('click');
            questPickMode = { kind: 'drop', takeIdx: selIdx };
            questPickSel = 0;
          } else {
            audio.ui('yes');
            resolve({ take: selIdx });
          }
          return;
        }
        if (submitAct && input.hitTap(PX + 250, btnY, 234, 42)) {
          input.consumeTap();
          audio.ui('click');
          questPickMode = { kind: 'submit' };
          questPickSel = Math.max(0, mineQuests.findIndex(q => q.ready));
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'finds') {
        const finds = ask.finds ?? [];
        const to = ask.findsTo ?? 'academy';
        if (finds.length > 0) {
          if (input.dirX !== 0) { selIdx = (selIdx + input.dirX + finds.length) % finds.length; audio.ui('hover'); }
          if (input.dirY !== 0) { selIdx = (selIdx + input.dirY * 3 + finds.length) % finds.length; audio.ui('hover'); }
          const cols = finds.length === 1 ? 1 : finds.length === 2 ? 2 : 3;
          const cw = Math.floor((PW - (cols - 1) * 8) / cols);
          const gy0 = SY + (to === 'show' ? 76 : 96);
          for (let i = 0; i < Math.min(6, finds.length); i++) {
            const cx = PX + (i % cols) * (cw + 8);
            const cy = gy0 + Math.floor(i / cols) * 102;
            if (input.hitTap(cx, cy, cw, 96)) {
              input.consumeTap();
              selIdx = i;
              audio.ui('click');
              return;
            }
          }
        }
        const btnY = SY + SH - 52;
        if (to === 'show') {
          if (input.confirm || input.cancel || input.hitTap(PX + 110, btnY, 274, 42)) {
            input.consumeTap();
            audio.ui('yes');
            resolve({ act: footActions[0]?.value ?? 0 });
          }
          return;
        }
        const canAll = finds.length >= 2 && to === 'academy';
        if (finds.length > 0 && (input.confirm || input.hitTap(canAll ? PX + 10 : PX + 110, btnY, canAll ? 246 : 274, 42))) {
          input.consumeTap();
          audio.ui('yes');
          resolve({ report: finds[selIdx].id });
          return;
        }
        if (canAll && input.hitTap(PX + 268, btnY, 216, 42)) {
          input.consumeTap();
          audio.ui('yes');
          resolve({ reportAll: true });
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'bank' && bk) {
        syncBankBounds();
        if (input.dirY !== 0 && bk.loan > 0) {
          bankRowFocus = bankRowFocus === 0 ? 1 : 0;
          audio.ui('hover');
        }
        const step = bankStepOf(bankTotal0);
        if (input.dirX !== 0) {
          if (bankRowFocus === 0) {
            bankTouched = true;
            bankKeep += input.dirX * step;
          } else {
            bankRepay = Math.max(0, Math.min(Math.min(bk.loan, bankTotal0), bankRepay + input.dirX * step));
          }
          syncBankBounds();
          audio.ui('hover');
        }
        if (input.pressed & BTN.L) {
          if (bankRowFocus === 0) { bankTouched = true; bankKeep -= step * 5; }
          else bankRepay = Math.max(0, bankRepay - step * 5);
          syncBankBounds();
          audio.ui('hover');
        }
        if (input.pressed & BTN.R) {
          if (bankRowFocus === 0) { bankTouched = true; bankKeep += step * 5; }
          else bankRepay = Math.min(Math.min(bk.loan, bankTotal0), bankRepay + step * 5);
          syncBankBounds();
          audio.ui('hover');
        }
        // Quick buttons on Cash split card (y=176)
        const qy = SY + 178;
        if (input.hitTap(PX + 216, qy, 82, 24)) { input.consumeTap(); bankTouched = true; bankKeep = 0; syncBankBounds(); audio.ui('click'); return; }
        if (input.hitTap(PX + 304, qy, 82, 24)) { input.consumeTap(); bankTouched = true; bankKeep = Math.round((bankTotal0 - bankRepay) * 0.5); syncBankBounds(); audio.ui('click'); return; }
        if (input.hitTap(PX + 392, qy, 88, 24)) { input.consumeTap(); bankTouched = true; bankKeep = bankTotal0 - bankRepay; syncBankBounds(); audio.ui('click'); return; }
        // Cash stepper buttons (y=214)
        const s1y = SY + 212;
        if (input.hitTap(PX + 14, s1y, 52, 28)) { input.consumeTap(); bankTouched = true; bankKeep -= step * 5; syncBankBounds(); audio.ui('hover'); return; }
        if (input.hitTap(PX + 72, s1y, 44, 28)) { input.consumeTap(); bankTouched = true; bankKeep -= step; syncBankBounds(); audio.ui('hover'); return; }
        if (input.hitTap(PX + PW - 116, s1y, 44, 28)) { input.consumeTap(); bankTouched = true; bankKeep += step; syncBankBounds(); audio.ui('hover'); return; }
        if (input.hitTap(PX + PW - 66, s1y, 52, 28)) { input.consumeTap(); bankTouched = true; bankKeep += step * 5; syncBankBounds(); audio.ui('hover'); return; }
        // Loan quick & stepper buttons (y=292)
        if (bk.loan > 0) {
          const maxRep = Math.min(bk.loan, bankTotal0);
          if (input.hitTap(PX + 304, SY + 292, 82, 24)) { input.consumeTap(); bankRepay = 0; syncBankBounds(); audio.ui('click'); return; }
          if (input.hitTap(PX + 392, SY + 292, 88, 24)) { input.consumeTap(); bankRepay = maxRep; syncBankBounds(); audio.ui('click'); return; }
          if (input.hitTap(PX + 14, SY + 344, 52, 28)) { input.consumeTap(); bankRepay = Math.max(0, bankRepay - step * 5); syncBankBounds(); audio.ui('hover'); return; }
          if (input.hitTap(PX + 72, SY + 344, 44, 28)) { input.consumeTap(); bankRepay = Math.max(0, bankRepay - step); syncBankBounds(); audio.ui('hover'); return; }
          if (input.hitTap(PX + PW - 116, SY + 344, 44, 28)) { input.consumeTap(); bankRepay = Math.min(maxRep, bankRepay + step); syncBankBounds(); audio.ui('hover'); return; }
          if (input.hitTap(PX + PW - 66, SY + 344, 52, 28)) { input.consumeTap(); bankRepay = Math.min(maxRep, bankRepay + step * 5); syncBankBounds(); audio.ui('hover'); return; }
        }
        const natural = bk.cash - Math.max(0, bankRepay - bk.bank);
        const changed = bankRepay > 0 || bankKeep !== natural;
        const btnY = SY + SH - 52;
        if (changed && (input.confirm || input.hitTap(PX + 100, btnY, 294, 42))) {
          input.consumeTap();
          audio.ui('yes');
          resolve({ bank: { cash: bankKeep, repay: bankRepay } });
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else if (mode === 'shop' && ask.shop) {
        if (shopAll.length > 0) {
          if (input.dirX !== 0) { selIdx = (selIdx + input.dirX + shopAll.length) % shopAll.length; audio.ui('hover'); }
          if (input.dirY !== 0) { selIdx = (selIdx + input.dirY * 6 + shopAll.length) % shopAll.length; audio.ui('hover'); }
        }
        // Shelf tiles (2 rows × 6 cols)
        const sh = ask.shop;
        const tw = 76, th = 84, gap = 6;
        for (let i = 0; i < Math.min(12, sh.shelf.length); i++) {
          const tx = PX + (i % 6) * (tw + gap);
          const ty = SY + 82 + Math.floor(i / 6) * (th + gap);
          if (input.hitTap(tx, ty, tw, th)) {
            input.consumeTap();
            selIdx = i;
            audio.ui('click');
            return;
          }
        }
        // Owned item chips (y=282)
        for (let i = 0; i < Math.min(12, sh.own.length); i++) {
          const cx = PX + (i % 4) * 122;
          const cy = SY + 286 + Math.floor(i / 4) * 30;
          if (input.hitTap(cx, cy, 116, 26)) {
            input.consumeTap();
            selIdx = sh.shelf.length + i;
            audio.ui('click');
            return;
          }
        }
        const cur = shopAll[selIdx];
        if (cur && !cur.it.off && (input.confirm || input.hitTap(PX + PW - 122, SY + SH - 94, 112, 46))) {
          input.consumeTap();
          ssLastShopPick = { title: ask.title, mine: cur.mine, kind: cur.it.kind, id: cur.it.id };
          audio.ui('yes');
          resolve(cur.mine ? { shopSell: cur.origIdx } : { shopBuy: cur.origIdx });
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      } else {
        // Gate checks / Village / Generic actions
        if (input.dirX !== 0 && footActions.length > 1) {
          selIdx = (selIdx + input.dirX + footActions.length) % footActions.length;
          audio.ui('hover');
        }
        const btnY = SY + SH - 54;
        const nBtn = footActions.length;
        const bw = nBtn <= 1 ? 260 : Math.min(220, Math.floor((PW - (nBtn - 1) * 10) / nBtn));
        const startX = PX + Math.round((PW - (nBtn * bw + Math.max(0, nBtn - 1) * 10)) * 0.5);
        for (let i = 0; i < nBtn; i++) {
          if (input.hitTap(startX + i * (bw + 10), btnY, bw, 42)) {
            input.consumeTap();
            const act = footActions[i];
            if (!act.disabled) {
              audio.ui(act.value ? 'yes' : 'no');
              resolve({ act: act.value });
            } else audio.ui('error');
            return;
          }
        }
        if (input.confirm && footActions[selIdx]) {
          const act = footActions[selIdx];
          if (!act.disabled) {
            audio.ui(act.value ? 'yes' : 'no');
            resolve({ act: act.value });
          } else audio.ui('error');
          return;
        }
        if (input.cancel) {
          audio.ui('no');
          resolve({ act: 0 });
          return;
        }
      }
    },

    render() {
      const mode = activeMode();
      drawSeaSceneBase(SX, SY, SW, SH, ask.bg || 'port-NJ', ask.host || 'NJ-port', ask.title, ask.say, topPills());

      // Prominent 出航 anchor medallion on painting bottom-right (just left of right panel)
      if (showLeaveMedallion()) {
        const mx = SX + 340, my = SY + SH - 88;
        draw.circle(mx + 43, my + 32, 30, argb(215), 20);
        draw.strokeEllipse(mx + 43, my + 32, 30, 30, 2.5, C_GOLD, 20);
        const lvIco = bank.pic(`${UI_DIR}/icon-leave.png`, true);
        if (lvIco) draw.quad(lvIco.id, mx + 17, my + 6, 52, 52);
        else draw.textCenter('錨', mx + 43, my + 22, 20, C_RED_DK, 0);
        draw.roundRect(mx + 12, my + 52, 62, 22, 11, C_RED_DK);
        draw.strokeRoundRect(mx + 12, my + 52, 62, 22, 11, 1.5, 0xffffd98a);
        draw.textCenter(T('出航'), mx + 43, my + 56, 13, 0xffffffff, 1);
      }

      // Port sub-page red ‹ 返回 bar
      if (isPort && portPage !== 'menu') {
        const pageTitle = portPage === 'sell' ? '賣出' : portPage === 'buy' ? '買進' : portPage === 'supply' ? '補給' : '收購價';
        draw.roundRect(PX, SY + 58, 86, 28, 14, C_RED_SH);
        draw.roundRect(PX, SY + 56, 86, 28, 14, C_RED_DK);
        draw.strokeRoundRect(PX, SY + 56, 86, 28, 14, 1.8, 0xfffff3d6);
        draw.textCenter(T('‹ 返回'), PX + 43, SY + 62, 14, 0xffffffff, 1);
        drawCreamCard(PX + 96, SY + 56, 108, 28, { r: 14 });
        draw.textCenter(T(pageTitle), PX + 150, SY + 62, 15, C_INK, 0);
      }

      // ---- Render active sub-page ----
      if (mode === 'port-menu') {
        const tiles: { key: PortPage; title: string; sub: string; col: number }[] = [
          { key: 'sell', title: '賣出', sub: sells.length ? `船上 ${sells.length} 種貨` : '船上沒有貨', col: 0xff1f8a46 },
          { key: 'buy', title: '買進', sub: buys.map(r => r.key).join('、') || '本港沒有貨賣', col: 0xffd0661a },
          { key: 'supply', title: '補給', sub: `船上 ${ask.supplies ?? 0} 格`, col: 0xff1f6fa8 },
          { key: 'prices', title: '收購價', sub: `${ask.buys?.length ?? 0} 種特產${ask.news?.length ? ` · 塘報 ${ask.news.length} 條` : ''}`, col: 0xff8a4aa8 },
        ];
        const tileW = 240, tileH = 112, gap = 12, gy0 = SY + 150;
        for (let i = 0; i < 4; i++) {
          const t = tiles[i];
          const tx = PX + (i & 1) * (tileW + gap);
          const ty = gy0 + (i >> 1) * (tileH + gap);
          drawCreamCard(tx, ty, tileW, tileH, { selected: i === (selIdx & 3), r: 16 });
          const ico = bank.pic(`${UI_DIR}/icon-${t.key}.png`, true);
          if (ico) draw.quad(ico.id, tx + 12, ty + 20, 72, 72);
          draw.text(T(t.title), tx + 92, ty + 24, 24, t.col, 0);
          draw.textWrap(T(t.sub), tx + 92, ty + 58, tileW - 102, 12, C_SOFT, 2, 0);
        }
        draw.textCenter('點選分頁進入 · 點「出航」離開港口', PX + PW * 0.5, SY + SH - 30, 12, C_SOFT, 0);
      } else if (mode === 'sell' || mode === 'buy') {
        const rows = mode === 'sell' ? sells : buys;
        const listY0 = SY + (isPort ? 94 : 60);
        if (!rows.length) {
          drawCreamCard(PX, listY0, PW, 68, { r: 14 });
          draw.textWrap(
            T(mode === 'sell' ? '船上沒有貨。買了貨運到收價高的港口，就能在這裡賣出。' : '本港目前沒有可購買的特產貨物。'),
            PX + 16,
            listY0 + 18,
            PW - 32,
            14,
            C_SOFT,
            2,
            0,
          );
        } else {
          const vis = 4;
          for (let i = 0; i < Math.min(vis, rows.length - scroll); i++) {
            const idx = scroll + i;
            const r = rows[idx];
            const k = picked.get(r.key) ?? 0;
            const ry = listY0 + i * 74;
            drawCreamCard(PX, ry, PW, 68, { selected: idx === selIdx || k > 0, dim: r.max <= 0, r: 14 });
            const ico = r.img >= 0 ? bank.pic(`${GOODS_DIR}/${r.img}.png`, true) : bank.pic(`${UI_DIR}/icon-supply.png`, true);
            if (ico) draw.quad(ico.id, PX + 10, ry + 8, 52, 52);
            draw.textFit(T(r.name ?? r.key), PX + 68, ry + 7, 178, 16, C_INK, 0, 'left');
            const pCol = mode === 'sell' ? gainToneArgb(r.price, r.avg) : C_RED_DK;
            draw.text(`${numFmt(r.price)}`, PX + 68, ry + 28, 17, pCol, 0);
            const pw0 = texts.measure(`${numFmt(r.price)}`, 17, 0, false);
            const infoSub = mode === 'sell'
              ? `船上${r.have}箱${r.avg ? ` · 買價${numFmt(r.avg)}` : ''}`
              : `存貨${r.stock ?? 0}/${r.stockMax ?? 0}${r.have ? ` · 持${r.have}` : ''}`;
            draw.textFit(T(infoSub), PX + 74 + pw0, ry + 32, 170 - pw0, 11, C_SOFT, 0, 'left');
            if (r.note) draw.textFit(T(r.note), PX + 68, ry + 49, 180, 10, 0xffc0561a, 0, 'left');

            if (r.max > 0) {
              // Progress fill + subtotal
              const bx = PX + 256;
              const pct = k / Math.max(1, r.max);
              draw.roundRect(bx, ry + 10, 228, 10, 5, 0xffecdcba);
              if (pct > 0) draw.roundRect(bx, ry + 10, Math.max(10, 228 * pct), 10, 5, C_RED_HI);
              let qtyTxt = `${k}/${r.max} 箱  ${numFmt(k * r.price)}`;
              if (mode === 'sell' && r.avg && k > 0) {
                const g = Math.round(k * (r.price - r.avg));
                qtyTxt += g >= 0 ? ` (賺${numFmt(g)})` : ` (賠${numFmt(Math.abs(g))})`;
              }
              draw.textRight(T(qtyTxt), PX + PW - 10, ry + 21, 11, mode === 'sell' && r.avg && k > 0 ? (r.price >= r.avg ? C_GREEN : C_RED_DK) : C_INK, 0);
              // Stepper buttons: -5, -1, k, +1, +5, MAX
              const by = ry + 36;
              const btns: [number, number, string][] = [
                [bx, 34, '-5'], [bx + 38, 30, '-1'], [bx + 122, 30, '+1'], [bx + 156, 34, '+5'], [bx + 194, 36, 'MAX'],
              ];
              for (const [ux, uw, ul] of btns) {
                draw.roundRect(ux, by, uw, 24, 6, 0xfff6e7c4);
                draw.strokeRoundRect(ux, by, uw, 24, 6, 1.2, C_GOLD_DK);
                draw.textCenter(ul, ux + uw * 0.5, by + 5, 11, C_INK, 0);
              }
              draw.textCenter(String(k), bx + 95, by + 4, 15, C_RED_DK, 0);
            } else {
              draw.textRight(T(r.off ?? '無貨'), PX + PW - 14, ry + 26, 13, C_SOFT, 0);
            }
          }
        }
        // Story bar (if tapped)
        if (storyRow?.about) {
          draw.roundRect(PX, SY + SH - 122, PW, 32, 10, 0xfffbeed2);
          draw.strokeRoundRect(PX, SY + SH - 122, PW, 32, 10, 1.2, C_GOLD);
          draw.textFit(T(`${storyRow.key}：${storyRow.about}`), PX + 10, SY + SH - 113, PW - 20, 12, C_INK, 0, 'left');
        }
        // Live totals pill
        const tot = tradeTotals(rows, mode);
        const sumY = SY + SH - 86;
        drawCreamCard(PX, sumY, PW, 28, { r: 14 });
        const sumTxt = tot.boxes > 0
          ? `合計 ${tot.boxes} 箱 · ${numFmt(tot.cost)} 元${tot.over ? `  【${tot.over}】` : ''}`
          : '用 ←/→ 或點擊步進按鈕選箱數（L/R ±5 · □ 全選）';
        draw.textCenter(T(sumTxt), PX + PW * 0.5, sumY + 6, 13, tot.over ? C_RED_DK : C_INK, 0);

        // Action buttons
        const btnY = SY + SH - 52;
        const sellAllOk = mode === 'sell' ? sells.filter(r => Math.max(0, r.max - (r.keep ?? 0)) > 0) : [];
        const hasSellAll = mode === 'sell' && sellAllOk.length >= 2;
        if (hasSellAll) {
          const allSum = sellAllOk.reduce((s, r) => s + Math.max(0, r.max - (r.keep ?? 0)) * r.price, 0);
          drawRedCta(PX + 8, btnY, 190, 42, '全部賣出', numFmt(allSum), { goldStyle: true });
        }
        drawRedCta(
          hasSellAll ? PX + 210 : PX + 110,
          btnY,
          274,
          42,
          mode === 'sell' ? '賣出' : '買進',
          tot.boxes > 0 ? numFmt(tot.cost) : '',
          { disabled: !tot.boxes || !!tot.over, focused: tot.boxes > 0 && !tot.over },
        );
      } else if (mode === 'supply') {
        const supR = sups[0];
        const adding = supR ? (picked.get(supR.key) ?? 0) : 0;
        const holdBoxY = SY + (isPort ? 94 : 66);
        const holdCap = Math.min(30, ask.hold ?? 10);
        const gridRows = Math.max(1, Math.ceil(holdCap / 10));
        const holdH = 34 + gridRows * 41;
        drawCreamCard(PX, holdBoxY, PW, holdH, { r: 14 });
        draw.text(T(`貨倉 ${(ask.used ?? 0) + adding} / ${ask.hold ?? 0}`), PX + 14, holdBoxY + 8, 13, C_SOFT, 0);
        if (ask.supplyBack && (ask.supplies ?? 0) > 0) {
          draw.textRight(T(`點藍色補給可原價退賣 (${numFmt(ask.supplyBack)}/份)`), PX + PW - 14, holdBoxY + 9, 11, C_RED_DK, 0);
        }
        const cells: { kind: 'g' | 's' | 'new' | 'e'; img?: number }[] = [];
        for (const c of ask.cargo ?? []) {
          for (let j = 0; j < c.n; j++) cells.push({ kind: 'g', img: c.img });
        }
        for (let j = 0; j < (ask.supplies ?? 0); j++) cells.push({ kind: 's' });
        for (let j = 0; j < adding; j++) cells.push({ kind: 'new' });
        while (cells.length < holdCap) cells.push({ kind: 'e' });

        const supIco = bank.pic(`${UI_DIR}/icon-supply.png`, true);
        const cellSz = 36, cellGap = 5;
        const gY0 = holdBoxY + 30;
        for (let i = 0; i < Math.min(30, cells.length); i++) {
          const c = cells[i];
          const cx = PX + 14 + (i % 10) * (cellSz + cellGap);
          const cy = gY0 + Math.floor(i / 10) * (cellSz + cellGap);
          if (c.kind === 'e') {
            draw.strokeRoundRect(cx, cy, cellSz, cellSz, 7, 1.3, 0xffdcc594);
          } else if (c.kind === 'g') {
            draw.roundRect(cx, cy, cellSz, cellSz, 7, 0xfff6e7c4);
            draw.strokeRoundRect(cx, cy, cellSz, cellSz, 7, 1.3, 0xffe2c48a);
            const gPic = c.img !== undefined && c.img >= 0 ? bank.pic(`${GOODS_DIR}/${c.img}.png`, true) : null;
            if (gPic) draw.quad(gPic.id, cx + 3, cy + 3, cellSz - 6, cellSz - 6);
          } else {
            draw.roundRect(cx, cy, cellSz, cellSz, 7, c.kind === 'new' ? 0xff9fd8f8 : 0xffd4ecfa);
            draw.strokeRoundRect(cx, cy, cellSz, cellSz, 7, 1.5, c.kind === 'new' ? 0xff2a86c4 : 0xff7db9de);
            if (supIco) draw.quad(supIco.id, cx + 3, cy + 3, cellSz - 6, cellSz - 6);
            if (c.kind === 's' && ask.supplyBack) {
              draw.roundRect(cx + cellSz - 16, cy - 3, 18, 14, 7, C_RED_DK);
              draw.textCenter(T('賣'), cx + cellSz - 7, cy - 2, 10, 0xffffffff, 0);
            }
          }
        }

        // Supply row stepper
        const rowY = SY + (isPort ? 240 : 212);
        drawCreamCard(PX, rowY, PW, 68, { selected: adding > 0, r: 14 });
        if (supIco) draw.quad(supIco.id, PX + 12, rowY + 8, 52, 52);
        draw.text(T('補給物資'), PX + 72, rowY + 10, 16, C_INK, 0);
        draw.text(supR ? `${numFmt(supR.price)} 元/格 · 船上 ${ask.supplies ?? 0} 格` : '不可補給', PX + 72, rowY + 34, 13, C_SOFT, 0);
        if (supR && supR.max > 0) {
          const bx = PX + 256, by = rowY + 32;
          draw.textRight(`${adding}/${supR.max} 格  ${numFmt(adding * supR.price)} 元`, PX + PW - 12, rowY + 11, 12, C_RED_DK, 0);
          for (const [ux, uw, ul] of [[bx, 34, '-5'], [bx + 38, 32, '-1'], [bx + 124, 32, '+1'], [bx + 160, 34, '+5'], [bx + 198, 36, 'MAX']] as [number, number, string][]) {
            draw.roundRect(ux, by, uw, 26, 7, 0xfff6e7c4);
            draw.strokeRoundRect(ux, by, uw, 26, 7, 1.2, C_GOLD_DK);
            draw.textCenter(ul, ux + uw * 0.5, by + 6, 11, C_INK, 0);
          }
          draw.textCenter(String(adding), bx + 97, by + 5, 16, C_RED_DK, 0);
        }

        // Tip card
        const tipY = rowY + 76;
        drawCreamCard(PX, tipY, PW, 62, { r: 12 });
        draw.textWrap(
          T('遇到風暴、觸礁先扣一份補給；沒補給就要丟貨。宴請沿岸村民也要用補給，建議留 2～3 格。'),
          PX + 14,
          tipY + 10,
          PW - 28,
          12,
          C_SOFT,
          3,
          0,
        );

        const tot = tradeTotals(sups, 'supply');
        const btnY = SY + SH - 52;
        if (supR && supR.max > 0) {
          drawRedCta(PX + 10, btnY, 178, 42, '補滿', `${supR.max} 格`, { goldStyle: true });
        }
        drawRedCta(PX + 204, btnY, 280, 42, '補給', tot.boxes > 0 ? numFmt(tot.cost) : '', {
          disabled: !tot.boxes || !!tot.over,
          focused: tot.boxes > 0 && !tot.over,
        });
      } else if (mode === 'prices') {
        let curY = SY + 92;
        const news = ask.news ?? [];
        drawCreamCard(PX, curY, PW, news.length ? 30 + Math.min(2, news.length) * 26 : 44, { r: 12 });
        draw.text(T('塘報'), PX + 14, curY + 7, 14, C_INK, 0);
        if (!news.length) {
          draw.text(T('現在沒有生效的消息，停在海上的塘報格會收到一條。'), PX + 56, curY + 8, 12, C_SOFT, 0);
          curY += 50;
        } else {
          for (let i = 0; i < Math.min(2, news.length); i++) {
            const n = news[i];
            draw.textFit(T(`${n.head}：${n.note}`), PX + 14, curY + 28 + i * 24, PW - 90, 12, C_RED_DK, 0, 'left');
            draw.textRight(T(`剩${n.days}天`), PX + PW - 12, curY + 28 + i * 24, 11, C_SOFT, 0);
          }
          curY += 36 + Math.min(2, news.length) * 26;
        }

        const list = ask.buys ?? [];
        const cellW = 242, cellH = 44, gap = 8;
        const maxRows = Math.max(1, Math.floor((SY + SH - 28 - curY) / (cellH + 6)));
        for (let r = 0; r < maxRows; r++) {
          for (let c = 0; c < 2; c++) {
            const idx = (scroll + r) * 2 + c;
            const b = list[idx];
            if (!b) continue;
            const cx = PX + c * (cellW + gap);
            const cy = curY + r * (cellH + 6);
            drawCreamCard(cx, cy, cellW, cellH, { selected: !!b.quest, r: 10 });
            const gp = bank.pic(`${GOODS_DIR}/${b.img}.png`, true);
            if (gp) draw.quad(gp.id, cx + 6, cy + 6, 32, 32);
            draw.textFit(T(`${b.name}${b.quest ? ` [任務${b.quest}]` : ''}`), cx + 42, cy + 5, 130, 13, C_INK, 0, 'left');
            draw.textRight(numFmt(b.price), cx + cellW - 10, cy + 5, 14, C_RED_DK, 0);
            draw.textFit(T(b.own ? '本港特產' : `${b.from}港 · ${b.sea}`), cx + 42, cy + 24, cellW - 50, 11, C_SOFT, 0, 'left');
          }
        }
        draw.textCenter('上下滑動檢視各地行情表', PX + PW * 0.5, SY + SH - 24, 11, C_SOFT, 0);
      } else if (mode === 'checks' && ask.checks) {
        const ch = ask.checks;
        const allOk = ch.items.every(x => x.ok);
        drawCreamCard(PX, SY + 64, PW, 60, { highlight: allOk, r: 14 });
        const passIco = bank.pic(`${UI_DIR}/icon-pass.png`, true);
        if (passIco) draw.quad(passIco.id, PX + 12, SY + 72, 44, 44);
        draw.text(T(ch.head), PX + 64, SY + 73, 17, C_INK, 0);
        draw.textFit(T(ch.sub), PX + 64, SY + 96, 300, 12, C_SOFT, 0, 'left');
        draw.roundRect(PX + PW - 108, SY + 80, 96, 26, 13, allOk ? 0xffdff3d6 : 0xfffde3dc);
        draw.textCenter(T(allOk ? '可以通過' : '還不能通過'), PX + PW - 60, SY + 86, 13, allOk ? C_GREEN : C_RED_DK, 0);

        for (let i = 0; i < ch.items.length; i++) {
          const it = ch.items[i];
          const ry = SY + 136 + i * 68;
          drawCreamCard(PX, ry, PW, 60, { r: 12 });
          draw.text(T(`${it.label} ${it.need}`), PX + 16, ry + 10, 15, C_INK, 0);
          draw.text(T(it.have), PX + 16, ry + 32, 12, C_SOFT, 0);
          draw.roundRect(PX + PW - 106, ry + 16, 92, 28, 14, it.ok ? 0xffdff3d6 : 0xfffde3dc);
          draw.textCenter(T(it.ok ? '✓ 達到' : `✗ ${it.lack}`), PX + PW - 60, ry + 23, 12, it.ok ? C_GREEN : C_RED_DK, 0);
        }
        renderFootActions(PX, PW, SY + SH - 54, footActions, selIdx);
      } else if (mode === 'upgrade') {
        const rows = ask.rows ?? [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const ry = SY + 64 + i * 96;
          drawCreamCard(PX, ry, PW, 88, { selected: i === selIdx, dim: r.max <= 0, r: 14 });
          const ico = r.icon ? bank.pic(`${UI_DIR}/icon-${r.icon}.png`, true) : null;
          if (ico) draw.quad(ico.id, PX + 12, ry + 14, 60, 60);
          const stars = '★'.repeat(r.have) + '☆'.repeat(Math.max(0, 3 - r.have));
          draw.text(T(`${r.name ?? r.key}  ${stars}`), PX + 82, ry + 10, 16, C_INK, 0);
          draw.text(T(`${r.now ?? ''}${r.next ? ` → ${r.next}` : ''}`), PX + 82, ry + 34, 14, C_RED_DK, 0);
          if (r.about) draw.textFit(T(r.about), PX + 82, ry + 56, 280, 11, C_SOFT, 0, 'left');
          if (r.max > 0) {
            draw.textRight(`${numFmt(r.price)} 元`, PX + PW - 16, ry + 12, 14, C_RED_DK, 0);
            drawRedCta(PX + PW - 104, ry + 38, 90, 36, '升級', '', { focused: i === selIdx });
          } else {
            draw.textRight(T(r.off ?? '已滿級'), PX + PW - 16, ry + 34, 13, C_SOFT, 0);
          }
        }
        draw.textCenter('點選「升級」改裝寶船', PX + PW * 0.5, SY + SH - 30, 12, C_SOFT, 0);
      } else if (mode === 'quests') {
        const kindName = (k: string) => (k === 'letter' ? '送信' : k === 'haul' ? '運貨' : k === 'cargo' ? '採購' : '發現物');
        let curY = SY + 62;
        if (mineQuests.length > 0) {
          drawCreamCard(PX, curY, PW, 36, { r: 10 });
          draw.text(T(`手上 ${mineQuests.length}/${maxQuests}`), PX + 12, curY + 10, 12, C_SOFT, 0);
          let cx = PX + 76;
          for (const mq of mineQuests) {
            const txt = `${mq.short ?? mq.title}(${mq.ready ? '可交' : `${mq.days}天`})`;
            const mw = Math.min(132, texts.measure(T(txt), 11, 0, false) + 14);
            draw.roundRect(cx, curY + 6, mw, 24, 12, mq.ready ? 0xffdff3d6 : 0xfff6e7c4);
            draw.textFit(T(txt), cx + 6, curY + 11, mw - 12, 11, mq.ready ? C_GREEN : C_INK, 0, 'center');
            cx += mw + 6;
          }
          curY += 44;
        }
        if (!offerQuests.length) {
          drawCreamCard(PX, curY, PW, 68, { r: 14 });
          draw.textCenter(T('這個行會的委託都接下了。'), PX + PW * 0.5, curY + 25, 15, C_SOFT, 0);
        } else {
          const n = Math.min(3, offerQuests.length);
          const cw = Math.floor((PW - (n - 1) * 8) / n);
          for (let i = 0; i < n; i++) {
            const q = offerQuests[i];
            const cx = PX + i * (cw + 8);
            drawCreamCard(cx, curY, cw, 138, { selected: i === selIdx, highlight: i === selIdx, r: 14 });
            draw.textCenter('★'.repeat(q.star), cx + cw * 0.5, curY + 6, 13, 0xffd28c24, 0);
            const qPic = (q.kind === 'cargo' || q.kind === 'haul') && q.img >= 0
              ? bank.pic(`${GOODS_DIR}/${q.img}.png`, true)
              : bank.pic(`${UI_DIR}/icon-${q.kind === 'letter' ? 'quest' : 'report'}.png`, true);
            if (qPic) draw.quad(qPic.id, cx + (cw - 44) * 0.5, curY + 24, 44, 44);
            draw.roundRect(cx + cw * 0.5 - 26, curY + 72, 52, 18, 9, 0xff3d8fc4);
            draw.textCenter(T(kindName(q.kind)), cx + cw * 0.5, curY + 74, 11, 0xffffffff, 0);
            draw.textFit(T(q.title), cx + 8, curY + 94, cw - 16, 12, C_INK, 0, 'center');
            draw.textCenter(`${numFmt(q.reward)} 元`, cx + cw * 0.5, curY + 114, 13, C_RED_DK, 0);
          }
          const q = offerQuests[selIdx] ?? offerQuests[0];
          const detY = curY + 148;
          drawCreamCard(PX, detY, PW, 112, { r: 14 });
          draw.text(T(`【${kindName(q.kind)}】${q.title}  ${'★'.repeat(q.star)}`), PX + 14, detY + 10, 15, C_INK, 0);
          draw.text(T(`賞金 ${numFmt(q.reward)} 元 · 聲望 +${q.rep} · 期限 ${q.days} 天`), PX + 14, detY + 34, 13, C_RED_DK, 0);
          draw.textWrap(T(`${q.how}${q.off ? `（${q.off}）` : ''}`), PX + 14, detY + 58, PW - 28, 12, C_SOFT, 3, 0);
        }
        const btnY = SY + SH - 52;
        const submitAct = footActions.find(b => b.value === 3 && !b.disabled);
        if (offerQuests.length > 0) {
          drawRedCta(submitAct ? PX + 10 : PX + 112, btnY, submitAct ? 228 : 270, 42, mineQuests.length >= maxQuests ? '換一個接' : '接受任務', '', { focused: true });
        }
        if (submitAct) {
          drawRedCta(PX + 250, btnY, 234, 42, submitAct.label, submitAct.note ?? '', { goldStyle: true });
        }
      } else if (mode === 'finds') {
        const finds = ask.finds ?? [];
        const to = ask.findsTo ?? 'academy';
        const gradeCol: Record<string, number> = { D: 0xff2f9e52, C: 0xff2b7cc9, B: 0xff8a3cc4, A: 0xffd28c14, S: 0xffcc2222 };
        let curY = SY + 62;
        if (to !== 'show') {
          drawCreamCard(PX, curY, PW, 28, { r: 12 });
          draw.text(T(`船上未報告 ${finds.length} / ${ask.findsMax ?? 12} 件`), PX + 14, curY + 6, 13, C_INK, 0);
          draw.textRight(T(`已報告 ${ask.reported ?? 0} 件`), PX + PW - 14, curY + 6, 13, C_SOFT, 0);
          curY += 34;
        } else {
          draw.roundRect(PX + 150, curY, 194, 28, 14, C_RED_DK);
          draw.strokeRoundRect(PX + 150, curY, 194, 28, 14, 2, C_GOLD);
          draw.textCenter(T('★ 新發現！ ★'), PX + 247, curY + 6, 15, 0xfffff3cf, 1);
          curY += 34;
        }
        if (!finds.length) {
          drawCreamCard(PX, curY, PW, 74, { r: 14 });
          draw.textWrap(T('沿岸的村莊停下來宴請村民，就有機會找到發現物。'), PX + 16, curY + 20, PW - 32, 14, C_SOFT, 2, 0);
        } else {
          const cols = finds.length === 1 ? 1 : finds.length === 2 ? 2 : 3;
          const cw = Math.floor((PW - (cols - 1) * 8) / cols);
          for (let i = 0; i < Math.min(6, finds.length); i++) {
            const f = finds[i];
            const cx = PX + (i % cols) * (cw + 8);
            const cy = curY + Math.floor(i / cols) * 102;
            drawCreamCard(cx, cy, cw, 96, { selected: i === selIdx, highlight: i === selIdx, r: 12 });
            draw.roundRect(cx + 6, cy + 6, 22, 20, 6, gradeCol[f.grade] ?? C_RED_DK);
            draw.textCenter(f.grade, cx + 17, cy + 9, 12, 0xffffffff, 1);
            const fp = bank.pic(`${FIND_DIR}/${f.id}.png`, true);
            if (fp) draw.quad(fp.id, cx + (cw - 50) * 0.5, cy + 6, 50, 50);
            draw.textFit(T(f.name), cx + 6, cy + 58, cw - 12, 12, C_INK, 0, 'center');
            draw.textFit(T(`${f.kind} · ${f.region}`), cx + 6, cy + 75, cw - 12, 10, C_SOFT, 0, 'center');
          }
          const f = finds[selIdx] ?? finds[0];
          const detY = SY + SH - 166;
          drawCreamCard(PX, detY, PW, 104, { r: 14 });
          draw.text(T(`[${f.grade}] ${f.name}  (${f.kind} · ${f.region})`), PX + 14, detY + 8, 15, C_INK, 0);
          draw.textWrap(T(f.about), PX + 14, detY + 30, PW - 28, 12, C_SOFT, 3, 0);
          if (to !== 'show') {
            draw.text(
              T(`${to === 'guild' ? '交給行會' : '報告給學院'}：賞金 ${numFmt(f.cash)} 元 · 聲望 +${f.rep}${f.quest ? '  [任務目標！]' : ''}`),
              PX + 14,
              detY + 82,
              12,
              C_RED_DK,
              0,
            );
          }
        }
        const btnY = SY + SH - 52;
        if (to === 'show') {
          drawRedCta(PX + 110, btnY, 274, 42, footActions[0]?.label ?? '收下', '', { focused: true });
        } else if (finds.length > 0) {
          const canAll = finds.length >= 2 && to === 'academy';
          const f = finds[selIdx] ?? finds[0];
          drawRedCta(
            canAll ? PX + 10 : PX + 110,
            btnY,
            canAll ? 246 : 274,
            42,
            to === 'guild' ? '交給行會' : '報告給學院',
            to === 'guild' ? numFmt(f.cash) : `聲望+${f.rep}`,
            { focused: true },
          );
          if (canAll) drawRedCta(PX + 268, btnY, 216, 42, '全部報告', `${finds.length} 件`, { goldStyle: true });
        }
      } else if (mode === 'bank' && bk) {
        syncBankBounds();
        const total = bankTotal0 - bankRepay;
        const dep = total - bankKeep;
        const dc = bankKeep - bk.cash;
        const dd = dep - bk.bank;
        // Two side-by-side summary cards (y=62..156)
        const cw = 242;
        drawCreamCard(PX, SY + 62, cw, 96, { highlight: true, r: 14 });
        draw.text(T('手上的現金'), PX + 14, SY + 70, 12, C_SOFT, 0);
        draw.text(numFmt(bankKeep), PX + 14, SY + 90, 22, C_INK, 0);
        if (dc) draw.textRight(`${dc > 0 ? '+' : '−'}${numFmt(Math.abs(dc))}`, PX + cw - 12, SY + 96, 13, dc > 0 ? C_GREEN : C_RED_DK, 0);
        draw.text(T('買貨用；遇上海盜會被搶'), PX + 14, SY + 132, 11, C_SOFT, 0);

        drawCreamCard(PX + cw + 10, SY + 62, cw, 96, { highlight: true, r: 14 });
        draw.text(T('錢莊存款'), PX + cw + 24, SY + 70, 12, C_SOFT, 0);
        draw.text(numFmt(dep), PX + cw + 24, SY + 90, 22, C_INK, 0);
        if (dd) draw.textRight(`${dd > 0 ? '+' : '−'}${numFmt(Math.abs(dd))}`, PX + PW - 12, SY + 96, 13, dd > 0 ? C_GREEN : C_RED_DK, 0);
        draw.text(T('搶不走；付錢不夠時自動扣'), PX + cw + 24, SY + 132, 11, C_SOFT, 0);

        // Cash/Deposit split card (y=168..272)
        drawCreamCard(PX, SY + 168, PW, 102, { selected: bankRowFocus === 0, r: 14 });
        draw.text(T('手上留多少現金'), PX + 14, SY + 180, 14, C_INK, 0);
        for (const [qx, qw, ql] of [[PX + 216, 82, '全部存入'], [PX + 304, 82, '各一半'], [PX + 392, 88, '全部取出']] as [number, number, string][]) {
          draw.roundRect(qx, SY + 178, qw, 24, 12, 0xfff6e7c4);
          draw.strokeRoundRect(qx, SY + 178, qw, 24, 12, 1.2, C_GOLD_DK);
          draw.textCenter(T(ql), qx + qw * 0.5, SY + 183, 11, C_INK, 0);
        }
        const pct1 = total > 0 ? bankKeep / total : 0;
        draw.roundRect(PX + 124, SY + 220, PW - 248, 12, 6, 0xffecdcba);
        draw.roundRect(PX + 124, SY + 220, Math.max(12, (PW - 248) * pct1), 12, 6, C_RED_HI);
        for (const [bx, bw, bl] of [[PX + 14, 52, '«'], [PX + 72, 44, '−'], [PX + PW - 116, 44, '+'], [PX + PW - 66, 52, '»']] as [number, number, string][]) {
          draw.roundRect(bx, SY + 212, bw, 28, 8, 0xfff6e7c4);
          draw.strokeRoundRect(bx, SY + 212, bw, 28, 8, 1.3, C_GOLD_DK);
          draw.textCenter(bl, bx + bw * 0.5, SY + 218, 14, C_INK, 0);
        }
        draw.text(T('← 全部存進錢莊'), PX + 14, SY + 247, 11, C_SOFT, 0);
        draw.textRight(T('全部帶在身上 →'), PX + PW - 14, SY + 247, 11, C_SOFT, 0);

        // Optional loan repayment card (y=282..392)
        if (bk.loan > 0) {
          const maxRep = Math.min(bk.loan, bankTotal0);
          drawCreamCard(PX, SY + 282, PW, 108, { selected: bankRowFocus === 1, r: 14 });
          draw.text(T('還貸款'), PX + 14, SY + 294, 14, C_INK, 0);
          for (const [qx, qw, ql] of [[PX + 304, 82, '不還'], [PX + 392, 88, '還清']] as [number, number, string][]) {
            draw.roundRect(qx, SY + 292, qw, 24, 12, 0xfff6e7c4);
            draw.strokeRoundRect(qx, SY + 292, qw, 24, 12, 1.2, C_GOLD_DK);
            draw.textCenter(T(ql), qx + qw * 0.5, SY + 297, 11, C_INK, 0);
          }
          draw.text(T(`還欠 ${numFmt(bk.loan)} 元 · ${bk.days > 0 ? `${bk.days} 天後到期` : '今天到期'}`), PX + 14, SY + 320, 12, C_RED_DK, 0);
          const pct2 = maxRep > 0 ? bankRepay / maxRep : 0;
          draw.roundRect(PX + 124, SY + 352, PW - 248, 12, 6, 0xffecdcba);
          if (pct2 > 0) draw.roundRect(PX + 124, SY + 352, Math.max(12, (PW - 248) * pct2), 12, 6, C_GREEN);
          for (const [bx, bw, bl] of [[PX + 14, 52, '«'], [PX + 72, 44, '−'], [PX + PW - 116, 44, '+'], [PX + PW - 66, 52, '»']] as [number, number, string][]) {
            draw.roundRect(bx, SY + 344, bw, 28, 8, 0xfff6e7c4);
            draw.strokeRoundRect(bx, SY + 344, bw, 28, 8, 1.3, C_GOLD_DK);
            draw.textCenter(bl, bx + bw * 0.5, SY + 350, 14, C_INK, 0);
          }
          draw.text(T(`這次還 ${numFmt(bankRepay)} 元`), PX + 14, SY + 374, 11, C_GREEN, 0);
          draw.textRight(T('海上錢莊不放新貸款'), PX + PW - 14, SY + 374, 11, C_SOFT, 0);
        }

        const natural = bk.cash - Math.max(0, bankRepay - bk.bank);
        const moved = bankKeep - natural;
        const what = [bankRepay ? `還款 ${numFmt(bankRepay)}` : '', moved > 0 ? `取出 ${numFmt(moved)}` : moved < 0 ? `存入 ${numFmt(-moved)}` : ''].filter(Boolean).join(' · ');
        drawRedCta(PX + 100, SY + SH - 52, 294, 42, '辦理', what, { disabled: !what, focused: !!what });
      } else if (mode === 'shop' && ask.shop) {
        const sh = ask.shop;
        draw.text(T('貨架（點選看用途）'), PX + 4, SY + 60, 13, C_INK, 0);
        const tw = 76, th = 84, gap = 6;
        for (let i = 0; i < Math.min(12, sh.shelf.length); i++) {
          const it = sh.shelf[i];
          const tx = PX + (i % 6) * (tw + gap);
          const ty = SY + 82 + Math.floor(i / 6) * (th + gap);
          drawCreamCard(tx, ty, tw, th, { selected: selIdx === i, dim: !!it.off, r: 10 });
          if (it.kind === 'card') bank.drawSpriteInBox('Data', 570 + it.id, 0, tx + 10, ty + 4, 56, 46);
          else bank.drawSpriteInBox('Panel', 11, it.id + 1, tx + 14, ty + 6, 48, 44);
          draw.textFit(T(it.name), tx + 4, ty + 51, tw - 8, 10, C_INK, 0, 'center');
          draw.textCenter(`${it.price}點`, tx + tw * 0.5, ty + 66, 11, C_RED_DK, 0);
        }
        draw.text(T('船上的卡片和道具（賣回九折）'), PX + 4, SY + 264, 13, C_INK, 0);
        if (!sh.own.length) {
          draw.text(T('船上還沒有卡片和道具。'), PX + 8, SY + 288, 12, C_SOFT, 0);
        } else {
          for (let i = 0; i < Math.min(12, sh.own.length); i++) {
            const it = sh.own[i];
            const cx = PX + (i % 4) * 122;
            const cy = SY + 286 + Math.floor(i / 4) * 30;
            drawCreamCard(cx, cy, 116, 26, { selected: selIdx === sh.shelf.length + i, r: 8 });
            draw.textFit(T(`${it.name} +${it.price}`), cx + 6, cy + 6, 104, 11, C_INK, 0, 'center');
          }
        }
        // Bottom detail strip
        const detY = SY + SH - 102;
        drawCreamCard(PX, detY, PW, 62, { highlight: true, r: 14 });
        const cur = shopAll[selIdx];
        if (cur) {
          draw.text(T(`${cur.it.name}（${cur.mine ? '船上' : '貨架'}）`), PX + 14, detY + 8, 15, C_INK, 0);
          draw.textWrap(T(cur.it.use), PX + 14, detY + 28, PW - 146, 12, C_SOFT, 2, 0);
          drawRedCta(
            PX + PW - 122,
            detY + 8,
            112,
            46,
            cur.it.off ? cur.it.off : cur.mine ? `賣 +${cur.it.price}` : `換 ${cur.it.price}`,
            '',
            { disabled: !!cur.it.off, goldStyle: cur.mine, focused: !cur.it.off },
          );
        }
      } else {
        // Village / Generic counter with optional banner, mood, note, and buttons
        let curY = SY + 140;
        if (ask.banner) {
          drawCreamCard(PX, curY, PW, 74, { highlight: true, r: 16 });
          draw.textCenter(T(ask.banner.title), PX + PW * 0.5, curY + 14, 18, C_RED_DK, 0);
          draw.textCenter(T(ask.banner.sub), PX + PW * 0.5, curY + 42, 13, C_SOFT, 0);
          curY += 86;
        }
        if (ask.note || ask.mood) {
          drawCreamCard(PX, curY, PW, 64, { r: 14 });
          const noteStr = `${ask.note ?? ''}${ask.mood ? `${ask.note ? ' · ' : ''}村民態度：${ask.mood[0]}` : ''}`;
          draw.textWrap(T(noteStr), PX + 16, curY + 14, PW - 32, 14, C_INK, 3, 0);
        }
        renderFootActions(PX, PW, SY + SH - 54, footActions, selIdx);
      }

      // Done popup modal over the scene
      if (mode === 'done' && ask.done) {
        draw.rect(SX, SY, SW, SH, argb(145, 20, 12, 4));
        const dw = 420, dh = 148 + ask.done.lines.length * 24;
        const dx = Math.round((SCREEN_W - dw) * 0.5);
        const dy = Math.round((SCREEN_H - dh) * 0.5);
        drawCreamCard(dx, dy, dw, dh, { highlight: true, r: 20 });
        draw.strokeRoundRect(dx, dy, dw, dh, 20, 3, ask.done.bad ? C_RED_DK : C_GOLD);
        draw.textCenter(T(ask.done.title), dx + dw * 0.5, dy + 22, 20, ask.done.bad ? C_RED_DK : C_INK, 0);
        for (let i = 0; i < ask.done.lines.length; i++) {
          draw.textCenter(T(ask.done.lines[i]), dx + dw * 0.5, dy + 58 + i * 24, 14, C_SOFT, 0);
        }
        drawRedCta(dx + dw * 0.5 - 88, dy + dh - 56, 176, 40, '好', '', { focused: true });
      }

      // Guild quest sub-picker overlay
      if (questPickMode) {
        draw.rect(SX, SY, SW, SH, argb(150, 20, 12, 4));
        const cw = 420, ch = 104 + mineQuests.length * 54;
        const cx = Math.round((SCREEN_W - cw) * 0.5);
        const cy = Math.round((SCREEN_H - ch) * 0.5);
        drawCreamCard(cx, cy, cw, ch, { highlight: true, r: 18 });
        draw.strokeRoundRect(cx, cy, cw, ch, 18, 2.5, C_GOLD);
        draw.textCenter(T(questPickMode.kind === 'submit' ? '提交哪一個任務？' : '換掉哪一個任務？'), cx + cw * 0.5, cy + 16, 17, C_RED_DK, 0);
        for (let i = 0; i < mineQuests.length; i++) {
          const mq = mineQuests[i];
          const ry = cy + 48 + i * 52;
          drawCreamCard(cx + 18, ry, cw - 36, 46, { selected: i === questPickSel, highlight: !!mq.ready, r: 12 });
          draw.textFit(T(mq.title), cx + 30, ry + 6, cw - 64, 14, C_INK, 0, 'left');
          const sub = questPickMode.kind === 'submit' ? `${mq.progress ?? ''} · 剩 ${mq.days} 天` : `放棄此任務，聲望 -${mq.rep}`;
          draw.textFit(T(sub), cx + 30, ry + 26, cw - 64, 11, mq.ready ? C_GREEN : C_SOFT, 0, 'left');
        }
        drawRedCta(cx + cw * 0.5 - 64, cy + ch - 44, 128, 32, '取消', '', { goldStyle: true });
      }
    },
  };
}

function renderFootActions(
  px: number,
  pw: number,
  btnY: number,
  actions: NonNullable<SsDeskAsk['actions']>,
  selIdx: number,
) {
  const n = actions.length;
  if (!n) return;
  const bw = n === 1 ? 260 : Math.min(220, Math.floor((pw - (n - 1) * 10) / n));
  const startX = px + Math.round((pw - (n * bw + (n - 1) * 10)) * 0.5);
  for (let i = 0; i < n; i++) {
    const b = actions[i];
    drawRedCta(startX + i * (bw + 10), btnY, bw, 42, b.label, b.note ?? '', {
      disabled: !!b.disabled,
      goldStyle: b.value === 0 || !!b.soft,
      focused: i === selIdx,
    });
  }
}

// ===========================================================================
// 3. 揚帆出海 Departure Cutscene & Card (ss-sail) — 1:1 Android 1.4.2
// ===========================================================================
export function createSsSailModal(
  game: Game,
  data: Record<string, unknown>,
  actorId: number,
  resolve: () => void,
): ModalView {
  const price = Number(data.price ?? 0);
  const funds = Number(data.funds ?? 0);
  const deposit = Number(data.deposit ?? 0);
  const points = Number(data.points ?? 0);
  const gift = Number(data.gift ?? 0);
  const first = Boolean(data.first);
  const day = Number(data.day ?? game.daysElapsed);
  const name = game.name(actorId >= 0 ? actorId : 0);

  let phase: 'film' | 'card' = first ? 'film' : 'card';
  let elapsed = 0;

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(dtMs) {
      elapsed += dtMs;
      if (phase === 'film') {
        if (elapsed >= 2200 || input.confirm || input.cancel || input.hitTap(0, 0, SCREEN_W, SCREEN_H)) {
          input.consumeTap();
          audio.ui('yes');
          phase = 'card';
        }
        return;
      }
      if (input.confirm || input.cancel || input.hitTap(SCREEN_W * 0.5 - 120, 384, 240, 44)) {
        input.consumeTap();
        audio.ui('yes');
        resolve();
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff0b1420);
      const pic = bank.pic(phase === 'film' ? INTRO_PIC : `${BG_DIR}/port-NJ.jpg`, true) ?? bank.pic(INTRO_PIC, true);
      if (pic && pic.w > 0 && pic.h > 0) {
        const u = Math.min(1, elapsed / 3200);
        const sc = (1.03 + 0.06 * u) * Math.max(SCREEN_W / pic.w, SCREEN_H / pic.h);
        const dw = pic.w * sc;
        const dh = pic.h * sc;
        const ox = (SCREEN_W - dw) * (0.55 - 0.1 * u);
        const oy = (SCREEN_H - dh) * 0.18;
        draw.quad(pic.id, ox, oy, dw, dh);
      }

      if (phase === 'film') {
        draw.rect(0, 0, SCREEN_W, 44, 0xff000000);
        draw.rect(0, SCREEN_H - 44, SCREEN_W, 44, 0xff000000);
        draw.gradRectV(0, SCREEN_H - 170, SCREEN_W, 126, argb(0, 0, 0, 0), argb(175, 0, 0, 0));
        draw.textCenter(T(`第 ${Math.max(1, day)} 天，${name}的海船下水了。`), SCREEN_W * 0.5, SCREEN_H - 118, 22, 0xffffffff, 2);
        draw.textCenter(T('升起紅帆，辭別南京城。'), SCREEN_W * 0.5, SCREEN_H - 86, 22, 0xfffff3cf, 2);
        draw.roundRect(SCREEN_W - 104, 56, 86, 28, 14, argb(140, 0, 0, 0));
        draw.strokeRoundRect(SCREEN_W - 104, 56, 86, 28, 14, 1.5, argb(180, 255, 255, 255));
        draw.textCenter(T('跳過 ›'), SCREEN_W - 61, 62, 14, 0xffffffff, 0);
        return;
      }

      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(95, 10, 20, 35));
      const cw = 620, ch = 336;
      const cx = Math.round((SCREEN_W - cw) * 0.5);
      const cy = Math.round((SCREEN_H - ch) * 0.5);
      drawCreamCard(cx, cy, cw, ch, { r: 22 });
      draw.strokeRoundRect(cx, cy, cw, ch, 22, 3, C_GOLD);
      draw.textCenter(T('揚帆出海'), cx + cw * 0.5, cy + 20, 34, C_RED_DK, 0);
      draw.textCenter(T(`${name}的海船從南京龍江關啟航`), cx + cw * 0.5, cy + 68, 16, C_SOFT, 0);

      const facts: { label: string; val: string; unit: string; main?: boolean }[] = [
        { label: '船價', val: numFmt(price), unit: '元' },
        { label: '帶上船的現金', val: numFmt(funds), unit: '元', main: true },
        { label: '存款', val: numFmt(deposit), unit: '元', main: true },
      ];
      if (points > 0) facts.push({ label: '折回點券', val: numFmt(points), unit: '點' });
      const fw = Math.floor((cw - 48 - (facts.length - 1) * 10) / facts.length);
      for (let i = 0; i < facts.length; i++) {
        const f = facts[i];
        const fx = cx + 24 + i * (fw + 10);
        drawCreamCard(fx, cy + 104, fw, 74, { highlight: f.main, r: 14 });
        draw.textCenter(T(f.label), fx + fw * 0.5, cy + 114, 12, C_SOFT, 0);
        draw.textFit(`${f.val} ${T(f.unit)}`, fx + 6, cy + 138, fw - 12, 18, f.main ? C_RED_DK : C_INK, 0, 'center');
      }
      if (gift > 0) {
        draw.textCenter(T(`朝廷補了 ${numFmt(gift)} 元盤纏`), cx + cw * 0.5, cy + 194, 14, C_RED_DK, 0);
      }
      draw.textCenter(T('出海跑商，一路闖關，第一個繞回南京的人贏。'), cx + cw * 0.5, cy + (gift > 0 ? 220 : 204), 14, C_SOFT, 0);
      drawRedCta(cx + cw * 0.5 - 120, cy + ch - 62, 240, 44, '出發', '', { focused: true });
    },
  };
}


// ===========================================================================
// 4. Shengshi Sea Figures, Sea PlayerPanel, Sea Chart & Sea Info Ledger
// ===========================================================================
export interface SeaPanelData {
  tabs: readonly [string, string, string, string];
  rows: { label: string; value: string; icon: string }[][];
}

interface SeaGoodRow { name: string; img: number; n: number; avg: number; cost: number; cls: string; region: string }
interface SeaFindRow { id: number; name: string; grade: string; kind: string; region: string; about: string; state: '船上' | '已報學院' | '已報行會' }
interface SeaVillageRow { id: number; name: string; region: string; kind?: SsVillageKind; lv: number; sealed: number }
interface SeaFigures {
  cash: number; bank: number; loan: number; wealth: number; points: number;
  rep: number; used: number; hold: number; supplies: number; boxes: number; kinds: number; deck: number;
  ports: number; portsAll: number; far: boolean;
  goods: SeaGoodRow[]; finds: SeaFindRow[]; villages: SeaVillageRow[];
  quests: { title: string; ready: boolean; days: number }[]; questsMax: number;
  levels: Record<SsUpgrade, number>;
  held: number;
}

function readSeaFigures(sea: ShengshiSeaRules, g: Game, p: Player): SeaFigures {
  const ship = sea.ship(p);
  const goods: SeaGoodRow[] = Object.entries(ship.cargo)
    .filter(([, n]) => n > 0)
    .map(([name, n]) => {
      const idx = SS_GOODS.findIndex(x => x.name === name);
      const x = SS_GOODS[idx];
      const cost = Math.round(ship.paid[name] ?? 0);
      return { name, img: idx, n, avg: Math.round(cost / Math.max(1, n)), cost, cls: x?.cls ?? '', region: x?.region ?? '' };
    })
    .sort((a, b) => b.cost - a.cost);
  const mkFind = (id: number, state: SeaFindRow['state']): SeaFindRow => {
    const d = SS_DISCOVERIES[id];
    return { id, name: d?.name ?? `#${id}`, grade: d?.grade ?? 'C', kind: d?.kind ?? '', region: d?.region ?? '', about: d?.about ?? '', state };
  };
  const finds: SeaFindRow[] = [
    ...ship.finds.map(id => mkFind(id, '船上')),
    ...ship.reported.map(r => mkFind(r.id, r.to === 'academy' ? '已報學院' : '已報行會')),
  ];
  const villages: SeaVillageRow[] = Object.entries(sea.s.villages)
    .filter(([, v]) => v.owner === p.id)
    .map(([k, v]) => {
      const id = Number(k);
      const d = SS_DISCOVERIES[id];
      return { id, name: d?.name ?? '', region: d?.region ?? '', kind: v.kind, lv: v.kind ? (v.lv ?? 1) : 0, sealed: v.kind ? sea.sealedDays(id) : 0 };
    });
  return {
    cash: p.cash, bank: p.bank, loan: p.loan, wealth: g.wealth(p), points: p.points,
    rep: ship.rep, used: sea.used(ship), hold: ship.hold, supplies: ship.supplies,
    boxes: goods.reduce((a, x) => a + x.n, 0), kinds: goods.length, deck: ship.deck.length,
    ports: ship.ports.length, portsAll: Object.keys(SS_PORTS).length, far: ship.ports.includes(SS_FAR_PORT),
    goods, finds, villages,
    quests: ship.quests.map((q: SsQuest) => ({
      title: sea.questTitle(q),
      ready: !sea.questLacks(p, q),
      days: Math.max(0, q.due - g.daysElapsed),
    })),
    questsMax: SS_QUESTS_MAX,
    levels: { hold: ship.holdLv, sail: ship.sail, mazu: ship.mazu },
    held: ship.held ?? 0,
  };
}

/** Zero-alloc scalar memoization cache for 60Hz right-sidebar sea panel (Map 112). */
let _seaPanelInit = false;
let _spPid = -1, _spCash = 0, _spBank = 0, _spWealth = 0, _spRep = 0, _spUsed = 0;
let _spHold = 0, _spSup = 0, _spKinds = 0, _spBoxes = 0, _spVil = 0, _spFinds = 0;
let _spPts = 0, _spLoan = 0, _spQuests = 0;
const _seaPanelData: SeaPanelData = {
  tabs: ['資金', '船況', '收穫', '其他'],
  rows: [
    [
      { label: '現　金', value: '$0', icon: `${UI_DIR}/icon-cash.png` },
      { label: '存　款', value: '$0', icon: `${UI_DIR}/icon-bank.png` },
      { label: '總資產', value: '$0', icon: `${UI_DIR}/icon-wealth.png` },
    ],
    [
      { label: '聲　望', value: '0', icon: `${UI_DIR}/icon-rep.png` },
      { label: '貨　倉', value: '0 / 0', icon: `${UI_DIR}/icon-hold.png` },
      { label: '補　給', value: '0 份', icon: `${UI_DIR}/icon-supply.png` },
    ],
    [
      { label: '特　產', value: '0種0箱', icon: `${UI_DIR}/icon-kinds.png` },
      { label: '村　莊', value: '0 座', icon: `${UI_DIR}/icon-village.png` },
      { label: '發現物', value: '0 件', icon: `${UI_DIR}/icon-report.png` },
    ],
    [
      { label: '點　券', value: '0', icon: `${UI_DIR}/icon-points.png` },
      { label: '貸　款', value: '$0', icon: `${UI_DIR}/icon-loan.png` },
      { label: '任　務', value: `0 / ${SS_QUESTS_MAX}`, icon: `${UI_DIR}/icon-quest.png` },
    ],
  ],
};

/** Exact upstream sea-info.ts seaPanel(): 4 sea tabs (資金 / 船況 / 收穫 / 其他) for the right PlayerPanel. */
export function getSeaPanelData(sea: ShengshiSeaRules, g: Game, p: Player): SeaPanelData {
  const ship = sea.ship(p);
  let kinds = 0;
  let boxes = 0;
  const cargo = ship.cargo;
  for (const k in cargo) {
    const n = cargo[k];
    if (n > 0) {
      kinds++;
      boxes += n;
    }
  }
  let vCount = 0;
  const vils = sea.s.villages;
  for (const k in vils) {
    if (vils[k].owner === p.id) vCount++;
  }
  const cash = p.cash;
  const bank = p.bank;
  const wealth = g.wealth(p);
  const rep = ship.rep;
  const used = sea.used(ship);
  const hold = ship.hold;
  const supplies = ship.supplies;
  const findsCount = ship.finds.length + ship.reported.length;
  const points = p.points;
  const loan = p.loan;
  const questsCount = ship.quests.length;

  if (
    _seaPanelInit &&
    _spPid === p.id &&
    _spCash === cash &&
    _spBank === bank &&
    _spWealth === wealth &&
    _spRep === rep &&
    _spUsed === used &&
    _spHold === hold &&
    _spSup === supplies &&
    _spKinds === kinds &&
    _spBoxes === boxes &&
    _spVil === vCount &&
    _spFinds === findsCount &&
    _spPts === points &&
    _spLoan === loan &&
    _spQuests === questsCount
  ) {
    return _seaPanelData;
  }

  const r = _seaPanelData.rows;
  if (!_seaPanelInit || _spCash !== cash) r[0][0].value = `$${numFmt(cash)}`;
  if (!_seaPanelInit || _spBank !== bank) r[0][1].value = `$${numFmt(bank)}`;
  if (!_seaPanelInit || _spWealth !== wealth) r[0][2].value = `$${numFmt(wealth)}`;
  if (!_seaPanelInit || _spRep !== rep) r[1][0].value = String(rep);
  if (!_seaPanelInit || _spUsed !== used || _spHold !== hold) r[1][1].value = `${used} / ${hold}`;
  if (!_seaPanelInit || _spSup !== supplies) r[1][2].value = `${supplies} 份`;
  if (!_seaPanelInit || _spKinds !== kinds || _spBoxes !== boxes) r[2][0].value = `${kinds}種${boxes}箱`;
  if (!_seaPanelInit || _spVil !== vCount) r[2][1].value = `${vCount} 座`;
  if (!_seaPanelInit || _spFinds !== findsCount) r[2][2].value = `${findsCount} 件`;
  if (!_seaPanelInit || _spPts !== points) r[3][0].value = String(points);
  if (!_seaPanelInit || _spLoan !== loan) r[3][1].value = `$${numFmt(loan)}`;
  if (!_seaPanelInit || _spQuests !== questsCount) r[3][2].value = `${questsCount} / ${SS_QUESTS_MAX}`;

  _seaPanelInit = true;
  _spPid = p.id;
  _spCash = cash;
  _spBank = bank;
  _spWealth = wealth;
  _spRep = rep;
  _spUsed = used;
  _spHold = hold;
  _spSup = supplies;
  _spKinds = kinds;
  _spBoxes = boxes;
  _spVil = vCount;
  _spFinds = findsCount;
  _spPts = points;
  _spLoan = loan;
  _spQuests = questsCount;
  return _seaPanelData;
}

/**
 * 1:1 Android 1.4.2 Shengshi Zoomable / Pannable Clickable Sea Chart (sea-chart.ts).
 * Displays ocean chart under clouds, unlocked ports & gates, village ownership squares,
 * dotted navigation route to selected/target port, circular ship portraits, and 設為目的港 / 取消導航.
 */
export function createSeaChartModal(
  game: Game,
  sea: ShengshiSeaRules,
  meId: number,
  canSetNav: boolean,
  onPickNav: (toCode: string) => void,
  onPanBoard: (wx: number, wy: number) => void,
  onClose: () => void,
  seaWorldSize = 4096,
): ModalView {
  const MAP = seaWorldSize > 0 ? seaWorldSize : worldSize(game.board);
  const SIZE = 446;
  const CX0 = 26, CY0 = 60;
  const K0 = SIZE / MAP;
  const me = meId >= 0 ? game.players[meId] : undefined;
  const ship = me ? sea.ship(me) : undefined;
  const rawMarks = sea.chartMarks(me).map(m => {
    const n = game.node(m.node);
    return { ...m, x: n?.x ?? 0, y: n?.y ?? 0 };
  }).filter(m => m.x || m.y);

  let z = 1.0;
  let cx = MAP * 0.5;
  let cy = MAP * 0.5;
  let selIdx = rawMarks.findIndex(m => m.kind === 'port' && m.code === ship?.nav);
  let dragLast: { x: number; y: number } | null = null;
  let dragMoved = 0;

  const clampCam = () => {
    const half = (MAP * 0.5) / z;
    cx = Math.max(half, Math.min(MAP - half, cx));
    cy = Math.max(half, Math.min(MAP - half, cy));
  };
  const worldToChart = (wx: number, wy: number): [number, number] => [
    CX0 + SIZE * 0.5 + (wx - cx) * K0 * z,
    CY0 + SIZE * 0.5 + (wy - cy) * K0 * z,
  ];
  const zoomBy = (mul: number) => {
    z = Math.max(1.0, Math.min(4.8, z * mul));
    clampCam();
    audio.ui('click');
  };

  const RIGHT_X = CX0 + SIZE + 18;
  const RIGHT_W = SCREEN_W - RIGHT_X - 24;

  return {
    blocksBoard: true,
    update(dtMs) {
      // L/R zoom, D-pad/stick pan or cycle ports
      if (input.pressed & BTN.R) zoomBy(1.45);
      if (input.pressed & BTN.L) zoomBy(1 / 1.45);
      const panSpd = (MAP * 0.45 / z) * (dtMs / 1000);
      if (Math.abs(input.lx) > 0.18 || Math.abs(input.ly) > 0.18) {
        cx += input.lx * panSpd;
        cy += input.ly * panSpd;
        clampCam();
      }
      if (input.dirX !== 0 || input.dirY !== 0) {
        if (rawMarks.length > 0) {
          const step = input.dirX !== 0 ? input.dirX : input.dirY;
          selIdx = selIdx < 0 ? 0 : (selIdx + step + rawMarks.length) % rawMarks.length;
          const m = rawMarks[selIdx];
          if (m && z > 1.2) { cx = m.x; cy = m.y; clampCam(); }
          audio.ui('hover');
        }
      }

      // Touch drag to pan chart
      if (input.touchDown && input.touchX >= CX0 && input.touchX <= CX0 + SIZE && input.touchY >= CY0 && input.touchY <= CY0 + SIZE) {
        if (dragLast) {
          const dx = input.touchX - dragLast.x;
          const dy = input.touchY - dragLast.y;
          dragMoved += Math.abs(dx) + Math.abs(dy);
          if (dragMoved > 6 && z > 1.01) {
            cx -= dx / (K0 * z);
            cy -= dy / (K0 * z);
            clampCam();
          }
        }
        dragLast = { x: input.touchX, y: input.touchY };
      } else {
        dragLast = null;
        dragMoved = 0;
      }

      // Zoom ＋ / － buttons on chart top-right
      if (input.hitTap(CX0 + SIZE - 42, CY0 + 10, 34, 34)) { input.consumeTap(); zoomBy(1.55); return; }
      if (input.hitTap(CX0 + SIZE - 42, CY0 + 50, 34, 34)) { input.consumeTap(); zoomBy(1 / 1.55); return; }

      // Tap inside chart -> select nearest port/gate
      if (input.hitTap(CX0, CY0, SIZE, SIZE) && dragMoved < 10) {
        const tx = input.tapX, ty = input.tapY;
        input.consumeTap();
        let best = -1, bestD = 26 * 26;
        for (let i = 0; i < rawMarks.length; i++) {
          const [mx, my] = worldToChart(rawMarks[i].x, rawMarks[i].y);
          const d2 = (mx - tx) * (mx - tx) + (my - ty) * (my - ty);
          if (d2 < bestD) { bestD = d2; best = i; }
        }
        if (best >= 0) {
          selIdx = best;
          audio.ui('click');
        }
        return;
      }

      const sel = selIdx >= 0 ? rawMarks[selIdx] : null;
      const nav = ship?.nav ?? '';
      const canAct = !!me && canSetNav && ((sel && sel.kind === 'port' && sel.code !== nav && !sea.navOff(me, sel.code)) || (!!nav && (!sel || sel.code === nav)));

      // Action buttons on right panel
      const actY = CY0 + SIZE - 144;
      if (canAct && (input.confirm || input.hitTap(RIGHT_X + 18, actY, RIGHT_W - 36, 42))) {
        input.consumeTap();
        const to = sel && sel.kind === 'port' && sel.code !== nav ? sel.code : '';
        audio.ui('yes');
        onPickNav(to);
        onClose();
        return;
      }
      if (sel && input.hitTap(RIGHT_X + 18, actY + 50, RIGHT_W - 36, 38)) {
        input.consumeTap();
        audio.ui('click');
        onPanBoard(sel.x, sel.y);
        onClose();
        return;
      }
      if (input.cancel || input.hitTap(RIGHT_X + 18, actY + 96, RIGHT_W - 36, 38) || input.hitTap(SCREEN_W - 70, 12, 54, 32)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
      }
    },

    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(190, 8, 22, 42));
      draw.msgBox(12, 12, SCREEN_W - 24, SCREEN_H - 22, { radius: 20, purpleRing: true, jewels: true, dashed: false });
      draw.ribbon(SCREEN_W * 0.5, 16, 220, 36, T('航海海圖'));

      // Chart viewport clipped to CX0, CY0, SIZE, SIZE
      draw.roundRect(CX0 - 3, CY0 - 3, SIZE + 6, SIZE + 6, 10, 0xffffffff);
      draw.pushClip(CX0, CY0, SIZE, SIZE);
      draw.rect(CX0, CY0, SIZE, SIZE, 0xff164a78);

      const preview = bank.pic('grounds/113/preview.jpg', true);
      if (preview && preview.w > 0) {
        const [gx0, gy0] = worldToChart(0, 0);
        const [gx1, gy1] = worldToChart(MAP, MAP);
        draw.quad(preview.id, gx0, gy0, gx1 - gx0, gy1 - gy0);
      }

      // Occupied village colored plots
      for (const f of game.board.facilities) {
        const who = game.players[(f.heldBy || f.owner || 0) - 1];
        if (!who) continue;
        const [vx, vy] = worldToChart(f.x, f.y);
        const sz = Math.max(4, 54 * K0 * z);
        const col = rgb(CHARACTERS[who.character]?.color ?? 0xf6c453, 220);
        draw.rect(vx - sz * 0.5, vy - sz * 0.5, sz, sz, col);
        draw.outlineRect(vx - sz * 0.5, vy - sz * 0.5, sz, sz, 1.2, 0xffffffff);
      }

      // Dotted navigation route from ship to selected or active nav port
      const sel = selIdx >= 0 ? rawMarks[selIdx] : null;
      const nav = ship?.nav ?? '';
      const routeTo = sel?.kind === 'port' && sel.code !== nav ? sel.code : nav;
      const way = me && routeTo ? sea.navWay(me, me.node, routeTo) : undefined;
      if (me && way && way.nodes.length > 0) {
        const pts: [number, number][] = [];
        for (const nid of [me.node, ...way.nodes]) {
          const n = game.node(nid);
          if (n) pts.push(worldToChart(n.x, n.y));
        }
        const routeCol = routeTo === nav ? 0xfffff36b : 0xffffffff;
        for (let i = 0; i + 1 < pts.length; i++) {
          draw.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 4.5, argb(145, 60, 20, 0));
          draw.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 2.2, routeCol);
        }
      }

      // Unlocked ports & gates
      const showAllNames = z >= 1.75;
      for (let i = 0; i < rawMarks.length; i++) {
        const m = rawMarks[i];
        const [mx, my] = worldToChart(m.x, m.y);
        if (mx < CX0 - 16 || mx > CX0 + SIZE + 16 || my < CY0 - 16 || my > CY0 + SIZE + 16) continue;
        const isDest = m.kind === 'port' && m.code === nav;
        const isSel = i === selIdx;
        if (m.kind === 'gate') {
          const r = 6;
          draw.fillPoly4(mx, my - r, mx + r, my, mx, my + r, mx - r, my, m.shut ? 0xff6b6258 : 0xfff5c33b);
          draw.strokeEllipse(mx, my, r, r, 1.3, m.shut ? 0xff2b2521 : 0xff7a4a00, 8);
        } else {
          const been = !!ship?.ports.includes(m.code);
          const r = isDest ? 6.5 : 4.8;
          draw.circle(mx, my, r, isDest ? 0xff2dbb48 : been ? 0xffe0452f : 0xffffffff);
          draw.strokeEllipse(mx, my, r, r, 1.8, isDest ? 0xff0d5c1f : 0xff8f1d12, 14);
        }
        if (isSel) {
          draw.strokeEllipse(mx, my, 10.5, 10.5, 2.4, 0xfffff36b, 18);
        }
        if (showAllNames || isDest || isSel) {
          const label = m.kind === 'port' ? m.name : `${m.name}${m.shut ? '(鎖)' : ''}`;
          const tx = Math.min(CX0 + SIZE - 62, Math.max(CX0 + 4, mx + 9));
          draw.text(T(label), tx, my - 7, 12, m.kind === 'gate' ? 0xffffe9a8 : isDest ? 0xff9dffb0 : 0xffffffff, 2);
        }
      }

      // Player circular portraits on sea chart
      for (const p of game.players) {
        if (!p.placed || p.bankrupt) continue;
        const n = game.node(p.node);
        if (!n) continue;
        const [px, py] = worldToChart(n.x, n.y);
        const r = p === me ? 10 : 8;
        const col = rgb(CHARACTERS[p.character]?.color ?? 0x4b95f5, 255);
        draw.circlePortrait(p.character, px, py, r, p === me ? 0xffffffff : col, col);
      }
      draw.popClip();

      // Zoom ＋ / － buttons
      for (const [by, lbl] of [[CY0 + 10, '＋'], [CY0 + 50, '－']] as [number, string][]) {
        drawCreamCard(CX0 + SIZE - 42, by, 34, 34, { r: 8 });
        draw.textCenter(lbl, CX0 + SIZE - 25, by + 7, 18, C_INK, 0);
      }
      draw.roundRect(CX0 + 10, CY0 + SIZE - 28, 76, 20, 10, argb(175, 10, 24, 48));
      draw.textCenter(`${z.toFixed(1)}×`, CX0 + 48, CY0 + SIZE - 25, 11, 0xffffffff, 0);

      // Right info & navigation control card
      drawCreamCard(RIGHT_X, CY0, RIGHT_W, SIZE, { r: 16 });
      const stepsTo = (code: string) => (me ? sea.navWay(me, me.node, code)?.steps : undefined);
      let head = '點選海圖上的港口';
      let sub = '按 ＋/－ 或 L/R 放大縮放海圖，放大後會顯示所有已解鎖港口名稱；未解鎖海域不顯示標誌。';
      let ctaLabel = '';
      let ctaGold = false;
      let ctaDisabled = false;
      if (sel?.kind === 'gate') {
        head = sel.name;
        sub = sel.shut ? '還沒解鎖：到關口辦妥通關文書才能通過此海域。' : '關口已經解鎖，可以自由通過。';
      } else if (sel && sel.code !== nav) {
        const st = stepsTo(sel.code);
        const why = me ? sea.navOff(me, sel.code) : '';
        const goods = (sea.goods[sel.code] ?? []).join('、') || '無特產';
        const qHint = me ? sea.questPort(me, sel.code) : '';
        head = `${sel.name}港 · ${sel.region}`;
        sub = `特產：${goods}\n${why || (st ? `航程距離：還有 ${st} 格` : '就在附近')}${qHint ? `\n★ ${qHint}` : ''}`;
        if (me) {
          ctaLabel = why ? '暫無法前往' : canSetNav ? '設為目的港' : '輪到你時可設定';
          ctaDisabled = !!why || !canSetNav;
        }
      } else if (nav) {
        const st = stepsTo(nav);
        head = `目前目的港：${sea.stationName(sea.at.get(nav)?.[0] ?? 0)}港`;
        sub = `${st ? `航程距離：還有 ${st} 格\n` : ''}海船會沿著黃色虛線自動導航前往此港口。`;
        ctaLabel = canSetNav ? '取消導航' : '輪到你時可取消';
        ctaGold = true;
        ctaDisabled = !canSetNav;
      }

      draw.roundRect(RIGHT_X + 14, CY0 + 14, RIGHT_W - 28, 34, 12, C_RED_DK);
      draw.textFit(T(head), RIGHT_X + 24, CY0 + 21, RIGHT_W - 48, 16, 0xfffff3cf, 1, 'center');
      draw.textWrap(T(sub), RIGHT_X + 18, CY0 + 62, RIGHT_W - 36, 13, C_INK, 7, 0);

      // Legend
      const legY = CY0 + 206;
      draw.roundRect(RIGHT_X + 14, legY, RIGHT_W - 28, 80, 10, 0xfff6e7c4);
      draw.text(T('圖例說明'), RIGHT_X + 24, legY + 7, 12, C_SOFT, 0);
      draw.circle(RIGHT_X + 30, legY + 34, 5, 0xff2dbb48);
      draw.text(T('目前目的港'), RIGHT_X + 42, legY + 27, 12, C_INK, 0);
      draw.circle(RIGHT_X + 150, legY + 34, 5, 0xffe0452f);
      draw.text(T('已造訪港口'), RIGHT_X + 162, legY + 27, 12, C_INK, 0);
      draw.circle(RIGHT_X + 30, legY + 58, 5, 0xffffffff);
      draw.strokeEllipse(RIGHT_X + 30, legY + 58, 5, 5, 1.5, 0xff8f1d12, 12);
      draw.text(T('未造訪港口'), RIGHT_X + 42, legY + 51, 12, C_INK, 0);
      draw.fillPoly4(RIGHT_X + 150, legY + 52, RIGHT_X + 156, legY + 58, RIGHT_X + 150, legY + 64, RIGHT_X + 144, legY + 58, 0xfff5c33b);
      draw.text(T('海關關口'), RIGHT_X + 162, legY + 51, 12, C_INK, 0);

      const actY = CY0 + SIZE - 144;
      if (ctaLabel) {
        drawRedCta(RIGHT_X + 18, actY, RIGHT_W - 36, 42, ctaLabel, '', { goldStyle: ctaGold, disabled: ctaDisabled, focused: !ctaDisabled });
      }
      if (sel) {
        drawRedCta(RIGHT_X + 18, actY + 50, RIGHT_W - 36, 38, '在海面檢視此處', '', { goldStyle: true });
      }
      drawRedCta(RIGHT_X + 18, actY + 96, RIGHT_W - 36, 38, '關閉海圖', '', { goldStyle: true });
    },
  };
}

/**
 * 1:1 Android 1.4.2 Shengshi Sea Info Ledger (sea-info.ts):
 * Cream-red-gold multi-player sheet with 4 pages: 總覽 / 貨艙 / 發現物 / 村莊.
 */
export function createSeaInfoModal(
  game: Game,
  sea: ShengshiSeaRules,
  onClose: () => void,
  initWho?: number,
): ModalView {
  let who = initWho ?? (game.isPlayerId(game.current) ? game.current : Math.max(0, game.players.findIndex(q => q.human)));
  let page = 0; // 0=總覽, 1=貨艙, 2=發現物, 3=村莊
  let scroll = 0;
  let tipIdx = 0;
  const PAGES = ['總覽', '貨艙', '發現物', '村莊'] as const;
  const LV = ['未升級', '1 級', '2 級', '3 級'] as const;

  const X = 24, Y = 16, W = 912, H = 512;

  return {
    blocksBoard: true,
    update() {
      if (input.pressed & BTN.L) {
        who = (who - 1 + game.players.length) % game.players.length;
        scroll = 0; tipIdx = 0;
        audio.ui('hover');
      }
      if (input.pressed & BTN.R) {
        who = (who + 1) % game.players.length;
        scroll = 0; tipIdx = 0;
        audio.ui('hover');
      }
      if (input.dirX !== 0) {
        page = (page + input.dirX + 4) % 4;
        scroll = 0; tipIdx = 0;
        audio.ui('click');
      }
      if (input.dirY !== 0) {
        scroll = Math.max(0, scroll + input.dirY);
        audio.ui('hover');
      }
      // Player tabs hit
      const nPl = game.players.length;
      const tabW = Math.min(180, Math.floor((W - 44 - (nPl - 1) * 6) / Math.max(1, nPl)));
      for (let i = 0; i < nPl; i++) {
        if (input.hitTap(X + 22 + i * (tabW + 6), Y + 42, tabW, 34)) {
          input.consumeTap();
          who = i; scroll = 0; tipIdx = 0;
          audio.ui('click');
          return;
        }
      }
      // Sub-page pills hit
      for (let i = 0; i < 4; i++) {
        if (input.hitTap(X + 22 + i * 116, Y + 84, 108, 30)) {
          input.consumeTap();
          page = i; scroll = 0; tipIdx = 0;
          audio.ui('click');
          return;
        }
      }
      // Tap discovery card on page 2
      if (page === 2) {
        const f = readSeaFigures(sea, game, game.players[who]);
        for (let i = 0; i < Math.min(8, f.finds.length); i++) {
          const cx = X + 22 + (i % 4) * 218;
          const cy = Y + 158 + Math.floor(i / 4) * 114;
          if (input.hitTap(cx, cy, 210, 106)) {
            input.consumeTap();
            tipIdx = i;
            audio.ui('click');
            return;
          }
        }
      }
      if (input.cancel || input.hitTap(X + W - 116, Y + H - 44, 96, 32)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
      }
    },

    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(175, 10, 20, 36));
      drawCreamCard(X, Y, W, H, { r: 20 });
      draw.strokeRoundRect(X, Y, W, H, 20, 3, C_GOLD);
      draw.roundRect(X + W * 0.5 - 110, Y - 6, 220, 34, 17, C_RED_DK);
      draw.strokeRoundRect(X + W * 0.5 - 110, Y - 6, 220, 34, 17, 2, 0xffffd98a);
      draw.textCenter(T('航海資訊總覽'), X + W * 0.5, Y + 1, 17, 0xfffff3cf, 1);

      const p = game.players[who] ?? game.players[0];
      const f = readSeaFigures(sea, game, p);

      // Player tabs with character portrait & 4px colored bottom bar
      const nPl = game.players.length;
      const tabW = Math.min(180, Math.floor((W - 44 - (nPl - 1) * 6) / Math.max(1, nPl)));
      for (let i = 0; i < nPl; i++) {
        const q = game.players[i];
        const tx = X + 22 + i * (tabW + 6);
        const on = i === who;
        const cCol = rgb(CHARACTERS[q.character]?.color ?? 0x4b95f5, 255);
        // Character-color bottom bar cleanly embedded inside the exact r=10 rounded tab corners (zero protrusion!)
        draw.roundRect(tx, Y + 42, tabW, 34, 10, cCol);
        draw.pushClip(tx, Y + 42, tabW, 29.5);
        draw.roundRect(tx, Y + 42, tabW, 34, 10, on ? C_CREAM_HI : 0xfff3e2c4);
        draw.popClip();
        draw.strokeRoundRect(tx, Y + 42, tabW, 34, 10, on ? 2 : 1, on ? C_RED : C_LINE);
        draw.circlePortrait(q.character, tx + 18, Y + 57, 12, cCol, cCol);
        draw.textFit(T(game.name(q.id)), tx + 34, Y + 49, tabW - 40, 14, on ? C_RED_DK : C_INK, 0, 'left');
      }

      // 4 page tabs
      const counts = [0, f.boxes, f.finds.length, f.villages.length];
      for (let i = 0; i < 4; i++) {
        const px = X + 22 + i * 116;
        const on = i === page;
        draw.roundRect(px, Y + 84, 108, 30, 15, on ? C_RED_DK : 0xfff6e7c4);
        draw.strokeRoundRect(px, Y + 84, 108, 30, 15, 1.5, on ? 0xffffd98a : C_LINE);
        const lbl = counts[i] > 0 ? `${PAGES[i]}(${counts[i]})` : PAGES[i];
        draw.textCenter(T(lbl), px + 54, Y + 91, 13, on ? 0xffffffff : C_INK, on ? 1 : 0);
      }

      const bodyY = Y + 122;
      if (page === 0) {
        // 12 icon stat cells (4 cols × 3 rows)
        const stats: [string, string, string, boolean?][] = [
          ['cash', '現金', numFmt(f.cash)],
          ['bank', '存款', numFmt(f.bank)],
          ['wealth', '總資產', numFmt(f.wealth)],
          ['loan', '貸款', numFmt(f.loan), f.loan > 0],
          ['rep', '聲望', String(f.rep)],
          ['points', '點券', String(f.points)],
          ['hold', '貨倉', `${f.used} / ${f.hold}`],
          ['supply', '補給', `${f.supplies} 份`],
          ['kinds', '特產', `${f.kinds}種 ${f.boxes}箱`],
          ['port', '到過港口', `${f.ports} / ${f.portsAll}`],
          ['village', '村莊', `${f.villages.length} 座`],
          ['report', '發現物', `${f.finds.length} 件`],
        ];
        const cw = 212, ch = 46, gap = 7;
        for (let i = 0; i < stats.length; i++) {
          const [ic, lb, vl, bad] = stats[i];
          const cx = X + 22 + (i % 4) * (cw + gap);
          const cy = bodyY + Math.floor(i / 4) * (ch + 6);
          drawCreamCard(cx, cy, cw, ch, { r: 10 });
          const pic = bank.pic(`${UI_DIR}/icon-${ic}.png`, true);
          if (pic) draw.quad(pic.id, cx + 8, cy + 7, 32, 32);
          draw.text(T(lb), cx + 46, cy + 6, 11, C_SOFT, 0);
          draw.textFit(T(vl), cx + 46, cy + 22, cw - 54, 15, bad ? C_RED_DK : C_INK, 0, 'left');
        }

        // Bottom 2 columns: Left = Ship upgrades + Return-to-Nanjing requirements; Right = Quests + Cards/Tools
        const subY = bodyY + 164;
        const leftW = 432, rightX = X + 22 + leftW + 12, rightW = W - 44 - leftW - 12;
        drawCreamCard(X + 22, subY, leftW, 174, { r: 12 });
        draw.text(T('海船強化'), X + 34, subY + 8, 13, C_RED_DK, 0);
        const uKeys: SsUpgrade[] = ['hold', 'sail', 'mazu'];
        for (let i = 0; i < 3; i++) {
          const uk = uKeys[i];
          const ux = X + 34 + i * 136;
          draw.roundRect(ux, subY + 28, 128, 30, 8, 0xfff6e7c4);
          draw.textFit(T(`${SS_YARD[uk].name} · ${LV[f.levels[uk]] ?? `${f.levels[uk]}級`}`), ux + 6, subY + 36, 116, 12, C_INK, 0, 'center');
        }
        draw.text(T('回南京通關條件（長崎關查驗）'), X + 34, subY + 68, 13, C_RED_DK, 0);
        const homeReqs: [string, string, boolean][] = [
          ['聲望', `${f.rep} / ${SS_HOME_REP}`, f.rep >= SS_HOME_REP],
          ['總資產', `${numFmt(f.wealth)} / ${numFmt(SS_HOME_WEALTH)}`, f.wealth >= SS_HOME_WEALTH],
          ['船上特產', `${f.kinds} / ${SS_HOME_KINDS} 種`, f.kinds >= SS_HOME_KINDS],
          [`到過${SS_PORTS[SS_FAR_PORT].name}`, f.far ? '已到過' : '還沒到', f.far],
        ];
        for (let i = 0; i < 4; i++) {
          const [k, v, ok] = homeReqs[i];
          const ry = subY + 90 + i * 20;
          draw.text(ok ? '✓' : '✗', X + 36, ry, 13, ok ? C_GREEN : C_RED_DK, 0);
          draw.text(T(k), X + 54, ry, 12, C_INK, 0);
          draw.textRight(T(v), X + 22 + leftW - 14, ry, 12, ok ? C_GREEN : C_SOFT, 0);
        }

        drawCreamCard(rightX, subY, rightW, 174, { r: 12 });
        draw.text(T(`行會任務 (${f.quests.length}/${f.questsMax})`), rightX + 12, subY + 8, 13, C_RED_DK, 0);
        if (!f.quests.length) {
          draw.text(T('目前沒有進行中的行會任務'), rightX + 12, subY + 30, 12, C_SOFT, 0);
        } else {
          for (let i = 0; i < Math.min(3, f.quests.length); i++) {
            const q = f.quests[i];
            draw.textFit(T(q.title), rightX + 12, subY + 28 + i * 20, rightW - 92, 12, C_INK, 0, 'left');
            draw.textRight(T(q.ready ? '可領賞' : `剩${q.days}天`), rightX + rightW - 12, subY + 28 + i * 20, 12, q.ready ? C_GREEN : C_RED_DK, 0);
          }
        }
        const tools = [...TOOLS, ...(game.rules?.extraTools ?? [])].filter(t => p.tools[t.id - 1] > 0);
        const cards = handStacks(p.cards, stackOf(game));
        draw.text(T(`道具 (${tools.length})：${tools.map(t => `${t.name}×${p.tools[t.id - 1]}`).join('、') || '無'}`), rightX + 12, subY + 98, 11, C_INK, 0);
        const cardLine = cards.map(st => `${cardName(st.id)}${st.n > 1 ? `×${st.n}` : ''}`).join('、') || '無';
        draw.textWrap(T(`卡片 (${p.cards.length})：${cardLine}`), rightX + 12, subY + 118, rightW - 24, 11, C_SOFT, 3, 0);
      } else if (page === 1) {
        drawCreamCard(X + 22, bodyY, W - 44, 32, { highlight: true, r: 10 });
        draw.text(T(`貨倉 ${f.used}/${f.hold}   ·   特產 ${f.kinds} 種 ${f.boxes} 箱   ·   補給 ${f.supplies} 份`), X + 36, bodyY + 8, 13, C_INK, 0);
        if (!f.goods.length) {
          draw.textCenter(T('船上目前沒有貨物'), X + W * 0.5, bodyY + 120, 16, C_SOFT, 0);
        } else {
          for (let i = 0; i < Math.min(6, f.goods.length - scroll); i++) {
            const gRow = f.goods[scroll + i];
            const ry = bodyY + 40 + i * 48;
            drawCreamCard(X + 22, ry, W - 44, 42, { r: 10 });
            const pic = gRow.img >= 0 ? bank.pic(`${GOODS_DIR}/${gRow.img}.png`, true) : null;
            if (pic) draw.quad(pic.id, X + 32, ry + 4, 34, 34);
            draw.text(T(`${gRow.name}  ×${gRow.n}`), X + 74, ry + 5, 15, C_INK, 0);
            draw.text(T(`${gRow.cls} · ${gRow.region}`), X + 74, ry + 24, 11, C_SOFT, 0);
            draw.textRight(T(`合計 ${numFmt(gRow.cost)} 元（均價 ${numFmt(gRow.avg)}）`), X + W - 36, ry + 12, 14, C_RED_DK, 0);
          }
        }
      } else if (page === 2) {
        const aboard = f.finds.filter(x => x.state === '船上').length;
        drawCreamCard(X + 22, bodyY, W - 44, 30, { highlight: true, r: 10 });
        draw.text(T(`船上未報告 ${aboard} 件  ·  已上報 ${f.finds.length - aboard} 件  ·  全海共 ${SS_DISCOVERIES.length} 件`), X + 36, bodyY + 7, 13, C_INK, 0);
        if (!f.finds.length) {
          draw.textCenter(T('還沒有發現物。宴請沿岸村民就能找到珍奇發現物！'), X + W * 0.5, bodyY + 120, 15, C_SOFT, 0);
        } else {
          const gradeCol: Record<string, number> = { D: 0xff2f9e52, C: 0xff2b7cc9, B: 0xff8a3cc4, A: 0xffd28c14, S: 0xffcc2222 };
          for (let i = 0; i < Math.min(8, f.finds.length); i++) {
            const fd = f.finds[i];
            const cx = X + 22 + (i % 4) * 218;
            const cy = bodyY + 36 + Math.floor(i / 4) * 114;
            drawCreamCard(cx, cy, 210, 106, { selected: i === tipIdx, r: 12 });
            draw.roundRect(cx + 8, cy + 8, 22, 20, 6, gradeCol[fd.grade] ?? C_RED_DK);
            draw.textCenter(fd.grade, cx + 19, cy + 11, 12, 0xffffffff, 1);
            const fp = bank.pic(`${FIND_DIR}/${fd.id}.png`, true);
            if (fp) draw.quad(fp.id, cx + 80, cy + 6, 52, 52);
            draw.textFit(T(fd.name), cx + 8, cy + 62, 194, 13, C_INK, 0, 'center');
            draw.textFit(T(`${fd.region} · ${fd.state}`), cx + 8, cy + 82, 194, 11, fd.state === '船上' ? C_RED_DK : C_SOFT, 0, 'center');
          }
          const selF = f.finds[tipIdx] ?? f.finds[0];
          if (selF) {
            drawCreamCard(X + 22, Y + H - 110, W - 44, 58, { highlight: true, r: 10 });
            draw.textWrap(T(`${selF.name}（${selF.grade}級 · ${selF.kind}）：${selF.about}`), X + 34, Y + H - 102, W - 68, 12, C_INK, 3, 0);
          }
        }
      } else {
        const built = f.villages.filter(v => v.kind).length;
        drawCreamCard(X + 22, bodyY, W - 44, 30, { highlight: true, r: 10 });
        draw.text(T(`當村長 ${f.villages.length} 座  ·  已建設 ${built} 座`), X + 36, bodyY + 7, 13, C_INK, 0);
        if (!f.villages.length) {
          draw.textCenter(T('還沒當上村長。多宴請沿岸村民，村民會推舉您擔任村長！'), X + W * 0.5, bodyY + 120, 15, C_SOFT, 0);
        } else {
          for (let i = 0; i < Math.min(6, f.villages.length - scroll); i++) {
            const v = f.villages[scroll + i];
            const kind = v.kind ? SS_VILLAGE_KINDS[v.kind] : undefined;
            const ry = bodyY + 38 + i * 48;
            drawCreamCard(X + 22, ry, W - 44, 42, { r: 10 });
            const pic = bank.pic(`${UI_DIR}/icon-${kind?.icon ?? 'village'}.png`, true);
            if (pic) draw.quad(pic.id, X + 32, ry + 5, 32, 32);
            draw.text(T(`「${v.name}」村`), X + 74, ry + 5, 15, C_INK, 0);
            draw.text(T(v.region), X + 74, ry + 24, 11, C_SOFT, 0);
            const rightTxt = kind ? `${kind.name} ${v.lv} 級${v.sealed ? ` (查封剩${v.sealed}天)` : ''}` : '還沒有建設';
            draw.textRight(T(rightTxt), X + W - 36, ry + 12, 14, v.sealed ? C_RED_DK : kind ? C_GREEN : C_SOFT, 0);
          }
        }
      }

      draw.text('點選上方船長或頁籤切換檢視', X + 24, Y + H - 34, 12, C_SOFT, 0);
      drawRedCta(X + W - 116, Y + H - 44, 96, 32, '關閉', '', { goldStyle: true });
    },
  };
}
