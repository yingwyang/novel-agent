import { readFileSync } from 'node:fs';
import type { DB } from './db.ts';
import { uid, now } from './db.ts';

const HAN = new RegExp('[\\u4e00-\\u9fa5]', 'g');

export interface ImportResult { projectId: string; volumes: number; chapters: number; words: number; }

/** 从 md 导入正文：按「# 第X章」切章，卷按「# 第一卷」类标题或全部归入第一卷 */
export function importBook(db: DB, mdPath: string, projectName: string): ImportResult {
  const text = readFileSync(mdPath, 'utf8');
  const pid = uid('proj');
  const t = now();
  db.prepare('INSERT INTO projects (id,name,author,intro,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run(pid, projectName, '', '', t, t);

  const lines = text.split(String.fromCharCode(10));
  const marks: { line: number; kind: 'volume' | 'chapter'; title: string }[] = [];
  const reVol = new RegExp('^#\\s*(第[一二三四五六七八九十]+卷.*)$');
  const reCh = new RegExp('^#\\s*(第[一二三四五六七八九十百]+章\\s*.*)$');
  lines.forEach((l, i) => {
    const v = l.trim().match(reVol);
    if (v) { marks.push({ line: i, kind: 'volume', title: v[1].trim() }); return; }
    const c = l.trim().match(reCh);
    if (c) marks.push({ line: i, kind: 'chapter', title: c[1].trim() });
  });

  let volId = uid('vol');
  db.prepare('INSERT INTO volumes (id,project_id,title,ord) VALUES (?,?,?,?)')
    .run(volId, pid, '第一卷', 1);
  let volCount = 1, chCount = 0;

  for (let k = 0; k < marks.length; k++) {
    const m = marks[k];
    if (m.kind === 'volume') {
      volId = uid('vol');
      volCount++;
      db.prepare('INSERT INTO volumes (id,project_id,title,ord) VALUES (?,?,?,?)')
        .run(volId, pid, m.title, volCount);
      continue;
    }
    const startLine = m.line + 1;
    let endLine = lines.length;
    for (let j = k + 1; j < marks.length; j++) { endLine = marks[j].line; break; }
    const body = lines.slice(startLine, endLine).join(String.fromCharCode(10)).replace(new RegExp('^---\\s*$', 'gm'), '').trim();
    const chId = uid('ch');
    const verId = uid('ver');
    const words = (body.match(HAN) || []).length;
    chCount++;
    db.prepare('INSERT INTO chapters (id,volume_id,title,ord,status,word_count,current_version_id) VALUES (?,?,?,?,?,?,?)')
      .run(chId, volId, m.title, chCount, 'draft', words, verId);
    db.prepare('INSERT INTO chapter_versions (id,chapter_id,content,note,created_at) VALUES (?,?,?,?,?)')
      .run(verId, chId, body, 'imported', now());
  }

  const totalWords = db.prepare('SELECT COALESCE(SUM(word_count),0) as w FROM chapters WHERE volume_id IN (SELECT id FROM volumes WHERE project_id=?)').get(pid) as { w: number };
  db.prepare('UPDATE projects SET updated_at=? WHERE id=?').run(now(), pid);
  return { projectId: pid, volumes: volCount, chapters: chCount, words: totalWords.w };
}

export interface SkillImportResult { total: number; categories: number; }

/** 从技能总表 md 导入：按 # 一级标题分类，表格行解析 */
export function importSkills(db: DB, mdPath: string, projectId: string): SkillImportResult {
  const text = readFileSync(mdPath, 'utf8');
  const lines = text.split(String.fromCharCode(10));
  let category = '未分类';
  let total = 0;
  const cats = new Set<string>();
  const ins = db.prepare('INSERT INTO skills (id,project_id,category,name,level_min,level_max,rarity,note) VALUES (?,?,?,?,?,?,?,?)');

  const tx = db.transaction(() => {
    for (const raw of lines) {
      const l = raw.trim();
      if (l.startsWith('# ')) { category = l.slice(2).trim(); continue; }
      if (!l.startsWith('|')) continue;
      if (l.includes('---')) continue;
      const cells = l.split('|').map(s => s.trim()).filter((s, i, a) => !(i === 0 && s === '') && !(i === a.length - 1 && s === ''));
      if (cells.length < 3) continue;
      const name = cells[0];
      if (['技能','招式','体式','技巧','情境','对象','职业','复合技能','类别','种族','项目','卷','等级','说明','技能名'].includes(name)) continue;
      if (!name) continue;
      const range = cells[1];
      const m = range.match(/(\d+)\s*[\u2013\u2014-]\s*(\d+)/);
      const lo = m ? Number(m[1]) : null;
      const hi = m ? Number(m[2]) : null;
      const rarity = cells[2] || '';
      const note = cells.slice(3).join(' ');
      ins.run(uid('sk'), projectId, category, name, lo, hi, rarity, note);
      total++;
      cats.add(category);
    }
  });
  tx();
  return { total, categories: cats.size };
}

export interface CharImportResult { total: number; }

/** 从人物面板 md 导入：### 名字 + 代码块中的 等级/天赋 */
export function importCharacters(db: DB, mdPath: string, projectId: string): CharImportResult {
  const text = readFileSync(mdPath, 'utf8');
  const segs = text.split(new RegExp('^### ', 'gm')).slice(1);
  const ins = db.prepare('INSERT INTO characters (id,project_id,name,level,hp,mp,talent,status,hidden_md,relations_json,on_stage) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  let total = 0;
  const tx = db.transaction(() => {
    for (const seg of segs) {
      const nl = seg.indexOf(String.fromCharCode(10));
      if (nl < 0) continue;
      const name = seg.slice(0, nl).trim();
      if (!name || name.length > 20) continue;
      const body = seg.slice(nl + 1);
      const half = body.replace(/[０-９]/g, (c: string) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
      const lv = half.match(new RegExp('等级[:：]\\s*(\\d+)'));
      const talent = body.match(new RegExp('天赋[:：]\\s*([^\\n]+)'));
      ins.run(uid('char'), projectId, name, lv ? Number(lv[1]) : 1, null, null, talent ? talent[1].trim() : null, null, null, null, 0);
      total++;
    }
  });
  tx();
  return { total };
}