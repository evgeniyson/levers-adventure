#!/usr/bin/env node
// Writes art/item_manifest.json: every hand-made item with what its icon should show.
// Used by scripts/make_placeholders.py (placeholder icons) and the art prompt sheet.
// Run: node scripts/item_manifest.mjs
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const { BASE_ITEMS } = await server.ssrLoadModule('/src/game/items.ts');
  const keep = ['id', 'name', 'icon', 'family', 'slot', 'cls', 'tier', 'weight', 'element', 'material', 'twoHanded', 'thrown', 'unique', 'cursed', 'description'];
  const items = BASE_ITEMS.map((d) => Object.fromEntries(keep.filter((k) => d[k] !== undefined && d[k] !== null).map((k) => [k, d[k]])));
  writeFileSync(new URL('../art/item_manifest.json', import.meta.url), `${JSON.stringify(items, null, 1)}\n`);
  console.log(`item_manifest.json: ${items.length} items`);
} finally {
  await server.close();
}
