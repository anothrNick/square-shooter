import { describe, expect, it } from 'vitest';
import { newBrain } from '../src/shared/ai';
import { ENEMIES, spawnEnemy, SQUAD_AGILITY, SQUAD_EVERY } from '../src/shared/director';
import { BIOME_ORDER, emptyLevel, generateLevel, OBSTACLE_PROPS, type Level, type ObstacleKind } from '../src/shared/level';
import { rectsOverlap } from '../src/shared/math';
import { buildNav, findPath, isWalkable } from '../src/shared/nav';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, footbox, hasLineOfSight, pivot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

function levelWith(...obs: [ObstacleKind, number, number, number, number][]): Level {
  const l = emptyLevel(1600, 1000);
  obs.forEach(([kind, x, y, w, h], i) => {
    const hp = OBSTACLE_PROPS[kind].hp;
    l.obstacles.push({ id: i + 1, kind, x, y, w, h, hp, maxHp: hp });
  });
  return l;
}

describe('level generation', () => {
  for (let area = 0; area < BIOME_ORDER.length; area++) {
    it(`builds a playable ${BIOME_ORDER[area]} arena`, () => {
      for (const seed of [1, 2, 3, 99, 12345]) {
        const lvl = generateLevel(area, seed);
        expect(lvl.biome).toBe(BIOME_ORDER[area]);
        expect(lvl.obstacles.length).toBeGreaterThan(20);
        for (const o of lvl.obstacles) {
          expect(o.x).toBeGreaterThanOrEqual(0);
          expect(o.y).toBeGreaterThanOrEqual(0);
          expect(o.x + o.w).toBeLessThanOrEqual(lvl.width);
          expect(o.y + o.h).toBeLessThanOrEqual(lvl.height);
        }
        // spawn is clear, and enemies can spawn and reach the player from all around
        const w = createWorld(seed, lvl);
        expect(isWalkable(w.nav, lvl.playerSpawn)).toBe(true);
        expect(w.spawnPoints.length).toBeGreaterThan(100);
        for (let i = 0; i < 8; i++) {
          const sp = w.spawnPoints[Math.floor((i / 8) * w.spawnPoints.length)];
          expect(findPath(w.nav, sp, lvl.playerSpawn)).not.toBeNull();
        }
      }
    });
  }

  it('is deterministic per (area, seed)', () => {
    expect(JSON.stringify(generateLevel(2, 7))).toBe(JSON.stringify(generateLevel(2, 7)));
    expect(JSON.stringify(generateLevel(2, 7))).not.toBe(JSON.stringify(generateLevel(2, 8)));
  });

});

describe('cover', () => {
  it('walls stop movement and you slide along them', () => {
    const w = createWorld(1, levelWith(['wall', 400, 300, 12, 300]));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 350, y: 450 });
    p.input = { ...emptyInput(), moveX: 1, moveY: 0.5, aimX: 600, aimY: 400 };
    for (let i = 0; i < 120; i++) step(w);
    expect(footbox(p).x + footbox(p).w).toBeLessThanOrEqual(400);
    expect(foot(p).y).toBeGreaterThan(470); // kept sliding down the wall
  });

  it('walls stop bullets', () => {
    const w = createWorld(1, levelWith(['wall', 300, 200, 12, 300]));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(p, { x: 150, y: 350 });
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(e, { x: 500, y: 350 });
    expect(hasLineOfSight(w, p, e)).toBe(false);
    p.input = { ...emptyInput(), aimX: pivot(e).x, aimY: pivot(e).y + 15, fire: true };
    let impacts = 0;
    for (let i = 0; i < 60; i++) {
      step(w);
      impacts += w.events.filter((ev) => ev.type === 'impact').length;
    }
    expect(e.hp).toBe(e.maxHp);
    expect(impacts).toBeGreaterThan(0);
  });

  it('low cover: you can shoot over it from right behind it, but not through it from afar', () => {
    const w = createWorld(1, levelWith(['sandbags', 300, 330, 100, 14]));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 350, y: 355 }); // hugging the sandbags from below
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(e, { x: 350, y: 100 }); // far side
    expect(hasLineOfSight(w, p, e)).toBe(true);
    expect(hasLineOfSight(w, e, p)).toBe(false);
  });

  it('crates break and open up the nav grid', () => {
    const lvl = levelWith(['crate', 300, 300, 26, 26]);
    const w = createWorld(1, lvl);
    w.spawning = false;
    const center = { x: 313, y: 313 };
    expect(isWalkable(w.nav, center)).toBe(false);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 150, y: 313 });
    p.input = { ...emptyInput(), aimX: 313, aimY: 313 - 36, fire: true };
    let destroyed = false;
    for (let i = 0; i < 300 && !destroyed; i++) {
      step(w);
      destroyed = w.events.some((ev) => ev.type === 'destroy');
    }
    expect(destroyed).toBe(true);
    expect(w.level.obstacles.length).toBe(0);
    expect(isWalkable(w.nav, center)).toBe(true);
  });
});

