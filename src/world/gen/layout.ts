import { hash2 } from '../../core/grid';
import type { Rng } from '../../core/rng';

/** Visual style of a part of the dungeon: picks wall/floor/secret characters of the map legend. */
export type Theme = 'brick' | 'crypt' | 'moss' | 'cave' | 'mine' | 'cursed';
export const THEMES: readonly Theme[] = ['brick', 'crypt', 'moss', 'cave', 'mine', 'cursed'];

const CHARS: Record<Theme, { wall: string; altWall: string; floor: string; altFloor: string; secret: string }> = {
  brick: { wall: '#', altWall: 'M', floor: '.', altFloor: '_', secret: 'S' },
  crypt: { wall: 'K', altWall: '#', floor: 'b', altFloor: '.', secret: 'Z' },
  moss: { wall: 'M', altWall: '#', floor: '.', altFloor: '.', secret: 'V' },
  cave: { wall: 'R', altWall: 'E', floor: ':', altFloor: ':', secret: 'Q' },
  mine: { wall: 'E', altWall: 'R', floor: ',', altFloor: ',', secret: 'W' },
  cursed: { wall: 'X', altWall: 'X', floor: '~', altFloor: '~', secret: 'Y' },
};

export interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const roomContains = (r: Room, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

const D4 = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

/** Working grid for the generators: open/solid cells, a theme per cell, rooms and secrets. */
export class Layout {
  readonly open: Uint8Array;
  readonly theme: Uint8Array;
  /** Cells carved as corridors (doors and traps prefer them). */
  readonly corridor: Uint8Array;
  /** Fake walls (secret passages): cell index -> theme. */
  readonly secrets = new Map<number, Theme>();
  readonly rooms: Room[] = [];

  constructor(
    readonly w: number,
    readonly h: number,
    fillTheme: Theme,
  ) {
    this.open = new Uint8Array(w * h);
    this.theme = new Uint8Array(w * h).fill(THEMES.indexOf(fillTheme));
    this.corridor = new Uint8Array(w * h);
  }

  idx(x: number, y: number): number {
    return y * this.w + x;
  }

  /** Inside the 1-cell solid border. */
  interior(x: number, y: number): boolean {
    return x > 0 && y > 0 && x < this.w - 1 && y < this.h - 1;
  }

  isOpen(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h && this.open[this.idx(x, y)] === 1;
  }

  carve(x: number, y: number, theme?: Theme, corridor = false): void {
    if (!this.interior(x, y)) return;
    const i = this.idx(x, y);
    this.open[i] = 1;
    if (theme) this.theme[i] = THEMES.indexOf(theme);
    if (corridor && !this.rooms.some((r) => roomContains(r, x, y))) this.corridor[i] = 1;
  }

  fill(x: number, y: number): void {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.open[this.idx(x, y)] = 0;
  }

  themeAt(x: number, y: number): Theme {
    return THEMES[this.theme[this.idx(x, y)]];
  }

  setTheme(x: number, y: number, t: Theme): void {
    this.theme[this.idx(x, y)] = THEMES.indexOf(t);
  }

  carveRoom(r: Room, theme: Theme): void {
    this.rooms.push(r);
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) this.carve(x, y, theme);
  }

  /** L-shaped corridor between two points (horizontal leg first or second at random). */
  carveCorridor(x0: number, y0: number, x1: number, y1: number, rng: Rng, theme?: Theme): void {
    const horizFirst = rng.chance(0.5);
    const cx = horizFirst ? x1 : x0;
    const cy = horizFirst ? y0 : y1;
    this.carveLine(x0, y0, cx, cy, theme);
    this.carveLine(cx, cy, x1, y1, theme);
  }

  carveLine(x0: number, y0: number, x1: number, y1: number, theme?: Theme): void {
    let x = x0;
    let y = y0;
    for (;;) {
      this.carve(x, y, theme && !this.isOpen(x, y) ? theme : undefined, true);
      if (x === x1 && y === y1) break;
      if (x !== x1) x += Math.sign(x1 - x);
      else y += Math.sign(y1 - y);
    }
  }

  openNeighbours(x: number, y: number): number {
    return D4.reduce((n, [dx, dy]) => n + (this.isOpen(x + dx, y + dy) ? 1 : 0), 0);
  }

  /** 4-connected regions of open cells (largest first). */
  regions(): number[][] {
    const seen = new Uint8Array(this.w * this.h);
    const out: number[][] = [];
    for (let i = 0; i < this.open.length; i++) {
      if (!this.open[i] || seen[i]) continue;
      const cells: number[] = [];
      const stack = [i];
      seen[i] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        cells.push(c);
        const x = c % this.w;
        const y = (c - x) / this.w;
        for (const [dx, dy] of D4) {
          const n = this.idx(x + dx, y + dy);
          if (this.isOpen(x + dx, y + dy) && !seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
      out.push(cells);
    }
    return out.sort((a, b) => b.length - a.length);
  }

  /** Dig tunnels so every open region joins the largest one; tiny specks are filled in. */
  connectAll(rng: Rng, minSize = 4, theme?: Theme): void {
    for (let guard = 0; guard < 200; guard++) {
      const regions = this.regions();
      if (regions.length <= 1) return;
      const main = regions[0];
      const other = regions[1];
      if (other.length < minSize) {
        for (const c of other) this.open[c] = 0;
        continue;
      }
      // Closest pair (sampled) between the region and the main body.
      let best: [number, number] = [other[0], main[0]];
      let bestD = Infinity;
      const sa = other.length > 60 ? Array.from({ length: 60 }, () => rng.pick(other)) : other;
      const sb = main.length > 300 ? Array.from({ length: 300 }, () => rng.pick(main)) : main;
      for (const a of sa) {
        for (const b of sb) {
          const d = Math.abs((a % this.w) - (b % this.w)) + Math.abs(Math.floor(a / this.w) - Math.floor(b / this.w));
          if (d < bestD) {
            bestD = d;
            best = [a, b];
          }
        }
      }
      const [a, b] = best;
      this.carveCorridor(a % this.w, Math.floor(a / this.w), b % this.w, Math.floor(b / this.w), rng, theme ?? this.themeAt(a % this.w, Math.floor(a / this.w)));
    }
  }

  /** Steps from (x,y) to every open cell (-1 = unreachable). `blocked` cells count as walls. */
  distances(x: number, y: number, blocked?: Set<number>): Int32Array {
    const dist = new Int32Array(this.w * this.h).fill(-1);
    const start = this.idx(x, y);
    dist[start] = 0;
    const queue = [start];
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      const cx = c % this.w;
      const cy = (c - cx) / this.w;
      for (const [dx, dy] of D4) {
        const nx = cx + dx;
        const ny = cy + dy;
        const n = this.idx(nx, ny);
        if (!this.isOpen(nx, ny) || dist[n] >= 0 || blocked?.has(n)) continue;
        dist[n] = dist[c] + 1;
        queue.push(n);
      }
    }
    return dist;
  }

  /** Map rows in the level legend, with per-theme wall/floor variety. */
  toRows(): string[] {
    const rows: string[] = [];
    for (let y = 0; y < this.h; y++) {
      let row = '';
      for (let x = 0; x < this.w; x++) {
        const i = this.idx(x, y);
        const secret = this.secrets.get(i);
        if (secret) {
          row += CHARS[secret].secret;
        } else if (this.open[i]) {
          const c = CHARS[this.themeAt(x, y)];
          row += hash2(x >> 2, y >> 2, 11) < 0.2 ? c.altFloor : c.floor;
        } else {
          row += this.wallChar(x, y);
        }
      }
      rows.push(row);
    }
    return rows;
  }

  /** Walls take the theme of the floor they face, so zones meet cleanly. */
  private wallChar(x: number, y: number): string {
    let t = this.themeAt(x, y);
    for (const [dx, dy] of [...D4, [1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      if (this.isOpen(x + dx, y + dy)) {
        t = this.themeAt(x + dx, y + dy);
        break;
      }
    }
    const c = CHARS[t];
    return hash2(x >> 1, y >> 1, 7) < 0.14 ? c.altWall : c.wall;
  }
}
