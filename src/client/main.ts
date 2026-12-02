import { RUN_LENGTH } from '../shared/director';
import { EVOLUTIONS, GUNS } from '../shared/guns';
import type { Obstacle } from '../shared/level';
import { OPERATORS } from '../shared/operators';
import { clamp } from '../shared/math';
import { chooseUpgrade, PASSIVE_ORDER, PASSIVES, rerollChoices, skipLevelUp } from '../shared/progression';
import type { Human, World } from '../shared/types';
import { BULLET_Z, createWorld, DT, foot, muzzle, pickupRadius, placeAtFoot, spawnHuman, STAMINA_MAX, statsFor, step } from '../shared/world';
import { GameAudio } from './audio';
import { Effects, WRECK_LIFE } from './effects';
import { LocalInput } from './input';
import { drawCorpse, drawHuman } from './render/human';
import { drawTank, drawWreck } from './render/tank';
import { debrisColor, drawCanopies, drawGround, drawObstacle, visible } from './render/level';
import { drawPickups } from './render/pickups';
import { clock, Overlay, type OverlayMode } from './ui';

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

function newGame(area: number) {
  stage = area;
  onTitle = false;
  paused = false;
  world = createWorld(Date.now() | 0, undefined, area);
  me = spawnHuman(world, { team: 'player', name: 'You', x: 0, y: 0, guns: ['pistol'], shirt: '#9a9a9a' });
  placeAtFoot(me, world.level.playerSpawn);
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
    audio.unlock();
    audio.click();
    newGame(area);
  },
  choose: (i) => {
    audio.click();
    if (world) chooseUpgrade(world, me, i);
  },
  reroll: () => {
    audio.click();
    if (world) rerollChoices(world, me);
  },
  skip: () => world && skipLevelUp(world, me),
  audio: () => ({ music: audio.musicOn, sfx: audio.sfxOn }),
  toggleMusic: () => audio.setMusic(!audio.musicOn),
  toggleSfx: () => audio.setSfx(!audio.sfxOn),
  resume: () => (paused = false),
  toTitle: () => {
    onTitle = true;
    paused = false;
  },
});

function resize() {
  const dpr = window.devicePixelRatio || 1;
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${viewH}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resize);

function updateCamera(w: World) {
  const tx = me.x - viewW / 2;
  const ty = me.y - viewH / 2;
  camera.x = w.width < viewW ? (w.width - viewW) / 2 : clamp(tx, 0, w.width - viewW);
  camera.y = w.height < viewH ? (w.height - viewH) / 2 : clamp(ty, 0, w.height - viewH);
}

function overlayMode(): OverlayMode {
  if (onTitle || !world) return 'title';
  if (world.phase === 'gameover') return 'gameover';
  if (world.phase === 'levelup') return 'levelup';
  if (paused) return 'pause';
  return 'none';
}

