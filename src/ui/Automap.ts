import { dirDx, dirDy } from '../core/grid';
import { lineOfSight } from '../game/combat';
import type { NodeKind } from '../game/loot';
import type { PartyPos } from '../game/movement';
import type { StationKind } from '../game/recipes';
import type { SfxId } from '../game/sounds';
import type { World } from '../game/World';
import type { Dungeon } from '../world/Dungeon';
import { BLOCKING_DECOR } from '../world/level';

const REVEAL_RADIUS = 5;

const FLOOR_COLOUR: Record<string, string> = {
  cobble: '#4b4238',
  darkstone: '#3c3936',
  bones: '#54483a',
  dirt: '#4a3a2a',
  cursed: '#3e2c4e',
};

/**
 * Explored-area map: cells the party has seen (within a few cells, line of sight) are drawn
 * with walls, doors, chests, items and the stairs. Opened with the scroll button.
 */
/** Workstations on the map: forge orange, alchemy green, altar violet. */
const STATION_COLOUR: Readonly<Record<StationKind, string>> = { forge: '#ff8a40', alchemy: '#60d060', altar: '#b080ff' };

/** Resources on the map: ore grey, crystals violet, growths green. */
const NODE_COLOUR: Partial<Record<NodeKind, string>> = {
  iron_vein: '#a08070',
  coal_vein: '#606060',
  silver_vein: '#d0d8e0',
  deep_vein: '#5080d0',
  sulfur_vein: '#d8c040',
  crystal: '#a080ff',
  glowcaps: '#40e0d0',
  bones: '#d8cfb4',
  webs: '#c9c7bd',
};

export class Automap {
  private readonly overlay: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly caption: HTMLElement;
  private dungeon: Dungeon | null = null;
  private world: World | null = null;
  private seen = new Uint8Array(0);
  private pos: PartyPos = { x: 0, y: 0, dir: 0 };
  onSound: (id: SfxId, volume?: number) => void = () => {};

  constructor(view: HTMLElement) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-btn no-swipe';
    btn.setAttribute('aria-label', 'Карта');
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 3l4-2 6 2 4-2v12l-4 2-6-2-4 2z M5 2.5v10 M11 4v10" class="stroke"/></svg>';
    btn.addEventListener('click', () => this.open());
    view.appendChild(btn);

