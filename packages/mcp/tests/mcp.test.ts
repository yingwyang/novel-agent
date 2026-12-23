import { describe, it, expect, beforeAll } from 'vitest';
import { createMcpHandler, PROTOCOL_VERSION } from '../src/index.ts';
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
const llm: LlmClient = { async complete(req) { return '生成：' + req.user.slice(0, 6); } };

let h: ReturnType<typeof createMcpHandler>;
beforeAll(() => { h = createMcpHandler({ data, llm, defaultChapterId: 'c1' }); });

function parse(res: any) { return JSON.parse(res.result.content[0].text); }

describe('MCP server', () => {
  it('initialize 返回协议版本与能力', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((r as any).result.protocolVersion).toBe(PROTOCOL_VERSION);
    expect((r as any).result.capabilities.tools).toBeDefined();
  });

  it('tools/list 列出四个工具', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = (r as any).result.tools.map((t: any) => t.name);
    expect(names).toEqual(['check_text', 'validate_workflow', 'run_workflow', 'list_nodes']);
  });

  it('check_text 抓违禁词', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_text', arguments: { text: '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。', rules: { bannedPronouns: ['那里'] } } } });
    const out = parse(r);
    expect(out.summary.error).toBeGreaterThan(0);
  });

  it('check_text 干净文本零错误', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'check_text', arguments: { text: '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。' } } });
    expect(parse(r).summary.error).toBe(0);
  });

  it('validate_workflow 拒端口错配', async () => {
    const graph = { schemaVersion: '1.0', id: 'y', name: 't',
      nodes: [{ id: 'a', type: 'ruleCheck', version: '1', params: {} }, { id: 'b', type: 'llm', version: '1', params: {} }],
      edges: [{ from: { node: 'a', port: 'problems' }, to: { node: 'b', port: 'prompt' } }] };
    const r = await h.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'validate_workflow', arguments: { graph } } });
    expect(parse(r).ok).toBe(false);
  });

  it('run_workflow 端到端', async () => {
    const graph = { schemaVersion: '1.0', id: 'z', name: 'run',
      nodes: [
        { id: 'a', type: 'readChapter', version: '1', params: {} },
        { id: 't', type: 'template', version: '1', params: { template: '写：{{chapter}}' } },
        { id: 'l', type: 'llm', version: '1', params: { system: 's' } },
      ],
      edges: [
        { from: { node: 'a', port: 'text' }, to: { node: 't', port: 'chapter' } },
        { from: { node: 't', port: 'text' }, to: { node: 'l', port: 'prompt' } },
      ] };
    const r = await h.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'run_workflow', arguments: { graph } } });
    const out = parse(r);
    expect(out.ok).toBe(true);
    expect(out.order.length).toBe(3);
    expect(out.outputs['l'].text).toContain('生成：');
  });

  it('list_nodes 返回 11 个节点', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'list_nodes', arguments: {} } });
    expect(parse(r).length).toBe(20);
  });

  it('未知方法返回 -32601', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 8, method: 'nope' });
    expect((r as any).error.code).toBe(-32601);
  });

  it('未知工具返回错误', async () => {
    const r = await h.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'nope', arguments: {} } });
    expect((r as any).error.message).toContain('未知工具');
  });
});