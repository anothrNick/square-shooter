import type { GunStats } from './progression';
import { passiveLevel } from './progression';
import { nextRandom, type Rect, type Vec } from './math';
import { flowTarget, isWalkable, lineWalkable } from './nav';
import { operatorFor } from './squad';
import type { Ally, Bullet, GunState, Human, Operator, World } from './types';
import { SIDEARM } from './guns';
import { BULLET_Z, clearShot, damage, DT, explode, foot, muzzle, pivot, players, statsFor } from './world';

/**
 * The specialists. Their kits are "guns" for leveling (see guns.ts `special`), but instead of
 * firing at your aim point each fights its own way:
 * - Rex (k9): dogs run down the nearest enemy and hold it in their jaws (pinned: can't move)
 * - Thump (mortar): volleys lobbed over all cover onto the thickest crowd
 * - Wrench (turret): sentry turrets dropped where he stands, and repairs to nearby cover
 * - Bulwark (shield): walks in front of you blocking bullets (see activeShields), shoves the close
 * - Ghost (drone): a drone that flies over cover and shoots down at enemies behind it
 */
export function stepAllies(w: World) {
  for (const p of players(w)) {
    for (const g of p.guns) {
      const def = statsFor(p, g);
      if (!def.special) continue;
      // your own kit is carried by you; the rest by their operators
      const op: Human | undefined = g === p.guns[0] ? p : operatorFor(w, p.id, g.id);
      if (!op) continue;
      if (def.special === 'k9') dogs(w, p, op, g, def);
      else if (def.special === 'mortar') mortar(w, p, op, g, def);
      else if (def.special === 'turret') turrets(w, p, op, g, def);
      else if (def.special === 'shield') shove(w, p, op, g, def);
      else if (def.special === 'drone') drone(w, p, op, g, def);
      else if (def.special === 'sniper') sniper(w, p, op, g, def);
      else if (def.special === 'smoke') smoke(w, p, op, g, def);
      else if (def.special === 'radio') radio(w, p, op, g, def);
    }
  }
  for (const a of w.allies) {
    if (a.kind === 'smoke') stepCloud(w, a);
    else if (a.kind === 'strike') stepStrike(w, a);
  }
  // allies whose specialist is gone (or whose turret packed up) leave the field
  const role = { dog: 'k9', turret: 'turret', drone: 'drone', smoke: 'smoke', strike: 'radio' } as const;
  w.allies = w.allies.filter((a) => {
    const owner = w.humans.find((h) => h.id === a.ownerId && h.alive);
    if (!owner || !owner.guns.some((g) => g.id === role[a.kind])) return false;
    if (a.kind === 'turret' || a.kind === 'smoke') return a.life > 0;
    if (a.kind === 'strike') return a.index < (a.total ?? 0);
    return true;
  });
}

