import { type Dir, dirDx, dirDy, DIRS } from '../../core/grid';
import { Rng } from '../../core/rng';
import { randomConsumable, randomGear } from '../../game/loot';
import type { MonsterKind } from '../../game/monsters';
import type { LevelDef, ObjectDef, TorchDef } from '../level';
import { doorAxis } from '../level';
import { Dungeon } from '../Dungeon';
import { dressLevel } from './dress';
import { GEN_NAMES, genCatacombs, genCaves, type GenKind, genMine, genMixed, genRooms } from './generators';
import { Layout, roomContains, type Theme } from './layout';

export interface GenOptions {
  seed: number;
  /** Floor number: bigger maps, tougher monsters, better loot. */
  depth: number;
  kind: GenKind;
}

const BASE_SIZE: Record<GenKind, [number, number]> = {
  rooms: [64, 48],
  caves: [60, 56],
  catacombs: [59, 51],
  mine: [64, 48],
  mixed: [96, 72],
};

const FILL: Record<GenKind, Theme> = { rooms: 'brick', caves: 'cave', catacombs: 'crypt', mine: 'mine', mixed: 'brick' };

const MONSTER_POOL: Record<GenKind, MonsterKind[]> = {
  rooms: ['rat', 'rat', 'skeleton', 'cultist', 'zombie', 'troll'],
  caves: ['rat', 'slime', 'slime', 'spider', 'troll'],
  catacombs: ['skeleton', 'skeleton', 'zombie', 'rat', 'cultist'],
  mine: ['zombie', 'rat', 'spider', 'troll', 'slime'],
  mixed: ['rat', 'slime', 'cultist', 'zombie', 'skeleton', 'spider', 'troll'],
};

/** Strongest kinds first (guards for the stairs). */
const STRENGTH: MonsterKind[] = ['troll', 'skeleton', 'zombie', 'spider', 'cultist', 'slime', 'rat'];

const key = (x: number, y: number) => `${x},${y}`;

/** Generate a complete, solvable level: layout, start, stairs down, doors, loot, monsters, torches. */
export function generateLevel(opts: GenOptions): LevelDef {
  const rng = new Rng(opts.seed);
  const grow = Math.min(1.35, 1 + 0.05 * (opts.depth - 1));
  let [w, h] = BASE_SIZE[opts.kind].map((n) => Math.round(n * grow));
  if (opts.kind === 'catacombs') {
    w |= 1;
    h |= 1;
  }
  const L = new Layout(w, h, FILL[opts.kind]);
  const area = { x: 0, y: 0, w, h };
  switch (opts.kind) {
    case 'rooms':
      genRooms(L, area, rng, rng.chance(0.25) ? ['crypt', 'brick'] : ['brick', 'moss', 'crypt']);
      break;
    case 'caves':
      genCaves(L, area, rng, 'cave');
      break;
    case 'catacombs':
      genCatacombs(L, area, rng, 'crypt');
      break;
    case 'mine':
      genMine(L, area, rng, 'mine');
      break;
    case 'mixed':
      genMixed(L, rng);
      break;
  }
  L.connectAll(rng);
  // Then fill it with life: scenery, containers, resources and workstations.
  return dressLevel(populate(L, rng, opts), { seed: (opts.seed ^ 0x5bd1e995) >>> 0, depth: opts.depth });
}

