import type { Database } from 'better-sqlite3';
import { SCHEMA_V1, INDEXES_V1, DROPPED_TABLES } from './schema.ts';

export const TARGET_VERSION = 2;

function tableExists(db: Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function columnExists(db: Database, table: string, col: string): boolean {
  if (!tableExists(db, table)) return false;
  const rows = db.prepare('PRAGMA table_info("' + table + '")').all() as { name: string }[];
  return rows.some((r) => r.name === col);
}

function firstProjectId(db: Database): string {
  const r = db.prepare('SELECT id FROM projects LIMIT 1').get() as { id?: string } | undefined;
  return r && r.id ? r.id : 'proj_default';
}

/**
 * v0 → v1。
 * 老库的 chapters 用 volume_id 挂卷，characters 拖着 hp/mp/status/hidden_md/relations_json 五个废弃列；
 * 两者都要重建。其余表结构本就一致，IF NOT EXISTS 即可。
 *
 * 这个函数必须幂等：中途失败重跑不能把数据清掉。
 */
function upgradeToV1(db: Database): void {
  // 1. chapters：volume_id → project_id（要靠 volumes 反查，所以必须早于 DROP volumes）
  if (!tableExists(db, 'chapters')) {
    db.exec(SCHEMA_V1[1]);
  } else if (columnExists(db, 'chapters', 'volume_id')) {
    const fallback = firstProjectId(db);
    db.exec(`CREATE TABLE chapters_v2 (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, ord INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft', word_count INTEGER NOT NULL DEFAULT 0, current_version_id TEXT
    )`);
    if (tableExists(db, 'volumes')) {
      db.prepare(`INSERT INTO chapters_v2 (id, project_id, title, ord, status, word_count, current_version_id)
        SELECT c.id, COALESCE(v.project_id, ?), c.title, c.ord, c.status, c.word_count, c.current_version_id
        FROM chapters c LEFT JOIN volumes v ON v.id = c.volume_id`).run(fallback);
    } else {
      db.prepare(`INSERT INTO chapters_v2 (id, project_id, title, ord, status, word_count, current_version_id)
        SELECT id, ?, title, ord, status, word_count, current_version_id FROM chapters`).run(fallback);
    }
    db.exec('DROP TABLE chapters');
    db.exec('ALTER TABLE chapters_v2 RENAME TO chapters');
  }

  // 2. characters：去掉 hp/mp/status/hidden_md/relations_json，补 note
  if (!tableExists(db, 'characters')) {
    db.exec(SCHEMA_V1[4]);
  } else if (columnExists(db, 'characters', 'hidden_md') || columnExists(db, 'characters', 'relations_json')) {
    db.exec(`CREATE TABLE characters_v2 (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 1, talent TEXT, note TEXT, on_stage INTEGER NOT NULL DEFAULT 0
    )`);
    db.exec(`INSERT INTO characters_v2 (id, project_id, name, level, talent, note, on_stage)
      SELECT id, project_id, name, level, talent, NULL, COALESCE(on_stage, 0) FROM characters`);
    db.exec('DROP TABLE characters');
    db.exec('ALTER TABLE characters_v2 RENAME TO characters');
  }

  // 3. 其余表：建缺的
  for (const ddl of SCHEMA_V1) db.exec(ddl);

  // 4. 删废弃表（chapters 已重建完，volumes 可以走了）
  for (const t of DROPPED_TABLES) {
    if (tableExists(db, t)) db.exec('DROP TABLE "' + t + '"');
  }

  // 5. 索引
  for (const ddl of INDEXES_V1) db.exec(ddl);
}

/**
 * v1 → v2：人物卡补三个工作流真正需要的字段。
 *
 * 原来只有 name/level/talent，喂给模型时只能拼出「伊莲娜（十四，贵族女）｜Lv3」——
 * 名字里混着描述，模型会把括号当名字，也看不到「她和主角什么关系」「她现在在哪」。
 * role（身份关系）、age（年龄）、state（当前状态）才是写正文时要用的。
 */
function upgradeToV2(db: Database): void {
  const add = (col: string, type: string) => {
    if (!columnExists(db, 'characters', col)) db.exec('ALTER TABLE characters ADD COLUMN ' + col + ' ' + type);
  };
  add('role', 'TEXT');
  add('age', 'INTEGER');
  add('state', 'TEXT');
}

export interface Migration { version: number; name: string; up: (db: Database) => void; }

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'v2-schema（10 表 + 索引，重建 chapters/characters）', up: upgradeToV1 },
  { version: 2, name: 'character-cards（role / age / state）', up: upgradeToV2 },
];

/** 逐版本推进；每版跑在独立事务里，user_version 一起提交。 */
export function migrate(db: Database): { from: number; to: number; applied: string[] } {
  const from = db.pragma('user_version', { simple: true }) as number;
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue;
    const run = db.transaction(() => {
      m.up(db);
      db.pragma('user_version = ' + m.version);
    });
    run();
    applied.push('v' + m.version + ' ' + m.name);
  }
  const to = db.pragma('user_version', { simple: true }) as number;
  return { from, to, applied };
}

export { tableExists, columnExists };
