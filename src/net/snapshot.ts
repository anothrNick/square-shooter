import { GUNS, type GunId } from '../shared/guns';
import type { Ally, BossId, Bullet, Hazard, Human, Operator, Pickup, PickupKind, World } from '../shared/types';
import { Reader, Writer } from './codec';

/**
 * Snapshots: what a guest needs to draw the world, ~20 times a second, as compact binary.
 *
 * Only what changes all the time goes in a snapshot (positions, aim, health, animation). What an
 * entity *is* (kind, name, colours, guns, boss type…) changes rarely, so it goes as a `Meta` over
 * the reliable channel, once per entity and again when it changes.
 */
export const SNAPSHOT_VERSION = 1;

export const GUN_IDS = Object.keys(GUNS) as GunId[];
const ALLY_KINDS: Ally['kind'][] = ['dog', 'turret', 'drone', 'smoke', 'strike'];
const PICKUP_KINDS: PickupKind[] = ['xp', 'heart', 'shield', 'magnet', 'chest'];
const HAZARD_KINDS: Hazard['kind'][] = ['shell', 'fuse', 'split'];
const FACINGS: Human['facing'][] = ['lf', 'lb', 'rf', 'rb'];
const BOSS_PHASES: NonNullable<Human['boss']>['phase'][] = ['idle', 'wind', 'charge'];

/** Positions go as 1/4 px. */
const Q = 4;

/** What a human (or operator) is: sent once, and again when it changes. */
export interface Meta {
  id: number;
  kind: string;
  name: string;
  team: Human['team'];
  colors: Human['colors'];
  look?: string;
  box?: Human['box'];
  size?: number;
  elite: boolean;
  affix?: Human['affix'];
  boss?: BossId;
  playerNo?: number;
  /** [gun id, evolved] for each gun */
  guns: [GunId, boolean][];
  /** operators */
  role?: string;
  ownerId?: number;
  index?: number;
}

export function metaOf(h: Human): Meta {
  const m: Meta = { id: h.id, kind: h.kind, name: h.name, team: h.team, colors: h.colors, elite: h.elite, guns: h.guns.map((g) => [g.id, g.evolved]) };
  if (h.look) m.look = h.look;
  if (h.box) m.box = h.box;
  if (h.size) m.size = h.size;
  if (h.affix) m.affix = h.affix;
  if (h.boss) m.boss = h.boss.id;
  if (h.playerNo !== undefined) m.playerNo = h.playerNo;
  const op = h as Operator;
  if (op.role) {
    m.role = op.role;
    m.ownerId = op.ownerId;
    m.index = op.index;
  }
  return m;
}

/** Bullet colours go as an index into a palette both sides build up (new entries over the reliable channel). */
export class Palette {
  colors: string[] = [];
  private index = new Map<string, number>();
  of(c: string): number {
    let i = this.index.get(c);
    if (i === undefined) {
      i = this.colors.length;
      this.colors.push(c);
      this.index.set(c, i);
    }
    return i;
  }
}

// --- decoded shapes ------------------------------------------------------------------------------

export interface HumanState {
  id: number;
  x: number;
  y: number;
  aimX: number;
  aimY: number;
  facing: Human['facing'];
  moving: boolean;
  sprinting: boolean;
  alive: boolean;
  downed: boolean;
  invulnerable: boolean;
  animTime: number;
  speed: number;
  dodgeTime: number;
  dodgeX: number;
  dodgeY: number;
  moveX: number;
  moveY: number;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  charge: number;
  revive: number;
  bossPhase: NonNullable<Human['boss']>['phase'];
  bossDx: number;
  bossDy: number;
  scopeTargetId: number;
  scopeCharge: number;
}

export interface Snapshot {
  tick: number;
  time: number;
  humans: HumanState[];
  squad: HumanState[];
  allies: Ally[];
  bullets: (Pick<Bullet, 'id' | 'x' | 'y' | 'vx' | 'vy' | 'gun' | 'team' | 'size' | 'range' | 'maxRange' | 'blast'> & { lob: boolean; colorIdx: number })[];
  pickups: Pickup[];
  hazards: Hazard[];
}

