/** Cardinal directions. Grid y grows southward (down the ASCII map). */
export type Dir = 0 | 1 | 2 | 3;
export const Dir = { N: 0, E: 1, S: 2, W: 3 } as const;

export const DIRS: readonly Dir[] = [Dir.N, Dir.E, Dir.S, Dir.W];

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

export function dirDx(d: Dir): number {
  return DX[d];
}

export function dirDy(d: Dir): number {
  return DY[d];
}

/** Rotate a direction clockwise by `steps` quarter turns (negative = counter-clockwise). */
export function turn(d: Dir, steps: number): Dir {
  return (((d + steps) % 4) + 4) % 4 as Dir;
}

export function opposite(d: Dir): Dir {
  return turn(d, 2);
}

export function parseDir(c: string): Dir {
  switch (c.toUpperCase()) {
    case 'N':
      return Dir.N;
    case 'E':
      return Dir.E;
    case 'S':
      return Dir.S;
    case 'W':
      return Dir.W;
    default:
      throw new Error(`Bad direction: ${c}`);
  }
}

/** Camera yaw (radians, three.js Y rotation) for a facing. North looks down -Z. */
export function dirYaw(d: Dir): number {
  return -d * (Math.PI / 2);
}

/** Small deterministic hash for per-cell variation (texture flips, tints). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