function newAlly(w: World, kind: Ally['kind'], ownerId: number, at: Vec, index = 0): Ally {
  return { id: w.nextId++, kind, ownerId, x: at.x, y: at.y, z: kind === 'drone' ? 46 : 0, targetId: 0, cooldown: 0, life: 0, angle: 0, moving: false, animTime: 0, biting: false, seed: nextRandom(w.rng) * 1000, index, side: 1, face: 1 };
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Living enemies whose feet are within `r` of `at` (tanks optional). */
function enemiesNear(w: World, at: Vec, r: number, tanks = true): Human[] {
  const out: Human[] = [];
  for (const h of w.humanGrid.query({ x: at.x - r, y: at.y - r - 60, w: r * 2, h: r * 2 + 60 })) {
    if (h.team !== 'enemy' || !h.alive || (!tanks && h.box)) continue;
    if (dist(foot(h), at) <= r) out.push(h);
  }
  return out;
}

function nearest(at: Vec, list: Human[]): Human | undefined {
  let best: Human | undefined;
  let bd = Infinity;
  for (const h of list) {
    const d = dist(foot(h), at);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

/** Where a chest-height shot should aim to hit someone (ground plane, like bullets). */
const chestOf = (h: Human): Vec => {
  const f = foot(h);
  return { x: f.x, y: f.y - 12 };
};

function shoot(w: World, p: Human, gun: Bullet['gun'], from: Vec, to: Vec, def: GunStats, extra: Partial<Bullet> = {}) {
  const base = Math.atan2(to.y - from.y, to.x - from.x);
  for (let k = 0; k < def.pellets; k++) {
    const a = base + (nextRandom(w.rng) - 0.5) * def.spread + (def.pellets > 1 ? (k - (def.pellets - 1) / 2) * 0.06 : 0);
    const range = extra.range ?? def.range;
    w.bullets.push({
      id: w.nextId++,
      ownerId: p.id,
      team: 'player',
      gun,
      x: from.x,
      y: from.y,
      ox: from.x,
      oy: from.y,
      vx: Math.cos(a) * def.bulletSpeed,
      vy: Math.sin(a) * def.bulletSpeed,
      range,
      maxRange: range,
      damage: def.damage,
      size: def.bulletSize,
      color: def.bulletColor,
      pierce: def.pierce,
      hits: [],
      passed: [],
      blast: 0,
      knockback: def.knockback,
      pen: 0.15 * passiveLevel(p, 'penetration'),
      ...extra,
    });
  }
}

// --- Rex: K9 ------------------------------------------------------------------------------------

/** How long a bite holds an enemy in place (refreshed while the dog hangs on). */
export const BITE_PIN = 0.35;
export const BITE_STUN = 0.5;

function dogs(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  sidearm(w, p, op);
  const mine = w.allies.filter((a) => a.kind === 'dog' && a.ownerId === p.id);
  while (mine.length < def.pellets) {
    const f = foot(op);
    const d = newAlly(w, 'dog', p.id, { x: f.x + 10, y: f.y + 4 }, mine.length);
    w.allies.push(d);
    mine.push(d);
  }
  const pf = foot(p);
  for (const d of mine) {
    if (d.cooldown > 0) d.cooldown -= DT;
    let t = d.targetId ? w.humans.find((h) => h.id === d.targetId && h.alive) : undefined;
    // too far from you now: let it go and come back
    if (t && dist(foot(t), pf) > def.range * 1.3) t = undefined;
    if (!t) {
      // the nearest enemy it can run straight at, preferring one the other dog isn't on
      const taken = new Set(mine.filter((o) => o !== d).map((o) => o.targetId));
      const options = enemiesNear(w, pf, def.range, false).filter((e) => lineWalkable(w.nav, d, foot(e)));
      t = nearest(d, options.filter((e) => !taken.has(e.id))) ?? nearest(d, options);
    }
    // a new target: pick the side to bite from once (the near side), so it doesn't dither
    if (t && t.id !== d.targetId) d.side = d.x < foot(t).x ? -1 : 1;
    d.targetId = t?.id ?? 0;
    const wasBiting = d.biting;
    d.biting = false;

    let goal: Vec;
    if (t) {
      const tf = foot(t);
      goal = { x: tf.x + d.side * 11, y: tf.y + 2 };
      // latch on when close; once latched, hang on through a little jostling
      if (dist(d, goal) < (wasBiting ? 16 : 8)) {
        // jaws locked: it can't move, and with Pack Hunt it can't shoot either
        d.moving = false;
        d.biting = true;
        d.face = -d.side; // facing the target
        d.angle = d.face > 0 ? 0 : Math.PI;
        t.pinned = Math.max(t.pinned, BITE_PIN);
        if (g.evolved) t.stunned = Math.max(t.stunned, BITE_STUN);
        if (d.cooldown <= 0) {
          d.cooldown = def.fireInterval;
          damage(w, t, def.damage, p.id, tf.x, tf.y - 30, { x: (tf.x >= d.x ? 1 : -1) * def.knockback, y: 0 }, false, 'melee', 'k9');
          w.events.push({ type: 'shot', ownerId: p.id, by: d.id, x: d.x, y: d.y - 10, gun: 'k9' });
        }
        continue;
      }
    } else {
      // heel: trot beside the handler
      const hf = foot(op);
      goal = { x: hf.x + (d.index ? -16 : 16), y: hf.y + 6 };
    }
    const far = dist(d, pf) > 520;
    if (far && !t) {
      // badly lost: rejoin at the handler's side
      const hf = foot(op);
      d.x = hf.x;
      d.y = hf.y + 4;
      continue;
    }
    // straight there when clear, else along the flow field (which leads back toward you)
    const to = lineWalkable(w.nav, d, goal) ? goal : (flowTarget(w.nav, w.flow, d) ?? goal);
    const dx = to.x - d.x;
    const dy = to.y - d.y;
    const dl = Math.hypot(dx, dy);
    const speed = t ? def.bulletSpeed : Math.min(def.bulletSpeed, 60 + dl * 4);
    if (dl < 3 || speed < 10) {
      d.moving = false;
      continue;
    }
    const step = Math.min(dl, speed * DT);
    const nx = d.x + (dx / dl) * step;
    const ny = d.y + (dy / dl) * step;
    const x0 = d.x;
    if (isWalkable(w.nav, { x: nx, y: d.y })) d.x = nx;
    if (isWalkable(w.nav, { x: d.x, y: ny })) d.y = ny;
    d.moving = true;
    d.animTime += DT * (speed / 160);
    d.angle = Math.atan2(dy, dx);
    // turn around only on a clear sideways run (not tiny shuffles or straight up/down)
    const vx = (d.x - x0) / DT;
    if (Math.abs(vx) > 40 && Math.abs(dx) > Math.abs(dy) * 0.35) d.face = vx > 0 ? 1 : -1;
  }
}

/** Rex fires his plain pistol at your aim whenever you're shooting (it never levels up). */
function sidearm(w: World, p: Human, op: Human) {
  op.sidearmCooldown = Math.max(0, (op.sidearmCooldown ?? 0) - DT);
  op.sidearmAmmo ??= SIDEARM.clip;
  // a magazine like any pistol: reload when it runs dry (or when you press reload)
  if ((op.sidearmReload ?? 0) > 0) {
    op.sidearmReload = Math.max(0, op.sidearmReload! - DT);
    if (op.sidearmReload === 0) op.sidearmAmmo = SIDEARM.clip;
    return;
  }
  if (p.input.reload && op.sidearmAmmo < SIDEARM.clip) {
    op.sidearmReload = SIDEARM.reloadTime;
    return;
  }
  if (!p.input.fire || p.sprinting || p.dodgeTime > 0 || op.sidearmCooldown > 0) return;
  op.sidearmCooldown = SIDEARM.fireInterval;
  if (--op.sidearmAmmo <= 0) op.sidearmReload = SIDEARM.reloadTime;
  const m = muzzle(op);
  const a = Math.atan2(op.aimY - m.y, op.aimX - m.x) + (nextRandom(w.rng) - 0.5) * SIDEARM.spread;
  w.bullets.push({
    id: w.nextId++,
    ownerId: p.id,
    team: 'player',
    gun: 'pistol',
    src: 'sidearm',
    x: m.x,
    y: m.y + BULLET_Z,
    ox: m.x,
    oy: m.y + BULLET_Z,
    vx: Math.cos(a) * SIDEARM.bulletSpeed,
    vy: Math.sin(a) * SIDEARM.bulletSpeed,
    range: SIDEARM.range,
    maxRange: SIDEARM.range,
    damage: SIDEARM.damage,
    size: SIDEARM.bulletSize,
    color: SIDEARM.bulletColor,
    pierce: 0,
    hits: [],
    passed: [],
    blast: 0,
    knockback: SIDEARM.knockback,
  });
  w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: m.x, y: m.y, gun: 'pistol' });
}

/** The enemy with the most others within `r` of it (the heart of the crowd), among `foes`. */
function crowdCenter(foes: Human[], r: number): Human {
  let best = foes[0];
  let bestN = -1;
  for (const e of foes) {
    const ef = foot(e);
    let n = 0;
    for (const o of foes) if (dist(foot(o), ef) < r) n++;
    if (n > bestN) {
      bestN = n;
      best = e;
    }
  }
  return best;
}

// --- Thump: mortar ------------------------------------------------------------------------------

function mortar(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  if (g.cooldown > 0) {
    g.cooldown -= DT;
    return;
  }
  const pf = foot(p);
  const foes = enemiesNear(w, pf, def.range);
  if (!foes.length) return;
  // the enemy with the most others inside a blast of it
  let best = foes[0];
  let bestN = -1;
  for (const e of foes) {
    const ef = foot(e);
    let n = 0;
    for (const o of foes) if (dist(foot(o), ef) < def.blast) n++;
    if (n > bestN) {
      bestN = n;
      best = e;
    }
  }
  g.cooldown = def.fireInterval;
  const from = foot(op);
  const tgt = chestOf(best);
  const shells = def.pellets;
  const dir = { x: tgt.x - from.x, y: tgt.y - from.y };
  const dl = Math.hypot(dir.x, dir.y) || 1;
  dir.x /= dl;
  dir.y /= dl;
  for (let k = 0; k < shells; k++) {
    let at: Vec;
    let flight: number;
    if (g.evolved) {
      // Creeping Barrage: a line of bursts marching through the target and beyond, one after another
      const off = (k - 1) * def.blast * 0.9;
      at = { x: tgt.x + dir.x * off, y: tgt.y + dir.y * off * 0.75 };
      flight = 0.7 + k * 0.14;
    } else {
      const a = nextRandom(w.rng) * Math.PI * 2;
      const r = nextRandom(w.rng) * def.blast * 0.6;
      at = { x: tgt.x + Math.cos(a) * r, y: tgt.y + Math.sin(a) * r * 0.75 };
      flight = 0.75 + k * 0.06;
    }
    const d = Math.hypot(at.x - from.x, at.y - from.y) || 1;
    const speed = d / flight;
    w.bullets.push({
      id: w.nextId++,
      ownerId: p.id,
      team: 'player',
      gun: 'mortar',
      x: from.x,
      y: from.y,
      ox: from.x,
      oy: from.y,
      vx: ((at.x - from.x) / d) * speed,
      vy: ((at.y - from.y) / d) * speed,
      range: d,
      maxRange: d,
      damage: def.damage,
      size: def.bulletSize,
      color: def.bulletColor,
      pierce: 0,
      hits: [],
      passed: [],
      blast: def.blast,
      knockback: def.knockback,
      lob: true,
    });
  }
  const m = pivot(op);
  w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: m.x, y: m.y - 6, gun: 'mortar' });
}

