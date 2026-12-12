import { BoxGeometry, type BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshLambertMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/grid';

/** Shared palette for procedural props (sRGB hex). */
export const C = {
  wood: 0x6e4627,
  woodDark: 0x4c2f19,
  iron: 0x45454c,
  ironDark: 0x2a2a30,
  stone: 0x6a665e,
  stoneDark: 0x3e3b37,
  gold: 0xb48c3c,
  red: 0x8a2216,
  void: 0x0d0907,
} as const;

/** One box of a prop: size, position, colour, optional rotation about X/Y/Z. */
export interface Part {
  s: [number, number, number];
  p: [number, number, number];
  c: number;
  r?: [number, number, number];
}

const material = new MeshLambertMaterial({ vertexColors: true });
let seed = 1;

/** Merge boxes into one mesh with per-box colours (slight jitter gives a hand-made voxel look). */
export function partsMesh(parts: readonly Part[]): Mesh {
  const geos: BufferGeometry[] = parts.map((part) => {
    const g = new BoxGeometry(...part.s);
    if (part.r) {
      g.rotateX(part.r[0]);
      g.rotateY(part.r[1]);
      g.rotateZ(part.r[2]);
    }
    g.translate(...part.p);
    const col = new Color(part.c).multiplyScalar(0.92 + hash2(seed++, 7) * 0.16);
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new Float32BufferAttribute(arr, 3));
    return g;
  });
  const merged = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  return new Mesh(merged, material);
}
