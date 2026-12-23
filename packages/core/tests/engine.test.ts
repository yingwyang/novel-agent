import { describe, it, expect } from 'vitest';
import { topoSort, runWorkflow, WorkflowError } from '../src/engine.ts';
import { coreNodes } from '../src/nodes.ts';
import type { Graph, DataSource, LlmClient, Chapter, Character } from '../src/types.ts';

function makeData(over: Partial<DataSource> = {}): DataSource {
  const ch: Chapter = { id: 'c1', title: '第一章', content: '我把手放在阿青的膝盖上。阿青的膝盖绷了一下。阿青慢慢松开。屋里很静。', ord: 1 };
  const chars: Character[] = [{ id: 'n', name: '阿青', level: 2, talent: '共感', skills: [{ name: '耐力', level: 2 }] }];
  const base: DataSource = {
    async getChapter(id) { return id === 'c1' ? ch : null; },
    async getPrevChapters() { return '前文内容'; },
    async getCharacters() { return chars; },
    async getSkillsFor() { return []; },
    async getLore() { return []; },
    async getOutline() { return null; },
    async getGlossary() { return []; },
    async writeChapter() {}
  };
  return Object.assign(base, over);
}

const mockLlm: LlmClient = {
  async complete(req) { return '模型输出：' + req.user.slice(0, 10); }
};

describe('引擎', () => {
  it('拓扑排序线性图', () => {
    const g: Graph = {
      nodes: [
        { id: 'a', type: 'readChapter', params: {} },
        { id: 'b', type: 'template', params: {} },
        { id: 'c', type: 'llm', params: {} }
      ],
      edges: [
        { from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'chapter' } },
        { from: { node: 'b', port: 'text' }, to: { node: 'c', port: 'prompt' } }
      ]
    };
    expect(topoSort(g)).toEqual(['a', 'b', 'c']);
  });

  it('有环时报错', () => {
    const g: Graph = {
      nodes: [
        { id: 'a', type: 'template', params: {} },
        { id: 'b', type: 'template', params: {} }
      ],
      edges: [
        { from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'chapter' } },
        { from: { node: 'b', port: 'text' }, to: { node: 'a', port: 'chapter' } }
      ]
    };
    expect(() => topoSort(g)).toThrow(/cycle/);
  });

  it('端到端：读章节→拼模板→LLM→检查→显示', async () => {
    const g: Graph = {
      nodes: [
        { id: 'r', type: 'readChapter', params: {} },
        { id: 'ch', type: 'readCharacter', params: {} },
        { id: 't', type: 'template', params: { template: '人物：{{characters}}\n正文：{{chapter}}' } },
        { id: 'l', type: 'llm', params: { system: '你是小说写手' } },
        { id: 'k', type: 'ruleCheck', params: {} },
        { id: 'd', type: 'display', params: {} }
      ],
      edges: [
        { from: { node: 'r', port: 'text' }, to: { node: 't', port: 'chapter' } },
        { from: { node: 'ch', port: 'text' }, to: { node: 't', port: 'characters' } },
        { from: { node: 't', port: 'text' }, to: { node: 'l', port: 'prompt' } },
        { from: { node: 'l', port: 'text' }, to: { node: 'k', port: 'text' } },
        { from: { node: 'l', port: 'text' }, to: { node: 'd', port: 'text' } },
        { from: { node: 'k', port: 'problems' }, to: { node: 'd', port: 'problems' } }
      ]
    };
    const ctx = { data: makeData(), llm: mockLlm, currentChapterId: 'c1', vars: {}, outputs: {} };
    const events: string[] = [];
    const res = await runWorkflow(g, coreNodes, ctx, e => events.push(e.type + ':' + e.nodeId));
    expect(res.order.length).toBe(6);
    expect(res.outputs['d'].text).toContain('模型输出');
    expect(Array.isArray(res.outputs['k'].problems)).toBe(true);
    expect(events.filter(e => e.startsWith('done')).length).toBe(6);
  });

  it('缺输入时报错并带 nodeId', async () => {
    const g: Graph = {
      nodes: [{ id: 'k', type: 'ruleCheck', params: {} }],
      edges: []
    };
    const ctx = { data: makeData(), llm: mockLlm, currentChapterId: 'c1', vars: {}, outputs: {} };
    await expect(runWorkflow(g, coreNodes, ctx)).rejects.toThrow(WorkflowError);
  });

  it('上游失败时下游不执行', async () => {
    const bad: LlmClient = { async complete() { throw new Error('boom'); } };
    const g: Graph = {
      nodes: [
        { id: 'r', type: 'readChapter', params: {} },
        { id: 'l', type: 'llm', params: {} },
        { id: 'd', type: 'display', params: {} }
      ],
      edges: [
        { from: { node: 'r', port: 'text' }, to: { node: 'l', port: 'prompt' } },
        { from: { node: 'l', port: 'text' }, to: { node: 'd', port: 'text' } }
      ]
    };
    const ctx = { data: makeData(), llm: bad, currentChapterId: 'c1', vars: {}, outputs: {} };
    await expect(runWorkflow(g, coreNodes, ctx)).rejects.toThrow(/boom/);
  });
});
