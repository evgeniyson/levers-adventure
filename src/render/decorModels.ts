import { BoxGeometry, type BufferGeometry, Color, Float32BufferAttribute, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/grid';
import type { ContainerKind, NodeKind } from '../game/loot';
import type { StationKind } from '../game/recipes';
import type { DecorKind } from '../world/level';
import { CUT_PARS, CUT_PROJECT, cutUniforms } from './cutaway';

/**
 * Procedural voxel models for the dungeon's furniture: scenery, containers, resources and
 * workstations, built from coloured boxes like the rest of the props. Two frames are used:
 * - cell frame: origin at the cell centre on the floor, front towards local +Z (cell is ±1 m);
 * - wall frame: origin at the middle of a wall face on the floor, local +Z into the cell, the
 *   next wall clockwise at local +X = 1.
 */

type V3 = [number, number, number];

export interface VoxelPart {
  s: V3;
  p: V3;
  c: number;
  /** Glow 0..1: 1 shines on its own (flames, crystals, potions). */
  g?: number;
  /** Rotation about X, then Y, then Z (radians). */
  r?: V3;
  /** Point the box's local X axis along this direction (web strands). */
  dir?: V3;
}

const box = (s: V3, p: V3, c: number, g = 0, r?: V3): VoxelPart => ({ s, p, c, g, r });

/** Palette (sRGB). */
const K = {
  wood: 0x6e4627,
  woodDark: 0x4a2e18,
  woodLight: 0x8c5c34,
  iron: 0x4a4a52,
  ironDark: 0x2a2a30,
  steel: 0x9aa0a8,
  stone: 0x6a665e,
  stoneDark: 0x45423d,
  stoneLight: 0x8a857a,
  caveStone: 0x575b63,
  rock: 0x5d5850,
  bone: 0xd8cfb4,
  boneDark: 0xa89c80,
  void: 0x0d0907,
  wax: 0xe8dcb0,
  flame: 0xffb040,
  flameCore: 0xfff0a0,
  clay: 0x9a5a34,
  clayDark: 0x6e3c22,
  burlap: 0x8c7550,
  burlapDark: 0x6b5a3c,
  rope: 0xb89a5a,
  moss: 0x4a5e2a,
  gold: 0xb48c3c,
  paper: 0xd9cfa8,
  web: 0xc9c7bd,
  copper: 0xb06a3a,
  glass: 0x9fb0b8,
} as const;

// ------------------------------------------------------------ geometry & material

const UNIT_X = new Vector3(1, 0, 0);

/** Merge parts into one geometry with per-box colour (a touch of jitter) and glow. */
export function voxelGeometry(parts: readonly VoxelPart[], seed = 1): BufferGeometry {
  const q = new Quaternion();
  const geos = parts.map((part, i) => {
    const g = new BoxGeometry(...part.s);
    if (part.r) {
      g.rotateX(part.r[0]);
      g.rotateY(part.r[1]);
      g.rotateZ(part.r[2]);
    }
    if (part.dir) g.applyQuaternion(q.setFromUnitVectors(UNIT_X, new Vector3(...part.dir).normalize()));
    g.translate(...part.p);
    const glow = part.g ?? 0;
    const col = new Color(part.c).multiplyScalar(glow > 0 ? 1 : 0.92 + hash2(seed, i, 7) * 0.16);
    const n = g.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    const glows = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      colors.set([col.r, col.g, col.b], k * 3);
      glows[k] = glow;
    }
    g.setAttribute('color', new Float32BufferAttribute(colors, 3));
    g.setAttribute('glow', new Float32BufferAttribute(glows, 1));
    return g;
  });
  const merged = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/** Lambert with vertex colours where glowing boxes shine regardless of light; `cut` sinks instances behind the party. */
function voxelMaterial(cut: boolean): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    let vs = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float glow;\nvarying float vGlow;${cut ? CUT_PARS : ''}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    if (cut) {
      vs = vs.replace('#include <project_vertex>', CUT_PROJECT);
      Object.assign(shader.uniforms, cutUniforms);
    }
    shader.vertexShader = vs;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, diffuseColor.rgb * 1.2, vGlow);\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => `voxel-glow-${cut ? 'cut' : 'plain'}`;
  return m;
}

/** For single meshes (containers, resources, workstations). Shared; never dispose. */
export const voxelMat = voxelMaterial(false);
/** For instanced scenery with a `cutAnchor` per instance. Shared; never dispose. */
export const voxelBatchMat = voxelMaterial(true);

// ------------------------------------------------------------ little builders

/** Deterministic noise for model variety. */
const rnd = (v: number, i: number) => hash2(v * 31 + 7, i, 99);

function candle(x: number, z: number, h: number, base = 0): VoxelPart[] {
  return [
    box([0.07, h, 0.07], [x, base + h / 2, z], K.wax),
    box([0.05, 0.07, 0.05], [x, base + h + 0.04, z], K.flame, 1),
    box([0.025, 0.04, 0.025], [x, base + h + 0.05, z], K.flameCore, 1),
  ];
}

function skull(x: number, y: number, z: number, size = 1, turn = 0): VoxelPart[] {
  const s = size;
  const fz = Math.cos(turn) * 0.1 * s;
  const fx = Math.sin(turn) * 0.1 * s;
  return [
    box([0.18 * s, 0.16 * s, 0.2 * s], [x, y + 0.08 * s, z], K.bone, 0, [0, turn, 0]),
    box([0.12 * s, 0.05 * s, 0.1 * s], [x + fx * 0.6, y + 0.02 * s, z + fz * 0.6], K.boneDark, 0, [0, turn, 0]),
    box([0.045 * s, 0.04 * s, 0.02 * s], [x + fx - Math.cos(turn) * 0.045 * s, y + 0.1 * s, z + fz + Math.sin(turn) * 0.045 * s], K.void, 0, [0, turn, 0]),
    box([0.045 * s, 0.04 * s, 0.02 * s], [x + fx + Math.cos(turn) * 0.045 * s, y + 0.1 * s, z + fz - Math.sin(turn) * 0.045 * s], K.void, 0, [0, turn, 0]),
  ];
}

function boneBit(x: number, z: number, len: number, turn: number, y = 0.025): VoxelPart[] {
  const ex = Math.cos(turn) * len * 0.5;
  const ez = -Math.sin(turn) * len * 0.5;
  return [
    box([len, 0.045, 0.05], [x, y, z], K.bone, 0, [0, turn, 0]),
    box([0.07, 0.06, 0.08], [x + ex, y + 0.005, z + ez], K.boneDark, 0, [0, turn, 0]),
    box([0.07, 0.06, 0.08], [x - ex, y + 0.005, z - ez], K.boneDark, 0, [0, turn, 0]),
  ];
}

