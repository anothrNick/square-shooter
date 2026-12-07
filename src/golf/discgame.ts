import { CLUBS, M2FT, PUTTER } from './ball';
import { BUNKER, clamp, FAN_H, FAN_R, FAIRWAY, FRINGE, GREEN, heightAt, nearFans, nearTrees, outOfBounds, PATH, ROUGH, SURF, surfAt, TEE, WATER, type Course } from './course';
import { DISC_DT, DISCS, release, spinDir, stepDisc, type Disc, type DiscState, type Release, type Style } from './disc';
import { fmtPar, GolfGame, MAX_STROKES, scoreName, type HoleInfo, type SwingInput } from './game';

/**
 * Disc golf on Crookbark Woods (course.ts): narrow lanes through thick trees, a concrete tee pad at
 * the start of each hole and the basket where a golf course would put its pin, with the walking,
 * cart and crowds of golf, a bag of discs, and the disc flight model (disc.ts) instead of the ball.
 *
 * The "ball" (the base game's `ball`) is where your disc lies; while it flies, it follows the disc.
 * `club` is which disc in the bag; the base game's spin setting is the hyzer angle here, and
 * `forehand` switches the throw from a backhand to a forehand (sidearm): the disc spins the other
 * way, so it turns left and fades right.
 */

/** the basket: the chains catch a disc inside this radius, between these heights (m) */
export const BASKET_R = 0.3;
export const CHAINS_LO = 0.5;
export const CHAINS_HI = 1.3;
/** the top band, just above the chains */
const BAND_HI = 1.42;
/** inside this distance of the basket a putter throw is a putt */
export const PUTT_RANGE = 18;
/** the most hyzer (or anhyzer) you can dial in, degrees */
export const MAX_HYZER = 30;
/** a forehand gives up a little distance to a backhand */
export const FOREHAND_POWER = 0.95;
/** how far (m) a disc can stay from a tree trunk's centre (the trunk plus the disc's radius) */
const DISC_R = 0.106;

const holeCache = new WeakMap<Course, HoleInfo[]>();

/** The holes as they're played: tee pad to basket (the course's holes, measured to the pin). */
export function discHoles(c: Course): HoleInfo[] {
  let hs = holeCache.get(c);
  if (hs) return hs;
  hs = c.holes.map((h) => {
    const path: [number, number][] = [...h.path.slice(0, -1), [h.pinPos.x, h.pinPos.y]];
    let length = 0;
    for (let i = 1; i < path.length; i++) length += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    return { num: h.num, par: h.par, length, tee: h.tee, tdx: h.tdx, tdy: h.tdy, pin: h.pinPos, path };
  });
  holeCache.set(c, hs);
  return hs;
}

/** how hard each surface grabs a sliding disc (0..~2) */
const GRIP: Record<number, number> = { [ROUGH]: 0.9, [FAIRWAY]: 0.4, [GREEN]: 0.3, [TEE]: 0.35, [BUNKER]: 2, [WATER]: 2, [FRINGE]: 0.4, [PATH]: 0.12 };

/** the discs the auto-pick chooses between (the rest are there to pick yourself) */
const AUTO = ['PB', 'DW', 'AR', 'TH'];

export type DiscShot = { disc: Disc; power: number; err: number; tempo: number; putt: boolean; forehand: boolean };

export class DiscGame extends GolfGame {
  /** the disc in the air (null between throws) */
  declare flight: DiscState | null;
  /** the disc that's flying, and the throw */
  declare throwInfo: DiscShot | null;
  /** (spitting out of the chains or bouncing off the basket: a moment before it can be caught again) */
  declare private basketCD: number;
  declare private treeCD: number;
  /** a putt or throw's launch speed, by distance (cached: worked out by trial) */
  declare private puttCache: Map<string, { v: number; da: number }>;
  /** throwing forehand (sidearm) instead of backhand (putts are always the same push) */
  declare forehand: boolean;

