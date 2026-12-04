import { RUN_LENGTH } from '../shared/director';
import { EVOLUTIONS, GUNS, MAX_GUN_LEVEL, type GunId } from '../shared/guns';
import { areaInfo, BIOME_BLURBS, BIOME_ORDER } from '../shared/level';
import { carrierName, LEADS, OPERATORS } from '../shared/operators';
import { NAME_MAX } from '../net/protocol';
import { canShare } from './invite';
import { canBanish, MAX_PASSIVES, squadCap, MEDIC_EVOLUTION, MEDIC_MAX_LEVEL, PASSIVE_ORDER, PASSIVES, skipRefund, type Choice, type PassiveId } from '../shared/progression';
import { LEAD_COST, leadUnlocked, rank, UPGRADE_ORDER, UPGRADES, upgradeCost, type MetaState, type recordRun, type UpgradeId } from '../shared/meta';
import type { Human, World } from '../shared/types';
import { operatorAvatar } from './render/human';

export interface CoopInfo {
  available: boolean;
  role: 'none' | 'host' | 'guest';
  code: string;
  connected: boolean;
  /** a guest whose connection dropped, trying to get back in */
  reconnecting?: boolean;
  players: { name: string; lead: GunId; host?: boolean }[];
  notice: string;
}

export type OverlayMode = 'none' | 'title' | 'levelup' | 'pause' | 'gameover';

