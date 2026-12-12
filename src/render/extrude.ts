import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ALPHA_CUT = 128;

/**
 * Turn a pixel-art sprite into a thin voxel slab: textured front/back faces plus one
 * coloured side quad for every exposed pixel edge (the "Minecraft item" look).
 * Used for floor items now and for monsters drawn from front-view art later.
 */
export function extrudeSprite(texture: Texture, size: number, depth: number, glow = 0.18): Group {
  const img = texture.image as CanvasImageSource & { width: number; height: number };
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  const opaque = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && data[(j * w + i) * 4 + 3] >= ALPHA_CUT;

  const pos: number[] = [];
  const col: number[] = [];
  const c = new Color();
  const half = depth / 2;
  const quad = (a: number[], b: number[], cc: number[], d: number[]) => {
    pos.push(...a, ...b, ...cc, ...a, ...cc, ...d);
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!opaque(i, j)) continue;
      const o = (j * w + i) * 4;
      c.setRGB(data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, SRGBColorSpace).multiplyScalar(0.75);
      const x0 = (i / w - 0.5) * size;
      const x1 = ((i + 1) / w - 0.5) * size;
      const y1 = (0.5 - j / h) * size;
      const y0 = (0.5 - (j + 1) / h) * size;
      if (!opaque(i - 1, j)) quad([x0, y0, -half], [x0, y0, half], [x0, y1, half], [x0, y1, -half]);
      if (!opaque(i + 1, j)) quad([x1, y0, half], [x1, y0, -half], [x1, y1, -half], [x1, y1, half]);
      if (!opaque(i, j - 1)) quad([x0, y1, half], [x1, y1, half], [x1, y1, -half], [x0, y1, -half]);
      if (!opaque(i, j + 1)) quad([x0, y0, -half], [x1, y0, -half], [x1, y0, half], [x0, y0, half]);
    }
  }
  const edges = new BufferGeometry();
  edges.setAttribute('position', new Float32BufferAttribute(pos, 3));
  edges.setAttribute('color', new Float32BufferAttribute(col, 3));
  edges.computeVertexNormals();

  const group = new Group();
  group.add(new Mesh(edges, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })));
  const faceMat = new MeshLambertMaterial({
    map: texture,
    alphaTest: 0.5,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: glow,
  });
  // Front and back faces in one mesh (one draw call). The back face shows the picture mirrored,
  // like the real back of the slab: pixel i stays over its own side quads (a turned-around plane
  // would otherwise show an asymmetric icon, a sword say, pointing the other way).
  const front = new PlaneGeometry(size, size).translate(0, 0, half);
  const back = new PlaneGeometry(size, size).rotateY(Math.PI).translate(0, 0, -half);
  const uv = back.getAttribute('uv');
  for (let k = 0; k < uv.count; k++) uv.setX(k, 1 - uv.getX(k));
  group.add(new Mesh(mergeGeometries([front, back]), faceMat));
  front.dispose();
  back.dispose();
  return group;
}