  constructor(course: Course, seed = 1) {
    super(course, seed);
    this.flight = null;
    this.throwInfo = null;
    this.basketCD = 0;
    this.treeCD = 0;
    this.puttCache = new Map();
    this.forehand = false;
  }

  override get disc() {
    return true;
  }
  override holeInfo(i = this.hole): HoleInfo {
    return discHoles(this.course)[i];
  }
  override get pin() {
    return this.holeInfo().pin;
  }
  override fmtLong(m: number) {
    return `${Math.round(m * M2FT)} ft`;
  }
  override fmtDist(m: number) {
    return `${Math.round(m * M2FT)} ft`;
  }
  /** (the base game draws a golf club from this: a disc golfer has none, so it's never a putter) */
  override get currentClub() {
    return CLUBS[0];
  }
  get bagDisc(): Disc {
    return DISCS[this.club] ?? DISCS[0];
  }
  /** the hyzer angle dialled in (degrees; negative is anhyzer) */
  get hyzer() {
    return this.spin * MAX_HYZER;
  }
  override lieFactor() {
    return 1;
  }

  override setupHole(i: number) {
    super.setupHole(i);
    const h = this.holeInfo(i);
    // on the tee pad, a step in from its back edge
    this.placeBall(h.tee.x + h.tdx * 0.8, h.tee.y + h.tdy * 0.8, true);
    this.club = DISCS.findIndex((d) => d.id === 'TH');
  }

  /** A putt: close enough, with a putter in hand. */
  isPutt(d: Disc = this.bagDisc) {
    return d.kind === 'putter' && this.pinDist() < PUTT_RANGE;
  }

  override autoClub() {
    const d = this.pinDist();
    if (d < PUTT_RANGE) {
      this.club = DISCS.findIndex((x) => x.id === 'PB');
      return;
    }
    const pool = DISCS.filter((x) => AUTO.includes(x.id)).sort((a, b) => a.target - b.target);
    const pick = pool.find((x) => x.target >= d * 0.95) ?? pool[pool.length - 1];
    this.club = DISCS.indexOf(pick);
  }

  override enterAddress() {
    if (!this.canAddress()) return false;
    this.mode = 'address';
    this.spin = 0;
    this.autoClub();
    this.aim = Math.atan2(this.pin.y - this.ball.y, this.pin.x - this.ball.x);
    this.stance();
    return true;
  }

  /** stand just behind your lie, facing down the line */
  protected override stance() {
    this.player.x = this.ball.x - Math.cos(this.aim) * 0.45;
    this.player.y = this.ball.y - Math.sin(this.aim) * 0.45;
    this.player.face = this.aim;
    this.player.moving = false;
  }

  override changeClub(d: number) {
    if (this.mode !== 'address') return;
    this.club = clamp(this.club + d, 0, DISCS.length - 1);
  }
  /** the hyzer angle, in 5° steps (`d` in quarter steps of the base game's spin, +: more hyzer) */
  override changeSpin(d: number) {
    if (this.mode !== 'address') return;
    const step = 5 / MAX_HYZER;
    this.spin = clamp(Math.round((this.spin + d * (step / 0.25)) / step) * step, -1, 1);
  }
  override changePutt() {}
  /** backhand ⇄ forehand */
  toggleForehand() {
    if (this.mode !== 'address') return;
    this.forehand = !this.forehand;
  }
  /** how the next throw leaves the hand (a putt is always a backhand-style push) */
  get throwStyle(): Style {
    return this.forehand && !this.isPutt() ? 'rhfh' : 'rhbh';
  }

  override previewKey() {
    return `${super.previewKey()}|${this.club}|${this.spin}|${this.forehand}`;
  }

