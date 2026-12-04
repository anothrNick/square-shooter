import { describe, expect, it } from 'vitest';
import { emptyLevel } from '../src/shared/level';
import { medalsFor, newMeta, recordRun } from '../src/shared/meta';
import { applyChoice, BONUS_DAMAGE, BONUS_HEALTH, BONUS_MEDALS, choicePool, rollChoices } from '../src/shared/progression';
import { createWorld, spawnHuman, statsFor } from '../src/shared/world';

/** Takes every upgrade on offer until nothing's left. */
function maxOut(h: ReturnType<typeof spawnHuman>) {
  for (let i = 0; i < 500 && choicePool(h).length; i++) applyChoice(h, choicePool(h)[0].c);
}

describe('fully upgraded', () => {
  it('offers medals, damage and health instead of nothing, and they stack', () => {
    const w = createWorld(1, emptyLevel());
    const h = spawnHuman(w, { team: 'player', name: 'P', x: 0, y: 0, guns: ['smg'] });
    // before: normal cards
    expect(rollChoices(h, () => 0.5).some((c) => c.kind.startsWith('bonus'))).toBe(false);
    maxOut(h);
    expect(choicePool(h).length).toBe(0);
    const cards = rollChoices(h, () => 0.5);
    expect(cards.map((c) => c.kind)).toEqual(['bonusMedals', 'bonusDamage', 'bonusHealth']);
    // damage
    const gun = h.guns[0];
    const before = statsFor(h, gun).damage;
    const dmg = cards.find((c) => c.kind === 'bonusDamage')!;
    applyChoice(h, dmg);
    applyChoice(h, dmg);
    expect(statsFor(h, gun).damage).toBeCloseTo(before * (1 + 2 * BONUS_DAMAGE), 5);
    // health
    const max = h.maxHp;
    applyChoice(h, cards.find((c) => c.kind === 'bonusHealth')!);
    expect(h.maxHp).toBe(max + BONUS_HEALTH);
    // the card text keeps count
    expect(rollChoices(h, () => 0.5).find((c) => c.kind === 'bonusDamage')!.desc).toContain(`now +${Math.round(2 * BONUS_DAMAGE * 100)}%`);
    // hurt: a heal joins the bonus cards
    h.hp = h.maxHp * 0.3;
    expect(rollChoices(h, () => 0.5).some((c) => c.kind === 'heal')).toBe(true);
  });

  it('Spoils of War medals are banked with the run', () => {
    const w = createWorld(1, emptyLevel());
    w.runTime = 125;
    const plain = medalsFor(w).total;
    expect(medalsFor(w, 3).total).toBe(plain + 3 * BONUS_MEDALS);
    expect(medalsFor(w, 3).lines.some(([l]) => l.includes('Spoils'))).toBe(true);
    const m = newMeta();
    expect(recordRun(m, w, 3).earned).toBe(plain + 3 * BONUS_MEDALS);
    expect(m.medals).toBe(plain + 3 * BONUS_MEDALS);
  });
});
