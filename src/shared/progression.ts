import { EVOLUTIONS, GUN_LEVELS, GUN_ORDER, GUNS, MAX_GUN_LEVEL, type GunDef, type GunId, type GunMod } from './guns';
import { nextRandom } from './math';
import { carrierName, OPERATORS } from './operators';
import type { GunState, Human, Progression, World } from './types';

// --- passives -----------------------------------------------------------------------------------

export type PassiveId =
  | 'might'
  | 'haste'
  | 'quickhands'
  | 'vitality'
  | 'plating'
  | 'swiftness'
  | 'magnet'
  | 'growth'
  | 'luck'
  | 'suppression'
  | 'fortify'
  | 'penetration'
  | 'adrenaline'
  | 'scavenger'
  | 'demolitions';

export const PASSIVES: Record<PassiveId, { name: string; desc: string; max: number }> = {
  might: { name: 'Might', desc: '+10% damage for all guns', max: 5 },
  haste: { name: 'Haste', desc: '+8% fire rate for all guns', max: 5 },
  quickhands: { name: 'Quick Hands', desc: '-8% reload time', max: 5 },
  vitality: { name: 'Vitality', desc: '+20 max health', max: 5 },
  plating: { name: 'Plating', desc: '+20 max armor (armor soaks 60% of each hit)', max: 5 },
  swiftness: { name: 'Swiftness', desc: '+10% move speed, +15% faster stamina recovery', max: 5 },
  magnet: { name: 'Magnet', desc: '+35% pickup radius', max: 5 },
  growth: { name: 'Growth', desc: '+10% XP (in co-op, for the whole party)', max: 5 },
  luck: { name: 'Luck', desc: '+20% drop chance, sometimes a 4th choice', max: 5 },
  suppression: { name: 'Suppression', desc: 'Your hits pin enemies down: they shoot slower and wilder (+0.4s per level)', max: 5 },
  fortify: { name: 'Fortify', desc: 'Hold still to dig in: -6% damage taken and +0.6 armor per second', max: 5 },
  penetration: { name: 'Penetration', desc: 'Your shots punch through low cover (+15% chance)', max: 5 },
  adrenaline: { name: 'Adrenaline', desc: 'Under 40% health: +8% fire rate and +6% move speed', max: 5 },
  scavenger: { name: 'Scavenger', desc: '+4% chance a kill drops an armor shard', max: 5 },
  demolitions: { name: 'Demolitions', desc: '+10% blast radius and explosive damage; cover you break bursts', max: 5 },
};

/** Adrenaline kicks in under this share of max health. */
export const ADRENALINE_AT = 0.4;
export const PASSIVE_ORDER = Object.keys(PASSIVES) as PassiveId[];

/** Squad size: you plus four operators (gun carriers and the Medic share the slots). */
export const MAX_SQUAD = 5;
/** @deprecated use MAX_SQUAD (kept for old call sites/tests) */
export const MAX_GUNS = MAX_SQUAD;
/** this player's squad limit (smaller in co-op) */
/** co-op: seconds to pick a card (world.ts runs the clock) */
export const PICK_SECONDS = 15;
export const squadCap = (h: Human) => h.prog?.squadCap ?? MAX_SQUAD;

// --- the Medic ----------------------------------------------------------------------------------

export const MEDIC_MAX_LEVEL = 8;
/** What each Medic level adds; index 0 is level 2. */
export const MEDIC_LEVELS = [
  '+0.3 health per second',
  '+0.3 health per second',
  'Patches your armor too: +0.4 armor per second',
  '+0.35 health per second',
  'Emergency aid: triple healing while you are under 30% health',
  '+0.4 health per second',
  '+0.5 health per second, +0.4 armor per second',
];
/** Max the Medic while holding this passive and he can evolve. */
export const MEDIC_EVOLUTION = {
  name: 'Combat Surgeon',
  passive: 'vitality' as PassiveId,
  desc: 'Double healing and armor repair; emergency aid heals four times as fast',
};

