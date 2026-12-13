import { type Dir, DIRS, dirDx, dirDy } from '../core/grid';
import type { Dungeon } from '../world/Dungeon';
import {
  blocksCell,
  type ChestDef,
  type ContainerDef,
  type DecorDef,
  type DoorDef,
  doorAxis,
  type LevelDef,
  type NodeDef,
  type PlateDef,
  type SecretDef,
  type StationDef,
  type SwitchDef,
  type TrapDef,
} from '../world/level';
import { adjacentDir, exposedHeroes, lineOfSight, relativeSide, roll, stepToward } from './combat';
import { consumeItem, damageHero, gainItem, refillHand } from './inventory';
import { type Element, type Family, item } from './items';
import { type ContainerKind, monsterLoot, type NodeKind, nodeYield, WALL_NODES } from './loot';
import { MONSTERS, type MonsterDef } from './monsters';
import type { PartyPos } from './movement';
import type { PartyState } from './party';
import type { StationKind } from './recipes';
import type { SfxId } from './sounds';
import { grantXp, heroStats, manaRegenTicks, weaponStats } from './stats';

export interface DoorState {
  def: DoorDef;
  open: boolean;
  locked: boolean;
  axis: 'x' | 'z';
}

export interface SwitchState {
  def: SwitchDef;
  /** Lever position (buttons stay false). */
  on: boolean;
  /** Increments on every use so views can replay the press animation. */
  uses: number;
}

export interface PlateState {
  def: PlateDef;
  pressed: boolean;
  used: boolean;
}

export interface TrapState {
  def: TrapDef;
  fired: number;
}

export interface ChestState {
  def: ChestDef;
  open: boolean;
  locked: boolean;
  loot: string[];
}

export interface FloorItem {
  id: string;
  x: number;
  y: number;
  item: string;
}

export interface SecretState {
  def: SecretDef;
  open: boolean;
}

/** A barrel, crate, sack, urn, coffin or bookshelf: searched once. */
export interface ContainerState {
  def: ContainerDef;
  searched: boolean;
  loot: string[];
}

/** An ore vein, a crystal, a patch of mushrooms or herbs, bones, webs: gathered once. */
export interface NodeState {
  def: NodeDef;
  gathered: boolean;
}

/** A forge, an alchemy table or an enchanting altar. */
export interface StationState {
  def: StationDef;
  /** Increments every time something is made there (views replay their glow). */
  uses: number;
}

export type HitCause = 'burn' | 'poison' | 'thorns' | 'splash' | 'trap';

export interface MonsterState {
  id: string;
  def: MonsterDef;
  /** Strength level and the stats scaled by it. */
  level: number;
  maxHp: number;
  damage: [number, number];
  armor: number;
  xp: number;
  x: number;
  y: number;
  facing: Dir;
  hp: number;
  hunting: boolean;
  dead: boolean;
  /** Game time of its next action. */
  readyAt: number;
  drops: string[];
  /** Counters the views watch to replay animations. */
  attacks: number;
  hurts: number;
  moves: number;
  /** Fire: actions left to burn and the damage of each. */
  burn: number;
  burnDamage: number;
  /** Poison: actions left and the damage of each. */
  poison: number;
  poisonDamage: number;
  /** Frost: slowed until this game time. */
  chilledUntil: number;
}

/** Game time each party action costs (ticks). Time only flows while the party acts. */
export const ACTION_TIME = { step: 1, turn: 0.5, bump: 0.3, interact: 0.6, attack: 0.4, drink: 0.5, wait: 1, search: 1, gather: 1.5, craft: 1 } as const;

/** Chance for a hero's blow to land. */
const HERO_ACCURACY = { melee: 0.85, ranged: 0.8, spell: 0.92 } as const;

/** How the damage-over-time statuses work: actions they last and the share of the blow per tick. */
const BURN = { actions: 3, share: 0.3 } as const;
const POISON = { actions: 4, share: 0.2 } as const;
/** Frost holds a monster back by this share of its step time (once per chill). */
const CHILL = { delay: 0.6, lasts: 2.5 } as const;

/** What flies from the party to its target. */
export type ShotKind = 'arrow' | 'bolt' | 'spell' | 'bomb' | 'axe' | 'knife';

/** Effects drawn at a grid cell. */
export type FxKind = 'burst' | 'death' | 'search' | 'gather' | 'dust' | 'sparkle';

export type WorldEvent =
  | { type: 'message'; text: string }
  | { type: 'damage'; hero: number; amount: number }
  | { type: 'rumble' }
  /** A sound coming from a grid cell (the audio layer pans/attenuates it), optionally a moment later. */
  | { type: 'sound'; id: SfxId; x: number; y: number; delay?: number }
  /**
   * A blow landed on (amount > 0) or missed (amount 0) a monster — for floating numbers and sparks.
   * `cause` marks damage that did not come from a strike; `delay` waits for a projectile.
   */
  | { type: 'monsterHit'; id: string; amount: number; element?: Element | null; cause?: HitCause; delay?: number }
  /** Heroes (by index) who just reached a new level. */
  | { type: 'levelUp'; heroes: number[] }
  /** The party stepped onto the stairs down. */
  | { type: 'stairs' }
  /** A projectile from the party's cell to the monster `target` in cell `to`, taking `flight` seconds. */
  | { type: 'shot'; hero: number; hand: 0 | 1; item: string | null; kind: ShotKind; element: Element | null; from: { x: number; y: number }; to: { x: number; y: number }; flight: number; target: string }
  /** A visual effect at a cell; `what` names the container, node or monster for colours, `side` the wall it is on. */
  | { type: 'fx'; kind: FxKind; x: number; y: number; delay?: number; element?: Element | null; what?: string; side?: Dir }
  /** The party used a workstation: open the crafting panel on its page. */
  | { type: 'craft'; station: StationKind };

