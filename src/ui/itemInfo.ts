import { CLASS_LABEL, ELEMENT_INFO, item, type ItemDef, PERCENT_STATS, RARITY_LABEL, STAT_LABEL, type StatKey } from '../game/items';
import { EQUIP_KEYS, type EquipKey, type HeroState } from '../game/party';
import { RECIPES } from '../game/recipes';
import { heroStats, weaponStats } from '../game/stats';

export interface InfoLine {
  text: string;
  tone?: 'good' | 'bad' | 'curse' | 'dim' | 'name' | 'rarity';
}

const STAT_ORDER: StatKey[] = ['damage', 'armor', 'str', 'dex', 'vit', 'wil', 'hp', 'mp', 'evasion', 'accuracy', 'speed', 'thorns'];

const ATTR_LABEL = { str: 'Сила', dex: 'Ловкость', vit: 'Выносливость', wil: 'Воля' } as const;

/** Main attribute of each class (mastery raises it). */
const CLASS_ATTR = { warrior: 'силе', knight: 'выносливости', ranger: 'ловкости', mage: 'воле' } as const;

export function signed(n: number, key?: StatKey): string {
  const pct = key && PERCENT_STATS.has(key) ? '%' : '';
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}${pct}`;
}

export function typeLabel(d: ItemDef): string {
  if (d.material) return 'Материал для ремесла — лежит в мешочке';
  if (d.thrown) return 'Метательное — взять в руку и бросить';
  if (d.family === 'pickaxe') return 'Кирка — инструмент и оружие';
  if (d.attack?.kind === 'melee') return d.twoHanded ? 'Двуручное оружие ближнего боя' : 'Оружие ближнего боя';
  if (d.attack?.kind === 'ranged') return d.twoHanded ? 'Двуручное стрелковое оружие' : 'Стрелковое оружие';
  if (d.attack?.kind === 'spell') return d.family === 'staff' ? 'Посох — заклинание' : d.family === 'wand' ? 'Жезл — заклинание' : 'Заклинание';
  if (d.slot === 'hand') {
    if (d.family === 'orb') return 'Сфера — держать в руке';
    if (d.family === 'tome') return 'Фолиант — держать в руке';
    if (d.family === 'parry') return 'Дага — вторая рука';
    return d.armor ? 'Щит' : 'Держать в руке';
  }
  if (d.slot === 'head') return 'Головной убор — слот «Голова»';
  if (d.slot === 'body') return 'Доспех — слот «Тело»';
  if (d.slot === 'feet') return 'Обувь — слот «Ноги»';
  if (d.slot === 'finger') return 'Кольцо — слот «Кольцо»';
  if (d.slot === 'neck') return 'Амулет — слот «Шея»';
  if (d.slot === 'hands') return 'Перчатки — слот «Перчатки»';
  if (d.slot === 'back') return d.family === 'quiver' ? 'Колчан — слот «Спина»' : 'Плащ — слот «Спина»';
  if (d.family === 'food') return 'Еда — съесть: тап по еде, потом по портрету';
  if (d.family === 'elixir') return 'Эликсир — выпить: тап по эликсиру, потом по портрету';
  if (d.heal || d.mana) return 'Зелье — выпить: тап по зелью, потом по портрету';
  if (d.family === 'key') return 'Ключ';
  return 'Предмет';
}

/** Everything an item gives, line by line. With a hero, weapons also show that hero's real damage. */
export function itemLines(id: string, hero?: HeroState): InfoLine[] {
  const d = item(id);
  const lines: InfoLine[] = [{ text: d.name, tone: d.rarity && d.rarity !== 'common' ? 'rarity' : 'name' }];
  lines.push({ text: `${typeLabel(d)}${d.rarity && d.rarity !== 'common' ? ` · ${RARITY_LABEL[d.rarity]}` : ''}`, tone: 'dim' });
  if (d.attack && d.damage) {
    const extra = d.bonus?.damage ?? 0;
    lines.push({ text: `Урон ${d.damage[0] + extra}–${d.damage[1] + extra}` });
    const speed = d.bonus?.speed ?? 0;
    lines.push({ text: `Перезарядка ${+(d.attack.cooldown * (1 - speed / 100)).toFixed(2)} хода` });
    if (d.attack.kind !== 'melee') lines.push({ text: `Дальность ${d.attack.range ?? 6} клеток` });
    if (d.attack.mana) lines.push({ text: `Мана ${d.attack.mana} за удар` });
    if (d.attack.kind === 'melee' && !d.reach) lines.push({ text: 'Бьёт только из переднего ряда', tone: 'dim' });
  }
  if (d.reach) lines.push({ text: 'Древковое: достаёт и из заднего ряда', tone: 'good' });
  if (d.element) lines.push({ text: `${ELEMENT_INFO[d.element].name}: ${ELEMENT_INFO[d.element].effect}`, tone: 'good' });
  if (d.pierce) lines.push({ text: `Пробивает ${d.pierce} брони`, tone: 'good' });
  if (d.splash) lines.push({ text: 'Взрыв: соседи цели получают половину урона', tone: 'good' });
  if (d.thrown) lines.push({ text: 'Тратится при броске: следующий берётся из сумки', tone: 'dim' });
  if (d.twoHanded) lines.push({ text: 'Занимает обе руки', tone: 'dim' });
  if (d.armor) lines.push({ text: `Броня +${d.armor}` });
  for (const k of STAT_ORDER) {
    const v = d.bonus?.[k];
    if (!v) continue;
    lines.push({ text: `${STAT_LABEL[k]} ${signed(v, k)}`, tone: v > 0 ? 'good' : 'bad' });
  }
  if (d.perm) {
    for (const [k, v] of Object.entries(d.perm)) lines.push({ text: `${ATTR_LABEL[k as keyof typeof ATTR_LABEL]} +${v} навсегда`, tone: 'good' });
  }
  if (d.heal) lines.push({ text: `Восстанавливает ${d.heal} здоровья`, tone: 'good' });
  if (d.mana) lines.push({ text: `Восстанавливает ${d.mana} маны`, tone: 'good' });
  if (d.bloodthirsty) lines.push({ text: 'Каждый удар отнимает 1 здоровья у владельца', tone: 'bad' });
  if (d.cursed) lines.push({ text: 'Проклятие: надев, уже не снимешь (очистить — у алтаря чар)', tone: 'curse' });
  if (d.cls) {
    const own = hero ? hero.def.cls === d.cls : null;
    lines.push({
      text: `${CLASS_LABEL[d.cls]}: мастерство +1 к ${CLASS_ATTR[d.cls]}${own === false ? ' (не для этого героя)' : ''}`,
      tone: own === false ? 'dim' : 'good',
    });
  }
  if (d.tier && !d.material) lines.push({ text: `Ступень ${d.tier} из 5`, tone: 'dim' });
  if (d.material) {
    const n = RECIPES.filter((r) => r.mats[d.id]).length;
    if (n) lines.push({ text: `Идёт в ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'рецепт' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'рецепта' : 'рецептов'}`, tone: 'dim' });
  }
  if (hero && d.attack) {
    const hand = hero.hands[0] === id ? 0 : hero.hands[1] === id ? 1 : null;
    const test = { ...hero, hands: [id, hero.hands[1]] as [string | null, string | null] };
    const ws = weaponStats(hand === null ? test : hero, hand ?? 0);
    if (ws) lines.push({ text: `У героя ${hero.def.name}: урон ${ws.min}–${ws.max} (с атрибутами)`, tone: 'good' });
  }
  lines.push({ text: d.description, tone: 'dim' });
  return lines;
}

/** Stat contributions of one item as a flat map (armour included). */
function contribution(id: string | null): Partial<Record<StatKey, number>> {
  if (!id) return {};
  const d = item(id);
  const out: Partial<Record<StatKey, number>> = { ...d.bonus };
  if (d.armor) out.armor = (out.armor ?? 0) + d.armor;
  return out;
}

/** "If you wear this instead of …": stat differences against what the hero wears in that slot. */
export function compareLines(id: string, hero: HeroState): InfoLine[] {
  const d = item(id);
  if (!d.slot || d.slot === 'hand') return [];
  const slot = d.slot as EquipKey;
  if (!EQUIP_KEYS.includes(slot)) return [];
  const worn = hero.equip[slot];
  if (worn === id) return [{ text: `Надето на героя ${hero.def.name}`, tone: 'dim' }];
  const a = contribution(id);
  const b = contribution(worn);
  const lines: InfoLine[] = [{ text: worn ? `Вместо «${item(worn).name}»:` : `Если надеть на героя ${hero.def.name}:`, tone: 'dim' }];
  for (const k of STAT_ORDER) {
    const delta = (a[k] ?? 0) - (b[k] ?? 0);
    if (delta) lines.push({ text: `${STAT_LABEL[k]} ${signed(delta, k)}`, tone: delta > 0 ? 'good' : 'bad' });
  }
  if (lines.length === 1) lines.push({ text: 'Ничего не изменится', tone: 'dim' });
  // Show the resulting health too, which depends on vitality.
  const after = { ...hero, equip: { ...hero.equip, [slot]: id } };
  const hpNow = heroStats(hero).maxHp;
  const hpAfter = heroStats(after).maxHp;
  if (hpAfter !== hpNow) lines.push({ text: `Здоровье станет ${hpAfter} (${signed(hpAfter - hpNow)})`, tone: hpAfter > hpNow ? 'good' : 'bad' });
  return lines;
}

/** One-line summary for a toast. */
export function shortInfo(id: string): string {
  // The essentials: numbers and effects, not the hints.
  const lines = itemLines(id)
    .slice(2, -1)
    .filter((l) => l.tone !== 'dim')
    .slice(0, 5)
    .map((l) => l.text);
  const d = item(id);
  return `${d.name}${lines.length ? `: ${lines.join(', ')}` : ''}`;
}
