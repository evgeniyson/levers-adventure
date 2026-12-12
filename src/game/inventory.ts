import { baseOf, isDrinkable, item, leavesFlask } from './items';
import { EQUIP_LABEL, type EquipKey, type HeroState, type PartyState } from './party';
import { clampVitals, heroStats } from './stats';

/** Address of an inventory slot: a bag cell, one of a hero's hands, or a worn-gear slot. */
export type SlotRef =
  | { kind: 'bag'; index: number }
  | { kind: 'hand'; hero: number; hand: 0 | 1 }
  | { kind: 'equip'; hero: number; slot: EquipKey };

export interface OpResult {
  ok: boolean;
  message?: string;
  /** The curse took part (refused to let go, or just bound itself to its wearer). */
  cursed?: boolean;
}

export function sameSlot(a: SlotRef, b: SlotRef): boolean {
  if (a.kind === 'bag' && b.kind === 'bag') return a.index === b.index;
  if (a.kind === 'hand' && b.kind === 'hand') return a.hero === b.hero && a.hand === b.hand;
  if (a.kind === 'equip' && b.kind === 'equip') return a.hero === b.hero && a.slot === b.slot;
  return false;
}

export function getSlot(p: PartyState, ref: SlotRef): string | null {
  if (ref.kind === 'bag') return p.bag[ref.index] ?? null;
  if (ref.kind === 'hand') return p.heroes[ref.hero].hands[ref.hand];
  return p.heroes[ref.hero].equip[ref.slot];
}

export function setSlot(p: PartyState, ref: SlotRef, id: string | null): void {
  if (ref.kind === 'bag') p.bag[ref.index] = id;
  else if (ref.kind === 'hand') p.heroes[ref.hero].hands[ref.hand] = id;
  else p.heroes[ref.hero].equip[ref.slot] = id;
}

export function isAlive(p: PartyState, hero: number): boolean {
  return p.heroes[hero].hp > 0;
}

/** Put an item into the first free bag cell. Returns false when the bag is full. */
export function addToBag(p: PartyState, id: string): boolean {
  const i = p.bag.indexOf(null);
  if (i < 0) return false;
  p.bag[i] = id;
  return true;
}

/** How many of a material the pouch holds. */
export function materialCount(p: PartyState, id: string): number {
  return p.materials[id] ?? 0;
}

/** Add (or, with a negative n, take) materials. */
export function addMaterial(p: PartyState, id: string, n = 1): void {
  const left = (p.materials[id] ?? 0) + n;
  if (left > 0) p.materials[id] = left;
  else delete p.materials[id];
}

/**
 * Take an item into the party's keeping: materials go to the pouch (always room), everything
 * else to the bag. Returns false when the bag is full.
 */
export function gainItem(p: PartyState, id: string): boolean {
  if (item(id).material) {
    addMaterial(p, id);
    return true;
  }
  return addToBag(p, id);
}

/** Find an item in the bag or in any hero's hands. */
export function findItem(p: PartyState, id: string): SlotRef | null {
  const i = p.bag.indexOf(id);
  if (i >= 0) return { kind: 'bag', index: i };
  for (let h = 0; h < p.heroes.length; h++) {
    const k = p.heroes[h].hands.indexOf(id);
    if (k >= 0) return { kind: 'hand', hero: h, hand: k as 0 | 1 };
  }
  return null;
}

/** Remove one item of a kind (e.g. a key) from wherever the party carries it. */
export function consumeItem(p: PartyState, id: string): boolean {
  const ref = findItem(p, id);
  if (!ref) return false;
  setSlot(p, ref, null);
  return true;
}

/** Is a cursed item stuck in this slot (held or worn)? */
function stuck(p: PartyState, ref: SlotRef): boolean {
  if (ref.kind === 'bag') return false;
  const id = getSlot(p, ref);
  return !!id && !!item(id).cursed;
}

/** Can this item go into this slot? Bag and hands take anything; gear slots only their kind. */
export function fits(id: string | null, ref: SlotRef): boolean {
  if (!id || ref.kind !== 'equip') return true;
  return item(id).slot === ref.slot;
}

function wrongSlotMessage(id: string, ref: SlotRef): string {
  const d = item(id);
  return ref.kind === 'equip' ? `${d.name} не надеть: это слот «${EQUIP_LABEL[ref.slot]}».` : '';
}

/** A two-handed weapon in one hand and something in the other: the item that has to go. */
function twoHandClash(h: HeroState): { twoHanded: 0 | 1; other: 0 | 1 } | null {
  for (const k of [0, 1] as const) {
    const id = h.hands[k];
    const other = (1 - k) as 0 | 1;
    if (id && item(id).twoHanded && h.hands[other]) return { twoHanded: k, other };
  }
  return null;
}

/**
 * Move (or swap) the item in `from` to `to`. Cursed items refuse to come off. A two-handed
 * weapon put into a hand sends whatever the other hand held to the bag; nothing goes into the
 * free hand of a hero who already holds a two-handed weapon.
 */