describe('navigation', () => {
  it('finds a path around a wall', () => {
    const lvl = levelWith(['wall', 400, 100, 12, 700]);
    const nav = buildNav(lvl);
    const path = findPath(nav, { x: 200, y: 450 }, { x: 600, y: 450 })!;
    expect(path).not.toBeNull();
    // must detour past an end of the wall
    expect(path.some((p) => p.y < 100 || p.y > 800)).toBe(true);
    // and no straight segment of the path crosses the wall
    let prev = { x: 200, y: 450 };
    for (const p of path) {
      const box = { x: Math.min(prev.x, p.x), y: Math.min(prev.y, p.y), w: Math.abs(p.x - prev.x) + 1, h: Math.abs(p.y - prev.y) + 1 };
      if (box.x < 400 && box.x + box.w > 412) expect(rectsOverlap(box, { x: 400, y: 100, w: 12, h: 700 }) && (p.y > 100 && p.y < 800 && prev.y > 100 && prev.y < 800)).toBe(false);
      prev = p;
    }
  });

  it('enemies route around cover to get a shot', () => {
    const w = createWorld(3, levelWith(['wall', 400, 150, 12, 600]));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 300, y: 450 });
    p.hp = p.maxHp = 1e9;
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(e, { x: 520, y: 450 });
    e.brain = newBrain(w, e);
    expect(hasLineOfSight(w, e, p)).toBe(false);
    let saw = false;
    for (let i = 0; i < 60 * 15 && !saw; i++) {
      p.input = { ...emptyInput(), aimX: 0, aimY: 0 };
      step(w);
      saw = hasLineOfSight(w, e, p);
    }
    expect(saw).toBe(true);
  });
});

describe('horde navigation', () => {
  it('melee enemies walk around a wall to reach you', () => {
    const w = createWorld(3, levelWith(['wall', 400, 150, 12, 600]));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: [] });
    placeAtFoot(p, { x: 300, y: 450 });
    p.hp = p.maxHp = 1e9;
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: [], speed: 1, touchDamage: 1 });
    placeAtFoot(e, { x: 520, y: 450 });
    e.brain = newBrain(w, e);
    let reached = false;
    for (let i = 0; i < 60 * 20 && !reached; i++) {
      step(w);
      reached = Math.hypot(foot(e).x - foot(p).x, foot(e).y - foot(p).y) < 30;
    }
    expect(reached).toBe(true);
  });
});

describe('tactics', () => {
  function duel(obs: [ObstacleKind, number, number, number, number][], seconds: number, onTick?: (w: ReturnType<typeof createWorld>, p: ReturnType<typeof spawnHuman>, i: number) => void) {
    const w = createWorld(3, levelWith(...obs));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 400, y: 500 });
    p.hp = p.maxHp = 1e9;
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(e, { x: 720, y: 500 });
    e.brain = newBrain(w, e);
    const modes = new Set<string>();
    const goals = new Set<string>();
    let shots = 0;
    for (let i = 0; i < 60 * seconds; i++) {
      p.input = { ...emptyInput(), aimX: 0, aimY: 0 };
      onTick?.(w, p, i);
      step(w);
      modes.add(e.brain.mode);
      goals.add(`${Math.round(e.brain.goalX)},${Math.round(e.brain.goalY)}`);
      shots += w.events.filter((ev) => ev.type === 'shot' && ev.ownerId === e.id).length;
    }
    return { w, p, e, modes, goals, shots };
  }

  it('settles in behind low cover and shoots over it, where your shots mostly cannot reach', () => {
    // over the last few seconds, count the moments it's holding there with a shot while you have none
    let advantage = 0;
    const { e, modes, shots } = duel([['sandbags', 600, 470, 14, 70]], 12, (w, p, i) => {
      const en = w.humans.find((h) => h.team === 'enemy');
      if (i < 60 * 8 || !en) return;
      if (en.brain!.mode === 'hold' && hasLineOfSight(w, en, p) && !hasLineOfSight(w, p, en)) advantage++;
    });
    expect(modes.has('hold')).toBe(true);
    expect(shots).toBeGreaterThan(1);
    expect(foot(e).x).toBeGreaterThan(614); // on the far side of the sandbags
    expect(advantage).toBeGreaterThan(60); // more than a second of the last four
  });

  it('hides behind tall cover and peeks out to shoot', () => {
    const { modes, shots } = duel([['wall', 600, 440, 12, 120]], 20);
    expect(modes.has('hide')).toBe(true);
    expect(modes.has('peek')).toBe(true);
    expect(shots).toBeGreaterThan(0);
  });

  it('moves to new cover when you flank it', () => {
    let before = '';
    const { e, goals } = duel([['wall', 600, 440, 12, 120]], 10, (w, p, i) => {
      const en = w.humans.find((h) => h.team === 'enemy')!;
      if (i === 60 * 5) before = `${Math.round(en.brain!.goalX)},${Math.round(en.brain!.goalY)}`;
      if (i > 60 * 5 && i < 60 * 7) p.input = { ...emptyInput(), moveX: 1, moveY: 1, aimX: 0, aimY: 0 }; // walk around the wall
    });
    expect(goals.size).toBeGreaterThan(1);
    expect(`${Math.round(e.brain!.goalX)},${Math.round(e.brain!.goalY)}`).not.toBe(before);
  });
});

