import { type Dir, dirDx, dirDy, turn } from '../core/grid';
import type { Dungeon } from '../world/Dungeon';

export type MoveCmd = 'forward' | 'back' | 'strafeLeft' | 'strafeRight' | 'turnLeft' | 'turnRight';

export interface PartyPos {
  x: number;
  y: number;
  dir: Dir;
}

export type MoveResult =
  | { kind: 'step'; from: PartyPos; to: PartyPos }
  | { kind: 'turn'; from: PartyPos; to: PartyPos; quarterTurns: -1 | 1 }
  | { kind: 'bump'; from: PartyPos; dir: Dir };

const STEP_DIR: Record<'forward' | 'back' | 'strafeLeft' | 'strafeRight', number> = {
  forward: 0,
  strafeRight: 1,
  back: 2,
  strafeLeft: 3,
};

/** Resolve one movement command on the grid. Pure: never mutates `pos`. */
export function resolveMove(dungeon: Dungeon, pos: PartyPos, cmd: MoveCmd): MoveResult {
  if (cmd === 'turnLeft' || cmd === 'turnRight') {
    const q = cmd === 'turnLeft' ? -1 : 1;
    return { kind: 'turn', from: pos, to: { ...pos, dir: turn(pos.dir, q) }, quarterTurns: q };
  }
  const d = turn(pos.dir, STEP_DIR[cmd]);
  if (!dungeon.canStep(pos.x, pos.y, d)) return { kind: 'bump', from: pos, dir: d };
  return { kind: 'step', from: pos, to: { x: pos.x + dirDx(d), y: pos.y + dirDy(d), dir: pos.dir } };
}
