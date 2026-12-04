import { describe, expect, it } from 'vitest';
import { botTick } from '../src/shared/bot';
import { ENEMIES, spawnEnemy } from '../src/shared/director';
import { spawnBoss } from '../src/shared/bosses';
import { applyChoice, catchUp } from '../src/shared/progression';
import { emptyInput } from '../src/shared/types';
import { createWorld, damageObstacle, foot, pivot, placeAtFoot, spawnHuman, step } from '../src/shared/world';
import { Broadcaster } from '../src/net/broadcast';
import { Mirror } from '../src/net/mirror';
import { decodeInput, encodeInput, toInputState } from '../src/net/protocol';

function game() {
  const w = createWorld(55, undefined, 1);
  const host = spawnHuman(w, { team: 'player', name: 'Host', x: 0, y: 0, guns: ['pistol'] });
  const guest = spawnHuman(w, { team: 'player', name: 'Guest', x: 0, y: 0, guns: ['rifle'] });
  placeAtFoot(host, w.level.playerSpawn);
  placeAtFoot(guest, { x: w.level.playerSpawn.x + 40, y: w.level.playerSpawn.y });
  host.hp = host.maxHp = guest.hp = guest.maxHp = 1e6;
  applyChoice(host, { kind: 'newGun', gun: 'k9', name: '', desc: '', level: 1, maxLevel: 8 });
  applyChoice(guest, { kind: 'newGun', gun: 'mortar', name: '', desc: '', level: 1, maxLevel: 8 });
  return { w, host, guest };
}

