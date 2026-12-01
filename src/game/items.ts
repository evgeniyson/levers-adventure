export type EquipSlot = 'hand' | 'head' | 'body' | 'feet' | 'finger' | 'neck';

export interface ItemDef {
  id: string;
  name: string;
  /** File name in public/assets/items (without extension). */
  icon: string;
  slot: EquipSlot | null;
  description: string;
  damage?: [number, number];
  armor?: number;
  heal?: number;
  mana?: number;
  cursed?: boolean;
  twoHanded?: boolean;
}

const defs: ItemDef[] = [
  { id: 'sword', name: 'Меч', icon: 'sword', slot: 'hand', description: 'Простой стальной меч.', damage: [3, 7] },
  { id: 'axe', name: 'Топор', icon: 'axe', slot: 'hand', description: 'Тяжёлый топор с зазубренным лезвием.', damage: [4, 9] },
  { id: 'dagger', name: 'Кинжал', icon: 'dagger', slot: 'hand', description: 'Короткий, но быстрый клинок.', damage: [2, 5] },
  { id: 'bow', name: 'Лук', icon: 'bow', slot: 'hand', description: 'Бьёт из заднего ряда.', damage: [3, 6], twoHanded: true },
  { id: 'shield', name: 'Щит', icon: 'shield', slot: 'hand', description: 'Окованный деревянный щит.', armor: 3 },
  { id: 'helmet', name: 'Шлем', icon: 'helmet', slot: 'head', description: 'Закрытый стальной шлем.', armor: 2 },
  { id: 'chainmail', name: 'Кольчуга', icon: 'chainmail', slot: 'body', description: 'Звенит при каждом шаге.', armor: 4 },
  { id: 'boots', name: 'Сапоги', icon: 'boots', slot: 'feet', description: 'Крепкие походные сапоги.', armor: 1 },
  { id: 'ring', name: 'Кольцо с рубином', icon: 'ring', slot: 'finger', description: 'Тёплое на ощупь.' },
  { id: 'amulet', name: 'Амулет', icon: 'amulet', slot: 'neck', description: 'В камне мерцает холодный свет.' },
  { id: 'potion_health', name: 'Зелье здоровья', icon: 'potion_health', slot: null, description: 'Восстанавливает здоровье.', heal: 20 },
  { id: 'potion_mana', name: 'Зелье маны', icon: 'potion_mana', slot: null, description: 'Восстанавливает ману.', mana: 15 },
  { id: 'key', name: 'Железный ключ', icon: 'key', slot: null, description: 'Подходит к какому-то замку.' },
  { id: 'scroll', name: 'Свиток', icon: 'scroll', slot: 'hand', description: 'Неразборчивые руны.' },
  {
    id: 'cursed_sword',
    name: 'Шёпчущий клинок',
    icon: 'cursed_sword',
    slot: 'hand',
    description: 'Огромная сила. Но он не хочет, чтобы его отпускали.',
    damage: [7, 14],
    cursed: true,
  },
];

export const ITEMS: ReadonlyMap<string, ItemDef> = new Map(defs.map((d) => [d.id, d]));

export function item(id: string): ItemDef {
  const d = ITEMS.get(id);
  if (!d) throw new Error(`Unknown item ${id}`);
  return d;
}
