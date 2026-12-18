/**
 * 1:1 Upstream Android 1.4.2 Map Loading Transition Screen (ui/loading.ts + ui/loading.css + ui/board-preload.ts).
 * Covers the board while all core sprites, dice sheets, character sheets, map ground tiles & initial parachute clips
 * decode asynchronously on Core 1/2, animating a smooth 60 FPS candy progress bar + rotating gameplay tips,
 * then cross-fading smoothly (280ms ease-out) onto a 100% complete, hitch-free board.
 */
import { argb, bank, draw, host, SCREEN_H, SCREEN_W, T, texts } from './bridge';

const TIPS = [
  '同一條街的土地買得越多，過路費收得越多。',
  '點券可以在道具店換道具，卡片可以在自己的回合使用。',
  '經過銀行時可以存款、提款，身上現金不夠時記得去領。',
  '輪到自己時可以拖動、旋轉地圖，點一下地圖可以查看地點資料。',
  '系統裡的「地圖」可以切換地面的畫風。',
  '房子蓋得越高，別人停下來要付的過路費越高。',
];

export interface PreloadManifest {
  previewPath: string;
  groundTiles: string[];
  coreSprites: ['Data' | 'map' | 'Panel', number, boolean][];
  clipSprites: ['Data', number][];
}

export class MapLoadingOverlay {
  private readonly name: string;
  private readonly sub: string;
  private readonly manifest: PreloadManifest;
  private readonly onReady: () => void;
  private readonly minShowMs: number;
  private readonly maxWaitMs = 5500;

  private phase: 'sprites' | 'ground' | 'clips' | 'closing' | 'done' = 'sprites';
  private startMs: number;
  private closeStartMs = 0;
  private tipIndex = Math.floor(Math.random() * TIPS.length);
  private tipChangedAt: number;
  private targetPct = 0.04;
  private shownPct = 0;
  private what = '準備中…';
  private spritesQueued = false;
  private groundQueued = false;
  private clipsQueued = false;
  private readyFired = false;
  private spritesDone: Uint8Array;
  private spritesDoneN = 0;
  private groundDone: Uint8Array;
  private groundDoneN = 0;
  private clipsDone: Uint8Array;
  private clipsDoneN = 0;

  constructor(
    name: string,
    sub: string,
    manifest: PreloadManifest,
    onReady: () => void,
    minShowMs = 460,
  ) {
    this.name = name;
    this.sub = sub;
    this.manifest = manifest;
    this.onReady = onReady;
    this.minShowMs = minShowMs;
    this.spritesDone = new Uint8Array(manifest.coreSprites.length);
    this.groundDone = new Uint8Array(manifest.groundTiles.length);
    this.clipsDone = new Uint8Array(manifest.clipSprites.length);
    const now = host.now();
    this.startMs = now;
    this.tipChangedAt = now;
    // Ensure preview backdrop is resident immediately for Frame 0 of the loading screen
    if (manifest.previewPath) bank.pic(manifest.previewPath, true, true);
  }

  get isDone(): boolean {
    return this.phase === 'done';
  }

  /** True once loading finished and the 280ms fade-out curtain is revealing the live board underneath. */
  get isRevealing(): boolean {
    return this.phase === 'closing';
  }

  /** Force-disposes cleanly if user leaves to title or starts another session mid-load. */
  dispose() {
    this.phase = 'done';
    this.readyFired = true;
  }

