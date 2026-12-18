/**
 * High-Fidelity Classic Place Scenes, Tagged Choose Modals, Upstream Mini-Games,
 * and Tycoon Mode Cutscenes / Ceremonies for PS Vita (960x544).
 *
 * Covers:
 * - Dividends table (dividends.ts)
 * - Live Auction Room (Panel#26, auction.ts)
 * - Remote Dice tray (Panel#72, remote-dice.ts)
 * - Stock Pick with 30-day sparkline (stock-pick.ts)
 * - Hospital / Prison Bail scene (Panel#65 / Panel#63, bail.ts)
 * - Magic House & Hexagram Spell (Panel#18, magic.ts)
 * - Authentic 1998/Remake 3 Mini-Games driven directly by upstream mini-logic.ts (Panel#78..111)
 * - Tycoon Travel-On-Way (maps/remake/onway/*), Title Medals, Overlord Notices & Championship Ending
 */
import { argb, bank, BTN, draw, host, input, rgb, SCREEN_H, SCREEN_W, sessionTimer, T, texts } from './bridge';
import { audio, Sfx, Theme } from './audio';
import { drawPortrait, money, type ModalView } from './modals';
import { getClears, prefs, recordClear } from './screens';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { cardName } from '../../upstream/game/src/core/modules/cards';
import { OBJECT_NAMES } from '../../upstream/game/src/core/modules/objects';
import { TOOLS } from '../../upstream/game/src/core/modules/tools';
import { gameResults, sum } from '../../upstream/game/src/core/stats';
import { day, format, month } from '../../upstream/game/src/core/date';
import type { Game } from '../../upstream/game/src/core/game';
import type { FinalistChips, Valuation } from '../../upstream/game/src/core/finale';
import { FINALE_CHIP } from '../../upstream/game/src/core/chips';
import { AUCTION_STEPS, MAGIC_GROUPS, MAGIC_NAMES, NPC_NAMES } from '../../upstream/game/src/core/modules/places';
import { formatPrice } from '../../upstream/game/src/core/modules/stocks';
import type { Ask, GameEvent, Option } from '../../upstream/game/src/core/types';
import { CITY_NAMES, TITLES, type World } from '../../upstream/game/src/core/world';
import { monthlyById } from '../../upstream/game/src/core/monthly';
import { GRADE_BACKS, GRADES } from '../../upstream/game/src/core/rewards';
import { EVENT_LINES } from '../../upstream/game/src/ui/lines';
import { EVENT_VOICE } from '../../upstream/game/src/ui/voices';
import { todayWeather } from '../../upstream/game/src/ui/weather';
import {
  Balloons,
  bigScore,
  cellAt,
  cellXY,
  Gifts,
  libcRand,
  Penguin,
  walkable,
  type Box,
  type MiniGame,
  type Sound as MiniSound,
  type Sprite as MiniSprite,
} from '../../upstream/game/src/ui/screens/mini-logic';

type ChooseAsk = Extract<Ask, { t: 'choose' }>;
type MiniAsk = Extract<Ask, { t: 'mini-game' }>;
type FxEvent = Extract<GameEvent, { t: 'fx' }>;

const STAGE_W = 733;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ===========================================================================
// 1. Dividends Table — 15th-of-Month 「上市公司分紅」 (dividends.ts)
// ===========================================================================
interface DividendRow {
  company: string;
  profit: number;
  each: number[];
}

export function createDividendsModal(
  game: Game,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const rows = (Array.isArray(data.rows) ? data.rows : []) as DividendRow[];
  const pay = (Array.isArray(data.pay) ? data.pay : []) as number[];
  const who = game.players.filter(p => p.whoPlays !== 0);
  const showPlayers = who.slice(0, 6);
  const t0 = host.now();
  const livingHumans = game.players.filter(p => p.human && !p.bankrupt);
  const allAuto = livingHumans.length > 0 && livingHumans.every(p => p.autopilot);
  const autoCloseAt = t0 + (allAuto ? 2400 : 5500);
  audio.sfx(Sfx.stockTicker);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs >= autoCloseAt) {
        finish();
        return;
      }
      if (nowMs - t0 > 240 && (input.confirm || input.cancel || input.tapped)) {
        if (input.tapped) input.consumeTap();
        audio.ui('click');
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(148, 8, 14, 38));

      const maxRows = Math.min(rows.length, 10);
      const rowH = maxRows > 7 ? 28 : 32;
      const w = Math.min(880, Math.max(600, 220 + showPlayers.length * 102));
      const h = Math.min(504, 152 + Math.max(1, maxRows) * rowH + 54);
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);

      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 250, 38, '上市公司分紅');

      // Table card interior
      const tx = x + 20;
      const ty = y + 40;
      const tw = w - 40;
      const th = h - 78;
      draw.roundRect(tx, ty, tw, th, 14, 0xfff8f2e4);
      draw.strokeRoundRect(tx, ty, tw, th, 14, 2, 0xffd6b068);

      const coW = 114;
      const profW = 104;
      const pColW = Math.max(66, Math.floor((tw - coW - profW) / Math.max(1, showPlayers.length)));

      // Header row (top corners rounded to match table card, bottom edge razor-straight!)
      const headH = 54;
      draw.pushClip(tx + 1, ty + 1, tw - 2, headH);
      draw.roundRectGradV(tx + 1, ty + 1, tw - 2, headH + 14, 12, 0xff2c56a8, 0xff1c3a78);
      draw.popClip();
      draw.textCenter('公司', tx + coW * 0.5, ty + 18, 15, 0xffffeb9c, 1);

      showPlayers.forEach((p, idx) => {
        const cx = tx + coW + idx * pColW + pColW * 0.5;
        const ch = CHARACTERS[p.character];
        draw.circlePortrait(p.character, cx, ty + 18, 13, rgb(ch?.color ?? 0x4888d8, 255), 0xffffffff);
        draw.textFit(T(game.name(p.id)), cx - pColW * 0.46, ty + 33, pColW * 0.92, 12, 0xffffffff, 1, 'center');
      });
      draw.textCenter('本月盈餘', tx + tw - profW * 0.5, ty + 18, 14, 0xffffe07a, 1);

      // Company rows
      const animK = clamp((nowMs - t0) / 900, 0, 1);
      const ease = 1 - Math.pow(1 - animK, 3);
      let cy = ty + headH;
      for (let i = 0; i < maxRows; i++) {
        const r = rows[i];
        if (i % 2 === 1) draw.rect(tx + 2, cy, tw - 4, rowH, 0xffeee4cf);
        draw.textFit(T(r.company), tx + 6, cy + Math.round((rowH - 14) * 0.5), coW - 12, 13, 0xff2b2012, 0, 'center');
        showPlayers.forEach((p, idx) => {
          const val = r.each[p.id] ?? 0;
          const colX = tx + coW + idx * pColW;
          const txt = val === 0 ? '—' : money(val);
          const col = val === 0 ? 0xff9a8c74 : val < 0 ? 0xffc62828 : 0xff165a28;
          draw.textFit(txt, colX + 4, cy + Math.round((rowH - 14) * 0.5), pColW - 8, 13, col, 0, 'center');
        });
        const pTxt = r.profit === 0 ? '—' : money(r.profit);
        const pCol = r.profit < 0 ? 0xffc62828 : 0xff7a4a00;
        draw.textFit(pTxt, tx + tw - profW + 4, cy + Math.round((rowH - 14) * 0.5), profW - 10, 13, pCol, 0, 'center');
        cy += rowH;
      }

      // Summary footer row (animated count-up; top edge razor-straight, bottom corners match table card!)
      const footY = ty + th - 38;
      draw.pushClip(tx + 1, footY, tw - 2, 37);
      draw.roundRectGradV(tx + 1, footY - 12, tw - 2, 49, 10, 0xffffe58e, 0xfff5bc3c);
      draw.popClip();
      draw.textCenter('紅　利', tx + coW * 0.5, footY + 9, 15, 0xff5e2c00, 0);
      showPlayers.forEach((p, idx) => {
        const total = Math.round((pay[p.id] ?? 0) * ease);
        const colX = tx + coW + idx * pColW;
        const col = total < 0 ? 0xffb81c1c : total > 0 ? 0xff0d5c20 : 0xff705c38;
        draw.textFit(total === 0 ? '$0' : money(total), colX + 4, footY + 9, pColW - 8, 14, col, 0, 'center');
      });
      if (who.length > showPlayers.length) {
        draw.textFit(`共${who.length}人`, tx + tw - profW + 4, footY + 10, profW - 8, 12, 0xff6e4000, 0, 'center');
      }

      draw.textCenter('點一下繼續', x + w * 0.5, y + h - 29, 13, 0xffd4e8ff, 1);
    },
  };
}

// ===========================================================================
// 2. Live Auction Room (Panel#26 + Panel#27+3c, auction.ts)
// ===========================================================================
const AUCTION_STATUS = ['', '住宿中', '消失中', '坐牢中', '住院中', '冬眠中', '夢遊中', '賣方'];

interface AuctionSeat {
  p: number;
  flag: number;
  out: boolean;
  bid: number;
  said: string;
  animUntil: number;
}

export class AuctionRoomController {
  private modal: ModalView | null = null;
  private seats: AuctionSeat[] = [];
  private ref = 2001;
  private price = 0;
  private high = -1;
  private turn = -1;
  private line = '';
  private gavelUntil = 0;
  private winner = -1;
  private ended = false;
  private soldBanner = '';
  private ask: ChooseAsk | null = null;
  private answer: ((v: number) => void) | null = null;
  private selIdx = 1; // default +100
  private lotName = '';
  private lotPicFrame = 30;
  private btnValues = [0, ...AUCTION_STEPS, -1];
  private game!: Game;

  isOpen(): boolean {
    return this.modal !== null;
  }

  getModal(): ModalView | null {
    return this.modal;
  }

  private lotPicture(g: Game, ref: number): { name: string; frame: number } {
    if (ref > 4000) {
      const f = g.board.facilities[ref - 4001];
      if (!f) return { name: '大型設施', frame: 0x33 };
      const ch = f.owner ? g.players[f.owner - 1]?.character ?? -1 : -1;
      const frame = f.level === 0 ? (ch >= 0 ? 0x68 + ch : 0x67) : f.type === 0 ? 0x33 : 0x33 + 5 * (f.type - 1) + f.level;
      return { name: f.name, frame };
    }
    const l = g.board.lands[ref - 2001];
    if (!l) return { name: '拍賣土地', frame: 0x1e };
    const ch = l.owner ? g.players[l.owner - 1]?.character ?? -1 : -1;
    const frame = l.chain ? 0x32 : l.level === 0 ? (ch >= 0 ? 0x5b + ch : 0x5a) : 0x1d + l.level;
    return { name: l.name, frame };
  }

  open(game: Game, data: Record<string, unknown>, seller: number, setModal: (m: ModalView | null) => void): Promise<void> {
    this.game = game;
    this.ref = Number(data.ref ?? 2001);
    const cityIdx = data.city !== undefined ? Number(data.city) : undefined;
    const worldwide = !!data.worldwide;
    const lotGame = cityIdx !== undefined ? game.world?.hooks.allCities()[cityIdx] ?? game : game;
    this.price = Number(data.start ?? game.places.reservePrice(this.ref));
    this.high = -1;
    this.turn = -1;
    this.winner = -1;
    this.ended = false;
    this.soldBanner = '';
    this.ask = null;
    this.answer = null;

    const info = this.lotPicture(lotGame, this.ref);
    const cityPrefix = lotGame !== game ? `${CITY_NAMES[lotGame.settings.mapId] ?? ''}・` : '';
    this.lotName = `${cityPrefix}${info.name}`;
    this.lotPicFrame = info.frame;
    this.line = cityPrefix ? `${CITY_NAMES[lotGame.settings.mapId] ?? ''}公開拍賣土地一處！` : '公開拍賣土地一處！';

    this.seats = [];
    for (const p of game.players) {
      if (!p.whoPlays || (!worldwide && !lotGame.here(p))) continue;
      let flag = 0;
      if (p.cash <= this.price) flag = 8;
      if (p.hotel) flag = 1;
      if (p.vanish) flag = 2;
      if (p.prison) flag = 3;
      if (p.hospital) flag = 4;
      if (p.sleep) flag = 5;
      if (p.sleepwalk) flag = 6;
      if (p.id === seller) flag = 7;
      this.seats.push({ p: p.id, flag, out: flag >= 1 && flag <= 8, bid: 0, said: '', animUntil: 0 });
    }

    bank.warmSprite('Panel', 26, false);
    for (const s of this.seats) {
      const ch = game.players[s.p]?.character ?? 0;
      bank.warmSprite('Panel', 27 + 3 * ch, false);
      bank.warmSprite('Panel', 28 + 3 * ch, false);
      bank.warmSprite('Panel', 29 + 3 * ch, false);
    }
    audio.pushTheme(Theme.auction);
    this.modal = this.createView();
    setModal(this.modal);
    return sessionTimer.wait(520);
  }

  ensure(game: Game, ask: ChooseAsk | undefined, setModal: (m: ModalView | null) => void) {
    if (this.modal) return;
    const name = ask?.title.replace(/^拍賣\s*/, '') ?? '';
    const land = game.board.lands.find(l => l.name === name);
    const fac = game.board.facilities.find(f => f.name === name);
    const ref = land ? land.id + 2000 : fac ? fac.id + 4000 : 2001;
    const m = /目前出價(\d+)元/.exec(ask?.text ?? '');
    void this.open(game, { ref, start: m ? Number(m[1]) : game.places.reservePrice(ref) }, -1, setModal);
  }

  private fmtAmt(n: number): string {
    if (this.game?.rules?.chipsOnly) {
      return `${Math.trunc(n / FINALE_CHIP).toLocaleString('en-US')}籌碼`;
    }
    return money(n);
  }

  async act(p: number, kind: 'bid' | 'pass' | 'quit', newPrice = 0): Promise<void> {
    if (!this.modal) return;
    const seat = this.seats.find(s => s.p === p);
    if (!seat) return;
    this.turn = p;
    seat.said = kind === 'bid' ? this.fmtAmt(newPrice) : kind === 'pass' ? 'PASS' : '放棄';
    if (kind === 'bid') {
      audio.sfx(Sfx.auctionBid);
      this.high = p;
      seat.bid = newPrice;
      this.price = newPrice;
      seat.animUntil = host.now() + 420;
      for (const s of this.seats) {
        if (s.p !== p && s.said === 'PASS') s.said = '';
      }
    } else if (kind === 'quit') {
      seat.out = true;
    }
    await sessionTimer.wait(kind === 'bid' ? 420 : 480);
  }

  bid(game: Game, ask: ChooseAsk, setModal: (m: ModalView | null) => void): Promise<number> {
    this.ensure(game, ask, setModal);
    this.ask = ask;
    this.turn = ask.p;
    const m = /目前出價(\d+)元/.exec(ask.text ?? '');
    if (m) this.price = Number(m[1]);
    this.line = `${game.name(ask.p)}，請出價！`;
    // Pre-focus first enabled raise button (or PASS if none)
    const firstRaise = this.btnValues.findIndex(v => v > 0 && !this.isBtnDisabled(v));
    this.selIdx = firstRaise >= 0 ? firstRaise : 0;
    return new Promise<number>(resolve => {
      this.answer = resolve;
    });
  }

  async end(buyer: number, finalPrice: number, setModal: (m: ModalView | null) => void): Promise<void> {
    if (!this.modal) return;
    this.ask = null;
    this.answer = null;
    this.ended = true;
    this.winner = buyer;
    if (buyer >= 0) {
      this.price = finalPrice;
      this.gavelUntil = host.now() + 900;
      this.soldBanner = '成 交';
      audio.sfx(Sfx.auctionHammer);
      audio.speak(135);
      this.line = `${this.fmtAmt(finalPrice)} 成交！恭喜 ${this.game.name(buyer)} 購得此地！`;
      await sessionTimer.wait(1500);
    } else {
      this.soldBanner = '流 標';
      this.line = '無人出價，宣佈流標。';
      await sessionTimer.wait(1100);
    }
    this.modal = null;
    setModal(null);
    audio.popTheme();
  }

  cancelBid() {
    this.ask = null;
    this.answer = null;
    this.line = '';
  }

  forceClose(setModal: (m: ModalView | null) => void) {
    if (!this.modal) return;
    this.modal = null;
    this.ask = null;
    this.answer = null;
    setModal(null);
    audio.popTheme();
  }

  private isBtnDisabled(v: number): boolean {
    if (!this.ask) return true;
    const o = this.ask.options.find(x => x.value === v);
    return !o || !!o.disabled;
  }

  private commit(v: number) {
    if (!this.answer || this.isBtnDisabled(v)) {
      audio.ui('error');
      return;
    }
    audio.ui(v < 0 ? 'no' : 'yes');
    const cb = this.answer;
    this.answer = null;
    this.ask = null;
    this.line = '';
    cb(v);
  }

  private createView(): ModalView {
    const AU_BUTTON_Y = [133, 181, 229, 277, 325, 373, 421];
    const S = SCREEN_H / 480;
    const STAGE_W640 = Math.round(640 * S);
    const OX = Math.round((SCREEN_W - STAGE_W640) * 0.5);
    const sx = (lx: number) => OX + lx * S;
    const sy = (ly: number) => ly * S;
    const lotMet = new Float32Array(4);

    return {
      blocksBoard: true,
      opaqueFullScreen: true,
      update: () => {
        if (!this.ask || !this.answer) return;
        if (input.dirY !== 0) {
          let next = this.selIdx;
          for (let tries = 0; tries < this.btnValues.length; tries++) {
            next = (next + input.dirY + this.btnValues.length) % this.btnValues.length;
            if (!this.isBtnDisabled(this.btnValues[next])) {
              this.selIdx = next;
              audio.ui('hover');
              break;
            }
          }
        }
        if (input.confirm) {
          this.commit(this.btnValues[this.selIdx]);
          return;
        }
        if (input.cancel) {
          if (!this.isBtnDisabled(0)) this.commit(0);
          else if (!this.isBtnDisabled(-1)) this.commit(-1);
          return;
        }
        // Touch hits on exact upstream vertical bid column (x=357, w=96, h=38, y=BUTTON_Y[i]-19)
        for (let i = 0; i < this.btnValues.length; i++) {
          const by = AU_BUTTON_Y[i] - 19;
          if (input.hitTap(sx(357), sy(by), 96 * S, 38 * S)) {
            input.consumeTap();
            this.selIdx = i;
            this.commit(this.btnValues[i]);
            return;
          }
        }
      },
      render: nowMs => {
        // Warm mahogany auction-hall side bezels
        draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff3a2414, 0xff160d07, 10);
        draw.roundRect(OX - 4, 0, STAGE_W640 + 8, SCREEN_H, 2, 0xffd4a24a);

        // Exact 640x480 Upstream Auction Hall (Panel#26)
        draw.pushClip(OX, 0, STAGE_W640, SCREEN_H);
        if (!bank.drawSpriteInBox('Panel', 26, 0, sx(0), sy(0), 640 * S, 480 * S, 0xffffffff, true, 'stretch')) {
          draw.gradRectV(OX, 0, STAGE_W640, SCREEN_H, 0xff5a2c16, 0xff2b140a);
        }

        // Full-height Auctioneer (#26.25 at (123,24), gavel #26.21 at (124,27)) & Assistant (#26.17 at (67,63))
        const gavelDown = nowMs < this.gavelUntil;
        if (gavelDown) {
          bank.drawSprite('Panel', 26, 21, sx(124), sy(27), S, 0xffffffff, false, true);
        } else {
          bank.drawSprite('Panel', 26, 25, sx(123), sy(24), S, 0xffffffff, false, true);
        }
        const girlBob = Math.sin(nowMs * 0.005) * 2;
        bank.drawSprite('Panel', 26, 17, sx(67), sy(63 + girlBob), S, 0xffffffff, false, true);

        // Compact cream-gold lot card (.au-lot-card) tightly hugging Panel#26.(lotPicFrame) anchored at (232,186)
        let pt = 160;
        let pb = 212;
        if (bank.frameMetrics('Panel', 26, this.lotPicFrame, lotMet)) {
          pt = 186 - lotMet[3];
          pb = pt + lotMet[1];
        }
        const cardX = 180;
        const cardY = pt - 30;
        const cardW = 104;
        const cardH = Math.max(88, pb - pt + 58);
        draw.roundRect(sx(cardX), sy(cardY + 4), cardW * S, cardH * S, 12 * S, 0xffc97a00);
        draw.roundRect(sx(cardX), sy(cardY), cardW * S, cardH * S, 12 * S, 0xffffbf2e);
        draw.roundRect(sx(cardX + 3), sy(cardY + 3), (cardW - 6) * S, (cardH - 6) * S, 9 * S, argb(236, 255, 248, 225));
        draw.textFit(T(this.lotName), sx(cardX + 4), sy(pt - 25), (cardW - 8) * S, Math.round(14 * S), 0xff5a2d00, 0, 'center', false);
        bank.drawSprite('Panel', 26, this.lotPicFrame, sx(232), sy(186), S, 0xffffffff, false, true);
        draw.text('標價', sx(186), sy(pb + 5), Math.round(13 * S), 0xff8a5a20, 0);
        draw.textFit(this.fmtAmt(this.price), sx(214), sy(pb + 4), 66 * S, Math.round(14.5 * S), 0xffd8202a, 0, 'right', false);

        // Auctioneer speech box (Panel#26.2 at (200, 4, 248, 86), optical center 0.5, 0.505)
        if (this.line) {
          const sbx = sx(200);
          const sby = sy(4);
          const sbw = 248 * S;
          const sbh = 86 * S;
          if (!bank.drawSpriteInBox('Panel', 26, 2, sbx, sby, sbw, sbh, 0xffffffff, true, 'stretch')) {
            draw.roundRect(sbx, sby, sbw, sbh, 12 * S, 0xfffffbe6);
            draw.strokeRoundRect(sbx, sby, sbw, sbh, 12 * S, 2, 0xffd28c24);
          }
          const lns = T(this.line).split('\n').filter(Boolean);
          const px = Math.round(15 * S);
          const lh = Math.round(20 * S);
          if (lns.length <= 2) {
            const cy0 = Math.round(sby + sbh * 0.505 - (lns.length * lh) * 0.5);
            for (let i = 0; i < lns.length; i++) {
              draw.textFit(lns[i], Math.round(sbx + 18 * S), cy0 + i * lh, Math.round(sbw - 36 * S), px, 0xff101010, 0, 'center', false);
            }
          } else {
            draw.textWrap(T(this.line), sbx + 20 * S, sby + 16 * S, sbw - 40 * S, Math.round(13.5 * S), 0xff101010, 3, 0, true, 3);
          }
        }

        // Bidders on the right (exact upstream auction.ts:137-164!)
        const compact = this.seats.length > 6;
        const step = compact
          ? Math.min(40, Math.floor(400 / Math.max(1, this.seats.length)))
          : this.seats.length > 4
            ? Math.floor(380 / this.seats.length)
            : 120;

        if (compact) {
          for (let i = 0; i < this.seats.length; i++) {
            const seat = this.seats[i];
            const pl = this.game.players[seat.p];
            if (!pl) continue;
            const ry = 70 + step * i;
            const rh = step - 3;
            const isTurn = seat.p === this.turn;
            const isHigh = seat.p === this.high;
            const bg = isHigh ? 0xffffe0e0 : isTurn ? 0xfffff3b8 : argb(seat.out ? 135 : 230, 255, 250, 235);
            draw.roundRect(sx(458), sy(ry), 178 * S, rh * S, 9 * S, bg);
            if (pl.human) draw.strokeRoundRect(sx(458), sy(ry), 178 * S, rh * S, 9 * S, 2, 0xffffb400);
            const ch = CHARACTERS[pl.character];
            const pr = Math.max(9, Math.round((rh * 0.44) * S));
            draw.circlePortrait(pl.character, sx(464) + pr, sy(ry + rh * 0.5), pr, rgb(ch?.color ?? 0x4682b4, 255), 0xffffffff);
            const tx = sx(468) + pr * 2;
            draw.textFit(T(this.game.name(pl.id)), tx, sy(ry + 5), 70 * S, Math.round(12 * S), seat.out ? 0xff7a7068 : 0xff3a2410, 0, 'left', false);
            const rightTxt = seat.said || (seat.flag >= 1 && seat.flag <= 7 ? AUCTION_STATUS[seat.flag] : this.fmtAmt(pl.cash));
            draw.textFit(T(rightTxt), sx(542), sy(ry + 5), 90 * S, Math.round(11.5 * S), isHigh ? 0xffc0262e : 0xff5a3a18, 0, 'right', false);
          }
        } else {
          const figScale = S * (this.seats.length > 4 ? 0.72 : 1.0);
          for (let i = 0; i < this.seats.length; i++) {
            const seat = this.seats[i];
            const pl = this.game.players[seat.p];
            if (!pl) continue;
            const y = 80 + step * i;
            const isTurn = seat.p === this.turn;
            const isHigh = seat.p === this.high;
            const isWinner = this.ended && seat.p === this.winner;
            const outVisual = seat.out && seat.flag !== 7;

            // Blinking golden turn mark behind active bidder (Panel#26.(78 + ch) at (590, y))
            if (isTurn) {
              const aMark = Math.round(255 * (0.55 + 0.45 * Math.sin(nowMs * 0.008)));
              bank.drawSprite('Panel', 26, 78 + pl.character, sx(590), sy(y), figScale, argb(aMark, 255, 255, 255), false, true);
            }

            // Standing / Bidding / Out / Winning figure at (590, y)
            const figPanel = isWinner ? 29 + 3 * pl.character : outVisual ? 28 + 3 * pl.character : 27 + 3 * pl.character;
            const animBid = nowMs < seat.animUntil;
            const fc = bank.frameCount('Panel', figPanel);
            const fi = isWinner && fc > 1 ? Math.floor(nowMs / 90) % fc : animBid && fc > 1 ? 1 + (Math.floor(nowMs / 75) % Math.max(1, fc - 1)) : 0;
            bank.drawSprite('Panel', figPanel, fi, sx(590), sy(y), figScale, 0xffffffff, false, true);

            // Cash or unavailable status right-aligned at (520, y+2, 116, 20)
            const infoTxt = seat.flag >= 1 && seat.flag <= 7 ? AUCTION_STATUS[seat.flag] : this.fmtAmt(pl.cash);
            draw.textFit(T(infoTxt), sx(520), sy(y + 2), 116 * S, Math.round(13.5 * S), seat.flag >= 1 && seat.flag <= 7 ? 0xffffd0d0 : 0xffffffff, 1, seat.flag >= 1 && seat.flag <= 7 ? 'center' : 'right', false);

            // Last bid pill beside figure's feet at (446, y-1, 120, 24)
            if (seat.bid > 0) {
              const bidStr = this.fmtAmt(seat.bid);
              const pillPx = Math.round(13.5 * S);
              const pw = Math.min(116 * S, Math.max(54 * S, texts.measure(bidStr, pillPx, 0, false) + 18 * S));
              const ph = 22 * S;
              const px = sx(566) - pw;
              const py = sy(y - 1);
              if (isHigh) {
                draw.roundRect(px, py + 2, pw, ph, ph * 0.5, 0xffb97a00);
                draw.roundRect(px, py, pw, ph, ph * 0.5, pl.human ? 0xff2fd8ff : 0xffffffff);
                draw.roundRectGradV(px + 2, py + 2, pw - 4, ph - 4, ph * 0.5 - 2, 0xfffff6a0, 0xffffc93a);
                draw.textCenter(bidStr, px + pw * 0.5, py + 3 * S, pillPx, 0xff7a1000, 0, false);
              } else {
                draw.roundRect(px, py, pw, ph, ph * 0.5, pl.human ? 0xff7ff3ff : argb(180, 255, 255, 255));
                draw.roundRect(px + 1.5, py + 1.5, pw - 3, ph - 3, ph * 0.5 - 1.5, argb(205, 20, 12, 40));
                draw.textCenter(bidStr, px + pw * 0.5, py + 3 * S, pillPx, pl.human ? 0xffc8fbff : 0xffffffff, 1, false);
              }
            }

            // Starburst speech bubble (Panel#26.1 at (458, max(0, y - 84), 118, 80), optical center 0.523, 0.522)
            if (seat.said) {
              const bx2 = sx(458);
              const by2 = sy(Math.max(0, y - 84));
              const bw2 = 118 * S;
              const bh2 = 80 * S;
              bank.drawSpriteInBox('Panel', 26, 1, bx2, by2, bw2, bh2, 0xffffffff, true, 'stretch');
              draw.textFit(T(seat.said), bx2 + 12 * S, Math.round(by2 + bh2 * 0.522 - 8 * S), bw2 - 22 * S, Math.round(13.5 * S), 0xff101010, 0, 'center', false);
            }
          }
        }

        // Middle column: 7 vertical candy bid buttons (PASS, +100..+10000, 放棄) at x=357, w=96, h=38
        const isChip = !!this.game?.rules?.chipsOnly;
        for (let i = 0; i < this.btnValues.length; i++) {
          const v = this.btnValues[i];
          const by = AU_BUTTON_Y[i] - 19;
          const dis = this.isBtnDisabled(v);
          const dispV = isChip ? Math.trunc(v / FINALE_CHIP) : v;
          const label = v === 0 ? 'PASS' : v < 0 ? '放棄' : `+${dispV.toLocaleString('en-US')}`;
          const style = v === 0 ? 'ghost' : v < 0 ? 'no' : 'yes';
          draw.candyButton(sx(357), sy(by), 96 * S, 38 * S, label, style, {
            focused: !!this.ask && !dis && i === this.selIdx,
            disabled: dis,
            px: Math.round(14.5 * S),
          });
        }

        // Sold / Unsold Stamp Banner at (170, 296, 124, 46)
        if (this.soldBanner) {
          const isNone = this.winner < 0;
          draw.roundRect(sx(170), sy(296), 124 * S, 46 * S, 12 * S, 0xffffffff);
          draw.roundRectGradV(sx(173), sy(299), 118 * S, 40 * S, 10 * S, isNone ? 0xff9aa4c8 : 0xffff7a5a, isNone ? 0xff4a5478 : 0xffd8202a);
          draw.textCenter(this.soldBanner, sx(232), sy(306), Math.round(25 * S), 0xffffffff, 1);
        }
        draw.popClip();

        // Clean ambient left bezel info (1:1 Android stage without Vita button clutter)
        draw.textCenter('土地拍賣會', OX * 0.5, 24, 15, 0xffffe46a, 1);
        draw.textFit(T(this.lotName), 8, 56, OX - 16, 13, 0xfffff2d0, 0, 'center', false);
        draw.textFit(this.fmtAmt(this.price), 8, 80, OX - 16, 14, 0xffffc93a, 1, 'center', false);
      },
    };
  }
}

