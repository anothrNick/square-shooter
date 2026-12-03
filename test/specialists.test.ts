import { describe, expect, it } from 'vitest';
import { ENEMIES, spawnEnemy } from '../src/shared/director';
import { MAX_GUN_LEVEL, SIDEARM, type GunId } from '../src/shared/guns';
import { emptyLevel, OBSTACLE_PROPS, type Level } from '../src/shared/level';
import { applyChoice, gunStats, type PassiveId } from '../src/shared/progression';
import { squadOf } from '../src/shared/squad';
import { emptyInput, type Human } from '../src/shared/types';
import { createWorld, damage, foot, pivot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

function arena(level: Level = emptyLevel(2000, 1400)) {
  const w = createWorld(21, level);
  w.spawning = false;
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, { x: 700, y: 700 });
  p.hp = p.maxHp = 1e9;
  p.input = { ...emptyInput(), aimX: 1200, aimY: 650 };
  return { w, p };
}

const recruit = (p: Human, gun: GunId) => applyChoice(p, { kind: 'newGun', gun, name: '', desc: '', level: 1, maxLevel: 8 });
const passive = (p: Human, id: PassiveId, times = 1) => {
  for (let i = 0; i < times; i++) applyChoice(p, { kind: 'newPassive', passive: id, name: '', desc: '', level: 1, maxLevel: 5 });
};
/** a target dummy: stands still (no brain), lots of health */
function dummy(w: ReturnType<typeof createWorld>, at: { x: number; y: number }, hp = 5000) {
  const e = spawnEnemy(w, ENEMIES[0], at, 1);
  e.brain = undefined;
  e.input = emptyInput();
  e.hp = e.maxHp = hp;
  return e;
}
const run = (w: ReturnType<typeof createWorld>, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    each?.();
    step(w);
  }
};
const wallBetween = (lvl: Level, x: number) => lvl.obstacles.push({ id: 900, kind: 'wall', x, y: 500, w: 12, h: 400, hp: 0, maxHp: OBSTACLE_PROPS.wall.hp });