function populate(L: Layout, rng: Rng, opts: GenOptions): LevelDef {
  const { depth } = opts;
  const objects: ObjectDef[] = [];
  const torches: TorchDef[] = [];
  const taken = new Set<string>(); // cells holding an object that must not be shared
  const usedFaces = new Set<string>(); // wall faces holding a torch/lever/button
  const mounted = new Set<number>(); // wall cells something hangs on: never carve them later
  const mount = (x: number, y: number, side: Dir) => {
    usedFaces.add(`${x},${y},${side}`);
    mounted.add(L.idx(x + dirDx(side), y + dirDy(side)));
  };
  let serial = 0;
  const id = (p: string) => `${p}${serial++}`;
  const openCells = (): [number, number][] => {
    const out: [number, number][] = [];
    for (let y = 1; y < L.h - 1; y++) for (let x = 1; x < L.w - 1; x++) if (L.isOpen(x, y)) out.push([x, y]);
    return out;
  };

  // --- start and stairs at the two ends of the longest walk
  const cells0 = openCells();
  const [rx, ry] = rng.pick(cells0);
  const farthest = (d: Int32Array) => {
    let best = 0;
    for (let i = 1; i < d.length; i++) if (d[i] > d[best]) best = i;
    return [best % L.w, Math.floor(best / L.w)] as const;
  };
  const [sx, sy] = farthest(L.distances(rx, ry));
  const fromStart0 = L.distances(sx, sy);
  const [ex, ey] = farthest(fromStart0);
  taken.add(key(sx, sy));
  taken.add(key(ex, ey));
  const startDir = DIRS.find((d) => L.isOpen(sx + dirDx(d), sy + dirDy(d))) ?? 0;

  // --- secret closets: a fake wall with a little treasure room behind it
  const secretCells = new Set<number>();
  const solidAround = (x: number, y: number, except: [number, number]) =>
    DIRS.every((d) => {
      const nx = x + dirDx(d);
      const ny = y + dirDy(d);
      return (nx === except[0] && ny === except[1]) || (!L.isOpen(nx, ny) && !secretCells.has(L.idx(nx, ny)));
    });
  const wantSecrets = 1 + Math.floor(depth / 3);
  for (let tries = 0, made = 0; tries < 600 && made < wantSecrets; tries++) {
    const [fx, fy] = rng.pick(cells0);
    const d = rng.pick(DIRS);
    const wx = fx + dirDx(d);
    const wy = fy + dirDy(d);
    const cx = wx + dirDx(d);
    const cy = wy + dirDy(d);
    if (!L.interior(cx, cy) || L.isOpen(wx, wy) || L.isOpen(cx, cy) || taken.has(key(fx, fy))) continue;
    if (mounted.has(L.idx(wx, wy)) || mounted.has(L.idx(cx, cy))) continue;
    // The fake wall must sit between two solid cells, the closet must be enclosed.
    const side1: Dir = ((d + 1) % 4) as Dir;
    const side2: Dir = ((d + 3) % 4) as Dir;
    if (L.isOpen(wx + dirDx(side1), wy + dirDy(side1)) || L.isOpen(wx + dirDx(side2), wy + dirDy(side2))) continue;
    if (!solidAround(cx, cy, [wx, wy])) continue;
    const theme = L.themeAt(fx, fy);
    L.carve(wx, wy, theme);
    L.carve(cx, cy, theme);
    L.secrets.set(L.idx(wx, wy), theme);
    secretCells.add(L.idx(wx, wy));
    const sid = id('secret');
    objects.push({ type: 'secret', id: sid, x: wx, y: wy });
    taken.add(key(wx, wy));
    taken.add(key(cx, cy));
    objects.push({ type: 'chest', id: id('c'), x: cx, y: cy, facing: ((d + 2) % 4) as Dir, loot: lootFor(depth, rng, 'rare') });
    // Hide the button on another wall nearby.
    const spot = wallSpot(L, rng, fx, fy, 3, usedFaces, taken, (x, y, s) => !(x === fx && y === fy && s === d));
    if (spot) {
      objects.push({ type: 'button', id: id('b'), x: spot.x, y: spot.y, side: spot.side, targets: [sid] });
      mount(spot.x, spot.y, spot.side);
    } else {
      // No room for a button: leave the closet open-able by a pressure plate in front of it.
      objects.push({ type: 'plate', id: id('p'), x: fx, y: fy, mode: 'once', targets: [sid] });
      taken.add(key(fx, fy));
    }
    made++;
  }
  const blockedSecrets = new Set(secretCells);

  // --- room entrances: door candidates
  const dungeonForAxis = () => Dungeon.fromAscii(L.toRows());
  let probe = dungeonForAxis();
  const entrances = new Map<number, [number, number][]>();
  L.rooms.forEach((r, ri) => {
    const list: [number, number][] = [];
    const seen = new Set<string>();
    for (let y = r.y - 1; y <= r.y + r.h; y++) {
      for (let x = r.x - 1; x <= r.x + r.w; x++) {
        if (roomContains(r, x, y) || !L.isOpen(x, y)) continue;
        const touches = DIRS.some((d) => roomContains(r, x + dirDx(d), y + dirDy(d)) && L.isOpen(x + dirDx(d), y + dirDy(d)));
        if (!touches || seen.has(key(x, y))) continue;
        seen.add(key(x, y));
        list.push([x, y]);
      }
    }
    entrances.set(ri, list);
  });

  // Dead-end rooms (one entrance that can hold a door) can be locked or gated.
  const startStairsRoom = (r: (typeof L.rooms)[number]) => roomContains(r, sx, sy) || roomContains(r, ex, ey);
  const deadEnds = L.rooms
    .map((r, ri) => ({ r, ri, e: entrances.get(ri)! }))
    .filter(({ r, e }) => e.length === 1 && !startStairsRoom(r) && doorAxis(probe, e[0][0], e[0][1]) && !taken.has(key(e[0][0], e[0][1])));
  rng.shuffle(deadEnds);
  const blocked = new Set<number>(blockedSecrets);
  const lockedRoom = deadEnds[0];
  const gatedRoom = deadEnds[1];
  const doorCells = new Set<string>();
  if (lockedRoom) {
    const [dx, dy] = lockedRoom.e[0];
    objects.push({ type: 'door', id: id('d'), x: dx, y: dy, kind: 'wood', lock: 'key' });
    doorCells.add(key(dx, dy));
    taken.add(key(dx, dy));
    blocked.add(L.idx(dx, dy));
  }
  let gateId: string | null = null;
  if (gatedRoom) {
    const [gx, gy] = gatedRoom.e[0];
    gateId = id('g');
    objects.push({ type: 'door', id: gateId, x: gx, y: gy, kind: 'gate' });
    doorCells.add(key(gx, gy));
    taken.add(key(gx, gy));
    blocked.add(L.idx(gx, gy));
  }
  // What the party can reach before opening anything.
  const reach = L.distances(sx, sy, blocked);
  const reachable = (x: number, y: number) => reach[L.idx(x, y)] >= 0;
  if (lockedRoom) {
    const spot = randomCell(L, rng, (x, y) => reachable(x, y) && !taken.has(key(x, y)) && reach[L.idx(x, y)] >= 6);
    if (spot) {
      objects.push({ type: 'item', id: id('i'), x: spot[0], y: spot[1], item: 'key' });
      taken.add(key(...spot));
    }
    const c = roomCorner(L, lockedRoom.r, rng, taken, doorCells);
    if (c) objects.push({ type: 'chest', id: id('c'), x: c[0], y: c[1], facing: c[2], loot: lootFor(depth, rng, 'rare') });
  }
  if (gatedRoom && gateId) {
    const spot = wallSpot(L, rng, sx, sy, 999, usedFaces, taken, (x, y) => reachable(x, y) && reach[L.idx(x, y)] >= 4);
    if (spot) {
      objects.push({ type: 'lever', id: id('l'), x: spot.x, y: spot.y, side: spot.side, targets: [gateId] });
      mount(spot.x, spot.y, spot.side);
    } else {
      // No lever spot: leave the gate open rather than make the room unreachable.
      const gate = objects.find((o) => o.id === gateId) as { open?: boolean };
      gate.open = true;
    }
    const c = roomCorner(L, gatedRoom.r, rng, taken, doorCells);
    if (c) objects.push({ type: 'chest', id: id('c'), x: c[0], y: c[1], facing: c[2], loot: lootFor(depth, rng) });
  }
  // Ordinary wooden doors on some other entrances.
  probe = dungeonForAxis();
  for (const list of entrances.values()) {
    for (const [x, y] of list) {
      if (doorCells.has(key(x, y)) || taken.has(key(x, y)) || !rng.chance(0.3) || !doorAxis(probe, x, y)) continue;
      objects.push({ type: 'door', id: id('d'), x, y, kind: 'wood' });
      doorCells.add(key(x, y));
      taken.add(key(x, y));
    }
  }

  // --- chests in room corners and in dead ends
  for (const r of L.rooms) {
    if (r === lockedRoom?.r || r === gatedRoom?.r || startStairsRoom(r) || !rng.chance(0.22)) continue;
    const c = roomCorner(L, r, rng, taken, doorCells);
    if (c) objects.push({ type: 'chest', id: id('c'), x: c[0], y: c[1], facing: c[2], loot: lootFor(depth, rng) });
  }
  const total = cells0.length;
  for (let n = 0, tries = 0; n < Math.floor(total / 260) && tries < 400; tries++) {
    const [x, y] = rng.pick(cells0);
    if (taken.has(key(x, y)) || L.openNeighbours(x, y) !== 1 || roomOf(L, x, y)) continue;
    const toward = DIRS.find((d) => L.isOpen(x + dirDx(d), y + dirDy(d)))!;
    objects.push({ type: 'chest', id: id('c'), x, y, facing: toward, loot: lootFor(depth, rng) });
    taken.add(key(x, y));
    n++;
  }

  // --- traps in corridors, potions on the floor
  const fromStart = L.distances(sx, sy, blockedSecrets);
  const farEnough = (x: number, y: number, n: number) => fromStart[L.idx(x, y)] >= n;
  for (let n = 0, tries = 0; n < Math.floor(total / 240) && tries < 500; tries++) {
    const [x, y] = rng.pick(cells0);
    const straight = (L.isOpen(x - 1, y) && L.isOpen(x + 1, y) && !L.isOpen(x, y - 1) && !L.isOpen(x, y + 1)) ||
      (L.isOpen(x, y - 1) && L.isOpen(x, y + 1) && !L.isOpen(x - 1, y) && !L.isOpen(x + 1, y));
    if (!straight || taken.has(key(x, y)) || !farEnough(x, y, 5)) continue;
    objects.push({ type: 'trap', id: id('t'), x, y, damage: [2 + depth, 4 + depth * 2] });
    taken.add(key(x, y));
    n++;
  }
  for (let n = 0, tries = 0; n < Math.floor(total / 150) && tries < 500; tries++) {
    const [x, y] = rng.pick(cells0);
    if (taken.has(key(x, y)) || !farEnough(x, y, 2)) continue;
    objects.push({ type: 'item', id: id('i'), x, y, item: randomConsumable(rng.next) });
    taken.add(key(x, y));
    n++;
  }

  // --- monsters
  const pool = MONSTER_POOL[opts.kind];
  const nMonsters = Math.min(70, Math.round(total / Math.max(38, 72 - depth * 4)));
  for (let n = 0, tries = 0; n < nMonsters && tries < 2000; tries++) {
    const [x, y] = rng.pick(cells0);
    if (taken.has(key(x, y)) || !farEnough(x, y, 7)) continue;
    // Early floors: mostly small fry.
    let kind = rng.pick(pool);
    if (kind === 'troll' && depth < 2 && rng.chance(0.7)) kind = 'rat';
    objects.push({
      type: 'monster', id: id('m'), x, y, kind, facing: rng.pick(DIRS),
      level: depth + (rng.chance(0.2) ? 1 : 0),
      drops: rng.chance(0.3) ? [randomConsumable(rng.next)] : rng.chance(0.12) ? [randomGear(depth, rng.next)] : [],
    });
    taken.add(key(x, y));
    n++;
  }
  // A guardian by the stairs, and a boss every fifth floor.
  const nearStairs = (n: number) => {
    const d = L.distances(ex, ey, blockedSecrets);
    for (let tries = 0; tries < 300; tries++) {
      const [x, y] = rng.pick(cells0);
      const dd = d[L.idx(x, y)];
      if (dd >= 1 && dd <= n && !taken.has(key(x, y))) return [x, y] as const;
    }
    return null;
  };
  const guard = nearStairs(3);
  if (guard) {
    const kind = STRENGTH.find((k) => pool.includes(k))!;
    objects.push({ type: 'monster', id: id('m'), x: guard[0], y: guard[1], kind, level: depth + 1, drops: [randomGear(depth + 1, rng.next)] });
    taken.add(key(...guard));
  }
  if (depth % 5 === 0) {
    const boss = nearStairs(5);
    if (boss) {
      objects.push({ type: 'monster', id: id('m'), x: boss[0], y: boss[1], kind: 'succubus', level: Math.max(1, depth - 2), drops: [randomGear(depth + 2, rng.next, 'rare'), 'potion_health'] });
      taken.add(key(...boss));
    }
  }

  // --- torches: in rooms and every so often along the way
  const torchCells: [number, number][] = [];
  const placeTorch = (x: number, y: number, side: Dir) => {
    const f = `${x},${y},${side}`;
    if (usedFaces.has(f) || torchCells.some(([tx, ty]) => Math.abs(tx - x) + Math.abs(ty - y) < 4)) return;
    if (doorCells.has(key(x, y))) return;
    mount(x, y, side);
    torchCells.push([x, y]);
    torches.push({ x, y, side, flame: L.themeAt(x, y) === 'cursed' ? 'cursed' : 'fire' });
  };
  for (const r of L.rooms) {
    for (let k = 0; k < (r.w * r.h > 20 ? 2 : 1); k++) {
      const spot = wallSpot(L, rng, r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2), Math.max(r.w, r.h), usedFaces, new Set(), (x, y) => roomContains(r, x, y));
      if (spot) placeTorch(spot.x, spot.y, spot.side);
    }
  }
  for (let tries = 0; tries < total / 4 && torches.length < total / 28; tries++) {
    const [x, y] = rng.pick(cells0);
    const sides = DIRS.filter((d) => !L.isOpen(x + dirDx(d), y + dirDy(d)) && !secretCells.has(L.idx(x + dirDx(d), y + dirDy(d))));
    if (sides.length) placeTorch(x, y, rng.pick(sides));
  }
  placeTorchNear(L, sx, sy, placeTorch, secretCells);

  objects.push({ type: 'stairs', id: 'stairs', x: ex, y: ey });

  return {
    id: `gen-${opts.kind}-${opts.depth}-${opts.seed}`,
    name: `Этаж ${depth} · ${GEN_NAMES[opts.kind]}`,
    depth,
    map: L.toRows(),
    start: { x: sx, y: sy, dir: startDir },
    torches,
    objects,
  };
}

