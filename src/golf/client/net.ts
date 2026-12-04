import { GuestSession, HostSession, type Guest } from '../../client/net';
import { cleanChat, cleanName, type ChatLine } from '../../net/protocol';
import type { GunId } from '../../shared/guns';

/**
 * Golf with friends. Everyone plays the same hole at once, each with their own ball, and each
 * browser runs its own golfer and ball; this shares what's needed to see each other (where you
 * are, your cart, your ball, your swing) about ten times a second, plus the odd event (a spectator
 * knocked flat, the crowd reacting). The host runs the round: the wind on each hole, and moving
 * everyone to the next tee once all have holed out.
 *
 * It rides on the same rooms as the shooter (room codes, WebRTC links); the room server doesn't
 * know or care which game a room is playing.
 */

/** What everyone else needs to draw you. */
export interface PlayerState {
  /** name and look */
  n: string;
  lead: GunId;
  hole: number;
  /** strokes on this hole, scores so far */
  st: number;
  sc: (number | null)[];
  /** you: where, facing, walking/running, walk cycle, in the cart */
  x: number;
  y: number;
  f: number;
  mv: boolean;
  run: boolean;
  an: number;
  ic: boolean;
  /** the cart */
  cx: number;
  cy: number;
  ca: number;
  cv: number;
  /** the ball (bm: its mode) */
  bx: number;
  by: number;
  bz: number;
  bm: string;
  /** the club you're carrying */
  lc: number;
  /** mid-swing: [club, ball x, ball y, aim, swing angle] (null when not swinging) */
  sw: [number, number, number, number, number] | null;
}

/** Things that happen that everyone should see. */
export type Fx =
  | { t: 'knock'; i: number; vx: number; vy: number; how: 'cart' | 'club' | 'ball' }
  /** a shot: how the ball left the club (so others can fly it smoothly), and how the swing went (for the caption) */
  | { t: 'shot'; hole: number; club: number; power: number; tempo: number; err: number; wind: { x: number; y: number }; tee: boolean; b: [number, number, number, number, number, number, number, number, number, number, number]; roll: boolean }
  | { t: 'crowd'; mood: 'cheer' | 'clap' | 'aww' | 'boo'; hole?: number; group?: 'green' | 'tee' | 'fairway'; x: number; y: number; radius?: number; dur: number; level?: number };

/** golf's messages, inside { t: 'golf', m } */
type Msg =
  /** host → guest: the round as it stands (on joining, and each new hole); `you` is your id */
  | { t: 'round'; hole: number; wind: { x: number; y: number }; final: boolean; you?: number }
  /** guest → host: your state; host → guests: everyone's */
  | { t: 'state'; s: PlayerState }
  | { t: 'states'; list: { id: number; no: number; s: PlayerState }[] }
  | { t: 'fx'; fx: Fx; from?: number }
  | { t: 'left'; id: number }
  /** guest → host: something you typed; host → everyone: a chat line (the host relays all, so everyone sees the same order) */
  | { t: 'say'; text: string }
  | { t: 'chat'; line: ChatLine & { id?: number } };

export interface Remote {
  id: number;
  /** player number (name colour) */
  no: number;
  s: PlayerState;
  /** the state before (they're drawn sliding from it to the newest), and when the newest came */
  prev: PlayerState;
  at: number;
}

const finite = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** A state from someone else, made safe to draw (numbers are numbers, the name is a short line). */
function clean(s: unknown): PlayerState | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  const sw = Array.isArray(o.sw) && o.sw.length === 5 ? (o.sw.map((v) => finite(v)) as PlayerState['sw']) : null;
  return {
    n: cleanName(o.n) || 'Golfer',
    lead: (typeof o.lead === 'string' ? o.lead : 'pistol') as GunId,
    hole: Math.max(0, Math.min(8, Math.floor(finite(o.hole)))),
    st: finite(o.st),
    sc: Array.isArray(o.sc) ? o.sc.slice(0, 9).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : [],
    x: finite(o.x),
    y: finite(o.y),
    f: finite(o.f),
    mv: !!o.mv,
    run: !!o.run,
    an: finite(o.an),
    ic: !!o.ic,
    cx: finite(o.cx),
    cy: finite(o.cy),
    ca: finite(o.ca),
    cv: finite(o.cv),
    bx: finite(o.bx),
    by: finite(o.by),
    bz: finite(o.bz),
    bm: typeof o.bm === 'string' ? o.bm.slice(0, 8) : 'rest',
    lc: Math.max(0, Math.min(8, Math.floor(finite(o.lc)))),
    sw,
  };
}

