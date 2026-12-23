#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { createMcpHandler } from './index.ts';
import type { DataSource, LlmClient } from '@novel-agent/core';

// stdio 模式下的最小数据源：环境变量指定的正文文件
const chapterId = process.env.NOVEL_CHAPTER_ID || 'current';
const chapterText = process.env.NOVEL_CHAPTER_FILE
  ? (await import('node:fs')).readFileSync(process.env.NOVEL_CHAPTER_FILE, 'utf8')
  : '';

const data: DataSource = {
  async getChapter(id) {
    if (id !== chapterId && id !== 'current') return null;
    return { id: chapterId, title: '当前章', content: chapterText, ord: 1 };
  },
  async getPrevChapters() { return ''; },
  async getCharacters() { return []; },
  async getSkillsFor() { return []; },
  async getLore() { return []; },
  async getOutline() { return null; },
  async getGlossary() { return []; },
  async writeChapter() { throw new Error('stdio MCP 不支持写入'); },
};

const llm: LlmClient = {
  async complete() { throw new Error('stdio MCP 未配置模型，请用 HTTP 服务'); },
};

const { handle } = createMcpHandler({ data, llm, defaultChapterId: chapterId });
const rl = createInterface({ input: process.stdin });

rl.on('line', async (line) => {
  const s = line.trim();
  if (!s) return;
  let req;
  try { req = JSON.parse(s); } catch { return; }
  const res = await handle(req);
  if (res) process.stdout.write(JSON.stringify(res) + String.fromCharCode(10));
});