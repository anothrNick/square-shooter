import type { BiomeId, Decor, Level, Obstacle, ObstacleKind } from '../../shared/level';
import type { Rect } from '../../shared/math';
import type { Human } from '../../shared/types';
import { tone } from './human';
import { cacheWorld, drawCached, type CachedSprite } from './pixel';

interface Palette {
  ground: string;
  checker: string;
  floor: string;
  floorLine: string;
  wall: [string, string];
  rock: [string, string];
  water: [string, string];
  pebble: string;
  tuft: string;
  canopy: [string, string];
  /** houses get one of these wall colors each (siding, plaster…) instead of `wall` */
  walls?: [string, string][];
}

const PALETTES: Record<BiomeId, Palette> = {
  meadow: {
    ground: '#88DC70',
    checker: 'rgba(0,0,0,.04)',
    floor: '#a7825a',
    floorLine: 'rgba(0,0,0,.12)',
    wall: ['#a3533a', '#6e3322'],
    rock: ['#9aa39a', '#6d756d'],
    water: ['#4a90c8', '#86bde3'],
    pebble: '#6f9e5c',
    tuft: '#5fae4b',
    canopy: ['#3f8f33', '#2f7326'],
  },
  desert: {
    ground: '#e6cc8f',
    checker: 'rgba(140,90,20,.05)',
    floor: '#c79c63',
    floorLine: 'rgba(90,50,10,.15)',
    wall: ['#d7a676', '#a8774a'],
    rock: ['#b3a597', '#857668'],
    water: ['#4a90c8', '#86bde3'],
    pebble: '#b39466',
    tuft: '#b8a35e',
    canopy: ['#5f8f3a', '#4a7a2c'],
  },
  snow: {
    ground: '#e8eef3',
    checker: 'rgba(60,90,130,.04)',
    floor: '#8d6c4c',
    floorLine: 'rgba(0,0,0,.15)',
    wall: ['#7a5233', '#4f331e'],
    rock: ['#a7b6c4', '#738392'],
    water: ['#b5d9ee', '#e5f4fc'],
    pebble: '#9aa8b5',
    tuft: '#cdd8e0',
    canopy: ['#2f6b4a', '#245639'],
  },
  suburb: {
    ground: '#7fcf62',
    checker: 'rgba(0,0,0,.035)',
    floor: '#b48a5e',
    floorLine: 'rgba(0,0,0,.12)',
    wall: ['#e9e4d8', '#b9b2a2'],
    walls: [
      ['#e9e4d8', '#b9b2a2'],
      ['#a9c4dc', '#7a96ae'],
      ['#e8d79a', '#b8a76a'],
      ['#c98f7a', '#99604c'],
      ['#b8c9a3', '#889a74'],
      ['#d8d8d8', '#a5a5a5'],
    ],
    rock: ['#9aa39a', '#6d756d'],
    water: ['#4a90c8', '#86bde3'],
    pebble: '#6f9e5c',
    tuft: '#5fae4b',
    canopy: ['#3f8f33', '#2f7326'],
  },
  beach: {
    ground: '#e3cf9a',
    checker: 'rgba(120,90,30,.045)',
    floor: '#8f8a7e',
    floorLine: 'rgba(0,0,0,.14)',
    wall: ['#a9a69b', '#77746a'],
    rock: ['#a59d8f', '#7a7266'],
    water: ['#3d7ea6', '#5f9fc4'],
    pebble: '#b8a678',
    tuft: '#6d8f45',
    canopy: ['#4f7a35', '#3d6328'],
  },
  trench: {
    ground: '#8b8a5c',
    checker: 'rgba(40,30,10,.05)',
    floor: '#7a5e40',
    floorLine: 'rgba(0,0,0,.16)',
    wall: ['#ddd2b8', '#ab9f84'],
    walls: [
      ['#ddd2b8', '#ab9f84'],
      ['#e6dfcf', '#b3ab98'],
      ['#cfc0a0', '#9d8f70'],
    ],
    rock: ['#8f8b7e', '#68645a'],
    water: ['#5a7a7a', '#7d9b98'],
    pebble: '#6f6a4c',
    tuft: '#6f7a3e',
    canopy: ['#b07a2e', '#8c5a1e'],
  },
};

export const palette = (b: BiomeId) => PALETTES[b];

const CAR_COLORS = ['#c0392b', '#2e6fb3', '#e0b030', '#e8e8e8', '#2b2b2b', '#3a8a4f'];

interface Style {
  top: string;
  side: string;
  height: number;
}

