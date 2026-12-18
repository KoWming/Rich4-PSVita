/**
 * Native PS Vita Challenge Collection Gallery ("圖鑑") + Persistent Storage + 3-Star Unlock Celebration.
 * 1:1 data parity with upstream `ui/collection.ts` (`CHALLENGE_TASKS` + `MONTHLY_TASKS` + 431 HD cards in rich4.pak).
 */
import { CHALLENGE_MAPS, CHALLENGE_TASKS, fullStars, starsFor, track, type Challenge, type ChallengeTask } from '../../upstream/game/src/core/challenge';
import { format } from '../../upstream/game/src/core/date';
import type { Game } from '../../upstream/game/src/core/game';
import { MONTHLY_TASKS, monthlyDesc, type MonthlyKind, type MonthlyTask } from '../../upstream/game/src/core/monthly';
import { audio, Sfx } from './audio';
import { argb, bank, BTN, draw, host, input, SCREEN_H, SCREEN_W, T } from './bridge';
import type { ModalView } from './modals';

const REWARD_RULE: Record<MonthlyKind, string> = {
  race: '先達成者抽獎勵卡',
  most: '月底最多者抽獎勵卡',
  keep: '月底堅持全程者抽獎勵卡',
};

const CARDS_KEY = 'rich4.cards';
const ART_DIR = 'maps/remake/challenge';
const ALL_CARDS: ChallengeTask[] = [...CHALLENGE_TASKS, ...MONTHLY_TASKS];

export interface CollectionProof {
  real: number;
  game: number;
  map: number;
  who: string;
}

export interface CollectionCard {
  s: number;
  first?: number;
  proof?: CollectionProof;
}

export interface EarnedCardInput {
  id: string;
  stars: number;
  proof: CollectionProof;
}

type CardMap = Record<string, CollectionCard>;

let cachedCards: CardMap | null = null;

export function invalidateCollectionCache(): void {
  cachedCards = null;
}

function parseCards(raw: string | null | undefined): CardMap {
  try {
    const obj = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    const out: CardMap = {};
    for (const [k, v] of Object.entries(obj)) {
      const c = typeof v === 'number' ? ({ s: v } as CollectionCard) : (v as CollectionCard);
      if (c && Number.isInteger(c.s) && c.s > 0 && c.s <= 3) out[k] = c;
    }
    return out;
  } catch {
    return {};
  }
}

export function loadCollectionCards(): CardMap {
  if (cachedCards) return cachedCards;
  try {
    cachedCards = parseCards(localStorage.getItem(CARDS_KEY));
  } catch {
    cachedCards = {};
  }
  return cachedCards;
}

function persistCollectionCards(cards: CardMap) {
  cachedCards = cards;
  try {
    localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
  } catch {
    /* ignore storage quota */
  }
}

export function collectionSummary(): { have: number; total: number; stars: number; maxStars: number } {
  const cards = loadCollectionCards();
  let have = 0;
  let stars = 0;
  let maxStars = 0;
  for (const t of ALL_CARDS) {
    maxStars += fullStars(t);
    const c = cards[t.id];
    if (c && c.s > 0) {
      have++;
      stars += c.s;
    }
  }
  return { have, total: ALL_CARDS.length, stars, maxStars };
}

export function earnCollectionCards(got: EarnedCardInput[]): { id: string; stars: number; before: number }[] {
  const had = loadCollectionCards();
  const better = got.filter(x => x.stars > (had[x.id]?.s ?? 0));
  if (!better.length) return [];
  const now = Date.now();
  const next: CardMap = { ...had };
  const results: { id: string; stars: number; before: number }[] = [];
  for (const x of better) {
    const prev = had[x.id];
    const before = prev?.s ?? 0;
    next[x.id] = {
      s: Math.min(3, Math.max(before, x.stars)),
      first: prev?.first ?? now,
      proof: x.proof,
    };
    results.push({ id: x.id, stars: next[x.id].s, before });
  }
  persistCollectionCards(next);
  return results;
}

