# @novel-agent/core

中文小说写作引擎内核。零依赖，43KB ESM，可在 Node / 浏览器 / Deno 运行。

## 安装

```bash
npm i @novel-agent/core
```

## 三件事

### 1. 检查文本

```ts
import { check } from '@novel-agent/core';

const problems = check('我把手放在她的膝盖上，那里很凉。');
// [{ ruleId: 'pronoun.owner', severity: 'warn', ... },
//  { ruleId: 'pronoun.banned', severity: 'error', message: '禁用指代词「那里」' }]
```

六条规则：段落句数、单句段占比、禁用指代词、物主代词提示、连续对话、器官代称。

### 2. 跑工作流

```ts
import { Registry, coreNodes, runWorkflow, toGraph } from '@novel-agent/core';

const reg = new Registry();
reg.register(Object.values(coreNodes));

const result = await runWorkflow(
  toGraph(workflowJson),
  reg.toRecord(),
  { data, llm, currentChapterId: 'c1', vars: {}, outputs: {} },
  (event) => console.log(event)   // 逐节点进度
);
```

`data` 和 `llm` 是你要实现的接口（读章节、调模型）。

### 3. 加自己的节点

```ts
import type { NodeDef } from '@novel-agent/core';

const myNode: NodeDef = {
  type: 'my-node', version: '1', label: '我的节点', category: 'text',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'text', type: 'text' }],
  params: [{ name: 'n', type: 'number', label: '长度', default: 10 }],
  async run(_ctx, params, inputs) {
    return { text: String(inputs.text).slice(0, Number(params.n)) };
  },
};

reg.register(myNode);
```

## 19 个内置节点

| 分类 | 节点 |
|---|---|
| 数据源 | readChapter / readPrev / readCharacter / readSkill / readLore / readOutline / readPlan / readStyle |
| 文本 AI | template / composeContext / llm / generate |
| 检查 | ruleCheck / checkStrict |
| 输出 | writeChapter / appendParagraph / display |
| 控制流 | forEach / retry |

## 工作流协议

```json
{
  "schemaVersion": "1.0",
  "id": "wf_xxx",
  "name": "我的流程",
  "nodes": [{ "id": "a", "type": "readChapter", "version": "1", "params": {} }],
  "edges": [{ "from": { "node": "a", "port": "text" }, "to": { "node": "b", "port": "chapter" } }]
}
```

加载前用 `validateWorkflow(json, registry)` 校验：版本、节点存在、端口类型匹配、无环。

## 许可

MIT