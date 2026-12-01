import { type Dir, dirDx, dirDy, parseDir } from '../core/grid';
import { Dungeon } from './Dungeon';

export type FlameKind = 'fire' | 'cursed';

export interface TorchDef {
  /** Open cell the torch is visible from. */
  x: number;
  y: number;
  /** Which wall of that cell holds the torch. */
  side: Dir;
  flame: FlameKind;
}

export interface LevelDef {
  id: string;
  name: string;
  map: readonly string[];
  start: { x: number; y: number; dir: Dir };
  torches: readonly TorchDef[];
}

/** Compact torch notation: "x,y,side" or "x,y,side,cursed". */
export function torches(...specs: string[]): TorchDef[] {
  return specs.map((s) => {
    const [x, y, side, flame] = s.split(',');
    return {
      x: Number(x),
      y: Number(y),
      side: parseDir(side),
      flame: flame === 'cursed' ? 'cursed' : 'fire',
    };
  });
}

/** Returns a list of human-readable problems (empty when the level is valid). */
export function validateLevel(level: LevelDef): string[] {
  const errors: string[] = [];
  let dungeon: Dungeon;
  try {
    dungeon = Dungeon.fromAscii(level.map);
  } catch (e) {
    return [(e as Error).message];
  }
  for (let x = 0; x < dungeon.width; x++) {
    if (!dungeon.isSolid(x, 0) || !dungeon.isSolid(x, dungeon.height - 1)) {
      errors.push(`Border open at column ${x}`);
    }
  }
  for (let y = 0; y < dungeon.height; y++) {
    if (!dungeon.isSolid(0, y) || !dungeon.isSolid(dungeon.width - 1, y)) {
      errors.push(`Border open at row ${y}`);
    }
  }
  const { start } = level;
  if (!dungeon.isWalkable(start.x, start.y)) errors.push('Start is inside a wall');
  for (const t of level.torches) {
    if (!dungeon.isWalkable(t.x, t.y)) errors.push(`Torch at ${t.x},${t.y} is inside a wall`);
    else if (!dungeon.isSolid(t.x + dirDx(t.side), t.y + dirDy(t.side))) {
      errors.push(`Torch at ${t.x},${t.y} has no wall on side ${t.side}`);
    }
  }
  // Every open cell must be reachable from the start.
  const seen = new Set<number>();
  const stack = [[start.x, start.y]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const k = y * dungeon.width + x;
    if (seen.has(k) || !dungeon.isWalkable(x, y)) continue;
    seen.add(k);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      if (dungeon.isWalkable(x, y) && !seen.has(y * dungeon.width + x)) {
        errors.push(`Cell ${x},${y} is unreachable`);
      }
    }
  }
  return errors;
}
