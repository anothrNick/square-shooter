import { RUN_LENGTH } from './director';
import { BONUS_MEDALS } from './progression';
import type { GunId } from './guns';
import { LEADS } from './operators';
import type { Human, World } from './types';

/**
 * Meta progression: every run earns medals. Spend them on starting operators (the classic four
 * are free) and on field upgrades: small permanent boosts that apply from the first second of a run.
 * The client keeps a MetaState in localStorage; the simulation only sees `applyMeta` at the start.
 */
export interface MetaState {
  medals: number;
  upgrades: Partial<Record<UpgradeId, number>>;
  /** starting operators bought (the free ones aren't listed) */
  unlocked: GunId[];
  /** best time survived per stage (seconds) */
  best: Record<number, number>;
  runs: number;
}

export type UpgradeId = 'toughness' | 'plating' | 'training' | 'logistics' | 'intel';

export const UPGRADES: Record<UpgradeId, { name: string; desc: string; costs: number[] }> = {
  toughness: { name: 'Toughness', desc: '+8 max health', costs: [4, 6, 9, 12, 16] },
  plating: { name: 'Plating', desc: '+10 max armor', costs: [5, 8, 12] },
  training: { name: 'Training', desc: '+5% XP', costs: [5, 8, 11, 15, 20] },
  logistics: { name: 'Logistics', desc: '+1 reroll each run', costs: [6, 10, 15] },
  intel: { name: 'Intel', desc: '+1 banish each run', costs: [8, 14] },
};
export const UPGRADE_ORDER: UpgradeId[] = ['toughness', 'plating', 'training', 'logistics', 'intel'];

/** what a starting operator costs (0 = free) */
export const LEAD_COST: Record<string, number> = {
  pistol: 0,
  smg: 0,
  shotgun: 0,
  rifle: 0,
  flamer: 8,
  launcher: 8,
  k9: 12,
  mortar: 12,
  turret: 12,
  smoke: 14,
  drone: 15,
  sniper: 15,
  radio: 18,
};

export const newMeta = (): MetaState => ({ medals: 0, upgrades: {}, unlocked: [], best: {}, runs: 0 });

/** Reads a saved MetaState, tolerating junk and missing fields. */
export function parseMeta(raw: string | null): MetaState {
  const m = newMeta();
  if (!raw) return m;
  try {
    const o = JSON.parse(raw) as Partial<MetaState>;
    if (typeof o.medals === 'number' && o.medals >= 0) m.medals = Math.floor(o.medals);
    if (typeof o.runs === 'number') m.runs = o.runs;
    if (o.upgrades && typeof o.upgrades === 'object') {
      for (const id of UPGRADE_ORDER) {
        const r = o.upgrades[id];
        if (typeof r === 'number') m.upgrades[id] = Math.max(0, Math.min(UPGRADES[id].costs.length, Math.floor(r)));
      }
    }
    if (Array.isArray(o.unlocked)) m.unlocked = o.unlocked.filter((id): id is GunId => (LEADS as string[]).includes(id));
    if (o.best && typeof o.best === 'object') for (const [k, v] of Object.entries(o.best)) if (typeof v === 'number') m.best[Number(k)] = v;
  } catch {
    /* start fresh */
  }
  return m;
}

export const rank = (m: MetaState, id: UpgradeId) => m.upgrades[id] ?? 0;
/** the next rank's price, or null when maxed */
export const upgradeCost = (m: MetaState, id: UpgradeId): number | null => UPGRADES[id].costs[rank(m, id)] ?? null;
export const leadUnlocked = (m: MetaState, id: GunId) => (LEAD_COST[id] ?? 0) === 0 || m.unlocked.includes(id);

export function buyUpgrade(m: MetaState, id: UpgradeId): boolean {
  const cost = upgradeCost(m, id);
  if (cost === null || m.medals < cost) return false;
  m.medals -= cost;
  m.upgrades[id] = rank(m, id) + 1;
  return true;
}

export function buyLead(m: MetaState, id: GunId): boolean {
  if (leadUnlocked(m, id)) return true;
  const cost = LEAD_COST[id] ?? 0;
  if (m.medals < cost) return false;
  m.medals -= cost;
  m.unlocked.push(id);
  return true;
}

/** Field upgrades take hold at the start of a run. */
export function applyMeta(p: Human, m: MetaState) {
  p.maxHp += 8 * rank(m, 'toughness');
  p.hp = p.maxHp;
  p.maxArmor += 10 * rank(m, 'plating');
  p.armor = p.maxArmor;
  if (p.prog) {
    p.prog.xpBonus = 0.05 * rank(m, 'training');
    p.prog.rerolls += rank(m, 'logistics');
    p.prog.banishes += rank(m, 'intel');
  }
}

/** What a run earned, line by line. */
/** `spoils`: Spoils of War cards you took (each worth BONUS_MEDALS) */
export function medalsFor(w: World, spoils = 0): { total: number; lines: [string, number][] } {
  const lines: [string, number][] = [];
  const minutes = Math.floor(Math.min(w.runTime, RUN_LENGTH) / 60);
  if (minutes) lines.push([`${minutes} min survived`, minutes]);
  const kills = Math.floor(w.kills / 50);
  if (kills) lines.push([`${w.kills} kills`, kills]);
  if (w.stats.elites) lines.push([`${w.stats.elites} elite${w.stats.elites > 1 ? 's' : ''}`, w.stats.elites]);
  if (w.stats.bosses) lines.push([`${w.stats.bosses} mini-boss${w.stats.bosses > 1 ? 'es' : ''}`, w.stats.bosses * 4]);
  if (w.stats.missions) lines.push([`${w.stats.missions} mission${w.stats.missions > 1 ? 's' : ''}`, w.stats.missions * 2]);
  if (w.director.assault) {
    const held = Math.floor((w.runTime - RUN_LENGTH) / 60);
    lines.push(['Reached the final assault', 5]);
    if (held) lines.push([`Held ${held} min`, held * 2]);
  }
  if (spoils) lines.push([`Spoils of War ×${spoils}`, spoils * BONUS_MEDALS]);
  return { total: lines.reduce((s, [, n]) => s + n, 0), lines };
}

/** Banks a finished run: medals, best time, run count. Returns what was earned and whether it's a new best. */
export function recordRun(m: MetaState, w: World, spoils = 0): { earned: number; lines: [string, number][]; best: boolean } {
  const { total, lines } = medalsFor(w, spoils);
  m.medals += total;
  m.runs++;
  const best = w.runTime > (m.best[w.area] ?? 0);
  if (best) m.best[w.area] = Math.floor(w.runTime);
  return { earned: total, lines, best };
}
