import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { listen } from '../src/index.ts';
import type { DataSource, LlmClient } from '@novel-agent/core';

const data: DataSource = {
  async getChapter(id) { return id === 'c1' ? { id: 'c1', title: '第一章', content: '我把手放在阿青的膝盖上。阿青的膝盖绷了一下。阿青慢慢松开。', ord: 1 } : null; },
  async getPrevChapters() { return '前文'; },
  async getCharacters() { return []; },
  async getSkillsFor() { return []; },
  async getLore() { return []; },
  async getOutline() { return null; },
  async getGlossary() { return []; },
  async writeChapter() {},
};
const llm: LlmClient = { async complete(req) { return '生成：' + req.user.slice(0, 8); } };

let base = '';
let close: () => Promise<void>;

beforeAll(async () => {
  const s = await listen({ port: 0, data, llm, defaultChapterId: 'c1' });
  base = s.url;
  close = s.close;
});

afterAll(async () => { await close?.(); });

describe('HTTP server', () => {
  it('健康检查', async () => {
    const r = await fetch(base + '/api/health');
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.ok).toBe(true);
    expect(j.nodes).toBe(20);   // 加了 writeMemory
  });

  it('节点清单', async () => {
    const r = await fetch(base + '/api/nodes');
    const j = await r.json();
    expect(Array.isArray(j)).toBe(true);
    expect(j.length).toBe(20);
    const llmNode = j.find((n: any) => n.type === 'llm');
    expect(llmNode.params.length).toBe(4);
  });

  it('规则检查：干净文本', async () => {
    const r = await fetch(base + '/api/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。' }),
    });
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.summary.error).toBe(0);
  });

  it('规则检查：违禁词被抓', async () => {
    const r = await fetch(base + '/api/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // 词表是书的数据，测试自己带一份，不依赖内置默认
      body: JSON.stringify({
        text: '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。',
        config: { bannedPronouns: ['那里'] },
      }),
    });
    const j = await r.json();
    expect(j.summary.error).toBeGreaterThan(0);
  });

  it('缺 text 返回 400', async () => {
    const r = await fetch(base + '/api/check', { method: 'POST', body: '{}' });
    expect(r.status).toBe(400);
  });

  it('工作流校验：合法通过', async () => {
    const graph = {
      schemaVersion: '1.0', id: 'wf_x', name: 't',
      nodes: [
        { id: 'a', type: 'readChapter', version: '1', params: {} },
        { id: 'b', type: 'display', version: '1', params: {} },
      ],
      edges: [{ from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'text' } }],
    };
    const r = await fetch(base + '/api/workflows/validate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph }),
    });
    const j = await r.json();
    expect(j.ok).toBe(true);
  });

  it('工作流校验：端口不匹配被拒', async () => {
    const graph = {
      schemaVersion: '1.0', id: 'wf_y', name: 't',
      nodes: [
        { id: 'a', type: 'ruleCheck', version: '1', params: {} },
        { id: 'b', type: 'llm', version: '1', params: {} },
      ],
      edges: [{ from: { node: 'a', port: 'problems' }, to: { node: 'b', port: 'prompt' } }],
    };
    const r = await fetch(base + '/api/workflows/validate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph }),
    });
    const j = await r.json();
    expect(j.ok).toBe(false);
  });

  it('运行工作流：SSE 返回完整事件流', async () => {
    const graph = {
      schemaVersion: '1.0', id: 'wf_z', name: 'run',
      nodes: [
        { id: 'a', type: 'readChapter', version: '1', params: {} },
        { id: 't', type: 'template', version: '1', params: { template: '正文：{{chapter}}' } },
        { id: 'l', type: 'llm', version: '1', params: { system: '你是写手' } },
        { id: 'd', type: 'display', version: '1', params: {} },
      ],
      edges: [
        { from: { node: 'a', port: 'text' }, to: { node: 't', port: 'chapter' } },
        { from: { node: 't', port: 'text' }, to: { node: 'l', port: 'prompt' } },
        { from: { node: 'l', port: 'text' }, to: { node: 'd', port: 'text' } },
      ],
    };
    const r = await fetch(base + '/api/workflows/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph }),
    });
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    const text = await r.text();
    expect(text).toContain('event: node');
    expect(text).toContain('event: done');
    expect(text).toContain('生成：');
  });

  it('未知路径 404', async () => {
    const r = await fetch(base + '/api/nope');
    expect(r.status).toBe(404);
  });
});