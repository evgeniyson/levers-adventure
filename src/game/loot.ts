import { BASE_ITEMS, type EquipSlot, HERO_CLASSES, type HeroClass, item, type ItemDef, registerItem, type StatKey } from './items';
import type { MonsterKind } from './monsters';

/** An item property: which stat, the adjective it puts in item names, where it can roll. */
interface Affix {
  key: StatKey;
  /** Name adjective by grammatical gender: masculine, feminine, neuter, plural. */
  adj: readonly [string, string, string, string];
  where: 'any' | 'weapon' | 'armor';
  min: number;
  max: number;
  /** Extra magnitude per dungeon depth. */
  perDepth: number;
}

const adj = (stem: string, soft = false): [string, string, string, string] =>
  soft ? [`${stem}ий`, `${stem}ая`, `${stem}ее`, `${stem}ие`] : [`${stem}ый`, `${stem}ая`, `${stem}ое`, `${stem}ые`];

export const AFFIXES: readonly Affix[] = [
  { key: 'str', adj: adj('Могуч', true), where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'dex', adj: adj('Ловк', true), where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'vit', adj: adj('Стойк', true), where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'wil', adj: adj('Мудр'), where: 'any', min: 1, max: 2, perDepth: 0.4 },
  { key: 'hp', adj: adj('Живительн'), where: 'any', min: 4, max: 8, perDepth: 2 },
  { key: 'mp', adj: adj('Чародейск', true), where: 'any', min: 3, max: 6, perDepth: 1.5 },
  { key: 'armor', adj: adj('Прочн'), where: 'armor', min: 1, max: 2, perDepth: 0.35 },
  { key: 'evasion', adj: adj('Неуловим'), where: 'any', min: 2, max: 4, perDepth: 0.8 },
  { key: 'accuracy', adj: adj('Метк', true), where: 'weapon', min: 3, max: 6, perDepth: 1.2 },
  { key: 'damage', adj: adj('Грозн'), where: 'weapon', min: 1, max: 2, perDepth: 0.45 },
  { key: 'speed', adj: adj('Быстр'), where: 'weapon', min: 5, max: 10, perDepth: 1.5 },
  { key: 'thorns', adj: adj('Колюч', true), where: 'armor', min: 1, max: 2, perDepth: 0.3 },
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

const CURSED_ADJ = adj('Проклят');
const PURIFIED_ADJ = adj('Очищенн');
const GENDER_INDEX = { m: 0, f: 1, n: 2, p: 3 } as const;

/** Wearables and weapons that can roll as random loot (not one-of-a-kind cursed things). */
export const LOOT_BASES: readonly ItemDef[] = BASE_ITEMS.filter((d) => d.slot && !d.unique && !d.thrown && !d.material && d.tier);

let serial = 0;

const isWeapon = (d: ItemDef) => !!d.attack && !d.thrown;
const isArmor = (d: ItemDef) => (d.armor ?? 0) > 0 || (['head', 'body', 'feet', 'hands'] as (EquipSlot | null)[]).includes(d.slot);

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.floor(rng() * list.length)];
}

function magnitude(a: { min: number; max: number; perDepth?: number }, depth: number, rng: () => number, boost = 1): number {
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

/** Best quality step found on a floor: 1 on floors 1–2, 2 on 3–4 … 5 from floor 9. */
export function maxTier(depth: number): number {
  return Math.min(5, 1 + Math.floor((Math.max(1, depth) - 1) / 2));
}

/** A quality step for loot on this floor: mostly the best two, sometimes older stuff. */
export function rollTier(depth: number, rng: () => number, bonus = 0): number {
  const top = Math.min(5, maxTier(depth) + bonus);
  const weights = Array.from({ length: top }, (_, i) => (i + 1 === top ? 3 : i + 2 === top ? 2 : 1));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let t = 1; t <= top; t++) {
    r -= weights[t - 1];
    if (r < 0) return t;
  }
  return top;
}

/** Which hero the loot is for: the four lines evenly, shared basics now and then. */
function rollOwner(rng: () => number): HeroClass | null {
  return rng() < 0.12 ? null : pick(HERO_CLASSES, rng);
}

