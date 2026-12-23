# novel-agent 交接文档

> 最后更新：2026-11-21　当前版本：0.1.0
> 本文是阶段性技术交接快照，测试数量和工程状态可能滞后，以 README 与当前仓库为准。

给接手这个项目的人：这份文档假设你会 TypeScript 和 Node，但完全没听过这个项目。

---

## 一、这是什么

**中文小说写作引擎**。一套核心，三种接入方式（库 / HTTP / MCP），外加一个 Electron 桌面应用作为参考实现。

```
                ┌──────────────────────────────┐
                │  打包后的桌面应用（376MB exe）   │
                └──────────────┬───────────────┘
                               │
   ┌───────────┬───────────────┼───────────────┐
   ▼           ▼               ▼               ▼
库调用      HTTP 服务       MCP 服务        （其他宿主）
@core       @server         @mcp
   └───────────┴───────────────┴───────────────┘
                               ▼
                    packages/core（零依赖引擎）
```

**它解决的问题**：作者写一章要「读章纲 → 逐段生成 → 检查 → 不合格重写 → 追加」，固定功能的 AI 写作工具做不了这个流程，但工作流引擎可以。

**它的定位**（用户 2026-11-20 拍板）：走 ComfyUI 路线——本体开源免费、生态靠工作流分享、变现靠云与托管。即「做基础设施：把引擎抽成 SDK/API 让别人接，卖能力不卖产品」。

---

## 二、五分钟跑起来

```bash
cd novel-agent
pnpm install

pnpm verify            # 一键全检：三包类型检查 + 三包测试 + 构建 + 校验预设 + 前端构建
```

看到 9 个 ✅ 就是环境好了。

```bash
npx electron .         # 开发模式启动桌面应用
npx vite build         # 只构建前端（改 UI 后要跑）
node --experimental-strip-types scripts/serve.ts 8788   # 起 HTTP 服务
node scripts/pack.cjs  # 打包 exe 到 release/novel-agent/（约 3 分钟）
```

**验证界面改动**（这是这个项目最常用的验证手段）：

```bash
npx electron . --remote-debugging-port=9333 &
# 然后 node 脚本 fetch http://127.0.0.1:9333/json 拿 webSocketDebuggerUrl
# 用内置 WebSocket 连上，发 Runtime.evaluate 执行 JS、Page.captureScreenshot 截图
```

比截桌面图准，也不受窗口遮挡影响。

---

## 三、目录结构

```
novel-agent/
├─ packages/
│  ├─ core/          零依赖引擎（唯一有真实逻辑的地方）
│  │  ├─ rules.ts          6 条写作规则，纯函数
│  │  ├─ engine.ts         拓扑排序 + 逐节点执行 + 子图递归
│  │  ├─ nodes.ts          11 个基础节点
│  │  ├─ nodes-extra.ts    4 个（严格检查/追加一段/循环/重试）
│  │  ├─ nodes-p1.ts       4 个（读清单/读规则/组装上下文/生成）
│  │  ├─ workflow.ts       JSON 协议 + 校验器
│  │  ├─ registry.ts       节点注册表（支持第三方扩展）
│  │  ├─ expr.ts           表达式求值（retry 的 stopWhen）
│  │  ├─ canvas.ts         画布 ↔ Graph 序列化
│  │  └─ diff.ts           LCS 行级 diff
│  ├─ server/        HTTP + SSE（5 个端点）
│  └─ mcp/           MCP stdio JSON-RPC（4 个工具）
├─ src/renderer/     Electron 渲染层
│  ├─ App.tsx              写作界面（三栏 + 五个 tab）
│  └─ WorkflowView.tsx     工作流画布（React Flow）
├─ electron/
│  ├─ main.cjs             主进程 + 19 个 IPC 通道
│  ├─ preload.cjs          contextBridge 暴露 window.api
│  └─ backup.cjs           每日备份（独立模块，16 个测试）
├─ scripts/
│  ├─ serve.ts             起 HTTP 服务（接 sqlite）
│  ├─ pack.cjs             手动打包 exe
│  ├─ verify.mjs           一键验收
│  ├─ export-json.ts       导出 public/data.json（只给无 Electron 的浏览器预览用）
│  ├─ validate-workflows.ts 校验 examples/workflows/ 里的预设
│  └─ import.ts / link-skills.ts / export-md.ts  数据导入导出
├─ examples/         3 个接入示例 + workflows/ 3 个预设 JSON
├─ data/             novel.db + backups/
└─ release/          打包产物（376MB，不进版本库）
```