describe('co-op netcode', () => {
  it('inputs round-trip, and a dodge fires once per press', () => {
    const buf = encodeInput({ seq: 7, moveX: 0.6, moveY: -0.8, aimX: 1234.5, aimY: 99, fire: true, reload: false, sprint: true, dodges: 3 });
    const i = decodeInput(buf)!;
    expect(i.seq).toBe(7);
    expect(i.moveX).toBeCloseTo(0.6, 1);
    expect(i.aimX).toBeCloseTo(1234.5);
    expect(i.fire && i.sprint && !i.reload).toBe(true);
    expect(toInputState(i, 2).input.dodge).toBe(true);
    expect(toInputState(i, 3).input.dodge).toBe(false);
  });

  it("a guest's mirror matches the host's world: people, squads, bullets, pickups, cover", () => {
    const { w, host, guest } = game();
    spawnBoss(w, 'juggernaut', foot(host), 5);
    for (let i = 0; i < 6; i++) spawnEnemy(w, ENEMIES[i % 4], { x: foot(host).x + 200 + i * 40, y: foot(host).y + 100 }, 3);
    const b = new Broadcaster(w);
    const gw = createWorld(55, undefined, 1); // the guest builds the same stage from the seed
    const mirror = new Mirror(gw, guest.id);
    let now = 0;
    for (let t = 0; t < 600; t++) {
      host.input = { ...emptyInput(), fire: true, aimX: foot(host).x + 300, aimY: foot(host).y };
      botTick(w, guest);
      step(w);
      b.collect(w.events);
      if (t % 3 === 0) {
        const { snapshot, msgs } = b.build(w, [guest.id]);
        mirror.onTick(msgs.get(guest.id)!);
        mirror.onSnapshot(snapshot, (now += 50));
        mirror.frame(now + 100, 0);
      }
      if (w.phase === 'levelup') for (const p of [host, guest]) if (p.prog!.choices) applyChoice(p, p.prog!.choices[0]);
    }
    // everyone the host has, the guest has, in (nearly) the same place
    expect(gw.humans.length).toBe(w.humans.length);
    for (const h of w.humans) {
      const m = gw.humans.find((x) => x.id === h.id)!;
      expect(m).toBeDefined();
      expect(m.kind).toBe(h.kind);
      expect(Math.abs(m.x - h.x)).toBeLessThan(8);
      expect(Math.abs(m.y - h.y)).toBeLessThan(8);
    }
    expect(gw.squad.map((o) => o.id).sort()).toEqual(w.squad.map((o) => o.id).sort());
    expect(gw.pickups.length).toBe(w.pickups.length);
    expect(gw.level.obstacles.map((o) => o.id).sort()).toEqual(w.level.obstacles.map((o) => o.id).sort());
    expect(gw.kills).toBe(w.kills);
    // the guest's own build arrived
    const me = mirror.me!;
    expect(me.prog!.level).toBe(guest.prog!.level);
    expect(me.guns.map((g) => g.id)).toEqual(guest.guns.map((g) => g.id));
    expect(gw.humans.find((h) => h.boss)?.boss?.id).toBe('juggernaut');
  });

  it('a late joiner gets the whole picture: cover broken before they joined is gone for them too', () => {
    const { w, host } = game();
    const b = new Broadcaster(w);
    // the run goes on a while, and some cover gets destroyed
    const breakable = w.level.obstacles.filter((o) => o.maxHp > 0).slice(0, 5);
    for (const o of breakable) damageObstacle(w, o, 1e9);
    for (let t = 0; t < 30; t++) {
      step(w);
      b.collect(w.events);
      if (t % 3 === 0) b.build(w, []);
    }
    // now someone joins
    const late = spawnHuman(w, { team: 'player', name: 'Late', x: 0, y: 0, guns: ['smg'] });
    placeAtFoot(late, { x: foot(host).x + 40, y: foot(host).y });
    b.welcome(late.id);
    step(w);
    b.collect(w.events);
    const { snapshot, msgs } = b.build(w, [late.id]);
    const gw = createWorld(55, undefined, 1);
    const mirror = new Mirror(gw, late.id);
    mirror.onTick(msgs.get(late.id)!);
    mirror.onSnapshot(snapshot, 1);
    expect(gw.level.obstacles.map((o) => o.id).sort()).toEqual(w.level.obstacles.map((o) => o.id).sort());
    for (const o of breakable) expect(gw.level.obstacles.some((x) => x.id === o.id)).toBe(false);
    expect(gw.runTime).toBeCloseTo(w.runTime);
    expect(mirror.ready).toBe(true);
  });

  it('a late joiner starts at the party level, with cards picked for the levels they missed', () => {
    const { w, host } = game();
    host.prog!.level = 9;
    host.prog!.xp = 7;
    host.prog!.xpNext = 50;
    const late = spawnHuman(w, { team: 'player', name: 'Late', x: 0, y: 0, guns: ['smg'] });
    expect(catchUp(w, late, host)).toBe(8);
    expect(late.prog!.level).toBe(9);
    expect(late.prog!.xp).toBe(7);
    expect(late.prog!.pending).toBe(0);
    const owned = late.guns.reduce((n, g) => n + g.level, 0) + Object.values(late.prog!.passives).reduce((n, l) => n + (l ?? 0), 0) + (late.prog!.medic?.level ?? 0);
    expect(owned).toBeGreaterThan(1 + 4); // most of the 8 missed levels went into upgrades
  });

  it("a guest's copy keeps walk cycles running between snapshots (no stuttering legs)", () => {
    const { w, host, guest } = game();
    const b = new Broadcaster(w);
    const gw = createWorld(55, undefined, 1);
    const mirror = new Mirror(gw, guest.id);
    host.input = { ...emptyInput(), moveX: 1 };
    let now = 0;
    for (let t = 0; t < 30; t++) {
      step(w);
      b.collect(w.events);
      if (t % 3 === 0) {
        const { snapshot, msgs } = b.build(w, [guest.id]);
        mirror.onTick(msgs.get(guest.id)!);
        mirror.onSnapshot(snapshot, (now += 50));
      }
    }
    const h = gw.humans.find((x) => x.id === host.id)!;
    expect(h.moving).toBe(true);
    const a0 = h.animTime;
    mirror.frame(now + 16, 1 / 60);
    mirror.frame(now + 33, 1 / 60);
    expect(h.animTime).toBeCloseTo(a0 + 2 / 60, 5);
  });

  it('facing has a little give: aiming almost straight up doesn\'t flip you left and right', () => {
    const { w, host } = game();
    const p = pivot(host);
    host.facing = 'rf';
    host.input = { ...emptyInput(), aimX: p.x - 3, aimY: p.y - 300 };
    step(w);
    expect(host.facing).toBe('rb'); // a hair left of straight up: still facing right
    host.input = { ...emptyInput(), aimX: p.x - 40, aimY: p.y - 300 };
    step(w);
    expect(host.facing).toBe('lb');
    host.input = { ...emptyInput(), aimX: p.x + 3, aimY: p.y - 300 };
    step(w);
    expect(host.facing).toBe('lb');
  });

  it('snapshots stay a sensible size in a busy fight', () => {
    const { w, host } = game();
    for (let i = 0; i < 100; i++) spawnEnemy(w, ENEMIES[i % 6], { x: 300 + (i % 20) * 120, y: 300 + Math.floor(i / 20) * 200 }, 10);
    const b = new Broadcaster(w);
    host.input = { ...emptyInput(), fire: true, aimX: foot(host).x + 300, aimY: foot(host).y };
    for (let t = 0; t < 120; t++) step(w);
    const { snapshot } = b.build(w, []);
    // ~50 bytes a person, plus bullets and gems: well under a typical 16KB data-channel message
    expect(snapshot.byteLength).toBeLessThan(16000);
  });
});

