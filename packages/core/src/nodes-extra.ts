import type { NodeDef, Graph, Character } from './types.ts';
import { evalCondition } from './expr.ts';
import { check, DEFAULT_CONFIG } from './rules.ts';

/** 模型的内容拒绝话术：出现在开头就当作没写，不当正文 */
const REFUSAL_PATTERNS = [
  '对不起', '抱歉', '很遗憾', '我无法', '我不能', '我不能帮', '无法创作', '无法提供',
  '无法生成', '不便', '作为AI', '作为 AI', 'I cannot', "I can't", "I'm sorry", 'I am unable',
];
export function isRefusal(text: string): boolean {
  const head = text.trim().slice(0, 40);
  return REFUSAL_PATTERNS.some((p) => head.includes(p));
}

function num(v: unknown, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function countHan(s: string): number {
  const m = s.match(new RegExp('[\\u4e00-\\u9fa5]', 'g'));
  return m ? m.length : 0;
}

// ── 严格检查：带评分与 pass，供 retry 的 stopWhen 用 ──────────────
export const checkStrict: NodeDef = {
  type: 'checkStrict',
  version: '1',
  label: '严格检查',
  category: 'check',
  description: '跑规则并给出评分与是否通过，供重试判断',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [
    { name: 'problems', type: 'problems' },
    { name: 'score', type: 'any' },
    { name: 'pass', type: 'any' },
    { name: 'refused', type: 'any' },
    { name: 'text', type: 'text' },
  ],
  params: [
    { name: 'maxErrors', type: 'number', label: '允许的最大错误数', default: 0 },
    { name: 'maxSingleRate', type: 'number', label: '单句段占比上限', default: 0.1 },
    // 默认不限：段落该多长是每本书的事，不该由节点默认值替作者决定
    { name: 'minWords', type: 'number', label: '最少字数（0=不限）', default: 0 },
    { name: 'maxWords', type: 'number', label: '最多字数（0=不限）', default: 0 },
  ],
  async run(ctx, params, inputs) {
    const text = String(inputs.text ?? '');
    // 书的规则优先：引擎只提供机制，词表与阈值来自 ctx.rules
    const bookRules = (ctx && ctx.rules) || {};
    const cfg = {
      ...DEFAULT_CONFIG,
      ...bookRules,
      maxSingleRate: num(params.maxSingleRate, bookRules.maxSingleRate ?? 0.1),
    };
    const problems = check(text, cfg);
    const errors = problems.filter(p => p.severity === 'error').length;
    const warns = problems.filter(p => p.severity === 'warn').length;
    const words = countHan(text);

    // 模型拒绝生成时也会返回一段"正常"文字（对不起，我无法……），
    // 它不是正文，绝对不能写进书里。判据放在最前面，优先级高于任何评分。
    const refused = isRefusal(text);
    if (refused) return { problems, score: 0, pass: false, refused: true, text };

    // 空稿必须垫底：否则「什么都没写」= 100 - 40(太短) = 60 分，
    // 会赢过「写太长」的稿子（100 - 40(超长) - warns×3），retry 就会挑中空文本。
    if (words === 0) return { problems, score: 0, pass: false, refused: false, text };

    const errOk = errors <= num(params.maxErrors, 0);
    const minW = num(params.minWords, 0);
    const maxW = num(params.maxWords, 0);
    const minOk = minW <= 0 || words >= minW;
    const maxOk = maxW <= 0 || words <= maxW;
    const pass = errOk && minOk && maxOk;

    // 评分：错误扣 30，警告扣 3，超短/超长扣 40
    let score = 100 - errors * 30 - warns * 3;
    if (!minOk) score -= 40;
    if (!maxOk) score -= 40;
    score = Math.max(0, Math.min(100, score));

    return { problems, score, pass, refused: false, text };
  },
};

// ── 追加一段：增量写入正文，可选勾掉章纲 ────────────────────────
export const appendParagraph: NodeDef = {
  sideEffect: true,
  type: 'appendParagraph',
  version: '1',
  label: '追加一段',
  category: 'output',
  description: '把一段文字追加到章节末尾（不整章覆盖）',
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'ok', type: 'any' }, { name: 'totalWords', type: 'any' }, { name: 'text', type: 'text' }],
  params: [
    { name: 'chapterId', type: 'string', label: '章节 id（留空=当前章）' },
    { name: 'separator', type: 'string', label: '分隔符', default: '' },
    { name: 'markPlanDone', type: 'boolean', label: '同时勾掉一段章纲', default: true },
    { name: 'planIndex', type: 'number', label: '勾第几段（留空=自动取下一个未完成的）' },
  ],
  async run(ctx, params, inputs) {
    const text = String(inputs.text ?? '').trim();
    const chapterId = String(params.chapterId || ctx.currentChapterId);
    if (!text) throw new Error('没有内容可追加');
    if (!ctx.data.appendParagraph) {
      // 退化：用 writeChapter 的 append 模式
      await ctx.data.writeChapter(chapterId, text, 'append');
      return { ok: true, totalWords: countHan(text), text };
    }
    const r = await ctx.data.appendParagraph(chapterId, text, String(params.separator ?? String.fromCharCode(10, 10)));
    if (params.markPlanDone !== false && ctx.data.markPlanDone) {
      const idx = params.planIndex === undefined || params.planIndex === ''
        ? num(ctx.vars['i'], 0)
        : num(params.planIndex, 0);
      try { await ctx.data.markPlanDone(chapterId, idx); } catch { /* 标记失败不影响写入 */ }
    }
    return { ok: true, totalWords: r.totalWords, text };
  },
};

