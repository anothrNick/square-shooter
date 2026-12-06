import { GUNS, type GunDef, type GunId } from '../../shared/guns';
import type { Vec } from '../../shared/math';
import { OPERATORS } from '../../shared/operators';
import type { Facing, Human, Operator } from '../../shared/types';
import { DODGE_TIME, gunMount, isMelee } from '../../shared/world';
import { cacheSprite, drawCached, pixelLimb, pixelRotated, pixelSprite, type CachedSprite, type PixelRect } from './pixel';

/**
 * The rectangle people, now with joints. Everything is still flat-colored blocks, but limbs are
 * two-segment chains (hip → knee → boot, shoulder → elbow → hand) driven by a walk cycle and
 * simple IK, so hands stay on the gun and feet plant on the ground.
 *
 * Coordinates: the sim's anchor (h.x, h.y) is the top-left of the torso; feet touch the ground at
 * y + 53. Torso parts are authored facing right ("local x") and mirrored when facing left.
 */

/**
 * Mid dodge roll. Sideways: tuck into a ball and tumble through a full turn. Up/down the screen
 * (toward/away from the camera): a forward somersault, the tucked body flipping end over end so
 * it's upside-down at the midpoint (a plain rotation there would read as a cartwheel). The shadow
 * stays on the ground.
 */
function drawRolling(ctx: CanvasRenderingContext2D, h: Human, o: DrawOpts, layer?: () => void) {
  const t = 1 - h.dodgeTime / DODGE_TIME; // 0 → 1 through the roll
  const cx = h.x + 8;
  const cy = h.y + 26; // roughly the body's middle
  ctx.save();
  const sideways = Math.abs(h.dodgeX) > 0.4;
  const arc = Math.sin(t * Math.PI);
  if (sideways) {
    // tuck into a ball (squashed in the body's own frame) and tumble through a full turn
    ctx.translate(cx, cy + 10 + arc * 4);
    ctx.rotate((h.dodgeX > 0 ? 1 : -1) * t * Math.PI * 2);
    ctx.scale(0.85 - 0.15 * arc, 1 - 0.5 * arc);
  } else {
    // flip over the horizontal axis: 1 → edge-on → upside-down → edge-on → 1, tucked throughout,
    // drifting a little along the roll (down the screen when rolling toward the camera)
    const flip = Math.cos(t * Math.PI * 2);
    const thick = Math.sign(flip || 1) * Math.max(0.22, Math.abs(flip)); // never vanishes edge-on
    ctx.translate(cx, cy + 10 + arc * 3 + Math.sign(h.dodgeY) * arc * 4);
    ctx.scale(0.88 - 0.1 * arc, thick * (1 - 0.4 * arc));
  }
  ctx.translate(-cx, -cy);
  drawFigure(ctx, { ...h, sprinting: true, moving: false }, o, layer);
  ctx.restore();
}

export interface DrawOpts {
  /** skip the ground shadow (the roll draws its own, untransformed) */
  noShadow?: boolean;
  /** 0..1 white hit flash */
  flash: number;
  /** 0..1 recoil kick, right after a shot */
  recoil: number;
  /** seconds, for idle motion */
  time: number;
  /**
   * Arms for someone not holding a gun (otherwise empty hands reach out like a brawler's):
   * hanging at the sides, raised in a cheer, clapping, or both hands on a grip at (x, y)
   * relative to the feet (a golf club).
   */
  arms?: 'hang' | 'cheer' | 'clap' | 'boo' | { x: number; y: number; oneHand?: boolean };
  /** seconds into a cheer or clap, for the motion */
  armsT?: number;
}

// --- colors -------------------------------------------------------------------------------------

const rgbCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let c = rgbCache.get(hex);
  if (!c) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6), 16);
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, c);
  }
  return c;
}
const shadeCache = new Map<string, string>();
/** k < 1 darkens, k > 1 lightens; `white` (0..1) blends toward white for the hit flash. */
export function shade(hex: string, k: number, white = 0): string {
  const key = `${hex}|${k}|${white}`;
  let out = shadeCache.get(key);
  if (!out) {
    const [r, g, b] = rgb(hex);
    const f = (v: number) => {
      const s = k <= 1 ? v * k : v + (255 - v) * (k - 1);
      return Math.round(s + (255 - s) * white);
    };
    out = `rgb(${f(r)},${f(g)},${f(b)})`;
    shadeCache.set(key, out);
  }
  return out;
}

const toneCache = new Map<string, string>();
/**
 * Like `shade`, but the way a pixel artist ramps a colour: shadows drift cool (they keep a little
 * more blue than red), highlights drift warm, toward a sunlit cream rather than pure white.
 */
export function tone(hex: string, k: number, white = 0): string {
  const key = `${hex}|${k}|${white}`;
  let out = toneCache.get(key);
  if (!out) {
    const [r, g, b] = rgb(hex);
    let R: number, G: number, B: number;
    if (k <= 1) {
      const d = 1 - k;
      R = r * (1 - d * 1.08);
      G = g * (1 - d * 1.0);
      B = b * (1 - d * 0.78) + 10 * d;
    } else {
      const l = k - 1;
      R = r + (255 - r) * l;
      G = g + (244 - g) * l;
      B = b + (214 - b) * l * 0.9;
    }
    const f = (v: number) => {
      const s = Math.max(0, Math.min(255, v));
      return Math.round(s + (255 - s) * white);
    };
    out = `rgb(${f(R)},${f(G)},${f(B)})`;
    toneCache.set(key, out);
  }
  return out;
}

const HAIR = ['#2b1d0e', '#5a3a1a', '#c9a35a', '#1a1a1a', '#8a3b1a', '#3d2b1f'];
const BOOTS = '#2a2420';
const BELT = '#2a2218';

// --- per-type gear ------------------------------------------------------------------------------

type Rect4 = [number, number, number, number];
interface Gear {
  /** headgear rects (local x from the head's left edge, y from the head's top) */
  head?: { color: string; rects: Rect4[]; backOnly?: boolean; frontOnly?: boolean }[];
  /** drawn over the torso (local x from torso left, y from torso top) */
  torso?: { color: string; rects: Rect4[]; frontOnly?: boolean; backOnly?: boolean }[];
  /** something carried on the back (tank, pack), seen behind the body */
  back?: { color: string; rects: Rect4[] };
  gloves?: string;
  hideHair?: boolean;
}

/** Every member of your squad wears the same red headband (tails flying out the back). */
const HEADBAND = { color: '#c62828', rects: [[0, 2, 10, 2], [-3, 3, 3, 2], [-5, 4, 3, 2]] as Rect4[] };

