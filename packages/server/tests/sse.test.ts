import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { listen } from '../src/index.ts';
import type { DataSource, LlmClient } from '@novel-agent/core';

const data: DataSource = {
  async getChapter() { return { id: 'c1', title: '甲', content: '正文内容', ord: 1 }; },
  async getPrevChapters() { return ''; },
  async getCharacters() { return []; },
  async getSkillsFor() { return []; },
  async getLore() { return []; },
  async getOutline() { return null; },
  async getGlossary() { return []; },
  async writeChapter() {},
};

function streamLlm(chunks: string[]): LlmClient {
  return {
    async complete() { return chunks.join(''); },
    async completeStream(_req, onChunk) {
      for (const c of chunks) onChunk(c);
      return chunks.join('');
    },
  };
}

let base = '';
let close: () => Promise<void>;

beforeAll(async () => {
  const s = await listen({ port: 0, data, llm: streamLlm(['一', '二', '三']), defaultChapterId: 'c1' });
  base = s.url; close = s.close;
});
afterAll(async () => { await close?.(); });

function parseSse(text: string): { event: string; data: unknown }[] {
  const out: { event: string; data: unknown }[] = [];
  const blocks = text.split(String.fromCharCode(10, 10)).filter(b => b.trim());
  for (const b of blocks) {
    const lines = b.split(String.fromCharCode(10));
    const ev = lines.find(l => l.startsWith('event: '));
    const da = lines.find(l => l.startsWith('data: '));
    if (ev && da) out.push({ event: ev.slice(7), data: JSON.parse(da.slice(6)) });
  }
  return out;
}

const WF = {
  schemaVersion: '1.0', id: 'x', name: 'x',
  nodes: [
    { id: 't', type: 'template', version: '1', params: { template: '写一段' } },
    { id: 'g', type: 'generate', version: '1', params: {} },
    { id: 'd', type: 'display', version: '1', params: {} },
  ],
  edges: [
    { from: { node: 't', port: 'text' }, to: { node: 'g', port: 'prompt' } },
    { from: { node: 'g', port: 'text' }, to: { node: 'd', port: 'text' } },
  ],
};

describe('SSE 细节', () => {
  it('事件流格式正确：node 事件 + done 事件', async () => {
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: WF }),
    });
    const text = await r.text();
    const events = parseSse(text);

    expect(events.filter(e => e.event === 'node').length).toBeGreaterThan(0);
    expect(events.filter(e => e.event === 'done').length).toBe(1);

    const done = events.find(e => e.event === 'done')!.data as any;
    expect(done.order).toEqual(['t', 'g', 'd']);
    expect(typeof done.ms).toBe('number');
  });

  it('流式 token 以 type=token 事件推出', async () => {
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: WF }),
    });
    const events = parseSse(await r.text());
    const tokens = events.filter(e => e.event === 'node' && (e.data as any).type === 'token');
    expect(tokens.length).toBe(3);
    expect(tokens.map(t => (t.data as any).message).join('')).toBe('一二三');
  });

  it('工作流报错时发 error 事件而不是 500', async () => {
    const bad = {
      schemaVersion: '1.0', id: 'y', name: 'y',
      nodes: [{ id: 'x', type: 'appendParagraph', version: '1', params: {} }],
      edges: [],
    };
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: bad }),
    });
    expect(r.status).toBe(200);
    const events = parseSse(await r.text());
    const err = events.find(e => e.event === 'error');
    expect(err).toBeDefined();
    expect(String((err!.data as any).message)).toBeTruthy();
  });

  it('非法工作流返回 400 而不是开 SSE', async () => {
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: { schemaVersion: '9.0', id: 'z', name: 'z', nodes: [], edges: [] } }),
    });
    expect(r.status).toBe(400);
    const j = await r.json();
    expect(j.error).toBeDefined();
  });

  it('SSE 响应头正确', async () => {
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: WF }),
    });
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    expect(r.headers.get('cache-control')).toContain('no-cache');
    await r.text();
  });
});
