import type { Human } from '../../shared/types';
import { pivot } from '../../shared/world';
import { shade } from './human';
import { pixelWorld } from './pixel';

/**
 * The tank, in the same flat-block 3/4 style as everything else: a hull extruded up from its
 * footprint, two tracks (the near one's treads roll when it moves), and a turret that turns to
 * wherever it's aiming. The hull faces the side its turret points to.
 */
/** The tank, as pixel art (see pixel.ts). */
export function drawTank(ctx: CanvasRenderingContext2D, h: Human, o: { flash: number; time: number }) {
  pixelWorld(ctx, h.x + 8 - 66, h.y - 54, 132, 128, (b) => paintTank(b, h, o));
}

function paintTank(ctx: CanvasRenderingContext2D, h: Human, o: { flash: number; time: number }) {
  const c = (hex: string, k = 1) => shade(hex, k, o.flash);
  const fx = Math.round(h.x + 8);
  const fy = Math.round(h.y + 51);
  const side = h.aimX < fx ? -1 : 1;
  const R = (x: number, y: number, w: number, hh: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, hh);
  };
  const BODY = '#556b2f';
  const DARK = '#3b4a22';
  const LIGHT = '#6f873a';
  const TRACK = '#26261f';

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 5, 42, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // far track, peeking out above the hull
  R(fx - 35, fy - 21, 70, 8, c(TRACK));
  // hull front face (extruded height)
  R(fx - 32, fy - 12, 64, 15, c(DARK));
  R(fx - 32, fy - 12, 64, 2, c(BODY, 0.9));
  // near track with road wheels and rolling treads
  R(fx - 37, fy + 1, 74, 11, c(TRACK));
  const roll = h.moving ? Math.floor(o.time * 40 * side) : 0;
  for (let x = -36 + (((roll % 6) + 6) % 6); x < 36; x += 6) R(fx + x, fy + 1, 2, 11, c('#3a3a31'));
  for (let i = 0; i < 6; i++) R(fx - 31 + i * 12, fy + 4, 7, 6, c('#48483e'));
  // hull top deck
  R(fx - 30, fy - 27, 60, 16, c(BODY));
  R(fx - 30, fy - 27, 60, 2, c(LIGHT));
  // sloped glacis at the front, engine grille at the back
  R(side > 0 ? fx + 22 : fx - 30, fy - 27, 8, 16, c(LIGHT, 0.95));
  for (let i = 0; i < 4; i++) R(side > 0 ? fx - 27 : fx + 15, fy - 24 + i * 3, 12, 1, c(DARK));
  // side skirt detail
  R(fx - 30, fy - 4, 60, 2, c(DARK, 0.8));

  // turret: base, top, hatch; barrel rotates to the aim and goes behind when pointing up
  const pv = pivot(h);
  const a = Math.atan2(h.aimY - pv.y, h.aimX - pv.x);
  const barrel = () => {
    ctx.save();
    ctx.translate(pv.x, pv.y - 2);
    ctx.rotate(a);
    ctx.fillStyle = c(DARK, 0.85);
    ctx.fillRect(6, -2.5, 34, 5);
    ctx.fillStyle = c(TRACK);
    ctx.fillRect(38, -3.5, 7, 7); // muzzle brake
    ctx.fillStyle = c('#1d1d1d');
    ctx.fillRect(6, 3, 17, 2); // coaxial machine gun
    ctx.restore();
  };
  const up = Math.sin(a) < -0.35;
  if (up) barrel();
  R(pv.x - 14, pv.y - 5, 28, 12, c(DARK));
  R(pv.x - 13, pv.y - 10, 26, 8, c(BODY));
  R(pv.x - 13, pv.y - 10, 26, 2, c(LIGHT));
  R(pv.x - 4 - side * 4, pv.y - 12, 8, 3, c(DARK));
  if (!up) barrel();
}

/** A burnt-out tank husk: dark, turret knocked askew, fading after a while. */
/** A burnt-out tank husk, as pixel art. */
export function drawWreck(ctx: CanvasRenderingContext2D, x: number, y: number, age: number, side: number, life: number) {
  const alpha = age > life - 3 ? Math.max(0, (life - age) / 3) : 1;
  pixelWorld(ctx, x - 56, y - 64, 112, 86, (b) => paintWreck(b, x, y, age, side), alpha);
}

function paintWreck(ctx: CanvasRenderingContext2D, x: number, y: number, age: number, side: number) {
  const fx = Math.round(x);
  const fy = Math.round(y);
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.3)';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 5, 44, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  const R = (rx: number, ry: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(rx, ry, w, h);
  };
  R(fx - 35, fy - 21, 70, 8, '#1c1c1a');
  R(fx - 32, fy - 12, 64, 15, '#2a2a27');
  R(fx - 37, fy + 1, 74, 11, '#1a1a17');
  R(fx - 30, fy - 27, 60, 16, '#33332e');
  // scorch marks and a glowing ember or two while it's fresh
  R(fx - 12, fy - 25, 14, 6, '#1e1e1b');
  if (age < 6) {
    ctx.fillStyle = `rgba(255,${120 + Math.floor(Math.sin(age * 9) * 40)},40,${0.7 - age * 0.1})`;
    ctx.fillRect(fx - 6, fy - 23, 4, 3);
    ctx.fillRect(fx + 9, fy - 20, 3, 2);
  }
  // the turret, blown sideways
  ctx.translate(fx + side * 10, fy - 33);
  ctx.rotate(side * 0.35);
  R(-13, -5, 26, 11, '#2b2b27');
  R(4, -2, 30, 4, '#222220');
  ctx.restore();
}
