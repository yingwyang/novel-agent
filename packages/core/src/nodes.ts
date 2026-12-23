import type { NodeDef, NodeRegistry, Character } from './types.ts';
import { check, DEFAULT_CONFIG } from './rules.ts';
import { checkStrict, appendParagraph, forEach, retry, writeMemory } from './nodes-extra.ts';
import { readPlan, readStyle, composeContext, generate } from './nodes-p1.ts';

function renderTemplate(tpl: string, vars: Record<string, unknown>): string {
  return tpl.replace(new RegExp('\\{\\{(\\w+)\\}\\}', 'g'), (_m, k) => {
    const v = vars[k];
    if (v === undefined || v === null) return '';
    if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
    if (typeof v === 'object') return JSON.stringify(v, null, 2);
    return String(v);
  });
}

/**
 * 人物卡进提示词的格式。
 *
 * 原则：喂给模型的是「她能用来写的东西」，不是「数据库里有什么」。
 * 名字单独一行（不要混进括号描述），身份/年龄/状态各自成立——
 * 模型看到「伊莲娜（十四，贵族女）」会把括号当名字的一部分。
 */
function fmtCharacters(cs: Character[]): string {
  return cs.map(c => {
    const head = '【' + c.name + '】' +
      (c.role ? ' ' + c.role : '') +
      (c.age ? '｜' + c.age + ' 岁' : '');
    const lines: string[] = [head];
    const meta: string[] = [];
    if (c.level) meta.push('Lv' + c.level);
    if (c.talent) meta.push('天赋：' + c.talent);
    if (meta.length) lines.push('  ' + meta.join('｜'));
    if (c.state) lines.push('  状态：' + c.state);
    // 技能按等级降序取前 6 个：加尔（父）有 11 个，全列出来会吃掉半个提示词
    const all = (c.skills || []).slice().sort((a, b) => b.level - a.level);
    const top = all.slice(0, 6);
    if (top.length) {
      lines.push('  技能：' + top.map(s => s.name + 'Lv' + s.level).join(' ') + (all.length > top.length ? ' 等 ' + all.length + ' 项' : ''));
    }
    if (c.note) lines.push('  备注：' + c.note);
    return lines.join(String.fromCharCode(10));
  }).join(String.fromCharCode(10, 10));
}

const readChapter: NodeDef = {
  type: 'readChapter', version: '1', label: '读章节', category: 'source',
  description: '读取一章正文',
  params: [{ name: 'chapterId', type: 'string', label: '章节 id（留空=当前章）' }],
  inputs: [],
  outputs: [{ name: 'text', type: 'text' }, { name: 'title', type: 'text' }],
  async run(ctx, params) {
    const id = (params.chapterId as string) || ctx.currentChapterId;
    const ch = await ctx.data.getChapter(id);
    if (!ch) throw new Error('chapter not found: ' + id);
    return { text: ch.content, title: ch.title };
  }
};

const readPrev: NodeDef = {
  type: 'readPrev', version: '1', label: '读前文', category: 'source',
  description: '读取当前章之前的内容',
  params: [{ name: 'maxChars', type: 'number', label: '最多字符数', default: 3000 }],
  inputs: [],
  outputs: [{ name: 'text', type: 'text' }],
  async run(ctx, params) {
    const max = Number(params.maxChars ?? 3000);
    const t = await ctx.data.getPrevChapters(ctx.currentChapterId, max);
    return { text: t };
  }
};

const readCharacter: NodeDef = {
  type: 'readCharacter', version: '1', label: '读人物', category: 'source',
  description: '读取人物面板',
  params: [{ name: 'selector', type: 'select', label: '范围', default: 'on_stage', options: ['on_stage', 'all'] }],
  inputs: [],
  outputs: [{ name: 'characters', type: 'characters' }, { name: 'text', type: 'text' }],
  async run(ctx, params) {
    const sel = String(params.selector ?? 'on_stage');
    const cs = await ctx.data.getCharacters(sel);
    return { characters: cs, text: fmtCharacters(cs) };
  }
};

const readSkill: NodeDef = {
  type: 'readSkill', version: '1', label: '读技能', category: 'source',
  description: '读取人物会的技能',
  params: [],
  inputs: [{ name: 'characters', type: 'characters', optional: true }],
  outputs: [{ name: 'skills', type: 'skills' }, { name: 'text', type: 'text' }],
  async run(ctx, _params, inputs) {
    const cs = (inputs.characters as Character[]) || [];
    const sk = await ctx.data.getSkillsFor(cs);
    return { skills: sk, text: sk.map(s => s.name + '（' + s.category + '）' + s.note).join('\n') };
  }
};

const readLore: NodeDef = {
  type: 'readLore', version: '1', label: '读设定', category: 'source',
  description: '读取世界观条目',
  params: [{ name: 'tags', type: 'string', label: '标签（逗号分隔）' }],
  inputs: [],
  outputs: [{ name: 'lore', type: 'lore' }, { name: 'text', type: 'text' }],
  async run(ctx, params) {
    const tags = (params.tags as string[]) || [];
    const ls = await ctx.data.getLore(tags);
    return { lore: ls, text: ls.map(l => l.title + '：' + l.body).join('\n') };
  }
};

