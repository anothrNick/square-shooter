/**
 * A golf course: rolling terrain, the holes laid over it (tees, fairways, greens, bunkers, water),
 * trees, cart paths and the clubhouse. Everything is built from fixed data and a fixed seed, so
 * every player's browser builds the identical course (the same as the shooter's stages).
 *
 * Units are metres. x runs east, y runs south (screen down), z is height.
 */

export const ROUGH = 0;
export const FAIRWAY = 1;
export const GREEN = 2;
export const TEE = 3;
export const BUNKER = 4;
export const WATER = 5;
export const FRINGE = 6;
export const PATH = 7;
export type Surface = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * How each surface treats the ball: `rest` bounce kept, `fric` speed lost along the ground on a
 * bounce, `roll` rolling deceleration (m/s²), `lie` how much of a full shot you get out of it.
 */
export const SURF: { name: string; rest: number; fric: number; roll: number; lie: number }[] = [
  { name: 'Rough', rest: 0.2, fric: 0.5, roll: 4.8, lie: 0.84 },
  { name: 'Fairway', rest: 0.3, fric: 0.3, roll: 2.3, lie: 1 },
  { name: 'Green', rest: 0.24, fric: 0.18, roll: 0.55, lie: 1 },
  { name: 'Tee box', rest: 0.3, fric: 0.3, roll: 2.3, lie: 1 },
  { name: 'Bunker', rest: 0.04, fric: 0.85, roll: 7, lie: 0.62 },
  { name: 'Water', rest: 0, fric: 1, roll: 9, lie: 0 },
  { name: 'Fringe', rest: 0.26, fric: 0.28, roll: 1.2, lie: 0.97 },
  { name: 'Cart path', rest: 0.45, fric: 0.2, roll: 1.6, lie: 0.95 },
];

/**
 * A hole as designed. Features are placed along the hole: `[along, side, radius]`, where `along`
 * is metres from the tee along the hole's line and `side` is metres to the right of it.
 */
export interface HoleDef {
  par: number;
  /** the hole's line: tee, bends, green centre */
  path: [number, number][];
  /** fairway half-width */
  hw: number;
  /** green radius */
  gr: number;
  /** pin, from the green's centre: [along, side] */
  pin: [number, number];
  /** green tilt (rise per metre, x and y) */
  slope: [number, number];
  /** where the fairway starts (metres from the tee): carry the rough first */
  fairStart: number;
  bunkers: [number, number, number][];
  ponds: [number, number, number][];
  /** which side the cart path runs on (1 right, -1 left) */
  pathSide: 1 | -1;
  /** trees planted in play on purpose: `[along, side, size]` (size scales the tree, about 1) */
  trees?: [number, number, number][];
}

export interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  len: number;
  cum: number;
  dx: number;
  dy: number;
}

export interface Hole extends HoleDef {
  num: number;
  segs: Seg[];
  length: number;
  tee: { x: number; y: number };
  /** tee direction (unit) */
  tdx: number;
  tdy: number;
  green: { x: number; y: number };
  pinPos: { x: number; y: number };
  bunkerPos: { x: number; y: number; r: number }[];
  pondPos: { x: number; y: number; r: number; level: number }[];
  /** for quick "could this point be on this hole?" checks */
  box: { x0: number; y0: number; x1: number; y1: number };
  teeH: number;
  greenH: number;
  /** the tee box: centre (m along from the tee mark), half length, half width */
  tb: [number, number, number];
}

export interface Tree {
  x: number;
  y: number;
  /** canopy radius */
  r: number;
  /** canopy top height */
  h: number;
  /** trunk radius */
  trunk: number;
  pine: boolean;
  /** 0..1 for colour variety */
  tint: number;
}

/** Someone watching: stands behind the ropes near a green, a tee or a landing zone. */
export interface Fan {
  /** index in the course's fans */
  i: number;
  x: number;
  y: number;
  /** body size (0.9..1.12) */
  s: number;
  /** where they look by default (their group's focus) */
  fx: number;
  fy: number;
  group: number;
  shirt: string;
  pants: string;
  skin: string;
  cap: boolean;
  /** 0..1, so they don't all move in step */
  phase: number;
}
export interface FanGroup {
  hole: number;
  kind: 'green' | 'tee' | 'fairway';
  x: number;
  y: number;
}
/** how tall and wide a spectator is, for the ball and for walking */
export const FAN_H = 1.75;
export const FAN_R = 0.28;

