import { type Dir, DIRS, dirDx, dirDy, turn } from '../../core/grid';
import { Rng } from '../../core/rng';
import { type ContainerKind, containerLoot, type NodeKind, WALL_NODES } from '../../game/loot';
import type { StationKind } from '../../game/recipes';
import { Dungeon } from '../Dungeon';
import { blocksCell, type DecorKind, type LevelDef, type ObjectDef } from '../level';

/** What part of the dungeon a cell belongs to: decides which scenery, containers and resources fit. */
export type Zone = 'brick' | 'moss' | 'crypt' | 'cave' | 'mine' | 'cursed';

export function zoneOf(d: Dungeon, x: number, y: number): Zone {
  const c = d.cell(x, y);
  if (c.floor === 'cursed') return 'cursed';
  if (c.ceil === 'beams') return 'mine';
  if (c.ceil === 'cave') return 'cave';
  if (c.floor === 'bones') return 'crypt';
  const walls = DIRS.map((s) => d.cell(x + dirDx(s), y + dirDy(s)).wall);
  if (walls.includes('skullwall')) return 'crypt';
  if (walls.includes('mossbrick')) return 'moss';
  return 'brick';
}

type Table<T> = readonly (readonly [T, number, number?])[];

/** Big scenery that fills a cell. */
const BIG: Readonly<Record<Zone, Table<DecorKind>>> = {
  brick: [['table', 3], ['statue', 2], ['rack', 2], ['pillar', 2], ['cage', 1]],
  moss: [['statue', 2], ['pillar', 2], ['boulder', 2], ['table', 1]],
  crypt: [['statue', 3], ['pillar', 2], ['cage', 1]],
  cave: [['stalagmite', 4], ['boulder', 3]],
  mine: [['cart', 3], ['boulder', 2], ['rack', 2]],
  cursed: [['statue', 2], ['pillar', 2], ['cage', 2]],
};

/** Small things by the walls. */
const SMALL: Readonly<Record<Zone, Table<DecorKind>>> = {
  brick: [['candles', 2], ['pots', 2], ['planks', 1], ['chains', 2], ['banner', 2], ['cobweb', 2], ['rubble', 1], ['skulls', 1]],
  moss: [['rubble', 3], ['pots', 1], ['cobweb', 2], ['bones', 1]],
  crypt: [['bones', 3], ['skulls', 2], ['candles', 2], ['cobweb', 2], ['chains', 1]],
  cave: [['rubble', 3], ['bones', 2], ['cobweb', 2]],
  mine: [['planks', 3], ['rubble', 3], ['pots', 1], ['cobweb', 1]],
  cursed: [['skulls', 2], ['candles', 2], ['chains', 2], ['bones', 2]],
};

const BOXES: Readonly<Record<Zone, Table<ContainerKind>>> = {
  brick: [['barrel', 3], ['crate', 3], ['sack', 2], ['bookshelf', 2]],
  moss: [['urn', 2], ['sack', 2], ['barrel', 1]],
  crypt: [['coffin', 3], ['urn', 3]],
  cave: [['sack', 1], ['urn', 1]],
  mine: [['barrel', 3], ['crate', 3], ['sack', 2]],
  cursed: [['urn', 2], ['coffin', 2], ['bookshelf', 1]],
};

/** Resources: kind, weight, first floor it shows up on. */
const NODES: Readonly<Record<Zone, Table<NodeKind>>> = {
  brick: [['herbs', 1], ['webs', 1], ['bones', 1], ['mushrooms', 1], ['iron_vein', 1]],
  moss: [['herbs', 3], ['mushrooms', 2], ['glowcaps', 2]],
  crypt: [['bones', 3], ['webs', 2], ['mushrooms', 1]],
  cave: [['crystal', 3], ['iron_vein', 2], ['sulfur_vein', 1, 2], ['mushrooms', 2], ['glowcaps', 2], ['webs', 2], ['herbs', 1]],
  mine: [['iron_vein', 4], ['coal_vein', 4], ['silver_vein', 2, 2], ['sulfur_vein', 2, 2], ['deep_vein', 2, 4], ['mushrooms', 1]],
  cursed: [['crystal', 2], ['bones', 2], ['glowcaps', 1]],
};