// --- fixed-timestep loop: simulation at 60Hz regardless of monitor refresh rate --------------
let last = performance.now();
let acc = 0;
let lastPhase = '';
function frame(now: number) {
  const elapsed = Math.min(0.25, (now - last) / 1000); // clamp after tab switches
  last = now;

  // M / N toggle music / sound anywhere (checked before the sim loop, which clears key presses)
  if (input.consumePress('KeyM')) audio.setMusic(!audio.musicOn);
  if (input.consumePress('KeyN')) audio.setSfx(!audio.sfxOn);

  if (world && !onTitle) {
    // (resuming is handled by the pause overlay's own key handler)
    if (!paused && world.phase === 'playing' && (input.consumePress('Escape') || input.consumePress('KeyP'))) paused = true;
    if (input.consumePress('KeyF')) {
      autoFire = !autoFire;
      store.set('autoFire', autoFire ? '1' : '0');
    }
    if (!paused && world.phase !== 'gameover') {
      acc += elapsed;
      while (acc >= DT) {
        if (me.alive) me.input = input.sample(camera, autoFire);
        step(world);
        effects.handle(world.events);
        audio.handle(world.events, me.id, foot(me));
        input.endFrame();
        acc -= DT;
        if (world.phase !== 'playing') {
          acc = 0;
          break;
        }
      }
    }
    const live = !paused && world.phase === 'playing';
    if (live) {
      for (const h of world.humans) if (h.kind === 'tank' && h.alive && h.hp < h.maxHp * 0.5 && Math.random() < elapsed * 8) effects.smoke(h.x + 8, h.y + 20);
      kickUpDust(world, elapsed);
      medicPulse(world, elapsed);
    }
    effects.update(live ? elapsed : 0);
    updateCamera(world);
    if (world.phase === 'gameover' && lastPhase !== 'gameover') audio.gameOver();
    lastPhase = world.phase;
  }
  // music: the stage's theme (the assault theme once the final assault starts), quieter under menus, silent on the title / after death
  if (world && !onTitle && world.phase !== 'gameover') {
    const theme = world.director.assault ? 'assault' : world.level.biome;
    audio.music(theme, world.runTime / 60, paused ? 0.35 : world.phase === 'levelup' ? 0.55 : 1);
  } else audio.music(null, 0, 1);
  input.endFrame();
  overlay.sync(overlayMode(), world, world ? me : null);
  render();
  requestAnimationFrame(frame);
}

const DUST: Record<string, [number, number, number]> = {
  meadow: [150, 130, 90],
  desert: [214, 190, 140],
  snow: [240, 245, 250],
  city: [150, 150, 150],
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
    if (!h.alive || !h.sprinting) continue;
    if (Math.random() < dt * 14) effects.dust(h.x + 8 - Math.sign(h.input.moveX) * 6, h.y + 53, color);
  }
}

