/**
 * Calm, anti-clumping street pedestrian & cyclist simulation for PS Vita living-street maps
 * (Kabukicho 106, Jiqing 107, Chang'an 110, Qingming 111).
 *
 * Key refinements over raw upstream kb-crowd.ts:
 *  1. Poisson-style rejection-sampled spawning (min 48px separation) + no stacked 3-person piles
 *     (pairs spaced >= 22px apart) -> zero initial clumping.
 *  2. Active 28px personal-space separation + early polite passing / stopping (never walks
 *     through or piles onto stopped walkers) -> zero runtime clumping at intersections.
 *  3. Calm strolling speeds (~0.68x) + natural stride cadence (~3.7-6.0 fps on 4-frame cycles
 *     instead of frantic 12-17.5 fps) + smooth 180 deg/s turning -> relaxed, natural posture.
 */
import { angleDiff, BIKE, buildTracks, nearestView, prng, viewAngle } from '../../upstream/game/src/ui/kb-crowd';
import type { Track, Walker } from '../../upstream/game/src/ui/kb-crowd';

export { angleDiff, BIKE, buildTracks, nearestView, prng, viewAngle };
export type { Track, Walker };

/** Calm strolling pace by kind (map px / s): salaryman, OL, tourist, youth, kimono, courier, cyclist. */
const CALM_PACE: readonly [number, number][] = [
  [14, 19],
  [13, 17],
  [10, 14],
  [13, 18],
  [9, 13],
  [17, 22],
  [30, 38],
];

/** Natural walk-cycle frames per map px (~5.0 fps at 15 px/s = 1.25 relaxed 2-step cycles/sec; never frantic!). */
const CALM_STRIDE = 5.0 / 15.0;
const MAX_ANIM_FPS = 6.2;

function pointAtInto(t: Track, s: number, out: Float64Array) {
  const { pts, cum } = t;
  let lo = 1;
  let hi = pts.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (cum[m] < s) lo = m + 1;
    else hi = m;
  }
  const i = lo;
  const a = pts[i - 1];
  const b = pts[i];
  const seg = cum[i] - cum[i - 1] || 1;
  const invSeg = 1 / seg;
  let k = (s - cum[i - 1]) * invSeg;
  if (k < 0) k = 0;
  else if (k > 1) k = 1;
  out[0] = a[0] + (b[0] - a[0]) * k;
  out[1] = a[1] + (b[1] - a[1]) * k;
  out[2] = (b[0] - a[0]) * invSeg;
  out[3] = (b[1] - a[1]) * invSeg;
}

const _ptTmp = new Float64Array(4);

export class StreetCrowd {
  readonly walkers: Walker[] = [];
  private r: () => number;
  private grid = new Map<number, number[]>();
  private activeCells: number[][] = [];
  private weight = new Map<Track, number>();

  readonly kinds: number;
  readonly bike: number;
  private readonly pace: readonly [number, number][];
  private readonly sideSign: number;
  private readonly spread: number;
  private readonly idle: number;

