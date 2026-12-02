import type { Rect } from '../../shared/math';
import type { Pickup } from '../../shared/types';

/** XP gems change color as they get more valuable (merged gems turn red, then purple). */
export function gemColor(value: number): [string, string] {
  if (value >= 40) return ['#c77dff', '#7b2cbf'];
  if (value >= 10) return ['#ff6b6b', '#c92a2a'];
  if (value >= 3) return ['#69db7c', '#2b8a3e'];
  return ['#74c0fc', '#1c7ed6'];
}

export function drawPickups(ctx: CanvasRenderingContext2D, pickups: Pickup[], view: Rect, time: number) {
  for (const p of pickups) {
    if (p.x < view.x - 20 || p.y < view.y - 20 || p.x > view.x + view.w + 20 || p.y > view.y + view.h + 20) continue;
    const bob = p.pull ? 0 : Math.sin(time * 4 + p.id) * 2;
    const x = Math.round(p.x);
    const y = Math.round(p.y - 6 + bob);
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.fillRect(x - 4, Math.round(p.y) + 2, 8, 3);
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
        const glow = 0.4 + Math.sin(time * 6) * 0.2;
        ctx.fillStyle = `rgba(255,213,74,${glow})`;
        ctx.fillRect(x - 13, y - 13, 26, 22);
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
}
