import { describe, expect, it } from 'vitest';
import { botTick } from '../src/shared/bot';
import { ENEMIES, spawnEnemy } from '../src/shared/director';
import { spawnBoss } from '../src/shared/bosses';
import { applyChoice } from '../src/shared/progression';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, placeAtFoot, spawnHuman, step } from '../src/shared/world';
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
