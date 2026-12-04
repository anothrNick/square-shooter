import { BUNKER, clamp, FAIRWAY, FAN_H, FAN_R, FRINGE, GREEN, heightAt, nearFans, nearTrees, normalAt, outOfBounds, SURF, surfAt, WATER, type Course } from './course';

/**
 * Golf ball physics: flight with drag, backspin lift, sidespin curve and wind; bounces and roll
 * that depend on the surface; slopes; trees; the cup. Ported from the Open Fairway prototype.
 * Metres and seconds; x east, y south, z up. Stepped at a fixed 240Hz.
 */

export const BALL_R = 0.0214;
export const CUP_R = 0.054;
export const GRAV = 9.81;
export const BALL_DT = 1 / 240;
/** drag, lift (backspin) and sidespin coefficients */
const KD = 0.0046;
const KL = 0.0024;
const KS = 0.0012;
const GREEN_MU = SURF[GREEN].roll;
/** a ball rolling slower than this drops in the cup; faster, it can lip out (a little kinder than real life) */
export const CUP_SPEED = 1.8;
/** how close (m) the ball's centre must pass to catch the cup: the cup plus a bit of forgiveness */
export const CUP_CATCH = 0.072;
/** a slow ball within this distance (m) is drawn toward the hole, like a green sloping into it */
const CUP_PULL = 0.3;

export const M2YD = 1.09361;
export const YD2M = 0.9144;
export const M2FT = 3.28084;

export type Head = 'wood' | 'hybrid' | 'iron' | 'putter';
export interface Club {
  id: string;
  name: string;
  /** full-swing carry, yards */
  yd: number;
  /** launch angle, degrees */
  launch: number;
  /** backspin (lift factor) */
  spin: number;
  head: Head;
  putter?: boolean;
  /** launch speed for a full swing (worked out from the carry) */
  v: number;
  /** carry (m) at 0..120% power, in 5% steps */
  table: number[];
  apex: number;
}

const CLUB_DEFS: Omit<Club, 'v' | 'table' | 'apex'>[] = [
  { id: 'DR', name: 'Driver', yd: 260, launch: 11.5, spin: 0.8, head: 'wood' },
  { id: '3W', name: '3 Wood', yd: 235, launch: 12.5, spin: 0.9, head: 'wood' },
  { id: '4H', name: '4 Hybrid', yd: 210, launch: 14, spin: 1, head: 'hybrid' },
  { id: '5I', name: '5 Iron', yd: 190, launch: 15.5, spin: 1.1, head: 'iron' },
  { id: '7I', name: '7 Iron', yd: 165, launch: 18.5, spin: 1.25, head: 'iron' },
  { id: '9I', name: '9 Iron', yd: 140, launch: 23, spin: 1.4, head: 'iron' },
  { id: 'PW', name: 'Pitching Wedge', yd: 118, launch: 27, spin: 1.55, head: 'iron' },
  { id: 'SW', name: 'Sand Wedge', yd: 90, launch: 33, spin: 1.7, head: 'iron' },
  { id: 'PT', name: 'Putter', yd: 0, launch: 0, spin: 0, head: 'putter', putter: true },
];
/** putter strength settings: how far (feet) a full stroke rolls on a flat green */
export const PUTT_RANGES = [10, 20, 35, 55, 80];

/** A shot's flight over flat ground with no wind: carry and apex (used to calibrate the clubs). */
export function simFlat(v0: number, deg: number, spin: number) {
  const a = (deg * Math.PI) / 180;
  let x = 0;
  let y = 0;
  let vx = v0 * Math.cos(a);
  let vy = v0 * Math.sin(a);
  let sb = spin;
  let t = 0;
  let apex = 0;
  const dt = BALL_DT;
  while (t < 20) {
    const sp = Math.hypot(vx, vy) + 1e-6;
    const L = KL * sb * sp;
    vx += (-KD * sp * vx - L * vy) * dt;
    vy += (-GRAV - KD * sp * vy + L * vx) * dt;
    sb *= 1 - dt / 7;
    x += vx * dt;
    y += vy * dt;
    t += dt;
    apex = Math.max(apex, y);
    if (y < 0 && t > 0.05) break;
  }
  return { carry: x, apex, t };
}

