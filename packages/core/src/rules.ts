// 规则引擎：纯函数，主进程与渲染进程共用
export type Severity = 'error' | 'warn' | 'info';

export interface Problem { ruleId: string; severity: Severity; from: number; to: number; message: string; }
export interface Para { index: number; start: number; text: string; kind: 'narration' | 'dialogue'; sentences: number; }
export interface Stats { paragraphs: number; narration: number; dialogue: number; singleNarration: number; singleRate: number; maxDialogueRun: number; avgSentences: number; words: number; }

const NUL = String.fromCharCode(0);
const NL = String.fromCharCode(10);

/**
 * 内置词表只是**跨题材成立的最小集**。
 *
 * 任何「某本书的写法偏好」都不属于这里——比如叙事连接词「后来/从前/刚才」、
 * 某类题材专用的代称黑名单、作者自己的禁用清单。
 * 那些是书的数据，放在 books/NN-书名/rules.json，由 RuleConfig 传进来。
 */
export const DEFAULT_BANNED_PRONOUNS = ['这个', '那个', '这些', '那些', '它', '里面'];
export const DEFAULT_OWNER_PRONOUNS: string[] = [];
/** 题材相关，默认空——需要的人自己在书里配 */
export const DEFAULT_ORGAN_BLACKLIST: string[] = [];

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, m => NUL.repeat(m.length));
}

export function isDialogue(s: string): boolean {
  const rest = s.replace(/「[^」]*」/g, '').replace(/[，。！？、；：""''\s]/g, '');
  return rest.length === 0;
}

export function countSentences(s: string): number {
  const m = s.match(/[。！？!?]/g);
  return m ? m.length : 1;
}

export function splitParagraphs(raw: string): Para[] {
  const text = stripCode(raw);
  const out: Para[] = [];
  const lines = text.split(NL);
  let offset = 0; let buf: string[] = []; let bufStart = 0;
  const flush = () => {
    if (!buf.length) return;
    const paraText = buf.join(NL);
    out.push({ index: out.length, start: bufStart, text: paraText, kind: isDialogue(paraText) ? 'dialogue' : 'narration', sentences: countSentences(paraText) });
    buf = [];
  };
  for (const line of lines) {
    const t = line.trim();
    if (!t) flush();
    else if (t.startsWith('#') || t.startsWith('---')) flush();
    else { if (!buf.length) bufStart = offset; buf.push(line); }
    offset += line.length + 1;
  }
  flush();
  return out;
}

export function computeStats(paras: Para[]): Stats {
  const nar = paras.filter(p => p.kind === 'narration');
  const dia = paras.filter(p => p.kind === 'dialogue');
  const single = nar.filter(p => p.sentences <= 1);
  let maxRun = 0, run = 0;
  for (const p of paras) { if (p.kind === 'dialogue') { run++; if (run > maxRun) maxRun = run; } else run = 0; }
  const total = nar.reduce((a, p) => a + p.sentences, 0);
  const all = paras.map(p => p.text).join('');
  const han = all.match(/\p{Script=Han}/gu);
  return { paragraphs: paras.length, narration: nar.length, dialogue: dia.length, singleNarration: single.length, singleRate: nar.length ? single.length / nar.length : 0, maxDialogueRun: maxRun, avgSentences: nar.length ? total / nar.length : 0, words: han ? han.length : 0 };
}

/**
 * 段落句数的检查模式：
 * - strict   3–6 句（通用写作规范，噪音大）
 * - relaxed  1–8 句（只抓真正过碎或过长的）
 * - rhythm   不管单段，只在连续 N 段都 ≤2 句时提示（推荐，克制）
 */
export type ParagraphMode = 'strict' | 'relaxed' | 'rhythm';

export interface RuleConfig {
  minSentences: number;
  maxSentences: number;
  maxSingleRate: number;
  maxDialogueRun: number;
  paragraphMode?: ParagraphMode;
  /** rhythm 模式下，连续多少段算节奏过碎 */
  rhythmRun?: number;
  /** 关掉的规则 id（如 ['pronoun.owner','dialogue.run']），空/未给表示全开 */
  disabled?: string[];
  /** 以下词表都由「书」提供；不给就用内置最小集 */
  bannedPronouns?: string[];
  ownerPronouns?: string[];
  organBlacklist?: string[];
}

/** 规则清单：前端「检查」面板据此分组与开关，改这里就够 */
export const RULE_CATALOG: { id: string; label: string; group: string; severity: Severity; hint: string }[] = [
  { id: 'pronoun.banned', label: '禁用指代词', group: '用词', severity: 'error', hint: '这个/那个/它/里面/后来… 会造成指代不清' },
  { id: 'pronoun.owner', label: '物主代词', group: '用词', severity: 'warn', hint: '我的/她的，能省则省' },
  { id: 'organ.blacklist', label: '代称黑名单', group: '用词', severity: 'error', hint: '这本书自己配的代称词（默认空）' },
  { id: 'paragraph.sentences', label: '段落句数', group: '段落', severity: 'warn', hint: '叙述段句数超出区间' },
  { id: 'paragraph.rhythm', label: '节奏', group: '段落', severity: 'warn', hint: '连续多段过短，读起来碎' },
  { id: 'chapter.singleRatio', label: '单句段占比', group: '段落', severity: 'error', hint: '单句成段比例过高' },
  { id: 'dialogue.run', label: '连续对话', group: '对话', severity: 'warn', hint: '连续纯对话段数过多' },
];
export const DEFAULT_CONFIG: RuleConfig = {
  minSentences: 3,
  maxSentences: 6,
  maxSingleRate: 0.1,
  maxDialogueRun: 3,
  paragraphMode: 'rhythm',
  rhythmRun: 3,
};