export type SoundEvent = Extract<WorldEvent, { type: 'sound' }>;

function snd(id: SfxId, x: number, y: number, delay = 0): WorldEvent {
  return delay > 0 ? { type: 'sound', id, x, y, delay } : { type: 'sound', id, x, y };
}

/** What a hero's blow sounds like when it lands. */
const IMPACT = { melee: 'hit', ranged: 'arrow_hit', spell: 'spell_hit' } as const satisfies Record<string, SfxId>;

/** Thrown weapons whoosh instead of twanging. */
const THROWN_FAMILIES: ReadonlySet<Family> = new Set(['bomb', 'throwing_axe', 'knives']);

const SHOT_OF: Partial<Record<Family, ShotKind>> = {
  bow: 'arrow',
  longbow: 'arrow',
  crossbow: 'bolt',
  bomb: 'bomb',
  throwing_axe: 'axe',
  knives: 'knife',
};

const CONTAINER_SOUND: Readonly<Record<ContainerKind, SfxId>> = {
  barrel: 'item_wood',
  crate: 'item_wood',
  sack: 'item_leather',
  urn: 'item_gem',
  coffin: 'chest',
  bookshelf: 'item_paper',
};

const NODE_SOUND: Readonly<Record<NodeKind, SfxId>> = {
  iron_vein: 'hit',
  coal_vein: 'hit',
  silver_vein: 'hit',
  deep_vein: 'hit',
  sulfur_vein: 'hit',
  crystal: 'item_gem',
  mushrooms: 'item_leather',
  glowcaps: 'item_leather',
  herbs: 'item_leather',
  bones: 'step_bones',
  webs: 'item_paper',
};

export const CONTAINER_NAME: Readonly<Record<ContainerKind, string>> = {
  barrel: 'Бочка',
  crate: 'Ящик',
  sack: 'Мешок',
  urn: 'Урна',
  coffin: 'Гроб',
  bookshelf: 'Книжная полка',
};

export const NODE_NAME: Readonly<Record<NodeKind, string>> = {
  iron_vein: 'Железная жила',
  coal_vein: 'Угольный пласт',
  silver_vein: 'Серебряная жила',
  deep_vein: 'Глубинная жила',
  sulfur_vein: 'Серная жила',
  crystal: 'Мана-кристаллы',
  mushrooms: 'Пещерные грибы',
  glowcaps: 'Светящиеся грибы',
  herbs: 'Целебные травы',
  bones: 'Груда костей',
  webs: 'Паутина',
};

/** "Кость ×2, Зелье здоровья": a list of items with repeats counted. */
export function summarize(ids: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(item(id).name, (counts.get(item(id).name) ?? 0) + 1);
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
}

/**
 * Dynamic level state on top of the static Dungeon: doors, switches, plates, traps,
 * chests, floor items, secret walls, containers, resource nodes, workstations and scenery.
 * Pure logic — rendering reads this state.
 */
export class World {
  readonly doors = new Map<string, DoorState>();
  readonly switches = new Map<string, SwitchState>();
  readonly plates = new Map<string, PlateState>();
  readonly traps = new Map<string, TrapState>();
  readonly chests = new Map<string, ChestState>();
  readonly items = new Map<string, FloorItem>();
  readonly secrets = new Map<string, SecretState>();
  readonly monsters = new Map<string, MonsterState>();
  readonly containers = new Map<string, ContainerState>();
  readonly nodes = new Map<string, NodeState>();
  readonly stations = new Map<string, StationState>();
  readonly decor: DecorDef[] = [];
  /** Stairs down to the next floor, if this level has them. */
  stairs: { x: number; y: number; dir: Dir } | null = null;
  /** Game time in ticks; advances only when the party acts. */
  time = 0;
  /** Floor number: what gathering and kills yield. */
  readonly depth: number;
  private drops = 0;
  private partyPos: PartyPos;
  /** Cells filled for good by chests, containers, workstations and big scenery. */
  private readonly filled = new Set<number>();
  /** Ticks gathered towards each hero's next point of mana. */
  private readonly regen = new WeakMap<object, number>();
  /** Where the party entered this floor. */
  readonly start: PartyPos;

