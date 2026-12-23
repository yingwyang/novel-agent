import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/shared/db.ts';
import { importBook, importSkills, importCharacters } from '../src/shared/importer.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 路径全部从环境变量取，仓库里不含任何具体书稿路径
const DB_PATH = process.env.NOVEL_DB || resolve(ROOT, 'data/novel.db');
const BOOK = process.env.NOVEL_BOOK || '';
const SKILLS = process.env.NOVEL_SKILLS || '';
const CHARS = process.env.NOVEL_CHARS || '';
const PROJECT = process.env.NOVEL_PROJECT || '未命名';

if (!BOOK || !SKILLS || !CHARS) {
  console.error('需要三个环境变量：');
  console.error('  NOVEL_BOOK    正文 md（按「# 第X章」切章）');
  console.error('  NOVEL_SKILLS  技能总表 md');
  console.error('  NOVEL_CHARS   人物面板 md');
  console.error('可选：NOVEL_DB（默认 data/novel.db）、NOVEL_PROJECT（项目名）');
  process.exit(1);
}

mkdirSync(dirname(DB_PATH), { recursive: true });
const db = openDb(DB_PATH);

const book = importBook(db, BOOK, PROJECT);
console.log('正文:', JSON.stringify(book));

const sk = importSkills(db, SKILLS, book.projectId);
console.log('技能:', JSON.stringify(sk));

const ch = importCharacters(db, CHARS, book.projectId);
console.log('人物:', JSON.stringify(ch));

const q = (sql: string) => db.prepare(sql).all() as any[];
console.log('--- 校验 ---');
console.log('卷数:', q('SELECT COUNT(*) c FROM volumes')[0].c);
console.log('章数:', q('SELECT COUNT(*) c FROM chapters')[0].c);
console.log('技能数:', q('SELECT COUNT(*) c FROM skills')[0].c);
console.log('人物数:', q('SELECT COUNT(*) c FROM characters')[0].c);
console.log('前3章:', JSON.stringify(q('SELECT title, word_count FROM chapters ORDER BY ord LIMIT 3')));
console.log('技能分类前5:', JSON.stringify(q('SELECT category, COUNT(*) c FROM skills GROUP BY category ORDER BY c DESC LIMIT 5')));
