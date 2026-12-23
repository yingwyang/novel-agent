import type { NodeDef, Character } from './types.ts';
import { normalizePlan } from './types.ts';

function num(v: unknown, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

/** 粗略 token 估算：中文 1 字 ≈ 1 token，英文 4 字符 ≈ 1 token */
function estimateTokens(s: string): number {
  const han = (s.match(new RegExp('[\\u4e00-\\u9fa5]', 'g')) || []).length;
  const rest = s.length - han;
  return han + Math.ceil(rest / 4);
}

// ── 读段落清单 ─────────────────────────────────────────────
export const readPlan: NodeDef = {
  type: 'readPlan',
  version: '1',
  label: '读段落清单',
  category: 'source',
  description: '读取本章章纲的段落清单，作为循环的输入',
  inputs: [],
  outputs: [{ name: 'plan', type: 'any' }, { name: 'count', type: 'any' }, { name: 'text', type: 'text' }],
  params: [
    { name: 'chapterId', type: 'string', label: '章节 id（留空=当前章）' },
    { name: 'onlyUndone', type: 'boolean', label: '只取未完成的段', default: true },
  ],
  async run(ctx, params) {
    const id = String(params.chapterId || ctx.currentChapterId);
    const outline = await ctx.data.getOutline(id);
    const items = normalizePlan(outline?.plan);
    if (items.length === 0) return { plan: [], count: 0, text: '' };
    const filtered = params.onlyUndone !== false ? items.filter(p => !p.done) : items;
    const plan = filtered.map(p => p.summary);
    return {
      plan,
      count: plan.length,
      text: plan.map((s, i) => (i + 1) + '. ' + s).join(String.fromCharCode(10)),
    };
  },
};

// ── 读写作风格 ─────────────────────────────────────────────
export const readStyle: NodeDef = {
  type: 'readStyle',
  version: '1',
  label: '读写作规则',
  category: 'source',
  description: '读取写作规则或样本段落，作为风格指令',
  inputs: [],
  outputs: [{ name: 'text', type: 'text' }],
  params: [
    { name: 'source', type: 'select', label: '来源', default: 'rules', options: ['rules', 'custom'] },
    { name: 'maxChars', type: 'number', label: '最多字符数', default: 1500 },
    { name: 'custom', type: 'text', label: '自定义风格（source=custom 时用）' },
  ],
  async run(ctx, params) {
    const max = num(params.maxChars, 1500);
    const source = String(params.source || 'rules');
    if (source === 'custom') return { text: String(params.custom ?? '').slice(0, max) };
    // rules 来源：优先用 DataSource 提供的术语/规则，退化到内置
    const terms = await ctx.data.getGlossary();
    if (terms.length) {
      return { text: terms.map(t => t.term + '：' + t.definition).join(String.fromCharCode(10)).slice(0, max) };
    }
    const builtin = [
      '每段 3-6 句，禁止单句成段。',
      '禁用指代词：这个/那个/它/里面/那儿/后来/刚才。',
      '对话包在叙述里，不单独成行。',
      '器官直写全名，不用代称。',
      '第一人称「我」，直白、具体、有画面，不写心理总结。',
    ].join(String.fromCharCode(10));
    return { text: builtin.slice(0, max) };
  },
};

// ── 组装上下文（带 token 预算） ────────────────────────────
export const composeContext: NodeDef = {
  type: 'composeContext',
  version: '1',
  label: '组装上下文',
  category: 'text',
  description: '把人物/风格/前文/本段要求拼成提示词，超预算按优先级裁剪',
  inputs: [
    { name: 'prev', type: 'text', optional: true },
    { name: 'characters', type: 'text', optional: true },
    { name: 'lore', type: 'text', optional: true },
    { name: 'style', type: 'text', optional: true },
  ],
  outputs: [{ name: 'prompt', type: 'text' }, { name: 'tokens', type: 'any' }],
  params: [
    { name: 'maxTokens', type: 'number', label: 'token 预算', default: 8000 },
    { name: 'order', type: 'select', label: '裁剪优先级（先裁后面的）', default: '人物>风格>前文', options: ['人物>风格>前文', '前文>人物>风格', '风格>人物>前文'] },
    { name: 'sectionFormat', type: 'text', label: '分节模板', default: '【人物】{{characters}}' + String.fromCharCode(10) + '【风格】{{style}}' + String.fromCharCode(10) + '【本段要求】{{item}}' + String.fromCharCode(10) + '【要求】只写这一段，不要提前写下一段' + String.fromCharCode(10) + '【前文】{{prev}}' },
  ],
  async run(ctx, params, inputs) {
    const budget = num(params.maxTokens, 8000);
    const item = String(ctx.vars['item'] ?? ctx.vars['段'] ?? '');
    // 端口优先，其次 ctx.vars（供 forEach / retry 注入）
    const pick = (port: unknown, varName: string) => String(port ?? ctx.vars[varName] ?? '');
    const parts: Record<string, string> = {
      characters: pick(inputs.characters, 'characters'),
      style: pick(inputs.style, 'style'),
      prev: pick(inputs.prev, 'prev'),
      lore: pick(inputs.lore, 'lore'),
      item,
    };

    // 按 order 从低优先级开始裁
    const priority = String(params.order || '人物>风格>前文').split('>');
    const keyOf: Record<string, string> = { '人物': 'characters', '风格': 'style', '前文': 'prev', '设定': 'lore' };
    const cutOrder = priority.map(p => keyOf[p.trim()]).filter(Boolean).reverse();

    const build = () => {
      const tpl = String(params.sectionFormat ?? '');
      return tpl.replace(new RegExp('\\{\\{(\\w+)\\}\\}', 'g'), (_m, k) => (parts[k] ?? ''));
    };

    let prompt = build();
    for (const key of cutOrder) {
      if (estimateTokens(prompt) <= budget) break;
      // 逐步砍半
      let s = parts[key] || '';
      while (s.length > 0 && estimateTokens(build()) > budget) {
        s = s.slice(0, Math.floor(s.length * 0.7));
        parts[key] = s;
      }
      parts[key] = s;
      prompt = build();
    }

    return { prompt, tokens: estimateTokens(prompt) };
  },
};

// ── 生成（支持多候选） ────────────────────────────────────
export const generate: NodeDef = {
  timeoutMs: 240000,
  type: 'generate',
  version: '1',
  label: '生成',
  category: 'ai',
  description: '调用模型生成文本，可一次出多版',
  inputs: [{ name: 'prompt', type: 'text', optional: true }],
  outputs: [{ name: 'text', type: 'text' }, { name: 'candidates', type: 'any' }],
  params: [
    { name: 'system', type: 'text', label: '系统提示', default: '你是中文长篇小说写作助手。写第一人称，直白具体有画面。' },
    { name: 'model', type: 'string', label: '模型（留空用设置）' },
    { name: 'temperature', type: 'number', label: '温度', default: 0.9 },
    { name: 'maxTokens', type: 'number', label: '最大 token', default: 900 },
    { name: 'candidates', type: 'number', label: '候选数（1=只出一版）', default: 1 },
    { name: 'stream', type: 'boolean', label: '流式输出（需宿主支持）', default: true },
  ],
  async run(ctx, params, inputs) {
    const n = Math.max(1, Math.min(5, num(params.candidates, 1)));
    const prompt = String(inputs.prompt ?? ctx.vars.prompt ?? '');
    if (!prompt) throw new Error('提示词为空');
    const req = {
      system: String(params.system ?? ''),
      user: prompt,
      model: params.model ? String(params.model) : undefined,
      temperature: num(params.temperature, 0.9),
      maxTokens: num(params.maxTokens, 900),
    };

    // 流式：只在单候选 + 宿主提供 completeStream + 有 onToken 时启用
    const useStream = params.stream !== false
      && n === 1
      && typeof ctx.llm.completeStream === 'function'
      && typeof ctx.onToken === 'function';

    const results: string[] = [];
    for (let i = 0; i < n; i++) {
      if (useStream) {
        const nodeId = ctx.currentNodeId || 'generate';
        const t = await ctx.llm.completeStream!(req, (delta) => ctx.onToken!(nodeId, delta));
        results.push(t);
      } else {
        results.push(await ctx.llm.complete(req));
      }
    }
    return { text: results[0], candidates: results };
  },
};