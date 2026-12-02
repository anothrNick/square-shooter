import type { Rect } from './math';
import type { PassiveId } from './progression';

/** The last two are mounted on tanks only: never offered to the player. */
export type GunId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'flamer' | 'launcher' | 'cannon' | 'mg';

export interface GunDef {
  id: GunId;
  name: string;
  /** one line for the level-up card */
  desc: string;
  clip: number;
  /** seconds */
  reloadTime: number;
  /** seconds between shots */
  fireInterval: number;
  /** projectiles per shot */
  pellets: number;
  /** total cone in radians */
  spread: number;
  /** extra projectiles fan out evenly (pistol, rifle…) instead of scattering randomly (shotgun) */
  fan: boolean;
  /** px / second */
  bulletSpeed: number;
  /** px before the bullet expires */
  range: number;
  damage: number;
  bulletSize: number;
  bulletColor: string;
  /** enemies a projectile passes through before it stops */
  pierce: number;
  /** explosion radius (0 = none): the projectile bursts on contact and hurts everything nearby */
  blast: number;
  /** push on hit, px/s */
  knockback: number;
  /** Sprite: rectangles drawn along +x from the shoulder pivot (barrel points right). */
  length: number;
  yOffset: number;
  color: string;
  rects: Rect[];
  arms: Rect[];
}

// Pistol/shotgun sprites are the original hand-drawn "left" shapes, converted so the barrel
// points along +x. The renderer mirrors vertically when aiming left, so one set covers both sides.
const mirror = (len: number, rs: Rect[]): Rect[] => rs.map((r) => ({ ...r, x: len - r.x - r.w }));
const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

