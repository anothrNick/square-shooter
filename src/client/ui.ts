import { RUN_LENGTH } from '../shared/director';
import { EVOLUTIONS, GUNS, MAX_GUN_LEVEL } from '../shared/guns';
import { areaInfo, BIOME_BLURBS, BIOME_ORDER } from '../shared/level';
import { OPERATORS } from '../shared/operators';
import { canBanish, PASSIVE_ORDER, PASSIVES, skipRefund, type Choice } from '../shared/progression';
import type { Human, World } from '../shared/types';

export type OverlayMode = 'none' | 'title' | 'levelup' | 'pause' | 'gameover';

export interface OverlayActions {
  start(area: number): void;
  choose(i: number): void;
  reroll(): void;
  skip(): void;
  banish(i: number): void;
  resume(): void;
  toTitle(): void;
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
  evolve: ['Evolution', 'evo'],
  newPassive: ['New passive', 'passive'],
  passiveLevel: ['Passive', 'passive'],
  heal: ['Supplies', 'misc'],
  armor: ['Supplies', 'misc'],
};

/** Your current weapons and passives, as a compact list. */
function buildHtml(me: Human): string {
  const guns = me.guns
    .map((g) => {
      const name = g.evolved ? EVOLUTIONS[g.id].name : GUNS[g.id].name;
      return `<li class="${g.evolved ? 'evo' : ''}"><b>${OPERATORS[g.id].callsign} · ${esc(name)}</b>${pips(g.level, MAX_GUN_LEVEL)}</li>`;
    })
    .join('');
  const passives = PASSIVE_ORDER.filter((p) => (me.prog?.passives[p] ?? 0) > 0)
    .map((p) => `<li><b>${PASSIVES[p].name}</b>${pips(me.prog!.passives[p]!, PASSIVES[p].max)}</li>`)
    .join('');
  return `<div class="build"><div><h3>Squad</h3><ul>${guns}</ul></div><div><h3>Passives</h3><ul>${passives || '<li class="muted">none yet</li>'}</ul></div></div>`;
}

/** Hint about evolution partners on a card. */
function synergy(me: Human, c: Choice): string {
  if (c.kind === 'newGun' || c.kind === 'gunLevel') {
    const e = EVOLUTIONS[c.gun!];
    const has = (me.prog?.passives[e.passive] ?? 0) > 0;
    return `<div class="syn ${has ? 'on' : ''}">Evolves with ${PASSIVES[e.passive].name}${has ? ' ✓' : ''}</div>`;
  }
  if (c.kind === 'newPassive' || c.kind === 'passiveLevel') {
    const g = me.guns.find((x) => EVOLUTIONS[x.id].passive === c.passive && !x.evolved);
    if (g) return `<div class="syn on">Evolves your ${GUNS[g.id].name} at Lv ${MAX_GUN_LEVEL}</div>`;
  }
  return '';
}

/** DOM overlays: stage select, level-up cards, pause and game over. The canvas stays underneath. */
export class Overlay {
  private root: HTMLDivElement;
  mode: OverlayMode = 'none';
  private key = '';
  private selected = 0;
  /** level-up screen: the next card picked gets banished instead of chosen */
  private banishMode = false;
  private keys: Record<string, () => void> = {};