// ===========================================================================
// 3. 1:1 Upstream Remote Dice Tray (`choose:remote-dice`, Panel#72.1..6, remote-dice.css)
// ===========================================================================
export function createRemoteDiceModal(game: Game, ask: ChooseAsk, resolve: (v: number) => void): ModalView {
  const pl = game.players[ask.p];
  bank.warmSprite('Panel', 72, false);
  let sel = 0; // 0..5 -> die face 1..6
  let picked = 0;
  let pickedAt = 0;
  const bornAt = host.now();

  const confirmDie = (face: number) => {
    if (picked) return;
    picked = face;
    pickedAt = host.now();
    audio.ui('yes');
    audio.sfx(Sfx.dice);
  };

  // Layout geometry matching upstream emerald casino-felt card (3x2 tray)
  const w = 408;
  const h = 342;
  const x = Math.round((STAGE_W - w) * 0.5);
  const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5) + 8;
  const trayX = x + 26;
  const trayY = y + 66;
  const trayW = w - 52;
  const trayH = 202;
  const cell = 84;
  const gap = 14;
  const gx0 = trayX + Math.round((trayW - (cell * 3 + gap * 2)) * 0.5);
  const gy0 = trayY + Math.round((trayH - (cell * 2 + gap)) * 0.5);

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (picked) {
        if (nowMs - pickedAt >= 420) resolve(picked);
        return;
      }
      if (input.dirX !== 0) {
        sel = (sel + input.dirX + 6) % 6;
        audio.ui('hover');
      }
      if (input.dirY !== 0) {
        sel = (sel + 3) % 6;
        audio.ui('hover');
      }
      if (input.confirm) {
        confirmDie(sel + 1);
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        resolve(-1);
        return;
      }
      if (!input.tapped) return;
      for (let i = 0; i < 6; i++) {
        const cx = gx0 + (i % 3) * (cell + gap);
        const cy = gy0 + Math.floor(i / 3) * (cell + gap);
        if (input.hitTap(cx, cy, cell, cell)) {
          input.consumeTap();
          sel = i;
          confirmDie(i + 1);
          return;
        }
      }
      if (input.hitTap(x + w * 0.5 - 70, y + h - 54, 140, 38)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render(nowMs) {
      // Soft dark-violet backdrop over map area (upstream .rd-ov rgba(10,5,30,.45))
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(120, 10, 5, 30));

      // Emerald casino-felt card: #2f9a5a -> #17643a -> #0f4428, #ffc94a gold rim, #7a3bd1 purple halo, #3e1a78 3D shadow
      draw.roundRect(x - 6, y + 8, w + 12, h + 10, 28, 0xff3e1a78);
      draw.roundRect(x - 6, y - 6, w + 12, h + 12, 28, 0xff7a3bd1);
      draw.roundRect(x - 2, y - 2, w + 4, h + 4, 25, 0xffffc94a);
      draw.roundRectGradV(x + 2, y + 2, w - 4, h - 4, 22, 0xff2f9a5a, 0xff0f4428, 0xff17643a);

      // Top golden pill ribbon with player portrait (.rd-ribbon)
      draw.ribbon(x + w * 0.5, y - 2, 198, 40, '遙控骰子', pl ? { charId: pl.character } : undefined);
      draw.textCenter('選擇要擲出的點數', x + w * 0.5, y + 36, 15, 0xffe9ffe9, 1);

      // Dark forest-green felt tray (#0d3a22 + gold #c9a23a border)
      draw.roundRect(trayX - 2, trayY - 2, trayW + 4, trayH + 4, 17, 0xffc9a23a);
      draw.roundRect(trayX, trayY, trayW, trayH, 15, 0xff0d3a22);
      draw.pushClip(trayX, trayY, trayW, trayH);
      for (let d = -trayH; d < trayW + trayH; d += 18) {
        draw.smoothLine(trayX + d, trayY, trayX + d - trayH, trayY + trayH, 4, argb(10, 255, 255, 255));
      }
      draw.popClip();

      // Six crisp floating Panel#72.1..6 dice faces (NO beige square boxes; true 360° roll animation on pick!)
      for (let i = 0; i < 6; i++) {
        const cx = gx0 + (i % 3) * (cell + gap);
        const cy = gy0 + Math.floor(i / 3) * (cell + gap);
        const dcx = cx + cell * 0.5;
        const dcy = cy + cell * 0.5;
        const isSel = !picked && i === sel;
        const isPick = picked === i + 1;

        // Staggered pop-in on open (upstream .rd-die animation)
        const introU = Math.max(0, Math.min(1, (nowMs - bornAt - i * 40) / 220));
        let sc = (0.3 + 0.7 * (1 - Math.pow(1 - introU, 3))) * (isSel ? 1.08 : 1.0);
        let rot = 0;
        if (isPick) {
          const pu = Math.min(1, (nowMs - pickedAt) / 420);
          rot = pu * Math.PI * 2;
          sc = pu < 0.5 ? 1 + 0.28 * (pu * 2) : 1.28 - 0.16 * ((pu - 0.5) * 2);
          draw.softGlowCircle(dcx, dcy, 52 * sc, 0xfff27a, 210, true);
        } else if (isSel) {
          draw.softGlowCircle(dcx, dcy, 46, 0xfff27a, 145, true);
          draw.strokeRoundRect(cx + 2, cy + 2, cell - 4, cell - 4, 18, 2.5, 0xffffe866);
        }

        // Ground shadow under die
        draw.fillEllipse(dcx, dcy + 30 * sc, 26 * sc, 8 * sc, argb(135, 0, 0, 0), 12);
        const fsz = bank.frameSize('Panel', 72, i + 1);
        const dieZoom = (fsz ? (70 / Math.max(fsz.w, fsz.h, 1)) : ((cell - 14) / 30)) * sc;
        if (rot !== 0) {
          bank.drawSpriteRot('Panel', 72, i + 1, dcx, dcy, rot, dieZoom, dieZoom, 0xffffffff, true);
        } else if (!bank.drawSpriteInBox('Panel', 72, i + 1, dcx - 35 * sc, dcy - 35 * sc, 70 * sc, 70 * sc, 0xffffffff, true, 'contain')) {
          draw.roundRect(cx + 10, cy + 10, cell - 20, cell - 20, 14, 0xffffffff);
          draw.textCenter(String(i + 1), dcx, dcy - 14, 26, 0xff223048, 0, false);
        }
      }

      draw.candyButton(x + w * 0.5 - 70, y + h - 54, 140, 38, '取消', 'ghost', { px: 15 });
    },
  };
}

// ===========================================================================
// 4. Stock Pick Modal with 30-Day Sparkline (`choose:stock-pick`, stock-pick.ts)
// ===========================================================================
export function createStockPickModal(game: Game, ask: ChooseAsk, resolve: (v: number) => void): ModalView {
  const opts = ask.options;
  let sel = Math.max(0, opts.findIndex(o => !o.disabled));
  let scroll = 0;
  const visRows = 8;

  const ensureVisible = () => {
    if (sel < scroll) scroll = sel;
    if (sel >= scroll + visRows) scroll = sel - visRows + 1;
  };

  return {
    blocksBoard: true,
    update() {
      if (input.dirY !== 0 && opts.length > 0) {
        sel = (sel + input.dirY + opts.length) % opts.length;
        ensureVisible();
        audio.ui('hover');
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
      const w = 780;
      const h = 472;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);
      const rowY0 = y + 84;
      const rowH = 40;
      for (let i = 0; i < Math.min(visRows, opts.length - scroll); i++) {
        const idx = scroll + i;
        if (input.hitTap(x + 22, rowY0 + i * rowH, w - 44, rowH - 4)) {
          input.consumeTap();
          sel = idx;
          if (!opts[idx].disabled) {
            audio.ui('yes');
            resolve(opts[idx].value);
          } else {
            audio.ui('error');
          }
          return;
        }
      }
      if (ask.cancellable && input.hitTap(x + w * 0.5 - 70, y + h - 52, 140, 38)) {
        input.consumeTap();
        audio.ui('no');
        resolve(-1);
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(150, 8, 14, 38));
      const w = 780;
      const h = 472;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);
      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 280, 38, T(ask.title));

      // Column header
      const hx = x + 22;
      const hy = y + 50;
      const hw = w - 44;
      draw.roundRect(hx, hy, hw, 28, 8, argb(210, 14, 32, 74));
      draw.text('股票名稱', hx + 16, hy + 6, 13, 0xffffea9a, 0);
      draw.text('現價', hx + 210, hy + 6, 13, 0xffffea9a, 0);
      draw.text('漲跌', hx + 318, hy + 6, 13, 0xffffea9a, 0);
      draw.text('近 30 天走勢', hx + 432, hy + 6, 13, 0xffffea9a, 0);
      draw.text('你的持股', hx + 602, hy + 6, 13, 0xffffea9a, 0);

      const m = game.stocks;
      const cur = m.cursor ?? 0;
      const rowY0 = y + 84;
      const rowH = 40;

      for (let i = 0; i < Math.min(visRows, opts.length - scroll); i++) {
        const idx = scroll + i;
        const o = opts[idx];
        const st = m.stocks[o.value];
        const ry = rowY0 + i * rowH;
        const isSel = idx === sel;

        draw.roundRect(
          hx,
          ry,
          hw,
          rowH - 4,
          10,
          isSel ? 0xfffff2b4 : i % 2 === 0 ? 0xfff8f4ea : 0xffede6d6,
        );
        if (isSel) draw.strokeRoundRect(hx, ry, hw, rowH - 4, 10, 2.5, 0xffe89614);

        const nameCol = o.disabled ? 0xff9a9080 : 0xff1f2430;
        draw.textFit(T(o.label), hx + 14, ry + 10, 178, 14, nameCol, 0, 'left');

        if (st) {
          const diff = st.price - st.prevClose;
          const pct = st.prevClose ? (diff / st.prevClose) * 100 : 0;
          const chgCol = diff > 0 ? 0xffcf1f2c : diff < 0 ? 0xff15803d : 0xff5a6272;
          draw.textFit(formatPrice(st.price), hx + 196, ry + 10, 96, 14, 0xff1e2a44, 0, 'right');
          const arrow = diff > 0 ? '▲' : diff < 0 ? '▼' : '－';
          draw.textFit(`${arrow}${Math.abs(pct).toFixed(1)}%`, hx + 306, ry + 10, 98, 13, chgCol, 0, 'left');

          // 30-day sparkline (seed prevClose -> price on Day 1 so trend line always renders cleanly!)
          const hist: number[] = [];
          for (let k = 0; k < 144; k++) {
            const v = st.history[(cur + k) % 144];
            if (v) hist.push(v);
          }
          if (!hist.length && st.prevClose > 0) hist.push(st.prevClose);
          if (!hist.length || hist[hist.length - 1] !== st.price) hist.push(st.price);
          if (hist.length === 1 && st.prevClose > 0) hist.unshift(st.prevClose);
          const tail = hist.slice(-30);
          const sx0 = hx + 422;
          const sy0 = ry + 6;
          const sw = 148;
          const sh = rowH - 16;
          draw.roundRect(sx0, sy0, sw, sh, 4, argb(30, 20, 40, 80));
          if (tail.length >= 2) {
            let lo = tail[0];
            let hi = tail[0];
            for (const v of tail) {
              if (v < lo) lo = v;
              if (v > hi) hi = v;
            }
            const span = Math.max(1, hi - lo);
            const lineCol = tail[tail.length - 1] >= tail[0] ? 0xffd62230 : 0xff188c42;
            for (let k = 1; k < tail.length; k++) {
              const x1 = sx0 + 4 + ((k - 1) / (tail.length - 1)) * (sw - 8);
              const y1 = sy0 + sh - 3 - ((tail[k - 1] - lo) / span) * (sh - 6);
              const x2 = sx0 + 4 + (k / (tail.length - 1)) * (sw - 8);
              const y2 = sy0 + sh - 3 - ((tail[k] - lo) / span) * (sh - 6);
              draw.smoothLine(x1, y1, x2, y2, 1.8, lineCol);
            }
          } else if (tail.length === 1) {
            const midY = sy0 + sh * 0.5;
            draw.smoothLine(sx0 + 6, midY, sx0 + sw - 6, midY, 1.6, 0xff708098);
          }

          const mine = m.holding(ask.p, o.value).shares;
          draw.textFit(
            mine > 0 ? `持有 ${mine.toLocaleString('en-US')}` : '—',
            hx + 586,
            ry + 10,
            138,
            13,
            mine > 0 ? 0xff164a9a : 0xff9a9284,
            0,
            'right',
          );
        }
      }

      if (ask.cancellable) {
        draw.candyButton(x + w * 0.5 - 70, y + h - 52, 140, 38, '取消', 'ghost', { px: 14 });
      }
    },
  };
}

// ===========================================================================
// 5. Authentic 640x480 Hospital & Prison Bail Scene (`choose:bail`, Panel#65 / #63)
// Exact upstream bail.ts coordinates, beds, iron bars, bobbing nurse & farewell!
// ===========================================================================
const HOSPITAL_SLOTS: readonly [number, number][] = [
  [297, 1], [297, 121], [297, 241], [297, 361],
  [481, 1], [481, 121], [481, 241], [481, 361],
];
const PRISON_SLOTS: readonly [number, number][] = [
  [33, 24], [185, 24], [336, 24], [487, 24],
  [33, 183], [185, 183], [336, 183], [487, 183],
];
const BAIL_THANKS = [
  '謝謝你！你真是我的\n再生父母！',
  '我先走了！大恩大德\n來日再報！',
  '太感激了！我一定會\n報答你的！',
  '受人點水之恩，\n必當湧泉以報！',
];