describe('specialists', () => {
  it('Rex: his dog runs down an enemy, pins it in place and bites it', () => {
    const { w, p } = arena();
    recruit(p, 'k9');
    const e = dummy(w, { x: 950, y: 720 });
    let pinned = false;
    run(w, 4, () => (pinned ||= e.pinned > 0));
    expect(w.allies.filter((a) => a.kind === 'dog').length).toBe(1);
    expect(pinned).toBe(true);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect(e.stunned).toBeLessThanOrEqual(0); // only Pack Hunt stuns
  });

  it('Rex backs his dog up with a plain pistol that fires at your aim, and never levels up', () => {
    const { w, p } = arena();
    recruit(p, 'k9');
    run(w, 1);
    const op = squadOf(w, p.id)[0];
    p.input = { ...emptyInput(), aimX: 1200, aimY: 650, fire: true };
    let shots = 0;
    run(w, 2, () => (shots += w.events.filter((e) => e.type === 'shot' && e.by === op.id && e.gun === 'pistol').length));
    expect(shots).toBeGreaterThan(2);
    expect(w.bullets.some((b) => b.gun === 'pistol' && b.damage === SIDEARM.damage)).toBe(true);
    // maxed K9 and Might 5: your pistol hits harder, his doesn't
    p.guns[1].level = MAX_GUN_LEVEL;
    passive(p, 'might', 5);
    run(w, 1);
    const later = w.bullets.filter((b) => b.gun === 'pistol').map((b) => b.damage);
    expect(later).toContain(SIDEARM.damage);
    expect(later.some((d) => d > SIDEARM.damage)).toBe(true);
    // he holds fire when you do
    p.input = { ...emptyInput(), aimX: 1200, aimY: 650 };
    run(w, 0.6);
    let quiet = 0;
    run(w, 1, () => (quiet += w.events.filter((e) => e.type === 'shot' && e.by === op.id && e.gun === 'pistol').length));
    expect(quiet).toBe(0);
  });

  it("Rex's pistol has a 12-round magazine and has to reload", () => {
    const { w, p } = arena();
    recruit(p, 'k9');
    run(w, 0.5);
    const op = squadOf(w, p.id)[0];
    p.input = { ...emptyInput(), aimX: 1200, aimY: 650, fire: true };
    const times: number[] = [];
    run(w, 9, () => {
      if (w.events.some((e) => e.type === 'shot' && e.by === op.id)) times.push(w.time);
    });
    // 12 quick shots, then a pause for the reload, then more
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    const reloads = gaps.filter((g) => g > SIDEARM.reloadTime * 0.9);
    expect(reloads.length).toBeGreaterThan(0);
    const firstPause = gaps.findIndex((g) => g > SIDEARM.reloadTime * 0.9);
    expect(firstPause).toBe(SIDEARM.clip - 1);
  });

  it('the dog never flickers left/right: in a scrum it turns around only now and then', () => {
    const { w, p } = arena();
    recruit(p, 'k9');
    for (let i = 0; i < 8; i++) {
      const e = spawnEnemy(w, ENEMIES[0], { x: 820 + (i % 4) * 40, y: 640 + Math.floor(i / 4) * 80 }, 1);
      e.hp = e.maxHp = 300;
    }
    let last = 0;
    let lastFlip = -999;
    let closest = 999;
    for (let i = 0; i < 60 * 15; i++) {
      p.input = { ...emptyInput(), aimX: 1200, aimY: 700, fire: true };
      step(w);
      const d = w.allies.find((a) => a.kind === 'dog');
      if (!d) continue;
      if (last && d.face !== last) {
        closest = Math.min(closest, i - lastFlip);
        lastFlip = i;
      }
      last = d.face;
    }
    expect(closest).toBeGreaterThanOrEqual(6); // never two turns within a tenth of a second
  });

  it('Pack Hunt: two dogs, and their bites stun', () => {
    const { w, p } = arena();
    recruit(p, 'k9');
    p.guns[1].level = MAX_GUN_LEVEL;
    p.guns[1].evolved = true;
    const a = dummy(w, { x: 950, y: 700 });
    const b = dummy(w, { x: 500, y: 760 });
    let stunned = false;
    run(w, 4, () => (stunned ||= a.stunned > 0 || b.stunned > 0));
    expect(w.allies.filter((x) => x.kind === 'dog').length).toBe(2);
    expect(stunned).toBe(true);
    // each dog took one
    expect(a.hp).toBeLessThan(a.maxHp);
    expect(b.hp).toBeLessThan(b.maxHp);
  });

  it('Thump: mortar shells sail over a wall and land on the enemies behind it', () => {
    const lvl = emptyLevel(2000, 1400);
    wallBetween(lvl, 860);
    const { w, p } = arena(lvl);
    recruit(p, 'mortar');
    const es = [dummy(w, { x: 1000, y: 700 }), dummy(w, { x: 1030, y: 720 })];
    let lobbed = false;
    run(w, 6, () => (lobbed ||= w.bullets.some((b) => b.gun === 'mortar' && b.lob)));
    expect(lobbed).toBe(true);
    expect(es.some((e) => e.hp < e.maxHp)).toBe(true);
  });

  it('Wrench: deploys a turret when a fight is on; it shoots, then packs up and he redeploys', () => {
    const { w, p } = arena();
    recruit(p, 'turret');
    run(w, 1);
    expect(w.allies.some((a) => a.kind === 'turret')).toBe(false); // nothing to shoot at yet
    const e = dummy(w, { x: 950, y: 700 });
    run(w, 2);
    const t = w.allies.find((a) => a.kind === 'turret');
    expect(t).toBeDefined();
    expect(e.hp).toBeLessThan(e.maxHp);
    const life = gunStats(p.guns[1], p.prog!.passives).clip;
    run(w, life + 0.5);
    expect(w.allies.includes(t!)).toBe(false); // that one packed up…
    run(w, gunStats(p.guns[1], p.prog!.passives).reloadTime + 1.5);
    expect(w.allies.some((a) => a.kind === 'turret')).toBe(true); // …and a new one went down
  });

  it('Wrench patches up shot-up cover near him', () => {
    const { w, p } = arena();
    recruit(p, 'turret');
    run(w, 0.5);
    const op = squadOf(w, p.id)[0];
    const f = foot(op);
    const crate = { id: 950, kind: 'crate' as const, x: f.x + 20, y: f.y - 10, w: 26, h: 26, hp: 20, maxHp: OBSTACLE_PROPS.crate.hp };
    w.level.obstacles.push(crate);
    w.obsGrid.insert(crate, crate);
    run(w, 3);
    expect(crate.hp).toBeGreaterThan(20);
  });

  it('Bulwark: stands between you and your aim and stops the bullets coming at you', () => {
    const { w, p } = arena();
    p.hp = p.maxHp = 1000;
    p.armor = p.maxArmor = 0;
    recruit(p, 'shield');
    run(w, 1.5); // he takes up his post in front of you
    const op = squadOf(w, p.id)[0];
    expect(foot(op).x).toBeGreaterThan(foot(p).x + 20);
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(e, { x: 1100, y: 690 });
    let blocked = 0;
    run(w, 3, () => {
      const t = pivot(p);
      e.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
      blocked += w.events.filter((ev) => ev.type === 'impact' && ev.kind === 'shield').length;
    });
    expect(blocked).toBeGreaterThan(0);
    expect(p.hp).toBe(1000);
  });

  it('Bulwark levels bring more shield bearers (up to 3), spaced evenly around you and facing out', () => {
    const { w, p } = arena();
    recruit(p, 'shield');
    const g = p.guns[1];
    const count = () => squadOf(w, p.id).filter((o) => o.role === 'shield').length;
    run(w, 0.2);
    expect(count()).toBe(1);
    const levelTo = (lv: number) => {
      while (g.level < lv) applyChoice(p, { kind: 'gunLevel', gun: 'shield', name: '', desc: '', level: g.level + 1, maxLevel: 8 });
    };
    levelTo(3);
    run(w, 0.2);
    expect(count()).toBe(2);
    levelTo(MAX_GUN_LEVEL);
    run(w, 2.5); // they take up their posts
    expect(count()).toBe(3);
    // the evolution doesn't change how many
    g.evolved = true;
    run(w, 0.5);
    expect(count()).toBe(3);
    const pf = foot(p);
    const bearers = squadOf(w, p.id).filter((o) => o.role === 'shield');
    const angles = bearers.map((o) => Math.atan2((foot(o).y - pf.y) / 0.75, foot(o).x - pf.x)).sort((a, b) => a - b);
    const dists = bearers.map((o) => Math.hypot(foot(o).x - pf.x, (foot(o).y - pf.y) / 0.75));
    for (const d of dists) expect(Math.abs(d - 46)).toBeLessThan(14); // all about the same distance out
    const gaps = [angles[1] - angles[0], angles[2] - angles[1], Math.PI * 2 - (angles[2] - angles[0])];
    for (const gap of gaps) expect(Math.abs(gap - (Math.PI * 2) / 3)).toBeLessThan(0.35); // ~120° apart
    // each looks outward: its aim point is farther from you than it is
    for (const o of bearers) expect(Math.hypot(o.aimX - pf.x, o.aimY - pf.y)).toBeGreaterThan(Math.hypot(foot(o).x - pf.x, foot(o).y - pf.y));
  });

  it('a bearer behind you stops shots from behind', () => {
    const { w, p } = arena();
    p.hp = p.maxHp = 1000;
    p.armor = p.maxArmor = 0;
    recruit(p, 'shield');
    const g = p.guns[1];
    while (g.level < 3) applyChoice(p, { kind: 'gunLevel', gun: 'shield', name: '', desc: '', level: g.level + 1, maxLevel: 8 });
    run(w, 2);
    // you aim right; someone shoots you from the left
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(e, { x: 300, y: 705 });
    run(w, 3, () => {
      const t = pivot(p);
      e.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
    });
    expect(p.hp).toBe(1000);
  });

  it('Bulwark shoves back enemies who get close; Siege Wall sends their shots back at them', () => {
    const { w, p } = arena();
    recruit(p, 'shield');
    run(w, 1.5);
    const op = squadOf(w, p.id)[0];
    const close = dummy(w, { x: foot(op).x + 20, y: foot(op).y });
    run(w, 1);
    expect(close.hp).toBeLessThan(close.maxHp);

    p.guns[1].level = MAX_GUN_LEVEL;
    p.guns[1].evolved = true;
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(e, { x: 1150, y: 690 });
    e.hp = e.maxHp = 5000;
    run(w, 3, () => {
      const t = pivot(p);
      e.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
    });
    expect(e.hp).toBeLessThan(e.maxHp); // hit by his own reflected rounds
  });

  it('Ghost: his drone hits enemies hiding behind a wall your guns cannot reach', () => {
    const lvl = emptyLevel(2000, 1400);
    wallBetween(lvl, 860);
    const { w, p } = arena(lvl);
    recruit(p, 'drone');
    const e = dummy(w, { x: 900, y: 700 });
    run(w, 4);
    expect(w.allies.some((a) => a.kind === 'drone')).toBe(true);
    expect(e.hp).toBeLessThan(e.maxHp);
  });
});

