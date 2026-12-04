import { describe, expect, it } from 'vitest';
import { botTick } from '../src/shared/bot';
import { ENEMIES, partyCount, spawnEnemy, targetAlive } from '../src/shared/director';
import { spawnBoss } from '../src/shared/bosses';
import { emptyLevel } from '../src/shared/level';
import { FLOW_UNREACHED } from '../src/shared/nav';
import { applyChoice, chooseUpgrade, coopXpShare, MAX_SQUAD, PICK_SECONDS, rollChoices, skipLevelUp, squadCap } from '../src/shared/progression';
import { emptyInput, type Human } from '../src/shared/types';
import { COOP_SQUAD, createWorld, damage, foot, placeAtFoot, REVIVE_HP, REVIVE_TIME, spawnHuman, spawnPickup, step } from '../src/shared/world';

type W = ReturnType<typeof createWorld>;
function coop(n = 2) {
  const w = createWorld(44, emptyLevel(2400, 1600));
  w.spawning = false;
  const ps: Human[] = [];
  for (let i = 0; i < n; i++) {
    const p = spawnHuman(w, { team: 'player', name: `P${i + 1}`, x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, { x: 700 + i * 300, y: 800 });
    p.input = emptyInput();
    ps.push(p);
  }
  return { w, ps };
}
const run = (w: W, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    each?.();
    step(w);
  }
};
const kill = (w: W, h: Human) => damage(w, h, 1e9, 0, 0, 0, null, true);

