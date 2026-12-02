import { describe, expect, it } from 'vitest';
import { emptyLevel, OBSTACLE_PROPS } from '../src/shared/level';
import { applyChoice, gunStats } from '../src/shared/progression';
import { squadOf } from '../src/shared/squad';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

function arena(level = emptyLevel(2000, 1400)) {
  const w = createWorld(9, level);
  w.spawning = false;
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, { x: 700, y: 700 });
  p.input = { ...emptyInput(), aimX: 1200, aimY: 650 };
  return { w, p };
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('squad', () => {
  it('a new gun brings a new operator who carries it, and its upgrades apply to them', () => {
    const { w, p } = arena();
    applyChoice(p, { kind: 'newGun', gun: 'shotgun', name: '', desc: '', level: 1, maxLevel: 8 });
    step(w);
    const squad = squadOf(w, p.id);
    expect(squad.map((o) => o.role)).toEqual(['shotgun']);
    expect(squad[0].guns[0]).toBe(p.guns[1]); // the very same gun state
    expect(w.events.some((e) => e.type === 'operator' && e.role === 'shotgun')).toBe(true);
    const before = gunStats(squad[0].guns[0]).pellets;
    applyChoice(p, { kind: 'gunLevel', gun: 'shotgun', name: '', desc: '', level: 2, maxLevel: 8 });
    expect(gunStats(squad[0].guns[0]).pellets).toBe(before + 2);
    // operators aren't targets: enemies only see you
    expect(w.humans.includes(squad[0])).toBe(false);
  });

  it("each operator's shots come from where they stand", () => {
    const { w, p } = arena();
    applyChoice(p, { kind: 'newGun', gun: 'rifle', name: '', desc: '', level: 1, maxLevel: 8 });
    for (let i = 0; i < 30; i++) step(w); // let them settle into formation
    const op = squadOf(w, p.id)[0];
    p.input = { ...p.input, fire: true };
    let shot: { x: number; y: number; by: number } | null = null;
    for (let i = 0; i < 60 && !shot; i++) {
      step(w);
      const e = w.events.find((ev) => ev.type === 'shot' && ev.gun === 'rifle');
      if (e && e.type === 'shot') shot = e;
    }
    expect(shot).not.toBeNull();
    expect(shot!.by).toBe(op.id);
    expect(dist(shot!, foot(op))).toBeLessThan(80);
    expect(dist(foot(op), foot(p))).toBeGreaterThan(20); // and that's not where you are
  });

  it('follows you in formation as you move', () => {
    const { w, p } = arena();
    for (const gun of ['smg', 'shotgun', 'rifle'] as const) applyChoice(p, { kind: 'newGun', gun, name: '', desc: '', level: 1, maxLevel: 8 });
    p.input = { ...emptyInput(), moveX: 1, aimX: 2000, aimY: 650 };
    for (let i = 0; i < 60 * 4; i++) step(w);
    p.input = { ...emptyInput(), aimX: 2000, aimY: 650 };
    for (let i = 0; i < 60; i++) step(w);
    const squad = squadOf(w, p.id);
    expect(squad.length).toBe(3);
    for (const op of squad) {
      expect(dist(foot(op), foot(p))).toBeLessThan(110);
      expect(foot(op).x).toBeLessThan(foot(p).x + 10); // trailing behind the direction you walked
    }
    // spread out, not stacked on one spot
    expect(dist(foot(squad[0]), foot(squad[1]))).toBeGreaterThan(20);
  });

  it('walks around walls to keep up', () => {
    const lvl = emptyLevel(2000, 1400);
    lvl.obstacles.push({ id: 1, kind: 'wall', x: 900, y: 400, w: 12, h: 600, hp: 0, maxHp: OBSTACLE_PROPS.wall.hp });
    const { w, p } = arena(lvl);
    applyChoice(p, { kind: 'newGun', gun: 'smg', name: '', desc: '', level: 1, maxLevel: 8 });
    step(w);
    // you teleport past the wall (as if you'd walked around it); they have to find a way
    placeAtFoot(p, { x: 1050, y: 700 });
    for (let i = 0; i < 60 * 8; i++) {
      p.input = { ...emptyInput(), aimX: 1500, aimY: 700 };
      step(w);
    }
    const op = squadOf(w, p.id)[0];
    expect(dist(foot(op), foot(p))).toBeLessThan(110);
    expect(foot(op).x).toBeGreaterThan(912);
  });

  it('the Medic joins when you take the Medic upgrade, with no gun', () => {
    const { w, p } = arena();
    applyChoice(p, { kind: 'newPassive', passive: 'regen', name: '', desc: '', level: 1, maxLevel: 5 });
    step(w);
    const medic = squadOf(w, p.id).find((o) => o.role === 'medic')!;
    expect(medic).toBeDefined();
    expect(medic.guns.length).toBe(0);
    p.hp = 50;
    for (let i = 0; i < 60; i++) step(w);
    expect(p.hp).toBeGreaterThan(50);
  });
});
