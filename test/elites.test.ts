import { describe, expect, it } from 'vitest';
import { BOSS_DEFS, BOSS_ORDER, BOSS_TIMES, ENEMIES, spawnEnemy } from '../src/shared/director';
import { JUGGERNAUT, RALLY_REDUCTION, spawnBoss } from '../src/shared/bosses';
import { ELITE_HP, makeElite } from '../src/shared/elites';
import { emptyLevel, type Level } from '../src/shared/level';
import { applyMeta, buyLead, buyUpgrade, leadUnlocked, medalsFor, newMeta, parseMeta, recordRun } from '../src/shared/meta';
import { applyChoice } from '../src/shared/progression';
import { emptyInput, type Human } from '../src/shared/types';
import { createWorld, damage, foot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

function arena(level: Level = emptyLevel(2000, 1400)) {
  const w = createWorld(33, level);
  w.spawning = false;
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, { x: 700, y: 700 });
  p.input = { ...emptyInput(), aimX: 1200, aimY: 700 };
  return { w, p };
}
type W = ReturnType<typeof createWorld>;
const run = (w: W, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    each?.();
    step(w);
  }
};
function dummy(w: W, at: { x: number; y: number }, hp = 5000) {
  const e = spawnEnemy(w, ENEMIES[0], at, 1);
  e.brain = undefined;
  e.input = emptyInput();
  e.hp = e.maxHp = hp;
  return e;
}
const tough = (p: Human) => (p.hp = p.maxHp = 1e9);