    this.overlay = document.createElement('div');
    this.overlay.className = 'automap no-swipe';
    this.overlay.hidden = true;
    this.caption = document.createElement('div');
    this.caption.className = 'automap-caption';
    this.canvas = document.createElement('canvas');
    this.overlay.append(this.caption, this.canvas);
    this.overlay.addEventListener('click', () => this.close());
    view.appendChild(this.overlay);
  }

  setLevel(dungeon: Dungeon, world: World): void {
    this.dungeon = dungeon;
    this.world = world;
    this.seen = new Uint8Array(dungeon.width * dungeon.height);
  }

  private see(x: number, y: number): void {
    const d = this.dungeon!;
    if (d.inBounds(x, y)) this.seen[y * d.width + x] = 1;
  }

  private isOpen(x: number, y: number): boolean {
    const d = this.dungeon!;
    const w = this.world!;
    if (!d.isWalkable(x, y)) return false;
    for (const door of w.doors.values()) if (!door.open && door.def.kind === 'wood' && door.def.x === x && door.def.y === y) return false;
    for (const s of w.secrets.values()) if (!s.open && s.def.x === x && s.def.y === y) return false;
    return true;
  }

  /** Mark what the party can see from here. */
  reveal(pos: PartyPos): void {
    if (!this.dungeon) return;
    this.pos = { ...pos };
    const r = REVEAL_RADIUS;
    for (let y = pos.y - r; y <= pos.y + r; y++) {
      for (let x = pos.x - r; x <= pos.x + r; x++) {
        if (Math.abs(x - pos.x) + Math.abs(y - pos.y) > r + 2) continue;
        if (!lineOfSight((cx, cy) => this.isOpen(cx, cy), pos.x, pos.y, x, y)) continue;
        this.see(x, y);
        // The walls around a seen cell are seen too.
        if (this.isOpen(x, y)) for (let d = 0; d < 4; d++) this.see(x + dirDx(d as 0), y + dirDy(d as 0));
      }
    }
  }

  open(): void {
    if (!this.dungeon || !this.world || !this.overlay.hidden) return;
    this.overlay.hidden = false;
    this.onSound('ui_map');
    this.draw();
  }

  /** Fold the map away (the same parchment rustle, softer). */
  close(): void {
    if (this.overlay.hidden) return;
    this.overlay.hidden = true;
    this.onSound('ui_map', 0.5);
  }

  private draw(): void {
    const d = this.dungeon!;
    const w = this.world!;
    const seen = (x: number, y: number) => d.inBounds(x, y) && this.seen[y * d.width + x] === 1;
    // Frame the explored part (plus a margin), never smaller than a small window around the party.
    let x0 = this.pos.x - 10;
    let x1 = this.pos.x + 10;
    let y0 = this.pos.y - 6;
    let y1 = this.pos.y + 6;
    for (let y = 0; y < d.height; y++) {
      for (let x = 0; x < d.width; x++) {
        if (!seen(x, y)) continue;
        x0 = Math.min(x0, x - 2);
        x1 = Math.max(x1, x + 2);
        y0 = Math.min(y0, y - 2);
        y1 = Math.max(y1, y + 2);
      }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const rect = this.overlay.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cssCell = Math.max(2, Math.min(16, Math.floor(Math.min((rect.width - 16) / bw, (rect.height - 40) / bh))));
    const cell = Math.round(cssCell * dpr);
    this.canvas.width = cell * bw;
    this.canvas.height = cell * bh;
    this.canvas.style.width = `${cssCell * bw}px`;
    this.canvas.style.height = `${cssCell * bh}px`;
    const g = this.canvas.getContext('2d')!;
    g.fillStyle = '#0b0907';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const px = (x: number) => (x - x0) * cell;
    const py = (y: number) => (y - y0) * cell;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!seen(x, y)) continue;
        const c = d.cell(x, y);
        const secretShut = c.secret && [...w.secrets.values()].some((s) => !s.open && s.def.x === x && s.def.y === y);
        g.fillStyle = c.wall || secretShut ? '#9a8664' : (FLOOR_COLOUR[c.floor ?? 'cobble'] ?? '#4b4238');
        g.fillRect(px(x), py(y), cell, cell);
      }
    }
    if (cell >= 6) {
      // Faint grid on the floor.
      g.strokeStyle = 'rgba(0,0,0,0.25)';
      g.lineWidth = 1;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) if (seen(x, y) && !d.cell(x, y).wall) g.strokeRect(px(x) + 0.5, py(y) + 0.5, cell - 1, cell - 1);
      }
    }
    const dot = (x: number, y: number, colour: string, size = 0.5) => {
      if (!seen(x, y)) return;
      const s = Math.max(2, Math.round(cell * size));
      g.fillStyle = colour;
      g.fillRect(px(x) + (cell - s) / 2, py(y) + (cell - s) / 2, s, s);
    };
    for (const door of w.doors.values()) {
      if (door.open) continue;
      dot(door.def.x, door.def.y, door.def.kind === 'gate' ? '#8a8aa0' : door.locked ? '#e0a040' : '#8a5a2a', 0.8);
    }
    // Scenery that blocks the way: dark blocks, so the map shows the real passages.
    for (const dc of w.decor) if (BLOCKING_DECOR.has(dc.kind)) dot(dc.x, dc.y, '#2a241e', 0.7);
    for (const c of w.containers.values()) dot(c.def.x, c.def.y, c.searched ? '#4a3a2a' : '#b07840', 0.55);
    for (const n of w.nodes.values()) if (!n.gathered) dot(n.def.x, n.def.y, NODE_COLOUR[n.def.kind] ?? '#7a9a5a', 0.3);
    for (const s of w.stations.values()) dot(s.def.x, s.def.y, STATION_COLOUR[s.def.kind], 0.8);
    for (const c of w.chests.values()) dot(c.def.x, c.def.y, c.open ? '#6a5a30' : '#f0c040', 0.6);
    for (const it of w.items.values()) dot(it.x, it.y, '#d8d8d8', 0.3);
    if (w.stairs) dot(w.stairs.x, w.stairs.y, '#ff5a30', 0.9);
    // Party arrow.
    const { x, y, dir } = this.pos;
    const cx = px(x) + cell / 2;
    const cy = py(y) + cell / 2;
    const r = Math.max(3, cell * 0.6);
    const ang = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][dir];
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
    g.lineTo(cx + Math.cos(ang + 2.4) * r, cy + Math.sin(ang + 2.4) * r);
    g.lineTo(cx + Math.cos(ang - 2.4) * r, cy + Math.sin(ang - 2.4) * r);
    g.closePath();
    g.fill();
    let explored = 0;
    let open = 0;
    for (let i = 0; i < this.seen.length; i++) {
      const c = d.cell(i % d.width, Math.floor(i / d.width));
      if (c.wall) continue;
      open++;
      explored += this.seen[i];
    }
    const pct = open ? Math.round((100 * explored) / open) : 0;
    this.caption.innerHTML =
      `Карта · исследовано ${pct}% · <i style="color:#f0c040">■</i> сундук · <i style="color:#b07840">■</i> тайник · ` +
      `<i style="color:#ff8a40">■</i> верстак · <i style="color:#e0a040">■</i> запертая дверь · ` +
      `<i style="color:#ff5a30">■</i> лестница вниз · тап — закрыть`;
  }
}
