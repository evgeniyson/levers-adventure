import { getSlot, type SlotRef, sameSlot } from '../game/inventory';
import { item } from '../game/items';
import { EQUIP_LABEL, type EquipKey, type PartyState } from '../game/party';
import type { SfxId } from '../game/sounds';
import { heroStats, weaponStats, xpForLevel } from '../game/stats';
import { assetUrl } from '../render/assets';
import { compareLines, type InfoLine, itemLines, signed } from './itemInfo';

export interface SheetApi {
  /** Same two-tap item handling as the panel. */
  tapSlot(ref: SlotRef): void;
  selected(): SlotRef | null;
  /** Book sounds: opening, turning to another hero, closing. */
  sound(id: SfxId): void;
}

type DollSlot = { key: EquipKey } | { hand: 0 | 1 } | null;

/** Paper-doll layout (3x3). */
const DOLL: DollSlot[] = [{ key: 'neck' }, { key: 'head' }, { key: 'back' }, { hand: 0 }, { key: 'body' }, { hand: 1 }, { key: 'finger' }, { key: 'feet' }, { key: 'hands' }];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

function renderLines(target: HTMLElement, lines: InfoLine[]): void {
  target.replaceChildren(...lines.map((l) => el('div', `ln ${l.tone ?? ''}`, undefined, l.text)));
}

/**
 * Character sheet over the 3D view: portrait, level, attributes and derived stats, worn gear
 * on a paper doll, and a card that spells out what the selected item gives (and the difference
 * against what is worn). The bag stays usable on the right panel.
 */
export class CharacterSheet {
  hero = -1;
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly portrait: HTMLImageElement;
  private readonly level: HTMLElement;
  private readonly xpBar: HTMLElement;
  private readonly vitals: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly card: HTMLElement;
  private readonly slots = new Map<string, HTMLElement>();

