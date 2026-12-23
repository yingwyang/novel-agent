# @novel-agent/server

把 `@novel-agent/core` 暴露成 HTTP 服务。5 个端点，工作流执行走 SSE 流式返回。

## 安装

```bash
npm i @novel-agent/server @novel-agent/core
```

## 启动

```ts
import { listen } from '@novel-agent/server';
import type { DataSource, LlmClient } from '@novel-agent/core';

const { url, close } = await listen({
  port: 8787,
  host: '127.0.0.1',
  data,      // 你的 DataSource 实现
  llm,       // 你的 LlmClient 实现
  defaultChapterId: 'ch_001',
});

console.log(url);   // http://127.0.0.1:8787
```

`port: 0` 会自动分配随机端口，`url` 里返回实际端口（测试用）。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/health | 健康检查，返回节点数 |
| GET | /api/nodes | 节点清单（含 inputs/outputs/params schema） |
| POST | /api/check | 规则检查 |
| POST | /api/workflow/validate | 校验工作流 |
| POST | /api/workflow/run | 执行工作流（SSE） |

### POST /api/check

```bash
curl -X POST http://127.0.0.1:8787/api/check \
  -H 'Content-Type: application/json' \
  -d '{"text":"我把手放在她的膝盖上，那里很凉。"}'
```

```json
{
  "problems": [{ "ruleId": "pronoun.banned", "severity": "error", "message": "禁用指代词「那里」" }],
  "summary": { "error": 2, "warn": 2 }
}
```

### POST /api/workflow/run（SSE）

```bash
curl -N -X POST http://127.0.0.1:8787/api/workflow/run \
  -H 'Content-Type: application/json' \
  -d '{"graph":{...},"chapterId":"ch_001"}'
```

```
event: node
data: {"nodeId":"readChapter","type":"start"}

event: node
data: {"nodeId":"readChapter","type":"done","ms":3}

event: node
data: {"nodeId":"gen","type":"token","message":"他把手"}

event: done
data: {"order":[...],"ms":4213,"outputs":{...}}
```

事件类型：`start` / `done` / `error` / `token`。客户端断开后服务端停止推送。

## 许可

MIT