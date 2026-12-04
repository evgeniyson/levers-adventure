import {
  type AnimationClip,
  Bone,
  Box3,
  type BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  NearestFilter,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MonsterKind } from '../game/monsters';
import { assetUrl } from './assets';

type ClipRole = 'idle' | 'walk' | 'attack' | 'hurt' | 'death' | 'aggro';

interface ModelConfig {
  /** Target height in metres (cells are 2 m, ceilings 2 m high). */
  height: number;
  /** Never wider/deeper than this, metres (keeps big models inside corridors). */
  maxWidth: number;
  /** Rotation that turns the model's face toward +Z (its front in our scene). */
  yaw: number;
  /** Animation clips by role, matched against clip names. */
  clips: Partial<Record<ClipRole, RegExp>>;
  /** Self-illumination from its own texture so very dark models read in the dungeon. */
  glow?: number;
}

/** Per-model fixes: Sketchfab exports face different ways and come in wildly different scales. */
const CONFIG: Record<MonsterKind, ModelConfig> = {
  rat: { height: 0.42, maxWidth: 0.9, yaw: Math.PI / 2, clips: { idle: /stand/i } },
  slime: { height: 1.0, maxWidth: 1.5, yaw: -Math.PI / 2, clips: { idle: /^idle$/ }, glow: 0.55 },
  cultist: { height: 1.7, maxWidth: 1.2, yaw: Math.PI, clips: {} },
  zombie: { height: 1.8, maxWidth: 1.9, yaw: Math.PI, clips: { idle: /\.idle$/, walk: /\.walk$/, attack: /\.attack$/, aggro: /\.target$/ } },
  skeleton: {
    height: 1.78,
    maxWidth: 1.8,
    yaw: 0,
    clips: { idle: /^Idle/, walk: /^Combat Run/, attack: /^Warrior Heavy Attack/, hurt: /^Stunned/, death: /^Death/ },
  },
  troll: { height: 1.92, maxWidth: 1.8, yaw: Math.PI, clips: {}, glow: 0.12 },
  spider: { height: 1.2, maxWidth: 1.8, yaw: Math.PI, clips: {} },
  succubus: {
    height: 1.95,
    maxWidth: 1.9,
    yaw: Math.PI,
    clips: { idle: /^idle$/, walk: /^walk$/, attack: /^attack$/, death: /^death$/, aggro: /^spawn$/ },
  },
};

export interface MonsterModel {
  /** Normalised model: feet on y=0, centred, facing +Z. Clone per monster. */
  template: Group;
  clips: Partial<Record<ClipRole, AnimationClip>>;
  /** Size after normalisation (for hitboxes). */
  size: Vector3;
}

/** Swap PBR materials for cheap Lambert ones (consistent with the dungeon, fast on phones). */
function toLambert(m: Material, glow: number): MeshLambertMaterial {
  const s = m as MeshStandardMaterial;
  if (s.map) {
    s.map.magFilter = NearestFilter;
    s.map.minFilter = NearestFilter;
    s.map.generateMipmaps = false;
  }
  const hasGlowMap = !!s.emissiveMap;
  return new MeshLambertMaterial({
    map: s.map ?? null,
    color: s.color,
    // Unlit (KHR_materials_unlit) materials have no emissive colour at all.
    emissive: !glow ? (s.emissive ?? 0x000000) : hasGlowMap ? s.emissive : new Color().setScalar(glow),
    emissiveMap: s.emissiveMap ?? (glow ? s.map ?? null : null),
    emissiveIntensity: s.emissiveIntensity ?? 1,
    alphaTest: s.alphaTest || (s.transparent ? 0.5 : 0),
    side: s.side,
  });
}

/**
 * Sketchfab/Blockbench models animate a tree of nodes, each with its own little mesh — hundreds
 * of draw calls per monster. Re-express the tree as bones and merge all meshes per material
 * into skinned meshes (every vertex rigidly bound to its node). Same animations, ~1 draw call
 * per material.
 */
