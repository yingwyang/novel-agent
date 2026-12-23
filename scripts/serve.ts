import { openStore } from '@novel-agent/store';
import { listen } from '@novel-agent/server';
import type { LlmClient, LlmRequest } from '@novel-agent/core';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 两种模式：
//  - 工作区模式（默认）：NOVEL_HOME 或 ../books，每本书一个子目录，前端可切换
//  - 单库模式：NOVEL_DB 指向一个 .db（测试或嵌入用）
const SINGLE_DB = process.env.NOVEL_DB || '';
const BOOKS_ROOT = process.env.NOVEL_HOME || resolve(ROOT, '..', 'books');
const useBooks = !SINGLE_DB && existsSync(BOOKS_ROOT);

const store = SINGLE_DB ? openStore({ file: SINGLE_DB }) : null;

const settings = store ? store.getSettings() : {};
// 库里 apiKey 是 Electron safeStorage 密文，纯 Node 解不了；服务这边走环境变量。
const API_KEY = process.env.NOVEL_API_KEY || '';
const BASE_URL = (process.env.NOVEL_BASE_URL || settings.baseUrl || 'https://opencode.ai/inference/go/v1').replace(/\/+$/, '');
const MODEL = process.env.NOVEL_MODEL || settings.model || 'deepseek-v4.1-flash';

const REFUSAL = ['对不起', '抱歉', '很遗憾', '我无法', '我不能', '无法创作', '无法提供', '无法生成', '作为AI', '作为 AI', 'I cannot', "I can't", "I'm sorry"];

function isRefusal(text: string): boolean {
  const head = text.trim().slice(0, 40);
  return REFUSAL.some((p) => head.includes(p));
}

async function once(req: LlmRequest, budget: number, onChunk?: (d: string) => void): Promise<{ text: string; reasoning: number; finish: string }> {
  const res = await fetch(BASE_URL + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + API_KEY,
      'User-Agent': 'novel-agent/0.2.0',
      'x-opencode-session': 'serve-' + Date.now().toString(36),
    },
    body: JSON.stringify({
      model: req.model || MODEL,
      stream: true,
      temperature: req.temperature ?? 0.9,
      max_tokens: budget,
      messages: [
        ...(req.system ? [{ role: 'system', content: req.system }] : []),
        { role: 'user', content: req.user || '' },
      ],
    }),
  });
  if (!res.ok || !res.body) throw new Error('HTTP ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 200));

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  let reasoning = 0;
  let finish = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split(String.fromCharCode(10));
    buf = lines.pop() || '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const d = s.slice(5).trim();
      if (d === '[DONE]') continue;
      try {
        const j = JSON.parse(d);
        const ch = j.choices && j.choices[0] ? j.choices[0] : null;
        if (!ch) continue;
        if (ch.finish_reason) finish = ch.finish_reason;
        const delta = ch.delta || {};
        if (delta.reasoning_content) reasoning += String(delta.reasoning_content).length;
        if (delta.content) { text += delta.content; if (onChunk) onChunk(delta.content); }
      } catch { /* 忽略半截 chunk */ }
    }
  }
  return { text, reasoning, finish };
}

/** 推理模型会把 max_tokens 全花在思维链上：正文空 + 有 reasoning 就翻倍重试。 */
async function run(req: LlmRequest, onChunk?: (d: string) => void): Promise<string> {
  if (!API_KEY) throw new Error('未配置 NOVEL_API_KEY 环境变量');
  let budget = req.maxTokens ?? 2000;
  let lastReasoning = 0;
  for (let i = 0; i < 3; i++) {
    const r = await once(req, budget, onChunk);
    if (r.text.trim()) {
      if (isRefusal(r.text)) throw new Error('模型拒绝生成：' + r.text.trim().slice(0, 60));
      return r.text;
    }
    lastReasoning = r.reasoning;
    budget *= 2;
  }
  throw new Error('模型只产出了思维链、没有正文（reasoning ' + lastReasoning + ' 字，预算已翻到 ' + budget + '）');
}

const llm: LlmClient = {
  complete: (req) => run(req),
  completeStream: (req, onChunk) => run(req, onChunk),
};

const port = Number(process.argv[2] || process.env.PORT || 4000);
const s = await listen({
  port,
  ...(useBooks ? { booksRoot: BOOKS_ROOT } : { store: store! }),
  llm,
  staticDir: resolve(ROOT, 'dist'),
  token: process.env.NOVEL_TOKEN || undefined,
});

// 桌面壳靠这一行拿端口，格式别改
console.log('NOVEL_URL=' + s.url);
console.log('novel-agent server');
console.log('  url      ' + s.url);
console.log('  模式     ' + (useBooks ? '工作区（多书）' : '单库'));
console.log('  工作区   ' + (useBooks ? BOOKS_ROOT : SINGLE_DB));
console.log('  token    ' + (process.env.NOVEL_TOKEN ? '已开启' : '未设置（仅监听 127.0.0.1）'));
console.log('  provider ' + BASE_URL + ' / ' + MODEL);
console.log('  apiKey   ' + (API_KEY ? '已注入' : '未注入 —— 生成接口会报错，数据接口不受影响'));
console.log('  static   ' + resolve(ROOT, 'dist'));
