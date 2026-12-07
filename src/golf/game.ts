import { BALL_DT, BALL_R, CLUBS, M2FT, M2YD, moving, newBall, PUTT_RANGES, PUTTER, puttSpeed, stepBall, YD2M, type Ball, type Club } from './ball';
import { BUNKER, clamp, FAIRWAY, FAN_R, FRINGE, GREEN, heightAt, mulberry32, nearFans, nearTrees, normalAt, ROUGH, SURF, surfAt, TEE, WATER, type Course, type Hole, type Surface } from './course';

/**
 * A round of golf for one player: the hole you're on, your ball, your strokes, walking and
 * driving the cart around the course, addressing the ball and swinging. No drawing or DOM here.
 */

export type Mode = 'free' | 'address' | 'follow' | 'result' | 'holed' | 'final';

/** what happened this step, for the screen and the speakers */
export type GolfEvent =
  | { type: 'hit'; club: Club; power: number }
  | { type: 'cup' }
  /** (disc golf) the disc rattled the chains, or clanged off the basket, and didn't stay in */
  | { type: 'chains'; clang?: boolean }
  | { type: 'splash' }
  | { type: 'tree' }
  | { type: 'land'; surf: Surface }
  | { type: 'big'; text: string; sub: string; dur: number }
  | { type: 'feedback'; text: string; dur: number }
  | { type: 'hole' }
  /** a shot leaving the club: the ball's starting state (x, y, z, vx, vy, vz, backspin, sidespin, bite) and the swing */
  | { type: 'launch'; club: number; power: number; tempo: number; err: number; tee: boolean; b: [number, number, number, number, number, number, number, number, number, number, number]; roll: boolean }
  /** the crowd reacts: everyone in a group of this hole (`kind` of group), or anyone near (x, y) */
  | { type: 'crowd'; mood: 'cheer' | 'clap' | 'aww' | 'boo'; hole?: number; group?: 'green' | 'tee' | 'fairway'; x: number; y: number; radius?: number; dur: number; level?: number }
  | { type: 'fore'; x: number; y: number }
  /** a spectator got knocked flat (by the cart, a club, the ball), or got a fist bump */
  | { type: 'bonk'; i: number; how: 'cart' | 'club' | 'ball'; vx: number; vy: number; remote?: boolean }
  | { type: 'bump'; i: number };

export interface Controls {
  /** -1..1 */
  moveX: number;
  moveY: number;
  run: boolean;
  /** steer the cart toward the stick's direction (touch) instead of tank controls (keys) */
  stick?: boolean;
}

export const WALK = 4;
export const RUN = 7;
export const CART_MAX = 17;
/** how close you need to be to address the ball / get in the cart */
export const ADDRESS_RANGE = 2.5;
export const CART_RANGE = 6;
export const MAX_STROKES = 10;

export interface Golfer {
  x: number;
  y: number;
  /** facing (radians, 0 = east) */
  face: number;
  moving: boolean;
  running: boolean;
  /** walk cycle time */
  anim: number;
  inCart: boolean;
}

/** A spectator who's been knocked off their feet: sliding, lying there, then back up and home. */
export interface Knocked {
  /** seconds since */
  t: number;
  /** how long they stay down */
  dur: number;
  /** where they are now, from their spot */
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  /** which way they fell (-1 left, 1 right on screen) */
  dir: number;
}
/** how long a knocked spectator takes to get up and walk back */
export const GET_UP = 0.6;
/** spectators clear a circle this wide (metres) round a ball that's come to rest among them */
export const MAKE_WAY = 4.5;
export const WALK_BACK = 2;

export interface Cart {
  x: number;
  y: number;
  /** heading (radians, 0 = east) */
  a: number;
  v: number;
}

/** What a swing on the screen came to (see swing.ts). */
export interface SwingInput {
  /** how far back you took it: 1 is a full swing, more is an overswing */
  peak: number;
  /** seconds from the top to impact */
  tempo: number;
  /** sideways error through the downswing (+ right: a push / slice, - left) */
  err: number;
}

export interface ShotInfo {
  club: Club;
  power: number;
  err: number;
  tempo: number;
}

export function scoreName(d: number, strokes: number): string {
  if (strokes === 1) return 'HOLE IN ONE!';
  const names: Record<string, string> = { '-4': 'Condor', '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', '0': 'Par', '1': 'Bogey', '2': 'Double Bogey', '3': 'Triple Bogey' };
  return names[d] ?? `+${d}`;
}
export const fmtPar = (s: number) => (s === 0 ? 'E' : s > 0 ? `+${s}` : `${s}`);

/** What the screen needs to know about a hole: golf plays the course's holes; disc golf its own tees and lengths on them. */
export interface HoleInfo {
  num: number;
  par: number;
  /** metres, tee to pin */
  length: number;
  tee: { x: number; y: number };
  /** tee direction (unit) */
  tdx: number;
  tdy: number;
  pin: { x: number; y: number };
  /** the line of play, tee to green */
  path: [number, number][];
}

