import {
  LinearMipmapLinearFilter,
  NearestFilter,
  NearestMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
} from 'three';
import { TEXTURE_IDS, type TextureId } from '../world/tiles';

export interface SurfaceTextures {
  map: Texture;
  normal: Texture;
}

export type TextureSet = ReadonlyMap<TextureId, SurfaceTextures>;

export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}assets/${path}`;
}

/** Load colour + normal maps for every surface texture. */
export async function loadSurfaceTextures(onProgress: (done: number, total: number) => void): Promise<TextureSet> {
  const loader = new TextureLoader();
  const total = TEXTURE_IDS.length * 2;
  let done = 0;
  const tick = <T>(t: T): T => {
    onProgress(++done, total);
    return t;
  };
  const entries = await Promise.all(
    TEXTURE_IDS.map(async (id) => {
      const [map, normal] = await Promise.all([
        loader.loadAsync(assetUrl(`textures/${id}.png`)).then(tick),
        loader.loadAsync(assetUrl(`textures/${id}_n.png`)).then(tick),
      ]);
      for (const t of [map, normal]) {
        t.wrapS = t.wrapT = RepeatWrapping;
        t.magFilter = NearestFilter;
        t.anisotropy = 4;
      }
      // Crisp texels up close, but mip-mapped in the distance to avoid shimmering.
      map.minFilter = NearestMipmapLinearFilter;
      map.colorSpace = SRGBColorSpace;
      normal.minFilter = LinearMipmapLinearFilter;
      normal.colorSpace = NoColorSpace;
      return [id, { map, normal }] as const;
    }),
  );
  return new Map(entries);
}
