import { describe, it, expect } from 'vitest';
import {
  validateWorkflow, toGraph, serializeWorkflow, parseWorkflow,
  emptyWorkflow, WORKFLOW_SCHEMA_VERSION,
} from '../src/workflow.ts';
import { coreNodes } from '../src/nodes.ts';
import type { WorkflowJSON } from '../src/workflow.ts';

function good(): WorkflowJSON {
  return {
    schemaVersion: '1.0',
    id: 'wf_test',
    name: '测试',
    nodes: [
      { id: 'a', type: 'readChapter', version: '1', params: {} },
      { id: 'b', type: 'template', version: '1', params: { template: '{{chapter}}' } },
      { id: 'c', type: 'llm', version: '1', params: {} },
      { id: 'd', type: 'display', version: '1', params: {} },
    ],
    edges: [
      { from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'chapter' } },
      { from: { node: 'b', port: 'text' }, to: { node: 'c', port: 'prompt' } },
      { from: { node: 'c', port: 'text' }, to: { node: 'd', port: 'text' } },
    ],
  };
}

describe('工作流协议', () => {
  it('合法工作流通过', () => {
    const r = validateWorkflow(good());
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('带 registry 时校验节点与端口', () => {
    const r = validateWorkflow(good(), coreNodes);
    expect(r.ok).toBe(true);
  });

  it('缺 schemaVersion 拒绝', () => {
    const wf = good() as any;
    delete wf.schemaVersion;
    expect(validateWorkflow(wf).ok).toBe(false);
  });

  it('主版本不兼容拒绝', () => {
    const wf = good();
    wf.schemaVersion = '2.0';
    const r = validateWorkflow(wf);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('不兼容');
  });

  it('重复节点 id 拒绝', () => {
    const wf = good();
    wf.nodes[1].id = 'a';
    const r = validateWorkflow(wf);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('重复');
  });

  it('连线指向不存在节点拒绝', () => {
    const wf = good();
    wf.edges[0].to.node = 'zzz';
    const r = validateWorkflow(wf);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('不存在');
  });

  it('端口类型不匹配拒绝', () => {
    const wf = good();
    // template.text (text) 接到 llm.prompt (text) 是合法的；改成接到 ruleCheck.stats 之外的不合法端口
    wf.edges[1] = { from: { node: 'b', port: 'text' }, to: { node: 'c', port: 'notexist' } };
    const r = validateWorkflow(wf, coreNodes);
    expect(r.ok).toBe(false);
  });

  it('有环拒绝', () => {
    const wf = good();
    wf.edges.push({ from: { node: 'd', port: 'text' }, to: { node: 'b', port: 'prev' } });
    const r = validateWorkflow(wf);
    expect(r.ok).toBe(false);
  });

  it('序列化再解析等价', () => {
    const wf = good();
    const text = serializeWorkflow(wf);
    const r = parseWorkflow(text, coreNodes);
    expect(r.ok).toBe(true);
    expect(r.workflow).toEqual(wf);
  });

  it('非法 JSON 被拒并给出原因', () => {
    const r = parseWorkflow('{ not json }');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('JSON');
  });

  it('toGraph 转换正确', () => {
    const g = toGraph(good());
    expect(g.nodes.length).toBe(4);
    expect(g.edges.length).toBe(3);
    expect(g.edges[0].from).toEqual({ node: 'a', port: 'text' });
  });

  it('emptyWorkflow 自带版本号', () => {
    const wf = emptyWorkflow('新流程');
    expect(wf.schemaVersion).toBe(WORKFLOW_SCHEMA_VERSION);
    expect(wf.nodes).toEqual([]);
  });
});