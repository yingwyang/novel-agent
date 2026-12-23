# 安全说明

这个项目是**本地优先**的写作工具：引擎跑在你自己的机器上，正文和配置都在本地 SQLite 里，默认不对外提供服务。

## 报告问题

发现安全问题请开 issue 并标注 `security`，或直接联系维护者。请在修复发布前避免公开可利用细节。

## 设计取舍（已知，不是漏洞）

### API Key

| 入口 | Key 存在哪 | 说明 |
|---|---|---|
| 桌面版 | SQLite `settings.apiKey`，用 Electron `safeStorage` 加密 | 明文永不出主进程；`settings:get` 只回报 `apiKeySet: '1'/'0'` |
| HTTP 服务 | 环境变量 `NOVEL_API_KEY` | **不读**库里的密文——那是只有 Electron 主进程能解的格式 |

早期版本曾让 `scripts/serve.ts` 直接读库里的 `apiKey` 当明文用，结果请求必然 401。已改掉。

### HTTP 服务的鉴权

`listen()` 默认 **不带鉴权**，只监听 `127.0.0.1`。设置 `NOVEL_TOKEN` 后，除 `/api/health` 与 OPTIONS 预检外都要带：

```
Authorization: Bearer <token>
# 或
?token=<token>
```

`/api/workflow/run` 会**写库**，把服务暴露到局域网或公网前必须设 token。

## 不做的事

- 不把正文上传到任何第三方；LLM 调用由你配置的 endpoint 决定
- 不在渲染进程持有 API Key（`contextIsolation: true`、`nodeIntegration: false`）
- 不执行工作流 JSON 里的任意代码：`retry` 的条件用自带表达式解析器，不走 `eval`
