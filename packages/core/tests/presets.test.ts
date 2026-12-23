import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import { validateWorkflow, parseWorkflow, toGraph } from '../src/workflow.ts';
import { runWorkflow } from '../src/engine.ts';
import type { DataSource, LlmClient } from '../src/types.ts';

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();
const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '../../../examples/workflows');

function makeWorld() {
  const log: string[] = [];
  let content = '';
  const plan = [
    { summary: '他在桥上遇见商队的女儿', done: false },
    { summary: '她问他从哪来', done: false },
  ];
  const data: DataSource = {
    async getChapter() { return { id: 'c1', title: '测试章', content, ord: 20 }; },
    async getPrevChapters() { return content.slice(-2000); },
    async getCharacters() { return [{ id: 'n', name: '阿青', level: 4, talent: '共感' } as any]; },
    async getSkillsFor() { return []; },
    async getLore() { return []; },
    async getOutline() { return { id: 'c1', title: '纲', body: '', plan }; },
    async getGlossary() { return []; },
    async writeChapter() {},
    async appendParagraph(_id, t) { content += t; log.push('append'); return { totalWords: content.length }; },
    async markPlanDone(_id, i) { plan[i].done = true; log.push('done:' + i); },
  };
  let call = 0;
  const llm: LlmClient = {
    async complete() {
      call++;
      // 奇数次返回脏文本（触发重试），偶数次返回干净文本；长度都够 minWords
      // 两段都得落在 checkStrict 的 minWords(350)–maxWords(900) 区间里，
      // 否则「长度不合格」的扣分会把「干净」和「脏」的差别盖掉。
      const dirty = '他站在桥中间，看着车马从她身边过去。她的眼睛没有离开，一直落在他脸上。他没有说话，把手放在她的肩上，那里很凉。桥上的人来来往往，谁也没有停下。'
        + '她的马车停在桥那头，车帘掀开一条缝。他往前走了一步，车夫抬眼看他，又低下头。她把手从帘子里伸出来，指尖停了一下，像是要抓住什么，又收了回去。'
        + '他站在原地没动，风从河面过来，带着湿土的味道。桥下的水声一直响，一直没有停过。他要说的话堵在喉咙里，堵得发疼。她最终把帘子放下了，车轮转了半圈。'
        + '他忽然想起头一回见她，也是在这座桥上。她还小，抱着一只篮子，篮子里是野果。他什么也没说，只是站着，看着她走远。天色暗下来，桥头的灯一盏一盏亮起来。'
        + '他站了很久，久到腿都麻了，才转身往回走。路边的草上结着露水，踩上去是湿的。他走得很慢，脑子里空空的，只剩下桥上的水声。'
        + '回到屋里，他把门闩上，坐在床沿没动。桌上还放着她留下的帕子，叠得整整齐齐。他伸手摸了摸，布料有点凉。窗外有狗叫，叫了两声就停了，夜一下子静下来。';
      const clean = '他站在桥中间，看着车马从小满身边过去。小满的眼睛没有离开，一直落在他脸上。他没有说话，把手放在小满的肩上，肩头很凉。桥上的人来来往往，谁也没有停下。'
        + '小满的马车停在桥那头，车帘掀开一条缝。他往前走了一步，车夫抬眼看他，又低下头。小满把手从帘子里伸出来，指尖停了一下，像是要抓住什么，又收了回去。'
        + '他站在原地没动，风从河面过来，带着湿土的味道。桥下的水声一直响，一直没有停过。他要说的话堵在喉咙里，堵得发疼。小满最终把帘子放下了，车轮转了半圈。'
        + '他忽然想起头一回见小满，也是在这座桥上。小满还小，抱着一只篮子，篮子里是野果。他什么也没说，只是站着，看着小满走远。天色暗下来，桥头的灯一盏一盏亮起来。'
        + '他站了很久，久到腿都麻了，才转身往回走。路边的草上结着露水，踩上去是湿的。他走得很慢，脑子里空空的，只剩下桥上的水声。'
        + '回到屋里，他把门闩上，坐在床沿没动。桌上还放着小满留下的帕子，叠得整整齐齐。他伸手摸了摸，布料有点凉。窗外有狗叫，叫了两声就停了，夜一下子静下来。';
      return call % 2 === 1 ? dirty : clean;
    },
  };
  return { data, llm, log, plan, getContent: () => content, calls: () => call };
}

describe('预设工作流', () => {
  it('三个预设全部通过校验（含嵌套子图）', () => {
    for (const f of ['A-write-chapter.json', 'B-best-of-three.json', 'C-review.json']) {
      const text = readFileSync(resolve(DIR, f), 'utf8');
      const r = parseWorkflow(text, REC);
      expect(r.ok, f + ' 校验失败：' + r.errors.join('; ')).toBe(true);
      // 嵌套子图也要过
      const wf = r.workflow!;
      for (const n of wf.nodes) {
        const body = (n.params as any)?.body;
        if (body) {
          const sub = validateWorkflow({ schemaVersion: '1.0', id: 'sub', name: 'sub', nodes: body.nodes, edges: body.edges }, REC);
          expect(sub.ok, f + ' 的子图 ' + n.id + ' 失败：' + sub.errors.join('; ')).toBe(true);
        }
      }
    }
  });

  it('工作流 A 能真正跑完：两段章纲 → 生成 → 检查 → 重试 → 追加 → 打勾', async () => {
    const { data, llm, log, plan, getContent, calls } = makeWorld();
    const wf = JSON.parse(readFileSync(resolve(DIR, 'A-write-chapter.json'), 'utf8'));
    const graph = toGraph(wf);

    const res = await runWorkflow(graph, REC, {
      data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] },
    });

    expect(res.order).toContain('loop');
    // 两段都追加了
    expect(log.filter(l => l === 'append').length).toBe(2);
    // 两段章纲都打了勾
    expect(plan[0].done).toBe(true);
    expect(plan[1].done).toBe(true);
    // 脏文本被重试掉，正文里是干净版本
    expect(getContent()).not.toContain('那里很凉');
    expect(getContent()).toContain('小满');
    // 每段至少两次生成（一次脏一次干净）
    expect(calls()).toBeGreaterThanOrEqual(4);
  });

  it('工作流 B 三版并发生成', async () => {
    const { data, llm, calls } = makeWorld();
    const wf = JSON.parse(readFileSync(resolve(DIR, 'B-best-of-three.json'), 'utf8'));
    const res = await runWorkflow(toGraph(wf), REC, {
      data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] },
    });
    // 三个 generate 节点各调一次
    expect(calls()).toBeGreaterThanOrEqual(3);
    for (const id of ['g1', 'g2', 'g3']) {
      expect(res.outputs[id]).toBeDefined();
    }
  });

  it('工作流 C 出规则 + 审稿两部分', async () => {
    const { data } = makeWorld();
    const llm: LlmClient = { async complete() { return '第三段节奏偏慢，建议砍掉两句。'; } };
    const wf = JSON.parse(readFileSync(resolve(DIR, 'C-review.json'), 'utf8'));
    const res = await runWorkflow(toGraph(wf), REC, {
      data, llm, currentChapterId: 'c1', vars: {}, outputs: {}, rules: { bannedPronouns: ['那里', '这个', '那个'], ownerPronouns: ['她的'] },
    });
    expect(res.outputs['rule']).toBeDefined();
    expect(String(res.outputs['llm'].text)).toContain('节奏');
  });
});