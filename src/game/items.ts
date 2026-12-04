import type { ItemSound } from './sounds';

export type EquipSlot = 'hand' | 'head' | 'body' | 'feet' | 'finger' | 'neck';

/** Stats an item can raise or lower while worn. */
export type StatKey = 'str' | 'dex' | 'vit' | 'wil' | 'hp' | 'mp' | 'armor' | 'evasion' | 'accuracy' | 'damage' | 'speed';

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
}

const defs: ItemDef[] = [
  { id: 'sword', name: 'Меч', icon: 'sword', slot: 'hand', sound: 'item_metal', description: 'Простой стальной меч.', damage: [3, 7], attack: { kind: 'melee', cooldown: 2.4 } },
  { id: 'axe', name: 'Топор', icon: 'axe', slot: 'hand', sound: 'item_metal', description: 'Тяжёлый топор с зазубренным лезвием.', damage: [4, 9], attack: { kind: 'melee', cooldown: 3 } },
  { id: 'dagger', name: 'Кинжал', icon: 'dagger', slot: 'hand', sound: 'item_metal', description: 'Короткий, но быстрый клинок.', damage: [2, 5], attack: { kind: 'melee', cooldown: 1.6 } },
  { id: 'bow', name: 'Лук', icon: 'bow', slot: 'hand', sound: 'item_wood', description: 'Бьёт издалека, даже из заднего ряда.', damage: [3, 6], twoHanded: true, attack: { kind: 'ranged', cooldown: 2.8, range: 6 } },
  { id: 'shield', name: 'Щит', icon: 'shield', slot: 'hand', sound: 'item_wood', description: 'Окованный деревянный щит.', armor: 3, bonus: { evasion: 2 } },
  { id: 'helmet', name: 'Шлем', icon: 'helmet', slot: 'head', sound: 'item_metal', description: 'Закрытый стальной шлем.', armor: 2 },
  { id: 'chainmail', name: 'Кольчуга', icon: 'chainmail', slot: 'body', sound: 'item_chain', description: 'Звенит при каждом шаге.', armor: 4, bonus: { evasion: -2 }, gender: 'f' },
  { id: 'boots', name: 'Сапоги', icon: 'boots', slot: 'feet', sound: 'item_leather', description: 'Крепкие походные сапоги.', armor: 1, bonus: { evasion: 3 }, gender: 'p' },
  { id: 'ring', name: 'Кольцо с рубином', icon: 'ring', slot: 'finger', sound: 'item_gem', description: 'Тёплое на ощупь.', bonus: { vit: 1, hp: 4 }, gender: 'n' },
  { id: 'amulet', name: 'Амулет', icon: 'amulet', slot: 'neck', sound: 'item_gem', description: 'В камне мерцает холодный свет.', bonus: { wil: 2, mp: 4 } },
  { id: 'potion_health', name: 'Зелье здоровья', icon: 'potion_health', slot: null, sound: 'item_glass', description: 'Восстанавливает здоровье.', heal: 20, gender: 'n' },
  { id: 'potion_mana', name: 'Зелье маны', icon: 'potion_mana', slot: null, sound: 'item_glass', description: 'Восстанавливает ману.', mana: 15, gender: 'n' },
  { id: 'key', name: 'Железный ключ', icon: 'key', slot: null, sound: 'item_metal', description: 'Подходит к какому-то замку.' },
  { id: 'scroll', name: 'Свиток', icon: 'scroll', slot: 'hand', sound: 'item_paper', description: 'Огненная искра: бьёт издалека, тратит ману.', damage: [4, 8], attack: { kind: 'spell', cooldown: 3.2, mana: 4, range: 6 } },
  {
    id: 'cursed_sword',
    sound: 'item_metal',
    name: 'Шёпчущий клинок',
    icon: 'cursed_sword',
    slot: 'hand',
    description: 'Огромная сила. Но он не хочет, чтобы его отпускали.',
    damage: [7, 14],
    cursed: true,
    bloodthirsty: true,
    attack: { kind: 'melee', cooldown: 2.6 },
    bonus: { str: 2, hp: -8 },
    rarity: 'cursed',
  },
];

/** Bare hands: a weak punch for an empty hand. */
export const FISTS: Readonly<{ name: string; damage: [number, number]; attack: AttackDef }> = {
  name: 'Кулаки',
  damage: [1, 2],
  attack: { kind: 'melee', cooldown: 1.6 },
};

const registry = new Map<string, ItemDef>(defs.map((d) => [d.id, d]));
export const ITEMS: ReadonlyMap<string, ItemDef> = registry;

/** The hand-made base items (for loot generation). */
export const BASE_ITEMS: readonly ItemDef[] = defs;

/** Add a generated item (random loot) so it can be referenced by id like any other. */
export function registerItem(def: ItemDef): void {
  registry.set(def.id, def);
}

export function item(id: string): ItemDef {
  const d = ITEMS.get(id);
  if (!d) throw new Error(`Unknown item ${id}`);
  return d;
}
