import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { runWorkflow, WorkflowError } from '../src/engine.ts';
import { validateWorkflow, toGraph, parseWorkflow } from '../src/workflow.ts';
import type { DataSource, LlmClient, Graph } from '../src/types.ts';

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
const llm: LlmClient = { async complete() { return 'x'; } };
const ctx = () => ({
  data, llm, currentChapterId: 'c1', vars: {}, outputs: {} as Record<string, unknown>,
  runGraph: async () => ({}),
} as any);

describe('边界情况', () => {
  it('循环收到 undefined 时报错而不是静默空转', async () => {
    await expect(
      REC['forEach'].run(ctx() as any, { itemVar: 'i', maxIterations: 5, body: { nodes: [], edges: [] } }, {})
    ).rejects.toThrow(/items 为空/);
  });

  it('循环收到非数组时报错', async () => {
    await expect(
      REC['forEach'].run(ctx() as any, { itemVar: 'i', maxIterations: 5, body: { nodes: [], edges: [] } }, { items: 'not-an-array' })
    ).rejects.toThrow(/必须是数组/);
  });

  it('空数组循环返回 0，不报错', async () => {
    const r = await REC['forEach'].run(ctx() as any, { itemVar: 'i', maxIterations: 5, body: { nodes: [], edges: [] } }, { items: [] });
    expect(r.count).toBe(0);
    expect(r.results).toEqual([]);
  });

  it('循环超过 maxIterations 会被截断', async () => {
    let ran = 0;
    const c: any = ctx();
    c.runGraph = async () => { ran++; return {}; };
    const r = await REC['forEach'].run(c, { itemVar: 'i', maxIterations: 2, body: { nodes: [], edges: [] } }, { items: [1, 2, 3, 4, 5] });
    expect(ran).toBe(2);
    expect(r.count).toBe(2);
  });

  it('循环缺少 body 子图时报错', async () => {
    await expect(
      REC['forEach'].run(ctx() as any, { itemVar: 'i', maxIterations: 5 }, { items: [1] })
    ).rejects.toThrow(/缺少 body/);
  });

  it('重试缺少 body 时报错', async () => {
    await expect(
      REC['retry'].run(ctx() as any, { maxAttempts: 2, stopWhen: 'pass' }, { prompt: 'x' })
    ).rejects.toThrow(/缺少 body/);
  });

  it('重试的 stopWhen 语法错误会抛异常（不静默）', async () => {
    const c: any = ctx();
    c.runGraph = async () => ({ n: { pass: true } });
    await expect(
      REC['retry'].run(c, { maxAttempts: 2, stopWhen: 'pass &&', body: { nodes: [], edges: [] } }, { prompt: 'x' })
    ).rejects.toThrow(/表达式错误/);
  });

  it('子图里节点报错会冒泡到 runWorkflow', async () => {
    const g: Graph = {
      nodes: [{ id: 'bad', type: 'appendParagraph', params: {} }],
      edges: [],
    };
    await expect(runWorkflow(g, REC, ctx() as any)).rejects.toThrow();
  });

  it('节点缺必填输入时报出节点 id', async () => {
    const g: Graph = {
      nodes: [{ id: 'llmnode', type: 'llm', params: {} }],
      edges: [],
    };
    try {
      await runWorkflow(g, REC, ctx() as any);
      expect.fail('应该抛错');
    } catch (e) {
      expect((e as WorkflowError).nodeId).toBe('llmnode');
      expect((e as Error).message).toContain('prompt');
    }
  });

  it('环检测报出环上节点', async () => {
    const wf = {
      schemaVersion: '1.0', id: 'x', name: 'x',
      nodes: [
        { id: 'a', type: 'template', version: '1', params: {} },
        { id: 'b', type: 'template', version: '1', params: {} },
      ],
      edges: [
        { from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'chapter' } },
        { from: { node: 'b', port: 'text' }, to: { node: 'a', port: 'chapter' } },
      ],
    };
    const r = validateWorkflow(wf, REC);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/cycle|环/);
  });

  it('未知节点类型在加载时被拒', async () => {
    const wf = {
      schemaVersion: '1.0', id: 'x', name: 'x',
      nodes: [{ id: 'a', type: '不存在的节点', version: '1', params: {} }],
      edges: [],
    };
    const r = validateWorkflow(wf, REC);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('未知节点类型');
  });

  it('toGraph 保留节点参数', () => {
    const g = toGraph({
      schemaVersion: '1.0', id: 'x', name: 'x',
      nodes: [{ id: 'a', type: 'template', version: '1', params: { template: 'hi {{chapter}}' } }],
      edges: [],
    });
    expect((g.nodes[0].params as any).template).toBe('hi {{chapter}}');
  });

  it('parseWorkflow 对空字符串给出可读错误', () => {
    const r = parseWorkflow('');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('JSON');
  });

  it('parseWorkflow 对数组输入拒绝', () => {
    const r = parseWorkflow('[]');
    expect(r.ok).toBe(false);
  });

  it('深度嵌套子图能执行（两层循环）', async () => {
    const inner: Graph = {
      nodes: [
        { id: 'tpl', type: 'template', params: { template: '{{items}}' } },
        { id: 'ap', type: 'appendParagraph', params: { markPlanDone: false } },
      ],
      edges: [{ from: { node: 'tpl', port: 'text' }, to: { node: 'ap', port: 'text' } }],
    };
    const outer: Graph = {
      nodes: [{ id: 'inner-loop', type: 'forEach', params: { itemVar: 'j', maxIterations: 3, body: inner } }],
      edges: [],
    };
    const c: any = ctx();
    c.runGraph = async (g: Graph, scope?: Record<string, unknown>) => {
      const sub: any = { ...c, vars: { ...(scope || {}) }, outputs: {} };
      sub.runGraph = c.runGraph;
      sub.data = { ...data, async appendParagraph() { return { totalWords: 1 }; } };
      return (await runWorkflow(g, REC, sub)).outputs;
    };
    // 外层每项是一个数组，变量名叫 items，内层循环直接读 ctx.vars.items
    const r = await REC['forEach'].run(c, { itemVar: 'items', maxIterations: 5, body: outer }, { items: [['x', 'y'], ['z']] });
    expect(r.count).toBe(2);
  });
});