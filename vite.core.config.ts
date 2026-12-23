import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: resolve(__dirname, 'packages/core/src/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    outDir: resolve(__dirname, 'packages/core/dist'),
    emptyOutDir: false,
    minify: false,
    target: 'es2022',
    rollupOptions: { external: [] },
  },
});