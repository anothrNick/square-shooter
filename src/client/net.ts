import type { GuestMsg, HostMsg } from '../net/protocol';

/**
 * Co-op transport. A small Cloudflare Worker (worker/) hands out room codes and passes the WebRTC
 * handshake between browsers; after that, the host and each guest talk directly over two data
 * channels: `rel` (reliable, ordered: JSON messages) and `fast` (unordered, no retries: snapshots
 * and inputs, where a late packet is worthless anyway).
 */
export const ROOMS_URL: string | null =
  (import.meta.env.VITE_ROOMS_URL as string | undefined) ?? (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'ws://localhost:8787' : null);

const STUN: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

/**
 * Relay (TURN) servers come from the room server as the first message on the room connection,
 * so only a real room connection gets relay credentials. STUN until then.
 */
type IceMsg = { t: 'ice'; iceServers?: RTCIceServer[] };
const iceFrom = (m: Record<string, unknown>) => ((m as IceMsg).iceServers?.length ? (m as IceMsg).iceServers! : STUN);

/**
 * Biggest message (bytes) accepted from the other end, by direction. Guests only ever send small
 * things (inputs, card picks, chat), so a host refuses anything bigger; a host's messages to a
 * guest can be bigger (the first sync of a run in progress, a hand-off of the whole game).
 */
export const LIMITS = {
  fromGuest: { rel: 8 * 1024, fast: 256 },
  fromHost: { rel: 1024 * 1024, fast: 256 * 1024 },
};

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

type Signal = { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit };

/** One WebRTC connection to another player. */
class Link {
  private pc: RTCPeerConnection;
  private rel: RTCDataChannel | null = null;
  private fast: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private closed = false;
  open = false;
  onOpen = () => {};
  onClose = () => {};
  onRel = (_msg: unknown) => {};
  onFast = (_buf: ArrayBuffer) => {};

  constructor(
    initiator: boolean,
    private sendSignal: (s: Signal) => void,
    ice: RTCIceServer[],
    /** reports how the connection went (for the room server's logs) */
    private report: (diag: Record<string, unknown>) => void = () => {},
    /** biggest messages accepted from the other end */
    private limits: { rel: number; fast: number } = LIMITS.fromHost,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: ice });
    this.pc.onicecandidate = (e) => e.candidate && this.sendSignal({ ice: e.candidate.toJSON() });
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'connected') void this.route().then((r) => this.report({ state: st, ...r }));
      if (st === 'failed') this.report({ state: st, relays: ice.some((s) => String(s.urls).includes('turn')) });
      if (st === 'failed' || st === 'closed') this.close();
    };
    if (initiator) {
      this.wire(this.pc.createDataChannel('rel', { ordered: true }));
      this.wire(this.pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
      void this.offer();
    } else this.pc.ondatachannel = (e) => this.wire(e.channel);
  }

  /** which way the connection went: direct (host / srflx) or through the relay */
  private async route(): Promise<Record<string, unknown>> {
    try {
      // (RTCStatsReport is a Map; this TS lib setup doesn't type it as one)
      type Stat = { type: string; selectedCandidatePairId?: string; nominated?: boolean; state?: string; localCandidateId?: string; remoteCandidateId?: string; candidateType?: string; protocol?: string };
      const stats = (await this.pc.getStats()) as unknown as Map<string, Stat>;
      let pair: Stat | undefined;
      stats.forEach((s) => {
        if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
      });
      if (!pair) stats.forEach((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && (pair ??= s));
      const local = pair?.localCandidateId ? stats.get(pair.localCandidateId) : undefined;
      const remote = pair?.remoteCandidateId ? stats.get(pair.remoteCandidateId) : undefined;
      return { local: local?.candidateType, remote: remote?.candidateType, protocol: local?.protocol };
    } catch {
      return {};
    }
  }

  /** opened at some point (vs. never got through at all) */
  get everOpened() {
    return this.wasOpen;
  }
  private wasOpen = false;

  private async offer() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    this.sendSignal({ sdp: this.pc.localDescription!.toJSON() });
  }

  private wire(ch: RTCDataChannel) {
    ch.binaryType = 'arraybuffer';
    if (ch.label === 'rel') this.rel = ch;
    else this.fast = ch;
    ch.onopen = () => {
      if (!this.open && this.rel?.readyState === 'open' && this.fast?.readyState === 'open') {
        this.open = true;
        this.wasOpen = true;
        this.onOpen();
      }
    };
    ch.onclose = () => this.close();
    ch.onmessage = (e) => {
      // oversized messages are dropped unread (a misbehaving peer can't make us parse megabytes)
      if (ch.label === 'rel') {
        if (typeof e.data !== 'string' || e.data.length > this.limits.rel) return;
        try {
          this.onRel(JSON.parse(e.data));
        } catch {
          /* ignore junk */
        }
      } else if (e.data instanceof ArrayBuffer && e.data.byteLength <= this.limits.fast) this.onFast(e.data);
    };
  }

  async signal(s: Signal) {
    if (s.sdp) {
      await this.pc.setRemoteDescription(s.sdp);
      if (s.sdp.type === 'offer') {
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        this.sendSignal({ sdp: this.pc.localDescription!.toJSON() });
      }
      for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
    } else if (s.ice) {
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(s.ice).catch(() => {});
      else this.pendingIce.push(s.ice);
    }
  }

  sendRel(msg: unknown) {
    if (this.rel?.readyState === 'open') this.rel.send(JSON.stringify(msg));
  }
  sendFast(buf: ArrayBuffer) {
    // a snapshot that can't go out promptly is better dropped than queued
    if (this.fast?.readyState === 'open' && this.fast.bufferedAmount < 256 * 1024) this.fast.send(buf);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try {
      this.pc.close();
    } catch {
      /* already */
    }
    this.onClose();
  }
}

