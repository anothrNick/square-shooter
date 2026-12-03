import { ENEMIES, enemyGunLevel, MG_GUNNER, pickEnemy, spawnEnemy, WARLORD, type EnemyDef } from './director';
import { OBSTACLE_PROPS } from './level';
import { nextRandom, type Vec } from './math';
import { isWalkable } from './nav';
import type { Human, Mission, MissionKind, World } from './types';
import { addObstacles, DT, foot, partySize, players, spawnPickup, HEART_HEAL, SHIELD_AMOUNT } from './world';

/**
 * Missions: side objectives that pop up out on the map every minute or so, to keep you moving.
 * Each has a site, guards leashed to it (they only react when you come close or shoot them, and
 * never chase you across the map), a goal, a timer, and a reward pile when you pull it off.
 */
export const MISSION_FIRST = 60;
/** seconds between missions: a random gap in this range */
export const MISSION_GAP: [number, number] = [50, 100];
export const MAX_MISSIONS = 2;
export const MISSION_TIME = 120;
/** guards react when you're this close to their site, and only fight from within LEASH of it */
export const AGGRO_RADIUS = 420;
export const LEASH_RADIUS = 170;
/** rescue: stand this close to the hostage for this long */
export const RESCUE_RADIUS = 48;
export const RESCUE_HOLD = 2;
/** finished missions stay in the list this long so you can see how it went */
const LINGER = 4;

export const MISSIONS: Record<MissionKind, { name: string; goal: string }> = {
  hvt: { name: 'High-value target', goal: 'Kill the Warlord' },
  cargo: { name: 'Supply raid', goal: 'Destroy the cargo' },
  nest: { name: 'MG nest', goal: 'Take out the machine gunners' },
  rescue: { name: 'Rescue', goal: 'Free the hostage' },
};
const KINDS: MissionKind[] = ['hvt', 'cargo', 'nest', 'rescue'];

export const activeMissions = (w: World) => w.missions.filter((m) => m.state === 'active');

export function updateMissions(w: World) {
  const living = players(w);
  if (!living.length) return;


  // a new one every so often (not during the final assault)
  if (w.spawning && !w.director.assault && w.runTime >= w.nextMissionAt) {
    if (activeMissions(w).length < MAX_MISSIONS) {
      const taken = new Set(activeMissions(w).map((m) => m.kind));
      const options = KINDS.filter((k) => !taken.has(k));
      const kind = options[Math.floor(nextRandom(w.rng) * options.length)];
      // the site is placed out from one of the living players
      const p = living.length === 1 ? living[0] : living[Math.floor(nextRandom(w.rng) * living.length)];
      const m = startMission(w, p, kind);
      w.nextMissionAt = w.runTime + (m ? MISSION_GAP[0] + nextRandom(w.rng) * (MISSION_GAP[1] - MISSION_GAP[0]) : 8);
    } else w.nextMissionAt = w.runTime + 10;
  }

  for (const m of w.missions) {
    if (m.state !== 'active') continue;
    if (isComplete(w, m, living)) finish(w, m, 'complete');
    else if (w.runTime >= m.expiresAt) finish(w, m, 'failed');
  }
  w.missions = w.missions.filter((m) => m.state === 'active' || w.runTime - m.endedAt < LINGER);
}

function isComplete(w: World, m: Mission, living: Human[]): boolean {
  switch (m.kind) {
    case 'hvt':
    case 'nest':
      return !m.targetIds.some((id) => w.humans.some((h) => h.id === id && h.alive));
    case 'cargo':
      m.cargoIds = m.cargoIds.filter((id) => w.level.obstacles.some((o) => o.id === id));
      return m.cargoIds.length === 0;
    case 'rescue': {
      const v = m.vip!;
      if (living.some((p) => Math.hypot(foot(p).x - v.x, foot(p).y - v.y) < RESCUE_RADIUS)) v.progress += DT;
      else v.progress = Math.max(0, v.progress - DT * 0.5);
      return v.progress >= RESCUE_HOLD;
    }
  }
}

