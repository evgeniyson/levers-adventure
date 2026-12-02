import { BASE_ITEMS, type EquipSlot, type ItemDef, registerItem, type StatKey } from './items';

/** An item property: which stat, its name in item titles ("Меч силы"), where it can roll. */
interface Affix {
  key: StatKey;
  /** Genitive noun used in names: "… силы". */
  name: string;
  where: 'any' | 'weapon' | 'armor';
  min: number;
  max: number;
  /** Extra magnitude per dungeon depth. */
  perDepth: number;
}

const AFFIXES: readonly Affix[] = [
  { key: 'str', name: 'силы', where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'dex', name: 'ловкости', where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'vit', name: 'стойкости', where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'wil', name: 'воли', where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'hp', name: 'жизни', where: 'any', min: 4, max: 8, perDepth: 2 },
  { key: 'mp', name: 'чар', where: 'any', min: 3, max: 6, perDepth: 1.5 },
  { key: 'armor', name: 'защиты', where: 'armor', min: 1, max: 2, perDepth: 0.35 },
  { key: 'evasion', name: 'ветра', where: 'any', min: 2, max: 4, perDepth: 0.8 },
  { key: 'accuracy', name: 'меткости', where: 'weapon', min: 3, max: 6, perDepth: 1.2 },
  { key: 'damage', name: 'остроты', where: 'weapon', min: 1, max: 2, perDepth: 0.45 },
  { key: 'speed', name: 'быстроты', where: 'weapon', min: 5, max: 10, perDepth: 1.5 },
];

/** Stats a curse can drain. */
const CURSES: readonly { key: StatKey; min: number; max: number }[] = [
  { key: 'str', min: 1, max: 3 },
  { key: 'dex', min: 1, max: 3 },
  { key: 'vit', min: 1, max: 3 },
  { key: 'wil', min: 1, max: 3 },
  { key: 'hp', min: 6, max: 12 },
  { key: 'evasion', min: 3, max: 6 },
];

const CURSED_ADJ = { m: 'Проклятый', f: 'Проклятая', n: 'Проклятое', p: 'Проклятые' } as const;

/** Bases that can roll as random loot: weapons, shields, armour, jewellery, spell scrolls. */
const LOOT_BASES = BASE_ITEMS.filter((d) => d.slot && d.id !== 'cursed_sword');

let serial = 0;

const isWeapon = (d: ItemDef) => !!d.attack;
const isArmor = (d: ItemDef) => (d.armor ?? 0) > 0 || (['head', 'body', 'feet'] as (EquipSlot | null)[]).includes(d.slot);

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.floor(rng() * list.length)];
}

function magnitude(a: Affix | { min: number; max: number; perDepth?: number }, depth: number, rng: () => number, boost = 1): number {
  const base = a.min + rng() * (a.max - a.min);
  return Math.max(1, Math.round((base + (a.perDepth ?? 0) * (depth - 1)) * boost));
}

export type LootRarity = 'common' | 'uncommon' | 'rare' | 'cursed';

/** Rarity odds improve with depth. */
export function rollRarity(depth: number, rng: () => number): LootRarity {
  const r = rng();
  const cursed = Math.min(0.1, 0.04 + 0.01 * depth);
  const rare = Math.min(0.3, 0.06 + 0.03 * depth);
  const uncommon = Math.min(0.45, 0.25 + 0.02 * depth);
  if (r < cursed) return 'cursed';
  if (r < cursed + rare) return 'rare';
  if (r < cursed + rare + uncommon) return 'uncommon';
  return 'common';
}

/**
 * Create a random piece of equipment for a dungeon depth and return its item id
 * (common items reuse the base id; magic ones are registered as new items).
 */
export function randomGear(depth: number, rng: () => number, rarity: LootRarity = rollRarity(depth, rng)): string {
  const base = pick(LOOT_BASES, rng);
  if (rarity === 'common') return base.id;
  const pool = AFFIXES.filter((a) => a.where === 'any' || (a.where === 'weapon' ? isWeapon(base) : isArmor(base)));
  const count = rarity === 'rare' ? 2 : 1;
  const chosen: Affix[] = [];
  while (chosen.length < count) {
    const a = pick(pool, rng);
    if (!chosen.includes(a)) chosen.push(a);
  }
  const bonus: Partial<Record<StatKey, number>> = { ...base.bonus };
  const boost = rarity === 'cursed' ? 2 : rarity === 'rare' ? 1.15 : 1;
  for (const a of chosen) bonus[a.key] = (bonus[a.key] ?? 0) + magnitude(a, depth, rng, boost);
  let name = `${base.name} ${chosen.map((a) => a.name).join(' и ')}`;
  if (rarity === 'cursed') {
    const curse = pick(CURSES.filter((c) => !chosen.some((a) => a.key === c.key)), rng);
    bonus[curse.key] = (bonus[curse.key] ?? 0) - magnitude({ ...curse, perDepth: 0.5 }, depth, rng);
    name = `${CURSED_ADJ[base.gender ?? 'm']} ${name[0].toLowerCase()}${name.slice(1)}`;
  }
  const def: ItemDef = {
    ...base,
    id: `${base.id}~${++serial}`,
    name,
    bonus,
    rarity,
    base: base.id,
    cursed: rarity === 'cursed' || undefined,
    description: rarity === 'cursed' ? `${base.description} От него веет холодом — надев, уже не снимешь.` : base.description,
  };
  registerItem(def);
  return def.id;
}

/** Potions: mostly health. */
export function randomConsumable(rng: () => number): string {
  return rng() < 0.62 ? 'potion_health' : 'potion_mana';
}