export function moveItem(p: PartyState, from: SlotRef, to: SlotRef): OpResult {
  if (sameSlot(from, to)) return { ok: true };
  const a = getSlot(p, from);
  if (!a) return { ok: false };
  const b = getSlot(p, to);
  if (!fits(a, to)) return { ok: false, message: wrongSlotMessage(a, to) };
  if (!fits(b, from)) return { ok: false, message: wrongSlotMessage(b!, from) };
  for (const ref of [from, to]) {
    if (stuck(p, ref)) {
      const h = p.heroes[(ref as { hero: number }).hero];
      const what = item(getSlot(p, ref)!).name;
      return { ok: false, cursed: true, message: `${what}: проклятие не отпускает героя ${h.def.name}!` };
    }
    if (ref.kind !== 'bag' && !isAlive(p, ref.hero)) {
      return { ok: false, message: `${p.heroes[ref.hero].def.name} без сознания.` };
    }
  }
  setSlot(p, to, a);
  setSlot(p, from, b);
  const undo = (message: string, cursed = false): OpResult => {
    setSlot(p, from, a);
    setSlot(p, to, b);
    return { ok: false, message, cursed: cursed || undefined };
  };
  // Two-handed weapons need both hands.
  for (const ref of [to, from]) {
    if (ref.kind !== 'hand') continue;
    const h = p.heroes[ref.hero];
    const clash = twoHandClash(h);
    if (!clash) continue;
    const big = item(h.hands[clash.twoHanded]!);
    // Something was put next to a two-handed weapon already held: refuse.
    if (clash.twoHanded !== ref.hand) return undo(`${h.def.name}: обе руки заняты — ${big.name} двуручн${big.gender === 'f' ? 'ая' : big.gender === 'n' ? 'ое' : big.gender === 'p' ? 'ые' : 'ый'}.`);
    // A two-handed weapon was just taken up: the other hand's item goes to the bag.
    const otherId = h.hands[clash.other]!;
    if (item(otherId).cursed) return undo(`${item(otherId).name}: проклятие не даёт освободить руку для двуручного оружия.`, true);
    const free = p.bag.indexOf(null);
    if (free < 0) return undo(`Нужна свободная рука, а в сумке нет места для «${item(otherId).name}».`);
    p.bag[free] = otherId;
    h.hands[clash.other] = null;
  }
  for (const ref of [from, to]) if (ref.kind !== 'bag') clampVitals(p.heroes[ref.hero]);
  const d = item(a);
  if (to.kind !== 'bag' && d.cursed && (to.kind === 'equip' || d.slot === 'hand')) {
    const name = p.heroes[to.hero].def.name;
    const text = to.kind === 'hand' ? `${name} сжимает рукоять… и уже не может разжать пальцы.` : `${d.name} впивается в героя ${name}. Снять уже не выйдет.`;
    return { ok: true, cursed: true, message: text };
  }
  return { ok: true };
}

/** Use the item in `from` on a hero: drink a potion or an elixir, eat. */
export function useOnHero(p: PartyState, from: SlotRef, heroIndex: number): OpResult {
  const id = getSlot(p, from);
  if (!id) return { ok: false };
  const def = item(id);
  const hero = p.heroes[heroIndex];
  if (!isDrinkable(def)) return { ok: false, message: `${def.name} — это нельзя выпить или съесть.` };
  if (hero.hp <= 0) return { ok: false, message: `${hero.def.name} без сознания и не может пить.` };
  if (stuck(p, from)) return { ok: false, message: 'Проклятие не даёт этого сделать.' };
  const parts: string[] = [];
  if (def.perm) {
    for (const [k, v] of Object.entries(def.perm) as [keyof HeroState['perm'], number][]) {
      hero.perm[k] += v;
      parts.push(`${{ str: 'сила', dex: 'ловкость', vit: 'выносливость', wil: 'воля' }[k]} +${v} навсегда`);
    }
  }
  const s = heroStats(hero);
  const hp0 = hero.hp;
  const mp0 = hero.mp;
  if (def.heal) hero.hp = Math.min(s.maxHp, hero.hp + def.heal);
  if (def.mana) hero.mp = Math.min(s.maxMp, hero.mp + def.mana);
  setSlot(p, from, null);
  if (leavesFlask(def)) addMaterial(p, 'flask');
  if (hero.hp > hp0) parts.push(`+${hero.hp - hp0} здоровья`);
  if (hero.mp > mp0) parts.push(`+${hero.mp - mp0} маны`);
  return { ok: true, message: `${hero.def.name}: ${parts.join(', ') || 'ничего не изменилось'}` };
}

/**
 * A thrown item left the hero's hand: the next one of the same kind comes up from the bag.
 * Returns true when the hand was refilled.
 */
export function refillHand(p: PartyState, heroIndex: number, hand: 0 | 1, thrownId: string): boolean {
  const h = p.heroes[heroIndex];
  if (h.hands[hand]) return false;
  const base = baseOf(thrownId);
  const i = p.bag.findIndex((id) => id !== null && baseOf(id) === base);
  if (i < 0) return false;
  h.hands[hand] = p.bag[i];
  p.bag[i] = null;
  return true;
}

/** Apply damage to a hero; returns the damage actually dealt. */
export function damageHero(p: PartyState, heroIndex: number, amount: number): number {
  const hero = p.heroes[heroIndex];
  if (hero.hp <= 0) return 0;
  const dealt = Math.min(hero.hp, Math.max(0, Math.round(amount)));
  hero.hp -= dealt;
  return dealt;
}

export function partyDead(p: PartyState): boolean {
  return p.heroes.every((h) => h.hp <= 0);
}
