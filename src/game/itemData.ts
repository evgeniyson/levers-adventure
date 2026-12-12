import type { AttackDef, Element, Family, HeroClass, ItemDef, StatKey, Weight } from './items';
import type { ItemSound } from './sounds';

/**
 * Every hand-made item in the game: four lines of class gear (more than thirty pieces for each
 * hero), shared gear, consumables and crafting materials. Weapon numbers come from their family
 * and quality step (tier); armour and trinkets are written out one by one.
 */

type Bonus = Partial<Record<StatKey, number>>;
type Gender = 'm' | 'f' | 'n' | 'p';

/** Damage grows with the quality step. */
const TIER_DAMAGE = [1, 1.35, 1.75, 2.2, 2.7] as const;

type WeaponFamily = Extract<
  Family,
  | 'axe' | 'greataxe' | 'hammer' | 'maul' | 'throwing_axe' | 'sword' | 'greatsword' | 'mace' | 'spear'
  | 'dagger' | 'knives' | 'bow' | 'longbow' | 'crossbow' | 'scroll' | 'wand' | 'staff' | 'pickaxe'
>;

interface WeaponSpec {
  damage: [number, number];
  attack: AttackDef;
  twoHanded?: boolean;
  pierce?: number;
  reach?: boolean;
  sound: ItemSound;
}

/** Step-1 numbers of every weapon family. */
const WEAPON: Readonly<Record<WeaponFamily, WeaponSpec>> = {
  axe: { damage: [4, 9], attack: { kind: 'melee', cooldown: 3 }, sound: 'item_metal' },
  greataxe: { damage: [7, 15], attack: { kind: 'melee', cooldown: 3.9 }, twoHanded: true, sound: 'item_metal' },
  hammer: { damage: [4, 8], attack: { kind: 'melee', cooldown: 3 }, pierce: 1, sound: 'item_metal' },
  maul: { damage: [8, 16], attack: { kind: 'melee', cooldown: 4.2 }, twoHanded: true, pierce: 2, sound: 'item_metal' },
  throwing_axe: { damage: [3, 7], attack: { kind: 'ranged', cooldown: 2.4, range: 3 }, sound: 'item_metal' },
  sword: { damage: [3, 7], attack: { kind: 'melee', cooldown: 2.4 }, sound: 'item_metal' },
  greatsword: { damage: [6, 13], attack: { kind: 'melee', cooldown: 3.4 }, twoHanded: true, sound: 'item_metal' },
  mace: { damage: [3, 8], attack: { kind: 'melee', cooldown: 2.7 }, pierce: 1, sound: 'item_metal' },
  spear: { damage: [4, 9], attack: { kind: 'melee', cooldown: 3 }, twoHanded: true, reach: true, sound: 'item_wood' },
  dagger: { damage: [2, 5], attack: { kind: 'melee', cooldown: 1.6 }, sound: 'item_metal' },
  knives: { damage: [2, 5], attack: { kind: 'ranged', cooldown: 1.8, range: 4 }, sound: 'item_metal' },
  bow: { damage: [3, 6], attack: { kind: 'ranged', cooldown: 2.8, range: 6 }, twoHanded: true, sound: 'item_wood' },
  longbow: { damage: [4, 8], attack: { kind: 'ranged', cooldown: 3.2, range: 7 }, twoHanded: true, sound: 'item_wood' },
  crossbow: { damage: [6, 11], attack: { kind: 'ranged', cooldown: 4.2, range: 6 }, twoHanded: true, pierce: 2, sound: 'item_wood' },
  scroll: { damage: [4, 8], attack: { kind: 'spell', cooldown: 3.2, mana: 4, range: 6 }, sound: 'item_paper' },
  wand: { damage: [2, 5], attack: { kind: 'spell', cooldown: 1.9, mana: 2, range: 5 }, sound: 'item_wood' },
  staff: { damage: [6, 12], attack: { kind: 'spell', cooldown: 3.6, mana: 6, range: 7 }, twoHanded: true, sound: 'item_wood' },
  pickaxe: { damage: [2, 6], attack: { kind: 'melee', cooldown: 2.8 }, sound: 'item_metal' },
};

interface Extra {
  gender?: Gender;
  bonus?: Bonus;
  element?: Element;
  cls?: HeroClass;
  recipe?: Record<string, number>;
}

function weapon(id: string, name: string, family: WeaponFamily, tier: number, cls: HeroClass | undefined, description: string, extra: Extra = {}): ItemDef {
  const w = WEAPON[family];
  const k = TIER_DAMAGE[tier - 1];
  const attack: AttackDef = { ...w.attack };
  if (attack.mana) attack.mana = Math.round(attack.mana * (1 + 0.15 * (tier - 1)));
  const def: ItemDef = {
    id,
    name,
    icon: id,
    slot: 'hand',
    sound: w.sound,
    description,
    damage: [Math.round(w.damage[0] * k), Math.round(w.damage[1] * k)],
    attack,
    family,
    tier,
    cls,
    ...extra,
  };
  if (w.twoHanded) def.twoHanded = true;
  if (w.reach) def.reach = true;
  if (w.pierce) def.pierce = w.pierce + Math.floor((tier - 1) / 2);
  return def;
}

const SLOT_OF: Partial<Record<Family, ItemDef['slot']>> = {
  shield: 'hand', buckler: 'hand', parry: 'hand', orb: 'hand', tome: 'hand',
  helm: 'head', hood: 'head', hat: 'head', mask: 'head', circlet: 'head',
  plate: 'body', jerkin: 'body', robe: 'body',
  gauntlets: 'hands', gloves: 'hands',
  boots: 'feet', cloak: 'back', quiver: 'back',
  ring: 'finger', amulet: 'neck',
};

