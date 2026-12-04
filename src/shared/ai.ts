import { DEFAULT_ROLE, ENEMY_BY_ID, type EnemyRole } from './director';
import { nextRandom, normalize, type Vec } from './math';
import { findPath, flowTarget, isWalkable, lineWalkable } from './nav';
import type { Brain, Human, World } from './types';
import { BODY_WIDTH, chestAt, clearShot, DODGE_COST, exposure, foot, isMelee, pivot, statsFor } from './world';

export function newBrain(w: World, e: Human): Brain {
  return {
    targetId: -1,
    mode: 'advance',
    goalX: 0,
    goalY: 0,
    hasGoal: false,
    peekX: 0,
    peekY: 0,
    path: [],
    pathToX: 0,
    pathToY: 0,
    repath: 0,
    modeTimer: 0,
    rethink: 0,
    checkTimer: 0,
    hurt: 0,
    strafeDir: nextRandom(w.rng) < 0.5 ? 1 : -1,
    reaction: 0.6 + nextRandom(w.rng) * 0.6,
    burst: 0,
    charge: 0,
    aimX: e.x,
    aimY: e.y,
    direct: false,
    directTimer: nextRandom(w.rng) * 0.25,
    lastX: e.x,
    lastY: e.y,
    stuckTime: 0,
    unstuck: 0,
    unstuckX: 0,
    unstuckY: 0,
    agility: e.kind === 'tank' ? 0 : roleOf(e).dodge,
    dodgeCheck: nextRandom(w.rng) * 0.2,
    leashX: 0,
    leashY: 0,
    leashR: 0,
    aggroR: 0,
    alert: 0,
    postX: 0,
    postY: 0,
  };
}

export const roleOf = (h: Human): EnemyRole => ENEMY_BY_ID[h.kind]?.role ?? DEFAULT_ROLE;
const between = (w: World, [a, b]: [number, number]) => a + nextRandom(w.rng) * (b - a);
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Enemy brain. It only writes `h.input`, exactly like a keyboard would.
 *
 * Every enemy fights like a small cover shooter soldier, tuned by its role (see director.ts):
 * - Far away, it closes in along the shared flow field (shooting if it gets a clear shot).
 * - In range, it picks a cover spot: hidden from you, inside its preferred distance, away from
 *   its friends, ideally from a side you aren't aiming at. Low cover is best: it can shoot over it.
 * - Behind tall cover it hides (and reloads), then steps out to peek and shoot, then ducks back.
 * - If you flank it (its spot is exposed) or it gets hurt, it moves to a new spot.
 * - Aggressive roles keep leapfrogging closer; marksmen show a laser before they fire.
 * Tanks have their own simpler logic (tankThink): hold at cannon range, turret slow to turn.
 */
export function updateBrain(w: World, h: Human, dt: number) {
  const b = h.brain!;
  const inp = h.input;

  // pushing but not moving for a moment → sidestep briefly and repath
  const wanted = Math.hypot(inp.moveX, inp.moveY) > 0.3;
  const moved = Math.hypot(h.x - b.lastX, h.y - b.lastY);
  b.stuckTime = wanted && moved < 0.25 && b.unstuck <= 0 && !h.ghost && h.speed > 0 ? b.stuckTime + dt : 0;
  if (b.stuckTime > 0.3) {
    const s = nextRandom(w.rng) < 0.5 ? 1 : -1;
    b.unstuck = 0.3 + nextRandom(w.rng) * 0.2;
    b.unstuckX = -inp.moveY * s;
    b.unstuckY = inp.moveX * s;
    b.stuckTime = 0;
    b.direct = false;
    b.path = [];
    b.repath = 0;
  }
  b.lastX = h.x;
  b.lastY = h.y;

  think(w, h, dt);
  maybeDodge(w, h, dt);

  if (b.unstuck > 0 && !inp.dodge) {
    b.unstuck -= dt;
    inp.moveX = b.unstuckX;
    inp.moveY = b.unstuckY;
  }
}

