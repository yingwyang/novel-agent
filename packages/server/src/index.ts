import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import {
  check, DEFAULT_CONFIG,
  validateWorkflow, parseWorkflow, toGraph, runWorkflow,
  Registry, coreNodes, MemoryCache,
  type DataSource, type LlmClient, type NodeRegistry, type RunContext,
} from '@novel-agent/core';
import {
  listBooks, createBook, openBook, bookPath,
  listFiles, readFile2, writeFile2, appendFile2, memoryDigest,
  readRules, writeRules, type BookRules,
  type Store, type BookMeta,
} from '@novel-agent/store';
import { storeToDataSource } from './store-adapter.ts';
import { Router, type RouteRequest, type RouteResponse } from './router.ts';

export interface ServerOptions {
  port?: number;
  host?: string;
  /** 多书模式：工作区根目录，每本书是它的一个子目录 */
  booksRoot?: string;
  /** 单书模式：直接给一个 store（测试与嵌入用） */
  store?: Store;
  /** 兼容旧用法：只给 DataSource 时只有引擎相关端点 */
  data?: DataSource;
  llm: LlmClient;
  registry?: Registry;
  defaultChapterId?: string;
  /** 设置后所有非 health 请求都要 token */
  token?: string;
  /** 前端构建产物目录，给就托管静态文件 */
  staticDir?: string;
  maxBodyBytes?: number;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
};

function sendJson(res: ServerResponse, code: number, body: unknown): void {
  if (res.writableEnded) return;
  const text = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(text);
}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error('请求体超过 ' + limit + ' 字节');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function openSse(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  });
  let closed = false;
  req.on('close', () => { closed = true; });
  res.on('close', () => { closed = true; });
  return {
    aborted: () => closed,
    send: (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      try {
        res.write('event: ' + event + String.fromCharCode(10));
        res.write('data: ' + JSON.stringify(data) + String.fromCharCode(10, 10));
      } catch {
        closed = true;
      }
    },
    end: () => { if (!res.writableEnded) res.end(); },
  };
}

