import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../src/cli.ts');

let child: ChildProcessWithoutNullStreams;
let nextId = 1;
const pending = new Map<number, (v: any) => void>();

function send(method: string, params?: unknown): Promise<any> {
  const id = nextId++;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('超时：' + method)), 8000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + String.fromCharCode(10));
  });
}

beforeAll(async () => {
  child = spawn(process.execPath, ['--experimental-strip-types', CLI], {
    cwd: resolve(HERE, '../../..'),
    env: { ...process.env, NOVEL_CHAPTER_ID: 'c1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  }) as ChildProcessWithoutNullStreams;

  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)!(msg); pending.delete(msg.id); }
    } catch { /* 忽略非 JSON 行 */ }
  });
  child.stderr.on('data', () => { /* 忽略 ExperimentalWarning */ });
  await new Promise(r => setTimeout(r, 1200));
});

afterAll(() => { child?.kill(); });

describe('MCP stdio 端到端', () => {
  it('initialize 返回协议版本', async () => {
    const r = await send('initialize');
    expect(r.result.protocolVersion).toBe('2024-11-05');
    expect(r.result.serverInfo.name).toBe('novel-agent');
    expect(r.result.capabilities.tools).toBeDefined();
  });

  it('tools/list 列出 4 个工具且带 schema', async () => {
    const r = await send('tools/list');
    const names = r.result.tools.map((t: any) => t.name);
    expect(names).toEqual(['check_text', 'validate_workflow', 'run_workflow', 'list_nodes']);
    for (const t of r.result.tools) {
      expect(t.description).toBeTruthy();
      expect(t.inputSchema.type).toBe('object');
    }
  });

  it('check_text 真实走进程返回问题列表', async () => {
    const r = await send('tools/call', {
      name: 'check_text',
      arguments: { text: '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。', rules: { bannedPronouns: ['那里'] } },
    });
    const out = JSON.parse(r.result.content[0].text);
    expect(out.summary.error).toBeGreaterThan(0);
    expect(out.problems.some((p: any) => p.message.includes('那里'))).toBe(true);
  });

  it('check_text 干净文本零错误', async () => {
    const r = await send('tools/call', {
      name: 'check_text',
      arguments: { text: '我把手放在阿青的膝盖上。阿青的膝盖先是绷了一下。阿青慢慢松开，两条腿分开。' },
    });
    expect(JSON.parse(r.result.content[0].text).summary.error).toBe(0);
  });

  it('list_nodes 返回 19 个节点', async () => {
    const r = await send('tools/call', { name: 'list_nodes', arguments: {} });
    const nodes = JSON.parse(r.result.content[0].text);
    expect(nodes.length).toBe(20);
    expect(nodes.find((n: any) => n.type === 'forEach')).toBeDefined();
  });

  it('validate_workflow 抓端口错配', async () => {
    const r = await send('tools/call', {
      name: 'validate_workflow',
      arguments: {
        graph: {
          schemaVersion: '1.0', id: 'x', name: 'x',
          nodes: [
            { id: 'a', type: 'ruleCheck', version: '1', params: {} },
            { id: 'b', type: 'llm', version: '1', params: {} },
          ],
          edges: [{ from: { node: 'a', port: 'problems' }, to: { node: 'b', port: 'prompt' } }],
        },
      },
    });
    const out = JSON.parse(r.result.content[0].text);
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toContain('端口类型不匹配');
  });

  it('未知方法返回 -32601', async () => {
    const r = await send('nope/method');
    expect(r.error.code).toBe(-32601);
  });

  it('ping 返回空对象', async () => {
    const r = await send('ping');
    expect(r.result).toEqual({});
  });
});