describe('host hand-off', () => {
  it('a saved world restores and plays on: same people, same cover, same clock and dice', async () => {
    const { saveWorld, loadWorld } = await import('../src/shared/save');
    const { w, host, guest } = game();
    host.input = { ...emptyInput(), fire: true, aimX: foot(host).x + 300, aimY: foot(host).y };
    w.runTime = 200;
    for (let t = 0; t < 900; t++) {
      botTick(w, guest);
      step(w);
      if (w.phase === 'levelup') for (const p of [host, guest]) if (p.prog!.choices) applyChoice(p, p.prog!.choices[0]);
      if (w.phase === 'levelup') w.phase = 'playing';
    }
    for (const o of w.level.obstacles.filter((o) => o.maxHp > 0).slice(0, 4)) damageObstacle(w, o, 1e9);
    const json = saveWorld(w);
    const r = loadWorld(json);
    expect(r.humans.length).toBe(w.humans.length);
    expect(r.squad.length).toBe(w.squad.length);
    expect(r.level.obstacles.map((o) => o.id)).toEqual(w.level.obstacles.map((o) => o.id));
    expect(r.level.decor.length).toBeGreaterThan(0);
    expect(r.runTime).toBe(w.runTime);
    expect(r.rng.seed).toBe(w.rng.seed);
    expect(r.nextId).toBe(w.nextId);
    expect(r.kills).toBe(w.kills);
    const g2 = r.humans.find((h) => h.id === guest.id)!;
    expect(g2.prog!.level).toBe(guest.prog!.level);
    expect(g2.guns.map((g) => g.id)).toEqual(guest.guns.map((g) => g.id));
    // and the restored world keeps running: enemies fight, time passes
    const h2 = r.humans.find((h) => h.id === host.id)!;
    h2.hp = h2.maxHp = 1e6;
    const k0 = r.kills;
    for (let t = 0; t < 600; t++) {
      botTick(r, g2);
      step(r);
      if (r.phase === 'levelup') for (const p of [h2, g2]) if (p.prog!.choices) applyChoice(p, p.prog!.choices[0]);
      if (r.phase === 'levelup') r.phase = 'playing';
    }
    expect(r.runTime).toBeGreaterThan(w.runTime + 9);
    expect(r.kills).toBeGreaterThan(k0);
    // (a few hundred KB of JSON at most)
    expect(json.length).toBeLessThan(800_000);
  });
});

describe('player names', () => {
  it('are one short, clean line', async () => {
    const { cleanName, NAME_MAX } = await import('../src/net/protocol');
    expect(cleanName('  Nick  ')).toBe('Nick');
    expect(cleanName('a\nb\tc')).toBe('abc');
    expect(cleanName('two   spaces')).toBe('two spaces');
    expect(cleanName('x'.repeat(40)).length).toBe(NAME_MAX);
    expect(cleanName('evil‮txt')).toBe('eviltxt'); // no right-to-left tricks
    expect(cleanName(42)).toBe('');
  });
});