const REFUSALS: Record<number, string> = {
  4001: 'That room code is taken',
  4003: 'That room is full',
  4004: 'No room with that code',
  4005: 'That run has already started',
};

function socket(url: string, onMsg: (m: Record<string, unknown>) => void, onClose: (why: string) => void): WebSocket {
  const ws = new WebSocket(url);
  ws.onmessage = (e) => {
    try {
      onMsg(JSON.parse(e.data as string));
    } catch {
      /* ignore */
    }
  };
  ws.onclose = (e) => onClose(REFUSALS[e.code] ?? (e.code === 1000 ? '' : 'Lost the connection to the co-op server'));
  return ws;
}

export interface Guest {
  peer: number;
  link: Link;
  hello: Extract<GuestMsg, { t: 'hello' }> | null;
}

/** Hosting: open a room, connect to guests as they join. */
export class HostSession {
  code = '';
  guests = new Map<number, Guest>();
  private ws: WebSocket | null = null;
  private ended = false;
  onChange = () => {};
  onMsg = (_g: Guest, _m: GuestMsg) => {};
  onInput = (_g: Guest, _buf: ArrayBuffer) => {};
  onLeave = (_g: Guest) => {};
  onError = (_why: string) => {};

  private ice: RTCIceServer[] = STUN;

  /** A guest promoted to host takes over its own room socket (same room code). */
  static adopt(ws: WebSocket, code: string, ice: RTCIceServer[]): HostSession {
    const s = new HostSession();
    s.code = code;
    s.ice = ice;
    s.ws = ws;
    ws.onmessage = (e) => {
      try {
        s.fromServer(JSON.parse(e.data as string));
      } catch {
        /* ignore */
      }
    };
    ws.onclose = (e) => {
      if (s.ended) return;
      s.ended = true;
      s.onError(REFUSALS[e.code] ?? 'Lost the connection to the co-op server');
    };
    return s;
  }

  open(tries = 3) {
    this.code = newCode();
    this.ws = socket(
      `${ROOMS_URL}/room/${this.code}?role=host`,
      (m) => this.fromServer(m),
      (why) => {
        if (this.ended) return;
        if (why === REFUSALS[4001] && tries > 0) return void this.open(tries - 1);
        this.ended = true;
        this.onError(why || 'The co-op room closed');
      },
    );
    this.onChange();
  }

  private fromServer(m: Record<string, unknown>) {
    const peer = Number(m.peer ?? m.from);
    if (m.t === 'ice') this.ice = iceFrom(m);
    else if (m.t === 'join') {
      const link = new Link(
        true,
        (data) => this.ws?.send(JSON.stringify({ t: 'signal', to: peer, data })),
        this.ice,
        (diag) => this.ws?.send(JSON.stringify({ t: 'diag', peer, ...diag })),
        LIMITS.fromGuest,
      );
      const g: Guest = { peer, link, hello: null };
      this.guests.set(peer, g);
      link.onRel = (msg) => {
        const gm = msg as GuestMsg;
        if (gm.t === 'hello') {
          g.hello = gm;
          this.onChange();
        }
        this.onMsg(g, gm);
      };
      link.onFast = (buf) => this.onInput(g, buf);
      link.onClose = () => this.drop(peer);
      this.onChange();
    } else if (m.t === 'signal') void this.guests.get(peer)?.link.signal(m.data as Signal);
    else if (m.t === 'leave') this.guests.get(peer)?.link.close();
  }

  private drop(peer: number) {
    const g = this.guests.get(peer);
    if (!g) return;
    this.guests.delete(peer);
    this.onLeave(g);
    this.onChange();
  }

  /** guests who are connected and said hello */
  get ready(): Guest[] {
    return [...this.guests.values()].filter((g) => g.link.open && g.hello);
  }

  /** a run started: no more joins (until `unlock`, back in the lobby) */
  lock() {
    this.ws?.send(JSON.stringify({ t: 'lock' }));
  }
  unlock() {
    this.ws?.send(JSON.stringify({ t: 'unlock' }));
  }
  sendFast(g: Guest, buf: ArrayBuffer) {
    g.link.sendFast(buf);
  }

