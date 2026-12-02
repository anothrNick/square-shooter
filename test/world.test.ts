import { describe, expect, it } from 'vitest';
import { GUNS } from '../src/shared/guns';
import { emptyLevel } from '../src/shared/level';
import { segmentRectHit } from '../src/shared/math';
import { emptyInput } from '../src/shared/types';
import { createWorld, DODGE_COST, DODGE_SPEED, DODGE_TIME, DT, MOVE_SPEED, pivot, spawnHuman, SPRINT_SPEED, STAMINA_MAX, STAMINA_RECOVER, step } from '../src/shared/world';

function arena(guns: ('pistol' | 'shotgun' | 'rifle' | 'launcher')[] = ['pistol']) {
  const w = createWorld(42, emptyLevel());
  w.spawning = false; // no horde in unit tests
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 100, y: 300, guns });
  return { w, p };
}

describe('segmentRectHit', () => {
  it('detects a fast segment passing fully through a thin rect', () => {
    expect(segmentRectHit(0, 5, 100, 5, { x: 50, y: 0, w: 2, h: 10 })).toBeCloseTo(0.5);
  });
  it('misses when the segment stops short', () => {
    expect(segmentRectHit(0, 5, 40, 5, { x: 50, y: 0, w: 2, h: 10 })).toBe(-1);
  });
});