/** A straight strand from a to b (webs). */
function strand(a: V3, b: V3, c: number = K.web, w = 0.014): VoxelPart {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...d);
  return { s: [len, w, w], p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], c, dir: d };
}

/** A web in a plane through `o` spanned by unit vectors `u` and `v` (a quarter fan). */
function web(o: V3, u: V3, v: V3, radius: number, spokes = 5, rings = 3): VoxelPart[] {
  const at = (r: number, a: number): V3 => [
    o[0] + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * r,
    o[1] + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * r,
    o[2] + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * r,
  ];
  const parts: VoxelPart[] = [];
  const angles = Array.from({ length: spokes }, (_, i) => (i / (spokes - 1)) * (Math.PI / 2));
  for (const a of angles) parts.push(strand(o, at(radius, a)));
  for (let k = 1; k <= rings; k++) {
    const r = (radius * k) / (rings + 0.4);
    for (let i = 0; i + 1 < angles.length; i++) parts.push(strand(at(r, angles[i]), at(r * 0.97, angles[i + 1])));
  }
  return parts;
}

// ------------------------------------------------------------ scenery

/** Variants per scenery kind (picked per cell). */
export const DECOR_VARIANTS: Readonly<Record<DecorKind, number>> = {
  table: 3, statue: 3, stalagmite: 3, cart: 3, boulder: 2, rack: 3, pillar: 2, cage: 2,
  bones: 3, skulls: 2, candles: 3, rubble: 2, pots: 2, planks: 2, cobweb: 2, chains: 2, banner: 3,
};

/** Scenery hung on the wall: it sinks with its wall. */
export const WALL_DECOR: ReadonlySet<DecorKind> = new Set(['chains', 'banner', 'cobweb']);

function table(v: number): VoxelPart[] {
  const p: VoxelPart[] = [
    box([1.5, 0.08, 0.9], [0, 0.78, 0], K.woodLight),
    box([1.3, 0.06, 0.06], [0, 0.22, 0], K.woodDark),
  ];
  for (const x of [-0.65, 0.65]) for (const z of [-0.35, 0.35]) p.push(box([0.1, 0.74, 0.1], [x, 0.37, z], K.woodDark));
  if (v === 0) {
    p.push(...candle(0.5, -0.2, 0.16, 0.82), box([0.1, 0.12, 0.1], [-0.3, 0.88, 0.12], K.clay), box([0.26, 0.02, 0.26], [0.05, 0.83, 0.05], K.stoneLight));
    p.push(box([0.2, 0.08, 0.12], [0.08, 0.87, 0.04], 0x8a5a2a));
  } else if (v === 1) {
    p.push(box([0.38, 0.03, 0.27], [-0.2, 0.835, 0], K.paper), box([0.04, 0.05, 0.27], [-0.2, 0.845, 0], 0x6a1a16));
    p.push(...candle(0.45, 0.2, 0.22, 0.82), box([0.32, 0.06, 0.06], [0.3, 0.85, -0.25], K.paper, 0, [0, 0.4, 0]));
  } else {
    p.push(box([0.08, 0.22, 0.08], [-0.45, 0.93, -0.1], 0x2f5a30), box([0.04, 0.06, 0.04], [-0.45, 1.07, -0.1], 0x2f5a30));
    p.push(box([0.08, 0.18, 0.08], [-0.3, 0.91, 0.15], 0x5a3a1a), box([0.22, 0.1, 0.13], [0.25, 0.87, 0.05], 0xa0703a));
    p.push(box([0.3, 0.05, 0.3], [0.45, 0.845, -0.2], K.stoneLight), ...skull(0.45, 0.87, -0.2, 0.8, 0.3));
  }
  return p;
}

function statue(v: number): VoxelPart[] {
  const p: VoxelPart[] = [box([1.0, 0.35, 1.0], [0, 0.175, 0], K.stoneDark), box([0.8, 0.2, 0.8], [0, 0.45, 0], K.stone)];
  if (v === 2) {
    // Broken: legs and a torso, the head lying at its feet.
    p.push(box([0.18, 0.55, 0.2], [-0.11, 0.825, 0], K.stoneLight), box([0.18, 0.5, 0.2], [0.11, 0.8, 0], K.stoneLight));
    p.push(box([0.5, 0.45, 0.32], [0, 1.28, 0], K.stoneLight, 0, [0, 0, 0.12]));
    p.push(box([0.26, 0.28, 0.26], [0.3, 0.69, 0.25], K.stoneLight, 0, [0.3, 0.5, 0.2]));
    p.push(box([0.2, 0.15, 0.16], [-0.35, 0.62, -0.25], K.stone, 0, [0, 0.7, 0]), box([0.12, 0.1, 0.1], [0.42, 0.06, 0.62], K.stone));
    return p;
  }
  p.push(box([0.18, 0.55, 0.2], [-0.11, 0.825, 0], K.stoneLight), box([0.18, 0.55, 0.2], [0.11, 0.825, 0], K.stoneLight));
  p.push(box([0.5, 0.62, 0.32], [0, 1.4, 0], K.stoneLight), box([0.56, 0.1, 0.36], [0, 1.68, 0], K.stoneLight));
  if (v === 0) {
    // A knight resting on a sword.
    p.push(box([0.26, 0.28, 0.26], [0, 1.88, 0.02], K.stoneLight), box([0.28, 0.06, 0.28], [0, 2.0, 0.02], K.stoneLight));
    p.push(box([0.12, 0.5, 0.14], [-0.3, 1.38, 0.06], K.stoneLight, 0, [0.25, 0, 0]), box([0.12, 0.5, 0.14], [0.3, 1.38, 0.06], K.stoneLight, 0, [0.25, 0, 0]));
    p.push(box([0.07, 0.9, 0.035], [0, 0.98, 0.27], K.stone), box([0.32, 0.05, 0.06], [0, 1.44, 0.27], K.stone), box([0.06, 0.16, 0.06], [0, 1.55, 0.27], K.stone));
  } else {
    // A hooded figure with folded arms.
    p.push(box([0.32, 0.32, 0.32], [0, 1.88, -0.01], K.stone), box([0.18, 0.16, 0.02], [0, 1.85, 0.16], K.void));
    p.push(box([0.46, 0.12, 0.18], [0, 1.42, 0.2], K.stoneLight), box([0.56, 0.75, 0.36], [0, 0.98, 0], K.stone));
  }
  return p;
}