/** How a course is dressed: how thick the woods are, how close they come, what's built. */
export interface CourseStyle {
  /** one tree is tried for every this many m² of map */
  treeTry: number;
  /** trees stay this far off the edge of a fairway (except the ones scattered in it) */
  clear: number;
  /** the woods thicken from this far off the fairway to this far */
  thick: [number, number];
  /** extra tree density everywhere */
  woods: number;
  /** trees keep this far beyond a green's edge, and off a tee box */
  greenClear: number;
  teeClear: number;
  /** the chance a tree tried inside a fairway takes root there (only past `laneFrom` m from the tee) */
  lane: number;
  laneFrom: number;
  /** tee box: centre (m along from the tee mark), half length, half width */
  teeBox: [number, number, number];
  /** cart paths down every hole */
  paths: boolean;
  /** crowds along the landing zones of the longer holes */
  landingFans: boolean;
}
export const GOLF_STYLE: CourseStyle = { treeTry: 60, clear: 9, thick: [11, 22], woods: 0, greenClear: 16, teeClear: 10, lane: 0, laneFrom: 0, teeBox: [-1, 6, 4], paths: true, landingFans: true };

export interface CourseDef {
  name: string;
  w: number;
  h: number;
  seed: number;
  holes: HoleDef[];
  clubhouse: { x: number; y: number; w: number; h: number };
  /** (golf's parkland look when left out) */
  style?: Partial<CourseStyle>;
}

export interface Course {
  def: CourseDef;
  style: CourseStyle;
  name: string;
  w: number;
  h: number;
  holes: Hole[];
  /** height grid */
  cell: number;
  cols: number;
  rows: number;
  height: Float32Array;
  trees: Tree[];
  treeGrid: Map<number, Tree[]>;
  /** cart paths as polylines */
  paths: { x: number; y: number }[][];
  clubhouse: { x: number; y: number; w: number; h: number };
  /** out of bounds: further than this from the edge of the map */
  margin: number;
  fans: Fan[];
  fanGroups: FanGroup[];
  fanGrid: Map<number, Fan[]>;
  /** rope lines in front of the crowds (each run is a polyline of stakes) */
  ropes: { x: number; y: number }[][];
}

// --- noise ------------------------------------------------------------------------------------

