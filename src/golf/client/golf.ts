import { BALL_DT, CLUBS, M2FT, M2YD, PUTT_RANGES, carryAt, moving, newBall, stepBall, type Ball, type Club } from '../ball';
import { buildCourse, BUNKER, CROOKBARK, heightAt, mulberry32, PATH, ROUGH, SURF, surfAt, vnoise, type Course, type Fan, type Tree } from '../course';
import { ADDRESS_RANGE, fmtPar, GET_UP, GolfGame, type Controls, type GolfEvent } from '../game';
import { DiscGame } from '../discgame';
import { DISCS } from '../disc';
import { SwingTracker } from '../swing';
import { Terrain } from './terrain';
import { GolfNet, type Fx, type PlayerState, type Remote } from './net';
import type { Chat } from '../../client/chat';
import { canShare, invite } from '../../client/invite';
import { ROOMS_URL } from '../../client/net';
import { GolfSound } from './sound';
import { drawHuman, tone } from '../../client/render/human';
import { cacheSprite, drawCached, pixelSprite, type CachedSprite } from '../../client/render/pixel';
import { emptyInput, type Human } from '../../shared/types';
import { OPERATORS } from '../../shared/operators';
import type { GunId } from '../../shared/guns';
import { typing } from '../../client/input';

/**
 * Golf on screen: the camera, drawing the course and everyone on it, your controls, the HUD.
 * The rules and physics live in ../game.ts and ../ball.ts.
 */

/** screen pixels per metre at zoom 1 (on a big screen) */
const PPM = 24;
/** the shooter's character art is drawn at about 31 pixels a metre */
const ART_PPM = 31;
/** how much height lifts things up the screen (the 3/4 view) */
const ZF = 0.8;

/** One clump of leaves in a canopy: where it sits (art pixels from the canopy's base), how lit, how high up (0..1, it sways more), and its own rustle. */
interface LeafClump {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0 back and shaded, 1 middle, 2 lit */
  layer: number;
  up: number;
  phase: number;
  rate: number;
}

/** the ball's pixels: o outline, w white, h highlight, s shade */
const BALL_ART = ['..ooo..', '.ohwwo.', 'ohhwwso', 'owwwwso', 'owwwsso', '.ossso.', '..ooo..'];