// --- Wrench: sentry turrets ---------------------------------------------------------------------

/** at most this often a new turret goes down (even with two allowed) */
const DEPLOY_GAP = 1.2;
/** Wrench patches cover within this distance, this share of its health per second */
const REPAIR_RADIUS = 90;
const REPAIR_RATE = 0.12;

function turrets(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  const mine = w.allies.filter((a) => a.kind === 'turret' && a.ownerId === p.id);
  if (g.cooldown > 0) g.cooldown -= DT;
  const pf = foot(p);
  for (const t of mine) {
    t.life -= DT;
    if (t.life <= 0) {
      g.cooldown = Math.max(g.cooldown, def.reloadTime); // packed up: the next one takes a moment
      continue;
    }
    if (t.cooldown > 0) t.cooldown -= DT;
    const from = { x: t.x, y: t.y - 4 };
    const options = enemiesNear(w, t, def.range).filter((e) => clearShot(w, from, chestOf(e)));
    const e = nearest(t, options);
    t.targetId = e?.id ?? 0;
    if (!e) continue;
    const to = chestOf(e);
    // the head swings round toward the target before it opens up
    const want = Math.atan2(to.y - from.y, to.x - from.x);
    let da = want - t.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    t.angle += Math.max(-DT * 9, Math.min(DT * 9, da));
    if (Math.abs(da) > 0.3 || t.cooldown > 0) continue;
    t.cooldown = def.fireInterval;
    const muzzle = { x: from.x + Math.cos(t.angle) * 12, y: from.y + Math.sin(t.angle) * 8 };
    shoot(w, p, 'turret', muzzle, to, { ...def, pellets: 1 });
    w.events.push({ type: 'shot', ownerId: p.id, by: t.id, x: muzzle.x, y: muzzle.y - 20, gun: 'turret' });
  }
  // deploy another when there's a fight on and room for one
  const live = mine.filter((t) => t.life > 0).length;
  if (live < def.pellets && g.cooldown <= 0 && enemiesNear(w, pf, def.range * 1.4).length) {
    const at = foot(op);
    if (isWalkable(w.nav, at) && !mine.some((t) => t.life > 0 && dist(t, at) < 40)) {
      const t = newAlly(w, 'turret', p.id, { x: at.x, y: at.y + 2 });
      t.life = def.clip;
      t.angle = Math.atan2(p.aimY - at.y, p.aimX - at.x);
      w.allies.push(t);
      g.cooldown = DEPLOY_GAP;
      w.events.push({ type: 'deploy', ownerId: p.id, kind: 'turret', x: t.x, y: t.y });
    }
  }
  // patch up shot-up cover around him
  if (w.tick % 30 === 0) {
    const f = foot(op);
    const area = { x: f.x - REPAIR_RADIUS, y: f.y - REPAIR_RADIUS, w: REPAIR_RADIUS * 2, h: REPAIR_RADIUS * 2 };
    for (const o of w.obsGrid.query(area)) if (o.maxHp > 0 && o.hp < o.maxHp) o.hp = Math.min(o.maxHp, o.hp + o.maxHp * REPAIR_RATE * 0.5);
  }
}