describe('damage report', () => {
  it('credits your gun, an operator kit and the K9 sidearm separately, with kills', () => {
    const { w, p } = arena();
    tough(p);
    applyChoice(p, { kind: 'newGun', gun: 'k9', name: '', desc: '', level: 1, maxLevel: 8 });
    const e = dummy(w, { x: 900, y: 700 }, 250);
    e.xpValue = 0;
    p.input = { ...emptyInput(), aimX: foot(e).x, aimY: foot(e).y - 30, fire: true };
    run(w, 8);
    expect(e.alive).toBe(false);
    expect(w.stats.dealt.pistol).toBeGreaterThan(0);
    expect((w.stats.dealt.k9 ?? 0) + (w.stats.dealt.sidearm ?? 0)).toBeGreaterThan(0);
    const total = Object.values(w.stats.dealt).reduce((a, b) => a + b, 0);
    // never more than the target actually had
    expect(total).toBeLessThanOrEqual(250 + 1e-6);
    expect(Object.values(w.stats.kills).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('counts the damage you take (health and armor), and what Doc heals', () => {
    const { w, p } = arena();
    damage(w, p, 40, 0, 0, 0);
    expect(w.stats.taken).toBeCloseTo(40);
    applyChoice(p, { kind: 'newMedic', name: '', desc: '', level: 1, maxLevel: 8 });
    run(w, 3);
    expect(w.stats.healed).toBeGreaterThan(0);
  });
});

describe('elites', () => {
  it('are tougher and worth more, and armored ones carry armor', () => {
    const { w } = arena();
    const e = spawnEnemy(w, ENEMIES[0], { x: 1000, y: 700 }, 5);
    const hp = e.hp;
    const xp = e.xpValue;
    makeElite(e, 'armored');
    expect(e.hp).toBe(Math.round(hp * ELITE_HP));
    expect(e.xpValue).toBeGreaterThan(xp);
    expect(e.armor).toBeGreaterThan(0);
    expect(e.name).toMatch(/^Armored /);
  });

  it('show up during a run, and not in the first minutes', () => {
    const { w, p } = arena(emptyLevel(2400, 1800));
    tough(p);
    w.spawning = true;
    let early = 0;
    run(w, 180, () => (early += w.humans.filter((h) => h.affix).length));
    expect(early).toBe(0);
    w.runTime = 9 * 60;
    let seen = false;
    run(w, 120, () => (seen ||= w.humans.some((h) => h.affix && h.alive)));
    expect(seen).toBe(true);
  }, 20000);

  it('volatile: goes off a moment after it dies and hurts you if you stay close', () => {
    const { w, p } = arena();
    const e = dummy(w, { x: 740, y: 700 }, 10);
    makeElite(e, 'volatile');
    e.xpValue = 0; // (no level-up screen pausing the world)
    damage(w, e, 1e6, p.id, 0, 0, null, true);
    expect(w.hazards.length).toBe(1);
    const hp = p.hp + p.armor;
    run(w, 0.3);
    expect(p.hp + p.armor).toBe(hp); // not yet
    run(w, 1);
    expect(p.hp + p.armor).toBeLessThan(hp);
    expect(w.hazards.length).toBe(0);
  });

  it('splitting: bursts into two weaker copies', () => {
    const { w, p } = arena();
    const e = dummy(w, { x: 1100, y: 700 }, 10);
    makeElite(e, 'splitter');
    damage(w, e, 1e6, p.id, 0, 0, null, true);
    run(w, 0.5);
    const kids = w.humans.filter((h) => h.team === 'enemy' && h.alive);
    expect(kids.length).toBe(2);
    expect(kids.every((k) => !k.affix && k.kind === e.kind)).toBe(true);
  });

  it('regenerating: heals back once it stops being hit', () => {
    const { w, p } = arena();
    const e = dummy(w, { x: 1100, y: 700 }, 1000);
    makeElite(e, 'regen');
    e.brain = { hurt: 0 } as Human['brain'];
    damage(w, e, 500, p.id, 0, 0, null, true);
    const low = e.hp;
    run(w, 3);
    expect(e.hp).toBeGreaterThan(low + 100);
  });
});

describe('mini-bosses', () => {
  it('arrive at 5:00 and 10:00, picked by the stage', () => {
    const { w, p } = arena(emptyLevel(2400, 1800));
    tough(p);
    w.spawning = true;
    const seen: string[] = [];
    w.runTime = BOSS_TIMES[0] - 1;
    run(w, 2, () => w.events.forEach((e) => e.type === 'boss' && e.phase === 'arrive' && seen.push(e.id)));
    w.runTime = BOSS_TIMES[1] - 1;
    run(w, 2, () => w.events.forEach((e) => e.type === 'boss' && e.phase === 'arrive' && seen.push(e.id)));
    expect(seen).toEqual(BOSS_ORDER[w.level.biome]);
    expect(w.humans.filter((h) => h.boss).length).toBe(2);
  });

  it('Juggernaut: winds up, then charges you down', () => {
    const { w, p } = arena();
    const b = spawnBoss(w, 'juggernaut', foot(p), 5)!;
    placeAtFoot(b, { x: 1000, y: 700 });
    b.boss!.cooldown = 0;
    const phases = new Set<string>();
    const hp = p.hp + p.armor;
    run(w, 3, () => phases.add(b.boss!.phase));
    expect(phases.has('wind')).toBe(true);
    expect(phases.has('charge')).toBe(true);
    expect(hp - (p.hp + p.armor)).toBeGreaterThanOrEqual(JUGGERNAUT.damage * 0.5);
  });

  it('Bombardier: calls in shells around you', () => {
    const { w, p } = arena();
    const b = spawnBoss(w, 'bombardier', foot(p), 5)!;
    placeAtFoot(b, { x: 1100, y: 700 });
    b.brain = undefined;
    b.input = emptyInput();
    b.boss!.cooldown = 0;
    step(w);
    const shells = w.hazards.filter((z) => z.kind === 'shell');
    expect(shells.length).toBeGreaterThanOrEqual(5);
    for (const z of shells) expect(Math.hypot(z.x - foot(p).x, z.y - foot(p).y)).toBeLessThan(260);
    const hp = p.hp + p.armor;
    run(w, 3);
    expect(p.hp + p.armor).toBeLessThan(hp); // standing still in a barrage hurts
  });

  it('The Colonel: troops near him take less damage, and he calls up reinforcements', () => {
    const { w, p } = arena();
    const c = spawnBoss(w, 'colonel', foot(p), 5)!;
    placeAtFoot(c, { x: 1100, y: 700 });
    c.brain = undefined;
    c.input = emptyInput();
    const near = dummy(w, { x: 1150, y: 700 });
    const far = dummy(w, { x: 300, y: 300 });
    damage(w, near, 100, p.id, 0, 0, null, true);
    damage(w, far, 100, p.id, 0, 0, null, true);
    expect(near.maxHp - near.hp).toBeCloseTo(100 * (1 - RALLY_REDUCTION));
    expect(far.maxHp - far.hp).toBeCloseTo(100);
    c.boss!.cooldown = 0;
    const before = w.humans.filter((h) => h.team === 'enemy').length;
    step(w);
    expect(w.humans.filter((h) => h.team === 'enemy').length).toBeGreaterThan(before);
  });

  it('drop a stash with a chest, and count toward the run', () => {
    const { w, p } = arena();
    const b = spawnBoss(w, 'colonel', foot(p), 5)!;
    expect(b.maxHp).toBeGreaterThan(BOSS_DEFS.colonel.hp);
    damage(w, b, 1e9, p.id, 0, 0, null, true, 'shot', 'pistol');
    expect(w.pickups.some((k) => k.kind === 'chest')).toBe(true);
    expect(w.stats.bosses).toBe(1);
  });
});

describe('meta progression', () => {
  it('field upgrades apply at the start of a run', () => {
    const { p } = arena();
    const m = newMeta();
    m.upgrades = { toughness: 2, plating: 1, training: 3, logistics: 1, intel: 1 };
    const rerolls = p.prog!.rerolls;
    const banishes = p.prog!.banishes;
    applyMeta(p, m);
    expect(p.maxHp).toBe(116);
    expect(p.hp).toBe(116);
    expect(p.maxArmor).toBe(60);
    expect(p.prog!.xpBonus).toBeCloseTo(0.15);
    expect(p.prog!.rerolls).toBe(rerolls + 1);
    expect(p.prog!.banishes).toBe(banishes + 1);
  });

  it('medals buy upgrades and operators, and only what you can afford', () => {
    const m = newMeta();
    expect(leadUnlocked(m, 'rifle')).toBe(true);
    expect(leadUnlocked(m, 'radio')).toBe(false);
    expect(buyLead(m, 'radio')).toBe(false);
    m.medals = 30;
    expect(buyLead(m, 'radio')).toBe(true);
    expect(m.medals).toBe(12);
    expect(buyUpgrade(m, 'toughness')).toBe(true);
    expect(m.upgrades.toughness).toBe(1);
    expect(m.medals).toBe(8);
    // round-trips through storage, and ignores junk
    const back = parseMeta(JSON.stringify(m));
    expect(back).toEqual(m);
    expect(parseMeta('nonsense')).toEqual(newMeta());
    expect(parseMeta(JSON.stringify({ medals: 5, upgrades: { toughness: 99 }, unlocked: ['nope', 'k9'] }))).toMatchObject({ medals: 5, upgrades: { toughness: 5 }, unlocked: ['k9'] });
  });

  it('a run earns medals for time, kills, elites, bosses and missions', () => {
    const { w } = arena();
    w.runTime = 10 * 60 + 30;
    w.kills = 260;
    w.stats.elites = 3;
    w.stats.bosses = 1;
    w.stats.missions = 2;
    const { total } = medalsFor(w);
    expect(total).toBe(10 + 5 + 3 + 4 + 4);
    const m = newMeta();
    const r = recordRun(m, w);
    expect(m.medals).toBe(total);
    expect(r.best).toBe(true);
    expect(recordRun(m, w).best).toBe(false);
  });
});
