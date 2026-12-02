import { OBSTACLE_PROPS, type Level } from './level';
import { isWalkable, type NavGrid } from './nav';

/**
 * A place to stand right next to something that stops bullets. Enemies score these against the
 * player's position to decide where to fight from. Derived from the level (rebuild, don't save).
 */
export interface CoverSpot {
  x: number;
  y: number;
  obsId: number;
  /** next to low cover: you can shoot over it from here */
  low: boolean;
}

export function buildCover(level: Level, nav: NavGrid): CoverSpot[] {
  const out: CoverSpot[] = [];
  for (const o of level.obstacles) {
    const props = OBSTACLE_PROPS[o.kind];
    if (!props.blocksBullets) continue;
    const add = (x: number, y: number) => {
      const p = { x, y };
      if (isWalkable(nav, p)) out.push({ x, y, obsId: o.id, low: props.low });
    };
    // feet a little outside each side (footprint is 20×10, so more room left/right)
    const along = (len: number, step: number) => {
      const n = Math.max(1, Math.round(len / step));
      return Array.from({ length: n }, (_, i) => (len * (i + 0.5)) / n);
    };
    for (const t of along(o.h, 26)) {
      add(o.x - 14, o.y + t);
      add(o.x + o.w + 14, o.y + t);
    }
    for (const t of along(o.w, 28)) {
      add(o.x + t, o.y - 9);
      add(o.x + t, o.y + o.h + 9);
    }
  }
  return out;
}
