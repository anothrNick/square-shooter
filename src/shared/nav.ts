import { OBSTACLE_PROPS, type Level } from './level';
import type { Rect, Vec } from './math';

/**
 * Walkability grid over the level, in "foot" coordinates (the center of a human's footprint).
 * A cell is blocked if a human standing with their feet at the cell center would overlap
 * something solid. Derived from the level: rebuild it rather than serializing it.
 */
export interface NavGrid {
  cell: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
  blocked: Uint8Array;
}

export const NAV_CELL = 8;
/**
 * Half-size of the footprint (10×5) padded by half a cell. Because of the padding, if a cell's
 * center is free then every point inside that cell is free too, so following a path never
 * scrapes a corner that the grid didn't see.
 */
const HALF_W = 10 + NAV_CELL / 2;
const HALF_H = 5 + NAV_CELL / 2;

export function buildNav(level: Level, cell = NAV_CELL): NavGrid {
  const cols = Math.ceil(level.width / cell);
  const rows = Math.ceil(level.height / cell);
  const nav: NavGrid = { cell, cols, rows, width: level.width, height: level.height, blocked: new Uint8Array(cols * rows) };
  updateNavRegion(nav, level, { x: 0, y: 0, w: level.width, h: level.height });
  return nav;
}

/** Recompute the cells touching `r` (e.g. after a crate is destroyed). */
export function updateNavRegion(nav: NavGrid, level: Level, r: Rect) {
  const c0 = Math.max(0, Math.floor((r.x - HALF_W) / nav.cell) - 1);
  const c1 = Math.min(nav.cols - 1, Math.ceil((r.x + r.w + HALF_W) / nav.cell) + 1);
  const r0 = Math.max(0, Math.floor((r.y - HALF_H) / nav.cell) - 1);
  const r1 = Math.min(nav.rows - 1, Math.ceil((r.y + r.h + HALF_H) / nav.cell) + 1);
  // 1. arena bounds (feet must stay inside stepHuman's movement clamp)
  for (let row = r0; row <= r1; row++) {
    const cy = (row + 0.5) * nav.cell;
    for (let col = c0; col <= c1; col++) {
      const cx = (col + 0.5) * nav.cell;
      nav.blocked[row * nav.cols + col] = cx < 12 || cx > level.width - 10 || cy < 64 || cy > level.height - 7 ? 1 : 0;
    }
  }
  // 2. rasterize each solid: a cell is blocked when a footprint centred on it would overlap the
  //    obstacle, i.e. its centre lies strictly inside the obstacle grown by the half-footprint.
  //    (Per obstacle instead of per cell × every obstacle: big maps build ~50× faster.)
  for (const o of level.obstacles) {
    if (!OBSTACLE_PROPS[o.kind].blocksMove) continue;
    const x0 = o.x - HALF_W;
    const x1 = o.x + o.w + HALF_W;
    const y0 = o.y - HALF_H;
    const y1 = o.y + o.h + HALF_H;
    if (x1 < r.x - HALF_W - nav.cell * 2 || x0 > r.x + r.w + HALF_W + nav.cell * 2) continue;
    if (y1 < r.y - HALF_H - nav.cell * 2 || y0 > r.y + r.h + HALF_H + nav.cell * 2) continue;
    const ca = Math.max(c0, Math.ceil(x0 / nav.cell - 0.5));
    const cb = Math.min(c1, Math.floor(x1 / nav.cell - 0.5));
    const ra = Math.max(r0, Math.ceil(y0 / nav.cell - 0.5));
    const rb = Math.min(r1, Math.floor(y1 / nav.cell - 0.5));
    for (let row = ra; row <= rb; row++) {
      const cy = (row + 0.5) * nav.cell;
      if (!(cy > y0 && cy < y1)) continue;
      for (let col = ca; col <= cb; col++) {
        const cx = (col + 0.5) * nav.cell;
        if (cx > x0 && cx < x1) nav.blocked[row * nav.cols + col] = 1;
      }
    }
  }
}

const cellOf = (nav: NavGrid, p: Vec) => ({
  col: Math.max(0, Math.min(nav.cols - 1, Math.floor(p.x / nav.cell))),
  row: Math.max(0, Math.min(nav.rows - 1, Math.floor(p.y / nav.cell))),
});
const center = (nav: NavGrid, i: number): Vec => ({ x: ((i % nav.cols) + 0.5) * nav.cell, y: (Math.floor(i / nav.cols) + 0.5) * nav.cell });

export function isWalkable(nav: NavGrid, p: Vec): boolean {
  const { col, row } = cellOf(nav, p);
  return nav.blocked[row * nav.cols + col] === 0;
}

