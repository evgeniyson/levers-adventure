import { type Dir, dirDx, dirDy } from '../core/grid';
import type { Dungeon } from '../world/Dungeon';
import {
  type ChestDef,
  type DoorDef,
  doorAxis,
  type LevelDef,
  type PlateDef,
  type SecretDef,
  type SwitchDef,
  type TrapDef,
} from '../world/level';
import { adjacentDir, exposedHeroes, lineOfSight, relativeSide, roll, stepToward } from './combat';
import { addToBag, consumeItem, damageHero } from './inventory';
import { item } from './items';
import { MONSTERS, type MonsterDef } from './monsters';
import type { PartyPos } from './movement';
import type { PartyState } from './party';
import type { SfxId } from './sounds';
import { grantXp, heroStats, weaponStats } from './stats';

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
}

/** Game time each party action costs (ticks). Time only flows while the party acts. */
export const ACTION_TIME = { step: 1, turn: 0.5, bump: 0.3, interact: 0.6, attack: 0.4, drink: 0.5, wait: 1 } as const;

/** Chance for a hero's blow to land. */
const HERO_ACCURACY = { melee: 0.85, ranged: 0.8, spell: 0.92 } as const;

export type WorldEvent =
  | { type: 'message'; text: string }
  | { type: 'damage'; hero: number; amount: number }
  | { type: 'rumble' }
  /** A sound coming from a grid cell (the audio layer pans/attenuates it), optionally a moment later. */
  | { type: 'sound'; id: SfxId; x: number; y: number; delay?: number }
  /** A blow landed on (amount > 0) or missed (amount 0) a monster — for floating numbers. */
  | { type: 'monsterHit'; id: string; amount: number }
  | { type: 'levelUp' }
  /** The party stepped onto the stairs down. */
  | { type: 'stairs' };

export type SoundEvent = Extract<WorldEvent, { type: 'sound' }>;

function snd(id: SfxId, x: number, y: number, delay = 0): WorldEvent {
  return delay > 0 ? { type: 'sound', id, x, y, delay } : { type: 'sound', id, x, y };
}

/** What a hero's blow sounds like when it lands. */
const IMPACT = { melee: 'hit', ranged: 'arrow_hit', spell: 'spell_hit' } as const satisfies Record<string, SfxId>;

