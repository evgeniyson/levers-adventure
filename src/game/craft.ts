import { addMaterial, getSlot, materialCount, type SlotRef, setSlot } from './inventory';
import { baseOf, item } from './items';
import { affixesOf, enchantItem, enchantRoom, purifyItem } from './loot';
import type { PartyState } from './party';
import { type Recipe, recipeFor, STATION_LABEL, type StationKind } from './recipes';
import { clampVitals } from './stats';

/** One ingredient line: what, how many the party has, how many it takes. */
export interface Need {
  id: string;
  have: number;
  need: number;
  /** From the bag (an item) rather than the pouch (a material). */
  fromBag: boolean;
}

export interface CraftCheck {
  ok: boolean;
  needs: Need[];
  /** The workstation it needs, when the party is not at one. */
  station: StationKind | null;
  /** No room in the bag for the result. */
  bagFull: boolean;
}

export interface CraftResult {
  ok: boolean;
  message: string;
  /** Item ids made (or gained). */
  made?: string[];
}

/** Bag cells holding an item of this base id. */
function bagCells(p: PartyState, base: string): number[] {
  const out: number[] = [];
  p.bag.forEach((id, i) => {
    if (id && baseOf(id) === base && !item(id).rarity) out.push(i);
  });
  return out;
}

/** What the party has and lacks for a recipe, with the workstations around it. */
export function checkRecipe(p: PartyState, r: Recipe, stations: ReadonlySet<StationKind>): CraftCheck {
  const needs: Need[] = [
    ...Object.entries(r.mats).map(([id, need]) => ({ id, need, have: materialCount(p, id), fromBag: false })),
    ...Object.entries(r.items ?? {}).map(([id, need]) => ({ id, need, have: bagCells(p, id).length, fromBag: true })),
  ];
  const station = r.station && !stations.has(r.station) ? r.station : null;
  const resultIsMaterial = item(r.result).material;
  // Bag items used up free their cells for the result.
  const freed = Object.values(r.items ?? {}).reduce((a, b) => a + b, 0);
  const bagFull = !resultIsMaterial && p.bag.filter((x) => x === null).length + freed < r.count;
  const ok = !station && !bagFull && needs.every((n) => n.have >= n.need);
  return { ok, needs, station, bagFull };
}

/** Make a recipe: take the ingredients, give the result. */
export function craft(p: PartyState, r: Recipe, stations: ReadonlySet<StationKind>): CraftResult {
  const c = checkRecipe(p, r, stations);
  const what = item(r.result);
  if (c.station) return { ok: false, message: `${what.name}: нужен ${STATION_LABEL[c.station].toLowerCase()} рядом.` };
  const missing = c.needs.filter((n) => n.have < n.need);
  if (missing.length) return { ok: false, message: `Не хватает: ${missing.map((n) => `${item(n.id).name} ×${n.need - n.have}`).join(', ')}.` };
  if (c.bagFull) return { ok: false, message: 'Сумка полна.' };
  for (const [id, n] of Object.entries(r.mats)) addMaterial(p, id, -n);
  for (const [id, n] of Object.entries(r.items ?? {})) for (const i of bagCells(p, id).slice(0, n)) p.bag[i] = null;
  const made: string[] = [];
  for (let k = 0; k < r.count; k++) {
    if (what.material) addMaterial(p, r.result);
    else p.bag[p.bag.indexOf(null)] = r.result;
    made.push(r.result);
  }
  return { ok: true, message: `Создано: ${what.name}${r.count > 1 ? ` ×${r.count}` : ''}`, made };
}

// ----------------------------------------------------------------- salvage

/** What taking an item apart gives back: about half its materials, plus dust from magic and curses. */
export function salvageYield(id: string): Record<string, number> {
  const d = item(id);
  const out: Record<string, number> = {};
  const add = (k: string, n: number) => {
    if (n > 0) out[k] = (out[k] ?? 0) + n;
  };
  if (!d.slot || d.thrown || d.material || !d.tier) return out;
  const r = recipeFor(baseOf(id));
  if (r) {
    Object.entries(r.mats).forEach(([k, n], i) => add(k, i === 0 ? Math.max(1, Math.floor(n / 2)) : Math.floor(n / 2)));
  } else {
    // One-of-a-kind things have no recipe: they leave magic behind.
    add('arcane_dust', 1);
  }
  if (d.rarity === 'uncommon') add('arcane_dust', 1);
  if (d.rarity === 'rare') add('arcane_dust', 2);
  if (d.cursed) add('dark_essence', d.unique ? 2 : 1);
  return out;
}

