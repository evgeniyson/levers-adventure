import type { Rng } from '../../core/rng';
import { Layout, type Room, type Theme } from './layout';

export type GenKind = 'rooms' | 'caves' | 'catacombs' | 'mine' | 'mixed';
export const GEN_KINDS: readonly GenKind[] = ['rooms', 'caves', 'catacombs', 'mine', 'mixed'];

export const GEN_NAMES: Readonly<Record<GenKind, string>> = {
  rooms: 'Залы',
  caves: 'Пещеры',
  catacombs: 'Катакомбы',
  mine: 'Заброшенная шахта',
  mixed: 'Бездна',
};

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------- rooms (BSP)

/** Rooms and corridors: binary space partition, a room per leaf, siblings linked, a few loops. */
export function genRooms(L: Layout, area: Area, rng: Rng, themes: Theme[] = ['brick', 'crypt', 'moss']): void {
  const leaves: Area[] = [];
  const split = (a: Area, depth: number) => {
    const canH = a.w >= 18;
    const canV = a.h >= 16;
    if (depth > 6 || (!canH && !canV) || (depth > 2 && rng.chance(0.12))) {
      leaves.push(a);
      return;
    }
    const horizontal = canH && (!canV || a.w > a.h * 1.2 || (a.w >= a.h * 0.8 && rng.chance(0.5)));
    if (horizontal) {
      const cut = rng.int(Math.floor(a.w * 0.38), Math.ceil(a.w * 0.62));
      split({ x: a.x, y: a.y, w: cut, h: a.h }, depth + 1);
      split({ x: a.x + cut, y: a.y, w: a.w - cut, h: a.h }, depth + 1);
    } else {
      const cut = rng.int(Math.floor(a.h * 0.38), Math.ceil(a.h * 0.62));
      split({ x: a.x, y: a.y, w: a.w, h: cut }, depth + 1);
      split({ x: a.x, y: a.y + cut, w: a.w, h: a.h - cut }, depth + 1);
    }
  };
  split(area, 0);

  const rooms: Room[] = [];
  for (const leaf of leaves) {
    const w = rng.int(3, Math.max(3, Math.min(11, leaf.w - 3)));
    const h = rng.int(3, Math.max(3, Math.min(9, leaf.h - 3)));
    const x = leaf.x + rng.int(1, Math.max(1, leaf.w - w - 1));
    const y = leaf.y + rng.int(1, Math.max(1, leaf.h - h - 1));
    const room = { x, y, w, h };
    const theme = rng.pick(themes);
    L.carveRoom(room, theme);
    // Pillars in big halls.
    if (w >= 7 && h >= 5 && rng.chance(0.5)) {
      for (let py = y + 1; py < y + h - 1; py += 2) {
        for (let px = x + 1; px < x + w - 1; px += 3) if (rng.chance(0.8)) L.fill(px, py);
      }
    }
    rooms.push(room);
  }
  // Link rooms in partition order (neighbours in the tree are close in space), plus loops.
  const centre = (r: Room) => [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)] as const;
  const corridorTheme = themes[0];
  for (let i = 1; i < rooms.length; i++) {
    const [ax, ay] = centre(rooms[i - 1]);
    const [bx, by] = centre(rooms[i]);
    L.carveCorridor(ax, ay, bx, by, rng, corridorTheme);
  }
  for (let n = 0; n < Math.ceil(rooms.length / 4); n++) {
    const a = rng.pick(rooms);
    const near = rooms
      .filter((r) => r !== a)
      .sort((p, q) => Math.hypot(centre(p)[0] - centre(a)[0], centre(p)[1] - centre(a)[1]) - Math.hypot(centre(q)[0] - centre(a)[0], centre(q)[1] - centre(a)[1]))[1];
    if (near) L.carveCorridor(...centre(a), ...centre(near), rng, corridorTheme);
  }
}

// ---------------------------------------------------------------- caves (cellular automata)

export function genCaves(L: Layout, area: Area, rng: Rng, theme: Theme = 'cave'): void {
  const { x: ax, y: ay, w, h } = area;
  let grid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      grid[y * w + x] = edge || rng.chance(0.47) ? 1 : 0; // 1 = rock
    }
  }
  const rockAround = (g: Uint8Array, x: number, y: number, r: number) => {
    let n = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        n += nx < 0 || ny < 0 || nx >= w || ny >= h ? 1 : g[ny * w + nx];
      }
    }
    return n;
  };
  for (let step = 0; step < 5; step++) {
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const r1 = rockAround(grid, x, y, 1);
        // Classic 4-5 rule; early steps also break up big empty spaces.
        next[y * w + x] = r1 >= 5 || (step < 3 && rockAround(grid, x, y, 2) <= 2) ? 1 : 0;
      }
    }
    grid = next;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!grid[y * w + x]) L.carve(ax + x, ay + y, theme);
}

// ---------------------------------------------------------------- catacombs (maze)

