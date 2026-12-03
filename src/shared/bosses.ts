import { BOSS_DEFS, partyBossHp, partyHp, enemyGunLevel, pickEnemy, spawnEnemy, spawnSpotNear, SQUAD_AGILITY } from './director';
import { nextRandom, normalize, rectsOverlap, type Vec } from './math';
import type { BossId, Facing, Human, World } from './types';
import { damage, DT, foot, hitbox, MOVE_SPEED, moveAxis, nearestPlayer, partySize, players } from './world';

/**
 * Mini-bosses: one at 5:00 and one at 10:00 (which ones depends on the stage). Each is a big,
 * tough soldier with a special move on a timer, and drops a stash when it goes down.
 *
 * - Juggernaut: a walking machine gun in a bomb suit. Every few seconds it plants its feet,
 *   glows, and charges in a straight line, smashing through light cover. Roll out of the way.
 * - Bombardier: hangs back and calls in shells around you (warning rings show where).
 * - The Colonel: rallies the troops near him (they take less damage) and calls up reinforcements.
 */
export const BOSS_SIZE = 1.35;

export const JUGGERNAUT = {
  every: 7,
  wind: 0.9,
  charge: 0.8,
  /** × MOVE_SPEED */
  speed: 3.3,
  damage: 30,
  knock: 560,
};
export const BOMBARDIER = { every: 6.5, shells: 5, radius: 62, damage: 20, spread: 150, fall: 1.3 };
export const COLONEL = { every: 11, reinforcements: 3 };
export const RALLY_RADIUS = 230;
export const RALLY_REDUCTION = 0.3;

const scale = (w: World) => 1 + 0.03 * (w.runTime / 60);

export function spawnBoss(w: World, id: BossId, near: Vec, m: number): Human | null {
  const at = spawnSpotNear(w, near, 640, 780);
  if (!at) return null;
  const e = spawnEnemy(w, BOSS_DEFS[id], at, m);
  e.boss = { id, cooldown: 4, phase: 'idle', t: 0, dx: 0, dy: 0, hit: false };
  e.size = BOSS_SIZE;
  e.elite = true; // gold health bar and off-screen marker
  e.guns[0].level = Math.min(8, enemyGunLevel(m) + 2);
  // co-op: a mini-boss scales up much more than the rank and file
  e.maxHp = e.hp = Math.round((e.hp / partyHp(partySize(w))) * partyBossHp(partySize(w)));
  if (id === 'juggernaut') e.maxArmor = e.armor = Math.round(e.maxHp * 0.35);
  if (e.brain) e.brain.agility = id === 'juggernaut' ? 0 : Math.max(e.brain.agility, 0.5);
  w.events.push({ type: 'boss', phase: 'arrive', id, name: e.name, x: at.x, y: at.y });
  return e;
}

export const bosses = (w: World) => w.humans.filter((h) => h.alive && h.boss);

/** A Colonel is close enough to rally this enemy. */
export function rallied(w: World, h: Human): boolean {
  for (const b of w.humans) {
    if (!b.alive || b.boss?.id !== 'colonel' || b === h) continue;
    const f = foot(h);
    const c = foot(b);
    if (Math.hypot(f.x - c.x, (f.y - c.y) / 0.7) < RALLY_RADIUS) return true;
  }
  return false;
}

