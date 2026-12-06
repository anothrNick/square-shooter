import type { Ally } from '../../shared/types';
import { pixelWorld } from './pixel';

/**
 * The specialists' helpers: Rex's dogs (side view, galloping), Wrench's sentry turrets (a tripod
 * with a swiveling gun) and Ghost's drone (a quadcopter hovering above its shadow).
 * Dogs and turrets stand on the ground and are depth-sorted with people; drones fly above.
 */

const COAT = '#b07a3a';
const SADDLE = '#3a2a1c';
const BELLY = '#d9b07a';

/** Rex's dog, as pixel art. */
export function drawDog(ctx: CanvasRenderingContext2D, a: Ally, time: number) {
  pixelWorld(ctx, a.x - 24, a.y - 30, 48, 38, (b) => paintDog(b, a, time));
}

function paintDog(ctx: CanvasRenderingContext2D, a: Ally, time: number) {
  const right = a.face >= 0;
  const x = Math.round(a.x);
  const y = Math.round(a.y);
  ctx.save();
  ctx.translate(x, y);
  if (!right) ctx.scale(-1, 1);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 13, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();
  const run = a.moving ? Math.sin(a.animTime * 18) : 0;
  const shake = a.biting ? Math.sin(time * 40) * 1.2 : 0; // worrying at its catch
  const bob = a.moving ? -Math.abs(run) * 2 : 0;
  ctx.translate(shake, bob);
  // legs: front and back pairs swinging opposite
  ctx.fillStyle = SADDLE;
  const leg = (lx: number, swing: number) => ctx.fillRect(lx + Math.round(swing * 3), -7, 3, 7);
  leg(-9, run);
  leg(-6, -run);
  leg(5, -run);
  leg(8, run);
  // body
  ctx.fillStyle = COAT;
  ctx.fillRect(-11, -15, 22, 9);
  ctx.fillStyle = BELLY;
  ctx.fillRect(-9, -8, 17, 2);
  ctx.fillStyle = SADDLE;
  ctx.fillRect(-9, -15, 13, 4); // dark saddle on the back
  // tail: up when running, wagging when not
  const wag = a.moving ? 0 : Math.sin(time * 14 + a.seed) * 2;
  ctx.fillStyle = SADDLE;
  ctx.fillRect(-15, -17 + Math.round(wag), 5, 3);
  // head, lunging forward when it bites
  const lunge = a.biting ? 3 : 0;
  ctx.fillStyle = COAT;
  ctx.fillRect(9 + lunge, -20, 8, 7);
  ctx.fillStyle = SADDLE;
  ctx.fillRect(15 + lunge, -16, 4, 3); // muzzle
  ctx.fillRect(10 + lunge, -23, 2, 4); // ears
  ctx.fillRect(13 + lunge, -23, 2, 4);
  ctx.fillStyle = '#111';
  ctx.fillRect(14 + lunge, -18, 1, 1); // eye
  ctx.fillStyle = '#c62828';
  ctx.fillRect(11 + lunge, -14, 4, 2); // the squad's red collar
  ctx.restore();
}

/** A sentry turret, as pixel art. */
export function drawTurret(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
  pixelWorld(ctx, a.x - 28, a.y - 44, 56, 52, (b) => paintTurret(b, a, time, evolved));
}

function paintTurret(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
  const x = Math.round(a.x);
  const y = Math.round(a.y);
  ctx.fillStyle = 'rgba(0,0,0,.2)';
  ctx.beginPath();
  ctx.ellipse(x, y, 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  // tripod
  ctx.fillStyle = '#3b4148';
  ctx.fillRect(x - 10, y - 3, 3, 3);
  ctx.fillRect(x + 7, y - 3, 3, 3);
  ctx.fillRect(x - 1, y - 2, 3, 3);
  ctx.strokeStyle = '#3b4148';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 8, y - 2);
  ctx.lineTo(x, y - 12);
  ctx.lineTo(x + 8, y - 2);
  ctx.moveTo(x, y - 12);
  ctx.lineTo(x, y);
  ctx.stroke();
  // body and swiveling gun
  const gx = x;
  const gy = y - 18;
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(a.angle);
  if (Math.cos(a.angle) < 0) ctx.scale(1, -1);
  ctx.fillStyle = evolved ? '#6a5a20' : '#596470';
  ctx.fillRect(-6, -5, 12, 9);
  ctx.fillStyle = '#2a2f36';
  ctx.fillRect(6, -2, 12, 3);
  ctx.fillRect(4, 2, 4, 2);
  ctx.restore();
  // status light: green, blinking red in its last seconds
  const ending = a.life < 3;
  ctx.fillStyle = ending ? (Math.floor(time * 6) % 2 ? '#ff4040' : '#5a1010') : '#69db7c';
  ctx.fillRect(gx - 1, gy - 8, 2, 2);
}