// --- Bulwark: riot shield -----------------------------------------------------------------------

/** How many shield bearers a player has out. */
export const bearers = (w: World, ownerId: number) => w.squad.filter((o) => o.role === 'shield' && o.ownerId === ownerId).length;

/**
 * Ground-plane direction bearer `i` of `n` faces: the first toward your aim, the rest spaced
 * evenly around you (front and back for two, a triangle for three). 3/4 view squash undone.
 */
export function shieldDir(p: Human, i = 0, n = 1): Vec {
  const pv = pivot(p);
  const a = Math.atan2((p.aimY - pv.y) / 0.75, p.aimX - pv.x) + (i * Math.PI * 2) / Math.max(1, n);
  return { x: Math.cos(a), y: Math.sin(a) };
}

/**
 * Every riot shield on the field, as the ground-plane rect enemy bullets can't cross. Each stands
 * just in front of its bearer, facing out from you.
 */
export function activeShields(w: World): { op: Operator; rect: Rect; reflect: boolean }[] {
  const out: { op: Operator; rect: Rect; reflect: boolean }[] = [];
  for (const op of w.squad) {
    if (op.role !== 'shield') continue;
    const p = w.humans.find((h) => h.id === op.ownerId && h.alive);
    const g = p?.guns.find((x) => x.id === 'shield');
    if (!p || !g) continue;
    const half = statsFor(p, g).bulletSize;
    const d = shieldDir(p, op.index, bearers(w, p.id));
    const cx = op.x + 8 + d.x * 12;
    const cy = op.y + 49 + d.y * 9;
    const rect = Math.abs(d.x) >= Math.abs(d.y) ? { x: cx - 5, y: cy - half * 0.9, w: 10, h: half * 1.8 } : { x: cx - half, y: cy - 5, w: half * 2, h: 10 };
    out.push({ op, rect, reflect: g.evolved });
  }
  return out;
}

