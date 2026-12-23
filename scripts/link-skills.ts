import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/shared/db.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB = process.env.NOVEL_DB || resolve(ROOT, 'data/novel.db');
const PANEL = process.env.NOVEL_CHARS || '';

if (!PANEL) {
  console.error('需要 NOVEL_CHARS（人物面板 md 路径）');
  process.exit(1);
}

const db = openDb(DB);
const text = readFileSync(PANEL, 'utf8');
const segs = text.split(new RegExp('^### ', 'gm')).slice(1);

const findSkill = db.prepare('SELECT id, name FROM skills WHERE name = ? LIMIT 1');
const getChar = db.prepare('SELECT id FROM characters WHERE name = ? LIMIT 1');
const ins = db.prepare('INSERT OR REPLACE INTO character_skills (character_id, skill_id, level) VALUES (?,?,?)');

let linked = 0, missing = 0;
const missingNames = new Map<string, number>();
const perChar: Record<string, string[]> = {};

const tx = db.transaction(() => {
  for (const seg of segs) {
    const nl = seg.indexOf(String.fromCharCode(10));
    if (nl < 0) continue;
    const name = seg.slice(0, nl).trim();
    if (!name || name.length > 20) continue;
    if (/持有|道具|待定|未登场|学院篇/.test(name)) continue;
    const row = getChar.get(name) as { id: string } | undefined;
    if (!row) continue;
    const body = seg.slice(nl + 1);
    const blockMatch = body.match(/技能：([\s\S]*?)(?:持有：|状态：|关系：|——————————)/);
    if (!blockMatch) { perChar[name] = []; continue; }
    const lines = blockMatch[1].split(String.fromCharCode(10));
    const got: string[] = [];
    for (const l of lines) {
      const m = l.match(/［([^］]+)］\s*Lv\s*(\d+)/);
      if (!m) continue;
      const skName = m[1].trim();
      const lv = Number(m[2]);
      const sk = findSkill.get(skName) as { id: string; name: string } | undefined;
      if (sk) { ins.run(row.id, sk.id, lv); linked++; got.push(skName + 'Lv' + lv); }
      else { missing++; missingNames.set(skName, (missingNames.get(skName) || 0) + 1); got.push(skName + 'Lv' + lv + '(未入表)'); }
    }
    perChar[name] = got;
  }
});
tx();

console.log('已关联技能:', linked, '未匹配:', missing);
console.log('--- 每角色 ---');
for (const [k, v] of Object.entries(perChar)) console.log(k + ':', v.join(' '));
console.log('--- 未匹配清单 ---');
console.log([...missingNames.entries()].map(([k, v]) => k + '×' + v).join(', '));