export function stepBosses(w: World) {
  for (const h of w.humans) {
    const s = h.boss;
    if (!h.alive || !s) continue;
    // it goes after whoever's closest
    const p = nearestPlayer(w, foot(h));
    if (!p) return;
    if (s.phase === 'idle') {
      // special moves only once it's close enough to matter
      s.cooldown -= DT;
      const d = Math.hypot(foot(p).x - foot(h).x, foot(p).y - foot(h).y);
      if (s.cooldown > 0 || d > 700) continue;
      if (s.id === 'juggernaut') startWind(w, h, p);
      else if (s.id === 'bombardier') barrage(w, h, p);
      else reinforce(w, h);
    } else if (s.phase === 'wind') {
      // plants its feet (can't move or shoot), turning to track you, then goes
      h.pinned = h.stunned = DT * 2;
      const dir = normalize(foot(p).x - foot(h).x, foot(p).y - foot(h).y);
      s.dx = dir.x;
      s.dy = dir.y;
      h.aimX = foot(p).x;
      h.aimY = foot(p).y - 30;
      if ((s.t -= DT) <= 0) {
        s.phase = 'charge';
        s.t = JUGGERNAUT.charge;
        s.hit = false;
        w.events.push({ type: 'bossMove', id: s.id, move: 'charge', x: foot(h).x, y: foot(h).y });
      }
    } else if (s.phase === 'charge') {
      h.pinned = h.stunned = DT * 2;
      h.moving = true;
      h.animTime += DT * 2;
      h.facing = `${s.dx < 0 ? 'l' : 'r'}${s.dy < 0 ? 'b' : 'f'}` as Facing;
      const v = JUGGERNAUT.speed * MOVE_SPEED * DT;
      const x0 = h.x;
      const y0 = h.y;
      moveAxis(w, h, s.dx * v, 0);
      moveAxis(w, h, 0, s.dy * v);
      const moved = Math.hypot(h.x - x0, h.y - y0);
      // it flattens the first player in its path (a roll goes right through it)
      for (const q of players(w)) {
        if (s.hit || !rectsOverlap(hitbox(h), hitbox(q))) continue;
        const before = q.hp + q.armor;
        damage(w, q, JUGGERNAUT.damage * scale(w), h.id, foot(q).x, foot(q).y - 30, { x: s.dx * JUGGERNAUT.knock, y: s.dy * JUGGERNAUT.knock }, false, 'melee');
        if (q.hp + q.armor < before || !q.alive) s.hit = true;
      }
      // ends when time's up or it slams into something solid
      if ((s.t -= DT) <= 0 || moved < v * 0.3) {
        s.phase = 'idle';
        s.cooldown = JUGGERNAUT.every;
      }
    }
  }
}

function startWind(w: World, h: Human, p: Human) {
  const s = h.boss!;
  s.phase = 'wind';
  s.t = JUGGERNAUT.wind;
  const dir = normalize(foot(p).x - foot(h).x, foot(p).y - foot(h).y);
  s.dx = dir.x;
  s.dy = dir.y;
  w.events.push({ type: 'bossMove', id: s.id, move: 'wind', x: foot(h).x, y: foot(h).y });
}

/** Shells around you: the first right where you're heading, the rest scattered close by. */
function barrage(w: World, h: Human, p: Human) {
  const s = h.boss!;
  s.cooldown = BOMBARDIER.every;
  const f = foot(p);
  const n = BOMBARDIER.shells + Math.floor(w.runTime / 300);
  for (let i = 0; i < n; i++) {
    let x = f.x + p.input.moveX * 70;
    let y = f.y + p.input.moveY * 50;
    if (i > 0) {
      const a = nextRandom(w.rng) * Math.PI * 2;
      const r = 40 + nextRandom(w.rng) * BOMBARDIER.spread;
      x = f.x + Math.cos(a) * r;
      y = f.y + Math.sin(a) * r * 0.7;
    }
    const t = BOMBARDIER.fall + i * 0.14;
    w.hazards.push({ id: w.nextId++, kind: 'shell', x, y, r: BOMBARDIER.radius, t, total: t, damage: Math.round(BOMBARDIER.damage * scale(w)) });
  }
  w.events.push({ type: 'bossMove', id: s.id, move: 'barrage', x: f.x, y: f.y });
}

/** Reinforcements form up around the Colonel. */
function reinforce(w: World, h: Human) {
  const s = h.boss!;
  s.cooldown = COLONEL.every;
  const c = foot(h);
  const m = w.runTime / 60;
  for (let i = 0; i < COLONEL.reinforcements; i++) {
    const at = spawnSpotNear(w, c, 90, 200);
    if (!at) continue;
    const e = spawnEnemy(w, pickEnemy(w, m), at, m);
    e.brain!.agility = Math.max(e.brain!.agility, SQUAD_AGILITY);
  }
  w.events.push({ type: 'bossMove', id: s.id, move: 'rally', x: c.x, y: c.y });
}
