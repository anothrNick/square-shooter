import type { Rect } from '../../shared/math';
import type { Pickup } from '../../shared/types';
import { cacheWorld, drawCached, type CachedSprite } from './pixel';

/** XP gems change color as they get more valuable (merged gems turn red, then purple). */
export function gemColor(value: number): [string, string] {
  if (value >= 40) return ['#c77dff', '#7b2cbf'];
  if (value >= 10) return ['#ff6b6b', '#c92a2a'];
  if (value >= 3) return ['#69db7c', '#2b8a3e'];
  return ['#74c0fc', '#1c7ed6'];
}

/** Tint of the glow behind each kind of drop (XP gems by value). */
function orbColor(p: Pickup): [number, number, number] {
  if (p.kind === 'xp') {
    if (p.value >= 40) return [199, 125, 255];
    if (p.value >= 10) return [255, 107, 107];
    if (p.value >= 3) return [105, 219, 124];
    return [116, 192, 252];
  }
  if (p.kind === 'heart') return [255, 90, 90];
  if (p.kind === 'shield') return [77, 171, 247];
  if (p.kind === 'chest') return [255, 213, 74];
  return [240, 240, 240]; // magnet
}

/**
 * A translucent glowing bubble behind a drop so it reads on any ground: a soft tinted fill, a
 * brighter rim, and a faint dark outer ring for light backgrounds (snow, sand). It breathes
 * slightly, each drop out of step with the others.
 */
function drawOrb(ctx: CanvasRenderingContext2D, p: Pickup, x: number, y: number, time: number) {
  const [r, g, b] = orbColor(p);
  const base = p.kind === 'chest' ? 17 : p.kind === 'xp' ? (p.value >= 10 ? 9 : 7.5) : 12;
  const rad = (p.pull ? base * 0.8 : base) + Math.sin(time * 4 + p.id * 1.7) * 0.8;
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${r},${g},${b},0.22)`;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = `rgba(${r},${g},${b},0.65)`;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, rad + 1.5, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.stroke();
  // a small highlight, top-left, sells the "bubble"
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(Math.round(x - rad * 0.55), Math.round(y - rad * 0.6), 2, 2);
}

export function drawPickups(ctx: CanvasRenderingContext2D, pickups: Pickup[], view: Rect, time: number) {
  for (const p of pickups) {
    if (p.x < view.x - 20 || p.y < view.y - 20 || p.x > view.x + view.w + 20 || p.y > view.y + view.h + 20) continue;
    // float a bit higher and bob (not while flying to you)
    const bob = p.pull ? 0 : Math.sin(time * 3.2 + p.id) * 3;
    const x = Math.round(p.x);
    const y = Math.round(p.y - 8 + bob);
    // ground shadow shrinks as the drop rises
    const sw = 8 + bob * 0.6; // (bob < 0 is higher up)
    ctx.fillStyle = 'rgba(0,0,0,.2)';
    ctx.fillRect(Math.round(x - sw / 2), Math.round(p.y) + 2, Math.round(sw), 3);
    drawOrb(ctx, p, x, y, time);
    if (p.kind === 'chest') {
      // the chest's pulsing glow stays soft, behind the pixel-art chest
      ctx.fillStyle = `rgba(255,213,74,${0.4 + Math.sin(time * 6) * 0.2})`;
      ctx.fillRect(x - 13, y - 13, 26, 22);
    }
    const key = p.kind === 'xp' ? `xp${gemColor(p.value)[0]}${p.value >= 10 ? 4 : 3}` : p.kind;
    let spr = icons.get(key);
    if (!spr) {
      spr = cacheWorld(-16, -16, 32, 32, (b) => paintIcon(b, p, 0, 0));
      icons.set(key, spr);
    }
    drawCached(ctx, spr, x + spr.bx, y + spr.by);
  }
}

/** Each kind of drop's icon, finished as pixel art once and reused (they only move, never change). */
const icons = new Map<string, CachedSprite & { bx: number; by: number }>();

function paintIcon(ctx: CanvasRenderingContext2D, p: Pickup, x: number, y: number) {
  switch (p.kind) {
    case 'xp': {
      const [hi, lo] = gemColor(p.value);
      const s = p.value >= 10 ? 4 : 3;
      ctx.fillStyle = lo;
      ctx.fillRect(x - s, y - 1, s * 2, 2);
      ctx.fillRect(x - 1, y - s - 1, 2, s * 2 + 2);
      ctx.fillRect(x - s + 1, y - s + 1, s * 2 - 2, s * 2 - 2);
      ctx.fillStyle = hi;
      ctx.fillRect(x - s + 2, y - s + 2, s - 1, s - 1);
      break;
    }
    case 'heart':
      ctx.fillStyle = '#e03131';
      ctx.fillRect(x - 6, y - 5, 5, 5);
      ctx.fillRect(x + 1, y - 5, 5, 5);
      ctx.fillRect(x - 6, y - 2, 12, 4);
      ctx.fillRect(x - 4, y + 2, 8, 2);
      ctx.fillRect(x - 2, y + 4, 4, 2);
      ctx.fillStyle = '#ff8787';
      ctx.fillRect(x - 5, y - 4, 2, 2);
      break;
    case 'shield':
      ctx.fillStyle = '#1c7ed6';
      ctx.fillRect(x - 6, y - 6, 12, 7);
      ctx.fillRect(x - 5, y + 1, 10, 3);
      ctx.fillRect(x - 3, y + 4, 6, 2);
      ctx.fillStyle = '#a5d8ff';
      ctx.fillRect(x - 1, y - 5, 2, 9);
      break;
    case 'magnet':
      ctx.fillStyle = '#e03131';
      ctx.fillRect(x - 6, y - 6, 4, 10);
      ctx.fillRect(x + 2, y - 6, 4, 10);
      ctx.fillRect(x - 6, y + 2, 12, 4);
      ctx.fillStyle = '#dee2e6';
      ctx.fillRect(x - 6, y - 8, 4, 3);
      ctx.fillRect(x + 2, y - 8, 4, 3);
      break;
    case 'chest': {
      ctx.fillStyle = '#7a4a1e';
      ctx.fillRect(x - 10, y - 8, 20, 14);
      ctx.fillStyle = '#5a3412';
      ctx.fillRect(x - 10, y - 10, 20, 5);
      ctx.fillStyle = '#ffd54a';
      ctx.fillRect(x - 2, y - 6, 4, 5);
      ctx.fillRect(x - 10, y - 5, 20, 1);
      break;
    }
  }
}