// --- encoding ------------------------------------------------------------------------------------

function writeHuman(o: Writer, h: Human) {
  o.u32(h.id);
  o.i16(h.x * Q);
  o.i16(h.y * Q);
  o.i16(h.aimX - h.x);
  o.i16(h.aimY - h.y);
  o.u8(FACINGS.indexOf(h.facing) | (h.moving ? 4 : 0) | (h.sprinting ? 8 : 0) | (h.alive ? 16 : 0) | (h.downed ? 32 : 0) | (h.invulnerable ? 64 : 0));
  o.f32(h.animTime);
  o.u8(h.speed * 100);
  o.u8(h.dodgeTime * 600);
  o.i8(h.dodgeX * 127);
  o.i8(h.dodgeY * 127);
  o.i8(h.input.moveX * 127);
  o.i8(h.input.moveY * 127);
  o.f32(h.hp);
  o.f32(h.maxHp);
  o.f32(h.armor);
  o.f32(h.maxArmor);
  o.u8((h.brain?.charge ?? 0) * 100);
  o.u8((h.revive ?? 0) * 60);
  o.u8(h.boss ? BOSS_PHASES.indexOf(h.boss.phase) : 0);
  o.i8((h.boss?.dx ?? 0) * 127);
  o.i8((h.boss?.dy ?? 0) * 127);
  o.u32(h.scopeTargetId ?? 0);
  o.u8(Math.max(0, h.scopeCharge ?? 0) * 200);
}

function readHuman(r: Reader): HumanState {
  const id = r.u32();
  const x = r.i16() / Q;
  const y = r.i16() / Q;
  const aimX = x + r.i16();
  const aimY = y + r.i16();
  const f = r.u8();
  return {
    id,
    x,
    y,
    aimX,
    aimY,
    facing: FACINGS[f & 3],
    moving: !!(f & 4),
    sprinting: !!(f & 8),
    alive: !!(f & 16),
    downed: !!(f & 32),
    invulnerable: !!(f & 64),
    animTime: r.f32(),
    speed: r.u8() / 100,
    dodgeTime: r.u8() / 600,
    dodgeX: r.i8() / 127,
    dodgeY: r.i8() / 127,
    moveX: r.i8() / 127,
    moveY: r.i8() / 127,
    hp: r.f32(),
    maxHp: r.f32(),
    armor: r.f32(),
    maxArmor: r.f32(),
    charge: r.u8() / 100,
    revive: r.u8() / 60,
    bossPhase: BOSS_PHASES[r.u8()] ?? 'idle',
    bossDx: r.i8() / 127,
    bossDy: r.i8() / 127,
    scopeTargetId: r.u32(),
    scopeCharge: r.u8() / 200,
  };
}