function placeTorchNear(L: Layout, x: number, y: number, place: (x: number, y: number, s: Dir) => void, secrets: Set<number>): void {
  const side = DIRS.find((d) => !L.isOpen(x + dirDx(d), y + dirDy(d)) && !secrets.has(L.idx(x + dirDx(d), y + dirDy(d))));
  if (side !== undefined) place(x, y, side);
}

function roomOf(L: Layout, x: number, y: number) {
  return L.rooms.find((r) => roomContains(r, x, y));
}

function randomCell(L: Layout, rng: Rng, ok: (x: number, y: number) => boolean): [number, number] | null {
  for (let tries = 0; tries < 800; tries++) {
    const x = rng.int(1, L.w - 2);
    const y = rng.int(1, L.h - 2);
    if (L.isOpen(x, y) && ok(x, y)) return [x, y];
  }
  return null;
}

/** An open cell near (cx,cy) with a solid wall face to mount something on. */
function wallSpot(
  L: Layout,
  rng: Rng,
  cx: number,
  cy: number,
  radius: number,
  usedFaces: Set<string>,
  taken: Set<string>,
  ok: (x: number, y: number, side: Dir) => boolean,
): { x: number; y: number; side: Dir } | null {
  for (let tries = 0; tries < 400; tries++) {
    const x = radius >= 999 ? rng.int(1, L.w - 2) : cx + rng.int(-radius, radius);
    const y = radius >= 999 ? rng.int(1, L.h - 2) : cy + rng.int(-radius, radius);
    if (!L.isOpen(x, y) || taken.has(key(x, y)) || L.secrets.has(L.idx(x, y))) continue;
    const side = rng.pick(DIRS);
    const wx = x + dirDx(side);
    const wy = y + dirDy(side);
    if (L.isOpen(wx, wy) || L.secrets.has(L.idx(wx, wy)) || usedFaces.has(`${x},${y},${side}`)) continue;
    if (ok(x, y, side)) return { x, y, side };
  }
  return null;
}

