/**
 * Co-op rooms. One Durable Object per room code holds the host's and guests' WebSockets and relays
 * WebRTC handshake messages between them. Once peers are connected, the game runs browser to
 * browser; the room only learns who joined and who left.
 *
 *   GET /ice                   ICE servers to connect with (STUN, plus TURN relay credentials if configured)
 *   GET /room/CODE?role=host   create the room (fails if the code is taken)
 *   GET /room/CODE?role=guest  join it (fails if there's no host, it's full, or the run started)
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
  /** Cloudflare TURN key (Realtime → TURN): set with `wrangler secret put` */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

/** pages allowed to ask for relay credentials (so nobody else spends the TURN allowance) */
const ORIGINS = [/^https:\/\/sjostrom\.io$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const STUN: { urls: string[] }[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

/**
 * GET /ice: the ICE servers a browser should use. STUN always; plus short-lived TURN relay
 * credentials when a TURN key is configured, for players whose networks won't connect directly.
 */
async function iceServers(req: Request, env: Env): Promise<Response> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = ORIGINS.some((r) => r.test(origin));
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowed ? origin : 'null', Vary: 'Origin' };
  let servers: unknown[] = STUN;
  if (allowed && env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 6 * 3600 }),
      });
      if (r.ok) {
        const body = (await r.json()) as { iceServers?: { urls: string | string[]; username?: string; credential?: string }[] };
        // port 53 addresses time out in some browsers: leave them out
        const relay = (body.iceServers ?? []).map((s) => ({ ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)) })).filter((s) => s.urls.length);
        servers = [...STUN, ...relay.filter((s) => s.username)];
        console.log('ice: turn credentials issued');
      } else console.log('ice: turn request failed', r.status, await r.text());
    } catch (e) {
      console.log('ice: turn request error', String(e));
    }
  }
  return new Response(JSON.stringify({ iceServers: servers, relay: servers.length > STUN.length }), { headers });
}

const MAX_GUESTS = 3;
const CODE = /^[A-Z2-9]{4,6}$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ice') return iceServers(req, env);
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
    const url = new URL(req.url);
    const role = url.searchParams.get('role');
    const code = url.pathname.split('/').pop();
    const pair = new WebSocketPair();
    const [client, ws] = [pair[0], pair[1]];
    ws.accept();

    if (role === 'host') {
      if (this.host) return this.refuse(ws, client, 4001, 'code taken');
      this.host = ws;
      log(code, 'host connected');
      this.locked = false;
      this.nextPeer = 1;
      ws.addEventListener('message', (e) => this.host === ws && this.fromHost(e.data, code));
      ws.addEventListener('close', (e) => {
        log(code, 'host socket closed', e.code);
        this.hostGone(ws);
      });
      ws.addEventListener('error', () => {
        log(code, 'host socket error');
        this.hostGone(ws);
      });
    } else {
      if (!this.host) return this.refuse(ws, client, 4004, 'no such room');
      if (this.locked) return this.refuse(ws, client, 4005, 'run already started');
      if (this.guests.size >= MAX_GUESTS) return this.refuse(ws, client, 4003, 'room is full');
      const peer = this.nextPeer++;
      this.guests.set(peer, ws);
      log(code, `guest ${peer} joined`);
      send(ws, { t: 'id', peer });
      send(this.host, { t: 'join', peer });
      // (a guest can be promoted to host when the host hands the game over: route by current role)
      ws.addEventListener('message', (e) => (this.host === ws ? this.fromHost(e.data, code) : this.fromGuest(peer, e.data, code)));
      const gone = (e?: Event) => {
        if (this.host === ws) {
          log(code, `host (was guest ${peer}) socket closed`, (e as CloseEvent | undefined)?.code ?? e?.type);
          return this.hostGone(ws);
        }
        if (this.guests.get(peer) !== ws) return;
        log(code, `guest ${peer} socket closed`, (e as CloseEvent | undefined)?.code ?? e?.type);
        this.guests.delete(peer);
        if (this.host) send(this.host, { t: 'leave', peer });
      };
      ws.addEventListener('close', gone);
      ws.addEventListener('error', gone);
    }
    return new Response(null, { status: 101, webSocket: client });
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
