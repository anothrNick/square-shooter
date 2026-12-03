import { bearers, shieldDir, shieldPost } from './allies';
import { clamp, nextRandom, type Vec } from './math';
import { flowTarget, isWalkable, lineWalkable } from './nav';
import { OPERATORS, type OperatorRole } from './operators';
import { gunStats, passiveLevel } from './progression';
import type { Human, Operator, World } from './types';
import { DODGE_SPEED, DODGE_TIME, DT, foot, makeHuman, moveAxis, MOVE_SPEED, pivot, placeAtFoot, players, SPRINT_SPEED } from './world';

/**
 * Formation slots behind the leader, in the leader's frame: x = forward along the direction of
 * travel (negative = behind), y = to the side. Gun operators fill 0, 1, 3 in the order the guns
 * were picked up; the Medic always takes slot 2, right behind you.
 */
const SLOTS: Vec[] = [
  { x: -34, y: -44 },
  { x: -34, y: 44 },
  { x: -64, y: 0 },
  { x: -72, y: -62 },
  { x: -72, y: 62 },
];
const GUN_SLOTS = [0, 1, 3, 4];
const MEDIC_SLOT = 2;
/** fall further behind than this (stuck behind a wall) and they regroup next to you */
const REGROUP = 450;

/** The roles a player's squad should have right now: one per extra gun (one per shield bearer), plus the Medic. */
export function wantedRoles(p: Human): OperatorRole[] {
  const roles: OperatorRole[] = [];
  for (const g of p.guns.slice(1)) {
    const n = g.id === 'shield' ? gunStats(g, p.prog?.passives).pellets : 1;
    for (let i = 0; i < n; i++) roles.push(g.id);
  }
  if (p.prog?.medic) roles.push('medic');
  return roles;
}

export const squadOf = (w: World, ownerId: number) => w.squad.filter((o) => o.ownerId === ownerId);

/** The operator carrying gun `gunId` for this owner (undefined for the owner's own gun). */
export const operatorFor = (w: World, ownerId: number, gunId: string) => w.squad.find((o) => o.ownerId === ownerId && o.role === gunId);

/** Add operators for new guns (and the Medic), drop any that no longer apply, link guns, assign slots. */
export function syncSquad(w: World) {
  for (const p of players(w)) {
    const wanted = wantedRoles(p);
    const want = new Map<OperatorRole, number>();
    for (const r of wanted) want.set(r, (want.get(r) ?? 0) + 1);
    for (const [role, n] of want) {
      const have = squadOf(w, p.id).filter((o) => o.role === role).length;
      for (let i = have; i < n; i++) {
        const op = recruit(w, p, role);
        op.index = i;
        w.squad.push(op);
        w.events.push({ type: 'operator', ownerId: p.id, id: op.id, role });
      }
    }
    w.squad = w.squad.filter((o) => o.ownerId !== p.id || o.index < (want.get(o.role) ?? 0));
    let g = 0;
    for (const o of squadOf(w, p.id)) {
      if (o.role === 'shield') {
        // shield bearers ring you (see shieldPost) instead of taking formation slots
        const gun = p.guns.find((x) => x.id === 'shield');
        o.guns = gun ? [gun] : [];
      } else if (o.role === 'medic') {
        o.slot = MEDIC_SLOT;
        o.guns = [];
        o.supportEvolved = !!p.prog?.medic?.evolved;
      } else {
        o.slot = GUN_SLOTS[g++ % GUN_SLOTS.length];
        const gun = p.guns.find((x) => x.id === o.role);
        o.guns = gun ? [gun] : [];
      }
    }
  }
}

function recruit(w: World, p: Human, role: OperatorRole): Operator {
  const info = OPERATORS[role];
  const base = makeHuman(w, { team: 'player', kind: role === 'medic' ? 'medic' : `op_${role}`, name: info.callsign, x: 0, y: 0, guns: [], shirt: info.shirt, pants: info.pants });
  base.colors.skin = info.skin;
  const op: Operator = { ...base, ownerId: p.id, role, slot: 0, heading: 0, seed: nextRandom(w.rng) * 1000, supportEvolved: false, index: 0 };
  delete op.prog;
  op.armor = op.maxArmor = 0;
  op.invulnerable = true;
  // they arrive at your side
  const f = foot(p);
  placeAtFoot(op, nearestOpen(w, { x: f.x - 26, y: f.y + 6 }, f));
  op.aimX = p.aimX;
  op.aimY = p.aimY;
  return op;
}

