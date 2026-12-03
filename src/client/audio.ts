import type { GunId } from '../shared/guns';
import type { BiomeId } from '../shared/level';
import type { GameEvent } from '../shared/types';

/**
 * All sound is synthesized with the Web Audio API: no audio files. Two rules keep it pleasant:
 * every kind of sound has a minimum gap between plays (twenty SMG rounds a second don't become
 * twenty clicks), and the total number of voices is capped. Everything runs through a compressor.
 */

type Bus = 'sfx' | 'music';

interface ToneOpts {
  type?: OscillatorType;
  vol?: number;
  attack?: number;
  release?: number;
  glideTo?: number;
  filter?: number;
  pan?: number;
  bus?: Bus;
  detune?: number;
  /** route through the theme's soft distortion (bass) */
  grit?: boolean;
}

interface NoiseOpts {
  vol?: number;
  type?: BiquadFilterType;
  freq?: number;
  freqTo?: number;
  q?: number;
  attack?: number;
  pan?: number;
  bus?: Bus;
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// --- music themes -------------------------------------------------------------------------------

/** A riff note: [16th step in the bar, scale degrees above the chord root, length in 16ths]. */
type RiffNote = [number, number, number];

interface Theme {
  bpm: number;
  /** midi note of the key's root */
  root: number;
  /** scale degrees in semitones */
  scale: number[];
  /** chord roots as scale-degree indexes, one per bar */
  chords: number[];
  pad: OscillatorType;
  padCutoff: number;
  bass: OscillatorType;
  bassCutoff: number;
  /** 16 steps: semitones above the chord root (an octave down), or null for a rest */
  bassLine: (number | null)[];
  kick: number[];
  snare: number[];
  /** 8th-note hats from the start; they double to 16ths later */
  hats: number[];
  hat: number;
  /** extra tom hits (hand drums, assault fills) */
  toms: number[];
  arp: OscillatorType;
  arpOctave: number;
  lead: OscillatorType;
  leadRiff: RiffNote[];
  volume: number;
}

const _ = null;
const THEMES: Record<BiomeId | 'assault', Theme> = {
  // Green Meadow: E minor, i–VI–III–VII, galloping octave bass
  meadow: {
    bpm: 128, root: 52, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 2, 6],
    pad: 'sawtooth', padCutoff: 1200, bass: 'sawtooth', bassCutoff: 900,
    bassLine: [0, _, 12, _, 0, _, 12, _, 0, _, 12, _, 0, _, 7, _],
    kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], hat: 7500, toms: [],
    arp: 'triangle', arpOctave: 2, lead: 'sawtooth',
    leadRiff: [[0, 4, 2], [3, 2, 1], [6, 0, 2], [10, 2, 2], [14, 4, 2]],
    volume: 1,
  },
  // Dust Bowl: D phrygian dominant, tresillo bass and hand-drum toms
  desert: {
    bpm: 120, root: 50, scale: [0, 1, 4, 5, 7, 8, 10], chords: [0, 1, 0, 6],
    pad: 'sawtooth', padCutoff: 800, bass: 'sawtooth', bassCutoff: 800,
    bassLine: [0, _, _, 0, _, _, 0, _, 0, _, _, 0, _, 12, _, _],
    kick: [0, 8], snare: [12], hats: [2, 6, 10, 14], hat: 5000, toms: [3, 6, 11, 14],
    arp: 'sawtooth', arpOctave: 1, lead: 'square',
    leadRiff: [[0, 0, 2], [2, 1, 2], [4, 2, 2], [6, 1, 4], [12, 0, 2], [14, -1, 2]],
    volume: 0.95,
  },
  // Frostbite Pass: A minor, icy 16th bells over a straight pulse
  snow: {
    bpm: 124, root: 57, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 3, 6],
    pad: 'triangle', padCutoff: 1800, bass: 'sawtooth', bassCutoff: 700,
    bassLine: [0, _, 0, _, 0, _, 0, _, 0, _, 0, _, 0, _, 7, 12],
    kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], hat: 9500, toms: [],
    arp: 'sine', arpOctave: 2, lead: 'triangle',
    leadRiff: [[0, 7, 3], [4, 4, 2], [8, 6, 3], [12, 4, 4]],
    volume: 1,
  },
  // Suburbia: C minor, relentless 16th square bass, syncopated kick
  suburb: {
    bpm: 136, root: 48, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 6, 4],
    pad: 'sawtooth', padCutoff: 1000, bass: 'square', bassCutoff: 1100,
    bassLine: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 7, 12, 7],
    kick: [0, 4, 8, 10, 12], snare: [4, 12], hats: [2, 6, 10, 14], hat: 8500, toms: [],
    arp: 'square', arpOctave: 1, lead: 'sawtooth',
    leadRiff: [[0, 0, 1], [2, 0, 1], [3, 2, 2], [6, 4, 2], [8, 3, 1], [10, 2, 2], [12, 0, 4]],
    volume: 0.8,
  },
  // Storm Beach: D minor march, rolling military snare, low brass-like lead
  beach: {
    bpm: 132, root: 50, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 6, 5, 4],
    pad: 'sawtooth', padCutoff: 900, bass: 'sawtooth', bassCutoff: 850,
    bassLine: [0, _, _, 0, 0, _, 7, _, 0, _, _, 0, 0, _, 5, 7],
    kick: [0, 6, 8, 14], snare: [4, 10, 11, 12, 15], hats: [2, 6, 10, 14], hat: 6500, toms: [13, 14],
    arp: 'triangle', arpOctave: 1, lead: 'sawtooth',
    leadRiff: [[0, 0, 3], [3, 2, 1], [4, 4, 4], [8, 3, 2], [10, 2, 2], [12, 0, 4]],
    volume: 0.9,
  },
  // The Eastern Line: B harmonic minor, heavy stomping toms, a mournful folk lead
  trench: {
    bpm: 126, root: 47, scale: [0, 2, 3, 5, 7, 8, 11], chords: [0, 3, 4, 0],
    pad: 'sawtooth', padCutoff: 850, bass: 'sawtooth', bassCutoff: 750,
    bassLine: [0, _, 0, _, 12, _, 0, _, 0, _, 0, _, 7, _, 11, _],
    kick: [0, 4, 8, 12], snare: [4, 12], hats: [2, 6, 10, 14], hat: 6000, toms: [7, 10, 15],
    arp: 'square', arpOctave: 1, lead: 'triangle',
    leadRiff: [[0, 4, 2], [2, 6, 2], [4, 7, 4], [8, 6, 2], [10, 4, 2], [12, 2, 3], [15, 1, 1]],
    volume: 0.95,
  },
  // the final assault: E minor at full tilt, double kicks, 16th gallop, everything at once
  assault: {
    bpm: 150, root: 52, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 6, 4],
    pad: 'sawtooth', padCutoff: 1300, bass: 'sawtooth', bassCutoff: 1200,
    bassLine: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 7, 12, 7],
    kick: [0, 2, 4, 8, 10, 12], snare: [4, 12], hats: [2, 6, 10, 14], hat: 8000, toms: [14, 15],
    arp: 'sawtooth', arpOctave: 2, lead: 'sawtooth',
    leadRiff: [[0, 7, 2], [2, 6, 2], [4, 4, 2], [6, 2, 2], [8, 4, 3], [12, 0, 4]],
    volume: 0.9,
  },

};

