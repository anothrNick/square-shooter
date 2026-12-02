import { RUN_LENGTH } from '../shared/director';
import { EVOLUTIONS, GUNS, MAX_GUN_LEVEL } from '../shared/guns';
import { areaInfo, BIOME_BLURBS, BIOME_ORDER } from '../shared/level';
import { OPERATORS } from '../shared/operators';
import { canBanish, MEDIC_EVOLUTION, MEDIC_MAX_LEVEL, PASSIVE_ORDER, PASSIVES, skipRefund, type Choice } from '../shared/progression';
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
  newMedic: ['New operator', 'gun'],
  medicLevel: ['Operator', 'gun'],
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
  const m = me.prog?.medic;
  const doc = m ? `<li class="${m.evolved ? 'evo' : ''}"><b>Doc · ${m.evolved ? MEDIC_EVOLUTION.name : 'Medic'}</b>${pips(m.level, MEDIC_MAX_LEVEL)}</li>` : '';
  const passives = PASSIVE_ORDER.filter((p) => (me.prog?.passives[p] ?? 0) > 0)
    .map((p) => `<li><b>${PASSIVES[p].name}</b>${pips(me.prog!.passives[p]!, PASSIVES[p].max)}</li>`)
    .join('');
  return `<div class="build"><div><h3>Squad</h3><ul>${guns}${doc}</ul></div><div><h3>Passives</h3><ul>${passives || '<li class="muted">none yet</li>'}</ul></div></div>`;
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
    const key = `${mode}|${this.selected}|${mode === 'pause' || mode === 'title' ? `${snd.music}${snd.sfx}` : ''}|${mode === 'pause' || mode === 'title' ? JSON.stringify(set) : ''}|${mode === 'levelup' ? JSON.stringify(me?.prog?.choices) + me?.prog?.rerolls + me?.prog?.pending + me?.prog?.banishes + this.banishMode : ''}`;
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
    const set = this.actions.settings();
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
      <h1>Square Shooter</h1>
      <p class="tag">Lead your squad through ${RUN_LENGTH / 60} minutes of firefights, then hold out against the final assault.</p>
      <h3 class="section">Choose a stage</h3>
      <div class="stages">${stages}</div>
      <div class="start"><button class="btn primary big" data-act="start">Start <kbd>Enter</kbd></button></div>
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
      Digit1: () => this.run('stage', 0),
      Digit2: () => this.run('stage', 1),
      Digit3: () => this.run('stage', 2),
      Digit4: () => this.run('stage', 3),
      Digit5: () => this.run('stage', 4),
      Digit6: () => this.run('stage', 5),
    };
  }

  private levelUp(me: Human) {
    const p = me.prog!;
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
    const more = p.pending > 1 ? ` <small>(${p.pending - 1} more)</small>` : '';
    this.root.innerHTML = `<div class="panel levelup">
      <h1>Level ${p.level - p.pending + 1}!${more}</h1>
      ${this.banishMode ? '<p class="tag banish-hint">Pick a card to banish for the rest of the run. It will be replaced.</p>' : ''}
      <div class="cards">${cards}</div>
      <div class="actions three">
        <button class="btn" data-act="reroll" ${p.rerolls && !this.banishMode ? '' : 'disabled'}>Reroll · ${p.rerolls} <kbd>R</kbd></button>
        <button class="btn ${this.banishMode ? 'on' : ''}" data-act="banishMode" ${p.banishes || this.banishMode ? '' : 'disabled'}>${this.banishMode ? 'Cancel' : `Banish · ${p.banishes}`} <kbd>B</kbd></button>
        <button class="btn" data-act="skip" ${this.banishMode ? 'disabled' : ''}>Skip · +${skipRefund(me)} XP <kbd>X</kbd></button>
      </div>
      ${buildHtml(me)}
    </div>`;
    this.keys = this.banishMode
      ? { KeyB: () => this.run('banishMode'), Escape: () => this.run('banishMode') }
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
    return `<div class="stats"><div><b>${clock(world.runTime)}</b>survived</div><div><b>${world.kills}</b>kills</div></div>`;
  }

  private pause(world: World, me: Human) {
    this.root.innerHTML = `<div class="panel small">
      <h1>Paused</h1>${this.stats(world)}${buildHtml(me)}
      <div class="actions">
        <button class="btn primary" data-act="resume">Resume <kbd>Esc</kbd></button>
        <button class="btn" data-act="title">Quit to title</button>
      </div>
      <h3 class="section">Settings</h3>
      ${this.settingsGrid()}
    </div>`;
    this.keys = { Escape: () => this.run('resume'), KeyP: () => this.run('resume') };
  }

  private gameOver(world: World, me: Human) {
    const overrun = world.director.assault;
    this.root.innerHTML = `<div class="panel small">
      <h1>${overrun ? 'Overrun' : 'You died'}</h1>
      <p class="tag">${overrun ? `You held out ${clock(world.runTime - RUN_LENGTH)} into the final assault.` : `${world.level.name} · level ${me.prog?.level ?? 1}`}</p>
      ${this.stats(world)}${buildHtml(me)}
      <div class="actions">
        <button class="btn primary" data-act="start">Play again <kbd>Enter</kbd></button>
        <button class="btn" data-act="title">Change stage <kbd>T</kbd></button>
      </div>
    </div>`;
    this.keys = { Enter: () => this.run('start'), KeyT: () => this.run('title') };
  }
}
