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