export function createServer(opts: ServerOptions) {
  const registry = opts.registry || new Registry();
  if (!opts.registry) registry.register(Object.values(coreNodes));
  const nodeRecord: NodeRegistry = registry.toRecord();
  const store = opts.store;
  const fixedData: DataSource = opts.data || (store ? storeToDataSource(store) : (null as unknown as DataSource));

  // ── 多书：按 ?book=<dir> 选库，打开的连接缓存住 ──────────────
  const bookCache = new Map<string, Store>();
  const defaultBookDir = opts.booksRoot ? (listBooks(opts.booksRoot)[0]?.dir || '') : '';

  function storeFor(dir?: string | null): Store {
    if (!opts.booksRoot) {
      if (!store) throw new HttpError(501, '服务未配置数据源');
      return store;
    }
    const target = dir || defaultBookDir;
    if (!target) throw new HttpError(404, '工作区里还没有书，先创建一本');
    const hit = bookCache.get(target);
    if (hit) return hit;
    const s = openBook(opts.booksRoot, target);
    bookCache.set(target, s);
    return s;
  }

  const dataFor = (dir?: string | null): DataSource => {
    if (!opts.booksRoot) return fixedData;
    const target = dir || defaultBookDir;
    const bookDir = bookPath(opts.booksRoot, target);
    // memory 落到这本书自己的 memory/ 目录
    return storeToDataSource(storeFor(target), (file, text, mode) => {
      if (mode === 'overwrite') writeFile2(bookDir, 'memory', file, text + String.fromCharCode(10));
      else appendFile2(bookDir, 'memory', file, text);
    });
  };
  const maxBody = opts.maxBodyBytes ?? 4 * 1024 * 1024;

  const r = new Router();

  const bodyJson = (req: RouteRequest): Record<string, unknown> => {
    if (!req.body) return {};
    const v = JSON.parse(req.body);
    return (v && typeof v === 'object') ? v as Record<string, unknown> : {};
  };

  const needStore = (req: RouteRequest): Store => storeFor(req.query.get('book'));

  // ── 引擎 ──────────────────────────────────────────────
  r.get('/api/health', async () => ({
    json: {
      ok: true, nodes: registry.size, version: '0.2.0',
      store: !!(store || opts.booksRoot), books: !!opts.booksRoot,
    },
  }));

  r.get('/api/nodes', async () => ({
    json: registry.list().map((n) => ({
      type: n.type, version: n.version, label: n.label, category: n.category,
      description: n.description, inputs: n.inputs, outputs: n.outputs, params: n.params,
    })),
  }));

  r.post('/api/check', async (req) => {
    const b = bodyJson(req);
    if (typeof b.text !== 'string') throw new HttpError(400, 'text 必填');
    // 优先级：请求里显式给的 > 这本书的 rules.json > 内置最小集
    const bookRules = opts.booksRoot
      ? readRules(bookPath(opts.booksRoot, req.query.get('book') || defaultBookDir)) || {}
      : {};
    const problems = check(b.text, { ...DEFAULT_CONFIG, ...bookRules, ...((b.config as object) || {}) });
    return {
      json: {
        problems,
        summary: {
          error: problems.filter((p) => p.severity === 'error').length,
          warn: problems.filter((p) => p.severity === 'warn').length,
        },
      },
    };
  });

  r.post('/api/workflows/validate', async (req) => {
    const b = bodyJson(req);
    return { json: validateWorkflow(b.graph ?? b, nodeRecord) };
  });

  // ── 数据 ──────────────────────────────────────────────
  r.get('/api/books', async () => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    return { json: { root: opts.booksRoot, books: listBooks(opts.booksRoot) } };
  });

  r.post('/api/books', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const b = bodyJson(req);
    if (typeof b.name !== 'string' || !b.name.trim()) throw new HttpError(400, 'name 必填');
    const meta = createBook(opts.booksRoot, b.name);
    bookCache.set(meta.dir, openBook(opts.booksRoot, meta.dir));
    return { json: meta };
  });

  r.get('/api/bootstrap', async (req) => ({ json: needStore(req).bootstrap() }));

  r.get('/api/chapters/:id', async (req) => {
    const ch = needStore(req).getChapter(req.params.id);
    if (!ch) throw new HttpError(404, '章节不存在');
    return { json: ch };
  });

  r.get('/api/chapters/:id/versions', async (req) => ({ json: needStore(req).versions(req.params.id) }));

  r.get('/api/versions/:id', async (req) => {
    const row = needStore(req).getVersionContent(req.params.id);
    if (!row) throw new HttpError(404, '版本不存在');
    return { json: row };
  });

  // 单次生成（写作界面右侧「生成」面板用），不走工作流
  r.post('/api/generate', async (req) => {
    const b = bodyJson(req);
    if (typeof b.user !== 'string' || !b.user.trim()) throw new HttpError(400, 'user 必填');
    const text = await opts.llm.complete({
      system: b.system ? String(b.system) : '',
      user: b.user,
      model: b.model ? String(b.model) : undefined,
      temperature: b.temperature === undefined ? 0.9 : Number(b.temperature),
      maxTokens: b.maxTokens === undefined ? 2000 : Number(b.maxTokens),
    });
    return { json: { text } };
  });

  r.post('/api/chapters/:id/save', async (req) => {
    const b = bodyJson(req);
    if (typeof b.content !== 'string') throw new HttpError(400, 'content 必填');
    const out = needStore(req).saveChapter(req.params.id, b.content, String(b.note || 'edit'));
    return { json: { ok: true, ...out } };
  });

  r.post('/api/chapters/:id/append', async (req) => {
    const b = bodyJson(req);
    if (typeof b.text !== 'string') throw new HttpError(400, 'text 必填');
    const out = needStore(req).appendChapter(req.params.id, b.text, b.separator === undefined ? undefined : String(b.separator));
    return { json: { ok: true, ...out } };
  });

  r.post('/api/chapters/:id/restore', async (req) => {
    const b = bodyJson(req);
    if (typeof b.versionId !== 'string') throw new HttpError(400, 'versionId 必填');
    return { json: needStore(req).restore(req.params.id, b.versionId) };
  });

  r.get('/api/chapters/:id/plans', async (req) => ({ json: needStore(req).getPlans(req.params.id) }));

  r.put('/api/chapters/:id/plans', async (req) => {
    const b = bodyJson(req);
    const plans = Array.isArray(b.plans) ? b.plans as { summary: string; done?: boolean }[] : null;
    if (!plans) throw new HttpError(400, 'plans 必须是数组');
    needStore(req).setPlans(req.params.id, plans.map((p) => ({ summary: String(p.summary || ''), done: !!p.done })));
    return { json: { ok: true, count: plans.length } };
  });

  r.post('/api/chapters/:id/plans/:ord/done', async (req) => {
    needStore(req).markPlanDone(req.params.id, Number(req.params.ord));
    return { json: { ok: true } };
  });

  r.get('/api/workflows', async (req) => ({
    json: needStore(req).getWorkflows().map((w: { id: string; name: string; updated_at: number }) => ({ id: w.id, name: w.name, updated_at: w.updated_at })),
  }));

  r.get('/api/workflows/:id', async (req) => {
    const wf = needStore(req).getWorkflow(req.params.id);
    if (!wf) throw new HttpError(404, '工作流不存在');
    return { json: wf };
  });

  r.put('/api/workflows', async (req) => {
    const b = bodyJson(req);
    if (typeof b.name !== 'string') throw new HttpError(400, 'name 必填');
    const wf = needStore(req).saveWorkflow({ id: b.id ? String(b.id) : undefined, name: b.name, graph: b.graph ?? { nodes: [], edges: [] } });
    return { json: { id: wf.id, name: wf.name, updated_at: wf.updated_at } };
  });

  r.delete('/api/workflows/:id', async (req) => {
    needStore(req).deleteWorkflow(req.params.id);
    return { json: { ok: true } };
  });

  r.get('/api/settings', async (req) => {
    const s = needStore(req).getSettings();
    // apiKey 只回报存在性，明文永不出服务
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === 'apiKey') { out.apiKeySet = v ? '1' : '0'; continue; }
      out[k] = v;
    }
    if (out.apiKeySet === undefined) out.apiKeySet = '0';
    return { json: out };
  });

  r.put('/api/settings', async (req) => {
    const b = bodyJson(req);
    const patch: Record<string, string> = {};
    for (const [k, v] of Object.entries(b)) {
      if (v === undefined || v === null) continue;
      if (k === 'apiKey' && v === '__clear__') { patch.apiKey = ''; continue; }
      patch[k] = String(v);
    }
    needStore(req).setSettings(patch);
    return { json: { ok: true } };
  });

  // ── 对话窗口：与工作流共享同一份上下文 ────────────────
  // 上下文来源统一走 buildContext：人物 + memory/ 摘要 + 当前章尾部。
  // 工作流和对话都从这一处取，不各拼一份。
  function buildContext(req: RouteRequest, chapterId: string, budget = 6000) {
    if (!opts.booksRoot) return { system: '', digestUsed: false, chapterTail: '' };
    const dir = req.query.get('book') || defaultBookDir;
    const s = storeFor(dir);
    const characters = s.getCharacters('on_stage');
    const charText = characters
      .map((c) => c.name + '（Lv' + c.level + (c.talent ? '，' + c.talent : '') + '）' +
        ((c.skills && c.skills.length) ? '：' + c.skills.map((k) => k.name + 'Lv' + k.level).join('、') : ''))
      .join(String.fromCharCode(10));

    const digest = memoryDigest(bookPath(opts.booksRoot, dir), Math.floor(budget * 0.4));

    let chapterTail = '';
    if (chapterId) {
      const ch = s.getChapter(chapterId);
      if (ch) chapterTail = ch.content.slice(-Math.floor(budget * 0.4));
    }

    const parts: string[] = [];
    if (charText) parts.push('【人物】' + String.fromCharCode(10) + charText);
    if (digest) parts.push('【记忆】' + String.fromCharCode(10) + digest);
    if (chapterTail) parts.push('【当前章末尾】' + String.fromCharCode(10) + chapterTail);
    return { system: parts.join(String.fromCharCode(10, 10)), digestUsed: !!digest, chapterTail };
  }

  r.get('/api/chat/context', async (req) => {
    const ctx = buildContext(req, req.query.get('chapterId') || '');
    return { json: { system: ctx.system, chars: ctx.system.length, memory: ctx.digestUsed } };
  });

  // ── 构思板块：人物 / 世界观 ────────────────────────────
  r.get('/api/characters', async (req) => ({
    json: needStore(req).getCharacters(req.query.get('selector') === 'on_stage' ? 'on_stage' : 'all'),
  }));

  r.post('/api/characters', async (req) => {
    const b = bodyJson(req);
    const s = needStore(req);
    const ch = s.saveCharacter({
      name: String(b.name || ''),
      level: b.level === undefined ? 1 : Number(b.level),
      talent: b.talent === undefined ? undefined : String(b.talent),
      note: b.note === undefined ? undefined : String(b.note),
      onStage: !!b.onStage,
      role: b.role === undefined ? undefined : String(b.role),
      age: b.age === undefined || b.age === null ? undefined : Number(b.age),
      state: b.state === undefined ? undefined : String(b.state),
    });
    if (Array.isArray(b.skills)) {
      s.setCharacterSkills(ch.id, b.skills as { name: string; level: number }[]);
      const fresh = s.getCharacters('all').find((x) => x.id === ch.id);
      return { json: fresh || ch };
    }
    return { json: ch };
  });

  r.put('/api/characters/:id', async (req) => {
    const b = bodyJson(req);
    const s = needStore(req);
    const ch = s.saveCharacter({
      id: req.params.id,
      name: String(b.name || ''),
      level: b.level === undefined ? 1 : Number(b.level),
      talent: b.talent === undefined ? undefined : String(b.talent),
      note: b.note === undefined ? undefined : String(b.note),
      onStage: !!b.onStage,
      role: b.role === undefined ? undefined : String(b.role),
      age: b.age === undefined || b.age === null ? undefined : Number(b.age),
      state: b.state === undefined ? undefined : String(b.state),
    });
    if (Array.isArray(b.skills)) {
      s.setCharacterSkills(req.params.id, b.skills as { name: string; level: number }[]);
      const fresh = s.getCharacters('all').find((x) => x.id === req.params.id);
      return { json: fresh || ch };
    }
    return { json: ch };
  });

  r.delete('/api/characters/:id', async (req) => {
    needStore(req).deleteCharacter(req.params.id);
    return { json: { ok: true } };
  });

  r.get('/api/lore', async (req) => {
    const tags = (req.query.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean);
    return { json: needStore(req).getLore(tags) };
  });

  r.post('/api/lore', async (req) => {
    const b = bodyJson(req);
    return { json: needStore(req).saveLore({
      category: b.category === undefined ? undefined : String(b.category),
      title: String(b.title || ''),
      body_md: b.body_md === undefined ? undefined : String(b.body_md),
      tags: b.tags === undefined ? undefined : String(b.tags),
      ord: b.ord === undefined ? undefined : Number(b.ord),
    }) };
  });

  r.put('/api/lore/:id', async (req) => {
    const b = bodyJson(req);
    return { json: needStore(req).saveLore({
      id: req.params.id,
      category: b.category === undefined ? undefined : String(b.category),
      title: String(b.title || ''),
      body_md: b.body_md === undefined ? undefined : String(b.body_md),
      tags: b.tags === undefined ? undefined : String(b.tags),
      ord: b.ord === undefined ? undefined : Number(b.ord),
    }) };
  });

  r.delete('/api/lore/:id', async (req) => {
    needStore(req).deleteLore(req.params.id);
    return { json: { ok: true } };
  });

  // ── 每本书的写作规则（词表 / 阈值 / 段落模式）─────────
  r.get('/api/rules', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const dir = req.query.get('book') || defaultBookDir;
    const dirPath = bookPath(opts.booksRoot, dir);
    return { json: { book: dir, exists: !!readRules(dirPath), rules: readRules(dirPath) || {} } };
  });

  r.put('/api/rules', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const dir = req.query.get('book') || defaultBookDir;
    const b = bodyJson(req);
    const dirPath = bookPath(opts.booksRoot, dir);
    const prev = readRules(dirPath) || {};
    const next: BookRules = { ...prev, ...(b as BookRules) };
    writeRules(dirPath, next);
    return { json: { ok: true, rules: next } };
  });

  // 对话里点「存为记忆」走这里
  r.post('/api/memory', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const b = bodyJson(req);
    if (typeof b.text !== 'string' || !b.text.trim()) throw new HttpError(400, 'text 必填');
    const dir = req.query.get('book') || defaultBookDir;
    const file = String(b.file || 'notes.md').replace(/[\\/]/g, '');
    const mode = b.mode === 'overwrite' ? 'overwrite' : 'append';
    const bookDir = bookPath(opts.booksRoot, dir);
    if (mode === 'overwrite') writeFile2(bookDir, 'memory', file, b.text + String.fromCharCode(10));
    else appendFile2(bookDir, 'memory', file, b.text);
    return { json: { ok: true, file, mode } };
  });

  r.get('/api/files/:kind', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const kind = req.params.kind === 'sessions' ? 'sessions' : 'memory';
    const dir = req.query.get('book') || defaultBookDir;
    return { json: listFiles(bookPath(opts.booksRoot, dir), kind) };
  });

  r.get('/api/files/:kind/:name', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const kind = req.params.kind === 'sessions' ? 'sessions' : 'memory';
    const dir = req.query.get('book') || defaultBookDir;
    return { json: { name: req.params.name, content: readFile2(bookPath(opts.booksRoot, dir), kind, req.params.name) } };
  });

  r.put('/api/files/:kind/:name', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const kind = req.params.kind === 'sessions' ? 'sessions' : 'memory';
    const dir = req.query.get('book') || defaultBookDir;
    const b = bodyJson(req);
    if (typeof b.content !== 'string') throw new HttpError(400, 'content 必填');
    return { json: writeFile2(bookPath(opts.booksRoot, dir), kind, req.params.name, b.content) };
  });

  r.post('/api/files/:kind/:name/append', async (req) => {
    if (!opts.booksRoot) throw new HttpError(501, '未配置工作区');
    const kind = req.params.kind === 'sessions' ? 'sessions' : 'memory';
    const dir = req.query.get('book') || defaultBookDir;
    const b = bodyJson(req);
    if (typeof b.text !== 'string') throw new HttpError(400, 'text 必填');
    return { json: appendFile2(bookPath(opts.booksRoot, dir), kind, req.params.name, b.text) };
  });

  // 对话：SSE 流式，回复同时落 sessions/
  r.post('/api/chat', async (req) => {
    const b = bodyJson(req);
    const messages = Array.isArray(b.messages) ? b.messages as { role: string; content: string }[] : [];
    if (!messages.length) throw new HttpError(400, 'messages 必填');
    const chapterId = String(b.chapterId || '');

    const stream = openSse(req.raw.req as IncomingMessage, req.raw.res as ServerResponse);
    const ctx = buildContext(req, chapterId);
    const last = messages[messages.length - 1];
    if (last.role === 'user') stream.send('context', { chars: ctx.system.length, memory: ctx.digestUsed });

    let text = '';
    try {
      const reqArgs = { system: ctx.system, user: last.content, temperature: b.temperature === undefined ? 0.8 : Number(b.temperature), maxTokens: b.maxTokens === undefined ? 2000 : Number(b.maxTokens) };
      // 没有流式能力就退回一次性调用，界面照常拿最终文本
      const out = opts.llm.completeStream
        ? await opts.llm.completeStream(reqArgs, (chunk) => { text += chunk; stream.send('token', { text: chunk }); })
        : await opts.llm.complete(reqArgs).then((t) => { text = t; stream.send('token', { text: t }); return t; });
      if (!text) text = out;
      stream.send('done', { text, chars: text.length });

      // 落盘：一次对话一个文件，按天分
      if (opts.booksRoot) {
        const dir = req.query.get('book') || defaultBookDir;
        const day = new Date().toISOString().slice(0, 10);
        const name = 'chat-' + day + '.md';
        const block = [
          '## ' + new Date().toLocaleString('zh-CN') + (chapterId ? '（章节 ' + chapterId + '）' : ''),
          '',
          '**问**：' + last.content,
          '',
          '**答**：' + text,
        ].join(String.fromCharCode(10));
        appendFile2(bookPath(opts.booksRoot, dir), 'sessions', name, block);
      }
    } catch (e) {
      stream.send('error', { message: e instanceof Error ? e.message : String(e) });
    } finally {
      stream.end();
    }
    return { handled: true };
  });

  // ── 运行工作流（SSE）────────────────────────────────
  r.post('/api/workflows/run', async (req) => {
    const b = bodyJson(req);
    const parsed = parseWorkflow(JSON.stringify(b.graph ?? b), nodeRecord);
    if (!parsed.ok || !parsed.workflow) throw new HttpError(400, JSON.stringify(parsed.errors));

    const stream = openSse(req.raw.req as IncomingMessage, req.raw.res as ServerResponse);
    const runId = 'run_' + Date.now().toString(36);
    const startedAt = Date.now();
    const bookDir = req.query.get('book');
    const runStore = opts.booksRoot ? storeFor(bookDir) : store;
    // 书自己的写作规则注入引擎——引擎不认识任何具体书的偏好
    const bookRules = opts.booksRoot
      ? readRules(bookPath(opts.booksRoot, bookDir || defaultBookDir)) || undefined
      : undefined;
    // 缓存按工作流持久化：同一张图第二次跑，未变的节点直接复用
    let cacheSeed: Record<string, unknown> | undefined;
    try {
      const last = runStore?.raw().prepare(
        'SELECT cache_json FROM workflow_runs WHERE workflow_id=? AND cache_json IS NOT NULL ORDER BY started_at DESC LIMIT 1'
      ).get(parsed.workflow.id) as { cache_json?: string } | undefined;
      if (last?.cache_json) cacheSeed = JSON.parse(last.cache_json);
    } catch { /* 缓存坏了就当没有 */ }
    const cache = new MemoryCache(cacheSeed);

    const ctx: RunContext = {
      data: dataFor(bookDir),
      llm: opts.llm,
      rules: bookRules,
      cache,
      currentChapterId: String(b.chapterId || opts.defaultChapterId || ''),
      vars: parsed.workflow.variables || {},
      outputs: {},
    };
    try {
      if (runStore) runStore.recordRun({ id: runId, workflow_id: parsed.workflow.id, chapter_id: ctx.currentChapterId || null, status: 'running', started_at: startedAt, finished_at: null, cache_json: null, error: null });
      const result = await runWorkflow(toGraph(parsed.workflow), nodeRecord, ctx, (e) => {
        if (!stream.aborted()) stream.send('node', { ...e, kind: e.type });
      });
      stream.send('done', { order: result.order, ms: result.ms, outputs: result.outputs, cached: cache.hits });
      if (runStore) runStore.recordRun({ id: runId, workflow_id: parsed.workflow.id, chapter_id: ctx.currentChapterId || null, status: 'done', started_at: startedAt, finished_at: Date.now(), cache_json: JSON.stringify(cache.dump()), error: null });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      stream.send('error', { message: msg });
      if (runStore) runStore.recordRun({ id: runId, workflow_id: parsed.workflow.id, chapter_id: ctx.currentChapterId || null, status: 'error', started_at: startedAt, finished_at: Date.now(), cache_json: null, error: msg });
    } finally {
      stream.end();
    }
    return { handled: true };
  });

  // ── HTTP 入口 ────────────────────────────────────────
  return createHttpServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.pathname;

    if (req.method === 'OPTIONS') { sendJson(res, 204, {}); return; }

    if (opts.token && path !== '/api/health') {
      const auth = String(req.headers.authorization || '');
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const q = url.searchParams.get('token') || '';
      if (bearer !== opts.token && q !== opts.token) { sendJson(res, 401, { error: 'unauthorized' }); return; }
    }

    const hit = path.startsWith('/api/') ? r.match(req.method || 'GET', path) : null;
    if (hit) {
      try {
        const body = req.method === 'GET' || req.method === 'DELETE' ? '' : await readBody(req, maxBody);
        const out: RouteResponse = await hit.handler({
          method: req.method || 'GET', path, params: hit.params, query: url.searchParams,
          headers: req.headers, body, raw: { req, res },
        });
        if (out.handled) return;
        sendJson(res, out.status ?? 200, out.json ?? { ok: true });
        return;
      } catch (e) {
        if (e instanceof HttpError) { sendJson(res, e.status, { error: e.message }); return; }
        const msg = e instanceof Error ? e.message : String(e);
        // 领域错误映射成正确的状态码，不要一律 500
        if (/不存在/.test(msg)) { sendJson(res, 404, { error: msg }); return; }
        if (/必填|为空|必须是|不合法|超过/.test(msg)) { sendJson(res, 400, { error: msg }); return; }
        sendJson(res, 500, { error: msg });
        return;
      }
    }

    // 静态文件：SPA 回退到 index.html
    if (opts.staticDir) {
      const root = resolve(opts.staticDir);
      const rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '');
      let file = join(root, rel || 'index.html');
      if (!file.startsWith(root)) { sendJson(res, 403, { error: 'forbidden' }); return; }
      if (!existsSync(file) || !statSync(file).isFile()) file = join(root, 'index.html');
      if (existsSync(file)) {
        res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream' });
        createReadStream(file).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { error: 'not found: ' + path });
  });
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = 'HttpError'; }
}

export function listen(opts: ServerOptions): Promise<{ url: string; close: () => Promise<void>; port: number }> {
  const server = createServer(opts);
  const wantPort = opts.port ?? 4000;
  const host = opts.host ?? '127.0.0.1';
  return new Promise((resolveP, reject) => {
    let tries = 0;
    const tryListen = (port: number) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && tries < 20) { tries++; tryListen(port + 1); return; }
        reject(err);
      });
      server.listen(port, host, () => {
        const addr = server.address();
        const actual = typeof addr === 'object' && addr ? addr.port : port;
        resolveP({
          url: 'http://' + host + ':' + actual,
          port: actual,
          close: () => new Promise<void>((r) => server.close(() => r())),
        });
      });
    };
    tryListen(wantPort);
  });
}

export { storeToDataSource } from './store-adapter.ts';