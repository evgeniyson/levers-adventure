import type { Dir } from '../core/grid';
import { getSlot, moveItem, type SlotRef, sameSlot, useOnHero } from '../game/inventory';
import { isDrinkable, item } from '../game/items';
import type { HeroState, PartyState } from '../game/party';
import type { SfxId } from '../game/sounds';
import { heroStats } from '../game/stats';
import { assetUrl } from '../render/assets';
import { CharacterSheet } from './CharacterSheet';
import { shortInfo } from './itemInfo';

const COMPASS = ['С', 'В', 'Ю', 'З'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
}

function itemImg(id: string): HTMLImageElement {
  const def = item(id);
  const img = document.createElement('img');
  img.src = assetUrl(`items/${def.icon}.png`);
  img.alt = def.name;
  img.draggable = false;
  if (def.cursed) img.classList.add('cursed');
  return img;
}

interface HeroView {
  root: HTMLElement;
  portrait: HTMLElement;
  hp: HTMLElement;
  mp: HTMLElement;
  hands: HTMLElement[];
  /** Cooldown shades over each hand. */
  cds: HTMLElement[];
}

const LONG_PRESS_MS = 380;

/**
 * Right-hand panel: party cards (2x2 formation) and the shared bag.
 * Items move with two taps: tap an item to pick it up, tap a slot to put it there.
 */
export class Hud {
  private readonly heroViews: HeroView[] = [];
  private readonly bagSlots: HTMLElement[] = [];
  private readonly compass: HTMLElement;
  private readonly toast: HTMLElement;
  private toastTimer = 0;
  private selected: SlotRef | null = null;
  readonly sheet: CharacterSheet;
  /** Sound hook for inventory actions. */
  onSound: (id: SfxId, volume?: number) => void = () => {};
  /** A hand was tapped to strike. */
  onAttack: (hero: number, hand: 0 | 1) => void = () => {};
  /** Does tapping this hand strike (weapon, spell or bare fist) rather than pick the item up? */
  canAttack: (hero: number, hand: 0 | 1) => boolean = () => false;
  /** Game time spent by an inventory action (drinking). */
  onTimeSpent: (ticks: number) => void = () => {};
  /** Current game time, for cooldown shades. */
  now: () => number = () => 0;
  /** A hero drank or ate something (for the sparkle). */
  onUsed: (hero: number, id: string) => void = () => {};
  /** The two-tap selection changed (the crafting panel follows it). */
  onSelectionChange: () => void = () => {};

  constructor(
    panel: HTMLElement,
    view: HTMLElement,
    private readonly party: PartyState,
  ) {
    panel.style.backgroundImage = `url(${assetUrl('textures/darkstone.png')})`;
    const partyEl = el('div', 'party', panel);
    party.heroes.forEach((h, i) => this.heroViews.push(this.buildHero(partyEl, h, i)));

    const bag = el('div', 'bag', panel);
    party.bag.forEach((_, index) => {
      const slot = el('div', 'slot bag-slot', bag);
      slot.addEventListener('click', () => this.tapSlot({ kind: 'bag', index }));
      this.bagSlots.push(slot);
    });

    this.compass = el('div', 'compass no-swipe', view);
    this.sheet = new CharacterSheet(view, party, {
      tapSlot: (r) => this.tapSlot(r),
      selected: () => this.selected,
      sound: (id) => this.onSound(id),
    });
    this.toast = el('div', 'toast', view);
    this.refresh();
  }

  private buildHero(parent: HTMLElement, h: HeroState, index: number): HeroView {
    const root = el('div', `hero hero-${index}`, parent);
    const name = el('div', 'hero-name', root);
    name.textContent = h.def.name;
    const body = el('div', 'hero-body', root);
    const portrait = el('div', 'portrait', body);
    const img = el('img', '', portrait);
    img.src = assetUrl(`portraits/${h.def.portrait}.png`);
    img.alt = h.def.name;
    img.draggable = false;
    portrait.addEventListener('click', () => this.tapPortrait(index));
    const handsCol = el('div', 'hands', body);
    const cds: HTMLElement[] = [];
    const hands = [0, 1].map((h) => {
      const hand = h as 0 | 1;
      const s = el('div', 'slot hand', handsCol);
      const ref: SlotRef = { kind: 'hand', hero: index, hand };
      // Tap = strike (or place a carried item); long press = pick the item up.
      let timer = 0;
      let long = false;
      s.addEventListener('pointerdown', () => {
        long = false;
        timer = window.setTimeout(() => {
          long = true;
          if (getSlot(this.party, ref) && !this.selected) {
            navigator.vibrate?.(20);
            this.tapSlot(ref);
          }
        }, LONG_PRESS_MS);
      });
      const cancel = () => clearTimeout(timer);
      s.addEventListener('pointerup', cancel);
      s.addEventListener('pointercancel', cancel);
      s.addEventListener('pointerleave', cancel);
      s.addEventListener('contextmenu', (e) => e.preventDefault());
      s.addEventListener('click', () => {
        if (long) return;
        if (!this.selected && this.canAttack(index, hand)) this.onAttack(index, hand);
        else this.tapSlot(ref);
      });
      cds.push(el('i', 'cd', s));
      return s;
    });
    const bars = el('div', 'bars', body);
    const hp = el('i', '', el('div', 'bar hp', bars));
    const mp = el('i', '', el('div', 'bar mp', bars));
    return { root, portrait, hp, mp, hands, cds };
  }