export const CLUBS: Club[] = CLUB_DEFS.map((d) => {
  const c: Club = { ...d, v: 0, table: [], apex: 0 };
  if (c.putter) return c;
  let lo = 5;
  let hi = 130;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (simFlat(mid, c.launch, c.spin).carry < c.yd * YD2M) lo = mid;
    else hi = mid;
  }
  c.v = (lo + hi) / 2;
  for (let k = 0; k <= 24; k++) c.table.push(simFlat((c.v * k) / 20, c.launch, c.spin).carry);
  c.apex = simFlat(c.v, c.launch, c.spin).apex;
  return c;
});
export const PUTTER = CLUBS.length - 1;

/** Carry (m) at a power (0..1.2). */
export function carryAt(c: Club, p: number) {
  const f = clamp(p * 20, 0, 24);
  const i = Math.floor(f);
  const t = f - i;
  return c.table[i] + (c.table[Math.min(24, i + 1)] - c.table[i]) * t;
}
/** speed (m/s) a putt needs to roll `d` metres on a flat green */
export const puttSpeed = (d: number) => Math.sqrt(2 * GREEN_MU * Math.max(d, 0.05));

export type BallMode = 'rest' | 'flight' | 'roll' | 'holed' | 'water' | 'ob' | 'land';

export interface Ball {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** backspin, sidespin */
  sb: number;
  ss: number;
  /** extra grip on the first bounce (spin "biting") */
  bite: number;
  /** backspin's pull-back (m/s) on the first bounce on short grass (the ball checks, or zips back) */
  zip: number;
  /** topspin: bounces keep more of their run (0..1, fading with each bounce) */
  top: number;
  mode: BallMode;
  t: number;
  /** last place it was on dry land (for water drops) */
  dryX: number;
  dryY: number;
  /** where it first landed */
  carryX: number | null;
  carryY: number | null;
  treeCD: number;
  lipCD: number;
  bounces: number;
  hitTree: boolean;
  /** hit a spectator (FORE!), and which one (index into the course's fans) */
  hitFan: boolean;
  fanHit?: number;
  lipped: boolean;
  /** highest point of this flight, above where it started */
  apex: number;
}

export function newBall(x = 0, y = 0, z = 0): Ball {
  return { x, y, z, vx: 0, vy: 0, vz: 0, sb: 0, ss: 0, bite: 0, zip: 0, top: 0, mode: 'rest', t: 0, dryX: x, dryY: y, carryX: null, carryY: null, treeCD: 0, lipCD: 0, bounces: 0, hitTree: false, hitFan: false, lipped: false, apex: 0 };
}

export interface StepOpts {
  /** the cup */
  pin: { x: number; y: number };
  wind: { x: number; y: number };
  /** stop as soon as it first lands (the aim preview) */
  stopAtLand?: boolean;
  trees?: boolean;
  /** randomness for lip-outs and tree deflections */
  rng: () => number;
  /** spectators to ignore (knocked over, or off their spot) */
  skipFan?: (i: number) => boolean;
}

const _n = { x: 0, y: 0, z: 1 };