export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(ix: number, iy: number) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function vnoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
}
function fbm(x: number, y: number, o: number) {
  let s = 0;
  let a = 1;
  let f = 1;
  let n = 0;
  for (let i = 0; i < o; i++) {
    s += a * vnoise(x * f, y * f);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const bigH = (x: number, y: number) => 11 * fbm(x * 0.0032 + 3.1, y * 0.0032 - 7.2, 4);
const detH = (x: number, y: number) => 2 * fbm(x * 0.02 + 11, y * 0.02 + 5, 3);

// --- the course ------------------------------------------------------------------------------

/**
 * The first course: a classic parkland nine, par 36. Holes run out and back in parallel corridors
 * (about 75 m apart: rough, spectators and a tree line between neighbours), starting and finishing
 * at the clubhouse on the south edge. Bunkers guard the landing zones and greens; a pond sits
 * beside the 3rd and 6th, a lake between the 1st and 9th, and the 7th plays over water.
 */
export const HOLLOW_PINES: CourseDef = {
  name: 'Hollow Pines',
  w: 790,
  h: 760,
  seed: 20261204,
  clubhouse: { x: 370, y: 705, w: 34, h: 14 },
  holes: [
    // 1: par 4 north up the middle-left, a slight dogleg left
    { par: 4, path: [[310, 640], [315, 470], [295, 300]], hw: 16, gr: 14, pin: [3, -3], slope: [0.01, -0.006], fairStart: 40, pathSide: 1,
      bunkers: [[215, -20, 7], [238, 19, 6], [338, 19, 5], [344, -19, 5]], ponds: [] },
    // 2: par 4 back south alongside the 1st
    { par: 4, path: [[235, 280], [220, 450], [232, 615]], hw: 15, gr: 14, pin: [-2, 3], slope: [-0.008, 0.007], fairStart: 40, pathSide: -1,
      bunkers: [[205, 19, 7], [230, -19, 6], [330, -19, 5], [348, 12, 4.5]], ponds: [] },
    // 3: par 5 north up the west side, bending left, a pond short right of the second landing zone
    { par: 5, path: [[160, 645], [150, 470], [110, 310], [88, 175]], hw: 17, gr: 15, pin: [2, 4], slope: [0.006, 0.009], fairStart: 40, pathSide: -1,
      bunkers: [[245, 21, 7], [275, -20, 6], [400, 18, 6], [470, -20, 5], [476, 20, 5]], ponds: [[330, 34, 16]] },
    // 4: par 3 east across the top
    { par: 3, path: [[120, 115], [270, 102]], hw: 13, gr: 14, pin: [3, 2], slope: [0.009, 0.004], fairStart: 100, pathSide: -1,
      bunkers: [[150, -19, 5], [155, 19, 5.5], [168, -5, 4.5]], ponds: [] },
    // 5: par 4 on along the top
    { par: 4, path: [[330, 92], [500, 72], [660, 85]], hw: 15, gr: 13, pin: [2, -2], slope: [-0.006, 0.01], fairStart: 40, pathSide: -1,
      bunkers: [[210, 20, 7], [322, -18, 5], [330, 18, 5]], ponds: [] },
    // 6: par 5 south down the east side, a pond left of the lay-up
    { par: 5, path: [[685, 145], [692, 330], [670, 510], [660, 615]], hw: 17, gr: 16, pin: [-3, -3], slope: [0.008, -0.007], fairStart: 40, pathSide: -1,
      bunkers: [[250, -21, 7], [255, 21, 7], [380, -19, 6], [468, 18, 5], [472, -18, 5]], ponds: [[420, -36, 18]] },
    // 7: par 3 west over water
    { par: 3, path: [[618, 670], [482, 658]], hw: 13, gr: 13, pin: [1, -3], slope: [-0.009, -0.005], fairStart: 95, pathSide: -1,
      bunkers: [[140, -18, 5], [132, 18, 5.5]], ponds: [[58, 0, 20]] },
    // 8: par 4 north up the east-middle
    { par: 4, path: [[530, 600], [535, 430], [522, 255]], hw: 15, gr: 14, pin: [-3, -2], slope: [-0.007, -0.008], fairStart: 40, pathSide: 1,
      bunkers: [[220, -19, 7], [236, 19, 6], [340, 19, 5], [345, -18, 4.5]], ponds: [] },
    // 9: par 4 home, south beside the lake to the clubhouse
    { par: 4, path: [[448, 210], [440, 390], [425, 600]], hw: 16, gr: 15, pin: [-2, 2], slope: [0.007, 0.008], fairStart: 40, pathSide: 1,
      bunkers: [[230, -19, 6], [392, -20, 5], [396, 20, 5]], ponds: [[190, 56, 24]] },
  ],
};

/**
 * The disc golf course: nine short holes cut through thick woods, par 30. The lanes are narrow
 * (7 to 10 m of mown grass), the trees crowd right up to them and now and then stand in the middle
 * of one, with a few placed on purpose where they'll hurt most. A small mown circle round each
 * basket, a concrete pad for a tee, no sand, two ponds, no cart paths: the clubhouse is a hut.
 */
const D = { gr: 5, pin: [0, 0] as [number, number], fairStart: 0, bunkers: [] as [number, number, number][], pathSide: 1 as const };
export const CROOKBARK: CourseDef = {
  name: 'Crookbark Woods',
  w: 560,
  h: 500,
  seed: 20261207,
  clubhouse: { x: 380, y: 452, w: 18, h: 9 },
  style: { treeTry: 20, clear: 1.2, thick: [0.5, 4], woods: 0.35, greenClear: 3.5, teeClear: 3, lane: 0.05, laneFrom: 22, teeBox: [1, 3, 2], paths: false, landingFans: false },
  holes: [
    // 1: par 3 west-northwest out of the clearing, a gatekeeper on the right halfway
    { ...D, par: 3, path: [[355, 432], [275, 395]], hw: 4.5, slope: [0.004, -0.003], ponds: [], trees: [[48, 2.2, 1.05]] },
    // 2: par 3 west, then bending left into a pocket
    { ...D, par: 3, path: [[258, 407], [200, 420], [150, 385]], hw: 3.5, slope: [-0.003, 0.004], ponds: [], trees: [[62, -2.4, 0.95]] },
    // 3: par 4 northwest up a long tunnel, a pond hiding in the trees on the left
    { ...D, par: 4, path: [[135, 368], [115, 290], [70, 225]], hw: 4, slope: [0.003, 0.003], ponds: [[100, -16, 9]], trees: [[70, 1.8, 1.1], [128, -1.5, 1]] },
    // 4: par 3 short and tight east, a tree almost dead centre
    { ...D, par: 3, path: [[85, 205], [152, 180]], hw: 3.5, slope: [-0.004, -0.002], ponds: [], trees: [[38, 0.6, 0.9]] },
    // 5: par 4 north up the west side, then a hard right along the top
    { ...D, par: 4, path: [[155, 160], [120, 90], [200, 60]], hw: 4.5, slope: [0.002, 0.004], ponds: [], trees: [[60, -2, 1.1], [112, 2.5, 1]] },
    // 6: par 3 east, all carry over the pond
    { ...D, par: 3, path: [[222, 76], [330, 86]], hw: 5, slope: [-0.003, 0.003], ponds: [[52, 0, 13]], trees: [] },
    // 7: par 3 south down a narrow chute
    { ...D, par: 3, path: [[346, 102], [330, 190]], hw: 3.5, slope: [0.004, 0.002], ponds: [], trees: [[54, -1.6, 1]] },
    // 8: par 3 east, a pair of trunks to split
    { ...D, par: 3, path: [[350, 206], [432, 214]], hw: 4, slope: [-0.002, -0.004], ponds: [], trees: [[44, -2.6, 1], [46, 2.6, 1.05]] },
    // 9: par 4 home: south, then bending right down to the clearing by the hut
    { ...D, par: 4, path: [[452, 226], [470, 316], [410, 405]], hw: 4.5, slope: [0.003, -0.003], ponds: [], trees: [[80, 2, 1.1], [150, -2.2, 1]] },
  ],
};

/** A point `along` metres down a hole's line, plus the line's direction there. */
export function alongHole(h: { segs: Seg[] }, along: number) {
  for (const s of h.segs) {
    if (along <= s.cum + s.len) {
      const t = Math.max(0, along - s.cum);
      return { x: s.ax + s.dx * t, y: s.ay + s.dy * t, dx: s.dx, dy: s.dy };
    }
  }
  const s = h.segs[h.segs.length - 1];
  const t = along - s.cum;
  return { x: s.ax + s.dx * t, y: s.ay + s.dy * t, dx: s.dx, dy: s.dy };
}
/** Hole-relative [along, side] to the map. */
function place(h: { segs: Seg[] }, along: number, side: number) {
  const p = alongHole(h, along);
  return { x: p.x - p.dy * side, y: p.y + p.dx * side };
}

function makeHole(def: HoleDef, num: number, style: CourseStyle): Hole {
  const segs: Seg[] = [];
  let cum = 0;
  for (let i = 0; i < def.path.length - 1; i++) {
    const [ax, ay] = def.path[i];
    const [bx, by] = def.path[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    segs.push({ ax, ay, bx, by, len, cum, dx: (bx - ax) / len, dy: (by - ay) / len });
    cum += len;
  }
  const g = def.path[def.path.length - 1];
  const hole: Hole = {
    ...def,
    num,
    segs,
    length: cum,
    tee: { x: def.path[0][0], y: def.path[0][1] },
    tdx: segs[0].dx,
    tdy: segs[0].dy,
    green: { x: g[0], y: g[1] },
    pinPos: { x: 0, y: 0 },
    bunkerPos: [],
    pondPos: [],
    box: { x0: 0, y0: 0, x1: 0, y1: 0 },
    teeH: 0,
    greenH: 0,
    tb: style.teeBox,
  };
  hole.pinPos = place(hole, cum + def.pin[0], def.pin[1]);
  hole.bunkerPos = def.bunkers.map(([a, s, r]) => ({ ...place(hole, a, s), r }));
  hole.pondPos = def.ponds.map(([a, s, r]) => {
    const p = place(hole, a, s);
    return { ...p, r, level: bigH(p.x, p.y) - 0.5 };
  });
  hole.teeH = bigH(hole.tee.x, hole.tee.y) + 0.35;
  hole.greenH = bigH(g[0], g[1]) + 0.3;
  const xs = def.path.map((p) => p[0]);
  const ys = def.path.map((p) => p[1]);
  const pad = 70;
  hole.box = { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
  return hole;
}

/** Distance to a hole's line, and how far along it the nearest point is. */
function corridor(h: Hole, x: number, y: number) {
  let best = 1e9;
  let along = 0;
  let dx = h.tdx;
  let dy = h.tdy;
  for (const s of h.segs) {
    let t = (x - s.ax) * s.dx + (y - s.ay) * s.dy;
    t = clamp(t, 0, s.len);
    const d = Math.hypot(x - (s.ax + s.dx * t), y - (s.ay + s.dy * t));
    if (d < best) {
      best = d;
      along = s.cum + t;
      dx = s.dx;
      dy = s.dy;
    }
  }
  return { d: best, along, dx, dy };
}

const inBox = (h: Hole, x: number, y: number) => x >= h.box.x0 && x <= h.box.x1 && y >= h.box.y0 && y <= h.box.y1;

/** The tee box: a rectangle at the tee (12 × 8 m for golf), lined up with the hole. */
function teeDist(h: Hole, x: number, y: number) {
  const u = (x - h.tee.x) * h.tdx + (y - h.tee.y) * h.tdy;
  const v = -(x - h.tee.x) * h.tdy + (y - h.tee.y) * h.tdx;
  return Math.hypot(Math.max(Math.abs(u - h.tb[0]) - h.tb[1], 0), Math.max(Math.abs(v) - h.tb[2], 0));
}

/** The ground's height, from the terrain and the holes shaped into it (builds the grid). */
function shapeHeight(c: { holes: Hole[]; w: number; h: number; margin: number }, x: number, y: number): number {
  let near = 1e9;
  for (const hl of c.holes) if (inBox(hl, x, y)) near = Math.min(near, corridor(hl, x, y).d);
  // fairways are smoother than the land around them
  const wF = smooth(45, 10, near);
  let h = bigH(x, y) + detH(x, y) * (1 - 0.8 * wF);
  // hills rise around the edge of the property
  const edge = Math.min(x, y, c.w - x, c.h - y);
  h += Math.pow(smooth(c.margin + 10, c.margin - 60, edge), 1.5) * 30;
  for (const hl of c.holes) {
    if (!inBox(hl, x, y)) continue;
    const dt = teeDist(hl, x, y);
    if (dt < 6) h = lerp(h, hl.teeH, smooth(5, 0, dt));
    const dg = Math.hypot(x - hl.green.x, y - hl.green.y);
    if (dg < hl.gr + 14) {
      const gh = hl.greenH + hl.slope[0] * (x - hl.green.x) + hl.slope[1] * (y - hl.green.y) + 0.12 * Math.sin((x - hl.green.x) * 0.22 + hl.par) * Math.cos((y - hl.green.y) * 0.19);
      h = lerp(h, gh, smooth(hl.gr + 12, hl.gr + 1, dg));
    }
    for (const b of hl.bunkerPos) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d < b.r + 3) h -= 0.65 * smooth(b.r + 1.2, b.r - 1.8, d);
    }
    for (const p of hl.pondPos) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < p.r + 10) h = lerp(h, p.level - 1.6, smooth(p.r + 9, p.r - 4, d));
    }
  }
  return h;
}

