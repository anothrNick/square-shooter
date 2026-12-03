import { generateLevel } from './level';
import type { World } from './types';
import { createWorld } from './world';

/**
 * The whole simulation as a string, and back. Used to hand a co-op game to a new host.
 *
 * The world is plain data by design. Left out: caches rebuilt from the level (nav grid, flow
 * field, spatial grids, cover spots), this tick's events, and the stage's decor, which is
 * regenerated from the level seed (only the obstacles change during a run).
 */
const DERIVED = new Set<string>(['nav', 'reach', 'spawnPoints', 'flow', 'obsGrid', 'cover', 'coverGrid', 'humanGrid', 'events', 'queued']);

export function saveWorld(w: World): string {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(w)) if (!DERIVED.has(k)) out[k] = v;
  out.level = { obstacles: w.level.obstacles };
  return JSON.stringify(out);
}

export function loadWorld(json: string): World {
  const saved = JSON.parse(json) as World;
  const level = generateLevel(saved.area, saved.levelSeed);
  level.obstacles = saved.level.obstacles;
  // createWorld rebuilds every cache from the level as it is now; then the saved state goes on top
  const w = createWorld(saved.levelSeed, level, saved.area);
  const { level: _l, ...state } = saved;
  Object.assign(w, state);
  w.level = level;
  w.events = [];
  w.queued = [];
  w.flowTimer = 0;
  return w;
}
