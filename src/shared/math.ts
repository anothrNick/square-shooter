export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function normalize(x: number, y: number): Vec {
  const l = Math.hypot(x, y);
  return l > 0 ? { x: x / l, y: y / l } : { x: 0, y: 0 };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Swept test: does the segment (x0,y0)->(x1,y1) touch `r`?
 * Returns the fraction along the segment (0..1) of first contact, or -1.
 * Used for bullets so fast shots can't tunnel through thin targets.
 */
export function segmentRectHit(x0: number, y0: number, x1: number, y1: number, r: Rect): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - r.x, r.x + r.w - x0, y0 - r.y, r.y + r.h - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return -1;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return -1;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return -1;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0;
}

/** Small deterministic PRNG (mulberry32). State lives in the world so a server can replay it. */
export function nextRandom(state: { seed: number }): number {
  let t = (state.seed = (state.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Uniform-grid bucket index for broad-phase queries (obstacles, crowds of enemies).
 * Derived data: rebuild it, don't serialize it.
 */
export class SpatialGrid<T> {
  private cells = new Map<number, T[]>();
  constructor(readonly size: number) {}

  clear() {
    this.cells.clear();
  }

  insert(item: T, r: Rect) {
    const s = this.size;
    const c0 = Math.floor(r.x / s);
    const c1 = Math.floor((r.x + r.w) / s);
    const r0 = Math.floor(r.y / s);
    const r1 = Math.floor((r.y + r.h) / s);
    for (let y = r0; y <= r1; y++) {
      for (let x = c0; x <= c1; x++) {
        const k = (y + 1024) * 4096 + (x + 1024);
        let b = this.cells.get(k);
        if (!b) this.cells.set(k, (b = []));
        b.push(item);
      }
    }
  }

  /** Every item whose cells touch `r` (each once). */
  query(r: Rect): T[] {
    const s = this.size;
    const c0 = Math.floor(r.x / s);
    const c1 = Math.floor((r.x + r.w) / s);
    const r0 = Math.floor(r.y / s);
    const r1 = Math.floor((r.y + r.h) / s);
    if (c0 === c1 && r0 === r1) return this.cells.get((r0 + 1024) * 4096 + (c0 + 1024)) ?? [];
    const seen = new Set<T>();
    for (let y = r0; y <= r1; y++) {
      for (let x = c0; x <= c1; x++) {
        const b = this.cells.get((y + 1024) * 4096 + (x + 1024));
        if (b) for (const it of b) seen.add(it);
      }
    }
    return [...seen];
  }
}