describe('sprinting enemies', () => {
  it('aggressive enemies sprint in from far away, then slow down to fight', () => {
    const w = createWorld(4, levelWith());
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 300, y: 500 });
    p.hp = p.maxHp = 1e9;
    const shotgunner = ENEMIES.find((e) => e.id === 'shotgunner')!;
    const e = spawnEnemy(w, shotgunner, { x: 1150, y: 500 });
    let sprinted = false;
    let shotWhileSprinting = false;
    for (let i = 0; i < 60 * 6; i++) {
      p.input = { ...emptyInput(), aimX: 0, aimY: 0 };
      step(w);
      if (e.sprinting) sprinted = true;
      if (e.sprinting && w.events.some((ev) => ev.type === 'shot' && ev.ownerId === e.id)) shotWhileSprinting = true;
    }
    expect(sprinted).toBe(true);
    expect(shotWhileSprinting).toBe(false);
    expect(Math.hypot(e.x - p.x, e.y - p.y)).toBeLessThan(400);
  });

  it('rushers charge when you reload', () => {
    const w = createWorld(4, levelWith());
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 300, y: 500 });
    p.hp = p.maxHp = 1e9;
    const shotgunner = ENEMIES.find((e) => e.id === 'shotgunner')!;
    const e = spawnEnemy(w, shotgunner, { x: 620, y: 500 });
    e.brain!.mode = 'hold';
    e.brain!.hasGoal = true;
    e.brain!.goalX = 620;
    e.brain!.goalY = 500;
    e.brain!.rethink = 99;
    p.guns[0].reloadTimer = 5; // caught reloading
    let rushed = false;
    for (let i = 0; i < 30 && !rushed; i++) {
      p.input = { ...emptyInput(), aimX: 0, aimY: 0 };
      step(w);
      rushed = (e.brain!.mode as string) === 'rush' && e.sprinting;
    }
    expect(rushed).toBe(true);
  });
});

describe('rolling enemies', () => {
  function underFire(kind: 'scout' | 'grunt') {
    const w = createWorld(6, levelWith());
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(p, { x: 300, y: 500 });
    p.hp = p.maxHp = 1e9;
    const def = ENEMIES.find((e) => e.id === kind)!;
    const e = spawnEnemy(w, def, { x: 650, y: 500 });
    e.hp = e.maxHp = 1e6;
    let rolls = 0;
    for (let i = 0; i < 60 * 6; i++) {
      const t = pivot(e);
      p.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
      step(w);
      if (w.events.some((ev) => ev.type === 'dodge' && ev.id === e.id)) rolls++;
    }
    return rolls;
  }

  it('agile types roll out of incoming fire; grunts never do', () => {
    expect(underFire('scout')).toBeGreaterThan(0);
    expect(underFire('grunt')).toBe(0);
  });

  it('enemies who arrive in a squad are trained to roll, whatever their type', () => {
    const w = createWorld(8, undefined, 0);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, w.level.playerSpawn);
    p.hp = p.maxHp = 1e9;
    w.runTime = SQUAD_EVERY - 0.5;
    const before = new Set(w.humans.map((h) => h.id));
    for (let i = 0; i < 60; i++) step(w);
    const squad = w.humans.filter((h) => h.team === 'enemy' && !before.has(h.id) && w.runTime > SQUAD_EVERY);
    expect(squad.length).toBeGreaterThan(0);
    expect(squad.some((h) => h.brain!.agility >= SQUAD_AGILITY)).toBe(true);
  });
});