function stalagmite(v: number): VoxelPart[] {
  const c = K.caveStone;
  if (v === 2) {
    // Low and wide, with stumps.
    return [
      box([1.2, 0.3, 1.1], [0, 0.15, 0], c), box([0.9, 0.35, 0.8], [0.05, 0.45, -0.05], 0x63676f),
      box([0.5, 0.4, 0.45], [-0.1, 0.8, 0.05], c), box([0.22, 0.3, 0.22], [-0.08, 1.12, 0.04], 0x6c7078),
      box([0.3, 0.45, 0.3], [0.45, 0.42, 0.4], c), box([0.14, 0.2, 0.14], [0.45, 0.72, 0.4], 0x6c7078),
    ];
  }
  const p: VoxelPart[] = [
    box([1.0, 0.35, 0.9], [0, 0.175, 0], c), box([0.75, 0.45, 0.7], [0.05, 0.55, 0], 0x63676f),
    box([0.5, 0.5, 0.48], [0.02, 1.0, 0.03], c), box([0.3, 0.45, 0.28], [0, 1.45, 0.02], 0x6c7078),
    box([0.14, 0.35, 0.14], [0.01, 1.82, 0], 0x767a82),
  ];
  if (v === 1) p.push(box([0.35, 0.7, 0.35], [-0.45, 0.35, 0.4], c), box([0.18, 0.4, 0.18], [-0.45, 0.88, 0.4], 0x6c7078), box([0.08, 0.2, 0.08], [-0.45, 1.16, 0.4], 0x767a82));
  else p.push(box([0.3, 0.5, 0.3], [0.45, 0.25, 0.35], c), box([0.14, 0.25, 0.14], [0.45, 0.62, 0.35], 0x6c7078));
  return p;
}

function cart(v: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  for (const x of [-0.4, 0.4]) p.push(box([0.06, 0.05, 2.0], [x, 0.025, 0], K.iron));
  for (const z of [-0.7, 0, 0.7]) p.push(box([1.1, 0.04, 0.16], [0, 0.02, z], K.woodDark));
  for (const x of [-0.42, 0.42]) for (const z of [-0.38, 0.38]) p.push(box([0.1, 0.3, 0.3], [x, 0.2, z], K.ironDark));
  p.push(box([0.85, 0.5, 1.2], [0, 0.62, 0], K.woodDark), box([0.9, 0.06, 1.25], [0, 0.88, 0], K.iron), box([0.9, 0.06, 1.25], [0, 0.42, 0], K.iron));
  if (v === 0) {
    p.push(box([0.72, 0.12, 1.05], [0, 0.88, 0], 0x4a4540));
    for (let i = 0; i < 6; i++) p.push(box([0.16, 0.12, 0.16], [-0.25 + rnd(1, i) * 0.5, 0.97, -0.4 + rnd(2, i) * 0.8], 0x9a5228));
  } else if (v === 1) {
    p.push(box([0.72, 0.14, 1.05], [0, 0.89, 0], 0x1c1a18));
    for (let i = 0; i < 6; i++) p.push(box([0.16, 0.12, 0.16], [-0.25 + rnd(3, i) * 0.5, 0.98, -0.4 + rnd(4, i) * 0.8], 0x2a2622));
  } else {
    p.push(box([0.75, 0.02, 1.1], [0, 0.86, 0], K.void));
    // A pickaxe leaning on it.
    p.push(box([0.05, 0.9, 0.05], [0.52, 0.5, 0.55], K.wood, 0, [0, 0, 0.25]), box([0.45, 0.06, 0.06], [0.42, 0.92, 0.55], K.iron, 0, [0, 0, 0.25]));
  }
  return p;
}

function boulder(v: number): VoxelPart[] {
  const top = v === 1 ? K.moss : 0x6a6458;
  return [
    box([1.1, 0.7, 1.0], [0, 0.35, 0], K.rock), box([0.8, 0.5, 0.7], [0.15, 0.85, -0.05], 0x676157),
    box([0.5, 0.4, 0.5], [-0.38, 0.62, 0.3], K.rock), box([0.4, 0.3, 0.4], [0.5, 0.15, 0.5], 0x524e47),
    box([0.6, 0.06, 0.5], [0.12, 1.12, -0.05], top), box([0.3, 0.2, 0.3], [-0.5, 0.1, -0.45], 0x524e47),
  ];
}

function rack(v: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  for (const x of [-0.6, 0.6]) p.push(box([0.1, 1.5, 0.1], [x, 0.75, -0.6], K.woodDark), box([0.1, 0.06, 0.5], [x, 0.03, -0.45], K.woodDark));
  p.push(box([1.3, 0.08, 0.08], [0, 1.3, -0.6], K.wood), box([1.3, 0.08, 0.08], [0, 0.35, -0.48], K.wood));
  if (v === 0) {
    for (const x of [-0.35, 0, 0.35]) {
      p.push(box([0.05, 1.7, 0.05], [x, 0.86, -0.52], K.wood, 0, [-0.08, 0, 0]));
      p.push(box([0.09, 0.22, 0.03], [x, 1.78, -0.6], K.steel, 0, [-0.08, 0, 0]));
    }
  } else if (v === 1) {
    for (const x of [-0.38, -0.12, 0.14, 0.4]) {
      p.push(box([0.08, 0.7, 0.02], [x, 0.95, -0.5], K.steel, 0, [-0.06, 0, 0]));
      p.push(box([0.22, 0.04, 0.05], [x, 0.58, -0.48], K.gold), box([0.05, 0.22, 0.05], [x, 0.45, -0.47], K.woodDark));
    }
  } else {
    p.push(box([0.05, 1.2, 0.05], [-0.3, 0.6, -0.5], K.wood, 0, [-0.1, 0, 0]), box([0.5, 0.07, 0.07], [-0.3, 1.18, -0.56], K.iron, 0, [-0.1, 0, 0]));
    p.push(box([0.05, 1.3, 0.05], [0.25, 0.65, -0.5], K.wood, 0, [-0.1, 0, 0]), box([0.26, 0.32, 0.03], [0.25, 0.12, -0.45], K.iron));
    p.push(box([0.6, 0.35, 0.4], [0, 0.18, -0.1], K.woodDark), box([0.55, 0.05, 0.35], [0, 0.37, -0.1], 0x2a2622));
  }
  return p;
}

function pillar(v: number): VoxelPart[] {
  const p: VoxelPart[] = [box([0.95, 0.25, 0.95], [0, 0.125, 0], K.stoneDark), box([0.8, 0.12, 0.8], [0, 0.31, 0], K.stone)];
  if (v === 0) {
    p.push(box([0.62, 1.42, 0.62], [0, 1.08, 0], K.stone), box([0.66, 0.1, 0.66], [0, 1.25, 0], K.stoneDark));
    p.push(box([0.8, 0.14, 0.8], [0, 1.86, 0], K.stone), box([0.95, 0.16, 0.95], [0, 2.01, 0], K.stoneDark));
  } else {
    // Broken off, the top lying beside it.
    p.push(box([0.62, 0.9, 0.62], [0, 0.82, 0], K.stone), box([0.5, 0.1, 0.45], [0.04, 1.31, -0.05], K.stoneDark));
    p.push(box([0.62, 0.55, 0.62], [0.55, 0.31, 0.45], K.stone, 0, [0, 0.4, Math.PI / 2]));
    p.push(box([0.2, 0.14, 0.2], [-0.5, 0.07, 0.5], K.stone), box([0.14, 0.1, 0.14], [-0.35, 0.05, 0.7], K.stoneDark));
  }
  return p;
}

