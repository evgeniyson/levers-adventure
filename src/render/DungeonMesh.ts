import {
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Uint32BufferAttribute,
  Vector2,
  Vector3,
} from 'three';
import { DIRS, type Dir, dirDx, dirDy, hash2, turn } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { Dungeon } from '../world/Dungeon';
import type { TextureId } from '../world/tiles';
import type { TextureSet } from './assets';
import { AO, ceilingKind, type EnvKit, envMaterial, floorFamily, type WallFamily, wallFamily } from './envKit';

export const WALL_HEIGHT = 2;

/** Modules whose centre is farther than this (metres) are not drawn: the fog is opaque by 20 m. */
const DRAW_DISTANCE = 22.5;
/** Always draw modules this close, whatever the view direction. */
const NEAR_ALL = 3.5;
/** Draw modules within this cosine of the view direction (the screen is at most ~52° each side). */
const CONE_COS = -0.2;
/** Re-pick visible modules after the eye moves this far (m) or turns this much (rad). */
const REFRESH_MOVE = 0.5;
const REFRESH_TURN = 0.3;

/** Flat fallback surfaces (ceilings without a module) are grouped in chunks of cells. */
const CHUNK = 12;
/** Non-uniform subdivision: dense near edges where ambient occlusion changes fastest. */
const STEPS = [0, 0.09, 0.5, 0.91, 1];

export interface DungeonMesh {
  group: Group;
  /** Show only what is near and in front of the eye (call each frame; cheap when still). */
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

/** A copy of a kit module's geometry with room for per-instance ambient occlusion bits. */
export function instancedGeometry(base: BufferGeometry, capacity: number): BufferGeometry {
  const g = base.clone();
  const mask = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  mask.setUsage(DynamicDrawUsage);
  g.setAttribute('aoMask', mask);
  return g;
}

/** Instances of one module, of which only the visible ones are uploaded each refresh. */
class ModuleBatch {
  private readonly matrices: number[] = [];
  private readonly tints: number[] = [];
  private readonly masks: number[] = [];
  private readonly centres: number[] = [];
  mesh: InstancedMesh | null = null;

  constructor(
    private readonly geometry: BufferGeometry,
    private readonly material: Material,
  ) {}

  add(m: Matrix4, tint: number | Color, mask: number, cx: number, cz: number): void {
    this.matrices.push(...m.elements);
    if (typeof tint === 'number') this.tints.push(tint, tint, tint);
    else this.tints.push(tint.r, tint.g, tint.b);
    this.masks.push(mask);
    this.centres.push(cx, cz);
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
      k++;
    }
    mesh.count = k;
    mesh.visible = k > 0;
    for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor!, 3], [maskAttr, 1]] as const) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(1, k * size));
      attr.needsUpdate = true;
    }
  }
}

type V3 = [number, number, number];