  constructor(
    readonly dungeon: Dungeon,
    readonly party: PartyState,
    level: LevelDef,
    private readonly rng: () => number = Math.random,
  ) {
    this.partyPos = { ...level.start };
    this.start = { ...level.start };
    this.depth = Math.max(1, level.depth ?? 1);
    for (const o of level.objects) {
      if (blocksCell(o)) this.filled.add(this.cellIndex(o.x, o.y));
      switch (o.type) {
        case 'door':
          this.doors.set(o.id, { def: o, open: !!o.open, locked: !!o.lock, axis: doorAxis(dungeon, o.x, o.y) ?? 'x' });
          break;
        case 'lever':
        case 'button':
          this.switches.set(o.id, { def: o, on: false, uses: 0 });
          break;
        case 'plate':
          this.plates.set(o.id, { def: o, pressed: false, used: false });
          break;
        case 'trap':
          this.traps.set(o.id, { def: o, fired: 0 });
          break;
        case 'chest':
          this.chests.set(o.id, { def: o, open: false, locked: !!o.lock, loot: [...o.loot] });
          break;
        case 'item':
          this.items.set(o.id, { id: o.id, x: o.x, y: o.y, item: o.item });
          break;
        case 'secret':
          this.secrets.set(o.id, { def: o, open: false });
          break;
        case 'container':
          this.containers.set(o.id, { def: o, searched: false, loot: [...o.loot] });
          break;
        case 'node':
          this.nodes.set(o.id, { def: o, gathered: false });
          break;
        case 'station':
          this.stations.set(o.id, { def: o, uses: 0 });
          break;
        case 'decor':
          this.decor.push(o);
          break;
        case 'stairs': {
          // Steps lead down toward the open side the party will arrive from.
          const from = ([0, 1, 2, 3] as Dir[]).find((d) => dungeon.isWalkable(o.x + dirDx(d), o.y + dirDy(d))) ?? 0;
          this.stairs = { x: o.x, y: o.y, dir: from };
          break;
        }
        case 'monster': {
          const d = MONSTERS[o.kind];
          const lv = Math.max(1, o.level ?? 1);
          const maxHp = Math.round(d.hp * (1 + 0.28 * (lv - 1)));
          this.monsters.set(o.id, {
            id: o.id, def: d, level: lv, maxHp,
            damage: [Math.round(d.damage[0] * (1 + 0.15 * (lv - 1))), Math.round(d.damage[1] * (1 + 0.18 * (lv - 1)))],
            armor: d.armor + Math.floor((lv - 1) / 3),
            xp: Math.round(d.xp * (1 + 0.35 * (lv - 1))),
            x: o.x, y: o.y, facing: o.facing ?? 2, hp: maxHp, hunting: false, dead: false,
            // Stagger first actions so a group doesn't move in lockstep.
            readyAt: d.moveTime * (0.3 + 0.7 * rng()),
            drops: [...(o.drops ?? [])], attacks: 0, hurts: 0, moves: 0,
            burn: 0, burnDamage: 0, poison: 0, poisonDamage: 0, chilledUntil: -1,
          });
          break;
        }
      }
    }
  }

  private cellIndex(x: number, y: number): number {
    return y * this.dungeon.width + x;
  }

  // ------------------------------------------------------------- collision

  /** Is the cell filled by a chest, a container, a workstation or big scenery? */
  isFilled(x: number, y: number): boolean {
    return this.filled.has(this.cellIndex(x, y));
  }

  /** Can the party (or later a monster) stand in this cell right now? */
  isWalkable(x: number, y: number): boolean {
    if (!this.dungeon.isWalkable(x, y)) return false;
    if (this.filled.has(this.cellIndex(x, y))) return false;
    for (const d of this.doors.values()) if (!d.open && d.def.x === x && d.def.y === y) return false;
    for (const s of this.secrets.values()) if (!s.open && s.def.x === x && s.def.y === y) return false;
    return !this.monsterAt(x, y);
  }

  monsterAt(x: number, y: number): MonsterState | null {
    for (const m of this.monsters.values()) if (!m.dead && m.x === x && m.y === y) return m;
    return null;
  }

  /** Keep the World's idea of where the party stands and faces in sync (call after every action). */
  syncParty(pos: PartyPos): void {
    this.partyPos = { ...pos };
  }

  canStep(x: number, y: number, d: Dir): boolean {
    return this.isWalkable(x + dirDx(d), y + dirDy(d));
  }

  // ----------------------------------------------------------- interaction

  /** Position (cell + wall side for wall things) of an interactive object. */
  private locate(id: string): { x: number; y: number; side?: Dir; kind: 'wall' | 'cell' | 'item' } | null {
    const s = this.switches.get(id);
    if (s) return { x: s.def.x, y: s.def.y, side: s.def.side, kind: 'wall' };
    const d = this.doors.get(id) ?? this.chests.get(id) ?? this.containers.get(id) ?? this.stations.get(id);
    if (d) return { x: d.def.x, y: d.def.y, kind: 'cell' };
    const n = this.nodes.get(id);
    if (n) return { x: n.def.x, y: n.def.y, side: n.def.side, kind: WALL_NODES.has(n.def.kind) ? 'wall' : 'item' };
    const it = this.items.get(id);
    if (it) return { x: it.x, y: it.y, kind: 'item' };
    return null;
  }

  /** Is the object within arm's reach of the party? */
  reachable(id: string, pos: PartyPos): boolean {
    const l = this.locate(id);
    if (!l) return false;
    const fx = pos.x + dirDx(pos.dir);
    const fy = pos.y + dirDy(pos.dir);
    if (l.kind === 'wall') return l.x === pos.x && l.y === pos.y;
    if (l.kind === 'cell') return l.x === fx && l.y === fy;
    return (l.x === fx && l.y === fy) || (l.x === pos.x && l.y === pos.y);
  }

