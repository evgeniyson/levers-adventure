import { describe, expect, it } from 'vitest';
import { Dir } from '../src/core/grid';
import { exposedHeroes, lineOfSight, relativeSide, stepToward } from '../src/game/combat';
import { resolveMove } from '../src/game/movement';
import { createParty } from '../src/game/party';
import { ACTION_TIME, World, type WorldEvent } from '../src/game/World';
import { Dungeon } from '../src/world/Dungeon';
import { type LevelDef, validateLevel } from '../src/world/level';
import { LEVEL_1 } from '../src/world/levels/level1';

/*
  0123456
0 #######
1 #.....#
2 #.###.#
3 #.....#
4 #######
*/
const MAP = ['#######', '#.....#', '#.###.#', '#.....#', '#######'];
const open = (d: Dungeon) => (x: number, y: number) => d.isWalkable(x, y);

function level(objects: LevelDef['objects'], start = { x: 1, y: 1, dir: Dir.E }): LevelDef {
  return { id: 't', name: 't', map: MAP, start, torches: [], objects };
}

/** Deterministic rng: always returns `v`. */
const fixed = (v: number) => () => v;

describe('combat helpers', () => {
  const d = Dungeon.fromAscii(MAP);

  it('finds the first step of a path around walls', () => {
    // From (5,3) to stand next to (1,1): goes up the right column or left along the bottom.
    const s = stepToward(open(d), 5, 3, 1, 1);
    expect(['5,2', '4,3']).toContain(`${s?.x},${s?.y}`);
  });

  it('returns null when already adjacent or when blocked off', () => {
    expect(stepToward(open(d), 2, 1, 1, 1)).toBeNull();
    expect(stepToward(() => false, 5, 3, 1, 1)).toBeNull();
  });

  it('line of sight stops at walls', () => {
    expect(lineOfSight(open(d), 1, 1, 5, 1)).toBe(true);
    expect(lineOfSight(open(d), 3, 1, 3, 3)).toBe(false);
  });

  it('knows which heroes stand on which side', () => {
    // Party at (3,3) facing north.
    expect(relativeSide(3, 3, Dir.N, 3, 2)).toBe(0);
    expect(relativeSide(3, 3, Dir.N, 4, 3)).toBe(1);
    expect(relativeSide(3, 3, Dir.N, 3, 4)).toBe(2);
    expect(relativeSide(3, 3, Dir.N, 2, 3)).toBe(3);
    // Facing east, something to the north is on the left.
    expect(relativeSide(3, 3, Dir.E, 3, 2)).toBe(3);
    expect(exposedHeroes(0)).toEqual([0, 1]);
    expect(exposedHeroes(2)).toEqual([2, 3]);
    expect(exposedHeroes(3)).toEqual([0, 2]);
  });
});

