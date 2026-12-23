# @novel-agent/mcp

把 `@novel-agent/core` 暴露成 MCP（Model Context Protocol）服务，让 Claude、DSH 等 agent 直接调用。

## 启动

```bash
node --experimental-strip-types packages/mcp/src/cli.ts
```

或用 dist 版本：

```bash
node packages/mcp/dist/cli.js
```

## 在 MCP 客户端里配置

```json
{
  "mcpServers": {
    "novel-agent": {
      "command": "node",
      "args": ["--experimental-strip-types", "packages/mcp/src/cli.ts"],
      "env": { "NOVEL_CHAPTER_FILE": "正文.md" }
    }
  }
}
```

环境变量：

| 变量 | 说明 |
|---|---|
| NOVEL_CHAPTER_FILE | 要读的正文文件路径 |
| NOVEL_CHAPTER_ID | 章节 id（默认 current） |

## 四个工具

| 工具 | 参数 | 作用 |
|---|---|---|
| `check_text` | text, maxSingleRate? | 六条规则检查 |
| `validate_workflow` | graph | 版本/节点/端口/无环校验 |
| `run_workflow` | graph, chapterId? | 执行并返回每节点输出 |
| `list_nodes` | — | 19 个节点及参数 schema |

## 协议

标准 MCP JSON-RPC 2.0 over stdio（每行一个 JSON）：

```
initialize      → { protocolVersion, capabilities, serverInfo }
tools/list      → { tools: [...] }
tools/call      → { content: [{ type: 'text', text: '...' }] }
ping            → {}
```

错误码：`-32601` 未知方法，`-32602` 参数错误，`-32000` 执行错误。

## 许可

MIT