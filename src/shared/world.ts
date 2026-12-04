import { updateBrain } from './ai';
import { buildCover, type CoverSpot } from './cover';
import { RUN_LENGTH, updateDirector } from './director';
import { MISSION_FIRST, updateMissions } from './missions';
import { activeShields, landSmoke, smokeBlinds, stepAllies } from './allies';
import { operatorFor, stepSquad, syncSquad } from './squad';
import { rallied, RALLY_REDUCTION, stepBosses } from './bosses';
import { onEnemyDeath, stepElites, stepHazards } from './elites';
import { GUNS, type GunId } from './guns';
import { generateLevel, OBSTACLE_PROPS, type Level, type Obstacle, type ObstacleKind } from './level';
import { clamp, nextRandom, normalize, rectsOverlap, segmentRectHit, SpatialGrid, type Rect, type Vec } from './math';
import { buildFlowField, buildNav, cellCenter, reachableFrom, updateNavRegion } from './nav';
import { addXp, coopXpShare, xpMultiplier, ADRENALINE_AT, chooseUpgrade, PICK_SECONDS, gunStats, medicStats, swiftRecovery, swiftSpeed, newGunState, newProgression, openChest, openLevelUp, passiveLevel } from './progression';
import type { Bullet, DeathCause, PlayerStats, GunState, Operator, Human, InputState, Pickup, PickupKind, Team, World } from './types';
import { emptyInput } from './types';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const MOVE_SPEED = 130; // px/s
/** Enemy bullets hurt less than the player's: there are many of them and one of you. */
export const ENEMY_DAMAGE_SCALE = 0.3;
/** Enemy bullets fly at this fraction of normal speed, so you can see and sidestep them. */
export const ENEMY_BULLET_SPEED = 0.5;
export const BODY_WIDTH = 16;
/** sprinting multiplies move speed by this, and you can't shoot */
export const SPRINT_SPEED = 1.6;
export const STAMINA_MAX = 100;
/** per second while sprinting (≈3.5s of sprint from full) */
export const STAMINA_DRAIN = 28;
/** per second once you've stopped sprinting for STAMINA_DELAY seconds */
export const STAMINA_REGEN = 24;
export const STAMINA_DELAY = 0.5;
/** after running dry, stamina must refill to this before you can sprint again */
export const STAMINA_RECOVER = 30;
/** Dodge roll: a quick burst of movement that bullets, blasts and bites pass through. */
/** the shared enemy pathing field only reaches this far (cost units: 10 per 8px cell ≈ 1600px of path) */
export const FLOW_RANGE = 2000;
export const DODGE_TIME = 0.32;
/** invulnerable for this much of the roll (from its start) */
export const DODGE_IFRAMES = 0.26;
/** × MOVE_SPEED during the roll (≈110px total) */
export const DODGE_SPEED = 2.65;
export const DODGE_COST = 25;
/** after a roll ends, before the next can start */
export const DODGE_COOLDOWN = 0.45;
/** mid-roll and still inside the invulnerable window */
export const dodging = (h: Human) => h.dodgeTime > DODGE_TIME - DODGE_IFRAMES;

/**
 * Bullets fly at chest height. The sim tracks them on the ground plane (so they collide with
 * obstacle footprints) and the renderer draws them BULLET_Z px higher on screen.
 */
export const BULLET_Z = 36;
/** Low cover within this distance of where a bullet was fired doesn't stop it (shooting over it). */
export const LOW_COVER_REACH = 56;
/** Chance a bullet from farther away sails over low cover anyway: it protects, but not completely. */
export const LOW_COVER_PASS = 0.55;
/** Armor soaks this share of each hit (and loses that much armor). */
export const ARMOR_ABSORB = 0.6;
/** Base radius (px, around the feet) inside which pickups fly to you. */
export const PICKUP_RADIUS = 70;
/** Too many gems on the floor get merged into older ones. */
export const MAX_GEMS = 300;
export const HEART_HEAL = 30;
export const SHIELD_AMOUNT = 35;
/** armor in a Scavenger shard */
export const SCAVENGER_SHARD = 10;

// --- body geometry (relative to the human's anchor = top-left of the torso) --------------------

/** Shoulder pivot the gun rotates around (screen space). */
/** Gun pivot: the shoulder for people, the turret for tanks. */
export const pivot = (h: Human): Vec => (h.box ? { x: h.x + BODY_WIDTH / 2, y: h.y + 51 - 30 } : { x: h.x + BODY_WIDTH / 2, y: h.y });

/** Center of the feet: the human's position on the ground. */
export const foot = (h: Human): Vec => ({ x: h.x + BODY_WIDTH / 2, y: h.y + 51 });

export function placeAtFoot(h: Human, p: Vec) {
  h.x = p.x - BODY_WIDTH / 2;
  h.y = p.y - 51;
}

/** Feet footprint used for movement collision. */
export const footbox = (h: Human): Rect =>
  h.box ? { x: h.x + 8 - h.box.fw / 2, y: h.y + 51 - h.box.fh / 2, w: h.box.fw, h: h.box.fh } : { x: h.x - 2, y: h.y + 46, w: BODY_WIDTH + 4, h: 10 };

/**
 * Ground-plane area a chest-height bullet must cross to hit this human. On screen it covers
 * shoulders to hips (heads and legs are above/below the bullet line).
 */
export const hitbox = (h: Human): Rect => {
  if (h.box) return { x: h.x + 8 - h.box.hw / 2, y: h.y + 51 - h.box.hh / 2 - 4, w: h.box.hw, h: h.box.hh };
  // mini-bosses are bigger targets (wider and deeper, centred on the same feet)
  const k = h.size ?? 1;
  const wd = (BODY_WIDTH + 6) * k;
  const ht = 26 * k;
  return { x: h.x + 8 - wd / 2, y: h.y + 49 - ht / 2, w: wd, h: ht };
};

export function aimAngle(h: Human): number {
  const p = pivot(h);
  return Math.atan2(h.aimY - p.y, h.aimX - p.x);
}

/** Where a human's (first) gun is held, and the angle it points (screen space). */
export function gunMount(h: Human): { x: number; y: number; angle: number } {
  const at = pivot(h);
  return { x: at.x, y: at.y, angle: Math.atan2(h.aimY - at.y, h.aimX - at.x) };
}

/** Muzzle position of a human's (first) gun in screen space. */
export function muzzle(h: Human): Vec {
  const def = GUNS[h.guns[0]?.id ?? 'pistol'];
  const m = gunMount(h);
  const flip = Math.cos(m.angle) < 0 ? -1 : 1;
  const len = def.length;
  const off = (def.yOffset + 1.5) * flip;
  return {
    x: m.x + Math.cos(m.angle) * len - Math.sin(m.angle) * off,
    y: m.y + Math.sin(m.angle) * len + Math.cos(m.angle) * off,
  };
}

