import { describe, expect, it } from 'vitest';
import { ENEMIES, spawnEnemy } from '../src/shared/director';
import { emptyLevel } from '../src/shared/level';
import { carrierName, LEADS } from '../src/shared/operators';
import { applyChoice, choicePool } from '../src/shared/progression';
import { squadOf } from '../src/shared/squad';
import { emptyInput } from '../src/shared/types';
import { createWorld, foot, pivot, placeAtFoot, spawnHuman, step } from '../src/shared/world';

describe('starting as an operator', () => {
  it('offers every gunner and specialist except Bulwark and Doc', () => {
    expect(LEADS).toContain('pistol');
    expect(LEADS).toContain('k9');
    expect(LEADS).not.toContain('shield');
    expect(LEADS as string[]).not.toContain('medic');
  });

  for (const lead of LEADS) {
    it(`${lead}: you carry the kit yourself, and it fights`, () => {
      const w = createWorld(31, emptyLevel(2000, 1400));
      w.spawning = false;
      const p = spawnHuman(w, { team: 'player', name: 'You', x: 0, y: 0, guns: [lead] });
      placeAtFoot(p, { x: 700, y: 700 });
      p.hp = p.maxHp = 1e9;
      const e = spawnEnemy(w, ENEMIES[0], { x: 900, y: 700 }, 1);
      e.brain = undefined;
      e.input = emptyInput();
      e.hp = e.maxHp = 1e6;
      let blinded = false;
      for (let i = 0; i < 60 * 6; i++) {
        const t = pivot(e);
        p.input = { ...emptyInput(), aimX: t.x, aimY: t.y + 14, fire: true };
        step(w);
        blinded ||= (e.smoked ?? 0) > 0;
      }
      // Haze's smoke doesn't hurt (until Choke): it blinds
      if (lead === 'smoke') expect(blinded).toBe(true);
      else expect(e.hp).toBeLessThan(e.maxHp);
      // nobody else carries your kit
      expect(squadOf(w, p.id).length).toBe(0);
      expect(carrierName(p, lead)).toBe('You');
    });
  }

  it('starting as someone else, the pistol joins later carried by Ace', () => {
    const w = createWorld(32, emptyLevel(2000, 1400));
    w.spawning = false;
    const p = spawnHuman(w, { team: 'player', name: 'You', x: 0, y: 0, guns: ['rifle'] });
    placeAtFoot(p, { x: 700, y: 700 });
    const card = choicePool(p).find((x) => x.c.kind === 'newGun' && x.c.gun === 'pistol');
    expect(card).toBeDefined();
    expect(card!.c.desc).toContain('Ace');
    applyChoice(p, card!.c);
    step(w);
    const ace = squadOf(w, p.id).find((o) => o.role === 'pistol');
    expect(ace?.name).toBe('Ace');
    expect(carrierName(p, 'pistol')).toBe('Ace');
    expect(carrierName(p, 'rifle')).toBe('You');
    // and his shots come from him
    p.input = { ...emptyInput(), aimX: 1200, aimY: 650, fire: true };
    let fromAce = false;
    for (let i = 0; i < 60 && !fromAce; i++) {
      step(w);
      fromAce = w.events.some((ev) => ev.type === 'shot' && ev.by === ace!.id);
    }
    expect(fromAce).toBe(true);
    expect(Math.hypot(foot(ace!).x - foot(p).x, foot(ace!).y - foot(p).y)).toBeGreaterThan(10);
  });
});