export function createBailModal(game: Game, ask: ChooseAsk, resolve: (v: number) => void): ModalView {
  const me = game.players[ask.p];
  const prison = ask.title.includes('監') || ask.title.includes('监');
  const place = prison ? 'prison' : 'hospital';
  const panelRes = prison ? 63 : 65;
  const slots = prison ? PRISON_SLOTS : HOSPITAL_SLOTS;
  bank.warmSprite('Panel', panelRes, false);
  audio.pushTheme(prison ? Theme.prison : Theme.hospital);

  const byVal = new Map<number, Option>(ask.options.map(o => [o.value, o]));
  const isP = (v: number) => v < game.npcBase;
  const npcIdx = (v: number) => v - game.npcBase;
  const priceOf = (v: number) => (isP(v) ? 30 : 300);
  const nameOf = (v: number) => (isP(v) ? game.name(v) : NPC_NAMES[npcIdx(v)] ?? '特殊人物');
  const daysOf = (v: number) => (isP(v) ? ((game.players[v]?.[place] ?? 0) & 0x7f) + 1 : 0);

  const actors = game.npcBase === 4 ? [0, 1, 2, 3, 4, 5, 6, 7] : ask.options.map(o => o.value).slice(0, 8);
  const validIndices = actors.map((v, i) => (byVal.has(v) ? i : -1)).filter(i => i >= 0);
  let selSlot = validIndices[0] ?? 0;
  let pickedVal = -1;
  let busy = false;
  let closeAt = 0;
  let finalVal = -1;
  let sayLine = prison ? '探監時間到了。\n要保釋誰呢？' : '您好！請問您要替誰\n辦理出院手續？';

  const STAGE_SCALE = SCREEN_H / 480;
  const STAGE_W640 = Math.round(640 * STAGE_SCALE); // 725
  const STAGE_OX = Math.round((SCREEN_W - STAGE_W640) * 0.5); // 117
  const sx = (vx: number) => STAGE_OX + vx * STAGE_SCALE;
  const sy = (vy: number) => vy * STAGE_SCALE;

  const THANKS_VOICE = [124, 125, 123, 126];
  bank.warmSprite('Panel', 64, false);
  let freedNpc = -1;
  let nurseBye = false;

  const beginExit = (v: number, line: string, delayMs: number) => {
    if (busy) return;
    busy = true;
    finalVal = v;
    sayLine = line;
    closeAt = host.now() + delayMs;
    if (v >= 0 && !isP(v)) {
      const ni = npcIdx(v);
      freedNpc = ni;
      const thank = BAIL_THANKS[ni];
      if (thank) sayLine = thank;
      if (THANKS_VOICE[ni]) audio.speak(THANKS_VOICE[ni]);
    } else if (v < 0 && !prison) {
      nurseBye = true;
    }
  };

  const selectSlot = (idx: number) => {
    const v = actors[idx];
    const o = byVal.get(v);
    if (!o) return;
    selSlot = idx;
    if (o.disabled || (me?.points ?? 0) < priceOf(v)) {
      pickedVal = -1;
      audio.ui('error');
      sayLine = '抱歉！你的點數不足！';
      return;
    }
    pickedVal = v;
    audio.ui('click');
    const days = isP(v) ? `還剩${daysOf(v)}天・` : '';
    sayLine = `要保釋${nameOf(v)}嗎？\n${days}保釋點數${priceOf(v)}點`;
  };

  const confirmBail = () => {
    if (pickedVal < 0 || busy) return;
    audio.ui('yes');
    beginExit(pickedVal, prison ? '手續辦好了，\n可以出獄了！' : 'ＯＫ！您的朋友已經\n可以出院了！', 1100);
  };

  const leaveScene = () => {
    if (busy) return;
    audio.ui('no');
    beginExit(-1, prison ? '下次再來探望吧！' : '要保重身體喔！', 650);
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (busy) {
        if (nowMs >= closeAt || (nowMs >= closeAt - 650 && (input.confirm || input.cancel || input.tapped))) {
          if (input.tapped) input.consumeTap();
          audio.popTheme();
          resolve(finalVal);
        }
        return;
      }
      if (input.dirX !== 0 || input.dirY !== 0) {
        if (validIndices.length > 0) {
          const cur = Math.max(0, validIndices.indexOf(selSlot));
          const step = prison
            ? (input.dirX !== 0 ? input.dirX : input.dirY * 4)
            : (input.dirY !== 0 ? input.dirY : input.dirX * 4);
          selSlot = validIndices[(cur + step + validIndices.length * 4) % validIndices.length];
          audio.ui('hover');
        }
      }
      if (input.confirm) {
        if (pickedVal >= 0 && actors[selSlot] === pickedVal) {
          confirmBail();
        } else if (byVal.has(actors[selSlot])) {
          selectSlot(selSlot);
        }
        return;
      }
      if (input.cancel) {
        if (pickedVal >= 0) {
          pickedVal = -1;
          sayLine = prison ? '探監時間到了。\n要保釋誰呢？' : '您好！請問您要替誰\n辦理出院手續？';
          audio.ui('no');
        } else {
          leaveScene();
        }
        return;
      }
      // Touch hits on the 8 real beds / cells in 640x480 stage
      const sw = prison ? 121 : 147;
      const sh = prison ? 137 : 102;
      for (let k = 0; k < 8; k++) {
        const [bx, by] = slots[k];
        if (input.hitTap(sx(bx), sy(by), sw * STAGE_SCALE, sh * STAGE_SCALE)) {
          input.consumeTap();
          if (byVal.has(actors[k])) {
            if (pickedVal === actors[k]) confirmBail();
            else selectSlot(k);
          }
          return;
        }
      }
      // Action buttons in right bezel or lower floor
      if (pickedVal >= 0 && input.hitTap(STAGE_OX + STAGE_W640 + 10, 398, 98, 42)) {
        input.consumeTap();
        confirmBail();
        return;
      }
      if (input.hitTap(STAGE_OX + STAGE_W640 + 10, 454, 98, 42)) {
        input.consumeTap();
        leaveScene();
        return;
      }
    },
    render(nowMs) {
      // Atmospheric dark side bezels
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, prison ? 0xff161b28 : 0xff142842, 0xff090e1a);
      draw.roundRect(STAGE_OX - 3, 0, STAGE_W640 + 6, SCREEN_H, 2, 0xffffd25a);

      // Authentic 640x480 Hospital (Panel#65.0) or Prison (Panel#63.0) background!
      draw.pushClip(STAGE_OX, 0, STAGE_W640, SCREEN_H);
      bank.drawSprite('Panel', panelRes, 0, STAGE_OX, 0, STAGE_SCALE, 0xffffffff, false, true);

      // 8 real beds / cells with actual patients/prisoners & real iron bars!
      const sw = prison ? 121 : 147;
      const sh = prison ? 137 : 102;
      for (let k = 0; k < 8; k++) {
        const v = actors[k] ?? -1;
        const [bx, by] = slots[k];
        const o = byVal.get(v);
        if (!o) {
          if (prison) bank.drawSprite('Panel', 63, 4, sx(bx), sy(by), STAGE_SCALE);
          continue;
        }
        const isSel = k === selSlot;
        const isPicked = pickedVal === v && pickedVal >= 0;
        const isLeaving = busy && finalVal === v;
        if (!isLeaving) {
          const frame = isP(v) ? (prison ? 5 : 14) + game.players[v].character : (prison ? 13 : 22) + npcIdx(v) + 4;
          bank.drawSprite('Panel', panelRes, frame, sx(bx), sy(by), STAGE_SCALE, o.disabled ? 0xbb999999 : 0xffffffff);
        } else if (prison) {
          bank.drawSprite('Panel', 63, 4, sx(bx), sy(by), STAGE_SCALE);
        }
        if (prison && !isLeaving) {
          bank.drawSprite('Panel', 63, 3, sx(bx), sy(by), STAGE_SCALE);
        }
        if (isPicked || isSel) {
          draw.strokeRoundRect(
            sx(bx) + 2,
            sy(by) + 2,
            sw * STAGE_SCALE - 4,
            sh * STAGE_SCALE - 4,
            10,
            isPicked ? 3.5 : 2.5,
            isPicked ? 0xff7cff88 : 0xffffe65a,
          );
        }
        // Crisp upstream name plate on the bed / under the cell
        const px = prison ? sx(bx + 4) : sx(bx + 42);
        const py = prison ? sy(by + 112) : sy(by + 76);
        const pw = (prison ? 113 : 102) * STAGE_SCALE;
        draw.roundRect(px, py, pw, 22, 8, argb(205, 16, 26, 56));
        const plateTxt = isP(v) ? `${nameOf(v)} ${daysOf(v)}天` : nameOf(v);
        draw.textFit(T(plateTxt), px + 4, py + 4, pw - 8, 12, isPicked ? 0xff7cff88 : 0xfffff2b4, 0, 'center');
      }

      // Freed NPC walking out (Panel#64 at (365,450) prison / (420,450) hospital, upstream bail.ts:168!)
      if (freedNpc >= 0) {
        bank.drawSprite('Panel', 64, freedNpc, sx(prison ? 365 : 420), sy(450), STAGE_SCALE);
      }

      // Gently bobbing Nurse (#65.4 at (104,110)) or Farewell Nurse (#65.9 at (91,112))
      if (!prison) {
        if (nurseBye) {
          bank.drawSprite('Panel', 65, 9, sx(91), sy(112), STAGE_SCALE);
        } else {
          const bob = Math.sin(nowMs * 0.004) * 3.5;
          bank.drawSprite('Panel', 65, 4, sx(104), sy(110) + bob, STAGE_SCALE);
        }
      }

      // Original Speech Cloud (#65.2 / #63.1, or small cloud #65.1 / #63.1 near freed NPC, optical BUBBLE_BODY!)
      const npcCloud = freedNpc >= 0;
      const [spx, spy, spw, sph] = npcCloud
        ? (prison ? [178, 136, 248, 110] : [130, 150, 248, 110])
        : (prison ? [196, 312, 248, 110] : [8, 8, 280, 100]);
      const sayFrame = npcCloud ? 1 : (prison ? 1 : 2);
      const bKey = `Panel/${panelRes}/${sayFrame}`;
      const bCenter =
        bKey === 'Panel/63/1' ? [0.5, 0.427]
        : bKey === 'Panel/65/1' ? [0.498, 0.428]
        : [0.5, 0.5];
      if (!bank.drawSpriteInBox('Panel', panelRes, sayFrame, sx(spx), sy(spy), spw * STAGE_SCALE, sph * STAGE_SCALE, 0xffffffff, false, 'stretch')) {
        draw.cloudBox(sx(spx), sy(spy), spw * STAGE_SCALE, sph * STAGE_SCALE);
      }
      const sayLines = T(sayLine).split('\n');
      const sayCy = sy(spy) + sph * STAGE_SCALE * bCenter[1] - (sayLines.length * 19) * 0.5;
      sayLines.forEach((ln, li) => {
        draw.textCenter(ln, sx(spx) + spw * STAGE_SCALE * bCenter[0], sayCy + li * 19, 14, 0xff2b1608, 0, false);
      });

      // Original Hover Price Tooltip (#65.3 / #63.2) with optical BUBBLE_BODY {0.443,0.5} / {0.588,0.506}
      if (pickedVal >= 0 && !busy) {
        const k = actors.indexOf(pickedVal);
        if (k >= 0 && !(prison && k >= 4)) {
          const [bx, by] = slots[k];
          const [tx, ty] = prison ? [bx + 20, by + 120] : [bx - 80, by];
          const tw = (prison ? 100 : 98) * STAGE_SCALE;
          const th = 95 * STAGE_SCALE;
          bank.drawSpriteInBox('Panel', panelRes, prison ? 2 : 3, sx(tx), sy(ty), tw, th, 0xffffffff, false, 'contain');
          const tCx = sx(tx) + tw * (prison ? 0.588 : 0.443);
          const tCy = sy(ty) + th * (prison ? 0.506 : 0.5);
          draw.textCenter(T(nameOf(pickedVal)), tCx, tCy - 24, 12, 0xff2a1400, 0, false);
          draw.textCenter('保釋點數', tCx, tCy - 8, 11, 0xff5a3818, 0);
          draw.textCenter(`${priceOf(pickedVal)}點`, tCx, tCy + 8, 14, 0xffb82020, 0, false);
        }
      }

      // Original Points Plate (#65.30 at (8,432) / #63.21 at (542,432))
      const [ptx, pty] = prison ? [542, 432] : [8, 432];
      bank.drawSprite('Panel', panelRes, prison ? 21 : 30, sx(ptx), sy(pty), STAGE_SCALE);
      draw.textRight(String(me?.points ?? 0), sx(ptx + 84), sy(pty + 10), 15, 0xfffff28a, 1, false);
      draw.popClip();

      // Left / Right Bezel clean HUD & Controls
      if (me) {
        draw.roundedPortrait(me.character, 27, 28, 62, 62, 0xffffd85a);
        draw.textFit(T(game.name(me.id)), 6, 98, 104, 12, 0xfffff0a6, 1, 'center');
      }
      draw.textCenter(prison ? '探監保釋' : '醫院探病', 58, 130, 15, 0xffbfe0ff, 1);
      draw.textWrap('玩家保釋 30點\nNPC保釋 300點', 8, 162, 100, 12, 0xffc8daf8, 4, 0, true, 3);

      draw.textCenter('你的點券', STAGE_OX + STAGE_W640 + 58, 44, 12, 0xffbfe0ff, 0);
      draw.textCenter(String(me?.points ?? 0), STAGE_OX + STAGE_W640 + 58, 66, 20, 0xffffe664, 1, false);
      if (pickedVal >= 0 && !busy) {
        draw.candyButton(STAGE_OX + STAGE_W640 + 10, 398, 98, 42, `保釋(${priceOf(pickedVal)})`, 'yes', { focused: true, px: 12 });
      }
      draw.candyButton(STAGE_OX + STAGE_W640 + 10, 454, 98, 42, '離開', 'ghost', { px: 12 });
    },
  };
}

// ===========================================================================
// 6. Authentic 640x480 Animated Magic House (`choose:magic` + `magic` fx, Panel#18)
// 1:1 upstream magic.ts: giant circle, 12 symbols, teller pose #18.1 -> #18.2,
// glowing eyes, crystal ball #18.11..22, ornate labels #18.6/7/9/10 & 1750ms spell!
// ===========================================================================
const MAGIC_GROUP_LINES = [
  '財產最多的人', '土地最多的人', '房屋最多的人', '現金最多的人',
  '存款最多的人', '點券最多的人', '走路的人', '騎機車的人',
  '開汽車的人', '神明附身的人', '所有男生', '所有女生',
];
const MAGIC_SYMBOLS: readonly [number, number][] = [
  [322, 91], [414, 82], [453, 157], [509, 242], [458, 314], [415, 387],
  [322, 394], [239, 393], [188, 316], [131, 222], [184, 161], [225, 83],
];
const MAGIC_LABELS: readonly [number, number, number][] = [
  [9, 208, 167], [10, 510, 150], [7, 545, 88], [7, 568, 147],
  [7, 550, 234], [7, 510, 320], [7, 422, 320], [6, 134, 318],
  [6, 92, 250], [6, 72, 130], [6, 77, 85], [9, 122, 154],
];
const MAGIC_INTRO_LINES = [
  '進來魔法屋，就得\n完全照我的指示！',
  '我選出符合條件的人。',
  '你來決定他們的命運～',
];
const MAGIC_GOOD_SPELLS = new Set([4, 5, 6]);
// Upstream bubble-text.ts:38-41 optical text centers for Panel#18.(6, 7, 9, 10)
const MAGIC_PLAQUE_CENTER: Record<number, readonly [number, number]> = {
  6: [0.488, 0.465],
  7: [0.515, 0.473],
  9: [0.478, 0.524],
  10: [0.508, 0.527],
};
const MAGIC_RUNES = '✦✧◇◆✶✷✸✹✺❂☽☾✡⚝';

export function createMagicHouseModal(
  game: Game,
  ask: ChooseAsk,
  resolve: (v: number) => void,
  autoChoice?: number,
): ModalView {
  const mapId = game.settings.mapId;
  const cnTheme: 'changan' | 'qingming' | 'nanjing' | null =
    mapId === 110 ? 'changan' : mapId === 111 ? 'qingming' : mapId === 112 ? 'nanjing' : null;
  const isJqMagic = mapId === 107;
  const cnTempleName = cnTheme === 'changan' ? '玄都觀' : cnTheme === 'qingming' ? '上清宮' : cnTheme === 'nanjing' ? '朝天宮' : '';
  const cnArtBase = cnTheme ? `maps/remake/${cnTheme}/magic` : '';
  if (cnTheme) {
    bank.pic(`${cnArtBase}/hall.png`, false);
    for (let i = 0; i < 12; i++) bank.pic(`${cnArtBase}/t${i}.png`, false);
  } else {
    bank.warmSpriteFrame('Panel', 18, 0, false);
    bank.queueBgSprite('Panel', 18);
  }
  audio.pushTheme(Theme.magic);

  const txt = ask.text ?? '';
  let groupIdx = 0;
  for (let i = 0; i < MAGIC_GROUPS.length; i++) {
    if (txt.includes(MAGIC_GROUPS[i]) || txt.includes(MAGIC_GROUP_LINES[i])) {
      groupIdx = i;
      break;
    }
  }
  const namesMatch = txt.match(/（(.*)）/)?.[1] ?? '';
  const targetNames = namesMatch ? namesMatch.split('、').filter(Boolean) : [];
  const targets = game.players.filter(q => targetNames.includes(game.name(q.id)));

  const STAGE_SCALE = SCREEN_H / 480;
  const STAGE_W640 = Math.round(640 * STAGE_SCALE); // 725
  const STAGE_OX = Math.round((SCREEN_W - STAGE_W640) * 0.5); // 117
  const sx = (vx: number) => STAGE_OX + vx * STAGE_SCALE;
  const sy = (vy: number) => vy * STAGE_SCALE;
  const pace = prefs.speed === 0 ? 1.0 : prefs.speed === 1 ? 0.65 : 0.42;
  const plaqueMetrics = new Float32Array(4);

  // Deterministic 90 sparks matching upstream magic.ts:70
  let rSeed = 0x4d414749;
  const rnd = () => {
    rSeed = (rSeed * 1103515245 + 12345) & 0x7fffffff;
    return rSeed / 0x7fffffff;
  };
  const sparks = Array.from({ length: 90 }, (_, i) => ({
    a: rnd() * Math.PI * 2,
    d: 120 + rnd() * 150,
    t0: 250 + rnd() * 800,
    sp: 0.6 + rnd() * 0.8,
    col: [0xffffe68c, 0xffbea0ff, 0xff8ce6ff][i % 3],
  }));

  type MgPhase = 'intro' | 'eyes' | 'group' | 'pick' | 'chant' | 'spell';
  let phase: MgPhase = 'intro';
  let introStep = 0;
  let introSkipped = false;
  let phaseAt = host.now();
  let sel = 0;
  let pick = -1;
  const CN_INTRO_LINES = cnTheme
    ? [`進了${cnTempleName}，就得\n完全照本道的指示！`, '本道替你選出\n符合條件的人。', '你來決定他們的命運∼']
    : MAGIC_INTRO_LINES;
  let sayLine = CN_INTRO_LINES[0];
  let sayUntil = 0;
  let showBall = false;
  let autoPicked = false;
  let resolved = false;

  const finish = (val: number) => {
    if (resolved) return;
    resolved = true;
    audio.stopSpeech();
    audio.popTheme();
    resolve(val);
  };

  // Speak Fortune Teller voice lines matching upstream voices.ts:91-111 (#0037..#0041, #0046..#0057)!
  const setSay = (line: string, hideAfterMs = 0, voiceId?: number) => {
    sayLine = line;
    sayUntil = hideAfterMs > 0 ? host.now() + hideAfterMs : 0;
    if (voiceId !== undefined) {
      audio.speak(voiceId);
    } else if (line) {
      audio.speakLine(undefined, line);
    }
  };
  // Speak initial greeting immediately on enter (#0037 "進來魔法屋，就得完全照我的指示！")
  audio.speak(37);

  const beginCast = () => {
    if (phase !== 'pick' || pick < 0) return;
    phase = 'chant';
    phaseAt = host.now();
    // Iconic chant voice #0041 "天靈靈地靈靈～"
    setSay('天靈靈地靈靈～', 0, 41);
  };

  const chooseSym = (i: number) => {
    if (phase !== 'pick') return;
    if (pick === i && autoChoice === undefined) {
      beginCast();
      return;
    }
    audio.sfx(Sfx.magic);
    sel = i;
    pick = i;
    if (autoChoice !== undefined) {
      sayLine = `${game.name(ask.p)}選擇了\n「${MAGIC_NAMES[i] ?? ''}」`;
      sayUntil = 0;
    } else {
      sayLine = `「${MAGIC_NAMES[i] ?? ''}」\n就決定是這個嗎？`;
      sayUntil = host.now() + 2000;
    }
  };

  // Upstream magic.ts:416-436: tapping during intro fast-forwards into the glowing-eyes beat (300ms) -> crystal ball + group voice!
  const fastForwardIntro = () => {
    if (phase === 'intro') {
      introSkipped = true;
      audio.stopSpeech();
      phase = 'eyes';
      phaseAt = host.now();
    } else if (phase === 'eyes') {
      phase = 'group';
      phaseAt = host.now();
      showBall = true;
      setSay(MAGIC_GROUP_LINES[groupIdx] ?? '', 0, 46 + groupIdx);
    } else if (phase === 'group') {
      showBall = true;
      phase = 'pick';
      phaseAt = host.now();
      if (autoChoice === undefined) setSay('嘿～輪到你了！', 2000, 40);
    }
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      const el = nowMs - phaseAt;
      if (phase === 'intro') {
        const lines = autoChoice === undefined ? CN_INTRO_LINES : CN_INTRO_LINES.slice(0, 2);
        if (input.confirm || input.cancel || input.tapped) {
          if (input.tapped) input.consumeTap();
          fastForwardIntro();
          return;
        }
        if (el >= Math.round(1500 * pace)) {
          introStep++;
          phaseAt = nowMs;
          if (introStep >= lines.length) {
            phase = 'eyes';
          } else {
            setSay(lines[introStep], 0, 37 + introStep);
          }
        }
        return;
      }
      if (phase === 'eyes') {
        if (input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          fastForwardIntro();
          return;
        }
        const eyesMs = Math.round((introSkipped ? 300 : 900) * pace);
        if (el >= eyesMs) {
          phase = 'group';
          phaseAt = nowMs;
          showBall = true;
          // Upstream magic.ts:428: plays Fortune Teller group voice #0046..#0057 (NO spurious Sfx.magic!)
          setSay(MAGIC_GROUP_LINES[groupIdx] ?? '', 0, 46 + groupIdx);
        }
        return;
      }
      if (phase === 'group') {
        if (input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          fastForwardIntro();
          return;
        }
        if (el >= Math.round(1300 * pace)) {
          phase = 'pick';
          phaseAt = nowMs;
          // Upstream magic.ts:435 / cn-magic.ts:27: human turn prompt!
          if (autoChoice === undefined) setSay(cnTheme ? '輪到你了，請選一道符！' : '嘿～輪到你了！', cnTheme ? 0 : Math.round(2000 * pace), 40);
        }
        return;
      }
      if (phase === 'pick') {
        if (autoChoice !== undefined) {
          const waitPick = Math.round((introSkipped ? 300 : 700) * pace);
          if (!autoPicked && el >= waitPick) {
            autoPicked = true;
            chooseSym(clamp(autoChoice, 0, 11));
            phaseAt = nowMs;
          } else if (autoPicked && (el >= Math.round(1800 * pace) || input.confirm || input.tapped)) {
            if (input.tapped) input.consumeTap();
            beginCast();
          }
          return;
        }
        // D-pad moves cursor silently with crisp UI hover chime; {OK} selects (plays Sfx.magic) and 2nd {OK} casts!
        if (input.right || input.down) {
          sel = (sel + 1) % 12;
          audio.ui('hover');
        } else if (input.left || input.up) {
          sel = (sel + 11) % 12;
          audio.ui('hover');
        }
        if (input.confirm) {
          if (pick === sel && pick >= 0) beginCast();
          else chooseSym(sel);
          return;
        }
        // Direct touch hit on any of the 12 magic symbols around the circle!
        if (input.tapped) {
          if (cnTheme) {
            if (pick >= 0 && input.hitTap(678, 444, 226, 66)) {
              input.consumeTap();
              beginCast();
              return;
            }
            const rCx = 480, rCy = 198, rRx = 290, rRy = 148;
            let hitIdx = -1;
            let bestD = 54;
            for (let i = 0; i < 12; i++) {
              const a = ((-90 + i * 30) * Math.PI) / 180;
              const tx = rCx + rRx * Math.cos(a);
              const ty = rCy + rRy * Math.sin(a);
              const d = Math.hypot(input.tapX - tx, input.tapY - ty);
              if (d < bestD) {
                bestD = d;
                hitIdx = i;
              }
            }
            input.consumeTap();
            if (hitIdx >= 0) chooseSym(hitIdx);
            return;
          }
          // Cast button hit
          if (pick >= 0 && input.hitTap(sx(498), sy(424), 132 * STAGE_SCALE, 46 * STAGE_SCALE)) {
            input.consumeTap();
            beginCast();
            return;
          }
          const gx = (input.tapX - STAGE_OX) / STAGE_SCALE;
          const gy = input.tapY / STAGE_SCALE;
          let hitIdx = -1;
          let bestD = 46;
          for (let i = 0; i < 12; i++) {
            const tx = MAGIC_SYMBOLS[i][0], ty = MAGIC_SYMBOLS[i][1];
            const d = Math.hypot(gx - tx, gy - ty);
            if (d < bestD) {
              bestD = d;
              hitIdx = i;
            }
          }
          input.consumeTap();
          if (hitIdx >= 0) chooseSym(hitIdx);
          return;
        }
        return;
      }
      if (phase === 'chant') {
        if (el >= Math.round(1400 * pace)) {
          phase = 'spell';
          phaseAt = nowMs;
          audio.sfx(Sfx.deathSummon);
        }
        return;
      }
      if (phase === 'spell') {
        if (el >= 1750) {
          finish(pick >= 0 ? pick : 0);
        }
      }
    },
    render(nowMs) {
      if (cnTheme) {
        // 1:1 Android 1.4.2 cn-magic.ts + cn-magic.css full-bleed 960x544 altar hall (玄都觀 / 上清宮 / 朝天宮)!
        const isMing = cnTheme === 'nanjing';
        if (!bank.drawPicInBox(`${cnArtBase}/hall.png`, 0, 0, SCREEN_W, SCREEN_H, 'cover')) {
          draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff2b1e16, 0xff140d0a);
        }
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(62, 12, 6, 4));

        const rCx = 480, rCy = 198, rRx = 290, rRy = 148;
        const casting = phase === 'spell';
        const castU = casting ? clamp((nowMs - phaseAt) / 1700, 0, 1) : 0;

        // Subtle golden elliptical orbit ring (.cnm-path)
        draw.strokeEllipse(rCx, rCy, rRx, rRy, 2.2, argb(100, 255, 214, 120), 48);

        // Center Oracle over bronze 八卦 disc (.cnm-oracle: glowing radial halo, NO opaque dark box!)
        if (showBall) {
          const haloScale = casting ? 1 + castU * 1.45 : 1 + 0.04 * Math.sin(nowMs * 0.004);
          draw.softGlowCircle(rCx, rCy, 118 * haloScale, isMing ? 0x8ccdff : 0xffd878, casting ? 215 : 140, true);
          draw.textCenter('－ 天機所示 －', rCx, rCy - 56, 13, 0xffffe3a0, 1);
          draw.textCenter(T(MAGIC_GROUP_LINES[groupIdx] ?? ''), rCx, rCy - 32, 24, 0xfffff3c8, 1);
          if (prefs.magicHint === 0 && targets.length > 0) {
            const showN = Math.min(targets.length, 5);
            const pills = targets.slice(0, showN).map(tq => {
              const nm = T(game.name(tq.id));
              return { tq, nm, pw: Math.max(70, texts.measure(nm, 12, 0, false) + 34) };
            });
            const gap = 8;
            const totW = pills.reduce((a, b) => a + b.pw, 0) + (pills.length - 1) * gap;
            let px = Math.round(rCx - totW * 0.5);
            const py = rCy + 8;
            for (const p of pills) {
              draw.roundRect(px, py, p.pw, 26, 13, argb(210, 40, 14, 8));
              draw.strokeRoundRect(px, py, p.pw, 26, 13, 1.5, 0xffe6b448);
              draw.circlePortrait(p.tq.character, px + 13, py + 13, 10, rgb(CHARACTERS[p.tq.character]?.color ?? 0xffe14a, 255), 0xfffff3c8);
              draw.text(p.nm, px + 27, py + 6, 12, 0xffffe3a0, 0, false);
              px += p.pw + gap;
            }
          }
        }

        // 12 talisman tokens evenly on the elliptical altar ring (.cnm-tok + .cnm-nm)
        for (let i = 0; i < 12; i++) {
          const a = ((-90 + i * 30) * Math.PI) / 180;
          const tx = rCx + rRx * Math.cos(a);
          const ty = rCy + rRy * Math.sin(a);
          const isPicked = (phase === 'pick' || phase === 'chant' || phase === 'spell') && pick === i;
          const isHover = phase === 'pick' && autoChoice === undefined && sel === i && pick < 0;
          const on = isPicked || isHover;
          const castPulse = casting ? 1 + 0.08 * Math.sin(nowMs * 0.014 + i) : 1;
          const tokSz = (isPicked ? 68 : isHover ? 60 : 54) * castPulse;
          if (on || casting) {
            draw.softGlowCircle(tx, ty, tokSz * 0.85, isPicked ? 0xffd36a : 0xffb848, isPicked ? 220 : 140, true);
          }
          bank.drawPicInBox(`${cnArtBase}/t${i}.png`, tx - tokSz * 0.5, ty - tokSz * 0.5, tokSz, tokSz, 'contain');

          const nm = T(MAGIC_NAMES[i] ?? '');
          const nw = Math.max(76, Math.min(112, texts.measure(nm, 12, 0, false) + 18));
          const nh = 21;
          const ny = Math.round(ty + tokSz * 0.44 + (isPicked ? 5 : 2));
          draw.roundRect(tx - nw * 0.5 - 1.5, ny - 1.5, nw + 3, nh + 3, 7, 0xff5a3208);
          draw.roundRect(tx - nw * 0.5, ny, nw, nh, 6, on ? 0xfffff1c8 : 0xffe6b448);
          draw.roundRectGradV(
            tx - nw * 0.5 + 1.5,
            ny + 1.5,
            nw - 3,
            nh - 3,
            5,
            on ? 0xffffe9a8 : isMing ? 0xff285696 : 0xff7e1712,
            on ? 0xffe0b24a : isMing ? 0xff14305c : 0xff560b08,
          );
          draw.textFit(nm, tx - nw * 0.5 + 4, ny + 3, nw - 8, 12, on ? 0xff5a2a00 : 0xffffe3a0, on ? 0 : 1, 'center');
        }

        // Bottom-left Tang/Song/Ming red-lacquer (or cobalt) double-gold-rim speech frame (.cn-frame.cnm-say)
        if (sayLine) {
          const sx0 = 52, sy0 = 434, sw = 590, sh = 86;
          draw.roundRect(sx0 - 5, sy0 - 5, sw + 10, sh + 10, 15, 0xff5a3208);
          draw.roundRect(sx0 - 3, sy0 - 3, sw + 6, sh + 6, 13, 0xffe6b448);
          draw.roundRect(sx0, sy0, sw, sh, 11, 0xff7a4a10);
          draw.roundRect(sx0 + 2, sy0 + 2, sw - 4, sh - 4, 9, 0xffffe08a);
          draw.roundRectGradV(
            sx0 + 4.5,
            sy0 + 4.5,
            sw - 9,
            sh - 9,
            7,
            isMing ? 0xff2a5a9a : 0xffa3221a,
            isMing ? 0xff12305a : 0xff6e0f0b,
          );
          draw.strokeRoundRect(sx0 + 8, sy0 + 8, sw - 16, sh - 16, 5, 1.2, argb(180, 255, 214, 120));
          // Golden 「道長」 tab (.cnm-rib)
          draw.roundRect(sx0 + 18, sy0 - 15, 76, 26, 6, 0xff7a4a10);
          draw.roundRectGradV(sx0 + 20, sy0 - 13, 72, 22, 5, 0xffffe9a8, 0xffe0b24a);
          draw.textCenter('道長', sx0 + 56, sy0 - 10, 15, 0xff5a2a00, 0);
          draw.textWrap(T(sayLine), sx0 + 24, sy0 + 20, sw - 48, 20, 0xffffe3a0, 5, 1, false, 2);
        }

        // Bottom-right .cn-btn.cnm-cast (「施　法」)
        if (phase === 'pick' && pick >= 0 && autoChoice === undefined) {
          const bx = 678, by = 444, bw = 226, bh = 66;
          draw.roundRect(bx - 3, by + 3, bw + 6, bh + 4, 13, 0xff3e0a06);
          draw.roundRect(bx - 2, by - 2, bw + 4, bh + 4, 12, 0xff6e4512);
          draw.roundRect(bx, by, bw, bh, 11, 0xfff0c860);
          draw.roundRectGradV(bx + 3, by + 3, bw - 6, bh - 6, 9, isMing ? 0xff3472bd : 0xffb42a20, isMing ? 0xff17406f : 0xff7a120c);
          draw.textCenter('施　法', bx + bw * 0.5, by + 18, 24, 0xfffff1c8, 1);
        }

        // Cast golden-white flare (.cnm-flash)
        if (casting) {
          const flashU = clamp((castU - 0.42) / 0.48, 0, 1);
          if (flashU > 0) {
            draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(flashU * 235), 255, 244, 214));
          }
        }
        return;
      }

      // Warm mystic walnut-dark arcade side bezels
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff2a1a10, 0xff140c08);
      draw.roundRect(STAGE_OX - 3, 0, STAGE_W640 + 6, SCREEN_H, 2, 0xffd4a24a);

      // 640x480 Official Magic Circle Stage (Classic Panel#18.0 & Jiqing 跳大神 override!)
      draw.pushClip(STAGE_OX, 0, STAGE_W640, SCREEN_H);
      bank.drawSprite('Panel', 18, 0, STAGE_OX, 0, STAGE_SCALE, 0xffffffff, false, true);

      // 12 authentic magic symbols (Panel#18.23..34) around the circle!
      for (let i = 0; i < 12; i++) {
        const [vx, vy] = MAGIC_SYMBOLS[i];
        const isPicked = phase === 'pick' && pick === i;
        const isHover = phase === 'pick' && autoChoice === undefined && sel === i;
        const on = isPicked || isHover;
        const px = sx(vx);
        const py = sy(vy);
        if (on) {
          const pulse = 1 + 0.1 * Math.sin(nowMs * 0.008);
          draw.softGlowCircle(px, py, (isPicked ? 40 : 34) * STAGE_SCALE * pulse, isPicked ? (isJqMagic ? 0xffb450 : 0xffe878) : 0xb8e8ff, isPicked ? 235 : 165, true);
        }
        const sc = STAGE_SCALE * (isPicked ? 1.15 : isHover ? 1.08 : 1.0);
        const tint = on ? 0xffffffff : argb(218, 215, 210, 215);
        bank.drawSprite('Panel', 18, 23 + i, px, py, sc, tint);
      }

      // Hooded Fortune Teller (#18.1 at 241,140 -> Arms-Raised Cast #18.2 at 182,142!)
      const castingPose = phase === 'chant' || phase === 'spell';
      if (castingPose) {
        bank.drawSprite('Panel', 18, 2, sx(182), sy(142), STAGE_SCALE);
      } else {
        bank.drawSprite('Panel', 18, 1, sx(241), sy(140), STAGE_SCALE);
      }

      // Glowing crimson eyes during 'eyes' beat (upstream mg-eyes at (296, 194))
      if (phase === 'eyes') {
        const pulse = 0.65 + 0.35 * Math.sin((nowMs - phaseAt) * 0.018);
        draw.softGlowCircle(sx(306), sy(202), 16 * STAGE_SCALE, 0xff2858, Math.round(235 * pulse), true);
        draw.softGlowCircle(sx(326), sy(202), 16 * STAGE_SCALE, 0xff2858, Math.round(235 * pulse), true);
      }

      // Target Group Icon inside the Crystal Ball (#18.(11 + group) at (326, 296))
      if (showBall) {
        draw.softGlowCircle(sx(326), sy(296), 44 * STAGE_SCALE, isJqMagic ? 0xffaa60 : 0x99f0ff, 155, true);
        bank.drawSprite('Panel', 18, 11 + groupIdx, sx(326), sy(296), STAGE_SCALE);
      }

      // Ornate Carved Spell-Name Banner (#18.6/7/9/10 centered at exact upstream BUBBLE_BODY optical center!)
      const activeIdx = phase === 'pick' ? (pick >= 0 ? pick : autoChoice === undefined ? sel : -1) : -1;
      if (activeIdx >= 0) {
        const [lf, lx, ly] = MAGIC_LABELS[activeIdx];
        const px = sx(lx);
        const py = sy(ly);
        bank.drawSprite('Panel', 18, lf, px, py, STAGE_SCALE);
        const nameTxt = T(MAGIC_NAMES[activeIdx] ?? '');
        let tcx = px;
        let tcy = py;
        let maxW = 104 * STAGE_SCALE;
        if (bank.frameMetrics('Panel', 18, lf, plaqueMetrics)) {
          const [ow, oh, ax, ay] = plaqueMetrics;
          const [ocx, ocy] = MAGIC_PLAQUE_CENTER[lf] ?? [0.5, 0.5];
          tcx = px + (ow * ocx - ax) * STAGE_SCALE;
          tcy = py + (oh * ocy - ay) * STAGE_SCALE;
          maxW = Math.max(68, ow * 0.72 * STAGE_SCALE);
        }
        const tw = texts.measure(nameTxt, 14, 1);
        if (tw <= maxW) {
          draw.textCenter(nameTxt, tcx, tcy - 8, 14, 0xfffff8e6, 1, false);
        } else {
          draw.textWrap(nameTxt, tcx - maxW * 0.5, tcy - 15, maxW, 12, 0xfffff8e6, 2, 1, true, 2);
        }
      }

      // Top-Left Target Hint Box (when 魔法屋提示對象 = 開 and past intro; Jiqing uses red-lacquer brass plaque!)
      if (showBall && prefs.magicHint === 0) {
        const many = targets.length > 4;
        const hw = (many ? 236 : 196) * STAGE_SCALE;
        const hh = (many ? 96 : 68) * STAGE_SCALE;
        if (isJqMagic) {
          draw.roundRectGradV(sx(8), sy(8), hw, hh, 10, 0xff7a1a12, 0xff5a120c);
          draw.strokeRoundRect(sx(8), sy(8), hw, hh, 10, 2, 0xffc9a25a);
        } else {
          draw.roundRect(sx(8), sy(8), hw, hh, 12, argb(205, 40, 14, 50));
          draw.strokeRoundRect(sx(8), sy(8), hw, hh, 12, 2, 0xffffbf2e);
        }
        draw.textCenter(T(MAGIC_GROUP_LINES[groupIdx] ?? ''), sx(8) + hw * 0.5, sy(13), 12, isJqMagic ? 0xfff3d27a : 0xffffe14a, 0, false);
        const fSz = many ? 26 : 30;
        const fGap = 5;
        const perRow = many ? 6 : Math.max(1, targets.length);
        const rowsN = Math.ceil(Math.max(1, targets.length) / perRow);
        targets.forEach((tq, ti) => {
          const col = ti % perRow;
          const row = Math.floor(ti / perRow);
          const cntInRow = row === rowsN - 1 ? targets.length - row * perRow : perRow;
          const rowW = cntInRow * (fSz + fGap) - fGap;
          const fx = sx(8) + (hw - rowW) * 0.5 + col * (fSz + fGap);
          const fy = sy(32) + row * (fSz + 4);
          draw.roundedPortrait(tq.character, fx, fy, fSz, fSz, rgb(CHARACTERS[tq.character]?.color ?? 0xffe14a, 255));
        });
        if (!targets.length) {
          draw.textCenter('（無符合對象）', sx(8) + hw * 0.5, sy(38), 12, 0xffd0c4e8, 0);
        }
      }

      // Fortune Teller Speech Message Box (hides after timeout during 'pick' so lower symbols stay clear!)
      const showSay =
        phase !== 'spell' &&
        (phase !== 'pick' || sayUntil === 0 || nowMs < sayUntil);
      if (showSay && sayLine) {
        const bx = sx(170);
        const by = sy(328);
        const bw = 300 * STAGE_SCALE;
        const bh = 114 * STAGE_SCALE;
        draw.msgBox(bx, by, bw, bh, { ribbon: '占卜師', ribbonPx: 15, radius: 16, dashed: false });
        draw.textWrap(T(sayLine), bx + 18, by + 34, bw - 36, 15, draw.msgTextColor(false), 6, draw.msgStroke(false), true, 3);
      }

      // Cast Button (bottom-right of circle when a symbol is picked)
      if (phase === 'pick' && pick >= 0 && autoChoice === undefined) {
        draw.candyButton(sx(498), sy(424), 132 * STAGE_SCALE, 44 * STAGE_SCALE, '施法！', 'yes', { focused: true, px: 15 });
      }

      // 1750ms Full Theatrical Hexagram & Rune-Ring Spell Animation (1:1 upstream magic.ts:60-133!)
      if (phase === 'spell') {
        const t = nowMs - phaseAt;
        const cx = sx(322);
        const cy = sy(238);
        const R = 206 * STAGE_SCALE;
        const RING = 222 * STAGE_SCALE;

        // 1. Rotating double golden rune ring + 28 glowing rune glyphs (✦✧◇◆...)
        const ring = clamp(t / 500, 0, 1);
        const rot = t / 900;
        const segs = 36;
        const maxSeg = Math.floor(segs * ring);
        const rCol = argb(Math.round(180 * ring), 255, 214, 120);
        for (let s = 0; s < maxSeg; s++) {
          const a0 = rot + (s / segs) * Math.PI * 2;
          const a1 = rot + ((s + 1) / segs) * Math.PI * 2;
          draw.smoothLine(cx + Math.cos(a0) * RING, cy + Math.sin(a0) * RING, cx + Math.cos(a1) * RING, cy + Math.sin(a1) * RING, 2.6, rCol, true);
          draw.smoothLine(
            cx + Math.cos(a0) * (RING - 14 * STAGE_SCALE),
            cy + Math.sin(a0) * (RING - 14 * STAGE_SCALE),
            cx + Math.cos(a1) * (RING - 14 * STAGE_SCALE),
            cy + Math.sin(a1) * (RING - 14 * STAGE_SCALE),
            2.0,
            rCol,
            true,
          );
        }
        const runeCol = argb(Math.round(235 * ring), 255, 240, 180);
        for (let i = 0; i < 28; i++) {
          const a = (i / 28) * Math.PI * 2;
          if (a > Math.PI * 2 * ring) break;
          const ang = rot + a;
          const rx = cx + Math.cos(ang) * (RING - 7 * STAGE_SCALE);
          const ry = cy + Math.sin(ang) * (RING - 7 * STAGE_SCALE);
          const ch = MAGIC_RUNES[i % MAGIC_RUNES.length];
          if (texts.measure(ch, 12, 0, false) > 0) {
            draw.textCenter(ch, rx, ry - 7, 12, runeCol, 0, false);
          } else {
            draw.circle(rx, ry, 2.8, runeCol, true);
          }
        }

        // 2. Self-tracing hexagram (2 interlocking triangles from all 6 vertices)
        const trace = clamp((t - 150) / 650, 0, 1);
        if (trace > 0) {
          for (const base of [-Math.PI * 0.5, Math.PI * 0.5]) {
            const pts: [number, number][] = [0, 1, 2].map(k => {
              const a = base + (k * Math.PI * 2) / 3;
              return [cx + Math.cos(a) * R, cy + Math.sin(a) * R];
            });
            for (let e = 0; e < 3; e++) {
              const [ax, ay] = pts[e];
              const [bx, by] = pts[(e + 1) % 3];
              const ex = ax + (bx - ax) * trace;
              const ey = ay + (by - ay) * trace;
              draw.smoothLine(ax, ay, ex, ey, 4.8, argb(242, 255, 246, 200), true);
              if (trace < 1) {
                draw.softGlowCircle(ex, ey, 14, 0xffffe8, 220, true);
              }
            }
            for (const [vx, vy] of pts) {
              draw.softGlowCircle(vx, vy, 28 * STAGE_SCALE, 0xffe880, Math.round(215 * trace), true);
            }
          }
        }

        // 3. 90 golden/violet/cyan sparks spiraling into the center
        for (const sp of sparks) {
          const u = (t - sp.t0) / (600 / sp.sp);
          if (u < 0 || u > 1) continue;
          const a = sp.a + u * 2.4;
          const d = sp.d * (1 - u) * STAGE_SCALE;
          draw.circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.95, (3.0 - u * 1.4) * STAGE_SCALE, sp.col, true);
        }

        // 4. Core radial flare & full-stage whiteout!
        const core = clamp((t - 600) / 700, 0, 1);
        if (core > 0) {
          draw.softGlowCircle(cx, cy, (30 + core * 270) * STAGE_SCALE, 0xfff0b8, Math.round(240 * core), true);
        }
        const wash = clamp((t - 1250) / 250, 0, 1);
        if (wash > 0) {
          draw.rect(STAGE_OX, 0, STAGE_W640, SCREEN_H, argb(Math.round(wash * 255), 255, 255, 255));
        }
      }

      draw.popClip();

      // Left / Right Bezel concise info & selected spell name
      draw.textCenter(cnTempleName || '魔法屋', 58, 30, 20, 0xffffe27a, 1);
      if (showBall) {
        draw.textCenter('命運對象', 58, 72, 12, 0xffd0b8ff, 0);
        draw.textWrap(T(MAGIC_GROUP_LINES[groupIdx] ?? ''), 8, 94, 100, 12, 0xfffff09a, 4, 1, true, 3);
      }
      ['點選符號', '選擇施法目標'].forEach((ln, li) => {
        draw.richText(ln, 8, 456 + li * 22, 12, 0xffcdb8e8, 0);
      });

      if (activeIdx >= 0) {
        draw.textCenter(pick >= 0 ? '選定魔法' : '預覽魔法', STAGE_OX + STAGE_W640 + 58, 42, 12, 0xffd0b8ff, 0);
        draw.textWrap(T(MAGIC_NAMES[activeIdx] ?? ''), STAGE_OX + STAGE_W640 + 6, 68, 104, 15, 0xfffff2a8, 4, 1, true, 3);
      }
    },
  };
}