function treeCollide(c: Course, s: Ball, dt: number, rng: () => number, skipFan?: (i: number) => boolean) {
  if (s.treeCD > 0) {
    s.treeCD -= dt;
    return;
  }
  nearTrees(c, s.x, s.y, (t) => {
    if (s.treeCD > 0) return;
    const dx = s.x - t.x;
    const dy = s.y - t.y;
    const d = Math.hypot(dx, dy);
    const ground = heightAt(c, t.x, t.y);
    const z = s.z - ground;
    // the trunk: a hard bounce off it
    if (d < t.trunk && z < t.h * 0.45) {
      const nx = dx / (d || 1);
      const ny = dy / (d || 1);
      const vn = s.vx * nx + s.vy * ny;
      if (vn < 0) {
        s.vx -= 1.6 * vn * nx;
        s.vy -= 1.6 * vn * ny;
        s.vx *= 0.6;
        s.vy *= 0.6;
        s.vz *= 0.6;
      }
      s.treeCD = 0.1;
      s.hitTree = true;
      return;
    }
    // the canopy: an ellipsoid from about a third of the way up to the top
    const cy = t.h * (t.pine ? 0.5 : 0.62);
    const rv = t.h * (t.pine ? 0.5 : 0.38);
    const dh = d / t.r;
    const dv = (z - cy) / rv;
    if (dh * dh + dv * dv < 0.75) {
      const k = 0.18 + rng() * 0.25;
      s.vx = s.vx * k + (rng() - 0.5) * 3;
      s.vy = s.vy * k + (rng() - 0.5) * 3;
      s.vz = Math.min(s.vz * k, 0.5);
      s.sb = 0;
      s.ss = 0;
      s.treeCD = 0.25;
      s.hitTree = true;
    }
  });
  // spectators: a person-sized post the ball bounces off
  if (s.treeCD > 0) return;
  nearFans(c, s.x, s.y, (f) => {
    if (s.treeCD > 0 || skipFan?.(f.i)) return;
    const dx = s.x - f.x;
    const dy = s.y - f.y;
    const d = Math.hypot(dx, dy);
    if (d > FAN_R * f.s || s.z - heightAt(c, f.x, f.y) > FAN_H * f.s) return;
    const nx = dx / (d || 1);
    const ny = dy / (d || 1);
    const vn = s.vx * nx + s.vy * ny;
    if (vn < 0) {
      s.vx -= 1.5 * vn * nx;
      s.vy -= 1.5 * vn * ny;
    }
    s.vx *= 0.35;
    s.vy *= 0.35;
    s.vz = Math.min(s.vz * 0.3, 0.5);
    s.sb = s.ss = 0;
    s.treeCD = 0.2;
    s.hitFan = true;
    s.fanHit = f.i;
  });
}

