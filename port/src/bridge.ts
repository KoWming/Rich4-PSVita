/**
 * PS Vita Native Host Bridge (__r4), M58-safe Command Buffer Renderer,
 * OpenCC Traditional/Simplified Live Converter, Sprite Atlas Bank, and Gamepad/Touch Input.
 */
// @ts-ignore - opencc-js/t2cn is 11x smaller than full.js (109 KiB vs 1.19 MiB; we only need tw -> cn!)
import * as OpenCC from 'opencc-js/t2cn';
import { UiSkins, type SliceTex } from './ui_skins';

export type VitaIconName =
  | 'circle'
  | 'cross'
  | 'triangle'
  | 'square'
  | 'l'
  | 'r'
  | 'start'
  | 'select'
  | 'dpad'
  | 'lstick'
  | 'rstick'
  | 'rear_tl'
  | 'rear_tr'
  | 'rear_bl'
  | 'rear_br'
  | 'arrow';

const WIDE_VITA_ICONS = new Set<VitaIconName>(['l', 'r', 'start', 'select', 'rear_tl', 'rear_tr', 'rear_bl', 'rear_br']);

function resolveVitaToken(tok: string): VitaIconName | null {
  switch (tok) {
    case 'OK':
      return input.confirmIcon;
    case 'NO':
      return input.cancelIcon;
    case 'O':
      return 'circle';
    case 'X':
      return 'cross';
    case 'TR':
      return 'triangle';
    case 'SQ':
      return 'square';
    case 'L':
      return 'l';
    case 'R':
      return 'r';
    case 'START':
      return 'start';
    case 'SELECT':
      return 'select';
    case 'DPAD':
      return 'dpad';
    case 'LS':
      return 'lstick';
    case 'RS':
      return 'rstick';
    case 'RTL':
      return 'rear_tl';
    case 'RTR':
      return 'rear_tr';
    case 'RBL':
      return 'rear_bl';
    case 'RBR':
      return 'rear_br';
    case 'ARR':
      return 'arrow';
    default:
      return null;
  }
}

type RichPart = { kind: 'text'; text: string } | { kind: 'icon'; icon: VitaIconName };

const RICH_CACHE_O = new Map<string, RichPart[]>();
const RICH_CACHE_X = new Map<string, RichPart[]>();

function parseRichTokens(raw: string): RichPart[] {
  const cache = input.circleConfirm ? RICH_CACHE_O : RICH_CACHE_X;
  const hit = cache.get(raw);
  if (hit) return hit;
  const parts: RichPart[] = [];
  let i = 0;
  while (i < raw.length) {
    const lb = raw.indexOf('{', i);
    if (lb < 0) {
      if (i < raw.length) parts.push({ kind: 'text', text: raw.slice(i) });
      break;
    }
    const rb = raw.indexOf('}', lb + 1);
    if (rb < 0) {
      parts.push({ kind: 'text', text: raw.slice(i) });
      break;
    }
    const icon = resolveVitaToken(raw.slice(lb + 1, rb));
    if (icon) {
      if (lb > i) parts.push({ kind: 'text', text: raw.slice(i, lb) });
      parts.push({ kind: 'icon', icon });
      i = rb + 1;
    } else {
      parts.push({ kind: 'text', text: raw.slice(i, rb + 1) });
      i = rb + 1;
    }
  }
  if (cache.size >= 512) evictMapQuarter(cache);
  cache.set(raw, parts);
  return parts;
}

/** Evicts the oldest 25% of keys from an insertion-ordered Map to avoid full-clear frame spikes on QuickJS. */
function evictMapQuarter<K, V>(map: Map<K, V>) {
  let rem = Math.max(1, map.size >> 2);
  for (const k of map.keys()) {
    map.delete(k);
    if (--rem <= 0) break;
  }
}

export interface R4Host {
  log(msg: string): void;
  now(): number;
  dt(): number;
  cmds: Int32Array;
  input: Int32Array;
  tex_load(path: string, linear?: number, pinned?: number): number;
  tex_rgba(buf: ArrayBuffer, w: number, h: number, linear?: number): number;
  tex_free(id: number): void;
  tex_w(id: number): number;
  tex_h(id: number): number;
  tex_bytes(): number;
  tex_trim(maxBytes?: number, minIdleFrames?: number): number[];
  tex_prefetch?(path: string, linear?: number, pinned?: number, urgent?: number): boolean;
  tex_poll_ready?(maxUploads?: number): (string | number)[];
  tex_cancel_bg?(): void;
  load_ui_skins?(): Record<string, number> | null;
  dump_skin?(name: string, buf: ArrayBuffer, w: number, h: number, linear?: number): void;
  read_pak_bin?(path: string): ArrayBuffer | null;
  read_text(path: string): string | null;
  pak_exists(path: string): boolean;
  storage_keys(): string[];
  storage_get(key: string): string | null;
  storage_set(key: string, val: string | null): void;
  save_read(slot: number): string | null;
  save_write(slot: number, content: string | null): boolean;
  text_make(str: string, px: number, stroke?: number, spacing?: number): number;
  text_w(handle: number): number;
  text_h(handle: number): number;
  text_free(handle: number): void;
  text_measure(str: string, px: number, stroke?: number): number;
  sound_reg(key: string, pakPath: string): void;
  sound_play(key: string, loop?: number, vol?: number): number;
  sound_stop(key?: string | null): void;
  speech_play(pakPath: string, vol?: number): number;
  speech_stop(): void;
  music_play(pakPath: string | null, vol?: number): number;
  music_push(pakPath: string, vol?: number): number;
  music_pop(vol?: number): number;
  music_stop(): void;
  music_vol(vol: number): void;
  weather_audio?(rainVol: number, windVol: number, thunder: number): void;
  prepare_frame(cmdCount: number): void;
  begin(clearColor: number): void;
  flush(cmdCount: number): void;
  end(): void;
  shot(path: string): void;
  quit(): void;
  gc_hint(): void;
  perf?(): number[];
  boot_progress?(pct: number, msg: string): void;
}

declare global {
  // eslint-disable-next-line no-var
  var __r4: R4Host;
  // eslint-disable-next-line no-var
  var __r4TickTimers: (() => void) | undefined;
}

export const host: R4Host = globalThis.__r4;

/**
 * Session-scoped cancellable timer manager: replaces raw setTimeout across gameplay/modals so returning
 * to title or loading a save instantly cancels every stale delayed callback without leaking across sessions.
 */
class SessionTimer {
  private readonly ids = new Set<ReturnType<typeof setTimeout>>();
  private gen = 0;

  get activeCount(): number {
    return this.ids.size;
  }

  get generation(): number {
    return this.gen;
  }

  after(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const g = this.gen;
    const id = setTimeout(() => {
      this.ids.delete(id);
      if (this.gen === g) fn();
    }, ms);
    this.ids.add(id);
    return id;
  }

  wait(ms: number): Promise<void> {
    return new Promise<void>(resolve => {
      this.after(ms, resolve);
    });
  }

  cancel(id: ReturnType<typeof setTimeout> | null | undefined) {
    if (id == null) return;
    if (this.ids.delete(id)) clearTimeout(id);
  }

  clearAll() {
    this.gen++;
    for (const id of this.ids) clearTimeout(id);
    this.ids.clear();
  }
}

export const sessionTimer = new SessionTimer();

export const SCREEN_W = 960;
export const SCREEN_H = 544;
export const CMD_STRIDE = 13;
export const CMD_CAPACITY = 32768;

/** Upstream Android 1.4.2 anti-double-tap guard (hud.ts ASK_TAP_GUARD_MS): ignores accidental confirm/tap on new asks. */
export const ASK_TAP_GUARD_MS = 350;

/** Smooth upstream @keyframes pop curve (cubic-out with gentle spring overshoot over durMs). */
export function popEase(elapsedMs: number, durMs = 180): number {
  const u = Math.max(0, Math.min(1, elapsedMs / Math.max(1, durMs)));
  if (u >= 1) return 1;
  const inv = 1 - u;
  // Subtle overshoot peaking around 1.035 before settling cleanly at 1.0
  return 1 - inv * inv * inv + Math.sin(u * Math.PI) * inv * 0.14;
}

// Button bitmasks (matching port/runtime/rf3_runtime.h)
export const BTN = {
  CROSS: 1 << 0,
  CIRCLE: 1 << 1,
  SQUARE: 1 << 2,
  TRIANGLE: 1 << 3,
  UP: 1 << 4,
  DOWN: 1 << 5,
  LEFT: 1 << 6,
  RIGHT: 1 << 7,
  L: 1 << 8,
  R: 1 << 9,
  START: 1 << 10,
  SELECT: 1 << 11,
} as const;

// Color helpers (0xAARRGGBB stored as signed 32-bit int in Int32Array)
export function argb(a: number, r: number, g: number, b: number): number {
  return (((a & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff)) | 0;
}

export function rgb(hexRgb: number, alpha = 255): number {
  return (((alpha & 0xff) << 24) | (hexRgb & 0xffffff)) | 0;
}

export function withAlpha(col: number, alpha: number): number {
  return (((alpha & 0xff) << 24) | (col & 0x00ffffff)) | 0;
}

export function brighten(hexRgb: number, factor: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((hexRgb >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hexRgb >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hexRgb & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

export function lerpArgb(c0: number, c1: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const a0 = (c0 >>> 24) & 255;
  const r0 = (c0 >>> 16) & 255;
  const g0 = (c0 >>> 8) & 255;
  const b0 = c0 & 255;
  const a1 = (c1 >>> 24) & 255;
  const r1 = (c1 >>> 16) & 255;
  const g1 = (c1 >>> 8) & 255;
  const b1 = c1 & 255;
  return argb(
    Math.round(a0 + (a1 - a0) * k),
    Math.round(r0 + (r1 - r0) * k),
    Math.round(g0 + (g1 - g0) * k),
    Math.round(b0 + (b1 - b0) * k),
  );
}

export type CandyVariant = 'gold' | 'yes' | 'no' | 'ghost' | 'purple';

// ---------------------------------------------------------------------------
// Language Converter (Traditional zh-Hant <-> Simplified zh-Hans)
// ---------------------------------------------------------------------------
// Normalize RichMan4 Big5 / compatibility punctuation & symbol codepoints to crisp glyphs
// present in every font size (prevents '∼' U+223C, '﹒' U+FE52, '⋯' U+22EF, emoji surrogates
// etc. from ever rendering as tofu boxes in either Hant or Hans mode).
const GLYPH_NORM_RE =
  /[\u2212\u223c\u22ef\u25b4\u25b6\u25b8\u25be\u25c0\u25c2\u2713-\u271a\u2726\u2727\ufe0e\ufe0f\ufe30\ufe50-\ufe57\ud800-\udfff]/;
const GLYPH_NORM_MAP: Record<string, string> = {
  '\u2212': '-', // − MINUS SIGN -> ASCII hyphen-minus (present in all baked font sizes)
  '\u223c': '～', // ∼ TILDE OPERATOR -> fullwidth wave dash (e.g. "放我自由∼")
  '\u22ef': '…', // ⋯ MIDLINE HORIZONTAL ELLIPSIS -> …
  '\ufe50': '，', // ﹐ SMALL COMMA
  '\ufe51': '、', // ﹑ SMALL IDEOGRAPHIC COMMA
  '\ufe52': '·', // ﹒ SMALL FULL STOP (e.g. "嘿嘿嘿嘿﹒﹒你慘了！")
  '\ufe54': '；', // ﹔ SMALL SEMICOLON
  '\ufe55': '：', // ﹕ SMALL COLON
  '\ufe56': '？', // ﹖ SMALL QUESTION MARK
  '\ufe57': '！', // ﹗ SMALL EXCLAMATION MARK
  '\ufe30': '：', // ︰ PRESENTATION FORM FOR VERTICAL TWO DOT LEADER
  '\u2713': '√', // ✓ CHECK MARK
  '\u2714': '√', // ✔ HEAVY CHECK MARK
  '\u2715': '×', // ✕ MULTIPLICATION X
  '\u2716': '×', // ✖ HEAVY MULTIPLICATION X
  '\u2717': '×', // ✗ BALLOT X
  '\u2718': '×', // ✘ HEAVY BALLOT X
  '\u271a': '+', // ✚ HEAVY GREEK CROSS
  '\u2726': '★', // ✦ BLACK FOUR POINTED STAR
  '\u2727': '☆', // ✧ WHITE FOUR POINTED STAR
  '\u25b4': '▲', // ▴
  '\u25b6': '►', // ▶
  '\u25b8': '►', // ▸
  '\u25be': '▼', // ▾
  '\u25c0': '◄', // ◀
  '\u25c2': '◄', // ◂
};

function isPureAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 0x80) return false;
  }
  return true;
}

function normalizeGlyphs(s: string): string {
  if (!s || isPureAscii(s) || !GLYPH_NORM_RE.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdfff) continue; // drop non-BMP emoji surrogates
    if (code === 0xfe0e || code === 0xfe0f) continue; // drop variation selectors
    const ch = s[i];
    out += GLYPH_NORM_MAP[ch] ?? ch;
  }
  return out;
}

export type UiTheme = 'classic' | 'cn' | 'qm' | 'ms' | 'jq';

// Exact upstream Android 1.4.2 era text rewrites (ui/cn-theme.ts + ui/jq-theme.ts)
const ERA_CN_WORDS: Record<'cn' | 'qm' | 'ms', [string, string][]> = {
  cn: [
    ...['博戲坊', '客舍', '市肆', '油坊', '集賢院', '櫃坊', '胡商貨棧', '書肆', '京兆府獄', '悲田養病坊', '邸報', '卜肆', '玄都觀', '樗蒲', '市易司', '鬼市', '不出價', '售罄'].map(w => [w, w] as [string, string]),
    ['公園', '博戲坊'], ['旅館', '客舍'], ['購物中心', '市肆'], ['加油站', '油坊'], ['研究所', '集賢院'],
    ['黑市', '鬼市'], ['PASS', '不出價'], ['SOLD', '售罄'],
    ['銀行', '櫃坊'], ['道具店', '胡商貨棧'], ['百貨公司', '胡商貨棧'], ['卡片屋', '書肆'], ['監獄', '京兆府獄'], ['醫院', '悲田養病坊'],
    ['新聞', '邸報'], ['魔法屋', '玄都觀'], ['樂透', '樗蒲'], ['股市', '市易司'],
  ],
  qm: [
    ...['瓦舍勾欄', '客店', '交易市樓', '漕運處', '書院', '交子務', '萬姓交易', '書坊', '開封府', '趙太丞家', '小報', '卦肆', '上清宮', '關撲', '市易務', '鬼市子', '不出價', '售罄'].map(w => [w, w] as [string, string]),
    ['公園', '瓦舍勾欄'], ['旅館', '客店'], ['購物中心', '交易市樓'], ['加油站', '漕運處'], ['研究所', '書院'],
    ['黑市', '鬼市子'], ['PASS', '不出價'], ['SOLD', '售罄'],
    ['銀行', '交子務'], ['道具店', '萬姓交易'], ['百貨公司', '萬姓交易'], ['卡片屋', '書坊'], ['監獄', '開封府'], ['醫院', '趙太丞家'],
    ['新聞', '小報'], ['魔法屋', '上清宮'], ['樂透', '關撲'], ['股市', '市易務'],
  ],
  ms: [
    ...['園林', '客棧', '商號', '車馬行', '國子監', '寶鈔提舉司', '三山街市', '書坊', '應天府獄', '惠民藥局', '邸報', '朝天宮', '博戲', '牙行', '鬼市', '不出價', '售罄'].map(w => [w, w] as [string, string]),
    ['公園', '園林'], ['旅館', '客棧'], ['購物中心', '商號'], ['加油站', '車馬行'], ['研究所', '國子監'],
    ['黑市', '鬼市'], ['PASS', '不出價'], ['SOLD', '售罄'],
    ['銀行', '寶鈔提舉司'], ['道具店', '三山街市'], ['百貨公司', '三山街市'], ['卡片屋', '書坊'], ['監獄', '應天府獄'], ['醫院', '惠民藥局'],
    ['新聞', '邸報'], ['魔法屋', '朝天宮'], ['樂透', '博戲'], ['股市', '牙行'],
  ],
};
const ERA_CN_COIN: Record<'cn' | 'qm' | 'ms', string> = { cn: '文', qm: '文', ms: '元' };
const ERA_CN_TABLES = new Map<'cn' | 'qm' | 'ms', { map: Map<string, string>; re: RegExp }>();
function getEraCnTable(theme: 'cn' | 'qm' | 'ms') {
  let t = ERA_CN_TABLES.get(theme);
  if (!t) {
    const map = new Map<string, string>();
    for (const [a, b] of ERA_CN_WORDS[theme]) if (!map.has(a)) map.set(a, b);
    t = { map, re: new RegExp([...map.keys()].sort((a, b) => b.length - a.length).join('|'), 'g') };
    ERA_CN_TABLES.set(theme, t);
  }
  return t;
}
const ERA_MONEY_RE = /(\d[\d,，]*)(\s*)元/g;
const ERA_DOLLAR_RE = /\$\s?(\d[\d,]*)/g;

const ERA_JQ_WORDS: [string, string][] = [
  ...['人民公園', '人民銀行', '反帝醫院', '黑市小販', '有獎銷售', '票證兌換點', '投機倒把', '內部認購', '幸福摩托', '上海轎車', '解放卡車',
    '廣播站', '大字報', '跳大神', '關牛棚', '牛棚', '招待所', '供銷社', '宣傳站', '記工分', '挖紅薯', '民兵打靶', '天上掉餡餅', '第一汽車製造廠',
    '收音機修理費', '解放卡車修理費', '勞保費', '基建工程費', '串聯接待費'].map(w => [w, w] as [string, string]),
  ['電腦費', '收音機修理費'], ['修車費', '解放卡車修理費'], ['保險費', '勞保費'], ['工程費', '基建工程費'], ['旅遊費', '串聯接待費'],
  ['股票', '認購券'], ['股東', '認購戶'],
  ['樂透', '有獎銷售'], ['道具店', '黑市小販'], ['百貨公司', '黑市小販'], ['卡片屋', '票證兌換點'], ['點券', '票證'], ['監獄', '牛棚'], ['坐牢', '關牛棚'],
  ['醫院', '反帝醫院'], ['銀行', '人民銀行'], ['新聞', '廣播站'], ['魔法屋', '跳大神'], ['占卜師', '神婆'], ['探監', '探牛棚'], ['黑市', '投機倒把'], ['股市', '內部認購'],
  ['買進', '認購'], ['賣出', '轉讓'], ['企鵝挖寶', '挖紅薯'], ['七彩氣球', '民兵打靶'], ['喜從天降', '天上掉餡餅'],
  ['機車', '幸福摩托'], ['汽車', '上海轎車'], ['工程車', '解放卡車'], ['旅館', '招待所'], ['購物中心', '供銷社'], ['加油站', '宣傳站'], ['公園', '人民公園'],
];
const ERA_JQ_MAP = new Map<string, string>();
for (const [a, b] of ERA_JQ_WORDS) if (!ERA_JQ_MAP.has(a)) ERA_JQ_MAP.set(a, b);
const ERA_JQ_RE = new RegExp([...ERA_JQ_MAP.keys()].sort((a, b) => b.length - a.length).join('|'), 'g');
const ERA_JQ_LINES: Record<string, string> = {
  '有什麼我能\n為你服務的嗎？': '同志，憑票兌換，\n過期作廢喔！',
  '請挑選你想要\n兌換的卡片。': '挑一張吧，\n記得帶好票證！',
  '抱歉！\n你的點數不足！': '同志，你的\n票證不夠啊！',
  '對不起！\n您的卡片欄已滿！': '同志，口袋\n已經塞滿了！',
  '歡迎下次再來！': '為人民服務，\n下次再來！',
  '歡迎光臨\n道具店！': '同志，要貨不？\n噓……小聲點！',
  '您要兌換\n什麼道具？': '要哪件？\n這事可別說出去',
  '對不起，\n您的點券不夠！': '票證不夠？\n那可不行！',
  '很抱歉！您的\n道具欄已滿！': '同志，你的\n挎包裝不下啦！',
  '謝謝惠顧！': '這事可別\n說出去喔！',
  '哈囉！\n一券在手，\n希望無窮！': '同志，你好！\n買一斤醬油\n抽一次！',
  '歡迎光臨\n大富翁銀行！': '同志，你好！\n存款自願，取款自由',
  '需要我為您\n服務嗎？': '為人民服務！\n同志辦什麼業務？',
  '謝謝您的惠顧！': '備戰備荒，\n同志慢走！',
  '董事長親自蒞臨\n不知有何指教？': '同志親自來了，\n有什麼指示？',
  '董事長您別開玩笑了∼': '同志，可別\n開玩笑了∼',
  '董事長慢走！': '同志慢走！',
  '進來魔法屋，就得\n完全照我的指示！': '噓，別讓人看見……\n進來就得聽我的！',
  '天靈靈地靈靈～': '天靈靈，地靈靈～\n破四舊可別說出去！',
  '你來決定他們的命運～': '你來決定\n他們的下場～',
  '命運': '大字報',
  '嘿∼輪到你了！': '同志，\n輪到你了！',
  '您好！請問您要替誰\n辦理出院手續？': '同志，你好！要替誰\n辦理出院手續？',
  '上市公司分紅': '國營企業年終分紅',
  '遊戲結算': '年終總結評比',
  '大富翁銀行・存款加發 10% 利息': '人民銀行發儲蓄利息・存款加發 10%',
  '本月最倒楣': '拖後腿',
  '總資產最多': '勞動模範',
  '獲獎原因：': '評比結果：',
};
const ERA_CN_MONTH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const ERA_JQ_ADDR: [RegExp, string | ((...m: string[]) => string)][] = [
  [/^(\d{1,2})月份 [銀银]行[結结]算$/, (_, m) => `${ERA_CN_MONTH[Number(m)] ?? m}月份 先進工作者評比`],
  [/董事[長长]室/g, '廠長辦公室'],
  [/董事[長长](\S{1,8}?) ([請请]付)/g, '$1同志 $2'],
  [/[歡欢]迎董事[長长]光[臨临]/g, '同志，你好！'],
  [/(\S+?)董事[長长]，/g, '$1的負責同志，'],
  [/董事[長长]/g, '同志'],
  [/^(\S{1,12})您好$/g, '$1同志，你好！'],
  [/(先生|小姐|女士|老[闆板]|客人|[顧顾]客|客官|大[爺爷])/g, '同志'],
  [/哈[囉啰]/g, '同志，你好'],
  [/[歡欢]迎光[臨临]/g, '同志，你好'],
];

function applyEraText(s: string, theme: UiTheme): string {
  if (theme === 'classic' || !s) return s;
  if (theme === 'jq') {
    const trimmed = s.trim();
    const whole = ERA_JQ_LINES[trimmed];
    if (whole !== undefined) return s.replace(trimmed, whole);
    let out = s;
    for (const [re, to] of ERA_JQ_ADDR) out = out.replace(re, to as string);
    return out.replace(ERA_JQ_RE, (w: string, at: number, all: string) => {
      const v = ERA_JQ_MAP.get(w) ?? w;
      const i = v.indexOf(w);
      return i >= 0 && all.startsWith(v, at - i) ? w : v;
    });
  }
  const { map, re } = getEraCnTable(theme);
  const coin = ERA_CN_COIN[theme];
  let out = s;
  if (coin === '文') {
    out = out.replace(ERA_MONEY_RE, `$1$2${coin}`).replace(ERA_DOLLAR_RE, `$1 ${coin}`);
  }
  return out.replace(re, (w: string, at: number, all: string) => {
    const v = map.get(w) ?? w;
    const i = v.indexOf(w);
    return i >= 0 && all.startsWith(v, at - i) ? w : v;
  });
}

class LangManager {
  mode: 'hant' | 'hans' = 'hans';
  eraTheme: UiTheme = 'classic';
  private tw2cn: ((s: string) => string) | null = null;
  private cache = new Map<string, string>();
  private onModeChangeCbs: (() => void)[] = [];

  constructor() {
    try {
      const saved = localStorage.getItem('rich4.vita.lang');
      if (saved === 'hant' || saved === 'hans') this.mode = saved;
    } catch {
      /* ignore */
    }
    try {
      this.tw2cn = OpenCC.Converter({ from: 'tw', to: 'cn' });
    } catch (e) {
      host.log(`[lang] opencc init fallback: ${String(e)}`);
    }
  }

  onModeChange(cb: () => void) {
    this.onModeChangeCbs.push(cb);
  }

  setEraTheme(theme: UiTheme) {
    if (this.eraTheme === theme) return;
    this.eraTheme = theme;
    this.cache.clear();
    for (let i = 0; i < this.onModeChangeCbs.length; i++) this.onModeChangeCbs[i]();
  }

  setMode(m: 'hant' | 'hans') {
    if (this.mode === m) return;
    this.mode = m;
    this.cache.clear();
    for (let i = 0; i < this.onModeChangeCbs.length; i++) this.onModeChangeCbs[i]();
    try {
      localStorage.setItem('rich4.vita.lang', m);
    } catch {
      /* ignore */
    }
  }

  tr(s: string): string {
    if (!s) return s;
    if (this.eraTheme === 'classic' && isPureAscii(s)) return s;
    const hit = this.cache.get(s);
    if (hit !== undefined) return hit;
    if (this.cache.size >= 4096) evictMapQuarter(this.cache);
    let res: string;
    if (this.eraTheme === 'classic' && (this.mode === 'hant' || !this.tw2cn)) {
      res = normalizeGlyphs(s);
    } else {
      res = this.eraTheme !== 'classic' ? applyEraText(s, this.eraTheme) : s;
      if (this.mode === 'hans' && this.tw2cn && !isPureAscii(res)) {
        res = this.tw2cn(res);
      }
      res = normalizeGlyphs(res);
    }
    this.cache.set(s, res);
    return res;
  }
}

export const lang = new LangManager();
export const T = (s: string): string => lang.tr(s);

// ---------------------------------------------------------------------------
// M58-safe Interned Text Handle Cache
// ---------------------------------------------------------------------------
interface CachedText {
  handle: number;
  w: number;
  h: number;
  lastFrame: number;
}

class TextCache {
  private buckets = new Map<number, Map<string, CachedText>>();
  private rawBuckets = new Map<number, Map<string, CachedText>>();
  private measureBuckets = new Map<number, Map<string, number>>();
  private rawMeasureBuckets = new Map<number, Map<string, number>>();
  private lineHeights = new Map<number, number>();
  private totalCount = 0;
  private rawCount = 0;
  private measureCount = 0;
  private rawMeasureCount = 0;

  private bucketOf(px: number, stroke: number): Map<string, CachedText> {
    const styleKey = (px << 2) | (stroke ? 1 : 0);
    let b = this.buckets.get(styleKey);
    if (!b) {
      b = new Map<string, CachedText>();
      this.buckets.set(styleKey, b);
    }
    return b;
  }

  private rawBucketOf(rawKey: number): Map<string, CachedText> {
    let b = this.rawBuckets.get(rawKey);
    if (!b) {
      b = new Map<string, CachedText>();
      this.rawBuckets.set(rawKey, b);
    }
    return b;
  }

  private measureBucketOf(px: number, stroke: number): Map<string, number> {
    const styleKey = (px << 2) | (stroke ? 1 : 0);
    let b = this.measureBuckets.get(styleKey);
    if (!b) {
      b = new Map<string, number>();
      this.measureBuckets.set(styleKey, b);
    }
    return b;
  }

  private rawMeasureBucketOf(rawKey: number): Map<string, number> {
    let b = this.rawMeasureBuckets.get(rawKey);
    if (!b) {
      b = new Map<string, number>();
      this.rawMeasureBuckets.set(rawKey, b);
    }
    return b;
  }