function think(w: World, h: Human, dt: number) {
  const b = h.brain!;
  const inp = h.input;
  inp.fire = false;
  inp.reload = false;
  inp.sprint = false;
  inp.dodge = false;

  // nearest living player (someone picking cards can't be hurt: anyone else first)
  let target: Human | null = null;
  let bestD = Infinity;
  for (const o of w.humans) {
    if (!o.alive || o.team === h.team) continue;
    const d = Math.hypot(o.x - h.x, o.y - h.y) + (o.invulnerable ? 1e6 : 0);
    if (d < bestD) {
      bestD = d;
      target = o;
    }
  }
  if (!target) {
    inp.moveX = inp.moveY = 0;
    return;
  }
  if (b.targetId !== target.id) {
    b.targetId = target.id;
    b.reaction = 0.5 + nextRandom(w.rng) * 0.5;
  }
  const tp = pivot(target);
  const tf = foot(target);
  const me = foot(h);

  if (h.kind === 'tank') return tankThink(w, h, target, dt);

  // mission guards: on watch at their post until you come near their site (or shoot them)
  if (b.leashR > 0) {
    const nearSite = Math.hypot(tf.x - b.leashX, tf.y - b.leashY) < b.aggroR;
    b.alert = nearSite || b.hurt > 0 ? 5 : Math.max(0, b.alert - dt);
    if (b.alert <= 0) return guardPost(w, h, tp, dt);
  }
  // dug-in machine gunners never move: they just traverse and fire
  if (h.speed === 0) return gunnerThink(w, h, target, dt);
  if (isMelee(h)) {
    inp.aimX = tp.x;
    inp.aimY = tp.y + 20;
    chaseFlow(w, h, tf, dt);
    return;
  }

  const role = roleOf(h);
  const gun = statsFor(h, h.guns[0]);
  const d = dist(me, tf);
  b.hurt = Math.max(0, b.hurt - dt);
  b.rethink -= dt;
  b.modeTimer -= dt;
  b.checkTimer -= dt;

  // aim: lags behind your chest and wobbles (worse at range, while moving, and for sloppy roles)
  const moving = b.mode === 'advance' || b.mode === 'move';
  const wobble = (24 + d * 0.1) * role.wobble * (moving ? 1.5 : 1);
  const steady = b.charge > 0 ? 0.25 : 1; // a marksman lining up holds steady
  const tx = tp.x + (nextRandom(w.rng) - 0.5) * wobble * steady;
  const ty = tp.y + 12 + (nextRandom(w.rng) - 0.5) * wobble * steady;
  const k = Math.min(1, dt * (b.charge > 0 ? 2 : 4));
  b.aimX += (tx - b.aimX) * k;
  b.aimY += (ty - b.aimY) * k;
  inp.aimX = b.aimX;
  inp.aimY = b.aimY;

  // it shoots through low cover (some rounds get over it), never through walls
  const inRange = d < gun.range * 0.95 && d < role.maxD + 240;
  // judged from the chest (like spot picking), so the answer doesn't flicker with aim wobble
  const canShoot = inRange && clearShot(w, chestAt(me), tf, true);

  const fresh = !h.winded && h.stamina > 15;

  // --- rush: aggressive types charge in when you're reloading or hurt
  if (b.mode === 'rush') {
    if (d < role.maxD * 0.8 || !fresh) {
      b.mode = 'move';
      b.rethink = 0; // pick a spot up close
    } else {
      chaseFlow(w, h, tf, dt);
      inp.sprint = true;
      return;
    }
  } else if (!b.leashR && role.aggression >= 0.8 && fresh && d > role.maxD * 1.3 && d < 420 && b.mode !== 'advance') {
    const g = target.guns[0];
    const opening = (g && g.reloadTimer > 0) || target.hp < target.maxHp * 0.4;
    if (opening) {
      b.mode = 'rush';
      b.burst = 0;
      b.charge = 0;
      chaseFlow(w, h, tf, dt);
      inp.sprint = true;
      return;
    }
  }

  // --- leashed guards never leave their site: back to it if they've strayed
  if (b.leashR > 0 && Math.hypot(me.x - b.leashX, me.y - b.leashY) > b.leashR * 1.3) {
    goTo(w, h, { x: b.postX, y: b.postY }, dt);
    shootLogic(w, h, role, canShoot, true, dt);
    b.mode = 'move';
    b.hasGoal = true;
    b.goalX = b.postX;
    b.goalY = b.postY;
    return;
  }

  // --- far away: close in (aggressive types sprint; everyone sprints when very far)
  if (!b.leashR && (d > role.maxD + 260 || (b.mode === 'advance' && d > role.maxD + 140))) {
    b.mode = 'advance';
    b.hasGoal = false;
    chaseFlow(w, h, tf, dt);
    inp.sprint = fresh && (role.aggression >= 0.5 || d > role.maxD + 500);
    if (!inp.sprint) shootLogic(w, h, role, canShoot, true, dt);
    return;
  }

  // --- in the fight: is it time for a (new) spot?
  let needSpot = !b.hasGoal || b.mode === 'advance' || b.rethink <= 0;
  if (!needSpot && (b.mode === 'hold' || b.mode === 'hide') && b.checkTimer <= 0) {
    b.checkTimer = 0.3;
    const exp = exposure(w, tf, { x: b.goalX, y: b.goalY });
    if (exp >= 1 || (exp > 0 && b.hurt > 0.4)) needSpot = true; // you flanked it, or it's taking fire
    if (d < role.minD * 0.5 && role.aggression < 0.8) needSpot = true; // you're right on top of it
  }
  if (needSpot) {
    const spot = pickSpot(w, h, role, target);
    b.goalX = spot.x;
    b.goalY = spot.y;
    b.hasGoal = true;
    b.mode = 'move';
    b.rethink = (role.aggression > 0.6 ? 2.5 : 5) + nextRandom(w.rng) * 3;
  }

  const goal = { x: b.goalX, y: b.goalY };
  switch (b.mode) {
    case 'move': {
      const left = dist(me, goal);
      if (left > 8) {
        goTo(w, h, goal, dt);
        // dash between cover: longer hops, any hop while taking fire, and aggressive types always
        inp.sprint = fresh && (left > (role.aggression >= 0.5 ? 60 : 120) || (b.hurt > 0 && left > 40));
        if (!inp.sprint) shootLogic(w, h, role, canShoot, true, dt);
        else noShot(b);
        break;
      }
      stop(inp);
      // arrived: can it fight from here, or does it have to peek?
      if (clearShot(w, chestAt(goal), tf, true)) {
        b.mode = 'hold';
        b.modeTimer = between(w, role.peek) * 2;
      } else {
        b.mode = 'hide';
        b.modeTimer = between(w, role.hide);
      }
      break;
    }
    case 'hold':
      stop(inp);
      if (canShoot) shootLogic(w, h, role, true, false, dt);
      else {
        noShot(b);
        reloadIfNeeded(h);
        if (b.modeTimer <= 0) b.rethink = 0; // lost you: find a better angle
      }
      break;
    case 'hide':
      stop(inp);
      noShot(b);
      reloadIfNeeded(h);
      if (b.modeTimer <= 0) {
        const peek = findPeek(w, h, goal, tf);
        if (peek) {
          b.peekX = peek.x;
          b.peekY = peek.y;
          b.mode = 'peek';
          b.reaction = Math.min(b.reaction, 0.15); // it knows where you are: quick to fire
          b.modeTimer = between(w, role.peek);
        } else b.rethink = 0;
      }
      break;
    case 'peek': {
      const peek = { x: b.peekX, y: b.peekY };
      if (dist(me, peek) > 6) goTo(w, h, peek, dt);
      else stop(inp);
      shootLogic(w, h, role, canShoot, false, dt, 2.2);
      const ducking = b.hurt > 0.45 && role.aggression < 0.8;
      if (b.modeTimer <= 0 || ducking) {
        b.mode = 'move'; // back behind cover
        b.burst = 0;
        b.charge = 0;
      }
      break;
    }
  }
}

