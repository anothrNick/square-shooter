import { clamp, smooth } from './course';

/**
 * Disc flight (a prototype for a disc golf mode). Metres and seconds; x east, y south, z up, the
 * same as the golf ball. Stepped at a fixed 240Hz.
 *
 * The disc is a lifting wing: lift and drag from its angle of attack (the disc's nose angle
 * against the airflow), with the lift tilted by the disc's bank, so a banked disc curves. The
 * spin turns the disc's pitching moment into a slow roll (gyroscopic precession), which is what
 * the flight numbers describe:
 * - turn: while the disc is fast (near the speed it's designed for, or faster) it rolls toward
 *   anhyzer (right for a right-handed backhand), so it drifts right;
 * - fade: as it slows down it rolls back toward hyzer and hooks left at the end.
 * Both run off the airspeed, so a headwind makes any disc flip more and a tailwind fade more,
 * and throwing a fast disc too softly makes it fade straight away.
 */

export const DISC_DT = 1 / 240;
const GRAV = 9.81;
const RHO = 1.225;

/** turn: roll rate (rad/s) per point of turn when the disc is at its design speed */
const K_TURN = 0.07;
/** fade: roll rate (rad/s) per point of fade (plus a little for every disc) once it's slow */
const K_FADE = 0.11;
/** how fast (1/s) the pitch follows the airflow, toward this angle of attack */
const K_PITCH = 0.55;
const TRIM_AOA = (3 * Math.PI) / 180;
/** the disc can't roll past this bank (it'd be a roller or a tomahawk) */
const MAX_BANK = (80 * Math.PI) / 180;

export type DiscKind = 'putter' | 'approach' | 'midrange' | 'fairway' | 'distance';

export interface DiscDef {
  id: string;
  name: string;
  kind: DiscKind;
  /** the four flight numbers */
  speed: number;
  glide: number;
  turn: number;
  fade: number;
  /** how far a full, flat throw goes (m) */
  target: number;
  color: string;
}

export interface Disc extends DiscDef {
  /** 0.5 rho A / m: dynamic pressure to acceleration */
  k: number;
  cl0: number;
  cla: number;
  cd0: number;
  cda: number;
  /** angle of attack with the least drag */
  a0: number;
  /** launch speed (m/s) for a full throw, worked out from `target` */
  v: number;
  /** the airspeed the disc is designed for (from its speed rating): faster than this it turns,
   * slower it fades */
  vd: number;
}

const DISC_DEFS: DiscDef[] = [
  { id: 'PB', name: 'Pebble', kind: 'putter', speed: 2, glide: 3, turn: 0, fade: 1, target: 72, color: '#e8e4d8' },
  { id: 'AN', name: 'Anvil', kind: 'approach', speed: 4, glide: 2, turn: 0, fade: 3, target: 76, color: '#8a8f99' },
  { id: 'DW', name: 'Driftwood', kind: 'midrange', speed: 5, glide: 5, turn: 0, fade: 0, target: 88, color: '#c9a36a' },
  { id: 'FT', name: 'Feather', kind: 'midrange', speed: 5, glide: 6, turn: -2, fade: 1, target: 90, color: '#9ad0f5' },
  { id: 'AR', name: 'Arrow', kind: 'fairway', speed: 7, glide: 5, turn: -1, fade: 2, target: 102, color: '#f0d24a' },
  { id: 'HT', name: 'Hatchet', kind: 'fairway', speed: 9, glide: 4, turn: 0, fade: 3, target: 106, color: '#e2683c' },
  { id: 'GL', name: 'Glider', kind: 'distance', speed: 11, glide: 6, turn: -3, fade: 2, target: 120, color: '#8fdc6a' },
  { id: 'TH', name: 'Thunder', kind: 'distance', speed: 12, glide: 5, turn: -1, fade: 3, target: 124, color: '#b37ff0' },
  { id: 'BR', name: 'Brick', kind: 'distance', speed: 13, glide: 4, turn: 0, fade: 4, target: 118, color: '#d44a5a' },
];

/** Which way the disc spins: +1 clockwise seen from above (right-hand backhand, left-hand forehand). */
export type Style = 'rhbh' | 'rhfh' | 'lhbh' | 'lhfh';
export const spinDir = (s: Style) => (s === 'rhbh' || s === 'lhfh' ? 1 : -1);

export interface Release {
  /** 0..1.15 (past 1 is a hard throw) */
  power: number;
  /** hyzer angle (deg): positive tilts it the way it fades, negative is anhyzer */
  hyzer: number;
  /** nose angle (deg) against the launch direction: positive is nose up */
  nose: number;
  /** launch angle (deg) above the horizon */
  launch: number;
  /** heading (radians, 0 = east, the way atan2(y, x) measures it) */
  aim: number;
  style: Style;
  /** release height (m) */
  height?: number;
  /** spin, 0..1 (a clean release is 1; a sloppy one fades harder) */
  spin?: number;
}

