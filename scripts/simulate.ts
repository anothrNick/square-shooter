/**
 * Headless balance/performance check: a simple kiting bot plays full runs in every biome.
 * It never uses cover or flanks, so treat its survival times as a pessimistic floor.
 *
 *   npm run sim            (mortal bot: how long does a dumb player last, what level does it reach?)
 *   npm run sim -- god     (invincible bot: does the run scale into the final assault, how slow do ticks get?)
 */
import { RUN_LENGTH } from '../src/shared/director';
import { BIOME_ORDER } from '../src/shared/level';
import { chooseUpgrade } from '../src/shared/progression';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, hasLineOfSight, pivot, placeAtFoot, spawnHuman, step, TICK_RATE } from '../src/shared/world';

const process_has = (flag: string) => !!(globalThis as { process?: { argv: string[] } }).process?.argv.includes(flag);
const god = process_has('god');
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

for (let area = 0; area < BIOME_ORDER.length; area++) {
  const seed = 100 + area;
  const w = createWorld(seed, undefined, area);
  const p = spawnHuman(w, { team: 'player', name: 'Bot', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, w.level.playerSpawn);
  let pick = 0;
  let maxAlive = 0;
  const times: number[] = [];
  const levelAt: Record<number, number> = {};
  let stuckSamples = 0;
  const lastPos = new Map<number, string>();
  const dmgBy: Record<string, number> = {};
  const kindOf = new Map<number, string>();

  while (w.phase !== 'gameover' && w.runTime < RUN_LENGTH + 120) {
    if (w.phase === 'levelup') {
      // rotate through the offered slots so builds vary a little
      chooseUpgrade(w, p, pick++ % (p.prog!.choices!.length));
      continue;
    }
    if (god) p.hp = 1e9;
    // kite: walk away from the crowd's center of mass within 260px, drift back toward the middle
    const f = foot(p);
    let ax = 0;
    let ay = 0;
    let nearest = null as null | (typeof w.humans)[number];
    let nd = Infinity;
    for (const e of w.humans) {
      if (e.team !== 'enemy' || !e.alive) continue;
      const ef = foot(e);
      const d = Math.hypot(ef.x - f.x, ef.y - f.y);
      if (d < nd && d < 700 && hasLineOfSight(w, p, e)) [nd, nearest] = [d, e];
      if (d < 260) {
        ax -= (ef.x - f.x) / (d * d + 1);
        ay -= (ef.y - f.y) / (d * d + 1);
      }
    }
    // nothing close: go collect the nearest gem, like a person would
    if (nd > 160 || !nearest) {
      let gem = null as null | (typeof w.pickups)[number];
      let gd = Infinity;
      for (const g of w.pickups) {
        const d = Math.hypot(g.x - f.x, g.y - f.y);
        if (d < gd) [gd, gem] = [d, g];
      }
      if (gem && gd < 500) {
        ax += ((gem.x - f.x) / gd) * 0.02;
        ay += ((gem.y - f.y) / gd) * 0.02;
      }
    }
    // sidestep incoming enemy shots
    for (const b of w.bullets) {
      if (b.team !== 'enemy') continue;
      const dx = f.x - b.x;
      const dy = f.y - 10 - b.y;
      const d = Math.hypot(dx, dy);
      if (d > 160 || dx * b.vx + dy * b.vy <= 0) continue;
      const l = Math.hypot(b.vx, b.vy);
      const side = (dx * b.vy - dy * b.vx) / l > 0 ? 1 : -1;
      ax += (side * b.vy) / l / (d + 20);
      ay += (-side * b.vx) / l / (d + 20);
    }
    ax += (w.width / 2 - f.x) * 1e-6;
    ay += (w.height / 2 - f.y) * 1e-6;
    const l = Math.hypot(ax, ay) || 1;
    const t = nearest ? pivot(nearest) : { x: f.x + 100, y: f.y };
    p.input = { ...emptyInput(), moveX: ax / l, moveY: ay / l, aimX: t.x, aimY: t.y + 15, fire: true };

    const t0 = performance.now();
    step(w);
    times.push(performance.now() - t0);
    for (const h of w.humans) kindOf.set(h.id, h.kind);
    for (const b of w.bullets) if (b.team === 'enemy') kindOf.set(b.ownerId, kindOf.get(b.ownerId) ?? '?');
    for (const ev of w.events) if (ev.type === 'hit' && ev.targetId === p.id) dmgBy[kindOf.get(ev.ownerId) ?? '?'] = (dmgBy[kindOf.get(ev.ownerId) ?? '?'] ?? 0) + ev.damage;

    const alive = w.humans.filter((h) => h.team === 'enemy' && h.alive);
    maxAlive = Math.max(maxAlive, alive.length);
    const minute = Math.floor(w.runTime / 60);
    levelAt[minute] = p.prog!.level;
    // every 5s: enemies that haven't moved a cell and are far from the player count as stuck
    if (w.tick % (TICK_RATE * 5) === 0) {
      for (const e of alive) {
        const ef = foot(e);
        const k = `${Math.round(ef.x / 8)},${Math.round(ef.y / 8)}`;
        if (lastPos.get(e.id) === k && Math.hypot(ef.x - f.x, ef.y - f.y) > 120 && !e.brain?.burst && e.guns.length === 0) stuckSamples++;
        lastPos.set(e.id, k);
      }
    }
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((s, x) => s + x, 0) / times.length;
  const p99 = times[Math.floor(times.length * 0.99)];
  const levels = [1, 3, 5, 10, 14].map((m) => `${m}m:L${levelAt[m] ?? '-'}`).join(' ');
  const build = p.guns.map((g) => `${g.id}${g.level}${g.evolved ? '*' : ''}`).join(',') + ' | ' + Object.entries(p.prog!.passives).map(([k, v]) => `${k}${v}`).join(',');
  console.log(
    `${BIOME_ORDER[area].padEnd(6)} ${w.phase === 'gameover' ? 'died' : 'alive'} at ${clock(w.runTime)} · level ${p.prog!.level} · ${w.kills} kills · max ${maxAlive} enemies · tick avg ${avg.toFixed(2)}ms p99 ${p99.toFixed(2)}ms max ${times[times.length - 1].toFixed(1)}ms · stuck samples ${stuckSamples}`,
  );
  console.log(`       damage taken: ${Object.entries(dmgBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')}`);
  console.log(`       ${levels} · ${build}${w.director.assault ? ` · held ${clock(w.runTime - RUN_LENGTH)} into the assault` : ''}`);
}
