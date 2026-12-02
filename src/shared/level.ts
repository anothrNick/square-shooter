import { nextRandom, rectsOverlap, type Rect, type Vec } from './math';

export type BiomeId = 'meadow' | 'desert' | 'snow' | 'suburb' | 'beach' | 'trench';
export const BIOME_ORDER: BiomeId[] = ['meadow', 'desert', 'snow', 'suburb', 'beach', 'trench'];
const BIOME_NAMES: Record<BiomeId, string> = {
  meadow: 'Green Meadow',
  desert: 'Dust Bowl',
  snow: 'Frostbite Pass',
  suburb: 'Suburbia',
  beach: 'Storm Beach',
  trench: 'The Eastern Line',
};

export type ObstacleKind =
  | 'wall'
  | 'crate'
  | 'hay'
  | 'fence'
  | 'sandbags'
  | 'rock'
  | 'tree'
  | 'pine'
  | 'water'
  | 'car'
  | 'barrier'
  | 'cactus'
  | 'dumpster'
  | 'snowwall'
  /** enemy supply crates (missions): tough, destructible */
  | 'cargo'
  // suburbs
  | 'bush'
  | 'pool'
  | 'picket'
  // beach / trenches
  | 'hedgehog'
  | 'wire'
  | 'concrete'
  | 'seawall'
  | 'stake'
  | 'boat'
  | 'stump'
  | 'well';

export interface ObstacleProps {
  blocksMove: boolean;
  blocksBullets: boolean;
  /**
   * Low cover (sandbags, fences, hay…): stops bullets, except ones fired by someone right
   * behind it. Crouch behind it and you can shoot over it, but enemies have to flank you.
   */
  low: boolean;
  /** 0 = indestructible */
  hp: number;
}

export const OBSTACLE_PROPS: Record<ObstacleKind, ObstacleProps> = {
  wall: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  crate: { blocksMove: true, blocksBullets: true, low: false, hp: 80 },
  hay: { blocksMove: true, blocksBullets: true, low: true, hp: 70 },
  fence: { blocksMove: true, blocksBullets: true, low: true, hp: 50 },
  sandbags: { blocksMove: true, blocksBullets: true, low: true, hp: 0 },
  rock: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  tree: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  pine: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  water: { blocksMove: true, blocksBullets: false, low: false, hp: 0 },
  car: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  barrier: { blocksMove: true, blocksBullets: true, low: true, hp: 0 },
  cactus: { blocksMove: true, blocksBullets: true, low: false, hp: 40 },
  dumpster: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  snowwall: { blocksMove: true, blocksBullets: true, low: true, hp: 120 },
  cargo: { blocksMove: true, blocksBullets: true, low: false, hp: 260 },
  bush: { blocksMove: true, blocksBullets: true, low: true, hp: 45 },
  pool: { blocksMove: true, blocksBullets: false, low: false, hp: 0 },
  picket: { blocksMove: true, blocksBullets: true, low: true, hp: 40 },
  hedgehog: { blocksMove: true, blocksBullets: true, low: true, hp: 0 },
  /** barbed wire: you can't walk through it, but bullets fly straight through */
  wire: { blocksMove: true, blocksBullets: false, low: false, hp: 0 },
  concrete: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  seawall: { blocksMove: true, blocksBullets: true, low: true, hp: 0 },
  stake: { blocksMove: true, blocksBullets: true, low: false, hp: 30 },
  boat: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  stump: { blocksMove: true, blocksBullets: true, low: false, hp: 0 },
  well: { blocksMove: true, blocksBullets: true, low: true, hp: 0 },
};

/** Flat obstacles drawn as part of the ground (not depth-sorted with people). */
export const isFlat = (k: ObstacleKind) => k === 'water' || k === 'pool';

/** Obstacles are footprints on the ground; the renderer extrudes them upward. */
export interface Obstacle extends Rect {
  id: number;
  kind: ObstacleKind;
  hp: number;
  maxHp: number;
  /** look variant shared by all walls of one building (paint color) */
  tint?: number;
}

export type DecorKind =
  | 'floor'
  | 'flower'
  | 'tuft'
  | 'pebble'
  | 'crack'
  | 'drift'
  | 'road'
  | 'lane'
  | 'manhole'
  | 'sidewalk'
  | 'driveway'
  | 'grass'
  | 'bluff'
  | 'shingle'
  | 'wetsand'
  | 'surf'
  | 'crater'
  | 'trench'
  | 'mud'
  | 'path';

