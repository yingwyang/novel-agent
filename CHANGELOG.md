# Changelog

## 未发布

### 仓库工程化

- 初始化 git 仓库；`.gitignore` / `.gitattributes` 覆盖数据库、打包产物、截图与换行
- 源码内绝对路径清零，导入/导出脚本改走 `NOVEL_*` 环境变量
- 测试 fixture 不再引用私有书稿；删除死代码 `src/shared/{engine,nodes,rules,types,diff}.ts` 与从未运行的根 `tests/`
- 补齐 package 元数据；`pnpm.onlyBuiltDependencies` 迁到 `pnpm-workspace.yaml`
- CI 顺序修正为 build → test，并补预设校验步骤

### 桌面壳瘦身（v2）

一条数据通路的最后一块：**桌面不再直连 SQLite**。

| | 之前 | 现在 |
|---|---|---|
| main.cjs | 352 行 | **108 行** |
| IPC 通道 | 20 个（chapter/llm/workflow/plan/backup/bootstrap/stats） | **0** |
| 数据通路 | 主进程直连库 + 渲染层走 IPC | 起本地服务 + 渲染层走 HTTP |

新 main.cjs 只做三件事：spawn 自带的 Node（`ELECTRON_RUN_AS_NODE=1`）跑 `scripts/serve.ts`、
从 stdout 读 `NOVEL_URL=` 拿真实端口、`loadURL`；`before-quit` 时 kill 子进程。

删除：`electron/preload.cjs`、`scripts/export-json.ts`（data.json 链路早已废弃）。

保留：窗口创建、按天把 `books/*/book.db` 复制到 `books/.backups/日期/`。

`src/shared/` 加 README 标为遗留（v1 schema），只剩三个一次性脚本在用。

### 人物卡为工作流服务（v2）

原来 `fmtCharacters` 只能拼出「伊莲娜（十四，贵族女）｜Lv3」——名字里混着描述，
模型会把括号当名字，也看不到「她和主角什么关系」「她现在在哪」。

- migration v2：`characters` 加 **role（身份关系）/ age（年龄）/ state（当前状态）**
- `fmtCharacters` 改成多行卡片：
  ```
  【伊莲娜】 贵族女，学院篇角色｜14 岁
    Lv3｜天赋：法力亲和
    状态：在学院宿舍
    技能：读心Lv2 辨识Lv1
  ```
- 技能按等级降序取前 6 个（11 个技能会吃掉半个提示词），其余显示「等 N 项」
- 构思页表单加三个字段
- 新增 `scripts/fix-character-cards.mjs`：把名字里的括号描述拆到 role、
  识别年龄（「十四」「二十三四」）、标出导入垃圾，默认只预览

### 构思板块（v2）

按「idea + 工作流两个大板块」重组信息架构：构思是长期资产，工作流是可复用流水线。

- 顶部三视图：**构思 / 写作 / 工作流**
- 构思页四类：人物（含技能）/ 世界观（lore_entries）/ 章纲（按章切换）/ 记忆（memory/ 文件）
- 人物与世界观可增删改，技能用「名字:等级」一行输入（不存在的技能自动建进 skills 表）
- store 新增 `saveCharacter` / `deleteCharacter` / `setCharacterSkills` / `saveLore` / `deleteLore`
- server 新增 6 个端点：`/api/characters`、`/api/lore` 的 POST/PUT/DELETE

### 上下文记忆闭环（v2）

- core 新增节点 `writeMemory`：把一段结论写进本书 `memory/`，
  工作流跑完能留痕，对话下次就读得到
- `DataSource.writeMemory`（可选）：宿主不支持时节点明确报错，不静默跳过
- `store-adapter` 只认 db，文件写入由 server 注入 `memorySink` 接到该书的 `memory/`
- 新增 `POST /api/memory`，对话窗口每条回答下加「存为记忆」按钮
- `buildContext` 里「无记忆 / 含记忆」现在真的有内容

实测：写入 `chat-notes.md` 后，`/api/chat/context` 的 system 里出现
「【记忆】### chat-notes 阿青拆坏了老周的怀表…」；`writeMemory` 节点跑工作流也成功落盘。

### 惰性执行 + 缓存（v2）

- core 新增 `cache.ts`：`NodeCache` / `MemoryCache` / `stableStringify` / `cacheKey`
- 引擎每个节点执行前算哈希（节点 id + type + version + 输入 + 参数），命中直接复用输出，
  事件流里发 `cached`
- 服务端按 `workflow_id` 把缓存写进 `workflow_runs.cache_json`，下次运行自动载入
- `done` 事件带 `cached` 命中数

实测（readChapter → template → display）：

| 场景 | 命中 |
|---|---|
| 首次 | 0/3 |
| 同参数再跑 | **3/3** |
| 改模板 | **1/3**（只有 readChapter 复用） |
| 改回原模板 | **3/3** |

### 规则数据化（v2）

**修掉一个架构级错误：把某一本小说的写作方法写进了代码。**

| 位置 | 原来 | 现在 |
|---|---|---|
| `rules.ts` | 47 个禁用指代词 + 器官代称黑名单「那处/花径/幽谷…」写死 | 内置只留跨题材最小集（这个/那个/这些/那些/它/里面），代称黑名单**默认空** |
| `rules.ts` | 段落阈值 3/6/0.1/3 | 保留为默认值，可被书的 rules.json 覆盖 |
| `nodes-p1.ts` | composeContext 模板带「只写 400-700 字」 | 改成「只写这一段，不要提前写下一段」 |
| `nodes-extra.ts` | checkStrict 默认 minWords 100 / maxWords 800 | 默认 0 = 不限，由工作流显式指定 |