/** Healing per second the Medic gives at his current level (null if you don't have him). */
export function medicStats(p: Progression | undefined): { hps: number; aps: number; emergency: number } | null {
  const m = p?.medic;
  if (!m) return null;
  const L = m.level;
  let hps = 0.6 + 0.3 * Math.min(L - 1, 2) + (L >= 5 ? 0.35 : 0) + (L >= 7 ? 0.4 : 0) + (L >= 8 ? 0.5 : 0);
  let aps = (L >= 4 ? 0.4 : 0) + (L >= 8 ? 0.4 : 0);
  let emergency = L >= 6 ? 3 : 1;
  if (m.evolved) {
    hps *= 2;
    aps = Math.max(aps, 0.4) * 2;
    emergency = 4;
  }
  return { hps, aps, emergency };
}

export const squadSize = (h: Human) => h.guns.length + (h.prog?.medic ? 1 : 0);
export const medicCanEvolve = (h: Human) => !!h.prog?.medic && !h.prog.medic.evolved && h.prog.medic.level >= MEDIC_MAX_LEVEL && passiveLevel(h, MEDIC_EVOLUTION.passive) > 0;
export const MAX_PASSIVES = 5;
export const START_REROLLS = 3;
export const START_BANISHES = 3;
/** skipping a level-up refunds this share of the XP that level cost */
export const SKIP_REFUND = 0.4;

export const passiveLevel = (h: Human, id: PassiveId) => h.prog?.passives[id] ?? 0;
/** Swiftness: move (and roll) speed multiplier, and stamina recovery multiplier */
export const swiftSpeed = (h: Human) => 1 + 0.1 * passiveLevel(h, 'swiftness');
export const swiftRecovery = (h: Human) => 1 + 0.15 * passiveLevel(h, 'swiftness');

// --- XP -----------------------------------------------------------------------------------------

/** XP needed to go from `level` to `level + 1`. Quick at first, slower later. */
export const xpForLevel = (level: number) => Math.round(5 + (level - 1) * 4 + Math.pow(level - 1, 2) * 0.2);

export function newProgression(): Progression {
  return { level: 1, xp: 0, xpNext: xpForLevel(1), passives: {}, pending: 0, chests: 0, chest: false, choices: null, rerolls: START_REROLLS, banishes: START_BANISHES, banished: [], medic: null };
}

/**
 * Co-op: how much of each gem's XP the party gets. XP is shared (everyone gets every gem), and a
 * party kills far faster than one player (2 players ≈ 2.3×, 3 ≈ 4×, 4 ≈ 5× the kills), on top
 * of having smaller squads to fill. Unscaled, a party maxed its builds around minute 9; this
 * keeps level-ups coming until about the end of the run.
 */
export const coopXpShare = (players: number) => (players < 2 ? 1 : 0.8 / Math.pow(players, 1.2));

/** How much more XP this player gets: Growth, plus Training from meta progression. */
export const xpMultiplier = (h: Human) => 1 + 0.1 * passiveLevel(h, 'growth') + (h.prog?.xpBonus ?? 0);

/**
 * Adds XP (Growth applied); returns how many levels were gained. Co-op passes the party's shared
 * multiplier, so everyone's XP stays identical.
 */
export function addXp(h: Human, amount: number, mult = xpMultiplier(h)): number {
  const p = h.prog;
  if (!p) return 0;
  p.xp += amount * mult;
  let gained = 0;
  while (p.xp >= p.xpNext) {
    p.xp -= p.xpNext;
    p.level++;
    p.xpNext = xpForLevel(p.level);
    p.pending++;
    gained++;
  }
  return gained;
}

// --- gun stats ----------------------------------------------------------------------------------

export interface GunStats extends GunDef {
  noReload: boolean;
}