export class GolfGame {
  hole = 0;
  strokes = 0;
  scores: (number | null)[];
  ball: Ball = newBall();
  onTee = true;
  wind = { x: 0, y: 0 };
  player: Golfer = { x: 0, y: 0, face: 0, moving: false, running: false, anim: 0, inCart: false };
  cart: Cart = { x: 0, y: 0, a: 0, v: 0 };
  mode: Mode = 'free';
  /** aim direction (radians, 0 = east) */
  aim = 0;
  club = 0;
  /** the club you last hit (you carry it around) */
  lastClub = 0;
  /** spin for the next shot: -1 full backspin … 0 none … 1 full topspin (back to 0 each address) */
  spin = 0;
  puttIdx = 1;
  shot: ShotInfo | null = null;
  /** where the last shot was played from (for out of bounds: replay from there) */
  from = { x: 0, y: 0, tee: false };
  events: GolfEvent[] = [];
  /** spectators knocked over, by index */
  knocked = new Map<number, Knocked>();
  /**
   * Playing with others: holing out doesn't move you on by itself (the host moves everyone to the
   * next tee once all have holed out); you're free to roam meanwhile.
   */
  multi = false;
  /** (multiplayer) you've holed out and are waiting for the others */
  holeDone = false;
  /** spectators who've stepped back to give your ball room: where they are and where they're going, from their spot */
  aside = new Map<number, { dx: number; dy: number; tx: number; ty: number }>();
  protected timer = 0;
  protected rng: () => number;
  time = 0;

  constructor(
    public course: Course,
    seed = 1,
  ) {
    this.rng = mulberry32(seed);
    this.scores = course.holes.map(() => null);
    // start at the clubhouse, cart parked out front
    const ch = course.clubhouse;
    this.cart = { x: ch.x + 9, y: ch.y - ch.h / 2 - 10, a: -Math.PI / 2, v: 0 };
    this.player = { ...this.player, x: ch.x, y: ch.y - ch.h / 2 - 9, face: -Math.PI / 2 };
    this.setupHole(0);
  }

  get current(): Hole {
    return this.course.holes[this.hole];
  }
  /** disc golf, not golf */
  get disc(): boolean {
    return false;
  }
  /** a hole as it's played (see HoleInfo) */
  holeInfo(i = this.hole): HoleInfo {
    const h = this.course.holes[i];
    return { num: h.num, par: h.par, length: h.length, tee: h.tee, tdx: h.tdx, tdy: h.tdy, pin: h.pinPos, path: h.path };
  }
  /** a long distance, in the game's units (yards for golf) */
  fmtLong(m: number) {
    return `${Math.round(m * M2YD)} yd`;
  }
  get pin() {
    return this.current.pinPos;
  }
  get currentClub(): Club {
    return CLUBS[this.club];
  }

  emit(e: GolfEvent) {
    this.events.push(e);
  }

  setupHole(i: number) {
    this.hole = i;
    this.strokes = 0;
    this.holeDone = false;
    const h = this.current;
    this.placeBall(h.tee.x + h.tdx * 1.5, h.tee.y + h.tdy * 1.5, true);
    const a = this.rng() * Math.PI * 2;
    const ws = this.rng() * 6.5;
    this.wind = { x: Math.cos(a) * ws, y: Math.sin(a) * ws };
    this.mode = 'free';
    this.club = 0;
    this.shot = null;
    this.emit({ type: 'hole' });
    const info = this.holeInfo(i);
    this.emit({ type: 'big', text: `Hole ${i + 1}`, sub: `Par ${info.par} · ${this.fmtLong(info.length)}`, dur: 2.4 });
  }

  placeBall(x: number, y: number, tee: boolean) {
    const b = this.ball;
    b.x = x;
    b.y = y;
    b.z = heightAt(this.course, x, y) + BALL_R + (tee ? 0.03 : 0);
    b.vx = b.vy = b.vz = 0;
    b.mode = 'rest';
    this.onTee = tee;
  }

  /** what the ball is sitting on */
  lie(): Surface {
    return this.onTee ? TEE : surfAt(this.course, this.ball.x, this.ball.y);
  }

  /** How much of a full shot a club gets from the current lie. */
  lieFactor(c: Club): number {
    const s = this.lie();
    if (c.putter) return 1;
    if (s === BUNKER) return c.id === 'SW' ? 0.88 : SURF[BUNKER].lie;
    if (s === ROUGH) return c.head === 'wood' ? 0.74 : SURF[ROUGH].lie;
    if (c.id === 'DR' && !this.onTee) return 0.82;
    return SURF[s].lie;
  }

  pinDist() {
    return Math.hypot(this.ball.x - this.pin.x, this.ball.y - this.pin.y);
  }

  fmtDist(m: number) {
    const s = surfAt(this.course, this.ball.x, this.ball.y);
    return (s === GREEN || m < 20) && m < 40 ? `${Math.round(m * M2FT)} ft` : `${Math.round(m * M2YD)} yd`;
  }

