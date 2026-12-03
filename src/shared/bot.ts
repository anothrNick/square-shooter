import { findPath, lineWalkable } from './nav';
import type { Vec } from './math';
import { chooseUpgrade } from './progression';
import { emptyInput, type Human, type InputState, type World } from './types';
import { foot, hasLineOfSight, party, pivot, REVIVE_RADIUS } from './world';

/**
 * A simple co-op teammate: sticks near the first player, runs over to revive anyone who's down,
 * and shoots the nearest enemy it can see. Picks the first card at every level-up. Good enough to
 * play alongside while co-op is being built (and to test it), not a replacement for a person.
 */
interface BotMemory {
  path: Vec[];
  to: Vec | null;
  repath: number;
}
const memory = new WeakMap<Human, BotMemory>();

/** Run before each `step()`: picks a card if one is waiting, else writes this tick's input. */
export function botTick(w: World, bot: Human) {
  if (bot.prog?.choices) {
    chooseUpgrade(w, bot, 0);
    return;
  }
  if (bot.alive) bot.input = botInput(w, bot);
}

export function botInput(w: World, bot: Human): InputState {
  const inp = emptyInput();
  const me = foot(bot);
  const mates = party(w).filter((p) => p !== bot);

  // where to go: a downed teammate first, else close to the leader
  let goal: Vec | null = null;
  let near = 0;
  const down = mates.filter((p) => p.downed).sort((a, b) => dist(foot(a), me) - dist(foot(b), me))[0];
  if (down) {
    goal = foot(down);
    near = REVIVE_RADIUS * 0.5;
  } else {
    const lead = mates.find((p) => p.alive);
    if (lead) {
      goal = foot(lead);
      near = 150;
    }
  }
  if (goal && dist(goal, me) > near) {
    const step = waypoint(w, bot, me, goal);
    const d = dist(step, me) || 1;
    inp.moveX = (step.x - me.x) / d;
    inp.moveY = (step.y - me.y) / d;
    inp.sprint = !down && dist(goal, me) > 450;
  }

  // shoot the nearest enemy in sight
  let target: Human | null = null;
  let best = 620;
  for (const e of w.humans) {
    if (e.team !== 'enemy' || !e.alive) continue;
    const d = dist(foot(e), me);
    if (d < best && hasLineOfSight(w, bot, e)) [target, best] = [e, d];
  }
  if (target) {
    const t = pivot(target);
    inp.aimX = t.x;
    inp.aimY = t.y;
    inp.fire = true;
    inp.sprint = false;
  } else {
    inp.aimX = me.x + (inp.moveX || 1) * 100;
    inp.aimY = me.y - 30 + inp.moveY * 100;
  }
  const g = bot.guns[0];
  inp.reload = !!g && g.ammo === 0;
  return inp;
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Straight there if the way is clear, else along an A* path (refreshed now and then). */
function waypoint(w: World, bot: Human, from: Vec, to: Vec): Vec {
  if (lineWalkable(w.nav, from, to)) return to;
  let m = memory.get(bot);
  if (!m) memory.set(bot, (m = { path: [], to: null, repath: 0 }));
  if (--m.repath <= 0 || !m.to || dist(m.to, to) > 60) {
    m.path = findPath(w.nav, from, to) ?? [];
    m.to = to;
    m.repath = 30;
  }
  while (m.path.length && dist(m.path[0], from) < 14) m.path.shift();
  return m.path[0] ?? to;
}