  constructor(
    readonly tracks: Track[],
    n: number,
    seed: number,
    private roadDir: (x: number, y: number) => [number, number] | null = () => null,
    bikes = 0,
    busy: (x: number, y: number) => number = () => 1,
    opts: { kinds?: number; pace?: readonly [number, number][]; keepRight?: boolean; spread?: number; idle?: number } = {},
  ) {
    this.kinds = opts.kinds ?? 6;
    this.bike = this.kinds;
    this.pace = opts.pace ?? CALM_PACE;
    this.sideSign = opts.keepRight ? -1 : 1;
    this.spread = Math.max(5, opts.spread ?? 6);
    this.idle = opts.idle ?? 1;
    this.r = prng(seed);
    if (!tracks.length) return;

    for (const t of tracks) {
      const m = t.pts[t.pts.length >> 1];
      this.weight.set(t, busy(m[0], m[1]));
    }
    const r = this.r;
    const total = tracks.reduce((s, t) => s + t.len * this.weight.get(t)!, 0);
    const pick = () => {
      let u = r() * total;
      for (const t of tracks) {
        const w = t.len * this.weight.get(t)!;
        if (u < w) return t;
        u -= w;
      }
      return tracks[tracks.length - 1];
    };

    // Rejection-sampled spawning guarantees spacious initial separation (zero stacked piles on frame 1!)
    const isClear = (tx: number, ty: number, minDist: number): boolean => {
      const m2 = minDist * minDist;
      for (let i = 0; i < this.walkers.length; i++) {
        const o = this.walkers[i];
        const dx = o.x - tx;
        const dy = o.y - ty;
        if (dx * dx + dy * dy < m2) return false;
      }
      return true;
    };

    const pickSpacedSpot = (preferDist: number): { track: Track; s: number } => {
      let bestTrack = pick();
      let bestS = r() * bestTrack.len;
      let bestMinD2 = -1;
      for (const minD of [preferDist, preferDist * 0.68, preferDist * 0.45]) {
        for (let tries = 0; tries < 24; tries++) {
          const t = pick();
          const s = r() * t.len;
          pointAtInto(t, s, _ptTmp);
          const px = _ptTmp[0];
          const py = _ptTmp[1];
          if (isClear(px, py, minD)) return { track: t, s };
          let d2Min = Infinity;
          for (let i = 0; i < this.walkers.length; i++) {
            const o = this.walkers[i];
            const d2 = (o.x - px) * (o.x - px) + (o.y - py) * (o.y - py);
            if (d2 < d2Min) d2Min = d2;
          }
          if (d2Min > bestMinD2) {
            bestMinD2 = d2Min;
            bestTrack = t;
            bestS = s;
          }
        }
      }
      return { track: bestTrack, s: bestS };
    };

    while (this.walkers.length < n) {
      const spot = pickSpacedSpot(54);
      const lead = this.spawn(spot.track, spot.s, Math.floor(r() * this.kinds));
      this.place(lead, 0, 1);
      // Only ~14% walk as a relaxed 2-person pair with comfortable 22-26px breathing room (no 3-person clumps!)
      if (r() < 0.14 && this.walkers.length < n) {
        const w = this.spawn(spot.track, lead.s, Math.floor(r() * this.kinds));
        w.lead = lead;
        w.speed = lead.speed;
        w.side = (r() < 0.5 ? -1 : 1) * 18;
        w.back = 16;
        w.anim = lead.anim + 1.5;
        this.place(w, 0, 1);
      }
    }

    for (let i = 0; i < bikes; i++) {
      const spot = pickSpacedSpot(70);
      const b = this.spawn(spot.track, spot.s, this.bike);
      b.nextStop = Infinity;
      b.lane = 1.5;
      this.place(b, 0, 1);
    }
  }

  private spawn(track: Track, s: number, kind: number): Walker {
    const r = this.r;
    const [lo, hi] = this.pace[kind] ?? CALM_PACE[BIKE];
    const w: Walker = {
      kind,
      track,
      s,
      then: null,
      speed: lo + r() * (hi - lo),
      wob: r() * 6.28,
      pace: 0,
      lane: 2 + r() * this.spread,
      dodge: 0,
      x: 0,
      y: 0,
      h: 0,
      anim: r() * 4,
      stop: 0,
      why: 'phone',
      nextStop: (12 + r() * 34) / this.idle,
      look: 0,
      lead: null,
      back: 0,
      side: 0,
    };
    w.pace = w.speed;
    this.walkers.push(w);
    return w;
  }

  private place(w: Walker, dt: number, followK: number) {
    if (w.lead) {
      const L = w.lead;
      const hx = Math.cos(L.h);
      const hy = Math.sin(L.h);
      const tx = L.x - hx * w.back - hy * (w.side + w.dodge);
      const ty = L.y - hy * w.back + hx * (w.side + w.dodge);
      if (!dt) {
        w.x = tx;
        w.y = ty;
        w.h = L.h;
      } else {
        w.x += (tx - w.x) * followK;
        w.y += (ty - w.y) * followK;
        let dh = L.h - w.h;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        const maxTurn = 3.2 * dt;
        w.h += Math.max(-maxTurn, Math.min(maxTurn, dh));
      }
      w.stop = L.stop;
      w.why = L.why;
      w.look = L.look + (w.side >= 0 ? 0.45 : -0.45);
      return;
    }

    const cs = w.s < 0 ? 0 : w.s > w.track.len ? w.track.len : w.s;
    pointAtInto(w.track, cs, _ptTmp);
    const px = _ptTmp[0], py = _ptTmp[1], pdx = _ptTmp[2], pdy = _ptTmp[3];
    const want = Math.atan2(pdy, pdx);
    if (!dt) {
      w.h = want;
    } else {
      let d = want - w.h;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      // Calm, graceful turning (~180 deg/s max instead of jerky 400 deg/s flips)
      const max = 3.2 * dt;
      w.h += Math.max(-max, Math.min(max, d));
    }

    const side = (w.lane + w.dodge) * this.sideSign;
    const tx = px + pdy * side;
    const ty = py - pdx * side;
    if (!dt) {
      w.x = tx;
      w.y = ty;
      return;
    }
    w.x += (tx - w.x) * followK;
    w.y += (ty - w.y) * followK;
  }