export class GolfNet {
  role: 'host' | 'guest';
  /** your id (the host is 0) */
  me = 0;
  others = new Map<number, Remote>();
  /** the round, as the host has it */
  hole = 0;
  wind = { x: 0, y: 0 };
  final = false;
  private host: HostSession | null = null;
  private guest: GuestSession | null = null;
  /** host: who each guest is, ids by rejoin key (so a reconnect is the same player), the next id */
  private ids = new Map<Guest, number>();
  private keys = new Map<string, number>();
  private nextId = 1;
  private mine: PlayerState | null = null;
  private lastSend = 0;
  /** a new round from the host (guests) */
  onRound = (_hole: number, _wind: { x: number; y: number }, _final: boolean) => {};
  onFx = (_fx: Fx, _from: number) => {};
  /** the session ended (why) */
  onEnd = (_why: string) => {};
  /** a chat line to show (including notices: "Sam joined"); `id`: who said it (for a speech bubble) */
  onChat = (_line: ChatLine & { id?: number }) => {};
  /** host: guests' names (for their chat lines), and when each last spoke (a little flood protection) */
  private names = new Map<number, string>();
  private lastSaid = new Map<number, number>();

  private constructor(role: 'host' | 'guest') {
    this.role = role;
  }

  get code() {
    return this.host?.code ?? this.guest?.code ?? '';
  }
  get connected() {
    return this.role === 'host' || !!this.guest?.connected;
  }
  get reconnecting() {
    return !!this.guest?.reconnecting;
  }

  /** Open a room. `round()` says where the round is (for anyone joining). */
  static hostRoom(round: () => { hole: number; wind: { x: number; y: number }; final: boolean }): GolfNet {
    const n = new GolfNet('host');
    const s = new HostSession();
    n.host = s;
    s.onMsg = (g, m) => {
      if (m.t === 'hello') {
        // shooter players typing this code: wrong game
        if (m.game !== 'golf') return s.send(g, { t: 'end', reason: 'That room is playing golf, not Square Shooter' });
        const key = typeof m.key === 'string' ? m.key : '';
        const id = (key && n.keys.get(key)) || n.nextId++;
        if (key) n.keys.set(key, id);
        n.ids.set(g, id);
        const r = round();
        n.hole = r.hole;
        n.wind = r.wind;
        n.final = r.final;
        s.send(g, { t: 'golf', m: { t: 'round', hole: r.hole, wind: r.wind, final: r.final, you: id } satisfies Msg });
        const name = cleanName(m.name) || 'A golfer';
        n.names.set(id, name);
        n.relay({ from: '', text: `${name} joined`, color: -1 });
        return;
      }
      if (m.t !== 'golf') return;
      const id = n.ids.get(g);
      if (id === undefined) return;
      const gm = m.m as Msg;
      if (gm?.t === 'state') {
        const st = clean(gm.s);
        if (st) n.receive(id, n.noOf(id), st);
      } else if (gm?.t === 'say') {
        const text = cleanChat(gm.text);
        const now = performance.now();
        if (!text || now - (n.lastSaid.get(id) ?? 0) < 400) return;
        n.lastSaid.set(id, now);
        n.relay({ from: n.names.get(id) ?? 'Golfer', text, color: n.noOf(id), id });
      } else if (gm?.t === 'fx' && gm.fx) {
        // shown here, and passed on to everyone else
        n.onFx(gm.fx, id);
        for (const [og, oid] of n.ids) if (oid !== id) s.send(og, { t: 'golf', m: { t: 'fx', fx: gm.fx, from: id } satisfies Msg });
      }
    };
    s.onLeave = (g) => {
      const id = n.ids.get(g);
      n.ids.delete(g);
      if (id === undefined) return;
      const r = n.others.get(id);
      n.others.delete(id);
      if (r || n.names.has(id)) n.relay({ from: '', text: `${r?.s.n ?? n.names.get(id)} left`, color: -1 });
      s.sendAll({ t: 'golf', m: { t: 'left', id } satisfies Msg });
    };
    s.onError = (why) => n.onEnd(why);
    s.open();
    return n;
  }