---

## 四、核心概念

### 4.1 规则引擎（`packages/core/src/rules.ts`）

6 条纯函数规则，输入文本，输出 `Problem[]`：

| ruleId | 判定 | 默认级别 |
|---|---|---|
| paragraph.sentences | 段落句数（三档模式见下） | warn |
| chapter.singleRatio | 单句段占比 ≤ 10% | warn |
| pronoun.banned | 叙述里的指代模糊词（这个/那个/它/里面/那儿/后来/刚才/有人） | **error** |
| pronoun.owner | 物主代词（我的/她的/他的/你的） | warn |
| dialogue.run | 连续纯对话 ≤ 3 段 | warn |
| organ.blacklist | 器官代称 | **error** |

**两个关键设计**：
1. **对话内的代词完全豁免**——检查前把 `「...」` 内容遮成 `□` 方块再扫。人说话本来就会用代词。
2. **段落句数三档可变**（`paragraphMode`）：`strict` 3–6 句 / `relaxed` 1–8 句 / `rhythm`（默认）连续 N 段都 ≤2 句才提示。选 rhythm 是因为实测一本 4.8 万字小说 41% 的段落是 2 句——按 strict 会报 368 条噪音，把真问题淹没。

### 4.2 工作流引擎（`engine.ts` + `nodes*.ts`）

19 个节点，6 个分类：

| 分类 | 节点 |
|---|---|
| source（8） | 读章节 / 读前文 / 读人物 / 读技能 / 读设定 / 读大纲 / 读段落清单 / 读写作规则 |
| text（2） | 拼模板 / 组装上下文 |
| ai（2） | LLM 调用 / 生成 |
| check（2） | 规则检查 / 严格检查 |
| output（3） | 写入章节 / 追加一段 / 显示结果 |
| **control（2）** | **循环 / 重试** |

**控制流是整个系统的价值所在**：没有 `retry`，「检查发现问题」只能显示不能驱动重写，工作流就只能做一次性转换。

**子图执行机制**（重要）：`forEach` 和 `retry` 的 `params.body` 是一个完整子图。执行方式是把 `ctx.runGraph` 由 engine 递归注入——**不要在 nodes 里 import engine**，会循环依赖。

```ts
// engine.ts 里
ctx.runGraph = async (graph, extraVars) => {
  const subCtx = { ...ctx, vars: { ...ctx.vars, ...extraVars }, outputs: {} };
  return (await runWorkflow(graph, registry, subCtx, onEvent)).outputs;
};
```

### 4.3 工作流协议（`workflow.ts`）

```json
{
  "schemaVersion": "1.0",
  "id": "wf_xxx",
  "name": "按章纲写一章",
  "variables": { "retryMax": 3 },
  "nodes": [{ "id": "a", "type": "readChapter", "version": "1", "params": {}, "position": {"x":0,"y":0} }],
  "edges": [{ "from": {"node":"a","port":"text"}, "to": {"node":"b","port":"chapter"} }]
}
```

加载前必须 `validateWorkflow(json, registry)`，它查：版本兼容、节点存在、**端口类型匹配**、无环。

**连线用端口名**（不是索引），端口类型不匹配会被拒——这条替掉了早期「按名字猜」的实现。

---

## 五、数据

### 5.1 数据库

`data/novel.db`（better-sqlite3，WAL 模式），15 张表：

```
projects / volumes / chapters / chapter_versions   ← 正文与版本
characters / skills / character_skills            ← 人物与技能
lore_entries / outlines / chapter_plans / glossary ← 设定与章纲
rule_sets / workflows / workflow_runs / settings   ← 配置
```

**正文存储在 `chapter_versions`**，`chapters.current_version_id` 指向当前版本。每次保存新增一条版本记录（支持 diff 和回滚）。

### 5.2 数据源（2026-11-24 已统一）

**界面启动走 `app:bootstrap` IPC 直接读库，编辑也走 IPC 写库——读写同一条路。**

`app:bootstrap` 一次给出：项目元信息 + 全书章节（含 `current_version_id` 指向的正文）+ 人物及其技能。

`public/data.json` 只剩一个用途：**没有 Electron 的纯浏览器预览**（直接打开 `dist/index.html`）。它是 fallback，不是主数据源；界面在 Electron 里根本不会去 fetch 它。

早期是「界面读静态导出、编辑写库」，改完必须手动跑 `export-json.ts` + `vite build`，两边会分叉。已废弃。