function cage(v: number): VoxelPart[] {
  const p: VoxelPart[] = [box([1.2, 0.1, 1.2], [0, 0.05, 0], K.ironDark), box([1.2, 0.1, 1.2], [0, 1.6, 0], K.ironDark), box([0.3, 0.2, 0.3], [0, 1.75, 0], K.iron)];
  const at = [-0.55, -0.275, 0, 0.275, 0.55];
  for (const a of at) {
    for (const [x, z] of [[a, -0.55], [a, 0.55], [-0.55, a], [0.55, a]] as const) {
      if (v === 1 && x === 0 && z === 0.55) continue; // a bar torn out
      p.push(box([0.045, 1.5, 0.045], [x, 0.83, z], K.iron));
    }
  }
  if (v === 0) {
    p.push(...skull(0.15, 0.1, -0.25, 1.1, 0.4), box([0.26, 0.28, 0.14], [0.1, 0.26, -0.3], K.bone));
    p.push(...boneBit(-0.2, 0.1, 0.4, 0.8, 0.13), ...boneBit(0.1, 0.25, 0.32, -0.5, 0.13));
  } else {
    p.push(box([0.045, 0.8, 0.045], [0.12, 0.12, 0.85], K.iron, 0, [Math.PI / 2 - 0.2, 0, 0]));
  }
  return p;
}

function bones(v: number): VoxelPart[] {
  const x0 = (v - 1) * 0.35;
  const p: VoxelPart[] = [...skull(x0, 0, 0.35, 1, 0.3 - v * 0.4)];
  p.push(...boneBit(x0 + 0.32, 0.52, 0.5, 0.4), ...boneBit(x0 - 0.25, 0.25, 0.4, -0.7), ...boneBit(x0 + 0.1, 0.7, 0.36, 1.2));
  if (v !== 1) p.push(box([0.26, 0.03, 0.04], [x0 - 0.1, 0.02, 0.6], K.bone, 0, [0, 0.2, 0]), box([0.26, 0.03, 0.04], [x0 - 0.1, 0.02, 0.67], K.bone, 0, [0, 0.25, 0]));
  return p;
}

function skulls(v: number): VoxelPart[] {
  const p: VoxelPart[] = [
    ...skull(-0.13, 0, 0.22, 1.1, 0.1), ...skull(0.13, 0, 0.24, 1.1, -0.15), ...skull(0, 0, 0.42, 1.1, 0.05), ...skull(0.01, 0.18, 0.3, 1.1, 0),
  ];
  if (v === 1) p.push(...candle(0.0, 0.3, 0.14, 0.36), ...skull(0.42, 0, 0.3, 0.9, -0.6));
  return p;
}

function candles(v: number): VoxelPart[] {
  const p: VoxelPart[] = [box([0.45, 0.02, 0.3], [0, 0.01, 0.3], K.wax)];
  const set = v === 0 ? [[-0.1, 0.25, 0.3], [0.08, 0.32, 0.18], [0.15, 0.4, 0.12]] : v === 1 ? [[-0.2, 0.25, 0.22], [0, 0.3, 0.33], [0.18, 0.22, 0.26], [-0.05, 0.45, 0.12], [0.22, 0.42, 0.16]] : [[0, 0.3, 0.35], [0.12, 0.42, 0.2]];
  for (const [x, z, h] of set) p.push(...candle(x, z, h, 0.02));
  if (v === 2) p.push(...skull(-0.2, 0, 0.3, 1, 0.5));
  return p;
}

function rubble(v: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  const n = v === 0 ? 7 : 5;
  for (let i = 0; i < n; i++) {
    const s = 0.1 + rnd(v + 10, i) * 0.25;
    p.push(box([s, s * 0.7, s], [-0.5 + rnd(v + 11, i), (s * 0.7) / 2, 0.15 + rnd(v + 12, i) * 0.45], rnd(v + 13, i) > 0.5 ? K.stone : K.stoneDark, 0, [0, rnd(v + 14, i) * 2, 0]));
  }
  if (v === 1) p.push(box([0.9, 0.12, 0.14], [0.1, 0.06, 0.4], K.woodDark, 0, [0, 0.4, 0.1]));
  return p;
}

function pot(x: number, z: number, h = 1, c: number = K.clay): VoxelPart[] {
  return [
    box([0.3 * h, 0.3 * h, 0.3 * h], [x, 0.15 * h, z], c),
    box([0.34 * h, 0.06, 0.34 * h], [x, 0.18 * h, z], K.clayDark),
    box([0.18 * h, 0.08 * h, 0.18 * h], [x, 0.34 * h, z], c),
    box([0.22 * h, 0.04 * h, 0.22 * h], [x, 0.4 * h, z], K.clayDark),
  ];
}

function pots(v: number): VoxelPart[] {
  if (v === 0) return [...pot(-0.25, 0.3), ...pot(0.12, 0.25, 1.25, 0xa06a3c), ...pot(0.4, 0.45, 0.8)];
  // One broken, shards around it.
  return [
    ...pot(0.2, 0.3, 1.2),
    box([0.3, 0.14, 0.3], [-0.3, 0.07, 0.35], K.clay), box([0.12, 0.03, 0.1], [-0.05, 0.015, 0.55], K.clay, 0, [0, 0.6, 0]),
    box([0.1, 0.03, 0.08], [-0.45, 0.015, 0.6], K.clayDark, 0, [0, 1.2, 0]), box([0.14, 0.12, 0.03], [-0.38, 0.2, 0.28], K.clay, 0, [0.2, 0, 0.3]),
  ];
}

function planks(v: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  const xs = v === 0 ? [-0.4, -0.15, 0.1] : [0.2, 0.42];
  xs.forEach((x, i) => p.push(box([0.2, 1.25 + i * 0.08, 0.05], [x, 0.62 + i * 0.04, 0.13], i % 2 ? K.wood : K.woodLight, 0, [-0.2, 0, (i - 1) * 0.06])));
  for (let k = 0; k < (v === 0 ? 2 : 3); k++) p.push(box([0.9, 0.05, 0.2], [v === 0 ? 0.45 : -0.3, 0.025 + k * 0.05, 0.55 + (k % 2) * 0.04], k % 2 ? K.woodDark : K.wood, 0, [0, 0.1 * k, 0]));
  return p;
}

