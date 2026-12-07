import { describe, expect, it } from 'vitest';
import { buildCourse, CROOKBARK, heightAt, nearTrees, outOfBounds, surfAt, TEE, WATER } from '../src/golf/course';
import { DISCS } from '../src/golf/disc';
import { discHoles, DiscGame, PUTT_RANGE } from '../src/golf/discgame';

const course = buildCourse(CROOKBARK);
const still = { moveX: 0, moveY: 0, run: false };
/** a clean, full-power throw (or one at `peak`) */
const clean = (peak = 1, err = 0) => ({ peak, tempo: 0.3, err });

function settle(g: DiscGame) {
  for (let i = 0; i < 60 * 40 && g.mode === 'follow'; i++) g.step(1 / 60, still);
  for (let i = 0; i < 60 * 5 && g.mode === 'result'; i++) g.step(1 / 60, still);
}

/** Plays a hole the simple way: walk to the disc, take the auto pick, aim at the basket, throw clean. */
function playHole(g: DiscGame) {
  const hole = g.hole;
  for (let k = 0; k < 12 && g.hole === hole && g.mode !== 'final' && g.scores[hole] === null; k++) {
    g.goToBall();
    expect(g.enterAddress()).toBe(true);
    // a putt aims dead at the chains; a throw has the power for the distance
    const d = g.pinDist();
    g.swing(clean(g.isPutt() ? 1 : Math.min(1, d / g.bagDisc.target)));
    settle(g);
  }
}

describe('disc golf: the course', () => {
  it('is wooded: trees crowd the lanes and stand in some, but the tee pads and baskets are clear', () => {
    let inLane = 0;
    for (const h of course.holes) {
      for (const t of course.trees) {
        let d = 1e9;
        for (const sg of h.segs) {
          const u = Math.max(0, Math.min(sg.len, (t.x - sg.ax) * sg.dx + (t.y - sg.ay) * sg.dy));
          d = Math.min(d, Math.hypot(t.x - sg.ax - sg.dx * u, t.y - sg.ay - sg.dy * u));
        }
        if (d < h.hw) inLane++;
      }
      // room to throw from the pad, and to putt
      nearTrees(course, h.tee.x, h.tee.y, (t) => expect(Math.hypot(t.x - h.tee.x, t.y - h.tee.y)).toBeGreaterThan(3));
      nearTrees(course, h.pinPos.x, h.pinPos.y, (t) => expect(Math.hypot(t.x - h.pinPos.x, t.y - h.pinPos.y)).toBeGreaterThan(h.gr + 2));
    }
    expect(inLane).toBeGreaterThan(15);
    expect(course.trees.length).toBeGreaterThan(4000);
    expect(course.paths.length).toBe(0);
  });
  it('has nine holes of par 30, tees on a pad in bounds', () => {
    const hs = discHoles(course);
    expect(hs.length).toBe(9);
    expect(hs.reduce((s, h) => s + h.par, 0)).toBe(30);
    for (const h of hs) {
      expect(h.length).toBeGreaterThan(60);
      expect(h.length).toBeLessThan(210);
      expect(Math.hypot(h.pin.x - h.tee.x, h.pin.y - h.tee.y)).toBeLessThan(h.length + 1);
      expect(surfAt(course, h.tee.x + h.tdx, h.tee.y + h.tdy)).toBe(TEE);
      expect(outOfBounds(course, h.tee.x, h.tee.y)).toBe(false);
    }
  });
});

