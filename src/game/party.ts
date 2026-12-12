import { type HeroClass, ITEMS } from './items';
import type { HeroVoice } from './sounds';
import { heroStats } from './stats';

export type AttrKey = 'str' | 'dex' | 'vit' | 'wil';
export type Attributes = Record<AttrKey, number>;

/** Wearable slots besides the two hands. */
export const EQUIP_KEYS = ['head', 'neck', 'body', 'finger', 'feet', 'hands', 'back'] as const;
export type EquipKey = (typeof EQUIP_KEYS)[number];

export const EQUIP_LABEL: Readonly<Record<EquipKey, string>> = {
  head: 'Голова',
  neck: 'Шея',
  body: 'Тело',
  finger: 'Кольцо',
  feet: 'Ноги',
  hands: 'Перчатки',
  back: 'Спина',
};

export interface HeroDef {
  id: string;
  name: string;
  /** Race + class, shown under the name. */
  title: string;
  /** File name in public/assets/portraits (without extension). */
  portrait: string;
  attrs: Attributes;
  /** Attribute that grows by 1 every level (and by 1 for every piece of its own class gear). */
  primary: AttrKey;
  /** Whose gear the hero masters. */
  cls: HeroClass;
  /** Health/mana before attributes: max = base + (vit-10)*3 (or (wil-10)*2) + per level. */
  hpBase: number;
  mpBase: number;
  hpPerLevel: number;
  mpPerLevel: number;
  hands: [string | null, string | null];
  /** Grammatical gender for messages ("готова"). */
  gender: 'm' | 'f';
  /** Whose recorded cries the hero uses, and at what pitch (heroes sharing a voice differ by it). */
  voice: HeroVoice;
  voicePitch?: number;
}

const a = (str: number, dex: number, vit: number, wil: number): Attributes => ({ str, dex, vit, wil });

/** All recruitable heroes. The first four form the starting party. */
export const HEROES: readonly HeroDef[] = [
  { id: 'torvik', name: 'Торвик', title: 'Дварф, воин', portrait: 'dwarf', attrs: a(15, 10, 14, 8), cls: 'warrior', primary: 'str', hpBase: 36, mpBase: 10, hpPerLevel: 8, mpPerLevel: 1, hands: ['axe', 'shield'], gender: 'm', voice: 'torvik' },
  { id: 'isolde', name: 'Изольда', title: 'Человек, рыцарь', portrait: 'knight', attrs: a(13, 11, 13, 10), cls: 'knight', primary: 'vit', hpBase: 33, mpBase: 12, hpPerLevel: 7, mpPerLevel: 2, hands: ['sword', 'shield'], gender: 'f', voice: 'isolde' },
  { id: 'lioren', name: 'Лиорен', title: 'Эльф, следопыт', portrait: 'elf', attrs: a(10, 15, 11, 11), cls: 'ranger', primary: 'dex', hpBase: 29, mpBase: 12, hpPerLevel: 5, mpPerLevel: 2, hands: ['bow', null], gender: 'm', voice: 'lioren' },
  { id: 'aldric', name: 'Альдрик', title: 'Человек, маг', portrait: 'wizard', attrs: a(8, 11, 9, 16), cls: 'mage', primary: 'wil', hpBase: 27, mpBase: 18, hpPerLevel: 4, mpPerLevel: 5, hands: ['dagger', 'scroll'], gender: 'm', voice: 'aldric' },
  { id: 'lissa', name: 'Лисса', title: 'Человек, воровка', portrait: 'rogue', attrs: a(10, 16, 10, 10), cls: 'ranger', primary: 'dex', hpBase: 30, mpBase: 10, hpPerLevel: 5, mpPerLevel: 1, hands: ['dagger', 'dagger'], gender: 'f', voice: 'isolde', voicePitch: 1.1 },
  { id: 'brann', name: 'Бранн', title: 'Человек, ветеран', portrait: 'veteran', attrs: a(14, 12, 13, 8), cls: 'warrior', primary: 'str', hpBase: 35, mpBase: 8, hpPerLevel: 7, mpPerLevel: 1, hands: ['sword', 'shield'], gender: 'm', voice: 'torvik', voicePitch: 0.93 },
  { id: 'morven', name: 'Морвен', title: 'Человек, некромант', portrait: 'necromancer', attrs: a(9, 10, 10, 15), cls: 'mage', primary: 'wil', hpBase: 26, mpBase: 18, hpPerLevel: 4, mpPerLevel: 5, hands: ['dagger', 'scroll'], gender: 'm', voice: 'aldric', voicePitch: 0.9 },
  { id: 'agatha', name: 'Агата', title: 'Человек, жрица', portrait: 'priestess', attrs: a(10, 10, 12, 14), cls: 'mage', primary: 'wil', hpBase: 24, mpBase: 16, hpPerLevel: 5, mpPerLevel: 4, hands: [null, 'scroll'], gender: 'f', voice: 'isolde', voicePitch: 0.94 },
];

export interface HeroState {
  def: HeroDef;
  level: number;
  /** Total experience earned. */
  xp: number;
  hp: number;
  mp: number;
  hands: [string | null, string | null];
  equip: Record<EquipKey, string | null>;
  /** Attributes raised for good (elixirs). */
  perm: Attributes;
  /** Game time when each hand can attack again, and that hand's last cooldown length. */
  ready: [number, number];
  cooldown: [number, number];
}

export const BAG_SIZE = 32;

export interface PartyState {
  /** Formation order: 0 front-left, 1 front-right, 2 back-left, 3 back-right. */
  heroes: HeroState[];
  bag: (string | null)[];
  /** Crafting materials by item id: a pouch of counts, apart from the bag. */
  materials: Record<string, number>;
}

export function newHero(def: HeroDef): HeroState {
  for (const it of def.hands) if (it && !ITEMS.has(it)) throw new Error(`Unknown item ${it}`);
  const hero: HeroState = {
    def,
    level: 1,
    xp: 0,
    hp: 0,
    mp: 0,
    hands: [...def.hands] as [string | null, string | null],
    equip: { head: null, neck: null, body: null, finger: null, feet: null, hands: null, back: null },
    perm: { str: 0, dex: 0, vit: 0, wil: 0 },
    ready: [0, 0],
    cooldown: [1, 1],
  };
  // Start at full health/mana (computed from attributes, without items).
  hero.hp = def.hpBase + (def.attrs.vit - 10) * 3;
  hero.mp = def.mpBase + (def.attrs.wil - 10) * 2;
  return hero;
}

export function createParty(ids: readonly string[] = ['torvik', 'isolde', 'lioren', 'aldric']): PartyState {
  const heroes = ids.map((id) => {
    const def = HEROES.find((h) => h.id === id);
    if (!def) throw new Error(`Unknown hero ${id}`);
    return newHero(def);
  });
  // Everyone sets out at full health and mana, counting what they carry (their own class gear).
  for (const h of heroes) {
    const s = heroStats(h);
    h.hp = s.maxHp;
    h.mp = s.maxMp;
  }
  const bag: (string | null)[] = new Array(BAG_SIZE).fill(null);
  bag[0] = 'potion_health';
  return { heroes, bag, materials: {} };
}
