import { RUN_LENGTH } from '../shared/director';
import { EVOLUTIONS, GUNS, SIDEARM, type GunId } from '../shared/guns';
import { isFlat, type Obstacle } from '../shared/level';
import { carrierName, LEADS, OPERATORS } from '../shared/operators';
import { clamp } from '../shared/math';
import { AFFIX_INFO } from '../shared/elites';
import { RALLY_RADIUS } from '../shared/bosses';
import { applyMeta, buyLead, buyUpgrade, leadUnlocked, newMeta, parseMeta, recordRun, type MetaState } from '../shared/meta';
import { banishChoice, catchUp, chooseUpgrade, PASSIVE_ORDER, PASSIVES, rerollChoices, skipLevelUp } from '../shared/progression';
import { emptyInput, type Ally, type Human, type World } from '../shared/types';
import { botTick } from '../shared/bot';
import { generateLevel } from '../shared/level';
import { loadWorld, saveWorld } from '../shared/save';
import { pack, unpack } from './pack';
import { Broadcaster, SNAPSHOT_EVERY } from '../net/broadcast';
import { Mirror } from '../net/mirror';
import { cleanChat, cleanName, decodeInput, encodeInput, toInputState, type ChatLine, type GuestMsg, type HostMsg, type LobbyPlayer, type NetInput } from '../net/protocol';
import { GuestSession, HostSession, ROOMS_URL, type Guest } from './net';
import { Chat } from './chat';
import { MAX_PLAYERS, party, players, REVIVE_RADIUS, REVIVE_TIME } from '../shared/world';
import { BULLET_Z, createWorld, DT, foot, hasLineOfSight, muzzle, pivot, shotBlocker, shotOrigin, pickupRadius, placeAtFoot, spawnHuman, STAMINA_MAX, statsFor, step } from '../shared/world';
import { GameAudio } from './audio';
import { Effects, WRECK_LIFE } from './effects';
import { LocalInput, STICK_R } from './input';
import { SCOPE_TIME } from '../shared/allies';
import { drawDog, drawDrone, drawDroneShadow, drawSmoke, drawStrike, drawTurret } from './render/allies';
import { drawCorpse, drawHostage, drawHuman } from './render/human';
import { LEASH_RADIUS, MISSIONS, RESCUE_HOLD } from '../shared/missions';
import type { Mission } from '../shared/types';
import { drawTank, drawWreck } from './render/tank';
import { debrisColor, drawCanopies, drawGround, drawObstacle, visible } from './render/level';
import { drawPickups } from './render/pickups';
import { clock, Overlay, type OverlayMode } from './ui';
import { Landing, type GameId } from './landing';
import { invite, inviteFromHash } from './invite';
import { GolfClient } from '../golf/client/golf';

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const input = new LocalInput(canvas);

let world: World | null = null;
let me: Human;
let effects: Effects;
let stage = 0;
let paused = false;
let onTitle = true;
const camera = { x: 0, y: 0 };
let viewW = 0;
let viewH = 0;

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode etc. */
    }
  },
};
let autoFire = store.get('autoFire') !== '0';
/** 'auto' (the default: the squad aims for you, one-handed on touch) or 'manual' twin-stick / mouse aim */
let aimMode: 'manual' | 'auto' = store.get('aimMode') === 'manual' ? 'manual' : 'auto';
input.aimMode = aimMode;

// --- fullscreen (Android / desktop; iPhone Safari doesn't allow it for pages: Add to Home Screen instead)
type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };
const fsRoot = document.documentElement as FsEl;
const fsSupported = !!(fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen);
const isFullscreen = () => !!(document.fullscreenElement || (document as FsDoc).webkitFullscreenElement);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
function toggleFullscreen() {
  const d = document as FsDoc;
  if (isFullscreen()) {
    if (document.exitFullscreen) void document.exitFullscreen();
    else d.webkitExitFullscreen?.();
  } else if (fsRoot.requestFullscreen) void fsRoot.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  else fsRoot.webkitRequestFullscreen?.();
}

/** Medals, field upgrades and unlocked operators, kept between visits. */
const meta: MetaState = parseMeta(store.get('meta'));
if (store.get('meta') === null && store.get('lead') !== null) {
  // played before meta progression existed: a head start, and the operator you were playing stays yours
  meta.medals = 25;
  const was = store.get('lead') as GunId;
  if ((LEADS as string[]).includes(was) && !leadUnlocked(meta, was)) meta.unlocked.push(was);
}
const saveMeta = () => store.set('meta', JSON.stringify(meta));
saveMeta();
/** what the last run earned (shown on the game over screen) */
let lastRun: ReturnType<typeof recordRun> | null = null;
/** this run's medals are in the bank already */
let banked = false;
function bankRun() {
  if (!world || banked || world.runTime < 1) return;
  banked = true;
  lastRun = recordRun(meta, world, me?.prog?.bonus?.medals ?? 0);
  saveMeta();
}

/** co-op teammates the computer plays (ids), for testing co-op before netcode */
const bots = new Set<number>();
/** name-tag colour per player number */
export const PLAYER_COLORS = ['#4dabf7', '#69db7c', '#ffa94d', '#f783ac'];

/** Adds a computer-played teammate next to you (co-op testing). */
function addBot(as: GunId = 'smg'): Human | null {
  if (!world || party(world).length >= MAX_PLAYERS) return null;
  const info = OPERATORS[as];
  const b = spawnHuman(world, { team: 'player', name: `Bot ${party(world).length + 1}`, x: 0, y: 0, guns: [as], shirt: info.shirt, pants: info.pants });
  b.look = `op_${as}`;
  b.colors.skin = info.skin;
  placeAtFoot(b, { x: foot(me).x + 40, y: foot(me).y + 10 });
  bots.add(b.id);
  return b;
}

/** The operator you start as (you carry their kit); remembered between visits. */
let lead: GunId = (LEADS as string[]).includes(store.get('lead') ?? '') ? (store.get('lead') as GunId) : 'pistol';
if (!leadUnlocked(meta, lead)) lead = 'pistol';

function newGame(area: number, as: GunId = lead) {
  bankRun();
  bots.clear();
  banked = false;
  lastRun = null;
  stage = area;
  onTitle = false;
  paused = false;
  const seed = Date.now() | 0;
  world = createWorld(seed, undefined, area);
  const info = OPERATORS[as];
  const classic = as === 'pistol';
  me = spawnHuman(world, { team: 'player', name: 'You', x: 0, y: 0, guns: [as], shirt: classic ? '#9a9a9a' : info.shirt, pants: classic ? undefined : info.pants });
  if (!classic) {
    // you wear their outfit
    me.look = `op_${as}`;
    me.colors.skin = info.skin;
  }
  applyMeta(me, meta);
  placeAtFoot(me, world.level.playerSpawn);
  if (net?.role === 'host') startHosted(seed, area);
  const w = world;
  effects = new Effects(
    () => me.id,
    (kind) => debrisColor(kind, w.level.biome),
  );
  effects.banner = { text: w.level.name, sub: `Survive ${RUN_LENGTH / 60} minutes`, life: 3 };
}

const audio = new GameAudio();

const overlay = new Overlay({
  start: (area) => {
    if (net?.role === 'guest') return; // the host starts the run
    audio.unlock();
    audio.click();
    newGame(area);
  },
  name: () => playerName,
  setName: (n) => {
    playerName = cleanName(n);
    store.set('name', playerName);
  },
  games: () => go('landing'),
  invite: (what, button) => net && void invite('shooter', net.s.code, what, button),
  coop: () => coopInfo(),
  hostCoop: () => hostCoop(),
  joinCoop: (code) => joinCoop(code),
  leaveCoop: () => leaveCoop(),
  lead: () => lead,
  setLead: (id) => {
    if (!leadUnlocked(meta, id)) {
      if (!buyLead(meta, id)) return;
      audio.click();
      saveMeta();
    }
    lead = id;
    store.set('lead', id);
  },
  meta: () => meta,
  lastRun: () => lastRun,
  buyUpgrade: (id) => {
    if (!buyUpgrade(meta, id)) return;
    audio.click();
    saveMeta();
  },
  // a guest's picks go to the host, who runs the game
  choose: (i) => {
    audio.click();
    if (net?.role === 'guest') net.s.send({ t: 'act', a: 'choose', i });
    else if (world) chooseUpgrade(world, me, i);
  },
  reroll: () => {
    audio.click();
    if (net?.role === 'guest') net.s.send({ t: 'act', a: 'reroll' });
    else if (world) rerollChoices(world, me);
  },
  skip: () => {
    if (net?.role === 'guest') net.s.send({ t: 'act', a: 'skip' });
    else if (world) skipLevelUp(world, me);
  },
  banish: (i) => {
    audio.click();
    if (net?.role === 'guest') net.s.send({ t: 'act', a: 'banish', i });
    else if (world) banishChoice(world, me, i);
  },
  audio: () => ({ music: audio.musicOn, sfx: audio.sfxOn }),
  toggleMusic: () => audio.setMusic(!audio.musicOn),
  toggleSfx: () => audio.setSfx(!audio.sfxOn),
  settings: () => ({
    aim: aimMode,
    fullscreen: fsSupported ? (isFullscreen() ? 'on' : 'off') : 'unsupported',
    touch: input.touchMode || window.matchMedia('(pointer: coarse)').matches,
    standalone: isStandalone(),
  }),
  toggleAim: () => {
    aimMode = aimMode === 'auto' ? 'manual' : 'auto';
    input.aimMode = aimMode;
    input.left = input.right = null;
    store.set('aimMode', aimMode);
  },
  toggleFullscreen,
  resume: () => (paused = false),
  toTitle: () => {
    bankRun();
    onTitle = true;
    paused = false;
    // a guest quitting leaves the room (a bot takes over their player); the host ends the run for everyone
    if (net?.role === 'guest') leaveCoop();
    else if (net?.role === 'host' && world) {
      // leaving mid-run: hand the game to a guest so it carries on without you
      const n = net;
      void handOffAndLeave(n, world).then((handed) => {
        if (!handed) endRun();
      });
    }
  },
  endRun: () => {
    bankRun();
    onTitle = true;
    paused = false;
    endRun();
  },
});

