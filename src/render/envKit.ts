import {
  type BufferGeometry,
  type Mesh,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  NearestFilter,
  NearestMipmapLinearFilter,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Cell } from '../world/Dungeon';
import type { TextureId } from '../world/tiles';
import { assetUrl } from './assets';
import { CUT_PARS, CUT_PROJECT, cutUniforms } from './cutaway';

/**
 * The modular voxel environment ("Камень и рельеф", art/env): 2×2 m wall panels, floor and
 * ceiling tiles in three variants each, and a corner column, all on one texture atlas.
 * Seen from above (third-person camera) there are no ceilings: solid cells get a cap instead.
 */

export const WALL_FAMILIES = ['Brick', 'MossBrick', 'Skulls', 'Cave', 'Mine', 'Cursed'] as const;
export const FLOOR_FAMILIES = ['Cobble', 'Bones', 'Dirt', 'Cave', 'Cursed'] as const;
export type WallFamily = (typeof WALL_FAMILIES)[number];
export type FloorFamily = (typeof FLOOR_FAMILIES)[number];
const VARIANTS = ['A', 'B', 'C'] as const;

export interface EnvKit {
  walls: Record<WallFamily, BufferGeometry[]>;
  floors: Record<FloorFamily, BufferGeometry[]>;
  ceilings: BufferGeometry[];
  corner: BufferGeometry;
  atlas: Texture;
}

/** Load every module from the catalog (one file, atlas embedded) by node name. */
export async function loadEnvKit(): Promise<EnvKit> {
  const gltf = await new GLTFLoader().loadAsync(assetUrl('env/environment.glb'));
  const byName = new Map<string, Mesh>();
  gltf.scene.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) byName.set(m.name, m);
  });
  const geo = (name: string): BufferGeometry => {
    const m = byName.get(name);
    if (!m) throw new Error(`environment module ${name} missing`);
    // Catalog nodes are spread out for display: only the local geometry matters.
    return m.geometry;
  };
  const family = <F extends string>(kind: string, names: readonly F[]) =>
    Object.fromEntries(names.map((f) => [f, VARIANTS.map((v) => geo(`${kind}_${f}_${v}`))])) as Record<F, BufferGeometry[]>;
  const atlas = (byName.get('Wall_Brick_A')!.material as MeshStandardMaterial).map!;
  atlas.colorSpace = SRGBColorSpace;
  atlas.magFilter = NearestFilter;
  // Tiles sit on a 128 px grid, so mip levels never mix neighbouring tiles; texels stay crisp.
  atlas.minFilter = NearestMipmapLinearFilter;
  atlas.anisotropy = 4;
  atlas.needsUpdate = true;
  return {
    walls: family('Wall', WALL_FAMILIES),
    floors: family('Floor', FLOOR_FAMILIES),
    ceilings: VARIANTS.map((v) => geo(`Ceil_Stone_${v}`)),
    corner: geo('Corner_Stone_A'),
    atlas,
  };
}

/** Which wall panels stand for an old wall texture. */
export function wallFamily(tex: TextureId): WallFamily {
  switch (tex) {
    case 'mossbrick':
      return 'MossBrick';
    case 'skullwall':
      return 'Skulls';
    case 'cave':
      return 'Cave';
    case 'earth':
    case 'beams':
      return 'Mine';
    case 'cursed':
      return 'Cursed';
    default:
      return 'Brick';
  }
}

/** Floor tiles for a cell (cave dirt is told apart from mine dirt by its ceiling). */
export function floorFamily(cell: Cell): FloorFamily {
  switch (cell.floor) {
    case 'bones':
      return 'Bones';
    case 'cursed':
      return 'Cursed';
    case 'cave':
      return 'Cave';
    case 'dirt':
    case 'earth':
      return cell.ceil === 'cave' ? 'Cave' : 'Dirt';
    default:
      return 'Cobble';
  }
}

/**
 * The top of a solid cell, seen from above: stone slabs (a ceiling tile turned over) on masonry,
 * the matching ground on cave, mine and cursed rock.
 */
export function capTiles(kit: EnvKit, wall: TextureId): { tiles: BufferGeometry[]; flipped: boolean } {
  switch (wallFamily(wall)) {
    case 'Cave':
      return { tiles: kit.floors.Cave, flipped: false };
    case 'Mine':
      return { tiles: kit.floors.Dirt, flipped: false };
    case 'Cursed':
      return { tiles: kit.floors.Cursed, flipped: false };
    default:
      return { tiles: kit.ceilings, flipped: true };
  }
}