export function findCollectionTask(id: string): ChallengeTask | undefined {
  return ALL_CARDS.find(t => t.id === id);
}

/** Ensures a game has a live Challenge achievement tracker attached (even outside Challenge mode, matching upstream). */
export function ensureChallengeTracking(g: Game): void {
  if (!g.challengeTracker) {
    try {
      track(g);
    } catch {
      /* optional on maps outside CHALLENGE_MAPS */
    }
  }
}

/** Lightweight DOM-free star delta watcher for human achievement unlocks during gameplay. */
export class VitaStarWatch {
  private last: number[][];
  constructor(private g: Game) {
    this.last = this.snapshot();
  }

  private starsOf(c: Challenge, t: ChallengeTask, p: number): number {
    const all = t.id === 'G33' || t.id === 'W01' ? this.g.board.companies.length : Infinity;
    return starsFor(t, c.own[p]?.best[t.id] ?? 0, all);
  }

  private snapshot(): number[][] {
    const c = this.g.challengeTracker;
    if (!c) return [];
    return this.g.players.map((_, p) => c.tasks.map(t => this.starsOf(c, t, p)));
  }

  update(): { p: number; task: ChallengeTask; stars: number }[] {
    const c = this.g.challengeTracker;
    if (!c) return [];
    const now = this.snapshot();
    const got: { p: number; task: ChallengeTask; stars: number }[] = [];
    for (let p = 0; p < now.length; p++) {
      const prevRow = this.last[p] ?? [];
      for (let i = 0; i < now[p].length; i++) {
        if (now[p][i] > (prevRow[i] ?? 0)) {
          got.push({ p, task: c.tasks[i], stars: now[p][i] });
        }
      }
    }
    this.last = now;
    return got;
  }
}

function whereOf(t: ChallengeTask, mapName: (id: number) => string): string {
  if (t.map === -1) return '通用任務';
  if (t.map === -2) return '每月任務';
  return `${mapName(t.map)}・本圖任務`;
}

function descOf(t: ChallengeTask): string {
  return t.map === -2 ? monthlyDesc(t as MonthlyTask, (t as MonthlyTask).goal) : t.desc;
}

function howOf(t: ChallengeTask): string {
  if (t.map === -2) return REWARD_RULE[(t as MonthlyTask).kind] ?? '';
  if (t.once) return `達成可獲得 ${'★'.repeat(t.stars)}`;
  return (t.tiers ?? []).map((x, i) => `${'★'.repeat(i + 1)} ${x}`).join('  ·  ');
}

function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function drawStarSticker(cx: number, cy: number, sz: number, angleRad = 0) {
  const tex = bank.pic(`${ART_DIR}/star.png`);
  if (tex) {
    draw.quadRot(tex.id, cx, cy, sz, sz, angleRad);
    return;
  }
  draw.circle(cx, cy, sz * 0.42, 0xffd48608);
  draw.circle(cx, cy, sz * 0.34, 0xffffea58);
}