function cobweb(v: number): VoxelPart[] {
  // In the upper corner where this wall meets the next one clockwise (local x = 1, z = 0).
  const o: V3 = [0.99, 1.99, 0.01];
  const across: V3 = [-Math.SQRT1_2, 0, Math.SQRT1_2];
  const p = web(o, across, [0, -1, 0], v === 0 ? 0.75 : 0.55, 5, 3);
  if (v === 1) p.push(...web([0.99, 0.01, 0.01], across, [0, 1, 0], 0.4, 4, 2));
  return p;
}

function chains(v: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  const hang = (x: number, links: number) => {
    p.push(box([0.14, 0.14, 0.03], [x, 1.9, 0.015], K.ironDark));
    for (let i = 0; i < links; i++) {
      const y = 1.82 - i * 0.085;
      p.push(i % 2 ? box([0.025, 0.1, 0.07], [x, y, 0.06], K.iron) : box([0.07, 0.1, 0.025], [x, y, 0.06], K.iron));
    }
    return 1.82 - links * 0.085;
  };
  if (v === 0) {
    const a = hang(-0.3, 9);
    const b = hang(0.3, 9);
    p.push(box([0.14, 0.05, 0.05], [-0.3, a, 0.06], K.ironDark), box([0.14, 0.05, 0.05], [0.3, b, 0.06], K.ironDark));
  } else {
    const end = hang(0.1, 14);
    p.push(box([0.04, 0.12, 0.04], [0.1, end - 0.02, 0.06], K.ironDark), box([0.1, 0.04, 0.04], [0.13, end - 0.08, 0.06], K.ironDark));
  }
  return p;
}

function banner(v: number): VoxelPart[] {
  const cloth = [0x7a1f1a, 0x24345e, 0x2f4a25][v];
  const dark = [0x4e1210, 0x16203c, 0x1d2f17][v];
  return [
    box([0.95, 0.05, 0.05], [0, 1.86, 0.07], K.woodDark),
    box([0.06, 0.06, 0.06], [-0.48, 1.86, 0.07], K.gold), box([0.06, 0.06, 0.06], [0.48, 1.86, 0.07], K.gold),
    box([0.72, 1.0, 0.03], [0, 1.33, 0.05], cloth),
    box([0.34, 0.2, 0.03], [-0.19, 0.73, 0.05], cloth), box([0.34, 0.2, 0.03], [0.19, 0.73, 0.05], cloth),
    box([0.74, 0.05, 0.035], [0, 1.8, 0.055], dark), box([0.05, 1.0, 0.035], [-0.34, 1.33, 0.055], dark), box([0.05, 1.0, 0.035], [0.34, 1.33, 0.055], dark),
    box([0.24, 0.24, 0.035], [0, 1.4, 0.06], K.gold), box([0.1, 0.1, 0.04], [0, 1.4, 0.065], dark),
  ];
}

const DECOR: Readonly<Record<DecorKind, (v: number) => VoxelPart[]>> = {
  table, statue, stalagmite, cart, boulder, rack, pillar, cage, bones, skulls, candles, rubble, pots, planks, cobweb, chains, banner,
};

const decorCache = new Map<string, BufferGeometry>();
/** Shared geometry of a scenery variant (never dispose). */
export function decorGeometry(kind: DecorKind, variant: number): BufferGeometry {
  const key = `${kind}:${variant}`;
  let g = decorCache.get(key);
  if (!g) decorCache.set(key, (g = voxelGeometry(DECOR[kind](variant), 100 + variant)));
  return g;
}

// ------------------------------------------------------------ containers

function barrel(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [
    box([0.62, 0.9, 0.62], [0, 0.45, 0], K.wood), box([0.72, 0.62, 0.5], [0, 0.45, 0], K.woodLight), box([0.5, 0.62, 0.72], [0, 0.45, 0], K.woodLight),
    box([0.66, 0.06, 0.66], [0, 0.12, 0], K.ironDark), box([0.66, 0.06, 0.66], [0, 0.8, 0], K.ironDark),
    box([0.75, 0.06, 0.53], [0, 0.45, 0], K.ironDark), box([0.53, 0.06, 0.75], [0, 0.45, 0], K.ironDark),
  ];
  if (open) p.push(box([0.5, 0.02, 0.5], [0, 0.905, 0], K.void), box([0.58, 0.05, 0.58], [0.5, 0.35, 0.4], K.woodDark, 0, [0, 0.3, 1.25]));
  else p.push(box([0.56, 0.05, 0.56], [0, 0.92, 0], K.woodDark));
  // A small one beside it.
  p.push(box([0.36, 0.5, 0.36], [-0.6, 0.25, -0.45], K.wood), box([0.4, 0.05, 0.4], [-0.6, 0.4, -0.45], K.ironDark), box([0.32, 0.04, 0.32], [-0.6, 0.51, -0.45], K.woodDark));
  return p;
}

function crate(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [box([0.86, 0.78, 0.86], [0, 0.39, 0], K.wood)];
  for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) p.push(box([0.08, 0.8, 0.08], [x, 0.4, z], K.woodDark));
  for (const y of [0.04, 0.76]) {
    p.push(box([0.9, 0.07, 0.07], [0, y, 0.42], K.woodDark), box([0.9, 0.07, 0.07], [0, y, -0.42], K.woodDark));
    p.push(box([0.07, 0.07, 0.9], [0.42, y, 0], K.woodDark), box([0.07, 0.07, 0.9], [-0.42, y, 0], K.woodDark));
  }
  p.push(box([0.08, 1.0, 0.02], [0, 0.4, 0.44], K.woodDark, 0, [0, 0, 0.78]));
  if (open) p.push(box([0.78, 0.02, 0.78], [0, 0.785, 0], K.void), box([0.9, 0.05, 0.9], [0.2, 0.82, 0.25], K.woodLight, 0, [0.12, 0.35, 0]));
  else p.push(box([0.9, 0.05, 0.9], [0, 0.81, 0], K.woodLight));
  // A small crate stacked beside.
  p.push(box([0.45, 0.42, 0.45], [-0.55, 0.21, -0.5], K.woodLight), box([0.48, 0.05, 0.48], [-0.55, 0.42, -0.5], K.woodDark));
  return p;
}

