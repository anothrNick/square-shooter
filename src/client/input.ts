import type { Vec } from '../shared/math';
import type { InputState } from '../shared/types';

/** A floating thumbstick: where the thumb landed (origin) and where it is now. */
export interface Stick {
  id: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
  /** when the thumb landed and how far it ever moved (to tell a tap from a drag) */
  t0: number;
  maxMove: number;
}

/** A right-thumb touch this short and still counts as a tap (dodge roll). */
const TAP_MS = 220;
const TAP_PX = 14;

/** Stick radius in screen px; dragging past SPRINT_AT × radius sprints. */
export const STICK_R = 56;
const SPRINT_AT = 1.25;
/** the stick's origin follows your thumb if you drag this far (so you never run out of stick) */
const FOLLOW_AT = 1.6;
const AIM_REACH = 260;

/**
 * Collects keyboard/mouse or touch state and turns it into an InputState each tick.
 *
 * Touch is a twin-stick: the left half of the screen is a floating move stick (push past the ring
 * to sprint), the right half a floating aim stick. Weapons always auto-fire on touch, and when the
 * aim stick isn't held the squad auto-aims at the nearest enemy it can see (see `autoTarget`).
 */
export class LocalInput {
  private keys = new Set<string>();
  private pressed = new Set<string>(); // keys that went down since the last sample
  mouseScreen = { x: 0, y: 0 };
  mouseDown = false;

  /** let go of every key and button (e.g. when the chat box opens) */
  release() {
    this.keys.clear();
    this.pressed.clear();
    this.mouseDown = false;
    this.dodgeQueued = false;
  }