// ── forEach：按数组循环，对每个元素执行子图 ────────────────────
export const forEach: NodeDef = {
  // 内含子图，子图里可能有写操作；自身永不缓存，子图内的纯节点仍各自命中
  sideEffect: true,
  type: 'forEach',
  version: '1',
  label: '循环',
  category: 'control',
  description: '对数组每一项执行一次子图，子图里可用 {{itemVar}} / {{indexVar}}',
  inputs: [
    { name: 'items', type: 'any', optional: true },
    { name: 'prev', type: 'text', optional: true },
    { name: 'characters', type: 'text', optional: true },
    { name: 'style', type: 'text', optional: true },
  ],
  outputs: [{ name: 'results', type: 'any' }, { name: 'count', type: 'any' }],
  params: [
    { name: 'itemVar', type: 'string', label: '元素变量名', default: 'item' },
    { name: 'indexVar', type: 'string', label: '下标变量名', default: 'i' },
    { name: 'maxIterations', type: 'number', label: '最大循环次数', default: 20 },
    { name: 'body', type: 'graph', label: '循环体（子图）' },
  ],
  async run(ctx, params, inputs) {
    if (!ctx.runGraph) throw new Error('引擎未注入子图执行入口');
    // items 优先取端口，其次取 ctx.vars（支持嵌套循环从父循环继承）
    const rawItems = inputs.items ?? ctx.vars.items;
    if (rawItems === undefined || rawItems === null) {
      throw new Error('循环的 items 为空，请接上数组来源（如「读段落清单」的 plan 输出）');
    }
    if (!Array.isArray(rawItems)) {
      throw new Error('循环的 items 必须是数组，实际是 ' + typeof rawItems);
    }
    const items = rawItems as unknown[];
    const max = num(params.maxIterations, 20);
    const itemVar = String(params.itemVar || 'item');
    const indexVar = String(params.indexVar || 'i');
    const body = (params.body || null) as Graph | null;
    if (!body) throw new Error('循环缺少 body 子图');

    const results: unknown[] = [];
    const limit = Math.min(items.length, max);
    for (let i = 0; i < limit; i++) {
      const scope: Record<string, unknown> = {
        [itemVar]: items[i],
        [indexVar]: i,
        prev: inputs.prev,
        characters: inputs.characters,
        style: inputs.style,
      };
      const out = await ctx.runGraph(body, scope);
      results.push(out);
    }
    return { results, count: results.length };
  },
};