function sack(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [
    box([0.62, 0.5, 0.55], [0, 0.25, 0], K.burlap), box([0.5, 0.25, 0.45], [0, 0.6, 0], K.burlap),
    box([0.45, 0.4, 0.4], [0.42, 0.2, -0.3], K.burlapDark), box([0.36, 0.15, 0.32], [0.42, 0.47, -0.3], K.burlap),
  ];
  if (open) p.push(box([0.36, 0.06, 0.32], [0, 0.75, 0], K.burlapDark), box([0.26, 0.02, 0.22], [0, 0.79, 0], K.void), box([0.1, 0.06, 0.1], [0.1, 0.78, 0.05], 0xc8b070));
  else p.push(box([0.22, 0.12, 0.2], [0, 0.78, 0], K.burlapDark), box([0.25, 0.03, 0.23], [0, 0.75, 0], K.rope), box([0.1, 0.12, 0.1], [0, 0.88, 0], K.burlapDark));
  return p;
}

function urn(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [
    box([0.3, 0.08, 0.3], [0, 0.04, 0], K.clayDark), box([0.5, 0.5, 0.5], [0, 0.33, 0], K.clay), box([0.56, 0.06, 0.56], [0, 0.42, 0], 0x8a6a2a),
    box([0.42, 0.1, 0.42], [0, 0.63, 0], K.clay), box([0.22, 0.14, 0.22], [0, 0.75, 0], K.clay), box([0.3, 0.05, 0.3], [0, 0.84, 0], K.clayDark),
    box([0.06, 0.2, 0.04], [-0.29, 0.52, 0], K.clayDark), box([0.06, 0.2, 0.04], [0.29, 0.52, 0], K.clayDark),
  ];
  if (open) p.push(box([0.16, 0.02, 0.16], [0, 0.865, 0], K.void), box([0.2, 0.06, 0.2], [0.45, 0.03, 0.35], K.clayDark, 0, [0, 0.5, 0]));
  else p.push(box([0.2, 0.06, 0.2], [0, 0.89, 0], K.clayDark), box([0.06, 0.06, 0.06], [0, 0.94, 0], 0x8a6a2a));
  p.push(...pot(-0.45, -0.4, 0.8));
  return p;
}

function coffin(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [
    box([1.7, 0.5, 0.72], [0, 0.25, -0.15], K.woodDark), box([1.74, 0.06, 0.76], [0, 0.04, -0.15], 0x3a2312),
    box([0.15, 0.05, 0.05], [-0.5, 0.3, 0.23], K.iron), box([0.15, 0.05, 0.05], [0.5, 0.3, 0.23], K.iron),
  ];
  if (open) {
    p.push(box([1.55, 0.02, 0.58], [0, 0.505, -0.15], K.void), ...skull(-0.55, 0.42, -0.15, 1, Math.PI / 2), box([0.6, 0.04, 0.2], [0, 0.46, -0.15], K.bone));
    p.push(box([1.76, 0.08, 0.78], [0.25, 0.56, 0.2], K.wood, 0, [0, 0.22, 0]), box([0.6, 0.03, 0.08], [0.25, 0.61, 0.2], K.gold, 0, [0, 0.22, 0]));
  } else {
    p.push(box([1.76, 0.08, 0.78], [0, 0.54, -0.15], K.wood), box([0.6, 0.03, 0.08], [0, 0.595, -0.15], K.gold), box([0.08, 0.03, 0.36], [-0.12, 0.595, -0.15], K.gold));
  }
  return p;
}

const BOOK_COLOURS = [0x6a1a16, 0x24345e, 0x2f4a25, 0x5a3a1a, 0x3e2450, 0x7a5a20];

function bookshelf(open: boolean): VoxelPart[] {
  const p: VoxelPart[] = [
    box([0.08, 1.9, 0.45], [-0.78, 0.95, -0.7], K.woodDark), box([0.08, 1.9, 0.45], [0.78, 0.95, -0.7], K.woodDark),
    box([1.64, 0.08, 0.45], [0, 1.9, -0.7], K.woodDark), box([1.64, 0.1, 0.45], [0, 0.05, -0.7], K.woodDark),
    box([1.5, 1.8, 0.04], [0, 0.95, -0.91], 0x3a2312),
  ];
  for (const y of [0.5, 0.95, 1.4]) p.push(box([1.52, 0.05, 0.42], [0, y, -0.7], K.wood));
  let i = 0;
  for (const shelf of [0.1, 0.525, 0.975, 1.425]) {
    let x = -0.72;
    while (x < 0.66) {
      const w = 0.06 + rnd(5, i) * 0.07;
      const h = 0.25 + rnd(6, i) * 0.13;
      const gap = open && rnd(7, i) < 0.35;
      if (!gap) p.push(box([w, h, 0.3], [x + w / 2, shelf + h / 2, -0.68], BOOK_COLOURS[Math.floor(rnd(8, i) * BOOK_COLOURS.length)], 0, [0, 0, rnd(9, i) < 0.1 ? 0.25 : 0]));
      x += w + 0.01;
      i++;
    }
  }
  if (open) p.push(box([0.28, 0.06, 0.2], [0.3, 0.03, 0.1], 0x24345e, 0, [0, 0.4, 0]), box([0.38, 0.03, 0.26], [-0.25, 0.015, 0.2], K.paper, 0, [0, -0.3, 0]));
  return p;
}

const CONTAINERS: Readonly<Record<ContainerKind, (open: boolean) => VoxelPart[]>> = { barrel, crate, sack, urn, coffin, bookshelf };

const containerCache = new Map<string, BufferGeometry>();
/** Shared geometry of a container, closed or searched (never dispose). */
export function containerGeometry(kind: ContainerKind, open: boolean): BufferGeometry {
  const key = `${kind}:${open}`;
  let g = containerCache.get(key);
  if (!g) containerCache.set(key, (g = voxelGeometry(CONTAINERS[kind](open), 200)));
  return g;
}

/** Tall containers sink behind the party like the walls. */
export const TALL_CONTAINERS: ReadonlySet<ContainerKind> = new Set(['bookshelf']);

// ------------------------------------------------------------ resources

function lumps(colours: readonly number[], seed: number, n: number, glowEvery = 0, glowColour = 0): VoxelPart[] {
  const p: VoxelPart[] = [box([1.0, 0.9, 0.035], [0, 1.0, 0.017], 0x34302b)];
  for (let i = 0; i < n; i++) {
    const s = 0.08 + rnd(seed, i) * 0.14;
    const glow = glowEvery && i % glowEvery === 0;
    p.push(box([s, s * (0.7 + rnd(seed + 1, i) * 0.5), 0.06 + rnd(seed + 2, i) * 0.06], [-0.42 + rnd(seed + 3, i) * 0.84, 0.62 + rnd(seed + 4, i) * 0.78, 0.05], glow ? glowColour : colours[i % colours.length], glow ? 1 : 0, [0, 0, rnd(seed + 5, i)]));
  }
  return p;
}

