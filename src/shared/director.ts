import { newBrain } from './ai';
import type { GunId } from './guns';
import { nextRandom, type Vec } from './math';
import { isWalkable } from './nav';
import { newGunState } from './progression';
import { spawnBoss } from './bosses';
import { maybeElite } from './elites';
import type { BiomeId } from './level';
import type { BossId, Human, World } from './types';
import { DT, foot, footbox, partySize, placeAtFoot, players, spawnHuman } from './world';

/**
 * The spawn schedule. A modest number of armed, cover-using enemies that get better guns and
 * new specialists as the run goes on, with a tank rolling in every so often. Survive RUN_LENGTH
 * seconds and the final assault begins: the floodgates open and keep opening until you're overrun.
 */
export const RUN_LENGTH = 15 * 60;
export const ELITE_EVERY = 180;
export const SQUAD_EVERY = 150;
/** minimum dodge-roll eagerness for enemies who arrive as part of a squad */
export const SQUAD_AGILITY = 0.55;
/** first tank at 6:00, then one every TANK_EVERY seconds (every TANK_EVERY_ASSAULT during the final assault) */
export const TANK_FROM = 360;
export const TANK_EVERY = 150;
export const TANK_EVERY_ASSAULT = 60;
export const MAX_TANKS = 3;
/** during the final assault: how many on the field, growing each minute it lasts */
export const assaultTarget = (minutesIn: number) => Math.min(90, Math.round(40 + minutesIn * 15));

/** How an enemy type fights. Distances are px between its feet and yours. */
export interface EnemyRole {
  /** preferred fighting distance */
  minD: number;
  maxD: number;
  /** 0 = holds its ground, 1 = keeps pushing closer from cover to cover */
  aggression: number;
  /** how much it tries to come at you from a different side than its friends / your aim */
  flank: number;
  /** seconds stepped out shooting, and hidden behind tall cover between peeks */
  peek: [number, number];
  hide: [number, number];
  /** trigger-hold length for automatic guns (0 = single shots) */
  burst: [number, number];
  /** aim wobble multiplier (lower = more accurate) */
  wobble: number;
  /** shots (or bursts) per second it will attempt when it has a shot */
  fireRate: number;
  /** seconds of visible aiming before each shot (marksmen) */
  charge: number;
  /** 0 = never dodge-rolls, 1 = rolls whenever it sees a reason to */
  dodge: number;
}

export interface EnemyDef {
  id: string;
  name: string;
  hp: number;
  /** × MOVE_SPEED */
  speed: number;
  xp: number;
  gun: GunId;
  shirt: string;
  pants: string;
  knockResist: number;
  /** minutes into the run it starts showing up, and how common it is */
  from: number;
  weight: number;
  /** stops spawning after this minute */
  until?: number;
  role: EnemyRole;
}

const role = (r: Partial<EnemyRole>): EnemyRole => ({
  minD: 200,
  maxD: 420,
  aggression: 0.3,
  flank: 0.3,
  peek: [1, 2],
  hide: [1, 2],
  burst: [0, 0],
  wobble: 1,
  fireRate: 1,
  charge: 0,
  dodge: 0,
  ...r,
});