const GEAR: Record<string, Gear> = {
  // golf spectators: plain clothes, some in a cap
  fan: {},
  fan_cap: { head: [{ color: '#f4f4f0', rects: [[-1, -1, 12, 4]] }, { color: '#f4f4f0', rects: [[1, 2, 10, 2]], frontOnly: true }] },
  // golf: a cap, a polo collar, one white glove
  golfer: {
    head: [{ color: '#f4f4f0', rects: [[-1, -1, 12, 4]] }, { color: '#f4f4f0', rects: [[1, 2, 10, 2]], frontOnly: true }, { color: '#1d5fa8', rects: [[4, 0, 2, 2]], frontOnly: true }],
    torso: [{ color: '#ffffff', rects: [[4, 0, 8, 2]], frontOnly: true }, { color: '#e9e9e4', rects: [[6, 2, 4, 3]], frontOnly: true }],
    gloves: '#f6f6f2',
  },
  // --- your squad: one build per weapon, same headband ---
  op_pistol: {
    // Gunslinger: wide-brimmed hat, a neckerchief, a holster belt
    head: [{ color: '#5a3e24', rects: [[-3, 0, 16, 2], [0, -3, 10, 4]] }, HEADBAND],
    torso: [{ color: '#a33a2a', rects: [[3, 0, 10, 3]], frontOnly: true }, { color: '#4a3220', rects: [[0, 16, 16, 3], [12, 15, 4, 6]] }],
    gloves: '#4a3220',
  },
  op_smg: {
    // Runner: light chest rig, fingerless gloves
    head: [HEADBAND],
    torso: [{ color: '#5a4e34', rects: [[3, 4, 10, 6]] }, { color: '#463c28', rects: [[4, 6, 2, 3], [7, 6, 2, 3], [10, 6, 2, 3]] }],
    gloves: '#2e2a22',
  },
  op_shotgun: {
    // Breacher: heavy vest with shoulder pads, full beard
    head: [HEADBAND, { color: '#3d2b1f', rects: [[4, 7, 6, 4]], frontOnly: true }],
    torso: [{ color: '#2b3038', rects: [[0, 1, 16, 15], [-2, 0, 4, 6], [14, 0, 4, 6]] }, { color: '#1f242a', rects: [[2, 9, 12, 2]] }],
    gloves: '#1a1d22',
  },
  op_rifle: {
    // Marksman: shemagh scarf, ghillie strips on the shoulders
    head: [HEADBAND],
    torso: [{ color: '#b8a77a', rects: [[2, 0, 12, 4], [1, 3, 4, 3]] }, { color: '#55693f', rects: [[-1, 1, 3, 6], [14, 1, 3, 6]] }],
    gloves: '#3a3a2a',
  },
  op_flamer: {
    // Pyro: fireproof hood under the headband, goggles, fuel tank
    head: [{ color: '#7a3a12', rects: [[-1, -1, 12, 12]] }, HEADBAND, { color: '#2a2a2a', rects: [[5, 5, 5, 3]], frontOnly: true }, { color: '#e8a33a', rects: [[6, 5, 3, 1]], frontOnly: true }],
    back: { color: '#a82a1a', rects: [[-5, 1, 5, 14]] },
    gloves: '#3a2a1a',
    hideHair: true,
  },
  op_launcher: {
    // Grenadier: grenade bandolier across the chest
    head: [HEADBAND],
    torso: [{ color: '#2e2a22', rects: [[1, 3, 14, 2], [3, 5, 2, 2], [6, 7, 2, 2], [9, 9, 2, 2]] }, { color: '#4b5320', rects: [[3, 6, 3, 3], [7, 8, 3, 3], [11, 10, 3, 3]] }],
    back: { color: '#4b4a30', rects: [[-4, 2, 5, 10]] },
  },
  op_k9: {
    // K9 handler: patched vest, a coiled leash on the hip, a ball cap
    head: [HEADBAND, { color: '#3a3226', rects: [[-1, -1, 12, 3], [8, 1, 4, 2]], frontOnly: true }],
    torso: [{ color: '#3e3328', rects: [[1, 2, 14, 12]] }, { color: '#c9a35a', rects: [[10, 4, 4, 3]], frontOnly: true }, { color: '#7a3a1a', rects: [[12, 13, 4, 4]] }],
    gloves: '#2e261c',
  },
  op_mortar: {
    // Mortarman: steel helmet, shell bag on the back
    head: [{ color: '#4a5232', rects: [[-1, -2, 12, 5], [-2, 1, 14, 2]] }, HEADBAND],
    torso: [{ color: '#3f4528', rects: [[2, 3, 12, 10]] }],
    back: { color: '#5a5a3a', rects: [[-5, 1, 6, 13]] },
    gloves: '#2e2e22',
    hideHair: true,
  },
  op_turret: {
    // Engineer: orange hard hat, hi-vis stripes, a tool belt
    head: [{ color: '#e8890c', rects: [[-1, -2, 12, 4], [-2, 1, 14, 2]] }, HEADBAND],
    torso: [{ color: '#d9d24a', rects: [[0, 6, 16, 2], [0, 11, 16, 2]] }, { color: '#4a3a22', rects: [[0, 16, 16, 3], [2, 15, 3, 4], [10, 15, 3, 4]] }],
    gloves: '#c97a1a',
    hideHair: true,
  },
  op_shield: {
    // Shield: riot helmet with a visor, heavy armor
    head: [{ color: '#20262e', rects: [[-1, -2, 12, 9]] }, { color: '#7a8a9a', rects: [[5, 3, 6, 4]], frontOnly: true }, HEADBAND],
    torso: [{ color: '#1c222a', rects: [[0, 0, 16, 16], [-2, 0, 4, 7], [14, 0, 4, 7]] }],
    gloves: '#14181d',
    hideHair: true,
  },
  op_drone: {
    // Drone pilot: headset with a mic, antenna on the back pack
    head: [HEADBAND, { color: '#1a1a1a', rects: [[2, 1, 2, 7], [-1, 3, 3, 4]] }, { color: '#1a1a1a', rects: [[4, 7, 5, 1]], frontOnly: true }],
    torso: [{ color: '#2c323b', rects: [[2, 3, 12, 9]] }],
    back: { color: '#2a2e35', rects: [[-4, 2, 5, 10], [-3, -10, 1, 12]] },
    gloves: '#1f2228',
  },
  op_sniper: {
    // Sniper: boonie hat, ghillie strips all over
    head: [{ color: '#55623e', rects: [[-2, -1, 14, 3], [0, -3, 10, 3]] }, HEADBAND],
    torso: [{ color: '#6b7a48', rects: [[0, 2, 3, 8], [5, 4, 2, 9], [10, 1, 3, 7], [13, 6, 3, 8]] }, { color: '#3e4a2a', rects: [[2, 8, 3, 6], [8, 9, 3, 6]] }],
    gloves: '#3a4028',
    hideHair: true,
  },
  op_smoke: {
    // Smoke: gas mask, canisters on the chest rig
    head: [HEADBAND, { color: '#2a2e31', rects: [[4, 4, 7, 6]], frontOnly: true }, { color: '#8a9aa0', rects: [[5, 4, 2, 2], [8, 4, 2, 2]], frontOnly: true }, { color: '#4a5055', rects: [[6, 9, 3, 3]], frontOnly: true }],
    torso: [{ color: '#3a3f44', rects: [[1, 3, 14, 10]] }, { color: '#9aa3a8', rects: [[3, 5, 3, 5], [7, 5, 3, 5], [11, 5, 3, 5]] }],
    gloves: '#2b2f33',
  },
  op_radio: {
    // Radio operator: a big field radio on the back with a whip antenna, headset
    head: [HEADBAND, { color: '#1a1a1a', rects: [[2, 1, 2, 7]] }],
    torso: [{ color: '#4a3e28', rects: [[2, 3, 12, 9]] }],
    back: { color: '#4b5320', rects: [[-6, 0, 7, 15], [-4, -16, 1, 17]] },
    gloves: '#2e2618',
  },
  medic: {
    // Medic: red-cross armband and back pack
    head: [HEADBAND],
    torso: [
      { color: '#ffffff', rects: [[11, 3, 5, 5]], frontOnly: true },
      { color: '#d32f2f', rects: [[13, 3, 1, 5], [11, 5, 5, 1]], frontOnly: true },
      { color: '#ffffff', rects: [[4, 3, 8, 8]], backOnly: true },
      { color: '#d32f2f', rects: [[7, 4, 2, 6], [5, 6, 6, 2]], backOnly: true },
    ],
    back: { color: '#3a5a7a', rects: [[-4, 2, 5, 11]] },
    gloves: '#5b8fb9',
  },
  player: {
    head: [HEADBAND],
    torso: [{ color: '#3b4a5a', rects: [[2, 2, 12, 12]] }, { color: '#2c3845', rects: [[3, 5, 4, 3], [9, 5, 4, 3]] }], // plate carrier
    gloves: '#3a2e24',
  },
  grunt: {
    head: [{ color: '#55663f', rects: [[-1, -1, 12, 5], [-2, 3, 14, 2]] }], // helmet
    gloves: '#3d3a2c',
  },
  scout: {
    head: [{ color: '#c2a35a', rects: [[0, 0, 10, 3], [-4, 2, 5, 2]] }], // cap, worn backwards
    back: { color: '#6b5a2e', rects: [[-4, 3, 5, 10]] },
  },
  shotgunner: {
    head: [
      { color: '#3a1a1a', rects: [[0, -1, 10, 4]] }, // beanie
      { color: '#8b1e1e', rects: [[1, 7, 9, 4]], frontOnly: true }, // bandana over the face
    ],
    gloves: '#2a1a14',
  },
  marksman: {
    head: [{ color: '#3f5a36', rects: [[-3, 1, 16, 2], [0, -2, 10, 4]] }], // boonie hat
    torso: [{ color: '#4a6a3a', rects: [[0, 0, 16, 3]] }], // ghillie collar
  },
  heavy: {
    head: [{ color: '#6b7480', rects: [[-1, -1, 12, 6], [-2, 4, 14, 2]] }, { color: '#2b2f36', rects: [[2, 6, 8, 2]], frontOnly: true }],
    torso: [{ color: '#39424d', rects: [[0, 1, 16, 14], [-2, 0, 4, 5], [14, 0, 4, 5]] }, { color: '#2b323a', rects: [[2, 8, 3, 4], [6, 8, 3, 4], [11, 8, 3, 4]] }],
    gloves: '#1f2328',
  },
  grenadier: {
    head: [
      { color: '#4a2a62', rects: [[0, -1, 11, 3], [8, 0, 4, 2]] }, // beret
      { color: '#5c6166', rects: [[3, 6, 7, 5]], frontOnly: true }, // gas mask
      { color: '#2a2d30', rects: [[7, 8, 4, 4]], frontOnly: true },
    ],
    torso: [{ color: '#2e2a22', rects: [[1, 3, 14, 2]] }, { color: '#4b5320', rects: [[3, 6, 3, 3], [7, 6, 3, 3], [11, 6, 3, 3]] }], // grenade bandolier
  },
  pyro: {
    head: [{ color: '#7a3a12', rects: [[-1, -1, 12, 12]] }, { color: '#2a2a2a', rects: [[4, 4, 7, 6]], frontOnly: true }, { color: '#e8a33a', rects: [[6, 5, 4, 2]], frontOnly: true }],
    back: { color: '#a82a1a', rects: [[-5, 1, 5, 14]] },
    gloves: '#3a2a1a',
    hideHair: true,
  },
  warlord: {
    head: [{ color: '#111111', rects: [[0, -1, 11, 3], [8, 0, 4, 2]] }, { color: '#ffd54a', rects: [[2, 0, 2, 2]] }, { color: '#0d0d0d', rects: [[5, 5, 6, 2]], frontOnly: true }],
    torso: [{ color: '#8b1e1e', rects: [[2, 0, 4, 18], [6, 6, 4, 4], [10, 10, 4, 4]] }, { color: '#ffd54a', rects: [[-1, 0, 4, 2], [13, 0, 4, 2]] }],
    gloves: '#111111',
  },
  mg_gunner: {
    head: [{ color: '#55663f', rects: [[-1, -1, 12, 5], [-2, 3, 14, 2]] }, { color: '#2b2f36', rects: [[4, 4, 7, 2]], frontOnly: true }],
    torso: [{ color: '#c9a227', rects: [[1, 2, 2, 2], [3, 4, 2, 2], [5, 6, 2, 2], [7, 8, 2, 2], [9, 10, 2, 2], [11, 12, 2, 2]] }],
    gloves: '#2b2f20',
  },
  juggernaut: {
    // bomb suit: a full helmet with a narrow visor, thick padded plates
    head: [{ color: '#2c323b', rects: [[-2, -2, 14, 13]] }, { color: '#e8590c', rects: [[3, 4, 8, 2]], frontOnly: true }],
    torso: [{ color: '#2c323b', rects: [[-2, 0, 20, 16], [-4, 0, 5, 7], [15, 0, 5, 7]] }, { color: '#1c2026', rects: [[2, 5, 12, 2], [2, 10, 12, 2]] }],
    gloves: '#1c2026',
    hideHair: true,
  },
  bombardier: {
    // field cap, binoculars round the neck, a radio pack
    head: [{ color: '#4a3c24', rects: [[0, -1, 11, 3], [9, 1, 4, 1]] }],
    torso: [{ color: '#1a1a1a', rects: [[5, 2, 6, 3]], frontOnly: true }, { color: '#c9a227', rects: [[0, 14, 16, 2]] }],
    back: { color: '#3d3524', rects: [[-6, 0, 6, 13]] },
    gloves: '#2a2116',
  },
  colonel: {
    // peaked cap with gold braid, sash and medals
    head: [{ color: '#1e2638', rects: [[-1, -1, 12, 3], [8, 1, 5, 1]] }, { color: '#ffd54a', rects: [[1, 1, 9, 1]] }],
    torso: [{ color: '#ffd54a', rects: [[-1, 0, 4, 2], [13, 0, 4, 2], [3, 5, 2, 2], [6, 5, 2, 2]] }, { color: '#8b1e1e', rects: [[1, 1, 3, 3], [4, 4, 3, 3], [7, 7, 3, 3], [10, 10, 3, 3]] }],
    gloves: '#e9e9e9',
  },
  commander: {
    head: [{ color: '#7a1a1a', rects: [[0, -1, 11, 3], [8, 0, 4, 2]] }, { color: '#ffd54a', rects: [[2, 0, 2, 2]] }], // beret + badge
    torso: [{ color: '#ffd54a', rects: [[-1, 0, 4, 2], [13, 0, 4, 2], [4, 6, 2, 2]] }], // epaulettes, medal
    gloves: '#1a1a1a',
  },
};