// ── retry：重复执行子图直到 stopWhen 为真 ──────────────────────
export const retry: NodeDef = {
  sideEffect: true,
  type: 'retry',
  version: '1',
  label: '重试',
  category: 'control',
  description: '执行子图，直到条件满足或达到最大次数',
  inputs: [{ name: 'prompt', type: 'text', optional: true }, { name: 'seed', type: 'any', optional: true }],
  outputs: [
    { name: 'result', type: 'any' },
    { name: 'text', type: 'text' },
    { name: 'attempts', type: 'any' },
    { name: 'pass', type: 'any' },
  ],
  params: [
    { name: 'maxAttempts', type: 'number', label: '最多尝试次数', default: 3 },
    { name: 'stopWhen', type: 'string', label: '停止条件（如 pass / problems.length === 0）', default: 'pass' },
    { name: 'body', type: 'graph', label: '重试体（子图）' },
  ],
  async run(ctx, params, inputs) {
    if (!ctx.runGraph) throw new Error('引擎未注入子图执行入口');
    const body = (params.body || null) as Graph | null;
    if (!body) throw new Error('重试缺少 body 子图');
    const max = Math.max(1, num(params.maxAttempts, 3));
    const stopWhen = String(params.stopWhen || 'pass');

    const merge = (outs: Record<string, Record<string, unknown>>) => {
      const flat: Record<string, unknown> = {};
      for (const out of Object.values(outs)) Object.assign(flat, out);
      return flat;
    };

    let attempts = 0;
    let passed = false;
    // 记录最好的一次（score 最高），跑满仍不过时返回它而不是最后一次
    let best: { outs: Record<string, Record<string, unknown>>; flat: Record<string, unknown>; score: number } | null = null;

    for (let i = 0; i < max; i++) {
      attempts++;
      // 每轮降温，让重写不一样
      const scope: Record<string, unknown> = {
        prompt: inputs.prompt,
        attempt: i,
        temperature: Math.max(0.3, 0.9 - i * 0.15),
      };
      const outs = await ctx.runGraph(body, scope);
      const flat = merge(outs);
      const bodyText = String(flat.text ?? '').trim();
      // 空稿和拒绝稿都给 -1，永远比不过任何有正文的尝试
      const score = bodyText && !flat.refused ? Number(flat.score ?? 0) : -1;

      if (!best || score > best.score) best = { outs, flat, score };

      // 拒绝稿一律不认，哪怕下游节点误判成 pass
      if (!flat.refused && evalCondition(stopWhen, flat)) {
        passed = true;
        best = { outs, flat, score };
        break;
      }
    }

    const flat = best ? best.flat : {};
    const text = String(flat.text ?? '');
    return { result: flat, text, attempts, pass: passed };
  },
};

/** 写记忆：让工作流也能往 memory/ 里留结论，对话下次就能读到 */
export const writeMemory: NodeDef = {
  sideEffect: true,
  type: 'writeMemory', version: '1', label: '写记忆', category: 'output',
  description: '把一段结论写进本书 memory/，工作流与对话共用这份上下文',
  params: [
    { name: 'file', type: 'string', label: '文件名', default: 'notes.md' },
    { name: 'mode', type: 'select', label: '方式', default: 'append', options: ['append', 'overwrite'] },
  ],
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'written', type: 'text' }],
  async run(ctx, params, inputs) {
    const t = String(inputs.text ?? '').trim();
    if (!t) return { written: '' };
    if (!ctx.data.writeMemory) throw new Error('当前宿主不支持写记忆');
    const file = String(params.file || 'notes.md').replace(/[\\/]/g, '');
    await ctx.data.writeMemory(file, t, (params.mode as 'append' | 'overwrite') || 'append');
    return { written: t };
  },
};
