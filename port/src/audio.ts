/**
 * PS Vita Native Audio Manager:
 * - DirectSound-like SFX slots via __r4.sound_reg / __r4.sound_play / __r4.sound_stop
 * - Single-channel Character Speech acting via __r4.speech_play (1,374 Speaking.mkf lines)
 * - Rotating BGM tracks + stacked screen themes via __r4.music_play / __r4.music_push / __r4.music_pop
 */
import { host } from './bridge';
import { CARD_LINES, EVENT_LINES, TOOL_LINES } from '../../upstream/game/src/ui/lines';
import { CARD_VOICE, EVENT_VOICE, TOOL_VOICE, VOICE_TEXT } from '../../upstream/game/src/ui/voices';

export const BGM = ['rich08', 'rich16', 'rich17', 'rich18', 'rich19', 'rich20', 'rich21', 'rich22'] as const;
export const THEMES = [
  'midi01', 'midi02', 'midi03', 'midi04', 'midi05', 'midi06', 'midi07', 'midi08', 'midi09', 'midi10',
  'midi11', 'midi12', 'midi13', 'midi14-1', 'midi14-2', 'midi15', 'midi16',
] as const;

export const Theme = {
  title: 0, setup: 1, bankrupt: 2, bank: 4, auction: 5, shop: 6, lottery: 6, ending: 6,
  magic: 7, draw: 8, monthly: 9, gifts: 10, balloons: 11, penguin: 12, christmas: 13,
  newYear: 14, prison: 15, hospital: 16,
} as const;

export const Ui = { hover: 0, click: 1, yes: 2, no: 4, error: 3 } as const;

export const Sfx = {
  key: 7, slider: 9, dice: 10, demolishCar: 15, bombTick: 32, roadblock: 33, mine: 34, gift: 35,
  chest: 36, doll: 38, magic: 39, special: 43, walk: 44, scooter: 45, car: 46, boat: 47,
  points: 48, buyLand: 49, build: 50, slot: 51, wheel: 52, truck: 53, godLeaves: 54, rent: 55,
  turn: 56, cardUse: 62, monthly: 27, monthlyLow: 28, monthlyHigh: 60, lotteryBuy: 31,
  drawStart: 57, drawEnd: 58, auctionBid: 63, auctionHammer: 29, stockBuy: 40, stockSell: 41,
  stockTicker: 61, deathSummon: 59, fireworks: 90, robot: 91, ambulance: 92, police: 94,
  dogFight: 93, dogBike: 85, devilDust: 95, airplane: 96, ufo: 84, alienMonster: 84,
  alienAttack: 86, gas: 87, tornado: 88, typhoon: 89, missile: 81, nuke: 83, smallBlast: 82,
  demolishCard: 97, monsterCard: 80, couponFlip: 98, cardFlip: 99, bankrupt: 100,
  gameOver: 101, santa: 114,
} as const;

export const GOD_SOUND: Record<number, number> = {
  1: 102, 2: 103, 3: 104, 4: 105, 5: 106, 6: 107, 7: 108, 8: 109, 9: 110, 10: 112, 12: 111, 15: 113,
};

const SFX_VOL_TABLE = [0, 64, 120, 176, 235];
const VOICE_VOL_TABLE = [0, 72, 136, 192, 250];
const MUSIC_VOL_TABLE = [0, 96, 140, 175, 210];

const norm = (s: string) =>
  s
    .replace(/\s+/g, '')
    .replace(/[∼~〜]/g, '～')
    .replace(/[．.。…]+/g, '…')
    .replace(/[！!]/g, '！')
    .replace(/[？?]/g, '？');

const BY_TEXT = new Map<string, number>();
const PATTERNS: [RegExp, number][] = [];
let voiceIndexReady = false;
function ensureVoiceIndex() {
  if (voiceIndexReady) return;
  voiceIndexReady = true;
  for (const [id, text] of VOICE_TEXT) {
    const n = norm(text);
    if (!BY_TEXT.has(n)) BY_TEXT.set(n, id);
    if (/%[ds]/.test(text)) {
      const re = n
        .split(/%[ds]/)
        .map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.+?');
      PATTERNS.push([new RegExp(`^${re}$`), id]);
    }
  }
}

