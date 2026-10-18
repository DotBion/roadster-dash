import type { Controls } from './vehicle';

type TouchKey = 'steerLeft' | 'steerRight' | 'throttle' | 'brake' | 'boost' | 'lift';

export class Input {
  private readonly down = new Set<string>();
  private readonly touch = new Set<TouchKey>();
  private readonly pressed = new Set<string>();

  constructor(touchRoot: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());

    touchRoot.querySelectorAll<HTMLButtonElement>('button[data-key]').forEach((btn) => {
      const key = btn.dataset.key as TouchKey;
      const on = (e: Event) => {
        e.preventDefault();
        this.touch.add(key);
        btn.classList.add('active');
      };
      const off = (e: Event) => {
        e.preventDefault();
        this.touch.delete(key);
        btn.classList.remove('active');
      };
      btn.addEventListener('pointerdown', on);
      btn.addEventListener('pointerup', off);
      btn.addEventListener('pointercancel', off);
      btn.addEventListener('pointerleave', off);
    });

    document.querySelectorAll<HTMLButtonElement>('button[data-tap]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.tap(btn.dataset.tap!);
      });
    });
  }

  /** Queue a one-shot key press, as if the key had just gone down. */
  tap(code: string) {
    this.pressed.add(code);
  }

  /** True once per physical key press. */
  consume(code: string) {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  clearPressed() {
    this.pressed.clear();
  }

  private k(...codes: string[]) {
    return codes.some((c) => this.down.has(c)) ? 1 : 0;
  }

  read(): Controls {
    const fwd = Math.max(this.k('KeyW', 'ArrowUp'), this.touch.has('throttle') ? 1 : 0);
    const back = Math.max(this.k('KeyS', 'ArrowDown'), this.touch.has('brake') ? 1 : 0);
    const left = Math.max(this.k('KeyA', 'ArrowLeft'), this.touch.has('steerLeft') ? 1 : 0);
    const right = Math.max(this.k('KeyD', 'ArrowRight'), this.touch.has('steerRight') ? 1 : 0);
    return {
      throttle: fwd,
      brake: back,
      steer: left - right,
      pitch: fwd - back,
      roll: right - left,
      yaw: this.k('KeyQ') - this.k('KeyE'),
      boost: this.k('ShiftLeft', 'ShiftRight') === 1 || this.touch.has('boost'),
      lift: this.k('Space') === 1 || this.touch.has('lift'),
    };
  }
}