export function styleOf(o: Pick<Obstacle, 'kind' | 'w' | 'h' | 'id' | 'tint'>, biome: BiomeId): Style {
  const p = PALETTES[biome];
  switch (o.kind) {
    case 'wall': {
      const [top, side] = p.walls ? p.walls[(o.tint ?? o.id) % p.walls.length] : p.wall;
      return { top, side, height: 40 };
    }
    case 'crate':
      return { top: '#c49255', side: '#8e622f', height: 24 };
    case 'hay':
      return { top: '#ecce5f', side: '#c9a53a', height: 16 };
    case 'fence':
      return { top: '#b98a4e', side: '#7d5428', height: 14 };
    case 'sandbags':
      return { top: '#cdb98e', side: '#a8956c', height: 14 };
    case 'rock':
      return { top: p.rock[0], side: p.rock[1], height: Math.round(10 + Math.min(o.w, o.h) * 0.5) };
    case 'tree':
    case 'pine':
      return { top: '#6b4a2b', side: '#4f361f', height: 16 };
    case 'water':
      return { top: p.water[0], side: p.water[1], height: 0 };
    case 'car':
      return { top: CAR_COLORS[o.id % CAR_COLORS.length], side: '#00000055', height: 16 };
    case 'barrier':
      return { top: '#d2d2d2', side: '#a3a3a3', height: 16 };
    case 'cactus':
      return { top: '#5a9a44', side: '#3e7330', height: 30 };
    case 'dumpster':
      return { top: '#2f7040', side: '#1f4a2a', height: 24 };
    case 'snowwall':
      return { top: '#fbfdff', side: '#cbd9e4', height: 16 };
    case 'cargo':
      return { top: '#5a6b3e', side: '#3d4a2a', height: 30 };
    case 'bush':
      return { top: '#4f9a3c', side: '#3a7a2c', height: 14 };
    case 'pool':
      return { top: '#5fc8e8', side: '#e9eef0', height: 0 };
    case 'picket':
      return { top: '#f4f4f0', side: '#c9c9c0', height: 14 };
    case 'hedgehog':
      return { top: '#5b5d60', side: '#3c3e41', height: 18 };
    case 'wire':
      return { top: '#8a8d90', side: '#5c5f62', height: 12 };
    case 'concrete':
      return { top: '#a9a69b', side: '#77746a', height: 34 };
    case 'seawall':
      return { top: '#b9b5a8', side: '#88857a', height: 18 };
    case 'stake':
      return { top: '#7a5a36', side: '#56401f', height: 26 };
    case 'boat':
      return { top: '#6b7a5e', side: '#4a5640', height: 24 };
    case 'stump':
      return { top: '#5e4630', side: '#3f2e1e', height: 20 };
    case 'well':
      return { top: '#9a948a', side: '#6e685e', height: 14 };
  }
}

/** Color used for dust/debris when something hits or breaks this kind of obstacle. */
export function debrisColor(kind: ObstacleKind, biome: BiomeId): string {
  if (kind === 'water') return PALETTES[biome].water[1];
  if (kind === 'car') return '#555';
  return styleOf({ kind, w: 20, h: 20, id: 0 }, biome).top;
}

// --- ground -------------------------------------------------------------------------------------

function inView(r: Rect, view: Rect, pad = 60) {
  return r.x + r.w > view.x - pad && r.x < view.x + view.w + pad && r.y + r.h > view.y - pad && r.y < view.y + view.h + pad;
}

export function drawGround(ctx: CanvasRenderingContext2D, level: Level, view: Rect) {
  const p = PALETTES[level.biome];
  ctx.fillStyle = p.ground;
  ctx.fillRect(0, 0, level.width, level.height);
  ctx.fillStyle = p.checker;
  const S = 80;
  const x0 = Math.max(0, Math.floor(view.x / S) * S);
  const y0 = Math.max(0, Math.floor(view.y / S) * S);
  for (let x = x0; x < Math.min(level.width, view.x + view.w + S); x += S)
    for (let y = y0; y < Math.min(level.height, view.y + view.h + S); y += S) if ((x / S + y / S) % 2 === 0) ctx.fillRect(x, y, S, S);

  for (const d of level.decor) if (inView(d, view)) drawDecor(ctx, d, level.biome);
  for (const o of level.obstacles) if (o.kind === 'pool' && inView(o, view)) drawPool(ctx, o);
  for (const o of level.obstacles) if (o.kind === 'water' && inView(o, view)) drawWater(ctx, o, p);
  // second pass so overlapping water rects read as one pond
  for (const o of level.obstacles)
    if (o.kind === 'water' && inView(o, view)) {
      ctx.fillStyle = p.water[0];
      ctx.fillRect(o.x + 3, o.y + 3, o.w - 6, o.h - 6);
    }
  for (const o of level.obstacles)
    if (o.kind === 'water' && inView(o, view)) {
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.fillRect(o.x + o.w * 0.3, o.y + o.h * 0.35, 10, 2);
      ctx.fillRect(o.x + o.w * 0.6, o.y + o.h * 0.6, 7, 2);
    }
}

/** Backyard pool: a pale deck around clear blue water with a lane line and a glint. */
function drawPool(ctx: CanvasRenderingContext2D, o: Obstacle) {
  ctx.fillStyle = '#e9e6dc';
  ctx.fillRect(o.x - 8, o.y - 8, o.w + 16, o.h + 16);
  ctx.fillStyle = 'rgba(0,0,0,.08)';
  ctx.fillRect(o.x - 8, o.y + o.h + 6, o.w + 16, 2);
  ctx.fillStyle = '#2f8fb5';
  ctx.fillRect(o.x, o.y, o.w, o.h);
  ctx.fillStyle = '#5fc8e8';
  ctx.fillRect(o.x + 3, o.y + 5, o.w - 6, o.h - 8);
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  ctx.fillRect(o.x + o.w * 0.2, o.y + o.h * 0.3, 12, 2);
  ctx.fillRect(o.x + o.w * 0.6, o.y + o.h * 0.65, 8, 2);
  // a ladder
  ctx.fillStyle = '#cfd6da';
  ctx.fillRect(o.x + o.w - 12, o.y - 6, 2, 10);
  ctx.fillRect(o.x + o.w - 6, o.y - 6, 2, 10);
}

function drawWater(ctx: CanvasRenderingContext2D, o: Obstacle, p: Palette) {
  ctx.fillStyle = p.water[1];
  ctx.fillRect(o.x, o.y, o.w, o.h);
}

