import Database from 'better-sqlite3';
import { existsSync, copyFileSync, statSync } from 'node:fs';
import { migrate, TARGET_VERSION } from './migrate.ts';
import type {
  Project, ChapterMeta, Chapter, VersionRow, PlanItem,
  Character, Skill, LoreEntry, WorkflowRow, RunRow, Bootstrap,
} from './types.ts';

const HAN = new RegExp('[\\u4e00-\\u9fa5]', 'g');
const countWords = (s: string): number => (s.match(HAN) || []).length;

export function uid(prefix: string): string {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export interface CharacterInput {
  id?: string;
  name: string;
  level?: number;
  talent?: string;
  note?: string;
  onStage?: boolean;
  role?: string;
  age?: number;
  state?: string;
}

export interface LoreInput {
  id?: string;
  category?: string;
  title: string;
  body_md?: string;
  tags?: string;
  ord?: number;
}

export interface StoreOptions {
  file: string;
  /** 迁移前自动备份到同目录，默认开 */
  backupBeforeMigrate?: boolean;
}

export interface Store {
  bootstrap(): Bootstrap;
  getChapter(id: string): Chapter | null;
  saveChapter(id: string, content: string, note?: string): { versionId: string; words: number };
  appendChapter(id: string, text: string, separator?: string): { versionId: string; totalWords: number; skipped?: true };
  versions(id: string): VersionRow[];
  getVersionContent(versionId: string): { content: string; note: string; created_at: number } | null;
  restore(id: string, versionId: string): Chapter;

  getPlans(chapterId: string): PlanItem[];
  setPlans(chapterId: string, plans: PlanItem[]): void;
  markPlanDone(chapterId: string, ord: number): void;

  getCharacters(selector: 'all' | 'on_stage'): Character[];
  getSkillsFor(characters: Character[]): Skill[];
  saveCharacter(input: CharacterInput): Character;
  deleteCharacter(id: string): void;
  /** 按名字设置某人的技能（不存在的技能自动建进 skills 表） */
  setCharacterSkills(characterId: string, list: { name: string; level: number }[]): void;

  getLore(tags: string[]): LoreEntry[];
  saveLore(input: LoreInput): LoreEntry;
  deleteLore(id: string): void;

  getWorkflows(): WorkflowRow[];
  getWorkflow(id: string): WorkflowRow | null;
  saveWorkflow(wf: { id?: string; name: string; graph: unknown }): WorkflowRow;
  deleteWorkflow(id: string): void;
  recordRun(row: RunRow): void;

  getSettings(): Record<string, string>;
  setSettings(patch: Record<string, string>): void;

  migrate(): { from: number; to: number; applied: string[] };
  close(): void;
  raw(): Database.Database;
}

export function openStore(opts: StoreOptions): Store {
  const db = new Database(opts.file);
  db.pragma('journal_mode = WAL');

  const current = db.pragma('user_version', { simple: true }) as number;
  // 空库/新库不值得备份，只对「已经有数据的老库」留退路
  const size = existsSync(opts.file) ? statSync(opts.file).size : 0;
  if (current < TARGET_VERSION && (opts.backupBeforeMigrate ?? true) && size > 8192) {
    // 有数据要迁移，先留退路。checkpoint 后主文件才是完整的。
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* 不是有效库就算了 */ }
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const backup = opts.file.replace(/\.db$/, '') + '.pre-v' + TARGET_VERSION + '-' + stamp + '.db';
    if (existsSync(opts.file) && !existsSync(backup)) {
      try { copyFileSync(opts.file, backup); } catch { /* 备份失败不阻断迁移 */ }
    }
  }

  migrate(db);

  // ── 项目 ──────────────────────────────────────────────
  function getProject(): Project {
    const p = db.prepare('SELECT * FROM projects ORDER BY created_at LIMIT 1').get() as Project | undefined;
    return p || { id: 'proj_default', name: '未命名', author: '', intro: '', created_at: 0, updated_at: 0 };
  }

  function bootstrap(): Bootstrap {
    const chapters = db.prepare(
      'SELECT id, project_id, title, ord, status, word_count FROM chapters ORDER BY ord'
    ).all() as ChapterMeta[];
    return { project: getProject(), chapters, characters: getAllCharacters() };
  }

  // ── 章节 ──────────────────────────────────────────────
  function getChapter(id: string): Chapter | null {
    const row = db.prepare(
      `SELECT c.id, c.project_id, c.title, c.ord, c.status, c.word_count, COALESCE(v.content,'') AS content
       FROM chapters c LEFT JOIN chapter_versions v ON v.id = c.current_version_id
       WHERE c.id = ?`
    ).get(id) as Chapter | undefined;
    return row || null;
  }

  function requireChapter(id: string): ChapterMeta {
    const row = db.prepare('SELECT id, project_id, title, ord, status, word_count FROM chapters WHERE id=?')
      .get(id) as ChapterMeta | undefined;
    // 写库前必须校验存在，否则工作流写错 id 会静默丢整章
    if (!row) throw new Error('章节不存在：' + id);
    return row;
  }

  function insertVersion(chapterId: string, content: string, note: string): { versionId: string; words: number } {
    const versionId = uid('ver');
    const words = countWords(content);
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO chapter_versions (id, chapter_id, content, note, created_at) VALUES (?,?,?,?,?)')
        .run(versionId, chapterId, content, note, Date.now());
      db.prepare('UPDATE chapters SET current_version_id=?, word_count=? WHERE id=?')
        .run(versionId, words, chapterId);
    });
    tx();
    return { versionId, words };
  }

  function saveChapter(id: string, content: string, note = 'edit') {
    requireChapter(id);
    if (typeof content !== 'string') throw new Error('content 必须是字符串');
    return insertVersion(id, content, note);
  }

  function appendChapter(id: string, text: string, separator = String.fromCharCode(10, 10)) {
    requireChapter(id);
    if (typeof text !== 'string' || !text.trim()) throw new Error('追加内容为空');
    const cur = db.prepare(
      'SELECT v.content FROM chapters c JOIN chapter_versions v ON v.id=c.current_version_id WHERE c.id=?'
    ).get(id) as { content: string } | undefined;
    const base = cur ? cur.content : '';

    // 幂等：这段已经贴在末尾就不再加一遍。
    // 缓存命中时生成结果不变，重复追加会把同一段写进书里十几次。
    const head = text.trim().slice(0, 60);
    if (head && base.slice(-(text.length + 200)).includes(head)) {
      return { versionId: '', totalWords: countWords(base), skipped: true as const };
    }
    const next = base ? base + separator + text : text;

    // 版本节流：5 分钟内的连续追加合并进同一版。
    // 不加这道闸，工作流每跑一段就留一版，一章能攒几十版。
    const THROTTLE_MS = 5 * 60 * 1000;
    const now = Date.now();
    const last = db.prepare(
      'SELECT id, note, created_at FROM chapter_versions WHERE chapter_id=? ORDER BY created_at DESC LIMIT 1'
    ).get(id) as { id: string; note: string | null; created_at: number } | undefined;
    if (last && last.note === 'append' && now - last.created_at < THROTTLE_MS) {
      db.prepare('UPDATE chapter_versions SET content=?, created_at=? WHERE id=?')
        .run(next, now, last.id);
      db.prepare('UPDATE chapters SET current_version_id=?, word_count=? WHERE id=?')
        .run(last.id, countWords(next), id);
      return { versionId: last.id, totalWords: countWords(next) };
    }

    const r = insertVersion(id, next, 'append');
    return { versionId: r.versionId, totalWords: r.words };
  }

  function versions(id: string): VersionRow[] {
    return db.prepare(
      'SELECT id, chapter_id, note, created_at, length(content) AS len FROM chapter_versions WHERE chapter_id=? ORDER BY created_at DESC LIMIT 50'
    ).all(id) as VersionRow[];
  }

  function getVersionContent(versionId: string) {
    const row = db.prepare('SELECT content, note, created_at FROM chapter_versions WHERE id=?')
      .get(versionId) as { content: string; note: string; created_at: number } | undefined;
    return row || null;
  }

  function restore(id: string, versionId: string): Chapter {
    const src = db.prepare('SELECT content FROM chapter_versions WHERE id=? AND chapter_id=?')
      .get(versionId, id) as { content: string } | undefined;
    if (!src) throw new Error('版本不存在：' + versionId);
    insertVersion(id, src.content, 'restore:' + versionId.slice(-6));
    return getChapter(id)!;
  }

  // ── 章纲 ──────────────────────────────────────────────
  function getPlans(chapterId: string): PlanItem[] {
    const rows = db.prepare('SELECT summary, done FROM chapter_plans WHERE chapter_id=? ORDER BY ord').all(chapterId) as { summary: string; done: number }[];
    return rows.map((r) => ({ summary: r.summary, done: !!r.done }));
  }

  function setPlans(chapterId: string, plans: PlanItem[]): void {
    requireChapter(chapterId);
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM chapter_plans WHERE chapter_id=?').run(chapterId);
      const ins = db.prepare('INSERT INTO chapter_plans (chapter_id, ord, summary, done) VALUES (?,?,?,?)');
      plans.forEach((p, i) => ins.run(chapterId, i, String(p.summary || ''), p.done ? 1 : 0));
    });
    tx();
  }

  function markPlanDone(chapterId: string, ord: number): void {
    requireChapter(chapterId);
    db.prepare('UPDATE chapter_plans SET done=1 WHERE chapter_id=? AND ord=?').run(chapterId, ord);
  }

  // ── 人物 / 技能 / 设定 ────────────────────────────────
  function attachSkills(list: Character[]): Character[] {
    if (!list.length) return list;
    const rows = db.prepare(
      `SELECT cs.character_id, s.name, cs.level
       FROM character_skills cs JOIN skills s ON s.id = cs.skill_id`
    ).all() as { character_id: string; name: string; level: number }[];
    const by: Record<string, { name: string; level: number }[]> = {};
    for (const r of rows) (by[r.character_id] ||= []).push({ name: r.name, level: r.level });
    for (const c of list) c.skills = by[c.id] || [];
    return list;
  }

  function getAllCharacters(): Character[] {
    return attachSkills(db.prepare(
      'SELECT id, name, level, talent, note, on_stage, role, age, state FROM characters ORDER BY level DESC, name'
    ).all() as Character[]);
  }

  function getCharacters(selector: 'all' | 'on_stage'): Character[] {
    if (selector !== 'on_stage') return getAllCharacters();
    const staged = db.prepare(
      'SELECT id, name, level, talent, note, on_stage, role, age, state FROM characters WHERE on_stage = 1 ORDER BY level DESC, name'
    ).all() as Character[];
    // 整张表都没标过出场时，视为「未启用筛选」返回全部；
    // 否则刚导入的人物会让工作流拿到空列表直接崩。
    if (staged.length === 0) return getAllCharacters();
    return attachSkills(staged);
  }

  function getSkillsFor(characters: Character[]): Skill[] {
    if (!characters.length) {
      return db.prepare('SELECT id,name,category,level_min,level_max,rarity,note FROM skills ORDER BY name').all() as Skill[];
    }
    const ids = characters.map((c) => c.id);
    const holes = ids.map(() => '?').join(',');
    return db.prepare(
      `SELECT DISTINCT s.id, s.name, s.category, s.level_min, s.level_max, s.rarity, s.note
       FROM skills s JOIN character_skills cs ON cs.skill_id = s.id
       WHERE cs.character_id IN (${holes}) ORDER BY s.category, s.name`
    ).all(...ids) as Skill[];
  }

  function saveCharacter(input: CharacterInput): Character {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('人物名不能为空');
    const project = getProject().id;
    const level = Math.max(1, Number(input.level) || 1);
    const onStage = input.onStage ? 1 : 0;

    const role = input.role ?? null;
    const age = input.age === undefined || input.age === null || Number.isNaN(Number(input.age))
      ? null : Math.max(0, Number(input.age));
    const state = input.state ?? null;

    if (input.id) {
      const info = db.prepare('UPDATE characters SET name=?, level=?, talent=?, note=?, on_stage=?, role=?, age=?, state=? WHERE id=?')
        .run(name, level, input.talent ?? null, input.note ?? null, onStage, role, age, state, input.id);
      if (info.changes === 0) throw new Error('人物不存在：' + input.id);
    } else {
      db.prepare('INSERT INTO characters (id,project_id,name,level,talent,note,on_stage,role,age,state) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(uid('char'), project, name, level, input.talent ?? null, input.note ?? null, onStage, role, age, state);
    }
    const row = db.prepare('SELECT id, name, level, talent, note, on_stage, role, age, state FROM characters WHERE name=? COLLATE NOCASE AND project_id=?')
      .get(name, project) as Character;
    return attachSkills([row])[0];
  }

  function deleteCharacter(id: string): void {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM character_skills WHERE character_id=?').run(id);
      const info = db.prepare('DELETE FROM characters WHERE id=?').run(id);
      if (info.changes === 0) throw new Error('人物不存在：' + id);
    });
    tx();
  }

  function setCharacterSkills(characterId: string, list: { name: string; level: number }[]): void {
    const project = getProject().id;
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM character_skills WHERE character_id=?').run(characterId);
      for (const item of list) {
        const nm = String(item.name || '').trim();
        if (!nm) continue;
        const lv = Math.max(1, Number(item.level) || 1);
        let skill = db.prepare('SELECT id FROM skills WHERE name=? AND project_id=?').get(nm, project) as { id: string } | undefined;
        if (!skill) {
          const sid = uid('sk');
          db.prepare('INSERT INTO skills (id,project_id,name,category,level_min,level_max,rarity,note) VALUES (?,?,?,?,?,?,?,?)')
            .run(sid, project, nm, '未分类', 1, 10, '', '');
          skill = { id: sid };
        }
        db.prepare('INSERT OR REPLACE INTO character_skills (character_id, skill_id, level) VALUES (?,?,?)')
          .run(characterId, skill.id, lv);
      }
    });
    tx();
  }

  function saveLore(input: LoreInput): LoreEntry {
    const title = String(input.title || '').trim();
    if (!title) throw new Error('设定标题不能为空');
    const project = getProject().id;
    const category = String(input.category || '未分类');
    const body = String(input.body_md || '');
    const tags = String(input.tags || '');
    const ord = Number(input.ord) || 0;

    if (input.id) {
      const info = db.prepare('UPDATE lore_entries SET category=?, title=?, body_md=?, tags=?, ord=? WHERE id=?')
        .run(category, title, body, tags, ord, input.id);
      if (info.changes === 0) throw new Error('设定不存在：' + input.id);
      return db.prepare('SELECT id, category, title, body_md, tags, ord FROM lore_entries WHERE id=?').get(input.id) as LoreEntry;
    }
    const id = uid('lore');
    db.prepare('INSERT INTO lore_entries (id,project_id,category,title,body_md,tags,ord) VALUES (?,?,?,?,?,?,?)')
      .run(id, project, category, title, body, tags, ord);
    return { id, category, title, body_md: body, tags, ord };
  }

  function deleteLore(id: string): void {
    const info = db.prepare('DELETE FROM lore_entries WHERE id=?').run(id);
    if (info.changes === 0) throw new Error('设定不存在：' + id);
  }

  function getLore(tags: string[]): LoreEntry[] {
    const rows = db.prepare(
      'SELECT id, category, title, body_md, tags, ord FROM lore_entries ORDER BY ord, title'
    ).all() as LoreEntry[];
    if (!tags || tags.length === 0) return rows;
    return rows.filter((r) => {
      const own = String(r.tags || '').split(/[,，\s]+/).filter(Boolean);
      return tags.some((t) => own.includes(t));
    });
  }

  // ── 工作流 ────────────────────────────────────────────
  function getWorkflows(): WorkflowRow[] {
    return db.prepare('SELECT id, name, graph_json, created_at, updated_at FROM workflows ORDER BY updated_at DESC')
      .all() as WorkflowRow[];
  }

  function getWorkflow(id: string): WorkflowRow | null {
    return (db.prepare('SELECT id, name, graph_json, created_at, updated_at FROM workflows WHERE id=?')
      .get(id) as WorkflowRow | undefined) || null;
  }

  function saveWorkflow(wf: { id?: string; name: string; graph: unknown }): WorkflowRow {
    const project = getProject().id;
    const json = JSON.stringify(wf.graph);
    const t = Date.now();
    if (wf.id) {
      const info = db.prepare('UPDATE workflows SET name=?, graph_json=?, updated_at=? WHERE id=?')
        .run(wf.name, json, t, wf.id);
      if (info.changes === 0) throw new Error('工作流不存在：' + wf.id);
      return getWorkflow(wf.id)!;
    }
    const id = uid('wf');
    db.prepare('INSERT INTO workflows (id, project_id, name, graph_json, created_at, updated_at) VALUES (?,?,?,?,?,?)')
      .run(id, project, wf.name, json, t, t);
    return getWorkflow(id)!;
  }

  function deleteWorkflow(id: string): void {
    db.prepare('DELETE FROM workflows WHERE id=?').run(id);
  }

  function recordRun(row: RunRow): void {
    db.prepare(`INSERT INTO workflow_runs (id, workflow_id, chapter_id, status, started_at, finished_at, cache_json, error)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      status=excluded.status, finished_at=excluded.finished_at,
      cache_json=excluded.cache_json, error=excluded.error`)
      .run(row.id, row.workflow_id, row.chapter_id, row.status, row.started_at, row.finished_at, row.cache_json, row.error);
  }

  // ── 设置 ──────────────────────────────────────────────
  function getSettings(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) {
      out[r.key] = r.value;
    }
    return out;
  }

  function setSettings(patch: Record<string, string>): void {
    const up = db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    const tx = db.transaction(() => { for (const [k, v] of Object.entries(patch)) up.run(k, String(v)); });
    tx();
  }

  return {
    bootstrap, getChapter, saveChapter, appendChapter, versions, getVersionContent, restore,
    getPlans, setPlans, markPlanDone,
    getCharacters, getSkillsFor, saveCharacter, deleteCharacter, setCharacterSkills,
    getLore, saveLore, deleteLore,
    getWorkflows, getWorkflow, saveWorkflow, deleteWorkflow, recordRun,
    getSettings, setSettings,
    // 真的重跑一次迁移（幂等时会返回空数组），而不是回放开库时的结果
    migrate: () => migrate(db),
    close: () => db.close(),
    raw: () => db,
  };
}