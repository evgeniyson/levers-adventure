import {
  Box3,
  Color,
  DoubleSide,
  FrontSide,
  Group,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  NearestFilter,
  NearestMipmapLinearFilter,
  type Object3D,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type Family, item } from '../game/items';
import { assetUrl } from './assets';
import { softHighlights } from './heroModels';
import { ITEM_MODELS, type ItemModelInfo } from './itemModelIndex';

/** Families drawn lying on the icon's diagonal (grip bottom left, tip top right). */
const LONG: ReadonlySet<Family> = new Set([
  'sword', 'greatsword', 'axe', 'greataxe', 'hammer', 'maul', 'mace', 'spear', 'pickaxe', 'staff',
  'dagger', 'parry', 'knives', 'throwing_axe', 'wand', 'bow', 'longbow', 'crossbow',
]);

/** Floor items: the longest side, metres (relative sizes kept between these). */
const FLOOR_MIN = 0.3;
const FLOOR_MAX = 0.62;

const FX_NAME = /_(FX|Sparks)$/;

const NO_MODEL = Promise.resolve(false);
/** A model that failed to load is asked for again after this long. */
const RETRY_MS = 20000;

/** The model of an item (generated variants share their base item's), or null. */
function modelKey(id: string): string | null {
  const icon = item(id).icon;
  return icon in ITEM_MODELS ? icon : null;
}

/** Longest side of a model, metres. */
export function modelExtent(info: ItemModelInfo): number {
  return Math.max(info.max[0] - info.min[0], info.max[1] - info.min[1], info.max[2] - info.min[2]);
}

interface Template {
  scene: Group;
  info: ItemModelInfo;
}

/**
 * The voxel item models (public/assets/items3d), loaded on demand and shared: every placed copy
 * reuses the template's geometry and materials (`userData.shared`, never disposed by a floor).
 * Body parts are lit like the heroes; the separate spark and flame meshes glow and twinkle.
 */
export class ItemModels {
  private readonly loader = new GLTFLoader();
  /** One load per model: resolves true once loaded (`loaded` has it), false if it failed. */
  private readonly loading = new Map<string, Promise<boolean>>();
  private readonly loaded = new Map<string, Template>();
  /** Spark materials, each twinkling at its own pace. */
  private readonly sparks: { material: MeshBasicMaterial; phase: number }[] = [];

  /** Does the item have a 3D model? */
  has(id: string): boolean {
    return modelKey(id) !== null;
  }

  /** Model facts (bounds) for an item with a model. */
  info(id: string): ItemModelInfo | null {
    const key = modelKey(id);
    return key ? ITEM_MODELS[key] : null;
  }

  /** Load an item's model once (resolves false without a model or when it fails to load). */
  request(id: string): Promise<boolean> {
    const key = modelKey(id);
    if (!key) return NO_MODEL;
    let p = this.loading.get(key);
    if (!p) {
      p = this.loader
        .loadAsync(assetUrl(`items3d/${key}.glb`))
        .then((gltf) => {
          this.loaded.set(key, { scene: this.prepare(gltf.scene), info: ITEM_MODELS[key] });
          return true;
        })
        .catch((e: unknown) => {
          // The icon stands in meanwhile; try again a little later (a dropped connection).
          console.warn(`item model ${key}:`, e);
          setTimeout(() => this.loading.delete(key), RETRY_MS);
          return false;
        });
      this.loading.set(key, p);
    }
    return p;
  }

  /** Is the model ready to place now? */
  ready(id: string): boolean {
    const key = modelKey(id);
    return !!key && this.loaded.has(key);
  }

  /** A copy of the model in its own frame (metres, +Y along the item, +Z its picture side, origin at the grip). */
  instance(id: string): Group | null {
    const key = modelKey(id);
    const t = key ? this.loaded.get(key) : undefined;
    return t ? (t.scene.clone(true) as Group) : null;
  }

  /**
   * A copy posed for the floor, centred on its middle: long things on the icon's diagonal, the
   * rest upright; scaled so its longest side is between FLOOR_MIN and FLOOR_MAX.
   * Returns the half height too (to keep it off the floor).
   */
  floorInstance(id: string): { object: Group; halfHeight: number } | null {
    const model = this.instance(id);
    const info = this.info(id);
    if (!model || !info) return null;
    const extent = modelExtent(info);
    model.scale.setScalar(Math.min(FLOOR_MAX, Math.max(FLOOR_MIN, extent)) / extent);
    const family = item(id).family;
    if (family && LONG.has(family)) model.rotation.z = -Math.PI / 4;
    return centred(model);
  }

  /** A copy for a throw (a bomb, an axe, knives): life-size, centred on its middle. */
  thrownInstance(id: string): Group | null {
    const model = this.instance(id);
    return model ? centred(model).object : null;
  }

  /** Spark meshes twinkle (call once a frame). */
  update(time: number): void {
    for (const s of this.sparks) {
      s.material.opacity = 0.62 + 0.38 * Math.max(0, Math.sin(time * 5.3 + s.phase)) ** 2;
    }
  }

  private prepare(scene: Group): Group {
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as MeshStandardMaterial;
      for (const t of [src.map, src.emissiveMap]) if (t) pixelTexture(t);
      if (FX_NAME.test(mesh.name)) {
        // Sparks, flames, snowflakes: unlit, so they glow in the dark, and twinkling.
        const material = new MeshBasicMaterial({ map: src.map, transparent: true, depthWrite: false, side: DoubleSide });
        this.sparks.push({ material, phase: Math.random() * Math.PI * 2 });
        mesh.material = material;
        mesh.renderOrder = 1;
      } else {
        const material = new MeshLambertMaterial({
          map: src.map,
          emissiveMap: src.emissiveMap,
          emissive: src.emissiveMap ? src.emissive.clone() : new Color(0, 0, 0),
          side: src.side === DoubleSide ? DoubleSide : FrontSide,
        });
        softHighlights(material);
        mesh.material = material;
      }
      src.dispose();
      mesh.userData.shared = true;
    });
    return scene;
  }
}

/** Nearest texels up close (the voxel look), blended mip-maps far away. */
function pixelTexture(t: Texture): void {
  t.colorSpace = SRGBColorSpace;
  t.magFilter = NearestFilter;
  t.minFilter = NearestMipmapLinearFilter;
  t.needsUpdate = true;
}

/** Wrap a posed model so its bounding box centre sits at the origin. */
function centred(model: Group): { object: Group; halfHeight: number } {
  const holder = new Group();
  holder.add(model);
  holder.updateMatrixWorld(true);
  const box = new Box3().setFromObject(model);
  const c = box.getCenter(new Vector3());
  model.position.sub(c);
  return { object: holder, halfHeight: (box.max.y - box.min.y) / 2 };
}

/** Dispose a held or floor object, skipping the parts shared with a loaded model. */
export function disposeOwned(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    const mat = m.material as Material | Material[];
    for (const x of Array.isArray(mat) ? mat : [mat]) x.dispose();
  });
}
