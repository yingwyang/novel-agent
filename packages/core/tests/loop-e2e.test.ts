import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { runWorkflow } from '../src/engine.ts';
import type { DataSource, LlmClient, Graph } from '../src/types.ts';

function makeData() {
  const log: string[] = [];
  let content = '';
  const data: DataSource = {
    async getChapter() { return { id: 'c1', title: '第一章', content, ord: 1 }; },
    async getPrevChapters() { return content; },
    async getCharacters() { return []; },
    async getSkillsFor() { return []; },
    async getLore() { return []; },
    async getOutline() { return { id: 'c1', title: '章纲', body: '', plan: ['一段', '二段', '三段'] }; },
    async getGlossary() { return []; },
    async writeChapter() {},
    async appendParagraph(_id, t) { content += t + '|'; log.push('append:' + t); return { totalWords: content.length }; },
    async markPlanDone(_id, i) { log.push('done:' + i); },
  };
  return { data, log, getContent: () => content };
}

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

describe('循环工作流端到端', () => {
  it('读章纲 → forEach → 每段追加 → 勾章纲', async () => {
    const { data, log, getContent } = makeData();
    const llm: LlmClient = { async complete() { return ''; } };

    // 手搭工作流：readOutline → template（把 plan 拼成文本）→ 这里直接用一个固定数组
    // 因为 readOutline 输出的是对象，测试里直接用节点参数注入 3 个 item
    const body: Graph = {
      nodes: [
        { id: 'tpl', type: 'template', params: { template: '写：{{item}}' } },
        { id: 'ap', type: 'appendParagraph', params: { markPlanDone: true } },
      ],
      edges: [{ from: { node: 'tpl', port: 'text' }, to: { node: 'ap', port: 'text' } }],
    };

    const graph: Graph = {
      nodes: [
        { id: 'lp', type: 'forEach', params: { itemVar: 'item', indexVar: 'i', maxIterations: 10, body } },
      ],
      edges: [],
    };

    const ctx = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] } };
    // 用 runGraph 注入方式不方便，改为直接调节点 + 手动模拟 engine 的注入
    const outputs: Record<string, Record<string, unknown>> = {};
    const injected = {
      ...ctx,
      runGraph: async (g: Graph, scope?: Record<string, unknown>) => {
        // 复用 engine 的子图执行：构造一个带 runGraph 的 ctx
        const subCtx: any = { ...ctx, vars: { ...(scope || {}) }, outputs: {} };
        subCtx.runGraph = injected.runGraph;
        const r = await runWorkflow(g, REC, subCtx);
        return r.outputs;
      },
    };

    const out = await REC['forEach'].run(injected as any, { itemVar: 'item', indexVar: 'i', maxIterations: 10, body },
      { items: ['一段', '二段', '三段'] });

    expect(out.count).toBe(3);
    expect(log.filter(l => l.startsWith('append:')).length).toBe(3);
    expect(log).toContain('done:0');
    expect(log).toContain('done:2');
    expect(getContent()).toContain('写：一段');
    expect(getContent()).toContain('写：三段');
  });

  it('重试在真实引擎里跑到第二次通过', async () => {
    const { data } = makeData();
    let call = 0;
    const llm: LlmClient = {
      async complete() {
        call++;
        return call >= 2
          ? '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。'
          : '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。';
      },
    };

    const body: Graph = {
      nodes: [
        { id: 't', type: 'template', params: { template: '{{prompt}}' } },
        { id: 'g', type: 'llm', params: { system: 's' } },
        { id: 'c', type: 'checkStrict', params: { minWords: 1, maxWords: 999 } },
      ],
      edges: [
        { from: { node: 't', port: 'text' }, to: { node: 'g', port: 'prompt' } },
        { from: { node: 'g', port: 'text' }, to: { node: 'c', port: 'text' } },
      ],
    };

    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] } };
    ctx.runGraph = async (g: Graph, scope?: Record<string, unknown>) => {
      const subCtx: any = { ...ctx, vars: { ...(scope || {}) }, outputs: {} };
      subCtx.runGraph = ctx.runGraph;
      const r = await runWorkflow(g, REC, subCtx);
      return r.outputs;
    };

    const out = await REC['retry'].run(ctx, { maxAttempts: 3, stopWhen: 'pass', body }, { prompt: '写一段' });

    expect(out.pass).toBe(true);
    expect(out.attempts).toBe(2);
    expect(call).toBe(2);
  });
});