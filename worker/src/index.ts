/**
 * Co-op rooms. One Durable Object per room code holds the host's and guests' WebSockets and relays
 * WebRTC handshake messages between them. Once peers are connected, the game runs browser to
 * browser; the room only learns who joined and who left.
 *
 *   GET /room/CODE?role=host   create the room (fails if the code is taken)
 *   GET /room/CODE?role=guest  join it (fails if there's no host, it's full, or the run started)
 *
 * Messages (JSON):
 *   server → guest  { t: 'id', peer }                you are peer N (the host is 0)
 *   server → host   { t: 'join', peer } / { t: 'leave', peer }
 *   server → guests { t: 'closed' }                 the host left
 *   any → server    { t: 'signal', to, data }       relayed as { t: 'signal', from, data }
 *   host → server   { t: 'lock' } / { t: 'unlock' }  a run started (no more joins) / back in the lobby
 */

export interface Env {
  ROOMS: DurableObjectNamespace;
}

const MAX_GUESTS = 3;
const CODE = /^[A-Z2-9]{4,6}$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
    if (!m) return new Response('square-shooter rooms', { status: url.pathname === '/' ? 200 : 404 });
    const code = m[1].toUpperCase();
    if (!CODE.test(code)) return new Response('bad code', { status: 400 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  },
};

export class Room {
  private host: WebSocket | null = null;
  private guests = new Map<number, WebSocket>();
  private nextPeer = 1;
  private locked = false;

  constructor(_state: DurableObjectState, _env: Env) {}

  async fetch(req: Request): Promise<Response> {
    const role = new URL(req.url).searchParams.get('role');
    const pair = new WebSocketPair();
    const [client, ws] = [pair[0], pair[1]];
    ws.accept();

    if (role === 'host') {
      if (this.host) return this.refuse(ws, client, 4001, 'code taken');
      this.host = ws;
      this.locked = false;
      this.nextPeer = 1;
      ws.addEventListener('message', (e) => this.fromHost(e.data));
      ws.addEventListener('close', () => this.hostGone(ws));
      ws.addEventListener('error', () => this.hostGone(ws));
    } else {
      if (!this.host) return this.refuse(ws, client, 4004, 'no such room');
      if (this.locked) return this.refuse(ws, client, 4005, 'run already started');
      if (this.guests.size >= MAX_GUESTS) return this.refuse(ws, client, 4003, 'room is full');
      const peer = this.nextPeer++;
      this.guests.set(peer, ws);
      send(ws, { t: 'id', peer });
      send(this.host, { t: 'join', peer });
      ws.addEventListener('message', (e) => this.fromGuest(peer, e.data));
      const gone = () => {
        if (this.guests.get(peer) !== ws) return;
        this.guests.delete(peer);
        if (this.host) send(this.host, { t: 'leave', peer });
      };
      ws.addEventListener('close', gone);
      ws.addEventListener('error', gone);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private refuse(ws: WebSocket, client: WebSocket, code: number, reason: string): Response {
    ws.close(code, reason);
    return new Response(null, { status: 101, webSocket: client });
  }

  private fromHost(raw: unknown) {
    const msg = parse(raw);
    if (!msg) return;
    if (msg.t === 'lock') this.locked = true;
    else if (msg.t === 'unlock') this.locked = false;
    else if (msg.t === 'signal') {
      const to = this.guests.get(Number(msg.to));
      if (to) send(to, { t: 'signal', from: 0, data: msg.data });
    }
  }

  private fromGuest(peer: number, raw: unknown) {
    const msg = parse(raw);
    if (msg?.t === 'signal' && this.host) send(this.host, { t: 'signal', from: peer, data: msg.data });
  }

  private hostGone(ws: WebSocket) {
    if (this.host !== ws) return;
    this.host = null;
    for (const g of this.guests.values()) {
      send(g, { t: 'closed' });
      try {
        g.close(1000, 'host left');
      } catch {
        /* already closed */
      }
    }
    this.guests.clear();
  }
}

function parse(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || raw.length > 64_000) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function send(ws: WebSocket, msg: unknown) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    /* closed */
  }
}
