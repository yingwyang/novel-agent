import type { Graph, NodeDef, NodeRegistry } from './types.ts';

export interface CanvasNode {
  id: string;
  position: { x: number; y: number };
  data: { label: string; [k: string]: unknown };
}
export interface CanvasEdge { id: string; source: string; target: string; }

export interface LabelMap {
  labelToType: Record<string, string>;
  typeToLabel: Record<string, string>;
}

function portsOf(registry: NodeRegistry, type: string): { in: string[]; out: string[] } {
  const def = registry[type];
  if (!def) return { in: [], out: [] };
  return { in: def.inputs.map(p => p.name), out: def.outputs.map(p => p.name) };
}

/** 画布节点/连线 → 可存储的 Graph（子图） */
export function canvasToGraph(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  map: LabelMap,
  registry: NodeRegistry
): Graph {
  const gNodes = nodes.map(n => ({
    id: n.id,
    type: map.labelToType[n.data.label] || 'display',
    params: (() => {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(n.data)) {
        if (k !== 'label' && v !== '' && v !== undefined) o[k] = v;
      }
      return o;
    })(),
  }));

  const gEdges = edges.map(e => {
    const src = nodes.find(n => n.id === e.source);
    const dst = nodes.find(n => n.id === e.target);
    const srcType = src ? (map.labelToType[src.data.label] || 'display') : 'display';
    const dstType = dst ? (map.labelToType[dst.data.label] || 'display') : 'display';
    const so = portsOf(registry, srcType).out;
    const di = portsOf(registry, dstType).in;
    const pickIn = di.includes('prompt') ? 'prompt' : di.includes('chapter') ? 'chapter' : (di[0] || 'text');
    const pickOut = so.includes('text') ? 'text' : (so[0] || 'text');
    return { from: { node: e.source, port: pickOut }, to: { node: e.target, port: pickIn } };
  });

  return { nodes: gNodes, edges: gEdges };
}

/** 可存储的 Graph（子图）→ 画布节点/连线 */
export function graphToCanvas(
  graph: Graph | null | undefined,
  map: LabelMap
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  if (!graph) return { nodes: [], edges: [] };
  const nodes: CanvasNode[] = graph.nodes.map((n, i) => ({
    id: n.id,
    position: { x: 80 + (i % 4) * 220, y: 80 + Math.floor(i / 4) * 110 },
    data: { label: map.typeToLabel[n.type] || n.type, ...(n.params || {}) },
  }));
  const edges: CanvasEdge[] = graph.edges.map((e, i) => ({
    id: 'se' + i,
    source: e.from.node,
    target: e.to.node,
  }));
  return { nodes, edges };
}