function stop(inp: Human['input']) {
  inp.moveX = inp.moveY = 0;
}

function noShot(b: Brain) {
  b.burst = 0;
  b.charge = 0;
  b.reaction = Math.max(b.reaction, 0.25);
}

function reloadIfNeeded(h: Human) {
  const g = h.guns[0];
  if (g.reloadTimer <= 0 && g.ammo < statsFor(h, g).clip) h.input.reload = true;
}

/** Pull the trigger like a person would: reaction delay, bursts, marksman wind-up. */
function shootLogic(w: World, h: Human, role: EnemyRole, canShoot: boolean, moving: boolean, dt: number, eager = 1) {
  const b = h.brain!;
  const inp = h.input;
  if (!canShoot) return noShot(b);
  if (b.reaction > 0) {
    b.reaction -= dt;
    return;
  }
  if (role.charge > 0) {
    if (b.charge > 0) {
      b.charge -= dt;
      if (b.charge <= 0) inp.fire = true;
    } else if (!moving && h.guns[0].cooldown <= 0 && h.guns[0].reloadTimer <= 0 && nextRandom(w.rng) < dt * role.fireRate * 2 * eager) {
      b.charge = role.charge;
    }
    return;
  }
  if (b.burst > 0) {
    b.burst -= dt;
    inp.fire = true;
    return;
  }
  const aimErr = Math.hypot(b.aimX - inp.aimX, b.aimY - inp.aimY);
  if (aimErr < 40 + BODY_WIDTH && nextRandom(w.rng) < dt * role.fireRate * (moving ? 0.5 : 1.4) * eager) {
    inp.fire = true;
    if (role.burst[1] > 0) b.burst = between(w, role.burst);
  }
}