const outlineCache = new Map<string, string>();
/** The selective outline colour for a fill (the same as pixel.ts gives the people: 30% of it, tinted cool). */
function outlineOf(c: string): string {
  let o = outlineCache.get(c);
  if (!o) {
    const m = c.match(/[\d.]+/g);
    let r = 0;
    let g = 0;
    let b = 0;
    if (c[0] === '#') {
      const n = parseInt(c.slice(1, 7), 16);
      [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    } else if (m) [r, g, b] = m.map(Number);
    o = `rgb(${Math.round(r * 0.3 + 14)},${Math.round(g * 0.3 + 10)},${Math.round(b * 0.3 + 24)})`;
    outlineCache.set(c, o);
  }
  return o;
}

export interface GolfHost {
  /** back to the game picker */
  exit(): void;
  /** the operator whose face you wear */
  lead(): GunId;
  /** your name (for playing with friends) */
  name(): string;
  /** the chat box (shared with the shooter) */
  chat: Chat;
}

/** name colours by player number (the same as the shooter's) */
const PLAYER_COLORS = ['#4dabf7', '#69db7c', '#ffa94d', '#f783ac'];

type Listener = [EventTarget, string, EventListener, AddEventListenerOptions?];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const isTouch = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;

export class GolfClient {
  readonly course: Course;
  game: GolfGame;
  private terrain: Terrain;
  private overview: HTMLCanvasElement;
  private cam = { x: 0, y: 0, zoom: 1 };
  private userZoom = 1;
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private swing = new SwingTracker();
  private aimDrag: number | null = null;
  private stick: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  private swingTouch: number | null = null;
  /** fast-forward held (mouse or the on-screen button) while the ball's moving */
  private ffHeld = false;
  /** free roam: the swing being made is a practice swing (no ball) */
  private practice = false;
  /** seconds since a practice swing's impact, and how hard it was */
  private practiceT = 1;
  private practicePower = 1;
  /** spectators drawn with the shooter's character art (made on first sight) */
  private fanArt: (Human | undefined)[] = [];
  /** what each crowd is doing: mood and how long */
  private reacts = new Map<number, { mood: 'cheer' | 'clap' | 'aww' | 'boo'; t: number; dur: number }>();
  /** things the crowd throws at you after a bad hole, and the throws still to come */
  private junk: Junk[] = [];
  private throws: { fan: number; at: number; level: number; tx?: number; ty?: number }[] = [];
  /** a speech bubble over you ("Ow!") */
  private myBubble: { text: string; t: number } | null = null;
  /** grass and flowers, by 8 m cell (worked out the first time a cell is on screen) */
  private decor = new Map<number, Decor[]>();
  /** a gusty wind for the grass and trees: strength (0..1) and lean (-1..1, which way it pushes) */
  /** speech bubbles over spectators ("Ow!", a fist bump), and who's celebrating one */
  private bubbles: { text: string; i: number; t: number }[] = [];
  private bumped = new Map<number, number>();
  /** the full-course map is open */
  private mapOpen = false;
  /** the swing tips page is open */
  private tipsOpen = false;
  /** playing with friends (null: solo), why the last room ended, other golfers' art, when everyone holed out */
  private net: GolfNet | null = null;
  private netNotice = '';
  private otherArt = new Map<number, Human>();
  private doneSince = 0;
  /** speech bubbles over players who just chatted, by player id */
  private talk = new Map<number, { text: string; t: number }>();
  /** others' shots, flown here from their launch so they look smooth (by player id) */
  private ghosts = new Map<number, Ghost>();
  /** spectating: whose game the camera is on (null: yours); whether to watch others while you wait; you stepped away from watching this hole */
  private watch: number | null = null;
  private autoWatch = true;
  private watchDismissed = false;
  private watchHole = -1;
  /** the cart's front wheels (radians, for drawing) and how far its tyres have rolled */
  private cartSteer = 0;
  /** the zoom is on the move (more than a hair from where it's heading) */
  private zooming = false;
  private cartRoll = 0;
  private lastCartA = 0;
  /** the cart's body roll in turns, whether it's braking, its speed last frame, and its dust */
  private cartLean = 0;
  private cartBraking = false;
  private lastCartV = 0;
  private dust: { x: number; y: number; t: number; c: string; r: number }[] = [];
  /** leaves torn off by the wind: drifting down (z, metres up), then lying on the grass a moment */
  private leaves: { x: number; y: number; z: number; vx: number; vy: number; t: number; ph: number; c: string; down: number }[] = [];
  /** the trees on screen last frame (where leaves can blow from) */
  private visTrees: Tree[] = [];
  private listeners: Listener[] = [];
  private sound = new GolfSound();
  private man: Human;
  private trail: { x: number; y: number; z: number }[] = [];
  private follow = 0;
  private preview: { key: string; data: ReturnType<GolfGame['preview']> } | null = null;
  private paused = false;
  private card = false;
  private last = 0;
  private acc = 0;
  private birdT = 6;
  private vw = 0;
  private vh = 0;
  private base = PPM;
  // HUD
  private hud!: HTMLDivElement;
  private el: Record<string, HTMLElement> = {};
  private mini!: HTMLCanvasElement;
  private big!: HTMLCanvasElement;
  private traceCv!: HTMLCanvasElement;
  private shown: Record<string, string> = {};
  private bigT = 0;
  private fbT = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private ctx: CanvasRenderingContext2D,
    private host: GolfHost,
    /** disc golf instead of golf (its own wooded course, a bag of discs, baskets) */
    private discMode = false,
  ) {
    this.course = discMode ? buildCourse(CROOKBARK) : buildCourse();
    this.terrain = new Terrain(this.course);
    this.overview = Terrain.overview(this.course, 2);
    this.game = this.newGame();
    this.man = golferFor(host.lead());
    this.cam.x = this.game.player.x;
    this.cam.y = this.game.player.y;
  }

  // --- lifecycle ---------------------------------------------------------------------------

  start() {
    this.buildHud();
    // the chat box: what you type goes to the room; typing doesn't walk you about
    const chat = this.host.chat;
    chat.onSend = (text) => this.net?.say(text, this.host.name());
    chat.onOpen = () => this.keys.clear();
    const on = (t: EventTarget, type: string, fn: EventListener, o?: AddEventListenerOptions) => {
      t.addEventListener(type, fn, o);
      this.listeners.push([t, type, fn, o]);
    };
    on(window, 'keydown', (e) => this.onKey(e as KeyboardEvent, true));
    on(window, 'keyup', (e) => this.onKey(e as KeyboardEvent, false));
    on(window, 'blur', () => {
      this.keys.clear();
      this.swing.cancel();
      this.aimDrag = null;
    });
    on(this.canvas, 'mousedown', (e) => this.onMouseDown(e as MouseEvent));
    on(window, 'mousemove', (e) => this.onMouseMove(e as MouseEvent));
    on(window, 'mouseup', (e) => this.onMouseUp(e as MouseEvent));
    on(this.canvas, 'wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
    on(this.canvas, 'contextmenu', (e) => e.preventDefault());
    on(this.canvas, 'touchstart', (e) => this.onTouch(e as TouchEvent, 'start'), { passive: false });
    on(this.canvas, 'touchmove', (e) => this.onTouch(e as TouchEvent, 'move'), { passive: false });
    on(this.canvas, 'touchend', (e) => this.onTouch(e as TouchEvent, 'end'));
    on(this.canvas, 'touchcancel', (e) => this.onTouch(e as TouchEvent, 'end'));
    this.last = performance.now();
  }

  stop() {
    this.net?.close();
    this.net = null;
    this.host.chat.show(false, false);
    this.host.chat.clear();
    for (const [t, type, fn, o] of this.listeners) t.removeEventListener(type, fn, o);
    this.listeners = [];
    this.hud?.remove();
    this.sound.close();
  }

  private newGame(): GolfGame {
    const seed = (Date.now() & 0xffff) + 1;
    return this.discMode ? new DiscGame(this.course, seed) : new GolfGame(this.course, seed);
  }
  /** the game, when it's disc golf */
  private get dg(): DiscGame | null {
    return this.game instanceof DiscGame ? this.game : null;
  }
  /** what the round is called */
  private get title() {
    return this.discMode ? `${this.course.name} Disc Golf` : this.course.name;
  }

  private restart() {
    this.game = this.newGame();
    this.paused = false;
    this.card = false;
    this.trail = [];
    this.preview = null;
    this.junk = [];
    this.throws = [];
  }

  // --- input -------------------------------------------------------------------------------

  private onKey(e: KeyboardEvent, down: boolean) {
    if (typing(e)) return;
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    this.sound.unlock();
    if (down) {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    } else this.keys.delete(e.code);
  }

  private onMouseDown(e: MouseEvent) {
    this.sound.unlock();
    if (this.paused) return;
    const g = this.game;
    if (e.button === 0 && g.mode === 'follow') this.ffHeld = true;
    else if (e.button === 0 && g.mode === 'address') {
      this.practice = false;
      this.swing.start(e.clientX, e.clientY);
    } else if (e.button === 0 && g.mode === 'free' && !g.player.inCart && !this.practicing()) {
      // free roam: a practice swing with the club you're carrying
      this.practice = true;
      this.swing.start(e.clientX, e.clientY);
    }
    if (e.button === 2 && g.mode === 'address') this.aimDrag = e.clientX;
  }
  private onMouseMove(e: MouseEvent) {
    if (this.aimDrag !== null) {
      this.game.aimBy((e.clientX - this.aimDrag) * 0.003);
      this.aimDrag = e.clientX;
    }
    this.swingMove(e.clientX, e.clientY);
  }
  private onMouseUp(e: MouseEvent) {
    if (e.button === 0) this.ffHeld = false;
    if (e.button === 0 && this.swing.state !== 'idle') {
      this.swing.cancel();
      this.practice = false;
    }
    if (e.button === 2) this.aimDrag = null;
  }
  private swingMove(x: number, y: number) {
    const r = this.swing.move(x, y, performance.now());
    if (!r) return;
    if (!this.practice) return this.game.swing(r);
    // a practice swing: just the swing, and how it felt
    const c = CLUBS[this.game.lastClub];
    this.practiceT = 0;
    this.practicePower = Math.min(r.peak, 1.15);
    this.sound.whoosh(this.practicePower);
    this.game.practiceSwing(this.practicePower);
    const tempo = r.tempo < 0.12 ? 'Rushed' : r.tempo > 0.6 ? 'Too slow' : r.tempo >= 0.18 && r.tempo <= 0.42 ? 'Perfect tempo' : 'Good tempo';
    const shape = this.discMode
      ? Math.abs(r.err) < 0.18 ? ' · Clean' : r.err > 0 ? ' · Off to the right' : ' · Off to the left'
      : c.putter ? '' : Math.abs(r.err) < 0.18 ? ' · Straight' : r.err > 0 ? (r.err > 0.6 ? ' · Big slice' : ' · Fade') : r.err < -0.6 ? ' · Big hook' : ' · Draw';
    this.el.fb.textContent = `Practice ${this.discMode ? 'throw' : `swing (${c.name})`}\n${Math.round(this.practicePower * 100)}% · ${tempo} (${r.tempo.toFixed(2)}s)${r.peak > 1 ? (this.discMode ? ' · Over the top!' : ' · Overswing!') : ''}${shape}`;
    this.el.fb.style.opacity = '1';
    this.fbT = 2.5;
  }
  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const g = this.game;
    if (g.mode === 'address') {
      const d = e.deltaY > 0 ? 1 : -1;
      if (g.currentClub.putter) g.changePutt(-d);
      else g.changeClub(d);
    } else this.userZoom = Math.min(2.2, Math.max(0.35, this.userZoom * Math.exp(-e.deltaY * 0.0012)));
  }
  private onTouch(e: TouchEvent, phase: 'start' | 'move' | 'end') {
    this.sound.unlock();
    if (this.paused) return;
    e.preventDefault();
    const g = this.game;
    for (const t of Array.from(e.changedTouches)) {
      if (phase === 'start') {
        if (g.mode === 'address' && this.swingTouch === null) {
          this.swingTouch = t.identifier;
          this.swing.start(t.clientX, t.clientY);
        } else if (g.mode === 'free' && !this.stick) this.stick = { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY };
      } else if (phase === 'move') {
        if (t.identifier === this.swingTouch) this.swingMove(t.clientX, t.clientY);
        if (this.stick && t.identifier === this.stick.id) {
          this.stick.x = t.clientX;
          this.stick.y = t.clientY;
        }
      } else {
        if (t.identifier === this.swingTouch) {
          this.swingTouch = null;
          if (this.swing.state !== 'idle') this.swing.cancel();
        }
        if (this.stick && t.identifier === this.stick.id) this.stick = null;
      }
    }
  }

  private take(code: string) {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  private controls(): Controls {
    // (stand still for a practice swing, or while watching someone)
    if (this.practicing() || this.watch !== null) return { moveX: 0, moveY: 0, run: false };
    const k = this.keys;
    let mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let my = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    let run = k.has('ShiftLeft') || k.has('ShiftRight');
    let stick = false;
    if (this.stick) {
      const dx = (this.stick.x - this.stick.x0) / 60;
      const dy = (this.stick.y - this.stick.y0) / 60;
      const l = Math.hypot(dx, dy);
      if (l > 0.15) {
        mx = dx / Math.max(1, l);
        my = dy / Math.max(1, l);
        run = l > 1.4;
        stick = true;
      }
    }
    return { moveX: mx, moveY: my, run, stick };
  }

  /** Key presses that do things (once per press). */
  private actions(dt: number) {
    const g = this.game;
    // in a room, Enter opens the chat (except while the ball's moving: then it skips the shot)
    if (this.net && !this.paused && g.mode !== 'follow' && !this.host.chat.isOpen && this.take('Enter')) this.host.chat.open();
    if (this.take('Escape')) {
      if (this.tipsOpen) this.tipsOpen = false;
      else if (this.mapOpen) this.mapOpen = false;
      else if (g.mode === 'address' && !this.paused) g.exitAddress();
      else this.paused = !this.paused;
    }
    if (this.take('Tab')) this.card = !this.card;
    if (this.take('KeyC')) this.cycleWatch();
    if (this.watch !== null) {
      const back = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyF', 'Escape', 'KeyE', 'KeyT'].some((k) => this.pressed.has(k));
      if (back) {
        this.stopWatching();
        this.pressed.clear();
        return;
      }
    }
    if (this.take('KeyN')) this.sound.on = !this.sound.on;
    if (this.take('KeyM')) this.mapOpen = !this.mapOpen;
    if (this.take('KeyH')) this.tipsOpen = !this.tipsOpen;
    if (this.paused) return;
    if (g.mode === 'free') {
      if (g.player.inCart && this.take('Space')) this.horn();
      if (this.take('KeyF') || this.take('Space')) {
        if (g.player.inCart) g.leaveCart();
        else g.enterAddress();
      }
      if (this.take('KeyE')) {
        if (g.player.inCart) g.leaveCart();
        else if (!g.enterCart()) g.greet();
      }
      if (this.take('KeyT')) g.goToBall();
    } else if (g.mode === 'address') {
      if (this.take('KeyF') || this.take('Space')) g.exitAddress();
      if (this.take('KeyE')) g.changeClub(1);
      if (this.take('KeyQ')) g.changeClub(-1);
      if (this.take('KeyR')) this.dg?.toggleForehand();
      if (g.currentClub.putter) {
        if (this.take('KeyW') || this.take('ArrowUp')) g.changePutt(1);
        if (this.take('KeyS') || this.take('ArrowDown')) g.changePutt(-1);
      } else {
        // spin: W toward topspin, S toward backspin
        if (this.take('KeyW') || this.take('ArrowUp')) g.changeSpin(0.25);
        if (this.take('KeyS') || this.take('ArrowDown')) g.changeSpin(-0.25);
      }
      if (this.swing.state === 'idle') {
        const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 0.2 : 1;
        const turn = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
        if (turn) g.aimBy(turn * 0.7 * fine * dt);
      }
    } else if (g.mode === 'follow') {
      // skip to where it ends up
      if (this.take('Enter') || this.take('KeyK')) g.skipShot();
    } else if (g.mode === 'final') {
      if (this.take('Enter')) this.restart();
    }
    this.pressed.clear();
  }

  // --- the frame ---------------------------------------------------------------------------

  frame(now: number, vw: number, vh: number) {
    this.vw = vw;
    this.vh = vh;
    this.base = PPM * Math.min(1, Math.max(0.55, Math.min(vw, vh) / 720));
    this.swing.scale = Math.min(280, Math.max(150, vh * 0.26));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.actions(dt);
    const g = this.game;
    if (!this.paused) {
      // hold Space (or the mouse, or ⏩) while the ball's moving to speed it up
      const ff = g.mode === 'follow' && (this.keys.has('Space') || this.ffHeld) ? 5 : 1;
      this.acc += dt * ff;
      const ctl = this.controls();
      while (this.acc >= 1 / 60) {
        this.acc -= 1 / 60;
        g.step(1 / 60, ctl);
      }
      this.handleEvents();
      if (g.mode === 'follow') {
        this.follow += dt;
        const b = g.ball;
        if (b.mode === 'flight' || this.trail.length) this.trail.push({ x: b.x, y: b.y, z: b.z });
        if (this.trail.length > 90) this.trail.shift();
      } else {
        this.follow = 0;
        if (g.mode !== 'result') this.trail = [];
      }
      this.practiceT = Math.min(2, this.practiceT + dt);
      // the cart's wheels: turn toward how fast it's turning, roll with its speed
      const turn = dt > 0 ? Math.atan2(Math.sin(g.cart.a - this.lastCartA), Math.cos(g.cart.a - this.lastCartA)) / dt : 0;
      this.lastCartA = g.cart.a;
      this.cartSteer += (Math.max(-0.5, Math.min(0.5, turn * 0.35)) - this.cartSteer) * Math.min(1, dt * 10);
      this.cartRoll += g.cart.v * dt;
      // leans out of a turn (more the faster); brake lights when it's slowing hard
      const wantLean = Math.max(-0.12, Math.min(0.12, -turn * g.cart.v * 0.012));
      this.cartLean += (wantLean - this.cartLean) * Math.min(1, dt * 6);
      const slowing = Math.abs(this.lastCartV) - Math.abs(g.cart.v);
      this.cartBraking = g.player.inCart && Math.abs(g.cart.v) > 0.3 && slowing > 4 * dt;
      this.lastCartV = g.cart.v;
      this.cartDust(dt);
      this.sound.motor(g.player.inCart && g.mode === 'free' ? Math.abs(g.cart.v) : 0);
      if (!this.practicing()) this.practice = this.swing.state !== 'idle' && this.practice;
      for (const [k, r] of this.reacts) if ((r.t += dt) > r.dur + 0.6) this.reacts.delete(k);
      this.stepJunk(dt);
      this.stepLeaves(dt);
      this.stepGhosts(dt);
      for (const [id, b] of this.talk) if ((b.t += dt) > 5) this.talk.delete(id);
      this.autoSpectate();
      for (const b of this.bubbles) b.t += dt;
      this.bubbles = this.bubbles.filter((b) => b.t < 1.8);
      if (this.bubbles.length > 24) this.bubbles.splice(0, this.bubbles.length - 24);
      for (const [i, t] of this.bumped) if (t + dt > 1.3) this.bumped.delete(i);
      else this.bumped.set(i, t + dt);
      this.birdT -= dt;
      if (this.birdT < 0) {
        this.birdT = 7 + Math.random() * 14;
        if (g.mode === 'free') this.sound.bird();
      }
    }
    this.netFrame(now);
    // the chat feed while you're in a room
    this.host.chat.show(!!this.net, false);
    this.host.chat.update();
    this.updateCamera(dt);
    this.render();
    this.updateHud(dt);
  }

  private handleEvents() {
    const g = this.game;
    for (const e of g.events) {
      // things everyone in the room should see
      if (this.net) {
        if (e.type === 'bonk' && !e.remote) this.net.fx({ t: 'knock', i: e.i, vx: e.vx, vy: e.vy, how: e.how });
        else if (e.type === 'launch')
          this.net.fx({ t: 'shot', hole: g.hole, club: e.club, power: e.power, tempo: e.tempo, err: e.err, wind: g.wind, tee: e.tee, b: e.b, roll: e.roll });
        else if (e.type === 'crowd') this.net.fx({ t: 'crowd', mood: e.mood, hole: e.hole, group: e.group, x: e.x, y: e.y, radius: e.radius, dur: e.dur, level: e.level });
      }
      if (e.type === 'hit') this.discMode ? this.sound.whoosh(e.power) : this.sound.hit(e.club, e.power);
      else if (e.type === 'cup') this.discMode ? this.sound.chains(true) : this.sound.cup();
      else if (e.type === 'chains') this.sound.chains(false, e.clang);
      else if (e.type === 'splash') this.sound.splash();
      else if (e.type === 'tree') this.sound.thud();
      else if (e.type === 'land') this.sound.thud(true);
      else if (e.type === 'big') {
        this.el.big.innerHTML = `${esc(e.text)}${e.sub ? `<small>${esc(e.sub)}</small>` : ''}`;
        this.el.big.classList.add('show');
        this.bigT = e.dur;
      } else if (e.type === 'feedback') {
        this.el.fb.textContent = e.text;
        this.el.fb.style.opacity = '1';
        this.fbT = e.dur;
      } else if (e.type === 'hole') this.preview = null;
      else if (e.type === 'crowd') this.crowdReacts(e);
      else if (e.type === 'fore') this.sound.thud();
      else if (e.type === 'bonk') {
        this.sound.thud();
        const lines = e.how === 'cart' ? ['Ow!', 'Hey!', 'Watch it!', 'My leg!', 'Oof!'] : e.how === 'club' ? ['Ow!', 'Hey!', 'Ouch!', 'Bonk!'] : ['Ow!', 'FORE?!', 'Ouch!'];
        this.bubbles.push({ text: lines[Math.floor(Math.random() * lines.length)], i: e.i, t: 0 });
      } else if (e.type === 'bump') {
        this.sound.thud(true);
        this.bumped.set(e.i, 0);
        this.bubbles.push({ text: ['Nice!', 'Yeah!', 'Go get em!', 'Good luck!'][Math.floor(Math.random() * 4)], i: e.i, t: 0 });
      }
    }
    g.events = [];
  }

  private previewData() {
    const g = this.game;
    const key = g.previewKey();
    if (!this.preview || this.preview.key !== key) this.preview = { key, data: g.preview() };
    return this.preview.data;
  }

  private updateCamera(dt: number) {
    const g = this.game;
    const p = g.player;
    let tx = p.x;
    let ty = p.y;
    let tz = 1 * this.userZoom;
    const fit = (d: number, f = 0.8) => Math.min(this.vw * f, this.vh * f) / (Math.max(d, 1) * this.base);
    const watched = this.watched();
    if (watched) {
      // spectating: their swing up close, then ride their ball, otherwise follow them about
      const gh = this.ghosts.get(watched.r.id);
      const s = watched.r.s;
      if (gh && !gh.done) {
        tx = gh.b.x;
        ty = gh.b.y;
        const sp = Math.hypot(gh.b.vx, gh.b.vy);
        tz = gh.club.putter ? 0.95 : gh.b.mode === 'flight' ? 0.42 : Math.min(0.9, 0.42 + Math.max(0, 1 - sp / 12) * 0.48);
      } else if (s.sw) {
        tx = s.sw[1] + Math.cos(s.sw[3]) * 6;
        ty = s.sw[2] + Math.sin(s.sw[3]) * 6 - 0.8;
        tz = 0.9;
      } else {
        tx = watched.x;
        ty = watched.y;
        tz = s.ic ? 0.6 : 0.85;
      }
    } else if (g.mode === 'free' && p.inCart) {
      tx = g.cart.x + Math.cos(g.cart.a) * g.cart.v * 1.4;
      ty = g.cart.y + Math.sin(g.cart.a) * g.cart.v * 1.4;
      tz = (0.62 - Math.min(0.2, Math.abs(g.cart.v) * 0.012)) * this.userZoom;
    } else if (g.mode === 'address') {
      const pv = this.previewData();
      const d = Math.hypot(pv.end.x - g.ball.x, pv.end.y - g.ball.y);
      if (this.keys.has('KeyV')) {
        // look at where it'll land
        tx = pv.end.x;
        ty = pv.end.y;
        tz = Math.min(1, Math.max(0.3, fit(d * 0.5)));
      } else {
        // you and your swing up close, leaning toward the target, but never so far that you leave
        // the middle of the screen (it's tighter up and down: the screen is shorter, and you're tall)
        tz = Math.min(1.05, Math.max(0.8, fit(d)));
        const cx = Math.abs(Math.cos(g.aim));
        const cy = Math.abs(Math.sin(g.aim));
        const room = Math.min(cx > 0.01 ? (this.vw * 0.28) / cx : Infinity, cy > 0.01 ? (this.vh * 0.2) / cy : Infinity);
        const lean = Math.min(d * 0.5, room / (tz * this.base));
        tx = g.ball.x + Math.cos(g.aim) * lean;
        // (aim at the golfer's middle, not their feet)
        ty = g.ball.y + Math.sin(g.aim) * lean - 0.8;
      }
    } else if (g.mode === 'follow' || g.mode === 'result') {
      const b = g.ball;
      tx = b.x;
      ty = b.y;
      const sp = Math.hypot(b.vx, b.vy);
      const putt = g.shot?.club.putter;
      tz = putt ? 0.95 : b.mode === 'flight' ? 0.42 : Math.min(0.9, 0.42 + Math.max(0, 1 - sp / 12) * 0.48);
    } else if (g.mode === 'holed') {
      tx = g.pin.x;
      ty = g.pin.y;
      tz = 0.9;
    }
    const k = Math.min(1, dt * (g.mode === 'follow' ? 4 : 3));
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
    this.cam.zoom += (tz - this.cam.zoom) * Math.min(1, dt * 2.5);
    // (settled once it's within 0.3% of the target; snap the last bit so it really stops)
    this.zooming = Math.abs(tz - this.cam.zoom) > this.cam.zoom * 0.003;
    if (!this.zooming) this.cam.zoom = tz;
  }

  // --- drawing -----------------------------------------------------------------------------

  private get S() {
    return this.base * this.cam.zoom;
  }
  private sx(x: number) {
    return (x - this.cam.x) * this.S + this.vw / 2;
  }
  private sy(y: number, lift = 0) {
    return (y - this.cam.y) * this.S + this.vh / 2 - lift * this.S * ZF;
  }

  private render() {
    const ctx = this.ctx;
    const g = this.game;
    const c = this.course;
    const S = this.S;
    ctx.save();
    // (rough-coloured underneath, so any hairline between tiles doesn't show)
    ctx.fillStyle = '#548f3e';
    ctx.fillRect(0, 0, this.vw, this.vh);
    this.terrain.draw(ctx, { ...this.cam, zoom: this.cam.zoom }, this.base, this.vw, this.vh, this.zooming);
    const x0 = this.cam.x - this.vw / 2 / S - 15;
    const x1 = this.cam.x + this.vw / 2 / S + 15;
    const y0 = this.cam.y - this.vh / 2 / S - 4;
    const y1 = this.cam.y + this.vh / 2 / S + 16;
    const inView = (x: number, y: number) => x > x0 && x < x1 && y > y0 && y < y1;

    // things on the ground: tee markers, the cup, out-of-bounds stakes, the aim line
    const h = g.holeInfo();
    if (this.discMode) {
      // every hole's tee pad (they sit out on the fairways, where you'll walk past them)
      for (let i = 0; i < c.holes.length; i++) {
        const t = g.holeInfo(i);
        if (inView(t.tee.x, t.tee.y)) this.teePad(t.tee.x, t.tee.y, t.tdx, t.tdy, t.num);
      }
    } else {
      for (const side of [-1, 1]) {
        const mx = h.tee.x - h.tdy * 3.2 * side;
        const my = h.tee.y + h.tdx * 3.2 * side;
        if (inView(mx, my)) this.dot(mx, my, Math.max(2, 0.18 * S), '#f4f4f0', '#2a2a2a');
      }
      this.cup(g.pin.x, g.pin.y);
    }
    this.stakes(inView);
    this.grass(x0, y0, x1, y1);
    this.ropes(inView);
    for (const j of this.junk) if (j.landed && inView(j.x, j.y)) this.drawJunk(j, true);
    for (const l of this.leaves) if (l.z <= 0) this.drawLeaf(l);
    for (const d of this.dust) {
      ctx.globalAlpha = Math.max(0, 0.6 * (1 - d.t / 0.9));
      ctx.fillStyle = d.c;
      const rad = (d.r + d.t * 0.6) * S;
      ctx.fillRect(this.sx(d.x) - rad, this.sy(d.y, d.t * 0.5) - rad, rad * 2, rad * 2);
    }
    ctx.globalAlpha = 1;
    if (g.mode === 'address') this.aimLine();

    // shadows
    const trees: Tree[] = [];
    for (const t of c.trees) if (inView(t.x, t.y)) trees.push(t);
    this.visTrees = trees;
    // blocky shadows, cast down and to the right (the light's from the upper left)
    ctx.fillStyle = 'rgba(0,0,0,0.1)';
    for (const t of trees) {
      const w = t.r * 1.5 * S;
      const h = t.r * 0.6 * S;
      ctx.fillRect(this.sx(t.x + t.r * 0.35) - w / 2, this.sy(t.y + 0.2) - h / 2, w, h);
    }
    // the ball's shadow (on the ground under it)
    const b = g.ball;
    const bg = heightAt(c, b.x, b.y);
    const lift = Math.max(0, b.z - bg);
    if (b.mode !== 'holed' && g.mode !== 'holed') {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(this.sx(b.x), this.sy(b.y), Math.max(1.5, 0.05 * S) * (1 + lift * 0.02), Math.max(1, 0.035 * S), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // everything standing, back to front
    type Item = { y: number; draw: () => void };
    const items: Item[] = [];
    const p = g.player;
    const fadeNear = (t: Tree) => {
      // a tree in front of you (or your ball) goes see-through
      for (const q of [p, b]) if (t.y > q.y && t.y - q.y < t.h * 0.75 && Math.abs(t.x - q.x) < t.r + 0.6) return true;
      return false;
    };
    for (const t of trees) items.push({ y: t.y, draw: () => this.tree(t, fadeNear(t)) });
    if (S > 3)
      c.fans.forEach((f, i) => {
        if (!inView(f.x, f.y)) return;
        const at = g.knocked.has(i) || g.aside.has(i) ? g.fanPos(i) : f;
        items.push({ y: at.y, draw: () => this.fan(f, i) });
      });
    if (!p.inCart) items.push({ y: p.y, draw: () => this.golfer() });
    if (inView(g.cart.x, g.cart.y))
      items.push({ y: g.cart.y, draw: () => this.cart(g.cart, g.player.inCart ? this.man.colors : null, this.cartSteer, this.cartRoll, { mine: true, lean: this.cartLean, brake: this.cartBraking, stripe: this.net ? PLAYER_COLORS[this.net.role === 'host' ? 0 : Math.min(3, this.net.me) % 4] : undefined }) });
    this.otherItems(items, inView);
    if (inView(g.pin.x, g.pin.y)) items.push({ y: g.pin.y + 0.01, draw: () => (this.discMode ? this.basket() : this.flag()) });
    const ch = c.clubhouse;
    if (inView(ch.x, ch.y)) items.push({ y: ch.y + ch.h / 2, draw: () => this.clubhouse() });
    const ballUp = lift > 0.4;
    if (!ballUp && g.mode !== 'holed' && b.mode !== 'holed') items.push({ y: b.y, draw: () => this.lie(b.x, b.y, 0) });
    items.sort((a, z) => a.y - z.y);
    for (const it of items) it.draw();

    // the ball in the air, and its trail
    if (this.trail.length > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(1, 0.05 * S);
      ctx.beginPath();
      this.trail.forEach((q, i) => {
        const X = this.sx(q.x);
        const Y = this.sy(q.y, q.z - heightAt(c, q.x, q.y));
        if (i) ctx.lineTo(X, Y);
        else ctx.moveTo(X, Y);
      });
      ctx.stroke();
    }
    if (ballUp) this.lie(b.x, b.y, lift);
    for (const j of this.junk) if (!j.landed) this.drawJunk(j, false);
    for (const l of this.leaves) if (l.z > 0) this.drawLeaf(l);
    this.speech();
    this.pointer();
    ctx.restore();
  }

  private dot(x: number, y: number, r: number, fill: string, stroke?: string) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(this.sx(x), this.sy(y), r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private cup(x: number, y: number) {
    const ctx = this.ctx;
    const r = Math.max(2.5, 0.12 * this.S);
    ctx.fillStyle = '#1b2414';
    ctx.beginPath();
    ctx.ellipse(this.sx(x), this.sy(y), r, r * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private stakes(inView: (x: number, y: number) => boolean) {
    const c = this.course;
    const m = c.margin;
    const S = this.S;
    if (S < 4) return;
    const ctx = this.ctx;
    ctx.lineWidth = Math.max(1.5, 0.08 * S);
    for (let a = 0; a < (c.w + c.h) * 2; a += 12) {
      let x: number;
      let y: number;
      const W = c.w - 2 * m;
      const H = c.h - 2 * m;
      if (a < W) [x, y] = [m + a, m];
      else if (a < W + H) [x, y] = [c.w - m, m + a - W];
      else if (a < 2 * W + H) [x, y] = [c.w - m - (a - W - H), c.h - m];
      else if (a < 2 * W + 2 * H) [x, y] = [m, c.h - m - (a - 2 * W - H)];
      else break;
      if (!inView(x, y)) continue;
      ctx.strokeStyle = '#f2f2f2';
      ctx.beginPath();
      ctx.moveTo(this.sx(x), this.sy(y));
      ctx.lineTo(this.sx(x), this.sy(y, 0.9));
      ctx.stroke();
    }
  }

  private aimLine() {
    const g = this.game;
    const c = this.course;
    const ctx = this.ctx;
    const S = this.S;
    const pv = this.previewData();
    const putt = !this.discMode && g.currentClub.putter;
    ctx.save();
    ctx.setLineDash(putt ? [Math.max(2, 0.08 * S), Math.max(2, 0.06 * S)] : [Math.max(4, 0.9 * S), Math.max(3, 0.5 * S)]);
    ctx.lineWidth = Math.max(1.5, (putt ? 0.05 : 0.12) * S);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    pv.pts.forEach((q, i) => {
      const X = this.sx(q.x);
      const Y = this.sy(q.y, putt ? 0 : q.z - heightAt(c, q.x, q.y));
      if (i) ctx.lineTo(X, Y);
      else ctx.moveTo(this.sx(g.ball.x), this.sy(g.ball.y));
    });
    ctx.stroke();
    ctx.setLineDash([]);
    // where it lands
    const carry = Math.hypot(pv.end.x - g.ball.x, pv.end.y - g.ball.y);
    const rr = putt ? 0.15 : pv.mode === 'holed' ? 0.4 : Math.min(4.5, Math.max(0.8, carry * 0.022));
    ctx.strokeStyle = pv.mode === 'water' ? '#5ab4ff' : pv.mode === 'ob' ? '#ff6b6b' : pv.mode === 'holed' ? '#69db7c' : '#f4d03f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(this.sx(pv.end.x), this.sy(pv.end.y), rr * S, rr * S * 0.75, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draw something the pixel-art way (see pixel.ts). `draw` is one of the usual drawing methods,
   * which work in screen space from the camera; while it runs, the camera is pointed at a small
   * buffer, centred on (wx, wy) and at the characters' art scale (ART_PPM pixels a metre), so the
   * thing comes out at the same pixel size as the people. The finished sprite is then scaled to
   * the real camera. `cache`: keep the sprite and reuse it (for things that never change).
   */
  private pixelArt(wx: number, wy: number, bw: number, bh: number, draw: () => void, cache?: { get: () => CachedSprite | undefined; set: (s: CachedSprite) => void }, alpha = 1) {
    const ctx = this.ctx;
    const k = this.S / ART_PPM;
    const X = this.sx(wx);
    const Y = this.sy(wy);
    const paint = (b: CanvasRenderingContext2D) => {
      const saved = { ctx: this.ctx, base: this.base, cam: this.cam, vw: this.vw, vh: this.vh };
      this.ctx = b;
      this.base = ART_PPM;
      this.cam = { x: wx, y: wy, zoom: 1 };
      this.vw = bw;
      this.vh = bh;
      try {
        draw();
      } finally {
        Object.assign(this, saved);
      }
    };
    ctx.save();
    ctx.translate(X, Y);
    ctx.scale(k, k);
    if (cache) {
      let spr = cache.get();
      if (!spr) {
        spr = cacheSprite(bw, bh, paint, { canvas: true, keepSoft: true });
        cache.set(spr);
      }
      drawCached(ctx, spr, -bw / 2, -bh / 2, alpha);
    } else pixelSprite(ctx, -bw / 2, -bh / 2, bw, bh, paint, { canvas: true, keepSoft: true, alpha });
    ctx.restore();
  }

  /**
   * The clumps of leaves a canopy is built from, laid out once per tree from its position (so each
   * tree has its own shape, the same every time): darker ones at the back and bottom, lit ones
   * toward the top. A pine's four tiers are its "clumps", for the way they rustle.
   */
  private leafClumps(t: Tree): LeafClump[] {
    let cs = this.clumpCache.get(t);
    if (cs) return cs;
    const rnd = mulberry32(Math.round(t.x * 131 + t.y * 977));
    cs = [];
    if (t.pine) {
      for (let i = 0; i < 4; i++) cs.push({ x: 0, y: 0, w: 0, h: 0, layer: 0, up: 0.25 + i * 0.25, phase: rnd() * 6.28, rate: 0.8 + rnd() * 0.5 });
    } else {
      // three rings of clumps round the canopy's middle (about 60 wide and 56 tall, art pixels)
      const ring = (n: number, rx: number, ry: number, cy: number, size: number, layer: number) => {
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + rnd() * 0.6;
          const w = Math.round(size * (0.8 + rnd() * 0.5));
          const h = Math.round(w * (0.7 + rnd() * 0.2));
          const x = Math.round(Math.cos(a) * rx - w / 2);
          const y = Math.round(cy + Math.sin(a) * ry - h / 2);
          cs!.push({ x, y, w, h, layer, up: Math.max(0, Math.min(1, (-y - 8) / 52)), phase: rnd() * 6.28, rate: 0.8 + rnd() * 0.6 });
        }
      };
      ring(9, 25, 19, -32, 16, 0);
      ring(7, 16, 13, -38, 15, 1);
      ring(4, 8, 7, -44, 13, 2);
      cs.push({ x: -7, y: -60, w: 15, h: 10, layer: 2, up: 1, phase: rnd() * 6.28, rate: 1 });
    }
    this.clumpCache.set(t, cs);
    return cs;
  }
  private clumpCache = new WeakMap<Tree, LeafClump[]>();

  /** Trees in the shooter's style: blocky two-tone canopies on a little trunk box, sized to the tree. */
  private tree(t: Tree, fade: boolean) {
    const ctx = this.ctx;
    const S = this.S;
    // (exact positions, like everything else: rounding would make trees hop a pixel while zooming)
    const X = this.sx(t.x);
    const Y = this.sy(t.y);
    if (fade) ctx.globalAlpha = 0.35;
    // a little colour variety from tree to tree
    const v = 0.9 + t.tint * 0.2;
    const col = (r: number, g: number, b: number) => `rgb(${Math.round(r * v)},${Math.round(g * v)},${Math.round(b * v)})`;
    if (S < 4) {
      // far away: one block
      ctx.fillStyle = t.pine ? col(40, 104, 52) : col(52, 128, 44);
      const w = t.r * 2 * S;
      ctx.fillRect(X - w / 2, Y - t.h * 0.85 * S * ZF, w, t.h * 0.6 * S * ZF);
      ctx.globalAlpha = 1;
      return;
    }
    // the shooter's canopy art is about 31 px a metre and 1 m across the middle: scale it to this tree
    const k = (S / ART_PPM) * (t.r / (t.pine ? 0.87 : 0.97));
    ctx.save();
    ctx.translate(X, Y);
    ctx.scale(k, k);
    // Pixel-art finish without a buffer (a tree is big in art pixels, and they all sway): the
    // blocks are collected, then drawn twice: each grown by a pixel in a dark shade of its own
    // colour, then all of them on top. What's left of the first pass is an outline round the
    // silhouette, the same selective outline the people get.
    const blocks: [number, number, number, number, string][] = [];
    const B = (x: number, y: number, w: number, h: number, c: string) => blocks.push([x, y, w, h, c]);
    // trunk box
    const th = t.pine ? 12 : 16;
    ctx.fillStyle = 'rgba(0,0,0,.14)';
    ctx.fillRect(-2, -3, 10, 6);
    // The trunk runs on up behind the leaves (drawn first, so the canopy covers its top): however
    // the canopy rocks, there's never a gap between them. A little root flare at the foot.
    const up = t.pine ? 14 : 30;
    B(-5, -th - up, 10, th + up, '#4f361f');
    B(-5, -th - up, 3, th + up, '#3f2b18');
    B(-7, -3, 14, 3, '#4f361f');
    B(-7, -3, 4, 3, '#3f2b18');
    const base = -th;
    // The wind. The whole canopy leans and rocks with `sw` (the top more than the bottom), and on
    // top of that every clump of leaves rustles on its own: a quick flutter, each out of step with
    // its neighbours, stronger in a stronger wind. The highlights flicker as leaves flip over.
    const sw = this.sway(t.x, t.y) * 2.2;
    const g = this.game;
    const wind = Math.min(1, Math.hypot(g.wind.x, g.wind.y) / 6.5);
    const time = g.time;
    const clumps = this.leafClumps(t);
    const rustle = (c: LeafClump) => {
      const a = (0.15 + 0.75 * wind) * (0.4 + c.up);
      return {
        dx: Math.round(sw * (0.3 + 0.75 * c.up) + Math.sin(time * (1.4 + 1.2 * wind) * c.rate + c.phase) * a),
        dy: Math.round(Math.sin(time * (1.1 + 0.9 * wind) * c.rate + c.phase * 1.7) * a * 0.3),
      };
    };
    /** a clump: a block with its corners knocked off, so the canopy's edge reads as leaves */
    const clump = (x: number, y: number, w: number, h: number, col: string) => {
      B(x + 1, y, w - 2, h, col);
      B(x, y + 1, w, h - 2, col);
    };
    if (t.pine) {
      const c = [col(47, 122, 58), col(35, 95, 44)];
      for (let i = 0; i < 4; i++) {
        const w = 54 - i * 12;
        const y = base - 6 - i * 14;
        const cl = clumps[i];
        const r = rustle(cl);
        const x0 = r.dx - w / 2;
        const y0 = y + r.dy;
        const col0 = c[i % 2];
        // a stepped tier, narrower toward its top, with boughs drooping at the tips
        B(x0, y0 - 6, w, 8, col0);
        B(x0 + 4, y0 - 10, w - 8, 4, col0);
        B(x0 + 9, y0 - 13, w - 18, 3, col0);
        const tip = Math.round(Math.sin(time * (1.6 + 1.2 * wind) + cl.phase) * (0.3 + 0.6 * wind));
        B(x0 - 2, y0 + 1 + Math.max(0, tip), 4, 2, col0);
        B(x0 + w - 2, y0 + 1 + Math.max(0, -tip), 4, 2, col0);
        B(x0, y0, w, 2, tone(col0, 0.78)); // the tier's underside, in its own shade
        B(x0 + 1, y0 - 6, Math.round(w * 0.35), 2, tone(col0, 1.15)); // light on the top-left of each step
        B(x0 + 5, y0 - 10, Math.round((w - 8) * 0.3), 1, tone(col0, 1.15));
        if (wind > 0.25 && Math.sin(time * 2.2 * cl.rate + cl.phase * 3) > 0.75) B(x0 + Math.round(w * 0.55), y0 - 5, 3, 1, tone(col0, 1.25));
      }
    } else {
      const dark = col(47, 115, 38);
      const mid = col(55, 129, 44);
      const lit = col(63, 143, 51);
      const lo = Math.round(sw * 0.5);
      // the canopy's core, a little inside the clumps so their edges make the outline
      B(-25 + lo, base - 52, 50, 40, dark);
      B(-26 + lo, base - 14, 52, 4, tone(dark, 0.8)); // shade under the canopy
      const shades = [dark, mid, lit];
      for (const cl of clumps) {
        const r = rustle(cl);
        const x = cl.x + r.dx;
        const y = base + cl.y + r.dy;
        const c0 = shades[cl.layer];
        clump(x, y, cl.w, cl.h, c0);
        if (cl.layer === 2) {
          // the sunny top of the clump; in the wind, leaves flip and it flickers
          const flip = wind > 0.15 && Math.sin(time * (1.8 + 1.4 * wind) * cl.rate + cl.phase * 2.3) < -0.8 + wind * 0.15;
          if (!flip) B(x + 2, y + 1, Math.max(2, cl.w - 5), 2, tone(lit, 1.18));
        } else if (cl.layer === 0) B(x + 1, y + cl.h - 2, cl.w - 2, 1, tone(dark, 0.86));
      }
    }
    // (see-through, the outline would show through the blocks: faded trees go without)
    if (!fade)
      for (const [x, y, w, h, c] of blocks) {
        ctx.fillStyle = outlineOf(c);
        ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      }
    for (const [x, y, w, h, c] of blocks) {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  /** Your swing right now (club, the ball it's at, aim, how far round), or null when not swinging. */
  private mySwing(): [number, number, number, number, number] | null {
    const g = this.game;
    const p = g.player;
    if (g.mode === 'address' || g.mode === 'follow' || g.mode === 'result') {
      // a real shot: the club sits behind the ball (where it was struck: it doesn't chase the ball)
      const c = g.shot && g.mode !== 'address' ? g.shot.club : g.currentClub;
      const th = g.mode === 'address' ? this.swing.b * (c.putter ? 0.5 : 2.4) : this.followTheta(c, g.mode === 'result' ? 1 : this.follow, g.shot?.power ?? 1);
      const at = g.mode === 'address' ? g.ball : g.from;
      return [CLUBS.indexOf(c), at.x, at.y, g.aim, th];
    }
    if (this.practicing()) {
      // a practice swing at an imaginary ball in front of you
      const c = CLUBS[g.lastClub];
      const far = c.putter ? 0.55 : 0.75;
      const th = this.swing.state !== 'idle' ? this.swing.b * (c.putter ? 0.5 : 2.4) : this.followTheta(c, this.practiceT, this.practicePower);
      return [g.lastClub, p.x + Math.cos(p.face) * far, p.y + Math.sin(p.face) * far, p.face - Math.PI / 2, th];
    }
    return null;
  }

  private golfer() {
    const g = this.game;
    const p = g.player;
    if (this.dg) return this.thrower(this.dg);
    const sw = this.mySwing();
    const pose = sw ? swingPose(CLUBS[sw[0]], (sw[1] - p.x) * ART_PPM, (sw[2] - p.y) * ART_PPM, sw[3], sw[4]) : null;
    const carry = !pose && (g.mode === 'free' || g.mode === 'holed' || g.mode === 'final') ? CLUBS[g.lastClub] : null;
    this.figure(this.man, p.x, p.y, p.face, p.moving, p.running, p.anim, pose, carry);
  }

  // --- playing with friends --------------------------------------------------------------------

  /** What the others need to draw you. */
  private myState(): PlayerState {
    const g = this.game;
    const p = g.player;
    const b = g.ball;
    return {
      n: this.host.name(),
      lead: this.host.lead(),
      hole: g.hole,
      st: g.strokes,
      sc: g.scores,
      x: p.x,
      y: p.y,
      f: p.face,
      mv: p.moving,
      run: p.running,
      an: p.anim,
      ic: p.inCart,
      cx: g.cart.x,
      cy: g.cart.y,
      ca: g.cart.a,
      cv: g.cart.v,
      bx: b.x,
      by: b.y,
      bz: b.z,
      bm: g.mode === 'holed' || g.holeDone ? 'holed' : b.mode,
      lc: g.lastClub,
      sw: this.mySwing(),
    };
  }

  private wireNet(n: GolfNet) {
    const g = this.game;
    n.onFx = (fx, from) => {
      if (this.net !== n) return;
      if (fx.t === 'knock') g.knock(fx.i, fx.vx, fx.vy, fx.how, true);
      else if (fx.t === 'shot') this.otherShot(from, fx);
      else if (fx.t === 'crowd') {
        // a boo aimed at whoever earned it
        const r = n.others.get(from);
        this.crowdReacts({ type: 'crowd', ...fx }, r ? { x: r.s.x, y: r.s.y } : undefined);
      }
    };
    n.onRound = (hole, wind, final) => {
      if (this.net !== n) return;
      if (final) {
        if (g.mode !== 'final') g.finish();
        return;
      }
      if (g.hole !== hole || g.mode === 'final') g.setupHole(hole);
      g.setWind(wind);
    };
    n.onChat = (line) => {
      if (this.net !== n) return;
      this.host.chat.add(line);
      // and a speech bubble over whoever said it
      if (line.id !== undefined && line.color >= 0) this.talk.set(line.id, { text: line.text, t: 0 });
    };
    n.onEnd = (why) => {
      if (this.net !== n) return;
      this.net = null;
      this.netNotice = why;
      this.otherArt.clear();
      g.endMulti();
      this.host.chat.clear();
      if (why) this.say(`${why}. Playing on alone.`);
    };
  }

  private say(text: string, dur = 3) {
    this.el.fb.textContent = text;
    this.el.fb.style.opacity = '1';
    this.fbT = dur;
  }

  /** Open a room for friends to join (you're on whatever hole you're on). */
  private hostRoom() {
    if (this.net) return;
    const g = this.game;
    const n = GolfNet.hostRoom(() => ({ hole: g.hole, wind: g.wind, final: g.mode === 'final' }));
    this.net = n;
    this.netNotice = '';
    g.multi = true;
    this.wireNet(n);
  }

  /** Join a friend's room: a fresh card, starting from the hole they're on. */
  joinRoom(code: string) {
    if (this.net || !code.trim()) return;
    const g = this.game;
    const n = GolfNet.joinRoom(code, this.host.name(), this.host.lead());
    this.net = n;
    this.netNotice = '';
    g.multi = true;
    g.scores = g.scores.map(() => null);
    this.wireNet(n);
  }

  private leaveRoom() {
    const n = this.net;
    if (!n) return;
    this.net = null;
    n.close();
    this.otherArt.clear();
    this.host.chat.clear();
    this.game.endMulti();
  }

  /** Every frame with friends: send your state; the host moves everyone on once all have holed out. */
  private netFrame(now: number) {
    const n = this.net;
    if (!n) return;
    const g = this.game;
    n.update(this.myState(), now);
    if (n.role !== 'host' || g.mode === 'final') return;
    const allIn = g.holeDone && [...n.others.values()].every((r) => r.s.hole !== g.hole || r.s.sc[g.hole] != null);
    if (!allIn) {
      this.doneSince = 0;
      return;
    }
    if (!this.doneSince) this.doneSince = now;
    else if (now - this.doneSince > 2000) this.nextHoleForAll();
  }

  /** (host) Everyone to the next tee (or, after the 9th, the scorecard). */
  private nextHoleForAll() {
    const n = this.net;
    const g = this.game;
    if (!n || n.role !== 'host') return;
    this.doneSince = 0;
    if (g.hole >= this.course.holes.length - 1) {
      g.finish();
      n.round(g.hole, g.wind, true);
    } else {
      g.setupHole(g.hole + 1);
      n.round(g.hole, g.wind, false);
    }
  }

  /** The others: golfers, carts and balls, smoothed between updates. */
  private otherItems(items: { y: number; draw: () => void }[], inView: (x: number, y: number) => boolean) {
    const n = this.net;
    if (!n) return;
    const now = performance.now();
    for (const r of n.others.values()) {
      const s = r.s;
      const p = r.prev;
      const t = Math.min(1, (now - r.at) / 110);
      const L = (a: number, b: number) => a + (b - a) * t;
      const x = L(p.x, s.x);
      const y = L(p.y, s.y);
      const cx = L(p.cx, s.cx);
      const cy = L(p.cy, s.cy);
      const ca = p.ca + Math.atan2(Math.sin(s.ca - p.ca), Math.cos(s.ca - p.ca)) * t;
      const bx = L(p.bx, s.bx);
      const by = L(p.by, s.by);
      const bz = L(p.bz, s.bz);
      let h = this.otherArt.get(r.id);
      if (!h) {
        h = golferFor(s.lead);
        h.id = 100 + r.id;
        this.otherArt.set(r.id, h);
      }
      const art = h;
      const color = PLAYER_COLORS[r.no % PLAYER_COLORS.length];
      const gh = this.ghosts.get(r.id);
      if (gh && gh.b.mode !== 'holed') {
        // their shot, flown here: smooth, with a trail
        const b = gh.b;
        const lift = Math.max(0, b.z - heightAt(this.course, b.x, b.y));
        items.push({
          y: b.y + (lift > 0.4 ? 1000 : 0),
          draw: () => {
            this.trailLine(gh.trail, color);
            this.ball(b.x, b.y, lift, color);
          },
        });
      } else if (!gh && s.hole === this.game.hole && s.bm !== 'holed' && inView(bx, by)) {
        const lift = Math.max(0, bz - heightAt(this.course, bx, by));
        items.push({ y: by + (lift > 0.4 ? 1000 : 0), draw: () => this.ball(bx, by, lift, color) });
      }
      if (inView(cx, cy)) items.push({ y: cy, draw: () => this.cart({ x: cx, y: cy, a: ca, v: s.cv }, s.ic ? art.colors : null, 0, (now / 1000) * s.cv, { stripe: color }) });
      if (!s.ic && inView(x, y))
        items.push({
          y,
          draw: () => {
            const pose = s.sw ? swingPose(CLUBS[s.sw[0]] ?? CLUBS[0], (s.sw[1] - x) * ART_PPM, (s.sw[2] - y) * ART_PPM, s.sw[3], s.sw[4]) : null;
            this.figure(art, x, y, s.f, s.mv, s.run, s.an, pose, pose ? null : CLUBS[s.lc] ?? CLUBS[0]);
            this.nameTag(s.n, x, y, color);
          },
        });
    }
  }

  /** Someone else's shot: fly it here from how it left the club (smooth, unlike their 10-a-second updates). */
  private otherShot(id: number, fx: Extract<Fx, { t: 'shot' }>) {
    const f = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    if (!Array.isArray(fx.b) || fx.b.length !== 11) return;
    const hole = Math.max(0, Math.min(this.course.holes.length - 1, Math.floor(f(fx.hole))));
    const club = CLUBS[Math.max(0, Math.min(CLUBS.length - 1, Math.floor(f(fx.club))))];
    const [x, y, z, vx, vy, vz, sb, ss, bite, zip, top] = fx.b.map(f);
    const b = newBall(x, y, z);
    Object.assign(b, { vx, vy, vz, sb, ss, bite, zip, top, mode: fx.roll ? 'roll' : 'flight', dryX: x, dryY: y });
    this.ghosts.set(id, { b, fromX: x, fromY: y, club, hole, wind: { x: f(fx.wind?.x), y: f(fx.wind?.y) }, trail: [], done: false, doneT: 0 });
    if (this.watch === id) {
      const r = this.net?.others.get(id);
      const power = f(fx.power);
      const tempo = f(fx.tempo);
      const err = f(fx.err);
      const tt = tempo < 0.12 ? 'rushed' : tempo > 0.6 ? 'too slow' : tempo >= 0.18 && tempo <= 0.42 ? 'perfect tempo' : 'good tempo';
      const shape = club.putter ? '' : Math.abs(err) < 0.18 ? ' · straight' : err > 0 ? (err > 0.6 ? ' · big slice' : ' · fade') : err < -0.6 ? ' · big hook' : ' · draw';
      this.say(`${r?.s.n ?? 'They'} · ${club.name} · ${Math.round(power * 100)}% · ${tt}${shape}`, 3.5);
    }
  }

  private stepGhosts(dt: number) {
    for (const [id, gh] of this.ghosts) {
      if (gh.done) {
        // shown at rest a moment, then their own updates take over
        if ((gh.doneT += dt) > 2) this.ghosts.delete(id);
        continue;
      }
      const opts = { pin: this.course.holes[gh.hole].pinPos, wind: gh.wind, trees: true, rng: () => 0.5, skipFan: () => true };
      for (let t = 0; t < dt - 1e-9 && moving(gh.b); t += BALL_DT) stepBall(this.course, gh.b, BALL_DT, opts);
      if (gh.b.mode === 'flight' || gh.trail.length) gh.trail.push({ x: gh.b.x, y: gh.b.y, z: gh.b.z });
      if (gh.trail.length > 90) gh.trail.shift();
      if (moving(gh.b)) continue;
      gh.done = true;
      gh.trail = [];
      // the caption, if you're watching them
      if (this.watch === id) {
        const name = this.net?.others.get(id)?.s.n ?? 'They';
        const b = gh.b;
        const pin = this.course.holes[gh.hole].pinPos;
        const dist = Math.hypot(b.x - gh.fromX, b.y - gh.fromY);
        const left = Math.hypot(b.x - pin.x, b.y - pin.y);
        const where = SURF[surfAt(this.course, b.x, b.y)].name;
        const fmt = (m: number) => (m < 30 ? `${Math.round(m * M2FT)} ft` : `${Math.round(m * M2YD)} yd`);
        this.say(
          b.mode === 'holed' ? `${name} holes out!` : b.mode === 'water' ? `${name} finds the water` : b.mode === 'ob' ? `${name} is out of bounds` : `${name}: ${fmt(dist)} · ${where} · ${fmt(left)} to the pin`,
          3.5,
        );
      }
    }
  }

  private trailLine(trail: { x: number; y: number; z: number }[], color: string) {
    if (trail.length < 2) return;
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = Math.max(1, 0.05 * this.S);
    ctx.beginPath();
    trail.forEach((q, i) => {
      const X = this.sx(q.x);
      const Y = this.sy(q.y, q.z - heightAt(this.course, q.x, q.y));
      if (i) ctx.lineTo(X, Y);
      else ctx.moveTo(X, Y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** The player you're watching, and where they're drawn right now. */
  private watched(): { r: Remote; x: number; y: number } | null {
    if (this.watch === null || !this.net) return null;
    const r = this.net.others.get(this.watch);
    if (!r) {
      this.watch = null;
      return null;
    }
    const t = Math.min(1, (performance.now() - r.at) / 110);
    return { r, x: r.prev.x + (r.s.x - r.prev.x) * t, y: r.prev.y + (r.s.y - r.prev.y) * t };
  }

  /** C: watch the next player (after the last, back to you). */
  private cycleWatch() {
    const ids = [...(this.net?.others.keys() ?? [])].sort((a, b) => a - b);
    if (!ids.length) return;
    const i = this.watch === null ? -1 : ids.indexOf(this.watch);
    this.watch = i + 1 < ids.length ? ids[i + 1] : null;
    if (this.game.mode === 'address') this.game.exitAddress();
    if (this.watch === null) this.watchDismissed = true;
  }

  private stopWatching() {
    this.watch = null;
    this.watchDismissed = true;
  }

  /** Holed out and waiting: watch whoever's still playing (unless you've switched that off, or stepped away). */
  private autoSpectate() {
    const g = this.game;
    const n = this.net;
    if (g.hole !== this.watchHole) {
      this.watchHole = g.hole;
      this.watchDismissed = false;
      if (this.watch !== null && !g.holeDone) this.watch = null;
    }
    if (!n || !this.autoWatch || !g.holeDone || this.watchDismissed) return;
    const playing = [...n.others.values()].filter((r) => r.s.hole === g.hole && r.s.sc[g.hole] == null);
    const current = this.watch !== null ? playing.find((r) => r.id === this.watch) : undefined;
    // (stay on whoever you're on until they're done, unless their shot's still flying)
    if (current || (this.watch !== null && this.ghosts.get(this.watch) && !this.ghosts.get(this.watch)!.done)) return;
    this.watch = playing.length ? playing[0].id : null;
  }

  /** Beep beep: anyone close by turns round with something to say. */
  private horn() {
    this.sound.horn();
    const g = this.game;
    let n = 0;
    for (const f of this.course.fans) {
      if (n >= 3 || g.knocked.has(f.i)) continue;
      if (Math.hypot(f.x - g.cart.x, f.y - g.cart.y) < 14 && Math.random() < 0.5) {
        this.bubbles.push({ text: ['Hey!', 'Beep beep!', 'Easy!', 'Watch it!'][Math.floor(Math.random() * 4)], i: f.i, t: 0 });
        n++;
      }
    }
  }

  /** Puffs kicked up behind the cart's back wheels on paths, rough and sand. */
  private cartDust(dt: number) {
    const k = this.game.cart;
    for (const d of this.dust) d.t += dt;
    this.dust = this.dust.filter((d) => d.t < 0.9);
    if (Math.abs(k.v) < 4 || Math.random() > dt * Math.abs(k.v) * 1.6) return;
    const srf = surfAt(this.course, k.x, k.y);
    const color = srf === PATH ? '#cfc5a8' : srf === BUNKER ? '#efe0b0' : srf === ROUGH ? '#9a8a5a' : '';
    if (!color) return;
    for (const r of [-0.62, 0.62]) {
      const x = k.x - Math.cos(k.a) * 1.0 - Math.sin(k.a) * r + (Math.random() - 0.5) * 0.3;
      const y = k.y - Math.sin(k.a) * 1.0 + Math.cos(k.a) * r + (Math.random() - 0.5) * 0.3;
      this.dust.push({ x, y, t: 0, c: color, r: 0.15 + Math.random() * 0.15 });
    }
  }

  /** Players' chat over their heads: comic bubbles that pop up for a few seconds. */
  private playerTalk() {
    const n = this.net;
    if (!n || !this.talk.size) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const [id, b] of this.talk) {
      let at: { x: number; y: number } | null = null;
      if (id === n.me) at = this.game.player;
      else {
        const r = n.others.get(id);
        if (r && !r.s.ic) {
          const t = Math.min(1, (performance.now() - r.at) / 110);
          at = { x: r.prev.x + (r.s.x - r.prev.x) * t, y: r.prev.y + (r.s.y - r.prev.y) * t };
        }
      }
      if (!at) continue;
      // wrap to a few short lines
      const words = b.text.split(' ');
      const lines: string[] = [];
      let line = '';
      for (const w of words) {
        if ((line + ' ' + w).trim().length > 24 && line) {
          lines.push(line);
          line = w;
        } else line = (line + ' ' + w).trim();
      }
      if (line) lines.push(line);
      if (lines.length > 3) lines.splice(2, lines.length - 2, lines.slice(2).join(' ').slice(0, 22) + '…');
      // a gentle fade in and out (no size change)
      ctx.globalAlpha = Math.max(0, Math.min(1, b.t / 0.25, (5 - b.t) / 0.5));
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
      const h = lines.length * 15 + 8;
      const X = this.sx(at.x);
      const Y = this.sy(at.y, 2.5) - 10 - h;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#1b2a12';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(X - w / 2, Y, w, h, 10);
      ctx.fill();
      ctx.stroke();
      // the tail, pointing down at them
      ctx.beginPath();
      ctx.moveTo(X - 6, Y + h - 1);
      ctx.lineTo(X, Y + h + 8);
      ctx.lineTo(X + 6, Y + h - 1);
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(X - 5, Y + h - 3, 10, 3);
      ctx.fillStyle = '#1b2a12';
      lines.forEach((l, i) => ctx.fillText(l, X, Y + 17 + i * 15));
    }
    ctx.restore();
  }

  private nameTag(name: string, x: number, y: number, color: string) {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    const X = this.sx(x);
    const Y = this.sy(y, 2.25);
    ctx.strokeText(name, X, Y);
    ctx.fillStyle = color;
    ctx.fillText(name, X, Y);
    ctx.restore();
  }

  /** A golfer (you, or someone you're playing with): walking about with a club, or mid-swing. */
  private figure(h: Human, x: number, y: number, face: number, moving: boolean, running: boolean, anim: number, pose: SwingPose | null, carry: Club | null, hand?: { x: number; y: number; disc?: string; behind?: boolean }) {
    const ctx = this.ctx;
    const k = this.S / ART_PPM;
    const fx = Math.cos(face);
    const fy = Math.sin(face);
    h.facing = `${fx >= 0 ? 'r' : 'l'}${fy >= -0.2 ? 'f' : 'b'}` as Human['facing'];
    h.moving = moving;
    h.sprinting = running;
    h.animTime = anim;
    h.speed = 1;
    h.input.moveX = moving ? fx : 0;
    h.input.moveY = moving ? fy : 0;
    h.x = -8;
    h.y = -53;
    ctx.save();
    ctx.translate(this.sx(x), this.sy(y));
    ctx.scale(k, k);
    const back = h.facing[1] === 'b';
    const carrying = !pose && !!carry;
    const drawClub = () => {
      if (pose) this.drawPose(pose);
      else if (carry) this.carried(carry, fx, moving, anim);
      else if (hand?.disc) {
        // a disc in the hand, held flat
        ctx.fillStyle = shadeHex(hand.disc, 0.55);
        ctx.fillRect(hand.x - 4, hand.y - 1, 8, 3);
        ctx.fillStyle = hand.disc;
        ctx.fillRect(hand.x - 4, hand.y - 2, 8, 2);
      }
    };
    // (a club held at your side is beside you, so it's never hidden behind your back; a disc
    // reached back while you face the camera is)
    const hidden = hand ? back || !!hand.behind : back && !carrying;
    if (hidden) drawClub();
    // the arms follow the hands: round the swing, or down at your side carrying the club
    const bob = moving ? Math.sin(anim * 13) * 1.2 : 0;
    // (carrying: one hand on the club at your side, the other arm hanging)
    const arms = hand ? { x: hand.x, y: hand.y, oneHand: true } : pose ? { x: pose.hx, y: pose.hy } : carrying ? { x: (fx >= 0 ? 1 : -1) * 9, y: -26 + bob, oneHand: true } : 'hang';
    drawHuman(ctx, h, { flash: 0, recoil: 0, time: this.game.time, arms });
    if (!hidden) drawClub();
    ctx.restore();
  }

  /** where the club is `t` seconds after impact (the follow-through) */
  private followTheta(c: Club, t: number, power: number) {
    const fin = c.putter ? 0.55 : 2.75;
    const e = 1 - Math.pow(1 - Math.min(1, t / 0.3), 3);
    return -fin * e * Math.min(1, power + 0.3);
  }

  /** a practice swing is under way (or just finished) */
  private practicing() {
    return this.practice && (this.swing.state !== 'idle' || this.practiceT < 1);
  }

  /** Walking about: the last club you hit, held at your side with the head down by your feet. */
  private carried(c: Club, fx: number, moving: boolean, anim: number) {
    const ctx = this.ctx;
    const side = fx >= 0 ? 1 : -1;
    const bob = moving ? Math.sin(anim * 13) * 1.2 : 0;
    const hx = side * 9;
    const hy = -26 + bob;
    const ex = side * 16;
    const ey = -1 + bob * 0.5;
    ctx.strokeStyle = '#7d838c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + side * 1.8, hy + 5);
    ctx.stroke();
    this.clubHead(c, ex, ey, Math.atan2(ey - hy, ex - hx));
  }

  /** The club in the golfer's art space, from the hands along the pose's angle. */
  private drawPose(pose: SwingPose) {
    const ctx = this.ctx;
    const { c, hx, hy, a, len } = pose;
    const ex = hx + Math.cos(a) * len;
    const ey = hy + Math.sin(a) * len;
    ctx.strokeStyle = '#7d838c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // grip
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + Math.cos(a) * 6, hy + Math.sin(a) * 6);
    ctx.stroke();
    this.clubHead(c, ex, ey, a);
  }

  private clubHead(c: Club, x: number, y: number, a: number) {
    const ctx = this.ctx;
    ctx.fillStyle = c.head === 'wood' ? '#2a2a2e' : '#d8dadf';
    ctx.beginPath();
    ctx.ellipse(x, y, c.head === 'wood' ? 3.4 : c.putter ? 3 : 2.4, c.head === 'wood' ? 2.6 : 1.6, a + Math.PI / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- spectators, ropes, ground cover, wind ---------------------------------------------------

  /** How far something sways in the wind right now (about -1..1): leaning downwind, rocking in gusts. */
  private sway(x: number, y: number) {
    const g = this.game;
    const w = Math.min(1, Math.hypot(g.wind.x, g.wind.y) / 6.5);
    const lean = Math.max(-1, Math.min(1, g.wind.x / 6.5));
    const t = g.time;
    const gust = 0.55 + 0.45 * Math.sin(t * 0.6 + x * 0.004) * Math.sin(t * 0.37 + y * 0.003);
    return lean * 0.5 * gust + Math.sin(t * (1.6 + w * 1.6) + x * 0.35 + y * 0.21) * (0.12 + 0.4 * w) * gust;
  }

  /** `target`: who a boo is aimed at, if it's someone else */
  private crowdReacts(e: Extract<GolfEvent, { type: 'crowd' }>, target?: { x: number; y: number }) {
    const c = this.course;
    let near = Infinity;
    c.fanGroups.forEach((grp, i) => {
      const hit = e.group ? grp.hole === e.hole && grp.kind === e.group : Math.hypot(grp.x - e.x, grp.y - e.y) < (e.radius ?? 60);
      if (!hit) return;
      this.reacts.set(i, { mood: e.mood, t: 0, dur: e.dur });
      near = Math.min(near, Math.hypot(grp.x - this.cam.x, grp.y - this.cam.y));
    });
    if (near === Infinity) return;
    const vol = Math.min(1, Math.max(0.12, 1.1 - near / 260));
    if (e.mood !== 'boo') return this.sound.crowd(e.mood, vol, e.dur);
    // over par: boos, a few choice words, and a hail of whatever they're holding
    const level = Math.min(5, e.level ?? 1);
    this.sound.boo(level, vol);
    const g = this.game;
    const who = target ?? g.player;
    const fans = c.fans.filter((f) => {
      if (g.knocked.has(f.i)) return false;
      const r = this.reacts.get(f.group);
      return (r?.mood === 'boo' && r.t === 0) || Math.hypot(f.x - who.x, f.y - who.y) < 45;
    });
    if (!fans.length) return;
    const n = Math.min(60, level === 1 ? 4 : level === 2 ? 12 : 8 * level + 6);
    for (let k = 0; k < n; k++)
      this.throws.push({ fan: fans[Math.floor(Math.random() * fans.length)].i, at: g.time + 0.4 + Math.random() * (1 + level * 0.8), level, tx: target?.x, ty: target?.y });
    const lines = ['Boo!', 'Booo!', 'You stink!', 'Ugh!', 'Get off the course!', 'My grandma putts better!'];
    for (let k = 0; k < Math.min(6, 1 + level * 2); k++) {
      const f = fans[Math.floor(Math.random() * fans.length)];
      this.bubbles.push({ text: lines[Math.floor(Math.random() * Math.min(lines.length, 2 + level * 2))], i: f.i, t: -Math.random() * 1.2 });
    }
  }

  /** The crowd's aim: throws fly toward you, closer the worse the hole went. */
  private stepJunk(dt: number) {
    const g = this.game;
    const p = g.player;
    for (let k = this.throws.length - 1; k >= 0; k--) {
      const th = this.throws[k];
      if (g.time < th.at) continue;
      this.throws.splice(k, 1);
      const from = g.fanPos(th.fan);
      const spread = Math.max(0.5, 3.2 - th.level * 0.55);
      // (at you, or at whoever else earned it)
      const tx = (th.tx ?? p.x) + (Math.random() - 0.5) * 2 * spread;
      const ty = (th.ty ?? p.y) + (Math.random() - 0.5) * 2 * spread;
      const d = Math.hypot(tx - from.x, ty - from.y);
      const T = 0.5 + d / 14;
      const z0 = 1.6;
      // cups and cans to start; popcorn on a double; tomatoes and the odd hat once it's really bad
      const r = Math.random();
      const kind = th.level >= 3 && r < 0.35 ? 3 : th.level >= 3 && r < 0.42 ? 4 : th.level >= 2 && r < 0.6 ? 2 : r < 0.55 ? 0 : 1;
      this.junk.push({ x: from.x, y: from.y, z: z0, vx: (tx - from.x) / T, vy: (ty - from.y) / T, vz: (-z0 + 0.5 * 9.81 * T * T) / T, kind, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 18, t: 0, landed: false });
    }
    for (const j of this.junk) {
      j.t += dt;
      if (j.landed) continue;
      j.vz -= 9.81 * dt;
      j.x += j.vx * dt;
      j.y += j.vy * dt;
      j.z += j.vz * dt;
      j.rot += j.spin * dt;
      if (j.z <= 0) {
        j.z = 0;
        j.landed = true;
        j.t = 0;
        const hit = !p.inCart && Math.hypot(j.x - p.x, j.y - p.y) < 0.7;
        this.sound.junk(j.kind, hit ? 0.9 : 0.4);
        if (hit) {
          this.sound.thud();
          this.myBubble = { text: ['Ow!', 'Hey!', 'Rude!', 'Ouch!'][Math.floor(Math.random() * 4)], t: 0 };
        }
      }
    }
    // litter lies about a while, then it's tidied away
    this.junk = this.junk.filter((j) => !j.landed || j.t < 9);
    if (this.myBubble && (this.myBubble.t += dt) > 1.5) this.myBubble = null;
  }

  /** One thrown thing: a cup, a can, a popcorn box, a tomato (splats), a cap. */
  /** A breeze strips the odd leaf off the trees on screen; a gale, lots. They flutter down, drift downwind and lie a moment. */
  private stepLeaves(dt: number) {
    const g = this.game;
    const wind = Math.min(1, Math.hypot(g.wind.x, g.wind.y) / 6.5);
    if (wind > 0.3 && this.leaves.length < 90) {
      const rate = (wind - 0.3) * 0.6; // leaves a second, per tree
      for (const t of this.visTrees) {
        if (Math.random() > rate * dt * (t.pine ? 0.25 : 1)) continue;
        const v = 0.9 + t.tint * 0.2;
        const shade = [[63, 143, 51], [47, 115, 38], [120, 150, 50]][Math.floor(Math.random() * 3)];
        this.leaves.push({
          x: t.x + (Math.random() - 0.5) * t.r * 1.6,
          y: t.y + (Math.random() - 0.5) * 0.6,
          z: t.h * (0.45 + Math.random() * 0.4),
          vx: g.wind.x * (0.3 + Math.random() * 0.25),
          vy: g.wind.y * (0.3 + Math.random() * 0.25),
          t: 0,
          ph: Math.random() * 6.28,
          c: `rgb(${Math.round(shade[0] * v)},${Math.round(shade[1] * v)},${Math.round(shade[2] * v)})`,
          down: 0,
        });
      }
    }
    for (const l of this.leaves) {
      l.t += dt;
      if (l.z > 0) {
        // falling slowly, swinging side to side like a leaf does
        l.z -= (0.55 + Math.sin(l.t * 3 + l.ph) * 0.25) * dt;
        l.x += (l.vx + Math.cos(l.t * 5 + l.ph) * 0.9) * dt;
        l.y += l.vy * dt;
        if (l.z <= 0) l.z = 0;
      } else l.down += dt;
    }
    this.leaves = this.leaves.filter((l) => l.down < 2.5);
  }

  /** a leaf: a little pixel blob, turning over as it falls (wide, then end-on) */
  private drawLeaf(l: { x: number; y: number; z: number; t: number; ph: number; c: string; down: number }) {
    const ctx = this.ctx;
    const px = this.S / ART_PPM;
    if (px < 0.25) return;
    const turn = l.z > 0 ? Math.sin(l.t * 7 + l.ph) : 1;
    const w = (Math.abs(turn) > 0.4 ? 3 : 2) * px;
    const h = (Math.abs(turn) > 0.4 ? 2 : 3) * px;
    const X = this.sx(l.x) - w / 2;
    const Y = this.sy(l.y, l.z) - h / 2;
    ctx.globalAlpha = l.down > 1.5 ? Math.max(0, 1 - (l.down - 1.5)) : 1;
    ctx.fillStyle = outlineOf(l.c);
    ctx.fillRect(X - px, Y - px, w + 2 * px, h + 2 * px);
    ctx.fillStyle = l.c;
    ctx.fillRect(X, Y, w, h);
    ctx.globalAlpha = 1;
  }

  private drawJunk(j: Junk, ground: boolean) {
    const ctx = this.ctx;
    const S = this.S;
    // (cartoon-sized, like the people: a real cup would be a speck)
    const u = Math.max(1.5, 0.11 * S);
    const X = this.sx(j.x);
    const Y = this.sy(j.y, j.z);
    const fade = j.landed ? Math.min(1, (9 - j.t) / 1.5) : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    if (!ground) {
      // its shadow on the ground
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(this.sx(j.x) - u, this.sy(j.y) - u * 0.5, u * 2, u);
    }
    ctx.translate(X, Y);
    // drawn the pixel-art way: the pieces are collected, then each is drawn a pixel larger in a
    // dark shade of its colour before all of them go on top, leaving an outline round the whole
    const px = Math.max(1, this.S / ART_PPM);
    const parts: [number, number, number, number, string][] = [];
    const q = {
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) {
        parts.push([x, y, w, h, this.fillStyle]);
      },
      flush() {
        for (const [x, y, w, h, c] of parts) {
          ctx.fillStyle = outlineOf(c);
          ctx.fillRect(x - px, y - px, w + 2 * px, h + 2 * px);
        }
        for (const [x, y, w, h, c] of parts) {
          ctx.fillStyle = c;
          ctx.fillRect(x, y, w, h);
        }
      },
    };
    if (j.kind === 3 && j.landed) {
      // a splat
      q.fillStyle = '#c62828';
      q.fillRect(-u * 2.5, -u * 0.8, u * 5, u * 1.6);
      q.fillRect(-u * 1.2, -u * 1.5, u * 2.4, u * 3);
      q.fillStyle = '#e57373';
      q.fillRect(-u * 0.8, -u * 0.6, u * 1.2, u * 0.8);
      q.flush();
      ctx.restore();
      return;
    }
    ctx.rotate(j.landed ? Math.round(j.rot / (Math.PI / 2)) * (Math.PI / 2) : j.rot);
    if (j.kind === 0) {
      // a soda cup
      q.fillStyle = '#f4f4f0';
      q.fillRect(-u, -u * 1.4, u * 2, u * 2.8);
      q.fillStyle = '#d32f2f';
      q.fillRect(-u, -u * 0.4, u * 2, u * 0.8);
    } else if (j.kind === 1) {
      // a can
      q.fillStyle = '#b8bec6';
      q.fillRect(-u * 0.8, -u * 1.2, u * 1.6, u * 2.4);
      q.fillStyle = '#1d5fa8';
      q.fillRect(-u * 0.8, -u * 0.3, u * 1.6, u * 0.8);
    } else if (j.kind === 2) {
      // popcorn: a striped box with puffs
      q.fillStyle = '#f4f4f0';
      q.fillRect(-u * 1.2, -u * 1.2, u * 2.4, u * 2.4);
      q.fillStyle = '#d32f2f';
      q.fillRect(-u * 1.2, -u * 1.2, u * 0.6, u * 2.4);
      q.fillRect(0, -u * 1.2, u * 0.6, u * 2.4);
      q.fillStyle = '#ffe58a';
      q.fillRect(-u, -u * 2, u * 0.9, u * 0.9);
      q.fillRect(u * 0.1, -u * 2.2, u * 0.9, u * 0.9);
    } else if (j.kind === 3) {
      // a tomato
      q.fillStyle = '#d32f2f';
      q.fillRect(-u, -u, u * 2, u * 2);
      q.fillStyle = '#3e7a2c';
      q.fillRect(-u * 0.3, -u * 1.4, u * 0.6, u * 0.5);
    } else {
      // a cap
      q.fillStyle = '#1d3557';
      q.fillRect(-u * 1.3, -u * 0.8, u * 2.6, u * 1.6);
      q.fillRect(u * 0.8, -u * 0.2, u * 1.4, u * 0.6);
    }
    q.flush();
    ctx.restore();
  }

  /** A spectator: the shooter's character art in everyday clothes, watching the ball (or you). */
  private fan(f: Fan, i: number) {
    const ctx = this.ctx;
    const g = this.game;
    const h = (this.fanArt[i] ??= artHuman(1000 + i, f.cap ? 'fan_cap' : 'fan', { shirt: f.shirt, pants: f.pants, skin: f.skin }));
    let tx = f.fx;
    let ty = f.fy;
    if (g.mode === 'follow') [tx, ty] = [g.ball.x, g.ball.y];
    else if (Math.hypot(g.player.x - f.x, g.player.y - f.y) < 35) [tx, ty] = [g.player.x, g.player.y];
    const dx = tx - f.x;
    const dy = ty - f.y;
    h.facing = `${dx >= 0 ? 'r' : 'l'}${dy >= -0.5 ? 'f' : 'b'}` as Human['facing'];
    h.animTime = 0;
    h.moving = false;
    h.input.moveX = h.input.moveY = 0;
    // cheering: jumping up and down; applause: a little bounce
    const r = this.reacts.get(f.group);
    let hop = 0;
    let arms: 'hang' | 'cheer' | 'clap' | 'boo' = 'hang';
    let armsT = (r?.t ?? 0) + f.phase * 3;
    const kn = g.knocked.get(i);
    const aside = g.aside.get(i);
    const at = kn || aside ? g.fanPos(i) : f;
    // stepping aside for the ball (or back again): walking
    if (aside && !kn && Math.hypot(aside.tx - aside.dx, aside.ty - aside.dy) > 0.05) {
      const mx = aside.tx - aside.dx;
      const my = aside.ty - aside.dy;
      h.moving = true;
      h.animTime = g.time;
      h.input.moveX = mx;
      h.input.moveY = my;
      h.facing = `${mx >= 0 ? 'r' : 'l'}${my >= -0.3 ? 'f' : 'b'}` as Human['facing'];
    }
    // knocked flat: they topple sideways, lie there, get up, and walk back to their spot
    let tilt = 0;
    if (kn) {
      if (kn.t < kn.dur) tilt = kn.dir * (Math.PI / 2) * Math.min(1, kn.t / 0.2);
      else if (kn.t < kn.dur + GET_UP) tilt = kn.dir * (Math.PI / 2) * (1 - (kn.t - kn.dur) / GET_UP);
      else if (Math.hypot(kn.dx, kn.dy) > 0.05) {
        h.moving = true;
        h.animTime = g.time;
        h.input.moveX = -kn.dx;
        h.input.moveY = -kn.dy;
        h.facing = `${kn.dx <= 0 ? 'r' : 'l'}${kn.dy <= 0 ? 'f' : 'b'}` as Human['facing'];
      }
    }
    const bt = this.bumped.get(i);
    if (bt !== undefined) {
      hop = Math.abs(Math.sin(bt * 10)) * 4;
      arms = 'cheer';
      armsT = bt;
    }
    if (!kn && bt === undefined && r && r.t < r.dur && r.t > f.phase * 0.4) {
      if (r.mood === 'cheer') {
        hop = Math.abs(Math.sin(r.t * 9 + f.phase * 6)) * 6;
        arms = 'cheer';
      } else if (r.mood === 'clap') {
        hop = Math.abs(Math.sin(r.t * 16 + f.phase * 6)) * 1.2;
        arms = 'clap';
      } else if (r.mood === 'boo') arms = 'boo';
    }
    h.x = -8;
    h.y = -53 - hop;
    const k = (this.S / ART_PPM) * f.s;
    ctx.save();
    ctx.translate(this.sx(at.x), this.sy(at.y));
    ctx.scale(k, k);
    if (tilt) ctx.rotate(tilt);
    drawHuman(ctx, h, { flash: 0, recoil: 0, time: g.time + f.phase * 5, arms, armsT, noShadow: !!tilt });
    ctx.restore();
  }

  /** White stakes with a yellow rope slung between them, in front of the crowds. */
  private ropes(inView: (x: number, y: number) => boolean) {
    const S = this.S;
    if (S < 3) return;
    const ctx = this.ctx;
    for (const run of this.course.ropes) {
      if (!run.some((q) => inView(q.x, q.y))) continue;
      ctx.strokeStyle = '#f3df6b';
      ctx.lineWidth = Math.max(1, 0.05 * S);
      ctx.beginPath();
      for (let i = 0; i < run.length - 1; i++) {
        const a = run[i];
        const b = run[i + 1];
        ctx.moveTo(this.sx(a.x), this.sy(a.y, 0.86));
        ctx.quadraticCurveTo(this.sx((a.x + b.x) / 2), this.sy((a.y + b.y) / 2, 0.62), this.sx(b.x), this.sy(b.y, 0.86));
      }
      ctx.stroke();
      ctx.fillStyle = '#f5f5f5';
      const w = Math.max(1.5, 0.08 * S);
      for (const q of run) ctx.fillRect(this.sx(q.x) - w / 2, this.sy(q.y, 0.95), w, 0.95 * S * ZF);
    }
  }

  /** Grass tufts, clumps of long grass and wildflowers in the rough, all leaning and rocking in the wind. */
  private grass(x0: number, y0: number, x1: number, y1: number) {
    const S = this.S;
    if (S < 7) return;
    const ctx = this.ctx;
    const k = S / ART_PPM;
    const CELL = 8;
    const FLOWERS = ['#ffffff', '#ffd54a', '#e57373', '#ba68c8'];
    for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++)
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        const key = cy * 1000 + cx;
        let list = this.decor.get(key);
        if (!list) this.decor.set(key, (list = this.plant(cx, cy, CELL)));
        for (const d of list) {
          const X = this.sx(d.x);
          const Y = this.sy(d.y);
          const sw = this.sway(d.x, d.y);
          if (d.kind === 2) {
            // a flower on a stem
            const h = (5 + d.v * 3) * k;
            const tip = sw * 2 * k;
            ctx.fillStyle = '#3e7a2c';
            ctx.fillRect(X, Y - h, Math.max(1, k), h);
            ctx.fillStyle = FLOWERS[Math.floor(d.v * 97) % 4];
            ctx.fillRect(X - k + tip, Y - h - 2 * k, 3 * k, 3 * k);
            continue;
          }
          const long = d.kind === 1;
          const blades = long ? 5 : 3;
          for (let b = 0; b < blades; b++) {
            const h = (long ? 9 + ((d.v * 7 + b * 3) % 6) : 4 + ((d.v * 5 + b) % 3)) * k;
            const bx = X + (b - (blades - 1) / 2) * 2 * k;
            const lean = sw * (long ? 4 : 1.5) * k * (0.7 + 0.3 * ((b * 0.37 + d.v) % 1));
            ctx.fillStyle = b % 2 ? (long ? '#4f8f33' : '#5a9a3e') : long ? '#69a845' : '#4b8a34';
            // a blade: the bottom half stands, the top half bends with the wind
            ctx.fillRect(bx, Y - h / 2, Math.max(1, 2 * k), h / 2);
            ctx.fillRect(bx + lean, Y - h, Math.max(1, 2 * k), h / 2 + 1);
          }
        }
      }
    if (this.decor.size > 4000) this.decor.clear();
  }

  /** What grows in one 8 m cell (the same every time: seeded by the cell). */
  private plant(cx: number, cy: number, cell: number): Decor[] {
    const c = this.course;
    const rng = mulberry32((cx * 73856093) ^ (cy * 19349663) ^ c.def.seed);
    const out: Decor[] = [];
    // long grass grows in patches; flowers in drifts
    const mx = (cx + 0.5) * cell;
    const my = (cy + 0.5) * cell;
    const longPatch = vnoise(mx * 0.03 + 5, my * 0.03) > 0.15;
    const flowerPatch = vnoise(mx * 0.05 - 3, my * 0.05 + 8) > 0.35;
    const n = longPatch ? 16 : 7;
    for (let i = 0; i < n; i++) {
      const x = (cx + rng()) * cell;
      const y = (cy + rng()) * cell;
      const v = rng();
      const roll = rng();
      if (surfAt(c, x, y) !== ROUGH) continue;
      const kind: Decor['kind'] = flowerPatch && roll < 0.35 ? 2 : longPatch && roll < 0.8 ? 1 : 0;
      out.push({ x, y, kind, v });
    }
    return out.sort((a, b) => a.y - b.y);
  }

  /** Off-screen, where you're headed: your ball (or, once you've holed out, the next tee). */
  private pointer() {
    const g = this.game;
    // (not while you're watching someone else)
    if (g.mode !== 'free' || g.ball.mode !== 'rest' || this.watch !== null) return;
    const ctx = this.ctx;
    const tx = this.sx(g.ball.x);
    const ty = this.sy(g.ball.y);
    const d = Math.hypot(g.player.x - g.ball.x, g.player.y - g.ball.y);
    if (d < ADDRESS_RANGE * 2) return;
    const label = `${g.onTee ? `Hole ${g.hole + 1} tee` : this.discMode ? 'Your disc' : 'Your ball'} · ${g.fmtLong(d)}`;
    // (kept clear of the HUD panels at the top)
    const L = 60;
    const T = 150;
    const R = this.vw - 60;
    const B = this.vh - 80;
    ctx.save();
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (tx > L && tx < R && ty > T && ty < B) {
      // on screen: a bobbing marker over it
      const bob = Math.sin(g.time * 4) * 3;
      const y = ty - 22 + bob;
      ctx.fillStyle = '#f4d03f';
      ctx.strokeStyle = '#1b2a12';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx, y + 10);
      ctx.lineTo(tx - 8, y);
      ctx.lineTo(tx + 8, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (g.onTee) this.tag(label, tx, y - 8);
      ctx.restore();
      return;
    }
    // off screen: an arrow on the edge, pointing the way
    const cx = this.vw / 2;
    const cy = this.vh / 2;
    const a = Math.atan2(ty - cy, tx - cx);
    const t = Math.min(Math.abs((Math.cos(a) > 0 ? R - cx : L - cx) / (Math.cos(a) || 1e-6)), Math.abs((Math.sin(a) > 0 ? B - cy : T - cy) / (Math.sin(a) || 1e-6)));
    const ax = cx + Math.cos(a) * t;
    const ay = cy + Math.sin(a) * t;
    ctx.translate(ax, ay);
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = '#f4d03f';
    ctx.strokeStyle = '#1b2a12';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-8, -13);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-8, 13);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // the label sits on the inside of the arrow
    this.tag(label, -Math.cos(a) * 34, -Math.sin(a) * 26 + 4);
    ctx.restore();
  }

  /** Speech bubbles over spectators: rising and fading (and players' chat, in comic bubbles). */
  private speech() {
    const ctx = this.ctx;
    this.playerTalk();
    ctx.save();
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (this.myBubble) {
      const p = this.game.player;
      this.tag(this.myBubble.text, this.sx(p.x), this.sy(p.y, 2.4) - this.myBubble.t * 12);
    }
    for (const b of this.bubbles) {
      if (b.t < 0) continue;
      const at = this.game.fanPos(b.i);
      ctx.globalAlpha = Math.min(1, (1.8 - b.t) * 2);
      this.tag(b.text, this.sx(at.x), this.sy(at.y, 2.3) - b.t * 14);
    }
    ctx.restore();
  }

  private tag(text: string, x: number, y: number) {
    const ctx = this.ctx;
    const w = ctx.measureText(text).width + 14;
    ctx.fillStyle = 'rgba(8,22,14,0.75)';
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 14, w, 20, 8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, y + 1);
  }

  // --- the golf cart -------------------------------------------------------------------------

  /** The cart, in the same 3/4 view: chassis and wheels (the front ones steer), seats, the bag on the back, the driver, the canopy on its posts. */
  /**
   * The golf cart, in the same flat, blocky style as everything else: it faces one of eight
   * directions (like a pre-drawn sprite), and every part is a square block drawn the way the
   * shooter draws a crate: a darker side band, then a flat top. Tyres, a body with a stripe in the
   * driver's colour, seat and backrest, dash, a bag of clubs, the driver, posts and a roof (which
   * fades a little when you're the one driving). `lean`: body roll in turns; `brake`: tail lights.
   */
  /**
   * A golf cart, as pixel art. The roof is its own sprite: with someone in the seat it's drawn
   * see-through, and a see-through sprite has to be finished solid first and faded after.
   */
  private cart(k: { x: number; y: number; a: number; v: number }, driver: Human['colors'] | null, steer: number, rollDist: number, opts: { lean?: number; brake?: boolean; stripe?: string; mine?: boolean } = {}) {
    // (empty, the roof is solid and goes in the same sprite)
    if (!driver) return this.pixelArt(k.x, k.y, 120, 200, () => this.paintCart(k, driver, steer, rollDist, opts, 'all'));
    this.pixelArt(k.x, k.y, 120, 200, () => this.paintCart(k, driver, steer, rollDist, opts, 'body'));
    this.pixelArt(k.x, k.y, 120, 200, () => this.paintCart(k, driver, steer, rollDist, opts, 'roof'), undefined, opts.mine ? 0.55 : 0.85);
  }

  private paintCart(k: { x: number; y: number; a: number; v: number }, driver: Human['colors'] | null, _steer: number, _rollDist: number, opts: { lean?: number; brake?: boolean; stripe?: string; mine?: boolean }, part: 'body' | 'roof' | 'all') {
    const g = this.game;
    const ctx = this.ctx;
    const S = this.S;
    // eight directions, like a sprite
    const a8 = Math.round(k.a / (Math.PI / 4)) * (Math.PI / 4);
    const ca = Math.cos(a8);
    const sa = Math.sin(a8);
    const rough = surfAt(this.course, k.x, k.y) === ROUGH;
    const bounce = Math.abs(k.v) > 0.5 ? Math.sin(g.time * 22) * (rough ? 0.03 : 0.01) * Math.min(1, Math.abs(k.v) / 8) : 0;
    const lean = opts.lean ?? 0;
    /** a point on the cart (metres forward, metres right, height) to the screen */
    const P = (f: number, r: number, z = 0): [number, number] => {
      const rr = r + (z > 0.4 ? lean * (z - 0.4) : 0);
      return [this.sx(k.x + ca * f - sa * rr), this.sy(k.y + sa * f + ca * rr, z + (z > 0.2 ? bounce : 0))];
    };
    const face = (f0: number, r0: number, f1: number, r1: number, z: number, fill: string) => {
      ctx.beginPath();
      ctx.moveTo(...P(f0, r0, z));
      ctx.lineTo(...P(f1, r0, z));
      ctx.lineTo(...P(f1, r1, z));
      ctx.lineTo(...P(f0, r1, z));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    /** a block, the shooter's way: the side band (its outline at the bottom), then the top */
    const block = (f0: number, r0: number, f1: number, r1: number, z0: number, z1: number, top: string, side: string) => {
      face(f0, r0, f1, r1, z0, side);
      face(f0, r0, f1, r1, z1, top);
    };
    if (part === 'roof') {
      block(-0.78, -0.7, 0.98, 0.7, 2.0, 2.08, '#2e6b3e', '#f3f0e6');
      face(-0.7, -0.62, 0.9, -0.42, 2.08, '#3d8050');
      return;
    }
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    for (const [f, r] of [[-1.25, -0.7], [1.3, -0.7], [1.3, 0.7], [-1.25, 0.7]]) {
      const x = this.sx(k.x + ca * f - sa * r + 0.3);
      const y = this.sy(k.y + sa * f + ca * r + 0.22);
      if (f === -1.25 && r === -0.7) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.fill();
    // tyres
    for (const [wf, wr] of [[0.8, -0.6], [0.8, 0.6], [-0.78, -0.6], [-0.78, 0.6]]) block(wf - 0.26, wr - 0.13, wf + 0.26, wr + 0.13, 0.02, 0.4, '#333333', '#1a1a1a');
    // body, with the stripe showing on its side band
    face(-1.2, -0.62, 1.25, 0.62, 0.3, '#c9c3b0');
    face(-1.2, -0.62, 1.25, 0.62, 0.46, opts.stripe ?? '#2f6b2a');
    face(-1.2, -0.62, 1.25, 0.62, 0.56, '#c9c3b0');
    face(-1.2, -0.62, 1.25, 0.62, 0.72, '#f3f0e6');
    // bumpers, lights (tail lights brighten when braking)
    face(1.2, -0.5, 1.3, 0.5, 0.36, '#3a3a3a');
    face(-1.28, -0.5, -1.18, 0.5, 0.36, '#3a3a3a');
    face(1.15, -0.46, 1.25, -0.28, 0.66, '#fff4b8');
    face(1.15, 0.28, 1.25, 0.46, 0.66, '#fff4b8');
    const tail = opts.brake ? '#ff4d3d' : '#a8322a';
    face(-1.25, -0.48, -1.15, -0.3, 0.64, tail);
    face(-1.25, 0.3, -1.15, 0.48, 0.64, tail);
    // hood, floor, seat and backrest, dash
    block(0.55, -0.55, 1.2, 0.55, 0.72, 0.82, '#e9e5d8', '#d2ccba');
    face(-0.2, -0.5, 0.52, 0.5, 0.73, '#2f2f2f');
    block(-0.55, -0.52, -0.12, 0.52, 0.72, 1.0, '#4a4a4a', '#2b2b2b');
    block(-0.62, -0.52, -0.5, 0.52, 1.0, 1.42, '#4f4f4f', '#2b2b2b');
    block(0.4, -0.52, 0.55, 0.52, 0.72, 1.02, '#2a2a2a', '#1e1e1e');
    // the bag of clubs, heads poking out
    block(-1.12, -0.24, -0.86, 0.24, 0.72, 1.55, '#1d5fa8', '#123f72');
    for (const [hf, hr] of [[-1.04, -0.12], [-0.94, 0.1], [-1.02, 0.12], [-0.93, -0.1]]) face(hf - 0.04, hr - 0.04, hf + 0.04, hr + 0.04, 1.65, '#d8dadf');
    // the driver
    if (driver) {
      block(-0.42, -0.5, -0.12, -0.08, 1.0, 1.55, driver.shirt, shadeHex(driver.shirt, 0.75));
      block(-0.36, -0.42, -0.18, -0.16, 1.55, 1.8, driver.skin, shadeHex(driver.skin, 0.8));
      block(-0.38, -0.44, -0.12, -0.14, 1.8, 1.86, '#f4f4f0', '#d8d8d2');
      face(-0.14, -0.38, -0.02, -0.2, 1.83, '#f4f4f0');
      // arms out to the wheel
      ctx.fillStyle = driver.skin;
      for (const r of [-0.42, -0.16]) {
        const [x0, y0] = P(-0.18, r, 1.4);
        const [x1, y1] = P(0.38, -0.27, 1.12);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = Math.max(1.5, 0.09 * S);
        ctx.strokeStyle = driver.skin;
        ctx.stroke();
      }
    }
    // posts and the roof
    ctx.strokeStyle = '#6c6c6c';
    ctx.lineWidth = Math.max(1.5, 0.07 * S);
    for (const [f, r] of [[0.55, -0.56], [0.55, 0.56], [-0.6, -0.56], [-0.6, 0.56]]) {
      ctx.beginPath();
      ctx.moveTo(...P(f, r, 0.72));
      ctx.lineTo(...P(f, r, 2.0));
      ctx.stroke();
    }
    if (part === 'all') {
      block(-0.78, -0.7, 0.98, 0.7, 2.0, 2.08, '#2e6b3e', '#f3f0e6');
      face(-0.7, -0.62, 0.9, -0.42, 2.08, '#3d8050');
    }
  }

  /** The pin and its flag, as pixel art. */
  private flag() {
    const g = this.game;
    this.pixelArt(g.pin.x, g.pin.y, 96, 150, () => this.paintFlag());
  }

  private paintFlag() {
    const g = this.game;
    const ctx = this.ctx;
    const S = this.S;
    const X = this.sx(g.pin.x);
    const Y = this.sy(g.pin.y);
    const top = this.sy(g.pin.y, 2.2);
    ctx.strokeStyle = '#eeeeee';
    ctx.lineWidth = Math.max(1.5, 0.05 * S);
    ctx.beginPath();
    ctx.moveTo(X, Y);
    ctx.lineTo(X, top);
    ctx.stroke();
    // the flag streams downwind
    const wl = Math.hypot(g.wind.x, g.wind.y);
    const dir = wl > 0.3 ? Math.sign(g.wind.x || 1) : 1;
    const fl = Math.max(8, 0.7 * S) * (0.6 + Math.min(1, wl / 6) * 0.4);
    const wave = Math.sin(g.time * (3 + wl)) * 0.12 * fl;
    ctx.fillStyle = '#f4d03f';
    ctx.beginPath();
    ctx.moveTo(X, top);
    ctx.quadraticCurveTo(X + dir * fl * 0.5, top + wave, X + dir * fl, top + Math.max(3, 0.25 * S) + wave);
    ctx.lineTo(X, top + Math.max(6, 0.5 * S));
    ctx.closePath();
    ctx.fill();
    if (S > 10) {
      ctx.fillStyle = '#1b2a12';
      ctx.font = `bold ${Math.round(0.28 * S)}px system-ui, sans-serif`;
      ctx.fillText(String(g.hole + 1), X + dir * fl * 0.22 - (dir < 0 ? 0.2 * S : 0), top + 0.32 * S);
    }
  }

  /** The clubhouse, as pixel art: it never changes, so it's finished once and kept. */
  private clubhouse() {
    const ch = this.course.clubhouse;
    const bw = 2 * Math.ceil(((ch.w + 3) / 2) * ART_PPM);
    const bh = 2 * Math.ceil((ch.h / 2 + 3.6 * ZF + 3 * ZF + 2.5) * ART_PPM);
    this.pixelArt(ch.x, ch.y, bw, bh, () => this.paintClubhouse(), { get: () => this.clubhouseArt, set: (s) => (this.clubhouseArt = s) });
  }
  private clubhouseArt: CachedSprite | undefined;

  private paintClubhouse() {
    const ch = this.course.clubhouse;
    const ctx = this.ctx;
    const S = this.S;
    const x0 = this.sx(ch.x - ch.w / 2);
    const x1 = this.sx(ch.x + ch.w / 2);
    const W = x1 - x0;
    const yb = this.sy(ch.y + ch.h / 2);
    const yt = this.sy(ch.y - ch.h / 2);
    const wall = 3.6 * S * ZF;
    const ridge = 3 * S * ZF;
    const eave = 0.7 * S;
    // front wall (south face): siding, windows, a door under a porch roof
    ctx.fillStyle = '#efe6cf';
    ctx.fillRect(x0, yb - wall, W, wall);
    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    for (let y = yb - wall + 0.45 * S; y < yb; y += 0.45 * S) ctx.fillRect(x0, y, W, Math.max(1, 0.05 * S));
    ctx.fillStyle = '#6b5a44';
    ctx.fillRect(x0, yb - Math.max(2, 0.25 * S), W, Math.max(2, 0.25 * S));
    for (let i = 0; i < 8; i++) {
      if (i === 3 || i === 4) continue;
      const wx = x0 + ((i + 0.5) / 8) * W;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(wx - 1.05 * S, yb - wall * 0.78, 2.1 * S, wall * 0.48);
      ctx.fillStyle = '#4a6d8c';
      ctx.fillRect(wx - 0.9 * S, yb - wall * 0.75, 1.8 * S, wall * 0.42);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(wx - 0.9 * S, yb - wall * 0.75, 0.5 * S, wall * 0.42);
    }
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(this.sx(ch.x) - 1.4 * S, yb - wall * 0.72, 2.8 * S, wall * 0.72);
    ctx.fillStyle = '#d4b26a';
    ctx.fillRect(this.sx(ch.x) + 0.8 * S, yb - wall * 0.38, 0.25 * S, 0.25 * S);
    // the roof: two slopes up to a ridge (the north one catches the light)
    const top = yt - wall - ridge;
    const mid = (yt + yb) / 2 - wall - ridge;
    ctx.fillStyle = '#6e2f22';
    ctx.beginPath();
    ctx.moveTo(x0 - eave, yb - wall + eave * 0.4);
    ctx.lineTo(x1 + eave, yb - wall + eave * 0.4);
    ctx.lineTo(x1 + eave * 0.6, mid);
    ctx.lineTo(x0 - eave * 0.6, mid);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#9c4634';
    ctx.beginPath();
    ctx.moveTo(x0 - eave * 0.6, mid);
    ctx.lineTo(x1 + eave * 0.6, mid);
    ctx.lineTo(x1 + eave, top + ridge * 0.3);
    ctx.lineTo(x0 - eave, top + ridge * 0.3);
    ctx.closePath();
    ctx.fill();
    // shingle rows
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    for (let k = 1; k < 6; k++) {
      const y = mid + ((yb - wall + eave * 0.4 - mid) * k) / 6;
      ctx.beginPath();
      ctx.moveTo(x0 - eave, y);
      ctx.lineTo(x1 + eave, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#4a1f17';
    ctx.lineWidth = Math.max(1.5, 0.12 * S);
    ctx.beginPath();
    ctx.moveTo(x0 - eave * 0.6, mid);
    ctx.lineTo(x1 + eave * 0.6, mid);
    ctx.stroke();
    // chimney and a sign over the door
    ctx.fillStyle = '#8a7a6a';
    ctx.fillRect(x0 + W * 0.78, mid - 1.6 * S * ZF, 1.2 * S, 1.8 * S * ZF);
    if (S > 6) {
      const sw = 8 * S;
      ctx.fillStyle = '#1f4d2b';
      ctx.fillRect(this.sx(ch.x) - sw / 2, yb - wall - 0.2 * S, sw, 1.1 * S);
      ctx.fillStyle = '#f4d03f';
      ctx.font = `bold ${Math.round(0.75 * S)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(this.course.name.toUpperCase(), this.sx(ch.x), yb - wall + 0.68 * S);
      ctx.textAlign = 'start';
    }
  }

  /**
   * The ball, hand-pixelled: a 7 × 7 sprite (outline, white, a highlight top-left, a shaded
   * underside), scaled to the ball's size on screen. `ring`: someone else's ball, outlined in their
   * colour.
   */
  private ball(x: number, y: number, lift: number, ring?: string) {
    const ctx = this.ctx;
    const r = Math.max(2.2, 0.06 * this.S) * (1 + Math.min(lift, 30) * 0.02);
    const px = (r * 2) / 5;
    const X = this.sx(x) - 3.5 * px;
    const Y = this.sy(y, lift) - 3.5 * px;
    const ink: Record<string, string> = { o: ring ?? '#2a2f36', w: '#f4f4f0', h: '#ffffff', s: '#c4c9d0' };
    BALL_ART.forEach((row, j) => {
      for (let i = 0; i < 7; i++) {
        const c = row[i];
        if (c === '.') continue;
        ctx.fillStyle = ink[c];
        ctx.fillRect(X + i * px, Y + j * px, px + 0.25, px + 0.25);
      }
    });
  }

  // --- disc golf ---------------------------------------------------------------------------

  /** Where your ball or disc lies (or flies). */
  private lie(x: number, y: number, lift: number) {
    const dg = this.dg;
    if (!dg) return this.ball(x, y, lift);
    const d = dg.throwInfo?.disc;
    // before the first throw of a hole, your lie is marked with a mini marker disc
    if (!d || dg.onTee) this.drawDisc(x, y, lift, '#ff8c42', 0.55);
    else this.drawDisc(x, y, lift, d.color, 1, dg.flight?.bank ?? 0);
  }

  /** A disc seen from above at a slant: a squashed circle with a rim, its flight plate shaded. */
  private drawDisc(x: number, y: number, lift: number, color: string, size = 1, bank = 0) {
    const ctx = this.ctx;
    const S = this.S;
    const r = Math.max(2.6, 0.16 * S) * size * (1 + Math.min(lift, 30) * 0.015);
    const X = this.sx(x);
    const Y = this.sy(y, lift);
    // banked, it shows more of its face
    const ry = r * (0.55 + Math.min(0.35, Math.abs(Math.sin(bank)) * 0.5));
    ctx.save();
    ctx.translate(X, Y);
    ctx.rotate(bank * 0.35);
    ctx.fillStyle = shadeHex(color, 0.55);
    ctx.beginPath();
    ctx.ellipse(0, r * 0.12, r, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, 0, r, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    // the flight plate and a glint
    ctx.fillStyle = shadeHex(color, 0.85);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.62, ry * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(-r * 0.55, -ry * 0.55, Math.max(1, r * 0.35), Math.max(1, ry * 0.2));
    ctx.strokeStyle = 'rgba(20,24,20,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, r, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** A hole's concrete tee pad, laid along its line of play, with the hole number painted on. */
  private teePad(x: number, y: number, dx: number, dy: number, num: number) {
    const ctx = this.ctx;
    const S = this.S;
    const corner = (along: number, side: number): [number, number] => [this.sx(x + dx * along - dy * side), this.sy(y + dy * along + dx * side)];
    const pad = [corner(-1.2, -0.85), corner(2.6, -0.85), corner(2.6, 0.85), corner(-1.2, 0.85)];
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    pad.forEach(([px, py], i) => (i ? ctx.lineTo(px + 1.5, py + 2) : ctx.moveTo(px + 1.5, py + 2)));
    ctx.fill();
    ctx.fillStyle = '#bdb8aa';
    ctx.strokeStyle = '#8c887b';
    ctx.lineWidth = Math.max(1, 0.06 * S);
    ctx.beginPath();
    pad.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (S > 9) {
      const [nx, ny] = corner(-0.55, 0);
      ctx.fillStyle = '#5d5a51';
      ctx.font = `bold ${Math.round(0.7 * S)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(num), nx, ny);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }
  }

  /** The basket, as pixel art: pole, cage, chains and the yellow band on top. */
  private basket() {
    const g = this.game;
    this.pixelArt(g.pin.x, g.pin.y, 72, 130, () => this.paintBasket());
  }

  private paintBasket() {
    const g = this.game;
    const ctx = this.ctx;
    const S = this.S;
    const px = g.pin.x;
    const py = g.pin.y;
    const X = this.sx(px);
    const Y = (z: number) => this.sy(py, z);
    const w = 0.31 * S;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(X + 0.15 * S, Y(0), 0.42 * S, 0.16 * S, 0, 0, Math.PI * 2);
    ctx.fill();
    // the pole
    ctx.fillStyle = '#8e959c';
    ctx.fillRect(X - 0.035 * S, Y(1.45), 0.07 * S, Y(0) - Y(1.45));
    // the chains, hanging from the band in toward the pole
    ctx.strokeStyle = '#c3c9ce';
    ctx.lineWidth = Math.max(1, 0.025 * S);
    const sway = Math.sin(g.time * 1.7) * 0.01 * S * Math.min(1, Math.hypot(g.wind.x, g.wind.y) / 4);
    for (let i = -4; i <= 4; i++) {
      const f = i / 4;
      ctx.beginPath();
      ctx.moveTo(X + f * w * 0.95, Y(1.38));
      ctx.quadraticCurveTo(X + f * w * 0.55 + sway, Y(0.95), X + f * w * 0.18 + sway, Y(0.66));
      ctx.stroke();
    }
    // the cage (tray) under them
    ctx.fillStyle = '#d5dadf';
    ctx.fillRect(X - w, Y(0.62), w * 2, Y(0.4) - Y(0.62));
    ctx.fillStyle = '#9aa1a8';
    for (let i = -3; i <= 3; i++) ctx.fillRect(X + (i / 3.4) * w - 0.5, Y(0.62), Math.max(1, 0.03 * S), Y(0.4) - Y(0.62));
    ctx.fillStyle = '#eef1f3';
    ctx.fillRect(X - w * 1.05, Y(0.64), w * 2.1, Math.max(1.5, 0.05 * S));
    // a disc in it (holed out)
    if (g.mode === 'holed' && this.dg?.throwInfo) {
      ctx.fillStyle = this.dg.throwInfo.disc.color;
      ctx.fillRect(X - w * 0.6, Y(0.7), w * 1.2, Math.max(2, 0.08 * S));
    }
    // the band on top
    ctx.fillStyle = '#f4d03f';
    ctx.fillRect(X - w * 1.05, Y(1.46), w * 2.1, Y(1.36) - Y(1.46));
    ctx.fillStyle = '#c9a722';
    ctx.fillRect(X - w * 1.05, Y(1.38), w * 2.1, Math.max(1, 0.025 * S));
    if (S > 12) {
      ctx.fillStyle = '#1b2a12';
      ctx.font = `bold ${Math.round(0.09 * S)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(String(g.hole + 1), X, Y(1.385));
      ctx.textAlign = 'start';
    }
  }

  /**
   * You, as a disc golfer: a disc in hand at your side while you walk, held out in front at the
   * lie, drawn back across your body as you reach back (the drag), and the arm out front after
   * the release.
   */
  private thrower(g: DiscGame) {
    const p = g.player;
    const fx = Math.cos(p.face);
    const fy = Math.sin(p.face);
    const side = fx >= 0 ? 1 : -1;
    const bob = p.moving ? Math.sin(p.anim * 13) * 1.2 : 0;
    const color = g.mode === 'address' ? g.bagDisc.color : (g.throwInfo?.disc ?? g.bagDisc).color;
    // your right hand's side (y runs south, so facing east it's south of you)
    const rx = -fy;
    const ry = fx;
    const fhNow = g.mode === 'follow' || g.mode === 'result' ? (g.throwInfo?.forehand ?? false) : g.throwStyle === 'rhfh';
    // backhand: across your body and back; forehand: out to your right side and back
    const reach = (b: number) =>
      fhNow
        ? { x: fx * 6 - fx * 14 * b + rx * (6 + 8 * b), y: -31 + fy * 3 - fy * 6 * b + ry * 3 * b + 3 * b }
        : { x: fx * 7 - fx * 22 * b - fy * 4 * b, y: -33 + fy * 3 - fy * 9 * b - 2 * b };
    const after = (t: number) => {
      const k = Math.min(1, t / 0.35);
      return fhNow ? { x: fx * (14 - 4 * k) - rx * 5 * k, y: -31 + fy * 6 + 6 * k } : { x: fx * (15 - 3 * k) + fy * 3, y: -33 + fy * 7 + 7 * k };
    };
    let hand: { x: number; y: number; disc?: string; behind?: boolean };
    const b = this.swing.state !== 'idle' ? this.swing.b : 0;
    // (reached back while facing the camera, the disc is behind you; a forehand's is hidden when
    // your right side faces away)
    const behind = fhNow ? ry < -0.5 && b > 0.25 : fy > 0.3 && b > 0.25;
    if (g.mode === 'address') hand = { ...reach(b), disc: color, behind };
    else if (this.practicing()) hand = this.swing.state !== 'idle' ? { ...reach(b), disc: color, behind } : { ...after(this.practiceT), disc: color };
    else if (g.mode === 'follow' || g.mode === 'result') hand = after(g.mode === 'result' ? 1 : this.follow);
    else hand = { x: side * 9, y: -26 + bob, disc: color };
    this.figure(this.man, p.x, p.y, p.face, p.moving, p.running, p.anim, null, null, hand);
  }

  /** The disc panel at your lie: which disc, its flight numbers and range, the angle you've dialled in. */
  private discPanel(g: DiscGame) {
    const d = g.bagDisc;
    const putt = g.isPutt();
    this.set('club', `${esc(d.name)} <small style="opacity:.7;font-weight:500">${d.kind}</small>`);
    this.set('csub', putt ? `Putt · ${Math.round(g.pinDist() * M2FT)} ft to the chains` : `${d.speed} / ${d.glide} / ${d.turn} / ${d.fade} · about ${Math.round(d.target * M2FT)} ft`);
    const hz = Math.round(g.hyzer);
    const how = putt ? 'Putt' : g.forehand ? 'Forehand' : 'Backhand';
    this.set('lie', `${how} <b>R</b> · ${hz > 0 ? `Hyzer ${hz}°` : hz < 0 ? `Anhyzer ${-hz}°` : 'Flat'} <b>W/S</b>`);
    this.el.spinrow.style.display = 'none';
    const kids = this.el.clist.children;
    for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('on', i === g.club);
  }

  // --- the HUD -----------------------------------------------------------------------------

  private buildHud() {
    const d = document.createElement('div');
    d.id = 'golf-hud';
    d.innerHTML = `
      <div class="g-panel g-card"><div class="g-top"><span data-g="hole"></span><span data-g="par"></span><span data-g="len"></span></div>
        <div class="g-row"><span>Stroke</span><b data-g="stroke"></b></div>
        <div class="g-row"><span>Score</span><b data-g="score"></b></div>
        <div class="g-row"><span>${this.discMode ? 'Disc → basket' : 'Ball → pin'}</span><b data-g="pin"></b></div>
        <div class="g-row"><span>${this.discMode ? 'You → disc' : 'You → ball'}</span><b data-g="you"></b></div></div>
      <div class="g-panel g-map"><canvas width="480" height="480"></canvas><div class="g-wind"><span data-g="warrow">↑</span><span data-g="wind"></span></div></div>
      <div class="g-panel g-club" data-g="clubp"><div data-g="club" class="g-cname"></div><div data-g="csub" class="g-csub"></div><div data-g="lie" class="g-lie"></div><div class="g-spin" data-g="spinrow"><div class="g-spinball" data-act="spinball" title="Spin: click the ball (or W/S)"><i data-g="spindot"></i></div><span data-g="spintxt"></span></div><div data-g="clist" class="g-clist"></div></div>
      <div class="g-meter" data-g="meter"><div data-g="fill"></div><i></i></div>
      <div class="g-trace" data-g="trace"><canvas width="220" height="520"></canvas><div class="g-trace-txt" data-g="tracetxt"></div><button class="g-tips-btn" data-act="tips" title="Swing tips (H)">? Tips</button></div>
      <div class="g-prompt" data-g="prompt"></div>
      <div class="g-fb" data-g="fb"></div>
      <div class="g-big" data-g="big"></div>
      <div class="g-touch" data-g="touch"></div>
      <button class="g-menu-btn" data-g="menubtn" aria-label="Menu">☰</button>
      <div class="g-watch" data-g="watchbar"></div>
      <div class="g-overlay" data-g="sc"></div>
      <div class="g-overlay" data-g="tips">${this.discMode ? DISC_TIPS_HTML : TIPS_HTML}</div>
      <div class="g-overlay g-bigmap" data-g="bigmap" data-act="map"><div class="g-sheet wide"><h2>${esc(this.title)} <small>M or click to close</small></h2><canvas width="1000" height="800"></canvas></div></div>
      <div class="g-overlay" data-g="pause"></div>`;
    document.body.appendChild(d);
    this.hud = d;
    d.querySelectorAll<HTMLElement>('[data-g]').forEach((e) => (this.el[e.dataset.g!] = e));
    this.mini = d.querySelector('.g-map canvas')!;
    this.big = d.querySelector('.g-bigmap canvas')!;
    this.traceCv = d.querySelector('.g-trace canvas')!;
    // tapping the minimap opens the full map
    this.mini.style.pointerEvents = 'auto';
    this.mini.addEventListener('click', () => (this.mapOpen = true));
    this.el.clist.innerHTML = this.discMode
      ? DISCS.map((d) => `<span title="${esc(d.name)}" style="box-shadow:inset 0 -3px 0 ${d.color}">${d.id}</span>`).join('')
      : CLUBS.map((c) => `<span>${c.id}</span>`).join('');
    this.el.menubtn.addEventListener('click', () => (this.paused = !this.paused));
    // ⏩ is held, not clicked
    d.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-act="ff"]')) this.ffHeld = true;
    });
    const release = () => (this.ffHeld = false);
    d.addEventListener('pointerup', release);
    d.addEventListener('pointercancel', release);
    d.addEventListener('pointerleave', release);
    d.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (el.id === 'golf-code' && e.key === 'Enter') this.joinRoom((el as HTMLInputElement).value.toUpperCase());
    });
    d.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'spinball') {
        const r = b.getBoundingClientRect();
        const v = 1 - ((e as MouseEvent).clientY - r.top) / r.height; // 0 bottom .. 1 top
        this.game.spin = 0;
        this.game.changeSpin(Math.max(-1, Math.min(1, (v - 0.5) * 2.4)));
        return;
      }
      this.sound.unlock();
      this.act(b.dataset.act!, b);
    });
  }

  private act(a: string, btn?: HTMLElement) {
    const g = this.game;
    if (a === 'resume') this.paused = false;
    else if (a === 'restart') this.restart();
    else if (a === 'exit') this.host.exit();
    else if (a === 'sound') this.sound.on = !this.sound.on;
    else if (a === 'card') this.card = !this.card;
    else if (a === 'address') g.enterAddress();
    else if (a === 'away') g.exitAddress();
    else if (a === 'cart') g.player.inCart ? g.leaveCart() : g.enterCart();
    else if (a === 'ball') g.goToBall();
    else if (a === 'bump') g.greet();
    else if (a === 'tips') this.tipsOpen = !this.tipsOpen;
    else if (a === 'skip') g.skipShot();
    else if (a === 'spin+') g.changeSpin(0.25);
    else if (a === 'spin-') g.changeSpin(-0.25);
    else if (a === 'forehand') this.dg?.toggleForehand();
    else if (a === 'lab') window.open('./disc-lab.html', '_blank', 'noopener');
    else if (a === 'watch') this.cycleWatch();
    else if (a === 'unwatch') this.stopWatching();
    else if (a === 'autowatch') this.autoWatch = !this.autoWatch;
    else if (a === 'hostroom') this.hostRoom();
    else if (a === 'joinroom') this.joinRoom((this.hud.querySelector<HTMLInputElement>('#golf-code')?.value ?? '').toUpperCase());
    else if (a === 'leaveroom') this.leaveRoom();
    else if (a === 'invitelink' && this.net) void invite('golf', this.net.code, 'link', btn);
    else if (a === 'invitecode' && this.net) void invite('golf', this.net.code, 'code', btn);
    else if (a === 'nexthole') this.nextHoleForAll();
    else if (a === 'map') this.mapOpen = !this.mapOpen;
    else if (a === 'club+') g.changeClub(1);
    else if (a === 'club-') g.changeClub(-1);
    else if (a === 'putt+') g.changePutt(1);
    else if (a === 'putt-') g.changePutt(-1);
    else if (a === 'left') g.aimBy(-0.03);
    else if (a === 'right') g.aimBy(0.03);
  }

  /** Sets an element's HTML only when it changed. */
  private set(k: string, html: string) {
    if (this.shown[k] === html) return;
    this.shown[k] = html;
    this.el[k].innerHTML = html;
  }

  private updateHud(dt: number) {
    const g = this.game;
    const h = g.holeInfo();
    const c = g.currentClub;
    this.set('hole', `HOLE ${h.num}`);
    this.set('par', `PAR ${h.par}`);
    this.set('len', g.fmtLong(h.length).toUpperCase());
    this.set('stroke', String(g.strokes + (g.mode === 'holed' || g.mode === 'final' ? 0 : 1)));
    this.set('score', fmtPar(g.toPar()));
    this.set('pin', g.fmtDist(g.pinDist()));
    const you = Math.hypot(g.player.x - g.ball.x, g.player.y - g.ball.y);
    this.set('you', you < ADDRESS_RANGE ? 'here' : g.fmtLong(you));
    // wind: the arrow points where it's blowing
    const ws = Math.hypot(g.wind.x, g.wind.y);
    this.el.warrow.style.transform = `rotate(${Math.atan2(g.wind.y, g.wind.x) + Math.PI / 2}rad)`;
    this.set('wind', `${Math.round(ws * 2.237)} mph`);
    // the club panel
    const addr = g.mode === 'address';
    this.el.clubp.style.display = addr ? 'block' : 'none';
    if (addr && this.dg) this.discPanel(this.dg);
    else if (addr) {
      this.set('club', esc(c.name));
      if (c.putter) this.set('csub', `${PUTT_RANGES[g.puttIdx]} ft stroke · W/S`);
      else this.set('csub', `${Math.round(carryAt(c, g.lieFactor(c)) * M2YD)} yd carry`);
      const lie = g.lie();
      const pen = lie === ROUGH || lie === BUNKER ? ` <i>(${Math.round(g.lieFactor(c) * 100)}%)</i>` : '';
      this.set('lie', `Lie: ${SURF[lie].name}${pen}`);
      // the spin ball: the dot is where the club strikes it (top: topspin, bottom: backspin)
      this.el.spinrow.style.display = c.putter ? 'none' : 'flex';
      if (!c.putter) {
        (this.el.spindot as HTMLElement).style.top = `${50 - g.spin * 34}%`;
        const ctl = g.spinControl();
        const what = g.spin === 0 ? 'No spin' : `${g.spin < 0 ? 'Backspin' : 'Topspin'} ${Math.round(Math.abs(g.spin) * 100)}%`;
        const weak = g.spin !== 0 && ctl < 0.45 ? ` <i>(${lie === ROUGH ? 'rough: little grips' : lie === BUNKER ? 'sand: some grips' : 'this club: not much'})</i>` : '';
        this.set('spintxt', `${what}${weak} · <b>W/S</b>`);
      }
      const kids = this.el.clist.children;
      for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('on', i === g.club);
    }
    // the swing meter
    const swinging = addr && this.swing.state !== 'idle';
    this.el.meter.style.display = addr ? 'block' : 'none';
    (this.el.fill as HTMLElement).style.height = `${Math.min(1.15, this.swing.b) * (100 / 1.15)}%`;
    this.el.meter.classList.toggle('active', swinging);
    // the swing trace: while you swing (or practice), and for a few seconds after
    const sw = this.swing;
    const recent = sw.last !== null && performance.now() - sw.lastAt < 3500;
    const showTrace = (addr || this.practicing() || recent) && sw.trail.length > 1 && (g.mode !== 'free' || this.practice || recent);
    this.el.trace.style.display = showTrace || addr ? 'block' : 'none';
    if (showTrace || addr) this.drawTrace();
    // what to do now
    this.set('prompt', this.prompt());
    const w = this.watched();
    this.el.watchbar.style.display = w ? 'block' : 'none';
    if (w)
      this.set(
        'watchbar',
        `👁 Watching <b>${esc(w.r.s.n)}</b> <span>${isTouch() ? '' : '· <b>C</b> next · <b>Esc</b> back to you'}</span> <button data-act="autowatch">${this.autoWatch ? 'Auto-watch: on' : 'Auto-watch: off'}</button>${isTouch() ? '<button data-act="unwatch">Back</button>' : ''}`,
      );
    this.touchButtons();
    // big text and feedback fade out
    if (this.bigT > 0) {
      this.bigT -= dt;
      if (this.bigT <= 0) this.el.big.classList.remove('show');
    }
    if (this.fbT > 0) {
      this.fbT -= dt;
      if (this.fbT <= 0) this.el.fb.style.opacity = '0';
    }
    this.drawMinimap();
    this.el.sc.style.display = this.card || g.mode === 'final' ? 'grid' : 'none';
    if (this.card || g.mode === 'final') this.set('sc', this.scorecard());
    this.el.bigmap.style.display = this.mapOpen ? 'grid' : 'none';
    this.el.tips.style.display = this.tipsOpen ? 'grid' : 'none';
    if (this.mapOpen) this.drawBigMap();
    this.el.pause.style.display = this.paused ? 'grid' : 'none';
    if (this.paused)
      this.set(
        'pause',
        `<div class="g-sheet"><h2>Paused</h2>${this.roomHtml()}<button data-act="resume">Resume</button><button data-act="card">Scorecard</button><button data-act="tips">${this.discMode ? 'Throwing tips' : 'Swing tips'}</button>${this.discMode ? '<button data-act="lab">Flight lab ↗</button>' : ''}<button data-act="sound">Sound: ${this.sound.on ? 'on' : 'off'}</button><button data-act="restart">Restart round</button><button data-act="exit">← All games</button>
        ${
          this.discMode
            ? '<p class="g-help"><b>Walk</b> WASD (Shift runs) · <b>Cart</b> E · <b>Step up</b> F by your disc · <b>Throw</b> drag down to reach back, then push up · <b>Aim</b> A/D or right-drag · <b>Disc</b> Q/E or wheel · <b>Hyzer</b> W/S · <b>Forehand / backhand</b> R · <b>Look at target</b> hold V · <b>Go to disc</b> T · <b>Scorecard</b> Tab · <b>Map</b> M · <b>Sound</b> N · <b>Fist bump</b> E by a spectator</p>'
            : '<p class="g-help"><b>Walk</b> WASD (Shift runs) · <b>Cart</b> E · <b>Address</b> F by your ball · <b>Swing</b> drag down, then push up · <b>Aim</b> A/D or right-drag · <b>Club</b> Q/E or wheel · <b>Look at target</b> hold V · <b>Go to ball</b> T · <b>Scorecard</b> Tab · <b>Map</b> M · <b>Sound</b> N · <b>Fist bump</b> E by a spectator</p>'
        }</div>`,
      );
  }

  /** The "play with friends" part of the menu. */
  private roomHtml(): string {
    if (!ROOMS_URL) return '';
    const n = this.net;
    const notice = this.netNotice ? `<p class="g-help">${esc(this.netNotice)}</p>` : '';
    if (!n)
      return this.discMode ? '' : `<div class="g-room"><h3>Play with friends</h3><button data-act="hostroom">Host a room</button>
        <div class="g-join"><input id="golf-code" maxlength="6" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false"><button data-act="joinroom">Join</button></div>${notice}</div>`;
    const people = n
      .everyone()
      .map((e) => `<span style="color:${PLAYER_COLORS[e.no % PLAYER_COLORS.length]}">${esc(e.s.n)}</span>`)
      .join(' · ');
    const status = n.role === 'host' ? `${n.everyone().length} playing` : n.connected ? 'connected' : n.reconnecting ? 'reconnecting…' : 'connecting…';
    return `<div class="g-room"><h3>Room <b class="g-code">${esc(n.code || '…')}</b> <small>${status}</small></h3><p class="g-people">${people}</p>
      ${n.code ? `<div class="g-join"><button data-act="invitelink">${canShare() ? 'Share invite' : 'Copy invite link'}</button><button data-act="invitecode">Copy code</button></div>` : ''}
      ${n.role === 'host' && this.game.holeDone ? '<button data-act="nexthole">Next hole now</button>' : ''}
      <button data-act="leaveroom">${n.role === 'host' ? 'Close room' : 'Leave room'}</button>
      ${n.role === 'host' ? '<p class="g-help">Send friends the invite link (it opens straight into this room), or they can type the code in the golf menu. Everyone plays the same hole at once; the next hole starts when all have holed out.</p>' : ''}</div>`;
  }

  private prompt(): string {
    const g = this.game;
    const touch = isTouch();
    if (this.paused) return '';
    if (g.mode === 'address' && this.dg) {
      if (this.swing.state !== 'idle') return 'Push UP to throw';
      return touch
        ? 'Drag DOWN to reach back, then UP to throw · ◀ ▶ aim'
        : 'Drag DOWN to reach back, push UP to throw · <b>A/D</b> aim · <b>Q/E</b> disc · <b>W/S</b> hyzer · <b>R</b> forehand · hold <b>V</b> to look · <b>F</b> step away';
    }
    if (g.mode === 'address') {
      if (this.swing.state !== 'idle') return 'Push UP through the ball to strike';
      return touch
        ? 'Drag DOWN to take it back, then UP to strike · ◀ ▶ aim'
        : `Drag DOWN to take it back, push UP to strike · <b>A/D</b> aim · <b>Q/E</b> club · <b>W/S</b> ${g.currentClub.putter ? 'putt length' : 'spin'} · hold <b>V</b> to look · <b>F</b> step away`;
    }
    if (this.watch !== null) return '';
    if (g.mode === 'follow') return touch ? 'Hold ⏩ to speed up · <b>Skip</b> to jump ahead' : 'Hold <b>Space</b> (or click) to fast-forward · <b>Enter</b> to skip';
    if (g.mode !== 'free') return '';
    if (g.holeDone && this.net) {
      const waiting = [...this.net.others.values()].filter((r) => r.s.hole === g.hole && r.s.sc[g.hole] == null).map((r) => esc(r.s.n));
      return waiting.length ? `Holed out · waiting for ${waiting.join(', ')}${touch ? '' : ' · <b>C</b> to watch'}` : 'Everyone\'s in · next hole coming up';
    }
    if (g.player.inCart) return touch ? 'Drag to drive' : '<b>WASD</b> drive · <b>Space</b> horn · <b>E</b> get out';
    if (g.canAddress()) return this.discMode ? (touch ? 'Tap <b>Throw</b>' : '<b>F</b> step up to your disc') : touch ? 'Tap <b>Address</b>' : '<b>F</b> address the ball';
    if (g.nearCart()) return touch ? 'Tap <b>Cart</b> to drive' : '<b>E</b> get in the cart';
    if (g.fanNear(g.player.x, g.player.y, 1.8) >= 0) return touch ? 'Tap 👊 for a fist bump' : '<b>E</b> fist bump';
    const thing = this.discMode ? 'disc' : 'ball';
    return touch ? `Drag to walk · <b>${this.discMode ? 'Disc' : 'Ball'}</b> jumps to your ${thing}` : `<b>WASD</b> walk · <b>Shift</b> run · <b>T</b> go to your ${thing} · <b>M</b> map · <b>Esc</b> menu`;
  }

  private touchButtons() {
    if (!isTouch()) return;
    const g = this.game;
    let html = '';
    if (g.mode === 'follow') html = `<button data-act="ff" class="wide">⏩</button><button data-act="skip" class="wide">Skip</button>`;
    else if (g.mode === 'address') {
      html = `<button data-act="left">◀</button><button data-act="right">▶</button><button data-act="club-">−</button><button data-act="club+">+</button>`;
      if (this.discMode) html += `<button data-act="spin+">Hyzer</button><button data-act="spin-">Anhyzer</button><button data-act="forehand">${this.dg?.forehand ? 'BH' : 'FH'}</button>`;
      else if (!g.currentClub.putter) html += `<button data-act="spin+">Top</button><button data-act="spin-">Back</button>`;
      else html += `<button data-act="putt-">ft−</button><button data-act="putt+">ft+</button>`;
      html += `<button data-act="away" class="wide">Step away</button>`;
    } else if (g.mode === 'free') {
      if (g.canAddress()) html += `<button data-act="address" class="wide hot">${this.discMode ? 'Throw' : 'Address'}</button>`;
      if (g.player.inCart || g.nearCart()) html += `<button data-act="cart" class="wide">${g.player.inCart ? 'Get out' : 'Cart'}</button>`;
      if (!g.player.inCart && !g.nearCart() && g.fanNear(g.player.x, g.player.y, 1.8) >= 0) html += `<button data-act="bump">👊</button>`;
      html += `<button data-act="ball" class="wide">${this.discMode ? 'Disc' : 'Ball'}</button>`;
      if (this.net?.others.size) html += `<button data-act="watch" class="wide">👁</button>`;
    }
    this.set('touch', html);
  }

  private drawMinimap() {
    const g = this.game;
    const h = g.holeInfo();
    const m = this.mini;
    const x = m.getContext('2d')!;
    // fit the current hole (tee to green, plus your ball and you)
    const pts = [...h.path.map(([px, py]) => ({ x: px, y: py })), { x: g.ball.x, y: g.ball.y }];
    let x0 = Math.min(...pts.map((q) => q.x)) - 30;
    let x1 = Math.max(...pts.map((q) => q.x)) + 30;
    let y0 = Math.min(...pts.map((q) => q.y)) - 30;
    let y1 = Math.max(...pts.map((q) => q.y)) + 30;
    const span = Math.max(x1 - x0, y1 - y0);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    x0 = cx - span / 2;
    x1 = cx + span / 2;
    y0 = cy - span / 2;
    y1 = cy + span / 2;
    const k = m.width / span;
    const mpp = this.course.w / this.overview.width;
    x.clearRect(0, 0, m.width, m.height);
    x.imageSmoothingEnabled = true;
    x.drawImage(this.overview, x0 / mpp, y0 / mpp, span / mpp, span / mpp, 0, 0, m.width, m.height);
    // markers are drawn in a 200-unit space, scaled up to the canvas's real resolution
    const u = m.width / 200;
    x.save();
    x.scale(u, u);
    const P = (wx: number, wy: number): [number, number] => [((wx - x0) * k) / u, ((wy - y0) * k) / u];
    if (g.mode === 'address') {
      const pv = this.previewData();
      x.strokeStyle = 'rgba(255,255,255,0.85)';
      x.setLineDash([4, 3]);
      x.beginPath();
      x.moveTo(...P(g.ball.x, g.ball.y));
      x.lineTo(...P(pv.end.x, pv.end.y));
      x.stroke();
      x.setLineDash([]);
      x.strokeStyle = '#f4d03f';
      x.beginPath();
      x.arc(...P(pv.end.x, pv.end.y), 4, 0, Math.PI * 2);
      x.stroke();
    }
    // the flag
    const [fx, fy] = P(g.pin.x, g.pin.y);
    x.strokeStyle = '#fff';
    x.beginPath();
    x.moveTo(fx, fy);
    x.lineTo(fx, fy - 10);
    x.stroke();
    x.fillStyle = '#f4d03f';
    x.fillRect(fx, fy - 10, 6, 4);
    // cart, ball, you
    const [kx, ky] = P(g.cart.x, g.cart.y);
    x.fillStyle = '#efece2';
    x.fillRect(kx - 2.5, ky - 2.5, 5, 5);
    const [bx, by] = P(g.ball.x, g.ball.y);
    x.fillStyle = '#fff';
    x.strokeStyle = '#000';
    x.beginPath();
    x.arc(bx, by, 3, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    this.othersOnMap(x, P, 1);
    const [ux, uy] = P(g.player.x, g.player.y);
    x.save();
    x.translate(ux, uy);
    x.rotate(g.player.face + Math.PI / 2);
    x.fillStyle = '#4dabf7';
    x.strokeStyle = '#000';
    x.beginPath();
    x.moveTo(0, -6);
    x.lineTo(4.5, 4.5);
    x.lineTo(0, 2);
    x.lineTo(-4.5, 4.5);
    x.closePath();
    x.fill();
    x.stroke();
    x.restore();
    x.restore();
  }

  /**
   * Your swing as you made it: the drag drawn top to bottom (down is further back), with the
   * straight band, the full-power line and the impact line. The way down is coloured by how far
   * it drifted: green straight, yellow a fade or draw, red a slice or hook.
   */
  private drawTrace() {
    const cv = this.traceCv;
    const x = cv.getContext('2d')!;
    const W = cv.width;
    const H = cv.height;
    const sw = this.swing;
    const Y0 = -0.35;
    const Y1 = 1.2;
    const py = (y: number) => ((y - Y0) / (Y1 - Y0)) * H;
    const px = (v: number) => W / 2 + Math.max(-1.6, Math.min(1.6, v)) * W * 0.28;
    x.clearRect(0, 0, W, H);
    // overswing zone, the straight band, the middle
    x.fillStyle = 'rgba(255,85,51,0.18)';
    x.fillRect(0, py(1), W, H - py(1));
    x.fillStyle = 'rgba(105,219,124,0.16)';
    x.fillRect(px(-0.18), 0, px(0.18) - px(-0.18), H);
    x.strokeStyle = 'rgba(255,255,255,0.35)';
    x.setLineDash([6, 6]);
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(W / 2, 0);
    x.lineTo(W / 2, H);
    x.stroke();
    x.setLineDash([]);
    // the full-power line and where impact is (where you started)
    x.font = 'bold 20px system-ui, sans-serif';
    x.fillStyle = 'rgba(255,255,255,0.8)';
    x.fillRect(0, py(1) - 1.5, W, 3);
    x.fillText('full', 8, py(1) - 8);
    x.fillStyle = '#f4d03f';
    x.fillRect(0, py(0) - 1.5, W, 3);
    x.fillText('impact', 8, py(0) - 8);
    x.fillStyle = 'rgba(255,255,255,0.55)';
    x.font = 'bold 18px system-ui, sans-serif';
    x.textAlign = 'right';
    x.fillText(this.discMode ? 'left' : 'hook', px(-0.9) + 30, H - 10);
    x.textAlign = 'left';
    x.fillText(this.discMode ? 'right' : 'slice', px(0.9) - 30, H - 10);
    // the drag: back in blue, down coloured by drift
    const t = sw.trail;
    x.lineCap = 'round';
    x.lineWidth = 7;
    for (let i = 1; i < t.length; i++) {
      const a = t[i - 1];
      const b = t[i];
      const drift = Math.abs(b.x);
      x.strokeStyle = !b.down ? '#8ecae6' : drift < 0.18 ? '#69db7c' : drift < 0.6 ? '#ffd43b' : '#ff6b6b';
      x.beginPath();
      x.moveTo(px(a.x), py(a.y));
      x.lineTo(px(b.x), py(b.y));
      x.stroke();
    }
    const end = t[t.length - 1];
    if (end) {
      x.fillStyle = '#fff';
      x.beginPath();
      x.arc(px(end.x), py(end.y), 8, 0, Math.PI * 2);
      x.fill();
    }
    // what it came to
    let txt = '';
    if (sw.state === 'back') txt = this.discMode ? 'Reach back…' : 'Backswing…';
    else if (sw.state === 'down') txt = this.discMode ? 'Throw!' : 'Through!';
    else if (sw.last) {
      const r = sw.last;
      const tempo = r.tempo < 0.12 ? 'rushed' : r.tempo > 0.6 ? 'too slow' : r.tempo >= 0.18 && r.tempo <= 0.42 ? 'perfect' : 'good';
      const shape = this.discMode
        ? Math.abs(r.err) < 0.18 ? 'clean' : r.err > 0 ? (r.err > 0.6 ? 'way right' : 'a touch right') : r.err < -0.6 ? 'way left' : 'a touch left'
        : Math.abs(r.err) < 0.18 ? 'straight' : r.err > 0 ? (r.err > 0.6 ? 'big slice' : 'fade') : r.err < -0.6 ? 'big hook' : 'draw';
      txt = `${Math.round(Math.min(r.peak, 1.15) * 100)}%${r.peak > 1 ? ' over!' : ''}<br>${tempo} tempo<br>${shape}`;
    } else txt = this.discMode ? 'Your throw' : 'Your swing';
    this.set('tracetxt', txt);
  }

  /** The whole course: every hole numbered, the one you're on picked out, you, your cart and your ball. */
  private drawBigMap() {
    const g = this.game;
    const c = this.course;
    const m = this.big;
    const x = m.getContext('2d')!;
    const k = Math.min(m.width / c.w, m.height / c.h);
    const ox = (m.width - c.w * k) / 2;
    const oy = (m.height - c.h * k) / 2;
    const P = (wx: number, wy: number): [number, number] => [ox + wx * k, oy + wy * k];
    x.clearRect(0, 0, m.width, m.height);
    x.imageSmoothingEnabled = true;
    x.drawImage(this.overview, ox, oy, c.w * k, c.h * k);
    // each hole's line of play, numbered at the tee, flagged at the green
    c.holes.forEach((_, i) => {
      const h = g.holeInfo(i);
      const on = i === g.hole;
      x.strokeStyle = on ? 'rgba(244,208,63,0.95)' : 'rgba(255,255,255,0.55)';
      x.lineWidth = on ? 3 : 2;
      x.setLineDash([8, 6]);
      x.beginPath();
      h.path.forEach(([px, py], j) => (j ? x.lineTo(...P(px, py)) : x.moveTo(...P(px, py))));
      x.stroke();
      x.setLineDash([]);
      const [tx, ty] = P(h.tee.x, h.tee.y);
      x.fillStyle = on ? '#f4d03f' : g.scores[i] !== null ? '#9aa39a' : '#ffffff';
      x.strokeStyle = '#1b2a12';
      x.lineWidth = 2;
      x.beginPath();
      x.arc(tx, ty, 13, 0, Math.PI * 2);
      x.fill();
      x.stroke();
      x.fillStyle = '#1b2a12';
      x.font = 'bold 15px system-ui, sans-serif';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(String(h.num), tx, ty + 1);
      const [fx, fy] = P(h.pin.x, h.pin.y);
      x.strokeStyle = '#fff';
      x.beginPath();
      x.moveTo(fx, fy);
      x.lineTo(fx, fy - 18);
      x.stroke();
      x.fillStyle = on ? '#f4d03f' : '#e9e9e9';
      x.fillRect(fx, fy - 18, 10, 7);
    });
    // the clubhouse
    const ch = c.clubhouse;
    const [cx, cy] = P(ch.x - ch.w / 2, ch.y - ch.h / 2);
    x.fillStyle = '#8c3b2a';
    x.fillRect(cx, cy, ch.w * k, ch.h * k);
    // cart, ball, you
    const [kx, ky] = P(g.cart.x, g.cart.y);
    x.fillStyle = '#efece2';
    x.strokeStyle = '#000';
    x.lineWidth = 1.5;
    x.fillRect(kx - 5, ky - 5, 10, 10);
    x.strokeRect(kx - 5, ky - 5, 10, 10);
    const [bx, by] = P(g.ball.x, g.ball.y);
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(bx, by, 5, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    this.othersOnMap(x, P, 2);
    const [ux, uy] = P(g.player.x, g.player.y);
    x.save();
    x.translate(ux, uy);
    x.rotate(g.player.face + Math.PI / 2);
    x.fillStyle = '#4dabf7';
    x.beginPath();
    x.moveTo(0, -11);
    x.lineTo(8, 8);
    x.lineTo(0, 3);
    x.lineTo(-8, 8);
    x.closePath();
    x.fill();
    x.stroke();
    x.restore();
  }

  /** Friends on a map: a dot in their colour for them, a smaller one for their ball. */
  private othersOnMap(x: CanvasRenderingContext2D, P: (wx: number, wy: number) => [number, number], k: number) {
    if (!this.net) return;
    for (const r of this.net.others.values()) {
      const color = PLAYER_COLORS[r.no % PLAYER_COLORS.length];
      x.strokeStyle = '#000';
      x.lineWidth = 1;
      if (r.s.bm !== 'holed') {
        const [bx, by] = P(r.s.bx, r.s.by);
        x.fillStyle = '#fff';
        x.beginPath();
        x.arc(bx, by, 2.5 * k, 0, Math.PI * 2);
        x.fill();
        x.strokeStyle = color;
        x.stroke();
      }
      const [px, py] = P(r.s.x, r.s.y);
      x.fillStyle = color;
      x.strokeStyle = '#000';
      x.beginPath();
      x.arc(px, py, 4.5 * k, 0, Math.PI * 2);
      x.fill();
      x.stroke();
    }
  }

  private scorecard(): string {
    const g = this.game;
    const holes = this.course.holes.map((_, i) => g.holeInfo(i));
    const total = (a: (number | null)[]) => a.reduce<number>((s, v) => s + (v ?? 0), 0);
    const unit = this.discMode ? M2FT : M2YD;
    let t = '<table><tr><th>Hole</th>' + holes.map((h) => `<th>${h.num}</th>`).join('') + '<th>Tot</th></tr>';
    t += `<tr><td><b>${this.discMode ? 'Feet' : 'Yards'}</b></td>` + holes.map((h) => `<td class="dim">${Math.round(h.length * unit)}</td>`).join('') + `<td class="dim">${Math.round(holes.reduce((s, h) => s + h.length, 0) * unit)}</td></tr>`;
    t += '<tr><td><b>Par</b></td>' + holes.map((h) => `<td>${h.par}</td>`).join('') + `<td>${holes.reduce((s, h) => s + h.par, 0)}</td></tr>`;
    // a row for each player (just you, solo)
    const rows = this.net
      ? this.net.everyone().map((e) => ({ name: e.s.n, color: PLAYER_COLORS[e.no % PLAYER_COLORS.length], sc: e.s.sc, st: e.s.st, hole: e.s.hole }))
      : [{ name: 'Score', color: '', sc: g.scores, st: g.strokes, hole: g.hole }];
    for (const r of rows)
      t +=
        `<tr><td><b${r.color ? ` style="color:${r.color};text-shadow:0 0 1px #000"` : ''}>${esc(r.name)}</b></td>` +
        holes
          .map((h, i) => {
            const s = r.sc[i] ?? null;
            if (s === null) return `<td>${i === r.hole && g.mode !== 'final' ? `<i>${r.st}</i>` : '–'}</td>`;
            const d = s - h.par;
            return `<td class="${d < 0 ? 'under' : d > 0 ? 'over' : ''}">${s}</td>`;
          })
          .join('') +
        `<td><b>${total(r.sc)}</b></td></tr>`;
    t += '</table>';
    const done = g.mode === 'final';
    // with friends: who won (lowest total over the holes everyone played)
    let verdict = `${fmtPar(g.toPar())} to par`;
    if (this.net && rows.length > 1) {
      const best = rows.reduce((a, b) => (total(b.sc) < total(a.sc) ? b : a));
      verdict = done ? `${esc(best.name)} wins with ${total(best.sc)}` : `${esc(best.name)} leads`;
    }
    return `<div class="g-sheet wide"><h2>${done ? 'Round complete' : esc(this.title)}</h2>${t}<p class="g-sub">${verdict}</p>
      ${done ? '<button data-act="restart">Play again</button><button data-act="exit">← All games</button>' : '<p class="g-help">Tab to close</p>'}</div>`;
  }
}


/** Your golfer: your operator's face and skin in a polo, khakis and a cap. */
/** Your golfer: your operator's face and skin in a polo, khakis and a cap. */
function golferFor(lead: GunId): Human {
  const op = OPERATORS[lead];
  const polos = ['#1d5fa8', '#c0392b', '#2e8b57', '#6c4ab6', '#e67e22', '#f2f2f2'];
  const shirt = polos[Math.abs([...lead].reduce((s, ch) => s + ch.charCodeAt(0), 0)) % polos.length];
  return artHuman(7, 'golfer', { shirt, pants: '#c9b68a', skin: op.skin });
}

/** A character for the shooter's renderer (only what drawing needs is meaningful). */
function artHuman(id: number, look: string, colors: Human['colors']): Human {
  return {
    id,
    team: 'player',
    kind: 'player',
    name: '',
    look,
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
    colors,
    input: emptyInput(),
  } as Human;
}

/** The swing tips page. */
const TIPS_HTML = `<div class="g-sheet wide g-tips"><h2>Swing tips <small>H or Esc to close</small></h2>
  <h3>The swing</h3>
  <p>Next to your ball press <b>F</b>, then drag: pull <b>down</b> to take the club back, and push <b>up</b> past where you started to hit it. The swing trace beside the power meter draws exactly what you did.</p>
  <h3>Power: how far back</h3>
  <p>How far you pull down sets the power. The <b>white "full" line</b> is a full swing: the club's carry (shown on the club panel) at that. Stop short of it for shorter shots. <b>Past the line is an overswing</b>: a little extra distance, but a random push or pull.</p>
  <h3>Tempo: how fast through</h3>
  <p>The time from the top of your backswing to impact. <b>0.18 to 0.42 seconds is perfect</b> (about "one-and"). Snapping up too fast (under 0.12 s) is <i>rushed</i> and pulls the shot left; dragging it out (over 0.6 s) loses distance and leaks right.</p>
  <h3>Straightness: which way you push</h3>
  <p>Push straight back up the line you pulled down. Drifting <b>right</b> on the way up curves the ball right (a <i>fade</i>, or a <i>slice</i> if it's a lot); drifting <b>left</b> curves it left (a <i>draw</i> or <i>hook</i>). The trace colours the way up: <span style="color:#2f9e44">green</span> straight, <span style="color:#d9a400">yellow</span> curving, <span style="color:#e03131">red</span> a big miss. A slight, repeatable fade or draw is fine: just aim for it.</p>
  <h3>Spin</h3>
  <p>The little ball on the club panel is where the club strikes it: <b>W</b> moves it up (topspin), <b>S</b> down (backspin), or click the ball. <b>Backspin</b> flies a touch higher and checks up when it lands on the fairway or green; a well-struck wedge with full backspin can even zip back. <b>Topspin</b> flies lower and runs out much further: handy into the wind or to chase it onto a green. Wedges spin the most, the driver hardly at all; from the rough most of it is lost, from sand some. It resets each time you address the ball.</p>
  <h3>Clubs and lies</h3>
  <p>The club is picked for the distance when you address the ball; <b>Q/E</b> or the wheel changes it. From the <b>rough</b> you get about 84% of the distance (woods 74%) and it's less predictable; from <b>sand</b> only 62% (the sand wedge 88%). The driver off the deck (not on a tee) is 82%.</p>
  <h3>Wind</h3>
  <p>The aim line shows a shot <b>with no wind</b>: the arrow by the minimap (and the flag) shows which way it's blowing. Into the wind, take more club; with it, less; across it, aim into it. High shots (wedges) drift more.</p>
  <h3>Putting</h3>
  <p>Putts don't fly: they roll, and the line shows the break. <b>W/S</b> picks the stroke length (10 to 80 ft): a full backswing rolls that far on a flat green, so pull back about <b>distance ÷ stroke length</b>. Keep it straight. The cup is a little forgiving: a ball dying near the hole gets drawn in, but one going too fast lips out.</p>
  <h3>Aiming and looking</h3>
  <p><b>A/D</b> (or right-drag) aims; hold <b>Shift</b> for fine aim. Hold <b>V</b> to look at where the shot will land. Practise anywhere: drag when you're not at your ball for a practice swing with the club you're carrying.</p>
</div>`;

/** The throwing tips page (disc golf). */
const DISC_TIPS_HTML = `<div class="g-sheet wide g-tips"><h2>Throwing tips <small>H or Esc to close</small></h2>
  <h3>The throw</h3>
  <p>Next to your disc press <b>F</b> to step up to it, then drag: pull <b>down</b> to reach back, and push <b>up</b> past where you started to throw. The trace beside the power meter draws what you did.</p>
  <h3>Power and tempo</h3>
  <p>How far you reach back sets the power: the <b>white "full" line</b> is a full throw (the panel says about how far each disc goes). Past it you put more on it, but it gets wild. From the top of the reach to the release, <b>0.18 to 0.42 seconds is perfect</b>. Rushing it throws the nose up: the disc stalls and fades hard. Too slow loses distance.</p>
  <h3>Clean release</h3>
  <p>Push straight back up. Drifting <b>right</b> pushes the throw right and rolls the disc over toward anhyzer, so it turns right more; drifting <b>left</b> pulls it left and onto hyzer.</p>
  <h3>The bag: flight numbers</h3>
  <p>To see how any disc flies, at any angle, power and wind, open the <a href="./disc-lab.html" target="_blank" rel="noopener" style="color:inherit">flight lab</a> (also in the pause menu).</p>
  <p>Every disc has four numbers. <b>Speed</b> (1 to 14): how fast it wants to be thrown, and how far it goes. <b>Glide</b>: how long it floats. <b>Turn</b> (0 down to −5): how far it drifts right early on, while it's fast. <b>Fade</b> (0 to 5): how hard it hooks left at the end, as it slows. <b>Q/E</b> or the wheel changes disc; one's picked for the distance when you step up. Putters fly straight and slow; distance drivers go furthest but fade hard if you don't throw them hard enough.</p>
  <h3>Hyzer and anhyzer</h3>
  <p><b>W/S</b> tilts the disc as you release it. <b>Hyzer</b> (W) tips it so it curves the way it fades (left on a backhand) and holds the fade; <b>anhyzer</b> (S) the other way. Use them to bend round trees: the aim line shows the curve.</p>
  <h3>Forehand</h3>
  <p><b>R</b> switches between a backhand and a <b>forehand</b> (sidearm). A forehand spins the disc the other way, so everything flips: it turns <b>left</b> early and fades <b>right</b> at the end, hyzer curves it right and anhyzer left, and drifting right in the throw rolls it onto hyzer. It's the backhand's mirror image: the same distance, curving the other way. Use it for holes that bend right, or to get round a tree on the wrong side. Putts are always the same push.</p>
  <h3>Wind</h3>
  <p>The aim line shows a throw with no wind. A <b>headwind</b> makes every disc act less stable: it turns right more, and an understable disc can flip over. A <b>tailwind</b> makes it fade earlier. Across the wind, aim into it.</p>
  <h3>Putting</h3>
  <p>Inside ${Math.round(18 * 3.28)} ft with a putter, a throw is a <b>putt</b>: flat and from the chest, and a full reach (to the white line) sends it right into the chains. Hit the chains slowly and near the middle: a fast or glancing putt can spit back out. The yellow band, the cage and the pole send it away.</p>
  <h3>Trees, water and out of bounds</h3>
  <p>A trunk knocks the disc down, a canopy swallows it. Water costs a throw, and you play from where it went in; out of bounds costs a throw, and you throw again from where you were.</p>
</div>`;

/** A moment in a swing: where the hands are, and the club from them (angle, length), in the golfer's art space. */
interface SwingPose {
  c: Club;
  hx: number;
  hy: number;
  a: number;
  len: number;
}

/**
 * The swing as a body does it: the hands travel round an arc in front of the chest (so the arms
 * come up and round), and the wrists add a hinge on top: setting on the way back, fully cocked
 * at the top, released through impact, hinging again into the finish. At address the hands hang
 * toward the ball and the club runs from them to it. `th` is how far round the swing is (radians:
 * positive on the backswing, negative through the finish).
 */
function swingPose(c: Club, bx: number, by: number, aim: number, th: number): SwingPose {
  // the chest, which the hands swing round
  const px = 0;
  const py = -37;
  const R = c.putter ? 9 : 11;
  const u0 = Math.atan2(by - py, bx - px);
  const h0x = px + Math.cos(u0) * R;
  const h0y = py + Math.sin(u0) * R;
  const vx = bx - h0x;
  const vy = by - h0y;
  const len = Math.hypot(vx, vy) * (c.putter ? 0.96 : 1);
  const a0 = Math.atan2(vy, vx);
  // which way round takes the club away from the target
  const s = vy * Math.cos(aim) - vx * Math.sin(aim) > 0 ? 1 : -1;
  // a putt is a pendulum of the arms (no wrists); a full swing turns the arms most of the way and hinges the wrists for the rest
  const arm = th * (c.putter ? 1 : 0.72);
  const hinge = c.putter ? 0 : th > 0 ? Math.min(th, 1.6) * 0.55 : Math.max(th, -1.6) * 0.42;
  const ha = u0 + s * arm;
  return { c, hx: px + Math.cos(ha) * R, hy: py + Math.sin(ha) * R, a: a0 + s * (arm + hinge), len };
}

/** A hex colour darker (k < 1) or lighter. */
function shadeHex(hex: string, k: number): string {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** Someone else's shot, flown here from its launch. */
interface Ghost {
  b: Ball;
  fromX: number;
  fromY: number;
  club: Club;
  hole: number;
  wind: { x: number; y: number };
  trail: { x: number; y: number; z: number }[];
  done: boolean;
  doneT: number;
}

/** Something the crowd threw: 0 cup, 1 can, 2 popcorn, 3 tomato, 4 cap. */
interface Junk {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  kind: number;
  rot: number;
  spin: number;
  t: number;
  landed: boolean;
}

/** A bit of ground cover: a grass tuft, a clump of long grass, or a flower. */
interface Decor {
  x: number;
  y: number;
  kind: 0 | 1 | 2;
  /** 0..1, for size, colour and sway */
  v: number;
}
