# src/shared（遗留）

这里的 `db.ts` / `schema.ts` 是 **v1 的 schema 定义**，只有 `scripts/` 下的几个一次性工具脚本还在用：

| 脚本 | 用途 | 状态 |
|---|---|---|
| `import.ts` | 从 markdown 导入一本书 | 待迁移到 `@novel-agent/store` |
| `export-md.ts` | 把库导出成 markdown | 待迁移 |
| `link-skills.ts` | 把技能名关联到人物 | 待迁移 |

**运行时不用它**：服务与桌面都走 `packages/store`（v2 schema）。

迁移方式：把 `openDb` 换成 `openStore`，写入改调 store 的方法，然后删掉这个目录。