/** Where bearer `i` of `n` stands: a step out from you, all the same distance away. */
export function shieldPost(p: Human, i = 0, n = 1): Vec {
  const d = shieldDir(p, i, n);
  const f = foot(p);
  return { x: f.x + d.x * 46, y: f.y + d.y * 46 * 0.75 };
}

function shove(w: World, p: Human, _op: Human, g: GunState, def: GunStats) {
  if (g.cooldown > 0) {
    g.cooldown -= DT;
    return;
  }
  // every bearer with someone in reach shoves on the shared beat
  let any = false;
  for (const op of w.squad) {
    if (op.role !== 'shield' || op.ownerId !== p.id) continue;
    const f = foot(op);
    const close = enemiesNear(w, f, def.range + 12);
    if (!close.length) continue;
    any = true;
    for (const e of close) {
      const ef = foot(e);
      const dx = ef.x - f.x;
      const dy = ef.y - f.y;
      const l = Math.hypot(dx, dy) || 1;
      damage(w, e, def.damage, p.id, ef.x, ef.y - 30, { x: (dx / l) * def.knockback, y: (dy / l) * def.knockback }, false, 'melee', 'shield');
    }
    w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: f.x, y: f.y - 30, gun: 'shield' });
  }
  if (any) g.cooldown = def.fireInterval;
}

