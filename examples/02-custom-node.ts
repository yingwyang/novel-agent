// 示例 2：注册一个自己的节点，和工作流一起跑
// 运行：node --experimental-strip-types examples/02-custom-node.ts
import {
  Registry, coreNodes, runWorkflow, toGraph,
  type NodeDef, type WorkflowJSON, type DataSource, type LlmClient,
} from '@novel-agent/core';

// 自定义节点：把文本变成一句摘要（这里用假实现）
const headNode: NodeDef = {
  type: 'head',
  version: '1',
  label: '取开头',
  category: 'text',
  description: '取前 N 个字符',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'text', type: 'text' }],
  params: [{ name: 'n', type: 'number', label: '字符数', default: 10 }],
  async run(_ctx, params, inputs) {
    return { text: String(inputs.text).slice(0, Number(params.n || 10)) };
  },
};

const reg = new Registry();
reg.register(Object.values(coreNodes));
reg.register(headNode);
console.log('注册了 ' + reg.size + ' 个节点（含自定义）');

const wf: WorkflowJSON = {
  schemaVersion: '1.0',
  id: 'demo',
  name: '读章节 → 取开头',
  nodes: [
    { id: 'a', type: 'readChapter', version: '1', params: {} },
    { id: 'h', type: 'head', version: '1', params: { n: 12 } },
  ],
  edges: [{ from: { node: 'a', port: 'text' }, to: { node: 'h', port: 'text' } }],
};

const data: DataSource = {
  async getChapter() { return { id: 'c1', title: '第一章', content: '成人礼第二天早上我醒得比平时早，阿青还侧躺着。', ord: 1 }; },
  async getPrevChapters() { return ''; },
  async getCharacters() { return []; },
  async getSkillsFor() { return []; },
  async getLore() { return []; },
  async getOutline() { return null; },
  async getGlossary() { return []; },
  async writeChapter() {},
};
const llm: LlmClient = { async complete() { return ''; } };

const res = await runWorkflow(toGraph(wf), reg.toRecord(), {
  data, llm, currentChapterId: 'c1', vars: {}, outputs: {},
});

console.log('执行了 ' + res.order.length + ' 个节点，耗时 ' + res.ms + 'ms');
console.log('结果：' + res.outputs['h'].text);
