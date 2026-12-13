#!/usr/bin/env node
/**
 * Pictures of the 3D item models for inventory icons, for items whose icon sheet has no drawing.
 *
 * Run:  node scripts/render_item_icons.mjs [id ...]      (no ids: every model in items3d)
 * Then: python3 -I scripts/process_assets.py items
 *
 * Writes art/renders/<id>.png: 512 px, transparent, lit from the top left like the drawn icons,
 * in the same poses (long things on the diagonal, the rest upright and turned a little).
 * process_assets.py makes icons of them only where no drawing exists: an item_<id> picture or
 * its sheet_NN always wins. Needs Playwright's Chromium (`require('playwright')`).
 */
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'art', 'renders');
const MODELS = join(ROOT, 'public', 'assets', 'items3d');
const SIZE = 512;

/** Pose by family: turn about the item's own up axis, tilt towards the camera, roll in the picture. */
const deg = Math.PI / 180;
const UPRIGHT = { turn: -24, tilt: 10, roll: 0 };
const POSES = {
  // Long things lie on the icon's diagonal: grip bottom left, tip top right.
  long: { turn: -22, tilt: 0, roll: -45 },
  bow: { turn: -18, tilt: 0, roll: -45 },
  scroll: { turn: -18, tilt: 8, roll: 0 },
  boots: { turn: -38, tilt: 14, roll: 0 },
  ring: { turn: -22, tilt: 16, roll: 0 },
  amulet: { turn: -16, tilt: 6, roll: 0 },
  cloak: { turn: -18, tilt: 6, roll: 0 },
  plate: { turn: -20, tilt: 6, roll: 0 },
  shield: { turn: -20, tilt: 6, roll: 0 },
  // Low slabs (ingots): from higher up, so the top face shows.
  slab: { turn: -28, tilt: 34, roll: 0 },
};
const FAMILY_POSE = {
  sword: 'long', greatsword: 'long', axe: 'long', greataxe: 'long', hammer: 'long', maul: 'long', mace: 'long',
  spear: 'long', pickaxe: 'long', staff: 'long', dagger: 'long', parry: 'long', knives: 'long', throwing_axe: 'long',
  wand: 'long', crossbow: 'long', bow: 'bow', longbow: 'bow', scroll: 'scroll', boots: 'boots', ring: 'ring',
  amulet: 'amulet', cloak: 'cloak', robe: 'cloak', plate: 'plate', jerkin: 'plate', shield: 'shield', buckler: 'shield',
  ingot: 'slab',
};

/** Single items that need a pose of their own. */
const ITEM_POSES = {
  // Flat soles: seen from above, or they are a sliver.
  sandals: { turn: -32, tilt: 52, roll: 0 },
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.json': 'application/json' };

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
</head><body style="margin:0;background:transparent"><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const SIZE = ${SIZE};
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x000000, 0);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.AmbientLight(0xffffff, 0.62 * Math.PI));
const key = new THREE.DirectionalLight(0xfff4e6, 0.95 * Math.PI);
key.position.set(-1.2, 1.6, 2);
scene.add(key);
const fill = new THREE.DirectionalLight(0xdfe6ff, 0.28 * Math.PI);
fill.position.set(1.5, -0.3, 1);
scene.add(fill);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
camera.position.set(0, 0, 50);
const loader = new GLTFLoader();
window.renderIcon = async (url, pose) => {
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    for (const t of [src.map, src.emissiveMap]) if (t) { t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; }
    o.material = new THREE.MeshLambertMaterial({
      map: src.map, emissiveMap: src.emissiveMap, emissive: src.emissiveMap ? src.emissive.clone() : new THREE.Color(0),
      side: THREE.DoubleSide,
    });
  });
  const holder = new THREE.Group();
  holder.add(model);
  // Turn about the item's up axis, then tilt it towards the camera, then roll it in the picture.
  holder.rotation.set(pose.tilt, pose.turn, pose.roll, 'ZXY');
  scene.add(holder);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  const half = Math.max(s.x, s.y) / 2 * 1.06;
  camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
  camera.position.set(c.x, c.y, box.max.z + 10);
  camera.near = 1; camera.far = s.z + 20;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const png = renderer.domElement.toDataURL('image/png');
  scene.remove(holder);
  model.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.emissiveMap?.dispose(); o.material.dispose(); } });
  return png;
};
window.ready = true;
</script></body></html>`;

function serve() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
      return;
    }
    // Only three.js and the item models are served.
    const file = normalize(join(ROOT, path));
    const allowed = [join(ROOT, 'node_modules', 'three') + sep, MODELS + sep];
    if (!allowed.some((a) => file.startsWith(a))) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

async function main() {
  const manifest = JSON.parse(await readFile(join(ROOT, 'art', 'item_manifest.json'), 'utf8'));
  const family = Object.fromEntries(manifest.map((i) => [i.id, i.family]));
  const all = (await readdir(MODELS)).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((id) => !all.includes(id));
  if (unknown.length) throw new Error(`no model for ${unknown.join(', ')}`);
  const ids = wanted.length ? wanted : all;

  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');
  const server = await serve();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready === true);
    await mkdir(OUT, { recursive: true });
    for (const id of ids) {
      const p = ITEM_POSES[id] ?? POSES[FAMILY_POSE[family[id]]] ?? UPRIGHT;
      const pose = { turn: p.turn * deg, tilt: p.tilt * deg, roll: p.roll * deg };
      const url = await page.evaluate(([u, q]) => window.renderIcon(u, q), [`/public/assets/items3d/${id}.glb`, pose]);
      await writeFile(join(OUT, `${id}.png`), Buffer.from(url.split(',')[1], 'base64'));
      process.stdout.write(`${id} `);
    }
    process.stdout.write('\n');
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(`${ids.length} renders in ${OUT}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
