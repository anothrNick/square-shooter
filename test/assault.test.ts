import { describe, expect, it } from 'vitest';
import { assaultTarget, RUN_LENGTH, spawnTank, TANK_FROM } from '../src/shared/director';
import { emptyLevel, OBSTACLE_PROPS } from '../src/shared/level';
import { chooseUpgrade } from '../src/shared/progression';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, footbox, placeAtFoot, spawnHuman, step } from '../src/shared/world';

const enemies = (w: ReturnType<typeof createWorld>) => w.humans.filter((h) => h.team === 'enemy' && h.alive);

describe('final assault', () => {
  it('at the end of the run the floodgates open, and keep opening', () => {
    const w = createWorld(21, undefined, 0);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, w.level.playerSpawn);
    p.hp = p.maxHp = 1e9;
    w.runTime = RUN_LENGTH - 1;
    const before = enemies(w).length;
    let started = false;
    for (let i = 0; i < 60 * 20; i++) {
      step(w);
      if (w.phase === 'levelup') chooseUpgrade(w, p, 0);
      started ||= w.events.some((e) => e.type === 'assault');
    }
    expect(started).toBe(true);
    expect(w.director.assault).toBe(true);
    expect(enemies(w).length).toBeGreaterThan(before + 25);
    expect(assaultTarget(3)).toBeGreaterThan(assaultTarget(0));
    expect(w.humans.some((h) => h.kind === 'reaper')).toBe(false);
  });
});

describe('tanks', () => {
  function arena() {
    const lvl = emptyLevel(2400, 1600);
    lvl.obstacles.push({ id: 1, kind: 'crate', x: 1300, y: 780, w: 26, h: 26, hp: OBSTACLE_PROPS.crate.hp, maxHp: OBSTACLE_PROPS.crate.hp });
    const w = createWorld(13, lvl);
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(p, { x: 1000, y: 800 });
    p.hp = p.maxHp = 1e9;
    return { w, p };
  }

  it('roll in on schedule, with a cannon, a machine gun and a lot of health', () => {
    const w = createWorld(3, undefined, 1);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, w.level.playerSpawn);
    p.hp = p.maxHp = 1e9;
    w.runTime = TANK_FROM - 1;
    let announced = false;
    for (let i = 0; i < 120; i++) {
      step(w);
      if (w.phase === 'levelup') chooseUpgrade(w, p, 0);
      announced ||= w.events.some((e) => e.type === 'tank');
    }
    const tank = w.humans.find((h) => h.kind === 'tank')!;
    expect(announced).toBe(true);
    expect(tank.guns.map((g) => g.id)).toEqual(['cannon', 'mg']);
    expect(tank.maxHp).toBeGreaterThan(3000);
  });

  it('shells you with explosions you can see coming, and soaks up a lot of fire', () => {
    const { w, p } = arena();
    const tank = spawnTank(w, foot(p))!;
    placeAtFoot(tank, { x: 1400, y: 800 });
    let boom = false;
    let hurt = false;
    for (let i = 0; i < 60 * 10; i++) {
      p.input = { ...emptyInput(), aimX: tank.x + 8, aimY: tank.y + 30, fire: true };
      step(w);
      boom ||= w.events.some((e) => e.type === 'explosion');
      hurt ||= w.events.some((e) => e.type === 'hit' && e.targetId === p.id);
    }
    expect(boom).toBe(true);
    expect(hurt).toBe(true);
    expect(tank.hp).toBeLessThan(tank.maxHp); // your rounds hit its big hull…
    expect(tank.alive).toBe(true); // …but one rifle doesn't kill it in 10 seconds
  });

  it('crushes crates in its way and is solid to walk into', () => {
    const { w, p } = arena();
    const tank = spawnTank(w, foot(p))!;
    placeAtFoot(tank, { x: 1240, y: 793 });
    tank.brain = undefined;
    for (let i = 0; i < 90; i++) {
      tank.input = { ...emptyInput(), moveX: 1, aimX: 2000, aimY: 800 };
      step(w);
    }
    expect(w.level.obstacles.length).toBe(0);
    // walk straight into the parked tank: you stop at its hull
    tank.input = emptyInput();
    placeAtFoot(p, { x: foot(tank).x - 120, y: foot(tank).y });
    for (let i = 0; i < 120; i++) {
      p.input = { ...emptyInput(), moveX: 1, aimX: 2000, aimY: 800 };
      step(w);
    }
    expect(footbox(p).x + footbox(p).w).toBeLessThanOrEqual(footbox(tank).x + 1);
  });
});

describe('endgame supplies', () => {
  it('drops thin out in the final assault, and kills are worth less XP', async () => {
    const { lootFactor, ASSAULT_XP, damage } = await import('../src/shared/world');
    const { RUN_LENGTH, ENEMIES, spawnEnemy } = await import('../src/shared/director');
    const { emptyLevel } = await import('../src/shared/level');
    const kill = (assault: boolean) => {
      const w = createWorld(5, emptyLevel(2000, 1400));
      w.spawning = false;
      const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
      placeAtFoot(p, { x: 300, y: 300 });
      if (assault) {
        w.director.assault = true;
        w.runTime = RUN_LENGTH;
      }
      let supplies = 0;
      let xp = 0;
      for (let i = 0; i < 400; i++) {
        const e = spawnEnemy(w, ENEMIES[0], { x: 800 + (i % 20) * 30, y: 500 + Math.floor(i / 20) * 20 }, 1);
        const before = w.pickups.length;
        damage(w, e, 1e6, p.id, e.x, e.y);
        for (const k of w.pickups.slice(before)) {
          if (k.kind === 'xp') xp += k.value;
          else supplies++;
        }
      }
      return { supplies, xp, factor: lootFactor(w) };
    };
    const normal = kill(false);
    const late = kill(true);
    expect(normal.factor).toBe(1);
    expect(late.factor).toBeCloseTo(0.3, 5);
    expect(late.supplies).toBeLessThan(normal.supplies * 0.5);
    expect(late.xp).toBeLessThanOrEqual(Math.ceil(normal.xp * ASSAULT_XP) + 400 * 0.5);
    expect(late.xp).toBeLessThan(normal.xp * 0.7);
  });

  it('and keep thinning the longer the assault lasts, down to a floor', async () => {
    const { lootFactor } = await import('../src/shared/world');
    const { RUN_LENGTH } = await import('../src/shared/director');
    const w = createWorld(5);
    w.director.assault = true;
    w.runTime = RUN_LENGTH + 120;
    expect(lootFactor(w)).toBeCloseTo(0.2, 5);
    w.runTime = RUN_LENGTH + 600;
    expect(lootFactor(w)).toBeCloseTo(0.1, 5);
  });
});