  /** The object a tap "in general" should act on: what the party is facing. */
  frontTarget(pos: PartyPos): string | null {
    for (const [id, s] of this.switches) if (s.def.x === pos.x && s.def.y === pos.y && s.def.side === pos.dir) return id;
    for (const [id, n] of this.nodes) {
      if (!n.gathered && WALL_NODES.has(n.def.kind) && n.def.x === pos.x && n.def.y === pos.y && n.def.side === pos.dir) return id;
    }
    const fx = pos.x + dirDx(pos.dir);
    const fy = pos.y + dirDy(pos.dir);
    for (const [id, d] of this.doors) if (d.def.x === fx && d.def.y === fy) return id;
    for (const [id, c] of this.chests) if (c.def.x === fx && c.def.y === fy) return id;
    for (const [id, c] of this.containers) if (c.def.x === fx && c.def.y === fy) return id;
    for (const [id, s] of this.stations) if (s.def.x === fx && s.def.y === fy) return id;
    for (const [id, it] of this.items) if (it.x === fx && it.y === fy) return id;
    for (const [id, n] of this.nodes) if (!n.gathered && !WALL_NODES.has(n.def.kind) && n.def.x === fx && n.def.y === fy) return id;
    for (const [id, it] of this.items) if (it.x === pos.x && it.y === pos.y) return id;
    for (const [id, n] of this.nodes) if (!n.gathered && !WALL_NODES.has(n.def.kind) && n.def.x === pos.x && n.def.y === pos.y) return id;
    return null;
  }

  /** Game time a use of this object takes (searching and gathering take longer). */
  actionTime(id: string): number {
    if (this.containers.has(id)) return ACTION_TIME.search;
    if (this.nodes.has(id)) return ACTION_TIME.gather;
    // Walking up to a workstation is free: making something there takes the time.
    if (this.stations.has(id)) return 0;
    return ACTION_TIME.interact;
  }

  interact(id: string, pos: PartyPos): WorldEvent[] {
    if (!this.reachable(id, pos)) return [{ type: 'message', text: 'Слишком далеко.' }];
    const sw = this.switches.get(id);
    if (sw) return this.useSwitch(sw);
    const door = this.doors.get(id);
    if (door) return this.useDoor(door);
    const chest = this.chests.get(id);
    if (chest) return this.useChest(chest);
    const box = this.containers.get(id);
    if (box) return this.search(box);
    const node = this.nodes.get(id);
    if (node) return this.gather(node);
    const station = this.stations.get(id);
    if (station) return [{ type: 'craft', station: station.def.kind }];
    const it = this.items.get(id);
    if (it) return this.pickUp(it);
    return [];
  }

  /** Workstations within arm's reach of the party (around its cell, diagonals too). */
  stationsNear(pos: PartyPos = this.partyPos): Set<StationKind> {
    const out = new Set<StationKind>();
    for (const s of this.stations.values()) {
      if (Math.max(Math.abs(s.def.x - pos.x), Math.abs(s.def.y - pos.y)) <= 1) out.add(s.def.kind);
    }
    return out;
  }

  /** Something was made at a workstation next to the party: its view glows. */
  stationUsed(kind: StationKind, pos: PartyPos = this.partyPos): StationState | null {
    for (const s of this.stations.values()) {
      if (s.def.kind === kind && Math.max(Math.abs(s.def.x - pos.x), Math.abs(s.def.y - pos.y)) <= 1) {
        s.uses++;
        return s;
      }
    }
    return null;
  }

  private useSwitch(s: SwitchState): WorldEvent[] {
    s.uses++;
    if (s.def.type === 'lever') s.on = !s.on;
    const sound = snd(s.def.type === 'lever' ? 'lever' : 'button', s.def.x, s.def.y);
    return [sound, ...this.toggleTargets(s.def.targets)];
  }

  private useDoor(d: DoorState): WorldEvent[] {
    const { x, y } = d.def;
    if (d.def.kind === 'gate') {
      return [
        ...(d.open ? [] : [snd('locked', x, y)]),
        { type: 'message', text: d.open ? 'Решётка поднята.' : 'Решётку не поднять руками. Её поднимает какой-то механизм.' },
      ];
    }
    if (d.locked) {
      const lock = d.def.lock!;
      if (!consumeItem(this.party, lock)) return [snd('locked', x, y), { type: 'message', text: 'Заперто. Нужен ключ.' }];
      d.locked = false;
      d.open = true;
      return [snd('unlock', x, y), snd('door_open', x, y), { type: 'message', text: `${item(lock).name} повернулся в замке.` }];
    }
    d.open = !d.open;
    return [snd(d.open ? 'door_open' : 'door_close', x, y)];
  }

  /** Take what fits from a list (it keeps the rest): materials go to the pouch, the rest to the bag. */
  private takeAll(loot: string[]): string[] {
    const taken: string[] = [];
    for (let i = 0; i < loot.length; ) {
      if (gainItem(this.party, loot[i])) taken.push(...loot.splice(i, 1));
      else i++;
    }
    return taken;
  }