  /** your score against par so far */
  toPar() {
    let s = 0;
    this.scores.forEach((v, i) => {
      if (v !== null) s += v - this.holeInfo(i).par;
    });
    return s;
  }

  /** Picks the club for the distance (the putter on the green). */
  autoClub() {
    const d = this.pinDist();
    const s = this.lie();
    if (s === GREEN || (s === FRINGE && d < 25)) {
      this.club = PUTTER;
      const ft = d * M2FT * 1.15;
      this.puttIdx = PUTT_RANGES.findIndex((r) => r >= ft);
      if (this.puttIdx < 0) this.puttIdx = PUTT_RANGES.length - 1;
      return;
    }
    let best = 7;
    for (let i = 7; i >= 0; i--) {
      if (CLUBS[i].yd * YD2M * this.lieFactor(CLUBS[i]) >= d * 0.98) {
        best = i;
        break;
      }
      if (i === 0) best = 0;
    }
    if (best === 0 && !this.onTee) best = 1;
    if (s === BUNKER && d < 70) best = 7;
    this.club = best;
  }

  nearBall() {
    return Math.hypot(this.player.x - this.ball.x, this.player.y - this.ball.y) <= ADDRESS_RANGE;
  }
  nearCart() {
    return Math.hypot(this.player.x - this.cart.x, this.player.y - this.cart.y) <= CART_RANGE;
  }
  canAddress() {
    return this.mode === 'free' && this.ball.mode === 'rest' && !this.holeDone && !this.player.inCart && this.nearBall();
  }

  enterAddress() {
    if (!this.canAddress()) return false;
    this.mode = 'address';
    this.spin = 0;
    this.autoClub();
    this.aim = Math.atan2(this.pin.y - this.ball.y, this.pin.x - this.ball.x);
    this.stance();
    return true;
  }
  exitAddress() {
    if (this.mode === 'address') this.mode = 'free';
  }

  /** stand beside the ball (a right-handed golfer: to the left of the line, facing it) */
  protected stance() {
    const dx = Math.cos(this.aim);
    const dy = Math.sin(this.aim);
    const far = this.currentClub.putter ? 0.55 : 0.75;
    this.player.x = this.ball.x + dy * far;
    this.player.y = this.ball.y - dx * far;
    this.player.face = this.aim + Math.PI / 2;
    this.player.moving = false;
  }

  changeClub(d: number) {
    if (this.mode !== 'address') return;
    this.club = clamp(this.club + d, 0, CLUBS.length - 1);
    this.stance();
  }
  /** spin setting, in quarter steps (+ toward topspin) */
  changeSpin(d: number) {
    if (this.mode !== 'address' || this.currentClub.putter) return;
    this.spin = clamp(Math.round((this.spin + d) * 4) / 4, -1, 1);
  }

  /**
   * How much a club can spin the ball from this lie: wedges most, the driver least; the rough
   * kills most of it (grass between club and ball), sand some.
   */
  spinControl(c: Club = this.currentClub): number {
    if (c.putter) return 0;
    const lie = this.lie();
    return clamp((c.spin - 0.7) / 1.0, 0.1, 1) * (lie === ROUGH ? 0.3 : lie === BUNKER ? 0.6 : 1);
  }

  /** Apply the spin setting to a ball leaving the club. */
  private applySpin(b: Ball, c: Club) {
    const k = this.spinControl(c);
    const sp = this.spin * k;
    // backspin climbs a little higher (more lift), checks and zips back; topspin flies lower and runs
    b.sb *= 1 - sp * 0.3;
    if (sp < 0) {
      b.bite += -sp * 0.25;
      b.zip = -sp * 4.5;
    } else b.top = sp;
  }

  /** putter strength setting */
  changePutt(d: number) {
    this.puttIdx = clamp(this.puttIdx + d, 0, PUTT_RANGES.length - 1);
  }
  aimBy(da: number) {
    if (this.mode !== 'address') return;
    this.aim += da;
    this.stance();
  }

  /** Launch velocity for a club at a power, in a direction. */
  launch(c: Club, power: number, dirOff: number, out: { vx: number; vy: number; vz: number }) {
    const a = this.aim + dirOff;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    if (c.putter) {
      const range = PUTT_RANGES[this.puttIdx] / M2FT;
      const v = puttSpeed(range * power);
      out.vx = dx * v;
      out.vy = dy * v;
      out.vz = 0;
      // along the slope of the green
      const n = normalAt(this.course, this.ball.x, this.ball.y);
      const d = out.vx * n.x + out.vy * n.y;
      out.vx -= n.x * d;
      out.vy -= n.y * d;
      out.vz -= n.z * d;
      return out;
    }
    const la = ((c.launch * Math.PI) / 180) * (this.lie() === BUNKER ? 1.15 : 1);
    const v = c.v * power;
    out.vx = dx * Math.cos(la) * v;
    out.vy = dy * Math.cos(la) * v;
    out.vz = Math.sin(la) * v;
    return out;
  }