export type DiscMode = 'flight' | 'skid' | 'rest';

export interface DiscState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** bank (rad): positive is right side down, as seen from behind it */
  bank: number;
  /** the disc's pitch against the horizon (rad), which it holds while it flies */
  pitch: number;
  /** spin, 1 at release, slowly decaying */
  spin: number;
  /** +1 clockwise from above, -1 anticlockwise */
  dir: number;
  mode: DiscMode;
  t: number;
  apex: number;
  /** where it first touched down */
  landX: number | null;
  landY: number | null;
  /** the angle of attack and airspeed ratio now (for display) */
  aoa: number;
  u: number;
}

export interface DiscStepOpts {
  wind: { x: number; y: number };
  /** ground height under (x, y); flat at 0 if left out */
  ground?: (x: number, y: number) => number;
  /** sliding friction (0..1, how hard the ground grabs it): short grass 0.35, long grass 0.9 */
  grip?: (x: number, y: number) => number;
}

/** lift and drag coefficients from the flight numbers */
function aero(d: DiscDef) {
  const mass = 0.172;
  const r = 0.106;
  return {
    k: (0.5 * RHO * Math.PI * r * r) / mass,
    // glide: more lift at the same angle
    cl0: 0.012 * d.glide - 0.004 * (d.speed - 5),
    cla: 1.5 + 0.1 * d.glide,
    // a faster disc has a sharper rim: less drag
    cd0: 0.056 - 0.0026 * d.speed,
    cda: 2.2,
    a0: (-3 * Math.PI) / 180,
  };
}

export function release(d: Disc, r: Release, x = 0, y = 0): DiscState {
  const dir = spinDir(r.style);
  const v = d.v * r.power;
  const g = (r.launch * Math.PI) / 180;
  const h = v * Math.cos(g);
  return {
    x,
    y,
    z: r.height ?? 1.2,
    vx: Math.cos(r.aim) * h,
    vy: Math.sin(r.aim) * h,
    vz: v * Math.sin(g),
    // hyzer tilts the disc toward its fade side: left for clockwise spin, right for anticlockwise
    bank: (-dir * r.hyzer * Math.PI) / 180,
    pitch: ((r.launch + r.nose) * Math.PI) / 180,
    spin: r.spin ?? 1,
    dir,
    mode: 'flight',
    t: 0,
    apex: r.height ?? 1.2,
    landX: null,
    landY: null,
    aoa: 0,
    u: r.power,
  };
}

