import { describe, expect, it } from 'vitest';
import { addToBag, moveItem } from '../src/game/inventory';
import { item, ITEMS } from '../src/game/items';
import { randomGear, rollRarity } from '../src/game/loot';
import { createParty } from '../src/game/party';
import { grantXp, heroStats, weaponStats, xpForLevel } from '../src/game/stats';

/** Small deterministic PRNG for tests. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('hero stats', () => {
  it('starting heroes set out at full health and mana, their own gear counted', () => {
    const p = createParty();
    // Isolde's sword is knight gear: +1 vitality (+3 health); Aldric's scroll is mage gear: +1 will (+2 mana).
    expect(p.heroes.map((h) => heroStats(h).maxHp)).toEqual([48, 45, 32, 24]);
    expect(p.heroes.map((h) => heroStats(h).maxMp)).toEqual([6, 12, 14, 32]);
    expect(p.heroes.map((h) => h.hp)).toEqual([48, 45, 32, 24]);
    expect(p.heroes.map((h) => h.mp)).toEqual([6, 12, 14, 32]);
  });

  it('a shield in hand adds armour and evasion', () => {
    const p = createParty();
    const torvik = p.heroes[0];
    const withShield = heroStats(torvik);
    torvik.hands[1] = null;
    const without = heroStats(torvik);
    expect(withShield.armor - without.armor).toBe(3);
    expect(withShield.evasion - without.evasion).toBe(2);
  });

  it('strength adds to melee damage, will to spells, speed shortens cooldown', () => {
    const p = createParty();
    const torvik = p.heroes[0]; // str 15 + 1 (his own axe) -> +3
    expect(weaponStats(torvik, 0)).toMatchObject({ kind: 'melee', min: 7, max: 12, cooldown: 3 });
    const aldric = p.heroes[3]; // wil 16 + 1 (his own scroll) -> +3
    expect(weaponStats(aldric, 1)).toMatchObject({ kind: 'spell', min: 7, max: 11, mana: 4 });
    expect(weaponStats(torvik, 1)).toBeNull(); // the shield does not strike
  });
});

describe('equipment', () => {
  it('worn gear counts only in its own slot', () => {
    const p = createParty();
    addToBag(p, 'helmet');
    const i = p.bag.indexOf('helmet');
    const before = heroStats(p.heroes[1]).armor;
    // A helmet cannot go on the feet…
    const wrong = moveItem(p, { kind: 'bag', index: i }, { kind: 'equip', hero: 1, slot: 'feet' });
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/Ноги/);
    // …but fits the head.
    expect(moveItem(p, { kind: 'bag', index: i }, { kind: 'equip', hero: 1, slot: 'head' }).ok).toBe(true);
    expect(heroStats(p.heroes[1]).armor).toBe(before + 2);
  });

  it('removing a health item clamps current health', () => {
    const p = createParty();
    addToBag(p, 'ring');
    const i = p.bag.indexOf('ring');
    moveItem(p, { kind: 'bag', index: i }, { kind: 'equip', hero: 0, slot: 'finger' });
    const s = heroStats(p.heroes[0]);
    expect(s.maxHp).toBe(48 + 3 + 4); // +1 vitality (=3 HP) and +4 HP
    p.heroes[0].hp = s.maxHp;
    moveItem(p, { kind: 'equip', hero: 0, slot: 'finger' }, { kind: 'bag', index: i });
    expect(p.heroes[0].hp).toBe(48);
  });

  it('a cursed ring cannot come off', () => {
    const p = createParty();
    const rng = prng(7);
    let id = '';
    for (let n = 0; n < 200 && !id; n++) {
      const g = randomGear(3, rng, 'cursed');
      if (item(g).slot === 'finger') id = g;
    }
    expect(id).not.toBe('');
    addToBag(p, id);
    const i = p.bag.indexOf(id);
    expect(moveItem(p, { kind: 'bag', index: i }, { kind: 'equip', hero: 2, slot: 'finger' })).toMatchObject({ ok: true, cursed: true });
    expect(moveItem(p, { kind: 'equip', hero: 2, slot: 'finger' }, { kind: 'bag', index: i })).toMatchObject({ ok: false, cursed: true });
  });
});

describe('experience', () => {
  it('levels heroes up and raises their primary attribute', () => {
    const p = createParty();
    const str0 = heroStats(p.heroes[0]).str;
    const hp0 = heroStats(p.heroes[0]).maxHp;
    const up = grantXp(p, xpForLevel(2) * 4);
    expect(up).toHaveLength(4);
    expect(p.heroes[0].level).toBe(2);
    expect(heroStats(p.heroes[0]).str).toBe(str0 + 1);
    expect(heroStats(p.heroes[0]).maxHp).toBe(hp0 + 8);
  });
});

describe('random loot', () => {
  it('rarity improves with depth', () => {
    const count = (depth: number) => {
      const rng = prng(depth * 31);
      let magic = 0;
      for (let i = 0; i < 2000; i++) if (rollRarity(depth, rng) !== 'common') magic++;
      return magic;
    };
    expect(count(8)).toBeGreaterThan(count(1));
  });

  it('generated items are registered, named and carry their bonuses', () => {
    const rng = prng(42);
    for (let i = 0; i < 60; i++) {
      const id = randomGear(1 + (i % 6), rng, i % 3 === 0 ? 'rare' : i % 3 === 1 ? 'uncommon' : 'cursed');
      const d = ITEMS.get(id)!;
      expect(d).toBeTruthy();
      expect(d.base).toBeTruthy();
      expect(Object.keys(d.bonus ?? {}).length).toBeGreaterThan(0);
      if (d.rarity === 'cursed') {
        expect(d.cursed).toBe(true);
        expect(Object.values(d.bonus!).some((v) => v! < 0)).toBe(true);
        expect(d.name).toMatch(/^Проклят/);
      }
    }
  });
});