/** Purely visual ground detail. */
export interface Decor extends Rect {
  kind: DecorKind;
  variant: number;
}

export interface Level {
  area: number;
  biome: BiomeId;
  name: string;
  width: number;
  height: number;
  obstacles: Obstacle[];
  decor: Decor[];
  /** where players' feet start */
  playerSpawn: Vec;
}

/** One stage per biome; you pick it on the title screen. */
export const BIOME_BLURBS: Record<BiomeId, string> = {
  meadow: 'Barns, ponds, fences and hay. Plenty of room to run.',
  desert: 'Adobe houses, sandbag nests, rocks and cacti.',
  snow: 'Log cabins, a frozen pond, snow walls and pine forest.',
  suburb: 'Houses, driveways, hedges and backyard pools. Fight yard to yard.',
  beach: 'Hit the beach: hedgehogs, wire and craters under the bunkers.',
  trench: 'Muddy trench lines, wire and a shelled village between them.',
};

export function areaInfo(area: number): { biome: BiomeId; name: string } {
  const biome = BIOME_ORDER[area % BIOME_ORDER.length];
  return { biome, name: BIOME_NAMES[biome] };
}

export function emptyLevel(width = 1600, height = 1000): Level {
  return { area: 0, biome: 'meadow', name: 'Test', width, height, obstacles: [], decor: [], playerSpawn: { x: width / 2, y: height / 2 } };
}

// --- generation ---------------------------------------------------------------------------------

const WIDTH = 3600;
const HEIGHT = 2400;
/** structure counts were tuned for an 1800x1150 arena; scale them with the area */
const DENSITY = (WIDTH * HEIGHT) / (1800 * 1150);
/** keep this far from the arena edge free, so enemies can always spawn and walk around */
const EDGE = 70;

