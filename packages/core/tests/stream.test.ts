import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { runWorkflow } from '../src/engine.ts';
import type { DataSource, LlmClient, Graph, NodeEvent } from '../src/types.ts';

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

const data: DataSource = {
  async getChapter() { return { id: 'c1', title: '甲', content: '正文', ord: 1 }; },
  async getPrevChapters() { return ''; },
  async getCharacters() { return []; },
  async getSkillsFor() { return []; },
  async getLore() { return []; },
  async getOutline() { return null; },
  async getGlossary() { return []; },
  async writeChapter() {},
};

const CHUNKS = ['他把手', '放在阿青', '的膝盖上。'];

function makeStreamLlm(): LlmClient & { streamCalls: number; plainCalls: number } {
  const o = {
    streamCalls: 0,
    plainCalls: 0,
    async complete() { o.plainCalls++; return CHUNKS.join(''); },
    async completeStream(_req: any, onChunk: (s: string) => void) {
      o.streamCalls++;
      let full = '';
      for (const c of CHUNKS) { onChunk(c); full += c; }
      return full;
    },
  };
  return o as any;
}

describe('流式生成', () => {
  it('宿主支持流式时，走 completeStream 并逐块推 token 事件', async () => {
    const llm = makeStreamLlm();
    const g: Graph = {
      nodes: [
        { id: 't', type: 'template', params: { template: '写一段' } },
        { id: 'gen', type: 'generate', params: { stream: true } },
      ],
      edges: [{ from: { node: 't', port: 'text' }, to: { node: 'gen', port: 'prompt' } }],
    };
    const events: NodeEvent[] = [];
    const res = await runWorkflow(g, REC, { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} }, e => events.push(e));

    expect(llm.streamCalls).toBe(1);
    expect(llm.plainCalls).toBe(0);
    expect(res.outputs['gen'].text).toBe(CHUNKS.join(''));

    const tokens = events.filter(e => e.type === 'token');
    expect(tokens.length).toBe(3);
    expect(tokens.map(t => t.message).join('')).toBe(CHUNKS.join(''));
    expect(tokens.every(t => t.nodeId === 'gen')).toBe(true);
  });

  it('宿主不支持流式时退回 complete', async () => {
    const llm: LlmClient = { async complete() { return '完整结果'; } };
    const g: Graph = {
      nodes: [
        { id: 't', type: 'template', params: { template: 'x' } },
        { id: 'gen', type: 'generate', params: {} },
      ],
      edges: [{ from: { node: 't', port: 'text' }, to: { node: 'gen', port: 'prompt' } }],
    };
    const events: NodeEvent[] = [];
    const res = await runWorkflow(g, REC, { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} }, e => events.push(e));
    expect(res.outputs['gen'].text).toBe('完整结果');
    expect(events.filter(e => e.type === 'token').length).toBe(0);
  });

  it('多候选时强制走非流式', async () => {
    const llm = makeStreamLlm();
    const g: Graph = {
      nodes: [
        { id: 't', type: 'template', params: { template: 'x' } },
        { id: 'gen', type: 'generate', params: { candidates: 3 } },
      ],
      edges: [{ from: { node: 't', port: 'text' }, to: { node: 'gen', port: 'prompt' } }],
    };
    await runWorkflow(g, REC, { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} });
    expect(llm.streamCalls).toBe(0);
    expect(llm.plainCalls).toBe(3);
  });

  it('stream=false 时走非流式', async () => {
    const llm = makeStreamLlm();
    const g: Graph = {
      nodes: [
        { id: 't', type: 'template', params: { template: 'x' } },
        { id: 'gen', type: 'generate', params: { stream: false } },
      ],
      edges: [{ from: { node: 't', port: 'text' }, to: { node: 'gen', port: 'prompt' } }],
    };
    await runWorkflow(g, REC, { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} });
    expect(llm.streamCalls).toBe(0);
    expect(llm.plainCalls).toBe(1);
  });
});