export function voiceOf(text: string): number | undefined {
  ensureVoiceIndex();
  const n = norm(text);
  const id = BY_TEXT.get(n);
  if (id !== undefined) return id;
  for (const [re, v] of PATTERNS) if (re.test(n)) return v;
  return undefined;
}

export function characterVoice(character: number, text: string): number | undefined {
  const n = norm(text);
  for (const [L, V] of [
    [EVENT_LINES, EVENT_VOICE],
    [TOOL_LINES, TOOL_VOICE],
    [CARD_LINES, CARD_VOICE],
  ] as const) {
    const row = L[character] ?? [];
    for (let i = 0; i < row.length; i++) {
      if (row[i] && norm(row[i]!) === n && (V[character]?.[i] ?? -1) >= 0) {
        return V[character][i];
      }
    }
  }
  return undefined;
}

export function boardVoice(kind: 'news' | 'fate', id: number, mapId: number): number | undefined {
  if (id < 0) return undefined;
  if (kind === 'news') return id < 36 ? 149 + id : undefined;
  return id < 33 ? 185 + id : id < 37 ? 218 + 4 * (mapId & 3) + id - 33 : undefined;
}

export interface AudioSettings {
  music: number; // 0..4
  sfx: number;   // 0..4
  voice: number; // 0..4
  mute: boolean;
}

interface Manifest {
  effect: Record<string, [number, number]>;
  voice: Record<string, [number, number]>;
  music: Record<string, number>;
}

class AudioMgr {
  settings: AudioSettings = { music: 4, sfx: 4, voice: 4, mute: false };
  private manifest: Manifest | null = null;
  private registeredSfx = new Set<number>();
  private registeredPaths = new Set<string>();
  private holidayActive = false;
  private curMusicPath = '';
  private bgmIdx = 0;
  private bgmTracks: string[] = BGM.map(n => `audio/music/${n}.mp3`);
  private themeDepth = 0;
  private lastWxRain = -1;
  private lastWxWind = -1;

  init() {
    try {
      const saved = JSON.parse(localStorage.getItem('rich4.audio') ?? 'null') as Partial<AudioSettings> | null;
      if (saved) this.settings = { ...this.settings, ...saved };
    } catch {
      /* defaults */
    }
    const raw = host.read_text('audio/manifest.json');
    if (raw) {
      try {
        this.manifest = JSON.parse(raw);
      } catch {
        /* ignore */
      }
    }
  }