class Builder {
  obstacles: Obstacle[] = [];
  decor: Decor[] = [];
  /** occupied areas, already inflated by their clearance */
  private taken: Rect[] = [];
  private nextId = 1;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly rand: () => number,
    readonly safe: Rect,
  ) {
    this.taken.push(safe);
  }

  between = (a: number, b: number) => a + this.rand() * (b - a);
  int = (a: number, b: number) => Math.floor(this.between(a, b + 1));
  pick = <T>(xs: T[]): T => xs[Math.floor(this.rand() * xs.length)];

  reserve(r: Rect, clearance = 0) {
    this.taken.push({ x: r.x - clearance, y: r.y - clearance, w: r.w + clearance * 2, h: r.h + clearance * 2 });
  }

  /**
   * Find a random free spot for a w×h structure. Structures keep `clearance` px from each other
   * on every side, so there's always a walkable gap of at least 2×clearance between them.
   */
  place(w: number, h: number, clearance: number, build: (x: number, y: number) => void, tries = 60, region?: Rect): boolean {
    const x0 = Math.max(EDGE, region?.x ?? 0);
    const y0 = Math.max(EDGE, region?.y ?? 0);
    const x1 = Math.min(this.w - EDGE, region ? region.x + region.w : this.w) - w;
    const y1 = Math.min(this.h - EDGE, region ? region.y + region.h : this.h) - h;
    if (x1 < x0 || y1 < y0) return false;
    for (let i = 0; i < tries; i++) {
      const x = Math.round(this.between(x0, x1));
      const y = Math.round(this.between(y0, y1));
      const r = { x: x - clearance, y: y - clearance, w: w + clearance * 2, h: h + clearance * 2 };
      if (this.taken.some((t) => rectsOverlap(t, r))) continue;
      this.taken.push(r);
      build(x, y);
      return true;
    }
    return false;
  }

  add(kind: ObstacleKind, x: number, y: number, w: number, h: number) {
    const hp = OBSTACLE_PROPS[kind].hp;
    this.obstacles.push({ id: this.nextId++, kind, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), hp, maxHp: hp });
  }

  /** add, unless it lands in the spawn's safe area or off the playable map */
  put(kind: ObstacleKind, x: number, y: number, w: number, h: number) {
    if (x < EDGE || y < EDGE || x + w > this.w - EDGE || y + h > this.h - EDGE) return false;
    if (rectsOverlap({ x: x - 8, y: y - 8, w: w + 16, h: h + 16 }, this.safe)) return false;
    this.add(kind, x, y, w, h);
    return true;
  }

  /** is this rect clear of the safe area and the map edge (for whole structures) */
  fits(r: Rect, pad = 0) {
    if (r.x < EDGE || r.y < EDGE || r.x + r.w > this.w - EDGE || r.y + r.h > this.h - EDGE) return false;
    return !rectsOverlap({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }, this.safe);
  }

  deco(kind: DecorKind, x: number, y: number, w: number, h: number, variant = 0) {
    this.decor.push({ kind, x, y, w, h, variant });
  }

  // --- structures ---

  /** Hollow building with door gaps, so you can fight inside it. */
  building(x: number, y: number, w: number, h: number, doors: number, wall: ObstacleKind = 'wall') {
    const T = 12;
    const DOOR = 52;
    const first = this.obstacles.length;
    const tint = this.int(0, 99);
    this.deco('floor', x, y, w, h, this.int(0, 2));
    const sides = ['top', 'bottom', 'left', 'right'].sort(() => this.rand() - 0.5).slice(0, doors);
    const horiz = (yy: number, door: boolean) => {
      if (!door) return this.add(wall, x, yy, w, T);
      const d = this.between(T + 8, w - T - 8 - DOOR);
      this.add(wall, x, yy, d, T);
      this.add(wall, x + d + DOOR, yy, w - d - DOOR, T);
    };
    const vert = (xx: number, door: boolean) => {
      const top = y + T;
      const len = h - 2 * T;
      if (!door) return this.add(wall, xx, top, T, len);
      const d = this.between(8, len - 8 - DOOR);
      this.add(wall, xx, top, T, d);
      this.add(wall, xx, top + d + DOOR, T, len - d - DOOR);
    };
    horiz(y, sides.includes('top'));
    horiz(y + h - T, sides.includes('bottom'));
    vert(x, sides.includes('left'));
    vert(x + w - T, sides.includes('right'));
    for (let i = first; i < this.obstacles.length; i++) this.obstacles[i].tint = tint;
  }

  /** A shelled house: a building with chunks of its walls blown out. */
  ruin(x: number, y: number, w: number, h: number, wall: ObstacleKind = 'wall') {
    const before = this.obstacles.length;
    this.building(x, y, w, h, 1, wall);
    const parts = this.obstacles.splice(before);
    const after = this.obstacles.length;
    for (const o of parts) {
      if (this.rand() < 0.3) continue; // gone entirely
      const long = Math.max(o.w, o.h);
      if (long > 70 && this.rand() < 0.6) {
        // a breach in the middle
        const cut = this.between(0.3, 0.6);
        const gap = 44;
        if (o.w > o.h) {
          const a = Math.round(o.w * cut);
          this.add(wall, o.x, o.y, a, o.h);
          if (o.w - a - gap > 10) this.add(wall, o.x + a + gap, o.y, o.w - a - gap, o.h);
        } else {
          const a = Math.round(o.h * cut);
          this.add(wall, o.x, o.y, o.w, a);
          if (o.h - a - gap > 10) this.add(wall, o.x, o.y + a + gap, o.w, o.h - a - gap);
        }
      } else this.add(wall, o.x, o.y, o.w, o.h);
    }
    for (let i = after; i < this.obstacles.length; i++) this.obstacles[i].tint = parts[0]?.tint;
    // rubble
    for (let i = 0; i < 3; i++) this.deco('pebble', this.between(x, x + w - 6), this.between(y, y + h - 6), this.between(4, 8), this.between(3, 6));
  }

  crates(x: number, y: number, n: number) {
    const S = 26;
    for (let i = 0; i < n; i++) this.add('crate', x + (i % 2) * S, y + Math.floor(i / 2) * S, S, S);
  }

  /** U-shaped low wall (sandbags, snow wall…) open on one random side. */
  nest(x: number, y: number, kind: ObstacleKind) {
    const T = 14;
    const L = 96;
    const D = 56;
    const open = this.int(0, 3);
    if (open !== 0) this.add(kind, x, y, L, T);
    if (open !== 1) this.add(kind, x, y + D - T, L, T);
    if (open !== 2) this.add(kind, x, y + T, T, D - 2 * T);
    if (open !== 3) this.add(kind, x + L - T, y + T, T, D - 2 * T);
  }

  rocks(x: number, y: number) {
    const n = this.int(2, 3);
    for (let i = 0; i < n; i++) {
      const w = this.between(22, 40);
      const h = this.between(16, 30);
      this.add('rock', x + this.between(0, 70 - w), y + this.between(0, 46 - h), w, h);
    }
  }

  pond(x: number, y: number, w: number, h: number) {
    this.add('water', x + w * 0.1, y, w * 0.8, h);
    this.add('water', x, y + h * 0.2, w, h * 0.6);
    this.add('water', x + w * 0.05, y + h * 0.1, w * 0.9, h * 0.8);
  }

  line(kind: ObstacleKind, x: number, y: number, len: number, thick: number, vertical: boolean) {
    if (vertical) this.add(kind, x, y, thick, len);
    else this.add(kind, x, y, len, thick);
  }

  scatter(kind: DecorKind, n: number, minS: number, maxS: number, variants = 3) {
    for (let i = 0; i < n; i++) {
      const s = this.between(minS, maxS);
      this.deco(kind, this.between(0, this.w - s), this.between(0, this.h - s), s, kind === 'crack' ? 2 : s * this.between(0.6, 1), this.int(0, variants - 1));
    }
  }
}

