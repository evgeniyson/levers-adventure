import type { MoveCmd } from '../game/movement';
import type { Input } from '../input/Input';

/** Pixel-style arrow glyphs on a 16x16 grid. */
const ICONS: Record<MoveCmd, string> = {
  forward: 'M8 2 L14 8 L10 8 L10 14 L6 14 L6 8 L2 8 Z',
  back: 'M8 14 L14 8 L10 8 L10 2 L6 2 L6 8 L2 8 Z',
  strafeLeft: 'M2 8 L8 2 L8 6 L14 6 L14 10 L8 10 L8 14 Z',
  strafeRight: 'M14 8 L8 2 L8 6 L2 6 L2 10 L8 10 L8 14 Z',
  turnLeft: 'M3 7 L7 3 L7 5 L11 5 Q14 5 14 8 L14 14 L10 14 L10 9 L7 9 L7 11 Z',
  turnRight: 'M13 7 L9 3 L9 5 L5 5 Q2 5 2 8 L2 14 L6 14 L6 9 L9 9 L9 11 Z',
};

const LABELS: Record<MoveCmd, string> = {
  forward: 'Вперёд',
  back: 'Назад',
  strafeLeft: 'Шаг влево',
  strafeRight: 'Шаг вправо',
  turnLeft: 'Повернуть налево',
  turnRight: 'Повернуть направо',
};

const LAYOUT: MoveCmd[] = ['turnLeft', 'forward', 'turnRight', 'strafeLeft', 'back', 'strafeRight'];

/** On-screen movement pad (bottom-left of the 3D view). */
export function createDpad(host: HTMLElement, input: Input): HTMLElement {
  const pad = document.createElement('div');
  pad.className = 'dpad';
  for (const cmd of LAYOUT) {
    const b = document.createElement('button');
    b.className = `dpad-btn dpad-${cmd}`;
    b.type = 'button';
    b.setAttribute('aria-label', LABELS[cmd]);
    b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[cmd]}"/></svg>`;
    const source = `pad:${cmd}`;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      b.classList.add('is-down');
      input.press(cmd, source);
    });
    const up = () => {
      b.classList.remove('is-down');
      input.release(source);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    pad.appendChild(b);
  }
  host.appendChild(pad);
  return pad;
}
