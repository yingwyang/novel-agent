# novel-agent

[![CI](https://github.com/yingwyang/novel-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/yingwyang/novel-agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

中文小说写作引擎。规则检查、工作流编排、AI 生成，一套核心三种接入。

本体零依赖、可嵌入；生态靠工作流分享。

---

> 接手这个项目？先看 [HANDOFF.md](HANDOFF.md)——完整交接文档（架构、踩过的坑、常见任务怎么做）。


## 数据放在哪

仓库里**不带任何书稿**。开发默认连 `data/dev.db`（示例书，3 章中性文本，`pnpm seed` 可重建）。

接自己的书：

```bash
NOVEL_DB=/path/to/your-book.db NOVEL_API_KEY=sk-xxx pnpm serve 4000
```

`data/*.db` 已被 `.gitignore` 挡住；库文件永远不进仓库。

## 三条接入方式

| 方式 | 适合 | 入口 |
|---|---|---|
| **库调用** | 自己的 JS/TS 项目 | `@novel-agent/core` |
| **HTTP** | 任何语言、任何工具 | `@novel-agent/server` |
| **MCP** | Claude / DSH 等 agent | `@novel-agent/mcp` |

桌面应用（Electron）只是其中一个宿主，不是全部。

---

## 包结构

~~~
novel-agent/
├─ packages/core/     零依赖引擎（规则/工作流/协议/注册表）
├─ packages/server/   HTTP + SSE 服务
├─ packages/mcp/      MCP 协议服务（stdio JSON-RPC）
├─ src/renderer/      Electron 界面
├─ electron/          主进程 IPC
└─ examples/          接入示例
~~~

---

## 快速开始

### 一、库调用

~~~ts
import { check, Registry, coreNodes, runWorkflow } from '@novel-agent/core';

const problems = check('我把手放在她的膝盖上，那里很凉。');
// → [
//   { ruleId: 'chapter.singleRatio', severity: 'error', message: '叙述单句段 100.0%，超过 10%' },
//   { ruleId: 'pronoun.owner',       severity: 'warn',  message: '物主代词「她的」，能省则省' },
//   { ruleId: 'pronoun.banned',      severity: 'error', message: '禁用指代词「那里」' }
// ]
~~~

### 二、HTTP

~~~bash
node --experimental-strip-types scripts/serve.ts 8788
~~~

~~~bash
curl -X POST http://127.0.0.1:8788/api/check \
  -H 'Content-Type: application/json' \
  -d '{"text":"我把手放在她的膝盖上，那里很凉。"}'

# → {"problems":[...],"summary":{"error":2,"warn":1}}
~~~

五个端点：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/health | 健康检查 |
| GET | /api/nodes | 节点清单（含参数 schema） |
| POST | /api/check | 规则检查 |
| POST | /api/workflow/validate | 校验工作流 |
| POST | /api/workflow/run | 执行（SSE 流式） |

### 三、MCP

~~~bash
node --experimental-strip-types packages/mcp/src/cli.ts
~~~

在 MCP 客户端里配置：

~~~json
{
  "mcpServers": {
    "novel-agent": {
      "command": "node",
      "args": ["--experimental-strip-types", "packages/mcp/src/cli.ts"],
      "env": { "NOVEL_CHAPTER_FILE": "正文.md" }
    }
  }
}
~~~

四个工具：`check_text` / `validate_workflow` / `run_workflow` / `list_nodes`。

### 节点清单（19 个）

**数据源**：读章节 / 读前文 / 读人物 / 读技能 / 读设定 / 读大纲 / 读段落清单 / 读写作规则

**文本与 AI**：拼模板 / 组装上下文 / LLM 调用 / 生成

**检查**：规则检查 / 严格检查

**输出**：写入章节 / 追加一段 / 显示结果

**控制流**：循环 / 重试

其中三个是写小说必需的：

- **严格检查** —— 除 problems 外还给 score 和 pass，供重试判断
- **循环** —— 按章纲逐段执行子图
- **重试** —— 检查不过自动重写，最多 N 次，每轮降温

---

## 核心概念

### 规则引擎

六条硬规则，纯函数，可在任何 JS 环境跑：

| 规则 | 判定 |
|---|---|
| paragraph.sentences | 叙述段 3–6 句（strict 模式） |
| chapter.singleRatio | 单句段落 ≤ 10% |
| pronoun.banned | 叙述里禁指代词（这个/那个/它/里面/那儿…） |
| pronoun.owner | 物主代词（我的/她的）提示，不判错 |
| dialogue.run | 连续纯对话 ≤ 3 段 |
| organ.blacklist | 器官禁用代称 |

**对话内的代词自动豁免**——人说话本来就会用代词。

段落句数有三种模式（配置项 `paragraphMode`）：

| 模式 | 判定 | 一本 4.8 万字小说的警告数 |
|---|---|---|
| strict | 3–6 句 | 368 |
| relaxed | 1–8 句 | 2 |
| **rhythm（默认）** | 连续 3 段都 ≤2 句才提示 | 38 |

rhythm 管的是「节奏碎不碎」，不是「每段够不够长」——短段落本身不是问题，连着短才是。

### 工作流

节点 + 连线，DAG 执行。协议是纯 JSON，能存成文件、能分享：

~~~json
{
  "schemaVersion": "1.0",
  "id": "wf_xxx",
  "name": "续写一段",
  "nodes": [
    { "id": "a", "type": "readChapter", "version": "1", "params": {} },
    { "id": "b", "type": "template", "version": "1", "params": { "template": "{{chapter}}" } }
  ],
  "edges": [
    { "from": { "node": "a", "port": "text" }, "to": { "node": "b", "port": "chapter" } }
  ]
}
~~~

加载时校验：版本兼容、节点存在、**端口类型匹配**、无环。

### 自定义节点

~~~ts
import { Registry, coreNodes, type NodeDef } from '@novel-agent/core';

const myNode: NodeDef = {
  type: 'my-uppercase',
  version: '1',
  label: '转大写',
  category: 'text',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'text', type: 'text' }],
  params: [],
  async run(_ctx, _params, inputs) {
    return { text: String(inputs.text).toUpperCase() };
  },
};