/**
 * Score cover spots (plus a few open fallbacks) around where this enemy would like to be.
 * Hidden from you > able to shoot you > inside its distance band > short walk > not crowding
 * friends > coming from a different side.
 */
function pickSpot(w: World, h: Human, role: EnemyRole, target: Human): Vec {
  const b = h.brain!;
  const me = foot(h);
  const tf = foot(target);
  const d = dist(me, tf) || 1;
  const u = { x: (me.x - tf.x) / d, y: (me.y - tf.y) / d };
  const want = Math.max(role.minD, Math.min(role.maxD, d * (1 - role.aggression * 0.35)));
  const desired = { x: tf.x + u.x * want, y: tf.y + u.y * want };

  const cands = new Set<Vec>();
  for (const c of w.coverGrid.query({ x: desired.x - 260, y: desired.y - 260, w: 520, h: 520 })) cands.add(c);
  for (const c of w.coverGrid.query({ x: me.x - 180, y: me.y - 180, w: 360, h: 360 })) cands.add(c);
  // open-ground fallbacks on wide arcs around you (lets it walk around big obstacles to flank)
  const base = Math.atan2(u.y, u.x);
  for (let i = -6; i <= 6; i++) {
    const a = base + i * 0.26;
    for (const r of [want, want * 1.35]) cands.add({ x: tf.x + Math.cos(a) * r, y: tf.y + Math.sin(a) * r * 0.8 });
  }

  const others: Vec[] = [];
  for (const o of w.humans) {
    if (o === h || !o.alive || o.team !== h.team || !o.brain || o.ghost) continue;
    others.push(o.brain.hasGoal ? { x: o.brain.goalX, y: o.brain.goalY } : foot(o));
  }
  const otherDirs = others.map((o) => normalize(o.x - tf.x, o.y - tf.y));
  const tpv = pivot(target);
  const aim = normalize(target.aimX - tpv.x, target.aimY - tpv.y);

  let list = [...cands];
  // cap the work: a random sample if there are lots of candidates
  while (list.length > 60) list.splice(Math.floor(nextRandom(w.rng) * list.length), 1);

  let best: Vec = b.leashR > 0 ? { x: b.postX, y: b.postY } : desired;
  let bestS = -Infinity;
  for (const c of list) {
    if (c.x < 20 || c.y < 70 || c.x > w.width - 20 || c.y > w.height - 12) continue;
    if (!isWalkable(w.nav, c)) continue;
    const ci = Math.floor(c.y / w.nav.cell) * w.nav.cols + Math.floor(c.x / w.nav.cell);
    if (!w.reach[ci]) continue;
    const dc = dist(c, tf);
    if (dc < 36) continue;
    if (b.leashR > 0 && Math.hypot(c.x - b.leashX, c.y - b.leashY) > b.leashR) continue; // guards stay at their site
    let s = 0;
    if (dc < role.minD) s -= (role.minD - dc) * 0.25;
    if (dc > role.maxD) s -= (dc - role.maxD) * 0.15;
    s += role.aggression * (role.maxD - dc) * 0.03;
    s -= dist(me, c) * 0.04;
    const exp = exposure(w, tf, c);
    s += (1 - exp) * (30 + (b.hurt > 0 ? 20 : 0));
    const shoot = clearShot(w, chestAt(c), tf, true);
    if (shoot) s += 18;
    if (shoot && exp <= 0.5) {
      // low cover only really pays off when hugging it: then its own shots go over cleanly while
      // yours mostly don't. Standing well back, the sandbags block both sides alike.
      s += clearShot(w, chestAt(c), tf) ? 16 : 3;
    }
    // hidden with no shot is only useful if it can lean out to fire
    if (!shoot) s += peekFrom(w, c, tf, b.strafeDir) ? 12 : -35;
    for (const o of others) {
      const dd = dist(c, o);
      if (dd < 70) s -= (70 - dd) * 0.6;
    }
    if (role.flank > 0) {
      const cu = normalize(c.x - tf.x, c.y - tf.y);
      if (otherDirs.length) {
        const avg = otherDirs.reduce((a, o) => a + (o.x * cu.x + o.y * cu.y), 0) / otherDirs.length;
        s -= role.flank * 12 * avg;
      }
      s += role.flank * 10 * (1 - (cu.x * aim.x + cu.y * aim.y)) * 0.5;
    }
    s += nextRandom(w.rng) * 5;
    if (s > bestS) {
      bestS = s;
      best = c;
    }
  }
  return { x: best.x, y: best.y };
}