/**
 * Dynamic level state on top of the static Dungeon: doors, switches, plates, traps,
 * chests, floor items and secret walls. Pure logic — rendering reads this state.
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
  /** Stairs down to the next floor, if this level has them. */
  stairs: { x: number; y: number; dir: Dir } | null = null;
  /** Game time in ticks; advances only when the party acts. */
  time = 0;
  private drops = 0;
  private partyPos: PartyPos;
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
    for (const o of level.objects) {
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
          });
          break;
        }
      }
    }
  }

  // ------------------------------------------------------------- collision

  /** Can the party (or later a monster) stand in this cell right now? */
  isWalkable(x: number, y: number): boolean {
    if (!this.dungeon.isWalkable(x, y)) return false;
    for (const d of this.doors.values()) if (!d.open && d.def.x === x && d.def.y === y) return false;
    for (const c of this.chests.values()) if (c.def.x === x && c.def.y === y) return false;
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

  /** Position (cell + wall side for switches) of an interactive object. */
  private locate(id: string): { x: number; y: number; side?: Dir; kind: 'wall' | 'cell' | 'item' } | null {
    const s = this.switches.get(id);
    if (s) return { x: s.def.x, y: s.def.y, side: s.def.side, kind: 'wall' };
    const d = this.doors.get(id) ?? this.chests.get(id);
    if (d) return { x: d.def.x, y: d.def.y, kind: 'cell' };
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
    const fx = pos.x + dirDx(pos.dir);
    const fy = pos.y + dirDy(pos.dir);
    for (const [id, d] of this.doors) if (d.def.x === fx && d.def.y === fy) return id;
    for (const [id, c] of this.chests) if (c.def.x === fx && c.def.y === fy) return id;
    for (const [id, it] of this.items) if (it.x === fx && it.y === fy) return id;
    for (const [id, it] of this.items) if (it.x === pos.x && it.y === pos.y) return id;
    return null;
  }

  interact(id: string, pos: PartyPos): WorldEvent[] {
    if (!this.reachable(id, pos)) return [{ type: 'message', text: 'Слишком далеко.' }];
    const sw = this.switches.get(id);
    if (sw) return this.useSwitch(sw);
    const door = this.doors.get(id);
    if (door) return this.useDoor(door);
    const chest = this.chests.get(id);
    if (chest) return this.useChest(chest);
    const it = this.items.get(id);
    if (it) return this.pickUp(it);
    return [];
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
    const taken: string[] = [];
    while (c.loot.length && addToBag(this.party, c.loot[0])) taken.push(c.loot.shift()!);
    if (taken.length) {
      events.push(snd(item(taken[0]).sound, x, y));
      events.push({ type: 'message', text: `Найдено: ${taken.map((t) => item(t).name).join(', ')}` });
    }
    if (c.loot.length) events.push({ type: 'message', text: 'Сумка полна — часть добычи осталась в сундуке.' });
    return events;
  }

  private pickUp(it: FloorItem): WorldEvent[] {
    if (!addToBag(this.party, it.item)) return [{ type: 'message', text: 'Сумка полна.' }];
    this.items.delete(it.id);
    return [snd(item(it.item).sound, it.x, it.y), { type: 'message', text: `Подобрано: ${item(it.item).name}` }];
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

  /** Let `dt` ticks of game time pass: monsters act in time order. */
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
    return events;
  }

  private canSee(m: MonsterState): boolean {
    const { x, y } = this.partyPos;
    if (Math.abs(m.x - x) + Math.abs(m.y - y) > m.def.sight) return false;
    return lineOfSight((cx, cy) => this.isOpenForSight(cx, cy), m.x, m.y, x, y);
  }

  /** Cells you can see through: open floor without closed doors or hidden walls (gates are bars). */
  private isOpenForSight(x: number, y: number): boolean {
    if (!this.dungeon.isWalkable(x, y)) return false;
    for (const d of this.doors.values()) if (!d.open && d.def.kind === 'wood' && d.def.x === x && d.def.y === y) return false;
    for (const s of this.secrets.values()) if (!s.open && s.def.x === x && s.def.y === y) return false;
    return true;
  }

  private monsterAct(m: MonsterState): WorldEvent[] {
    const d = m.def;
    const p = this.partyPos;
    if (!m.hunting) {
      m.readyAt += d.moveTime;
      if (!this.canSee(m)) return [];
      m.hunting = true;
      return [snd(d.voice.aggro, m.x, m.y)];
    }
    if (Math.abs(m.x - p.x) + Math.abs(m.y - p.y) > 14) {
      m.hunting = false;
      m.readyAt += d.moveTime;
      return [];
    }
    const toParty = adjacentDir(m.x, m.y, p.x, p.y);
    if (toParty !== null) {
      m.facing = toParty;
      m.readyAt += d.attackTime;
      return this.monsterAttack(m);
    }
    const step = stepToward((x, y) => this.isWalkable(x, y), m.x, m.y, p.x, p.y);
    m.readyAt += d.moveTime;
    if (!step) return [];
    m.facing = adjacentDir(m.x, m.y, step.x, step.y) ?? m.facing;
    m.x = step.x;
    m.y = step.y;
    m.moves++;
    const move = d.voice.move;
    return move ? [snd(move, m.x, m.y), ...this.monsterEnter(m)] : this.monsterEnter(m);
  }

  /** Monsters set off spike traps too. */
  private monsterEnter(m: MonsterState): WorldEvent[] {
    const events: WorldEvent[] = [];
    for (const t of this.traps.values()) {
      if (t.def.x !== m.x || t.def.y !== m.y) continue;
      t.fired++;
      events.push(snd('spikes', m.x, m.y), ...this.hurtMonster(m, roll(t.def.damage, this.rng) + 2));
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
    return events;
  }

  /** Can this hand attack (holds a weapon, a spell, or nothing — fists)? */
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
    const attack = { kind: ws.kind, range: ws.range, mana: ws.mana, cooldown: ws.cooldown };

    let target: MonsterState | null = null;
    if (attack.kind === 'melee') {
      if (heroIdx >= 2) return fail(`${name}: из заднего ряда не дотянуться.`);
      target = this.monsterAt(pos.x + dirDx(pos.dir), pos.y + dirDy(pos.dir));
      if (!target) return fail('Впереди никого нет.');
    } else {
      if (attack.mana && hero.mp < attack.mana) return fail(`${name}: не хватает маны.`);
      for (let i = 1; i <= (attack.range ?? 6); i++) {
        const x = pos.x + dirDx(pos.dir) * i;
        const y = pos.y + dirDy(pos.dir) * i;
        target = this.monsterAt(x, y);
        if (target || !this.isOpenForSight(x, y)) break;
      }
      if (!target) return fail('Нет цели на линии выстрела.');
      if (attack.mana) hero.mp -= attack.mana;
    }

    hero.ready[hand] = this.time + attack.cooldown;
    hero.cooldown[hand] = attack.cooldown;
    target.hunting = true;
    const events: WorldEvent[] = [
      snd(attack.kind === 'spell' ? 'spell' : attack.kind === 'ranged' ? 'bow' : 'swing', pos.x, pos.y),
    ];
    if (weapon?.bloodthirsty && hero.hp > 1) {
      hero.hp -= 1;
      events.push({ type: 'damage', hero: heroIdx, amount: 1 });
    }
    const hitChance = Math.min(0.98, Math.max(0.05, HERO_ACCURACY[attack.kind] + stats.accuracy / 100));
    if (this.rng() > hitChance) {
      events.push({ type: 'monsterHit', id: target.id, amount: 0 });
      return { ok: true, events };
    }
    const amount = Math.max(1, roll([ws.min, ws.max], this.rng) - target.armor);
    // Arrows and spells take a moment to fly: the impact and the cry come after the shot.
    const flight = attack.kind === 'melee' ? 0 : 0.06 + 0.045 * (Math.abs(target.x - pos.x) + Math.abs(target.y - pos.y));
    events.push(snd(IMPACT[attack.kind], target.x, target.y, flight));
    events.push(...this.hurtMonster(target, amount, flight));
    return { ok: true, events };
  }

  /** `delay` holds back the monster's cry (a projectile still in flight). */
  private hurtMonster(m: MonsterState, amount: number, delay = 0): WorldEvent[] {
    m.hp -= amount;
    m.hurts++;
    m.hunting = true;
    const events: WorldEvent[] = [{ type: 'monsterHit', id: m.id, amount }];
    if (m.hp > 0) {
      events.push(snd(m.def.voice.hurt, m.x, m.y, delay));
      return events;
    }
    m.dead = true;
    events.push(snd(m.def.voice.die, m.x, m.y, delay));
    events.push({ type: 'message', text: `${m.def.name} ${m.def.female ? 'повержена' : 'повержен'}! +${m.xp} опыта` });
    for (const text of grantXp(this.party, m.xp)) events.push({ type: 'message', text }, { type: 'levelUp' });
    for (const it of m.drops) {
      const id = `drop-${this.drops++}`;
      this.items.set(id, { id, x: m.x, y: m.y, item: it });
    }
    return events;
  }
}
