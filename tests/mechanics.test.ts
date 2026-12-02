import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ITEMS } from '../src/game/items';
import { SFX_VARIANTS } from '../src/game/sounds';
import { heroStats } from '../src/game/stats';
import { Dir } from '../src/core/grid';
import { addToBag, moveItem, partyDead, useOnHero } from '../src/game/inventory';
import { resolveMove } from '../src/game/movement';
import { createParty } from '../src/game/party';
import { World, type WorldEvent } from '../src/game/World';
import { Dungeon } from '../src/world/Dungeon';
import { type LevelDef, validateLevel } from '../src/world/level';

/*
  0123456
0 #######
1 #.....#     lever on (1,1) west wall -> gate g at (3,2)
2 ###.###     door d at (3,4) locked with key; chest c at (5,1); trap at (2,1)
3 #.....#     plate p at (1,3) toggles secret s at (6,3) ('S')
4 ###.###     item i at (4,3)
5 #.....S
6 #######
*/
const LEVEL: LevelDef = {
  id: 't',
  name: 'test',
  map: ['#######', '#.....#', '###.###', '#.....#', '###.###', '#....S#', '#######'],
  start: { x: 3, y: 3, dir: Dir.N },
  torches: [],
  objects: [
    { type: 'lever', id: 'lev', x: 1, y: 1, side: Dir.W, targets: ['g'] },
    { type: 'door', id: 'g', x: 3, y: 2, kind: 'gate' },
    { type: 'door', id: 'd', x: 3, y: 4, kind: 'wood', lock: 'key' },
    { type: 'chest', id: 'c', x: 5, y: 1, facing: Dir.W, loot: ['key', 'sword'] },
    { type: 'trap', id: 'tr', x: 2, y: 1, damage: [3, 3] },
    { type: 'plate', id: 'p', x: 1, y: 3, mode: 'toggle', targets: ['s'] },
    { type: 'secret', id: 's', x: 5, y: 5 },
    { type: 'item', id: 'i', x: 4, y: 3, item: 'potion_health' },
  ],
};

const texts = (ev: WorldEvent[]) => ev.flatMap((e) => (e.type === 'message' ? [e.text] : []));
const sounds = (ev: WorldEvent[]) => ev.flatMap((e) => (e.type === 'sound' ? [e.id] : []));

function setup() {
  const party = createParty();
  const world = new World(Dungeon.fromAscii(LEVEL.map), party, LEVEL, () => 0);
  return { party, world };
}

describe('test level', () => {
  it('is valid', () => {
    expect(validateLevel(LEVEL)).toEqual([]);
  });
});

describe('World', () => {
  it('closed gates, locked doors, chests and closed secrets block movement', () => {
    const { world } = setup();
    expect(world.isWalkable(3, 2)).toBe(false); // gate
    expect(world.isWalkable(3, 4)).toBe(false); // locked door
    expect(world.isWalkable(5, 1)).toBe(false); // chest
    expect(world.isWalkable(5, 5)).toBe(false); // secret
    expect(resolveMove(world, { x: 3, y: 3, dir: Dir.N }, 'forward').kind).toBe('bump');
  });

  it('gate cannot be opened by hand; the lever toggles it', () => {
    const { world } = setup();
    const ev = world.interact('g', { x: 3, y: 3, dir: Dir.N });
    expect(texts(ev)).toHaveLength(1);
    expect(sounds(ev)).toEqual(['locked']);
    expect(world.isWalkable(3, 2)).toBe(false);
    // Lever is out of reach from here.
    expect(world.interact('lev', { x: 3, y: 3, dir: Dir.N })).toEqual([{ type: 'message', text: 'Слишком далеко.' }]);
    world.enter(1, 1, { x: 3, y: 3 });
    const pull = world.interact('lev', { x: 1, y: 1, dir: Dir.W });
    // The lever clanks where it is, the gate rattles where it is.
    expect(pull.filter((e) => e.type === 'sound')).toEqual([
      { type: 'sound', id: 'lever', x: 1, y: 1 },
      { type: 'sound', id: 'gate', x: 3, y: 2 },
    ]);
    expect(world.switches.get('lev')!.on).toBe(true);
    expect(world.isWalkable(3, 2)).toBe(true);
    world.interact('lev', { x: 1, y: 1, dir: Dir.W });
    expect(world.isWalkable(3, 2)).toBe(false);
  });

  it('does not drop a gate onto the party', () => {
    // A lever mounted inside the gate passage itself.
    const level: LevelDef = {
      ...LEVEL,
      objects: [
        { type: 'door', id: 'g', x: 3, y: 2, kind: 'gate', open: true },
        { type: 'lever', id: 'lev', x: 3, y: 2, side: Dir.W, targets: ['g'] },
      ],
    };
    const world = new World(Dungeon.fromAscii(level.map), createParty(), level);
    world.enter(3, 2, { x: 3, y: 3 });
    const ev = world.interact('lev', { x: 3, y: 2, dir: Dir.W });
    expect(texts(ev)[0]).toMatch(/заклинило/);
    expect(sounds(ev)).toEqual(['lever']);
    expect(world.doors.get('g')!.open).toBe(true);
    world.enter(3, 1, { x: 3, y: 2 });
    world.interact('lev', { x: 3, y: 1, dir: Dir.W }); // out of reach now: nothing happens
    expect(world.doors.get('g')!.open).toBe(true);
  });

  it('locked door needs the key; the key comes from the chest and is consumed', () => {
    const { world, party } = setup();
    expect(texts(world.interact('d', { x: 3, y: 3, dir: Dir.S }))).toEqual(['Заперто. Нужен ключ.']);
    world.enter(4, 1, { x: 3, y: 3 });
    const loot = world.interact('c', { x: 4, y: 1, dir: Dir.E });
    expect(texts(loot)[0]).toMatch(/^Найдено/);
    expect(sounds(loot)).toEqual(['chest', 'item_metal']);
    expect(party.bag).toContain('key');
    expect(party.bag).toContain('sword');
    expect(world.chests.get('c')!.loot).toEqual([]);
    world.enter(3, 3, { x: 4, y: 1 });
    expect(sounds(world.interact('d', { x: 3, y: 3, dir: Dir.S }))).toEqual(['unlock', 'door_open']);
    expect(world.isWalkable(3, 4)).toBe(true);
    expect(party.bag).not.toContain('key');
  });

  it('chest keeps loot it cannot fit into a full bag', () => {
    const { world, party } = setup();
    party.bag.fill('scroll');
    world.enter(4, 1, { x: 3, y: 3 });
    world.interact('c', { x: 4, y: 1, dir: Dir.E });
    expect(world.chests.get('c')!.loot).toEqual(['key', 'sword']);
  });

  it('picks up floor items from the own or the front cell', () => {
    const { world, party } = setup();
    expect(world.frontTarget({ x: 3, y: 3, dir: Dir.E })).toBe('i');
    world.interact('i', { x: 3, y: 3, dir: Dir.E });
    expect(world.items.has('i')).toBe(false);
    expect(party.bag.filter((b) => b === 'potion_health')).toHaveLength(2);
  });

  it('trap damages every living hero, back row less', () => {
    const { world, party } = setup();
    const ev = world.enter(2, 1, { x: 3, y: 1 });
    expect(sounds(ev)).toEqual(['spikes']);
    const dmg = ev.filter((e) => e.type === 'damage');
    expect(dmg).toHaveLength(4);
    expect(party.heroes[0].hp).toBe(heroStats(party.heroes[0]).maxHp - 3);
    expect(party.heroes[2].hp).toBe(heroStats(party.heroes[2]).maxHp - 2);
    expect(world.traps.get('tr')!.fired).toBe(1);
  });

  it('toggle plate opens and closes a secret wall', () => {
    const { world } = setup();
    const ev = world.enter(1, 3, { x: 2, y: 3 });
    expect(ev.some((e) => e.type === 'rumble')).toBe(true);
    expect(world.isWalkable(5, 5)).toBe(true);
    world.enter(2, 3, { x: 1, y: 3 });
    world.enter(1, 3, { x: 2, y: 3 });
    expect(world.isWalkable(5, 5)).toBe(false);
  });
});