/** A spot just to the side of tall cover from which there's a shot at you. */
function peekFrom(w: World, goal: Vec, tf: Vec, side: 1 | -1): (Vec & { side: 1 | -1 }) | null {
  const toward = normalize(tf.x - goal.x, tf.y - goal.y);
  const perp = { x: -toward.y, y: toward.x };
  for (const off of [22, 40, 60]) {
    for (const s of [side, -side as 1 | -1]) {
      const p = { x: goal.x + perp.x * off * s + toward.x * 6, y: goal.y + perp.y * off * s + toward.y * 6 };
      if (!isWalkable(w.nav, p) || !lineWalkable(w.nav, goal, p)) continue;
      if (!clearShot(w, chestAt(p), tf, true)) continue;
      return { ...p, side: s };
    }
  }
  return null;
}

function findPeek(w: World, h: Human, goal: Vec, tf: Vec): Vec | null {
  const p = peekFrom(w, goal, tf, h.brain!.strafeDir);
  if (p) h.brain!.strafeDir = p.side;
  return p;
}

function walkToward(inp: Human['input'], from: Vec, to: Vec) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const l = Math.hypot(dx, dy);
  if (l < 1) return stop(inp);
  inp.moveX = dx / l;
  inp.moveY = dy / l;
}

/** Walk to a specific point: straight if clear, otherwise along an A* path (refreshed now and then). */
function goTo(w: World, h: Human, to: Vec, dt: number) {
  const b = h.brain!;
  const me = foot(h);
  if (lineWalkable(w.nav, me, to)) {
    b.path = [];
    return walkToward(h.input, me, to);
  }
  b.repath -= dt;
  if (b.repath <= 0 || b.path.length === 0 || dist({ x: b.pathToX, y: b.pathToY }, to) > 4) {
    b.path = findPath(w.nav, me, to) ?? [];
    b.pathToX = to.x;
    b.pathToY = to.y;
    b.repath = 0.8 + nextRandom(w.rng) * 0.4;
  }
  while (b.path.length && dist(b.path[0], me) < 6) b.path.shift();
  walkToward(h.input, me, b.path[0] ?? to);
}