/** Walls (panels, columns), floor tiles, and the caps on top of solid cells. */
export type EnvKind = 'wall' | 'floor' | 'cap';

/**
 * Ambient occlusion bits per instance (attribute `aoMask`).
 * Walls: 1 = corner on the left (seen from the front), 2 = corner on the right.
 * Floors (world directions): 1 N, 2 E, 4 S, 8 W, 16 NW, 32 NE, 64 SW, 128 SE.
 */
export const AO = { left: 1, right: 2, N: 1, E: 2, S: 4, W: 8, NW: 16, NE: 32, SW: 64, SE: 128 } as const;

/** Darkening the old flat surfaces baked into vertices, now per pixel (relief is coarse). */
const AO_FRAGMENT = /* glsl */ `
varying vec3 vAoP;
varying float vAoMask;
float aoBit(float b) { return mod(floor(vAoMask / b + 0.5), 2.0); }
float aoEdge(float d, float k) { return 1.0 - k * exp(-max(d, 0.0) / 0.32); }
float envAo() {
#ifdef ENV_WALL
  // Panel-local position: x -1..1 (left..right seen from the front), y 0..2 up.
  float a = aoEdge(vAoP.y, 0.55) * aoEdge(2.0 - vAoP.y, 0.4);
  if (aoBit(1.0) > 0.5) a *= aoEdge(vAoP.x + 1.0, 0.45);
  if (aoBit(2.0) > 0.5) a *= aoEdge(1.0 - vAoP.x, 0.45);
  return a;
#else
  // Offset from the cell centre in world axes (tiles are rotated, the mask is not).
  float dN = vAoP.z + 1.0;
  float dS = 1.0 - vAoP.z;
  float dW = vAoP.x + 1.0;
  float dE = 1.0 - vAoP.x;
  float a = 1.0;
  if (aoBit(1.0) > 0.5) a *= aoEdge(dN, AO_SIDE);
  if (aoBit(2.0) > 0.5) a *= aoEdge(dE, AO_SIDE);
  if (aoBit(4.0) > 0.5) a *= aoEdge(dS, AO_SIDE);
  if (aoBit(8.0) > 0.5) a *= aoEdge(dW, AO_SIDE);
  if (aoBit(16.0) > 0.5) a *= aoEdge(length(vec2(dW, dN)), AO_CORNER);
  if (aoBit(32.0) > 0.5) a *= aoEdge(length(vec2(dE, dN)), AO_CORNER);
  if (aoBit(64.0) > 0.5) a *= aoEdge(length(vec2(dW, dS)), AO_CORNER);
  if (aoBit(128.0) > 0.5) a *= aoEdge(length(vec2(dE, dS)), AO_CORNER);
  return a;
#endif
}
`;

const materials = new Map<string, MeshLambertMaterial>();

/**
 * Lambert material on the atlas for instanced modules (InstancedMesh only): per-instance tint
 * (instanceColor) and ambient occlusion from the `aoMask` instance attribute (see AO). Walls and
 * caps also sink behind the party (cutaway, `cutAnchor` instance attribute).
 * Shared by every floor; never dispose it.
 */
export function envMaterial(kit: EnvKit, kind: EnvKind): MeshLambertMaterial {
  const key = `${kit.atlas.uuid}:${kind}`;
  let m = materials.get(key);
  if (m) return m;
  m = new MeshLambertMaterial({ map: kit.atlas });
  m.defines = kind === 'wall' ? { ENV_WALL: '' } : { AO_SIDE: '0.5', AO_CORNER: '0.35' };
  const aoPos = kind === 'wall' ? 'position' : 'mat3(instanceMatrix) * position';
  const cut = kind !== 'floor';
  m.onBeforeCompile = (shader) => {
    let vs = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aoMask;\nvarying vec3 vAoP;\nvarying float vAoMask;${cut ? CUT_PARS : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvAoP = ${aoPos};\nvAoMask = aoMask;`);
    if (cut) {
      vs = vs.replace('#include <project_vertex>', CUT_PROJECT);
      Object.assign(shader.uniforms, cutUniforms);
    }
    shader.vertexShader = vs;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${AO_FRAGMENT}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= envAo();');
  };
  m.customProgramCacheKey = () => `env-${kind}`;
  materials.set(key, m);
  return m;
}