  /**
   * A putt's launch speed (one that reaches the chains' middle over the distance to the basket)
   * and the aim it needs (a touch right of the pole: even a putter fades a little).
   */
  private puttFit(d: Disc, dist: number, rise: number) {
    const key = `${d.id}|${dist.toFixed(1)}|${rise.toFixed(1)}`;
    const hit = this.puttCache.get(key);
    if (hit) return hit;
    const want = (CHAINS_LO + CHAINS_HI) / 2 + rise;
    const at = (v: number) => {
      const disc = { ...d, v };
      const s = release(disc, { ...PUTT_RELEASE, aim: 0 });
      while (s.mode === 'flight' && s.x < dist && s.t < 6) stepDisc(disc, s, { wind: { x: 0, y: 0 }, ground: () => -50 });
      return s.x >= dist ? s : null;
    };
    let lo = 2;
    let hi = 30;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if ((at(mid)?.z ?? -50) < want) lo = mid;
      else hi = mid;
    }
    const v = (lo + hi) / 2;
    const end = at(v);
    const fit = { v, da: end ? -Math.atan2(end.y, dist) : 0 };
    if (this.puttCache.size > 400) this.puttCache.clear();
    this.puttCache.set(key, fit);
    return fit;
  }

  /** The disc (with its launch speed for this throw) and how it leaves the hand, at full power with no mistakes. */
  private nominal(): { disc: Disc; r: Release; putt: boolean } {
    const d = this.bagDisc;
    const putt = this.isPutt(d);
    if (putt) {
      const rise = heightAt(this.course, this.pin.x, this.pin.y) - heightAt(this.course, this.ball.x, this.ball.y);
      const fit = this.puttFit(d, this.pinDist(), rise);
      return { disc: { ...d, v: fit.v }, r: { ...PUTT_RELEASE, aim: this.aim + fit.da, hyzer: this.hyzer * 0.3 }, putt };
    }
    const style = this.throwStyle;
    const fh = style === 'rhfh';
    return { disc: d, r: { power: fh ? FOREHAND_POWER : 1, hyzer: this.hyzer, nose: 0, launch: fh ? 9 : 10, aim: this.aim, style, height: fh ? 1.0 : 1.2 }, putt };
  }

  private launchState(disc: Disc, r: Release): DiscState {
    const s = release(disc, r, this.ball.x, this.ball.y);
    s.z += heightAt(this.course, this.ball.x, this.ball.y);
    return s;
  }

  private stepOpts(wind: { x: number; y: number }) {
    const c = this.course;
    return { wind, ground: (x: number, y: number) => heightAt(c, x, y), grip: (x: number, y: number) => GRIP[surfAt(c, x, y)] ?? 0.5 };
  }

  /**
   * Where a clean, full throw with this disc and angle would go (no wind: reading it is your job).
   * Throws stop where they first land; putts show the line into the chains.
   */
  override preview(): { pts: { x: number; y: number; z: number }[]; end: { x: number; y: number }; mode: string } {
    const { disc, r } = this.nominal();
    const s = this.launchState(disc, r);
    const o = this.stepOpts({ x: 0, y: 0 });
    const pts: { x: number; y: number; z: number }[] = [];
    let mode = 'land';
    for (let k = 0; s.mode === 'flight' && k < 240 * 14; k++) {
      stepDisc(disc, s, o);
      if (this.inChains(s)) {
        mode = 'holed';
        break;
      }
      if (outOfBounds(this.course, s.x, s.y)) {
        mode = 'ob';
        break;
      }
      if (k % 4 === 0) pts.push({ x: s.x, y: s.y, z: s.z });
    }
    if (mode === 'land' && surfAt(this.course, s.x, s.y) === WATER) mode = 'water';
    pts.push({ x: s.x, y: s.y, z: s.z });
    return { pts, end: { x: s.x, y: s.y }, mode };
  }

  /** inside the basket's chains */
  private inChains(s: DiscState) {
    const d = Math.hypot(s.x - this.pin.x, s.y - this.pin.y);
    if (d > BASKET_R) return false;
    const z = s.z - heightAt(this.course, this.pin.x, this.pin.y);
    return z > CHAINS_LO && z < CHAINS_HI;
  }

  /** The throw: the drag reached the release. */
  override swing(sw: SwingInput) {
    if (this.mode !== 'address' || this.ball.mode !== 'rest') return;
    const rng = this.rng;
    const { disc, r, putt } = this.nominal();
    let err = sw.err;
    let power = Math.min(sw.peak, 1.15);
    const msg: string[] = [];
    if (power > 1) {
      // over-reaching: a bit more, and wilder
      const o = power - 1;
      err += (rng() - 0.5) * o * 8;
      power = 1 + o * 0.45;
      msg.push('Over the top!');
    }
    let nose = 0;
    let spin = 1;
    let tempoTag = 'Good tempo';
    if (sw.tempo < 0.12) {
      // rushed: nose up, less spin (it stalls and fades)
      tempoTag = 'Rushed';
      nose += 4;
      spin -= 0.25;
    } else if (sw.tempo > 0.6) {
      tempoTag = 'Too slow';
      power *= 0.88;
      nose -= 2;
      spin -= 0.15;
    } else if (sw.tempo >= 0.18 && sw.tempo <= 0.42) tempoTag = 'Perfect tempo';
    if (this.lie() === ROUGH && !putt) err += (rng() - 0.5) * 0.15;
    spin = clamp(spin - Math.abs(err) * 0.15, 0.4, 1);
    // drifting right through the throw pushes it right and rolls it so it curves right (anhyzer on
    // a backhand, hyzer on a forehand); left, the other way
    const rel: Release = {
      ...r,
      power: (putt ? clamp(power, 0, 1.15) : power) * r.power,
      aim: this.aim + (putt ? err * 0.022 : err * 0.05 + (rng() - 0.5) * 0.006),
      hyzer: r.hyzer - err * (putt ? 4 : 14) * spinDir(r.style),
      nose: r.nose + nose,
      spin,
    };
    const b = this.ball;
    this.from = { x: b.x, y: b.y, tee: this.onTee };
    this.flight = this.launchState(disc, rel);
    this.throwInfo = { disc, power, err, tempo: sw.tempo, putt, forehand: rel.style === 'rhfh' };
    this.basketCD = 0;
    this.treeCD = 0;
    this.syncBall();
    b.t = 0;
    b.carryX = b.carryY = null;
    b.hitTree = false;
    b.hitFan = false;
    b.fanHit = undefined;
    b.apex = 0;
    b.dryX = b.x;
    b.dryY = b.y;
    this.onTee = false;
    this.strokes++;
    this.mode = 'follow';
    this.shot = { club: putt ? CLUBS[PUTTER] : CLUBS[0], power, err, tempo: sw.tempo };
    this.lastClub = 0;
    const shape = Math.abs(err) < 0.18 ? 'Clean release' : err > 0 ? (err > 0.6 ? 'Way off to the right' : 'A touch right') : err < -0.6 ? 'Way off to the left' : 'A touch left';
    msg.unshift(`${disc.name}${rel.style === 'rhfh' ? ' forehand' : ''} · ${Math.round(power * 100)}% · ${tempoTag} (${sw.tempo.toFixed(2)}s)`);
    msg.push(shape);
    this.emit({ type: 'feedback', text: msg.join('\n'), dur: 3.2 });
    this.emit({ type: 'hit', club: this.shot.club, power });
  }

  /** the ball (your lie, as the base game and the screen see it) follows the disc */
  private syncBall() {
    const s = this.flight;
    if (!s) return;
    const b = this.ball;
    b.x = s.x;
    b.y = s.y;
    b.z = s.z;
    b.vx = s.vx;
    b.vy = s.vy;
    b.vz = s.vz;
    b.mode = s.mode === 'flight' ? 'flight' : s.mode === 'skid' ? 'roll' : 'rest';
    b.apex = Math.max(b.apex, s.z - heightAt(this.course, s.x, s.y));
  }

  protected override stepShot(dt: number) {
    const s = this.flight;
    const info = this.throwInfo;
    if (!s || !info) {
      this.mode = 'free';
      return;
    }
    const o = this.stepOpts(this.wind);
    const b = this.ball;
    const wasFlying = s.mode === 'flight';
    let end: 'holed' | 'water' | 'ob' | null = null;
    for (let t = 0; t < dt - 1e-9 && s.mode !== 'rest'; t += DISC_DT) {
      stepDisc(info.disc, s, o);
      if (this.basketCD > 0) this.basketCD -= DISC_DT;
      if (this.treeCD > 0) this.treeCD -= DISC_DT;
      if (this.basket(s)) {
        end = 'holed';
        break;
      }
      if (s.mode === 'flight') this.obstacles(s);
      if (outOfBounds(this.course, s.x, s.y)) {
        end = 'ob';
        break;
      }
      const srf = surfAt(this.course, s.x, s.y);
      if (s.mode !== 'flight' && srf === WATER) {
        end = 'water';
        break;
      }
      if (srf !== WATER) {
        b.dryX = s.x;
        b.dryY = s.y;
      }
    }
    if (s.landX !== null && b.carryX === null) {
      b.carryX = s.landX;
      b.carryY = s.landY;
    }
    this.syncBall();
    if (wasFlying && s.mode !== 'flight' && !end) this.emit({ type: 'land', surf: surfAt(this.course, s.x, s.y) });
    if (end) {
      b.mode = end;
      this.flight = null;
      this.finishShot();
    } else if (s.mode === 'rest') {
      this.flight = null;
      this.finishShot();
    }
  }

  /** The basket: caught in the chains (true), or a bounce off its pole, cage or band. */
  private basket(s: DiscState): boolean {
    if (this.basketCD > 0) return false;
    const px = this.pin.x;
    const py = this.pin.y;
    const dx = s.x - px;
    const dy = s.y - py;
    const d = Math.hypot(dx, dy);
    if (d > 0.5) return false;
    const z = s.z - heightAt(this.course, px, py);
    const sp = Math.hypot(s.vx, s.vy);
    const bounce = (k: number, clang: boolean) => {
      // back off the way it came, slowed, dropping
      const nx = dx / (d || 1);
      const ny = dy / (d || 1);
      const vn = s.vx * nx + s.vy * ny;
      if (vn < 0) {
        s.vx -= 1.6 * vn * nx;
        s.vy -= 1.6 * vn * ny;
      }
      s.vx *= k;
      s.vy *= k;
      s.vz = Math.min(s.vz, 0) * 0.3;
      if (s.mode === 'flight') {
        s.bank *= 0.5;
        s.pitch = -0.3;
      }
      this.basketCD = 0.25;
      this.emit({ type: 'chains', clang });
    };
    if (d < BASKET_R && z > CHAINS_LO && z < CHAINS_HI) {
      // fast or off-centre (how far its line passes from the pole), the chains can spit it back out
      const off = sp > 0.5 ? Math.abs(dx * s.vy - dy * s.vx) / sp : 0;
      const p = clamp((sp - 14) / 14, 0, 0.7) + (off > BASKET_R * 0.7 ? 0.3 : off > BASKET_R * 0.45 ? 0.1 : 0);
      if (this.rng() < p) {
        bounce(0.2 + this.rng() * 0.2, false);
        return false;
      }
      return true;
    }
    // the top band
    if (d < BASKET_R + DISC_R && z >= CHAINS_HI && z < BAND_HI) {
      bounce(0.35, true);
      return false;
    }
    // the cage and tray under the chains (a disc dropping in from above lands in it: that counts)
    if (d < BASKET_R && z > 0.35 && z <= CHAINS_LO) {
      if (s.vz < -1 && sp < 4) return true;
      bounce(0.3, true);
      return false;
    }
    // the pole
    if (d < 0.05 + DISC_R && z <= 0.35) {
      bounce(0.25, true);
      return false;
    }
    return false;
  }

  /** Trees and people: a trunk knocks it back, a canopy swallows its speed, a spectator gets bonked. */
  private obstacles(s: DiscState) {
    if (this.treeCD > 0) return;
    const c = this.course;
    const b = this.ball;
    const rng = this.rng;
    nearTrees(c, s.x, s.y, (t) => {
      if (this.treeCD > 0) return;
      const dx = s.x - t.x;
      const dy = s.y - t.y;
      const d = Math.hypot(dx, dy);
      const z = s.z - heightAt(c, t.x, t.y);
      if (d < t.trunk + DISC_R && z < t.h * 0.45) {
        const nx = dx / (d || 1);
        const ny = dy / (d || 1);
        const vn = s.vx * nx + s.vy * ny;
        if (vn < 0) {
          s.vx -= 1.5 * vn * nx;
          s.vy -= 1.5 * vn * ny;
        }
        s.vx *= 0.35;
        s.vy *= 0.35;
        s.vz = Math.min(s.vz, 0);
        // knocked off its flight: it flutters down
        s.pitch = -0.4;
        s.bank = (rng() - 0.5) * 1.2;
        this.treeCD = 0.15;
        b.hitTree = true;
        this.emit({ type: 'tree' });
        return;
      }
      const cy = t.h * (t.pine ? 0.5 : 0.62);
      const rv = t.h * (t.pine ? 0.5 : 0.38);
      const dh = d / t.r;
      const dv = (z - cy) / rv;
      if (dh * dh + dv * dv < 0.75) {
        const k = 0.15 + rng() * 0.25;
        s.vx = s.vx * k + (rng() - 0.5) * 2;
        s.vy = s.vy * k + (rng() - 0.5) * 2;
        s.vz = Math.min(s.vz * k, 0);
        s.pitch = -0.5;
        s.bank = (rng() - 0.5) * 1.4;
        this.treeCD = 0.3;
        b.hitTree = true;
        this.emit({ type: 'tree' });
      }
    });
    if (this.treeCD > 0) return;
    nearFans(c, s.x, s.y, (f) => {
      if (this.treeCD > 0 || this.knocked.has(f.i) || this.aside.has(f.i)) return;
      const d = Math.hypot(s.x - f.x, s.y - f.y);
      if (d > FAN_R * f.s + DISC_R || s.z - heightAt(c, f.x, f.y) > FAN_H * f.s) return;
      this.knock(f.i, s.vx * 0.3 + (rng() - 0.5), s.vy * 0.3 + (rng() - 0.5), 'ball');
      s.vx *= -0.2;
      s.vy *= -0.2;
      s.vz = Math.min(s.vz, 0);
      s.pitch = -0.5;
      this.treeCD = 0.2;
      b.hitFan = true;
    });
  }

  /** The disc has stopped (or gone in, or found water, or gone out of bounds). */
  protected override finishShot() {
    const b = this.ball;
    const m = b.mode;
    const info = this.throwInfo;
    const putt = info?.putt ?? false;
    const h = this.holeInfo();
    const crowd = (mood: 'cheer' | 'clap' | 'aww' | 'boo', dur: number, at: { x: number; y: number }, group?: 'green' | 'tee' | 'fairway', radius?: number, level?: number) =>
      this.emit({ type: 'crowd', mood, hole: group ? this.hole : undefined, group, x: at.x, y: at.y, radius, dur, level });
    if (b.hitFan) {
      this.emit({ type: 'fore', x: b.x, y: b.y });
      this.emit({ type: 'feedback', text: 'You hit a spectator with a disc. They’ll live.', dur: 3.5 });
    }
    const dist = Math.hypot(b.x - this.from.x, b.y - this.from.y);
    if (m === 'holed') {
      const over = this.strokes - h.par;
      if (over >= 1) crowd('boo', 2.5 + over, this.pin, 'green', 50, over);
      else crowd('cheer', dist > 12 || this.strokes === 1 ? 5.5 : 4, this.pin, 'green');
      this.emit({ type: 'cup' });
      this.mode = 'holed';
      this.timer = 0;
      b.x = this.pin.x;
      b.y = this.pin.y;
      b.vx = b.vy = b.vz = 0;
      this.scores[this.hole] = this.strokes;
      const name = this.strokes === 1 ? 'ACE!' : scoreName(over, this.strokes);
      const how = putt ? `${Math.round(dist * M2FT)} ft putt` : `${Math.round(dist * M2FT)} ft throw`;
      this.emit({ type: 'big', text: name, sub: `${how} · ${this.strokes} throw${this.strokes > 1 ? 's' : ''} · ${fmtPar(this.toPar())} overall`, dur: 4 });
      return;
    }
    if (m === 'water') {
      this.strokes++;
      this.emit({ type: 'splash' });
      crowd('aww', 2.6, { x: b.dryX, y: b.dryY }, undefined, 90);
      // your lie is where it last crossed onto the water, a step back on dry land
      let bx = this.from.x - b.dryX;
      let by = this.from.y - b.dryY;
      const L = Math.hypot(bx, by) || 1;
      bx /= L;
      by /= L;
      let px = b.dryX + bx;
      let py = b.dryY + by;
      for (let i = 0; i < 40 && surfAt(this.course, px, py) === WATER; i++) {
        px += bx * 1.5;
        py += by * 1.5;
      }
      this.placeBall(px, py, false);
      this.emit({ type: 'feedback', text: 'In the drink: 1 throw penalty. Your lie is where it went in.', dur: 3.5 });
      this.emit({ type: 'big', text: 'Water', sub: 'Penalty throw', dur: 2 });
    } else if (m === 'ob') {
      this.strokes++;
      this.placeBall(this.from.x, this.from.y, this.from.tee);
      this.emit({ type: 'feedback', text: 'Out of bounds: 1 throw penalty. Rethrow from the same spot.', dur: 3.5 });
      this.emit({ type: 'big', text: 'Out of bounds', sub: 'Rethrow', dur: 2.2 });
    } else {
      b.mode = 'rest';
      const s = surfAt(this.course, b.x, b.y);
      const pd = this.pinDist();
      const parts = [`${Math.round(dist * M2FT)} ft ${putt ? 'putt' : ''}`.trim()];
      if (b.hitTree) parts.push('found a tree');
      parts.push(`${Math.round(pd * M2FT)} ft to the basket`);
      if (b.hitFan) parts.push('hit a spectator');
      if (putt) {
        if (pd < 3 && dist > 1) crowd('aww', 2.4, this.pin, 'green');
      } else if (pd < 1.5) crowd('cheer', 3.2, this.pin, 'green');
      else if (pd < 5) crowd('clap', 3, this.pin, 'green');
      else if (pd < 10) crowd('clap', 1.8, this.pin, 'green');
      const title = pd < 1.5 ? 'Parked!' : pd < 10 ? 'Circle 1' : SURF[s].name;
      this.emit({ type: 'big', text: title, sub: parts.join(' · '), dur: 2.2 });
    }
    this.mode = 'result';
    this.timer = 0;
    if (this.strokes >= MAX_STROKES) {
      this.scores[this.hole] = MAX_STROKES;
      this.mode = 'holed';
      this.timer = 0;
      this.emit({ type: 'big', text: 'Picked up', sub: `Max ${MAX_STROKES} throws`, dur: 3 });
      crowd('boo', 7, this.ball, 'green', 60, 5);
    }
  }
}

/** a putt: flat, from chest height, a little nose down */
const PUTT_RELEASE: Release = { power: 1, hyzer: 0, nose: -3, launch: 7, aim: 0, style: 'rhbh', height: 1.0 };