/** A base item of this step (or the nearest step that has one) for this hero line. */
export function pickBase(tier: number, cls: HeroClass | null, rng: () => number): ItemDef {
  const line = LOOT_BASES.filter((d) => (cls ? d.cls === cls : !d.cls));
  for (let spread = 0; spread < 5; spread++) {
    const pool = line.filter((d) => Math.abs((d.tier ?? 1) - tier) === spread);
    if (pool.length) return pick(pool, rng);
  }
  return pick(LOOT_BASES, rng);
}

/** The name adjective of an affix for an item of this gender. */
function affixWord(a: readonly [string, string, string, string], d: ItemDef, lower: boolean): string {
  const w = a[GENDER_INDEX[d.gender ?? 'm']];
  return lower ? w.toLowerCase() : w;
}

function lowerFirst(s: string): string {
  return s[0].toLowerCase() + s.slice(1);
}

/** Affixes that suit a base and are not on the item yet. */
function affixPool(base: ItemDef, skip: readonly StatKey[]): Affix[] {
  return AFFIXES.filter((a) => (a.where === 'any' || (a.where === 'weapon' ? isWeapon(base) : isArmor(base))) && !skip.includes(a.key));
}

/** "Могучий меткий топор": adjectives before the base name. */
function nameWith(base: ItemDef, words: readonly (readonly [string, string, string, string])[]): string {
  if (!words.length) return base.name;
  return `${words.map((w, i) => affixWord(w, base, i > 0)).join(' ')} ${lowerFirst(base.name)}`;
}

export interface GearOptions {
  /** Whose line to draw from (null = shared basics); random when left out. */
  cls?: HeroClass | null;
  /** Steps above what the floor would give (secret treasure). */
  tierBonus?: number;
  /** Force a base item. */
  base?: string;
}

/**
 * Create a random piece of equipment for a dungeon depth and return its item id
 * (common items reuse the base id; magic ones are registered as new items).
 */
export function randomGear(depth: number, rng: () => number, rarity: LootRarity = rollRarity(depth, rng), opts: GearOptions = {}): string {
  const base = opts.base ? item(opts.base) : pickBase(rollTier(depth, rng, opts.tierBonus ?? 0), opts.cls === undefined ? rollOwner(rng) : opts.cls, rng);
  if (rarity === 'common') return base.id;
  const pool = affixPool(base, []);
  const count = Math.min(pool.length, rarity === 'rare' ? 2 : 1);
  const chosen: Affix[] = [];
  while (chosen.length < count) {
    const a = pick(pool, rng);
    if (!chosen.includes(a)) chosen.push(a);
  }
  const bonus: Partial<Record<StatKey, number>> = { ...base.bonus };
  const boost = rarity === 'cursed' ? 2 : rarity === 'rare' ? 1.15 : 1;
  for (const a of chosen) bonus[a.key] = (bonus[a.key] ?? 0) + magnitude(a, depth, rng, boost);
  const words: (readonly [string, string, string, string])[] = chosen.map((a) => a.adj);
  const affixes: StatKey[] = chosen.map((a) => a.key);
  let curse: StatKey | undefined;
  if (rarity === 'cursed') {
    const c = pick(CURSES.filter((x) => !chosen.some((a) => a.key === x.key)), rng);
    bonus[c.key] = (bonus[c.key] ?? 0) - magnitude({ ...c, perDepth: 0.5 }, depth, rng);
    curse = c.key;
    words.unshift(CURSED_ADJ);
  }
  const def: ItemDef = {
    ...base,
    id: `${base.id}~${++serial}`,
    name: nameWith(base, words),
    bonus,
    rarity,
    base: base.id,
    cursed: rarity === 'cursed' || undefined,
    description: rarity === 'cursed' ? `${base.description} От него веет холодом — надев, уже не снимешь.` : base.description,
  };
  variantInfo.set(def.id, { affixes, curse });
  registerItem(def);
  return def.id;
}