  private useChest(c: ChestState): WorldEvent[] {
    const { x, y } = c.def;
    const events: WorldEvent[] = [];
    if (c.locked) {
      const lock = c.def.lock!;
      if (!consumeItem(this.party, lock)) return [snd('locked', x, y), { type: 'message', text: 'Сундук заперт. Нужен ключ.' }];
      c.locked = false;
      events.push(snd('unlock', x, y));
    }
    const firstOpen = !c.open;
    c.open = true;
    if (firstOpen) events.push(snd('chest', x, y));
    if (c.loot.length === 0) return firstOpen ? [...events, { type: 'message', text: 'Сундук пуст.' }] : events;
    const taken = this.takeAll(c.loot);
    if (taken.length) {
      events.push(snd(item(taken[0]).sound, x, y, 0.15));
      events.push({ type: 'fx', kind: 'sparkle', x, y });
      events.push({ type: 'message', text: `Найдено: ${summarize(taken)}` });
    }
    if (c.loot.length) events.push({ type: 'message', text: 'Сумка полна — часть добычи осталась в сундуке.' });
    return events;
  }

  private search(c: ContainerState): WorldEvent[] {
    const { x, y, kind } = c.def;
    const name = CONTAINER_NAME[kind];
    const events: WorldEvent[] = [snd(CONTAINER_SOUND[kind], x, y)];
    const first = !c.searched;
    c.searched = true;
    if (first) events.push({ type: 'fx', kind: 'search', x, y, what: kind });
    if (!c.loot.length) return [...events, { type: 'message', text: first ? `${name}: пусто.` : `${name}: здесь уже ничего нет.` }];
    const taken = this.takeAll(c.loot);
    if (taken.length) events.push({ type: 'message', text: `${name}: ${summarize(taken)}` });
    if (c.loot.length) events.push({ type: 'message', text: 'Сумка полна — часть осталась.' });
    return events;
  }

  /** Does anyone in the party carry a pickaxe (held or in the bag)? */
  private hasPickaxe(): boolean {
    const isPick = (id: string | null) => !!id && item(id).family === 'pickaxe';
    return this.party.bag.some(isPick) || this.party.heroes.some((h) => h.hp > 0 && h.hands.some(isPick));
  }

  private gather(n: NodeState): WorldEvent[] {
    const { x, y, kind, side } = n.def;
    if (n.gathered) return [{ type: 'message', text: 'Здесь больше ничего нет.' }];
    n.gathered = true;
    const pick = this.hasPickaxe();
    const got = nodeYield(kind, this.depth, this.rng, pick);
    const taken = this.takeAll(got);
    const events: WorldEvent[] = [snd(NODE_SOUND[kind], x, y), { type: 'fx', kind: 'gather', x, y, what: kind, side }];
    // Ore takes a second blow.
    if (NODE_SOUND[kind] === 'hit') events.push(snd('hit', x, y, 0.35));
    const bonus = pick && NODE_SOUND[kind] === 'hit' ? ' (кирка помогла)' : '';
    events.push({ type: 'message', text: taken.length ? `${NODE_NAME[kind]}: ${summarize(taken)}${bonus}` : 'Ничего полезного.' });
    return events;
  }

  /** One tap picks up everything lying in the cell. */
  private pickUp(it: FloorItem): WorldEvent[] {
    const here = [...this.items.values()].filter((o) => o.x === it.x && o.y === it.y);
    // The tapped item first.
    here.sort((a, b) => (a === it ? -1 : b === it ? 1 : 0));
    const taken: string[] = [];
    for (const o of here) {
      if (!gainItem(this.party, o.item)) continue;
      this.items.delete(o.id);
      taken.push(o.item);
    }
    if (!taken.length) return [{ type: 'message', text: 'Сумка полна.' }];
    const events: WorldEvent[] = [snd(item(taken[0]).sound, it.x, it.y), { type: 'message', text: `Подобрано: ${summarize(taken)}` }];
    if (taken.length < here.length) events.push({ type: 'message', text: 'Сумка полна — не всё поместилось.' });
    return events;
  }

  // ------------------------------------------------------------- targets

  private setTarget(id: string, open: boolean | 'toggle'): WorldEvent[] {
    const door = this.doors.get(id);
    const secret = this.secrets.get(id);
    const target = door ?? secret;
    if (!target) return [];
    const want = open === 'toggle' ? !target.open : open;
    if (want === target.open) return [];
    const { x, y } = target.def;
    if (!want && this.partyPos.x === x && this.partyPos.y === y) {
      return [{ type: 'message', text: 'Что-то заклинило — механизм упёрся в героев.' }];
    }
    if (!want && this.monsterAt(x, y)) {
      return [{ type: 'message', text: 'Что-то заклинило — механизм упёрся в чудовище.' }];
    }
    target.open = want;
    if (door) door.locked = false;
    const far = Math.abs(x - this.partyPos.x) + Math.abs(y - this.partyPos.y) > 3;
    if (secret) {
      return [
        snd('secret', x, y),
        { type: 'rumble' },
        { type: 'fx', kind: 'dust', x, y },
        { type: 'message', text: far ? 'Где-то с грохотом сдвинулась стена…' : 'Стена с грохотом уходит в пол!' },
      ];
    }
    const gate = door!.def.kind === 'gate';
    const sound = snd(gate ? (want ? 'gate_open' : 'gate_close') : want ? 'door_open' : 'door_close', x, y);
    if (far && gate) return [sound, { type: 'message', text: want ? 'Где-то лязгнула решётка.' : 'Где-то опустилась решётка.' }];
    return [sound];
  }

  private toggleTargets(targets: readonly string[], open: boolean | 'toggle' = 'toggle'): WorldEvent[] {
    return targets.flatMap((t) => this.setTarget(t, open));
  }

  // ------------------------------------------------------------- stepping