const readOutline: NodeDef = {
  type: 'readOutline', version: '1', label: '读大纲', category: 'source',
  description: '读取本章章纲',
  params: [],
  inputs: [],
  outputs: [{ name: 'outline', type: 'outline' }, { name: 'text', type: 'text' }],
  async run(ctx) {
    const o = await ctx.data.getOutline(ctx.currentChapterId);
    if (!o) return { outline: null, text: '' };
    return { outline: o, text: o.title + '\n' + o.body + '\n' + o.plan.join('\n') };
  }
};

const template: NodeDef = {
  type: 'template', version: '1', label: '拼模板', category: 'text',
  description: '用 {{变量}} 把多个输入拼成一段',
  params: [{ name: 'template', type: 'text', label: '模板', default: '{{chapter}}' }],
  inputs: [
    { name: 'chapter', type: 'text', optional: true },
    { name: 'prev', type: 'text', optional: true },
    { name: 'characters', type: 'text', optional: true },
    { name: 'skills', type: 'text', optional: true },
    { name: 'lore', type: 'text', optional: true },
    { name: 'outline', type: 'text', optional: true }
  ],
  outputs: [{ name: 'text', type: 'text' }],
  async run(ctx, params, inputs) {
    const tpl = String(params.template ?? '{{chapter}}');
    // 变量优先级：显式输入 > ctx.vars（供 retry / forEach 注入）
    return { text: renderTemplate(tpl, { ...ctx.vars, ...inputs }) };
  }
};

const llm: NodeDef = {
  timeoutMs: 240000,   // 实测单次 4-119 秒，留一倍余量
  type: 'llm', version: '1', label: 'LLM 调用', category: 'ai',
  description: '调用大模型生成文本',
  params: [
    { name: 'system', type: 'text', label: '系统提示' },
    { name: 'model', type: 'string', label: '模型（留空用设置）' },
    { name: 'temperature', type: 'number', label: '温度', default: 0.9 },
    { name: 'maxTokens', type: 'number', label: '最大 token', default: 900 },
  ],
  inputs: [{ name: 'prompt', type: 'text' }],
  outputs: [{ name: 'text', type: 'text' }],
  async run(ctx, params, inputs) {
    const res = await ctx.llm.complete({
      system: String(params.system ?? ''),
      user: String(inputs.prompt ?? ''),
      model: params.model as string | undefined,
      temperature: params.temperature as number | undefined,
      maxTokens: params.maxTokens as number | undefined
    });
    return { text: res };
  }
};

const ruleCheck: NodeDef = {
  type: 'ruleCheck', version: '1', label: '规则检查', category: 'check',
  description: '跑写作规则（词表与阈值来自当前书的 rules）',
  params: [],
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'problems', type: 'problems' }, { name: 'stats', type: 'stats' }],
  async run(ctx, _params, inputs) {
    const t = String(inputs.text ?? '');
    // 用书自己的规则，不用引擎默认——引擎不认识任何具体书的偏好
    return { problems: check(t, { ...DEFAULT_CONFIG, ...(ctx.rules || {}) }), stats: null };
  }
};

const writeChapter: NodeDef = {
  sideEffect: true,
  type: 'writeChapter', version: '1', label: '写入章节', category: 'output',
  description: '把文本写回章节',
  params: [
    { name: 'chapterId', type: 'string', label: '章节 id（留空=当前章）' },
    { name: 'mode', type: 'select', label: '方式', default: 'append', options: ['append', 'replace'] },
  ],
  inputs: [{ name: 'text', type: 'text' }],
  outputs: [{ name: 'written', type: 'text' }],
  async run(ctx, params, inputs) {
    const mode = (params.mode as 'append' | 'replace') || 'append';
    const id = (params.chapterId as string) || ctx.currentChapterId;
    const t = String(inputs.text ?? '');
    await ctx.data.writeChapter(id, t, mode);
    return { written: t };
  }
};

const display: NodeDef = {
  type: 'display', version: '1', label: '显示结果', category: 'output',
  description: '把结果显示在面板里',
  params: [],
  inputs: [{ name: 'text', type: 'text', optional: true }, { name: 'problems', type: 'problems', optional: true }],
  outputs: [{ name: 'text', type: 'text' }],
  async run(_ctx, _params, inputs) {
    return { text: String(inputs.text ?? ''), problems: inputs.problems ?? null };
  }
};

export const coreNodes: NodeRegistry = {
  readChapter, readPrev, readCharacter, readSkill, readLore, readOutline,
  template, llm, ruleCheck, writeChapter, display,
  checkStrict, appendParagraph, forEach, retry, writeMemory,
  readPlan, readStyle, composeContext, generate,
};

export { renderTemplate, fmtCharacters };