describe('monsters', () => {
  it('block the party', () => {
    const lv = level([{ type: 'monster', id: 'r', x: 2, y: 1, kind: 'rat' }]);
    const w = new World(Dungeon.fromAscii(MAP), createParty(), lv);
    expect(resolveMove(w, lv.start, 'forward').kind).toBe('bump');
  });

  it('notice the party, walk up to it and attack the exposed row', () => {
    const party = createParty();
    const lv = level([{ type: 'monster', id: 'r', x: 5, y: 1, kind: 'rat' }]);
    const w = new World(Dungeon.fromAscii(MAP), party, lv, fixed(0.1));
    const events: WorldEvent[] = [];
    for (let i = 0; i < 12; i++) events.push(...w.advance(ACTION_TIME.wait));
    const m = w.monsters.get('r')!;
    expect(m.hunting).toBe(true);
    expect(`${m.x},${m.y}`).toBe('2,1'); // stands right in front (party faces east)
    const dmg = events.filter((e) => e.type === 'damage');
    expect(dmg.length).toBeGreaterThan(0);
    for (const e of dmg) expect([0, 1]).toContain((e as { hero: number }).hero);
  });

  it('do not see or walk through closed wooden doors', () => {
    const map = ['#########', '#.......#', '#########'];
    const lv: LevelDef = {
      id: 't', name: 't', map, start: { x: 1, y: 1, dir: Dir.E }, torches: [],
      objects: [
        { type: 'door', id: 'd', x: 4, y: 1, kind: 'wood' },
        { type: 'monster', id: 'r', x: 6, y: 1, kind: 'rat' },
      ],
    };
    expect(validateLevel(lv)).toEqual([]);
    const w = new World(Dungeon.fromAscii(map), createParty(), lv, fixed(0.1));
    w.advance(5);
    const m = w.monsters.get('r')!;
    expect(m.hunting).toBe(false);
    expect(m.x).toBe(6);
    w.doors.get('d')!.open = true;
    w.advance(5);
    expect(m.hunting).toBe(true);
    expect(m.x).toBeLessThan(6);
  });

  it('heroes: melee needs the front row and a target in front; ranged reaches down the line', () => {
    const party = createParty();
    const lv = level([{ type: 'monster', id: 'r', x: 4, y: 1, kind: 'rat' }]);
    const w = new World(Dungeon.fromAscii(MAP), party, lv, fixed(0.1));
    const pos = lv.start;
    // Torvik (front, axe) — nothing adjacent yet.
    expect(w.heroAttack(0, 0, pos)).toMatchObject({ ok: false });
    // Lioren (back row, bow) can shoot 3 cells away.
    const shot = w.heroAttack(2, 0, pos);
    expect(shot.ok).toBe(true);
    expect(shot.events.some((e) => e.type === 'monsterHit' && e.amount > 0)).toBe(true);
    // Cooldown blocks an immediate second shot; time passing frees it.
    expect(w.heroAttack(2, 0, pos).ok).toBe(false);
    w.advance(3);
    expect(party.heroes[2].ready[0]).toBeLessThanOrEqual(w.time);
    // Aldric's dagger from the back row cannot reach.
    w.monsters.get('r')!.x = 2;
    expect(w.heroAttack(3, 0, pos).events[0]).toMatchObject({ type: 'message' });
  });

  it('spells cost mana; slain monsters drop their loot', () => {
    const party = createParty();
    const lv = level([{ type: 'monster', id: 'r', x: 3, y: 1, kind: 'rat', drops: ['potion_health'] }]);
    const w = new World(Dungeon.fromAscii(MAP), party, lv, fixed(0.0));
    const mp = party.heroes[3].mp;
    const cast = w.heroAttack(3, 1, lv.start); // Aldric's scroll
    expect(cast.ok).toBe(true);
    expect(party.heroes[3].mp).toBe(mp - 4);
    // Keep hitting until it dies.
    const m = w.monsters.get('r')!;
    for (let i = 0; i < 10 && !m.dead; i++) {
      w.advance(4);
      w.heroAttack(3, 1, lv.start);
    }
    expect(m.dead).toBe(true);
    // Loot lies where it fell (the rat may have run up to the party first).
    expect([...w.items.values()].some((it) => it.item === 'potion_health' && it.x === m.x && it.y === m.y)).toBe(true);
    expect(w.isWalkable(m.x, m.y)).toBe(true);
  });

  it('the cursed blade drinks a little of its wielder', () => {
    const party = createParty();
    party.heroes[0].hands[0] = 'cursed_sword';
    const lv = level([{ type: 'monster', id: 'r', x: 2, y: 1, kind: 'rat' }]);
    const w = new World(Dungeon.fromAscii(MAP), party, lv, fixed(0.0));
    const hp = party.heroes[0].hp;
    w.heroAttack(0, 0, lv.start);
    expect(party.heroes[0].hp).toBe(hp - 1);
  });
});

describe('level 1 with monsters', () => {
  it('is still valid', () => {
    expect(validateLevel(LEVEL_1)).toEqual([]);
  });
});