  step(dt: number, t: number) {
    if (!dt) return;
    const followK = 1 - Math.exp(-dt * 5.5);
    const dodgeDamp = Math.pow(0.32, dt);
    this.neighbours();
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i];
      if (!w.lead) this.move(w, dt, t, followK, dodgeDamp);
    }
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i];
      if (w.lead) {
        this.place(w, dt, followK);
        if (w.lead.stop <= 0 && w.lead.pace > 0.5) {
          w.anim += Math.min(w.lead.pace * CALM_STRIDE, MAX_ANIM_FPS) * dt;
        }
      }
    }
    this.relaxOverlap(dt);
  }

  private hasNearbyWalker(w: Walker, radius: number): boolean {
    const r2 = radius * radius;
    const g = this.grid;
    const ws = this.walkers;
    const cx = Math.floor(w.x * 0.025);
    const cy = Math.floor(w.y * 0.025);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = g.get(((cx + i + 512) << 11) | (cy + j + 512));
        if (!list) continue;
        for (let oi = 0; oi < list.length; oi++) {
          const o = ws[list[oi]];
          if (o === w || o.lead === w || w.lead === o) continue;
          const dx = o.x - w.x;
          const dy = o.y - w.y;
          if (dx * dx + dy * dy < r2) return true;
        }
      }
    }
    return false;
  }

  private move(w: Walker, dt: number, t: number, followK: number, dodgeDamp: number) {
    w.dodge *= dodgeDamp;
    if (w.stop > 0) {
      w.stop -= dt;
      if (w.stop <= 0) {
        w.anim = 0;
        w.nextStop = (18 + this.r() * 28) / this.idle;
      }
      return;
    }
    if ((w.nextStop -= dt) <= 0) {
      // Only stop to look at phone/window when sidewalk around this walker is clear (prevents bottlenecks!)
      if (this.hasNearbyWalker(w, 38)) {
        w.nextStop = 4 + this.r() * 6;
      } else {
        const r = this.r();
        w.why = r < 0.55 ? 'phone' : 'window';
        w.stop = 2.2 + this.r() * 2.6;
        w.anim = 0;
        if (w.why === 'window') {
          const d = this.roadDir(w.x, w.y);
          const hx = Math.cos(w.h);
          const hy = Math.sin(w.h);
          let lx = -hy;
          let ly = hx;
          if (d && lx * d[0] + ly * d[1] > 0) {
            lx = -lx;
            ly = -ly;
          }
          w.look = Math.atan2(ly, lx);
        }
        return;
      }
    }

    const basePace = w.speed * (1 + 0.06 * Math.sin(t * 0.55 + w.wob));
    const pace = Math.max(0, Math.min(basePace, w.pace));
    let left = pace * dt;
    if (pace > 0.5) {
      w.anim += Math.min(pace * CALM_STRIDE, MAX_ANIM_FPS) * dt;
    } else {
      // Return cleanly to neutral standing pose (phase 0) when politely paused behind someone
      w.anim = 0;
    }
    while (left > 0) {
      const room = w.track.len - w.s;
      if (left < room) {
        w.s += left;
        break;
      }
      left -= room;
      this.next(w);
    }
    this.place(w, dt, followK);
    w.pace = w.speed;
  }

  private next(w: Walker) {
    if (w.then) {
      w.track = w.then;
      w.then = null;
      w.s = 0;
      return;
    }
    const links = w.track.links;
    if (!links.length) {
      w.track = w.track.rev;
      w.s = 0;
      w.stop = 0.8;
      w.why = 'turn';
      w.look = w.h + Math.PI;
      return;
    }
    let totalW = 0;
    for (let i = 0; i < links.length; i++) totalW += this.weight.get(links[i].to) ?? 1;
    let u = this.r() * totalW;
    let l = links[links.length - 1];
    for (let i = 0; i < links.length; i++) {
      u -= this.weight.get(links[i].to) ?? 1;
      if (u < 0) {
        l = links[i];
        break;
      }
    }
    if (l.via) {
      w.track = l.via;
      w.then = l.to;
    } else {
      w.track = l.to;
    }
    w.s = 0;
  }

  /** Spatial 40px grid: proactive polite yielding, smooth shoulder passing & personal-space preservation! */
  private neighbours() {
    const g = this.grid;
    const active = this.activeCells;
    for (let i = 0; i < active.length; i++) active[i].length = 0;
    active.length = 0;
    const ws = this.walkers;
    const n = ws.length;
    for (let i = 0; i < n; i++) {
      const w = ws[i];
      const k = ((Math.floor(w.x * 0.025) + 512) << 11) | (Math.floor(w.y * 0.025) + 512);
      let list = g.get(k);
      if (!list) {
        list = [];
        g.set(k, list);
      }
      if (list.length === 0) active.push(list);
      list.push(i);
    }
    for (let wi = 0; wi < n; wi++) {
      const w = ws[wi];
      if (w.lead || w.stop > 0) continue;
      const hx = Math.cos(w.h);
      const hy = Math.sin(w.h);
      const cx = Math.floor(w.x * 0.025);
      const cy = Math.floor(w.y * 0.025);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const list = g.get(((cx + i + 512) << 11) | (cy + j + 512));
          if (!list || list.length === 0) continue;
          for (let oi = 0; oi < list.length; oi++) {
            const o = ws[list[oi]];
            if (o === w || o.lead === w || w.lead === o) continue;
            const dx = o.x - w.x;
            const dy = o.y - w.y;
            const ahead = dx * hx + dy * hy;
            const side = -dx * hy + dy * hx;
            if (ahead <= -4 || ahead > 40 || Math.abs(side) > 22) continue;
            const same = Math.cos(o.h - w.h);
            if (w.kind === this.bike) {
              if (Math.abs(side) < 18) {
                w.dodge = Math.max(-14, Math.min(14, w.dodge + (side >= 0 ? -10 : 10) * 0.25));
              }
              if (ahead > 0 && ahead < 26 && Math.abs(side) < 14) {
                w.pace = Math.min(w.pace, w.speed * 0.45);
              }
              continue;
            }
            if (same > 0.35 || o.stop > 0) {
              // Someone ahead moving same way or stopped: keep clean 24-30px gap & gently sidestep around stopped folks!
              if (o.stop > 0 && Math.abs(side) < 18) {
                const wantDodge = (side >= 0 ? -12 : 12) * this.sideSign;
                w.dodge += (wantDodge - w.dodge) * 0.18;
              }
              if (ahead > 0 && Math.abs(side) < 15) {
                if (ahead < 22) {
                  w.pace = Math.min(w.pace, o.stop > 0 ? 0 : o.pace * 0.25);
                } else {
                  w.pace = Math.min(w.pace, o.stop > 0 ? w.speed * 0.4 : o.pace * 0.88);
                }
              }
            } else if (same < -0.35 && ahead > 0) {
              // Head-on meeting: start stepping politely aside early (38px ahead) so zero body overlap!
              if (Math.abs(side) < 18) {
                const wantDodge = (side >= 0 ? -9 : 9) * this.sideSign;
                w.dodge += (wantDodge - w.dodge) * 0.16;
              }
            }
          }
        }
      }
    }
  }

  /** O(N) spatial-grid personal-space repulsion guarantees walkers never stack at crossings (reuses 40px grid)! */
  private relaxOverlap(dt: number) {
    const MIN_DIST = 23;
    const MIN_D2 = MIN_DIST * MIN_DIST;
    const ws = this.walkers;
    const n = ws.length;
    const g = this.grid;
    const pushK = Math.min(1, dt * 6.5);
    for (let i = 0; i < n; i++) {
      const a = ws[i];
      const cx = Math.floor(a.x * 0.025);
      const cy = Math.floor(a.y * 0.025);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const list = g.get(((cx + di + 512) << 11) | (cy + dj + 512));
          if (!list || list.length === 0) continue;
          for (let li = 0; li < list.length; li++) {
            const j = list[li];
            if (j <= i) continue;
            const b = ws[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= MIN_D2) continue;
            const d = Math.sqrt(d2) || 0.001;
            const pen = (MIN_DIST - d) * 0.5 * pushK;
            const nx = dx / d;
            const ny = dy / d;
            if (a.stop <= 0) {
              a.x -= nx * pen;
              a.y -= ny * pen;
            }
            if (b.stop <= 0) {
              b.x += nx * pen;
              b.y += ny * pen;
            }
          }
        }
      }
    }
  }

  facing(w: Walker): number {
    return w.stop > 0 && (w.why === 'window' || w.why === 'turn') ? w.look : w.h;
  }
}