const SOUND_OF: Partial<Record<Family, ItemSound>> = {
  shield: 'item_wood', buckler: 'item_metal', parry: 'item_metal', orb: 'item_glass', tome: 'item_paper',
  helm: 'item_metal', hood: 'item_leather', hat: 'item_leather', mask: 'item_leather', circlet: 'item_gem',
  jerkin: 'item_leather', robe: 'item_leather', gloves: 'item_leather', gauntlets: 'item_metal',
  boots: 'item_leather', cloak: 'item_leather', quiver: 'item_leather', ring: 'item_gem', amulet: 'item_gem',
};

/** Armour by weight, unless the piece says otherwise. */
const WEIGHT_OF: Readonly<Record<HeroClass, Weight>> = { warrior: 'heavy', knight: 'heavy', ranger: 'light', mage: 'cloth' };

/** A worn or off-hand piece. */
function gear(
  id: string,
  name: string,
  family: Family,
  tier: number,
  cls: HeroClass | undefined,
  armor: number,
  bonus: Bonus,
  description: string,
  extra: Extra & { weight?: Weight; sound?: ItemSound } = {},
): ItemDef {
  const { weight, sound, ...rest } = extra;
  const def: ItemDef = {
    id,
    name,
    icon: id,
    slot: SLOT_OF[family]!,
    sound: sound ?? (family === 'plate' ? (weight === 'light' ? 'item_chain' : 'item_metal') : SOUND_OF[family] ?? 'item_metal'),
    description,
    family,
    tier,
    cls,
    ...rest,
  };
  if (armor) def.armor = armor;
  if (Object.keys(bonus).length) def.bonus = bonus;
  const w = weight ?? (cls ? WEIGHT_OF[cls] : undefined);
  if (w && ['helm', 'hood', 'hat', 'mask', 'plate', 'jerkin', 'robe', 'gauntlets', 'gloves', 'boots'].includes(family)) def.weight = w;
  return def;
}

function material(id: string, name: string, family: Family, sound: ItemSound, gender: Gender, description: string): ItemDef {
  return { id, name, icon: id, slot: null, sound, description, family, material: true, gender };
}

// ------------------------------------------------------------------ warrior

const WARRIOR: ItemDef[] = [
  { id: 'axe', name: 'Топор', icon: 'axe', slot: 'hand', sound: 'item_metal', description: 'Тяжёлый топор с зазубренным лезвием.', damage: [4, 9], attack: { kind: 'melee', cooldown: 3 }, family: 'axe', tier: 1, cls: 'warrior' },
  weapon('bearded_axe', 'Бородовидный топор', 'axe', 2, 'warrior', 'Длинная «борода» лезвия цепляет щиты и края доспехов.', { bonus: { accuracy: 5 } }),
  weapon('dwarf_axe', 'Дварфийский топор', 'axe', 3, 'warrior', 'Идеально уравновешен. На обухе клеймо горной кузни.', { bonus: { vit: 1 } }),
  weapon('rune_axe', 'Рунный топор', 'axe', 4, 'warrior', 'Руны на лезвии гудят перед ударом, как гроза в шахте.', { element: 'shock' }),
  weapon('king_axe', 'Топор Горного короля', 'axe', 5, 'warrior', 'Им короновали вождей. Лезвие не тупится уже триста лет.', { bonus: { str: 2, hp: 10 } }),
  weapon('greataxe', 'Секира', 'greataxe', 2, 'warrior', 'Двуручная. Один взмах — и проход свободен.', { gender: 'f' }),
  weapon('executioner_axe', 'Палаческая секира', 'greataxe', 4, 'warrior', 'Широкое лезвие тянет руки вниз, а врагов — в могилу.', { gender: 'f', bonus: { damage: 2 } }),
  weapon('hammer', 'Молот', 'hammer', 1, 'warrior', 'Дробит кости и доспехи: часть брони врага не спасает.'),
  weapon('war_hammer', 'Боевой молот', 'hammer', 3, 'warrior', 'Клюв с обратной стороны пробивает латы насквозь.', { bonus: { str: 1 } }),
  weapon('sledge', 'Кувалда', 'maul', 2, 'warrior', 'Двуручная. Шахтёрский инструмент, ставший оружием.', { gender: 'f' }),
  weapon('thunder_maul', 'Громовой молот', 'maul', 5, 'warrior', 'Удар отзывается раскатом грома под сводами.', { element: 'shock', bonus: { str: 2 } }),
  weapon('throwing_axe', 'Метательный топор', 'throwing_axe', 2, 'warrior', 'Бросок на три клетки — и топор сам возвращается в руку.'),
  gear('round_shield', 'Круглый щит', 'shield', 1, 'warrior', 2, { hp: 4 }, 'Липовые доски, железный умбон, ремни из бычьей кожи.'),
  gear('spiked_shield', 'Шипастый щит', 'shield', 3, 'warrior', 4, { thorns: 2 }, 'Кто бьёт по нему — сам натыкается на шипы.'),
  gear('dwarf_shield', 'Дварфийский щит', 'shield', 5, 'warrior', 6, { vit: 2 }, 'Окован глубинной сталью. Выдержит обвал.'),
  gear('horned_helm', 'Рогатый шлем', 'helm', 1, 'warrior', 2, { str: 1 }, 'Турьи рога и железный обод. Враги видят их издалека.'),
  gear('dwarf_helm', 'Дварфийский шлем', 'helm', 2, 'warrior', 3, {}, 'Глухой, с наносником и бармицей.'),
  gear('berserker_helm', 'Шлем берсерка', 'helm', 3, 'warrior', 3, { str: 2, evasion: -2 }, 'Внутри пахнет кровью и яростью.'),
  gear('king_helm', 'Шлем Горного короля', 'helm', 5, 'warrior', 4, { str: 2, vit: 1 }, 'Венчает голову того, кто ведёт кланы в бой.'),
  gear('hide_armor', 'Доспех из шкур', 'jerkin', 1, 'warrior', 3, { hp: 5 }, 'Грубые шкуры, нашитые на кожаную основу.', { weight: 'light', recipe: { hide: 3, leather: 1 } }),
  gear('scale_mail', 'Чешуйчатый доспех', 'plate', 2, 'warrior', 5, { evasion: -2 }, 'Сотни стальных пластин, как чешуя ящера.'),
  gear('dwarf_plate', 'Дварфийская броня', 'plate', 3, 'warrior', 6, { vit: 1, evasion: -2 }, 'Тяжела, как наковальня, и так же надёжна.', { gender: 'f' }),
  gear('rune_plate', 'Рунные латы', 'plate', 5, 'warrior', 8, { str: 1, vit: 2 }, 'Руны на нагруднике светятся, когда рядом враг.', { gender: 'p' }),
  gear('leather_gauntlets', 'Кожаные рукавицы', 'gloves', 1, 'warrior', 1, { str: 1 }, 'Толстая кожа, нашитые железные бляхи.', { gender: 'p', weight: 'light' }),
  gear('berserker_gauntlets', 'Рукавицы берсерка', 'gauntlets', 3, 'warrior', 1, { str: 2, speed: 5 }, 'Руки в них сами просятся в бой.', { gender: 'p' }),
  gear('iron_boots', 'Окованные сапоги', 'boots', 2, 'warrior', 2, { evasion: -1 }, 'Носки окованы железом. Удобно пинать двери.', { gender: 'p' }),
  gear('king_boots', 'Сапоги Горного короля', 'boots', 4, 'warrior', 2, { vit: 2 }, 'Твёрдо стоят на любом камне.', { gender: 'p' }),
  gear('fur_cloak', 'Меховой плащ', 'cloak', 1, 'warrior', 0, { hp: 6 }, 'Тёплый, тяжёлый, пахнет дымом стоянок.', { recipe: { hide: 4 } }),
  gear('troll_cloak', 'Плащ из шкуры тролля', 'cloak', 3, 'warrior', 1, { hp: 12, vit: 1 }, 'Шкура тролля до сих пор пытается зарастить дыры.', { recipe: { troll_hide: 2, leather: 1, ruby: 1 } }),
  gear('rage_ring', 'Кольцо ярости', 'ring', 2, 'warrior', 0, { str: 2 }, 'Тяжёлое железное кольцо с красной искрой внутри.', { gender: 'n' }),
  gear('blood_ring', 'Кольцо крови', 'ring', 4, 'warrior', 0, { str: 2, hp: 10 }, 'Тёплое, будто живое. Пульсирует в такт сердцу.', { gender: 'n' }),
  gear('fang_necklace', 'Клык на шнурке', 'amulet', 1, 'warrior', 0, { str: 1, hp: 4 }, 'Клык первого зверя, убитого голыми руками.', { recipe: { fang: 2, leather: 1 } }),
  gear('chieftain_amulet', 'Амулет вождя', 'amulet', 3, 'warrior', 0, { str: 2, vit: 1 }, 'Знак власти над кланом: золото и рубин.'),
];

