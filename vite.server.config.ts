import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: resolve(__dirname, 'packages/server/src/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    outDir: resolve(__dirname, 'packages/server/dist'),
    emptyOutDir: false,
    minify: false,
    target: 'es2022',
    rollupOptions: {
      external: [
        '@novel-agent/core', '@novel-agent/store', 'better-sqlite3',
        'node:http', 'node:readline', 'node:fs', 'node:path', 'node:url', 'node:crypto',
      ],
    },
  },
});