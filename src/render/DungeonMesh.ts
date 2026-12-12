import {
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { DIRS, type Dir, dirDx, dirDy, hash2, turn } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { Dungeon } from '../world/Dungeon';
import type { TextureId } from '../world/tiles';
import { AO, capTiles, type EnvKit, type EnvKind, envMaterial, floorFamily, type WallFamily, wallFamily } from './envKit';

export const WALL_HEIGHT = 2;

/** Modules whose centre is farther than this (metres) from the camera are not drawn (fog). */
const DRAW_DISTANCE = 23;
/** Always draw modules this close, whatever the view direction. */
const NEAR_ALL = 3.5;
/** Draw modules within this cosine of the view direction (the screen is at most ~52° each side). */
const CONE_COS = -0.2;
/** Re-pick visible modules after the eye moves this far (m) or turns this much (rad). */
const REFRESH_MOVE = 0.5;
const REFRESH_TURN = 0.3;

/** Caps (tile slabs, local y -0.11..0.035) sit on the walls: 2.0..2.145 m. */
const CAP_Y = WALL_HEIGHT + 0.11;
/** Rock tops are in the dark: much dimmer than the floors. */
const CAP_TINT = 0.4;

export interface DungeonMesh {
  group: Group;
  /**
   * Show only what is near and in front of the camera, given its position on the floor plan and
   * its heading (call each frame; cheap when still).
   */
  cull(eyeX: number, eyeZ: number, yaw: number): void;
  /** Debug: draw every module (until the next cull). */
  showAll(): void;
  dispose(): void;
}

/** Solid for shading and corner columns: walls, and secret walls (so they look like the rest). */
export function shadeSolid(d: Dungeon, x: number, y: number): boolean {
  return d.isSolid(x, y) || d.cell(x, y).secret !== null;
}

/**
 * Ambient occlusion bits for the wall panel on side `side` of open cell (ox, oy): a corner on
 * the left or right where the walls beside it meet.
 */
export function wallAoMask(d: Dungeon, ox: number, oy: number, side: Dir): number {
  const solid = (s: Dir) => shadeSolid(d, ox + dirDx(s), oy + dirDy(s));
  return (solid(turn(side, -1)) ? AO.left : 0) | (solid(turn(side, 1)) ? AO.right : 0);
}

/** Variant (0..2) and brightness of the panel on face `side` of wall cell (wx, wy). */
export function wallLook(wx: number, wy: number, side: Dir): { variant: number; tint: number } {
  return {
    variant: Math.floor(hash2(wx * 4 + side, wy, 5) * 3),
    tint: 0.9 + hash2(wx * 4 + side, wy, 6) * 0.14,
  };
}

/** Matrix of a wall panel standing on the face of an open cell, front towards the cell. */
export function wallMatrix(ox: number, oy: number, side: Dir, out = new Matrix4()): Matrix4 {
  const dx = dirDx(side);
  const dy = dirDy(side);
  const pos = new Vector3((ox + 0.5 + dx / 2) * CELL, 0, (oy + 0.5 + dy / 2) * CELL);
  // Front (+Z) along the normal into the open cell (-dx, -dy).
  const q = new Quaternion().setFromEuler(new Euler(0, Math.atan2(-dx, -dy), 0));
  return out.compose(pos, q, new Vector3(1, 1, 1));
}

/**
 * A copy of a kit module's geometry with room for per-instance ambient occlusion bits (`aoMask`)
 * and cutaway anchors (`cutAnchor`: centre of the solid cell the module belongs to, xz).
 */
export function instancedGeometry(base: BufferGeometry, capacity: number): BufferGeometry {
  const g = base.clone();
  const mask = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  mask.setUsage(DynamicDrawUsage);
  g.setAttribute('aoMask', mask);
  const anchor = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  anchor.setUsage(DynamicDrawUsage);
  g.setAttribute('cutAnchor', anchor);
  return g;
}

/** Centre of grid cell (x, y) on the floor plan, metres. */
export function cellMid(x: number, y: number): [number, number] {
  return [(x + 0.5) * CELL, (y + 0.5) * CELL];
}

/** Instances of one module, of which only the visible ones are uploaded each refresh. */
export class ModuleBatch {
  private readonly matrices: number[] = [];
  private readonly tints: number[] = [];
  private readonly masks: number[] = [];
  private readonly centres: number[] = [];
  private readonly anchors: number[] = [];
  mesh: InstancedMesh | null = null;

  constructor(
    private readonly geometry: BufferGeometry,
    private readonly material: Material,
  ) {}

  /** One instance: its matrix, tint, AO bits, centre (for culling) and cutaway anchor. */
  add(m: Matrix4, tint: number | Color, mask: number, cx: number, cz: number, anchor: readonly [number, number]): void {
    this.matrices.push(...m.elements);
    if (typeof tint === 'number') this.tints.push(tint, tint, tint);
    else this.tints.push(tint.r, tint.g, tint.b);
    this.masks.push(mask);
    this.centres.push(cx, cz);
    this.anchors.push(anchor[0], anchor[1]);
  }

  build(): InstancedMesh {
    const n = this.masks.length;
    const mesh = new InstancedMesh(instancedGeometry(this.geometry, n), this.material, n);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
    mesh.instanceColor.setUsage(DynamicDrawUsage);
    // Instances are picked by hand; the bounding sphere would describe all of them.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.count = 0;
    this.mesh = mesh;
    return mesh;
  }

  show(ex: number, ez: number, fx: number, fz: number, all = false): void {
    const mesh = this.mesh!;
    const mat = mesh.instanceMatrix.array as Float32Array;
    const col = mesh.instanceColor!.array as Float32Array;
    const maskAttr = mesh.geometry.getAttribute('aoMask') as InstancedBufferAttribute;
    const mask = maskAttr.array as Float32Array;
    const anchorAttr = mesh.geometry.getAttribute('cutAnchor') as InstancedBufferAttribute;
    const anchor = anchorAttr.array as Float32Array;
    let k = 0;
    for (let i = 0; i < this.masks.length; i++) {
      const dx = this.centres[i * 2] - ex;
      const dz = this.centres[i * 2 + 1] - ez;
      const d2 = dx * dx + dz * dz;
      if (!all && d2 > DRAW_DISTANCE * DRAW_DISTANCE) continue;
      if (!all && d2 > NEAR_ALL * NEAR_ALL && dx * fx + dz * fz < CONE_COS * Math.sqrt(d2)) continue;
      for (let e = 0; e < 16; e++) mat[k * 16 + e] = this.matrices[i * 16 + e];
      for (let c = 0; c < 3; c++) col[k * 3 + c] = this.tints[i * 3 + c];
      mask[k] = this.masks[i];
      anchor[k * 2] = this.anchors[i * 2];
      anchor[k * 2 + 1] = this.anchors[i * 2 + 1];
      k++;
    }
    mesh.count = k;
    mesh.visible = k > 0;
    for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor!, 3], [maskAttr, 1], [anchorAttr, 2]] as const) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(1, k * size));
      attr.needsUpdate = true;
    }
  }
}

