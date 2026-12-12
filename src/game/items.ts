import { CATALOG } from './itemData';
import type { ItemSound } from './sounds';

/** Where an item goes: a hand, or one of the worn-gear slots. */
export type EquipSlot = 'hand' | 'head' | 'body' | 'feet' | 'finger' | 'neck' | 'hands' | 'back';

/** Stats an item can raise or lower while worn. */
export type StatKey = 'str' | 'dex' | 'vit' | 'wil' | 'hp' | 'mp' | 'armor' | 'evasion' | 'accuracy' | 'damage' | 'speed' | 'thorns';

export const STAT_LABEL: Readonly<Record<StatKey, string>> = {
  str: 'Сила',
  dex: 'Ловкость',
  vit: 'Выносливость',
  wil: 'Воля',
  hp: 'Здоровье',
  mp: 'Мана',
  armor: 'Броня',
  evasion: 'Уклонение',
  accuracy: 'Меткость',
  damage: 'Урон',
  speed: 'Скорость атаки',
  thorns: 'Шипы',
};

/** Stats shown with a % sign. */
export const PERCENT_STATS: ReadonlySet<StatKey> = new Set(['evasion', 'accuracy', 'speed']);

export type Rarity = 'common' | 'uncommon' | 'rare' | 'cursed';

export const RARITY_LABEL: Readonly<Record<Rarity, string>> = {
  common: 'обычный',
  uncommon: 'необычный',
  rare: 'редкий',
  cursed: 'проклятый',
};

/** The four heroes' callings: each has its own line of gear. */
export type HeroClass = 'warrior' | 'knight' | 'ranger' | 'mage';
export const HERO_CLASSES: readonly HeroClass[] = ['warrior', 'knight', 'ranger', 'mage'];

export const CLASS_LABEL: Readonly<Record<HeroClass, string>> = {
  warrior: 'Воин',
  knight: 'Рыцарь',
  ranger: 'Следопыт',
  mage: 'Маг',
};

/** What a blow or a bomb does besides its damage. */
export type Element = 'fire' | 'frost' | 'shock' | 'poison' | 'holy' | 'arcane';

export const ELEMENT_INFO: Readonly<Record<Element, { name: string; effect: string }>> = {
  fire: { name: 'Огонь', effect: 'поджигает: враг горит ещё 3 своих хода' },
  frost: { name: 'Холод', effect: 'замораживает: враг теряет темп' },
  shock: { name: 'Молния', effect: 'пробивает 3 брони' },
  poison: { name: 'Яд', effect: 'отравляет: враг теряет здоровье 4 своих хода' },
  holy: { name: 'Свет', effect: 'урон ×1.5 по нежити и демонам' },
  arcane: { name: 'Чары', effect: 'меткость +10%' },
};

/**
 * What an item is: sets how a hero holds it, how it is drawn and what it is made of.
 * Weapons, off-hand things, worn gear, consumables, tools and crafting materials.
 */
export type Family =
  | 'axe' | 'greataxe' | 'hammer' | 'maul' | 'throwing_axe'
  | 'sword' | 'greatsword' | 'mace' | 'spear'
  | 'dagger' | 'knives' | 'bow' | 'longbow' | 'crossbow'
  | 'scroll' | 'wand' | 'staff'
  | 'shield' | 'buckler' | 'parry' | 'orb' | 'tome'
  | 'helm' | 'hood' | 'hat' | 'mask' | 'circlet' | 'plate' | 'jerkin' | 'robe'
  | 'gauntlets' | 'gloves' | 'boots' | 'cloak' | 'quiver'
  | 'ring' | 'amulet'
  | 'potion' | 'elixir' | 'food' | 'bomb' | 'pickaxe' | 'key'
  | 'ore' | 'ingot' | 'hide' | 'fiber' | 'bone' | 'wood' | 'herb' | 'gel' | 'flask' | 'crystal' | 'gem' | 'dust';