/** screen px per world px: small screens zoom out so a phone sees about as much as a laptop */
let zoom = 1;
/** notch / home-indicator safe areas, in screen px */
const insets = { top: 0, right: 0, bottom: 0, left: 0 };
const insetProbe = document.createElement('div');
insetProbe.style.cssText =
  'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.appendChild(insetProbe);

function resize() {
  // past 2× the extra pixels cost a lot of fill rate on phones and add nothing to blocky art
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  zoom = clamp(Math.min(viewW, viewH) / 720, 0.5, 1);
  const cs = getComputedStyle(insetProbe);
  insets.top = parseFloat(cs.paddingTop) || 0;
  insets.right = parseFloat(cs.paddingRight) || 0;
  insets.bottom = parseFloat(cs.paddingBottom) || 0;
  insets.left = parseFloat(cs.paddingLeft) || 0;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${viewH}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resize);

function updateCamera(w: World) {
  const vw = viewW / zoom;
  const vh = viewH / zoom;
  const tx = me.x - vw / 2;
  const ty = me.y - vh / 2;
  camera.x = w.width < vw ? (w.width - vw) / 2 : clamp(tx, 0, w.width - vw);
  camera.y = w.height < vh ? (w.height - vh) / 2 : clamp(ty, 0, w.height - vh);
}

/** Touch play: with the aim stick idle, the squad covers the nearest enemy you can actually see. */
let autoTargetId = -1;
/** a supply-raid cargo crate auto-aim has locked onto (obstacle id), or -1 */
let autoTargetCrate = -1;
let autoTargetCheck = 0;
/** an enemy this close always takes priority over cargo */
const THREAT_RANGE = 250;

/**
 * Auto-aim target: the nearest enemy you can actually see, or, during a supply raid, the nearest
 * cargo crate you have a clear shot at (crates win unless an enemy is close enough to be a threat).
 */
function autoTarget(w: World) {
  if (!input.touchMode && aimMode !== 'auto') return null;
  if (--autoTargetCheck <= 0) {
    autoTargetCheck = 6;
    const prev = autoTargetId;
    autoTargetId = -1;
    autoTargetCrate = -1;
    let enemyD = 650;
    let prevD = Infinity;
    for (const e of w.humans) {
      if (e.team !== 'enemy' || !e.alive) continue;
      const d = Math.hypot(e.x - me.x, e.y - me.y);
      if (d > 650 || !hasLineOfSight(w, me, e)) continue;
      if (e.id === prev) prevD = d;
      if (d < enemyD) {
        enemyD = d;
        autoTargetId = e.id;
      }
    }
    // stick with the current target unless another is clearly closer (no swinging between two)
    if (prevD < Infinity && prevD < enemyD * 1.3) {
      autoTargetId = prev;
      enemyD = prevD;
    }
    if (!(autoTargetId >= 0 && enemyD < THREAT_RANGE)) {
      const o0 = shotOrigin(me);
      let crateScore = autoTargetId >= 0 ? enemyD : Infinity;
      for (const m of w.missions) {
        if (m.state !== 'active' || m.kind !== 'cargo') continue;
        for (const id of m.cargoIds) {
          const o = w.level.obstacles.find((x) => x.id === id);
          if (!o) continue;
          const c = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
          const d = Math.hypot(c.x - o0.x, c.y - o0.y);
          if (d > 700 || d * 0.7 >= crateScore) continue;
          // clear shot = the first thing in the way is the crate itself
          const hit = shotBlocker(w, o0.x, o0.y, o0.x, o0.y, c.x, c.y);
          if (hit && hit.o.id !== o.id) continue;
          crateScore = d * 0.7;
          autoTargetCrate = o.id;
        }
      }
      if (autoTargetCrate >= 0) autoTargetId = -1;
    }
  }
  if (autoTargetCrate >= 0) {
    const o = w.level.obstacles.find((x) => x.id === autoTargetCrate);
    if (o) return { x: o.x + o.w / 2, y: o.y + o.h / 2 - BULLET_Z }; // chest-height shot at its middle
    autoTargetCrate = -1;
  }
  const t = w.humans.find((h) => h.id === autoTargetId && h.alive);
  if (!t) return null;
  const tp = pivot(t);
  return { x: tp.x, y: tp.y + (t.box ? 6 : 14) };
}

// switching away from the game (app switcher, another tab) pauses the run
document.addEventListener('visibilitychange', () => {
  if (document.hidden && world && !onTitle && world.phase === 'playing') paused = true;
});

/** Point a hit-indicator smear at whatever hurt you this tick. */
function markHits(w: World) {
  const mf = foot(me);
  for (const e of w.events) {
    if (e.type !== 'hit' || e.targetId !== me.id || e.damage <= 0) continue;
    const src = w.humans.find((h) => h.id === e.ownerId);
    if (!src) continue;
    const sf = foot(src);
    effects.hurtFrom(Math.atan2(sf.y - mf.y, sf.x - mf.x), e.damage);
  }
}

/** Blocky blood smears on a ring around you, on the side the damage came from. */
function drawHurtMarks() {
  if (!effects.hurtMarks.length || !me.alive) return;
  const cx = (me.x + 8 - camera.x) * zoom;
  const cy = (me.y + 24 - camera.y) * zoom;
  const r = 30 + 80 * zoom;
  for (const m of effects.hurtMarks) {
    const fade = Math.pow(m.life / m.maxLife, 0.7);
    const alpha = 0.6 * m.strength * fade;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(m.angle);
    const span = 0.28 + 0.12 * m.strength; // radians either side
    const steps = 11;
    for (let k = 0; k <= steps; k++) {
      const a = -span + (2 * span * k) / steps;
      const edge = 1 - Math.abs(a) / span; // thickest in the middle
      const th = 3 + 9 * edge * m.strength;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = `rgba(175,0,0,${alpha * (0.55 + 0.45 * edge)})`;
      ctx.fillRect(r - th / 2, -3, th, 6);
      ctx.fillStyle = `rgba(240,40,40,${alpha * edge})`;
      ctx.fillRect(r - th / 4, -2, th / 2, 4);
      ctx.restore();
    }
    // a few drips flung outward
    for (let k = 0; k < 3; k++) {
      const a = (((m.seed * (k + 1) * 7.3) % 1) - 0.5) * span * 1.6;
      const out = 8 + ((m.seed * (k + 3)) % 10);
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = `rgba(150,0,0,${alpha * 0.8})`;
      ctx.fillRect(r + out, -2, 4, 4);
      ctx.restore();
    }
    ctx.restore();
  }
}

let lastBuzz = 0;
/** a short buzz on phones when you take a hit */
function buzzOnHit(events: World['events']) {
  if (!input.touchMode || !('vibrate' in navigator)) return;
  if (!events.some((e) => e.type === 'hit' && e.targetId === me.id && e.damage > 0)) return;
  const now = performance.now();
  if (now - lastBuzz < 180) return;
  lastBuzz = now;
  navigator.vibrate(25);
}

function overlayMode(): OverlayMode {
  if (onTitle || !world) return 'title';
  if (world.phase === 'gameover') return 'gameover';
  // (co-op: your cards come up while the run goes on)
  if (world.phase === 'levelup' || (world.phase === 'playing' && me?.prog?.choices)) return 'levelup';
  if (paused) return 'pause';
  return 'none';
}

