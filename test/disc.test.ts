import { describe, expect, it } from 'vitest';
import { DISCS, FLAT, simThrow, type Release } from '../src/golf/disc';

const disc = (id: string) => DISCS.find((d) => d.id === id)!;
const end = (id: string, r: Partial<Release> = {}, wind = { x: 0, y: 0 }) => simThrow(disc(id), { ...FLAT, ...r }, { wind }).s;

describe('disc golf: flight model', () => {
  it('calibrates every disc to its flat, full-power distance at a plausible launch speed', () => {
    for (const d of DISCS) {
      const s = end(d.id);
      expect(Math.hypot(s.landX!, s.landY!)).toBeCloseTo(d.target, 0);
      expect(d.v).toBeGreaterThan(20);
      expect(d.v).toBeLessThan(42);
      expect(s.apex).toBeLessThan(25);
    }
  });

  it('sends overstable discs left and understable ones right (right-hand backhand)', () => {
    // fade 4 finishes well left; the straight midrange barely moves; the flippy driver goes right first
    expect(end('BR').y).toBeLessThan(-15);
    expect(Math.abs(end('DW').y)).toBeLessThan(4);
    const glider = simThrow(disc('GL'), FLAT);
    expect(Math.max(...glider.path.map((p) => p.y))).toBeGreaterThan(6);
    expect(end('BR').y).toBeLessThan(end('TH').y);
    expect(end('TH').y).toBeLessThan(end('GL').y);
  });

  it('curves a hyzer release left and an anhyzer right; a forehand mirrors the backhand', () => {
    expect(end('DW', { hyzer: 20 }).y).toBeLessThan(-15);
    expect(end('DW', { hyzer: -20 }).y).toBeGreaterThan(15);
    for (const id of ['BR', 'GL', 'AR']) {
      expect(end(id, { style: 'rhfh' }).y).toBeCloseTo(-end(id).y, 3);
    }
  });

  it('flies further with more power, and a headwind flips an understable disc', () => {
    for (const d of DISCS) expect(end(d.id, { power: 1.1 }).x).toBeGreaterThan(end(d.id, { power: 0.8 }).x);
    // a headwind blows back at the thrower (-x): more airspeed, more turn
    expect(end('GL', {}, { x: -5, y: 0 }).y).toBeGreaterThan(end('GL').y + 10);
    // a tailwind: less airspeed, so it fades
    expect(end('FT', {}, { x: 5, y: 0 }).y).toBeLessThan(end('FT').y);
  });

  it('comes to rest on the ground', () => {
    for (const d of DISCS) {
      const s = end(d.id);
      expect(s.mode).toBe('rest');
      expect(s.z).toBe(0);
      expect(s.t).toBeLessThan(12);
    }
  });
});