工作流的 `DataSource` 同样走 IPC：`getChapter` / `getPrevChapters` 读库，`writeChapter` 以库里内容为基准拼接——不能用界面快照，否则工作流会丢掉自己刚写的段落。

### 5.3 备份

`electron/backup.cjs`：每天首次启动备份到 `data/backups/novel-YYYYMMDD.db`，保留 7 份。

**三个必须知道的实现细节**：
1. 文件名用**本地日期**，不是 `toISOString()`（UTC 会让北京时间凌晨算成前一天）
2. `wal_checkpoint` 失败**不阻断**备份（库坏了才最需要副本）
3. 「今天已备份」的跳过路径**也要清理**旧备份，否则目录只增不减

恢复：界面设置弹窗里列 7 份可逐个恢复，恢复前自动留 `pre-restore-*.db`。

---

## 六、IPC 通道（19 个）

```
chapter:save / chapter:load / chapter:versions / chapter:restore
chapter:versionContent / chapter:append
plan:get / plan:set / plan:done
settings:get / settings:set
llm:generate          （流式，通过 llm:chunk 推 delta）
workflow:list / workflow:save / workflow:load / workflow:delete
backup:list / backup:restore
stats:overview
```

**加新 IPC 要同步三处**：`main.cjs` 注册 + `preload.cjs` 暴露 + `App.tsx` 里的 `api` 类型声明。漏了第三处 TS 不报错，运行时才崩。

---

## 七、安全设计

**API Key 永不出主进程。**

- `settings:get` 只回报 `apiKeySet: '1'/'0'` 标志，不返回明文
- `settings:set` 里空字符串表示「不修改」（不是清空），要清空必须显式传 `__clear__`
- key 用 `safeStorage` 加密存库，只在 `llm:generate` 里当场解密用完即弃

早期实现有 bug：`settings:get` 直接返回解密后的明文，等于摊在窗口上（CDP/DevTools 随便读）；`settings:set` 空值会清空 key，用户改模型名就丢配置。两个都修了。

---

## 八、测试

**146 个，全部可离线跑**：

| 包 | 数量 | 覆盖 |
|---|---|---|
| core | 113 | 规则 / 引擎 / 协议 / 注册表 / 控制流 / 表达式 / 流式 / 预设 / 边界 / 产物 / 备份 |
| server | 14 | 5 个端点 + SSE 细节（事件格式、token、错误、响应头） |
| mcp | 17 | 4 个工具 + **真 spawn 子进程的 stdio 端到端** |

**几个特别的测试**：
- `presets.test.ts`：三个预设工作流真跑一遍（含嵌套子图校验）
- `loop-e2e.test.ts`：循环 + 重试 + 追加 + 打勾完整链路
- `dist.test.ts`：直接读 `dist/` 断言产物完整（防「改了源码忘了 build」）
- `backup.test.ts`：16 个，含本地日期、超量清理、路径穿越防护

---

## 九、踩过的坑（别重踩）

### 打包
- **`pack.cjs` 必须整目录复制 `electron/`**。曾经逐个 copyFileSync，后来加了 `backup.cjs` 没同步，发布版里 `require` 直接失败——开发模式一切正常，打包版残废。
- **`electron-builder` + Node 23 会崩**（`Cannot read properties of undefined (reading 'ReadWrite')`），所以用手动打包 `scripts/pack.cjs`；`electron-builder` 依赖与配置已从仓库移除，不要再引回来。
- exe 退出码 `2147483651` 不一定是崩溃，可能只是启动方式不对。前台 `timeout 15 ./app.exe` 跑一次看 stdout。

### 构建
- Vite 用 `base: './'`，否则 Electron 的 `file://` 加载会 404
- `fetch('/data.json')` 在 file:// 下解析到磁盘根目录，必须写 `fetch('./data.json')`
- Vite 监听 `[::1]`，用 `127.0.0.1` 访问会 failed，用 `localhost`
- `packages/core` 内部 import 带 `.ts` 后缀（Node strip-types 要求），打包时用 `fix-dist-ext.ts` 改成 `.js`

### Node / TS
- `--experimental-strip-types` 不支持 `constructor(public x)` 参数属性，要显式 `this.x = x`
- 不支持 enum / namespace
- TS 5.6 不支持 `rewriteRelativeImportExtensions`（要 5.7+），所以用「tsc 产 .d.ts + vite lib 产 js」的组合

### UI 验证
- **CDP 点 React Flow 节点不可靠**（dispatchEvent 和 Input.dispatchMouseEvent 都时灵时不灵）。把逻辑抽成纯函数测，交互留人工确认。
- React 19 受控组件用 CDP 输入要 `focus()` + `Input.insertText`，直接 setter + dispatchEvent 会被重置

