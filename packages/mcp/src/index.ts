import {
  check, DEFAULT_CONFIG, validateWorkflow, parseWorkflow, toGraph, runWorkflow,
  Registry, coreNodes,
  type DataSource, type LlmClient, type NodeRegistry,
} from '@novel-agent/core';

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = { name: 'novel-agent', version: '0.1.0' };

export interface McpOptions {
  data: DataSource;
  llm: LlmClient;
  registry?: Registry;
  defaultChapterId?: string;
}

interface JsonRpcRequest { jsonrpc: '2.0'; id?: number | string; method: string; params?: unknown; }
interface JsonRpcResponse { jsonrpc: '2.0'; id?: number | string; result?: unknown; error?: { code: number; message: string }; }

function textResult(obj: unknown) {
  return { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] };
}

export function createMcpHandler(opts: McpOptions) {
  const registry = opts.registry || new Registry();
  if (!opts.registry) registry.register(Object.values(coreNodes));
  const nodeRecord: NodeRegistry = registry.toRecord();

  const tools = [
    {
      name: 'check_text',
      description: '用写作规则检查一段文本。词表与阈值是「书的数据」——不传就用内置最小集（只含跨题材成立的指代模糊词）',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要检查的正文' },
          rules: {
            type: 'object',
            description: '这本书的规则：bannedPronouns / ownerPronouns / organBlacklist / disabled / paragraphMode / minSentences / maxSentences / maxSingleRate / maxDialogueRun',
          },
        },
        required: ['text'],
      },
    },
    {
      name: 'validate_workflow',
      description: '校验一个工作流 JSON 是否合法（版本、节点、端口类型、无环）',
      inputSchema: {
        type: 'object',
        properties: { graph: { type: 'object', description: '工作流 JSON' } },
        required: ['graph'],
      },
    },
    {
      name: 'run_workflow',
      description: '执行一个工作流，返回每个节点的输出',
      inputSchema: {
        type: 'object',
        properties: {
          graph: { type: 'object', description: '工作流 JSON' },
          chapterId: { type: 'string', description: '当前章节 id，留空用默认' },
        },
        required: ['graph'],
      },
    },
    {
      name: 'list_nodes',
      description: '列出引擎内置的全部节点类型及其参数',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === 'check_text') {
      const t = String(args.text ?? '');
      if (!t) throw new Error('text 必填');
      const bookRules = (args.rules && typeof args.rules === 'object') ? args.rules as Record<string, unknown> : {};
      const cfg = { ...DEFAULT_CONFIG, ...bookRules };
      const problems = check(t, cfg);
      return { problems, summary: { error: problems.filter(p => p.severity === 'error').length, warn: problems.filter(p => p.severity === 'warn').length } };
    }
    if (name === 'validate_workflow') {
      return validateWorkflow(args.graph, nodeRecord);
    }
    if (name === 'run_workflow') {
      const parsed = parseWorkflow(JSON.stringify(args.graph), nodeRecord);
      if (!parsed.ok || !parsed.workflow) return { ok: false, errors: parsed.errors };
      const events: unknown[] = [];
      const res = await runWorkflow(toGraph(parsed.workflow), nodeRecord, {
        data: opts.data,
        llm: opts.llm,
        currentChapterId: String(args.chapterId || opts.defaultChapterId || ''),
        vars: parsed.workflow.variables || {},
        outputs: {},
      }, (e) => events.push(e));
      return { ok: true, order: res.order, ms: res.ms, outputs: res.outputs, events };
    }
    if (name === 'list_nodes') {
      return registry.list().map(n => ({ type: n.type, version: n.version, label: n.label, category: n.category, description: n.description, inputs: n.inputs, outputs: n.outputs, params: n.params }));
    }
    throw new Error('未知工具：' + name);
  }

  async function handle(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const { id, method, params } = req;
    try {
      if (method === 'initialize') {
        return { jsonrpc: '2.0', id, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
      }
      if (method === 'notifications/initialized') return null;
      if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools } };
      if (method === 'tools/call') {
        const p = params as { name?: string; arguments?: Record<string, unknown> };
        if (!p || !p.name) return { jsonrpc: '2.0', id, error: { code: -32602, message: '缺少工具名' } };
        const out = await callTool(p.name, p.arguments || {});
        return { jsonrpc: '2.0', id, result: textResult(out) };
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      return { jsonrpc: '2.0', id, error: { code: -32601, message: '未实现的方法：' + method } };
    } catch (e) {
      return { jsonrpc: '2.0', id, error: { code: -32000, message: e instanceof Error ? e.message : String(e) } };
    }
  }

  return { handle, tools };
}