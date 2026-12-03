import type { Obstacle } from '../shared/level';
import type { GameEvent, Human, World } from '../shared/types';
import { Writer } from './codec';
import type { HostMsg, ObstacleDiff, PrivateState, RunState } from './protocol';
import { encodeSnapshot, metaOf, Palette } from './snapshot';

/** host ticks per snapshot (60Hz / 3 = 20 snapshots a second) */
export const SNAPSHOT_EVERY = 3;
/** run state goes every this many snapshots (and whenever the phase changes) */
const STATE_EVERY = 5;

interface GuestSent {
  meta: Map<number, string>;
  pal: number;
  priv: string;
}

/**
 * The host's side of a co-op game: collects events between snapshots and works out, for each
 * guest, what has changed since it last heard (metas, palette, cover, run state, its own build).
 */
export class Broadcaster {
  private pal = new Palette();
  private out = new Writer();
  private events: GameEvent[] = [];
  private sent = new Map<number, GuestSent>();
  private obsHp = new Map<number, number>();
  private count = 0;
  private lastPhase = '';
  /** the stage as generated (what a guest builds from the seed), to bring late joiners up to date */
  private baseline = new Map<number, Obstacle>();
  /** guests who just joined: their next message carries the whole picture */
  private fresh = new Set<number>();

  /** `generated`: the stage as built from the seed, when the world's cover has changed already (a new host taking over mid-run) */
  constructor(w: World, generated: Obstacle[] = w.level.obstacles) {
    for (const o of w.level.obstacles) this.obsHp.set(o.id, o.hp);
    for (const o of generated) this.baseline.set(o.id, { ...o });
  }

  /** A guest joined a run in progress (or came back): send them everything, not just what changed. */
  welcome(playerId: number) {
    this.sent.delete(playerId);
    this.fresh.add(playerId);
  }

  /** after every host step */
  collect(events: GameEvent[]) {
    for (const e of events) this.events.push(e);
  }

  forget(playerId: number) {
    this.sent.delete(playerId);
  }

  /** One snapshot (the same for everyone) and a reliable message per guest player id. */
  build(w: World, guestIds: number[]): { snapshot: ArrayBuffer; msgs: Map<number, Extract<HostMsg, { t: 'tick' }>> } {
    const snapshot = encodeSnapshot(w, this.pal, this.out);
    const obs = this.obstacleDiff(w);
    const sendState = this.count++ % STATE_EVERY === 0 || w.phase !== this.lastPhase;
    this.lastPhase = w.phase;
    const st: RunState | undefined = sendState
      ? { phase: w.phase, runTime: w.runTime, kills: w.kills, assault: w.director.assault, stats: w.stats, missions: w.missions }
      : undefined;
    const ev = this.events;
    this.events = [];
    const fullSt = (): RunState => ({ phase: w.phase, runTime: w.runTime, kills: w.kills, assault: w.director.assault, stats: w.stats, missions: w.missions });
    const people: Human[] = [...w.humans, ...w.squad];
    const msgs = new Map<number, Extract<HostMsg, { t: 'tick' }>>();
    for (const id of guestIds) {
      let s = this.sent.get(id);
      if (!s) this.sent.set(id, (s = { meta: new Map(), pal: 0, priv: '' }));
      const msg: Extract<HostMsg, { t: 'tick' }> = { t: 'tick', ev };
      const meta = [];
      const alive = new Set<number>();
      for (const h of people) {
        alive.add(h.id);
        const m = metaOf(h);
        const j = JSON.stringify(m);
        if (s.meta.get(h.id) !== j) {
          s.meta.set(h.id, j);
          meta.push(m);
        }
      }
      if (s.meta.size > alive.size * 2) for (const k of s.meta.keys()) if (!alive.has(k)) s.meta.delete(k);
      if (meta.length) msg.meta = meta;
      if (this.pal.colors.length > s.pal) {
        msg.pal = this.pal.colors.slice(s.pal).map((c, i) => [s!.pal + i, c]);
        s.pal = this.pal.colors.length;
      }
      if (this.fresh.has(id)) {
        // a late joiner's stage is the generated one: every bit of cover broken or added since, and the run's state
        this.fresh.delete(id);
        const full = this.fullObstacles(w);
        if (full) msg.obs = full;
        msg.st = st ?? fullSt();
        msg.ev = [];
      } else {
        if (obs) msg.obs = obs;
        if (st) msg.st = st;
      }
      const me = w.humans.find((h) => h.id === id);
      if (me?.prog) {
        const priv: PrivateState = { prog: me.prog, guns: me.guns, stamina: Math.round(me.stamina), winded: me.winded };
        const j = JSON.stringify(priv);
        if (j !== s.priv) {
          s.priv = j;
          msg.me = priv;
        }
      }
      msgs.set(id, msg);
    }
    return { snapshot, msgs };
  }

  /** Everything about the cover that differs from the generated stage. */
  private fullObstacles(w: World): ObstacleDiff | undefined {
    const add = [];
    const hp: [number, number][] = [];
    const now = new Set<number>();
    for (const o of w.level.obstacles) {
      now.add(o.id);
      const base = this.baseline.get(o.id);
      if (!base) add.push({ ...o });
      else if (base.hp !== o.hp) hp.push([o.id, Math.round(o.hp)]);
    }
    const del = [...this.baseline.keys()].filter((id) => !now.has(id));
    return add.length || del.length || hp.length ? { add, del, hp } : undefined;
  }

  private obstacleDiff(w: World): ObstacleDiff | undefined {
    const add = [];
    const hp: [number, number][] = [];
    const now = new Set<number>();
    for (const o of w.level.obstacles) {
      now.add(o.id);
      const was = this.obsHp.get(o.id);
      if (was === undefined) add.push({ ...o });
      else if (was !== o.hp) hp.push([o.id, Math.round(o.hp)]);
      this.obsHp.set(o.id, o.hp);
    }
    const del: number[] = [];
    for (const id of this.obsHp.keys()) if (!now.has(id)) del.push(id);
    for (const id of del) this.obsHp.delete(id);
    return add.length || del.length || hp.length ? { add, del, hp } : undefined;
  }
}