// --- fixed-timestep loop: simulation at 60Hz regardless of monitor refresh rate --------------
let last = performance.now();
let acc = 0;
let lastPhase = '';
function frame(now: number, manual = false) {
  // ask for the next frame first: if anything below throws, the game keeps going
  if (!manual) requestAnimationFrame((t) => frame(t));
  const elapsed = Math.min(0.25, (now - last) / 1000); // clamp after tab switches
  last = now;
  if (app !== 'shooter') {
    // another game (or the picker) has the screen
    overlay.sync('none', null, null);
    // (golf runs the chat box itself)
    if (!onCourse(app)) chat.show(false, false);
    audio.music(null, 0, 1);
    if (onCourse(app) && golf) golf.frame(now, viewW, viewH);
    else {
      ctx.fillStyle = '#0f1a0e';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    input.endFrame();
    return;
  }

  if (!world || onTitle) input.takeDodge();
  // M / N toggle music / sound anywhere (checked before the sim loop, which clears key presses)
  // co-op chat: in the lobby it's always open; in a run, Enter opens it
  // (in a run it steps aside while a menu is up: pause, cards, game over)
  const lobby = onTitle || !world;
  // (the feed stays up under menus: teammates chat while you pick cards)
  chat.show(!!net, lobby);
  chat.update();
  if (net && world && !onTitle && !overlay.isOpen && !chat.isOpen && input.consumePress('Enter')) chat.open();
  if (input.consumePress('KeyM')) audio.setMusic(!audio.musicOn);
  if (input.consumePress('KeyN')) audio.setSfx(!audio.sfxOn);

  if (world && !onTitle) {
    // (resuming is handled by the pause overlay's own key handler)
    if (!paused && world.phase === 'playing' && (input.consumePress('Escape') || input.consumePress('KeyP') || input.consumePauseTap())) paused = true;
    if (input.consumePress('KeyF')) {
      autoFire = !autoFire;
      store.set('autoFire', autoFire ? '1' : '0');
    }
    if (net?.role === 'guest') guestFrame(now, elapsed);
    // online, pausing only opens your menu: the game goes on
    else simulate(world, elapsed, false);
    const live = (!paused || !!net) && world.phase === 'playing';
    // a Space press in a menu shouldn't roll you on resume (co-op cards are a menu too)
    if (!live || me?.prog?.choices) input.takeDodge();
    if (live) {
      for (const h of world.humans) if (h.kind === 'tank' && h.alive && h.hp < h.maxHp * 0.5 && Math.random() < elapsed * 8) effects.smoke(h.x + 8, h.y + 20);
      // a charging Juggernaut kicks up a trail of dust
      for (const h of world.humans) if (h.alive && h.boss?.phase === 'charge' && Math.random() < elapsed * 40) effects.smoke(h.x + 8, h.y + 48);
      kickUpDust(world, elapsed);
      medicPulse(world, elapsed);
    }
    effects.update(live ? elapsed : 0);
    if (!live) effects.settleShake(elapsed);
    updateCamera(world);
    if (world.phase === 'gameover' && lastPhase !== 'gameover') {
      audio.gameOver();
      bankRun();
      if (net?.role === 'host') broadcast(world); // so guests see it end
    }
    lastPhase = world.phase;
  }
  // music: the stage's theme (the assault theme once the final assault starts), quieter under menus, silent on the title / after death
  if (world && !onTitle && world.phase !== 'gameover') {
    const theme = world.director.assault ? 'assault' : world.level.biome;
    audio.music(theme, world.runTime / 60, paused ? 0.35 : world.phase === 'levelup' || me?.prog?.choices ? 0.55 : 1);
  } else audio.music(null, 0, 1);
  if (net?.role === 'guest' && onTitle && net.mirror?.ready) {
    // the host started: in we go as soon as our player shows up
    me = net.mirror.me!;
    onTitle = false;
  }
  input.endFrame();
  overlay.sync(overlayMode(), world, world ? me : null);
  render();
}

const DUST: Record<string, [number, number, number]> = {
  meadow: [150, 130, 90],
  desert: [214, 190, 140],
  snow: [240, 245, 250],
  suburb: [150, 140, 110],
  beach: [225, 205, 155],
  trench: [110, 95, 65],
};

let healTimer = 0;
/** While the Medic is patching you up, a green plus pops off you every so often. */
function medicPulse(w: World, dt: number) {
  const medic = w.squad.find((o) => o.role === 'medic' && o.ownerId === me.id);
  if (!medic || !me.alive || me.hp >= me.maxHp) return;
  healTimer -= dt;
  if (healTimer > 0) return;
  healTimer = 0.9;
  effects.heal(me.x + 8, me.y - 14);
}

/** Sprinters kick up little puffs of dust (snow, sand…) behind their feet. */
function kickUpDust(w: World, dt: number) {
  const color = DUST[w.level.biome] ?? DUST.meadow;
  for (const h of [...w.humans, ...w.squad]) {
    if (!h.alive) continue;
    if (h.dodgeTime > 0) {
      // a roll kicks up a puff with every frame
      if (Math.random() < dt * 40) effects.dust(h.x + 8 - h.dodgeX * 6, h.y + 53, color);
      continue;
    }
    if (!h.sprinting) continue;
    if (Math.random() < dt * 14) effects.dust(h.x + 8 - Math.sign(h.input.moveX) * 6, h.y + 53, color);
  }
}

// --- rendering -------------------------------------------------------------------------------
function render() {
  ctx.fillStyle = '#1a2416';
  ctx.fillRect(0, 0, viewW, viewH);
  // (a co-op guest has the stage before its own player arrives in a snapshot)
  if (!world || !me) return;
  const w = world;

  ctx.save();
  const sx = (Math.random() - 0.5) * effects.shake;
  const sy = (Math.random() - 0.5) * effects.shake;
  ctx.scale(zoom, zoom);
  ctx.translate(Math.round(-camera.x + sx), Math.round(-camera.y + sy));

  const view = { x: camera.x, y: camera.y, w: viewW / zoom, h: viewH / zoom };
  const level = w.level;
  drawGround(ctx, level, view);

  // pickup radius hint
  if (me.alive) {
    ctx.strokeStyle = 'rgba(255,255,255,.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const r = pickupRadius(me);
    ctx.ellipse(me.x + 8, me.y + 51, r, r, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const k of effects.corpses) drawCorpse(ctx, k);
  for (const wr of effects.wrecks) drawWreck(ctx, wr.x, wr.y, wr.age, wr.side, WRECK_LIFE);
  drawMissionSites(w);
  drawEliteGround(w, view);
  drawDowned(w);
  drawPickups(ctx, w.pickups, view, w.time);

  // bullet shadows on the ground show how high the shots fly (a mortar shell's grows as it comes down)
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  for (const b of w.bullets) {
    if (b.gun === 'flamer') continue;
    if (b.lob) {
      const s = 3 + 5 * (1 - Math.sin((1 - b.range / b.maxRange) * Math.PI) * 0.7);
      ctx.fillRect(b.x - s / 2, b.y - 1, s, 3);
    } else ctx.fillRect(b.x - 2, b.y - 1, 4, 2);
  }
  const inView = (x: number, y: number) => x > view.x - 80 && x < view.x + view.w + 80 && y > view.y - 120 && y < view.y + view.h + 80;
  for (const a of w.allies) if (a.kind === 'drone' && inView(a.x, a.y)) drawDroneShadow(ctx, a);
  const evolvedKit = (id: string) => !!me.guns.find((g) => g.id === id)?.evolved;

  // obstacles and people share one depth order: whatever touches the ground lower on screen is in front
  const humans = w.humans.filter((h) => h.alive);
  const onScreen = humans.filter((h) => h.x > view.x - 80 && h.x < view.x + view.w + 80 && h.y > view.y - 120 && h.y < view.y + view.h + 80);
  type Drawable = { key: number; h?: Human; o?: Obstacle; a?: Ally };
  const items: Drawable[] = [];
  for (const h of onScreen) items.push({ key: h.y + 56, h });
  // your squad, depth-sorted with everyone else
  for (const op of w.squad) if (op.x > view.x - 80 && op.x < view.x + view.w + 80 && op.y > view.y - 120 && op.y < view.y + view.h + 80) items.push({ key: op.y + 56, h: op });
  for (const o of level.obstacles) if (!isFlat(o.kind) && visible(o, view, 80)) items.push({ key: o.y + o.h, o });
  // dogs and turrets stand on the ground with everyone else
  for (const a of w.allies) if (a.kind !== 'drone' && inView(a.x, a.y)) items.push({ key: a.y, a });
  items.sort((a, b) => a.key - b.key);
  for (const it of items) {
    if (it.a) {
      if (it.a.kind === 'dog') drawDog(ctx, it.a, w.time);
      else drawTurret(ctx, it.a, w.time, evolvedKit('turret'));
    } else if (it.h) {
      if (it.h.kind === 'tank') drawTank(ctx, it.h, { flash: effects.flashes.has(it.h.id) ? 0.6 : 0, time: w.time });
      else if (it.h.size) {
        // mini-bosses: the same soldier, drawn bigger around their feet
        const f = foot(it.h);
        const wind = it.h.boss?.phase === 'wind';
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.scale(it.h.size, it.h.size);
        ctx.translate(-f.x, -f.y);
        drawHuman(ctx, it.h, { flash: effects.flashes.has(it.h.id) ? 0.8 : wind ? 0.25 + 0.25 * Math.sin(w.time * 30) : 0, recoil: effects.recoil.get(it.h.id) ?? 0, time: w.time });
        ctx.restore();
      } else drawHuman(ctx, it.h, { flash: effects.flashes.has(it.h.id) ? 0.8 : 0, recoil: effects.recoil.get(it.h.id) ?? 0, time: w.time });
    } else drawObstacle(ctx, it.o!, level.biome);
  }

  for (const h of onScreen) {
    if (h.boss) continue; // the HUD has a big bar for them
    const aff = h.affix ? AFFIX_INFO[h.affix] : null;
    const by = h.box ? h.y + 51 - 60 : h.y - 20;
    if (aff) {
      // an elite's modifier, always shown over its head
      text(aff.icon, h.x + 8, by - 4, 13, 'center', aff.color);
    }
    if (h.team === 'enemy' && (h.hp < h.maxHp || h.armor < h.maxArmor) && !h.invulnerable) {
      const wdt = h.box ? 70 : h.elite ? 40 : aff ? 32 : 24;
      ctx.fillStyle = 'rgba(0,0,0,.4)';
      ctx.fillRect(h.x + 8 - wdt / 2, by, wdt, 4);
      ctx.fillStyle = h.elite ? '#ffd54a' : aff ? aff.color : '#e33';
      ctx.fillRect(h.x + 8 - wdt / 2, by, wdt * (h.hp / h.maxHp), 4);
      if (h.maxArmor > 0 && h.armor > 0) {
        ctx.fillStyle = '#9fd3ff';
        ctx.fillRect(h.x + 8 - wdt / 2, by - 3, wdt * (h.armor / h.maxArmor), 2);
      }
    }
  }

  drawLasers(onScreen);
  drawScopes(w);
  drawBullets(w);
  // smoke billows over everyone; airstrike flares and planes over that
  for (const a of w.allies) if (a.kind === 'smoke' && inView(a.x, a.y)) drawSmoke(ctx, a, w.time);
  for (const a of w.allies) if (a.kind === 'strike') drawStrike(ctx, a, w.time);
  for (const a of w.allies) if (a.kind === 'drone' && inView(a.x, a.y)) drawDrone(ctx, a, w.time, evolvedKit('drone'));
  effects.draw(ctx);
  drawCanopies(ctx, level, [me], view);
  drawTargetBrackets(w); // on top of canopies, so you can see the target under a tree
  drawNameTags(w);
  drawMissionIcons(w);
  ctx.restore();

  drawOffscreenMarkers(humans);
  drawOffscreenMates(w);
  drawOffscreenMissions(w);
  drawHurtMarks();
  if (effects.flash) {
    const f = effects.flash;
    ctx.fillStyle = `rgba(${f.color},${(f.life / f.maxLife) * 0.45})`;
    ctx.fillRect(0, 0, viewW, viewH);
  }
  // HUD sits inside the safe area (clear of notches and home indicators)
  const fullW = viewW;
  const fullH = viewH;
  ctx.save();
  ctx.translate(insets.left, insets.top);
  viewW = fullW - insets.left - insets.right;
  viewH = fullH - insets.top - insets.bottom;
  drawHud(w);
  if (input.touchMode) drawTouchControls();
  else input.pauseRect = { x: -1, y: -1, w: 0, h: 0 };
  viewW = fullW;
  viewH = fullH;
  ctx.restore();
  if (!overlay.isOpen && !input.touchMode && aimMode === 'manual') drawCrosshair();
}

/**
 * Run the fixed-step simulation for `elapsed` seconds. `background`: the host's tab is hidden, so
 * nothing is drawn or heard and you stand still, but the game goes on for everyone else.
 */
function simulate(w: World, elapsed: number, background: boolean) {
  // online, pausing only opens your menu: the game goes on
  if ((paused && net?.role !== 'host') || w.phase === 'gameover') return;
  acc += elapsed;
  while (acc >= DT) {
    if (me.alive) me.input = paused || background ? { ...emptyInput(), aimX: me.aimX, aimY: me.aimY } : input.sample(camera, zoom, autoFire, pivot(me), autoTarget(w));
    for (const b of party(w)) if (bots.has(b.id)) botTick(w, b);
    if (net?.role === 'host') remoteInputs(w);
    step(w);
    if (net?.role === 'host') hostTick(w);
    if (!background) {
      effects.handle(w.events);
      buzzOnHit(w.events);
      markHits(w);
      audio.handle(w.events, me.id, foot(me));
      input.endFrame();
    }
    acc -= DT;
    if (w.phase !== 'playing') {
      acc = 0;
      break;
    }
  }
  if (background && (w.phase as string) === 'gameover' && lastPhase !== 'gameover') {
    lastPhase = 'gameover';
    bankRun();
    broadcast(w);
  }
}

/**
 * A hidden tab gets no animation frames, which would freeze a hosted game for every guest. A
 * worker's timer keeps ticking in the background, so the host's game carries on.
 */
let bgLast = performance.now();
try {
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 16)'], { type: 'text/javascript' })));
  ticker.onmessage = () => {
    const now = performance.now();
    const dt = Math.min(0.25, (now - bgLast) / 1000);
    bgLast = now;
    if (document.hidden && net?.role === 'host' && world && !onTitle) simulate(world, dt, true);
  };
} catch {
  /* no workers: a hidden host tab pauses the game, as before */
}

// --- online co-op ---------------------------------------------------------------------------------

type NetState =
  | {
      role: 'host';
      s: HostSession;
      bc: Broadcaster | null;
      remote: Map<Guest, { playerId: number; input: NetInput | null; dodges: number }>;
      ticks: number;
      seed: number;
      /** taken over mid-run: which room peer had which player (they reconnect and get it back) */
      roster?: Map<number, number>;
      /** each guest's private rejoin key → their player (a guest who drops and comes back gets it back) */
      keys: Map<string, number>;
      /** guests whose connection was replaced by a reconnect (their link closing isn't "left") */
      replaced: WeakSet<Guest>;
      /** leaving: waiting for the successor to confirm it has the game */
      leaving?: { to: Guest; timer: number };
    }
  | { role: 'guest'; s: GuestSession; mirror: Mirror | null; seq: number; dodges: number; lobby: LobbyPlayer[] };
let net: NetState | null = null;
/** why the last co-op session ended (shown on the title screen) */
let netNotice = '';

/** the name you set on the title screen (blank: your operator's callsign) */
let playerName = cleanName(store.get('name') ?? '');
const myName = () => playerName || OPERATORS[lead].callsign;

/** Host: the run's over for everyone, but the room stays open (back to the lobby). */
function endRun() {
  if (net?.role !== 'host') return;
  net.s.sendAll({ t: 'stop' });
  net.s.unlock();
  net.bc = null;
}

const chat = new Chat();
/** (the chat box is shared by the games: each wires it up while it's on screen) */
function shooterChat() {
  chat.onOpen = () => input.release(); // typing shouldn't leave you running in circles
  chat.onSend = (text) => {
    const t = cleanChat(text);
    if (!t || !net) return;
    if (net.role === 'host') relayChat({ from: myName(), text: t, color: me?.playerNo ?? 0 });
    else net.s.send({ t: 'chat', text: t });
  };
}
shooterChat();
/** host: show a line and pass it to every guest */
function relayChat(line: ChatLine) {
  chat.add(line);
  if (net?.role === 'host') net.s.sendAll({ t: 'chat', ...line });
}
const notice = (text: string) => relayChat({ from: '', text, color: -1 });
/** host: when each guest last chatted (a little flood protection) */
const lastChat = new WeakMap<Guest, number>();
/** a guest's name colour: their player number in a run, their place in the lobby otherwise */
function colorOf(n: Extract<NetState, { role: 'host' }>, g: Guest): number {
  const id = n.remote.get(g)?.playerId;
  const p = id !== undefined ? world?.humans.find((h) => h.id === id) : undefined;
  return p?.playerNo ?? n.s.ready.indexOf(g) + 1;
}

function coopInfo() {
  const players: LobbyPlayer[] =
    net?.role === 'host'
      ? [{ name: myName(), lead, host: true }, ...net.s.ready.map((g) => ({ name: g.hello!.name, lead: g.hello!.lead }))]
      : net?.role === 'guest'
        ? net.lobby
        : [];
  return {
    available: !!ROOMS_URL,
    role: net?.role ?? ('none' as const),
    code: net?.s.code ?? '',
    connected: net?.role === 'guest' ? net.s.connected : true,
    reconnecting: net?.role === 'guest' && net.s.reconnecting,
    players,
    notice: netNotice,
  };
}

function hostCoop() {
  if (!ROOMS_URL || net) return;
  netNotice = '';
  const s = new HostSession();
  const n: Extract<NetState, { role: 'host' }> = { role: 'host', s, bc: null, remote: new Map(), ticks: 0, seed: 0, keys: new Map(), replaced: new WeakSet() };
  net = n;
  wireHost(n);
  s.open();
}

/** A host session's handlers (a fresh room, or a guest who's taken over one). */
function wireHost(n: Extract<NetState, { role: 'host' }>) {
  const s = n.s;
  const lobby = () => s.sendAll({ t: 'lobby', players: coopInfo().players });
  s.onChange = lobby;
  s.onMsg = (g, m) => hostHandle(n, g, m);
  s.onInput = (g, buf) => {
    const r = n.remote.get(g);
    const i = decodeInput(buf);
    if (r && i && (!r.input || i.seq > r.input.seq)) r.input = i;
  };
  s.onLeave = (g) => {
    // their player carries on, played by the computer
    if (n.replaced.has(g)) return; // (they're already back on a new connection)
    const r = n.remote.get(g);
    if (g.hello) notice(`${g.hello.name} left${r && world && !onTitle ? ' (a bot takes over)' : ''}`);
    if (r && world) bots.add(r.playerId);
    n.remote.delete(g);
    n.bc?.forget(r?.playerId ?? -1);
  };
  s.onError = (why) => {
    netNotice = why;
    if (net === n) net = null;
    chat.clear();
  };
}

function joinCoop(code: string) {
  if (!ROOMS_URL || net || !code.trim()) return;
  netNotice = '';
  const s = new GuestSession(code, { t: 'hello', name: myName(), lead, upgrades: meta.upgrades });
  const n: Extract<NetState, { role: 'guest' }> = { role: 'guest', s, mirror: null, seq: 0, dodges: 0, lobby: [] };
  net = n;
  s.onMsg = (m) => void guestHandle(n, m);
  s.onMigrate = (to) => {
    const t = to ? `The host left. ${to} is taking over…` : 'The host left. Someone is taking over…';
    chat.add({ from: '', text: t, color: -1 });
    if (effects && !onTitle) effects.banner = { text: 'Host left', sub: to ? `${to} is taking over` : 'Switching hosts', life: 3 };
  };
  s.onPromoted = (ws, ice) => becomeHost(n, ws, ice);
  s.onReconnecting = (on) => {
    if (net !== n) return;
    if (on) {
      chat.add({ from: '', text: 'Connection lost. Reconnecting…', color: -1 });
      if (effects && !onTitle) effects.banner = { text: 'Connection lost', sub: 'Reconnecting…', life: 60 };
    } else if (!s.connected) return; // (gave up: onEnd says why)
    else {
      chat.add({ from: '', text: 'Reconnected', color: -1 });
      if (effects && !onTitle) effects.banner = { text: 'Reconnected', life: 1.5 };
    }
  };
  s.onSnapshot = (buf) => n.mirror?.onSnapshot(buf, performance.now());
  s.onEnd = (why) => {
    if (net !== n) return;
    net = null;
    chat.clear();
    netNotice = why;
    if (!onTitle) bankRun();
    onTitle = true;
    paused = false;
  };
  s.open();
}

function leaveCoop() {
  if (!net) return;
  const n = net;
  net = null;
  chat.clear();
  netNotice = '';
  if (n.role === 'host') n.s.close();
  else n.s.close();
  onTitle = true;
}

/** Host, starting a run: everyone who's connected gets a player, then the go. */
function startHosted(seed: number, area: number) {
  if (net?.role !== 'host' || !world) return;
  const n = net;
  n.remote.clear();
  n.keys.clear();
  me.name = myName();
  n.seed = seed;
  n.s.ready.forEach((g, i) => {
    const p = spawnGuest(world!, g, { x: world!.level.playerSpawn.x + 36 * (i + 1), y: world!.level.playerSpawn.y + 12 * (i % 2) });
    n.remote.set(g, { playerId: p.id, input: null, dodges: 0 });
    if (g.hello?.key) n.keys.set(g.hello.key, p.id);
    n.s.send(g, { t: 'start', seed, area, you: p.id });
  });
  // (the room stays open: friends can join a run that's already going)
  n.bc = new Broadcaster(world);
  n.ticks = 0;
}

/** A guest's player: their operator, outfit and field upgrades. */
function spawnGuest(w: World, g: Guest, at: { x: number; y: number }): Human {
  const h = g.hello!;
  const info = OPERATORS[h.lead];
  const classic = h.lead === 'pistol';
  const p = spawnHuman(w, { team: 'player', name: h.name, x: 0, y: 0, guns: [h.lead], shirt: classic ? '#9a9a9a' : info.shirt, pants: classic ? undefined : info.pants });
  if (!classic) {
    p.look = `op_${h.lead}`;
    p.colors.skin = info.skin;
  }
  applyMeta(p, { ...newMeta(), upgrades: h.upgrades });
  placeAtFoot(p, at);
  return p;
}

/**
 * Someone joined while a run is going. If a bot is playing a player of theirs (they dropped
 * out earlier), they take it back; otherwise they drop in next to a teammate at the party's level.
 */
function joinRun(n: Extract<NetState, { role: 'host' }>, g: Guest) {
  const w = world!;
  const name = g.hello!.name;
  const taken = new Set([...n.remote.values()].map((r) => r.playerId));
  let p = party(w).find((x) => bots.has(x.id) && x.name === name && !taken.has(x.id));
  if (p) {
    bots.delete(p.id);
    notice(`${name} is back`);
  } else {
    const near = players(w)[0] ?? me;
    const f = foot(near);
    p = spawnGuest(w, g, { x: f.x + 40, y: f.y + 10 });
    const levels = catchUp(w, p, me);
    notice(`${name} joined the fight${levels ? ` at level ${p.prog!.level}` : ''}`);
  }
  give(n, g, p.id);
}

/** Guest `g` plays player `id` from now on (and gets the whole picture). */
function give(n: Extract<NetState, { role: 'host' }>, g: Guest, id: number) {
  // anyone else still holding this player is a stale connection of the same guest
  for (const [old, r] of n.remote) {
    if (old === g || r.playerId !== id) continue;
    n.remote.delete(old);
    n.replaced.add(old);
    old.link.close();
  }
  bots.delete(id);
  n.remote.set(g, { playerId: id, input: null, dodges: 0 });
  if (g.hello?.key) n.keys.set(g.hello.key, id);
  n.bc!.welcome(id);
  n.s.send(g, { t: 'start', seed: n.seed, area: stage, you: id });
}

function hostHandle(n: Extract<NetState, { role: 'host' }>, g: Guest, m: GuestMsg) {
  if (m.t === 'taken' && n.leaving?.to === g) {
    // the successor has the game: hand over the room and go
    clearTimeout(n.leaving.timer);
    n.s.handOff(g);
    if (net === n) net = null;
    chat.clear();
    return;
  }
  if (m.t === 'hello') {
    // a golfer typed this room's code: wrong game
    if (m.game === 'golf') return n.s.send(g, { t: 'end', reason: 'That room is playing Square Shooter, not golf' });
    // (whatever a guest sends, their name is one short line; blank: their operator's callsign)
    m.name = cleanName(m.name) || OPERATORS[m.lead]?.callsign || 'Player';
    if (g.hello) g.hello.name = m.name;
    const running = !!world && !onTitle && !!n.bc && world.phase !== 'gameover';
    // back after a dropped connection (their rejoin key), or after a hand-off (their room peer): their own player
    const kid = m.key ? n.keys.get(m.key) : undefined;
    if (running && kid !== undefined && world!.humans.some((h) => h.id === kid)) {
      const quiet = [...n.remote.values()].some((r) => r.playerId === kid); // we hadn't noticed they'd gone
      give(n, g, kid);
      if (!quiet) notice(`${m.name} is back`);
      return;
    }
    const rid = n.roster?.get(g.peer);
    if (running && rid !== undefined && world!.humans.some((h) => h.id === rid)) {
      n.roster!.delete(g.peer);
      give(n, g, rid);
      return;
    }
    // a run's going: in they come (a finished run waits for Play again)
    if (running) joinRun(n, g);
    else notice(`${m.name} joined`);
    return;
  }
  if (m.t === 'chat') {
    const t = cleanChat(m.text);
    const now = performance.now();
    if (!t || now - (lastChat.get(g) ?? 0) < 400 || !g.hello) return;
    lastChat.set(g, now);
    return relayChat({ from: g.hello.name, text: t, color: colorOf(n, g) });
  }
  if (m.t !== 'act' || !world) return;
  const r = n.remote.get(g);
  const h = r && world.humans.find((x) => x.id === r.playerId);
  if (!h) return;
  if (m.a === 'choose') chooseUpgrade(world, h, m.i ?? 0);
  else if (m.a === 'reroll') rerollChoices(world, h);
  else if (m.a === 'skip') skipLevelUp(world, h);
  else if (m.a === 'banish') banishChoice(world, h, m.i ?? 0);
}

/** Host, before each step: guests' latest inputs drive their players. */
function remoteInputs(w: World) {
  if (net?.role !== 'host') return;
  for (const r of net.remote.values()) {
    const h = w.humans.find((x) => x.id === r.playerId);
    if (!h?.alive || !r.input) continue;
    const { input: inp, dodges } = toInputState(r.input, r.dodges);
    h.input = inp;
    r.dodges = dodges;
  }
}

/** Host, after each step: gather events; every few ticks, send everyone a snapshot. */
function hostTick(w: World) {
  if (net?.role !== 'host' || !net.bc) return;
  net.bc.collect(w.events);
  if (++net.ticks % SNAPSHOT_EVERY === 0) broadcast(w);
}

function broadcast(w: World) {
  if (net?.role !== 'host' || !net.bc || !net.remote.size) return;
  const ids = [...net.remote.values()].map((r) => r.playerId);
  const { snapshot, msgs } = net.bc.build(w, ids);
  for (const [g, r] of net.remote) {
    net.s.send(g, msgs.get(r.playerId)!);
    net.s.sendFast(g, snapshot);
  }
}

/**
 * The host is leaving mid-run: send the whole game to the first connected guest, wait for them to
 * confirm, then the room promotes them and everyone else reconnects to them. Returns false if
 * there's nobody to hand to (the run just ends, as before).
 */
async function handOffAndLeave(n: Extract<NetState, { role: 'host' }>, w: World): Promise<boolean> {
  const cands = [...n.remote].filter(([g]) => g.link.open && g.hello);
  if (!cands.length || w.phase === 'gameover') return false;
  const [to, r] = cands[0];
  const state = await pack(saveWorld(w));
  n.s.sendAll({ t: 'migrating', to: to.hello!.name });
  n.s.send(to, {
    t: 'handoff',
    state,
    you: r.playerId,
    oldHost: me.id,
    roster: [...n.remote].filter(([g]) => g !== to).map(([g, rr]) => ({ peer: g.peer, playerId: rr.playerId })),
    bots: [...bots],
    keys: [...n.keys],
  });
  // no word back in time: end it for everyone the old way
  n.leaving = { to, timer: window.setTimeout(() => n.s.close(), 6000) };
  return true;
}

/** Successor, step 1: unpack the game, take charge of it (frozen until the room promotes us), and confirm. */
let takeOverRoster: { peer: number; playerId: number }[] = [];
let takeOverKeys: [string, number][] = [];
async function takeOver(n: Extract<NetState, { role: 'guest' }>, m: Extract<HostMsg, { t: 'handoff' }>) {
  let w: World;
  try {
    w = loadWorld(await unpack(m.state));
  } catch {
    return; // unreadable or oversized: don't take over (the old host will end the run)
  }
  const mine = w.humans.find((h) => h.id === m.you);
  if (!mine) return;
  n.mirror = null; // the old host's last snapshots don't matter now
  world = w;
  me = mine;
  stage = w.area;
  paused = false;
  onTitle = false;
  acc = 0;
  bots.clear();
  for (const id of m.bots) bots.add(id);
  bots.add(m.oldHost); // the old host's player carries on as a bot
  // the others' players are played by bots until they reconnect to us
  for (const r of m.roster) bots.add(r.playerId);
  takeOverRoster = m.roster;
  takeOverKeys = m.keys ?? [];
  effects = new Effects(
    () => me.id,
    (kind) => debrisColor(kind, w.level.biome),
  );
  effects.banner = { text: "You're the host now", sub: 'Keep this tab in front', life: 3.5 };
  n.s.send({ t: 'taken' });
}

/** Successor, step 2: the room made us host. Our room socket becomes the host's; the others reconnect. */
function becomeHost(g: Extract<NetState, { role: 'guest' }>, ws: WebSocket, ice: RTCIceServer[]) {
  if (net !== g || !world) return;
  const w = world;
  const s = HostSession.adopt(ws, g.s.code, ice);
  const n: Extract<NetState, { role: 'host' }> = {
    role: 'host',
    s,
    bc: new Broadcaster(w, generateLevel(w.area, w.levelSeed).obstacles),
    remote: new Map(),
    ticks: 0,
    seed: w.levelSeed,
    roster: new Map(takeOverRoster.map((r) => [r.peer, r.playerId])),
    keys: new Map(takeOverKeys),
    replaced: new WeakSet(),
  };
  net = n;
  wireHost(n);
  chat.add({ from: '', text: "You're the host now", color: -1 });
}

async function guestHandle(n: Extract<NetState, { role: 'guest' }>, m: HostMsg) {
  if (m.t === 'handoff') return takeOver(n, m);
  if (m.t === 'chat') chat.add(m);
  else if (m.t === 'lobby') n.lobby = m.players;
  else if (m.t === 'start') {
    // build the same stage from the host's seed; the host fills it in.
    // (the same run again, from a new host after a hand-off: just resync, no new-run fanfare)
    const resync = !onTitle && !!world && world.levelSeed === m.seed;
    if (!resync) {
      bankRun();
      banked = false;
      lastRun = null;
      paused = false;
    }
    stage = m.area;
    world = createWorld(m.seed, undefined, m.area);
    n.mirror = new Mirror(world, m.you);
    const w = world;
    if (!resync) {
      effects = new Effects(
        () => n.mirror?.meId ?? -1,
        (kind) => debrisColor(kind, w.level.biome),
      );
      effects.banner = { text: w.level.name, sub: `Survive ${RUN_LENGTH / 60} minutes`, life: 3 };
      onTitle = true; // until our player arrives in a snapshot
    }
  } else if (m.t === 'stop') {
    if (!onTitle) bankRun();
    n.mirror = null;
    onTitle = true;
  } else if (m.t === 'tick' && n.mirror && world) {
    const ev = n.mirror.onTick(m);
    const mine = n.mirror.me;
    if (!mine || !n.mirror.ready) return;
    me = mine;
    effects.handle(ev);
    buzzOnHit(ev);
    markHits(world);
    audio.handle(ev, me.id, foot(me));
  }
}

/** Guest, every frame: smooth the mirror along and send our input. */
function guestFrame(now: number, elapsed: number) {
  if (net?.role !== 'guest' || !net.mirror || !world) return;
  net.mirror.frame(now, elapsed);
  let inp = emptyInput();
  if (me.alive && !paused && world.phase === 'playing' && !me.prog?.choices) inp = input.sample(camera, zoom, autoFire, pivot(me), autoTarget(world));
  else input.endFrame();
  if (inp.dodge) net.dodges++;
  net.s.sendInput(encodeInput({ seq: ++net.seq, moveX: inp.moveX, moveY: inp.moveY, aimX: inp.aimX || me.aimX, aimY: inp.aimY || me.aimY, fire: inp.fire, reload: inp.reload, sprint: inp.sprint, dodges: net.dodges }));
}

// --- co-op ------------------------------------------------------------------------------------

/** everyone playing, as far as this screen knows (a guest only has the full build of its own player) */
const players4 = (w: World) => w.humans.filter((h) => h.team === 'player' && h.playerNo !== undefined);
const mateColor = (h: Human) => PLAYER_COLORS[(h.playerNo ?? 0) % PLAYER_COLORS.length];

/** Downed players lie where they fell, with a ring that fills as a teammate revives them. */
function drawDowned(w: World) {
  for (const h of players4(w)) {
    if (!h.downed) continue;
    const f = foot(h);
    ctx.save();
    ctx.translate(f.x, f.y - 6);
    ctx.rotate(-Math.PI / 2);
    ctx.translate(-f.x, -f.y);
    drawHuman(ctx, { ...h, moving: false, dodgeTime: 0, input: { ...h.input, moveX: 0, moveY: 0 } }, { flash: 0, recoil: 0, time: w.time, noShadow: true });
    ctx.restore();
    const k = (h.revive ?? 0) / REVIVE_TIME;
    ctx.strokeStyle = 'rgba(255,255,255,.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(f.x, f.y, REVIVE_RADIUS, REVIVE_RADIUS * 0.7, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (k > 0) {
      ctx.strokeStyle = '#8ce99a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, REVIVE_RADIUS, REVIVE_RADIUS * 0.7, 0, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
      ctx.stroke();
    }
  }
}