  update(dtMs: number, nowMs: number) {
    if (this.phase === 'done') return;

    if (nowMs - this.tipChangedAt >= 4200) {
      this.tipChangedAt = nowMs;
      this.tipIndex = (this.tipIndex + 1) % TIPS.length;
    }

    const elapsed = nowMs - this.startMs;
    const timedOut = elapsed >= this.maxWaitMs;

    if (this.phase === 'sprites') {
      this.what = '載入角色與建築…';
      const list = this.manifest.coreSprites;
      if (!this.spritesQueued) {
        this.spritesQueued = true;
        for (let i = 0; i < list.length; i++) {
          const entry = list[i];
          bank.warmSprite(entry[0], entry[1], false, entry[2]);
        }
      }
      for (let i = 0; i < list.length; i++) {
        if (this.spritesDone[i]) continue;
        const entry = list[i];
        if (bank.isSpriteReady(entry[0], entry[1], 4, 4)) {
          this.spritesDone[i] = 1;
          this.spritesDoneN++;
        }
      }
      const f = list.length > 0 ? this.spritesDoneN / list.length : 1;
      this.targetPct = Math.max(this.targetPct, 0.08 + f * 0.42);
      if (f >= 1 || timedOut) {
        this.phase = 'ground';
      }
    } else if (this.phase === 'ground') {
      this.what = '載入地圖地面…';
      const tiles = this.manifest.groundTiles;
      if (!this.groundQueued) {
        this.groundQueued = true;
        for (let i = 0; i < tiles.length; i++) {
          const p = tiles[i];
          if (bank.isPicResident(p)) {
            this.groundDone[i] = 1;
            this.groundDoneN++;
          } else {
            bank.pic(p, false, true);
          }
        }
      }
      for (let i = 0; i < tiles.length; i++) {
        if (this.groundDone[i]) continue;
        if (bank.isPicResident(tiles[i])) {
          this.groundDone[i] = 1;
          this.groundDoneN++;
        }
      }
      const f = tiles.length > 0 ? this.groundDoneN / tiles.length : 1;
      this.targetPct = Math.max(this.targetPct, 0.50 + f * 0.36);
      if (f >= 1 || timedOut) {
        this.phase = 'clips';
      }
    } else if (this.phase === 'clips') {
      const clips = this.manifest.clipSprites;
      if (clips.length > 0) {
        this.what = '預載出場動畫…';
        if (!this.clipsQueued) {
          this.clipsQueued = true;
          for (let i = 0; i < clips.length; i++) {
            const entry = clips[i];
            bank.warmSprite(entry[0], entry[1], false, false);
          }
        }
        for (let i = 0; i < clips.length; i++) {
          if (this.clipsDone[i]) continue;
          const entry = clips[i];
          if (bank.isSpriteReady(entry[0], entry[1], 8, 4)) {
            this.clipsDone[i] = 1;
            this.clipsDoneN++;
          }
        }
        const f = this.clipsDoneN / clips.length;
        this.targetPct = Math.max(this.targetPct, 0.86 + f * 0.14);
        if ((f >= 1 && elapsed >= this.minShowMs) || timedOut) {
          this.beginClose(nowMs);
        }
      } else {
        this.targetPct = 1;
        if (elapsed >= this.minShowMs || timedOut) {
          this.beginClose(nowMs);
        }
      }
    }

    // Silky smooth bar fill interpolation (60 FPS exponential ease)
    const dtS = Math.max(0.004, Math.min(0.05, dtMs * 0.001));
    const fillK = 1 - Math.exp(-dtS * 11);
    const goal = this.phase === 'closing' ? 1 : this.targetPct;
    this.shownPct = Math.abs(goal - this.shownPct) < 0.003 ? goal : this.shownPct + (goal - this.shownPct) * fillK;

    if (this.phase === 'closing') {
      const outU = (nowMs - this.closeStartMs) / 280;
      if (outU >= 1) {
        this.phase = 'done';
        if (!this.readyFired) {
          this.readyFired = true;
          this.onReady();
        }
      }
    }
  }

  private beginClose(nowMs: number) {
    this.targetPct = 1;
    this.shownPct = 1;
    this.what = '完成';
    this.phase = 'closing';
    this.closeStartMs = nowMs;
  }

