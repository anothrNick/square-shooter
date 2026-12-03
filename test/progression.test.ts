import { describe, expect, it } from 'vitest';
import { spawnEnemy, ENEMIES } from '../src/shared/director';
import { EVOLUTIONS, MAX_GUN_LEVEL } from '../src/shared/guns';
import { emptyLevel } from '../src/shared/level';
import { applyChoice, banishChoice, choiceKey, choicePool, chooseUpgrade, gunStats, MAX_GUNS, MEDIC_MAX_LEVEL, medicStats, openChest, PASSIVE_ORDER, rerollChoices, rollChoices, skipLevelUp, skipRefund, xpForLevel } from '../src/shared/progression';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, MAX_GEMS, placeAtFoot, spawnHuman, spawnPickup, step } from '../src/shared/world';

function arena() {
  const w = createWorld(3, emptyLevel());
  w.spawning = false;
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, { x: 800, y: 500 });
  p.input = { ...emptyInput(), aimX: 900, aimY: 450 };
  return { w, p };
}

describe('xp and level ups', () => {
  it('walking over gems levels you up and pauses for a choice', () => {
    const { w, p } = arena();
    const f = foot(p);
    spawnPickup(w, 'xp', f.x + 30, f.y, xpForLevel(1));
    for (let i = 0; i < 30 && w.phase === 'playing'; i++) step(w);
    expect(p.prog!.level).toBe(2);
    expect(w.phase).toBe('levelup');
    expect(p.prog!.choices!.length).toBeGreaterThanOrEqual(3);
    // the run is paused while choosing
    const t = w.runTime;
    step(w);
    expect(w.runTime).toBe(t);
    expect(chooseUpgrade(w, p, 0)).toBe(true);
    expect(w.phase).toBe('playing');
  });

  it('gems out of reach stay put; the magnet pulls them all', () => {
    const { w, p } = arena();
    const f = foot(p);
    spawnPickup(w, 'xp', f.x + 600, f.y, 1);
    spawnPickup(w, 'magnet', f.x + 20, f.y, 1);
    for (let i = 0; i < 10; i++) step(w);
    expect(w.pickups.find((x) => x.kind === 'xp')!.pull).toBe(true);
    for (let i = 0; i < 120; i++) step(w);
    expect(w.pickups.length).toBe(0);
  });

  it('hearts heal and shields add armor, capped at max', () => {
    const { w, p } = arena();
    p.hp = 50;
    const f = foot(p);
    spawnPickup(w, 'heart', f.x + 10, f.y, 30);
    spawnPickup(w, 'shield', f.x - 10, f.y, 999);
    for (let i = 0; i < 20; i++) step(w);
    expect(p.hp).toBe(80);
    expect(p.armor).toBe(p.maxArmor);
  });

  it('too many gems merge into older ones', () => {
    const { w } = arena();
    for (let i = 0; i < MAX_GEMS; i++) spawnPickup(w, 'xp', 50 + (i % 30) * 10, 100 + Math.floor(i / 30) * 10, 1);
    const e = spawnEnemy(w, ENEMIES[0], { x: 1400, y: 900 });
    e.hp = 1;
    e.xpValue = 5;
    e.brain = undefined; // hold still
    p_kill(w, e);
    expect(w.pickups.filter((x) => x.kind === 'xp').length).toBe(MAX_GEMS);
    expect(w.pickups[0].value).toBe(6);
  });
});

function p_kill(w: ReturnType<typeof createWorld>, e: ReturnType<typeof spawnHuman>) {
  const p = w.humans.find((h) => h.team === 'player')!;
  p.input = { ...emptyInput(), aimX: e.x + 8, aimY: e.y + 15, fire: true };
  for (let i = 0; i < 120 && e.alive; i++) step(w);
  expect(e.alive).toBe(false);
}