  saveSettings() {
    try {
      localStorage.setItem('rich4.audio', JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
    host.music_vol(this.musicVol());
    if (this.sfxVol() <= 0) {
      this.setWeather(0, 0, false);
    }
  }

  /**
   * Drives the native C procedural weather synthesizer (rain, gusty wind, rolling thunder).
   * Values are 0..1 normalized intensities scaled by SFX volume & mute state.
   */
  setWeather(rain01: number, wind01: number, thunder = false) {
    const sv = this.sfxVol();
    const rain = sv > 0 ? Math.max(0, Math.min(255, Math.round(rain01 * sv))) : 0;
    const wind = sv > 0 ? Math.max(0, Math.min(255, Math.round(wind01 * sv))) : 0;
    const th = sv > 0 && thunder ? Math.max(80, Math.min(255, sv)) : 0;
    if (th > 0 || rain !== this.lastWxRain || wind !== this.lastWxWind) {
      this.lastWxRain = rain;
      this.lastWxWind = wind;
      host.weather_audio?.(rain, wind, th);
    }
  }

  private sfxVol(): number {
    if (this.settings.mute) return 0;
    return SFX_VOL_TABLE[Math.max(0, Math.min(4, this.settings.sfx))] ?? 180;
  }

  private voiceVol(): number {
    if (this.settings.mute) return 0;
    return VOICE_VOL_TABLE[Math.max(0, Math.min(4, this.settings.voice))] ?? 220;
  }

  private musicVol(): number {
    if (this.settings.mute) return 0;
    return MUSIC_VOL_TABLE[Math.max(0, Math.min(4, this.settings.music))] ?? 180;
  }

  ui(kind: keyof typeof Ui) {
    this.sfx(Ui[kind]);
  }

  sfx(id: number, loop = false) {
    const vol = this.sfxVol();
    if (vol <= 0 || id < 0) return;
    const key = `e_${id}`;
    if (!this.registeredSfx.has(id)) {
      const pad = String(id).padStart(4, '0');
      const path = `audio/effect/${pad}.ogg`;
      if (!host.pak_exists(path)) return;
      host.sound_reg(key, path);
      this.registeredSfx.add(id);
    }
    host.sound_play(key, loop ? 1 : 0, vol);
  }

  /** Plays a named OGG sound effect directly from PAK (e.g. casino_*.ogg, changan/sfx/*.ogg). */
  sfxPath(path: string, loop = false): boolean {
    const vol = this.sfxVol();
    if (vol <= 0 || !path) return false;
    if (!this.registeredPaths.has(path)) {
      if (!host.pak_exists(path)) return false;
      host.sound_reg(path, path);
      this.registeredPaths.add(path);
    }
    host.sound_play(path, loop ? 1 : 0, vol);
    return true;
  }

  /** Plays Chang'an / Qingming regional SFX (maps/remake/changan/sfx/<name>.ogg) with fallback. */
  cnSfx(name: string, fallbackSfx?: number) {
    if (!this.sfxPath(`maps/remake/changan/sfx/${name}.ogg`) && fallbackSfx !== undefined) {
      this.sfx(fallbackSfx);
    }
  }

  stopSfxPath(path: string) {
    host.sound_stop(path);
  }

  stopSfx(id?: number) {
    if (id === undefined) host.sound_stop(null);
    else host.sound_stop(`e_${id}`);
  }

  stop(id?: number) {
    this.stopSfx(id);
  }

  speak(voiceId: number | undefined): number {
    if (voiceId === undefined || voiceId < 0) return 0;
    const vol = this.voiceVol();
    const pad = String(voiceId).padStart(4, '0');
    const path = `audio/voice/${pad}.ogg`;
    if (vol > 0 && host.pak_exists(path)) {
      host.speech_play(path, vol);
    }
    // manifest.json voice entries are keyed by decimal id ("0".."1373") with [sampleRate, sampleCount]!
    const meta = this.manifest?.voice?.[String(voiceId)] ?? this.manifest?.voice?.[pad];
    if (meta && meta[0] > 0 && meta[1] > 0) {
      const ms = Math.round((meta[1] / meta[0]) * 1000);
      if (Number.isFinite(ms) && ms > 0) return Math.max(400, Math.min(10000, ms));
    }
    return 1200;
  }

  speakLine(character: number | undefined, text: string): number {
    const vid = (character !== undefined ? characterVoice(character, text) : undefined) ?? voiceOf(text);
    return this.speak(vid);
  }

  stopSpeech() {
    host.speech_stop();
  }

  setMapBgm(mapId: number, useExclusive = true, cleanQuality = false) {
    let custom: string[] = [];
    if (useExclusive) {
      if (mapId === 107) {
        const suf = cleanQuality ? '-clean.mp3' : '.mp3';
        custom = [
          `maps/remake/jiqing/music/jq-march${suf}`,
          `maps/remake/jiqing/music/jq-anthem${suf}`,
          `maps/remake/jiqing/music/jq-folk${suf}`,
          `maps/remake/jiqing/music/jq-opera-a${suf}`,
          `maps/remake/jiqing/music/jq-opera-b${suf}`,
        ];
      } else if (mapId === 110) {
        custom = [
          'maps/remake/changan/music/cn-bgm-stroll.mp3',
          'maps/remake/changan/music/cn-bgm-market.mp3',
          'maps/remake/changan/music/cn-bgm-qujiang.mp3',
          'maps/remake/changan/music/cn-bgm-lantern.mp3',
          'maps/remake/changan/music/cn-bgm-fortune-a.mp3',
          'maps/remake/changan/music/cn-bgm-fortune-b.mp3',
        ];
      } else if (mapId === 111) {
        custom = [
          'maps/remake/qingming/music/qm-bgm-bianhe.mp3',
          'maps/remake/qingming/music/qm-bgm-yeshi.mp3',
          'maps/remake/qingming/music/qm-bgm-wazi.mp3',
          'maps/remake/qingming/music/qm-bgm-hongqiao.mp3',
          'maps/remake/qingming/music/qm-bgm-jinming.mp3',
          'maps/remake/qingming/music/qm-bgm-liangshan.mp3',
        ];
      } else if (mapId === 112) {
        custom = [
          'maps/remake/nanjing/music/ss-city-qinhuai.mp3',
          'maps/remake/nanjing/music/ss-city-market.mp3',
          'maps/remake/nanjing/music/ss-city-capital.mp3',
          'maps/remake/nanjing/music/ss-city-shipyard.mp3',
        ];
      } else if (mapId === 113) {
        custom = [
          'maps/remake/nanjing/music/ss-sea-sail.mp3',
          'maps/remake/nanjing/music/ss-sea-nanyang.mp3',
          'maps/remake/nanjing/music/ss-sea-indian.mp3',
          'maps/remake/nanjing/music/ss-sea-arabia.mp3',
          'maps/remake/nanjing/music/ss-sea-home.mp3',
        ];
      }
    }
    const existing = custom.filter(p => host.pak_exists(p));
    this.bgmTracks = existing.length > 0 ? existing : BGM.map(n => `audio/music/${n}.mp3`);
    this.bgmIdx = 0;
  }

  /** Pushes a regional exclusive MP3 screen theme (e.g. cn-exam, qm-tiger) when present in PAK. */
  pushMusicPath(path: string): boolean {
    if (this.holidayActive || !path || !host.pak_exists(path)) return false;
    if (this.themeDepth === 0) {
      host.music_push(path, this.musicVol());
      this.themeDepth = 1;
      this.curMusicPath = path;
    } else if (this.curMusicPath !== path) {
      host.music_play(path, this.musicVol());
      this.curMusicPath = path;
    }
    return true;
  }

  /** Plays the map's short regional fanfare jingle (e.g. after 穿越 intro or ending). */
  playFanfare(mapId: number, useExclusive = true, cleanQuality = false) {
    if (!useExclusive || this.musicVol() <= 0) return;
    let path = '';
    if (mapId === 107) path = `maps/remake/jiqing/music/jq-fanfare${cleanQuality ? '-clean.mp3' : '.mp3'}`;
    else if (mapId === 110) path = 'maps/remake/changan/music/cn-fanfare.mp3';
    else if (mapId === 111) path = 'maps/remake/qingming/music/qm-fanfare.mp3';
    else if (mapId === 112 || mapId === 113) path = 'maps/remake/nanjing/music/ss-fanfare.mp3';
    if (path && host.pak_exists(path)) {
      host.music_play(path, this.musicVol());
      this.curMusicPath = path;
    }
  }

  swapMapBgm(mapId: number, useExclusive = true, cleanQuality = false) {
    const prevIdx = this.bgmIdx;
    this.setMapBgm(mapId, useExclusive, cleanQuality);
    if (this.bgmTracks.length > 0) {
      this.bgmIdx = prevIdx % this.bgmTracks.length;
      if (this.themeDepth === 0) {
        const path = this.bgmTracks[this.bgmIdx];
        this.curMusicPath = path;
        host.music_play(path, this.musicVol());
      }
    }
  }

  get bgmCount(): number {
    return this.bgmTracks.length;
  }

  get curBgmIndex(): number {
    if (this.themeDepth !== 0 || !this.bgmTracks.length) return -1;
    const cur = this.bgmTracks[this.bgmIdx % this.bgmTracks.length];
    return cur === this.curMusicPath ? this.bgmIdx % this.bgmTracks.length : -1;
  }

  playBgmTrack(idx: number) {
    if (!this.bgmTracks.length) return;
    this.themeDepth = 0;
    this.bgmIdx = ((idx % this.bgmTracks.length) + this.bgmTracks.length) % this.bgmTracks.length;
    const path = this.bgmTracks[this.bgmIdx];
    this.curMusicPath = path;
    host.music_play(path, this.musicVol());
  }

  playBgm(next = false) {
    this.themeDepth = 0;
    if (!this.bgmTracks.length) return;
    if (next) this.bgmIdx = (this.bgmIdx + 1) % this.bgmTracks.length;
    const path = this.bgmTracks[this.bgmIdx % this.bgmTracks.length];
    if (path === this.curMusicPath) {
      host.music_vol(this.musicVol());
      return;
    }
    this.curMusicPath = path;
    host.music_play(path, this.musicVol());
  }

  playTheme(themeIdx: number) {
    const name = THEMES[themeIdx];
    if (!name) return;
    const path = `audio/music/${name}.mp3`;
    this.holidayActive = name === 'midi14-1' || name === 'midi14-2';
    this.themeDepth = 0;
    if (path === this.curMusicPath) return;
    this.curMusicPath = path;
    host.music_play(path, this.musicVol());
  }

  /** Plays holiday music (Dec 25 Christmas / Lunar 1/1 New Year) or clears holiday lock on normal days. */
  checkHoliday(themeIdx: number | null) {
    if (themeIdx !== null) {
      this.playTheme(themeIdx);
    } else if (this.holidayActive) {
      this.holidayActive = false;
      this.playBgm(false);
    }
  }

  pushTheme(themeIdx: number) {
    // Upstream audio.ts:672: keep holiday BGM uninterrupted by shop/magic/bank themes
    if (this.holidayActive) return;
    const name = THEMES[themeIdx];
    if (!name) return;
    const path = `audio/music/${name}.mp3`;
    if (this.themeDepth === 0) {
      host.music_push(path, this.musicVol());
      this.themeDepth = 1;
      this.curMusicPath = path;
    } else if (this.curMusicPath !== path) {
      host.music_play(path, this.musicVol());
      this.curMusicPath = path;
    }
  }

  popTheme() {
    if (this.themeDepth > 0) {
      this.themeDepth = 0;
      host.music_pop(this.musicVol());
      this.curMusicPath = this.bgmTracks[this.bgmIdx % this.bgmTracks.length] ?? '';
    }
  }

  stopMusic() {
    this.holidayActive = false;
    this.themeDepth = 0;
    this.curMusicPath = '';
    host.music_stop();
  }
}

export const audio = new AudioMgr();

/** Upstream cn-sound.ts parity helper backed by 13 real Chang'an/Qingming/Shengshi OGG clips in PAK. */
const CN_SFX_FALLBACK: Record<string, number> = {
  crow: Sfx.special,
  flap: Sfx.cardFlip,
  peck: Sfx.key,
  kick: Sfx.smallBlast,
  special: Sfx.special,
  ko: Sfx.smallBlast,
  cheer: Sfx.monthlyHigh,
  coins: Sfx.points,
  boo: Sfx.monthlyLow,
  hall: Sfx.dice,
  rattle: Sfx.dice,
  land: Sfx.auctionHammer,
  whoosh: Sfx.cardFlip,
};

export function cnSound(name: string) {
  if (!audio.sfxPath(`maps/remake/changan/sfx/${name}.ogg`)) {
    const fb = CN_SFX_FALLBACK[name];
    if (fb !== undefined) audio.sfx(fb);
  }
}

/** Upstream casino-sfx.ts parity helper backed by pre-baked exact-waveform OGG clips in PAK. */
export const casinoSfx = {
  deal() { if (!audio.sfxPath('audio/effect/casino_deal.ogg')) audio.sfx(Sfx.cardFlip); },
  flip() { if (!audio.sfxPath('audio/effect/casino_flip.ogg')) audio.sfx(Sfx.cardFlip); },
  slam() { if (!audio.sfxPath('audio/effect/casino_slam.ogg')) audio.sfx(Sfx.auctionHammer); },
  toss() { if (!audio.sfxPath('audio/effect/casino_toss.ogg')) audio.sfx(Sfx.cardFlip); },
  squeeze() { if (!audio.sfxPath('audio/effect/casino_squeeze.ogg')) audio.sfx(Sfx.key); },
  chips() { if (!audio.sfxPath('audio/effect/casino_chips.ogg')) audio.sfx(Sfx.points); },
  win(big = false) {
    if (!audio.sfxPath(big ? 'audio/effect/casino_win_big.ogg' : 'audio/effect/casino_win.ogg')) {
      audio.sfx(big ? Sfx.fireworks : Sfx.monthlyHigh);
    }
    if (big) audio.sfx(Sfx.fireworks);
  },
  lose() { if (!audio.sfxPath('audio/effect/casino_lose.ogg')) audio.sfx(Sfx.rent); },
};