function finish(w: World, m: Mission, state: 'complete' | 'failed') {
  m.state = state;
  m.endedAt = w.runTime;
  // whoever's left of the guards is off the leash now
  for (const h of w.humans) if (h.brain && m.enemyIds.includes(h.id)) h.brain.leashR = 0;
  if (state === 'complete') {
    w.stats.missions++;
    reward(w, m);
  }
  w.events.push({ type: 'mission', phase: state, id: m.id, kind: m.kind, x: m.x, y: m.y });
}

/** A chest, a pile of XP (more later in the run), a heart and a shield, at the site. */
function reward(w: World, m: Mission) {
  const minutes = w.runTime / 60;
  const at = m.vip ?? m;
  // a chest for each player
  for (let i = 0; i < partySize(w); i++) spawnPickup(w, 'chest', at.x + i * 16 - (partySize(w) - 1) * 8, at.y, 1);
  spawnPickup(w, 'heart', at.x - 24, at.y + 10, HEART_HEAL);
  spawnPickup(w, 'shield', at.x + 24, at.y + 10, SHIELD_AMOUNT);
  let xp = Math.round(25 + minutes * 8);
  for (let i = 0; xp > 0; i++) {
    const v = Math.min(xp, 6);
    xp -= v;
    const a = i * 2.4;
    const r = 30 + (i % 4) * 12;
    spawnPickup(w, 'xp', at.x + Math.cos(a) * r, at.y + Math.sin(a) * r * 0.7, v);
  }
}

// --- building a mission -------------------------------------------------------------------------

/** A clear, reachable patch of ground at a fair distance from you. */
function findSite(w: World, near: Vec, half: number): Vec | null {
  for (let i = 0; i < 60; i++) {
    const a = nextRandom(w.rng) * Math.PI * 2;
    const r = 750 + nextRandom(w.rng) * 450;
    const c = { x: near.x + Math.cos(a) * r, y: near.y + Math.sin(a) * r * 0.75 };
    if (c.x < half + 120 || c.y < half + 140 || c.x > w.width - half - 120 || c.y > w.height - half - 100) continue;
    if (!isWalkable(w.nav, c)) continue;
    const ci = Math.floor(c.y / w.nav.cell) * w.nav.cols + Math.floor(c.x / w.nav.cell);
    if (!w.reach[ci]) continue;
    const area = { x: c.x - half, y: c.y - half, w: half * 2, h: half * 2 };
    if (w.obsGrid.query(area).some((o) => OBSTACLE_PROPS[o.kind].blocksMove && o.x < area.x + area.w && o.x + o.w > area.x && o.y < area.y + area.h && o.y + o.h > area.y)) continue;
    if (activeMissions(w).some((m) => Math.hypot(m.x - c.x, m.y - c.y) < 700)) continue;
    return c;
  }
  return null;
}

function leash(e: Human, site: Vec, post: Vec) {
  const b = e.brain!;
  b.leashX = site.x;
  b.leashY = site.y;
  b.leashR = LEASH_RADIUS;
  b.aggroR = AGGRO_RADIUS;
  b.alert = 0;
  b.postX = post.x;
  b.postY = post.y;
  b.mode = 'hold';
  b.hasGoal = true;
  b.goalX = post.x;
  b.goalY = post.y;
}

