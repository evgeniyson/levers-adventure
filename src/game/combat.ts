import { DIRS, type Dir, dirDx, dirDy } from '../core/grid';

/** Direction from cell a to an orthogonally adjacent cell b, or null if not adjacent. */
export function adjacentDir(ax: number, ay: number, bx: number, by: number): Dir | null {
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
  if (dy === -1) return 0;
  if (dx === 1) return 1;
  if (dy === 1) return 2;
  return 3;
}

/** Side of the party a cell is on, relative to where the party faces: 0 front, 1 right, 2 back, 3 left. */
export function relativeSide(partyX: number, partyY: number, partyDir: Dir, x: number, y: number): 0 | 1 | 2 | 3 {
  const dx = x - partyX;
  const dy = y - partyY;
  // Absolute direction by the dominant axis.
  const abs: Dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 1 : 3) : dy < 0 ? 0 : 2;
  return (((abs - partyDir) % 4) + 4) % 4 as 0 | 1 | 2 | 3;
}

/** Heroes (formation slots) exposed to an attack from a side. 0,1 front row; 0,2 left column. */
export function exposedHeroes(side: 0 | 1 | 2 | 3): number[] {
  return [[0, 1], [1, 3], [2, 3], [0, 2]][side];
}

/** Grid line of sight between two cells (endpoints excluded): every cell between must be open. */
export function lineOfSight(open: (x: number, y: number) => boolean, x0: number, y0: number, x1: number, y1: number): boolean {
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if (x === x1 && y === y1) return true;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
    if (x === x1 && y === y1) return true;
    if (!open(x, y)) return false;
  }
}

/**
 * First step of a shortest 4-way path from (sx,sy) to stand next to (tx,ty).
 * `passable` is checked for every cell the walker would enter. Returns null when the
 * walker is already adjacent or no path exists within `maxDist` steps.
 */
export function stepToward(
  passable: (x: number, y: number) => boolean,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  maxDist = 24,
): { x: number; y: number } | null {
  if (Math.abs(tx - sx) + Math.abs(ty - sy) === 1) return null;
  const key = (x: number, y: number) => `${x},${y}`;
  const prev = new Map<string, string | null>([[key(sx, sy), null]]);
  let frontier = [[sx, sy]];
  for (let depth = 0; depth < maxDist && frontier.length; depth++) {
    const next: number[][] = [];
    for (const [x, y] of frontier) {
      for (const d of DIRS) {
        const nx = x + dirDx(d);
        const ny = y + dirDy(d);
        const k = key(nx, ny);
        if (prev.has(k)) continue;
        if (nx === tx && ny === ty) {
          // Reached the target: walk back to the first step from the start.
          let cur = key(x, y);
          while (prev.get(cur) !== key(sx, sy)) cur = prev.get(cur)!;
          const [fx, fy] = cur.split(',').map(Number);
          return { x: fx, y: fy };
        }
        if (!passable(nx, ny)) continue;
        prev.set(k, key(x, y));
        next.push([nx, ny]);
      }
    }
    frontier = next;
  }
  return null;
}

/** Inclusive integer roll. */
export function roll([lo, hi]: readonly [number, number], rng: () => number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}
