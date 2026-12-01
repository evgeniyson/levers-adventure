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
  voice: 'm' | 'f';
}

/** All recruitable heroes. The first four form the starting party. */
export const HEROES: readonly HeroDef[] = [
  { id: 'torvik', name: 'Торвик', title: 'Дварф, воин', portrait: 'dwarf', maxHp: 48, maxMp: 6, hands: ['axe', 'shield'], voice: 'm' },
  { id: 'isolde', name: 'Изольда', title: 'Человек, рыцарь', portrait: 'knight', maxHp: 42, maxMp: 12, hands: ['sword', 'shield'], voice: 'f' },
  { id: 'lioren', name: 'Лиорен', title: 'Эльф, следопыт', portrait: 'elf', maxHp: 32, maxMp: 14, hands: ['bow', null], voice: 'm' },
  { id: 'aldric', name: 'Альдрик', title: 'Человек, маг', portrait: 'wizard', maxHp: 24, maxMp: 30, hands: ['dagger', 'scroll'], voice: 'm' },
  { id: 'lissa', name: 'Лисса', title: 'Человек, воровка', portrait: 'rogue', maxHp: 30, maxMp: 10, hands: ['dagger', 'dagger'], voice: 'f' },
  { id: 'brann', name: 'Бранн', title: 'Человек, ветеран', portrait: 'veteran', maxHp: 44, maxMp: 4, hands: ['sword', 'shield'], voice: 'm' },
  { id: 'morven', name: 'Морвен', title: 'Человек, некромант', portrait: 'necromancer', maxHp: 26, maxMp: 28, hands: ['dagger', 'scroll'], voice: 'm' },
  { id: 'agatha', name: 'Агата', title: 'Человек, жрица', portrait: 'priestess', maxHp: 30, maxMp: 24, hands: [null, 'scroll'], voice: 'f' },
];

export interface HeroState {
  def: HeroDef;
  hp: number;
  mp: number;
  hands: [string | null, string | null];
  /** Game time when each hand can attack again, and that hand's last cooldown length. */
  ready: [number, number];
  cooldown: [number, number];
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
    return {
      def,
      hp: def.maxHp,
      mp: def.maxMp,
      hands: [...def.hands] as [string | null, string | null],
      ready: [0, 0] as [number, number],
      cooldown: [1, 1] as [number, number],
    };
  });
  const bag: (string | null)[] = new Array(BAG_SIZE).fill(null);
  bag[0] = 'potion_health';
  return { heroes, bag };
}
