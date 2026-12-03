import { ENEMY_BY_ID, spawnEnemy } from './director';
import { nextRandom } from './math';
import { isWalkable } from './nav';
import type { Affix, Human, World } from './types';
import { DT, explode, foot, placeAtFoot } from './world';

/**
 * Elites: now and then (from ELITE_FROM minutes) a regular enemy arrives with a modifier. They're
 * tougher and worth far more XP, and each has a twist you have to play around.
 */
export const ELITE_FROM = 4;
export const AFFIXES: Affix[] = ['armored', 'swift', 'regen', 'volatile', 'splitter'];
export const AFFIX_INFO: Record<Affix, { name: string; color: string; icon: string }> = {
  armored: { name: 'Armored', color: '#9fb4c8', icon: '⛨' },
  swift: { name: 'Swift', color: '#5ce1e6', icon: '»' },
  regen: { name: 'Regenerating', color: '#69db7c', icon: '✚' },
  volatile: { name: 'Volatile', color: '#ff8c42', icon: '✸' },
  splitter: { name: 'Splitting', color: '#c77dff', icon: '⁂' },
};
export const ELITE_HP = 2.2;
export const ELITE_XP = 4;
/** Regenerating: heals this share of its health per second once it hasn't been hit for a moment */
export const REGEN_RATE = 0.06;
/** Volatile: goes off this long after it dies, this big */
export const FUSE_TIME = 0.9;
export const FUSE_RADIUS = 85;
/** Splitting: bursts into two of its kind with this share of its (normal) health */
export const SPLIT_HP = 0.45;

/** Chance a newly spawned enemy is an elite, minutes into the run. */
export const eliteChance = (m: number, assault: boolean) => (assault ? 0.12 : m < ELITE_FROM ? 0 : Math.min(0.12, 0.03 + 0.01 * (m - ELITE_FROM)));
export const maxElites = (m: number) => Math.min(6, 2 + Math.floor(m / 4));

/** Maybe give a fresh spawn a modifier. */
export function maybeElite(w: World, e: Human, m: number) {
  if (nextRandom(w.rng) >= eliteChance(m, w.director.assault)) return;
  const alive = w.humans.reduce((n, h) => n + (h.alive && h.affix ? 1 : 0), 0);
  if (alive >= maxElites(m)) return;
  makeElite(e, AFFIXES[Math.floor(nextRandom(w.rng) * AFFIXES.length)]);
}

export function makeElite(e: Human, affix: Affix) {
  e.affix = affix;
  e.name = `${AFFIX_INFO[affix].name} ${e.name}`;
  e.maxHp = e.hp = Math.round(e.hp * ELITE_HP);
  e.xpValue *= ELITE_XP;
  e.knockResist = Math.min(1, e.knockResist + 0.3);
  if (affix === 'armored') {
    e.maxArmor = e.armor = Math.round(e.maxHp * 0.8);
    e.knockResist = Math.min(1, e.knockResist + 0.3);
  }
  if (affix === 'swift') {
    e.speed *= 1.45;
    if (e.brain) e.brain.agility = Math.max(e.brain.agility, 0.9);
  }
}

/** Death twists: a volatile elite's fuse starts, a splitter bursts into two. */
export function onEnemyDeath(w: World, h: Human) {
  const f = foot(h);
  const m = w.runTime / 60;
  if (h.affix === 'volatile') {
    w.hazards.push({ id: w.nextId++, kind: 'fuse', x: f.x, y: f.y, r: FUSE_RADIUS, t: FUSE_TIME, total: FUSE_TIME, damage: Math.round(26 * (1 + 0.03 * m)) });
  } else if (h.affix === 'splitter') {
    w.hazards.push({ id: w.nextId++, kind: 'split', x: f.x, y: f.y, r: 0, t: 0.25, total: 0.25, damage: 0, enemy: h.kind });
  }
}

/** Shells and fuses count down and go off; splitters burst. */
export function stepHazards(w: World) {
  if (!w.hazards.length) return;
  const keep = [];
  for (const z of w.hazards) {
    z.t -= DT;
    if (z.t > 0) {
      keep.push(z);
      continue;
    }
    if (z.kind === 'split') {
      const def = ENEMY_BY_ID[z.enemy ?? 'grunt'] ?? ENEMY_BY_ID.grunt;
      for (const side of [-1, 1]) {
        let at = { x: z.x + side * 16, y: z.y + 4 };
        if (!isWalkable(w.nav, at)) at = { x: z.x, y: z.y };
        const e = spawnEnemy(w, def, at);
        e.maxHp = e.hp = Math.max(1, Math.round(e.hp * SPLIT_HP));
        e.xpValue = Math.max(1, Math.round(e.xpValue / 2));
        // tumble out sideways
        e.kx = side * 260;
        placeAtFoot(e, at);
      }
    } else explode(w, z.x, z.y, { blast: z.r, damage: z.damage, team: 'enemy', ownerId: 0, knockback: 240 });
  }
  w.hazards = keep;
}

/** Regenerating elites knit back together once they haven't been hit for a moment. */
export function stepElites(w: World) {
  for (const h of w.humans) {
    if (!h.alive || h.affix !== 'regen' || (h.brain?.hurt ?? 0) > 0) continue;
    h.hp = Math.min(h.maxHp, h.hp + h.maxHp * REGEN_RATE * DT);
  }
}
