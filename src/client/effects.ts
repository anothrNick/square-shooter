import { GUNS } from '../shared/guns';
import type { ObstacleKind } from '../shared/level';
import { MISSIONS } from '../shared/missions';
import { OPERATORS } from '../shared/operators';
import { CORPSE_LIFE, type Corpse, type DeathStyle, type Limbs } from './render/human';

export const WRECK_LIFE = 30;
import type { BossId, GameEvent } from '../shared/types';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  grow: number;
  life: number;
  maxLife: number;
  color: [number, number, number];
}

/** Purely cosmetic, client-side effects driven by simulation events. */
const BOSS_SUB: Record<BossId, string> = {
  juggernaut: 'Mini-boss: when it glows, roll out of its path',
  bombardier: 'Mini-boss: keep moving when the shells come down',
  colonel: 'Mini-boss: his troops are tougher near him',
};

export class Effects {
  particles: Particle[] = [];
  flashes = new Map<number, number>(); // human id -> seconds of hit flash left
  recoil = new Map<number, number>(); // human id -> 0..1 gun kick
  corpses: Corpse[] = [];
  muzzle: { x: number; y: number; life: number }[] = [];
  shake = 0;
  banner: { text: string; sub?: string; life: number } | null = null;
  popups: { x: number; y: number; text: string; life: number; color: string }[] = [];
  rings: { x: number; y: number; r: number; life: number; maxLife: number; color: string }[] = [];
  /** full-screen tint flash (level up, final assault) */
  /** directional hit indicators: which way the damage came from, fading */
  hurtMarks: { angle: number; strength: number; life: number; maxLife: number; seed: number }[] = [];
  /** burnt-out tanks */
  wrecks: { x: number; y: number; age: number; side: number }[] = [];
  flash: { color: string; life: number; maxLife: number } | null = null;

  constructor(
    private localId: () => number,
    private debris: (kind: ObstacleKind) => string,
  ) {}