/** Upstream Magic House post-cast result notice (magic.ts:465 spellNotice + event-result.ts). */
export function createMagicResultModal(
  game: Game,
  caster: number,
  group: number,
  magic: number,
  targets: number[],
  resolve: () => void,
): ModalView {
  const spellName = MAGIC_NAMES[magic] ?? '魔法';
  const good = MAGIC_GOOD_SPELLS.has(magic);
  const whom = targets.length ? targets.map(t => game.name(t)).join('、') : '無人';
  const head = `${game.name(caster)}對${MAGIC_GROUPS[group] ?? ''}（${whom}）施展「${spellName}」`;
  const t0 = host.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 3200 || (nowMs - t0 >= 1200 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render() {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(128, 12, 8, 32));
      const cols = targets.length > 4 ? 2 : 1;
      const rows = Math.min(6, Math.ceil(Math.max(1, targets.length) / cols));
      const w = cols === 2 ? 600 : 520;
      const h = 148 + (targets.length > 0 ? rows * 34 : 18);
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
      draw.msgBox(x, y, w, h, {
        ribbon: `魔法屋 · ${spellName}`,
        ribbonPx: 15,
        frameColor: good ? 0xff4ee07a : 0xffc864ff,
      });
      draw.textWrap(T(head), x + 26, y + 38, w - 52, 15, 0xfffff4b8, 5, 1, true, 2);
      const colW = cols === 2 ? Math.floor((w - 64) * 0.5) : w - 72;
      targets.slice(0, 12).forEach((tid, idx) => {
        const pl = game.players[tid];
        const col = cols === 2 ? idx % 2 : 0;
        const row = cols === 2 ? Math.floor(idx / 2) : idx;
        const rx = x + (cols === 2 ? 26 + col * (colW + 12) : 36);
        const ry = y + 92 + row * 34;
        draw.roundRect(rx, ry, colW, 28, 10, argb(160, 14, 24, 58));
        if (pl) {
          draw.circlePortrait(pl.character, rx + 20, ry + 14, 11, rgb(CHARACTERS[pl.character]?.color ?? 0xffe14a, 255), 0xffffffff);
        }
        draw.textFit(`${T(game.name(tid))} 中了「${T(spellName)}」`, rx + 38, ry + 6, colW - 44, 12, good ? 0xff98ffb4 : 0xffffc0e8, 0, 'left');
      });
      draw.textCenter('點一下繼續', x + w * 0.5, y + h - 28, 12, 0xffcfe4ff, 1);
    },
  };
}

// ===========================================================================
// 7. Authentic 60 FPS Upstream 3 Classic Mini-Games (`mini-logic.ts` + Panel#78..111)
// Sync preload, instant touch-DOWN, 60 FPS sub-tick interpolation, cell snapping & popups!
// ===========================================================================
const MINI_TITLES: Record<6 | 7 | 8, { title: string; theme: number; bg: number; hint: string; legend: string[]; sounds: number[]; art: number[] }> = {
  6: {
    title: '企鵝挖寶',
    theme: Theme.penguin,
    bg: 80,
    hint: '記住寶物位置！避開炸彈',
    legend: ['鑽石  20分', '紅寶  12分', '藍寶   8分', '金幣   5分', '炸彈  結束'],
    sounds: [11, 12, 13, 14, 15, 16, 17, 18],
    art: [78, 79, 80, 82, 83, 84, 85, 86, 87, 88, 89, 90],
  },
  7: {
    title: '射氣球',
    theme: Theme.balloons,
    bg: 91,
    hint: '點破氣球！注意 ×2 / ÷2',
    legend: ['氣球 1～9分', '×2  分數加倍', '÷2  分數減半', '？  隨機驚喜', '上限 999分'],
    sounds: [19, 20, 21],
    art: [78, 79, 91],
  },
  8: {
    title: '喜從天降',
    theme: Theme.gifts,
    bg: 92,
    hint: '接財神寶物，閃避炸彈！',
    legend: ['寶箱  10分', '錢袋   5分', '元寶   3分', '銅錢   1分', '炸彈  結束'],
    sounds: [22, 23, 24, 15],
    art: [78, 79, 92, 93, 94, 95, 96, 97, 98, 99],
  },
};