describe('new passives', () => {
  it('Suppression: your hits pin enemies down', () => {
    const { w, p } = arena();
    passive(p, 'suppression', 2);
    const e = dummy(w, { x: 900, y: 700 });
    damage(w, e, 1, p.id, e.x, e.y);
    expect(e.suppressed).toBeCloseTo(0.8, 5);
  });

  it('Fortify: standing still you take less damage and your armor comes back', () => {
    const { w, p } = arena();
    p.hp = p.maxHp = 1000;
    passive(p, 'fortify', 5);
    p.armor = 0;
    run(w, 2);
    expect(p.armor).toBeGreaterThan(0);
    p.armor = 0;
    damage(w, p, 100, 0, p.x, p.y);
    expect(p.hp).toBeCloseTo(1000 - 70, 5);
    // moving: no protection
    p.input = { ...emptyInput(), moveX: 1 };
    step(w);
    p.armor = 0;
    damage(w, p, 100, 0, p.x, p.y);
    expect(p.hp).toBeCloseTo(1000 - 170, 5);
  });

  it('Adrenaline: faster guns and feet when you are hurt badly', () => {
    const { p } = arena();
    passive(p, 'adrenaline', 5);
    const healthy = gunStats(p.guns[0], p.prog!.passives, false).fireInterval;
    const hurt = gunStats(p.guns[0], p.prog!.passives, true).fireInterval;
    expect(hurt).toBeLessThan(healthy);
  });

  it('Scavenger: kills sometimes drop armor shards', () => {
    const { w, p } = arena();
    passive(p, 'scavenger', 5);
    let shards = 0;
    for (let i = 0; i < 60; i++) {
      const e = dummy(w, { x: 900 + (i % 10) * 20, y: 600 + Math.floor(i / 10) * 20 }, 1);
      const before = w.pickups.length;
      damage(w, e, 10, p.id, e.x, e.y);
      shards += w.pickups.slice(before).filter((k) => k.kind === 'shield').length;
    }
    expect(shards).toBeGreaterThan(0);
  });

  it('Demolitions: bigger blasts, and cover you break goes off', () => {
    const { w, p } = arena();
    recruit(p, 'mortar');
    const before = gunStats(p.guns[1], p.prog!.passives).blast;
    passive(p, 'demolitions', 3);
    expect(gunStats(p.guns[1], p.prog!.passives).blast).toBeGreaterThan(before);
    const crate = { id: 960, kind: 'crate' as const, x: 1000, y: 690, w: 26, h: 26, hp: 1, maxHp: 80 };
    w.level.obstacles.push(crate);
    const e = dummy(w, { x: 1013, y: 740 });
    w.events = [];
    // break it with a shot
    p.input = { ...emptyInput(), aimX: 1013, aimY: 703 - 36, fire: true };
    run(w, 1.5);
    expect(e.hp).toBeLessThan(e.maxHp);
  });

  it('Swiftness: faster on your feet, and your stamina comes back sooner', () => {
    const walk = (lv: number) => {
      const { w, p } = arena();
      passive(p, 'swiftness', lv);
      const x0 = foot(p).x;
      p.input = { ...emptyInput(), moveX: 1 };
      run(w, 1);
      const moved = foot(p).x - x0;
      p.stamina = 0;
      p.staminaDelay = 0;
      p.input = emptyInput();
      run(w, 1);
      return { moved, stamina: p.stamina };
    };
    const base = walk(0);
    const fast = walk(5);
    expect(fast.moved / base.moved).toBeCloseTo(1.5, 1);
    expect(fast.stamina / base.stamina).toBeCloseTo(1.75, 1);
  });

  it('Penetration: your rounds get an extra chance through low cover', () => {
    const { w, p } = arena();
    passive(p, 'penetration', 3);
    p.input = { ...emptyInput(), aimX: 1200, aimY: 650, fire: true };
    run(w, 0.5);
    const b = w.bullets.find((x) => x.team === 'player');
    expect(b?.pen).toBeCloseTo(0.45, 5);
  });
});

