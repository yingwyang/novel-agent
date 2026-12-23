import { build } from 'esbuild';
import { rmSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/core');
const DIST = join(CORE, 'dist');

rmSync(DIST, { recursive: true, force: true });

// JS 单文件（零依赖，tree-shaken）
await build({
  entryPoints: [join(CORE, 'src/index.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  outfile: join(DIST, 'index.js'),
  logLevel: 'warning',
});

console.log('JS 打包完成');