/** Co-op: a coloured name over every player (and "REVIVE" over the downed ones). */
function drawNameTags(w: World) {
  if (players4(w).length < 2) return;
  for (const h of players4(w)) {
    if (!h.alive && !h.downed) continue;
    const f = foot(h);
    const y = h.downed ? f.y - 34 : h.y - 26;
    const who = h.id === me.id ? 'You' : h.name;
    const label = h.downed ? `${who} · REVIVE` : h.invulnerable ? `${who} · picking` : who;
    text(label, f.x, y, 11, 'center', h.downed ? (Math.sin(w.time * 6) > 0 ? '#ff6b6b' : '#fff') : mateColor(h));
  }
}

/** Edge arrows pointing at teammates off screen, in their colour. */
function drawOffscreenMates(w: World) {
  const cx = viewW / 2;
  const cy = viewH / 2;
  const pad = 22;
  for (const h of players4(w)) {
    if (h.id === me.id || (!h.alive && !h.downed)) continue;
    const f = foot(h);
    const sx = (f.x - camera.x) * zoom;
    const sy = (f.y - 30 - camera.y) * zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const a = Math.atan2(sy - cy, sx - cx);
    const t = Math.min(Math.abs((cx - pad) / Math.cos(a)), Math.abs((cy - pad) / Math.sin(a)));
    const x = cx + Math.cos(a) * t;
    const y = cy + Math.sin(a) * t;
    ctx.fillStyle = h.downed ? '#ff6b6b' : mateColor(h);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    text(h.downed ? '!' : String((h.playerNo ?? 0) + 1), x, y + 4, 11, 'center', '#000');
  }
}