/** Build the arena for an area. Same (area, seed) → same level, so a server can generate it too. */
export function generateLevel(area: number, seed: number): Level {
  const info = areaInfo(area);
  const rng = { seed: (seed ^ Math.imul(area + 1, 0x9e3779b1)) | 0 };
  const rand = () => nextRandom(rng);
  const spawn = { x: WIDTH / 2, y: HEIGHT / 2 };
  const safe = { x: spawn.x - 240, y: spawn.y - 170, w: 480, h: 340 };
  const b = new Builder(WIDTH, HEIGHT, rand, safe);
  const n = (k: number) => Math.round(k * DENSITY);

  switch (info.biome) {
    case 'meadow': {
      b.scatter('flower', n(140), 3, 4, 4);
      b.scatter('tuft', n(90), 6, 10);
      for (let i = 0; i < n(2); i++) b.place(220, 150, 30, (x, y) => b.building(x, y, b.int(180, 230), b.int(130, 160), 2, 'wall'));
      for (let i = 0; i < n(2); i++) b.place(170, 110, 26, (x, y) => b.pond(x, y, b.int(130, 170), b.int(80, 110)));
      for (let i = 0; i < n(5); i++) {
        const vertical = rand() < 0.4;
        const len = b.int(110, 190);
        b.place(vertical ? 6 : len, vertical ? len : 6, 26, (x, y) => b.line('fence', x, y, len, 6, vertical));
      }
      for (let i = 0; i < n(6); i++) b.place(70, 24, 22, (x, y) => {
        const k = b.int(1, 2);
        for (let j = 0; j < k; j++) b.add('hay', x + j * 36, y, 34, 22);
      });
      for (let i = 0; i < n(3); i++) b.place(52, 52, 22, (x, y) => b.crates(x, y, b.int(2, 4)));
      for (let i = 0; i < n(14); i++) b.place(14, 10, 26, (x, y) => b.add('tree', x, y, 14, 10));
      break;
    }
    case 'desert': {
      b.scatter('pebble', n(120), 2, 5);
      b.scatter('crack', n(60), 10, 40);
      for (let i = 0; i < n(4); i++) b.place(170, 130, 28, (x, y) => b.building(x, y, b.int(120, 170), b.int(100, 130), b.int(1, 2), 'wall'));
      for (let i = 0; i < n(7); i++) b.place(96, 56, 24, (x, y) => b.nest(x, y, 'sandbags'));
      for (let i = 0; i < n(9); i++) b.place(70, 46, 22, (x, y) => b.rocks(x, y));
      for (let i = 0; i < n(12); i++) b.place(12, 12, 22, (x, y) => b.add('cactus', x, y, 12, 12));
      for (let i = 0; i < n(4); i++) b.place(52, 52, 22, (x, y) => b.crates(x, y, b.int(2, 4)));
      break;
    }
    case 'snow': {
      b.scatter('drift', n(50), 30, 90);
      b.scatter('pebble', n(50), 2, 4);
      for (let i = 0; i < n(3); i++) b.place(180, 140, 30, (x, y) => b.building(x, y, b.int(140, 180), b.int(110, 140), 2, 'wall'));
      for (let i = 0; i < n(2); i++) b.place(200, 120, 28, (x, y) => b.pond(x, y, b.int(150, 200), b.int(90, 120)));
      for (let i = 0; i < n(6); i++) b.place(96, 56, 24, (x, y) => b.nest(x, y, 'snowwall'));
      for (let i = 0; i < n(7); i++) b.place(70, 46, 22, (x, y) => b.rocks(x, y));
      for (let i = 0; i < n(18); i++) b.place(14, 10, 24, (x, y) => b.add('pine', x, y, 14, 10));
      for (let i = 0; i < n(3); i++) b.place(52, 52, 22, (x, y) => b.crates(x, y, b.int(2, 4)));
      break;
    }
    case 'suburb':
      suburb(b, n);
      break;
    case 'beach':
      beach(b, n);
      break;
    case 'trench':
      trenches(b, n);
      break;
  }

  return {
    area,
    biome: info.biome,
    name: info.name,
    width: WIDTH,
    height: HEIGHT,
    obstacles: b.obstacles,
    decor: b.decor,
    playerSpawn: spawn,
  };
}