// --- Ghost: drone -------------------------------------------------------------------------------

const DRONE_SPEED = 260;
const DRONE_ORBIT = 46;

function drone(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  let d = w.allies.find((a) => a.kind === 'drone' && a.ownerId === p.id);
  if (!d) {
    d = newAlly(w, 'drone', p.id, foot(op));
    w.allies.push(d);
  }
  if (d.cooldown > 0) d.cooldown -= DT;
  const pf = foot(p);
  let t = d.targetId ? w.humans.find((h) => h.id === d!.targetId && h.alive) : undefined;
  if (t && dist(foot(t), pf) > def.range * 1.2) t = undefined;
  if (!t) t = nearest(pf, enemiesNear(w, pf, def.range));
  d.targetId = t?.id ?? 0;
  // circle above the target (or above you, idling)
  const spin = w.time * 1.7 + d.seed;
  const c = t ? foot(t) : { x: pf.x, y: pf.y - 10 };
  const r = t ? DRONE_ORBIT : 34;
  const goal = { x: c.x + Math.cos(spin) * r, y: c.y + Math.sin(spin) * r * 0.6 };
  const dx = goal.x - d.x;
  const dy = goal.y - d.y;
  const dl = Math.hypot(dx, dy);
  const step = Math.min(dl, DRONE_SPEED * DT);
  if (dl > 0.5) {
    d.x += (dx / dl) * step;
    d.y += (dy / dl) * step;
  }
  d.moving = dl > 2;
  d.animTime += DT;
  if (!t) return;
  const to = chestOf(t);
  d.angle = Math.atan2(to.y - d.y, to.x - d.x);
  if (d.cooldown > 0 || dist(d, foot(t)) > DRONE_ORBIT * 2.2) return;
  d.cooldown = def.fireInterval;
  // shooting down from above: the rounds clear any cover between
  const missile = g.evolved;
  const blast = missile ? 34 * (1 + 0.1 * passiveLevel(p, 'demolitions')) : 0;
  shoot(w, p, 'drone', { x: d.x, y: d.y }, to, def, { noWalls: true, range: 140, blast, size: missile ? 4 : def.bulletSize, knockback: missile ? 140 : def.knockback });
  w.events.push({ type: 'shot', ownerId: p.id, by: d.id, x: d.x, y: d.y - d.z, gun: 'drone' });
}

// --- Longshot: sniper ---------------------------------------------------------------------------

/** how long Longshot lines up a shot (his laser shows) before he fires */
export const SCOPE_TIME = 0.45;

/** How much Longshot wants to shoot someone: the dangerous ones first, then the toughest. */
function threat(e: Human): number {
  let s = e.maxHp * 0.3;
  if (e.elite || e.kind === 'warlord' || e.kind === 'commander') s += 400;
  if (e.kind === 'mg_gunner') s += 300;
  if ((e.brain?.charge ?? 0) > 0) s += 350; // a marksman lining up on you
  if (e.kind === 'marksman') s += 200;
  if (e.kind === 'grenadier') s += 120;
  if (e.box) s += 150;
  return s;
}