export function createUpgradedMiniGameModal(
  game: Game,
  ask: MiniAsk,
  resolve: (points: number) => void,
): ModalView {
  const me = game.players[ask.p];
  const kind: 6 | 7 | 8 = ask.game === 7 ? 7 : ask.game === 8 ? 8 : 6;
  const info = MINI_TITLES[kind];
  const bodyId = 100 + (me?.character ?? 0);

  // Synchronous preload gate for Panel#78 (READY GO) + active game sprites so intro/READY GO never pop in!
  bank.warmSpriteFrame('Panel', info.bg, 0, false);
  bank.warmSprite('Panel', 78, false);
  for (const r of info.art) bank.warmSprite('Panel', r, false);
  if (kind === 8) {
    bank.warmSprite('Panel', bodyId, false);
    bank.warmSprite('Data', 526, false);
  }
  bank.warmSprite('Data', 0, false);

  const sound: MiniSound = {
    play: (id, loop) => audio.sfx(id, !!loop),
    stop: id => audio.stop(id),
  };

  const boxesOf = (res: number): Box[] => {
    const arr = bank.framesOf('Panel', res) ?? [];
    return arr.map(f => (f ? { w: f[5], h: f[6], ax: f[7], ay: f[8] } : { w: 48, h: 64, ax: 24, ay: 64 }));
  };

  const penguin = kind === 6 ? new Penguin(libcRand, sound) : null;
  const balloons = kind === 7 ? new Balloons(libcRand, sound) : null;
  const gifts = kind === 8 ? new Gifts(boxesOf(bodyId), bodyId, libcRand, sound) : null;
  const logic: MiniGame = (penguin ?? balloons ?? gifts)!;

  audio.pushTheme(info.theme);

  const STAGE_SCALE = SCREEN_H / 480; // 1.13333
  const STAGE_DRAW_W = Math.round(640 * STAGE_SCALE); // 725
  const STAGE_OX = Math.round((SCREEN_W - STAGE_DRAW_W) * 0.5); // 117
  const STAGE_OY = 0;
  const SKY_H = 0x183; // 387

  // Outdoor weather particles for Balloons & Gifts (upstream mini-games.ts:394 sceneWeather)
  const wxKind = (balloons || gifts) && prefs.weather !== 2 ? (todayWeather(game)?.kind ?? 'sunny') : 'sunny';
  const weatherDrops =
    wxKind === 'rain' || wxKind === 'storm' || wxKind === 'snow' || wxKind === 'typhoon'
      ? Array.from({ length: wxKind === 'snow' ? 28 : 34 }, (_, i) => ({
          x: ((i * 73) % 640),
          y: ((i * 47) % SKY_H),
          v: wxKind === 'snow' ? 35 + (i % 5) * 8 : 320 + (i % 4) * 55,
          dx: wxKind === 'typhoon' ? -120 : wxKind === 'snow' ? (i % 3 - 1) * 18 : -40,
        }))
      : [];

  let tickAcc = 0;
  let readyFrame = -1;
  let readyAcc = 0;
  let finished = false;
  // Start Penguin cursor on a valid walkable cell (2,5) right beside the penguin — NEVER on the unwalkable igloo!
  let cellC = 2;
  let cellR = 5;
  const startPt = kind === 6 ? cellXY(cellC, cellR) : { x: 320, y: 210 };
  let curX = startPt.x;
  let curY = startPt.y;
  let ticks = 0;
  let prevTouchDown = false;
  let usingTouch = false;
  let hadGiftsPadMove = false;
  let prevScore = 0;
  let bombFlashUntil = 0;
  const popups: { x: number; y: number; text: string; col: number; born: number }[] = [];
  const ripples: { x: number; y: number; col: number; born: number }[] = [];

  const addPopup = (gx: number, gy: number, text: string, col: number, nowMs: number) => {
    popups.push({ x: gx, y: gy, text, col, born: nowMs });
    if (popups.length > 10) popups.shift();
  };
  const addRipple = (gx: number, gy: number, col: number, nowMs: number) => {
    ripples.push({ x: gx, y: gy, col, born: nowMs });
    if (ripples.length > 8) ripples.shift();
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    for (const id of info.sounds) audio.stop(id);
    audio.popTheme();
    resolve(Math.max(0, logic.score));
  };

  const drawMiniSprite = (s: MiniSprite, extraDy = 0) => {
    const arch = s.archive ?? 'Panel';
    const arr = bank.framesOf(arch, s.id);
    if (!arr || !arr.length) return;
    const f = arr[clamp(s.frame | 0, 0, arr.length - 1)];
    if (!f) return;
    const [_sid, _px, _py, _pw, _ph, ow, oh, ax, ay] = f;
    const k = s.scale ?? 1;
    const py = s.y + extraDy;
    if (k === 1) {
      bank.drawSprite(arch, s.id, s.frame, STAGE_OX + s.x * STAGE_SCALE, STAGE_OY + py * STAGE_SCALE, STAGE_SCALE);
      return;
    }
    const dstX = STAGE_OX + (s.x - ax) * STAGE_SCALE;
    const dstY = STAGE_OY + (py - ay) * STAGE_SCALE;
    const dstW = ow * k * STAGE_SCALE;
    const dstH = oh * k * STAGE_SCALE;
    bank.drawSpriteSubInBox(arch, s.id, s.frame, 0, 0, 1, 1, dstX, dstY, dstW, dstH);
  };

  const movePenguinCell = (dc: number, dr: number) => {
    // Step along isometric grid to the nearest walkable cell in requested screen direction
    for (let dist = 1; dist <= 3; dist++) {
      const nc = cellC + dc * dist;
      const nr = cellR + dr * dist;
      if (walkable(nc, nr)) {
        cellC = nc;
        cellR = nr;
        const pt = cellXY(nc, nr);
        curX = pt.x;
        curY = pt.y;
        return;
      }
    }
  };

  const fireAt = (gx: number, gy: number, slack: number, nowMs: number) => {
    if (penguin) {
      const c = cellAt(gx, gy);
      if (c) {
        cellC = c.c;
        cellR = c.r;
        const pt = cellXY(c.c, c.r);
        addRipple(pt.x, pt.y, 0xffffe866, nowMs);
      }
      penguin.click(gx, gy);
    } else if (balloons) {
      const beforeScore = balloons.score;
      const beforeFreeze = balloons.freeze;
      const beforeSpeed = balloons.speed;
      balloons.click(gx, gy, slack);
      addRipple(gx, gy, balloons.score !== beforeScore ? 0xfffff280 : 0xffa8d8ff, nowMs);
      if (balloons.score > beforeScore) {
        const diff = balloons.score - beforeScore;
        addPopup(gx, gy - 16, diff === beforeScore && beforeScore > 0 ? '×2 !' : `+${diff}`, 0xfffff070, nowMs);
      } else if (balloons.score < beforeScore) {
        addPopup(gx, gy - 16, '÷2', 0xffff8080, nowMs);
      } else if (balloons.freeze > beforeFreeze) {
        addPopup(gx, gy - 16, '冰凍!', 0xff80e8ff, nowMs);
      } else if (balloons.speed !== beforeSpeed) {
        addPopup(gx, gy - 16, balloons.speed < 0 ? '加速!' : '減速!', 0xffffb860, nowMs);
      }
    }
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(dtMs, nowMs) {
      if (finished) return;
      const dtSec = Math.min(0.08, dtMs / 1000);
      const touchJustPressed = input.touchDown && !prevTouchDown;
      prevTouchDown = input.touchDown;

      // Animate outdoor weather particles
      for (const wd of weatherDrops) {
        wd.x = (wd.x + wd.dx * dtSec + 640) % 640;
        wd.y = (wd.y + wd.v * dtSec) % SKY_H;
      }

      // Gamepad / Stick / Instant Touch-DOWN input!
      if (kind === 8 && gifts) {
        const vx = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
        if (Math.abs(vx) > 0.05) {
          gifts.aim(vx > 0 ? 639 : 0);
          hadGiftsPadMove = true;
        } else if (hadGiftsPadMove && !input.touchDown) {
          // Stop catcher dead on stick/D-pad release (matches upstream mini-games.ts:377)
          gifts.aim(gifts.px);
          hadGiftsPadMove = false;
        }
        if (input.touchDown) {
          const gx = (input.touchX - STAGE_OX) / STAGE_SCALE;
          gifts.aim(gx);
          hadGiftsPadMove = false;
        }
        if (input.tapped) input.consumeTap();
      } else {
        if (kind === 6) {
          // Crisp D-pad isometric cell stepping (cellXY: x=48(c+r)-64, y=24(r-c)+225) + smooth analog stick!
          if (input.up) { usingTouch = false; movePenguinCell(1, -1); }
          else if (input.down) { usingTouch = false; movePenguinCell(-1, 1); }
          else if (input.left) { usingTouch = false; movePenguinCell(-1, -1); }
          else if (input.right) { usingTouch = false; movePenguinCell(1, 1); }
          const ax = Math.abs(input.lx) > 0.16 ? input.lx : 0;
          const ay = Math.abs(input.ly) > 0.16 ? input.ly : 0;
          if (ax !== 0 || ay !== 0) {
            usingTouch = false;
            curX = clamp(curX + ax * 420 * dtSec, 20, 620);
            curY = clamp(curY + ay * 340 * dtSec, 20, 380);
            const cc = cellAt(curX, curY);
            if (cc) {
              cellC = cc.c;
              cellR = cc.r;
            }
          }
        } else {
          // Balloons: fast smooth aiming with stick or D-pad
          const ax = (Math.abs(input.lx) > 0.14 ? input.lx : 0) + ((input.held & BTN.RIGHT) ? 1 : 0) - ((input.held & BTN.LEFT) ? 1 : 0);
          const ay = (Math.abs(input.ly) > 0.14 ? input.ly : 0) + ((input.held & BTN.DOWN) ? 1 : 0) - ((input.held & BTN.UP) ? 1 : 0);
          if (ax !== 0 || ay !== 0) usingTouch = false;
          curX = clamp(curX + ax * 480 * dtSec, 18, 622);
          curY = clamp(curY + ay * 420 * dtSec, 18, SKY_H - 12);
        }

        if (input.confirm) {
          usingTouch = false;
          fireAt(curX, curY, 8, nowMs);
        }
        // Instant touch-DOWN firing (matches upstream pointerdown — zero finger-up lag, upstream 14px touch slack!)
        if (touchJustPressed) {
          usingTouch = true;
          const gx = (input.touchX - STAGE_OX) / STAGE_SCALE;
          const gy = (input.touchY - STAGE_OY) / STAGE_SCALE;
          if (gx >= 0 && gx <= 640 && gy >= 0 && gy <= 480) {
            curX = clamp(gx, 0, 639);
            curY = clamp(gy, 0, 479);
            fireAt(gx, gy, 14, nowMs);
          }
        }
        if (input.tapped) input.consumeTap();
      }

      // READY GO FLC playback (Panel#78 frames 1..19 at exact upstream 114ms/frame!)
      if (readyFrame >= 0) {
        readyAcc += dtMs;
        while (readyAcc >= 114 && readyFrame >= 0) {
          readyAcc -= 114;
          readyFrame++;
          if (readyFrame >= 20) {
            readyFrame = -1;
            logic.start();
          }
        }
        return;
      }

      // Fixed-step upstream WM_TIMER tick (100ms Penguin/Balloons, 50ms Gifts)
      tickAcc += dtMs;
      while (tickAcc >= logic.tickMs) {
        tickAcc -= logic.tickMs;
        const before = logic.phase;
        const oldMode = penguin?.mode ?? 0;
        logic.tick();
        ticks++;
        if (logic.score > prevScore && (penguin || gifts)) {
          const gain = logic.score - prevScore;
          if (penguin) {
            const pt = cellXY(penguin.px >> 16, penguin.py >> 16);
            addPopup(pt.x, pt.y - 24, `+${gain}`, 0xfffff270, nowMs);
          } else if (gifts) {
            addPopup(gifts.px, 340, `+${gain}`, 0xfffff270, nowMs);
          }
        }
        if (penguin && oldMode !== 1 && penguin.mode === 1) {
          bombFlashUntil = nowMs + 420;
          const pt = cellXY(penguin.px >> 16, penguin.py >> 16);
          addPopup(pt.x, pt.y - 26, '炸彈!', 0xffff5a5a, nowMs);
        }
        prevScore = logic.score;
        if (before === 'intro' && logic.phase === 'ready') {
          readyFrame = 0; // Exact 20 frames (0..19) × 114ms = 2280ms matching upstream mini-games.ts!
          readyAcc = 0;
          break;
        }
        if (logic.phase === 'done') {
          finish();
          return;
        }
      }
    },
    render(nowMs) {
      // Rich themed arcade bezels
      const bgTop = kind === 6 ? 0xff122848 : kind === 7 ? 0xff222e58 : 0xff3c1824;
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, bgTop, 0xff090f20);
      draw.roundRect(STAGE_OX - 4, 0, STAGE_DRAW_W + 8, SCREEN_H, 4, 0xffffd85a);

      // Unobstructed 640x480 authentic game stage
      draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, SCREEN_H);
      draw.rect(STAGE_OX, STAGE_OY, STAGE_DRAW_W, SCREEN_H, 0xff1b3c72);

      // Original 640x480 HD background (use crisp 960x720 HD Panel#92 for 喜從天降!)
      if (kind !== 8 || !bank.drawPicInBox('hd_ui/panel92_hd.jpg', STAGE_OX, STAGE_OY, STAGE_DRAW_W, SCREEN_H, 'stretch', 0xffffffff, true)) {
        drawMiniSprite({ id: info.bg, frame: 0, x: 0, y: 0 });
      }

      const phase = logic.phase;
      const playing = phase === 'play' || phase === 'result';

      if (penguin) {
        for (const s of penguin.paint()) drawMiniSprite(s);
        if (!playing) {
          for (const s of penguin.treasure()) drawMiniSprite(s);
        }
        if (penguin.scoreShown) {
          for (const s of bigScore(penguin.score)) drawMiniSprite(s);
        }
        // Highlight hovered walkable ice diamond BEFORE penguin (only when using gamepad/stick!)
        if (phase === 'play' && !usingTouch && walkable(cellC, cellR)) {
          const pt = cellXY(cellC, cellR);
          const hx = STAGE_OX + pt.x * STAGE_SCALE;
          const hy = STAGE_OY + pt.y * STAGE_SCALE;
          const rx = 25 * STAGE_SCALE;
          const ry = 12.5 * STAGE_SCALE;
          draw.smoothLine(hx, hy - ry, hx + rx, hy, 2.2, 0xffffea66);
          draw.smoothLine(hx + rx, hy, hx, hy + ry, 2.2, 0xffffea66);
          draw.smoothLine(hx, hy + ry, hx - rx, hy, 2.2, 0xffffea66);
          draw.smoothLine(hx - rx, hy, hx, hy - ry, 2.2, 0xffffea66);
        }
        if (playing) {
          for (const s of penguin.sprites) drawMiniSprite(s);
        }
      } else if (balloons) {
        draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, Math.round(SKY_H * STAGE_SCALE));
        // Exact upstream balloons.sprites Y (100% synced with balloons.click() hitboxes — zero interpolation desync!)
        for (const s of balloons.sprites) drawMiniSprite(s);
        draw.popClip();
      } else if (gifts) {
        draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, Math.round(SKY_H * STAGE_SCALE));
        for (const s of gifts.sprites) {
          if (s.id >= 95 && s.id <= 99) drawMiniSprite(s);
        }
        draw.popClip();
        for (const s of gifts.sprites) {
          if (s.id < 95 || s.id > 99) drawMiniSprite(s);
        }
        if (gifts.boom) drawMiniSprite({ archive: 'Data', id: 526, frame: Math.min(7, gifts.boom.frame), x: gifts.boom.x, y: gifts.boom.y });
        if (gifts.pop) drawMiniSprite({ archive: 'Data', id: 526, frame: Math.min(7, gifts.pop.frame), x: gifts.pop.x, y: gifts.pop.y, scale: 0.6 });
      }

      // Outdoor weather overlay in sky games (upstream mini-games.ts:394 & weather-fx.ts:601 sceneWeather)
      if (wxKind === 'fog') {
        const fogA = Math.round((0.20 + 0.09 * Math.sin(nowMs / 1800)) * 255);
        draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, Math.round(SKY_H * STAGE_SCALE));
        draw.rect(STAGE_OX, STAGE_OY, STAGE_DRAW_W, Math.round(SKY_H * STAGE_SCALE), argb(fogA, 228, 236, 244));
        draw.popClip();
      } else if (wxKind === 'cloudy') {
        const skyH = Math.round(SKY_H * STAGE_SCALE);
        draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, skyH);
        draw.rect(STAGE_OX, STAGE_OY, STAGE_DRAW_W, skyH, argb(24, 178, 198, 220));
        const soft = draw.skins.softGlow;
        if (soft > 0) {
          const drift = ((nowMs * 0.018) % (STAGE_DRAW_W + 260)) - 130;
          const col = argb(62, 232, 240, 248);
          for (let i = 0; i < 4; i++) {
            const cx = STAGE_OX + ((drift + i * 210) % (STAGE_DRAW_W + 220)) - 110;
            const cy = STAGE_OY + 54 + (i % 2) * 44;
            draw.quad(soft, cx - 95, cy - 38, 190, 76, 0, 0, 1, 1, col, false);
          }
        }
        draw.popClip();
      } else if (weatherDrops.length > 0) {
        const skyH = Math.round(SKY_H * STAGE_SCALE);
        draw.pushClip(STAGE_OX, STAGE_OY, STAGE_DRAW_W, skyH);
        draw.rect(
          STAGE_OX,
          STAGE_OY,
          STAGE_DRAW_W,
          skyH,
          wxKind === 'snow' ? argb(22, 120, 140, 172) : argb(32, 28, 44, 74),
        );
        for (const wd of weatherDrops) {
          const wx = STAGE_OX + wd.x * STAGE_SCALE;
          const wy = STAGE_OY + wd.y * STAGE_SCALE;
          if (wxKind === 'snow') {
            draw.circle(wx, wy, 2.3, argb(195, 255, 255, 255));
          } else {
            draw.smoothLine(wx, wy, wx - (wxKind === 'typhoon' ? 7 : 4), wy + 13, 1.35, argb(148, 215, 236, 255));
          }
        }
        draw.popClip();
      }

      // Click ripples & floating score popups
      for (const rp of ripples) {
        const u = (nowMs - rp.born) / 300;
        if (u < 0 || u > 1) continue;
        const a = Math.round((1 - u) * 220);
        const col = (rp.col & 0x00ffffff) | (a << 24);
        draw.strokeEllipse(STAGE_OX + rp.x * STAGE_SCALE, STAGE_OY + rp.y * STAGE_SCALE, (10 + u * 26) * STAGE_SCALE, (10 + u * 26) * STAGE_SCALE, 2.2, col, 16);
      }
      for (const pp of popups) {
        const u = (nowMs - pp.born) / 680;
        if (u < 0 || u > 1) continue;
        const a = Math.round(clamp(1 - Math.max(0, u - 0.55) / 0.45, 0, 1) * 255);
        const col = (pp.col & 0x00ffffff) | (a << 24);
        draw.textCenter(T(pp.text), STAGE_OX + pp.x * STAGE_SCALE, STAGE_OY + (pp.y - u * 34) * STAGE_SCALE, 20, col, 1, false);
      }

      // Bomb hit red flash feedback
      if (nowMs < bombFlashUntil) {
        const a = Math.round(((bombFlashUntil - nowMs) / 420) * 145);
        draw.rect(STAGE_OX, STAGE_OY, STAGE_DRAW_W, SCREEN_H, argb(a, 255, 45, 30));
      }

      // Classic digit HUD strip (Panel#79)
      for (const s of logic.hud()) drawMiniSprite(s);

      // Big final score banner (upstream mini-games.ts:176 paintScore)
      if (phase === 'result' || phase === 'done') {
        for (const s of bigScore(logic.score)) drawMiniSprite(s);
        draw.roundRect(STAGE_OX + 210, 232, STAGE_DRAW_W - 420, 44, 14, argb(215, 22, 12, 46));
        draw.strokeRoundRect(STAGE_OX + 210, 232, STAGE_DRAW_W - 420, 44, 14, 2, 0xffffdf60);
        draw.textCenter(`得點券 ${logic.score} 點`, STAGE_OX + STAGE_DRAW_W * 0.5, 242, 20, 0xfffff4b8, 1);
      }

      // READY GO overlay (Panel#78 frames 0..19)
      if (readyFrame >= 0 && readyFrame < 20) {
        drawMiniSprite({ id: 78, frame: readyFrame, x: 0, y: 0 });
      }

      // Original software cursor (Data#0.42 / Data#0.9..11) — hidden during direct touch!
      if (phase === 'play' && kind !== 8 && !usingTouch) {
        const sx = STAGE_OX + curX * STAGE_SCALE;
        const sy = STAGE_OY + curY * STAGE_SCALE;
        const cf = kind === 6 ? 42 : 9 + (ticks % 3);
        if (!bank.drawSprite('Data', 0, cf, sx, sy, STAGE_SCALE)) {
          draw.strokeEllipse(sx, sy, 16, 16, 2.2, 0xffff4444, 16);
        }
      }

      draw.popClip();

      // Left bezel: Player portrait, Game title, Rules & Controls (stage stays 100% unobstructed!)
      if (me) {
        draw.roundedPortrait(me.character, 28, 26, 62, 62, 0xffffd85a);
        draw.textFit(T(game.name(me.id)), 6, 94, 104, 12, 0xfffff0a6, 1, 'center');
      }
      draw.textCenter(info.title, 58, 124, 15, 0xffffe27a, 1);
      draw.textWrap(T(info.hint), 8, 150, 100, 12, 0xffd2e6ff, 4, 0, true, 4);
      const ctlLines = kind === 8 ? ['觸屏拖曳', '左右接寶'] : ['觸屏直點', '搶先得分'];
      ctlLines.forEach((ln, li) => {
        draw.richText(ln, 8, 452 + li * 22, 12, 0xffa8cef8, 0);
      });

      // Right bezel: Live score + Point values legend
      const rx = STAGE_OX + STAGE_DRAW_W + 8;
      const rw = SCREEN_W - rx - 8;
      draw.textCenter('目前得分', rx + rw * 0.5, 34, 12, 0xffbfe0ff, 0);
      draw.textCenter(String(logic.score), rx + rw * 0.5, 58, 28, 0xffffe664, 1, false);
      draw.roundRect(rx, 114, rw, 152, 10, argb(165, 14, 24, 54));
      draw.strokeRoundRect(rx, 114, rw, 152, 10, 1.2, argb(135, 255, 214, 96));
      draw.textCenter('計分規則', rx + rw * 0.5, 122, 12, 0xffffe27a, 0);
      info.legend.forEach((line, li) => {
        draw.textFit(T(line), rx + 6, 144 + li * 23, rw - 12, 12, li === 4 && kind !== 7 ? 0xffff9090 : 0xffe4f0ff, 0, 'center');
      });
    },
  };
}

// ===========================================================================
// 8. Tycoon Mode: Travel-On-Way Postcard, Notices/Titles & Ending Ceremony
// ===========================================================================
interface OnwayLayers {
  plane?: { width: number; height: number; window: { x: number; y: number; w: number; h: number } };
  train?: { width: number; height: number; window: { x: number; y: number; w: number; h: number } };
}
let cachedOnwayLayers: OnwayLayers | null | undefined;
function getOnwayLayers(): OnwayLayers | null {
  if (cachedOnwayLayers !== undefined) return cachedOnwayLayers;
  const raw = host.read_text('maps/remake/onway/layers.json');
  if (raw) {
    try {
      cachedOnwayLayers = JSON.parse(raw) as OnwayLayers;
      return cachedOnwayLayers;
    } catch {
      /* fallback */
    }
  }
  cachedOnwayLayers = null;
  return null;
}

export function createTravelOnwayModal(
  game: Game,
  playerId: number,
  via: 'station' | 'airport',
  city: string,
  durMs: number,
  caption: string | undefined,
  resolve: () => void,
): ModalView {
  const pl = game.players[playerId];
  const ch = CHARACTERS[pl?.character ?? 0];
  const isPlane = via === 'airport';
  const bgPath = isPlane ? 'maps/remake/onway/sky.png' : 'maps/remake/onway/land.png';
  const vehPath = isPlane ? 'maps/remake/onway/plane.png' : 'maps/remake/onway/train.png';
  bank.pic(bgPath, false);
  bank.pic(vehPath, false);
  const layers = getOnwayLayers();
  const vehMeta = isPlane ? layers?.plane : layers?.train;
  const text = caption || `${ch?.name ?? game.name(playerId)} 搭${isPlane ? '飛機' : '新幹線'}前往 ${city} 中…`;
  const t0 = host.now();
  audio.sfx(isPlane ? Sfx.airplane : Sfx.special);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= durMs || (nowMs - t0 > 280 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(135, 8, 16, 40));
      const w = 580;
      const h = 304;
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);

      draw.msgBox(x, y, w, h, { radius: 20, purpleRing: true, jewels: true, dashed: false });

      // Viewport strip
      const sx = x + 16;
      const sy = y + 16;
      const sw = w - 32;
      const sh = 216;
      draw.pushClip(sx, sy, sw, sh);
      draw.gradRectV(sx, sy, sw, sh, isPlane ? 0xff4ea4f2 : 0xff62b6ee, isPlane ? 0xffcbe8ff : 0xff70aa58);

      // Seamless scrolling background strip
      const bgTex = bank.pic(bgPath);
      if (bgTex) {
        const tileW = Math.max(sw, Math.round((bgTex.w / Math.max(1, bgTex.h)) * sh));
        const speed = isPlane ? 95 : 220;
        const off = (((nowMs - t0) * speed) / 1000) % tileW;
        draw.quad(bgTex.id, sx - off, sy, tileW, sh, 0, 0, 1, 1);
        draw.quad(bgTex.id, sx - off + tileW, sy, tileW, sh, 0, 0, 1, 1);
      }

      // Speed streaks for Shinkansen
      if (!isPlane) {
        const phase = ((nowMs - t0) * 0.65) % sw;
        for (let i = 0; i < 6; i++) {
          const lx = sx + sw - ((phase + i * 112) % (sw + 160));
          const ly = sy + 24 + i * 31;
          draw.rect(lx, ly, 92, 2, argb(115, 255, 255, 255));
        }
      }

      // Bobbing plane / train with player's face right in the window!
      const vehTex = bank.pic(vehPath);
      const bob = Math.sin((nowMs - t0) * (isPlane ? 0.005 : 0.016)) * (isPlane ? 6 : 2);
      const vw = isPlane ? Math.round(sw * 0.62) : Math.round(sw * 0.92);
      const vh = vehTex ? Math.round(vw * (vehTex.h / Math.max(1, vehTex.w))) : Math.round(vw * 0.38);
      const vx = sx + Math.round((sw - vw) * 0.5);
      const vy = sy + Math.round((sh - vh) * (isPlane ? 0.48 : 0.64) + bob);

      if (vehTex) {
        draw.quad(vehTex.id, vx, vy, vw, vh, 0, 0, 1, 1);
      }
      if (vehMeta && pl) {
        const wx = vx + vehMeta.window.x * vw;
        const wy = vy + vehMeta.window.y * vh;
        const ww = vehMeta.window.w * vw;
        const wh = vehMeta.window.h * vh;
        const wr = Math.max(12, Math.min(ww, wh) * 0.44);
        draw.pushClip(wx + 2, wy + 2, Math.max(4, ww - 4), Math.max(4, wh - 4));
        draw.circlePortrait(pl.character, wx + ww * 0.5, wy + wh * 0.54, wr, rgb(ch?.color ?? 0x4888d8, 255), 0xffffffff);
        draw.popClip();
      } else if (!vehTex && pl) {
        drawPortrait(pl.character, sx + sw * 0.5 - 32, sy + sh * 0.5 - 32, 64, 64);
      }
      draw.popClip();

      // Caption strip
      draw.roundRect(x + 18, y + h - 56, 76, 32, 12, 0xffffc832);
      draw.textCenter('在路上', x + 56, y + h - 48, 14, 0xff4a2200, 0);
      draw.textFit(T(text), x + 104, y + h - 49, w - 122, 16, 0xffffffff, 1, 'left');
    },
  };
}

export function createTycoonTitleModal(
  game: Game,
  playerId: number,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const rank = Number(data.rank ?? 1);
  const title = String(data.title ?? TITLES[Math.min(TITLES.length - 1, Math.max(0, rank - 1))] ?? '大富豪');
  const left = Number(data.left ?? 0);
  const fallenId = data.fallen !== undefined ? Number(data.fallen) : -1;
  const me = game.players[playerId];
  const fallen = fallenId >= 0 ? game.players[fallenId] : undefined;
  const BOAST = [6, 15, 16, 17, 1, 0, 6, 15, 16, 17, 7];
  const lineIdx = BOAST[(Math.max(1, rank) - 1) % BOAST.length];
  const line = me ? EVENT_LINES[me.character]?.[lineIdx] ?? '' : '';
  if (me) audio.speak(EVENT_VOICE[me.character]?.[lineIdx]);
  audio.sfx(Sfx.fireworks);

  const tierCol =
    rank >= 11 ? 0xffffd840 : rank >= 10 ? 0xffd0eeff : rank >= 7 ? 0xffffc638 : rank >= 4 ? 0xffcfd8e8 : 0xffd89658;
  const t0 = host.now();

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 4200 || (nowMs - t0 > 750 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(175, 8, 12, 34));
      const cx = SCREEN_W * 0.5;
      const cy = SCREEN_H * 0.5;
      const t = (nowMs - t0) / 1000;

      // Rotating golden rays + confetti
      draw.softGlowCircle(cx, cy - 30, 230, tierCol & 0xffffff, 110, true);
      const confCols = [0xffffd84a, 0xffff5c8a, 0xff5cd6ff, 0xff9dff7a, 0xffc38cff];
      for (let i = 0; i < 28; i++) {
        const px = ((i * 73 + Math.sin(t * 2 + i) * 28) % SCREEN_W + SCREEN_W) % SCREEN_W;
        const py = ((i * 41 + t * (90 + (i % 5) * 24)) % SCREEN_H);
        draw.rect(px, py, 7, 10, confCols[i % confCols.length]);
      }

      const w = 540;
      const h = 368;
      const x = Math.round(cx - w * 0.5);
      const y = Math.round(cy - h * 0.5);
      draw.msgBox(x, y, w, h, { radius: 24, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(cx, y + 8, 220, 38, '獲得新稱號');

      // Rank medallion
      draw.circle(cx, y + 92, 42, 0xffffffff);
      draw.circle(cx, y + 92, 38, tierCol);
      draw.textCenter(`#${rank}`, cx, y + 76, 26, 0xff3a1d00, 0);

      // Big title
      draw.textFit(T(title), x + 28, y + 144, w - 56, 26, 0xffffef88, 1, 'center');

      // Fallen rival chip
      if (fallen) {
        draw.roundRect(cx - 126, y + 186, 252, 34, 14, argb(180, 26, 26, 40));
        draw.circlePortrait(fallen.character, cx - 104, y + 203, 13, 0xff687080, 0xffa8b0c0);
        draw.textFit(`${T(game.name(fallen.id))} 破產出局`, cx - 84, y + 195, 198, 14, 0xffd0d6e4, 0, 'left');
      }

      // Human portrait + boast bubble
      if (me) {
        const ch = CHARACTERS[me.character];
        draw.circlePortrait(me.character, x + 76, y + 268, 28, rgb(ch?.color ?? 0x4688d8, 255), 0xffffffff);
        if (line) {
          draw.roundRect(x + 116, y + 240, w - 144, 56, 14, 0xfffffbe6);
          draw.strokeRoundRect(x + 116, y + 240, w - 144, 56, 14, 2, 0xffd28c24);
          draw.textWrap(T(line), x + 128, y + 250, w - 168, 14, 0xff3b2000, 4, 0);
        }
      }

      draw.textCenter(`還剩 ${left} 位對手 · 第 ${rank} / 11 階稱號`, cx, y + h - 42, 13, 0xffcde4ff, 1);
    },
  };
}

