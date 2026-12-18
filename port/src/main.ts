/**
 * RichMan 4 (大富翁4 高清重制版) — PlayStation Vita Native Entrypoint & Flow Controller.
 * Connects unmodified upstream TypeScript rules generators (Game & World) to the
 * 960x544 SceGxm / vita2d & desktop software rasterizer command buffer (__r4).
 */
import {
  argb,
  bank,
  brighten,
  BTN,
  draw,
  host,
  input,
  lang,
  rgb,
  SCREEN_H,
  SCREEN_W,
  sessionTimer,
  setActiveUiTheme,
  T,
  texts,
} from './bridge';
import { audio, GOD_SOUND, Sfx, Theme } from './audio';
import { kbRules } from '../../upstream/game/src/core/kabukicho';
import { jqRules } from '../../upstream/game/src/core/jiqing';
import { FINALE_CHIP } from '../../upstream/game/src/core/chips';
import { MAGIC_GROUPS } from '../../upstream/game/src/core/modules/places';
import { loadMapArt, mapNameOf, type VitaMapArt } from './maps';
import { BoardRenderer } from './board_renderer';
import { MapLoadingOverlay } from './loading_overlay';
import {
  createAmountModal,
  createBankModal,
  createBlackMarketModal,
  createChooseModal,
  createFacilityModal,
  createLedgerModal,
  createLotteryModal,
  createMonthReportModal,
  createNewsFateModal,
  createPickPlayerModal,
  createPlotKindModal,
  createShopModal,
  createSpecialRemakeModal,
  createStockModal,
  createTravelModal,
  createYesNoModal,
  drawPortrait,
  isCurrencyWen,
  money,
  setCurrencyWen,
  SlotMachineController,
  WheelController,
  type ModalView,
} from './modals';
import {
  AuctionRoomController,
  createBailModal,
  createDetailedResultsModal,
  createDividendsModal,
  createFinaleStartModal,
  createLotteryDrawModal,
  createLotteryTicketModal,
  createMagicHouseModal,
  createMagicResultModal,
  createMonthTaskDetailModal,
  createRemoteDiceModal,
  createRewardDrawModal,
  createStockPickModal,
  createTaskWonModal,
  createTravelOnwayModal,
  createTycoonEndingModal,
  createTycoonNoticeModal,
  createTycoonTitleModal,
  createUpgradedMiniGameModal,
} from './classic_screens';
import {
  createCasinoHallPickerModal,
  createCqMahjongModal,
  createKbShopModal,
  createMapIntroModal,
  createRemakeAskModal,
  createRemakeFxModal,
  resetBaccaratRoad,
  type CqMahjongAsk,
} from './remake_modals';
import {
  createAchievementUnlockModal,
  createCollectionModal,
  earnCollectionCards,
  ensureChallengeTracking,
  findCollectionTask,
  invalidateCollectionCache,
  VitaStarWatch,
  type EarnedCardInput,
} from './collection';
import { CQ_MAP, LEVEL_NAME as CQ_LEVEL_NAME } from '../../upstream/game/src/core/chongqing';
import { Realtime, RT, type RtEvent } from '../../upstream/game/src/core/realtime';
import {
  buildCardResultBox,
  createCardRevealModal,
  createEventResultModal,
  createIcbmFlightModal,
  createToolCinemaModal,
  warmCinemaShots,
  type ResultBoxData,
} from './cutscenes';
import {
  createControlsHelpModal,
  createOptionsModal,
  createPauseModal,
  createSaveLoadModal,
  getSpeedTickMs,
  prefs,
  readSaveSlot,
  recordLocalRank,
  TitleAndSetupFlow,
  writeAutoSave,
  writeSaveSlot,
} from './screens';

import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { day, daysInMonth, format, month, pack, serial, weekday, year } from '../../upstream/game/src/core/date';
import { onWeatherMode, overrideWeather, todayWeather, WEATHER_NAME, type WeatherKind } from '../../upstream/game/src/ui/weather';
import { Game, SPEED } from '../../upstream/game/src/core/game';
import { nodeById } from '../../upstream/game/src/core/board';
import { OBJECT_NAMES } from '../../upstream/game/src/core/modules/objects';
import type { Answer, Ask, GameEvent, PickSpot, Step, TurnAnswer } from '../../upstream/game/src/core/types';
import { autoAnswer, CITY_NAMES, LAND_INDEX, World } from '../../upstream/game/src/core/world';
import { cityView, seaView, type ShengshiRules } from '../../upstream/game/src/core/shengshi-voyage';
import { NANJING_MAP } from '../../upstream/game/src/core/shengshi-city';
import { SEA_MAP, type ShengshiSeaRules, type SsQuest } from '../../upstream/game/src/core/shengshi';
import { CHANGAN_MAP } from '../../upstream/game/src/core/changan';
import { QINGMING_MAP } from '../../upstream/game/src/core/qingming';
import { createSeaChartModal, createSeaInfoModal, getSeaPanelData } from './shengshi_ui';
import { CARD_LINES, EVENT_LINES, TOOL_LINES } from '../../upstream/game/src/ui/lines';
import { cardDef, cardName } from '../../upstream/game/src/core/modules/cards';
import { TOOLS } from '../../upstream/game/src/core/modules/tools';
import { cardFace, cardLineIndex, EVENT_EXPR, textExpr } from '../../upstream/game/src/ui/reactions';
import { StatusMemo, timedStatuses, type TimedStatus } from '../../upstream/game/src/ui/statuses';
import { installCinemaSteps } from '../../upstream/game/src/core/cinema-steps';
import type { EventResult } from '../../upstream/game/src/core/modules/events';
import * as Slot5 from '../../upstream/game/src/core/modules/slot5';
import type { SlotRun, SlotSpinShow } from '../../upstream/game/src/core/casino-rules';

const SIDE_X = 733;
const SIDE_W = SCREEN_W - SIDE_X; // 227
const SIDE_SCALE = SCREEN_H / 480; // 1.13333
const BAR_H = 46;
const PANEL_H = Math.round(280 * SIDE_SCALE); // 317
const COMPACT_PANEL_H = Math.round(80 * SIDE_SCALE); // 91 (exact upstream Panel#0.4 height!)
const CAL_Y = PANEL_H;
const CAL_H = SCREEN_H - CAL_Y; // 227

// Zero-ICU Gregorian Lunar 1/1 table (2024..2040) so Chinese New Year music works identically on PS Vita QuickJS-ng!
const LUNAR_NY: Record<number, readonly [number, number]> = {
  2024: [2, 10], 2025: [1, 29], 2026: [2, 17], 2027: [2, 6], 2028: [1, 26],
  2029: [2, 13], 2030: [2, 3], 2031: [1, 23], 2032: [2, 11], 2033: [1, 31],
  2034: [2, 19], 2035: [2, 8], 2036: [1, 28], 2037: [2, 15], 2038: [2, 4],
  2039: [1, 24], 2040: [2, 12],
};
function holidayThemeFor(d: number, mapId: number): number | null {
  if (mapId < 0 || mapId > 3) return null;
  const y = year(d), m = month(d), dd = day(d);
  if (m === 12 && dd === 25) return Theme.christmas;
  if (mapId <= 1) {
    const ny = LUNAR_NY[y];
    if (ny) {
      const diff = serial(d) - serial(pack(y, ny[0], ny[1]));
      if (diff >= 0 && diff < 3) return Theme.newYear;
    }
  }
  return null;
}

const TOOLBAR_ITEMS = [
  { key: 'help', label: '說明', turnOnly: false },
  { key: 'system', label: '系統', turnOnly: false },
  { key: 'autopilot', label: '托管', turnOnly: false },
  { key: 'load', label: '讀檔', turnOnly: false },
  { key: 'save', label: '存檔', turnOnly: true },
  { key: 'map', label: '地圖', turnOnly: false },
  { key: 'info', label: '查詢', turnOnly: false },
  { key: 'tool', label: '道具', turnOnly: true },
  { key: 'card', label: '卡片', turnOnly: true },
  { key: 'trade', label: '黑市', turnOnly: true },
  { key: 'stock', label: '股市', turnOnly: true },
] as const;

const PP_TABS = ['資金', '地產', '股票', '其他'] as const;
// Measured exact vertical midpoints of the 4 slanted jewel tab faces on Panel#0 (orig 200x280 space)
const PP_TAB_MID = [41, 110, 178, 243] as const;
const PP_TAB_INACTIVE_COL = [
  argb(232, 232, 255, 244), // 資金 (emerald green): soft crisp mint-white
  argb(232, 224, 238, 255), // 地產 (royal blue): soft crisp ice-white
  argb(232, 255, 234, 234), // 股票 (crimson red): soft crisp rose-white
  argb(225, 92, 52, 8),     // 其他 (golden yellow): rich warm dark-amber
] as const;
// Normalized [fy0, fy1] slices for the 3 left-side icon patches on Panel#0 (orig 280px height)
const PP_ICON_PATCH_V: readonly (readonly [number, number])[] = [
  [90 / 280, 136 / 280],
  [148 / 280, 194 / 280],
  [206 / 280, 252 / 280],
];
const PP_BANDS = [97, 155, 213] as const;
const PP_ROWS: readonly (readonly [string, string, string])[] = [
  ['現　金', '存　款', '總資產'],
  ['土　地', '連鎖店', '設　施'],
  ['總市值', '成　本', '經營權'],
  ['點　券', '貸　款', '保險期'],
];
const CAL_SEASON = [3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3] as const;
const CAL_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;
const NPC_NAMES = ['小偷', '強盜', '流氓', '間諜', '機器娃娃'] as const;

/** Safe fallback answer for ALL classic + custom remake Ask types when autopilot takes over. */
function safeAutoAnswer(step: Ask): Answer {
  const s = step as unknown as Record<string, unknown>;
  switch (String(s.t ?? '')) {
    case 'turn':
      return { action: 'autopilot' };
    case 'cq-mahjong':
      return [] as unknown as Answer;
    case 'casino': {
      const ph = String(s.phase ?? '');
      if (ph === 'choose') return undefined;
      if (ph === 'niuniu') return 1;
      if (ph === 'blackjack' || ph === 'bj-dealer') return 'stand' as unknown as Answer;
      if (ph === 'holdem' || ph === 'he-banker' || ph === 'zjh') return 'fold' as unknown as Answer;
      return undefined;
    }
    case 'casino-slot':
      return (s.phase === 'running' ? 'stop' : 'leave') as unknown as Answer;
    case 'casino-hilo':
      return (Number(s.step ?? 0) > 0 ? 'stop' : null) as unknown as Answer;
    case 'casino-roulette':
    case 'casino-sicbo':
    case 'cn-cock':
      return null as unknown as Answer;
    case 'cn-dice-bet':
      return 0;
    case 'kb-machine':
      return { buys: 0, left: Number(s.stored ?? 0), a: 0, b: 0, played: false } as unknown as Answer;
    case 'kb-exchange':
      return { tools: [], store: false } as unknown as Answer;
    case 'kb-dice-keep': {
      const keepN = Math.max(1, Number(s.keep ?? (Array.isArray(s.values) ? s.values.length - 1 : 1)));
      return Array.from({ length: keepN }, (_, i) => i) as unknown as Answer;
    }
    case 'cn-exam':
      return 0;
    case 'cn-post':
    case 'qm-dock':
    case 'ss-choice':
    case 'ss-course':
      return -1;
    case 'qm-tiger':
    case 'qm-boar':
    case 'qm-shell':
      return { points: 0 } as unknown as Answer;
    case 'qm-wrestle':
      return { won: false } as unknown as Answer;
    case 'ss-desk':
      return { act: 'leave' } as unknown as Answer;
    case 'ss-game':
      return { score: 0 } as unknown as Answer;
    default:
      return autoAnswer(step);
  }
}

const GOD_CLIP: Record<number, { res: number; text: string }> = {
  1: { res: 540, text: '呦喝！～發財發財！\n我雖然還小，沒什麼神力\n但是我可以讓你損失減半。' },
  2: { res: 541, text: '呵呵～恭喜發財。\n我保佑你財源滾滾\n誰也不能罰你的錢。' },
  3: { res: 542, text: 'Ｙｅａｈ!! 不要看我小喔\n我可以讓你投資事半功倍！' },
  4: { res: 543, text: '呵呵呵～天官賜福好運到\n我保佑你福星高照\n投資加倍順利、買地不用錢。' },
  5: { res: 544, text: '噎噎噎～賠錢！賠錢！' },
  6: { res: 545, text: '喔～錢掉了。' },
  7: { res: 546, text: '有我小小衰神，害你一事無成。' },
  8: { res: 547, text: '哈哈哈！真是好衰啊！' },
  9: { res: 548, text: '哈雷路亞～\n我將使您落腳的土地更加繁榮。' },
  10: { res: 549, text: '哈～哈～與我同生共死。\n我要沿路破壞你所經過的土地。' },
  12: { res: 550, text: '呵～呵，有土斯有財\n我就是土地公公。\n有我在，你想要多少土地就有多少。' },
  15: { res: 551, text: '嘿嘿嘿嘿…你慘了！\n被我盯上，你完蛋了。' },
};

const NEWS_CLIP: Record<number, [number, number]> = {
  4: [531, 24],
  5: [539, 32],
  15: [527, 5],
  20: [534, 8],
  21: [535, 8],
};
const NEWS_SOUND: Record<number, number> = {
  4: Sfx.alienAttack,
  5: Sfx.alienMonster,
  15: Sfx.gas,
  20: Sfx.typhoon,
  21: Sfx.tornado,
};
const PLACE_SOUND: Record<number, number> = {
  16: Sfx.roadblock,
  17: Sfx.mine,
  18: Sfx.dice,
};

const GO_SLOTS: Record<number, readonly [number, number][]> = {
  0: [[9, 26.4]],
  3: [[9, 26.4]],
  1: [
    [9, 18.4],
    [9, 34.4],
  ],
  2: [
    [9, 12.4],
    [9, 26.9],
    [9, 41.4],
  ],
};

interface TurnPromptState {
  ask: Extract<Ask, { t: 'turn' }>;
  diceCount: number;
  fullSpeed: boolean;
  /** -1 = Floating GO! button focused; 0..10 = Top Golden Toolbar icon focused */
  focusTb: number;
  resolve: (ans: TurnAnswer) => void;
}

interface SeaLogEntry {
  p: number;
  text: string;
  tone: '' | 'up' | 'down';
}

interface CasinoLogEntry {
  p: number;
  text: string;
  net: number;
  day: number;
}

type RectBox = { x: number; y: number; w: number; h: number };

const SEA_PLACE_NAME: Record<number, string> = {
  [-4]: '港口',
  [-5]: '關口',
  [-6]: '造船廠',
  [-7]: '行會',
  [-8]: '學院',
  [-9]: '海上',
};

const CASINO_GAME_WORD: Record<string, string> = {
  blackjack: '21點',
  holdem: '德州撲克',
  baccarat: '百家樂',
  zjh: '炸金花',
  niuniu: '牛牛',
  roulette: '輪盤',
  sicbo: '骰寶',
};

const TYCOON_CITY_COLORS: Record<number, number> = {
  100: 0xffe0303c,
  101: 0xfff08a1c,
  102: 0xff3a9be0,
  103: 0xff2ea84a,
  104: 0xff16b3c0,
  105: 0xffffc832,
};

function fmtComma(n: number): string {
  return Math.trunc(Math.abs(n)).toLocaleString('en-US');
}

function extractSeaLogLines(s: GameEvent, g: Game): SeaLogEntry[] {
  const isP = (p: unknown): p is number => typeof p === 'number' && p >= 0 && p < g.players.length;
  switch (s.t) {
    case 'say': {
      if (!isP(s.p) || !s.text) return [];
      const text = s.text.replace(/\s*\n+\s*/g, '，').replace(/[。！]$/, '');
      const tone: '' | 'up' | 'down' = /賺 |得到|升到/.test(text) ? 'up' : /虧 |損失|失去|炸壞|被搶|扣/.test(text) ? 'down' : '';
      return [{ p: s.p, text, tone }];
    }
    case 'pay': {
      if (!s.amount) return [];
      const out: SeaLogEntry[] = [];
      const said = (p: number, other: number) =>
        !g.players[p].human && ((other === -4 && /^[買賣]/.test(s.reason) && s.reason !== '賣補給') || other === -6);
      if (isP(s.from) && !said(s.from, s.to)) {
        out.push({
          p: s.from,
          text: `${s.reason}${isP(s.to) ? `（付給${g.name(s.to)}）` : ''} −${fmtComma(s.amount)}`,
          tone: 'down',
        });
      }
      if (isP(s.to) && !said(s.to, s.from)) {
        const src = isP(s.from)
          ? `（${g.name(s.from)}付的）`
          : SEA_PLACE_NAME[s.from] && !/^[買賣]/.test(s.reason)
            ? `（${SEA_PLACE_NAME[s.from]}）`
            : '';
        out.push({ p: s.to, text: `${s.reason}${src} +${fmtComma(s.amount)}`, tone: 'up' });
      }
      return out;
    }
    case 'points':
      return isP(s.p) && s.amount
        ? [{ p: s.p, text: `${s.amount > 0 ? '得到' : '失去'} ${Math.abs(s.amount)} 點券`, tone: s.amount > 0 ? 'up' : 'down' }]
        : [];
    case 'fx': {
      if (!isP(s.p)) return [];
      const d = (s.data ?? {}) as Record<string, unknown>;
      if (s.kind === 'fate' || s.kind === 'news') {
        const lines = String(d.text ?? '')
          .split('\n')
          .map(x => x.trim())
          .filter(Boolean);
        const head = String(d.head ?? '');
        if (!head && !lines.length) return [];
        const last = lines[lines.length - 1] ?? '';
        const tone: '' | 'up' | 'down' = d.tone === 'good' ? 'up' : d.tone === 'bad' ? 'down' : '';
        return [{ p: s.p, text: `${s.kind === 'news' ? '塘報' : '遭遇'}${head ? `「${head}」` : ''}${last ? `：${last}` : ''}`, tone }];
      }
      if (s.kind === 'ss-game-result') {
        const how = String(d.how ?? '');
        const who = g.name(s.p);
        const gains = Array.isArray(d.gains) ? (d.gains as string[]).join('、') : '';
        return how
          ? [{ p: s.p, text: `小遊戲：${how.startsWith(who) ? how.slice(who.length) : how}${gains ? `，得 ${gains}` : ''}`, tone: gains ? 'up' : '' }]
          : [];
      }
      return [];
    }
    default:
      return [];
  }
}

const _SAKAMOTO_T = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
const _MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function utcWeekday(y: number, m: number, d: number): number {
  const yy = m < 3 ? y - 1 : y;
  return (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + _SAKAMOTO_T[m - 1] + d) % 7;
}
function utcDaysInMonth(y: number, m: number): number {
  if (m === 2) return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28;
  return _MONTH_DAYS[m] ?? 30;
}

function shortMoney(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e8) return `${s}${(a / 1e8).toFixed(a >= 1e9 ? 1 : 2)}億`;
  if (a >= 1e4) return `${s}${(a / 1e4).toFixed(a >= 1e6 ? 0 : 1)}萬`;
  return `${s}${Math.round(a)}`;
}

const RT_COUNT_MAP: readonly (readonly [string, string, string])[] = [
  ['3', '2', '1'],
  ['3', '2', '1'],
  ['三', '二', '一'],
  ['參', '貳', '壹'],
  ['三', '二', '一'],
  ['III', 'II', 'I'],
  ['三', '二', '一'],
  ['3', '2', '1'],
  ['|||', '||', '|'],
  ['叁', '贰', '壹'],
  ['3', '2', '1'],
  ['3', '2', '1'],
];
const RT_COUNT_FALLBACK: readonly [string, string, string] = ['3', '2', '1'];

// Zero-alloc convex polygon clipper against [cx0..cx1] for SlotMini diagonal glint (avoids 2 GXM stencil passes!)
const _glintBufA = new Float32Array(16);
const _glintBufB = new Float32Array(16);
function drawClippedGlint(
  sx: number,
  gy: number,
  gh: number,
  cx0: number,
  cy0: number,
  cx1: number,
  cy1: number,
  col: number,
) {
  const slope = -24 / Math.max(1, gh);
  const tx0 = sx + slope * (cy0 - gy);
  const bx0 = sx + slope * (cy1 - gy);
  // 4-vertex Y-clipped parallelogram clockwise: TL -> TR -> BR -> BL
  _glintBufA[0] = tx0;      _glintBufA[1] = cy0;
  _glintBufA[2] = tx0 + 28; _glintBufA[3] = cy0;
  _glintBufA[4] = bx0 + 28; _glintBufA[5] = cy1;
  _glintBufA[6] = bx0;      _glintBufA[7] = cy1;
  let nIn = 4;

  // Clip against x >= cx0 (A -> B)
  let nOut = 0;
  for (let i = 0; i < nIn; i++) {
    const j = (i + 1) % nIn;
    const ax = _glintBufA[i * 2], ay = _glintBufA[i * 2 + 1];
    const bx = _glintBufA[j * 2], by = _glintBufA[j * 2 + 1];
    const aIn = ax >= cx0;
    const bIn = bx >= cx0;
    if (aIn) {
      _glintBufB[nOut * 2] = ax;
      _glintBufB[nOut * 2 + 1] = ay;
      nOut++;
      if (!bIn && bx !== ax) {
        const t = (cx0 - ax) / (bx - ax);
        _glintBufB[nOut * 2] = cx0;
        _glintBufB[nOut * 2 + 1] = ay + (by - ay) * t;
        nOut++;
      }
    } else if (bIn && bx !== ax) {
      const t = (cx0 - ax) / (bx - ax);
      _glintBufB[nOut * 2] = cx0;
      _glintBufB[nOut * 2 + 1] = ay + (by - ay) * t;
      nOut++;
    }
  }
  if (nOut < 3) return;

  // Clip against x <= cx1 (B -> A)
  nIn = nOut;
  nOut = 0;
  for (let i = 0; i < nIn; i++) {
    const j = (i + 1) % nIn;
    const ax = _glintBufB[i * 2], ay = _glintBufB[i * 2 + 1];
    const bx = _glintBufB[j * 2], by = _glintBufB[j * 2 + 1];
    const aIn = ax <= cx1;
    const bIn = bx <= cx1;
    if (aIn) {
      _glintBufA[nOut * 2] = ax;
      _glintBufA[nOut * 2 + 1] = ay;
      nOut++;
      if (!bIn && bx !== ax) {
        const t = (cx1 - ax) / (bx - ax);
        _glintBufA[nOut * 2] = cx1;
        _glintBufA[nOut * 2 + 1] = ay + (by - ay) * t;
        nOut++;
      }
    } else if (bIn && bx !== ax) {
      const t = (cx1 - ax) / (bx - ax);
      _glintBufA[nOut * 2] = cx1;
      _glintBufA[nOut * 2 + 1] = ay + (by - ay) * t;
      nOut++;
    }
  }
  if (nOut < 3) return;
  if (nOut === 3) {
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[2], _glintBufA[3], _glintBufA[4], _glintBufA[5], _glintBufA[4], _glintBufA[5], col);
  } else if (nOut === 4) {
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[2], _glintBufA[3], _glintBufA[4], _glintBufA[5], _glintBufA[6], _glintBufA[7], col);
  } else if (nOut === 5) {
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[2], _glintBufA[3], _glintBufA[4], _glintBufA[5], _glintBufA[6], _glintBufA[7], col);
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[6], _glintBufA[7], _glintBufA[8], _glintBufA[9], _glintBufA[8], _glintBufA[9], col);
  } else {
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[2], _glintBufA[3], _glintBufA[4], _glintBufA[5], _glintBufA[6], _glintBufA[7], col);
    draw.fillPoly4(_glintBufA[0], _glintBufA[1], _glintBufA[6], _glintBufA[7], _glintBufA[8], _glintBufA[9], _glintBufA[10], _glintBufA[11], col);
  }
}

interface LiveFeedEntry {
  who: number;
  text: string;
  title?: string;
  color: number;
  stripe: number;
  at: number;
  visY?: number;
  visVy?: number;
  visFade?: number;
  _whoName?: string;
  _bodyPart?: string;
  _br?: number;
  _bg?: number;
  _bb?: number;
  _langKey?: string;
  _omit?: number;
}

class Rich4VitaApp {
  screen: 'title' | 'game' = 'title';
  readonly prefs = prefs;
  readonly titleFlow: TitleAndSetupFlow;
  readonly board = new BoardRenderer();

  game: Game | null = null;
  world: World | null = null;
  art: VitaMapArt | null = null;
  private seaArtCache: VitaMapArt | null = null;
  private cityArtCache: VitaMapArt | null = null;

  modal: ModalView | null = null;
  pauseModal: ModalView | null = null;
  turnPrompt: TurnPromptState | null = null;
  private loadingOverlay: MapLoadingOverlay | null = null;
  private wasOpaqueOverlay = false;
  private boardRevealUntil = 0;
  private boardRevealDur = 180;
  /** Cancels/auto-answers the currently active interactive ask if autopilot is toggled ON mid-modal/pick. */
  private activeAskAbort: (() => void) | null = null;
  private readonly auctionRoom = new AuctionRoomController();
  private readonly wheelCtrl = new WheelController();
  private readonly slotCtrl = new SlotMachineController();
  toastText = '';
  toastUntil = 0;

  /** Per-player remembered PlayerPanel tab (0..3: 資金/地產/股票/其他). */
  private ppTabs: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  /** Calendar view mode: false = Day view, true = Month view. */
  private calMonthView = false;
  /** Upstream timed Status Strip (.ss, status-strip.ts) state & touch hit rects. */
  private statusMemo = new StatusMemo();
  private statusItems: TimedStatus[] = [];
  private statusDirty = true;
  private statusNextMs = 0;
  private statusIdx = 0;
  private statusRotMs = 0;
  private statusFolded = false;
  private statusOpen = false;
  private statusTogRect: { x: number; y: number; w: number; h: number } | null = null;
  private statusMainRect: { x: number; y: number; w: number; h: number } | null = null;

  /** Live Challenge Collection achievement watcher for current active game. */
  private starWatch: VitaStarWatch | null = null;
  /** Deferred Slot-0 auto-save timestamp (runs AFTER camera glide finishes so turn switches never stall!). */
  private pendingAutoSaveAt = 0;
  /** Robot doll's previous node id (for directional knock-away on doll-clear, upstream map-fx.ts:97). */
  private dollFrom = 0;
  /** Whether Angel Card raised any lot to level 5 (upstream map-fx.ts:108). */
  private angelTop = false;
  /** Active Realtime Mode (即時制) engine & HUD state. */
  private rt: Realtime | null = null;
  private rtMeSeat = 0;
  private rtClockMs = 0;
  private rtPaused = false;
  private rtAskingId = -1;
  private rtWalking = new Set<number>();
  private rtWalks = new Map<number, Promise<void>>();
  private rtAlerts: { text: string; tone: 'good' | 'bad' | 'info'; until: number }[] = [];
  private rtLog: (LiveFeedEntry & { title: string })[] = [];
  private rtWatched = new Set<number>();
  private rtWatchRects: { id: number; rect: RectBox }[] = [];
  private rtPauseRect: { x: number; y: number; w: number; h: number } | null = null;
  /** Realtime rt-rank live standings (collapsible top-right column + floating ±money pops) & rt-quick drawers. */
  private rtRankFolded = (() => {
    try { return localStorage.getItem('rich4.rt.rankFolded') === '1'; } catch { return false; }
  })();
  private rtRankTogRect: RectBox | null = null;
  private rtRankPrevCash = new Map<number, number>();
  private rtRankPops: { pid: number; delta: number; t0: number }[] = [];
  private rtQuickOpen: null | 'card' | 'tool' = null;
  private rtQuickCardTabRect: RectBox | null = null;
  private rtQuickToolTabRect: RectBox | null = null;
  private rtQuickItemRects: { kind: 'card' | 'tool'; value: number; rect: RectBox }[] = [];
  private rtQuickPick: { kind: 'card' | 'tool'; value: number; at: number } | null = null;
  /** Monthly Challenge Task Tracker pill hitbox. */
  private taskPillRect: RectBox | null = null;
  /** 112 盛世起航: City/Sea toggle pill + bottom-left foldable 行會任務 & 航海紀要 strips. */
  private voyageManualView: 'auto' | 'city' | 'sea' = 'auto';
  private voyPillRects: { sea: boolean; rect: RectBox }[] = [];
  private seaReader = 0;
  private seaLogItems: SeaLogEntry[] = [];
  private seaLogFolded = false;
  private seaLogOpen = false;
  private seaLogTogRect: RectBox | null = null;
  private seaLogMainRect: RectBox | null = null;
  private seaQuestFolded = false;
  private seaQuestOpen = false;
  private seaQuestTogRect: RectBox | null = null;
  private seaQuestMainRect: RectBox | null = null;
  /** 105 大富翁城: top-right foldable 牌局記錄 strip (below Status Strip). */
  private casinoLogItems: CasinoLogEntry[] = [];
  private casinoLogFolded = false;
  private casinoLogOpen = false;
  private casinoLogTogRect: RectBox | null = null;
  private casinoLogMainRect: RectBox | null = null;
  /** 大富豪模式 (Tycoon): top-center 5-City Switcher Strip for live peeking any city's board. */
  private tycoonPeekCity: number | null = null;
  private tycoonCityRects: { idx: number; rect: RectBox }[] = [];
  private tycoonReturnRect: RectBox | null = null;

  private sessionToken = 0;
  private sessionStartMs = 0;
  /** Unified borderless stepped-fade live broadcast log (Turn-Based / Tycoon / Voyage) + Card/Tool Loss Notice banner. */
  private turnLog: (LiveFeedEntry & { title: string })[] = [];
  private lossHands = new Map<number, { cards: Map<number, number>; tools: Map<number, number> }>();
  private lossCause = '';
  private lossBanner: { who: number; cause: string; cards: [number, number][]; tools: [number, number][]; until: number } | null = null;
  /** Android 1.4.2 SlotMini (casino-square.ts:478-544): background auto-slot over bottom-right calendar/minimap (non-blocking!). */
  private slotMiniRuns = new Map<
    number,
    {
      run: SlotRun;
      grid: number[][];
      queue: { grid: number[][]; win: number; flash: string }[];
      qIdx: number;
      qNextAt: number;
      batchSumText: string;
      batchFlashed: boolean;
      deleteAfterQueue: boolean;
      flash: string;
      flashUntil: number;
    }
  >();
  private slotMiniHidden = false;
  private slotMiniTogRect: RectBox | null = null;
  /** Android 1.4.2 Off-turn / AI Big Win Congrats overlay (slot-show.ts:78-94, non-blocking!). */
  private slotCongrats: {
    who: string;
    charId: number;
    tier: 'big' | 'mega' | 'super' | 'epic' | 'jackpot' | 'grand';
    amount: number;
    startMs: number;
    untilMs: number;
  } | null = null;
  private fps = 60;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private frameDtMs = 16.67;
  private lastJsMs = 0;
  private panelCacheWho = -1;
  private panelCacheTab = -1;
  private panelCacheAt = 0;
  private panelCacheVals: [string, string, string] = ['', '', ''];
  private weatherCacheDate = -1;
  private weatherCacheMap = -1;
  private weatherCacheSeed = -1;
  private weatherCacheVal: ReturnType<typeof todayWeather> | null = null;
  // Throttled Realtime auto-save & cached HUD metrics (zero per-frame allocs)
  private rtLastAutoSaveDay = -999;
  private rtLastAutoSaveMs = 0;
  private rtRankSortNextMs = 0;
  private rtCoopHum = 0;
  private rtCoopCpu = 0;
  private readonly rtWealthBuf = new Float64Array(16);
  private rtSwKey = -1;
  private rtSwStr = '';
  private rtSwW = 66;
  private rtCdRollQ = -2;
  private rtCdCardS = -2;
  private rtCdLangKey = '';
  private rtCdText = '';
  private rtCdW = 0;
  // Reusable zero-alloc scratch arrays for Realtime HUD hot paths
  private readonly rtOrderBuf: Player[] = [];
  private readonly rtOthersBuf: Player[] = [];
  private readonly rtVisibleLogBuf: LiveFeedEntry[] = [];
  private readonly rtFeedYBuf = new Float32Array(6);
  private readonly rtFeedABuf = new Uint8Array(6);
  private readonly rtFeedWhoWBuf = new Float32Array(6);
  private readonly rtRowYBuf = new Float32Array(8);
  private readonly rtHeldTxtBuf: string[] = [];
  private readonly rtCashValBuf: string[] = [];
  private readonly rtBankValBuf: string[] = [];
  private readonly rtCashWBuf = new Float32Array(8);
  private readonly rtBankWBuf = new Float32Array(8);
  private readonly rtBadgeXBuf = new Float32Array(8);
  private readonly rtBadgeWBuf = new Float32Array(8);
  private readonly rtBadgeYBuf = new Float32Array(8);

  constructor() {
    host.boot_progress?.(0.72, '正在烘焙界面皮肤...');
    draw.init();
    host.boot_progress?.(0.84, '正在载入图集与音效...');
    bank.init();
    audio.init();
    installCinemaSteps(warmCinemaShots);
    host.boot_progress?.(0.95, '正在进入主菜单...');
    onWeatherMode(() => {
      this.weatherCacheDate = -1;
    });
    this.titleFlow = new TitleAndSetupFlow((g, w) => this.startSession(g, w));
    this.titleFlow.enterTitle();
  }

  /** Debug / screenshot helper matching upstream WeatherFx.force(); pass undefined to resume real calendar weather. */
  forceWeather(kind?: WeatherKind | null, intensity = 0.85, wind = 0.55) {
    overrideWeather(kind === undefined ? undefined : kind === null ? null : { kind, intensity, wind });
    this.weatherCacheDate = -1;
    this.board.invalidateWeather(true);
  }

  showToast(msg: string, durMs = 2000) {
    this.toastText = msg;
    this.toastUntil = host.now() + durMs;
  }

  returnToTitle() {
    if (this.rt && this.game && !this.game.winner) {
      this.game.rtNow = this.rt.now;
      writeAutoSave(this.game, null);
    }
    setCurrencyWen(false);
    setActiveUiTheme('classic');
    this.sessionToken++;
    sessionTimer.clearAll();
    this.pendingAutoSaveAt = 0;
    this.rtLastAutoSaveDay = -999;
    this.rtLastAutoSaveMs = 0;
    this.rtRankSortNextMs = 0;
    this.rtSwKey = -1;
    this.rtCdRollQ = -2;
    this.rt = null;
    this.rtPaused = false;
    this.rtAskingId = -1;
    this.rtWalking.clear();
    this.rtWalks.clear();
    this.rtAlerts = [];
    this.rtLog = [];
    this.rtWatchRects = [];
    this.rtRankPrevCash.clear();
    this.rtRankPops = [];
    this.rtQuickOpen = null;
    this.slotMiniRuns.clear();
    this.slotMiniHidden = false;
    this.slotMiniTogRect = null;
    this.slotCongrats = null;
    this.rtQuickPick = null;
    this.turnLog = [];
    this.lossHands.clear();
    this.lossCause = '';
    this.lossBanner = null;
    this.sessionStartMs = host.now();
    this.voyageManualView = 'auto';
    this.voyPillRects = [];
    this.seaLogItems = [];
    this.seaLogOpen = false;
    this.seaQuestOpen = false;
    this.casinoLogItems = [];
    this.casinoLogOpen = false;
    this.tycoonPeekCity = null;
    this.tycoonCityRects = [];
    this.tycoonReturnRect = null;
    audio.setWeather(0, 0, false);
    this.board.finishAllWaits();
    this.board.releaseMapGrounds();
    this.wheelCtrl.forceClose();
    this.slotCtrl.forceClose();
    this.auctionRoom.forceClose(m => {
      this.modal = m;
    });
    this.modal = null;
    this.pauseModal = null;
    this.turnPrompt = null;
    this.loadingOverlay?.dispose();
    this.loadingOverlay = null;
    this.wasOpaqueOverlay = false;
    this.boardRevealUntil = 0;
    this.activeAskAbort = null;
    this.game = null;
    this.world = null;
    this.art = null;
    this.screen = 'title';
    bank.setArtOverrides(null);
    bank.trimNow(88 * 1024 * 1024, 20);
    this.titleFlow.enterTitle();
    host.gc_hint();
  }

  startSession(game: Game, world: World | null, fromLoad = false) {
    this.sessionToken++;
    sessionTimer.clearAll();
    const token = this.sessionToken;
    this.pendingAutoSaveAt = 0;
    this.rt = null;
    this.rtPaused = false;
    this.rtAskingId = -1;
    this.rtWalking.clear();
    this.rtWalks.clear();
    this.rtAlerts = [];
    this.rtLog = [];
    this.rtWatchRects = [];
    this.rtRankPrevCash.clear();
    this.rtRankPops = [];
    this.rtQuickOpen = null;
    this.slotMiniRuns.clear();
    this.slotMiniHidden = false;
    this.slotMiniTogRect = null;
    this.slotCongrats = null;
    this.rtQuickPick = null;
    this.turnLog = [];
    this.lossHands.clear();
    this.lossCause = '';
    this.lossBanner = null;
    this.sessionStartMs = host.now();
    resetBaccaratRoad();
    this.board.finishAllWaits();
    this.board.releaseMapGrounds();
    this.wheelCtrl.forceClose();
    this.slotCtrl.forceClose();
    this.auctionRoom.forceClose(m => {
      this.modal = m;
    });
    this.modal = null;
    this.pauseModal = null;
    this.turnPrompt = null;
    this.loadingOverlay?.dispose();
    this.loadingOverlay = null;
    this.wasOpaqueOverlay = false;
    this.boardRevealUntil = 0;
    this.activeAskAbort = null;
    this.statusMemo = new StatusMemo();
    this.statusItems = [];
    this.statusDirty = true;
    this.statusNextMs = 0;
    this.statusIdx = 0;
    this.statusOpen = false;
    this.voyageManualView = 'auto';
    this.voyPillRects = [];
    this.seaReader = Math.max(0, game.players.findIndex(p => p.human));
    this.seaLogItems = [];
    this.seaLogFolded = false;
    this.seaLogOpen = false;
    this.seaQuestFolded = false;
    this.seaQuestOpen = false;
    this.casinoLogItems = [];
    this.casinoLogFolded = false;
    this.casinoLogOpen = false;
    this.tycoonPeekCity = null;
    this.tycoonCityRects = [];
    this.tycoonReturnRect = null;

    this.game = game;
    this.world = world;
    this.screen = 'game';
    this.applyPrefs();

    // Attach quiet Challenge achievement tracking to every game (and every Tycoon city) so human unlocks flow into 圖鑑!
    if (world) {
      for (const c of world.cities) ensureChallengeTracking(c);
    } else {
      ensureChallengeTracking(game);
    }
    this.starWatch = game.challengeTracker ? new VitaStarWatch(game) : null;

    this.bindBoardForGame(game);
    audio.setMapBgm(game.settings.mapId, prefs.jqMusic === 0, prefs.jqQuality === 1);
    audio.playBgm(false);
    audio.checkHoliday(holidayThemeFor(game.date, game.settings.mapId));

    // Authentic Android 1.4.2 Map Loading Transition Screen (ui/loading.ts + board-preload.ts):
    // Preloads panels, dice, active characters, ALL map ground tiles & initial parachute clips on Core 1/2
    // before fading out smoothly (280ms) onto a 100% ready, hitch-free board!
    const mapTitle = world ? '大富豪模式' : mapNameOf(game.settings.mapId);
    const subParts: string[] = [];
    if (world) subParts.push(CITY_NAMES[game.settings.mapId] ?? mapNameOf(game.settings.mapId));
    if (game.settings.realtime) subParts.push('即時制');
    else if (game.coop) subParts.push('協同作戰');
    else if (game.settings.monthTasks) subParts.push('挑戰模式');
    if (fromLoad) subParts.push('讀取進度');
    const sub = subParts.join(' · ');

    const isRealtime = !world && !!game.settings.realtime;
    const unplaced = !fromLoad && !isRealtime ? game.players.filter(p => !p.placed && !p.bankrupt) : [];
    const firstLander = unplaced[0];
    const airdropClips = firstLander ? [559 + firstLander.character] : [];
    // Background-queue subsequent players' parachutes so they decode silently while P0 lands!
    for (let i = 1; i < unplaced.length; i++) {
      bank.queueBgSprite('Data', 559 + unplaced[i].character);
    }
    const manifest = this.board.getPreloadManifest(airdropClips);

    if (isRealtime) {
      this.rt = new Realtime(game, { length: game.settings.realtime!.length ?? 0 });
      this.rtMeSeat = Math.max(0, game.players.findIndex(p => p.human));
      this.rtClockMs = this.rt.now;
      this.rtPaused = false;
      this.rtAskingId = -1;
      this.rtAlerts = [];
      this.rtLog = [];
      this.rtLastAutoSaveDay = game.daysElapsed;
      this.rtLastAutoSaveMs = host.now();
      this.rtRankSortNextMs = 0;
      this.rtSwKey = -1;
      this.rtCdRollQ = -2;
      this.rtWatched = new Set(game.players.filter(p => p.id !== this.rtMeSeat).map(p => p.id));
      bank.pic('maps/remake/rt/clock-face.png', false, true);
      bank.pic('maps/remake/rt/clock-hand.png', false, true);
      const myCh = game.players[this.rtMeSeat]?.character ?? 0;
      bank.pic(`maps/remake/rt/wait-${myCh}-a.png`, false, true);
      bank.pic(`maps/remake/rt/wait-${myCh}-b.png`, false, true);
      this.board.canPan = true;
      this.board.syncActors();
      this.board.followActor(this.rtMeSeat, true);
    }

    const startAfterLoad = () => {
      if (token !== this.sessionToken || !this.game) return;
      this.board.resetFrameClock(4);
      if (isRealtime) {
        this.pushRtLog('即時制開始：大家同時走，不用排隊！', '系統', this.rtMeSeat);
        this.showToast('即時制（測試版）：大家同時走，不用排隊！', 2400);
        return;
      }
      const gen = world ? world.run() : game.run();
      const isFresh = !fromLoad && !world && game.daysElapsed === 0;
      if (isFresh) {
        const intro = createMapIntroModal(game.settings.mapId, () => {
          if (token !== this.sessionToken) return;
          this.modal = null;
          this.board.resetFrameClock(4);
          audio.playFanfare(game.settings.mapId, prefs.jqMusic === 0, prefs.jqQuality === 1);
          void this.driveGenerator(gen, token);
        }, game);
        if (intro) {
          this.modal = intro;
          return;
        }
      }
      void this.driveGenerator(gen, token);
    };

    this.loadingOverlay = new MapLoadingOverlay(mapTitle, sub, manifest, startAfterLoad, 460);
  }

  private pushRtAlert(text: string, tone: 'good' | 'bad' | 'info' = 'info', durMs = 3200) {
    if (!text) return;
    const clean = text.replace(/\s*\n+\s*/g, ' · ').trim();
    if (!clean) return;
    this.rtAlerts.push({ text: clean, tone, until: host.now() + durMs });
    if (this.rtAlerts.length > 3) this.rtAlerts.shift();
  }

  /** Pushes one line into Android 1.4.2's online-game-style Realtime Message Box (ui/rt-msgs.ts). */
  private pushRtLog(text: string, title = '', who = -1) {
    const g = this.game;
    const clean = text.replace(/\s*\n+\s*/g, '　').trim();
    if (!clean || !g) return;
    const prev = this.rtLog[this.rtLog.length - 1];
    if (prev && prev.who === who && prev.title === title && prev.text === clean) return;
    const pl = who >= 0 ? g.players[who] : undefined;
    const stripe = pl ? rgb(CHARACTERS[pl.character]?.color ?? 0x4888d8, 255) : 0xffffd85a;
    let color = 0xffffffff;
    if (/命[運运]/.test(title)) color = 0xffff8ad8;
    else if (/新[聞闻]/.test(title)) color = 0xff62d8ff;
    else if (/卡片/.test(title)) color = 0xffffab4a;
    else if (/道具/.test(title)) color = 0xff7dff7a;
    else if (/[點点]券/.test(title)) color = 0xffffe14a;
    else if (/附身|作祟|神/.test(clean)) color = 0xffe3c6ff;
    else if (/付|[罚罰]|失去|扣|[缴繳]|[损損]失|破[产產]/.test(clean)) color = 0xffffb4aa;
    else if (/得到|[获獲]得|收到|[赚賺]/.test(clean)) color = 0xffb9ffb0;
    this.rtLog.push({ text: clean, title, who, color, stripe, at: this.rtClockMs });
    if (this.rtLog.length > 60) this.rtLog.shift();
  }

  private stopRtWalk(id: number) {
    if (!this.rtWalking.has(id)) return;
    this.rtWalking.delete(id);
    const p = this.rtWalks.get(id);
    if (p) {
      void p.then(() => {
        if (!this.rtWalking.has(id)) {
          this.board.stopActor(id);
          if (id === this.rtMeSeat) this.board.stepsLeft = null;
        }
      });
    }
  }

  private handleRealtimeEvent(e: RtEvent, token: number) {
    const g = this.game;
    if (!g || !this.rt || token !== this.sessionToken) return;
    const s = e.step;
    if ('ask' in s) return;
    const me = this.rtMeSeat;
    const mine = e.lane === me;
    const RT_VIEW_DELAY = 140;

    if (s.t === 'step') {
      const pl = g.players[s.p];
      const tr = pl ? pl.traffic & 3 : 0;
      this.rtWalking.add(s.p);
      if (mine) {
        this.board.stepsLeft = s.left;
        const water = !!this.art?.sea || (nodeById(g.board, s.to)?.noDrop ?? false);
        audio.sfx(water ? Sfx.boat : tr === 3 ? Sfx.demolishCar : tr === 2 ? Sfx.car : tr === 1 ? Sfx.scooter : Sfx.walk);
        if (!pl?.sleepwalk) this.board.followActor(me, false);
      }
      const walkP = this.board.walkTimed(s.p, s.to, s.dir, e.ms ?? 230, e.at + RT_VIEW_DELAY, this.rtClockMs);
      this.rtWalks.set(s.p, walkP);
      if (s.left <= 0) {
        this.stopRtWalk(s.p);
      }
      return;
    }
    if (s.t === 'actor-step') {
      if (s.actor === g.dollId) this.dollFrom = s.from;
      this.rtWalking.add(s.actor);
      const walkP = this.board.walkTimed(s.actor, s.to, s.dir, e.ms ?? 230, e.at + RT_VIEW_DELAY, this.rtClockMs);
      this.rtWalks.set(s.actor, walkP);
      return;
    }
    if (e.lane >= 0 && e.lane < g.players.length) {
      this.stopRtWalk(e.lane);
    }

    switch (s.t) {
      case 'airdrop':
      case 'teleport':
        this.rtWalking.delete(s.p);
        this.rtWalks.delete(s.p);
        this.board.placeActor(s.p, s.node);
        if (s.p === me) this.board.followActor(me, false);
        this.board.syncActors();
        return;
      case 'dice':
        if (mine) void this.board.playDice(s.p, s.values, true);
        return;
      case 'buy':
      case 'build':
        if (mine) audio.sfx(s.t === 'buy' ? Sfx.buyLand : Sfx.build);
        this.board.syncActors();
        return;
      case 'pay': {
        if (s.amount <= 0) return;
        const fromP = s.from >= 0 ? g.players[s.from] : undefined;
        const toP = s.to >= 0 ? g.players[s.to] : undefined;
        if (fromP?.node) {
          const n = nodeById(g.board, fromP.node);
          if (n) this.board.addPopup(n.x, n.y, `-${money(s.amount)}`, 0xffff6868);
        }
        if (toP?.node) {
          const n = nodeById(g.board, toP.node);
          if (n) this.board.addPopup(n.x, n.y - 18, `+${money(s.amount)}`, 0xffffdf64);
        }
        if (s.from === me && !s.quiet) audio.sfx(Sfx.rent);
        if (s.to === me && s.from >= 0 && s.from !== me) {
          this.pushRtAlert(`收到 ${g.name(s.from)} 的${s.reason} ${money(s.amount)}`, 'good');
        }
        if (s.from >= 0) {
          this.pushRtLog(`${s.reason || '支付'} ${money(s.amount)}`, '', s.from);
        }
        return;
      }
      case 'points': {
        if (!s.amount) return;
        const sign = s.amount > 0 ? '+' : '-';
        this.pushRtLog(`${sign}${Math.abs(s.amount)} 點券`, '點券', s.p);
        if (s.p === me) {
          audio.sfx(s.amount > 0 ? Sfx.couponFlip : Sfx.points);
          this.pushRtAlert(`${sign}${Math.abs(s.amount)} 點券（共 ${g.players[me]?.points ?? 0}）`, s.amount > 0 ? 'good' : 'bad');
        }
        return;
      }
      case 'say':
        if (s.text) {
          const whoId = s.p !== undefined ? s.p : e.lane;
          this.pushRtLog(s.text, '', whoId);
          if (s.p === me || (s.p === undefined && e.lane === me)) {
            const good = /保佑|得到|獲得|免付|恭喜/.test(s.text);
            const bad = /作祟|罰|住院|坐牢|監獄|停止|失去|不足|請付/.test(s.text);
            this.pushRtAlert(s.text, good ? 'good' : bad ? 'bad' : 'info');
          }
        }
        return;
      case 'bankrupt':
        audio.sfx(Sfx.bankrupt);
        this.board.syncActors();
        this.pushRtLog(`${g.name(s.p)} 宣告破產！`, '系統', s.p);
        this.pushRtAlert(`${g.name(s.p)} 宣告破產！`, 'bad', 3800);
        return;
      case 'day': {
        if (s.newMonth) {
          audio.sfx(Sfx.monthly);
          audio.playBgm(true);
        }
        audio.checkHoliday(holidayThemeFor(g.date, g.settings.mapId));
        g.rtNow = this.rt.now;
        const saveNow = host.now();
        if (
          s.newMonth ||
          (g.daysElapsed - this.rtLastAutoSaveDay >= 7 && saveNow - this.rtLastAutoSaveMs >= 30000)
        ) {
          this.rtLastAutoSaveDay = g.daysElapsed;
          this.rtLastAutoSaveMs = saveNow;
          writeAutoSave(g, null);
        }
        this.statusDirty = true;
        return;
      }
      case 'fx': {
        const d = (s.data ?? {}) as Record<string, unknown>;
        if (s.kind === 'missile-lock' && s.target === me) {
          const what = Number(d.tool) === 13 ? '核子飛彈' : '飛彈';
          audio.sfx(Sfx.bombTick);
          this.pushRtAlert(`${s.p !== undefined ? g.name(s.p) : ''} 向你發射${what}！3 秒後命中！`, 'bad', 3200);
          return;
        }
        if (s.kind === 'rt-shield' && s.p === me) {
          this.pushRtAlert('保護中：下次擲骰前免疫卡片、魔法與飛彈', 'good', 3400);
          return;
        }
        if (s.kind === 'rt-timeout' && s.p === me) {
          const w = String(d.what ?? '');
          this.pushRtAlert(w === 'indoors' ? '室內超時，自動離開' : w === 'decide' ? '決定超時，自動略過' : '超時未移動，自動擲骰', 'info', 2400);
          return;
        }
        if (s.kind === 'rt-wait') {
          if (s.p === me && d.text) this.pushRtAlert(String(d.text), 'info', 1800);
          return;
        }
        if (
          s.kind === 'stock-trade' ||
          s.kind === 'stock-order' ||
          s.kind === 'stock-subscribe' ||
          s.kind === 'stock-confiscated' ||
          s.kind === 'position-open' ||
          s.kind === 'position-close' ||
          s.kind === 'position-liquidated' ||
          s.kind === 'stocks-updated' ||
          s.kind === 'construction-end' ||
          s.kind === 'get-off' ||
          s.kind === 'lab-order' ||
          s.kind === 'npc-released' ||
          s.kind === 'npc-return'
        ) {
          const msg = this.formatMicroFxNotice(g, s.kind, s.p, d);
          if (msg && (s.p === me || s.kind === 'position-liquidated' || s.kind === 'stock-confiscated')) {
            this.pushRtAlert(msg.text, msg.tone, 2600);
            if (msg.sfx) audio.sfx(msg.sfx);
          }
          this.board.syncActors();
          this.statusDirty = true;
          return;
        }
        if ((s.kind === 'card-received' || s.kind === 'tool-received' || s.kind === 'gift') && s.p === me) {
          const nm = d.card ? cardName(Number(d.card)) : TOOLS[Number(d.tool ?? 1) - 1]?.name ?? '道具';
          audio.sfx(d.card ? Sfx.cardFlip : Sfx.gift);
          this.pushRtAlert(`得到 ${nm}`, 'good');
          return;
        }
        if (s.kind === 'god-attach' && s.p === me) {
          const gt = Number(d.type ?? 0);
          if (GOD_SOUND[gt]) audio.sfx(GOD_SOUND[gt]);
          this.pushRtAlert(`${OBJECT_NAMES[gt - 1] ?? '神明'}附身！`, gt >= 5 && gt <= 10 && gt !== 9 ? 'bad' : 'good');
        }
        if (s.kind === 'missile' || s.kind === 'nuke' || s.kind === 'mine' || s.kind === 'bomb-explode') {
          const isNuke = s.kind === 'nuke';
          const res = isNuke ? 530 : s.kind === 'missile' ? 528 : 525;
          const n = s.node ? nodeById(g.board, s.node) : undefined;
          const spot = typeof d.x === 'number' && typeof d.y === 'number' ? { x: d.x, y: d.y } : n ? { x: n.x, y: n.y } : null;
          if (spot) {
            if (isNuke) this.board.triggerWhiteFlash(900);
            void this.board.playClipFx(res, spot.x, spot.y, {
              sound: isNuke ? Sfx.nuke : s.kind === 'missile' ? Sfx.missile : Sfx.smallBlast,
              shakeAmp: isNuke ? 8 : 4,
              blocking: false,
            });
          }
        }
        if (s.kind === 'robot-doll' && s.node) this.board.placeActor(g.dollId, s.node);
        if (s.kind === 'robot-doll-end') this.board.hideActor(g.dollId);
        if ((s.kind === 'leave-hospital' || s.kind === 'leave-prison' || s.kind === 'reappear' || s.kind === 'leave-hotel') && s.p === me) {
          this.board.showActor(me);
          this.board.followActor(me, false);
        }
        this.board.syncActors();
        this.statusDirty = true;
        return;
      }
      case 'gameover': {
        this.rt = null;
        this.rtAskingId = -1;
        this.turnPrompt = null;
        recordLocalRank(g, s.winner, host.now() - this.sessionStartMs);
        this.modal = createDetailedResultsModal(g, s.winner, mapNameOf(g.settings.mapId), () => {
          this.modal = null;
          this.returnToTitle();
        });
        return;
      }
      default:
        return;
    }
  }

  private tickRealtime(dtMs: number, nowMs: number) {
    const rt = this.rt;
    const g = this.game;
    if (!rt || !g) return;
    if (this.pauseModal || this.rtPaused) return;
    const token = this.sessionToken;

    this.rtClockMs += Math.min(dtMs, 50);
    const events = rt.advance(this.rtClockMs);
    for (const e of events) {
      this.handleRealtimeEvent(e, token);
      if (!this.rt || token !== this.sessionToken) return;
    }

    // Keep right panel focused on human player in Realtime mode
    if (this.rtMeSeat >= 0 && this.rtMeSeat < g.players.length) {
      g.current = this.rtMeSeat;
    }

    // Close timed-out human question if Realtime auto-answered it (RT.move / RT.indoors)
    const asks = rt.asks();
    if (this.rtAskingId >= 0 && !asks.some(a => a.id === this.rtAskingId)) {
      this.rtAskingId = -1;
      this.turnPrompt = null;
      this.modal = null;
      if (this.board.picking) this.board.picking.resolve(-1);
    }

    // Dispatch pending asks: AI/other-lane asks auto-answer immediately; human asks open Vita UI
    for (const q of asks) {
      if (q.q.p !== this.rtMeSeat || q.lane !== q.q.p) {
        rt.answer(q.id, autoAnswer(q.q));
        continue;
      }
      if (q.q.t === 'slot-machine' || q.q.t === 'wheel') {
        rt.answer(q.id, 0);
        continue;
      }
      if (this.rtAskingId >= 0) continue;
      this.rtAskingId = q.id;
      const askId = q.id;
      void this.handleAsk(q.q, token).then(
        ans => {
          if (token === this.sessionToken && this.rt && this.rtAskingId === askId) {
            this.rtAskingId = -1;
            this.rt.answer(askId, ans);
          }
        },
        () => {
          if (token === this.sessionToken && this.rt && this.rtAskingId === askId) {
            this.rtAskingId = -1;
            this.rt.answer(askId, autoAnswer(q.q));
          }
        },
      );
    }

    // Prune expired alert banners in-place (zero allocations)
    if (this.rtAlerts.length > 0) {
      let w = 0;
      for (let i = 0; i < this.rtAlerts.length; i++) {
        const a = this.rtAlerts[i];
        if (nowMs < a.until) {
          if (w !== i) this.rtAlerts[w] = a;
          w++;
        }
      }
      if (w !== this.rtAlerts.length) this.rtAlerts.length = w;
    }
  }

  private applyPrefs() {
    this.board.tickMs = getSpeedTickMs();
    this.board.showMinimap = prefs.layout === 1;
    this.board.weatherEnabled = prefs.weather !== 2;
    this.board.weatherAudioEnabled = prefs.weather === 0;
    this.board.mapAnimEnabled = prefs.mapAnim === 0;
    this.board.walkersEnabled = prefs.mapAnim === 0 && prefs.walkers === 0;
    this.board.jqLoudspeakerEnabled = prefs.jqLoudspeaker === 0;
    this.board.applyGroundStyle(prefs.groundStyle);
    this.weatherCacheDate = -1;
    this.board.invalidateWeather(true);
    if (prefs.weather !== 0) audio.setWeather(0, 0, false);
    this.board.cameraMinimal = prefs.camera === 1;
    const cities = this.world ? this.world.cities : this.game ? [this.game] : [];
    for (const c of cities) {
      c.animation = prefs.minigame === 0;
    }
  }

  private seaRulesOf(g: Game): ShengshiSeaRules | null {
    const r = g.rules as unknown as (ShengshiRules & Partial<ShengshiSeaRules>) | undefined;
    if (!r) return null;
    if (r.sea && typeof r.sea.ship === 'function') return r.sea;
    if (typeof r.ship === 'function' && typeof r.chartMarks === 'function') return r as unknown as ShengshiSeaRules;
    return null;
  }

  private bindBoardForGame(g: Game) {
    setCurrencyWen(g.settings.mapId === CHANGAN_MAP || g.settings.mapId === QINGMING_MAP);
    setActiveUiTheme(
      g.settings.mapId === 107
        ? 'jq'
        : g.settings.mapId === CHANGAN_MAP
          ? 'cn'
          : g.settings.mapId === QINGMING_MAP
            ? 'qm'
            : g.settings.mapId === NANJING_MAP || g.settings.mapId === SEA_MAP
              ? 'ms'
              : 'classic',
    );
    let art: VitaMapArt;
    let effectiveBgmMapId = g.settings.mapId;
    if (g.settings.mapId === NANJING_MAP && g.board.voyage) {
      this.cityArtCache = loadMapArt(NANJING_MAP);
      this.seaArtCache = loadMapArt(SEA_MAP);
      const curP = g.players[g.current] ?? g.players[0];
      const rules = g.rules as unknown as ShengshiRules | undefined;
      const autoSea = rules?.atSea ? rules.atSea(curP) : !!(curP && curP.node > (g.board.voyage.base ?? 0));
      const onSea = this.voyageManualView === 'sea' ? true : this.voyageManualView === 'city' ? false : autoSea;
      if (onSea) {
        effectiveBgmMapId = SEA_MAP;
        const seaRules = rules?.sea as unknown as { villageState?: (id: number) => Record<string, unknown> } | undefined;
        const svBoard = seaView(
          g.board,
          this.seaArtCache.board,
          seaRules?.villageState ? id => seaRules.villageState!(id) : undefined,
        );
        art = { ...this.seaArtCache, board: svBoard };
      } else {
        art = { ...this.cityArtCache, board: cityView(g.board) };
      }
    } else {
      art = loadMapArt(g.settings.mapId);
      // Keep the live game's board instance!
      art = { ...art, board: g.board };
    }
    this.art = art;
    // Mount period-authentic Place Screen overrides (upstream prepareJiqingPlaces / places.json) for 107/110/111/112/113!
    const overrideFolder =
      !this.world && g.settings.mapId === 107
        ? 'jiqing'
        : !this.world && g.settings.mapId === 110
          ? 'changan'
          : !this.world && g.settings.mapId === 111
            ? 'qingming'
            : !this.world && (g.settings.mapId === 112 || g.settings.mapId === 113)
              ? 'nanjing'
              : null;
    bank.setArtOverrides(overrideFolder);
    if (!this.world && (g.settings.mapId === NANJING_MAP || g.settings.mapId === SEA_MAP)) {
      audio.swapMapBgm(effectiveBgmMapId, prefs.jqMusic === 0, prefs.jqQuality === 1);
    }
    bank.trimNow(80 * 1024 * 1024, 30);
    this.board.bindGame(g, art);
    // Hydrate SlotMini for saved 大富翁城 games with active auto-slots (upstream casino-square.ts:496-498)
    this.slotMiniRuns.clear();
    this.slotMiniHidden = false;
    const activeSlots = (g.rules as unknown as { slots?: Record<number, SlotRun> } | undefined)?.slots;
    if (activeSlots) {
      for (const [idStr, run] of Object.entries(activeSlots)) {
        const pid = Number(idStr);
        if (run && g.players[pid]?.human) {
          this.slotMiniRuns.set(pid, {
            run: { ...run },
            grid: [[3, 4, 5], [6, 7, 8], [2, 3, 4], [5, 6, 7], [8, 3, 4]],
            queue: [],
            qIdx: 0,
            qNextAt: 0,
            batchSumText: '',
            batchFlashed: false,
            deleteAfterQueue: false,
            flash: '',
            flashUntil: 0,
          });
        }
      }
      if (this.slotMiniRuns.size > 0) this.warmSlotMiniArt();
    }
    // Pre-intern all active player names & status strings so switching HUD turns never triggers text atlas uploads mid-glide!
    for (const p of g.players) {
      if (!p.placed && g.world) continue;
      const nm = g.name(p.id);
      texts.get(nm, 20, 0);
      texts.get(nm, 15, 0);
      texts.get(`${nm} 行動中…`, 12, 1);
    }
  }

  private peekTycoonCity(cityIdx: number) {
    if (!this.world || !this.game) return;
    const activeIdx = this.world.view();
    if (cityIdx === activeIdx || cityIdx < 0 || cityIdx >= this.world.cities.length) {
      this.restoreTycoonActiveCity();
      return;
    }
    const target = this.world.cities[cityIdx];
    if (!target) return;
    this.tycoonPeekCity = cityIdx;
    this.bindBoardForGame(target);
    this.board.canPan = true;
    this.board.syncActors();
    const someone = target.players.find(p => !p.bankrupt && p.placed && p.map === cityIdx);
    if (someone) this.board.followActor(someone.id, true);
  }

  private restoreTycoonActiveCity() {
    if (this.tycoonPeekCity === null || !this.game) return;
    this.tycoonPeekCity = null;
    this.bindBoardForGame(this.game);
    this.board.syncActors();
    const cur = this.game.players[this.game.current];
    if (cur && cur.placed) this.board.followActor(cur.id, true);
  }

  private switchVoyageView(showSea: boolean) {
    const g = this.game;
    if (!g || g.settings.mapId !== NANJING_MAP || !g.board.voyage) return;
    this.voyageManualView = showSea ? 'sea' : 'city';
    this.bindBoardForGame(g);
    this.board.canPan = true;
    this.board.syncActors();
    const rules = g.rules as unknown as ShengshiRules | undefined;
    const match = g.players.find(p => !p.bankrupt && p.placed && (rules?.atSea ? rules.atSea(p) === showSea : (p.node > g.board.voyage!.base) === showSea));
    if (match) this.board.followActor(match.id, true);
  }

  private streetRefs(g: Game, ref: number): number[] {
    const b = g.board;
    if (ref > 2000 && ref < 4000) {
      const l = b.lands[ref - 2001];
      if (l) return b.lands.filter(x => x.name === l.name).map(x => x.id + 2000);
    }
    return ref > 0 ? [ref] : [];
  }

  private refreshVoyageHalfIfNeeded() {
    const g = this.game;
    if (!g || g.settings.mapId !== NANJING_MAP || !g.board.voyage || !this.art) return;
    if (this.voyageManualView !== 'auto') return;
    const curP = g.players[g.current] ?? g.players[0];
    if (!curP || !curP.node) return;
    const rules = g.rules as unknown as ShengshiRules | undefined;
    const wantSea = rules?.atSea ? rules.atSea(curP) : curP.node > g.board.voyage.base;
    const isSea = this.art.mapId === SEA_MAP;
    if (wantSea !== isSea) {
      this.bindBoardForGame(g);
    }
  }

  private recordSeaStep(ev: GameEvent) {
    const g = this.game;
    if (!g || g.settings.mapId !== NANJING_MAP || !g.board.voyage) return;
    const rules = g.rules as unknown as ShengshiRules | undefined;
    if (!rules?.atSea) return;
    if (ev.t === 'turn') {
      this.seaLogItems = this.seaLogItems.filter(e => e.p !== ev.p);
      if (g.players[ev.p]?.human && !g.players[ev.p].autopilot) this.seaReader = ev.p;
      return;
    }
    const got = extractSeaLogLines(ev, g).filter(l => rules.atSea(l.p));
    for (const l of got) {
      this.seaLogItems.push(l);
      const mine = this.seaLogItems.filter(e => e.p === l.p);
      if (mine.length > 12) this.seaLogItems.splice(this.seaLogItems.indexOf(mine[0]), 1);
    }
  }

  private isCasinoMap(g: Game): boolean {
    return g.settings.mapId === 105 || !!(g.rules as unknown as { slots?: unknown } | undefined)?.slots;
  }

  private recordCasinoFx(ev: Extract<GameEvent, { t: 'fx' }>) {
    const g = this.game;
    if (!g || !this.isCasinoMap(g)) return;
    const p = ev.p ?? -1;
    if (!g.isPlayerId(p)) return;
    const d = (ev.data ?? {}) as Record<string, unknown>;
    const who = g.name(p);
    let text = '';
    let net = 0;

    const isChips = Boolean(g.rules?.chipsOnly) || Boolean(this.world?.finale?.active && this.world.view() === this.world.finale.index);
    const fmtLogAmt = (v: number) =>
      isChips ? `${fmtComma(Math.trunc(Math.abs(v) / FINALE_CHIP))}籌碼` : fmtComma(v);
    if (ev.kind === 'casino-result') {
      const banker = ev.target !== undefined && g.isPlayerId(ev.target) ? g.name(ev.target) : '莊家';
      const hall = String(d.hall ?? d.name ?? CASINO_GAME_WORD[String(d.game ?? '')] ?? '賭場');
      net = Number(d.net ?? 0);
      text =
        net > 0
          ? `${who} ${hall} 贏了${banker} ${fmtLogAmt(net)}`
          : net < 0
            ? `${who} ${hall} 輸給${banker} ${fmtLogAmt(net)}`
            : `${who} ${hall} 和${banker}平手`;
    } else if (ev.kind === 'casino-auto') {
      const banker = ev.target !== undefined && g.isPlayerId(ev.target) ? g.name(ev.target) : '莊家';
      net = Number(d.amount ?? 0);
      text = `${who} 莊家${banker}不在 自動贏 ${fmtLogAmt(net)}`;
    } else if (ev.kind === 'croulette-result' || ev.kind === 'csicbo-result' || ev.kind === 'chilo-result') {
      const gameWord = ev.kind === 'croulette-result' ? '輪盤' : ev.kind === 'csicbo-result' ? '骰寶' : '比大小';
      const stake = Number(d.stake ?? 0);
      const got = Number(d.got ?? 0);
      net = got - stake;
      const src = Number(d.pool ?? -1) >= 0 ? '公共獎池' : '莊家';
      text = net > 0 ? `${who} ${gameWord} 贏 ${fmtLogAmt(net)}（${src}付）` : `${who} ${gameWord} 輸 ${fmtLogAmt(net)}（進${src}）`;
    } else if (ev.kind === 'cslot-spins') {
      const spins = Array.isArray(d.spins) ? (d.spins as { win?: number; big?: boolean; jackpot?: boolean | string; grand?: boolean }[]) : [];
      if (!spins.length) return;
      const stake = Math.max(1, Number(d.stake ?? 1));
      const best = spins.reduce((a, b) => (Number(b.win ?? 0) > Number(a.win ?? 0) ? b : a), spins[0]);
      const bestWin = Number(best.win ?? 0);
      const mult = bestWin / stake;
      // Upstream casino-square.ts:424-432: only log big wins (>= 10x or jackpot/grand) so CasinoLog stays clean
      if (mult < 10 && !best.jackpot && !best.grand && !best.big) return;
      const tier = best.grand
        ? 'GRAND'
        : best.jackpot
          ? (typeof best.jackpot === 'string' ? best.jackpot.toUpperCase() : 'JACKPOT')
          : mult >= 100
            ? 'EPIC WIN'
            : mult >= 50
              ? 'SUPER WIN'
              : mult >= 25
                ? 'MEGA WIN'
                : 'BIG WIN';
      net = bestWin - stake;
      text = `${who} 拉霸 ${tier} 贏 ${fmtComma(bestWin)}`;
    } else if (ev.kind === 'cslot-stop') {
      net = Number(d.won ?? 0) - Number(d.paid ?? 0);
      text = `${who} 自動拉霸結算 ${net >= 0 ? '贏' : '輸'} ${fmtComma(net)}`;
    } else {
      return;
    }

    if (!text) return;
    this.casinoLogItems.unshift({ p, text, net, day: g.daysElapsed });
    if (this.casinoLogItems.length > 40) this.casinoLogItems.length = 40;
  }

  private async driveGenerator(gen: Generator<Step, void, Answer>, token: number) {
    let nextAnswer: Answer = undefined;
    while (token === this.sessionToken) {
      let res: IteratorResult<Step, void>;
      try {
        res = gen.next(nextAnswer);
      } catch (e) {
        host.log(`[engine] generator exception: ${String((e as Error)?.stack || e)}`);
        this.showToast(`規則引擎錯誤: ${String((e as Error)?.message || e)}`, 4000);
        break;
      }
      nextAnswer = undefined;
      if (res.done || token !== this.sessionToken) break;

      const step = res.value;
      this.statusDirty = true;
      const gNow = this.game;
      const isSelfAsk = 'ask' in step && !!step.ask && (step.t === 'turn' || step.t === 'shop' || step.t === 'black-market' || step.t === 'stock-market');
      if ('ask' in step && step.ask) {
        nextAnswer = await this.handleAsk(step, token);
        if (isSelfAsk && gNow) this.syncLossHands(gNow);
      } else {
        const evStep = step as GameEvent;
        this.noteLossContext(evStep);
        await this.handleEvent(evStep, token);
        if (gNow) this.checkHumanLosses(gNow, evStep);
      }
      await this.checkCollectionStars(token);
      this.statusDirty = true;
    }
  }

  showAchievementUnlock(taskId: string, stars: number, before: number, who: string, onDone?: () => void): boolean {
    const task = findCollectionTask(taskId);
    if (!task) return false;
    this.modal = createAchievementUnlockModal(task, stars, before, who, () => {
      this.modal = null;
      onDone?.();
    });
    return true;
  }

  reloadCollectionCache() {
    invalidateCollectionCache();
  }

  /** Watches Challenge tracker deltas for human seats -> persists unlocked cards into 圖鑑 & celebrates 3-star unlocks! */
  private async checkCollectionStars(token: number): Promise<void> {
    if (token !== this.sessionToken || !this.game || !this.starWatch) return;
    const g = this.game;
    const delta = this.starWatch.update();
    if (!delta.length) return;
    const mine = new Map<string, { p: number; task: typeof delta[number]['task']; stars: number }>();
    for (const x of delta) {
      if (!g.players[x.p]?.human) continue;
      const prev = mine.get(x.task.id);
      if (!prev || x.stars > prev.stars) mine.set(x.task.id, x);
    }
    if (!mine.size) return;
    const now = Date.now();
    const batch: EarnedCardInput[] = [];
    for (const x of mine.values()) {
      batch.push({
        id: x.task.id,
        stars: x.stars,
        proof: { real: now, game: g.date, map: g.settings.mapId, who: g.name(x.p) },
      });
    }
    const earned = earnCollectionCards(batch);
    for (const e of earned) {
      if (token !== this.sessionToken) return;
      const item = mine.get(e.id);
      if (!item) continue;
      if (e.stars >= 3) {
        await new Promise<void>(resolve => {
          if (!this.showAchievementUnlock(item.task.id, e.stars, e.before, g.name(item.p), resolve)) {
            resolve();
          }
        });
      } else {
        this.showToast(`圖鑑${e.before ? '更新' : '解鎖'}「${item.task.name}」${'★'.repeat(e.stars)}`, 2400);
      }
    }
  }

  /** Formats all 14 stock/lab/vehicle/NPC/realtime micro-FX notices matching upstream map-fx & main.ts. */
  private formatMicroFxNotice(
    g: Game,
    kind: string,
    p: number | undefined,
    d: Record<string, unknown>,
  ): { text: string; tone: 'good' | 'bad' | 'info'; sfx?: number } | null {
    const who = p !== undefined && g.isPlayerId(p) ? g.name(p) : '';
    const slot = Number(d.slot ?? -1);
    const stockName = (slot >= 0 ? g.stocks.stocks[slot]?.name : undefined) ?? String(d.name ?? '股票');
    const n = Math.trunc(Number(d.n ?? d.shares ?? 0));
    const fmtN = (v: number) => Math.trunc(Math.abs(v)).toLocaleString('en-US');

    switch (kind) {
      case 'stocks-updated':
      case 'rt-wait':
        return null;
      case 'stock-trade': {
        const buy = d.buy !== false && Number(d.delta ?? 1) >= 0;
        const price = Number(d.price ?? 0);
        const pTxt = price > 0 ? ` @ ${isCurrencyWen() ? `${price.toFixed(1)} 文` : `$${price.toFixed(1)}`}` : '';
        return {
          text: `${who ? `${who} ` : ''}${buy ? '買進' : '賣出'} ${stockName}${n > 0 ? ` ${fmtN(n)} 股` : ''}${pTxt}`,
          tone: 'info',
          sfx: p !== undefined && g.players[p]?.human ? (buy ? Sfx.stockBuy : Sfx.stockSell) : undefined,
        };
      }
      case 'stock-order': {
        const buy = !!d.buy;
        const why = String(d.why ?? '');
        if (n > 0) {
          return {
            text: `委託成交：${buy ? '買進' : '賣出'} ${stockName} ${fmtN(n)} 股`,
            tone: 'good',
            sfx: buy ? Sfx.stockBuy : Sfx.stockSell,
          };
        }
        return { text: `委託未成交：${stockName}${why ? `（${why}）` : ''}`, tone: 'info' };
      }
      case 'stock-subscribe':
        return {
          text: `${who ? `${who} ` : ''}申購 ${stockName}${n > 0 ? ` ${fmtN(n)} 股` : ''}`,
          tone: 'good',
          sfx: Sfx.stockBuy,
        };
      case 'stock-confiscated':
        return {
          text: `${who ? `${who} 的` : ''}股票遭到沒收！`,
          tone: 'bad',
          sfx: Sfx.monthlyLow,
        };
      case 'position-open': {
        const lev = Number(d.lev ?? 2);
        return {
          text: `開倉：${stockName} ${d.long ? '做多' : '做空'}${lev}倍${n > 0 ? ` ${fmtN(n)}股` : ''}`,
          tone: 'info',
          sfx: Sfx.stockBuy,
        };
      }
      case 'position-close': {
        const val = Number(d.value ?? 0);
        return {
          text: `平倉：${stockName}${val > 0 ? `，拿回 ${money(val)}` : ''}`,
          tone: 'good',
          sfx: Sfx.stockSell,
        };
      }
      case 'position-liquidated':
        return {
          text: `${who ? `${who} ` : ''}${stockName} 爆倉強制平倉！`,
          tone: 'bad',
          sfx: Sfx.monthlyLow,
        };
      case 'construction-end':
        return { text: `${who ? `${who} ` : ''}施工車效期結束`, tone: 'info' };
      case 'get-off':
        return { text: `${who ? `${who} ` : ''}下車改為步行`, tone: 'info', sfx: Sfx.key };
      case 'lab-order':
        return { text: `${who ? `${who} ` : ''}研究所研發下單完成`, tone: 'good', sfx: Sfx.points };
      case 'npc-released': {
        const npcIdx = Number(d.npc ?? (p !== undefined ? p - g.npcBase : -1));
        const npcNm = NPC_NAMES[npcIdx] ?? '特別角色';
        return { text: `${npcNm} 已獲釋回到地圖`, tone: 'info' };
      }
      case 'npc-return': {
        const npcIdx = Number(d.npc ?? (p !== undefined ? p - g.npcBase : -1));
        const npcNm = NPC_NAMES[npcIdx] ?? '特別角色';
        return { text: `${npcNm} 完成任務返回`, tone: 'info' };
      }
      default:
        return null;
    }
  }

  private async handleEvent(ev: GameEvent, token: number): Promise<void> {
    if (token !== this.sessionToken || !this.game) return;
    const g = this.game;
    this.recordSeaStep(ev);

    switch (ev.t) {
      case 'world-view': {
        if (this.world) {
          this.tycoonPeekCity = null;
          const nextCity = this.world.cities[ev.map];
          if (nextCity && nextCity !== this.game) {
            this.game = nextCity;
            ensureChallengeTracking(nextCity);
            this.starWatch = nextCity.challengeTracker ? new VitaStarWatch(nextCity) : null;
            this.bindBoardForGame(nextCity);
            this.showToast(`抵達 ${CITY_NAMES[nextCity.settings.mapId] ?? mapNameOf(nextCity.settings.mapId)}`, 2200);
          }
        }
        break;
      }
      case 'world-sync':
      case 'board': {
        this.refreshVoyageHalfIfNeeded();
        this.board.syncActors();
        break;
      }
      case 'ticker': {
        const city = this.world?.cities[ev.map];
        const cname = city ? (CITY_NAMES[city.settings.mapId] ?? mapNameOf(city.settings.mapId)) : '';
        this.pushTurnLog(ev.text, -1, 0xfffff2b4, cname);
        break;
      }
      case 'airdrop':
      case 'teleport': {
        this.refreshVoyageHalfIfNeeded();
        if (ev.t === 'teleport' && ev.p === g.current) this.board.stepsLeft = null;
        const pl = g.players[ev.p];
        const targetN = ev.node ? nodeById(g.board, ev.node) : undefined;
        if (ev.t === 'airdrop' && pl && targetN && bank.has('Data', 559 + pl.character)) {
          this.board.placeActor(ev.p, ev.node);
          if (pl.human || !this.world) {
            this.board.hideActor(ev.p);
            this.board.followActor(ev.p, true);
            await this.board.playClipFx(559 + pl.character, targetN.x, targetN.y, { sound: Sfx.airplane });
            this.board.showActor(ev.p);
          } else {
            // In 12-player Tycoon mode, drop AI teammates in parallel without blocking turn 1
            void this.board.playClipFx(559 + pl.character, targetN.x, targetN.y, { blocking: false });
          }
        } else {
          this.board.placeActor(ev.p, ev.node);
          if (ev.t === 'teleport' && ev.p !== g.current && targetN) {
            this.board.markNodes.add(ev.node);
            await this.board.panTo(targetN.x, targetN.y, 260);
            audio.sfx(Sfx.special);
            await sessionTimer.wait(Math.round(420 * this.board.paceFactor()));
            this.board.markNodes.delete(ev.node);
            this.board.refollow();
          } else {
            this.board.followActor(ev.p, ev.t === 'airdrop');
            audio.sfx(ev.t === 'airdrop' ? Sfx.airplane : Sfx.special);
          }
        }
        break;
      }
      case 'turn': {
        this.restoreTycoonActiveCity();
        this.voyageManualView = 'auto';
        this.refreshVoyageHalfIfNeeded();
        this.board.stepsLeft = null;
        this.board.marks.clear();
        this.board.markNodes.clear();
        this.board.syncActors();
        this.board.followActor(ev.p, false);
        const pl = g.players[ev.p];
        if (pl && pl.placed && !pl.bankrupt) {
          audio.sfx(Sfx.turn);
        }
        break;
      }
      case 'dice': {
        this.board.canPan = false;
        this.board.followActor(ev.p, false);
        await this.board.playDice(ev.p, ev.values);
        break;
      }
      case 'step': {
        const pl = g.players[ev.p];
        this.board.stepsLeft = ev.left;
        if (this.board.follow !== ev.p) this.board.followActor(ev.p, false);
        const water = !!this.art?.sea || (nodeById(g.board, ev.to)?.noDrop ?? false);
        const tr = pl ? pl.traffic & 3 : 0;
        audio.sfx(water ? Sfx.boat : tr === 3 ? Sfx.demolishCar : tr === 2 ? Sfx.car : tr === 1 ? Sfx.scooter : Sfx.walk);
        const spd = SPEED[tr] ?? 8;
        await this.board.moveActorToNode(ev.p, ev.to, ev.dir, spd);
        if (ev.left <= 0) {
          this.board.stepsLeft = null;
          this.board.stopActor(ev.p);
        }
        break;
      }
      case 'actor-step': {
        if (ev.actor === g.dollId) this.dollFrom = ev.from;
        this.board.followActor(ev.actor, false);
        audio.sfx(ev.actor === g.dollId ? Sfx.doll : Sfx.walk);
        await this.board.moveActorToNode(ev.actor, ev.to, ev.dir, 10);
        this.board.stopActor(ev.actor);
        break;
      }
      case 'say': {
        if (ev.quiet || !ev.text) break;
        const pl = ev.p !== undefined ? g.players[ev.p] : undefined;
        this.pushTurnLog(ev.text, pl?.id ?? -1, 0xffffffff);
        const ch = pl ? CHARACTERS[pl.character] : undefined;
        // Upstream map-fx.ts:390-410: sitting out a turn in hospital/prison/hotel — pan to them,
        // briefly show gown (19) / prison stripes (20) while notice is shown, then re-hide if still off-road.
        const stuckMatch = ev.text.match(/(住院中|坐牢中|住宿中|休息中|冬眠中)/);
        const stuckWhat = stuckMatch?.[1];
        if (pl && stuckWhat && stuckWhat !== '冬眠中') {
          const inside = stuckWhat === '住院中' || stuckWhat === '坐牢中';
          const at = this.board.actorWorldPos(pl.id);
          if (at) {
            if (pl.node) this.board.markNodes.add(pl.node);
            if (inside) {
              this.board.setPose(pl.id, stuckWhat === '住院中' ? 19 : 20);
              this.board.showActor(pl.id);
            }
            await this.board.panTo(at.x, at.y, 260);
          }
          const voiceMs = audio.speakLine(pl.character, ev.text);
          const expr = textExpr(ev.text) ?? 2;
          await this.board.showSpeech({
            actorId: pl.id,
            character: pl.character,
            expr,
            speakerName: g.name(pl.id),
            speakerColor: ch?.color ?? 0x4688d8,
            text: ev.text,
            holdMs: Math.max(1100, Math.min(2400, voiceMs ? voiceMs + 250 : 1400)),
            blocking: true,
          });
          if (pl.node) this.board.markNodes.delete(pl.node);
          if (inside && g.offRoad(pl)) {
            this.board.hideActor(pl.id);
            this.board.setPose(pl.id, null);
          }
          this.board.refollow();
          break;
        }
        // Upstream map-fx.ts:177: pan to speaker when off-screen (unless asleep/vanished), then refollow
        let panned = false;
        if (pl && !pl.vanish && !pl.sleep && pl.placed) {
          const at = this.board.actorWorldPos(pl.id);
          if (at) {
            await this.board.panTo(at.x, at.y, 240);
            panned = true;
          }
        }
        const voiceMs = audio.speakLine(pl?.character, ev.text);
        const expr = textExpr(ev.text) ?? 0;
        await this.board.showSpeech({
          actorId: pl?.id,
          character: pl?.character,
          expr,
          speakerName: pl ? g.name(pl.id) : '系統公告',
          speakerColor: ch?.color ?? 0x4688d8,
          text: ev.text,
          holdMs: Math.max(950, Math.min(2600, voiceMs ? voiceMs + 250 : 1450)),
          blocking: pl ? g.isHuman(pl) : false,
        });
        if (panned) this.board.refollow();
        break;
      }
      case 'buy':
      case 'build': {
        const pl = g.players[ev.p];
        const isBuy = ev.t === 'buy';
        const cost = isBuy ? ev.price : ev.cost;
        audio.sfx(isBuy ? Sfx.buyLand : Sfx.build);
        const ref = ev.kind === 'land' ? ev.id + 2000 : ev.id + 4000;
        this.board.flashLots([ref]);
        const lot = ev.kind === 'land' ? g.board.lands[ev.id - 1] : g.board.facilities[ev.id - 1];
        if (lot && cost > 0) {
          this.board.addPopup(lot.x, lot.y, `-${money(cost)}`, 0xffff8484);
        }
        if (pl && lot) {
          const actStr = isBuy ? `買下 ${lot.name}` : `加蓋 ${lot.name}（Lv.${ev.level}）`;
          this.pushTurnLog(`${g.name(pl.id)} ${actStr}${cost > 0 ? ` ${money(cost)}` : ''}`, pl.id, 0xffffea98);
        }
        if (!isBuy && ev.level >= 5 && lot) {
          audio.sfx(Sfx.fireworks);
          this.board.triggerFireworks(lot.x, lot.y);
        }
        if (pl) {
          const slot = isBuy ? 16 : 15 + (ev.level >= 4 ? 2 : 0);
          const line = EVENT_LINES[pl.character]?.[slot];
          if (line) {
            audio.speakLine(pl.character, line);
            void this.board.showSpeech({
              actorId: pl.id,
              character: pl.character,
              expr: EVENT_EXPR[slot] ?? 5,
              speakerName: g.name(pl.id),
              speakerColor: CHARACTERS[pl.character]?.color ?? 0xe6a432,
              text: line,
              blocking: false,
            });
          }
        }
        break;
      }
      case 'pay': {
        if (ev.amount <= 0) break;
        audio.sfx(Sfx.rent);
        const fromP = ev.from >= 0 ? g.players[ev.from] : undefined;
        const toP = ev.to >= 0 ? g.players[ev.to] : undefined;
        if (fromP && fromP.node) {
          const n = nodeById(g.board, fromP.node);
          if (n) this.board.addPopup(n.x, n.y, `-${money(ev.amount)}`, 0xffff6868);
        }
        if (fromP) {
          const toStr = toP ? ` 給 ${g.name(toP.id)}` : '';
          this.pushTurnLog(`${g.name(fromP.id)} ${ev.reason || '支付'}${toStr} ${money(ev.amount)}`, fromP.id, 0xffffa0a0);
        }
        if (toP && toP.node) {
          const n = nodeById(g.board, toP.node);
          if (n) this.board.addPopup(n.x, n.y - 18, `+${money(ev.amount)}`, 0xffffdf64);
        }
        if (!ev.quiet && fromP) {
          const slot = ev.amount >= 5000 ? 9 : 11;
          const line = EVENT_LINES[fromP.character]?.[slot];
          if (line) {
            audio.speakLine(fromP.character, line);
            void this.board.showSpeech({
              actorId: fromP.id,
              character: fromP.character,
              expr: EVENT_EXPR[slot] ?? 2,
              speakerName: g.name(fromP.id),
              speakerColor: CHARACTERS[fromP.character]?.color ?? 0xe66464,
              text: line,
              blocking: false,
            });
          }
        }
        break;
      }
      case 'points': {
        if (ev.amount === 0) break;
        const pl = g.players[ev.p];
        const n = pl?.node ? nodeById(g.board, pl.node) : undefined;
        const onPointsTile = !!n && n.event >= 10 && n.event <= 12 && ev.amount > 0;
        if (onPointsTile && n && bank.has('Data', 537)) {
          await this.board.playClipFx(537, n.x, n.y, {
            origin: [0, 0],
            offset: [-16, -80],
            scale: 1.5,
            blocking: true,
            sound: Sfx.couponFlip,
          });
        } else {
          audio.sfx(ev.amount > 0 ? Sfx.couponFlip : Sfx.points);
          if (n && ev.amount > 0 && bank.has('Data', 537)) {
            void this.board.playClipFx(537, n.x, n.y, {
              origin: [0, 0],
              offset: [-16, -80],
              scale: 1.5,
              blocking: false,
            });
          }
        }
        if (n) {
          const sign = ev.amount > 0 ? '+' : '';
          this.board.addPopup(n.x, n.y, `${sign}${ev.amount} ${T('點券')}`, ev.amount > 0 ? 0xff7ce8ff : 0xffff8484);
        }
        if (pl) {
          const sign = ev.amount > 0 ? '+' : '';
          this.pushTurnLog(`${g.name(pl.id)} 點券 ${sign}${ev.amount}`, pl.id, ev.amount > 0 ? 0xff8ce8ff : 0xffff9898);
        }
        if (onPointsTile && pl) {
          this.showToast(`${g.name(pl.id)} 獲得點券 ${ev.amount} 點！`, 1600);
          const slot = ev.amount >= 50 ? 0 : ev.amount >= 30 ? 1 : 2;
          const line = EVENT_LINES[pl.character]?.[slot];
          if (line) {
            audio.speakLine(pl.character, line);
            void this.board.showSpeech({
              actorId: pl.id,
              character: pl.character,
              expr: 0,
              speakerName: g.name(pl.id),
              speakerColor: CHARACTERS[pl.character]?.color ?? 0x4688d8,
              text: line,
              blocking: false,
            });
          }
        }
        break;
      }
      case 'bankrupt': {
        this.board.stepsLeft = null;
        this.board.syncActors();
        const pl = g.players[ev.p];
        if (pl) {
          this.pushTurnLog(`${g.name(pl.id)} 宣告破產！`, pl.id, 0xffff8c8c);
          const pos = this.board.actorWorldPos(pl.id);
          if (pos) {
            await this.board.panTo(pos.x, pos.y, 260);
            if (bank.has('Data', 555)) {
              await this.board.playClipFx(555, pos.x, pos.y, { sound: Sfx.bankrupt });
            } else {
              audio.sfx(Sfx.bankrupt);
            }
          } else {
            audio.sfx(Sfx.bankrupt);
          }
          const line = EVENT_LINES[pl.character]?.[25] ?? '破產了…';
          const vms = audio.speakLine(pl.character, line);
          await this.board.showSpeech({
            actorId: pl.id,
            character: pl.character,
            expr: 2,
            speakerName: g.name(pl.id),
            speakerColor: CHARACTERS[pl.character]?.color ?? 0xd84848,
            text: `${line}\n（${g.name(pl.id)} 宣告破產！）`,
            holdMs: Math.max(1600, Math.min(3600, vms ? vms + 400 : 1800)),
            blocking: true,
          });
          this.board.refollow();
        }
        break;
      }
      case 'day': {
        if (ev.newMonth) {
          audio.sfx(Sfx.monthly);
          audio.playBgm(true);
          this.showToast(`${format(ev.date)} · 新的一月開始，銀行發放存款利息！`, 2600);
        }
        audio.checkHoliday(holidayThemeFor(ev.date, g.settings.mapId));
        break;
      }
      case 'fx': {
        await this.handleFx(ev, token);
        break;
      }
      case 'gameover': {
        recordLocalRank(g, ev.winner, host.now() - this.sessionStartMs);
        await new Promise<void>(resolve => {
          const finish = () => {
            this.modal = null;
            resolve();
            this.returnToTitle();
          };
          this.modal = this.world
            ? createTycoonEndingModal(this.world, ev.winner, finish)
            : createDetailedResultsModal(g, ev.winner, mapNameOf(g.settings.mapId), finish);
        });
        break;
      }
      default:
        break;
    }
  }

  private async handleFx(ev: Extract<GameEvent, { t: 'fx' }>, token: number): Promise<void> {
    if (token !== this.sessionToken || !this.game) return;
    const g = this.game;
    const pace = this.board.paceFactor();
    const d = (ev.data ?? {}) as Record<string, unknown>;
    const pl = ev.p !== undefined && g.isPlayerId(ev.p) ? g.players[ev.p] : undefined;

    const showResult = async (box: ResultBoxData, opts: { spot?: { x: number; y: number } | null; refs?: number[]; players?: number[] }) => {
      if (token !== this.sessionToken) return;
      await new Promise<void>(resolve => {
        this.modal = createEventResultModal(g, box, this.board, opts, pace, () => {
          this.modal = null;
          resolve();
        });
      });
    };

    // 1. Upstream Tool & High-Tier Card 4-Shot Painted Letterbox Cinematic (tool-cinema.ts)
    if (ev.kind === 'cinema') {
      const key = String(d.key ?? '');
      // Upstream main.ts:3100: freeze pre-mutation lot snapshot BEFORE cinema plays so the building
      // keeps its old look through the cutscene until the robot / monster / devil clip reaches its bake frame!
      if (/-worker$|^card-(10|11)$/.test(key)) {
        this.board.freezeLots();
      }
      // Pre-warm the upcoming on-board FLC clip sheets silently during the 4s cinema so frame 0 starts instantaneously!
      const preClip =
        key === 'robot-worker' || key === 'super-worker'
          ? 553
          : key === 'missile'
            ? 528
            : key === 'nuke'
              ? 530
              : key === 'card-11'
                ? 557
                : key === 'card-10'
                  ? 526
                  : 0;
      if (preClip) bank.queueBgSprite('Data', preClip);
      if (prefs.toolAnim === 0 && key) {
        await new Promise<void>(resolve => {
          this.modal = createToolCinemaModal(g, key, ev.p, pace, () => {
            this.modal = null;
            resolve();
          });
        });
      }
      return;
    }

    // 2. Upstream 5-Shot Orbital ICBM Flight Cutscene (icbm-flight.ts) & Impact
    if (ev.kind === 'icbm-launch' || ev.kind === 'icbm') {
      await new Promise<void>(resolve => {
        this.modal = createIcbmFlightModal(
          d as { from?: string; city?: string; target?: string; mapId?: number; x?: number; y?: number; size?: number },
          pace,
          () => {
            this.modal = null;
            resolve();
          },
        );
      });
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'icbm-hit') {
      audio.sfx(Sfx.nuke);
      this.board.triggerWhiteFlash(1200);
      const city = String(d.city ?? '');
      const hitText = String(d.text ?? (city ? `洲際飛彈命中 ${city}！` : '洲際飛彈命中目標！'));
      this.showToast(hitText, 2400);
      this.board.syncActors();
      return;
    }

    // 2b. Upstream Dividends Table (dividends.ts)
    if (ev.kind === 'dividends') {
      await new Promise<void>(resolve => {
        this.modal = createDividendsModal(g, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }

    // 2c. Upstream Live Auction Room (Panel#26, auction.ts)
    if (ev.kind === 'auction') {
      await this.auctionRoom.open(g, d, ev.p ?? -1, m => {
        this.modal = m;
      });
      return;
    }
    if (ev.kind === 'auction-bid' || ev.kind === 'auction-pass' || ev.kind === 'auction-quit') {
      const kind = ev.kind === 'auction-bid' ? 'bid' : ev.kind === 'auction-pass' ? 'pass' : 'quit';
      await this.auctionRoom.act(ev.p ?? -1, kind, Number(d.price ?? 0));
      return;
    }
    if (ev.kind === 'auction-end') {
      await this.auctionRoom.end(ev.p ?? -1, Number(d.price ?? 0), m => {
        this.modal = m;
      });
      this.board.syncActors();
      return;
    }

    // 2d. Tycoon Mode Inter-City Travel Postcard, Title Rank Medals & Overlord Notices
    if (ev.kind === 'travel-onway' || ev.kind === 'travel-depart') {
      const via = d.via === 'airport' ? 'airport' : 'station';
      const city = String(d.city ?? d.to ?? '');
      const durMs = ev.kind === 'travel-onway' ? 2200 : 1300;
      const cap = typeof d.text === 'string' ? d.text : undefined;
      await new Promise<void>(resolve => {
        this.modal = createTravelOnwayModal(g, ev.p ?? g.current, via, city, durMs, cap, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'travel-arrive') {
      const who = pl ? g.name(pl.id) : '';
      const city = String(d.city ?? '');
      if (who || city) this.showToast(`${who} 抵達 ${city}！`, 2000);
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'tycoon-title') {
      await new Promise<void>(resolve => {
        this.modal = createTycoonTitleModal(g, ev.p ?? g.current, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'tycoon-notice' || ev.kind === 'tycoon-overlord') {
      const title = String(d.title ?? (ev.kind === 'tycoon-overlord' ? '世界霸主快訊' : '大富翁模式快訊'));
      const text = String(d.text ?? d.msg ?? '');
      if (text) {
        await new Promise<void>(resolve => {
          this.modal = createTycoonNoticeModal(g, ev.p, title, text, () => {
            this.modal = null;
            resolve();
          });
        });
      }
      return;
    }

    // 2e. Challenge Mode Task Won Celebration & 10-Card N/R/SR Reward Draw
    if (ev.kind === 'task-won') {
      await new Promise<void>(resolve => {
        this.modal = createTaskWonModal(g, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'reward') {
      await new Promise<void>(resolve => {
        this.modal = createRewardDrawModal(g, ev.p, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'reward-end') {
      return;
    }

    // 2f. P1: Official Magic House AI Cast & Result, Monthly Lottery Draw (Panel#15/16/17), & Finale Start Ceremony!
    if (ev.kind === 'magic') {
      const group = Number(d.group ?? 0);
      const magicId = Number(d.magic ?? 0);
      const targets = Array.isArray(d.targets) ? (d.targets as number[]) : [];
      if (pl && !g.isHuman(pl)) {
        const names = targets.length ? targets.map(t => g.name(t)).join('、') : '無';
        const syntheticAsk = {
          t: 'choose',
          p: pl.id,
          screen: 'magic',
          title: '魔法屋',
          text: `對象：${MAGIC_GROUPS[group] ?? ''}（${names}）`,
          options: [magicId],
          group,
          targets,
        } as unknown as Extract<Ask, { t: 'choose' }>;
        await new Promise<void>(resolve => {
          this.modal = createMagicHouseModal(
            g,
            syntheticAsk,
            () => {
              this.modal = null;
              resolve();
            },
            magicId,
          );
        });
      }
      if (token === this.sessionToken) {
        await new Promise<void>(resolve => {
          this.modal = createMagicResultModal(g, ev.p ?? g.current, group, magicId, targets, () => {
            this.modal = null;
            resolve();
          });
        });
        // Upstream map-fx.ts:470-488: frame & ring target lots/nodes before spells [3, 5, 7, 9, 11] execute!
        if (targets.length > 0 && (magicId === 3 || magicId === 5 || magicId === 7 || magicId === 9 || magicId === 11)) {
          const pts: { x: number; y: number }[] = [];
          if (magicId === 5 || magicId === 9 || magicId === 11) {
            const tSet = new Set(targets.map(t => t + 1));
            for (const l of g.board.lands) {
              if (tSet.has(l.owner)) {
                this.board.marks.add(l.id + 2000);
                pts.push({ x: l.x, y: l.y });
              }
            }
          } else {
            for (const tid of targets) {
              const tp = g.players[tid];
              if (tp && tp.node) {
                this.board.markNodes.add(tp.node);
                const nd = nodeById(g.board, tp.node);
                if (nd) pts.push({ x: nd.x, y: nd.y });
              }
            }
          }
          if (pts.length > 0) {
            const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
            const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
            await this.board.panTo(cx, cy, Math.round(360 * pace));
            await sessionTimer.wait(Math.round(520 * pace));
            sessionTimer.after(Math.round(2200 * pace), () => {
              this.board.marks.clear();
              this.board.markNodes.clear();
            });
          }
        }
        this.board.syncActors();
      }
      return;
    }
    if (ev.kind === 'wheel') {
      await this.wheelCtrl.fx(
        d,
        pace,
        m => {
          this.modal = m;
        },
        this.rt ? 1500 : 0,
      );
      return;
    }
    if (ev.kind === 'slot-machine') {
      await this.slotCtrl.fx(d, m => {
        this.modal = m;
      });
      return;
    }
    if (ev.kind === 'lottery-ticket') {
      await new Promise<void>(resolve => {
        this.modal = createLotteryTicketModal(g, ev.p, Number(d.number ?? d.num ?? 1), () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'black-market-buy' || ev.kind === 'seat-taken') {
      audio.sfx(Sfx.cardFlip);
      const txt = String(d.text ?? d.msg ?? (ev.kind === 'black-market-buy' ? '黑市交易完成！' : '座位已被占用'));
      if (txt) this.showToast(txt, 2000);
      return;
    }
    if (ev.kind === 'lottery-draw') {
      await new Promise<void>(resolve => {
        this.modal = createLotteryDrawModal(g, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'finale-start') {
      await new Promise<void>(resolve => {
        this.modal = createFinaleStartModal(g, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }
    if (ev.kind === 'finale-blinds') {
      audio.sfx(Sfx.fireworks);
      const scale = Number(d.mult ?? d.scale ?? 2);
      this.showToast(`大富翁城盲注翻倍！底注與贏錢上限 ×${scale}`, 3000);
      return;
    }
    if (ev.kind === 'showdown-draw') {
      audio.sfx(Sfx.fireworks);
      const city = String(d.city ?? d.name ?? '');
      this.showToast(city ? `決戰舞台抽籤：最終戰場落於 ${city}！` : '決戰舞台抽籤完成！', 2800);
      return;
    }
    if (ev.kind === 'wanted' || ev.kind === 'summon' || ev.kind === 'dictator' || ev.kind === 'overlord-release') {
      audio.sfx(Sfx.special);
      const msg =
        String(d.text ?? d.msg ?? '') ||
        (ev.kind === 'wanted'
          ? '霸主發出懸賞令！'
          : ev.kind === 'summon'
            ? '霸主徵召令生效！'
            : ev.kind === 'dictator'
              ? '世界霸主改寫全城規則！'
              : '霸主解除封禁！');
      this.showToast(msg, 2600);
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'house-full') {
      audio.ui('error');
      const place = d.place === 'prison' ? '監獄' : '醫院';
      this.showToast(`${place}已滿員，無法再收容！`, 2000);
      return;
    }
    if (ev.kind === 'blast-lots') {
      const refs = Array.isArray(d.refs) ? (d.refs as number[]) : [];
      if (refs.length > 0) this.board.flashLots(refs, 820);
      this.board.syncActors();
      return;
    }

    // 3. Upstream Card / Tool 3D Flip-In Reveal Overlay (screens/card-fx.ts)
    if (ev.kind === 'card') {
      const cardId = Number(d.card ?? 0);
      if (cardId > 0) {
        await new Promise<void>(resolve => {
          this.modal = createCardRevealModal(g, { who: ev.p, cardId, mode: 'use' }, pace, () => {
            this.modal = null;
            resolve();
          });
        });
      }
      return;
    }
    if (ev.kind === 'card-received' || ev.kind === 'tool-received' || ev.kind === 'chairman-gift') {
      const cardId = Number(d.card ?? 0);
      const toolId = Number(d.tool ?? 0);
      const isChair = ev.kind === 'chairman-gift' || !!d.chairman;
      const pos = pl ? this.board.actorWorldPos(pl.id) : null;
      const node = pl?.node ? nodeById(g.board, pl.node) : undefined;
      // Exact upstream map-fx.ts:668-678: await head-flip Data#536 BEFORE opening the 3D card reveal!
      if (pos && !isChair && (node?.event === 13 || !!d.flip) && bank.has('Data', 536)) {
        await this.board.playClipFx(536, pos.x, pos.y, {
          origin: [0, 0],
          offset: [-12, -80],
          scale: 1.5,
          blocking: true,
          sound: Sfx.cardFlip,
        });
      }
      if (toolId > 0) audio.sfx(Sfx.gift);
      if ((cardId > 0 || toolId > 0) && token === this.sessionToken) {
        await new Promise<void>(resolve => {
          this.modal = createCardRevealModal(
            g,
            { who: ev.p, cardId: cardId || undefined, toolId: toolId || undefined, mode: isChair ? 'chairman' : 'get' },
            pace,
            () => {
              this.modal = null;
              resolve();
            },
          );
        });
        if (pl && token === this.sessionToken) {
          const price = cardId > 0 ? (cardDef(cardId)?.price ?? 0) : (TOOLS[toolId - 1]?.price ?? 0);
          const slot = price > 100 ? 0 : price > 50 ? ((host.now() & 1) as 0 | 1) : 2;
          const line = EVENT_LINES[pl.character]?.[slot];
          if (line) {
            audio.speakLine(pl.character, line);
            void this.board.showSpeech({
              actorId: pl.id,
              character: pl.character,
              expr: 0,
              speakerName: g.name(pl.id),
              speakerColor: CHARACTERS[pl.character]?.color ?? 0x4688d8,
              text: line,
              blocking: false,
            });
          }
        }
      }
      return;
    }

    // 4. Illustrated News / Fate Board + Classic On-Board Disaster FLC Clip (NEWS_CLIP)
    if (ev.kind === 'news' || ev.kind === 'fate') {
      await new Promise<void>(resolve => {
        this.modal = createNewsFateModal(
          g,
          ev.kind as 'news' | 'fate',
          d,
          () => {
            this.modal = null;
            resolve();
          },
          ev.p,
        );
      });
      if (ev.kind === 'news') {
        const nid = Number(d.id ?? -1);
        const clip = NEWS_CLIP[nid];
        if (clip && token === this.sessionToken) {
          const targetNode = ev.node ? nodeById(g.board, ev.node) : undefined;
          const targetRef = Number(d.ref ?? targetNode?.ref ?? 0);
          const spot =
            (targetRef ? this.board.lotWorldPos(targetRef) : null) ??
            (targetNode ? { x: targetNode.x, y: targetNode.y } : null) ??
            (pl ? this.board.actorWorldPos(pl.id) : null);
          if (spot) {
            this.board.freezeLots();
            await this.board.panTo(spot.x, spot.y, 260);
            await this.board.playClipFx(clip[0], spot.x, spot.y, {
              bake: clip[1],
              sound: NEWS_SOUND[nid],
              shakeAmp: 4,
            });
            this.board.thawLots();
          }
        }
      }
      return;
    }

    // 5. News / Fate Event Result Box + Live 2s Vector Board FX (event-result.ts + event-fx.ts)
    if (ev.kind === 'event-result') {
      const r = d as unknown as EventResult;
      if (!r || !Array.isArray(r.lines)) return;
      const refs = (r.refs ?? []).filter(ref => this.board.lotWorldPos(ref));
      const named = (r.focus ?? r.lines.map(l => l.p).filter((id): id is number => id !== undefined)) as number[];
      const people = [...new Set(named)].filter(id => g.isPlayerId(id));
      const nodeObj = ev.node ? nodeById(g.board, ev.node) : null;
      const firstLot = refs.length ? this.board.lotWorldPos(refs[0]) : null;
      const firstPerson = people.length ? this.board.actorWorldPos(people[0]) : null;
      const spot = firstLot ?? (nodeObj ? { x: nodeObj.x, y: nodeObj.y } : firstPerson);

      this.board.marks.clear();
      this.board.markNodes.clear();
      for (const ref of refs) this.board.marks.add(ref);
      if (spot) await this.board.panTo(spot.x, spot.y, 280);
      if (r.fx === 'demolish' || r.fx === 'expropriate') {
        this.board.flashLots(refs, 650);
      }
      await showResult(
        { fx: r.fx, title: r.title, head: r.head, lines: r.lines },
        { spot, refs, players: people },
      );
      this.board.marks.clear();
      this.board.markNodes.clear();
      this.board.syncActors();
      this.board.refollow();
      return;
    }

    // 6. Monthly Report
    if (ev.kind === 'month-report') {
      await new Promise<void>(resolve => {
        this.modal = createMonthReportModal(g, d, () => {
          this.modal = null;
          resolve();
        });
      });
      return;
    }

    // 7. Classic Gods Possession / Detach / Fly & Tool Object Placement (Data/540..551 + captions + rise exit)
    if (ev.kind === 'god-attach' || ev.kind === 'god' || ev.kind === 'god-possess') {
      const gt = Number(d.god ?? d.type ?? 0);
      const clip = GOD_CLIP[gt];
      const pos = pl ? this.board.actorWorldPos(pl.id) : null;
      if (clip && pos && bank.has('Data', clip.res)) {
        await this.board.panTo(pos.x, pos.y, 260);
        await this.board.playClipFx(clip.res, pos.x, pos.y, {
          holdMs: 2200,
          caption: clip.text,
          skippable: true,
          sound: GOD_SOUND[gt],
        });
      } else if (GOD_SOUND[gt]) {
        audio.sfx(GOD_SOUND[gt]);
      }
      this.board.syncActors();
      this.board.refollow();
      return;
    }
    if (ev.kind === 'god-detach') {
      const gt = Number(d.god ?? d.type ?? 0);
      const pos = pl ? this.board.actorWorldPos(pl.id) : null;
      audio.sfx(Sfx.godLeaves);
      if (pos && gt > 0 && bank.has('Data', 395 + gt)) {
        await this.board.playSpriteFx('Data', 395 + gt, pos.x, pos.y, 1150, true, undefined, undefined, { risePx: 92 });
      }
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'god-fly' || ev.kind === 'place-object') {
      const objType = Number(d.type ?? d.god ?? 16);
      const pPos = pl ? this.board.actorWorldPos(pl.id) : null;
      const toNode = ev.node ? nodeById(g.board, ev.node) : null;
      if (pPos && toNode && bank.has('Data', 395 + objType)) {
        const isGodFly = ev.kind === 'god-fly';
        const fromPt = isGodFly ? { x: toNode.x, y: toNode.y } : pPos;
        const dstPt = isGodFly ? pPos : { x: toNode.x, y: toNode.y };
        const slot = (g.objects?.slots as { type: number; node: number; dir: number }[] | undefined)?.find(
          x => x.node === toNode.id && x.type === objType,
        );
        this.board.hiddenObjects.add(toNode.id);
        await this.board.playSpriteFx('Data', 395 + objType, fromPt.x, fromPt.y, 440, true, dstPt.x, dstPt.y, {
          dir: slot?.dir ?? 0,
        });
        this.board.hiddenObjects.delete(toNode.id);
      }
      if (PLACE_SOUND[objType]) audio.sfx(PLACE_SOUND[objType]);
      this.board.syncActors();
      return;
    }

    // 7b. Robot Doll (機器娃娃) spawn, road-object knock-away, and exit (upstream main.ts:3116 + map-fx.ts:553-560)
    if (ev.kind === 'robot-doll') {
      if (ev.node) {
        this.dollFrom = ev.node;
        this.board.placeActor(g.dollId, ev.node);
        this.board.followActor(g.dollId, false);
      }
      return;
    }
    if (ev.kind === 'doll-clear') {
      if (ev.node) this.board.knockAway(ev.node, this.dollFrom);
      return;
    }
    if (ev.kind === 'robot-doll-end') {
      this.board.hideActor(g.dollId);
      this.board.refollow();
      return;
    }

    // 8. Missile, Nuke (with white flash!), Mine & Time-Bomb Explosions (Data/528, 530, 525)
    if (ev.kind === 'missile' || ev.kind === 'nuke' || ev.kind === 'bomb' || ev.kind === 'bomb-explode' || ev.kind === 'mine') {
      const isNuke = ev.kind === 'nuke';
      const isMissile = ev.kind === 'missile';
      const res = isNuke ? 530 : isMissile ? 528 : 525;
      const ref = Number(d.ref ?? 0);
      const targetNode = ev.node ?? (pl ? pl.node : 0);
      const n = targetNode ? nodeById(g.board, targetNode) : undefined;
      // Upstream map-fx.ts:808: missile & nuke pass exact target world coordinates in d.x, d.y!
      const spot =
        (typeof d.x === 'number' && typeof d.y === 'number' ? { x: d.x, y: d.y } : null) ??
        (ref ? this.board.lotWorldPos(ref) : null) ??
        (n ? { x: n.x, y: n.y } : null);
      if (spot) {
        if (!isNuke && !isMissile && pl) this.board.setPose(pl.id, 18);
        if (isNuke || isMissile) this.board.freezeLots();
        await this.board.panTo(spot.x, spot.y, 260);
        if (isNuke) this.board.triggerWhiteFlash(1850);
        await this.board.playClipFx(res, spot.x, spot.y, {
          bake: isNuke || isMissile ? 9 : 3,
          sound: isNuke ? Sfx.nuke : isMissile ? Sfx.missile : Sfx.smallBlast,
          shakeAmp: isNuke ? 10 : isMissile ? 6.5 : 5,
        });
        this.board.thawLots();
        if (pl) this.board.setPose(pl.id, null);
      } else {
        audio.sfx(isNuke ? Sfx.nuke : isMissile ? Sfx.missile : Sfx.smallBlast);
      }
      this.board.syncActors();
      this.board.refollow();
      return;
    }

    // 9. Ambulance to Hospital (Data/524, origin [220,50]) & Police Car to Prison (Data/538)
    if (ev.kind === 'to-hospital' || ev.kind === 'hospital' || ev.kind === 'ambulance' || ev.kind === 'to-prison' || ev.kind === 'prison' || ev.kind === 'police') {
      const hosp = ev.kind === 'to-hospital' || ev.kind === 'hospital' || ev.kind === 'ambulance';
      if (pl && pl.id === g.current) this.board.stepsLeft = null;
      const res = hosp ? 524 : 538;
      const pos = pl ? this.board.actorWorldPos(pl.id) : null;
      if (pl && pos && bank.has('Data', res)) {
        await this.board.panTo(pos.x, pos.y, 240);
        await this.board.playClipFx(res, pos.x, pos.y, {
          origin: hosp ? [220, 50] : undefined,
          sound: hosp ? Sfx.ambulance : Sfx.police,
          at: { [hosp ? 29 : 17]: () => this.board.hideActor(pl.id) },
        });
        const dest = hosp ? g.hospitalNode() : g.prisonNode();
        if (dest) {
          await this.board.panTo(dest.x, dest.y, 300);
          const line = EVENT_LINES[pl.character]?.[hosp ? 20 : 19];
          if (line) {
            const vms = audio.speakLine(pl.character, line);
            await this.board.showSpeech({
              actorId: pl.id,
              character: pl.character,
              expr: 2,
              speakerName: g.name(pl.id),
              speakerColor: CHARACTERS[pl.character]?.color ?? 0xe85858,
              text: line,
              holdMs: Math.max(1200, Math.min(3200, vms ? vms + 300 : 1500)),
              blocking: true,
            });
          }
        }
      } else {
        audio.sfx(hosp ? Sfx.ambulance : Sfx.police);
      }
      this.board.syncActors();
      this.board.refollow();
      return;
    }
    if (ev.kind === 'leave-hospital' && pl) {
      this.board.syncActors();
      this.board.showActor(pl.id);
      this.board.setPose(pl.id, 19);
      this.board.followActor(pl.id, false);
      return;
    }
    if (ev.kind === 'leave-prison' && pl) {
      this.board.syncActors();
      this.board.showActor(pl.id);
      this.board.setPose(pl.id, 20);
      this.board.followActor(pl.id, false);
      return;
    }

    // 9b. Hotel walk-in / walk-out (upstream map-fx.ts:930-952)
    if ((ev.kind === 'enter-hotel' || ev.kind === 'leave-hotel') && pl) {
      if (ev.kind === 'enter-hotel' && pl.id === g.current) this.board.stepsLeft = null;
      const fid = Number(d.facility ?? pl.facility ?? 0);
      const fac = fid ? g.board.facilities.find(x => x.id === fid) : undefined;
      const node = pl.node ? nodeById(g.board, pl.node) : undefined;
      if (ev.kind === 'enter-hotel') {
        if (d.park) {
          this.board.hideActor(pl.id);
        } else if (fac && node) {
          const dir = Game.direction(fac.x - node.x, fac.y - node.y);
          await this.board.walkToWorld(pl.id, { x: fac.x, y: fac.y }, dir, SPEED[pl.traffic & 3] ?? 8, { x: node.x, y: node.y });
          this.board.stopActor(pl.id);
          this.board.hideActor(pl.id);
        }
      } else if (fac && node) {
        this.board.showActor(pl.id);
        this.board.followActor(pl.id, false);
        const dir = Game.direction(node.x - fac.x, node.y - fac.y);
        await this.board.walkToWorld(pl.id, { x: node.x, y: node.y }, dir, SPEED[pl.traffic & 3] ?? 8, { x: fac.x, y: fac.y });
        this.board.stopActor(pl.id);
      } else {
        this.board.showActor(pl.id);
      }
      this.board.syncActors();
      if (ev.kind === 'leave-hotel') this.board.followActor(pl.id, false);
      return;
    }

    // 10. Abroad Airplane (Data/558) & Alien UFO (Data/533)
    if (ev.kind === 'abroad' || ev.kind === 'alien' || ev.kind === 'reappear') {
      const alien = ev.kind === 'alien' || !!d.alien;
      const isReturn = ev.kind === 'reappear';
      if (!isReturn && pl && pl.id === g.current) this.board.stepsLeft = null;
      const res = alien ? 533 : 558;
      const pos = pl ? this.board.actorWorldPos(pl.id) : null;
      if (pl && pos && bank.has('Data', res)) {
        if (isReturn) this.board.hideActor(pl.id);
        await this.board.panTo(pos.x, pos.y, 240);
        await this.board.playClipFx(res, pos.x, pos.y, {
          sound: alien ? Sfx.ufo : Sfx.airplane,
          at: {
            [alien ? 27 : 19]: () => {
              if (isReturn) this.board.showActor(pl.id);
              else this.board.hideActor(pl.id);
            },
          },
        });
      }
      this.board.syncActors();
      if (isReturn && pl) {
        this.board.showActor(pl.id);
        this.board.followActor(pl.id, false);
      } else {
        this.board.refollow();
      }
      return;
    }

    // 11. Fierce Dog Bite / Bike Chase (Data/532 & Data/552)
    if (ev.kind === 'dog' && pl) {
      const riding = !!d.riding || (pl.traffic & 3) === 1;
      const res = riding ? 552 : 532;
      const pos = this.board.actorWorldPos(pl.id);
      if (pos && bank.has('Data', res)) {
        if (!riding) this.board.setPose(pl.id, 18);
        await this.board.panTo(pos.x, pos.y, 220);
        await this.board.playClipFx(res, pos.x, pos.y, {
          bake: riding ? 1 : 3,
          sound: riding ? Sfx.dogBike : Sfx.dogFight,
        });
        if (!riding) this.board.setPose(pl.id, null);
      }
      this.board.refollow();
      return;
    }

    // 12. Monster Card (Data/557), Demolish Card (Data/529) / Engineering Car (Data/526), Robot Worker / Free Upgrade (Data/553)
    if (ev.kind === 'monster' || ev.kind === 'demolish' || ev.kind === 'robot-worker' || ev.kind === 'free-upgrade') {
      const ref = Number(d.ref ?? 0);
      const spot = ref ? this.board.lotWorldPos(ref) : null;
      // Engineering car flattening a building while passing (upstream map-fx.ts:780 & 1234 demolishByCar)
      if (ev.kind === 'demolish' && ev.node && pl && spot) {
        const me = this.board.actorWorldPos(pl.id) ?? spot;
        this.board.freezeLots();
        const pose = this.board.demolishPose(pl.id, Game.direction(spot.x - me.x, spot.y - me.y));
        const dust = sessionTimer.wait(6 * this.board.tickMs).then(() =>
          this.board.playClipFx(526, spot.x, spot.y, {
            delayMs: this.board.tickMs,
            bake: 3,
            at: { 1: () => audio.sfx(Sfx.demolishCar) },
          }),
        );
        await Promise.all([pose, dust]);
        this.board.thawLots();
        this.board.stopActor(pl.id);
        this.board.syncActors();
        return;
      }
      if (spot) {
        this.board.freezeLots();
        await this.board.panTo(spot.x, spot.y, 260);
        if ((ev.kind === 'monster' || ev.kind === 'demolish') && pl && !pl.human) {
          const from = this.board.actorWorldPos(pl.id);
          if (from && bank.has('Data', 415)) {
            await this.board.playSpriteFx('Data', 415, from.x, from.y, 380, true, spot.x, spot.y, { fixedFrame: 0 });
          }
        }
        const res = ev.kind === 'monster' ? 557 : ev.kind === 'demolish' ? 529 : 553;
        const bake = ev.kind === 'monster' ? 16 : ev.kind === 'demolish' ? 38 : 44;
        await this.board.playClipFx(res, spot.x, spot.y, {
          bake,
          sound: ev.kind === 'monster' ? Sfx.monsterCard : ev.kind === 'demolish' ? Sfx.demolishCard : Sfx.robot,
          shakeAmp: ev.kind === 'monster' ? 6 : ev.kind === 'demolish' ? 4 : 0,
        });
        this.board.thawLots();
        if ((ev.kind === 'robot-worker' || ev.kind === 'free-upgrade') && (d.done || d.top)) {
          audio.sfx(Sfx.fireworks);
          this.board.triggerFireworks(spot.x, spot.y);
        }
      } else {
        this.board.thawLots();
      }
      const cbox = buildCardResultBox(g, ev);
      if (cbox) await showResult(cbox, { spot, refs: ref ? [ref] : [] });
      this.board.syncActors();
      this.board.refollow();
      return;
    }

    // 12b. Swap Land / Swap House (upstream map-fx.ts:862-879)
    if (ev.kind === 'swap-land' || ev.kind === 'swap-house') {
      const aRef = Number(d.a ?? 0);
      const bRef = Number(d.b ?? 0);
      const refs = [aRef, bRef].filter(r => r > 0);
      const bSpot = bRef ? this.board.lotWorldPos(bRef) : null;
      const aSpot = aRef ? this.board.lotWorldPos(aRef) : null;
      const spot = bSpot ?? aSpot;
      if (pl && !pl.human && bSpot && bank.has('Data', 415)) {
        const from = this.board.actorWorldPos(pl.id);
        if (from) await this.board.playSpriteFx('Data', 415, from.x, from.y, 380, true, bSpot.x, bSpot.y, { fixedFrame: 0 });
      }
      if (spot) {
        for (const r of refs) this.board.marks.add(r);
        await this.board.panTo(spot.x, spot.y, 260);
        this.board.flashLots(refs, 820);
        await sessionTimer.wait(Math.round(520 * pace));
      }
      const cbox = buildCardResultBox(g, { ...ev, data: { ...d, card: ev.kind === 'swap-land' ? 4 : 5 } });
      if (cbox) await showResult(cbox, { spot, refs });
      this.board.marks.clear();
      this.board.syncActors();
      this.board.refollow();
      return;
    }

    // 13. Angel / Devil / Earth-God / Blessing street effects + Card Result Box (upstream map-fx.ts:713-776)
    if (ev.kind === 'angel-top') {
      this.angelTop = true;
      return;
    }
    if (ev.kind === 'angel' || ev.kind === 'devil' || ev.kind === 'blessing' || ev.kind === 'earth-god') {
      const ref = Number(d.ref ?? 0);
      const refs = Array.isArray(d.lots) ? (d.lots as number[]) : this.streetRefs(g, ref);
      const spot = (ref ? this.board.lotWorldPos(ref) : null) ?? (refs.length ? this.board.lotWorldPos(refs[0]) : null);
      if (ev.kind === 'devil' && ev.node) {
        // Devil god on landing: Data#526 dust directly on the building (upstream map-fx.ts:740-748)
        this.showToast('惡魔顯靈：摧毀一層建築！', 1600);
        if (spot) {
          this.board.freezeLots();
          await this.board.panTo(spot.x, spot.y, 240);
          await this.board.playClipFx(526, spot.x, spot.y, { bake: 2, sound: Sfx.devilDust, shakeAmp: 4 });
          this.board.thawLots();
        }
        this.board.syncActors();
        return;
      }
      if (ev.kind === 'angel' && ev.node) {
        audio.sfx(Sfx.build);
        this.showToast('天使顯靈：免費加蓋一層建築！', 1600);
        if (Number(d.level ?? 0) >= 5 && spot) {
          audio.sfx(Sfx.fireworks);
          this.board.triggerFireworks(spot.x, spot.y);
        }
        this.board.syncActors();
        return;
      }
      if (spot) {
        if ((ev.kind === 'angel' || ev.kind === 'devil') && pl && !pl.human && bank.has('Data', 415)) {
          const from = this.board.actorWorldPos(pl.id);
          if (from) await this.board.playSpriteFx('Data', 415, from.x, from.y, 380, true, spot.x, spot.y, { fixedFrame: 0 });
        }
        this.board.freezeLots();
        for (const r of refs) this.board.marks.add(r);
        await this.board.panTo(spot.x, spot.y, 260);
        this.board.flashLots(refs, 850);
        if (ev.kind === 'devil') {
          audio.sfx(Sfx.devilDust);
          await this.board.playClipFx(526, spot.x, spot.y, { bake: 2, shakeAmp: 5 });
        } else {
          await sessionTimer.wait(Math.round(520 * pace));
          this.board.thawLots();
          if (this.angelTop || ev.kind === 'blessing') {
            audio.sfx(Sfx.fireworks);
            this.board.triggerFireworks(spot.x, spot.y);
          }
          this.angelTop = false;
        }
        this.board.thawLots();
      } else {
        this.board.thawLots();
      }
      const cbox = buildCardResultBox(g, ev);
      if (cbox) await showResult(cbox, { spot, refs });
      this.board.marks.clear();
      this.board.syncActors();
      this.board.refollow();
      return;
    }

    // 14. Upstream card reactions, classic tool/target/NPC/Qingming FX, lament & result boxes (map-fx.ts)
    const sayLine = async (whoId: number | undefined, expr: number, line: string | null | undefined, blocking = false) => {
      if (whoId === undefined || !g.isPlayerId(whoId) || !line) return;
      const who = g.players[whoId];
      if (!who) return;
      const vms = audio.speakLine(who.character, line);
      await this.board.showSpeech({
        actorId: who.id,
        character: who.character,
        expr,
        speakerName: g.name(who.id),
        speakerColor: CHARACTERS[who.character]?.color ?? 0x4688d8,
        text: line,
        holdMs: Math.max(900, Math.min(2400, vms ? vms + 250 : 1300)),
        blocking: blocking || g.isHuman(who),
      });
    };

    if (ev.kind === 'card-failed') {
      audio.ui('error');
      return;
    }
    if (ev.kind === 'bomb-pass' || ev.kind === 'bomb-removed') {
      audio.stop(Sfx.bombTick);
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'roadblock' && pl) {
      this.showToast('前有路障，停止前進！', 1600);
      await sayLine(pl.id, 1, TOOL_LINES[pl.character]?.[14], false);
      return;
    }
    if (ev.kind === 'bomb-pickup' && pl) {
      await sayLine(pl.id, 2, TOOL_LINES[pl.character]?.[16], false);
      return;
    }
    if (ev.kind === 'demolish-object' && pl) {
      await sayLine(pl.id, 0, CARD_LINES[pl.character]?.[11], false);
      if (ev.node && !pl.human && bank.has('Data', 415)) {
        const from = this.board.actorWorldPos(pl.id);
        const dst = nodeById(g.board, ev.node);
        if (from && dst) {
          await this.board.playSpriteFx('Data', 415, from.x, from.y, 380, true, dst.x, dst.y, { fixedFrame: 0 });
        }
      }
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'toll-street') {
      const refs = Array.isArray(d.refs) ? (d.refs as number[]) : [];
      if (refs.length > 1) {
        this.board.flashLots(refs, 720);
        await sessionTimer.wait(Math.round(520 * pace));
      }
      return;
    }
    if (ev.kind === 'gift' && pl) {
      const toolId = Number(d.tool ?? 0);
      audio.sfx(Sfx.gift);
      if (toolId > 0) {
        await new Promise<void>(resolve => {
          this.modal = createCardRevealModal(g, { who: pl.id, toolId, mode: 'get' }, pace, () => {
            this.modal = null;
            resolve();
          });
        });
        const price = TOOLS[toolId - 1]?.price ?? 0;
        const slot = price > 100 ? 0 : price > 50 ? ((host.now() & 1) as 0 | 1) : 2;
        await sayLine(pl.id, 0, EVENT_LINES[pl.character]?.[slot], false);
      }
      return;
    }
    if (ev.kind === 'chest' && pl) {
      const pts = typeof d.points === 'number' ? d.points : 500;
      audio.sfx(Sfx.chest);
      this.showToast(`${g.name(pl.id)} 打開寶箱，得到 ${pts} 點券！`, 1800);
      await sayLine(pl.id, 0, EVENT_LINES[pl.character]?.[0], false);
      return;
    }
    if (ev.kind === 'mini-game' && pl && typeof d.points === 'number') {
      this.showToast(`${g.name(pl.id)} 小遊戲得點券 ${d.points} 點！`, 1800);
      await sayLine(pl.id, 0, EVENT_LINES[pl.character]?.[(host.now() & 1) as 0 | 1], false);
      return;
    }
    if (ev.kind === 'god-line' && pl) {
      await sayLine(pl.id, 3, EVENT_LINES[pl.character]?.[Number(d.line ?? 6)], false);
      return;
    }
    if (ev.kind === 'send-god' && pl) {
      await sayLine(pl.id, 0, CARD_LINES[pl.character]?.[21], false);
      return;
    }
    if (ev.kind === 'scooter' || ev.kind === 'car' || ev.kind === 'construction' || ev.kind === 'remote-dice' || ev.kind === 'time-machine') {
      const slotMap: Record<string, number> = { scooter: 4, car: 5, 'remote-dice': 7, 'time-machine': 9, construction: 11 };
      if (pl && (ev.kind !== 'remote-dice' || pl.human)) {
        await sayLine(pl.id, 0, TOOL_LINES[pl.character]?.[slotMap[ev.kind]], false);
      }
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'vehicle-lost' && pl) {
      await sayLine(pl.id, 2, EVENT_LINES[pl.character]?.[d.car || (host.now() & 1) ? 3 : 4], false);
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'stock-sell-all' && pl) {
      if (!d.toPool) await sayLine(pl.id, 2, EVENT_LINES[pl.character]?.[5], false);
      return;
    }
    if (ev.kind === 'card-taken' && pl) {
      if (d.last) await sayLine(pl.id, 0, EVENT_LINES[pl.character]?.[(host.now() & 1) as 0 | 1], false);
      return;
    }
    if (ev.kind === 'turn-around' || ev.kind === 'stay' || ev.kind === 'sleepwalk' || ev.kind === 'turtle') {
      if (ev.kind === 'turn-around') {
        audio.sfx(Sfx.turn);
        this.board.syncActors();
      }
      const targetCard: Record<string, number> = { 'turn-around': 6, stay: 14, sleepwalk: 16, turtle: 30 };
      const cid = targetCard[ev.kind];
      if (pl && ev.target !== undefined && g.isPlayerId(ev.target)) {
        if (ev.kind === 'sleepwalk') {
          if (!d.revenge) await sayLine(ev.target, 1, EVENT_LINES[g.players[ev.target].character]?.[21], false);
        } else {
          const self = ev.target === pl.id;
          const uIdx = cardLineIndex(cid, 0);
          if (uIdx >= 0) await sayLine(pl.id, cardFace(cid, 0), CARD_LINES[pl.character]?.[uIdx], false);
          const role = (self ? 1 : 2) as 1 | 2;
          const tIdx = cardLineIndex(cid, role);
          if (tIdx >= 0) await sayLine(ev.target, cardFace(cid, role), CARD_LINES[g.players[ev.target].character]?.[tIdx], false);
        }
      }
      return;
    }
    if (ev.kind === 'npc-pickup' && pl) {
      const obj = Number(d.obj ?? 0);
      const tool = Number(d.tool ?? 0);
      const objMap: Record<number, string> = { 13: '禮物', 14: '寶箱', 16: '路障', 17: '地雷', 18: '定時炸彈' };
      const what = objMap[obj] ?? TOOLS[tool - 1]?.name ?? '物品';
      if (obj === 14) audio.sfx(Sfx.chest);
      else if (obj === 13) audio.sfx(Sfx.gift);
      this.showToast(`小偷偷得${what}，交給 ${g.name(pl.id)}！`, 2000);
      const mpos = this.board.actorWorldPos(pl.id);
      if (mpos) await this.board.panTo(mpos.x, mpos.y, 240);
      if (obj === 13 && tool > 0) {
        await new Promise<void>(resolve => {
          this.modal = createCardRevealModal(g, { who: pl.id, toolId: tool, mode: 'get' }, pace, () => {
            this.modal = null;
            resolve();
          });
        });
      }
      this.board.refollow();
      return;
    }
    if (ev.kind === 'npc-steal' && pl) {
      audio.sfx(Sfx.points);
      this.showToast(`小偷偷取 ${g.name(pl.id)} ${Number(d.points ?? 0)} 點點券！`, 1600);
      return;
    }
    if (ev.kind === 'npc-rob-card' && pl) {
      audio.sfx(Sfx.cardFlip);
      this.showToast(`強盜奪取 ${g.name(pl.id)} 的 ${cardName(Number(d.card ?? 0))}！`, 1600);
      return;
    }
    if (ev.kind === 'npc-rob-bank' && pl) {
      audio.sfx(Sfx.rent);
      this.showToast(`強盜搶奪銀行得款 ${money(Number(d.total ?? 0))}，交給 ${g.name(pl.id)}！`, 2200);
      return;
    }
    if (ev.kind === 'qm-rain') {
      const type = Number(d.type ?? 16);
      const ids = (Array.isArray(d.nodes) ? (d.nodes as number[]) : []).filter(id => !!nodeById(g.board, id));
      if (ids.length > 0) {
        for (const id of ids) this.board.hiddenObjects.add(id);
        const pts = ids.map(id => nodeById(g.board, id)!);
        const midX = pts.reduce((t, n) => t + n.x, 0) / pts.length;
        const midY = pts.reduce((t, n) => t + n.y, 0) / pts.length;
        await this.board.panTo(midX, midY, 260);
        const stepMs = Math.max(55, Math.min(110, Math.round(1350 / ids.length)));
        const drops: Promise<void>[] = [];
        for (let i = 0; i < pts.length; i++) {
          const pt = pts[i];
          const pDrop = this.board
            .playSpriteFx('Data', 395 + type, pt.x, pt.y, 380, true, undefined, undefined, {
              fallFromPx: 320,
              fixedFrame: 0,
            })
            .then(() => {
              this.board.hiddenObjects.delete(pt.id);
              if (i % 2 === 0) audio.sfx(PLACE_SOUND[type] ?? Sfx.roadblock);
            });
          drops.push(pDrop);
          await sessionTimer.wait(stepMs);
        }
        await Promise.all(drops);
        this.board.syncActors();
        this.board.refollow();
      }
      return;
    }
    if (ev.kind === 'qm-npc-drop') {
      const node = ev.node ? nodeById(g.board, ev.node) : undefined;
      const type = Number(d.type ?? d.npc ?? 16);
      if (node) {
        await this.board.panTo(node.x, node.y, 260);
        if (bank.has('Data', 395 + type)) {
          await this.board.playSpriteFx('Data', 395 + type, node.x, node.y, 440, true, undefined, undefined, {
            fallFromPx: 340,
            fixedFrame: 0,
          });
        }
        audio.sfx(Sfx.roadblock);
      }
      this.board.syncActors();
      this.board.refollow();
      return;
    }
    // P2: 6 remaining upstream fx.kind events (cn-whirlwind, kb-free, kb-refused, lab-done, rescue, revive)
    if (ev.kind === 'cn-whirlwind' && pl) {
      const fromN = nodeById(g.board, Number(d.from ?? pl.node));
      const toN = nodeById(g.board, Number(d.to ?? pl.node));
      audio.sfx(Sfx.whirlwind);
      const msg = `一陣旋風捲起 ${g.name(pl.id)}，吹往遠方！`;
      this.showToast(msg, 1800);
      this.pushTurnLog(msg, pl.id, 0xff8ce8ff);
      if (fromN) {
        await this.board.panTo(fromN.x, fromN.y, 200);
        this.board.addPopup(fromN.x, fromN.y - 16, T('旋風吹走！'), 0xff8ce8ff);
      }
      if (toN) {
        this.board.placeActor(pl.id, toN.id);
        await this.board.panTo(toN.x, toN.y, 320);
      }
      this.board.syncActors();
      return;
    }
    if (ev.kind === 'kb-free' && pl) {
      const shop = String(d.shop ?? '名店');
      audio.sfx(Sfx.points);
      const msg = `${g.name(pl.id)} 在 ${shop} 享有免單招待！`;
      this.showToast(msg, 1700);
      this.pushTurnLog(msg, pl.id, 0xff7cf49e);
      const pos = this.board.actorWorldPos(pl.id);
      if (pos) this.board.addPopup(pos.x, pos.y - 18, T('免單！'), 0xff7cf49e);
      return;
    }
    if (ev.kind === 'kb-refused' && pl) {
      const shop = String(d.shop ?? '店家');
      audio.sfx(Sfx.error);
      const msg = `${g.name(pl.id)} 被 ${shop} 謝絕入內！`;
      this.showToast(msg, 1700);
      this.pushTurnLog(msg, pl.id, 0xffff8c8c);
      const pos = this.board.actorWorldPos(pl.id);
      if (pos) this.board.addPopup(pos.x, pos.y - 18, T('謝絕入內'), 0xffff8c8c);
      return;
    }
    if (ev.kind === 'lab-done' && pl) {
      const tId = Number(d.tool ?? 0);
      const tName = TOOLS[tId - 1]?.name ?? '新道具';
      audio.sfx(Sfx.gift);
      const msg = `${g.name(pl.id)} 的研究所研發完成：${tName}！`;
      this.showToast(msg, 2000);
      this.pushTurnLog(msg, pl.id, 0xffffdf64);
      const fa = g.board.facilities[Number(d.facility ?? 0) - 1];
      if (fa) this.board.addPopup(fa.x, fa.y - 24, T(`研發完成：${tName}`), 0xffffdf64);
      return;
    }
    if (ev.kind === 'rescue' && pl && ev.target !== undefined) {
      const amt = Number(d.amount ?? 0);
      const targetP = g.players[ev.target];
      audio.sfx(Sfx.points);
      const msg = `${g.name(pl.id)} 慷慨援助 ${targetP ? g.name(targetP.id) : '隊友'} ${money(amt)}！`;
      this.showToast(msg, 2000);
      this.pushTurnLog(msg, pl.id, 0xff7cf49e);
      if (targetP) {
        const pos = this.board.actorWorldPos(targetP.id);
        if (pos) this.board.addPopup(pos.x, pos.y - 18, `+${money(amt)}`, 0xff7cf49e);
      }
      return;
    }
    if (ev.kind === 'revive' && pl) {
      audio.sfx(Sfx.fireworks);
      const msg = `${g.name(pl.id)} 東山再起，重返牌局！`;
      this.showToast(msg, 2200);
      this.pushTurnLog(msg, pl.id, 0xffffdf64);
      this.board.syncActors();
      const pos = this.board.actorWorldPos(pl.id);
      if (pos) this.board.addPopup(pos.x, pos.y - 22, T('東山再起！'), 0xffffdf64);
      return;
    }
    if (ev.kind === 'card-line' && pl) {
      const card = Number(d.card ?? 0);
      const role = Number(d.role ?? 0) as 0 | 1 | 2;
      const idx = card > 0 ? cardLineIndex(card, role) : -1;
      await sayLine(pl.id, cardFace(card, role), idx >= 0 ? CARD_LINES[pl.character]?.[idx] : undefined, false);
      return;
    }
    if (ev.kind === 'lament' && pl) {
      const slot = Number(d.slot ?? -1);
      await sayLine(pl.id, Number(d.face ?? 2), slot >= 0 ? EVENT_LINES[pl.character]?.[slot] : undefined, false);
      return;
    }
    // Only explicit card-result / hibernate / red-black stock card events open the card result box
    // (never accidental catch-all on unrelated fx events carrying a card id without numeric payload!)
    const wantsCardBox =
      ev.kind === 'card-result' ||
      ev.kind === 'hibernate' ||
      ((ev.kind === 'stock-up' || ev.kind === 'stock-down') && !!d.card);
    if (wantsCardBox) {
      const cardRes = buildCardResultBox(g, ev);
      if (cardRes) {
        const refs = d.ref ? [Number(d.ref)] : [];
        const spot = refs.length ? this.board.lotWorldPos(refs[0]) : pl ? this.board.actorWorldPos(pl.id) : null;
        await showResult(cardRes, { spot, refs, players: ev.p !== undefined ? [ev.p] : [] });
        this.board.refollow();
        return;
      }
    }

    if (ev.kind === 'kb-smash' && d.facility) {
      const fid = Number(d.facility);
      const fSpot = this.board.lotWorldPos(fid + 4000);
      if (fSpot) {
        await this.board.panTo(fSpot.x, fSpot.y, 240);
        this.board.flashLots([fid + 4000], 850);
      }
    }

    // 14b. All 14 Stock / Lab / Vehicle / NPC / Realtime micro-FX notices (100% upstream UI parity!)
    if (
      ev.kind === 'stock-trade' ||
      ev.kind === 'stock-order' ||
      ev.kind === 'stock-subscribe' ||
      ev.kind === 'stock-confiscated' ||
      ev.kind === 'position-open' ||
      ev.kind === 'position-close' ||
      ev.kind === 'position-liquidated' ||
      ev.kind === 'stocks-updated' ||
      ev.kind === 'construction-end' ||
      ev.kind === 'get-off' ||
      ev.kind === 'lab-order' ||
      ev.kind === 'npc-released' ||
      ev.kind === 'npc-return' ||
      ev.kind === 'rt-wait'
    ) {
      const notice = this.formatMicroFxNotice(g, ev.kind, ev.p, d);
      if (notice) {
        if (notice.sfx) audio.sfx(notice.sfx);
        this.showToast(notice.text, ev.kind === 'position-liquidated' || ev.kind === 'stock-confiscated' ? 2400 : 1800);
      }
      if (ev.kind === 'construction-end' || ev.kind === 'get-off' || ev.kind === 'npc-released' || ev.kind === 'npc-return') {
        this.board.syncActors();
      }
      this.statusDirty = true;
      return;
    }

    // 15. Themed Remake FX Result Banners (Casino, Kabukicho, Jiqing, Chang'an, Qingming, Shengshi, Chongqing)
    this.recordCasinoFx(ev);

    // Upstream casino-square.ts:433-476: 大富翁城 auto-slot runs in background inside bottom-right SlotMini WITHOUT blocking dice rolls!
    if (ev.kind === 'cslot-spins') {
      const d = (ev.data ?? {}) as Record<string, unknown>;
      const pId = ev.p ?? 0;
      const spins = Array.isArray(d.spins) ? (d.spins as SlotSpinShow[]) : [];
      const run = d.run as SlotRun | undefined;
      const stopped = String(d.stopped ?? '');
      const stake = Math.max(100, Number(d.stake ?? 1000));
      const isManual = !!d.manual;
      if (run) {
        this.feedSlotMini(g, pId, spins, run, stopped);
      }
      const notable = spins.filter(
        s =>
          (s.wildReels && s.wildReels.length > 0) ||
          !!s.scatterFrees ||
          !!s.hold ||
          !!s.chest ||
          !!s.wheel ||
          !!s.jackpot ||
          !!s.grand ||
          Number(s.win ?? 0) >= stake * 10,
      );
      const ownTurn = g.current === pId && !!g.players[pId]?.human;
      // Only open the fullscreen 5-reel cabinet for manual spins OR notable features/Big Wins on the owner's own turn!
      if (!isManual && !(ownTurn && notable.length > 0)) {
        // Off-turn / AI Big Win: non-blocking Android 1.4.2 congrats() burst overlay + fireworks, NEVER blocks dice rolls!
        const best = spins.reduce<SlotSpinShow | null>((a, b) => (!a || Number(b.win ?? 0) > Number(a.win ?? 0) ? b : a), null);
        if (best) {
          const bw = Number(best.win ?? 0);
          const tier: '' | 'big' | 'mega' | 'super' | 'epic' | 'jackpot' | 'grand' = best.grand
            ? 'grand'
            : best.jackpot
              ? 'jackpot'
              : bw >= stake * 100
                ? 'epic'
                : bw >= stake * 50
                  ? 'super'
                  : bw >= stake * 25
                    ? 'mega'
                    : bw >= stake * 10
                      ? 'big'
                      : '';
          if (tier) {
            const pObj = g.players[pId];
            const charId = pObj?.character ?? 0;
            bank.pic(`maps/remake/casino/lux/burst-${tier}.png`, false);
            bank.pic(`maps/remake/casino/lux/emblem-${tier}.png`, false);
            bank.pic(`maps/remake/faces/${charId}-7.png`, false);
            bank.warmSprite('Data', 396, false);
            audio.sfx(Sfx.fireworks);
            const now = host.now();
            this.slotCongrats = { who: g.name(pId), charId, tier, amount: bw, startMs: now, untilMs: now + 2800 };
          }
        }
        return;
      }
    } else if (ev.kind === 'cslot-stop') {
      const pId = ev.p ?? 0;
      const d = (ev.data ?? {}) as Record<string, unknown>;
      this.slotMiniRuns.delete(pId);
      if (!g.players[pId]?.human || d.quiet) return;
    }

    await new Promise<void>(resolve => {
      let mRef: ModalView | null = null;
      const m = createRemakeFxModal(g, ev, () => {
        if (this.modal === mRef) this.modal = null;
        mRef?.onDispose?.();
        resolve();
      });
      mRef = m;
      if (m) this.modal = m;
      else resolve();
    });
  }

  private isAutopilotActive(): boolean {
    const g = this.game;
    if (!g) return false;
    let anyAliveHuman = false;
    let anyHumanAuto = false;
    const ps = g.players;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (!p.human) continue;
      if (!p.bankrupt) {
        anyAliveHuman = true;
        if (p.autopilot) return true;
      } else if (p.autopilot) {
        anyHumanAuto = true;
      }
    }
    return !anyAliveHuman && anyHumanAuto;
  }

  private getAutopilotBannerRect(): RectBox {
    if (this.rt) {
      // Realtime mode: bottom-left has stopwatch (x=6..94) & bottom-right has cooldown mascot (x=595..725) -> center cleanly between them
      const w = 264, h = 32;
      return { x: Math.round(SIDE_X * 0.5 - w * 0.5), y: SCREEN_H - 40, w, h };
    }
    // Turn-based & remake maps: anchor cleanly at bottom-right (same slot as 「XXX 行動中…」)
    // so the bottom-left stepped-fade feed NEVER shifts upward and stays locked to the exact bottom-left corner!
    const w = 250, h = 32;
    return { x: SIDE_X - w - 10, y: SCREEN_H - 40, w, h };
  }

  private setAutopilot(on: boolean, showBannerToast = true) {
    const g = this.game;
    if (!g) return;
    const humans = g.players.filter(p => p.human);
    if (!humans.length) return;
    for (const h of humans) h.autopilot = on;
    this.statusDirty = true;
    if (showBannerToast) {
      this.showToast(on ? '已開啟電腦託管代打' : '已解除電腦託管，恢復手動操作', 1800);
    }
    if (on) {
      const abort = this.activeAskAbort;
      this.activeAskAbort = null;
      if (abort) {
        abort();
      } else if (this.turnPrompt) {
        this.turnPrompt.resolve({ action: 'autopilot' });
      }
    }
  }

  private async handleAsk(step: Ask, token: number): Promise<Answer> {
    if (token !== this.sessionToken || !this.game) return safeAutoAnswer(step);
    const g = this.game;
    const pl = g.players[step.p];

    // Non-interactive multiplayer bookkeeping asks
    if (step.t === 'orders') return [];
    if (step.t === 'seat') return 0;
    if (step.t === 'auto-turn') return pl?.autopilot ? 0 : 1;

    // Autopilot human seat
    if (pl?.autopilot) {
      await sessionTimer.wait(140);
      return safeAutoAnswer(step);
    }

    // Wrap interactive modal/controller promises so enabling autopilot mid-modal aborts cleanly!
    const runModalAsk = <T extends Answer>(setup: (done: (ans: T) => void) => void, onAbort?: () => void): Promise<T> =>
      new Promise<T>(resolve => {
        let settled = false;
        const finish = (ans: T) => {
          if (settled) return;
          settled = true;
          if (this.activeAskAbort === abort) this.activeAskAbort = null;
          const prev = this.modal;
          this.modal = null;
          prev?.onDispose?.();
          resolve(ans);
        };
        const abort = () => {
          if (settled) return;
          onAbort?.();
          finish(safeAutoAnswer(step) as T);
        };
        this.activeAskAbort = abort;
        setup(finish);
      });

    switch (step.t) {
      case 'turn': {
        // Defer Slot-0 auto-save until well AFTER the camera glide finishes so turn switches stay locked 60 FPS!
        this.pendingAutoSaveAt = host.now() + 900;
        this.board.canPan = true;
        // Re-sync actor visibility right before following: players released from hospital/prison/hotel/abroad
        // after the initial 'turn' event have their offRoad flags cleared before this 'turn' ask!
        this.board.syncActors();
        if (pl && pl.placed && !pl.bankrupt && !g.offRoad(pl)) {
          this.board.showActor(step.p);
        }
        this.board.followActor(step.p, false);
        return new Promise<TurnAnswer>(resolve => {
          let settled = false;
          const finish = (ans: TurnAnswer) => {
            if (settled) return;
            settled = true;
            if (this.activeAskAbort === abort) this.activeAskAbort = null;
            // Never perform synchronous flash auto-save inside the GO! press callback (eliminates dice-throw freeze!)
            this.turnPrompt = null;
            this.board.canPan = false;
            resolve(ans);
          };
          const abort = () => finish({ action: 'autopilot' });
          this.activeAskAbort = abort;
          this.turnPrompt = {
            ask: step,
            diceCount: step.maxDice,
            fullSpeed: false,
            focusTb: -1,
            resolve: finish,
          };
        });
      }
      case 'yesno': {
        const autoBuyKinds = new Set(['buy-land', 'upgrade-land', 'buy-facility', 'upgrade-facility']);
        if (prefs.autoBuy === 1 && autoBuyKinds.has(step.kind) && pl && (step.price ?? 0) <= pl.cash) {
          audio.sfx(Sfx.buyLand);
          return true;
        }
        return runModalAsk<boolean>(done => {
          this.modal = createYesNoModal(g, step, done);
        });
      }
      case 'facility-type':
        return runModalAsk<number>(done => {
          this.modal = createFacilityModal(g, step, done);
        });
      case 'choose': {
        if (this.rtQuickPick && host.now() - this.rtQuickPick.at < 3500) {
          const qp = this.rtQuickPick;
          const matchKind = (qp.kind === 'card' && step.screen === 'cards') || (qp.kind === 'tool' && step.screen === 'tools');
          if (matchKind) {
            this.rtQuickPick = null;
            const opt = step.options.find(o => o.value === qp.value && !o.disabled);
            if (opt) return opt.value;
          }
        }
        if (step.screen === 'auction') {
          return new Promise<number>(resolve => {
            let settled = false;
            const finish = (ans: number) => {
              if (settled) return;
              settled = true;
              if (this.activeAskAbort === abort) this.activeAskAbort = null;
              resolve(ans);
            };
            const abort = () => {
              this.auctionRoom.cancelBid();
              finish(Number(safeAutoAnswer(step)));
            };
            this.activeAskAbort = abort;
            void this.auctionRoom
              .bid(g, step, m => {
                this.modal = m;
              })
              .then(finish);
          });
        }
        const pushesTheme = step.screen === 'bail' || step.screen === 'magic';
        return runModalAsk<number>(
          done => {
            if (step.screen === 'remote-dice') this.modal = createRemoteDiceModal(g, step, done);
            else if (step.screen === 'stock-pick') this.modal = createStockPickModal(g, step, done);
            else if (step.screen === 'bail') this.modal = createBailModal(g, step, done);
            else if (step.screen === 'magic') this.modal = createMagicHouseModal(g, step, done);
            else if (step.screen === 'casino-hall') this.modal = createCasinoHallPickerModal(g, step, done);
            else if (step.screen === 'plot-kind') this.modal = createPlotKindModal(g, step, done);
            else if (step.screen === 'kb-shop' || step.screen === 'jq-fac') this.modal = createKbShopModal(g, step, done);
            else this.modal = createChooseModal(g, step, done);
          },
          pushesTheme ? () => audio.popTheme() : undefined,
        );
      }
      case 'bank':
        return runModalAsk<Answer>(
          done => {
            this.modal = createBankModal(g, step, done);
          },
          () => audio.popTheme(),
        );
      case 'shop':
        return runModalAsk<Answer>(
          done => {
            this.modal = createShopModal(g, step, done);
          },
          () => audio.popTheme(),
        );
      case 'stock-market':
        return runModalAsk<Answer>(done => {
          this.modal = createStockModal(g, this.world, step.p, done);
        });
      case 'lottery':
        return runModalAsk<number>(
          done => {
            this.modal = createLotteryModal(g, step, done);
          },
          () => audio.popTheme(),
        );
      case 'black-market':
        return runModalAsk<Answer>(done => {
          this.modal = createBlackMarketModal(g, step, done);
        });
      case 'wheel':
        return new Promise<number>(resolve => {
          let settled = false;
          const finish = (ans: number) => {
            if (settled) return;
            settled = true;
            if (this.activeAskAbort === abort) this.activeAskAbort = null;
            resolve(ans);
          };
          const abort = () => {
            this.wheelCtrl.forceClose();
            finish(Number(safeAutoAnswer(step)));
          };
          this.activeAskAbort = abort;
          void this.wheelCtrl
            .ask(
              step,
              m => {
                this.modal = m;
              },
              this.board.paceFactor(),
            )
            .then(finish);
        });
      case 'slot-machine':
        return new Promise<number>(resolve => {
          let settled = false;
          const finish = (ans: number) => {
            if (settled) return;
            settled = true;
            if (this.activeAskAbort === abort) this.activeAskAbort = null;
            resolve(ans);
          };
          const abort = () => {
            this.slotCtrl.forceClose();
            finish(Number(safeAutoAnswer(step)));
          };
          this.activeAskAbort = abort;
          void this.slotCtrl
            .ask(step, m => {
              this.modal = m;
            })
            .then(finish);
        });
      case 'mini-game':
        if (prefs.minigame === 1) {
          return safeAutoAnswer(step);
        }
        return runModalAsk<number>(
          done => {
            this.modal = createUpgradedMiniGameModal(g, step, done);
          },
          () => audio.popTheme(),
        );
      case 'pick-player':
        return runModalAsk<number>(done => {
          this.modal = createPickPlayerModal(g, step, done);
        });
      case 'travel':
        return runModalAsk<number>(done => {
          this.modal = createTravelModal(g, step, done);
        });
      case 'amount':
        return runModalAsk<number>(done => {
          this.modal = createAmountModal(step, done);
        });
      case 'pick-node': {
        const spots: PickSpot[] = step.nodes.map(nid => {
          const n = nodeById(g.board, nid);
          if (step.plot && n?.ref) {
            const name =
              n.ref > 2000 && n.ref < 4000
                ? g.board.lands[n.ref - 2001]?.name
                : n.ref > 4000 && n.ref < 6000
                  ? g.board.facilities[n.ref - 4001]?.name
                  : '';
            return { at: 'plot', id: n.ref, label: name || `地塊 #${nid}` };
          }
          return { at: 'node', id: nid, label: `道路格 #${nid}` };
        });
        const prevZoom = this.board.userZoom;
        if (step.wide) {
          this.board.userZoom = 0.72;
          this.board.cycleZoom(); // recalc
          this.board.userZoom = 0.72;
        }
        const abort = () => {
          if (this.board.picking) this.board.picking.resolve(-1);
        };
        this.activeAskAbort = abort;
        const idx = await this.board.startPick(step.title, spots, step.cancellable, !!step.onScreen);
        if (this.activeAskAbort === abort) this.activeAskAbort = null;
        if (step.wide) this.board.userZoom = prevZoom;
        return idx >= 0 ? step.nodes[idx] : 0;
      }
      case 'pick-map': {
        const abort = () => {
          if (this.board.picking) this.board.picking.resolve(-1);
        };
        this.activeAskAbort = abort;
        const idx = await this.board.startPick(step.title, step.spots, step.cancellable, !!step.onScreen);
        if (this.activeAskAbort === abort) this.activeAskAbort = null;
        return idx;
      }
      case 'pick-city-node': {
        if (!this.world) return 0;
        const targetCity = this.world.cities[step.city];
        if (!targetCity) return 0;
        const prevGame = this.game;
        this.game = targetCity;
        this.bindBoardForGame(targetCity);
        const spots: PickSpot[] = step.nodes.map(nid => {
          const n = nodeById(targetCity.board, nid);
          const lname = n?.ref && n.ref > 2000 && n.ref < 4000 ? targetCity.board.lands[n.ref - 2001]?.name : '';
          return { at: 'node', id: nid, label: lname || `目標 #${nid}` };
        });
        const abort = () => {
          if (this.board.picking) this.board.picking.resolve(-1);
        };
        this.activeAskAbort = abort;
        const idx = await this.board.startPick(
          `${CITY_NAMES[targetCity.settings.mapId] ?? ''} · ${step.title}`,
          spots,
          step.cancellable,
          false,
        );
        if (this.activeAskAbort === abort) this.activeAskAbort = null;
        this.game = prevGame;
        this.bindBoardForGame(prevGame);
        return idx >= 0 ? step.nodes[idx] : 0;
      }
      default: {
        if ((step as unknown as { t?: string }).t === 'cq-mahjong') {
          return runModalAsk<Answer>(done => {
            this.modal = createCqMahjongModal(g, step as unknown as CqMahjongAsk, ans => {
              done(ans as unknown as Answer);
            });
          });
        }
        return runModalAsk<Answer>(done => {
          const m = createRemakeAskModal(g, step, done) ?? createSpecialRemakeModal(g, step, done);
          if (m) this.modal = m;
          else done(safeAutoAnswer(step));
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // In-Game Turn Dock & Top Status Bar Input / Rendering
  // -------------------------------------------------------------------------
  private openPauseMenu() {
    if (!this.game) return;
    const g = this.game;
    this.pauseModal = createPauseModal({
      canSave: !!this.turnPrompt || !!this.rt,
      autopilot: this.isAutopilotActive(),
      onResume: () => {
        this.pauseModal = null;
      },
      onOpenSave: () => {
        this.pauseModal = createSaveLoadModal(
          'save',
          slot => {
            if (this.rt) g.rtNow = this.rt.now;
            if (writeSaveSlot(slot, g, this.world)) {
              this.showToast(`已成功儲存至 存檔 ${slot}`, 2200);
            }
          },
          () => this.openPauseMenu(),
        );
      },
      onOpenLoad: () => {
        this.pauseModal = createSaveLoadModal(
          'load',
          slot => {
            const loaded = readSaveSlot(slot);
            if (loaded) {
              this.pauseModal = null;
              this.startSession(loaded.game, loaded.world, true);
            }
          },
          () => this.openPauseMenu(),
        );
      },
      onOpenLedger: () => {
        const seaR = this.art?.sea ? this.seaRulesOf(g) : null;
        this.pauseModal = seaR
          ? createSeaInfoModal(g, seaR, () => this.openPauseMenu())
          : createLedgerModal(g, this.world, () => this.openPauseMenu());
      },
      onOpenCollection: () => {
        this.pauseModal = createCollectionModal(
          id => mapNameOf(id),
          () => this.openPauseMenu(),
        );
      },
      onToggleAutopilot: () => {
        const next = !this.isAutopilotActive();
        this.pauseModal = null;
        this.setAutopilot(next, true);
      },
      onOpenOptions: () => {
        this.openSystemSettings(true);
      },
      onReturnTitle: () => {
        this.returnToTitle();
      },
    });
  }

  private openSystemSettings(returnToPause: boolean) {
    const close = () => {
      if (returnToPause) this.openPauseMenu();
      else this.pauseModal = null;
    };
    const curMapId = this.game?.settings.mapId ?? -1;
    const bgmMapId = curMapId === NANJING_MAP && this.art?.sea ? SEA_MAP : curMapId;
    this.pauseModal = createOptionsModal(close, {
      inGame: true,
      mapId: curMapId,
      isTycoon: !!this.world,
      canSurrender: !!this.turnPrompt,
      onChanged: () => this.applyPrefs(),
      onGroundStyleChanged: () => this.board.applyGroundStyle(prefs.groundStyle),
      onAudioSetChanged: () => audio.swapMapBgm(bgmMapId, prefs.jqMusic === 0, prefs.jqQuality === 1),
      onReplayIntro: () => {
        if (!this.game) return;
        const g = this.game;
        this.pauseModal = createMapIntroModal(g.settings.mapId, () => {
          this.pauseModal = null;
          audio.playFanfare(g.settings.mapId, prefs.jqMusic === 0, prefs.jqQuality === 1);
        }, g);
      },
      onSurrender: () => {
        if (this.turnPrompt) {
          this.pauseModal = null;
          this.turnPrompt.resolve({ action: 'surrender' });
        }
      },
      onReturnTitle: () => {
        this.returnToTitle();
      },
    });
  }

  // -------------------------------------------------------------------------
  // Exact Upstream RichMan 4 In-Game Shell:
  // Top Golden Candy Toolbar + Left Map Stage (view-tools + floating GO!) +
  // Right Side Column (HD Panel#0 PlayerPanel + HD Panel#2 Photo Calendar / Minimap)
  // -------------------------------------------------------------------------
  private goButtonRect(): { x: number; y: number; w: number; h: number; scale: number } {
    const scale = 1.42;
    const w = Math.round(72 * scale); // 102
    const h = Math.round(67 * scale); // 95
    const tp = this.turnPrompt;
    let gx = SIDE_X - w - 18;
    let gy = SCREEN_H - h - 18;
    if (tp) {
      const anchor = this.board.actorScreenPos(tp.ask.p);
      if (anchor) {
        // Exact upstream offset (-40, -140) in original px above player, clamped neatly inside map stage
        gx = Math.round(anchor.x - 40 * anchor.zoom);
        gy = Math.round(anchor.y - 138 * anchor.zoom);
      }
    }
    gx = Math.max(12, Math.min(SIDE_X - w - 12, gx));
    gy = Math.max(BAR_H + 62, Math.min(SCREEN_H - h - 14, gy));
    return { x: gx, y: gy, w, h, scale };
  }

  private isToolbarEnabled(idx: number): boolean {
    const g = this.game;
    if (!g) return false;
    const item = TOOLBAR_ITEMS[idx];
    const tp = this.turnPrompt;
    if (!item.turnOnly) return true;
    const noStocksFinale = Boolean(g.settings.mapRules?.noStocks) || Boolean(g.rules?.chipsOnly) || Boolean((g.rules as { finaleDeny?: unknown } | undefined)?.finaleDeny);
    if (this.rt) {
      const me = g.players[this.rtMeSeat];
      if (!me || me.bankrupt) return item.key === 'save';
      if (item.key === 'save') return true;
      if (item.key === 'tool') {
        const ts = me.tools;
        for (let i = 0; i < ts.length; i++) if (ts[i] > 0) return true;
        return false;
      }
      if (item.key === 'card') return me.cards.length > 0;
      if (item.key === 'stock') return !noStocksFinale;
      if (item.key === 'trade') return !noStocksFinale && !!tp && !!(tp.ask as { canTrade?: boolean }).canTrade;
      return true;
    }
    if (!tp) return false;
    const pl = g.players[tp.ask.p];
    if (!pl) return false;
    if (item.key === 'save') return true;
    if (item.key === 'tool') {
      if (!tp.ask.canUseTool) return false;
      const ts = pl.tools;
      for (let i = 0; i < ts.length; i++) if (ts[i] > 0) return true;
      return false;
    }
    if (item.key === 'card') return !!tp.ask.canUseCard && pl.cards.length > 0;
    if (item.key === 'trade') return !noStocksFinale && !!(tp.ask as { canTrade?: boolean }).canTrade;
    if (item.key === 'stock') return !noStocksFinale;
    return true;
  }

  private triggerToolbarAction(idx: number) {
    const g = this.game;
    if (!g) return;
    const item = TOOLBAR_ITEMS[idx];
    const tp = this.turnPrompt;

    switch (item.key) {
      case 'help':
        audio.ui('click');
        this.pauseModal = createControlsHelpModal(() => {
          this.pauseModal = null;
        });
        return;
      case 'system':
        audio.ui('click');
        this.openSystemSettings(false);
        return;
      case 'autopilot':
        audio.ui('click');
        this.setAutopilot(!this.isAutopilotActive(), true);
        return;
      case 'load':
        audio.ui('click');
        this.pauseModal = createSaveLoadModal(
          'load',
          slot => {
            const loaded = readSaveSlot(slot);
            if (loaded) {
              this.pauseModal = null;
              this.startSession(loaded.game, loaded.world, true);
            }
          },
          () => {
            this.pauseModal = null;
          },
        );
        return;
      case 'save':
        if (!tp && !this.rt) {
          audio.ui('error');
          this.showToast('需在玩家回合擲骰前才能存檔', 1600);
          return;
        }
        audio.ui('click');
        this.pauseModal = createSaveLoadModal(
          'save',
          slot => {
            if (this.rt) g.rtNow = this.rt.now;
            if (writeSaveSlot(slot, g, this.world)) {
              this.showToast(`已成功儲存至 存檔 ${slot}`, 2000);
            }
          },
          () => {
            this.pauseModal = null;
          },
        );
        return;
      case 'map': {
        const seaR = this.art?.sea ? this.seaRulesOf(g) : null;
        if (seaR) {
          audio.ui('click');
          const meId = tp ? tp.ask.p : (g.isPlayerId(g.current) ? g.current : 0);
          this.pauseModal = createSeaChartModal(
            g,
            seaR,
            meId,
            !!tp && !this.rt,
            to => {
              if (tp && !this.rt) {
                tp.resolve({ action: 'nav', to } as unknown as TurnAnswer);
              } else if (g.players[meId]) {
                seaR.ship(g.players[meId]).nav = to || undefined;
              }
            },
            (wx, wy) => this.board.panTo(wx, wy, 280),
            () => {
              this.pauseModal = null;
            },
            this.art?.ground.worldSize ?? 4096,
          );
          return;
        }
        this.board.showMinimap = !this.board.showMinimap;
        audio.ui('click');
        return;
      }
      case 'info': {
        audio.ui('click');
        const seaR = this.art?.sea ? this.seaRulesOf(g) : null;
        this.pauseModal = seaR
          ? createSeaInfoModal(g, seaR, () => {
              this.pauseModal = null;
            })
          : createLedgerModal(g, this.world, () => {
              this.pauseModal = null;
            });
        return;
      }
      case 'tool': {
        if (this.rt && !tp) {
          const wait = this.rt.act(this.rtMeSeat, 'tool');
          if (wait === 0) audio.ui('click');
          else {
            audio.ui('error');
            this.showToast(Number.isFinite(wait) ? `${Math.ceil(wait / 1000)} 秒後才能再用卡片或道具` : '目前無法使用道具', 1400);
          }
          return;
        }
        const pl = tp ? g.players[tp.ask.p] : undefined;
        if (tp && pl && tp.ask.canUseTool && pl.tools.some(c => c > 0)) {
          audio.ui('click');
          tp.resolve({ action: 'tool' });
        } else {
          audio.ui('error');
          this.showToast(!pl?.tools.some(c => c > 0) ? '目前背包中沒有道具' : '目前無法使用道具', 1500);
        }
        return;
      }
      case 'card': {
        if (this.rt && !tp) {
          const wait = this.rt.act(this.rtMeSeat, 'card');
          if (wait === 0) audio.ui('click');
          else {
            audio.ui('error');
            this.showToast(Number.isFinite(wait) ? `${Math.ceil(wait / 1000)} 秒後才能再用卡片或道具` : '目前無法使用卡片', 1400);
          }
          return;
        }
        const pl = tp ? g.players[tp.ask.p] : undefined;
        if (tp && pl && tp.ask.canUseCard && pl.cards.length > 0) {
          audio.ui('click');
          tp.resolve({ action: 'card' });
        } else {
          audio.ui('error');
          this.showToast(!pl?.cards.length ? '目前手牌中沒有卡片' : '本回合無法使用卡片', 1500);
        }
        return;
      }
      case 'trade': {
        if (tp && (tp.ask as { canTrade?: boolean }).canTrade) {
          audio.ui('click');
          tp.resolve({ action: 'trade' } as unknown as TurnAnswer);
        } else {
          audio.ui('error');
          this.showToast('目前無法進入黑市交易', 1500);
        }
        return;
      }
      case 'stock':
        if (this.rt && !tp) {
          if (g.settings.mapRules?.noStocks) {
            audio.ui('error');
            this.showToast('本地圖未開放股市交易', 1500);
          } else {
            const wait = this.rt.act(this.rtMeSeat, 'stock');
            if (wait === 0) audio.ui('click');
            else {
              audio.ui('error');
              this.showToast('目前無法進入股市', 1400);
            }
          }
          return;
        }
        if (!tp || g.settings.mapRules?.noStocks) {
          audio.ui('error');
          this.showToast(g.settings.mapRules?.noStocks ? '本地圖未開放股市交易' : '請於自己回合進入股市', 1500);
        } else {
          audio.ui('click');
          tp.resolve({ action: 'stock' });
        }
        return;
    }
  }

  private updateTurnHud() {
    const g = this.game!;
    const autoOn = this.isAutopilotActive();

    // Allow cancelling autopilot mid-game with Cancel button OR tapping the bottom banner
    const autoRect = autoOn ? this.getAutopilotBannerRect() : null;
    if (autoOn && (input.cancel || (autoRect && input.hitTap(autoRect.x, autoRect.y, autoRect.w, autoRect.h)))) {
      if (input.tapped) input.consumeTap();
      audio.ui('click');
      this.setAutopilot(false, true);
      return;
    }

    // START opens System Pause Menu
    if (input.btnPressed(BTN.START)) {
      audio.ui('click');
      this.openPauseMenu();
      return;
    }

    // SELECT toggles Bottom-Right Photo Calendar <-> Minimap!
    if (input.btnPressed(BTN.SELECT) && !(input.btnHeld(BTN.L) && input.btnHeld(BTN.R))) {
      this.board.showMinimap = !this.board.showMinimap;
      audio.ui('click');
      return;
    }

    // Realtime out-of-turn quick shortcuts: △ Tools / □ Cards anytime!
    if (this.rt && !this.turnPrompt) {
      if (input.btnPressed(BTN.TRIANGLE)) {
        this.triggerToolbarAction(7);
        return;
      }
      if (input.btnPressed(BTN.SQUARE)) {
        this.triggerToolbarAction(8);
        return;
      }
    }

    // If peeking another city in Tycoon Mode, Cancel snaps immediately back to the active city
    if (this.tycoonPeekCity !== null && input.cancel) {
      this.restoreTycoonActiveCity();
      audio.ui('click');
      return;
    }

    // Touch hits on Tycoon 5-City Switcher Strip
    if (this.world && !this.board.picking) {
      if (this.tycoonReturnRect && input.hitTap(this.tycoonReturnRect.x, this.tycoonReturnRect.y, this.tycoonReturnRect.w, this.tycoonReturnRect.h)) {
        input.consumeTap();
        this.restoreTycoonActiveCity();
        audio.ui('click');
        return;
      }
      for (const c of this.tycoonCityRects) {
        if (input.hitTap(c.rect.x, c.rect.y, c.rect.w, c.rect.h)) {
          input.consumeTap();
          this.peekTycoonCity(c.idx);
          audio.ui('click');
          return;
        }
      }
    }

    // Touch hits on 112 盛世起航 City/Sea switcher pill + bottom-left 行會任務 & 航海紀要 strips
    if (!this.board.picking) {
      for (const vp of this.voyPillRects) {
        if (input.hitTap(vp.rect.x, vp.rect.y, vp.rect.w, vp.rect.h)) {
          input.consumeTap();
          this.switchVoyageView(vp.sea);
          audio.ui('click');
          return;
        }
      }
      if (this.seaQuestTogRect && input.hitTap(this.seaQuestTogRect.x, this.seaQuestTogRect.y, this.seaQuestTogRect.w, this.seaQuestTogRect.h)) {
        input.consumeTap();
        this.seaQuestFolded = !this.seaQuestFolded;
        if (this.seaQuestFolded) this.seaQuestOpen = false;
        audio.ui('click');
        return;
      }
      if (this.seaQuestMainRect && input.hitTap(this.seaQuestMainRect.x, this.seaQuestMainRect.y, this.seaQuestMainRect.w, this.seaQuestMainRect.h)) {
        input.consumeTap();
        if (this.seaQuestFolded) this.seaQuestFolded = false;
        else {
          this.seaQuestOpen = !this.seaQuestOpen;
          if (this.seaQuestOpen) this.seaLogOpen = false;
        }
        audio.ui('click');
        return;
      }
      if (this.seaLogTogRect && input.hitTap(this.seaLogTogRect.x, this.seaLogTogRect.y, this.seaLogTogRect.w, this.seaLogTogRect.h)) {
        input.consumeTap();
        this.seaLogFolded = !this.seaLogFolded;
        if (this.seaLogFolded) this.seaLogOpen = false;
        audio.ui('click');
        return;
      }
      if (this.seaLogMainRect && input.hitTap(this.seaLogMainRect.x, this.seaLogMainRect.y, this.seaLogMainRect.w, this.seaLogMainRect.h)) {
        input.consumeTap();
        if (this.seaLogFolded) this.seaLogFolded = false;
        else {
          this.seaLogOpen = !this.seaLogOpen;
          if (this.seaLogOpen) this.seaQuestOpen = false;
        }
        audio.ui('click');
        return;
      }
      // Touch hits on 105 大富翁城 牌局記錄 strip
      if (this.casinoLogTogRect && input.hitTap(this.casinoLogTogRect.x, this.casinoLogTogRect.y, this.casinoLogTogRect.w, this.casinoLogTogRect.h)) {
        input.consumeTap();
        this.casinoLogFolded = !this.casinoLogFolded;
        if (this.casinoLogFolded) this.casinoLogOpen = false;
        audio.ui('click');
        return;
      }
      if (this.casinoLogMainRect && input.hitTap(this.casinoLogMainRect.x, this.casinoLogMainRect.y, this.casinoLogMainRect.w, this.casinoLogMainRect.h)) {
        input.consumeTap();
        if (this.casinoLogFolded) this.casinoLogFolded = false;
        else {
          this.casinoLogOpen = !this.casinoLogOpen;
          if (this.casinoLogOpen) this.statusOpen = false;
        }
        audio.ui('click');
        return;
      }
      if (input.tapped && (this.seaQuestOpen || this.seaLogOpen || this.casinoLogOpen)) {
        this.seaQuestOpen = false;
        this.seaLogOpen = false;
        this.casinoLogOpen = false;
      }
    }

    // Touch hits on Realtime Mode rt-rank fold toggle & rt-quick card/tool drawers
    if (this.rt && this.rtRankTogRect && input.hitTap(this.rtRankTogRect.x, this.rtRankTogRect.y, this.rtRankTogRect.w, this.rtRankTogRect.h)) {
      input.consumeTap();
      this.rtRankFolded = !this.rtRankFolded;
      try { localStorage.setItem('rich4.rt.rankFolded', this.rtRankFolded ? '1' : '0'); } catch { /* ignore */ }
      audio.ui('click');
      return;
    }
    if (this.rt && this.rtQuickCardTabRect && input.hitTap(this.rtQuickCardTabRect.x, this.rtQuickCardTabRect.y, this.rtQuickCardTabRect.w, this.rtQuickCardTabRect.h)) {
      input.consumeTap();
      this.rtQuickOpen = this.rtQuickOpen === 'card' ? null : 'card';
      audio.ui('click');
      return;
    }
    if (this.rt && this.rtQuickToolTabRect && input.hitTap(this.rtQuickToolTabRect.x, this.rtQuickToolTabRect.y, this.rtQuickToolTabRect.w, this.rtQuickToolTabRect.h)) {
      input.consumeTap();
      this.rtQuickOpen = this.rtQuickOpen === 'tool' ? null : 'tool';
      audio.ui('click');
      return;
    }
    if (this.rt && this.rtQuickOpen) {
      for (const qi of this.rtQuickItemRects) {
        if (input.hitTap(qi.rect.x, qi.rect.y, qi.rect.w, qi.rect.h)) {
          input.consumeTap();
          this.rtQuickOpen = null;
          if (qi.kind === 'tool' && qi.value === 8 && !this.turnPrompt) {
            audio.ui('error');
            this.showToast('遙控骰子要在擲骰子時用（GO 出來的時候）', 1400);
            return;
          }
          this.rtQuickPick = { kind: qi.kind, value: qi.value, at: host.now() };
          this.triggerToolbarAction(qi.kind === 'card' ? 8 : 7);
          return;
        }
      }
      if (input.cancel || input.tapped) {
        if (input.tapped) input.consumeTap();
        this.rtQuickOpen = null;
        audio.ui('click');
        return;
      }
    }
    // Touch hit on Realtime Pause pill
    if (this.rt && this.rtPauseRect && input.hitTap(this.rtPauseRect.x, this.rtPauseRect.y, this.rtPauseRect.w, this.rtPauseRect.h)) {
      input.consumeTap();
      this.rtPaused = !this.rtPaused;
      if (this.rtPaused && this.game) {
        this.game.rtNow = this.rt.now;
        writeAutoSave(this.game, null);
        this.rtLastAutoSaveDay = this.game.daysElapsed;
        this.rtLastAutoSaveMs = host.now();
      }
      audio.ui('click');
      return;
    }
    // Touch hits on Realtime Mode RtMsgs watch filter pills (看 [faces] 全部, ui/rt-msgs.ts)
    if (this.rt && this.rtWatchRects.length > 0) {
      for (const wr of this.rtWatchRects) {
        if (input.hitTap(wr.rect.x, wr.rect.y, wr.rect.w, wr.rect.h)) {
          input.consumeTap();
          const others = g.players.filter(p => p.id !== this.rtMeSeat);
          if (wr.id < 0) {
            if (this.rtWatched.size === others.length) this.rtWatched.clear();
            else for (const o of others) this.rtWatched.add(o.id);
          } else if (this.rtWatched.has(wr.id)) {
            this.rtWatched.delete(wr.id);
          } else {
            this.rtWatched.add(wr.id);
          }
          audio.ui('click');
          return;
        }
      }
    }
    if (this.rt && this.rtPaused && (input.confirm || input.cancel || input.tapped)) {
      if (input.tapped) input.consumeTap();
      this.rtPaused = false;
      audio.ui('click');
      return;
    }

    // Touch hit on Challenge Mode Monthly Task Pill
    if (this.taskPillRect && input.hitTap(this.taskPillRect.x, this.taskPillRect.y, this.taskPillRect.w, this.taskPillRect.h)) {
      input.consumeTap();
      audio.ui('click');
      this.pauseModal = createMonthTaskDetailModal(g, () => {
        this.pauseModal = null;
      });
      return;
    }

    // Touch hits on Top Golden Candy Toolbar (11 centered HD Panel#1 icons — exact Android 1.4.2 compact spacing!)
    const tbW = 46;
    const tbX0 = Math.round((SIDE_X - tbW * TOOLBAR_ITEMS.length) * 0.5);
    for (let i = 0; i < TOOLBAR_ITEMS.length; i++) {
      if (input.hitTap(tbX0 + i * tbW, 0, tbW, BAR_H)) {
        input.consumeTap();
        this.triggerToolbarAction(i);
        return;
      }
    }

    // Touch hits on Top-Left Yellow Circular Rotate / Zoom buttons (.view-tools: compact 34px circles at cx=25,65,105)
    if (!this.board.picking) {
      if (input.hitTap(6, BAR_H + 6, 38, 38)) {
        input.consumeTap();
        this.board.rotateBy(-1);
        return;
      }
      if (input.hitTap(46, BAR_H + 6, 38, 38)) {
        input.consumeTap();
        this.board.rotateBy(1);
        return;
      }
      if (input.hitTap(86, BAR_H + 6, 38, 38)) {
        input.consumeTap();
        this.board.cycleZoom();
        return;
      }
      // Touch hits on Top-Right Timed Status Strip (.ss)
      const st = this.statusTogRect;
      if (st && input.hitTap(st.x, st.y, st.w, st.h)) {
        input.consumeTap();
        this.statusFolded = !this.statusFolded;
        if (this.statusFolded) this.statusOpen = false;
        audio.ui('click');
        return;
      }
      const sm = this.statusMainRect;
      if (sm && input.hitTap(sm.x, sm.y, sm.w, sm.h)) {
        input.consumeTap();
        this.statusOpen = !this.statusOpen;
        if (this.statusOpen) this.casinoLogOpen = false;
        audio.ui('click');
        return;
      }
      if (this.statusOpen && input.tapped) {
        this.statusOpen = false;
      }
    }

    // Touch hits on Right-Hand PlayerPanel 4 Vertical Tabs (only in full 200x280 layout)
    const shownPlayer = this.shownPanelPlayer();
    if (shownPlayer >= 0 && prefs.layout !== 2) {
      for (let i = 0; i < 4; i++) {
        const ty = Math.round((PP_TAB_MID[i] - 35) * SIDE_SCALE);
        const th = Math.round(70 * SIDE_SCALE);
        if (input.hitTap(SIDE_X + Math.round(170 * SIDE_SCALE), ty, SIDE_W - Math.round(170 * SIDE_SCALE), th)) {
          input.consumeTap();
          this.ppTabs[shownPlayer] = i;
          audio.ui('click');
          return;
        }
      }
    }

    // Touch hit on Right-Bottom SlotMini toggle pill (show/hide background auto-slot over calendar/minimap)
    if (this.slotMiniTogRect && input.hitTap(this.slotMiniTogRect.x, this.slotMiniTogRect.y, this.slotMiniTogRect.w, this.slotMiniTogRect.h)) {
      input.consumeTap();
      this.slotMiniHidden = !this.slotMiniHidden;
      audio.ui('click');
      return;
    }
    if (this.activeSlotMiniId(g) >= 0 && !this.slotMiniHidden && input.hitTap(SIDE_X, CAL_Y, SIDE_W, CAL_H)) {
      input.consumeTap();
      return;
    }

    // Touch hit on Right-Bottom Photo Calendar -> toggle Day / Month view (in 日曆 or 全部 layouts)
    if ((!this.board.showMinimap || prefs.layout === 2) && input.hitTap(SIDE_X, CAL_Y, SIDE_W, CAL_H)) {
      input.consumeTap();
      this.calMonthView = !this.calMonthView;
      audio.ui('click');
      return;
    }

    const tp = this.turnPrompt;
    if (!tp) return;
    const pl = g.players[tp.ask.p];

    // Touch hit on Floating GO! Button (left dice tube cycles count; right GO face rolls!)
    const gr = this.goButtonRect();
    if (tp.ask.fullSpeed && input.hitTap(gr.x - 54, gr.y + 18, 48, 56)) {
      input.consumeTap();
      tp.fullSpeed = !tp.fullSpeed;
      audio.ui('click');
      return;
    }
    if (input.hitTap(gr.x, gr.y, gr.w, gr.h)) {
      input.consumeTap();
      const relX = input.tapX - gr.x;
      if (relX < gr.w * 0.36 && tp.ask.maxDice > 1 && !(tp.ask as { stopped?: boolean }).stopped) {
        tp.diceCount = (tp.diceCount % tp.ask.maxDice) + 1;
        audio.ui('click');
      } else {
        audio.ui('yes');
        tp.resolve({ dice: tp.diceCount, ...(tp.fullSpeed ? { full: true } : {}) });
      }
      return;
    }

    // Quick hardware shortcuts during player's turn!
    if (input.btnPressed(BTN.SQUARE)) {
      this.triggerToolbarAction(8); // 卡片
      return;
    }
    if (input.btnPressed(BTN.TRIANGLE)) {
      this.triggerToolbarAction(7); // 道具
      return;
    }

    // Cancel returns toolbar focus directly back to floating GO!
    if (tp.focusTb >= 0 && input.cancel) {
      tp.focusTb = -1;
      audio.ui('hover');
      return;
    }

    // Left / Right moves between GO (-1) and Top Golden Toolbar icons (0..10)
    if (input.left) {
      if (tp.focusTb < 0) tp.focusTb = TOOLBAR_ITEMS.length - 1;
      else tp.focusTb = tp.focusTb === 0 ? -1 : tp.focusTb - 1;
      audio.ui('hover');
    } else if (input.right) {
      if (tp.focusTb < 0) tp.focusTb = 0;
      else tp.focusTb = tp.focusTb === TOOLBAR_ITEMS.length - 1 ? -1 : tp.focusTb + 1;
      audio.ui('hover');
    }

    // Up / Down adjusts dice count (1..maxDice) on GO!, or cycles PlayerPanel tab if on 1 die!
    if (input.up || input.down) {
      if (tp.focusTb >= 0) {
        tp.focusTb = -1;
        audio.ui('hover');
      } else if (tp.ask.maxDice > 1) {
        const dir = input.up ? 1 : -1;
        tp.diceCount = ((tp.diceCount - 1 + dir + tp.ask.maxDice) % tp.ask.maxDice) + 1;
        audio.ui('hover');
      } else if (tp.ask.fullSpeed) {
        tp.fullSpeed = !tp.fullSpeed;
        audio.ui('hover');
      } else if (shownPlayer >= 0) {
        const dir = input.down ? 1 : -1;
        this.ppTabs[shownPlayer] = (this.ppTabs[shownPlayer] + dir + 4) % 4;
        audio.ui('hover');
      }
    }

    if (input.confirm) {
      if (tp.focusTb >= 0) {
        this.triggerToolbarAction(tp.focusTb);
      } else {
        audio.ui('yes');
        tp.resolve({ dice: tp.diceCount, ...(tp.fullSpeed ? { full: true } : {}) });
      }
      return;
    }
  }

  private shownPanelPlayer(): number {
    const g = this.game;
    if (!g) return -1;
    let who = g.current;
    if (who === g.dollId) {
      who = (g.places as unknown as { dollOwner?: number }).dollOwner ?? -1;
    }
    return g.isPlayerId(who) && g.players[who] ? who : -1;
  }

  private panelTabValues(who: number, tab: number): [string, string, string] {
    const now = host.now();
    if (!this.statusDirty && who === this.panelCacheWho && tab === this.panelCacheTab && now - this.panelCacheAt < 180) {
      return this.panelCacheVals;
    }
    const g = this.game!;
    const p = g.players[who];
    const me = who + 1;
    const boards = g.boards();
    let res: [string, string, string];
    const isChips = Boolean(g.rules?.chipsOnly) || Boolean(this.world?.finale?.active && this.world.view() === this.world.finale.index);
    const isAncientCn = g.settings.mapId === 110 || g.settings.mapId === 111 || g.settings.mapId === 112;
    const fmtHudMoney = (v: number) =>
      isChips
        ? `${fmtComma(Math.trunc(v / FINALE_CHIP))} 籌碼`
        : isAncientCn
          ? `${fmtComma(Math.trunc(v))} 文`
          : money(v);
    if (tab === 0) {
      res = [fmtHudMoney(p.cash), isChips ? '—' : fmtHudMoney(p.bank), fmtHudMoney(g.wealth(p))];
    } else if (tab === 1) {
      let lands = 0;
      let chains = 0;
      let facs = 0;
      for (const b of boards) {
        for (const l of b.lands) {
          if (l.owner === me) {
            lands++;
            if (l.chain) chains++;
          }
        }
        for (const f of b.facilities) {
          if (f.owner === me || f.heldBy === me) {
            lands++;
            if (f.level > 0) facs++;
          }
        }
      }
      res = [String(lands), String(chains), String(facs)];
    } else if (tab === 2) {
      let val = 0;
      let cost = 0;
      let ctrl = 0;
      for (const m of g.markets()) {
        const st = m as unknown as { holdings: { shares: number; avgCost: number }[][]; stocks: { price: number }[] };
        const h = st.holdings[who] ?? [];
        for (let i = 0; i < h.length; i++) {
          const x = h[i];
          val += Math.trunc(x.shares * (st.stocks[i]?.price ?? 0));
          cost += Math.trunc(x.shares * x.avgCost);
        }
      }
      for (const b of boards) {
        for (const co of b.companies) if (co.controller === me) ctrl++;
      }
      res = [money(val), money(cost), String(ctrl)];
    } else {
      res = [String(p.points), money(p.loan), `${p.insurance & 0x7f}${T('天')}`];
    }
    this.panelCacheWho = who;
    this.panelCacheTab = tab;
    this.panelCacheAt = now;
    this.panelCacheVals = res;
    return res;
  }

  private cachedWeather(g: Game): ReturnType<typeof todayWeather> | null {
    if (prefs.weather === 2) return null;
    const dt = g.date;
    const mid = g.settings.mapId;
    const sd = g.settings.seed;
    if (dt !== this.weatherCacheDate || mid !== this.weatherCacheMap || sd !== this.weatherCacheSeed) {
      this.weatherCacheDate = dt;
      this.weatherCacheMap = mid;
      this.weatherCacheSeed = sd;
      this.weatherCacheVal = todayWeather(g);
    }
    return this.weatherCacheVal;
  }

  private renderTopToolbar() {
    // Exact Android 1.4.2 .toolbar: 3-stop golden candy gradient (#fff3c4 -> #ffd25a 55% -> #f5ac2a) + #b86a12 bottom border + soft 7px drop shadow!
    const barInnerH = BAR_H - 3; // 43px golden interior above the 3px brown border
    const midH = Math.round(barInnerH * 0.55); // 24px
    draw.gradRectV(0, 0, SIDE_X, midH, 0xfffff3c4, 0xffffd25a, 6);
    draw.gradRectV(0, midH, SIDE_X, barInnerH - midH, 0xffffd25a, 0xfff5ac2a, 6);
    draw.rect(0, BAR_H - 3, SIDE_X, 3, 0xffb86a12);
    // Feathered Android box-shadow: 0 3px 8px rgba(80, 40, 0, 0.35)
    draw.rect(0, BAR_H, SIDE_X, 2, argb(82, 80, 40, 0));
    draw.rect(0, BAR_H + 2, SIDE_X, 2, argb(44, 80, 40, 0));
    draw.rect(0, BAR_H + 4, SIDE_X, 2, argb(18, 80, 40, 0));
    draw.rect(SIDE_X - 2, 0, 2, SCREEN_H, 0xff3b2266);

    // Exact Android 1.4.2 .toolbar .tb { flex: 0 1 calc(40px * var(--tu)) }: 11 tightly-grouped centered crisp HD icons!
    const tbW = 46;
    const tbX0 = Math.round((SIDE_X - tbW * TOOLBAR_ITEMS.length) * 0.5);
    const tp = this.turnPrompt;
    const autoOn = this.isAutopilotActive();

    // Pass 1: Highlight pills behind any focused/toggled/pressed toolbar item (centered symmetrically inside 0..BAR_H-3)
    let focusedIdx = -1;
    let pressedIdx = -1;
    for (let i = 0; i < TOOLBAR_ITEMS.length; i++) {
      const item = TOOLBAR_ITEMS[i];
      const bx = tbX0 + i * tbW;
      const focused = tp?.focusTb === i;
      const touched = input.touchDown && input.touchX >= bx && input.touchX < bx + tbW && input.touchY >= 0 && input.touchY < BAR_H;
      const activeToggle =
        (item.key === 'map' && this.board.showMinimap) || (item.key === 'autopilot' && autoOn);
      if (focused) focusedIdx = i;
      if (touched) pressedIdx = i;
      if (focused || activeToggle || touched) {
        draw.roundRect(bx + 2, 2, tbW - 4, barInnerH - 4, 9, focused ? 0xfffff468 : argb(165, 255, 248, 175));
      }
    }

    // Pass 2 & 3: Batch enabled icons (0xffffffff) together, then disabled icons (0x73ffffff) -> 2 GXM draws total!
    const disTint = argb(115, 255, 255, 255);
    const barMidY = barInnerH * 0.5;
    for (let pass = 0; pass < 2; pass++) {
      const wantEnabled = pass === 0;
      const tint = wantEnabled ? 0xffffffff : disTint;
      for (let i = 0; i < TOOLBAR_ITEMS.length; i++) {
        if (this.isToolbarEnabled(i) !== wantEnabled) continue;
        const item = TOOLBAR_ITEMS[i];
        const bx = tbX0 + i * tbW;
        const focused = focusedIdx === i;
        const pressed = pressedIdx === i;
        const activeToggle =
          (item.key === 'map' && this.board.showMinimap) || (item.key === 'autopilot' && autoOn);
        const frame = focused || activeToggle || pressed ? i + 12 : i + 1;
        if (!draw.toolbarIcon(frame, bx + tbW * 0.5, barMidY + (pressed ? 1 : 0), tint)) {
          const iw = focused || activeToggle || pressed ? 39 : 36;
          const ih = focused || activeToggle || pressed ? 37 : 35;
          bank.drawSpriteInBox(
            'Panel',
            1,
            frame,
            Math.round(bx + (tbW - iw) * 0.5),
            Math.round((barInnerH - ih) * 0.5 + (pressed ? 1 : 0)),
            iw,
            ih,
            tint,
          );
        }
      }
    }

    // Crisp floating golden label pill ONLY for the focused toolbar button when navigating via D-pad
    if (focusedIdx >= 0) {
      const item = TOOLBAR_ITEMS[focusedIdx];
      const bx = tbX0 + focusedIdx * tbW;
      const tip = item.label;
      const tw = texts.measure(tip, 12, 0) + 18;
      const tx = Math.max(6, Math.min(SIDE_X - tw - 6, Math.round(bx + tbW * 0.5 - tw * 0.5)));
      draw.roundRect(tx, BAR_H + 5, tw, 24, 12, 0xffffffff);
      draw.roundRect(tx + 1.5, BAR_H + 6.5, tw - 3, 21, 10.5, 0xffffe57a);
      draw.textCenter(tip, tx + tw * 0.5, Math.round(BAR_H + 17 - texts.inkMid(12, 0)), 12, 0xff5a2d00, 0);
    }
  }

  private renderViewTools() {
    // 2x supersampled 352x88 combined atlas (4 cells: ccw, cw, zoomIn, zoomOut) -> compact 34px circles in 44x44 quads!
    const tex = draw.skins.viewToolsAtlas;
    if (tex > 0) {
      const qy = BAR_H + 5;
      const cy = BAR_H + 25;
      const pressed = (cx: number) =>
        input.touchDown && Math.hypot(input.touchX - cx, input.touchY - cy) <= 19 ? 2 : 0;
      const zoomCell = this.board.userZoom > 1.15 ? 3 : 2;
      draw.quad(tex, 3, qy + pressed(25), 44, 44, 0, 0, 0.25, 1);
      draw.quad(tex, 43, qy + pressed(65), 44, 44, 0.25, 0, 0.5, 1);
      draw.quad(tex, 83, qy + pressed(105), 44, 44, zoomCell * 0.25, 0, (zoomCell + 1) * 0.25, 1);
    }
  }

  private renderRightColumn() {
    const g = this.game;
    if (!g) return;
    this.board.minimapVisible = false;
    // Backdrop gradient & divider already emitted in renderTopToolbar() to merge into 1 color GXM batch!

    const who = this.shownPanelPlayer();
    const s = SIDE_SCALE;

    // Exact Upstream layout-2 (右側=全部): Compact Panel#0.4 (227x91) + Square Minimap (227x226) + Calendar (227x227) = 544px!
    if (prefs.layout === 2) {
      if (who < 0) {
        if (!bank.drawSprite('Panel', 0, 4, SIDE_X, 0, s)) {
          draw.innerBox(SIDE_X + 4, 4, SIDE_W - 8, COMPACT_PANEL_H - 8, { bg: 0xffe8d8b8, border: 0xff8a5a24 });
        }
        const npcName = NPC_NAMES[g.current - g.npcBase] ?? '特別角色';
        draw.textCenter(npcName, SIDE_X + 100 * s, 28 * s, 20, 0xff241608, 0);
      } else {
        const p = g.players[who];
        const ch = CHARACTERS[p.character];
        if (!bank.drawSprite('Panel', 0, 4, SIDE_X, 0, s)) {
          draw.innerBox(SIDE_X + 4, 4, SIDE_W - 8, COMPACT_PANEL_H - 8, { bg: 0xfff2e4c4, border: 0xffc88a22 });
        }
        // Small rounded portrait (.pp-face.small: orig 8,9 62x62) — true SDF rounded-square clip, ZERO white corners!
        const fx = SIDE_X + Math.round(8 * s);
        const fy = Math.round(9 * s);
        const fsz = Math.round(62 * s);
        draw.roundedPortrait(p.character, fx, fy, fsz, fsz, rgb(ch?.color ?? 0x4b95f5, 255));

        // Compact Name (.pp-cname: orig left 78 w 116 top 6) + thin 4px color bar (.pp-cbar: orig 86,29 106x4)
        const nameCx = SIDE_X + Math.round(136 * s);
        draw.textHalo(g.name(p.id), nameCx, Math.round(5 * s), 15, 0xff1b1208, 0xffffffff, 'center');
        const bx = SIDE_X + Math.round(84 * s);
        const by = Math.round(28 * s);
        const bw = Math.round(106 * s);
        draw.roundRect(bx + 1, by + 1, bw, 5, 2.5, 0xff101010);
        draw.roundRect(bx, by, bw, 5, 2.5, rgb(ch?.color ?? 0xe84848, 255));

        // Cash & Deposit rows (.pp-cl / .pp-cv: orig top 36 & 56)
        const lx = SIDE_X + Math.round(82 * s);
        const rx = SIDE_X + Math.round(191 * s);
        draw.text('現金', lx, Math.round(37 * s), 12, 0xff4a3010, 0);
        draw.textRight(money(p.cash), rx, Math.round(36 * s), 12, 0xff101010, 0, false);
        draw.text('存款', lx, Math.round(57 * s), 12, 0xff4a3010, 0);
        draw.textRight(money(p.bank), rx, Math.round(56 * s), 12, 0xff101010, 0, false);
      }

      // Middle: Full 227x226 live square Minimap!
      this.board.renderSideMinimap({ x: SIDE_X, y: COMPACT_PANEL_H, w: SIDE_W, h: CAL_Y - COMPACT_PANEL_H });
      // Bottom: Full 227x227 Photo Calendar (or SlotMini background auto-slot when active!)
      this.renderPhotoCalendar();
      this.renderSlotMini(host.now());
      return;
    }

    // 1. Top: Classic HD Panel#0 Player Panel (227 x 317 = 200x280 * SIDE_SCALE)
    if (who < 0) {
      // NPC turn panel (Panel#0 frame 5)
      if (!bank.drawSprite('Panel', 0, 5, SIDE_X, 0, s)) {
        draw.innerBox(SIDE_X + 4, 4, SIDE_W - 8, PANEL_H - 8, { bg: 0xffe8d8b8, border: 0xff8a5a24 });
      }
      const npcName = NPC_NAMES[g.current - g.npcBase] ?? '特別角色';
      draw.textCenter(npcName, SIDE_X + 100 * s, 32 * s, 20, 0xff241608, 0);
    } else {
      const p = g.players[who];
      const ch = CHARACTERS[p.character];
      const tab = this.ppTabs[who] ?? 0;
      const seaR = this.art?.sea ? this.seaRulesOf(g) : null;
      const seaPanel = seaR ? getSeaPanelData(seaR, g, p) : null;

      // Always render Panel#0 frame 0 (or Shengshi Sea panel-0..3.png!) as the pixel-locked static base card
      const seaBg = seaPanel ? bank.pic(`maps/remake/maker/sea-ui/panel-${tab}.png`, true) : null;
      if (seaBg) {
        draw.quad(seaBg.id, SIDE_X, 0, Math.round(200 * s), Math.round(280 * s));
        const seaRows = seaPanel!.rows[tab];
        for (let i = 0; i < 3; i++) {
          const ic = bank.pic(seaRows[i].icon, true);
          if (ic) {
            const by = Math.round(PP_BANDS[i] * s);
            draw.quad(ic.id, SIDE_X + Math.round(16 * s), by + Math.round(4 * s), Math.round(34 * s), Math.round(34 * s));
          }
        }
      } else if (!bank.drawSprite('Panel', 0, 0, SIDE_X, 0, s)) {
        draw.innerBox(SIDE_X + 4, 4, SIDE_W - 8, PANEL_H - 8, { bg: 0xfff2e4c4, border: 0xffc88a22 });
      } else if (tab > 0) {
        const ix0 = 11 / 200;
        const ix1 = 56 / 200;
        const idX = SIDE_X + ix0 * 200 * s;
        const idW = (ix1 - ix0) * 200 * s;
        for (let i = 0; i < 3; i++) {
          const [fy0, fy1] = PP_ICON_PATCH_V[i];
          // Tab 3's top band artwork sits 1 screen px higher than frame 0 -> align seamlessly (+1px)!
          const dyOff = tab === 3 && i === 0 ? 1 : 0;
          const idY = fy0 * 280 * s + dyOff;
          const idH = (fy1 - fy0) * 280 * s;
          bank.drawSpriteSubRect('Panel', 0, tab, ix0, fy0, ix1, fy1, idX, idY, idW, idH);
        }
      }
      // Subtle radial jewel-backlight glow on the active right-edge tab (zero rectangular seam on slanted dividers!)
      draw.softGlowCircle(SIDE_X + Math.round(184.5 * s), Math.round(PP_TAB_MID[tab] * s), 16, 0xffffff, 58, true);

      // Portrait box (orig 6, 6, 68x68) — true SDF rounded-square clip, ZERO white corner pixels!
      const fx = SIDE_X + Math.round(6 * s);
      const fy = Math.round(6 * s);
      const fsz = Math.round(68 * s);
      draw.roundedPortrait(p.character, fx, fy, fsz, fsz, rgb(ch?.color ?? 0x4b95f5, 255));

      // Draw ALL PlayerPanel graphic shapes BEFORE text so g_sh_tex binds ONLY ONCE for the entire panel!
      const barX = SIDE_X + Math.round(82 * s);
      const barY = Math.round(54 * s);
      const barW = Math.round(84 * s);
      const barH = Math.round(12 * s);
      const barR = barH * 0.5; // Exact true capsule -> 2x supersampled whitePill!
      draw.roundRect(barX + 1, barY + 1, barW, barH, barR, 0xff101010);
      draw.roundRect(barX, barY, barW, barH, barR, rgb(ch?.color ?? 0xe84848, 255));
      draw.roundRect(barX + 4, barY + 2, barW - 8, 3.6, 1.8, argb(115, 255, 255, 255));

      // Upstream mini ally badge (.pp-ally) & pink autopilot pill (.pp-auto #e2459a)
      if (p.ally > 0 && g.players[p.ally - 1]) {
        const ax = SIDE_X + Math.round(148 * s);
        const ay = Math.round(62 * s);
        const ar = Math.round(12 * s);
        draw.circlePortrait(g.players[p.ally - 1].character, ax + ar, ay + ar, ar, 0xffffffff, 0xffffffff);
      }
      const autoAx = SIDE_X + Math.round(82 * s);
      const autoAy = Math.round(70 * s);
      // Upstream kabukicho.ts:117 & jiqing.ts:100 PlayerPanel status pills (黑幫/計程車/事務/學習班)
      const panelTags: { text: string; bg: number; fg: number }[] = [];
      if (p.autopilot) panelTags.push({ text: '托管中', bg: 0xffe2459a, fg: 0xffffffff });
      const kbR = kbRules(g);
      if (kbR) {
        if ((kbR.s.taxi?.[p.id] ?? 0) > 0) panelTags.push({ text: '計程車', bg: 0xffffd23f, fg: 0xff4a2400 });
        if (kbR.s.gang.holder === p.id) panelTags.push({ text: '黑幫', bg: 0xff281838, fg: 0xffffde68 });
        if ((kbR.s.busy?.[p.id] ?? 0) > 0) panelTags.push({ text: '事務中', bg: 0xffc83058, fg: 0xffffffff });
      }
      const jqR = jqRules(g);
      if (jqR && (jqR.s.study?.[p.id] ?? 0) > 0) {
        panelTags.push({ text: `學習班${jqR.s.study[p.id]}天`, bg: 0xffc82424, fg: 0xfffff2a8 });
      }
      let tagX = autoAx;
      const tagLayout: { x: number; w: number; text: string; fg: number }[] = [];
      for (const tg of panelTags.slice(0, 2)) {
        const tw = Math.min(Math.round(74 * s), Math.max(Math.round(38 * s), texts.measure(T(tg.text), 11, 0, false) + 10));
        draw.roundRect(tagX, autoAy, tw, Math.round(16 * s), Math.round(8 * s), tg.bg);
        tagLayout.push({ x: tagX, w: tw, text: tg.text, fg: tg.fg });
        tagX += tw + 3;
      }

      // Contiguous g_sh_tex text block grouped by tint color:
      // 1) White texts: Name halo + active tab + status tag captions
      const pName = g.name(p.id);
      const namePx = pName.length <= 4 ? 20 : 15;
      // Dead-centered above the color bar (orig [82..166] -> center 124)
      const nameCx = SIDE_X + Math.round(124 * s);
      const nameY = Math.round((namePx === 20 ? 18 : 21) * s);
      draw.textHaloPass(pName, nameCx, nameY, namePx, 0xffffffff, 'center');
      for (const tl of tagLayout) {
        draw.textCenter(T(tl.text), tl.x + tl.w * 0.5, autoAy + 1, 11, tl.fg, 0, false);
      }
      const tabNames = seaPanel ? seaPanel.tabs : PP_TABS;
      const activeTc = tabNames[tab];
      const tabX = SIDE_X + Math.round(184.5 * s);
      const activeTabY = Math.round(PP_TAB_MID[tab] * s);
      draw.textCenter(T(activeTc[0]), tabX, activeTabY - 15, 12, 0xffffffff, 1, false);
      draw.textCenter(T(activeTc[1]), tabX, activeTabY, 12, 0xffffffff, 1, false);

      // 2) Crisp dark-ink texts: Name fg + 3 right-aligned tray values (same tint -> 1 single GXM draw!)
      draw.textFgPass(pName, nameCx, nameY, namePx, 0xff141210, 'center');
      const labels = seaPanel ? seaPanel.rows[tab].map(r => r.label) : PP_ROWS[tab];
      const vals = seaPanel ? seaPanel.rows[tab].map(r => r.value) : this.panelTabValues(who, tab);
      const loanDays = tab === 3 && p.loan > 0 ? Math.max(0, Math.round(serial(p.loanDue) - serial(g.date))) : 0;
      const lx = SIDE_X + Math.round(58 * s);
      // Exact upstream .pp-row right edge (56 + 102 = 158 orig -> clean 6px margin inside tray border!)
      const rx = SIDE_X + Math.round(158 * s);
      for (let i = 0; i < 3; i++) {
        const by = Math.round(PP_BANDS[i] * s);
        const vStr = vals[i];
        const vPx = vStr.length > 9 ? 12 : 15;
        let vCol = 0xff141210;
        if (tab === 3 && i === 1 && p.loan > 0) vCol = 0xffb82020;
        else if (tab === 3 && i === 2 && (p.insurance & 0x7f) > 0) vCol = 0xff146c34;
        draw.textRight(vStr, rx, by + (vPx === 12 ? 20 : 18), vPx, vCol, 0, false);
      }
      const isChipsMode = Boolean(g.rules?.chipsOnly) || Boolean(this.world?.finale?.active && this.world.view() === this.world.finale.index);
      const blindMult = isChipsMode && this.world?.finale?.active ? this.world.finale.blind() : 1;
      if (!g.rules?.noPriceIndex) {
        const piStr = `${T('物價指數')} ${g.priceIndex}${blindMult > 1 ? `・盲注 ×${blindMult}` : ''}`;
        draw.text(piStr, SIDE_X + Math.round(14 * s), Math.round(256 * s), 12, 0xff3c240c, 0, false);
      } else if (blindMult > 1) {
        draw.text(`盲注 ×${blindMult}`, SIDE_X + Math.round(14 * s), Math.round(256 * s), 12, 0xffb82020, 0, false);
      }

      // 3) Crisp slate-navy band labels (higher readability on silver-blue trays)
      let loanLblW = 0;
      for (let i = 0; i < 3; i++) {
        const by = Math.round(PP_BANDS[i] * s);
        const lw = draw.text(labels[i], lx, by + 3, 12, 0xff244256, 0);
        if (i === 1) loanLblW = lw;
      }
      if (loanDays > 0) {
        draw.text(`${loanDays}${T('天')}`, lx + loanLblW + 4, Math.round(PP_BANDS[1] * s) + 3, 12, 0xffb82020, 0, false);
      }

      // 4) High-contrast inactive right-edge vertical tabs (per-tab harmonious tint for green/blue/red/yellow)
      for (let i = 0; i < 4; i++) {
        if (i === tab) continue;
        const tc = tabNames[i];
        const ty = Math.round(PP_TAB_MID[i] * s);
        const col = PP_TAB_INACTIVE_COL[i];
        draw.textCenter(T(tc[0]), tabX, ty - 15, 12, col, 0, false);
        draw.textCenter(T(tc[1]), tabX, ty, 12, col, 0, false);
      }
    }

    // 2. Bottom: Photo Calendar (HD Panel#2) OR Square Minimap (227 x 227), overlaid by SlotMini when background auto-slot runs!
    if (this.board.showMinimap) {
      this.board.renderSideMinimap();
    } else {
      this.renderPhotoCalendar();
    }
    this.renderSlotMini(host.now());
  }

  private warmSlotMiniArt() {
    bank.warmSprite('Data', 397, false);
    bank.warmSprite('Data', 396, false);
    bank.warmSprite('Data', 409, false);
    for (let k = 0; k <= 8; k++) bank.pic(`maps/remake/casino/lux/sym-${k}.png`, false);
    for (const cid of Object.values(Slot5.SYMBOL_CHAR)) bank.pic(`maps/remake/faces/${cid}-0.png`, false);
  }

  private activeSlotMiniId(g: Game): number {
    const cur = g.players[g.current]?.id;
    if (cur !== undefined && this.slotMiniRuns.has(cur) && g.players[cur]?.human) return cur;
    for (const [id] of this.slotMiniRuns) {
      if (g.players[id]?.human) return id;
    }
    return -1;
  }

  private feedSlotMini(g: Game, p: number, spins: SlotSpinShow[], run: SlotRun, stopped: string) {
    if (!g.players[p]?.human) return;
    this.warmSlotMiniArt();
    const now = host.now();
    const fallbackGrid = [[3, 4, 5], [6, 7, 8], [2, 3, 4], [5, 6, 7], [8, 3, 4]];
    const entry = this.slotMiniRuns.get(p) ?? {
      run: { ...run },
      grid: spins[0]?.grid ? spins[0].grid.map(c => c.slice()) : fallbackGrid,
      queue: [],
      qIdx: 0,
      qNextAt: now,
      batchSumText: '',
      batchFlashed: false,
      deleteAfterQueue: false,
      flash: '',
      flashUntil: 0,
    };
    entry.run = { ...run };
    if (stopped && spins.length === 0) {
      this.slotMiniRuns.delete(p);
      return;
    }
    const isChips = Boolean(g.rules?.chipsOnly) || Boolean(this.world?.finale?.active && this.world.view() === this.world.finale.index);
    const fmtSm = (v: number) => (isChips ? `${fmtComma(Math.trunc(v / FINALE_CHIP))}籌碼` : money(v));
    const q: { grid: number[][]; win: number; flash: string }[] = [];
    let sumWin = 0;
    for (const sp of spins) {
      const wv = Number(sp.win ?? 0);
      sumWin += wv;
      const fl = sp.jackpot
        ? '頭獎！'
        : sp.grand
          ? 'GRAND！'
          : sp.scatterFrees
            ? '免費遊戲！'
            : sp.hold
              ? '聚寶盆！'
              : sp.chest
                ? '寶箱！'
                : sp.wheel
                  ? '福神轉盤！'
                  : sp.wildReels && sp.wildReels.length > 0
                    ? '財神降臨！'
                    : wv > 0
                      ? `+${fmtSm(wv)}`
                      : '';
      q.push({ grid: sp.grid ? sp.grid.map(c => c.slice()) : entry.grid, win: wv, flash: fl });
    }
    entry.queue = q;
    entry.qIdx = 0;
    entry.qNextAt = now;
    entry.batchSumText = sumWin > 0 ? `+${fmtSm(sumWin)}` : '';
    entry.batchFlashed = false;
    entry.deleteAfterQueue = !!stopped;
    this.slotMiniRuns.set(p, entry);
  }

  private drawSlotMiniSym(sym: number, x: number, y: number, w: number, h: number) {
    if (sym === Slot5.WILD) {
      bank.drawSpriteInBox('Data', 397, 0, x + 2, y + 2, w - 4, h - 4);
      return;
    }
    if (sym === Slot5.COIN) {
      bank.drawSpriteInBox('Data', 396, 0, x + 2, y + 2, w - 4, h - 4);
      return;
    }
    if (sym === Slot5.BONUS) {
      bank.drawSpriteInBox('Data', 409, 0, x + 2, y + 2, w - 4, h - 4);
      return;
    }
    const cid = Slot5.SYMBOL_CHAR[sym];
    if (cid !== undefined) {
      bank.drawPicInBox(`maps/remake/faces/${cid}-0.png`, x + 2, y + 2, w - 4, h - 4, 'contain');
      return;
    }
    bank.drawPicInBox(`maps/remake/casino/lux/sym-${Math.min(8, Math.max(0, sym))}.png`, x + 2, y + 2, w - 4, h - 4, 'contain');
  }

  /** Renders Android 1.4.2 SlotMini (casino-square.ts:478-544) directly over bottom-right Calendar/Minimap without blocking dice rolls! */
  private renderSlotMini(nowMs: number) {
    const g = this.game;
    this.slotMiniTogRect = null;
    if (!g) return;
    const pid = this.activeSlotMiniId(g);
    if (pid < 0) return;
    const st = this.slotMiniRuns.get(pid);
    if (!st) return;

    // Advance queued background spins every 420ms cleanly inside frame loop (playing final batch before delete + showing batch summary win flash!)
    if (st.queue.length > 0 && nowMs >= st.qNextAt) {
      if (st.qIdx < st.queue.length) {
        const cur = st.queue[st.qIdx++];
        st.grid = cur.grid;
        if (cur.flash) {
          st.flash = cur.flash;
          st.flashUntil = nowMs + 900;
        }
        st.qNextAt = nowMs + 420;
      } else if (!st.batchFlashed) {
        st.batchFlashed = true;
        if (st.batchSumText) {
          st.flash = st.batchSumText;
          st.flashUntil = nowMs + 1100;
        }
        st.qNextAt = nowMs + 1150;
      } else if (st.deleteAfterQueue) {
        this.slotMiniRuns.delete(pid);
        return;
      }
    }

    // If user temporarily minimized SlotMini to peek calendar/minimap, render sleek restore pill at bottom-right!
    if (this.slotMiniHidden) {
      const pw = 128;
      const ph = 26;
      const px = SIDE_X + SIDE_W - pw - 6;
      const py = SCREEN_H - ph - 6;
      draw.roundRectGradV(px, py, pw, ph, 13, 0xff9a1828, 0xff4a0a18);
      draw.strokeRoundRect(px, py, pw, ph, 13, 1.8, 0xffffd85a);
      const leftTxt = st.run.left < 0 ? '∞' : `剩${st.run.left}局`;
      draw.textCenter(T(`拉霸中 · ${leftTxt}`), px + pw * 0.5, py + 5, 11, 0xfffff0a8, 1, false);
      this.slotMiniTogRect = { x: px, y: py, w: pw, h: ph };
      return;
    }

    // Full 219x219 Crimson-Gold SlotMini Cabinet Panel over (SIDE_X, CAL_Y, SIDE_W, CAL_H)
    const x = SIDE_X + 4;
    const y = CAL_Y + 4;
    const w = SIDE_W - 8; // 219
    const h = CAL_H - 8; // 219
    draw.roundRectGradV(x, y, w, h, 14, 0xff5a0e22, 0xff1c0612);
    draw.strokeRoundRect(x, y, w, h, 14, 2.5, 0xfff1cf73);

    // Top bar: 拉霸中 badge + remaining spins + 日曆 toggle chip
    draw.roundRectGradV(x + 6, y + 6, 56, 22, 9, 0xffe82838, 0xff9a101c);
    draw.strokeRoundRect(x + 6, y + 6, 56, 22, 9, 1.2, 0xffffe894);
    draw.textCenter(T('拉霸中'), x + 34, y + 9, 12, 0xfffff8d0, 1, false);
    const leftLbl = st.run.left < 0 ? '∞ 局' : `剩 ${st.run.left} 局`;
    draw.textCenter(T(leftLbl), x + 114, y + 9, 13, 0xffffe680, 1, false);
    const togW = 44;
    const togH = 22;
    const togX = x + w - togW - 6;
    const togY = y + 6;
    draw.roundRect(togX, togY, togW, togH, 9, argb(190, 28, 18, 42));
    draw.strokeRoundRect(togX, togY, togW, togH, 9, 1.2, 0xffc8a860);
    draw.textCenter(T(this.board.showMinimap ? '地圖' : '日曆'), togX + togW * 0.5, togY + 4, 11, 0xffe8dcc0, 0, false);
    this.slotMiniTogRect = { x: togX, y: togY, w: togW, h: togH };

    // Center 5x3 Live Symbol Grid (x+7, y+34, 205x132)
    const gx = x + 7;
    const gy = y + 34;
    const gw = w - 14; // 205
    const gh = 132;
    draw.roundRect(gx, gy, gw, gh, 10, 0xff160810);
    draw.strokeRoundRect(gx, gy, gw, gh, 10, 1.8, 0xffd8aa44);
    const colW = (gw - 8) / 5;
    const rowH = (gh - 8) / 3;
    for (let c = 0; c < 5; c++) {
      const cx = gx + 4 + c * colW;
      draw.roundRect(cx + 1, gy + 4, colW - 2, gh - 8, 5, argb(180, 40, 16, 28));
      const col = st.grid[c] ?? [3, 4, 5];
      for (let r = 0; r < 3; r++) {
        const cy = gy + 4 + r * rowH;
        this.drawSlotMiniSym(col[r] ?? 3, cx + 1, cy + 1, colW - 2, rowH - 2);
      }
    }

    // Animated golden diagonal glint sweep every 2.6s (exact casino-square.css sqm-glint, algebraically clipped = 0 stencil passes!)
    const glintU = (nowMs % 2600) / 2600;
    if (glintU < 0.45) {
      const p = glintU / 0.45;
      const sx = gx - 40 + p * (gw + 80);
      drawClippedGlint(sx, gy, gh, gx + 2, gy + 2, gx + gw - 2, gy + gh - 2, argb(56, 255, 240, 190));
    }

    // Center Flash Pill on Win / Bonus
    if (st.flash && nowMs < st.flashUntil) {
      const fw = Math.min(gw - 12, Math.max(96, texts.measure(T(st.flash), 16, 1, false) + 24));
      const fh = 32;
      const fx = gx + (gw - fw) * 0.5;
      const fy = gy + (gh - fh) * 0.5;
      draw.roundRectGradV(fx, fy, fw, fh, 12, 0xffffe66a, 0xffe88818);
      draw.strokeRoundRect(fx, fy, fw, fh, 12, 2, 0xffffffff);
      draw.textCenter(T(st.flash), gx + gw * 0.5, fy + 6, 16, 0xff5a1600, 0, false);
    }

    // Bottom Stats Bar: 每局 $X + 輸贏 +$Y / -$Y + 已轉 N 局
    const isChips = Boolean(g.rules?.chipsOnly) || Boolean(this.world?.finale?.active && this.world.view() === this.world.finale.index);
    const fmtSm = (v: number) => (isChips ? `${fmtComma(Math.trunc(v / FINALE_CHIP))}籌碼` : money(v));
    const by = y + 172;
    const net = st.run.won - st.run.paid;
    draw.roundRect(x + 7, by, w - 14, 41, 9, argb(190, 22, 8, 16));
    draw.text(T(`每局 ${fmtSm(st.run.stake)}`), x + 13, by + 4, 11, 0xfff0dfa8, 0, false);
    const netStr = `${net >= 0 ? '+' : '-'}${fmtSm(Math.abs(net))}`;
    draw.textRight(T(netStr), x + w - 13, by + 3, 12, net >= 0 ? 0xff58ff88 : 0xffff6c64, 1, false);
    draw.textCenter(T(`已轉 ${st.run.spins} 局 · 贏 ${fmtSm(st.run.won)}`), x + w * 0.5, by + 22, 10, 0xffcbb68a, 0, false);
  }

  private renderPhotoCalendar() {
    // Sync calendar with peeked Tycoon city when viewing another city so calendar weather ALWAYS matches board weather!
    const g = (this.world && this.tycoonPeekCity !== null ? this.world.cities[this.tycoonPeekCity] : null) ?? this.game!;
    const d = g.date;
    // Upstream jiqing.ts:108-115: Map 107 (激情歲月) calendar displays year from 1966 & matching 1966 weekday!
    const isJqCal = !!jqRules(g);
    const y = isJqCal ? year(d) - year(g.settings.startDate) + 1966 : year(d);
    const m = month(d);
    const dom = day(d);
    const wd = isJqCal ? utcWeekday(y, m, dom) : weekday(d);
    const isSun = wd === 0;
    const s = SIDE_SCALE;
    const seasonIdx = CAL_SEASON[Math.max(0, Math.min(11, m - 1))];
    const frame = (this.calMonthView ? 4 : 0) + seasonIdx;

    // Upstream side.ts:tearOff() & theme-jq.css:140-160: Map 107 激情歲月 1970s red-header tear-off desk calendar!
    if (isJqCal) {
      const cx = SIDE_X + 6;
      const cy = CAL_Y + 4;
      const cw = SIDE_W - 12;
      const ch = CAL_H - 10;
      const headH = Math.round(46 * s);
      // Stacked paper edge shadow beneath tear-off pad
      draw.roundRect(cx, cy + 5, cw, ch, 4, argb(105, 0, 0, 0));
      draw.roundRect(cx, cy + 3, cw, ch, 4, 0xffe5d6b5);
      draw.roundRect(cx, cy + 1.5, cw, ch, 4, 0xfffbf3e2);
      draw.roundRect(cx, cy, cw, ch, 4, 0xfffffaf0);
      // Subtle vintage paper horizontal grain lines
      for (let ly = cy + headH + 6; ly < cy + ch - 4; ly += 6) {
        draw.rect(cx + 2, ly, cw - 4, 1.5, 0xfff8efe0);
      }
      // Red header block (#d7141a -> #a50f15) + top dark binding ring holes
      draw.roundRectGradV(cx, cy, cw, headH, 3, 0xffd7141a, 0xffa50f15);
      for (let rx = cx + 16; rx < cx + cw - 12; rx += 22) {
        draw.circle(rx, cy + 7.5, 3.3, 0xff3a2420);
      }
      const CN_MONTH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
      draw.text(String(y), cx + 12, cy + headH - 28, 22, 0xffffe58a, 1, false);
      draw.textRight(`${CN_MONTH[m] ?? m}月`, cx + cw - 12, cy + headH - 28, 22, 0xffffe58a, 1);

      const wx = this.cachedWeather(g);
      if (!this.calMonthView) {
        const dayCol = isSun ? 0xffd7141a : 0xff1b1b1b;
        draw.textCenter(String(dom), cx + cw * 0.5, cy + headH + 10, 64, dayCol, 0, false);
        draw.text(T(CAL_WEEKDAYS[wd]), cx + 12, cy + ch - 32, 20, dayCol, 0, false);
        if (wx) {
          const wTex = draw.skins.weather[wx.kind];
          const wSz = 40;
          const wCx = cx + cw - 34;
          const wY = cy + ch - 62;
          if (wTex > 0) draw.quad(wTex, Math.round(wCx - wSz * 0.5), wY, wSz, wSz);
          const wLbl = T(WEATHER_NAME[wx.kind]);
          const pw = Math.max(36, texts.measure(wLbl, 11, 0, false) + 12);
          draw.roundRect(wCx - pw * 0.5, wY + wSz - 2, pw, 17, 7, 0xffb3131b);
          draw.roundRect(wCx - pw * 0.5 + 1.2, wY + wSz - 0.8, pw - 2.4, 14.6, 6, 0xfffff8ea);
          draw.textCenter(wLbl, wCx, wY + wSz, 11, 0xffb3131b, 0, false);
        }
      } else {
        // 1970s tear-off month grid (.tc-grid)
        const first = utcWeekday(y, m, 1);
        const days = utcDaysInMonth(y, m);
        const gx0 = cx + 10;
        const gy0 = cy + headH + 8;
        const colW = (cw - 20) / 7;
        const rowH = 21;
        const HDR = ['日', '一', '二', '三', '四', '五', '六'];
        for (let hi = 0; hi < 7; hi++) {
          draw.textCenter(HDR[hi], gx0 + (hi + 0.5) * colW, gy0, 12, hi === 0 ? 0xffd7141a : 0xff5a3a20, 0, false);
        }
        for (let i = 1; i <= days; i++) {
          const cell = first + i - 1;
          const c = cell % 7;
          const r = Math.floor(cell / 7);
          const tx = gx0 + (c + 0.5) * colW;
          const ty = gy0 + 20 + r * rowH;
          if (i === dom) {
            draw.strokeRoundRect(tx - colW * 0.44, ty - 1, colW * 0.88, 17, 3, 1.5, 0xffd7141a);
          }
          draw.textCenter(String(i), tx, ty, 12, c === 0 ? 0xffd7141a : 0xff2a1406, 0, false);
        }
      }
      return;
    }

    if (!bank.drawSprite('Panel', 2, frame, SIDE_X, CAL_Y, s)) {
      draw.innerBox(SIDE_X + 4, CAL_Y + 4, SIDE_W - 8, CAL_H - 8, { bg: 0xfff8f2e0, border: 0xffd09234 });
    }

    // Today's weather (upstream side.ts:182-183 & style.css .cal-wx; hidden when 天氣=關)
    const wx = this.cachedWeather(g);
    const yStr = String(y);
    const mStr = `${m}${T('月')}`;
    const yX = SIDE_X + Math.round(134 * s);
    const yY = CAL_Y + Math.round(5 * s);
    const mX = SIDE_X + Math.round(62 * s);
    const mY = CAL_Y + Math.round(35 * s);

    if (!this.calMonthView) {
      // Pass 1: ALL graphics (Sun/Moon icons + weather glow + 96x96 weather icon + 2x SDF pill backdrop)
      bank.drawSprite('Panel', 2, 8, SIDE_X + Math.round(22 * s), CAL_Y + Math.round(20 * s), s);
      bank.drawSprite('Panel', 2, 11, SIDE_X + Math.round(52 * s), CAL_Y + Math.round(21 * s), s);

      let wLbl = '';
      let wCx = 0;
      let py = 0;
      if (wx) {
        const wTex = draw.skins.weather[wx.kind];
        const wSz = Math.round(50 * s);
        wCx = SIDE_X + Math.round(158 * s);
        const wY = CAL_Y + Math.round(56 * s);
        draw.softGlowCircle(wCx, wY + wSz * 0.5, wSz * 0.62, 0xffffff, 235);
        if (wTex > 0) draw.quad(wTex, Math.round(wCx - wSz * 0.5), wY, wSz, wSz);
        wLbl = T(WEATHER_NAME[wx.kind]);
        const pw = Math.max(40, texts.measure(wLbl, 12, 0, false) + 16);
        py = wY + wSz - 4;
        draw.roundRect(wCx - pw * 0.5, py, pw, 18, 9, 0xff2a1d10);
        draw.roundRect(wCx - pw * 0.5 + 1.5, py + 1.5, pw - 3, 15, 7.5, argb(232, 255, 255, 255));
      }

      // Pass 2: ALL Calendar 8-way white halos in ONE single GXM draw call (exact Android .cal-year / .cal-month / .cal-wd / .cal-day!)
      const wStr = T(CAL_WEEKDAYS[wd]);
      const wdX = SIDE_X + Math.round(13 * s);
      const dayCx = SIDE_X + Math.round(66 * s);
      const dayCy = CAL_Y + Math.round(67 * s);
      const domStr = String(dom);
      draw.textHaloPass(yStr, yX, yY, 20, 0xffffffff, 'left', false, 1.35);
      draw.textHaloPass(mStr, mX, mY, 20, 0xffffffff, 'center', false, 1.35);
      for (let i = 0; i < wStr.length; i++) {
        draw.textHaloPass(wStr[i], wdX, CAL_Y + Math.round((56 + i * 17) * s), 15, 0xffffffff, 'center', false, 1.25);
      }
      draw.textHaloPass(domStr, dayCx, dayCy, 44, 0xffffffff, 'center', false, 1.65);

      // Pass 3: ALL Calendar ink foregrounds in 1-2 GXM draw calls
      const wCol = isSun ? 0xffe01010 : 0xff101010;
      draw.textFgPass(yStr, yX, yY, 20, 0xff101010, 'left', false);
      draw.textFgPass(mStr, mX, mY, 20, 0xff101010, 'center', false);
      for (let i = 0; i < wStr.length; i++) {
        draw.textFgPass(wStr[i], wdX, CAL_Y + Math.round((56 + i * 17) * s), 15, wCol, 'center', false);
      }
      draw.textFgPass(domStr, dayCx, dayCy, 44, wCol, 'center', false);
      if (wLbl) {
        draw.textCenter(wLbl, wCx, py + 1, 12, 0xff2a1d10, 0, false);
      }
    } else {
      // Sun & Moon view-mode icons in Month View (active Moon f10 + inactive Sun f9)
      bank.drawSprite('Panel', 2, 9, SIDE_X + Math.round(22 * s), CAL_Y + Math.round(20 * s), s);
      bank.drawSprite('Panel', 2, 10, SIDE_X + Math.round(52 * s), CAL_Y + Math.round(21 * s), s);
      // Compact weather pill in Month View top-right (.cal-wx.month)
      let wLbl = '';
      let wLblCx = 0;
      let wLblY = 0;
      if (wx) {
        const wTex = draw.skins.weather[wx.kind];
        const wSz = Math.round(32 * s);
        const wX = SIDE_X + Math.round(126 * s);
        const wY = CAL_Y + Math.round(28 * s);
        draw.softGlowCircle(wX + wSz * 0.5, wY + wSz * 0.5, wSz * 0.52, 0xffffff, 210);
        if (wTex > 0) draw.quad(wTex, wX, wY, wSz, wSz);
        wLbl = T(WEATHER_NAME[wx.kind]);
        const pw = Math.max(32, texts.measure(wLbl, 12, 0, false) + 12);
        draw.roundRect(wX + wSz - 4, wY + 8, pw, 17, 8.5, 0xff2a1d10);
        draw.roundRect(wX + wSz - 2.5, wY + 9.5, pw - 3, 14, 7, argb(232, 255, 255, 255));
        wLblCx = wX + wSz - 4 + pw * 0.5;
        wLblY = wY + 9;
      }
      // Month grid matching side.ts:171-175 (batched graphics + halos + ink!)
      const first = weekday(pack(y, m, 1));
      const days = daysInMonth(y, m);
      const domCell = first + dom - 1;
      const domCx = SIDE_X + Math.round((30 + 23 * (domCell % 7)) * s);
      const domCy = CAL_Y + Math.round((96 + 15 * Math.floor(domCell / 7)) * s);
      draw.circle(domCx, domCy + 7, 9, 0xffe83838);

      // Halos pass
      draw.textHaloPass(yStr, yX, yY, 15, 0xffffffff, 'left', false);
      draw.textHaloPass(mStr, mX, mY, 15, 0xffffffff, 'center', false);
      for (let i = 1; i <= days; i++) {
        if (i === dom) continue;
        const cell = first + i - 1;
        const cx = SIDE_X + Math.round((30 + 23 * (cell % 7)) * s);
        const cy = CAL_Y + Math.round((96 + 15 * Math.floor(cell / 7)) * s);
        draw.textHaloPass(String(i), cx, cy, 12, 0xd8ffffff, 'center', false);
      }
      // Ink passes grouped by color
      draw.textCenter(String(dom), domCx, domCy, 12, 0xffffffff, 0, false);
      draw.textFgPass(yStr, yX, yY, 15, 0xff101010, 'left', false);
      draw.textFgPass(mStr, mX, mY, 15, 0xff101010, 'center', false);
      for (let i = 1; i <= days; i++) {
        if (i === dom) continue;
        const cell = first + i - 1;
        if (cell % 7 === 0) continue;
        const cx = SIDE_X + Math.round((30 + 23 * (cell % 7)) * s);
        const cy = CAL_Y + Math.round((96 + 15 * Math.floor(cell / 7)) * s);
        draw.textFgPass(String(i), cx, cy, 12, 0xff14100c, 'center', false);
      }
      for (let i = 1; i <= days; i++) {
        if (i === dom) continue;
        const cell = first + i - 1;
        if (cell % 7 !== 0) continue;
        const cx = SIDE_X + Math.round((30 + 23 * (cell % 7)) * s);
        const cy = CAL_Y + Math.round((96 + 15 * Math.floor(cell / 7)) * s);
        draw.textFgPass(String(i), cx, cy, 12, 0xffe01010, 'center', false);
      }
      if (wLbl) {
        draw.textCenter(wLbl, wLblCx, wLblY, 12, 0xff2a1d10, 0, false);
      }
    }
  }

  private renderFloatingGoButton(nowMs: number) {
    const tp = this.turnPrompt;
    // Upstream hides GO! while talking, paused, modal open, peeking another city, or camera gliding to player
    if (!tp || !this.game || this.rtPaused || this.modal || this.pauseModal || this.board.speech || this.board.picking || this.board.isGliding || this.tycoonPeekCity !== null) return;
    const pl = this.game.players[tp.ask.p];
    if (!pl) return;

    const gr = this.goButtonRect();
    const blink = (Math.floor(nowMs / 500) & 1) === 1;
    const stopped = !!(tp.ask as { stopped?: boolean }).stopped;
    const turtle = !!(tp.ask as { turtle?: boolean }).turtle;
    const state = turtle ? 4 : stopped ? 2 : 0;

    // Classic HD Panel#7 GO! button face (72x67 * scale, pinned in VRAM) — never flash a green candy button!
    if (!bank.drawSprite('Panel', 7, state + (blink ? 1 : 0), gr.x, gr.y, gr.scale)) {
      return;
    }
    // Dice tube slots (Panel#7 frames 6..11) at exact SLOTS[vehicle] coords
    const veh = pl.traffic & 3;
    const slots = GO_SLOTS[veh] ?? GO_SLOTS[0];
    slots.forEach(([sx, sy], i) => {
      const lit = i <= tp.diceCount - 1 && !stopped;
      const fr = (lit ? 7 : 6) + 2 * i;
      bank.drawSprite('Panel', 7, fr, gr.x + (sx + (lit ? 0 : 1)) * gr.scale, gr.y + sy * gr.scale, gr.scale);
    });

    // Crisp official PS Vita confirm button icon tucked neatly at bottom-right of GO! when focused
    if (tp.focusTb < 0) {
      draw.circle(gr.x + gr.w - 11, gr.y + gr.h - 9, 13.5, argb(105, 0, 0, 0));
      draw.vitaIcon(input.confirmIcon, gr.x + gr.w - 23, gr.y + gr.h - 23, 24);
    }

    // Shengshi 全速前進 toggle beside GO!
    if (tp.ask.fullSpeed) {
      draw.candyButton(gr.x - 54, gr.y + 18, 48, 56, tp.fullSpeed ? '全速' : '一般', tp.fullSpeed ? 'gold' : 'ghost', {
        px: 12,
      });
    }
  }

  /** Upstream Top-Right Timed Status Strip (.ss, status-strip.ts + status-strip.css). Returns bottom Y when shown. */
  private renderStatusStrip(nowMs: number, topY = BAR_H + 8): number {
    this.statusTogRect = null;
    this.statusMainRect = null;
    if (!this.game || this.board.picking) return topY - 4;

    let items = this.statusItems;
    if (this.statusDirty || nowMs >= this.statusNextMs) {
      this.statusDirty = false;
      this.statusNextMs = nowMs + 250;
      try {
        items = timedStatuses(this.game, this.statusMemo);
      } catch {
        items = [];
      }
      this.statusItems = items;
    }
    if (!items.length) {
      this.statusOpen = false;
      return topY - 4;
    }

    if (this.statusIdx >= items.length) this.statusIdx = 0;
    if (!this.statusFolded && !this.statusOpen && items.length > 1) {
      if (this.statusRotMs === 0) this.statusRotMs = nowMs;
      else if (nowMs - this.statusRotMs >= 2500) {
        this.statusRotMs = nowMs;
        this.statusIdx = (this.statusIdx + 1) % items.length;
      }
    }

    const ry = topY;
    const h = 26;
    const rightX = SIDE_X - 6;

    if (this.statusFolded) {
      // Folded capsule: crisp vector ◀ triangle tab matching status-strip.css:19-21 (zero missing-glyph risk!)
      const fw = 28;
      const fx = rightX - fw;
      draw.roundRect(fx, ry, fw, h, 13, argb(215, 255, 255, 255));
      draw.roundRect(fx + 1.5, ry + 1.5, fw - 3, h - 3, 11.5, argb(200, 8, 16, 48));
      const tcx = fx + fw * 0.5;
      const tcy = ry + h * 0.5;
      draw.triIcon(tcx, tcy, 8.5, 'left', 0xffffe14a);
      this.statusTogRect = { x: fx, y: ry, w: fw, h };
      return ry + h;
    }

    const cur = items[this.statusIdx];
    const mainTxt = T(cur.text);
    const leftTxt = `${T('還剩')}${cur.left}${T(cur.unit)}`;
    const cntTxt = items.length > 1 ? `${this.statusIdx + 1}/${items.length}` : '';

    const mainTw = texts.measure(mainTxt, 12, 0, false);
    const leftTw = texts.measure(leftTxt, 12, 0, false);
    const cntTw = cntTxt ? texts.measure(cntTxt, 12, 0, false) + 6 : 0;
    const togW = 22;
    const maxPillW = this.rt ? 260 : 286;
    const pillW = Math.min(maxPillW, togW + 26 + mainTw + 8 + leftTw + cntTw + 14);
    const px = rightX - pillW;

    // Crisp 1.5px white rim + dark navy translucent body (rgba(8,16,48,.72))
    draw.roundRect(px, ry + 2, pillW, h, 13, argb(76, 0, 0, 0));
    draw.roundRect(px, ry, pillW, h, 13, argb(210, 255, 255, 255));
    draw.roundRect(px + 1.5, ry + 1.5, pillW - 3, h - 3, 11.5, argb(190, 8, 16, 48));
    // Left fold toggle zone: crisp vector ▶ triangle (zero missing-glyph tofu!)
    draw.rect(px + togW, ry + 4, 1, h - 8, argb(90, 255, 255, 255));
    const tcx = px + togW * 0.5 + 0.5;
    const tcy = ry + h * 0.5;
    draw.triIcon(tcx, tcy, 8.5, 'right', 0xffffe14a);

    // Circular player portrait or status dot
    const pl = cur.p !== undefined ? this.game.players[cur.p] : undefined;
    const iconCx = px + togW + 13;
    const iconCy = ry + h * 0.5;
    if (pl) {
      const ch = CHARACTERS[pl.character];
      draw.circlePortrait(pl.character, iconCx, iconCy, 9.5, rgb(ch?.color ?? 0xffe14a, 255), 0xffffffff);
    } else {
      draw.circle(iconCx, iconCy, 5, 0xffffe14a);
    }

    const txtX = px + togW + 26;
    const maxMainW = Math.max(40, pillW - togW - 26 - leftTw - cntTw - 18);
    const pillTxtY = Math.round(ry + h * 0.5 - texts.inkMid(12, 0));
    draw.textFit(mainTxt, txtX, pillTxtY, maxMainW, 12, 0xffffffff, 0);
    const rightEnd = rightX - 10;
    if (cntTxt) {
      draw.textRight(cntTxt, rightEnd, pillTxtY, 12, argb(165, 255, 255, 255), 0, false);
      draw.textRight(leftTxt, rightEnd - cntTw, pillTxtY, 12, 0xffffe14a, 0, false);
    } else {
      draw.textRight(leftTxt, rightEnd, pillTxtY, 12, 0xffffe14a, 0, false);
    }

    this.statusTogRect = { x: px, y: ry, w: togW, h };
    this.statusMainRect = { x: px + togW, y: ry, w: pillW - togW, h };

    // Expanded dropdown list (.ss-list) when tapped — clamped safely inside map viewport!
    if (this.statusOpen && items.length > 0) {
      const showN = Math.min(items.length, 8);
      const listW = Math.min(312, Math.max(pillW, 232));
      const listH = showN * 24 + 12;
      const lx = rightX - listW;
      const ly = Math.min(SCREEN_H - listH - 10, ry + h + 4);
      draw.roundRect(lx, ly, listW, listH, 10, argb(215, 255, 255, 255));
      draw.roundRect(lx + 1.5, ly + 1.5, listW - 3, listH - 3, 8.5, argb(224, 8, 16, 48));
      const ink12 = texts.inkMid(12, 0);
      const tRem = T('還剩');
      // Pass 1: All portraits/dots
      for (let i = 0; i < showN; i++) {
        const it = items[i];
        const iy = ly + 6 + i * 24;
        const rpl = it.p !== undefined ? this.game.players[it.p] : undefined;
        if (rpl) {
          const rch = CHARACTERS[rpl.character];
          draw.circlePortrait(rpl.character, lx + 16, iy + 11, 9, rgb(rch?.color ?? 0xffe14a, 255), 0xffffffff);
        } else {
          draw.circle(lx + 16, iy + 11, 4.5, 0xffffe14a);
        }
      }
      // Pass 2: All white status descriptions batched
      for (let i = 0; i < showN; i++) {
        const it = items[i];
        const iy = ly + 6 + i * 24;
        const rLeft = `${tRem}${it.left}${T(it.unit)}`;
        const rLeftW = texts.measure(rLeft, 12, 0, false);
        const rTxtY = Math.round(iy + 11 - ink12);
        this.rtCashValBuf[i] = rLeft;
        draw.textFit(T(it.text), lx + 30, rTxtY, listW - 44 - rLeftW, 12, 0xffffffff, 0);
      }
      // Pass 3: All gold remaining times batched
      for (let i = 0; i < showN; i++) {
        const iy = ly + 6 + i * 24;
        const rTxtY = Math.round(iy + 11 - ink12);
        draw.textRight(this.rtCashValBuf[i], lx + listW - 10, rTxtY, 12, 0xffffe14a, 0, false);
      }
    }
    return ry + h;
  }

  private renderHud(nowMs: number) {
    const g = this.game;
    if (!g) return;
    // 1. Top Golden Candy Toolbar (11 HD Panel#1 icons)
    this.renderTopToolbar();

    // 2. Right-Hand Classic RichMan 4 Column (Full Panel#0 + Calendar/Minimap, OR layout-2 Compact Panel#0.4 + Minimap + Calendar!)
    this.renderRightColumn();

    // 3. Top-Left Yellow Circular Map View Tools (.view-tools) & Map-Specific Live HUD Strips — hidden while picking!
    this.taskPillRect = null;
    this.rtPauseRect = null;
    this.voyPillRects = [];
    this.seaQuestTogRect = null;
    this.seaQuestMainRect = null;
    this.seaLogTogRect = null;
    this.seaLogMainRect = null;
    this.casinoLogTogRect = null;
    this.casinoLogMainRect = null;
    this.tycoonCityRects = [];
    this.tycoonReturnRect = null;
    if (!this.board.picking) {
      this.renderViewTools();
      // Upstream status-strip.ts:16,139-153: in Realtime Mode, .rt-rank sits at top-right first,
      // and StatusStrip stacks cleanly 4px underneath .rt-rank so they NEVER overlap!
      const rtRankBottomY = this.rt ? this.renderRealtimeStandings(nowMs) : BAR_H + 4;
      const statusBottomY = this.renderStatusStrip(nowMs, this.rt ? rtRankBottomY + 4 : BAR_H + 8);
      this.renderCasinoLogStrip(statusBottomY + 4);
      const cqBottomY = this.renderCqFloorBadge();
      this.renderChallengeTaskPill(cqBottomY > 0 ? cqBottomY + 6 : undefined);
      if (this.world) this.renderTycoonCityBar();
      if (g.settings.mapId === NANJING_MAP && g.board.voyage) {
        this.renderVoyagePill();
        this.renderShengshiBottomStrips();
      }
      if (this.rt) this.renderRealtimeHud(nowMs, Math.max(rtRankBottomY, statusBottomY));
      else if (prefs.tycoonChat === 0) {
        this.renderTurnChatLog(nowMs);
      }
    }
    this.renderLossBanner(nowMs);

    // 4. Floating Classic HD Panel#7 GO! Button when awaiting human roll
    if (this.turnPrompt) {
      this.renderFloatingGoButton(nowMs);
    } else if (this.isAutopilotActive()) {
      const ab = this.getAutopilotBannerRect();
      draw.msgBox(ab.x, ab.y, ab.w, ab.h, { radius: 13, purpleRing: false, dashed: false, jewels: false });
      draw.textCenter('電腦託管中 · 點一下恢復手動', ab.x + ab.w * 0.5, Math.round(ab.y + ab.h * 0.5 - texts.inkMid(14, 1)), 14, 0xfffff29a, 1);
    } else if (!this.rt) {
      const curP = g.players[g.current];
      if (curP && !curP.human) {
        draw.roundRect(SIDE_X - 188, SCREEN_H - 34, 178, 26, 12, argb(205, 24, 58, 134));
        draw.roundRect(SIDE_X - 186, SCREEN_H - 32, 174, 22, 10, argb(190, 36, 86, 178));
        draw.textCenter(`${g.name(curP.id)} 行動中…`, SIDE_X - 99, SCREEN_H - 29, 12, 0xfffff29a, 1);
      }
    }

    // 5. Toast Banner centered in Map Stage (shifts below top-center city/voyage pills so they never overlap!)
    if (this.toastText && nowMs < this.toastUntil) {
      const hasTopPill = !!this.world || (g.settings.mapId === NANJING_MAP && !!g.board.voyage);
      const ty = BAR_H + (hasTopPill ? 46 : 10);
      const tw = Math.min(SIDE_X - 40, texts.measure(this.toastText, 15, 1) + 40);
      const tx = (SIDE_X - tw) * 0.5;
      draw.msgBox(tx, ty, tw, 36, { radius: 14, purpleRing: false, dashed: false, jewels: false });
      draw.textCenter(this.toastText, SIDE_X * 0.5, ty + 8, 15, 0xffffffff, 1);
    }

    // 7. Off-Turn / AI Big Win Congrats Overlay (1:1 Android 1.4.2 slot-show.ts:78-94 — non-blocking!)
    if (this.slotCongrats) {
      const cg = this.slotCongrats;
      if (nowMs >= cg.untilMs) {
        this.slotCongrats = null;
      } else {
        const el = nowMs - cg.startMs;
        const fade = cg.untilMs - nowMs < 350 ? Math.max(0, (cg.untilMs - nowMs) / 350) : Math.min(1, el / 220);
        const cx = SIDE_X * 0.5;
        const cy = 264;
        const a = Math.round(255 * fade);
        draw.softGlowCircle(cx, cy, 240, 0xffd25a, Math.round(110 * fade), false);
        draw.sunburstRays(cx, cy, 250, el * 0.0016, cg.tier === 'jackpot' || cg.tier === 'grand' ? 0xff6a6a : 0xffd76e, Math.round(145 * fade));
        bank.drawPicInBox(`maps/remake/casino/lux/burst-${cg.tier}.png`, cx - 190, cy - 190, 380, 380, 'contain', argb(a, 255, 255, 255));
        // 16 radial bursting Data#396 ingots
        for (let k = 0; k < 16; k++) {
          const lt = el - k * 28;
          if (lt <= 0 || lt >= 1400) continue;
          const u = lt / 1400;
          const ang = (k * 22.5 * Math.PI) / 180;
          const dist = 240 * (1 - Math.pow(1 - u, 2));
          const sz = Math.round(22 + 16 * u);
          bank.drawSpriteInBox('Data', 396, k % 8, cx + Math.cos(ang) * dist - sz * 0.5, cy + Math.sin(ang) * dist - sz * 0.5, sz, sz, argb(Math.round((1 - u) * a), 255, 255, 255));
        }
        // Bobbing star-eyed winner face + emblem + outlined dark-gold pills
        const bob = Math.sin(el * 0.01) * 5;
        bank.drawPicInBox(`maps/remake/faces/${cg.charId}-7.png`, cx - 216, cy - 56 + bob, 112, 112, 'contain', argb(a, 255, 255, 255));
        const whoLine = T(`恭喜 ${cg.who} 拉霸中`);
        const pw1 = Math.max(180, texts.measure(whoLine, 16, 0) + 34);
        draw.roundRectGradV(cx - pw1 * 0.5 + 32, cy - 82, pw1, 30, 15, argb(Math.round(230 * fade), 36, 22, 6), argb(Math.round(238 * fade), 12, 7, 2));
        draw.strokeRoundRect(cx - pw1 * 0.5 + 32, cy - 82, pw1, 30, 15, 1.3, argb(Math.round(220 * fade), 241, 207, 115));
        draw.textCenter(whoLine, cx + 32, cy - 76, 16, argb(a, 255, 255, 255), 1);

        if (!bank.drawPicInBox(`maps/remake/casino/lux/emblem-${cg.tier}.png`, cx - 102, cy - 48, 268, 92, 'contain', argb(a, 255, 255, 255))) {
          draw.textCenter(cg.tier.toUpperCase(), cx + 32, cy - 22, 34, argb(a, 255, 243, 176), 2, false);
        }
        const amtTxt = `+${money(cg.amount)}`;
        const pw2 = Math.max(200, texts.measure(amtTxt, 32, 1) + 46);
        draw.roundRectGradV(cx - pw2 * 0.5 + 32, cy + 46, pw2, 48, 24, argb(Math.round(232 * fade), 36, 22, 6), argb(Math.round(240 * fade), 12, 7, 2));
        draw.strokeRoundRect(cx - pw2 * 0.5 + 32, cy + 46, pw2, 48, 24, 1.5, argb(Math.round(225 * fade), 241, 207, 115));
        draw.textCenter(amtTxt, cx + 32, cy + 53, 32, argb(a, 255, 230, 128), 2, false);
      }
    }

    // 8. Realtime Pause Cover (exact upstream .rt-away, style.css:1053-1057 — always strictly on top of map HUD & GO!)
    if (this.rt && this.rtPaused && !this.pauseModal) {
      draw.rect(0, BAR_H, SIDE_X, SCREEN_H - BAR_H, argb(156, 8, 12, 40));
      const pw = 290;
      const ph = 126;
      const px0 = Math.round((SIDE_X - pw) * 0.5);
      const py0 = BAR_H + Math.round((SCREEN_H - BAR_H - ph) * 0.5);
      draw.roundRect(px0, py0 + 4, pw, ph, 18, argb(100, 0, 0, 0));
      draw.roundRect(px0, py0, pw, ph, 18, 0xffffffff);
      draw.roundRectGradV(px0 + 3.5, py0 + 3.5, pw - 7, ph - 7, 14.5, 0xfffff6c2, 0xffffd23f);
      draw.textCenter(T('暫停中'), SIDE_X * 0.5, py0 + 18, 22, 0xff5a2d00, 0, false);
      draw.textCenter(T('時間停止，電腦也不會動'), SIDE_X * 0.5, py0 + 52, 13, 0xff6e3b08, 0, false);
      const btnW = 112, btnH = 28;
      const bx0 = Math.round(SIDE_X * 0.5 - btnW * 0.5);
      const by0 = py0 + 82;
      draw.roundRect(bx0, by0, btnW, btnH, 14, 0xffe8590c);
      draw.textCenter(T('點一下回來'), SIDE_X * 0.5, Math.round(by0 + btnH * 0.5 - texts.inkMid(13, 0)), 13, 0xffffffff, 0, false);
    }
  }

  /** 大富豪模式 (Tycoon): Top-Center 5-City Switcher Strip + Live World Status Pill (batched by layer!). */
  private renderTycoonCityBar() {
    const w = this.world;
    if (!w) return;
    const activeIdx = w.view();
    const shownIdx = this.tycoonPeekCity ?? activeIdx;
    const count = w.cities.length;
    const pillW = count > 5 ? 48 : 56;
    const gap = 3;
    const totalW = count * pillW + (count - 1) * gap + 8;
    const bx = 142;
    const by = BAR_H + 8;
    const bh = 28;
    const py = by + 3;
    const ph = bh - 6;

    // Count alive players per city in 1 allocation-free pass (eliminates 5 .filter() array allocs/frame!)
    const aliveCounts = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < w.players.length; k++) {
      const p = w.players[k];
      if (!p.bankrupt && p.map >= 0 && p.map < 8) aliveCounts[p.map]++;
    }

    // Pass 1: ALL rounded pills (bar shadow + rim + body + active city highlight + 2nd-line info pill)
    draw.roundRect(bx, by + 2, totalW, bh, 14, argb(76, 0, 0, 0));
    draw.roundRect(bx, by, totalW, bh, 14, argb(200, 255, 255, 255));
    draw.roundRect(bx + 1.5, by + 1.5, totalW - 3, bh - 3, 12.5, argb(205, 10, 22, 56));
    for (let i = 0; i < count; i++) {
      const px = bx + 4 + i * (pillW + gap);
      this.tycoonCityRects.push({ idx: i, rect: { x: px, y: by, w: pillW, h: bh } });
      if (i === shownIdx) {
        draw.roundRect(px, py, pillW, ph, 11, i === activeIdx ? 0xffffd24d : 0xff4690ee);
      }
    }

    const shownMapId = w.mapId(shownIdx);
    const landIdx = (LAND_INDEX[shownMapId] ?? 1).toFixed(1);
    let subMsg = '';
    let subW = 0;
    let subY = 0;
    const isPeeking = this.tycoonPeekCity !== null;
    if (isPeeking) {
      subMsg = `觀看中：${CITY_NAMES[shownMapId] ?? ''} (地價×${landIdx}) · 點擊返回`;
      subW = Math.min(286, texts.measure(T(subMsg), 11, 0, false) + 22);
      subY = by + bh + 4;
      draw.roundRect(bx, subY, subW, 22, 11, 0xffffcf4d);
      draw.roundRect(bx + 1.5, subY + 1.5, subW - 3, 19, 9.5, argb(225, 22, 56, 134));
      this.tycoonReturnRect = { x: bx, y: subY, w: subW, h: 22 };
    } else {
      const rivals = w.rivalsLeft();
      const totalRivals = Math.max(1, w.players.length - 1);
      subMsg = `${CITY_NAMES[shownMapId] ?? ''} 地價×${landIdx} · 對手 ${rivals}/${totalRivals}`;
      subW = texts.measure(T(subMsg), 11, 0, false) + 18;
      subY = by + bh + 3;
      draw.roundRect(bx, subY, subW, 20, 10, argb(175, 10, 22, 54));
    }

    // Pass 2: ALL city color dots
    for (let i = 0; i < count; i++) {
      const px = bx + 4 + i * (pillW + gap);
      const cc = TYCOON_CITY_COLORS[w.mapId(i)] ?? 0xff88a8e8;
      draw.circle(px + 9, py + ph * 0.5, 3.8, cc);
    }

    // Pass 3: ALL text grouped tightly by tint color (collapses 12 text switches -> 4 draws!)
    // 3a. White inactive city names
    for (let i = 0; i < count; i++) {
      if (i === shownIdx && i === activeIdx) continue;
      const cname = CITY_NAMES[w.mapId(i)] ?? w.cityName(i);
      const px = bx + 4 + i * (pillW + gap);
      draw.text(cname.length > 2 ? cname.slice(0, 2) : cname, px + 15, py + 3, 11, 0xffffffff, 0);
    }
    // 3b. Gold inactive city player counts
    for (let i = 0; i < count; i++) {
      if (i === shownIdx && i === activeIdx) continue;
      const aliveHere = aliveCounts[i];
      if (aliveHere <= 0) continue;
      const px = bx + 4 + i * (pillW + gap);
      draw.textRight(String(aliveHere), px + pillW - 5, py + 3, 10, 0xffffe680, 0, false);
    }
    // 3c. Active gold-pill city name + count
    if (shownIdx === activeIdx && shownIdx >= 0 && shownIdx < count) {
      const cname = CITY_NAMES[w.mapId(shownIdx)] ?? w.cityName(shownIdx);
      const px = bx + 4 + shownIdx * (pillW + gap);
      draw.text(cname.length > 2 ? cname.slice(0, 2) : cname, px + 15, py + 3, 11, 0xff3b1c00, 0);
      if (aliveCounts[shownIdx] > 0) {
        draw.textRight(String(aliveCounts[shownIdx]), px + pillW - 5, py + 3, 10, 0xff7a3400, 0, false);
      }
    }
    // 3d. Second-line info/return caption
    draw.textCenter(T(subMsg), bx + subW * 0.5, subY + (isPeeking ? 4 : 3), 11, isPeeking ? 0xfffff29a : 0xffd8ecff, 0, false);
  }

  /** 112 盛世起航: Top-Center 城區 | 海上 live half switcher pill (.voy-pill). */
  private renderVoyagePill() {
    const g = this.game;
    if (!g || g.settings.mapId !== NANJING_MAP || !g.board.voyage || !this.art) return;
    const rules = g.rules as unknown as ShengshiRules | undefined;
    const live = g.players.filter(p => !p.bankrupt);
    const seaN = live.filter(p => (rules?.atSea ? rules.atSea(p) : p.node > g.board.voyage!.base)).length;
    const cityN = live.length - seaN;
    const shownSea = this.art.mapId === SEA_MAP;

    const btnW = 76;
    const pw = btnW * 2 + 8;
    const ph = 28;
    const px = 228;
    const py = BAR_H + 8;

    draw.roundRect(px, py + 2, pw, ph, 14, argb(76, 0, 0, 0));
    draw.roundRect(px, py, pw, ph, 14, argb(210, 255, 255, 255));
    draw.roundRect(px + 1.5, py + 1.5, pw - 3, ph - 3, 12.5, argb(200, 10, 24, 58));

    const halves: [string, boolean, number][] = [
      ['城區', false, cityN],
      ['海上', true, seaN],
    ];
    halves.forEach(([label, isSea, cnt], idx) => {
      const bx = px + 4 + idx * btnW;
      const on = shownSea === isSea;
      this.voyPillRects.push({ sea: isSea, rect: { x: bx, y: py, w: btnW, h: ph } });
      if (on) {
        draw.roundRect(bx, py + 3, btnW, ph - 6, 11, isSea ? 0xff2c9be8 : 0xffffcf4d);
      }
      const caption = cnt > 0 ? `${label} ${cnt}` : label;
      draw.textCenter(T(caption), bx + btnW * 0.5, py + 6, 12, on && !isSea ? 0xff3b1c00 : 0xffffffff, on ? 1 : 0, false);
    });
  }

  /** 112 盛世起航: Bottom-Left foldable 行會任務 (top) & 航海紀要 (bottom) strips. */
  private renderShengshiBottomStrips() {
    const g = this.game;
    if (!g || g.settings.mapId !== NANJING_MAP || !g.board.voyage) return;
    const rules = g.rules as unknown as ShengshiRules | undefined;
    if (!rules) return;

    // 1. Pre-check 行會任務 so both bottom-left strips and their upward popups stack cleanly with zero overlap!
    type SeaPlayer = NonNullable<typeof g>['players'][number];
    const sea = rules.sea as unknown as {
      ship?: (p: SeaPlayer) => { quests?: SsQuest[] } | undefined;
      questTitle?: (q: SsQuest) => string;
      questLacks?: (p: SeaPlayer, q: SsQuest) => string;
      questRep?: (q: SsQuest) => number;
    } | null;
    const viewer = g.players[this.seaReader];
    const rawQuests =
      sea?.ship && viewer && !viewer.bankrupt && rules.atSea(viewer) ? (sea.ship(viewer)?.quests ?? []) : [];
    const hasQuests = rawQuests.length > 0;

    // 2. 航海紀要 (rival ships' latest turn actions, never reader's own ship)
    const logShown = this.seaLogItems.filter(e => e.p !== this.seaReader);
    const baseY = SCREEN_H - 36;
    const topStripY = hasQuests && logShown.length > 0 ? baseY - 30 : baseY;
    const lx = 10;
    const h = 26;

    if (logShown.length > 0) {
      if (this.seaLogFolded) {
        const fw = 62;
        draw.roundRect(lx, baseY, fw, h, 13, argb(210, 255, 255, 255));
        draw.roundRect(lx + 1.5, baseY + 1.5, fw - 3, h - 3, 11.5, argb(205, 8, 20, 54));
        draw.triIcon(lx + 11.5, baseY + h * 0.5, 8.5, 'right', 0xffffe14a);
        draw.text('紀要', lx + 22, Math.round(baseY + h * 0.5 - texts.inkMid(12, 0)), 12, 0xfffff29a, 0);
        this.seaLogTogRect = { x: lx, y: baseY, w: fw, h };
      } else {
        const last = logShown[logShown.length - 1];
        const tagW = 56;
        const togW = 20;
        const cntTxt = String(logShown.length);
        const cntW = texts.measure(cntTxt, 12, 0, false) + 12;
        const bodyTxt = T(last.text);
        const pillW = Math.min(346, Math.max(180, togW + tagW + 24 + texts.measure(bodyTxt, 12, 0, false) + cntW + 14));
        const sTxtY = Math.round(baseY + h * 0.5 - texts.inkMid(12, 0));
        draw.roundRect(lx, baseY + 2, pillW, h, 13, argb(76, 0, 0, 0));
        draw.roundRect(lx, baseY, pillW, h, 13, argb(210, 255, 255, 255));
        draw.roundRect(lx + 1.5, baseY + 1.5, pillW - 3, h - 3, 11.5, argb(195, 8, 20, 54));
        // Left fold arrow ◀
        draw.triIcon(lx + 10.5, baseY + h * 0.5, 8.5, 'left', 0xffffe14a);
        draw.rect(lx + togW, baseY + 4, 1, h - 8, argb(85, 255, 255, 255));
        draw.text('航海紀要', lx + togW + 6, sTxtY, 12, 0xff7ce8ff, 0);
        const pl = g.players[last.p];
        const faceCx = lx + togW + tagW + 12;
        if (pl) {
          draw.circlePortrait(pl.character, faceCx, baseY + h * 0.5, 9, rgb(CHARACTERS[pl.character]?.color ?? 0xffe14a, 255), 0xffffffff);
        }
        const toneCol = last.tone === 'up' ? 0xff7cf49e : last.tone === 'down' ? 0xffff8c8c : 0xffffffff;
        draw.textFit(bodyTxt, faceCx + 13, sTxtY, pillW - (faceCx - lx + 13) - cntW - 6, 12, toneCol, 0, 'left');
        draw.textRight(cntTxt, lx + pillW - 8, sTxtY, 12, argb(175, 255, 255, 255), 0, false);
        this.seaLogTogRect = { x: lx, y: baseY, w: togW, h };
        this.seaLogMainRect = { x: lx + togW, y: baseY, w: pillW - togW, h };

        if (this.seaLogOpen) {
          const order: number[] = [];
          for (let i = logShown.length - 1; i >= 0; i--) {
            if (!order.includes(logShown[i].p)) order.push(logShown[i].p);
          }
          const lines: { kind: 'who' | 'row'; p: number; text: string; tone?: '' | 'up' | 'down' }[] = [];
          for (const p of order) {
            lines.push({ kind: 'who', p, text: g.name(p) });
            const pLines = logShown.filter(e => e.p === p).slice(-4);
            for (const row of pLines) lines.push({ kind: 'row', p, text: row.text, tone: row.tone });
          }
          const showLines = lines.slice(0, 9);
          const cw = 354;
          const ch = 30 + showLines.length * 20 + 8;
          const cy = topStripY - ch - 4;
          draw.roundRect(lx, cy, cw, ch, 12, argb(215, 255, 255, 255));
          draw.roundRect(lx + 1.5, cy + 1.5, cw - 3, ch - 3, 10.5, argb(226, 8, 18, 48));
          draw.text('航海紀要 · 各船上一回合動態', lx + 12, cy + 7, 12, 0xff7ce8ff, 1);
          showLines.forEach((ln, idx) => {
            const ry = cy + 28 + idx * 20;
            if (ln.kind === 'who') {
              const whoP = g.players[ln.p];
              if (whoP) {
                draw.circlePortrait(whoP.character, lx + 18, ry + 8, 7.5, rgb(CHARACTERS[whoP.character]?.color ?? 0xffe14a, 255), 0xffffffff);
              }
              draw.text(T(ln.text), lx + 30, ry + 1, 11, 0xffffef88, 1);
            } else {
              const col = ln.tone === 'up' ? 0xff7cf49e : ln.tone === 'down' ? 0xffff8c8c : 0xffe8f2ff;
              draw.textFit(`· ${T(ln.text)}`, lx + 20, ry + 1, cw - 30, 11, col, 0, 'left');
            }
          });
        }
      }
    }

    // 3. 行會任務 (viewer's active guild quests at sea, stacked cleanly above 航海紀要)
    if (!hasQuests || !sea || !viewer) return;

    const qRows = rawQuests
      .map(q => {
        const lacks = sea.questLacks ? sea.questLacks(viewer, q) : '';
        return {
          title: sea.questTitle ? sea.questTitle(q) : '行會任務',
          star: q.star ?? 1,
          ready: !lacks,
          state: lacks || '辦好了，到任何一個行會領賞',
          reward: q.reward ?? 0,
          rep: sea.questRep ? sea.questRep(q) : 0,
          days: Math.max(0, (q.due ?? 0) - g.daysElapsed),
        };
      })
      .sort((a, b) => Number(b.ready) - Number(a.ready) || a.days - b.days);

    const qy = logShown.length > 0 ? baseY - 30 : baseY;
    if (this.seaQuestFolded) {
      const fw = 62;
      draw.roundRect(lx, qy, fw, h, 13, argb(210, 255, 255, 255));
      draw.roundRect(lx + 1.5, qy + 1.5, fw - 3, h - 3, 11.5, argb(205, 14, 24, 62));
      draw.triIcon(lx + 11.5, qy + h * 0.5, 8.5, 'right', 0xffffe14a);
      draw.text('任務', lx + 22, Math.round(qy + h * 0.5 - texts.inkMid(12, 0)), 12, 0xffffef88, 0);
      this.seaQuestTogRect = { x: lx, y: qy, w: fw, h };
      return;
    }

    const top = qRows[0];
    const togW = 20;
    const tagTxt = '任務';
    const rightTxt = top.ready ? '可領賞' : `剩${top.days}天`;
    const cntTxt = String(qRows.length);
    const rightW = texts.measure(T(rightTxt), 12, 0, false) + texts.measure(cntTxt, 12, 0, false) + 22;
    const titleTxt = T(top.title);
    const pillW = Math.min(316, Math.max(166, togW + 38 + texts.measure(titleTxt, 12, 0, false) + rightW + 14));
    const qTxtY = Math.round(qy + h * 0.5 - texts.inkMid(12, 0));

    draw.roundRect(lx, qy + 2, pillW, h, 13, argb(76, 0, 0, 0));
    draw.roundRect(lx, qy, pillW, h, 13, top.ready ? 0xff7cf49e : argb(210, 255, 255, 255));
    draw.roundRect(lx + 1.5, qy + 1.5, pillW - 3, h - 3, 11.5, argb(198, 12, 24, 60));
    draw.triIcon(lx + 10.5, qy + h * 0.5, 8.5, 'left', 0xffffe14a);
    draw.rect(lx + togW, qy + 4, 1, h - 8, argb(85, 255, 255, 255));
    draw.text(tagTxt, lx + togW + 6, qTxtY, 12, 0xffffef88, 0);
    draw.textFit(titleTxt, lx + togW + 38, qTxtY, pillW - togW - 38 - rightW - 4, 12, top.ready ? 0xff7cf49e : 0xffffffff, 0, 'left');
    const dayCol = top.ready ? 0xff7cf49e : top.days <= 5 ? 0xffff8888 : 0xffffe14a;
    draw.textRight(cntTxt, lx + pillW - 8, qTxtY, 12, argb(175, 255, 255, 255), 0, false);
    draw.textRight(T(rightTxt), lx + pillW - 22, qTxtY, 12, dayCol, 0, false);
    this.seaQuestTogRect = { x: lx, y: qy, w: togW, h };
    this.seaQuestMainRect = { x: lx + togW, y: qy, w: pillW - togW, h };

    if (this.seaQuestOpen) {
      const showN = Math.min(qRows.length, 4);
      const cw = 336;
      const ch = 32 + showN * 52 + 6;
      const cy = qy - ch - 4;
      draw.roundRect(lx, cy, cw, ch, 12, 0xffffcf4d);
      draw.roundRect(lx + 1.5, cy + 1.5, cw - 3, ch - 3, 10.5, argb(228, 10, 20, 52));
      draw.text(`行會任務 · ${g.name(viewer.id)}`, lx + 12, cy + 7, 12, 0xffffef88, 1);
      for (let i = 0; i < showN; i++) {
        const r = qRows[i];
        const ry = cy + 30 + i * 52;
        if (i > 0) draw.rect(lx + 10, ry - 3, cw - 20, 1, argb(50, 255, 255, 255));
        draw.textFit(T(r.title), lx + 12, ry, cw - 78, 12, 0xffffffff, 1, 'left');
        draw.textRight('★'.repeat(Math.min(5, Math.max(1, r.star))), lx + cw - 12, ry, 11, 0xffffd84a, 0, false);
        draw.textFit(T(r.state), lx + 12, ry + 17, cw - 24, 11, r.ready ? 0xff7cf49e : 0xffd2e6ff, 0, 'left');
        const meta = `賞金 ${fmtComma(r.reward)} 元 · 聲望 +${r.rep} · 還剩 ${r.days} 天`;
        draw.textFit(T(meta), lx + 12, ry + 33, cw - 24, 10, r.days <= 5 ? 0xffff8888 : 0xffa8d8ff, 0, 'left');
      }
    }
  }

  /** 109 重慶: Top-left current floor pill (第一層 / 第二層 / 第三層, matching docs/rules/33 §1). */
  private renderCqFloorBadge(): number {
    const g = this.game;
    if (!g || g.settings.mapId !== CQ_MAP || !g.board.levels) return 0;
    const who = this.shownPanelPlayer();
    const pl = who >= 0 ? g.players[who] : g.players[0];
    const lv = pl && pl.node > 0 ? (g.board.levels.node[pl.node - 1] ?? 1) : 1;
    const label = CQ_LEVEL_NAME[Math.min(3, Math.max(1, lv))] ?? '第一層';
    const x = 14;
    const y = BAR_H + 62;
    const w = 96;
    const h = 28;
    draw.roundRect(x, y + 2, w, h, 14, argb(90, 0, 0, 0));
    draw.roundRect(x, y, w, h, 14, 0xffffc85a);
    draw.roundRect(x + 1.5, y + 1.5, w - 3, h - 3, 12.5, argb(215, 18, 28, 66));
    draw.textCenter(label, x + w * 0.5, y + 5, 15, 0xffffea88, 1);
    return y + h;
  }

  /** 105 大富翁城: Top-Right foldable 牌局記錄 strip (directly beneath Status Strip). */
  private renderCasinoLogStrip(topY?: number) {
    const g = this.game;
    if (!g || !this.isCasinoMap(g) || !this.casinoLogItems.length) return;

    const ry = topY ?? (BAR_H + (this.statusItems.length > 0 ? 38 : 8));
    const h = 26;
    const rightX = SIDE_X - 6;

    if (this.casinoLogFolded) {
      const fw = 62;
      const fx = rightX - fw;
      draw.roundRect(fx, ry, fw, h, 13, argb(210, 255, 255, 255));
      draw.roundRect(fx + 1.5, ry + 1.5, fw - 3, h - 3, 11.5, argb(205, 20, 12, 42));
      draw.triIcon(fx + 13.5, ry + h * 0.5, 8.5, 'left', 0xffffd25a);
      draw.text('牌局', fx + 24, Math.round(ry + h * 0.5 - texts.inkMid(12, 0)), 12, 0xffffef88, 0);
      this.casinoLogTogRect = { x: fx, y: ry, w: fw, h };
      return;
    }

    const latest = this.casinoLogItems[0];
    const togW = 22;
    const mainTxt = T(latest.text);
    const cntTxt = String(this.casinoLogItems.length);
    const cntW = texts.measure(cntTxt, 12, 0, false) + 10;
    const pillW = Math.min(286, Math.max(150, togW + 26 + texts.measure(mainTxt, 12, 0, false) + cntW + 14));
    const px = rightX - pillW;

    draw.roundRect(px, ry + 2, pillW, h, 13, argb(76, 0, 0, 0));
    draw.roundRect(px, ry, pillW, h, 13, 0xffffd25a);
    draw.roundRect(px + 1.5, ry + 1.5, pillW - 3, h - 3, 11.5, argb(200, 18, 12, 44));
    draw.rect(px + togW, ry + 4, 1, h - 8, argb(90, 255, 224, 120));
    const tcx = px + togW * 0.5 + 0.5;
    const tcy = ry + h * 0.5;
    draw.triIcon(tcx, tcy, 8.5, 'right', 0xffffd25a);

    const pl = g.players[latest.p];
    const iconCx = px + togW + 13;
    if (pl) {
      draw.circlePortrait(pl.character, iconCx, tcy, 9, rgb(CHARACTERS[pl.character]?.color ?? 0xffe14a, 255), 0xffffffff);
    }
    const toneCol = latest.net > 0 ? 0xff7cf49e : latest.net < 0 ? 0xffff8888 : 0xffffffff;
    const cTxtY = Math.round(tcy - texts.inkMid(12, 0));
    draw.textFit(mainTxt, px + togW + 26, cTxtY, pillW - togW - 26 - cntW - 8, 12, toneCol, 0, 'left');
    draw.textRight(cntTxt, rightX - 8, cTxtY, 12, argb(175, 255, 232, 160), 0, false);

    this.casinoLogTogRect = { x: px, y: ry, w: togW, h };
    this.casinoLogMainRect = { x: px + togW, y: ry, w: pillW - togW, h };

    if (this.casinoLogOpen) {
      const showN = Math.min(this.casinoLogItems.length, 8);
      const listW = 312;
      const listH = 30 + showN * 24 + 8;
      const lx = rightX - listW;
      const ly = ry + h + 4;
      draw.roundRect(lx, ly, listW, listH, 12, 0xffffd25a);
      draw.roundRect(lx + 1.5, ly + 1.5, listW - 3, listH - 3, 10.5, argb(228, 14, 10, 38));
      draw.text('牌局記錄 · 大富翁城', lx + 12, ly + 7, 12, 0xffffef88, 1);
      for (let i = 0; i < showN; i++) {
        const it = this.casinoLogItems[i];
        const iy = ly + 28 + i * 24;
        const rpl = g.players[it.p];
        if (rpl) {
          draw.circlePortrait(rpl.character, lx + 18, iy + 10, 8.5, rgb(CHARACTERS[rpl.character]?.color ?? 0xffe14a, 255), 0xffffffff);
        }
        const dayStr = `D${it.day + 1}`;
        const rCol = it.net > 0 ? 0xff7cf49e : it.net < 0 ? 0xffff8888 : 0xffeef4ff;
        draw.textFit(T(it.text), lx + 32, iy + 3, listW - 68, 11, rCol, 0, 'left');
        draw.textRight(dayStr, lx + listW - 10, iy + 3, 10, argb(160, 255, 230, 160), 0, false);
      }
    }
  }

  private renderChallengeTaskPill(topY?: number): number {
    const g = this.game;
    const ch = g?.challengeTracker;
    if (!g || !ch?.monthly) return 0;
    const task = ch.monthTask();
    if (!task) return 0;

    const px = 10;
    const py = topY ?? BAR_H + 62;
    const pw = 216;
    const ph = 42;
    this.taskPillRect = { x: px, y: py, w: pw, h: ph };

    const goal = ch.monthGoal();
    const left = ch.daysLeft();
    const human = g.players.find(p => p.human) ?? g.players[0];
    const val = human ? ch.monthValue(human) : 0;
    const pct = task.kind === 'keep' ? (val === 0 ? 1 : 0) : Math.max(0, Math.min(1, val / Math.max(1, goal)));

    draw.roundRect(px, py + 2, pw, ph, 12, argb(76, 0, 0, 0));
    draw.roundRect(px, py, pw, ph, 12, 0xffffcf4d);
    draw.roundRect(px + 1.5, py + 1.5, pw - 3, ph - 3, 10.5, argb(214, 14, 28, 72));

    draw.textFit(`★ ${T(task.name)}`, px + 10, py + 5, pw - 64, 13, 0xffffef88, 1, 'left');
    draw.textRight(`剩${left}天`, px + pw - 10, py + 6, 11, 0xffa8e4ff, 0);

    // Compact progress bar
    const bx = px + 10;
    const by = py + 25;
    const bw = pw - 74;
    draw.roundRect(bx, by, bw, 9, 4.5, argb(180, 6, 12, 32));
    if (pct > 0) {
      draw.roundRect(bx, by, Math.max(8, Math.round(bw * pct)), 9, 4.5, task.kind === 'keep' ? 0xff4ee07a : 0xffffcf40);
    }
    const statTxt = task.kind === 'keep' ? (val === 0 ? '保持中' : '失敗') : `${val}/${goal}`;
    draw.textRight(statTxt, px + pw - 10, py + 22, 11, 0xffffffff, 0, false);
    return py + ph;
  }

  private pushTurnLog(text: string, who = -1, color = 0xffffffff, title = '') {
    const g = this.game;
    const clean = text.replace(/\s*\n+\s*/g, '　').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const now = host.now();
    const prev = this.turnLog[this.turnLog.length - 1];
    if (prev && prev.text === clean && prev.title === title && prev.who === who && now - prev.at < 1200) return;
    const pl = g && who >= 0 ? g.players[who] : undefined;
    const stripe = pl ? rgb(CHARACTERS[pl.character]?.color ?? 0x4888d8, 255) : 0xffffd85a;
    let finalCol = color;
    if (finalCol === 0xffffffff) {
      if (/命[運运]/.test(title)) finalCol = 0xffff8ad8;
      else if (/新[聞闻]/.test(title)) finalCol = 0xff62d8ff;
      else if (/卡片/.test(title)) finalCol = 0xffffab4a;
      else if (/道具/.test(title)) finalCol = 0xff7dff7a;
      else if (/[點点]券/.test(title)) finalCol = 0xffffe14a;
      else if (/附身|作祟|神/.test(clean)) finalCol = 0xffe3c6ff;
      else if (/付|[罚罰]|失去|扣|[缴繳]|[损損]失|破[产產]|住院|坐牢/.test(clean)) finalCol = 0xffffb4aa;
      else if (/得到|[获獲]得|收到|[赚賺]|免[单單]/.test(clean)) finalCol = 0xffb9ffb0;
    }
    this.turnLog.push({ text: clean, title, who, color: finalCol, stripe, at: now });
    if (this.turnLog.length > 60) this.turnLog.shift();
  }

  private snapPlayerHand(p: Game['players'][number]) {
    const cards = new Map<number, number>();
    const tools = new Map<number, number>();
    for (const id of p.cards) cards.set(id, (cards.get(id) ?? 0) + 1);
    p.tools.forEach((n, i) => { if (n > 0) tools.set(i + 1, n); });
    const v = p.traffic & 3;
    if (v === 1 || v === 2) tools.set(v + 4, (tools.get(v + 4) ?? 0) + 1);
    return { cards, tools };
  }

  private syncLossHands(g: Game) {
    for (const p of g.players) {
      if (p.human) this.lossHands.set(p.id, this.snapPlayerHand(p));
    }
  }

  private noteLossContext(ev: GameEvent) {
    if (ev.t === 'fx') {
      const d = (ev.data ?? {}) as Record<string, unknown>;
      if (ev.kind === 'god-attach') this.lossCause = `${OBJECT_NAMES[Number(d.type ?? 1) - 1] ?? '神明'}作祟`;
      else if (ev.kind === 'npc-rob-card') this.lossCause = '被強盜搶走';
      else if (ev.kind === 'card-taken') this.lossCause = '生日送出卡片';
      else if (ev.kind === 'news') this.lossCause = '新聞事件';
      else if (ev.kind === 'fate') this.lossCause = '命運事件';
      else if (ev.kind === 'magic') this.lossCause = '魔法屋施法';
      else if (ev.kind === 'card' || ev.kind === 'construction' || ev.kind === 'shop' || ev.kind === 'black-market-buy' || ev.kind === 'time-machine') {
        this.lossCause = '__OWN__';
      }
    }
  }

  private checkHumanLosses(g: Game, ev: GameEvent) {
    if (ev.t === 'turn') {
      this.lossCause = '';
      this.syncLossHands(g);
      return;
    }
    const skipOwn = this.lossCause === '__OWN__';
    for (const p of g.players) {
      if (!p.human) continue;
      const prev = this.lossHands.get(p.id);
      const now = this.snapPlayerHand(p);
      this.lossHands.set(p.id, now);
      if (!prev || skipOwn) continue;
      const lostCards: [number, number][] = [];
      const lostTools: [number, number][] = [];
      for (const [id, cnt] of prev.cards) {
        const diff = cnt - (now.cards.get(id) ?? 0);
        if (diff > 0) lostCards.push([id, diff]);
      }
      for (const [id, cnt] of prev.tools) {
        const diff = cnt - (now.tools.get(id) ?? 0);
        if (diff > 0) lostTools.push([id, diff]);
      }
      if (lostCards.length > 0 || lostTools.length > 0) {
        const cause = this.lossCause || '遭遇意外失去物品';
        this.lossBanner = { who: p.id, cause, cards: lostCards, tools: lostTools, until: host.now() + 3600 };
        const names = [
          ...lostCards.map(([id, n]) => `${cardName(id)}${n > 1 ? `×${n}` : ''}`),
          ...lostTools.map(([id, n]) => `${TOOLS[id - 1]?.name ?? '道具'}${n > 1 ? `×${n}` : ''}`),
        ].join('、');
        this.pushTurnLog(`${g.name(p.id)} 失去 ${names}（${cause}）`, p.id, 0xffff8888);
      }
    }
    if (skipOwn) this.lossCause = '';
  }

  /**
   * Unified borderless top-to-bottom stepped-fade + automatic time-fadeout broadcast stream
   * shared across Realtime, Classic Turn-Based, Voyage, Casino, Kabukicho, Chongqing & Tycoon modes.
   * Uses critically-damped spring physics (visY/visVy) + smoothed stepped opacity (visFade) so lines glide
   * silkily at 60 FPS whenever new lines enter or the oldest bottom line fades out!
   * Zero background box, zero per-frame allocations, strictly 2 batched GXM passes (bars -> text)!
   */
  private renderLiveEventFeed(
    visible: LiveFeedEntry[],
    clockMs: number,
    feedX: number,
    feedY0: number,
    omitWhoSeat: number,
    maxFeedW = 296,
  ) {
    const g = this.game;
    if (!g || visible.length === 0) return;

    const LIFE_MS = 11500;
    const FADE_START_MS = 7200;
    const POS_FADE = [1.0, 0.88, 0.70, 0.46, 0.24] as const;
    const rowH = 19;
    const ink12s = texts.inkMid(12, 1);
    const dtS = Math.max(0.004, Math.min(0.04, this.frameDtMs * 0.001));
    const omega = 16; // critically-damped spring (~300ms silky zero-overshoot glide)
    const sprE = Math.exp(-omega * dtS);
    const fadeK = 1 - Math.exp(-dtS * 10);
    const curLangKey = `${lang.mode}:${lang.eraTheme}`;

    // Pre-step per-line critically-damped spring Y, stepped opacity, and cached parsed display strings
    const nVis = Math.min(visible.length, 6);
    for (let idx = 0; idx < nVis; idx++) {
      const l = visible[idx];
      const age = Math.max(0, clockMs - l.at);
      const inK = age < 260 ? 1 - Math.pow(1 - age / 260, 3) : 1;
      const timeFade = age <= FADE_START_MS ? 1 : Math.max(0, 1 - Math.pow((age - FADE_START_MS) / (LIFE_MS - FADE_START_MS), 1.6));
      const targetPosFade = POS_FADE[idx] ?? 0.18;
      const targetCy = feedY0 + idx * rowH + rowH * 0.5;

      if (l.visY === undefined) {
        // Fresh entrance: start slightly above slot & spring gently into place
        l.visY = age < 260 ? targetCy - 10 * (1 - inK) : targetCy;
        l.visVy = 0;
        l.visFade = targetPosFade;
      } else {
        const dx = l.visY - targetCy;
        const v = l.visVy ?? 0;
        if (Math.abs(dx) < 0.06 && Math.abs(v) < 0.5) {
          l.visY = targetCy;
          l.visVy = 0;
        } else {
          const c2 = v + omega * dx;
          l.visY = targetCy + (dx + c2 * dtS) * sprE;
          l.visVy = (v - omega * c2 * dtS) * sprE;
        }
        const curF = l.visFade ?? targetPosFade;
        l.visFade = Math.abs(targetPosFade - curF) < 0.004 ? targetPosFade : curF + (targetPosFade - curF) * fadeK;
      }

      const fadeA = Math.round(inK * timeFade * (l.visFade ?? targetPosFade) * 255);
      this.rtFeedYBuf[idx] = l.visY;
      this.rtFeedABuf[idx] = fadeA < 6 ? 0 : fadeA > 255 ? 255 : fadeA;

      if (l._langKey !== curLangKey || l._omit !== omitWhoSeat) {
        const sr = (l.stripe >> 16) & 255, sg = (l.stripe >> 8) & 255, sb = l.stripe & 255;
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const lift = lum < 175 ? (212 - lum) / 255 : 0.28;
        l._br = Math.min(255, Math.round(sr + (255 - sr) * lift));
        l._bg = Math.min(255, Math.round(sg + (255 - sg) * lift));
        l._bb = Math.min(255, Math.round(sb + (255 - sb) * lift));

        const titlePart = l.title ? `【${T(l.title)}】` : '';
        const rawBody = T(l.text);
        const pName = l.who >= 0 && l.who !== omitWhoSeat && g.players[l.who] ? T(g.name(l.who)) : '';
        let whoName = '';
        let bodyPart = '';
        if (pName) {
          if (rawBody.startsWith(pName)) {
            whoName = pName;
            const rest = rawBody.slice(pName.length).replace(/^[\s　]+/, '');
            bodyPart = `${titlePart}${rest}`;
          } else if (rawBody.includes(pName)) {
            bodyPart = `${titlePart}${rawBody}`;
          } else {
            whoName = pName;
            bodyPart = `${titlePart}${rawBody}`;
          }
        } else {
          bodyPart = `${titlePart}${rawBody}`;
        }
        l._whoName = whoName;
        l._bodyPart = bodyPart;
        l._langKey = curLangKey;
        l._omit = omitWhoSeat;
      }
    }

    // Pass 1: ALL glowing accent bars together (zero roundRect <-> text thrashing!)
    for (let idx = 0; idx < nVis; idx++) {
      const fadeA = this.rtFeedABuf[idx];
      if (fadeA === 0) continue;
      const l = visible[idx];
      const rowCy = Math.round(this.rtFeedYBuf[idx]);
      draw.roundRect(feedX, rowCy - 6, 4.5, 12, 2.25, argb(Math.round(fadeA * 0.72), 4, 8, 20));
      draw.roundRect(feedX + 0.9, rowCy - 5.1, 2.7, 10.2, 1.35, argb(fadeA, l._br!, l._bg!, l._bb!));
    }

    // Pass 2a: ALL drop shadows together in shared text atlas (batch-friendly uniform shadow tint!)
    for (let idx = 0; idx < nVis; idx++) {
      const fadeA = this.rtFeedABuf[idx];
      if (fadeA === 0) continue;
      const l = visible[idx];
      const txtY = Math.round(Math.round(this.rtFeedYBuf[idx]) - ink12s);
      const shCol = argb(Math.round(fadeA * 0.78), 4, 8, 22);
      let tx = feedX + 9;
      if (l._whoName) {
        const ww = draw.text(l._whoName, tx + 1, txtY + 1, 12, shCol, 1, false);
        this.rtFeedWhoWBuf[idx] = ww;
        tx += ww + 4;
      } else {
        this.rtFeedWhoWBuf[idx] = 0;
      }
      if (l._bodyPart) {
        const availW = Math.max(60, feedX + maxFeedW - tx);
        draw.textFit(l._bodyPart, tx + 1, txtY + 1, availW, 12, shCol, 1, 'left', false);
      }
    }

    // Pass 2b: ALL colored foreground broadcast text lines in shared text atlas!
    for (let idx = 0; idx < nVis; idx++) {
      const fadeA = this.rtFeedABuf[idx];
      if (fadeA === 0) continue;
      const l = visible[idx];
      const txtY = Math.round(Math.round(this.rtFeedYBuf[idx]) - ink12s);
      let tx = feedX + 9;
      if (l._whoName) {
        const nr = Math.min(255, Math.round(l._br! * 0.65 + 90));
        const ng = Math.min(255, Math.round(l._bg! * 0.65 + 90));
        const nb = Math.min(255, Math.round(l._bb! * 0.65 + 90));
        draw.text(l._whoName, tx, txtY, 12, argb(fadeA, nr, ng, nb), 1, false);
        tx += this.rtFeedWhoWBuf[idx] + 4;
      }
      if (l._bodyPart) {
        const cr = (l.color >> 16) & 255, cg = (l.color >> 8) & 255, cb = l.color & 255;
        const availW = Math.max(60, feedX + maxFeedW - tx);
        draw.textFit(l._bodyPart, tx, txtY, availW, 12, argb(fadeA, cr, cg, cb), 1, 'left', false);
      }
    }
  }

  private renderTurnChatLog(nowMs: number) {
    if (!this.game || !this.turnLog.length) return;
    if (this.seaLogOpen || this.seaQuestOpen) return;
    const LIFE_MS = 11500;
    const FADE_START_MS = 7200;
    const POS_FADE = [1.0, 0.88, 0.70, 0.46, 0.24] as const;
    const visible = this.rtVisibleLogBuf;
    visible.length = 0;
    for (let i = this.turnLog.length - 1; i >= 0 && visible.length < 5; i--) {
      const l = this.turnLog[i];
      const age = Math.max(0, nowMs - l.at);
      if (age >= LIFE_MS) continue;
      const timeFade = age <= FADE_START_MS ? 1 : Math.max(0, 1 - Math.pow((age - FADE_START_MS) / (LIFE_MS - FADE_START_MS), 1.6));
      if (timeFade * (POS_FADE[visible.length] ?? 0.18) * 255 < 6) continue;
      visible.push(l);
    }
    if (visible.length > 0) {
      // Snug bottom-left corner uniformly across ALL maps (bottomY = SCREEN_H - 3 -> last line sits 6px above bottom edge!)
      // Only yields above Shengshi Voyage's bottom-left 航海紀要 / 行會任務 strips when active.
      let bottomY = SCREEN_H - 3;
      if (this.seaQuestTogRect) bottomY = Math.min(bottomY, this.seaQuestTogRect.y - 4);
      if (this.seaLogTogRect) bottomY = Math.min(bottomY, this.seaLogTogRect.y - 4);
      const feedY0 = bottomY - visible.length * 19;
      this.renderLiveEventFeed(visible, nowMs, 10, feedY0, -2, 296);
    }
  }

  private renderLossBanner(nowMs: number) {
    const lb = this.lossBanner;
    const g = this.game;
    if (!lb || !g) return;
    if (nowMs >= lb.until) {
      this.lossBanner = null;
      return;
    }
    const items: { kind: 'card' | 'tool'; id: number; n: number; name: string }[] = [
      ...lb.cards.map(([id, n]) => ({ kind: 'card' as const, id, n, name: cardName(id) })),
      ...lb.tools.map(([id, n]) => ({ kind: 'tool' as const, id, n, name: TOOLS[id - 1]?.name ?? '道具' })),
    ];
    if (!items.length) return;
    const rem = lb.until - nowMs;
    const a = rem < 400 ? Math.max(0, Math.min(1, rem / 400)) : 1;
    const bw = Math.min(430, Math.max(250, 90 + items.length * 74));
    const bh = 78;
    const bx = Math.round((SIDE_X - bw) * 0.5);
    const by = SCREEN_H - bh - 56;
    draw.roundRect(bx, by + 2, bw, bh, 14, argb(Math.round(90 * a), 0, 0, 0));
    draw.roundRect(bx, by, bw, bh, 14, argb(Math.round(238 * a), 132, 24, 28));
    draw.strokeRoundRect(bx, by, bw, bh, 14, 2, argb(Math.round(255 * a), 255, 214, 112));
    draw.textCenter(T(`【失物提示】${g.name(lb.who)} · ${lb.cause}`), bx + bw * 0.5, by + 6, 12, argb(Math.round(255 * a), 255, 242, 168), 1);
    const show = items.slice(0, 5);
    const slotW = 72;
    const startX = bx + Math.round((bw - show.length * slotW) * 0.5);
    for (let i = 0; i < show.length; i++) {
      const it = show[i];
      const ix = startX + i * slotW;
      if (it.kind === 'card') bank.drawSpriteInBox('Data', 570 + it.id, 0, ix + 14, by + 24, 44, 34);
      else bank.drawSpriteInBox('Panel', 11, it.id + 1, ix + 18, by + 24, 36, 34);
      draw.textFit(T(`${it.name}${it.n > 1 ? `×${it.n}` : ''}`), ix + 2, by + 59, slotW - 4, 10, argb(Math.round(255 * a), 255, 255, 255), 0, 'center');
    }
  }

  /**
   * 1:1 Android 1.4.2 Realtime Live Standings Column (ui/rt-rank.ts + style.css:1118-1141) at Map Top-Right.
   * Unified translucent navy card with flush left-side ▶ collapse ear so StatusStrip stacks cleanly underneath!
   */
  private renderRealtimeStandings(nowMs: number): number {
    const g = this.game;
    if (!this.rt || !g) return BAR_H + 4;

    // In-place compaction of floating ±money popups (zero array allocations)
    if (this.rtRankPops.length > 0) {
      let w = 0;
      for (let i = 0; i < this.rtRankPops.length; i++) {
        const p = this.rtRankPops[i];
        if (nowMs - p.t0 < 1300) {
          if (w !== i) this.rtRankPops[w] = p;
          w++;
        }
      }
      if (w !== this.rtRankPops.length) this.rtRankPops.length = w;
    }
    let moneyChanged = false;
    for (let i = 0; i < g.players.length; i++) {
      const pl = g.players[i];
      const cur = pl.cash + pl.bank;
      const prev = this.rtRankPrevCash.get(pl.id);
      if (prev !== undefined && prev !== cur) {
        moneyChanged = true;
        if (!pl.bankrupt) this.rtRankPops.push({ pid: pl.id, delta: cur - prev, t0: nowMs });
      }
      this.rtRankPrevCash.set(pl.id, cur);
    }

    const rightX = SIDE_X - 6;
    const ry0 = BAR_H + 6;

    if (this.rtRankFolded) {
      const fw = 58, fh = 24;
      const fx = rightX - fw;
      draw.roundRect(fx, ry0 + 1.5, fw, fh, 10, argb(70, 0, 0, 0));
      draw.roundRect(fx, ry0, fw, fh, 10, argb(190, 255, 224, 120));
      draw.roundRect(fx + 1.3, ry0 + 1.3, fw - 2.6, fh - 2.6, 8.7, argb(214, 8, 16, 48));
      const rLbl = T('排名');
      const rTw = texts.measure(rLbl, 12, 0, false);
      const rsx = Math.round(fx + (fw - (7.5 + 3.5 + rTw)) * 0.5);
      const rcy = ry0 + fh * 0.5;
      draw.triIcon(rsx + 3.75, rcy, 7.5, 'left', 0xffffe14a);
      draw.text(rLbl, rsx + 11, Math.round(rcy - texts.inkMid(12, 0)), 12, 0xfffff2a6, 0, false);
      this.rtRankTogRect = { x: fx, y: ry0, w: fw, h: fh };
      return ry0 + fh;
    }

    // Zero-alloc cached sorted player order (re-evaluates O(N) g.wealth() on money change or every 150ms!)
    const order = this.rtOrderBuf;
    if (moneyChanged || order.length !== g.players.length || nowMs >= this.rtRankSortNextMs) {
      this.rtRankSortNextMs = nowMs + 150;
      order.length = 0;
      let hum = 0;
      let cpu = 0;
      for (let i = 0; i < g.players.length; i++) {
        const pl = g.players[i];
        order.push(pl);
        const wl = pl.bankrupt ? -1 : g.wealth(pl);
        this.rtWealthBuf[pl.id] = wl;
        if (g.coop && !pl.bankrupt) {
          if (pl.human) hum += wl;
          else cpu += wl;
        }
      }
      this.rtCoopHum = hum;
      this.rtCoopCpu = cpu;
      // Insertion sort (N <= 8 -> zero comparator closure overhead, O(N) when already sorted!)
      for (let i = 1; i < order.length; i++) {
        const cur = order[i];
        const curRank = (cur.bankrupt ? 2 : g.isBeggar(cur) ? 1 : 0);
        const curW = this.rtWealthBuf[cur.id];
        let j = i - 1;
        while (j >= 0) {
          const prev = order[j];
          const prevRank = (prev.bankrupt ? 2 : g.isBeggar(prev) ? 1 : 0);
          if (prevRank < curRank || (prevRank === curRank && this.rtWealthBuf[prev.id] >= curW)) break;
          order[j + 1] = prev;
          j--;
        }
        order[j + 1] = cur;
      }
    }
    const nOrd = order.length;
    const dense = nOrd > 4;
    const rw = 134;
    const rx = rightX - rw;
    const pad = 4;
    const rowH = dense ? 25 : 29;
    const rowGap = 2;
    const teamH = g.coop ? 20 : 0;
    const cardH = pad * 2 + teamH + nOrd * rowH + Math.max(0, nOrd - 1) * rowGap;

    // Pass 1: Card frame, ear, row highlights, dividers & held-status badge pills (all SDF roundRect/rect batched!)
    const earW = 21, earH = 26;
    const earX = rx - earW;
    const rimCol = argb(145, 175, 212, 255);
    const cardBg = argb(198, 8, 16, 48);
    draw.roundRectSide(earX, ry0 + 2, earW, earH, 8, 'right', argb(65, 0, 0, 0));
    draw.roundRectTopLeftFlat(rx, ry0 + 2, rw, cardH, 10, earH, argb(76, 0, 0, 0));

    draw.roundRectSide(earX, ry0, earW, earH, 8, 'right', rimCol);
    draw.roundRectTopLeftFlat(rx, ry0, rw, cardH, 10, earH, rimCol);

    draw.roundRectSide(earX + 1.2, ry0 + 1.2, earW - 1.2, earH - 2.4, 6.8, 'right', argb(214, 10, 20, 56));
    draw.roundRectTopLeftFlat(rx + 1.2, ry0 + 1.2, rw - 2.4, cardH - 2.4, 8.8, earH - 2.4, cardBg);
    this.rtRankTogRect = { x: earX - 3, y: ry0 - 2, w: earW + 4, h: earH + 4 };

    const rowY0 = ry0 + pad + teamH;
    const avR = dense ? 9.5 : 10.5;
    const avCx = rx + 30;
    const rInt = (avR + 0.5) | 0;
    const ringW = rInt >= 24 ? 3.5 : rInt >= 16 ? 2.5 : rInt >= 10 ? 1.8 : 1.3;
    const innerR = Math.max(4, rInt - ringW);

    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      const rY = rowY0 + i * (rowH + rowGap);
      this.rtRowYBuf[i] = rY;
      const isMe = pl.id === this.rtMeSeat;
      if (isMe && !pl.bankrupt) {
        draw.roundRect(rx + 3.5, rY, rw - 7, rowH, 6.5, argb(195, 255, 220, 88));
        draw.roundRect(rx + 4.7, rY + 1.2, rw - 9.4, rowH - 2.4, 5.3, argb(190, 44, 54, 96));
      } else if (i > 0) {
        draw.rect(rx + 8, rY - 1, rw - 16, 1, argb(34, 200, 224, 255));
      }
      if (g.coop) {
        draw.roundRect(rx + 4, rY + 2, 3, rowH - 4, 1.5, pl.human ? 0xff5aa0ff : 0xffff6a55);
      }
      let heldTxt = '';
      if (!pl.bankrupt) {
        if (pl.hospital > 0) heldTxt = `醫${pl.hospital}`;
        else if (pl.jail > 0) heldTxt = `牢${pl.jail}`;
        else if (pl.abroad > 0) heldTxt = `旅${pl.abroad}`;
        else if (pl.sleep > 0) heldTxt = `眠${pl.sleep}`;
        else if (this.rt.guarded(pl.id)) heldTxt = '盾';
      }
      this.rtHeldTxtBuf[i] = heldTxt;
      if (heldTxt) {
        const bw = heldTxt.length > 1 ? 24 : 15;
        const bh = 13;
        const bx = Math.round(avCx + avR + 4);
        const by = Math.round(rY + rowH * 0.5 - bh * 0.5);
        this.rtBadgeXBuf[i] = bx;
        this.rtBadgeWBuf[i] = bw;
        this.rtBadgeYBuf[i] = by;
        draw.roundRect(bx - 1, by - 1, bw + 2, bh + 2, (bh + 2) * 0.5, pl.hospital > 0 ? 0xffffffff : argb(175, 220, 232, 255));
        draw.roundRect(bx, by, bw, bh, bh * 0.5, pl.hospital > 0 ? 0xffd82424 : 0xff243054);
      }
    }
    if (g.coop) {
      draw.rect(rx + 6, ry0 + pad + teamH - 2, rw - 12, 1, argb(55, 190, 220, 255));
    }

    // Pass 2: Ear triangle + ALL circular avatars batched by layer (shadows -> colored rings -> inner discs -> faces = 1 face draw!)
    draw.triIcon(earX + earW * 0.5, ry0 + earH * 0.5, 7.5, 'right', 0xffffe14a);
    const shCol = argb(76, 0, 0, 0);
    for (let i = 0; i < nOrd; i++) {
      const iy = (this.rtRowYBuf[i] + rowH * 0.5 + 0.5) | 0;
      draw.circle(avCx, iy + 1.2, rInt + 1.0, shCol);
    }
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      const iy = (this.rtRowYBuf[i] + rowH * 0.5 + 0.5) | 0;
      const ch = CHARACTERS[pl.character];
      draw.circle(avCx, iy, rInt, rgb(ch?.color ?? 0x4b95f5, pl.bankrupt ? 130 : 255));
    }
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (pl.bankrupt) continue;
      const iy = (this.rtRowYBuf[i] + rowH * 0.5 + 0.5) | 0;
      draw.circle(avCx, iy, innerR, 0xffffffff);
    }
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (!pl.bankrupt) continue;
      const iy = (this.rtRowYBuf[i] + rowH * 0.5 + 0.5) | 0;
      draw.circle(avCx, iy, innerR, argb(130, 255, 255, 255));
    }
    for (let i = 0; i < nOrd; i++) {
      const iy = (this.rtRowYBuf[i] + rowH * 0.5 + 0.5) | 0;
      draw.circlePortraitFace(order[i].character, avCx, iy, rInt);
    }

    // Pass 3: ALL text grouped strictly by tint color (merges ~32 text draws -> ~5 draws in shared text atlas!)
    const ink12 = texts.inkMid(12, 0);
    const ink11 = texts.inkMid(11, 0);
    const ink10 = texts.inkMid(10, 0);
    const ink9 = texts.inkMid(9, 0);
    const valRight = rx + rw - 7;

    if (g.coop) {
      draw.textFit(T(`我${shortMoney(this.rtCoopHum)} 敵${shortMoney(this.rtCoopCpu)}`), rx + 5, Math.round(ry0 + pad + 9 - ink10), rw - 10, 10, 0xffffef96, 0, 'center');
    }
    // 3a. Gold rank numbers (non-bankrupt grouped together)
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (pl.bankrupt) continue;
      const rkStr = g.isBeggar(pl) ? '-' : String(i + 1);
      draw.textCenter(rkStr, rx + 12, Math.round(this.rtRowYBuf[i] + rowH * 0.5 - ink12), 12, 0xffffe14a, 0, false);
    }
    // 3b. Pre-measure cash/bank strings & draw ALL blue '現'/'存' labels in 1 batch!
    const lblXian = T('現');
    const lblCun = T('存');
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (pl.bankrupt) continue;
      const cashVal = T(shortMoney(pl.cash));
      const bankVal = T(shortMoney(pl.bank));
      const cashW = texts.measure(cashVal, 11, 0, false);
      const bankW = texts.measure(bankVal, 11, 0, false);
      this.rtCashValBuf[i] = cashVal;
      this.rtBankValBuf[i] = bankVal;
      this.rtCashWBuf[i] = cashW;
      this.rtBankWBuf[i] = bankW;
      const rY = this.rtRowYBuf[i];
      draw.textRight(lblXian, valRight - cashW - 2, Math.round(rY + rowH * 0.28 - ink10), 10, 0xff9ec2f8, 0, false);
      draw.textRight(lblCun, valRight - bankW - 2, Math.round(rY + rowH * 0.74 - ink10), 10, 0xff9ec2f8, 0, false);
    }
    // 3c. ALL white cash values + held-status badge captions in 1 batch!
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (pl.bankrupt) continue;
      draw.textRight(this.rtCashValBuf[i], valRight, Math.round(this.rtRowYBuf[i] + rowH * 0.28 - ink11), 11, 0xffffffff, 0, false);
      const heldTxt = this.rtHeldTxtBuf[i];
      if (heldTxt) {
        draw.textCenter(T(heldTxt), this.rtBadgeXBuf[i] + this.rtBadgeWBuf[i] * 0.5, Math.round(this.rtBadgeYBuf[i] + 6.5 - ink9), 9, 0xffffffff, 0, false);
      }
    }
    // 3d. ALL light-blue bank values in 1 batch!
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      if (pl.bankrupt) continue;
      draw.textRight(this.rtBankValBuf[i], valRight, Math.round(this.rtRowYBuf[i] + rowH * 0.74 - ink11), 11, 0xffd8ecff, 0, false);
    }
    // 3e. Bankrupt rows + floating ±money popups
    for (let i = 0; i < nOrd; i++) {
      const pl = order[i];
      const rowCy = this.rtRowYBuf[i] + rowH * 0.5;
      if (pl.bankrupt) {
        draw.textCenter('-', rx + 12, Math.round(rowCy - ink12), 12, argb(130, 255, 225, 74), 0, false);
        draw.textRight(T('破產'), valRight, Math.round(rowCy - ink11), 11, argb(180, 170, 182, 204), 0, false);
      }
      if (this.rtRankPops.length > 0) {
        const popX = i === 0 ? earX - 4 : rx - 5;
        for (let pi = 0; pi < this.rtRankPops.length; pi++) {
          const pop = this.rtRankPops[pi];
          if (pop.pid !== pl.id) continue;
          const u = Math.min(1, (nowMs - pop.t0) / 1300);
          const alpha = Math.round((1 - u * u) * 255);
          const pTxt = `${pop.delta > 0 ? '+' : '-'}${shortMoney(Math.abs(pop.delta))}`;
          draw.textRight(
            pTxt,
            popX,
            Math.round(rowCy - ink12 - u * 16),
            12,
            pop.delta > 0 ? argb(alpha, 108, 255, 148) : argb(alpha, 255, 118, 112),
            1,
            false,
          );
        }
      }
    }

    return ry0 + cardH;
  }

  private renderRealtimeHud(nowMs: number, rightTopBottomY: number) {
    const rt = this.rt;
    const g = this.game;
    if (!rt || !g) return;

    const dayFrac = (rt.now % RT.day) / RT.day;
    const len = rt.opts.length;

    // 1. Upstream Android 1.4.2 Pause Pill (.view-tools .rt-away-btn, style.css:1052) right beside top-left View Tools!
    // Replaces the old redundant top-center bar so top-center stays wide open for alerts & zero collision with top-right!
    {
      const pw = 54, ph = 32;
      const px = 131;
      const basePy = BAR_H + 9;
      const isDown =
        input.touchDown &&
        input.touchX >= px &&
        input.touchX <= px + pw &&
        input.touchY >= basePy &&
        input.touchY <= basePy + ph;
      const py = basePy + (isDown ? 2 : 0);
      this.rtPauseRect = { x: px, y: basePy, w: pw, h: ph };

      // Silky 3-layer golden candy pill matching the 3 circular view-tool buttons beside it
      draw.roundRect(px, py + 2.5, pw, ph, 16, this.rtPaused ? 0xff227a3e : 0xffb87b08);
      draw.roundRect(px, py, pw, ph, 16, 0xffffffff);
      draw.roundRectGradV(
        px + 2,
        py + 2,
        pw - 4,
        ph - 4,
        14,
        this.rtPaused ? 0xff9ef7b8 : 0xfffff5be,
        this.rtPaused ? 0xff3ec46c : 0xffffcf4a,
      );
      const pLbl = T(this.rtPaused ? '繼續' : '暫停');
      draw.textCenter(pLbl, px + pw * 0.5, Math.round(py + ph * 0.5 - texts.inkMid(13, 0)), 13, this.rtPaused ? 0xff0d3c1e : 0xff5a2d00, 0, false);
    }

    // 2. Android 1.4.2 Illustrated Golden Stopwatch at bottom-left (ui/rt-clock.ts: maps/remake/rt/clock-*.png!)
    {
      const swSize = 88;
      const swCx = 50;
      const swCy = SCREEN_H - 61;
      const faceTex = bank.pic('maps/remake/rt/clock-face.png', false);
      const handTex = bank.pic('maps/remake/rt/clock-hand.png', false);
      if (faceTex && handTex) {
        draw.quad(faceTex.id, Math.round(swCx - swSize * 0.5), Math.round(swCy - swSize * 0.5), swSize, swSize);
        const hr = swSize * 0.5;
        const hang = dayFrac * Math.PI * 2;
        const hc = Math.cos(hang) * hr;
        const hs = Math.sin(hang) * hr;
        draw.quad4v(
          handTex.id,
          swCx - hc + hs, swCy - hs - hc,
          swCx + hc + hs, swCy + hs - hc,
          swCx - hc - hs, swCy - hs + hc,
          swCx + hc - hs, swCy + hs + hc,
          0, 0, 1, 1,
          0xffffffff,
          false,
        );
      } else {
        const swR = 30;
        draw.circle(swCx, swCy + 2, swR + 4, argb(95, 0, 0, 0));
        draw.circle(swCx, swCy, swR + 3, 0xffc68214);
        draw.circle(swCx, swCy, swR + 1, 0xffffdf66);
        draw.circle(swCx, swCy, swR - 2, 0xfffffbf0);
        const handAng = dayFrac * Math.PI * 2 - Math.PI * 0.5;
        draw.smoothLine(swCx, swCy, swCx + Math.cos(handAng) * (swR - 6), swCy + Math.sin(handAng) * (swR - 6), 2.4, 0xffd8242a);
      }
      const remSec = Math.max(0, Math.ceil((len ? len - rt.now : rt.now) / 1000));
      const late = len > 0 && remSec <= 60;
      const swKey = (remSec << 1) | (len ? 1 : 0);
      if (swKey !== this.rtSwKey) {
        this.rtSwKey = swKey;
        this.rtSwStr = `${len ? '剩 ' : ''}${Math.floor(remSec / 60)}:${String(remSec % 60).padStart(2, '0')}`;
        this.rtSwW = Math.max(66, Math.ceil(texts.measure(this.rtSwStr, 12, 0, false)) + 18);
      }
      const capStr = this.rtSwStr;
      const capW = this.rtSwW;
      const capH = 22;
      const capY = SCREEN_H - 30; // bottom y = 536 (8px clean margin from screen bottom, aligned with watch bar!)
      draw.roundRect(swCx - capW * 0.5, capY, capW, capH, 11, late ? 0xffffa0a0 : 0xffffd85a);
      draw.roundRect(swCx - capW * 0.5 + 1.2, capY + 1.2, capW - 2.4, capH - 2.4, 9.8, late ? 0xffc8261d : argb(214, 38, 20, 4));
      draw.textCenter(capStr, swCx, Math.round(capY + capH * 0.5 - texts.inkMid(12, 0)), 12, late ? 0xfffff2a6 : 0xffffffff, 0, false);
    }

    // Pre-calculate bottom-right cooldown status pill width (10Hz quantized cache -> zero 60Hz string allocs!)
    const me = g.players[this.rtMeSeat];
    let cdText = '';
    let cdW = 0;
    if (me && !me.bankrupt && !this.turnPrompt) {
      const rollLeft = Math.max(0, rt.readyAt(this.rtMeSeat) - rt.now);
      const cardLeft = Math.max(0, rt.cardReadyAt(this.rtMeSeat) - rt.now);
      const rollQ = rollLeft > 0 && Number.isFinite(rollLeft) ? Math.round(rollLeft / 100) : 0;
      const cardS = cardLeft > 0 ? Math.ceil(cardLeft / 1000) : 0;
      const langKey = `${lang.mode}:${lang.eraTheme}`;
      if (rollQ !== this.rtCdRollQ || cardS !== this.rtCdCardS || langKey !== this.rtCdLangKey) {
        this.rtCdRollQ = rollQ;
        this.rtCdCardS = cardS;
        this.rtCdLangKey = langKey;
        const pCard = cardS > 0 ? `卡具 ${cardS}s` : '卡具可用';
        this.rtCdText = T(rollQ > 0 ? `冷卻 ${(rollQ / 10).toFixed(1)}s · ${pCard}` : pCard);
        this.rtCdW = Math.max(104, Math.ceil(texts.measure(this.rtCdText, 12, 0, false)) + 24);
      }
      cdText = this.rtCdText;
      cdW = this.rtCdW;
    }

    // 3. Borderless Fading Realtime Event Stream + Compact Watch Filter at Top-Left (right below View Tools & Pause)
    // Zero per-frame allocations + layered pass batching so the map stays airy AND GXM draws stay minimal!
    {
      const feedX = 12;
      const watchY = BAR_H + 46; // y = 92..116 (6px below View Tools & Pause pill; clear of top-center alerts!)
      const others = this.rtOthersBuf;
      others.length = 0;
      for (let i = 0; i < g.players.length; i++) {
        if (g.players[i].id !== this.rtMeSeat) others.push(g.players[i]);
      }
      const watchH = others.length > 0 ? 24 : 0;

      // Compact translucent 「看 [avatars] 全部」 filter capsule aligned flush with View Tools at x = 12
      this.rtWatchRects.length = 0;
      if (others.length > 0) {
        const shownN = Math.min(7, others.length);
        const faceStep = 21;
        const allW = 34;
        const capW = 8 + 16 + shownN * faceStep + 3 + allW + 6;
        const watchCy = watchY + watchH * 0.5;
        const allOn = this.rtWatched.size === others.length;
        const fx0 = feedX + 24;
        const ax = fx0 + shownN * faceStep + 2;
        const ay = watchCy - 8.5;

        // Pass A: Capsule + 全部 pill (roundRect batch)
        draw.roundRect(feedX, watchY, capW, watchH, 12, argb(122, 175, 212, 255));
        draw.roundRect(feedX + 1.1, watchY + 1.1, capW - 2.2, watchH - 2.2, 10.9, argb(168, 10, 20, 56));
        draw.roundRect(ax, ay, allW, 17, 8.5, allOn ? 0xffffbf2e : argb(46, 255, 255, 255));

        // Pass B: Avatar outer rings + shadows + colored borders + inner discs -> ALL faces in 1 batch!
        const rOut = 9.6;
        const rAv = 8; // (8.2 + 0.5) | 0
        const innerR = Math.max(4, rAv - 1.3);
        const iy = (watchCy + 0.5) | 0;
        for (let i = 0; i < shownN; i++) {
          const o = others[i];
          const fx = fx0 + i * faceStep;
          const fcx = fx + 9;
          const on = this.rtWatched.has(o.id);
          draw.circle(fcx, watchCy, rOut, on ? 0xffffe14a : argb(85, 160, 184, 224));
          this.rtWatchRects.push({ id: o.id, rect: { x: fx - 1, y: watchY, w: 20, h: watchH } });
        }
        const avSh = argb(76, 0, 0, 0);
        for (let i = 0; i < shownN; i++) {
          draw.circle(fx0 + i * faceStep + 9, iy + 1.2, rAv + 1.0, avSh);
        }
        for (let i = 0; i < shownN; i++) {
          const o = others[i];
          const on = this.rtWatched.has(o.id);
          const ch = CHARACTERS[o.character];
          draw.circle(fx0 + i * faceStep + 9, iy, rAv, rgb(ch?.color ?? 0x4888d8, on ? 255 : 130));
        }
        for (let i = 0; i < shownN; i++) {
          const o = others[i];
          const on = this.rtWatched.has(o.id);
          draw.circle(fx0 + i * faceStep + 9, iy, innerR, on ? 0xffffffff : argb(135, 170, 185, 210));
        }
        for (let i = 0; i < shownN; i++) {
          draw.circlePortraitFace(others[i].character, fx0 + i * faceStep + 9, iy, rAv);
        }

        // Pass C: Watch bar labels
        draw.text(T('看'), feedX + 8, Math.round(watchCy - texts.inkMid(11, 0)), 11, 0xffffe14a, 0, false);
        draw.textCenter(T('全部'), ax + allW * 0.5, Math.round(watchCy - texts.inkMid(10, 0)), 10, allOn ? 0xff5a2d00 : 0xffffffff, 0, false);
        this.rtWatchRects.push({ id: -1, rect: { x: ax - 2, y: watchY, w: allW + 4, h: watchH } });
      }

      // Borderless fading live stream right below 「看」 (hidden only while left Card drawer is open)
      if (this.rtQuickOpen !== 'card') {
        const LIFE_MS = 11500;
        const FADE_START_MS = 7200;
        const POS_FADE = [1.0, 0.88, 0.70, 0.46, 0.24] as const;
        // Zero-alloc backward scan for up to 5 visibly active live log lines (newest at index 0!)
        const visible = this.rtVisibleLogBuf;
        visible.length = 0;
        for (let i = this.rtLog.length - 1; i >= 0 && visible.length < 5; i--) {
          const l = this.rtLog[i];
          if (!(l.who < 0 || l.who === this.rtMeSeat || this.rtWatched.has(l.who))) continue;
          const age = Math.max(0, this.rtClockMs - l.at);
          if (age >= LIFE_MS) continue;
          const timeFade = age <= FADE_START_MS ? 1 : Math.max(0, 1 - Math.pow((age - FADE_START_MS) / (LIFE_MS - FADE_START_MS), 1.6));
          if (timeFade * (POS_FADE[visible.length] ?? 0.18) * 255 < 6) continue;
          visible.push(l);
        }
        if (visible.length > 0) {
          const feedY0 = watchH > 0 ? watchY + watchH + 6 : watchY;
          this.renderLiveEventFeed(visible, this.rtClockMs, feedX, feedY0, this.rtMeSeat, 296);
        }
      }
    }

    // 4. Android 1.4.2 Flush-Edge Vertical Quick Card / Tool Drawers (ui/rt-quick.ts, style.css:1143-1161)
    // Strictly bounded within [0..SIDE_X] — tab centered on straight vertical drawer wall (ZERO overhang & ZERO corner gap!)
    this.rtQuickItemRects.length = 0;
    this.rtQuickCardTabRect = null;
    this.rtQuickToolTabRect = null;
    const meQ = g.players[this.rtMeSeat];
    if (meQ && !meQ.bankrupt) {
      const tabW = 26, tabH = 64, tabR = 9;
      const drawerW = 224, drawerR = 10;
      const baseTabY = 236;
      const ink12 = texts.inkMid(12, 0);

      // Left Card Drawer + flush fold tab (卡 / 片 / ◀▶)
      const cOpen = this.rtQuickOpen === 'card';
      let cTabY = baseTabY;
      if (cOpen) {
        const cards = meQ.cards.slice(0, 12);
        const rows = Math.max(1, Math.ceil(cards.length / 3));
        // dh >= 88 guarantees >= 68px straight vertical edge (drawerR=10 top/bottom) > tabH=64!
        const dh = 88 + (rows - 1) * 68;
        const minDy = BAR_H + 78; // 8px below top-left 「看」 capsule (y=92..116)
        const maxBottom = SCREEN_H - 112; // 7px above bottom-left stopwatch (top y=439)
        const anchorCy = baseTabY + tabH * 0.5;
        const dy = Math.round(Math.max(minDy, Math.min(maxBottom - dh, anchorCy - dh * 0.5)));
        cTabY = Math.round(dy + (dh - tabH) * 0.5);

        draw.roundRectSide(0, dy, drawerW, dh, drawerR, 'left', 0xffffd85a);
        draw.roundRectSide(0, dy + 1.6, drawerW - 1.6, dh - 3.2, drawerR - 1.6, 'left', argb(232, 12, 26, 66));
        if (!cards.length) {
          draw.textCenter(T('目前沒有卡片'), (drawerW - 1.6) * 0.5, Math.round(dy + dh * 0.5 - texts.inkMid(13, 0)), 13, 0xffa8c4ee, 0, false);
        } else {
          for (let i = 0; i < cards.length; i++) {
            const cid = cards[i];
            const ix = 9 + (i % 3) * 70;
            const iy = dy + 13 + Math.floor(i / 3) * 68;
            draw.roundRect(ix, iy, 64, 62, 8, 0xffe8b44c);
            draw.roundRect(ix + 1.2, iy + 1.2, 61.6, 59.6, 6.8, argb(228, 255, 248, 228));
            bank.drawSpriteInBox('Data', 570 + cid, 0, ix + 10, iy + 3, 44, 38);
            draw.textFit(T(cardName(cid)), ix + 2, iy + 44, 60, 10, 0xff4a2808, 0, 'center');
            this.rtQuickItemRects.push({ kind: 'card', value: i, rect: { x: ix, y: iy, w: 64, h: 62 } });
          }
        }
      }
      const cTabX = cOpen ? drawerW : 0;
      const cRim = cOpen ? 0xffffd85a : argb(180, 255, 224, 120);
      const cBg = cOpen ? 0xffd84238 : argb(208, 10, 22, 58);
      // When expanded, weld tab gold rim 1.2px into drawer's solid gold right border so join is 100% seamless!
      draw.roundRectSide(cOpen ? cTabX - 1.2 : cTabX, cTabY, cOpen ? tabW + 1.2 : tabW, tabH, tabR, 'left', cRim);
      draw.roundRectSide(cTabX, cTabY + 1.4, tabW - 1.4, tabH - 2.8, tabR - 1.4, 'left', cBg);
      const cCx = cTabX + (tabW - 1.4) * 0.5;
      draw.textCenter(T('卡'), cCx, Math.round(cTabY + 15 - ink12), 12, 0xffffe878, 0, false);
      draw.textCenter(T('片'), cCx, Math.round(cTabY + 32 - ink12), 12, 0xffffe878, 0, false);
      draw.triIcon(cCx, cTabY + 49, 7.2, cOpen ? 'left' : 'right', 0xfffff2a6);
      this.rtQuickCardTabRect = { x: cTabX - 2, y: cTabY - 2, w: tabW + 6, h: tabH + 4 };

      // Right Tool Drawer + flush fold tab (◀▶ / 道 / 具)
      const tOpen = this.rtQuickOpen === 'tool';
      let tTabY = Math.round(Math.min(SCREEN_H - 126 - tabH, Math.max(baseTabY, rightTopBottomY + 10)));
      if (tOpen) {
        const ownedTools = TOOLS.filter(t => meQ.tools[t.id - 1] > 0).slice(0, 12);
        const rows = Math.max(1, Math.ceil(ownedTools.length / 3));
        const dh = 88 + (rows - 1) * 68;
        const maxBottom = SCREEN_H - 122; // strictly above bottom-right cooldown mascot (top y=425)
        const minDy = Math.max(BAR_H + 54, Math.min(rightTopBottomY + 6, maxBottom - dh));
        const anchorCy = tTabY + tabH * 0.5;
        const dy = Math.round(Math.max(minDy, Math.min(maxBottom - dh, anchorCy - dh * 0.5)));
        tTabY = Math.round(dy + (dh - tabH) * 0.5);
        const dx = SIDE_X - drawerW;

        draw.roundRectSide(dx, dy, drawerW, dh, drawerR, 'right', 0xffffd85a);
        draw.roundRectSide(dx + 1.6, dy + 1.6, drawerW - 1.6, dh - 3.2, drawerR - 1.6, 'right', argb(232, 12, 26, 66));
        if (!ownedTools.length) {
          draw.textCenter(T('目前沒有道具'), dx + 1.6 + (drawerW - 1.6) * 0.5, Math.round(dy + dh * 0.5 - texts.inkMid(13, 0)), 13, 0xffa8c4ee, 0, false);
        } else {
          for (let i = 0; i < ownedTools.length; i++) {
            const td = ownedTools[i];
            const cnt = meQ.tools[td.id - 1];
            const ix = dx + 11 + (i % 3) * 70;
            const iy = dy + 13 + Math.floor(i / 3) * 68;
            draw.roundRect(ix, iy, 64, 62, 8, 0xffe8b44c);
            draw.roundRect(ix + 1.2, iy + 1.2, 61.6, 59.6, 6.8, argb(228, 255, 248, 228));
            bank.drawSpriteInBox('Panel', 11, td.id + 1, ix + 12, iy + 4, 40, 38);
            if (cnt > 1) {
              draw.roundRect(ix + 40, iy + 2, 22, 14, 7, 0xffd02424);
              draw.textCenter(`×${cnt}`, ix + 51, Math.round(iy + 9 - texts.inkMid(9, 0)), 9, 0xffffffff, 0, false);
            }
            draw.textFit(T(td.name), ix + 2, iy + 44, 60, 10, 0xff4a2808, 0, 'center');
            this.rtQuickItemRects.push({ kind: 'tool', value: td.id, rect: { x: ix, y: iy, w: 64, h: 62 } });
          }
        }
      }
      const tTabX = tOpen ? SIDE_X - drawerW - tabW : SIDE_X - tabW;
      const tRim = tOpen ? 0xffffd85a : argb(180, 255, 224, 120);
      const tBg = tOpen ? 0xffd84238 : argb(208, 10, 22, 58);
      draw.roundRectSide(tTabX, tTabY, tOpen ? tabW + 1.2 : tabW, tabH, tabR, 'right', tRim);
      draw.roundRectSide(tTabX + 1.4, tTabY + 1.4, tabW - 1.4, tabH - 2.8, tabR - 1.4, 'right', tBg);
      const tCx = tTabX + (tabW + 1.4) * 0.5;
      draw.triIcon(tCx, tTabY + 15, 7.2, tOpen ? 'right' : 'left', 0xfffff2a6);
      draw.textCenter(T('道'), tCx, Math.round(tTabY + 32 - ink12), 12, 0xffffe878, 0, false);
      draw.textCenter(T('具'), tCx, Math.round(tTabY + 49 - ink12), 12, 0xffffe878, 0, false);
      this.rtQuickToolTabRect = { x: tTabX - 4, y: tTabY - 2, w: tabW + 6, h: tabH + 4 };
    }

    // 5. Android 1.4.2 Animated Character Wait Badge (ui/rt-cool.ts: wait-{char}-{a,b}.png + 3-2-1 glyph) & Cooldown Pill
    if (me && !me.bankrupt && !this.turnPrompt) {
      const cdh = 22;
      const cdy = SCREEN_H - 30; // y = 514..536 (exact same height & baseline as bottom-left stopwatch pill!)
      const pillTop = cdText && cdW > 0 ? cdy : SCREEN_H - 8;
      const rollLeft = Math.max(0, rt.readyAt(this.rtMeSeat) - rt.now);
      if (rollLeft > 0 && Number.isFinite(rollLeft)) {
        const nums = RT_COUNT_MAP[me.character] ?? RT_COUNT_FALLBACK;
        const stepN = Math.max(1, Math.min(3, Math.ceil((rollLeft / Math.max(1, RT.cool)) * 3)));
        const glyph = nums[3 - stepN] ?? String(stepN);
        const charCol = CHARACTERS[me.character]?.color ?? 0x4888d8;
        // Anchor steadily centered above bottom-right pill with crisp >= 6px gap above pillTop (ZERO overlap!)
        const mcx = SIDE_X - 82;

        const frameChar = Math.floor(nowMs / 350) % 2 === 0 ? 'a' : 'b';
        const waitPath = `maps/remake/rt/wait-${me.character}-${frameChar}.png`;
        const waitTex = bank.pic(waitPath, false);
        if (waitTex) {
          const wsz = 84;
          const mascotY = pillTop - 5 - wsz; // y = 425..509 (boots clear above pillTop=514!)
          const mcy = mascotY + wsz * 0.5;
          draw.softGlowCircle(mcx, mcy + 2, 42, charCol, 88, false);
          draw.quad(waitTex.id, Math.round(mcx - wsz * 0.5), mascotY, wsz, wsz);
          const bR = 18;
          const bCx = mcx + 30;
          const bCy = pillTop - 6 - bR; // y = 472..508 (6px clean gap above pillTop=514!)
          draw.circle(bCx, bCy + 1.5, bR + 0.5, argb(96, 0, 0, 0));
          draw.circle(bCx, bCy, bR, 0xffffffff);
          draw.circle(bCx, bCy, bR - 2.5, rgb(charCol, 255));
          draw.textCenter(glyph, bCx, Math.round(bCy - texts.inkMid(17, 1)), 17, 0xfffff488, 1, false);
        } else {
          const mr = 30;
          const mcy = pillTop - 8 - mr;
          const pulse = 1 + 0.06 * Math.sin(nowMs * 0.014);
          draw.softGlowCircle(mcx, mcy, mr * 1.38, charCol, 105, false);
          draw.circle(mcx, mcy, mr * pulse, 0xffffffff);
          draw.circle(mcx, mcy, (mr - 3.2) * pulse, rgb(charCol, 245));
          draw.circle(mcx, mcy, (mr - 7.5) * pulse, argb(220, 14, 24, 56));
          draw.circlePortrait(me.character, mcx, mcy - mr + 4, 12, rgb(charCol, 255), 0xffffffff);
          draw.textCenter(glyph, mcx, Math.round(mcy - texts.inkMid(24, 1)), 24, 0xfffff488, 1, false);
        }
      }

      if (cdText && cdW > 0) {
        const cdx = SIDE_X - cdW - 8;
        draw.roundRect(cdx, cdy, cdW, cdh, 11, argb(150, 175, 212, 255));
        draw.roundRect(cdx + 1.2, cdy + 1.2, cdW - 2.4, cdh - 2.4, 9.8, argb(206, 12, 26, 68));
        draw.textCenter(cdText, cdx + cdW * 0.5, Math.round(cdy + cdh * 0.5 - texts.inkMid(12, 0)), 12, 0xfffff29a, 0, false);
      }
    }

    // 6. Incoming Realtime Alert Feed (zero-alloc tail loop, centered between top-left 暫停 & top-right .rt-rank!)
    if (this.rtAlerts.length > 0) {
      const alertLeft = 194;
      const alertRight = this.rtRankFolded ? SIDE_X - 74 : SIDE_X - 168;
      const alertCenter = Math.round((alertLeft + alertRight) * 0.5);
      const alertMaxW = Math.max(200, alertRight - alertLeft - 8);
      const ink12 = texts.inkMid(12, 0);
      // Find up to 2 most-recent non-expired alerts without allocating
      let idx0 = -1;
      let idx1 = -1;
      for (let i = this.rtAlerts.length - 1; i >= 0; i--) {
        if (nowMs < this.rtAlerts[i].until) {
          if (idx1 < 0) idx1 = i;
          else {
            idx0 = i;
            break;
          }
        }
      }
      const nShow = idx0 >= 0 ? 2 : idx1 >= 0 ? 1 : 0;
      for (let k = 0; k < nShow; k++) {
        const a = this.rtAlerts[nShow === 2 ? (k === 0 ? idx0 : idx1) : idx1];
        const ay = BAR_H + 10 + k * 29;
        const ah = 25;
        const atxt = T(a.text);
        const aw = Math.min(alertMaxW, Math.ceil(texts.measure(atxt, 12, 0, false)) + 26);
        const ax = Math.round(alertCenter - aw * 0.5);
        const bg = a.tone === 'good' ? argb(224, 18, 92, 48) : a.tone === 'bad' ? argb(228, 140, 24, 34) : argb(218, 18, 44, 108);
        const bd = a.tone === 'good' ? 0xff78f4a6 : a.tone === 'bad' ? 0xffff968e : 0xff8fb8ff;
        draw.roundRect(ax, ay, aw, ah, 12.5, bd);
        draw.roundRect(ax + 1.4, ay + 1.4, aw - 2.8, ah - 2.8, 11.1, bg);
        draw.textFit(atxt, ax + 10, Math.round(ay + ah * 0.5 - ink12), aw - 20, 12, 0xffffffff, 0, 'center', false);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Master 60 FPS Frame Loop (strictly obeying M58 pre-frame upload contract)
  // -------------------------------------------------------------------------
  frame() {
    globalThis.__r4TickTimers?.();
    const dtMs = host.dt();
    this.frameDtMs = dtMs;
    const nowMs = host.now();
    input.update(nowMs);

    // FPS & VRAM meter
    this.fpsAcc += dtMs;
    this.fpsFrames++;
    if (this.fpsAcc >= 500) {
      this.fps = Math.round((this.fpsFrames * 1000) / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }

    // Silent deferred Slot-0 auto-save once human turn camera glide has completely settled
    const isLoadingMap = this.loadingOverlay !== null && !this.loadingOverlay.isDone;
    const gliding = this.screen === 'game' && this.board.isGliding;
    if (gliding && this.pendingAutoSaveAt > 0) {
      this.pendingAutoSaveAt = Math.max(this.pendingAutoSaveAt, nowMs + 500);
    }
    if (
      this.pendingAutoSaveAt > 0 &&
      nowMs >= this.pendingAutoSaveAt &&
      this.screen === 'game' &&
      this.game &&
      this.turnPrompt &&
      !gliding &&
      !isLoadingMap &&
      !this.modal &&
      !this.pauseModal
    ) {
      this.pendingAutoSaveAt = 0;
      writeAutoSave(this.game, this.world);
    }

    // M58 STEP 1: Off-thread Core 1/2 texture worker polling (< 0.25ms BC3/BC1 upload!) + non-blocking prefetch dispatch!
    if (isLoadingMap) {
      bank.pumpPreFrame(8.0, 8, true, true);
    } else {
      bank.pumpPreFrame(gliding ? 3.0 : 5.5, gliding ? 4 : 6, true, true);
    }

    const tJs0 = host.now();
    // M58 STEP 2: Collect frame draw commands & allocate text handles (still outside scene)
    draw.beginCollect(input.frameSerial);

    if (this.screen === 'title') {
      this.titleFlow.update(dtMs, nowMs);
      this.titleFlow.render(nowMs);
    } else if (this.game && this.art) {
      if (this.loadingOverlay) {
        const lo = this.loadingOverlay;
        lo.update(dtMs, nowMs);
        if (lo.isDone) {
          this.loadingOverlay = null;
          host.gc_hint?.();
        } else {
          if (lo.isRevealing) {
            // Board is 100% preloaded: draw complete live board & HUD underneath the smooth 280ms fade-out curtain!
            this.board.render(nowMs);
            this.renderHud(nowMs);
          }
          lo.render(nowMs);
        }
      }
      if (!this.loadingOverlay) {
        if (this.rt) {
          this.tickRealtime(dtMs, nowMs);
        }
        const activeOverlay = this.pauseModal ?? this.modal;
        const isOpaqueNow = !!activeOverlay?.opaqueFullScreen;
        // Smooth post-minigame / post-fullscreen-modal return: clamp first 4 camera frames + 180ms silky fade-in!
        if (this.wasOpaqueOverlay && !isOpaqueNow) {
          this.board.resetFrameClock(4);
          this.boardRevealUntil = nowMs + 180;
          this.boardRevealDur = 180;
          host.gc_hint?.();
        }
        this.wasOpaqueOverlay = isOpaqueNow;

        const rtClk = this.rt ? this.rtClockMs : undefined;
        this.board.focusY = activeOverlay?.focusY ?? 0.54;
        if (!activeOverlay) {
          this.updateTurnHud();
          this.board.update(dtMs, nowMs, this.rtPaused, false, this.rtPaused, rtClk);
        } else {
          // In Realtime mode, keep rivals' movement & clock animating smoothly behind decision modals!
          const pauseBoard = !!this.pauseModal || this.rtPaused || !this.rt;
          const wxCovered = isOpaqueNow;
          const wxFreeze = !!this.pauseModal || this.rtPaused;
          this.board.update(dtMs, nowMs, pauseBoard, wxCovered, wxFreeze, rtClk);
          activeOverlay.update(dtMs, nowMs);
        }

        if (this.screen !== 'game' || !this.game || !this.art) {
          if (this.screen === 'title') this.titleFlow.render(nowMs);
        } else if (isOpaqueNow && activeOverlay) {
          activeOverlay.render(nowMs);
        } else {
          this.board.render(nowMs);
          this.renderHud(nowMs);
          activeOverlay?.render(nowMs);
          if (nowMs < this.boardRevealUntil) {
            const u = Math.max(0, Math.min(1, (this.boardRevealUntil - nowMs) / Math.max(1, this.boardRevealDur)));
            const a = Math.round(u * u * 165);
            if (a > 3) draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(a, 11, 36, 39));
          }
        }
      }
    }
    this.lastJsMs = host.now() - tJs0;

    if (input.dbgOverlay) {
      const mb = (host.tex_bytes() / (1024 * 1024)).toFixed(1);
      const pf = host.perf ? host.perf() : [0, 0, 0, 0, 0, 0];
      const dbg = `FPS:${this.fps} | JS:${this.lastJsMs.toFixed(1)} P:${pf[0].toFixed(1)} F:${pf[1].toFixed(1)} E:${pf[2].toFixed(1)}ms | D:${pf[3]} B:${pf[4]}(${pf[5]}q) | ${mb}MB | C:${draw.cmdCount}`;
      draw.rect(6, SCREEN_H - 22, 540, 18, argb(210, 0, 0, 0));
      draw.text(dbg, 12, SCREEN_H - 20, 12, 0xff7effa8, 1, false);
    }

    // M58 STEP 3: Upload dirty font atlases, open GXM scene, flush command buffer, close scene!
    draw.submitFrame(0xff0b2427);
  }
}

const app = new Rich4VitaApp();
(globalThis as unknown as { __r4App: Rich4VitaApp }).__r4App = app;
(globalThis as unknown as { __r4Frame: () => void }).__r4Frame = () => app.frame();
