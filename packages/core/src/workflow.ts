import type { Graph, NodeRegistry, NodeInstance, Edge } from './types.ts';
import { topoSort } from './engine.ts';

/** 当前支持的工作流协议版本 */
export const WORKFLOW_SCHEMA_VERSION = '1.0';

export interface WorkflowNodeJSON {
  id: string;
  type: string;
  version: string;
  params: Record<string, unknown>;
  position?: { x: number; y: number };
}

export interface WorkflowEdgeJSON {
  from: { node: string; port: string };
  to: { node: string; port: string };
}

export interface WorkflowJSON {
  schemaVersion: string;
  id: string;
  name: string;
  description?: string;
  author?: string;
  tags?: string[];
  variables?: Record<string, unknown>;
  nodes: WorkflowNodeJSON[];
  edges: WorkflowEdgeJSON[];
}

export interface ValidateResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 校验工作流 JSON。registry 传入时会额外检查节点类型与端口是否存在。 */
export function validateWorkflow(json: unknown, registry?: NodeRegistry): ValidateResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isObj(json)) return { ok: false, errors: ['工作流必须是对象'], warnings };

  // 1 版本
  const ver = json.schemaVersion;
  if (typeof ver !== 'string') {
    errors.push('缺少 schemaVersion');
  } else if (ver.split('.')[0] !== WORKFLOW_SCHEMA_VERSION.split('.')[0]) {
    errors.push('schemaVersion 不兼容：' + ver + '，本引擎支持 ' + WORKFLOW_SCHEMA_VERSION);
  }

  // 2 基本字段
  if (typeof json.id !== 'string' || !json.id) errors.push('缺少 id');
  if (typeof json.name !== 'string' || !json.name) errors.push('缺少 name');

  // 3 节点
  const nodes = json.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    errors.push('nodes 必须是非空数组');
    return { ok: errors.length === 0, errors, warnings };
  }
  const ids = new Set<string>();
  for (const [i, n] of nodes.entries()) {
    if (!isObj(n)) { errors.push('nodes[' + i + '] 不是对象'); continue; }
    const id = n.id, type = n.type;
    if (typeof id !== 'string' || !id) errors.push('nodes[' + i + '] 缺少 id');
    else if (ids.has(id)) errors.push('nodes 里 id 重复：' + id);
    else ids.add(id as string);
    if (typeof type !== 'string' || !type) errors.push('nodes[' + i + '] 缺少 type');
    if (typeof n.version !== 'string') warnings.push('nodes[' + id + '] 未声明 version，按 1 处理');
    if (registry && typeof type === 'string' && !registry[type]) {
      errors.push('未知节点类型：' + type);
    }
  }

  // 4 连线
  const edges = json.edges;
  if (!Array.isArray(edges)) {
    errors.push('edges 必须是数组');
    return { ok: false, errors, warnings };
  }
  for (const [i, e] of edges.entries()) {
    if (!isObj(e) || !isObj(e.from) || !isObj(e.to)) { errors.push('edges[' + i + '] 结构不合法'); continue; }
    const from = e.from as Record<string, unknown>;
    const to = e.to as Record<string, unknown>;
    if (typeof from.node !== 'string' || !ids.has(from.node)) errors.push('edges[' + i + '] from 指向不存在的节点：' + String(from.node));
    if (typeof to.node !== 'string' || !ids.has(to.node)) errors.push('edges[' + i + '] to 指向不存在的节点：' + String(to.node));
    if (typeof from.port !== 'string' || !from.port) errors.push('edges[' + i + '] from 缺少 port');
    if (typeof to.port !== 'string' || !to.port) errors.push('edges[' + i + '] to 缺少 port');

    // 端口类型校验（有 registry 时）
    if (registry && typeof from.node === 'string' && typeof to.node === 'string') {
      const srcNode = nodes.find((x: WorkflowNodeJSON) => x.id === from.node);
      const dstNode = nodes.find((x: WorkflowNodeJSON) => x.id === to.node);
      if (srcNode && dstNode) {
        const srcDef = registry[srcNode.type];
        const dstDef = registry[dstNode.type];
        if (srcDef && dstDef) {
          const srcPort = srcDef.outputs.find(p => p.name === from.port);
          const dstPort = dstDef.inputs.find(p => p.name === to.port);
          if (!srcPort) errors.push('节点 ' + from.node + ' 没有输出端口 ' + String(from.port));
          else if (!dstPort) errors.push('节点 ' + to.node + ' 没有输入端口 ' + String(to.port));
          else if (srcPort.type !== dstPort.type && srcPort.type !== 'any' && dstPort.type !== 'any') {
            errors.push('端口类型不匹配：' + from.node + '.' + from.port + '(' + srcPort.type + ') → ' + to.node + '.' + to.port + '(' + dstPort.type + ')');
          }
        }
      }
    }
  }

  // 5 无环
  if (errors.length === 0) {
    try { topoSort(toGraph(json as unknown as WorkflowJSON)); }
    catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** WorkflowJSON → 引擎可执行的 Graph */
export function toGraph(wf: WorkflowJSON): Graph {
  const nodes: NodeInstance[] = wf.nodes.map(n => ({ id: n.id, type: n.type, params: n.params || {} }));
  const edges: Edge[] = wf.edges.map(e => ({ from: { node: e.from.node, port: e.from.port }, to: { node: e.to.node, port: e.to.port } }));
  return { nodes, edges };
}

export function emptyWorkflow(name: string): WorkflowJSON {
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    id: 'wf_' + Math.random().toString(36).slice(2, 10),
    name,
    nodes: [],
    edges: [],
  };
}

/** 序列化为可分享的文本 */
export function serializeWorkflow(wf: WorkflowJSON): string {
  return JSON.stringify(wf, null, 2);
}

export interface ParseResult { ok: boolean; workflow?: WorkflowJSON; errors: string[]; }

/** 从文本反序列化并校验 */
export function parseWorkflow(text: string, registry?: NodeRegistry): ParseResult {
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch (e) { return { ok: false, errors: ['JSON 解析失败：' + (e instanceof Error ? e.message : String(e))] }; }
  const v = validateWorkflow(raw, registry);
  if (!v.ok) return { ok: false, errors: v.errors };
  return { ok: true, workflow: raw as WorkflowJSON, errors: [] };
}