  render(nowMs: number) {
    if (this.phase === 'done') return;

    // Smooth 280ms ease-out fade-out (.boot.out) revealing the 100% loaded live board underneath
    let fade = 1;
    if (this.phase === 'closing') {
      const u = Math.max(0, Math.min(1, (nowMs - this.closeStartMs) / 280));
      fade = 1 - (1 - Math.pow(1 - u, 2));
    }
    const a255 = Math.round(fade * 255);
    if (a255 <= 2) return;

    // 1. Full-screen deep teal backdrop + dimmed map preview (.boot + .boot-bg)
    draw.gradRectV(0, 0, SCREEN_W, SCREEN_H, argb(a255, 21, 90, 96), argb(a255, 11, 36, 39), 12);
    if (this.manifest.previewPath) {
      bank.drawPicInBox(this.manifest.previewPath, -20, -20, SCREEN_W + 40, SCREEN_H + 40, 'cover', argb(Math.round(fade * 140), 255, 255, 255));
    }
    draw.rect(0, 0, SCREEN_W, SCREEN_H, argb(Math.round(fade * 128), 8, 28, 34));

    // 2. Landscape 2-column candy blue .boot-card (exact loading.css:30-39 layout!)
    const cw = 636;
    const ch = 264;
    const cx = Math.round((SCREEN_W - cw) * 0.5);
    const cy = Math.round((SCREEN_H - ch) * 0.5 + 10);
    const midX = cx + cw * 0.5;

    // 3D drop shadow + purple outer ring + golden-orange frame + candy blue vertical gradient
    draw.roundRect(cx - 4, cy + 8, cw + 8, ch + 4, 30, argb(Math.round(fade * 125), 0, 0, 0));
    draw.roundRect(cx - 4, cy + 4, cw + 8, ch + 4, 30, argb(a255, 75, 29, 120));
    draw.roundRect(cx - 4, cy - 4, cw + 8, ch + 8, 30, argb(a255, 138, 59, 209));
    draw.roundRect(cx, cy, cw, ch, 26, argb(a255, 255, 162, 31));
    draw.roundRectGradV(cx + 5, cy + 5, cw - 10, ch - 10, 21, argb(a255, 75, 149, 245), argb(a255, 23, 70, 158), argb(a255, 33, 96, 207));
    draw.strokeRoundRect(cx + 11, cy + 11, cw - 22, ch - 22, 17, 1.8, argb(Math.round(fade * 115), 255, 255, 255));

    // Top Candy Ribbon Banner (載入地圖) straddling card top border
    const ribW = 196;
    const ribH = 38;
    const ribX = Math.round(midX - ribW * 0.5);
    const ribY = cy - 20;
    draw.roundRect(ribX, ribY + 3, ribW, ribH, 19, argb(Math.round(fade * 150), 108, 32, 0));
    draw.roundRect(ribX, ribY, ribW, ribH, 19, argb(a255, 255, 242, 168));
    draw.roundRectGradV(ribX + 2.5, ribY + 2.5, ribW - 5, ribH - 5, 16.5, argb(a255, 255, 132, 46), argb(a255, 224, 52, 24));
    draw.textCenter(T('載入地圖'), midX, Math.round(ribY + ribH * 0.5 - texts.inkMid(18, 1)), 18, argb(a255, 255, 255, 255), 1, false);

    // 3. Left Column: Framed Map Thumbnail (44% width, 1.6:1 ratio, razor-clean white border!)
    const picW = 256;
    const picH = 160;
    const picX = cx + 22;
    const picY = cy + 56;
    draw.roundRect(picX, picY + 4, picW, picH, 10, argb(Math.round(fade * 115), 10, 30, 80));
    draw.roundRect(picX, picY, picW, picH, 10, argb(a255, 255, 255, 255));
    draw.rect(picX + 3, picY + 3, picW - 6, picH - 6, argb(a255, 11, 36, 39));
    if (this.manifest.previewPath) {
      bank.drawPicInBox(this.manifest.previewPath, picX + 3, picY + 3, picW - 6, picH - 6, 'cover', argb(a255, 255, 255, 255));
    }
    draw.strokeRoundRect(picX + 1.5, picY + 1.5, picW - 3, picH - 3, 8.5, 3, argb(a255, 255, 255, 255));

    // 4. Right Column: Name + Subtitle + Golden Candy Progress Bar + Stage + Tip Box
    const rx = picX + picW + 20;
    const rw = cx + cw - 22 - rx;
    const rcx = rx + rw * 0.5;

    // Map Name (+ optional mode subtitle)
    const nameY = this.sub ? cy + 36 : cy + 44;
    draw.textFit(T(this.name), rx, nameY + 2, rw, 22, argb(Math.round(fade * 190), 20, 56, 136), 0, 'center', false);
    draw.textFit(T(this.name), rx, nameY, rw, 22, argb(a255, 255, 255, 255), 1, 'center', false);
    if (this.sub) {
      draw.textFit(T(this.sub), rx, nameY + 29, rw, 13, argb(a255, 255, 226, 122), 0, 'center', false);
    }

    // Golden Candy Progress Bar (.boot-track + .boot-fill + .boot-pct)
    const barY = cy + 92;
    const barH = 26;
    const pct01 = Math.max(0, Math.min(1, this.shownPct));
    draw.roundRect(rx, barY, rw, barH, 13, argb(a255, 255, 255, 255));
    draw.roundRect(rx + 2.5, barY + 2.5, rw - 5, barH - 5, 10.5, argb(Math.round(fade * 165), 8, 24, 70));
    const innerW = rw - 5;
    const fillW = Math.round(innerW * pct01);
    if (fillW >= 8) {
      draw.roundRectGradV(rx + 2.5, barY + 2.5, fillW, barH - 5, 10.5, argb(a255, 255, 240, 122), argb(a255, 255, 191, 46));
      // Subtle top gloss highlight on progress fill
      draw.roundRect(rx + 6, barY + 4.5, Math.max(4, fillW - 7), 4.5, 2.25, argb(Math.round(fade * 110), 255, 255, 235));
    }
    const pctStr = `${Math.floor(pct01 * 100)}%`;
    const pctY = Math.round(barY + barH * 0.5 - texts.inkMid(14, 0));
    draw.textCenter(pctStr, rcx + 1, pctY + 1, 14, argb(Math.round(fade * 210), 255, 255, 255), 0, false);
    draw.textCenter(pctStr, rcx - 1, pctY, 14, argb(Math.round(fade * 210), 255, 255, 255), 0, false);
    draw.textCenter(pctStr, rcx, pctY, 14, argb(a255, 90, 45, 0), 0, false);

    // Live Stage Label (.boot-what)
    draw.textCenter(T(this.what), rcx, cy + 127, 13, argb(Math.round(fade * 225), 232, 244, 255), 0, false);

    // Rotating Tips Box (.boot-tip)
    const tipY = cy + 154;
    const tipH = 62;
    draw.roundRect(rx, tipY, rw, tipH, 14, argb(Math.round(fade * 40), 255, 255, 255));
    const tagW = 48;
    const tagH = 20;
    const tagX = rx + 10;
    const tagY = tipY + 11;
    draw.roundRect(tagX, tagY, tagW, tagH, 10, argb(a255, 255, 226, 122));
    draw.textCenter(T('小提示'), tagX + tagW * 0.5, Math.round(tagY + tagH * 0.5 - texts.inkMid(11, 0)), 11, argb(a255, 90, 45, 0), 0, false);

    const tipStr = T(TIPS[this.tipIndex % TIPS.length]);
    const tipLines = draw.wrapLines(tipStr, rw - tagW - 26, 13, 0, 3);
    const tipStartY = tipLines.length <= 2 ? tipY + 12 : tipY + 6;
    for (let i = 0; i < tipLines.length; i++) {
      draw.text(tipLines[i], tagX + tagW + 8, tipStartY + i * 19, 13, argb(Math.round(fade * 245), 255, 255, 255), 0, false);
    }
  }
}