/** Which affixes (and curse) a generated item carries: enchanting and purifying build on them. */
const variantInfo = new Map<string, { affixes: StatKey[]; curse?: StatKey; purified?: boolean }>();

/** Affixes on an item (none for hand-made ones). */
export function affixesOf(id: string): StatKey[] {
  return [...(variantInfo.get(id)?.affixes ?? [])];
}

/** How many more affixes enchanting can add: an item holds two at most. */
export function enchantRoom(id: string): number {
  const d = item(id);
  if (d.material || d.thrown || !d.slot || d.cursed || d.unique || !d.tier) return 0;
  return Math.max(0, 2 - affixesOf(id).length);
}

/** Rebuild a variant of `base` with these affixes and bonuses (enchanting, purifying). */
function rebuild(id: string, affixes: StatKey[], bonus: Partial<Record<StatKey, number>>, purified: boolean): string {
  const d = item(id);
  const base = item(d.base ?? d.id);
  // Once purified, always "purified" (enchanting it later keeps the word).
  purified ||= variantInfo.get(id)?.purified ?? false;
  const words: (readonly [string, string, string, string])[] = affixes.map((k) => AFFIXES.find((a) => a.key === k)!.adj);
  if (purified) words.unshift(PURIFIED_ADJ);
  const rarity: LootRarity = affixes.length >= 2 ? 'rare' : affixes.length === 1 ? 'uncommon' : 'common';
  const def: ItemDef = {
    ...base,
    id: `${base.id}~${++serial}`,
    name: nameWith(base, words),
    bonus,
    rarity,
    base: base.id,
    cursed: undefined,
    description: purified ? `${base.description} Проклятие снято на алтаре.` : base.description,
  };
  if (purified) def.unique = undefined;
  variantInfo.set(def.id, { affixes, purified });
  registerItem(def);
  return def.id;
}

/** A copy of the item with one more random affix suited to it (enchanting). Null if it cannot take one. */
export function enchantItem(id: string, depth: number, rng: () => number): string | null {
  if (!enchantRoom(id)) return null;
  const d = item(id);
  const base = item(d.base ?? d.id);
  const have = affixesOf(id);
  const pool = affixPool(base, have);
  if (!pool.length) return null;
  const a = pick(pool, rng);
  const bonus: Partial<Record<StatKey, number>> = { ...d.bonus };
  bonus[a.key] = (bonus[a.key] ?? 0) + magnitude(a, depth, rng, have.length ? 1.15 : 1);
  return rebuild(id, [...have, a.key], bonus, false);
}

/** A copy of a cursed item without its curse: the drained stat comes back, the rest stays. */
export function purifyItem(id: string): string | null {
  const d = item(id);
  if (!d.cursed) return null;
  const info = variantInfo.get(id);
  const base = item(d.base ?? d.id);
  const bonus: Partial<Record<StatKey, number>> = {};
  for (const [k, v] of Object.entries(d.bonus ?? {}) as [StatKey, number][]) {
    // Rolled curses drained one stat: it returns to the base item's value. Hand-made cursed
    // things lose every drawback.
    const value = info?.curse === k ? base.bonus?.[k] ?? 0 : !info && v < 0 ? 0 : v;
    if (value) bonus[k] = value;
  }
  const out = rebuild(id, info?.affixes ?? [], bonus, true);
  const def = item(out);
  // The blade's thirst goes with the curse.
  if (def.bloodthirsty) registerItem({ ...def, bloodthirsty: undefined });
  return out;
}

/** Potions: mostly health. */
export function randomConsumable(rng: () => number, depth = 1): string {
  const r = rng();
  if (depth >= 3 && r < 0.12) return rng() < 0.6 ? 'potion_health_big' : 'potion_mana_big';
  if (r < 0.2) return pick(['bread', 'cheese', 'dried_meat'], rng);
  if (depth >= 2 && r < 0.28) return pick(['fire_bomb', 'frost_bomb', 'poison_flask', 'holy_water'], rng);
  return rng() < 0.62 ? 'potion_health' : 'potion_mana';
}

// ------------------------------------------------------------- drops & finds