// --- rendering -------------------------------------------------------------------------------
function render() {
  ctx.fillStyle = '#1a2416';
  ctx.fillRect(0, 0, viewW, viewH);
  if (!world) return;
  const w = world;

  ctx.save();
  const sx = (Math.random() - 0.5) * effects.shake;
  const sy = (Math.random() - 0.5) * effects.shake;
  ctx.translate(Math.round(-camera.x + sx), Math.round(-camera.y + sy));

  const view = { x: camera.x, y: camera.y, w: viewW, h: viewH };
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
  drawPickups(ctx, w.pickups, view, w.time);

  // bullet shadows on the ground show how high the shots fly
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  for (const b of w.bullets) if (b.gun !== 'flamer') ctx.fillRect(b.x - 2, b.y - 1, 4, 2);

  // obstacles and people share one depth order: whatever touches the ground lower on screen is in front
  const humans = w.humans.filter((h) => h.alive);
  const onScreen = humans.filter((h) => h.x > view.x - 80 && h.x < view.x + view.w + 80 && h.y > view.y - 120 && h.y < view.y + view.h + 80);
  type Drawable = { key: number; h?: Human; o?: Obstacle };
  const items: Drawable[] = [];
  for (const h of onScreen) items.push({ key: h.y + 56, h });
  // your squad, depth-sorted with everyone else
  for (const op of w.squad) if (op.x > view.x - 80 && op.x < view.x + view.w + 80 && op.y > view.y - 120 && op.y < view.y + view.h + 80) items.push({ key: op.y + 56, h: op });
  for (const o of level.obstacles) if (o.kind !== 'water' && visible(o, view, 80)) items.push({ key: o.y + o.h, o });
  items.sort((a, b) => a.key - b.key);
  for (const it of items) {
    if (it.h) {
      if (it.h.kind === 'tank') drawTank(ctx, it.h, { flash: effects.flashes.has(it.h.id) ? 0.6 : 0, time: w.time });
      else drawHuman(ctx, it.h, { flash: effects.flashes.has(it.h.id) ? 0.8 : 0, recoil: effects.recoil.get(it.h.id) ?? 0, time: w.time });
    } else drawObstacle(ctx, it.o!, level.biome);
  }

  for (const h of onScreen) {
    if (h.team === 'enemy' && h.hp < h.maxHp && !h.invulnerable) {
      const wdt = h.box ? 70 : h.elite ? 40 : 24;
      const by = h.box ? h.y + 51 - 60 : h.y - 20;
      ctx.fillStyle = 'rgba(0,0,0,.4)';
      ctx.fillRect(h.x + 8 - wdt / 2, by, wdt, 4);
      ctx.fillStyle = h.elite ? '#ffd54a' : '#e33';
      ctx.fillRect(h.x + 8 - wdt / 2, by, wdt * (h.hp / h.maxHp), 4);
    }
  }

  drawLasers(onScreen);
  drawBullets(w);
  effects.draw(ctx);
  drawCanopies(ctx, level, [me], view);
  ctx.restore();

  drawOffscreenMarkers(humans);
  if (effects.flash) {
    const f = effects.flash;
    ctx.fillStyle = `rgba(${f.color},${(f.life / f.maxLife) * 0.45})`;
    ctx.fillRect(0, 0, viewW, viewH);
  }
  drawHud(w);
  if (!overlay.isOpen) drawCrosshair();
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
    const sx = h.x + 8 - camera.x;
    const sy = h.y + 20 - camera.y;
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

  // weapons (top-left) with level and reload state
  let y = 36;
  // your squad (top-left): who carries what, its level and reload state
  me.guns.forEach((g) => {
    const s = statsFor(me, g);
    const name = g.evolved ? EVOLUTIONS[g.id].name : GUNS[g.id].name;
    const who = OPERATORS[g.id].callsign;
    const ammo = s.noReload ? '∞' : g.reloadTimer > 0 ? 'reloading' : `${g.ammo}/${s.clip}`;
    text(`${who} · ${name}  Lv${g.level}`, 16, y, 13, 'left', g.evolved ? '#ffd54a' : '#fff');
    text(ammo, 230, y, 11, 'left', 'rgba(255,255,255,.65)');
    if (g.reloadTimer > 0) {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.fillRect(230, y + 3, 50 * (1 - g.reloadTimer / s.reloadTime), 2);
    }
    y += 18;
  });
  if ((p.passives.regen ?? 0) > 0) {
    text(`Doc · Medic  Lv${p.passives.regen}`, 16, y, 13, 'left', '#8ce99a');
    y += 18;
  }
  const passives = PASSIVE_ORDER.filter((id) => (p.passives[id] ?? 0) > 0);
  if (passives.length) {
    const shown = passives.filter((id) => id !== 'regen');
    if (shown.length) text(shown.map((id) => `${PASSIVES[id].name} ${p.passives[id]}`).join(' · '), 16, y + 2, 11, 'left', 'rgba(255,255,255,.75)');
  }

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
  text(autoFire ? 'Auto-fire ON (F)' : 'Auto-fire off (F): hold click', viewW - 16, viewH - 18, 12, 'right', 'rgba(255,255,255,.6)');

  if (effects.banner && !overlay.isOpen) {
    text(effects.banner.text, viewW / 2, viewH / 3, 40, 'center', w.director.assault ? '#ff6b6b' : '#fff');
    if (effects.banner.sub) text(effects.banner.sub, viewW / 2, viewH / 3 + 30, 18, 'center', '#ffd54a');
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
if (import.meta.env.DEV) {
  // debugging/testing hook
  (window as unknown as { __game: object }).__game = {
    get world() {
      return world;
    },
    get me() {
      return me;
    },
    start: (area = stage) => newGame(area),
    choose: (i: number) => world && chooseUpgrade(world, me, i),
    audio,
    step,
    /** draw one frame now (handy when the tab is hidden and rAF is paused) */
    draw: () => {
      if (world) updateCamera(world);
      overlay.sync(overlayMode(), world, world ? me : null);
      render();
    },
  };
}
requestAnimationFrame(frame);