/** What's underfoot at (x, y). */
export function surfAt(c: Course, x: number, y: number): Surface {
  let fair = false;
  for (const hl of c.holes) {
    if (!inBox(hl, x, y)) continue;
    // (the wobbly edges only need noise near an edge: cheap distance checks first)
    for (const p of hl.pondPos) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < p.r + 1.5 && d < p.r + 1.5 * vnoise(x * 0.09, y * 0.09)) return WATER;
    }
    for (const b of hl.bunkerPos) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d < b.r + 0.8 && d < b.r + 0.8 * vnoise(x * 0.25 + b.r, y * 0.25)) return BUNKER;
    }
    const dg = Math.hypot(x - hl.green.x, y - hl.green.y);
    if (dg < hl.gr + 3) {
      const re = hl.gr + 1.2 * vnoise(x * 0.12 + hl.par * 7, y * 0.12);
      if (dg < re) return GREEN;
      if (dg < re + 1.8) return FRINGE;
    }
    if (teeDist(hl, x, y) < 0.01) return TEE;
    if (!fair) {
      const k = corridor(hl, x, y);
      const df = k.d + Math.max(0, hl.fairStart - k.along) * 1.5;
      if (k.along <= hl.length && df < hl.hw + 1.6 && df < hl.hw + 1.6 * vnoise(x * 0.05 + hl.num, y * 0.05)) fair = true;
    }
  }
  if (onPath(c, x, y)) return PATH;
  return fair ? FAIRWAY : ROUGH;
}