/** Flat textured rectangles with baked occlusion (for ceilings the kit has no module for). */
class SurfaceBuilder {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /** Subdivided rectangle o + s*U + t*V (s,t in 0..1); front face = U x V. */
  patch(o: V3, U: V3, V: V3, n: V3, uvOf: (s: number, t: number) => [number, number], shade: (s: number, t: number) => number): void {
    const base = this.pos.length / 3;
    const N = STEPS.length;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const s = STEPS[i];
        const t = STEPS[j];
        this.pos.push(o[0] + U[0] * s + V[0] * t, o[1] + U[1] * s + V[1] * t, o[2] + U[2] * s + V[2] * t);
        this.nrm.push(n[0], n[1], n[2]);
        this.uv.push(...uvOf(s, t));
        const c = shade(s, t);
        this.col.push(c, c, c);
      }
    }
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        const a = base + j * N + i;
        this.idx.push(a, a + 1, a + N + 1, a, a + N + 1, a + N);
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setIndex(new Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

function occl(dist: number, strength: number, radius = 0.32): number {
  return 1 - strength * Math.exp(-dist / radius);
}

const NO_SCALE = new Vector3(1, 1, 1);
const UP = new Vector3(0, 1, 0);

/**
 * Build a level from the modular voxel kit: a wall panel on every face between an open and a
 * solid cell, a floor and a ceiling tile per open cell, a stone column on every outer corner.
 * `holes` are cells without a floor (stairwells).
 */
export function buildDungeonMesh(dungeon: Dungeon, kit: EnvKit, textures: TextureSet, holes: ReadonlySet<string> = new Set()): DungeonMesh {
  const batches = new Map<BufferGeometry, ModuleBatch>();
  const batch = (geo: BufferGeometry, kind: 'wall' | 'floor' | 'ceil') => {
    let b = batches.get(geo);
    if (!b) batches.set(geo, (b = new ModuleBatch(geo, envMaterial(kit, kind))));
    return b;
  };
  const fallback = new Map<string, { cx: number; cy: number; tex: TextureId; b: SurfaceBuilder }>();
  const m = new Matrix4();
  const q = new Quaternion();
  const flip = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);
  const H = WALL_HEIGHT;
  const solidAt = (x: number, y: number) => shadeSolid(dungeon, x, y);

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
        batch(kit.floors[floorFamily(cell)][variant], 'floor').add(m, 0.92 + hash2(x, y, 3) * 0.12, groundMask, cx, cz);
      }

      // Ceiling: stone slabs, or a floor tile upside down; mine beams stay flat textures.
      const ceil = ceilingKind(cell);
      if (ceil) {
        const variant = Math.floor(hash2(x, y, 7) * 3);
        q.setFromAxisAngle(UP, Math.floor(hash2(x, y, 8) * 4) * (Math.PI / 2));
        if (ceil.flipped) q.multiply(flip);
        m.compose(new Vector3(cx, H, cz), q, NO_SCALE);
        const geo = ceil.family === 'Stone' ? kit.ceilings[variant] : kit.floors[ceil.family][variant];
        batch(geo, 'ceil').add(m, 0.92 + hash2(x, y, 4) * 0.12, groundMask, cx, cz);
      } else {
        const ck = Math.floor(x / CHUNK);
        const cy = Math.floor(y / CHUNK);
        const key = `${ck},${cy},${cell.ceil}`;
        let e = fallback.get(key);
        if (!e) fallback.set(key, (e = { cx: ck, cy, tex: cell.ceil, b: new SurfaceBuilder() }));
        const flipU = hash2(x, y, 1) < 0.5;
        const flipV = hash2(x, y, 2) < 0.5;
        const tint = 0.9 + hash2(x, y, 4) * 0.14;
        const ao = (u: number, v: number) => {
          const k = 0.8;
          let a = 1;
          if (sN) a *= occl(v * CELL, 0.5 * k);
          if (sS) a *= occl((1 - v) * CELL, 0.5 * k);
          if (sW) a *= occl(u * CELL, 0.5 * k);
          if (sE) a *= occl((1 - u) * CELL, 0.5 * k);
          if (groundMask & AO.NW) a *= occl(Math.hypot(u, v) * CELL, 0.35 * k);
          if (groundMask & AO.NE) a *= occl(Math.hypot(1 - u, v) * CELL, 0.35 * k);
          if (groundMask & AO.SW) a *= occl(Math.hypot(u, 1 - v) * CELL, 0.35 * k);
          if (groundMask & AO.SE) a *= occl(Math.hypot(1 - u, 1 - v) * CELL, 0.35 * k);
          return a * tint;
        };
        // U along +x, V along +z so that U x V = -Y.
        e.b.patch([x * CELL, H, y * CELL], [CELL, 0, 0], [0, 0, CELL], [0, -1, 0], (u, v) => [flipU ? 1 - u : u, flipV ? v : 1 - v], ao);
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
        batch(geo, 'wall').add(m, tint, wallAoMask(dungeon, x, y, side), cx + dirDx(side), cz + dirDy(side));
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
      for (const [cx, cy] of around) {
        if (solidAt(cx, cy)) {
          solids++;
          const c = dungeon.cell(cx, cy);
          wall = c.wall ?? c.secret ?? wall;
        } else if (dungeon.cell(cx, cy).floor) floors++;
      }
      if (solids !== 1 || floors !== 3) continue;
      m.compose(new Vector3(vx * CELL, 0, vy * CELL), q.identity(), NO_SCALE);
      batch(kit.corner, 'wall').add(m, columnTint(wall, 0.92 + hash2(vx, vy, 9) * 0.1), 0, vx * CELL, vy * CELL);
    }
  }

  const group = new Group();
  group.name = 'dungeon';
  const live = [...batches.values()];
  for (const b of live) group.add(b.build());

  const flatMaterials = new Map<TextureId, MeshLambertMaterial>();
  const chunks: Mesh[] = [];
  for (const { cx, cy, tex, b } of fallback.values()) {
    let mat = flatMaterials.get(tex);
    if (!mat) {
      const t = textures.get(tex)!;
      mat = new MeshLambertMaterial({ map: t.map, normalMap: t.normal, normalScale: new Vector2(1, 1), vertexColors: true });
      flatMaterials.set(tex, mat);
    }
    const mesh = new Mesh(b.build(), mat);
    mesh.name = `ceiling:${tex}:${cx},${cy}`;
    mesh.matrixAutoUpdate = false;
    mesh.userData.bounds = [cx * CHUNK * CELL, cy * CHUNK * CELL, (cx + 1) * CHUNK * CELL, (cy + 1) * CHUNK * CELL];
    chunks.push(mesh);
    group.add(mesh);
  }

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
      for (const c of chunks) {
        const [x0, z0, x1, z1] = c.userData.bounds as number[];
        const dx = Math.max(x0 - ex, 0, ex - x1);
        const dz = Math.max(z0 - ez, 0, ez - z1);
        c.visible = dx * dx + dz * dz < DRAW_DISTANCE * DRAW_DISTANCE;
      }
    },
    showAll() {
      last = null;
      for (const b of live) b.show(0, 0, 0, 0, true);
      for (const c of chunks) c.visible = true;
    },
    dispose() {
      for (const b of live) {
        b.mesh!.geometry.dispose();
        b.mesh!.dispose();
      }
      for (const c of chunks) c.geometry.dispose();
      for (const mat of flatMaterials.values()) mat.dispose();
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