describe('choices', () => {
  const rand = (seed = 1) => {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  };

  it('offers distinct cards', () => {
    const { p } = arena();
    for (let i = 0; i < 20; i++) {
      const cs = rollChoices(p, rand(i + 1));
      expect(new Set(cs.map((c) => c.kind + c.gun + c.passive)).size).toBe(cs.length);
    }
  });

  it('leans toward what you already own', () => {
    const { p } = arena();
    applyChoice(p, { kind: 'newPassive', passive: 'might', name: '', desc: '', level: 1, maxLevel: 5 });
    const pool = choicePool(p);
    const weight = (pred: (c: (typeof pool)[number]['c']) => boolean) => pool.find((x) => pred(x.c))!.weight;
    expect(weight((c) => c.kind === 'gunLevel' && c.gun === 'pistol')).toBeGreaterThan(weight((c) => c.kind === 'newGun' && c.gun === 'smg'));
    expect(weight((c) => c.kind === 'passiveLevel' && c.passive === 'might')).toBeGreaterThan(weight((c) => c.kind === 'newPassive' && c.passive === 'growth'));
    // the shotgun evolves with Might, so it's a likelier new gun than the SMG
    expect(weight((c) => c.kind === 'newGun' && c.gun === 'shotgun')).toBeGreaterThan(weight((c) => c.kind === 'newGun' && c.gun === 'smg'));
    // Haste is the pistol's partner
    expect(weight((c) => c.kind === 'newPassive' && c.passive === 'haste')).toBeGreaterThan(weight((c) => c.kind === 'newPassive' && c.passive === 'growth'));
  });

  it('stops offering new guns when your slots are full, and maxed items disappear', () => {
    const { p } = arena();
    for (const gun of ['smg', 'shotgun', 'rifle', 'flamer'] as const) applyChoice(p, { kind: 'newGun', gun, name: '', desc: '', level: 1, maxLevel: 8 });
    expect(p.guns.length).toBe(MAX_GUNS);
    p.guns[0].level = MAX_GUN_LEVEL;
    const pool = choicePool(p);
    expect(pool.some((x) => x.c.kind === 'newGun')).toBe(false);
    expect(pool.some((x) => x.c.kind === 'gunLevel' && x.c.gun === 'pistol')).toBe(false);
  });

  it('levels make guns stronger; max level plus the partner passive offers an evolution', () => {
    const { w, p } = arena();
    const base = gunStats(p.guns[0]);
    p.guns[0].level = MAX_GUN_LEVEL;
    const maxed = gunStats(p.guns[0]);
    expect(maxed.pellets).toBe(base.pellets + 2);
    expect(maxed.damage).toBeGreaterThan(base.damage * 1.7);
    expect(choicePool(p).some((x) => x.c.kind === 'evolve')).toBe(false);
    applyChoice(p, { kind: 'newPassive', passive: 'haste', name: '', desc: '', level: 1, maxLevel: 5 });
    const evo = choicePool(p).find((x) => x.c.kind === 'evolve')!;
    expect(evo.c.gun).toBe('pistol');
    w.phase = 'levelup';
    p.prog!.pending = 1;
    p.prog!.choices = [evo.c];
    chooseUpgrade(w, p, 0);
    expect(p.guns[0].evolved).toBe(true);
    expect(gunStats(p.guns[0], p.prog!.passives).name).toBe('Twin Fang');
  });

  it('skipping refunds part of the XP that level cost', () => {
    const { w, p } = arena();
    const f = foot(p);
    spawnPickup(w, 'xp', f.x + 20, f.y, xpForLevel(1) + xpForLevel(2) - 1); // level 2, one XP short of 3
    for (let i = 0; i < 30 && w.phase === 'playing'; i++) step(w);
    expect(w.phase).toBe('levelup');
    const before = p.prog!.xp;
    const level0 = p.prog!.level;
    const refund = skipRefund(p);
    expect(refund).toBeGreaterThan(0);
    expect(skipLevelUp(w, p)).toBe(true);
    // the refund lands on your XP bar; here it tips you straight into the next level-up
    let total = p.prog!.xp;
    for (let l = level0; l < p.prog!.level; l++) total += xpForLevel(l);
    expect(total).toBeCloseTo(before + refund, 5);
    expect(p.prog!.level).toBe(3);
    expect(w.phase).toBe('levelup');
  });

  it('banishing removes an item for the run, replaces the card, and runs out', () => {
    const { w, p } = arena();
    p.prog!.pending = 1;
    w.phase = 'levelup';
    p.prog!.choices = rollChoices(p, rand(3));
    let used = 0;
    for (let tries = 0; tries < 20 && used < 5; tries++) {
      const cs = p.prog!.choices!;
      const i = cs.findIndex((c) => c.kind === 'newGun' || c.kind === 'newPassive');
      if (i < 0) {
        rerollChoices(w, p);
        continue;
      }
      const key = choiceKey(cs[i]);
      const ok = banishChoice(w, p, i);
      if (!ok) break;
      used++;
      expect(p.prog!.banished).toContain(key);
      expect(p.prog!.choices!.some((c) => choiceKey(c) === key)).toBe(false);
      expect(choicePool(p).some((x) => choiceKey(x.c) === key)).toBe(false);
    }
    expect(used).toBe(3);
    expect(p.prog!.banishes).toBe(0);
  });

  it("can't banish levels for something you already own", () => {
    const { w, p } = arena();
    p.prog!.pending = 1;
    w.phase = 'levelup';
    p.prog!.choices = [{ kind: 'gunLevel', gun: 'pistol', name: '', desc: '', level: 2, maxLevel: 8 }];
    expect(banishChoice(w, p, 0)).toBe(false);
  });

  it('offers a patch-up card that restores a portion of health, likelier the more hurt you are', () => {
    const { p } = arena();
    expect(choicePool(p).some((x) => x.c.kind === 'heal')).toBe(false); // full health: not offered
    p.hp = 80;
    const lightly = choicePool(p).find((x) => x.c.kind === 'heal')!;
    p.hp = 25;
    const badly = choicePool(p).find((x) => x.c.kind === 'heal')!;
    expect(lightly).toBeDefined();
    expect(badly.weight).toBeGreaterThan(lightly.weight);
    applyChoice(p, badly.c);
    expect(p.hp).toBeCloseTo(25 + p.maxHp * 0.3, 5); // a portion, not a full heal
    p.hp = p.maxHp - 5;
    applyChoice(p, badly.c);
    expect(p.hp).toBe(p.maxHp); // never past max
    // and armor gets the same treatment
    p.armor = 0;
    const plates = choicePool(p).find((x) => x.c.kind === 'armor')!;
    applyChoice(p, plates.c);
    expect(p.armor).toBeCloseTo(p.maxArmor * 0.5, 5);
  });

  it('the Medic is a squad operator: takes a slot, levels up, and evolves with Vitality', () => {
    const { w, p } = arena();
    expect(PASSIVE_ORDER).not.toContain('regen'); // he's no longer a passive
    const join = choicePool(p).find((x) => x.c.kind === 'newMedic')!;
    expect(join).toBeDefined();
    applyChoice(p, join.c);
    expect(p.prog!.medic).toEqual({ level: 1, evolved: false });
    // you + 3 gun operators + Doc = a full squad: no more new guns on offer
    for (const gun of ['smg', 'shotgun', 'rifle'] as const) applyChoice(p, { kind: 'newGun', gun, name: '', desc: '', level: 1, maxLevel: 8 });
    expect(choicePool(p).some((x) => x.c.kind === 'newGun')).toBe(false);
    applyChoice(p, { kind: 'newGun', gun: 'flamer', name: '', desc: '', level: 1, maxLevel: 8 });
    expect(p.guns.length).toBe(4);
    // levels make him heal faster (and repair armor later on)
    const lv1 = medicStats(p.prog)!;
    p.prog!.medic!.level = MEDIC_MAX_LEVEL;
    const lv8 = medicStats(p.prog)!;
    expect(lv8.hps).toBeGreaterThan(lv1.hps * 2);
    expect(lv8.aps).toBeGreaterThan(0);
    // max level + Vitality: the evolution card shows up, and taking it doubles his healing
    expect(choicePool(p).some((x) => x.c.kind === 'evolve' && x.c.medic)).toBe(false);
    applyChoice(p, { kind: 'newPassive', passive: 'vitality', name: '', desc: '', level: 1, maxLevel: 5 });
    const evo = choicePool(p).find((x) => x.c.kind === 'evolve' && x.c.medic)!;
    expect(evo).toBeDefined();
    w.phase = 'levelup';
    p.prog!.pending = 1;
    p.prog!.choices = [evo.c];
    chooseUpgrade(w, p, 0);
    expect(p.prog!.medic!.evolved).toBe(true);
    expect(medicStats(p.prog)!.hps).toBeCloseTo(lv8.hps * 2, 5);
  });

  it('a chest can evolve a ready Medic', () => {
    const { w, p } = arena();
    p.prog!.medic = { level: MEDIC_MAX_LEVEL, evolved: false };
    applyChoice(p, { kind: 'newPassive', passive: 'vitality', name: '', desc: '', level: 1, maxLevel: 5 });
    const f = foot(p);
    spawnPickup(w, 'chest', f.x + 10, f.y, 1);
    for (let i = 0; i < 10; i++) step(w);
    // the run pauses on the evolution card; nothing happens until you take it
    expect(w.phase).toBe('levelup');
    expect(p.prog!.chest).toBe(true);
    expect(p.prog!.choices!.map((c) => c.kind)).toEqual(['evolve']);
    expect(p.prog!.medic!.evolved).toBe(false);
    chooseUpgrade(w, p, 0);
    expect(p.prog!.medic!.evolved).toBe(true);
    expect(w.phase).toBe('playing');
  });

  it('rerolls are limited', () => {
    const { w, p } = arena();
    p.prog!.pending = 1;
    w.phase = 'levelup';
    p.prog!.choices = rollChoices(p, rand());
    let n = 0;
    while (rerollChoices(w, p)) n++;
    expect(n).toBe(3);
  });

  it('elites drop a chest that evolves a ready gun', () => {
    const { w, p } = arena();
    p.guns[0].level = MAX_GUN_LEVEL;
    applyChoice(p, { kind: 'newPassive', passive: 'haste', name: '', desc: '', level: 1, maxLevel: 5 });
    const f = foot(p);
    spawnPickup(w, 'chest', f.x + 10, f.y, 1);
    for (let i = 0; i < 10; i++) step(w);
    expect(w.phase).toBe('levelup');
    expect(p.guns[0].evolved).toBe(false);
    // no reroll, skip or banish on a chest: it's the evolution
    expect(rerollChoices(w, p)).toBe(false);
    expect(skipLevelUp(w, p)).toBe(false);
    chooseUpgrade(w, p, 0);
    expect(p.guns[0].evolved).toBe(true);
    expect(w.phase).toBe('playing');
  });

  it('with two evolutions ready, a chest shows both; a second chest then evolves the other, and a third is a level-up', () => {
    const { w, p } = arena();
    applyChoice(p, { kind: 'newGun', gun: 'shotgun', name: '', desc: '', level: 1, maxLevel: 8 });
    for (const g of p.guns) g.level = MAX_GUN_LEVEL;
    for (const g of p.guns) applyChoice(p, { kind: 'newPassive', passive: EVOLUTIONS[g.id].passive, name: '', desc: '', level: 1, maxLevel: 5 });
    openChest(w, p);
    openChest(w, p);
    openChest(w, p);
    step(w);
    expect(p.prog!.choices!.filter((c) => c.kind === 'evolve').length).toBe(2);
    chooseUpgrade(w, p, 1);
    expect(p.prog!.chest).toBe(true);
    expect(p.prog!.choices!.length).toBe(1);
    chooseUpgrade(w, p, 0);
    expect(p.guns.every((g) => g.evolved)).toBe(true);
    // nothing left to evolve: the last chest is an ordinary level-up
    expect(w.phase).toBe('levelup');
    expect(p.prog!.chest).toBe(false);
    expect(p.prog!.choices!.every((c) => c.kind !== 'evolve')).toBe(true);
  });
});

describe('the run', () => {
  it('the director keeps a firefight going: a handful of armed enemies that keep their distance', () => {
    const w = createWorld(11, undefined, 0);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, w.level.playerSpawn);
    p.hp = p.maxHp = 1e9;
    for (let i = 0; i < 60 * 20; i++) {
      step(w);
      if (w.phase === 'levelup') chooseUpgrade(w, p, 0);
    }
    const enemies = w.humans.filter((h) => h.team === 'enemy');
    expect(enemies.length).toBeGreaterThanOrEqual(3);
    expect(enemies.length).toBeLessThanOrEqual(10);
    expect(enemies.every((e) => e.guns.length === 1)).toBe(true);
    // they've closed in to fighting range, but nobody is hugging you
    expect(enemies.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 600)).toBe(true);
    expect(enemies.every((e) => Math.hypot(e.x - p.x, e.y - p.y) > 40)).toBe(true);
  });

});