// --- Suburbia -----------------------------------------------------------------------------------

/**
 * A grid of quiet streets. Every block is split into lots facing the street: a house set back
 * behind a front lawn, a driveway (often with a car on it), bushes under the windows, and a fenced
 * backyard with maybe a pool. A few lots are left as little parks.
 */
function suburb(b: Builder, n: (k: number) => number) {
  const RW = 80;
  const SW = 12; // sidewalk
  const vx = [380, 1250, 2310, 3180];
  const hy = [260, 1160, 2060];
  const roads: Rect[] = [...hy.map((y) => ({ x: 0, y, w: WIDTH, h: RW })), ...vx.map((x) => ({ x, y: 0, w: RW, h: HEIGHT }))];
  for (const r of roads) {
    if (r.w > r.h) {
      b.deco('sidewalk', r.x, r.y - SW, r.w, SW);
      b.deco('sidewalk', r.x, r.y + r.h, r.w, SW);
    } else {
      b.deco('sidewalk', r.x - SW, r.y, SW, r.h);
      b.deco('sidewalk', r.x + r.w, r.y, SW, r.h);
    }
  }
  for (const r of roads) b.deco('road', r.x, r.y, r.w, r.h, 1);
  // dashed white center lines, broken at the crossings
  for (const r of roads) {
    const horizontal = r.w > r.h;
    for (let t = 30; t < (horizontal ? r.w : r.h) - 40; t += 70) {
      const x = horizontal ? r.x + t : r.x + r.w / 2 - 1;
      const y = horizontal ? r.y + r.h / 2 - 1 : r.y + t;
      const dash = { x, y, w: horizontal ? 30 : 3, h: horizontal ? 3 : 30 };
      if (roads.some((o) => o !== r && rectsOverlap(o, dash))) continue;
      b.deco('lane', dash.x, dash.y, dash.w, dash.h, 1);
    }
  }
  b.scatter('flower', n(50), 3, 4, 4);
  b.scatter('tuft', n(40), 5, 8);

  // the blocks between the streets
  const xs = [EDGE, ...vx.flatMap((x) => [x - SW, x + RW + SW]), WIDTH - EDGE];
  const ys = [EDGE, ...hy.flatMap((y) => [y - SW, y + RW + SW]), HEIGHT - EDGE];
  for (let j = 0; j < ys.length; j += 2) {
    const y0 = ys[j];
    const y1 = ys[j + 1];
    const depth = y1 - y0;
    for (let i = 0; i < xs.length; i += 2) {
      const x0 = xs[i];
      const x1 = xs[i + 1];
      const lots = Math.max(1, Math.floor((x1 - x0) / 240));
      const lw = (x1 - x0) / lots;
      for (let k = 0; k < lots; k++) {
        const lx = x0 + k * lw;
        if (depth >= 600) {
          // two rows, back to back: the top row faces the street above, the bottom one the street below
          lot(b, lx, y0, lw, depth / 2, 'top', true);
          lot(b, lx, y0 + depth / 2, lw, depth / 2, 'bottom', false);
        } else lot(b, lx, y0, lw, depth, j === 0 ? 'bottom' : 'top', false);
      }
    }
  }

  // a few cars parked at the curb
  for (let i = 0; i < n(5); i++) {
    const r = b.pick(roads);
    const horizontal = r.w > r.h;
    const [cw, ch] = horizontal ? [64, 30] : [30, 64];
    for (let t = 0; t < 20; t++) {
      const x = horizontal ? b.between(EDGE, WIDTH - EDGE - cw) : r.x + b.pick([6, r.w - cw - 6]);
      const y = horizontal ? r.y + b.pick([6, r.h - ch - 6]) : b.between(EDGE, HEIGHT - EDGE - ch);
      const area = { x: x - 40, y: y - 40, w: cw + 80, h: ch + 80 };
      if (b.obstacles.some((o) => o.kind === 'car' && rectsOverlap(o, area))) continue;
      if (roads.some((o) => o !== r && rectsOverlap(o, { x: x - 10, y: y - 10, w: cw + 20, h: ch + 20 }))) continue; // not in a crossing
      if (b.put('car', x, y, cw, ch)) break;
    }
  }
}

