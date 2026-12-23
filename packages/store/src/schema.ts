/** v1 目标结构：10 张业务表 + settings。DDL 全部 IF NOT EXISTS，可反复执行。 */
export const SCHEMA_V1: string[] = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    intro TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    ord INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    word_count INTEGER NOT NULL DEFAULT 0,
    current_version_id TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS chapter_versions (
    id TEXT PRIMARY KEY,
    chapter_id TEXT NOT NULL,
    content TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS chapter_plans (
    chapter_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    summary TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chapter_id, ord)
  )`,

  `CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1,
    talent TEXT,
    note TEXT,
    on_stage INTEGER NOT NULL DEFAULT 0,
    role TEXT,
    age INTEGER,
    state TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '未分类',
    level_min INTEGER,
    level_max INTEGER,
    rarity TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  )`,

  `CREATE TABLE IF NOT EXISTS character_skills (
    character_id TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (character_id, skill_id)
  )`,

  `CREATE TABLE IF NOT EXISTS lore_entries (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '未分类',
    title TEXT NOT NULL,
    body_md TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    ord INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    graph_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS workflow_runs (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    chapter_id TEXT,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    cache_json TEXT,
    error TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
];

/** 索引单独执行：老库里 chapter_versions 是全表扫，这条最值钱。 */
export const INDEXES_V1: string[] = [
  'CREATE INDEX IF NOT EXISTS idx_versions_chapter ON chapter_versions(chapter_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_chapters_project ON chapters(project_id, ord)',
  'CREATE INDEX IF NOT EXISTS idx_chapters_volume_legacy ON chapters(ord)',
  'CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(name)',
  'CREATE INDEX IF NOT EXISTS idx_skills_name ON skills(name)',
  'CREATE INDEX IF NOT EXISTS idx_lore_project ON lore_entries(project_id, ord)',
  'CREATE INDEX IF NOT EXISTS idx_runs_workflow ON workflow_runs(workflow_id, started_at DESC)',
];

/** 这一版不再使用、且有数据也不影响外键的表 */
export const DROPPED_TABLES = ['volumes', 'outlines', 'glossary', 'rule_sets'];