/** Effective stats of a gun held by `h` (player passives applied). */
export const statsFor = (h: Human, g: GunState) => gunStats(g, h.prog?.passives, !!h.prog && h.hp < h.maxHp * ADRENALINE_AT, h.prog?.bonus?.damage ?? 0);

/** Fortify: standing still this long digs you in. */
export const FORTIFY_AFTER = 0.6;
export const fortified = (h: Human) => h.still >= FORTIFY_AFTER && passiveLevel(h, 'fortify') > 0;

export const isMelee = (h: Human) => h.guns.length === 0;

// --- construction -------------------------------------------------------------------------------

const SKINS = ['#f7c19b', '#876127', '#c68e5d', '#e8b48a'];

/** Pass a level to use it (tests use emptyLevel()); otherwise `area`'s biome is generated. */
export function createWorld(seed = Date.now() | 0, level?: Level, area = 0): World {
  const lvl = level ?? generateLevel(area, seed);
  const nav = buildNav(lvl);
  const w: World = {
    tick: 0,
    time: 0,
    runTime: 0,
    width: lvl.width,
    height: lvl.height,
    humans: [],
    squad: [],
    allies: [],
    bullets: [],
    pickups: [],
    hazards: [],
    stats: { dealt: {}, kills: {}, taken: 0, healed: 0, elites: 0, bosses: 0, missions: 0 },
    nextId: 1,
    rng: { seed },
    levelSeed: seed,
    events: [],
    queued: [],
    kills: 0,
    phase: 'playing',
    spawning: true,
    director: { spawnAcc: 0, nextElite: 180, nextSwarm: 150, nextTank: 360, bosses: 0, assault: false },
    missions: [],
    nextMissionAt: MISSION_FIRST,
    area: lvl.area,
    level: lvl,
    nav,
    reach: reachableFrom(nav, lvl.playerSpawn),
    spawnPoints: [],
    flow: new Int32Array(nav.cols * nav.rows),
    flowTimer: 0,
    obsGrid: new SpatialGrid<Obstacle>(128),
    cover: [],
    coverGrid: new SpatialGrid<CoverSpot>(128),
    humanGrid: new SpatialGrid<Human>(64),
  };
  w.spawnPoints = computeSpawnPoints(w);
  rebuildObstacleGrid(w);
  w.cover = buildCover(lvl, nav);
  rebuildCoverGrid(w);
  return w;
}

/** Edge-of-map spots that are walkable and connected to the player spawn (fallback spawns). */
function computeSpawnPoints(w: World): Vec[] {
  const out: Vec[] = [];
  const band = 140;
  for (let i = 0; i < w.reach.length; i++) {
    if (!w.reach[i]) continue;
    const c = cellCenter(w.nav, i);
    if (c.x < band || c.y < band || c.x > w.width - band || c.y > w.height - band) out.push(c);
  }
  return out;
}

function rebuildCoverGrid(w: World) {
  w.coverGrid.clear();
  for (const c of w.cover) w.coverGrid.insert(c, { x: c.x, y: c.y, w: 0, h: 0 });
}

/**
 * Put new obstacles into the level mid-run (mission sites: cargo, MG nests). Keeps the nav grid,
 * spatial index and cover spots in sync. Returns the obstacles (with fresh ids).
 */
export function addObstacles(w: World, list: { kind: ObstacleKind; x: number; y: number; w: number; h: number; hp?: number }[]): Obstacle[] {
  let id = w.level.obstacles.reduce((m, o) => Math.max(m, o.id), 0);
  const added: Obstacle[] = list.map((o) => {
    const hp = o.hp ?? OBSTACLE_PROPS[o.kind].hp;
    return { id: ++id, kind: o.kind, x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), h: Math.round(o.h), hp, maxHp: hp };
  });
  w.level.obstacles.push(...added);
  for (const o of added) updateNavRegion(w.nav, w.level, o);
  rebuildObstacleGrid(w);
  w.cover = buildCover(w.level, w.nav);
  rebuildCoverGrid(w);
  w.flowTimer = 0;
  return added;
}

/**
 * Network guests mirror the host's cover: drop obstacles by id, add new ones exactly as sent
 * (same ids), and keep nav, cover and grids in step.
 */
export function mirrorObstacles(w: World, add: Obstacle[], del: number[]) {
  if (!add.length && !del.length) return;
  const gone = new Set(del);
  const removed = w.level.obstacles.filter((o) => gone.has(o.id));
  w.level.obstacles = w.level.obstacles.filter((o) => !gone.has(o.id));
  w.level.obstacles.push(...add.map((o) => ({ ...o })));
  for (const o of [...removed, ...add]) updateNavRegion(w.nav, w.level, o);
  rebuildObstacleGrid(w);
  w.cover = add.length ? buildCover(w.level, w.nav) : w.cover.filter((c) => !gone.has(c.obsId));
  rebuildCoverGrid(w);
}

function rebuildObstacleGrid(w: World) {
  w.obsGrid.clear();
  for (const o of w.level.obstacles) w.obsGrid.insert(o, o);
}

export interface SpawnOpts {
  team: Team;
  name: string;
  x: number;
  y: number;
  guns: GunId[];
  kind?: string;
  shirt?: string;
  pants?: string;
  hp?: number;
  speed?: number;
  touchDamage?: number;
  xpValue?: number;
  knockResist?: number;
}

export function spawnHuman(w: World, opts: SpawnOpts): Human {
  const h = makeHuman(w, opts);
  if (opts.team === 'player') {
    h.prog = newProgression();
    h.armor = h.maxArmor; // start the run fully plated
    h.playerNo = party(w).length;
  }
  w.humans.push(h);
  // co-op: everyone's squad is capped smaller
  if (opts.team === 'player' && party(w).length > 1) for (const p of party(w)) p.prog!.squadCap = COOP_SQUAD;
  return h;
}