export const GUNS: Record<GunId, GunDef> = {
  pistol: {
    id: 'pistol',
    name: 'Pistol',
    desc: 'Reliable sidearm.',
    clip: 12,
    reloadTime: 1.1,
    fireInterval: 0.3,
    pellets: 1,
    spread: 0.04,
    fan: true,
    bulletSpeed: 1000,
    range: 800,
    damage: 22,
    bulletSize: 4,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 0,
    knockback: 120,
    length: 30,
    yOffset: 2,
    color: '#000',
    rects: mirror(30, [r(0, 0, 6, 3), r(6, 0, 5, 2), r(9, 2, 2, 5), r(7, 3, 2, 4)]),
    arms: mirror(30, [r(6, 2, 6, 4), r(12, 3, 20, 3), r(10, 0, 11, 3)]),
  },
  smg: {
    id: 'smg',
    name: 'SMG',
    desc: 'Sprays fast, light rounds.',
    clip: 30,
    reloadTime: 1.6,
    fireInterval: 0.085,
    pellets: 1,
    spread: 0.16,
    fan: false,
    bulletSpeed: 1000,
    range: 600,
    damage: 10,
    bulletSize: 3,
    bulletColor: '#fff3c4',
    pierce: 0,
    blast: 0,
    knockback: 50,
    length: 34,
    yOffset: 2,
    color: '#1d1d1d',
    rects: [r(2, 1, 6, 2), r(8, 0, 16, 4), r(24, 1, 10, 2), r(16, 4, 3, 7), r(10, 4, 3, 5)],
    arms: [r(0, 3, 11, 3), r(11, 2, 12, 3)],
  },
  shotgun: {
    id: 'shotgun',
    name: 'Shotgun',
    desc: 'A wide blast of pellets that shoves enemies back.',
    clip: 6,
    reloadTime: 1.9,
    fireInterval: 0.8,
    pellets: 7,
    spread: 0.38,
    fan: false,
    bulletSpeed: 1100,
    range: 380,
    damage: 12,
    bulletSize: 3,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 0,
    knockback: 160,
    length: 38,
    yOffset: 2,
    color: '#000',
    rects: mirror(38, [r(0, 0, 5, 3), r(5, 0, 15, 4), r(20, 0, 7, 2), r(27, 0, 3, 5), r(30, 0, 8, 7)]),
    arms: mirror(38, [r(10, 2, 7, 3), r(20, 2, 7, 4), r(25, 5, 15, 3)]),
  },
  rifle: {
    id: 'rifle',
    name: 'Rifle',
    desc: 'Long range, punches through one enemy.',
    clip: 10,
    reloadTime: 1.8,
    fireInterval: 0.45,
    pellets: 1,
    spread: 0.02,
    fan: true,
    bulletSpeed: 1500,
    range: 1100,
    damage: 45,
    bulletSize: 4,
    bulletColor: '#d9f2ff',
    pierce: 1,
    blast: 0,
    knockback: 140,
    length: 48,
    yOffset: 2,
    color: '#3b3226',
    rects: [r(0, 0, 8, 5), r(8, 0, 20, 4), r(28, 1, 20, 2), r(20, 4, 4, 7), r(12, 4, 3, 5), r(14, -3, 9, 2)],
    arms: [r(0, 3, 13, 3), r(13, 2, 18, 3)],
  },
  flamer: {
    id: 'flamer',
    name: 'Flamethrower',
    desc: 'Short-range stream of fire that burns through crowds.',
    clip: 80,
    reloadTime: 2.0,
    fireInterval: 0.05,
    pellets: 1,
    spread: 0.4,
    fan: false,
    bulletSpeed: 380,
    range: 170,
    damage: 4,
    bulletSize: 6,
    bulletColor: '#ff9a2e',
    pierce: 3,
    blast: 0,
    knockback: 0,
    length: 40,
    yOffset: 2,
    color: '#5b2a1c',
    rects: [r(0, 0, 10, 5), r(10, 1, 22, 3), r(32, 0, 8, 5), r(5, 5, 9, 7)],
    arms: [r(0, 3, 12, 3), r(12, 2, 14, 3)],
  },
  launcher: {
    id: 'launcher',
    name: 'Grenade Launcher',
    desc: 'Lobs grenades that explode on contact.',
    clip: 4,
    reloadTime: 2.2,
    fireInterval: 0.9,
    pellets: 1,
    spread: 0.05,
    fan: true,
    bulletSpeed: 520,
    range: 520,
    damage: 40,
    bulletSize: 7,
    bulletColor: '#3d4a25',
    pierce: 0,
    blast: 70,
    knockback: 200,
    length: 42,
    yOffset: 2,
    color: '#3e4a2b',
    rects: [r(0, -1, 34, 7), r(34, -2, 8, 9), r(12, 6, 4, 6), r(22, 6, 3, 5)],
    arms: [r(0, 3, 14, 3), r(14, 2, 14, 3)],
  },
  // --- tank weapons (enemy-only) ---
  cannon: {
    id: 'cannon',
    name: 'Tank cannon',
    desc: 'A slow, heavy explosive shell.',
    clip: 1,
    reloadTime: 3.2,
    fireInterval: 0.2,
    pellets: 1,
    spread: 0.03,
    fan: true,
    bulletSpeed: 440,
    range: 720,
    damage: 110,
    bulletSize: 9,
    bulletColor: '#2a2a2a',
    pierce: 0,
    blast: 95,
    knockback: 300,
    length: 40,
    yOffset: 0,
    color: '#333',
    rects: [r(0, -2, 40, 5)],
    arms: [],
  },
  mg: {
    id: 'mg',
    name: 'Tank machine gun',
    desc: 'Coaxial machine gun.',
    clip: 36,
    reloadTime: 2.4,
    fireInterval: 0.09,
    pellets: 1,
    spread: 0.14,
    fan: false,
    bulletSpeed: 950,
    range: 650,
    damage: 13,
    bulletSize: 3,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 0,
    knockback: 60,
    length: 30,
    yOffset: 0,
    color: '#222',
    rects: [r(0, -1, 30, 2)],
    arms: [],
  },
};

/** Guns the player can unlock (the tank's weapons aren't among them). */
export const GUN_ORDER: GunId[] = ['pistol', 'smg', 'shotgun', 'rifle', 'flamer', 'launcher'];

// --- leveling ------------------------------------------------------------------------------------

/** Additive bonuses: dmg 0.25 = +25% damage, pellets 1 = one more projectile… */
export interface GunMod {
  dmg?: number;
  rate?: number;
  pellets?: number;
  pierce?: number;
  clip?: number;
  range?: number;
  blast?: number;
}

export const MAX_GUN_LEVEL = 8;