describe('sound assets', () => {
  it('every sound id has its files, and the pipeline manifest matches the code', () => {
    const dir = resolve(__dirname, '../public/assets/audio');
    const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
    expect(manifest).toEqual(SFX_VARIANTS);
    for (const [id, n] of Object.entries(SFX_VARIANTS)) {
      for (let i = 0; i < n; i++) expect(existsSync(resolve(dir, `${id}_${i}.mp3`)), `${id}_${i}`).toBe(true);
    }
    for (const f of ['torch', 'music_dungeon', 'music_isawit']) expect(existsSync(resolve(dir, `${f}.mp3`))).toBe(true);
  });

  it('every item has a pickup sound that exists', () => {
    for (const d of ITEMS.values()) expect(SFX_VARIANTS[d.sound]).toBeGreaterThan(0);
  });
});

describe('inventory', () => {
  it('moves and swaps between bag and hands', () => {
    const p = createParty();
    expect(p.heroes[0].hands).toEqual(['axe', 'shield']);
    const r = moveItem(p, { kind: 'bag', index: 0 }, { kind: 'hand', hero: 0, hand: 1 });
    expect(r.ok).toBe(true);
    expect(p.heroes[0].hands[1]).toBe('potion_health');
    expect(p.bag[0]).toBe('shield');
  });

  it('cursed items cannot leave a hand once equipped', () => {
    const p = createParty();
    addToBag(p, 'cursed_sword');
    const i = p.bag.indexOf('cursed_sword');
    expect(moveItem(p, { kind: 'bag', index: i }, { kind: 'hand', hero: 1, hand: 0 }).ok).toBe(true);
    const back = moveItem(p, { kind: 'hand', hero: 1, hand: 0 }, { kind: 'bag', index: 5 });
    expect(back.ok).toBe(false);
    expect(back.cursed).toBe(true);
    expect(back.message).toMatch(/проклят/i);
    // Also cannot be displaced by dropping something onto it.
    expect(moveItem(p, { kind: 'bag', index: i }, { kind: 'hand', hero: 1, hand: 0 }).ok).toBe(false);
  });

  it('potions heal up to max and are consumed', () => {
    const p = createParty();
    p.heroes[2].hp = 5;
    const r = useOnHero(p, { kind: 'bag', index: 0 }, 2);
    expect(r.ok).toBe(true);
    expect(p.heroes[2].hp).toBe(25);
    expect(p.bag[0]).toBeNull();
    p.heroes[2].hp = 0;
    addToBag(p, 'potion_health');
    expect(useOnHero(p, { kind: 'bag', index: 0 }, 2).ok).toBe(false);
  });

  it('party is dead only when all heroes are down', () => {
    const p = createParty();
    p.heroes.slice(0, 3).forEach((h) => (h.hp = 0));
    expect(partyDead(p)).toBe(false);
    p.heroes[3].hp = 0;
    expect(partyDead(p)).toBe(true);
  });
});