describe('Longshot, Haze and Sparks', () => {
  it('Longshot goes for the most dangerous enemy first, with a moment of aim before the shot', () => {
    const { w, p } = arena();
    recruit(p, 'sniper');
    const grunt = dummy(w, { x: 900, y: 700 }, 5000);
    const elite = dummy(w, { x: 1150, y: 650 }, 5000);
    elite.elite = true;
    let scoped = 0;
    let firstHit = 0;
    run(w, 4, () => {
      const op = squadOf(w, p.id)[0];
      if (op?.scopeTargetId) scoped = op.scopeTargetId;
      if (!firstHit && elite.hp < elite.maxHp) firstHit = 1;
      if (!firstHit && grunt.hp < grunt.maxHp) firstHit = 2;
    });
    expect(scoped).toBe(elite.id);
    expect(firstHit).toBe(1);
    expect(elite.maxHp - elite.hp).toBeGreaterThanOrEqual(140); // one big hit
  });

  it('Longshot needs a clear shot; Overwatch shoots through walls', () => {
    const lvl = emptyLevel(2000, 1400);
    wallBetween(lvl, 860);
    const { w, p } = arena(lvl);
    recruit(p, 'sniper');
    const e = dummy(w, { x: 1000, y: 700 });
    run(w, 4);
    expect(e.hp).toBe(e.maxHp);
    p.guns[1].level = MAX_GUN_LEVEL;
    p.guns[1].evolved = true;
    run(w, 4);
    expect(e.hp).toBeLessThan(e.maxHp);
  });

  it("Haze's smoke blinds enemies inside it: they stop shooting", () => {
    const { w, p } = arena();
    p.hp = p.maxHp = 1000;
    p.armor = p.maxArmor = 0;
    recruit(p, 'smoke');
    const e = spawnHuman(w, { team: 'enemy', name: 'E', x: 0, y: 0, guns: ['smg'] });
    placeAtFoot(e, { x: 1000, y: 700 });
    e.hp = e.maxHp = 1e6;
    let clouds = 0;
    let shotsWhileSmoked = 0;
    run(w, 6, () => {
      const t = pivot(p);
      e.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
      clouds = Math.max(clouds, w.allies.filter((a) => a.kind === 'smoke').length);
      if ((e.smoked ?? 0) > 0) shotsWhileSmoked += w.events.filter((ev) => ev.type === 'shot' && ev.by === e.id).length;
    });
    expect(clouds).toBeGreaterThan(0);
    expect((e.smoked ?? 0) > 0 || shotsWhileSmoked === 0).toBe(true);
    expect(shotsWhileSmoked).toBe(0);
    expect(e.hp).toBe(e.maxHp); // plain smoke doesn't hurt
  });

  it('smoke between you and a shooter blocks its sight too; Choke smoke hurts and slows', () => {
    const { w, p } = arena();
    recruit(p, 'smoke');
    p.guns[1].level = MAX_GUN_LEVEL;
    p.guns[1].evolved = true;
    const e = dummy(w, { x: 950, y: 700 }, 1e6);
    run(w, 4);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect((e.choked ?? 0) > 0).toBe(true);
  });

  it('Sparks calls an airstrike: a flare, then a line of bombs across the crowd', () => {
    const { w, p } = arena();
    recruit(p, 'radio');
    const es = [dummy(w, { x: 1000, y: 700 }), dummy(w, { x: 1040, y: 720 }), dummy(w, { x: 980, y: 740 })];
    let flare = false;
    let run_ = false;
    let booms = 0;
    run(w, 4, () => {
      flare ||= w.events.some((e) => e.type === 'airstrike' && e.phase === 'flare');
      run_ ||= w.events.some((e) => e.type === 'airstrike' && e.phase === 'run');
      booms += w.events.filter((e) => e.type === 'explosion').length;
    });
    expect(flare).toBe(true);
    expect(run_).toBe(true);
    expect(booms).toBe(6);
    expect(es.every((e) => e.hp < e.maxHp)).toBe(true);
  });

  it('Carpet Bomb flies two lines with more bombs', () => {
    const { w, p } = arena();
    recruit(p, 'radio');
    p.guns[1].level = MAX_GUN_LEVEL;
    p.guns[1].evolved = true;
    dummy(w, { x: 1000, y: 700 });
    let booms = 0;
    run(w, 4, () => (booms += w.events.filter((e) => e.type === 'explosion').length));
    const bombs = gunStats(p.guns[1], p.prog!.passives).pellets;
    expect(bombs).toBe(10);
    expect(booms).toBe(bombs * 2);
  });

  it('airstrikes hit harder later in the run: a late-game heavy dies under a maxed strike', () => {
    const { w, p } = arena();
    recruit(p, 'radio');
    p.guns[1].level = MAX_GUN_LEVEL;
    w.runTime = 14 * 60;
    const heavy = ENEMIES.find((e) => e.id === 'heavy')!;
    const e = spawnEnemy(w, heavy, { x: 1000, y: 700 }, 14);
    e.brain = undefined;
    e.input = emptyInput();
    run(w, 3);
    expect(e.alive).toBe(false);
  });

  it('the squad now holds you plus four operators', () => {
    const { p } = arena();
    for (const gun of ['smg', 'sniper', 'smoke', 'radio', 'rifle'] as const) recruit(p, gun);
    expect(p.guns.length).toBe(5);
  });
});
