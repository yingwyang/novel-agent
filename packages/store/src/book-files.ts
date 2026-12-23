import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * 一本书目录里的文件层：memory/ 与 sessions/。
 *
 * 这两个目录是「工作流」与「对话窗口」的**共享上下文**：
 * 工作流跑完往里写摘要，对话每轮从这里读，反之亦然。
 * 所以路径与格式只定义这一次。
 */
export interface FileEntry { name: string; size: number; mtime: number; }

function safeJoin(bookDir: string, sub: string, file: string): string {
  const base = resolve(bookDir, sub);
  const full = resolve(base, file.replace(/[\\/]/g, ''));
  if (!full.startsWith(base)) throw new Error('非法文件名');
  return full;
}

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

export function listFiles(bookDir: string, sub: 'memory' | 'sessions'): FileEntry[] {
  const dir = join(bookDir, sub);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.(md|json|txt)$/.test(f))
    .map((f) => {
      const st = statSync(join(dir, f));
      return { name: f, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

export function readFile2(bookDir: string, sub: 'memory' | 'sessions', name: string): string {
  const full = safeJoin(bookDir, sub, name);
  if (!existsSync(full)) throw new Error('文件不存在：' + name);
  return readFileSync(full, 'utf8');
}

export function writeFile2(bookDir: string, sub: 'memory' | 'sessions', name: string, content: string): { name: string; size: number } {
  const dir = join(bookDir, sub);
  ensureDir(dir);
  const full = safeJoin(bookDir, sub, name);
  writeFileSync(full, content, 'utf8');
  return { name, size: Buffer.byteLength(content, 'utf8') };
}

export function appendFile2(bookDir: string, sub: 'memory' | 'sessions', name: string, text: string): { name: string; size: number } {
  const dir = join(bookDir, sub);
  ensureDir(dir);
  const full = safeJoin(bookDir, sub, name);
  const prev = existsSync(full) ? readFileSync(full, 'utf8') : '';
  const next = prev ? prev.replace(/\s*$/, '') + String.fromCharCode(10, 10) + text : text;
  writeFileSync(full, next, 'utf8');
  return { name, size: Buffer.byteLength(next, 'utf8') };
}

export function deleteFile2(bookDir: string, sub: 'memory' | 'sessions', name: string): void {
  const full = safeJoin(bookDir, sub, name);
  if (existsSync(full)) writeFileSync(full, '', 'utf8');
}

/**
 * 每本书的规则配置：books/NN-书名/rules.json
 *
 * 写作偏好（词表、阈值、段落模式）是**书的数据**，不是引擎的常量。
 * 这里给读写的唯一入口。
 */
export interface BookRules {
  paragraphMode?: 'strict' | 'relaxed' | 'rhythm';
  rhythmRun?: number;
  minSentences?: number;
  maxSentences?: number;
  maxSingleRate?: number;
  maxDialogueRun?: number;
  bannedPronouns?: string[];
  ownerPronouns?: string[];
  organBlacklist?: string[];
  disabled?: string[];
  /** 段落目标字数，节点与模板从这里取，不再写死 */
  minWords?: number;
  maxWords?: number;
}

const RULES_FILE = 'rules.json';

export function readRules(bookDir: string): BookRules | null {
  const full = join(bookDir, RULES_FILE);
  if (!existsSync(full)) return null;
  try {
    return JSON.parse(readFileSync(full, 'utf8')) as BookRules;
  } catch {
    return null;
  }
}

export function writeRules(bookDir: string, rules: BookRules): BookRules {
  ensureDir(bookDir);
  writeFileSync(join(bookDir, RULES_FILE), JSON.stringify(rules, null, 2), 'utf8');
  return rules;
}

/** memory/ 里所有 md 拼成一段可注入的文本，超出预算就按文件倒序截断。 */
export function memoryDigest(bookDir: string, maxChars = 4000): string {
  const files = listFiles(bookDir, 'memory').filter((f) => f.name.endsWith('.md'));
  if (!files.length) return '';
  const parts: string[] = [];
  let used = 0;
  for (const f of files) {
    const body = readFile2(bookDir, 'memory', f.name).trim();
    if (!body) continue;
    const piece = '### ' + f.name.replace(/\.md$/, '') + String.fromCharCode(10) + body;
    if (used + piece.length > maxChars) break;
    parts.push(piece);
    used += piece.length;
  }
  return parts.join(String.fromCharCode(10, 10));
}