/** Take an item from the bag apart into materials. */
export function salvage(p: PartyState, ref: SlotRef): CraftResult {
  const id = getSlot(p, ref);
  if (!id) return { ok: false, message: '' };
  const d = item(id);
  if (ref.kind !== 'bag') return { ok: false, message: `Сначала положи «${d.name}» в сумку.` };
  const got = salvageYield(id);
  if (!Object.keys(got).length) return { ok: false, message: `${d.name} — это не разобрать.` };
  setSlot(p, ref, null);
  for (const [k, n] of Object.entries(got)) addMaterial(p, k, n);
  return { ok: true, message: `Разобрано: ${d.name} → ${listMats(got)}`, made: Object.keys(got) };
}

export function listMats(m: Readonly<Record<string, number>>): string {
  return Object.entries(m)
    .map(([k, n]) => `${item(k).name}${n > 1 ? ` ×${n}` : ''}`)
    .join(', ');
}

// ------------------------------------------------------- enchant & purify

/** Price of the next enchantment of an item (by how many affixes it already has). */
export function enchantCost(id: string): Record<string, number> {
  return affixesOf(id).length ? { arcane_dust: 3, mana_crystal: 2 } : { arcane_dust: 2, mana_crystal: 1 };
}

/** Purifying takes holy water (from the bag) and a pinch of dust. */
export const PURIFY_COST = { item: 'holy_water', mats: { arcane_dust: 1 } } as const;

function lacking(p: PartyState, cost: Readonly<Record<string, number>>): string[] {
  return Object.entries(cost)
    .filter(([k, n]) => materialCount(p, k) < n)
    .map(([k, n]) => `${item(k).name} ×${n - materialCount(p, k)}`);
}

/** Can the item take an enchantment, and if not, why. */
export function enchantBlock(p: PartyState, id: string, stations: ReadonlySet<StationKind>): string | null {
  const d = item(id);
  if (d.cursed) return 'Проклятую вещь сначала нужно очистить.';
  if (!enchantRoom(id)) return d.slot && d.tier && !d.thrown ? 'Больше чар эта вещь не примет.' : 'Это нельзя зачаровать.';
  if (!stations.has('altar')) return 'Зачаровать можно только у алтаря чар.';
  const miss = lacking(p, enchantCost(id));
  return miss.length ? `Не хватает: ${miss.join(', ')}.` : null;
}

/** Add a random property to the item where it lies (bag, hand or worn). */
export function enchant(p: PartyState, ref: SlotRef, depth: number, rng: () => number, stations: ReadonlySet<StationKind>): CraftResult {
  const id = getSlot(p, ref);
  if (!id) return { ok: false, message: '' };
  const block = enchantBlock(p, id, stations);
  if (block) return { ok: false, message: block };
  const out = enchantItem(id, depth, rng);
  if (!out) return { ok: false, message: 'Чары не легли.' };
  for (const [k, n] of Object.entries(enchantCost(id))) addMaterial(p, k, -n);
  setSlot(p, ref, out);
  if (ref.kind !== 'bag') clampVitals(p.heroes[ref.hero]);
  return { ok: true, message: `Зачаровано: ${item(out).name}`, made: [out] };
}

function holyWaterCell(p: PartyState): number {
  return p.bag.findIndex((x) => x !== null && baseOf(x) === PURIFY_COST.item);
}

/** Can the item be purified, and if not, why. */
export function purifyBlock(p: PartyState, id: string, stations: ReadonlySet<StationKind>): string | null {
  if (!item(id).cursed) return 'На этой вещи нет проклятия.';
  if (!stations.has('altar')) return 'Снять проклятие можно только у алтаря чар.';
  const miss = lacking(p, PURIFY_COST.mats);
  if (holyWaterCell(p) < 0) miss.unshift(`${item(PURIFY_COST.item).name} ×1 (в сумке)`);
  return miss.length ? `Не хватает: ${miss.join(', ')}.` : null;
}

/** Lift the curse from an item, wherever it is (even stuck on a hero). */
export function purify(p: PartyState, ref: SlotRef, stations: ReadonlySet<StationKind>): CraftResult {
  const id = getSlot(p, ref);
  if (!id) return { ok: false, message: '' };
  const block = purifyBlock(p, id, stations);
  if (block) return { ok: false, message: block };
  const out = purifyItem(id);
  if (!out) return { ok: false, message: 'Проклятие не уходит.' };
  p.bag[holyWaterCell(p)] = null;
  for (const [k, n] of Object.entries(PURIFY_COST.mats)) addMaterial(p, k, -n);
  setSlot(p, ref, out);
  if (ref.kind !== 'bag') clampVitals(p.heroes[ref.hero]);
  return { ok: true, message: `Проклятие снято: ${item(out).name}`, made: [out] };
}
