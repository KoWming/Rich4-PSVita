/**
 * Upstream-Faithful Title Screen, 960x540 New-Game Sheet (.msg.sheet.ng-sheet),
 * 7-Slot Save/Load Manager (.slot-row), System Options, Controls Guide, and Pause Menu.
 */
import {
  argb,
  bank,
  BTN,
  draw,
  host,
  input,
  lang,
  rgb,
  SCREEN_H,
  SCREEN_W,
  T,
  texts,
} from './bridge';
import { audio, Theme } from './audio';
import { collectionSummary, createCollectionModal, invalidateCollectionCache } from './collection';
import { getPlayableMaps, loadMapArt, loadRawMapData, mapNameOf, mapStockNamesOf, type VitaMapInfo } from './maps';
import { drawCardArt, drawPortrait, drawToolArt, money, type ModalView } from './modals';
import { CHARACTERS } from '../../upstream/game/src/core/characters';
import { CARDS, deckSupply } from '../../upstream/game/src/core/modules/cards';
import { OBJ, OBJECT_NAMES } from '../../upstream/game/src/core/modules/objects';
import { TOOLS } from '../../upstream/game/src/core/modules/tools';
import { format, today } from '../../upstream/game/src/core/date';
import { parseBoard } from '../../upstream/game/src/core/board';
import { Game } from '../../upstream/game/src/core/game';
import { ledgerOf } from '../../upstream/game/src/core/stats';
import { BOARD_NAMES, BOARDS, LEVEL_NAMES, scores as rankScores, type BoardKey } from '../../upstream/game/src/core/ranks';
import {
  isWorldSave,
  loadGame,
  loadWorld,
  saveGame,
  saveWorld,
  type SaveData,
  type WorldSaveData,
} from '../../upstream/game/src/core/save';
import {
  DAY_LIMITS,
  FUNDS,
  LAND_LIMIT_MONTHS,
  PACE_HINTS,
  PACE_NAMES,
  VICTORY_MULTIPLES,
  type FacilityOff,
  type GameSettings,
} from '../../upstream/game/src/core/types';
import { CITY_NAMES, TYCOON_MAPS, tycoonSettings, World } from '../../upstream/game/src/core/world';
import { attachLedger, Ledger } from '../../upstream/game/src/core/stats';
import { mergeVoyage } from '../../upstream/game/src/core/shengshi-voyage';
import { NANJING_MAP } from '../../upstream/game/src/core/shengshi-city';
import { SEA_MAP } from '../../upstream/game/src/core/shengshi';
import { RT_LENGTHS, rtMapOk } from '../../upstream/game/src/core/realtime';
import { RULE_ITEMS, RULE_LABELS } from '../../upstream/game/src/ui/rule-options';

// ---------------------------------------------------------------------------
// Upstream-Faithful Global Preferences (persisted in localStorage)
// ---------------------------------------------------------------------------
export const SPEED_PRESETS = [
  { name: '慢', tickMs: 85 },
  { name: '中', tickMs: 55 },
  { name: '快', tickMs: 30 },
  { name: '極快', tickMs: 14 },
] as const;

export const LAYOUT_MODES = ['日曆', '小地圖', '全部'] as const;
export const MINI_GAME_MODES = ['親自玩', '自動結算'] as const;
export const ON_OFF_MODES = ['開', '關'] as const;
export const OFF_ON_MODES = ['關', '開'] as const;
export const CAMERA_MODES = ['標準', '少動'] as const;
export const WEATHER_MODES = ['開', '只有畫面', '關'] as const;

function readPrefNum(key: string, fallback: number, maxExclusive: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0 && n < maxExclusive) return Math.floor(n);
  } catch {
    /* default */
  }
  return fallback;
}

function writePrefNum(key: string, v: number) {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* ignore */
  }
}

export const GROUND_STYLE_LIST = [
  { id: '', label: '原版' },
  { id: 'ghibli', label: '吉卜力' },
  { id: 'monopoly', label: '桌遊' },
  { id: 'genshin', label: '原神' },
] as const;
export type GroundStyleId = '' | 'ghibli' | 'monopoly' | 'genshin';
export const GROUND_STYLED_MAPS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 100, 101, 102, 103, 104, 106, 107]);
const JQ_QUALITY_MODES = ['大喇叭', '原聲'] as const;

function readPrefStr(key: string, fallback: string): string {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? raw : fallback;
  } catch {
    return fallback;
  }
}

function readGroundStyle(): GroundStyleId {
  const v = readPrefStr('rich4.groundStyle', 'ghibli');
  return v === '' || v === 'ghibli' || v === 'monopoly' || v === 'genshin' ? v : 'ghibli';
}

export const prefs = {
  speed: readPrefNum('rich4.speed', readPrefNum('rich4.vita.speed', 1, 4), 4),
  layout: readPrefNum('rich4.layout', 0, 3),       // 0=日曆, 1=小地圖, 2=全部
  minigame: readPrefNum('rich4.minigame', 0, 2),   // 0=親自玩, 1=自動結算
  toolAnim: readPrefNum('rich4.toolAnim', 0, 2),   // 0=開, 1=關
  autoBuy: readPrefNum('rich4.autobuy', 0, 2),     // 0=關, 1=開
  camera: readPrefNum('rich4.camera', 0, 2),       // 0=標準, 1=少動
  magicHint: readPrefNum('rich4.magicHint', 0, 2), // 0=開, 1=關
  weather: readPrefNum('rich4.weather', 0, 3),     // 0=開, 1=只有畫面, 2=關
  mapAnim: readPrefNum('rich4.mapAnim', 0, 2),     // 0=開, 1=關
  walkers: readPrefNum('rich4.walkers', 0, 2),     // 0=開, 1=關 (街頭行人：歌舞伎町/激情/長安/清明)
  groundStyle: readGroundStyle() as GroundStyleId,
  jqLoudspeaker: readPrefNum('rich4.jqLoudspeaker', 0, 2), // 0=開, 1=關
  jqQuotes: readPrefNum('rich4.jqQuotes', 0, 2),           // 0=開, 1=關
  jqMusic: readPrefNum('rich4.jqMusic', 0, 2),             // 0=開, 1=關
  jqQuality: readPrefNum('rich4.jqQuality', 0, 2),         // 0=大喇叭, 1=原聲
  tycoonChat: readPrefNum('rich4.tycoonChat', 0, 2),       // 0=開, 1=關

  setSpeed(v: number) {
    this.speed = ((v % SPEED_PRESETS.length) + SPEED_PRESETS.length) % SPEED_PRESETS.length;
    writePrefNum('rich4.speed', this.speed);
    writePrefNum('rich4.vita.speed', this.speed);
  },
  setLayout(v: number) {
    this.layout = ((v % LAYOUT_MODES.length) + LAYOUT_MODES.length) % LAYOUT_MODES.length;
    writePrefNum('rich4.layout', this.layout);
  },
  setMinigame(v: number) {
    this.minigame = ((v % 2) + 2) % 2;
    writePrefNum('rich4.minigame', this.minigame);
  },
  setToolAnim(v: number) {
    this.toolAnim = ((v % 2) + 2) % 2;
    writePrefNum('rich4.toolAnim', this.toolAnim);
  },
  setAutoBuy(v: number) {
    this.autoBuy = ((v % 2) + 2) % 2;
    writePrefNum('rich4.autobuy', this.autoBuy);
  },
  setCamera(v: number) {
    this.camera = ((v % 2) + 2) % 2;
    writePrefNum('rich4.camera', this.camera);
  },
  setMagicHint(v: number) {
    this.magicHint = ((v % 2) + 2) % 2;
    writePrefNum('rich4.magicHint', this.magicHint);
  },
  setWeather(v: number) {
    this.weather = ((v % WEATHER_MODES.length) + WEATHER_MODES.length) % WEATHER_MODES.length;
    writePrefNum('rich4.weather', this.weather);
  },
  setMapAnim(v: number) {
    this.mapAnim = ((v % 2) + 2) % 2;
    writePrefNum('rich4.mapAnim', this.mapAnim);
    if (this.mapAnim === 1) {
      this.walkers = 1;
      writePrefNum('rich4.walkers', 1);
    }
  },
  setWalkers(v: number) {
    this.walkers = ((v % 2) + 2) % 2;
    writePrefNum('rich4.walkers', this.walkers);
    if (this.walkers === 0 && this.mapAnim === 1) {
      this.mapAnim = 0;
      writePrefNum('rich4.mapAnim', 0);
    }
  },
  setGroundStyle(id: GroundStyleId) {
    this.groundStyle = id;
    try {
      localStorage.setItem('rich4.groundStyle', id);
    } catch {
      /* ignore */
    }
  },
  setJqLoudspeaker(v: number) {
    this.jqLoudspeaker = ((v % 2) + 2) % 2;
    writePrefNum('rich4.jqLoudspeaker', this.jqLoudspeaker);
  },
  setJqQuotes(v: number) {
    this.jqQuotes = ((v % 2) + 2) % 2;
    writePrefNum('rich4.jqQuotes', this.jqQuotes);
  },
  setJqMusic(v: number) {
    this.jqMusic = ((v % 2) + 2) % 2;
    writePrefNum('rich4.jqMusic', this.jqMusic);
  },
  setJqQuality(v: number) {
    this.jqQuality = ((v % 2) + 2) % 2;
    writePrefNum('rich4.jqQuality', this.jqQuality);
  },
  setTycoonChat(v: number) {
    this.tycoonChat = ((v % 2) + 2) % 2;
    writePrefNum('rich4.tycoonChat', this.tycoonChat);
  },
};

export function getSpeedIndex(): number {
  return prefs.speed;
}
export function getSpeedTickMs(): number {
  return SPEED_PRESETS[prefs.speed]?.tickMs ?? 55;
}
export function setSpeedIndex(idx: number) {
  prefs.setSpeed(idx);
}

// ---------------------------------------------------------------------------
// 7-Slot Save / Load Subsystem (Exact Upstream saves.ts Parity):
//   Slot 0 = Normal Auto-Save (+ 5-turn ring [0, 10, 11, 12, 13])
//   Slots 1..5 = Manual Save Slots
//   Slot 6 = Tycoon Auto-Save (+ 5-turn ring [6, 20, 21, 22, 23])
// Native C host supports slot 0..32 (`saves/slot-N.json`), zero localStorage bloat!
// ---------------------------------------------------------------------------
export const SAVE_SLOT_COUNT = 7;
export const AUTO_SLOT = 0;
export const TYCOON_AUTO_SLOT = 6;
export const AUTO_KEEP = 5;

export function isAutoSlot(slot: number): boolean {
  return slot === AUTO_SLOT || slot === TYCOON_AUTO_SLOT;
}

function autoRingIds(baseSlot: number): number[] {
  const base = baseSlot === TYCOON_AUTO_SLOT ? 20 : 10;
  return [baseSlot, base, base + 1, base + 2, base + 3];
}

export interface SaveSlotSummary {
  slot: number;
  actualSlot: number;
  exists: boolean;
  historyCount?: number;
  tycoon?: boolean;
  mapId?: number;
  mapName?: string;
  postcardPath?: string;
  dateStr?: string;
  yearVal?: number;
  mdStr?: string;
  days?: number;
  charId?: number;
  charName?: string;
  faces?: { id: number; bankrupt: boolean }[];
  wealth?: number;
  savedAt?: number;
  savedAtStr?: string;
}