### 逻辑陷阱
- **映射表的 key 必须和实际数据形态一致**。曾经 `TYPE_OF` 用英文 key 查中文 label，查不到回退 `display`，所有节点空转但日志全显示 done（假成功）。
- **`retry` 要返回 score 最高的那次，不是最后一次**。曾经跑满 3 次后返回最后一版（脏的），把中间干净的那版丢了。
- **写库 IPC 必须校验外键存在**。`chapter:append` 对不存在的 chapterId 静默成功，工作流 id 写错就悄悄丢整章数据。
- **「提前返回」容易漏收尾逻辑**。备份函数 `if (今天已备份) return` 把清理整个跳过了。

---

## 十、常见任务怎么做

### 加一个新节点

要同步改**四处**，漏一处就出错：

1. `packages/core/src/nodes*.ts` 定义 + 注册进 `coreNodes`
2. `src/renderer/WorkflowView.tsx` 的 `LABEL_TO_TYPE` 加一条（中文标签 ↔ type）
3. 测试里的节点数断言（`registry.test.ts` / `server.test.ts` / `mcp.test.ts` 三处 `toBe(N)`）
4. `README.md` 的节点清单

节点定义长这样：

```ts
export const myNode: NodeDef = {
  type: 'myNode', version: '1', label: '中文名', category: 'text',
  description: '一句话说明',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'text', type: 'text' }],
  params: [{ name: 'n', type: 'number', label: '参数名', default: 10 }],
  async run(ctx, params, inputs) { return { text: String(inputs.text) }; },
};
```

### 改规则

`packages/core/src/rules.ts` 的 `check()`。改完必须跑 `packages/core/tests/rules.test.ts`——里面有真实章节的断言。

### 加 IPC 通道

`main.cjs` 注册 → `preload.cjs` 暴露 → `App.tsx` 的 `api` 接口加类型。

### 改 UI

改完 `npx vite build`，然后 `npx electron .` 启动验证。**不要只跑 dev 模式就以为好了**——打包版用的是 `dist/`。

---

## 十一、当前状态

### 已完成

- 19 节点工作流引擎（含控制流、子图执行）
- 6 条规则引擎（段落三档可配）
- 三种接入：库 / HTTP / MCP，三包均可 npm 发布
- 工作流 A「按章纲写一章」端到端跑通（2 段章纲 → 4 次 LLM 调用 → 两段都写完并打勾）
- 流式生成（`completeStream` 可选，宿主不支持时自动退回）
- 每日备份 + 恢复（界面可见可操作）
- 预设工作流一键载入（3 个：写章 / 出三版 / 审稿）
- exe 376MB，已实测可运行
- CI 配置（`.github/workflows/ci.yml`，但目录还不是 git 仓库）

### 待办

| 项 | 说明 |
|---|---|
| **真模型端到端验证** | 需要用户填 API Key。填完后建议建临时章节跑工作流 A，验证生成质量 |
| **章纲数据** | 只有第 14 章 5 条，其余 18 章为空。跑「按章纲写一章」前要先建章纲 |
| ~~数据源统一~~ | ✅ 2026-11-24 完成：`app:bootstrap` + 工作流 DataSource 全走 IPC |
| git 仓库 | 未初始化，CI 未生效 |
| 设定库 / 时间线 / 伏笔 | 计划里提过，未做 |
| 局部改写 | 只能整章替换，不能选中一段重写 |

---

## 十二、设计决策记录

**为什么 core 必须零依赖？**
因为定位是「可被任何宿主集成的引擎」。带依赖的包，别人用之前要先解决依赖冲突。现在 core 是 43KB 单文件 ESM + .d.ts，`dependencies: {}`。

**为什么桌面应用不是全部？**
用户明确说过「我不是要做单人写作，我是要做项目」。桌面应用只是 reference implementation，真正的产品是引擎本身。

**为什么工作流要能导出成 JSON 文件？**
生态靠工作流分享。锁在本地 db 里等于零。

**为什么 `retry` 的 stopWhen 要自己写表达式引擎？**
原生 `eval` 有安全风险，而且需要给用户可读的错误提示。自己实现的 150 行解析器能抛 `ExprError`（带位置），不会静默返回 false。

---

## 十三、联系与授权

- 用户：项目的发起者与唯一决策人
- 主项目路径：本仓库根目录
- 配套小说：私有书稿，不随仓库分发
- 许可：MIT
