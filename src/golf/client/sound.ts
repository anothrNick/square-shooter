import type { Club } from '../ball';

/** Golf sounds, synthesised: the strike (wood, iron, putter), the cup, a splash, a tree, birds. */
export class GolfSound {
  private ctx: AudioContext | null = null;
  on = true;

  /** (browsers only allow sound after a click or key press) */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      this.ctx = null;
    }
  }

  close() {
    void this.ctx?.close();
    this.ctx = null;
    this.motorOsc = null;
    this.bus = null;
    this.clapBus = null;
    this.clapBufs = null;
  }

  private noise(dur: number, decay = 3) {
    const a = this.ctx!;
    const b = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * dur)), a.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, decay);
    return b;
  }

  hit(c: Club, power: number) {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    const src = a.createBufferSource();
    src.buffer = this.noise(c.putter ? 0.05 : 0.12);
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = c.putter ? 1400 : c.head === 'wood' ? 2400 : 3800;
    f.Q.value = c.putter ? 2 : 1.2;
    const g = a.createGain();
    g.gain.value = c.putter ? 0.35 : 0.6 + power * 0.4;
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
    const o = a.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(c.putter ? 900 : c.head === 'wood' ? 520 : 1250, t);
    o.frequency.exponentialRampToValueAtTime(200, t + 0.08);
    const og = a.createGain();
    og.gain.setValueAtTime(0.25, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og).connect(a.destination);
    o.start(t);
    o.stop(t + 0.12);
  }

  cup() {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    [0, 0.09, 0.16].forEach((dl, i) => {
      const o = a.createOscillator();
      o.type = 'sine';
      o.frequency.value = [420, 330, 280][i];
      const g = a.createGain();
      g.gain.setValueAtTime(0.3, t + dl);
      g.gain.exponentialRampToValueAtTime(0.001, t + dl + 0.12);
      o.connect(g).connect(a.destination);
      o.start(t + dl);
      o.stop(t + dl + 0.15);
    });
  }

  /**
   * (disc golf) The chains: a shimmer of small metal links ringing against each other, a long one
   * when a disc goes in (`full`), a short rattle when it's spat out; `clang` is the disc ringing off
   * the basket's metal band, cage or pole instead.
   */
  chains(full: boolean, clang = false) {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    if (clang) {
      for (const [f, v] of [[620, 0.22], [1490, 0.12], [2310, 0.07]] as const) {
        const o = a.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * (0.97 + Math.random() * 0.06);
        const g = a.createGain();
        g.gain.setValueAtTime(v, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        o.connect(g).connect(a.destination);
        o.start(t);
        o.stop(t + 0.55);
      }
    }
    // the links: lots of short, bright pings scattered over the rattle
    const n = clang ? 4 : full ? 34 : 14;
    const len = clang ? 0.15 : full ? 0.9 : 0.35;
    for (let i = 0; i < n; i++) {
      const at = t + Math.pow(Math.random(), 1.6) * len;
      const o = a.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 2600 + Math.random() * 3800;
      const g = a.createGain();
      const v = (0.05 + Math.random() * 0.05) * (1 - (at - t) / (len + 0.2));
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(v, at + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05 + Math.random() * 0.06);
      o.connect(g).connect(a.destination);
      o.start(at);
      o.stop(at + 0.13);
    }
    // and a soft hiss of the chains swinging
    const src = a.createBufferSource();
    src.buffer = this.noise(len + 0.2, 2);
    const f = a.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 5000;
    const g = a.createGain();
    g.gain.value = full ? 0.12 : 0.07;
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  }

  splash() {
    const a = this.ctx;
    if (!a || !this.on) return;
    const src = a.createBufferSource();
    src.buffer = this.noise(0.6, 2);
    const f = a.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = a.createGain();
    g.gain.value = 0.5;
    src.connect(f).connect(g).connect(a.destination);
    src.start();
  }

  thud(soft = false) {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    const o = a.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(soft ? 140 : 220, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.08);
    const g = a.createGain();
    g.gain.setValueAtTime(soft ? 0.12 : 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g).connect(a.destination);
    o.start(t);
    o.stop(t + 0.12);
  }

  /** a practice swing cutting the air */
  whoosh(power: number) {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    const src = a.createBufferSource();
    src.buffer = this.noise(0.35, 1);
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(500, t);
    f.frequency.exponentialRampToValueAtTime(1800 + power * 900, t + 0.12);
    f.frequency.exponentialRampToValueAtTime(400, t + 0.33);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 + power * 0.2, t + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  }

  private clapBufs: AudioBuffer[] | null = null;
  private crowdBuf: AudioBuffer | null = null;
  private bus: GainNode | null = null;
  /** The gallery: a cheer (with applause), applause, or a groan. `vol` 0..1 by distance; `dur`: how long it goes on. */
  crowd(kind: 'cheer' | 'clap' | 'aww', vol: number, dur = 3) {
    const a = this.ctx;
    if (!a || !this.on || vol <= 0) return;
    const t = a.currentTime;
    if (kind === 'clap' || kind === 'cheer') {
      // (a cheer is just a bigger, longer round of applause: no burst of crowd noise before it)
      const big = kind === 'cheer';
      applause(a, this.applauseBus(), (this.clapBufs ??= clapSounds(a)), vol * (big ? 1.1 : 1), big ? dur + 0.5 : dur, Math.round((big ? 34 : 20) + Math.min(1, dur / 4) * 30));
      return;
    }
    if (!this.crowdBuf) {
      const b = a.createBuffer(1, a.sampleRate * 4.5, a.sampleRate);
      const d = b.getChannelData(0);
      let l = 0;
      for (let i = 0; i < d.length; i++) {
        l = l * 0.6 + (Math.random() * 2 - 1) * 0.4;
        d[i] = l;
      }
      this.crowdBuf = b;
    }
    // what's left is the groan ("awww"): a sinking murmur and a few falling voices
    const len = 2.3;
    const src = a.createBufferSource();
    src.buffer = this.crowdBuf;
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.6;
    f.frequency.setValueAtTime(520, t);
    f.frequency.exponentialRampToValueAtTime(230, t + len);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * 0.5, t + 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f).connect(g).connect(this.crowdBus());
    src.start(t);
    src.stop(t + len + 0.1);
    for (let i = 0; i < 4; i++) {
      const o = a.createOscillator();
      o.type = 'triangle';
      const st = t + Math.random() * 0.2;
      const f0 = 260 + Math.random() * 260;
      o.frequency.setValueAtTime(f0, st);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.55, st + 1.4);
      const lp = a.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 850;
      const og = a.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.exponentialRampToValueAtTime(vol * 0.035, st + 0.12);
      og.gain.exponentialRampToValueAtTime(0.0001, st + 1.4);
      o.connect(lp).connect(og).connect(this.crowdBus());
      o.start(st);
      o.stop(st + 1.45);
    }
  }

  private clapBus: AudioNode | null = null;
  /** Applause goes through a warm low-pass first (soft, not sharp), then to the crowd's bus. */
  private applauseBus(): AudioNode {
    if (this.clapBus) return this.clapBus;
    const f = this.ctx!.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1600;
    f.Q.value = 0.4;
    f.connect(this.crowdBus());
    this.clapBus = f;
    return f;
  }

  /** Where the crowd's sounds go: straight out, plus a light outdoor reverb (made once). */
  private crowdBus(): AudioNode {
    if (this.bus) return this.bus;
    const a = this.ctx!;
    const bus = a.createGain();
    // (rounds off the top end: crowds at a distance are soft, not hissy)
    const soft = a.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 3200;
    soft.Q.value = 0.5;
    const wet = a.createGain();
    wet.gain.value = 0.36;
    const verb = a.createConvolver();
    verb.buffer = reverbImpulse(a, 1.4);
    bus.connect(soft);
    soft.connect(a.destination);
    soft.connect(verb).connect(wet).connect(a.destination);
    this.bus = bus;
    return bus;
  }

  /** A booing crowd: a low, wobbling "boooo" from a few voices over crowd noise. `level` 1..5. */
  boo(level: number, vol: number) {
    const a = this.ctx;
    if (!a || !this.on || vol <= 0) return;
    const t = a.currentTime;
    const dur = 1.6 + level * 0.5;
    const src = a.createBufferSource();
    src.buffer = this.noise(dur, 0.6);
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.value = 260;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * (0.22 + level * 0.06), t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.crowdBus());
    src.start(t);
    const voices = 3 + level * 2;
    for (let i = 0; i < voices; i++) {
      const o = a.createOscillator();
      o.type = 'triangle';
      const st = t + Math.random() * 0.4;
      const f0 = 110 + Math.random() * 70;
      o.frequency.setValueAtTime(f0 * 1.15, st);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.85, st + dur * 0.8);
      // a wobble in the voice
      const lfo = a.createOscillator();
      lfo.frequency.value = 4 + Math.random() * 3;
      const lg = a.createGain();
      lg.gain.value = 6;
      lfo.connect(lg).connect(o.frequency);
      const lp = a.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 480;
      const og = a.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.exponentialRampToValueAtTime(vol * 0.045, st + 0.25);
      og.gain.exponentialRampToValueAtTime(0.0001, st + dur * 0.9);
      o.connect(lp).connect(og).connect(this.crowdBus());
      o.start(st);
      lfo.start(st);
      o.stop(st + dur);
      lfo.stop(st + dur);
    }
  }

  /** something thrown landing: a cup, a can (clank), a tomato (splat) */
  junk(kind: number, vol: number) {
    const a = this.ctx;
    if (!a || !this.on || vol <= 0) return;
    const t = a.currentTime;
    const src = a.createBufferSource();
    src.buffer = this.noise(kind === 3 ? 0.18 : 0.06, kind === 3 ? 1.5 : 4);
    const f = a.createBiquadFilter();
    f.type = kind === 1 ? 'bandpass' : 'lowpass';
    f.frequency.value = kind === 1 ? 3200 : kind === 3 ? 600 : 1400;
    const g = a.createGain();
    g.gain.value = vol * (kind === 3 ? 0.5 : 0.3);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  }

  private motorOsc: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  /** The cart's electric motor: a soft whine that rises with speed (0 to quiet it). */
  motor(speed: number) {
    const a = this.ctx;
    if (!a) return;
    const want = this.on && speed > 0.2 ? Math.min(0.03, 0.008 + speed * 0.0022) : 0;
    if (!this.motorOsc) {
      if (want === 0) return;
      const o = a.createOscillator();
      o.type = 'triangle';
      const f = a.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 400;
      const g = a.createGain();
      g.gain.value = 0;
      o.connect(f).connect(g).connect(a.destination);
      o.start();
      [this.motorOsc, this.motorFilter, this.motorGain] = [o, f, g];
    }
    const t = a.currentTime;
    this.motorOsc.frequency.setTargetAtTime(55 + speed * 8, t, 0.1);
    this.motorFilter!.frequency.setTargetAtTime(260 + speed * 22, t, 0.1);
    this.motorGain!.gain.setTargetAtTime(want, t, 0.12);
  }

  /** beep beep */
  horn() {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    for (const [st, len] of [
      [0, 0.14],
      [0.2, 0.22],
    ]) {
      for (const f0 of [415, 523]) {
        const o = a.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f0;
        const lp = a.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1100;
        const g = a.createGain();
        g.gain.setValueAtTime(0.0001, t + st);
        g.gain.exponentialRampToValueAtTime(0.06, t + st + 0.015);
        g.gain.setValueAtTime(0.06, t + st + len - 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, t + st + len);
        o.connect(lp).connect(g).connect(a.destination);
        o.start(t + st);
        o.stop(t + st + len + 0.02);
      }
    }
  }

  /** a chirp now and then while you walk the course */
  bird() {
    const a = this.ctx;
    if (!a || !this.on) return;
    const t = a.currentTime;
    const base = 2200 + Math.random() * 1600;
    for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) {
      const o = a.createOscillator();
      o.type = 'sine';
      const s = t + i * 0.11;
      o.frequency.setValueAtTime(base, s);
      o.frequency.exponentialRampToValueAtTime(base * 1.35, s + 0.06);
      const g = a.createGain();
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.04, s + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.08);
      o.connect(g).connect(a.destination);
      o.start(s);
      o.stop(s + 0.1);
    }
  }
}