/**
 * One lot, `d` deep from its street side (`front`). Coordinates inside are measured from the
 * street (ly) and from the lot's left edge (lx), then flipped for lots facing down.
 */
function lot(b: Builder, x: number, y: number, w: number, d: number, front: 'top' | 'bottom', backFence: boolean) {
  const at = (lx: number, ly: number, rw: number, rh: number): Rect => ({ x: x + lx, y: front === 'top' ? y + ly : y + d - ly - rh, w: rw, h: rh });
  const put = (kind: ObstacleKind, r: Rect) => b.put(kind, r.x, r.y, r.w, r.h);

  const M = 16;
  const DW = 40;
  const hw = Math.min(w - (M * 3 + DW), b.int(120, 165));
  const hd = Math.min(Math.round(d * 0.42), b.int(90, 120));
  const setback = Math.min(b.int(50, 70), Math.round(d * 0.22));
  const driveLeft = b.rand() < 0.5;
  const houseX = driveLeft ? M * 2 + DW : M;
  const driveX = driveLeft ? M : M * 2 + hw;
  const house = at(houseX, setback, hw, hd);
  // lots by the spawn (and a few others) are little parks
  const whole = at(0, 0, w, d);
  if (b.rand() < 0.12 || w < 150 || !b.fits(house, 10) || !b.fits(whole, -40)) {
    // a little park: trees and a hedge
    for (let i = 0; i < b.int(1, 3); i++) put('tree', at(b.between(30, w - 44), b.between(40, d - 40), 14, 10));
    if (b.rand() < 0.5) for (let i = 0; i < 3; i++) put('bush', at(30 + i * 30, d - 40, 20, 14));
    return;
  }
  b.building(house.x, house.y, house.w, house.h, 2, 'wall');

  // driveway from the street (across the sidewalk) up to the side of the house, maybe a car on it
  const drive = at(driveX, -12, DW, setback + hd * 0.7 + 12);
  b.deco('driveway', drive.x, drive.y, drive.w, drive.h);
  if (b.rand() < 0.6) put('car', at(driveX + 5, b.int(6, 16), 30, 60));

  // bushes under the front windows
  const nb = b.int(1, 3);
  for (let i = 0; i < nb; i++) {
    const bx = houseX + 8 + (i * (hw - 30)) / Math.max(1, nb - 1 || 1);
    if (nb === 1 || b.rand() < 0.85) put('bush', at(bx, setback - 22, 20, 14));
  }

  // the backyard
  const backY = setback + hd + 18;
  const by = d - 14 - backY;
  if (by >= 70) {
    const roll = b.rand();
    if (roll < 0.4) {
      const pw = Math.min(w - 50, b.int(70, 100));
      const ph = Math.min(by - 26, b.int(42, 56));
      put('pool', at(b.between(24, w - pw - 24), backY + b.between(10, by - ph - 12), pw, ph));
    } else if (roll < 0.7) put('tree', at(b.between(24, w - 40), backY + b.between(20, by - 20), 14, 10));
    else for (let i = 0; i < b.int(2, 3); i++) put('bush', at(24 + i * 34, backY + by - 30, 20, 14));
  }

  // fences: along the back of the lot (with a gate), and down one side of the backyard
  const kind: ObstacleKind = b.rand() < 0.4 ? 'picket' : 'fence';
  if (backFence) {
    const gate = b.between(20, w - 72);
    put(kind, at(0, d - 6, gate, 6));
    put(kind, at(gate + 54, d - 6, w - gate - 54, 6));
  }
  if (b.rand() < 0.6) put(kind, at(0, backY + 40, 6, d - 6 - backY - 40));
}

// --- Storm Beach --------------------------------------------------------------------------------

/**
 * A landing beach: the sea along the bottom with landing craft run up on the sand, a wide beach
 * covered in steel hedgehogs, stakes, wire and shell craters, then a sea wall with gaps and a
 * grassy bluff with concrete bunkers on top.
 */
