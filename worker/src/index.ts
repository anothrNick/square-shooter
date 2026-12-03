/**
 * Co-op rooms. One Durable Object per room code holds the host's and guests' WebSockets and relays
 * WebRTC handshake messages between them. Once peers are connected, the game runs browser to
 * browser; the room only learns who joined and who left.
 *
 *   GET /ice                   STUN servers (relay credentials only come over a room connection)
 *   GET /room/CODE?role=host   create the room (fails if the code is taken)
 *   GET /room/CODE?role=guest&key=K  join it (fails if there's no host, it's full, or the run started);
 *                              a guest coming back with the same private key replaces its old connection
 *
 * Room connections are origin-checked and rate limited per IP; each one first receives
 * { t: 'ice', iceServers } (STUN plus short-lived TURN credentials). Connections that flood
 * messages are closed.
 *
 * Messages (JSON):
 *   server → guest  { t: 'id', peer }                you are peer N (the host is 0)
 *   server → host   { t: 'join', peer } / { t: 'leave', peer }
 *   server → guests { t: 'closed' }                 the host left
 *   any → server    { t: 'signal', to, data }       relayed as { t: 'signal', from, data }
 *   host → server   { t: 'lock' } / { t: 'unlock' }  a run started (no more joins) / back in the lobby
 *   host → server   { t: 'handoff', to }             leaving: guest `to` takes over as host
 *   server → old host { t: 'handedoff' }; → new host { t: 'promoted' } then { t: 'join', peer } per guest;
 *   server → other guests { t: 'newhost' }           connect to the new host (signals from peer 0 again)
 */

export interface Env {
  ROOMS: DurableObjectNamespace;
  LIMITS: DurableObjectNamespace;
  /** Cloudflare TURN key (Realtime → TURN): set with `wrangler secret put` */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

/** pages allowed to open rooms (an extra layer: scripts can fake this, hence the rate limits too) */
const ORIGINS = [/^https:\/\/sjostrom\.io$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const STUN: { urls: string[] }[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
/** relay credentials last long enough for a long run (a relayed connection can drop once they expire) */
const TURN_TTL = 3 * 3600;
/** room connections per IP address, per window */
const CONNECT_LIMIT = { max: 30, windowSec: 600 };
/** handshake messages per room connection, per minute (a handshake is a few dozen) */
const MESSAGE_LIMIT = 300;

type IceServer = { urls: string | string[]; username?: string; credential?: string };

/**
 * STUN, plus short-lived TURN relay credentials when a TURN key is configured. Only ever handed
 * out over a room connection (which is origin-checked and rate limited per IP), never to a
 * plain HTTP request, so nobody can farm free relay credentials off this account.
 */
async function turnServers(env: Env): Promise<IceServer[]> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL }),
    });
    if (!r.ok) {
      console.log('ice: turn request failed', r.status, await r.text());
      return STUN;
    }
    const body = (await r.json()) as { iceServers?: IceServer[] };
    // port 53 addresses time out in some browsers: leave them out
    const relay = (body.iceServers ?? [])
      .map((s) => ({ ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)) }))
      .filter((s) => s.urls.length && s.username);
    return [...STUN, ...relay];
  } catch (e) {
    console.log('ice: turn request error', String(e));
    return STUN;
  }
}

/** Per-IP connection counter (one tiny Durable Object per address). */
export class Limiter {
  private hits: number[] = [];
  constructor(_state: DurableObjectState, _env: Env) {}
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    const max = Number(u.searchParams.get('max'));
    const win = Number(u.searchParams.get('window')) * 1000;
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < win);
    if (this.hits.length >= max) return new Response('slow down', { status: 429 });
    this.hits.push(now);
    return new Response('ok');
  }
}