// ------------------------------------------------------------------- knight

const KNIGHT: ItemDef[] = [
  { id: 'sword', name: 'Меч', icon: 'sword', slot: 'hand', sound: 'item_metal', description: 'Простой стальной меч.', damage: [3, 7], attack: { kind: 'melee', cooldown: 2.4 }, family: 'sword', tier: 1, cls: 'knight' },
  weapon('longsword', 'Длинный меч', 'sword', 2, 'knight', 'Длинная гарда и долы на клинке. Меч настоящего рыцаря.', { bonus: { accuracy: 5 } }),
  weapon('knight_sword', 'Рыцарский меч', 'sword', 3, 'knight', 'Его вручают в день посвящения вместе с клятвой.', { bonus: { vit: 1 } }),
  weapon('blessed_blade', 'Освящённый клинок', 'sword', 4, 'knight', 'Освящён в храме у моря. Нежить его боится.', { element: 'holy' }),
  weapon('dawn_blade', 'Клинок рассвета', 'sword', 5, 'knight', 'Светится бледным золотом, как небо перед восходом.', { element: 'holy', bonus: { vit: 2 } }),
  weapon('greatsword', 'Двуручный меч', 'greatsword', 2, 'knight', 'Почти в рост человека. Держать двумя руками.'),
  weapon('flamberge', 'Фламберг', 'greatsword', 4, 'knight', 'Волнистый клинок рвёт раны и оставляет за собой огонь.', { element: 'fire' }),
  weapon('mace', 'Булава', 'mace', 1, 'knight', 'Шипастое навершие на железной рукояти. Сминает доспехи.', { gender: 'f' }),
  weapon('morning_star', 'Моргенштерн', 'mace', 3, 'knight', 'Утренняя звезда: шар в шипах, что гасит чужие жизни.'),
  weapon('spear', 'Копьё', 'spear', 1, 'knight', 'Достаёт врага и из второго ряда.', { gender: 'n' }),
  weapon('halberd', 'Алебарда', 'spear', 3, 'knight', 'Топор, крюк и пика на одном древке. Бьёт и из второго ряда.', { gender: 'f' }),
  weapon('glaive', 'Глефа', 'spear', 5, 'knight', 'Изогнутое лезвие на длинном древке, освящённое у алтаря.', { gender: 'f', element: 'holy', bonus: { accuracy: 5 } }),
  gear('kite_shield', 'Каплевидный щит', 'shield', 2, 'knight', 4, { evasion: 1 }, 'Длинный щит всадника, с гербом на лицевой стороне.'),
  gear('tower_shield', 'Башенный щит', 'shield', 3, 'knight', 6, { evasion: -3 }, 'Стена, которую носят с собой.'),
  gear('dawn_shield', 'Щит рассвета', 'shield', 5, 'knight', 6, { vit: 2, hp: 10 }, 'Солнечный диск на щите горит даже в полной тьме.'),
  gear('mail_coif', 'Кольчужный капюшон', 'helm', 1, 'knight', 2, {}, 'Мелкие кольца закрывают голову и шею.'),
  gear('bascinet', 'Бацинет', 'helm', 2, 'knight', 3, {}, 'Острый шлем с поднимающимся забралом.'),
  gear('great_helm', 'Большой шлем', 'helm', 3, 'knight', 4, { accuracy: -3 }, 'Глухое ведро из стали. Узкая прорезь, зато голова цела.'),
  gear('paladin_helm', 'Шлем паладина', 'helm', 5, 'knight', 5, { vit: 2, wil: 1 }, 'Серебряные крылья по бокам и молитва на ободе.'),
  gear('gambeson', 'Стёганка', 'jerkin', 1, 'knight', 2, { hp: 6 }, 'Толстая стёганая куртка. Её носят под доспехом и вместо него.', { gender: 'f', weight: 'cloth', recipe: { cloth: 3, leather: 1 } }),
  gear('brigandine', 'Бригантина', 'plate', 2, 'knight', 5, {}, 'Стальные пластины, приклёпанные к суконной основе.', { gender: 'f' }),
  gear('plate_armor', 'Латы', 'plate', 3, 'knight', 7, { evasion: -3 }, 'Сплошная сталь от шеи до колен.', { gender: 'p' }),
  gear('paladin_plate', 'Латы паладина', 'plate', 5, 'knight', 9, { vit: 2, evasion: -2 }, 'Белая сталь с золотой гравировкой. Светлеет рядом с нежитью.', { gender: 'p' }),
  gear('mail_gloves', 'Кольчужные перчатки', 'gauntlets', 1, 'knight', 1, {}, 'Кольчуга на кожаной подкладке.', { gender: 'p' }),
  gear('plate_gauntlets', 'Латные перчатки', 'gauntlets', 3, 'knight', 2, { vit: 1 }, 'Каждый палец — отдельная пластина.', { gender: 'p' }),
  gear('plate_boots', 'Латные сапоги', 'boots', 2, 'knight', 2, { evasion: -1 }, 'Гремят на каждом шагу, зато ноги целы.', { gender: 'p' }),
  gear('paladin_sabatons', 'Сабатоны паладина', 'boots', 4, 'knight', 3, { vit: 1 }, 'Стальные башмаки с серебряными шпорами.', { gender: 'p' }),
  gear('heraldic_cloak', 'Плащ с гербом', 'cloak', 1, 'knight', 0, { vit: 1, hp: 4 }, 'Синее сукно, белый лев на спине.', { recipe: { cloth: 3 } }),
  gear('royal_mantle', 'Королевская мантия', 'cloak', 4, 'knight', 0, { vit: 2, wil: 1, hp: 8 }, 'Подбита горностаем. Дарована за спасение короны.', { gender: 'f', recipe: { silk: 3, hide: 2, amethyst: 1, arcane_dust: 1, mana_crystal: 1 } }),
  gear('oath_ring', 'Перстень клятвы', 'ring', 2, 'knight', 0, { vit: 2 }, 'На печатке выбиты слова присяги.'),
  gear('warden_ring', 'Перстень стража', 'ring', 4, 'knight', 0, { vit: 2, armor: 2 }, 'Носили хранители ворот. Не дрогнули ни разу.'),
  gear('holy_medallion', 'Священный медальон', 'amulet', 1, 'knight', 0, { vit: 1, wil: 1 }, 'Серебряный знак солнца на цепочке.'),
  gear('reliquary', 'Реликварий', 'amulet', 3, 'knight', 0, { vit: 2, hp: 10 }, 'Под стеклом — осколок щита древнего святого.'),
];