describe('simulation', () => {
  it('moves diagonally at the same speed as straight', () => {
    const { w, p } = arena();
    p.input = { ...emptyInput(), moveX: 1, moveY: 1, aimX: 500, aimY: 300 };
    const x0 = p.x, y0 = p.y;
    for (let i = 0; i < 60; i++) step(w);
    expect(Math.hypot(p.x - x0, p.y - y0)).toBeCloseTo(MOVE_SPEED, 0);
  });

  it('bullets kill enemies, respect the fire interval, and the kill drops XP', () => {
    const { w, p } = arena();
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 400, y: 300, guns: [], hp: 60, xpValue: 3 });
    const t = pivot(e);
    p.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 15, fire: true };
    let shots = 0;
    for (let i = 0; i < 60; i++) {
      step(w);
      shots += w.events.filter((ev) => ev.type === 'shot').length;
    }
    expect(shots).toBe(Math.ceil(1 / GUNS.pistol.fireInterval));
    expect(e.alive).toBe(false);
    expect(w.kills).toBe(1);
    expect(w.humans.includes(e)).toBe(false);
    expect(w.pickups.some((pk) => pk.kind === 'xp' && pk.value === 3)).toBe(true);
  });

  it('reloads automatically when the clip runs dry', () => {
    const { w, p } = arena();
    p.input = { ...emptyInput(), aimX: 0, aimY: 0, fire: true };
    const g = p.guns[0];
    const ticks = Math.ceil((GUNS.pistol.clip * GUNS.pistol.fireInterval) / DT) + 2;
    for (let i = 0; i < ticks; i++) step(w);
    expect(g.reloadTimer).toBeGreaterThan(0);
    p.input.fire = false;
    for (let i = 0; i < Math.ceil(GUNS.pistol.reloadTime / DT) + 1; i++) step(w);
    expect(g.ammo).toBe(GUNS.pistol.clip);
  });

  it('every owned gun fires at once', () => {
    const { w, p } = arena(['pistol', 'shotgun']);
    p.input = { ...emptyInput(), aimX: 0, aimY: 0, fire: true };
    step(w);
    expect(w.bullets.length).toBe(GUNS.pistol.pellets + GUNS.shotgun.pellets);
  });

  it('piercing rounds pass through enemies in a line', () => {
    const { w, p } = arena(['rifle']); // rifle pierces 1
    const a = spawnHuman(w, { team: 'enemy', name: 'A', x: 300, y: 300, guns: [], hp: 1000 });
    const b = spawnHuman(w, { team: 'enemy', name: 'B', x: 360, y: 300, guns: [], hp: 1000 });
    const c = spawnHuman(w, { team: 'enemy', name: 'C', x: 420, y: 300, guns: [], hp: 1000 });
    a.knockResist = b.knockResist = c.knockResist = 1;
    p.input = { ...emptyInput(), aimX: 600, aimY: pivot(p).y, fire: true };
    step(w);
    p.input.fire = false;
    for (let i = 0; i < 30; i++) step(w);
    expect(a.hp).toBeLessThan(1000);
    expect(b.hp).toBeLessThan(1000);
    expect(c.hp).toBe(1000);
  });

  it('grenades explode and hurt everything nearby', () => {
    const { w, p } = arena(['launcher']);
    const es = [0, 1, 2].map((i) => spawnHuman(w, { team: 'enemy', name: 'E', x: 400, y: 280 + i * 22, guns: [], hp: 1000 }));
    p.input = { ...emptyInput(), aimX: 408, aimY: pivot(p).y + 22, fire: true };
    step(w);
    p.input.fire = false;
    let exploded = false;
    for (let i = 0; i < 60 && !exploded; i++) {
      step(w);
      exploded = w.events.some((e) => e.type === 'explosion');
    }
    expect(exploded).toBe(true);
    expect(es.every((e) => e.hp < 1000)).toBe(true);
  });

  it('melee enemies bite on contact, armor soaks part of it', () => {
    const { w, p } = arena();
    p.armor = 50;
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: p.x + 4, y: p.y, guns: [], touchDamage: 10 });
    e.knockResist = 1;
    step(w);
    expect(p.hp).toBeCloseTo(100 - 4, 0);
    expect(p.armor).toBeCloseTo(44, 0);
  });

  it('sprinting is faster and you cannot shoot while doing it', () => {
    const { w, p } = arena();
    p.input = { ...emptyInput(), moveX: 1, aimX: 900, aimY: 300, fire: true, sprint: true };
    const x0 = p.x;
    let shots = 0;
    for (let i = 0; i < 60; i++) {
      step(w);
      shots += w.events.filter((ev) => ev.type === 'shot').length;
    }
    expect(p.x - x0).toBeCloseTo(MOVE_SPEED * SPRINT_SPEED, -1);
    expect(shots).toBe(0);
    // let go of sprint and the gun comes straight back up
    p.input.sprint = false;
    for (let i = 0; i < 30; i++) {
      step(w);
      shots += w.events.filter((ev) => ev.type === 'shot').length;
    }
    expect(shots).toBeGreaterThan(0);
  });

  it('stamina runs out, leaves you winded, and comes back', () => {
    const { w, p } = arena();
    p.input = { ...emptyInput(), moveX: 1, aimX: 1500, aimY: 300, sprint: true };
    let i = 0;
    while (!p.winded && i++ < 600) step(w);
    expect(p.winded).toBe(true);
    expect(i / 60).toBeGreaterThan(3); // a few seconds of sprint from full
    step(w);
    expect(p.sprinting).toBe(false); // still holding Shift, but too tired
    p.input = { ...emptyInput(), aimX: 1500, aimY: 300 };
    for (let j = 0; j < 60 * 3; j++) step(w);
    expect(p.winded).toBe(false);
    expect(p.stamina).toBeGreaterThanOrEqual(STAMINA_RECOVER);
  });

  it('dodge roll: a fast burst that costs stamina, with a cooldown, and no shooting mid-roll', () => {
    const { w, p } = arena();
    const x0 = p.x;
    p.input = { ...emptyInput(), moveX: 1, aimX: 900, aimY: 300, fire: true, dodge: true };
    step(w);
    expect(p.dodgeTime).toBeGreaterThan(0);
    expect(p.stamina).toBe(STAMINA_MAX - DODGE_COST);
    expect(w.events.some((e) => e.type === 'dodge')).toBe(true);
    let shots = 0;
    p.input = { ...p.input, dodge: false };
    const rollTicks = Math.ceil(DODGE_TIME / DT);
    for (let i = 1; i < rollTicks; i++) {
      step(w);
      shots += w.events.filter((e) => e.type === 'shot').length;
    }
    expect(shots).toBe(0);
    expect(p.x - x0).toBeGreaterThan(MOVE_SPEED * DODGE_SPEED * DODGE_TIME * 0.85);
    // pressing again right away does nothing (cooldown)
    p.input = { ...p.input, dodge: true };
    step(w);
    expect(p.dodgeTime).toBe(0);
  });

  it('bullets pass through you mid-roll (and the same shot hits if you just walk)', () => {
    const run = (roll: boolean) => {
      const { w, p } = arena();
      p.armor = 0;
      const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 100, y: 120, guns: ['rifle'] });
      e.knockResist = 1;
      // a round already in the air, about to arrive, while you move along its path
      const t = pivot(p);
      e.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
      step(w);
      e.input = { ...e.input, fire: false };
      for (let i = 0; i < 8; i++) step(w);
      p.input = { ...emptyInput(), moveY: 1, aimX: 900, aimY: 300, dodge: roll };
      const hp0 = p.hp;
      for (let i = 0; i < 12; i++) {
        step(w);
        p.input = { ...p.input, dodge: false };
      }
      return hp0 - p.hp;
    };
    expect(run(false)).toBeGreaterThan(0);
    expect(run(true)).toBe(0);
  });

  it('is deterministic for a given seed', () => {
    const run = () => {
      const w = createWorld(7);
      const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol', 'smg'] });
      p.x = w.level.playerSpawn.x;
      p.y = w.level.playerSpawn.y - 51;
      p.hp = p.maxHp = 1e9;
      for (let i = 0; i < 1200; i++) {
        p.input = { ...emptyInput(), aimX: p.x + 200, aimY: p.y, fire: true };
        step(w);
        if (w.phase === 'levelup') w.phase = 'playing';
      }
      return JSON.stringify([w.humans.map((h) => [h.x.toFixed(3), h.y.toFixed(3), h.hp]), w.pickups.length, w.kills]);
    };
    expect(run()).toBe(run());
  });
});