/** Effective stats of a held gun: base + its levels + evolution + the owner's passives. */
export function gunStats(g: GunState, passives: Progression['passives'] = {}, lowHp = false, bonusDamage = 0): GunStats {
  const d = GUNS[g.id];
  const m: Required<GunMod> = { dmg: 0, rate: 0, pellets: 0, pierce: 0, clip: 0, range: 0, blast: 0, speed: 0, reload: 0, size: 0 };
  const add = (mod: GunMod) => {
    for (const k of Object.keys(mod) as (keyof GunMod)[]) m[k] += mod[k] ?? 0;
  };
  const levels = GUN_LEVELS[g.id];
  for (let i = 0; i < g.level - 1 && i < levels.length; i++) add(levels[i].mod);
  const evo = g.evolved ? EVOLUTIONS[g.id] : null;
  if (evo) add(evo.mod);
  const lv = (id: PassiveId) => passives[id] ?? 0;
  const explosive = d.blast > 0 ? 1 + 0.1 * lv('demolitions') : 1;
  const adrenaline = lowHp ? 1 + 0.08 * lv('adrenaline') : 1;
  return {
    ...d,
    name: evo ? evo.name : d.name,
    bulletColor: evo ? evo.bulletColor : d.bulletColor,
    damage: d.damage * (1 + m.dmg) * (1 + 0.1 * lv('might')) * explosive * (1 + BONUS_DAMAGE * bonusDamage),
    fireInterval: d.fireInterval / ((1 + m.rate) * (1 + 0.08 * lv('haste')) * adrenaline),
    clip: Math.round(d.clip * (1 + m.clip)),
    reloadTime: d.reloadTime * (1 - m.reload) * (1 - 0.08 * lv('quickhands')),
    pellets: d.pellets + m.pellets,
    pierce: d.pierce + m.pierce,
    range: d.range * (1 + m.range),
    blast: d.blast * (1 + m.blast) * explosive,
    bulletSpeed: d.bulletSpeed * (1 + m.speed),
    bulletSize: d.bulletSize * (1 + m.size),
    noReload: !!evo?.noReload,
  };
}

export function newGunState(id: GunId): GunState {
  return { id, level: 1, evolved: false, ammo: GUNS[id].clip, cooldown: 0, reloadTimer: 0 };
}

// --- level-up choices ---------------------------------------------------------------------------

export type ChoiceKind = 'newGun' | 'gunLevel' | 'evolve' | 'newPassive' | 'passiveLevel' | 'newMedic' | 'medicLevel' | 'heal' | 'armor' | 'bonusMedals' | 'bonusDamage' | 'bonusHealth';

export interface Choice {
  kind: ChoiceKind;
  gun?: GunId;
  passive?: PassiveId;
  /** the card is about the Medic (new, level, or evolution) */
  medic?: boolean;
  name: string;
  desc: string;
  /** the level you'd be at after picking it (1 for new things) */
  level: number;
  maxLevel: number;
}

/** Evolutions you qualify for right now: a max-level gun plus its paired passive. */
export function evolvableGuns(h: Human): GunId[] {
  return h.guns.filter((g) => !g.evolved && g.level >= MAX_GUN_LEVEL && passiveLevel(h, EVOLUTIONS[g.id].passive) > 0).map((g) => g.id);
}

/**
 * Every card you could be offered, with a weight. Weights lean on what you already have, so
 * a run snowballs into a build instead of spreading thin:
 * - levels for guns/passives you own are much likelier than new things
 * - an item's evolution partner gets a boost once you own the other half
 * - a ready evolution is the most likely card of all
 */
/** What a card is about (a gun or a passive), for banishing. */
export const choiceKey = (c: Choice) => (c.medic ? 'medic' : c.gun ? `gun:${c.gun}` : c.passive ? `passive:${c.passive}` : `misc:${c.kind}`);

/** Only things you don't own yet can be banished (banishing your own gun's levels would just lock it). */
export const canBanish = (c: Choice) => c.kind === 'newGun' || c.kind === 'newPassive' || c.kind === 'newMedic';

export function choicePool(h: Human): { c: Choice; weight: number }[] {
  const banished = new Set(h.prog?.banished ?? []);
  return rawChoicePool(h).filter((x) => !banished.has(choiceKey(x.c)));
}