/** A human that isn't added to the world (operators live in `World.squad`). */
export function makeHuman(w: World, opts: SpawnOpts): Human {
  const skin = SKINS[Math.floor(nextRandom(w.rng) * SKINS.length)];
  const h: Human = {
    id: w.nextId++,
    team: opts.team,
    kind: opts.kind ?? opts.team,
    name: opts.name,
    x: opts.x,
    y: opts.y,
    facing: 'rf',
    moving: false,
    animTime: 0,
    aimX: opts.x + 100,
    aimY: opts.y,
    hp: opts.hp ?? 100,
    maxHp: opts.hp ?? 100,
    armor: 0,
    maxArmor: opts.team === 'player' ? 50 : 0,
    alive: true,
    speed: opts.speed ?? 1,
    touchDamage: opts.touchDamage ?? 0,
    touchCooldown: 0,
    stamina: STAMINA_MAX,
    winded: false,
    staminaDelay: 0,
    sprinting: false,
    dodgeTime: 0,
    dodgeX: 0,
    dodgeY: 0,
    dodgeCooldown: 0,
    xpValue: opts.xpValue ?? 0,
    kx: 0,
    ky: 0,
    knockResist: opts.knockResist ?? 0,
    ghost: false,
    invulnerable: false,
    elite: false,
    guns: opts.guns.map((id) => newGunState(id)),
    pinned: 0,
    stunned: 0,
    suppressed: 0,
    still: 0,
    box: null,
    colors: { shirt: opts.shirt ?? '#9a9a9a', pants: opts.pants ?? '#333', skin },
    input: emptyInput(),
  };
  return h;
}

export const players = (w: World) => w.humans.filter((h) => h.team === 'player' && h.alive);
/** Everyone playing (co-op: up to 4), up or downed. */
export const party = (w: World) => w.humans.filter((h) => h.team === 'player' && h.prog);
export const partySize = (w: World) => Math.max(1, party(w).length);
export const MAX_PLAYERS = 4;
/** co-op squads are smaller (four full squads would bury the screen) */
export const COOP_SQUAD = 3;
/** co-op: stand by a downed teammate this long, this close, to get them back up (at REVIVE_HP of their health) */
export const REVIVE_TIME = 3;
export const REVIVE_RADIUS = 60;
export const REVIVE_HP = 0.35;

/** The living player nearest a point (null when everyone's down). */
export function nearestPlayer(w: World, at: Vec): Human | null {
  let best: Human | null = null;
  let bd = Infinity;
  for (const p of players(w)) {
    const f = foot(p);
    // (someone picking cards can't be hurt: go for anyone else first)
    const d = Math.hypot(f.x - at.x, f.y - at.y) + (p.invulnerable ? 1e6 : 0);
    if (d < bd) [best, bd] = [p, d];
  }
  return best;
}

// --- simulation ---------------------------------------------------------------------------------

/** how far (px) the aim has to cross the body's line before you turn: no flip-flopping (and jittery legs) when aiming straight up or down */
const TURN_MARGIN = 8;
/** Which way someone faces to look at (ax, ay), keeping their current side near the dividing lines. */
export function faceToward(h: Human, ax: number, ay: number): Human['facing'] {
  const p = pivot(h);
  const dx = ax - p.x;
  const dy = ay - (p.y - 40);
  const lr = dx < -TURN_MARGIN ? 'l' : dx > TURN_MARGIN ? 'r' : h.facing[0];
  const fb = dy < -TURN_MARGIN ? 'b' : dy > TURN_MARGIN ? 'f' : h.facing[1];
  return `${lr}${fb}` as Human['facing'];
}

/** Advance the world by exactly one fixed tick. Inputs must already be written to `human.input`. */
export function step(w: World): void {
  w.events = w.queued;
  w.queued = [];
  w.tick++;
  w.time += DT;
  if (w.phase === 'levelup' || w.phase === 'playing') pickClock(w);
  if (w.phase !== 'playing') return;
  markPickers(w);
  w.runTime += DT;

  const living = players(w);
  if (living.length && --w.flowTimer <= 0) {
    buildFlowField(w.nav, living.map(foot), w.flow, FLOW_RANGE);
    w.flowTimer = 12;
  }
  if (w.spawning) updateDirector(w);
  stepBosses(w);
  updateMissions(w);

  syncSquad(w);
  for (const h of w.humans) if (h.alive && h.brain) updateBrain(w, h, DT);
  for (const h of w.humans) if (h.alive) stepHuman(w, h, h.input);
  stepSquad(w);
  rebuildHumanGrid(w);
  stepAllies(w);
  separate(w);
  rebuildHumanGrid(w);
  contactDamage(w);
  stepBullets(w);
  stepHazards(w);
  stepElites(w);
  stepPickups(w);

  // drop dead enemies (the client turns their death event into an effect)
  w.humans = w.humans.filter((h) => h.alive || h.team === 'player');

  if (!w.humans.some((h) => h.team === 'player' && h.alive)) {
    w.phase = 'gameover';
    return;
  }
  stepRevives(w);
  for (const p of players(w)) {
    // Doc the Medic patches you up (armor too at higher levels; much faster when you're in trouble)
    const med = medicStats(p.prog);
    if (med) {
      const hps = med.hps * (p.hp < p.maxHp * 0.3 ? med.emergency : 1);
      const hp = Math.min(p.maxHp, p.hp + hps * DT);
      w.stats.healed += hp - p.hp;
      playerStats(w, p.id).healed += hp - p.hp;
      p.hp = hp;
      p.armor = Math.min(p.maxArmor, p.armor + med.aps * DT);
    }
    // Fortify: dug in, your armor knits back together
    if (fortified(p)) p.armor = Math.min(p.maxArmor, p.armor + 0.6 * passiveLevel(p, 'fortify') * DT);
  }
  // level-ups (and chests) for everyone at once: downed players pick too
  for (const p of party(w)) if (p.prog && (p.prog.pending > 0 || p.prog.chests > 0) && !p.prog.choices) openLevelUp(w, p);
  markPickers(w);
}

/**
 * Co-op: picking cards doesn't pause the run. A player with cards up stands still (their squad
 * still fights), can't be hurt, and enemies look for someone else to shoot.
 */
function markPickers(w: World) {
  const co = partySize(w) > 1;
  for (const p of party(w)) {
    const picking = co && !!p.prog?.choices;
    p.invulnerable = picking;
    if (picking) p.input = { ...emptyInput(), aimX: p.input.aimX, aimY: p.input.aimY };
  }
}

/** Co-op: a downed player comes back once a teammate has stood by them for REVIVE_TIME. */
function stepRevives(w: World) {
  for (const d of party(w)) {
    if (!d.downed) continue;
    const f = foot(d);
    const by = players(w).find((p) => Math.hypot(foot(p).x - f.x, foot(p).y - f.y) < REVIVE_RADIUS);
    d.revive = by ? (d.revive ?? 0) + DT : Math.max(0, (d.revive ?? 0) - DT * 0.5);
    if (d.revive < REVIVE_TIME || !by) continue;
    d.downed = false;
    d.alive = true;
    d.revive = 0;
    d.hp = Math.round(d.maxHp * REVIVE_HP);
    d.kx = d.ky = 0;
    w.events.push({ type: 'revive', id: d.id, by: by.id, x: f.x, y: f.y });
  }
}

