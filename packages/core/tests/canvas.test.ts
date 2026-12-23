import { describe, it, expect } from 'vitest';
import { canvasToGraph, graphToCanvas } from '../src/canvas.ts';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

const labelToType: Record<string, string> = {
  '读章节': 'readChapter', '拼模板': 'template', '生成': 'generate', '严格检查': 'checkStrict', '追加一段': 'appendParagraph',
};
const typeToLabel = Object.fromEntries(Object.entries(labelToType).map(([k, v]) => [v, k]));
const map = { labelToType, typeToLabel };

describe('子图序列化', () => {
  it('canvasToGraph 正确映射类型与参数', () => {
    const g = canvasToGraph(
      [
        { id: 'a', position: { x: 0, y: 0 }, data: { label: '拼模板', template: '{{item}}' } },
        { id: 'b', position: { x: 1, y: 1 }, data: { label: '追加一段', markPlanDone: true } },
      ],
      [{ id: 'e1', source: 'a', target: 'b' }],
      map, REC
    );
    expect(g.nodes[0].type).toBe('template');
    expect((g.nodes[0].params as any).template).toBe('{{item}}');
    expect(g.nodes[1].type).toBe('appendParagraph');
    expect((g.nodes[1].params as any).markPlanDone).toBe(true);
    expect(g.edges[0]).toEqual({ from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'text' } });
  });

  it('端口按 registry 选择：generate 的入端口是 prompt', () => {
    const g = canvasToGraph(
      [
        { id: 'a', position: { x: 0, y: 0 }, data: { label: '拼模板' } },
        { id: 'b', position: { x: 1, y: 1 }, data: { label: '生成' } },
      ],
      [{ id: 'e1', source: 'a', target: 'b' }],
      map, REC
    );
    expect(g.edges[0].to.port).toBe('prompt');
  });

  it('graphToCanvas 还原节点与标签', () => {
    const g = {
      nodes: [
        { id: 'x', type: 'generate', params: { temperature: 0.9 } },
        { id: 'y', type: 'checkStrict', params: {} },
      ],
      edges: [{ from: { node: 'x', port: 'text' }, to: { node: 'y', port: 'text' } }],
    };
    const c = graphToCanvas(g, map);
    expect(c.nodes.length).toBe(2);
    expect(c.nodes[0].data.label).toBe('生成');
    expect(c.nodes[0].data.temperature).toBe(0.9);
    expect(c.edges[0]).toEqual({ id: 'se0', source: 'x', target: 'y' });
  });

  it('往返一致：canvas → graph → canvas', () => {
    const nodes = [
      { id: 'a', position: { x: 10, y: 20 }, data: { label: '生成', temperature: 0.7 } },
      { id: 'b', position: { x: 30, y: 40 }, data: { label: '严格检查', minWords: 100 } },
    ];
    const edges = [{ id: 'e1', source: 'a', target: 'b' }];
    const g = canvasToGraph(nodes, edges, map, REC);
    const back = graphToCanvas(g, map);
    expect(back.nodes.map(n => n.data.label)).toEqual(['生成', '严格检查']);
    expect(back.nodes[0].data.temperature).toBe(0.7);
    expect(back.edges[0].source).toBe('a');
    expect(back.edges[0].target).toBe('b');
  });

  it('空子图返回空结构', () => {
    expect(graphToCanvas(null, map)).toEqual({ nodes: [], edges: [] });
  });
});