describe('disc golf: playing', () => {
  it('starts on the first tee pad with a driver and the basket on the pin', () => {
    const g = new DiscGame(course, 3);
    const h = g.holeInfo();
    expect(Math.hypot(g.ball.x - h.tee.x, g.ball.y - h.tee.y)).toBeLessThan(1.5);
    expect(g.pin).toEqual(course.holes[0].pinPos);
    expect(g.bagDisc.kind).toBe('distance');
    expect(g.fmtDist(10)).toBe('33 ft');
  });

  it('auto-picks a putter in the circle and a driver from the tee; Q/E and W/S change disc and hyzer', () => {
    const g = new DiscGame(course, 3);
    g.goToBall();
    g.enterAddress();
    expect(['fairway', 'midrange', 'distance']).toContain(g.bagDisc.kind);
    g.changeSpin(0.25);
    expect(g.hyzer).toBeCloseTo(5);
    g.changeSpin(-0.25);
    g.changeSpin(-0.25);
    expect(g.hyzer).toBeCloseTo(-5);
    const before = g.club;
    g.changeClub(-1);
    expect(g.club).toBe(Math.max(0, before - 1));
    g.exitAddress();
    // walk the disc to the basket's doorstep
    g.exitAddress();
    g.placeBall(g.pin.x - 6, g.pin.y, false);
    g.goToBall();
    g.enterAddress();
    expect(g.bagDisc.kind).toBe('putter');
    expect(g.isPutt()).toBe(true);
    expect(g.pinDist()).toBeLessThan(PUTT_RANGE);
  });

  it('a clean full putt from inside the circle goes in the chains', () => {
    for (const d of [4, 7, 10]) {
      const g = new DiscGame(course, 5);
      g.wind = { x: 0, y: 0 };
      g.placeBall(g.pin.x - d, g.pin.y + 0.5, false);
      g.goToBall();
      g.enterAddress();
      g.swing(clean());
      settle(g);
      expect(g.scores[0]).toBe(1);
    }
  });

  it('a forehand flips the curve (fades right, not left), goes a little shorter, and never changes a putt', () => {
    const g = new DiscGame(course, 3);
    g.wind = { x: 0, y: 0 };
    g.goToBall();
    g.enterAddress();
    g.club = DISCS.findIndex((d) => d.id === 'HT');
    // which side of the aim line it ends, and how far down it
    const end = () => {
      const p = g.preview().end;
      const dx = p.x - g.ball.x;
      const dy = p.y - g.ball.y;
      return { side: -Math.sin(g.aim) * dx + Math.cos(g.aim) * dy, along: Math.cos(g.aim) * dx + Math.sin(g.aim) * dy };
    };
    const bh = end();
    expect(g.throwStyle).toBe('rhbh');
    g.toggleForehand();
    expect(g.forehand).toBe(true);
    const fh = end();
    expect(bh.side).toBeLessThan(-2);
    expect(fh.side).toBeGreaterThan(2);
    expect(fh.along).toBeLessThan(bh.along);
    expect(fh.along).toBeGreaterThan(bh.along * 0.85);
    // a putt is the same push either way
    g.exitAddress();
    g.placeBall(g.pin.x - 6, g.pin.y, false);
    g.goToBall();
    g.enterAddress();
    expect(g.forehand).toBe(true);
    expect(g.throwStyle).toBe('rhbh');
    g.swing(clean());
    settle(g);
    expect(g.scores[0]).not.toBeNull();
    // only at your lie
    g.mode = 'free';
    g.toggleForehand();
    expect(g.forehand).toBe(true);
  });

  it('a clean drive flies about the disc’s distance toward the basket', () => {
    const g = new DiscGame(course, 7);
    g.wind = { x: 0, y: 0 };
    g.goToBall();
    g.enterAddress();
    g.club = DISCS.findIndex((d) => d.id === 'DW');
    const start = { x: g.ball.x, y: g.ball.y };
    const before = g.pinDist();
    g.swing(clean());
    settle(g);
    const flew = Math.hypot(g.ball.x - start.x, g.ball.y - start.y);
    // (a tree can cut it short: it has to get somewhere, and closer)
    expect(flew).toBeGreaterThan(20);
    expect(flew).toBeLessThan(DISCS.find((d) => d.id === 'DW')!.target + 15);
    expect(g.pinDist()).toBeLessThan(before);
    expect(g.strokes).toBe(1);
  });

  it('plays a whole round to the end with sensible scores', () => {
    const g = new DiscGame(course, 11);
    for (let i = 0; i < 9 && g.mode !== 'final'; i++) {
      g.wind = { x: 0, y: 0 };
      playHole(g);
      for (let k = 0; k < 60 * 5 && g.mode === 'holed'; k++) g.step(1 / 60, still);
    }
    expect(g.mode).toBe('final');
    for (const s of g.scores) {
      expect(s).not.toBeNull();
      expect(s!).toBeGreaterThanOrEqual(1);
      expect(s!).toBeLessThanOrEqual(10);
    }
    // a bot that only throws straight at the basket, clean every time, shouldn't be miles over par
    expect(g.toPar()).toBeLessThan(20);
  });

  it('a tree knocks a disc down short of where it was going', () => {
    // a big broadleaf, thrown at from 8 m away
    const t = course.trees.find((q) => !q.pine && q.r > 2.5 && surfAt(course, q.x - 8, q.y) !== WATER && !outOfBounds(course, q.x - 8, q.y) && !outOfBounds(course, q.x + 20, q.y))!;
    const g = new DiscGame(course, 13);
    g.wind = { x: 0, y: 0 };
    g.placeBall(t.x - 8, t.y, false);
    g.goToBall();
    g.enterAddress();
    g.club = DISCS.findIndex((d) => d.id === 'DW');
    g.aim = 0;
    g.swing(clean());
    settle(g);
    expect(g.ball.hitTree).toBe(true);
    expect(Math.hypot(g.ball.x - (t.x - 8), g.ball.y - t.y)).toBeLessThan(30);
  });

  it('water costs a throw and leaves you on dry land', () => {
    const pond = course.holes.flatMap((h) => h.pondPos)[0];
    const g = new DiscGame(course, 17);
    g.wind = { x: 0, y: 0 };
    // a soft throw from just off the bank, straight across the middle
    let sx = pond.x - pond.r - 6;
    while (surfAt(course, sx, pond.y) === WATER) sx -= 2;
    g.placeBall(sx, pond.y, false);
    g.goToBall();
    g.enterAddress();
    g.club = DISCS.findIndex((d) => d.id === 'PB');
    g.aim = 0;
    g.swing(clean(0.45));
    settle(g);
    expect(g.strokes).toBe(2);
    expect(surfAt(course, g.ball.x, g.ball.y)).not.toBe(WATER);
  });

  it('a disc dropped onto the basket from above, slowly, stays in', () => {
    const g = new DiscGame(course, 19);
    g.placeBall(g.pin.x - 3, g.pin.y, false);
    g.goToBall();
    g.enterAddress();
    g.swing(clean());
    // hand-place the flying disc just over the chains, falling
    const f = g.flight!;
    Object.assign(f, { x: g.pin.x, y: g.pin.y, z: heightAt(course, g.pin.x, g.pin.y) + 1.1, vx: 0.5, vy: 0, vz: -2 });
    settle(g);
    expect(g.scores[0]).toBe(1);
  });
});

