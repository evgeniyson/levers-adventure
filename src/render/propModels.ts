import {
  type AnimationClip,
  Box3,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  type Interpolant,
  type KeyframeTrack,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  type Object3D,
  PropertyBinding,
  type Quaternion,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl } from './assets';

/** Voxel props from the Ash Vault set (art/props). */
export type PropKind = 'door' | 'gate' | 'chest' | 'lever' | 'torch';

const FILES: Record<PropKind, string> = {
  door: 'door',
  gate: 'portcullis',
  chest: 'chest',
  lever: 'lever',
  torch: 'torch',
};

/** The moving node of each prop: its animation clip targets it. */
const PIVOT: Partial<Record<PropKind, string>> = {
  door: 'Door_Hinge',
  gate: 'Portcullis_Lift',
  chest: 'Chest_Lid_Pivot',
  lever: 'Lever_Handle_Pivot',
};

export interface PropModel {
  /**
   * Baked model, in the file's own metres (+Y up, front +Z): one lit mesh named 'lit' for the
   * static part, one under the pivot node, and an unlit 'glow' mesh for flames. Clone per use.
   */
  template: Group;
  /** Open/pull/rise clip (rest pose → active pose), or null. */
  clip: AnimationClip | null;
  /** Bounding box size of the whole model, metres. */
  size: Vector3;
  /** Lowest point (the models sit on y = 0, but the clip may move parts). */
  min: Vector3;
}

export type PropSet = ReadonlyMap<PropKind, PropModel>;

/** All props share one material: their colours are baked into the vertices. */
export const propMaterial = new MeshLambertMaterial({ vertexColors: true });
/** Flames: unlit, vertex coloured. */
export const glowMaterial = new MeshBasicMaterial({ vertexColors: true });

/** Rank of each glowing part from dimmest (0, embers) to brightest (core); stored per vertex. */
export const GLOW_RANK = 'glowRank';

interface Piece {
  geometry: BufferGeometry;
  glow: boolean;
  /** Glow colour luminance, to rank flame layers. */
  lum: number;
}

/** Copy of `src` with only position, normal and a vec3 float colour multiplied by `tint`. */
function cleanGeometry(src: BufferGeometry, matrix: Matrix4, tint: Color): BufferGeometry {
  const g = new BufferGeometry();
  const pos = src.getAttribute('position');
  g.setAttribute('position', pos.clone());
  const normal = src.getAttribute('normal');
  if (normal) g.setAttribute('normal', normal.clone());
  const col = src.getAttribute('color');
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    // getX/Y/Z de-normalise integer colours.
    const r = col ? col.getX(i) : 1;
    const gr = col ? col.getY(i) : 1;
    const b = col ? col.getZ(i) : 1;
    out.set([r * tint.r, gr * tint.g, b * tint.b], i * 3);
  }
  g.setAttribute('color', new Float32BufferAttribute(out, 3));
  if (src.index) g.setIndex(src.index.clone());
  g.applyMatrix4(matrix);
  if (!normal) g.computeVertexNormals();
  return g;
}

function merge(pieces: Piece[]): BufferGeometry {
  const geos = pieces.map((p) => p.geometry);
  // mergeGeometries wants all-indexed or all-plain.
  const plain = geos.some((g) => !g.index) ? geos.map((g) => (g.index ? g.toNonIndexed() : g)) : geos;
  const merged = mergeGeometries(plain, false);
  if (!merged) throw new Error('prop merge failed');
  return merged;
}

/**
 * Merge every mesh into one lit (and one glowing) mesh per moving node, so a prop costs one or
 * two draw calls per part and needs no per-material state.
 */