const NO_SCALE = new Vector3(1, 1, 1);
const UP = new Vector3(0, 1, 0);
const FLIP = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);

/** Matrix of the cap on solid cell (x, y): a random variant turn, stone slabs turned over. */
export function capMatrix(x: number, y: number, flipped: boolean, out = new Matrix4()): Matrix4 {
  const q = new Quaternion().setFromAxisAngle(UP, Math.floor(hash2(x, y, 11) * 4) * (Math.PI / 2));
  if (flipped) q.multiply(FLIP);
  const [cx, cz] = cellMid(x, y);
  return out.compose(new Vector3(cx, CAP_Y, cz), q, NO_SCALE);
}

/** Cap variant (0..2) and tint for solid cell (x, y). */
export function capLook(x: number, y: number): { variant: number; tint: number } {
  return { variant: Math.floor(hash2(x, y, 12) * 3), tint: CAP_TINT * (0.9 + hash2(x, y, 13) * 0.2) };
}

/**
 * Build a level from the modular voxel kit: a wall panel on every face between an open and a
 * solid cell, a floor tile per open cell, a cap on every solid cell (the camera looks down from
 * above: there are no ceilings), a stone column on every outer corner.
 * `holes` are cells without a floor (stairwells).
 */
export function buildDungeonMesh(dungeon: Dungeon, kit: EnvKit, holes: ReadonlySet<string> = new Set()): DungeonMesh {
  // One batch per module and kind: caps reuse floor tiles in caves, mines and cursed halls, and
  // must keep the cap material (it sinks behind the party, a floor never does).
  const batches = new Map<EnvKind, Map<BufferGeometry, ModuleBatch>>();
  const batch = (geo: BufferGeometry, kind: EnvKind) => {
    let byGeo = batches.get(kind);
    if (!byGeo) batches.set(kind, (byGeo = new Map()));
    let b = byGeo.get(geo);
    if (!b) byGeo.set(geo, (b = new ModuleBatch(geo, envMaterial(kit, kind))));
    return b;
  };
  const m = new Matrix4();
  const q = new Quaternion();
  const solidAt = (x: number, y: number) => shadeSolid(dungeon, x, y);
  const none = [0, 0] as const;

  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      const cell = dungeon.cell(x, y);
      if (cell.wall || !cell.floor || !cell.ceil) continue;
      const cx = (x + 0.5) * CELL;
      const cz = (y + 0.5) * CELL;
      const s = (dx: number, dy: number) => solidAt(x + dx, y + dy);
      const [sN, sE, sS, sW] = [s(0, -1), s(1, 0), s(0, 1), s(-1, 0)];
      const groundMask =
        (sN ? AO.N : 0) | (sE ? AO.E : 0) | (sS ? AO.S : 0) | (sW ? AO.W : 0) |
        (!sN && !sW && s(-1, -1) ? AO.NW : 0) | (!sN && !sE && s(1, -1) ? AO.NE : 0) |
        (!sS && !sW && s(-1, 1) ? AO.SW : 0) | (!sS && !sE && s(1, 1) ? AO.SE : 0);

      // Floor: a random variant and quarter turn per cell.
      if (!holes.has(`${x},${y}`)) {
        const variant = Math.floor(hash2(x, y, 1) * 3);
        q.setFromAxisAngle(UP, Math.floor(hash2(x, y, 2) * 4) * (Math.PI / 2));
        m.compose(new Vector3(cx, 0, cz), q, NO_SCALE);
        batch(kit.floors[floorFamily(cell)][variant], 'floor').add(m, 0.92 + hash2(x, y, 3) * 0.12, groundMask, cx, cz, none);
      }

      // Walls: a panel on each face towards a solid cell (secret cells are open here: their
      // fake wall is an entity, and the walls inside them show once it sinks).
      for (const side of DIRS) {
        const wx = x + dirDx(side);
        const wy = y + dirDy(side);
        if (!dungeon.isSolid(wx, wy)) continue;
        const { variant, tint } = wallLook(wx, wy, side);
        wallMatrix(x, y, side, m);
        const geo = kit.walls[wallFamily(dungeon.cell(wx, wy).wall!)][variant];
        batch(geo, 'wall').add(m, tint, wallAoMask(dungeon, x, y, side), cx + dirDx(side), cz + dirDy(side), cellMid(wx, wy));
      }
    }
  }

  // Columns on outer corners: grid points where exactly one of the four cells is solid. They
  // cover the seam where two panels meet at a right angle.
  for (let vy = 0; vy <= dungeon.height; vy++) {
    for (let vx = 0; vx <= dungeon.width; vx++) {
      const around = [[vx - 1, vy - 1], [vx, vy - 1], [vx - 1, vy], [vx, vy]];
      let solids = 0;
      let floors = 0;
      let wall: TextureId = 'brick';
      let anchor: [number, number] = [0, 0];
      for (const [cx, cy] of around) {
        if (solidAt(cx, cy)) {
          solids++;
          const c = dungeon.cell(cx, cy);
          wall = c.wall ?? c.secret ?? wall;
          anchor = cellMid(cx, cy);
        } else if (dungeon.cell(cx, cy).floor) floors++;
      }
      if (solids !== 1 || floors !== 3) continue;
      m.compose(new Vector3(vx * CELL, 0, vy * CELL), q.identity(), NO_SCALE);
      batch(kit.corner, 'wall').add(m, columnTint(wall, 0.92 + hash2(vx, vy, 9) * 0.1), 0, vx * CELL, vy * CELL, anchor);
    }
  }

  // Caps on solid cells (secret cells get theirs from the secret wall, which sinks with it).
  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      const wall = dungeon.cell(x, y).wall;
      if (!wall) continue;
      const { tiles, flipped } = capTiles(kit, wall);
      const { variant, tint } = capLook(x, y);
      const mid = cellMid(x, y);
      batch(tiles[variant], 'cap').add(capMatrix(x, y, flipped, m), tint, 0, mid[0], mid[1], mid);
    }
  }

  return batchMesh('dungeon', [...batches.values()].flatMap((byGeo) => [...byGeo.values()]));
}

