import { type Element, FISTS, item, type ItemDef, type StatKey } from './items';
import { type AttrKey, EQUIP_KEYS, type HeroState, type PartyState } from './party';

export interface DerivedStats {
  str: number;
  dex: number;
  vit: number;
  wil: number;
  maxHp: number;
  maxMp: number;
  armor: number;
  /** % chance to avoid a monster's blow. */
  evasion: number;
  /** % added to the hero's chance to hit. */
  accuracy: number;
  /** Damage added by attributes: strength (melee), dexterity (bows), will (spells). */
  meleeBonus: number;
  rangedBonus: number;
  spellBonus: number;
  /** % shorter cooldowns. */
  speed: number;
  /** Damage a monster takes when it strikes this hero. */
  thorns: number;
  /** Pieces of the hero's own class gear in use (each adds 1 to the main attribute). */
  mastery: number;
}

/** Items whose bonuses count for this hero: worn gear plus hand items held in hand. */
export function activeItems(h: HeroState): ItemDef[] {
  const list: ItemDef[] = [];
  for (const id of h.hands) {
    if (id && item(id).slot === 'hand') list.push(item(id));
  }
  for (const k of EQUIP_KEYS) {
    const id = h.equip[k];
    if (id) list.push(item(id));
  }
  return list;
}

function sumBonus(items: ItemDef[], key: StatKey): number {
  return items.reduce((s, d) => s + (d.bonus?.[key] ?? 0), 0);
}

/** Does this hero master the item (it is of the hero's class)? */
export function masters(h: HeroState, d: ItemDef): boolean {
  return !!d.cls && d.cls === h.def.cls;
}

export function heroStats(h: HeroState): DerivedStats {
  const items = activeItems(h);
  const mastery = items.filter((d) => masters(h, d)).length;
  const d = h.def;
  const attr = (k: AttrKey) => d.attrs[k] + (d.primary === k ? h.level - 1 + mastery : 0) + (h.perm?.[k] ?? 0) + sumBonus(items, k);
  const str = attr('str');
  const dex = attr('dex');
  const vit = attr('vit');
  const wil = attr('wil');
  return {
    str,
    dex,
    vit,
    wil,
    maxHp: Math.max(1, d.hpBase + (vit - 10) * 3 + (h.level - 1) * d.hpPerLevel + sumBonus(items, 'hp')),
    maxMp: Math.max(0, d.mpBase + (wil - 10) * 2 + (h.level - 1) * d.mpPerLevel + sumBonus(items, 'mp')),
    armor: items.reduce((s, it) => s + (it.armor ?? 0), 0) + sumBonus(items, 'armor'),
    evasion: Math.max(0, dex - 10) + sumBonus(items, 'evasion'),
    accuracy: (dex - 10) * 2 + sumBonus(items, 'accuracy'),
    meleeBonus: Math.floor((str - 10) / 2),
    rangedBonus: Math.floor((dex - 10) / 2),
    spellBonus: Math.floor((wil - 10) / 2),
    speed: Math.min(50, sumBonus(items, 'speed')),
    thorns: Math.max(0, sumBonus(items, 'thorns')),
    mastery,
  };
}

export interface WeaponStats {
  name: string;
  kind: 'melee' | 'ranged' | 'spell';
  min: number;
  max: number;
  cooldown: number;
  mana: number;
  range: number;
  /** Armour of the target it ignores. */
  pierce: number;
  element: Element | null;
  /** Strikes in melee from the back row. */
  reach: boolean;
}

/** What striking with a hand would do (weapon, its bonuses and the hero's attributes). */
export function weaponStats(h: HeroState, hand: 0 | 1, s: DerivedStats = heroStats(h)): WeaponStats | null {
  const id = h.hands[hand];
  const w = id ? item(id) : null;
  if (w && !w.attack) return null;
  const attack = w?.attack ?? FISTS.attack;
  const [lo, hi] = w?.damage ?? FISTS.damage;
  // Thrown bombs burst on their own: attributes do not add to them.
  const attrBonus = w?.thrown ? 0 : attack.kind === 'melee' ? s.meleeBonus : attack.kind === 'ranged' ? s.rangedBonus : s.spellBonus;
  const extra = (w?.bonus?.damage ?? 0) + attrBonus;
  return {
    name: w?.name ?? FISTS.name,
    kind: attack.kind,
    min: Math.max(1, lo + extra),
    max: Math.max(1, hi + extra),
    cooldown: +(attack.cooldown * (1 - s.speed / 100)).toFixed(2),
    mana: attack.mana ?? 0,
    range: attack.kind === 'melee' ? 1 : attack.range ?? 6,
    pierce: (w?.pierce ?? 0) + (w?.element === 'shock' ? 3 : 0),
    element: w?.element ?? null,
    reach: !!w?.reach,
  };
}

/** Keep current health/mana inside the (possibly changed) maximums. */
export function clampVitals(h: HeroState): void {
  const s = heroStats(h);
  h.hp = Math.min(h.hp, s.maxHp);
  h.mp = Math.min(h.mp, s.maxMp);
}

/** Total experience needed to reach `level` (level 2 at 50, 3 at 150, 4 at 300…). */
export function xpForLevel(level: number): number {
  return (50 * level * (level - 1)) / 2;
}

/** Share experience among living heroes; returns the names of those who levelled up. */
export function grantXp(p: PartyState, amount: number): string[] {
  const alive = p.heroes.filter((h) => h.hp > 0);
  if (!alive.length) return [];
  const each = Math.max(1, Math.round(amount / alive.length));
  const up: string[] = [];
  for (const h of alive) {
    h.xp += each;
    while (h.xp >= xpForLevel(h.level + 1)) {
      const before = heroStats(h);
      h.level++;
      const after = heroStats(h);
      // Gains arrive filled: a level-up is a small heal.
      h.hp += after.maxHp - before.maxHp;
      h.mp += after.maxMp - before.maxMp;
      up.push(`${h.def.name} — уровень ${h.level}!`);
    }
  }
  return up;
}

/** Game ticks for a hero to regain one point of mana: quicker for strong-willed heroes. */
export function manaRegenTicks(s: DerivedStats): number {
  return Math.max(2, 6 - Math.floor(Math.max(0, s.wil - 10) / 3));
}