function parseSlotSummary(slot: number, allMaps: VitaMapInfo[]): SaveSlotSummary {
  const raw = host.save_read(slot);
  if (!raw) {
    return { slot, actualSlot: slot, exists: false };
  }
  try {
    const parsed = JSON.parse(raw) as SaveData | WorldSaveData;
    const tycoon = isWorldSave(parsed);
    const mapId = parsed.settings.mapId;
    const human = parsed.players.find(p => p.human) ?? parsed.players[0];
    const dateVal = tycoon ? parsed.world.date : parsed.game.date;
    const yearVal = dateVal >>> 16;
    const monthVal = (dateVal >>> 8) & 0xff;
    const dayVal = dateVal & 0xff;
    const daysVal = tycoon ? parsed.world.daysElapsed : parsed.game.daysElapsed;
    const savedAt = parsed.savedAt || 0;
    const dt = new Date(savedAt || Date.now());
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const savedAtStr = `${dt.getMonth() + 1}/${dt.getDate()} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
    const postcardPath =
      allMaps.find(m => m.id === mapId)?.postcardPath ??
      CITY_POSTCARDS[mapId]?.path ??
      (mapId <= 7 ? `maps/remake/orig-${mapId}-postcard.jpg` : 'maps/remake/orig-0-postcard.jpg');
    const orderedPlayers = tycoon
      ? [...parsed.players.filter(p => p.human), ...parsed.players.filter(p => !p.human && !p.bankrupt)].slice(0, 6)
      : parsed.players.slice(0, 6);
    return {
      slot,
      actualSlot: slot,
      exists: true,
      tycoon,
      mapId,
      mapName: tycoon ? `大富豪模式・${CITY_NAMES[mapId] ?? mapNameOf(mapId)}` : mapNameOf(mapId),
      postcardPath,
      dateStr: format(dateVal),
      yearVal,
      mdStr: `${monthVal}/${dayVal}`,
      days: daysVal,
      charId: human?.character ?? 0,
      charName: CHARACTERS[human?.character ?? 0]?.name ?? '玩家',
      faces: orderedPlayers.map(p => ({ id: p.character, bankrupt: !!p.bankrupt })),
      wealth: (human?.cash ?? 0) + (human?.bank ?? 0),
      savedAt,
      savedAtStr,
    };
  } catch {
    return { slot, actualSlot: slot, exists: false };
  }
}

export function peekAutoRing(baseSlot: number): SaveSlotSummary[] {
  const allMaps = getPlayableMaps();
  const ids = autoRingIds(baseSlot);
  const items: SaveSlotSummary[] = [];
  for (const id of ids) {
    const s = parseSlotSummary(id, allMaps);
    if (s.exists) items.push({ ...s, slot: baseSlot, actualSlot: id });
  }
  items.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  return items;
}

export function peekSaveSlots(): SaveSlotSummary[] {
  const allMaps = getPlayableMaps();
  const out: SaveSlotSummary[] = [];
  for (let slot = 0; slot < SAVE_SLOT_COUNT; slot++) {
    if (isAutoSlot(slot)) {
      const ring = peekAutoRing(slot);
      if (ring.length > 0) {
        out.push({ ...ring[0], slot, historyCount: ring.length });
      } else {
        out.push({ slot, actualSlot: slot, exists: false, historyCount: 0 });
      }
    } else {
      out.push(parseSlotSummary(slot, allMaps));
    }
  }
  return out;
}

export function writeSaveSlot(slot: number, game: Game, world: World | null): boolean {
  try {
    const payload = world ? saveWorld(world) : saveGame(game);
    return host.save_write(slot, JSON.stringify(payload));
  } catch (e) {
    host.log(`[save] write slot ${slot} failed: ${String(e)}`);
    return false;
  }
}

const autoRingState = new Map<number, { turn: string; idx: number }>();

/**
 * Upstream-faithful 5-turn automatic save ring (`saves.ts:writeAuto`):
 * Normal games rotate through [0, 10, 11, 12, 13]; Tycoon worlds rotate through [6, 20, 21, 22, 23].
 * Re-saving on the exact same turn updates the same ring entry rather than pushing older turns out.
 */
export function writeAutoSave(game: Game, world: World | null): boolean {
  const baseSlot = world ? TYCOON_AUTO_SLOT : AUTO_SLOT;
  const ids = autoRingIds(baseSlot);
  const turn = world
    ? `W:${world.daysElapsed}:${world.view()}:${game.current}`
    : `G:${game.settings.mapId}:${game.daysElapsed}:${game.current}:${Math.floor((game.rtNow ?? 0) / 12000)}`;
  const prev = autoRingState.get(baseSlot);
  let idx = 0;
  if (prev && prev.turn === turn) {
    idx = prev.idx;
  } else if (prev) {
    idx = (prev.idx + 1) % ids.length;
  } else {
    // First auto-save since boot: pick first empty slot, or oldest timestamp among the 5 ring slots
    const allMaps = getPlayableMaps();
    let bestTs = Number.MAX_SAFE_INTEGER;
    for (let k = 0; k < ids.length; k++) {
      const s = parseSlotSummary(ids[k], allMaps);
      const ts = s.exists ? (s.savedAt ?? 0) : -1;
      if (ts < bestTs) {
        bestTs = ts;
        idx = k;
      }
    }
  }
  autoRingState.set(baseSlot, { turn, idx });
  return writeSaveSlot(ids[idx], game, world);
}

export function readSaveSlot(slot: number): { game: Game; world: World | null } | null {
  let targetSlot = slot;
  if (isAutoSlot(slot)) {
    const ring = peekAutoRing(slot);
    if (ring.length > 0) targetSlot = ring[0].actualSlot;
  }
  const txt = host.save_read(targetSlot);
  if (!txt) return null;
  try {
    const parsed = JSON.parse(txt) as SaveData | WorldSaveData;
    if (isWorldSave(parsed)) {
      const boards = parsed.cities.map((c, i) => {
        try {
          const cid = parsed.settings.maps?.[i] ?? c.board.mapId;
          return parseBoard(loadRawMapData(cid));
        } catch {
          return c.board;
        }
      });
      const w = loadWorld(parsed, boards);
      const shownIdx = Math.max(0, w.view());
      return { game: w.cities[shownIdx] ?? w.cities[0], world: w };
    } else {
      let freshBoard = parsed.board;
      try {
        if (parsed.settings.mapId === NANJING_MAP) {
          freshBoard = mergeVoyage(loadMapArt(NANJING_MAP).board, loadMapArt(SEA_MAP).board);
        } else {
          freshBoard = loadMapArt(parsed.settings.mapId).board;
        }
      } catch {
        /* fallback to saved board */
      }
      const g = loadGame(parsed, freshBoard);
      return { game: g, world: null };
    }
  } catch (e) {
    host.log(`[save] read slot ${targetSlot} failed: ${String(e)}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Upstream-Faithful Save / Load Dialog (.msg.slots — 2-column landscape grid!)
// Supports split auto-save slots (0 = Normal Auto, 6 = Tycoon Auto) + 5-turn history sub-view!
// ---------------------------------------------------------------------------
export function createSaveLoadModal(
  mode: 'save' | 'load',
  onSelectSlot: (slot: number) => void,
  onClose: () => void,
): ModalView {
  let slots = peekSaveSlots();
  // Save mode exposes manual slots 1..5 (preserving both Auto Slot 0 and Tycoon Auto Slot 6!)
  const visibleSlots = mode === 'save' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  const count = visibleSlots.length;
  let selIdx = 0;
  let toast = '';
  let toastUntil = 0;

  // 5-turn auto-save ring history sub-view state (load mode only)
  let historyBase: number | null = null;
  let historyList: SaveSlotSummary[] = [];
  let historySel = 0;

  // Upstream landscape 2-column compact .msg.slots layout (style.css:288-312)
  const dlgW = 896;
  const dlgX = Math.round((SCREEN_W - dlgW) * 0.5);
  const cols = 2;
  const padX = 20;
  const colGap = 10;
  const cardW = Math.floor((dlgW - padX * 2 - colGap * (cols - 1)) / cols); // 423
  const rows = Math.ceil(count / cols);
  const cardH = mode === 'load' ? 66 : 72;
  const rowGap = 9;
  const gridH = rows * cardH + Math.max(0, rows - 1) * rowGap;
  const dlgH = 38 + gridH + 66;
  const dlgY = Math.round((SCREEN_H - dlgH) * 0.5) + 6;
  const gridY0 = dlgY + 38;
  const cancelW = 168;
  const cancelH = 38;
  const cancelX = Math.round(dlgX + (dlgW - cancelW) * 0.5);
  const cancelY = dlgY + dlgH - 52;

  const cardRect = (idx: number) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return {
      x: dlgX + padX + col * (cardW + colGap),
      y: gridY0 + row * (cardH + rowGap),
      w: cardW,
      h: cardH,
    };
  };

  const openHistory = (baseSlot: number) => {
    const list = peekAutoRing(baseSlot);
    if (list.length <= 1) {
      audio.ui('error');
      return;
    }
    historyBase = baseSlot;
    historyList = list;
    historySel = 0;
    audio.ui('yes');
  };

  // Shared 1:1 upstream 2-row compact slot card drawer (saves.ts:464-480 + style.css:290-307)
  const drawSlotCard = (
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    s: SaveSlotSummary,
    badgeTxt: string,
    isPinkBadge: boolean,
    foc: boolean,
    moreTxt = '',
  ) => {
    const badgeSz = 38;
    const bx = rx + 9;
    const by = Math.round(ry + (rh - badgeSz) * 0.5);
    const bTex = isPinkBadge ? draw.skins.slotBadgePink : draw.skins.slotBadgeBlue;

    if (s.exists) {
      draw.cardTile(rx, ry, rw, rh, { focused: foc });
      if (bTex > 0) draw.quad(bTex, bx, by, badgeSz, badgeSz);
      const isShortNum = badgeTxt.length <= 2 && !isPinkBadge;
      const bPx = isShortNum ? 15 : badgeTxt === 'AUTO' ? 9 : 10;
      const bTh = texts.lineHeight(bPx, 0);
      draw.textCenter(badgeTxt, bx + badgeSz * 0.5, Math.round(by + (badgeSz - bTh) * 0.5) - 1, bPx, 0xffffffff, 0, !isShortNum && badgeTxt !== 'AUTO');

      // Rounded map postcard thumbnail (.slot-map img: 46x46, 9px radius, 2px white frame)
      const thumbSz = Math.min(48, rh - 16);
      const tx = rx + 54;
      const ty = Math.round(ry + (rh - thumbSz) * 0.5);
      if (s.postcardPath && bank.drawPicInBox(s.postcardPath, tx, ty, thumbSz, thumbSz, 'cover')) {
        draw.roundedCutout(tx - 2, ty - 2, thumbSz + 4, thumbSz + 4, 0xffffffff);
      } else {
        drawPortrait(s.charId ?? 0, tx, ty, thumbSz, thumbSz);
      }

      const infoX = tx + thumbSz + 10;
      const rightEdge = rx + rw - 12;
      const infoW = rightEdge - infoX;

      // Row 1: Map Name (left) + [N 回合 ▶] & Saved Timestamp (right)
      const timeStr = s.savedAtStr ?? '';
      const timeW = timeStr ? texts.measure(timeStr, 12, 0, false) : 0;
      let moreW = 0;
      if (moreTxt) {
        const cleanMore = T(moreTxt.replace(/\s*[▸▶►]\s*$/u, ''));
        const txtW = texts.measure(cleanMore, 12, 0, false);
        const triSz = 7;
        moreW = txtW + 14 + triSz + 4;
        const mx = rightEdge - timeW - (timeW ? 6 : 0) - moreW;
        const my = ry + 8;
        const mh = 19;
        const mcy = my + mh * 0.5;
        draw.roundRect(mx, my, moreW, mh, mh * 0.5, 0xffe2459a);
        const sx = Math.round(mx + (moreW - (txtW + 4 + triSz)) * 0.5);
        draw.text(cleanMore, sx, Math.round(mcy - texts.inkMid(12, 0)), 12, 0xffffffff, 0, false);
        draw.triIcon(sx + txtW + 4 + triSz * 0.5, mcy, triSz, 'right', 0xffffffff);
      }
      const rightUsed = timeW + (moreW ? moreW + 6 : 0) + (timeW || moreW ? 6 : 0);
      draw.textFit(T(s.mapName ?? ''), infoX, ry + 8, Math.max(60, infoW - rightUsed), 15, 0xff7a3a00, 0, 'left');
      if (timeStr) {
        draw.textRight(timeStr, rightEdge, Math.round(ry + 17.5 - texts.inkMid(12, 0)), 12, argb(190, 74, 42, 0), 0, false);
      }

      // Row 2: Year + Month/Day (left, .slot-date) + up to 6 Mini Faces (right, .slot-faces)
      const yrStr = s.yearVal ? String(s.yearVal) : '';
      const mdStr = s.mdStr ?? (s.dateStr ?? '');
      const row2BaseY = ry + rh - 28;
      let dateRight = infoX;
      if (yrStr) {
        draw.text(yrStr, infoX, row2BaseY + 3, 12, argb(200, 74, 42, 0), 0, false);
        dateRight = infoX + texts.measure(yrStr, 12, 0, false) + 5;
      }
      draw.text(mdStr, dateRight, row2BaseY, 15, 0xff4a2a00, 0, false);

      const faces = (s.faces ?? []).slice(0, 6);
      const faceSz = 26;
      const faceGap = 3;
      const facesW = faces.length > 0 ? faces.length * (faceSz + faceGap) - faceGap : 0;
      const fx0 = rightEdge - facesW;
      const fy = ry + rh - faceSz - 8;
      for (let fi = 0; fi < faces.length; fi++) {
        const f = faces[fi];
        draw.roundedPortrait(
          f.id,
          fx0 + fi * (faceSz + faceGap),
          fy,
          faceSz,
          faceSz,
          0xffffffff,
          f.bankrupt ? argb(120, 180, 180, 180) : 0xffffffff,
        );
      }
    } else {
      // Exact upstream .slot-row.empty (translucent fill + dashed white border, dimmed in load mode)
      const emptyAlpha = mode === 'load' ? 165 : 225;
      draw.slice9(draw.skins.slotEmpty, rx, ry, rw, rh, argb(emptyAlpha, 255, 255, 255));
      draw.dashedBorder(rx + 1.5, ry + 1.5, rw - 3, rh - 3, 13, argb(mode === 'load' ? 140 : 195, 232, 240, 255), 7, 5, 1.5);
      if (foc) {
        draw.strokeRoundRect(rx - 2, ry - 2, rw + 4, rh + 4, 16, 3.2, 0xfffff23a);
      }
      if (bTex > 0) draw.quad(bTex, bx, by, badgeSz, badgeSz, 0, 0, 1, 1, argb(mode === 'load' ? 160 : 255, 255, 255, 255));
      const isShortNum = badgeTxt.length <= 2 && !isPinkBadge;
      const bPx = isShortNum ? 15 : badgeTxt === 'AUTO' ? 9 : 10;
      const bTh = texts.lineHeight(bPx, 0);
      draw.textCenter(
        badgeTxt,
        bx + badgeSz * 0.5,
        Math.round(by + (badgeSz - bTh) * 0.5) - 1,
        bPx,
        argb(mode === 'load' ? 175 : 255, 255, 255, 255),
        0,
        !isShortNum && badgeTxt !== 'AUTO',
      );
      const emptyTxt = mode === 'save' ? '空白檔位 · 點這裡存檔' : '（空）';
      const eTh = texts.lineHeight(14, 0);
      draw.text(
        emptyTxt,
        rx + 58,
        Math.round(ry + (rh - eTh) * 0.5),
        14,
        foc ? 0xfffff4aa : argb(mode === 'load' ? 168 : 235, 232, 240, 255),
        0,
      );
    }
  };

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      // --- 5-turn auto-save ring history sub-view (upstream saves.ts:500-507) ---
      if (historyBase !== null) {
        if (input.up) {
          historySel = (historySel - 1 + historyList.length) % historyList.length;
          audio.ui('hover');
        } else if (input.down) {
          historySel = (historySel + 1) % historyList.length;
          audio.ui('hover');
        }
        if (input.confirm && historyList[historySel]) {
          audio.ui('yes');
          onSelectSlot(historyList[historySel].actualSlot);
          return;
        }
        if (input.cancel) {
          historyBase = null;
          audio.ui('no');
          return;
        }
        const hDlgW = 680;
        const hDlgX = Math.round((SCREEN_W - hDlgW) * 0.5);
        const hRowH = 62;
        const hGap = 7;
        const hDlgH = 56 + historyList.length * (hRowH + hGap) + 60;
        const hDlgY = Math.round((SCREEN_H - hDlgH) * 0.5) + 6;
        const backX = Math.round(hDlgX + (hDlgW - cancelW) * 0.5);
        const backY = hDlgY + hDlgH - 50;
        if (input.hitTap(backX, backY, cancelW, cancelH)) {
          input.consumeTap();
          historyBase = null;
          audio.ui('no');
          return;
        }
        const rowY0 = hDlgY + 56;
        for (let i = 0; i < historyList.length; i++) {
          if (input.hitTap(hDlgX + 20, rowY0 + i * (hRowH + hGap), hDlgW - 40, hRowH)) {
            input.consumeTap();
            historySel = i;
            audio.ui('yes');
            onSelectSlot(historyList[i].actualSlot);
            return;
          }
        }
        return;
      }

      const selSlot = visibleSlots[selIdx] ?? 1;
      if (input.left || input.right) {
        selIdx = (selIdx + (input.right ? 1 : -1) + count) % count;
        audio.ui('hover');
      } else if (input.up) {
        selIdx = selIdx - cols >= 0 ? selIdx - cols : Math.min(count - 1, selIdx + (rows - 1) * cols);
        audio.ui('hover');
      } else if (input.down) {
        selIdx = selIdx + cols < count ? selIdx + cols : selIdx % cols;
        audio.ui('hover');
      }
      if (mode === 'load' && input.btnPressed(BTN.SQUARE) && isAutoSlot(selSlot) && slots[selSlot]?.exists) {
        audio.ui('yes');
        onSelectSlot(slots[selSlot].actualSlot);
        return;
      }
      if (input.btnPressed(BTN.TRIANGLE) && slots[selSlot]?.exists && !isAutoSlot(selSlot)) {
        host.save_write(selSlot, null);
        slots = peekSaveSlots();
        toast = '已刪除該存檔欄位';
        toastUntil = nowMs + 1600;
        audio.ui('no');
      }
      if (input.confirm) {
        const s = slots[selSlot];
        if (mode === 'load' && !s?.exists) {
          audio.ui('error');
          return;
        }
        if (mode === 'load' && isAutoSlot(selSlot) && (s?.historyCount ?? 0) > 1) {
          openHistory(selSlot);
          return;
        }
        audio.ui('yes');
        onSelectSlot(mode === 'load' ? (s?.actualSlot ?? selSlot) : selSlot);
        if (mode === 'save') {
          slots = peekSaveSlots();
          toast = `已成功儲存至 欄位 ${selSlot}！`;
          toastUntil = nowMs + 1600;
        }
        return;
      }
      if (input.cancel) {
        audio.ui('no');
        onClose();
        return;
      }

      if (input.hitTap(cancelX, cancelY, cancelW, cancelH)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
        return;
      }
      for (let i = 0; i < count; i++) {
        const slotId = visibleSlots[i];
        const s = slots[slotId];
        const r = cardRect(i);
        if (input.hitTap(r.x, r.y, r.w, r.h)) {
          input.consumeTap();
          selIdx = i;
          if (mode === 'load' && !s?.exists) {
            audio.ui('error');
          } else if (mode === 'load' && isAutoSlot(slotId) && (s?.historyCount ?? 0) > 1) {
            openHistory(slotId);
          } else {
            audio.ui('yes');
            onSelectSlot(mode === 'load' ? (s?.actualSlot ?? slotId) : slotId);
            if (mode === 'save') {
              slots = peekSaveSlots();
              toast = `已成功儲存至 欄位 ${slotId}！`;
              toastUntil = nowMs + 1600;
            }
          }
          return;
        }
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(145, 10, 24, 68));

      // --- 5-turn auto-save history list sub-view (exact upstream saves.ts:500-507) ---
      if (historyBase !== null) {
        const hDlgW = 680;
        const hDlgX = Math.round((SCREEN_W - hDlgW) * 0.5);
        const hRowH = 62;
        const hGap = 7;
        const hDlgH = 56 + historyList.length * (hRowH + hGap) + 60;
        const hDlgY = Math.round((SCREEN_H - hDlgH) * 0.5) + 6;
        draw.msgBox(hDlgX, hDlgY, hDlgW, hDlgH, { ribbon: '讀取進度', sheet: true });
        draw.textCenter(
          `自動存檔：最近 ${historyList.length} 回合（點一個讀取）`,
          hDlgX + hDlgW * 0.5,
          hDlgY + 32,
          14,
          0xffffffff,
          1,
        );
        const rowY0 = hDlgY + 56;
        for (let i = 0; i < historyList.length; i++) {
          const s = historyList[i];
          const badge = i === 0 ? '最新' : `-${i}`;
          drawSlotCard(hDlgX + 20, rowY0 + i * (hRowH + hGap), hDlgW - 40, hRowH, s, badge, true, i === historySel);
        }
        const backX = Math.round(hDlgX + (hDlgW - cancelW) * 0.5);
        const backY = hDlgY + hDlgH - 50;
        draw.candyButton(backX, backY, cancelW, cancelH, '返回', 'ghost', { px: 16 });
        draw.text('點選記錄讀取', hDlgX + 22, backY + 12, 12, 0xffd8e6ff, 0);
        return;
      }

      draw.msgBox(dlgX, dlgY, dlgW, dlgH, { ribbon: mode === 'save' ? '儲存進度' : '讀取進度', sheet: true });
      const selSlot = visibleSlots[selIdx] ?? 1;

      for (let i = 0; i < count; i++) {
        const slotId = visibleSlots[i];
        const s = slots[slotId];
        const foc = selSlot === slotId;
        const r = cardRect(i);
        const auto = isAutoSlot(slotId);
        const badgeTxt = auto ? (slotId === TYCOON_AUTO_SLOT ? '富豪' : 'AUTO') : String(slotId);
        const moreTxt = mode === 'load' && auto && s.exists && (s.historyCount ?? 0) > 1 ? `${s.historyCount} 回合 ▸` : '';
        drawSlotCard(r.x, r.y, r.w, r.h, s, badgeTxt, auto, foc, moreTxt);
      }

      // Centered upstream .msg.slots .choices cancel button + subtle Vita hints on bottom-left
      draw.candyButton(cancelX, cancelY, cancelW, cancelH, '取消', 'ghost', { px: 16 });
      if (toast && nowMs < toastUntil) {
        draw.text(toast, dlgX + 22, cancelY + 10, 14, 0xfffff27a, 1);
      } else {
        draw.text(
          mode === 'save' ? '點選存檔位直接儲存' : '點選存檔位直接讀取',
          dlgX + 22,
          cancelY + 12,
          12,
          0xffd8e6ff,
          0,
        );
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Upstream-Faithful Options / System Sheet (.msg.sheet.sys-sheet, 2-column .sys-grid)
// Exact 1:1 parity with upstream/game/src/ui/main.ts options() & in-game system sheet!
// ---------------------------------------------------------------------------
export interface OptionsModalCallbacks {
  inGame?: boolean;
  mapId?: number;
  isTycoon?: boolean;
  canSurrender?: boolean;
  onChanged?: () => void;
  onGroundStyleChanged?: () => void;
  onAudioSetChanged?: () => void;
  onOpenControls?: () => void;
  onReplayIntro?: () => void;
  onSurrender?: () => void;
  onReturnTitle?: () => void;
}

interface SysRowDef {
  label: string;
  opts: readonly string[];
  cur: () => number;
  pick: (i: number) => void;
  even?: boolean;
  wide?: boolean;
  nozh?: boolean;
}

export function createOptionsModal(onClose: () => void, cb: OptionsModalCallbacks = {}): ModalView {
  const isInGame = !!cb.inGame;
  const mapId = cb.mapId ?? -1;
  const isJiqing = isInGame && !cb.isTycoon && mapId === 107;
  const isEraMap = isInGame && !cb.isTycoon && (mapId === 107 || mapId === 110 || mapId === 111 || mapId === 112 || mapId === 113);
  const showGroundRow = !isInGame || GROUND_STYLED_MAPS.has(mapId);
  let subHelp: ModalView | null = null;
  let confirmAction: 'surrender' | 'title' | null = null;
  let confirmBtn = 0; // 0 = yes, 1 = cancel
  const levels = ['關', '1', '2', '3', '4'] as const;

  const buildRows = (): SysRowDef[] => {
    const list: SysRowDef[] = [
      {
        label: '速度',
        opts: SPEED_PRESETS.map(s => s.name),
        cur: () => prefs.speed,
        pick: i => {
          prefs.setSpeed(i);
          cb.onChanged?.();
        },
      },
      {
        label: '右側',
        opts: LAYOUT_MODES,
        cur: () => prefs.layout,
        pick: i => {
          prefs.setLayout(i);
          cb.onChanged?.();
        },
      },
      {
        label: '小遊戲',
        opts: MINI_GAME_MODES,
        cur: () => prefs.minigame,
        pick: i => {
          prefs.setMinigame(i);
          cb.onChanged?.();
        },
      },
      {
        label: '道具動畫',
        opts: ON_OFF_MODES,
        cur: () => prefs.toolAnim,
        pick: i => {
          prefs.setToolAnim(i);
          cb.onChanged?.();
        },
      },
      {
        label: '自動買地',
        opts: OFF_ON_MODES,
        cur: () => prefs.autoBuy,
        pick: i => {
          prefs.setAutoBuy(i);
          cb.onChanged?.();
        },
      },
      {
        label: '鏡頭跟隨',
        opts: CAMERA_MODES,
        cur: () => prefs.camera,
        pick: i => {
          prefs.setCamera(i);
          cb.onChanged?.();
        },
      },
      {
        label: '魔法屋提示對象',
        opts: ON_OFF_MODES,
        cur: () => prefs.magicHint,
        pick: i => {
          prefs.setMagicHint(i);
          cb.onChanged?.();
        },
      },
      {
        label: '手把按鍵',
        opts: ['{O} 確定', '{X} 確定'],
        cur: () => (input.circleConfirm ? 0 : 1),
        pick: i => {
          input.setCircleConfirm(i === 0);
          cb.onChanged?.();
        },
      },
      {
        label: '天氣',
        opts: WEATHER_MODES,
        cur: () => prefs.weather,
        pick: i => {
          prefs.setWeather(i);
          cb.onChanged?.();
        },
      },
      {
        label: '語言',
        opts: ['繁體', '简体'],
        nozh: true,
        cur: () => (lang.mode === 'hant' ? 0 : 1),
        pick: i => {
          lang.setMode(i === 0 ? 'hant' : 'hans');
          cb.onChanged?.();
        },
      },
      {
        label: '地圖動畫',
        opts: ON_OFF_MODES,
        cur: () => prefs.mapAnim,
        pick: i => {
          prefs.setMapAnim(i);
          cb.onChanged?.();
        },
      },
      {
        label: '街頭行人',
        opts: ON_OFF_MODES,
        cur: () => (prefs.mapAnim === 0 && prefs.walkers === 0 ? 0 : 1),
        pick: i => {
          prefs.setWalkers(i);
          cb.onChanged?.();
        },
      },
    ];

    if (isJiqing) {
      list.push(
        {
          label: '大喇叭廣播',
          opts: ON_OFF_MODES,
          cur: () => prefs.jqLoudspeaker,
          pick: i => {
            prefs.setJqLoudspeaker(i);
            cb.onChanged?.();
          },
        },
        {
          label: '語錄開場白',
          opts: ON_OFF_MODES,
          cur: () => prefs.jqQuotes,
          pick: i => {
            prefs.setJqQuotes(i);
            cb.onChanged?.();
          },
        },
      );
    }

    if (isEraMap) {
      list.push({
        label: '專屬音樂',
        opts: ON_OFF_MODES,
        cur: () => prefs.jqMusic,
        pick: i => {
          prefs.setJqMusic(i);
          cb.onAudioSetChanged?.();
          cachedOptKey = '';
        },
      });
      if (isJiqing) {
        list.push({
          label: '音樂音質',
          opts: JQ_QUALITY_MODES,
          cur: () => prefs.jqQuality,
          pick: i => {
            prefs.setJqQuality(i);
            cb.onAudioSetChanged?.();
          },
        });
      }
      if (cb.onReplayIntro) {
        list.push({
          label: '穿越片頭',
          opts: ['重播'],
          cur: () => -1,
          pick: () => {
            cb.onReplayIntro?.();
          },
        });
      }
    }

    list.push(
      {
        label: '事件播報',
        opts: ON_OFF_MODES,
        cur: () => prefs.tycoonChat,
        pick: i => {
          prefs.setTycoonChat(i);
          cb.onChanged?.();
        },
      },
      {
        label: '按鍵說明',
        opts: ['PS Vita 操作指南'],
        cur: () => -1,
        pick: () => {
          if (cb.onOpenControls) cb.onOpenControls();
          else subHelp = createControlsHelpModal(() => { subHelp = null; });
        },
      },
    );

    if (showGroundRow) {
      list.push({
        label: '地圖',
        wide: true,
        opts: GROUND_STYLE_LIST.map(g => g.label),
        cur: () => Math.max(0, GROUND_STYLE_LIST.findIndex(g => g.id === prefs.groundStyle)),
        pick: i => {
          const st = GROUND_STYLE_LIST[i];
          if (st) {
            prefs.setGroundStyle(st.id);
            cb.onGroundStyleChanged?.();
            cb.onChanged?.();
          }
        },
      });
    }

    list.push(
      {
        label: '音樂',
        opts: levels,
        even: true,
        cur: () => audio.settings.music,
        pick: i => {
          audio.settings.music = i;
          audio.saveSettings();
        },
      },
      {
        label: '音效',
        opts: levels,
        even: true,
        cur: () => audio.settings.sfx,
        pick: i => {
          audio.settings.sfx = i;
          audio.saveSettings();
        },
      },
      {
        label: '語音',
        opts: levels,
        even: true,
        cur: () => audio.settings.voice,
        pick: i => {
          audio.settings.voice = i;
          audio.saveSettings();
        },
      },
    );

    if (!isInGame) {
      list.push({
        label: '靜音',
        opts: ON_OFF_MODES,
        cur: () => (audio.settings.mute ? 0 : 1),
        pick: i => {
          audio.settings.mute = i === 0;
          audio.saveSettings();
        },
      });
    } else {
      const tracks = Math.max(1, audio.bgmCount);
      const trackOpts = [...Array.from({ length: tracks }, (_, i) => String(i + 1)), '靜音'];
      list.push({
        label: '曲目',
        opts: trackOpts,
        even: true,
        wide: true,
        cur: () => (audio.settings.mute ? tracks : audio.curBgmIndex),
        pick: i => {
          if (i === tracks) {
            audio.settings.mute = !audio.settings.mute;
            audio.saveSettings();
          } else {
            if (audio.settings.mute) {
              audio.settings.mute = false;
              audio.saveSettings();
            }
            audio.playBgmTrack(i);
          }
        },
      });
    }
    return list;
  };

  let focusIdx = 0; // 0..rows.length-1 = setting rows; rows.length = bottom button bar
  let btnFocus = isInGame ? 2 : 1; // Default bottom focus on 關閉

  const w = 824;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const chipGap = 5;

  interface CellGeom {
    idx: number;
    rowNum: number;
    colNum: number;
    labelRightX: number;
    chipsX: number;
    chipsW: number;
    cy: number;
    chipRects: { x: number; y: number; w: number; h: number }[];
  }

  interface SheetLayout {
    rows: SysRowDef[];
    geoms: CellGeom[];
    y: number;
    h: number;
    chipH: number;
    btnY: number;
    btnH: number;
  }

  function computeLayout(rows: SysRowDef[]): SheetLayout {
    // Pass 1: count visual grid rows so sheet height & row pitch always fit 960x544 cleanly (even on Jiqing!)
    let totalGridRows = 0;
    let c = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].wide && c !== 0) {
        totalGridRows++;
        c = 0;
      }
      if (rows[i].wide) {
        totalGridRows++;
        c = 0;
      } else if (c === 0) {
        c = 1;
      } else {
        totalGridRows++;
        c = 0;
      }
    }
    if (c !== 0) totalGridRows++;

    const compact = totalGridRows >= 11;
    const rowStep = compact ? 33 : totalGridRows >= 10 ? 36 : 38;
    const chipH = compact ? 26 : 28;
    const btnH = compact ? 36 : 38;
    const topPad = 36;
    const botPad = btnH + 26;
    const h = Math.min(508, topPad + totalGridRows * rowStep + botPad);
    const y = Math.round((SCREEN_H - h) * 0.5) + 6;
    const gridY = y + topPad;
    const btnY = y + h - btnH - 18;

    const geoms: CellGeom[] = [];
    let r = 0;
    c = 0;
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (row.wide && c !== 0) {
        r++;
        c = 0;
      }
      const labelRightX = c === 0 ? x + 138 : x + 528;
      const chipsX = c === 0 ? x + 148 : x + 538;
      const chipsW = row.wide ? x + w - 24 - chipsX : c === 0 ? 258 : x + w - 24 - chipsX;
      const cy = gridY + r * rowStep;

      const n = row.opts.length;
      const rects: { x: number; y: number; w: number; h: number }[] = [];
      if (row.even) {
        const maxChipW = row.wide ? 54 : 58;
        const cw = Math.min(maxChipW, Math.floor((chipsW - chipGap * Math.max(0, n - 1)) / Math.max(1, n)));
        for (let i = 0; i < n; i++) {
          rects.push({ x: chipsX + i * (cw + chipGap), y: cy, w: cw, h: chipH });
        }
      } else {
        const rawW = row.opts.map(lbl => {
          const tw = lbl.includes('{')
            ? draw.measureRichText(lbl, 12, 0, !row.nozh)
            : texts.measure(lbl, 12, 0, !row.nozh);
          return Math.max(42, Math.ceil(tw + 20));
        });
        const total = rawW.reduce((a, b) => a + b, 0) + chipGap * Math.max(0, n - 1);
        const scale = total > chipsW ? (chipsW - chipGap * Math.max(0, n - 1)) / Math.max(1, total - chipGap * Math.max(0, n - 1)) : 1;
        let px = chipsX;
        for (let i = 0; i < n; i++) {
          const cw = Math.floor(rawW[i] * scale);
          rects.push({ x: px, y: cy, w: cw, h: chipH });
          px += cw + chipGap;
        }
      }
      geoms.push({ idx, rowNum: r, colNum: c, labelRightX, chipsX, chipsW, cy, chipRects: rects });

      if (row.wide) {
        r++;
        c = 0;
      } else if (c === 0) {
        c = 1;
      } else {
        r++;
        c = 0;
      }
    }
    return { rows, geoms, y, h, chipH, btnY, btnH };
  }

  let cachedOptKey = '';
  let cachedLayout: SheetLayout | null = null;
  function getLayout(): SheetLayout {
    const key = `${lang.mode}|${isInGame ? audio.bgmCount : 0}|${prefs.jqMusic}`;
    if (!cachedLayout || key !== cachedOptKey) {
      cachedOptKey = key;
      cachedLayout = computeLayout(buildRows());
    }
    return cachedLayout;
  }

  const bottomBtnRects = (lay: SheetLayout) => {
    const pad = 24;
    const gap = 12;
    const n = isInGame ? 3 : 2;
    const bw = Math.floor((w - pad * 2 - gap * (n - 1)) / n);
    return Array.from({ length: n }, (_, i) => ({ x: x + pad + i * (bw + gap), y: lay.btnY, w: bw, h: lay.btnH }));
  };

  const triggerBottomBtn = (bi: number) => {
    if (isInGame) {
      if (bi === 0) {
        if (cb.canSurrender && cb.onSurrender) {
          audio.ui('click');
          confirmAction = 'surrender';
          confirmBtn = 1;
        } else {
          audio.ui('error');
        }
      } else if (bi === 1) {
        audio.ui('click');
        confirmAction = 'title';
        confirmBtn = 1;
      } else {
        audio.ui('no');
        onClose();
      }
    } else {
      if (bi === 0) {
        audio.ui('click');
        if (cb.onOpenControls) cb.onOpenControls();
        else subHelp = createControlsHelpModal(() => { subHelp = null; });
      } else {
        audio.ui('no');
        onClose();
      }
    }
  };

  return {
    blocksBoard: true,
    update(dtMs, nowMs) {
      if (subHelp) {
        subHelp.update(dtMs, nowMs);
        return;
      }
      // Inline confirmation dialog for 投降 / 回到標題
      if (confirmAction) {
        if (input.left || input.right) {
          confirmBtn = confirmBtn === 0 ? 1 : 0;
          audio.ui('hover');
        }
        if (input.cancel) {
          confirmAction = null;
          audio.ui('no');
          return;
        }
        if (input.confirm) {
          const act = confirmAction;
          confirmAction = null;
          if (confirmBtn === 0) {
            audio.ui('yes');
            if (act === 'surrender') cb.onSurrender?.();
            else cb.onReturnTitle?.();
          } else {
            audio.ui('no');
          }
          return;
        }
        const cw = 420, ch = 176;
        const cx = Math.round((SCREEN_W - cw) * 0.5), cy = Math.round((SCREEN_H - ch) * 0.5);
        if (input.hitTap(cx + 34, cy + ch - 56, 164, 38)) {
          input.consumeTap();
          const act = confirmAction;
          confirmAction = null;
          audio.ui('yes');
          if (act === 'surrender') cb.onSurrender?.();
          else cb.onReturnTitle?.();
          return;
        }
        if (input.hitTap(cx + cw - 198, cy + ch - 56, 164, 38)) {
          input.consumeTap();
          confirmAction = null;
          audio.ui('no');
          return;
        }
        return;
      }

      const lay = getLayout();
      const { rows, geoms } = lay;
      const onButtons = focusIdx >= rows.length;
      const btnCount = isInGame ? 3 : 2;

      if (onButtons) {
        if (input.left || input.right) {
          btnFocus = (btnFocus + (input.right ? 1 : -1) + btnCount) % btnCount;
          audio.ui('hover');
        } else if (input.up) {
          focusIdx = Math.max(0, rows.length - 1);
          audio.ui('hover');
        } else if (input.down) {
          focusIdx = 0;
          audio.ui('hover');
        } else if (input.confirm) {
          triggerBottomBtn(btnFocus);
          return;
        }
      } else {
        const curG = geoms[focusIdx];
        const curRow = rows[focusIdx];
        if (input.up) {
          const targetR = curG.rowNum - 1;
          if (targetR < 0) {
            focusIdx = rows.length;
          } else {
            const match = geoms.find(g => g.rowNum === targetR && g.colNum === curG.colNum) ?? geoms.find(g => g.rowNum === targetR);
            focusIdx = match ? match.idx : Math.max(0, focusIdx - 1);
          }
          audio.ui('hover');
        } else if (input.down) {
          const maxR = geoms[geoms.length - 1]?.rowNum ?? 0;
          const targetR = curG.rowNum + 1;
          if (targetR > maxR) {
            focusIdx = rows.length;
          } else {
            const match = geoms.find(g => g.rowNum === targetR && g.colNum === curG.colNum) ?? geoms.find(g => g.rowNum === targetR);
            focusIdx = match ? match.idx : rows.length;
          }
          audio.ui('hover');
        } else if (input.btnPressed(BTN.L) || input.btnPressed(BTN.R)) {
          const mate = geoms.find(g => g.rowNum === curG.rowNum && g.idx !== curG.idx);
          if (mate) {
            focusIdx = mate.idx;
            audio.ui('hover');
          }
        } else if (input.left || input.right || input.confirm) {
          const n = curRow.opts.length;
          if (n === 1) {
            if (input.confirm) {
              audio.ui('click');
              curRow.pick(0);
            }
          } else {
            const dir = input.left ? -1 : 1;
            const c = curRow.cur();
            const next = c < 0 ? 0 : (c + dir + n) % n;
            audio.ui('click');
            curRow.pick(next);
          }
          return;
        }
      }

      if (input.cancel || input.btnPressed(BTN.START)) {
        audio.ui('no');
        onClose();
        return;
      }

      // Touch hits on every individual chip pill
      for (const g of geoms) {
        for (let vi = 0; vi < g.chipRects.length; vi++) {
          const rc = g.chipRects[vi];
          if (input.hitTap(rc.x, rc.y, rc.w, rc.h)) {
            input.consumeTap();
            focusIdx = g.idx;
            audio.ui('click');
            rows[g.idx].pick(vi);
            return;
          }
        }
      }

      // Touch hits on full-width bottom action buttons
      const bRects = bottomBtnRects(lay);
      for (let bi = 0; bi < bRects.length; bi++) {
        const br = bRects[bi];
        if (input.hitTap(br.x, br.y, br.w, br.h)) {
          input.consumeTap();
          focusIdx = rows.length;
          btnFocus = bi;
          triggerBottomBtn(bi);
          return;
        }
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(145, 10, 24, 68));
      const lay = getLayout();
      const { rows, geoms, y, h, chipH } = lay;
      draw.msgBox(x, y, w, h, { ribbon: isInGame ? '系統' : '設定', sheet: true });

      const curVals = rows.map(r => r.cur());
      const chipTh = texts.lineHeight(12, 0);
      const onButtons = focusIdx >= rows.length;

      // Pass 1: Focused row highlight band
      const fg = !onButtons ? geoms[focusIdx] : null;
      if (fg) {
        const bandX = fg.colNum === 0 ? x + 16 : x + 414;
        const bandW = fg.chipsX + fg.chipsW - bandX + 4;
        draw.roundRect(bandX, fg.cy - 2, bandW, chipH + 4, 10, argb(46, 255, 242, 130));
      }

      // Pass 2: Focused chip halo + ALL inactive chipOff skins + ALL active chipOn skins
      if (fg) {
        const cv = curVals[focusIdx];
        const fvi = cv < 0 ? 0 : cv;
        const frc = fg.chipRects[fvi];
        if (frc) draw.slice3H(draw.skins.focusHalo, frc.x, frc.y, frc.w, frc.h);
      }
      for (let gi = 0; gi < geoms.length; gi++) {
        const g = geoms[gi];
        const cv = curVals[g.idx];
        for (let vi = 0; vi < g.chipRects.length; vi++) {
          if (cv === vi) continue;
          const rc = g.chipRects[vi];
          draw.slice3H(draw.skins.chipOff, rc.x, rc.y, rc.w, rc.h);
        }
      }
      for (let gi = 0; gi < geoms.length; gi++) {
        const g = geoms[gi];
        const cv = curVals[g.idx];
        if (cv >= 0 && cv < g.chipRects.length) {
          const rc = g.chipRects[cv];
          draw.slice3H(draw.skins.chipOn, rc.x, rc.y, rc.w, rc.h);
        }
      }

      // Pass 3: ALL row labels & chip texts grouped by color (aligned optically to exact chip midpoint!)
      const lblPx = chipH <= 26 ? 13 : 14;
      const lblOffY = Math.round((chipH - 1) * 0.5 - texts.inkMid(lblPx, 1));
      const chipInk12 = texts.inkMid(12, 0);
      for (let gi = 0; gi < geoms.length; gi++) {
        const g = geoms[gi];
        if (!onButtons && g.idx === focusIdx) continue;
        draw.textRight(rows[g.idx].label, g.labelRightX, g.cy + lblOffY, lblPx, 0xffffffff, 1);
      }
      if (fg) {
        draw.textRight(rows[focusIdx].label, fg.labelRightX, fg.cy + lblOffY, lblPx, 0xfffff088, 1);
      }
      for (let gi = 0; gi < geoms.length; gi++) {
        const g = geoms[gi];
        const row = rows[g.idx];
        const cv = curVals[g.idx];
        for (let vi = 0; vi < row.opts.length; vi++) {
          if (cv === vi) continue;
          const rc = g.chipRects[vi];
          draw.richTextCenter(row.opts[vi], rc.x + rc.w * 0.5, Math.round(rc.y + (rc.h - 1) * 0.5 - chipInk12), 12, 0xffe8f0ff, 0, !row.nozh);
        }
      }
      for (let gi = 0; gi < geoms.length; gi++) {
        const g = geoms[gi];
        const row = rows[g.idx];
        const cv = curVals[g.idx];
        if (cv >= 0 && cv < row.opts.length) {
          const rc = g.chipRects[cv];
          draw.richTextCenter(row.opts[cv], rc.x + rc.w * 0.5, Math.round(rc.y + (rc.h - 1) * 0.5 - chipInk12), 12, 0xff5a2d00, 0, !row.nozh);
        }
      }

      // Exact upstream .sys-buttons row: 3 full-width equal glossy buttons (投降 red / 回到標題 gold / 關閉 white)!
      const bRects = bottomBtnRects(lay);
      if (isInGame) {
        draw.candyButton(bRects[0].x, bRects[0].y, bRects[0].w, bRects[0].h, '投降', 'no', {
          disabled: !cb.canSurrender,
          focused: onButtons && btnFocus === 0,
          px: 16,
        });
        draw.candyButton(bRects[1].x, bRects[1].y, bRects[1].w, bRects[1].h, '回到標題', 'gold', {
          focused: onButtons && btnFocus === 1,
          px: 16,
        });
        draw.candyButton(bRects[2].x, bRects[2].y, bRects[2].w, bRects[2].h, '關閉', 'ghost', {
          focused: onButtons && btnFocus === 2,
          px: 16,
        });
      } else {
        draw.candyButton(bRects[0].x, bRects[0].y, bRects[0].w, bRects[0].h, 'PS Vita 操作指南', 'gold', {
          focused: onButtons && btnFocus === 0,
          px: 15,
        });
        draw.candyButton(bRects[1].x, bRects[1].y, bRects[1].w, bRects[1].h, '關閉', 'ghost', {
          focused: onButtons && btnFocus === 1,
          px: 16,
        });
      }

      if (confirmAction) {
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(150, 8, 16, 48));
        const cw = 420, ch = 176;
        const cx = Math.round((SCREEN_W - cw) * 0.5), cy = Math.round((SCREEN_H - ch) * 0.5);
        draw.msgBox(cx, cy, cw, ch, { ribbon: confirmAction === 'surrender' ? '投降確認' : '回到標題' });
        draw.textCenter(
          confirmAction === 'surrender' ? '確定要投降嗎？' : '回到標題畫面？（未存檔進度會遺失）',
          cx + cw * 0.5,
          cy + 58,
          15,
          0xffffffff,
          1,
        );
        draw.candyButton(cx + 34, cy + ch - 56, 164, 38, confirmAction === 'surrender' ? '確定投降' : '確定返回', 'no', {
          focused: confirmBtn === 0,
          px: 15,
        });
        draw.candyButton(cx + cw - 198, cy + ch - 56, 164, 38, '取消', 'ghost', {
          focused: confirmBtn === 1,
          px: 15,
        });
      }

      if (subHelp) subHelp.render(nowMs);
    },
  };
}

