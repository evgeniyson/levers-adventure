import { BoxGeometry, Mesh, MeshBasicMaterial, type PerspectiveCamera, Vector3 } from 'three';
import { type Dir, dirDx, dirDy } from '../core/grid';
import type { Game } from '../game/Game';
import { type Element, item } from '../game/items';
import { CELL } from '../game/PartyMover';
import type { WorldEvent } from '../game/World';
import { cellPoint } from '../render/Particles';
import { SPELL_FX, SPELL_PALETTE } from '../render/spellFx';

/** A cell (x, y), optionally with a height (m). */
type CellSpec = readonly [number, number] | readonly [number, number, number];

/** A test spell: from and to as cells (or exact points), on the lab's own clock. */
export interface TestShot {
  from: CellSpec | Vector3;
  to: CellSpec | Vector3;
  element?: Element;
  /** A colour instead of the element's (the demo pink). */
  color?: number;
  /** Seconds; by default as the game times a shot over that many cells. */
  flight?: number;
  lift?: number;
  miss?: boolean;
  /** Sparks at the end, as a landed blow would make (default: unless it misses). */
  burst?: boolean;
}

export interface Orbit {
  /** Degrees around the point (0: from the party's side, looking ahead), and above it. */
  yaw: number;
  pitch: number;
  /** Metres from the point. */
  dist: number;
  /** The point (default: the newest spell's head, as it was when the orbit began). */
  at?: Vector3;
  /** Degrees per second the camera keeps turning. */
  spin?: number;
}

const HAND_Y = 1.25;
const BODY_Y = 0.95;

/**
 * Dev tools for the spell effects (?debug&vfx, with ?vfx=lab for the test floor): test shots on
 * their own clock, a freeze at any phase of a flight while the game goes on, an orbiting camera,
 * real casts through the game's own path, and frames driven at a fixed step. In the console as
 * window.__vfx; a few buttons on screen do the same.
 */
export class VfxLab {
  private readonly markers = new Map<number, Mesh>();
  private spinYaw = 0;

  constructor(private readonly game: Game, host: HTMLElement) {
    this.panel(host);
  }

  private get parts() {
    return this.game.devParts();
  }

  private point(c: CellSpec | Vector3, h: number): Vector3 {
    return c instanceof Vector3 ? c.clone() : cellPoint(c[0], c[1], c[2] ?? h);
  }

  /** Fire a test spell; returns its flight time. */
  fire(o: TestShot): number {
    const p = this.parts;
    const from = this.point(o.from, HAND_Y);
    const to = this.point(o.to, BODY_Y);
    const cells = Math.abs(Math.floor(to.x / CELL) - Math.floor(from.x / CELL)) + Math.abs(Math.floor(to.z / CELL) - Math.floor(from.z / CELL));
    const flight = o.flight ?? 0.06 + 0.045 * cells;
    const element = o.element ?? 'arcane';
    const burst = o.burst ?? !o.miss;
    p.particles.shoot('spell', from, to, flight, element, null, {
      test: true,
      color: o.color,
      lift: o.lift ?? 0,
      miss: o.miss,
      home: { x: Math.floor(from.x / CELL), y: Math.floor(from.z / CELL) },
      onEnd: burst ? (at) => p.particles.hit(at, 6, 'skeleton', element) : undefined,
    });
    return flight;
  }

  /**
   * A cast through the game's own path (the hand as posed next frame, the back-row arc, landing
   * on the body, the burst from the hit event), without touching the world: no mana, no damage.
   */
  cast(hero: number, hand: 0 | 1, target: string, o: { miss?: boolean; amount?: number; element?: Element | null } = {}): number {
    const p = this.parts;
    const m = p.world.monsters.get(target);
    if (!m) throw new Error(`no monster ${target}`);
    const pos = p.mover.pos;
    const flight = 0.06 + 0.045 * (Math.abs(m.x - pos.x) + Math.abs(m.y - pos.y));
    const id = p.world.party.heroes[hero].hands[hand];
    const element = o.element !== undefined ? o.element : id ? (item(id).element ?? null) : null;
    const events: WorldEvent[] = [
      { type: 'shot', hero, hand, item: id, kind: 'spell', element, from: { x: pos.x, y: pos.y }, to: { x: m.x, y: m.y }, flight, target },
      { type: 'monsterHit', id: target, amount: o.miss ? 0 : (o.amount ?? 5), element, delay: flight },
    ];
    p.partyView.attack(hero);
    p.handle(events);
    return flight;
  }

  /** Put item `id` (or nothing) in a hero's hand; the other hand is emptied for a two-handed one. */
  equip(hero: number, hand: 0 | 1, id: string | null): void {
    const h = this.parts.world.party.heroes[hero];
    h.hands[hand] = id;
    if (id && item(id).twoHanded) h.hands[hand === 0 ? 1 : 0] = null;
    h.ready[hand] = 0;
  }

  /** Move a monster (its model walks there). */
  place(id: string, x: number, y: number): void {
    const m = this.parts.world.monsters.get(id);
    if (!m) throw new Error(`no monster ${id}`);
    m.x = x;
    m.y = y;
    m.moves++;
  }

  /** Keep every monster from acting (so time spent on tests does not start a fight). */
  hold(): void {
    for (const m of this.parts.world.monsters.values()) m.readyAt = 1e9;
  }

  /** The cell `n` ahead of the party (and `side` to its right). */
  ahead(n: number, side = 0): [number, number] {
    const pos = this.parts.mover.pos;
    const right = ((pos.dir + 1) % 4) as Dir;
    return [pos.x + dirDx(pos.dir) * n + dirDx(right) * side, pos.y + dirDy(pos.dir) * n + dirDy(right) * side];
  }