/** Nearest free cell index to p (spiral search), or -1. */
function nearestFree(nav: NavGrid, p: Vec, maxR = 10): number {
  const { col, row } = cellOf(nav, p);
  for (let r = 0; r <= maxR; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const c = col + dx;
        const rr = row + dy;
        if (c < 0 || rr < 0 || c >= nav.cols || rr >= nav.rows) continue;
        const i = rr * nav.cols + c;
        if (nav.blocked[i]) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Straight walk from a to b stays on free cells? */
export function lineWalkable(nav: NavGrid, a: Vec, b: Vec): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.ceil(d / (nav.cell / 3));
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    if (!isWalkable(nav, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) return false;
  }
  return true;
}

const SQRT2 = Math.SQRT2;
const NEIGHBORS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

/**
 * A* from `from` to `to` (foot coordinates). Returns smoothed waypoints (excluding the start),
 * or null if unreachable.
 */
export function findPath(nav: NavGrid, from: Vec, to: Vec): Vec[] | null {
  const start = nearestFree(nav, from);
  const goal = nearestFree(nav, to);
  if (start < 0 || goal < 0) return null;
  if (start === goal) return [isWalkable(nav, to) ? to : center(nav, goal)];

  const n = nav.cols * nav.rows;
  const g = new Float32Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const gc = goal % nav.cols;
  const gr = Math.floor(goal / nav.cols);
  const h = (i: number) => {
    const dx = Math.abs((i % nav.cols) - gc);
    const dy = Math.abs(Math.floor(i / nav.cols) - gr);
    return dx + dy + (SQRT2 - 2) * Math.min(dx, dy);
  };

  // binary min-heap of [f, index]
  const heapF: number[] = [];
  const heapI: number[] = [];
  const push = (f: number, i: number) => {
    let k = heapF.length;
    heapF.push(f);
    heapI.push(i);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heapF[p] <= heapF[k]) break;
      [heapF[p], heapF[k]] = [heapF[k], heapF[p]];
      [heapI[p], heapI[k]] = [heapI[k], heapI[p]];
      k = p;
    }
  };
  const pop = (): number => {
    const top = heapI[0];
    const lf = heapF.pop()!;
    const li = heapI.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lf;
      heapI[0] = li;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heapF.length && heapF[l] < heapF[m]) m = l;
        if (r < heapF.length && heapF[r] < heapF[m]) m = r;
        if (m === k) break;
        [heapF[m], heapF[k]] = [heapF[k], heapF[m]];
        [heapI[m], heapI[k]] = [heapI[k], heapI[m]];
        k = m;
      }
    }
    return top;
  };

  g[start] = 0;
  push(h(start), start);
  let found = false;
  while (heapF.length) {
    const cur = pop();
    if (closed[cur]) continue;
    if (cur === goal) {
      found = true;
      break;
    }
    closed[cur] = 1;
    const cc = cur % nav.cols;
    const cr = Math.floor(cur / nav.cols);
    for (const [dx, dy, cost] of NEIGHBORS) {
      const nc = cc + dx;
      const nr = cr + dy;
      if (nc < 0 || nr < 0 || nc >= nav.cols || nr >= nav.rows) continue;
      const ni = nr * nav.cols + nc;
      if (nav.blocked[ni] || closed[ni]) continue;
      // no cutting corners
      if (dx && dy && (nav.blocked[cr * nav.cols + nc] || nav.blocked[nr * nav.cols + cc])) continue;
      const ng = g[cur] + cost;
      if (ng < g[ni]) {
        g[ni] = ng;
        came[ni] = cur;
        push(ng + h(ni), ni);
      }
    }
  }
  if (!found) return null;

  const cells: Vec[] = [];
  for (let i = goal; i !== -1 && i !== start; i = came[i]) cells.push(center(nav, i));
  cells.reverse();
  if (isWalkable(nav, to)) cells[cells.length - 1] = to;

  // string-pull: skip waypoints we can walk straight past
  const out: Vec[] = [];
  let anchor = isWalkable(nav, from) ? from : center(nav, start);
  let i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !lineWalkable(nav, anchor, cells[j])) j--;
    out.push(cells[j]);
    anchor = cells[j];
    i = j + 1;
  }
  return out;
}

/** All cells reachable from p (for choosing spawn points that can actually reach the player). */
export function reachableFrom(nav: NavGrid, p: Vec): Uint8Array {
  const seen = new Uint8Array(nav.cols * nav.rows);
  const s = nearestFree(nav, p);
  if (s < 0) return seen;
  const stack = [s];
  seen[s] = 1;
  while (stack.length) {
    const cur = stack.pop()!;
    const cc = cur % nav.cols;
    const cr = Math.floor(cur / nav.cols);
    for (const [dx, dy] of NEIGHBORS.slice(0, 4)) {
      const nc = cc + dx;
      const nr = cr + dy;
      if (nc < 0 || nr < 0 || nc >= nav.cols || nr >= nav.rows) continue;
      const ni = nr * nav.cols + nc;
      if (seen[ni] || nav.blocked[ni]) continue;
      seen[ni] = 1;
      stack.push(ni);
    }
  }
  return seen;
}

