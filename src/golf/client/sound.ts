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

  private clapBuf: AudioBuffer | null = null;
  private crowdBuf: AudioBuffer | null = null;
  /** The gallery: a cheer (with applause), applause, or a groan. `vol` 0..1 by distance. */
  crowd(kind: 'cheer' | 'clap' | 'aww', vol: number) {
    const a = this.ctx;
    if (!a || !this.on || vol <= 0) return;
    const t = a.currentTime;
    if (kind === 'clap') {
      this.clapBuf ??= this.noise(0.035);
      for (let i = 0; i < 170; i++) {
        const st = t + Math.pow(Math.random(), 1.5) * 2.6;
        const src = a.createBufferSource();
        src.buffer = this.clapBuf;
        const f = a.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 1100 + Math.random() * 1900;
        f.Q.value = 0.9;
        const g = a.createGain();
        g.gain.value = vol * (0.18 + Math.random() * 0.16);
        src.connect(f).connect(g).connect(a.destination);
        src.start(st);
      }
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
    const dur = kind === 'cheer' ? 3.6 : 2.3;
    const src = a.createBufferSource();
    src.buffer = this.crowdBuf;
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.6;
    f.frequency.setValueAtTime(kind === 'cheer' ? 750 : 520, t);
    if (kind === 'aww') f.frequency.exponentialRampToValueAtTime(230, t + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * (kind === 'cheer' ? 1.1 : 0.7), t + 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
    src.stop(t + dur + 0.1);
    // a few voices on top
    const voices = kind === 'cheer' ? 7 : 4;
    for (let i = 0; i < voices; i++) {
      const o = a.createOscillator();
      o.type = 'sawtooth';
      const st = t + Math.random() * (kind === 'cheer' ? 0.9 : 0.2);
      const f0 = (kind === 'cheer' ? 320 : 260) + Math.random() * 260;
      o.frequency.setValueAtTime(f0, st);
      if (kind === 'cheer') {
        o.frequency.linearRampToValueAtTime(f0 * 1.45, st + 0.35);
        o.frequency.linearRampToValueAtTime(f0 * 1.1, st + 1);
      } else o.frequency.exponentialRampToValueAtTime(f0 * 0.55, st + 1.4);
      const lp = a.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1300;
      const og = a.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.exponentialRampToValueAtTime(vol * 0.045, st + 0.12);
      og.gain.exponentialRampToValueAtTime(0.0001, st + 1.4);
      o.connect(lp).connect(og).connect(a.destination);
      o.start(st);
      o.stop(st + 1.45);
    }
    if (kind === 'cheer') this.crowd('clap', vol * 0.8);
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
    g.gain.exponentialRampToValueAtTime(vol * (0.35 + level * 0.1), t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
    const voices = 3 + level * 2;
    for (let i = 0; i < voices; i++) {
      const o = a.createOscillator();
      o.type = 'sawtooth';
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
      lp.frequency.value = 700;
      const og = a.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.exponentialRampToValueAtTime(vol * 0.05, st + 0.25);
      og.gain.exponentialRampToValueAtTime(0.0001, st + dur * 0.9);
      o.connect(lp).connect(og).connect(a.destination);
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