function bakeToSkinned(template: Group): void {
  const inner = template.children[0];
  template.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  let ok = true;
  inner.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material) || (mesh as SkinnedMesh).isSkinnedMesh) ok = false;
    meshes.push(mesh);
  });
  if (!ok || meshes.length < 4) return;

  const bones: Bone[] = [];
  const boneIndex = new Map<Object3D, number>();
  const mirror = (node: Object3D, parent: Bone | null): Bone => {
    const b = new Bone();
    b.name = node.name;
    b.position.copy(node.position);
    b.quaternion.copy(node.quaternion);
    b.scale.copy(node.scale);
    boneIndex.set(node, bones.length);
    bones.push(b);
    parent?.add(b);
    for (const c of node.children) mirror(c, b);
    return b;
  };
  const rootBone = mirror(inner, null);

  const rootInv = new Matrix4().copy(template.matrixWorld).invert();
  const byMaterial = new Map<Material, BufferGeometry[]>();
  for (const mesh of meshes) {
    const g = mesh.geometry.clone();
    g.applyMatrix4(new Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld));
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    const idx = boneIndex.get(mesh)!;
    g.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(n * 4).map((_, i) => (i % 4 === 0 ? idx : 0)), 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const list = byMaterial.get(mesh.material as Material) ?? [];
    list.push(g);
    byMaterial.set(mesh.material as Material, list);
  }
  const merged: [Material, BufferGeometry][] = [];
  for (const [mat, geos] of byMaterial) {
    // Merge only attributes every part has; make indexing consistent.
    const names = Object.keys(geos[0].attributes).filter((a) => geos.every((g) => g.getAttribute(a)));
    const indexed = geos.every((g) => g.index);
    const clean = geos.map((g) => {
      const c = indexed ? g : g.toNonIndexed();
      for (const a of Object.keys(c.attributes)) if (!names.includes(a)) c.deleteAttribute(a);
      return c;
    });
    const m = mergeGeometries(clean, false);
    if (!m) return; // incompatible parts: keep the original hierarchy
    merged.push([mat, m]);
  }

  template.remove(inner);
  template.add(rootBone);
  const skeleton = new Skeleton(bones);
  for (const [mat, geo] of merged) {
    const sm = new SkinnedMesh(geo, mat);
    sm.frustumCulled = false;
    template.add(sm);
  }
  template.updateMatrixWorld(true);
  for (const c of template.children) if ((c as SkinnedMesh).isSkinnedMesh) (c as SkinnedMesh).bind(skeleton);
}

async function loadOne(loader: GLTFLoader, kind: MonsterKind): Promise<MonsterModel> {
  const cfg = CONFIG[kind];
  const gltf = await loader.loadAsync(assetUrl(`models/${kind}.glb`));
  const inner = gltf.scene;
  // One Lambert material per source material, so parts sharing a texture merge into one mesh.
  const converted = new Map<Material, MeshLambertMaterial>();
  const convert = (m: Material) => {
    let c = converted.get(m);
    if (!c) converted.set(m, (c = toLambert(m, cfg.glow ?? 0)));
    return c;
  };
  inner.traverse((o: Object3D) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
    mesh.frustumCulled = false; // animated parts move outside their static bounds
  });
  inner.rotation.y = cfg.yaw;
  const template = new Group();
  template.add(inner);
  template.updateMatrixWorld(true);
  let box = new Box3().setFromObject(template);
  const raw = box.getSize(new Vector3());
  const scale = Math.min(cfg.height / raw.y, cfg.maxWidth / Math.max(raw.x, raw.z));
  inner.scale.setScalar(scale);
  template.updateMatrixWorld(true);
  box = new Box3().setFromObject(template);
  const centre = box.getCenter(new Vector3());
  inner.position.set(-centre.x, -box.min.y, -centre.z);
  template.updateMatrixWorld(true);
  const size = box.getSize(new Vector3());
  // Debug escape hatch: ?nobake keeps the original node tree (for comparing visuals).
  if (!new URLSearchParams(location.search).has('nobake')) bakeToSkinned(template);
  const clips: Partial<Record<ClipRole, AnimationClip>> = {};
  for (const [role, re] of Object.entries(cfg.clips) as [ClipRole, RegExp][]) {
    const clip = gltf.animations.find((a) => re.test(a.name));
    if (clip) clips[role] = clip;
  }
  return { template, clips, size };
}

/** Load every monster model the level needs. */
export async function loadMonsterModels(kinds: Iterable<MonsterKind>): Promise<Map<MonsterKind, MonsterModel>> {
  const loader = new GLTFLoader();
  const list = [...new Set(kinds)];
  const models = await Promise.all(list.map((k) => loadOne(loader, k)));
  return new Map(list.map((k, i) => [k, models[i]]));
}
