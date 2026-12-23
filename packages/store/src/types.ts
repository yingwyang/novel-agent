export interface Project {
  id: string; name: string; author: string; intro: string;
  created_at: number; updated_at: number;
}

export interface ChapterMeta {
  id: string; project_id: string; title: string; ord: number;
  status: string; word_count: number;
}

export interface Chapter extends ChapterMeta { content: string; }

export interface VersionRow {
  id: string; chapter_id: string; note: string;
  created_at: number; len: number;
}

export interface PlanItem { summary: string; done: boolean; }

export interface Character {
  id: string; name: string; level: number;
  talent?: string | null; note?: string | null;
  on_stage?: number;
  /** 身份与关系：父亲 / 货郎 / 村长 / 学徒 */
  role?: string | null;
  /** 年龄：写作时是硬约束，不是修饰 */
  age?: number | null;
  /** 当前状态：在哪、知道什么、和主角什么关系 */
  state?: string | null;
  skills?: { name: string; level: number }[];
}

export interface Skill {
  id: string; name: string; category: string;
  level_min: number | null; level_max: number | null;
  rarity: string; note: string;
}

export interface LoreEntry {
  id: string; category: string; title: string;
  body_md: string; tags: string; ord: number;
}

export interface WorkflowRow {
  id: string; name: string; graph_json: string;
  created_at: number; updated_at: number;
}

export interface RunRow {
  id: string; workflow_id: string; chapter_id: string | null;
  status: string; started_at: number; finished_at: number | null;
  cache_json: string | null; error: string | null;
}

export interface Bootstrap {
  project: Project;
  chapters: ChapterMeta[];
  characters: Character[];
}
