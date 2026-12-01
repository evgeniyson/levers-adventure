import type { Dir } from '../core/grid';
import { item } from '../game/items';
import type { HeroState, PartyState } from '../game/party';
import { assetUrl } from '../render/assets';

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
  img.title = def.name;
  img.draggable = false;
  if (def.cursed) img.classList.add('cursed');
  return img;
}

interface HeroView {
  root: HTMLElement;
  hp: HTMLElement;
  mp: HTMLElement;
  hands: HTMLElement[];
}

/** Right-hand panel: party cards (2x2 formation) and the shared bag. */
export class Hud {
  private readonly heroViews: HeroView[] = [];
  private readonly bagSlots: HTMLElement[] = [];
  private readonly compass: HTMLElement;
  private readonly toast: HTMLElement;
  private toastTimer = 0;

  constructor(panel: HTMLElement, view: HTMLElement, private readonly party: PartyState) {
    panel.style.backgroundImage = `url(${assetUrl('textures/darkstone.png')})`;
    const partyEl = el('div', 'party', panel);
    party.heroes.forEach((h, i) => this.heroViews.push(this.buildHero(partyEl, h, i)));

    const bag = el('div', 'bag', panel);
    party.bag.forEach(() => this.bagSlots.push(el('div', 'slot bag-slot', bag)));

    this.compass = el('div', 'compass no-swipe', view);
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
    const handsCol = el('div', 'hands', body);
    const hands = [el('div', 'slot hand', handsCol), el('div', 'slot hand', handsCol)];
    const bars = el('div', 'bars', body);
    const hp = el('i', '', el('div', 'bar hp', bars));
    const mp = el('i', '', el('div', 'bar mp', bars));
    root.title = `${h.def.name} — ${h.def.title}`;
    return { root, hp, mp, hands };
  }

  refresh(): void {
    this.party.heroes.forEach((h, i) => {
      const v = this.heroViews[i];
      v.hp.style.height = `${(100 * h.hp) / h.def.maxHp}%`;
      v.mp.style.height = `${(100 * h.mp) / h.def.maxMp}%`;
      h.hands.forEach((id, k) => {
        v.hands[k].replaceChildren(...(id ? [itemImg(id)] : []));
        v.hands[k].classList.toggle('empty', !id);
      });
    });
    this.party.bag.forEach((id, i) => this.bagSlots[i].replaceChildren(...(id ? [itemImg(id)] : [])));
  }

  setFacing(d: Dir): void {
    this.compass.textContent = COMPASS[d];
  }

  showToast(text: string, seconds = 2.2): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = seconds;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
  }
}
