import type { InputState } from '../shared/types';

/** Collects keyboard/mouse state and turns it into an InputState each tick. */
export class LocalInput {
  private keys = new Set<string>();
  private pressed = new Set<string>(); // keys that went down since the last sample
  mouseScreen = { x: 0, y: 0 };
  mouseDown = false;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Releasing keys while the window is unfocused never fires keyup; avoid stuck movement.
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = false;
    });
    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mouseScreen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseDown = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** True once per key press (edge-triggered). */
  consumePress(code: string): boolean {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  sample(camera: { x: number; y: number }, autoFire: boolean): InputState {
    const k = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    return {
      moveX: (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0),
      moveY: (k('KeyS', 'ArrowDown') ? 1 : 0) - (k('KeyW', 'ArrowUp') ? 1 : 0),
      aimX: this.mouseScreen.x + camera.x,
      aimY: this.mouseScreen.y + camera.y,
      fire: autoFire || this.mouseDown || k('Space'),
      reload: this.consumePress('KeyR'),
      sprint: k('ShiftLeft', 'ShiftRight'),
    };
  }

  endFrame() {
    this.pressed.clear();
  }
}
