import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: resolve(__dirname, 'packages/store/src/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    outDir: resolve(__dirname, 'packages/store/dist'),
    // 不能清空：tsc 先产 .d.ts，vite 后补 index.js
    emptyOutDir: false,
    minify: false,
    target: 'es2022',
    rollupOptions: { external: ['better-sqlite3', 'node:fs', 'node:path', 'node:url', 'node:crypto'] },
  },
});
