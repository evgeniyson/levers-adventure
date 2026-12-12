import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Dir } from '../src/core/grid';
import { checkRecipe, craft, enchant, enchantCost, purify, salvage, salvageYield } from '../src/game/craft';
import { addMaterial, addToBag, materialCount, moveItem, refillHand } from '../src/game/inventory';
import { BASE_ITEMS, HERO_CLASSES, item, ITEMS } from '../src/game/items';
import { containerLoot, type ContainerKind, maxTier, MONSTER_LOOT, type NodeKind, nodeYield, randomGear } from '../src/game/loot';
import { MONSTER_KINDS } from '../src/game/monsters';
import { createParty } from '../src/game/party';
import { RECIPES, recipe, recipeFor } from '../src/game/recipes';
import { heroStats } from '../src/game/stats';
import { ACTION_TIME, World, type WorldEvent } from '../src/game/World';
import { resolveMove } from '../src/game/movement';
import { Dungeon } from '../src/world/Dungeon';
import { type LevelDef, validateLevel } from '../src/world/level';

/** Small deterministic PRNG for tests. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const NONE = new Set<never>();

describe('item catalogue', () => {
  it('every hero class has more than 30 items of its own', () => {
    for (const c of HERO_CLASSES) expect(BASE_ITEMS.filter((d) => d.cls === c).length, c).toBeGreaterThan(30);
  });

  it('every item has its icon', () => {
    for (const d of BASE_ITEMS) expect(existsSync(`public/assets/items/${d.icon}.png`), d.icon).toBe(true);
  });

  it('materials live in the pouch, never in a slot', () => {
    for (const d of BASE_ITEMS.filter((x) => x.material)) {
      expect(d.slot, d.id).toBeNull();
      expect(d.attack, d.id).toBeUndefined();
    }
  });
});

describe('recipes', () => {
  it('reference real items and never need their own result', () => {
    const ids = new Set<string>();
    for (const r of RECIPES) {
      expect(ids.has(r.id), r.id).toBe(false);
      ids.add(r.id);
      expect(ITEMS.has(r.result), r.result).toBe(true);
      expect(r.count).toBeGreaterThan(0);
      for (const [m, n] of Object.entries(r.mats)) {
        expect(item(m).material, `${r.id}: ${m}`).toBe(true);
        expect(n).toBeGreaterThan(0);
        expect(m).not.toBe(r.result);
      }
      for (const id of Object.keys(r.items ?? {})) expect(item(id).material, `${r.id}: ${id}`).toBeFalsy();
    }
  });

  it('every hand-made piece of gear with a step can be crafted', () => {
    for (const d of BASE_ITEMS) {
      if (!d.slot || !d.tier || d.unique || d.thrown || d.material) continue;
      expect(recipeFor(d.id), d.id).not.toBeNull();
    }
  });

  it('every material a recipe needs can be found, dropped, gathered or made', () => {
    const found = new Set<string>();
    const rng = prng(11);
    const containers: ContainerKind[] = ['barrel', 'crate', 'sack', 'urn', 'coffin', 'bookshelf'];
    const nodes: NodeKind[] = ['iron_vein', 'coal_vein', 'silver_vein', 'deep_vein', 'sulfur_vein', 'crystal', 'mushrooms', 'glowcaps', 'herbs', 'bones', 'webs'];
    for (let depth = 1; depth <= 8; depth++) {
      for (let k = 0; k < 300; k++) {
        for (const c of containers) for (const id of containerLoot(c, depth, rng)) found.add(id);
        for (const n of nodes) for (const id of nodeYield(n, depth, rng, k % 2 === 0)) found.add(id);
      }
    }
    for (const kind of MONSTER_KINDS) for (const d of MONSTER_LOOT[kind]) found.add(d.item);
    for (const r of RECIPES) found.add(r.result);
    const needed = new Set(RECIPES.flatMap((r) => Object.keys(r.mats)));
    for (const m of needed) expect(found.has(m), m).toBe(true);
  });
});

describe('crafting', () => {
  it('takes the ingredients and gives the result', () => {
    const p = createParty();
    const r = recipe('make:potion_health');
    expect(checkRecipe(p, r, NONE).ok).toBe(false);
    addMaterial(p, 'herb', 3);
    addMaterial(p, 'flask', 1);
    const res = craft(p, r, NONE);
    expect(res.ok).toBe(true);
    expect(materialCount(p, 'herb')).toBe(1);
    expect(materialCount(p, 'flask')).toBe(0);
    expect(p.bag.filter((x) => x === 'potion_health').length).toBe(2);
  });

  it('forge work needs the forge nearby', () => {
    const p = createParty();
    addMaterial(p, 'iron_ore', 2);
    addMaterial(p, 'coal', 1);
    const r = recipe('make:iron_ingot');
    const away = craft(p, r, NONE);
    expect(away.ok).toBe(false);
    expect(away.message).toMatch(/Кузня/i);
    expect(craft(p, r, new Set(['forge'])).ok).toBe(true);
    expect(materialCount(p, 'iron_ingot')).toBe(1);
  });

  it('taking apart gives back some of the materials', () => {
    const p = createParty();
    addToBag(p, 'longsword');
    const i = p.bag.indexOf('longsword');
    const back = salvageYield('longsword');
    const made = recipeFor('longsword')!;
    expect(Object.keys(back).length).toBeGreaterThan(0);
    for (const [m, n] of Object.entries(back)) expect(n).toBeLessThanOrEqual(made.mats[m] ?? 99);
    expect(salvage(p, { kind: 'bag', index: i }).ok).toBe(true);
    expect(p.bag[i]).toBeNull();
    for (const [m, n] of Object.entries(back)) expect(materialCount(p, m)).toBe(n);
    // Things in a hand must go to the bag first.
    expect(salvage(p, { kind: 'hand', hero: 0, hand: 0 }).ok).toBe(false);
  });

  it('enchanting at the altar adds a property; purifying lifts a curse', () => {
    const p = createParty();
    addToBag(p, 'sword');
    const i = p.bag.indexOf('sword');
    for (const [m, n] of Object.entries(enchantCost('sword'))) addMaterial(p, m, n);
    expect(enchant(p, { kind: 'bag', index: i }, 2, prng(3), NONE).ok).toBe(false);
    const res = enchant(p, { kind: 'bag', index: i }, 2, prng(3), new Set(['altar']));
    expect(res.ok).toBe(true);
    const out = p.bag[i]!;
    expect(out).not.toBe('sword');
    expect(item(out).base).toBe('sword');
    expect(materialCount(p, 'arcane_dust')).toBe(0);

    const rng = prng(9);
    let cursed = '';
    for (let n = 0; n < 200 && !cursed; n++) {
      const g = randomGear(3, rng, 'cursed');
      if (item(g).cursed) cursed = g;
    }
    p.bag.fill(null);
    p.bag[0] = cursed;
    p.bag[1] = 'holy_water';
    addMaterial(p, 'arcane_dust', 1);
    expect(purify(p, { kind: 'bag', index: 0 }, new Set(['altar'])).ok).toBe(true);
    expect(item(p.bag[0]!).cursed).toBeFalsy();
    expect(p.bag[1]).toBeNull();
  });
});

describe('gear rules', () => {
  it('own class gear raises the main attribute (mastery)', () => {
    const p = createParty();
    const torvik = p.heroes[0];
    const own = heroStats(torvik).str;
    torvik.hands[0] = 'mace'; // knight gear
    expect(heroStats(torvik).str).toBe(own - 1);
  });

  it('two-handed weapons take both hands', () => {
    const p = createParty();
    addToBag(p, 'greataxe');
    const i = p.bag.indexOf('greataxe');
    // Taking it up sends the shield from the other hand to the bag.
    expect(moveItem(p, { kind: 'bag', index: i }, { kind: 'hand', hero: 0, hand: 0 }).ok).toBe(true);
    expect(p.heroes[0].hands).toEqual(['greataxe', null]);
    expect(p.bag).toContain('shield');
    // Nothing goes into the free hand next to it.
    const s = p.bag.indexOf('shield');
    expect(moveItem(p, { kind: 'bag', index: s }, { kind: 'hand', hero: 0, hand: 1 }).ok).toBe(false);
    expect(p.heroes[0].hands).toEqual(['greataxe', null]);
  });

  it('a thrown bomb is replaced from the bag', () => {
    const p = createParty();
    p.heroes[0].hands[0] = null;
    addToBag(p, 'fire_bomb');
    addToBag(p, 'fire_bomb');
    expect(refillHand(p, 0, 0, 'fire_bomb')).toBe(true);
    expect(p.heroes[0].hands[0]).toBe('fire_bomb');
    expect(p.bag.filter((x) => x === 'fire_bomb').length).toBe(1);
  });

  it('random loot never goes past what the floor allows', () => {
    const rng = prng(5);
    for (let depth = 1; depth <= 10; depth++) {
      for (let k = 0; k < 150; k++) expect(item(randomGear(depth, rng)).tier ?? 1).toBeLessThanOrEqual(maxTier(depth));
    }
  });
});

/*
  0123456
0 #######
1 #.....#
2 #.###.#
3 #.....#
4 #######
*/
const MAP = ['#######', '#.....#', '#.###.#', '#.....#', '#######'];