/** Co-op: the card screen doesn't wait forever on anyone. */
function pickClock(w: World) {
  if (partySize(w) < 2) return;
  for (const p of party(w)) {
    if (!p.prog?.choices) continue;
    p.prog.pickTimer = (p.prog.pickTimer ?? PICK_SECONDS) - DT;
    if (p.prog.pickTimer <= 0) chooseUpgrade(w, p, 0);
  }
}

function rebuildHumanGrid(w: World) {
  w.humanGrid.clear();
  for (const h of w.humans) if (h.alive) w.humanGrid.insert(h, hitbox(h));
}

/** Move along one axis, then push out of anything solid we ended up overlapping. */
export function moveAxis(w: World, h: Human, dx: number, dy: number) {
  h.x = clamp(h.x + dx, 2, w.width - BODY_WIDTH - 2);
  h.y = clamp(h.y + dy, 11, w.height - 56);
  if (h.ghost) return;
  const push = (r: Rect) => {
    const fb = footbox(h);
    if (!rectsOverlap(fb, r)) return;
    if (dx > 0) h.x -= fb.x + fb.w - r.x;
    else if (dx < 0) h.x += r.x + r.w - fb.x;
    if (dy > 0) h.y -= fb.y + fb.h - r.y;
    else if (dy < 0) h.y += r.y + r.h - fb.y;
  };
  const near = w.obsGrid.query(footbox(h));
  for (const o of near) {
    if (!OBSTACLE_PROPS[o.kind].blocksMove) continue;
    // tanks (and a charging Juggernaut) go right through crates, hay, fences and cacti
    if ((h.box || h.boss?.phase === 'charge') && o.maxHp > 0 && rectsOverlap(footbox(h), o)) {
      damageObstacle(w, o, 1e6);
      continue;
    }
    push(o);
  }
  // tanks are solid: nobody walks through one, and a tank doesn't drive through you
  const fb = footbox(h);
  for (const o of w.humanGrid.query({ x: fb.x - 40, y: fb.y - 40, w: fb.w + 80, h: fb.h + 80 })) {
    if (o === h || !o.alive) continue;
    if (o.box || (h.box && o.team === 'player')) push(footbox(o));
  }
}

function stepHuman(w: World, h: Human, inp: InputState) {
  if (h.pinned > 0) h.pinned -= DT;
  if (h.stunned > 0) h.stunned -= DT;
  if (h.suppressed > 0) h.suppressed -= DT;
  if ((h.smoked ?? 0) > 0) h.smoked! -= DT;
  if ((h.choked ?? 0) > 0) h.choked! -= DT;
  // movement (normalized so diagonals aren't 41% faster); axes separately so we slide on walls
  let mx = h.pinned > 0 ? 0 : inp.moveX;
  let my = h.pinned > 0 ? 0 : inp.moveY;
  const ml = Math.hypot(mx, my);
  if (ml > 1) {
    mx /= ml;
    my /= ml;
  }
  // dodge roll: costs stamina, short cooldown; rolls where you're moving (or toward your aim if standing)
  if (h.dodgeCooldown > 0) h.dodgeCooldown -= DT;
  if (inp.dodge && h.dodgeTime <= 0 && h.dodgeCooldown <= 0 && h.stamina >= DODGE_COST * 0.8 && !h.box && !h.ghost) {
    let dx = mx;
    let dy = my;
    if (ml < 0.1) {
      const p0 = pivot(h);
      dx = inp.aimX - p0.x;
      dy = inp.aimY - p0.y;
    }
    const dl = Math.hypot(dx, dy) || 1;
    h.dodgeX = dx / dl;
    h.dodgeY = dy / dl;
    h.dodgeTime = DODGE_TIME;
    h.dodgeCooldown = DODGE_TIME + DODGE_COOLDOWN;
    h.stamina = Math.max(0, h.stamina - DODGE_COST);
    h.staminaDelay = STAMINA_DELAY;
    const f = foot(h);
    w.events.push({ type: 'dodge', id: h.id, x: f.x, y: f.y });
  }
  const rolling = h.dodgeTime > 0;
  if (rolling) h.dodgeTime = Math.max(0, h.dodgeTime - DT);

  // sprint: faster, burns stamina, no shooting
  h.sprinting = !rolling && inp.sprint && ml > 0.1 && !h.winded && h.stamina > 0 && !h.ghost;
  if (h.sprinting) {
    h.stamina -= STAMINA_DRAIN * DT;
    h.staminaDelay = STAMINA_DELAY;
    if (h.stamina <= 0) {
      h.stamina = 0;
      h.winded = true;
    }
  } else if (h.staminaDelay > 0) h.staminaDelay -= DT;
  else if (!rolling) {
    h.stamina = Math.min(STAMINA_MAX, h.stamina + STAMINA_REGEN * swiftRecovery(h) * DT);
    if (h.winded && h.stamina >= STAMINA_RECOVER) h.winded = false;
  }
  const adrenaline = h.prog && h.hp < h.maxHp * ADRENALINE_AT ? 1 + 0.06 * passiveLevel(h, 'adrenaline') : 1;
  const choke = (h.choked ?? 0) > 0 ? 0.5 : 1;
  const speed = MOVE_SPEED * h.speed * swiftSpeed(h) * adrenaline * choke * (h.sprinting ? SPRINT_SPEED : 1);
  if (rolling) {
    const rs = MOVE_SPEED * DODGE_SPEED * swiftSpeed(h);
    moveAxis(w, h, h.dodgeX * rs * DT, 0);
    moveAxis(w, h, 0, h.dodgeY * rs * DT);
  } else {
    moveAxis(w, h, (mx * speed + h.kx) * DT, 0);
    moveAxis(w, h, 0, (my * speed + h.ky) * DT);
  }
  const decay = Math.pow(0.0005, DT); // knockback fades in a fraction of a second
  h.kx *= decay;
  h.ky *= decay;
  h.moving = rolling || ml > 0.01;
  h.still = h.moving ? 0 : h.still + DT;
  h.animTime = h.moving ? h.animTime + DT * (h.sprinting ? 1.45 : 1) : 0; // quicker steps when sprinting
  if (h.touchCooldown > 0) h.touchCooldown -= DT;

  // facing follows the aim, so the body, gun and bullets always agree
  h.aimX = inp.aimX;
  h.aimY = inp.aimY;
  h.facing = faceToward(h, h.aimX, h.aimY);

  // in smoke, or looking through it, enemies can't see to shoot
  const blind = h.team === 'enemy' && inp.fire && smokeBlinds(w, h);
  // every gun you own fires on its own cooldown
  for (let i = 0; i < h.guns.length; i++) {
    const g = h.guns[i];
    const def = statsFor(h, g);
    if (def.special) continue; // specialists fight their own way (allies.ts)
    if (g.cooldown > 0) g.cooldown -= DT;
    if (g.reloadTimer > 0) {
      g.reloadTimer -= DT;
      if (g.reloadTimer <= 0) {
        g.reloadTimer = 0;
        g.ammo = def.clip;
      }
    }
    if (inp.reload && g.reloadTimer <= 0 && g.ammo < def.clip && !def.noReload) g.reloadTimer = def.reloadTime;
    if (inp.fire && !blind && !h.sprinting && !rolling && h.stunned <= 0 && g.cooldown <= 0 && g.reloadTimer <= 0) {
      if (g.ammo > 0 || def.noReload) fire(w, h, i);
      else g.reloadTimer = def.reloadTime;
    }
  }
}