  /**
   * Where a good, full swing with this club would go (no wind: reading the wind is your job).
   * Full shots stop where they first land; putts roll out.
   */
  preview(): { pts: { x: number; y: number; z: number }[]; end: { x: number; y: number }; mode: string } {
    const c = this.currentClub;
    const s = newBall(this.ball.x, this.ball.y, this.ball.z);
    s.sb = c.spin;
    this.applySpin(s, c);
    this.launch(c, c.putter ? 1 : this.lieFactor(c), 0, s);
    s.mode = c.putter ? 'roll' : 'flight';
    const pts: { x: number; y: number; z: number }[] = [];
    const opts = { pin: this.pin, wind: { x: 0, y: 0 }, stopAtLand: !c.putter, rng: () => 0.5 };
    for (let k = 0; moving(s) && k < 240 * 14; k++) {
      stepBall(this.course, s, BALL_DT, opts);
      if (k % (c.putter ? 6 : 4) === 0) pts.push({ x: s.x, y: s.y, z: s.z });
    }
    pts.push({ x: s.x, y: s.y, z: s.z });
    return { pts, end: { x: s.x, y: s.y }, mode: s.mode };
  }

  /** The swing reached the ball. */
  swing(sw: SwingInput) {
    if (this.mode !== 'address' || this.ball.mode !== 'rest') return;
    const c = this.currentClub;
    const rng = this.rng;
    let err = sw.err;
    let power = Math.min(sw.peak, 1.15);
    const msg: string[] = [];
    if (power > 1) {
      const o = power - 1;
      err += (rng() - 0.5) * o * 8;
      power = 1 + o * 0.45;
      msg.push('Overswing!');
    }
    let tempoTag = 'Good tempo';
    let curve = 0;
    if (sw.tempo < 0.12) {
      tempoTag = 'Rushed';
      curve -= 0.45;
      power *= 1.02;
    } else if (sw.tempo > 0.6) {
      tempoTag = 'Too slow';
      power *= 0.9;
      curve += 0.25;
    } else if (sw.tempo >= 0.18 && sw.tempo <= 0.42) tempoTag = 'Perfect tempo';
    const s = this.lie();
    let lie = this.lieFactor(c);
    if (s === ROUGH && !c.putter) {
      lie *= 0.94 + rng() * 0.1;
      err += (rng() - 0.5) * 0.25;
    }
    const dirOff = c.putter ? err * 0.018 : err * 0.045 + (rng() - 0.5) * 0.006;
    const b = this.ball;
    this.from = { x: b.x, y: b.y, tee: this.onTee };
    b.sb = c.putter ? 0 : c.spin * (s === ROUGH ? 0.55 : 1);
    b.ss = c.putter ? 0 : err * 1.15 + curve;
    b.bite = c.putter ? 0 : clamp((c.spin - 0.95) * 0.32, 0, 0.28) * (s === ROUGH ? 0.3 : 1);
    b.zip = 0;
    b.top = 0;
    if (!c.putter) this.applySpin(b, c);
    this.launch(c, c.putter ? clamp(power, 0, 1.15) : power * lie, dirOff, b);
    b.mode = c.putter ? 'roll' : 'flight';
    b.t = 0;
    b.carryX = b.carryY = null;
    b.bounces = 0;
    b.hitTree = false;
    b.hitFan = false;
    b.fanHit = undefined;
    b.lipped = false;
    b.apex = 0;
    b.dryX = b.x;
    b.dryY = b.y;
    this.onTee = false;
    this.strokes++;
    this.mode = 'follow';
    this.shot = { club: c, power, err, tempo: sw.tempo };
    this.lastClub = this.club;
    const shape = Math.abs(err) < 0.18 ? 'Straight' : err > 0 ? (err > 0.6 ? 'Big slice' : 'Fade') : err < -0.6 ? 'Big hook' : 'Draw';
    msg.unshift(`${Math.round(power * 100)}% power · ${tempoTag} (${sw.tempo.toFixed(2)}s)`);
    if (!c.putter) msg.push(shape + (curve < 0 ? ' (pulled)' : ''));
    this.emit({ type: 'feedback', text: msg.join('\n'), dur: 3.2 });
    this.emit({ type: 'hit', club: c, power });
    this.emit({ type: 'launch', club: this.club, power, tempo: sw.tempo, err, tee: this.from.tee, b: [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.sb, b.ss, b.bite, b.zip, b.top], roll: b.mode === 'roll' });
  }

