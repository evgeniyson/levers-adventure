import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  Uint32BufferAttribute,
  Vector2,
} from 'three';
import { DIRS, type Dir, dirDx, dirDy, hash2, turn } from '../core/grid';
import { CELL } from '../game/PartyMover';
import type { Dungeon } from '../world/Dungeon';
import type { TextureId } from '../world/tiles';
import type { TextureSet } from './assets';

export const WALL_HEIGHT = 2;

/** Non-uniform subdivision: dense near edges where ambient occlusion changes fastest. */
const STEPS = [0, 0.07, 0.2, 0.5, 0.8, 0.93, 1];

type V3 = [number, number, number];

class SurfaceBuilder {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /**
   * Emit a subdivided rectangle origin + s*U + t*V (s,t in [0,1]). Front face = U x V.
   * `shade(s, t)` returns the vertex brightness (ambient occlusion * tint).
   */
  patch(
    o: V3,
    U: V3,
    V: V3,
    n: V3,
    uvOf: (s: number, t: number) => [number, number],
    shade: (s: number, t: number) => number,
  ): void {
    const base = this.pos.length / 3;
    const N = STEPS.length;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const s = STEPS[i];
        const t = STEPS[j];
        this.pos.push(o[0] + U[0] * s + V[0] * t, o[1] + U[1] * s + V[1] * t, o[2] + U[2] * s + V[2] * t);
        this.nrm.push(n[0], n[1], n[2]);
        const [u, v] = uvOf(s, t);
        this.uv.push(u, v);
        const c = shade(s, t);
        this.col.push(c, c, c);
      }
    }
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        const a = base + j * N + i;
        const b = a + 1;
        const c = a + N + 1;
        const d = a + N;
        this.idx.push(a, b, c, a, c, d);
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

/** Darkening factor for a surface point at `dist` metres from an occluding edge. */
function occl(dist: number, strength: number, radius = 0.32): number {
  return 1 - strength * Math.exp(-dist / radius);
}

/**
 * Wall face geometry per side. Seen from inside the open cell: origin is the bottom-left
 * corner, U runs to the right along the wall, V goes up. Normal points into the cell.
 */
function wallFrame(x: number, y: number, side: Dir): { o: V3; U: V3; n: V3 } {
  const x0 = x * CELL;
  const x1 = x0 + CELL;
  const z0 = y * CELL;
  const z1 = z0 + CELL;
  switch (side) {
    case 0: // N
      return { o: [x0, 0, z0], U: [CELL, 0, 0], n: [0, 0, 1] };
    case 2: // S
      return { o: [x1, 0, z1], U: [-CELL, 0, 0], n: [0, 0, -1] };
    case 1: // E
      return { o: [x1, 0, z0], U: [0, 0, CELL], n: [-1, 0, 0] };
    default: // W
      return { o: [x0, 0, z1], U: [0, 0, -CELL], n: [1, 0, 0] };
  }
}

/** Build merged meshes (one per texture) for floors, ceilings and walls of a level. */
export function buildDungeonMesh(dungeon: Dungeon, textures: TextureSet): Group {
  const builders = new Map<TextureId, SurfaceBuilder>();
  const get = (t: TextureId) => {
    let b = builders.get(t);
    if (!b) builders.set(t, (b = new SurfaceBuilder()));
    return b;
  };
  const H = WALL_HEIGHT;

  for (let y = 0; y < dungeon.height; y++) {
    for (let x = 0; x < dungeon.width; x++) {
      const cell = dungeon.cell(x, y);
      if (cell.wall || !cell.floor || !cell.ceil) continue;

      const solid = (d: Dir) => dungeon.isSolid(x + dirDx(d), y + dirDy(d));
      const solidN = solid(0);
      const solidE = solid(1);
      const solidS = solid(2);
      const solidW = solid(3);
      const diag = (dx: number, dy: number) => dungeon.isSolid(x + dx, y + dy);
      // Convex corners: diagonal wall with both orthogonal neighbours open.
      const cNW = !solidN && !solidW && diag(-1, -1);
      const cNE = !solidN && !solidE && diag(1, -1);
      const cSW = !solidS && !solidW && diag(-1, 1);
      const cSE = !solidS && !solidE && diag(1, 1);

      // s = local x (0 west .. 1 east), t = local z (0 north .. 1 south)
      const groundAO = (s: number, t: number, k: number) => {
        let a = 1;
        if (solidN) a *= occl(t * CELL, 0.5 * k);
        if (solidS) a *= occl((1 - t) * CELL, 0.5 * k);
        if (solidW) a *= occl(s * CELL, 0.5 * k);
        if (solidE) a *= occl((1 - s) * CELL, 0.5 * k);
        if (cNW) a *= occl(Math.hypot(s, t) * CELL, 0.35 * k);
        if (cNE) a *= occl(Math.hypot(1 - s, t) * CELL, 0.35 * k);
        if (cSW) a *= occl(Math.hypot(s, 1 - t) * CELL, 0.35 * k);
        if (cSE) a *= occl(Math.hypot(1 - s, 1 - t) * CELL, 0.35 * k);
        return a;
      };

      const x0 = x * CELL;
      const z0 = y * CELL;
      const flipU = hash2(x, y, 1) < 0.5;
      const flipV = hash2(x, y, 2) < 0.5;
      const tintF = 0.9 + hash2(x, y, 3) * 0.14;
      const tintC = 0.9 + hash2(x, y, 4) * 0.14;

      // Floor: U along +z, V along +x so that U x V = +Y.
      get(cell.floor).patch(
        [x0, 0, z0],
        [0, 0, CELL],
        [CELL, 0, 0],
        [0, 1, 0],
        (s, t) => [flipU ? 1 - t : t, flipV ? s : 1 - s],
        (s, t) => groundAO(t, s, 1) * tintF,
      );
      // Ceiling: U along +x, V along +z so that U x V = -Y.
      get(cell.ceil).patch(
        [x0, H, z0],
        [CELL, 0, 0],
        [0, 0, CELL],
        [0, -1, 0],
        (s, t) => [flipU ? 1 - s : s, flipV ? t : 1 - t],
        (s, t) => groundAO(s, t, 0.8) * tintC,
      );

      for (const side of DIRS) {
        if (!solid(side)) continue;
        const nx = x + dirDx(side);
        const ny = y + dirDy(side);
        const wallTex = dungeon.cell(nx, ny).wall!;
        const { o, U, n } = wallFrame(x, y, side);
        const leftCorner = solid(turn(side, -1));
        const rightCorner = solid(turn(side, 1));
        const flip = hash2(nx * 4 + side, ny, 5) < 0.5;
        const tint = 0.88 + hash2(nx * 4 + side, ny, 6) * 0.16;
        get(wallTex).patch(
          o,
          U,
          [0, H, 0],
          n,
          (s, t) => [flip ? 1 - s : s, t],
          (s, t) => {
            let a = occl(t * H, 0.55) * occl((1 - t) * H, 0.4);
            if (leftCorner) a *= occl(s * CELL, 0.45);
            if (rightCorner) a *= occl((1 - s) * CELL, 0.45);
            return a * tint;
          },
        );
      }
    }
  }

  const group = new Group();
  group.name = 'dungeon';
  for (const [tex, b] of builders) {
    const t = textures.get(tex)!;
    const mat = new MeshLambertMaterial({
      map: t.map,
      normalMap: t.normal,
      normalScale: new Vector2(1, 1),
      vertexColors: true,
    });
    const mesh = new Mesh(b.build(), mat);
    mesh.name = `surface:${tex}`;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}