function beach(b: Builder, n: (k: number) => number) {
  const BLUFF = 600;
  const WALL = 660;
  const SHORE = 1960;
  const SEA = 2100;
  b.deco('grass', 0, 0, WIDTH, BLUFF);
  b.deco('bluff', 0, BLUFF - 30, WIDTH, WALL - BLUFF + 30);
  b.deco('shingle', 0, WALL + 16, WIDTH, 56);
  b.deco('wetsand', 0, SHORE, WIDTH, SEA - SHORE);
  b.add('water', 0, SEA, WIDTH, HEIGHT - SEA);
  b.deco('surf', 0, SEA - 8, WIDTH, 12);
  b.reserve({ x: 0, y: SEA - 40, w: WIDTH, h: HEIGHT });
  b.reserve({ x: 0, y: WALL - 20, w: WIDTH, h: 60 });

  // the sea wall, broken up by gaps to run through
  for (let x = EDGE; x < WIDTH - EDGE - 60; ) {
    const len = Math.min(b.int(220, 380), WIDTH - EDGE - x);
    b.put('seawall', x, WALL, len, 16);
    x += len + b.int(70, 110);
  }
  // wire along the lip of the bluff
  for (let x = EDGE + b.int(0, 80); x < WIDTH - EDGE - 90; x += b.int(160, 260)) b.put('wire', x, BLUFF - 40, b.int(70, 110), 10);

  // up top: bunkers, sandbag nests, rocks, a few trees
  const top = { x: 0, y: 0, w: WIDTH, h: BLUFF - 60 };
  for (let i = 0; i < n(2); i++) b.place(150, 100, 34, (x, y) => b.building(x, y, b.int(120, 150), b.int(80, 100), 2, 'concrete'), 60, top);
  for (let i = 0; i < n(3); i++) b.place(96, 56, 24, (x, y) => b.nest(x, y, 'sandbags'), 60, top);
  for (let i = 0; i < n(3); i++) b.place(70, 46, 22, (x, y) => b.rocks(x, y), 60, top);
  for (let i = 0; i < n(4); i++) b.place(14, 10, 26, (x, y) => b.add('tree', x, y, 14, 10), 60, top);
  for (let i = 0; i < n(18); i++) b.deco('tuft', b.between(0, WIDTH), b.between(0, BLUFF - 40), 7, 7);

  // the beach itself
  const sand = { x: 0, y: WALL + 90, w: WIDTH, h: SHORE + 40 - WALL - 90 };
  for (let i = 0; i < n(30); i++) {
    const s = b.between(26, 60);
    b.deco('crater', b.between(0, WIDTH - s), b.between(sand.y, SHORE - s * 0.6), s, s * 0.6);
  }
  b.scatter('pebble', n(40), 2, 4);
  for (let i = 0; i < n(36); i++) b.place(22, 22, 30, (x, y) => b.add('hedgehog', x, y, 22, 22), 60, sand);
  const low = { x: 0, y: SHORE - 320, w: WIDTH, h: 380 };
  for (let i = 0; i < n(18); i++) b.place(8, 8, 24, (x, y) => b.add('stake', x, y, 8, 8), 60, low);
  for (let i = 0; i < n(8); i++) b.place(80, 10, 34, (x, y) => b.add('wire', x, y, b.int(60, 90), 10), 60, sand);
  for (let i = 0; i < n(2); i++) b.place(96, 56, 30, (x, y) => b.nest(x, y, 'sandbags'), 60, sand);

  // landing craft, run aground at the waterline
  const boats = n(2) + 1;
  for (let i = 0; i < boats; i++) {
    const x = Math.round(((i + 0.5) / boats) * WIDTH + b.between(-120, 120));
    b.put('boat', x, SEA - 64, 60, 110);
  }
}

// --- The Eastern Line ---------------------------------------------------------------------------

/**
 * Two zigzag trench lines across a muddy field, sandbagged on both sides and fronted by wire, with
 * a shelled village between them: plaster cottages (some half-ruined), a church, a well, fences,
 * hay and an orchard. Shattered stumps and craters litter no-man's land.
 */
