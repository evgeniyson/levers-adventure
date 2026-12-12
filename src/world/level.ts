import { type Dir, dirDx, dirDy, parseDir, turn } from '../core/grid';
import { ITEMS } from '../game/items';
import { type ContainerKind, type NodeKind, WALL_NODES } from '../game/loot';
import { MONSTERS, type MonsterKind } from '../game/monsters';
import type { StationKind } from '../game/recipes';
import { Dungeon } from './Dungeon';

export type FlameKind = 'fire' | 'cursed';

export interface TorchDef {
  /** Open cell the torch is visible from. */
  x: number;
  y: number;
  /** Which wall of that cell holds the torch. */
  side: Dir;
  flame: FlameKind;
}

/** A door or portcullis filling an open cell between two walls. */
export interface DoorDef {
  type: 'door';
  id: string;
  x: number;
  y: number;
  kind: 'wood' | 'gate';
  open?: boolean;
  /** Item id of the key that unlocks it (consumed on use). */
  lock?: string;
}

/** Lever or push button mounted on a wall of an open cell. */
export interface SwitchDef {
  type: 'lever' | 'button';
  id: string;
  x: number;
  y: number;
  side: Dir;
  /** Ids of doors/gates/secret walls to toggle. */
  targets: string[];
}

/** Pressure plate: reacts when the party steps on (and off) it. */
export interface PlateDef {
  type: 'plate';
  id: string;
  x: number;
  y: number;
  targets: string[];
  /** once: opens targets the first time; toggle: toggles on every step; hold: open while standing. */
  mode: 'once' | 'toggle' | 'hold';
}

/** Spike trap: hurts the party every time it steps in. */
export interface TrapDef {
  type: 'trap';
  id: string;
  x: number;
  y: number;
  damage: [number, number];
}

export interface ChestDef {
  type: 'chest';
  id: string;
  x: number;
  y: number;
  /** Side the lid/lock faces (toward where the party approaches from). */
  facing: Dir;
  loot: string[];
  lock?: string;
}

/** An item lying on the floor. */
export interface FloorItemDef {
  type: 'item';
  id: string;
  x: number;
  y: number;
  item: string;
}

/** Marks a secret-wall cell (S/Z/Q in the map) so switches can target it. */
export interface SecretDef {
  type: 'secret';
  id: string;
  x: number;
  y: number;
}

/** A monster waiting somewhere in the level. */
export interface MonsterSpawnDef {
  type: 'monster';
  id: string;
  x: number;
  y: number;
  kind: MonsterKind;
  facing?: Dir;
  /** Items it drops when slain. */
  drops?: string[];
  /** Strength level (deeper floors breed tougher monsters). Default 1. */
  level?: number;
}

/** Stairs down to the next floor. */
export interface StairsDef {
  type: 'stairs';
  id: string;
  x: number;
  y: number;
}

/** Scenery. Big pieces fill their cell; small ones lie against the wall on `side`. */
export type DecorKind =
  | 'table' | 'statue' | 'stalagmite' | 'cart' | 'boulder' | 'rack' | 'pillar' | 'cage'
  | 'bones' | 'skulls' | 'candles' | 'rubble' | 'pots' | 'planks' | 'cobweb' | 'chains' | 'banner';

/** Decor that fills its cell (nobody walks through it). */
export const BLOCKING_DECOR: ReadonlySet<DecorKind> = new Set(['table', 'statue', 'stalagmite', 'cart', 'boulder', 'rack', 'pillar', 'cage']);

export interface DecorDef {
  type: 'decor';
  id: string;
  x: number;
  y: number;
  kind: DecorKind;
  /** Big pieces: the way they face. Small ones: the wall they lean on (cobwebs: the corner of this wall and the next one clockwise). */
  side: Dir;
}

/** Something to search: a barrel, a crate, a sack, an urn, a coffin, a bookshelf. Fills its cell. */
export interface ContainerDef {
  type: 'container';
  id: string;
  x: number;
  y: number;
  kind: ContainerKind;
  /** The side it is searched from. */
  facing: Dir;
  loot: string[];
}

/** A resource to gather: an ore vein or a crystal on a wall (`side`), mushrooms, herbs, bones or webs on the floor. */
export interface NodeDef {
  type: 'node';
  id: string;
  x: number;
  y: number;
  kind: NodeKind;
  /** Wall it is in (veins, crystals) or the wall it grows by (floor nodes). */
  side: Dir;
}