function rawChoicePool(h: Human): { c: Choice; weight: number }[] {
  const out: { c: Choice; weight: number }[] = [];
  const owned = new Set(h.guns.map((g) => g.id));
  const passives = h.prog?.passives ?? {};
  const ownedPassives = PASSIVE_ORDER.filter((p) => (passives[p] ?? 0) > 0);
  const medic = h.prog?.medic ?? null;
  const pairedWithOwnedGun = (p: PassiveId) => h.guns.some((g) => EVOLUTIONS[g.id].passive === p) || (!!medic && MEDIC_EVOLUTION.passive === p);
  const hpLost = 1 - h.hp / h.maxHp;

  // the Medic: an operator like the gun carriers (takes a squad slot, levels, evolves)
  if (medicCanEvolve(h)) {
    out.push({ c: { kind: 'evolve', medic: true, name: `Doc: Medic → ${MEDIC_EVOLUTION.name}`, desc: MEDIC_EVOLUTION.desc, level: MEDIC_MAX_LEVEL, maxLevel: MEDIC_MAX_LEVEL }, weight: 12 });
  }
  if (medic && medic.level < MEDIC_MAX_LEVEL) {
    out.push({ c: { kind: 'medicLevel', medic: true, name: `Doc · ${medic.evolved ? MEDIC_EVOLUTION.name : 'Medic'}`, desc: MEDIC_LEVELS[medic.level - 1], level: medic.level + 1, maxLevel: MEDIC_MAX_LEVEL }, weight: 3 + hpLost * 2 });
  }
  if (!medic && squadSize(h) < squadCap(h)) {
    const partner = (passives[MEDIC_EVOLUTION.passive] ?? 0) > 0;
    out.push({ c: { kind: 'newMedic', medic: true, name: 'Medic · Med kit', desc: 'Doc joins your squad and heals you over time (+0.6 health per second).', level: 1, maxLevel: MEDIC_MAX_LEVEL }, weight: (partner ? 2.4 : 1.2) + hpLost * 1.5 });
  }

  for (const id of evolvableGuns(h)) {
    const e = EVOLUTIONS[id];
    out.push({ c: { kind: 'evolve', gun: id, name: `${carrierName(h, id)}: ${GUNS[id].name} → ${e.name}`, desc: e.desc, level: MAX_GUN_LEVEL, maxLevel: MAX_GUN_LEVEL }, weight: 12 });
  }
  for (const g of h.guns) {
    if (g.level >= MAX_GUN_LEVEL) continue;
    const gunName = g.evolved ? EVOLUTIONS[g.id].name : GUNS[g.id].name;
    const name = `${carrierName(h, g.id)} · ${gunName}`;
    out.push({ c: { kind: 'gunLevel', gun: g.id, name, desc: GUN_LEVELS[g.id][g.level - 1].desc, level: g.level + 1, maxLevel: MAX_GUN_LEVEL }, weight: 3 });
  }
  if (squadSize(h) < squadCap(h)) {
    for (const id of GUN_ORDER) {
      if (owned.has(id)) continue;
      const partner = (passives[EVOLUTIONS[id].passive] ?? 0) > 0;
      const op = OPERATORS[id];
      out.push({ c: { kind: 'newGun', gun: id, name: `${op.role} · ${GUNS[id].name}`, desc: `${op.callsign} joins your squad. ${GUNS[id].desc}`, level: 1, maxLevel: MAX_GUN_LEVEL }, weight: partner ? 2.4 : 1.2 });
    }
  }
  for (const p of ownedPassives) {
    const lvl = passives[p]!;
    if (lvl >= PASSIVES[p].max) continue;
    out.push({ c: { kind: 'passiveLevel', passive: p, name: PASSIVES[p].name, desc: PASSIVES[p].desc, level: lvl + 1, maxLevel: PASSIVES[p].max }, weight: pairedWithOwnedGun(p) ? 3.5 : 2.2 });
  }
  if (ownedPassives.length < MAX_PASSIVES) {
    for (const p of PASSIVE_ORDER) {
      if ((passives[p] ?? 0) > 0) continue;
      out.push({ c: { kind: 'newPassive', passive: p, name: PASSIVES[p].name, desc: PASSIVES[p].desc, level: 1, maxLevel: PASSIVES[p].max }, weight: pairedWithOwnedGun(p) ? 2.5 : 1 });
    }
  }
  // patch-up cards: a portion back, likelier the more you're hurting, never when you're nearly full
  if (hpLost > 0.1) out.push({ c: healCard(h), weight: 0.4 + hpLost * 5 });
  if (h.maxArmor > 0) {
    const armorLost = 1 - h.armor / h.maxArmor;
    if (armorLost > 0.25) out.push({ c: armorCard(h), weight: 0.2 + armorLost * 2 });
  }
  return out;
}