/** A braided maze (few dead ends) with small ossuary chambers. */
export function genCatacombs(L: Layout, area: Area, rng: Rng, theme: Theme = 'crypt'): void {
  const cw = Math.floor((area.w - 1) / 2);
  const ch = Math.floor((area.h - 1) / 2);
  const cellX = (cx: number) => area.x + 1 + cx * 2;
  const cellY = (cy: number) => area.y + 1 + cy * 2;
  const visited = new Uint8Array(cw * ch);
  const stack: [number, number][] = [[rng.int(0, cw - 1), rng.int(0, ch - 1)]];
  visited[stack[0][1] * cw + stack[0][0]] = 1;
  L.carve(cellX(stack[0][0]), cellY(stack[0][1]), theme, true);
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const dirs = rng.shuffle([
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]).filter(([dx, dy]) => {
      const nx = cx + dx;
      const ny = cy + dy;
      return nx >= 0 && ny >= 0 && nx < cw && ny < ch && !visited[ny * cw + nx];
    });
    if (!dirs.length) {
      stack.pop();
      continue;
    }
    const [dx, dy] = dirs[0];
    const nx = cx + dx;
    const ny = cy + dy;
    visited[ny * cw + nx] = 1;
    L.carve(cellX(cx) + dx, cellY(cy) + dy, theme, true);
    L.carve(cellX(nx), cellY(ny), theme, true);
    stack.push([nx, ny]);
  }
  // Braid: open most dead ends into a neighbouring passage.
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      const x = cellX(cx);
      const y = cellY(cy);
      if (L.openNeighbours(x, y) !== 1 || !rng.chance(0.7)) continue;
      const opts = rng.shuffle([
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]).filter(([dx, dy]) => !L.isOpen(x + dx, y + dy) && L.isOpen(x + dx * 2, y + dy * 2));
      if (opts.length) L.carve(x + opts[0][0], y + opts[0][1], theme, true);
    }
  }
  // Ossuaries.
  for (let n = 0; n < Math.floor((cw * ch) / 40); n++) {
    const w = rng.pick([3, 5]);
    const h = rng.pick([3, 5]);
    const x = cellX(rng.int(0, Math.max(0, cw - (w + 1) / 2)));
    const y = cellY(rng.int(0, Math.max(0, ch - (h + 1) / 2)));
    if (x + w >= area.x + area.w - 1 || y + h >= area.y + area.h - 1) continue;
    L.carveRoom({ x, y, w, h }, rng.chance(0.3) ? 'moss' : theme);
  }
}

// ---------------------------------------------------------------- mine (tunnels)

/** Miners dig straight tunnels with turns and side branches; now and then a wider chamber. */
export function genMine(L: Layout, area: Area, rng: Rng, theme: Theme = 'mine'): void {
  const target = area.w * area.h * 0.24;
  let dug = 0;
  const inArea = (x: number, y: number) => x > area.x && y > area.y && x < area.x + area.w - 1 && y < area.y + area.h - 1;
  const dig = (x: number, y: number, t: Theme = theme) => {
    if (!inArea(x, y)) return false;
    if (!L.isOpen(x, y)) dug++;
    L.carve(x, y, t, true);
    return true;
  };
  type Miner = { x: number; y: number; dx: number; dy: number; left: number };
  const cx = area.x + Math.floor(area.w / 2);
  const cy = area.y + Math.floor(area.h / 2);
  const miners: Miner[] = [
    { x: cx, y: cy, dx: 1, dy: 0, left: 6 },
    { x: cx, y: cy, dx: -1, dy: 0, left: 6 },
  ];
  for (let steps = 0; steps < 20000 && dug < target && miners.length; steps++) {
    const m = miners[steps % miners.length];
    if (m.left <= 0) {
      // Turn left/right (rarely straight on), maybe spawn a branch.
      const turnLeft = rng.chance(0.5);
      [m.dx, m.dy] = turnLeft ? [m.dy, -m.dx] : [-m.dy, m.dx];
      m.left = rng.int(4, 11);
      if (rng.chance(0.25) && miners.length < 8) miners.push({ x: m.x, y: m.y, dx: -m.dx, dy: -m.dy, left: rng.int(4, 9) });
      if (rng.chance(0.12)) {
        const w = rng.int(3, 5);
        const h = rng.int(3, 4);
        const room = { x: m.x - 1, y: m.y - 1, w, h };
        if (inArea(room.x, room.y) && inArea(room.x + w - 1, room.y + h - 1)) {
          L.carveRoom(room, rng.chance(0.4) ? 'cave' : theme);
          dug += w * h;
        }
      }
    }
    const nx = m.x + m.dx;
    const ny = m.y + m.dy;
    if (!inArea(nx, ny)) {
      m.left = 0;
      [m.dx, m.dy] = [-m.dx, -m.dy];
      continue;
    }
    m.x = nx;
    m.y = ny;
    dig(nx, ny);
    m.left--;
  }
}

// ---------------------------------------------------------------- mixed (zones)

/** A huge map split into four zones, each built by a different generator, then stitched together. */
export function genMixed(L: Layout, rng: Rng): void {
  const midX = Math.floor(L.w / 2) + rng.int(-4, 4);
  const midY = Math.floor(L.h / 2) + rng.int(-3, 3);
  const zones: Area[] = [
    { x: 0, y: 0, w: midX, h: midY },
    { x: midX, y: 0, w: L.w - midX, h: midY },
    { x: 0, y: midY, w: midX, h: L.h - midY },
    { x: midX, y: midY, w: L.w - midX, h: L.h - midY },
  ];
  const kinds = rng.shuffle<GenKind>(['rooms', 'caves', 'catacombs', 'mine']);
  zones.forEach((z, i) => {
    const kind = kinds[i];
    if (kind === 'rooms') genRooms(L, z, rng, rng.chance(0.3) ? ['cursed', 'crypt'] : ['brick', 'moss', 'crypt']);
    else if (kind === 'caves') genCaves(L, z, rng, 'cave');
    else if (kind === 'catacombs') genCatacombs(L, z, rng, rng.chance(0.25) ? 'cursed' : 'crypt');
    else genMine(L, z, rng, 'mine');
  });
}