/** A workstation for crafting: forge, alchemy table or enchanting altar. Fills its cell. */
export interface StationDef {
  type: 'station';
  id: string;
  x: number;
  y: number;
  kind: StationKind;
  /** The side it is used from. */
  facing: Dir;
}

export type ObjectDef =
  | DoorDef | SwitchDef | PlateDef | TrapDef | ChestDef | FloorItemDef | SecretDef | MonsterSpawnDef | StairsDef
  | DecorDef | ContainerDef | NodeDef | StationDef;

/** Does the object fill its cell, so that nobody can stand there? */
export function blocksCell(o: ObjectDef): boolean {
  return o.type === 'chest' || o.type === 'container' || o.type === 'station' || (o.type === 'decor' && BLOCKING_DECOR.has(o.kind));
}

export interface LevelDef {
  id: string;
  name: string;
  /** Floor number (1 when left out): what gathering and kills yield. */
  depth?: number;
  map: readonly string[];
  start: { x: number; y: number; dir: Dir };
  torches: readonly TorchDef[];
  objects: readonly ObjectDef[];
}

/** Compact torch notation: "x,y,side" or "x,y,side,cursed". */
export function torches(...specs: string[]): TorchDef[] {
  return specs.map((s) => {
    const [x, y, side, flame] = s.split(',');
    return {
      x: Number(x),
      y: Number(y),
      side: parseDir(side),
      flame: flame === 'cursed' ? 'cursed' : 'fire',
    };
  });
}

/** Axis a door panel spans: 'x' when walls are west+east, 'z' when north+south; null if invalid. */
export function doorAxis(d: Dungeon, x: number, y: number): 'x' | 'z' | null {
  if (d.isSolid(x - 1, y) && d.isSolid(x + 1, y) && !d.isSolid(x, y - 1) && !d.isSolid(x, y + 1)) return 'x';
  if (d.isSolid(x, y - 1) && d.isSolid(x, y + 1) && !d.isSolid(x - 1, y) && !d.isSolid(x + 1, y)) return 'z';
  return null;
}

