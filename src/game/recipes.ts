import { BASE_ITEMS, type Family, type HeroClass, item, type ItemDef } from './items';

/** Where a recipe can be made: at one of the three workstations, or anywhere. */
export type StationKind = 'forge' | 'alchemy' | 'altar';

export const STATION_LABEL: Readonly<Record<StationKind, string>> = {
  forge: 'Кузня',
  alchemy: 'Алхимический стол',
  altar: 'Алтарь чар',
};

/** Recipe groups, in the order the crafting panel lists them. */
export type RecipeGroup = 'materials' | 'potions' | 'bombs' | 'food' | 'weapons' | 'armor' | 'magic' | 'jewels';

export const GROUP_LABEL: Readonly<Record<RecipeGroup, string>> = {
  materials: 'Материалы',
  potions: 'Зелья',
  bombs: 'Бомбы',
  food: 'Еда',
  weapons: 'Оружие',
  armor: 'Доспехи',
  magic: 'Магия',
  jewels: 'Украшения',
};

export interface Recipe {
  id: string;
  /** Item made. */
  result: string;
  /** How many of it. */
  count: number;
  /** Materials from the pouch. */
  mats: Readonly<Record<string, number>>;
  /** Items from the bag (by base id): one thing made out of others. */
  items?: Readonly<Record<string, number>>;
  /** Workstation needed (null: anywhere). */
  station: StationKind | null;
  group: RecipeGroup;
}

// ------------------------------------------------------------ hand-written

const R = (result: string, mats: Record<string, number>, station: StationKind | null, group: RecipeGroup, count = 1, id = `make:${result}`): Recipe => ({
  id,
  result,
  count,
  mats,
  station,
  group,
});

const BASIC: Recipe[] = [
  // Anywhere: refine what the dungeon gives, brew the simple potions.
  R('leather', { hide: 2 }, null, 'materials'),
  R('silk', { web: 3 }, null, 'materials'),
  R('potion_health', { herb: 2, flask: 1 }, null, 'potions'),
  R('potion_mana', { glowcap: 2, flask: 1 }, null, 'potions'),
  // Forge: smelting.
  R('iron_ingot', { iron_ore: 2, coal: 1 }, 'forge', 'materials'),
  R('steel_ingot', { iron_ingot: 1, coal: 2 }, 'forge', 'materials'),
  R('silver_ingot', { silver_ore: 2, coal: 1 }, 'forge', 'materials'),
  R('deep_ingot', { deep_ore: 2, coal: 2 }, 'forge', 'materials'),
  // Altar: grind a crystal into dust for enchanting.
  R('arcane_dust', { mana_crystal: 1 }, 'altar', 'materials', 2),
  // Alchemy table.
  R('potion_health_big', { herb: 3, slime_gel: 1, flask: 1 }, 'alchemy', 'potions'),
  { ...R('potion_health_big', {}, 'alchemy', 'potions', 1, 'mix:potion_health_big'), items: { potion_health: 2 } },
  R('potion_mana_big', { glowcap: 3, mana_crystal: 1, flask: 1 }, 'alchemy', 'potions'),
  { ...R('potion_mana_big', {}, 'alchemy', 'potions', 1, 'mix:potion_mana_big'), items: { potion_mana: 2 } },
  R('potion_rejuv', { herb: 2, glowcap: 2, slime_gel: 1, flask: 1 }, 'alchemy', 'potions'),
  R('elixir_str', { ruby: 1, fang: 2, dark_essence: 1, flask: 1 }, 'alchemy', 'potions'),
  R('elixir_dex', { emerald: 1, venom: 1, dark_essence: 1, flask: 1 }, 'alchemy', 'potions'),
  R('elixir_vit', { amethyst: 1, troll_hide: 1, dark_essence: 1, flask: 1 }, 'alchemy', 'potions'),
  R('elixir_wil', { sapphire: 1, mana_crystal: 2, dark_essence: 1, flask: 1 }, 'alchemy', 'potions'),
  R('fire_bomb', { sulfur: 2, coal: 1, flask: 1 }, 'alchemy', 'bombs'),
  R('frost_bomb', { mana_crystal: 1, slime_gel: 2, flask: 1 }, 'alchemy', 'bombs'),
  R('poison_flask', { venom: 2, mushroom: 1, flask: 1 }, 'alchemy', 'bombs'),
  R('mushroom_stew', { mushroom: 3, herb: 1 }, 'alchemy', 'food'),
  R('holy_water', { silver_ingot: 1, herb: 1, flask: 1 }, 'altar', 'bombs'),
];

// --------------------------------------------------------- generated gear

/** Material lines, resolved per quality step. */
type Line = 'metal' | 'wood' | 'leather' | 'cloth' | 'string' | string;

const METAL = ['iron_ingot', 'steel_ingot', 'steel_ingot', 'deep_ingot', 'deep_ingot'] as const;

/** What one of a family is made of, in material lines. */
const PROFILE: Partial<Record<Family, Partial<Record<Line, number>>>> = {
  axe: { metal: 2, wood: 1 },
  greataxe: { metal: 3, wood: 1 },
  hammer: { metal: 2, wood: 1 },
  maul: { metal: 3, wood: 2 },
  throwing_axe: { metal: 1, wood: 1 },
  sword: { metal: 2, leather: 1 },
  greatsword: { metal: 3, leather: 1 },
  mace: { metal: 2, wood: 1 },
  spear: { metal: 1, wood: 2 },
  dagger: { metal: 1, leather: 1 },
  knives: { metal: 2 },
  bow: { wood: 2, string: 1 },
  longbow: { wood: 3, string: 1 },
  crossbow: { metal: 1, wood: 2, string: 1 },
  scroll: { cloth: 1, arcane_dust: 1 },
  wand: { wood: 1, mana_crystal: 1 },
  staff: { wood: 2, mana_crystal: 2 },
  pickaxe: { metal: 2, wood: 1 },
  shield: { metal: 1, wood: 2 },
  buckler: { metal: 1, leather: 1 },
  parry: { metal: 1, leather: 1 },
  orb: { mana_crystal: 3 },
  tome: { leather: 1, cloth: 2, arcane_dust: 1 },
  mask: { leather: 2 },
  circlet: { silver_ingot: 1, mana_crystal: 1 },
  quiver: { leather: 2, wood: 1 },
  cloak: { cloth: 3 },
  ring: { silver_ingot: 1, mana_crystal: 1 },
  amulet: { silver_ingot: 1, mana_crystal: 1 },
};