  /** Every element showing a slot: panel cells and, when open, the character sheet. */
  private slotEls(ref: SlotRef): HTMLElement[] {
    const list: HTMLElement[] = [];
    if (ref.kind === 'bag') list.push(this.bagSlots[ref.index]);
    if (ref.kind === 'hand') list.push(this.heroViews[ref.hero].hands[ref.hand]);
    const inSheet = this.sheet?.slotEl(ref);
    if (inSheet) list.push(inSheet);
    return list;
  }

  private select(ref: SlotRef | null): void {
    if (this.selected) for (const e of this.slotEls(this.selected)) e.classList.remove('selected');
    this.selected = ref;
    if (ref) for (const e of this.slotEls(ref)) e.classList.add('selected');
    this.sheet.refreshCard();
    this.onSelectionChange();
  }

  /** The item picked with the first of two taps, if any. */
  get selection(): SlotRef | null {
    return this.selected;
  }

  clearSelection(): void {
    this.select(null);
  }

  private tapSlot(ref: SlotRef): void {
    if (this.selected) {
      const from = this.selected;
      this.select(null);
      if (sameSlot(from, ref)) return;
      const moved = getSlot(this.party, from);
      const r = moveItem(this.party, from, ref);
      if (r.cursed) this.onSound('curse');
      else if (r.ok && moved) this.onSound(item(moved).sound);
      if (r.message) this.showToast(r.message, 3);
      this.refresh();
      return;
    }
    const id = getSlot(this.party, ref);
    if (!id) return;
    this.onSound(item(id).sound, 0.5);
    this.select(ref);
    // The open sheet explains the item in full; otherwise a short summary.
    if (!this.sheet.isOpen) this.showToast(shortInfo(id), 3.5);
  }

  private tapPortrait(hero: number): void {
    if (this.selected) {
      const from = this.selected;
      const id = getSlot(this.party, from);
      this.select(null);
      if (id && isDrinkable(item(id))) {
        const r = useOnHero(this.party, from, hero);
        if (r.ok) {
          this.onSound('drink');
          this.onUsed(hero, id);
          this.onTimeSpent(0.5);
        }
        if (r.message) this.showToast(r.message);
        this.refresh();
      } else {
        this.showToast('Положи предмет в руку героя или в сумку.');
      }
      return;
    }
    this.sheet.toggle(hero);
  }

  refresh(): void {
    this.party.heroes.forEach((h, i) => {
      const v = this.heroViews[i];
      const s = heroStats(h);
      v.hp.style.height = `${(100 * Math.max(0, h.hp)) / s.maxHp}%`;
      v.mp.style.height = `${s.maxMp ? (100 * h.mp) / s.maxMp : 0}%`;
      v.root.classList.toggle('dead', h.hp <= 0);
      const now = this.now();
      h.hands.forEach((id, k) => {
        v.hands[k].replaceChildren(...(id ? [itemImg(id)] : []), v.cds[k]);
        v.hands[k].classList.toggle('empty', !id);
        v.hands[k].dataset.rarity = (id && item(id).rarity) || '';
        const left = Math.max(0, h.ready[k] - now);
        v.cds[k].style.height = `${Math.min(100, (100 * left) / Math.max(0.01, h.cooldown[k]))}%`;
      });
    });
    this.party.bag.forEach((id, i) => {
      this.bagSlots[i].replaceChildren(...(id ? [itemImg(id)] : []));
      this.bagSlots[i].dataset.rarity = (id && item(id).rarity) || '';
    });
    this.sheet.refresh();
  }

  setFacing(d: Dir): void {
    this.compass.textContent = COMPASS[d];
  }

  /** Show a message right away, replacing whatever was on screen. */
  showToast(text: string, seconds = 2.4): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = seconds + text.length * 0.02;
  }

  /** Red flash and a floating number on a hero card. */
  flashDamage(hero: number, amount: number): void {
    const v = this.heroViews[hero];
    v.root.classList.remove('hit');
    void v.root.offsetWidth; // restart the CSS animation
    v.root.classList.add('hit');
    const n = el('div', 'dmg', v.portrait);
    n.textContent = `-${amount}`;
    setTimeout(() => n.remove(), 1000);
  }

  showGameOver(onRestart: () => void): void {
    const over = el('div', 'gameover', document.body);
    const box = el('div', 'gameover-inner', over);
    el('h2', '', box).textContent = 'Партия погибла';
    el('p', 'subtitle', box).textContent = 'Подземелье забирает ещё четверых.';
    const btn = el('button', 'btn', box);
    btn.type = 'button';
    btn.textContent = 'Начать заново';
    btn.addEventListener('click', onRestart);
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
  }
}
