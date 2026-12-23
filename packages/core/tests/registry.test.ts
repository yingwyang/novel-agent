import { describe, it, expect } from 'vitest';
import { Registry } from '../src/registry.ts';
import { coreNodes } from '../src/nodes.ts';
import type { NodeDef } from '../src/types.ts';

function fakeDef(type: string): NodeDef {
  return {
    type, version: '1', label: type, category: 'text',
    inputs: [], outputs: [{ name: 'text', type: 'text' }], params: [],
    async run() { return { text: type }; },
  };
}

describe('节点注册表', () => {
  it('注册内置节点', () => {
    const r = new Registry();
    r.register(Object.values(coreNodes));
    expect(r.size).toBe(20);
    expect(r.has('llm')).toBe(true);
    expect(r.get('llm')?.version).toBe('1');
  });

  it('按分类过滤', () => {
    const r = new Registry();
    r.register(Object.values(coreNodes));
    expect(r.byCategory('source').length).toBe(8);
    expect(r.byCategory('ai').length).toBe(2);
  });

  it('类型冲突抛错', () => {
    const r = new Registry();
    r.register(fakeDef('demo'));
    expect(() => r.register(fakeDef('demo'))).toThrow(/冲突/);
  });

  it('override 可覆盖', () => {
    const r = new Registry();
    r.register(fakeDef('demo'));
    expect(() => r.register(fakeDef('demo'), { override: true })).not.toThrow();
  });

  it('缺 version 抛错', () => {
    const r = new Registry();
    const bad = fakeDef('x');
    (bad as any).version = '';
    expect(() => r.register(bad)).toThrow(/version/);
  });

  it('toRecord 能直接喂给 engine', () => {
    const r = new Registry();
    r.register(Object.values(coreNodes));
    const rec = r.toRecord();
    expect(rec['readChapter']).toBeDefined();
    expect(Object.keys(rec).length).toBe(20);
  });

  it('第三方节点能与内置共存', () => {
    const r = new Registry();
    r.register(Object.values(coreNodes));
    r.register(fakeDef('novel-node-demo'));
    expect(r.size).toBe(21);   // 20 内置 + 1 第三方
  });

  it('每个内置节点都有 params 数组', () => {
    for (const n of Object.values(coreNodes)) {
      expect(Array.isArray(n.params)).toBe(true);
      expect(n.version).toBeTruthy();
    }
  });
});