/** One physics step. */
export function stepBall(c: Course, s: Ball, dt: number, o: StepOpts) {
  if (s.mode === 'flight') {
    const vx = s.vx - o.wind.x;
    const vy = s.vy - o.wind.y;
    const vz = s.vz;
    const sp = Math.hypot(vx, vy, vz) + 1e-6;
    const hh = Math.hypot(vx, vy) + 1e-6;
    // right of the direction of travel
    const rx = -vy / hh;
    const ry = vx / hh;
    const L = KL * s.sb * sp;
    const Sd = KS * s.ss * sp * sp;
    s.vx += (-KD * sp * vx + L * (-ry * vz) + Sd * rx) * dt;
    s.vy += (-KD * sp * vy + L * (rx * vz) + Sd * ry) * dt;
    s.vz += (-GRAV - KD * sp * vz + L * (ry * vx - rx * vy)) * dt;
    s.sb *= 1 - dt / 7;
    s.ss *= 1 - dt / 12;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;
    s.t += dt;
    if (o.trees) treeCollide(c, s, dt, o.rng, o.skipFan);
    if (outOfBounds(c, s.x, s.y)) {
      s.mode = 'ob';
      return;
    }
    const h = heightAt(c, s.x, s.y);
    s.apex = Math.max(s.apex, s.z - h);
    if (s.z - BALL_R <= h) {
      const srf = surfAt(c, s.x, s.y);
      if (srf === WATER) {
        s.mode = 'water';
        return;
      }
      if (s.carryX === null) {
        s.carryX = s.x;
        s.carryY = s.y;
      }
      if (o.stopAtLand) {
        s.mode = 'land';
        return;
      }
      // straight in the cup on the full
      if (Math.hypot(s.x - o.pin.x, s.y - o.pin.y) < CUP_R * 1.2 && hh < 5) {
        s.mode = 'holed';
        return;
      }
      const n = normalAt(c, s.x, s.y, _n);
      const vn = s.vx * n.x + s.vy * n.y + s.vz * n.z;
      s.z = h + BALL_R;
      if (vn < 0) {
        const S = SURF[srf];
        // tangential part loses speed to friction (and to backspin biting on short grass)
        let tx = s.vx - n.x * vn;
        let ty = s.vy - n.y * vn;
        let tz = s.vz - n.z * vn;
        const short = srf === GREEN || srf === FRINGE || srf === FAIRWAY;
        const bite = short ? s.bite : 0;
        // topspin keeps the ball running through its bounces
        const keep = Math.min(1, Math.max(0, 1 - S.fric - bite) + s.top * 0.3);
        tx *= keep;
        ty *= keep;
        tz *= keep;
        s.bite *= 0.3;
        s.top *= 0.5;
        // backspin on short grass: the ball checks up, and with enough of it, zips back
        if (s.zip > 0 && short) {
          const t = Math.hypot(tx, ty, tz);
          if (t > 0.01) {
            const k = (t - s.zip) / t;
            tx *= k;
            ty *= k;
            tz *= k;
          }
        }
        s.zip = 0;
        const nv = -vn * S.rest;
        s.vx = tx + n.x * nv;
        s.vy = ty + n.y * nv;
        s.vz = tz + n.z * nv;
        s.sb *= 0.4;
        s.ss *= 0.15;
        s.bounces++;
        if (nv < 1.2 || srf === BUNKER) {
          s.mode = 'roll';
          const d = s.vx * n.x + s.vy * n.y + s.vz * n.z;
          s.vx -= n.x * d;
          s.vy -= n.y * d;
          s.vz -= n.z * d;
        }
      }
    } else {
      s.dryX = s.x;
      s.dryY = s.y;
    }
  } else if (s.mode === 'roll') {
    const n = normalAt(c, s.x, s.y, _n);
    // gravity along the slope
    const gx = GRAV * n.z * n.x;
    const gy = GRAV * n.z * n.y;
    const gz = -GRAV + GRAV * n.z * n.z;
    s.vx += gx * dt;
    s.vy += gy * dt;
    s.vz += gz * dt;
    const d = s.vx * n.x + s.vy * n.y + s.vz * n.z;
    s.vx -= n.x * d;
    s.vy -= n.y * d;
    s.vz -= n.z * d;
    const srf = surfAt(c, s.x, s.y);
    const mu = SURF[srf].roll;
    let sp = Math.hypot(s.vx, s.vy, s.vz);
    const dec = mu * dt;
    if (sp > dec) {
      const k = (sp - dec) / sp;
      s.vx *= k;
      s.vy *= k;
      s.vz *= k;
    } else {
      s.vx = s.vy = s.vz = 0;
    }
    sp = Math.hypot(s.vx, s.vy, s.vz);
    const dxp = s.x - o.pin.x;
    const dyp = s.y - o.pin.y;
    const dp = Math.hypot(dxp, dyp);
    if (s.lipCD > 0) s.lipCD -= dt;
    if (dp < CUP_CATCH) {
      if (sp < CUP_SPEED) {
        s.mode = 'holed';
        return;
      }
      if (s.lipCD <= 0) {
        // too fast: it catches the lip and spins off
        const a = (o.rng() - 0.5) * 0.8;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = s.vx * ca - s.vy * sa;
        const ny = s.vx * sa + s.vy * ca;
        s.vx = nx * 0.7;
        s.vy = ny * 0.7;
        s.lipCD = 0.3;
        s.lipped = true;
      }
    } else if (dp < CUP_PULL && sp < 1.2) {
      // a dying putt near the hole gets drawn in (stronger the closer it is)
      const pull = 2.6 * (1 - dp / CUP_PULL);
      s.vx -= (dxp / dp) * pull * dt;
      s.vy -= (dyp / dp) * pull * dt;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    const h = heightAt(c, s.x, s.y);
    s.z = h + BALL_R;
    if (surfAt(c, s.x, s.y) === WATER) {
      s.mode = 'water';
      return;
    }
    s.dryX = s.x;
    s.dryY = s.y;
    if (outOfBounds(c, s.x, s.y)) {
      s.mode = 'ob';
      return;
    }
    if (o.trees) treeCollide(c, s, dt, o.rng, o.skipFan);
    s.t += dt;
    const gm = Math.hypot(gx, gy, gz);
    if ((sp < 0.04 && gm < mu * 1.02) || s.t > 45) {
      s.vx = s.vy = s.vz = 0;
      s.mode = 'rest';
    }
  }
}

export const moving = (s: Ball) => s.mode === 'flight' || s.mode === 'roll';
