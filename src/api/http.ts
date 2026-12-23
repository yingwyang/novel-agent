import type { Api, Data, Version, BookMeta } from './types.ts';

/** 页面由服务托管时走相对路径；直接开文件时退回本机 4000。 */
const BASE = typeof location !== 'undefined' && /^https?:$/.test(location.protocol)
  ? ''
  : 'http://127.0.0.1:4000';

/** 当前书；所有请求自动带上，切书只改这一个变量。 */
let currentBook = '';

function withBook(path: string): string {
  if (!currentBook) return path;
  return path + (path.includes('?') ? '&' : '?') + 'book=' + encodeURIComponent(currentBook);
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + withBook(path), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init && init.headers ? init.headers as Record<string, string> : {}) },
  });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error((data && data.error) ? String(data.error) : 'HTTP ' + r.status);
  return data as T;
}

const post = <T>(path: string, body: unknown) => req<T>(path, { method: 'POST', body: JSON.stringify(body) });
const put = <T>(path: string, body: unknown) => req<T>(path, { method: 'PUT', body: JSON.stringify(body) });

export const httpApi: Api = {
  async bootstrap(): Promise<Data> {
    const b = await req<{ project: { name: string }; chapters: { id: string; title: string; ord: number; word_count: number }[]; characters: any[] }>('/api/bootstrap');
    // 章节正文按需拉，bootstrap 不带大文本
    const chapters = await Promise.all(b.chapters.map(async (c) => {
      const full = await req<{ content: string }>('/api/chapters/' + c.id).catch(() => ({ content: '' }));
      return { id: c.id, title: c.title, ord: c.ord, words: c.word_count, content: full.content || '' };
    }));
    return {
      project: { name: b.project.name, words: chapters.reduce((a, c) => a + c.words, 0) },
      chapters,
      characters: b.characters,
      skills: [],
    };
  },

  saveChapter: (id, content, note) => post('/api/chapters/' + id + '/save', { content, note }),

  async loadChapter(id) {
    const c = await req<{ title: string; content: string }>('/api/chapters/' + id);
    return c ? { title: c.title, content: c.content } : null;
  },

  versions: (id) => req<Version[]>('/api/chapters/' + id + '/versions'),
  versionContent: (id) => req<{ content: string; note: string; created_at: number }>('/api/versions/' + id).catch(() => null),

  planGet: (chapterId) => req('/api/chapters/' + chapterId + '/plans').then((rows: any) =>
    rows.map((r: any, i: number) => ({ ord: i, summary: r.summary, done: r.done ? 1 : 0 }))),

  planSet: (chapterId, plans) => put('/api/chapters/' + chapterId + '/plans', { plans }),

  async restore(chapterId, versionId) {
    const ch = await post<{ content: string; word_count: number }>('/api/chapters/' + chapterId + '/restore', { versionId });
    return { ok: true, content: ch.content, words: ch.word_count };
  },

  async overview() {
    const b = await req<{ chapters: { word_count: number }[]; characters: unknown[] }>('/api/bootstrap');
    return {
      chapters: b.chapters.length,
      words: b.chapters.reduce((a, c) => a + (c.word_count || 0), 0),
      skills: 0,
      characters: b.characters.length,
      versions: 0,
    };
  },

  getSettings: () => req('/api/settings'),
  setSettings: (obj) => put('/api/settings', obj),

  generate: (p) => post('/api/generate', p),

  // 服务端暂时是非流式；返回 no-op，界面照常显示最终文本
  onChunk: () => () => {},

  backupList: async () => [],
  backupRestore: async () => ({ error: '浏览器模式不支持备份恢复' }),

  /** SSE 解析：event: xxx + data: {...}，按事件类型分发 */
  async chat(p) {
    const res = await fetch(BASE + withBook('/api/chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterId: p.chapterId, messages: p.messages, maxTokens: p.maxTokens }),
    });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let full = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const blocks = buf.split(String.fromCharCode(10, 10));
      buf = blocks.pop() || '';
      for (const block of blocks) {
        const ev = /^event: (.+)$/m.exec(block);
        const da = /^data: (.+)$/m.exec(block);
        if (!da) continue;
        let payload: any;
        try { payload = JSON.parse(da[1]); } catch { continue; }
        const type = ev ? ev[1].trim() : 'message';
        if (type === 'token' && payload.text) { full += payload.text; p.onToken?.(payload.text); }
        else if (type === 'context') p.onContext?.({ chars: payload.chars, memory: !!payload.memory });
        else if (type === 'done' && payload.text && !full) { full = payload.text; p.onToken?.(payload.text); }
        else if (type === 'error') throw new Error(payload.message || '对话失败');
      }
    }
    return full;
  },

  nodes: () => req<unknown[]>('/api/nodes'),
  workflows: () => req<{ id: string; name: string; updated_at: number }[]>('/api/workflows'),
  loadWorkflow: (id) => req<{ id: string; name: string; graph_json: string }>('/api/workflows/' + encodeURIComponent(id)),
  saveWorkflow: (p) => put<{ id: string; name: string }>('/api/workflows', p),

  async runWorkflow(graph, chapterId, onEvent) {
    const res = await fetch(BASE + withBook('/api/workflows/run'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph, chapterId }),
    });
    if (!res.ok || !res.body) {
      const t = await res.text().catch(() => '');
      throw new Error('HTTP ' + res.status + ' ' + t.slice(0, 200));
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let done: { order: string[]; ms: number } | null = null;
    for (;;) {
      const { done: fin, value } = await reader.read();
      if (fin) break;
      buf += dec.decode(value, { stream: true });
      const blocks = buf.split(String.fromCharCode(10, 10));
      buf = blocks.pop() || '';
      for (const block of blocks) {
        const ev = /^event: (.+)$/m.exec(block);
        const da = /^data: (.+)$/m.exec(block);
        if (!da) continue;
        let payload: any;
        try { payload = JSON.parse(da[1]); } catch { continue; }
        const type = ev ? ev[1].trim() : 'message';
        if (type === 'done') done = { order: payload.order || [], ms: payload.ms || 0 };
        if (type === 'error') throw new Error(payload.message || '运行失败');
        onEvent({ type, ...payload });
      }
    }
    return done || { order: [], ms: 0 };
  },

  getRules: () => req<{ book: string; exists: boolean; rules: Record<string, unknown> }>('/api/rules'),
  setRules: (patch) => put<{ ok: boolean; rules: Record<string, unknown> }>('/api/rules', patch),
  saveMemory: (text, file) => post<{ ok: boolean; file: string }>('/api/memory', { text, file }),

  characters: () => req<any[]>('/api/characters'),
  saveCharacter: (p) => (p.id
    ? req('/api/characters/' + encodeURIComponent(p.id), { method: 'PUT', body: JSON.stringify(p) })
    : post('/api/characters', p)) as Promise<any>,
  deleteCharacter: (id) => req<{ ok: boolean }>('/api/characters/' + encodeURIComponent(id), { method: 'DELETE' }),

  memoryFiles: () => req<{ name: string; size: number }[]>('/api/files/memory'),
  readMemory: (name) => req<{ content: string }>('/api/files/memory/' + encodeURIComponent(name)).then((r) => r.content),
  saveMemoryFile: (name, content) => req<{ name: string; size: number }>('/api/files/memory/' + encodeURIComponent(name), {
    method: 'PUT', body: JSON.stringify({ content }),
  }),

  lore: () => req<any[]>('/api/lore'),
  saveLore: (p) => (p.id
    ? req('/api/lore/' + encodeURIComponent(p.id), { method: 'PUT', body: JSON.stringify(p) })
    : post('/api/lore', p)) as Promise<any>,
  deleteLore: (id) => req<{ ok: boolean }>('/api/lore/' + encodeURIComponent(id), { method: 'DELETE' }),

  books: () => req<{ root: string; books: BookMeta[] }>('/api/books'),
  createBook: (name) => post<BookMeta>('/api/books', { name }),
  setBook: (dir) => { currentBook = dir; },
};
