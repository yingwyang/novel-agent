import type { Graph, NodeRegistry, RunContext, RunResult, NodeEvent, NodeInstance } from './types.ts';
import { cacheKey } from './cache.ts';

export class WorkflowError extends Error {
  nodeId: string;
  constructor(nodeId: string, message: string) {
    super('[' + nodeId + '] ' + message);
    this.name = 'WorkflowError';
    this.nodeId = nodeId;
  }
}

/** Kahn 拓扑排序；有环抛错 */
export function topoSort(graph: Graph): string[] {
  const ids = graph.nodes.map(n => n.id);
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of ids) { indeg.set(id, 0); adj.set(id, []); }
  for (const e of graph.edges) {
    if (!indeg.has(e.from.node) || !indeg.has(e.to.node)) {
      throw new Error('edge references unknown node: ' + e.from.node + ' -> ' + e.to.node);
    }
    adj.get(e.from.node)!.push(e.to.node);
    indeg.set(e.to.node, (indeg.get(e.to.node) || 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, d] of indeg) if (d === 0) queue.push(id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const nxt of adj.get(id) || []) {
      const d = (indeg.get(nxt) || 0) - 1;
      indeg.set(nxt, d);
      if (d === 0) queue.push(nxt);
    }
  }
  if (order.length !== ids.length) {
    const left = ids.filter(i => !order.includes(i));
    throw new Error('workflow has a cycle among: ' + left.join(', '));
  }
  return order;
}

function collectInputs(graph: Graph, nodeId: string, outputs: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const inputs: Record<string, unknown> = {};
  for (const e of graph.edges) {
    if (e.to.node !== nodeId) continue;
    const src = outputs[e.from.node];
    if (!src) throw new WorkflowError(nodeId, 'upstream node not executed: ' + e.from.node);
    if (!(e.from.port in src)) throw new WorkflowError(nodeId, 'upstream port missing: ' + e.from.node + '.' + e.from.port);
    inputs[e.to.port] = src[e.from.port];
  }
  return inputs;
}

export async function runWorkflow(
  graph: Graph,
  registry: NodeRegistry,
  ctx: RunContext,
  onEvent?: (e: NodeEvent) => void
): Promise<RunResult> {
  const t0 = Date.now();
  const order = topoSort(graph);
  const byId = new Map<string, NodeInstance>(graph.nodes.map(n => [n.id, n]));
  const outputs: Record<string, Record<string, unknown>> = {};

  // 注入子图执行入口（供 forEach / retry 使用）
  ctx.runGraph = async (graph: Graph, extraVars?: Record<string, unknown>) => {
    const subCtx = { ...ctx, vars: { ...ctx.vars, ...(extraVars || {}) }, outputs: {}, runGraph: ctx.runGraph };
    const r = await runWorkflow(graph, registry, subCtx, onEvent);
    return r.outputs;
  };

  for (const id of order) {
    const node = byId.get(id)!;
    const def = registry[node.type];
    if (!def) throw new WorkflowError(id, 'unknown node type: ' + node.type);
    onEvent?.({ nodeId: id, type: 'start' });
    const started = Date.now();
    try {
      const inputs = collectInputs(graph, id, outputs);
      for (const p of def.inputs) {
        if (!p.optional && !(p.name in inputs)) throw new WorkflowError(id, 'missing required input: ' + p.name);
      }
      ctx.currentNodeId = id;
      ctx.onToken = (nid: string, delta: string) => onEvent?.({ nodeId: nid, type: 'token', message: delta });

      // 只算变了的：输入、参数、节点版本都没动就复用上次输出。
      // 副作用节点（写正文/勾章纲/写记忆/含子图）永不缓存——否则第二次运行会假成功。
      const cacheable = ctx.cache && !def.sideEffect;
      const key = cacheable
        ? cacheKey(id, node.type, String(def.version || '1'), inputs, node.params || {})
        : '';
      if (cacheable && key) {
        const hit = ctx.cache!.get(key);
        if (hit !== undefined) {
          outputs[id] = hit as Record<string, unknown>;
          for (const k of Object.keys(outputs[id])) ctx.outputs[k] = outputs[id][k];
          onEvent?.({ nodeId: id, type: 'cached', ms: Date.now() - started });
          continue;
        }
      }

      // 超时保护：实测单段生成 4-119 秒，没有上限时一次卡死会挂住整条链
      let out: Record<string, unknown>;
      if (def.timeoutMs && def.timeoutMs > 0) {
        const limit = def.timeoutMs;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          out = await Promise.race([
            def.run(ctx, node.params || {}, inputs),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new WorkflowError(id, '节点超时（' + Math.round(limit / 1000) + ' 秒）')),
                limit
              );
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      } else {
        out = await def.run(ctx, node.params || {}, inputs);
      }
      if (cacheable && key) ctx.cache!.set(key, out);
      outputs[id] = out;
      for (const k of Object.keys(out)) ctx.outputs[k] = out[k];
      onEvent?.({ nodeId: id, type: 'done', ms: Date.now() - started });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      onEvent?.({ nodeId: id, type: 'error', ms: Date.now() - started, message: msg });
      throw e instanceof WorkflowError ? e : new WorkflowError(id, msg);
    }
  }
  return { outputs, order, ms: Date.now() - t0 };
}