/** Field Dressing heals this share of max health; Spare Plates restores this share of max armor. */
export const HEAL_SHARE = 0.3;
export const ARMOR_SHARE = 0.5;

function healCard(h: Human): Choice {
  const amount = Math.round(Math.min(h.maxHp - h.hp, h.maxHp * HEAL_SHARE));
  return { kind: 'heal', name: 'Field Dressing', desc: `Restore ${Math.round(HEAL_SHARE * 100)}% of your health (+${amount})`, level: 1, maxLevel: 1 };
}

function armorCard(h: Human): Choice {
  const amount = Math.round(Math.min(h.maxArmor - h.armor, h.maxArmor * ARMOR_SHARE));
  return { kind: 'armor', name: 'Spare Plates', desc: `Restore ${Math.round(ARMOR_SHARE * 100)}% of your armor (+${amount})`, level: 1, maxLevel: 1 };
}

/** Fallback cards once everything is maxed out. */
const fillers = (h: Human): Choice[] => [healCard(h), armorCard(h)];

/** medals per Spoils card, damage per Overdrive card, max health per Conditioning card */
export const BONUS_MEDALS = 2;
export const BONUS_DAMAGE = 0.04;
export const BONUS_HEALTH = 10;
const bonusOf = (h: Human) => h.prog?.bonus ?? { medals: 0, damage: 0, health: 0 };

/** Everything's maxed: cards that still mean something, and stack as often as you take them. */
function bonusCards(h: Human): Choice[] {
  const b = bonusOf(h);
  return [
    { kind: 'bonusMedals', name: 'Spoils of War', desc: `+${BONUS_MEDALS} medals, banked when the run ends${b.medals ? ` (${b.medals * BONUS_MEDALS} so far)` : ''}`, level: b.medals + 1, maxLevel: 0 },
    { kind: 'bonusDamage', name: 'Overdrive', desc: `+${Math.round(BONUS_DAMAGE * 100)}% damage for your whole squad${b.damage ? ` (now +${Math.round(b.damage * BONUS_DAMAGE * 100)}%)` : ''}`, level: b.damage + 1, maxLevel: 0 },
    { kind: 'bonusHealth', name: 'Conditioning', desc: `+${BONUS_HEALTH} max health, and heal ${BONUS_HEALTH}${b.health ? ` (now +${b.health * BONUS_HEALTH})` : ''}`, level: b.health + 1, maxLevel: 0 },
  ];
}

/** 3 weighted-random distinct cards (sometimes 4 with Luck). */
export function rollChoices(h: Human, rand: () => number, exclude: Choice[] = []): Choice[] {
  const skip = new Set(exclude.map(choiceKey));
  const pool = choicePool(h).filter((x) => !skip.has(choiceKey(x.c)));
  const count = 3 + (rand() < 0.1 * passiveLevel(h, 'luck') ? 1 : 0);
  const out: Choice[] = [];
  // fully upgraded: the stacking bonuses (plus a heal if you're hurt)
  if (!choicePool(h).length) {
    out.push(...bonusCards(h));
    if (h.hp < h.maxHp * 0.6) out.push(healCard(h));
    return out;
  }
  while (out.length < count && pool.length) {
    let roll = rand() * pool.reduce((s, p) => s + p.weight, 0);
    let i = 0;
    while (i < pool.length - 1 && (roll -= pool[i].weight) >= 0) i++;
    out.push(pool[i].c);
    pool.splice(i, 1);
  }
  for (const f of fillers(h)) if (out.length < 2 && !out.some((o) => o.kind === f.kind)) out.push(f);
  return out;
}