function bake(scene: Group, pivots: readonly string[]): Group {
  scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    if ((o as Mesh).isMesh) meshes.push(o as Mesh);
  });
  const byOwner = new Map<Object3D, Piece[]>();
  for (const mesh of meshes) {
    let owner: Object3D = scene;
    for (let p = mesh.parent; p && p !== scene; p = p.parent) {
      if (pivots.includes(p.name)) {
        owner = p;
        break;
      }
    }
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as MeshStandardMaterial;
    const glow = !!mat.emissive && mat.emissive.getHex() !== 0;
    const tint = glow ? mat.emissive.clone() : (mat.color?.clone() ?? new Color(1, 1, 1));
    const local = new Matrix4().copy(owner.matrixWorld).invert().multiply(mesh.matrixWorld);
    const geometry = cleanGeometry(mesh.geometry, local, tint);
    const lum = 0.2126 * tint.r + 0.7152 * tint.g + 0.0722 * tint.b;
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner)!.push({ geometry, glow, lum });
  }
  for (const mesh of meshes) mesh.removeFromParent();
  for (const [owner, pieces] of byOwner) {
    const lit = pieces.filter((p) => !p.glow);
    if (lit.length) {
      const m = new Mesh(merge(lit), propMaterial);
      m.name = 'lit';
      m.userData.shared = true;
      owner.add(m);
    }
    const glow = pieces.filter((p) => p.glow);
    if (!glow.length) continue;
    const ranks = [...new Set(glow.map((p) => p.lum))].sort((a, b) => a - b);
    for (const p of glow) {
      const n = p.geometry.getAttribute('position').count;
      p.geometry.setAttribute(GLOW_RANK, new Float32BufferAttribute(new Float32Array(n).fill(ranks.indexOf(p.lum)), 1));
    }
    const geo = merge(glow);
    // Origin at the base of the flame, so it can flicker (scale) in place.
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const base = new Vector3((bb.min.x + bb.max.x) / 2, bb.min.y, (bb.min.z + bb.max.z) / 2);
    geo.translate(-base.x, -base.y, -base.z);
    const m = new Mesh(geo, glowMaterial);
    m.name = 'glow';
    m.userData.shared = true;
    m.position.copy(base);
    owner.add(m);
  }
  // Drop the emptied glTF groups.
  const empty: Object3D[] = [];
  scene.traverse((o) => {
    if (o !== scene && !(o as Mesh).isMesh && o.children.length === 0 && !pivots.includes(o.name)) empty.push(o);
  });
  for (const o of empty) o.removeFromParent();
  return scene;
}

/** Load and bake every prop model. */
export async function loadPropModels(): Promise<PropSet> {
  const loader = new GLTFLoader();
  const kinds = Object.keys(FILES) as PropKind[];
  const entries = await Promise.all(
    kinds.map(async (kind) => {
      const gltf = await loader.loadAsync(assetUrl(`props/${FILES[kind]}.glb`));
      const pivot = PIVOT[kind];
      const template = bake(gltf.scene, pivot ? [pivot] : []);
      const box = new Box3().setFromObject(template);
      const model: PropModel = {
        template,
        clip: gltf.animations[0] ?? null,
        size: box.getSize(new Vector3()),
        min: box.min.clone(),
      };
      return [kind, model] as const;
    }),
  );
  return new Map(entries);
}

type PoseProp = 'position' | 'quaternion' | 'scale';

/**
 * Puts a prop instance into its clip's pose at progress 0..1 (0 = rest, 1 = open/pulled/raised).
 * Lets the game play the artist's motion both ways and stop anywhere, without a mixer.
 */
export class PropPose {
  private readonly tracks: { node: Object3D; prop: PoseProp; interp: Interpolant }[] = [];
  private readonly t0: number = 0;
  private readonly t1: number = 0;
  private last = -1;

  constructor(root: Object3D, clip: AnimationClip | null) {
    if (!clip) return;
    let t0 = Infinity;
    let t1 = -Infinity;
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
      const node = root.getObjectByName(nodeName);
      if (!node || !['position', 'quaternion', 'scale'].includes(propertyName)) continue;
      this.tracks.push({ node, prop: propertyName as PoseProp, interp: (track as KeyframeTrack & { createInterpolant(): Interpolant }).createInterpolant() });
      t0 = Math.min(t0, track.times[0]);
      t1 = Math.max(t1, track.times[track.times.length - 1]);
    }
    if (this.tracks.length) {
      this.t0 = t0;
      this.t1 = t1;
    }
  }

  set(p: number): void {
    const k = Math.min(1, Math.max(0, p));
    if (k === this.last) return;
    this.last = k;
    const t = this.t0 + k * (this.t1 - this.t0);
    for (const tr of this.tracks) {
      const v = tr.interp.evaluate(t) as unknown as ArrayLike<number>;
      (tr.node[tr.prop] as Vector3 | Quaternion).fromArray(v as number[]);
    }
  }
}
