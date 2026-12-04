import { describe, expect, it } from 'vitest';
import { BALL_DT, carryAt, CLUBS, M2YD, moving, newBall, PUTTER, stepBall, YD2M } from '../src/golf/ball';
import { buildCourse, FAIRWAY, GREEN, heightAt, outOfBounds, ROUGH, surfAt, TEE, WATER } from '../src/golf/course';
import { GolfGame, MAKE_WAY, type GolfEvent } from '../src/golf/game';
import { SwingTracker } from '../src/golf/swing';

const course = buildCourse();

function flyFrom(g: GolfGame, steps = 240 * 30) {
  for (let i = 0; i < steps && g.mode === 'follow'; i++) g.step(BALL_DT * 4, { moveX: 0, moveY: 0, run: false });
}

describe('golf: course', () => {
  it('has nine holes, par 36, with tees, fairways and greens where they should be', () => {
    expect(course.holes.length).toBe(9);
    expect(course.holes.reduce((s, h) => s + h.par, 0)).toBe(36);
    for (const h of course.holes) {
      expect(surfAt(course, h.tee.x + h.tdx, h.tee.y + h.tdy)).toBe(TEE);
      expect(surfAt(course, h.green.x, h.green.y)).toBe(GREEN);
      expect(surfAt(course, h.pinPos.x, h.pinPos.y)).toBe(GREEN);
      const mid = h.segs[h.segs.length - 1];
      // the middle of the fairway, short of the green
      const a = Math.max(0, mid.len - h.gr - 30);
      const x = mid.ax + mid.dx * a;
      const y = mid.ay + mid.dy * a;
      if (h.par > 3) expect([FAIRWAY, GREEN]).toContain(surfAt(course, x, y));
      for (const p of h.pondPos) expect(surfAt(course, p.x, p.y)).toBe(WATER);
      expect(outOfBounds(course, h.green.x, h.green.y)).toBe(false);
    }
  });

  it('keeps trees off the tees, greens and fairway centres', () => {
    expect(course.trees.length).toBeGreaterThan(800);
    for (const h of course.holes) {
      for (const t of course.trees) {
        expect(Math.hypot(t.x - h.green.x, t.y - h.green.y)).toBeGreaterThan(h.gr + 10);
        expect(Math.hypot(t.x - h.tee.x, t.y - h.tee.y)).toBeGreaterThan(6);
      }
    }
  });
});

