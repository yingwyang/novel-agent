# 参与开发

## 环境

- Node >= 22（脚本用到 `--experimental-strip-types`）
- pnpm 11

```bash
pnpm install
pnpm verify      # 类型检查 + 构建 + 三包测试 + 预设校验 + 前端构建
```

`pnpm verify` 全绿才提 PR。CI 跑的是同一套（顺序为 build → test，因为 `dist.test.ts` 要读构建产物）。

## 仓库纪律

**不要提交**：`data/*.db`、`data/backups/*.db`、`public/data.json`、`dist/`、`release/`、截图。`.gitignore` 已覆盖，但提交前仍建议 `git status` 看一眼。

**不要写死路径**。导入导出脚本全部走环境变量（`NOVEL_DB` / `NOVEL_BOOK` / `NOVEL_SKILLS` / `NOVEL_CHARS` / `NOVEL_OUT`），测试 fixture 用内联文本，不引用任何本地书稿。

## 加一个新节点

改这几处：

1. `packages/core/src/nodes*.ts` 里定义 `NodeDef` 并注册进 `coreNodes`
2. 三处节点数断言：`packages/core/tests/registry.test.ts`、`packages/{server,mcp}/tests/*.test.ts`
3. `README.md` 的节点清单

> 已知技术债：画布还需要在 `src/renderer/WorkflowView.tsx` 的 `LABEL_TO_TYPE` / `PORT_MAP` 里各补一条。这块正在改成从注册表动态生成，改完后第 4 步会消失。

**节点的 `outputs` 声明必须和 `run()` 实际返回的 key 一致**——校验器靠声明判端口，不一致会报假错。

## 改规则

`packages/core/src/rules.ts`。改完跑 `packages/core/tests/rules.test.ts` 与 `paragraph-mode.test.ts`。

代词检查在对话内豁免（先把 `「…」` 遮成方块再扫），这条别动。

## 提交

Conventional Commits：`feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:`。一个 commit 一件事。
