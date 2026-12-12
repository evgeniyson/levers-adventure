import { describe, expect, it } from 'vitest';
import { dirDx, dirDy } from '../src/core/grid';
import { Dungeon } from '../src/world/Dungeon';
import { GEN_KINDS } from '../src/world/gen/generators';
import { generateLevel } from '../src/world/gen/populate';
import { blocksCell, type LevelDef, validateLevel } from '../src/world/level';

/**
 * Can the party finish the floor? Walk from the start with every door/gate closed and secrets
 * shut, open what becomes openable (keys picked up, levers reached), until nothing changes;
 * then the stairs must be reachable.
 */
function solvable(level: LevelDef): { ok: boolean; why?: string } {
  const d = Dungeon.fromAscii(level.map);
  const k = (x: number, y: number) => `${x},${y}`;
  const doors = new Map(level.objects.flatMap((o) => (o.type === 'door' ? [[k(o.x, o.y), o] as const] : [])));
  // Chests, containers, workstations and big scenery fill their cells.
  const chests = new Set(level.objects.flatMap((o) => (blocksCell(o) ? [k(o.x, o.y)] : [])));
  const opened = new Set<string>(level.objects.flatMap((o) => (o.type === 'door' && !o.lock && (o.kind === 'wood' || o.open) ? [k(o.x, o.y)] : [])));
  const secretsOpen = new Set<string>();
  let keys = 0;
  const takenKeys = new Set<string>();
  for (let round = 0; round < 20; round++) {
    const seen = new Set<string>();
    const stack = [[level.start.x, level.start.y]];
    while (stack.length) {
      const [x, y] = stack.pop()!;
      const c = k(x, y);
      if (seen.has(c) || !d.isWalkable(x, y) || chests.has(c)) continue;
      if (doors.has(c) && !opened.has(c)) continue;
      if (d.cell(x, y).secret && !secretsOpen.has(c)) continue;
      seen.add(c);
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    let changed = false;
    for (const o of level.objects) {
      if (o.type === 'item' && o.item === 'key' && seen.has(k(o.x, o.y)) && !takenKeys.has(o.id)) {
        takenKeys.add(o.id);
        keys++;
        changed = true;
      }
      if ((o.type === 'lever' || o.type === 'button') && seen.has(k(o.x, o.y))) {
        for (const t of o.targets) {
          const tgt = level.objects.find((p) => p.id === t)!;
          const c = k(tgt.x, tgt.y);
          if (tgt.type === 'door' && !opened.has(c)) (opened.add(c), (changed = true));
          if (tgt.type === 'secret' && !secretsOpen.has(c)) (secretsOpen.add(c), (changed = true));
        }
      }
      if (o.type === 'plate' && seen.has(k(o.x, o.y))) {
        for (const t of o.targets) {
          const tgt = level.objects.find((p) => p.id === t)!;
          if (tgt.type === 'secret' && !secretsOpen.has(k(tgt.x, tgt.y))) (secretsOpen.add(k(tgt.x, tgt.y)), (changed = true));
        }
      }
    }
    // A key opens a locked door the party stands next to.
    for (const [c, o] of doors) {
      if (o.type !== 'door' || !o.lock || opened.has(c) || keys <= 0) continue;
      const adj = [0, 1, 2, 3].some((dir) => seen.has(k(o.x + dirDx(dir as 0), o.y + dirDy(dir as 0))));
      if (adj) {
        opened.add(c);
        keys--;
        changed = true;
      }
    }
    const stairs = level.objects.find((o) => o.type === 'stairs')!;
    if (seen.has(k(stairs.x, stairs.y)) && !changed) return { ok: true };
    if (!changed) return { ok: seen.has(k(stairs.x, stairs.y)), why: 'stuck before the stairs' };
  }
  return { ok: false, why: 'too many rounds' };
}

describe('dungeon generators', () => {
  for (const kind of GEN_KINDS) {
    it(`${kind}: valid and solvable for many seeds and depths`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const depth = 1 + (seed % 7);
        const level = generateLevel({ seed: seed * 7919, depth, kind });
        const errors = validateLevel(level);
        expect(errors, `${kind} seed ${seed}: ${errors.slice(0, 3).join('; ')}`).toEqual([]);
        const s = solvable(level);
        expect(s.ok, `${kind} seed ${seed}: ${s.why}`).toBe(true);
        const stairs = level.objects.filter((o) => o.type === 'stairs');
        expect(stairs).toHaveLength(1);
        expect(level.objects.filter((o) => o.type === 'monster').length).toBeGreaterThan(5);
      }
    });
  }

  it('is deterministic for a seed', () => {
    const a = generateLevel({ seed: 1234, depth: 3, kind: 'mixed' });
    const b = generateLevel({ seed: 1234, depth: 3, kind: 'mixed' });
    expect(a.map).toEqual(b.map);
    expect(a.objects.map((o) => `${o.type}${o.x},${o.y}`)).toEqual(b.objects.map((o) => `${o.type}${o.x},${o.y}`));
  });

  it('mixed floors are big', () => {
    const lv = generateLevel({ seed: 99, depth: 5, kind: 'mixed' });
    expect(lv.map[0].length * lv.map.length).toBeGreaterThan(90 * 70);
  });
});