export function createTycoonNoticeModal(
  game: Game,
  playerId: number | undefined,
  title: string,
  text: string,
  resolve: () => void,
): ModalView {
  const pl = playerId !== undefined && game.isPlayerId(playerId) ? game.players[playerId] : undefined;
  const t0 = host.now();
  audio.sfx(Sfx.special);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };
  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 2800 || (nowMs - t0 > 240 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render() {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(110, 8, 14, 38));
      const w = 480;
      const h = 196;
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5);
      draw.msgBox(x, y, w, h, { radius: 20, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 220, 36, T(title), pl ? { charId: pl.character } : undefined);
      draw.textWrap(T(text), x + 28, y + 58, w - 56, 16, 0xffffffff, 6, 1);
      draw.textCenter('點一下繼續', x + w * 0.5, y + h - 30, 12, 0xffcde4ff, 1);
    },
  };
}

export function createTycoonEndingModal(
  world: World,
  winner: number,
  onReturnTitle: () => void,
): ModalView {
  const h = world.human();
  const won = !!h && winner === h.id;
  audio.pushTheme(won ? Theme.ending : Theme.bankrupt);
  if (h) {
    const k = won ? 24 : 25;
    audio.speak(EVENT_VOICE[h.character]?.[k]);
  }
  const rank = world.players.filter(p => !p.bankrupt).length + (won ? 0 : 1);
  const second = world.fallen[world.fallen.length - 1];
  const third = world.fallen[world.fallen.length - 2];

  // Wealth history series for chart
  const pts: number[][] = [
    ...world.history.map(x => x.wealth),
    world.players.map(p => (p.bankrupt ? 0 : world.wealth(p))),
  ];
  if (pts.length < 2) pts.unshift(world.players.map(() => world.fund));
  let maxW = 1;
  for (const row of pts) for (const v of row) if (v > maxW) maxW = v;

  const myId1 = (h?.id ?? 0) + 1;
  const cityLots = world.cities.map((c, i) => ({
    name: world.cityName(i),
    count:
      c.board.lands.filter(l => l.owner === myId1).length +
      c.board.facilities.filter(f => f.owner === myId1).length,
    visited: h ? world.visited[h.id]?.includes(i) : false,
  }));

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update() {
      if (input.confirm || input.cancel) {
        audio.ui('yes');
        audio.popTheme();
        onReturnTitle();
        return;
      }
      if (input.hitTap(SCREEN_W * 0.5 - 104, SCREEN_H - 58, 208, 42)) {
        input.consumeTap();
        audio.ui('yes');
        audio.popTheme();
        onReturnTitle();
      }
    },
    render() {
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, won ? 0xff281b5e : 0xff161a2e, won ? 0xff0d1230 : 0xff0a0c16);
      const x = 32;
      const y = 24;
      const w = SCREEN_W - 64;
      const bh = SCREEN_H - 94;
      draw.msgBox(x, y, w, bh, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(SCREEN_W * 0.5, y + 6, 300, 40, won ? TITLES[TITLES.length - 1] : '大富豪征途結算');

      // Top hero banner
      if (h) {
        const ch = CHARACTERS[h.character];
        const cx = SCREEN_W * 0.5;
        if (won) {
          if (second) {
            draw.circlePortrait(world.players[second.p].character, cx - 108, y + 86, 22, 0xff808898, 0xffd0d8e4);
            draw.textCenter('第2名', cx - 108, y + 112, 12, 0xffd0d8e4, 1);
          }
          draw.softGlowCircle(cx, y + 78, 52, 0xffdf60, 125, true);
          draw.circlePortrait(h.character, cx, y + 78, 32, rgb(ch?.color ?? 0x4688d8, 255), 0xffffe666);
          draw.textCenter('冠軍', cx, y + 114, 13, 0xffffea72, 1);
          if (third) {
            draw.circlePortrait(world.players[third.p].character, cx + 108, y + 86, 22, 0xff808898, 0xffd0d8e4);
            draw.textCenter('第3名', cx + 108, y + 112, 12, 0xffd0d8e4, 1);
          }
        } else {
          draw.circlePortrait(h.character, cx, y + 78, 30, 0xff6e7688, 0xffc8d0e0);
          draw.textCenter(`第 ${rank} 名 · 堅持了 ${world.daysElapsed + 1} 天`, cx, y + 114, 15, 0xffffc0a8, 1);
        }
        const sub = won
          ? `${world.name(h.id)} 統一五城！（${format(world.date)}，第 ${world.daysElapsed + 1} 天）`
          : `淘汰 ${world.fallen.filter(f => f.p !== h.id).length} 位對手 · 結算日期 ${format(world.date)}`;
        draw.textCenter(T(sub), cx, y + 136, 14, 0xffd8ecff, 1);
      }

      // Wealth curve chart (left)
      const chX = x + 26;
      const chY = y + 170;
      const chW = 500;
      const chH = 190;
      draw.roundRect(chX, chY, chW, chH, 12, argb(210, 10, 20, 46));
      draw.strokeRoundRect(chX, chY, chW, chH, 12, 1.5, 0xff5a7ab8);
      draw.text(`總資產走勢（峰值 ${money(maxW)}）`, chX + 12, chY + 8, 13, 0xffffea9a, 1);

      const gx0 = chX + 14;
      const gy0 = chY + 32;
      const gw = chW - 28;
      const gh = chH - 44;
      for (const pl of world.players) {
        const isMe = h && pl.id === h.id;
        const col = isMe ? 0xffffe655 : argb(110, (CHARACTERS[pl.character]?.color ?? 0x80a0c0) >> 16, ((CHARACTERS[pl.character]?.color ?? 0x80a0c0) >> 8) & 0xff, (CHARACTERS[pl.character]?.color ?? 0x80a0c0) & 0xff);
        for (let k = 1; k < pts.length; k++) {
          const x1 = gx0 + ((k - 1) / (pts.length - 1)) * gw;
          const y1 = gy0 + gh - ((pts[k - 1][pl.id] ?? 0) / maxW) * gh;
          const x2 = gx0 + (k / (pts.length - 1)) * gw;
          const y2 = gy0 + gh - ((pts[k][pl.id] ?? 0) / maxW) * gh;
          draw.smoothLine(x1, y1, x2, y2, isMe ? 3.0 : 1.2, col);
        }
      }

      // Right column: Cities lots & visited badges
      const rx = chX + chW + 18;
      const rw = x + w - rx - 24;
      draw.roundRect(rx, chY, rw, chH, 12, argb(210, 10, 20, 46));
      draw.strokeRoundRect(rx, chY, rw, chH, 12, 1.5, 0xff5a7ab8);
      draw.text('五城地產與足跡', rx + 12, chY + 8, 13, 0xffffea9a, 1);
      cityLots.forEach((c, idx) => {
        const ry = chY + 34 + idx * 29;
        draw.roundRect(rx + 10, ry, rw - 20, 24, 8, c.visited ? argb(190, 28, 66, 122) : argb(120, 26, 30, 44));
        draw.textFit(T(c.name), rx + 18, ry + 5, 120, 13, c.visited ? 0xffffffff : 0xff8894a8, 0, 'left');
        draw.textFit(`地產 ${c.count} 處`, rx + rw - 122, ry + 5, 102, 13, 0xffffe680, 0, 'right');
      });

      // Bottom standings strip (top 6 players)
      const sorted = [...world.players].sort((a, b) => world.wealth(b) - world.wealth(a)).slice(0, 6);
      const stY = chY + chH + 14;
      const stW = Math.floor((w - 52) / sorted.length) - 6;
      sorted.forEach((p, idx) => {
        const sx = x + 26 + idx * (stW + 6);
        draw.roundRect(sx, stY, stW, 60, 10, argb(190, 16, 30, 64));
        draw.circlePortrait(p.character, sx + 22, stY + 30, 15, rgb(CHARACTERS[p.character]?.color ?? 0x4688d8, 255), 0xffffffff);
        draw.textFit(`#${idx + 1} ${T(world.name(p.id))}`, sx + 42, stY + 10, stW - 48, 12, 0xffffffff, 1, 'left');
        draw.textFit(p.bankrupt ? '已破產' : money(world.wealth(p)), sx + 42, stY + 30, stW - 48, 12, p.bankrupt ? 0xffff8888 : 0xffffe478, 0, 'left');
      });

      draw.candyButton(SCREEN_W * 0.5 - 104, SCREEN_H - 58, 208, 42, '回到主菜單', 'yes', { focused: true, px: 16 });
    },
  };
}

// ===========================================================================
// 9. Challenge Mode (挑戰模式): Task Won, 10-Card N/R/SR Reward Draw & Task Detail
// ===========================================================================
function formatTaskGoalDesc(desc: string, goal: number, moneyMode?: boolean): string {
  const txt = moneyMode
    ? goal >= 10000
      ? `${+(goal / 10000).toFixed(1)} 萬`
      : `${goal.toLocaleString('en-US')} 元`
    : String(goal);
  return desc.replace(/\{n\}/g, txt);
}

export function createTaskWonModal(
  game: Game,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const id = String(data.id ?? '');
  const task = monthlyById.get(id);
  const winners = (Array.isArray(data.winners) ? (data.winners as number[]) : []).filter(p => game.isPlayerId(p));
  const t0 = host.now();
  audio.sfx(Sfx.fireworks);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 3000 || (nowMs - t0 > 350 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(165, 10, 14, 38));
      const t = (nowMs - t0) / 1000;
      const confCols = [0xffffd84a, 0xffff5c8a, 0xff5cd6ff, 0xff9dff7a, 0xffc38cff];
      for (let i = 0; i < 32; i++) {
        const px = ((i * 67 + Math.sin(t * 2.2 + i) * 32) % SCREEN_W + SCREEN_W) % SCREEN_W;
        const py = (i * 37 + t * (95 + (i % 5) * 26)) % SCREEN_H;
        draw.rect(px, py, 7, 10, confCols[i % confCols.length]);
      }

      const w = 540;
      const h = 320;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);
      draw.softGlowCircle(SCREEN_W * 0.5, SCREEN_H * 0.5, 220, 0xffd84a, 90, true);
      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 220, 38, '任務達成');

      draw.textFit(T(task?.name ?? '挑戰任務完成'), x + 28, y + 58, w - 56, 24, 0xffffef88, 1, 'center');
      const names = winners.map(p => T(game.name(p))).join('、');
      draw.textFit(`${names} 拿下任務！`, x + 28, y + 94, w - 56, 15, 0xffffffff, 1, 'center');

      // Winners' portraits
      const n = Math.max(1, winners.length);
      const span = Math.min(w - 80, n * 110);
      const sx0 = x + (w - span) * 0.5 + span / (n * 2);
      winners.forEach((pid, idx) => {
        const pl = game.players[pid];
        if (!pl) return;
        const cx = sx0 + idx * (span / n);
        const cy = y + 166;
        const ch = CHARACTERS[pl.character];
        draw.circlePortrait(pl.character, cx, cy, 32, rgb(ch?.color ?? 0x4888d8, 255), 0xffffffff);
        draw.textCenter(T(game.name(pid)), cx, cy + 38, 13, 0xfffff4b4, 1);
      });

      draw.roundRectGradV(x + w * 0.5 - 92, y + h - 68, 184, 34, 17, 0xffffe678, 0xffe89614);
      draw.textCenter('抽取獎勵卡！', x + w * 0.5, y + h - 59, 15, 0xff4c2000, 0);
      draw.textCenter('點一下繼續', x + w * 0.5, y + h - 26, 12, 0xffcde4ff, 1);
    },
  };
}

export function createRewardDrawModal(
  game: Game,
  playerId: number | undefined,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const id = String(data.id ?? 'RW01');
  const name = String(data.name ?? '獎勵卡');
  const text = String(data.text ?? '');
  const grade = Math.max(0, Math.min(2, Number(data.grade ?? 0)));
  const backs = (Array.isArray(data.backs) && data.backs.length > 0 ? (data.backs as number[]) : [...GRADE_BACKS]);
  const at = Math.max(0, Math.min(backs.length - 1, Number(data.at ?? backs.indexOf(grade))));
  const pl = playerId !== undefined && game.isPlayerId(playerId) ? game.players[playerId] : undefined;

  // Preload card backs & drawn reward artwork
  for (const gName of GRADES) bank.pic(`maps/remake/rewards/RWB${gName}.png`, false);
  bank.pic(`maps/remake/rewards/${id}.png`, false);

  const n = backs.length;
  const totalSteps = 2 * n + at + 1;
  const weights: number[] = [];
  let wSum = 0;
  for (let k = 0; k < totalSteps; k++) {
    const wt = 1 + 5 * Math.pow(k / totalSteps, 3);
    weights.push(wt);
    wSum += wt;
  }
  const stepTimes: number[] = [];
  let acc = 380; // 380ms fan-out intro
  for (let k = 0; k < totalSteps; k++) {
    stepTimes.push(acc);
    acc += (2000 * weights[k]) / wSum;
  }
  const revealAtMs = acc + 260;

  const t0 = host.now();
  let phase: 'fan' | 'flip' | 'reveal' = 'fan';
  let flipAt = 0;
  let revealAt = 0;
  let lastStepIdx = -1;
  let done = false;
  const livingHumans = game.players.filter(p => p.human && !p.bankrupt);
  const autoDismissRevealMs =
    (livingHumans.length > 0 && livingHumans.every(p => p.autopilot)) || (pl && !game.isHuman(pl)) ? 2000 : 3400;
  audio.sfx(Sfx.cardFlip);

  const enterFlip = (nowMs: number) => {
    if (phase !== 'fan') return;
    phase = 'flip';
    flipAt = nowMs;
    audio.sfx(Sfx.cardFlip);
  };

  const enterReveal = (nowMs: number) => {
    if (phase === 'reveal') return;
    phase = 'reveal';
    revealAt = nowMs;
    audio.sfx(grade >= 2 ? Sfx.fireworks : grade === 1 ? Sfx.monthlyHigh : Sfx.drawEnd);
  };

  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };

  const GRADE_COL = [0xff7eb4e8, 0xffd088ff, 0xffffd84a];
  const GRADE_BG = [0xff1c3a6e, 0xff461c72, 0xff6e4208];

  const drawRotPic = (path: string, cx: number, cy: number, cw: number, ch: number, ang: number, tint = 0xffffffff): boolean => {
    const tex = bank.pic(path, false);
    if (!tex) return false;
    const hw = cw * 0.5;
    const hh = ch * 0.5;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const rx = (lx: number, ly: number) => cx + lx * c - ly * s;
    const ry = (lx: number, ly: number) => cy + lx * s + ly * c;
    draw.quad4v(
      tex.id,
      rx(-hw, -hh), ry(-hw, -hh),
      rx(hw, -hh), ry(hw, -hh),
      rx(-hw, hh), ry(-hw, hh),
      rx(hw, hh), ry(hw, hh),
      0, 0, 1, 1,
      tint,
      false,
    );
    return true;
  };

  const fanPose = (i: number, ease: number, isHi: boolean) => {
    const u = n > 1 ? (i - (n - 1) * 0.5) / ((n - 1) * 0.5) : 0;
    const ang = u * 0.42 * ease;
    const cx = SCREEN_W * 0.5 + u * 316 * ease;
    const cy = SCREEN_H * 0.5 + 34 + u * u * 62 * ease + (isHi ? -22 : 0);
    return { cx, cy, ang };
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      const el = nowMs - t0;
      if (phase === 'fan') {
        let cur = -1;
        for (let k = 0; k < stepTimes.length; k++) {
          if (el >= stepTimes[k]) cur = k;
          else break;
        }
        if (cur !== lastStepIdx && cur >= 0) {
          lastStepIdx = cur;
          audio.ui('hover');
        }
        if (el >= revealAtMs) {
          enterFlip(nowMs);
          return;
        }
        if (el > 200 && (input.confirm || input.cancel || input.tapped)) {
          if (input.tapped) input.consumeTap();
          enterFlip(nowMs);
        }
        return;
      }
      if (phase === 'flip') {
        if (nowMs - flipAt >= 680) {
          enterReveal(nowMs);
          return;
        }
        if (nowMs - flipAt > 180 && (input.confirm || input.cancel || input.tapped)) {
          if (input.tapped) input.consumeTap();
          enterReveal(nowMs);
        }
        return;
      }
      if (revealAt > 0 && nowMs - revealAt >= autoDismissRevealMs) {
        finish();
        return;
      }
      if (input.confirm || input.cancel || input.tapped) {
        if (input.tapped) input.consumeTap();
        audio.ui('yes');
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(182, 10, 10, 36));
      const el = nowMs - t0;
      const cxMid = SCREEN_W * 0.5;
      const cyMid = SCREEN_H * 0.5;

      if (phase === 'fan' || phase === 'flip') {
        const fanK = phase === 'fan' ? clamp(el / 360, 0, 1) : 1;
        const ease = 1 - Math.pow(1 - fanK, 3);
        const flipU = phase === 'flip' ? clamp((nowMs - flipAt) / 680, 0, 1) : 0;
        const hiIdx = phase === 'flip' ? at : (lastStepIdx >= 0 ? lastStepIdx % n : -1);
        const cw = 98;
        const ch = 144;

        draw.ribbon(cxMid, 62, 268, 38, pl ? `${T(game.name(pl.id))} 抽取獎勵卡` : '抽取獎勵卡', pl ? { charId: pl.character } : undefined);

        // Draw non-highlighted curved-arc fan cards first (fading cleanly during 'flip')
        const othersAlpha = phase === 'flip' ? Math.round(255 * Math.max(0.15, 1 - flipU * 1.2)) : 255;
        for (let i = 0; i < n; i++) {
          if (i === hiIdx) continue;
          const bGrade = Math.max(0, Math.min(2, backs[i] ?? 0));
          const { cx, cy, ang } = fanPose(i, ease, false);
          const backPath = `maps/remake/rewards/RWB${GRADES[bGrade]}.png`;
          if (!drawRotPic(backPath, cx, cy, cw, ch, ang, argb(othersAlpha, 232, 236, 248))) {
            draw.roundRect(cx - cw * 0.5, cy - ch * 0.5, cw, ch, 10, argb(othersAlpha, 30, 52, 108));
          }
        }

        // Draw highlighted / flipping card on top!
        if (hiIdx >= 0) {
          const bGrade = Math.max(0, Math.min(2, backs[hiIdx] ?? grade));
          const p0 = fanPose(hiIdx, ease, true);
          if (phase === 'fan') {
            draw.softGlowCircle(p0.cx, p0.cy, 96, GRADE_COL[bGrade] & 0xffffff, 185, true);
            const backPath = `maps/remake/rewards/RWB${GRADES[bGrade]}.png`;
            if (!drawRotPic(backPath, p0.cx, p0.cy, cw + 12, ch + 18, p0.ang, 0xffffffff)) {
              draw.roundRect(p0.cx - cw * 0.5, p0.cy - ch * 0.5, cw, ch, 10, GRADE_BG[bGrade]);
              draw.textCenter(GRADES[bGrade], p0.cx, p0.cy - 12, 20, GRADE_COL[bGrade], 1);
            }
            draw.roundRect(p0.cx - 24, p0.cy - ch * 0.5 - 24, 48, 22, 11, GRADE_BG[bGrade]);
            draw.textCenter(GRADES[bGrade], p0.cx, p0.cy - ch * 0.5 - 21, 12, GRADE_COL[bGrade], 0, false);
          } else {
            // Elastic glide to center + 3D Y-axis flip + golden starburst rays!
            const moveE = 1 - Math.pow(1 - flipU, 3);
            const cx = p0.cx + (cxMid - p0.cx) * moveE;
            const cy = p0.cy + (cyMid - 6 - p0.cy) * moveE;
            const ang = p0.ang * (1 - moveE);
            const deg = flipU < 0.72 ? 180 - (flipU / 0.72) * 192 : -12 + ((flipU - 0.72) / 0.28) * 12;
            const cosY = Math.cos((deg * Math.PI) / 180);
            const showFront = cosY >= 0;
            const wCur = Math.max(6, (cw + (182 - cw) * moveE) * Math.max(0.05, Math.abs(cosY)));
            const hCur = ch + (266 - ch) * moveE;

            // Radial-masked rotating starburst behind flipping reward card
            const rot = ((nowMs - flipAt) / 6800) * Math.PI * 2;
            draw.softGlowCircle(cx, cy, 185 * moveE, GRADE_COL[grade] & 0xffffff, Math.round(135 * moveE), true);
            draw.sunburstRays(cx, cy, 275 * moveE, rot, GRADE_COL[grade] & 0xffffff, Math.round(155 * moveE));

            const imgPath = showFront ? `maps/remake/rewards/${id}.png` : `maps/remake/rewards/RWB${GRADES[bGrade]}.png`;
            if (!drawRotPic(imgPath, cx, cy, wCur, hCur, ang, 0xffffffff)) {
              draw.roundRect(cx - wCur * 0.5, cy - hCur * 0.5, wCur, hCur, 12, GRADE_BG[grade]);
            }
          }
        }

        draw.textCenter('點一下跳過動畫', cxMid, SCREEN_H - 36, 12, 0xffd8ecff, 1);
        return;
      }

      // Reveal Card Panel with soft radial-masked starburst rays
      const rot = ((nowMs - flipAt) / 8000) * Math.PI * 2;
      draw.softGlowCircle(cxMid, cyMid, 250, GRADE_COL[grade] & 0xffffff, 118, true);
      draw.sunburstRays(cxMid, cyMid, 330, rot, GRADE_COL[grade] & 0xffffff, 115);

      const w = 560;
      const h = 340;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);
      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 220, 38, '獲得獎勵卡', pl ? { charId: pl.character } : undefined);

      // Left artwork frame
      const artX = x + 32;
      const artY = y + 54;
      const artW = 162;
      const artH = 236;
      draw.roundRect(artX - 4, artY - 4, artW + 8, artH + 8, 14, GRADE_COL[grade]);
      draw.roundRect(artX, artY, artW, artH, 10, GRADE_BG[grade]);
      if (!bank.drawPicInBox(`maps/remake/rewards/${id}.png`, artX + 4, artY + 4, artW - 8, artH - 8, 'contain')) {
        draw.textCenter(id, artX + artW * 0.5, artY + artH * 0.5 - 10, 20, GRADE_COL[grade], 1);
      }
      draw.roundRect(artX + 8, artY + 8, 42, 22, 8, GRADE_BG[grade]);
      draw.strokeRoundRect(artX + 8, artY + 8, 42, 22, 8, 1.5, GRADE_COL[grade]);
      draw.textCenter(GRADES[grade], artX + 29, artY + 12, 12, GRADE_COL[grade], 1, false);

      // Right card title + description (native baked font tiers 15 / 28!)
      const rx = artX + artW + 24;
      const rw = x + w - rx - 28;
      draw.text(
        `${pl ? `${T(game.name(pl.id))} 抽到 ` : ''}${GRADES[grade]} 級獎勵卡`,
        rx,
        y + 62,
        15,
        GRADE_COL[grade],
        1,
      );
      draw.textFit(T(name), rx, y + 92, rw, 28, 0xffffef88, 1, 'left');
      draw.roundRect(rx, y + 136, rw, 106, 12, 0xfffffbe6);
      draw.strokeRoundRect(rx, y + 136, rw, 106, 12, 2, 0xffd28c24);
      draw.textWrap(T(text), rx + 14, y + 150, rw - 28, 15, 0xff3b2000, 6, 0);

      draw.candyButton(rx + rw - 148, y + h - 62, 148, 40, '發動效果', 'yes', { focused: true, px: 15 });
    },
  };
}