export const cellCenter = center;

// --- flow field (one search shared by the whole horde) -------------------------------------------

export const FLOW_UNREACHED = 0x7fffffff;

/**
 * Distance from every free cell to `target` (10 per straight step, 14 per diagonal), via
 * Dijkstra with a bucket queue. Every enemy then just walks downhill, so a horde of 150 costs
 * one search instead of 150 A* runs.
 */
/** `maxCost` stops the search that far out (10 = one cell): nobody needs paths from across a big map. */
/** Distance field to the nearest of one or more targets (co-op: every living player). */
export function buildFlowField(nav: NavGrid, target: Vec | Vec[], out?: Int32Array, maxCost = Infinity): Int32Array {
  const n = nav.cols * nav.rows;
  const dist = out && out.length === n ? out : new Int32Array(n);
  dist.fill(FLOW_UNREACHED);
  const seeds = [...new Set((Array.isArray(target) ? target : [target]).map((t) => nearestFree(nav, t)).filter((s) => s >= 0))];
  if (!seeds.length) return dist;
  const cols = nav.cols;
  const rows = nav.rows;
  const blocked = nav.blocked;
  // bucket queue: B stacks in one typed array (a cell can sit in a few buckets, so size generously)
  const B = 16; // > max step cost, so buckets can be reused circularly
  const cap = Math.ceil(n / 2) + 64;
  if (!scratch || scratch.cap !== cap) scratch = { cap, items: new Int32Array(B * cap), len: new Int32Array(B) };
  const { items, len } = scratch;
  len.fill(0);
  seeds.forEach((s, i) => {
    dist[s] = 0;
    items[i] = s;
  });
  len[0] = seeds.length;
  let pending = seeds.length;
  for (let cur = 0; pending > 0 && cur <= maxCost; cur++) {
    const bk = cur % B;
    const base = bk * cap;
    while (len[bk] > 0) {
      const i = items[base + --len[bk]];
      pending--;
      if (dist[i] !== cur) continue; // stale entry
      const cc = i % cols;
      const cr = (i - cc) / cols;
      for (let k = 0; k < 8; k++) {
        const dx = NDX[k];
        const dy = NDY[k];
        const nc = cc + dx;
        const nr = cr + dy;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const ni = nr * cols + nc;
        if (blocked[ni]) continue;
        const nd = cur + NCOST[k];
        if (nd >= dist[ni]) continue;
        if (k >= 4 && (blocked[cr * cols + nc] || blocked[nr * cols + cc])) continue;
        const nb = nd % B;
        if (len[nb] >= cap) continue; // never happens in practice; just don't overflow
        dist[ni] = nd;
        items[nb * cap + len[nb]++] = ni;
        pending++;
      }
    }
  }
  return dist;
}

const NDX = [1, -1, 0, 0, 1, 1, -1, -1];
const NDY = [0, 0, 1, -1, 1, -1, 1, -1];
const NCOST = [10, 10, 10, 10, 14, 14, 14, 14];
let scratch: { cap: number; items: Int32Array; len: Int32Array } | null = null;

/** The free cell next to `i` that is closest to the target, or -1 at the target / unreachable. */
function downhill(nav: NavGrid, dist: Int32Array, i: number): number {
  const cols = nav.cols;
  const cc = i % cols;
  const cr = (i - cc) / cols;
  let best = -1;
  let bestD = dist[i];
  for (const [dx, dy] of NEIGHBORS) {
    const nc = cc + dx;
    const nr = cr + dy;
    if (nc < 0 || nr < 0 || nc >= cols || nr >= nav.rows) continue;
    const ni = nr * cols + nc;
    if (dist[ni] >= bestD) continue;
    if (dx && dy && (nav.blocked[cr * cols + nc] || nav.blocked[nr * cols + cc])) continue;
    bestD = dist[ni];
    best = ni;
  }
  return best;
}

/**
 * Where to walk next to follow the field from p: a few cells downhill, as far as a straight
 * walk allows (smooths out the grid's zigzag). Null when there's nowhere better to go.
 */
export function flowTarget(nav: NavGrid, dist: Int32Array, p: Vec, lookahead = 4): Vec | null {
  let i = nearestFree(nav, p, 3);
  if (i < 0 || dist[i] === FLOW_UNREACHED) return null;
  let target: Vec | null = null;
  for (let k = 0; k < lookahead; k++) {
    const next = downhill(nav, dist, i);
    if (next < 0) break;
    const c = center(nav, next);
    if (target && !lineWalkable(nav, p, c)) break;
    target = c;
    i = next;
  }
  return target;
}