/** How rich in resources a zone is (mines and caves are full of them). */
const RICH: Readonly<Record<Zone, number>> = { brick: 0.45, moss: 0.9, crypt: 0.6, cave: 1.5, mine: 2, cursed: 0.7 };

/** Workstations: chance to appear on a floor and the zones they prefer. */
const STATIONS: readonly { kind: StationKind; chance: number; zones: readonly Zone[] }[] = [
  { kind: 'forge', chance: 0.65, zones: ['brick', 'mine'] },
  { kind: 'alchemy', chance: 0.65, zones: ['brick', 'moss', 'cave'] },
  { kind: 'altar', chance: 0.45, zones: ['crypt', 'cursed', 'brick'] },
];

function weighted<T>(table: Table<T>, rng: Rng, depth: number): T | null {
  const ok = table.filter(([, , min]) => (min ?? 1) <= depth);
  const total = ok.reduce((s, [, w]) => s + w, 0);
  if (!total) return null;
  let r = rng.next() * total;
  for (const [v, w] of ok) {
    r -= w;
    if (r < 0) return v;
  }
  return ok[ok.length - 1][0];
}

/** The eight cells around a cell, clockwise from north: consecutive ones touch side by side. */
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

export interface DressOptions {
  seed: number;
  depth: number;
  /** Workstations to place whatever the dice say (the hand-made first floor). */
  stations?: readonly StationKind[];
  /** Scale the amount of everything (1 = normal). */
  density?: number;
}

/**
 * Fill a level with life: scenery, containers to search, resources to gather and workstations
 * for crafting. Big things never cut a way off: a cell is filled only if the cells around it
 * stay connected without it, and never next to doors, stairs, plates or other things that must
 * stay reachable — so the level stays exactly as solvable as before.
 */
