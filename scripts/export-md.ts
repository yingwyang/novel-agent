import { openDb } from '../src/shared/db.ts';
import { writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = process.env.NOVEL_OUT || '';
const VOLUME = process.env.NOVEL_VOLUME || '第一卷';
const db = openDb(process.env.NOVEL_DB || resolve(ROOT, 'data/novel.db'));

if (!TARGET) {
  console.error('需要 NOVEL_OUT（导出目标 md 路径）');
  console.error('可选：NOVEL_VOLUME（卷标题，默认「第一卷」）、NOVEL_DB（默认 data/novel.db）');
  process.exit(1);
}

const rows = db.prepare('SELECT c.title, v.content FROM chapters c JOIN chapter_versions v ON v.id=c.current_version_id ORDER BY c.ord').all() as any[];

if (existsSync(TARGET)) {
  const bak = TARGET.replace(/\.md$/, '.bak-' + Date.now() + '.md');
  copyFileSync(TARGET, bak);
  console.log('已备份原文件 →', bak);
}

const NL = String.fromCharCode(10);
let out = '# ' + VOLUME + NL + NL;
for (const r of rows) {
  out += '# ' + r.title + NL + NL + r.content.trim() + NL + NL + '---' + NL + NL;
}
writeFileSync(TARGET, out, 'utf8');
console.log('导出完成：' + rows.length + ' 章');
console.log('文件大小:', out.length, '字符');