const L = (desc: string, mod: GunMod) => ({ desc, mod });

/** What each level adds; index 0 is level 2. */
export const GUN_LEVELS: Record<GunId, { desc: string; mod: GunMod }[]> = {
  pistol: [
    L('+1 projectile', { pellets: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('Pierces +1 enemy', { pierce: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+1 projectile', { pellets: 1 }),
    L('+30% damage', { dmg: 0.3 }),
  ],
  smg: [
    L('+20% damage', { dmg: 0.2 }),
    L('+50% magazine', { clip: 0.5 }),
    L('+15% fire rate', { rate: 0.15 }),
    L('Pierces +1 enemy', { pierce: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+1 projectile', { pellets: 1 }),
    L('+20% fire rate', { rate: 0.2 }),
  ],
  shotgun: [
    L('+2 pellets', { pellets: 2 }),
    L('+20% damage', { dmg: 0.2 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+2 pellets', { pellets: 2 }),
    L('+25% damage', { dmg: 0.25 }),
    L('Pellets pierce +1 enemy', { pierce: 1 }),
    L('+2 pellets, +15% range', { pellets: 2, range: 0.15 }),
  ],
  rifle: [
    L('+25% damage', { dmg: 0.25 }),
    L('Pierces +1 enemy', { pierce: 1 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+30% damage', { dmg: 0.3 }),
    L('Pierces +1 enemy', { pierce: 1 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+40% damage', { dmg: 0.4 }),
  ],
  flamer: [
    L('+20% damage', { dmg: 0.2 }),
    L('+20% range', { range: 0.2 }),
    L('+1 flame per shot', { pellets: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+20% range, burns +1 more', { range: 0.2, pierce: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+1 flame per shot', { pellets: 1 }),
  ],
  launcher: [
    L('+25% blast radius', { blast: 0.25 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+1 grenade', { pellets: 1 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+25% blast radius', { blast: 0.25 }),
    L('+30% damage', { dmg: 0.3 }),
    L('+1 grenade', { pellets: 1 }),
  ],
  cannon: [],
  mg: [],
};

export interface Evolution {
  name: string;
  /** the passive you need (at any level) alongside a max-level gun */
  passive: PassiveId;
  desc: string;
  mod: GunMod;
  /** bottomless magazine */
  noReload?: boolean;
  bulletColor: string;
}

/** Max out a gun while holding its paired passive and it can evolve. */
export const EVOLUTIONS: Record<GunId, Evolution> = {
  pistol: { name: 'Twin Fang', passive: 'haste', desc: '+1 projectile, +60% damage, +30% fire rate, pierces +1', mod: { pellets: 1, dmg: 0.6, rate: 0.3, pierce: 1 }, bulletColor: '#ffe066' },
  smg: { name: 'Hailstorm', passive: 'quickhands', desc: 'Never reloads, +40% damage, pierces +1', mod: { dmg: 0.4, pierce: 1 }, noReload: true, bulletColor: '#9be7ff' },
  shotgun: { name: 'Thunderclap', passive: 'might', desc: '+4 pellets, +50% damage, pellets pierce +1', mod: { pellets: 4, dmg: 0.5, pierce: 1 }, bulletColor: '#ffd36b' },
  rifle: { name: 'Railgun', passive: 'luck', desc: 'Pierces everything, double damage', mod: { pierce: 99, dmg: 1 }, bulletColor: '#5ff2ff' },
  flamer: { name: "Dragon's Breath", passive: 'plating', desc: '+60% damage, +40% range, +1 flame, burns through everything', mod: { dmg: 0.6, range: 0.4, pellets: 1, pierce: 99 }, bulletColor: '#b26bff' },
  launcher: { name: 'Cluster Bomb', passive: 'magnet', desc: '+60% blast radius, +1 grenade, +50% damage', mod: { blast: 0.6, pellets: 1, dmg: 0.5 }, bulletColor: '#ff5a3c' },
  // tank weapons never evolve (never offered); entries only keep the table complete
  cannon: { name: 'Tank cannon', passive: 'might', desc: '', mod: {}, bulletColor: '#2a2a2a' },
  mg: { name: 'Tank machine gun', passive: 'might', desc: '', mod: {}, bulletColor: '#ffffff' },
};