  /** A point `n` cells ahead, `side` metres to the right, `h` up. */
  at(n: number, side: number, h: number): Vector3 {
    const pos = this.parts.mover.pos;
    const right = ((pos.dir + 1) % 4) as Dir;
    const c = cellPoint(pos.x, pos.y, h);
    return c.set(c.x + dirDx(pos.dir) * n * CELL + dirDx(right) * side, h, c.z + dirDy(pos.dir) * n * CELL + dirDy(right) * side);
  }

  /** Opposing streams: turquoise coming in high on the left, pink going out low. */
  opposing(): number[] {
    return [
      this.fire({ from: this.at(7, -0.45, 1.6), to: this.at(0.2, -0.55, 1.45), element: 'frost', flight: 0.42, burst: false }),
      this.fire({ from: this.at(0.3, 0.35, 0.9), to: this.at(6.5, 0.3, 0.75), color: SPELL_FX.pink, flight: 0.4 }),
    ];
  }

  /** Every element at once, fanned out down the corridor. */
  multi(): number[] {
    const els = Object.keys(SPELL_PALETTE) as Element[];
    return els.map((el, i) => this.fire({ from: this.at(0.3, -0.5 + i * 0.2, 1.0 + (i % 3) * 0.2), to: this.at(3 + i, 0.4 - i * 0.16, 0.9), element: el }));
  }

  /** A yellow stream skimming the right-hand wall for `n` cells (keep it clear of door frames). */
  wall(n = 8): number {
    return this.fire({ from: this.at(0.3, 0.7, 1.2), to: this.at(n, 0.72, 1.1), element: 'shock' });
  }

  /** Stop the test effects `u` of the way through the newest test flight (null: let them run). */
  freeze(u: number | null): void {
    this.parts.particles.freezeTest(u);
  }

  /** Orbit the camera (null: back to the rig behind the party). */
  orbit(o: Orbit | null): void {
    if (!o) {
      this.game.devCamera = null;
      return;
    }
    const p = this.parts;
    const flying = p.particles.spellsInFlight();
    const at = o.at?.clone() ?? (flying.length ? flying[flying.length - 1].head : cellPoint(p.mover.pos.x, p.mover.pos.y, 1));
    const face = -p.mover.pos.dir * (Math.PI / 2);
    this.spinYaw = 0;
    let last = performance.now();
    this.game.devCamera = (cam: PerspectiveCamera) => {
      const now = performance.now();
      this.spinYaw += ((o.spin ?? 0) * (now - last)) / 1000;
      last = now;
      const yaw = face + ((o.yaw + this.spinYaw) * Math.PI) / 180;
      const pitch = (o.pitch * Math.PI) / 180;
      cam.position.set(at.x + Math.sin(yaw) * Math.cos(pitch) * o.dist, at.y + Math.sin(pitch) * o.dist, at.z + Math.cos(yaw) * Math.cos(pitch) * o.dist);
      cam.lookAt(at);
    };
  }

  /** Hold the game loop and drive it by hand. */
  pause(on: boolean): void {
    this.game.devPause(on);
  }

  step(frames: number, dt: number): void {
    for (let i = 0; i < frames; i++) this.game.devStep(dt);
  }

  /** Where hero `hero`'s spell would leave from now (staff tip or hand). */
  socket(hero: number, hand: 0 | 1): Vector3 | null {
    return this.parts.partyView.castPoint(hero, hand);
  }

  /**
   * A small box drawn over everything at `p`, one per colour (magenta: the socket, cyan: where
   * the path starts); null removes them all. The frame is drawn again to show it.
   */
  mark(p: Vector3 | null, color = 0xff00ff, size = 0.06): void {
    const view = this.parts.view;
    if (!p) {
      for (const m of this.markers.values()) m.removeFromParent();
    } else {
      let m = this.markers.get(color);
      if (!m) {
        m = new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial({ color, depthTest: false }));
        m.renderOrder = 10;
        this.markers.set(color, m);
      }
      m.position.copy(p);
      view.scene.add(m);
    }
    view.render();
  }

  private panel(host: HTMLElement): void {
    const box = document.createElement('div');
    box.className = 'vfx-lab no-swipe';
    box.style.cssText =
      'position:absolute;left:4px;top:22px;z-index:30;display:flex;flex-wrap:wrap;gap:3px;max-width:46%;font:10px monospace;';
    const button = (label: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'padding:2px 5px;background:#221a2e;color:#e8d8ff;border:1px solid #6a4a9a;font:inherit;';
      b.addEventListener('click', run);
      box.appendChild(b);
    };
    let spinning = false;
    button('выстрел', () => this.fire({ from: this.at(0.3, 0.3, 1.2), to: this.ahead(6), element: 'arcane' }));
    button('встречные', () => this.opposing());
    button('цвета', () => this.multi());
    button('у стены', () => this.wall());
    button('стоп ½', () => {
      this.fire({ from: this.at(0.3, 0.3, 1.2), to: this.ahead(6), element: 'frost' });
      this.freeze(0.5);
    });
    button('пуск', () => this.freeze(null));
    button('облёт', () => {
      spinning = !spinning;
      this.orbit(spinning ? { yaw: 70, pitch: 20, dist: 3, spin: 30 } : null);
    });
    host.appendChild(box);
  }
}

export function installVfxLab(game: Game, host: HTMLElement): VfxLab {
  return new VfxLab(game, host);
}