/** One 240Hz step. */
export function stepDisc(d: Disc, s: DiscState, o: DiscStepOpts, dt = DISC_DT) {
  if (s.mode === 'rest') return;
  s.t += dt;
  const gz = o.ground ? o.ground(s.x, s.y) : 0;

  if (s.mode === 'skid') {
    // sliding along the ground, slowing; it curls a little the way it's spinning
    const sp = Math.hypot(s.vx, s.vy);
    const grip = o.grip ? o.grip(s.x, s.y) : 0.35;
    const dec = 9.81 * (0.25 + grip * 0.9);
    const ns = Math.max(0, sp - dec * dt);
    if (ns < 0.05) {
      s.vx = s.vy = s.vz = 0;
      s.mode = 'rest';
      return;
    }
    const curl = s.dir * -0.35 * s.spin * dt;
    const c = Math.cos(curl);
    const sn = Math.sin(curl);
    const vx = (s.vx * c - s.vy * sn) * (ns / sp);
    const vy = (s.vx * sn + s.vy * c) * (ns / sp);
    s.vx = vx;
    s.vy = vy;
    s.spin *= 1 - dt * 1.5;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z = o.ground ? o.ground(s.x, s.y) : 0;
    return;
  }

  // the air
  const ax = s.vx - o.wind.x;
  const ay = s.vy - o.wind.y;
  const az = s.vz;
  const as = Math.hypot(ax, ay, az) + 1e-6;
  const hs = Math.hypot(ax, ay) + 1e-6;
  // forward (horizontal, along the airflow) and right
  const fx = ax / hs;
  const fy = ay / hs;
  const rx = -fy;
  const ry = fx;
  // the disc's normal: tilted back by its pitch, to the right by its bank
  const cp = Math.cos(s.pitch);
  const sp = Math.sin(s.pitch);
  const cb = Math.cos(s.bank);
  const sb = Math.sin(s.bank);
  let nx = -fx * sp + rx * sb * cp;
  let ny = -fy * sp + ry * sb * cp;
  let nz = cp * cb;
  const nl = Math.hypot(nx, ny, nz);
  nx /= nl;
  ny /= nl;
  nz /= nl;
  // airflow direction
  const ux = ax / as;
  const uy = ay / as;
  const uz = az / as;
  const nu = nx * ux + ny * uy + nz * uz;
  const aoa = Math.asin(clamp(-nu, -1, 1));
  // lift: perpendicular to the airflow, on the disc's top side
  let lx = nx - nu * ux;
  let ly = ny - nu * uy;
  let lz = nz - nu * uz;
  const ll = Math.hypot(lx, ly, lz) + 1e-9;
  lx /= ll;
  ly /= ll;
  lz /= ll;
  // past about 25 degrees the disc stalls: lift falls away
  const a = clamp(aoa, -0.6, 0.9);
  const stall = 1 - smooth(0.4, 0.75, Math.abs(a));
  const cl = (d.cl0 + d.cla * a) * stall;
  const cd = d.cd0 + d.cda * (a - d.a0) * (a - d.a0);
  const q = d.k * as * as;
  const L = q * cl;
  const D = q * cd;
  s.vx += (L * lx - D * ux) * dt;
  s.vy += (L * ly - D * uy) * dt;
  s.vz += (L * lz - D * uz - GRAV) * dt;

  // precession: turn when fast, fade when slow
  const u = as / d.vd;
  const turnRate = K_TURN * -d.turn * smooth(0.7, 1.05, u) * (u * u);
  // fade grows as it slows, more with the nose up and as the spin dies
  const slow = smooth(0.95, 0.45, u);
  const fadeRate = K_FADE * (d.fade + 0.15) * slow * (1 + Math.max(0, a) * 2) * (1.6 - 0.6 * s.spin);
  s.bank = clamp(s.bank + s.dir * (turnRate - fadeRate) * dt, -MAX_BANK, MAX_BANK);
  s.spin *= 1 - dt * 0.04;
  // the disc's pitch slowly follows the airflow down (a simplification: a real disc holds its
  // attitude better, but without this the end of every flight stalls and drops like a leaf)
  s.pitch -= (aoa - TRIM_AOA) * K_PITCH * dt;

  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  s.apex = Math.max(s.apex, s.z);
  s.aoa = aoa;
  s.u = u;

  if (s.z <= gz) {
    s.z = gz;
    if (s.landX === null) {
      s.landX = s.x;
      s.landY = s.y;
    }
    // a shallow, fast landing skips on along the ground; a steep one digs in
    const hsp = Math.hypot(s.vx, s.vy);
    const steep = Math.atan2(-s.vz, hsp);
    const keep = clamp(1 - steep / 0.6, 0, 1) * 0.55;
    // the skip kicks toward the disc's low side
    const kick = Math.sin(s.bank) * hsp * 0.15 * keep;
    s.vx = s.vx * keep + rx * kick;
    s.vy = s.vy * keep + ry * kick;
    s.vz = 0;
    s.mode = 'skid';
  }
}

export const discMoving = (s: DiscState) => s.mode !== 'rest';

/** A throw from start to rest; the path every `every` steps. */
export function simThrow(d: Disc, r: Release, o: DiscStepOpts = { wind: { x: 0, y: 0 } }, every = 6) {
  const s = release(d, r);
  const path: { x: number; y: number; z: number; mode: DiscMode; bank: number }[] = [];
  let i = 0;
  while (s.mode !== 'rest' && s.t < 20) {
    if (i++ % every === 0) path.push({ x: s.x, y: s.y, z: s.z, mode: s.mode, bank: s.bank });
    stepDisc(d, s, o);
  }
  path.push({ x: s.x, y: s.y, z: s.z, mode: s.mode, bank: s.bank });
  return { s, path };
}

/** flat, full power throw, straight down +x */
export const FLAT: Release = { power: 1, hyzer: 0, nose: 0, launch: 10, aim: 0, style: 'rhbh' };

/** design airspeed (m/s) for a speed rating: a putter about 19, a distance driver about 30 */
export const designSpeed = (speed: number) => 16.5 + 1.15 * speed;

/** Where a flat, full throw first lands, with launch speed `v`. */
function flatCarry(d: Disc, v: number) {
  const disc = { ...d, v } as Disc;
  const s = release(disc, FLAT);
  while (s.mode === 'flight' && s.t < 20) stepDisc(disc, s, { wind: { x: 0, y: 0 } });
  return Math.hypot(s.landX ?? s.x, s.landY ?? s.y);
}

export const DISCS: Disc[] = DISC_DEFS.map((def) => {
  const d: Disc = { ...def, ...aero(def), v: 0, vd: designSpeed(def.speed) };
  let lo = 8;
  let hi = 50;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (flatCarry(d, mid) < d.target) lo = mid;
    else hi = mid;
  }
  d.v = (lo + hi) / 2;
  return d;
});