export interface OverlayActions {
  start(area: number): void;
  /** the operator you'll start as, and choosing another */
  lead(): GunId;
  setLead(id: GunId): void;
  /** medals, field upgrades, unlocks; what the last run earned; buying a field upgrade */
  meta(): MetaState;
  lastRun(): ReturnType<typeof recordRun> | null;
  buyUpgrade(id: UpgradeId): void;
  /** online co-op: the room you're in (or not), hosting, joining, leaving */
  coop(): CoopInfo;
  hostCoop(): void;
  joinCoop(code: string): void;
  leaveCoop(): void;
  choose(i: number): void;
  reroll(): void;
  skip(): void;
  banish(i: number): void;
  resume(): void;
  toTitle(): void;
  /** the name you go by in co-op (blank: your operator's callsign) */
  name(): string;
  setName(name: string): void;
  /** back to the game picker */
  games(): void;
  /** copy (or share) an invite to your room: the link or just the code */
  invite(what: 'link' | 'code', button: HTMLElement | null): void;
  /** co-op host: end the run for everyone (instead of handing it over and leaving) */
  endRun(): void;
  audio(): { music: boolean; sfx: boolean };
  settings(): { aim: 'manual' | 'auto'; fullscreen: 'on' | 'off' | 'unsupported'; touch: boolean; standalone: boolean };
  toggleAim(): void;
  toggleFullscreen(): void;
  toggleMusic(): void;
  toggleSfx(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const pips = (n: number, max: number) => `<span class="pips">${'■'.repeat(n)}${'□'.repeat(Math.max(0, max - n))}</span>`;

const TAGS: Record<Choice['kind'], [string, string]> = {
  newGun: ['New operator', 'gun'],
  gunLevel: ['Operator', 'gun'],
  newMedic: ['New operator', 'gun'],
  medicLevel: ['Operator', 'gun'],
  evolve: ['Evolution', 'evo'],
  newPassive: ['New passive', 'passive'],
  passiveLevel: ['Passive', 'passive'],
  heal: ['Supplies', 'misc'],
  armor: ['Supplies', 'misc'],
  bonusMedals: ['Fully upgraded', 'misc'],
  bonusDamage: ['Fully upgraded', 'misc'],
  bonusHealth: ['Fully upgraded', 'misc'],
};

interface Member {
  label: string;
  level: number;
  max: number;
  evolved: boolean;
  partner: PassiveId;
  /** what the slot's tooltip says */
  tip: string;
}

/**
 * Your squad and passives as two columns of slots (4 squad, 5 passive), empty slots included so
 * you can see what's left. An operator and its evolution passive sit side by side on one row,
 * joined by a link: green when paired, pulsing gold when ready to evolve, solid gold once evolved.
 * Every filled slot has a tooltip (hover, or tap on touch) saying what it does.
 */
function buildHtml(me: Human): string {
  const prog = me.prog;
  const owned = PASSIVE_ORDER.filter((p) => (prog?.passives[p] ?? 0) > 0);
  const members: Member[] = me.guns.map((g) => {
    const e = EVOLUTIONS[g.id];
    const base = GUNS[g.id];
    const tip = g.evolved
      ? `<b>${esc(e.name)}</b> <i>evolved ${esc(base.name)}</i><br>${esc(e.desc)}<br><span>Base: ${esc(base.desc)}</span>`
      : `<b>${esc(base.name)}</b> Lv ${g.level}/${MAX_GUN_LEVEL}<br>${esc(base.desc)}<br><span>Evolves into <b>${esc(e.name)}</b> at Lv ${MAX_GUN_LEVEL} with ${PASSIVES[e.passive].name}: ${esc(e.desc)}</span>`;
    return { label: `${carrierName(me, g.id)} · ${esc(g.evolved ? e.name : base.name)}`, level: g.level, max: MAX_GUN_LEVEL, evolved: g.evolved, partner: e.passive, tip };
  });
  const m = prog?.medic;
  if (m) {
    const ev = MEDIC_EVOLUTION;
    const tip = m.evolved
      ? `<b>${ev.name}</b> <i>evolved Medic</i><br>${esc(ev.desc)}<br><span>Base: heals you over time, faster when you're hurt badly</span>`
      : `<b>Medic</b> Lv ${m.level}/${MEDIC_MAX_LEVEL}<br>Heals you over time, faster when you're hurt badly<br><span>Evolves into <b>${ev.name}</b> at Lv ${MEDIC_MAX_LEVEL} with ${PASSIVES[ev.passive].name}: ${esc(ev.desc)}</span>`;
    members.push({ label: `Doc · ${m.evolved ? ev.name : 'Medic'}`, level: m.level, max: MEDIC_MAX_LEVEL, evolved: m.evolved, partner: ev.passive, tip });
  }

  // pairs first, on shared rows; then everything else fills each column from the top
  type Row = { m: Member | null; p: PassiveId | null; link: '' | 'on' | 'ready' | 'evo' };
  const rows: Row[] = [];
  const used = new Set<PassiveId>();
  const loose: Member[] = [];
  for (const mm of members) {
    if (owned.includes(mm.partner) && !used.has(mm.partner)) {
      used.add(mm.partner);
      rows.push({ m: mm, p: mm.partner, link: mm.evolved ? 'evo' : mm.level >= mm.max ? 'ready' : 'on' });
    } else loose.push(mm);
  }
  const loneP = owned.filter((p) => !used.has(p));
  const total = Math.max(squadCap(me), MAX_PASSIVES, rows.length + Math.max(loose.length, loneP.length));
  while (rows.length < total) rows.push({ m: null, p: null, link: '' });
  let li = 0;
  let pi = 0;
  for (const r of rows) {
    if (r.link) continue;
    if (li < loose.length) r.m = loose[li++];
    if (pi < loneP.length) r.p = loneP[pi++];
  }
  // how many slots each column has, counting down the rows
  let squadSlots = squadCap(me);
  let passiveSlots = MAX_PASSIVES;

  const memberOf = (p: PassiveId) => {
    const g = me.guns.find((x) => EVOLUTIONS[x.id].passive === p);
    if (g) return GUNS[g.id].name;
    return MEDIC_EVOLUTION.passive === p ? 'Medic' : '';
  };
  const passiveTip = (p: PassiveId) => {
    const lv = prog!.passives[p]!;
    const gunNames = (Object.keys(EVOLUTIONS) as (keyof typeof EVOLUTIONS)[]).filter((g) => EVOLUTIONS[g].desc && EVOLUTIONS[g].passive === p).map((g) => GUNS[g].name);
    if (MEDIC_EVOLUTION.passive === p) gunNames.push('Medic');
    return `<b>${PASSIVES[p].name}</b> Lv ${lv}/${PASSIVES[p].max}<br>${esc(PASSIVES[p].desc)} per level${gunNames.length ? `<br><span>Evolution partner of: ${gunNames.join(', ')}</span>` : ''}`;
  };

  const cells = rows
    .map((r) => {
      let left: string;
      if (r.m) {
        squadSlots--;
        const hint = r.link ? '' : `<span class="hint">↔ ${PASSIVES[r.m.partner].name}</span>`;
        left = `<div class="slot gun${r.m.evolved ? ' evo' : ''}" tabindex="0" data-tip="${esc(r.m.tip)}"><b>${r.m.label}</b><span class="sub">${pips(r.m.level, r.m.max)}${hint}</span></div>`;
      } else if (squadSlots > 0) {
        squadSlots--;
        left = `<div class="slot empty">empty</div>`;
      } else left = `<div class="slot none"></div>`;
      let right: string;
      if (r.p) {
        passiveSlots--;
        const partner = r.link ? '' : memberOf(r.p);
        const hint = partner ? `<span class="hint">↔ ${partner}</span>` : '';
        right = `<div class="slot passive" tabindex="0" data-tip="${esc(passiveTip(r.p))}"><b>${PASSIVES[r.p].name}</b><span class="sub">${pips(prog!.passives[r.p]!, PASSIVES[r.p].max)}${hint}</span></div>`;
      } else if (passiveSlots > 0) {
        passiveSlots--;
        right = `<div class="slot empty">empty</div>`;
      } else right = `<div class="slot none"></div>`;
      const title = r.link === 'evo' ? 'Evolved' : r.link === 'ready' ? 'Ready to evolve: grab a chest or level up' : r.link ? 'Paired: max the operator to evolve' : '';
      const link = r.link ? `<div class="link ${r.link}" title="${title}"><span>${r.link === 'evo' ? '★' : r.link === 'ready' ? '!' : '∞'}</span></div>` : '<div class="link"></div>';
      return left + link + right;
    })
    .join('');
  return `<div class="build slots"><h3>Squad <small>${members.length}/${squadCap(me)}</small></h3><span></span><h3>Passives <small>${owned.length}/${MAX_PASSIVES}</small></h3>${cells}</div>`;
}

/** One line about who you'd start as, under the operator picker's heading. */
function leadLine(id: GunId): string {
  const op = OPERATORS[id];
  return id === 'pistol' ? 'You with a pistol (classic)' : `${op.callsign}, ${op.role} · ${GUNS[id].desc}`;
}

/** Hint about evolution partners on a card. */
function synergy(me: Human, c: Choice): string {
  if (c.kind === 'newGun' || c.kind === 'gunLevel') {
    const e = EVOLUTIONS[c.gun!];
    const has = (me.prog?.passives[e.passive] ?? 0) > 0;
    return `<div class="syn ${has ? 'on' : ''}">Evolves with ${PASSIVES[e.passive].name}${has ? ' ✓' : ''}</div>`;
  }
  if (c.kind === 'newMedic' || c.kind === 'medicLevel') {
    const has = (me.prog?.passives[MEDIC_EVOLUTION.passive] ?? 0) > 0;
    return `<div class="syn ${has ? 'on' : ''}">Evolves with ${PASSIVES[MEDIC_EVOLUTION.passive].name}${has ? ' ✓' : ''}</div>`;
  }
  if (c.kind === 'newPassive' || c.kind === 'passiveLevel') {
    const g = me.guns.find((x) => EVOLUTIONS[x.id].passive === c.passive && !x.evolved);
    if (g) return `<div class="syn on">Evolves your ${GUNS[g.id].name} at Lv ${MAX_GUN_LEVEL}</div>`;
    const m = me.prog?.medic;
    if (m && !m.evolved && c.passive === MEDIC_EVOLUTION.passive) return `<div class="syn on">Evolves your Medic at Lv ${MEDIC_MAX_LEVEL}</div>`;
  }
  return '';
}

/** DOM overlays: stage select, level-up cards, pause and game over. The canvas stays underneath. */
/** Card picks are ignored this long after a level-up or chest screen appears. */
const PICK_GRACE_MS = 450;

export class Overlay {
  private root: HTMLDivElement;
  mode: OverlayMode = 'none';
  private key = '';
  private selected = 0;
  /** level-up screen: the next card picked gets banished instead of chosen */
  private banishMode = false;
  private keys: Record<string, () => void> = {};
  /** when the current card screen appeared: picks in the first moment are ignored (a stray tap or click mid-fight) */
  private shownAt = 0;
  private shownScreen = '';

  constructor(private actions: OverlayActions) {
    this.root = document.createElement('div');
    this.root.id = 'overlay';
    this.root.hidden = true;
    document.body.appendChild(this.root);
    // one floating tooltip for build slots, outside the (scrolling) panel so it's never clipped
    this.tip = document.createElement('div');
    this.tip.id = 'slot-tip';
    this.tip.hidden = true;
    document.body.appendChild(this.tip);
    this.root.addEventListener('mouseover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('.slot[data-tip]');
      if (el) this.showTip(el);
    });
    this.root.addEventListener('mouseout', (e) => {
      const to = (e.relatedTarget as HTMLElement | null)?.closest('.slot[data-tip]');
      if (!to) this.hideTip();
    });
    this.root.addEventListener('focusin', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('.slot[data-tip]');
      if (el) this.showTip(el);
    });
    this.root.addEventListener('scroll', () => this.hideTip(), true);
    window.addEventListener('resize', () => this.hideTip());
    this.root.addEventListener('pointerdown', (e) => (this.lastPointer = e.pointerType));
    // your name saves as you type (no re-render, so the box keeps focus)
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.id === 'player-name') this.actions.setName(el.value);
    });
    this.root.addEventListener('click', (e) => {
      // tapping a slot (touch) toggles its tooltip; tapping anywhere else closes it
      const slot = (e.target as HTMLElement).closest<HTMLElement>('.slot[data-tip]');
      if (slot) {
        // (a tap fires mouseover then click: only a second tap on the same slot closes it)
        if (this.lastPointer === 'touch' && this.tipFor === slot && !this.tip.hidden && performance.now() - this.tipShownAt > 350) this.hideTip();
        else this.showTip(slot);
        return;
      }
      this.hideTip();
    });
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      const [act, arg] = el.dataset.act!.split(':');
      this.pressed = el;
      this.run(act, arg === undefined ? undefined : Number(arg));
    });
    window.addEventListener('keydown', (e) => {
      if (this.mode === 'none') return;
      // typing a room code or your name: only Enter means anything
      if (e.target instanceof HTMLInputElement) {
        if (e.code === 'Enter' && e.target.id === 'join-code') {
          e.preventDefault();
          this.run('join');
        }
        if ((e.code === 'Enter' || e.code === 'Escape') && e.target.id === 'player-name') {
          e.preventDefault();
          e.target.blur();
        }
        return;
      }
      const fn = this.keys[e.code];
      if (fn) {
        e.preventDefault();
        fn();
      }
    });
  }

  private tip: HTMLDivElement;
  private tipFor: HTMLElement | null = null;

  private tipShownAt = 0;
  private lastPointer = '';

  private showTip(el: HTMLElement) {
    if (this.tipFor !== el || this.tip.hidden) this.tipShownAt = performance.now();
    this.tipFor = el;
    this.tip.innerHTML = el.dataset.tip!;
    this.tip.hidden = false;
    const r = el.getBoundingClientRect();
    const t = this.tip.getBoundingClientRect();
    const pad = 8;
    let x = r.left + r.width / 2 - t.width / 2;
    x = Math.max(pad, Math.min(window.innerWidth - t.width - pad, x));
    // above the slot if there's room, else below it
    let y = r.top - t.height - 8;
    if (y < pad) y = r.bottom + 8;
    this.tip.style.left = `${Math.round(x)}px`;
    this.tip.style.top = `${Math.round(y)}px`;
  }

  private hideTip() {
    this.tip.hidden = true;
    this.tipFor = null;
  }

  /** the button just clicked (an invite button says "Copied!" on itself) */
  private pressed: HTMLElement | null = null;

  private run(act: string, arg?: number) {
    const a = this.actions;
    switch (act) {
      case 'stage':
        this.selected = arg!;
        this.key = '';
        return;
      case 'start':
        return a.start(arg ?? this.selected);
      case 'lead':
        a.setLead(LEADS[arg!]);
        this.key = '';
        return;
      case 'host':
        a.hostCoop();
        this.key = '';
        return;
      case 'join': {
        const el = this.root.querySelector<HTMLInputElement>('#join-code');
        if (el?.value.trim()) a.joinCoop(el.value);
        this.key = '';
        return;
      }
      case 'leave':
        a.leaveCoop();
        this.key = '';
        return;
      case 'upgrade':
        a.buyUpgrade(UPGRADE_ORDER[arg!]);
        this.key = '';
        return;
      case 'choose':
        if (performance.now() - this.shownAt < PICK_GRACE_MS) return;
        if (this.banishMode) {
          this.banishMode = false;
          this.key = '';
          return a.banish(arg!);
        }
        return a.choose(arg!);
      case 'banish':
        this.banishMode = false;
        this.key = '';
        return a.banish(arg!);
      case 'banishMode':
        this.banishMode = !this.banishMode;
        this.key = '';
        return;
      case 'reroll':
        return a.reroll();
      case 'skip':
        return a.skip();
      case 'resume':
        return a.resume();
      case 'title':
        return a.toTitle();
      case 'games':
        return a.games();
      case 'invitelink':
        return a.invite('link', this.pressed);
      case 'invitecode':
        return a.invite('code', this.pressed);
      case 'endrun':
        return a.endRun();
      case 'music':
        a.toggleMusic();
        this.key = '';
        return;
      case 'aim':
        a.toggleAim();
        this.key = '';
        return;
      case 'fullscreen':
        a.toggleFullscreen();
        this.key = '';
        return;
      case 'sfx':
        a.toggleSfx();
        this.key = '';
        return;
    }
  }

  get isOpen() {
    return this.mode !== 'none';
  }

  /** Show the right overlay for the current state; re-renders only when something changed. */
  sync(mode: OverlayMode, world: World | null, me: Human | null) {
    const snd = this.actions.audio();
    const set = this.actions.settings();
    const key = `${mode}|${this.selected}|${this.actions.lead()}|${mode === 'title' || mode === 'gameover' ? JSON.stringify(this.actions.meta()) + JSON.stringify(this.actions.coop()) : ''}|${mode === 'pause' || mode === 'title' ? `${snd.music}${snd.sfx}` : ''}|${mode === 'pause' || mode === 'title' ? JSON.stringify(set) : ''}|${mode === 'levelup' && world ? coopKey(world, me) : ''}${mode === 'levelup' ? JSON.stringify(me?.prog?.choices) + me?.prog?.rerolls + me?.prog?.pending + me?.prog?.chests + me?.prog?.chest + me?.prog?.banishes + this.banishMode : ''}`;
    if (key === this.key && mode === this.mode) return;
    if (mode !== 'levelup') this.banishMode = false;
    const opening = mode === 'levelup' && this.mode !== 'levelup';
    this.mode = mode;
    this.key = key;
    this.hideTip();
    this.root.hidden = mode === 'none';
    this.keys = {};
    if (mode === 'none') return void (this.root.innerHTML = '');
    if (mode === 'title') return this.title();
    if (!world || !me) return;
    if (mode === 'levelup') {
      // a new screen (or a chest's screen after a level-up's) gets a moment before picks count
      const screen = `${me.prog?.level}|${me.prog?.pending}|${me.prog?.chests}|${me.prog?.chest}`;
      if (opening || screen !== this.shownScreen) {
        this.shownScreen = screen;
        this.shownAt = performance.now();
      }
      if (!me.prog?.choices) return this.waiting(world);
      this.levelUp(me, world);
    }
    if (mode === 'pause') this.pause(world, me);
    if (mode === 'gameover') this.gameOver(world, me);
  }

  private title() {
    const set = this.actions.settings();
    const lead = this.actions.lead();
    const meta = this.actions.meta();
    const leads = LEADS.map((id, i) => {
      const op = OPERATORS[id];
      const who = id === 'pistol' ? 'Classic' : op.callsign;
      if (!leadUnlocked(meta, id)) {
        const cost = LEAD_COST[id];
        const can = meta.medals >= cost;
        return `<button class="lead locked ${can ? 'can' : ''}" data-act="lead:${i}" ${can ? '' : 'disabled'} title="${esc(`${op.role}: ${GUNS[id].desc}. Unlock for ${cost} medals.`)}">
        <img src="${operatorAvatar(id)}" alt="" draggable="false"><b>${who}</b><span class="cost">${can ? 'Unlock' : '🔒'} ${cost} <i class="medal">★</i></span></button>`;
      }
      return `<button class="lead ${id === lead ? 'sel' : ''}" data-act="lead:${i}" title="${esc(`${op.role}: ${GUNS[id].desc}`)}">
        <img src="${operatorAvatar(id)}" alt="" draggable="false"><b>${who}</b><span>${esc(GUNS[id].name)}</span></button>`;
    }).join('');
    const upgrades = UPGRADE_ORDER.map((id, i) => {
      const u = UPGRADES[id];
      const r = rank(meta, id);
      const cost = upgradeCost(meta, id);
      const max = u.costs.length;
      const can = cost !== null && meta.medals >= cost;
      return `<button class="upgrade ${can ? 'can' : ''}" data-act="upgrade:${i}" ${can ? '' : 'disabled'}>
        <b>${u.name}</b><span class="desc">${u.desc}</span>${pips(r, max)}
        <span class="cost">${cost === null ? 'Maxed' : `${cost} <i class="medal">★</i>`}</span></button>`;
    }).join('');
    const unlockedLeads = LEADS.filter((id) => leadUnlocked(meta, id));
    const last = this.actions.lastRun();
    const stages = BIOME_ORDER.map((b, i) => {
      const info = areaInfo(i);
      return `<button class="stage ${b} ${i === this.selected ? 'sel' : ''}" data-act="stage:${i}">
        <span class="num">${i + 1}</span><b>${info.name}</b><span>${BIOME_BLURBS[b]}</span></button>`;
    }).join('');
    const touch =
      set.aim === 'auto'
        ? `<span><b>Move</b> drag anywhere</span><span><b>Sprint</b> push past the ring</span><span><b>Roll</b> tap</span><span><b>Aim</b> automatic</span>`
        : `<span><b>Move</b> left thumb</span><span><b>Aim</b> right thumb</span><span><b>Roll</b> tap right side</span><span><b>Sprint</b> push past the ring</span>`;
    this.root.innerHTML = `<div class="panel title">
      <button class="btn games-back" data-act="games">← All games</button>
      <h1>Square Shooter</h1>
      <p class="tag">Lead your squad through ${RUN_LENGTH / 60} minutes of firefights, then hold out against the final assault.</p>
      <h3 class="section">Choose a stage</h3>
      <div class="stages">${stages}</div>
      <h3 class="section">Choose your operator <small class="lead-pick">${esc(leadLine(lead))}</small></h3>
      <div class="leads">${leads}</div>
      <div class="start">${startButton(this.actions.coop())}</div>
      ${coopHtml(this.actions.coop(), this.actions.name(), OPERATORS[lead].callsign)}
      <h3 class="section">Field upgrades <small class="medals"><i class="medal">★</i> ${meta.medals} medals${last?.earned ? ` <span class="gain">+${last.earned} last run</span>` : ''}</small></h3>
      <p class="hint">Earn medals every run. Spend them here on permanent upgrades, or above on new starting operators.</p>
      <div class="upgrades">${upgrades}</div>
      <h3 class="section how-h">How it works</h3>
      <div class="how">
        <div><span class="ico gem">◆</span><span><b>Level up.</b> Kills drop XP. Each level, pick one upgrade from a few cards.</span></div>
        <div><span class="ico op">✚</span><span><b>Grow your squad.</b> Every new gun brings an operator who carries it. Max one out with its partner perk to evolve it.</span></div>
        <div><span class="ico hp">♥</span><span><b>Stay alive.</b> Use cover, roll through fire, grab <span class="hp">♥</span> hearts and <span class="ar">▼</span> shields.</span></div>
      </div>
      <h3 class="section">Controls</h3>
      <div class="keys keys-only">
        <span><kbd>WASD</kbd> Move</span>${set.aim === 'auto' ? '<span><kbd>Auto</kbd> Aim (switch below)</span>' : '<span><kbd>Mouse</kbd> Aim</span>'}<span><kbd>Space</kbd> Roll</span><span><kbd>Shift</kbd> Sprint</span>
        <span><kbd>F</kbd> Auto-fire</span><span><kbd>R</kbd> Reload</span><span><kbd>Esc</kbd> Pause</span>
      </div>
      <div class="keys touch-only">${touch}</div>
      <h3 class="section">Settings</h3>
      ${this.settingsGrid()}
    </div>`;
    this.keys = {
      Enter: () => this.run('start'),
      ArrowLeft: () => this.run('stage', (this.selected + BIOME_ORDER.length - 1) % BIOME_ORDER.length),
      ArrowRight: () => this.run('stage', (this.selected + 1) % BIOME_ORDER.length),
      ArrowUp: () => this.run('lead', LEADS.indexOf(unlockedLeads[(unlockedLeads.indexOf(lead) + unlockedLeads.length - 1) % unlockedLeads.length])),
      ArrowDown: () => this.run('lead', LEADS.indexOf(unlockedLeads[(unlockedLeads.indexOf(lead) + 1) % unlockedLeads.length])),
      Digit1: () => this.run('stage', 0),
      Digit2: () => this.run('stage', 1),
      Digit3: () => this.run('stage', 2),
      Digit4: () => this.run('stage', 3),
      Digit5: () => this.run('stage', 4),
      Digit6: () => this.run('stage', 5),
    };
  }

  /** Co-op: you've picked, the others haven't yet. */
  private waiting(world: World) {
    const left = world.humans.filter((h) => h.prog?.choices);
    const secs = Math.max(0, ...left.map((h) => Math.ceil(h.prog!.pickTimer ?? 0)));
    this.root.innerHTML = `<div class="panel small">
      <h1>Waiting for teammates</h1>
      <p class="tag">${left.length ? `${left.map((h) => esc(h.name)).join(', ')} ${left.length > 1 ? 'are' : 'is'} still picking${secs ? ` · ${secs}s` : ''}` : 'Your teammates are still picking their cards'}</p>
    </div>`;
    this.keys = {};
  }

  private levelUp(me: Human, world: World) {
    const p = me.prog!;
    const coop = world.humans.filter((h) => h.team === 'player' && h.playerNo !== undefined).length > 1;
    const timer = coop ? ` <small class="pick-timer">${Math.ceil(p.pickTimer ?? 0)}s</small>` : '';
    const choices = p.choices ?? [];
    const cards = choices
      .map((c, i) => {
        const [tag, cls] = TAGS[c.kind];
        const lvl = c.kind === 'gunLevel' || c.kind === 'passiveLevel' || c.kind === 'medicLevel' ? `<span class="lvl">Lv ${c.level}</span>` : '';
        const banishable = canBanish(c) && p.banishes > 0;
        const dim = this.banishMode && !canBanish(c) ? ' dim' : '';
        const target = this.banishMode && canBanish(c) ? ' banish-target' : '';
        return `<button class="card ${cls}${dim}${target}" data-act="${this.banishMode && !canBanish(c) ? 'noop' : 'choose'}:${i}">
          <span class="key">${i + 1}</span>
          ${banishable && !this.banishMode ? `<span class="banish" data-act="banish:${i}" title="Banish: never offer this again this run">✕</span>` : ''}
          <span class="tagline">${tag}</span>
          <span class="name">${esc(c.name)} ${lvl}</span>
          ${c.maxLevel > 1 && c.kind !== 'evolve' ? pips(c.level, c.maxLevel) : ''}
          <span class="desc">${esc(c.desc)}</span>
          ${synergy(me, c)}
        </button>`;
      })
      .join('');
    // fully upgraded: the same stacking cards every time (nothing to reroll or banish)
    const maxed = choices.some((c) => c.kind.startsWith('bonus'));
    const waiting = p.pending + p.chests - 1;
    const more = waiting > 0 ? ` <small>(${waiting} more)</small>` : '';
    if (p.chest) {
      // a chest with an evolution ready: read it, then take it (no reroll / banish / skip here)
      this.root.innerHTML = `<div class="panel levelup chest">
        <h1>Chest!${more}${timer}</h1>
        <p class="tag">${choices.length > 1 ? 'Evolutions ready. Pick one.' : 'Evolution ready.'}${coop ? " You can't be hurt while you pick." : ''}</p>
        <div class="cards">${cards}</div>
        ${choices.length === 1 ? '<div class="actions"><button class="btn primary" data-act="choose:0">Evolve <kbd>Enter</kbd></button></div>' : ''}
        ${buildHtml(me)}
      </div>`;
      this.keys = choices.length === 1 ? { Enter: () => this.run('choose', 0) } : {};
      choices.forEach((_, i) => (this.keys[`Digit${i + 1}`] = () => this.run('choose', i)));
      return;
    }
    this.root.innerHTML = `<div class="panel levelup">
      <h1>Level ${p.level - p.pending + 1}!${more}${timer}</h1>
      ${this.banishMode ? '<p class="tag banish-hint">Pick a card to banish for the rest of the run. It will be replaced.</p>' : coop ? `<p class="tag">The fight goes on without you: you can't be hurt while you pick.</p>` : ''}
      <div class="cards">${cards}</div>
      <div class="actions three">
        <button class="btn" data-act="reroll" ${p.rerolls && !this.banishMode && !maxed ? '' : 'disabled'}>Reroll · ${p.rerolls} <kbd>R</kbd></button>
        <button class="btn ${this.banishMode ? 'on' : ''}" data-act="banishMode" ${(p.banishes && !maxed) || this.banishMode ? '' : 'disabled'}>${this.banishMode ? 'Cancel' : `Banish · ${p.banishes}`} <kbd>B</kbd></button>
        <button class="btn" data-act="skip" ${this.banishMode ? 'disabled' : ''}>Skip · +${skipRefund(me)} XP <kbd>X</kbd></button>
      </div>
      ${buildHtml(me)}
    </div>`;
    this.keys = this.banishMode
      ? { KeyB: () => this.run('banishMode'), Escape: () => this.run('banishMode') }
      : maxed
        ? { KeyX: () => this.run('skip') }
        : { KeyR: () => this.run('reroll'), KeyX: () => this.run('skip'), KeyB: () => p.banishes > 0 && this.run('banishMode') };
    choices.forEach((_, i) => (this.keys[`Digit${i + 1}`] = () => this.run('choose', i)));
  }

  /** Aim mode, fullscreen, music and sound: the same toggles on the title screen and pause menu. */
  private settingsGrid(): string {
    const set = this.actions.settings();
    const snd = this.actions.audio();
    const t = (act: string, label: string, val: string, title = '') =>
      `<button class="btn toggle" data-act="${act}"${title ? ` title="${title}"` : ''}><span>${label}</span><span class="val">${val}</span></button>`;
    const fs =
      set.fullscreen === 'unsupported'
        ? set.touch && !set.standalone
          ? '<div class="settings-note">Fullscreen on iPhone: Share → Add to Home Screen.</div>'
          : ''
        : '';
    return `<div class="settings">
        ${t('aim', 'Aim', set.aim === 'auto' ? 'Auto' : 'Manual', 'Auto: your squad aims for you (one-handed on touch)')}
        ${set.fullscreen !== 'unsupported' ? t('fullscreen', 'Fullscreen', set.fullscreen === 'on' ? 'On' : 'Off') : ''}
        ${t('music', 'Music', snd.music ? 'On' : 'Off')}
        ${t('sfx', 'Sound', snd.sfx ? 'On' : 'Off')}
      </div>${fs}`;
  }

  private stats(world: World): string {
    return `<div class="stats"><div><b>${clock(world.runTime)}</b>survived</div><div><b>${world.kills}</b>kills</div>${world.stats.bosses + world.stats.elites ? `<div><b>${world.stats.elites}</b>elites</div><div><b>${world.stats.bosses}</b>bosses</div>` : ''}</div>`;
  }

  private pause(world: World, me: Human) {
    const c = this.actions.coop();
    const room =
      c.role === 'host' && c.code
        ? `<p class="tag">Room code <b class="coop-code">${esc(c.code)}</b> · friends can join any time (up to 4 players). The game keeps going while you're here.</p>`
        : c.role === 'guest'
          ? '<p class="tag">Online: the game keeps going while you&rsquo;re here.</p>'
          : '';
    // a host with friends playing can leave the run to them, or end it for everyone
    const successor = c.role === 'host' ? (c.players.find((p) => !p.host)?.name ?? '') : '';
    const hosting = !!successor;
    this.root.innerHTML = `<div class="panel small">
      <h1>Paused</h1>${room}${this.stats(world)}${buildHtml(me)}${reportHtml(world, me)}
      <div class="actions${hosting ? ' three' : ''}">
        <button class="btn primary" data-act="resume">Resume <kbd>Esc</kbd></button>
        ${
          hosting
            ? `<button class="btn" data-act="title" title="The game carries on without you: ${esc(successor)} becomes the host">Leave · ${esc(successor)} hosts</button>
               <button class="btn" data-act="endrun" title="Everyone goes back to the lobby">End run for all</button>`
            : `<button class="btn" data-act="title">${c.role === 'guest' ? 'Leave room' : 'Quit to title'}</button>`
        }
      </div>
      <h3 class="section">Settings</h3>
      ${this.settingsGrid()}
    </div>`;
    this.keys = { Escape: () => this.run('resume'), KeyP: () => this.run('resume') };
  }

  private gameOver(world: World, me: Human) {
    const overrun = world.director.assault;
    const guest = this.actions.coop().role === 'guest';
    this.root.innerHTML = `<div class="panel small">
      <h1>${overrun ? 'Overrun' : 'You died'}</h1>
      <p class="tag">${overrun ? `You held out ${clock(world.runTime - RUN_LENGTH)} into the final assault.` : `${world.level.name} · level ${me.prog?.level ?? 1}`}</p>
      ${this.stats(world)}${medalsHtml(this.actions.lastRun(), this.actions.meta(), world)}${reportHtml(world, me)}${buildHtml(me)}
      <div class="actions">${
        guest
          ? '<button class="btn" disabled>Waiting for the host…</button><button class="btn" data-act="title">Leave room <kbd>T</kbd></button>'
          : '<button class="btn primary" data-act="start">Play again <kbd>Enter</kbd></button><button class="btn" data-act="title">Change stage <kbd>T</kbd></button>'
      }</div>
    </div>`;
    this.keys = guest ? { KeyT: () => this.run('title') } : { Enter: () => this.run('start'), KeyT: () => this.run('title') };
  }
}

