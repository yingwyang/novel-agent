// 共享类型：零依赖，主/渲染/Node 通用
export type PortType = 'text' | 'chapter' | 'characters' | 'skills' | 'lore' | 'outline' | 'problems' | 'stats' | 'any';

export interface NodeInstance { id: string; type: string; params: Record<string, unknown>; }
export interface PortRef { node: string; port: string; }
export interface Edge { from: PortRef; to: PortRef; }
export interface Graph { nodes: NodeInstance[]; edges: Edge[]; }

export interface Chapter { id: string; title: string; content: string; ord: number; }
export interface Character {
  /** 身份与关系：父亲 / 货郎 / 村长 */
  role?: string;
  /** 年龄：写作时是硬约束 */
  age?: number;
  /** 当前状态：在哪、知道什么 */
  state?: string; id: string; name: string; level: number; talent?: string; status?: string; skills?: { name: string; level: number }[]; note?: string; }
export interface Skill { name: string; category: string; levelMin: number; levelMax: number; rarity: string; note: string; }
export interface LoreEntry { id: string; category: string; title: string; body: string; }
export interface PlanItem {
  /** 这一段要写什么 */
  summary: string;
  /** 是否已写完（供 onlyUndone 过滤） */
  done?: boolean;
}

export interface OutlineNode {
  id: string;
  title: string;
  body: string;
  /** 兼容两种写法：纯字符串数组，或带完成状态的条目 */
  plan: (string | PlanItem)[];
}

/** 把 plan 统一成 PlanItem[] */
export function normalizePlan(plan: (string | PlanItem)[] | undefined | null): PlanItem[] {
  if (!plan) return [];
  return plan.map(p => (typeof p === 'string' ? { summary: p } : p));
}
export interface Term { term: string; aliases: string[]; definition: string; }

export interface DataSource {
  getChapter(id: string): Promise<Chapter | null>;
  getPrevChapters(chapterId: string, maxChars: number): Promise<string>;
  getCharacters(selector: string): Promise<Character[]>;
  getSkillsFor(characters: Character[]): Promise<Skill[]>;
  getLore(tags: string[]): Promise<LoreEntry[]>;
  getOutline(chapterId: string): Promise<OutlineNode | null>;
  getGlossary(): Promise<Term[]>;
  writeChapter(chapterId: string, text: string, mode: 'append' | 'replace'): Promise<void>;
  /** 追加一段正文（可选：标段纲完成） */
  appendParagraph?(chapterId: string, text: string, separator?: string): Promise<{ totalWords: number }>;
  /** 标记某段章纲完成 */
  markPlanDone?(chapterId: string, index: number): Promise<void>;
  /** 写进本书 memory/（工作流与对话共用的上下文）。宿主不支持时可不实现 */
  writeMemory?(file: string, text: string, mode: 'append' | 'overwrite'): Promise<void>;
}

export interface LlmRequest { system: string; user: string; model?: string; temperature?: number; maxTokens?: number; }
export interface LlmClient {
  complete(req: LlmRequest): Promise<string>;
  /** 可选：流式生成，每拿到一段就回调 */
  completeStream?(req: LlmRequest, onChunk: (delta: string) => void): Promise<string>;
}

import type { NodeCache } from './cache.ts';

export interface RunContext {
  data: DataSource;
  llm: LlmClient;
  currentChapterId: string;
  vars: Record<string, unknown>;
  outputs: Record<string, unknown>;
  /** 执行嵌套子图的入口，由 engine 注入 */
  runGraph?: (graph: Graph, extraVars?: Record<string, unknown>) => Promise<Record<string, Record<string, unknown>>>;
  /** 流式 token 回调，由 engine 注入 */
  onToken?: (nodeId: string, delta: string) => void;
  /** 当前执行的节点 id，由 engine 注入 */
  currentNodeId?: string;
  /**
   * 当前这本书的写作规则（词表 / 阈值 / 段落模式）。
   * 由宿主注入——引擎不认识任何具体书的偏好，检查节点从这取。
   */
  rules?: RuleRules;
  /** 节点级缓存：命中就跳过执行（改一个参数只重跑下游） */
  cache?: NodeCache;
}

/** 与 rules.ts 的 RuleConfig 同构的子集，避免 types ↔ rules 循环依赖 */
export interface RuleRules {
  minSentences?: number;
  maxSentences?: number;
  maxSingleRate?: number;
  maxDialogueRun?: number;
  paragraphMode?: 'strict' | 'relaxed' | 'rhythm';
  rhythmRun?: number;
  disabled?: string[];
  bannedPronouns?: string[];
  ownerPronouns?: string[];
  organBlacklist?: string[];
}

export interface PortDef {
  name: string;
  type: PortType;
  optional?: boolean;
  label?: string;
}

export type ParamType = 'string' | 'number' | 'boolean' | 'text' | 'select' | 'graph';

export interface ParamSchema {
  name: string;
  type: ParamType;
  label: string;
  default?: unknown;
  options?: string[];
  placeholder?: string;
}

export interface NodeDef {
  /**
   * 有副作用（写正文 / 勾章纲 / 写记忆 / 内含子图）。
   * 这类节点**永远不进缓存**——否则第二次运行「看起来成功但什么都没做」。
   */
  sideEffect?: boolean;
  /** 单节点超时（毫秒），0/未设 = 不限。只给 LLM 这类会卡很久的节点设 */
  timeoutMs?: number;
  type: string;
  version: string;
  label: string;
  category: 'source' | 'text' | 'ai' | 'check' | 'output' | 'control';
  description?: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamSchema[];
  run(ctx: RunContext, params: Record<string, unknown>, inputs: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export type NodeRegistry = Record<string, NodeDef>;

export interface NodeEvent {
  nodeId: string;
  type: 'start' | 'done' | 'error' | 'token' | 'cached';
  ms?: number;
  message?: string;
}
export interface RunResult { outputs: Record<string, Record<string, unknown>>; order: string[]; ms: number; }