function trenches(b: Builder, n: (k: number) => number) {
  b.scatter('mud', n(36), 40, 120, 3);
  b.scatter('tuft', n(70), 5, 9);
  for (let i = 0; i < n(26); i++) {
    const s = b.between(24, 56);
    b.deco('crater', b.between(0, WIDTH - s), b.between(0, HEIGHT - s), s, s * 0.6);
  }

  const lines = [b.int(500, 600), b.int(1760, 1860)];
  lines.forEach((y0, li) => trenchLine(b, y0, li === 0 ? -1 : 1));

  // dirt roads through the village
  const cy = HEIGHT / 2;
  b.deco('path', 0, cy - 30, WIDTH, 56);
  b.deco('path', WIDTH / 2 - 26, lines[0] + 140, 52, lines[1] - lines[0] - 160);
  const village = { x: 0, y: lines[0] + 160, w: WIDTH, h: lines[1] - lines[0] - 260 };
  b.reserve({ x: 0, y: cy - 34, w: WIDTH, h: 64 });

  b.place(230, 160, 40, (x, y) => b.building(x, y, 220, 150, 2, 'wall'), 80, village); // the church
  for (let i = 0; i < n(5); i++)
    b.place(160, 120, 30, (x, y) => {
      const w = b.int(120, 160);
      const h = b.int(90, 120);
      if (b.rand() < 0.5) b.ruin(x, y, w, h);
      else b.building(x, y, w, h, 2, 'wall');
    }, 60, village);
  for (let i = 0; i < 2; i++) b.place(26, 26, 40, (x, y) => b.add('well', x, y, 26, 26), 60, village);
  for (let i = 0; i < n(4); i++) {
    const vertical = b.rand() < 0.4;
    const len = b.int(100, 170);
    b.place(vertical ? 6 : len, vertical ? len : 6, 26, (x, y) => b.line('fence', x, y, len, 6, vertical), 60, village);
  }
  for (let i = 0; i < n(3); i++) b.place(70, 24, 22, (x, y) => {
    for (let j = 0; j < b.int(1, 2); j++) b.add('hay', x + j * 36, y, 34, 22);
  }, 60, village);
  for (let i = 0; i < n(8); i++) b.place(14, 10, 26, (x, y) => b.add('tree', x, y, 14, 10), 60, village);
  for (let i = 0; i < n(2); i++) b.place(52, 52, 22, (x, y) => b.crates(x, y, b.int(2, 4)), 60, village);

  // no-man's land, beyond each line
  for (const zone of [{ x: 0, y: 0, w: WIDTH, h: lines[0] - 130 }, { x: 0, y: lines[1] + 230, w: WIDTH, h: HEIGHT - lines[1] - 230 }]) {
    for (let i = 0; i < n(6); i++) b.place(12, 10, 26, (x, y) => b.add('stump', x, y, 12, 10), 60, zone);
    for (let i = 0; i < n(4); i++) b.place(22, 22, 30, (x, y) => b.add('hedgehog', x, y, 22, 22), 60, zone);
    for (let i = 0; i < n(2); i++) b.place(70, 46, 22, (x, y) => b.rocks(x, y), 60, zone);
  }
  for (let i = 0; i < n(4); i++) b.place(12, 10, 26, (x, y) => b.add('stump', x, y, 12, 10), 60, village);
}

/** A zigzag trench at about y0: a sunken mud channel with sandbags both sides and wire out front. */
function trenchLine(b: Builder, y0: number, facing: -1 | 1) {
  const TW = 44;
  const JOG = 70;
  let x = EDGE + 10;
  let k = 0;
  while (x < WIDTH - EDGE - 60) {
    const len = Math.min(b.int(240, 340), WIDTH - EDGE - 10 - x);
    const sy = y0 + (k % 2) * JOG;
    b.deco('trench', x, sy, len, TW);
    if (x + len < WIDTH - EDGE - 60) b.deco('trench', x + len - TW, y0, TW, JOG + TW); // connector to the next stretch
    // sandbag parapets, stopping short of the corners, each with a gap now and then
    for (const py of [sy - 12, sy + TW]) {
      const a = x + TW;
      const len2 = len - TW * 2;
      if (len2 < 30) continue;
      if (b.rand() < 0.5) {
        const g = b.between(20, len2 - 70);
        b.put('sandbags', a, py, g, 12);
        b.put('sandbags', a + g + 50, py, len2 - g - 50, 12);
      } else b.put('sandbags', a, py, len2, 12);
    }
    x += len;
    k++;
  }
  b.reserve({ x: 0, y: y0 - 40, w: WIDTH, h: JOG + TW + 80 });
  // wire out in front
  const wy = facing < 0 ? y0 - 100 : y0 + JOG + TW + 80;
  for (let wx = EDGE + b.int(0, 100); wx < WIDTH - EDGE - 100; wx += b.int(150, 240)) b.put('wire', wx, wy, b.int(70, 110), 10);
  b.reserve({ x: 0, y: wy - 30, w: WIDTH, h: 70 });
}