  /** switches on at the first touch, off again if a real mouse moves */
  touchMode = false;
  left: Stick | null = null;
  right: Stick | null = null;
  /** screen rect of the on-screen pause button (main sets it each frame) */
  pauseRect = { x: -1, y: -1, w: 0, h: 0 };
  private pauseTapped = false;
  private dodgeQueued = false;
  private aimDir: Vec = { x: 1, y: 0 };
  /**
   * 'manual': twin-stick on touch, mouse aim on desktop.
   * 'auto': one-handed: on touch any thumb anywhere is the move stick (tap to roll); the squad
   * aims for you (nearest visible enemy, else the way you're moving). Desktop ignores the mouse.
   */
  aimMode: 'manual' | 'auto' = 'manual';

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      // typing (chat, a room code) never drives the game
      if (typing(e)) return;
      // (Alt is swallowed so it doesn't pop open browser menus; it doubles as the dodge key)
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'AltLeft', 'AltRight'].includes(e.code)) e.preventDefault();
      if (!e.repeat && (e.code === 'Space' || e.code === 'AltLeft' || e.code === 'AltRight')) this.dodgeQueued = true;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Releasing keys while the window is unfocused never fires keyup; avoid stuck movement.
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = false;
      this.left = this.right = null;
    });
    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mouseScreen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (e.movementX || e.movementY) this.touchMode = false;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.dodgeQueued = true; // right click: dodge roll
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // --- touch ---
    const opts = { passive: false } as const;
    canvas.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault(); // no scrolling, zooming or emulated mouse events
        this.touchMode = true;
        for (const t of Array.from(e.changedTouches)) {
          const x = t.clientX;
          const y = t.clientY;
          const p = this.pauseRect;
          if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) {
            this.pauseTapped = true;
            continue;
          }
          const stick = { id: t.identifier, ox: x, oy: y, x, y, t0: performance.now(), maxMove: 0 };
          if (this.aimMode === 'auto') {
            if (!this.left) this.left = stick; // one stick, wherever your thumb lands
          } else if (x < window.innerWidth / 2 && !this.left) this.left = stick;
          else if (!this.right) this.right = stick;
        }
      },
      opts,
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          for (const s of [this.left, this.right]) {
            if (!s || s.id !== t.identifier) continue;
            s.x = t.clientX;
            s.y = t.clientY;
            const dx = s.x - s.ox;
            const dy = s.y - s.oy;
            const d = Math.hypot(dx, dy);
            s.maxMove = Math.max(s.maxMove, d);
            const max = STICK_R * FOLLOW_AT;
            if (d > max) {
              s.ox += (dx / d) * (d - max);
              s.oy += (dy / d) * (d - max);
            }
          }
        }
      },
      opts,
    );
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (this.left?.id === t.identifier) {
          // one-handed mode: a quick tap (no drag) on the move stick is the dodge roll
          if (this.aimMode === 'auto' && performance.now() - this.left.t0 < TAP_MS && this.left.maxMove < TAP_PX) this.dodgeQueued = true;
          this.left = null;
        }
        if (this.right?.id === t.identifier) {
          // a quick tap with the right thumb (no drag) is a dodge roll
          if (performance.now() - this.right.t0 < TAP_MS && this.right.maxMove < TAP_PX) this.dodgeQueued = true;
          this.right = null;
        }
      }
    };
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);
  }

  /** True once per key press (edge-triggered). */
  consumePress(code: string): boolean {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  /** True once after the on-screen pause button was tapped. */
  consumePauseTap(): boolean {
    const had = this.pauseTapped;
    this.pauseTapped = false;
    return had;
  }

  /** How far (0..∞, 1 = the ring) and which way a stick is pushed. */
  static stickVector(s: Stick): { x: number; y: number; amount: number } {
    const dx = s.x - s.ox;
    const dy = s.y - s.oy;
    const d = Math.hypot(dx, dy);
    return d > 0 ? { x: dx / d, y: dy / d, amount: d / STICK_R } : { x: 0, y: 0, amount: 0 };
  }

  /**
   * @param camera   top-left of the view in world px
   * @param zoom     screen px per world px
   * @param autoFire keyboard/mouse auto-fire setting (touch always auto-fires)
   * @param from     your gun pivot in world px (touch aims relative to it)
   * @param autoTarget where to aim when not aiming by hand (nearest visible enemy)
   */
  sample(camera: Vec, zoom: number, autoFire: boolean, from: Vec, autoTarget: Vec | null): InputState {
    const auto = this.aimMode === 'auto';
    /** auto aim: the target, else keep facing the way you last moved */
    const autoAim = (mx: number, my: number): Vec => {
      if (autoTarget) {
        const dx = autoTarget.x - from.x;
        const dy = autoTarget.y - from.y;
        const d = Math.hypot(dx, dy) || 1;
        this.aimDir = { x: dx / d, y: dy / d };
        return autoTarget;
      }
      const ml = Math.hypot(mx, my);
      if (ml > 0.2) this.aimDir = { x: mx / ml, y: my / ml };
      return { x: from.x + this.aimDir.x * AIM_REACH, y: from.y + this.aimDir.y * AIM_REACH };
    };
    if (this.touchMode) {
      let moveX = 0;
      let moveY = 0;
      let sprint = false;
      if (this.left) {
        const v = LocalInput.stickVector(this.left);
        if (v.amount > 0.15) {
          const a = Math.min(1, v.amount);
          moveX = v.x * a;
          moveY = v.y * a;
          sprint = v.amount > SPRINT_AT;
        }
      }
      let aim: Vec;
      const r = this.right && !auto ? LocalInput.stickVector(this.right) : null;
      if (auto) aim = autoAim(moveX, moveY);
      else if (r && r.amount > 0.18) {
        this.aimDir = { x: r.x, y: r.y };
        aim = { x: from.x + r.x * AIM_REACH, y: from.y + r.y * AIM_REACH };
      } else if (autoTarget) {
        const dx = autoTarget.x - from.x;
        const dy = autoTarget.y - from.y;
        const d = Math.hypot(dx, dy) || 1;
        this.aimDir = { x: dx / d, y: dy / d };
        aim = autoTarget;
      } else aim = { x: from.x + this.aimDir.x * AIM_REACH, y: from.y + this.aimDir.y * AIM_REACH };
      return { moveX, moveY, aimX: aim.x, aimY: aim.y, fire: true, reload: false, sprint, dodge: this.takeDodge() };
    }
    const k = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    const moveX = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
    const moveY = (k('KeyS', 'ArrowDown') ? 1 : 0) - (k('KeyW', 'ArrowUp') ? 1 : 0);
    const aim = auto ? autoAim(moveX, moveY) : { x: this.mouseScreen.x / zoom + camera.x, y: this.mouseScreen.y / zoom + camera.y };
    return {
      moveX,
      moveY,
      aimX: aim.x,
      aimY: aim.y,
      fire: autoFire || this.mouseDown,
      reload: this.consumePress('KeyR'),
      sprint: k('ShiftLeft', 'ShiftRight'),
      dodge: this.takeDodge(),
    };
  }

  /** A dodge press is delivered to exactly one sim tick (main also calls this to drop presses made in menus). */
  takeDodge(): boolean {
    const d = this.dodgeQueued;
    this.dodgeQueued = false;
    return d;
  }

  endFrame() {
    this.pressed.clear();
  }
}

/** a key press aimed at a text box */
export function typing(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}