export function encodeSnapshot(w: World, pal: Palette, o = new Writer()): ArrayBuffer {
  o.reset();
  o.u8(SNAPSHOT_VERSION);
  o.u32(w.tick);
  o.f32(w.time);

  o.u16(w.humans.length);
  for (const h of w.humans) writeHuman(o, h);
  o.u16(w.squad.length);
  for (const h of w.squad) writeHuman(o, h);

  o.u16(w.allies.length);
  for (const a of w.allies) {
    o.u32(a.id);
    o.u8(ALLY_KINDS.indexOf(a.kind));
    o.u32(a.ownerId);
    o.i16(a.x * Q);
    o.i16(a.y * Q);
    o.i16(a.z);
    o.f32(a.angle);
    o.u8((a.moving ? 1 : 0) | (a.biting ? 2 : 0));
    o.i8(a.face);
    o.i8(a.side);
    o.f32(a.life);
    o.f32(a.cooldown);
    o.f32(a.radius ?? 0);
    o.f32(a.power ?? 0);
    o.u8(a.total ?? 0);
    o.u8(a.lines ?? 0);
    o.u8(a.index);
    o.f32(a.seed);
    o.u32(a.targetId);
    o.f32(a.animTime);
  }

  o.u16(w.bullets.length);
  for (const b of w.bullets) {
    o.u32(b.id);
    o.i16(b.x * Q);
    o.i16(b.y * Q);
    o.i16(b.vx);
    o.i16(b.vy);
    o.u8(GUN_IDS.indexOf(b.gun));
    o.u8((b.team === 'player' ? 1 : 0) | (b.lob ? 2 : 0) | (b.blast > 0 ? 4 : 0));
    o.u8(b.size * 10);
    o.u8(pal.of(b.color));
    o.u16(b.range);
    o.u16(b.maxRange);
  }

  o.u16(w.pickups.length);
  for (const p of w.pickups) {
    o.u32(p.id);
    o.u8(PICKUP_KINDS.indexOf(p.kind));
    o.i16(p.x * Q);
    o.i16(p.y * Q);
    o.u16(p.value);
    o.u8(p.pull ? 1 : 0);
  }

  o.u8(Math.min(255, w.hazards.length));
  for (const z of w.hazards.slice(0, 255)) {
    o.u32(z.id);
    o.u8(HAZARD_KINDS.indexOf(z.kind));
    o.i16(z.x * Q);
    o.i16(z.y * Q);
    o.u16(z.r);
    o.f32(z.t);
    o.f32(z.total);
  }
  return o.done();
}

export function decodeSnapshot(buf: ArrayBuffer): Snapshot | null {
  const r = new Reader(buf);
  if (r.u8() !== SNAPSHOT_VERSION) return null;
  const s: Snapshot = { tick: r.u32(), time: r.f32(), humans: [], squad: [], allies: [], bullets: [], pickups: [], hazards: [] };
  for (let n = r.u16(); n > 0; n--) s.humans.push(readHuman(r));
  for (let n = r.u16(); n > 0; n--) s.squad.push(readHuman(r));
  for (let n = r.u16(); n > 0; n--) {
    s.allies.push({
      id: r.u32(),
      kind: ALLY_KINDS[r.u8()],
      ownerId: r.u32(),
      x: r.i16() / Q,
      y: r.i16() / Q,
      z: r.i16(),
      angle: r.f32(),
      ...((f) => ({ moving: !!(f & 1), biting: !!(f & 2) }))(r.u8()),
      face: r.i8(),
      side: r.i8(),
      life: r.f32(),
      cooldown: r.f32(),
      radius: r.f32(),
      power: r.f32(),
      total: r.u8(),
      lines: r.u8(),
      index: r.u8(),
      seed: r.f32(),
      targetId: r.u32(),
      animTime: r.f32(),
    });
  }
  for (let n = r.u16(); n > 0; n--) {
    const id = r.u32();
    const x = r.i16() / Q;
    const y = r.i16() / Q;
    const vx = r.i16();
    const vy = r.i16();
    const gun = GUN_IDS[r.u8()];
    const f = r.u8();
    s.bullets.push({ id, x, y, vx, vy, gun, team: f & 1 ? 'player' : 'enemy', lob: !!(f & 2), blast: f & 4 ? 1 : 0, size: r.u8() / 10, colorIdx: r.u8(), range: r.u16(), maxRange: r.u16() });
  }
  for (let n = r.u16(); n > 0; n--) {
    s.pickups.push({ id: r.u32(), kind: PICKUP_KINDS[r.u8()], x: r.i16() / Q, y: r.i16() / Q, value: r.u16(), pull: r.u8() === 1, speed: 0 });
  }
  for (let n = r.u8(); n > 0; n--) {
    s.hazards.push({ id: r.u32(), kind: HAZARD_KINDS[r.u8()], x: r.i16() / Q, y: r.i16() / Q, r: r.u16(), t: r.f32(), total: r.f32(), damage: 0 });
  }
  return s;
}
