import { type CraftResult, checkRecipe, craft, enchant, enchantBlock, enchantCost, listMats, PURIFY_COST, purify, purifyBlock, salvage, salvageYield } from '../game/craft';
import { getSlot, materialCount, type SlotRef } from '../game/inventory';
import { BASE_ITEMS, type HeroClass, item } from '../game/items';
import type { PartyState } from '../game/party';
import { GROUP_LABEL, type Recipe, RECIPES, type RecipeGroup, recipeClass, STATION_LABEL, type StationKind } from '../game/recipes';
import type { SfxId } from '../game/sounds';
import { assetUrl } from '../render/assets';
import { type InfoLine, itemLines } from './itemInfo';

/** What the panel shows: recipes by where they are made, item work, or the pouch. */
export type CraftTab = 'all' | StationKind | 'field' | 'items' | 'pouch';

const TABS: readonly { id: CraftTab; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'forge', label: 'Кузня' },
  { id: 'alchemy', label: 'Алхимия' },
  { id: 'altar', label: 'Алтарь' },
  { id: 'field', label: 'Походное' },
  { id: 'items', label: 'Вещи' },
  { id: 'pouch', label: 'Мешочек' },
];

const GROUP_ORDER: readonly RecipeGroup[] = ['materials', 'potions', 'bombs', 'food', 'weapons', 'armor', 'magic', 'jewels'];

/** Materials in catalogue order (for the pouch). */
const MATERIALS = BASE_ITEMS.filter((d) => d.material).map((d) => d.id);

/** Recipes sorted for the list: by group, then step, then name. */
const SORTED: readonly Recipe[] = [...RECIPES].sort((a, b) => {
  const g = GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
  if (g) return g;
  const t = (item(a.result).tier ?? 0) - (item(b.result).tier ?? 0);
  if (t) return t;
  return item(a.result).name.localeCompare(item(b.result).name, 'ru');
});

export type CraftOp = 'craft' | 'salvage' | 'enchant' | 'purify';

