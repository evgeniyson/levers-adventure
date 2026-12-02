import { item } from './items';
import { EQUIP_LABEL, type EquipKey, type PartyState } from './party';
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

function setSlot(p: PartyState, ref: SlotRef, id: string | null): void {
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

/** Move (or swap) the item in `from` to `to`. Cursed items refuse to come off. */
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
  for (const ref of [from, to]) if (ref.kind !== 'bag') clampVitals(p.heroes[ref.hero]);
  const d = item(a);
  if (to.kind !== 'bag' && d.cursed && (to.kind === 'equip' || d.slot === 'hand')) {
    const name = p.heroes[to.hero].def.name;
    const text = to.kind === 'hand' ? `${name} сжимает рукоять… и уже не может разжать пальцы.` : `${d.name} впивается в героя ${name}. Снять уже не выйдет.`;
    return { ok: true, cursed: true, message: text };
  }
  return { ok: true };
}

/** Use the item in `from` on a hero (drink a potion). */
export function useOnHero(p: PartyState, from: SlotRef, heroIndex: number): OpResult {
  const id = getSlot(p, from);
  if (!id) return { ok: false };
  const def = item(id);
  const hero = p.heroes[heroIndex];
  if (!def.heal && !def.mana) return { ok: false, message: `${def.name} — это нельзя выпить.` };
  if (hero.hp <= 0) return { ok: false, message: `${hero.def.name} без сознания и не может пить.` };
  if (stuck(p, from)) return { ok: false, message: 'Проклятие не даёт этого сделать.' };
  const s = heroStats(hero);
  const hp0 = hero.hp;
  const mp0 = hero.mp;
  if (def.heal) hero.hp = Math.min(s.maxHp, hero.hp + def.heal);
  if (def.mana) hero.mp = Math.min(s.maxMp, hero.mp + def.mana);
  setSlot(p, from, null);
  const parts: string[] = [];
  if (hero.hp > hp0) parts.push(`+${hero.hp - hp0} здоровья`);
  if (hero.mp > mp0) parts.push(`+${hero.mp - mp0} маны`);
  return { ok: true, message: `${hero.def.name}: ${parts.join(', ') || 'ничего не изменилось'}` };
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
