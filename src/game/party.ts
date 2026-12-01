import { ITEMS } from './items';

export interface HeroDef {
  id: string;
  name: string;
  /** Race + class, shown under the name. */
  title: string;
  /** File name in public/assets/portraits (without extension). */
  portrait: string;
  maxHp: number;
  maxMp: number;
  hands: [string | null, string | null];
}

/** All recruitable heroes. The first four form the starting party. */
export const HEROES: readonly HeroDef[] = [
  { id: 'torvik', name: 'Торвик', title: 'Дварф, воин', portrait: 'dwarf', maxHp: 48, maxMp: 6, hands: ['axe', 'shield'] },
  { id: 'isolde', name: 'Изольда', title: 'Человек, рыцарь', portrait: 'knight', maxHp: 42, maxMp: 12, hands: ['sword', 'shield'] },
  { id: 'lioren', name: 'Лиорен', title: 'Эльф, следопыт', portrait: 'elf', maxHp: 32, maxMp: 14, hands: ['bow', null] },
  { id: 'aldric', name: 'Альдрик', title: 'Человек, маг', portrait: 'wizard', maxHp: 24, maxMp: 30, hands: ['dagger', 'scroll'] },
  { id: 'lissa', name: 'Лисса', title: 'Человек, воровка', portrait: 'rogue', maxHp: 30, maxMp: 10, hands: ['dagger', 'dagger'] },
  { id: 'brann', name: 'Бранн', title: 'Человек, ветеран', portrait: 'veteran', maxHp: 44, maxMp: 4, hands: ['sword', 'shield'] },
  { id: 'morven', name: 'Морвен', title: 'Человек, некромант', portrait: 'necromancer', maxHp: 26, maxMp: 28, hands: ['dagger', 'scroll'] },
  { id: 'agatha', name: 'Агата', title: 'Человек, жрица', portrait: 'priestess', maxHp: 30, maxMp: 24, hands: [null, 'scroll'] },
];

export interface HeroState {
  def: HeroDef;
  hp: number;
  mp: number;
  hands: [string | null, string | null];
}

export const BAG_SIZE = 32;

export interface PartyState {
  /** Formation order: 0 front-left, 1 front-right, 2 back-left, 3 back-right. */
  heroes: HeroState[];
  bag: (string | null)[];
}

export function createParty(ids: readonly string[] = ['torvik', 'isolde', 'lioren', 'aldric']): PartyState {
  const heroes = ids.map((id) => {
    const def = HEROES.find((h) => h.id === id);
    if (!def) throw new Error(`Unknown hero ${id}`);
    for (const it of def.hands) if (it && !ITEMS.has(it)) throw new Error(`Unknown item ${it}`);
    return { def, hp: def.maxHp, mp: def.maxMp, hands: [...def.hands] as [string | null, string | null] };
  });
  const bag: (string | null)[] = new Array(BAG_SIZE).fill(null);
  const loot = ['potion_health', 'potion_health', 'potion_mana', 'key', 'helmet', 'chainmail', 'boots', 'ring', 'amulet', 'cursed_sword'];
  const slots = [0, 1, 2, 7, 9, 10, 17, 20, 22, 30];
  loot.forEach((id, i) => (bag[slots[i]] = id));
  return { heroes, bag };
}
