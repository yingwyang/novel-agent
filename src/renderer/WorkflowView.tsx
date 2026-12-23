import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap,
  addEdge, useNodesState, useEdgesState,
  Handle, Position,
  type Node, type Edge, type Connection, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { coreNodes, Registry } from '@novel-agent/core';
import { api } from '../api/index.ts';

/* ── 节点定义：服务端的 /api/nodes 是唯一事实，失败才用本地 registry ── */
type ParamSpec = { name: string; type: string; label?: string; default?: unknown; options?: string[]; placeholder?: string };
type PortSpec = { name: string; type: string; optional?: boolean; label?: string };
type NodeDefLite = {
  type: string; label: string; category: string; description?: string;
  inputs: PortSpec[]; outputs: PortSpec[]; params: ParamSpec[];
};

const FALLBACK_DEFS: Record<string, NodeDefLite> = (() => {
  const reg = new Registry();
  reg.register(Object.values(coreNodes));
  const rec = reg.toRecord() as unknown as Record<string, NodeDefLite>;
  return rec;
})();

type Chapter = { id: string; title: string; content: string };
type Char = { id: string; name: string; level: number };

/* ── 参数控件：按 type 渲染，值直接写回节点 data.params ─────── */
function ParamField({ spec, value, onChange }: { spec: ParamSpec; value: unknown; onChange: (v: unknown) => void }) {
  const v = value !== undefined ? value : spec.default;
  if (spec.type === 'select') {
    return (
      <div className="wfn-p">
        <label>{spec.label || spec.name}</label>
        <select value={String(v ?? '')} onChange={(e) => onChange(e.target.value)}>
          {(spec.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </div>
    );
  }
  if (spec.type === 'number') {
    return (
      <div className="wfn-p">
        <label>{spec.label || spec.name}</label>
        <input
          type="number"
          value={v === undefined || v === null ? '' : String(v)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />
      </div>
    );
  }
  if (spec.type === 'text' || spec.type === 'json') {
    return (
      <div className="wfn-p">
        <label>{spec.label || spec.name}</label>
        <textarea
          rows={2}
          value={typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v)}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }
  const asText = v === undefined || v === null
    ? ''
    : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return (
    <div className="wfn-p">
      <label>{spec.label || spec.name}</label>
      <input
        value={asText}
        placeholder={spec.placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/* ── 自定义节点：标题 + 端口 + 参数全在体内（ComfyUI 样式）───── */
function WFNode({ data, selected }: NodeProps) {
  const d = data as unknown as { def: NodeDefLite; params: Record<string, unknown>; onParam: (k: string, v: unknown) => void };
  const def = d.def;
  if (!def) return <div className="wfn">未知节点</div>;
  return (
    <div className={'wfn' + (selected ? ' sel' : '')}>
      <div className="wfn-head">
        <span>{def.label}</span>
        <span className="wfn-cat">{def.category}</span>
      </div>
      <div className="wfn-body">
        {def.inputs.map((p) => (
          <div className="wfn-port in" key={p.name}>
            <Handle type="target" id={p.name} position={Position.Left} className="dot" />
            <span>{p.label || p.name}</span>
          </div>
        ))}
        {def.outputs.map((p) => (
          <div className="wfn-port out" key={p.name}>
            <span>{p.label || p.name}</span>
            <Handle type="source" id={p.name} position={Position.Right} className="dot" />
          </div>
        ))}
        {def.params.length > 0 && (
          <div className="wfn-params">
            {def.params.map((pm) => (
              <ParamField
                key={pm.name}
                spec={pm}
                value={d.params ? d.params[pm.name] : undefined}
                onChange={(v) => d.onParam(pm.name, v)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const nodeTypes = { wf: WFNode };

/* ── 主组件 ─────────────────────────────────────────────── */
export default function WorkflowView({ chapters, currentChapterId }: {
  chapters: Chapter[]; characters: Char[]; currentChapterId: string;
}) {
  const [defs, setDefs] = useState<Record<string, NodeDefLite>>(FALLBACK_DEFS);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [wfId, setWfId] = useState<string>('');
  const [name, setName] = useState('未命名工作流');
  const [list, setList] = useState<{ id: string; name: string }[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState('');
  const [sel, setSel] = useState<string | null>(null);

  // 节点定义以服务端为准
  useEffect(() => {
    if (!api.nodes) return;
    api.nodes().then((rows) => {
      const rec: Record<string, NodeDefLite> = {};
      for (const r of rows as NodeDefLite[]) rec[r.type] = r;
      if (Object.keys(rec).length) setDefs(rec);
    }).catch(() => {});
  }, []);

  const push = useCallback((line: string) => {
    setLog((prev) => [...prev.slice(-120), line]);
  }, []);

  /* 建节点：data 里带 def 与参数写回函数 */
  const makeNode = useCallback((type: string, x: number, y: number): Node => {
    const def = defs[type];
    return {
      id: type + '_' + Math.random().toString(36).slice(2, 7),
      type: 'wf',
      position: { x, y },
      data: {
        type,
        def,
        params: {},
        onParam: () => {},
      },
    };
  }, [defs]);

  /* onParam 需要拿到最新的 setNodes，单独挂一次 */
  const bindParam = useCallback((nodeId: string, key: string, value: unknown) => {
    setNodes((prev) => prev.map((n) => {
      if (n.id !== nodeId) return n;
      const params = { ...(n.data as any).params, [key]: value };
      return { ...n, data: { ...n.data, params } };
    }));
  }, [setNodes]);

  const rendered = useMemo(() => nodes.map((n) => ({
    ...n,
    data: { ...n.data, onParam: (k: string, v: unknown) => bindParam(n.id, k, v) },
  })), [nodes, bindParam]);

  /* 连线：端口名进 edge */
  const onConnect = useCallback((c: Connection) => {
    setEdges((eds) => addEdge({ ...c, animated: false }, eds));
  }, [setEdges]);

  /* 导出为引擎认识的工作流 JSON：端口来自边的 handle */
  const toGraph = useCallback(() => ({
    schemaVersion: '1.0',
    id: wfId || 'wf_' + Date.now().toString(36),
    name,
    nodes: nodes.map((n) => ({
      id: n.id,
      type: (n.data as any).type,
      version: '1',
      params: (n.data as any).params || {},
    })),
    edges: edges.map((e) => ({
      from: { node: e.source, port: e.sourceHandle || 'text' },
      to: { node: e.target, port: e.targetHandle || 'text' },
    })),
  }), [nodes, edges, name, wfId]);

  /* 载入：从 JSON 还原画布 */
  const fromGraph = useCallback((g: any) => {
    const ns: Node[] = (g.nodes || []).map((n: any, i: number) => {
      const def = defs[n.type];
      return {
        id: n.id,
        type: 'wf',
        position: n.position && typeof n.position.x === 'number'
          ? { x: n.position.x, y: n.position.y }
          : { x: 60 + (i % 3) * 300, y: 60 + Math.floor(i / 3) * 300 },
        data: { type: n.type, def, params: n.params || {}, onParam: () => {} },
      };
    });
    const es: Edge[] = (g.edges || []).map((e: any, i: number) => ({
      id: 'e' + i,
      source: e.from.node,
      sourceHandle: e.from.port,
      target: e.to.node,
      targetHandle: e.to.port,
    }));
    setNodes(ns);
    setEdges(es);
  }, [defs, setNodes, setEdges]);

  /* 工作流列表 */
  const reloadList = useCallback(() => {
    api.workflows?.().then((rows) => setList(rows)).catch(() => setList([]));
  }, []);
  useEffect(() => { reloadList(); }, [reloadList]);

  const save = useCallback(async () => {
    if (!api.saveWorkflow) return;
    try {
      const r = await api.saveWorkflow({ id: wfId || undefined, name, graph: toGraph() });
      setWfId(r.id);
      setToast('已保存');
      reloadList();
      window.setTimeout(() => setToast(''), 1600);
    } catch (e) {
      setToast('保存失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }, [api, wfId, name, toGraph, reloadList]);

  const load = useCallback(async (id: string) => {
    if (!api.loadWorkflow) return;
    try {
      const r = await api.loadWorkflow(id);
      setWfId(r.id);
      setName(r.name);
      fromGraph(JSON.parse(r.graph_json));
      setToast('已载入');
      window.setTimeout(() => setToast(''), 1400);
    } catch (e) {
      setToast('载入失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }, [fromGraph]);

  /* 运行：交给服务端，前端只收事件 */
  const run = useCallback(async () => {
    if (!api.runWorkflow) { push('服务端运行不可用'); return; }
    setRunning(true);
    setLog([]);
    try {
      const r = await api.runWorkflow(toGraph(), currentChapterId, (e) => {
        if (e.type === 'node') {
          const kind = String(e.kind || '');
          const ms = typeof e.ms === 'number' ? '  ' + e.ms + 'ms' : '';
          const tag = kind === 'cached' ? '⟲ 缓存' : kind === 'error' ? '✕' : kind === 'done' ? '✓' : '·';
          push(tag + ' ' + String(e.nodeId || '') + ms + (e.message ? '  ' + e.message : ''));
        }
      });
      push('—— 完成 · ' + r.ms + 'ms · ' + r.order.length + ' 节点 ——');
    } catch (e) {
      push('失败: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setRunning(false);
    }
  }, [api, toGraph, currentChapterId, push]);

  const palette = useMemo(() => {
    const byCat: Record<string, NodeDefLite[]> = {};
    for (const d of Object.values(defs)) {
      (byCat[d.category] ||= []).push(d);
    }
    return byCat;
  }, [defs]);

  return (
    <div className="wf">
      <div className="wf-canvas">
        <ReactFlow
          nodes={rendered}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={(_e, n) => setSel(n.id)}
          onPaneClick={() => setSel(null)}
          fitView
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>

      <aside className="wf-side">
        <div className="sec">工作流</div>
        <div className="row">
          <input className="wfname" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" onClick={save} disabled={!api.saveWorkflow}>保存</button>
        </div>
        <select className="wfsel" value={wfId} onChange={(e) => e.target.value && load(e.target.value)}>
          <option value="">— 载入已有 —</option>
          {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>

        <div className="sec">运行</div>
        <div className="row">
          <button className="btn on" onClick={run} disabled={running || !nodes.length}>
            {running ? '运行中…' : '运行'}
          </button>
          <span className="hint">{nodes.length} 节点 / {edges.length} 连线</span>
        </div>
        {toast && <div className="hint">{toast}</div>}
        <div className="wflog">
          {log.length ? log.map((l, i) => <div key={i}>{l}</div>) : <div className="hint">运行后显示事件</div>}
        </div>

        <div className="sec">节点</div>
        {Object.entries(palette).map(([cat, ds]) => (
          <div key={cat}>
            <div className="hint" style={{ margin: '6px 0 3px' }}>{cat}</div>
            <div className="palette">
              {ds.map((d) => (
                <button
                  key={d.type}
                  className="pal"
                  title={d.description}
                  onClick={() => {
                    const n = makeNode(d.type, 80 + Math.random() * 120, 80 + Math.random() * 120);
                    setNodes((prev) => [...prev, n]);
                  }}
                >{d.label}</button>
              ))}
            </div>
          </div>
        ))}
      </aside>
    </div>
  );
}