describe('co-op', () => {
  it('numbers the players and caps everyone at a smaller squad', () => {
    const { ps } = coop(3);
    expect(ps.map((p) => p.playerNo)).toEqual([0, 1, 2]);
    for (const p of ps) expect(squadCap(p)).toBe(COOP_SQUAD);
    for (const g of ['smg', 'shotgun', 'rifle', 'flamer'] as const) applyChoice(ps[0], { kind: 'newGun', gun: g, name: '', desc: '', level: 1, maxLevel: 8 });
    expect(ps[0].guns.length).toBe(COOP_SQUAD);
    expect(rollChoices(ps[0], () => 0.5).some((c) => c.kind === 'newGun' || c.kind === 'newMedic')).toBe(false);
    // solo keeps the full squad
    const solo = createWorld(1, emptyLevel());
    expect(squadCap(spawnHuman(solo, { team: 'player', name: 'S', x: 0, y: 0, guns: ['pistol'] }))).toBe(MAX_SQUAD);
  });

  it('a bigger party gets less of each gem (it kills much faster), the same for everyone', () => {
    expect(coopXpShare(1)).toBe(1);
    expect(coopXpShare(2)).toBeCloseTo(0.35, 2);
    expect(coopXpShare(3)).toBeLessThan(coopXpShare(2));
    expect(coopXpShare(4)).toBeLessThan(coopXpShare(3));
    const { w, ps } = coop(2);
    spawnPickup(w, 'xp', foot(ps[0]).x, foot(ps[0]).y - 6, 4);
    step(w);
    expect(ps[0].prog!.xp).toBeCloseTo(4 * coopXpShare(2), 5);
    expect(ps[1].prog!.xp).toBeCloseTo(ps[0].prog!.xp, 5);
  });

  it('a downed player is out of the fight until a teammate stands by them', () => {
    const { w, ps } = coop(2);
    const [a, b] = ps;
    kill(w, a);
    expect(a.downed).toBe(true);
    expect(a.alive).toBe(false);
    expect(w.events.some((e) => e.type === 'down' && e.id === a.id)).toBe(true);
    expect(w.events.some((e) => e.type === 'death' && e.id === a.id)).toBe(false);
    run(w, 1);
    expect(w.phase).toBe('playing');
    expect(a.downed).toBe(true); // b is far away
    placeAtFoot(b, { x: foot(a).x + 30, y: foot(a).y });
    run(w, REVIVE_TIME + 0.2);
    expect(a.alive).toBe(true);
    expect(a.downed).toBe(false);
    expect(a.hp).toBe(Math.round(a.maxHp * REVIVE_HP));
  });

  it('the run ends when everyone is down', () => {
    const { w, ps } = coop(2);
    kill(w, ps[0]);
    run(w, 0.1);
    expect(w.phase).toBe('playing');
    kill(w, ps[1]);
    step(w);
    expect(w.phase).toBe('gameover');
  });

  it('solo is unchanged: no downed state, straight to game over', () => {
    const w = createWorld(2, emptyLevel());
    const p = spawnHuman(w, { team: 'player', name: 'S', x: 0, y: 0, guns: ['pistol'] });
    kill(w, p);
    expect(p.downed).toBeFalsy();
    step(w);
    expect(w.phase).toBe('gameover');
  });

  it('XP is shared, so the party levels together; picking cards never pauses the run', () => {
    const { w, ps } = coop(2);
    const [a, b] = ps;
    spawnPickup(w, 'xp', foot(a).x, foot(a).y - 6, 16);
    step(w);
    expect(a.prog!.level).toBe(2);
    expect(b.prog!.level).toBe(2);
    step(w);
    expect(w.phase).toBe('playing');
    expect(a.prog!.choices).not.toBeNull();
    expect(b.prog!.choices).not.toBeNull();
    const t0 = w.runTime;
    chooseUpgrade(w, a, 0);
    step(w);
    expect(w.runTime).toBeGreaterThan(t0); // the clock runs while b is still picking
    expect(a.invulnerable).toBe(false);
    expect(b.invulnerable).toBe(true);
    chooseUpgrade(w, b, 0);
    step(w);
    expect(b.invulnerable).toBe(false);
  });

  it("whoever's picking can't be hurt and stands still; enemies go for someone else", () => {
    const { w, ps } = coop(2);
    const [a, b] = ps;
    a.prog!.pending = 1;
    step(w);
    expect(a.prog!.choices).not.toBeNull();
    const hp = a.hp;
    damage(w, a, 50, 0, 0, 0);
    expect(a.hp).toBe(hp);
    const x0 = a.x;
    for (let i = 0; i < 30; i++) {
      a.input = { ...emptyInput(), moveX: 1 };
      step(w);
    }
    expect(a.x).toBe(x0);
    // an enemy right next to the picker targets the other player
    const e = spawnEnemy(w, ENEMIES[0], { x: foot(a).x + 40, y: foot(a).y }, 1);
    run(w, 0.5);
    expect(e.brain!.targetId).toBe(b.id);
    // solo still pauses
    const solo = createWorld(3, emptyLevel());
    const s1 = spawnHuman(solo, { team: 'player', name: 'S', x: 0, y: 0, guns: ['pistol'] });
    s1.prog!.pending = 1;
    step(solo);
    expect(solo.phase).toBe('levelup');
    expect(s1.invulnerable).toBe(false);
  });

  it('XP stays identical across the party, whatever Growth, Training or Skip each player has', () => {
    const { w, ps } = coop(3);
    const [a, b, c] = ps;
    applyChoice(a, { kind: 'newPassive', passive: 'growth', name: '', desc: '', level: 1, maxLevel: 5 });
    applyChoice(a, { kind: 'newPassive', passive: 'growth', name: '', desc: '', level: 1, maxLevel: 5 });
    b.prog!.xpBonus = 0.15; // Training
    const same = () => {
      for (const p of [b, c]) {
        expect(p.prog!.level).toBe(a.prog!.level);
        expect(p.prog!.xp).toBeCloseTo(a.prog!.xp, 6);
        expect(p.prog!.pending).toBe(a.prog!.pending);
      }
    };
    for (let i = 0; i < 40; i++) {
      spawnPickup(w, 'xp', foot(ps[i % 3]).x, foot(ps[i % 3]).y - 6, 3 + (i % 5));
      step(w);
      if (w.phase === 'levelup') {
        same();
        // one player skips (refund to everyone), the others pick
        if (a.prog!.choices) skipLevelUp(w, a);
        for (const p of [b, c]) if (p.prog!.choices) chooseUpgrade(w, p, 0);
        let guard = 0;
        while (w.phase === 'levelup' && guard++ < 50) for (const p of ps) if (p.prog!.choices) chooseUpgrade(w, p, 0);
        // (cards like Growth can change the shared rate, but never who has how much)
        for (let k = 0; k < 3; k++) step(w);
        while (w.phase === 'levelup' && guard++ < 100) for (const p of ps) if (p.prog!.choices) chooseUpgrade(w, p, 0);
      }
    }
    same();
    expect(a.prog!.level).toBeGreaterThan(3);
  });

  it("a teammate who doesn't pick gets a card picked for them", () => {
    const { w, ps } = coop(2);
    spawnPickup(w, 'xp', foot(ps[0]).x, foot(ps[0]).y - 6, 16);
    run(w, 0.1);
    chooseUpgrade(w, ps[0], 0);
    expect(ps[1].prog!.choices).not.toBeNull();
    run(w, PICK_SECONDS + 0.5);
    expect(ps[1].prog!.choices).toBeNull();
    expect(ps[1].prog!.pending).toBe(0);
    expect(ps[1].invulnerable).toBe(false);
  });

  it('enemies head for whoever is nearest: the flow field leads to every player', () => {
    const { w, ps } = coop(2);
    placeAtFoot(ps[0], { x: 300, y: 300 });
    placeAtFoot(ps[1], { x: 2100, y: 1300 });
    w.flowTimer = 0;
    step(w);
    const cell = (x: number, y: number) => Math.floor(y / w.nav.cell) * w.nav.cols + Math.floor(x / w.nav.cell);
    expect(w.flow[cell(300, 300)]).toBe(0);
    expect(w.flow[cell(2100, 1300)]).toBe(0);
    expect(w.flow[cell(1200, 800)]).not.toBe(FLOW_UNREACHED);
    // and an enemy right by player 2 targets player 2
    const e = spawnEnemy(w, ENEMIES[0], { x: 2000, y: 1300 }, 1);
    run(w, 0.5);
    expect(e.brain!.targetId).toBe(ps[1].id);
  });

  it('more players: more enemies, tougher ones, much tougher bosses, a chest each', () => {
    expect(Math.round(targetAlive(10) * partyCount(4))).toBeGreaterThan(targetAlive(10) * 2);
    const solo = coop(1);
    const duo = coop(2);
    const e1 = spawnEnemy(solo.w, ENEMIES[0], { x: 1200, y: 800 }, 5);
    const e2 = spawnEnemy(duo.w, ENEMIES[0], { x: 1200, y: 800 }, 5);
    expect(e2.maxHp).toBeGreaterThan(e1.maxHp);
    const b1 = spawnBoss(solo.w, 'colonel', { x: 700, y: 800 }, 5)!;
    const b2 = spawnBoss(duo.w, 'colonel', { x: 700, y: 800 }, 5)!;
    expect(b2.maxHp / b1.maxHp).toBeGreaterThan(1.4);
    kill(duo.w, b2);
    expect(duo.w.pickups.filter((k) => k.kind === 'chest').length).toBe(2);
  });

  it("each player's damage report only counts their own squad", () => {
    const { w, ps } = coop(2);
    const [a, b] = ps;
    const e = spawnEnemy(w, ENEMIES[0], { x: 850, y: 600 }, 1);
    e.brain = undefined;
    e.input = emptyInput();
    e.hp = e.maxHp = 1e6;
    damage(w, e, 30, a.id, 0, 0, null, true, 'shot', 'pistol');
    damage(w, e, 50, b.id, 0, 0, null, true, 'shot', 'pistol');
    expect(w.stats.byPlayer![a.id].dealt.pistol).toBe(30);
    expect(w.stats.byPlayer![b.id].dealt.pistol).toBe(50);
    expect(w.stats.dealt.pistol).toBe(80);
  });

  it('a bot teammate follows you, revives you, and fights', () => {
    const { w, ps } = coop(2);
    const [me, bot] = ps;
    me.hp = me.maxHp = 1e9;
    placeAtFoot(bot, { x: 1800, y: 800 });
    run(w, 6, () => botTick(w, bot));
    expect(Math.hypot(foot(bot).x - foot(me).x, foot(bot).y - foot(me).y)).toBeLessThan(260);
    me.maxHp = 100;
    kill(w, me);
    run(w, REVIVE_TIME + 3, () => botTick(w, bot));
    expect(me.alive).toBe(true);
    const e = spawnEnemy(w, ENEMIES[0], { x: foot(bot).x + 250, y: foot(bot).y }, 1);
    e.brain = undefined;
    e.input = emptyInput();
    e.hp = e.maxHp = 500;
    run(w, 3, () => botTick(w, bot));
    expect(e.hp).toBeLessThan(500);
  });
});