/** cart path segments by 16 m cell (so a lookup checks a handful, not all of them) */
const pathIndex = new WeakMap<Course, Map<number, [{ x: number; y: number }, { x: number; y: number }][]>>();
function pathSegs(c: Course, x: number, y: number) {
  let idx = pathIndex.get(c);
  if (!idx) {
    idx = new Map();
    for (const p of c.paths)
      for (let i = 0; i < p.length - 1; i++) {
        const a = p[i];
        const b = p[i + 1];
        // every cell the segment's box (plus a margin) touches
        for (let gy = Math.floor((Math.min(a.y, b.y) - 5) / TG); gy <= Math.floor((Math.max(a.y, b.y) + 5) / TG); gy++)
          for (let gx = Math.floor((Math.min(a.x, b.x) - 5) / TG); gx <= Math.floor((Math.max(a.x, b.x) + 5) / TG); gx++) {
            const k = tkey(gx, gy);
            let l = idx.get(k);
            if (!l) idx.set(k, (l = []));
            l.push([a, b]);
          }
      }
    pathIndex.set(c, idx);
  }
  return idx.get(tkey(Math.floor(x / TG), Math.floor(y / TG))) ?? [];
}

export function onPath(c: Course, x: number, y: number, width = 1.3): boolean {
  for (const [a, b] of pathSegs(c, x, y)) {
    if (x < Math.min(a.x, b.x) - width || x > Math.max(a.x, b.x) + width) continue;
    if (y < Math.min(a.y, b.y) - width || y > Math.max(a.y, b.y) + width) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / L2, 0, 1);
    if (Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)) < width) return true;
  }
  return false;
}

/** Ground height at (x, y): bilinear over the grid. */
export function heightAt(c: Course, x: number, y: number): number {
  const fx = clamp(x / c.cell, 0, c.cols - 1.001);
  const fy = clamp(y / c.cell, 0, c.rows - 1.001);
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const i = iy * c.cols + ix;
  const a = c.height[i];
  const b = c.height[i + 1];
  const d = c.height[i + c.cols];
  const e = c.height[i + c.cols + 1];
  return a + (b - a) * tx + (d - a) * ty + (a - b - d + e) * tx * ty;
}