export const ENEMIES: EnemyDef[] = [
  {
    id: 'grunt', name: 'Grunt', hp: 30, speed: 0.6, xp: 3, gun: 'pistol', shirt: '#56704a', pants: '#2b3326', knockResist: 0, from: 0, weight: 10, until: 11,
    role: role({ minD: 200, maxD: 420, wobble: 1.6, fireRate: 0.55 }),
  },
  {
    id: 'scout', name: 'Scout', hp: 32, speed: 0.85, xp: 4, gun: 'smg', shirt: '#8a6d2c', pants: '#3a2f1a', knockResist: 0, from: 2.5, weight: 5,
    role: role({ minD: 150, maxD: 320, aggression: 0.5, flank: 1, peek: [0.8, 1.5], hide: [0.6, 1.4], burst: [0.3, 0.6], wobble: 1.3, fireRate: 1.1, dodge: 0.9 }),
  },
  {
    id: 'shotgunner', name: 'Shotgunner', hp: 70, speed: 0.72, xp: 5, gun: 'shotgun', shirt: '#7a2e2e', pants: '#2a1414', knockResist: 0.2, from: 3, weight: 4,
    role: role({ minD: 50, maxD: 170, aggression: 0.9, flank: 0.5, peek: [0.8, 1.4], hide: [0.4, 1], wobble: 0.8, fireRate: 1.4, dodge: 0.6 }),
  },
  {
    id: 'marksman', name: 'Marksman', hp: 50, speed: 0.55, xp: 7, gun: 'rifle', shirt: '#2f5a3a', pants: '#1a2a1e', knockResist: 0.2, from: 5, weight: 2.5,
    role: role({ minD: 380, maxD: 600, aggression: 0, flank: 0.4, peek: [1.6, 2.6], hide: [1.5, 3], wobble: 0.3, fireRate: 0.8, charge: 0.9, dodge: 0.25 }),
  },
  {
    id: 'heavy', name: 'Heavy', hp: 160, speed: 0.45, xp: 9, gun: 'smg', shirt: '#4a5a6e', pants: '#22272e', knockResist: 0.6, from: 7, weight: 2.5,
    role: role({ minD: 180, maxD: 360, aggression: 0.4, flank: 0.1, peek: [1.6, 2.6], hide: [1, 2], burst: [0.8, 1.4], wobble: 1.2 }),
  },
  {
    id: 'grenadier', name: 'Grenadier', hp: 60, speed: 0.55, xp: 8, gun: 'launcher', shirt: '#5a2e7a', pants: '#1e1426', knockResist: 0.2, from: 9, weight: 2,
    role: role({ minD: 260, maxD: 460, aggression: 0.2, peek: [1, 1.6], hide: [1.5, 2.5], wobble: 0.8, fireRate: 0.9, dodge: 0.2 }),
  },
  {
    id: 'pyro', name: 'Pyro', hp: 90, speed: 0.8, xp: 7, gun: 'flamer', shirt: '#b5541c', pants: '#2a1a10', knockResist: 0.3, from: 11, weight: 2.5,
    role: role({ minD: 30, maxD: 130, aggression: 1, flank: 0.6, peek: [1.2, 2], hide: [0.3, 0.8], burst: [0.8, 1.5], wobble: 0.6, fireRate: 2, dodge: 0.5 }),
  },
];
export const ELITE: EnemyDef = {
  id: 'commander', name: 'Commander', hp: 700, speed: 0.55, xp: 50, gun: 'rifle', shirt: '#c9a227', pants: '#3a2f0a', knockResist: 0.9, from: 0, weight: 0,
  role: role({ minD: 250, maxD: 450, aggression: 0.3, flank: 0.2, peek: [1.5, 2.5], hide: [1, 2], wobble: 0.5, fireRate: 1, charge: 0.5, dodge: 0.6 }),
};
/** Mission bosses: a tough officer with a strong rifle, and a dug-in machine gunner who never moves. */
export const WARLORD: EnemyDef = {
  id: 'warlord', name: 'Warlord', hp: 1000, speed: 0.55, xp: 40, gun: 'rifle', shirt: '#3a1414', pants: '#1a0d0d', knockResist: 0.8, from: 0, weight: 0,
  role: role({ minD: 200, maxD: 420, aggression: 0.2, flank: 0.1, peek: [1.5, 2.5], hide: [1, 2], wobble: 0.45, fireRate: 1.1, charge: 0.45, dodge: 0.4 }),
};
export const MG_GUNNER: EnemyDef = {
  id: 'mg_gunner', name: 'Machine gunner', hp: 320, speed: 0, xp: 12, gun: 'mg', shirt: '#4b5320', pants: '#2b2f20', knockResist: 1, from: 0, weight: 0,
  role: role({ minD: 0, maxD: 620, aggression: 0, flank: 0, burst: [1.1, 1.8], wobble: 1, fireRate: 1.1 }),
};
/** Mini-bosses (see bosses.ts for their special moves). */
export const BOSS_DEFS: Record<BossId, EnemyDef> = {
  juggernaut: {
    id: 'juggernaut', name: 'Juggernaut', hp: 1700, speed: 0.48, xp: 120, gun: 'mg', shirt: '#3d4450', pants: '#1c2026', knockResist: 1, from: 0, weight: 0,
    role: role({ minD: 90, maxD: 260, aggression: 1, flank: 0.2, peek: [2, 3], hide: [0.4, 0.8], burst: [1, 1.6], wobble: 1.1, fireRate: 1 }),
  },
  bombardier: {
    id: 'bombardier', name: 'Bombardier', hp: 1400, speed: 0.5, xp: 120, gun: 'launcher', shirt: '#5c4a2e', pants: '#2a2116', knockResist: 0.9, from: 0, weight: 0,
    role: role({ minD: 340, maxD: 520, aggression: 0.1, flank: 0.3, peek: [1.4, 2.2], hide: [1.2, 2], wobble: 0.7, fireRate: 0.8, dodge: 0.4 }),
  },
  colonel: {
    id: 'colonel', name: 'The Colonel', hp: 1500, speed: 0.55, xp: 120, gun: 'rifle', shirt: '#2e3b55', pants: '#161c2a', knockResist: 0.9, from: 0, weight: 0,
    role: role({ minD: 260, maxD: 460, aggression: 0.2, flank: 0.2, peek: [1.5, 2.5], hide: [1, 2], wobble: 0.45, fireRate: 1.1, charge: 0.45, dodge: 0.5 }),
  },
};
/** a mini-boss at each of these times (seconds), which one depends on the stage */
export const BOSS_TIMES = [300, 600];
export const BOSS_ORDER: Record<BiomeId, [BossId, BossId]> = {
  meadow: ['colonel', 'juggernaut'],
  desert: ['bombardier', 'juggernaut'],
  snow: ['juggernaut', 'colonel'],
  suburb: ['colonel', 'bombardier'],
  beach: ['bombardier', 'colonel'],
  trench: ['juggernaut', 'bombardier'],
};
export const ENEMY_BY_ID: Record<string, EnemyDef> = Object.fromEntries([...ENEMIES, ELITE, WARLORD, MG_GUNNER, ...Object.values(BOSS_DEFS)].map((e) => [e.id, e]));
export const DEFAULT_ROLE = ENEMIES[0].role;