/** A free room corner (two walls around it, away from doorways) and the way a chest there should face. */
function roomCorner(
  L: Layout,
  r: { x: number; y: number; w: number; h: number },
  rng: Rng,
  taken: Set<string>,
  doors: Set<string>,
): [number, number, Dir] | null {
  if (r.w < 3 || r.h < 3) return null;
  const corners = rng.shuffle([
    [r.x, r.y],
    [r.x + r.w - 1, r.y],
    [r.x, r.y + r.h - 1],
    [r.x + r.w - 1, r.y + r.h - 1],
  ]);
  for (const [x, y] of corners) {
    if (!L.isOpen(x, y) || taken.has(key(x, y))) continue;
    const walls = DIRS.filter((d) => !L.isOpen(x + dirDx(d), y + dirDy(d)));
    const nearDoor = DIRS.some((d) => doors.has(key(x + dirDx(d), y + dirDy(d))) || (L.isOpen(x + dirDx(d), y + dirDy(d)) && !roomContains(r, x + dirDx(d), y + dirDy(d))));
    if (walls.length < 2 || nearDoor) continue;
    const facing = DIRS.find((d) => L.isOpen(x + dirDx(d), y + dirDy(d)))!;
    taken.add(key(x, y));
    return [x, y, facing];
  }
  return null;
}

function lootFor(depth: number, rng: Rng, rarity?: 'rare'): string[] {
  const loot = [randomGear(depth, rng.next, rarity)];
  if (rng.chance(0.6)) loot.push(randomConsumable(rng.next));
  if (rng.chance(0.25)) loot.push(randomGear(depth, rng.next));
  return loot;
}