function crystals(seed: number, colours: readonly number[], glow: number, low = 0.25): VoxelPart[] {
  const p: VoxelPart[] = [box([0.7, 0.18, 0.12], [0, low + 0.05, 0.06], 0x34302b)];
  for (let i = 0; i < 7; i++) {
    const h = 0.25 + rnd(seed, i) * 0.4;
    const x = -0.35 + rnd(seed + 1, i) * 0.7;
    const y = low + 0.1 + rnd(seed + 2, i) * 0.6;
    p.push(box([0.09, h, 0.09], [x, y + h / 2, 0.08 + rnd(seed + 3, i) * 0.1], colours[i % colours.length], glow, [0.5 + rnd(seed + 4, i) * 0.5, rnd(seed + 5, i), (rnd(seed + 6, i) - 0.5) * 0.9]));
  }
  return p;
}

function growth(stem: number, caps: readonly number[], seed: number, glow: number): VoxelPart[] {
  const p: VoxelPart[] = [];
  for (let i = 0; i < 5; i++) {
    const h = 0.1 + rnd(seed, i) * 0.22;
    const w = 0.14 + rnd(seed + 1, i) * 0.16;
    const x = -0.45 + rnd(seed + 2, i) * 0.9;
    const z = 0.15 + rnd(seed + 3, i) * 0.4;
    p.push(box([0.05, h, 0.05], [x, h / 2, z], stem, glow * 0.4), box([w, 0.06, w], [x, h + 0.03, z], caps[i % caps.length], glow));
    if (!glow) p.push(box([0.035, 0.02, 0.035], [x + w * 0.2, h + 0.065, z - w * 0.15], 0xe8dcc0));
  }
  return p;
}

function herbs(): VoxelPart[] {
  const p: VoxelPart[] = [box([0.5, 0.06, 0.3], [0, 0.03, 0.3], 0x2e4a1e)];
  const greens = [0x3f7a2a, 0x5a9a3a, 0x4a8a30];
  for (let i = 0; i < 12; i++) {
    const h = 0.18 + rnd(40, i) * 0.22;
    const x = -0.35 + rnd(41, i) * 0.7;
    const z = 0.15 + rnd(42, i) * 0.35;
    p.push(box([0.035, h, 0.035], [x, h / 2, z], greens[i % 3], 0, [(rnd(43, i) - 0.5) * 0.5, 0, (rnd(44, i) - 0.5) * 0.5]));
    if (i % 3 === 0) p.push(box([0.06, 0.05, 0.06], [x, h, z], i % 2 ? 0xd8c040 : 0xc05080));
  }
  return p;
}

function bonePile(): VoxelPart[] {
  const p: VoxelPart[] = [...skull(-0.1, 0.06, 0.3, 1.2, 0.4), ...skull(0.3, 0, 0.45, 1, -0.5)];
  for (let i = 0; i < 7; i++) p.push(...boneBit(-0.4 + rnd(50, i) * 0.8, 0.15 + rnd(51, i) * 0.45, 0.3 + rnd(52, i) * 0.25, rnd(53, i) * 3, 0.03 + (i % 3) * 0.04));
  p.push(box([0.3, 0.26, 0.16], [0.05, 0.13, 0.15], K.bone, 0, [0, 0.3, 0]));
  return p;
}

function webNode(): VoxelPart[] {
  // A sheet of web on the wall with egg sacs.
  const p = [...web([-0.6, 0.1, 0.03], [1, 0, 0], [0, 1, 0], 1.2, 6, 4)];
  for (const [x, y] of [[0.05, 0.35], [0.3, 0.2], [-0.2, 0.55]] as const) p.push(box([0.14, 0.18, 0.14], [x, y, 0.1], 0xe8e4d8), box([0.1, 0.05, 0.1], [x, y + 0.11, 0.1], 0xd0ccbe));
  return p;
}

const NODES: Readonly<Record<NodeKind, () => VoxelPart[]>> = {
  iron_vein: () => lumps([0x9a5228, 0xb8692e, 0x6e3a1c], 60, 11),
  coal_vein: () => lumps([0x1a1816, 0x2a2622, 0x45454a], 61, 12),
  silver_vein: () => lumps([0xc0c4cc, 0xe0e4ea, 0x8a8e96], 62, 10),
  deep_vein: () => lumps([0x1c2a5a, 0x2a3c7a, 0x22306a], 63, 11, 3, 0x40b0ff),
  sulfur_vein: () => crystals(64, [0xd8c030, 0xf0e060, 0xc0a020], 0.25, 0.5),
  crystal: () => crystals(65, [0x8a5cff, 0xb090ff, 0x6a40e0], 0.85),
  mushrooms: () => growth(0xd8ccb0, [0x8a3a22, 0xa0522d, 0x7a4a2a], 66, 0),
  glowcaps: () => growth(0x9ac8d0, [0x40e0d0, 0x30b0e0, 0x60f0e0], 67, 1),
  herbs,
  bones: bonePile,
  webs: webNode,
};

/** Light each resource gives off (null for none). */
export const NODE_GLOW: Partial<Record<NodeKind, number>> = { crystal: 0x9070ff, glowcaps: 0x40e0d0, deep_vein: 0x40a0ff };

const nodeCache = new Map<NodeKind, BufferGeometry>();
export function nodeGeometry(kind: NodeKind): BufferGeometry {
  let g = nodeCache.get(kind);
  if (!g) nodeCache.set(kind, (g = voxelGeometry(NODES[kind](), 300)));
  return g;
}

// ------------------------------------------------------------ workstations

function forge(): VoxelPart[] {
  const p: VoxelPart[] = [
    box([1.4, 0.8, 1.0], [0, 0.4, -0.4], 0x5a5550), box([1.42, 0.05, 1.02], [0, 0.3, -0.4], 0x3e3a36), box([1.42, 0.05, 1.02], [0, 0.6, -0.4], 0x3e3a36),
    box([1.1, 0.04, 0.7], [0, 0.81, -0.4], K.void),
    box([0.12, 0.75, 0.12], [-0.6, 1.18, -0.05], K.stone), box([0.12, 0.75, 0.12], [0.6, 1.18, -0.05], K.stone),
    box([1.3, 0.45, 0.85], [0, 1.72, -0.5], K.stoneDark), box([0.6, 0.35, 0.5], [0, 2.1, -0.65], K.stoneDark),
    // Anvil on a stump, a hammer on it.
    box([0.35, 0.4, 0.35], [0.55, 0.2, 0.55], K.woodDark), box([0.25, 0.08, 0.18], [0.55, 0.44, 0.55], K.ironDark),
    box([0.48, 0.14, 0.22], [0.55, 0.55, 0.55], K.ironDark), box([0.16, 0.08, 0.12], [0.86, 0.57, 0.55], K.iron),
    box([0.3, 0.035, 0.035], [0.5, 0.64, 0.6], K.wood, 0, [0, 0.4, 0]), box([0.06, 0.06, 0.11], [0.38, 0.65, 0.66], K.iron, 0, [0, 0.4, 0]),
    // Bellows.
    box([0.3, 0.12, 0.45], [-0.78, 0.55, 0.15], 0x6b4a2a), box([0.06, 0.06, 0.3], [-0.78, 0.55, 0.45], K.woodDark),
  ];
  for (let i = 0; i < 8; i++) {
    p.push(box([0.14, 0.07, 0.14], [-0.42 + (i % 4) * 0.28, 0.84, -0.6 + Math.floor(i / 4) * 0.35], i % 3 ? 0xff6020 : 0xffa040, 1, [0, rnd(70, i), 0]));
  }
  p.push(box([0.12, 0.12, 0.1], [-0.12, 0.92, -0.45], 0xffd070, 1), box([0.08, 0.1, 0.08], [0.2, 0.9, -0.35], 0xffc050, 1));
  return p;
}