const MAX_GUESTS = 3;
/** a guest's rejoin key */
const KEY = /^[A-Z0-9]{8,32}$/;
const CODE = /^[A-Z2-9]{4,6}$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // (older clients ask here first: STUN only; relay credentials come over the room connection)
    if (url.pathname === '/ice') return new Response(JSON.stringify({ iceServers: STUN, relay: false }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
    if (!m) return new Response('square-shooter rooms', { status: url.pathname === '/' ? 200 : 404 });
    const code = m[1].toUpperCase();
    if (!CODE.test(code)) return new Response('bad code', { status: 400 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    if (!ORIGINS.some((r) => r.test(req.headers.get('Origin') ?? ''))) return new Response('not from the game', { status: 403 });
    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
    const lim = await env.LIMITS.get(env.LIMITS.idFromName(ip)).fetch(`https://limit/hit?max=${CONNECT_LIMIT.max}&window=${CONNECT_LIMIT.windowSec}`);
    if (lim.status === 429) {
      console.log('refused: too many room connections from one address');
      return new Response('too many rooms, try again in a few minutes', { status: 429 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  },
};

export class Room {
  private host: WebSocket | null = null;
  private guests = new Map<number, WebSocket>();
  /** each guest's private rejoin key */
  private keys = new Map<number, string>();
  private nextPeer = 1;
  private locked = false;

  constructor(
    _state: DurableObjectState,
    private env: Env,
  ) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const role = url.searchParams.get('role');
    const code = url.pathname.split('/').pop();
    const key = url.searchParams.get('key') ?? '';
    if (role === 'guest' && KEY.test(key)) this.evict(key, code);
    // (no relay credentials for a connection that's going to be refused)
    const early = this.refusalFor(role);
    const ice = early ? STUN : await turnServers(this.env);
    const pair = new WebSocketPair();
    const [client, ws] = [pair[0], pair[1]];
    ws.accept();
    if (role === 'guest' && KEY.test(key)) this.evict(key, code);
    const refusal = this.refusalFor(role);
    if (refusal) return this.refuse(ws, client, refusal[0], refusal[1]);
    send(ws, { t: 'ice', iceServers: ice });
    // a connection that floods the room with messages is cut off
    let count = 0;
    let since = Date.now();
    const flood = () => {
      const now = Date.now();
      if (now - since > 60_000) [count, since] = [0, now];
      if (++count <= MESSAGE_LIMIT) return false;
      log(code, 'connection flooding: closed');
      try {
        ws.close(4008, 'too many messages');
      } catch {
        /* closed */
      }
      return true;
    };

    if (role === 'host') {
      this.host = ws;
      log(code, 'host connected');
      this.locked = false;
      this.nextPeer = 1;
      ws.addEventListener('message', (e) => !flood() && this.host === ws && this.fromHost(e.data, code));
      ws.addEventListener('close', (e) => {
        log(code, 'host socket closed', e.code);
        this.hostGone(ws);
      });
      ws.addEventListener('error', () => {
        log(code, 'host socket error');
        this.hostGone(ws);
      });
    } else {
      const peer = this.nextPeer++;
      this.guests.set(peer, ws);
      if (KEY.test(key)) this.keys.set(peer, key);
      log(code, `guest ${peer} joined`);
      send(ws, { t: 'id', peer });
      send(this.host!, { t: 'join', peer });
      // (a guest can be promoted to host when the host hands the game over: route by current role)
      ws.addEventListener('message', (e) => !flood() && (this.host === ws ? this.fromHost(e.data, code) : this.fromGuest(peer, e.data, code)));
      const gone = (e?: Event) => {
        if (this.host === ws) {
          log(code, `host (was guest ${peer}) socket closed`, (e as CloseEvent | undefined)?.code ?? e?.type);
          return this.hostGone(ws);
        }
        if (this.guests.get(peer) !== ws) return;
        log(code, `guest ${peer} socket closed`, (e as CloseEvent | undefined)?.code ?? e?.type);
        this.guests.delete(peer);
        this.keys.delete(peer);
        if (this.host) send(this.host, { t: 'leave', peer });
      };
      ws.addEventListener('close', gone);
      ws.addEventListener('error', gone);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** A guest is reconnecting: its old connection (maybe not noticed as dead yet) goes. */
  private evict(key: string, code?: string) {
    for (const [peer, k] of this.keys) {
      if (k !== key) continue;
      const old = this.guests.get(peer);
      this.keys.delete(peer);
      this.guests.delete(peer);
      log(code, `guest ${peer} reconnecting: old connection replaced`);
      if (this.host) send(this.host, { t: 'leave', peer });
      try {
        old?.close(4009, 'replaced');
      } catch {
        /* already closed */
      }
    }
  }

  /** Why this connection can't join (checked again after fetching relay credentials). */
  private refusalFor(role: string | null): [number, string] | null {
    if (role === 'host') return this.host ? [4001, 'code taken'] : null;
    if (!this.host) return [4004, 'no such room'];
    if (this.locked) return [4005, 'run already started'];
    if (this.guests.size >= MAX_GUESTS) return [4003, 'room is full'];
    return null;
  }

  private refuse(ws: WebSocket, client: WebSocket, code: number, reason: string): Response {
    log('-', `refused: ${reason}`);
    ws.close(code, reason);
    return new Response(null, { status: 101, webSocket: client });
  }

  private fromHost(raw: unknown, code?: string) {
    const msg = parse(raw);
    if (!msg) return;
    if (msg.t === 'signal') log(code, `host → guest ${msg.to}: ${describe(msg.data)}`);
    else if (msg.t === 'diag') log(code, 'host link', JSON.stringify(msg));
    else log(code, `host: ${msg.t}`);
    if (msg.t === 'handoff') this.promote(Number(msg.to), code);
    else if (msg.t === 'lock') this.locked = true;
    else if (msg.t === 'unlock') this.locked = false;
    else if (msg.t === 'signal') {
      const to = this.guests.get(Number(msg.to));
      if (to) send(to, { t: 'signal', from: 0, data: msg.data });
    }
  }

  private fromGuest(peer: number, raw: unknown, code?: string) {
    const msg = parse(raw);
    if (msg?.t === 'signal') log(code, `guest ${peer} → host: ${describe(msg.data)}`);
    if (msg?.t === 'diag') log(code, `guest ${peer} link`, JSON.stringify(msg));
    if (msg?.t === 'signal' && this.host) send(this.host, { t: 'signal', from: peer, data: msg.data });
  }

  /**
   * The host is leaving and has handed the game to guest `peer`: that guest becomes the host
   * (same room code), and the other guests are told to connect to it.
   */
  private promote(peer: number, code?: string) {
    const next = this.guests.get(peer);
    if (!next || !this.host) return;
    const old = this.host;
    this.guests.delete(peer);
    this.keys.delete(peer);
    this.host = next;
    log(code, `host handed off to guest ${peer}`);
    send(old, { t: 'handedoff' });
    send(next, { t: 'promoted' });
    for (const [p, g] of this.guests) {
      send(g, { t: 'newhost' });
      send(next, { t: 'join', peer: p });
    }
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
    this.keys.clear();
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

function log(code: string | undefined, ...parts: unknown[]) {
  console.log(`[${code ?? '?'}]`, ...parts);
}

/** what a handshake message is, for the logs (offer / answer / which kind of ICE candidate) */
function describe(data: unknown): string {
  const d = data as { sdp?: { type?: string }; ice?: { candidate?: string } } | null;
  if (d?.sdp) return `sdp ${d.sdp.type}`;
  const c = d?.ice?.candidate ?? '';
  const typ = c.match(/ typ (\w+)/)?.[1] ?? '?';
  const proto = c.match(/ (udp|tcp) /i)?.[1]?.toLowerCase() ?? '';
  return `ice ${typ} ${proto}${c.includes('.local') ? ' (mdns)' : ''}`;
}