// --- gun holds ----------------------------------------------------------------------------------

/** Where the trigger hand and the support hand go, in gun-local coordinates (barrel along +x). */
const GRIPS: Record<GunId, { rear: Vec; fore: Vec }> = {
  pistol: { rear: { x: 21, y: 4 }, fore: { x: 19, y: 5 } },
  smg: { rear: { x: 17, y: 6 }, fore: { x: 26, y: 3 } },
  shotgun: { rear: { x: 12, y: 5 }, fore: { x: 25, y: 4 } },
  rifle: { rear: { x: 21, y: 6 }, fore: { x: 33, y: 3 } },
  flamer: { rear: { x: 9, y: 7 }, fore: { x: 24, y: 3 } },
  launcher: { rear: { x: 14, y: 8 }, fore: { x: 27, y: 6 } },
  k9: { rear: { x: 21, y: 4 }, fore: { x: 19, y: 5 } }, // his pistol
  mortar: { rear: { x: 6, y: 3 }, fore: { x: 20, y: 1 } },
  turret: { rear: { x: 2, y: 1 }, fore: { x: 6, y: 1 } },
  shield: { rear: { x: 0, y: 0 }, fore: { x: 0, y: 0 } },
  drone: { rear: { x: 1, y: 3 }, fore: { x: 9, y: 3 } },
  sniper: { rear: { x: 10, y: 5 }, fore: { x: 28, y: 3 } },
  smoke: { rear: { x: 3, y: 2 }, fore: { x: 5, y: 2 } },
  radio: { rear: { x: 2, y: 3 }, fore: { x: 4, y: 6 } },
  cannon: { rear: { x: 10, y: 2 }, fore: { x: 20, y: 2 } },
  mg: { rear: { x: 8, y: 1 }, fore: { x: 16, y: 1 } },
};

// --- drawing primitives -------------------------------------------------------------------------

/** Two-bone IK: elbow/knee position for a limb from `root` reaching `target`, bending toward `bendDown`. */
function solveJoint(root: Vec, target: Vec, upper: number, lower: number, bendSign: number): { joint: Vec; end: Vec } {
  let dx = target.x - root.x;
  let dy = target.y - root.y;
  let d = Math.hypot(dx, dy);
  const max = upper + lower - 0.01;
  if (d > max) {
    dx *= max / d;
    dy *= max / d;
    d = max;
  }
  d = Math.max(d, Math.abs(upper - lower) + 0.01);
  const a = Math.atan2(dy, dx);
  const cosB = (upper * upper + d * d - lower * lower) / (2 * upper * d);
  const b = Math.acos(Math.max(-1, Math.min(1, cosB)));
  const j1 = { x: root.x + Math.cos(a + b) * upper, y: root.y + Math.sin(a + b) * upper };
  const j2 = { x: root.x + Math.cos(a - b) * upper, y: root.y + Math.sin(a - b) * upper };
  // elbows hang down (larger y); bendSign flips the preference
  const joint = (j1.y - j2.y) * bendSign > 0 ? j1 : j2;
  return { joint, end: { x: root.x + dx, y: root.y + dy } };
}

/** Knee for a leg from `hip` to `foot`: same IK, but knees bend toward the way the body faces. */
function solveKnee(hip: Vec, foot: Vec, upper: number, lower: number, side: number): { joint: Vec; end: Vec } {
  const a = solveJoint(hip, foot, upper, lower, 1);
  const b = solveJoint(hip, foot, upper, lower, -1);
  return (a.joint.x - b.joint.x) * side >= 0 ? a : b;
}

export function drawGunAt(ctx: CanvasRenderingContext2D, def: GunDef, at: Vec, angle: number, scale: number, evolved: boolean, white = 0) {
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(angle);
  if (Math.cos(angle) < 0) ctx.scale(1, -1); // keep the gun upright when aiming left
  ctx.scale(scale, scale);
  const base = evolved ? '#6a4a10' : def.color;
  const body = base.length === 4 && base === '#000' ? '#141414' : base;
  ctx.fillStyle = shade(body, 1, white);
  for (const r of def.rects) ctx.fillRect(r.x, r.y + def.yOffset, r.w, r.h);
  // a thin highlight along the top edge gives the metal some form
  ctx.fillStyle = shade(body, 1.35, white);
  for (const r of def.rects) if (r.w > r.h) ctx.fillRect(r.x, r.y + def.yOffset, r.w, 1);
  ctx.restore();
}

const gunRectCache = new Map<string, PixelRect[]>();
/** The gun in a character's hands: same shapes as `drawGunAt`, turned pixel by pixel, with a lit top edge and a shaded underside. */
function drawGunPixels(ctx: CanvasRenderingContext2D, def: GunDef, at: Vec, angle: number, evolved: boolean, white = 0) {
  const key = `${def.id}|${evolved}|${white}`;
  let rects = gunRectCache.get(key);
  if (!rects) {
    const base = evolved ? '#6a4a10' : def.color;
    const body = base === '#000' ? '#161618' : base;
    const mid = tone(body, 1, white);
    const lit = tone(body, 1.32, white);
    const dark = tone(body, 0.62, white);
    rects = [];
    for (const r of def.rects) {
      const y = r.y + def.yOffset;
      rects.push({ x: r.x, y, w: r.w, h: r.h, color: mid });
      if (r.w > r.h) {
        if (r.h >= 4) rects.push({ x: r.x, y: y + r.h - 1, w: r.w, h: 1, color: dark });
        rects.push({ x: r.x, y, w: r.w, h: 1, color: lit });
      }
    }
    gunRectCache.set(key, rects);
  }
  pixelRotated(ctx, rects, at, angle, Math.cos(angle) < 0);
}

/** Gun-local point → screen, for a gun at `at` rotated by `angle` (mirrored when aiming left). */
function gunPoint(def: GunDef, at: Vec, angle: number, p: Vec, kick: number): Vec {
  const flip = Math.cos(angle) < 0 ? -1 : 1;
  const lx = p.x - kick;
  const ly = (p.y + def.yOffset) * flip;
  return { x: at.x + lx * Math.cos(angle) - ly * Math.sin(angle), y: at.y + lx * Math.sin(angle) + ly * Math.cos(angle) };
}

/** Specialists carry their kit at a fixed angle (radians, facing right) instead of aiming it. */
const CARRY: Partial<Record<GunId, number>> = { mortar: -0.55, turret: 0.95, drone: 0.4, smoke: 0.6, radio: -1.2 };

/** Is the riot shield seen edge-on (aiming sideways) or face-on (aiming toward / away from us)? */
function shieldProfile(h: Human, cx: number, top: number) {
  const a = Math.atan2(h.aimY - top, h.aimX - cx);
  return { side: Math.abs(Math.cos(a)) > 0.72, up: Math.sin(a) < 0 };
}

