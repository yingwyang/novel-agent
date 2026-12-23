export type Chapter = { id: string; title: string; ord: number; words: number; content: string };
export type Char = {
  id: string; name: string; level: number; talent?: string;
  role?: string; age?: number; state?: string; note?: string;
  skills?: { name: string; level: number }[];
};
export type Data = { project: { name: string; words: number }; chapters: Chapter[]; characters: Char[]; skills: unknown[] };
export type Version = { id: string; note: string; created_at: number; len: number };
export type LoreEntry = { id: string; category: string; title: string; body_md: string; tags: string; ord?: number };
export type BookMeta = { dir: string; name: string; ord: number; chapters: number; words: number; characters: number; updated_at: number };

export type Api = {
  bootstrap(): Promise<Data>;
  saveChapter(id: string, content: string, note?: string): Promise<{ ok: boolean; versionId: string; words: number }>;
  loadChapter(id: string): Promise<{ title: string; content: string } | null>;
  versions(id: string): Promise<Version[]>;
  versionContent(id: string): Promise<{ content: string; note: string; created_at: number } | null>;
  planGet(chapterId: string): Promise<{ ord: number; summary: string; done: number }[]>;
  planSet(chapterId: string, plans: { summary: string; done: boolean }[]): Promise<{ ok: boolean; count: number }>;
  restore(chapterId: string, versionId: string): Promise<{ ok: boolean; content: string; words: number }>;
  overview(): Promise<{ chapters: number; words: number; skills: number; characters: number; versions: number }>;
  getSettings(): Promise<Record<string, string>>;
  setSettings(obj: Record<string, string>): Promise<{ ok: boolean }>;
  generate(p: { system?: string; user: string; model?: string; temperature?: number; maxTokens?: number }): Promise<{ text: string }>;
  onChunk(cb: (s: string) => void): () => void;
  backupList(): Promise<{ file: string; date: string; size: number }[]>;
  backupRestore(file: string): Promise<{ ok?: boolean; safety?: string; restored?: string; error?: string }>;

  // 多书：IPC 版没有这三个方法，调用方要判空
  /** 对话窗口：与工作流共享同一份上下文（人物 + memory + 当前章） */
  chat?(p: {
    chapterId?: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    maxTokens?: number;
    onToken?: (t: string) => void;
    onContext?: (c: { chars: number; memory: boolean }) => void;
  }): Promise<string>;

  /** 节点定义（服务端 registry 是唯一事实） */
  nodes?(): Promise<unknown[]>;
  workflows?(): Promise<{ id: string; name: string; updated_at: number }[]>;
  loadWorkflow?(id: string): Promise<{ id: string; name: string; graph_json: string }>;
  saveWorkflow?(p: { id?: string; name: string; graph: unknown }): Promise<{ id: string; name: string }>;

  /** 运行工作流（服务端 SSE），事件逐条回调 */
  runWorkflow?(graph: unknown, chapterId: string, onEvent: (e: { type: string; [k: string]: unknown }) => void): Promise<{ order: string[]; ms: number }>;

  /** 每本书的写作规则（词表 / 阈值 / 段落模式） */
  getRules?(): Promise<{ book: string; exists: boolean; rules: Record<string, unknown> }>;
  setRules?(patch: Record<string, unknown>): Promise<{ ok: boolean; rules: Record<string, unknown> }>;

  /** 把一段结论写进本书 memory/ */
  saveMemory?(text: string, file?: string): Promise<{ ok: boolean; file: string }>;

  /** 构思板块：人物与世界观 */
  characters?(): Promise<Char[]>;
  saveCharacter?(p: {
    id?: string; name: string; level?: number; talent?: string;
    note?: string; onStage?: boolean;
    role?: string; age?: number; state?: string;
    skills?: { name: string; level: number }[];
  }): Promise<Char>;
  deleteCharacter?(id: string): Promise<{ ok: boolean }>;

  /** memory/ 文件读写（构思板块的「记忆」分类） */
  memoryFiles?(): Promise<{ name: string; size: number }[]>;
  readMemory?(name: string): Promise<string>;
  saveMemoryFile?(name: string, content: string): Promise<{ name: string; size: number }>;

  lore?(): Promise<LoreEntry[]>;
  saveLore?(p: { id?: string; category?: string; title: string; body_md?: string; tags?: string }): Promise<LoreEntry>;
  deleteLore?(id: string): Promise<{ ok: boolean }>;

  books?(): Promise<{ root: string; books: BookMeta[] }>;
  createBook?(name: string): Promise<BookMeta>;
  setBook?(dir: string): void;
};