  /** The ball has stopped (or found water, or gone out of bounds). */
  protected finishShot() {
    const b = this.ball;
    const m = b.mode;
    const c = this.shot?.club ?? this.currentClub;
    const h = this.current;
    const crowd = (mood: 'cheer' | 'clap' | 'aww' | 'boo', dur: number, at: { x: number; y: number }, group?: 'green' | 'tee' | 'fairway', radius?: number, level?: number) =>
      this.emit({ type: 'crowd', mood, hole: group ? this.hole : undefined, group, x: at.x, y: at.y, radius, dur, level });
    if (b.hitFan) {
      this.emit({ type: 'fore', x: b.x, y: b.y });
      this.emit({ type: 'feedback', text: "FORE! You hit a spectator. They'll live.", dur: 3.5 });
    }
    if (m === 'holed') {
      // par or better: a cheer; over par: they let you know (more over, louder, and they throw things)
      const over = this.strokes - h.par;
      if (over >= 1) crowd('boo', 2.5 + over, this.pin, 'green', 50, over);
      else crowd('cheer', 4.5, this.pin, 'green');
      this.emit({ type: 'cup' });
      this.mode = 'holed';
      this.timer = 0;
      b.x = this.pin.x;
      b.y = this.pin.y;
      b.vx = b.vy = b.vz = 0;
      this.scores[this.hole] = this.strokes;
      const d = this.strokes - h.par;
      this.emit({ type: 'big', text: scoreName(d, this.strokes), sub: `${this.strokes} stroke${this.strokes > 1 ? 's' : ''} · ${fmtPar(this.toPar())} overall`, dur: 4 });
      return;
    }
    if (m === 'water') {
      this.strokes++;
      this.emit({ type: 'splash' });
      crowd('aww', 2.6, { x: b.dryX, y: b.dryY }, undefined, 90);
      // drop it a few metres back from where it went in, on the line it came from
      let bx = this.from.x - b.dryX;
      let by = this.from.y - b.dryY;
      const L = Math.hypot(bx, by) || 1;
      bx /= L;
      by /= L;
      let px = b.dryX + bx * 3;
      let py = b.dryY + by * 3;
      for (let i = 0; i < 40 && surfAt(this.course, px, py) === WATER; i++) {
        px += bx * 1.5;
        py += by * 1.5;
      }
      this.placeBall(px, py, false);
      this.emit({ type: 'feedback', text: 'Splash! Water hazard: 1 stroke penalty. Ball dropped.', dur: 3.5 });
      this.emit({ type: 'big', text: 'Water', sub: 'Penalty stroke', dur: 2 });
    } else if (m === 'ob') {
      this.strokes++;
      this.placeBall(this.from.x, this.from.y, this.from.tee);
      this.emit({ type: 'feedback', text: 'Out of bounds: stroke and distance. Replay from the same spot.', dur: 3.5 });
      this.emit({ type: 'big', text: 'Out of bounds', sub: 'Stroke and distance', dur: 2.2 });
    } else {
      b.mode = 'rest';
      const s = surfAt(this.course, b.x, b.y);
      const dist = Math.hypot(b.x - this.from.x, b.y - this.from.y);
      const parts = [c.putter ? `${Math.round(dist * M2FT)} ft putt` : `${Math.round(dist * M2YD)} yd`];
      if (b.hitTree) parts.push('clipped a tree');
      if (b.lipped) parts.push('lipped out!');
      parts.push(`${this.fmtDist(this.pinDist())} ${c.putter ? 'left' : 'to pin'}`);
      if (b.hitFan) parts.push('hit a spectator');
      // the gallery has opinions
      const pd = this.pinDist();
      if (s === GREEN || s === FRINGE) {
        if (c.putter) {
          if (pd < 0.9 && dist > 2) crowd('aww', 2.4, this.pin, 'green');
        } else if (pd < 1.2) crowd('cheer', 3.2, this.pin, 'green');
        else if (pd < 5) crowd('clap', 3, this.pin, 'green');
        else if (pd < 12) crowd('clap', 1.8, this.pin, 'green');
      } else if (this.from.tee && !c.putter && s === FAIRWAY && dist > 178) crowd('clap', 2.6, this.from, 'tee');
      this.emit({ type: 'big', text: SURF[s].name, sub: parts.join(' · '), dur: 2.2 });
    }
    this.mode = 'result';
    this.timer = 0;
    if (this.strokes >= MAX_STROKES) {
      this.scores[this.hole] = MAX_STROKES;
      this.mode = 'holed';
      this.timer = 0;
      this.emit({ type: 'big', text: 'Picked up', sub: `Max ${MAX_STROKES} strokes`, dur: 3 });
      crowd('boo', 7, this.ball, 'green', 60, 5);
    }
  }

  /** Skip to where the shot ends up (the ball's flight and roll, all at once). */
  skipShot() {
    const still = { moveX: 0, moveY: 0, run: false };
    for (let i = 0; i < 60 * 90 && this.mode === 'follow'; i++) this.step(1 / 60, still);
  }

  /** (multiplayer) the host's wind for this hole */
  setWind(w: { x: number; y: number }) {
    this.wind = { x: w.x, y: w.y };
  }

  /** (multiplayer) the round's over: everyone to the scorecard */
  finish() {
    this.holeDone = false;
    this.mode = 'final';
    this.emit({ type: 'big', text: 'Round complete', sub: `${this.scores.reduce<number>((a, b) => a + (b ?? 0), 0)} strokes · ${fmtPar(this.toPar())}`, dur: 5 });
  }