/** The ground's unit normal at (x, y). */
export function normalAt(c: Course, x: number, y: number, out = { x: 0, y: 0, z: 1 }) {
  const e = 0.6;
  const hx = (heightAt(c, x + e, y) - heightAt(c, x - e, y)) / (2 * e);
  const hy = (heightAt(c, x, y + e) - heightAt(c, x, y - e)) / (2 * e);
  const l = Math.hypot(hx, hy, 1);
  out.x = -hx / l;
  out.y = -hy / l;
  out.z = 1 / l;
  return out;
}

export const outOfBounds = (c: Course, x: number, y: number) => x < c.margin || y < c.margin || x > c.w - c.margin || y > c.h - c.margin;

const TG = 16;
const tkey = (ix: number, iy: number) => iy * 4096 + ix;
/** Trees within reach of (x, y). */
export function nearTrees(c: Course, x: number, y: number, fn: (t: Tree) => void) {
  const ix = Math.floor(x / TG);
  const iy = Math.floor(y / TG);
  for (let gy = iy - 1; gy <= iy + 1; gy++)
    for (let gx = ix - 1; gx <= ix + 1; gx++) {
      const list = c.treeGrid.get(tkey(gx, gy));
      if (list) for (const t of list) fn(t);
    }
}

/** Builds the course: terrain grid, cart paths, trees. Takes a few hundred milliseconds. */
export function buildCourse(def: CourseDef = HOLLOW_PINES): Course {
  const style: CourseStyle = { ...GOLF_STYLE, ...def.style };
  const holes = def.holes.map((h, i) => makeHole(h, i + 1, style));
  const cell = 2;
  const cols = Math.ceil(def.w / cell) + 1;
  const rows = Math.ceil(def.h / cell) + 1;
  const c: Course = {
    def,
    style,
    name: def.name,
    w: def.w,
    h: def.h,
    holes,
    cell,
    cols,
    rows,
    height: new Float32Array(cols * rows),
    trees: [],
    treeGrid: new Map(),
    paths: [],
    clubhouse: def.clubhouse,
    margin: 30,
    fans: [],
    fanGroups: [],
    fanGrid: new Map(),
    ropes: [],
  };
  for (let iy = 0; iy < rows; iy++) for (let ix = 0; ix < cols; ix++) c.height[iy * cols + ix] = shapeHeight(c, ix * cell, iy * cell);
  c.paths = style.paths ? cartPaths(c) : [];
  plantTrees(c, mulberry32(def.seed));
  placeFans(c, mulberry32(def.seed ^ 0x5eed));
  return c;
}

/** A cart path down the side of every hole, then on to the next tee; one from the clubhouse to the first. */
function cartPaths(c: Course): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  const ch = c.clubhouse;
  let prev: { x: number; y: number } | null = { x: ch.x + ch.w / 2 + 4, y: ch.y - 2 };
  for (const h of c.holes) {
    const off = (h.hw + 10) * h.pathSide;
    const pts: { x: number; y: number }[] = [];
    if (prev) pts.push(prev);
    const steps = Math.ceil(h.length / 20);
    for (let i = 0; i <= steps; i++) {
      const along = Math.min(h.length - h.gr - 6, -4 + (i / steps) * h.length);
      const p = alongHole(h, along);
      // tuck in near the tee box, swing wide around the green
      pts.push({ x: p.x - p.dy * off, y: p.y + p.dx * off });
    }
    const end = alongHole(h, h.length);
    pts.push({ x: end.x - end.dy * (h.gr + 8) * h.pathSide, y: end.y + end.dx * (h.gr + 8) * h.pathSide });
    out.push(pts);
    prev = pts[pts.length - 1];
  }
  // last green back to the clubhouse
  if (prev) out.push([prev, { x: ch.x - ch.w / 2 - 4, y: ch.y - 2 }]);
  return out;
}

