import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASE_ITEMS } from '../src/game/items';
import { ITEM_MODELS } from '../src/render/itemModelIndex';

const DIR = resolve(__dirname, '../public/assets/items3d');

interface Gltf {
  asset: { version: string };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; children?: number[]; translation?: number[]; scale?: number[]; rotation?: number[]; matrix?: number[] }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials: {
    pbrMetallicRoughness?: { baseColorTexture?: { index: number }; metallicRoughnessTexture?: unknown };
    emissiveTexture?: { index: number };
  }[];
  textures: { source: number; sampler?: number }[];
  images: { bufferView?: number; uri?: string; mimeType?: string }[];
  accessors: { componentType: number; normalized?: boolean; type: string; count: number; bufferView?: number }[];
  buffers: { byteLength: number; uri?: string }[];
  animations?: unknown[];
  skins?: unknown[];
}

/** Split a .glb into its JSON and binary chunks (and check the container). */
function readGlb(file: string): { gltf: Gltf; bin: number } {
  const b = readFileSync(file);
  expect(b.toString('ascii', 0, 4), file).toBe('glTF');
  expect(b.readUInt32LE(4), file).toBe(2);
  expect(b.readUInt32LE(8), file).toBe(b.length);
  const jsonLen = b.readUInt32LE(12);
  expect(b.toString('ascii', 16, 20)).toBe('JSON');
  const gltf = JSON.parse(b.toString('utf8', 20, 20 + jsonLen)) as Gltf;
  const at = 20 + jsonLen;
  expect(b.toString('ascii', at + 4, at + 8)).toBe('BIN\0');
  return { gltf, bin: b.readUInt32LE(at) };
}

const SHORT = 5122;
const BYTE = 5120;
const UNSIGNED_SHORT = 5123;

describe('item models', () => {
  const ids = Object.keys(ITEM_MODELS);

  it('every item on the icon sheets has its model', () => {
    const sheets = JSON.parse(readFileSync('art/icon_sheets.json', 'utf8')) as { sheets: { icons: { id: string }[] }[] };
    const onSheets = sheets.sheets.flatMap((s) => s.icons.map((i) => i.id));
    expect(onSheets.length).toBe(180);
    for (const id of onSheets) expect(ITEM_MODELS[id], id).toBeDefined();
  });

  it('every model is an item of the catalogue, with its icon', () => {
    const icons = new Set(BASE_ITEMS.map((d) => d.icon));
    for (const id of ids) {
      expect(icons.has(id), id).toBe(true);
      expect(existsSync(`public/assets/items/${id}.png`), id).toBe(true);
    }
  });

  it('the index and the folder list the same models', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
    expect(files.sort()).toEqual([...ids].sort());
  });

  it('bounds are sane: a ring to a tower shield, the grip inside or near the model', () => {
    for (const [id, m] of Object.entries(ITEM_MODELS)) {
      const size = m.max.map((v, k) => v - m.min[k]);
      for (const s of size) expect(s, id).toBeGreaterThan(0);
      expect(Math.max(...size), id).toBeGreaterThan(0.02);
      expect(Math.max(...size), id).toBeLessThan(2.6);
      // The origin (grip or base) lies within the model's box, give or take a few voxels.
      for (let k = 0; k < 3; k++) {
        expect(m.min[k], id).toBeLessThan(0.05);
        expect(m.max[k], id).toBeGreaterThan(-0.05);
      }
    }
  });

  it('every file is a self-contained, quantized glTF the game can draw', () => {
    for (const id of ids) {
      const { gltf, bin } = readGlb(resolve(DIR, `${id}.glb`));
      const where = `${id}.glb`;
      expect(gltf.asset.version, where).toBe('2.0');
      expect(gltf.extensionsRequired ?? [], where).toEqual(['KHR_mesh_quantization']);
      expect(gltf.extensionsUsed ?? [], where).toEqual(['KHR_mesh_quantization']);
      expect(gltf.animations ?? [], where).toHaveLength(0);
      expect(gltf.skins ?? [], where).toHaveLength(0);
      expect(gltf.buffers, where).toHaveLength(1);
      expect(gltf.buffers[0].uri, where).toBeUndefined();
      expect(bin, where).toBeGreaterThanOrEqual(gltf.buffers[0].byteLength);
      // One material: a colour texture, maybe a glow texture; no metal/roughness map (unused).
      expect(gltf.materials, where).toHaveLength(1);
      const mat = gltf.materials[0];
      expect(mat.pbrMetallicRoughness?.baseColorTexture, where).toBeDefined();
      expect(mat.pbrMetallicRoughness?.metallicRoughnessTexture, where).toBeUndefined();
      expect(!!mat.emissiveTexture, where).toBe(!!ITEM_MODELS[id].emissive);
      for (const img of gltf.images) {
        expect(img.bufferView, where).toBeDefined();
        expect(img.mimeType, where).toBe('image/png');
      }
      // Triangles with quantized positions, normals and UVs.
      for (const mesh of gltf.meshes) {
        expect(mesh.primitives, where).toHaveLength(1);
        const prim = mesh.primitives[0];
        expect(prim.mode ?? 4, where).toBe(4);
        const a = (name: string) => gltf.accessors[prim.attributes[name]];
        expect([a('POSITION').componentType, a('POSITION').normalized], where).toEqual([SHORT, true]);
        expect([a('NORMAL').componentType, a('NORMAL').normalized], where).toEqual([BYTE, true]);
        expect([a('TEXCOORD_0').componentType, a('TEXCOORD_0').normalized], where).toEqual([UNSIGNED_SHORT, true]);
      }
      // Mesh nodes carry the dequantizing scale; names are unique (the game finds sparks by name).
      const names: string[] = [];
      for (const node of gltf.nodes) {
        expect(node.matrix, where).toBeUndefined();
        if (node.mesh === undefined) continue;
        expect(node.scale, where).toBeDefined();
        expect(node.rotation, where).toBeUndefined();
        names.push(node.name ?? '');
      }
      expect(new Set(names).size, where).toBe(names.length);
      const fx = names.filter((n) => /_(FX|Sparks)$/.test(n));
      expect(fx.length > 0, where).toBe(!!ITEM_MODELS[id].fx);
      expect(names.filter((n) => /_(A|B)$/.test(n)).length === 2, where).toBe(!!ITEM_MODELS[id].pair);
    }
  });
});