const minute = (w: World) => w.runTime / 60;

/** Enemy toughness grows with time (on top of tougher types appearing). */
export const hpScale = (m: number) => 1 + 0.1 * m + 0.012 * m * m;
/** How many enemies the director keeps on the field: a firefight, not a horde. */
export const targetAlive = (m: number) => Math.min(22, Math.round(3 + m * 1.3));
/** Enemy guns level up as the run goes on, just like yours. */
export const enemyGunLevel = (m: number) => Math.min(6, 1 + Math.floor(m / 3));

/** Co-op: more enemies on the field (+50% per extra player)... */
export const partyCount = (n: number) => 1 + 0.5 * (n - 1);
/** never more than this many on the field from the regular spawner */
export const MAX_ALIVE = 130;
/** ...each a little tougher (+15% health per extra player), and mini-bosses much tougher (+60%). */
export const partyHp = (n: number) => 1 + 0.15 * (n - 1);
export const partyBossHp = (n: number) => 1 + 0.6 * (n - 1);

export function updateDirector(w: World) {
  const d = w.director;
  const living = players(w);
  if (!living.length) return;
  // co-op: spawns gather around a different living player each time
  const pick = () => (living.length === 1 ? living[0] : living[Math.floor(nextRandom(w.rng) * living.length)]);
  const m = minute(w);
  const n = partySize(w);

  // the final assault: far more enemies, arriving far faster, squads and tanks on a short fuse
  if (w.runTime >= RUN_LENGTH && !d.assault) {
    d.assault = true;
    d.nextSwarm = w.runTime + 5;
    d.nextTank = w.runTime + 20;
    w.events.push({ type: 'assault' });
  }
  const over = d.assault ? (w.runTime - RUN_LENGTH) / 60 : 0;

  // mission guards on watch at their sites don't count: they aren't coming for you
  const alive = w.humans.reduce((n, h) => n + (h.team === 'enemy' && h.alive && !h.brain?.leashR ? 1 : 0), 0);
  // (co-op: capped, for frame rate and the size of what goes over the network)
  const target = Math.min(MAX_ALIVE, Math.round((d.assault ? assaultTarget(over) : targetAlive(m)) * partyCount(n)));
  if (alive < target) {
    const rate = d.assault ? 5 + over * 2 : (0.6 + m * 0.08) * (alive < target / 2 ? 2 : 1); // per second
    d.spawnAcc += rate * DT;
    while (d.spawnAcc >= 1) {
      d.spawnAcc -= 1;
      const at = spawnSpotNear(w, foot(pick()));
      if (at) maybeElite(w, spawnEnemy(w, pickEnemy(w, m), at, m), m);
    }
  } else d.spawnAcc = 0;

  if (w.runTime >= d.nextElite) {
    d.nextElite += ELITE_EVERY;
    const at = spawnSpotNear(w, foot(pick()));
    if (at) {
      const e = spawnEnemy(w, ELITE, at, m);
      e.elite = true;
      e.guns[0].level = Math.min(8, enemyGunLevel(m) + 2);
      w.events.push({ type: 'elite', x: at.x, y: at.y });
    }
  }
  if (d.bosses < BOSS_TIMES.length && w.runTime >= BOSS_TIMES[d.bosses]) {
    spawnBoss(w, BOSS_ORDER[w.level.biome][d.bosses], foot(pick()), m);
    d.bosses++;
  }
  if (w.runTime >= d.nextSwarm) {
    d.nextSwarm += d.assault ? 30 : SQUAD_EVERY;
    squad(w, pick(), m);
  }
  if (w.runTime >= d.nextTank) {
    d.nextTank += d.assault ? TANK_EVERY_ASSAULT : TANK_EVERY;
    const tanks = w.humans.filter((h) => h.kind === 'tank' && h.alive).length;
    if (tanks < MAX_TANKS) {
      const t = spawnTank(w, foot(pick()), m);
      if (t) w.events.push({ type: 'tank', x: foot(t).x, y: foot(t).y });
    }
  }
}