// ------------------------------------------------------------------- ranger

const RANGER: ItemDef[] = [
  { id: 'bow', name: 'Лук', icon: 'bow', slot: 'hand', sound: 'item_wood', description: 'Бьёт издалека, даже из заднего ряда.', damage: [3, 6], twoHanded: true, attack: { kind: 'ranged', cooldown: 2.8, range: 6 }, family: 'bow', tier: 1, cls: 'ranger' },
  weapon('hunting_bow', 'Охотничий лук', 'bow', 2, 'ranger', 'Тугой, из рога и ясеня. Бьёт оленя на бегу.'),
  weapon('longbow', 'Длинный лук', 'longbow', 3, 'ranger', 'В рост стрелка. Стрела летит на семь клеток.'),
  weapon('elven_bow', 'Эльфийский лук', 'longbow', 4, 'ranger', 'Лёгкий как ветка и тугой как струна арфы.', { bonus: { dex: 2 } }),
  weapon('moon_bow', 'Лук лунного света', 'longbow', 5, 'ranger', 'Стрелы из него оставляют в воздухе иней.', { element: 'frost' }),
  weapon('crossbow', 'Арбалет', 'crossbow', 2, 'ranger', 'Медленный, но болт пробивает броню.'),
  weapon('heavy_crossbow', 'Тяжёлый арбалет', 'crossbow', 4, 'ranger', 'Взводится воротом. Болт проходит доспех насквозь.'),
  { id: 'dagger', name: 'Кинжал', icon: 'dagger', slot: 'hand', sound: 'item_metal', description: 'Короткий, но быстрый клинок.', damage: [2, 5], attack: { kind: 'melee', cooldown: 1.6 }, family: 'dagger', tier: 1, cls: 'ranger' },
  weapon('stiletto', 'Стилет', 'dagger', 2, 'ranger', 'Узкий трёхгранный клинок ищет щели в доспехах.', { bonus: { accuracy: 5 } }),
  weapon('venom_dagger', 'Отравленный кинжал', 'dagger', 3, 'ranger', 'Желобок на клинке всегда влажный от яда.', { element: 'poison' }),
  weapon('shadow_blade', 'Клинок тени', 'dagger', 5, 'ranger', 'Его не видно в темноте — только чувствуется.', { bonus: { dex: 2, evasion: 5 } }),
  weapon('throwing_knives', 'Метательные ножи', 'knives', 2, 'ranger', 'Связка ножей: бьют на четыре клетки из любого ряда.', { gender: 'p' }),
  gear('buckler', 'Баклер', 'buckler', 1, 'ranger', 1, { evasion: 4 }, 'Маленький круглый щит. Им отводят удары, а не ловят.'),
  gear('parrying_dagger', 'Дага', 'parry', 3, 'ranger', 0, { evasion: 6, accuracy: 3 }, 'Кинжал для левой руки: отбивает клинки.', { gender: 'f' }),
  gear('elven_buckler', 'Эльфийский баклер', 'buckler', 4, 'ranger', 2, { evasion: 6, dex: 1 }, 'Выточен из сердцевины лунного дуба.'),
  gear('hood', 'Капюшон', 'hood', 1, 'ranger', 1, { evasion: 2 }, 'Тёмно-зелёное сукно. Прячет лицо в тени.'),
  gear('ranger_mask', 'Маска следопыта', 'mask', 2, 'ranger', 1, { accuracy: 5 }, 'Кожаная полумаска: ничто не отвлекает от цели.', { gender: 'f' }),
  gear('shadow_hood', 'Капюшон теней', 'hood', 3, 'ranger', 2, { evasion: 4 }, 'В нём трудно разглядеть даже лицо.'),
  gear('elven_circlet', 'Эльфийский венец', 'circlet', 5, 'ranger', 2, { dex: 2, accuracy: 5 }, 'Серебряные листья, сплетённые в обруч.'),
  gear('leather_jacket', 'Кожаная куртка', 'jerkin', 1, 'ranger', 2, { evasion: 2 }, 'Мягкая, не скрипит и не стесняет движений.', { gender: 'f' }),
  gear('studded_leather', 'Проклёпанная кожа', 'jerkin', 2, 'ranger', 3, { evasion: 2 }, 'Кожаный доспех с рядами стальных заклёпок.', { gender: 'f' }),
  gear('elven_mail', 'Эльфийская кольчуга', 'plate', 3, 'ranger', 4, { evasion: 3 }, 'Тонкие кольца из лунного серебра. Почти невесома.', { gender: 'f', weight: 'light', recipe: { silver_ingot: 3, leather: 1, emerald: 1 } }),
  gear('shadow_armor', 'Доспех теней', 'jerkin', 5, 'ranger', 5, { dex: 1, evasion: 6 }, 'Чёрная кожа, поглощающая свет.'),
  gear('archer_bracers', 'Наручи лучника', 'gloves', 1, 'ranger', 0, { accuracy: 5 }, 'Тетива больше не бьёт по руке.', { gender: 'p' }),
  gear('hunter_gloves', 'Перчатки охотника', 'gloves', 3, 'ranger', 1, { accuracy: 6, speed: 5 }, 'Тонкие пальцы, грубые ладони.', { gender: 'p' }),
  gear('soft_boots', 'Мягкие сапоги', 'boots', 1, 'ranger', 0, { evasion: 3 }, 'Шаг в них не слышно даже на камне.', { gender: 'p' }),
  gear('elven_boots', 'Эльфийские сапоги', 'boots', 3, 'ranger', 1, { dex: 1, evasion: 5 }, 'Не оставляют следов ни в пыли, ни в снегу.', { gender: 'p' }),
  gear('quiver', 'Колчан', 'quiver', 1, 'ranger', 0, { dex: 1, accuracy: 4 }, 'Стрелы всегда под рукой — носится за спиной.'),
  gear('enchanted_quiver', 'Зачарованный колчан', 'quiver', 3, 'ranger', 0, { dex: 2, accuracy: 6 }, 'Стрелы в нём сами ложатся в пальцы.'),
  gear('ranger_cloak', 'Плащ следопыта', 'cloak', 4, 'ranger', 0, { dex: 1, evasion: 6 }, 'Пёстрый, как лесная подстилка. Сливается с тенью.', { recipe: { silk: 2, leather: 2, emerald: 1, mana_crystal: 1, arcane_dust: 1 } }),
  gear('wind_ring', 'Кольцо ветра', 'ring', 2, 'ranger', 0, { dex: 2, evasion: 2 }, 'Внутри камня кружится крохотный вихрь.', { gender: 'n' }),
  gear('eagle_ring', 'Кольцо орла', 'ring', 4, 'ranger', 0, { dex: 2, accuracy: 6 }, 'Видишь дальше, чем можешь дотянуться.', { gender: 'n' }),
  gear('feather_pendant', 'Подвеска из пера', 'amulet', 1, 'ranger', 0, { dex: 1, evasion: 2 }, 'Перо совы на кожаном шнурке.', { gender: 'f', recipe: { leather: 1, bone: 1 } }),
  gear('forest_amulet', 'Амулет леса', 'amulet', 3, 'ranger', 0, { dex: 2, hp: 6 }, 'Изумруд в оправе из живой лозы.'),
];