/** Armour pieces: by weight. */
const ARMOR_PROFILE: Record<'heavy' | 'light' | 'cloth', Partial<Record<Family, Partial<Record<Line, number>>>>> = {
  heavy: { helm: { metal: 2, leather: 1 }, plate: { metal: 4, leather: 1 }, gauntlets: { metal: 1, leather: 1 }, gloves: { metal: 1, leather: 1 }, boots: { metal: 1, leather: 1 }, jerkin: { metal: 2, leather: 2 } },
  light: { helm: { leather: 2 }, hood: { leather: 1, cloth: 1 }, plate: { metal: 2, leather: 2 }, jerkin: { leather: 3 }, gloves: { leather: 1 }, gauntlets: { leather: 2 }, boots: { leather: 2 } },
  cloth: { hat: { cloth: 2 }, hood: { cloth: 2 }, robe: { cloth: 3 }, jerkin: { cloth: 3 }, gloves: { cloth: 1 }, boots: { leather: 1, cloth: 1 }, helm: { cloth: 2 } },
};

/** Each class line's gem. */
const CLASS_GEM: Readonly<Record<HeroClass, string>> = { warrior: 'ruby', knight: 'amethyst', ranger: 'emerald', mage: 'sapphire' };

/** Extra ingredients for elemental weapons. */
const ELEMENT_MAT = { fire: ['sulfur', 1], frost: ['mana_crystal', 1], shock: ['amethyst', 1], poison: ['venom', 2], holy: ['silver_ingot', 1], arcane: ['arcane_dust', 1] } as const;

/** Magic things are made at the altar; all other gear at the forge. */
const ALTAR_FAMILIES: ReadonlySet<Family> = new Set(['scroll', 'wand', 'staff', 'orb', 'tome', 'ring', 'amulet', 'circlet']);

function resolve(line: Line, tier: number): string {
  if (line === 'metal') return METAL[tier - 1];
  if (line === 'cloth') return tier >= 2 ? 'silk' : 'cloth';
  if (line === 'string') return tier >= 2 ? 'silk' : 'web';
  return line;
}

/** Materials for a piece of gear: its family's recipe in this step's materials, plus extras for better steps. */
export function gearMaterials(d: ItemDef): Record<string, number> {
  const tier = d.tier ?? 1;
  const out: Record<string, number> = {};
  const add = (id: string, n: number) => {
    if (n > 0) out[id] = (out[id] ?? 0) + n;
  };
  const profile = d.recipe ? null : (d.weight ? ARMOR_PROFILE[d.weight][d.family!] : undefined) ?? PROFILE[d.family!];
  if (d.recipe) for (const [k, n] of Object.entries(d.recipe)) add(k, n);
  else if (profile) for (const [line, n] of Object.entries(profile)) add(resolve(line, tier), n!);
  // Bowstrings at the first step are spun from raw web: two of them.
  if (!d.recipe && out.web) out.web = 2;
  if (!d.recipe) {
    const gem = d.cls ? CLASS_GEM[d.cls] : 'ruby';
    if (tier >= 3) add(gem, 1);
    if (tier >= 4) {
      add('mana_crystal', 1);
      add('arcane_dust', 1);
    }
    if (tier >= 5) {
      add('dark_essence', 1);
      add('arcane_dust', 1);
    }
    if (d.element) add(ELEMENT_MAT[d.element][0], ELEMENT_MAT[d.element][1]);
  }
  return out;
}

function gearGroup(d: ItemDef): RecipeGroup {
  if (d.family === 'ring' || d.family === 'amulet') return 'jewels';
  if (d.family && ALTAR_FAMILIES.has(d.family)) return 'magic';
  if (d.attack) return 'weapons';
  return 'armor';
}

/** Can this hand-made item be crafted from materials? Gear with a quality step, not one-of-a-kind things. */
function craftableGear(d: ItemDef): boolean {
  return !!d.slot && !!d.tier && !d.unique && !d.thrown && !d.material && Object.keys(gearMaterials(d)).length > 0;
}

const GEAR: Recipe[] = BASE_ITEMS.filter(craftableGear).map((d) =>
  R(d.id, gearMaterials(d), d.family && ALTAR_FAMILIES.has(d.family) ? 'altar' : 'forge', gearGroup(d)),
);

/** Every recipe. */
export const RECIPES: readonly Recipe[] = [...BASIC, ...GEAR];

export function recipe(id: string): Recipe {
  const r = RECIPES.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown recipe ${id}`);
  return r;
}

/** The recipe that makes an item from materials (for salvage yields). */
export function recipeFor(itemId: string): Recipe | null {
  return RECIPES.find((r) => r.result === itemId && !r.items) ?? null;
}

/** Whose line a recipe belongs to (class gear), for the crafting panel's filter. */
export function recipeClass(r: Recipe): HeroClass | null {
  return item(r.result).cls ?? null;
}
