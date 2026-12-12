import { describe, expect, it } from 'vitest';
import { Dir, turn } from '../src/core/grid';
import { resolveMove } from '../src/game/movement';
import { PartyMover, restPose } from '../src/game/PartyMover';
import { createParty, HEROES } from '../src/game/party';
import { ITEMS } from '../src/game/items';
import { Dungeon } from '../src/world/Dungeon';
import { validateLevel } from '../src/world/level';
import { LEVEL_1 } from '../src/world/levels/level1';

const tiny = Dungeon.fromAscii(['#####', '#...#', '#.#.#', '#...#', '#####']);

describe('grid', () => {
  it('turns wrap around', () => {
    expect(turn(Dir.N, -1)).toBe(Dir.W);
    expect(turn(Dir.W, 1)).toBe(Dir.N);
    expect(turn(Dir.E, 6)).toBe(Dir.W);
  });
});

describe('Dungeon', () => {
  it('parses walls and floors', () => {
    expect(tiny.width).toBe(5);
    expect(tiny.isSolid(0, 0)).toBe(true);
    expect(tiny.isWalkable(1, 1)).toBe(true);
    expect(tiny.isSolid(2, 2)).toBe(true);
  });

  it('treats out-of-bounds as solid', () => {
    expect(tiny.isSolid(-1, 0)).toBe(true);
    expect(tiny.isSolid(99, 99)).toBe(true);
  });

  it('rejects ragged rows and unknown characters', () => {
    expect(() => Dungeon.fromAscii(['###', '##'])).toThrow();
    expect(() => Dungeon.fromAscii(['#?#'])).toThrow(/Unknown/);
  });
});

describe('movement', () => {
  it('steps forward relative to facing', () => {
    const r = resolveMove(tiny, { x: 1, y: 3, dir: Dir.N }, 'forward');
    expect(r).toMatchObject({ kind: 'step', to: { x: 1, y: 2, dir: Dir.N } });
  });

  it('strafes without changing facing', () => {
    const r = resolveMove(tiny, { x: 1, y: 1, dir: Dir.S }, 'strafeLeft');
    // Facing south, left is east.
    expect(r).toMatchObject({ kind: 'step', to: { x: 2, y: 1, dir: Dir.S } });
  });

  it('bumps into walls', () => {
    const r = resolveMove(tiny, { x: 1, y: 1, dir: Dir.N }, 'forward');
    expect(r.kind).toBe('bump');
  });

  it('turns in place', () => {
    const r = resolveMove(tiny, { x: 1, y: 1, dir: Dir.N }, 'turnRight');
    expect(r).toMatchObject({ kind: 'turn', to: { x: 1, y: 1, dir: Dir.E }, quarterTurns: 1 });
  });

  it('mover queues commands and ends at the right cell', () => {
    const m = new PartyMover(tiny, { x: 1, y: 3, dir: Dir.N });
    const actions: string[] = [];
    m.onAction = (r) => actions.push(r.kind);
    m.command('forward'); // starts immediately
    m.command('forward'); // queued
    m.command('forward'); // queued (bumps into the north wall)
    m.command('forward'); // dropped: at most 2 pending
    for (let i = 0; i < 100; i++) m.update(0.05);
    expect(m.pos).toEqual({ x: 1, y: 1, dir: Dir.N });
    expect(actions).toEqual(['step', 'step', 'bump']);
    expect(m.busy).toBe(false);
    const p = m.pose();
    expect(p).toEqual(restPose(m.pos));
  });
});

describe('level 1', () => {
  it('is valid: closed border, reachable cells, torches on walls', () => {
    expect(validateLevel(LEVEL_1)).toEqual([]);
  });
});

describe('party', () => {
  it('starts with four heroes and known items', () => {
    const p = createParty();
    expect(p.heroes).toHaveLength(4);
    for (const id of p.bag) if (id) expect(ITEMS.has(id)).toBe(true);
  });

  it('every hero references existing items', () => {
    for (const h of HEROES) for (const it of h.hands) if (it) expect(ITEMS.has(it)).toBe(true);
  });
});