function drawCollectionCardTile(
  x: number,
  y: number,
  w: number,
  h: number,
  t: ChallengeTask,
  stars: number,
  focused: boolean,
  revealFront = stars > 0,
) {
  if (focused) {
    draw.roundRect(x - 3, y - 3, w + 6, h + 6, 13, 0xffffe866);
  }
  draw.roundRect(x, y + 2, w, h, 10, argb(105, 0, 0, 0));

  if (!revealFront) {
    // Locked card back ("？？？")
    draw.roundRect(x, y, w, h, 10, argb(190, 210, 226, 255));
    draw.roundRectGradV(x + 2, y + 2, w - 4, h - 4, 8, 0xff284284, 0xff162452);
    draw.strokeRoundRect(x + 6, y + 6, w - 12, h - 12, 6, 1.2, argb(80, 255, 224, 128));
    draw.textCenter('？？？', x + w * 0.5, y + Math.round(h * 0.42), 20, argb(175, 220, 236, 255), 1);
    return;
  }

  // Unlocked white-framed illustration card
  draw.roundRect(x, y, w, h, 10, 0xffffffff);
  const picPath = `${ART_DIR}/${t.id}.jpg`;
  if (!bank.drawPicInBox(picPath, x + 3, y + 3, w - 6, h - 6, 'cover')) {
    draw.roundRectGradV(x + 3, y + 3, w - 6, h - 6, 8, 0xff3a5aa8, 0xff1c2d68);
  }
  draw.roundedCutout(x + 2, y + 2, w - 4, h - 4, 0xffffffff);

  // Dark gradient footer band for card title
  const bandH = Math.round(h * 0.28);
  draw.gradRectV(x + 3, y + h - bandH - 3, w - 6, bandH, argb(0, 14, 10, 34), argb(228, 14, 10, 34), 10);
  const nmPx = w >= 160 ? 15 : 12;
  draw.textFit(t.name, x + 6, y + h - (w >= 160 ? 27 : 21), w - 12, nmPx, 0xffffffff, 1, 'center');

  // Gleaming golden star stickers across top
  const stSz = w >= 160 ? 36 : 22;
  const stStep = w >= 160 ? 32 : 20;
  for (let i = 0; i < stars; i++) {
    const sx = x + (w >= 160 ? 26 : 17) + i * stStep;
    const sy = y + (w >= 160 ? 24 : 16) + (i === 1 ? 3 : 0);
    drawStarSticker(sx, sy, stSz, (i - 1) * 0.16);
  }
}

// ===========================================================================
// 1. 3-Star Achievement Unlock Celebration (`achievementScene` parity!)
// ===========================================================================
export function createAchievementUnlockModal(
  task: ChallengeTask,
  stars: number,
  before: number,
  who: string,
  onDone: () => void,
): ModalView {
  bank.pic(`${ART_DIR}/${task.id}.jpg`, false);
  bank.pic(`${ART_DIR}/star.png`, false);
  audio.sfx(Sfx.special);
  const t0 = host.now();
  let landedSfx = before;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    audio.ui('click');
    onDone();
  };
  const autoMs = 4200 + Math.max(1, stars) * 380;

  return {
    blocksBoard: true,
    update(_dt, nowMs) {
      const elapsed = nowMs - t0;
      const startMs = before ? 400 : 880;
      const shownNow = Math.min(stars, before + Math.max(0, Math.floor((elapsed - startMs) / 360) + (elapsed >= startMs ? 1 : 0)));
      if (shownNow > landedSfx) {
        landedSfx = shownNow;
        audio.sfx(Sfx.points);
      }
      if (elapsed >= autoMs || (elapsed >= 450 && (input.confirm || input.cancel || input.tapped))) {
        if (input.tapped) input.consumeTap();
        finish();
      }
    },
    render(nowMs) {
      const elapsed = nowMs - t0;
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(188, 10, 14, 40));

      const cx = SCREEN_W * 0.5;
      const cy = SCREEN_H * 0.46;
      // Continuous smooth radial starburst rays (exact card-fx parity!)
      draw.sunburstRays(cx, cy, 240, elapsed * 0.00055, 0xffe878, 148);
      draw.softGlowCircle(cx, cy, 136, 0xffe266, 95, true);

      // Top title
      draw.textCenter(before ? '成就升級！' : '解鎖成就！', cx, 46, 28, 0xffffe678, 1);

      // 3D card flip (0..620ms) when newly unlocked
      const flipT = before ? 1 : Math.min(1, elapsed / 620);
      const scaleX = Math.max(0.06, Math.abs(Math.cos((1 - flipT) * Math.PI)));
      const showFront = before > 0 || flipT >= 0.5;
      const cw = Math.round(186 * scaleX);
      const ch = 248;
      const cardX = Math.round(cx - cw * 0.5);
      const cardY = Math.round(cy - ch * 0.5);

      const startMs = before ? 400 : 880;
      const shownStars = showFront
        ? Math.min(stars, before + Math.max(0, Math.floor((elapsed - startMs) / 360) + (elapsed >= startMs ? 1 : 0)))
        : 0;
      drawCollectionCardTile(cardX, cardY, cw, ch, task, shownStars, false, showFront);

      // Card name + player & stars
      draw.textCenter(task.name, cx, cardY + ch + 18, 20, 0xffffffff, 1);
      const starStr = before ? `${'★'.repeat(before)} → ${'★'.repeat(stars)}` : '★'.repeat(stars);
      draw.textCenter(`${T(who)} ・ ${starStr}`, cx, cardY + ch + 48, 15, 0xffffdf66, 1, false);
      draw.textCenter(`${before ? '' : '已收進圖鑑 · '}點一下繼續`, cx, SCREEN_H - 42, 12, 0xffd2e6ff, 0);
    },
  };
}