// --- applause ------------------------------------------------------------------------------

/**
 * A handful of single claps: a sharp crack of noise shaped by a resonance (each pair of hands
 * rings at its own pitch) over a short low "thump" from cupped palms. Made once, in plain JS.
 */
export function clapSounds(a: BaseAudioContext): AudioBuffer[] {
  const out: AudioBuffer[] = [];
  const sr = a.sampleRate;
  for (let v = 0; v < 10; v++) {
    const len = Math.floor(sr * 0.07);
    const buf = a.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    // band-pass (RBJ biquad) at this clap's ring, and a one-pole low-pass for the thump
    // (warm: lower rings, less hiss)
    const f0 = 480 + Math.random() * 600;
    const q = 0.7 + Math.random() * 0.6;
    const w = (2 * Math.PI * f0) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const b0 = alpha;
    const a0 = 1 + alpha;
    const a1 = -2 * Math.cos(w);
    const a2 = 1 - alpha;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    let lp = 0;
    const tau = 0.011 + Math.random() * 0.008; // how quickly the clap dies away
    const thump = 0.6 + Math.random() * 0.4;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // (a soft onset: no hard crack at the start)
      const env = t < 0.003 ? (t / 0.003) ** 2 : Math.exp(-(t - 0.003) / tau);
      const x = (Math.random() * 2 - 1) * env;
      const y = (b0 * x - b0 * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      lp += (x - lp) * 0.08;
      const sample = y * 1.8 + lp * thump * Math.exp(-t / 0.016) * 3;
      d[i] = sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    for (let i = 0; i < len; i++) d[i] /= peak || 1;
    out.push(buf);
  }
  return out;
}

/**
 * A crowd applauding: `clappers` people, each clapping at their own steady rate with a little
 * human wobble, joining in over the first moments and dropping out one by one toward the end
 * (so it swells and tails off), spread left to right.
 */
export function applause(a: BaseAudioContext, out: AudioNode, claps: AudioBuffer[], vol: number, dur: number, clappers: number) {
  const t0 = a.currentTime;
  // more people: each one quieter (the sum stays about as loud)
  const each = (vol * 1.0) / Math.sqrt(clappers);
  for (let c = 0; c < clappers; c++) {
    const rate = 3.4 + Math.random() * 2.8;
    const start = t0 + Math.random() * 0.3 + (Math.random() < 0.25 ? Math.random() * 0.5 : 0);
    const end = t0 + dur * (0.5 + Math.random() * 0.5);
    if (end <= start) continue;
    const g = a.createGain();
    const level = each * (0.5 + Math.random() * 0.7);
    // a little louder at first, easing off before they stop
    g.gain.setValueAtTime(level, start);
    g.gain.linearRampToValueAtTime(level * 0.55, end);
    let node: AudioNode = g;
    if (typeof a.createStereoPanner === 'function') {
      const p = a.createStereoPanner();
      p.pan.value = Math.random() * 1.7 - 0.85;
      g.connect(p);
      node = p;
    }
    node.connect(out);
    // their hands, and a slightly different pitch each clap
    const hands = claps[Math.floor(Math.random() * claps.length)];
    // (played a little slow: duller hands)
    const pitch = 0.72 + Math.random() * 0.2;
    for (let t = start; t < end; t += (1 / rate) * (0.9 + Math.random() * 0.2)) {
      const s = a.createBufferSource();
      s.buffer = Math.random() < 0.8 ? hands : claps[Math.floor(Math.random() * claps.length)];
      s.playbackRate.value = pitch * (0.96 + Math.random() * 0.08);
      s.connect(g);
      s.start(t);
    }
  }
}

/** A short, airy reverb tail (an open space with a few things to bounce off), made once. */
function reverbImpulse(a: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = a.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = a.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // a few early reflections, then a soft decaying wash
      const early = t > 0.012 && t < 0.07 && Math.random() < 0.004 ? (Math.random() * 2 - 1) * 0.6 : 0;
      d[i] = early + (Math.random() * 2 - 1) * Math.exp(-t / 0.32) * (t < 0.01 ? t / 0.01 : 1) * 0.35;
    }
  }
  return buf;
}