  /** Back to playing alone (the host left): carry on from where you are. */
  endMulti() {
    this.multi = false;
    if (this.holeDone) this.nextHole();
  }

  protected nextHole() {
    if (this.hole < this.course.holes.length - 1) this.setupHole(this.hole + 1);
    else {
      this.mode = 'final';
      this.emit({ type: 'big', text: 'Round complete', sub: `${this.scores.reduce<number>((a, b) => a + (b ?? 0), 0)} strokes · ${fmtPar(this.toPar())}`, dur: 5 });
    }
  }

  /** Walk over to your ball (fast travel). */
  goToBall() {
    if (this.mode !== 'free' || this.ball.mode !== 'rest' || this.holeDone) return;
    const p = this.player;
    if (p.inCart) this.leaveCart();
    const a = Math.atan2(this.pin.y - this.ball.y, this.pin.x - this.ball.x);
    p.x = this.ball.x - Math.cos(a) * 1.6 + Math.sin(a) * 0.8;
    p.y = this.ball.y - Math.sin(a) * 1.6 - Math.cos(a) * 0.8;
    p.face = a;
    // the cart comes too, parked a few steps back (somewhere it fits)
    for (const [back, side] of [[5, 4.5], [5, -4.5], [7, 3], [7, -3], [9, 0], [12, 0]]) {
      const x = this.ball.x - Math.cos(a) * back + Math.sin(a) * side;
      const y = this.ball.y - Math.sin(a) * back - Math.cos(a) * side;
      if (!this.blocked(x, y, 1.2) && surfAt(this.course, x, y) !== GREEN) {
        this.cart = { x, y, a, v: 0 };
        break;
      }
    }
  }

  enterCart() {
    if (this.mode !== 'free' || this.player.inCart || !this.nearCart()) return false;
    this.player.inCart = true;
    return true;
  }
  leaveCart() {
    const p = this.player;
    if (!p.inCart) return;
    p.inCart = false;
    this.cart.v = 0;
    // step out on the driver's side (left), or the other side if that's blocked
    for (const side of [-1, 1]) {
      const x = this.cart.x + Math.cos(this.cart.a + (side * Math.PI) / 2) * 1.5;
      const y = this.cart.y + Math.sin(this.cart.a + (side * Math.PI) / 2) * 1.5;
      if (!this.blocked(x, y, 0.3)) {
        p.x = x;
        p.y = y;
        break;
      }
    }
    p.face = this.cart.a;
  }

  /** Can't stand / drive here: water, a tree trunk, the clubhouse, off the map. */
  blocked(x: number, y: number, r: number): boolean {
    const c = this.course;
    if (x < 2 || y < 2 || x > c.w - 2 || y > c.h - 2) return true;
    if (surfAt(c, x, y) === WATER) return true;
    if (this.fanNear(x, y, FAN_R + r) >= 0) return true;
    const ch = c.clubhouse;
    if (Math.abs(x - ch.x) < ch.w / 2 + r && Math.abs(y - ch.y) < ch.h / 2 + r) return true;
    let hit = false;
    nearTrees(c, x, y, (t) => {
      if (Math.hypot(t.x - x, t.y - y) < t.trunk + r) hit = true;
    });
    return hit;
  }

  /** The nearest standing spectator within `r` of (x, y) (index), or -1. */
  fanNear(x: number, y: number, r: number): number {
    let found = -1;
    let best = r;
    nearFans(this.course, x, y, (f) => {
      if (this.knocked.has(f.i)) return;
      const at = this.fanPos(f.i);
      const d = Math.hypot(at.x - x, at.y - y);
      if (d < best) [found, best] = [f.i, d];
    });
    return found;
  }

  /** Knock a spectator off their feet, sliding off at (vx, vy). */
  /** (`remote`: it happened on someone else's screen and is being shown here too) */
  knock(i: number, vx: number, vy: number, how: 'cart' | 'club' | 'ball', remote = false) {
    if (this.knocked.has(i)) return;
    this.knocked.set(i, { t: 0, dur: 3.5 + this.rng() * 2, dx: 0, dy: 0, vx, vy, dir: vx >= 0 ? 1 : -1 });
    this.emit({ type: 'bonk', i, how, vx, vy, remote });
    // (the gasp is shared by whoever did it)
    const f = this.course.fans[i];
    if (!remote) this.emit({ type: 'crowd', mood: 'aww', x: f.x, y: f.y, radius: 25, dur: 1.5 });
  }

  /** Where a spectator is right now (they may have been sent flying, or stepped aside for your ball). */
  fanPos(i: number) {
    const f = this.course.fans[i];
    const k = this.knocked.get(i);
    const a = this.aside.get(i);
    return { x: f.x + (k?.dx ?? 0) + (a?.dx ?? 0), y: f.y + (k?.dy ?? 0) + (a?.dy ?? 0) };
  }