/** A heavy tank: huge health, a turret that's slow to turn, an explosive cannon and a machine gun. */
export const TANK: EnemyDef = {
  id: 'tank', name: 'Tank', hp: 2500, speed: 0.38, xp: 60, gun: 'cannon', shirt: '#4b5320', pants: '#2b2f20', knockResist: 1, from: 0, weight: 0,
  role: role({ minD: 240, maxD: 460, aggression: 0.3, wobble: 0.2, fireRate: 1 }),
};
export const TANK_BOX = { fw: 64, fh: 30, hw: 74, hh: 44 };

export function spawnTank(w: World, near: Vec, m = minute(w)): Human | null {
  // find a spot where the whole hull fits
  for (let i = 0; i < 20; i++) {
    const at = spawnSpotNear(w, near, 680, 860);
    if (!at) continue;
    const t = spawnEnemy(w, TANK, at, m);
    t.box = { ...TANK_BOX };
    const fb = footbox(t);
    const blocked = w.obsGrid.query(fb).some((o) => o.maxHp === 0 && o.x < fb.x + fb.w && o.x + o.w > fb.x && o.y < fb.y + fb.h && o.y + o.h > fb.y);
    if (blocked || fb.x < 10 || fb.x + fb.w > w.width - 10 || fb.y < 60 || fb.y + fb.h > w.height - 6) {
      w.humans.splice(w.humans.indexOf(t), 1);
      continue;
    }
    t.guns[0].level = 1;
    t.guns.push(newGunState('mg'));
    t.elite = true; // drops a chest
    return t;
  }
  return null;
}