export function applyChoice(h: Human, c: Choice) {
  const p = h.prog!;
  switch (c.kind) {
    case 'newGun':
      if (squadSize(h) < squadCap(h) && !h.guns.some((g) => g.id === c.gun)) h.guns.push(newGunState(c.gun!));
      break;
    case 'newMedic':
      if (!p.medic && squadSize(h) < squadCap(h)) p.medic = { level: 1, evolved: false };
      break;
    case 'medicLevel':
      if (p.medic && p.medic.level < MEDIC_MAX_LEVEL) p.medic.level++;
      break;
    case 'gunLevel': {
      const g = h.guns.find((x) => x.id === c.gun);
      if (g && g.level < MAX_GUN_LEVEL) g.level++;
      break;
    }
    case 'evolve': {
      if (c.medic) {
        if (p.medic) p.medic.evolved = true;
        break;
      }
      const g = h.guns.find((x) => x.id === c.gun);
      if (g) g.evolved = true;
      break;
    }
    case 'newPassive':
    case 'passiveLevel': {
      const id = c.passive!;
      p.passives[id] = Math.min(PASSIVES[id].max, (p.passives[id] ?? 0) + 1);
      if (id === 'vitality') {
        h.maxHp += 20;
        h.hp += 20;
      }
      if (id === 'plating') {
        h.maxArmor += 20;
        h.armor += 20;
      }
      break;
    }
    case 'heal':
      h.hp = Math.min(h.maxHp, h.hp + h.maxHp * HEAL_SHARE);
      break;
    case 'armor':
      h.armor = Math.min(h.maxArmor, h.armor + h.maxArmor * ARMOR_SHARE);
      break;
    case 'bonusMedals':
    case 'bonusDamage':
    case 'bonusHealth': {
      const b = (p.bonus ??= { medals: 0, damage: 0, health: 0 });
      if (c.kind === 'bonusMedals') b.medals++;
      else if (c.kind === 'bonusDamage') b.damage++;
      else {
        b.health++;
        h.maxHp += BONUS_HEALTH;
        h.hp = Math.min(h.maxHp, h.hp + BONUS_HEALTH);
      }
      break;
    }
  }
  // a magazine resize shouldn't leave you with more rounds than fit, or none at all
  for (const g of h.guns) g.ammo = Math.min(Math.max(g.ammo, 1), gunStats(g, p.passives).clip);
}

// --- level-up flow -------------------------------------------------------------------------------
// Solo, the run pauses while you pick. In co-op it never pauses: whoever's picking stands still and
// can't be hurt (see markPickers in world.ts) while everyone else plays on.

/** more than one player in the run */
const coop = (w: World) => w.humans.filter((h) => h.team === 'player' && h.prog).length > 1;

/** The evolution cards you could take right now (a chest shows all of them). */
export const evolveChoices = (h: Human): Choice[] => rawChoicePool(h).filter((x) => x.c.kind === 'evolve').map((x) => x.c);

/** Put up the next screen: a chest's evolution pick first, then level-ups. False if nothing is waiting. */
function showNext(w: World, h: Human): boolean {
  const p = h.prog!;
  p.pickTimer = PICK_SECONDS;
  while (p.chests > 0) {
    const evos = evolveChoices(h);
    if (evos.length) {
      p.chest = true;
      p.choices = evos;
      return true;
    }
    // (another chest already took the evolution): it's a free level-up instead
    p.chests--;
    p.pending++;
  }
  p.chest = false;
  if (p.pending > 0) {
    p.choices = rollChoices(h, () => nextRandom(w.rng));
    return true;
  }
  p.choices = null;
  return false;
}

export function openLevelUp(w: World, h: Human) {
  if (!showNext(w, h)) return;
  if (!coop(w)) w.phase = 'levelup';
  w.events.push({ type: 'levelup', id: h.id, level: h.prog!.level });
}

function closeOrNext(w: World, h: Human) {
  const p = h.prog!;
  if (p.chest) p.chests--;
  else p.pending--;
  if (!showNext(w, h) && w.phase === 'levelup' && !w.humans.some((o) => o.prog?.choices)) w.phase = 'playing';
}

