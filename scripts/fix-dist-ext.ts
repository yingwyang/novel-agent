import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKGS = resolve(dirname(fileURLToPath(import.meta.url)), '../packages');

function walk(dir: string, hit: () => void) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { walk(p, hit); continue; }
    if (!/\.(js|d\.ts)$/.test(f)) continue;
    let s = readFileSync(p, 'utf8');
    const before = s;
    // 只改相对导入里的 .ts 后缀
    s = s.replace(/(from\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2');
    s = s.replace(/(import\(['"]\.{1,2}\/[^'"]+)\.ts(['"]\))/g, '$1.js$2');
    if (s !== before) { writeFileSync(p, s, 'utf8'); hit(); }
  }
}

let n = 0;
for (const pkg of readdirSync(PKGS)) {
  const dist = join(PKGS, pkg, 'dist');
  if (!existsSync(dist)) continue;
  walk(dist, () => { n++; });
}
console.log('重写后缀的文件数:', n);
