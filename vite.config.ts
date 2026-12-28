import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { toFirefoxManifest } from './scripts/firefox-manifest.mjs';

const FIREFOX_OUT_DIR = 'dist-firefox';

/** public/manifest.json is the Chrome one. The Firefox package gets an adapted copy. */
const firefoxManifest: Plugin = {
  name: 'puncta-firefox-manifest',
  closeBundle() {
    const manifest = toFirefoxManifest(JSON.parse(readFileSync('public/manifest.json', 'utf8')));
    writeFileSync(`${FIREFOX_OUT_DIR}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  },
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), mode === 'firefox' && firefoxManifest],
  base: './',
  build: {
    outDir: mode === 'firefox' ? FIREFOX_OUT_DIR : 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@tiptap') || id.includes('prosemirror')) {
            return 'editor';
          }
          if (id.includes('node_modules/react')) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    globals: true,
  },
}));
