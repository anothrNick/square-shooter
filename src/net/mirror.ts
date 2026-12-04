import type { GunState, Human, Operator, World } from '../shared/types';
import { emptyInput } from '../shared/types';
import { mirrorObstacles } from '../shared/world';
import type { HostMsg, ObstacleDiff, PrivateState } from './protocol';
import { decodeSnapshot, type HumanState, type Meta, type Snapshot } from './snapshot';

/** how long (ms) a snapshot's positions take to blend in: about one snapshot interval */
export const SMOOTH_MS = 55;

interface Smooth {
  fx: number;
  fy: number;
  tx: number;
  ty: number;
}

/**
 * A guest's copy of the host's world. Snapshots and tick messages are applied to an ordinary
 * World (built locally from the same seed and stage, so the level matches) that the normal
 * renderer, HUD, effects and sound read. The guest never steps the simulation itself.
 */
export class Mirror {
  private metas = new Map<number, Meta>();
  private palette: string[] = [];
  private smooth = new Map<number, Smooth>();
  private lastSnap = 0;
  /** newest snapshot tick applied (older, out-of-order ones are dropped) */
  private tick = -1;
  /** your build, kept until your player shows up in a snapshot (it can arrive first) */
  private priv: PrivateState | null = null;

  constructor(
    public w: World,
    public meId: number,
  ) {
    // the guest's world starts empty: everything comes from the host
    w.humans = [];
    w.squad = [];
    w.allies = [];
    w.bullets = [];
    w.pickups = [];
    w.hazards = [];
    w.spawning = false;
  }

  get me(): Human | undefined {
    return this.w.humans.find((h) => h.id === this.meId);
  }

  /** A reliable tick message: events, metas, palette, cover changes, run state, your build. Returns its events. */
  onTick(msg: Extract<HostMsg, { t: 'tick' }>) {
    for (const m of msg.meta ?? []) {
      this.metas.set(m.id, m);
      const h = this.w.humans.find((x) => x.id === m.id) ?? this.w.squad.find((x) => x.id === m.id);
      if (h) applyMeta(h, m, h.id === this.meId);
    }
    for (const [i, c] of msg.pal ?? []) this.palette[i] = c;
    if (msg.obs) this.applyObstacles(msg.obs);
    if (msg.st) {
      const w = this.w;
      w.phase = msg.st.phase;
      w.runTime = msg.st.runTime;
      w.kills = msg.st.kills;
      w.director.assault = msg.st.assault;
      w.stats = msg.st.stats;
      w.missions = msg.st.missions;
    }
    if (msg.me) this.priv = msg.me;
    this.applyPrivate();
    this.w.events = msg.ev;
    return msg.ev;
  }

  private applyPrivate() {
    const me = this.me;
    if (!me || !this.priv) return;
    me.prog = this.priv.prog;
    me.guns = this.priv.guns;
    me.stamina = this.priv.stamina;
    me.winded = this.priv.winded;
  }

  /** ready to play: your player and your build have both arrived */
  get ready(): boolean {
    return !!this.me?.prog;
  }

  private applyObstacles(d: ObstacleDiff) {
    mirrorObstacles(this.w, d.add, d.del);
    if (d.hp.length) {
      const byId = new Map(this.w.level.obstacles.map((o) => [o.id, o]));
      for (const [id, hp] of d.hp) {
        const o = byId.get(id);
        if (o) o.hp = hp;
      }
    }
  }

  /** An unreliable snapshot. Returns false if it was stale or unreadable. */
  onSnapshot(buf: ArrayBuffer, now: number): boolean {
    const s = decodeSnapshot(buf);
    if (!s || s.tick <= this.tick) return false;
    this.tick = s.tick;
    this.apply(s, now);
    return true;
  }

  private apply(s: Snapshot, now: number) {
    const w = this.w;
    w.tick = s.tick;
    w.time = s.time;
    this.lastSnap = now;
    const seen = new Set<number>();
    const people = (list: Human[], states: HumanState[], ops: boolean) => {
      const byId = new Map(list.map((h) => [h.id, h]));
      const out: Human[] = [];
      for (const st of states) {
        const meta = this.metas.get(st.id);
        if (!meta) continue; // its meta hasn't arrived yet
        let h = byId.get(st.id);
        if (!h) {
          h = blank(meta, ops);
          applyMeta(h, meta, st.id === this.meId);
          h.x = st.x;
          h.y = st.y;
        }
        this.target(h.id, h.x, h.y, st.x, st.y);
        setState(h, st);
        seen.add(h.id);
        out.push(h);
      }
      return out;
    };
    w.humans = people(w.humans, s.humans, false);
    w.squad = people(w.squad, s.squad, true) as Operator[];

    const allies = new Map(w.allies.map((a) => [a.id, a]));
    w.allies = s.allies.map((a) => {
      const old = allies.get(a.id);
      this.target(a.id, old?.x ?? a.x, old?.y ?? a.y, a.x, a.y);
      seen.add(a.id);
      if (old) {
        const { x, y } = old;
        Object.assign(old, a, { x, y });
        return old;
      }
      return a;
    });
    w.bullets = s.bullets.map((b) => ({
      id: b.id,
      ownerId: 0,
      team: b.team,
      gun: b.gun,
      x: b.x,
      y: b.y,
      ox: b.x,
      oy: b.y,
      vx: b.vx,
      vy: b.vy,
      range: b.range,
      maxRange: b.maxRange,
      damage: 0,
      size: b.size,
      color: this.palette[b.colorIdx] ?? '#fff',
      pierce: 0,
      hits: [],
      lob: b.lob || undefined,
      passed: [],
      blast: b.blast,
      knockback: 0,
    }));
    w.pickups = s.pickups;
    w.hazards = s.hazards;
    for (const id of this.smooth.keys()) if (!seen.has(id)) this.smooth.delete(id);
    this.applyPrivate();
  }

