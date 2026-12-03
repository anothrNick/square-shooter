import type { Rect } from './math';
import type { PassiveId } from './progression';

/**
 * Every operator's kit is a "gun" (so levels, cards and evolutions work the same for all of them).
 * The specialists (k9 … drone) don't shoot like guns: `special` says how they fight (see allies.ts).
 * The last two are mounted on tanks only: never offered to the player.
 */
export type GunId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'flamer' | 'launcher' | 'k9' | 'mortar' | 'turret' | 'shield' | 'drone' | 'sniper' | 'smoke' | 'radio' | 'cannon' | 'mg';

/**
 * How a specialist fights, and what its stats mean:
 * - k9: a dog that runs down and bites enemies. damage = per bite, fireInterval = between bites,
 *   pellets = dogs, bulletSpeed = run speed, range = how far from you it hunts
 * - mortar: shells lobbed over everything onto the thickest crowd. pellets = shells per volley
 * - turret: deploys sentry guns. clip = seconds a turret lasts, reloadTime = before the next one,
 *   pellets = turrets at once, the rest = the turret's gun
 * - shield: walks in front of you blocking bullets, shoves enemies. bulletSize = shield half-width,
 *   range = shove reach, fireInterval = between shoves
 * - drone: flies over cover and shoots down at enemies. range = how far from you it hunts
 * - sniper: picks the most dangerous enemy on screen and takes one huge shot. pellets = targets
 *   per volley
 * - smoke: throws smoke onto enemy groups; enemies in it (or looking through it) can't see to
 *   shoot. blast = cloud radius, clip = seconds a cloud lasts, pellets = grenades per throw,
 *   damage = choking damage per second (Choke only)
 * - radio: calls an airstrike on the thickest crowd: a flare, then a line of bombs. pellets =
 *   bombs, blast = each bomb's radius
 */