export interface CraftApi {
  /** Workstations within reach of the party right now. */
  stations(): ReadonlySet<StationKind>;
  /** The item picked in the bag or on a hero (the HUD's two-tap selection). */
  selected(): SlotRef | null;
  /** Forget the selection (after the item was used up or changed). */
  clearSelection(): void;
  depth(): number;
  /** Something was made or changed: spend the time, play the sound, show the effect. */
  done(op: CraftOp, result: CraftResult, station: StationKind | null): void;
  sound(id: SfxId, volume?: number): void;
  /** A message for the player. */
  say(text: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

function icon(id: string, parent: HTMLElement): HTMLImageElement {
  const img = el('img', 'craft-icon', parent);
  img.src = assetUrl(`items/${item(id).icon}.png`);
  img.alt = '';
  img.draggable = false;
  return img;
}

function lines(target: HTMLElement, list: InfoLine[]): void {
  for (const l of list) el('div', `ln ${l.tone ?? ''}`, target, l.text);
}

/**
 * The crafting panel over the 3D view: recipes (filtered by workstation and hero), what each
 * takes and what the party has, item work (take apart, enchant, lift a curse) on the item picked
 * in the bag, and the pouch of materials.
 */
export class CraftPanel {
  private readonly root: HTMLElement;
  private readonly near: HTMLElement;
  private readonly tabs = new Map<CraftTab, HTMLButtonElement>();
  private readonly filters: HTMLElement;
  private readonly heroChips = new Map<HeroClass | 'all', HTMLButtonElement>();
  private readonly onlyReady: HTMLButtonElement;
  private readonly list: HTMLElement;
  private readonly card: HTMLElement;
  private tab: CraftTab = 'all';
  private cls: HeroClass | 'all' = 'all';
  private ready = false;
  private picked: string | null = null;
  private pickedMat: string | null = null;

  constructor(
    host: HTMLElement,
    private readonly party: PartyState,
    private readonly api: CraftApi,
  ) {
    this.root = el('div', 'craft no-swipe', host);
    this.root.hidden = true;
    const head = el('div', 'craft-head', this.root);
    el('div', 'craft-title', head, 'Ремесло');
    this.near = el('div', 'craft-near', head);
    const close = el('button', 'sheet-close', head, '✕');
    close.type = 'button';
    close.addEventListener('click', () => this.close());

    const tabs = el('div', 'craft-tabs', this.root);
    for (const t of TABS) {
      const b = el('button', 'craft-tab', tabs, t.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (this.tab === t.id) return;
        this.api.sound('ui_page');
        this.tab = t.id;
        this.render();
      });
      this.tabs.set(t.id, b);
    }

    this.filters = el('div', 'craft-filters', this.root);
    const chip = (id: HeroClass | 'all', label: string) => {
      const b = el('button', 'craft-chip', this.filters, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.cls = id;
        this.render();
      });
      this.heroChips.set(id, b);
    };
    chip('all', 'Все герои');
    for (const h of party.heroes) if (!this.heroChips.has(h.def.cls)) chip(h.def.cls, h.def.name);
    this.onlyReady = el('button', 'craft-chip craft-ready', this.filters, 'Можно сделать');
    this.onlyReady.type = 'button';
    this.onlyReady.addEventListener('click', () => {
      this.ready = !this.ready;
      this.render();
    });

    const body = el('div', 'craft-body', this.root);
    this.list = el('div', 'craft-list', body);
    this.card = el('div', 'craft-card', body);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Open on a tab (a workstation's page when the party walks up to one). */
  open(tab?: CraftTab): void {
    if (!this.isOpen) this.api.sound('ui_open');
    if (tab) this.tab = tab;
    this.root.hidden = false;
    this.render();
  }

  close(): void {
    if (!this.isOpen) return;
    this.api.sound('ui_close');
    this.root.hidden = true;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** The party moved or something changed in the bag: redraw what depends on it. */
  refresh(): void {
    if (this.isOpen) this.render();
  }

  /** The HUD selection changed: item work follows it. */
  selectionChanged(): void {
    if (!this.isOpen) return;
    if (this.api.selected() && this.tab !== 'items') {
      // Picking an item while the recipes are shown: show what can be done with it.
      this.tab = 'items';
    }
    this.render();
  }

  // ------------------------------------------------------------------ render

  private render(): void {
    const stations = this.api.stations();
    this.near.textContent = stations.size ? `Рядом: ${[...stations].map((s) => STATION_LABEL[s]).join(', ')}` : 'Верстаков рядом нет — только походное';
    this.near.classList.toggle('none', !stations.size);
    for (const [id, b] of this.tabs) b.classList.toggle('on', id === this.tab);
    const recipes = this.tab !== 'items' && this.tab !== 'pouch';
    this.filters.hidden = !recipes;
    for (const [id, b] of this.heroChips) b.classList.toggle('on', id === this.cls);
    this.onlyReady.classList.toggle('on', this.ready);
    this.list.replaceChildren();
    this.card.replaceChildren();
    this.root.dataset.tab = this.tab;
    if (this.tab === 'items') this.renderItemWork(stations);
    else if (this.tab === 'pouch') this.renderPouch();
    else this.renderRecipes(stations);
  }

  private visible(r: Recipe): boolean {
    if (this.tab === 'field' && r.station !== null) return false;
    if (this.tab !== 'all' && this.tab !== 'field' && r.station !== this.tab) return false;
    if (this.cls !== 'all') {
      const c = recipeClass(r);
      const d = item(r.result);
      // A hero's own gear, and gear anyone can use.
      if (c !== this.cls && !(c === null && d.slot && !d.material && !d.thrown)) return false;
    }
    return true;
  }

  private renderRecipes(stations: ReadonlySet<StationKind>): void {
    let group: RecipeGroup | null = null;
    let shown = 0;
    let firstOk: Recipe | null = null;
    let pickedVisible = false;
    for (const r of SORTED) {
      if (!this.visible(r)) continue;
      const c = checkRecipe(this.party, r, stations);
      if (this.ready && !c.ok) continue;
      if (r.group !== group) {
        group = r.group;
        el('div', 'craft-group', this.list, GROUP_LABEL[group]);
      }
      const d = item(r.result);
      const row = el('div', `craft-row${c.ok ? ' ok' : ''}${r.id === this.picked ? ' picked' : ''}`, this.list);
      icon(r.result, row);
      const name = el('div', 'craft-name', row, `${d.name}${r.count > 1 ? ` ×${r.count}` : ''}`);
      if (d.cls) name.dataset.cls = d.cls;
      const have = c.needs.filter((n) => n.have >= n.need).length;
      el('div', 'craft-state', row, c.ok ? '✓' : c.station && have === c.needs.length ? STATION_LABEL[c.station].split(' ')[0] : `${have}/${c.needs.length}`);
      row.addEventListener('click', () => {
        this.picked = r.id;
        this.api.sound('item_paper', 0.5);
        this.render();
      });
      shown++;
      if (c.ok && !firstOk) firstOk = r;
      if (r.id === this.picked) pickedVisible = true;
    }
    if (!shown) {
      el('div', 'craft-empty', this.list, this.ready ? 'Пока ничего не сделать: собирай материалы и подходи к верстакам.' : 'Здесь пусто.');
    }
    const r = pickedVisible ? RECIPES.find((x) => x.id === this.picked)! : firstOk;
    if (r) this.renderRecipeCard(r, stations);
    else lines(this.card, [{ text: 'Выбери рецепт — здесь будет видно, что он даёт и что для него нужно.', tone: 'dim' }]);
  }

  private renderRecipeCard(r: Recipe, stations: ReadonlySet<StationKind>): void {
    const c = checkRecipe(this.party, r, stations);
    const top = el('div', 'craft-card-top', this.card);
    icon(r.result, top);
    const info = el('div', '', top);
    const main = itemLines(r.result);
    lines(info, main.slice(0, 2));
    el('div', 'ln sep', this.card, 'Нужно:');
    for (const n of c.needs) {
      const row = el('div', `craft-need ${n.have >= n.need ? 'good' : 'bad'}`, this.card);
      icon(n.id, row);
      el('span', '', row, `${item(n.id).name}${n.fromBag ? ' (в сумке)' : ''}`);
      el('b', '', row, `${n.have}/${n.need}`);
    }
    const where = r.station ? STATION_LABEL[r.station] : 'где угодно';
    el('div', `ln ${c.station ? 'bad' : 'good'}`, this.card, r.station ? `Где: ${where}${c.station ? ' — подойди к ней' : ' — рядом'}` : 'Где: где угодно (походное)');
    if (c.bagFull) el('div', 'ln bad', this.card, 'Сумка полна.');
    const btn = el('button', 'btn craft-make', this.card, 'Создать');
    btn.type = 'button';
    btn.disabled = !c.ok;
    btn.addEventListener('click', () => {
      const res = craft(this.party, r, this.api.stations());
      if (!res.ok) {
        this.api.say(res.message);
        return;
      }
      this.api.done('craft', res, r.station);
      this.render();
    });
    lines(this.card, main.slice(2));
  }

  private renderItemWork(stations: ReadonlySet<StationKind>): void {
    const ref = this.api.selected();
    const id = ref ? getSlot(this.party, ref) : null;
    el('div', 'craft-hint', this.list, 'Выбери предмет в сумке справа или на герое (долгое нажатие на руку).');
    if (!ref || !id) {
      lines(this.card, [
        { text: 'Работа с вещами', tone: 'name' },
        { text: 'Разобрать — получить часть материалов обратно (только из сумки).', tone: 'dim' },
        { text: 'Зачаровать — добавить случайное свойство (у алтаря чар).', tone: 'dim' },
        { text: 'Очистить — снять проклятие святой водой (у алтаря чар).', tone: 'dim' },
      ]);
      return;
    }
    const top = el('div', 'craft-card-top', this.list);
    icon(id, top);
    const info = el('div', '', top);
    lines(info, itemLines(id).slice(0, -1));

    const section = (title: string, detail: string, block: string | null, op: CraftOp, act: () => CraftResult) => {
      const box = el('div', 'craft-op', this.card);
      el('div', 'ln name', box, title);
      el('div', 'ln dim', box, detail);
      if (block) el('div', 'ln bad', box, block);
      const b = el('button', 'btn craft-make', box, title);
      b.type = 'button';
      b.disabled = !!block;
      b.addEventListener('click', () => {
        const res = act();
        if (!res.ok) {
          if (res.message) this.api.say(res.message);
          return;
        }
        if (op === 'salvage') this.api.clearSelection();
        this.api.done(op, res, op === 'salvage' ? null : 'altar');
        this.render();
      });
    };

    const got = salvageYield(id);
    const salvageBlock = !Object.keys(got).length ? 'Это не разобрать.' : ref.kind !== 'bag' ? 'Сначала положи вещь в сумку.' : null;
    section('Разобрать', Object.keys(got).length ? `Даст: ${listMats(got)}` : 'Ничего не даст.', salvageBlock, 'salvage', () => salvage(this.party, ref));

    const d = item(id);
    if (d.cursed) {
      section('Очистить', `Стоит: ${item(PURIFY_COST.item).name} ×1, ${listMats(PURIFY_COST.mats)}`, purifyBlock(this.party, id, stations), 'purify', () =>
        purify(this.party, ref, this.api.stations()),
      );
    } else {
      section('Зачаровать', `Стоит: ${listMats(enchantCost(id))}`, enchantBlock(this.party, id, stations), 'enchant', () =>
        enchant(this.party, ref, this.api.depth(), Math.random, this.api.stations()),
      );
    }
  }

  private renderPouch(): void {
    const owned = MATERIALS.filter((m) => materialCount(this.party, m) > 0);
    if (!owned.length) {
      el('div', 'craft-empty', this.list, 'Мешочек пуст. Обыскивай бочки и ящики, добывай руду и травы, разделывай добычу.');
    }
    const grid = el('div', 'craft-pouch', this.list);
    for (const m of owned) {
      const cell = el('div', `slot craft-mat${m === this.pickedMat ? ' selected' : ''}`, grid);
      icon(m, cell);
      el('b', 'craft-count', cell, String(materialCount(this.party, m)));
      cell.addEventListener('click', () => {
        this.pickedMat = m;
        this.api.sound(item(m).sound, 0.5);
        this.render();
      });
    }
    const m = this.pickedMat && materialCount(this.party, this.pickedMat) > 0 ? this.pickedMat : owned[0];
    if (!m) {
      lines(this.card, [{ text: 'Материалы не занимают место в сумке.', tone: 'dim' }]);
      return;
    }
    lines(this.card, [{ text: `${item(m).name} ×${materialCount(this.party, m)}`, tone: 'name' }, { text: item(m).description, tone: 'dim' }]);
    const uses = RECIPES.filter((r) => r.mats[m]).map((r) => item(r.result).name);
    if (uses.length) {
      el('div', 'ln sep', this.card, 'Идёт на:');
      const shown = [...new Set(uses)];
      lines(this.card, [{ text: shown.slice(0, 12).join(', ') + (shown.length > 12 ? ` и ещё ${shown.length - 12}` : '') }]);
    }
  }
}