function plantTrees(c: Course, rng: () => number) {
  const st = c.style;
  const area = c.w * c.h;
  const tries = Math.round(area / st.treeTry);
  const plant = (t: Tree) => {
    c.trees.push(t);
    const k = tkey(Math.floor(t.x / TG), Math.floor(t.y / TG));
    let list = c.treeGrid.get(k);
    if (!list) c.treeGrid.set(k, (list = []));
    list.push(t);
  };
  // the trees placed in play on purpose
  const prng = mulberry32(c.def.seed ^ 0x7e1e);
  for (const h of c.holes)
    for (const [a, sd, sz] of h.trees ?? []) {
      const p = place(h, a, sd);
      const pine = prng() < 0.5;
      plant({ x: p.x, y: p.y, r: (pine ? 1.9 : 2.6) * sz, h: (pine ? 9 : 7.5) * sz, trunk: 0.3 * sz, pine, tint: prng() });
    }
  for (let i = 0; i < tries; i++) {
    const x = rng() * c.w;
    const y = rng() * c.h;
    const pine = rng() < 0.55;
    const s = 0.75 + rng() * 0.65;
    const tint = rng();
    const keep = rng();
    // keep clear of play: fairways and their rough, greens, tees, water, paths, the clubhouse
    let near = 1e9;
    let bad = false;
    let early = false;
    for (const h of c.holes) {
      if (!inBox(h, x, y)) continue;
      const k = corridor(h, x, y);
      if (k.d - h.hw < near) {
        near = k.d - h.hw;
        early = k.along < st.laneFrom;
      }
      if (Math.hypot(x - h.green.x, y - h.green.y) < h.gr + st.greenClear) bad = true;
      if (teeDist(h, x, y) < st.teeClear) bad = true;
      for (const p of h.pondPos) if (Math.hypot(x - p.x, y - p.y) < p.r + 6) bad = true;
      for (const b of h.bunkerPos) if (Math.hypot(x - b.x, y - b.y) < b.r + 4) bad = true;
    }
    if (bad) continue;
    // in the fairway itself: now and then (a tree in your line), never just off the tee
    const inLane = near < st.clear;
    if (inLane && (near > 0 || early || keep > st.lane)) continue;
    const ch = c.clubhouse;
    if (Math.abs(x - ch.x) < ch.w / 2 + 30 && Math.abs(y - ch.y) < ch.h / 2 + 22) continue;
    if (onPath(c, x, y, 4)) continue;
    // a tree line down the middle between neighbouring holes (the rough beside each fairway stays
    // open for spectators), a few lone trees closer in, thick forest past the boundary
    const dens = vnoise(x * 0.018 + 40, y * 0.018) * 0.45 + smooth(st.thick[0], st.thick[1], near) * 0.95 + st.woods + (outOfBounds(c, x, y) ? 1 : 0) - 0.3;
    if (!inLane && keep > dens) continue;
    let crowded = false;
    nearTrees(c, x, y, (t) => {
      if (Math.hypot(t.x - x, t.y - y) < (t.r + 2.2 * s) * 0.75) crowded = true;
    });
    if (crowded) continue;
    plant({ x, y, r: (pine ? 1.9 : 2.6) * s, h: (pine ? 9 : 7.5) * s, trunk: 0.3 * s, pine, tint });
  }
  c.trees.sort((a, b) => a.y - b.y);
}

/** The nearest hole's direction of play at (x, y) (for mowing stripes). */
export function holeDirAt(c: Course, x: number, y: number): { dx: number; dy: number } {
  let best = 1e9;
  let out = { dx: 0, dy: -1 };
  for (const h of c.holes) {
    if (!inBox(h, x, y)) continue;
    const k = corridor(h, x, y);
    if (k.d < best) {
      best = k.d;
      out = { dx: k.dx, dy: k.dy };
    }
  }
  return out;
}

/** Spectators within reach of (x, y). */
export function nearFans(c: Course, x: number, y: number, fn: (f: Fan) => void) {
  const ix = Math.floor(x / TG);
  const iy = Math.floor(y / TG);
  for (let gy = iy - 1; gy <= iy + 1; gy++)
    for (let gx = ix - 1; gx <= ix + 1; gx++) {
      const list = c.fanGrid.get(tkey(gx, gy));
      if (list) for (const f of list) fn(f);
    }
}

const FAN_SHIRTS = ['#e63946', '#f1faee', '#a8dadc', '#457b9d', '#1d3557', '#ffb703', '#fb8500', '#2a9d8f', '#e9c46a', '#ffffff', '#264653', '#d62828', '#8ecae6', '#f4a261', '#6a4c93', '#90be6d', '#ff8fab'];
const FAN_PANTS = ['#2b2d42', '#4a4e69', '#d6ccc2', '#1f2937', '#6b705c', '#bfb5a3', '#22333b', '#3d5a80'];
const FAN_SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a0522d', '#7a4a2a', '#d9a27c'];