/** Bulwark's riot shield, held out toward the aim. */
function drawRiotShield(ctx: CanvasRenderingContext2D, h: Human, cx: number, top: number, side: number, evolved: boolean, c: (hex: string, k?: number) => string) {
  const prof = shieldProfile(h, cx, top);
  const rim = evolved ? '#ffd54a' : '#5d6874';
  if (prof.side) {
    // edge-on: a tall slab in front of him
    const x = Math.round(cx + side * 10 - 3);
    ctx.fillStyle = c('#1c2228');
    ctx.fillRect(x, top - 8, 7, 48);
    ctx.fillStyle = c(rim);
    ctx.fillRect(x + (side > 0 ? 5 : 0), top - 8, 2, 48);
    ctx.fillStyle = c('#8fa3b5');
    ctx.fillRect(x + 2, top - 4, 2, 10); // viewport
    return;
  }
  // face-on: the whole shield across his front
  const wd = evolved ? 32 : 26;
  const x = Math.round(cx - wd / 2);
  const y = top - 6;
  ctx.fillStyle = c('#1c2228');
  ctx.fillRect(x, y, wd, 46);
  ctx.fillStyle = c(rim);
  ctx.fillRect(x, y, wd, 2);
  ctx.fillRect(x, y + 44, wd, 2);
  ctx.fillRect(x, y, 2, 46);
  ctx.fillRect(x + wd - 2, y, 2, 46);
  ctx.fillStyle = c('#8fa3b5');
  ctx.fillRect(x + 5, y + 5, wd - 10, 6); // viewport
  ctx.fillStyle = c('#e9eef2');
  ctx.fillRect(x + 6, y + 20, wd - 12, 3); // a white stripe
}

// --- the person ---------------------------------------------------------------------------------

/** foot travel each side of the hip, px; up/down the screen is foreshortened by the 3/4 view */
const STRIDE = 10;
const FORESHORTEN = 0.6;
/** how high a swinging foot lifts, px */
const LIFT = 4;
const THIGH = 13;
const SHIN = 13;
const UPPER_ARM = 8;
const FOREARM = 9;

/**
 * The sprite box a figure is drawn into, and where its anchor (h.x, h.y: the torso's top-left)
 * sits in it. Someone holding a gun needs room for it pointing any way; empty hands need less (and
 * the golf crowds are hundreds of people, so the smaller box matters).
 */
const BOX_GUN = { w: 108, h: 116, ox: 46, oy: 54 };
const BOX_BARE = { w: 60, h: 92, ox: 22, oy: 32 };

/**
 * A person, as pixel art: drawn at one art pixel per world pixel into a small buffer, finished
 * there (hard edges, a selective outline, rim light; see pixel.ts) and put down snapped to the
 * world's pixel grid. The ground shadow and elite ring stay soft, under the sprite.
 */
export function drawHuman(ctx: CanvasRenderingContext2D, h: Human, o: DrawOpts) {
  const rolling = h.dodgeTime > 0 && !o.noShadow;
  if (!o.noShadow) groundMarks(ctx, h, o, rolling);
  const box = h.guns.length || h.kind === 'medic' ? BOX_GUN : BOX_BARE;
  const ix = Math.round(h.x);
  const iy = Math.round(h.y);
  // the same person, moved so the anchor lands on a whole pixel of the buffer
  const dx = box.ox - h.x;
  const dy = box.oy - h.y;
  const local: Human = { ...h, x: box.ox, y: box.oy, aimX: h.aimX + dx, aimY: h.aimY + dy, input: { ...h.input, aimX: h.input.aimX + dx, aimY: h.input.aimY + dy } };
  const lo = { ...o, noShadow: true };
  if (!rolling && cacheable(h, o)) {
    const k = poseKey(local, lo);
    let spr = spriteCache.get(k.key);
    if (spr) {
      // most recently used goes to the back
      spriteCache.delete(k.key);
      spriteCache.set(k.key, spr);
    } else {
      spr = cacheSprite(box.w, box.h, (b, layer) => drawFigure(b, k.h, k.o, layer));
      spriteCache.set(k.key, spr);
      if (spriteCache.size > SPRITE_CACHE_MAX) spriteCache.delete(spriteCache.keys().next().value!);
    }
    drawCached(ctx, spr, ix - box.ox, iy - box.oy);
    return;
  }
  pixelSprite(ctx, ix - box.ox, iy - box.oy, box.w, box.h, (b, layer) => (rolling ? drawRolling(b, local, lo, layer) : drawFigure(b, local, lo, layer)), { canvas: rolling });
}

/**
 * Finished sprites of people with nothing in their hands (crowds, mostly), by pose. Their motion
 * loops (a walk, a clap, a cheer) are snapped to 8 frames a cycle, so a crowd is drawn from a few
 * cached frames per person instead of being finished afresh every frame.
 */
const spriteCache = new Map<string, CachedSprite>();
const SPRITE_CACHE_MAX = 1500;
const FRAMES = 8;

// (a hit's flash and a shot's kick are brief: those frames are drawn fresh; the arms only when
// they're a named motion, not reaching for a point; and a player's gun follows the mouse
// smoothly, not in the cache's steps: there are only ever a few of them)
const cacheable = (h: Human, o: DrawOpts) => (h.team !== 'player' || !h.guns.length) && !o.flash && !o.recoil && (o.arms === undefined || typeof o.arms === 'string');

/** aim directions an armed figure is cached at (the gun turns in 5.6° steps, as a sprite would) */
const AIM_STEPS = 64;

/** periods of the arm motions in drawFigure, seconds */
const ARM_PERIOD = { cheer: Math.PI / 9, clap: Math.PI / 14, boo: (2 * Math.PI) / 18 } as const;

/** The pose snapped to its frame, and a key for it covering everything drawFigure reads. */
function poseKey(h: Human, o: DrawOpts): { key: string; h: Human; o: DrawOpts } {
  const frame = (t: number, period: number) => {
    const f = Math.floor((((t / period) % 1) + 1) % 1 * FRAMES);
    return { f, t: ((f + 0.5) / FRAMES) * period };
  };
  let walk = -1;
  let animTime = h.animTime;
  if (h.moving) {
    const rate = 13 * Math.max(0.6, h.speed);
    const w = frame(h.animTime * rate, Math.PI * 2);
    walk = w.f;
    animTime = w.t / rate;
  }
  let armF = -1;
  let armsT = o.armsT;
  if (o.arms && o.arms !== 'hang') {
    const a = frame(o.armsT ?? 0, ARM_PERIOD[o.arms as keyof typeof ARM_PERIOD]);
    armF = a.f;
    armsT = a.t;
  }
  // (no breathing while the arms are busy: it wouldn't show, and it would triple the frames)
  const breathe = h.moving || armF >= 0 ? 0 : Math.round(Math.sin(o.time * 2.4 + h.id) * 0.6);
  const mx = Math.round(h.input.moveX * 4);
  const my = Math.round(h.input.moveY * 4);
  const ml = Math.hypot(h.input.moveX, h.input.moveY) || 1;
  const c = h.colors;
  // The aim, as a direction snapped to one of AIM_STEPS, set far off along it: everything that
  // reads the aim only wants its angle, from wherever on the body it measures.
  const ax = h.x + 8;
  const ay = h.y + 20;
  const step = Math.round((Math.atan2(h.aimY - ay, h.aimX - ax) / (Math.PI * 2)) * AIM_STEPS);
  const qa = (step / AIM_STEPS) * Math.PI * 2;
  const aimX = ax + Math.cos(qa) * 1e5;
  const aimY = ay + Math.sin(qa) * 1e5;
  const gun = h.guns[0];
  const badge = h.team === 'player' && (gun?.evolved || (h as Partial<Operator>).supportEvolved) ? 1 : 0;
  const key = `${h.look ?? h.kind}|${c.shirt}|${c.pants}|${c.skin}|${h.id % HAIR.length}|${h.facing}|${h.moving ? 1 : 0}${h.sprinting ? 1 : 0}|${walk}|${mx},${my}|${breathe}|${o.arms ?? ''}${armF}|${gun ? `${gun.id}${gun.evolved ? '+' : ''}` : ''}${badge}|${(step + AIM_STEPS) % AIM_STEPS}`;
  // (the move direction only matters as a direction, rounded the same way as the key)
  const input = { ...h.input, moveX: (mx / 4) * ml, moveY: (my / 4) * ml };
  // a time with the same breath, so the cached frame matches its key
  const time = breathe === 0 ? (Math.PI - h.id) / 2.4 : breathe > 0 ? (Math.PI / 2 - h.id) / 2.4 : (-Math.PI / 2 - h.id) / 2.4;
  return { key, h: { ...h, animTime, input, aimX, aimY }, o: { ...o, armsT, time } };
}

