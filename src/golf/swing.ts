import type { SwingInput } from './game';

/**
 * The swing, read off a mouse or finger drag: pull DOWN to take the club back (how far sets the
 * power, past the full mark is an overswing), then push UP through the start point to strike.
 * The time from the top to impact is the tempo; drifting sideways on the way down curves the shot.
 */
export class SwingTracker {
  state: 'idle' | 'back' | 'down' = 'idle';
  private x0 = 0;
  private y0 = 0;
  /** backswing amount now (0..1.15) and at its furthest */
  b = 0;
  peak = 0;
  private tDown = 0;
  private dxs: number[] = [];
  private dx = 0;
  /**
   * The drag so far, for drawing: `x` sideways in units of a full error (±1 is a big slice/hook),
   * `y` how far back (1 = a full swing), `down` once the downswing has started. Kept after the
   * swing until the next one starts, so you can see what happened.
   */
  trail: { x: number; y: number; down: boolean }[] = [];
  /** the last finished swing */
  last: SwingInput | null = null;
  /** when it finished (ms) */
  lastAt = 0;

  /** `scale`: pixels of drag for a full backswing */
  constructor(public scale = 220) {}

  start(x: number, y: number) {
    this.state = 'back';
    this.x0 = x;
    this.y0 = y;
    this.b = 0;
    this.peak = 0;
    this.dxs = [];
    this.dx = 0;
    this.trail = [{ x: 0, y: 0, down: false }];
    this.last = null;
  }

  cancel() {
    this.state = 'idle';
    this.b = 0;
  }

  /** Returns the swing once it reaches the ball, otherwise null. */
  move(x: number, y: number, now: number): SwingInput | null {
    if (this.state === 'idle') return null;
    const dy = (y - this.y0) / this.scale;
    const dx = x - this.x0;
    this.trail.push({ x: dx / (this.scale * 0.22), y: dy, down: this.state === 'down' });
    if (this.trail.length > 400) this.trail.splice(1, 1);
    if (this.state === 'back') {
      this.b = Math.min(1.15, Math.max(0, dy));
      this.peak = Math.max(this.peak, this.b);
      // turned around at the top: the downswing starts
      if (this.peak > 0.06 && this.b < this.peak - 0.05) {
        this.state = 'down';
        this.tDown = now;
        this.dxs = [];
      }
    } else {
      this.b = Math.min(1.15, Math.max(-0.3, dy));
      this.dxs.push(dx);
      if (dy <= 0) {
        const meanDx = this.dxs.reduce((a, v) => a + v, 0) / this.dxs.length;
        const err = (meanDx * 0.6 + dx * 0.4) / (this.scale * 0.22);
        const out: SwingInput = { peak: this.peak, tempo: (now - this.tDown) / 1000, err };
        this.last = out;
        this.lastAt = now;
        this.state = 'idle';
        this.b = 0;
        return out;
      }
    }
    this.dx = dx;
    return null;
  }

  /** sideways drift so far (for the on-screen guide), in units of a full error */
  get drift() {
    return this.dx / (this.scale * 0.22);
  }
}