export function dressLevel(level: LevelDef, opts: DressOptions): LevelDef {
  const rng = new Rng(opts.seed);
  const depth = Math.max(1, opts.depth);
  const density = opts.density ?? 1;
  const d = Dungeon.fromAscii(level.map);
  const W = d.width;
  const key = (x: number, y: number) => y * W + x;
  const objects: ObjectDef[] = [...level.objects];
  const has = new Set(objects.map((o) => o.id));
  let serial = 0;
  const id = (p: string) => {
    let s: string;
    do s = `${p}${serial++}`;
    while (has.has(s));
    has.add(s);
    return s;
  };

  const open = (x: number, y: number) => d.isWalkable(x, y) && !d.cell(x, y).secret;
  const solidWall = (x: number, y: number) => d.isSolid(x, y);
  /** Cells something already stands or lies in. */
  const occupied = new Set<number>([key(level.start.x, level.start.y)]);
  /** Cells filled for good. */
  const filled = new Set<number>();
  /** Cells nothing big may stand next to: they must stay reachable or passable. */
  const keep = new Set<number>([key(level.start.x, level.start.y)]);
  /** Cells the party must not be routed through when checking connectivity. */
  const noPass = new Set<number>();
  /** Wall faces holding something: "x,y,side". */
  const usedFaces = new Set<string>();
  /** Cells holding small scenery or a floor resource (one per cell). */
  const smallTaken = new Set<number>();
  const torchCells = new Set<number>();
  for (const t of level.torches) {
    usedFaces.add(`${t.x},${t.y},${t.side}`);
    torchCells.add(key(t.x, t.y));
  }
  for (let y = 0; y < d.height; y++) {
    for (let x = 0; x < W; x++) {
      if (d.cell(x, y).secret) {
        keep.add(key(x, y));
        noPass.add(key(x, y));
      }
    }
  }
  for (const o of objects) {
    const k = key(o.x, o.y);
    if (o.type === 'secret') continue;
    occupied.add(k);
    if (blocksCell(o)) filled.add(k);
    if (o.type === 'door' || o.type === 'stairs' || o.type === 'plate' || blocksCell(o)) {
      keep.add(k);
      noPass.add(k);
    }
    if (o.type === 'lever' || o.type === 'button' || (o.type === 'node' && WALL_NODES.has(o.kind))) usedFaces.add(`${o.x},${o.y},${o.side}`);
    if (o.type === 'decor' && (o.kind === 'banner' || o.kind === 'chains')) usedFaces.add(`${o.x},${o.y},${o.side}`);
    if (o.type === 'trap' || o.type === 'stairs' || o.type === 'door' || o.type === 'plate') smallTaken.add(k);
  }

  const passable = (x: number, y: number) => open(x, y) && !filled.has(key(x, y)) && !noPass.has(key(x, y));

  /** Removing the cell keeps its open neighbours connected through the cells around it. */
  const simple = (x: number, y: number): boolean => {
    const ring = RING.map(([dx, dy]) => passable(x + dx, y + dy));
    const label = new Array<number>(8).fill(-1);
    let n = 0;
    for (let i = 0; i < 8; i++) {
      if (!ring[i] || label[i] >= 0) continue;
      const stack = [i];
      label[i] = n;
      while (stack.length) {
        const j = stack.pop()!;
        for (const k of [(j + 1) % 8, (j + 7) % 8]) {
          if (ring[k] && label[k] < 0) {
            label[k] = n;
            stack.push(k);
          }
        }
      }
      n++;
    }
    const sides = new Set([0, 2, 4, 6].filter((i) => ring[i]).map((i) => label[i]));
    return sides.size <= 1 && [0, 2, 4, 6].some((i) => ring[i]);
  };

  const walls = (x: number, y: number) => DIRS.filter((s) => solidWall(x + dirDx(s), y + dirDy(s)) && !d.cell(x + dirDx(s), y + dirDy(s)).secret);
  const openSides = (x: number, y: number) => DIRS.filter((s) => passable(x + dirDx(s), y + dirDy(s)));
  /** Open cells around (3×3), a hint of a room rather than a corridor. */
  const roomy = (x: number, y: number) => RING.filter(([dx, dy]) => open(x + dx, y + dy)).length;

  /** Can something big fill this cell? */
  const canFill = (x: number, y: number): boolean => {
    const k = key(x, y);
    if (!open(x, y) || occupied.has(k) || filled.has(k) || torchCells.has(k) || keep.has(k)) return false;
    if (DIRS.some((s) => keep.has(key(x + dirDx(s), y + dirDy(s))))) return false;
    if (!walls(x, y).length) return false;
    return simple(x, y);
  };

  const fill = (x: number, y: number, interactive: boolean) => {
    const k = key(x, y);
    filled.add(k);
    occupied.add(k);
    noPass.add(k);
    smallTaken.add(k);
    // Something to use must stay reachable: nothing big may wall it in.
    if (interactive) keep.add(k);
  };

  /** The way a big thing faces: away from a wall, towards an open side. */
  const faceOut = (x: number, y: number): Dir => {
    const outs = openSides(x, y);
    const backs = walls(x, y);
    return outs.find((s) => backs.includes(turn(s, 2))) ?? outs[0] ?? 0;
  };

  const cells: [number, number][] = [];
  for (let y = 1; y < d.height - 1; y++) for (let x = 1; x < W - 1; x++) if (open(x, y)) cells.push([x, y]);
  const total = cells.length;

  // Where the party can go before opening anything (locked doors, gates and secrets shut).
  const reachable0 = new Set<number>();
  {
    const shut = new Set<number>();
    for (const o of objects) if (o.type === 'door' && (o.kind === 'gate' || o.lock) && !o.open) shut.add(key(o.x, o.y));
    const stack = [[level.start.x, level.start.y]];
    while (stack.length) {
      const [x, y] = stack.pop()!;
      const k = key(x, y);
      if (reachable0.has(k) || !open(x, y) || shut.has(k) || filled.has(k)) continue;
      reachable0.add(k);
      for (const s of DIRS) stack.push([x + dirDx(s), y + dirDy(s)]);
    }
  }

  // --- workstations: in roomy spots the party can walk to from the start
  const wanted = opts.stations ? [...opts.stations] : STATIONS.filter((s) => rng.chance(s.chance)).map((s) => s.kind);
  // Every generated floor has somewhere to craft.
  if (!opts.stations && !wanted.length) wanted.push(rng.chance(0.5) ? 'forge' : 'alchemy');
  const placedStations: [number, number][] = [];
  for (const kind of wanted) {
    const zones = STATIONS.find((s) => s.kind === kind)!.zones;
    for (let pass = 0; pass < 3; pass++) {
      let done = false;
      for (let tries = 0; tries < 900 && !done; tries++) {
        const [x, y] = rng.pick(cells);
        if (pass === 0 && !zones.includes(zoneOf(d, x, y))) continue;
        if (pass < 2 && roomy(x, y) < 5) continue;
        if (!canFill(x, y)) continue;
        // Used from an open side the party reaches without keys or levers.
        const front = openSides(x, y).filter((s) => reachable0.has(key(x + dirDx(s), y + dirDy(s))));
        if (!front.length) continue;
        if (placedStations.some(([px, py]) => Math.abs(px - x) + Math.abs(py - y) < 3)) continue;
        const backs = walls(x, y);
        const facing = front.find((s) => backs.includes(turn(s, 2))) ?? front[0];
        objects.push({ type: 'station', id: id('st'), x, y, kind, facing });
        fill(x, y, true);
        placedStations.push([x, y]);
        done = true;
      }
      if (done) break;
    }
  }

  // --- containers to search
  const nBoxes = Math.round((total / 48) * density);
  for (let n = 0, tries = 0; n < nBoxes && tries < nBoxes * 40; tries++) {
    const [x, y] = rng.pick(cells);
    const kind = weighted(BOXES[zoneOf(d, x, y)], rng, depth);
    if (!kind || !canFill(x, y)) continue;
    objects.push({ type: 'container', id: id('ct'), x, y, kind, facing: faceOut(x, y), loot: containerLoot(kind, depth, rng.next) });
    fill(x, y, true);
    n++;
  }

  // --- big scenery, mostly in rooms and caverns
  const nBig = Math.round((total / 52) * density);
  for (let n = 0, tries = 0; n < nBig && tries < nBig * 40; tries++) {
    const [x, y] = rng.pick(cells);
    if (roomy(x, y) < 4) continue;
    const kind = weighted(BIG[zoneOf(d, x, y)], rng, depth);
    if (!kind || !canFill(x, y)) continue;
    objects.push({ type: 'decor', id: id('dc'), x, y, kind, side: faceOut(x, y) });
    fill(x, y, false);
    n++;
  }

  // --- resources: veins and crystals in the walls, growths on the floor
  const nNodes = Math.round((total / 40) * density);
  for (let n = 0, tries = 0; n < nNodes && tries < nNodes * 60; tries++) {
    const [x, y] = rng.pick(cells);
    const zone = zoneOf(d, x, y);
    if (rng.next() > RICH[zone] / 2) continue;
    const kind = weighted(NODES[zone], rng, depth);
    const k = key(x, y);
    if (!kind || filled.has(k) || noPass.has(k) || torchCells.has(k)) continue;
    const sides = walls(x, y);
    if (!sides.length) continue;
    const side = rng.pick(sides);
    if (WALL_NODES.has(kind)) {
      if (usedFaces.has(`${x},${y},${side}`)) continue;
      // Not where a lever, a torch or another vein is: one thing per wall face.
      usedFaces.add(`${x},${y},${side}`);
    } else {
      if (smallTaken.has(k) || occupied.has(k)) continue;
      smallTaken.add(k);
    }
    objects.push({ type: 'node', id: id('nd'), x, y, kind, side });
    n++;
  }

  // --- small scenery by the walls
  const nSmall = Math.round((total / 15) * density);
  for (let n = 0, tries = 0; n < nSmall && tries < nSmall * 30; tries++) {
    const [x, y] = rng.pick(cells);
    const k = key(x, y);
    const kind = weighted(SMALL[zoneOf(d, x, y)], rng, depth);
    if (!kind || filled.has(k) || noPass.has(k)) continue;
    const sides = walls(x, y);
    if (!sides.length) continue;
    const side = rng.pick(sides);
    if (kind === 'banner' || kind === 'chains') {
      if (usedFaces.has(`${x},${y},${side}`)) continue;
      usedFaces.add(`${x},${y},${side}`);
    } else if (kind === 'cobweb') {
      // High in a corner: needs the next wall clockwise too.
      if (!sides.includes(turn(side, 1))) continue;
    } else {
      if (smallTaken.has(k) || occupied.has(k)) continue;
      smallTaken.add(k);
    }
    objects.push({ type: 'decor', id: id('dc'), x, y, kind, side });
    n++;
  }

  return { ...level, depth, objects };
}
