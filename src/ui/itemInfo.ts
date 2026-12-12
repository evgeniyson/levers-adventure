import { item, type ItemDef, PERCENT_STATS, RARITY_LABEL, STAT_LABEL, type StatKey } from '../game/items';
import { EQUIP_KEYS, type EquipKey, type HeroState } from '../game/party';
import { heroStats, weaponStats } from '../game/stats';

export interface InfoLine {
  text: string;
  tone?: 'good' | 'bad' | 'curse' | 'dim' | 'name' | 'rarity';
}

const STAT_ORDER: StatKey[] = ['damage', 'armor', 'str', 'dex', 'vit', 'wil', 'hp', 'mp', 'evasion', 'accuracy', 'speed'];

export function signed(n: number, key?: StatKey): string {
  const pct = key && PERCENT_STATS.has(key) ? '%' : '';
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}${pct}`;
}

export function typeLabel(d: ItemDef): string {
  if (d.attack?.kind === 'melee') return 'Оружие ближнего боя';
  if (d.attack?.kind === 'ranged') return 'Стрелковое оружие';
  if (d.attack?.kind === 'spell') return 'Заклинание';
  if (d.slot === 'hand') return d.armor ? 'Щит' : 'Держать в руке';
  if (d.slot === 'head') return 'Шлем — слот «Голова»';
  if (d.slot === 'body') return 'Доспех — слот «Тело»';
  if (d.slot === 'feet') return 'Обувь — слот «Ноги»';
  if (d.slot === 'finger') return 'Кольцо — слот «Кольцо»';
  if (d.slot === 'neck') return 'Амулет — слот «Шея»';
  if (d.heal || d.mana) return 'Зелье — выпить: тап по зелью, потом по портрету';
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
    if (d.attack.kind === 'melee') lines.push({ text: 'Бьёт только из переднего ряда', tone: 'dim' });
  }
  if (d.armor) lines.push({ text: `Броня +${d.armor}` });
  for (const k of STAT_ORDER) {
    const v = d.bonus?.[k];
    if (!v) continue;
    lines.push({ text: `${STAT_LABEL[k]} ${signed(v, k)}`, tone: v > 0 ? 'good' : 'bad' });
  }
  if (d.heal) lines.push({ text: `Восстанавливает ${d.heal} здоровья`, tone: 'good' });
  if (d.mana) lines.push({ text: `Восстанавливает ${d.mana} маны`, tone: 'good' });
  if (d.bloodthirsty) lines.push({ text: 'Каждый удар отнимает 1 здоровья у владельца', tone: 'bad' });
  if (d.cursed) lines.push({ text: 'Проклятие: надев, уже не снимешь', tone: 'curse' });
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
  const lines = itemLines(id).slice(2, -1).map((l) => l.text);
  const d = item(id);
  return `${d.name}${lines.length ? `: ${lines.join(', ')}` : ''}`;
}
