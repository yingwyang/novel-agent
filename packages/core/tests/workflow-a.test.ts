import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { runWorkflow } from '../src/engine.ts';
import type { DataSource, LlmClient, Graph } from '../src/types.ts';

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

function makeWorld() {
  const log: string[] = [];
  let content = '';
  const plan = [
    { summary: '他在井边第一次注意到她的距离', done: false },
    { summary: '他刻意走近一步，她抬头', done: false },
  ];
  const data: DataSource = {
    async getChapter() { return { id: 'c1', title: '第一章', content, ord: 1 }; },
    async getPrevChapters() { return content.slice(-2000); },
    async getCharacters() { return [{ id: 'n', name: '阿青', level: 2, talent: '共感' } as any]; },
    async getSkillsFor() { return []; },
    async getLore() { return []; },
    async getOutline() { return { id: 'c1', title: '章纲', body: '', plan: plan as any }; },
    async getGlossary() { return []; },
    async writeChapter() {},
    async appendParagraph(_id, t) { content += t + String.fromCharCode(10, 10); log.push('append'); return { totalWords: content.length }; },
    async markPlanDone(_id, i) { plan[i].done = true; log.push('done:' + i); },
  };
  return { data, log, plan, getContent: () => content };
}

describe('工作流 A：按章纲写一章', () => {
  it('两段循环：组装 → 生成 → 检查 → 追加 → 打勾', async () => {
    const { data, log, plan, getContent } = makeWorld();
    let call = 0;
    // 第一次生成脏文本触发重试，第二次干净
    const llm: LlmClient = {
      async complete(req) {
        call++;
        if (call % 2 === 1) return '他把手放在她的膝盖上，那里很凉。阿青没有说话。他把手收回来。';
        return '他把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。';
      },
    };

    const inner: Graph = {
      nodes: [
        { id: 'ctx', type: 'composeContext', params: {
          maxTokens: 2000,
          order: '人物>风格>前文',
          sectionFormat: '【人物】{{characters}}\n【前文】{{prev}}\n【本段】{{item}}' } },
        { id: 'try', type: 'retry', params: { maxAttempts: 3, stopWhen: 'pass', body: {
          nodes: [
            { id: 'g', type: 'generate', params: { temperature: 0.9, maxTokens: 400 } },
            { id: 'c', type: 'checkStrict', params: { minWords: 1, maxWords: 999 } },
          ],
          edges: [{ from: { node: 'g', port: 'text' }, to: { node: 'c', port: 'text' } }],
        } } },
        { id: 'ap', type: 'appendParagraph', params: { markPlanDone: true } },
      ],
      edges: [
        { from: { node: 'ctx', port: 'prompt' }, to: { node: 'try', port: 'prompt' } },
        { from: { node: 'try', port: 'text' }, to: { node: 'ap', port: 'text' } },
      ],
    };

    const outline = await data.getOutline('c1');
    const planTexts = (outline!.plan as any[]).map(p => p.summary);

    const body: Graph = inner;
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] } };
    ctx.runGraph = async (g: Graph, scope?: Record<string, unknown>) => {
      const sub: any = { ...ctx, vars: { ...(scope || {}) }, outputs: {} };
      sub.runGraph = ctx.runGraph;
      const r = await runWorkflow(g, REC, sub);
      return r.outputs;
    };

    const res = await REC['forEach'].run(
      ctx,
      { itemVar: 'item', indexVar: 'i', maxIterations: 10, body },
      { items: planTexts, prev: '', characters: '阿青 Lv2 共感', style: '' }
    );

    console.log('生成调用次数:', call);
    console.log('日志:', log.join(','));

    expect(res.count).toBe(2);
    // 两段都写进去了
    expect(log.filter(l => l === 'append').length).toBe(2);
    // 两段章纲都打了勾
    expect(plan[0].done).toBe(true);
    expect(plan[1].done).toBe(true);
    // 正文里是干净版本
    expect(getContent()).toContain('阿青的膝盖先是绷了一下');
    expect(getContent()).not.toContain('她的膝盖');
    // 每段至少一次重试（脏→干净）
    expect(call).toBeGreaterThanOrEqual(4);
  });

  it('composeContext 超预算会裁剪', async () => {
    const { data } = makeWorld();
    const llm: LlmClient = { async complete() { return ''; } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: { item: '本段要求' }, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] } };
    const long = '前文'.repeat(5000);
    const out = await REC['composeContext'].run(
      ctx,
      { maxTokens: 500, order: '人物>风格>前文', sectionFormat: '【人物】{{characters}}\n【前文】{{prev}}\n【本段】{{item}}' },
      { prev: long, characters: '阿青', style: '', lore: '' }
    );
    expect(Number(out.tokens)).toBeLessThanOrEqual(600);
    expect(String(out.prompt)).toContain('【人物】阿青');
  });

  it('readPlan 返回段落清单', async () => {
    const { data } = makeWorld();
    const llm: LlmClient = { async complete() { return ''; } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] } };
    const out = await REC['readPlan'].run(ctx, { onlyUndone: true }, {});
    expect(out.count).toBe(2);
    expect(String(out.text)).toContain('1. ');
  });
});