export type Special = 'k9' | 'mortar' | 'turret' | 'shield' | 'drone' | 'sniper' | 'smoke' | 'radio';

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
  special?: Special;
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
  // --- specialists (see Special) ---
  k9: {
    id: 'k9',
    name: 'K9',
    desc: 'His dog runs down enemies and pins them in place with its bite. He backs it up with a basic pistol.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 0.55,
    pellets: 1,
    spread: 0,
    fan: true,
    bulletSpeed: 290,
    range: 420,
    damage: 18,
    bulletSize: 0,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 0,
    knockback: 40,
    // Rex holds a plain pistol (his sidearm, see SIDEARM): same sprite as yours
    length: 30,
    yOffset: 2,
    color: '#000',
    rects: mirror(30, [r(0, 0, 6, 3), r(6, 0, 5, 2), r(9, 2, 2, 5), r(7, 3, 2, 4)]),
    arms: [],
    special: 'k9',
  },
  mortar: {
    id: 'mortar',
    name: 'Mortar',
    desc: 'Lobs shells over any cover onto the thickest crowd of enemies.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 3.2,
    pellets: 2,
    spread: 0,
    fan: true,
    bulletSpeed: 0,
    range: 640,
    damage: 45,
    bulletSize: 6,
    bulletColor: '#3a3a2a',
    pierce: 0,
    blast: 60,
    knockback: 220,
    length: 32,
    yOffset: 2,
    color: '#4a5232',
    rects: [r(0, -2, 30, 7), r(28, -3, 4, 9), r(10, 5, 2, 8), r(18, 5, 2, 8)],
    arms: [],
    special: 'mortar',
  },
  turret: {
    id: 'turret',
    name: 'Sentry Turret',
    desc: 'Deploys an auto-turret where he stands and patches up nearby cover.',
    clip: 14,
    reloadTime: 4,
    fireInterval: 0.32,
    pellets: 1,
    spread: 0.06,
    fan: true,
    bulletSpeed: 950,
    range: 420,
    damage: 14,
    bulletSize: 3,
    bulletColor: '#cfe8ff',
    pierce: 0,
    blast: 0,
    knockback: 60,
    length: 22,
    yOffset: 1,
    color: '#8a9099',
    rects: [r(0, 0, 18, 3), r(16, -3, 6, 9), r(18, -1, 4, 5)],
    arms: [],
    special: 'turret',
  },
  shield: {
    id: 'shield',
    name: 'Riot Shield',
    desc: 'Walks in front of you, blocking bullets, and shoves back anyone who gets close. Levels bring more shield bearers to ring you.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 0.9,
    pellets: 1,
    spread: 0,
    fan: true,
    bulletSpeed: 0,
    range: 30,
    damage: 24,
    bulletSize: 16,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 0,
    knockback: 340,
    length: 10,
    yOffset: 0,
    color: '#2a2f36',
    rects: [],
    arms: [],
    special: 'shield',
  },
  drone: {
    id: 'drone',
    name: 'Drone',
    desc: 'His drone flies over cover and shoots down at enemies hiding behind it.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 0.4,
    pellets: 1,
    spread: 0.08,
    fan: true,
    bulletSpeed: 700,
    range: 500,
    damage: 12,
    bulletSize: 3,
    bulletColor: '#b2f2bb',
    pierce: 0,
    blast: 0,
    knockback: 50,
    length: 12,
    yOffset: 2,
    color: '#2a2a2a',
    rects: [r(0, 0, 10, 6), r(2, -4, 1, 4), r(7, -4, 1, 4), r(3, 1, 4, 3)],
    arms: [],
    special: 'drone',
  },
  sniper: {
    id: 'sniper',
    name: 'Sniper Rifle',
    desc: 'Picks off the most dangerous enemy on screen (elites, gunners, marksmen) with one huge shot.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 2.4,
    pellets: 1,
    spread: 0,
    fan: true,
    bulletSpeed: 2400,
    range: 950,
    damage: 140,
    bulletSize: 4,
    bulletColor: '#fff3bf',
    pierce: 0,
    blast: 0,
    knockback: 260,
    length: 46,
    yOffset: 2,
    color: '#2e3424',
    rects: [r(0, 0, 40, 3), r(40, 1, 6, 2), r(8, -3, 14, 3), r(4, 3, 8, 4), r(26, 3, 2, 6)],
    arms: [],
    special: 'sniper',
  },
  smoke: {
    id: 'smoke',
    name: 'Smoke Grenades',
    desc: 'Smothers enemy groups in smoke: inside it (or looking through it) they cannot see to shoot.',
    clip: 6,
    reloadTime: 1,
    fireInterval: 6,
    pellets: 1,
    spread: 0,
    fan: true,
    bulletSpeed: 0,
    range: 520,
    damage: 12,
    bulletSize: 5,
    bulletColor: '#9aa3a8',
    pierce: 0,
    blast: 80,
    knockback: 0,
    length: 10,
    yOffset: 2,
    color: '#5f6a70',
    rects: [r(0, -1, 8, 6), r(2, -3, 4, 2)],
    arms: [],
    special: 'smoke',
  },
  radio: {
    id: 'radio',
    name: 'Airstrike Radio',
    desc: 'Calls in an airstrike: a flare marks the thickest crowd, then a plane lays a line of bombs across it. Heavier bombs as the war drags on.',
    clip: 1,
    reloadTime: 1,
    fireInterval: 14,
    pellets: 6,
    spread: 0,
    fan: true,
    bulletSpeed: 0,
    range: 720,
    damage: 110,
    bulletSize: 0,
    bulletColor: '#ffffff',
    pierce: 0,
    blast: 65,
    knockback: 260,
    length: 10,
    yOffset: 1,
    color: '#2a2a2a',
    rects: [r(0, 0, 6, 9), r(1, -5, 1, 5)],
    arms: [],
    special: 'radio',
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
/** Rex's sidearm: a plain pistol that never levels up and ignores passives. */
export const SIDEARM = { clip: 12, reloadTime: 1.2, damage: 14, fireInterval: 0.45, spread: 0.06, bulletSpeed: 1000, range: 700, bulletSize: 4, bulletColor: '#ffffff', knockback: 80 };

export const GUN_ORDER: GunId[] = ['pistol', 'smg', 'shotgun', 'rifle', 'flamer', 'launcher', 'k9', 'mortar', 'turret', 'shield', 'drone', 'sniper', 'smoke', 'radio'];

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
  /** faster projectiles / a faster dog */
  speed?: number;
  /** shorter reload / redeploy, as a fraction */
  reload?: number;
  /** bigger: the shield's width */
  size?: number;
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
  k9: [
    L('+25% bite damage', { dmg: 0.25 }),
    L('The dog runs 20% faster', { speed: 0.2 }),
    L('+20% bite rate', { rate: 0.2 }),
    L('Hunts 30% further from you', { range: 0.3 }),
    L('+30% bite damage', { dmg: 0.3 }),
    L('+20% bite rate', { rate: 0.2 }),
    L('+40% bite damage', { dmg: 0.4 }),
  ],
  mortar: [
    L('+1 shell per volley', { pellets: 1 }),
    L('+25% damage', { dmg: 0.25 }),
    L('+25% blast radius', { blast: 0.25 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+1 shell per volley', { pellets: 1 }),
    L('+30% damage', { dmg: 0.3 }),
    L('+25% blast radius, +20% range', { blast: 0.25, range: 0.2 }),
  ],
  turret: [
    L('+25% turret damage', { dmg: 0.25 }),
    L('Turrets last 40% longer', { clip: 0.4 }),
    L('+20% turret fire rate', { rate: 0.2 }),
    L('+25% turret range', { range: 0.25 }),
    L('+30% turret damage', { dmg: 0.3 }),
    L('Redeploys 35% sooner', { reload: 0.35 }),
    L('Turret rounds pierce +1 enemy', { pierce: 1 }),
  ],
  // pellets = shield bearers, spaced evenly around you (up to 3)
  shield: [
    L('+30% shove damage', { dmg: 0.3 }),
    L('+1 shield bearer: two now guard you, front and back', { pellets: 1 }),
    L('+20% shove rate', { rate: 0.2 }),
    L('30% wider shields', { size: 0.3 }),
    L('+1 shield bearer: three now ring you', { pellets: 1 }),
    L('Shoves reach 30% further', { range: 0.3 }),
    L('+40% shove damage', { dmg: 0.4 }),
  ],
  drone: [
    L('+25% damage', { dmg: 0.25 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('Hunts 30% further from you', { range: 0.3 }),
    L('+1 round per shot', { pellets: 1 }),
    L('+30% damage', { dmg: 0.3 }),
    L('+20% fire rate', { rate: 0.2 }),
    L('+40% damage', { dmg: 0.4 }),
  ],
  sniper: [
    L('+25% damage', { dmg: 0.25 }),
    L('Fires 20% more often', { rate: 0.2 }),
    L('Shots pierce +1 enemy', { pierce: 1 }),
    L('+30% damage', { dmg: 0.3 }),
    L('Picks off a second target each volley', { pellets: 1 }),
    L('Fires 20% more often', { rate: 0.2 }),
    L('+40% damage', { dmg: 0.4 }),
  ],
  smoke: [
    L('Smoke lasts 30% longer', { clip: 0.3 }),
    L('25% bigger clouds', { blast: 0.25 }),
    L('Throws 20% more often', { rate: 0.2 }),
    L('+1 smoke grenade per throw', { pellets: 1 }),
    L('25% bigger clouds', { blast: 0.25 }),
    L('Smoke lasts 30% longer', { clip: 0.3 }),
    L('Throws 20% more often', { rate: 0.2 }),
  ],
  radio: [
    L('+30% bomb damage', { dmg: 0.3 }),
    L('+1 bomb per run', { pellets: 1 }),
    L('Calls in 25% sooner', { rate: 0.25 }),
    L('25% bigger blasts', { blast: 0.25 }),
    L('+1 bomb per run', { pellets: 1 }),
    L('+40% bomb damage', { dmg: 0.4 }),
    L('Calls in 25% sooner', { rate: 0.25 }),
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
  k9: { name: 'Pack Hunt', passive: 'swiftness', desc: 'A second dog, +40% bite damage, dogs run 25% faster, and bites stun (no shooting back)', mod: { pellets: 1, dmg: 0.4, speed: 0.25 }, bulletColor: '#ffffff' },
  mortar: { name: 'Creeping Barrage', passive: 'demolitions', desc: 'Each volley becomes a line of shells walking through the enemy, +30% damage', mod: { pellets: 3, dmg: 0.3 }, bulletColor: '#5a2a1a' },
  turret: { name: 'Twin Sentries', passive: 'fortify', desc: 'Two turrets at once, +30% fire rate, turrets last 50% longer', mod: { pellets: 1, rate: 0.3, clip: 0.5 }, bulletColor: '#9be7ff' },
  shield: { name: 'Siege Wall', passive: 'suppression', desc: '50% wider shield that reflects blocked shots back at the shooter, +50% shove damage', mod: { size: 0.5, dmg: 0.5 }, bulletColor: '#ffffff' },
  drone: { name: 'Hunter-Killer', passive: 'growth', desc: 'The drone fires mini-missiles that burst on impact, +40% damage', mod: { dmg: 0.4 }, bulletColor: '#ff922b' },
  sniper: { name: 'Overwatch', passive: 'penetration', desc: 'Shots go through walls and every enemy in the line, +50% damage', mod: { dmg: 0.5, pierce: 99 }, bulletColor: '#9be7ff' },
  smoke: { name: 'Choke', passive: 'fortify', desc: 'The smoke chokes: enemies inside take damage and slow to a crawl', mod: { blast: 0.15 }, bulletColor: '#c3d18a' },
  radio: { name: 'Carpet Bomb', passive: 'demolitions', desc: 'Two planes lay parallel lines of bombs, +2 bombs each, +30% damage', mod: { pellets: 2, dmg: 0.3 }, bulletColor: '#ffffff' },
  // tank weapons never evolve (never offered); entries only keep the table complete
  cannon: { name: 'Tank cannon', passive: 'might', desc: '', mod: {}, bulletColor: '#2a2a2a' },
  mg: { name: 'Tank machine gun', passive: 'might', desc: '', mod: {}, bulletColor: '#ffffff' },
};
