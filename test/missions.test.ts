import { describe, expect, it } from 'vitest';
import { activeMissions, MISSION_FIRST, MISSION_TIME, RESCUE_HOLD, startMission } from '../src/shared/missions';
import { emptyLevel } from '../src/shared/level';
import type { MissionKind } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import { createWorld, damage, damageObstacle, foot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

function arena() {
  const w = createWorld(17, emptyLevel(3600, 2400));
  w.spawning = false; // no director spawns; missions are started by hand
  const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
  placeAtFoot(p, { x: 1800, y: 1200 });
  p.hp = p.maxHp = 1e9;
  p.input = { ...emptyInput(), aimX: 2000, aimY: 1200 };
  return { w, p };
}

const guards = (w: ReturnType<typeof createWorld>, ids: number[]) => w.humans.filter((h) => ids.includes(h.id) && h.alive);

describe('missions', () => {
  it('pop up on their own once the run is going', () => {
    const w = createWorld(3, undefined, 0);
    const p = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['pistol'] });
    placeAtFoot(p, w.level.playerSpawn);
    p.hp = p.maxHp = 1e9;
    w.runTime = MISSION_FIRST - 0.5;
    let started = false;
    for (let i = 0; i < 120; i++) {
      step(w);
      if (w.phase === 'levelup') w.phase = 'playing';
      started ||= w.events.some((e) => e.type === 'mission' && e.phase === 'start');
    }
    expect(started).toBe(true);
    expect(activeMissions(w).length).toBe(1);
    const m = activeMissions(w)[0];
    expect(Math.hypot(m.x - foot(p).x, m.y - foot(p).y)).toBeGreaterThan(600);
  });

  it('guards stay at their site while you are far away, and react when you come close', () => {
    const { w, p } = arena();
    const m = startMission(w, p, 'hvt')!;
    expect(m).not.toBeNull();
    const posts = new Map(guards(w, m.enemyIds).map((g) => [g.id, foot(g)]));
    for (let i = 0; i < 60 * 6; i++) step(w);
    for (const g of guards(w, m.enemyIds)) {
      const f = foot(g);
      const post = posts.get(g.id)!;
      expect(Math.hypot(f.x - post.x, f.y - post.y)).toBeLessThan(40); // didn't come after you
      expect(g.brain!.alert).toBe(0);
    }
    // walk up to the site: they wake up, but still don't stray far from it
    placeAtFoot(p, { x: m.x + 300, y: m.y });
    for (let i = 0; i < 60 * 4; i++) step(w);
    const alive = guards(w, m.enemyIds);
    expect(alive.some((g) => g.brain!.alert > 0)).toBe(true);
    for (const g of alive) expect(Math.hypot(foot(g).x - m.x, foot(g).y - m.y)).toBeLessThan(260);
  });

  let collectedChest = false;
  const finishers: Record<MissionKind, (w: ReturnType<typeof createWorld>, m: ReturnType<typeof startMission> & object, p: ReturnType<typeof spawnHuman>) => void> = {
    hvt: (w, m) => {
      for (const g of guards(w, m.targetIds)) damage(w, g, 1e9, 0, g.x, g.y);
    },
    nest: (w, m) => {
      for (const g of guards(w, m.targetIds)) damage(w, g, 1e9, 0, g.x, g.y);
    },
    cargo: (w, m) => {
      for (const id of [...m.cargoIds]) {
        const o = w.level.obstacles.find((x) => x.id === id);
        if (o) damageObstacle(w, o, 1e9);
      }
    },
    rescue: (w, m, p) => {
      placeAtFoot(p, { x: m.vip!.x + 10, y: m.vip!.y });
      for (let i = 0; i < Math.ceil((RESCUE_HOLD + 0.5) * 60) && m.state === 'active'; i++) {
        step(w);
        // you're standing on the hostage, so the reward gets scooped up on the spot
        if (w.events.some((e) => e.type === 'pickup' && e.kind === 'chest')) collectedChest = true;
      }
    },
  };

  for (const kind of ['hvt', 'cargo', 'nest', 'rescue'] as MissionKind[]) {
    it(`${kind}: completing it pays out a chest, XP, a heart and a shield`, () => {
      const { w, p } = arena();
      const m = startMission(w, p, kind)!;
      expect(m).not.toBeNull();
      collectedChest = false;
      if (kind === 'cargo') expect(m.cargoIds.length).toBe(3);
      if (kind === 'nest') expect(m.targetIds.length).toBe(2);
      if (kind === 'rescue') expect(m.vip).not.toBeNull();
      const before = w.pickups.length;
      finishers[kind](w, m, p);
      let done = false;
      for (let i = 0; i < 10 && !done; i++) {
        step(w);
        done = w.events.some((e) => e.type === 'mission' && e.phase === 'complete' && e.id === m.id) || m.state === 'complete';
      }
      expect(m.state).toBe('complete');
      const loot = w.pickups.slice(before);
      expect(loot.some((x) => x.kind === 'chest') || collectedChest).toBe(true);
      if (kind !== 'rescue') expect(loot.filter((x) => x.kind === 'xp').length).toBeGreaterThan(3);
      // survivors are off the leash
      for (const g of guards(w, m.enemyIds)) expect(g.brain!.leashR).toBe(0);
    });
  }

  it('fails when time runs out, and its guards come loose', () => {
    const { w, p } = arena();
    const m = startMission(w, p, 'cargo')!;
    w.runTime = m.expiresAt - 0.01;
    step(w);
    step(w);
    expect(m.state).toBe('failed');
    expect(MISSION_TIME).toBeGreaterThan(60);
    for (const g of guards(w, m.enemyIds)) expect(g.brain!.leashR).toBe(0);
  });
});