/** Close the distance from far away: straight if the way is clear, else follow the flow field. */
function chaseFlow(w: World, h: Human, tf: Vec, dt: number) {
  const b = h.brain!;
  const me = foot(h);
  b.directTimer -= dt;
  if (b.directTimer <= 0) {
    b.direct = dist(me, tf) < 320 && lineWalkable(w.nav, me, tf);
    b.directTimer = 0.2 + nextRandom(w.rng) * 0.1;
  }
  const to = (b.direct ? tf : flowTarget(w.nav, w.flow, me)) ?? tf;
  walkToward(h.input, me, to);
}

/**
 * The tank: rolls in until it's at cannon range, backs off if you get close, and otherwise
 * creeps sideways. Its turret turns slowly, so you can see where the next shell is going: the
 * cannon fires once the turret is roughly on you; the machine gun rattles in bursts.
 */
function tankThink(w: World, h: Human, target: Human, dt: number) {
  const b = h.brain!;
  const inp = h.input;
  const me = foot(h);
  const tf = foot(target);
  const tp = pivot(target);
  const d = dist(me, tf);

  // turret traverse: slow and steady
  const k = Math.min(1, dt * 1.3);
  b.aimX += (tp.x - b.aimX) * k;
  b.aimY += (tp.y + 14 - b.aimY) * k;
  inp.aimX = b.aimX;
  inp.aimY = b.aimY;

  if (d > 460) chaseFlow(w, h, tf, dt);
  else if (d < 230) walkToward(inp, tf, me); // reverse away from you
  else {
    // (tanks don't pick cover, so `rethink` doubles as the creep-direction timer)
    b.rethink -= dt;
    if (b.rethink <= 0) {
      b.strafeDir = b.strafeDir === 1 ? -1 : 1;
      b.rethink = 2.5 + nextRandom(w.rng) * 2;
    }
    const nx = (tf.x - me.x) / (d || 1);
    const ny = (tf.y - me.y) / (d || 1);
    inp.moveX = -ny * 0.5 * b.strafeDir;
    inp.moveY = nx * 0.5 * b.strafeDir;
  }

  const canShoot = d < 700 && clearShot(w, chestAt(me), tf, true);
  if (!canShoot) return;
  // machine gun: 1.3s bursts, 1.5s pauses
  b.modeTimer -= dt;
  if (b.modeTimer <= -1.5) b.modeTimer = 1.3;
  const burst = b.modeTimer > 0 && d < 600;
  // cannon: only when the turret has come round onto you
  const cannon = h.guns[0];
  const onTarget = Math.hypot(b.aimX - tp.x, b.aimY - tp.y - 14) < 40;
  const cannonReady = cannon.reloadTimer <= 0 && cannon.cooldown <= 0 && cannon.ammo > 0;
  inp.fire = burst || (onTarget && cannonReady);
}

/**
 * Agile enemies dodge-roll like you do (same rules: invulnerable mid-roll, stamina, cooldown,
 * no shooting). A few times a second they look for a reason:
 * - one of your rounds is about to hit them (they roll out of its line),
 * - they just got hit while out in the open (they roll on toward their cover, or sideways),
 * - they're rushing you and have ground left to close (they roll in).
 * The roll goes wherever `input.move` points, so this just sets the direction and presses dodge.
 */