// --------------------------------------------------------------------- mage

const MAGE: ItemDef[] = [
  { id: 'scroll', name: 'Свиток', icon: 'scroll', slot: 'hand', sound: 'item_paper', description: 'Огненная искра: бьёт издалека, тратит ману.', damage: [4, 8], attack: { kind: 'spell', cooldown: 3.2, mana: 4, range: 6 }, family: 'scroll', tier: 1, cls: 'mage', element: 'fire' },
  weapon('frost_scroll', 'Свиток льда', 'scroll', 2, 'mage', 'Ледяное копьё сковывает врага холодом.', { element: 'frost' }),
  weapon('storm_scroll', 'Свиток молний', 'scroll', 3, 'mage', 'Молния не замечает ни щитов, ни доспехов.', { element: 'shock' }),
  weapon('wand', 'Волшебная палочка', 'wand', 1, 'mage', 'Быстрые искры чистой магии. Мало маны, мало урона.', { gender: 'f', element: 'arcane' }),
  weapon('fire_wand', 'Жезл огня', 'wand', 2, 'mage', 'Наконечник раскалён добела.', { element: 'fire' }),
  weapon('frost_wand', 'Жезл холода', 'wand', 3, 'mage', 'Покрыт инеем даже в жару.', { element: 'frost' }),
  weapon('storm_wand', 'Жезл бури', 'wand', 4, 'mage', 'Между зубцами навершия пляшут искры.', { element: 'shock' }),
  weapon('staff', 'Посох', 'staff', 1, 'mage', 'Двуручный. Сильные заклинания и запас маны.', { element: 'arcane', bonus: { mp: 4 } }),
  weapon('fire_staff', 'Огненный посох', 'staff', 2, 'mage', 'В навершии тлеет уголь, что не гаснет никогда.', { element: 'fire' }),
  weapon('frost_staff', 'Ледяной посох', 'staff', 3, 'mage', 'Вокруг него воздух звенит от мороза.', { element: 'frost', bonus: { mp: 6 } }),
  weapon('storm_staff', 'Посох бури', 'staff', 4, 'mage', 'В кристалле на вершине заперта гроза.', { element: 'shock', bonus: { wil: 1 } }),
  weapon('archmage_staff', 'Посох архимага', 'staff', 5, 'mage', 'Им владел глава Звёздной коллегии.', { element: 'arcane', bonus: { wil: 3, mp: 12 } }),
  gear('orb', 'Хрустальная сфера', 'orb', 1, 'mage', 0, { wil: 1, mp: 6 }, 'В её глубине плавают огоньки. Держать во второй руке.', { gender: 'f', recipe: { mana_crystal: 2, flask: 1 } }),
  gear('tome', 'Фолиант', 'tome', 2, 'mage', 0, { wil: 2, mp: 4 }, 'Учебник заклинаний с пометками на полях.'),
  gear('grimoire', 'Гримуар', 'tome', 4, 'mage', 0, { wil: 3, mp: 8 }, 'Переплёт тёплый, а страницы шепчут.'),
  gear('wizard_hat', 'Остроконечная шляпа', 'hat', 1, 'mage', 0, { mp: 4 }, 'Широкие поля, звёзды по тулье.', { gender: 'f' }),
  gear('sorcerer_hood', 'Капюшон чародея', 'hood', 2, 'mage', 1, { wil: 1, mp: 4 }, 'Глубокий капюшон с серебряной вышивкой.'),
  gear('sage_circlet', 'Венец мудреца', 'circlet', 3, 'mage', 0, { wil: 2, mp: 6 }, 'Тонкий обруч с сапфиром во лбу.', { recipe: { silver_ingot: 1, sapphire: 1, mana_crystal: 1 } }),
  gear('astral_crown', 'Корона звездочёта', 'circlet', 5, 'mage', 1, { wil: 3, mp: 10 }, 'Над зубцами висят крошечные огни созвездий.', { gender: 'f', recipe: { silver_ingot: 2, sapphire: 2, arcane_dust: 2, dark_essence: 1 } }),
  gear('robe', 'Мантия', 'robe', 1, 'mage', 1, { mp: 6 }, 'Простая шерстяная мантия ученика.', { gender: 'f' }),
  gear('sorcerer_robe', 'Мантия чародея', 'robe', 2, 'mage', 1, { wil: 1, mp: 8 }, 'Синий шёлк, расшитый рунами.', { gender: 'f' }),
  gear('elemental_robe', 'Мантия стихий', 'robe', 3, 'mage', 2, { wil: 2, mp: 10 }, 'Ткань переливается то огнём, то льдом.', { gender: 'f' }),
  gear('starry_robe', 'Звёздная мантия', 'robe', 5, 'mage', 3, { wil: 3, mp: 14 }, 'Ночное небо, сотканное в ткань.', { gender: 'f' }),
  gear('silk_gloves', 'Шёлковые перчатки', 'gloves', 1, 'mage', 0, { mp: 4, speed: 5 }, 'Пальцы в них скользят по рунам свитка.', { gender: 'p' }),
  gear('sorcerer_gloves', 'Перчатки чародея', 'gloves', 3, 'mage', 0, { wil: 1, mp: 6, speed: 5 }, 'Вышитые знаки на ладонях светятся при касании.', { gender: 'p' }),
  gear('sandals', 'Сандалии', 'boots', 1, 'mage', 0, { evasion: 2, mp: 2 }, 'Лёгкие, удобные. Холодно, зато быстро.', { gender: 'p' }),
  gear('wanderer_boots', 'Сапоги странника', 'boots', 3, 'mage', 1, { wil: 1, evasion: 3 }, 'Исходили полмира и не протёрлись.', { gender: 'p' }),
  gear('sorcerer_cloak', 'Плащ чародея', 'cloak', 1, 'mage', 0, { mp: 6 }, 'Тёмно-синий, с капюшоном и застёжкой-полумесяцем.', { recipe: { cloth: 3 } }),
  gear('star_cloak', 'Плащ звёзд', 'cloak', 4, 'mage', 0, { wil: 2, mp: 10 }, 'По подкладке медленно плывут звёзды.', { recipe: { silk: 3, sapphire: 1, mana_crystal: 1, arcane_dust: 1 } }),
  gear('spell_ring', 'Кольцо чар', 'ring', 1, 'mage', 0, { wil: 1, mp: 6 }, 'Тонкое серебро с голубым камнем.', { gender: 'n' }),
  gear('archmage_ring', 'Кольцо архимага', 'ring', 4, 'mage', 0, { wil: 3, mp: 8 }, 'Знак высшей ступени Звёздной коллегии.', { gender: 'n' }),
  gear('talisman', 'Талисман', 'amulet', 2, 'mage', 0, { wil: 2, mp: 4 }, 'Костяная пластина с вырезанной руной защиты.', { recipe: { bone: 2, mana_crystal: 1, silver_ingot: 1 } }),
  gear('storm_eye', 'Око бури', 'amulet', 4, 'mage', 0, { wil: 2, mp: 10, accuracy: 5 }, 'Камень, в котором вечно сверкают молнии.', { gender: 'n' }),
];

