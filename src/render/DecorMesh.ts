import { Color, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { dirDx, dirDy, hash2 } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { World } from '../game/World';
import { BLOCKING_DECOR } from '../world/level';
import { decorGeometry, DECOR_VARIANTS, voxelBatchMat, WALL_DECOR } from './decorModels';
import { batchMesh, cellMid, type DungeonMesh, ModuleBatch } from './DungeonMesh';

/** Rocks and rubble look the same from any side: they may turn freely. */
const ANY_TURN = new Set(['stalagmite', 'boulder']);

/**
 * The floor's scenery (tables, statues, stalagmites, bones, candles, banners…) as instanced
 * batches, one per model variant, culled like the walls and sinking behind the party with them.
 */
export function buildDecorMesh(world: World): DungeonMesh {
  const batches = new Map<string, ModuleBatch>();
  const m = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const pos = new Vector3();
  const scale = new Vector3();
  for (const d of world.decor) {
    const variant = Math.floor(hash2(d.x, d.y, 77) * DECOR_VARIANTS[d.kind]);
    const key = `${d.kind}:${variant}`;
    let b = batches.get(key);
    if (!b) batches.set(key, (b = new ModuleBatch(decorGeometry(d.kind, variant), voxelBatchMat)));
    const [cx, cz] = cellMid(d.x, d.y);
    const jitter = hash2(d.x, d.y, 78);
    let anchor: [number, number] = [cx, cz];
    if (BLOCKING_DECOR.has(d.kind)) {
      // Cell frame: front towards `side`.
      const yaw = Math.atan2(dirDx(d.side), dirDy(d.side)) + (ANY_TURN.has(d.kind) ? jitter * Math.PI * 2 : (jitter - 0.5) * 0.2);
      pos.set(cx, 0, cz);
      scale.setScalar(0.94 + hash2(d.x, d.y, 79) * 0.12);
      q.setFromEuler(e.set(0, yaw, 0));
    } else {
      // Wall frame: on the face of wall `side`, +Z into the cell.
      const nx = -dirDx(d.side);
      const nz = -dirDy(d.side);
      const along = WALL_DECOR.has(d.kind) ? 0 : (jitter - 0.5) * 0.5;
      // Local +X along the wall: (nz, -nx) for a +Z normal of (nx, nz).
      pos.set(cx - nx * (CELL / 2) + nz * along, 0, cz - nz * (CELL / 2) - nx * along);
      q.setFromEuler(e.set(0, Math.atan2(nx, nz), 0));
      scale.setScalar(WALL_DECOR.has(d.kind) ? 1 : 0.9 + hash2(d.x, d.y, 79) * 0.2);
      // Things hung on a wall sink with that wall.
      if (WALL_DECOR.has(d.kind)) anchor = cellMid(d.x + dirDx(d.side), d.y + dirDy(d.side));
    }
    m.compose(pos, q, scale);
    b.add(m, new Color().setScalar(0.88 + hash2(d.x, d.y, 80) * 0.18), 0, cx, cz, anchor);
  }
  return batchMesh('decor', [...batches.values()]);
}