export function check(raw: string, cfg: RuleConfig = DEFAULT_CONFIG): Problem[] {
  const out: Problem[] = [];
  const off = new Set(cfg.disabled || []);
  const banned = cfg.bannedPronouns ?? DEFAULT_BANNED_PRONOUNS;
  const owner = cfg.ownerPronouns ?? DEFAULT_OWNER_PRONOUNS;
  const organ = cfg.organBlacklist ?? DEFAULT_ORGAN_BLACKLIST;
  const paras = splitParagraphs(raw);
  const st = computeStats(paras);
  const mode: ParagraphMode = cfg.paragraphMode || 'strict';

  if (mode === 'rhythm') {
    // 只在「连续 N 段都很短」时提示一次，指向那段区间的开头
    const run = Math.max(2, cfg.rhythmRun ?? 3);
    let start = -1;
    let count = 0;
    const flush = (endIdx: number) => {
      if (start >= 0 && count >= run) {
        const a = paras[start];
        const b = paras[Math.min(endIdx, paras.length - 1)];
        out.push({
          ruleId: 'paragraph.rhythm',
          severity: 'warn',
          from: a.start,
          to: b.start + b.text.length,
          message: '连续 ' + count + ' 段都只有 1–2 句，节奏偏碎',
        });
      }
      start = -1; count = 0;
    };
    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      if (p.kind === 'narration' && p.sentences <= 2) {
        if (start < 0) { start = i; count = 0; }
        count++;
      } else {
        flush(i - 1);
      }
    }
    flush(paras.length - 1);
  } else {
    const min = mode === 'relaxed' ? 1 : cfg.minSentences;
    const max = mode === 'relaxed' ? 8 : cfg.maxSentences;
    for (const p of paras) {
      if (p.kind !== 'narration') continue;
      if (p.sentences < min) out.push({ ruleId: 'paragraph.sentences', severity: 'warn', from: p.start, to: p.start + p.text.length, message: '叙述段只有 ' + p.sentences + ' 句，少于 ' + min });
      else if (p.sentences > max) out.push({ ruleId: 'paragraph.sentences', severity: 'warn', from: p.start, to: p.start + p.text.length, message: '叙述段有 ' + p.sentences + ' 句，多于 ' + max });
    }
  }
  if (st.singleRate > cfg.maxSingleRate) out.push({ ruleId: 'chapter.singleRatio', severity: 'error', from: 0, to: raw.length, message: '叙述单句段 ' + (st.singleRate * 100).toFixed(1) + '%，超过 ' + (cfg.maxSingleRate * 100) + '%' });
  for (const p of paras) {
    if (p.kind !== 'narration') continue;
    // 对话内的代词不检查（规则：人说话可以自由用代词）
    const masked = p.text.replace(/「[^」]*」/g, m => '□'.repeat(m.length));
    for (const w of banned) {
      let i = masked.indexOf(w);
      while (i !== -1) { out.push({ ruleId: 'pronoun.banned', severity: 'error', from: p.start + i, to: p.start + i + w.length, message: '禁用指代词「' + w + '」' }); i = masked.indexOf(w, i + 1); }
    }
    for (const w of owner) {
      let i = masked.indexOf(w);
      while (i !== -1) { out.push({ ruleId: 'pronoun.owner', severity: 'warn', from: p.start + i, to: p.start + i + w.length, message: '物主代词「' + w + '」，能省则省' }); i = masked.indexOf(w, i + 1); }
    }
  }
  if (st.maxDialogueRun > cfg.maxDialogueRun) out.push({ ruleId: 'dialogue.run', severity: 'warn', from: 0, to: raw.length, message: '连续纯对话 ' + st.maxDialogueRun + ' 段，超过 ' + cfg.maxDialogueRun });
  for (const w of organ) {
    let i = raw.indexOf(w);
    while (i !== -1) { out.push({ ruleId: 'organ.blacklist', severity: 'error', from: i, to: i + w.length, message: '器官禁用代称「' + w + '」' }); i = raw.indexOf(w, i + 1); }
  }
  const sorted = out.sort((a, b) => a.from - b.from);
  return off.size ? sorted.filter((p) => !off.has(p.ruleId)) : sorted;
}

/** 按规则 id 归组，供「检查」面板用 */
export function groupProblems(list: Problem[]): { ruleId: string; label: string; group: string; severity: Severity; items: Problem[] }[] {
  const meta = new Map(RULE_CATALOG.map((r) => [r.id, r]));
  const buckets = new Map<string, Problem[]>();
  for (const p of list) {
    const arr = buckets.get(p.ruleId);
    if (arr) arr.push(p); else buckets.set(p.ruleId, [p]);
  }
  return [...buckets.entries()]
    .map(([id, items]) => {
      const m = meta.get(id);
      return { ruleId: id, label: m ? m.label : id, group: m ? m.group : '其他', severity: m ? m.severity : items[0].severity, items };
    })
    .sort((a, b) => (a.severity === b.severity ? b.items.length - a.items.length : a.severity === 'error' ? -1 : 1));
}