  /** Join a friend's room. */
  static joinRoom(code: string, name: string, lead: GunId): GolfNet {
    const n = new GolfNet('guest');
    const s = new GuestSession(code, { t: 'hello', name, lead, upgrades: {}, game: 'golf' });
    n.guest = s;
    s.onMsg = (m) => {
      if (m.t !== 'golf') return;
      const gm = m.m as Msg;
      if (gm?.t === 'round') {
        if (typeof gm.you === 'number') n.me = gm.you;
        n.hole = Math.max(0, Math.min(8, Math.floor(finite(gm.hole))));
        n.wind = { x: finite(gm.wind?.x), y: finite(gm.wind?.y) };
        n.final = !!gm.final;
        n.onRound(n.hole, n.wind, n.final);
      } else if (gm?.t === 'states' && Array.isArray(gm.list)) {
        for (const e of gm.list) {
          if (e.id === n.me) continue;
          const st = clean(e.s);
          if (st) n.receive(finite(e.id), finite(e.no), st);
        }
      } else if (gm?.t === 'fx' && gm.fx) n.onFx(gm.fx, finite(gm.from));
      else if (gm?.t === 'left') n.others.delete(finite(gm.id));
      else if (gm?.t === 'chat' && gm.line) {
        const text = cleanChat(gm.line.text);
        if (text)
          n.onChat({
            from: cleanName(gm.line.from),
            text,
            color: Math.max(-1, Math.min(3, Math.floor(finite(gm.line.color, -1)))),
            id: typeof gm.line.id === 'number' ? gm.line.id : undefined,
          });
      }
    };
    s.onEnd = (why) => n.onEnd(why || 'Left the room');
    s.open();
    return n;
  }

  /** player numbers (name colours): the host is 0, guests in the order they came */
  private noOf(id: number) {
    return Math.min(3, id);
  }

  private receive(id: number, no: number, s: PlayerState) {
    const r = this.others.get(id);
    if (r) {
      r.prev = r.s;
      r.s = s;
      r.at = performance.now();
      r.no = no;
    } else this.others.set(id, { id, no, s, prev: s, at: performance.now() });
  }

  /** Your state, about ten times a second. */
  update(s: PlayerState, now: number) {
    this.mine = s;
    if (now - this.lastSend < 100) return;
    this.lastSend = now;
    if (this.guest) this.guest.send({ t: 'golf', m: { t: 'state', s } satisfies Msg });
    else if (this.host) {
      const list = [{ id: 0, no: 0, s }, ...[...this.others.values()].map((r) => ({ id: r.id, no: r.no, s: r.s }))];
      this.host.sendAll({ t: 'golf', m: { t: 'states', list } satisfies Msg });
    }
  }

  /** host: show a chat line here and send it to everyone */
  private relay(line: ChatLine & { id?: number }) {
    this.onChat(line);
    this.host?.sendAll({ t: 'golf', m: { t: 'chat', line } satisfies Msg });
  }

  /** Something you typed. */
  say(text: string, myName: string) {
    const t = cleanChat(text);
    if (!t) return;
    if (this.guest) this.guest.send({ t: 'golf', m: { t: 'say', text: t } satisfies Msg });
    else this.relay({ from: myName, text: t, color: 0, id: 0 });
  }

  /** Something happened here that everyone should see. */
  fx(fx: Fx) {
    if (this.guest) this.guest.send({ t: 'golf', m: { t: 'fx', fx } satisfies Msg });
    else this.host?.sendAll({ t: 'golf', m: { t: 'fx', fx, from: 0 } satisfies Msg });
  }

  /** (host) Everyone to this hole (or the end of the round). */
  round(hole: number, wind: { x: number; y: number }, final: boolean) {
    this.hole = hole;
    this.wind = wind;
    this.final = final;
    this.host?.sendAll({ t: 'golf', m: { t: 'round', hole, wind, final } satisfies Msg });
  }

  /** Everyone in the room right now, you included (for the scorecard and "waiting for…"). */
  everyone(): { id: number; no: number; s: PlayerState }[] {
    const out = [...this.others.values()].map((r) => ({ id: r.id, no: r.no, s: r.s }));
    if (this.mine) out.unshift({ id: this.me, no: this.role === 'host' ? 0 : this.noOf(this.me), s: this.mine });
    return out;
  }

  close() {
    if (this.host) this.host.close('The host closed the room');
    this.guest?.close();
    this.host = null;
    this.guest = null;
  }
}