  /** O(1) single-line design height per (px, stroke), avoiding regex + handle allocs inside buttons/chips. */
  lineHeight(px: number, stroke = 1): number {
    const key = (px << 2) | (stroke ? 1 : 0);
    let h = this.lineHeights.get(key);
    if (h !== undefined) return h;
    h = this.get('字', px, stroke, false)?.h ?? (px + 3);
    this.lineHeights.set(key, h);
    return h;
  }

  /**
   * Exact optical ink vertical center (px from top of text quad) derived from baked font_atlas.bin CJK glyph bounds:
   *  - baked 12px (stroke 0 & 1): ink center 8.62
   *  - baked 15px (stroke 0 & 1): ink center 10.96
   *  - baked 20px (stroke 0 & 1): ink center 15.15
   *  - baked 26px (stroke 1):     ink center 19.15
   * Eliminates 1-3px vertical drift between stroke=0 / stroke=1 and mixed sizes in buttons, pills, ribbons & richText icons!
   */
  inkMid(px: number, stroke = 0): number {
    if (px <= 12) return (8.62 * px) / 12;
    if (px <= 15) return (10.96 * px) / 15;
    if (px <= 20) return (15.15 * px) / 20;
    if (stroke > 0) return (19.15 * px) / 26;
    return (15.15 * px) / 20;
  }

  get(rawText: string, px: number, stroke = 1, translate = true): CachedText | null {
    if (!rawText) return null;
    const rawKey = (px << 2) | (stroke ? 2 : 0) | (translate ? 1 : 0);
    const rb = this.rawBuckets.get(rawKey);
    const fast = rb?.get(rawText);
    if (fast) {
      fast.lastFrame = draw.frameSerial;
      return fast;
    }
    const text = translate ? lang.tr(rawText) : normalizeGlyphs(rawText);
    if (!text) return null;
    const b = this.bucketOf(px, stroke);
    let entry = b.get(text);
    if (entry) {
      entry.lastFrame = draw.frameSerial;
      if (this.rawCount > 1024) {
        this.rawBuckets.clear();
        this.rawCount = 0;
      }
      this.rawBucketOf(rawKey).set(rawText, entry);
      this.rawCount++;
      return entry;
    }
    const h = host.text_make(text, px, stroke, 0);
    if (h <= 0) return null;
    entry = {
      handle: h,
      w: host.text_w(h),
      h: host.text_h(h),
      lastFrame: draw.frameSerial,
    };
    b.set(text, entry);
    this.totalCount++;
    if (this.rawCount > 1024) {
      this.rawBuckets.clear();
      this.rawCount = 0;
    }
    this.rawBucketOf(rawKey).set(rawText, entry);
    this.rawCount++;
    return entry;
  }

  measure(rawText: string, px: number, stroke = 1, translate = true): number {
    if (!rawText) return 0;
    const rawKey = (px << 2) | (stroke ? 2 : 0) | (translate ? 1 : 0);
    const fast = this.rawBuckets.get(rawKey)?.get(rawText);
    if (fast) return fast.w;
    const rm = this.rawMeasureBuckets.get(rawKey)?.get(rawText);
    if (rm !== undefined) return rm;
    const text = translate ? lang.tr(rawText) : normalizeGlyphs(rawText);
    if (!text) return 0;
    const styleKey = (px << 2) | (stroke ? 1 : 0);
    const hit = this.buckets.get(styleKey)?.get(text);
    if (hit) {
      if (this.rawMeasureCount > 2048) {
        this.rawMeasureBuckets.clear();
        this.rawMeasureCount = 0;
      }
      this.rawMeasureBucketOf(rawKey).set(rawText, hit.w);
      this.rawMeasureCount++;
      return hit.w;
    }
    const mb = this.measureBucketOf(px, stroke);
    const m = mb.get(text);
    if (m !== undefined) {
      if (this.rawMeasureCount > 2048) {
        this.rawMeasureBuckets.clear();
        this.rawMeasureCount = 0;
      }
      this.rawMeasureBucketOf(rawKey).set(rawText, m);
      this.rawMeasureCount++;
      return m;
    }
    if (this.measureCount > 2048) {
      this.measureBuckets.clear();
      this.measureCount = 0;
    }
    const w = host.text_measure(text, px, stroke);
    this.measureBucketOf(px, stroke).set(text, w);
    this.measureCount++;
    if (this.rawMeasureCount > 2048) {
      this.rawMeasureBuckets.clear();
      this.rawMeasureCount = 0;
    }
    this.rawMeasureBucketOf(rawKey).set(rawText, w);
    this.rawMeasureCount++;
    return w;
  }

  trim(frameSerial: number) {
    // Keep active interned handle count bounded so rf3_font.c stays fast & lean
    if (this.totalCount <= 420) return;
    const all: [Map<string, CachedText>, string, CachedText][] = [];
    for (const b of this.buckets.values()) {
      for (const [k, v] of b) all.push([b, k, v]);
    }
    all.sort((a, b) => a[2].lastFrame - b[2].lastFrame);
    const targetDrop = this.totalCount - 340;
    let dropped = 0;
    const droppedHandles = new Set<number>();
    for (let i = 0; i < all.length && dropped < targetDrop; i++) {
      const [b, k, v] = all[i];
      if (v.lastFrame === frameSerial) continue;
      host.text_free(v.handle);
      droppedHandles.add(v.handle);
      b.delete(k);
      this.totalCount--;
      dropped++;
    }
    if (dropped > 0) {
      for (const rb of this.rawBuckets.values()) {
        for (const [rk, rv] of rb) {
          if (droppedHandles.has(rv.handle)) {
            rb.delete(rk);
            this.rawCount--;
          }
        }
      }
    }
  }

  clearAll() {
    for (const b of this.buckets.values()) {
      for (const v of b.values()) host.text_free(v.handle);
      b.clear();
    }
    this.buckets.clear();
    this.rawBuckets.clear();
    this.measureBuckets.clear();
    this.rawMeasureBuckets.clear();
    this.totalCount = 0;
    this.rawCount = 0;
    this.measureCount = 0;
    this.rawMeasureCount = 0;
  }
}

export const texts = new TextCache();
lang.onModeChange(() => {
  texts.clearAll();
  draw.clearTextCaches();
});

// Precomputed unit quarter-circle arc tables [c0, s0, c1, s1, ux, uy] for zero-trig, zero-hypot strokeRoundRect!
function buildCornerArcLut(segs: number): Float32Array {
  // 4 corners: TL (pi -> 1.5pi), TR (-0.5pi -> 0), BR (0 -> 0.5pi), BL (0.5pi -> pi)
  const starts = [Math.PI, -Math.PI * 0.5, 0, Math.PI * 0.5];
  const out = new Float32Array(4 * segs * 6);
  let p = 0;
  for (let c = 0; c < 4; c++) {
    const a0 = starts[c];
    let pc = Math.cos(a0);
    let ps = Math.sin(a0);
    for (let i = 1; i <= segs; i++) {
      const a = a0 + (i / segs) * (Math.PI * 0.5);
      const nc = Math.cos(a);
      const ns = Math.sin(a);
      const dx = nc - pc;
      const dy = ns - ps;
      const len = Math.hypot(dx, dy) || 1;
      out[p++] = pc;
      out[p++] = ps;
      out[p++] = nc;
      out[p++] = ns;
      out[p++] = -dy / len;
      out[p++] = dx / len;
      pc = nc;
      ps = ns;
    }
  }
  return out;
}
const CORNER_ARC_5 = buildCornerArcLut(5);
const CORNER_ARC_8 = buildCornerArcLut(8);

interface DashedBorderGeom {
  rects: Float32Array; // [rx, ry, rw, rh, ...] relative to (0, 0)
  quads: Float32Array; // [x0, y0, x1, y1, x2, y2, x3, y3, ...] relative to (0, 0)
}

/* Module-hoisted numeric helpers so roundRectSide/roundRectTopLeftFlat/roundRectGradV allocate 0 closures! */
function q16i(v: number): number {
  return (v >= 0 ? v + 0.5 : v - 0.5) | 0;
}
function q16f(v: number): number {
  return Math.round(v * 16) * 0.0625;
}
function sampleGradV(t: number, topCol: number, botCol: number, midCol?: number): number {
  if (midCol === undefined) return lerpArgb(topCol, botCol, t);
  return t < 0.55 ? lerpArgb(topCol, midCol, t / 0.55) : lerpArgb(midCol, botCol, (t - 0.55) / 0.45);
}

// ---------------------------------------------------------------------------
// Command Buffer Writer & High-Level 2D UI / Oblique Primitives
// ---------------------------------------------------------------------------
interface ClipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

class DrawContext {
  cmds = host.cmds;
  cmdCount = 0;
  frameSerial = 0;
  whiteTex = 0;
  circleTex = 0;
  uiTheme: UiTheme = 'classic';
  readonly skins = new UiSkins();

  isLightThemeBox(sheet = false): boolean {
    return !sheet && this.uiTheme !== 'classic';
  }

  msgTextColor(sheet = false): number {
    if (sheet || this.uiTheme === 'classic') {
      if (this.uiTheme === 'cn') return 0xfffff3d6;
      if (this.uiTheme === 'qm') return 0xfff4ecd6;
      if (this.uiTheme === 'ms') return 0xfff2f5fa;
      if (this.uiTheme === 'jq') return 0xfffff3d6;
      return 0xffffffff;
    }
    if (this.uiTheme === 'qm') return 0xff2e2214;
    if (this.uiTheme === 'ms') return 0xff1c2233;
    return 0xff3a1a0a; // cn & jq dark ink on ivory/kraft paper
  }

  msgSubColor(sheet = false): number {
    if (sheet || this.uiTheme === 'classic') {
      if (this.uiTheme === 'cn' || this.uiTheme === 'jq') return 0xfff0c860;
      if (this.uiTheme === 'qm') return 0xffbfe6da;
      if (this.uiTheme === 'ms') return 0xffc8dcfa;
      return 0xfffff088;
    }
    if (this.uiTheme === 'ms') return 0xff17479a;
    if (this.uiTheme === 'jq') return 0xffb3131b;
    return 0xff9e1b14;
  }

  msgStroke(sheet = false): number {
    return this.isLightThemeBox(sheet) ? 0 : 1;
  }
  private clipStack: ClipRect[] = [];
  private fitBuckets = new Map<number, Map<string, { out: string; w: number }>>();
  private fitCount = 0;
  private wrapCache = new Map<string, string[]>();
  private dashedCache = new Map<number, DashedBorderGeom>();

  clearTextCaches() {
    this.fitBuckets.clear();
    this.fitCount = 0;
    this.wrapCache.clear();
  }

  init() {
    if (this.whiteTex <= 0) {
      const buf = new ArrayBuffer(16);
      const u8 = new Uint8Array(buf);
      u8.fill(255);
      this.whiteTex = host.tex_rgba(buf, 2, 2, 0);
    }
    this.skins.init(host);
    this.circleTex = this.skins.circle;
  }