// ---------------------------------------------------------------------------
// Controls Help Modal (.msg.sheet)
// ---------------------------------------------------------------------------
export function createControlsHelpModal(onClose: () => void): ModalView {
  return {
    blocksBoard: true,
    update() {
      if (input.confirm || input.cancel || input.tapped) {
        if (input.tapped) input.consumeTap();
        audio.ui('no');
        onClose();
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(150, 10, 24, 68));
      const w = 756;
      const h = 456;
      const x = (SCREEN_W - w) * 0.5;
      const y = (SCREEN_H - h) * 0.5 + 8;
      draw.msgBox(x, y, w, h, { ribbon: 'PS Vita 操作指南' });

      const lines: [string, string][] = [
        ['{OK} 確認', '擲骰前進 (GO!) ／ 確認選項 ／ 跳過對話'],
        ['{NO} 取消', '取消選單 ／ 返回 GO! 按鈕 ／ 關閉視窗'],
        ['{SQ} / {TR}', '回合中快速開啟「卡片」／「道具」；銀行與股市快速設為最大'],
        ['{L} / {R}', '棋盤 8 方向 45° 旋轉視角；商店、銀行與股市切換分頁'],
        ['{DPAD} / {LS}', '←→ 切換頂部金色工具列；↑↓ 切換 1～3 顆骰子或右側資訊分頁'],
        ['{RS} 右搖桿', '自由平移捲動地圖視野（觀察對手地產、神明與路障）'],
        ['{SELECT}', '快速切換右下角「四季月曆」與「全局小地圖」'],
        ['{START}', '打開系統選單（存檔、讀檔、資產總覽、電腦託管、系統設定）'],
        ['觸屏操作', '全程觸控：點擊 GO!、工具列、右側分頁、拖曳地圖與點擊查看地產'],
      ];

      lines.forEach(([k, desc], i) => {
        const ry = y + 40 + i * 38;
        draw.chipButton(x + 26, ry + 2, 168, 28, k, true, false, 12);
        draw.textFit(desc, x + 208, ry + 6, w - 232, 15, 0xffffffff, 1);
      });

      draw.candyButton(x + w * 0.5 - 104, y + h - 54, 208, 38, '我知道了', 'yes', {
        focused: true,
        px: 15,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// In-Game START Pause Menu Modal (.msg.sheet)
// ---------------------------------------------------------------------------
export function createPauseModal(opts: {
  canSave: boolean;
  autopilot: boolean;
  onResume: () => void;
  onOpenSave: () => void;
  onOpenLoad: () => void;
  onOpenLedger: () => void;
  onOpenCollection?: () => void;
  onOpenOptions: () => void;
  onToggleAutopilot: () => void;
  onReturnTitle: () => void;
}): ModalView {
  let sel = 0;
  const items: { label: string; enabled: boolean; variant: 'yes' | 'gold' | 'ghost' | 'no'; act: () => void }[] = [
    { label: '繼續遊戲', enabled: true, variant: 'yes', act: opts.onResume },
    {
      label: opts.canSave ? '儲存遊戲進度' : '儲存進度（限自己回合）',
      enabled: opts.canSave,
      variant: 'gold',
      act: opts.onOpenSave,
    },
    { label: '讀取遊戲存檔', enabled: true, variant: 'gold', act: opts.onOpenLoad },
    { label: '資產與情報總覽', enabled: true, variant: 'ghost', act: opts.onOpenLedger },
    ...(opts.onOpenCollection ? [{ label: '成就圖鑑收藏', enabled: true, variant: 'gold' as const, act: opts.onOpenCollection }] : []),
    {
      label: opts.autopilot ? '解除電腦託管（恢復手動）' : '開啟電腦託管代打',
      enabled: true,
      variant: 'ghost',
      act: opts.onToggleAutopilot,
    },
    { label: '系統與影音設定', enabled: true, variant: 'ghost', act: opts.onOpenOptions },
    { label: '返回主標題畫面', enabled: true, variant: 'no', act: opts.onReturnTitle },
  ];
  const rowStep = items.length >= 8 ? 46 : 50;
  const rowH = items.length >= 8 ? 38 : 40;
  const boxH = 54 + items.length * rowStep;

  return {
    blocksBoard: true,
    update() {
      if (input.up) {
        sel = (sel - 1 + items.length) % items.length;
        audio.ui('hover');
      } else if (input.down) {
        sel = (sel + 1) % items.length;
        audio.ui('hover');
      }
      if (input.cancel || input.btnPressed(BTN.START)) {
        audio.ui('no');
        opts.onResume();
        return;
      }
      if (input.confirm) {
        const it = items[sel];
        if (it.enabled) {
          audio.ui('yes');
          it.act();
        } else audio.ui('error');
        return;
      }
      const x = (SCREEN_W - 404) * 0.5;
      const y = (SCREEN_H - boxH) * 0.5 + 8;
      for (let i = 0; i < items.length; i++) {
        if (input.hitTap(x + 32, y + 38 + i * rowStep, 340, rowH)) {
          input.consumeTap();
          sel = i;
          if (items[i].enabled) {
            audio.ui('yes');
            items[i].act();
          } else audio.ui('error');
          return;
        }
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(145, 10, 24, 68));
      const w = 404;
      const x = (SCREEN_W - w) * 0.5;
      const y = (SCREEN_H - boxH) * 0.5 + 8;
      draw.msgBox(x, y, w, boxH, { ribbon: '系統選單', sheet: true });

      items.forEach((it, i) => {
        draw.candyButton(x + 32, y + 38 + i * rowStep, 340, rowH, it.label, it.variant, {
          focused: i === sel,
          disabled: !it.enabled,
          px: 15,
        });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Upstream-Faithful Title Screen & 960x540 New-Game Sheet
// ---------------------------------------------------------------------------
const MAP_PER_PAGE = 8;
const CITY_POSTCARDS: Record<number, { path: string; color: number }> = {
  100: { path: 'maps/remake/tokyo-postcard.jpg', color: 0xe84848 },
  101: { path: 'maps/remake/osaka-postcard.jpg', color: 0xf08c28 },
  102: { path: 'maps/remake/kyushu-postcard.jpg', color: 0x38b060 },
  103: { path: 'maps/remake/sapporo-postcard.jpg', color: 0x3898e8 },
  104: { path: 'maps/remake/okinawa-postcard.jpg', color: 0xc858e8 },
};

interface SeatSpec {
  character: number;
  human: boolean;
}

const AI_LEVEL_NAMES = ['簡單', '中級', '困難', '地獄'] as const;
const FINALE_MAP = 105;
const MONTH_TASK_LABELS = ['關', '每月 1 張', '每月 2 張', '完成就抽'] as const;

// ---------------------------------------------------------------------------
// Map Clear Stamps (rich4.clears) & Upstream Custom Rules (rich4.customRules)
// ---------------------------------------------------------------------------
const CLEARS_KEY = 'rich4.clears';
let clearsCache: Record<string, number> | null = null;

function readAllClears(): Record<string, number> {
  if (clearsCache) return clearsCache;
  try {
    const o = JSON.parse(localStorage.getItem(CLEARS_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = v;
    }
    clearsCache = out;
    return out;
  } catch {
    clearsCache = {};
    return clearsCache;
  }
}

export function getClears(mapId: number): number {
  return readAllClears()[String(mapId)] ?? 0;
}

export function recordClear(mapId: number): void {
  const o = readAllClears();
  o[String(mapId)] = (o[String(mapId)] ?? 0) + 1;
  try {
    localStorage.setItem(CLEARS_KEY, JSON.stringify(o));
  } catch {
    /* ignore */
  }
}

export interface CustomRulesState {
  cards: number[];
  tools: number[];
  objs: number[];
  stocks: number[];
  fac: FacilityOff[];
}

const CR_CARD_IDS = CARDS.filter((_, i) => deckSupply(false)[i] > 0).map(c => c.id);
const CR_TOOL_IDS = TOOLS.map(t => t.id);
const CR_OBJ_IDS: number[] = [
  OBJ.SmallWealth, OBJ.BigWealth, OBJ.SmallFortune, OBJ.BigFortune,
  OBJ.Angel, OBJ.EarthGod, OBJ.SmallPoor, OBJ.BigPoor,
  OBJ.SmallBadLuck, OBJ.BigBadLuck, OBJ.Devil, OBJ.Death,
  OBJ.Dog, OBJ.Gift, OBJ.Chest,
];
const CR_OBJ_NOTES: Record<number, string> = { [OBJ.Gift]: '送道具/卡片', [OBJ.Chest]: '送點券' };
const CR_FACILITIES: readonly { k: FacilityOff; name: string; desc: string }[] = [
  { k: 'noStocks', name: '股市關閉', desc: '整局不能買賣股票，公司格子也不能認購' },
  { k: 'noShop', name: '道具店不營業', desc: '道具店不買不賣道具和卡片' },
  { k: 'noLoans', name: '銀行不貸款', desc: '銀行不借錢' },
  { k: 'bankHoliday', name: '週末銀行休息', desc: '星期六、星期日不能存錢、取錢、貸款' },
  { k: 'noBlackMarket', name: '沒有黑市', desc: '每月的土地黑市不開' },
];
const CR_FAC_SET = new Set<string>(CR_FACILITIES.map(f => f.k));

function cleanCustomRules(raw: unknown): CustomRulesState {
  const o = (raw ?? {}) as Record<string, unknown>;
  const filt = (arr: unknown, ok: (n: number) => boolean) =>
    Array.isArray(arr)
      ? [...new Set(arr.filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && ok(x)))].sort((a, b) => a - b)
      : [];
  return {
    cards: filt(o.cards, n => CR_CARD_IDS.includes(n)),
    tools: filt(o.tools, n => CR_TOOL_IDS.includes(n)),
    objs: filt(o.objs, n => CR_OBJ_IDS.includes(n)),
    stocks: filt(o.stocks, n => n >= 0 && n < 12),
    fac: Array.isArray(o.fac) ? [...new Set(o.fac.filter((k): k is FacilityOff => typeof k === 'string' && CR_FAC_SET.has(k)))] : [],
  };
}

function loadCustomRules(): CustomRulesState {
  try {
    return cleanCustomRules(JSON.parse(localStorage.getItem('rich4.customRules') ?? 'null'));
  } catch {
    return { cards: [], tools: [], objs: [], stocks: [], fac: [] };
  }
}

function saveCustomRules(c: CustomRulesState) {
  try {
    localStorage.setItem('rich4.customRules', JSON.stringify({ ...c, stocks: [] }));
  } catch {
    /* ignore */
  }
}

function loadMapBannedStocks(mapId: number): number[] {
  try {
    const all = JSON.parse(localStorage.getItem('rich4.customStocks') ?? '{}') as Record<string, unknown>;
    return cleanCustomRules({ stocks: all[String(mapId)] }).stocks;
  } catch {
    return [];
  }
}

function saveMapBannedStocks(mapId: number, stocks: number[]) {
  try {
    const all = (JSON.parse(localStorage.getItem('rich4.customStocks') ?? '{}') ?? {}) as Record<string, number[]>;
    if (stocks.length) all[String(mapId)] = [...stocks];
    else delete all[String(mapId)];
    localStorage.setItem('rich4.customStocks', JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

function customRuleCount(c: CustomRulesState): number {
  return c.cards.length + c.tools.length + c.objs.length + c.stocks.length + c.fac.length;
}

function customBanOf(c: CustomRulesState): GameSettings['ban'] | undefined {
  if (!customRuleCount(c)) return undefined;
  const out: NonNullable<GameSettings['ban']> = {};
  if (c.cards.length) out.cards = [...c.cards];
  if (c.tools.length) out.tools = [...c.tools];
  if (c.objs.length) out.objs = [...c.objs];
  if (c.stocks.length) out.stocks = [...c.stocks];
  if (c.fac.length) out.fac = [...c.fac];
  return out;
}

export function createCustomRulesModal(
  mapId: number,
  initial: CustomRulesState,
  onChanged: (next: CustomRulesState) => void,
  onClose: () => void,
): ModalView {
  const c: CustomRulesState = cleanCustomRules(initial);
  const stockNames = mapId === FINALE_MAP ? null : mapStockNamesOf(mapId);
  const PAGES = [
    { k: 'cards', name: '卡片' },
    { k: 'tools', name: '道具' },
    { k: 'objs', name: '神仙寶箱' },
    { k: 'stocks', name: '股票' },
    { k: 'fac', name: '設施' },
  ] as const;

  let pageIdx = 0;
  let sel = 0;
  let scrollRow = 0;

  const pageCountOf = (pi: number): number => {
    if (pi === 0) return c.cards.length;
    if (pi === 1) return c.tools.length;
    if (pi === 2) return c.objs.length;
    if (pi === 3) return c.stocks.length;
    return c.fac.length;
  };

  const itemCount = (): number => {
    if (pageIdx === 0) return CR_CARD_IDS.length;
    if (pageIdx === 1) return CR_TOOL_IDS.length;
    if (pageIdx === 2) return CR_OBJ_IDS.length;
    if (pageIdx === 3) return stockNames ? stockNames.length : 0;
    return CR_FACILITIES.length;
  };

  const colsOf = (): number => (pageIdx === 4 ? 1 : pageIdx === 3 ? 3 : 5);
  const visRowsOf = (): number => (pageIdx === 4 ? 5 : pageIdx === 3 ? 4 : 3);

  const syncScroll = () => {
    const cols = colsOf();
    const vis = visRowsOf();
    const r = Math.floor(sel / cols);
    if (r < scrollRow) scrollRow = r;
    if (r >= scrollRow + vis) scrollRow = r - vis + 1;
    const totalRows = Math.max(1, Math.ceil(itemCount() / cols));
    scrollRow = Math.max(0, Math.min(scrollRow, Math.max(0, totalRows - vis)));
  };

  const toggleIdx = (idx: number) => {
    if (idx < 0 || idx >= itemCount()) return;
    const toggleNum = (arr: number[], v: number) => {
      const at = arr.indexOf(v);
      if (at >= 0) arr.splice(at, 1);
      else {
        arr.push(v);
        arr.sort((a, b) => a - b);
      }
    };
    if (pageIdx === 0) toggleNum(c.cards, CR_CARD_IDS[idx]);
    else if (pageIdx === 1) toggleNum(c.tools, CR_TOOL_IDS[idx]);
    else if (pageIdx === 2) toggleNum(c.objs, CR_OBJ_IDS[idx]);
    else if (pageIdx === 3) toggleNum(c.stocks, idx);
    else {
      const k = CR_FACILITIES[idx].k;
      const at = c.fac.indexOf(k);
      if (at >= 0) c.fac.splice(at, 1);
      else c.fac.push(k);
    }
    audio.ui('click');
    onChanged(cleanCustomRules(c));
  };

  const resetAll = () => {
    c.cards.length = 0;
    c.tools.length = 0;
    c.objs.length = 0;
    c.stocks.length = 0;
    c.fac.length = 0;
    audio.ui('click');
    onChanged(cleanCustomRules(c));
  };

  const w = 836;
  const h = 486;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5);
  const bodyX = x + 22;
  const bodyY = y + 92;
  const bodyW = w - 44;
  const bodyH = 326;

  return {
    blocksBoard: true,
    update() {
      if (input.btnPressed(BTN.L)) {
        pageIdx = (pageIdx + PAGES.length - 1) % PAGES.length;
        sel = 0;
        scrollRow = 0;
        audio.ui('hover');
        return;
      }
      if (input.btnPressed(BTN.R)) {
        pageIdx = (pageIdx + 1) % PAGES.length;
        sel = 0;
        scrollRow = 0;
        audio.ui('hover');
        return;
      }
      if (input.btnPressed(BTN.TRIANGLE) && customRuleCount(c) > 0) {
        resetAll();
        return;
      }
      if (input.cancel || input.btnPressed(BTN.START)) {
        audio.ui('yes');
        onClose();
        return;
      }

      const n = itemCount();
      const cols = colsOf();
      if (n > 0) {
        if (input.left) {
          sel = (sel - 1 + n) % n;
          syncScroll();
          audio.ui('hover');
        } else if (input.right) {
          sel = (sel + 1) % n;
          syncScroll();
          audio.ui('hover');
        } else if (input.up) {
          sel = sel - cols >= 0 ? sel - cols : Math.min(n - 1, sel + Math.floor((n - 1) / cols) * cols);
          syncScroll();
          audio.ui('hover');
        } else if (input.down) {
          sel = sel + cols < n ? sel + cols : sel % cols;
          syncScroll();
          audio.ui('hover');
        } else if (input.confirm) {
          toggleIdx(sel);
          return;
        }
      }

      // Touch: Top 5 tabs + flanking L/R shoulder badges (all strictly inside inner dashed frame)
      const tabW = 134;
      const tabGap = 10;
      const tabsTotalW = tabW * PAGES.length + tabGap * (PAGES.length - 1);
      const tabX0 = x + Math.round((w - tabsTotalW) * 0.5);
      if (input.hitTap(x + 22, y + 46, tabX0 - (x + 22) - 2, 36)) {
        input.consumeTap();
        pageIdx = (pageIdx + PAGES.length - 1) % PAGES.length;
        sel = 0;
        scrollRow = 0;
        audio.ui('click');
        return;
      }
      if (input.hitTap(tabX0 + tabsTotalW + 2, y + 46, x + w - 22 - (tabX0 + tabsTotalW + 2), 36)) {
        input.consumeTap();
        pageIdx = (pageIdx + 1) % PAGES.length;
        sel = 0;
        scrollRow = 0;
        audio.ui('click');
        return;
      }
      for (let i = 0; i < PAGES.length; i++) {
        if (input.hitTap(tabX0 + i * (tabW + tabGap), y + 48, tabW, 32)) {
          input.consumeTap();
          pageIdx = i;
          sel = 0;
          scrollRow = 0;
          audio.ui('click');
          return;
        }
      }

      // Touch: Scroll up/down arrows when scrollable
      const totalRows = Math.ceil(n / cols);
      const vis = visRowsOf();
      if (totalRows > vis) {
        if (scrollRow > 0 && input.hitTap(x + w - 42, bodyY, 30, 32)) {
          input.consumeTap();
          scrollRow--;
          audio.ui('hover');
          return;
        }
        if (scrollRow + vis < totalRows && input.hitTap(x + w - 42, bodyY + bodyH - 32, 30, 32)) {
          input.consumeTap();
          scrollRow++;
          audio.ui('hover');
          return;
        }
      }

      // Touch: Grid items
      if (n > 0) {
        const cellW = pageIdx === 4 ? bodyW - 24 : Math.floor((bodyW - 26 - (cols - 1) * 10) / cols);
        const cellH = pageIdx === 4 ? 56 : pageIdx === 3 ? 68 : 98;
        const gapY = pageIdx === 4 ? 8 : 10;
        for (let r = 0; r < vis; r++) {
          const row = scrollRow + r;
          for (let col = 0; col < cols; col++) {
            const idx = row * cols + col;
            if (idx >= n) break;
            const cx = bodyX + (pageIdx === 4 ? 0 : col * (cellW + 10));
            const cy = bodyY + 4 + r * (cellH + gapY);
            if (input.hitTap(cx, cy, cellW, cellH)) {
              input.consumeTap();
              sel = idx;
              toggleIdx(idx);
              return;
            }
          }
        }
      }

      // Touch: Reset & Done footer buttons
      if (customRuleCount(c) > 0 && input.hitTap(x + w - 264, y + h - 54, 112, 38)) {
        input.consumeTap();
        resetAll();
        return;
      }
      if (input.hitTap(x + w - 142, y + h - 54, 118, 38)) {
        input.consumeTap();
        audio.ui('yes');
        onClose();
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(165, 8, 16, 42));
      draw.msgBox(x, y, w, h, { ribbon: '自訂規則', radius: 22 });

      // 5 Tabs with live ban count badges + symmetrically inset L/R icons inside the dashed border
      const tabW = 134;
      const tabGap = 10;
      const tabsTotalW = tabW * PAGES.length + tabGap * (PAGES.length - 1);
      const tabX0 = x + Math.round((w - tabsTotalW) * 0.5);
      PAGES.forEach((p, i) => {
        const tx = tabX0 + i * (tabW + tabGap);
        const cnt = pageCountOf(i);
        const lbl = cnt > 0 ? `${p.name} (${cnt})` : p.name;
        draw.chipButton(tx, y + 48, tabW, 32, lbl, i === pageIdx, false, 12);
      });
      // Clean tabs without Vita L/R clutter (L/R remain silently bound!)

      // Content area
      const n = itemCount();
      const cols = colsOf();
      const vis = visRowsOf();
      const totalRows = Math.ceil(n / cols);

      if (pageIdx === 3 && !stockNames) {
        draw.innerBox(bodyX, bodyY + 12, bodyW, 120, { r: 14 });
        draw.textCenter('這張地圖沒有股市（大富翁城）', x + w * 0.5, bodyY + 62, 15, 0xffd8e8ff, 1);
      } else {
        const cellW = pageIdx === 4 ? bodyW - 24 : Math.floor((bodyW - 26 - (cols - 1) * 10) / cols);
        const cellH = pageIdx === 4 ? 56 : pageIdx === 3 ? 68 : 98;
        const gapY = pageIdx === 4 ? 8 : 10;

        for (let r = 0; r < vis; r++) {
          const row = scrollRow + r;
          for (let col = 0; col < cols; col++) {
            const idx = row * cols + col;
            if (idx >= n) break;
            const cx = bodyX + (pageIdx === 4 ? 0 : col * (cellW + 10));
            const cy = bodyY + 4 + r * (cellH + gapY);
            const isSel = idx === sel;

            if (pageIdx === 4) {
              const f = CR_FACILITIES[idx];
              const off = c.fac.includes(f.k);
              draw.roundRect(cx, cy, cellW, cellH, 12, off ? argb(225, 118, 28, 42) : isSel ? argb(225, 36, 82, 168) : argb(195, 16, 36, 82));
              draw.strokeRoundRect(cx, cy, cellW, cellH, 12, isSel ? 2.5 : 1.5, isSel ? 0xffffe866 : off ? 0xffff7878 : 0xff5a82c8);
              draw.text(T(f.name), cx + 16, cy + 8, 15, off ? 0xffffd8d8 : 0xffffffff, 1);
              draw.textFit(T(f.desc), cx + 16, cy + 31, cellW - 140, 12, 0xffd4e4ff, 0);
              draw.chipButton(cx + cellW - 104, cy + 14, 88, 28, off ? '已關閉' : '正常開啟', off, false, 12);
              continue;
            }

            let off = false;
            let title = '';
            let note = '';
            if (pageIdx === 0) {
              const id = CR_CARD_IDS[idx];
              off = c.cards.includes(id);
              title = CARDS[id - 1]?.name ?? `卡片 ${id}`;
            } else if (pageIdx === 1) {
              const id = CR_TOOL_IDS[idx];
              off = c.tools.includes(id);
              title = TOOLS[id - 1]?.name ?? `道具 ${id}`;
              note = TOOLS[id - 1]?.inShop ? '' : '研究所';
            } else if (pageIdx === 2) {
              const id = CR_OBJ_IDS[idx];
              off = c.objs.includes(id);
              title = OBJECT_NAMES[id - 1] ?? `物件 ${id}`;
              note = CR_OBJ_NOTES[id] ?? '';
            } else {
              off = c.stocks.includes(idx);
              title = stockNames?.[idx] ?? `股票 ${idx + 1}`;
              note = `代碼 #${String(idx + 1).padStart(2, '0')}`;
            }

            draw.roundRect(cx, cy, cellW, cellH, 12, off ? argb(215, 96, 22, 34) : isSel ? argb(225, 42, 92, 180) : argb(195, 16, 36, 82));
            draw.strokeRoundRect(cx, cy, cellW, cellH, 12, isSel ? 2.5 : 1.5, isSel ? 0xffffe866 : off ? 0xffff6e6e : 0xff5a82c8);

            if (pageIdx === 0) {
              drawCardArt(CR_CARD_IDS[idx], cx + Math.round((cellW - 44) * 0.5), cy + 6, 44, 62);
              draw.textFit(T(title), cx + 4, cy + 72, cellW - 8, 12, off ? 0xffffc0c0 : 0xffffffff, 1, 'center');
            } else if (pageIdx === 1) {
              drawToolArt(CR_TOOL_IDS[idx], cx + Math.round((cellW - 50) * 0.5), cy + 6, 50, 50);
              draw.textFit(T(title), cx + 4, cy + 60, cellW - 8, 12, off ? 0xffffc0c0 : 0xffffffff, 1, 'center');
              if (note) draw.textCenter(T(note), cx + cellW * 0.5, cy + 78, 12, 0xffa8d8ff, 0);
            } else if (pageIdx === 2) {
              bank.drawSpriteInBox('Data', 395 + CR_OBJ_IDS[idx], 0, cx + Math.round((cellW - 50) * 0.5), cy + 6, 50, 50);
              draw.textFit(T(title), cx + 4, cy + 60, cellW - 8, 12, off ? 0xffffc0c0 : 0xffffffff, 1, 'center');
              if (note) draw.textCenter(T(note), cx + cellW * 0.5, cy + 78, 12, 0xffffea9a, 0);
            } else {
              draw.textFit(T(title), cx + 10, cy + 16, cellW - 20, 15, off ? 0xffffc0c0 : 0xfffff4b8, 1, 'center');
              draw.textCenter(note, cx + cellW * 0.5, cy + 42, 12, 0xffbdd4ff, 0, false);
            }

            if (off) {
              draw.roundRect(cx + cellW - 48, cy + 4, 44, 17, 6, 0xffd82838);
              draw.textCenter('不出現', cx + cellW - 26, cy + 5, 12, 0xffffffff, 0);
            }
          }
        }

        // Scroll indicator rail
        if (totalRows > vis) {
          const rx = x + w - 34;
          draw.roundRect(rx, bodyY + 4, 14, bodyH - 8, 7, argb(120, 10, 20, 48));
          const thumbH = Math.max(28, Math.round(((bodyH - 12) * vis) / totalRows));
          const thumbY = bodyY + 6 + Math.round(((bodyH - 12 - thumbH) * scrollRow) / Math.max(1, totalRows - vis));
          draw.roundRect(rx + 2, thumbY, 10, thumbH, 5, 0xffffd85a);
        }
      }

      // Footer hint & action buttons
      const totalBans = customRuleCount(c);
      const hint = pageIdx === 4 ? '開啟的限制項本局立即生效' : '點擊項目切換「本局不出現」（電腦同步生效）';
      draw.text(hint, x + 26, y + h - 43, 12, 0xffd6e8ff, 0);
      if (totalBans > 0) {
        draw.candyButton(x + w - 264, y + h - 54, 112, 38, '全部恢復', 'ghost', { px: 13 });
      }
      draw.candyButton(x + w - 142, y + h - 54, 118, 38, '完成', 'yes', { px: 15 });
    },
  };
}

type SetupRuleRow =
  | {
      key: 'fund' | 'traffic' | 'land' | 'days' | 'rtLen' | 'victory' | 'ai' | 'monthTasks' | 'pace' | 'custom';
      label: string;
      value: string;
      fixed?: boolean;
      hot?: boolean;
      on?: boolean;
    }
  | {
      key: 'mode';
      label: string;
      enabled: boolean;
      realtime: boolean;
    };

export class TitleAndSetupFlow {
  mode: 'title' | 'setup' = 'title';
  subModal: ModalView | null = null;

  private titleSel = 0; // 0=START, 1=LOAD, 2=OPTION, 3=HELP
  private maps: VitaMapInfo[] = [];

  // Exact upstream New-Game Sheet state (main.ts:515-672)
  private kind: 'orig' | 'custom' | 'tycoon' = 'orig';
  private mapPage = 0;
  private selectedMapId = 0;
  private count = 4;
  private seats: SeatSpec[] = [
    { character: 0, human: true },
    { character: 1, human: false },
    { character: 2, human: false },
    { character: 3, human: false },
  ];
  private pickingSeat = 0;

  // Gamepad focus area on New-Game Sheet: 0=Maps, 1=Characters, 2=Rules/Start
  private setupPane = 0;
  private charCursor = 0;
  private ruleCursor = 0;

  private fundIndex = 2; // 10萬
  private traffic: 0 | 1 | 2 = 0;
  private landLimitIndex = 0;
  private daysLimitIndex = 0;
  private victoryIndex = 0;
  private aiLevel: 0 | 1 | 2 | 3 = 1;
  private monthTasks: 0 | 1 | 2 | 3 = 0;
  private realtime: 0 | 1 = 0;
  private rtLen = 0; // RT_LENGTHS = [20, 15, 0] -> 20 分鐘 default
  private pace: 0 | 1 | 2 = 1;
  private customRules: CustomRulesState = loadCustomRules();
  private customStockMapId = -999;

  constructor(private readonly onStartGame: (game: Game, world: World | null) => void) {}

  enterTitle() {
    this.mode = 'title';
    this.subModal = null;
    this.maps = getPlayableMaps();
    if (!this.maps.some(m => m.id === this.selectedMapId)) {
      this.selectedMapId = this.maps[0]?.id ?? 0;
    }
    audio.playTheme(Theme.title);
    // Warm HD Title Backdrop & Title Buttons immediately; silently pre-warm shared gameplay HUD & postcards on Core 1/2!
    bank.clearBgQueues();
    bank.pic('hd_ui/title_bg.jpg', true, false);
    bank.warmSprite('Data', 1, true);
    bank.queueBgSprite('Data', 2, true);
    for (const d of [0, 1, 2, 7, 3, 4, 5, 6]) bank.queueBgSprite('Panel', d, true);
    bank.queueBgSprite('map', 24);
    bank.queueBgSprite('map', 25);
    for (const m of this.maps.slice(0, 8)) bank.queueBgPic(m.postcardPath);
  }

  private filteredMaps(): VitaMapInfo[] {
    if (this.kind === 'tycoon') return [];
    return this.maps.filter(m => m.kind === this.kind);
  }

  private setKind(k: 'orig' | 'custom' | 'tycoon') {
    this.kind = k;
    this.mapPage = 0;
    if (k !== 'tycoon') {
      const list = this.filteredMaps();
      if (list.length > 0 && !list.some(m => m.id === this.selectedMapId)) {
        this.selectedMapId = list[0].id;
      }
      for (const m of list.slice(0, MAP_PER_PAGE)) bank.pic(m.postcardPath);
    } else {
      for (const id of TYCOON_MAPS) {
        const p = CITY_POSTCARDS[id]?.path;
        if (p) bank.pic(p);
      }
    }
  }

  private rerollOpponents() {
    const used = new Set<number>();
    for (let i = 0; i < this.count; i++) {
      if (this.seats[i].human || i === 0) used.add(this.seats[i].character);
    }
    const pool = CHARACTERS.map(c => c.id).filter(id => !used.has(id));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let pi = 0;
    for (let i = 0; i < this.count; i++) {
      if (!this.seats[i].human && i > 0) {
        this.seats[i].character = pool[pi++] ?? (i % CHARACTERS.length);
      }
    }
  }

  private pickCharacter(chId: number) {
    if (this.kind === 'tycoon') {
      this.seats[0].character = chId;
      audio.sfx(5);
      return;
    }
    const who = this.pickingSeat < this.count && this.seats[this.pickingSeat]?.human ? this.pickingSeat : 0;
    const other = this.seats.findIndex((s, i) => i !== who && s.character === chId);
    if (other >= 0) {
      this.seats[other].character = this.seats[who].character;
    }
    this.seats[who].character = chId;
    audio.sfx(5);
  }

  update(dtMs: number, nowMs: number) {
    if (this.subModal) {
      this.subModal.update(dtMs, nowMs);
      return;
    }
    if (this.mode === 'title') this.updateTitle();
    else this.updateSetup();
  }

  // -------------------------------------------------------------------------
  // Title Screen Input & Render (HD Data#1 Globe Backdrop + Illustrated Buttons)
  // -------------------------------------------------------------------------
  private titleButtonBoxes(): { x: number; y: number; w: number; h: number; frame: number; label: string }[] {
    // 3 classic HD redrawn buttons centered along the bottom (matching upstream main.ts:254-272)
    // Scale by PLATE ratios so the 3 gold label plates sit at identical visual width!
    const PLATE: Record<number, number> = { 1: 374 / 432, 3: 342 / 428, 5: 329 / 392 };
    const baseW = 148;
    const baseH = 142;
    const specs: [number, string][] = [
      [1, '開始遊戲'],
      [3, '讀取進度'],
      [5, '系統設定'],
    ];
    const gap = 36;
    const widths = specs.map(([fr]) => Math.round(baseW * (PLATE[1] / PLATE[fr])));
    const totalW = widths.reduce((a, b) => a + b, 0) + gap * (specs.length - 1);
    let cx = Math.round((SCREEN_W - totalW) * 0.5);
    return specs.map(([frame, label], i) => {
      const w = widths[i];
      const h = Math.round(baseH * (w / baseW));
      const box = { x: cx, y: SCREEN_H - h - 34, w, h, frame, label };
      cx += w + gap;
      return box;
    });
  }

  openCollection(initialDetailId?: string) {
    invalidateCollectionCache();
    this.subModal = createCollectionModal(
      id => mapNameOf(id),
      () => {
        this.subModal = null;
      },
      { initialDetailId },
    );
  }

  openRanks() {
    this.subModal = createLocalRanksModal(() => {
      this.subModal = null;
    });
  }

  private updateTitle() {
    const actions = [
      () => {
        this.mode = 'setup';
        this.setupPane = 0;
        this.setKind(this.kind);
        audio.playTheme(Theme.setup);
      },
      () => {
        this.subModal = createSaveLoadModal(
          'load',
          slot => {
            const loaded = readSaveSlot(slot);
            if (loaded) {
              this.subModal = null;
              this.onStartGame(loaded.game, loaded.world);
            }
          },
          () => {
            this.subModal = null;
          },
        );
      },
      () => {
        this.subModal = createOptionsModal(() => {
          this.subModal = null;
        });
      },
      () => {
        this.openCollection();
      },
      () => {
        this.subModal = createControlsHelpModal(() => {
          this.subModal = null;
        });
      },
      () => {
        this.openRanks();
      },
    ];

    if (input.btnPressed(BTN.TRIANGLE)) {
      this.titleSel = 3;
      audio.ui('click');
      actions[3]();
      return;
    }
    if (input.btnPressed(BTN.SQUARE)) {
      this.titleSel = 5;
      audio.ui('click');
      actions[5]();
      return;
    }
    if (input.left || input.up) {
      this.titleSel = (this.titleSel - 1 + actions.length) % actions.length;
      audio.ui('hover');
    } else if (input.right || input.down) {
      this.titleSel = (this.titleSel + 1) % actions.length;
      audio.ui('hover');
    }
    if (input.confirm || input.btnPressed(BTN.START)) {
      audio.ui('yes');
      actions[this.titleSel]();
      return;
    }

    const boxes = this.titleButtonBoxes();
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (input.hitTap(b.x, b.y, b.w, b.h)) {
        input.consumeTap();
        this.titleSel = i;
        audio.ui('yes');
        actions[i]();
        return;
      }
    }
    // Top-left Collection Gallery ("圖鑑") button & Local Leaderboard ("排行榜") button directly below it
    if (input.hitTap(16, 16, 138, 36)) {
      input.consumeTap();
      this.titleSel = 3;
      audio.ui('click');
      actions[3]();
      return;
    }
    if (input.hitTap(16, 58, 138, 34)) {
      input.consumeTap();
      this.titleSel = 5;
      audio.ui('click');
      actions[5]();
      return;
    }
    // Top-right Controls Help pill
    if (input.hitTap(SCREEN_W - 134, 16, 118, 36)) {
      input.consumeTap();
      this.titleSel = 4;
      audio.ui('click');
      actions[4]();
      return;
    }
  }

  private renderTitle(nowMs: number) {
    // Full-screen crisp HD RichMan 4 Title Artwork (Data/0001 frame 0, 960x720 -> top-biased crop so logo is unclipped!)
    draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff1648a0);
    const bgTex = bank.pic('hd_ui/title_bg.jpg');
    if (bgTex) {
      const visH = (SCREEN_H / SCREEN_W) * (bgTex.w / Math.max(1, bgTex.h));
      const v0 = Math.max(0, Math.min(1 - visH, 0.01));
      draw.quad(bgTex.id, 0, 0, SCREEN_W, SCREEN_H, 0, v0, 1, v0 + visH);
    } else {
      bank.drawSpriteInBox('Data', 1, 0, 0, 0, SCREEN_W, SCREEN_H);
    }

    // Smooth bottom vignette (non-overlapping bands) so bottom buttons & hint pop cleanly
    draw.gradRectV(0, SCREEN_H - 165, SCREEN_W, 165, argb(0, 10, 22, 60), argb(122, 10, 22, 60), 22);

    // Top-left compact Collection Gallery ("圖鑑") pill matching top-right "操作說明" height (36px), native 1:1 15px/12px font sizes, no Vita key icon
    const colSum = collectionSummary();
    draw.candyButton(16, 16, 138, 36, '', 'gold', {
      focused: this.titleSel === 3,
      px: 15,
    });
    const tBtn1Cy = 16 + 17;
    bank.drawPicInBox('maps/remake/challenge/icon.png', 26, tBtn1Cy - 10, 20, 20, 'contain');
    draw.text('圖鑑', 49, Math.round(tBtn1Cy - texts.inkMid(15, 0)), 15, 0xff5a2d00, 0);
    draw.roundRect(84, tBtn1Cy - 9.5, 59, 19, 9.5, argb(198, 156, 38, 20));
    draw.strokeRoundRect(84, tBtn1Cy - 9.5, 59, 19, 9.5, 1.0, argb(210, 255, 234, 156));
    draw.textCenter(`${colSum.have}/${colSum.total}`, 113.5, Math.round(tBtn1Cy - texts.inkMid(12, 0)), 12, 0xfffff8dc, 0, false);

    // Local Leaderboard ("排行榜") pill directly below 圖鑑 (matching Android 1.4.2 ranks.ts placement!)
    const rankCnt = readLocalRanks().length;
    draw.candyButton(16, 58, 138, 34, '', 'gold', {
      focused: this.titleSel === 5,
      px: 14,
    });
    const tBtn2Cy = 58 + 16;
    draw.text('★', 26, Math.round(tBtn2Cy - texts.inkMid(15, 0)), 15, 0xffd26800, 0);
    draw.text(T('排行榜'), 45, Math.round(tBtn2Cy - texts.inkMid(14, 0)), 14, 0xff5a2d00, 0);
    draw.roundRect(102, tBtn2Cy - 9, 42, 18, 9, argb(198, 42, 92, 178));
    draw.strokeRoundRect(102, tBtn2Cy - 9, 42, 18, 9, 1.0, argb(210, 224, 244, 255));
    draw.textCenter(T(`${rankCnt}筆`), 123, Math.round(tBtn2Cy - texts.inkMid(12, 0)), 12, 0xffffffff, 0, false);

    // Top-right Controls Guide candy button
    draw.candyButton(SCREEN_W - 134, 16, 118, 36, '操作說明', 'gold', {
      focused: this.titleSel === 4,
      px: 15,
    });

    // Bottom 3 Classic HD Illustrated RichMan 4 Title Buttons (START / LOAD / OPTION) with silky 60fps hover bob!
    const boxes = this.titleButtonBoxes();
    const phase = nowMs * (Math.PI * 2 / 2100);
    const bob = Math.sin(phase) * 4.0;
    const breath = Math.sin(phase) * 0.015;
    boxes.forEach((b, i) => {
      const focused = this.titleSel === i;
      const sc = focused ? 1.075 + breath : 1.0;
      const dw = b.w * sc;
      const dh = b.h * sc;
      const dx = b.x + (b.w - dw) * 0.5;
      const dy = b.y + (b.h - dh) * 0.5 - (focused ? 6 + bob : 0);

      if (focused) {
        draw.softGlowCircle(dx + dw * 0.5, dy + dh * 0.62, dw * 0.48, 0xffe266, 95, false);
      }

      const fr = focused ? b.frame + 1 : b.frame;
      if (!bank.drawSpriteInBox('Data', 1, fr, dx, dy, dw, dh)) {
        draw.candyButton(dx + 8, dy + dh * 0.35, dw - 16, 48, b.label, i === 0 ? 'yes' : 'gold', {
          focused,
          px: 20,
        });
      }
    });

    // Bottom subtle note pill & Vita version badge (matching .title-note / .title-ver) with crisp PS Vita icons!
    const hintStr = '全程支援觸屏與按鍵操作';
    const hw = draw.measureRichText(hintStr, 12, 0) + 28;
    draw.roundRect(SCREEN_W * 0.5 - hw * 0.5, SCREEN_H - 27, hw, 21, 10.5, argb(135, 0, 18, 60));
    draw.richTextCenter(hintStr, SCREEN_W * 0.5, SCREEN_H - 25, 12, 0xffffffff, 0);
    draw.roundRect(SCREEN_W - 122, SCREEN_H - 27, 110, 21, 10.5, argb(150, 0, 18, 60));
    draw.textCenter('PSVita v1.3.0', SCREEN_W - 67, SCREEN_H - 24, 12, 0xfffff29a, 0, false);
  }

  // -------------------------------------------------------------------------
  // Upstream-Faithful 960x540 New-Game Sheet (.msg.sheet.ng-sheet)
  // -------------------------------------------------------------------------
  private isVoyage(): boolean {
    return this.kind !== 'tycoon' && this.selectedMapId === NANJING_MAP;
  }

  private isRtActive(): boolean {
    return this.kind !== 'tycoon' && this.realtime === 1 && rtMapOk(this.selectedMapId);
  }

  private syncSetupConstraints() {
    if (!this.isVoyage() && this.count < 2) this.count = 2;
    if (this.isRtActive()) {
      for (let i = 0; i < this.seats.length; i++) this.seats[i].human = i === 0;
      this.pickingSeat = 0;
    }
    if (this.kind !== 'tycoon' && this.customStockMapId !== this.selectedMapId) {
      this.customStockMapId = this.selectedMapId;
      this.customRules.stocks = this.selectedMapId === FINALE_MAP ? [] : loadMapBannedStocks(this.selectedMapId);
    }
  }

  private openCustomRulesModal() {
    const mid = this.selectedMapId;
    this.syncSetupConstraints();
    this.subModal = createCustomRulesModal(
      mid,
      this.customRules,
      next => {
        this.customRules = next;
        saveCustomRules(next);
        if (mid !== FINALE_MAP) saveMapBannedStocks(mid, next.stocks);
      },
      () => {
        this.subModal = null;
      },
    );
  }

  private buildRuleRows(): SetupRuleRow[] {
    const isTy = this.kind === 'tycoon';
    const voyage = this.isVoyage();
    const finale = !isTy && this.selectedMapId === FINALE_MAP;
    const rtAllowed = !isTy && rtMapOk(this.selectedMapId);
    const isRt = rtAllowed && this.realtime === 1;

    const rows: SetupRuleRow[] = [
      { key: 'fund', label: RULE_LABELS.fundIndex, value: RULE_ITEMS.fundIndex[this.fundIndex] ?? money(FUNDS[this.fundIndex]) },
      voyage
        ? { key: 'traffic', label: RULE_LABELS.traffic, value: '航海', fixed: true }
        : { key: 'traffic', label: RULE_LABELS.traffic, value: RULE_ITEMS.traffic[this.traffic] ?? '步行' },
    ];
    if (!voyage) {
      rows.push({
        key: 'land',
        label: RULE_LABELS.landLimitIndex,
        value: RULE_ITEMS.landLimitIndex[this.landLimitIndex] ?? '無限期',
      });
    }
    if (isTy) {
      rows.push({ key: 'ai', label: '電腦難度', value: AI_LEVEL_NAMES[this.aiLevel] ?? '中級' });
    } else if (isRt) {
      const mins = RT_LENGTHS[this.rtLen] ?? 0;
      rows.push({ key: 'rtLen', label: '對局時間', value: mins ? `${mins} 分鐘` : '無限制' });
      rows.push({ key: 'ai', label: '電腦難度', value: AI_LEVEL_NAMES[this.aiLevel] ?? '中級' });
    } else {
      if (!voyage) {
        rows.push({
          key: 'days',
          label: RULE_LABELS.daysLimitIndex,
          value: RULE_ITEMS.daysLimitIndex[this.daysLimitIndex] ?? '無限',
        });
        rows.push({
          key: 'victory',
          label: RULE_LABELS.victoryIndex,
          value: RULE_ITEMS.victoryIndex[this.victoryIndex] ?? '無限',
        });
      }
      rows.push({ key: 'ai', label: '電腦難度', value: AI_LEVEL_NAMES[this.aiLevel] ?? '中級' });
      if (!finale && !voyage) {
        rows.push({
          key: 'monthTasks',
          label: '挑戰模式',
          value: MONTH_TASK_LABELS[this.monthTasks],
          hot: true,
          on: this.monthTasks > 0,
        });
      }
    }
    if (!isTy) {
      rows.push({ key: 'mode', label: '玩法', enabled: rtAllowed, realtime: isRt });
      rows.push({ key: 'pace', label: '遊戲節奏', value: PACE_NAMES[this.pace] ?? '原版' });
      const banCnt = customRuleCount(this.customRules);
      rows.push({
        key: 'custom',
        label: '自訂規則',
        value: banCnt > 0 ? `已限制 ${banCnt} 項 ›` : '未設定 ›',
        hot: true,
        on: banCnt > 0,
      });
    }
    return rows;
  }

  private launchConfiguredGame() {
    this.syncSetupConstraints();
    const startDate = today();
    const seed = (Math.floor(Date.now()) ^ 0x5a17c3) >>> 0 || 1234567;

    if (this.kind === 'tycoon') {
      const settings = tycoonSettings(this.seats[0].character, {
        fundIndex: this.fundIndex,
        traffic: this.traffic,
        landLimitIndex: this.landLimitIndex,
        startDate,
        seed,
        aiLevel: this.aiLevel,
      });
      const boards = TYCOON_MAPS.map(mid => parseBoard(loadRawMapData(mid)));
      const world = new World(settings, boards);
      attachLedger(world.players, new Ledger(world.players.length));
      const shown = world.cities[Math.max(0, world.view())] ?? world.cities[0];
      this.onStartGame(shown, world);
      return;
    }

    const voyage = this.isVoyage();
    const activePlayers = this.seats.slice(0, this.count).map(s => ({ character: s.character, human: s.human }));
    if (activePlayers.length < (voyage ? 1 : 2)) {
      audio.ui('error');
      return;
    }
    if (!activePlayers.some(p => p.human)) {
      activePlayers[0].human = true;
    }

    const mapId = this.selectedMapId;
    let board = loadMapArt(mapId).board;
    if (mapId === NANJING_MAP) {
      board = mergeVoyage(board, loadMapArt(SEA_MAP).board);
    }

    const ban = customBanOf(this.customRules);
    if (this.isRtActive()) {
      const settings: GameSettings = {
        mapId,
        players: activePlayers.map((p, i) => ({ ...p, human: i === 0 })),
        fundIndex: this.fundIndex,
        traffic: voyage ? 0 : this.traffic,
        landLimitIndex: voyage ? 0 : this.landLimitIndex,
        daysLimitIndex: 0,
        victoryIndex: 0,
        startDate,
        seed,
        pace: this.pace,
        aiLevel: this.aiLevel,
        ...(ban ? { ban } : {}),
        realtime: { length: (RT_LENGTHS[this.rtLen] ?? 0) * 60_000 },
      };
      const game = new Game(settings, board);
      attachLedger(game.players, new Ledger(game.players.length));
      this.onStartGame(game, null);
      return;
    }

    const settings: GameSettings = {
      mapId,
      players: activePlayers,
      fundIndex: this.fundIndex,
      traffic: voyage ? 0 : this.traffic,
      landLimitIndex: voyage ? 0 : this.landLimitIndex,
      daysLimitIndex: voyage ? 0 : this.daysLimitIndex,
      victoryIndex: voyage ? 0 : this.victoryIndex,
      startDate,
      seed,
      pace: this.pace,
      aiLevel: this.aiLevel,
      ...(ban ? { ban } : {}),
      ...(!voyage && mapId !== FINALE_MAP && this.monthTasks ? { monthTasks: this.monthTasks as 1 | 2 | 3 } : {}),
    };
    const game = new Game(settings, board);
    attachLedger(game.players, new Ledger(game.players.length));
    this.onStartGame(game, null);
  }

  private adjustRuleRow(row: SetupRuleRow, dir: number) {
    if (row.key === 'mode') {
      if (!row.enabled) {
        audio.ui('error');
        return;
      }
      this.realtime = this.realtime === 0 ? 1 : 0;
      this.syncSetupConstraints();
      audio.ui('click');
      return;
    }
    if (row.key === 'custom') {
      audio.ui('click');
      this.openCustomRulesModal();
      return;
    }
    if (row.fixed) {
      audio.ui('error');
      return;
    }
    switch (row.key) {
      case 'fund':
        this.fundIndex = (this.fundIndex + dir + FUNDS.length) % FUNDS.length;
        break;
      case 'traffic':
        this.traffic = ((((this.traffic + dir) % 3) + 3) % 3) as 0 | 1 | 2;
        break;
      case 'land':
        this.landLimitIndex = (this.landLimitIndex + dir + LAND_LIMIT_MONTHS.length) % LAND_LIMIT_MONTHS.length;
        break;
      case 'days':
        this.daysLimitIndex = (this.daysLimitIndex + dir + DAY_LIMITS.length) % DAY_LIMITS.length;
        break;
      case 'rtLen':
        this.rtLen = (this.rtLen + dir + RT_LENGTHS.length) % RT_LENGTHS.length;
        break;
      case 'victory':
        this.victoryIndex = (this.victoryIndex + dir + VICTORY_MULTIPLES.length) % VICTORY_MULTIPLES.length;
        break;
      case 'ai':
        this.aiLevel = ((((this.aiLevel + dir) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
        break;
      case 'monthTasks':
        this.monthTasks = ((((this.monthTasks + dir) % MONTH_TASK_LABELS.length) + MONTH_TASK_LABELS.length) % MONTH_TASK_LABELS.length) as 0 | 1 | 2 | 3;
        break;
      case 'pace':
        this.pace = ((((this.pace + dir) % 3) + 3) % 3) as 0 | 1 | 2;
        break;
    }
    audio.ui('click');
  }

  private updateSetup() {
    this.syncSetupConstraints();
    const isTy = this.kind === 'tycoon';
    const voyage = this.isVoyage();
    const isRt = this.isRtActive();
    const rules = this.buildRuleRows();
    const ruleSlots = rules.length + 1; // last slot is START button
    if (this.ruleCursor >= ruleSlots) this.ruleCursor = ruleSlots - 1;
    const list = this.filteredMaps();
    const pages = Math.max(1, Math.ceil(list.length / MAP_PER_PAGE));
    if (this.mapPage >= pages) this.mapPage = pages - 1;
    const shown = list.slice(this.mapPage * MAP_PER_PAGE, (this.mapPage + 1) * MAP_PER_PAGE);

    if (input.cancel) {
      audio.ui('no');
      this.enterTitle();
      return;
    }
    if (input.btnPressed(BTN.START)) {
      audio.ui('yes');
      this.launchConfiguredGame();
      return;
    }
    // SELECT cycles map category tab: 原版地圖 -> 自製地圖 -> 大富豪模式
    if (input.btnPressed(BTN.SELECT)) {
      const order: ('orig' | 'custom' | 'tycoon')[] = ['orig', 'custom', 'tycoon'];
      const next = order[(order.indexOf(this.kind) + 1) % order.length];
      this.setKind(next);
      audio.ui('click');
      return;
    }
    // □ cycles player count (1..4 on 盛世起航, 2..4 elsewhere) in normal mode
    if (!isTy && input.btnPressed(BTN.SQUARE)) {
      const minC = voyage ? 1 : 2;
      this.count = this.count >= 4 ? minC : this.count + 1;
      this.rerollOpponents();
      audio.ui('click');
      return;
    }
    // △ rerolls computer opponents
    if (!isTy && input.btnPressed(BTN.TRIANGLE)) {
      this.rerollOpponents();
      audio.ui('click');
      return;
    }
    // L / R switch between Left-Maps (0), Left-Characters (1), Right-Rules (2)
    if (input.btnPressed(BTN.L)) {
      this.setupPane = (this.setupPane + 2) % 3;
      audio.ui('hover');
    } else if (input.btnPressed(BTN.R)) {
      this.setupPane = (this.setupPane + 1) % 3;
      audio.ui('hover');
    }

    // D-Pad navigation within active pane
    if (this.setupPane === 0) {
      if (isTy) {
        if (input.down || input.confirm) {
          this.setupPane = 1;
          audio.ui('hover');
        }
      } else if (list.length > 0) {
        let idx = list.findIndex(m => m.id === this.selectedMapId);
        if (idx < 0) idx = 0;
        if (input.left) {
          idx = (idx - 1 + list.length) % list.length;
          this.selectedMapId = list[idx].id;
          this.mapPage = Math.floor(idx / MAP_PER_PAGE);
          audio.ui('hover');
        } else if (input.right) {
          idx = (idx + 1) % list.length;
          this.selectedMapId = list[idx].id;
          this.mapPage = Math.floor(idx / MAP_PER_PAGE);
          audio.ui('hover');
        } else if (input.up) {
          idx = (idx - 4 + list.length) % list.length;
          this.selectedMapId = list[idx].id;
          this.mapPage = Math.floor(idx / MAP_PER_PAGE);
          audio.ui('hover');
        } else if (input.down) {
          if (idx + 4 >= Math.min(list.length, (this.mapPage + 1) * MAP_PER_PAGE)) {
            this.setupPane = 1;
          } else {
            idx = Math.min(list.length - 1, idx + 4);
            this.selectedMapId = list[idx].id;
          }
          audio.ui('hover');
        } else if (input.confirm) {
          this.setupPane = 1;
          audio.ui('click');
        }
      }
    } else if (this.setupPane === 1) {
      const c = this.charCursor % 6;
      const r = Math.floor(this.charCursor / 6);
      if (input.left) {
        this.charCursor = r * 6 + ((c + 5) % 6);
        audio.ui('hover');
      } else if (input.right) {
        if (c === 5) {
          this.setupPane = 2;
          this.ruleCursor = 0;
        } else {
          this.charCursor = r * 6 + (c + 1);
        }
        audio.ui('hover');
      } else if (input.up) {
        if (r === 0) this.setupPane = 0;
        else this.charCursor = c;
        audio.ui('hover');
      } else if (input.down) {
        this.charCursor = ((r + 1) % 2) * 6 + c;
        audio.ui('hover');
      } else if (input.confirm) {
        this.pickCharacter(this.charCursor);
      }
    } else if (this.setupPane === 2) {
      if (input.up) {
        this.ruleCursor = (this.ruleCursor - 1 + ruleSlots) % ruleSlots;
        audio.ui('hover');
      } else if (input.down) {
        this.ruleCursor = (this.ruleCursor + 1) % ruleSlots;
        audio.ui('hover');
      } else if (input.left && this.ruleCursor === ruleSlots - 1) {
        this.setupPane = 1;
        audio.ui('hover');
      } else if (input.left || input.right) {
        const row = rules[this.ruleCursor];
        if (row) this.adjustRuleRow(row, input.right ? 1 : -1);
      } else if (input.confirm) {
        if (this.ruleCursor === ruleSlots - 1) {
          audio.ui('yes');
          this.launchConfiguredGame();
          return;
        }
        const row = rules[this.ruleCursor];
        if (row) this.adjustRuleRow(row, 1);
      }
    }

    // --- Touch interactions across exact 960x540 .ng-sheet layout ---
    // 1. Map kind chips: 原版地圖 / 自製地圖 / 大富豪模式
    const tabs: [number, number, 'orig' | 'custom' | 'tycoon'][] = [
      [84, 84, 'orig'],
      [174, 104, 'custom'],
      [284, 98, 'tycoon'],
    ];
    for (const [tx, tw, k] of tabs) {
      if (input.hitTap(tx, 48, tw, 28)) {
        input.consumeTap();
        this.setKind(k);
        this.setupPane = 0;
        audio.ui('click');
        return;
      }
    }

    // 2. Map postcards (4x2) + unified top-right horizontal pill pager (< 1/2 >)
    if (!isTy) {
      if (pages > 1) {
        if (this.mapPage > 0 && input.hitTap(453, 45, 34, 34)) {
          input.consumeTap();
          this.mapPage--;
          const firstOnPage = list[this.mapPage * MAP_PER_PAGE];
          if (firstOnPage) this.selectedMapId = firstOnPage.id;
          this.setupPane = 0;
          audio.ui('click');
          return;
        }
        if (this.mapPage < pages - 1 && input.hitTap(529, 45, 34, 34)) {
          input.consumeTap();
          this.mapPage++;
          const firstOnPage = list[this.mapPage * MAP_PER_PAGE];
          if (firstOnPage) this.selectedMapId = firstOnPage.id;
          this.setupPane = 0;
          audio.ui('click');
          return;
        }
        if (input.hitTap(487, 45, 42, 34)) {
          input.consumeTap();
          this.mapPage = (this.mapPage + 1) % pages;
          const firstOnPage = list[this.mapPage * MAP_PER_PAGE];
          if (firstOnPage) this.selectedMapId = firstOnPage.id;
          this.setupPane = 0;
          audio.ui('click');
          return;
        }
      }
      for (let i = 0; i < shown.length; i++) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const mx = 34 + col * 133;
        const my = 86 + row * 92;
        if (input.hitTap(mx, my, 126, 86)) {
          input.consumeTap();
          this.selectedMapId = shown[i].id;
          this.setupPane = 0;
          audio.ui('click');
          return;
        }
      }
    }

    // 3. Player count chips ([1,]2,3,4人 / 重新抽選)
    if (!isTy) {
      const counts = voyage ? [1, 2, 3, 4] : [2, 3, 4];
      const cw = voyage ? 44 : 50;
      const cStep = voyage ? 48 : 56;
      for (let i = 0; i < counts.length; i++) {
        if (input.hitTap(130 + i * cStep, 278, cw, 26)) {
          input.consumeTap();
          this.count = counts[i];
          this.rerollOpponents();
          audio.ui('click');
          return;
        }
      }
      const rerollX = 130 + counts.length * cStep + 8;
      if (input.hitTap(rerollX, 278, 86, 26)) {
        input.consumeTap();
        this.rerollOpponents();
        audio.ui('click');
        return;
      }
    }

    // 4. 6x2 Character roster (.ng-roster)
    for (let i = 0; i < 12; i++) {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const cx = 34 + col * 89;
      const cy = 314 + row * 98;
      if (input.hitTap(cx, cy, 83, 92)) {
        input.consumeTap();
        this.setupPane = 1;
        this.charCursor = i;
        this.pickCharacter(i);
        return;
      }
    }

    // 5. Right lineup seats (toggle 玩家/電腦 or select human seat to pick)
    if (!isTy) {
      for (let i = 0; i < this.count; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const sx = 590 + col * 172;
        const sy = 50 + row * 54;
        if (input.hitTap(sx + 46, sy + 24, 58, 20)) {
          input.consumeTap();
          if (isRt) {
            audio.ui('error');
            return;
          }
          const s = this.seats[i];
          const humans = this.seats.slice(0, this.count).filter(x => x.human).length;
          if (!s.human || humans > 1) {
            s.human = !s.human;
            if (s.human) this.pickingSeat = i;
            audio.ui('click');
          } else {
            audio.ui('error');
          }
          return;
        }
        if (input.hitTap(sx, sy, 166, 48)) {
          input.consumeTap();
          if (this.seats[i].human) {
            this.pickingSeat = i;
            audio.ui('click');
          }
          return;
        }
      }
    }

    // 6. Right rule steppers & 回合制/即時制 segmented toggle (.ng-opts)
    const rowY0 = rules.length >= 10 ? 154 : 158;
    const rowStep = rules.length >= 10 ? 30 : rules.length >= 8 ? 32 : 38;
    const rowH = rules.length >= 10 ? 26 : rules.length >= 8 ? 28 : 32;
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      const ry = rowY0 + i * rowStep;
      if (row.key === 'custom') {
        if (input.hitTap(668, ry, 262, rowH)) {
          input.consumeTap();
          this.setupPane = 2;
          this.ruleCursor = i;
          audio.ui('click');
          this.openCustomRulesModal();
          return;
        }
      } else if (row.key === 'mode') {
        // Left half = 回合制 (668..797), Right half = 即時制 (799..930)
        if (input.hitTap(668, ry, 130, rowH)) {
          input.consumeTap();
          this.setupPane = 2;
          this.ruleCursor = i;
          if (this.realtime !== 0) {
            this.realtime = 0;
            this.syncSetupConstraints();
            audio.ui('click');
          }
          return;
        }
        if (input.hitTap(800, ry, 130, rowH)) {
          input.consumeTap();
          this.setupPane = 2;
          this.ruleCursor = i;
          if (!row.enabled) {
            audio.ui('error');
          } else if (this.realtime !== 1) {
            this.realtime = 1;
            this.syncSetupConstraints();
            audio.ui('click');
          }
          return;
        }
      } else {
        if (input.hitTap(668, ry, 38, rowH)) {
          input.consumeTap();
          this.setupPane = 2;
          this.ruleCursor = i;
          this.adjustRuleRow(row, -1);
          return;
        }
        if (input.hitTap(706, ry, 224, rowH)) {
          input.consumeTap();
          this.setupPane = 2;
          this.ruleCursor = i;
          this.adjustRuleRow(row, 1);
          return;
        }
      }
    }

    // 7. Bottom-right 返回 & 開始遊戲 buttons
    if (input.hitTap(692, 468, 94, 42)) {
      input.consumeTap();
      audio.ui('no');
      this.enterTitle();
      return;
    }
    if (input.hitTap(792, 468, 140, 42)) {
      input.consumeTap();
      audio.ui('yes');
      this.launchConfiguredGame();
      return;
    }
  }

  private renderSetup() {
    this.syncSetupConstraints();
    const isTy = this.kind === 'tycoon';
    const voyage = this.isVoyage();
    const isRt = this.isRtActive();
    const rules = this.buildRuleRows();
    const list = this.filteredMaps();
    const pages = Math.max(1, Math.ceil(list.length / MAP_PER_PAGE));
    const shown = list.slice(this.mapPage * MAP_PER_PAGE, (this.mapPage + 1) * MAP_PER_PAGE);

    // Dimmed HD Title background (exact .ng backdrop!)
    draw.rect(0, 0, SCREEN_W, SCREEN_H, 0xff122858);
    if (!bank.drawPicInBox('hd_ui/title_bg.jpg', 0, 0, SCREEN_W, SCREEN_H, 'cover')) {
      bank.drawSpriteInBox('Data', 1, 0, 0, 0, SCREEN_W, SCREEN_H);
    }
    draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(120, 10, 26, 72));

    // Centered 936x508 upstream .msg.sheet.ng-sheet with top golden "新遊戲" ribbon!
    draw.msgBox(12, 24, 936, 508, { ribbon: '新遊戲', radius: 22 });

    // ==================== LEFT COLUMN: MAPS ====================
    const customCnt = this.maps.filter(m => m.kind === 'custom').length;
    const chipTh12 = texts.lineHeight(12, 0);
    const kindChips: readonly [number, number, string, boolean][] = [
      [84, 84, '原版地圖', this.kind === 'orig'],
      [174, 104, `自製地圖 ${customCnt}`, this.kind === 'custom'],
      [284, 98, '大富豪模式', isTy],
    ];
    for (let i = 0; i < 3; i++) if (!kindChips[i][3]) draw.slice3H(draw.skins.chipOff, kindChips[i][0], 48, kindChips[i][1], 28);
    for (let i = 0; i < 3; i++) if (kindChips[i][3]) draw.slice3H(draw.skins.chipOn, kindChips[i][0], 48, kindChips[i][1], 28);
    draw.text('地圖', 34, 48, 20, 0xffffe27a, 1);
    const kindTy = Math.round(48 + (28 - chipTh12) * 0.5);
    for (let i = 0; i < 3; i++) if (!kindChips[i][3]) draw.textCenter(kindChips[i][2], kindChips[i][0] + kindChips[i][1] * 0.5, kindTy, 12, 0xffe8f0ff, 0);
    for (let i = 0; i < 3; i++) if (kindChips[i][3]) draw.textCenter(kindChips[i][2], kindChips[i][0] + kindChips[i][1] * 0.5, kindTy, 12, 0xff5a2d00, 0);
    if (!isTy && pages > 1) {
      // Sleek unified golden pill pager (< 1/2 >) aligned flush right with the 4-col map grid (x=559)!
      const pgY = 49;
      const pgH = 26;
      const btnW = 28;
      const leftX = 457;
      const midX = 487;
      const midW = 42;
      const rightX = 531; // 531 + 28 = 559 exact right edge of map grid!
      const chevY = pgY + pgH * (31.0 / 64.0);
      const prevOn = this.mapPage > 0;
      const nextOn = this.mapPage < pages - 1;

      if (prevOn) {
        draw.quad(draw.skins.stepperPill, leftX, pgY, btnW, pgH);
        draw.chevron(leftX + btnW * 0.5, chevY, -1, 3.8, 0xff5a2d00, 1.9);
      } else {
        draw.roundRect(leftX, pgY + 1, btnW, pgH - 2, (pgH - 2) * 0.5, argb(76, 255, 255, 255));
        draw.roundRect(leftX + 1.5, pgY + 2.5, btnW - 3, pgH - 5, (pgH - 5) * 0.5, argb(135, 14, 34, 88));
        draw.chevron(leftX + btnW * 0.5, pgY + pgH * 0.5, -1, 3.8, argb(105, 210, 228, 255), 1.8);
      }

      draw.innerBox(midX, pgY + 1, midW, pgH - 2, {
        r: 12,
        bg: argb(145, 10, 24, 66),
        border: argb(115, 255, 255, 255),
      });
      const pgStr = `${this.mapPage + 1}/${pages}`;
      const pgTh = texts.get(pgStr, 12, 1, false)?.h ?? 15;
      draw.textCenter(pgStr, midX + midW * 0.5, Math.round(pgY + (pgH - pgTh) * 0.5), 12, 0xfffff29a, 1, false);

      if (nextOn) {
        draw.quad(draw.skins.stepperPill, rightX, pgY, btnW, pgH);
        draw.chevron(rightX + btnW * 0.5, chevY, 1, 3.8, 0xff5a2d00, 1.9);
      } else {
        draw.roundRect(rightX, pgY + 1, btnW, pgH - 2, (pgH - 2) * 0.5, argb(76, 255, 255, 255));
        draw.roundRect(rightX + 1.5, pgY + 2.5, btnW - 3, pgH - 5, (pgH - 5) * 0.5, argb(135, 14, 34, 88));
        draw.chevron(rightX + btnW * 0.5, pgY + pgH * 0.5, 1, 3.8, argb(105, 210, 228, 255), 1.8);
      }
    }

    if (isTy) {
      // 5 Japanese City Postcards side by side (.ng-tycoon)
      TYCOON_MAPS.forEach((cid, i) => {
        const px = 34 + i * 107;
        const py = 88;
        const info = CITY_POSTCARDS[cid];
        draw.roundRect(px, py, 101, 104, 12, rgb(info?.color ?? 0xffe27a, 255));
        draw.roundRect(px + 2.5, py + 2.5, 96, 99, 10, argb(215, 16, 44, 106));
        if (info) bank.drawPicInBox(info.path, px + 4, py + 4, 93, 66, 'cover');
        draw.textCenter(CITY_NAMES[cid] ?? '', px + 50, py + 76, 15, 0xffffffff, 1);
      });
      draw.innerBox(34, 202, 530, 62, { r: 12, bg: argb(76, 6, 20, 62), border: argb(80, 255, 255, 255) });
      draw.textWrap(
        '你一人對上其他 11 位角色，大家隨機分散在五座城市。\n搭新幹線、飛機往來各地，讓所有對手破產，就能成為「首富大富豪」。',
        46,
        211,
        506,
        12,
        0xffe4f0ff,
        6,
        0,
        false,
        3,
      );
    } else {
      // 4x2 Map Postcard Grid (.ng-maps) — batched by layer (innerBox -> postcards -> cutout -> badges -> text!)
      // Pass 1: Selected halo + all 8 innerBox frames
      for (let i = 0; i < shown.length; i++) {
        const m = shown[i];
        const mx = 34 + (i % 4) * 133;
        const my = 86 + Math.floor(i / 4) * 92;
        if (m.id === this.selectedMapId) {
          draw.roundRect(mx - 2.5, my - 2.5, 131, 91, 15, argb(95, 255, 255, 255));
        }
      }
      for (let i = 0; i < shown.length; i++) {
        const m = shown[i];
        if (m.id === this.selectedMapId) continue;
        draw.innerBox(34 + (i % 4) * 133, 86 + Math.floor(i / 4) * 92, 126, 86, { focused: false });
      }
      for (let i = 0; i < shown.length; i++) {
        const m = shown[i];
        if (m.id !== this.selectedMapId) continue;
        draw.innerBox(34 + (i % 4) * 133, 86 + Math.floor(i / 4) * 92, 126, 86, { focused: true });
      }
      // Pass 2: All 8 postcard images
      for (let i = 0; i < shown.length; i++) {
        const mx = 34 + (i % 4) * 133;
        const my = 86 + Math.floor(i / 4) * 92;
        bank.drawPicInBox(shown[i].postcardPath, mx + 5, my + 5, 116, 56, 'cover');
      }
      // Pass 3: All 8 rounded cutout bezels (7 unselected merge into 1 single GXM draw!)
      for (let i = 0; i < shown.length; i++) {
        if (shown[i].id === this.selectedMapId) continue;
        draw.roundedCutout(34 + (i % 4) * 133 + 3, 86 + Math.floor(i / 4) * 92 + 3, 120, 60, 0xff1c4aa0);
      }
      for (let i = 0; i < shown.length; i++) {
        if (shown[i].id !== this.selectedMapId) continue;
        draw.roundedCutout(34 + (i % 4) * 133 + 3, 86 + Math.floor(i / 4) * 92 + 3, 120, 60, 0xff4c75ba);
      }
      // Pass 4: Clear badges (all pills first, then all badge texts)
      const clearBadges: { x: number; y: number; txt: string }[] = [];
      for (let i = 0; i < shown.length; i++) {
        const clr = getClears(shown[i].id);
        if (clr <= 0) continue;
        const mx = 34 + (i % 4) * 133;
        const my = 86 + Math.floor(i / 4) * 92;
        const stTxt = `已通關 ${clr}`;
        const stW = Math.max(46, texts.measure(stTxt, 10, 0) + 10);
        draw.roundRect(mx + 122 - stW, my + 5, stW, 15, 7, 0xffd88808);
        clearBadges.push({ x: mx + 122 - stW * 0.5, y: my + 6, txt: stTxt });
      }
      // Pass 5: Map titles grouped by text color (7 white titles -> 1 GXM draw!)
      for (let i = 0; i < clearBadges.length; i++) {
        draw.textCenter(clearBadges[i].txt, clearBadges[i].x, clearBadges[i].y, 10, 0xfffff8d0, 0);
      }
      for (let i = 0; i < shown.length; i++) {
        if (shown[i].id === this.selectedMapId) continue;
        draw.textCenter(shown[i].name, 34 + (i % 4) * 133 + 63, 86 + Math.floor(i / 4) * 92 + 65, 12, 0xffffffff, 1);
      }
      for (let i = 0; i < shown.length; i++) {
        if (shown[i].id !== this.selectedMapId) continue;
        draw.textCenter(shown[i].name, 34 + (i % 4) * 133 + 63, 86 + Math.floor(i / 4) * 92 + 65, 12, 0xfffff4a2, 1);
      }
    }

    // ==================== LEFT COLUMN: CHARACTERS (.ng-roster) ====================
    if (!isTy) {
      const counts = voyage ? [1, 2, 3, 4] : [2, 3, 4];
      const cw = voyage ? 44 : 50;
      const cStep = voyage ? 48 : 56;
      const rerollX = 130 + counts.length * cStep + 8;
      // Batch chipOff skins -> chipOn skin -> labels grouped by color!
      for (let i = 0; i < counts.length; i++) {
        if (this.count !== counts[i]) draw.slice3H(draw.skins.chipOff, 130 + i * cStep, 278, cw, 26);
      }
      draw.slice3H(draw.skins.chipOff, rerollX, 278, 86, 26);
      for (let i = 0; i < counts.length; i++) {
        if (this.count === counts[i]) draw.slice3H(draw.skins.chipOn, 130 + i * cStep, 278, cw, 26);
      }
      draw.text('選擇角色', 34, 277, 20, 0xffffe27a, 1);
      const cntTy = Math.round(278 + (26 - chipTh12) * 0.5);
      for (let i = 0; i < counts.length; i++) {
        if (this.count !== counts[i]) draw.textCenter(`${counts[i]}人`, 130 + i * cStep + cw * 0.5, cntTy, 12, 0xffe8f0ff, 0);
      }
      draw.textCenter('重新抽選', rerollX + 43, cntTy, 12, 0xffe8f0ff, 0);
      for (let i = 0; i < counts.length; i++) {
        if (this.count === counts[i]) draw.textCenter(`${counts[i]}人`, 130 + i * cStep + cw * 0.5, cntTy, 12, 0xff5a2d00, 0);
      }
    } else {
      draw.text('選擇角色', 34, 277, 20, 0xffffe27a, 1);
      draw.text('選你的角色，其他 11 位都是電腦', 132, 283, 12, 0xffd6e6ff, 0);
    }

    // Batched 12-Character Roster (cuts 60+ texSw -> ~16 draws, ALL 12 portrait faces in 1 single draw!)
    const charSeat: number[] = new Array(12);
    const charFoc: boolean[] = new Array(12);
    for (let i = 0; i < 12; i++) {
      const cid = CHARACTERS[i].id;
      let seat = -1;
      if (isTy) {
        seat = cid === this.seats[0].character ? 0 : -1;
      } else {
        for (let s = 0; s < this.count; s++) {
          if (this.seats[s].character === cid) { seat = s; break; }
        }
      }
      charSeat[i] = seat;
      charFoc[i] = seat === (isTy ? 0 : this.pickingSeat) || (this.setupPane === 1 && this.charCursor === i);
    }
    // Pass 1: All unfocused innerBoxes together, then focused innerBoxes
    for (let pass = 0; pass < 2; pass++) {
      const wantFoc = pass === 1;
      for (let i = 0; i < 12; i++) {
        if (charFoc[i] !== wantFoc) continue;
        draw.innerBox(34 + (i % 6) * 89, 314 + Math.floor(i / 6) * 98, 83, 92, { focused: wantFoc });
      }
    }
    // Pass 2: All 12 portrait color borders (same whiteRoundBox texture)
    for (let i = 0; i < 12; i++) {
      const cx = 34 + (i % 6) * 89;
      const cy = 314 + Math.floor(i / 6) * 98;
      draw.roundedPortraitFrame(cx + 12, cy + 6, 58, 58, rgb(CHARACTERS[i].color, 255));
    }
    // Pass 3: ALL 12 portrait faces in ONE SINGLE GXM DRAW CALL!
    for (let i = 0; i < 12; i++) {
      const cx = 34 + (i % 6) * 89;
      const cy = 314 + Math.floor(i / 6) * 98;
      draw.roundedPortraitFace(CHARACTERS[i].id, cx + 12, cy + 6, 58, 58, rgb(CHARACTERS[i].color, 255));
    }
    // Pass 4: Active seat 1P..4P pill badges
    for (let i = 0; i < 12; i++) {
      if (charSeat[i] < 0) continue;
      draw.roundRect(34 + (i % 6) * 89 + 54, 314 + Math.floor(i / 6) * 98 + 3, 26, 16, 6, rgb(CHARACTERS[i].color, 255));
    }
    // Pass 5: All character names & 1P..4P tags grouped by color (2 GXM draws total!)
    for (let i = 0; i < 12; i++) {
      if (charSeat[i] >= 0) continue;
      draw.textCenter(CHARACTERS[i].name, 34 + (i % 6) * 89 + 41, 314 + Math.floor(i / 6) * 98 + 68, 12, 0xffffffff, 1);
    }
    for (let i = 0; i < 12; i++) {
      if (charSeat[i] < 0) continue;
      draw.textCenter(`${charSeat[i] + 1}P`, 34 + (i % 6) * 89 + 67, 314 + Math.floor(i / 6) * 98 + 3, 12, 0xffffffff, 1, false);
    }
    for (let i = 0; i < 12; i++) {
      if (charSeat[i] < 0) continue;
      draw.textCenter(CHARACTERS[i].name, 34 + (i % 6) * 89 + 41, 314 + Math.floor(i / 6) * 98 + 68, 12, 0xfffff4b4, 1);
    }

    // ==================== RIGHT COLUMN: ACTIVE LINEUP (.ng-lineup) ====================
    if (isTy) {
      const order = [this.seats[0].character, ...CHARACTERS.map(c => c.id).filter(id => id !== this.seats[0].character)];
      for (let i = 0; i < order.length; i++) {
        const ch = CHARACTERS[order[i]];
        draw.roundedPortraitFrame(590 + (i % 6) * 56, 50 + Math.floor(i / 6) * 52, 48, 48, i === 0 ? 0xffffe27a : rgb(ch.color, 255));
      }
      for (let i = 0; i < order.length; i++) {
        const ch = CHARACTERS[order[i]];
        draw.roundedPortraitFace(order[i], 590 + (i % 6) * 56, 50 + Math.floor(i / 6) * 52, 48, 48, i === 0 ? 0xffffe27a : rgb(ch.color, 255));
      }
    } else {
      // Batched 2-4 Lineup cards: boxes -> portrait frames -> portrait faces (1 draw!) -> chips -> names & dots
      for (let i = 0; i < this.count; i++) {
        const s = this.seats[i];
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        const picking = i === this.pickingSeat && s.human;
        draw.innerBox(sx, sy, 166, 48, {
          r: 12,
          bg: argb(90, 6, 18, 56),
          border: picking ? 0xffffe27a : argb(72, 255, 255, 255),
          borderWidth: picking ? 2 : 1,
        });
      }
      for (let i = 0; i < this.count; i++) {
        const s = this.seats[i];
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        const picking = i === this.pickingSeat && s.human;
        draw.roundedPortraitFrame(sx + 6, sy + 5, 38, 38, picking ? 0xffffe27a : argb(190, 220, 235, 255));
      }
      for (let i = 0; i < this.count; i++) {
        const s = this.seats[i];
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        const picking = i === this.pickingSeat && s.human;
        draw.roundedPortraitFace(s.character, sx + 6, sy + 5, 38, 38, picking ? 0xffffe27a : argb(190, 220, 235, 255));
      }
      const lineupDots: { x: number; y: number; col: number }[] = [];
      for (let i = 0; i < this.count; i++) {
        const s = this.seats[i];
        const ch = CHARACTERS[s.character];
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        const seatLabel = `${i + 1}P ${T(ch.name)}`;
        const nameH = texts.get(seatLabel, 12, 1, false)?.h ?? 15;
        const nameW = draw.textFit(seatLabel, sx + 50, sy + 5, 94, 12, 0xffffffff, 1);
        lineupDots.push({ x: sx + 50 + nameW + 9.5, y: sy + 5 + nameH * 0.5, col: ch.color });
      }
      // Batched charDot shadows -> white rings -> colored dots, then batched chipOff -> chipOn -> texts!
      const dotSh = argb(110, 0, 0, 0);
      const dotRim = argb(235, 255, 255, 255);
      for (let i = 0; i < lineupDots.length; i++) draw.circle(lineupDots[i].x, lineupDots[i].y + 0.7, 5.85, dotSh);
      for (let i = 0; i < lineupDots.length; i++) draw.circle(lineupDots[i].x, lineupDots[i].y, 5.65, dotRim);
      for (let i = 0; i < lineupDots.length; i++) draw.circle(lineupDots[i].x, lineupDots[i].y, 4.5, rgb(lineupDots[i].col, 255));
      for (let i = 0; i < this.count; i++) {
        if (this.seats[i].human) continue;
        draw.slice3H(draw.skins.chipOff, 590 + (i % 2) * 172 + 50, 50 + Math.floor(i / 2) * 54 + 24, 58, 20);
      }
      for (let i = 0; i < this.count; i++) {
        if (!this.seats[i].human) continue;
        draw.slice3H(draw.skins.chipOn, 590 + (i % 2) * 172 + 50, 50 + Math.floor(i / 2) * 54 + 24, 58, 20);
      }
      for (let i = 0; i < this.count; i++) {
        if (this.seats[i].human) continue;
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        draw.textCenter('電腦', sx + 79, Math.round(sy + 24 + (20 - chipTh12) * 0.5), 12, 0xffe8f0ff, 0);
      }
      for (let i = 0; i < this.count; i++) {
        if (!this.seats[i].human) continue;
        const sx = 590 + (i % 2) * 172;
        const sy = 50 + Math.floor(i / 2) * 54;
        draw.textCenter('玩家', sx + 79, Math.round(sy + 24 + (20 - chipTh12) * 0.5), 12, 0xff5a2d00, 0);
      }
    }

    // ==================== RIGHT COLUMN: RULE STEPPERS (.ng-opts) ====================
    // Batched by layer: value boxes -> all stepperPills (1 draw!) -> all chevrons (1 draw!) -> all texts grouped by color!
    const ultra = rules.length >= 10;
    const compact = rules.length >= 8;
    const rowY0 = ultra ? 154 : 158;
    const rowStep = ultra ? 30 : compact ? 32 : 38;
    const rowH = ultra ? 25 : compact ? 27 : 31;
    const labelPx = compact ? 12 : 15;
    const valPx = compact ? 12 : 15;
    const sx = 668;
    const sw = 262;
    const pillW = ultra ? 30 : compact ? 32 : 36;
    const lblH = texts.get('總資金', labelPx, 1)?.h ?? (labelPx + 3);
    const valH = texts.get('無限期', valPx, 1)?.h ?? (valPx + 3);
    const modeH = texts.get('回合制', 12, 0)?.h ?? 15;

    // Pass 1: Value boxes, mode capsule, and custom chip
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      const ry = rowY0 + i * rowStep;
      const foc = this.setupPane === 2 && this.ruleCursor === i;
      if (row.key === 'custom') {
        if (row.on) draw.chipButton(sx, ry, sw, rowH, T(row.value), true, foc, valPx, false);
        else draw.innerBox(sx, ry, sw, rowH, { focused: foc });
      } else if (row.key === 'mode') {
        const outerR = rowH * 0.5;
        draw.roundRect(sx, ry, sw, rowH, outerR, foc ? 0xffffe27a : argb(105, 255, 255, 255));
        draw.roundRect(sx + 1.5, ry + 1.5, sw - 3, rowH - 3, Math.max(2, outerR - 1.5), argb(150, 10, 22, 58));
        const pad = 2.5;
        const segH = rowH - pad * 2;
        const halfW = Math.floor((sw - pad * 2 - 2) * 0.5);
        const leftX = sx + pad;
        const rightX = sx + sw - pad - halfW;
        const segY = ry + pad;
        const segR = segH * 0.5;
        if (!row.realtime) {
          draw.roundRect(leftX, segY, halfW, segH, segR, 0xffffc948);
          draw.roundRect(leftX + 3, segY + 1.5, halfW - 6, segH * 0.42, segR * 0.5, argb(105, 255, 250, 200));
        } else if (row.enabled) {
          draw.roundRect(rightX, segY, halfW, segH, segR, 0xffffc948);
          draw.roundRect(rightX + 3, segY + 1.5, halfW - 6, segH * 0.42, segR * 0.5, argb(105, 255, 250, 200));
        }
      } else if (row.fixed) {
        draw.innerBox(sx, ry, sw, rowH, { focused: foc });
      } else {
        const hi = foc || (!!row.hot && !!row.on);
        draw.innerBox(sx + pillW + 2, ry, sw - (pillW + 2) * 2, rowH, { focused: hi });
      }
    }
    // Pass 2: ALL yellow stepper pills in ONE SINGLE GXM DRAW CALL!
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      if (row.key === 'custom' || row.key === 'mode' || row.fixed) continue;
      const ry = rowY0 + i * rowStep;
      draw.quad(draw.skins.stepperPill, sx, ry, pillW, rowH);
      draw.quad(draw.skins.stepperPill, sx + sw - pillW, ry, pillW, rowH);
    }
    // Pass 3: ALL anti-aliased chevrons (< / >) in ONE SINGLE GXM DRAW CALL!
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      if (row.key === 'custom' || row.key === 'mode' || row.fixed) continue;
      const ry = rowY0 + i * rowStep;
      const chevY = ry + rowH * (31.0 / 64.0);
      draw.chevron(sx + pillW * 0.5, chevY, -1, 3.8, 0xff5a2d00, 1.85);
      draw.chevron(sx + sw - pillW * 0.5, chevY, 1, 3.8, 0xff5a2d00, 1.85);
    }
    // Pass 4: ALL rule labels + values grouped into contiguous text block!
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      const ry = rowY0 + i * rowStep;
      const foc = this.setupPane === 2 && this.ruleCursor === i;
      const lblCol = foc ? 0xffffe27a : row.key !== 'mode' && row.hot && row.on ? 0xffffd860 : 0xffffffff;
      if (lblCol === 0xffffffff) draw.text(row.label, 592, Math.round(ry + (rowH - lblH) * 0.5), labelPx, 0xffffffff, 1);
      if (row.key !== 'custom' && row.key !== 'mode' && !row.fixed) {
        const hi = foc || (!!row.hot && !!row.on);
        if (!hi) draw.textCenter(T(row.value), sx + sw * 0.5, Math.round(ry + (rowH - valH) * 0.5), valPx, 0xffffffff, 1, false);
      }
    }
    for (let i = 0; i < rules.length; i++) {
      const row = rules[i];
      const ry = rowY0 + i * rowStep;
      const foc = this.setupPane === 2 && this.ruleCursor === i;
      const lblCol = foc ? 0xffffe27a : row.key !== 'mode' && row.hot && row.on ? 0xffffd860 : 0xffffffff;
      if (lblCol !== 0xffffffff) draw.text(row.label, 592, Math.round(ry + (rowH - lblH) * 0.5), labelPx, lblCol, 1);
      if (row.key === 'custom') {
        if (!row.on) {
          draw.textCenter(T(row.value), sx + sw * 0.5, Math.round(ry + (rowH - valH) * 0.5), valPx, foc ? 0xfffff6b8 : 0xffe4f0ff, 1, false);
        }
      } else if (row.key === 'mode') {
        const pad = 2.5;
        const halfW = Math.floor((sw - pad * 2 - 2) * 0.5);
        const leftX = sx + pad;
        const rightX = sx + sw - pad - halfW;
        const textY = Math.round(ry + (rowH - modeH) * 0.5);
        draw.textCenter('回合制', leftX + halfW * 0.5, textY, 12, !row.realtime ? 0xff5a2d00 : 0xffd0e0ff, 0);
        if (row.enabled) {
          draw.textCenter('即時制', rightX + halfW * 0.5, textY, 12, row.realtime ? 0xff5a2d00 : 0xffd0e0ff, 0);
        } else {
          draw.textCenter('即時制(無)', rightX + halfW * 0.5, textY, 12, argb(125, 210, 224, 255), 0);
        }
      } else if (row.fixed) {
        draw.textCenter(T(row.value), sx + sw * 0.5, Math.round(ry + (rowH - valH) * 0.5), valPx, 0xffd4e4ff, 1, false);
      } else {
        const hi = foc || (!!row.hot && !!row.on);
        if (hi) draw.textCenter(T(row.value), sx + sw * 0.5, Math.round(ry + (rowH - valH) * 0.5), valPx, 0xfffff6b8, 1, false);
      }
    }

    // Mode / Pace contextual footer note (matching upstream .ng-date)
    const noteY = rowY0 + rules.length * rowStep + 2;
    if (isTy) {
      draw.text('遊戲時間：直到所有對手破產', 592, noteY + 4, 12, 0xffd0e2ff, 0);
    } else if (isRt) {
      draw.textFit('即時制(測試版)：大家同時走 · 一天12秒 · 僅1P玩家', 592, noteY + 4, 340, 12, 0xffffea9a, 0);
    } else if (voyage) {
      draw.text('遊戲時間：無限 · 航海模式（可單人出航）', 592, noteY + 4, 12, 0xffd0e2ff, 0);
    } else if (this.pace !== 1) {
      draw.textFit(`${T(PACE_HINTS[this.pace] ?? '')}`, 592, noteY + 2, 340, 11, 0xffcde2ff, 0);
    }

    // ==================== BOTTOM-RIGHT ACTIONS (.ng-actions) ====================
    draw.text('開局日期', 592, 470, 12, 0xffc8dcff, 0);
    draw.text(format(today()), 592, 488, 15, 0xfffff09a, 1, false);

    draw.candyButton(692, 468, 94, 42, '返回', 'ghost', { px: 15 });
    const startFoc = this.setupPane === 2 && this.ruleCursor === rules.length;
    draw.candyButton(792, 468, 140, 42, '開始遊戲', 'yes', {
      focused: startFoc,
      px: 15,
    });
  }

  render(nowMs: number) {
    if (this.mode === 'title') this.renderTitle(nowMs);
    else this.renderSetup();
    if (this.subModal) this.subModal.render(nowMs);
  }
}


// ===========================================================================
// Local Leaderboard (ranks.ts parity: 最富 / 最快 / 最狠 / 最慘)
// ===========================================================================
const LOCAL_RANKS_KEY = 'rich4.localRanks.v1';

export interface LocalRankRecord {
  mapId: number;
  mapName: string;
  level: number;
  char: number;
  name: string;
  rich: number;
  ms: number;
  days: number;
  fierce: number;
  woe: number;
  at: number;
}

let cachedRanks: LocalRankRecord[] | null = null;

export function readLocalRanks(): LocalRankRecord[] {
  if (cachedRanks) return cachedRanks;
  try {
    const raw = localStorage.getItem(LOCAL_RANKS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    cachedRanks = Array.isArray(parsed) ? (parsed as LocalRankRecord[]) : [];
  } catch {
    cachedRanks = [];
  }
  return cachedRanks;
}

export function recordLocalRank(g: Game, winner: number, playMs: number) {
  const pl = g.players[winner];
  if (!pl || !pl.human) return;
  const ledger = ledgerOf(g.players);
  const st = ledger ? rankScores(ledger.of(pl.id)) : { fierce: 0, woe: 0 };
  const rec: LocalRankRecord = {
    mapId: g.settings.mapId,
    mapName: mapNameOf(g.settings.mapId),
    level: g.settings.aiLevel ?? 0,
    char: pl.character,
    name: g.name(pl.id),
    rich: Math.round(g.wealth(pl)),
    ms: Math.max(1000, Math.round(playMs)),
    days: Math.max(1, g.daysElapsed),
    fierce: st.fierce,
    woe: st.woe,
    at: Date.now(),
  };
  const all = [...readLocalRanks(), rec].slice(-120);
  cachedRanks = all;
  try {
    localStorage.setItem(LOCAL_RANKS_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

export function createLocalRanksModal(onClose: () => void): ModalView {
  const BOARD_SUB: Record<BoardKey, string> = {
    rich: '資產最多',
    fast: '通關最快',
    fierce: '狠分最高',
    woe: '慘分最高',
  };
  const fmtMoney = (n: number) =>
    n >= 1e8 ? `${(n / 1e8).toFixed(2)}億` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()}萬` : n.toLocaleString();
  const fmtTime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return h ? `${h}時${String(m).padStart(2, '0')}分` : `${m}分${String(s % 60).padStart(2, '0')}秒`;
  };
  const fmtDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };

  let tab = 0; // 0..3 => rich, fast, fierce, woe
  let scroll = 0;

  const sortedFor = (k: BoardKey): LocalRankRecord[] => {
    const list = [...readLocalRanks()];
    if (k === 'rich') list.sort((a, b) => b.rich - a.rich || a.days - b.days);
    else if (k === 'fast') list.sort((a, b) => a.ms - b.ms || a.days - b.days);
    else if (k === 'fierce') list.sort((a, b) => b.fierce - a.fierce || b.rich - a.rich);
    else list.sort((a, b) => b.woe - a.woe || b.rich - a.rich);
    return list;
  };

  const X = 52, Y = 26, W = 856, H = 492;

  return {
    blocksBoard: true,
    update() {
      if (input.dirX !== 0 || (input.pressed & BTN.L) || (input.pressed & BTN.R)) {
        const d = input.dirX !== 0 ? input.dirX : (input.pressed & BTN.R) ? 1 : -1;
        tab = (tab + d + 4) % 4;
        scroll = 0;
        audio.ui('click');
      }
      const rows = sortedFor(BOARDS[tab]);
      const maxScr = Math.max(0, rows.length - 6);
      if (input.dirY !== 0 && maxScr > 0) {
        scroll = Math.max(0, Math.min(maxScr, scroll + input.dirY));
        audio.ui('hover');
      }
      const tw = Math.floor((W - 60 - 24) / 4);
      for (let i = 0; i < 4; i++) {
        if (input.hitTap(X + 30 + i * (tw + 8), Y + 48, tw, 44)) {
          input.consumeTap();
          tab = i;
          scroll = 0;
          audio.ui('click');
          return;
        }
      }
      if (input.cancel || input.hitTap(X + W - 134, Y + H - 52, 108, 36)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
      }
    },
    render() {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(165, 8, 18, 42));
      draw.msgBox(X, Y, W, H, { radius: 22, purpleRing: true, jewels: true, dashed: true });
      draw.ribbon(X + W * 0.5, Y + 4, 210, 38, T('本地排行榜'));

      // 4 Board Tabs (最富榜 / 最快榜 / 最狠榜 / 最慘榜)
      const tw = Math.floor((W - 60 - 24) / 4);
      for (let i = 0; i < 4; i++) {
        const k = BOARDS[i];
        const tx = X + 30 + i * (tw + 8);
        const on = i === tab;
        if (on) {
          draw.roundRectGradV(tx, Y + 48, tw, 44, 12, 0xffffeb84, 0xffffc93a);
        } else {
          draw.roundRect(tx, Y + 48, tw, 44, 12, argb(180, 14, 34, 84));
        }
        draw.strokeRoundRect(tx, Y + 48, tw, 44, 12, on ? 2.0 : 1.3, on ? 0xffffffff : argb(150, 145, 190, 255));
        draw.textCenter(T(BOARD_NAMES[k]), tx + tw * 0.5, Y + 52, 15, on ? 0xff4a2000 : 0xffffffff, on ? 0 : 1);
        draw.textCenter(T(BOARD_SUB[k]), tx + tw * 0.5, Y + 71, 12, on ? 0xff7a4408 : 0xffb2d4ff, 0);
      }

      const key = BOARDS[tab];
      const rows = sortedFor(key);
      const listY = Y + 104;
      if (!rows.length) {
        draw.roundRect(X + 30, listY, W - 60, 290, 14, argb(140, 10, 24, 62));
        draw.textCenter(T('尚未有本地戰績紀錄'), X + W * 0.5, listY + 106, 20, 0xffffea98, 1);
        draw.textCenter(T('完成任意對局獲勝後，您的最富、最快、最狠與最慘紀錄將自動收錄於此！'), X + W * 0.5, listY + 144, 13, 0xffc8e2ff, 0);
      } else {
        const vis = 6;
        const medalCols = [0xffffd748, 0xffdce4f0, 0xffe49c54];
        for (let i = 0; i < Math.min(vis, rows.length - scroll); i++) {
          const idx = scroll + i;
          const r = rows[idx];
          const ry = listY + i * 50;
          const isTop = idx < 3;
          draw.roundRect(X + 30, ry, W - 60, 44, 12, isTop ? argb(236, 255, 249, 224) : argb(215, 242, 248, 255));
          draw.strokeRoundRect(X + 30, ry, W - 60, 44, 12, isTop ? 2 : 1.2, isTop ? medalCols[idx] : 0xff9ab4dc);
          // Rank badge
          draw.circle(X + 56, ry + 22, 14, isTop ? medalCols[idx] : 0xff4c6fa8);
          draw.textCenter(String(idx + 1), X + 56, Math.round(ry + 22 - texts.inkMid(14, 0)), 14, isTop ? 0xff4a2400 : 0xffffffff, 0);
          // Portrait
          const chCol = rgb(CHARACTERS[r.char]?.color ?? 0x4b95f5, 255);
          draw.circlePortrait(r.char, X + 94, ry + 22, 15, chCol, chCol);
          // Name + Map + Difficulty
          draw.text(T(r.name), X + 118, ry + 5, 15, 0xff2c1a06, 0);
          const sub = `${r.mapName} · ${LEVEL_NAMES[r.level] ?? '中等'} · ${r.days}天 · ${fmtDate(r.at)}`;
          draw.text(T(sub), X + 118, ry + 24, 12, 0xff627084, 0);
          // Primary score
          const scoreStr =
            key === 'rich'
              ? fmtMoney(r.rich)
              : key === 'fast'
                ? fmtTime(r.ms)
                : `${(key === 'fierce' ? r.fierce : r.woe).toLocaleString()} 分`;
          draw.textRight(T(scoreStr), X + W - 46, Math.round(ry + 22 - texts.inkMid(19, 0)), 19, 0xffb8241c, 0);
        }
      }

      draw.text('點選上方分頁切換榜單', X + 32, Y + H - 40, 12, 0xffd0e6ff, 1);
      draw.candyButton(X + W - 134, Y + H - 52, 108, 36, '關閉', 'no', { px: 14 });
    },
  };
}