  /** Call after the party moved into a new cell. */
  enter(x: number, y: number, from: { x: number; y: number }): WorldEvent[] {
    this.partyPos = { ...this.partyPos, x, y };
    const events: WorldEvent[] = [];
    for (const p of this.plates.values()) {
      if (p.def.x === from.x && p.def.y === from.y && p.pressed) {
        p.pressed = false;
        if (p.def.mode === 'hold') events.push(...this.toggleTargets(p.def.targets, false));
      }
    }
    for (const p of this.plates.values()) {
      if (p.def.x !== x || p.def.y !== y) continue;
      p.pressed = true;
      events.push(snd('plate', x, y));
      if (p.def.mode === 'once' && !p.used) events.push(...this.toggleTargets(p.def.targets, true));
      else if (p.def.mode === 'toggle') events.push(...this.toggleTargets(p.def.targets));
      else if (p.def.mode === 'hold') events.push(...this.toggleTargets(p.def.targets, true));
      p.used = true;
    }
    if (this.stairs && this.stairs.x === x && this.stairs.y === y) events.push({ type: 'stairs' });
    for (const t of this.traps.values()) {
      if (t.def.x !== x || t.def.y !== y) continue;
      t.fired++;
      events.push(snd('spikes', x, y), { type: 'message', text: 'Из пола выскочили шипы!' });
      const [lo, hi] = t.def.damage;
      this.party.heroes.forEach((h, i) => {
        if (h.hp <= 0) return;
        const roll = lo + Math.floor(this.rng() * (hi - lo + 1));
        // The back row is partly shielded by the front row.
        const amount = damageHero(this.party, i, i < 2 ? roll : Math.max(1, Math.round(roll * 0.6)));
        if (amount > 0) events.push({ type: 'damage', hero: i, amount });
      });
    }
    return events;
  }

  // -------------------------------------------------------------- combat

  /** Let `dt` ticks of game time pass: monsters act in time order, heroes regain mana. */
  advance(dt: number): WorldEvent[] {
    const end = this.time + dt;
    const events: WorldEvent[] = [];
    for (let guard = 0; guard < 500; guard++) {
      let next: MonsterState | null = null;
      for (const m of this.monsters.values()) {
        if (!m.dead && m.readyAt <= end && (!next || m.readyAt < next.readyAt)) next = m;
      }
      if (!next) break;
      this.time = Math.max(this.time, next.readyAt);
      events.push(...this.monsterAct(next));
      if (this.party.heroes.every((h) => h.hp <= 0)) break;
    }
    this.time = end;
    this.regainMana(dt);
    return events;
  }

  /** Slowly, every living hero's mana comes back (quicker for strong-willed ones). */
  private regainMana(dt: number): void {
    for (const h of this.party.heroes) {
      if (h.hp <= 0) continue;
      const s = heroStats(h);
      if (h.mp >= s.maxMp) {
        this.regen.set(h, 0);
        continue;
      }
      let acc = (this.regen.get(h) ?? 0) + dt;
      const every = manaRegenTicks(s);
      while (acc >= every && h.mp < s.maxMp) {
        acc -= every;
        h.mp++;
      }
      this.regen.set(h, acc);
    }
  }

  private canSee(m: MonsterState): boolean {
    const { x, y } = this.partyPos;
    if (Math.abs(m.x - x) + Math.abs(m.y - y) > m.def.sight) return false;
    return lineOfSight((cx, cy) => this.isOpenForSight(cx, cy), m.x, m.y, x, y);
  }

  /** Cells you can see through: open floor without closed doors or hidden walls (gates are bars). */
  isOpenForSight(x: number, y: number): boolean {
    if (!this.dungeon.isWalkable(x, y)) return false;
    for (const d of this.doors.values()) if (!d.open && d.def.kind === 'wood' && d.def.x === x && d.def.y === y) return false;
    for (const s of this.secrets.values()) if (!s.open && s.def.x === x && s.def.y === y) return false;
    return true;
  }

  /** Fire and poison eat at a monster each time it acts. */
  private sufferStatus(m: MonsterState): WorldEvent[] {
    const events: WorldEvent[] = [];
    if (m.burn > 0) {
      m.burn--;
      events.push(...this.hurtMonster(m, m.burnDamage, 0, { cause: 'burn', element: 'fire' }));
      if (m.burn === 0) m.burnDamage = 0;
    }
    if (m.poison > 0 && !m.dead) {
      m.poison--;
      events.push(...this.hurtMonster(m, m.poisonDamage, 0, { cause: 'poison', element: 'poison' }));
      if (m.poison === 0) m.poisonDamage = 0;
    }
    return events;
  }

  private monsterAct(m: MonsterState): WorldEvent[] {
    const d = m.def;
    const p = this.partyPos;
    const hurt = this.sufferStatus(m);
    if (m.dead) return hurt;
    if (!m.hunting) {
      m.readyAt += d.moveTime;
      if (!this.canSee(m)) return hurt;
      m.hunting = true;
      return [...hurt, snd(d.voice.aggro, m.x, m.y)];
    }
    if (Math.abs(m.x - p.x) + Math.abs(m.y - p.y) > 14) {
      m.hunting = false;
      m.readyAt += d.moveTime;
      return hurt;
    }
    const toParty = adjacentDir(m.x, m.y, p.x, p.y);
    if (toParty !== null) {
      m.facing = toParty;
      m.readyAt += d.attackTime;
      return [...hurt, ...this.monsterAttack(m)];
    }
    const step = stepToward((x, y) => this.isWalkable(x, y), m.x, m.y, p.x, p.y);
    m.readyAt += d.moveTime;
    if (!step) return hurt;
    m.facing = adjacentDir(m.x, m.y, step.x, step.y) ?? m.facing;
    m.x = step.x;
    m.y = step.y;
    m.moves++;
    const move = d.voice.move;
    return [...hurt, ...(move ? [snd(move, m.x, m.y)] : []), ...this.monsterEnter(m)];
  }