describe('golf: spectators', () => {
  it('crowds stand in the rough behind ropes at greens, tees and landing zones', () => {
    expect(course.fans.length).toBeGreaterThan(200);
    expect(course.ropes.length).toBeGreaterThan(9);
    const kinds = new Set(course.fanGroups.map((g) => g.kind));
    expect([...kinds].sort()).toEqual(['fairway', 'green', 'tee']);
    for (const f of course.fans) {
      expect(surfAt(course, f.x, f.y)).toBe(ROUGH);
      expect(outOfBounds(course, f.x, f.y)).toBe(false);
    }
  });

  it('a ball can hit one (FORE!), and you can\'t walk through them', () => {
    const f = course.fans[0];
    const b = newBall(f.x - 3, f.y, heightAt(course, f.x - 3, f.y) + 1);
    b.vx = 20;
    b.mode = 'flight';
    for (let i = 0; i < 240 && b.mode === 'flight' && !b.hitFan; i++) stepBall(course, b, BALL_DT, { pin: course.holes[0].pinPos, wind: { x: 0, y: 0 }, trees: true, rng: () => 0.5 });
    expect(b.hitFan).toBe(true);
    const g = new GolfGame(course, 1);
    expect(g.blocked(f.x, f.y, 0.3)).toBe(true);
  });

  it('the cart runs spectators over (they get back up), a crawl just bumps them', () => {
    const g = new GolfGame(course, 4);
    const f = course.fans[10];
    // drive straight at them, fast
    g.player.inCart = true;
    g.cart = { x: f.x - 12, y: f.y, a: 0, v: 14 };
    for (let i = 0; i < 90 && !g.knocked.has(f.i); i++) g.step(1 / 60, { moveX: 0, moveY: -1, run: false });
    expect(g.knocked.has(f.i)).toBe(true);
    expect(g.events.some((e) => e.type === 'bonk' && e.i === f.i && e.how === 'cart')).toBe(true);
    // knocked aside: no longer in the way
    expect(g.fanNear(f.x, f.y, 0.5)).not.toBe(f.i);
    // they get up and walk back
    for (let i = 0; i < 60 * 12; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
    expect(g.knocked.has(f.i)).toBe(false);
    // at a crawl: a bump, nobody falls
    const f2 = course.fans[40];
    g.cart = { x: f2.x - 3, y: f2.y, a: 0, v: 1.5 };
    for (let i = 0; i < 120; i++) g.step(1 / 60, { moveX: 0, moveY: -0.2, run: false });
    expect(g.knocked.has(f2.i)).toBe(false);
  });

  it('a practice swing next to someone bonks them; E gives a fist bump', () => {
    const g = new GolfGame(course, 6);
    const f = course.fans[20];
    g.player.x = f.x - 1;
    g.player.y = f.y;
    const nearest = g.fanNear(g.player.x, g.player.y, 1.8);
    expect(nearest).toBeGreaterThanOrEqual(0);
    expect(g.greet()).toBe(true);
    expect(g.events.some((e) => e.type === 'bump' && e.i === nearest)).toBe(true);
    g.player.face = 0; // facing them
    g.practiceSwing(1);
    expect(g.knocked.has(f.i)).toBe(true);
    expect(g.events.some((e) => e.type === 'bonk' && e.how === 'club')).toBe(true);
  });

  it('a ball that comes to rest in the crowd gets room: they step back, then return when it is gone', () => {
    const g = new GolfGame(course, 8);
    const f = course.fans[60];
    g.placeBall(f.x + 0.5, f.y, false);
    const near = course.fans.filter((x) => Math.hypot(x.x - g.ball.x, x.y - g.ball.y) < MAKE_WAY);
    expect(near.length).toBeGreaterThan(0);
    for (let i = 0; i < 60 * 4; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
    for (const x of near) {
      const at = g.fanPos(x.i);
      expect(Math.hypot(at.x - g.ball.x, at.y - g.ball.y)).toBeGreaterThan(MAKE_WAY);
    }
    // room to stand and address it
    g.goToBall();
    expect(g.enterAddress()).toBe(true);
    g.exitAddress();
    // the ball moves on: everyone goes back to their spot
    g.placeBall(g.current.tee.x, g.current.tee.y, true);
    for (let i = 0; i < 60 * 6; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
    expect(g.aside.size).toBe(0);
  });

  it('holing out over par gets you booed (worse the further over); par or better, a cheer', () => {
    const holeOut = (strokes: number) => {
      const g = new GolfGame(course, 12);
      g.wind = { x: 0, y: 0 };
      const pin = g.pin;
      g.strokes = strokes - 1;
      g.placeBall(pin.x - 1, pin.y, false);
      g.player.x = g.ball.x;
      g.player.y = g.ball.y + 1;
      g.enterAddress();
      g.aim = Math.atan2(pin.y - g.ball.y, pin.x - g.ball.x);
      g.events = [];
      g.swing({ peak: 0.32, tempo: 0.3, err: 0 });
      for (let i = 0; i < 600 && g.mode === 'follow'; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
      expect(g.mode).toBe('holed');
      return g.events.find((e) => e.type === 'crowd') as Extract<GolfEvent, { type: 'crowd' }>;
    };
    const par = course.holes[0].par;
    expect(holeOut(par).mood).toBe('cheer');
    const bogey = holeOut(par + 1);
    expect(bogey.mood).toBe('boo');
    expect(bogey.level).toBe(1);
    expect(holeOut(par + 3).level).toBe(3);
  });

  it('the gallery cheers a holed shot and claps a good one', () => {
    const g = new GolfGame(course, 2);
    g.wind = { x: 0, y: 0 };
    const pin = g.pin;
    g.placeBall(pin.x - 2, pin.y, false);
    g.player.x = g.ball.x;
    g.player.y = g.ball.y + 1;
    g.enterAddress();
    g.aim = Math.atan2(pin.y - g.ball.y, pin.x - g.ball.x);
    g.events = [];
    g.swing({ peak: 0.5, tempo: 0.3, err: 0 });
    for (let i = 0; i < 600 && g.mode === 'follow'; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
    const crowd = g.events.filter((e) => e.type === 'crowd');
    expect(crowd.length).toBeGreaterThan(0);
  });
});

describe('golf: ball', () => {
  it('each club carries about its distance on a full, straight swing', () => {
    for (const c of CLUBS) {
      if (c.putter) continue;
      expect(c.v).toBeGreaterThan(10);
      expect(c.table[20]).toBeCloseTo(c.yd * YD2M, 0);
    }
    // longer clubs go further
    for (let i = 1; i < PUTTER; i++) expect(CLUBS[i].yd).toBeLessThan(CLUBS[i - 1].yd);
  });

  it('a putt that is slow enough drops; a fast one can lip out', () => {
    const pin = course.holes[0].pinPos;
    const roll = (speed: number) => {
      const b = newBall(pin.x - 2, pin.y, heightAt(course, pin.x - 2, pin.y));
      b.vx = speed;
      b.mode = 'roll';
      for (let i = 0; i < 240 * 20 && moving(b); i++) stepBall(course, b, BALL_DT, { pin, wind: { x: 0, y: 0 }, rng: () => 0.5 });
      return b;
    };
    // (the green has some slope, so aim straight from close range)
    expect(roll(2.2).mode).toBe('holed');
    const fast = roll(9);
    expect(fast.mode).not.toBe('holed');
  });

  it('the cup is a little forgiving: a putt just off line, or dying at the edge, still drops', () => {
    const pin = course.holes[0].pinPos;
    const roll = (offset: number, speed: number) => {
      const b = newBall(pin.x - 2, pin.y + offset, heightAt(course, pin.x - 2, pin.y + offset));
      b.vx = speed;
      b.mode = 'roll';
      for (let i = 0; i < 240 * 20 && moving(b); i++) stepBall(course, b, BALL_DT, { pin, wind: { x: 0, y: 0 }, rng: () => 0.5 });
      return b.mode;
    };
    expect(roll(0.03, 2.0)).toBe('holed'); // the break carries it 0.068 m from the centre: outside the real cup's edge (0.054 m)
  });

  it('wind pushes the ball and sidespin curves it', () => {
    const h = course.holes[0];
    const shoot = (wind: { x: number; y: number }, ss: number) => {
      const b = newBall(h.tee.x, h.tee.y, heightAt(course, h.tee.x, h.tee.y) + 0.05);
      const c = CLUBS[4];
      b.vx = 0;
      b.vy = -c.v * Math.cos((c.launch * Math.PI) / 180);
      b.vz = c.v * Math.sin((c.launch * Math.PI) / 180);
      b.sb = c.spin;
      b.ss = ss;
      b.mode = 'flight';
      for (let i = 0; i < 240 * 20 && b.mode === 'flight'; i++) stepBall(course, b, BALL_DT, { pin: h.pinPos, wind, stopAtLand: true, rng: () => 0.5 });
      return b;
    };
    const calm = shoot({ x: 0, y: 0 }, 0);
    expect(Math.abs(calm.x - h.tee.x)).toBeLessThan(1);
    expect(shoot({ x: 5, y: 0 }, 0).x).toBeGreaterThan(calm.x + 3); // a wind from the west drifts it east
    expect(shoot({ x: 0, y: 0 }, 0.8).x).toBeGreaterThan(calm.x + 3); // a slice (going north) curves right: east
    expect(shoot({ x: 0, y: 0 }, -0.8).x).toBeLessThan(calm.x - 3);
  });
});

describe('golf: a round', () => {
  it('tee off with a good swing: the drive goes a long way and the stroke counts', () => {
    const g = new GolfGame(course, 3);
    g.wind = { x: 0, y: 0 };
    g.goToBall();
    expect(g.enterAddress()).toBe(true);
    expect(g.currentClub.id).toBe('DR');
    g.swing({ peak: 1, tempo: 0.3, err: 0 });
    expect(g.strokes).toBe(1);
    expect(g.mode).toBe('follow');
    flyFrom(g);
    expect(['result', 'free']).toContain(g.mode);
    const h = g.current;
    const d = Math.hypot(g.ball.x - h.tee.x, g.ball.y - h.tee.y) * M2YD;
    expect(d).toBeGreaterThan(200);
  });

  it('plays a whole hole with good swings and auto clubs, then moves to the next tee', () => {
    const g = new GolfGame(course, 5);
    g.wind = { x: 0, y: 0 };
    let guard = 0;
    while (g.hole === 0 && guard++ < 6000) {
      if (g.mode === 'free') {
        g.goToBall();
        g.enterAddress();
        // a putt gets the strength for its distance; full shots just under full power
        const c = g.currentClub;
        const peak = c.putter ? Math.min(1.1, (g.pinDist() * 3.28) / [10, 20, 35, 55, 80][g.puttIdx] + 0.02) : Math.min(1, (g.pinDist() / (c.yd * 0.9144)) * 1.05);
        g.swing({ peak: Math.max(0.1, peak), tempo: 0.3, err: 0 });
      }
      g.step(1 / 30, { moveX: 0, moveY: 0, run: false });
    }
    expect(g.hole).toBe(1);
    expect(g.scores[0]).not.toBeNull();
    expect(g.scores[0]!).toBeLessThanOrEqual(7);
  });

  it('a steady bot gets round all nine holes (no hole traps the ball or the round)', () => {
    const g = new GolfGame(course, 11);
    let guard = 0;
    while (g.mode !== 'final' && guard++ < 60000) {
      if (g.mode === 'free') {
        g.goToBall();
        g.enterAddress();
        const c = g.currentClub;
        const d = g.pinDist();
        const peak = c.putter ? Math.min(1.1, (d * 3.28) / [10, 20, 35, 55, 80][g.puttIdx] + 0.03) : Math.min(1, (d / (c.yd * 0.9144)) * 1.02);
        g.swing({ peak: Math.max(0.1, peak), tempo: 0.3, err: 0 });
      }
      g.step(1 / 30, { moveX: 0, moveY: 0, run: false });
    }
    expect(g.mode).toBe('final');
    for (const s of g.scores) {
      expect(s).not.toBeNull();
      expect(s!).toBeLessThanOrEqual(10);
    }
    // a decent round, not a string of pick-ups
    expect(g.scores.reduce<number>((a, s) => a + (s ?? 0), 0)).toBeLessThan(36 + 30);
  });

  it('spin: backspin checks a wedge up (or zips it back), topspin lets it run; the driver barely spins', () => {
    const h = course.holes[0];
    // a sand wedge from 70 m short of the green, straight at the pin
    const play = (spin: number, clubId = 'SW') => {
      const g = new GolfGame(course, 41);
      g.wind = { x: 0, y: 0 };
      const sx = h.green.x;
      const sy = h.green.y + 72; // (hole 1 runs north: south of the green is the approach)
      g.placeBall(sx, sy, false);
      g.player.x = sx;
      g.player.y = sy + 1;
      g.enterAddress();
      g.club = CLUBS.findIndex((c) => c.id === clubId);
      g.aim = Math.atan2(h.green.y - sy, h.green.x - sx);
      g.spin = spin;
      g.swing({ peak: 0.95, tempo: 0.3, err: 0 });
      let landY = 0;
      for (let i = 0; i < 60 * 30 && g.mode === 'follow'; i++) {
        const was = g.ball.mode;
        g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
        if (was === 'flight' && g.ball.mode !== 'flight') landY = g.ball.y;
      }
      // how far past where it landed it finished (+ further on, - came back toward you)
      return landY - g.ball.y;
    };
    const none = play(0);
    const back = play(-1);
    const top = play(1);
    expect(back).toBeLessThan(none - 1);
    expect(top).toBeGreaterThan(none + 1);
    // the driver: hardly any difference
    const g = new GolfGame(course, 42);
    g.club = 0;
    expect(g.spinControl(CLUBS[0])).toBeLessThan(g.spinControl(CLUBS[7]) / 3);
  });

  it('skipping a shot lands it exactly where watching it would', () => {
    const play = (skip: boolean) => {
      const g = new GolfGame(course, 31);
      g.wind = { x: 1, y: 0 };
      g.goToBall();
      g.enterAddress();
      g.swing({ peak: 0.9, tempo: 0.3, err: 0.1 });
      if (skip) g.skipShot();
      else for (let i = 0; i < 60 * 60 && g.mode === 'follow'; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
      return { x: g.ball.x, y: g.ball.y, mode: g.mode, strokes: g.strokes };
    };
    const watched = play(false);
    const skipped = play(true);
    expect(skipped.mode).not.toBe('follow');
    expect(skipped.x).toBeCloseTo(watched.x, 6);
    expect(skipped.y).toBeCloseTo(watched.y, 6);
    expect(skipped.strokes).toBe(watched.strokes);
  });

  it('water costs a stroke and drops the ball on dry land', () => {
    const g = new GolfGame(course, 7);
    g.setupHole(6); // the par 3 over the water
    g.wind = { x: 0, y: 0 };
    g.goToBall();
    g.enterAddress();
    // land it in the middle of the pond
    const pond = g.current.pondPos[0];
    const want = Math.hypot(pond.x - g.ball.x, pond.y - g.ball.y);
    g.aim = Math.atan2(pond.y - g.ball.y, pond.x - g.ball.x);
    let peak = 0.2;
    while (carryAt(g.currentClub, peak) < want && peak < 1.2) peak += 0.01;
    g.swing({ peak, tempo: 0.3, err: 0 });
    flyFrom(g);
    expect(g.strokes).toBe(2);
    expect(surfAt(course, g.ball.x, g.ball.y)).not.toBe(WATER);
  });

  it('walking and driving: blocked by water and trees, the cart is quicker', () => {
    const g = new GolfGame(course, 9);
    const start = { x: g.player.x, y: g.player.y };
    for (let i = 0; i < 60; i++) g.step(1 / 60, { moveX: 0, moveY: -1, run: false });
    const walked = Math.hypot(g.player.x - start.x, g.player.y - start.y);
    expect(walked).toBeGreaterThan(3);
    g.player.x = g.cart.x + 1;
    g.player.y = g.cart.y;
    expect(g.enterCart()).toBe(true);
    const c0 = { x: g.cart.x, y: g.cart.y };
    for (let i = 0; i < 180; i++) g.step(1 / 60, { moveX: 0, moveY: -1, run: false });
    expect(Math.hypot(g.cart.x - c0.x, g.cart.y - c0.y)).toBeGreaterThan(walked * 2);
    g.leaveCart();
    expect(g.player.inCart).toBe(false);
    // you can't walk into a pond
    const p = course.holes[6].pondPos[0];
    g.player.x = p.x - p.r - 3;
    g.player.y = p.y;
    for (let i = 0; i < 300; i++) g.step(1 / 60, { moveX: 1, moveY: 0, run: true });
    expect(surfAt(course, g.player.x, g.player.y)).not.toBe(WATER);
  });
});

describe('golf: playing with friends', () => {
  it('holing out waits for the others (you can roam); the host moves everyone on; going solo carries on', () => {
    const g = new GolfGame(course, 21);
    g.multi = true;
    g.wind = { x: 0, y: 0 };
    const pin = g.pin;
    g.placeBall(pin.x - 1, pin.y, false);
    g.player.x = g.ball.x;
    g.player.y = g.ball.y + 1;
    g.enterAddress();
    g.aim = Math.atan2(pin.y - g.ball.y, pin.x - g.ball.x);
    g.swing({ peak: 0.32, tempo: 0.3, err: 0 });
    for (let i = 0; i < 60 * 8; i++) g.step(1 / 60, { moveX: 0, moveY: 0, run: false });
    // still on hole 1, free to walk about, can't play on
    expect(g.hole).toBe(0);
    expect(g.holeDone).toBe(true);
    expect(g.mode).toBe('free');
    expect(g.canAddress()).toBe(false);
    const x0 = g.player.x;
    for (let i = 0; i < 30; i++) g.step(1 / 60, { moveX: 1, moveY: 0, run: false });
    expect(g.player.x).toBeGreaterThan(x0);
    // the host says next hole, with its wind
    g.setupHole(1);
    g.setWind({ x: 2, y: -1 });
    expect(g.hole).toBe(1);
    expect(g.holeDone).toBe(false);
    expect(g.wind).toEqual({ x: 2, y: -1 });
    // the end of the round
    g.finish();
    expect(g.mode).toBe('final');
    // left alone mid-wait: you carry on to the next hole yourself
    const h = new GolfGame(course, 22);
    h.multi = true;
    h.holeDone = true;
    h.endMulti();
    expect(h.multi).toBe(false);
    expect(h.hole).toBe(1);
  });
});

describe('golf: swing', () => {
  it('pull back, push through: power from the backswing, tempo from the downswing, curve from drift', () => {
    const s = new SwingTracker(200);
    s.start(100, 100);
    s.move(100, 200, 0);
    s.move(100, 300, 100); // full
    s.move(100, 280, 400); // top: down starts
    s.move(110, 200, 500);
    const r = s.move(120, 99, 650)!;
    expect(r).not.toBeNull();
    expect(r.peak).toBeCloseTo(1, 2);
    expect(r.tempo).toBeCloseTo(0.25, 2);
    expect(r.err).toBeGreaterThan(0); // drifted right
    expect(s.state).toBe('idle');
  });
});