// ------------------------------------------------------------------- shared

const SHARED: ItemDef[] = [
  { id: 'shield', name: 'Щит', icon: 'shield', slot: 'hand', sound: 'item_wood', description: 'Окованный деревянный щит.', armor: 3, bonus: { evasion: 2 }, family: 'shield', tier: 1 },
  { id: 'helmet', name: 'Шлем', icon: 'helmet', slot: 'head', sound: 'item_metal', description: 'Закрытый стальной шлем.', armor: 2, family: 'helm', tier: 1, weight: 'heavy' },
  { id: 'chainmail', name: 'Кольчуга', icon: 'chainmail', slot: 'body', sound: 'item_chain', description: 'Звенит при каждом шаге.', armor: 4, bonus: { evasion: -2 }, gender: 'f', family: 'plate', tier: 1, weight: 'heavy' },
  { id: 'boots', name: 'Сапоги', icon: 'boots', slot: 'feet', sound: 'item_leather', description: 'Крепкие походные сапоги.', armor: 1, bonus: { evasion: 3 }, gender: 'p', family: 'boots', tier: 1, weight: 'light' },
  { id: 'ring', name: 'Кольцо с рубином', icon: 'ring', slot: 'finger', sound: 'item_gem', description: 'Тёплое на ощупь.', bonus: { vit: 1, hp: 4 }, gender: 'n', family: 'ring', tier: 1, recipe: { silver_ingot: 1, ruby: 1 } },
  { id: 'amulet', name: 'Амулет', icon: 'amulet', slot: 'neck', sound: 'item_gem', description: 'В камне мерцает холодный свет.', bonus: { wil: 2, mp: 4 }, family: 'amulet', tier: 1, recipe: { silver_ingot: 1, mana_crystal: 1 } },
  gear('sapphire_ring', 'Кольцо с сапфиром', 'ring', 2, undefined, 0, { wil: 1, mp: 6 }, 'Синий камень, холодный как горный ручей.', { gender: 'n', recipe: { silver_ingot: 1, sapphire: 1 } }),
  gear('emerald_ring', 'Кольцо с изумрудом', 'ring', 2, undefined, 0, { dex: 1, evasion: 3 }, 'Зелёный камень пахнет лесом после дождя.', { gender: 'n', recipe: { silver_ingot: 1, emerald: 1 } }),
  gear('amethyst_ring', 'Кольцо с аметистом', 'ring', 2, undefined, 0, { str: 1, hp: 6 }, 'Фиолетовый камень хранит от дурмана и слабости.', { gender: 'n', recipe: { silver_ingot: 1, amethyst: 1 } }),
  weapon('pickaxe', 'Кирка', 'pickaxe', 1, undefined, 'С ней из рудной жилы выходит на одну руду больше. В крайнем случае — оружие.', { gender: 'f' }),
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
    family: 'sword',
    tier: 3,
    unique: true,
  },
  { ...gear('cursed_crown', 'Корона безумия', 'hat', 3, undefined, 1, { wil: 4, mp: 15, hp: -10 }, 'Дарует голоса, что подсказывают заклинания. И не умолкают.', { gender: 'f', weight: 'cloth' }), cursed: true, rarity: 'cursed', unique: true },
  { ...gear('hunger_ring', 'Кольцо голода', 'ring', 3, undefined, 0, { str: 3, speed: 10, hp: -12 }, 'Сила приходит сразу. Голод — чуть позже.', { gender: 'n' }), cursed: true, rarity: 'cursed', unique: true },
  { id: 'key', name: 'Железный ключ', icon: 'key', slot: null, sound: 'item_metal', description: 'Подходит к какому-то замку.', family: 'key' },
];