function nearestOpen(w: World, want: Vec, fallback: Vec): Vec {
  for (let r = 0; r <= 48; r += 8) {
    for (let a = 0; a < 8; a++) {
      const p = { x: want.x + Math.cos((a / 8) * Math.PI * 2) * r, y: want.y + Math.sin((a / 8) * Math.PI * 2) * r };
      if (isWalkable(w.nav, p)) return p;
    }
  }
  return fallback;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/**
 * Move every operator toward its slot around the leader. Each has its own lag (how quickly it
 * notices you turned), drift (a slow wander around its slot) and aim jitter, so the squad moves
 * like a group of people rather than a rigid block. They walk around walls (straight when clear,
 * otherwise along the flow field that leads to you) and regroup if they get badly stuck.
 */
export function stepSquad(w: World) {
  for (const op of w.squad) {
    const owner = w.humans.find((h) => h.id === op.ownerId);
    if (!owner || !owner.alive) {
      op.moving = false;
      op.sprinting = false;
      continue;
    }
    const k = (op.seed % 1) * 0.999; // 0..1 personal factor
    const t = w.time;

    // formation heading follows your direction of travel, each operator a little slower or faster
    const mvx = owner.input.moveX;
    const mvy = owner.input.moveY;
    if (Math.hypot(mvx, mvy) > 0.1) op.heading = lerpAngle(op.heading, Math.atan2(mvy, mvx), Math.min(1, DT * (2 + k * 2.5)));
    const s = SLOTS[op.slot % SLOTS.length];
    const ch = Math.cos(op.heading);
    const sh = Math.sin(op.heading);
    const drift = { x: Math.sin(t * (0.5 + k * 0.4) + op.seed) * 7, y: Math.cos(t * (0.6 + k * 0.3) + op.seed * 1.7) * 6 };
    const of = foot(owner);
    let target = {
      x: clamp(of.x + s.x * ch - s.y * sh + drift.x, 20, w.width - 20),
      y: clamp(of.y + (s.x * sh + s.y * ch) * 0.75 + drift.y, 70, w.height - 12), // squashed: 3/4 view
    };
    // Bulwark doesn't trail behind: he walks a step ahead of you, between you and your aim
    if (op.role === 'shield') {
      const post = shieldPost(owner, op.index, bearers(w, owner.id));
      target = { x: clamp(post.x, 20, w.width - 20), y: clamp(post.y, 70, w.height - 12) };
    }
    if (!isWalkable(w.nav, target)) target = of;

    const me = foot(op);
    let d = Math.hypot(target.x - me.x, target.y - me.y);
    if (Math.hypot(of.x - me.x, of.y - me.y) > REGROUP) {
      placeAtFoot(op, nearestOpen(w, target, of));
      d = 0;
    }

    // walk there: straight if clear, else follow the flow field toward you
    const to = lineWalkable(w.nav, me, target) ? target : (flowTarget(w.nav, w.flow, me) ?? target);
    const dx = to.x - me.x;
    const dy = to.y - me.y;
    const dl = Math.hypot(dx, dy) || 1;
    const ownerSpeed = MOVE_SPEED * owner.speed * (1 + 0.08 * passiveLevel(owner, 'swiftness')) * (owner.sprinting ? SPRINT_SPEED : 1);
    // ease in near the slot; hustle (and sprint) when falling behind
    const behind = d > 90;
    let speed = d < 5 ? 0 : Math.min(d * (3 + k), ownerSpeed * (behind ? 1.35 : 1.1) + (behind ? 30 : 0));
    if (speed < 12) speed = 0;
    // when you roll, the squad rolls too (each a beat apart)
    const lag = (op.seed % 1) * 0.1;
    if (owner.dodgeTime > 0 && owner.dodgeTime <= DODGE_TIME - lag && owner.dodgeTime > DODGE_TIME - lag - DT * 1.5 && op.dodgeTime <= 0) {
      op.dodgeTime = DODGE_TIME;
      op.dodgeX = owner.dodgeX;
      op.dodgeY = owner.dodgeY;
    }
    if (op.dodgeTime > 0) {
      op.dodgeTime = Math.max(0, op.dodgeTime - DT);
      speed = Math.max(speed, Math.min(MOVE_SPEED * DODGE_SPEED * 0.9, d * 8)); // quick, without overshooting the slot
    }
    op.sprinting = speed > 0 && (owner.sprinting || behind);
    moveAxis(w, op, (dx / dl) * speed * DT, 0);
    moveAxis(w, op, 0, (dy / dl) * speed * DT);
    op.moving = speed > 0;
    op.input.moveX = op.moving ? dx / dl : 0;
    op.input.moveY = op.moving ? dy / dl : 0;
    // step cadence follows actual speed (folded into the clock so the walk phase never jumps)
    op.speed = owner.speed;
    op.animTime = op.moving ? op.animTime + DT * clamp(speed / (MOVE_SPEED * owner.speed), 0.5, 1.8) : 0;

    // everyone covers your aim point (with a little personal jitter); the Medic watches you
    if (op.role === 'medic') {
      const tp = pivot(owner);
      op.aimX = tp.x;
      op.aimY = tp.y + 20;
    } else if (op.role === 'shield') {
      // each bearer faces outward, away from you
      const d = shieldDir(owner, op.index, bearers(w, owner.id));
      const pv = pivot(op);
      op.aimX = pv.x + d.x * 200;
      op.aimY = pv.y + d.y * 150;
    } else {
      op.aimX = owner.aimX + Math.sin(t * 1.3 + op.seed) * 8;
      op.aimY = owner.aimY + Math.cos(t * 1.1 + op.seed) * 8;
    }
    const p = pivot(op);
    op.facing = `${op.aimX < p.x ? 'l' : 'r'}${op.aimY < p.y - 40 ? 'b' : 'f'}`;
  }
}