function world(objects: LevelDef['objects'], rng: () => number = () => 0.1, start = { x: 1, y: 1, dir: Dir.E }) {
  const lv: LevelDef = { id: 't', name: 't', map: MAP, start, torches: [], objects };
  expect(validateLevel(lv)).toEqual([]);
  const party = createParty();
  return { w: new World(Dungeon.fromAscii(MAP), party, lv, rng), party, lv };
}

describe('the dungeon: containers, resources, workstations', () => {
  it('a container blocks the way and is searched once', () => {
    const { w, party, lv } = world([{ type: 'container', id: 'c', x: 2, y: 1, kind: 'barrel', facing: Dir.W, loot: ['wood', 'coal', 'potion_health'] }]);
    expect(resolveMove(w, lv.start, 'forward').kind).toBe('bump');
    expect(w.actionTime('c')).toBe(ACTION_TIME.search);
    const ev = w.interact('c', lv.start);
    expect(ev.some((e) => e.type === 'fx' && e.kind === 'search')).toBe(true);
    expect(materialCount(party, 'wood')).toBe(1);
    expect(materialCount(party, 'coal')).toBe(1);
    expect(party.bag.filter((x) => x === 'potion_health').length).toBe(2);
    expect(w.containers.get('c')!.searched).toBe(true);
    const again = w.interact('c', lv.start);
    expect(again.some((e) => e.type === 'message' && /ничего нет/.test(e.text))).toBe(true);
    expect(materialCount(party, 'wood')).toBe(1);
  });

  it('a vein is gathered once, and a pickaxe gives one more ore', () => {
    const objects: LevelDef['objects'] = [{ type: 'node', id: 'n', x: 1, y: 1, kind: 'iron_vein', side: Dir.N }];
    const a = world(objects, () => 0.0);
    a.w.interact('n', a.lv.start);
    const plain = materialCount(a.party, 'iron_ore');
    expect(plain).toBeGreaterThanOrEqual(2);
    expect(a.w.nodes.get('n')!.gathered).toBe(true);
    a.w.interact('n', a.lv.start);
    expect(materialCount(a.party, 'iron_ore')).toBe(plain);
    const b = world(objects, () => 0.0);
    addToBag(b.party, 'pickaxe');
    b.w.interact('n', b.lv.start);
    expect(materialCount(b.party, 'iron_ore')).toBe(plain + 1);
    expect(a.w.actionTime('n')).toBe(ACTION_TIME.gather);
  });

  it('a workstation opens the crafting panel and counts as near from around it', () => {
    const { w, lv } = world([{ type: 'station', id: 's', x: 3, y: 1, kind: 'forge', facing: Dir.W }], () => 0.1, { x: 2, y: 1, dir: Dir.E });
    expect(w.actionTime('s')).toBe(0);
    expect(w.interact('s', lv.start)).toEqual([{ type: 'craft', station: 'forge' }]);
    expect([...w.stationsNear({ x: 2, y: 1, dir: Dir.N })]).toEqual(['forge']);
    expect(w.stationsNear({ x: 1, y: 3, dir: Dir.N }).size).toBe(0);
    expect(w.stationUsed('forge', { x: 2, y: 1, dir: Dir.E })?.uses).toBe(1);
  });

  it('one tap picks up everything lying in a cell', () => {
    const { w, party, lv } = world([
      { type: 'item', id: 'a', x: 2, y: 1, item: 'bread' },
      { type: 'item', id: 'b', x: 2, y: 1, item: 'herb' },
      { type: 'item', id: 'c', x: 2, y: 1, item: 'potion_mana' },
    ]);
    w.interact('a', lv.start);
    expect(w.items.size).toBe(0);
    expect(party.bag).toContain('bread');
    expect(party.bag).toContain('potion_mana');
    expect(materialCount(party, 'herb')).toBe(1);
  });
});

