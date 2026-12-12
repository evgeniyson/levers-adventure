import { defineConfig } from 'vitest/config';

/** Build stamp shown on the title screen and in error reports (UTC). */
const BUILD = new Date().toISOString().slice(0, 16).replace('T', ' ');

export default defineConfig({
  base: './',
  define: {
    __BUILD__: JSON.stringify(BUILD),
  },
  build: {
    target: 'es2022',
    assetsDir: 'bundle',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