  constructor(
    host: HTMLElement,
    private readonly party: PartyState,
    private readonly api: SheetApi,
  ) {
    this.root = el('div', 'sheet no-swipe', host);
    this.root.hidden = true;
    const head = el('div', 'sheet-head', this.root);
    const prev = el('button', 'sheet-nav', head, '◀');
    this.title = el('div', 'sheet-title', head);
    const next = el('button', 'sheet-nav', head, '▶');
    const close = el('button', 'sheet-close', head, '✕');
    prev.addEventListener('click', () => this.open((this.hero + 3) % 4));
    next.addEventListener('click', () => this.open((this.hero + 1) % 4));
    close.addEventListener('click', () => this.close());

    const body = el('div', 'sheet-body', this.root);
    const left = el('div', 'sheet-left', body);
    this.portrait = el('img', 'sheet-portrait', left);
    this.portrait.draggable = false;
    this.level = el('div', 'sheet-level', left);
    const xp = el('div', 'sheet-xp', left);
    this.xpBar = el('i', '', xp);
    this.vitals = el('div', 'sheet-vitals', left);

    const doll = el('div', 'sheet-doll', body);
    DOLL.forEach((d) => {
      if (!d) {
        el('div', 'doll-gap', doll);
        return;
      }
      const s = el('div', 'slot doll-slot', doll);
      el('span', 'doll-label', s, 'key' in d ? EQUIP_LABEL[d.key] : d.hand === 0 ? 'Рука Л' : 'Рука П');
      s.addEventListener('click', () => {
        const ref = this.refFor(d);
        if (ref) this.api.tapSlot(ref);
      });
      this.slots.set(this.slotKey(d), s);
    });

    this.stats = el('div', 'sheet-stats', body);
    this.card = el('div', 'sheet-card', this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  private slotKey(d: Exclude<DollSlot, null>): string {
    return 'key' in d ? d.key : `hand${d.hand}`;
  }

  private refFor(d: Exclude<DollSlot, null>): SlotRef | null {
    if (this.hero < 0) return null;
    return 'key' in d ? { kind: 'equip', hero: this.hero, slot: d.key } : { kind: 'hand', hero: this.hero, hand: d.hand };
  }

  /** The doll slot element for a ref, if it belongs to the hero shown. */
  slotEl(ref: SlotRef): HTMLElement | null {
    if (!this.isOpen || ref.kind === 'bag' || ref.hero !== this.hero) return null;
    return this.slots.get(ref.kind === 'equip' ? ref.slot : `hand${ref.hand}`) ?? null;
  }

  open(hero: number): void {
    const wasOpen = this.isOpen;
    if (!wasOpen || hero !== this.hero) this.api.sound(wasOpen ? 'ui_page' : 'ui_open');
    this.hero = hero;
    this.root.hidden = false;
    this.refresh();
  }

  close(): void {
    if (!this.isOpen) return;
    this.api.sound('ui_close');
    this.root.hidden = true;
    this.hero = -1;
  }

  toggle(hero: number): void {
    if (this.isOpen && this.hero === hero) this.close();
    else this.open(hero);
  }

  refresh(): void {
    if (!this.isOpen) return;
    const h = this.party.heroes[this.hero];
    const s = heroStats(h);
    this.title.textContent = `${h.def.name} — ${h.def.title}`;
    this.portrait.src = assetUrl(`portraits/${h.def.portrait}.png`);
    this.portrait.classList.toggle('dead', h.hp <= 0);
    const lo = xpForLevel(h.level);
    const hi = xpForLevel(h.level + 1);
    this.level.textContent = `Уровень ${h.level} · опыт ${h.xp}/${hi}`;
    this.xpBar.style.width = `${(100 * (h.xp - lo)) / (hi - lo)}%`;
    this.vitals.replaceChildren(
      el('div', 'ln hp', undefined, `Здоровье ${Math.max(0, h.hp)}/${s.maxHp}`),
      el('div', 'ln mp', undefined, `Мана ${h.mp}/${s.maxMp}`),
    );

    // Paper doll.
    for (const d of DOLL) {
      if (!d) continue;
      const slot = this.slots.get(this.slotKey(d))!;
      const ref = this.refFor(d)!;
      const id = getSlot(this.party, ref);
      const label = slot.querySelector('.doll-label')!;
      slot.replaceChildren(label);
      slot.classList.toggle('empty', !id);
      if (id) {
        const img = document.createElement('img');
        img.src = assetUrl(`items/${item(id).icon}.png`);
        img.draggable = false;
        if (item(id).cursed) img.classList.add('cursed');
        slot.appendChild(img);
      }
      slot.dataset.rarity = (id && item(id).rarity) || '';
      const sel = this.api.selected();
      slot.classList.toggle('selected', !!sel && sameSlot(sel, ref));
    }

    // Attributes and derived stats.
    const attr = (label: string, base: number, total: number) => {
      const diff = total - base;
      return el('div', `ln ${diff > 0 ? 'good' : diff < 0 ? 'bad' : ''}`, undefined, `${label} ${total}${diff ? ` (${signed(diff)})` : ''}`);
    };
    // Base: born with, grown by levels and raised for good by elixirs; the rest comes from gear.
    const prim = (k: 'str' | 'dex' | 'vit' | 'wil') => h.def.attrs[k] + (h.def.primary === k ? h.level - 1 : 0) + h.perm[k];
    const rows: HTMLElement[] = [
      attr('Сила', prim('str'), s.str),
      attr('Ловкость', prim('dex'), s.dex),
      attr('Выносливость', prim('vit'), s.vit),
      attr('Воля', prim('wil'), s.wil),
      el('div', 'ln sep', undefined, `Броня ${s.armor}`),
      el('div', 'ln', undefined, `Уклонение ${s.evasion}%`),
      el('div', 'ln', undefined, `Меткость ${signed(s.accuracy)}%`),
    ];
    if (s.speed) rows.push(el('div', 'ln good', undefined, `Скорость атаки +${s.speed}%`));
    if (s.thorns) rows.push(el('div', 'ln good', undefined, `Шипы ${s.thorns}`));
    for (const hand of [0, 1] as const) {
      const ws = weaponStats(h, hand, s);
      const label = hand === 0 ? 'Л' : 'П';
      rows.push(
        el(
          'div',
          `ln ${hand === 0 ? 'sep' : ''}`,
          undefined,
          ws ? `${label}: ${ws.name} ${ws.min}–${ws.max}, ${ws.cooldown} х.` : `${label}: ${h.hands[hand] ? item(h.hands[hand]!).name : '—'}`,
        ),
      );
    }
    this.stats.replaceChildren(...rows);
    this.refreshCard();
  }

  /** The card explains the selected item (anywhere: bag, hands, doll). */
  refreshCard(): void {
    if (!this.isOpen) return;
    const sel = this.api.selected();
    const id = sel ? getSlot(this.party, sel) : null;
    if (!id) {
      renderLines(this.card, [{ text: 'Нажми на предмет в сумке или на герое — здесь будет видно, что и сколько он даёт.', tone: 'dim' }]);
      return;
    }
    const h = this.party.heroes[this.hero];
    const main = itemLines(id, h);
    const cmp = compareLines(id, h);
    renderLines(this.card, cmp.length ? [...main, ...cmp] : main);
  }
}