const k = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`);

/** Who to credit for a damage source: "You · Rifle", "Rex · Sidearm", "Demolitions"… */
function sourceLabel(me: Human, src: string): { who: string; what: string } {
  if (src === 'sidearm') return { who: carrierName(me, 'k9'), what: 'Sidearm' };
  if (src === 'demolitions') return { who: 'Passive', what: 'Demolitions' };
  const g = me.guns.find((x) => x.id === src);
  const id = src as GunId;
  if (!GUNS[id]) return { who: '', what: src };
  return { who: carrierName(me, id), what: g?.evolved ? EVOLUTIONS[id].name : GUNS[id].name };
}

/** Damage report: every source's share of the damage dealt, with its kills, then what you took and what Doc healed. */
export function reportHtml(world: World, me: Human): string {
  // co-op: your own squad's numbers (the party's totals would credit your teammates' guns to you)
  const coop = world.humans.filter((h) => h.prog || (h.team === 'player' && h.playerNo !== undefined)).length > 1;
  const st = coop ? (world.stats.byPlayer?.[me.id] ?? { dealt: {}, kills: {}, taken: 0, healed: 0 }) : world.stats;
  const rows = Object.entries(st.dealt)
    .filter(([, d]) => d >= 1)
    .sort((a, b) => b[1] - a[1]);
  if (!rows.length) return '';
  const total = rows.reduce((n, [, d]) => n + d, 0);
  const top = rows[0][1];
  const bars = rows
    .map(([src, d]) => {
      const { who, what } = sourceLabel(me, src);
      const evo = me.guns.find((g) => g.id === src)?.evolved;
      return `<div class="rrow${evo ? ' evo' : ''}">
        <span class="rname"><b>${esc(who)}</b>${who ? ' · ' : ''}${esc(what)}</span>
        <span class="rbar"><i style="width:${((d / top) * 100).toFixed(1)}%"></i></span>
        <span class="rnum">${k(d)} <small>${Math.round((d / total) * 100)}%</small></span>
        <span class="rkills">${st.kills[src] ?? 0} <small>kills</small></span>
      </div>`;
    })
    .join('');
  const extra = [`<span>Damage taken <b>${k(st.taken)}</b></span>`];
  if (st.healed >= 1) extra.push(`<span>Doc healed <b>${k(st.healed)}</b></span>`);
  if (world.stats.missions) extra.push(`<span>Missions <b>${world.stats.missions}</b></span>`);
  return `<h3 class="section">Damage report</h3><div class="report">${bars}</div><div class="report-extra">${extra.join('')}</div>`;
}

/** What the run earned toward meta progression. */
function medalsHtml(run: ReturnType<typeof recordRun> | null, meta: MetaState, world: World): string {
  if (!run) return '';
  const lines = run.lines.map(([label, n]) => `<span>${esc(label)} <b>+${n}</b></span>`).join('');
  return `<div class="medal-gain">
    <div class="medal-total"><i class="medal">★</i> +${run.earned} medals <small>(${meta.medals} banked)</small>${run.best ? ` <span class="best">New best on ${esc(world.level.name)}!</span>` : ''}</div>
    <div class="medal-lines">${lines}</div>
  </div>`;
}

/** what changes the co-op card screen: everyone's pick clock (by the second) and who's still picking */
function coopKey(world: World, me: Human | null): string {
  const party = world.humans.filter((h) => h.team === 'player' && h.playerNo !== undefined);
  if (party.length < 2) return '';
  return party.map((h) => `${h.id}:${h.prog?.choices ? Math.ceil(h.prog.pickTimer ?? 0) : '-'}`).join(',') + (me?.prog?.choices ? 'c' : 'w');
}

function startButton(c: CoopInfo): string {
  if (c.role === 'guest') return `<button class="btn big" disabled>${c.connected ? 'Waiting for the host to start…' : c.reconnecting ? 'Reconnecting…' : 'Connecting…'}</button>`;
  const n = c.role === 'host' ? c.players.length : 1;
  return `<button class="btn primary big" data-act="start">${n > 1 ? `Start co-op · ${n} players` : 'Start'} <kbd>Enter</kbd></button>`;
}

/** Online co-op on the title screen: host a room, or join one with its code. */
function coopHtml(c: CoopInfo, name: string, callsign: string): string {
  if (!c.available) return '';
  const nameRow =
    c.role === 'none'
      ? `<div class="coop-row coop-name"><label for="player-name">Your name</label><input id="player-name" maxlength="${NAME_MAX}" placeholder="${esc(callsign)}" value="${esc(name)}" autocomplete="off" spellcheck="false" enterkeyhint="done"></div>`
      : `<p class="hint">Playing as <b>${esc(name || callsign)}</b></p>`;
  const notice = c.notice ? `<p class="coop-notice">${esc(c.notice)}</p>` : '';
  const list = c.players.map((p) => `<span class="coop-player">${esc(p.name)}${p.host ? ' <small>host</small>' : ''}</span>`).join('');
  let body: string;
  if (c.role === 'none') {
    body = `<div class="coop-row">
      <button class="btn" data-act="host">Host co-op</button>
      <span class="coop-or">or</span>
      <input id="join-code" maxlength="6" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false">
      <button class="btn" data-act="join">Join</button>
    </div>`;
  } else if (c.role === 'host') {
    body = `<div class="coop-row"><span>Room code <b class="coop-code">${esc(c.code || '…')}</b></span><button class="btn" data-act="leave">Close room</button></div>
      ${c.code ? `<div class="coop-row"><button class="btn" data-act="invitelink">${canShare() ? 'Share invite' : 'Copy invite link'}</button><button class="btn" data-act="invitecode">Copy code</button></div>` : ''}
      <p class="hint">Send up to 3 friends the invite link (it opens straight into this room) or the code. Their names show here once they're connected; press Start when you're ready. Friends can also join after the run starts.</p>
      <div class="coop-players">${list}</div>`;
  } else {
    body = `<div class="coop-row"><span>Room <b class="coop-code">${esc(c.code)}</b> · ${c.connected ? 'connected' : c.reconnecting ? 'reconnecting…' : 'connecting…'}</span><button class="btn" data-act="leave">Leave</button></div>
      <div class="coop-players">${list}</div>`;
  }
  return `<h3 class="section">Online co-op <small class="lead-pick">up to 4 players</small></h3>${notice}${nameRow}${body}`;
}