function maybeDodge(w: World, h: Human, dt: number) {
  const b = h.brain!;
  const inp = h.input;
  if (b.agility <= 0 || h.box || h.ghost || isMelee(h)) return;
  if (h.dodgeTime > 0 || h.dodgeCooldown > 0 || h.stamina < DODGE_COST) return;
  b.dodgeCheck -= dt;
  if (b.dodgeCheck > 0) return;
  b.dodgeCheck = 0.12 + nextRandom(w.rng) * 0.1;
  const f = foot(h);
  const cy = f.y - 2; // middle of the ground area bullets hit
  const roll = (x: number, y: number) => {
    const l = Math.hypot(x, y) || 1;
    inp.moveX = x / l;
    inp.moveY = y / l;
    inp.dodge = true;
    inp.fire = false;
    b.burst = 0;
    b.charge = 0;
  };

  // 1. a round on its way in
  for (const bl of w.bullets) {
    if (bl.team === h.team) continue;
    const dx = f.x - bl.x;
    const dy = cy - bl.y;
    if (dx * dx + dy * dy > 170 * 170) continue;
    const v = Math.hypot(bl.vx, bl.vy) || 1;
    if ((dx * bl.vx + dy * bl.vy) / v <= 0) continue; // already past
    const across = (dx * bl.vy - dy * bl.vx) / v; // which side of the line it's on
    if (Math.abs(across) > 24) continue;
    if (nextRandom(w.rng) > b.agility * 0.65) return;
    const side = across >= 0 ? 1 : -1;
    roll((bl.vy / v) * side, (-bl.vx / v) * side);
    return;
  }

  // 2. just took a hit while exposed
  const exposed = b.mode === 'move' || b.mode === 'advance' || b.mode === 'peek';
  if (b.hurt > 0.5 && exposed && nextRandom(w.rng) < b.agility * 0.5) {
    if (b.hasGoal && Math.hypot(b.goalX - f.x, b.goalY - f.y) > 40) roll(b.goalX - f.x, b.goalY - f.y);
    else roll(-inp.moveY || 1, inp.moveX);
    return;
  }

  // 3. rushing in
  if (b.mode === 'rush') {
    const t = w.humans.find((o) => o.id === b.targetId);
    if (!t) return;
    const tf = foot(t);
    const d = Math.hypot(tf.x - f.x, tf.y - f.y);
    if (d > 140 && d < 320 && nextRandom(w.rng) < b.agility * 0.35) roll(tf.x - f.x, tf.y - f.y);
  }
}

/** A guard on watch: back to its post, eyes outward toward you, not firing. */
function guardPost(w: World, h: Human, tp: Vec, dt: number) {
  const b = h.brain!;
  const inp = h.input;
  const me = foot(h);
  const post = { x: b.postX, y: b.postY };
  if (Math.hypot(me.x - post.x, me.y - post.y) > 10) goTo(w, h, post, dt);
  else stop(inp);
  // look roughly your way, lazily
  const k = Math.min(1, dt * 1.5);
  b.aimX += (tp.x - b.aimX) * k;
  b.aimY += (tp.y + 12 - b.aimY) * k;
  inp.aimX = b.aimX;
  inp.aimY = b.aimY;
  b.burst = 0;
  b.charge = 0;
  b.mode = 'hold';
  b.reaction = Math.max(b.reaction, 0.4); // takes a beat to react once you show up
}

/** Stationary machine gunner: slow traverse, long bursts when it has a shot. */
function gunnerThink(w: World, h: Human, target: Human, dt: number) {
  const b = h.brain!;
  const inp = h.input;
  const role = roleOf(h);
  stop(inp);
  const tp = pivot(target);
  const tf = foot(target);
  const d = Math.hypot(tf.x - foot(h).x, tf.y - foot(h).y);
  const wobble = (20 + d * 0.08) * role.wobble;
  const k = Math.min(1, dt * 2.2);
  b.aimX += (tp.x + (nextRandom(w.rng) - 0.5) * wobble - b.aimX) * k;
  b.aimY += (tp.y + 12 + (nextRandom(w.rng) - 0.5) * wobble - b.aimY) * k;
  inp.aimX = b.aimX;
  inp.aimY = b.aimY;
  const gun = statsFor(h, h.guns[0]);
  const canShoot = d < Math.min(gun.range * 0.95, role.maxD) && clearShot(w, chestAt(foot(h)), tf, true);
  shootLogic(w, h, role, canShoot, false, dt);
}