const reg = new Registry();
reg.register(Object.values(coreNodes));
reg.register(myNode);   // 混进同一张表
~~~

---

## 开发

~~~bash
pnpm install

pnpm verify                  # 一键全检（类型+测试+构建+预设+前端）
pnpm test:all                # 只跑测试
pnpm build:all               # 只构建三包
cd packages/core && npx vitest run
cd packages/server && npx vitest run
cd packages/mcp && npx vitest run

pnpm build                   # 构建前端
npx electron .               # 开发模式（加载 dist）
NOVEL_DEV=1 npx electron .   # 加载 localhost:5180
node scripts/pack.cjs        # 打包 exe
~~~

### 导入 / 导出脚本的环境变量

仓库里不含任何具体书稿路径，导入导出都靠环境变量：

| 变量 | 用途 | 默认 |
|---|---|---|
| `NOVEL_DB` | SQLite 库路径 | `data/novel.db` |
| `NOVEL_BOOK` | 正文 md（按「# 第X章」切章） | — |
| `NOVEL_SKILLS` | 技能总表 md | — |
| `NOVEL_CHARS` | 人物面板 md | — |
| `NOVEL_PROJECT` | 项目名 | `未命名` |
| `NOVEL_OUT` / `NOVEL_VOLUME` | 导出 md 目标 / 卷标题 | — / `第一卷` |

~~~bash
NOVEL_BOOK=../book/正文.md NOVEL_SKILLS=../book/技能.md NOVEL_CHARS=../book/人物.md \
  node --experimental-strip-types scripts/import.ts
~~~

## 数据安全

每天首次启动自动备份数据库到 `data/backups/novel-YYYYMMDD.db`，保留最近 7 份。

- 备份前先 `wal_checkpoint(TRUNCATE)`，确保副本里是完整数据而不是半截事务
- checkpoint 失败也不阻断（库文件损坏时更该留副本）
- 只删符合 `novel-\d{8}.db` 命名的文件，不碰目录里别的东西
- 已打包进 exe

## 测试

| 包 | 数量 | 覆盖 |
|---|---|---|
| core | 116 | 规则 / 引擎 / 协议 / 注册表 / 控制流 / 表达式 / 流式 / 预设 / 边界 / 产物 |
| store | 26 | 书籍 / 章节版本 / 人物 / 规则 / 迁移备份 / 存储契约 |
| server | 14 | 五个端点 + SSE 细节 |
| mcp | 17 | 四个工具 + stdio 端到端 |
| **合计** | **173** | |

## 许可

MIT