function drawDecor(ctx: CanvasRenderingContext2D, d: Decor, biome: BiomeId) {
  const p = PALETTES[biome];
  switch (d.kind) {
    case 'floor': {
      ctx.fillStyle = p.floor;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = p.floorLine;
      const tiles = biome === 'desert' || biome === 'beach';
      if (tiles) {
        for (let x = d.x + 24; x < d.x + d.w; x += 24) ctx.fillRect(x, d.y, 1, d.h);
        for (let y = d.y + 24; y < d.y + d.h; y += 24) ctx.fillRect(d.x, y, d.w, 1);
      } else {
        for (let y = d.y + 10; y < d.y + d.h; y += 10) ctx.fillRect(d.x, y, d.w, 1);
      }
      break;
    }
    case 'flower':
      ctx.fillStyle = ['#ffffff', '#ffd54a', '#e57373', '#ba68c8'][d.variant % 4];
      ctx.fillRect(d.x, d.y, 3, 3);
      break;
    case 'tuft':
      ctx.fillStyle = p.tuft;
      ctx.fillRect(d.x, d.y + d.h / 2, d.w, 2);
      ctx.fillRect(d.x + d.w / 3, d.y, 2, d.h / 2 + 2);
      break;
    case 'pebble':
      ctx.fillStyle = p.pebble;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      break;
    case 'crack':
      ctx.fillStyle = 'rgba(0,0,0,.12)';
      ctx.fillRect(d.x, d.y, d.w, 1);
      ctx.fillRect(d.x + d.w * 0.6, d.y, 1, 6);
      break;
    case 'drift':
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.fillRect(d.x, d.y, d.w, d.h * 0.4);
      break;
    case 'road':
      ctx.fillStyle = d.variant === 1 ? '#5a5d61' : '#4b4e52';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      if (d.variant !== 1) {
        ctx.fillStyle = '#b5b8bc';
        if (d.w > d.h) {
          ctx.fillRect(d.x, d.y - 4, d.w, 4);
          ctx.fillRect(d.x, d.y + d.h, d.w, 4);
        } else {
          ctx.fillRect(d.x - 4, d.y, 4, d.h);
          ctx.fillRect(d.x + d.w, d.y, 4, d.h);
        }
      }
      break;
    case 'lane':
      ctx.fillStyle = d.variant === 1 ? 'rgba(240,240,235,.8)' : '#e3cf62';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      break;
    case 'sidewalk':
      ctx.fillStyle = '#c9c6bd';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(0,0,0,.1)';
      if (d.w > d.h) for (let x = d.x + 24; x < d.x + d.w; x += 24) ctx.fillRect(x, d.y, 1, d.h);
      else for (let y = d.y + 24; y < d.y + d.h; y += 24) ctx.fillRect(d.x, y, d.w, 1);
      break;
    case 'driveway':
      ctx.fillStyle = '#b3b0a8';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(0,0,0,.08)';
      ctx.fillRect(d.x + 6, d.y + 4, 2, d.h - 8);
      ctx.fillRect(d.x + d.w - 8, d.y + 4, 2, d.h - 8);
      break;
    case 'grass': {
      ctx.fillStyle = '#86b65a';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(0,0,0,.035)';
      for (let x = d.x; x < d.x + d.w; x += 160) ctx.fillRect(x, d.y, 80, d.h);
      break;
    }
    case 'bluff': {
      // the grass breaks up into a sandy slope down to the sea wall
      ctx.fillStyle = '#b9ad7a';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#86b65a';
      for (let x = d.x; x < d.x + d.w; x += 20) ctx.fillRect(x, d.y, 20, 8 + ((x * 7) % 13));
      ctx.fillStyle = 'rgba(0,0,0,.08)';
      for (let x = d.x + 6; x < d.x + d.w; x += 34) ctx.fillRect(x, d.y + 20 + ((x * 3) % 17), 10, 2);
      break;
    }
    case 'shingle':
      ctx.fillStyle = '#c9b88a';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(90,80,60,.35)';
      for (let x = d.x + 3; x < d.x + d.w; x += 9) ctx.fillRect(x, d.y + ((x * 13) % (d.h - 4)), 3, 2);
      break;
    case 'wetsand': {
      const g = ctx.createLinearGradient(0, d.y, 0, d.y + d.h);
      g.addColorStop(0, 'rgba(150,120,70,0)');
      g.addColorStop(1, 'rgba(150,120,70,.35)');
      ctx.fillStyle = g;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'surf': {
      // foam that rolls in and out a little
      const t = performance.now() / 1000;
      const off = Math.sin(t * 0.8) * 4;
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      for (let x = d.x; x < d.x + d.w; x += 30) ctx.fillRect(x, d.y + off + Math.sin(x * 0.05 + t) * 2, 22, 3);
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      for (let x = d.x + 12; x < d.x + d.w; x += 44) ctx.fillRect(x, d.y + 16 + off * 0.5, 16, 2);
      break;
    }
    case 'crater': {
      ctx.fillStyle = 'rgba(60,45,25,.28)';
      ctx.beginPath();
      ctx.ellipse(d.x + d.w / 2, d.y + d.h / 2, d.w / 2, d.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30,20,10,.3)';
      ctx.beginPath();
      ctx.ellipse(d.x + d.w / 2, d.y + d.h / 2 + 1, d.w / 3.2, d.h / 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'mud':
      ctx.fillStyle = ['rgba(90,70,40,.22)', 'rgba(70,55,30,.2)', 'rgba(110,90,55,.18)'][d.variant % 3];
      ctx.beginPath();
      ctx.ellipse(d.x + d.w / 2, d.y + d.h / 2, d.w / 2, d.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'trench':
      ctx.fillStyle = '#4e3d27';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      if (d.w > d.h) ctx.fillRect(d.x, d.y, d.w, 5);
      else ctx.fillRect(d.x, d.y, 5, d.h);
      // duckboards down the middle
      ctx.fillStyle = '#7a5e3a';
      if (d.w > d.h) for (let x = d.x + 4; x < d.x + d.w - 4; x += 8) ctx.fillRect(x, d.y + d.h / 2 - 6, 5, 12);
      else for (let y = d.y + 4; y < d.y + d.h - 4; y += 8) ctx.fillRect(d.x + d.w / 2 - 6, y, 12, 5);
      break;
    case 'path':
      ctx.fillStyle = '#9a8258';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(60,40,15,.15)';
      if (d.w > d.h) {
        ctx.fillRect(d.x, d.y + d.h * 0.3, d.w, 3);
        ctx.fillRect(d.x, d.y + d.h * 0.65, d.w, 3);
      } else {
        ctx.fillRect(d.x + d.w * 0.3, d.y, 3, d.h);
        ctx.fillRect(d.x + d.w * 0.65, d.y, 3, d.h);
      }
      break;
    case 'manhole':
      ctx.fillStyle = '#5c5f63';
      ctx.fillRect(d.x, d.y, d.w, d.w);
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, 2);
      ctx.fillRect(d.x + 3, d.y + d.w - 5, d.w - 6, 2);
      break;
  }
}

// --- obstacles (y-sorted with humans) -----------------------------------------------------------

/** Footprint at (x,y,w,h) extruded `height` px up the screen: front face + top face. */
function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, height: number, top: string, side: string) {
  ctx.fillStyle = 'rgba(0,0,0,.14)';
  ctx.fillRect(x + 3, y + h - 3, w, 6);
  ctx.fillStyle = side;
  ctx.fillRect(x, y + h - height, w, height);
  ctx.fillStyle = top;
  ctx.fillRect(x, y - height, w, h);
}

/**
 * Obstacles as pixel art (see pixel.ts): each one is drawn once into its own sprite, finished with
 * hard edges and an outline, and reused until it changes (damage darkens it, so a hit redraws it).
 */
const obstacleSprites = new WeakMap<Obstacle, { key: string; spr: CachedSprite & { bx: number; by: number } }>();

export function drawObstacle(ctx: CanvasRenderingContext2D, o: Obstacle, biome: BiomeId) {
  const dmg = o.maxHp > 0 ? Math.round((10 * o.hp) / o.maxHp) : 0;
  const key = `${biome}|${dmg}|${o.x},${o.y},${o.w},${o.h}`;
  let c = obstacleSprites.get(o);
  if (!c || c.key !== key) {
    const H = styleOf(o, biome).height;
    // room for everything that sticks out: arms, roofs, posts, the ground shadow
    const spr = cacheWorld(o.x - 12, o.y - H - 34, o.w + 26, o.h + H + 46, (b) => paintObstacle(b, o, biome));
    c = { key, spr };
    obstacleSprites.set(o, c);
  }
  drawCached(ctx, c.spr, c.spr.bx, c.spr.by);
}

function paintObstacle(ctx: CanvasRenderingContext2D, o: Obstacle, biome: BiomeId) {
  const s = styleOf(o, biome);
  const { x, y, w, h } = o;
  const H = s.height;
  switch (o.kind) {
    case 'car': {
      box(ctx, x, y, w, h, H, s.top, '#2a2a2a');
      ctx.fillStyle = s.top;
      ctx.fillRect(x, y + h - H, w, H - 6); // painted body
      const horizontal = w > h;
      const cx = horizontal ? x + w * 0.25 : x + 4;
      const cy = horizontal ? y + 4 : y + h * 0.25;
      const cw = horizontal ? w * 0.5 : w - 8;
      const ch = horizontal ? h - 8 : h * 0.5;
      ctx.fillStyle = '#2b3440';
      ctx.fillRect(cx, cy - H - 10 + ch - 8, cw, 8); // windshield face
      ctx.fillStyle = 'rgba(255,255,255,.18)';
      ctx.fillRect(cx, cy - H - 10, cw, ch - 8); // roof
      ctx.fillStyle = '#111';
      ctx.fillRect(x + 6, y + h - 4, 10, 4);
      ctx.fillRect(x + w - 16, y + h - 4, 10, 4);
      break;
    }
    case 'tree':
    case 'pine': {
      // The trunk, all bark (no lid: it isn't a stump), running on up behind the canopy (drawn
      // later, over everything) so the two always meet. One piece, so the outline has no seam.
      const up = 24;
      ctx.fillStyle = 'rgba(0,0,0,.14)';
      ctx.fillRect(x + 3, y + h - 3, w, 6);
      ctx.fillStyle = s.side;
      ctx.fillRect(x, y - H - up, w, h + H + up);
      ctx.fillStyle = tone(s.side, 0.8); // the shaded side of the trunk
      ctx.fillRect(x, y - H - up, 3, h + H + up);
      ctx.fillStyle = s.side; // a little root flare at the foot
      ctx.fillRect(x - 2, y + h - 3, w + 4, 3);
      ctx.fillStyle = tone(s.side, 0.8);
      ctx.fillRect(x - 2, y + h - 3, 4, 3);
      break;
    }
    case 'cactus':
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = s.side;
      ctx.fillRect(x - 6, y + h - H + 8, 6, 4);
      ctx.fillRect(x - 6, y + h - H + 2, 4, 8);
      ctx.fillRect(x + w, y + h - H + 12, 6, 4);
      ctx.fillRect(x + w + 2, y + h - H + 5, 4, 9);
      break;
    case 'fence':
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = '#5e3e1c';
      if (w > h) for (let px = x; px < x + w; px += 22) ctx.fillRect(px, y + h - H - 4, 4, H + 4);
      else for (let py = y; py < y + h; py += 22) ctx.fillRect(x, py - H - 4, w, 4);
      break;
    case 'picket':
      // white pickets with pointed tops on a rail
      ctx.fillStyle = 'rgba(0,0,0,.12)';
      ctx.fillRect(x + 2, y + h - 2, w, 4);
      ctx.fillStyle = s.side;
      ctx.fillRect(x, y + h - H + 4, w, 3);
      ctx.fillStyle = s.top;
      if (w > h)
        for (let px = x; px < x + w - 2; px += 6) {
          ctx.fillRect(px, y + h - H, 4, H);
          ctx.fillRect(px + 1, y + h - H - 2, 2, 2);
        }
      else
        for (let py = y; py < y + h; py += 6) {
          ctx.fillRect(x + 1, py - H, 4, H);
          ctx.fillRect(x + 2, py - H - 2, 2, 2);
        }
      break;
    case 'bush': {
      // a round shrub of overlapping leafy blobs
      ctx.fillStyle = 'rgba(0,0,0,.16)';
      ctx.fillRect(x + 2, y + h - 3, w, 5);
      const cx = x + w / 2;
      const cy = y + h / 2 - H / 2;
      ctx.fillStyle = s.side;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, w / 2 + 2, (h + H) / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = s.top;
      ctx.beginPath();
      ctx.ellipse(cx - 2, cy - 2, w / 2 - 1, (h + H) / 2 - 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6fbf55';
      ctx.fillRect(cx - w / 4, cy - (h + H) / 4, 3, 3);
      ctx.fillRect(cx + 2, cy - 2, 2, 2);
      if (o.id % 3 === 0) {
        ctx.fillStyle = '#f1f1f1';
        ctx.fillRect(cx - 4, cy + 1, 2, 2);
        ctx.fillRect(cx + 4, cy - 4, 2, 2);
      }
      break;
    }
    case 'hedgehog': {
      // Czech hedgehog: three steel beams crossed in an X
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      ctx.fillRect(x, y + h - 4, w + 4, 6);
      const cx = x + w / 2;
      const top = y + h - H - 6;
      const bot = y + h;
      ctx.strokeStyle = s.side;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x + w, bot);
      ctx.moveTo(x + w, top);
      ctx.lineTo(x, bot);
      ctx.stroke();
      ctx.strokeStyle = s.top;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx, top - 4);
      ctx.lineTo(cx, bot - 2);
      ctx.moveTo(x + 1, top + 1);
      ctx.lineTo(x + w - 1, bot - 1);
      ctx.stroke();
      ctx.fillStyle = 'rgba(160,80,40,.6)'; // rust
      ctx.fillRect(cx - 1, (top + bot) / 2 - 1, 3, 3);
      break;
    }
    case 'wire': {
      // coiled barbed wire on a couple of pickets
      ctx.fillStyle = 'rgba(0,0,0,.1)';
      ctx.fillRect(x, y + h - 2, w, 3);
      ctx.fillStyle = '#5e4630';
      ctx.fillRect(x + 2, y + h - H - 6, 2, H + 6);
      ctx.fillRect(x + w - 4, y + h - H - 6, 2, H + 6);
      ctx.strokeStyle = '#6e7276';
      ctx.lineWidth = 1;
      for (let px = x; px < x + w - 4; px += 6) {
        ctx.beginPath();
        ctx.ellipse(px + 4, y + h - H / 2 - 2, 4, H / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#9ea2a6';
      for (let px = x + 2; px < x + w; px += 7) ctx.fillRect(px, y + h - H - 1 + ((px * 5) % 7), 1, 1);
      break;
    }
    case 'stake':
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = '#d8d0c0'; // a mine lashed to the top
      ctx.fillRect(x - 1, y - H - 3, w + 2, 4);
      break;
    case 'stump':
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = s.side; // splintered top
      ctx.fillRect(x + 1, y - H - 5, 3, 5);
      ctx.fillRect(x + w - 5, y - H - 8, 3, 8);
      ctx.fillRect(x + 4, y - H - 3, 3, 3);
      break;
    case 'well': {
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = '#2a2a2a';
      ctx.fillRect(x + 5, y - H + 5, w - 10, h - 10);
      ctx.fillStyle = '#6b4a2b'; // posts and a little roof
      ctx.fillRect(x + 2, y - H - 18, 3, 18);
      ctx.fillRect(x + w - 5, y - H - 18, 3, 18);
      ctx.fillStyle = '#8a3b2a';
      ctx.fillRect(x - 3, y - H - 24, w + 6, 7);
      break;
    }
    case 'boat': {
      // landing craft run up on the beach, ramp down toward the sand
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = '#56644a';
      ctx.fillRect(x + 5, y - H + 12, w - 10, h - 18); // well deck
      ctx.fillStyle = '#7d8c6e';
      ctx.fillRect(x + 2, y - H - 10, w - 4, 14); // the lowered ramp
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      for (let px = x + 6; px < x + w - 6; px += 8) ctx.fillRect(px, y - H - 8, 4, 10);
      ctx.fillStyle = '#3f4a36';
      ctx.fillRect(x + w / 2 - 6, y - H + h - 18, 12, 8); // wheelhouse
      break;
    }
    case 'concrete':
      box(ctx, x, y, w, h, H, s.top, s.side);
      ctx.fillStyle = 'rgba(0,0,0,.2)';
      if (w > h && w > 40) ctx.fillRect(x + w / 2 - 10, y + h - H + 8, 20, 4); // firing slit
      break;
    default:
      box(ctx, x, y, w, h, H, s.top, s.side);
  }

  // surface details
  ctx.fillStyle = 'rgba(0,0,0,.15)';
  if (o.kind === 'crate') {
    ctx.strokeStyle = 'rgba(60,35,10,.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y - H + 0.5, w - 1, h + H - 1);
    ctx.fillRect(x, y - H + h / 2, w, 1);
    ctx.fillRect(x + 2, y + h - H + 2, w - 4, 2);
    ctx.fillRect(x + 2, y + h - 4, w - 4, 2);
  } else if (o.kind === 'cargo') {
    // military supply crate: hazard stripes along the front, a red stencil and rivets on top
    const fy = y + h - H;
    ctx.fillStyle = '#e8c33a';
    ctx.fillRect(x, fy + H - 9, w, 6);
    ctx.fillStyle = '#1d1d1d';
    for (let px = x + 2; px < x + w - 2; px += 8) ctx.fillRect(px, fy + H - 9, 4, 6);
    ctx.fillStyle = '#b3261e';
    ctx.fillRect(x + w / 2 - 5, y - H + h / 2 - 3, 10, 6);
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    for (const [rx, ry] of [[x + 2, y - H + 2], [x + w - 4, y - H + 2], [x + 2, y - H + h - 4], [x + w - 4, y - H + h - 4]]) ctx.fillRect(rx, ry, 2, 2);
    ctx.strokeStyle = 'rgba(0,0,0,.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y - H + 0.5, w - 1, h + H - 1);
  } else if (o.kind === 'hay' || o.kind === 'sandbags' || o.kind === 'snowwall') {
    const step = o.kind === 'hay' ? 6 : 12;
    if (w >= h) for (let px = x + step; px < x + w; px += step) ctx.fillRect(px, y + h - H, 1, H);
    else for (let py = y + step; py < y + h; py += step) ctx.fillRect(x, py - H, w, 1);
  } else if (o.kind === 'seawall') {
    for (let px = x + 30; px < x + w; px += 30) ctx.fillRect(px, y + h - H, 1, H);
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    ctx.fillRect(x, y - H, w, 2);
  } else if (o.kind === 'barrier') {
    ctx.fillRect(x, y + h - H / 2, w, 2);
  } else if (o.kind === 'wall') {
    ctx.fillStyle = 'rgba(255,255,255,.08)';
    ctx.fillRect(x, y - H, w, 2);
  }

  texture(ctx, o, s);

  // damage darkens destructibles
  if (o.maxHp > 0 && o.hp < o.maxHp) {
    ctx.fillStyle = `rgba(0,0,0,${0.4 * (1 - o.hp / o.maxHp)})`;
    ctx.fillRect(x, y - H, w, h + H);
  }
}

// --- textures -----------------------------------------------------------------------------------

/** A fixed 0..1 value per world pixel (and salt): texture noise that lines up across neighbours. */
function hash(x: number, y: number, salt = 0): number {
  let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(salt, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Scatter single pixels of `color` over a rect, about `density` of them. */
function speckle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, density: number, salt = 0) {
  ctx.fillStyle = color;
  const X = Math.round(x);
  const Y = Math.round(y);
  for (let j = 0; j < Math.round(h); j++) for (let i = 0; i < Math.round(w); i++) if (hash(X + i, Y + j, salt) < density) ctx.fillRect(X + i, Y + j, 1, 1);
}

/**
 * The hand-placed surface detail a pixel artist gives each material, on the box's two faces: the
 * top (x, y − H, w, h) and the front (x, y + h − H, w, H). Light comes from the upper left.
 */
function texture(ctx: CanvasRenderingContext2D, o: Obstacle, s: Style) {
  const x = Math.round(o.x);
  const y = Math.round(o.y);
  const w = Math.round(o.w);
  const h = Math.round(o.h);
  const H = s.height;
  const topY = y - H;
  const frontY = y + h - H;
  const R = (rx: number, ry: number, rw: number, rh: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(rx, ry, rw, rh);
  };
  /** the edge where the top meets the front catches the light; the foot of the front is in shadow */
  const edges = () => {
    R(x, topY, w, 1, tone(s.top, 1.15));
    R(x, frontY, w, 1, tone(s.side, 1.12));
    R(x, y + h - 2, w, 2, tone(s.side, 0.82));
  };
  switch (o.kind) {
    case 'wall': {
      // siding: overlapping boards, each with a lit lip and a shadow under it
      for (let ry = frontY + 3; ry < y + h - 2; ry += 5) {
        R(x, ry, w, 1, tone(s.side, 0.84));
        R(x, ry + 1, w, 1, tone(s.side, 1.08));
      }
      // the wall's cap seen from above: a lit rim and a few weathered pixels
      R(x, topY, w, 1, tone(s.top, 1.18));
      R(x, topY + h - 1, w, 1, tone(s.top, 0.85));
      speckle(ctx, x, topY + 1, w, h - 2, tone(s.top, 0.9), 0.05, 1);
      edges();
      break;
    }
    case 'crate': {
      // planks down the front and across the top, a nail at each end
      for (let px = x + 5; px < x + w - 2; px += 6) R(px, frontY + 2, 1, H - 4, tone(s.side, 0.78));
      for (let py = topY + 4; py < topY + h - 2; py += 5) R(x + 1, py, w - 2, 1, tone(s.top, 0.82));
      for (const nx of [x + 2, x + w - 3]) {
        R(nx, frontY + 2, 1, 1, '#d8d0c0');
        R(nx, y + h - 4, 1, 1, '#d8d0c0');
      }
      speckle(ctx, x + 1, frontY + 1, w - 2, H - 2, tone(s.side, 1.12), 0.04, 2);
      break;
    }
    case 'hay': {
      // loose straw: short strands in light and dark, and two bands of twine
      speckle(ctx, x, frontY, w, H, tone(s.side, 1.25), 0.12, 3);
      speckle(ctx, x, frontY, w, H, tone(s.side, 0.78), 0.08, 4);
      speckle(ctx, x, topY, w, h, tone(s.top, 1.15), 0.1, 5);
      speckle(ctx, x, topY, w, h, tone(s.top, 0.82), 0.07, 6);
      R(x, frontY + 4, w, 1, '#8a6a2a');
      R(x, y + h - 5, w, 1, '#8a6a2a');
      edges();
      break;
    }
    case 'sandbags': {
      // two courses of bags, the seams staggered, each bag rounded: lit on top, shaded below
      const half = Math.floor(H / 2);
      for (let row = 0; row < 2; row++) {
        const ry = frontY + row * half;
        const off = row ? 6 : 0;
        R(x, ry, w, 1, tone(s.side, 1.15));
        R(x, ry + half - 1, w, 1, tone(s.side, 0.72));
        for (let px = x + off; px < x + w; px += 12) R(px, ry, 1, half, tone(s.side, 0.7));
      }
      for (let py = topY + 3; py < topY + h; py += 6) R(x, py, w, 1, tone(s.top, 0.85));
      speckle(ctx, x, topY, w, h, tone(s.top, 1.1), 0.05, 7);
      break;
    }
    case 'rock': {
      // grit, a crack or two, and a bright lip where the top turns down
      speckle(ctx, x, topY, w, h, tone(s.top, 1.15), 0.08, 8);
      speckle(ctx, x, topY, w, h, tone(s.top, 0.82), 0.08, 9);
      speckle(ctx, x, frontY, w, H, tone(s.side, 0.8), 0.1, 10);
      const cx = x + Math.floor(w * (0.3 + hash(x, y, 11) * 0.4));
      R(cx, frontY + 2, 1, 3, tone(s.side, 0.6));
      R(cx + 1, frontY + 5, 1, 3, tone(s.side, 0.6));
      R(cx, topY + Math.floor(h / 2), 3, 1, tone(s.top, 0.7));
      edges();
      break;
    }
    case 'concrete':
    case 'barrier':
    case 'seawall': {
      // poured concrete: aggregate in the surface, a hairline crack, form lines on the face
      speckle(ctx, x, topY, w, h, tone(s.top, 0.86), 0.07, 12);
      speckle(ctx, x, frontY, w, H, tone(s.side, 0.84), 0.07, 13);
      speckle(ctx, x, frontY, w, H, tone(s.side, 1.12), 0.04, 14);
      if (w > 30) {
        const cx = x + Math.floor(w * (0.2 + hash(x, y, 15) * 0.6));
        R(cx, frontY + 1, 1, 4, tone(s.side, 0.6));
        R(cx - 1, frontY + 5, 1, 3, tone(s.side, 0.6));
      }
      edges();
      break;
    }
    case 'snowwall': {
      // packed snow blocks with blue shadows in the seams
      for (let px = x; px < x + w; px += 12) R(px, frontY + Math.floor(H / 2), 12, 1, tone(s.side, 0.88));
      for (let px = x + 6; px < x + w; px += 12) R(px, frontY + Math.floor(H / 2), 1, Math.ceil(H / 2), tone(s.side, 0.88));
      speckle(ctx, x, topY, w, h, '#ffffff', 0.06, 16);
      edges();
      break;
    }
    case 'tree':
    case 'pine':
      // bark running the trunk's whole height (no lit top edge: it carries on up into the leaves)
      for (let px = x + 4; px < x + w - 1; px += 3) if (hash(px, y, 17) < 0.6) R(px, topY - 22, 1, h + H + 18, tone(s.side, 0.84));
      R(x, y + h - 2, w, 2, tone(s.side, 0.82));
      break;
    case 'fence':
    case 'stump': {
      // wood grain / bark running up the face
      for (let px = x + 1; px < x + w - 1; px += 3) if (hash(px, y, 17) < 0.6) R(px, frontY + 1, 1, H - 2, tone(s.side, 0.8));
      if (o.kind === 'stump') {
        // growth rings on the cut
        R(x + 2, topY + 2, w - 4, h - 4, tone(s.top, 1.12));
        R(x + 4, topY + 3, w - 8, h - 6, s.top);
        R(x + Math.floor(w / 2) - 1, topY + Math.floor(h / 2) - 1, 2, 2, tone(s.top, 0.8));
      }
      edges();
      break;
    }
    case 'dumpster': {
      // ribbed steel and a lid seam
      for (let px = x + 4; px < x + w - 2; px += 6) {
        R(px, frontY + 2, 1, H - 4, tone(s.side, 1.2));
        R(px + 1, frontY + 2, 1, H - 4, tone(s.side, 0.75));
      }
      R(x, topY + Math.floor(h / 2), w, 1, tone(s.top, 0.75));
      edges();
      break;
    }
    case 'cactus':
      // ribs: lit and shaded stripes down the trunk
      for (let px = x + 2; px < x + w - 1; px += 4) {
        R(px, frontY + 1, 1, H - 2, tone(s.side, 1.25));
        R(px + 1, frontY + 1, 1, H - 2, tone(s.side, 0.8));
      }
      speckle(ctx, x, frontY, w, H, '#f4f0d8', 0.04, 18); // spines
      break;
    case 'well': {
      // stones: staggered courses
      for (let row = 0, ry = frontY + 1; ry < y + h - 1; row++, ry += 4) {
        R(x, ry + 3, w, 1, tone(s.side, 0.72));
        for (let px = x + (row % 2 ? 3 : 0); px < x + w; px += 6) R(px, ry, 1, 3, tone(s.side, 0.72));
      }
      break;
    }
    case 'car': {
      // a door seam, a lit stripe along the body, a glint on the glass
      R(x + Math.floor(w / 2), frontY + 2, 1, H - 8, tone(s.top, 0.7));
      R(x + 2, frontY + 1, w - 4, 1, tone(s.top, 1.3));
      R(x + 4, topY + 2, 3, 1, 'rgba(255,255,255,.6)');
      break;
    }
    case 'cargo':
    case 'boat':
      speckle(ctx, x, frontY, w, H, tone(s.side, 0.82), 0.05, 19);
      edges();
      break;
  }
}

/** Tree canopies sit above everything; they turn see-through when someone is underneath. */
export function drawCanopies(ctx: CanvasRenderingContext2D, level: Level, humans: Human[], view: Rect) {
  for (const o of level.obstacles) {
    if (o.kind !== 'tree' && o.kind !== 'pine') continue;
    if (!inView(o, view, 100)) continue;
    const cx = o.x + o.w / 2;
    const base = o.y - 16;
    const area = { x: cx - 32, y: base - 64, w: 64, h: 70 };
    const under = humans.some((h) => h.x + 16 > area.x && h.x < area.x + area.w && h.y + 50 > area.y && h.y - 11 < area.y + area.h);
    let spr = canopySprites.get(o);
    if (!spr || spr.biome !== level.biome) {
      spr = { biome: level.biome, ...cacheWorld(cx - 34, base - 66, 68, 70, (b) => paintCanopy(b, o, cx, base, level.biome)) };
      canopySprites.set(o, spr);
    }
    drawCached(ctx, spr, spr.bx, spr.by, under ? 0.35 : 1);
  }
}

const canopySprites = new WeakMap<Obstacle, CachedSprite & { bx: number; by: number; biome: BiomeId }>();

function paintCanopy(ctx: CanvasRenderingContext2D, o: Obstacle, cx: number, base: number, biome: BiomeId) {
  const p = PALETTES[biome];
  const [lit, dark] = p.canopy;
  if (o.kind === 'tree') {
    ctx.fillStyle = dark;
    ctx.fillRect(cx - 30, base - 44, 60, 36);
    ctx.fillRect(cx - 22, base - 58, 44, 56);
    ctx.fillStyle = tone(dark, 0.8);
    ctx.fillRect(cx - 28, base - 12, 56, 4); // the shade under the canopy
    ctx.fillRect(cx - 20, base - 6, 40, 4);
    ctx.fillStyle = lit;
    ctx.fillRect(cx - 24, base - 52, 40, 32);
    ctx.fillRect(cx - 14, base - 60, 26, 14);
    // clumps of leaves catching the light, and a few dark gaps between them
    ctx.fillStyle = tone(lit, 1.18);
    ctx.fillRect(cx - 20, base - 50, 10, 4);
    ctx.fillRect(cx - 10, base - 58, 12, 3);
    ctx.fillRect(cx - 4, base - 40, 8, 3);
    ctx.fillRect(cx + 4, base - 50, 6, 3);
    ctx.fillStyle = tone(dark, 0.86);
    ctx.fillRect(cx - 12, base - 30, 6, 3);
    ctx.fillRect(cx + 8, base - 36, 5, 3);
    ctx.fillRect(cx + 18, base - 24, 6, 3);
  } else {
    const snowy = biome === 'snow';
    for (let i = 0; i < 4; i++) {
      const wdt = 54 - i * 12;
      const y = base - 14 - i * 14;
      const col = p.canopy[i % 2];
      ctx.fillStyle = col;
      ctx.fillRect(cx - wdt / 2, y - 12, wdt, 14);
      ctx.fillStyle = tone(col, 0.78); // each tier's underside, in its own shadow
      ctx.fillRect(cx - wdt / 2, y, wdt, 2);
      ctx.fillStyle = tone(col, 1.15); // and its top-left catching the light
      ctx.fillRect(cx - wdt / 2 + 2, y - 12, Math.round(wdt * 0.4), 2);
      if (snowy) {
        ctx.fillStyle = '#f4f8fb';
        ctx.fillRect(cx - wdt / 2 + 3, y - 12, wdt - 6, 3);
      }
    }
  }
}

export const visible = inView;