/** One line of a loot table: an item, its chance, and how many. */
export interface Drop {
  item: string;
  chance: number;
  n?: [number, number];
  /** Only from this floor on. */
  minDepth?: number;
}

function rollTable(table: readonly Drop[], depth: number, rng: () => number): string[] {
  const out: string[] = [];
  for (const d of table) {
    if ((d.minDepth ?? 1) > depth || rng() >= d.chance) continue;
    const [lo, hi] = d.n ?? [1, 1];
    const n = lo + Math.floor(rng() * (hi - lo + 1));
    for (let i = 0; i < n; i++) out.push(d.item);
  }
  return out;
}

/** What each monster leaves for crafting (on top of the potion or gear it may carry). */
export const MONSTER_LOOT: Readonly<Record<MonsterKind, readonly Drop[]>> = {
  rat: [{ item: 'hide', chance: 0.6 }, { item: 'fang', chance: 0.15 }],
  slime: [{ item: 'slime_gel', chance: 0.85, n: [1, 2] }, { item: 'mana_crystal', chance: 0.06 }],
  cultist: [{ item: 'cloth', chance: 0.7, n: [1, 2] }, { item: 'arcane_dust', chance: 0.25 }, { item: 'dark_essence', chance: 0.1 }, { item: 'herb', chance: 0.2 }],
  zombie: [{ item: 'cloth', chance: 0.45 }, { item: 'bone', chance: 0.35 }, { item: 'dark_essence', chance: 0.04 }],
  skeleton: [{ item: 'bone', chance: 0.8, n: [1, 2] }, { item: 'iron_ore', chance: 0.15 }, { item: 'arcane_dust', chance: 0.08 }],
  troll: [{ item: 'troll_hide', chance: 0.75 }, { item: 'fang', chance: 0.5, n: [1, 2] }, { item: 'bone', chance: 0.3 }],
  spider: [{ item: 'web', chance: 0.8, n: [1, 3] }, { item: 'venom', chance: 0.45 }, { item: 'mana_crystal', chance: 0.1 }],
  succubus: [{ item: 'dark_essence', chance: 1, n: [2, 3] }, { item: 'arcane_dust', chance: 1, n: [2, 3] }, { item: 'amethyst', chance: 0.5 }, { item: 'ruby', chance: 0.5 }],
};

/** A slain monster's crafting drops. */
export function monsterLoot(kind: MonsterKind, depth: number, rng: () => number): string[] {
  const out = rollTable(MONSTER_LOOT[kind], depth, rng);
  // Any creature may have swallowed a gem.
  if (rng() < 0.03) out.push(pick(['ruby', 'sapphire', 'emerald', 'amethyst'], rng));
  return out;
}

/** Things to search in the dungeon: barrels, crates, sacks, urns, coffins, bookshelves. */
export type ContainerKind = 'barrel' | 'crate' | 'sack' | 'urn' | 'coffin' | 'bookshelf';

const CONTAINER_LOOT: Readonly<Record<ContainerKind, readonly Drop[]>> = {
  barrel: [{ item: 'wood', chance: 0.5, n: [1, 2] }, { item: 'coal', chance: 0.35, n: [1, 2] }, { item: 'herb', chance: 0.2 }, { item: 'flask', chance: 0.3 }, { item: 'dried_meat', chance: 0.12 }, { item: 'sulfur', chance: 0.15, minDepth: 2 }],
  crate: [{ item: 'wood', chance: 0.6, n: [1, 2] }, { item: 'iron_ore', chance: 0.3 }, { item: 'cloth', chance: 0.3 }, { item: 'flask', chance: 0.25 }, { item: 'bread', chance: 0.12 }, { item: 'pickaxe', chance: 0.04 }, { item: 'fire_bomb', chance: 0.06, minDepth: 2 }],
  sack: [{ item: 'herb', chance: 0.45, n: [1, 2] }, { item: 'mushroom', chance: 0.35, n: [1, 2] }, { item: 'cloth', chance: 0.3 }, { item: 'bread', chance: 0.2 }, { item: 'cheese', chance: 0.12 }],
  urn: [{ item: 'bone', chance: 0.5, n: [1, 2] }, { item: 'arcane_dust', chance: 0.25 }, { item: 'flask', chance: 0.2 }, { item: 'potion_health', chance: 0.12 }, { item: 'amethyst', chance: 0.05 }, { item: 'sapphire', chance: 0.05 }],
  coffin: [{ item: 'bone', chance: 0.7, n: [1, 3] }, { item: 'cloth', chance: 0.4 }, { item: 'dark_essence', chance: 0.08 }, { item: 'holy_water', chance: 0.06 }],
  bookshelf: [{ item: 'arcane_dust', chance: 0.45 }, { item: 'cloth', chance: 0.25 }, { item: 'mana_crystal', chance: 0.12 }],
};