  private target(id: number, fx: number, fy: number, tx: number, ty: number) {
    // a big jump (spawn, knockback across the map) snaps instead of sliding
    if (Math.hypot(tx - fx, ty - fy) > 160) [fx, fy] = [tx, ty];
    this.smooth.set(id, { fx, fy, tx, ty });
  }

  /** Every frame: slide people and allies toward their latest positions, fly bullets on. */
  frame(now: number, dt: number) {
    const k = Math.min(1, (now - this.lastSnap) / SMOOTH_MS);
    const place = (o: { id: number; x: number; y: number }) => {
      const s = this.smooth.get(o.id);
      if (!s) return;
      o.x = s.fx + (s.tx - s.fx) * k;
      o.y = s.fy + (s.ty - s.fy) * k;
    };
    for (const h of this.w.humans) place(h);
    for (const h of this.w.squad) place(h);
    // the walk cycle runs every frame, like on the host (snapshots only come 20 times a second)
    for (const h of [...this.w.humans, ...this.w.squad]) if (h.moving) h.animTime += dt * (h.sprinting ? 1.45 : 1);
    for (const a of this.w.allies) place(a);
    for (const b of this.w.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.range = Math.max(0, b.range - Math.hypot(b.vx, b.vy) * dt);
    }
    this.w.time += dt;
  }
}

function setState(h: Human, s: HumanState) {
  h.aimX = s.aimX;
  h.aimY = s.aimY;
  h.facing = s.facing;
  h.moving = s.moving;
  h.sprinting = s.sprinting;
  h.alive = s.alive;
  h.downed = s.downed;
  h.invulnerable = s.invulnerable;
  // keep the locally running walk cycle unless it's drifted from the host's (no stutter at each snapshot)
  if (!s.moving || Math.abs(h.animTime - s.animTime) > 0.25) h.animTime = s.animTime;
  h.speed = s.speed;
  h.dodgeTime = s.dodgeTime;
  h.dodgeX = s.dodgeX;
  h.dodgeY = s.dodgeY;
  h.input.moveX = s.moveX;
  h.input.moveY = s.moveY;
  h.hp = s.hp;
  h.maxHp = s.maxHp;
  h.armor = s.armor;
  h.maxArmor = s.maxArmor;
  h.revive = s.revive;
  if (h.brain) h.brain.charge = s.charge;
  else if (s.charge > 0) h.brain = { charge: s.charge } as Human['brain'];
  if (h.boss) {
    h.boss.phase = s.bossPhase;
    h.boss.dx = s.bossDx;
    h.boss.dy = s.bossDy;
  }
  h.scopeTargetId = s.scopeTargetId || undefined;
  h.scopeCharge = s.scopeCharge;
}

function applyMeta(h: Human, m: Meta, isMe: boolean) {
  h.kind = m.kind;
  h.name = m.name;
  h.team = m.team;
  h.colors = m.colors;
  h.look = m.look;
  h.box = m.box ?? null;
  h.size = m.size;
  h.elite = m.elite;
  h.affix = m.affix;
  h.playerNo = m.playerNo;
  if (m.boss && !h.boss) h.boss = { id: m.boss, cooldown: 0, phase: 'idle', t: 0, dx: 0, dy: 0, hit: false };
  // your own guns come with your build (levels, ammo); everyone else's are just for drawing
  if (!isMe) h.guns = m.guns.map(([id, evolved]): GunState => ({ id, level: 1, evolved, ammo: 0, cooldown: 0, reloadTimer: 0 }));
  const op = h as Operator;
  if (m.role) {
    op.role = m.role as Operator['role'];
    op.ownerId = m.ownerId ?? 0;
    op.index = m.index ?? 0;
  }
}

function blank(m: Meta, op: boolean): Human {
  const h: Human = {
    id: m.id,
    team: m.team,
    kind: m.kind,
    name: m.name,
    x: 0,
    y: 0,
    facing: 'rf',
    moving: false,
    animTime: 0,
    aimX: 0,
    aimY: 0,
    hp: 1,
    maxHp: 1,
    armor: 0,
    maxArmor: 0,
    alive: true,
    speed: 1,
    touchDamage: 0,
    touchCooldown: 0,
    xpValue: 0,
    kx: 0,
    ky: 0,
    knockResist: 0,
    ghost: false,
    invulnerable: false,
    elite: false,
    stamina: 100,
    winded: false,
    staminaDelay: 0,
    sprinting: false,
    dodgeTime: 0,
    dodgeX: 0,
    dodgeY: 0,
    dodgeCooldown: 0,
    guns: [],
    pinned: 0,
    stunned: 0,
    suppressed: 0,
    still: 0,
    box: null,
    colors: m.colors,
    input: emptyInput(),
  };
  if (op) Object.assign(h, { ownerId: 0, role: 'pistol', slot: 0, heading: 0, seed: 0, supportEvolved: false, index: 0 });
  return h;
}