  handle(events: GameEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          if (e.gun !== 'flamer' && e.gun !== 'k9' && e.gun !== 'shield' && e.gun !== 'smoke' && e.gun !== 'radio') this.muzzle.push({ x: e.x, y: e.y, life: 0.05 });
          if (e.gun === 'mortar') for (let i = 0; i < 5; i++) this.smoke(e.x, e.y);
          if (e.gun === 'shield') this.rings.push({ x: e.x, y: e.y + 20, r: 34, life: 0.25, maxLife: 0.25, color: '200,215,230' });
          this.recoil.set(e.by, e.gun === 'flamer' ? 0.25 : e.gun === 'smg' ? 0.6 : 1);
          if (e.ownerId === this.localId()) this.shake = Math.max(this.shake, e.gun === 'shotgun' || e.gun === 'launcher' ? 4 : 1);
          break;
        case 'hit':
          this.flashes.set(e.targetId, 0.12);
          if (e.damage === 0) break; // invulnerable target
          // the original "blood" squares that grow and fade, plus a few spatters
          this.add(e.x, e.y, 0, 0, 1, 18, 0.2, [200, 0, 0]);
          for (let i = 0; i < (this.particles.length > 1500 ? 1 : 4); i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 40 + Math.random() * 80;
            this.add(e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, 2, 0, 0.35, [160, 0, 0]);
          }
          if (e.targetId === this.localId()) this.shake = Math.max(this.shake, 8);
          break;
        case 'death':
          if (e.kind === 'tank') {
            // the tank goes up in a fireball and leaves a burning wreck
            this.wrecks.push({ x: e.footX, y: e.footY, age: 0, side: e.fall });
            this.rings.push({ x: e.footX, y: e.footY - 20, r: 120, life: 0.5, maxLife: 0.5, color: '255,150,40' });
            for (let i = 0; i < 40; i++) {
              const a = Math.random() * Math.PI * 2;
              const s = 60 + Math.random() * 260;
              this.add(e.footX, e.footY - 20, Math.cos(a) * s, Math.sin(a) * s - 40, 4 + Math.random() * 6, 8, 0.8, Math.random() < 0.5 ? [255, 150, 40] : [70, 66, 60]);
            }
            this.shake = Math.max(this.shake, 14);
            break;
          }
          if (e.killerId !== 0) {
            this.corpses.push(makeCorpse(e));
            if (this.corpses.length > 60) this.corpses.shift();
          }
          for (let i = 0; i < (this.particles.length > 1500 ? 6 : 18); i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 30 + Math.random() * 160;
            this.add(e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, 2 + Math.random() * 3, 0, 0.6, [140, 0, 0]);
          }
          break;
        case 'pickup':
          if (e.id !== this.localId()) break;
          if (e.kind === 'heart') this.popup(e.x, e.y - 20, `+${e.value} HP`, '#ff6b6b');
          else if (e.kind === 'shield') this.popup(e.x, e.y - 20, `+${e.value} armor`, '#6bb8ff');
          else if (e.kind === 'magnet') this.popup(e.x, e.y - 20, 'Magnet!', '#ffffff');
          else if (e.kind === 'chest') this.popup(e.x, e.y - 20, 'Chest!', '#ffd54a');
          break;
        case 'explosion':
          this.rings.push({ x: e.x, y: e.y, r: e.r, life: 0.3, maxLife: 0.3, color: '255,170,60' });
          for (let i = 0; i < 14; i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 60 + Math.random() * e.r * 3;
            this.add(e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, 4 + Math.random() * 4, 6, 0.45, Math.random() < 0.5 ? [255, 160, 40] : [90, 80, 70]);
          }
          this.shake = Math.max(this.shake, 5);
          break;
        case 'levelup':
          if (e.id === this.localId()) this.flash = { color: '255,230,120', life: 0.35, maxLife: 0.35 };
          break;
        case 'evolve':
          if (e.id === this.localId()) this.banner = { text: e.name, sub: 'Weapon evolved!', life: 2.5 };
          break;
        case 'elite':
          this.banner = { text: 'An Elite approaches', sub: 'It drops a chest', life: 2.5 };
          break;
        case 'operator': {
          if (e.ownerId !== this.localId()) break;
          const info = OPERATORS[e.role];
          this.banner = { text: `${info.callsign} joins the squad`, sub: e.role === 'medic' ? 'Medic: heals you over time' : `${info.role} · carries the ${GUNS[e.role].name}`, life: 2.2 };
          break;
        }
        case 'mission': {
          const info = MISSIONS[e.kind];
          if (e.phase === 'start') this.banner = { text: 'New mission', sub: `${info.name}: ${info.goal.toLowerCase()}`, life: 3 };
          else if (e.phase === 'complete') {
            this.banner = { text: 'Mission complete', sub: `${info.name}: reward at the site`, life: 3 };
            this.rings.push({ x: e.x, y: e.y - 10, r: 90, life: 0.6, maxLife: 0.6, color: '255,213,74' });
          } else this.banner = { text: 'Mission failed', sub: `${info.name}: out of time`, life: 2.5 };
          break;
        }
        case 'squad':
          this.banner = { text: 'Squad incoming', sub: 'A group is moving in together', life: 2 };
          break;
        case 'assault':
          this.banner = { text: 'FINAL ASSAULT', sub: 'Everything they have. Hold out as long as you can.', life: 4 };
          this.flash = { color: '120,0,0', life: 1.2, maxLife: 1.2 };
          this.shake = 12;
          break;
        case 'down':
          if (e.id === this.localId()) {
            this.banner = { text: "You're down", sub: 'A teammate can revive you: they stand by you for 3 seconds', life: 3.5 };
            this.flash = { color: '120,0,0', life: 0.8, maxLife: 0.8 };
          } else this.banner = { text: 'Teammate down', sub: 'Stand by them to revive', life: 2.5 };
          break;
        case 'revive':
          this.rings.push({ x: e.x, y: e.y - 10, r: 70, life: 0.5, maxLife: 0.5, color: '140,233,154' });
          if (e.id === this.localId()) this.banner = { text: 'Back on your feet', life: 1.8 };
          break;
        case 'boss':
          if (e.phase === 'arrive') {
            this.banner = { text: e.name.toUpperCase(), sub: BOSS_SUB[e.id], life: 3.2 };
            this.flash = { color: '90,0,0', life: 0.6, maxLife: 0.6 };
            this.shake = Math.max(this.shake, 7);
          } else this.banner = { text: `${e.name} down`, sub: 'Grab the stash', life: 2.4 };
          break;
        case 'bossMove':
          if (e.move === 'charge') this.shake = Math.max(this.shake, 5);
          if (e.move === 'rally') this.rings.push({ x: e.x, y: e.y - 10, r: 120, life: 0.6, maxLife: 0.6, color: '120,160,255' });
          break;
        case 'tank':
          this.banner = { text: 'TANK!', sub: 'Heavy armor inbound: watch for its shells', life: 2.6 };
          this.shake = Math.max(this.shake, 6);
          break;
        case 'airstrike':
          if (e.phase === 'run') this.shake = Math.max(this.shake, 9);
          break;
        case 'deploy':
          if (e.kind === 'smoke') break; // the cloud itself is the effect
          for (let i = 0; i < 6; i++) this.dust(e.x + (Math.random() - 0.5) * 16, e.y, [150, 140, 120]);
          break;
        case 'impact': {
          const c = e.kind === 'shield' ? ([220, 230, 240] as [number, number, number]) : hexToRgb(this.debris(e.kind));
          for (let i = 0; i < (e.kind === 'shield' ? 5 : 3); i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 30 + Math.random() * 60;
            this.add(e.x, e.y, Math.cos(a) * s, Math.sin(a) * s - 20, 2, 0, 0.3, c);
          }
          break;
        }
        case 'destroy': {
          const c = hexToRgb(this.debris(e.kind));
          for (let i = 0; i < 18; i++) {
            const px = e.x + Math.random() * e.w;
            const py = e.y - 10 + Math.random() * e.h;
            const a = Math.random() * Math.PI * 2;
            const s = 40 + Math.random() * 120;
            this.add(px, py, Math.cos(a) * s, Math.sin(a) * s - 40, 3 + Math.random() * 3, 0, 0.6, c);
          }
          this.shake = Math.max(this.shake, 3);
          break;
        }
        case 'area':
          this.banner = { text: e.name, life: 3 };
          break;
      }
    }
  }

  /**
   * You took `damage` from direction `angle` (radians, screen space). Hits from about the same
   * direction merge into one smear that gets stronger instead of stacking up.
   */
  hurtFrom(angle: number, damage: number) {
    const strength = Math.min(1, 0.35 + damage / 25);
    const near = this.hurtMarks.find((m) => Math.abs(Math.atan2(Math.sin(m.angle - angle), Math.cos(m.angle - angle))) < 0.35);
    if (near) {
      near.angle = angle;
      near.strength = Math.min(1, Math.max(near.strength * (near.life / near.maxLife), 0) + strength * 0.6);
      near.life = near.maxLife;
      return;
    }
    this.hurtMarks.push({ angle, strength, life: 1.2, maxLife: 1.2, seed: Math.random() * 1000 });
    if (this.hurtMarks.length > 6) this.hurtMarks.shift();
  }

  /** Black smoke curling off a damaged tank or a wreck. */
  smoke(x: number, y: number) {
    const g = 40 + Math.random() * 30;
    this.add(x + (Math.random() - 0.5) * 20, y, (Math.random() - 0.5) * 10, -25 - Math.random() * 20, 5 + Math.random() * 4, 10, 1.4, [g, g, g]);
  }

  /** Kicked-up dust at a sprinting runner's feet. */
  dust(x: number, y: number, color: [number, number, number]) {
    const a = Math.PI + (Math.random() - 0.5) * 1.2;
    this.add(x + (Math.random() - 0.5) * 8, y, Math.cos(a) * 20, -10 - Math.random() * 15, 3 + Math.random() * 2, 6, 0.4, color);
  }

  /** A Medic's heal: a green plus rises off you, with a few sparkles. */
  heal(x: number, y: number) {
    this.popups.push({ x, y, text: '+', life: 0.9, color: '#69db7c' });
    for (let i = 0; i < 4; i++) this.add(x + (Math.random() - 0.5) * 16, y + 10 + Math.random() * 20, 0, -30 - Math.random() * 20, 2, 0, 0.6, [105, 219, 124]);
  }

  private popup(x: number, y: number, text: string, color: string) {
    this.popups.push({ x, y, text, life: 1.2, color });
  }

  /**
   * Screen shake dies down in real time, even while the game is frozen (pause, level-up, game over)
   * and `update` gets no time; otherwise the camera would jitter behind the menu forever.
   */
  settleShake(dt: number) {
    this.shake = Math.max(0, this.shake - dt * 40);
  }

  private add(x: number, y: number, vx: number, vy: number, size: number, grow: number, life: number, color: [number, number, number]) {
    this.particles.push({ x, y, vx, vy, size, grow, life, maxLife: life, color });
  }

  update(dt: number) {
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.9;
      p.vy *= 0.9;
      p.size += p.grow * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const [id, r] of this.recoil) {
      if (r - dt * 10 <= 0) this.recoil.delete(id);
      else this.recoil.set(id, r - dt * 10);
    }
    for (const m of this.hurtMarks) m.life -= dt;
    this.hurtMarks = this.hurtMarks.filter((m) => m.life > 0);
    for (const k of this.corpses) {
      k.age += dt;
      // burning bodies throw off flames and smoke until they're down
      if (k.style === 'burn' && k.age < 1.3 && Math.random() < dt * 40) {
        const x = k.x + k.dx * Math.min(k.age, 1) * 18 + (Math.random() - 0.5) * 14;
        this.add(x, k.y - 20 - Math.random() * 30, (Math.random() - 0.5) * 20, -40 - Math.random() * 40, 3 + Math.random() * 3, 4, 0.45, Math.random() < 0.6 ? [255, 140, 30] : [255, 210, 80]);
        if (Math.random() < 0.3) this.smoke(x, k.y - 40);
      }
    }
    for (const wr of this.wrecks) {
      wr.age += dt;
      if (wr.age < 15 && Math.random() < dt * 5) this.smoke(wr.x, wr.y - 30);
    }
    this.wrecks = this.wrecks.filter((wr) => wr.age < WRECK_LIFE);
    this.corpses = this.corpses.filter((k) => k.age < CORPSE_LIFE);
    for (const [id, t] of this.flashes) {
      if (t - dt <= 0) this.flashes.delete(id);
      else this.flashes.set(id, t - dt);
    }
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= 30 * dt;
    }
    this.popups = this.popups.filter((p) => p.life > 0);
    for (const r of this.rings) r.life -= dt;
    this.rings = this.rings.filter((r) => r.life > 0);
    if (this.flash && (this.flash.life -= dt) <= 0) this.flash = null;
    for (const m of this.muzzle) m.life -= dt;
    this.muzzle = this.muzzle.filter((m) => m.life > 0);
    this.settleShake(dt);
    if (this.banner && (this.banner.life -= dt) <= 0) this.banner = null;
  }

  draw(ctx: CanvasRenderingContext2D) {
    for (const p of this.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = `rgba(${p.color[0]},${p.color[1]},${p.color[2]},${a})`;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (const r of this.rings) {
      const t = 1 - r.life / r.maxLife;
      ctx.strokeStyle = `rgba(${r.color},${1 - t})`;
      ctx.lineWidth = 6 * (1 - t) + 1;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.r * (0.4 + 0.6 * t), r.r * (0.4 + 0.6 * t) * 0.7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,220,140,${0.5 * (1 - t)})`;
      ctx.fill();
    }
    ctx.fillStyle = '#fff6b0';
    for (const m of this.muzzle) ctx.fillRect(m.x - 4, m.y - 4, 8, 8);
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const p of this.popups) {
      ctx.fillStyle = `rgba(0,0,0,${Math.min(1, p.life) * 0.5})`;
      ctx.fillText(p.text, p.x + 1, p.y + 1);
      ctx.globalAlpha = Math.min(1, p.life);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.globalAlpha = 1;
    }
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

type DeathEvent = Extract<GameEvent, { type: 'death' }>;

/** Pick how this body goes down from what killed it and how hard, with some randomness. */
function makeCorpse(e: DeathEvent): Corpse {
  const power = Math.hypot(e.knockX, e.knockY);
  const dx = power > 0 ? e.knockX / power : e.fall;
  const dy = power > 0 ? e.knockY / power : 0;
  const r = Math.random();
  let style: DeathStyle;
  if (e.cause === 'blast') style = 'blown';
  else if (e.cause === 'fire') style = 'burn';
  else if (e.cause === 'melee') style = r < 0.5 ? 'crumple' : 'topple';
  else if (power >= 250 && r < 0.45) style = 'blown';
  else {
    const q = Math.random();
    style = power >= 140 ? (q < 0.45 ? 'stagger' : q < 0.75 ? 'topple' : 'crumple') : q < 0.4 ? 'topple' : q < 0.7 ? 'crumple' : 'stagger';
  }
  // fall toward the push; straight up/down hits pick a side at random
  const fall: 1 | -1 = Math.abs(dx) > 0.3 ? (dx > 0 ? 1 : -1) : Math.random() < 0.5 ? 1 : -1;
  const blown = style === 'blown';
  return {
    x: e.footX,
    y: e.footY,
    colors: e.colors,
    facing: e.facing,
    kind: e.kind,
    id: e.id,
    fall,
    age: 0,
    style,
    dx,
    dy,
    slide: blown ? (e.cause === 'blast' ? 40 + Math.random() * 45 : 24 + Math.random() * 20) : style === 'stagger' ? 16 + Math.random() * 14 : style === 'topple' ? Math.random() * 8 : 4,
    tilt: (Math.PI / 2) * (0.85 + Math.random() * 0.25),
    rest: restPose(style),
    lift: blown ? (e.cause === 'blast' ? 22 + Math.random() * 18 : 8 + Math.random() * 8) : 0,
    charred: e.cause === 'blast' || e.cause === 'fire',
    gun: e.kind !== 'tank' && Math.random() < 0.65,
    r: Math.random(),
  };
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Where the arms and legs end up: a loose sprawl, a heap, a spread-eagle or a curl, each a bit different. */
function restPose(style: DeathStyle): Limbs {
  switch (style) {
    case 'crumple':
      // folded heap: knees bent hard, arms tucked in
      return { armL: rnd(0.1, 0.8), armR: -rnd(0.1, 0.8), elbowL: rnd(0.6, 1.4), elbowR: -rnd(0.6, 1.4), legL: rnd(-0.6, -0.1), legR: rnd(-0.5, 0), kneeL: rnd(1.1, 1.7), kneeR: rnd(0.8, 1.6) };
    case 'blown':
      // thrown flat: spread-eagle
      return { armL: rnd(1.4, 2.6), armR: -rnd(1.4, 2.6), elbowL: rnd(-0.3, 0.5), elbowR: -rnd(-0.3, 0.5), legL: rnd(0.3, 0.65), legR: -rnd(0.3, 0.65), kneeL: rnd(0, 0.5), kneeR: rnd(-0.2, 0.4) };
    case 'burn':
      // curled up
      return { armL: rnd(0.4, 1.2), armR: -rnd(0.4, 1.2), elbowL: rnd(1.4, 2.2), elbowR: -rnd(1.4, 2.2), legL: rnd(-0.9, -0.4), legR: rnd(-0.8, -0.3), kneeL: rnd(1.4, 2), kneeR: rnd(1.2, 1.9) };
    default: {
      // a loose sprawl: one arm flung out, the other anywhere; one knee often bent
      const flung = Math.random() < 0.5;
      return {
        armL: flung ? rnd(1.6, 2.7) : rnd(0.2, 1.2),
        armR: flung ? -rnd(0.2, 1.4) : -rnd(1.4, 2.7),
        elbowL: rnd(-0.4, 0.9),
        elbowR: -rnd(-0.4, 0.9),
        legL: rnd(0.05, 0.5),
        legR: -rnd(0, 0.45),
        kneeL: Math.random() < 0.5 ? rnd(0.4, 1.1) : rnd(0, 0.2),
        kneeR: Math.random() < 0.5 ? rnd(0.4, 1.1) : rnd(0, 0.2),
      };
    }
  }
}
