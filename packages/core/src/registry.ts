import type { NodeDef, NodeRegistry } from './types.ts';

/** 节点注册表：内置节点与第三方节点统一注册，类型冲突时报错 */
export class Registry {
  private map = new Map<string, NodeDef>();

  register(defs: NodeDef | NodeDef[], opts: { override?: boolean } = {}): void {
    const list = Array.isArray(defs) ? defs : [defs];
    for (const def of list) {
      if (!def.type) throw new Error('节点缺少 type');
      if (!def.version) throw new Error('节点 ' + def.type + ' 缺少 version');
      if (this.map.has(def.type) && !opts.override) {
        throw new Error('节点类型冲突：' + def.type + ' 已被注册');
      }
      this.map.set(def.type, def);
    }
  }

  get(type: string): NodeDef | undefined { return this.map.get(type); }
  has(type: string): boolean { return this.map.has(type); }
  list(): NodeDef[] { return [...this.map.values()]; }
  byCategory(cat: NodeDef['category']): NodeDef[] { return this.list().filter(n => n.category === cat); }
  get size(): number { return this.map.size; }

  /** 转成 engine 需要的 Record 形式 */
  toRecord(): NodeRegistry {
    const out: NodeRegistry = {};
    for (const [k, v] of this.map) out[k] = v;
    return out;
  }
}