function sniper(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  if (g.cooldown > 0) g.cooldown -= DT;
  const from = muzzle(op);
  const fromG = { x: from.x, y: from.y + BULLET_Z };
  const canHit = (e: Human) => g.evolved || clearShot(w, fromG, chestOf(e));
  // lining up a shot: keep the scope on him, then fire
  if (op.scopeTargetId) {
    const t = w.humans.find((h) => h.id === op.scopeTargetId && h.alive);
    if (!t || !canHit(t)) {
      op.scopeTargetId = 0;
      op.scopeCharge = 0;
      return;
    }
    if (op !== p) {
      const pv = pivot(t);
      op.aimX = pv.x;
      op.aimY = pv.y + 14;
    }
    op.scopeCharge = (op.scopeCharge ?? 0) - DT;
    if (op.scopeCharge > 0) return;
    // the volley: his mark, plus the next most dangerous for each extra target
    const pf = foot(p);
    const others = enemiesNear(w, pf, def.range)
      .filter((e) => e !== t && canHit(e))
      .sort((a, b) => threat(b) - threat(a))
      .slice(0, def.pellets - 1);
    for (const e of [t, ...others]) {
      shoot(w, p, 'sniper', fromG, chestOf(e), { ...def, pellets: 1 }, { noWalls: g.evolved, range: def.range * 1.2 });
    }
    w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: from.x, y: from.y, gun: 'sniper' });
    op.scopeTargetId = 0;
    op.scopeCharge = 0;
    g.cooldown = def.fireInterval;
    return;
  }
  if (g.cooldown > 0) return;
  const pf = foot(p);
  const options = enemiesNear(w, pf, def.range).filter(canHit);
  if (!options.length) return;
  options.sort((a, b) => threat(b) - threat(a));
  op.scopeTargetId = options[0].id;
  op.scopeCharge = SCOPE_TIME;
}

// --- Haze: smoke --------------------------------------------------------------------------------

function smoke(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  if (g.cooldown > 0) {
    g.cooldown -= DT;
    return;
  }
  const pf = foot(p);
  let foes = enemiesNear(w, pf, def.range, false);
  if (!foes.length) return;
  g.cooldown = def.fireInterval;
  const from = foot(op);
  // one canister on the thickest crowd, the rest on the next crowds over
  for (let k = 0; k < def.pellets && foes.length; k++) {
    const c = crowdCenter(foes, def.blast);
    const at = chestOf(c);
    foes = foes.filter((e) => dist(foot(e), foot(c)) > def.blast * 1.2);
    const d = Math.hypot(at.x - from.x, at.y - from.y) || 1;
    const speed = d / (0.65 + k * 0.1);
    w.bullets.push({
      id: w.nextId++,
      ownerId: p.id,
      team: 'player',
      gun: 'smoke',
      x: from.x,
      y: from.y,
      ox: from.x,
      oy: from.y,
      vx: ((at.x - from.x) / d) * speed,
      vy: ((at.y - from.y) / d) * speed,
      range: d,
      maxRange: d,
      damage: 0,
      size: def.bulletSize,
      color: def.bulletColor,
      pierce: 0,
      hits: [],
      passed: [],
      blast: 0,
      knockback: 0,
      lob: true,
      cloud: { life: def.clip, radius: def.blast, dps: g.evolved ? def.damage : 0 },
    });
  }
  const m = pivot(op);
  w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: m.x, y: m.y, gun: 'smoke' });
}

/** A smoke canister lands: it billows into a cloud. */
export function landSmoke(w: World, b: Bullet) {
  const c = b.cloud!;
  const a = newAlly(w, 'smoke', b.ownerId, { x: b.x, y: b.y });
  a.life = c.life;
  a.radius = c.radius;
  a.power = c.dps;
  w.allies.push(a);
  w.events.push({ type: 'deploy', ownerId: b.ownerId, kind: 'smoke', x: b.x, y: b.y });
}

/** how long someone stays blind after stepping out of the smoke */
const SMOKE_LINGER = 0.3;

function stepCloud(w: World, a: Ally) {
  a.life -= DT;
  const r = a.radius ?? 0;
  if (a.cooldown > 0) a.cooldown -= DT;
  const choke = (a.power ?? 0) > 0 && a.cooldown <= 0;
  if (choke) a.cooldown = 0.5;
  for (const e of enemiesNear(w, a, r)) {
    e.smoked = Math.max(e.smoked ?? 0, SMOKE_LINGER);
    if ((a.power ?? 0) > 0) {
      e.choked = Math.max(e.choked ?? 0, 0.6);
      if (choke) {
        const f = foot(e);
        damage(w, e, (a.power ?? 0) * 0.5, a.ownerId, f.x, f.y - 30, null, false, 'shot', 'smoke');
      }
    }
  }
}

