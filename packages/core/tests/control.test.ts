import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { runWorkflow } from '../src/engine.ts';
import type { DataSource, LlmClient, NodeDef } from '../src/types.ts';
import type { WorkflowJSON } from '../src/workflow.ts';
import { toGraph } from '../src/workflow.ts';

function makeData(over: Partial<DataSource> = {}): DataSource & { log: string[] } {
  const log: string[] = [];
  let content = '初始正文。';
  const base: DataSource = {
    async getChapter() { return { id: 'c1', title: '第一章', content, ord: 1 }; },
    async getPrevChapters() { return content; },
    async getCharacters() { return []; },
    async getSkillsFor() { return []; },
    async getLore() { return []; },
    async getOutline() { return { id: 'c1', title: '章纲', body: '', plan: ['第一段', '第二段', '第三段'] }; },
    async getGlossary() { return []; },
    async writeChapter(_id, t, mode) { content = mode === 'append' ? content + t : t; log.push('write:' + t); },
    async appendParagraph(_id, t) { content += t; log.push('append:' + t); return { totalWords: content.length }; },
    async markPlanDone(_id, i) { log.push('done:' + i); },
  };
  return Object.assign(base, over, { log });
}

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

describe('控制流与新节点', () => {
  it('checkStrict 打分与 pass', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return ''; } };
    const wf: WorkflowJSON = {
      schemaVersion: '1.0', id: 'a', name: 'a',
      nodes: [
        { id: 's', type: 'checkStrict', version: '1', params: { minWords: 1, maxWords: 999 } },
      ],
      edges: [],
    };
    // 词表属于书，测试自己带一份
    const ctx: any = {
      data, llm, currentChapterId: 'c1', vars: { text: '' }, outputs: {},
      rules: { bannedPronouns: ['那里'], ownerPronouns: ['她的'] },
    };
    const def = REC['checkStrict'];
    const good = await def.run(ctx, { minWords: 1, maxWords: 999 }, { text: '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。' });
    expect(good.pass).toBe(true);
    expect(Number(good.score)).toBeGreaterThan(70);

    const bad = await def.run(ctx, { minWords: 1, maxWords: 999 }, { text: '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。' });
    expect(bad.pass).toBe(false);
    expect(Number(bad.score)).toBeLessThan(100);
  });

  it('appendParagraph 追加并勾章纲', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return ''; } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: { i: 0 }, outputs: {} };
    const def = REC['appendParagraph'];
    const out = await def.run(ctx, { markPlanDone: true }, { text: '新写的一段。' });
    expect(out.ok).toBe(true);
    expect(data.log.some(l => l.startsWith('append:'))).toBe(true);
    expect(data.log.some(l => l === 'done:0')).toBe(true);
  });

  it('forEach 按数组循环执行子图', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return 'X'; } };
    const wf: WorkflowJSON = {
      schemaVersion: '1.0', id: 'loop', name: 'loop',
      nodes: [
        { id: 'list', type: 'readOutline', version: '1', params: {} },
        { id: 'lp', type: 'forEach', version: '1', params: {
          itemVar: '段', indexVar: 'i', maxIterations: 10,
          body: {
            nodes: [{ id: 'ap', type: 'appendParagraph', version: '1', params: { markPlanDone: true } }],
            edges: [],
          },
        } },
      ],
      edges: [],
    };
    const graph = toGraph(wf);
    // 手动接 items：readOutline 的 plan 输出
    graph.edges.push({ from: { node: 'list', port: 'outline' }, to: { node: 'lp', port: 'items' } });
    // readOutline 输出的是 outline 对象，这里直接用 plan 数组更直接：改成从节点参数注入
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} };
    // 简化：直接调 forEach 节点
    const def = REC['forEach'];
    const out = await def.run(
      { ...ctx, runGraph: async (g: any, scope: any) => ({ ap: await REC['appendParagraph'].run({ ...ctx, vars: scope }, {}, { text: '段' + scope['i'] }) }) },
      { itemVar: '段', indexVar: 'i', maxIterations: 10, body: wf.nodes[1].params.body },
      { items: ['a', 'b', 'c'], prev: '', characters: '', style: '' }
    );
    expect(out.count).toBe(3);
    expect(data.log.filter(l => l.startsWith('append:')).length).toBe(3);
  });

  it('retry 在 pass 后停止', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return ''; } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} };
    const def = REC['retry'];
    let n = 0;
    const fakeRunGraph = async () => {
      n++;
      // 第2次才通过
      const pass = n >= 2;
      const text = pass
        ? '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。'
        : '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。';
      return { g: { text }, c: { pass, text, problems: [], score: pass ? 100 : 20 } };
    };
    const out = await def.run(
      { ...ctx, runGraph: fakeRunGraph },
      { maxAttempts: 3, stopWhen: 'pass', body: { nodes: [], edges: [] } },
      { prompt: 'x' }
    );
    expect(out.pass).toBe(true);
    expect(out.attempts).toBe(2);
  });

  it('retry 达到上限仍未通过则 pass=false', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return ''; } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} };
    const def = REC['retry'];
    let n = 0;
    const out = await def.run(
      { ...ctx, runGraph: async () => { n++; return { c: { pass: false, text: 'x' } }; } },
      { maxAttempts: 3, stopWhen: 'pass', body: { nodes: [], edges: [] } },
      { prompt: 'x' }
    );
    expect(out.pass).toBe(false);
    expect(out.attempts).toBe(3);
    expect(n).toBe(3);
  });
  it('重试跑满仍不过时返回 score 最高的一次，不是最后一次', async () => {
    const data = makeData();
    const llm: LlmClient = { async complete() { return 'x'.repeat(10); } };
    const ctx: any = { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} };
    const attempts = [
      { pass: false, score: 20, text: '最差' },
      { pass: false, score: 85, text: '最好' },
      { pass: false, score: 40, text: '中等' },
    ];
    let i = 0;
    ctx.runGraph = async () => ({ c: attempts[i++] });

    const out = await REC['retry'].run(
      ctx,
      { maxAttempts: 3, stopWhen: 'pass', body: { nodes: [], edges: [] } },
      { prompt: 'x' }
    );
    expect(out.pass).toBe(false);
    expect(out.attempts).toBe(3);
    expect(out.text).toBe('最好');   // score 85 那次，不是最后的 40
    expect((out.result as any).score).toBe(85);
  });

  it('模型拒绝生成的话术被识别，不计入正文也不参与 best', async () => {
    const ctx = makeData() as any;
    const strict = REC['checkStrict'];
    const refused = await strict.run(ctx, { minWords: 1, maxWords: 999 }, {
      text: '对不起，我无法创作这段内容。涉及未成年人的性行为描写。',
    });
    expect(refused.refused).toBe(true);
    expect(refused.pass).toBe(false);
    expect(refused.score).toBe(0);

    // 正常稿不受影响
    const ok = await strict.run(ctx, { minWords: 1, maxWords: 999 }, {
      text: '他站在桥中间，看着车马从她身边过去。她的眼睛没有离开。',
    });
    expect(ok.refused).toBe(false);

    // retry：第一次拒绝、第二次正常，必须拿第二次
    let i = 0;
    const outs = [
      { chk: { text: '对不起，我无法创作这段内容。', score: 100, pass: false, refused: true } },
      { chk: { text: '他把手放在木栏上，指节发白。', score: 70, pass: false, refused: false } },
    ];
    ctx.runGraph = async () => outs[i++];
    const out = await REC['retry'].run(
      ctx,
      { maxAttempts: 2, stopWhen: 'pass', body: { nodes: [], edges: [] } },
      { prompt: 'x' }
    );
    expect(out.text).toBe('他把手放在木栏上，指节发白。');
  });
});
