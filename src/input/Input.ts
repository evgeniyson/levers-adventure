import type { MoveCmd } from '../game/movement';

const KEYS: Readonly<Record<string, MoveCmd>> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'strafeLeft',
  KeyD: 'strafeRight',
  KeyQ: 'turnLeft',
  ArrowLeft: 'turnLeft',
  KeyE: 'turnRight',
  ArrowRight: 'turnRight',
};

/** Delay before a held button starts repeating, seconds. */
const REPEAT_DELAY = 0.28;
const SWIPE_MIN_PX = 28;
const SWIPE_MAX_MS = 700;

/**
 * Collects movement intents from keyboard, on-screen buttons and swipes.
 * Held inputs repeat while the party is idle, so holding "forward" walks continuously.
 */
export class Input {
  private readonly held: { cmd: MoveCmd; source: string; since: number }[] = [];
  private clock = 0;
  /** Fired for every discrete command (press, repeat, swipe). */
  onCommand: (cmd: MoveCmd) => void = () => {};

  constructor() {
    window.addEventListener('keydown', (e) => {
      const cmd = KEYS[e.code];
      if (!cmd) return;
      e.preventDefault();
      if (e.repeat) return;
      this.press(cmd, `key:${e.code}`);
    });
    window.addEventListener('keyup', (e) => {
      if (KEYS[e.code]) this.release(`key:${e.code}`);
    });
    window.addEventListener('blur', () => this.releaseAll());
  }

  press(cmd: MoveCmd, source: string): void {
    this.release(source);
    this.held.push({ cmd, source, since: this.clock });
    this.onCommand(cmd);
  }

  release(source: string): void {
    const i = this.held.findIndex((h) => h.source === source);
    if (i < 0) return;
    this.held.splice(i, 1);
  }

  releaseAll(): void {
    this.held.length = 0;
  }

  /** Is `cmd` the input being held right now (the one that repeats)? */
  isHeld(cmd: MoveCmd): boolean {
    return this.held[this.held.length - 1]?.cmd === cmd;
  }

  /** Advance the clock; repeats the most recent held input when `idle`. */
  update(dt: number, idle: boolean): void {
    this.clock += dt;
    const top = this.held[this.held.length - 1];
    if (top && idle && this.clock - top.since >= REPEAT_DELAY) this.onCommand(top.cmd);
  }

  /** Turn swipes on `el` into commands: left/right turn, up/down walk. */
  attachSwipes(el: HTMLElement, onTap?: (x: number, y: number) => void): void {
    let start: { id: number; x: number; y: number; t: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button, .no-swipe')) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    });
    const end = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const dt = performance.now() - start.t;
      start = null;
      if (dt > SWIPE_MAX_MS) return;
      if (Math.hypot(dx, dy) < SWIPE_MIN_PX) {
        onTap?.(e.clientX, e.clientY);
        return;
      }
      if (Math.abs(dx) > Math.abs(dy)) this.onCommand(dx > 0 ? 'turnRight' : 'turnLeft');
      else this.onCommand(dy < 0 ? 'forward' : 'back');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => (start = null));
  }
}