  constructor(private actions: OverlayActions) {
    this.root = document.createElement('div');
    this.root.id = 'overlay';
    this.root.hidden = true;
    document.body.appendChild(this.root);
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      const [act, arg] = el.dataset.act!.split(':');
      this.run(act, arg === undefined ? undefined : Number(arg));
    });
    window.addEventListener('keydown', (e) => {
      if (this.mode === 'none') return;
      const fn = this.keys[e.code];
      if (fn) {
        e.preventDefault();
        fn();
      }
    });
  }

  private run(act: string, arg?: number) {
    const a = this.actions;
    switch (act) {
      case 'stage':
        this.selected = arg!;
        this.key = '';
        return;
      case 'start':
        return a.start(arg ?? this.selected);
      case 'choose':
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
    const key = `${mode}|${this.selected}|${mode === 'pause' ? `${snd.music}${snd.sfx}` : ''}|${mode === 'pause' || mode === 'title' ? JSON.stringify(set) : ''}|${mode === 'levelup' ? JSON.stringify(me?.prog?.choices) + me?.prog?.rerolls + me?.prog?.pending + me?.prog?.banishes + this.banishMode : ''}`;
    if (key === this.key && mode === this.mode) return;
    if (mode !== 'levelup') this.banishMode = false;
    this.mode = mode;
    this.key = key;
    this.root.hidden = mode === 'none';
    this.keys = {};
    if (mode === 'none') return void (this.root.innerHTML = '');
    if (mode === 'title') return this.title();
    if (!world || !me) return;
    if (mode === 'levelup') this.levelUp(me);
    if (mode === 'pause') this.pause(world, me);
    if (mode === 'gameover') this.gameOver(world, me);
  }

  private title() {
    const stages = BIOME_ORDER.map((b, i) => {
      const info = areaInfo(i);
      return `<button class="stage ${b} ${i === this.selected ? 'sel' : ''}" data-act="stage:${i}">
        <span class="num">${i + 1}</span><b>${info.name}</b><span>${BIOME_BLURBS[b]}</span></button>`;
    }).join('');
    this.root.innerHTML = `<div class="panel title">
      <h1>Square Shooter</h1>
      <p class="tag">Survive ${RUN_LENGTH / 60} minutes. Then the final assault begins.</p>
      <div class="stages">${stages}</div>
      <div class="how">
        <div><b>Kill</b> things and pick up the <span class="gem">◆</span> XP they drop. Each level up, choose a new weapon, a weapon level or a passive.</div>
        <div><b>Every new gun is a new operator</b> who joins your squad and fires with you. Max out a gun while holding its partner passive and it can <b>evolve</b>.</div>
        <div>Grab <span class="hp">♥</span> hearts and <span class="ar">▼</span> shields. Elites drop chests.</div>
      </div>
      <div class="controls keys-only">WASD move · Space / right-click / Alt dodge roll · Shift sprint · mouse aim · F toggle auto-fire (on) · hold click to fire when it's off · R reload · Esc pause · M music · N sound</div>
      <div class="controls touch-only">${
        this.actions.settings().aim === 'auto'
          ? 'One-handed: drag anywhere to move (push past the ring to sprint), tap to dodge-roll · your squad aims and fires for you · ❚❚ to pause.'
          : 'Left thumb: move (push past the ring to sprint) · Right thumb: aim, quick tap to dodge-roll · your squad fires automatically and auto-aims when you let go · ❚❚ to pause. Best in landscape.'
      }</div>
      ${this.settingsRow()}
      <button class="go" data-act="start">Start <kbd>Enter</kbd></button>
    </div>`;
    this.keys = {
      Enter: () => this.run('start'),
      ArrowLeft: () => this.run('stage', (this.selected + 3) % 4),
      ArrowRight: () => this.run('stage', (this.selected + 1) % 4),
      Digit1: () => this.run('stage', 0),
      Digit2: () => this.run('stage', 1),
      Digit3: () => this.run('stage', 2),
      Digit4: () => this.run('stage', 3),
    };
  }

  private levelUp(me: Human) {
    const p = me.prog!;
    const choices = p.choices ?? [];
    const cards = choices
      .map((c, i) => {
        const [tag, cls] = c.passive === 'regen' ? [c.kind === 'newPassive' ? 'New operator' : 'Operator', 'gun'] : TAGS[c.kind];
        const lvl = c.kind === 'gunLevel' || c.kind === 'passiveLevel' ? `<span class="lvl">Lv ${c.level}</span>` : '';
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
    const more = p.pending > 1 ? ` <small>(${p.pending - 1} more)</small>` : '';
    this.root.innerHTML = `<div class="panel levelup">
      <h1>Level ${p.level - p.pending + 1}!${more}</h1>
      ${this.banishMode ? '<p class="tag banish-hint">Pick a card to banish for the rest of the run. It will be replaced.</p>' : ''}
      <div class="cards">${cards}</div>
      <div class="row">
        <button class="ghost" data-act="reroll" ${p.rerolls && !this.banishMode ? '' : 'disabled'}>Reroll (${p.rerolls}) <kbd>R</kbd></button>
        <button class="ghost ${this.banishMode ? 'on' : ''}" data-act="banishMode" ${p.banishes || this.banishMode ? '' : 'disabled'}>${this.banishMode ? 'Cancel banish' : `Banish (${p.banishes})`} <kbd>B</kbd></button>
        <button class="ghost" data-act="skip" ${this.banishMode ? 'disabled' : ''}>Skip (+${skipRefund(me)} XP) <kbd>X</kbd></button>
      </div>
      ${buildHtml(me)}
    </div>`;
    this.keys = this.banishMode
      ? { KeyB: () => this.run('banishMode'), Escape: () => this.run('banishMode') }
      : { KeyR: () => this.run('reroll'), KeyX: () => this.run('skip'), KeyB: () => p.banishes > 0 && this.run('banishMode') };
    choices.forEach((_, i) => (this.keys[`Digit${i + 1}`] = () => this.run('choose', i)));
  }

  /** Aim mode and fullscreen (title screen and pause menu). */
  private settingsRow(): string {
    const set = this.actions.settings();
    const aim = `<button class="ghost" data-act="aim" title="Auto: one-handed play, the squad aims for you">Aim: ${set.aim === 'auto' ? 'Auto (one-handed)' : 'Manual'}</button>`;
    let fs = '';
    if (set.fullscreen !== 'unsupported') fs = `<button class="ghost" data-act="fullscreen">${set.fullscreen === 'on' ? 'Exit fullscreen' : 'Fullscreen'}</button>`;
    else if (set.touch && !set.standalone) fs = '<span class="hint">For fullscreen: Share → Add to Home Screen</span>';
    return `<div class="row settings">${aim}${fs}</div>`;
  }

  private stats(world: World): string {
    return `<div class="stats"><div><b>${clock(world.runTime)}</b>survived</div><div><b>${world.kills}</b>kills</div></div>`;
  }

  private pause(world: World, me: Human) {
    this.root.innerHTML = `<div class="panel small">
      <h1>Paused</h1>${this.stats(world)}${buildHtml(me)}
      <div class="row"><button class="go" data-act="resume">Resume <kbd>Esc</kbd></button><button class="ghost" data-act="title">Quit to title</button></div>
      ${this.settingsRow()}
      <div class="row">
        <button class="ghost" data-act="music">Music: ${this.actions.audio().music ? 'on' : 'off'} <kbd>M</kbd></button>
        <button class="ghost" data-act="sfx">Sound: ${this.actions.audio().sfx ? 'on' : 'off'} <kbd>N</kbd></button>
      </div>
    </div>`;
    this.keys = { Escape: () => this.run('resume'), KeyP: () => this.run('resume') };
  }

  private gameOver(world: World, me: Human) {
    const overrun = world.director.assault;
    this.root.innerHTML = `<div class="panel small">
      <h1>${overrun ? 'Overrun' : 'You died'}</h1>
      <p class="tag">${overrun ? `You held out ${clock(world.runTime - RUN_LENGTH)} into the final assault.` : `${world.level.name} · level ${me.prog?.level ?? 1}`}</p>
      ${this.stats(world)}${buildHtml(me)}
      <div class="row"><button class="go" data-act="start">Play again <kbd>Enter</kbd></button><button class="ghost" data-act="title">Change stage <kbd>T</kbd></button></div>
    </div>`;
    this.keys = { Enter: () => this.run('start'), KeyT: () => this.run('title') };
  }
}
