/**
 * 建工作区：每本书一个目录，带 sessions / memory / workflows 三个子目录。
 * 为示例库初始化标准工作区。
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOME = process.env.NOVEL_HOME || resolve(ROOT, '..', 'books');

const SUBDIRS = ['sessions', 'memory', 'workflows'];

function ensureBook(dirName, dbSource) {
  const full = path.join(HOME, dirName);
  fs.mkdirSync(full, { recursive: true });
  for (const s of SUBDIRS) fs.mkdirSync(path.join(full, s), { recursive: true });
  const dest = path.join(full, 'book.db');
  if (dbSource && fs.existsSync(dbSource) && !fs.existsSync(dest)) {
    fs.copyFileSync(dbSource, dest);
    console.log('  ' + dirName + ' ← ' + dbSource);
  } else {
    console.log('  ' + dirName + (fs.existsSync(dest) ? '（已存在，跳过）' : '（空目录）'));
  }
}

fs.mkdirSync(HOME, { recursive: true });
console.log('工作区:', HOME);

ensureBook('01-示例书', path.join(ROOT, 'data', 'dev.db'));
console.log('完成');
