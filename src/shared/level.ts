import { nextRandom, rectsOverlap, type Rect, type Vec } from './math';

export type BiomeId = 'meadow' | 'desert' | 'snow' | 'city';
export const BIOME_ORDER: BiomeId[] = ['meadow', 'desert', 'snow', 'city'];
const BIOME_NAMES: Record<BiomeId, string> = {
  meadow: 'Green Meadow',
  desert: 'Dust Bowl',
  snow: 'Frostbite Pass',
  city: 'Downtown',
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
  | 'cargo';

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
};

/** Obstacles are footprints on the ground; the renderer extrudes them upward. */
export interface Obstacle extends Rect {
  id: number;
  kind: ObstacleKind;
  hp: number;
  maxHp: number;
}

export type DecorKind = 'floor' | 'flower' | 'tuft' | 'pebble' | 'crack' | 'drift' | 'road' | 'lane' | 'manhole';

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
  city: 'Roads, parked cars, concrete blocks and barriers. Tight corners.',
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
    safe: Rect,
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
  place(w: number, h: number, clearance: number, build: (x: number, y: number) => void, tries = 60): boolean {
    for (let i = 0; i < tries; i++) {
      const x = Math.round(this.between(EDGE, this.w - EDGE - w));
      const y = Math.round(this.between(EDGE, this.h - EDGE - h));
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

  deco(kind: DecorKind, x: number, y: number, w: number, h: number, variant = 0) {
    this.decor.push({ kind, x, y, w, h, variant });
  }

  // --- structures ---

  /** Hollow building with door gaps, so you can fight inside it. */
  building(x: number, y: number, w: number, h: number, doors: number, wall: ObstacleKind = 'wall') {
    const T = 12;
    const DOOR = 52;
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
    case 'city': {
      // roads first; buildings stay off them, cars park on them
      const roads: Rect[] = [];
      const hy = [b.int(260, 460), b.int(HEIGHT - 460, HEIGHT - 260)];
      for (const y of hy) roads.push({ x: 0, y, w: WIDTH, h: 90 });
      for (const x of [b.int(480, 760), b.int(WIDTH / 2 - 760, WIDTH / 2 - 480), b.int(WIDTH - 760, WIDTH - 480)]) roads.push({ x, y: 0, w: 90, h: HEIGHT });
      roads.push({ x: 0, y: b.int(HEIGHT / 2 + 320, HEIGHT / 2 + 480), w: WIDTH, h: 90 });
      for (const r of roads) {
        b.deco('road', r.x, r.y, r.w, r.h);
        const horizontal = r.w > r.h;
        for (let t = 20; t < (horizontal ? r.w : r.h) - 30; t += 60) {
          if (horizontal) b.deco('lane', r.x + t, r.y + r.h / 2 - 2, 30, 4);
          else b.deco('lane', r.x + r.w / 2 - 2, r.y + t, 4, 30);
        }
      }
      b.scatter('crack', n(50), 10, 40);
      b.scatter('manhole', n(8), 14, 14, 1);
      // cars on the roads
      for (let i = 0; i < n(9); i++) {
        const r = b.pick(roads);
        const horizontal = r.w > r.h;
        const [cw, ch] = horizontal ? [72, 32] : [32, 72];
        for (let tries = 0; tries < 20; tries++) {
          const x = horizontal ? b.between(EDGE, WIDTH - EDGE - cw) : r.x + b.pick([8, r.w - cw - 8]);
          const y = horizontal ? r.y + b.pick([8, r.h - ch - 8]) : b.between(EDGE, HEIGHT - EDGE - ch);
          if (rectsOverlap({ x, y, w: cw, h: ch }, safe)) continue;
          if (b.obstacles.some((o) => rectsOverlap(o, { x: x - 30, y: y - 30, w: cw + 60, h: ch + 60 }))) continue;
          b.add('car', x, y, cw, ch);
          break;
        }
      }
      for (const r of roads) b.reserve(r, 6);
      for (let i = 0; i < n(6); i++) b.place(220, 170, 24, (x, y) => b.building(x, y, b.int(160, 220), b.int(120, 170), 2, 'wall'));
      for (let i = 0; i < n(8); i++) {
        const vertical = rand() < 0.5;
        b.place(vertical ? 14 : 64, vertical ? 64 : 14, 24, (x, y) => b.line('barrier', x, y, 64, 14, vertical));
      }
      for (let i = 0; i < n(4); i++) b.place(48, 26, 22, (x, y) => b.add('dumpster', x, y, 48, 26));
      for (let i = 0; i < n(5); i++) b.place(52, 52, 22, (x, y) => b.crates(x, y, b.int(2, 4)));
      break;
    }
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