export function createMonthTaskDetailModal(game: Game, resolve: () => void): ModalView {
  const ch = game.challengeTracker;
  const task = ch?.monthTask();
  const goal = ch?.monthGoal() ?? 1;
  const left = ch?.daysLeft() ?? 0;
  const kindLabel = task?.kind === 'race' ? '搶先任務' : task?.kind === 'most' ? '月度比拼' : '堅持挑戰';
  const desc = task ? formatTaskGoalDesc(task.desc, goal, task.money) : '目前尚無進行中的挑戰任務。';

  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    resolve();
  };

  return {
    blocksBoard: true,
    update() {
      if (input.confirm || input.cancel || input.tapped) {
        if (input.tapped) input.consumeTap();
        audio.ui('click');
        close();
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(150, 8, 14, 36));
      const w = 560;
      const h = 368;
      const x = Math.round((SCREEN_W - w) * 0.5);
      const y = Math.round((SCREEN_H - h) * 0.5);
      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(x + w * 0.5, y + 6, 230, 38, '挑戰模式 · 本期任務');

      if (task && ch) {
        draw.roundRect(x + 28, y + 48, 92, 24, 10, 0xffffc832);
        draw.textCenter(kindLabel, x + 74, y + 52, 12, 0xff4a2200, 0);
        draw.textFit(T(task.name), x + 130, y + 49, w - 246, 18, 0xffffef88, 1, 'left');
        draw.textRight(`剩 ${left} 天`, x + w - 28, y + 52, 13, 0xffa8e4ff, 1);

        draw.roundRect(x + 28, y + 82, w - 56, 48, 10, 0xfffffbe6);
        draw.strokeRoundRect(x + 28, y + 82, w - 56, 48, 10, 1.5, 0xffd28c24);
        draw.textWrap(T(desc), x + 40, y + 92, w - 80, 14, 0xff3b2000, 4, 0);

        const live = game.players.filter(p => p.whoPlays && !p.bankrupt);
        live.forEach((p, idx) => {
          const ry = y + 144 + idx * 42;
          const val = ch.monthValue(p);
          const pct = task.kind === 'keep' ? (val === 0 ? 1 : 0) : clamp(val / Math.max(1, goal), 0, 1);
          const chr = CHARACTERS[p.character];
          draw.roundRect(x + 28, ry, w - 56, 36, 10, argb(190, 14, 30, 68));
          draw.circlePortrait(p.character, x + 50, ry + 18, 13, rgb(chr?.color ?? 0x4688d8, 255), 0xffffffff);
          draw.textFit(T(game.name(p.id)), x + 70, ry + 10, 110, 13, 0xffffffff, 1, 'left');
          // Progress bar
          const bx = x + 186;
          const bw = 224;
          draw.roundRect(bx, ry + 11, bw, 14, 7, argb(180, 6, 12, 30));
          if (pct > 0) {
            draw.roundRect(bx, ry + 11, Math.max(12, Math.round(bw * pct)), 14, 7, task.kind === 'keep' ? 0xff4ee07a : 0xffffcf40);
          }
          const valTxt = task.kind === 'keep' ? (val === 0 ? '保持中' : '已失敗') : `${val} / ${goal}`;
          draw.textRight(valTxt, x + w - 40, ry + 10, 13, 0xfffff09a, 1);
        });
      }

      draw.textCenter('點一下關閉', x + w * 0.5, y + h - 30, 13, 0xffcde4ff, 1);
    },
  };
}