// -------------------------------------------------------------- consumables

const drink = (id: string, name: string, family: 'potion' | 'elixir' | 'food', description: string, effect: Partial<ItemDef>, gender: Gender = 'n'): ItemDef => ({
  id,
  name,
  icon: id,
  slot: null,
  sound: family === 'food' ? 'item_leather' : 'item_glass',
  description,
  family,
  gender,
  ...effect,
});

const bomb = (id: string, name: string, element: Element, damage: [number, number], description: string, gender: Gender = 'f'): ItemDef => ({
  id,
  name,
  icon: id,
  slot: 'hand',
  sound: 'item_glass',
  description,
  family: 'bomb',
  gender,
  damage,
  element,
  thrown: true,
  splash: true,
  attack: { kind: 'ranged', cooldown: 1.5, range: 5 },
});

const CONSUMABLES: ItemDef[] = [
  { id: 'potion_health', name: 'Зелье здоровья', icon: 'potion_health', slot: null, sound: 'item_glass', description: 'Восстанавливает здоровье.', heal: 20, gender: 'n', family: 'potion' },
  drink('potion_health_big', 'Большое зелье здоровья', 'potion', 'Густое, алое, пахнет железом и мёдом.', { heal: 45 }),
  { id: 'potion_mana', name: 'Зелье маны', icon: 'potion_mana', slot: null, sound: 'item_glass', description: 'Восстанавливает ману.', mana: 15, gender: 'n', family: 'potion' },
  drink('potion_mana_big', 'Большое зелье маны', 'potion', 'Синее, светится в темноте и звенит, если встряхнуть.', { mana: 35 }),
  drink('potion_rejuv', 'Зелье восстановления', 'potion', 'Возвращает и силы, и ману.', { heal: 25, mana: 20 }),
  drink('elixir_str', 'Эликсир силы', 'elixir', 'Навсегда прибавляет 1 к силе того, кто выпьет.', { perm: { str: 1 }, rarity: 'rare' }, 'm'),
  drink('elixir_dex', 'Эликсир ловкости', 'elixir', 'Навсегда прибавляет 1 к ловкости того, кто выпьет.', { perm: { dex: 1 }, rarity: 'rare' }, 'm'),
  drink('elixir_vit', 'Эликсир стойкости', 'elixir', 'Навсегда прибавляет 1 к выносливости того, кто выпьет.', { perm: { vit: 1 }, rarity: 'rare' }, 'm'),
  drink('elixir_wil', 'Эликсир воли', 'elixir', 'Навсегда прибавляет 1 к воле того, кто выпьет.', { perm: { wil: 1 }, rarity: 'rare' }, 'm'),
  drink('bread', 'Хлеб', 'food', 'Чёрствый, но сытный.', { heal: 8 }, 'm'),
  drink('cheese', 'Сыр', 'food', 'Головка твёрдого горного сыра.', { heal: 10 }, 'm'),
  drink('dried_meat', 'Вяленое мясо', 'food', 'Жёсткое, солёное, надолго утоляет голод.', { heal: 12 }),
  drink('mushroom_stew', 'Грибная похлёбка', 'food', 'Горячая, с пещерными грибами. Греет и проясняет голову.', { heal: 15, mana: 8 }, 'f'),
  bomb('fire_bomb', 'Огненная бомба', 'fire', [8, 14], 'Бросить на пять клеток: взрыв поджигает цель и задевает соседей.'),
  bomb('frost_bomb', 'Ледяная бомба', 'frost', [6, 10], 'Бросить на пять клеток: осколки льда замедляют врагов.'),
  bomb('poison_flask', 'Ядовитая склянка', 'poison', [4, 8], 'Бросить на пять клеток: облако яда травит всех рядом с целью.'),
  bomb('holy_water', 'Святая вода', 'holy', [6, 12], 'Жжёт нежить и демонов. На алтаре снимает проклятия.'),
];