/** Is this enemy blinded: standing in smoke, or with smoke between it and the nearest of you? */
export function smokeBlinds(w: World, h: Human): boolean {
  if ((h.smoked ?? 0) > 0) return true;
  if (!w.allies.length) return false;
  const a = foot(h);
  let target: Human | undefined;
  let bd = Infinity;
  for (const p of players(w)) {
    const d = dist(foot(p), a);
    if (d < bd) {
      bd = d;
      target = p;
    }
  }
  if (!target) return false;
  const b = foot(target);
  for (const c of w.allies) {
    if (c.kind !== 'smoke') continue;
    // distance from the cloud's center to the line of sight
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const l2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((c.x - a.x) * vx + (c.y - a.y) * vy) / l2));
    const px = a.x + vx * t - c.x;
    const py = a.y + vy * t - c.y;
    if (Math.hypot(px, py) < (c.radius ?? 0) * 0.85) return true;
  }
  return false;
}

// --- Sparks: airstrike --------------------------------------------------------------------------

/** Airstrike damage multiplier at `m` minutes into the run (enemy health grows ~5× by 15:00). */
export const strikeScale = (m: number) => 1 + 0.12 * m + 0.006 * m * m;

/** seconds the flare burns before the plane comes over, and between bombs */
export const FLARE_TIME = 1.4;
const BOMB_GAP = 0.07;

function radio(w: World, p: Human, op: Human, g: GunState, def: GunStats) {
  if (g.cooldown > 0) {
    g.cooldown -= DT;
    return;
  }
  const pf = foot(p);
  const foes = enemiesNear(w, pf, def.range);
  if (!foes.length) return;
  g.cooldown = def.fireInterval;
  const c = crowdCenter(foes, def.blast * 2);
  const at = foot(c);
  const s = newAlly(w, 'strike', p.id, { x: at.x, y: at.y - 6 });
  s.life = FLARE_TIME;
  s.angle = nextRandom(w.rng) * Math.PI;
  s.radius = def.blast;
  // heavier ordnance as the war drags on, so strikes keep up with tougher enemies late in the run
  s.power = def.damage * strikeScale(w.runTime / 60);
  s.total = def.pellets;
  s.lines = g.evolved ? 2 : 1;
  s.index = 0;
  s.cooldown = 0;
  w.allies.push(s);
  const m = pivot(op);
  w.events.push({ type: 'shot', ownerId: p.id, by: op.id, x: m.x, y: m.y, gun: 'radio' });
  w.events.push({ type: 'airstrike', ownerId: p.id, phase: 'flare', x: s.x, y: s.y, angle: s.angle });
}

/** Where bomb `k` of line `line` falls on a strike. */
export function bombSpot(a: Ally, k: number, line: number): Vec {
  const n = a.total ?? 1;
  const spacing = (a.radius ?? 50) * 0.95;
  const off = (k - (n - 1) / 2) * spacing;
  const side = (a.lines ?? 1) > 1 ? (line === 0 ? -1 : 1) * (a.radius ?? 50) * 0.8 : 0;
  const cx = Math.cos(a.angle);
  const cy = Math.sin(a.angle);
  return { x: a.x + cx * off - cy * side, y: a.y + (cy * off + cx * side) * 0.75 };
}

function stepStrike(w: World, a: Ally) {
  if (a.life > 0) {
    a.life -= DT;
    if (a.life <= 0) w.events.push({ type: 'airstrike', ownerId: a.ownerId, phase: 'run', x: a.x, y: a.y, angle: a.angle });
    return;
  }
  a.cooldown -= DT;
  if (a.cooldown > 0) return;
  a.cooldown = BOMB_GAP;
  for (let line = 0; line < (a.lines ?? 1); line++) {
    const at = bombSpot(a, a.index, line);
    explode(w, at.x, at.y, { blast: a.radius ?? 50, damage: a.power ?? 50, team: 'player', ownerId: a.ownerId, knockback: 260, src: 'radio' });
  }
  a.index++;
}
