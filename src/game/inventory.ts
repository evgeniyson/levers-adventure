import { item } from './items';
import type { PartyState } from './party';

/** Address of an inventory slot: a bag cell or one of a hero's hands. */
export type SlotRef = { kind: 'bag'; index: number } | { kind: 'hand'; hero: number; hand: 0 | 1 };

export interface OpResult {
  ok: boolean;
  message?: string;
  /** The curse took part (refused to let go, or just bound itself to a hand). */
  cursed?: boolean;
}

export function sameSlot(a: SlotRef, b: SlotRef): boolean {
  if (a.kind === 'bag' && b.kind === 'bag') return a.index === b.index;
  if (a.kind === 'hand' && b.kind === 'hand') return a.hero === b.hero && a.hand === b.hand;
  return false;
}

export function getSlot(p: PartyState, ref: SlotRef): string | null {
  return ref.kind === 'bag' ? p.bag[ref.index] ?? null : p.heroes[ref.hero].hands[ref.hand];
}

function setSlot(p: PartyState, ref: SlotRef, id: string | null): void {
  if (ref.kind === 'bag') p.bag[ref.index] = id;
  else p.heroes[ref.hero].hands[ref.hand] = id;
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

/** Find an item in the bag or in any living hero's hands. */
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

function cursedHand(p: PartyState, ref: SlotRef): boolean {
  if (ref.kind !== 'hand') return false;
  const id = getSlot(p, ref);
  return !!id && !!item(id).cursed;
}

/** Move (or swap) the item in `from` to `to`. Cursed items refuse to leave a hand. */
export function moveItem(p: PartyState, from: SlotRef, to: SlotRef): OpResult {
  if (sameSlot(from, to)) return { ok: true };
  const a = getSlot(p, from);
  if (!a) return { ok: false };
  for (const ref of [from, to]) {
    if (cursedHand(p, ref)) {
      const h = p.heroes[(ref as { hero: number }).hero];
      return { ok: false, cursed: true, message: `Проклятый клинок не отпускает руку героя ${h.def.name}!` };
    }
    if (ref.kind === 'hand' && !isAlive(p, ref.hero)) {
      return { ok: false, message: `${p.heroes[ref.hero].def.name} без сознания.` };
    }
  }
  const b = getSlot(p, to);
  setSlot(p, to, a);
  setSlot(p, from, b);
  if (to.kind === 'hand' && item(a).cursed) {
    return { ok: true, cursed: true, message: `${p.heroes[to.hero].def.name} сжимает рукоять… и уже не может разжать пальцы.` };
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
  if (cursedHand(p, from)) return { ok: false, message: 'Проклятие не даёт этого сделать.' };
  const hp0 = hero.hp;
  const mp0 = hero.mp;
  if (def.heal) hero.hp = Math.min(hero.def.maxHp, hero.hp + def.heal);
  if (def.mana) hero.mp = Math.min(hero.def.maxMp, hero.mp + def.mana);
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