// ---------------------------------------------------------------- materials

const MATERIALS: ItemDef[] = [
  material('iron_ore', 'Железная руда', 'ore', 'item_metal', 'f', 'Рыжий камень с вкраплениями металла. Плавится в кузне.'),
  material('silver_ore', 'Серебряная руда', 'ore', 'item_metal', 'f', 'Светлые прожилки в тёмной породе.'),
  material('deep_ore', 'Глубинная руда', 'ore', 'item_metal', 'f', 'Тёмно-синяя, тяжёлая, тёплая. Встречается только глубоко.'),
  material('coal', 'Уголь', 'ore', 'item_wood', 'm', 'Топливо для кузни и начинка для бомб.'),
  material('sulfur', 'Сера', 'ore', 'item_gem', 'f', 'Жёлтые кристаллы с едким запахом. Нужна для огненных бомб.'),
  material('iron_ingot', 'Железный слиток', 'ingot', 'item_metal', 'm', 'Основа простого оружия и доспехов.'),
  material('steel_ingot', 'Стальной слиток', 'ingot', 'item_metal', 'm', 'Железо, закалённое углём. Для оружия получше.'),
  material('silver_ingot', 'Серебряный слиток', 'ingot', 'item_metal', 'm', 'Для колец, амулетов и святой воды.'),
  material('deep_ingot', 'Глубинный слиток', 'ingot', 'item_metal', 'm', 'Металл глубин: из него куют лучшее снаряжение.'),
  material('hide', 'Шкурка', 'hide', 'item_leather', 'f', 'Сырая шкура зверя. Две шкурки — одна кожа.'),
  material('leather', 'Кожа', 'hide', 'item_leather', 'f', 'Выделанная кожа для доспехов, ремней и рукоятей.'),
  material('troll_hide', 'Шкура тролля', 'hide', 'item_leather', 'f', 'Толстая и упругая. Говорят, сама затягивает порезы.'),
  material('web', 'Паутина', 'fiber', 'item_paper', 'f', 'Липкие нити паука. Из трёх мотков прядут шёлк.'),
  material('silk', 'Шёлк', 'fiber', 'item_paper', 'm', 'Прочная паучья ткань для мантий и тетив.'),
  material('cloth', 'Ткань', 'fiber', 'item_paper', 'f', 'Обрывки сукна и холста.'),
  material('bone', 'Кость', 'bone', 'item_wood', 'f', 'Крепкая старая кость.'),
  material('fang', 'Клык', 'bone', 'item_wood', 'm', 'Острый клык крупного зверя.'),
  material('wood', 'Древесина', 'wood', 'item_wood', 'f', 'Доски и брусья для рукоятей, луков и щитов.'),
  material('herb', 'Целебная трава', 'herb', 'item_leather', 'f', 'Растёт во влажных углах подземелья. Основа зелий здоровья.'),
  material('mushroom', 'Пещерный гриб', 'herb', 'item_leather', 'm', 'Съедобный. Почти.'),
  material('glowcap', 'Светящийся гриб', 'herb', 'item_leather', 'm', 'Светится голубым. Основа зелий маны.'),
  material('slime_gel', 'Слизь', 'gel', 'item_glass', 'f', 'Студенистые остатки слизня. Связывает зелья.'),
  material('venom', 'Паучий яд', 'gel', 'item_glass', 'm', 'Капля, от которой немеют пальцы.'),
  material('flask', 'Склянка', 'flask', 'item_glass', 'f', 'Пустая склянка. Остаётся от выпитых зелий.'),
  material('mana_crystal', 'Мана-кристалл', 'crystal', 'item_gem', 'm', 'Кристалл, в котором застыла магия.'),
  material('ruby', 'Рубин', 'gem', 'item_gem', 'm', 'Камень воинов.'),
  material('sapphire', 'Сапфир', 'gem', 'item_gem', 'm', 'Камень магов.'),
  material('emerald', 'Изумруд', 'gem', 'item_gem', 'm', 'Камень следопытов.'),
  material('amethyst', 'Аметист', 'gem', 'item_gem', 'm', 'Камень рыцарей.'),
  material('arcane_dust', 'Магическая пыль', 'dust', 'item_gem', 'f', 'Остаётся от разобранных волшебных вещей. Нужна для чар.'),
  material('dark_essence', 'Тёмная эссенция', 'dust', 'item_gem', 'f', 'Сгусток тьмы из культистов и проклятых вещей.'),
];

/** Every hand-made item: class lines first (warrior, knight, ranger, mage), then the rest. */
export const CATALOG: readonly ItemDef[] = [...WARRIOR, ...KNIGHT, ...RANGER, ...MAGE, ...SHARED, ...CONSUMABLES, ...MATERIALS];