/** What a container holds (may be nothing). Coffins and bookshelves sometimes hold gear or a scroll. */
export function containerLoot(kind: ContainerKind, depth: number, rng: () => number): string[] {
  const out = rollTable(CONTAINER_LOOT[kind], depth, rng);
  if (kind === 'coffin' && rng() < 0.15) out.push(randomGear(depth, rng));
  if (kind === 'bookshelf' && rng() < 0.12) out.push(pickBase(rollTier(depth, rng), 'mage', rng).id);
  if (kind === 'crate' && rng() < 0.06) out.push(randomConsumable(rng, depth));
  return out;
}

/** Things to gather: ore veins and crystals on walls, mushrooms, herbs, bones and webs on the floor. */
export type NodeKind = 'iron_vein' | 'coal_vein' | 'silver_vein' | 'deep_vein' | 'sulfur_vein' | 'crystal' | 'mushrooms' | 'glowcaps' | 'herbs' | 'bones' | 'webs';

/** Wall-mounted nodes (the rest lie on the floor). */
export const WALL_NODES: ReadonlySet<NodeKind> = new Set(['iron_vein', 'coal_vein', 'silver_vein', 'deep_vein', 'sulfur_vein', 'crystal']);

/** Veins give one more ore to a party carrying a pickaxe. */
export const ORE_NODES: ReadonlySet<NodeKind> = new Set(['iron_vein', 'coal_vein', 'silver_vein', 'deep_vein', 'sulfur_vein']);

const NODE_YIELD: Readonly<Record<NodeKind, readonly Drop[]>> = {
  iron_vein: [{ item: 'iron_ore', chance: 1, n: [2, 3] }, { item: 'coal', chance: 0.25 }],
  coal_vein: [{ item: 'coal', chance: 1, n: [2, 3] }],
  silver_vein: [{ item: 'silver_ore', chance: 1, n: [1, 2] }, { item: 'amethyst', chance: 0.08 }],
  deep_vein: [{ item: 'deep_ore', chance: 1, n: [1, 2] }, { item: 'sapphire', chance: 0.08 }],
  sulfur_vein: [{ item: 'sulfur', chance: 1, n: [2, 3] }],
  crystal: [{ item: 'mana_crystal', chance: 1, n: [1, 2] }, { item: 'emerald', chance: 0.07 }, { item: 'sapphire', chance: 0.07 }, { item: 'ruby', chance: 0.05 }],
  mushrooms: [{ item: 'mushroom', chance: 1, n: [2, 3] }],
  glowcaps: [{ item: 'glowcap', chance: 1, n: [1, 3] }],
  herbs: [{ item: 'herb', chance: 1, n: [2, 3] }],
  bones: [{ item: 'bone', chance: 1, n: [2, 3] }, { item: 'fang', chance: 0.12 }],
  webs: [{ item: 'web', chance: 1, n: [2, 3] }, { item: 'venom', chance: 0.12 }],
};

/** What gathering a node gives. */
export function nodeYield(kind: NodeKind, depth: number, rng: () => number, pickaxe: boolean): string[] {
  const out = rollTable(NODE_YIELD[kind], depth, rng);
  if (pickaxe && ORE_NODES.has(kind)) out.push(NODE_YIELD[kind][0].item);
  return out;
}