export function pickEnemy(w: World, m: number): EnemyDef {
  const pool = ENEMIES.filter((e) => m >= e.from && (e.until === undefined || m < e.until));
  let roll = nextRandom(w.rng) * pool.reduce((s, e) => s + e.weight, 0);
  for (const e of pool) if ((roll -= e.weight) < 0) return e;
  return pool[0];
}

export function spawnEnemy(w: World, def: EnemyDef, at: Vec, m = minute(w)): Human {
  const e = spawnHuman(w, {
    team: 'enemy',
    kind: def.id,
    name: def.name,
    x: 0,
    y: 0,
    guns: [def.gun],
    shirt: def.shirt,
    pants: def.pants,
    hp: Math.round(def.hp * hpScale(m) * partyHp(partySize(w))),
    speed: def.speed * (0.92 + nextRandom(w.rng) * 0.16),
    xpValue: def.xp,
    knockResist: def.knockResist,
  });
  e.guns[0].level = enemyGunLevel(m);
  placeAtFoot(e, at);
  e.brain = newBrain(w, e);
  return e;
}

/**
 * A walkable, player-connected spot just off screen (an ellipse around the player, wider than
 * tall like the view). Falls back to the map's edge ring.
 */
export function spawnSpotNear(w: World, c: Vec, rMin = 620, rMax = 820, angle?: number): Vec | null {
  for (let i = 0; i < 16; i++) {
    const a = angle !== undefined ? angle + (nextRandom(w.rng) - 0.5) * 0.5 : nextRandom(w.rng) * Math.PI * 2;
    const r = rMin + nextRandom(w.rng) * (rMax - rMin);
    const p = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r * 0.68 };
    if (p.x < 20 || p.y < 70 || p.x > w.width - 20 || p.y > w.height - 12) continue;
    if (!isWalkable(w.nav, p) || !reachable(w, p)) continue;
    // co-op: not on top of another player either
    if (players(w).some((q) => Math.hypot(foot(q).x - p.x, foot(q).y - p.y) < rMin * 0.6)) continue;
    return p;
  }
  const pts = w.spawnPoints;
  for (let i = 0; i < 10 && pts.length; i++) {
    const p = pts[Math.floor(nextRandom(w.rng) * pts.length)];
    if (Math.hypot(p.x - c.x, p.y - c.y) > 450) return p;
  }
  return null;
}

function reachable(w: World, p: Vec): boolean {
  const col = Math.floor(p.x / w.nav.cell);
  const row = Math.floor(p.y / w.nav.cell);
  return w.reach[row * w.nav.cols + col] === 1;
}

/** A coordinated squad arriving together from one direction. */
function squad(w: World, p: Human, m: number) {
  const c = foot(p);
  const n = 4 + Math.floor(m / 3);
  const angle = nextRandom(w.rng) * Math.PI * 2;
  let first: Vec | null = null;
  for (let i = 0; i < n; i++) {
    const at = spawnSpotNear(w, c, 640, 760, angle);
    if (!at) continue;
    first ??= at;
    const e = spawnEnemy(w, pickEnemy(w, m), at, m);
    maybeElite(w, e, m);
    // squads are trained: everyone in one can dodge-roll, whatever their type
    e.brain!.agility = Math.max(e.brain!.agility, SQUAD_AGILITY);
  }
  if (first) w.events.push({ type: 'squad', x: first.x, y: first.y });
}
