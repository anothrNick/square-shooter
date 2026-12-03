import type { GuestMsg, HostMsg } from '../net/protocol';

/**
 * Co-op transport. A small Cloudflare Worker (worker/) hands out room codes and passes the WebRTC
 * handshake between browsers; after that, the host and each guest talk directly over two data
 * channels: `rel` (reliable, ordered: JSON messages) and `fast` (unordered, no retries: snapshots
 * and inputs, where a late packet is worthless anyway).
 */
export const ROOMS_URL: string | null =
  (import.meta.env.VITE_ROOMS_URL as string | undefined) ?? (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'ws://localhost:8787' : null);

const ICE: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

type Signal = { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit };

/** One WebRTC connection to another player. */
class Link {
  private pc = new RTCPeerConnection({ iceServers: ICE });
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
  ) {
    this.pc.onicecandidate = (e) => e.candidate && this.sendSignal({ ice: e.candidate.toJSON() });
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.close();
    };
    if (initiator) {
      this.wire(this.pc.createDataChannel('rel', { ordered: true }));
      this.wire(this.pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
      void this.offer();
    } else this.pc.ondatachannel = (e) => this.wire(e.channel);
  }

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
        this.onOpen();
      }
    };
    ch.onclose = () => this.close();
    ch.onmessage = (e) => {
      if (ch.label === 'rel') {
        try {
          this.onRel(JSON.parse(e.data as string));
        } catch {
          /* ignore junk */
        }
      } else if (e.data instanceof ArrayBuffer) this.onFast(e.data);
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

  open(tries = 3) {
    this.code = newCode();
    this.ws = socket(
      `${ROOMS_URL}/room/${this.code}?role=host`,
      (m) => this.fromServer(m),
      (why) => {
        if (this.ended) return;
        if (why === REFUSALS[4001] && tries > 0) return this.open(tries - 1);
        this.ended = true;
        this.onError(why || 'The co-op room closed');
      },
    );
    this.onChange();
  }

  private fromServer(m: Record<string, unknown>) {
    const peer = Number(m.peer ?? m.from);
    if (m.t === 'join') {
      const link = new Link(true, (data) => this.ws?.send(JSON.stringify({ t: 'signal', to: peer, data })));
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

  constructor(
    code: string,
    private hello: Extract<GuestMsg, { t: 'hello' }>,
  ) {
    this.code = code.toUpperCase().trim();
  }

  open() {
    this.ws = socket(
      `${ROOMS_URL}/room/${this.code}?role=guest`,
      (m) => this.fromServer(m),
      (why) => {
        // once the direct link is up, the room's socket going away doesn't matter
        if (!this.connected || why) this.end(why || 'Lost the connection to the host');
      },
    );
  }

  private fromServer(m: Record<string, unknown>) {
    if (m.t === 'id') this.peer = Number(m.peer);
    else if (m.t === 'closed') this.end('The host closed the room');
    else if (m.t === 'signal') {
      if (!this.link) {
        const link = (this.link = new Link(false, (data) => this.ws?.send(JSON.stringify({ t: 'signal', to: 0, data }))));
        link.onOpen = () => {
          this.connected = true;
          link.sendRel(this.hello);
          this.onChange();
        };
        link.onRel = (msg) => {
          const hm = msg as HostMsg;
          if (hm.t === 'end') this.end(hm.reason);
          else this.onMsg(hm);
        };
        link.onFast = (buf) => this.onSnapshot(buf);
        link.onClose = () => this.end('Lost the connection to the host');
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