function fire(w: World, h: Human, gi: number) {
  const g = h.guns[gi];
  const def = statsFor(h, g);
  if (!def.noReload) g.ammo--;
  // pinned down by your fire, they shoot slower (and wilder, below)
  const pinned = h.suppressed > 0;
  g.cooldown += def.fireInterval * (pinned ? 1.5 : 1);
  if (g.cooldown < 0) g.cooldown = 0;
  // extra guns are carried by squad operators: the shot comes from them
  const shooter = (gi > 0 && operatorFor(w, h.id, g.id)) || h;
  const m = shooter === h && gi > 0 ? muzzle(h) : muzzle(shooter);
  const mount = gunMount(shooter);
  const base = mount.angle;
  const n = def.pellets;
  const enemy = h.team === 'enemy';
  // grenades are lobbed: they burst where you aimed (or at max range)
  const range = def.blast > 0 ? clamp(Math.hypot(h.aimX - m.x, h.aimY - m.y), 60, def.range) : def.range;
  for (let k = 0; k < n; k++) {
    let a: number;
    if (def.fan && n > 1) {
      // evenly fanned projectiles with a touch of jitter
      const width = Math.max(def.spread, 0.09 * (n - 1));
      a = base - width / 2 + (width * k) / (n - 1) + (nextRandom(w.rng) - 0.5) * def.spread * 0.3;
    } else a = base + (nextRandom(w.rng) - 0.5) * def.spread;
    if (pinned) a += (nextRandom(w.rng) - 0.5) * 0.35;
    // enemy shots are slow enough to see and sidestep
    const speed = def.bulletSpeed * (n > 1 && !def.fan ? 0.85 + nextRandom(w.rng) * 0.3 : 1) * (enemy ? ENEMY_BULLET_SPEED : 1);
    const b: Bullet = {
      id: w.nextId++,
      ownerId: h.id,
      team: h.team,
      gun: g.id,
      x: m.x,
      y: m.y + BULLET_Z, // ground plane
      ox: m.x,
      oy: m.y + BULLET_Z,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      range,
      maxRange: range,
      damage: def.damage * (enemy ? ENEMY_DAMAGE_SCALE * (1 + 0.04 * (w.runTime / 60)) : 1),
      size: def.bulletSize,
      color: enemy ? '#ffb4a8' : def.bulletColor,
      pierce: def.pierce,
      hits: [],
      passed: [],
      blast: def.blast,
      knockback: def.knockback,
      pen: enemy ? 0 : 0.15 * passiveLevel(h, 'penetration'),
    };
    w.bullets.push(b);
  }
  w.events.push({ type: 'shot', ownerId: h.id, by: shooter.id, x: m.x, y: m.y, gun: g.id });
  if (g.ammo <= 0 && !def.noReload) g.reloadTimer = def.reloadTime; // auto-reload on empty
}

/** Keep the horde from collapsing into one stack: enemies push apart, and off the player. */
function separate(w: World) {
  const R = 13;
  for (const e of w.humans) {
    if (!e.alive || e.team !== 'enemy' || e.ghost || e.box) continue;
    const fe = foot(e);
    const near = w.humanGrid.query({ x: fe.x - R - 12, y: fe.y - 30 - R, w: 2 * R + 24, h: 2 * R + 20 });
    let px = 0;
    let py = 0;
    for (const o of near) {
      if (o === e || !o.alive || o.ghost || o.box) continue; // tanks block via moveAxis instead
      const fo = foot(o);
      const dx = fe.x - fo.x;
      const dy = (fe.y - fo.y) * 1.6; // footprints are wider than deep
      const d = Math.hypot(dx, dy);
      if (d >= R * 1.6 || d === 0) {
        if (d === 0) px += o.id < e.id ? 1 : -1;
        continue;
      }
      const push = ((R * 1.6 - d) / (R * 1.6)) * (o.team === 'player' ? 1.6 : 0.5);
      px += (dx / d) * push;
      py += (dy / d) * push;
    }
    if (px || py) {
      const k = 60 * DT; // up to ~60px/s of shove
      moveAxis(w, e, clamp(px, -2, 2) * k, 0);
      moveAxis(w, e, 0, clamp(py, -2, 2) * k);
    }
  }
}

function contactDamage(w: World) {
  for (const p of players(w)) {
    const hb = hitbox(p);
    for (const e of w.humanGrid.query(hb)) {
      if (e.team === p.team || !e.alive || e.touchDamage <= 0 || e.touchCooldown > 0 || dodging(p)) continue;
      if (!rectsOverlap(hitbox(e), hb)) continue;
      e.touchCooldown = 0.75;
      const f = foot(p);
      damage(w, p, e.touchDamage * (1 + 0.04 * (w.runTime / 60)), e.id, f.x, f.y - 30, null, e.ghost, 'melee');
      if (!p.alive) return;
    }
  }
}