// ===========================================================================
// 2. Full Native PS Vita Collection Gallery Screen (`openCollection` parity!)
// ===========================================================================
export function createCollectionModal(
  mapName: (id: number) => string,
  onClose: () => void,
  opts: { initialDetailId?: string } = {},
): ModalView {
  bank.pic(`${ART_DIR}/star.png`, false);
  const cards = loadCollectionCards();
  const groups = [
    { id: -1, name: '通用' },
    { id: -2, name: '每月任務' },
    ...CHALLENGE_MAPS.map(id => ({ id, name: mapName(id) })),
  ];
  const summary = collectionSummary();

  let groupIdx = 0;
  let page = 0;
  let sel = 0;
  let detailTask: ChallengeTask | null = opts.initialDetailId ? (findCollectionTask(opts.initialDetailId) ?? null) : null;
  if (detailTask && (cards[detailTask.id]?.s ?? 0) > 0) {
    bank.pic(`${ART_DIR}/${detailTask.id}.jpg`, false);
  }
  const cols = 5;
  const rows = 2;
  const perPage = cols * rows;

  const listOfGroup = () => ALL_CARDS.filter(t => t.map === groups[groupIdx].id);

  const warmPage = () => {
    const list = listOfGroup();
    const slice = list.slice(page * perPage, (page + 1) * perPage);
    for (const t of slice) {
      if ((cards[t.id]?.s ?? 0) > 0) bank.pic(`${ART_DIR}/${t.id}.jpg`);
    }
  };
  warmPage();

  const w = 880;
  const h = 502;
  const x = Math.round((SCREEN_W - w) * 0.5);
  const y = Math.round((SCREEN_H - h) * 0.5) + 6;

  // Layout constants shared between update() hit-testing and render()
  const grpY = y + 42;
  const grpH = 30;
  const grpMidW = 248;
  const grpMidX = Math.round(x + w * 0.5 - grpMidW * 0.5);
  const grpBtnW = 46;
  const grpPrevX = grpMidX - grpBtnW - 8;
  const grpNextX = grpMidX + grpMidW + 8;

  const cardW = 108;
  const cardH = 144;
  const gapX = 24;
  const gapY = 16;
  const gridW = cols * cardW + (cols - 1) * gapX;
  const gridX0 = Math.round(x + (w - gridW) * 0.5);
  const gridY0 = y + 86;

  const pgY = y + h - 52;
  const pgH = 32;
  const pgBtnW = 36;
  const pgMidW = 84;
  const pgMidX = Math.round(x + w * 0.5 - pgMidW * 0.5);
  const pgPrevX = pgMidX - pgBtnW - 6;
  const pgNextX = pgMidX + pgMidW + 6;

  const closeX = x + w - 122;
  const closeY = y + h - 54;

  const switchGroup = (dir: number) => {
    groupIdx = (groupIdx + dir + groups.length) % groups.length;
    page = 0;
    sel = 0;
    warmPage();
    audio.ui('click');
  };

  const switchPage = (dir: number) => {
    const pages = Math.max(1, Math.ceil(listOfGroup().length / perPage));
    const next = Math.max(0, Math.min(pages - 1, page + dir));
    if (next !== page) {
      page = next;
      sel = 0;
      warmPage();
      audio.ui('click');
    }
  };

  return {
    blocksBoard: true,
    update() {
      // Detail popup input
      if (detailTask) {
        if (input.cancel || input.confirm || input.tapped) {
          if (input.tapped) input.consumeTap();
          detailTask = null;
          audio.ui('no');
        }
        return;
      }

      const list = listOfGroup();
      const pages = Math.max(1, Math.ceil(list.length / perPage));
      if (page >= pages) page = pages - 1;
      const shown = list.slice(page * perPage, (page + 1) * perPage);
      if (sel >= shown.length) sel = Math.max(0, shown.length - 1);

      if (input.cancel) {
        audio.ui('no');
        onClose();
        return;
      }
      if (input.btnPressed(BTN.L)) {
        switchGroup(-1);
        return;
      }
      if (input.btnPressed(BTN.R)) {
        switchGroup(1);
        return;
      }
      if (input.btnPressed(BTN.SQUARE)) {
        switchPage(-1);
        return;
      }
      if (input.btnPressed(BTN.TRIANGLE)) {
        switchPage(1);
        return;
      }

      if (shown.length > 0) {
        if (input.left) {
          if (sel % cols === 0 && page > 0) {
            page--;
            sel = Math.min(listOfGroup().slice(page * perPage, (page + 1) * perPage).length - 1, sel + cols - 1);
            warmPage();
          } else {
            sel = (sel - 1 + shown.length) % shown.length;
          }
          audio.ui('hover');
        } else if (input.right) {
          if ((sel % cols === cols - 1 || sel === shown.length - 1) && page < pages - 1) {
            page++;
            sel = Math.min(listOfGroup().slice(page * perPage, (page + 1) * perPage).length - 1, Math.floor(sel / cols) * cols);
            warmPage();
          } else {
            sel = (sel + 1) % shown.length;
          }
          audio.ui('hover');
        } else if (input.up) {
          sel = sel >= cols ? sel - cols : Math.min(shown.length - 1, sel + cols);
          audio.ui('hover');
        } else if (input.down) {
          sel = sel + cols < shown.length ? sel + cols : sel % cols;
          audio.ui('hover');
        } else if (input.confirm) {
          detailTask = shown[sel];
          if (detailTask && (cards[detailTask.id]?.s ?? 0) > 0) bank.pic(`${ART_DIR}/${detailTask.id}.jpg`, false);
          audio.ui('click');
          return;
        }
      }

      // Touch hits
      if (input.hitTap(grpPrevX, grpY - 2, grpBtnW + 4, grpH + 4)) {
        input.consumeTap();
        switchGroup(-1);
        return;
      }
      if (input.hitTap(grpNextX - 4, grpY - 2, grpBtnW + 4, grpH + 4)) {
        input.consumeTap();
        switchGroup(1);
        return;
      }
      if (input.hitTap(pgPrevX, pgY - 2, pgBtnW + 4, pgH + 4)) {
        input.consumeTap();
        switchPage(-1);
        return;
      }
      if (input.hitTap(pgNextX - 4, pgY - 2, pgBtnW + 4, pgH + 4)) {
        input.consumeTap();
        switchPage(1);
        return;
      }
      if (input.hitTap(closeX, closeY, 102, 36)) {
        input.consumeTap();
        audio.ui('no');
        onClose();
        return;
      }
      for (let i = 0; i < shown.length; i++) {
        const c = i % cols;
        const r = Math.floor(i / cols);
        const cx = gridX0 + c * (cardW + gapX);
        const cy = gridY0 + r * (cardH + gapY);
        if (input.hitTap(cx, cy, cardW, cardH)) {
          input.consumeTap();
          sel = i;
          detailTask = shown[i];
          if ((cards[detailTask.id]?.s ?? 0) > 0) bank.pic(`${ART_DIR}/${detailTask.id}.jpg`, false);
          audio.ui('click');
          return;
        }
      }
    },
    render(nowMs) {
      draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(165, 8, 16, 44));
      draw.msgBox(x, y, w, h, { ribbon: '成就圖鑑', radius: 22 });

      // Top-left live collection progress counter
      const progTxt = `已收集 ${summary.have} / ${summary.total} 張  ·  ★ ${summary.stars}`;
      draw.textFit(progTxt, x + 28, y + 48, grpPrevX - (x + 28) - 8, 12, 0xffffea96, 1, 'left');

      // Group switcher ([L] < 通用（X/Y） > [R])
      const list = listOfGroup();
      const gotInGroup = list.filter(t => (cards[t.id]?.s ?? 0) > 0).length;
      const pages = Math.max(1, Math.ceil(list.length / perPage));
      const shown = list.slice(page * perPage, (page + 1) * perPage);

      const grpChevY = grpY + grpH * (31.0 / 64.0);
      draw.quad(draw.skins.stepperPill, grpPrevX, grpY, grpBtnW, grpH);
      draw.chevron(grpPrevX + grpBtnW * 0.5, grpChevY, -1, 4.2, 0xff5a2d00, 2.0);
      draw.innerBox(grpMidX, grpY, grpMidW, grpH, { r: 14, bg: argb(150, 10, 26, 70), border: argb(120, 255, 255, 255) });
      const grpLabel = `${T(groups[groupIdx].name)}（${gotInGroup}/${list.length}）`;
      draw.textCenter(grpLabel, grpMidX + grpMidW * 0.5, grpY + 6, 15, 0xffffffff, 1, false);
      draw.quad(draw.skins.stepperPill, grpNextX, grpY, grpBtnW, grpH);
      draw.chevron(grpNextX + grpBtnW * 0.5, grpChevY, 1, 4.2, 0xff5a2d00, 2.0);

      // Top-right group index hint
      draw.textRight(`${groupIdx + 1} / ${groups.length} 組`, x + w - 28, y + 48, 12, 0xffc8e0ff, 0, true);

      // 5 x 2 Card Grid
      for (let i = 0; i < shown.length; i++) {
        const t = shown[i];
        const c = i % cols;
        const r = Math.floor(i / cols);
        const cx = gridX0 + c * (cardW + gapX);
        const cy = gridY0 + r * (cardH + gapY);
        const st = cards[t.id]?.s ?? 0;
        drawCollectionCardTile(cx, cy, cardW, cardH, t, st, !detailTask && i === sel);
      }

      // Bottom center page stepper (< 1 / N >)
      const prevOn = page > 0;
      const nextOn = page < pages - 1;
      const chevY = pgY + pgH * (31.0 / 64.0);
      if (prevOn) {
        draw.quad(draw.skins.stepperPill, pgPrevX, pgY, pgBtnW, pgH);
        draw.chevron(pgPrevX + pgBtnW * 0.5, chevY, -1, 4.2, 0xff5a2d00, 2.0);
      } else {
        draw.roundRect(pgPrevX, pgY + 1, pgBtnW, pgH - 2, (pgH - 2) * 0.5, argb(76, 255, 255, 255));
        draw.roundRect(pgPrevX + 1.5, pgY + 2.5, pgBtnW - 3, pgH - 5, (pgH - 5) * 0.5, argb(135, 14, 34, 88));
        draw.chevron(pgPrevX + pgBtnW * 0.5, pgY + pgH * 0.5, -1, 4.2, argb(105, 210, 228, 255), 1.8);
      }
      draw.innerBox(pgMidX, pgY + 1, pgMidW, pgH - 2, { r: 14, bg: argb(145, 10, 24, 66), border: argb(115, 255, 255, 255) });
      draw.textCenter(`${page + 1} / ${pages}`, pgMidX + pgMidW * 0.5, pgY + 7, 15, 0xfffff29a, 1, false);
      if (nextOn) {
        draw.quad(draw.skins.stepperPill, pgNextX, pgY, pgBtnW, pgH);
        draw.chevron(pgNextX + pgBtnW * 0.5, chevY, 1, 4.2, 0xff5a2d00, 2.0);
      } else {
        draw.roundRect(pgNextX, pgY + 1, pgBtnW, pgH - 2, (pgH - 2) * 0.5, argb(76, 255, 255, 255));
        draw.roundRect(pgNextX + 1.5, pgY + 2.5, pgBtnW - 3, pgH - 5, (pgH - 5) * 0.5, argb(135, 14, 34, 88));
        draw.chevron(pgNextX + pgBtnW * 0.5, pgY + pgH * 0.5, 1, 4.2, argb(105, 210, 228, 255), 1.8);
      }

      // Bottom-right Close button
      draw.candyButton(closeX, closeY, 102, 36, '關閉', 'ghost', { px: 15 });

      // Detailed Card / Achievement Brag Poster Overlay
      if (detailTask) {
        const dt = detailTask;
        const dc = cards[dt.id];
        const earned = (dc?.s ?? 0) > 0;
        draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(180, 6, 10, 28));
        const dw = 684;
        const dh = 368;
        const dx = Math.round((SCREEN_W - dw) * 0.5);
        const dy = Math.round((SCREEN_H - dh) * 0.5);

        draw.msgBox(dx, dy, dw, dh, { ribbon: earned ? '成就紀念卡' : '未解鎖任務', radius: 22 });

        // Left big card (with warm golden radial rays shining cleanly inside the blue poster!)
        const bigW = 192;
        const bigH = 256;
        const cardCx = dx + 34 + bigW * 0.5;
        const cardCy = dy + 56 + bigH * 0.5;
        if (earned) {
          draw.pushClip(dx + 12, dy + 12, dw - 24, dh - 24);
          draw.sunburstRays(cardCx, cardCy, 152, nowMs * 0.00048, 0xffe878, 108);
          draw.softGlowCircle(cardCx, cardCy, 118, 0xffe466, 78, true);
          draw.popClip();
        }
        drawCollectionCardTile(dx + 34, dy + 56, bigW, bigH, dt, dc?.s ?? 0, false, earned);

        // Right metadata block
        const ix = dx + 250;
        const iw = dw - 278;
        draw.textFit(dt.name, ix, dy + 54, iw, 20, 0xffffea88, 1);
        const subLine = `${T(whereOf(dt, mapName))}  ·  ${earned ? `${'★'.repeat(dc!.s)} / ${'★'.repeat(fullStars(dt))}` : `最多 ${'★'.repeat(fullStars(dt))}`}`;
        draw.textFit(subLine, ix, dy + 86, iw, 15, earned ? 0xffffd85a : 0xffb8d4ff, 0);

        draw.innerBox(ix, dy + 118, iw, 118, { r: 12, bg: argb(120, 8, 20, 56), border: argb(90, 255, 255, 255) });
        const dH = draw.textWrap(descOf(dt), ix + 14, dy + 130, iw - 28, 15, 0xffffffff, 6, 0, false, 3);
        const howStr = howOf(dt);
        if (howStr) {
          draw.textWrap(howStr, ix + 14, dy + 138 + dH, iw - 28, 12, 0xffffea98, 5, 0, false, 2);
        }

        if (earned && dc) {
          draw.innerBox(ix, dy + 248, iw, 68, { r: 12, bg: argb(135, 22, 62, 112), border: argb(120, 255, 232, 128) });
          const f = dc.proof;
          const dateLine = f ? `${dayOf(f.real)} 達成` : dc.first ? `${dayOf(dc.first)} 首次獲得` : '已收集至圖鑑';
          draw.text(dateLine, ix + 14, dy + 258, 15, 0xff98ffbc, 1, true);
          if (f) {
            draw.textFit(`${T(f.who)} · ${T(mapName(f.map))} · 遊戲日期 ${format(f.game)}`, ix + 14, dy + 286, iw - 28, 12, 0xffd8ecff, 0);
          }
        } else {
          draw.innerBox(ix, dy + 252, iw, 54, { r: 12, bg: argb(115, 16, 28, 66), border: argb(80, 255, 255, 255) });
          draw.textCenter('尚未收集：在任意模式完成此任務即可解鎖圖鑑', ix + iw * 0.5, dy + 271, 12, 0xffb8d4ff, 0);
        }

        draw.textCenter('點一下返回圖鑑', dx + dw * 0.5, dy + dh - 28, 12, 0xffd2e6ff, 0);
      }
    },
  };
}
