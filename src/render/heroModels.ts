import {
  type AnimationClip,
  Box3,
  DoubleSide,
  FrontSide,
  type Group,
  type Mesh,
  MeshLambertMaterial,
  type MeshStandardMaterial,
  NearestFilter,
  type Object3D,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl } from './assets';

/** The party's own 3D heroes (art/heroes): rigged, with Idle, Walk_InPlace and Interact clips. */
const FILES: Readonly<Record<string, string>> = {
  torvik: 'Torvink',
  isolde: 'Isolde',
  lioren: 'Lioren',
  aldric: 'Aldric',
};

export interface HeroModel {
  /** The model: metres, soles on y = 0, facing +Z. One per hero (the party is never cloned). */
  scene: Group;
  idle: AnimationClip;
  walk: AnimationClip;
  interact: AnimationClip;
  /** Bounding box height in the rest pose (with hat or horns). */
  height: number;
  /** Hand and back sockets (glTF names `socket_hand.R` etc., dots dropped by the loader). */
  sockets: { handR: Object3D; handL: Object3D; back: Object3D };
}

/**
 * Lit colour (linear) above this starts to roll off instead of clipping: a hero brushing past a
 * wall torch glows warm but keeps the detail of the armour and the cloth.
 */
const HIGHLIGHT_KNEE = 0.62;

/** Roll the brightest channel off smoothly towards 1, keeping the hue (no burnt yellow-white). */
export function softHighlights(material: MeshLambertMaterial): void {
  const k = HIGHLIGHT_KNEE.toFixed(2);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        float peak = max( max( outgoingLight.r, outgoingLight.g ), outgoingLight.b );
        if ( peak > ${k} ) {
          float over = ( peak - ${k} ) / ( 1.0 - ${k} );
          outgoingLight *= ( ${k} + ( 1.0 - ${k} ) * ( 1.0 - exp( -over ) ) ) / peak;
        }
      }
      #include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => 'hero-soft-highlights';
}

export function hasHeroModel(heroId: string): boolean {
  return heroId in FILES;
}

function clip(clips: AnimationClip[], name: string, file: string): AnimationClip {
  const c = clips.find((a) => a.name === name);
  if (!c) throw new Error(`${file}: clip ${name} missing`);
  return c;
}

/** Load the models of the given heroes (ids from HEROES), keyed by hero id. */
export async function loadHeroModels(ids: readonly string[]): Promise<Map<string, HeroModel>> {
  const loader = new GLTFLoader();
  const entries = await Promise.all(
    ids.filter(hasHeroModel).map(async (id) => {
      const file = FILES[id];
      const gltf = await loader.loadAsync(assetUrl(`heroes/${file}.glb`));
      const scene = gltf.scene;
      scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as MeshStandardMaterial;
        const map = src.map;
        if (map) {
          map.colorSpace = SRGBColorSpace;
          // Palette textures: keep the flat colour blocks crisp up close.
          map.magFilter = NearestFilter;
        }
        // Same lighting model as the dungeon and the monsters (the palette has no use for PBR).
        const material = new MeshLambertMaterial({ map, side: src.side === DoubleSide ? DoubleSide : FrontSide });
        softHighlights(material);
        mesh.material = material;
        src.dispose();
        // Animated limbs leave the bind-pose bounds; heroes are always in front of the camera.
        mesh.frustumCulled = false;
      });
      const find = (name: string) => {
        const o = scene.getObjectByName(name);
        if (!o) throw new Error(`${file}: node ${name} missing`);
        return o;
      };
      const size = new Box3().setFromObject(scene).getSize(new Vector3());
      const model: HeroModel = {
        scene,
        idle: clip(gltf.animations, 'Idle', file),
        walk: clip(gltf.animations, 'Walk_InPlace', file),
        interact: clip(gltf.animations, 'Interact', file),
        height: size.y,
        sockets: { handR: find('socket_handR'), handL: find('socket_handL'), back: find('socket_back') },
      };
      return [id, model] as const;
    }),
  );
  return new Map(entries);
}