  /** Draws an analytic SDF 9-slice texture cleanly with 1/16px-snapped shared seams (direct cmd emit, 0 Math.round!). */
  slice9(st: SliceTex, x: number, y: number, w: number, h: number, color = 0xffffffff) {
    if (!st || st.id <= 0 || w <= 0 || h <= 0 || this.cmdCount + 9 > CMD_CAPACITY) return;
    const sc = st.scale ?? 1;
    const inv = 1 / sc;
    const padL = st.padL * inv;
    const padT = st.padT * inv;
    const dx = x - padL;
    const dy = y - padT;
    const dw = w + padL + st.padR * inv;
    const dh = h + padT + st.padB * inv;
    const cSlice = Math.min(st.slice * inv, dw * 0.5, dh * 0.5);
    const ux4 = (((cSlice * sc) / st.w) * 4096 + 0.5) | 0;
    const uy4 = (((cSlice * sc) / st.h) * 4096 + 0.5) | 0;
    const u2_4 = 4096 - ux4;
    const v2_4 = 4096 - uy4;
    const tx0 = dx * 16, tx1 = (dx + cSlice) * 16, tx2 = (dx + dw - cSlice) * 16, tx3 = (dx + dw) * 16;
    const ty0 = dy * 16, ty1 = (dy + cSlice) * 16, ty2 = (dy + dh - cSlice) * 16, ty3 = (dy + dh) * 16;
    const ix0 = (tx0 >= 0 ? tx0 + 0.5 : tx0 - 0.5) | 0;
    const ix1 = (tx1 >= 0 ? tx1 + 0.5 : tx1 - 0.5) | 0;
    const ix2 = (tx2 >= 0 ? tx2 + 0.5 : tx2 - 0.5) | 0;
    const ix3 = (tx3 >= 0 ? tx3 + 0.5 : tx3 - 0.5) | 0;
    const iy0 = (ty0 >= 0 ? ty0 + 0.5 : ty0 - 0.5) | 0;
    const iy1 = (ty1 >= 0 ? ty1 + 0.5 : ty1 - 0.5) | 0;
    const iy2 = (ty2 >= 0 ? ty2 + 0.5 : ty2 - 0.5) | 0;
    const iy3 = (ty3 >= 0 ? ty3 + 0.5 : ty3 - 0.5) | 0;
    const w0 = ix1 - ix0, w1 = ix2 - ix1, w2 = ix3 - ix2;
    const h0 = iy1 - iy0, h1 = iy2 - iy1, h2 = iy3 - iy2;
    const id = st.id;
    const col = color | 0;
    const buf = this.cmds;
    let cnt = this.cmdCount;
    if (h0 > 0) {
      if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix0; buf[o + 3] = iy0; buf[o + 4] = w0; buf[o + 5] = h0; buf[o + 6] = 0; buf[o + 7] = 0; buf[o + 8] = ux4; buf[o + 9] = uy4; buf[o + 10] = col; }
      if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = w1; buf[o + 5] = h0; buf[o + 6] = ux4; buf[o + 7] = 0; buf[o + 8] = u2_4; buf[o + 9] = uy4; buf[o + 10] = col; }
      if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = w2; buf[o + 5] = h0; buf[o + 6] = u2_4; buf[o + 7] = 0; buf[o + 8] = 4096; buf[o + 9] = uy4; buf[o + 10] = col; }
    }
    if (h1 > 0) {
      if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix0; buf[o + 3] = iy1; buf[o + 4] = w0; buf[o + 5] = h1; buf[o + 6] = 0; buf[o + 7] = uy4; buf[o + 8] = ux4; buf[o + 9] = v2_4; buf[o + 10] = col; }
      if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix1; buf[o + 3] = iy1; buf[o + 4] = w1; buf[o + 5] = h1; buf[o + 6] = ux4; buf[o + 7] = uy4; buf[o + 8] = u2_4; buf[o + 9] = v2_4; buf[o + 10] = col; }
      if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix2; buf[o + 3] = iy1; buf[o + 4] = w2; buf[o + 5] = h1; buf[o + 6] = u2_4; buf[o + 7] = uy4; buf[o + 8] = 4096; buf[o + 9] = v2_4; buf[o + 10] = col; }
    }
    if (h2 > 0) {
      if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix0; buf[o + 3] = iy2; buf[o + 4] = w0; buf[o + 5] = h2; buf[o + 6] = 0; buf[o + 7] = v2_4; buf[o + 8] = ux4; buf[o + 9] = 4096; buf[o + 10] = col; }
      if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix1; buf[o + 3] = iy2; buf[o + 4] = w1; buf[o + 5] = h2; buf[o + 6] = ux4; buf[o + 7] = v2_4; buf[o + 8] = u2_4; buf[o + 9] = 4096; buf[o + 10] = col; }
      if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix2; buf[o + 3] = iy2; buf[o + 4] = w2; buf[o + 5] = h2; buf[o + 6] = u2_4; buf[o + 7] = v2_4; buf[o + 8] = 4096; buf[o + 9] = 4096; buf[o + 10] = col; }
    }
    this.cmdCount = cnt;
  }

  /** Draws an analytic SDF horizontal 3-slice pill with 1/16px-snapped shared seams (direct cmd emit, 0 Math.round!). */
  slice3H(st: SliceTex, x: number, y: number, w: number, h: number, color = 0xffffffff) {
    if (!st || st.id <= 0 || w <= 0 || h <= 0 || this.cmdCount + 3 > CMD_CAPACITY) return;
    const logH = Math.max(1, st.h - st.padT - st.padB);
    const sc = h / logH;
    const dx = x - st.padL * sc;
    const dy = y - st.padT * sc;
    const dw = w + (st.padL + st.padR) * sc;
    const dh = st.h * sc;
    const capW = Math.min(dw * 0.5, st.slice * sc);
    const uCap = Math.min(0.5, capW / (st.w * sc));
    const uc4 = (uCap * 4096 + 0.5) | 0;
    const uc2 = 4096 - uc4;
    const tx0 = dx * 16, tx1 = (dx + capW) * 16, tx2 = (dx + dw - capW) * 16, tx3 = (dx + dw) * 16;
    const ty0 = dy * 16, ty1 = (dy + dh) * 16;
    const ix0 = (tx0 >= 0 ? tx0 + 0.5 : tx0 - 0.5) | 0;
    const ix1 = (tx1 >= 0 ? tx1 + 0.5 : tx1 - 0.5) | 0;
    const ix2 = (tx2 >= 0 ? tx2 + 0.5 : tx2 - 0.5) | 0;
    const ix3 = (tx3 >= 0 ? tx3 + 0.5 : tx3 - 0.5) | 0;
    const iy0 = (ty0 >= 0 ? ty0 + 0.5 : ty0 - 0.5) | 0;
    let iyh = ((ty1 >= 0 ? ty1 + 0.5 : ty1 - 0.5) | 0) - iy0;
    if (iyh < 4) iyh = 4;
    const id = st.id;
    const col = color | 0;
    const buf = this.cmds;
    let cnt = this.cmdCount;
    if (ix1 > ix0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix0; buf[o + 3] = iy0; buf[o + 4] = ix1 - ix0; buf[o + 5] = iyh; buf[o + 6] = 0; buf[o + 7] = 0; buf[o + 8] = uc4; buf[o + 9] = 4096; buf[o + 10] = col; }
    if (ix2 > ix1) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = ix2 - ix1; buf[o + 5] = iyh; buf[o + 6] = uc4; buf[o + 7] = 0; buf[o + 8] = uc2; buf[o + 9] = 4096; buf[o + 10] = col; }
    if (ix3 > ix2) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = id; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = ix3 - ix2; buf[o + 5] = iyh; buf[o + 6] = uc2; buf[o + 7] = 0; buf[o + 8] = 4096; buf[o + 9] = 4096; buf[o + 10] = col; }
    this.cmdCount = cnt;
  }

  /** GPU bilinear anti-aliased line segment (eliminates jagged 1px staircases on charts & borders!). */
  smoothLine(x0: number, y0: number, x1: number, y1: number, width: number, color: number, additive = false) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.25 || width <= 0) return;
    if (this.skins.line <= 0) {
      this.line(x0, y0, x1, y1, width, color, additive);
      return;
    }
    // Pad normal slightly so the 1D anti-aliased falloff spans smoothly across the line edge
    const half = Math.max(1.2, width * 0.72);
    const nx = (-dy / len) * half;
    const ny = (dx / len) * half;
    this.quad4v(
      this.skins.line,
      x0 + nx, y0 + ny,
      x1 + nx, y1 + ny,
      x0 - nx, y0 - ny,
      x1 - nx, y1 - ny,
      0, 0, 1, 1,
      color,
      additive,
    );
  }

  /** Draws a smooth rounded bezel overlay mask over square images (postcards / portraits) to eliminate poking corners. */
  roundedCutout(x: number, y: number, w: number, h: number, color: number) {
    this.slice9(this.skins.frameCutout, x, y, w, h, color);
  }

  /**
   * Draws a silky rounded-square character portrait (.pp-face / .ng-char / .slot-faces / Query)
   * using pre-cropped, 4x-supersampled SDF rounded-square alpha-clipped portraits (hd_ui/roundsq_faces.png)
   * inside a crisp colored rounded frame — ZERO white corner pixels at ANY size!
   */
  /** Draws only the colored rounded frame of a roundedPortrait (paired with roundedPortraitFace for 1-draw batching!). */
  roundedPortraitFrame(x: number, y: number, w: number, h: number, borderColor: number) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iw = Math.round(w);
    const ih = Math.round(h);
    const outerR = Math.max(4, Math.round(Math.min(iw, ih) * 0.19));
    this.roundRect(ix, iy, iw, ih, outerR, borderColor);
  }

  /** Draws only the SDF rounded-square face quad of a roundedPortrait so N portraits merge into 1 single GXM draw! */
  roundedPortraitFace(charId: number, x: number, y: number, w: number, h: number, borderColor: number, tint = 0xffffffff) {
    const ix = (x >= 0 ? x + 0.5 : x - 0.5) | 0;
    const iy = (y >= 0 ? y + 0.5 : y - 0.5) | 0;
    const iw = (w >= 0 ? w + 0.5 : w - 0.5) | 0;
    const ih = (h >= 0 ? h + 0.5 : h - 0.5) | 0;
    const b = iw >= 88 ? 4 : iw >= 46 ? 3 : 2;
    const tex = bank.roundSqFacesTex;
    const ci = charId < 0 ? 0 : charId > 11 ? 11 : charId | 0;
    const inW = iw - b * 2 > 4 ? iw - b * 2 : 4;
    const inH = ih - b * 2 > 4 ? ih - b * 2 : 4;
    const tier = (inW > inH ? inW : inH) <= 58 ? 0 : 1;
    const rec = bank.roundSqFaceArr[tier][ci] ?? bank.roundSqFaceArr[1][ci];
    if (tex && rec) {
      this.quad(tex.id, ix + b, iy + b, inW, inH, rec[0] * tex.invW, rec[1] * tex.invH, (rec[0] + rec[2]) * tex.invW, (rec[1] + rec[3]) * tex.invH, tint);
      return;
    }
    bank.drawSpriteInBox('Data', 2, charId, ix + b, iy + b, inW, inH, tint);
    this.roundedCutout(ix, iy, iw, ih, borderColor);
  }

  roundedPortrait(
    charId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    borderColor: number,
    tint = 0xffffffff,
  ) {
    this.roundedPortraitFrame(x, y, w, h, borderColor);
    this.roundedPortraitFace(charId, x, y, w, h, borderColor, tint);
  }

  /** Draws ONLY the circular face quad of a circlePortrait so N portraits merge into 1 single GXM draw! */
  circlePortraitFace(charId: number, cx: number, cy: number, radius: number) {
    const r = (radius + 0.5) | 0;
    const ix = (cx >= 0 ? cx + 0.5 : cx - 0.5) | 0;
    const iy = (cy >= 0 ? cy + 0.5 : cy - 0.5) | 0;
    const ringW = r >= 24 ? 3.5 : r >= 16 ? 2.5 : r >= 10 ? 1.8 : 1.3;
    const innerR = r - ringW > 4 ? r - ringW : 4;
    const tex = bank.circleFacesTex;
    const diam = innerR * 2;
    const ci = charId < 0 ? 0 : charId > 11 ? 11 : charId | 0;
    const tier = diam <= 26 ? 0 : diam <= 50 ? 1 : 2;
    const rec = bank.circleFaceArr[tier][ci] ?? bank.circleFaceArr[1][ci];
    if (tex && rec) {
      const drawR = innerR + 0.35;
      this.quad(tex.id, ix - drawR, iy - drawR, drawR * 2, drawR * 2, rec[0] * tex.invW, rec[1] * tex.invH, (rec[0] + rec[2]) * tex.invW, (rec[1] + rec[3]) * tex.invH, 0xffffffff);
      return;
    }
    const imgHalf = Math.floor(innerR * 0.69);
    bank.drawSpriteInBox('Data', 2, charId, ix - imgHalf, iy - imgHalf, imgHalf * 2, imgHalf * 2);
  }

  /** Draws a silky true-circular portrait (.ribbon-face / .cloud-face) with colored ring & shadow (ZERO square corners!). */
  circlePortrait(charId: number, cx: number, cy: number, radius: number, ringColor: number, bgColor = 0xffffffff) {
    const r = (radius + 0.5) | 0;
    const ix = (cx >= 0 ? cx + 0.5 : cx - 0.5) | 0;
    const iy = (cy >= 0 ? cy + 0.5 : cy - 0.5) | 0;
    const ringW = r >= 24 ? 3.5 : r >= 16 ? 2.5 : r >= 10 ? 1.8 : 1.3;
    const innerR = r - ringW > 4 ? r - ringW : 4;

    this.circle(ix, iy + 1.2, r + 1.0, argb(76, 0, 0, 0));
    this.circle(ix, iy, r, ringColor);
    this.circle(ix, iy, innerR, bgColor);
    this.circlePortraitFace(charId, ix, iy, r);
  }

  /** Draws a silky true-circular speech expression portrait (.cloud-face) clipped cleanly inside the circular ring! */
  circlePortraitExpr(
    charId: number,
    expr: number,
    cx: number,
    cy: number,
    radius: number,
    ringColor: number,
    bgColor = 0xffffffff,
  ) {
    const r = (radius + 0.5) | 0;
    const ix = (cx >= 0 ? cx + 0.5 : cx - 0.5) | 0;
    const iy = (cy >= 0 ? cy + 0.5 : cy - 0.5) | 0;
    const ringW = r >= 24 ? 3.5 : r >= 16 ? 2.5 : r >= 10 ? 1.8 : 1.3;
    const innerR = r - ringW > 4 ? r - ringW : 4;

    this.circle(ix, iy + 1.5, r + 1.0, argb(72, 0, 0, 0));
    this.circle(ix, iy, r, ringColor);
    this.circle(ix, iy, innerR, bgColor);

    const tex = bank.circleExprsTex;
    const cid = charId < 0 ? 0 : charId > 11 ? 11 : charId | 0;
    const eid = expr < 0 ? 0 : expr > 7 ? 7 : expr | 0;
    const rec = bank.circleExprArr[cid * 8 + eid] ?? bank.circleExprArr[cid * 8];
    if (tex && rec) {
      const drawR = innerR + 0.35;
      this.quad(tex.id, ix - drawR, iy - drawR, drawR * 2, drawR * 2, rec[0] * tex.invW, rec[1] * tex.invH, (rec[0] + rec[2]) * tex.invW, (rec[1] + rec[3]) * tex.invH, 0xffffffff);
      return;
    }
    this.circlePortrait(charId, cx, cy, radius, ringColor, bgColor);
  }

  /** Picks the closest 1:1 pre-filtered mip tier so PS Vita hardware never suffers minification aliasing! */
  private pickVitaIconBox(name: VitaIconName, h: number): [number, number, number, number] | undefined {
    const mips = bank.vitaIconMips;
    if (mips) {
      const tier = h <= 18 ? 'sm' : h <= 21 ? 'md' : h <= 28 ? 'lg' : 'hd';
      const hit = mips[tier]?.[name];
      if (hit) return hit;
    }
    return bank.vitaIcons[name];
  }

  /** Computes drawn width of a PS Vita button icon at target height h. */
  vitaIconWidth(name: VitaIconName, h: number): number {
    const rec = this.pickVitaIconBox(name, h);
    if (!rec) return Math.round(h);
    return Math.max(8, Math.round((h * rec[2]) / Math.max(1, rec[3])));
  }

  /** Draws a silky pre-filtered 1:1 PS Vita controller button icon at integer coordinates (zero burrs!). */
  vitaIcon(name: VitaIconName, x: number, y: number, h: number, alpha = 255): number {
    const tex = bank.vitaIconTex;
    const rec = this.pickVitaIconBox(name, h);
    if (!tex || !rec) return Math.round(h);
    // When target h is within 1.5px of the pre-filtered mip's native texel height, draw exact 1:1!
    const dh = Math.abs(h - rec[3]) <= 1.5 ? rec[3] : Math.round(h);
    const dw = dh === rec[3] ? rec[2] : Math.max(8, Math.round((dh * rec[2]) / Math.max(1, rec[3])));
    const u0 = rec[0] / bank.vitaIconW;
    const v0 = rec[1] / bank.vitaIconH;
    const u1 = (rec[0] + rec[2]) / bank.vitaIconW;
    const v1 = (rec[1] + rec[3]) / bank.vitaIconH;
    this.quad(tex.id, Math.round(x), Math.round(y), dw, dh, u0, v0, u1, v1, argb(alpha, 255, 255, 255));
    return dw;
  }

  /** Draws a pre-filtered 1:1 HD top-toolbar icon (Panel/0001 frames 1..22) dead-centered at integer pixels. */
  toolbarIcon(frameIdx: number, cx: number, cy: number, color = 0xffffffff): boolean {
    const tex = bank.toolbarIconTex;
    const rec = bank.toolbarIcons[frameIdx];
    if (!tex || !rec) return false;
    const rw = rec[2];
    const rh = rec[3];
    const dx = Math.round(cx - rw * 0.5);
    const dy = Math.round(cy - rh * 0.5);
    const u0 = rec[0] * tex.invW;
    const v0 = rec[1] * tex.invH;
    const u1 = (rec[0] + rw) * tex.invW;
    const v1 = (rec[1] + rh) * tex.invH;
    this.quad(tex.id, dx, dy, rw, rh, u0, v0, u1, v1, color);
    return true;
  }

  private inlineIconHeight(name: VitaIconName, px: number): number {
    // Exact 1:1 match to MIP_TIERS in build_vita_icons.py: sm(17/15), md(20/17), lg(26/21)!
    if (WIDE_VITA_ICONS.has(name)) {
      return px <= 12 ? 15 : px <= 15 ? 17 : 21;
    }
    return px <= 12 ? 17 : px <= 15 ? 20 : 26;
  }

  measureRichText(str: string, px = 15, stroke = 1, translate = true): number {
    if (!str.includes('{')) return texts.measure(str, px, stroke, translate);
    const parts = parseRichTokens(str);
    let total = 0;
    for (let i = 0; i < parts.length; i++) {
      const pt = parts[i];
      if (pt.kind === 'text') {
        total += texts.measure(pt.text, px, stroke, translate);
      } else {
        const ih = this.inlineIconHeight(pt.icon, px);
        total += this.vitaIconWidth(pt.icon, ih) + 2;
      }
    }
    return total;
  }

  richText(str: string, x: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    if (!str.includes('{')) return this.text(str, x, y, px, color, stroke, translate);
    const parts = parseRichTokens(str);
    const alpha = (color >>> 24) & 255;
    let curX = Math.round(x);
    const textMidY = y + texts.inkMid(px, stroke);
    for (let i = 0; i < parts.length; i++) {
      const pt = parts[i];
      if (pt.kind === 'text') {
        if (pt.text) curX += this.text(pt.text, curX, y, px, color, stroke, translate);
      } else {
        const ih = this.inlineIconHeight(pt.icon, px);
        const iy = Math.round(textMidY - ih * 0.5);
        curX += this.vitaIcon(pt.icon, curX + 1, iy, ih, alpha) + 2;
      }
    }
    return curX - Math.round(x);
  }

  richTextCenter(str: string, cx: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    if (!str.includes('{')) return this.textCenter(str, cx, y, px, color, stroke, translate);
    const w = this.measureRichText(str, px, stroke, translate);
    return this.richText(str, cx - w * 0.5, y, px, color, stroke, translate);
  }

  richTextRight(str: string, rx: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    if (!str.includes('{')) return this.textRight(str, rx, y, px, color, stroke, translate);
    const w = this.measureRichText(str, px, stroke, translate);
    return this.richText(str, rx - w, y, px, color, stroke, translate);
  }

  /** Draws ONLY the 8-way halo pass of textHalo so multiple labels merge into 1 single GXM draw call! */
  textHaloPass(
    str: string,
    x: number,
    y: number,
    px: number,
    haloColor = 0xffffffff,
    align: 'left' | 'center' | 'right' = 'left',
    translate = true,
    radius = 1.15,
  ): number {
    const t = texts.get(str, px, 0, translate);
    if (!t) return 0;
    const tx = align === 'center' ? x - t.w * 0.5 : align === 'right' ? x - t.w : x;
    const d = radius * 0.78;
    this.textHandle(t.handle, tx - radius, y, haloColor);
    this.textHandle(t.handle, tx + radius, y, haloColor);
    this.textHandle(t.handle, tx, y - radius, haloColor);
    this.textHandle(t.handle, tx, y + radius, haloColor);
    this.textHandle(t.handle, tx - d, y - d, haloColor);
    this.textHandle(t.handle, tx + d, y - d, haloColor);
    this.textHandle(t.handle, tx - d, y + d, haloColor);
    this.textHandle(t.handle, tx + d, y + d, haloColor);
    return t.w;
  }

  /** Draws ONLY the foreground ink pass paired with textHaloPass so all ink labels merge into 1 draw call! */
  textFgPass(
    str: string,
    x: number,
    y: number,
    px: number,
    color: number,
    align: 'left' | 'center' | 'right' = 'left',
    translate = true,
  ): number {
    const t = texts.get(str, px, 0, translate);
    if (!t) return 0;
    const tx = align === 'center' ? x - t.w * 0.5 : align === 'right' ? x - t.w : x;
    this.textHandle(t.handle, tx, y, color);
    return t.w;
  }

  /** Draws crisp ink text with a clean 8-way halo (upstream .cal-year / .cal-day / .pp-name). */
  textHalo(
    str: string,
    x: number,
    y: number,
    px: number,
    color: number,
    haloColor = 0xffffffff,
    align: 'left' | 'center' | 'right' = 'left',
    translate = true,
    radius = 1.15,
  ): number {
    const t = texts.get(str, px, 0, translate);
    if (!t) return 0;
    const tx = align === 'center' ? x - t.w * 0.5 : align === 'right' ? x - t.w : x;
    const d = radius * 0.78;
    this.textHandle(t.handle, tx - radius, y, haloColor);
    this.textHandle(t.handle, tx + radius, y, haloColor);
    this.textHandle(t.handle, tx, y - radius, haloColor);
    this.textHandle(t.handle, tx, y + radius, haloColor);
    this.textHandle(t.handle, tx - d, y - d, haloColor);
    this.textHandle(t.handle, tx + d, y - d, haloColor);
    this.textHandle(t.handle, tx - d, y + d, haloColor);
    this.textHandle(t.handle, tx + d, y + d, haloColor);
    this.textHandle(t.handle, tx, y, color);
    return t.w;
  }

  /** Draws the analytic SDF coral-red .cloud speech bubble. */
  cloudBox(x: number, y: number, w: number, h: number) {
    this.slice9(this.skins.cloud, x, y, w, h);
  }

  /** Draws the analytic SDF sky-blue map info tooltip box. */
  infoBox(x: number, y: number, w: number, h: number) {
    this.slice9(this.skins.infoBox, x, y, w, h);
  }

  beginCollect(frameSerial: number) {
    this.frameSerial = frameSerial;
    this.cmdCount = 0;
    this.clipStack.length = 0;
  }

  submitFrame(clearColor = 0xff0b2427) {
    // M58: Trim unused text handles & upload all glyph atlases BEFORE opening SceGxm scene!
    texts.trim(this.frameSerial);
    host.prepare_frame(this.cmdCount);
    host.begin(clearColor | 0);
    host.flush(this.cmdCount);
    host.end();
  }

  rect(x: number, y: number, w: number, h: number, color: number, additive = false) {
    if (w <= 0 || h <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const tx = x * 16, ty = y * 16;
    c[o] = 1 | (additive ? 0x100 : 0);
    c[o + 1] = 0;
    c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
    c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
    c[o + 4] = (w * 16 + 0.5) | 0;
    c[o + 5] = (h * 16 + 0.5) | 0;
    c[o + 10] = color | 0;
  }

  outlineRect(x: number, y: number, w: number, h: number, thickness: number, color: number) {
    if (w <= 0 || h <= 0 || thickness <= 0) return;
    this.rect(x, y, w, thickness, color);
    this.rect(x, y + h - thickness, w, thickness, color);
    this.rect(x, y + thickness, thickness, Math.max(0, h - thickness * 2), color);
    this.rect(x + w - thickness, y + thickness, thickness, Math.max(0, h - thickness * 2), color);
  }

  circle(cx: number, cy: number, r: number, color: number, additive = false) {
    if (r <= 0.4) return;
    const tid = additive
      ? this.skins.circleAdd
      : r <= 7.5 && this.skins.circleSm > 0
        ? this.skins.circleSm
        : r <= 18 && this.skins.circleMd > 0
          ? this.skins.circleMd
          : this.circleTex;
    if (tid > 0) {
      if (this.cmdCount >= CMD_CAPACITY) return;
      // circleTex has 2.5px transparent margin around r=29.5 in 64x64 -> scale outer quad by 32/29.5 for exact visual radius r!
      const R = r * (32 / 29.5);
      const tx = (cx - R) * 16;
      const ty = (cy - R) * 16;
      const d = (R * 32 + 0.5) | 0;
      const o = this.cmdCount++ * 13;
      const c = this.cmds;
      c[o] = additive ? 0x100 : 0;
      c[o + 1] = tid;
      c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
      c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
      c[o + 4] = d;
      c[o + 5] = d;
      c[o + 6] = 0;
      c[o + 7] = 0;
      c[o + 8] = 4096;
      c[o + 9] = 4096;
      c[o + 10] = color | 0;
    } else {
      this.fillEllipse(cx, cy, r, r, color, 12, additive);
    }
  }

  /** Fast direct-buffer batch emitter for slanted rain streaks (1 JS call instead of 96x 16-arg quad4v calls!). */
  rainStreaks(
    lineTex: number,
    x0: number,
    y0: number,
    rxArr: Float32Array,
    ryArr: Float32Array,
    rlArr: Float32Array,
    nDrops: number,
    layer: number,
    sx: number,
    lenScale: number,
    nx: number,
    ny: number,
    dropCol: number,
  ) {
    if (lineTex <= 0) return;
    const c = this.cmds;
    const col = dropCol | 0;
    const nx16 = nx * 16;
    const ny16 = ny * 16;
    const sx16 = sx * 16;
    let cnt = this.cmdCount;
    for (let i = layer; i < nDrops; i += 2) {
      if (cnt >= CMD_CAPACITY) break;
      const px16 = (x0 + rxArr[i]) * 16;
      const py16 = (y0 + ryArr[i]) * 16;
      const len = rlArr[i] * lenScale;
      const qx16 = px16 + len * sx16;
      const qy16 = py16 + len * 16;
      const a0 = px16 + nx16, a1 = py16 + ny16;
      const a2 = qx16 + nx16, a3 = qy16 + ny16;
      const a4 = px16 - nx16, a5 = py16 - ny16;
      const a6 = qx16 - nx16, a7 = qy16 - ny16;
      const o = cnt++ * 13;
      c[o] = 5;
      c[o + 1] = lineTex;
      c[o + 2] = (a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0;
      c[o + 3] = (a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0;
      c[o + 4] = (a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0;
      c[o + 5] = (a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0;
      c[o + 6] = (a4 >= 0 ? a4 + 0.5 : a4 - 0.5) | 0;
      c[o + 7] = (a5 >= 0 ? a5 + 0.5 : a5 - 0.5) | 0;
      c[o + 8] = (a6 >= 0 ? a6 + 0.5 : a6 - 0.5) | 0;
      c[o + 9] = (a7 >= 0 ? a7 + 0.5 : a7 - 0.5) | 0;
      c[o + 10] = col;
      c[o + 11] = 0;
      c[o + 12] = 0x10001000;
    }
    this.cmdCount = cnt;
  }

  /** Fast direct-buffer 2-pass batch emitter for rimmed snowflakes (1 JS call instead of 288 circle/quad calls!). */
  snowFlakes(
    x0: number,
    y0: number,
    snX: Float32Array,
    snY: Float32Array,
    snR: Float32Array,
    nFlakes: number,
    rimCol: number,
    puffCol: number,
  ) {
    const tid = this.circleTex;
    if (tid <= 0) {
      for (let i = 0; i < nFlakes; i++) this.circle(x0 + snX[i] + 0.8, y0 + snY[i] + 1.0, snR[i] + 1.15, rimCol);
      for (let i = 0; i < nFlakes; i++) this.circle(x0 + snX[i], y0 + snY[i], snR[i], puffCol);
      return;
    }
    const c = this.cmds;
    const scale16 = (32 / 29.5) * 16;
    const x0Rim = (x0 + 0.8) * 16;
    const y0Rim = (y0 + 1.0) * 16;
    const x0Puf = x0 * 16;
    const y0Puf = y0 * 16;
    const rCol = rimCol | 0;
    const pCol = puffCol | 0;
    let cnt = this.cmdCount;
    for (let i = 0; i < nFlakes; i++) {
      if (cnt >= CMD_CAPACITY) break;
      const r16 = (snR[i] + 1.15) * scale16;
      const tx = x0Rim + snX[i] * 16 - r16;
      const ty = y0Rim + snY[i] * 16 - r16;
      const d = (r16 * 2 + 0.5) | 0;
      const o = cnt++ * 13;
      c[o] = 0; c[o + 1] = tid;
      c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
      c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
      c[o + 4] = d; c[o + 5] = d;
      c[o + 6] = 0; c[o + 7] = 0; c[o + 8] = 4096; c[o + 9] = 4096;
      c[o + 10] = rCol;
    }
    for (let i = 0; i < nFlakes; i++) {
      if (cnt >= CMD_CAPACITY) break;
      const r16 = snR[i] * scale16;
      const tx = x0Puf + snX[i] * 16 - r16;
      const ty = y0Puf + snY[i] * 16 - r16;
      const d = (r16 * 2 + 0.5) | 0;
      const o = cnt++ * 13;
      c[o] = 0; c[o + 1] = tid;
      c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
      c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
      c[o + 4] = d; c[o + 5] = d;
      c[o + 6] = 0; c[o + 7] = 0; c[o + 8] = 4096; c[o + 9] = 4096;
      c[o + 10] = pCol;
    }
    this.cmdCount = cnt;
  }

  /** UV-clipped axis-aligned quad strictly bounded to [cx0..cx1, cy0..cy1] (ZERO stencil clip, ZERO HUD overdraw!). */
  quadClipped(
    tex: number,
    x: number,
    y: number,
    w: number,
    h: number,
    cx0: number,
    cy0: number,
    cx1: number,
    cy1: number,
    color = 0xffffffff,
    additive = false,
  ) {
    if (tex <= 0 || w <= 0 || h <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const x1 = x + w;
    const y1 = y + h;
    if (x1 <= cx0 || x >= cx1 || y1 <= cy0 || y >= cy1) return;
    const dx0 = x < cx0 ? cx0 : x;
    const dy0 = y < cy0 ? cy0 : y;
    const dx1 = x1 > cx1 ? cx1 : x1;
    const dy1 = y1 > cy1 ? cy1 : y1;
    const invW = 4096 / w;
    const invH = 4096 / h;
    const u0 = ((dx0 - x) * invW + 0.5) | 0;
    const v0 = ((dy0 - y) * invH + 0.5) | 0;
    const u1 = ((dx1 - x) * invW + 0.5) | 0;
    const v1 = ((dy1 - y) * invH + 0.5) | 0;
    const tx = dx0 * 16;
    const ty = dy0 * 16;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    c[o] = additive ? 0x100 : 0;
    c[o + 1] = tex;
    c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
    c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
    c[o + 4] = ((dx1 - dx0) * 16 + 0.5) | 0;
    c[o + 5] = ((dy1 - dy0) * 16 + 0.5) | 0;
    c[o + 6] = u0;
    c[o + 7] = v0;
    c[o + 8] = u1;
    c[o + 9] = v1;
    c[o + 10] = color | 0;
  }

  /**
   * Direct-buffer 24-bucket additive firework dot emitter (8 colors x 3 alpha tiers).
   * Collapses 400-550 unbatched per-particle GXM draws into <= 16-24 contiguous batches!
   */
  fireworkBuckets(
    qx: number,
    qy: number,
    z: number,
    fwX: Float32Array,
    fwY: Float32Array,
    fwSize: Float32Array,
    fwAge: Float32Array,
    fwKind: Uint8Array,
    bucketHead: Int16Array,
    bucketNext: Int16Array,
    bucketColors: Int32Array,
    vx0: number,
    vy0: number,
    vx1: number,
    vy1: number,
  ) {
    const tex = this.skins.glowAdd;
    if (tex <= 0) return;
    const c = this.cmds;
    let cnt = this.cmdCount;
    const z16 = z * 16;
    const qx16 = qx * 16;
    const qy16 = qy * 16;
    const radScale16 = 1.85 * z16;
    const limX0 = (vx0 - 24) * 16;
    const limY0 = (vy0 - 24) * 16;
    const limX1 = (vx1 + 24) * 16;
    const limY1 = (vy1 + 24) * 16;
    for (let b = 0; b < 24; b++) {
      let i = bucketHead[b];
      if (i < 0) continue;
      const col = bucketColors[b];
      while (i >= 0) {
        if (cnt >= CMD_CAPACITY) break;
        const px16 = qx16 + fwX[i] * z16;
        const py16 = qy16 + fwY[i] * z16;
        if (px16 >= limX0 && px16 <= limX1 && py16 >= limY0 && py16 <= limY1) {
          let r16 = fwSize[i] * radScale16;
          if (fwKind[i] === 0) {
            const age = fwAge[i];
            if (age < 0.12) r16 *= 1.5 - age * (0.5 / 0.12);
          }
          const tx = px16 - r16;
          const ty = py16 - r16;
          const d = (r16 * 2 + 0.5) | 0;
          const o = cnt++ * 13;
          c[o] = 0x100;
          c[o + 1] = tex;
          c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
          c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
          c[o + 4] = d;
          c[o + 5] = d;
          c[o + 6] = 0;
          c[o + 7] = 0;
          c[o + 8] = 4096;
          c[o + 9] = 4096;
          c[o + 10] = col;
        }
        i = bucketNext[i];
      }
    }
    this.cmdCount = cnt;
  }

  /**
   * Solid character-color indicator dot placed neatly after a character's name.
   * Adds a hairline contrast ring so both light colors (Salonbus/Tangtang) on light/gold tabs
   * and dark colors (Ninja/John) on dark navy cards stay razor-clear.
   */
  charDot(cx: number, cy: number, colorHex: number, r = 4.6, onLight = false) {
    if (onLight) {
      this.circle(cx, cy, r + 1.15, argb(140, 32, 26, 36));
    } else {
      this.circle(cx, cy + 0.7, r + 1.35, argb(110, 0, 0, 0));
      this.circle(cx, cy, r + 1.15, argb(235, 255, 255, 255));
    }
    this.circle(cx, cy, r, rgb(colorHex, 255));
  }

  /** Silky single-quad radial halo (zero 3-ring banding, 1 single GXM draw call!). */
  softGlowCircle(cx: number, cy: number, r: number, rgbHex = 0xffffff, maxAlpha = 185, additive = false) {
    if (additive && this.skins.glowAdd > 0) {
      this.quad(this.skins.glowAdd, cx - r, cy - r, r * 2, r * 2, 0, 0, 1, 1, rgb(rgbHex, maxAlpha), true);
      return;
    }
    if (!additive && this.skins.softGlow > 0) {
      this.quad(this.skins.softGlow, cx - r, cy - r, r * 2, r * 2, 0, 0, 1, 1, rgb(rgbHex, Math.round(maxAlpha * 0.88)), false);
      return;
    }
    this.circle(cx, cy, r, rgb(rgbHex, Math.round(maxAlpha * 0.22)), false);
    this.circle(cx, cy, r * 0.82, rgb(rgbHex, Math.round(maxAlpha * 0.34)), false);
    this.circle(cx, cy, r * 0.64, rgb(rgbHex, Math.round(maxAlpha * 0.44)), false);
  }

  /**
   * Exact upstream CSS radial-masked 16-ray rotating starburst (.cfx-rays / .sm-rays) in ONE GPU quad4v draw call!
   * Fades smoothly from center to transparent outer tips (zero hard scissor-cut ends, zero corner clipping).
   */
  sunburstRays(cx: number, cy: number, radius: number, rotRad: number, rgbHex = 0xffe878, maxAlpha = 136) {
    const tid = this.skins.sunburst;
    if (tid <= 0 || radius <= 2 || maxAlpha <= 2) return;
    const c = Math.cos(rotRad) * radius;
    const s = Math.sin(rotRad) * radius;
    // Rotate square [-r, +r]^2 around (cx, cy): TL=(-r,-r), TR=(+r,-r), BL=(-r,+r), BR=(+r,+r)
    this.quad4v(
      tid,
      cx - c + s, cy - s - c,
      cx + c + s, cy + s - c,
      cx - c - s, cy - s + c,
      cx + c - s, cy + s + c,
      0, 0, 1, 1,
      rgb(rgbHex, maxAlpha),
      false,
    );
  }

  gradRectV(x: number, y: number, w: number, h: number, topCol: number, botCol: number, _bands = 10, additive = false) {
    if (w <= 0 || h <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const tx = x * 16, ty = y * 16;
    c[o] = 7 | (additive ? 0x100 : 0);
    c[o + 1] = 0;
    c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
    c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
    c[o + 4] = (w * 16 + 0.5) | 0;
    c[o + 5] = (h * 16 + 0.5) | 0;
    c[o + 10] = topCol | 0;
    c[o + 11] = botCol | 0;
  }

  gradRectH(x: number, y: number, w: number, h: number, leftCol: number, rightCol: number, bands = 16) {
    if (w <= 0 || h <= 0) return;
    const n = Math.max(2, Math.min(32, bands));
    const sw = w / n;
    const a0 = (leftCol >>> 24) & 255, r0 = (leftCol >>> 16) & 255, g0 = (leftCol >>> 8) & 255, b0 = leftCol & 255;
    const a1 = (rightCol >>> 24) & 255, r1 = (rightCol >>> 16) & 255, g1 = (rightCol >>> 8) & 255, b1 = rightCol & 255;
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n;
      const col = argb(Math.round(a0 + (a1 - a0) * k), Math.round(r0 + (r1 - r0) * k), Math.round(g0 + (g1 - g0) * k), Math.round(b0 + (b1 - b0) * k));
      this.rect(x + i * sw, y, sw + 0.75, h, col);
    }
  }

  roundRect(x: number, y: number, w: number, h: number, r: number, color: number) {
    if (w <= 0 || h <= 0) return;

    // 1. Full capsule / pill (r >= h * 0.44): 2x supersampled SDF 3-slice whitePill (silky symmetric caps, 1 draw!)
    if (r >= h * 0.44 && w >= h && this.skins.whitePill?.id > 0) {
      this.slice3H(this.skins.whitePill, x, y, w, h, color);
      return;
    }

    const rad = Math.min(r, w * 0.5, h * 0.5);
    if (rad < 1.2) {
      this.rect(x, y, w, h, color);
      return;
    }

    // 2. General rounded rectangle: mip-matched analytic SDF 9-slice (64x64 whiteRoundBoxSm for r<=12, 128x128 whiteRoundBox for r>12)!
    // Identical pad=rad*(4/24) & exact UVs u1=896, u2=3200 in 0..4096! Zero Math.round, zero minification aliasing!
    const boxId = rad <= 12 && this.skins.whiteRoundBoxSm > 0 ? this.skins.whiteRoundBoxSm : this.skins.whiteRoundBox;
    if (boxId > 0 && this.cmdCount + 9 <= CMD_CAPACITY) {
      const pad = rad * (4 / 24);
      const tx0 = (x - pad) * 16, tx1 = (x + rad) * 16, tx2 = (x + w - rad) * 16, tx3 = (x + w + pad) * 16;
      const ty0 = (y - pad) * 16, ty1 = (y + rad) * 16, ty2 = (y + h - rad) * 16, ty3 = (y + h + pad) * 16;
      const ix0 = (tx0 >= 0 ? tx0 + 0.5 : tx0 - 0.5) | 0;
      const ix1 = (tx1 >= 0 ? tx1 + 0.5 : tx1 - 0.5) | 0;
      const ix2 = (tx2 >= 0 ? tx2 + 0.5 : tx2 - 0.5) | 0;
      const ix3 = (tx3 >= 0 ? tx3 + 0.5 : tx3 - 0.5) | 0;
      const iy0 = (ty0 >= 0 ? ty0 + 0.5 : ty0 - 0.5) | 0;
      const iy1 = (ty1 >= 0 ? ty1 + 0.5 : ty1 - 0.5) | 0;
      const iy2 = (ty2 >= 0 ? ty2 + 0.5 : ty2 - 0.5) | 0;
      const iy3 = (ty3 >= 0 ? ty3 + 0.5 : ty3 - 0.5) | 0;
      const w0 = ix1 - ix0, w1 = ix2 - ix1, w2 = ix3 - ix2;
      const h0 = iy1 - iy0, h1 = iy2 - iy1, h2 = iy3 - iy2;
      const col = color | 0;
      const buf = this.cmds;
      let cnt = this.cmdCount;
      if (h0 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy0; buf[o + 4] = w0; buf[o + 5] = h0; buf[o + 6] = 0; buf[o + 7] = 0; buf[o + 8] = 896; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = w1; buf[o + 5] = h0; buf[o + 6] = 896; buf[o + 7] = 0; buf[o + 8] = 3200; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = w2; buf[o + 5] = h0; buf[o + 6] = 3200; buf[o + 7] = 0; buf[o + 8] = 4096; buf[o + 9] = 896; buf[o + 10] = col; }
      }
      if (h1 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy1; buf[o + 4] = w0; buf[o + 5] = h1; buf[o + 6] = 0; buf[o + 7] = 896; buf[o + 8] = 896; buf[o + 9] = 3200; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy1; buf[o + 4] = w1; buf[o + 5] = h1; buf[o + 6] = 896; buf[o + 7] = 896; buf[o + 8] = 3200; buf[o + 9] = 3200; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy1; buf[o + 4] = w2; buf[o + 5] = h1; buf[o + 6] = 3200; buf[o + 7] = 896; buf[o + 8] = 4096; buf[o + 9] = 3200; buf[o + 10] = col; }
      }
      if (h2 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy2; buf[o + 4] = w0; buf[o + 5] = h2; buf[o + 6] = 0; buf[o + 7] = 3200; buf[o + 8] = 896; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy2; buf[o + 4] = w1; buf[o + 5] = h2; buf[o + 6] = 896; buf[o + 7] = 3200; buf[o + 8] = 3200; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy2; buf[o + 4] = w2; buf[o + 5] = h2; buf[o + 6] = 3200; buf[o + 7] = 3200; buf[o + 8] = 4096; buf[o + 9] = 4096; buf[o + 10] = col; }
      }
      this.cmdCount = cnt;
      return;
    }

    this.rect(x, y, w, h, color);
  }

  /**
   * Draws a rounded rectangle whose left or right side is razor-flat (flush against an edge or neighbor panel),
   * while the opposite side keeps silky analytic SDF rounded corners — ZERO overlap seams & ZERO edge bleed!
   */
  roundRectSide(x: number, y: number, w: number, h: number, r: number, flat: 'left' | 'right', color: number) {
    if (w <= 0 || h <= 0) return;
    const rad = Math.min(r, w, h * 0.5);
    if (rad < 1.2) {
      this.rect(x, y, w, h, color);
      return;
    }
    const boxId = rad <= 12 && this.skins.whiteRoundBoxSm > 0 ? this.skins.whiteRoundBoxSm : this.skins.whiteRoundBox;
    if (boxId > 0 && this.cmdCount + 6 <= CMD_CAPACITY) {
      const pad = rad * (4 / 24);
      const ix0 = flat === 'left' ? q16i(x * 16) : q16i((x - pad) * 16);
      const ix1 = flat === 'left' ? ix0 : q16i((x + rad) * 16);
      const ix3 = flat === 'right' ? q16i((x + w) * 16) : q16i((x + w + pad) * 16);
      const ix2 = flat === 'right' ? ix3 : q16i((x + w - rad) * 16);
      const iy0 = q16i((y - pad) * 16);
      const iy1 = q16i((y + rad) * 16);
      const iy2 = q16i((y + h - rad) * 16);
      const iy3 = q16i((y + h + pad) * 16);
      const w0 = ix1 - ix0, w1 = ix2 - ix1, w2 = ix3 - ix2;
      const h0 = iy1 - iy0, h1 = iy2 - iy1, h2 = iy3 - iy2;
      const col = color | 0;
      const buf = this.cmds;
      let cnt = this.cmdCount;
      if (h0 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy0; buf[o + 4] = w0; buf[o + 5] = h0; buf[o + 6] = 0; buf[o + 7] = 0; buf[o + 8] = 896; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = w1; buf[o + 5] = h0; buf[o + 6] = 896; buf[o + 7] = 0; buf[o + 8] = 3200; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = w2; buf[o + 5] = h0; buf[o + 6] = 3200; buf[o + 7] = 0; buf[o + 8] = 4096; buf[o + 9] = 896; buf[o + 10] = col; }
      }
      if (h1 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy1; buf[o + 4] = w0; buf[o + 5] = h1; buf[o + 6] = 0; buf[o + 7] = 896; buf[o + 8] = 896; buf[o + 9] = 3200; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy1; buf[o + 4] = w1; buf[o + 5] = h1; buf[o + 6] = 896; buf[o + 7] = 896; buf[o + 8] = 3200; buf[o + 9] = 3200; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy1; buf[o + 4] = w2; buf[o + 5] = h1; buf[o + 6] = 3200; buf[o + 7] = 896; buf[o + 8] = 4096; buf[o + 9] = 3200; buf[o + 10] = col; }
      }
      if (h2 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix0; buf[o + 3] = iy2; buf[o + 4] = w0; buf[o + 5] = h2; buf[o + 6] = 0; buf[o + 7] = 3200; buf[o + 8] = 896; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy2; buf[o + 4] = w1; buf[o + 5] = h2; buf[o + 6] = 896; buf[o + 7] = 3200; buf[o + 8] = 3200; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy2; buf[o + 4] = w2; buf[o + 5] = h2; buf[o + 6] = 3200; buf[o + 7] = 3200; buf[o + 8] = 4096; buf[o + 9] = 4096; buf[o + 10] = col; }
      }
      this.cmdCount = cnt;
      return;
    }
    this.rect(x, y, w, h, color);
  }

  /**
   * Draws a rounded rectangle whose top-left corner is razor-square down to `flatLeftH` px so a flush
   * left-attached tab/ear (e.g. `.rt-rank-tog`) mates cleanly along `x` with ZERO corner wedge gap
   * and ZERO semi-transparent AA feather overlap, while the other 3 corners keep silky SDF rounding!
   */
  roundRectTopLeftFlat(x: number, y: number, w: number, h: number, r: number, flatLeftH: number, color: number) {
    if (w <= 0 || h <= 0) return;
    const rad = Math.min(r, w * 0.5, h * 0.5);
    if (rad < 1.2) {
      this.rect(x, y, w, h, color);
      return;
    }
    const boxId = rad <= 12 && this.skins.whiteRoundBoxSm > 0 ? this.skins.whiteRoundBoxSm : this.skins.whiteRoundBox;
    if (boxId > 0 && this.cmdCount + 10 <= CMD_CAPACITY) {
      const pad = rad * (4 / 24);
      const ixLFlat = q16i(x * 16);
      const ixLAA = q16i((x - pad) * 16);
      const ix1 = q16i((x + rad) * 16);
      const ix2 = q16i((x + w - rad) * 16);
      const ix3 = q16i((x + w + pad) * 16);
      const iy0 = q16i((y - pad) * 16);
      const iy1 = q16i((y + rad) * 16);
      const iySplit = q16i((y + Math.max(rad, Math.min(h - rad, flatLeftH))) * 16);
      const iy2 = q16i((y + h - rad) * 16);
      const iy3 = q16i((y + h + pad) * 16);
      const w0Flat = ix1 - ixLFlat;
      const w0AA = ix1 - ixLAA;
      const w1 = ix2 - ix1;
      const w2 = ix3 - ix2;
      const h0 = iy1 - iy0;
      const h1a = iySplit - iy1;
      const h1b = iy2 - iySplit;
      const h1All = iy2 - iy1;
      const h2 = iy3 - iy2;
      const col = color | 0;
      const buf = this.cmds;
      let cnt = this.cmdCount;
      // Top row: top-left uses flat left edge (ixLFlat) + top-middle AA UV (896..3200, 0..896)
      if (h0 > 0) {
        if (w0Flat > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ixLFlat; buf[o + 3] = iy0; buf[o + 4] = w0Flat; buf[o + 5] = h0; buf[o + 6] = 896; buf[o + 7] = 0; buf[o + 8] = 3200; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = w1; buf[o + 5] = h0; buf[o + 6] = 896; buf[o + 7] = 0; buf[o + 8] = 3200; buf[o + 9] = 896; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = w2; buf[o + 5] = h0; buf[o + 6] = 3200; buf[o + 7] = 0; buf[o + 8] = 4096; buf[o + 9] = 896; buf[o + 10] = col; }
      }
      // Middle row: left column split at iySplit (solid razor-flat behind ear, silky AA left edge below ear!)
      if (h1a > 0 && w0Flat > 0) {
        const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ixLFlat; buf[o + 3] = iy1; buf[o + 4] = w0Flat; buf[o + 5] = h1a; buf[o + 6] = 896; buf[o + 7] = 896; buf[o + 8] = 3200; buf[o + 9] = 3200; buf[o + 10] = col;
      }
      if (h1b > 0 && w0AA > 0) {
        const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ixLAA; buf[o + 3] = iySplit; buf[o + 4] = w0AA; buf[o + 5] = h1b; buf[o + 6] = 0; buf[o + 7] = 896; buf[o + 8] = 896; buf[o + 9] = 3200; buf[o + 10] = col;
      }
      if (h1All > 0) {
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy1; buf[o + 4] = w1; buf[o + 5] = h1All; buf[o + 6] = 896; buf[o + 7] = 896; buf[o + 8] = 3200; buf[o + 9] = 3200; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy1; buf[o + 4] = w2; buf[o + 5] = h1All; buf[o + 6] = 3200; buf[o + 7] = 896; buf[o + 8] = 4096; buf[o + 9] = 3200; buf[o + 10] = col; }
      }
      // Bottom row: standard silky AA bottom-left & bottom-right rounded corners
      if (h2 > 0) {
        if (w0AA > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ixLAA; buf[o + 3] = iy2; buf[o + 4] = w0AA; buf[o + 5] = h2; buf[o + 6] = 0; buf[o + 7] = 3200; buf[o + 8] = 896; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix1; buf[o + 3] = iy2; buf[o + 4] = w1; buf[o + 5] = h2; buf[o + 6] = 896; buf[o + 7] = 3200; buf[o + 8] = 3200; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = boxId; buf[o + 2] = ix2; buf[o + 3] = iy2; buf[o + 4] = w2; buf[o + 5] = h2; buf[o + 6] = 3200; buf[o + 7] = 3200; buf[o + 8] = 4096; buf[o + 9] = 4096; buf[o + 10] = col; }
      }
      this.cmdCount = cnt;
      return;
    }
    this.rect(x, y, w, h, color);
  }

  /**
   * Draws an analytic 2x-supersampled hollow SDF rounded rectangle border (8 perimeter quads, 1 texture bind!).
   * Zero polygonal chords, zero joint bright-knots, zero notches across all 295 UI borders & buttons!
   */
  strokeRoundRect(x: number, y: number, w: number, h: number, r: number, thickness: number, color: number) {
    if (w <= 0 || h <= 0 || thickness <= 0) return;
    const rad = Math.min(Math.max(0, r), w * 0.5, h * 0.5);
    if (rad < 2) {
      this.outlineRect(x, y, w, h, thickness, color);
      return;
    }
    const ringId = this.skins.roundRingAtlas;
    if (ringId > 0 && this.cmdCount + 8 <= CMD_CAPACITY) {
      // Pick closest geometric thickness/radius tier from 8-cell 512x64 atlas (R=19, pad=9, slice=28)
      const ratio = thickness / rad;
      const ti =
        ratio <= 0.068 ? 0 :
        ratio <= 0.099 ? 1 :
        ratio <= 0.133 ? 2 :
        ratio <= 0.178 ? 3 :
        ratio <= 0.237 ? 4 :
        ratio <= 0.323 ? 5 :
        ratio <= 0.457 ? 6 : 7;
      const u0 = ti * 512;
      const u1 = u0 + 224;
      const u2 = u0 + 288;
      const u3 = u0 + 512;
      const pad = rad * (9 / 19);
      const tx0 = (x - pad) * 16, tx1 = (x + rad) * 16, tx2 = (x + w - rad) * 16, tx3 = (x + w + pad) * 16;
      const ty0 = (y - pad) * 16, ty1 = (y + rad) * 16, ty2 = (y + h - rad) * 16, ty3 = (y + h + pad) * 16;
      const ix0 = (tx0 >= 0 ? tx0 + 0.5 : tx0 - 0.5) | 0;
      const ix1 = (tx1 >= 0 ? tx1 + 0.5 : tx1 - 0.5) | 0;
      const ix2 = (tx2 >= 0 ? tx2 + 0.5 : tx2 - 0.5) | 0;
      const ix3 = (tx3 >= 0 ? tx3 + 0.5 : tx3 - 0.5) | 0;
      const iy0 = (ty0 >= 0 ? ty0 + 0.5 : ty0 - 0.5) | 0;
      const iy1 = (ty1 >= 0 ? ty1 + 0.5 : ty1 - 0.5) | 0;
      const iy2 = (ty2 >= 0 ? ty2 + 0.5 : ty2 - 0.5) | 0;
      const iy3 = (ty3 >= 0 ? ty3 + 0.5 : ty3 - 0.5) | 0;
      const w0 = ix1 - ix0, w1 = ix2 - ix1, w2 = ix3 - ix2;
      const h0 = iy1 - iy0, h1 = iy2 - iy1, h2 = iy3 - iy2;
      const col = color | 0;
      const buf = this.cmds;
      let cnt = this.cmdCount;
      if (h0 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix0; buf[o + 3] = iy0; buf[o + 4] = w0; buf[o + 5] = h0; buf[o + 6] = u0; buf[o + 7] = 0; buf[o + 8] = u1; buf[o + 9] = 1792; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix1; buf[o + 3] = iy0; buf[o + 4] = w1; buf[o + 5] = h0; buf[o + 6] = u1; buf[o + 7] = 0; buf[o + 8] = u2; buf[o + 9] = 1792; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix2; buf[o + 3] = iy0; buf[o + 4] = w2; buf[o + 5] = h0; buf[o + 6] = u2; buf[o + 7] = 0; buf[o + 8] = u3; buf[o + 9] = 1792; buf[o + 10] = col; }
      }
      if (h1 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix0; buf[o + 3] = iy1; buf[o + 4] = w0; buf[o + 5] = h1; buf[o + 6] = u0; buf[o + 7] = 1792; buf[o + 8] = u1; buf[o + 9] = 2304; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix2; buf[o + 3] = iy1; buf[o + 4] = w2; buf[o + 5] = h1; buf[o + 6] = u2; buf[o + 7] = 1792; buf[o + 8] = u3; buf[o + 9] = 2304; buf[o + 10] = col; }
      }
      if (h2 > 0) {
        if (w0 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix0; buf[o + 3] = iy2; buf[o + 4] = w0; buf[o + 5] = h2; buf[o + 6] = u0; buf[o + 7] = 2304; buf[o + 8] = u1; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w1 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix1; buf[o + 3] = iy2; buf[o + 4] = w1; buf[o + 5] = h2; buf[o + 6] = u1; buf[o + 7] = 2304; buf[o + 8] = u2; buf[o + 9] = 4096; buf[o + 10] = col; }
        if (w2 > 0) { const o = cnt++ * 13; buf[o] = 0; buf[o + 1] = ringId; buf[o + 2] = ix2; buf[o + 3] = iy2; buf[o + 4] = w2; buf[o + 5] = h2; buf[o + 6] = u2; buf[o + 7] = 2304; buf[o + 8] = u3; buf[o + 9] = 4096; buf[o + 10] = col; }
      }
      this.cmdCount = cnt;
      return;
    }
    const lineTex = this.skins.line;
    if (lineTex <= 0) {
      this.outlineRect(x, y, w, h, thickness, color);
      return;
    }
    const segs = rad <= 8 ? 5 : 8;
    if (this.cmdCount + 4 + segs * 4 > CMD_CAPACITY) return;
    const half = Math.max(1.2, thickness * 0.72);
    const x0 = x + rad;
    const x1 = x + w - rad;
    const y0 = y + rad;
    const y1 = y + h - rad;
    const col = color | 0;
    const buf = this.cmds;
    let cnt = this.cmdCount;

    // 4 straight edges (axis-aligned normals -> zero Math.hypot!)
    if (x1 > x0) {
      const ix0 = (x0 * 16 + 0.5) | 0;
      const ix1 = (x1 * 16 + 0.5) | 0;
      const yt0 = ((y - half) * 16 + 0.5) | 0;
      const yt1 = ((y + half) * 16 + 0.5) | 0;
      const yb0 = ((y + h - half) * 16 + 0.5) | 0;
      const yb1 = ((y + h + half) * 16 + 0.5) | 0;
      let o = cnt++ * 13;
      buf[o] = 5; buf[o + 1] = lineTex; buf[o + 2] = ix0; buf[o + 3] = yt1; buf[o + 4] = ix1; buf[o + 5] = yt1; buf[o + 6] = ix0; buf[o + 7] = yt0; buf[o + 8] = ix1; buf[o + 9] = yt0; buf[o + 10] = col; buf[o + 11] = 0; buf[o + 12] = 0x10001000;
      o = cnt++ * 13;
      buf[o] = 5; buf[o + 1] = lineTex; buf[o + 2] = ix0; buf[o + 3] = yb1; buf[o + 4] = ix1; buf[o + 5] = yb1; buf[o + 6] = ix0; buf[o + 7] = yb0; buf[o + 8] = ix1; buf[o + 9] = yb0; buf[o + 10] = col; buf[o + 11] = 0; buf[o + 12] = 0x10001000;
    }
    if (y1 > y0) {
      const iy0 = (y0 * 16 + 0.5) | 0;
      const iy1 = (y1 * 16 + 0.5) | 0;
      const xl0 = ((x - half) * 16 + 0.5) | 0;
      const xl1 = ((x + half) * 16 + 0.5) | 0;
      const xr0 = ((x + w - half) * 16 + 0.5) | 0;
      const xr1 = ((x + w + half) * 16 + 0.5) | 0;
      let o = cnt++ * 13;
      buf[o] = 5; buf[o + 1] = lineTex; buf[o + 2] = xl0; buf[o + 3] = iy0; buf[o + 4] = xl0; buf[o + 5] = iy1; buf[o + 6] = xl1; buf[o + 7] = iy0; buf[o + 8] = xl1; buf[o + 9] = iy1; buf[o + 10] = col; buf[o + 11] = 0; buf[o + 12] = 0x10001000;
      o = cnt++ * 13;
      buf[o] = 5; buf[o + 1] = lineTex; buf[o + 2] = xr0; buf[o + 3] = iy0; buf[o + 4] = xr0; buf[o + 5] = iy1; buf[o + 6] = xr1; buf[o + 7] = iy0; buf[o + 8] = xr1; buf[o + 9] = iy1; buf[o + 10] = col; buf[o + 11] = 0; buf[o + 12] = 0x10001000;
    }

    // 4 smooth circular corners from precomputed LUT (0 Math.cos/sin, 0 Math.hypot!)
    const lut = segs === 5 ? CORNER_ARC_5 : CORNER_ARC_8;
    let p = 0;
    for (let c = 0; c < 4; c++) {
      const cx = (c === 0 || c === 3) ? x0 : x1;
      const cy = (c === 0 || c === 1) ? y0 : y1;
      for (let i = 0; i < segs; i++) {
        const ax = cx + lut[p++] * rad;
        const ay = cy + lut[p++] * rad;
        const bx = cx + lut[p++] * rad;
        const by = cy + lut[p++] * rad;
        const nx = lut[p++] * half;
        const ny = lut[p++] * half;
        const q0 = (ax + nx) * 16, q1 = (ay + ny) * 16;
        const q2 = (bx + nx) * 16, q3 = (by + ny) * 16;
        const q4 = (ax - nx) * 16, q5 = (ay - ny) * 16;
        const q6 = (bx - nx) * 16, q7 = (by - ny) * 16;
        const o = cnt++ * 13;
        buf[o] = 5; buf[o + 1] = lineTex;
        buf[o + 2] = (q0 >= 0 ? q0 + 0.5 : q0 - 0.5) | 0;
        buf[o + 3] = (q1 >= 0 ? q1 + 0.5 : q1 - 0.5) | 0;
        buf[o + 4] = (q2 >= 0 ? q2 + 0.5 : q2 - 0.5) | 0;
        buf[o + 5] = (q3 >= 0 ? q3 + 0.5 : q3 - 0.5) | 0;
        buf[o + 6] = (q4 >= 0 ? q4 + 0.5 : q4 - 0.5) | 0;
        buf[o + 7] = (q5 >= 0 ? q5 + 0.5 : q5 - 0.5) | 0;
        buf[o + 8] = (q6 >= 0 ? q6 + 0.5 : q6 - 0.5) | 0;
        buf[o + 9] = (q7 >= 0 ? q7 + 0.5 : q7 - 0.5) | 0;
        buf[o + 10] = col; buf[o + 11] = 0; buf[o + 12] = 0x10001000;
      }
    }
    this.cmdCount = cnt;
  }

  roundRectGradV(x: number, y: number, w: number, h: number, r: number, topCol: number, botCol: number, midCol?: number) {
    const ix0 = Math.round(x);
    const iy0 = Math.round(y);
    const ix3 = Math.round(x + w);
    const iy3 = Math.round(y + h);
    const iw = ix3 - ix0;
    const ih = iy3 - iy0;
    if (iw <= 0 || ih <= 0) return;

    const rad = Math.min(Math.round(r), Math.floor(iw * 0.5), Math.floor(ih * 0.5));
    if (rad <= 1 || this.circleTex <= 0) {
      if (midCol === undefined) {
        this.gradRectV(ix0, iy0, iw, ih, topCol, botCol, 12);
      } else {
        const mh = Math.round(ih * 0.55);
        this.gradRectV(ix0, iy0, iw, mh, topCol, midCol, 7);
        this.gradRectV(ix0, iy0 + mh, iw, ih - mh, midCol, botCol, 6);
      }
      return;
    }

    const ct =
      rad <= 7.5 && this.skins.circleSm > 0
        ? this.skins.circleSm
        : rad <= 18 && this.skins.circleMd > 0
          ? this.skins.circleMd
          : this.circleTex;
    const x0 = q16f(ix0 - rad * (5 / 59));
    const x1 = ix0 + rad;
    const x2 = ix3 - rad;
    const x3 = q16f(ix3 + rad * (5 / 59));
    const y0 = q16f(iy0 - rad * (5 / 59));
    const y1 = iy0 + rad;
    const y2 = iy3 - rad;
    const y3 = q16f(iy3 + rad * (5 / 59));
    const invIh = 1 / Math.max(1, ih);

    // Seamless vertical gradient across rounded corners (zero closures, minimal batch slices!)
    const cSlices = rad >= 16 ? 3 : rad >= 8 ? 2 : 1;
    for (let s = 0; s < cSlices; s++) {
      const f0 = s / cSlices;
      const f1 = (s + 1) / cSlices;
      const tyA = y0 + (y1 - y0) * f0;
      const tyB = y0 + (y1 - y0) * f1;
      const tt = ((tyA + tyB) * 0.5 - iy0) * invIh;
      const tCol = sampleGradV(tt < 0 ? 0 : tt > 1 ? 1 : tt, topCol, botCol, midCol);
      this.quad(ct, x0, tyA, x1 - x0, tyB - tyA, 0, f0 * 0.5, 0.5, f1 * 0.5, tCol);
      this.quad(ct, x2, tyA, x3 - x2, tyB - tyA, 0.5, f0 * 0.5, 1, f1 * 0.5, tCol);
      const byA = y2 + (y3 - y2) * f0;
      const byB = y2 + (y3 - y2) * f1;
      const bt = ((byA + byB) * 0.5 - iy0) * invIh;
      const bCol = sampleGradV(bt < 0 ? 0 : bt > 1 ? 1 : bt, topCol, botCol, midCol);
      this.quad(ct, x0, byA, x1 - x0, byB - byA, 0, 0.5 + f0 * 0.5, 0.5, 0.5 + f1 * 0.5, bCol);
      this.quad(ct, x2, byA, x3 - x2, byB - byA, 0.5, 0.5 + f0 * 0.5, 1, 0.5 + f1 * 0.5, bCol);
    }

    // Top & bottom center strips snapped to exact shared [x1..x2], [iy0..y1], [y2..iy3]
    const innerW = x2 - x1;
    if (innerW > 0) {
      const tEnd = rad * invIh;
      this.gradRectV(x1, iy0, innerW, rad, topCol, sampleGradV(tEnd, topCol, botCol, midCol));
      const bStart = 1 - rad * invIh;
      this.gradRectV(x1, y2, innerW, rad, sampleGradV(bStart, topCol, botCol, midCol), botCol);
    }
    // Middle body gradient snapped to exact shared [y1..y2] (1 or 2 hardware Gouraud quads!)
    const innerH = y2 - y1;
    if (innerH > 0) {
      const t1 = (y1 - iy0) * invIh;
      const t2 = (y2 - iy0) * invIh;
      const c1 = sampleGradV(t1, topCol, botCol, midCol);
      const c2 = sampleGradV(t2, topCol, botCol, midCol);
      if (midCol === undefined) {
        this.gradRectV(ix0, y1, iw, innerH, c1, c2);
      } else {
        const yMid = iy0 + Math.round(ih * 0.55);
        if (yMid > y1 && yMid < y2) {
          this.gradRectV(ix0, y1, iw, yMid - y1, c1, midCol);
          this.gradRectV(ix0, yMid, iw, y2 - yMid, midCol, c2);
        } else {
          this.gradRectV(ix0, y1, iw, innerH, c1, c2);
        }
      }
    }
  }

  private buildDashedBorderGeom(w: number, h: number, insetR: number, dash: number, gap: number, thick: number): DashedBorderGeom {
    // Place centerline on exact *.5 pixel centers (0.5 .. iw-0.5, 0.5 .. ih-0.5) so top, bottom, left, right
    // and all 4 curved corners sample identical symmetric AA weights through ONE contiguous lineTex draw call!
    const iw = Math.max(2, Math.round(w));
    const ih = Math.max(2, Math.round(h));
    const bx = 0.5;
    const by = 0.5;
    const bw = Math.max(0, iw - 1);
    const bh = Math.max(0, ih - 1);
    const r = Math.min(Math.max(0, insetR), bw * 0.5, bh * 0.5);
    const sw = Math.max(0, bw - r * 2);
    const sh = Math.max(0, bh - r * 2);
    const arc = Math.PI * 0.5 * r;
    const total = sw * 2 + sh * 2 + arc * 4;
    if (total < 1) return { rects: new Float32Array(0), quads: new Float32Array(0) };

    const stepTarget = Math.max(2, dash + gap);
    const count = Math.max(4, Math.round(total / stepTarget));
    const pitch = total / count;
    const dLen = Math.max(1, pitch * (dash / stepTarget));

    const e0 = sw;
    const e1 = e0 + arc;
    const e2 = e1 + sh;
    const e3 = e2 + arc;
    const e4 = e3 + sw;
    const e5 = e4 + arc;
    const e6 = e5 + sh;

    const segOf = (s: number): number => {
      if (s < e0) return 0;
      if (s < e1) return 1;
      if (s < e2) return 2;
      if (s < e3) return 3;
      if (s < e4) return 4;
      if (s < e5) return 5;
      if (s < e6) return 6;
      return 7;
    };

    // Exact position (out[0], out[1]) + continuous outward unit normal (out[2], out[3])
    const samplePN = (rawS: number, out: [number, number, number, number]) => {
      const s = ((rawS % total) + total) % total;
      if (s < e0) {
        out[0] = bx + r + s;
        out[1] = by;
        out[2] = 0;
        out[3] = -1;
      } else if (s < e1) {
        const a = -Math.PI * 0.5 + ((s - e0) / Math.max(1e-4, arc)) * (Math.PI * 0.5);
        const ca = Math.cos(a), sa = Math.sin(a);
        out[0] = bx + bw - r + ca * r;
        out[1] = by + r + sa * r;
        out[2] = ca;
        out[3] = sa;
      } else if (s < e2) {
        out[0] = bx + bw;
        out[1] = by + r + (s - e1);
        out[2] = 1;
        out[3] = 0;
      } else if (s < e3) {
        const a = ((s - e2) / Math.max(1e-4, arc)) * (Math.PI * 0.5);
        const ca = Math.cos(a), sa = Math.sin(a);
        out[0] = bx + bw - r + ca * r;
        out[1] = by + bh - r + sa * r;
        out[2] = ca;
        out[3] = sa;
      } else if (s < e4) {
        out[0] = bx + bw - r - (s - e3);
        out[1] = by + bh;
        out[2] = 0;
        out[3] = 1;
      } else if (s < e5) {
        const a = Math.PI * 0.5 + ((s - e4) / Math.max(1e-4, arc)) * (Math.PI * 0.5);
        const ca = Math.cos(a), sa = Math.sin(a);
        out[0] = bx + r + ca * r;
        out[1] = by + bh - r + sa * r;
        out[2] = ca;
        out[3] = sa;
      } else if (s < e6) {
        out[0] = bx;
        out[1] = by + bh - r - (s - e5);
        out[2] = -1;
        out[3] = 0;
      } else {
        const a = Math.PI + ((s - e6) / Math.max(1e-4, arc)) * (Math.PI * 0.5);
        const ca = Math.cos(a), sa = Math.sin(a);
        out[0] = bx + r + ca * r;
        out[1] = by + r + sa * r;
        out[2] = ca;
        out[3] = sa;
      }
    };

    const quadsTmp: number[] = [];
    const p0: [number, number, number, number] = [0, 0, 0, 0];
    const p1: [number, number, number, number] = [0, 0, 0, 0];
    // Matched to lineTex (8x16, 50%-alpha edge at 4.5/8=0.5625) for exact uniform visual stroke width across H, V, and curves!
    const halfLine = Math.max(1.38, thick * 0.92);
    for (let i = 0; i < count; i++) {
      const s0 = i * pitch;
      const s1 = s0 + dLen;
      const g0 = segOf(s0);
      const g1 = s1 < total ? segOf(s1) : 8;
      if (g0 === g1 && (g0 & 1) === 0) {
        // Straight horizontal or vertical dash: 1 single AA lineTex quad with identical thickness & brightness!
        samplePN(s0, p0);
        samplePN(s1, p1);
        const nx = p0[2] * halfLine;
        const ny = p0[3] * halfLine;
        quadsTmp.push(
          p0[0] + nx, p0[1] + ny,
          p1[0] + nx, p1[1] + ny,
          p0[0] - nx, p0[1] - ny,
          p1[0] - nx, p1[1] - ny,
        );
      } else {
        // Curved / corner-spanning dash: 6 contiguous shared-vertex trapezoids along exact outward normals (zero overlap/knots/notches!)
        const sub = 6;
        samplePN(s0, p0);
        for (let k = 1; k <= sub; k++) {
          samplePN(s0 + (dLen * k) / sub, p1);
          const n0x = p0[2] * halfLine, n0y = p0[3] * halfLine;
          const n1x = p1[2] * halfLine, n1y = p1[3] * halfLine;
          quadsTmp.push(
            p0[0] + n0x, p0[1] + n0y,
            p1[0] + n1x, p1[1] + n1y,
            p0[0] - n0x, p0[1] - n0y,
            p1[0] - n1x, p1[1] - n1y,
          );
          p0[0] = p1[0]; p0[1] = p1[1]; p0[2] = p1[2]; p0[3] = p1[3];
        }
      }
    }
    return { rects: new Float32Array(0), quads: Float32Array.from(quadsTmp) };
  }

  dashedBorder(x: number, y: number, w: number, h: number, insetR: number, color: number, dash = 7, gap = 5, thick = 1.6) {
    if (w <= 2 || h <= 2 || thick <= 0) return;
    const iw = (w + 0.5) | 0;
    const ih = (h + 0.5) | 0;
    const key = (((((iw * 1024 + ih) * 128 + ((insetR * 2) | 0)) * 32 + (dash & 31)) * 32 + (gap & 31)) * 64) + (((thick * 10) | 0) & 63);
    let geom = this.dashedCache.get(key);
    if (!geom) {
      if (this.dashedCache.size >= 48) this.dashedCache.clear();
      geom = this.buildDashedBorderGeom(iw, ih, insetR, dash, gap, thick);
      this.dashedCache.set(key, geom);
    }
    const quads = geom.quads;
    const qLen = quads.length;
    if (this.cmdCount + (qLen >> 3) > CMD_CAPACITY) return;
    const lineTex = this.skins.line;
    if (lineTex <= 0) return;
    const col = color | 0;
    const buf = this.cmds;
    let cnt = this.cmdCount;
    // Snap origin to exact whole pixel so all 4 sides land on exact *.5 pixel centers!
    const ox16 = Math.round(x) * 16;
    const oy16 = Math.round(y) * 16;

    // ALL straight & corner dashes in ONE contiguous AA lineTex GXM draw call (identical H/V/corner width & zero knots!)
    for (let i = 0; i < qLen; i += 8) {
      const o = cnt++ * 13;
      const a0 = quads[i] * 16, a1 = quads[i + 1] * 16;
      const a2 = quads[i + 2] * 16, a3 = quads[i + 3] * 16;
      const a4 = quads[i + 4] * 16, a5 = quads[i + 5] * 16;
      const a6 = quads[i + 6] * 16, a7 = quads[i + 7] * 16;
      buf[o] = 5;
      buf[o + 1] = lineTex;
      buf[o + 2] = ox16 + ((a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0);
      buf[o + 3] = oy16 + ((a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0);
      buf[o + 4] = ox16 + ((a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0);
      buf[o + 5] = oy16 + ((a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0);
      buf[o + 6] = ox16 + ((a4 >= 0 ? a4 + 0.5 : a4 - 0.5) | 0);
      buf[o + 7] = oy16 + ((a5 >= 0 ? a5 + 0.5 : a5 - 0.5) | 0);
      buf[o + 8] = ox16 + ((a6 >= 0 ? a6 + 0.5 : a6 - 0.5) | 0);
      buf[o + 9] = oy16 + ((a7 >= 0 ? a7 + 0.5 : a7 - 0.5) | 0);
      buf[o + 10] = col;
      buf[o + 11] = 0;
      buf[o + 12] = 0x10001000;
    }
    this.cmdCount = cnt;
  }

  /**
   * Upstream RichMan 4 golden pill title ribbon (.ribbon), rendered via analytic SDF 3-slice!
   * Accepts either (cx, cy, label, opts?) or (cx, cy, minW, _h, label, opts?).
   */
  ribbon(
    cx: number,
    cy: number,
    labelOrMinW: string | number,
    optsOrH?: { minW?: number; px?: number; charId?: number; charColor?: number } | number,
    labelAlt?: string,
    optsAlt?: { minW?: number; px?: number; charId?: number; charColor?: number },
  ) {
    let label: string;
    let opts: { minW?: number; px?: number; charId?: number; charColor?: number };
    if (typeof labelOrMinW === 'number') {
      label = labelAlt ?? '';
      opts = { minW: labelOrMinW, ...(optsAlt ?? {}) };
    } else {
      label = labelOrMinW;
      opts = (optsOrH as { minW?: number; px?: number; charId?: number; charColor?: number }) ?? {};
    }
    const px = opts.px ?? 20;
    const hasChar = opts.charId !== undefined && opts.charId >= 0;
    const tw = texts.measure(label, px, 0);
    const padL = hasChar ? 44 : 26;
    const padR = 26;
    const rw = Math.max(opts.minW ?? 140, tw + padL + padR);
    const rh = Math.max(36, px + 16);
    const rx = Math.round(cx - rw * 0.5);
    const ry = Math.round(cy - rh * 0.5);

    const textCx = hasChar ? rx + padL + (rw - padL - padR) * 0.5 : cx;
    const textY = Math.round(ry + (rh - 2) * 0.5 - texts.inkMid(px, this.uiTheme === 'classic' ? 0 : 1));

    if (this.uiTheme === 'classic') {
      this.slice3H(this.skins.ribbon, rx, ry, rw, rh);
      this.textCenter(label, textCx, textY, px, 0xff5a2d00, 0);
      if (hasChar) this.circlePortrait(opts.charId!, rx + 20, cy, 21, 0xffffffff, 0xffffffff);
      return;
    }

    if (this.uiTheme === 'jq') {
      // Exact theme-jq.css:24-29 red cloth banner with yellow lettering!
      if (!bank.drawPicInBox('maps/remake/jiqing/banner.png', rx - 10, ry - 2, rw + 20, rh + 6, 'stretch')) {
        this.roundRectGradV(rx, ry, rw, rh, 2, 0xffd21c22, 0xffa00f15);
      }
      this.textCenter(label, textCx, textY - 1, px, 0xffffe58a, 1);
      if (hasChar) this.circlePortrait(opts.charId!, rx + 20, cy, 20, 0xffc8161d, 0xffffe58a);
      return;
    }

    // Exact theme-cn.css:19-24 (cn), 67-72 (qm), 125-130 (ms) lacquer/porcelain title plaque!
    const isMs = this.uiTheme === 'ms';
    const isQm = this.uiTheme === 'qm';
    const rPlaque = isMs || isQm ? 4 : 6;
    const outerCol = isMs ? 0xffc9a24a : isQm ? 0xffc9962c : 0xff6e4512;
    const midRing = isMs ? 0xff0c1f3e : isQm ? 0xff3a2208 : 0xff6e4512;
    const goldRim = isMs || isQm ? 0xfff0cf72 : 0xfff3cf6b;
    const topG = isMs ? 0xff2f66ad : isQm ? 0xffa8241a : 0xffa3221a;
    const botG = isMs ? 0xff123260 : isQm ? 0xff5e0d08 : 0xff6e0f0b;
    const fgCol = isMs ? 0xfffff3c4 : isQm ? 0xffffe9a6 : 0xfffff1b8;

    this.roundRect(rx - 4, ry + 3, rw + 8, rh + 3, rPlaque + 3, argb(105, 0, 0, 0));
    if (isMs || isQm) {
      this.roundRect(rx - 4, ry - 4, rw + 8, rh + 8, rPlaque + 3, outerCol);
      this.roundRect(rx - 2, ry - 2, rw + 4, rh + 4, rPlaque + 2, midRing);
    } else {
      this.roundRect(rx - 2, ry - 2, rw + 4, rh + 4, rPlaque + 2, outerCol);
    }
    this.roundRect(rx, ry, rw, rh, rPlaque, goldRim);
    this.roundRectGradV(rx + 2, ry + 2, rw - 4, rh - 4, Math.max(2, rPlaque - 2), topG, botG);
    this.textCenter(label, textCx, textY, px, fgCol, 1);
    if (hasChar) this.circlePortrait(opts.charId!, rx + 20, cy, 20, topG, goldRim);
  }

  /**
   * Exact upstream RichMan 4 toy dialog frame (.msg) + regional theme skins (theme-cn.css / theme-jq.css)!
   */
  msgBox(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: {
      ribbon?: string;
      ribbonPx?: number;
      ribbonChar?: number;
      ribbonCharColor?: number;
      jewels?: boolean;
      radius?: number;
      purpleRing?: boolean;
      frameColor?: number;
      topColor?: number;
      midColor?: number;
      botColor?: number;
      dashed?: boolean;
      sheet?: boolean;
    } = {},
  ) {
    const r = opts.radius ?? 20;
    const purple = opts.purpleRing !== false;
    const customColors = opts.frameColor !== undefined || opts.topColor !== undefined || opts.botColor !== undefined;

    if (this.uiTheme !== 'classic' && !customColors) {
      const sheet = Boolean(opts.sheet);
      const tr = 10;
      this.roundRect(x - 6, y + 6, w + 12, h + 10, tr + 5, argb(120, 0, 0, 0));
      if (this.uiTheme === 'jq') {
        if (sheet) {
          // Exact theme-jq.css:97-105 dark red lacquered board with kraft grain
          this.roundRect(x - 6, y - 6, w + 12, h + 12, tr + 5, 0xffb3131b);
          this.roundRect(x - 3, y - 3, w + 6, h + 6, tr + 3, 0xff3a0a06);
          this.roundRect(x, y, w, h, tr, 0xffe0a92e);
          this.roundRectGradV(x + 3, y + 3, w - 6, h - 6, tr - 2, 0xff621810, 0xff3c0d08);
          this.strokeRoundRect(x + 7, y + 7, w - 14, h - 14, tr - 4, 1.5, argb(120, 255, 229, 138));
        } else {
          // Exact theme-jq.css:10-21 kraft paper + red double frame + red star
          this.roundRect(x - 6, y - 6, w + 12, h + 12, tr + 5, 0xffb3131b);
          this.roundRect(x - 3, y - 3, w + 6, h + 6, tr + 3, 0xfff6e7c0);
          this.roundRect(x, y, w, h, tr, 0xffb3131b);
          this.pushClip(x + 3, y + 3, w - 6, h - 6);
          if (!bank.drawPicInBox('maps/remake/jiqing/paper-kraft.png', x + 3, y + 3, w - 6, h - 6, 'cover')) {
            this.roundRectGradV(x + 3, y + 3, w - 6, h - 6, tr - 2, 0xfff4e6c6, 0xffe6d0a2);
          }
          this.popClip();
          this.strokeRoundRect(x + 7, y + 7, w - 14, h - 14, tr - 4, 1.5, argb(145, 179, 19, 27));
        }
      } else if (sheet) {
        // Exact theme-cn.css:38-45 (cn), 75-83 (qm), 139-147 (ms) dark lacquer sheet
        const outerGold = this.uiTheme === 'ms' ? 0xffc9a24a : 0xffc9962c;
        const midDark = this.uiTheme === 'qm' ? 0xff0a1a18 : this.uiTheme === 'ms' ? 0xff08142a : 0xff3a0a06;
        const topC = this.uiTheme === 'qm' ? 0xff1b4444 : this.uiTheme === 'ms' ? 0xff1c3d6e : 0xff5a1810;
        const midC = this.uiTheme === 'qm' ? 0xff0f2828 : this.uiTheme === 'ms' ? 0xff0f2444 : 0xff2a0b07;
        const botC = this.uiTheme === 'qm' ? 0xff0a1d1d : this.uiTheme === 'ms' ? 0xff0a1830 : 0xff1a0705;
        const inLine = this.uiTheme === 'qm' ? argb(105, 150, 205, 190) : this.uiTheme === 'ms' ? argb(105, 235, 242, 252) : argb(115, 240, 200, 96);
        this.roundRect(x - 6, y - 6, w + 12, h + 12, tr + 5, outerGold);
        this.roundRect(x - 3, y - 3, w + 6, h + 6, tr + 3, midDark);
        this.roundRect(x, y, w, h, tr, 0xffe0b24a);
        this.roundRectGradV(x + 3, y + 3, w - 6, h - 6, tr - 2, topC, botC, midC);
        this.strokeRoundRect(x + 7, y + 7, w - 14, h - 14, tr - 4, 1.5, inLine);
      } else {
        // Exact theme-cn.css:9-16 (cn ivory 宣紙), 58-64 (qm 宣紙+黛青邊), 116-122 (ms 青花瓷白+鈷藍邊)
        const outerGold = this.uiTheme === 'qm' ? 0xffb98a2e : this.uiTheme === 'ms' ? 0xffc9a24a : 0xffc9962c;
        const midRim = this.uiTheme === 'ms' ? 0xfff4f6f8 : this.uiTheme === 'qm' ? 0xfff3e8c8 : 0xfff6e7c0;
        const borderC = this.uiTheme === 'qm' ? 0xff1f4a48 : this.uiTheme === 'ms' ? 0xff1c4470 : 0xff9e1b14;
        const topC = this.uiTheme === 'ms' ? 0xffffffff : this.uiTheme === 'qm' ? 0xfffffcf2 : 0xfffffaf0;
        const botC = this.uiTheme === 'ms' ? 0xffe3e8ee : this.uiTheme === 'qm' ? 0xffefe4c8 : 0xfff3e6c8;
        const inLine = this.uiTheme === 'qm' ? argb(105, 31, 74, 72) : this.uiTheme === 'ms' ? argb(105, 28, 68, 112) : argb(115, 158, 27, 20);
        this.roundRect(x - 5, y - 5, w + 10, h + 10, tr + 4, outerGold);
        this.roundRect(x - 3, y - 3, w + 6, h + 6, tr + 2, midRim);
        this.roundRect(x, y, w, h, tr, borderC);
        this.roundRectGradV(x + 3, y + 3, w - 6, h - 6, tr - 2, topC, botC);
        this.strokeRoundRect(x + 7, y + 7, w - 14, h - 14, tr - 4, 1.5, inLine);
      }

      if (opts.ribbon) {
        this.ribbon(x + w * 0.5, y + 1, opts.ribbon, {
          px: opts.ribbonPx ?? 20,
          charId: opts.ribbonChar,
          charColor: opts.ribbonCharColor,
        });
      } else if (opts.jewels && this.uiTheme === 'jq') {
        bank.drawPicInBox('maps/remake/jiqing/badge-star.png', x + w * 0.5 - 20, y - 22, 40, 40, 'contain');
      }
      return;
    }

    if (!customColors) {
      this.slice9(purple ? this.skins.msgFrame : this.skins.msgNoRing, x, y, w, h);
    } else {
      const frameCol = opts.frameColor ?? 0xffffa21f;
      const topCol = opts.topColor ?? 0xff4b95f5;
      const midCol = opts.midColor ?? 0xff2160cf;
      const botCol = opts.botColor ?? 0xff17469e;
      if (purple) {
        this.roundRect(x - 4, y + 4, w + 8, h + 8, r + 4, argb(145, 48, 16, 86));
        this.roundRect(x - 4, y - 4, w + 8, h + 8, r + 4, 0xff8a3bd1);
      } else {
        this.roundRect(x, y + 4, w, h, r, argb(105, 16, 12, 42));
      }
      this.roundRect(x, y, w, h, r, frameCol);
      this.roundRectGradV(x + 5, y + 5, w - 10, h - 10, Math.max(4, r - 5), topCol, botCol, midCol);
    }

    // Crisp subtle white dashed inner border (.msg::before) with continuous rounded corners!
    if (opts.dashed !== false && w > 80 && h > 60) {
      this.dashedBorder(x + 10, y + 10, w - 20, h - 20, Math.max(8, r - 9), argb(122, 255, 255, 255), 7, 5, 1.5);
    }

    if (opts.ribbon) {
      this.ribbon(x + w * 0.5, y + 1, opts.ribbon, {
        px: opts.ribbonPx ?? 20,
        charId: opts.ribbonChar,
        charColor: opts.ribbonCharColor,
      });
    } else if (opts.jewels) {
      // Exact upstream .msg::after five colored candy jewels — batched by layer & paired gold color (20 -> 10 GXM draws)!
      const cx0 = x + w * 0.5;
      const jy = y - 1;
      const shCol = argb(115, 48, 16, 80);
      for (let i = 0; i < 5; i++) this.circle(cx0 + (i - 2) * 24, jy + 1.8, 8.2, shCol);
      this.circle(cx0 - 48, jy, 8.0, 0xffb3123f);
      this.circle(cx0 - 24, jy, 8.0, 0xffb98200);
      this.circle(cx0 + 24, jy, 8.0, 0xffb98200);
      this.circle(cx0, jy, 8.0, 0xff158a3a);
      this.circle(cx0 + 48, jy, 8.0, 0xff1a5fc0);
      this.circle(cx0 - 48, jy, 6.6, 0xffff4f7b);
      this.circle(cx0 - 24, jy, 6.6, 0xffffd84a);
      this.circle(cx0 + 24, jy, 6.6, 0xffffd84a);
      this.circle(cx0, jy, 6.6, 0xff4ee07a);
      this.circle(cx0 + 48, jy, 6.6, 0xff5fb7ff);
      const spCol = argb(230, 255, 255, 255);
      for (let i = 0; i < 5; i++) this.circle(cx0 + (i - 2) * 24 - 2.1, jy - 2.1, 2.0, spCol);
    }
  }

  /** Soft rounded translucent interior sub-panel inside a royal-blue .msg sheet (analytic SDF 9-slice!). */
  innerBox(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: { r?: number; bg?: number; border?: number; borderWidth?: number; focused?: boolean } = {},
  ) {
    const isGoldHighlight =
      opts.focused ||
      opts.border === 0xfffff254 ||
      opts.border === 0xfffff264 ||
      opts.border === 0xffffe27a;
    if (opts.bg === undefined || opts.focused !== undefined || isGoldHighlight || opts.border === undefined || ((opts.border >>> 24) & 255) < 160) {
      this.slice9(isGoldHighlight ? this.skins.innerBoxFocus : this.skins.innerBox, x, y, w, h);
      return;
    }
    const r = opts.r ?? 12;
    const bw = opts.borderWidth ?? 1.5;
    this.roundRect(x, y, w, h, r, opts.border);
    this.roundRect(x + bw, y + bw, Math.max(0, w - bw * 2), Math.max(0, h - bw * 2), Math.max(2, r - bw), opts.bg);
  }

  /** Warm cream-to-gold card tile (.candy.tile / .slot-row), rendered via analytic SDF 9-slice! */
  cardTile(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: { focused?: boolean; disabled?: boolean; selected?: boolean; r?: number } = {},
  ) {
    if (opts.disabled) {
      this.slice9(this.skins.cardTileDis, x, y, w, h);
    } else if (opts.focused || opts.selected) {
      this.slice9(this.skins.cardTileSel, x, y, w, h);
    } else {
      this.slice9(this.skins.cardTile, x, y, w, h);
    }
  }

  /** Upstream glossy 3D-lipped .candy button + themed lacquer/porcelain/enamel skins! */
  candyButton(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    variant: CandyVariant = 'gold',
    opts: { focused?: boolean; disabled?: boolean; px?: number; badge?: string } = {},
  ) {
    const px = opts.px ?? 15;
    const pressed =
      !opts.disabled &&
      input.touchDown &&
      input.touchX >= x &&
      input.touchX <= x + w &&
      input.touchY >= y &&
      input.touchY <= y + h;
    const dy = pressed ? 2 : 0;
    const by = y + dy;
    let shownLabel = label;
    if (this.uiTheme === 'jq' && (variant === 'yes' || variant === 'no')) {
      const trm = label.trim();
      if (/^(YES\s*)?是$/.test(trm)) shownLabel = '同意';
      else if (/^(NO\s*)?否$/.test(trm)) shownLabel = '不同意';
    }

    if (this.uiTheme !== 'classic') {
      if (opts.focused && !opts.disabled) {
        this.roundRect(x - 3, by - 3, w + 6, h + 6, 15, argb(190, 255, 232, 118));
      }
      const isDarkNo = variant === 'no' || variant === 'ghost';
      let rBtn = 12;
      let rimCol = 0xfff0c860;
      let outerCol = 0xff6e4512;
      let lipCol = 0xff3e0a06;
      let topCol = 0xffb42a20;
      let botCol = 0xff7a120c;
      let fgCol = 0xfffff1c8;
      let stroke = 1;

      if (opts.disabled) {
        rimCol = 0xff8a8478;
        outerCol = 0xff3a3630;
        lipCol = 0xff22201d;
        topCol = 0xff625d54;
        botCol = 0xff46423c;
        fgCol = argb(190, 235, 230, 218);
        stroke = 0;
      } else if (this.uiTheme === 'jq') {
        rBtn = Math.min(20, Math.round(h * 0.5));
        outerCol = 0;
        if (variant === 'yes') {
          rimCol = 0xfffff3d0;
          lipCol = 0xff6a0a0a;
          topCol = 0xffe83a3a;
          botCol = 0xffb3131b;
          fgCol = 0xffffffff;
          stroke = 1;
        } else if (variant === 'no') {
          rimCol = 0xff23408a;
          lipCol = 0xff142a5e;
          topCol = 0xfffffdf4;
          botCol = 0xffe8e4da;
          fgCol = 0xff1a2f6a;
          stroke = 0;
        } else if (variant === 'ghost') {
          rimCol = 0xff8a6a3a;
          lipCol = 0xff6a4a20;
          topCol = 0xfffffdf4;
          botCol = 0xffefe6d2;
          fgCol = 0xff3a1a0a;
          stroke = 0;
        } else {
          rimCol = 0xffb3131b;
          lipCol = 0xff7a0c10;
          topCol = 0xfffffdf4;
          botCol = 0xffefe6d2;
          fgCol = 0xff7a1010;
          stroke = 0;
        }
      } else if (this.uiTheme === 'ms') {
        outerCol = 0xff0c1f3e;
        lipCol = 0xff0a1a34;
        if (isDarkNo) {
          rimCol = 0xffc9a24a;
          topCol = 0xff333b48;
          botCol = 0xff12161d;
          fgCol = 0xffeef1f4;
        } else {
          rimCol = 0xfff0c860;
          topCol = 0xff3472bd;
          botCol = 0xff17406f;
          fgCol = 0xfffff6d8;
        }
      } else {
        // cn (Tang) & qm (Song)
        if (isDarkNo) {
          rimCol = 0xffc9962c;
          topCol = this.uiTheme === 'qm' ? 0xff2c3534 : 0xff3a302a;
          botCol = this.uiTheme === 'qm' ? 0xff101615 : 0xff16110e;
          fgCol = 0xfff6e7c0;
        }
      }

      if (!pressed) {
        this.roundRect(x, by + 3, w, h, rBtn, lipCol);
      }
      if (outerCol) {
        this.roundRect(x - 1.5, by - 1.5, w + 3, h + 3, rBtn + 1.5, outerCol);
      }
      this.roundRect(x, by, w, h, rBtn, rimCol);
      const bw = this.uiTheme === 'jq' ? 2.8 : 2;
      this.roundRectGradV(x + bw, by + bw, Math.max(2, w - bw * 2), Math.max(2, h - bw * 2), Math.max(2, rBtn - bw), topCol, botCol);
      const ty = Math.round(by + h * 0.5 - texts.inkMid(px, stroke));
      if (shownLabel) this.richTextCenter(shownLabel, x + w * 0.5, ty, px, fgCol, stroke);
      if (opts.badge) {
        const bbw = texts.measure(opts.badge, 12, 0) + 12;
        this.roundRect(x + w - bbw - 5, by + 3, bbw, 17, 8, 0xffe85838);
        this.textCenter(opts.badge, x + w - bbw * 0.5 - 5, Math.round(by + 11.5 - texts.inkMid(12, 0)), 12, 0xffffffff, 0);
      }
      return;
    }

    if (opts.focused && !opts.disabled) {
      this.slice3H(this.skins.focusHalo, x, by, w, h);
    }
    const key: CandyVariant | 'disabled' = opts.disabled ? 'disabled' : variant;
    this.slice3H(this.skins.candy[key], x, by, w, h);

    let fgCol = 0xff5a2d00;
    let stroke = 0;
    if (opts.disabled) {
      fgCol = argb(190, 232, 240, 255);
      stroke = 0;
    } else if (variant === 'yes' || variant === 'no' || variant === 'purple') {
      fgCol = 0xffffffff;
      stroke = 1;
    } else if (variant === 'ghost') {
      fgCol = 0xff24408a;
      stroke = 0;
    }

    const ty = Math.round(by + (h - 2) * 0.5 - texts.inkMid(px, stroke));
    if (shownLabel) this.richTextCenter(shownLabel, x + w * 0.5, ty, px, fgCol, stroke);
    if (opts.badge) {
      const bw = texts.measure(opts.badge, 12, 0) + 12;
      this.roundRect(x + w - bw - 5, by + 3, bw, 17, 8, 0xffe85838);
      this.textCenter(opts.badge, x + w - bw * 0.5 - 5, Math.round(by + 11.5 - texts.inkMid(12, 0)), 12, 0xffffffff, 0);
    }
  }

  /** Crisp anti-aliased chevron (< or >) mathematically dead-centered at (cx, cy). */
  chevron(cx: number, cy: number, dir: -1 | 1, halfH = 4.2, color = 0xff5a2d00, width = 1.9) {
    const hw = halfH * 0.62;
    const xTip = cx + dir * hw;
    const xBase = cx - dir * hw;
    this.smoothLine(xBase, cy - halfH, xTip, cy, width, color);
    this.smoothLine(xTip, cy, xBase, cy + halfH, width, color);
  }

  /**
   * 4x-supersampled analytic SDF directional triangle (▶ ◀ ▼ ▲), dead-centered at (cx, cy) in ONE axis-aligned GPU quad!
   * Eliminates staircase aliasing on raw fillTri/fillPoly4 and squished ►/◄ font needles across all 4 directions!
   */
  triIcon(cx: number, cy: number, size: number, dir: 'right' | 'left' | 'up' | 'down', color: number) {
    if (size <= 0.5) return;
    const tid = size <= 11 && this.skins.triSmAtlas > 0 ? this.skins.triSmAtlas : this.skins.triAtlas;
    if (tid <= 0) {
      const h = size * 0.5;
      if (dir === 'right') this.fillTri(cx + h, cy, cx - h * 0.8, cy - h, cx - h * 0.8, cy + h, color);
      else if (dir === 'left') this.fillTri(cx - h, cy, cx + h * 0.8, cy - h, cx + h * 0.8, cy + h, color);
      else if (dir === 'down') this.fillTri(cx, cy + h, cx - h, cy - h * 0.8, cx + h, cy - h * 0.8, color);
      else this.fillTri(cx, cy - h, cx - h, cy + h * 0.8, cx + h, cy + h * 0.8, color);
      return;
    }
    // 4-cell atlas: 0=right, 1=left, 2=down, 3=up; SDF triangle spans ~0.688 of cell -> half quad = size * 0.727!
    const ci = dir === 'right' ? 0 : dir === 'left' ? 1 : dir === 'down' ? 2 : 3;
    const h = size * 0.727;
    this.quad(tid, cx - h, cy - h, h * 2, h * 2, ci * 0.25, 0, (ci + 1) * 0.25, 1, color);
  }

  /** Upstream pill toggle chip (.chip / .chip.on) rendered via analytic SDF 3-slice! */
  chipButton(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    active: boolean,
    focused = false,
    px = 12,
    translate = true,
  ) {
    const pressed =
      input.touchDown &&
      input.touchX >= x &&
      input.touchX <= x + w &&
      input.touchY >= y &&
      input.touchY <= y + h;
    const by = y + (pressed ? 1.5 : 0);
    if (focused) {
      this.slice3H(this.skins.focusHalo, x, by, w, h);
    }
    const ty = Math.round(by + (h - 1) * 0.5 - texts.inkMid(px, 0));
    if (this.uiTheme !== 'classic') {
      const rChip = Math.round(h * 0.5);
      if (active) {
        this.roundRect(x, by, w, h, rChip, 0xfffff1c8);
        this.roundRectGradV(x + 1.5, by + 1.5, w - 3, h - 3, Math.max(2, rChip - 1.5), 0xffffe9a8, 0xffe0b24a);
        if (label) this.richTextCenter(label, x + w * 0.5, ty, px, 0xff3a1a0a, 0, translate);
      } else {
        this.roundRect(x, by, w, h, rChip, 0xffc9962c);
        this.roundRect(x + 1.5, by + 1.5, w - 3, h - 3, Math.max(2, rChip - 1.5), argb(145, 20, 12, 10));
        if (label) this.richTextCenter(label, x + w * 0.5, ty, px, 0xfff6e7c0, 0, translate);
      }
      return;
    }
    if (active) {
      this.slice3H(this.skins.chipOn, x, by, w, h);
      if (label) this.richTextCenter(label, x + w * 0.5, ty, px, 0xff5a2d00, 0, translate);
    } else {
      this.slice3H(this.skins.chipOff, x, by, w, h);
      if (label) this.richTextCenter(label, x + w * 0.5, ty, px, 0xffe8f0ff, 0, translate);
    }
  }

  panel(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: {
      bg?: number;
      border?: number;
      accent?: number;
      shadow?: boolean;
      borderWidth?: number;
      ribbon?: string;
    } = {},
  ) {
    if (opts.shadow === false) {
      this.innerBox(x, y, w, h, {
        r: 12,
        bg: opts.bg ?? argb(92, 8, 24, 68),
        border: opts.border ?? argb(115, 255, 255, 255),
        borderWidth: opts.borderWidth ?? 1.5,
      });
      return;
    }
    this.msgBox(x, y, w, h, {
      ribbon: opts.ribbon,
      jewels: !opts.ribbon,
    });
  }

  quad(
    tex: number,
    x: number,
    y: number,
    w: number,
    h: number,
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1,
    color = 0xffffffff,
    additive = false,
  ) {
    if (tex <= 0 || w === 0 || h === 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const tx = x * 16, ty = y * 16, tw = w * 16, th = h * 16;
    c[o] = additive ? 0x100 : 0;
    c[o + 1] = tex;
    c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
    c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
    c[o + 4] = (tw >= 0 ? tw + 0.5 : tw - 0.5) | 0;
    c[o + 5] = (th >= 0 ? th + 0.5 : th - 0.5) | 0;
    c[o + 6] = (u0 * 4096 + 0.5) | 0;
    c[o + 7] = (v0 * 4096 + 0.5) | 0;
    c[o + 8] = (u1 * 4096 + 0.5) | 0;
    c[o + 9] = (v1 * 4096 + 0.5) | 0;
    c[o + 10] = color | 0;
  }

  quadRot(
    tex: number,
    cx: number,
    cy: number,
    w: number,
    h: number,
    angleRad: number,
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1,
    color = 0xffffffff,
    additive = false,
  ) {
    if (tex <= 0 || w === 0 || h === 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const tx = cx * 16, ty = cy * 16, tw = w * 16, th = h * 16;
    const cs = Math.cos(angleRad) * 4096, sn = Math.sin(angleRad) * 4096;
    c[o] = 3 | (additive ? 0x100 : 0);
    c[o + 1] = tex;
    c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
    c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
    c[o + 4] = (tw >= 0 ? tw + 0.5 : tw - 0.5) | 0;
    c[o + 5] = (th >= 0 ? th + 0.5 : th - 0.5) | 0;
    c[o + 6] = (u0 * 4096 + 0.5) | 0;
    c[o + 7] = (v0 * 4096 + 0.5) | 0;
    c[o + 8] = (u1 * 4096 + 0.5) | 0;
    c[o + 9] = (v1 * 4096 + 0.5) | 0;
    c[o + 10] = color | 0;
    c[o + 11] = (cs >= 0 ? cs + 0.5 : cs - 0.5) | 0;
    c[o + 12] = (sn >= 0 ? sn + 0.5 : sn - 0.5) | 0;
  }

  /**
   * 4-vertex arbitrary quad:
   * (x0,y0)=TL, (x1,y1)=TR, (x2,y2)=BL, (x3,y3)=BR
   */
  quad4v(
    tex: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1,
    color = 0xffffffff,
    additive = false,
  ) {
    if (tex <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const a0 = x0 * 16, a1 = y0 * 16, a2 = x1 * 16, a3 = y1 * 16;
    const a4 = x2 * 16, a5 = y2 * 16, a6 = x3 * 16, a7 = y3 * 16;
    c[o] = 5 | (additive ? 0x100 : 0);
    c[o + 1] = tex;
    c[o + 2] = (a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0;
    c[o + 3] = (a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0;
    c[o + 4] = (a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0;
    c[o + 5] = (a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0;
    c[o + 6] = (a4 >= 0 ? a4 + 0.5 : a4 - 0.5) | 0;
    c[o + 7] = (a5 >= 0 ? a5 + 0.5 : a5 - 0.5) | 0;
    c[o + 8] = (a6 >= 0 ? a6 + 0.5 : a6 - 0.5) | 0;
    c[o + 9] = (a7 >= 0 ? a7 + 0.5 : a7 - 0.5) | 0;
    c[o + 10] = color | 0;
    if (u0 === 0 && v0 === 0 && u1 === 1 && v1 === 1) {
      c[o + 11] = 0;
      c[o + 12] = 0x10001000;
    } else {
      let iu0 = (u0 * 4096 + 0.5) | 0; if (iu0 < 0) iu0 = 0; else if (iu0 > 65535) iu0 = 65535;
      let iv0 = (v0 * 4096 + 0.5) | 0; if (iv0 < 0) iv0 = 0; else if (iv0 > 65535) iv0 = 65535;
      let iu1 = (u1 * 4096 + 0.5) | 0; if (iu1 < 0) iu1 = 0; else if (iu1 > 65535) iu1 = 65535;
      let iv1 = (v1 * 4096 + 0.5) | 0; if (iv1 < 0) iv1 = 0; else if (iv1 > 65535) iv1 = 65535;
      c[o + 11] = iu0 | (iv0 << 16);
      c[o + 12] = iu1 | (iv1 << 16);
    }
  }

  /** Filled arbitrary 4-point quad in clockwise/perimeter order [p0, p1, p2, p3] using native GXM color batch (0 texSw/tintSw!). */
  fillPoly4(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    color: number,
    additive = false,
  ) {
    if (this.cmdCount >= CMD_CAPACITY) return;
    // Perimeter p0->p1->p2->p3 maps to TL=p0, TR=p1, BL=p3, BR=p2!
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const a0 = x0 * 16, a1 = y0 * 16, a2 = x1 * 16, a3 = y1 * 16;
    const a4 = x3 * 16, a5 = y3 * 16, a6 = x2 * 16, a7 = y2 * 16;
    c[o] = 8 | (additive ? 0x100 : 0);
    c[o + 1] = 0;
    c[o + 2] = (a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0;
    c[o + 3] = (a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0;
    c[o + 4] = (a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0;
    c[o + 5] = (a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0;
    c[o + 6] = (a4 >= 0 ? a4 + 0.5 : a4 - 0.5) | 0;
    c[o + 7] = (a5 >= 0 ? a5 + 0.5 : a5 - 0.5) | 0;
    c[o + 8] = (a6 >= 0 ? a6 + 0.5 : a6 - 0.5) | 0;
    c[o + 9] = (a7 >= 0 ? a7 + 0.5 : a7 - 0.5) | 0;
    c[o + 10] = color | 0;
  }

  /** Filled triangle using degenerate 4-vertex color quad (merges directly into GXM color batch!). */
  fillTri(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number,
    additive = false,
  ) {
    if (this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const a0 = x0 * 16, a1 = y0 * 16, a2 = x1 * 16, a3 = y1 * 16, a4 = x2 * 16, a5 = y2 * 16;
    const ix2 = (a4 >= 0 ? a4 + 0.5 : a4 - 0.5) | 0;
    const iy2 = (a5 >= 0 ? a5 + 0.5 : a5 - 0.5) | 0;
    c[o] = 8 | (additive ? 0x100 : 0);
    c[o + 1] = 0;
    c[o + 2] = (a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0;
    c[o + 3] = (a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0;
    c[o + 4] = (a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0;
    c[o + 5] = (a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0;
    c[o + 6] = ix2;
    c[o + 7] = iy2;
    c[o + 8] = ix2;
    c[o + 9] = iy2;
    c[o + 10] = color | 0;
  }

  /** Smooth anti-aliased filled ellipse: 1 GPU quad via 2x-supersampled circleTex (replaces 12 triangles!). */
  fillEllipse(cx: number, cy: number, rx: number, ry: number, color: number, segs = 12, additive = false) {
    if (rx <= 0.5 || ry <= 0.5) return;
    const tid = additive ? this.skins.circleAdd : this.circleTex;
    if (tid > 0) {
      if (this.cmdCount >= CMD_CAPACITY) return;
      const s = 32 / 29.5;
      const sx = rx * s;
      const sy = ry * s;
      const tx = (cx - sx) * 16;
      const ty = (cy - sy) * 16;
      const o = this.cmdCount++ * 13;
      const c = this.cmds;
      c[o] = additive ? 0x100 : 0;
      c[o + 1] = tid;
      c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
      c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
      c[o + 4] = (sx * 32 + 0.5) | 0;
      c[o + 5] = (sy * 32 + 0.5) | 0;
      c[o + 6] = 0;
      c[o + 7] = 0;
      c[o + 8] = 4096;
      c[o + 9] = 4096;
      c[o + 10] = color | 0;
      return;
    }
    let px = cx + rx;
    let py = cy;
    for (let i = 1; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const nx = cx + Math.cos(a) * rx;
      const ny = cy + Math.sin(a) * ry;
      this.fillTri(cx, cy, px, py, nx, ny, color, additive);
      px = nx;
      py = ny;
    }
  }

  strokeEllipse(cx: number, cy: number, rx: number, ry: number, width: number, color: number, segs = 16) {
    if (rx <= 0.5 || ry <= 0.5 || width <= 0) return;
    // True circles (rx ≈ ry) use analytic 4-quad SDF ring (zero polygonal facets, zero joints!)
    if (Math.abs(rx - ry) <= 0.5 && rx >= 2 && this.skins.roundRingAtlas > 0) {
      this.strokeRoundRect(cx - rx, cy - ry, rx * 2, ry * 2, rx, width, color);
      return;
    }
    const n = Math.max(segs, 24);
    let px = cx + rx;
    let py = cy;
    for (let i = 1; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const nx = cx + Math.cos(a) * rx;
      const ny = cy + Math.sin(a) * ry;
      this.smoothLine(px, py, nx, ny, width, color);
      px = nx;
      py = ny;
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, width: number, color: number, additive = false) {
    if (width <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    const a0 = x0 * 16, a1 = y0 * 16, a2 = x1 * 16, a3 = y1 * 16;
    c[o] = 6 | (additive ? 0x100 : 0);
    c[o + 2] = (a0 >= 0 ? a0 + 0.5 : a0 - 0.5) | 0;
    c[o + 3] = (a1 >= 0 ? a1 + 0.5 : a1 - 0.5) | 0;
    c[o + 4] = (a2 >= 0 ? a2 + 0.5 : a2 - 0.5) | 0;
    c[o + 5] = (a3 >= 0 ? a3 + 0.5 : a3 - 0.5) | 0;
    c[o + 6] = (width * 16 + 0.5) | 0;
    c[o + 10] = color | 0;
  }

  pushClip(x: number, y: number, w: number, h: number) {
    let rx = x;
    let ry = y;
    let rw = w;
    let rh = h;
    if (this.clipStack.length > 0) {
      const top = this.clipStack[this.clipStack.length - 1];
      const x1 = Math.min(rx + rw, top.x + top.w);
      const y1 = Math.min(ry + rh, top.y + top.h);
      rx = Math.max(rx, top.x);
      ry = Math.max(ry, top.y);
      rw = Math.max(0, x1 - rx);
      rh = Math.max(0, y1 - ry);
    }
    this.clipStack.push({ x: rx, y: ry, w: rw, h: rh });
    this.emitClip(1, rx, ry, rw, rh);
  }

  popClip() {
    this.clipStack.pop();
    if (this.clipStack.length > 0) {
      const top = this.clipStack[this.clipStack.length - 1];
      this.emitClip(1, top.x, top.y, top.w, top.h);
    } else {
      this.emitClip(0, 0, 0, 0, 0);
    }
  }

  private emitClip(en: number, x: number, y: number, w: number, h: number) {
    if (this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * CMD_STRIDE;
    const c = this.cmds;
    c[o] = 4;
    c[o + 1] = en;
    c[o + 2] = Math.round(x * 16);
    c[o + 3] = Math.round(y * 16);
    c[o + 4] = Math.round(w * 16);
    c[o + 5] = Math.round(h * 16);
  }

  text(str: string, x: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    const t = texts.get(str, px, stroke, translate);
    if (!t || this.cmdCount >= CMD_CAPACITY) return 0;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    c[o] = 2;
    c[o + 1] = t.handle;
    c[o + 2] = ((x >= 0 ? x + 0.5 : x - 0.5) | 0) << 4;
    c[o + 3] = ((y >= 0 ? y + 0.5 : y - 0.5) | 0) << 4;
    c[o + 10] = color | 0;
    return t.w;
  }

  textCenter(str: string, cx: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    const t = texts.get(str, px, stroke, translate);
    if (!t) return 0;
    this.textHandle(t.handle, cx - t.w * 0.5, y, color);
    return t.w;
  }

  textRight(str: string, rx: number, y: number, px = 15, color = 0xffffffff, stroke = 1, translate = true): number {
    const t = texts.get(str, px, stroke, translate);
    if (!t) return 0;
    this.textHandle(t.handle, rx - t.w, y, color);
    return t.w;
  }

  /** Truncates with '…' if wider than maxW, with optional alignment inside [x, x + maxW] (zero-alloc 2-level cache!). */
  textFit(
    str: string,
    x: number,
    y: number,
    maxW: number,
    px = 15,
    color = 0xffffffff,
    stroke = 1,
    align: 'left' | 'center' | 'right' = 'left',
    translate = true,
  ): number {
    if (!str) return 0;
    const mw = maxW | 0;
    const bKey = (mw << 9) | ((px & 63) << 3) | (stroke ? 2 : 0) | (translate ? 1 : 0);
    let b = this.fitBuckets.get(bKey);
    let hit = b?.get(str);
    if (!hit) {
      const s = translate ? lang.tr(str) : normalizeGlyphs(str);
      if (!s) return 0;
      let out = s;
      let w = texts.measure(s, px, stroke, false);
      if (w > maxW) {
        let lo = 1;
        let hi = s.length;
        let best = s.slice(0, 1) + '…';
        let bestW = texts.measure(best, px, stroke, false);
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const cand = s.slice(0, mid) + '…';
          const cw = texts.measure(cand, px, stroke, false);
          if (cw <= maxW) {
            best = cand;
            bestW = cw;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        out = best;
        w = bestW;
      }
      if (this.fitCount >= 1024) {
        this.fitBuckets.clear();
        this.fitCount = 0;
        b = undefined;
      }
      if (!b) {
        b = new Map<string, { out: string; w: number }>();
        this.fitBuckets.set(bKey, b);
      }
      hit = { out, w };
      b.set(str, hit);
      this.fitCount++;
    }
    const dx = align === 'center' ? x + (maxW - hit.w) * 0.5 : align === 'right' ? x + (maxW - hit.w) : x;
    return this.text(hit.out, dx, y, px, color, stroke, false);
  }

  /** Word/character wraps Chinese + Latin text inside maxW and draws line-by-line. Returns total height. */
  textWrap(
    str: string,
    x: number,
    y: number,
    maxW: number,
    px = 15,
    color = 0xffffffff,
    lineGap = 5,
    stroke = 1,
    center = false,
    maxLines = 12,
  ): number {
    const lines = this.wrapLines(str, maxW, px, stroke, maxLines);
    const lh = px + lineGap;
    for (let i = 0; i < lines.length; i++) {
      if (center) this.textCenter(lines[i], x + maxW * 0.5, y + i * lh, px, color, stroke, false);
      else this.text(lines[i], x, y + i * lh, px, color, stroke, false);
    }
    return lines.length * lh;
  }

  wrapLines(rawStr: string, maxW: number, px = 15, stroke = 1, maxLines = 12): string[] {
    if (!rawStr) return [];
    const key = `${rawStr}\0${maxW | 0}\0${px}\0${stroke}\0${maxLines}`;
    const cached = this.wrapCache.get(key);
    if (cached) return cached;
    const s = lang.tr(rawStr);
    if (!s) return [];
    const out: string[] = [];
    // Keep ASCII numbers/currency/words (e.g. "3,000", "$12,000", "NEWS") intact so they never split mid-number!
    const tokenRe = /[0-9A-Za-z$¥€£%+-][0-9A-Za-z,.$%+-]*|[\s\S]/g;
    for (const para of s.split('\n')) {
      if (!para) {
        out.push('');
        if (out.length >= maxLines) break;
        continue;
      }
      const tokens = para.match(tokenRe) ?? [];
      let cur = '';
      for (const tok of tokens) {
        const next = cur + tok;
        if (cur && texts.measure(next, px, stroke, false) > maxW) {
          out.push(cur.trimEnd());
          if (out.length >= maxLines) {
            if (this.wrapCache.size >= 256) evictMapQuarter(this.wrapCache);
            this.wrapCache.set(key, out);
            return out;
          }
          cur = tok.trimStart();
          if (cur && texts.measure(cur, px, stroke, false) > maxW) {
            let sub = '';
            for (const ch of cur) {
              if (sub && texts.measure(sub + ch, px, stroke, false) > maxW) {
                out.push(sub);
                if (out.length >= maxLines) {
                  if (this.wrapCache.size >= 256) evictMapQuarter(this.wrapCache);
                  this.wrapCache.set(key, out);
                  return out;
                }
                sub = ch;
              } else {
                sub += ch;
              }
            }
            cur = sub;
          }
        } else {
          cur = next;
        }
      }
      if (cur) {
        out.push(cur);
        if (out.length >= maxLines) break;
      }
    }
    if (this.wrapCache.size >= 256) evictMapQuarter(this.wrapCache);
    this.wrapCache.set(key, out);
    return out;
  }

  private textHandle(handle: number, x: number, y: number, color: number) {
    if (handle <= 0 || this.cmdCount >= CMD_CAPACITY) return;
    const o = this.cmdCount++ * 13;
    const c = this.cmds;
    c[o] = 2;
    c[o + 1] = handle;
    c[o + 2] = ((x >= 0 ? x + 0.5 : x - 0.5) | 0) << 4;
    c[o + 3] = ((y >= 0 ? y + 0.5 : y - 0.5) | 0) << 4;
    c[o + 10] = color | 0;
  }

  button(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    opts: {
      focused?: boolean;
      disabled?: boolean;
      primary?: boolean;
      px?: number;
      badge?: string;
      bg?: number;
      variant?: CandyVariant;
    } = {},
  ) {
    const variant: CandyVariant = opts.variant ?? (opts.primary ? 'gold' : 'ghost');
    this.candyButton(x, y, w, h, label, variant, {
      focused: opts.focused,
      disabled: opts.disabled,
      px: opts.px,
      badge: opts.badge,
    });
  }
}

export const draw = new DrawContext();

export function setActiveUiTheme(theme: UiTheme) {
  if (draw.uiTheme === theme && lang.eraTheme === theme) return;
  draw.uiTheme = theme;
  lang.setEraTheme(theme);
  if (theme === 'jq') {
    bank.pic('maps/remake/jiqing/paper-kraft.png', false);
    bank.pic('maps/remake/jiqing/paper-newsprint.png', false);
    bank.pic('maps/remake/jiqing/banner.png', false);
    bank.pic('maps/remake/jiqing/badge-star.png', false);
    bank.pic('maps/remake/jiqing/frame-award.png', false);
    bank.pic('maps/remake/jiqing/frame-news.png', false);
    bank.pic('maps/remake/jiqing/frame-fate.png', false);
  }
}

// ---------------------------------------------------------------------------
// Sprite Atlas & Standalone Texture Bank (M58 pre-frame streaming + LRU sync)
// ---------------------------------------------------------------------------
// Frame tuple in atlases/index.json: [sheetId, px, py, pw, ph, origW, origH, origAx, origAy]
export type AtlasTuple = [number, number, number, number, number, number, number, number, number];

export interface LoadedTex {
  id: number;
  w: number;
  h: number;
  invW: number;
  invH: number;
  uScale: number;
  vScale: number;
}

function mkTex(id: number, w: number, h: number): LoadedTex {
  const invW = w > 0 ? 1 / w : 0;
  const invH = h > 0 ? 1 / h : 0;
  return { id, w, h, invW, invH, uScale: invW * 4096, vScale: invH * 4096 };
}

class AssetBank {
  private index: Record<string, (AtlasTuple | null)[]> = {};
  private numData = new Map<number, (AtlasTuple | null)[]>();
  private numMap = new Map<number, (AtlasTuple | null)[]>();
  private numPanel = new Map<number, (AtlasTuple | null)[]>();
  private numRemake = new Map<number, (AtlasTuple | null)[]>();
  // Compact flat Int16Array binary atlas index (eliminates 20,000+ permanent JS tuple arrays & 950 KiB JSON.parse!)
  private binFrames: Int16Array | null = null;
  private binData = new Map<number, number>();
  private binMap = new Map<number, number>();
  private binPanel = new Map<number, number>();
  private binRemake = new Map<number, number>();
  private binStr = new Map<string, number>();
  private sheets = new Map<number, LoadedTex>();
  private sheetArr: (LoadedTex | undefined)[] = [];
  private pics = new Map<string, LoadedTex | null>();
  private texToCleanup = new Map<number, () => void>();
  private wantedSheets = new Set<number>();
  private wantedPics = new Map<string, boolean>(); // path -> pinned
  private bgSheets: number[] = [];
  private bgSheetsSet = new Set<number>();
  private bgPics: string[] = [];
  private bgPicsSet = new Set<string>();
  private prefetchedUrgent = new Set<string>();
  private prefetchedBg = new Set<string>();
  private trimFrameCnt = 0;
  private outlineColors: Record<string, number> = {};
  private numOutData = new Map<number, number>();
  private numOutMap = new Map<number, number>();
  private numOutPanel = new Map<number, number>();
  vitaIconTex: LoadedTex | null = null;
  vitaIconW = 512;
  vitaIconH = 256;
  vitaIcons: Partial<Record<VitaIconName, [number, number, number, number]>> = {};
  vitaIconMips: Record<string, Partial<Record<VitaIconName, [number, number, number, number]>>> | null = null;

  circleFacesTex: LoadedTex | null = null;
  circleFaceMips: Record<string, Record<string, [number, number, number, number]>> | null = null;
  circleFaceArr: (([number, number, number, number] | undefined)[])[] = [[], [], []];
  circleExprsTex: LoadedTex | null = null;
  circleExprs: Record<string, [number, number, number, number]> = {};
  circleExprArr: ([number, number, number, number] | undefined)[] = [];
  roundSqFacesTex: LoadedTex | null = null;
  roundSqFaceMips: Record<string, Record<string, [number, number, number, number]>> | null = null;
  roundSqFaceArr: (([number, number, number, number] | undefined)[])[] = [[], []];
  toolbarIconTex: LoadedTex | null = null;
  toolbarIcons: Record<number, [number, number, number, number]> = {};
  kbNeonTex: LoadedTex | null = null;
  kbNeonRects: Record<string, [number, number, number, number, number, number]> | null = null;
  private kbNeonNumMap = new Map<number, { u0: number; v0: number; u1: number; v1: number; offX: number; offY: number; ww: number; hh: number }>();
  private kbScreenArr: ([number, number, number, number] | undefined)[] = [];
  private kbNeonTried = false;

  init() {
    let resCount = 0;
    const binAb = host.read_pak_bin?.('atlases/index.r4a');
    if (binAb && binAb.byteLength >= 8) {
      const dv = new DataView(binAb);
      const u8 = new Uint8Array(binAb);
      const numRes = dv.getUint32(0, true);
      const totalFrames = dv.getUint32(4, true);
      let off = 8;
      for (let i = 0; i < numRes; i++) {
        const arch = u8[off];
        const nlen = dv.getUint16(off + 2, true);
        const resNum = dv.getInt32(off + 4, true);
        const first = dv.getUint32(off + 8, true);
        const count = dv.getUint32(off + 12, true);
        off += 16;
        const packed = first * 4096 + count;
        if (resNum >= 0) {
          if (arch === 0) this.binData.set(resNum, packed);
          else if (arch === 1) this.binMap.set(resNum, packed);
          else if (arch === 2) this.binPanel.set(resNum, packed);
          else if (arch === 3) this.binRemake.set(resNum, packed);
        }
        if (nlen > 0) {
          let s = '';
          for (let j = 0; j < nlen; j++) s += String.fromCharCode(u8[off + j]);
          off += nlen;
          const pfx = arch === 0 ? 'Data/' : arch === 1 ? 'map/' : arch === 2 ? 'Panel/' : 'remake/';
          this.binStr.set(pfx + s, packed);
        }
      }
      off = (off + 1) & ~1;
      if (off + totalFrames * 18 <= binAb.byteLength) {
        this.binFrames = new Int16Array(binAb, off, totalFrames * 9);
        resCount = numRes;
      }
    }
    if (!this.binFrames) {
      const raw = host.read_text('atlases/index.json');
      if (raw) {
        try {
          this.index = JSON.parse(raw);
          for (const [k, v] of Object.entries(this.index)) {
            const sl = k.indexOf('/');
            if (sl <= 0) continue;
            const arch = k.slice(0, sl);
            const rest = k.slice(sl + 1);
            if (/^\d+$/.test(rest)) {
              const num = Number(rest);
              if (arch === 'Data') this.numData.set(num, v);
              else if (arch === 'map') this.numMap.set(num, v);
              else if (arch === 'Panel') this.numPanel.set(num, v);
              else if (arch === 'remake') this.numRemake.set(num, v);
            }
          }
          resCount = Object.keys(this.index).length;
        } catch (e) {
          host.log(`[bank] failed to parse atlases/index.json: ${String(e)}`);
        }
      }
    }
    const oc = host.read_text('orig/outline-colors.json');
    if (oc) {
      try {
        const parsed = JSON.parse(oc) as Record<string, string | number>;
        for (const [k, v] of Object.entries(parsed)) {
          const col = typeof v === 'number' ? v : parseInt(String(v).replace('#', ''), 16) || 0;
          this.outlineColors[k] = col;
          const sl = k.indexOf('/');
          if (sl > 0) {
            const arch = k.slice(0, sl);
            const rest = k.slice(sl + 1);
            if (/^\d+$/.test(rest)) {
              const num = Number(rest);
              if (arch === 'Data') this.numOutData.set(num, col);
              else if (arch === 'map') this.numOutMap.set(num, col);
              else if (arch === 'Panel') this.numOutPanel.set(num, col);
            }
          }
        }
      } catch {
        /* optional */
      }
    }
    // Load & pin official PS Vita button icon atlas at boot (M58-safe, <512 KiB VRAM)
    const vj = host.read_text('hd_ui/vita_icons.json');
    if (vj) {
      try {
        const meta = JSON.parse(vj) as {
          w: number;
          h: number;
          icons: Record<string, [number, number, number, number]>;
          mips?: Record<string, Record<string, [number, number, number, number]>>;
        };
        this.vitaIconW = meta.w || 512;
        this.vitaIconH = meta.h || 256;
        this.vitaIcons = meta.icons as Partial<Record<VitaIconName, [number, number, number, number]>>;
        this.vitaIconMips = (meta.mips as Record<string, Partial<Record<VitaIconName, [number, number, number, number]>>>) ?? null;
        const tid = host.tex_load('hd_ui/vita_icons.png', 1, 1);
        if (tid > 0) {
          this.vitaIconTex = mkTex(tid, host.tex_w(tid) || this.vitaIconW, host.tex_h(tid) || this.vitaIconH);
        }
      } catch (e) {
        host.log(`[bank] failed to load vita_icons: ${String(e)}`);
      }
    }
    // Load & pin true analytic-SDF circular-clipped portrait atlases at boot (M58-safe)
    const cfj = host.read_text('hd_ui/circle_faces.json');
    if (cfj) {
      try {
        const meta = JSON.parse(cfj) as {
          w: number;
          h: number;
          mips?: Record<string, Record<string, [number, number, number, number]>>;
        };
        this.circleFaceMips = meta.mips ?? null;
        if (meta.mips) {
          const tiers: ('sm' | 'md' | 'lg')[] = ['sm', 'md', 'lg'];
          for (let ti = 0; ti < 3; ti++) {
            const tm = meta.mips[tiers[ti]];
            if (!tm) continue;
            for (let ci = 0; ci < 12; ci++) this.circleFaceArr[ti][ci] = tm[String(ci)];
          }
        }
        const tid = host.tex_load('hd_ui/circle_faces.png', 1, 1);
        if (tid > 0) {
          this.circleFacesTex = mkTex(tid, host.tex_w(tid) || meta.w || 512, host.tex_h(tid) || meta.h || 512);
        }
      } catch (e) {
        host.log(`[bank] failed to load circle_faces: ${String(e)}`);
      }
    }
    const cej = host.read_text('hd_ui/circle_exprs.json');
    if (cej) {
      try {
        const meta = JSON.parse(cej) as {
          w: number;
          h: number;
          faces?: Record<string, [number, number, number, number]>;
        };
        this.circleExprs = meta.faces ?? {};
        for (let ci = 0; ci < 12; ci++) {
          for (let ei = 0; ei < 8; ei++) {
            this.circleExprArr[ci * 8 + ei] = this.circleExprs[`${ci}-${ei}`];
          }
        }
        const tid = host.tex_load('hd_ui/circle_exprs.png', 1, 1);
        if (tid > 0) {
          this.circleExprsTex = mkTex(tid, host.tex_w(tid) || meta.w || 1024, host.tex_h(tid) || meta.h || 512);
        }
      } catch (e) {
        host.log(`[bank] failed to load circle_exprs: ${String(e)}`);
      }
    }
    const rsj = host.read_text('hd_ui/roundsq_faces.json');
    if (rsj) {
      try {
        const meta = JSON.parse(rsj) as {
          w: number;
          h: number;
          mips?: Record<string, Record<string, [number, number, number, number]>>;
        };
        this.roundSqFaceMips = meta.mips ?? null;
        if (meta.mips) {
          const tiers: ('sm' | 'lg')[] = ['sm', 'lg'];
          for (let ti = 0; ti < 2; ti++) {
            const tm = meta.mips[tiers[ti]];
            if (!tm) continue;
            for (let ci = 0; ci < 12; ci++) this.roundSqFaceArr[ti][ci] = tm[String(ci)];
          }
        }
        const tid = host.tex_load('hd_ui/roundsq_faces.png', 1, 1);
        if (tid > 0) {
          this.roundSqFacesTex = mkTex(tid, host.tex_w(tid) || meta.w || 512, host.tex_h(tid) || meta.h || 512);
        }
      } catch (e) {
        host.log(`[bank] failed to load roundsq_faces: ${String(e)}`);
      }
    }
    const tbj = host.read_text('hd_ui/toolbar_icons.json');
    if (tbj) {
      try {
        const meta = JSON.parse(tbj) as {
          w: number;
          h: number;
          frames?: Record<string, [number, number, number, number]>;
        };
        if (meta.frames) {
          for (const k of Object.keys(meta.frames)) {
            this.toolbarIcons[Number(k)] = meta.frames[k];
          }
        }
        const tid = host.tex_load('hd_ui/toolbar_icons.png', 1, 1);
        if (tid > 0) {
          this.toolbarIconTex = mkTex(tid, host.tex_w(tid) || meta.w || 512, host.tex_h(tid) || meta.h || 128);
        }
      } catch (e) {
        host.log(`[bank] failed to load toolbar_icons: ${String(e)}`);
      }
    }
    host.log(`[bank] indexed ${resCount} sprite resources (${this.binFrames ? 'binary' : 'json'})`);
  }

  private lookupBin(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): number {
    if (typeof res === 'number') {
      const m = arch === 'Data' ? this.binData : arch === 'map' ? this.binMap : arch === 'Panel' ? this.binPanel : this.binRemake;
      return m.get(res) ?? -1;
    }
    return this.binStr.get(`${arch}/${res}`) ?? -1;
  }

  private pinnedPics = new Set<string>();
  private artOverrideFolder: string | null = null;
  private artOverrides: Map<string, { path: string; lw: number; lh: number; ax: number; ay: number }> | null = null;
  private panelOverrideNum: Map<number, { path: string; lw: number; lh: number; ax: number; ay: number }> | null = null;

  /**
   * Loads period-authentic per-map place screen overrides (upstream prepareJiqingPlaces / places.json)
   * for 107 (jiqing), 110 (changan), 111 (qingming), and 112/113 (nanjing). Pass null to restore originals.
   */
  setArtOverrides(folder: string | null) {
    if (folder === this.artOverrideFolder) return;
    if (this.artOverrideFolder) {
      this.freePicsPrefix(`maps/remake/${this.artOverrideFolder}/places/`);
    }
    this.artOverrideFolder = folder;
    this.artOverrides = null;
    this.panelOverrideNum = null;
    if (!folder) return;
    const base = `maps/remake/${folder}/places`;
    const raw = host.read_text(`${base}/places.json`);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, [string, number, number, number, number]>;
      const map = new Map<string, { path: string; lw: number; lh: number; ax: number; ay: number }>();
      const pNum = new Map<number, { path: string; lw: number; lh: number; ax: number; ay: number }>();
      for (const [k, arr] of Object.entries(parsed)) {
        if (!Array.isArray(arr) || arr.length < 5) continue;
        const entry = {
          path: `${base}/${arr[0]}`,
          lw: Number(arr[1]) || 64,
          lh: Number(arr[2]) || 64,
          ax: Number(arr[3]) || 0,
          ay: Number(arr[4]) || 0,
        };
        map.set(k, entry);
        if (k.startsWith('Panel/')) {
          const sl = k.indexOf('/', 6);
          if (sl > 6) {
            const rn = Number(k.slice(6, sl));
            const fn = Number(k.slice(sl + 1));
            if (Number.isInteger(rn) && Number.isInteger(fn)) {
              pNum.set((rn << 8) | (fn & 255), entry);
            }
          }
        }
      }
      if (map.size > 0) {
        this.artOverrides = map;
        this.panelOverrideNum = pNum.size > 0 ? pNum : null;
        host.log(`[bank] mounted ${map.size} period place overrides (${folder})`);
      }
    } catch (e) {
      host.log(`[bank] failed to parse ${base}/places.json: ${String(e)}`);
    }
  }

  /** Returns true if the active map supplies a period-redrawn override for (arch, res, frameIdx). */
  hasArtOverride(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, frameIdx: number): boolean {
    if (!this.artOverrides) return false;
    return this.artOverrides.has(`${arch}/${res}/${frameIdx | 0}`);
  }

  /** Queues an off-screen picture (e.g. map ground tile or setup postcard) for idle-frame pre-warming on Core 1/2. */
  queueBgPic(path: string, pinned = false) {
    if (!path) return;
    if (pinned) this.pinnedPics.add(path);
    if (this.pics.has(path) || this.wantedPics.has(path) || this.bgPicsSet.has(path)) return;
    this.bgPicsSet.add(path);
    this.bgPics.push(path);
  }

  /** Releases all cached standalone pictures matching a prefix (e.g. previous map's pinned ground tiles). */
  freePicsPrefix(prefix: string) {
    if (!prefix) return;
    for (const [p, tex] of [...this.pics.entries()]) {
      if (!p.startsWith(prefix)) continue;
      this.pics.delete(p);
      this.pinnedPics.delete(p);
      if (tex && tex.id > 0) {
        this.texToCleanup.delete(tex.id);
        host.tex_free(tex.id);
      }
    }
    for (const p of [...this.wantedPics.keys()]) {
      if (p.startsWith(prefix)) this.wantedPics.delete(p);
    }
    for (const p of [...this.pinnedPics]) {
      if (p.startsWith(prefix)) this.pinnedPics.delete(p);
    }
  }

  /** Queues a sprite resource's atlas sheets for idle-frame pre-warming on Core 1/2 (never stalls Core 0!). */
  queueBgSprite(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, pinned = false) {
    if (this.binFrames) {
      const pk = this.lookupBin(arch, res);
      if (pk < 0) return;
      const first = Math.floor(pk / 4096);
      const cnt = pk % 4096;
      const bf = this.binFrames;
      for (let i = 0; i < cnt; i++) {
        const sid = bf[(first + i) * 9];
        if (sid < 0) continue;
        if (pinned) this.pinnedSheets.add(sid);
        if (!this.sheets.has(sid) && !this.wantedSheets.has(sid) && !this.bgSheetsSet.has(sid)) {
          this.bgSheetsSet.add(sid);
          this.bgSheets.push(sid);
        }
      }
      return;
    }
    const arr = this.framesOf(arch, res);
    if (!arr) return;
    for (const f of arr) {
      if (!f) continue;
      const sid = f[0];
      if (pinned) this.pinnedSheets.add(sid);
      if (!this.sheets.has(sid) && !this.wantedSheets.has(sid) && !this.bgSheetsSet.has(sid)) {
        this.bgSheetsSet.add(sid);
        this.bgSheets.push(sid);
      }
    }
  }

  /** Clears pending background pre-warm queues (called when switching maps/screens). */
  clearBgQueues() {
    this.bgPics.length = 0;
    this.bgPicsSet.clear();
    this.bgSheets.length = 0;
    this.bgSheetsSet.clear();
    this.prefetchedBg.clear();
    host.tex_cancel_bg?.();
  }

  /** Promptly trims unpinned LRU textures (called on map switches / returnToTitle so VRAM stays lean!). */
  trimNow(targetBytes = 84 * 1024 * 1024, minIdle = 30) {
    if (host.tex_bytes() <= targetBytes) return;
    const evicted = host.tex_trim(targetBytes, minIdle);
    if (evicted && evicted.length > 0) {
      for (const tid of evicted) {
        const fn = this.texToCleanup.get(tid);
        if (fn) {
          fn();
          this.texToCleanup.delete(tid);
        }
      }
    }
  }

  private ingestWorkerReady(maxUploads: number): number {
    const poll = host.tex_poll_ready;
    if (!poll) return 0;
    const ready = poll(maxUploads);
    if (!ready || ready.length === 0) return 0;
    let count = 0;
    for (let i = 0; i + 4 < ready.length; i += 5) {
      const path = String(ready[i]);
      const id = Number(ready[i + 1]);
      const w = Number(ready[i + 2]);
      const h = Number(ready[i + 3]);
      const pinned = Number(ready[i + 4]) !== 0;
      this.prefetchedUrgent.delete(path);
      this.prefetchedBg.delete(path);
      if (path.startsWith('atlases/s_') && path.endsWith('.png')) {
        const sid = Number(path.slice(10, -4));
        if (id > 0) {
          if (this.sheets.has(sid)) {
            host.tex_free(id);
          } else {
            const isPinned = pinned || this.pinnedSheets.has(sid);
            const entry = mkTex(id, w, h);
            this.sheets.set(sid, entry);
            this.sheetArr[sid] = entry;
            if (!isPinned) {
              this.texToCleanup.set(id, () => {
                this.sheets.delete(sid);
                this.sheetArr[sid] = undefined;
              });
            }
          }
        }
      } else if (id > 0) {
        if (this.pics.has(path)) {
          host.tex_free(id);
        } else {
          const isPinned = pinned || this.pinnedPics.has(path);
          this.pics.set(path, mkTex(id, w, h));
          if (!isPinned) this.texToCleanup.set(id, () => this.pics.delete(path));
        }
      } else {
        if (!this.pics.has(path)) this.pics.set(path, null);
      }
      count++;
    }
    return count;
  }

  /** Must be called BEFORE scene begins (M58)! Uses off-thread Core 1/2 worker for ZERO decode stalls! */
  pumpPreFrame(budgetMs = 5.5, maxLoads = 5, allowBg = true, allowSheets = true) {
    // 1. Hysteresis LRU trim above 156 MiB -> 124 MiB (well above BC3/BC1 active map working set ~65-87 MiB so modals
    //    NEVER evict active map grounds/buildings and cause re-decode hitches on close! ATTRIBUTE2=12 gives 365 MiB RAM!)
    if (++this.trimFrameCnt >= 15) {
      this.trimFrameCnt = 0;
      if (host.tex_bytes() > 156 * 1024 * 1024) {
        this.trimNow(124 * 1024 * 1024, 600);
      }
    }

    // 2. Fast async worker path (PS Vita Core 1/2 + Desktop pthread):
    // Upload already-decoded BC3/BC1/RGBA textures (< 0.25ms memcpy each) & dispatch new decode jobs non-blocking!
    const prefetch = host.tex_prefetch;
    if (prefetch && host.tex_poll_ready) {
      this.ingestWorkerReady(Math.max(1, maxLoads));

      // Dispatch urgent on-screen pics & atlas sheets to worker thread (0.01ms, NEVER blocks Core 0!)
      if (this.wantedPics.size > 0) {
        for (const [path, pinned] of this.wantedPics) {
          this.wantedPics.delete(path);
          if (this.pics.has(path) || this.prefetchedUrgent.has(path)) continue;
          const isPinned = pinned || this.pinnedPics.has(path);
          if (prefetch(path, 1, isPinned ? 1 : 0, 1)) {
            this.prefetchedUrgent.add(path);
            this.prefetchedBg.delete(path);
          }
        }
      }
      if (this.wantedSheets.size > 0) {
        for (const sid of this.wantedSheets) {
          this.wantedSheets.delete(sid);
          if (this.sheets.has(sid)) continue;
          const path = `atlases/s_${sid}.png`;
          if (this.prefetchedUrgent.has(path)) continue;
          const isPinned = this.pinnedSheets.has(sid);
          if (prefetch(path, 1, isPinned ? 1 : 0, 1)) {
            this.prefetchedUrgent.add(path);
            this.prefetchedBg.delete(path);
          }
        }
      }
      // Feed up to 4 background pre-warm items to Core 2 when projected VRAM (BC3/BC1 ~0.95 MiB/tex) <= 128 MiB!
      const inFlight = this.prefetchedUrgent.size + this.prefetchedBg.size;
      if (allowBg && host.tex_bytes() + inFlight * 950_000 <= 128 * 1024 * 1024) {
        let fed = 0;
        while (fed < 4 && this.bgPics.length > 0) {
          const path = this.bgPics.shift()!;
          this.bgPicsSet.delete(path);
          if (this.pics.has(path) || this.prefetchedUrgent.has(path) || this.prefetchedBg.has(path)) continue;
          const isPinned = this.pinnedPics.has(path);
          if (prefetch(path, 1, isPinned ? 1 : 0, 0)) {
            this.prefetchedBg.add(path);
            fed++;
          } else {
            this.bgPics.unshift(path);
            this.bgPicsSet.add(path);
            break;
          }
        }
        while (fed < 4 && this.bgSheets.length > 0) {
          const sid = this.bgSheets.shift()!;
          this.bgSheetsSet.delete(sid);
          if (this.sheets.has(sid)) continue;
          const path = `atlases/s_${sid}.png`;
          if (this.prefetchedUrgent.has(path) || this.prefetchedBg.has(path)) continue;
          const isPinned = this.pinnedSheets.has(sid);
          if (prefetch(path, 1, isPinned ? 1 : 0, 0)) {
            this.prefetchedBg.add(path);
            fed++;
          } else {
            this.bgSheets.unshift(sid);
            this.bgSheetsSet.add(sid);
            break;
          }
        }
      }
      return;
    }

    // Fallback synchronous time-budgeted loader (only if worker unavailable)
    const t0 = host.now();
    let loaded = 0;
    if (this.wantedPics.size > 0) {
      for (const [path, pinned] of this.wantedPics) {
        this.wantedPics.delete(path);
        if (this.pics.has(path)) continue;
        this.loadPicNow(path, pinned);
        loaded++;
        if (loaded >= maxLoads || host.now() - t0 >= budgetMs) return;
      }
    }
    if (allowSheets && this.wantedSheets.size > 0) {
      for (const sid of this.wantedSheets) {
        this.wantedSheets.delete(sid);
        if (this.sheets.has(sid)) continue;
        this.loadSheetNow(sid);
        loaded++;
        if (loaded >= maxLoads || host.now() - t0 >= budgetMs) return;
      }
    }
    if (!allowBg || !allowSheets || loaded > 0 || host.tex_bytes() > 92 * 1024 * 1024) return;
    while (this.bgPics.length > 0) {
      const path = this.bgPics.shift()!;
      this.bgPicsSet.delete(path);
      if (this.pics.has(path)) continue;
      this.loadPicNow(path, false);
      return;
    }
    while (this.bgSheets.length > 0) {
      const sid = this.bgSheets.shift()!;
      this.bgSheetsSet.delete(sid);
      if (this.sheets.has(sid)) continue;
      this.loadSheetNow(sid);
      return;
    }
  }

  private keyOf(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): string {
    if (typeof res === 'string') return `${arch}/${res}`;
    const padded = `${arch}/${String(res).padStart(4, '0')}`;
    if (this.index[padded]) return padded;
    const raw = `${arch}/${res}`;
    return this.index[raw] ? raw : padded;
  }

  private _fr = new Int32Array(9);

  /** Reads [sid, px, py, pw, ph, ow, oh, ax, ay] into `this._fr` with ZERO heap allocations! */
  private fetchFrame(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, frameIdx: number): boolean {
    if (this.binFrames) {
      const pk = this.lookupBin(arch, res);
      if (pk < 0) return false;
      const cnt = pk % 4096;
      if (cnt <= 0) return false;
      const first = Math.floor(pk / 4096);
      const fi = frameIdx < 0 ? 0 : frameIdx >= cnt ? cnt - 1 : frameIdx | 0;
      const base = (first + fi) * 9;
      const bf = this.binFrames;
      const sid = bf[base];
      if (sid < 0) return false;
      const o = this._fr;
      o[0] = sid;
      o[1] = bf[base + 1];
      o[2] = bf[base + 2];
      o[3] = bf[base + 3];
      o[4] = bf[base + 4];
      o[5] = bf[base + 5];
      o[6] = bf[base + 6];
      o[7] = bf[base + 7];
      o[8] = bf[base + 8];
      return true;
    }
    const arr = this.framesOf(arch, res);
    if (!arr || !arr.length) return false;
    const f = arr[Math.max(0, Math.min(arr.length - 1, frameIdx | 0))];
    if (!f) return false;
    const o = this._fr;
    for (let i = 0; i < 9; i++) o[i] = f[i];
    return true;
  }

  has(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): boolean {
    if (this.binFrames) {
      const pk = this.lookupBin(arch, res);
      return pk >= 0 && pk % 4096 > 0;
    }
    const arr = this.framesOf(arch, res);
    return !!(arr && arr.length);
  }

  framesOf(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): (AtlasTuple | null)[] | undefined {
    if (this.binFrames) {
      const cacheKey = `${arch}/${res}`;
      const cached = this.index[cacheKey];
      if (cached) return cached;
      const pk = this.lookupBin(arch, res);
      if (pk < 0) return undefined;
      const first = Math.floor(pk / 4096);
      const cnt = pk % 4096;
      const bf = this.binFrames;
      const out: (AtlasTuple | null)[] = new Array(cnt);
      for (let i = 0; i < cnt; i++) {
        const b = (first + i) * 9;
        out[i] =
          bf[b] < 0
            ? null
            : [bf[b], bf[b + 1], bf[b + 2], bf[b + 3], bf[b + 4], bf[b + 5], bf[b + 6], bf[b + 7], bf[b + 8]];
      }
      this.index[cacheKey] = out;
      return out;
    }
    if (typeof res === 'number') {
      if (arch === 'Data') return this.numData.get(res);
      if (arch === 'map') return this.numMap.get(res);
      if (arch === 'Panel') return this.numPanel.get(res);
      return this.numRemake.get(res);
    }
    return this.index[`${arch}/${res}`];
  }

  /** Zero-allocation query for sprite frame logical size & anchor: out = [ow, oh, ax, ay]. */
  frameMetrics(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    out: Float32Array,
  ): boolean {
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    out[0] = f[5];
    out[1] = f[6];
    out[2] = f[7];
    out[3] = f[8];
    return true;
  }

  /** Lazily loads the pre-baked Kabukicho additive neon glow atlas ONLY when playing Map 106. */
  ensureKbNeon(): boolean {
    if (this.kbNeonTex) return true;
    if (this.kbNeonTried) return false;
    this.kbNeonTried = true;
    if (!this.kbNeonRects) {
      const jtxt = host.read_text('hd_ui/kb_neon_glow.json');
      if (!jtxt) return false;
      try {
        const meta = JSON.parse(jtxt) as {
          w: number;
          h: number;
          rects?: Record<string, [number, number, number, number, number, number]>;
        };
        this.kbNeonRects = meta.rects ?? null;
      } catch (e) {
        host.log(`[bank] failed to parse kb_neon_glow.json: ${String(e)}`);
        return false;
      }
    }
    try {
      const tid = host.tex_load('hd_ui/kb_neon_glow.png', 1, 0);
      if (tid > 0) {
        const tex = mkTex(tid, host.tex_w(tid) || 1024, host.tex_h(tid) || 1024);
        this.kbNeonTex = tex;
        this.kbNeonNumMap.clear();
        this.kbScreenArr.length = 0;
        if (this.kbNeonRects) {
          for (const [k, rec] of Object.entries(this.kbNeonRects)) {
            if (k.startsWith('screen_1763:')) {
              const fi = Number(k.slice(12));
              if (Number.isInteger(fi) && fi >= 0) {
                this.kbScreenArr[fi] = [rec[0] * tex.invW, rec[1] * tex.invH, (rec[0] + rec[2]) * tex.invW, (rec[1] + rec[3]) * tex.invH];
              }
              continue;
            }
            const col = k.indexOf(':');
            if (col <= 0) continue;
            const res = Number(k.slice(0, col));
            const fi = Number(k.slice(col + 1));
            if (!Number.isInteger(res) || !Number.isInteger(fi)) continue;
            if (!this.fetchFrame('map', res, fi)) continue;
            const f = this._fr;
            const ow = f[5], oh = f[6], ax = f[7], ay = f[8];
            const padX = ow * rec[4];
            const padY = oh * rec[5];
            this.kbNeonNumMap.set((res << 8) | (fi & 255), {
              u0: rec[0] * tex.invW,
              v0: rec[1] * tex.invH,
              u1: (rec[0] + rec[2]) * tex.invW,
              v1: (rec[1] + rec[3]) * tex.invH,
              offX: ax + padX,
              offY: ay + padY,
              ww: ow + padX * 2,
              hh: oh + padY * 2,
            });
          }
        }
        this.texToCleanup.set(tid, () => {
          this.kbNeonTex = null;
          this.kbNeonTried = false;
          this.kbNeonNumMap.clear();
          this.kbScreenArr.length = 0;
        });
        return true;
      }
    } catch (e) {
      host.log(`[bank] failed to load kb_neon_glow: ${String(e)}`);
    }
    return false;
  }

  /** Frees the Kabukicho neon glow atlas when leaving Map 106. */
  releaseKbNeon() {
    if (this.kbNeonTex && this.kbNeonTex.id > 0) {
      this.texToCleanup.delete(this.kbNeonTex.id);
      host.tex_free(this.kbNeonTex.id);
    }
    this.kbNeonTex = null;
    this.kbNeonTried = false;
    this.kbNeonNumMap.clear();
    this.kbScreenArr.length = 0;
  }

  /** Draws a pre-baked additive Kabukicho neon bloom mask aligned over (res, frameIdx) at (sx, sy, sc) (zero string alloc!). */
  drawKbNeon(res: number, frameIdx: number, sx: number, sy: number, sc: number, alpha01: number): boolean {
    if (alpha01 <= 0.02 || !this.kbNeonTex) return false;
    const rec = this.kbNeonNumMap.get((res << 8) | (frameIdx & 255));
    if (!rec) return false;
    const a = alpha01 >= 1 ? 255 : (alpha01 * 255 + 0.5) | 0;
    if (a <= 0) return false;
    draw.quad(
      this.kbNeonTex.id,
      sx - rec.offX * sc,
      sy - rec.offY * sc,
      rec.ww * sc,
      rec.hh * sc,
      rec.u0,
      rec.v0,
      rec.u1,
      rec.v1,
      ((a & 255) << 24) | 0xffffff,
      true,
    );
    return true;
  }

  /** Draws the giant video screen (map/1763) animated color overlay strictly inside its cyan billboard mask. */
  drawKbVideoScreen(frameIdx: number, sx: number, sy: number, sc: number, color: number, additive = false): boolean {
    if (!this.kbNeonTex) return false;
    const rec = this.kbScreenArr[frameIdx | 0];
    if (!rec) return false;
    if (!this.fetchFrame('map', 1763, frameIdx)) return false;
    const f = this._fr;
    draw.quad(
      this.kbNeonTex.id,
      sx - f[7] * sc,
      sy - f[8] * sc,
      f[5] * sc,
      f[6] * sc,
      rec[0],
      rec[1],
      rec[2],
      rec[3],
      color,
      additive,
    );
    return true;
  }

  frameCount(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): number {
    if (this.binFrames) {
      const pk = this.lookupBin(arch, res);
      return pk >= 0 ? pk % 4096 : 0;
    }
    return this.framesOf(arch, res)?.length ?? 0;
  }

  isPlaceholderOutline(arch: 'Data' | 'map' | 'Panel', res: number): boolean {
    const c = arch === 'Data' ? this.numOutData.get(res) : arch === 'map' ? this.numOutMap.get(res) : this.numOutPanel.get(res);
    return c === 0xff00ff || c === 0xf800f8;
  }

  isFrameResident(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, frameIdx = 0): boolean {
    if (!this.fetchFrame(arch, res, frameIdx)) return true;
    const sid = this._fr[0];
    if (sid < 0) return true;
    if (this.sheetArr[sid]) return true;
    this.wantedSheets.add(sid);
    return false;
  }

  /**
   * Checks whether an animated clip/sprite has its sheets decoded in VRAM (ignoring leading null frames like Data/559 f00!).
   * If `requireAllIfMaxSheets > 0` and the clip spans <= that many unique sheets (e.g. parachutes = 1..3 sheets),
   * waits for ALL sheets so playback NEVER stalls or blanks mid-animation; otherwise waits for the first `minRealFrames`.
   */
  isSpriteReady(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    minRealFrames = 8,
    requireAllIfMaxSheets = 4,
  ): boolean {
    const cnt = this.frameCount(arch, res);
    if (cnt <= 0) return true;
    let firstSid = -1, secondSid = -1, thirdSid = -1, fourthSid = -1;
    let uniqueCnt = 0;
    let leadAllOk = true;
    let allOk = true;
    let realSeen = 0;
    for (let i = 0; i < cnt; i++) {
      if (!this.fetchFrame(arch, res, i)) continue;
      const sid = this._fr[0];
      if (sid < 0) continue;
      realSeen++;
      const resident = this.sheets.has(sid);
      if (!resident) {
        allOk = false;
        if (realSeen <= minRealFrames) leadAllOk = false;
        this.wantedSheets.add(sid);
      }
      if (sid !== firstSid && sid !== secondSid && sid !== thirdSid && sid !== fourthSid) {
        uniqueCnt++;
        if (uniqueCnt === 1) firstSid = sid;
        else if (uniqueCnt === 2) secondSid = sid;
        else if (uniqueCnt === 3) thirdSid = sid;
        else if (uniqueCnt === 4) fourthSid = sid;
      }
    }
    if (realSeen === 0) return true;
    return uniqueCnt <= requireAllIfMaxSheets ? allOk : leadAllOk;
  }

  isPicResident(path: string): boolean {
    return this.pics.has(path);
  }

  hasPendingUrgent(): boolean {
    return this.wantedPics.size > 0 || this.wantedSheets.size > 0 || this.prefetchedUrgent.size > 0;
  }

  /** Returns the first non-null frame index of a sprite/clip (e.g. 1 for Data/559 whose frame 0 is empty). */
  firstValidFrame(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string): number {
    const cnt = this.frameCount(arch, res);
    for (let i = 0; i < cnt; i++) {
      if (this.fetchFrame(arch, res, i) && this._fr[0] >= 0) return i;
    }
    return 0;
  }

  private pinnedSheets = new Set<number>();

  /** Warms ONLY the single sheet holding `frameIdx` (avoids 250ms blocking sync decode of multi-sheet FLC animations!). */
  warmSpriteFrame(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    immediate = false,
    pinned = false,
  ) {
    if (!this.fetchFrame(arch, res, frameIdx)) return;
    const sid = this._fr[0];
    if (sid < 0) return;
    if (pinned) this.pinnedSheets.add(sid);
    if (!this.sheets.has(sid)) {
      if (immediate) this.loadSheetNow(sid, pinned);
      else this.wantedSheets.add(sid);
    }
  }

  warmSprite(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, immediate = false, pinned = false) {
    if (this.binFrames) {
      const pk = this.lookupBin(arch, res);
      if (pk < 0) return;
      const first = Math.floor(pk / 4096);
      const cnt = pk % 4096;
      const bf = this.binFrames;
      for (let i = 0; i < cnt; i++) {
        const sid = bf[(first + i) * 9];
        if (sid < 0) continue;
        if (pinned) this.pinnedSheets.add(sid);
        if (!this.sheets.has(sid)) {
          if (immediate) this.loadSheetNow(sid, pinned);
          else this.wantedSheets.add(sid);
        }
      }
      return;
    }
    const arr = this.framesOf(arch, res);
    if (!arr) return;
    for (const f of arr) {
      if (!f) continue;
      const sid = f[0];
      if (pinned) this.pinnedSheets.add(sid);
      if (!this.sheets.has(sid)) {
        if (immediate) this.loadSheetNow(sid, pinned);
        else this.wantedSheets.add(sid);
      }
    }
  }

  private loadSheetNow(sid: number, pinned = false): LoadedTex | null {
    const hit = this.sheets.get(sid);
    if (hit) return hit;
    const isPinned = pinned || this.pinnedSheets.has(sid);
    const path = `atlases/s_${sid}.png`;
    this.prefetchedUrgent.delete(path);
    this.prefetchedBg.delete(path);
    const id = host.tex_load(path, 1, isPinned ? 1 : 0);
    if (id <= 0) return null;
    const entry = mkTex(id, host.tex_w(id), host.tex_h(id));
    this.sheets.set(sid, entry);
    this.sheetArr[sid] = entry;
    if (!isPinned) {
      this.texToCleanup.set(id, () => {
        this.sheets.delete(sid);
        this.sheetArr[sid] = undefined;
      });
    }
    return entry;
  }

  private loadPicNow(path: string, pinned = false): LoadedTex | null {
    if (this.pics.has(path)) return this.pics.get(path)!;
    this.prefetchedUrgent.delete(path);
    this.prefetchedBg.delete(path);
    if (!host.pak_exists(path)) {
      this.pics.set(path, null);
      return null;
    }
    const id = host.tex_load(path, 1, pinned ? 1 : 0);
    if (id <= 0) {
      this.pics.set(path, null);
      return null;
    }
    const entry = mkTex(id, host.tex_w(id), host.tex_h(id));
    this.pics.set(path, entry);
    if (!pinned) {
      this.texToCleanup.set(id, () => this.pics.delete(path));
    }
    return entry;
  }

  /** Requests a standalone PAK image; returns LoadedTex once loaded (or loads immediately if `immediate`). */
  pic(path: string, immediate = false, pinned = false): LoadedTex | null {
    if (!path) return null;
    if (this.pics.has(path)) return this.pics.get(path)!;
    if (immediate) return this.loadPicNow(path, pinned);
    this.wantedPics.set(path, pinned);
    return null;
  }

  private _frameSizeOut = { w: 0, h: 0, ax: 0, ay: 0 };

  /** Returns the logical dimensions and anchor of an atlas sprite frame (reusable scratch object, zero GC!). */
  frameSize(arch: 'Data' | 'map' | 'Panel' | 'remake', res: number | string, frameIdx = 0): { w: number; h: number; ax: number; ay: number } | null {
    if (!this.fetchFrame(arch, res, frameIdx)) return null;
    const f = this._fr;
    const o = this._frameSizeOut;
    o.w = f[5];
    o.h = f[6];
    o.ax = f[7];
    o.ay = f[8];
    return o;
  }

  /**
   * Draws an anchored sprite frame at screen position (sx, sy) with zoom factor `zoom`.
   * Hot path: inlined binary index + O(1) sheetArr + direct command-buffer emit (0 nested calls!).
   */
  drawSprite(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    sx: number,
    sy: number,
    zoom = 1,
    color = 0xffffffff,
    additive = false,
    immediate = false,
    flip = false,
  ): boolean {
    if (this.artOverrides && arch === 'Panel') {
      const ov =
        typeof res === 'number' && this.panelOverrideNum
          ? this.panelOverrideNum.get((res << 8) | (frameIdx & 255))
          : this.artOverrides.get(`Panel/${res}/${frameIdx | 0}`);
      if (ov) {
        const tex = this.pic(ov.path, immediate);
        if (tex) {
          const w = ov.lw * zoom;
          const h = ov.lh * zoom;
          if (flip) {
            const left = sx - (ov.lw - ov.ax) * zoom;
            const top = sy - ov.ay * zoom;
            draw.quad4v(tex.id, left, top, left + w, top, left, top + h, left + w, top + h, 1, 0, 0, 1, color, additive);
          } else {
            draw.quad(tex.id, sx - ov.ax * zoom, sy - ov.ay * zoom, w, h, 0, 0, 1, 1, color, additive);
          }
          return true;
        }
        return false;
      }
    }
    const bf = this.binFrames;
    if (bf) {
      const pk =
        typeof res === 'number'
          ? (arch === 'map'
              ? this.binMap
              : arch === 'Data'
                ? this.binData
                : arch === 'Panel'
                  ? this.binPanel
                  : this.binRemake
            ).get(res)
          : this.binStr.get(`${arch}/${res}`);
      if (pk === undefined) return false;
      const cnt = pk & 4095;
      if (cnt <= 0) return false;
      const fi = frameIdx < 0 ? 0 : frameIdx >= cnt ? cnt - 1 : frameIdx | 0;
      const base = ((pk >>> 12) + fi) * 9;
      const sid = bf[base];
      if (sid < 0) return false;
      let sh = this.sheetArr[sid];
      if (!sh) {
        if (immediate) sh = this.loadSheetNow(sid) ?? undefined;
        else this.wantedSheets.add(sid);
        if (!sh) return false;
      }
      const w = bf[base + 5] * zoom;
      const h = bf[base + 6] * zoom;
      if (w > 0 && h > 0 && draw.cmdCount < CMD_CAPACITY) {
        const px = bf[base + 1];
        const py = bf[base + 2];
        const pw = bf[base + 3];
        const ph = bf[base + 4];
        const padX = pw >= 2 ? 0.5 : 0;
        const padY = ph >= 2 ? 0.5 : 0;
        if (flip) {
          const left = sx - (bf[base + 5] - bf[base + 7]) * zoom;
          const top = sy - bf[base + 8] * zoom;
          const u0 = (px + padX) * sh.invW;
          const v0 = (py + padY) * sh.invH;
          const u1 = (px + pw - padX) * sh.invW;
          const v1 = (py + ph - padY) * sh.invH;
          draw.quad4v(sh.id, left, top, left + w, top, left, top + h, left + w, top + h, u1, v0, u0, v1, color, additive);
        } else {
          const tx = (sx - bf[base + 7] * zoom) * 16;
          const ty = (sy - bf[base + 8] * zoom) * 16;
          const o = draw.cmdCount++ * 13;
          const c = draw.cmds;
          c[o] = additive ? 0x100 : 0;
          c[o + 1] = sh.id;
          c[o + 2] = (tx >= 0 ? tx + 0.5 : tx - 0.5) | 0;
          c[o + 3] = (ty >= 0 ? ty + 0.5 : ty - 0.5) | 0;
          c[o + 4] = (w * 16 + 0.5) | 0;
          c[o + 5] = (h * 16 + 0.5) | 0;
          c[o + 6] = ((px + padX) * sh.uScale + 0.5) | 0;
          c[o + 7] = ((py + padY) * sh.vScale + 0.5) | 0;
          c[o + 8] = ((px + pw - padX) * sh.uScale + 0.5) | 0;
          c[o + 9] = ((py + ph - padY) * sh.vScale + 0.5) | 0;
          c[o + 10] = color | 0;
        }
      }
      return true;
    }
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    const sid = f[0], px = f[1], py = f[2], pw = f[3], ph = f[4], ow = f[5], oh = f[6], ax = f[7], ay = f[8];
    let sh = this.sheetArr[sid] ?? null;
    if (!sh) {
      if (immediate) sh = this.loadSheetNow(sid);
      else this.wantedSheets.add(sid);
      if (!sh) return false;
    }
    const padX = pw >= 2 ? 0.5 : 0;
    const padY = ph >= 2 ? 0.5 : 0;
    const u0 = (px + padX) * sh.invW;
    const v0 = (py + padY) * sh.invH;
    const u1 = (px + pw - padX) * sh.invW;
    const v1 = (py + ph - padY) * sh.invH;
    if (flip) {
      const left = sx - (ow - ax) * zoom;
      const top = sy - ay * zoom;
      const w = ow * zoom;
      const h = oh * zoom;
      draw.quad4v(sh.id, left, top, left + w, top, left, top + h, left + w, top + h, u1, v0, u0, v1, color, additive);
    } else {
      draw.quad(sh.id, sx - ax * zoom, sy - ay * zoom, ow * zoom, oh * zoom, u0, v0, u1, v1, color, additive);
    }
    return true;
  }

  /**
   * Draws an atlas sprite frame rotated by `rad` radians around its anchor (or center) using 4-corner quad4v.
   * Safe on both PS Vita SceGxm and desktop software rasterizer (never clips rotated corners!).
   */
  drawSpriteRot(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    sx: number,
    sy: number,
    rad: number,
    zoomX = 1,
    zoomY = zoomX,
    color = 0xffffffff,
    aroundCenter = false,
    immediate = false,
  ): boolean {
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    const sid = f[0], px = f[1], py = f[2], pw = f[3], ph = f[4], ow = f[5], oh = f[6], ax = f[7], ay = f[8];
    let sh = this.sheetArr[sid] ?? null;
    if (!sh) {
      if (immediate) sh = this.loadSheetNow(sid);
      else this.wantedSheets.add(sid);
      if (!sh) return false;
    }
    const padX = pw >= 2 ? 0.5 : 0;
    const padY = ph >= 2 ? 0.5 : 0;
    const u0 = (px + padX) * sh.invW;
    const v0 = (py + padY) * sh.invH;
    const u1 = (px + pw - padX) * sh.invW;
    const v1 = (py + ph - padY) * sh.invH;
    const pivX = aroundCenter ? ow * 0.5 : ax;
    const pivY = aroundCenter ? oh * 0.5 : ay;
    const xL = -pivX * zoomX;
    const xR = (ow - pivX) * zoomX;
    const yT = -pivY * zoomY;
    const yB = (oh - pivY) * zoomY;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const tlx = sx + xL * c - yT * s;
    const tly = sy + xL * s + yT * c;
    const trx = sx + xR * c - yT * s;
    const try_ = sy + xR * s + yT * c;
    const blx = sx + xL * c - yB * s;
    const bly = sy + xL * s + yB * c;
    const brx = sx + xR * c - yB * s;
    const bry = sy + xR * s + yB * c;
    draw.quad4v(sh.id, tlx, tly, trx, try_, blx, bly, brx, bry, u0, v0, u1, v1, color, false);
    return true;
  }

  /**
   * Draws a normalized sub-rectangle [fx0..fx1, fy0..fy1] of an atlas sprite frame fitted into (bx, by, bw, bh).
   * Used for slicing the 5 HD facility icons out of Data#517.4 (355x83 strip)!
   */
  drawSpriteSubInBox(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    fx0: number,
    fy0: number,
    fx1: number,
    fy1: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    color = 0xffffffff,
  ): boolean {
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    const sid = f[0], px = f[1], py = f[2], pw = f[3], ph = f[4], ow = f[5], oh = f[6];
    let sh = this.sheetArr[sid] ?? null;
    if (!sh) {
      this.wantedSheets.add(sid);
      return false;
    }
    const padX = pw * (fx1 - fx0) >= 2 ? 0.5 : 0;
    const padY = ph * (fy1 - fy0) >= 2 ? 0.5 : 0;
    const u0 = (px + pw * fx0 + padX) * sh.invW;
    const v0 = (py + ph * fy0 + padY) * sh.invH;
    const u1 = (px + pw * fx1 - padX) * sh.invW;
    const v1 = (py + ph * fy1 - padY) * sh.invH;
    const subW = Math.max(1, ow * (fx1 - fx0));
    const subH = Math.max(1, oh * (fy1 - fy0));
    const sc = Math.min(bw / subW, bh / subH);
    const dw = subW * sc;
    const dh = subH * sc;
    draw.quad(sh.id, bx + (bw - dw) * 0.5, by + (bh - dh) * 0.5, dw, dh, u0, v0, u1, v1, color);
    return true;
  }

  /**
   * Draws an exact normalized sub-rectangle [fx0..fx1, fy0..fy1] of an atlas sprite frame directly into (dx, dy, dw, dh).
   * Used for zero-jitter sub-region compositing (e.g., Panel#0 tab icons & active right tab over static frame 0).
   */
  drawSpriteSubRect(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    fx0: number,
    fy0: number,
    fx1: number,
    fy1: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    color = 0xffffffff,
  ): boolean {
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    const sid = f[0], px = f[1], py = f[2], pw = f[3], ph = f[4];
    let sh = this.sheetArr[sid] ?? null;
    if (!sh) {
      this.wantedSheets.add(sid);
      return false;
    }
    const padX = pw * (fx1 - fx0) >= 2 ? 0.5 : 0;
    const padY = ph * (fy1 - fy0) >= 2 ? 0.5 : 0;
    const u0 = (px + pw * fx0 + padX) * sh.invW;
    const v0 = (py + ph * fy0 + padY) * sh.invH;
    const u1 = (px + pw * fx1 - padX) * sh.invW;
    const v1 = (py + ph * fy1 - padY) * sh.invH;
    draw.quad(sh.id, dx, dy, dw, dh, u0, v0, u1, v1, color);
    return true;
  }

  /**
   * Draws a sprite fitted & centered inside a UI rectangle (bx, by, bw, bh), ignoring world anchor.
   */
  drawSpriteInBox(
    arch: 'Data' | 'map' | 'Panel' | 'remake',
    res: number | string,
    frameIdx: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    color = 0xffffffff,
    immediate = false,
    fit: 'contain' | 'cover' | 'stretch' = 'contain',
  ): boolean {
    // Period-authentic place override (changan / qingming / nanjing / jiqing places.json)
    if (this.artOverrides && arch === 'Panel') {
      const ov =
        typeof res === 'number' && this.panelOverrideNum
          ? this.panelOverrideNum.get((res << 8) | (frameIdx & 255))
          : this.artOverrides.get(`Panel/${res}/${frameIdx | 0}`);
      if (ov) {
        return this.drawPicInBox(ov.path, bx, by, bw, bh, fit, color, immediate);
      }
    }
    // Remake standalone card (Data/601..609) & tool (Data/614..618) PNG fallback (packed outside atlases!)
    if (arch === 'Data' && typeof res === 'number') {
      if (res >= 601 && res <= 609) {
        return this.drawPicInBox(`maps/remake/cards/${String(res).padStart(4, '0')}.png`, bx, by, bw, bh, fit, color);
      }
      if (res >= 614 && res <= 618) {
        return this.drawPicInBox(`maps/remake/tools/${String(res).padStart(4, '0')}.png`, bx, by, bw, bh, fit, color);
      }
    }
    if (!this.fetchFrame(arch, res, frameIdx)) return false;
    const f = this._fr;
    const sid = f[0], px = f[1], py = f[2], pw = f[3], ph = f[4], ow = f[5], oh = f[6];
    let sh = this.sheetArr[sid] ?? null;
    if (!sh) {
      if (immediate) sh = this.loadSheetNow(sid);
      else this.wantedSheets.add(sid);
      if (!sh) return false;
    }
    // All 511 sprite sheets in rich4.pak carry a dedicated 1px extruded edge-clamp ring (pad=2),
    // so sampling the full [px..px+pw, py..py+ph] range never bleeds neighbors and preserves crisp 1px outer borders!
    let u0 = px * sh.invW;
    let v0 = py * sh.invH;
    let u1 = (px + pw) * sh.invW;
    let v1 = (py + ph) * sh.invH;
    if (fit === 'stretch') {
      draw.quad(sh.id, bx, by, bw, bh, u0, v0, u1, v1, color);
      return true;
    }
    if (fit === 'cover') {
      const boxAr = bw / Math.max(1, bh);
      const srcAr = ow / Math.max(1, oh);
      if (srcAr > boxAr) {
        const keep = boxAr / srcAr;
        const du = (u1 - u0) * (1 - keep) * 0.5;
        u0 += du;
        u1 -= du;
      } else if (srcAr < boxAr) {
        const keep = srcAr / boxAr;
        const dv = (v1 - v0) * (1 - keep) * 0.5;
        v0 += dv;
        v1 -= dv;
      }
      draw.quad(sh.id, bx, by, bw, bh, u0, v0, u1, v1, color);
      return true;
    }
    const sc = Math.min(bw / Math.max(1, ow), bh / Math.max(1, oh));
    const snap = (bx | 0) === bx && (by | 0) === by;
    const dw = snap ? Math.max(1, Math.round(ow * sc)) : ow * sc;
    const dh = snap ? Math.max(1, Math.round(oh * sc)) : oh * sc;
    const dx = snap ? Math.round(bx + (bw - dw) * 0.5) : bx + (bw - dw) * 0.5;
    const dy = snap ? Math.round(by + (bh - dh) * 0.5) : by + (bh - dh) * 0.5;
    draw.quad(sh.id, dx, dy, dw, dh, u0, v0, u1, v1, color);
    return true;
  }

  /** Draws a standalone PAK picture fitted (contain or cover) inside (bx, by, bw, bh). */
  drawPicInBox(
    path: string,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    mode: 'contain' | 'cover' | 'stretch' = 'contain',
    color = 0xffffffff,
    immediate = false,
  ): boolean {
    const tex = this.pic(path, immediate);
    if (!tex) return false;
    if (mode === 'stretch') {
      draw.quad(tex.id, bx, by, bw, bh, 0, 0, 1, 1, color);
      return true;
    }
    if (mode === 'contain') {
      const sc = Math.min(bw / tex.w, bh / tex.h);
      const dw = tex.w * sc;
      const dh = tex.h * sc;
      draw.quad(tex.id, bx + (bw - dw) * 0.5, by + (bh - dh) * 0.5, dw, dh, 0, 0, 1, 1, color);
      return true;
    }
    // cover with UV crop
    const boxAspect = bw / Math.max(1, bh);
    const texAspect = tex.w / Math.max(1, tex.h);
    let u0 = 0;
    let v0 = 0;
    let u1 = 1;
    let v1 = 1;
    if (texAspect > boxAspect) {
      const visW = boxAspect / texAspect;
      u0 = (1 - visW) * 0.5;
      u1 = 1 - u0;
    } else {
      const visH = texAspect / boxAspect;
      v0 = (1 - visH) * 0.5;
      v1 = 1 - v0;
    }
    draw.quad(tex.id, bx, by, bw, bh, u0, v0, u1, v1, color);
    return true;
  }
}

export const bank = new AssetBank();

// ---------------------------------------------------------------------------
// PS Vita Gamepad & Front-Touch Input Manager
// ---------------------------------------------------------------------------
class InputManager {
  held = 0;
  pressed = 0;
  released = 0;
  navPressed = 0; // D-pad | Left-stick 4-way with auto-repeat
  touchDown = false;
  touchPressed = false;
  touchReleased = false;
  touchX = 0;
  touchY = 0;
  touchDx = 0;
  touchDy = 0;
  tapX = -1;
  tapY = -1;
  tapped = false;
  lx = 0;
  ly = 0;
  rx = 0;
  ry = 0;
  frameSerial = 0;
  dbgOverlay = false;

  /** true = Asian PS Vita default (○ Confirm, × Cancel); false = Western (× Confirm, ○ Cancel). */
  circleConfirm = true;

  private touchStartX = 0;
  private touchStartY = 0;
  private touchDragDist = 0;
  private navHeldDir = 0;
  private navRepeatDue = 0;

  constructor() {
    try {
      const v = localStorage.getItem('rich4.vita.confirm');
      if (v === 'cross') this.circleConfirm = false;
    } catch {
      /* default circle */
    }
  }

  setCircleConfirm(circle: boolean) {
    this.circleConfirm = circle;
    try {
      localStorage.setItem('rich4.vita.confirm', circle ? 'circle' : 'cross');
    } catch {
      /* ignore */
    }
  }

  get confirmLabel(): string {
    return this.circleConfirm ? '○' : '×';
  }

  get cancelLabel(): string {
    return this.circleConfirm ? '×' : '○';
  }

  get confirmIcon(): VitaIconName {
    return this.circleConfirm ? 'circle' : 'cross';
  }

  get cancelIcon(): VitaIconName {
    return this.circleConfirm ? 'cross' : 'circle';
  }

  /** True only after a genuine touch drag (>= 10px), preventing 1-6px tap jitter from aborting camera glides. */
  get isDragging(): boolean {
    return this.touchDown && this.touchDragDist >= 10;
  }

  update(nowMs: number) {
    const ib = host.input;
    this.held = ib[0];
    this.pressed = ib[1];
    this.released = ib[2];
    this.touchDown = ib[3] !== 0;
    this.touchPressed = ib[4] !== 0;
    this.touchReleased = ib[5] !== 0;
    this.touchX = ib[6];
    this.touchY = ib[7];
    this.touchDx = ib[8];
    this.touchDy = ib[9];
    const lsHeld = ib[10];
    const lsPressed = ib[11];
    this.lx = ib[14] / 1000;
    this.ly = ib[15] / 1000;
    this.rx = ib[16] / 1000;
    this.ry = ib[17] / 1000;
    this.frameSerial = ib[18];
    this.dbgOverlay = ib[19] !== 0;

    // Track tap vs drag on front touchscreen
    this.tapped = false;
    this.tapX = -1;
    this.tapY = -1;
    if (this.touchPressed) {
      this.touchStartX = this.touchX;
      this.touchStartY = this.touchY;
      this.touchDragDist = 0;
    } else if (this.touchDown) {
      this.touchDragDist += Math.hypot(this.touchDx, this.touchDy);
    } else if (this.touchReleased) {
      const totalSpan = Math.hypot(this.touchX - this.touchStartX, this.touchY - this.touchStartY);
      if (this.touchDragDist < 18 && totalSpan < 18) {
        this.tapped = true;
        this.tapX = this.touchX;
        this.tapY = this.touchY;
      }
    }

    // D-pad + Left Stick 4-way navigation with auto-repeat
    const dirMask = BTN.UP | BTN.DOWN | BTN.LEFT | BTN.RIGHT;
    const rawDirHeld = (this.held | lsHeld) & dirMask;
    const rawDirPress = (this.pressed | lsPressed) & dirMask;
    this.navPressed = rawDirPress;
    if (rawDirPress) {
      this.navHeldDir = rawDirPress;
      this.navRepeatDue = nowMs + 240;
    } else if (rawDirHeld && (rawDirHeld & this.navHeldDir)) {
      if (nowMs >= this.navRepeatDue) {
        this.navPressed = this.navHeldDir;
        this.navRepeatDue = nowMs + 85;
      }
    } else {
      this.navHeldDir = rawDirHeld;
      this.navRepeatDue = nowMs + 240;
    }
  }

  get confirm(): boolean {
    const bit = this.circleConfirm ? BTN.CIRCLE : BTN.CROSS;
    return (this.pressed & bit) !== 0;
  }

  get cancel(): boolean {
    const bit = this.circleConfirm ? BTN.CROSS : BTN.CIRCLE;
    return (this.pressed & bit) !== 0;
  }

  get up(): boolean {
    return (this.navPressed & BTN.UP) !== 0;
  }
  get down(): boolean {
    return (this.navPressed & BTN.DOWN) !== 0;
  }
  get left(): boolean {
    return (this.navPressed & BTN.LEFT) !== 0;
  }
  get right(): boolean {
    return (this.navPressed & BTN.RIGHT) !== 0;
  }
  get dirX(): number {
    return (this.right ? 1 : 0) - (this.left ? 1 : 0);
  }
  get dirY(): number {
    return (this.down ? 1 : 0) - (this.up ? 1 : 0);
  }

  btnPressed(mask: number): boolean {
    return (this.pressed & mask) !== 0;
  }

  btnHeld(mask: number): boolean {
    return (this.held & mask) !== 0;
  }

  /** Checks if a clean touch tap landed inside rectangle (x, y, w, h). */
  hitTap(x: number, y: number, w: number, h: number): boolean {
    return this.tapped && this.tapX >= x && this.tapX <= x + w && this.tapY >= y && this.tapY <= y + h;
  }

  /** Consumes the current frame's tap so underlying layers don't also trigger. */
  consumeTap() {
    this.tapped = false;
  }
}

export const input = new InputManager();