  /** Monsters set off spike traps too. */
  private monsterEnter(m: MonsterState): WorldEvent[] {
    const events: WorldEvent[] = [];
    for (const t of this.traps.values()) {
      if (t.def.x !== m.x || t.def.y !== m.y) continue;
      t.fired++;
      events.push(snd('spikes', m.x, m.y), ...this.hurtMonster(m, roll(t.def.damage, this.rng) + 2, 0, { cause: 'trap' }));
    }
    return events;
  }

  private monsterAttack(m: MonsterState): WorldEvent[] {
    m.attacks++;
    const events: WorldEvent[] = [snd(m.def.voice.attack, m.x, m.y)];
    const alive = this.party.heroes.map((h, i) => (h.hp > 0 ? i : -1)).filter((i) => i >= 0);
    if (!alive.length) return events;
    const side = relativeSide(this.partyPos.x, this.partyPos.y, this.partyPos.dir, m.x, m.y);
    const exposed = exposedHeroes(side).filter((i) => alive.includes(i));
    const pool = exposed.length ? exposed : alive;
    const hero = pool[Math.floor(this.rng() * pool.length)];
    const s = heroStats(this.party.heroes[hero]);
    if (this.rng() > Math.max(0.15, m.def.accuracy - s.evasion / 100)) {
      events.push(snd('block', this.partyPos.x, this.partyPos.y));
      return events;
    }
    const amount = damageHero(this.party, hero, Math.max(1, roll(m.damage, this.rng) - Math.floor(s.armor / 2)));
    if (amount > 0) events.push({ type: 'damage', hero, amount });
    // Spikes on the armour bite back.
    if (amount > 0 && s.thorns > 0) events.push(...this.hurtMonster(m, s.thorns, 0, { cause: 'thorns' }));
    return events;
  }

  /** Can this hand attack (holds a weapon, a spell, a bomb, or nothing — fists)? */
  canAttackWith(hero: number, hand: 0 | 1): boolean {
    const id = this.party.heroes[hero].hands[hand];
    return !id || !!item(id).attack;
  }

  /**
   * A hero strikes with one hand. `ok` is false when nothing happened (no target, not ready…),
   * in which case no game time should pass.
   */
  heroAttack(heroIdx: number, hand: 0 | 1, pos: PartyPos): { ok: boolean; events: WorldEvent[] } {
    this.partyPos = { ...pos };
    const hero = this.party.heroes[heroIdx];
    const name = hero.def.name;
    const fail = (text: string) => ({ ok: false, events: [{ type: 'message', text } as WorldEvent] });
    if (hero.hp <= 0) return fail(`${name} без сознания.`);
    if (hero.ready[hand] > this.time + 1e-6) return fail(`${name} ещё не готов${hero.def.gender === 'f' ? 'а' : ''}.`);
    const id = hero.hands[hand];
    const weapon = id ? item(id) : null;
    const stats = heroStats(hero);
    const ws = weaponStats(hero, hand, stats);
    if (!ws) return { ok: false, events: [] };

    let target: MonsterState | null = null;
    if (ws.kind === 'melee') {
      if (heroIdx >= 2 && !ws.reach) return fail(`${name}: из заднего ряда не дотянуться.`);
      target = this.monsterAt(pos.x + dirDx(pos.dir), pos.y + dirDy(pos.dir));
      if (!target) return fail('Впереди никого нет.');
    } else {
      if (ws.mana && hero.mp < ws.mana) return fail(`${name}: не хватает маны.`);
      for (let i = 1; i <= ws.range; i++) {
        const x = pos.x + dirDx(pos.dir) * i;
        const y = pos.y + dirDy(pos.dir) * i;
        target = this.monsterAt(x, y);
        if (target || !this.isOpenForSight(x, y)) break;
      }
      if (!target) return fail('Нет цели на линии выстрела.');
      if (ws.mana) hero.mp -= ws.mana;
    }

    hero.ready[hand] = this.time + ws.cooldown;
    hero.cooldown[hand] = ws.cooldown;
    target.hunting = true;
    const thrown = !!weapon?.thrown;
    const tossed = !!weapon?.family && THROWN_FAMILIES.has(weapon.family);
    const events: WorldEvent[] = [snd(ws.kind === 'spell' ? 'spell' : ws.kind === 'ranged' && !tossed ? 'bow' : 'swing', pos.x, pos.y)];
    // Arrows, spells and bombs take a moment to fly: the impact and the cry come after the shot.
    const flight = ws.kind === 'melee' ? 0 : 0.06 + 0.045 * (Math.abs(target.x - pos.x) + Math.abs(target.y - pos.y));
    if (ws.kind !== 'melee') {
      const kind: ShotKind = ws.kind === 'spell' ? 'spell' : (weapon?.family && SHOT_OF[weapon.family]) || 'arrow';
      events.push({ type: 'shot', hero: heroIdx, hand, item: id, kind, element: ws.element, from: { x: pos.x, y: pos.y }, to: { x: target.x, y: target.y }, flight, target: target.id });
    }
    if (thrown && id) {
      // The bomb is gone; the next one of its kind comes up from the bag.
      hero.hands[hand] = null;
      refillHand(this.party, heroIdx, hand, id);
    }
    if (weapon?.bloodthirsty && hero.hp > 1) {
      hero.hp -= 1;
      events.push({ type: 'damage', hero: heroIdx, amount: 1 });
    }
    const arcane = ws.element === 'arcane' ? 10 : 0;
    // Bombs burst on the spot: they do not miss.
    const hitChance = thrown ? 1 : Math.min(0.98, Math.max(0.05, HERO_ACCURACY[ws.kind] + (stats.accuracy + arcane) / 100));
    if (this.rng() > hitChance) {
      events.push({ type: 'monsterHit', id: target.id, amount: 0, delay: flight });
      return { ok: true, events };
    }
    const rolled = roll([ws.min, ws.max], this.rng);
    const amount = this.blowDamage(target, rolled, ws.pierce, ws.element);
    events.push(snd(thrown ? 'spell_hit' : IMPACT[ws.kind], target.x, target.y, flight));
    const tx = target.x;
    const ty = target.y;
    events.push(...this.hurtMonster(target, amount, flight, { element: ws.element }));
    if (ws.element) this.applyElement(target, ws.element, amount);
    if (weapon?.splash) {
      events.push({ type: 'fx', kind: 'burst', x: tx, y: ty, delay: flight, element: ws.element });
      for (const d of DIRS) {
        const m = this.monsterAt(tx + dirDx(d), ty + dirDy(d));
        if (!m) continue;
        const half = this.blowDamage(m, Math.max(1, Math.round(rolled / 2)), ws.pierce, ws.element);
        events.push(...this.hurtMonster(m, half, flight, { element: ws.element, cause: 'splash' }));
        if (ws.element) this.applyElement(m, ws.element, half);
      }
    }
    return { ok: true, events };
  }