/** Crowds behind ropes: round the back and sides of each green, behind each tee, and along the landing zone of the longer holes. */
function placeFans(c: Course, rng: () => number) {
  const pick = <T>(a: T[]) => a[Math.floor(rng() * a.length)];
  const canStand = (x: number, y: number) => {
    if (outOfBounds(c, x, y) || surfAt(c, x, y) !== ROUGH) return false;
    for (const h of c.holes) {
      for (const b of h.bunkerPos) if (Math.hypot(x - b.x, y - b.y) < b.r + 2.5) return false;
      for (const p of h.pondPos) if (Math.hypot(x - p.x, y - p.y) < p.r + 10) return false;
      if (Math.hypot(x - h.tee.x, y - h.tee.y) < 7.5) return false;
    }
    if (onPath(c, x, y, 2)) return false;
    let ok = true;
    nearTrees(c, x, y, (t) => {
      if (Math.hypot(x - t.x, y - t.y) < t.trunk + 1.6) ok = false;
    });
    nearFans(c, x, y, (f) => {
      if (Math.hypot(x - f.x, y - f.y) < 0.55) ok = false;
    });
    return ok;
  };
  const group = (hole: number, kind: FanGroup['kind'], x: number, y: number) => c.fanGroups.push({ hole, kind, x, y }) - 1;
  const add = (g: number, x: number, y: number, fx: number, fy: number) => {
    if (!canStand(x, y)) return;
    const f: Fan = { i: c.fans.length, x, y, s: 0.9 + rng() * 0.22, fx, fy, group: g, shirt: pick(FAN_SHIRTS), pants: pick(FAN_PANTS), skin: pick(FAN_SKIN), cap: rng() < 0.45, phase: rng() };
    c.fans.push(f);
    const k = tkey(Math.floor(x / TG), Math.floor(y / TG));
    let list = c.fanGrid.get(k);
    if (!list) c.fanGrid.set(k, (list = []));
    list.push(f);
  };
  /** a rope along the stakes that have somewhere to stand (gaps where they don't) */
  const rope = (pts: { x: number; y: number }[]) => {
    let run: { x: number; y: number }[] = [];
    for (const q of pts) {
      if (canStand(q.x, q.y)) run.push(q);
      else {
        if (run.length > 1) c.ropes.push(run);
        run = [];
      }
    }
    if (run.length > 1) c.ropes.push(run);
  };
  c.holes.forEach((h, hi) => {
    // round the green: back and sides (the approach stays open)
    const last = h.segs[h.segs.length - 1];
    const g = group(hi, 'green', h.green.x, h.green.y);
    const span = 2;
    const at = (r: number, a: number) => ({
      x: h.green.x + (last.dx * Math.cos(a) - last.dy * Math.sin(a)) * r,
      y: h.green.y + (last.dx * Math.sin(a) + last.dy * Math.cos(a)) * r,
    });
    const rr = h.gr + 7.5;
    const ropePts: { x: number; y: number }[] = [];
    for (let a = -span; a <= span + 1e-6; a += 3.5 / rr) ropePts.push(at(rr, a));
    rope(ropePts);
    for (let row = 0; row < 3; row++) {
      const r = h.gr + 9 + row * 1.15;
      for (let a = -span; a <= span; a += 1 / r) {
        if (rng() > (row === 0 ? 0.78 : row === 1 ? 0.55 : 0.3)) continue;
        const q = at(r + (rng() - 0.5) * 0.4, a + ((rng() - 0.5) * 0.3) / r);
        add(g, q.x, q.y, h.green.x, h.green.y);
      }
    }
    // behind the tee
    const px = -h.tdy;
    const py = h.tdx;
    const tg = group(hi, 'tee', h.tee.x, h.tee.y);
    const tr: { x: number; y: number }[] = [];
    for (let k = -7; k <= 7; k += 3.5) tr.push({ x: h.tee.x - h.tdx * 10 + px * k, y: h.tee.y - h.tdy * 10 + py * k });
    rope(tr);
    for (let row = 0; row < 2; row++)
      for (let k = -7; k <= 7; k += 1.05) {
        if (rng() > (row ? 0.45 : 0.8)) continue;
        const d = 11.5 + row * 1.15 + (rng() - 0.5) * 0.3;
        add(tg, h.tee.x - h.tdx * d + px * k, h.tee.y - h.tdy * d + py * k, h.tee.x + h.tdx * 4, h.tee.y + h.tdy * 4);
      }
    // the landing zone of the longer holes, on whichever side has room
    if (h.par >= 4 && c.style.landingFans) {
      const along = Math.min(h.length - 60, 228);
      let side = 1;
      let best = -1;
      for (const sd of [1, -1]) {
        let n = 0;
        for (let k = -24; k <= 24; k += 6) {
          const q = alongHole(h, along + k);
          const d = h.hw + 8.5;
          if (canStand(q.x - q.dy * sd * d, q.y + q.dx * sd * d)) n++;
        }
        if (n > best) [best, side] = [n, sd];
      }
      const q0 = alongHole(h, along);
      const fg = group(hi, 'fairway', q0.x - q0.dy * side * (h.hw + 9), q0.y + q0.dx * side * (h.hw + 9));
      const fr: { x: number; y: number }[] = [];
      for (let k = -26; k <= 26; k += 4) {
        const q = alongHole(h, along + k);
        const d = h.hw + 6.5;
        fr.push({ x: q.x - q.dy * side * d, y: q.y + q.dx * side * d });
      }
      rope(fr);
      for (let row = 0; row < 2; row++)
        for (let k = -25; k <= 25; k += 1.1) {
          if (rng() > (row ? 0.4 : 0.7)) continue;
          const q = alongHole(h, along + k);
          const d = h.hw + 8 + row * 1.15 + (rng() - 0.5) * 0.3;
          add(fg, q.x - q.dy * side * d, q.y + q.dx * side * d, q.x, q.y);
        }
    }
  });
}