function distToRect(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
  const dy = Math.max(r.y - y, 0, y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

const segBox = (x0: number, y0: number, x1: number, y1: number, pad = 0): Rect => ({
  x: Math.min(x0, x1) - pad,
  y: Math.min(y0, y1) - pad,
  w: Math.abs(x1 - x0) + pad * 2,
  h: Math.abs(y1 - y0) + pad * 2,
});

/**
 * First obstacle a chest-height shot from origin (ox,oy) would hit on the ground segment
 * (x0,y0)→(x1,y1). Shared by bullets and AI line-of-sight checks.
 */
export function shotBlocker(
  w: World,
  ox: number,
  oy: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts: { skipLow?: boolean; ignore?: number[] } = {},
): { o: Obstacle; t: number } | null {
  let best: Obstacle | null = null;
  let bestT = 2;
  for (const o of w.obsGrid.query(segBox(x0, y0, x1, y1))) {
    const props = OBSTACLE_PROPS[o.kind];
    if (!props.blocksBullets) continue;
    if (props.low && opts.skipLow) continue;
    if (opts.ignore && opts.ignore.includes(o.id)) continue;
    const t = segmentRectHit(x0, y0, x1, y1, o);
    if (t < 0 || t >= bestT) continue;
    if (props.low && distToRect(ox, oy, o) < LOW_COVER_REACH) continue;
    bestT = t;
    best = o;
  }
  return best ? { o: best, t: bestT } : null;
}

/** Ground-plane origin of a chest-height shot from a human, or from someone standing at `footPos`. */
export const shotOrigin = (h: Human): Vec => {
  const m = muzzle(h);
  return { x: m.x, y: m.y + BULLET_Z };
};
export const chestAt = (footPos: Vec): Vec => ({ x: footPos.x, y: footPos.y - 12 });

/** Would a shot from `from` reach `to` (both ground plane)? `tallOnly` ignores low cover. */
export function clearShot(w: World, from: Vec, to: Vec, tallOnly = false): boolean {
  return shotBlocker(w, from.x, from.y, from.x, from.y, to.x, to.y, { skipLow: tallOnly }) === null;
}

/**
 * How exposed someone standing at `spot` would be to a shooter whose feet are at `shooter`:
 * 1 = in the open, 0.5 = only low cover between them, 0 = behind solid cover.
 * Checks the middle and both shoulders, so half-hidden counts as exposed.
 */
export function exposure(w: World, shooter: Vec, spot: Vec): number {
  const o = chestAt(shooter);
  let worst = 0;
  for (const dx of [-8, 0, 8]) {
    const hit = shotBlocker(w, o.x, o.y, o.x, o.y, spot.x + dx, spot.y);
    if (!hit) return 1;
    if (OBSTACLE_PROPS[hit.o.kind].low) worst = 0.5;
  }
  return worst;
}

/** Could `h` shoot `target` right now without hitting cover? (aims at the torso) */
export function hasLineOfSight(w: World, h: Human, target: Human): boolean {
  const m = muzzle(h);
  const ox = m.x;
  const oy = m.y + BULLET_Z;
  const t = foot(target);
  return shotBlocker(w, ox, oy, ox, oy, t.x, t.y) === null;
}

function stepBullets(w: World) {
  const survivors: Bullet[] = [];
  const shields = activeShields(w);
  for (const b of w.bullets) {
    const nx = b.x + b.vx * DT;
    const ny = b.y + b.vy * DT;
    // mortar shells arc over everything and burst where they come down
    if (b.lob) {
      b.x = nx;
      b.y = ny;
      b.range -= Math.hypot(b.vx, b.vy) * DT;
      if (b.range > 0) survivors.push(b);
      else if (b.cloud) landSmoke(w, b);
      else explode(w, b.x, b.y, b);
      continue;
    }
    // low cover stops most shots from afar; some sail over it (grenades always do; drone rounds come from above)
    let wall = b.noWalls ? null : shotBlocker(w, b.ox, b.oy, b.x, b.y, nx, ny, { skipLow: b.blast > 0, ignore: b.passed });
    while (wall && OBSTACLE_PROPS[wall.o.kind].low && nextRandom(w.rng) < LOW_COVER_PASS + (b.pen ?? 0)) {
      b.passed.push(wall.o.id);
      wall = shotBlocker(w, b.ox, b.oy, b.x, b.y, nx, ny, { ignore: b.passed });
    }
    const wallT = wall ? wall.t : 2;

    // everyone this tick's path crosses before the wall, nearest first
    const hits: { h: Human; t: number }[] = [];
    for (const h of w.humanGrid.query(segBox(b.x, b.y, nx, ny))) {
      if (!h.alive || h.team === b.team || b.hits.includes(h.id) || dodging(h)) continue; // rounds pass through a roll
      const t = segmentRectHit(b.x, b.y, nx, ny, hitbox(h));
      if (t >= 0 && t < wallT) hits.push({ h, t });
    }
    hits.sort((a, c) => a.t - c.t);

    // a riot shield in the way stops enemy rounds (Siege Wall sends them back)
    if (b.team === 'enemy' && shields.length) {
      const firstT = Math.min(wallT, hits[0]?.t ?? 2);
      let block: { op: Operator; t: number; reflect: boolean } | null = null;
      for (const sh of shields) {
        const t = segmentRectHit(b.x, b.y, nx, ny, sh.rect);
        if (t >= 0 && t < firstT && (!block || t < block.t)) block = { op: sh.op, t, reflect: sh.reflect };
      }
      if (block) {
        const hx = b.x + (nx - b.x) * block.t;
        const hy = b.y + (ny - b.y) * block.t;
        w.events.push({ type: 'impact', x: hx, y: hy - BULLET_Z, kind: 'shield' });
        if (block.reflect) {
          b.team = 'player';
          b.ownerId = block.op.ownerId;
          b.vx = -b.vx;
          b.vy = -b.vy;
          b.x = b.ox = hx - b.vx * DT * 0.5;
          b.y = b.oy = hy - b.vy * DT * 0.5;
          b.hits = [];
          b.passed = [];
          b.range = b.maxRange;
          b.color = '#9be7ff';
          b.src = 'shield';
          survivors.push(b);
        }
        continue;
      }
    }

    let stopped = false;
    for (const { h, t } of hits) {
      const hx = b.x + (nx - b.x) * t;
      const hy = b.y + (ny - b.y) * t;
      if (b.blast > 0) {
        explode(w, hx, hy, b);
        stopped = true;
        break;
      }
      b.hits.push(h.id);
      const l = Math.hypot(b.vx, b.vy) || 1;
      damage(w, h, b.damage, b.ownerId, hx, hy - BULLET_Z, { x: (b.vx / l) * b.knockback, y: (b.vy / l) * b.knockback }, false, b.gun === 'flamer' ? 'fire' : 'shot', b.src ?? b.gun);
      if (b.pierce-- <= 0 || h.invulnerable) {
        stopped = true;
        break;
      }
    }
    if (stopped) continue;
    if (wall) {
      const hx = b.x + (nx - b.x) * wall.t;
      const hy = b.y + (ny - b.y) * wall.t;
      if (b.blast > 0) explode(w, hx, hy, b);
      else {
        w.events.push({ type: 'impact', x: hx, y: hy - BULLET_Z, kind: wall.o.kind });
        if (wall.o.maxHp > 0) damageObstacle(w, wall.o, b.damage);
      }
      continue;
    }
    b.x = nx;
    b.y = ny;
    b.range -= Math.hypot(b.vx, b.vy) * DT;
    const inside = b.x > -50 && b.y > -50 && b.x < w.width + 50 && b.y < w.height + 100;
    if (b.range > 0 && inside) survivors.push(b);
    else if (b.blast > 0 && inside) explode(w, b.x, b.y, b);
  }
  w.bullets = survivors;
}

/** Area damage around a ground point (grenades): hurts enemies and breaks destructible cover. */
export function explode(w: World, x: number, y: number, b: Pick<Bullet, 'blast' | 'damage' | 'team' | 'ownerId' | 'knockback'> & { gun?: string; src?: string }) {
  const r = b.blast;
  const area = { x: x - r, y: y - r - 30, w: r * 2, h: r * 2 + 30 };
  for (const h of w.humanGrid.query(area)) {
    if (!h.alive || h.team === b.team || dodging(h)) continue;
    const f = foot(h);
    const cx = f.x;
    const cy = f.y - 12;
    const d = Math.hypot(cx - x, cy - y);
    if (d > r) continue;
    const dir = normalize(cx - x, cy - y);
    damage(w, h, b.damage * (1 - 0.4 * (d / r)), b.ownerId, cx, cy - BULLET_Z, { x: dir.x * b.knockback, y: dir.y * b.knockback }, false, 'blast', b.src ?? b.gun);
  }
  for (const o of w.obsGrid.query(area)) {
    if (o.maxHp > 0 && distToRect(x, y, o) < r) damageObstacle(w, o, b.damage);
  }
  w.events.push({ type: 'explosion', x, y: y - BULLET_Z / 2, r });
}

export function damageObstacle(w: World, o: Obstacle, amount: number) {
  if (o.hp <= 0) return;
  o.hp -= amount;
  if (o.hp > 0) return;
  w.level.obstacles = w.level.obstacles.filter((x) => x !== o);
  updateNavRegion(w.nav, w.level, o);
  rebuildObstacleGrid(w);
  w.cover = w.cover.filter((c) => c.obsId !== o.id);
  rebuildCoverGrid(w);
  w.flowTimer = 0;
  w.events.push({ type: 'destroy', x: o.x, y: o.y, w: o.w, h: o.h, kind: o.kind });
  // Demolitions: cover that breaks goes up with a bang, hurting whoever hid behind it
  const p0 = players(w).reduce<Human | null>((b, p) => (!b || passiveLevel(p, 'demolitions') > passiveLevel(b, 'demolitions') ? p : b), null);
  const demo = p0 ? passiveLevel(p0, 'demolitions') : 0;
  if (demo > 0) explode(w, o.x + o.w / 2, o.y + o.h / 2, { blast: 46 + 4 * demo, damage: 10 * demo, team: 'player', ownerId: p0!.id, knockback: 160, src: 'demolitions' });
  // breaking cover sometimes turns up supplies
  const roll = nextRandom(w.rng);
  const luck = (1 + 0.2 * luckOfPlayers(w)) * lootFactor(w);
  const at = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
  if (roll < 0.03 * luck) spawnPickup(w, 'magnet', at.x, at.y, 1);
  else if (roll < 0.22 * luck) spawnPickup(w, 'heart', at.x, at.y, HEART_HEAL);
  else if (roll < 0.4 * luck) spawnPickup(w, 'shield', at.x, at.y, SHIELD_AMOUNT);
}

const luckOfPlayers = (w: World) => Math.max(0, ...players(w).map((p) => passiveLevel(p, 'luck')));

/**
 * `trueDamage` ignores armor. `knock` is a push in px/s.
 */
export function damage(
  w: World,
  h: Human,
  amount: number,
  ownerId: number,
  x: number,
  y: number,
  knock: Vec | null = null,
  trueDamage = false,
  cause: DeathCause = 'shot',
  /** what dealt it, for the damage report (a kit id, 'sidearm', 'demolitions'…) */
  src?: string,
) {
  if (!h.alive) return;
  if (dodging(h)) return;
  if (h.brain) h.brain.hurt = 0.6;
  if (h.invulnerable) {
    w.events.push({ type: 'hit', targetId: h.id, ownerId, x, y, damage: 0 });
    return;
  }
  // Fortify: dug in, you shrug off part of every hit
  if (fortified(h)) amount *= 1 - 0.06 * passiveLevel(h, 'fortify');
  // Suppression: your hits pin enemies down
  if (h.team === 'enemy') {
    const by = w.humans.find((p) => p.id === ownerId && p.team === 'player');
    const sup = by ? passiveLevel(by, 'suppression') : 0;
    if (sup > 0) h.suppressed = Math.max(h.suppressed, 0.4 * sup);
    // a Colonel's rally: troops near him shrug off part of every hit
    if (!h.boss && rallied(w, h)) amount *= 1 - RALLY_REDUCTION;
  }
  const before = h.hp + h.armor;
  const soaked = trueDamage ? 0 : Math.min(h.armor, amount * ARMOR_ABSORB);
  h.armor -= soaked;
  h.hp -= amount - soaked;
  if (knock && h.knockResist < 1) {
    h.kx += knock.x * (1 - h.knockResist);
    h.ky += knock.y * (1 - h.knockResist);
  }
  w.events.push({ type: 'hit', targetId: h.id, ownerId, x, y, damage: amount });
  const lost = before - Math.max(0, h.hp) - h.armor;
  if (h.team === 'player') {
    w.stats.taken += lost;
    playerStats(w, h.id).taken += lost;
  } else if (src) {
    w.stats.dealt[src] = (w.stats.dealt[src] ?? 0) + lost;
    const ps = playerStats(w, ownerId).dealt;
    ps[src] = (ps[src] ?? 0) + lost;
  }
  if (h.hp <= 0) {
    h.hp = 0;
    h.alive = false;
    // co-op: knocked down, not out, while a teammate is still standing
    if (h.prog && players(w).length > 0) {
      h.downed = true;
      h.revive = 0;
      h.dodgeTime = 0;
      h.sprinting = h.moving = false;
      const f = foot(h);
      w.events.push({ type: 'down', id: h.id, x: f.x, y: f.y });
      return;
    }
    const fall = knock ? (knock.x >= 0 ? 1 : -1) : h.facing[0] === 'l' ? 1 : -1;
    const f = foot(h);
    w.events.push({ type: 'death', id: h.id, killerId: ownerId, x: h.x + BODY_WIDTH / 2, y: h.y + 20, kind: h.kind, colors: h.colors, facing: h.facing, fall, footX: f.x, footY: f.y, cause, knockX: knock?.x ?? 0, knockY: knock?.y ?? 0 });
    if (h.team === 'enemy') {
      w.kills++;
      if (src) {
        w.stats.kills[src] = (w.stats.kills[src] ?? 0) + 1;
        const pk = playerStats(w, ownerId).kills;
        pk[src] = (pk[src] ?? 0) + 1;
      }
      if (h.boss) w.stats.bosses++;
      else if (h.elite || h.affix) w.stats.elites++;
      dropLoot(w, h);
      onEnemyDeath(w, h);
    }
  }
}

/** One player's share of the run stats (created on first use). */
export function playerStats(w: World, id: number): PlayerStats {
  const by = (w.stats.byPlayer ??= {});
  return (by[id] ??= { dealt: {}, kills: {}, taken: 0, healed: 0 });
}

function dropLoot(w: World, h: Human) {
  const f = foot(h);
  // Scavenger: kills sometimes leave an armor shard
  const scav = Math.max(0, ...players(w).map((p) => passiveLevel(p, 'scavenger')));
  const loot = lootFactor(w);
  if (scav > 0 && nextRandom(w.rng) < 0.04 * scav * loot) spawnPickup(w, 'shield', f.x - 10, f.y - 2, SCAVENGER_SHARD);
  if (h.xpValue > 0) dropGem(w, f.x, f.y - 4, w.director.assault ? Math.max(1, Math.round(h.xpValue * ASSAULT_XP)) : h.xpValue);
  if (h.boss) {
    // a mini-boss leaves a stash: a chest, patch-up supplies and a magnet for the XP pile
    for (let i = 0; i < partySize(w); i++) spawnPickup(w, 'chest', f.x + i * 16 - (partySize(w) - 1) * 8, f.y + 6, 1);
    spawnPickup(w, 'heart', f.x - 22, f.y, HEART_HEAL);
    spawnPickup(w, 'heart', f.x + 22, f.y, HEART_HEAL);
    spawnPickup(w, 'shield', f.x, f.y - 18, SHIELD_AMOUNT);
    spawnPickup(w, 'magnet', f.x + 30, f.y - 14, 1);
    return;
  }
  if (h.elite) {
    // co-op: a chest each
    for (let i = 0; i < partySize(w); i++) spawnPickup(w, 'chest', f.x + 14 + i * 16, f.y, 1);
    spawnPickup(w, 'heart', f.x - 14, f.y, HEART_HEAL);
    return;
  }
  const luck = (1 + 0.2 * luckOfPlayers(w)) * loot;
  // elites with a modifier usually leave supplies
  if (h.affix && nextRandom(w.rng) < 0.6 * loot) {
    if (nextRandom(w.rng) < 0.5) spawnPickup(w, 'heart', f.x + 8, f.y, HEART_HEAL);
    else spawnPickup(w, 'shield', f.x + 8, f.y, SHIELD_AMOUNT);
    return;
  }
  const roll = nextRandom(w.rng);
  if (roll < 0.015 * luck) spawnPickup(w, 'magnet', f.x + 8, f.y, 1);
  else if (roll < 0.075 * luck) spawnPickup(w, 'heart', f.x + 8, f.y, HEART_HEAL);
  else if (roll < 0.15 * luck) spawnPickup(w, 'shield', f.x + 8, f.y, SHIELD_AMOUNT);
}

export function spawnPickup(w: World, kind: PickupKind, x: number, y: number, value: number): Pickup {
  const p: Pickup = { id: w.nextId++, kind, x: clamp(x, 10, w.width - 10), y: clamp(y, 60, w.height - 10), value, pull: false, speed: 0 };
  w.pickups.push(p);
  return p;
}

function dropGem(w: World, x: number, y: number, value: number) {
  let gems = 0;
  let oldest: Pickup | null = null;
  for (const p of w.pickups) {
    if (p.kind !== 'xp' || p.pull) continue;
    gems++;
    oldest ??= p;
  }
  // way too many on the floor: fold this one into the oldest gem instead (it grows and reddens)
  if (gems >= MAX_GEMS && oldest) oldest.value += value;
  else spawnPickup(w, 'xp', x, y, value);
}

export const pickupRadius = (h: Human) => PICKUP_RADIUS * (1 + 0.35 * passiveLevel(h, 'magnet'));

function stepPickups(w: World) {
  const ps = players(w);
  if (!ps.length) return;
  const keep: Pickup[] = [];
  for (const pk of w.pickups) {
    // the nearest player owns it
    let p = ps[0];
    let f = foot(p);
    let d = Math.hypot(f.x - pk.x, f.y - pk.y);
    for (let i = 1; i < ps.length; i++) {
      const fi = foot(ps[i]);
      const di = Math.hypot(fi.x - pk.x, fi.y - pk.y);
      if (di < d) [p, f, d] = [ps[i], fi, di];
    }
    if (!pk.pull && d < pickupRadius(p)) {
      pk.pull = true;
      pk.speed = 120;
    }
    if (pk.pull) {
      pk.speed = Math.min(900, pk.speed + 900 * DT);
      const s = Math.min(d, pk.speed * DT);
      pk.x += ((f.x - pk.x) / (d || 1)) * s;
      pk.y += ((f.y - 6 - pk.y) / (d || 1)) * s;
      d = Math.hypot(f.x - pk.x, f.y - 6 - pk.y);
    }
    if (d < 14) collect(w, p, pk);
    else keep.push(pk);
  }
  // a magnet collected this tick pulls every gem on the map
  if (w.events.some((e) => e.type === 'pickup' && e.kind === 'magnet')) {
    for (const pk of keep) if (pk.kind === 'xp' && !pk.pull) {
      pk.pull = true;
      pk.speed = 200;
    }
  }
  w.pickups = keep;
}

function collect(w: World, p: Human, pk: Pickup) {
  w.events.push({ type: 'pickup', id: p.id, kind: pk.kind, x: pk.x, y: pk.y, value: pk.value });
  switch (pk.kind) {
    case 'xp':
      // shared XP: everyone gets it (so the party levels together)
      // the best XP bonus in the party (Growth, Training) counts for everyone, so XP stays identical
      {
        const team = party(w);
        // (scaled down for bigger parties, which kill much faster)
        const mult = Math.max(...team.map(xpMultiplier)) * coopXpShare(team.length);
        for (const m of team) addXp(m, pk.value, mult);
      }
      break;
    case 'heart':
      p.hp = Math.min(p.maxHp, p.hp + pk.value);
      break;
    case 'shield':
      p.armor = Math.min(p.maxArmor, p.armor + pk.value);
      break;
    case 'chest':
      openChest(w, p);
      break;
    case 'magnet':
      break; // handled after the loop
  }
}

/**
 * Supplies dry up in the final assault: health, armor and magnet drops (from kills, cover and
 * Scavenger) fall to 30% when it starts and keep thinning, 5 points a minute, to 10%.
 */
export function lootFactor(w: World): number {
  if (!w.director.assault) return 1;
  const over = (w.runTime - RUN_LENGTH) / 60;
  return Math.max(0.1, 0.3 - 0.05 * over);
}
/** ...and kills are worth less XP: fewer level-ups (and patch-up cards) to lean on. */
export const ASSAULT_XP = 0.45;

/** Convenience for AI: direction from a to b. */
export function dirTo(a: Vec, b: Vec): Vec {
  return normalize(b.x - a.x, b.y - a.y);
}