/** Returns a list of human-readable problems (empty when the level is valid). */
export function validateLevel(level: LevelDef): string[] {
  const errors: string[] = [];
  let dungeon: Dungeon;
  try {
    dungeon = Dungeon.fromAscii(level.map);
  } catch (e) {
    return [(e as Error).message];
  }
  for (let x = 0; x < dungeon.width; x++) {
    if (!dungeon.isSolid(x, 0) || !dungeon.isSolid(x, dungeon.height - 1)) {
      errors.push(`Border open at column ${x}`);
    }
  }
  for (let y = 0; y < dungeon.height; y++) {
    if (!dungeon.isSolid(0, y) || !dungeon.isSolid(dungeon.width - 1, y)) {
      errors.push(`Border open at row ${y}`);
    }
  }
  const { start } = level;
  if (!dungeon.isWalkable(start.x, start.y)) errors.push('Start is inside a wall');
  const wallOk = (x: number, y: number, side: Dir) =>
    dungeon.isWalkable(x, y) && dungeon.isSolid(x + dirDx(side), y + dirDy(side));
  for (const t of level.torches) {
    if (!wallOk(t.x, t.y, t.side)) errors.push(`Torch at ${t.x},${t.y} needs an open cell with a wall on side ${t.side}`);
  }

  const ids = new Set<string>();
  const targetable = new Set<string>();
  const blockers = new Set<string>();
  for (const o of level.objects) {
    const where = `${o.type} '${o.id}' at ${o.x},${o.y}`;
    if (ids.has(o.id)) errors.push(`Duplicate object id '${o.id}'`);
    ids.add(o.id);
    const cell = dungeon.cell(o.x, o.y);
    if (o.type === 'secret') {
      if (!cell.secret) errors.push(`${where}: map cell is not a secret wall (S/Z/Q)`);
      targetable.add(o.id);
      continue;
    }
    if (!dungeon.isWalkable(o.x, o.y) || cell.secret) errors.push(`${where}: must be on an open floor cell`);
    switch (o.type) {
      case 'door':
        targetable.add(o.id);
        if (!doorAxis(dungeon, o.x, o.y)) errors.push(`${where}: needs walls on exactly two opposite sides`);
        if (o.lock && !ITEMS.has(o.lock)) errors.push(`${where}: unknown key item '${o.lock}'`);
        break;
      case 'lever':
      case 'button':
        if (!wallOk(o.x, o.y, o.side)) errors.push(`${where}: no wall on side ${o.side}`);
        break;
      case 'chest':
        for (const it of o.loot) if (!ITEMS.has(it)) errors.push(`${where}: unknown loot '${it}'`);
        if (o.lock && !ITEMS.has(o.lock)) errors.push(`${where}: unknown key item '${o.lock}'`);
        break;
      case 'item':
        if (!ITEMS.has(o.item)) errors.push(`${where}: unknown item '${o.item}'`);
        break;
      case 'container':
        for (const it of o.loot) if (!ITEMS.has(it)) errors.push(`${where}: unknown loot '${it}'`);
        if (!dungeon.isWalkable(o.x + dirDx(o.facing), o.y + dirDy(o.facing))) errors.push(`${where}: faces a wall`);
        break;
      case 'station':
        if (!dungeon.isWalkable(o.x + dirDx(o.facing), o.y + dirDy(o.facing))) errors.push(`${where}: faces a wall`);
        break;
      case 'node':
        // Veins and crystals sit in the wall; floor growths huddle against one.
        if (!wallOk(o.x, o.y, o.side)) errors.push(`${where}: no wall on side ${o.side}${WALL_NODES.has(o.kind) ? ' for the vein' : ''}`);
        break;
      case 'decor':
        if (!BLOCKING_DECOR.has(o.kind) && !wallOk(o.x, o.y, o.side)) errors.push(`${where}: no wall on side ${o.side}`);
        if (o.kind === 'cobweb' && !wallOk(o.x, o.y, turn(o.side, 1))) errors.push(`${where}: a cobweb needs a corner`);
        break;
      case 'monster':
        if (!MONSTERS[o.kind]) errors.push(`${where}: unknown monster kind '${o.kind}'`);
        for (const it of o.drops ?? []) if (!ITEMS.has(it)) errors.push(`${where}: unknown drop '${it}'`);
        if (o.x === start.x && o.y === start.y) errors.push(`${where}: sits on the start cell`);
        break;
      default:
        break;
    }
    if (o.type === 'door' || o.type === 'stairs' || blocksCell(o)) {
      const k = `${o.x},${o.y}`;
      if (blockers.has(k)) errors.push(`${where}: cell already has a door, chest or other big object`);
      blockers.add(k);
    }
    if (o.type === 'monster') {
      const k = `${o.x},${o.y}`;
      if (blockers.has(k) || level.objects.some((p) => p !== o && p.type === 'monster' && p.x === o.x && p.y === o.y)) {
        errors.push(`${where}: cell is already occupied`);
      }
    }
  }
  for (const o of level.objects) {
    if (o.type === 'lever' || o.type === 'button' || o.type === 'plate') {
      for (const t of o.targets) if (!targetable.has(t)) errors.push(`${o.type} '${o.id}' targets unknown '${t}'`);
    }
  }
  // Every secret cell in the map needs an object, or it could never open.
  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      if (dungeon.cell(x, y).secret && !level.objects.some((o) => o.type === 'secret' && o.x === x && o.y === y)) {
        errors.push(`Secret wall at ${x},${y} has no 'secret' object`);
      }
    }
  }
  if (blockers.has(`${start.x},${start.y}`)) errors.push('Start is on a door or chest');
  // Nothing that must be picked up, fought or pressed may sit in a filled cell.
  const filled = new Set(level.objects.filter(blocksCell).map((o) => `${o.x},${o.y}`));
  for (const o of level.objects) {
    if ((o.type === 'item' || o.type === 'monster' || o.type === 'plate' || o.type === 'trap' || o.type === 'lever' || o.type === 'button' || o.type === 'stairs' || o.type === 'door') && filled.has(`${o.x},${o.y}`)) {
      errors.push(`${o.type} '${o.id}' at ${o.x},${o.y}: the cell is filled by a big object`);
    }
  }

  // Every open cell must be reachable from the start (with all doors and secrets open).
  const seen = new Set<number>();
  const stack = [[start.x, start.y]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const k = y * dungeon.width + x;
    if (seen.has(k) || !dungeon.isWalkable(x, y) || filled.has(`${x},${y}`)) continue;
    seen.add(k);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      if (dungeon.isWalkable(x, y) && !seen.has(y * dungeon.width + x) && !filled.has(`${x},${y}`)) {
        errors.push(`Cell ${x},${y} is unreachable`);
      }
    }
  }
  return errors;
}