function alchemy(): VoxelPart[] {
  const p: VoxelPart[] = [box([1.5, 0.08, 0.75], [0, 0.82, -0.45], K.wood), box([1.3, 0.06, 0.06], [0, 0.25, -0.45], K.woodDark)];
  for (const x of [-0.65, 0.65]) for (const z of [-0.75, -0.15]) p.push(box([0.1, 0.78, 0.1], [x, 0.39, z], K.woodDark));
  // A copper still over a burner.
  p.push(box([0.2, 0.06, 0.2], [-0.45, 0.89, -0.5], K.ironDark), box([0.06, 0.08, 0.06], [-0.45, 0.95, -0.5], 0x60a0ff, 1));
  p.push(box([0.3, 0.3, 0.3], [-0.45, 1.15, -0.5], K.copper), box([0.08, 0.2, 0.08], [-0.45, 1.4, -0.5], K.copper), box([0.45, 0.04, 0.04], [-0.24, 1.47, -0.5], K.copper, 0, [0, 0, -0.35]));
  // Flasks.
  const flasks: [number, number, number][] = [[0.0, -0.35, 0xd02838], [0.18, -0.55, 0x30c050], [0.34, -0.3, 0x3070ff], [0.5, -0.55, 0xa040e0]];
  for (const [x, z, c] of flasks) p.push(box([0.13, 0.13, 0.13], [x, 0.925, z], c, 0.75), box([0.05, 0.09, 0.05], [x, 1.03, z], K.glass), box([0.06, 0.02, 0.06], [x, 1.085, z], K.woodDark));
  p.push(box([0.26, 0.08, 0.18], [0.45, 0.9, -0.15], 0x24345e), box([0.24, 0.06, 0.17], [0.45, 0.97, -0.15], 0x6a1a16), ...candle(-0.1, -0.7, 0.18, 0.86));
  // Shelf with jars on the wall behind.
  p.push(box([1.3, 0.05, 0.25], [0, 1.6, -0.86], K.wood));
  for (let i = 0; i < 5; i++) p.push(box([0.12, 0.16, 0.12], [-0.5 + i * 0.25, 1.705, -0.86], [0x7a5a20, 0x406040, 0x604080, 0x806040, 0x405070][i], 0.25));
  // A cauldron bubbling on the floor in front.
  p.push(box([0.48, 0.36, 0.48], [-0.5, 0.24, 0.45], K.ironDark), box([0.52, 0.05, 0.52], [-0.5, 0.42, 0.45], K.iron), box([0.4, 0.02, 0.4], [-0.5, 0.44, 0.45], 0x50e070, 1));
  p.push(box([0.06, 0.06, 0.06], [-0.42, 0.47, 0.4], 0x90ff90, 1), box([0.05, 0.05, 0.05], [-0.58, 0.48, 0.52], 0x90ff90, 1));
  for (const [x, z] of [[-0.72, 0.25], [-0.28, 0.25], [-0.5, 0.68]] as const) p.push(box([0.06, 0.1, 0.06], [x, 0.05, z], K.ironDark));
  return p;
}

function altar(): VoxelPart[] {
  const rune = 0xb070ff;
  const p: VoxelPart[] = [
    box([1.6, 0.12, 1.3], [0, 0.06, -0.25], K.stoneDark), box([1.2, 0.85, 0.75], [0, 0.545, -0.35], 0x58525e), box([1.32, 0.1, 0.87], [0, 1.02, -0.35], 0x77707e),
    // Runes on its face.
    box([0.05, 0.3, 0.012], [-0.3, 0.55, 0.031], rune, 1), box([0.18, 0.04, 0.012], [-0.25, 0.68, 0.031], rune, 1), box([0.05, 0.22, 0.012], [0, 0.5, 0.031], rune, 1),
    box([0.2, 0.04, 0.012], [0, 0.62, 0.031], rune, 1), box([0.05, 0.3, 0.012], [0.3, 0.55, 0.031], rune, 1), box([0.16, 0.04, 0.012], [0.26, 0.42, 0.031], rune, 1),
    // A crystal on a gold holder.
    box([0.32, 0.08, 0.32], [0, 1.11, -0.35], K.gold), box([0.16, 0.42, 0.16], [0, 1.4, -0.35], 0x9a70ff, 1, [0, 0.785, 0]), box([0.08, 0.14, 0.08], [0, 1.66, -0.35], 0xe0d0ff, 1, [0, 0.785, 0]),
    ...candle(-0.5, -0.55, 0.2, 1.07), ...candle(0.52, -0.6, 0.14, 1.07), ...candle(0.45, -0.15, 0.24, 1.07),
    box([0.34, 0.04, 0.22], [-0.35, 1.09, -0.2], K.paper, 0, [0, 0.3, 0]),
  ];
  return p;
}

const STATIONS: Readonly<Record<StationKind, () => VoxelPart[]>> = { forge, alchemy, altar };

/** Glow colour and where it sits (cell frame) for each workstation. */
export const STATION_GLOW: Readonly<Record<StationKind, { color: number; at: V3; size: number }>> = {
  forge: { color: 0xff7a30, at: [0, 0.95, -0.4], size: 1.8 },
  alchemy: { color: 0x60e080, at: [-0.5, 0.55, 0.45], size: 1.1 },
  altar: { color: 0xa070ff, at: [0, 1.45, -0.35], size: 1.3 },
};

const stationCache = new Map<StationKind, BufferGeometry>();
export function stationGeometry(kind: StationKind): BufferGeometry {
  let g = stationCache.get(kind);
  if (!g) stationCache.set(kind, (g = voxelGeometry(STATIONS[kind](), 400)));
  return g;
}