const GUN_SOUND: Record<GunId, { cutoff: number; decay: number; thump: number; thumpTo: number; vol: number; gap: number }> = {
  pistol: { cutoff: 3200, decay: 0.08, thump: 160, thumpTo: 60, vol: 0.45, gap: 0.05 },
  smg: { cutoff: 4200, decay: 0.05, thump: 140, thumpTo: 70, vol: 0.3, gap: 0.07 },
  shotgun: { cutoff: 1800, decay: 0.22, thump: 120, thumpTo: 38, vol: 0.6, gap: 0.08 },
  rifle: { cutoff: 2600, decay: 0.14, thump: 180, thumpTo: 50, vol: 0.5, gap: 0.06 },
  flamer: { cutoff: 900, decay: 0.16, thump: 0, thumpTo: 0, vol: 0.18, gap: 0.12 },
  launcher: { cutoff: 600, decay: 0.15, thump: 210, thumpTo: 70, vol: 0.5, gap: 0.1 },
  cannon: { cutoff: 500, decay: 0.55, thump: 90, thumpTo: 28, vol: 0.8, gap: 0.3 },
  mg: { cutoff: 3000, decay: 0.05, thump: 130, thumpTo: 60, vol: 0.32, gap: 0.08 },
  k9: { cutoff: 900, decay: 0.07, thump: 150, thumpTo: 90, vol: 0.22, gap: 0.12 },
  mortar: { cutoff: 600, decay: 0.32, thump: 120, thumpTo: 45, vol: 0.55, gap: 0.2 },
  turret: { cutoff: 3800, decay: 0.045, thump: 160, thumpTo: 80, vol: 0.2, gap: 0.06 },
  shield: { cutoff: 1500, decay: 0.12, thump: 130, thumpTo: 60, vol: 0.38, gap: 0.2 },
  drone: { cutoff: 5200, decay: 0.035, thump: 0, thumpTo: 0, vol: 0.16, gap: 0.08 },
  sniper: { cutoff: 3000, decay: 0.3, thump: 200, thumpTo: 45, vol: 0.7, gap: 0.2 },
  smoke: { cutoff: 1200, decay: 0.08, thump: 0, thumpTo: 0, vol: 0.12, gap: 0.3 },
  radio: { cutoff: 2000, decay: 0.02, thump: 0, thumpTo: 0, vol: 0.02, gap: 0.5 },
};

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noiseBuf!: AudioBuffer;
  private last = new Map<string, number>();
  private voices = 0;
  private xpCombo = 0;
  private xpLast = 0;

  musicOn = true;
  sfxOn = true;

  // music sequencer
  private theme: Theme | null = null;
  private themeId = '';
  private themeGain: GainNode | null = null;
  private themeGrit: AudioNode | null = null;
  private step = 0;
  private nextTime = 0;
  private intensity = 0;
  private duck = 1;

  constructor() {
    try {
      this.musicOn = localStorage.getItem('musicOn') !== '0';
      this.sfxOn = localStorage.getItem('sfxOn') !== '0';
    } catch {
      /* storage unavailable */
    }
    // browsers only allow audio after a user gesture
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { once: false });
    window.addEventListener('keydown', unlock, { once: false });
  }

  /** Create/resume the audio context. Safe to call repeatedly; must happen inside a user gesture. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      this.master = ctx.createGain();
      this.master.gain.value = 0.7;
      this.sfxBus = ctx.createGain();
      this.musicBus = ctx.createGain();
      this.sfxBus.gain.value = this.sfxOn ? 0.55 : 0;
      this.musicBus.gain.value = this.musicOn ? 0.34 : 0;
      this.sfxBus.connect(this.master);
      this.musicBus.connect(this.master);
      this.master.connect(comp).connect(ctx.destination);
      this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setMusic(on: boolean) {
    this.musicOn = on;
    this.save('musicOn', on);
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 0.34 * this.duck : 0, this.ctx.currentTime, 0.2);
  }

  setSfx(on: boolean) {
    this.sfxOn = on;
    this.save('sfxOn', on);
    if (this.ctx) this.sfxBus.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.05);
  }

  private save(k: string, on: boolean) {
    try {
      localStorage.setItem(k, on ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  // --- primitives -------------------------------------------------------------------------------

  /** Rate limit by key; returns false if this kind of sound played too recently. */
  private gate(key: string, gap: number): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    if (now - (this.last.get(key) ?? -1) < gap) return false;
    this.last.set(key, now);
    return true;
  }

  private out(bus: Bus, pan: number | undefined, dur: number, grit = false): AudioNode {
    const ctx = this.ctx!;
    const dest = bus === 'music' ? ((grit && this.themeGrit) || this.themeGain || this.musicBus) : this.sfxBus;
    if (bus === 'sfx') {
      this.voices++;
      setTimeout(() => this.voices--, (dur + 0.05) * 1000);
    }
    if (pan === undefined || pan === 0) return dest;
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    p.connect(dest);
    return p;
  }

  private tone(freq: number, t: number, dur: number, o: ToneOpts = {}) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.detune) osc.detune.value = o.detune;
    if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.glideTo), t + dur);
    const g = ctx.createGain();
    const vol = o.vol ?? 0.3;
    const a = o.attack ?? 0.005;
    const r = o.release ?? dur;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + r);
    let node: AudioNode = osc;
    if (o.filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.filter;
      node.connect(f);
      node = f;
    }
    node.connect(g).connect(this.out(o.bus ?? 'sfx', o.pan, a + r, o.grit));
    osc.start(t);
    osc.stop(t + a + r + 0.05);
  }

  private noise(t: number, dur: number, o: NoiseOpts = {}) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'lowpass';
    f.frequency.setValueAtTime(o.freq ?? 2000, t);
    if (o.freqTo) f.frequency.exponentialRampToValueAtTime(o.freqTo, t + dur);
    f.Q.value = o.q ?? 0.7;
    const g = ctx.createGain();
    const a = o.attack ?? 0.002;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.vol ?? 0.3, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dur);
    src.connect(f).connect(g).connect(this.out(o.bus ?? 'sfx', o.pan, a + dur));
    src.start(t, Math.random() * 0.5);
    src.stop(t + a + dur + 0.05);
  }

  // --- sound effects ----------------------------------------------------------------------------

  /** Turn this tick's game events into sounds. `listener` is where the player is (for pan/distance). */
  handle(events: GameEvent[], meId: number, listener: { x: number; y: number }) {
    if (!this.ctx || !this.sfxOn || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    const place = (x: number, y: number) => {
      const dx = x - listener.x;
      const d = Math.hypot(dx, y - listener.y);
      return { pan: clamp(dx / 700, -0.8, 0.8), near: clamp(1.15 - d / 800, 0.12, 1), d };
    };
    for (const e of events) {
      if (this.voices > 24 && e.type !== 'assault' && e.type !== 'tank' && e.type !== 'levelup') continue;
      switch (e.type) {
        case 'shot': {
          const mine = e.ownerId === meId;
          const s = GUN_SOUND[e.gun];
          if (!this.gate(`shot:${mine ? 'me' : 'enemy'}:${e.gun}`, mine ? s.gap : s.gap * 1.6)) break;
          const { pan, near } = place(e.x, e.y);
          const vol = s.vol * (mine ? 1 : 0.55 * near);
          // distant shots are muffled
          const cutoff = mine ? s.cutoff : s.cutoff * (0.45 + 0.55 * near);
          if (e.gun === 'flamer') this.noise(t, s.decay, { vol, type: 'bandpass', freq: 700, freqTo: 1300, q: 0.8, attack: 0.03, pan });
          else this.noise(t, s.decay, { vol, freq: cutoff, freqTo: cutoff * 0.3, pan });
          if (s.thump) this.tone(s.thump, t, s.decay * 0.9, { vol: vol * 0.8, glideTo: s.thumpTo, pan });
          if (e.gun === 'rifle') this.noise(t, 0.03, { vol: vol * 0.6, type: 'highpass', freq: 3500, pan });
          // the dog barks now and then as it goes in
          if (e.gun === 'k9' && this.gate('bark', 1.4)) {
            this.tone(520, t, 0.07, { type: 'square', vol: 0.08, glideTo: 300, filter: 1400, pan });
            this.tone(480, t + 0.12, 0.08, { type: 'square', vol: 0.07, glideTo: 260, filter: 1400, pan });
          }
          // the mortar: a hollow tube "thoonk"
          if (e.gun === 'mortar') this.noise(t, 0.12, { vol: vol * 0.5, type: 'bandpass', freq: 350, q: 3, pan });
          // the sniper's crack echoes off the hills
          if (e.gun === 'sniper') this.noise(t + 0.12, 0.5, { vol: vol * 0.18, freq: 1400, freqTo: 300, pan });
          // radio chatter: two squelchy beeps
          if (e.gun === 'radio' && e.ownerId === meId) {
            this.tone(1200, t, 0.06, { type: 'square', vol: 0.05, filter: 2500 });
            this.tone(900, t + 0.09, 0.08, { type: 'square', vol: 0.05, filter: 2500 });
          }
          // a metal clang off the riot shield
          if (e.gun === 'shield') this.tone(900, t, 0.12, { type: 'triangle', vol: vol * 0.25, glideTo: 700, pan });
          break;
        }
        case 'airstrike': {
          const { pan, near } = place(e.x, e.y);
          if (e.phase === 'flare') this.noise(t, 0.6, { vol: 0.1 * near, type: 'bandpass', freq: 3000, q: 1.5, pan }); // the flare fizzing
          else {
            // the plane screams over
            this.noise(t, 1.2, { vol: 0.35, type: 'bandpass', freq: 500, freqTo: 1800, q: 0.8 });
            this.tone(180, t, 1.1, { type: 'sawtooth', vol: 0.06, glideTo: 90, filter: 900 });
          }
          break;
        }
        case 'deploy': {
          if (e.kind === 'smoke') {
            // a canister hissing open
            if (!this.gate('smoke', 0.2)) break;
            const { pan, near } = place(e.x, e.y);
            this.noise(t, 0.9, { vol: 0.12 * near, type: 'highpass', freq: 2500, pan, attack: 0.05 });
            break;
          }
          if (e.ownerId !== meId) break;
          // clank, then a rising servo whine
          this.noise(t, 0.08, { vol: 0.2, type: 'bandpass', freq: 1800, q: 3 });
          this.tone(300, t + 0.08, 0.3, { type: 'sawtooth', vol: 0.05, glideTo: 900, filter: 2000 });
          break;
        }
        case 'hit': {
          if (e.targetId === meId) {
            if (!this.gate('hurt', 0.12)) break;
            this.tone(170, t, 0.14, { type: 'triangle', vol: 0.35, glideTo: 80 });
            this.noise(t, 0.08, { vol: 0.25, freq: 700 });
          } else if (e.ownerId === meId && e.damage > 0) {
            if (!this.gate('hitmark', 0.045)) break;
            const { pan } = place(e.x, e.y);
            this.tone(1100 + Math.random() * 200, t, 0.03, { type: 'triangle', vol: 0.07, pan });
          } else if (e.damage === 0 && e.ownerId === meId) {
            if (!this.gate('immune', 0.2)) break;
            this.tone(240, t, 0.08, { type: 'square', vol: 0.05, filter: 900 });
          }
          break;
        }
        case 'death': {
          if (e.killerId === 0) break;
          const { pan, near } = place(e.x, e.y);
          if (e.kind === 'tank') {
            // the big one: a long blast and a deep boom
            this.noise(t, 1.4, { vol: 0.7 * near, freq: 1500, freqTo: 80, pan });
            this.tone(70, t, 1.2, { vol: 0.6 * near, glideTo: 22, pan });
            this.noise(t + 0.15, 0.8, { vol: 0.2 * near, type: 'bandpass', freq: 600, q: 0.8, pan });
            break;
          }
          if (!this.gate('death', 0.06)) break;
          this.noise(t, 0.16, { vol: 0.22 * near, freq: 500, freqTo: 150, pan });
          this.tone(110, t, 0.12, { vol: 0.15 * near, glideTo: 55, pan });
          break;
        }
        case 'impact': {
          if (e.kind === 'shield') {
            // a round smacking into the riot shield: a bright ping
            if (!this.gate('shieldhit', 0.07)) break;
            const { pan, near } = place(e.x, e.y);
            this.tone(1500 + Math.random() * 300, t, 0.06, { type: 'triangle', vol: 0.09 * near, glideTo: 1100, pan });
            break;
          }
          if (!this.gate('impact', 0.09)) break;
          const { pan, near } = place(e.x, e.y);
          this.noise(t, 0.035, { vol: 0.05 * near, type: 'bandpass', freq: 2200, q: 2, pan });
          break;
        }
        case 'destroy': {
          if (!this.gate('destroy', 0.08)) break;
          const { pan, near } = place(e.x, e.y);
          this.noise(t, 0.25, { vol: 0.3 * near, type: 'bandpass', freq: 1100, freqTo: 400, q: 1.2, pan });
          this.noise(t + 0.04, 0.12, { vol: 0.15 * near, type: 'bandpass', freq: 2500, q: 2, pan });
          break;
        }
        case 'explosion': {
          if (!this.gate('boom', 0.07)) break;
          const { pan, near } = place(e.x, e.y);
          this.noise(t, 0.6, { vol: 0.5 * near, freq: 1200, freqTo: 120, pan });
          this.tone(85, t, 0.5, { vol: 0.45 * near, glideTo: 30, pan });
          break;
        }
        case 'pickup': {
          if (e.id !== meId) break;
          if (e.kind === 'xp') {
            if (!this.gate('xp', 0.035)) break;
            // consecutive gems climb in pitch, up to an octave
            this.xpCombo = t - this.xpLast < 0.35 ? Math.min(12, this.xpCombo + 1) : 0;
            this.xpLast = t;
            const f = midi(84 + [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 24, 24][this.xpCombo] * 0.5);
            this.tone(f, t, 0.07, { type: 'sine', vol: 0.09, glideTo: f * 1.5 });
          } else if (e.kind === 'heart') {
            this.tone(midi(84), t, 0.15, { type: 'triangle', vol: 0.2 });
            this.tone(midi(88), t + 0.08, 0.25, { type: 'triangle', vol: 0.2 });
          } else if (e.kind === 'shield') {
            this.tone(660, t, 0.25, { type: 'triangle', vol: 0.15 });
            this.tone(990, t, 0.3, { type: 'sine', vol: 0.12 });
            this.noise(t, 0.12, { vol: 0.08, type: 'highpass', freq: 5000 });
          } else if (e.kind === 'magnet') {
            this.tone(300, t, 0.5, { type: 'sine', vol: 0.18, glideTo: 1200 });
          } else if (e.kind === 'chest') {
            [72, 76, 79, 84].forEach((n, i) => this.tone(midi(n), t + i * 0.07, 0.3, { type: 'triangle', vol: 0.18 }));
          }
          break;
        }
        case 'levelup':
          if (e.id !== meId) break;
          [72, 76, 79, 84].forEach((n, i) => this.tone(midi(n), t + i * 0.06, 0.35, { type: 'triangle', vol: 0.2 }));
          this.tone(midi(96), t + 0.24, 0.5, { type: 'sine', vol: 0.08 });
          break;
        case 'evolve':
          if (e.id !== meId) break;
          [67, 72, 76, 79, 84, 88].forEach((n, i) => this.tone(midi(n), t + i * 0.07, 0.5, { type: 'triangle', vol: 0.2 }));
          this.noise(t + 0.4, 0.6, { vol: 0.08, type: 'highpass', freq: 6000 });
          break;
        case 'dodge': {
          if (e.id !== meId || !this.gate('dodge', 0.1)) break;
          this.noise(t, 0.22, { vol: 0.12, type: 'bandpass', freq: 500, freqTo: 2200, q: 1.2, attack: 0.03 });
          break;
        }
        case 'operator': {
          if (e.ownerId !== meId) break;
          // radio click, then a two-tone chirp
          this.noise(t, 0.04, { vol: 0.15, type: 'bandpass', freq: 1800, q: 3 });
          this.tone(midi(81), t + 0.06, 0.09, { type: 'square', vol: 0.06, filter: 2500 });
          this.tone(midi(88), t + 0.16, 0.12, { type: 'square', vol: 0.06, filter: 2500 });
          break;
        }
        case 'elite':
          this.horn(t, [40, 43], 0.7);
          break;
        case 'mission': {
          if (e.phase === 'start') {
            // radio click, then a rising two-tone
            this.noise(t, 0.05, { vol: 0.15, type: 'bandpass', freq: 1700, q: 3 });
            this.tone(midi(76), t + 0.07, 0.14, { type: 'square', vol: 0.06, filter: 2600 });
            this.tone(midi(83), t + 0.22, 0.2, { type: 'square', vol: 0.06, filter: 2600 });
          } else if (e.phase === 'complete') {
            [72, 76, 79, 84, 88].forEach((n, i) => this.tone(midi(n), t + i * 0.08, 0.4, { type: 'triangle', vol: 0.18 }));
          } else {
            this.tone(midi(55), t, 0.35, { type: 'triangle', vol: 0.16, filter: 1200 });
            this.tone(midi(50), t + 0.3, 0.5, { type: 'triangle', vol: 0.16, filter: 1200 });
          }
          break;
        }
        case 'squad':
          this.horn(t, [45, 45], 0.35);
          break;
        case 'assault':
          // an alarm sting over a sub drop
          this.horn(t, [40, 41, 40], 0.45);
          this.tone(60, t, 2.5, { type: 'sine', vol: 0.4, glideTo: 30 });
          this.noise(t, 1.2, { vol: 0.12, type: 'highpass', freq: 4000 });
          break;
        case 'down':
          this.tone(midi(57), t, 0.3, { type: 'triangle', vol: 0.18, filter: 1400 });
          this.tone(midi(52), t + 0.25, 0.5, { type: 'triangle', vol: 0.18, filter: 1200 });
          break;
        case 'revive':
          [64, 68, 71].forEach((n, i) => this.tone(midi(n), t + i * 0.07, 0.3, { type: 'triangle', vol: 0.16 }));
          break;
        case 'boss':
          if (e.phase === 'arrive') {
            // a siren wail under a low horn
            this.tone(midi(62), t, 1.6, { type: 'sawtooth', vol: 0.08, attack: 0.2, filter: 1400, glideTo: midi(69) });
            this.tone(midi(69), t + 1.6, 1.2, { type: 'sawtooth', vol: 0.08, filter: 1400, glideTo: midi(62) });
            this.horn(t + 0.2, [36, 39, 36], 0.5);
          } else [60, 64, 67, 72].forEach((n, i) => this.tone(midi(n), t + i * 0.1, 0.5, { type: 'triangle', vol: 0.2 }));
          break;
        case 'bossMove': {
          const { pan } = place(e.x, e.y);
          if (e.move === 'wind') this.tone(70, t, 0.9, { type: 'sawtooth', vol: 0.16, glideTo: 200, filter: 900, pan });
          else if (e.move === 'charge') this.noise(t, 0.6, { vol: 0.25, freq: 600, freqTo: 200, pan });
          else if (e.move === 'barrage') {
            // incoming whistles
            for (let i = 0; i < 3; i++) this.tone(1800, t + i * 0.15, 1.1, { type: 'sine', vol: 0.05, glideTo: 500 });
          } else this.horn(t, [43, 47], 0.25);
          break;
        }
        case 'tank': {
          // a diesel rumble rolling in, then a horn
          const { pan } = place(e.x, e.y);
          this.tone(42, t, 2.2, { type: 'sawtooth', vol: 0.18, attack: 0.4, filter: 220, pan });
          this.tone(46, t, 2.2, { type: 'sawtooth', vol: 0.12, attack: 0.5, filter: 200, pan, detune: 12 });
          this.horn(t + 0.3, [38, 38], 0.4);
          break;
        }
      }
    }
  }

  private horn(t: number, notes: number[], len: number) {
    notes.forEach((n, i) => {
      const at = t + i * (len + 0.08);
      this.tone(midi(n), at, len, { type: 'sawtooth', vol: 0.14, attack: 0.06, filter: 700 });
      this.tone(midi(n + 12), at, len, { type: 'sawtooth', vol: 0.05, attack: 0.08, filter: 900 });
    });
  }

  /** UI click (cards, buttons). */
  click() {
    if (!this.ctx || !this.sfxOn) return;
    this.tone(1400, this.ctx.currentTime, 0.04, { type: 'triangle', vol: 0.06 });
  }

  gameOver() {
    if (!this.ctx || !this.sfxOn) return;
    const t = this.ctx.currentTime;
    [64, 60, 57, 52].forEach((n, i) => this.tone(midi(n), t + i * 0.22, 0.6, { type: 'triangle', vol: 0.18, filter: 1500 }));
  }

  // --- music ------------------------------------------------------------------------------------

  /**
   * Call every frame. `themeId` picks the stage (or 'assault', or null for silence); `minute`
   * raises the intensity (more layers join over the run); `duck` lowers it under menus.
   */
  music(themeId: BiomeId | 'assault' | null, minute: number, duck: number) {
    this.want = { themeId, minute, duck };
    this.scheduleMusic();
  }

  /** What the game last asked for; the scheduler timer keeps playing it between frames. */
  private want: { themeId: BiomeId | 'assault' | null; minute: number; duck: number } = { themeId: null, minute: 0, duck: 1 };
  private timer = 0;

  private scheduleMusic() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    // notes are scheduled ahead on a timer, so a slow frame (or a throttled tab) doesn't leave gaps
    if (!this.timer) this.timer = window.setInterval(() => this.scheduleMusic(), 50);
    const { themeId, minute, duck } = this.want;
    const ctx = this.ctx;
    if (duck !== this.duck) {
      this.duck = duck;
      this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.34 * duck : 0, ctx.currentTime, 0.25);
    }
    const id = themeId ?? '';
    if (id !== this.themeId) {
      // crossfade: the old theme fades out on its own gain node, the new one fades in
      if (this.themeGain) {
        const old = this.themeGain;
        old.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
        setTimeout(() => old.disconnect(), 4000);
      }
      this.themeId = id;
      this.theme = themeId ? THEMES[themeId] : null;
      this.themeGain = null;
      this.themeGrit = null;
      if (this.theme) {
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, ctx.currentTime);
        g.gain.linearRampToValueAtTime(this.theme.volume, ctx.currentTime + 1.5);
        g.connect(this.musicBus);
        this.themeGain = g;
        // a gentle overdrive for the bass: more bite without getting harsh
        const shaper = ctx.createWaveShaper();
        const curve = new Float32Array(1024);
        for (let i = 0; i < curve.length; i++) {
          const x = (i / (curve.length - 1)) * 2 - 1;
          curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
        }
        shaper.curve = curve;
        const post = ctx.createGain();
        post.gain.value = 0.8;
        shaper.connect(post).connect(g);
        this.themeGrit = shaper;
        this.step = 0;
        this.nextTime = ctx.currentTime + 0.1;
      }
    }
    if (!this.theme) return;
    // the run builds: snare + arpeggio at 1:30, lead riff at 4:00, 16th hats + crashes + a tempo
    // push at 8:00, everything flat out from 12:00
    this.intensity = minute >= 12 ? 4 : minute >= 8 ? 3 : minute >= 4 ? 2 : minute >= 1.5 ? 1 : 0;
    const th = this.theme;
    const push = this.themeId === 'assault' ? 0 : [0, 0, 0, 6, 10][this.intensity];
    const sixteenth = 60 / (th.bpm + push) / 4;
    if (this.nextTime < ctx.currentTime - 0.5) this.nextTime = ctx.currentTime + 0.05; // tab was hidden
    while (this.nextTime < ctx.currentTime + 0.3) {
      this.playStep(th, this.step, this.nextTime, sixteenth);
      this.step = (this.step + 1) % (16 * th.chords.length);
      this.nextTime += sixteenth;
    }
  }

  private note(th: Theme, degree: number, octave = 0): number {
    const n = th.scale.length;
    const o = Math.floor(degree / n);
    const d = ((degree % n) + n) % n;
    return th.root + th.scale[d] + 12 * (o + octave);
  }

  private playStep(th: Theme, step: number, t: number, sixteenth: number) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = th.chords[bar % th.chords.length];
    const barLen = sixteenth * 16;
    const lvl = this.themeId === 'assault' ? 4 : this.intensity;
    const M = { bus: 'music' as Bus };

    // pad: a dark, filtered triad held for the bar
    if (s === 0) {
      for (const k of [0, 2, 4]) {
        const f = midi(this.note(th, chord + k, 1));
        this.tone(f, t, barLen, { ...M, type: th.pad, vol: 0.045, attack: barLen * 0.15, release: barLen * 0.95, filter: th.padCutoff, detune: (k - 2) * 6 });
      }
      // crash every 4 bars once things heat up
      if (lvl >= 3 && bar % 4 === 0) this.noise(t, 0.9, { ...M, vol: 0.05, type: 'highpass', freq: 5000 });
    }

    // driving bass, slightly overdriven
    const b = th.bassLine[s];
    if (b !== null && b !== undefined) {
      const n = this.note(th, chord, -1) + b;
      this.tone(midi(n), t, sixteenth * 1.7, { ...M, type: th.bass, vol: 0.14, filter: th.bassCutoff, release: sixteenth * 1.6, grit: true });
    }

    // drums
    if (th.kick.includes(s)) this.tone(150, t, 0.16, { ...M, vol: 0.3, glideTo: 42 });
    if (th.toms.includes(s)) this.tone(s === 0 ? 95 : 140, t, 0.2, { ...M, vol: 0.13, glideTo: 60 });
    if (lvl >= 1 && th.snare.includes(s)) {
      this.noise(t, 0.12, { ...M, vol: 0.11, type: 'bandpass', freq: 1900, q: 0.7 });
      this.tone(210, t, 0.07, { ...M, type: 'triangle', vol: 0.08, glideTo: 140 });
    }
    if (th.hat) {
      if (th.hats.includes(s)) this.noise(t, 0.04, { ...M, vol: 0.045, type: 'highpass', freq: th.hat });
      else if (lvl >= 3 && s % 2 === 1) this.noise(t, 0.025, { ...M, vol: 0.025, type: 'highpass', freq: th.hat + 1500 });
    }

    // arpeggio: 8ths from 1:30, 16ths (and an octave up) later
    const arpEvery = lvl >= 2 ? 1 : 2;
    if (lvl >= 1 && s % arpEvery === 0) {
      const k = Math.floor(s / arpEvery);
      const deg = chord + [0, 2, 4, 7, 4, 2, 4, 7][k % 8];
      const oct = th.arpOctave + (lvl >= 4 && k % 2 ? 1 : 0);
      this.tone(midi(this.note(th, deg, oct)), t, sixteenth * 0.9, { ...M, type: th.arp, vol: 0.035, filter: 3000, release: sixteenth * 0.9 });
    }

    // lead riff: every other bar from 4:00, every bar from 12:00
    if (lvl >= 2 && th.leadRiff.length && (lvl >= 4 || bar % 2 === 1)) {
      for (const [at, deg, len] of th.leadRiff) {
        if (at !== s) continue;
        this.tone(midi(this.note(th, chord + deg, 1)), t, sixteenth * len, { ...M, type: th.lead, vol: 0.05, attack: 0.01, release: sixteenth * len, filter: 2600 });
      }
    }
  }
}