  /**
   * A ball at rest in the crowd: everyone within MAKE_WAY of it steps back to the edge of a clear
   * circle (room to stand and swing), and walks back to their spot once the ball's gone.
   */
  private makeWay(dt: number) {
    const b = this.ball;
    const want = new Set<number>();
    if (b.mode === 'rest' && this.mode !== 'holed' && this.mode !== 'final') {
      nearFans(this.course, b.x, b.y, (f) => {
        const d = Math.hypot(f.x - b.x, f.y - b.y);
        if (d >= MAKE_WAY) return;
        want.add(f.i);
        const ux = d > 0.01 ? (f.x - b.x) / d : 1;
        const uy = d > 0.01 ? (f.y - b.y) / d : 0;
        const a = this.aside.get(f.i) ?? { dx: 0, dy: 0, tx: 0, ty: 0 };
        a.tx = b.x + ux * (MAKE_WAY + 0.6) - f.x;
        a.ty = b.y + uy * (MAKE_WAY + 0.6) - f.y;
        this.aside.set(f.i, a);
      });
    }
    for (const [i, a] of this.aside) {
      if (!want.has(i)) a.tx = a.ty = 0;
      // a brisk walk
      const ex = a.tx - a.dx;
      const ey = a.ty - a.dy;
      const d = Math.hypot(ex, ey);
      const step = Math.min(d, 1.8 * dt);
      if (d > 0) {
        a.dx += (ex / d) * step;
        a.dy += (ey / d) * step;
      }
      if (!want.has(i) && Math.hypot(a.dx, a.dy) < 0.02) this.aside.delete(i);
    }
  }

  /** A practice swing: anyone standing within reach in front of you gets bonked. */
  practiceSwing(power: number) {
    const p = this.player;
    if (p.inCart) return;
    const fx = Math.cos(p.face);
    const fy = Math.sin(p.face);
    nearFans(this.course, p.x, p.y, (f) => {
      if (this.knocked.has(f.i)) return;
      const dx = f.x - p.x;
      const dy = f.y - p.y;
      const d = Math.hypot(dx, dy);
      // the club sweeps the area in front of you (and a bit to each side)
      if (d > 1.7 || dx * fx + dy * fy < -0.2) return;
      const push = 3 + power * 4;
      this.knock(f.i, (dx / (d || 1)) * push, (dy / (d || 1)) * push, 'club');
    });
  }

  /** E next to someone: a fist bump. */
  greet(): boolean {
    const i = this.fanNear(this.player.x, this.player.y, 1.8);
    if (i < 0 || this.player.inCart) return false;
    this.emit({ type: 'bump', i });
    return true;
  }

  private stepKnocked(dt: number) {
    for (const [i, k] of this.knocked) {
      k.t += dt;
      if (k.t < k.dur) {
        // sliding to a stop
        const keep = Math.max(0, 1 - 4 * dt);
        k.vx *= keep;
        k.vy *= keep;
        const f = this.course.fans[i];
        const nx = f.x + k.dx + k.vx * dt;
        const ny = f.y + k.dy + k.vy * dt;
        if (surfAt(this.course, nx, ny) !== WATER) {
          k.dx += k.vx * dt;
          k.dy += k.vy * dt;
        }
      } else if (k.t > k.dur + GET_UP) {
        // back up: walk home
        const back = Math.min(1, dt / Math.max(0.01, k.dur + GET_UP + WALK_BACK - (k.t - dt)));
        k.dx -= k.dx * back;
        k.dy -= k.dy * back;
        if (k.t > k.dur + GET_UP + WALK_BACK) this.knocked.delete(i);
      }
    }
  }

  step(dt: number, ctl: Controls) {
    this.time += dt;
    this.stepKnocked(dt);
    this.makeWay(dt);
    const p = this.player;
    if (this.mode === 'free') {
      if (p.inCart) this.drive(dt, ctl);
      else this.walk(dt, ctl);
    } else {
      p.moving = false;
      this.cart.v *= Math.max(0, 1 - 3 * dt);
    }
    if (this.mode === 'follow') this.stepShot(dt);
    else if (this.mode === 'result') {
      this.timer += dt;
      if (this.timer > 1.2) this.mode = 'free';
    } else if (this.mode === 'holed') {
      this.timer += dt;
      if (this.timer > 3) {
        // (with others: wander about until everyone's in and the host moves us on)
        if (this.multi) {
          this.holeDone = true;
          this.mode = 'free';
        } else this.nextHole();
      }
    }
  }

  /** what makes the aim line change (it's worked out again when this does) */
  previewKey() {
    return `${this.club}|${this.aim.toFixed(4)}|${this.puttIdx}|${this.spin}|${this.ball.x.toFixed(2)}|${this.ball.y.toFixed(2)}`;
  }