新增：
- `books/NN-书名/rules.json`：每本书自己的词表、阈值、段落模式、`minWords/maxWords`
- `GET/PUT /api/rules?book=` 读写
- `RunContext.rules`：宿主把书的规则注入引擎，`ruleCheck` / `checkStrict` 从这取
- `/api/check` 优先级：请求显式给的 > 书的 rules.json > 内置最小集
- MCP `check_text` 加 `rules` 参数（原来只有 maxSingleRate）

测试同步：所有依赖「那里/她的」的断言改成**显式传词表**——测试不该依赖某本书的默认值。

### 界面（v2）

- 左栏改成可收起的「文件 / 大纲」双视图：文件是章节树（§ 图标 + 字数 + 草稿标记），
  大纲是当前章节的段落导航 + 章纲清单；收起后只剩 22px 细条
- 「检查」面板改成分组样式：每条规则一组，带严重度图标、命中数、折叠开关；
  **规则可逐条关闭**（core 新增 `RULE_CATALOG` 与 `RuleConfig.disabled`，
  `groupProblems` 负责归组），开关状态存 localStorage
- 删掉右栏「生成」tab（对话已覆盖同一能力）；右栏「大纲」改名「章纲」以免与左栏大纲混淆

### 服务（v2）

- `packages/server` 重写：内置 http + 极简 Router，14 个数据端点 + SSE 运行 + 静态托管 + 强制 token
- **路径变更**：`/api/workflow/*` → `/api/workflows/*`（复数）
- 新增 `store-adapter`：全系统**唯一**一处 `store → DataSource` 适配，别处不许再写第二份
- 领域错误映射成正确状态码：不存在 → 404，参数问题 → 400，其余 500
- `/api/settings` 只回报 `apiKeySet`，明文不出服务

### 工作流质量（实测驱动）

- `retry` 不再挑中空稿：空文本只有 60 分（100−40 太短），而写长了会被扣到 40 以下，
  best-of-N 反而选空文本。空稿与拒绝稿在 `retry` 里一律记 −1
- `checkStrict` 新增 `isRefusal`：模型返回"对不起，我无法创作……"时判 refused，
  不进正文、不参与 best、不触发 stopWhen
- `composeContext` 默认模板与 A 工作流补【字数】：只写 400-700 字，只写这一件事
- A 工作流参数按实测重定：`maxTokens` 900→8000（推理模型 2000/4000 会被思维链吃光）、
  `minWords` 350、`maxWords` 900

### LLM

- 请求补 `User-Agent: novel-agent/0.1.0` 与 `x-opencode-session`（OpenCode Go 用它们做客户端识别与 prompt 缓存）
- 流式解析同时收 `reasoning_content`；正文为空但有思维链时明确报错，不再静默返回空串
  （实测 `glm-5.3-flash` content 全空、reasoning 4849 字）
- 已对 OpenCode Go 跑通：`deepseek-v4.1-flash` 224 汉字 / 12.2s

### 数据源

- 新增 `app:bootstrap` IPC：项目 + 全书章节（含当前版本正文）+ 人物技能一次给全
- 界面启动改走 IPC 读库，`public/data.json` 降级为纯浏览器预览的 fallback
- 保存/回滚后同步内存视图并清掉草稿标记——原先 `drafts` 永不清空，重启后旧草稿会盖住库里内容
- 工作流 DataSource 读写全走 IPC；`writeChapter` 以库里内容为基准，不再用界面快照

### 安全

- `listen({ token })` 可选鉴权。`/api/workflow/run` 会写库，对外暴露前必须开
- `scripts/serve.ts` 的 API Key 改读 `NOVEL_API_KEY`——原先误把 safeStorage 密文当明文发，必然 401
- 新增 `SECURITY.md` 记录上述取舍

### 构建

- 移除 electron-builder（Node 23 下崩，且 `files` 不含 `data/` 会打出空表壳）；`pnpm pack` 改走 `scripts/pack.cjs`

## 0.1.0

首个可用版本。

### 核心

- 规则引擎：6 条写作规则（段落句数、单句段占比、禁用指代词、物主代词提示、连续对话、器官代称）
- 工作流引擎：Kahn 拓扑排序、环检测、端口校验、子图递归执行
- 工作流协议：schemaVersion 1.0，含版本兼容、节点/端口/无环校验、序列化与解析
- 节点注册表：内置 19 个节点，支持和第三方节点共存、冲突检测、override
- 表达式求值：retry 的 stopWhen 用，支持路径/比较/逻辑运算/括号，语法错误抛异常
- 画布序列化：canvasToGraph / graphToCanvas，支持子图往返

### 节点（19）

| 分类 | 节点 |
|---|---|
| 数据源 | 读章节、读前文、读人物、读技能、读设定、读大纲、读段落清单、读写作规则 |
| 文本 AI | 拼模板、组装上下文、LLM 调用、生成 |
| 检查 | 规则检查、严格检查 |
| 输出 | 写入章节、追加一段、显示结果 |
| 控制流 | 循环、重试 |

### 接入方式

- 库调用：`@novel-agent/core`（零依赖，43KB ESM，含 .d.ts）
- HTTP：`@novel-agent/server`（5 端点 + SSE）
- MCP：`@novel-agent/mcp`（stdio JSON-RPC，4 个工具）
- 桌面：Electron 应用（reference implementation）

### 预设工作流

- A：按章纲写一章（读清单 → 循环 → 组装 → 生成 → 检查 → 重试 → 追加 + 打勾）
- B：一个场景出三版（三个温度并行生成）
- C：审稿（机械规则 + AI 审稿）

### 测试

119 个（core 88 / server 14 / mcp 17）