  send(g: Guest, msg: HostMsg) {
    g.link.sendRel(msg);
  }
  sendAll(msg: HostMsg) {
    for (const g of this.guests.values()) g.link.sendRel(msg);
  }

  close(reason = 'The host left') {
    this.ended = true;
    this.sendAll({ t: 'end', reason });
    for (const g of [...this.guests.values()]) g.link.close();
    this.ws?.close(1000);
  }

  /** Leaving after handing the game to guest `to`: the room promotes them, then we go (no 'end' for anyone). */
  handOff(to: Guest) {
    this.ended = true;
    this.ws?.send(JSON.stringify({ t: 'handoff', to: to.peer }));
    // give the room a moment to pass the word before our links drop
    setTimeout(() => {
      for (const g of [...this.guests.values()]) g.link.close();
      this.ws?.close(1000);
    }, 600);
  }
}

/** Joining someone's room. */
export class GuestSession {
  code: string;
  peer = 0;
  connected = false;
  private link: Link | null = null;
  private ws: WebSocket | null = null;
  private ended = false;
  onChange = () => {};
  onMsg = (_m: HostMsg) => {};
  onSnapshot = (_buf: ArrayBuffer) => {};
  onEnd = (_why: string) => {};
  /** the host is leaving and handing the game over: a new host will connect (show a notice) */
  onMigrate = (_to: string) => {};
  /** we've been made the host: here's our room socket to keep */
  onPromoted = (_ws: WebSocket, _ice: RTCIceServer[]) => {};
  /** between the host saying it's leaving and the new host connecting: link drops don't end the session */
  private migrating = 0;

  constructor(
    code: string,
    private hello: Extract<GuestMsg, { t: 'hello' }>,
  ) {
    this.code = code.toUpperCase().trim();
  }

  private ice: RTCIceServer[] = STUN;

  open() {
    if (this.ended) return;
    this.ws = socket(
      `${ROOMS_URL}/room/${this.code}?role=guest`,
      (m) => this.fromServer(m),
      (why) => {
        // once the direct link is up, the room's socket going away doesn't matter
        if (this.ended) return;
        if (!this.connected || why) this.end(why || 'Lost the connection to the host');
      },
    );
  }

  /** The host said it's leaving and handing over to `to`. */
  migrate(to: string) {
    if (this.migrating) return;
    this.migrating = window.setTimeout(() => this.end('The host left'), 10000);
    this.onMigrate(to);
  }

  private fromServer(m: Record<string, unknown>) {
    if (m.t === 'ice') this.ice = iceFrom(m);
    else if (m.t === 'id') this.peer = Number(m.peer);
    else if (m.t === 'closed') this.end('The host closed the room');
    else if (m.t === 'newhost') {
      // drop the old host's link; the new host will connect through the room
      if (!this.migrating) this.migrate('');
      const old = this.link;
      this.link = null;
      this.connected = false;
      old?.close();
      this.onChange();
    } else if (m.t === 'promoted') {
      // we're the host now: hand our room socket over and stop being a guest
      clearTimeout(this.migrating);
      this.migrating = 0;
      this.ended = true;
      const ws = this.ws!;
      this.ws = null;
      const old = this.link;
      this.link = null;
      old?.close();
      this.onPromoted(ws, this.ice);
    }
    else if (m.t === 'signal') {
      if (!this.link) {
        const link = (this.link = new Link(false, (data) => this.ws?.send(JSON.stringify({ t: 'signal', to: 0, data })), this.ice, (diag) =>
          this.ws?.send(JSON.stringify({ t: 'diag', ...diag })),
        ));
        link.onOpen = () => {
          this.connected = true;
          if (this.migrating) {
            clearTimeout(this.migrating);
            this.migrating = 0;
          }
          link.sendRel(this.hello);
          this.onChange();
        };
        link.onRel = (msg) => {
          const hm = msg as HostMsg;
          if (hm.t === 'end') this.end(hm.reason);
          else if (hm.t === 'migrating') this.migrate(hm.to);
          else this.onMsg(hm);
        };
        link.onFast = (buf) => this.onSnapshot(buf);
        link.onClose = () => {
          // (an old host's link closing during a hand-off is expected)
          if (this.link !== link || this.migrating) return;
          this.end(link.everOpened ? 'Lost the connection to the host' : "Couldn't connect to the host: one of your networks blocks direct connections");
        };
      }
      void this.link.signal(m.data as Signal);
    }
  }

  send(msg: GuestMsg) {
    this.link?.sendRel(msg);
  }
  sendInput(buf: ArrayBuffer) {
    this.link?.sendFast(buf);
  }

  private end(why: string) {
    if (this.ended) return;
    this.ended = true;
    this.connected = false;
    this.link?.close();
    this.ws?.close(1000);
    this.onEnd(why);
  }

  close() {
    this.end('');
  }
}