/**
 * A group of instanced batches that shows only what is near and in front of the camera (see
 * DungeonMesh.cull). Disposing frees the batches' instanced copies, not the source geometry.
 */
export function batchMesh(name: string, live: readonly ModuleBatch[]): DungeonMesh {
  const group = new Group();
  group.name = name;
  for (const b of live) group.add(b.build());

  let last: { x: number; z: number; yaw: number } | null = null;
  return {
    group,
    cull(ex: number, ez: number, yaw: number) {
      if (last && Math.hypot(ex - last.x, ez - last.z) < REFRESH_MOVE && Math.abs(Math.atan2(Math.sin(yaw - last.yaw), Math.cos(yaw - last.yaw))) < REFRESH_TURN) return;
      last = { x: ex, z: ez, yaw };
      // The camera looks down -Z at yaw 0.
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      for (const b of live) b.show(ex, ez, fx, fz);
    },
    showAll() {
      last = null;
      for (const b of live) b.show(0, 0, 0, 0, true);
    },
    dispose() {
      for (const b of live) {
        b.mesh!.geometry.dispose();
        b.mesh!.dispose();
      }
    },
  };
}

/** Grey tint as a colour, for single instanced meshes outside the level batches. */
export function tintColor(t: number): Color {
  return new Color(t, t, t);
}

/** The kit has one (stone) column: tint it towards the wall it stands in. */
const COLUMN_TINT: Record<WallFamily, [number, number, number]> = {
  Brick: [1, 1, 1],
  MossBrick: [0.92, 0.97, 0.82],
  Skulls: [0.88, 0.84, 0.76],
  Cave: [0.55, 0.6, 0.7],
  Mine: [0.74, 0.6, 0.47],
  Cursed: [0.58, 0.48, 0.64],
};

export function columnTint(wall: TextureId, brightness: number): Color {
  const [r, g, b] = COLUMN_TINT[wallFamily(wall)];
  return new Color(r * brightness, g * brightness, b * brightness);
}
