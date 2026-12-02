import type { BiomeId, Decor, Level, Obstacle, ObstacleKind } from '../../shared/level';
import type { Rect } from '../../shared/math';
import type { Human } from '../../shared/types';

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
  city: {
    ground: '#9a9da1',
    checker: 'rgba(0,0,0,.035)',
    floor: '#76706a',
    floorLine: 'rgba(0,0,0,.15)',
    wall: ['#a9aeb5', '#70757c'],
    rock: ['#8c8f93', '#66696d'],
    water: ['#4a7fa8', '#7ea9c9'],
    pebble: '#7d8084',
    tuft: '#7d8084',
    canopy: ['#3f7f33', '#2f6326'],
  },
};

export const palette = (b: BiomeId) => PALETTES[b];

const CAR_COLORS = ['#c0392b', '#2e6fb3', '#e0b030', '#e8e8e8', '#2b2b2b', '#3a8a4f'];

interface Style {
  top: string;
  side: string;
  height: number;
}

export function styleOf(o: Pick<Obstacle, 'kind' | 'w' | 'h' | 'id'>, biome: BiomeId): Style {
  const p = PALETTES[biome];
  switch (o.kind) {
    case 'wall':
      return { top: p.wall[0], side: p.wall[1], height: 40 };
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
      const tiles = biome === 'city' || biome === 'desert';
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
      ctx.fillStyle = '#4b4e52';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#b5b8bc';
      if (d.w > d.h) {
        ctx.fillRect(d.x, d.y - 4, d.w, 4);
        ctx.fillRect(d.x, d.y + d.h, d.w, 4);
      } else {
        ctx.fillRect(d.x - 4, d.y, 4, d.h);
        ctx.fillRect(d.x + d.w, d.y, 4, d.h);
      }
      break;
    case 'lane':
      ctx.fillStyle = '#e3cf62';
      ctx.fillRect(d.x, d.y, d.w, d.h);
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

export function drawObstacle(ctx: CanvasRenderingContext2D, o: Obstacle, biome: BiomeId) {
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
    case 'pine':
      box(ctx, x, y, w, h, H, s.top, s.side);
      break;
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
  } else if (o.kind === 'barrier') {
    ctx.fillRect(x, y + h - H / 2, w, 2);
  } else if (o.kind === 'wall') {
    ctx.fillStyle = 'rgba(255,255,255,.08)';
    ctx.fillRect(x, y - H, w, 2);
  }

  // damage darkens destructibles
  if (o.maxHp > 0 && o.hp < o.maxHp) {
    ctx.fillStyle = `rgba(0,0,0,${0.4 * (1 - o.hp / o.maxHp)})`;
    ctx.fillRect(x, y - H, w, h + H);
  }
}

/** Tree canopies sit above everything; they turn see-through when someone is underneath. */
export function drawCanopies(ctx: CanvasRenderingContext2D, level: Level, humans: Human[], view: Rect) {
  const p = PALETTES[level.biome];
  for (const o of level.obstacles) {
    if (o.kind !== 'tree' && o.kind !== 'pine') continue;
    if (!inView(o, view, 100)) continue;
    const cx = o.x + o.w / 2;
    const base = o.y - 16;
    const area = { x: cx - 32, y: base - 64, w: 64, h: 70 };
    const under = humans.some((h) => h.x + 16 > area.x && h.x < area.x + area.w && h.y + 50 > area.y && h.y - 11 < area.y + area.h);
    ctx.globalAlpha = under ? 0.35 : 1;
    if (o.kind === 'tree') {
      ctx.fillStyle = p.canopy[1];
      ctx.fillRect(cx - 30, base - 44, 60, 36);
      ctx.fillRect(cx - 22, base - 58, 44, 56);
      ctx.fillStyle = p.canopy[0];
      ctx.fillRect(cx - 24, base - 52, 40, 32);
      ctx.fillRect(cx - 14, base - 60, 26, 14);
    } else {
      const snowy = level.biome === 'snow';
      for (let i = 0; i < 4; i++) {
        const wdt = 54 - i * 12;
        const y = base - 14 - i * 14;
        ctx.fillStyle = p.canopy[i % 2];
        ctx.fillRect(cx - wdt / 2, y - 12, wdt, 14);
        if (snowy) {
          ctx.fillStyle = '#f4f8fb';
          ctx.fillRect(cx - wdt / 2 + 3, y - 12, wdt - 6, 3);
        }
      }
    }
    ctx.globalAlpha = 1;
  }
}

export const visible = inView;
