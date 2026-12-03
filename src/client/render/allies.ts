import type { Ally } from '../../shared/types';

/**
 * The specialists' helpers: Rex's dogs (side view, galloping), Wrench's sentry turrets (a tripod
 * with a swiveling gun) and Ghost's drone (a quadcopter hovering above its shadow).
 * Dogs and turrets stand on the ground and are depth-sorted with people; drones fly above.
 */

const COAT = '#b07a3a';
const SADDLE = '#3a2a1c';
const BELLY = '#d9b07a';

export function drawDog(ctx: CanvasRenderingContext2D, a: Ally, time: number) {
  const right = Math.cos(a.angle) >= 0;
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

export function drawTurret(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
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

export function drawDrone(ctx: CanvasRenderingContext2D, a: Ally, time: number, evolved: boolean) {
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
