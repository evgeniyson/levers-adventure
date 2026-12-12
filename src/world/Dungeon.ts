import { type Dir, dirDx, dirDy } from '../core/grid';
import { FLOORS, SECRETS, type TextureId, WALLS } from './tiles';

export interface Cell {
  /** Wall texture if the cell is solid, otherwise null. */
  wall: TextureId | null;
  floor: TextureId | null;
  ceil: TextureId | null;
  /** Fake-wall texture for secret cells (open underneath, blocked until opened). */
  secret: TextureId | null;
}

const OUTSIDE: Cell = Object.freeze({ wall: 'brick', floor: null, ceil: null, secret: null }) as Cell;

/** A single dungeon level: a rectangular grid of solid and open cells. */
export class Dungeon {
  readonly width: number;
  readonly height: number;
  private readonly cells: Cell[];

  private constructor(width: number, height: number, cells: Cell[]) {
    this.width = width;
    this.height = height;
    this.cells = cells;
  }

  static fromAscii(rows: readonly string[]): Dungeon {
    if (rows.length === 0) throw new Error('Empty map');
    const width = rows[0].length;
    const cells: Cell[] = [];
    rows.forEach((row, y) => {
      if (row.length !== width) {
        throw new Error(`Map row ${y} has length ${row.length}, expected ${width}`);
      }
      for (let x = 0; x < width; x++) {
        const ch = row[x];
        const wall = WALLS[ch];
        const floor = FLOORS[ch];
        const secret = SECRETS[ch];
        if (wall) cells.push({ wall: wall.tex, floor: null, ceil: null, secret: null });
        else if (floor) cells.push({ wall: null, floor: floor.floor, ceil: floor.ceil, secret: null });
        else if (secret) cells.push({ wall: null, floor: secret.floor, ceil: secret.ceil, secret: secret.wall });
        else throw new Error(`Unknown map character '${ch}' at ${x},${y}`);
      }
    });
    return new Dungeon(width, rows.length, cells);
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  cell(x: number, y: number): Cell {
    return this.inBounds(x, y) ? this.cells[y * this.width + x] : OUTSIDE;
  }

  /** Static walls only. Secret cells count as open here; the World blocks them while closed. */
  isSolid(x: number, y: number): boolean {
    return this.cell(x, y).wall !== null;
  }

  isWalkable(x: number, y: number): boolean {
    return !this.isSolid(x, y);
  }

  /** Can a party standing at (x, y) step one cell in direction d? */
  canStep(x: number, y: number, d: Dir): boolean {
    return this.isWalkable(x + dirDx(d), y + dirDy(d));
  }
}