/** Co-op: teammates' health, bottom-left above yours. */
function drawParty(w: World) {
  const mates = players4(w).filter((h) => h.id !== me.id);
  if (!mates.length) return;
  let y = viewH - 64 - mates.length * 18;
  for (const h of mates) {
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(16, y, 120, 8);
    ctx.fillStyle = h.downed ? '#e53935' : '#4caf50';
    ctx.fillRect(17, y + 1, h.downed ? 118 * ((h.revive ?? 0) / REVIVE_TIME) : 118 * (h.hp / h.maxHp), 6);
    text(`${h.name}${h.downed ? ' · DOWN' : ''}`, 142, y + 8, 11, 'left', h.downed ? '#ff6b6b' : mateColor(h));
    y += 18;
  }
}

// --- elites, mini-bosses and hazards ---------------------------------------------------------

/**
 * Ground layer: a coloured ring under each elite, the Colonel's rally zone, the Juggernaut's
 * charge lane while it winds up, and warning rings where shells and fuses are about to go off.
 */
function drawEliteGround(w: World, view: { x: number; y: number; w: number; h: number }) {
  const near = (x: number, y: number, pad: number) => x > view.x - pad && x < view.x + view.w + pad && y > view.y - pad && y < view.y + view.h + pad;
  for (const h of w.humans) {
    if (!h.alive || (!h.affix && !h.boss)) continue;
    const f = foot(h);
    if (!near(f.x, f.y, RALLY_RADIUS)) continue;
    if (h.affix) {
      const pulse = 0.55 + 0.25 * Math.sin(w.time * 5 + h.id);
      ctx.strokeStyle = AFFIX_INFO[h.affix].color;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, 15, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const b = h.boss;
    if (!b) continue;
    // a big shadowy ring marks a mini-boss
    ctx.fillStyle = 'rgba(120,10,10,.22)';
    ctx.beginPath();
    ctx.ellipse(f.x, f.y, 26, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    if (b.id === 'colonel') {
      ctx.strokeStyle = 'rgba(120,160,255,.35)';
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -w.time * 20;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, RALLY_RADIUS, RALLY_RADIUS * 0.7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (b.id === 'juggernaut' && b.phase === 'wind') {
      // the lane it's about to charge down
      const len = 3.3 * 130 * 0.8;
      const a = Math.atan2(b.dy, b.dx);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(a);
      ctx.fillStyle = `rgba(255,60,40,${0.12 + 0.12 * Math.sin(w.time * 30)})`;
      ctx.fillRect(0, -18, len, 36);
      ctx.restore();
    }
  }
  for (const z of w.hazards) {
    if (z.kind === 'split' || !near(z.x, z.y, z.r + 20)) continue;
    const k = 1 - z.t / z.total; // 0 → 1 as it comes down
    const col = z.kind === 'shell' ? '255,70,50' : '255,150,60';
    ctx.fillStyle = `rgba(${col},${0.1 + 0.25 * k})`;
    ctx.beginPath();
    ctx.ellipse(z.x, z.y, z.r * k, z.r * 0.7 * k, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(${col},${0.5 + 0.4 * Math.sin(w.time * 18)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(z.x, z.y, z.r, z.r * 0.7, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** A big health bar under the timer for each mini-boss on the field. */
function drawBossBars(w: World) {
  let y = w.director.assault || RUN_LENGTH - w.runTime < 60 ? 80 : 72;
  for (const h of w.humans) {
    if (!h.alive || !h.boss) continue;
    const bw = Math.min(360, viewW - 40);
    const x = viewW / 2 - bw / 2;
    text(h.name.toUpperCase(), viewW / 2, y, 12, 'center', '#ffd54a');
    ctx.fillStyle = 'rgba(0,0,0,.6)';
    ctx.fillRect(x - 2, y + 4, bw + 4, 12);
    ctx.fillStyle = '#c92a2a';
    ctx.fillRect(x, y + 6, bw * (h.hp / h.maxHp), 8);
    if (h.maxArmor > 0 && h.armor > 0) {
      ctx.fillStyle = '#9fd3ff';
      ctx.fillRect(x, y + 6, bw * (h.armor / h.maxArmor), 2);
    }
    y += 30;
  }
}

// --- missions ---------------------------------------------------------------------------------

const MISSION_ICON: Record<Mission['kind'], string> = { hvt: '◎', cargo: '▣', nest: '⌖', rescue: '✚' };

/** A faint dashed gold ring marking each site's zone, and the hostage (ground layer). */
function drawMissionSites(w: World) {
  for (const m of w.missions) {
    if (m.state !== 'active') continue;
    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.strokeStyle = 'rgba(255,213,74,.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(m.x, m.y, LEASH_RADIUS + 30, (LEASH_RADIUS + 30) * 0.75, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (m.vip) drawHostage(ctx, m.vip.x, m.vip.y, w.time, Math.min(1, m.vip.progress / RESCUE_HOLD));
  }
}

/** A floating gold marker above each active site (drawn on top of everything in the world). */
function drawMissionIcons(w: World) {
  for (const m of w.missions) {
    if (m.state !== 'active') continue;
    const bob = Math.sin(w.time * 3 + m.id) * 4;
    missionBadge(m.x, m.y - (m.kind === 'nest' || m.kind === 'cargo' ? 90 : 110) + bob, MISSION_ICON[m.kind], 1);
  }
}

function missionBadge(x: number, y: number, icon: string, scale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  ctx.fillRect(-13, -13, 26, 26);
  ctx.fillStyle = '#ffd54a';
  ctx.fillRect(-11, -11, 22, 22);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = '#1a1a1a';
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon, 0, 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

/** Edge markers for sites off screen, with distance, so you know where to head. */
function drawOffscreenMissions(w: World) {
  const cx = viewW / 2;
  const cy = viewH / 2;
  const pad = 30;
  const mf = foot(me);
  for (const m of w.missions) {
    if (m.state !== 'active') continue;
    const sx = (m.x - camera.x) * zoom;
    const sy = (m.y - 60 - camera.y) * zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const a = Math.atan2(sy - cy, sx - cx);
    const t = Math.min(Math.abs((cx - pad) / Math.cos(a)), Math.abs((cy - pad) / Math.sin(a)));
    const ex = cx + Math.cos(a) * t;
    const ey = cy + Math.sin(a) * t;
    missionBadge(ex, ey, MISSION_ICON[m.kind], 1);
    // a little pointer past the badge, and the distance
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(a);
    ctx.fillStyle = '#ffd54a';
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(17, -6);
    ctx.lineTo(17, 6);
    ctx.fill();
    ctx.restore();
    const dist = Math.round(Math.hypot(m.x - mf.x, m.y - mf.y) / 10);
    text(`${dist}m`, ex, ey + 30, 11, 'center', '#ffd54a');
  }
}

/** The mission list under the kill count: what, progress, time left (results linger briefly). */
function drawMissionList(w: World) {
  if (!w.missions.length) return;
  let y = input.touchMode ? 116 : 66;
  const compact = viewW < 560; // phones: one short line per mission, so nothing collides
  for (const m of w.missions) {
    const info = MISSIONS[m.kind];
    if (compact) {
      const left = Math.max(0, m.expiresAt - w.runTime);
      const bit =
        m.state === 'complete' ? '✔' : m.state === 'failed' ? '✖' : m.kind === 'cargo' ? `${m.cargoTotal - m.cargoIds.length}/${m.cargoTotal} · ${clock(left)}` : m.kind === 'rescue' && m.vip && m.vip.progress > 0 ? `${Math.round((m.vip.progress / RESCUE_HOLD) * 100)}%` : clock(left);
      const color = m.state === 'complete' ? '#8ce99a' : m.state === 'failed' || left < 20 ? '#ff8a80' : '#ffd54a';
      text(`${MISSION_ICON[m.kind]} ${bit}`, viewW - 16, y, 13, 'right', color);
      y += 20;
      continue;
    }
    let status: string;
    let color = '#ffd54a';
    if (m.state === 'complete') {
      status = '✔ Complete';
      color = '#8ce99a';
    } else if (m.state === 'failed') {
      status = '✖ Failed';
      color = '#ff8a80';
    } else {
      const left = Math.max(0, m.expiresAt - w.runTime);
      const progress =
        m.kind === 'cargo' ? `cargo ${m.cargoTotal - m.cargoIds.length}/${m.cargoTotal}` : m.kind === 'rescue' && m.vip && m.vip.progress > 0 ? `freeing ${Math.round((m.vip.progress / RESCUE_HOLD) * 100)}%` : info.goal.toLowerCase();
      status = `${progress} · ${clock(left)}`;
      if (left < 20) color = '#ff8a80';
    }
    text(`${MISSION_ICON[m.kind]} ${info.name}`, viewW - 16, y, 13, 'right', '#fff');
    text(status, viewW - 16, y + 15, 11, 'right', color);
    y += 36;
  }
}

/** Subtle corner brackets on the enemy auto-aim has picked (when you're not aiming by hand). */
function drawTargetBrackets(w: World) {
  const auto = aimMode === 'auto' || (input.touchMode && !input.right);
  if (!auto) return;
  let x0: number, y0: number, x1: number, y1: number;
  const crate = autoTargetCrate >= 0 ? w.level.obstacles.find((o) => o.id === autoTargetCrate) : undefined;
  if (crate) {
    // the crate's footprint plus its extruded height
    x0 = crate.x - 4;
    y0 = crate.y - 34;
    x1 = crate.x + crate.w + 4;
    y1 = crate.y + crate.h + 4;
  } else {
    if (autoTargetId < 0) return;
    const t = w.humans.find((h) => h.id === autoTargetId && h.alive);
    if (!t) return;
    const big = !!t.box;
    x0 = big ? t.x + 8 - 42 : t.x - 8;
    y0 = big ? t.y + 51 - 52 : t.y - 16;
    x1 = big ? t.x + 8 + 42 : t.x + 24;
    y1 = big ? t.y + 51 + 14 : t.y + 58;
  }
  const L = 6;
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    ctx.moveTo(x + dx * L, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * L);
  }
  ctx.stroke();
}

/** The on-screen sticks (where your thumbs are) and the pause button. */
function drawTouchControls() {
  const stick = (s: { ox: number; oy: number; x: number; y: number } | null, label: string, hx: number, hy: number, sprintRing: boolean) => {
    const ox = s ? s.ox - insets.left : hx;
    const oy = s ? s.oy - insets.top : hy;
    ctx.strokeStyle = s ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.12)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox, oy, STICK_R, 0, Math.PI * 2);
    ctx.stroke();
    if (sprintRing) {
      ctx.strokeStyle = me.sprinting ? 'rgba(255,213,74,.6)' : 'rgba(255,255,255,.08)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(ox, oy, STICK_R * 1.25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    let kx = ox;
    let ky = oy;
    if (s) {
      const dx = s.x - s.ox;
      const dy = s.y - s.oy;
      const d = Math.hypot(dx, dy);
      const m = Math.min(d, STICK_R * 1.25);
      if (d > 0) {
        kx += (dx / d) * m;
        ky += (dy / d) * m;
      }
    }
    ctx.fillStyle = s ? 'rgba(255,255,255,.4)' : 'rgba(255,255,255,.12)';
    ctx.beginPath();
    ctx.arc(kx, ky, 22, 0, Math.PI * 2);
    ctx.fill();
    if (!s && world && world.runTime < 12) text(label, ox, oy + STICK_R + 18, 12, 'center', 'rgba(255,255,255,.5)');
  };
  if (aimMode === 'auto') {
    // one-handed: a single stick, wherever either thumb lands
    stick(input.left, 'DRAG ANYWHERE TO MOVE · push past the ring to sprint · tap to roll', viewW / 2, viewH - 120, true);
  } else {
    stick(input.left, 'MOVE · push past the ring to sprint', 110, viewH - 120, true);
    stick(input.right, 'AIM · tap to dodge-roll', viewW - 110, viewH - 120, false);
  }

  // pause button, under the kill count
  const bx = viewW - 52;
  const by = 54;
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.fillRect(bx, by, 40, 40);
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillRect(bx + 13, by + 11, 5, 18);
  ctx.fillRect(bx + 23, by + 11, 5, 18);
  input.pauseRect = { x: bx + insets.left - 6, y: by + insets.top - 6, w: 52, h: 52 };
}

/** One word on what a specialist is up to, for the squad list. */
function specialStatus(w: World, id: string): string {
  if (id === 'k9') {
    const dog = w.allies.some((a) => a.kind === 'dog' && a.ownerId === me.id && a.targetId) ? 'hunting' : 'heel';
    // the pistol's magazine: yours if you're Rex, else his
    const rex = me.guns[0]?.id === 'k9' ? me : w.squad.find((o) => o.ownerId === me.id && o.role === 'k9');
    const ammo = rex && (rex.sidearmReload ?? 0) > 0 ? 'reloading' : `${rex?.sidearmAmmo ?? SIDEARM.clip}/${SIDEARM.clip}`;
    return `${dog} · ${ammo}`;
  }
  if (id === 'turret') {
    const n = w.allies.filter((a) => a.kind === 'turret' && a.ownerId === me.id).length;
    return n ? `${n} up` : 'ready';
  }
  if (id === 'sniper') {
    const ls = me.guns[0]?.id === 'sniper' ? me : w.squad.find((o) => o.ownerId === me.id && o.role === 'sniper');
    return ls?.scopeTargetId ? 'aiming' : 'watching';
  }
  if (id === 'smoke') {
    const n = w.allies.filter((a) => a.kind === 'smoke' && a.ownerId === me.id).length;
    return n ? `${n} cloud${n > 1 ? 's' : ''}` : 'ready';
  }
  if (id === 'radio') {
    const g = me.guns.find((x) => x.id === 'radio');
    if (w.allies.some((a) => a.kind === 'strike' && a.ownerId === me.id)) return 'inbound';
    return g && g.cooldown > 0 ? `strike in ${Math.ceil(g.cooldown)}s` : 'ready';
  }
  if (id === 'drone') return w.allies.some((a) => a.kind === 'drone' && a.ownerId === me.id && a.targetId) ? 'engaging' : 'overwatch';
  return '';
}

/** Longshot's aim: a thin gold laser onto his mark that brightens as he's about to fire. */
function drawScopes(w: World) {
  for (const h of [me, ...w.squad]) {
    if (!h.scopeTargetId) continue;
    const t = w.humans.find((e) => e.id === h.scopeTargetId && e.alive);
    if (!t) continue;
    const m = muzzle(h);
    const tp = pivot(t);
    const k = 1 - Math.max(0, h.scopeCharge ?? 0) / SCOPE_TIME;
    ctx.strokeStyle = `rgba(255,213,74,${0.25 + k * 0.6})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    ctx.lineTo(tp.x, tp.y + 14);
    ctx.stroke();
    ctx.fillStyle = `rgba(255,213,74,${0.4 + k * 0.6})`;
    ctx.fillRect(tp.x - 1, tp.y + 13, 3, 3);
  }
}

/** Marksmen telegraph their shot with a laser that brightens as they line it up. */
function drawLasers(humans: Human[]) {
  for (const h of humans) {
    const b = h.brain;
    if (!b || b.charge <= 0 || !h.guns.length) continue;
    const m = muzzle(h);
    const a = Math.atan2(h.aimY - m.y, h.aimX - m.x);
    const len = 900;
    const t = 1 - Math.min(1, b.charge / 0.9);
    ctx.strokeStyle = `rgba(255,40,40,${0.25 + t * 0.6})`;
    ctx.lineWidth = 1 + t;
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    ctx.lineTo(m.x + Math.cos(a) * len, m.y + Math.sin(a) * len);
    ctx.stroke();
  }
}

function drawBullets(w: World) {
  for (const b of w.bullets) {
    const y = b.y - BULLET_Z;
    if (b.lob) {
      // a mortar shell: up in a high arc, then down onto the spot
      const t = 1 - b.range / b.maxRange;
      const hgt = Math.sin(t * Math.PI) * (60 + b.maxRange * 0.35);
      const sy = b.y - 12 - hgt;
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x - 3, sy - 4, 6, 8);
      ctx.fillStyle = '#c9b88a';
      ctx.fillRect(b.x - 3, sy + (t < 0.5 ? 3 : -4), 6, 1); // fins
      continue;
    }
    if (b.gun === 'flamer') {
      // flames grow and cool from yellow to red as they travel
      const t = 1 - b.range / b.maxRange;
      const s = b.size * (0.6 + t * 1.8);
      ctx.globalAlpha = 0.85 * (1 - t * 0.7);
      ctx.fillStyle = t < 0.3 ? '#ffe08a' : t < 0.65 ? b.color : '#d9480f';
      ctx.fillRect(b.x - s / 2, y - s / 2, s, s);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x - b.size / 2, y - b.size / 2, b.size, b.size);
      if (b.blast > 0) {
        ctx.fillStyle = '#ffd54a';
        ctx.fillRect(b.x - 1, y - b.size / 2 - 2, 2, 2);
      }
    }
  }
}

/** Edge arrows for every enemy off screen (big and gold for elites, big and dark red for tanks). */
function drawOffscreenMarkers(humans: Human[]) {
  const cx = viewW / 2;
  const cy = viewH / 2;
  const pad = 16;
  for (const h of humans) {
    if (h.team !== 'enemy') continue;
    const sx = (h.x + 8 - camera.x) * zoom;
    const sy = (h.y + 20 - camera.y) * zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const a = Math.atan2(sy - cy, sx - cx);
    const t = Math.min(Math.abs((cx - pad) / Math.cos(a)), Math.abs((cy - pad) / Math.sin(a)));
    ctx.save();
    ctx.translate(cx + Math.cos(a) * t, cy + Math.sin(a) * t);
    ctx.rotate(a);
    const tank = h.kind === 'tank';
    const big = h.elite || tank;
    ctx.fillStyle = tank ? 'rgba(110,20,20,.95)' : h.elite ? 'rgba(255,213,74,.95)' : 'rgba(220,40,40,.85)';
    ctx.strokeStyle = tank ? '#ffd54a' : '#000';
    ctx.lineWidth = big ? 2 : 1;
    const s = big ? 1 : 0.7;
    ctx.beginPath();
    ctx.moveTo(11 * s, 0);
    ctx.lineTo(-8 * s, -8 * s);
    ctx.lineTo(-8 * s, 8 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

/** The largest font size (up to `max`) at which `s` fits in `width` px. */
function fitText(s: string, max: number, width: number): number {
  ctx.font = `bold ${max}px system-ui, sans-serif`;
  const w = ctx.measureText(s).width;
  return w <= width ? max : Math.max(10, Math.floor((max * width) / w));
}

function text(s: string, x: number, y: number, size = 14, align: CanvasTextAlign = 'left', color = '#fff') {
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  ctx.fillText(s, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

function drawHud(w: World) {
  const p = me.prog!;
  // XP bar across the top
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  ctx.fillRect(0, 0, viewW, 14);
  ctx.fillStyle = '#4dabf7';
  ctx.fillRect(0, 0, viewW * Math.min(1, p.xp / p.xpNext), 14);
  text(`LV ${p.level}`, viewW - 8, 12, 12, 'right');

  // timer; during the final assault, how long you've held out
  const left = RUN_LENGTH - w.runTime;
  const assault = w.director.assault;
  text(clock(w.runTime), viewW / 2, 44, 26, 'center', assault ? '#ff6b6b' : left < 60 ? '#ffd54a' : '#fff');
  if (assault) text(`FINAL ASSAULT  +${clock(w.runTime - RUN_LENGTH)}`, viewW / 2, 64, 13, 'center', '#ff6b6b');
  else if (left < 60) text(`Final assault in ${Math.ceil(left)}s`, viewW / 2, 64, 13, 'center', '#ffd54a');
  text(`☠ ${w.kills}`, viewW - 16, 40, 16, 'right');
  drawMissionList(w);
  drawBossBars(w);
  drawParty(w);

  // weapons (top-left) with level and reload state
  let y = 36;
  // your squad (top-left): who carries what, its level and reload state.
  // On narrow (phone) screens the list starts below the timer and the ammo follows each name.
  const narrow = viewW < 560;
  if (narrow) y = 86;
  me.guns.forEach((g) => {
    const s = statsFor(me, g);
    const name = g.evolved ? EVOLUTIONS[g.id].name : GUNS[g.id].name;
    const who = carrierName(me, g.id);
    const ammo = s.special ? specialStatus(w, g.id) : s.noReload ? '∞' : g.reloadTimer > 0 ? 'reloading' : `${g.ammo}/${s.clip}`;
    const label = `${who} · ${name}  Lv${g.level}`;
    text(label, 16, y, 13, 'left', g.evolved ? '#ffd54a' : '#fff');
    ctx.font = 'bold 13px system-ui, sans-serif';
    const ax = narrow ? 16 + ctx.measureText(label).width + 8 : 230;
    text(ammo, ax, y, 11, 'left', 'rgba(255,255,255,.65)');
    if (g.reloadTimer > 0) {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.fillRect(ax, y + 3, 50 * (1 - g.reloadTimer / s.reloadTime), 2);
    }
    y += 18;
  });
  if (p.medic) {
    text(`Doc · ${p.medic.evolved ? 'Combat Surgeon' : 'Medic'}  Lv${p.medic.level}`, 16, y, 13, 'left', p.medic.evolved ? '#ffd54a' : '#8ce99a');
    y += 18;
  }
  const passives = PASSIVE_ORDER.filter((id) => (p.passives[id] ?? 0) > 0);
  if (passives.length) text(passives.map((id) => `${PASSIVES[id].name} ${p.passives[id]}`).join(' · '), 16, y + 2, 11, 'left', 'rgba(255,255,255,.75)');

  // armor (above) + health, bottom-left
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.fillRect(16, viewH - 36, 204, 20);
  ctx.fillRect(16, viewH - 48, 204, 10);
  ctx.fillStyle = me.hp > me.maxHp * 0.3 ? '#4caf50' : '#e53935';
  ctx.fillRect(18, viewH - 34, 200 * (me.hp / me.maxHp), 16);
  ctx.fillStyle = '#42a5f5';
  ctx.fillRect(18, viewH - 46, 200 * (me.armor / Math.max(1, me.maxArmor)), 6);
  text(`${Math.ceil(me.hp)} / ${me.maxHp}`, 24, viewH - 21, 13);
  if (me.armor > 0) text(`${Math.ceil(me.armor)} armor`, 226, viewH - 40, 11);
  // stamina (only while it's being used or refilling)
  if (me.stamina < STAMINA_MAX || me.sprinting) {
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(16, viewH - 14, 204, 6);
    ctx.fillStyle = me.winded ? '#e57373' : '#ffd54a';
    ctx.fillRect(18, viewH - 13, 200 * (me.stamina / STAMINA_MAX), 4);
    if (me.winded) text('winded', 226, viewH - 8, 10, 'left', '#e57373');
  }
  if (!input.touchMode) text(autoFire ? 'Auto-fire ON (F)' : 'Auto-fire off (F): hold click', viewW - 16, viewH - 18, 12, 'right', 'rgba(255,255,255,.6)');

  if (effects.banner && !overlay.isOpen) {
    // banners shrink to fit narrow (phone) screens, never running off the edges
    const big = fitText(effects.banner.text, 40, viewW - 32);
    text(effects.banner.text, viewW / 2, viewH / 3, big, 'center', w.director.assault ? '#ff6b6b' : '#fff');
    if (effects.banner.sub) text(effects.banner.sub, viewW / 2, viewH / 3 + big * 0.8, fitText(effects.banner.sub, 18, viewW - 32), 'center', '#ffd54a');
  }
}

/** White crosshair with a dark outline, so it reads on snow and sand as well as grass and asphalt. */
function drawCrosshair() {
  const x = Math.round(input.mouseScreen.x);
  const y = Math.round(input.mouseScreen.y);
  const bars = [
    [x - 11, y - 1, 7, 2],
    [x + 4, y - 1, 7, 2],
    [x - 1, y - 11, 2, 7],
    [x - 1, y + 4, 2, 7],
    [x - 1, y - 1, 2, 2], // center dot
  ];
  ctx.fillStyle = 'rgba(0,0,0,.85)';
  for (const [bx, by, bw, bh] of bars) ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
  ctx.fillStyle = '#fff';
  for (const [bx, by, bw, bh] of bars) ctx.fillRect(bx, by, bw, bh);
}

resize();
// co-op testing on the live site: `__game.addBot('smg')` in the console adds a computer-played teammate
// (the full debugging hook below is dev-only)
(window as unknown as { __game: object }).__game = { addBot: (as?: GunId) => (addBot(as) ? 'Bot joined' : 'Start a run first (max 4 players)') };
if (import.meta.env.DEV) {
  // debugging/testing hook
  (window as unknown as { __game: object }).__game = {
    get world() {
      return world;
    },
    get me() {
      return me;
    },
    get net() {
      return net;
    },
    get golf() {
      return golf;
    },
    start: (area = stage, as?: GunId) => newGame(area, as),
    addBot,
    choose: (i: number) => world && chooseUpgrade(world, me, i),
    audio,
    /** what auto-aim would aim at right now (testing) */
    autoAim: () => (world ? autoTarget(world) : null),
    get effects() {
      return effects;
    },
    step,
    /** run the whole frame (sim, net, render) as if `ms` had passed: hidden tabs throttle rAF */
    advance: (ms: number) => {
      for (let t = 0; t < ms; t += 50) frame(last + 50, true);
    },
    /** draw one frame now (handy when the tab is hidden and rAF is paused) */
    draw: () => {
      if (world) updateCamera(world);
      overlay.sync(overlayMode(), world, world ? me : null);
      render();
    },
  };
}
// --- which game is on screen ---------------------------------------------------------------
type App = 'landing' | GameId;
const appFromHash = (): App => {
  const inv = inviteFromHash();
  if (inv) return inv.game;
  return location.hash === '#golf' ? 'golf' : location.hash === '#disc' ? 'disc' : location.hash === '#shooter' ? 'shooter' : 'landing';
};
/** golf and disc golf share the golf client (each on its own course) */
function onCourse(a: App): a is 'golf' | 'disc' {
  return a === 'golf' || a === 'disc';
}
let app: App = 'landing';
let golf: GolfClient | null = null;
const landing = new Landing((id) => go(id));
/** Switches games (and keeps the address bar in step, so Back works). */
function go(next: App) {
  // an invite link (#golf/ABCD): into that game, and into the room
  const inv = inviteFromHash();
  if (next === app) {
    if (inv) joinInvite(inv.code);
    return;
  }
  if (onCourse(app)) {
    golf?.stop();
    golf = null;
  }
  if (app === 'shooter') {
    if (net) leaveCoop();
    paused = false;
    onTitle = true;
  }
  app = next;
  if (onCourse(app)) {
    chat.clear();
    golf = new GolfClient(canvas, ctx, { exit: () => go('landing'), lead: () => lead, name: () => myName(), chat }, app === 'disc');
    golf.start();
  }
  if (app === 'shooter') {
    chat.clear();
    shooterChat();
  }
  document.body.classList.toggle('golf-mode', onCourse(app));
  canvas.style.cursor = onCourse(app) ? 'crosshair' : '';
  landing.show(app === 'landing');
  // (an invite link keeps its code in the address, so a refresh joins again)
  const hash = app === 'landing' ? '' : inv && inv.game === app ? `#${app}/${inv.code}` : `#${app}`;
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
  if (inv && inv.game === app) joinInvite(inv.code);
}

/** Join the room an invite link names (in whichever game is up). */
function joinInvite(code: string) {
  if (app === 'golf') golf?.joinRoom(code);
  else if (app === 'shooter' && !net) joinCoop(code);
}
window.addEventListener('popstate', () => go(appFromHash()));
go(appFromHash());
if (app === 'landing') landing.show(true);

requestAnimationFrame((t) => frame(t));
