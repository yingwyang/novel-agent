/**
 * 节点级缓存：只重算变了的部分。
 *
 * ComfyUI 值钱的地方不是节点图好看，是改一个参数只重跑受影响的下游。
 * 这里给引擎用的最小实现：按「节点 + 输入 + 参数 + 节点版本」算哈希，
 * 命中就跳过执行，直接把上次的输出接回图里。
 */
export interface NodeCache {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  /** 命中次数，供事件流报告 */
  hits?: number;
}

export class MemoryCache implements NodeCache {
  private map = new Map<string, unknown>();
  hits = 0;

  constructor(seed?: Record<string, unknown>) {
    if (seed) for (const [k, v] of Object.entries(seed)) this.map.set(k, v);
  }

  get(key: string): unknown {
    if (this.map.has(key)) { this.hits++; return this.map.get(key); }
    return undefined;
  }

  set(key: string, value: unknown): void {
    this.map.set(key, value);
  }

  /** 导出成可 JSON 化的对象，写进 workflow_runs.cache_json */
  dump(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of this.map) out[k] = v;
    return out;
  }

  get size(): number { return this.map.size; }
}

/** key 排序后再序列化：同一份输入必须得到同一个字符串 */
export function stableStringify(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

/** 短哈希（djb2），只用于缓存键，不做安全用途 */
export function shortHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function cacheKey(nodeId: string, type: string, version: string, inputs: unknown, params: unknown): string {
  return nodeId + ':' + shortHash(type + '|' + version + '|' + stableStringify(inputs) + '|' + stableStringify(params));
}