  /** The ball in motion, for `dt`. */
  protected stepShot(dt: number) {
    // (anyone knocked over or stood aside isn't where the course says they are: the ball passes them by)
    const opts = { pin: this.pin, wind: this.wind, trees: true, rng: this.rng, skipFan: (i: number) => this.knocked.has(i) || this.aside.has(i) };
    const was = this.ball.mode;
    const hitTree = this.ball.hitTree;
    const fanBefore = this.ball.fanHit;
    for (let t = 0; t < dt - 1e-9 && moving(this.ball); t += BALL_DT) stepBall(this.course, this.ball, BALL_DT, opts);
    if (!hitTree && this.ball.hitTree) this.emit({ type: 'tree' });
    const fh = this.ball.fanHit;
    if (fh !== undefined && fh !== fanBefore) {
      const b = this.ball;
      this.knock(fh, b.vx * 0.4 + (this.rng() - 0.5), b.vy * 0.4 + (this.rng() - 0.5), 'ball');
    }
    if (was === 'flight' && this.ball.mode !== 'flight') this.emit({ type: 'land', surf: surfAt(this.course, this.ball.x, this.ball.y) });
    if (!moving(this.ball)) this.finishShot();
  }

  private walk(dt: number, ctl: Controls) {
    const p = this.player;
    let mx = ctl.moveX;
    let my = ctl.moveY;
    const l = Math.hypot(mx, my);
    if (l > 1) {
      mx /= l;
      my /= l;
    }
    p.moving = l > 0.1;
    p.running = p.moving && ctl.run;
    if (!p.moving) return;
    const sp = (ctl.run ? RUN : WALK) * Math.min(1, l) * (surfAt(this.course, p.x, p.y) === BUNKER ? 0.6 : 1);
    const nx = p.x + mx * sp * dt;
    const ny = p.y + my * sp * dt;
    // slide along whatever's in the way
    if (!this.blocked(nx, ny, 0.3)) {
      p.x = nx;
      p.y = ny;
    } else if (!this.blocked(nx, p.y, 0.3)) p.x = nx;
    else if (!this.blocked(p.x, ny, 0.3)) p.y = ny;
    p.face = Math.atan2(my, mx);
    p.anim += dt * (ctl.run ? 1.5 : 1);
  }

  private drive(dt: number, ctl: Controls) {
    const k = this.cart;
    const p = this.player;
    let throttle = 0;
    let steer = 0;
    if (ctl.stick) {
      // touch: point the stick where you want to go
      const l = Math.min(1, Math.hypot(ctl.moveX, ctl.moveY));
      if (l > 0.15) {
        const want = Math.atan2(ctl.moveY, ctl.moveX);
        let d = want - k.a;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        steer = clamp(d * 2, -1, 1);
        throttle = l * (Math.abs(d) > 2.2 ? -0.5 : 1);
      }
    } else {
      throttle = -ctl.moveY;
      steer = ctl.moveX;
    }
    const srf = surfAt(this.course, k.x, k.y);
    const cap = srf === BUNKER ? 4 : srf === ROUGH ? 12 : CART_MAX;
    if (throttle !== 0) {
      // braking is stronger than accelerating
      const accel = Math.sign(throttle) !== Math.sign(k.v) && Math.abs(k.v) > 0.3 ? 14 : 7.5;
      k.v += throttle * accel * dt;
    } else k.v *= Math.max(0, 1 - 1.4 * dt);
    k.v = clamp(k.v, -4, cap);
    if (Math.abs(k.v) > cap) k.v *= 0.95;
    // (a little less twitchy at top speed)
    k.a += steer * 2 * dt * clamp(Math.abs(k.v) / 4, 0, 1) * (1 - Math.min(0.35, Math.abs(k.v) / 50)) * Math.sign(k.v);
    const nx = k.x + Math.cos(k.a) * k.v * dt;
    const ny = k.y + Math.sin(k.a) * k.v * dt;
    // anyone in the way at more than a crawl goes flying (at a crawl, it's just a bump)
    if (Math.abs(k.v) > 2.5) {
      for (let guard = 0; guard < 6; guard++) {
        const i = this.fanNear(nx, ny, FAN_R + 1.1);
        if (i < 0) break;
        const f = this.course.fans[i];
        // thrown forward and off to whichever side they were on
        const side = Math.sign((f.x - k.x) * -Math.sin(k.a) + (f.y - k.y) * Math.cos(k.a)) || 1;
        const sp = Math.abs(k.v) * 0.8;
        const dir = Math.sign(k.v);
        this.knock(i, (Math.cos(k.a) * dir - Math.sin(k.a) * side * 0.8) * sp, (Math.sin(k.a) * dir + Math.cos(k.a) * side * 0.8) * sp, 'cart');
        k.v *= 0.85;
      }
    }
    if (!this.blocked(nx, ny, 0.9)) {
      k.x = nx;
      k.y = ny;
    } else k.v = -k.v * 0.25; // bump
    p.x = k.x;
    p.y = k.y;
    p.face = k.a;
    p.moving = false;
  }
}

export { CLUBS, PUTT_RANGES, PUTTER };