/** How heavy a piece of armour is: decides what it is made of. */
export type Weight = 'heavy' | 'light' | 'cloth';

/** How an item attacks when its hand is tapped. Cooldown is in game ticks (a step = 1). */
export interface AttackDef {
  kind: 'melee' | 'ranged' | 'spell';
  cooldown: number;
  /** Mana per cast (spells). */
  mana?: number;
  /** Cells reached by ranged attacks and spells. */
  range?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  /** File name in public/assets/items (without extension). */
  icon: string;
  slot: EquipSlot | null;
  description: string;
  /** Sound when picked up or moved. */
  sound: ItemSound;
  damage?: [number, number];
  armor?: number;
  heal?: number;
  mana?: number;
  cursed?: boolean;
  twoHanded?: boolean;
  attack?: AttackDef;
  /** Wielding it drinks the wielder's blood: 1 HP per strike. */
  bloodthirsty?: boolean;
  /** Extra stats while worn in its slot (or held, for hand items). */
  bonus?: Partial<Record<StatKey, number>>;
  rarity?: Rarity;
  /** Grammatical gender of the name: masculine, feminine, neuter, plural. */
  gender?: 'm' | 'f' | 'n' | 'p';
  /** Base item a generated variant was made from. */
  base?: string;
  /** Whose gear it is: that hero masters it (+1 to the hero's main attribute while used). */
  cls?: HeroClass;
  /** Quality step 1–5: deeper floors drop higher steps, and they need better materials. */
  tier?: number;
  family?: Family;
  /** Armour weight (made of metal, leather or cloth). */
  weight?: Weight;
  /** A crafting material: kept in the materials pouch, not in the bag. */
  material?: boolean;
  element?: Element;
  /** Ignores this much of the target's armour. */
  pierce?: number;
  /** A polearm: strikes from the back row too. */
  reach?: boolean;
  /** Used up when thrown (bombs): the next one of its kind comes from the bag. */
  thrown?: boolean;
  /** Bursts on impact: monsters next to the target take half the damage. */
  splash?: boolean;
  /** Drinking it raises attributes for good (elixirs). */
  perm?: Partial<Record<'str' | 'dex' | 'vit' | 'wil', number>>;
  /** One of a kind: never rolled as random loot. */
  unique?: boolean;
  /** Materials it is crafted from, when the usual recipe for its family does not fit. */
  recipe?: Readonly<Record<string, number>>;
}

/** Bare hands: a weak punch for an empty hand. */
export const FISTS: Readonly<{ name: string; damage: [number, number]; attack: AttackDef }> = {
  name: 'Кулаки',
  damage: [1, 2],
  attack: { kind: 'melee', cooldown: 1.6 },
};

const registry = new Map<string, ItemDef>(CATALOG.map((d) => [d.id, d]));
if (registry.size !== CATALOG.length) throw new Error('Duplicate item id in the catalogue');
export const ITEMS: ReadonlyMap<string, ItemDef> = registry;

/** The hand-made items (for loot, crafting and the art list). */
export const BASE_ITEMS: readonly ItemDef[] = CATALOG;

/** Add a generated item (random loot, an enchanted piece) so it can be referenced by id like any other. */
export function registerItem(def: ItemDef): void {
  registry.set(def.id, def);
}

export function item(id: string): ItemDef {
  const d = ITEMS.get(id);
  if (!d) throw new Error(`Unknown item ${id}`);
  return d;
}

/** The hand-made item a (possibly generated) item comes from. */
export function baseOf(id: string): string {
  return item(id).base ?? id;
}

/** Can a hero drink it (potions, elixirs, food)? */
export function isDrinkable(d: ItemDef): boolean {
  return !!(d.heal || d.mana || d.perm);
}

/** Does drinking it leave an empty flask? */
export function leavesFlask(d: ItemDef): boolean {
  return d.family === 'potion' || d.family === 'elixir';
}