  /** A rolled blow against a monster: holy burns the unholy, armour soaks the rest (minus what pierces). */
  private blowDamage(m: MonsterState, rolled: number, pierce: number, element: Element | null): number {
    const holy = element === 'holy' && m.def.unholy ? 1.5 : 1;
    return Math.max(1, Math.round(rolled * holy) - Math.max(0, m.armor - pierce));
  }

  /** Fire sets it burning, poison sickens it, frost slows it down. */
  private applyElement(m: MonsterState, element: Element, dealt: number): void {
    if (m.dead) return;
    if (element === 'fire') {
      m.burn = BURN.actions;
      m.burnDamage = Math.max(m.burnDamage, Math.max(1, Math.round(dealt * BURN.share)));
    } else if (element === 'poison') {
      m.poison = POISON.actions;
      m.poisonDamage = Math.max(m.poisonDamage, Math.max(1, Math.round(dealt * POISON.share)));
    } else if (element === 'frost') {
      if (m.chilledUntil <= this.time) m.readyAt += m.def.moveTime * CHILL.delay;
      m.chilledUntil = this.time + CHILL.lasts;
    }
  }

  /** `delay` holds back the monster's cry (a projectile still in flight). */
  private hurtMonster(m: MonsterState, amount: number, delay = 0, how: { element?: Element | null; cause?: HitCause } = {}): WorldEvent[] {
    if (m.dead) return [];
    m.hp -= amount;
    m.hurts++;
    m.hunting = true;
    const hit: WorldEvent = { type: 'monsterHit', id: m.id, amount };
    if (how.element) hit.element = how.element;
    if (how.cause) hit.cause = how.cause;
    if (delay > 0) hit.delay = delay;
    const events: WorldEvent[] = [hit];
    if (m.hp > 0) {
      // Burning and poison sting without a cry every time.
      if (how.cause !== 'burn' && how.cause !== 'poison') events.push(snd(m.def.voice.hurt, m.x, m.y, delay));
      return events;
    }
    m.dead = true;
    m.burn = 0;
    m.poison = 0;
    events.push(snd(m.def.voice.die, m.x, m.y, delay));
    events.push({ type: 'fx', kind: 'death', x: m.x, y: m.y, delay, what: m.def.kind });
    events.push({ type: 'message', text: `${m.def.name} ${m.def.female ? 'повержена' : 'повержен'}! +${m.xp} опыта` });
    const before = this.party.heroes.map((h) => h.level);
    for (const text of grantXp(this.party, m.xp)) events.push({ type: 'message', text });
    const up = this.party.heroes.flatMap((h, i) => (h.level > before[i] ? [i] : []));
    if (up.length) events.push({ type: 'levelUp', heroes: up });
    // Hides, fangs, bones…: the party takes them on the spot.
    const mats = monsterLoot(m.def.kind, this.depth, this.rng);
    const taken = this.takeAll(mats);
    if (taken.length) events.push({ type: 'message', text: `Добыча: ${summarize(taken)}` });
    for (const it of [...m.drops, ...mats]) {
      const id = `drop-${this.drops++}`;
      this.items.set(id, { id, x: m.x, y: m.y, item: it });
    }
    return events;
  }
}