/** The drone's ground shadow (drawn with the ground layer, under everyone). */
export function drawDroneShadow(ctx: CanvasRenderingContext2D, a: Ally) {
  ctx.fillStyle = 'rgba(0,0,0,.16)';
  ctx.beginPath();
  ctx.ellipse(a.x, a.y, 11, 4, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** Ghost's drone, as pixel art. */
export function drawDrone(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
  pixelWorld(ctx, a.x - 18, a.y - a.z - 12, 36, 26, (b) => paintDrone(b, a, time, evolved));
}

function paintDrone(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
  const bob = Math.sin(time * 5 + a.seed) * 2;
  const x = Math.round(a.x);
  const y = Math.round(a.y - a.z + bob);
  // arms in an X
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 9, y - 5);
  ctx.lineTo(x + 9, y + 5);
  ctx.moveTo(x + 9, y - 5);
  ctx.lineTo(x - 9, y + 5);
  ctx.stroke();
  // spinning rotors: a blur that flickers
  ctx.fillStyle = 'rgba(200,210,220,.55)';
  const spin = Math.floor(time * 30) % 2;
  for (const [rx, ry] of [[-9, -5], [9, -5], [-9, 5], [9, 5]]) ctx.fillRect(x + rx - (spin ? 5 : 3), y + ry - 1, spin ? 10 : 6, 2);
  // body
  ctx.fillStyle = evolved ? '#5a3a1a' : '#33373d';
  ctx.fillRect(x - 5, y - 3, 10, 6);
  ctx.fillStyle = '#111';
  ctx.fillRect(x - 2, y + 3, 4, 2); // camera
  if (evolved) {
    ctx.fillStyle = '#ff922b'; // missile pods
    ctx.fillRect(x - 8, y + 1, 3, 2);
    ctx.fillRect(x + 5, y + 1, 3, 2);
  }
  ctx.fillStyle = Math.floor(time * 3) % 2 ? '#69db7c' : '#2b8a3e';
  ctx.fillRect(x - 1, y - 4, 2, 1);
}

/**
 * Haze's smoke: a cluster of soft gray puffs that churn slowly, drawn over people so enemies
 * inside are half hidden. Choke smoke has a sickly yellow-green tint. Fades out at the end.
 */
export function drawSmoke(ctx: CanvasRenderingContext2D, a: Ally, time: number) {
  const r = a.radius ?? 60;
  const fade = Math.min(1, a.life / 1.2);
  const choke = (a.power ?? 0) > 0;
  const base = choke ? [190, 200, 140] : [190, 196, 200];
  for (let i = 0; i < 9; i++) {
    const ang = a.seed + i * 0.7 + time * (0.15 + (i % 3) * 0.05);
    const d = r * (0.25 + 0.5 * ((i * 37) % 10) / 10);
    const pr = r * (0.38 + ((i * 53) % 10) / 40);
    const x = a.x + Math.cos(ang) * d;
    const y = a.y - 14 + Math.sin(ang) * d * 0.6;
    const shade = 1 - (i % 3) * 0.08;
    ctx.fillStyle = `rgba(${Math.round(base[0] * shade)},${Math.round(base[1] * shade)},${Math.round(base[2] * shade)},${0.42 * fade})`;
    ctx.beginPath();
    ctx.ellipse(x, y, pr, pr * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * An airstrike: first a red flare burning on the spot (with a column of red smoke), then the
 * plane sweeping over along the bombing line, high up, its shadow racing across the ground.
 */
export function drawStrike(ctx: CanvasRenderingContext2D, a: Ally, time: number) {
  if (a.life > 0) {
    // the flare
    const blink = Math.floor(time * 10) % 2;
    ctx.fillStyle = 'rgba(255,60,40,.18)';
    ctx.beginPath();
    ctx.ellipse(a.x, a.y, 26, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 6; i++) {
      const up = ((time * 40 + i * 14) % 80);
      ctx.fillStyle = `rgba(220,70,60,${0.35 * (1 - up / 80)})`;
      ctx.beginPath();
      ctx.arc(a.x + Math.sin(time * 2 + i) * (3 + up * 0.1), a.y - 6 - up, 5 + up * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = blink ? '#ffdd55' : '#ff5533';
    ctx.fillRect(a.x - 2, a.y - 4, 4, 4);
    return;
  }
  // the plane: flies the bombing line, a bit past each end
  const n = a.total ?? 1;
  const p = Math.min(1.3, (a.index + (1 - Math.max(0, a.cooldown) / 0.07)) / n);
  const len = (a.radius ?? 50) * n * 1.4 + 260;
  const cx = Math.cos(a.angle);
  const cy = Math.sin(a.angle);
  const t = (p - 0.5) * len;
  const gx = a.x + cx * t;
  const gy = a.y + cy * t * 0.75;
  // shadow on the ground
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(Math.atan2(cy * 0.75, cx));
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.fillRect(-20, -3, 40, 6);
  ctx.fillRect(-4, -18, 8, 36);
  ctx.restore();
  // the plane itself, high above
  ctx.save();
  ctx.translate(gx, gy - 150);
  ctx.rotate(Math.atan2(cy * 0.75, cx));
  ctx.fillStyle = '#4b5320';
  ctx.fillRect(-22, -4, 44, 8); // fuselage
  ctx.fillRect(-5, -22, 10, 44); // wings
  ctx.fillRect(-22, -9, 6, 18); // tail
  ctx.fillStyle = '#2f3518';
  ctx.fillRect(14, -2, 8, 4); // nose
  ctx.fillStyle = '#c62828';
  ctx.fillRect(-2, -18, 4, 4); // roundels in the squad's red
  ctx.fillRect(-2, 14, 4, 4);
  ctx.restore();
}