describe('combat effects', () => {
  it('a fire bomb never misses, burns its target and splashes the neighbours', () => {
    const { w, party, lv } = world([
      { type: 'monster', id: 'a', x: 3, y: 1, kind: 'troll' },
      { type: 'monster', id: 'b', x: 4, y: 1, kind: 'troll' },
    ], () => 0.99);
    party.heroes[0].hands[0] = 'fire_bomb';
    addToBag(party, 'fire_bomb');
    const r = w.heroAttack(0, 0, lv.start);
    expect(r.ok).toBe(true);
    const a = w.monsters.get('a')!;
    const b = w.monsters.get('b')!;
    expect(a.hp).toBeLessThan(a.maxHp);
    expect(b.hp).toBeLessThan(b.maxHp);
    expect(a.burn).toBeGreaterThan(0);
    expect(r.events.some((e) => e.type === 'shot' && e.kind === 'bomb')).toBe(true);
    expect(r.events.some((e) => e.type === 'fx' && e.kind === 'burst')).toBe(true);
    // The next bomb came up from the bag.
    expect(party.heroes[0].hands[0]).toBe('fire_bomb');
    // It keeps burning on its own turns.
    const hp = a.hp;
    const later: WorldEvent[] = w.advance(4);
    expect(a.hp).toBeLessThan(hp);
    expect(later.some((e) => e.type === 'monsterHit' && e.cause === 'burn')).toBe(true);
  });

  it('frost holds a monster back', () => {
    const { w, party, lv } = world([{ type: 'monster', id: 'a', x: 3, y: 1, kind: 'troll' }], () => 0.0);
    party.heroes[0].hands[0] = 'frost_bomb';
    const a = w.monsters.get('a')!;
    const ready = a.readyAt;
    w.heroAttack(0, 0, lv.start);
    expect(a.readyAt).toBeGreaterThan(ready);
    expect(a.chilledUntil).toBeGreaterThan(w.time);
  });

  it('spikes on a shield bite back', () => {
    const { w, party } = world([{ type: 'monster', id: 'r', x: 2, y: 1, kind: 'troll' }], () => 0.0);
    party.heroes[0].hands[1] = 'spiked_shield';
    party.heroes[1].hands[1] = 'spiked_shield';
    const t = w.monsters.get('r')!;
    t.hunting = true;
    const ev = w.advance(6);
    expect(ev.some((e) => e.type === 'damage')).toBe(true);
    expect(ev.some((e) => e.type === 'monsterHit' && e.cause === 'thorns')).toBe(true);
    expect(t.hp).toBeLessThan(t.maxHp);
  });

  it('mana comes back with time', () => {
    const { w, party } = world([]);
    const aldric = party.heroes[3];
    aldric.mp -= 8;
    const low = aldric.mp;
    w.advance(30);
    expect(aldric.mp).toBeGreaterThan(low);
    expect(aldric.mp).toBeLessThanOrEqual(heroStats(aldric).maxMp);
  });
});
