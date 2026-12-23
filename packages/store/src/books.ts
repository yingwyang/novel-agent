import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openStore, type Store } from './store.ts';

/**
 * 一本书 = 工作区下的一个目录：
 *
 *   <root>/01-示例书/
 *     book.db          章节 / 人物 / 设定 / 工作流
 *     sessions/        写作会话（哪一章、写到第几段、用的哪个工作流）
 *     memory/          上下文记忆（压缩后的摘要、伏笔账本）
 *     workflows/       该书专用工作流 JSON
 *
 * 目录名前缀序号保证排序稳定，改名不动序号。
 */
export interface BookMeta {
  dir: string;
  name: string;
  ord: number;
  chapters: number;
  words: number;
  characters: number;
  updated_at: number;
}

const BOOK_SUBDIRS = ['sessions', 'memory', 'workflows'] as const;

const DB_FILE = 'book.db';

function bookDirs(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => {
      const p = join(root, d);
      return statSync(p).isDirectory() && existsSync(join(p, DB_FILE));
    })
    .sort((a, b) => a.localeCompare(b, 'zh'));
}

function metaOf(root: string, dir: string): BookMeta {
  const full = join(root, dir);
  const store = openStore({ file: join(full, DB_FILE), backupBeforeMigrate: false });
  try {
    const b = store.bootstrap();
    return {
      dir,
      name: b.project.name || dir,
      ord: parseOrd(dir),
      chapters: b.chapters.length,
      words: b.chapters.reduce((a, c) => a + (c.word_count || 0), 0),
      characters: b.characters.length,
      updated_at: b.project.updated_at || 0,
    };
  } finally {
    store.close();
  }
}

function parseOrd(dir: string): number {
  const m = /^(\d+)/.exec(dir);
  return m ? Number(m[1]) : 9999;
}

/** 工作区里所有的书，按目录序号排序（不是按修改时间——用户要的是命名顺序）。 */
export function listBooks(root: string): BookMeta[] {
  return bookDirs(root).map((d) => metaOf(root, d));
}

export function sanitizeName(raw: string): string {
  return String(raw || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * 新建一本书。序号取现有最大值 +1，两位补零。
 * 目录里同时建好 sessions / memory / workflows，避免以后各自的写入口各猜一次路径。
 */
export function createBook(root: string, name: string): BookMeta & { path: string } {
  const clean = sanitizeName(name);
  if (!clean) throw new Error('书名不能为空');

  const existing = bookDirs(root);
  const maxOrd = existing.reduce((mx, d) => Math.max(mx, parseOrd(d)), 0);
  const ord = maxOrd + 1;
  const dir = String(ord).padStart(2, '0') + '-' + clean;
  const full = join(root, dir);

  if (existsSync(full)) throw new Error('目录已存在：' + dir);
  mkdirSync(join(full), { recursive: true });
  for (const sub of BOOK_SUBDIRS) mkdirSync(join(full, sub), { recursive: true });

  const store = openStore({ file: join(full, DB_FILE) });
  const now = Date.now();
  store.raw()
    .prepare('INSERT INTO projects (id,name,author,intro,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run('proj_' + now.toString(36), clean, '', '', now, now);
  store.close();

  return { ...metaOf(root, dir), path: full };
}

/** 打开一本书（调用方负责 close）。 */
export function openBook(root: string, dir: string): Store {
  const safe = dir.replace(/[\\/]/g, '');
  const full = resolve(root, safe);
  if (!full.startsWith(resolve(root))) throw new Error('非法目录');
  if (!existsSync(join(full, DB_FILE))) throw new Error('书不存在：' + safe);
  return openStore({ file: join(full, DB_FILE) });
}

export function bookPath(root: string, dir: string): string {
  return join(resolve(root), dir);
}

export { BOOK_SUBDIRS, DB_FILE };