/** The soft shadow on the ground under someone (and an elite's pulsing ring). */
function groundMarks(ctx: CanvasRenderingContext2D, h: Human, o: DrawOpts, rolling: boolean) {
  const cx = h.x + 8;
  const ground = h.y + 53;
  ctx.fillStyle = 'rgba(0,0,0,.16)';
  ctx.beginPath();
  ctx.ellipse(cx, ground, rolling ? 13 : 12, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (h.elite) {
    const t = (o.time * 1.5) % 1;
    ctx.strokeStyle = `rgba(255,213,74,${0.8 - t * 0.5})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, ground, 18 + t * 6, 7 + t * 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** The figure itself, drawn straight onto `ctx` (the pixel buffer); shadow and ring are the caller's. */
function drawFigure(ctx: CanvasRenderingContext2D, h: Human, o: DrawOpts, layer: () => void = () => {}) {
  const side = h.facing[0] === 'l' ? -1 : 1;
  const back = h.facing[1] === 'b';
  const w = o.flash;
  const c = (hex: string, k = 1) => tone(hex, k, w);
  const gear = GEAR[h.look ?? h.kind] ?? GEAR.grunt;
  const hair = HAIR[h.id % HAIR.length];
  const skin = h.colors.skin;
  const cx = h.x + 8;
  const ground = h.y + 53;

  // --- motion: walk phase, body bob, idle breathing
  // cadence tuned so planted feet roughly keep pace with the ground (less foot-skating)
  const phase = h.animTime * 13 * Math.max(0.6, h.speed);

  // --- legs: feet step along the direction of travel (not just left/right).
  // In this 3/4 view, steps toward/away from the camera move the foot up/down the screen
  // (foreshortened), and the foot lifts while it swings forward. Knees always point where the
  // body faces, so strafing and backpedaling read correctly.
  let mvx = h.input.moveX;
  let mvy = h.input.moveY;
  const ml = Math.hypot(mvx, mvy);
  if (ml > 0) {
    mvx /= ml;
    mvy /= ml;
  }
  const run = h.sprinting ? 1.35 : 1; // longer, higher strides when sprinting
  const stepDir = { x: mvx * STRIDE * run, y: mvy * STRIDE * FORESHORTEN * (h.sprinting ? 1.15 : 1) };
  // feet sit slightly wider when stepping toward/away from the camera
  const stance = 3 + Math.abs(mvy) * 1;
  const legs = [
    { side: -1, off: Math.PI, k: 0.75 },
    { side: 1, off: 0, k: 1 },
  ].map((leg) => {
    const hipX = cx + stance * side * leg.side;
    let foot: Vec;
    if (h.moving && ml > 0) {
      const p = phase + leg.off;
      const stride = Math.sin(p); // -1 behind … +1 ahead
      const lift = Math.max(0, Math.cos(p)) * LIFT * (h.sprinting ? 1.4 : 1); // only while swinging forward
      foot = { x: hipX + stepDir.x * stride, y: ground - 2 + stepDir.y * stride - lift };
      return { ...leg, hipX, foot, lift };
    } else {
      // relaxed stance: front foot a touch ahead
      foot = { x: hipX + side * (leg.off ? -1.5 : 2), y: ground - 2 };
    }
    return { ...leg, hipX, foot, lift: 0 };
  });

  // Hips drop just enough for both feet to reach, judged on the sideways part of the stride only.
  // A foot stepping toward/away from the camera moves up/down the screen; the leg just looks
  // longer or shorter there, and the body must not bounce with it (that read as hopping).
  const LEG = THIGH + SHIN - 0.6;
  let hipY = Infinity;
  for (const l of legs) {
    const dx = l.foot.x - l.hipX;
    // (a lifted foot doesn't hold the body up, so lift isn't counted here)
    hipY = Math.min(hipY, ground - 2 - Math.sqrt(Math.max(0, LEG * LEG - dx * dx)));
  }
  // a gentle bob for walking up/down: lowest at full stride, highest as the legs pass
  const vbob = h.moving ? Math.abs(Math.sin(phase)) * 1.2 * Math.abs(mvy) : 0;
  const breathe = h.moving ? 0 : Math.round(Math.sin(o.time * 2.4 + h.id) * 0.6);
  const top = Math.round(hipY - 24 + vbob) + breathe;

  // local-right rect helper: x measured from the torso's left edge as if facing right
  const R = (lx: number, ly: number, rw: number, rh: number, color: string, ox = h.x, oy = top, width = 16) => {
    ctx.fillStyle = color;
    ctx.fillRect(side > 0 ? ox + lx : ox + width - lx - rw, oy + ly, rw, rh);
  };

  // --- legs (the one farther from the camera first, and darker)
  const legHipY = top + 24;
  const order = [...legs].sort((l1, l2) => l1.foot.y - l2.foot.y || l1.k - l2.k);
  const drawLegs = () => {
    for (const leg of order) {
      const hip = { x: leg.hipX, y: legHipY };
      const ankle = leg.foot;
      let knee: Vec;
      if (Math.hypot(ankle.x - hip.x, ankle.y - hip.y) >= THIGH + SHIN - 0.5) {
        // stretched toward the camera: a straight leg that simply looks longer on screen
        const t = THIGH / (THIGH + SHIN);
        knee = { x: hip.x + (ankle.x - hip.x) * t, y: hip.y + (ankle.y - hip.y) * t };
      } else {
        const ik = solveKnee(hip, ankle, THIGH, SHIN, side);
        // A knee bending toward/away from the camera barely moves sideways on screen: the leg just
        // looks shorter. So the more the motion is up/down the screen, the more the knee stays in line.
        const sideways = 0.25 + 0.75 * Math.abs(mvx);
        const midX = (hip.x + ankle.x) / 2;
        knee = { x: midX + (ik.joint.x - midX) * (h.moving ? sideways : 1), y: ik.joint.y };
      }
      pixelLimb(ctx, hip, knee, 5, c(h.colors.pants, leg.k), c(h.colors.pants, leg.k * 1.14));
      pixelLimb(ctx, knee, ankle, 4, c(h.colors.pants, leg.k * 0.94), c(h.colors.pants, leg.k * 1.08));
      // boot: upper with a lit cuff, a dark sole, a scuffed highlight on the toe
      const bx = Math.round(ankle.x - (side > 0 ? 2 : 5));
      const by = Math.round(ankle.y - 1);
      ctx.fillStyle = c(BOOTS, leg.k);
      ctx.fillRect(bx, by, 7, 4);
      ctx.fillStyle = c('#4a3f36', leg.k);
      ctx.fillRect(bx, by, 7, 1);
      ctx.fillStyle = c('#110d0b', leg.k);
      ctx.fillRect(bx, by + 3, 7, 1);
      ctx.fillStyle = c('#6a5c50', leg.k);
      ctx.fillRect(side > 0 ? bx + 5 : bx + 1, by + 1, 1, 1);
    }
  };

  // sprinting: the upper body leans into the run
  const lean = h.sprinting ? Math.round(mvx * 2.5) : 0;
  ctx.save();
  ctx.translate(lean, h.sprinting ? 1 : 0);

  // --- arms & gun setup
  const gun = h.guns[0];
  const def = gun ? GUNS[gun.id] : null;
  let gunAt: Vec | null = null;
  let angle = 0;
  let hands: { rear: Vec; fore: Vec } | null = null;
  if (def && gun) {
    const m = gunMount(h);
    angle = m.angle - o.recoil * 0.12 * (Math.cos(m.angle) < 0 ? -1 : 1); // muzzle climbs a touch
    // sprinting: gun drops to a low-ready carry, muzzle down and forward
    if (h.sprinting) angle = side > 0 ? 0.95 : Math.PI - 0.95;
    // specialists don't point their kit at the enemy: they carry it
    const carry = CARRY[gun.id];
    if (carry !== undefined) angle = side > 0 ? carry : Math.PI - carry;
    gunAt = { x: cx, y: top + 3 };
    const kick = o.recoil * 4;
    const g = GRIPS[gun.id];
    hands = { rear: gunPoint(def, gunAt, angle, g.rear, kick), fore: gunPoint(def, gunAt, angle, g.fore, kick) };
    gunAt = gunPoint(def, gunAt, angle, { x: 0, y: -def.yOffset }, kick);
  }
  if (gun?.id === 'shield') {
    const prof = shieldProfile(h, cx, top);
    hands = prof.side ? { rear: { x: cx + side * 6, y: top + 12 }, fore: { x: cx + side * 8, y: top + 18 } } : { rear: { x: cx - 8, y: top + 14 }, fore: { x: cx + 8, y: top + 14 } };
  } else if (h.kind === 'medic') {
    // the Medic carries a med kit in front of the chest, a hand on each side of it
    hands = { rear: { x: cx + 10 * side, y: top + 15 }, fore: { x: cx - 1 * side, y: top + 15 } };
  } else if (isMelee(h)) {
    // reaching out with both hands
    const a = Math.atan2(h.aimY - (top + 4), h.aimX - cx);
    const reach = 15 + (h.moving ? Math.sin(phase * 1.5) * 2 : 0);
    hands = {
      rear: { x: cx + Math.cos(a) * reach, y: top + 5 + Math.sin(a) * reach },
      fore: { x: cx + Math.cos(a) * (reach - 1), y: top + 9 + Math.sin(a) * (reach - 1) },
    };
  }
  if (o.arms) {
    const t = o.armsT ?? 0;
    // hanging: straight down from the shoulders at the edges of the torso, at full length
    const hang = { rear: { x: cx + 7 * side, y: top + 20.5 }, fore: { x: cx - 7 * side, y: top + 20.3 } };
    if (o.arms === 'hang') hands = hang;
    else if (o.arms === 'cheer') {
      // both arms up, pumping
      const pump = Math.abs(Math.sin(t * 9)) * 3;
      hands = { rear: { x: cx + 8 * side, y: top - 9 + pump }, fore: { x: cx - 7 * side, y: top - 10 + pump } };
    } else if (o.arms === 'clap') {
      const apart = 1 + Math.abs(Math.sin(t * 14)) * 4;
      hands = { rear: { x: cx + side * apart, y: top + 11 }, fore: { x: cx - side * (apart - 1), y: top + 12 } };
    } else if (o.arms === 'boo') {
      // shaking a fist (the other arm down)
      const shake = Math.sin(t * 18) * 2;
      hands = { rear: { x: cx + 9 * side + shake, y: top - 6 + Math.abs(shake) }, fore: hang.fore };
    } else if (o.arms.oneHand) hands = { rear: { x: cx + o.arms.x, y: ground + o.arms.y }, fore: hang.fore };
    else hands = { rear: { x: cx + o.arms.x, y: ground + o.arms.y }, fore: { x: cx + o.arms.x - side, y: ground + o.arms.y + 2 } };
  }
  // a hanging arm hangs from the edge of the torso (and the far one hangs behind it); a working
  // arm (holding a gun, clapping) reaches from a little further in
  const hangNear = o.arms === 'hang';
  const hangFar = o.arms === 'hang' || o.arms === 'boo' || (typeof o.arms === 'object' && !!o.arms.oneHand);
  const nearShoulder = { x: cx + (hangNear ? 6.5 : 5) * side, y: top + 4 };
  const farShoulder = { x: cx - (hangFar ? 6.5 : 5) * side, y: top + (hangFar ? 4 : 3) };
  const sleeve = h.colors.shirt;
  const glove = gear.gloves ?? skin;
  const arm = (shoulder: Vec, hand: Vec, k: number) => {
    const { joint, end } = solveJoint(shoulder, hand, UPPER_ARM, FOREARM, 1);
    pixelLimb(ctx, shoulder, joint, 5, c(sleeve, k * 0.9), c(sleeve, k * 1.08));
    pixelLimb(ctx, joint, end, 4, c(skin, k * 0.94), c(skin, k * 1.08));
    const gx = Math.round(end.x - 2);
    const gy = Math.round(end.y - 2);
    ctx.fillStyle = c(glove, k);
    ctx.fillRect(gx, gy, 4, 4);
    ctx.fillStyle = c(glove, k * 1.25);
    ctx.fillRect(gx + 1, gy, 2, 1);
    ctx.fillStyle = c(glove, k * 0.7);
    ctx.fillRect(gx, gy + 3, 4, 1);
  };
  const drawGunNow = () => {
    if (gun?.id === 'shield') drawRiotShield(ctx, h, cx, top, side, gun.evolved, c);
    else if (def && gunAt) drawGunPixels(ctx, def, gunAt, angle, gun!.evolved, w);
    else if (h.kind === 'medic') {
      const kx = Math.round(cx + (side > 0 ? 0 : -10));
      const ky = Math.round(top + 12);
      ctx.fillStyle = c('#f2f2ee');
      ctx.fillRect(kx, ky, 10, 7);
      ctx.fillStyle = c('#c9c9c0');
      ctx.fillRect(kx, ky + 5, 10, 2);
      ctx.fillStyle = c('#d32f2f');
      ctx.fillRect(kx + 4, ky + 1, 2, 5);
      ctx.fillRect(kx + 2, ky + 2, 6, 2);
      // gloved hands on the handles
      ctx.fillStyle = c(glove);
      ctx.fillRect(kx - 2, ky + 2, 3, 3);
      ctx.fillRect(kx + 9, ky + 2, 3, 3);
    }
  };

  // facing us, a hanging far arm is behind the body
  if (!back && hands && hangFar) arm(farShoulder, hands.fore, 0.8);
  // facing away: gun and arms are in front of us, so they go behind the body
  if (back && hands) {
    arm(farShoulder, hands.fore, 0.8);
    drawGunNow();
    // (a hanging near arm shows down our side even from behind: drawn after the torso)
    if (!hangNear) arm(nearShoulder, hands.rear, 0.9);
  }

  // what's behind the body is its own layer, so the body's outline separates it
  layer();
  // legs go with the body (drawn without the sprint lean)
  ctx.save();
  ctx.translate(-lean, h.sprinting ? -1 : 0);
  drawLegs();
  ctx.restore();

  // things worn on the back peek out behind the torso
  if (gear.back) for (const r of gear.back.rects) R(back ? r[0] + 6 : r[0], r[1], r[2], r[3], c(gear.back.color));

  // --- torso
  const shirt = h.colors.shirt;
  R(0, 19, 16, 7, c(h.colors.pants)); // hips
  R(0, 23, 16, 3, c(h.colors.pants, 0.82)); // crotch shadow
  // shirt, shoulders rounded off, lit from the front-top: a three-step ramp across the body
  R(1, 0, 14, 1, c(shirt, 1.12));
  R(0, 1, 16, 18, c(shirt));
  R(0, 1, 2, 18, c(shirt, 0.72)); // back-side shadow
  R(2, 1, 2, 18, c(shirt, 0.86)); // core shadow
  R(11, 2, 3, 9, c(shirt, 1.13)); // chest highlight
  R(12, 3, 1, 5, c(shirt, 1.24)); // hot spot
  R(4, 12, 7, 1, c(shirt, 0.86)); // a crease above the belt
  R(1, 16, 14, 2, c(shirt, 0.82)); // bunched over the belt
  if (!back) {
    R(5, 0, 6, 2, c(shirt, 0.66)); // collar
    R(6, 2, 4, 1, c(shirt, 0.8));
  } else R(7, 3, 1, 12, c(shirt, 0.88)); // spine seam
  if (gear.torso) {
    for (const g of gear.torso) {
      if ((g.frontOnly && back) || (g.backOnly && !back)) continue;
      for (const r of g.rects) R(r[0], r[1], r[2], r[3], c(g.color));
    }
  }
  // an evolved gun earns its carrier a gold shoulder patch
  if (h.team === 'player' && (gun?.evolved || (h as Partial<Operator>).supportEvolved)) R(11, 2, 4, 3, c('#ffd54a'));
  R(0, 18, 16, 3, c(BELT));
  R(0, 18, 16, 1, c(BELT, 1.3));
  if (!back) {
    R(9, 18, 3, 3, c('#b8a26a'));
    R(9, 18, 1, 1, c('#b8a26a', 1.4)); // glint on the buckle
  }

  // --- head
  const headX = h.x + 3 + side; // 10 wide, nudged toward the facing side
  const headY = top - 12;
  const H = (lx: number, ly: number, rw: number, rh: number, color: string) => R(lx, ly, rw, rh, color, headX, headY, 10);
  R(6, -2, 4, 3, c(skin, 0.78)); // neck, in the head's shadow
  // a rounded head: the corners are knocked off
  H(1, 0, 8, 11, c(skin));
  H(0, 1, 10, 9, c(skin));
  H(0, 2, 2, 7, c(skin, 0.84)); // the side away from us, turned from the light
  H(1, 10, 8, 1, c(skin, 0.8)); // under the jaw
  const hairLit = c(hair, 1.35);
  if (back) {
    if (!gear.hideHair) {
      H(1, 0, 8, 1, c(hair));
      H(0, 1, 10, 7, c(hair));
      H(1, 8, 8, 1, c(hair, 0.8));
      H(3, 1, 4, 1, hairLit); // sheen on the crown
      H(2, 2, 1, 2, hairLit);
    }
  } else {
    if (!gear.hideHair) {
      H(1, 0, 8, 1, c(hair));
      H(0, 1, 10, 2, c(hair));
      H(0, 3, 3, 4, c(hair)); // hair down the back of the head
      H(3, 1, 4, 1, hairLit);
      H(9, 3, 1, 1, c(hair)); // a fringe over the brow
    }
    H(3, 5, 2, 3, c(skin, 0.78)); // ear
    H(3, 6, 1, 1, c(skin, 0.62));
    H(6, 4, 3, 1, c(hair, 0.9)); // brow
    H(6, 5, 2, 2, c('#1b1b1b')); // eyes
    H(9, 5, 1, 2, c('#1b1b1b'));
    H(6, 5, 1, 1, c('#e8e4da')); // a catchlight in the near eye
    H(10, 6, 1, 2, c(skin, 0.9)); // the nose, just past the cheek in three-quarter view
    H(8, 7, 2, 1, c(skin, 0.86)); // under the nose
    H(7, 9, 2, 1, c(skin, 0.7)); // mouth
  }
  if (gear.head) {
    for (const g of gear.head) {
      if ((g.frontOnly && back) || (g.backOnly && !back)) continue;
      for (const r of g.rects) H(r[0], r[1], r[2], r[3], c(g.color));
    }
  }

  // arms and gun in front of the body: a layer of their own, outlined over it
  layer();
  if (back && hands && hangNear) arm(nearShoulder, hands.rear, 0.85);

  // --- facing us: far arm, gun, near arm on top of the body
  if (!back && hands) {
    if (!hangFar) arm(farShoulder, hands.fore, 0.8);
    if (h.kind !== 'medic') drawGunNow();
    layer(); // the near arm gets its own line over the gun
    arm(nearShoulder, hands.rear, 1);
    if (h.kind === 'medic') drawGunNow(); // the kit is held out in front of both arms
  }

  ctx.restore();
}

// --- corpses ------------------------------------------------------------------------------------

/**
 * How a body goes down:
 * - topple: falls over sideways, with a little bounce
 * - stagger: stumbles back a step or two with the hit, then topples
 * - crumple: knees buckle and it folds into a heap
 * - blown: thrown through the air by a blast or a big hit, spinning, and lands in a heap away
 * - burn: staggers about on fire, blackening, then collapses
 */
export type DeathStyle = 'topple' | 'stagger' | 'crumple' | 'blown' | 'burn';

export interface Corpse {
  x: number;
  y: number;
  colors: Human['colors'];
  facing: Facing;
  kind: string;
  id: number;
  fall: 1 | -1;
  age: number;
  style: DeathStyle;
  /** unit direction of the killing hit (the body moves this way) */
  dx: number;
  dy: number;
  /** how far it gets pushed / thrown, px */
  slide: number;
  /** how far over it ends up, radians (≈ π/2 is flat out) */
  tilt: number;
  /** blown: how high it flies */
  lift: number;
  /** where the arms and legs end up once it's lying still */
  rest: Limbs;
  /** blackened by fire or a blast */
  charred: boolean;
  /** a dropped gun clatters to the ground beside it */
  gun: boolean;
  /** 0..1, per-body variety (blood size, gun spot…) */
  r: number;
}

export const CORPSE_LIFE = 8;

/**
 * Joint angles of a body, in radians, relative to the body hanging straight (0 = arm/leg along
 * the body). For the left limbs + swings outward; for the right limbs − does. Elbows and knees
 * bend relative to the upper limb.
 */
export interface Limbs {
  armL: number;
  armR: number;
  elbowL: number;
  elbowR: number;
  legL: number;
  legR: number;
  kneeL: number;
  kneeR: number;
}

const HANG: Limbs = { armL: 0.12, armR: -0.12, elbowL: 0.1, elbowR: -0.1, legL: 0.03, legR: -0.03, kneeL: 0, kneeR: 0 };
const mixLimbs = (a: Limbs, b: Limbs, t: number): Limbs => {
  const o = {} as Limbs;
  for (const key of Object.keys(a) as (keyof Limbs)[]) o[key] = a[key] + (b[key] - a[key]) * t;
  return o;
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** overshoots a touch past 1 and settles: a body landing with a little bounce */
const easeOutBack = (t: number) => {
  const c = 1.4;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};

interface Pose {
  /** offset of the feet from where they died */
  ox: number;
  oy: number;
  /** height off the ground (blown) */
  up: number;
  angle: number;
  /** squash of the upright body: sx across, sy along its length */
  sx: number;
  sy: number;
  /** 0..1 how blackened */
  char: number;
  /** on the ground for good (blood/scorch can spread) */
  down: boolean;
  /** seconds since it hit the ground */
  since: number;
  limbs: Limbs;
}

/** 0 → 1 → 0 over the span */
const bell = (t: number) => Math.sin(clamp01(t) * Math.PI);

function corpsePose(k: Corpse): Pose {
  const t = k.age;
  const flat = (e: number) => 1 - 0.3 * e; // lying bodies are foreshortened across
  const f = k.fall;
  /**
   * Limbs through a fall from `t0` lasting `dur`: they fling the opposite way to the fall
   * (inertia) on the way down, then settle into the resting sprawl.
   */
  const falling = (t0: number, dur: number, fling = 1): Limbs => {
    const p = (t - t0) / dur;
    const settle = easeOut(clamp01((t - t0) / (dur + 0.18)));
    const base = mixLimbs(HANG, k.rest, settle);
    const g = bell(p) * fling;
    return {
      ...base,
      armL: base.armL - f * 1.5 * g,
      armR: base.armR - f * 1.5 * g,
      elbowL: base.elbowL + 0.5 * g,
      elbowR: base.elbowR - 0.5 * g,
      legL: base.legL - f * 0.45 * g,
      legR: base.legR - f * 0.25 * g,
      kneeL: base.kneeL + 0.5 * g,
      kneeR: base.kneeR + 0.3 * g,
    };
  };
  switch (k.style) {
    case 'topple': {
      const T = 0.26 + k.r * 0.12;
      const e = t < T ? easeOutBack(t / T) : 1;
      const s = easeOut(clamp01(t / T)) * k.slide;
      return { ox: k.dx * s, oy: k.dy * s * 0.7, up: 0, angle: k.tilt * e * f, sx: flat(clamp01(t / T)), sy: 1, char: 0, down: t >= T, since: t - T, limbs: falling(0, T) };
    }
    case 'stagger': {
      // two stumbling steps back with the hit, arms windmilling, then over
      const S = 0.42;
      const T = 0.26;
      const step = easeOut(clamp01(t / S)) * k.slide;
      const ph = (t / S) * Math.PI * 2;
      const sway = t < S ? Math.sin(ph) * 0.18 * -f : 0;
      const e = t < S ? 0 : t < S + T ? easeOutBack((t - S) / T) : 1;
      const bob = t < S ? -Math.abs(Math.sin(ph)) * 2 : 0;
      let limbs: Limbs;
      if (t < S) {
        const w = Math.sin(ph * 1.5);
        limbs = { armL: 0.9 + w * 0.9, armR: -0.9 + w * 0.9, elbowL: 0.6, elbowR: -0.6, legL: Math.sin(ph) * 0.45, legR: -Math.sin(ph) * 0.45, kneeL: Math.max(0, -Math.sin(ph)) * 0.6, kneeR: Math.max(0, Math.sin(ph)) * 0.6 };
        limbs = mixLimbs(HANG, limbs, clamp01(t / 0.08));
      } else {
        const from: Limbs = { armL: 0.9, armR: -0.9, elbowL: 0.6, elbowR: -0.6, legL: 0, legR: 0, kneeL: 0, kneeR: 0 };
        const fl = falling(S, T);
        limbs = mixLimbs(from, fl, clamp01((t - S) / 0.12));
      }
      return { ox: k.dx * step, oy: k.dy * step * 0.7 + bob, up: 0, angle: sway + k.tilt * e * f, sx: flat(e), sy: 1, char: 0, down: t >= S + T, since: t - S - T, limbs };
    }
    case 'crumple': {
      // knees go (legs fold under, the body sinks), then it folds over into a heap
      const K = 0.22;
      const T = 0.3;
      const knees = easeOut(clamp01(t / K));
      const over = t < K ? 0 : easeOut(clamp01((t - K) / T));
      const kneel: Limbs = { armL: 0.25, armR: -0.25, elbowL: 0.5, elbowR: -0.5, legL: -0.5, legR: -0.35, kneeL: 1.5, kneeR: 1.3 };
      const limbs = t < K ? mixLimbs(HANG, kneel, knees) : mixLimbs(kneel, k.rest, over);
      return { ox: k.dx * k.slide * over, oy: 0, up: 0, angle: f * (0.12 * knees + (k.tilt - 0.12) * over), sx: flat(over * 0.6), sy: 1 - 0.3 * knees, char: 0, down: t >= K + T, since: t - K - T, limbs };
    }
    case 'blown': {
      // thrown by the blast: a tumble, not a spin (a little over-rotation that settles), limbs flailing
      const T = 0.5 + k.r * 0.2;
      const p = clamp01(t / T);
      const e = easeOut(p);
      const s = e * k.slide;
      const air = t < T;
      const wob = Math.sin(p * Math.PI) * 0.45;
      const fl = Math.sin(t * 24 + k.r * 7);
      const settle = easeOut(clamp01((t - T * 0.6) / 0.35));
      const flail: Limbs = { armL: 1.7 + fl * 0.6, armR: -1.7 + fl * 0.6, elbowL: 0.4 - fl * 0.4, elbowR: -0.4 - fl * 0.4, legL: 0.35 + fl * 0.3, legR: -0.35 + fl * 0.3, kneeL: 0.6 + fl * 0.4, kneeR: 0.4 - fl * 0.4 };
      const limbs = mixLimbs(mixLimbs(HANG, flail, clamp01(t / 0.08)), k.rest, settle);
      return {
        ox: k.dx * s,
        oy: k.dy * s * 0.7,
        up: Math.sin(p * Math.PI) * k.lift,
        angle: f * (k.tilt * e + wob),
        sx: flat(air ? e : 1),
        sy: 1,
        char: k.charred ? Math.min(1, t * 3) * 0.75 : 0,
        down: !air,
        since: t - T,
        limbs,
      };
    }
    case 'burn': {
      // reels around on fire, arms beating at the flames, legs stumbling; then drops and curls up
      const F = 0.85 + k.r * 0.35;
      const T = 0.3;
      const jit = t < F ? Math.sin(t * 38 + k.r * 9) * 2 : 0;
      const sway = t < F ? Math.sin(t * 9 + k.r * 5) * 0.22 : 0;
      const wander = Math.min(t, F) * 18;
      const over = t < F ? 0 : easeOut(clamp01((t - F) / T));
      const a = Math.sin(t * 22 + k.r * 7);
      const st = Math.sin(t * 13);
      const reel: Limbs = { armL: 2.4 + a * 0.5, armR: -2.4 + a * 0.5, elbowL: 0.9 + a * 0.5, elbowR: -0.9 + a * 0.5, legL: st * 0.4, legR: -st * 0.4, kneeL: Math.max(0, -st) * 0.7, kneeR: Math.max(0, st) * 0.7 };
      const limbs = t < F ? mixLimbs(HANG, reel, clamp01(t / 0.12)) : mixLimbs(reel, k.rest, over);
      return {
        ox: k.dx * wander + jit,
        oy: k.dy * wander * 0.7,
        up: 0,
        angle: sway * (1 - over) + k.tilt * over * f,
        sx: flat(over),
        sy: 1 - 0.2 * over,
        char: Math.min(1, t / (F + T)) * 0.85,
        down: t >= F + T,
        since: t - F - T,
        limbs,
      };
    }
  }
}

/** A body that topples over (pivoting at the feet), bleeds a little, then fades away. */
/**
 * The rescue hostage: kneeling, blindfolded, hands tied behind the back, trembling a little.
 * `progress` (0..1) draws a green ring while you free them.
 */
export function drawHostage(ctx: CanvasRenderingContext2D, x: number, y: number, time: number, progress: number) {
  const j = Math.round(Math.sin(time * 23) * 0.6); // nervous tremble
  const fx = Math.round(x) + j;
  const fy = Math.round(y);
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  ctx.beginPath();
  ctx.ellipse(fx, fy, 13, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  const R = (rx: number, ry: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(fx + rx, fy + ry, w, h);
  };
  R(-8, -8, 16, 6, '#2b2f3a'); // folded legs
  R(-9, -4, 6, 3, '#1c1c1c'); // shoes
  R(3, -4, 6, 3, '#1c1c1c');
  R(-7, -24, 14, 16, '#e9e6dc'); // white shirt
  R(-1, -24, 2, 9, '#a52a2a'); // tie
  R(-7, -17, 14, 2, '#8a6a3c'); // rope
  R(-7, -12, 14, 2, '#8a6a3c');
  R(-3, -26, 6, 3, '#d9b38c'); // neck
  R(-5, -36, 10, 10, '#d9b38c'); // head
  R(-5, -36, 10, 3, '#3d2b1f'); // hair
  R(-6, -32, 12, 3, '#1a1a1a'); // blindfold
  if (progress > 0) {
    ctx.strokeStyle = 'rgba(0,0,0,.4)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(fx, fy - 18, 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#69db7c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(fx, fy - 18, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    ctx.stroke();
  }
}

export function drawCorpse(ctx: CanvasRenderingContext2D, k: Corpse) {
  const pose = corpsePose(k);
  const alpha = k.age > CORPSE_LIFE - 1.5 ? Math.max(0, (CORPSE_LIFE - k.age) / 1.5) : 1;
  const gear = GEAR[k.kind] ?? GEAR.grunt;
  const fx = k.x + pose.ox;
  const fy = k.y + pose.oy;
  ctx.save();
  ctx.globalAlpha = alpha;
  // where the torso lies, for the pool underneath
  const sin = Math.sin(pose.angle);
  const cos = Math.cos(pose.angle);
  const tx = fx + sin * 36 * pose.sy;
  const ty = fy + 2 - cos * 36 * pose.sy;
  if (pose.down) {
    const grow = Math.min(1, pose.since * 1.6);
    if (k.charred) {
      // scorch mark
      ctx.fillStyle = 'rgba(25,20,15,.4)';
      ctx.beginPath();
      ctx.ellipse(tx, ty + 2, 10 + 14 * grow, 5 + 6 * grow, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (k.style !== 'burn') {
      const r = (5 + 12 * grow) * (0.8 + k.r * 0.5);
      ctx.fillStyle = 'rgba(110,0,0,.55)';
      ctx.beginPath();
      ctx.ellipse(tx, ty, r * 1.4, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // the dropped gun skids out to one side
  if (k.gun) {
    const g = easeOut(clamp01(k.age / 0.35));
    const side = k.r < 0.5 ? -1 : 1;
    const gx = k.x + (k.dx * 22 + side * 14) * g;
    const gy = k.y + (k.dy * 14 + 6) * g - Math.sin(g * Math.PI) * 10;
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate((k.r * 6 - 3) * g);
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(-8, -2, 16, 3);
    ctx.fillRect(-8, 0, 4, 3);
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(-11, -2, 4, 4);
    ctx.restore();
  }
  // shadow on the ground while it's airborne
  if (pose.up > 1) {
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 12, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // the body, as pixel art: worked out upright relative to the feet, then turned and flattened by
  // the pose (once rotated, local x is screen-vertical, so the x squash flattens it)
  const by = fy - 2 - pose.up;
  const bx0 = Math.round(fx);
  const by0 = Math.round(by);
  const pivot = { x: CORPSE_BOX / 2 + (fx - bx0), y: CORPSE_BOX / 2 + (by - by0) };
  const ca = Math.cos(pose.angle);
  const sa = Math.sin(pose.angle);
  const toBox = (x: number, y: number): Vec => {
    const lx = x * pose.sx;
    const ly = y * pose.sy;
    return { x: pivot.x + lx * ca - ly * sa, y: pivot.y + lx * sa + ly * ca };
  };
  // fire and blasts blacken the body (in steps, so colours cache)
  const ch = Math.round(pose.char * 8) / 8;
  const c = (hex: string, k2 = 1) => tone(hex, k2 * (1 - 0.8 * ch));
  const L = pose.limbs;
  const pants = c(k.colors.pants);
  const pantsD = c(k.colors.pants, 0.8);
  const sleeve = c(k.colors.shirt, 0.85);
  const sleeveD = c(k.colors.shirt, 0.72);
  const skin = c(k.colors.skin);
  /** a two-part limb hinged at (px,py): upper part at `a` (0 = straight down the body), lower part bent a further `bend` */
  const limb = (b: CanvasRenderingContext2D, px: number, py: number, a: number, bend: number, l1: number, l2: number, w: number, upper: string, lower: string, end: string, endW: number) => {
    const j = { x: px - Math.sin(a) * l1, y: py + Math.cos(a) * l1 };
    const e = { x: j.x - Math.sin(a + bend) * l2, y: j.y + Math.cos(a + bend) * l2 };
    const A = toBox(px, py);
    const J = toBox(j.x, j.y);
    const E = toBox(e.x, e.y);
    pixelLimb(b, A, J, w, upper);
    pixelLimb(b, J, E, w - 1, lower);
    b.fillStyle = end;
    b.fillRect(Math.round(E.x - endW / 2), Math.round(E.y - endW / 2), endW, endW);
  };
  const torso: PixelRect[] = [
    { x: -8, y: -32, w: 16, h: 7, color: pants },
    { x: -8, y: -51, w: 16, h: 20, color: c(k.colors.shirt) },
    { x: -8, y: -51, w: 3, h: 20, color: c(k.colors.shirt, 0.78) },
    { x: -8, y: -34, w: 16, h: 3, color: c(BELT) },
    { x: -3, y: -53, w: 6, h: 2, color: c(k.colors.skin, 0.8) },
    { x: -5, y: -63, w: 10, h: 11, color: skin },
  ];
  if (!gear.hideHair) torso.push({ x: -5, y: -63, w: 10, h: 3, color: c(HAIR[k.id % HAIR.length]) });
  if (gear.head?.[0]) for (const r of gear.head[0].rects) torso.push({ x: -5 + r[0], y: -63 + r[1], w: r[2], h: r[3], color: c(gear.head[0].color) });
  // (pixelRotated scales x and y alike; the pose's squash goes on the rects themselves)
  const squashed = torso.map((r) => ({ ...r, x: r.x * pose.sx, y: r.y * pose.sy, w: r.w * pose.sx, h: r.h * pose.sy }));
  // Once the body has come to rest its sprite doesn't change (only the pool and the fade do), so
  // it's finished once and reused: a battlefield of bodies costs next to nothing.
  const bodyKey = `${bx0},${by0},${pivot.x.toFixed(2)},${pivot.y.toFixed(2)},${pose.angle.toFixed(3)},${pose.sx.toFixed(3)},${pose.sy.toFixed(3)},${ch},${L.legL.toFixed(3)},${L.kneeL.toFixed(3)},${L.legR.toFixed(3)},${L.kneeR.toFixed(3)},${L.armL.toFixed(3)},${L.elbowL.toFixed(3)},${L.armR.toFixed(3)},${L.elbowR.toFixed(3)}`;
  const held = corpseSprites.get(k);
  if (held?.spr && held.key === bodyKey) {
    drawCached(ctx, held.spr, bx0 - CORPSE_BOX / 2, by0 - CORPSE_BOX / 2, alpha);
    return;
  }
  const paintBody = (b: CanvasRenderingContext2D, layer: () => void) => {
      // the far-side limbs first, then the body, then the near-side limbs, each outlined over the last
      limb(b, -3.5, -27, L.legL, L.kneeL, 13, 13, 5, pantsD, pantsD, c(BOOTS), 5);
      limb(b, -8, -49, L.armL, L.elbowL, 8, 8, 4, sleeveD, sleeveD, skin, 3);
      layer();
      pixelRotated(b, squashed, pivot, pose.angle, false);
      layer();
      limb(b, 3.5, -27, L.legR, L.kneeR, 13, 13, 5, pants, pants, c(BOOTS), 5);
      limb(b, 8, -49, L.armR, L.elbowR, 8, 8, 4, sleeve, sleeve, skin, 3);
  };
  // the same pose two frames running: it's at rest, worth keeping
  if (held && held.last === bodyKey) {
    const spr = cacheSprite(CORPSE_BOX, CORPSE_BOX, paintBody);
    corpseSprites.set(k, { key: bodyKey, last: bodyKey, spr });
    drawCached(ctx, spr, bx0 - CORPSE_BOX / 2, by0 - CORPSE_BOX / 2, alpha);
    return;
  }
  corpseSprites.set(k, { key: '', last: bodyKey, spr: null });
  pixelSprite(ctx, bx0 - CORPSE_BOX / 2, by0 - CORPSE_BOX / 2, CORPSE_BOX, CORPSE_BOX, paintBody, { alpha });
}

/** each body's finished sprite once it lies still (`last`: last frame's pose, to spot that) */
const corpseSprites = new WeakMap<Corpse, { key: string; last: string; spr: CachedSprite | null }>();

/** the box a corpse's body is drawn in, with the feet at its middle (a body is ~65 px long, any way up) */
const CORPSE_BOX = 150;

// --- avatars (operator picker) -----------------------------------------------------------------

const avatarCache = new Map<string, string>();

/**
 * A portrait of an operator as an image URL: drawn with the same renderer as in play (their
 * outfit, colors and kit), standing three-quarters toward you, scaled up crisp.
 */
export function operatorAvatar(id: GunId, scale = 3): string {
  const key = `${id}|${scale}`;
  const hit = avatarCache.get(key);
  if (hit) return hit;
  const info = OPERATORS[id];
  const classic = id === 'pistol';
  const W = 40;
  const H = 74;
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.scale(scale, scale);
  const x = 12;
  const y = 14;
  const h = {
    id: 3,
    team: 'player',
    kind: classic ? 'player' : `op_${id}`,
    name: info.callsign,
    x,
    y,
    facing: 'rf',
    moving: false,
    animTime: 0,
    aimX: x + 60,
    aimY: y + 14,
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
    guns: [{ id, level: 1, evolved: false, ammo: 1, cooldown: 0, reloadTimer: 0 }],
    pinned: 0,
    stunned: 0,
    suppressed: 0,
    still: 0,
    box: null,
    colors: { shirt: classic ? '#9a9a9a' : info.shirt, pants: classic ? '#333' : info.pants, skin: info.skin },
    input: { moveX: 0, moveY: 0, aimX: x + 60, aimY: y + 14, fire: false, reload: false, sprint: false, dodge: false },
  } as Human;
  drawHuman(ctx, h, { flash: 0, recoil: 0, time: 0 });
  const url = c.toDataURL();
  avatarCache.set(key, url);
  return url;
}