// ===========================================================================
// 10. Upstream Detailed End-of-Game Results & Statistics Ceremony (results.ts)
// ===========================================================================
export function createDetailedResultsModal(
  game: Game,
  winner: number,
  mapLabel: string,
  onReturnTitle: () => void,
): ModalView {
  const res = gameResults(game, winner);
  const wonHuman = res.players.some(p => p.winner && p.human);
  if (wonHuman) {
    recordClear(game.settings.mapId);
  }
  const clearCount = getClears(game.settings.mapId);

  audio.pushTheme(wonHuman ? Theme.ending : Theme.bankrupt);
  const feat = res.players.find(p => p.human && p.winner) ?? res.players.find(p => p.human) ?? res.players[0];
  let selIdx = Math.max(0, res.players.findIndex(p => p.p === feat?.p));
  if (feat) {
    audio.speak(EVENT_VOICE[feat.character]?.[wonHuman ? 24 : 25]);
  }
  if (wonHuman) audio.sfx(Sfx.fireworks);

  const STAT_ICONS = [
    'assets', 'money', 'land', 'build', 'facility', 'stock', 'toll-in', 'toll-out',
    'cards', 'tools', 'lucky', 'unlucky', 'rivals', 'confine', 'lottery', 'minigame', 'casino', 'crown', 'days',
  ];
  for (const ic of STAT_ICONS) bank.pic(`maps/remake/stats/${ic}.png`, false);

  const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${money(Math.abs(n))}`;
  const topNames = (m: Record<number, number>, nameOf: (id: number) => string, limit = 3): string =>
    Object.entries(m)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
      .slice(0, limit)
      .map(([id, v]) => `${T(nameOf(Number(id)))}×${v}`)
      .join(' · ');

  const t0 = host.now();
  let done = false;
  const exit = () => {
    if (done) return;
    done = true;
    audio.popTheme();
    onReturnTitle();
  };

  type StatTile = { ic: string; lbl: string; val: string; sub?: string; col: number };
  type CachedLedger = { tiles: StatTile[]; summary: string };
  let cachedSelIdx = -1;
  let cachedLedger: CachedLedger | null = null;
  const buildLedger = (idx: number): CachedLedger | null => {
    const cur = res.players[idx] ?? res.players[0];
    if (!cur) return null;
    const s = cur.stats;
    const tiles: StatTile[] = [
      { ic: 'assets', lbl: T('總資產'), val: money(cur.assets), sub: T(`最高 ${money(Math.max(s.maxAssets, cur.assets))}`), col: 0xffffef88 },
      { ic: 'money', lbl: T('現金＋存款'), val: money(s.finalCash + s.finalBank), sub: T(s.finalLoan ? `貸款 ${money(s.finalLoan)}` : '無負債'), col: 0xffffffff },
      { ic: 'land', lbl: T('買地'), val: T(`${s.landsBought} 塊`), sub: s.landSpent ? T(`花費 ${money(s.landSpent)}`) : '', col: 0xffffffff },
      { ic: 'build', lbl: T('蓋房'), val: T(`${s.buildings} 次`), sub: T(`共加 ${s.levelsAdded} 級`), col: 0xffffffff },
      { ic: 'facility', lbl: T('大型設施'), val: T(`${sum(s.facilitiesBuilt)} 座`), sub: s.plotsBought ? T(`買地 ${s.plotsBought} 塊`) : '', col: 0xffffffff },
      { ic: 'stock', lbl: T('股票獲利'), val: signed(s.stockProfit), sub: T(`未實現 ${signed(s.unrealized)}`), col: s.stockProfit > 0 ? 0xff7cff98 : s.stockProfit < 0 ? 0xffff8888 : 0xffffffff },
      { ic: 'toll-in', lbl: T('過路費收入'), val: money(s.tollsReceived), sub: T(`${s.tollsReceivedCount} 次`), col: s.tollsReceived > 0 ? 0xff7cff98 : 0xffffffff },
      { ic: 'toll-out', lbl: T('過路費支出'), val: money(s.tollsPaid), sub: T(`${s.tollsPaidCount} 次`), col: s.tollsPaid > 0 ? 0xffff9292 : 0xffffffff },
      { ic: 'cards', lbl: T('卡片'), val: T(`用 ${sum(s.cardsUsed)}`), sub: T(`購買 ${sum(s.cardsBought)}`), col: 0xffffffff },
      { ic: 'tools', lbl: T('道具'), val: T(`用 ${sum(s.toolsUsed)}`), sub: T(`購買 ${sum(s.toolsBought)}`), col: 0xffffffff },
      { ic: 'lucky', lbl: T('幸運事件'), val: T(`${s.lucky} 次`), col: 0xff7cff98 },
      { ic: 'unlucky', lbl: T('倒楣事件'), val: T(`${s.unlucky} 次`), col: 0xffff9292 },
      { ic: 'rivals', lbl: T('打倒對手'), val: T(`${s.rivalsBankrupted} 人`), col: 0xffffffff },
      { ic: 'confine', lbl: T('住院／坐牢'), val: T(`${s.hospitalDays}／${s.prisonDays} 天`), col: 0xffffffff },
      { ic: 'lottery', lbl: T('樂透中獎'), val: T(`${s.lotteryWins} 次`), sub: s.lotteryPrize ? money(s.lotteryPrize) : '', col: 0xffffffff },
      s.casinoGames > 0
        ? { ic: 'casino', lbl: T('賭場戰績'), val: T(`贏 ${s.casinoWins}/${s.casinoGames}`), sub: signed(s.casinoNet), col: s.casinoNet >= 0 ? 0xff7cff98 : 0xffff8888 }
        : { ic: 'minigame', lbl: T('小遊戲'), val: T(`${s.miniGames} 場`), sub: s.miniGamePoints ? T(`得 ${s.miniGamePoints} 點`) : '', col: 0xffffffff },
    ];
    const gTxt = topNames(s.gods, id => OBJECT_NAMES[id - 1] ?? '神明', 3);
    const cTxt = topNames(s.cardsUsed, cardName, 3);
    const tTxt = topNames(s.toolsUsed, id => TOOLS.find(x => x.id === id)?.name ?? `道具${id}`, 3);
    const summary = [
      gTxt ? `神明：${gTxt}` : '',
      cTxt ? `卡片：${cTxt}` : '',
      tTxt ? `道具：${tTxt}` : '',
    ]
      .filter(Boolean)
      .join('  |  ') || '本局尚無神明附身或道具使用紀錄';
    return { tiles, summary };
  };

  // Precompute static player row labels once (zero per-frame template/T() churn!)
  const winRow = res.players.find(p => p.winner) ?? res.players[0];
  const winCh = winRow ? CHARACTERS[winRow.character] : undefined;
  const heroHeadline = winRow
    ? res.coop
      ? res.coop.side === 'human'
        ? '玩家聯手獲勝！'
        : '電腦聯手獲勝！'
      : `${T(game.name(winRow.p))} 獲得勝利！`
    : '';
  const heroMetaLine = `${T(mapLabel)} · 共 ${res.days} 天 · ${format(res.date)}${clearCount > 0 ? ` · 本圖已通關 ${clearCount} 次` : ''}`;
  const playerMeta = res.players.map(pr => ({
    nameLbl: `${T(game.name(pr.p))}${pr.human ? ' (玩家)' : ''}`,
    subLbl: pr.bankrupt
      ? `第 ${Math.max(1, pr.fellDay + 1)} 天破產`
      : `地${pr.lots} · 房${pr.houses}級 · ${money(pr.assets)}`,
    col: rgb(CHARACTERS[pr.character]?.color ?? 0x4888d8, 255),
    rankStr: String(pr.rank),
  }));
  const MEDAL_COL = [0xffffd84a, 0xffd4deec, 0xffd89658, 0xff6e7c98];
  const CONFETTI_COLS = [0xffffd84a, 0xffff5c8a, 0xff5cd6ff, 0xff9dff7a, 0xffc38cff];

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (input.up || input.left) {
        selIdx = (selIdx - 1 + res.players.length) % res.players.length;
        audio.ui('hover');
      } else if (input.down || input.right) {
        selIdx = (selIdx + 1) % res.players.length;
        audio.ui('hover');
      }
      if (nowMs - t0 > 380 && (input.confirm || input.cancel || input.btnPressed(BTN.START))) {
        audio.ui('yes');
        exit();
        return;
      }
      // Touch: player ranking rows on left column
      for (let i = 0; i < res.players.length; i++) {
        if (input.hitTap(28, 116 + i * 71, 248, 64)) {
          input.consumeTap();
          selIdx = i;
          audio.ui('click');
          return;
        }
      }
      // Touch: Return to Title button (cleanly inset inside msgBox dashed border!)
      if (input.hitTap(SCREEN_W - 234, 460, 192, 36)) {
        input.consumeTap();
        audio.ui('yes');
        exit();
      }
    },
    render(nowMs) {
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, wonHuman ? 0xff163472 : 0xff1c1632, 0xff090e20);
      const t = (nowMs - t0) / 1000;
      if (wonHuman) {
        for (let i = 0; i < 28; i++) {
          const px = ((i * 71 + Math.sin(t * 2 + i) * 24) % SCREEN_W + SCREEN_W) % SCREEN_W;
          const py = (i * 43 + t * (66 + (i % 4) * 18)) % SCREEN_H;
          draw.rect(px, py, 6, 9, CONFETTI_COLS[i % 5]);
        }
      }

      const x = 14;
      const y = 14;
      const w = SCREEN_W - 28;
      const h = SCREEN_H - 28;
      draw.msgBox(x, y, w, h, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(SCREEN_W * 0.5, y + 6, 260, 38, wonHuman ? '對局勝利 · 終局戰報' : '對局結束 · 終局戰報');

      if (selIdx !== cachedSelIdx || !cachedLedger) {
        cachedSelIdx = selIdx;
        cachedLedger = buildLedger(selIdx);
      }

      const rx = 290;
      const rw = SCREEN_W - rx - 28;
      const cols = 4;
      const gap = 7;
      const tw = Math.floor((rw - gap * (cols - 1)) / cols);
      const th = 64;
      const chipY = 116 + 4 * (th + gap) + 2;
      const tileBg = argb(205, 14, 30, 68);
      const tileBd = argb(130, 130, 175, 240);
      const nPl = res.players.length;

      // ===== LAYER 1: ALL rounded card fills (hero + player cards + 16 stat tiles + summary strip) =====
      draw.roundRect(28, 44, w - 28, 64, 14, argb(200, 12, 26, 64));
      for (let i = 0; i < nPl; i++) {
        if (i === selIdx) continue;
        draw.roundRect(28, 116 + i * 71, 248, 64, 12, argb(195, 14, 28, 66));
      }
      if (selIdx >= 0 && selIdx < nPl) {
        draw.roundRect(28, 116 + selIdx * 71, 248, 64, 12, argb(235, 38, 84, 172));
      }
      if (cachedLedger) {
        for (let i = 0; i < cachedLedger.tiles.length; i++) {
          draw.roundRect(rx + (i % cols) * (tw + gap), 116 + Math.floor(i / cols) * (th + gap), tw, th, 10, tileBg);
        }
        draw.roundRect(rx, chipY, rw, 38, 10, argb(185, 10, 22, 54));
      }

      // ===== LAYER 2: ALL anti-aliased card borders (skins.line -> ~3 GXM draws total!) =====
      draw.strokeRoundRect(28, 44, w - 28, 64, 14, 1.5, wonHuman ? 0xffffd85a : 0xff7088b8);
      for (let i = 0; i < nPl; i++) {
        if (i === selIdx) continue;
        draw.strokeRoundRect(28, 116 + i * 71, 248, 64, 12, 1.5, 0xff5472a8);
      }
      if (selIdx >= 0 && selIdx < nPl) {
        draw.strokeRoundRect(28, 116 + selIdx * 71, 248, 64, 12, 2.5, 0xffffe866);
      }
      if (cachedLedger) {
        for (let i = 0; i < cachedLedger.tiles.length; i++) {
          draw.strokeRoundRect(rx + (i % cols) * (tw + gap), 116 + Math.floor(i / cols) * (th + gap), tw, th, 10, 1.2, tileBd);
        }
      }

      // ===== LAYER 3: ALL circles (portrait shadows -> portrait rings -> white inner bgs -> medals) =====
      const shCol = argb(76, 0, 0, 0);
      if (winRow) draw.circle(66, 77.2, 25, shCol);
      for (let i = 0; i < nPl; i++) draw.circle(86, 116 + i * 71 + 33.2, 21, shCol);
      if (winRow) draw.circle(66, 76, 24, rgb(winCh?.color ?? 0xffd85a, 255));
      for (let i = 0; i < nPl; i++) draw.circle(86, 116 + i * 71 + 32, 20, playerMeta[i].col);
      if (winRow) draw.circle(66, 76, 20.5, 0xffffffff);
      for (let i = 0; i < nPl; i++) draw.circle(86, 116 + i * 71 + 32, 17.5, 0xffffffff);
      for (let i = 0; i < nPl; i++) draw.circle(50, 116 + i * 71 + 32, 13, MEDAL_COL[Math.min(3, i)]);

      // ===== LAYER 4: ALL circular portrait faces in ONE SINGLE GXM DRAW CALL! =====
      if (winRow) draw.circlePortraitFace(winRow.character, 66, 76, 24);
      for (let i = 0; i < nPl; i++) draw.circlePortraitFace(res.players[i].character, 86, 116 + i * 71 + 32, 20);

      // ===== LAYER 5: Trophy & 16 stat icons =====
      if (wonHuman) {
        bank.drawPicInBox('maps/remake/stats/trophy.png', SCREEN_W - 92, 50, 52, 52, 'contain');
      }
      if (cachedLedger) {
        const tiles = cachedLedger.tiles;
        for (let i = 0; i < tiles.length; i++) {
          const tx = rx + (i % cols) * (tw + gap);
          const ty = 116 + Math.floor(i / cols) * (th + gap);
          bank.drawPicInBox(`maps/remake/stats/${tiles[i].ic}.png`, tx + 8, ty + 7, 20, 20, 'contain');
        }
      }

      // ===== LAYER 6: ALL text grouped tightly by tint color (collapses 58 GXM draws -> ~9 draws!) =====
      // 6a. Gold headline + winner names + gold stat values
      if (winRow) draw.text(heroHeadline, 104, 50, 22, 0xffffef88, 1);
      for (let i = 0; i < nPl; i++) {
        if (res.players[i].winner) draw.textFit(playerMeta[i].nameLbl, 114, 116 + i * 71 + 10, 152, 14, 0xffffef88, 1, 'left');
      }
      if (cachedLedger) {
        const tiles = cachedLedger.tiles;
        for (let i = 0; i < tiles.length; i++) {
          if (tiles[i].col !== 0xffffef88) continue;
          draw.textFit(tiles[i].val, rx + (i % cols) * (tw + gap) + 10, 116 + Math.floor(i / cols) * (th + gap) + 29, tw - 18, 15, 0xffffef88, 1, 'left');
        }
        // 6b. White non-winner names + white stat values
        for (let i = 0; i < nPl; i++) {
          if (!res.players[i].winner) draw.textFit(playerMeta[i].nameLbl, 114, 116 + i * 71 + 10, 152, 14, 0xffffffff, 1, 'left');
        }
        for (let i = 0; i < tiles.length; i++) {
          if (tiles[i].col !== 0xffffffff) continue;
          draw.textFit(tiles[i].val, rx + (i % cols) * (tw + gap) + 10, 116 + Math.floor(i / cols) * (th + gap) + 29, tw - 18, 15, 0xffffffff, 1, 'left');
        }
        // 6c. Green positive stat values
        for (let i = 0; i < tiles.length; i++) {
          if (tiles[i].col !== 0xff7cff98) continue;
          draw.textFit(tiles[i].val, rx + (i % cols) * (tw + gap) + 10, 116 + Math.floor(i / cols) * (th + gap) + 29, tw - 18, 15, 0xff7cff98, 1, 'left');
        }
        // 6d. Coral/red negative stat values
        for (let i = 0; i < tiles.length; i++) {
          if (tiles[i].col !== 0xffff9292 && tiles[i].col !== 0xffff8888) continue;
          draw.textFit(tiles[i].val, rx + (i % cols) * (tw + gap) + 10, 116 + Math.floor(i / cols) * (th + gap) + 29, tw - 18, 15, tiles[i].col, 1, 'left');
        }
        // 6e. ALL 16 stat labels (0xffbed8ff -> 1 single GXM draw!)
        for (let i = 0; i < tiles.length; i++) {
          draw.textFit(tiles[i].lbl, rx + (i % cols) * (tw + gap) + 32, 116 + Math.floor(i / cols) * (th + gap) + 8, tw - 38, 12, 0xffbed8ff, 0, 'left');
        }
        // 6f. ALL 16 stat sub-labels (0xffa8c2e8 -> 1 single GXM draw!)
        for (let i = 0; i < tiles.length; i++) {
          if (!tiles[i].sub) continue;
          draw.textFit(tiles[i].sub!, rx + (i % cols) * (tw + gap) + 10, 116 + Math.floor(i / cols) * (th + gap) + 47, tw - 18, 10, 0xffa8c2e8, 0, 'left');
        }
        // 6g. Summary strip
        draw.textFit(cachedLedger.summary, rx + 12, chipY + 11, rw - 24, 12, 0xffffea9a, 0, 'left');
      }
      // 6h. Medal ranks + hero meta + player sub-labels
      for (let i = 0; i < nPl; i++) {
        draw.textCenter(playerMeta[i].rankStr, 50, 116 + i * 71 + 24, 14, 0xff281600, 0, false);
      }
      draw.textFit(heroMetaLine, 104, 81, w - 236, 13, 0xffd4e8ff, 0, 'left');
      for (let i = 0; i < nPl; i++) {
        if (!res.players[i].bankrupt) draw.textFit(playerMeta[i].subLbl, 114, 116 + i * 71 + 35, 152, 12, 0xffc8e2ff, 0, 'left');
      }
      for (let i = 0; i < nPl; i++) {
        if (res.players[i].bankrupt) draw.textFit(playerMeta[i].subLbl, 114, 116 + i * 71 + 35, 152, 12, 0xffff9898, 0, 'left');
      }

      draw.text('點選左側角色檢視戰績', 34, 471, 12, 0xffd0e6ff, 0);
      draw.candyButton(SCREEN_W - 234, 460, 192, 36, '回到主菜單', 'yes', { focused: true, px: 15 });
    },
  };
}

// ===========================================================================
// 11. P1: Official 640x480 Monthly Lottery Draw Stage (`lottery-draw`, Panel#15/16/17)
// Exact upstream lottery.ts drawScreen: stage, spinning machine FLC #16, balls & confetti #17!
// ===========================================================================
export function createLotteryDrawModal(
  game: Game,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const winNum = clamp(Number(data.number ?? 1), 1, 36);
  const winner = Number(data.winner ?? -1);
  const prize = Number(data.prize ?? 0);
  const pool = Number(data.pool ?? game.lotteryPool);
  const tickets = Array.isArray(data.tickets) ? (data.tickets as number[]) : [...game.places.lottery];
  const two = String(winNum).padStart(2, '0');
  const d0 = Number(two[0]) || 0;
  const d1 = Number(two[1]) || 0;

  const DRAW_LINES = {
    hello: '嗨！\n又到了每月\n十五號樂透\n開獎時間∼',
    now: '現在馬上為您\n開出這一期的\n號碼……',
    who: '本月份的得主\n是……',
    sorry: 'SORRY！\n本月份沒有人\n得獎∼',
    carry: '獎金將累積\n到下個月……',
  };

  // Load stage backdrop, hosts & static globe frame 0 immediately; stream spinning FLC (#16) & confetti (#17) on Core 2
  bank.warmSpriteFrame('Panel', 15, 0, false);
  bank.warmSpriteFrame('Panel', 15, 1, false);
  bank.warmSpriteFrame('Panel', 15, 3, false);
  bank.warmSpriteFrame('Panel', 16, 0, false);
  bank.queueBgSprite('Panel', 15);
  bank.queueBgSprite('Panel', 16);
  if (winner >= 0) bank.queueBgSprite('Panel', 17);
  bank.warmSprite('Data', 517, false);
  audio.pushTheme(Theme.draw);

  const STAGE_SCALE = SCREEN_H / 480;
  const STAGE_W640 = Math.round(640 * STAGE_SCALE); // 725
  const STAGE_OX = Math.round((SCREEN_W - STAGE_W640) * 0.5); // 117
  const sx = (vx: number) => STAGE_OX + vx * STAGE_SCALE;
  const sy = (vy: number) => vy * STAGE_SCALE;

  type DrawPhase = 'hello' | 'now' | 'spin' | 'balls' | 'result';
  let phase: DrawPhase = 'hello';
  let phaseAt = host.now();
  let spinFrame = 0;
  let confFrame = 0;
  let resultSubPhase = 0;
  let done = false;

  // Speak presenter's opening line (#0017)
  audio.speakLine(undefined, DRAW_LINES.hello);

  const finish = () => {
    if (done) return;
    done = true;
    audio.stopSpeech();
    audio.popTheme();
    if (host.tex_bytes() > 132 * 1024 * 1024) {
      bank.trimNow(116 * 1024 * 1024, 90);
    }
    resolve();
  };

  // Upstream lottery.ts:250-253: standard shows all active players; >4 (12-player Tycoon) shows ticket-holders in tight grid
  const many = game.players.length > 4;
  const shown = game.players
    .map((q, i) => ({ q, i, mine: tickets.map((b, k) => (b === i + 1 ? k + 1 : 0)).filter(Boolean) }))
    .filter(x => (many ? x.mine.length > 0 : x.q.whoPlays || x.mine.length));
  const tight = many && shown.length > 4;

  // Helper: draw multi-line text centered strictly on optical body center (cx, cy) matching upstream BUBBLE_BODY!
  const drawCenteredLines = (txt: string, cx: number, cy: number, maxW: number, px: number, color: number, lineGap = 3) => {
    const rawLines = T(txt).split('\n').filter(Boolean);
    const lineH = Math.round(px * 1.28) + lineGap;
    const totalH = rawLines.length * lineH - lineGap;
    let y0 = Math.round(cy - totalH * 0.5);
    for (const ln of rawLines) {
      draw.textFit(ln, Math.round(cx - maxW * 0.5), y0, maxW, px, color, 0, 'center');
      y0 += lineH;
    }
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      const el = nowMs - phaseAt;
      if (phase === 'hello') {
        if (el >= 1400 || (el >= 250 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          phase = 'now';
          phaseAt = nowMs;
          audio.speakLine(undefined, DRAW_LINES.now);
        }
        return;
      }
      if (phase === 'now') {
        if (el >= 1200 || (el >= 250 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          phase = 'spin';
          phaseAt = nowMs;
          spinFrame = 1;
          audio.stopSpeech();
          audio.sfx(Sfx.drawStart);
        }
        return;
      }
      if (phase === 'spin') {
        // Upstream lottery.ts:335: 42 frames at 50ms/tick, then resets to frame 0
        spinFrame = Math.min(41, 1 + Math.floor(el / 50));
        if (el >= 41 * 50 || (el >= 450 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          spinFrame = 0;
          phase = 'balls';
          phaseAt = nowMs;
          audio.sfx(Sfx.special);
          if (winner >= 0) audio.speakLine(undefined, DRAW_LINES.who);
        }
        return;
      }
      if (phase === 'balls') {
        const waitMs = winner >= 0 ? 1400 : 900;
        if (el >= waitMs || (el >= 300 && (input.confirm || input.tapped))) {
          if (input.tapped) input.consumeTap();
          phase = 'result';
          phaseAt = nowMs;
          resultSubPhase = 0;
          audio.sfx(Sfx.drawEnd);
          if (winner >= 0) {
            const wpl = game.players[winner];
            if (wpl) audio.speak(20 + wpl.character);
          } else {
            audio.speakLine(undefined, DRAW_LINES.sorry);
          }
        }
        return;
      }
      if (phase === 'result') {
        if (winner >= 0) {
          if (el >= 900) {
            confFrame = Math.min(36, Math.floor((el - 900) / 50));
          }
          if (resultSubPhase === 0 && el >= 900 + 37 * 50) {
            resultSubPhase = 1;
            audio.speak(32); // 恭喜您獨得所有獎金！
          }
          if (el >= 4600 || (el >= 500 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            finish();
          }
        } else {
          if (resultSubPhase === 0 && el >= 1600) {
            resultSubPhase = 1;
            audio.speakLine(undefined, DRAW_LINES.carry);
          }
          if (el >= 3300 || (el >= 450 && (input.confirm || input.cancel || input.tapped))) {
            if (input.tapped) input.consumeTap();
            finish();
          }
        }
      }
    },
    render(nowMs) {
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff28144a, 0xff100824);
      draw.roundRect(STAGE_OX - 3, 0, STAGE_W640 + 6, SCREEN_H, 2, 0xffffd85a);

      draw.pushClip(STAGE_OX, 0, STAGE_W640, SCREEN_H);
      // Stage backdrop (#15.0)
      bank.drawSprite('Panel', 15, 0, STAGE_OX, 0, STAGE_SCALE);

      // Spinning ball machine FLC (#16): upstream lottery.css:120-124 scales (1.24, 1.06) from bottom-center (50% 100%)
      // paired with baked radial-ellipse alpha mask so the static background globe never pokes out & dark corners vanish!
      const mf = bank.frameSize('Panel', 16, spinFrame);
      const mw = mf ? mf.w : 275;
      const mh = mf ? mf.h : 270;
      const dmW = mw * 1.24;
      const dmH = mh * 1.06;
      const dmX = 183 - (dmW - mw) * 0.5;
      const dmY = 75 - (dmH - mh);
      bank.drawSpriteInBox('Panel', 16, spinFrame, sx(dmX), sy(dmY), dmW * STAGE_SCALE, dmH * STAGE_SCALE, 0xffffffff, false, 'stretch');

      // Board girl (#15.3 / jumping #15.6 on win) + Presenter (#15.1 / pointing #15.2 during spin / clapping #15.5 / crying #15.4)
      const wonNow = phase === 'result' && winner >= 0;
      const lostNow = phase === 'result' && winner < 0;
      const spinning = phase === 'spin';
      const bob = spinning ? 0 : Math.sin(nowMs * 0.005) * 2.5;
      if (wonNow) {
        bank.drawSprite('Panel', 15, 6, sx(0), sy(0), STAGE_SCALE);
        bank.drawSprite('Panel', 15, 5, sx(505), sy(66) + bob, STAGE_SCALE);
      } else {
        bank.drawSprite('Panel', 15, 3, sx(7), sy(66), STAGE_SCALE);
        if (spinning) {
          bank.drawSprite('Panel', 15, 2, sx(418), sy(66), STAGE_SCALE);
        } else {
          bank.drawSprite('Panel', 15, lostNow ? 4 : 1, sx(lostNow ? 489 : 472), sy(lostNow ? 116 : 66) + bob, STAGE_SCALE);
        }
      }

      // Pool sign on girl's board: upstream lottery.ts:222 (23, 176, 116, 70), raised to (33, 3) on win
      const pbX = wonNow ? 33 : 23;
      const pbY = wonNow ? 3 : 176;
      const pbCx = sx(pbX + 58);
      draw.textCenter('累積獎金', pbCx, sy(pbY + 12), 14, 0xff4f35b1, 0);
      draw.textCenter(money(pool), pbCx, sy(pbY + 34), 16, 0xffe0202a, 0, false);

      // Monthly draw date banner on pedestal: upstream .ld-date (226, 342, 188, 24) pink gradient + 2px white border!
      const dx = sx(226), dy = sy(342), dw = 188 * STAGE_SCALE, dh = 24 * STAGE_SCALE;
      draw.roundRect(dx - 2, dy - 2, dw + 4, dh + 4, 13, 0xffffffff);
      draw.roundRectGradV(dx, dy, dw, dh, 11, 0xffff7ab0, 0xffd8306a);
      draw.textCenter(`${month(game.date)}月${day(game.date)}日・每月15日開獎`, sx(320), Math.round(dy + (dh - 14) * 0.5), 12, 0xffffffff, 0);

      // Player Ticket Boxes (bottom corners — supports 4 standard or up to 12 Tycoon ticket-holders!)
      const rowsL = Math.max(1, Math.ceil(shown.length / 2));
      const hL = tight ? Math.max(28, Math.floor(134 / rowsL) - 4) : 60;
      const stdPos: [number, number][] = [[16, 340], [16, 410], [410, 340], [410, 410]];
      const hitRevealed = phase === 'balls' || phase === 'result';
      shown.forEach(({ q, i, mine }, k) => {
        const [bx, by] = tight
          ? [k % 2 ? 410 : 16, 340 + Math.floor(k / 2) * (hL + 4)]
          : (stdPos[many ? k : i] ?? stdPos[k % 4]);
        const rx = sx(bx), ry = sy(by), rw = 214 * STAGE_SCALE, rh = hL * STAGE_SCALE;
        const isWin = phase === 'result' && i === winner;
        const charCol = rgb(CHARACTERS[q.character]?.color ?? 0x88b4ff, 255);
        if (isWin) {
          draw.roundRectGradV(rx, ry, rw, rh, 12, argb(225, 255, 190, 40), argb(215, 255, 110, 60));
        } else {
          draw.roundRect(rx, ry, rw, rh, 12, argb(176, 6, 10, 40));
        }
        draw.strokeRoundRect(rx, ry, rw, rh, 12, 2, isWin ? 0xffffffff : charCol);
        const headSz = (tight ? 22 : 42) * STAGE_SCALE;
        const hx = rx + 6, hy = ry + (rh - headSz) * 0.5;
        draw.circle(hx + headSz * 0.5, hy + headSz * 0.5, headSz * 0.5 + 1, argb(46, 255, 255, 255));
        if (!bank.drawSpriteInBox('Panel', 15, 25 + q.character, hx + 2, hy + 2, headSz - 4, headSz - 4)) {
          draw.circlePortrait(q.character, hx + headSz * 0.5, hy + headSz * 0.5, headSz * 0.48, charCol, 0xffffffff);
        }
        const nx0 = hx + headSz + 8;
        const availW = rx + rw - nx0 - 6;
        if (!mine.length) {
          draw.textFit('沒有買', nx0, Math.round(ry + (rh - 14) * 0.5), availW, 12, argb(165, 255, 255, 255), 0, 'left');
        } else {
          // Upstream .ld-num: 3D silver pill badges turning bright glowing gold on hit!
          const pillW = tight ? 24 : 30;
          const pillH = tight ? 16 : 21;
          const gapX = 4, gapY = 3;
          const perRow = Math.max(1, Math.floor((availW + gapX) / (pillW + gapX)));
          const totalRows = Math.min(2, Math.ceil(mine.length / perRow));
          const startY = Math.round(ry + (rh - (totalRows * pillH + (totalRows - 1) * gapY)) * 0.5);
          for (let mi = 0; mi < Math.min(mine.length, perRow * 2); mi++) {
            const num = mine[mi];
            const isHit = hitRevealed && num === winNum;
            const px = nx0 + (mi % perRow) * (pillW + gapX);
            const py = startY + Math.floor(mi / perRow) * (pillH + gapY);
            if (isHit) {
              draw.roundRect(px - 2, py - 2, pillW + 4, pillH + 4, pillH * 0.5 + 2, argb(140, 255, 242, 122));
              draw.roundRectGradV(px, py, pillW, pillH, pillH * 0.5, 0xfffffbe0, 0xffffa030);
            } else {
              draw.roundRectGradV(px, py, pillW, pillH, pillH * 0.5, 0xffffffff, 0xff9aa4cc);
            }
            draw.textCenter(String(num).padStart(2, '0'), px + pillW * 0.5, py + Math.max(1, Math.floor((pillH - 13) * 0.5)), 12, isHit ? 0xff8a1000 : 0xff14183a, 0, false);
          }
        }
      });

      // Revealed winning number balls (#15.37+d in pedestal with drop-in + Data#517.8+d on globe!)
      if (hitRevealed) {
        const bEl = phase === 'balls' ? nowMs - phaseAt : 9999;
        const drop0 = Math.min(1, bEl / 420);
        const drop1 = Math.min(1, Math.max(0, bEl - 280) / 420);
        const dy0 = (1 - Math.pow(1 - drop0, 3)) * 0 - (1 - drop0) * 70;
        const dy1 = (1 - Math.pow(1 - drop1, 3)) * 0 - (1 - drop1) * 70;
        if (drop0 > 0) {
          bank.drawSprite('Panel', 15, 37 + d0, sx(286), sy(405 + dy0), STAGE_SCALE);
          bank.drawSprite('Data', 517, 8 + d0, sx(300), sy(220), STAGE_SCALE);
        }
        if (drop1 > 0) {
          bank.drawSprite('Panel', 15, 37 + d1, sx(358), sy(405 + dy1), STAGE_SCALE);
          bank.drawSprite('Data', 517, 8 + d1, sx(340), sy(220), STAGE_SCALE);
        }
      }

      // Speech Bubble (#15.22) — hidden during 'spin' just like upstream! Text optically centered at BUBBLE_BODY {0.438, 0.500}
      if (phase === 'hello' || phase === 'now' || (phase === 'balls' && winner >= 0)) {
        const line = phase === 'hello' ? DRAW_LINES.hello : phase === 'now' ? DRAW_LINES.now : DRAW_LINES.who;
        const bx = 300, by = 47, bw = 187, bh = 140;
        bank.drawSpriteInBox('Panel', 15, 22, sx(bx), sy(by), bw * STAGE_SCALE, bh * STAGE_SCALE, 0xffffffff, false, 'stretch');
        const cx = sx(bx + bw * 0.438);
        const cy = sy(by + bh * 0.5);
        const isLong = line.split('\n').length > 3;
        drawCenteredLines(line, cx, cy, 134 * STAGE_SCALE, isLong ? 14 : 16, 0xff101010, isLong ? 2 : 4);
      } else if (wonNow) {
        if (nowMs - phaseAt >= 900) {
          bank.drawSprite('Panel', 17, confFrame, sx(205), sy(0), STAGE_SCALE);
        }
        // Upstream result(24, 0.74, 0): top at y=4, optical center BUBBLE_BODY['Panel/15/24'] = {0.503, 0.464}
        const f24 = bank.frameSize('Panel', 15, 24);
        const rw = (f24 ? f24.w : 233) * 0.74;
        const rh = (f24 ? f24.h : 192) * 0.74;
        const rx = 320 - rw * 0.5, ry = 4;
        bank.drawSpriteInBox('Panel', 15, 24, sx(rx), sy(ry), rw * STAGE_SCALE, rh * STAGE_SCALE, 0xffffffff, false, 'stretch');
        const cx = sx(rx + rw * 0.503), cy = sy(ry + rh * 0.464);
        const wpl = game.players[winner];
        if (wpl) draw.circlePortrait(wpl.character, cx, cy - 30, 19, 0xffffffff, 0xffffffff);
        draw.textCenter(T(game.name(winner)), cx, cy - 5, 18, 0xffff0000, 1);
        const subTxt = resultSubPhase >= 1 ? `${T('恭喜獨得')} ${money(prize)} ${T('元')}！` : `${T('獨得')} ${money(prize)} ${T('元')}`;
        draw.textCenter(subTxt, cx, cy + 20, 13, 0xff5a1a00, 0, false);
      } else if (lostNow) {
        // Upstream result(23, 0.86, 2): top at y=6, optical center BUBBLE_BODY['Panel/15/23'] = {0.508, 0.506}
        const f23 = bank.frameSize('Panel', 15, 23);
        const rw = (f23 ? f23.w : 233) * 0.86;
        const rh = (f23 ? f23.h : 192) * 0.86;
        const rx = 320 - rw * 0.5, ry = 6;
        bank.drawSpriteInBox('Panel', 15, 23, sx(rx), sy(ry), rw * STAGE_SCALE, rh * STAGE_SCALE, 0xffffffff, false, 'stretch');
        const cx = sx(rx + rw * 0.508), cy = sy(ry + rh * 0.506);
        const missTxt = resultSubPhase >= 1 ? DRAW_LINES.carry : DRAW_LINES.sorry;
        drawCenteredLines(missTxt, cx, cy, rw * 0.72 * STAGE_SCALE, 15, 0xff5a1a00, 3);
      }

      draw.popClip();

      // Side bezel summary
      draw.textCenter('每月樂透', 58, 36, 15, 0xffffe27a, 1);
      draw.textCenter('本期獎池', 58, 72, 12, 0xffd0c4f8, 0);
      draw.textCenter(money(pool), 58, 94, 15, 0xffffea72, 1, false);
      ['點一下畫面', '快進 / 繼續'].forEach((ln, li) => {
        draw.richText(ln, 8, 470 + li * 22, 12, 0xffbfaee8, 0);
      });
    },
  };
}

/** Upstream lottery.ts `fxScreens['lottery-ticket']`: brief buyer ticket stub card with red stamp! */
export function createLotteryTicketModal(
  game: Game,
  playerId: number | undefined,
  num: number,
  resolve: () => void,
): ModalView {
  const pl = playerId !== undefined && game.isPlayerId(playerId) ? game.players[playerId] : undefined;
  const two = String(clamp(num, 1, 36)).padStart(2, '0');
  const t0 = host.now();
  bank.warmSpriteFrame('Panel', 12, 0, false);
  audio.sfx(Sfx.cardFlip);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    resolve();
  };
  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      if (nowMs - t0 >= 1650 || (nowMs - t0 >= 220 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      draw.rect(0, 46, STAGE_W, SCREEN_H - 46, argb(96, 12, 6, 28));
      const el = nowMs - t0;
      const pop = Math.min(1, el / 260);
      const ease = 1 - Math.pow(1 - pop, 3);
      const sc = 0.78 + 0.22 * ease;
      const w = Math.round(356 * sc);
      const h = Math.round(218 * sc);
      const x = Math.round((STAGE_W - w) * 0.5);
      const y = 46 + Math.round((SCREEN_H - 46 - h) * 0.5) + Math.round((1 - ease) * 32);

      // 1:1 Upstream .lt-ticket (lottery.css:104-117): crimson outer halo, gold border, pink-orange header & striped paper!
      draw.roundRect(x - 4, y + 10, w + 8, h + 6, 18, argb(120, 0, 0, 0));
      draw.roundRect(x - 5, y - 5, w + 10, h + 10, 18, 0xffd8306a);
      draw.roundRect(x - 2, y - 2, w + 4, h + 4, 15, 0xffffbf2e);
      draw.roundRect(x, y, w, h, 13, 0xfffff6f8);

      // Diagonal pink-white ticket stripes clipped inside card body
      draw.pushClip(x, y, w, h);
      for (let d = -h; d < w + h; d += 22) {
        draw.smoothLine(x + d, y, x + d - h, y + h, 9, 0xffffe6ec);
      }

      // Pink-orange top header bar (#d8306a -> #ff7a3a) + dashed white tear-off line
      const hdrH = Math.round(40 * sc);
      draw.gradRectV(x, y, w, hdrH, 0xffd8306a, 0xffff7a3a, 6);
      draw.text('樂透彩券', x + 16, y + Math.round(9 * sc), Math.round(18 * sc), 0xffffffff, 1);
      draw.textRight('每月 15 日開獎', x + w - 16, y + Math.round(13 * sc), Math.round(12 * sc), argb(235, 255, 255, 255), 0);
      for (let dx = x + 6; dx < x + w - 8; dx += 14) {
        draw.rect(dx, y + hdrH - 2, 8, 2, 0xffffffff);
      }
      draw.popClip();

      // Middle body: circular character face on left + huge crimson 2-digit number with animated Panel#12.7 red brush stamp on right!
      const bodyCy = y + hdrH + Math.round((h - hdrH - 54 * sc) * 0.52);
      if (pl) {
        const ch = CHARACTERS[pl.character];
        draw.circlePortrait(pl.character, x + Math.round(w * 0.30), bodyCy, Math.round(31 * sc), rgb(ch?.color ?? 0xd8306a, 255), 0xffffffff);
      }
      const nCx = x + Math.round(w * (pl ? 0.68 : 0.5));
      const numPx = Math.round(38 * sc);
      const nTh = texts.get(two, numPx, 0, false)?.h ?? numPx;
      draw.textCenter(two, nCx, Math.round(bodyCy - nTh * 0.5) - 1, numPx, 0xffd8202a, 0, false);

      const stU = Math.max(0, Math.min(1, (el - 180) / 300));
      if (stU > 0) {
        const ringSc = (1.75 - 0.75 * (1 - Math.pow(1 - stU, 3))) * sc;
        const rw = Math.round(96 * ringSc);
        const rh = Math.round(78 * ringSc);
        bank.drawSpriteInBox('Panel', 12, 7, nCx - rw * 0.5, bodyCy - rh * 0.5, rw, rh, argb(Math.round(255 * Math.min(1, stU * 2)), 255, 255, 255), true, 'stretch');
      }

      // Footer text
      const footY = y + h - Math.round(48 * sc);
      const whoLine = pl ? `${T(game.name(pl.id))} ${T('買了')} ${two} ${T('號')}` : `${T('購得')} ${two} ${T('號彩券')}`;
      draw.textCenter(whoLine, x + w * 0.5, footY, Math.round(16 * sc), 0xff4a1020, 0, false);
      draw.textCenter(`${T('本期累積獎金')} ${money(game.lotteryPool)}`, x + w * 0.5, footY + Math.round(22 * sc), Math.round(12 * sc), 0xffa0405a, 0, false);
    },
  };
}

// ===========================================================================
// 12. P1: 大富豪決戰開局儀式 (`finale-start`, finale-start.ts)
// Shows the 4 finalists' chip breakdown cards, badges, auto-sold items & casino caps!
// ===========================================================================
export function createFinaleStartModal(
  game: Game,
  data: Record<string, unknown>,
  resolve: () => void,
): ModalView {
  const vals = (Array.isArray(data.valuations) ? data.valuations : []) as Valuation[];
  const chips = (Array.isArray(data.chips) ? data.chips : []) as FinalistChips[];
  const caps = (Array.isArray(data.caps) ? data.caps : []) as number[];
  const chipUnit = Math.max(1, Number(data.chip ?? 100));
  const human = game.players.find(p => p.human);
  const mine = vals.find(v => v.p === human?.id);
  const t0 = host.now();
  audio.sfx(Sfx.fireworks);
  bank.pic('maps/remake/finale-postcard.jpg', false);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    audio.ui('yes');
    resolve();
  };

  return {
    blocksBoard: true,
    opaqueFullScreen: true,
    update(_dt, nowMs) {
      if (!human || human.bankrupt || human.autopilot) {
        if (nowMs - t0 >= 3500) finish();
      }
      if (nowMs - t0 >= 380 && (input.confirm || input.cancel)) {
        finish();
        return;
      }
      if (input.hitTap(SCREEN_W * 0.5 - 110, SCREEN_H - 58, 220, 42)) {
        input.consumeTap();
        finish();
      }
    },
    render() {
      draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, 0xff1e1238, 0xff0c0618);
      bank.drawPicInBox('maps/remake/finale-postcard.jpg', 0, 0, SCREEN_W, SCREEN_H, 'cover', argb(95, 255, 232, 180));
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(150, 12, 8, 28));

      draw.msgBox(18, 20, SCREEN_W - 36, SCREEN_H - 36, {
        ribbon: '最終決戰 · 前往大富翁城',
        ribbonPx: 20,
        frameColor: 0xffffc832,
      });

      draw.textCenter(
        `只剩 ${vals.length} 人！整局表現折算籌碼進城，原有資產凍結保留至結局`,
        SCREEN_W * 0.5,
        52,
        12,
        0xfffff0b8,
        1,
      );

      // 4 Finalist Chip Breakdown Cards side-by-side
      const nCards = Math.max(1, Math.min(4, vals.length));
      const gap = 10;
      const totalW = SCREEN_W - 76;
      const cw = Math.floor((totalW - gap * (nCards - 1)) / nCards);
      const ch = 294;
      const cx0 = 38;
      const cy0 = 76;

      vals.slice(0, 4).forEach((v, idx) => {
        const pl = game.players[v.p];
        const c = chips.find(x => x.p === v.p);
        const isMe = v.p === human?.id;
        const x = cx0 + idx * (cw + gap);
        draw.roundRect(x, cy0, cw, ch, 14, isMe ? argb(230, 56, 36, 98) : argb(215, 20, 26, 62));
        draw.strokeRoundRect(x, cy0, cw, ch, 14, isMe ? 2.5 : 1.5, isMe ? 0xffffe664 : 0xff7aa0e8);

        if (pl) {
          draw.circlePortrait(pl.character, x + 32, cy0 + 30, 20, rgb(CHARACTERS[pl.character]?.color ?? 0xffe14a, 255), 0xffffffff);
        }
        draw.textFit(`${T(game.name(v.p))}${isMe ? ' (你)' : ''}`, x + 58, cy0 + 21, cw - 66, 15, isMe ? 0xfffff09a : 0xffffffff, 1, 'left');

        // Chip breakdown lines
        const lines = (c?.lines ?? []).filter(l => l.chips > 0).slice(0, 6);
        lines.forEach((ln, li) => {
          const ly = cy0 + 62 + li * 24;
          draw.textFit(T(ln.label), x + 12, ly, cw - 80, 12, 0xffd0e2ff, 0, 'left');
          draw.textRight(Math.trunc(ln.chips).toLocaleString('en-US'), x + cw - 12, ly, 12, 0xffffea9a, 0, false);
        });
        if (!lines.length) {
          draw.textCenter('（基礎籌碼）', x + cw * 0.5, cy0 + 110, 12, 0xffa0b4d8, 0);
        }

        // Badges row
        const badges = (c?.badges ?? []).slice(0, 2);
        badges.forEach((b, bi) => {
          const by = cy0 + 208 + bi * 22;
          draw.roundRect(x + 10, by, cw - 20, 19, 8, argb(190, 168, 92, 14));
          draw.textFit(`${T(b.label)} +${b.chips}`, x + 16, by + 3, cw - 32, 12, 0xfffff6d0, 0, 'center');
        });

        // Total Chips Footer
        draw.roundRect(x + 10, cy0 + ch - 42, cw - 20, 32, 10, argb(230, 255, 198, 48));
        draw.text('總籌碼', x + 18, cy0 + ch - 34, 12, 0xff5a2800, 0);
        draw.textRight(Math.trunc(c?.total ?? 0).toLocaleString('en-US'), x + cw - 18, cy0 + ch - 36, 15, 0xff4a1800, 0, false);
      });

      // Rules & auto-sold notice strip
      const lv1 = Math.trunc((caps[1] ?? 10000) / chipUnit).toLocaleString('en-US');
      const lv5 = Math.trunc((caps[5] ?? 80000) / chipUnit).toLocaleString('en-US');
      const soldTxt =
        mine && mine.sold.length > 0
          ? `禁用卡具已自動折算共得 ${mine.points} 點券 · `
          : '';
      draw.roundRect(38, 380, SCREEN_W - 76, 80, 12, argb(185, 14, 22, 54));
      draw.textWrap(
        `${soldTxt}10 塊用地蓋五種賭場，停在對手賭場賭一局（贏抽兩成水錢），籌碼歸零即出局！\n各級贏錢上限：Lv1 ${lv1} 籌碼 ～ Lv5 ${lv5} 籌碼（點券、可用卡片與道具保留）`,
        52,
        394,
        SCREEN_W - 104,
        12,
        0xffd8ecff,
        8,
        0,
        true,
        3,
      );

      draw.candyButton(SCREEN_W * 0.5 - 110, SCREEN_H - 58, 220, 42, '前往大富翁城', 'yes', { focused: true, px: 15 });
    },
  };
}