export function chooseUpgrade(w: World, h: Human, index: number): boolean {
  const c = h.prog?.choices?.[index];
  if (w.phase === 'gameover' || !c) return false;
  applyChoice(h, c);
  if (c.kind === 'evolve') w.queued.push(c.medic ? { type: 'evolve', id: h.id, name: MEDIC_EVOLUTION.name } : { type: 'evolve', id: h.id, gun: c.gun!, name: EVOLUTIONS[c.gun!].name });
  closeOrNext(w, h);
  return true;
}

export function rerollChoices(w: World, h: Human): boolean {
  const p = h.prog;
  if (w.phase === 'gameover' || !p?.choices || p.chest || p.rerolls <= 0) return false;
  p.rerolls--;
  p.choices = rollChoices(h, () => nextRandom(w.rng));
  return true;
}

/**
 * Co-op, joining a run in progress: you come in at the party's level and XP (so everyone keeps
 * levelling together), with a card picked for you for each level you missed, so nobody waits on
 * a pile of catch-up screens.
 */
export function catchUp(w: World, h: Human, party: Human): number {
  const p = h.prog;
  const q = party.prog;
  if (!p || !q || q.level <= p.level) return 0;
  const missed = q.level - p.level;
  for (let i = 0; i < missed; i++) {
    const cards = rollChoices(h, () => nextRandom(w.rng));
    // patch-up cards are wasted on a fresh player: take the first real upgrade
    const pick = cards.find((c) => c.kind !== 'heal' && c.kind !== 'armor') ?? cards[0];
    if (pick) applyChoice(h, pick);
  }
  p.level = q.level;
  p.xp = q.xp;
  p.xpNext = q.xpNext;
  p.pending = 0;
  return missed;
}

/** XP you get back for skipping the level-up currently on screen. */
export function skipRefund(h: Human): number {
  const p = h.prog;
  if (!p) return 0;
  const level = p.level - p.pending + 1; // the level whose cards are showing
  return Math.max(1, Math.round(xpForLevel(level - 1) * SKIP_REFUND));
}

/** Skip: no card, but part of the level's XP comes back (it can carry you straight into another level-up). */
export function skipLevelUp(w: World, h: Human): boolean {
  if (w.phase === 'gameover' || !h.prog?.choices || h.prog.chest) return false;
  // co-op: the refund goes to the whole party (everyone's XP stays the same)
  const refund = skipRefund(h);
  for (const m of w.humans) {
    const p = m.prog;
    if (m.team !== 'player' || !p) continue;
    p.xp += refund;
    while (p.xp >= p.xpNext) {
      p.xp -= p.xpNext;
      p.level++;
      p.xpNext = xpForLevel(p.level);
      p.pending++;
    }
  }
  closeOrNext(w, h);
  return true;
}

/**
 * Banish a card's operator or passive for the rest of the run, and replace that card with a fresh
 * one (not repeating what's already on screen). Limited uses per run.
 */
export function banishChoice(w: World, h: Human, index: number): boolean {
  const p = h.prog;
  const c = p?.choices?.[index];
  if (w.phase === 'gameover' || !p || p.chest || !c || p.banishes <= 0 || !canBanish(c)) return false;
  p.banishes--;
  p.banished.push(choiceKey(c));
  const others = p.choices!.filter((_, i) => i !== index);
  const [next] = rollChoices(h, () => nextRandom(w.rng), others).filter((x) => !others.some((o) => choiceKey(o) === choiceKey(x)));
  if (next && (next.kind !== 'heal' && next.kind !== 'armor' ? true : !others.some((o) => o.kind === next.kind))) p.choices![index] = next;
  else p.choices!.splice(index, 1);
  if (p.choices!.length === 0) p.choices = rollChoices(h, () => nextRandom(w.rng));
  return true;
}

/**
 * Chests: if an evolution is ready, the run pauses on a card showing it (all of them, if several
 * are ready) so you can read what you're getting and pick; otherwise they're a free level-up.
 */
export function openChest(_w: World, h: Human) {
  if (!h.prog) return;
  if (evolveChoices(h).length) h.prog.chests++;
  else h.prog.pending++;
}