export function startMission(w: World, p: Human, kind: MissionKind): Mission | null {
  const site = findSite(w, foot(p), kind === 'nest' || kind === 'cargo' ? 110 : 80);
  if (!site) return null;
  const minutes = w.runTime / 60;
  const m: Mission = {
    id: w.nextId++,
    kind,
    x: site.x,
    y: site.y,
    startedAt: w.runTime,
    expiresAt: w.runTime + MISSION_TIME,
    state: 'active',
    endedAt: 0,
    enemyIds: [],
    targetIds: [],
    cargoIds: [],
    cargoTotal: 0,
    vip: null,
  };
  const guard = (def: EnemyDef, post: Vec) => {
    const e = spawnEnemy(w, def, post, minutes);
    leash(e, site, post);
    m.enemyIds.push(e.id);
    return e;
  };
  const ring = (n: number, r: number, offset = 0) =>
    Array.from({ length: n }, (_, i) => {
      const a = offset + (i / n) * Math.PI * 2;
      return { x: site.x + Math.cos(a) * r, y: site.y + Math.sin(a) * r * 0.75 };
    });
  const regular = () => pickEnemy(w, Math.max(minutes, 1.5)) ?? ENEMIES[0];

  switch (kind) {
    case 'hvt': {
      const boss = guard(WARLORD, site);
      boss.guns[0].level = Math.min(8, enemyGunLevel(minutes) + 2);
      m.targetIds.push(boss.id);
      for (const post of ring(3, 80, 0.4)) guard(regular(), post);
      break;
    }
    case 'cargo': {
      const crates = addObstacles(w, [
        { kind: 'cargo', x: site.x - 52, y: site.y - 30, w: 36, h: 26, hp: Math.round(260 * (1 + minutes * 0.12)) },
        { kind: 'cargo', x: site.x + 16, y: site.y - 30, w: 36, h: 26, hp: Math.round(260 * (1 + minutes * 0.12)) },
        { kind: 'cargo', x: site.x - 18, y: site.y + 14, w: 36, h: 26, hp: Math.round(260 * (1 + minutes * 0.12)) },
      ]);
      m.cargoIds = crates.map((c) => c.id);
      m.cargoTotal = crates.length;
      for (const post of ring(4, 100, 0.3)) guard(regular(), post);
      break;
    }
    case 'nest': {
      // a sandbag U, open on the side away from you, with two gunners inside and riflemen behind
      const pf = foot(p);
      const away = Math.atan2(site.y - pf.y, site.x - pf.x);
      const openSide = Math.abs(Math.cos(away)) > Math.abs(Math.sin(away)) ? (Math.cos(away) > 0 ? 'right' : 'left') : Math.sin(away) > 0 ? 'bottom' : 'top';
      const L = 120;
      const D = 80;
      const T = 14;
      const x0 = site.x - L / 2;
      const y0 = site.y - D / 2;
      const walls = [];
      if (openSide !== 'top') walls.push({ kind: 'sandbags' as const, x: x0, y: y0, w: L, h: T });
      if (openSide !== 'bottom') walls.push({ kind: 'sandbags' as const, x: x0, y: y0 + D - T, w: L, h: T });
      if (openSide !== 'left') walls.push({ kind: 'sandbags' as const, x: x0, y: y0 + T, w: T, h: D - 2 * T });
      if (openSide !== 'right') walls.push({ kind: 'sandbags' as const, x: x0 + L - T, y: y0 + T, w: T, h: D - 2 * T });
      addObstacles(w, walls);
      for (const dx of [-26, 26]) {
        const g = guard(MG_GUNNER, { x: site.x + dx, y: site.y + 4 });
        m.targetIds.push(g.id);
      }
      const back = { x: site.x + Math.cos(away) * 110, y: site.y + Math.sin(away) * 80 };
      for (const off of [-50, 50]) guard(regular(), { x: back.x - Math.sin(away) * off, y: back.y + Math.cos(away) * off });
      break;
    }
    case 'rescue': {
      m.vip = { x: site.x, y: site.y, progress: 0 };
      for (const post of ring(5, 85, 0.2)) guard(regular(), post);
      break;
    }
  }
  w.missions.push(m);
  w.events.push({ type: 'mission', phase: 'start', id: m.id, kind, x: m.x, y: m.y });
  return m;
}
