import { describe, it, expect } from 'vitest';
import { splitParagraphs, computeStats, check, isDialogue, DEFAULT_CONFIG } from '../src/rules.ts';

/**
 * 合成样本：按真实章节的形态生成（短段、每段 3 句、中间夹少量纯对话），
 * 用来锁住解析与统计行为。仓库里不引用任何具体书稿文件。
 */
function sampleChapter(label: string, paras: number): string {
  const lines: string[] = ['# ' + label + '　样本'];
  for (let i = 0; i < paras; i++) {
    if (i === 7) {
      lines.push('', '「你从哪儿来。」', '', '「河对岸。」', '');
      continue;
    }
    lines.push('', '她把手按在木栏上，指节发白。风从河面过来，带着湿土的味道。我站着没动，等她自己开口。');
  }
  return lines.join(String.fromCharCode(10));
}

describe('规则引擎', () => {
  it('纯对话判定', () => {
    expect(isDialogue('「为什么。」')).toBe(true);
    expect(isDialogue('「疼吗。」我说。')).toBe(false);
  });

  it('章节文本能解析出段落', () => {
    const paras = splitParagraphs(sampleChapter('第十四章', 60));
    expect(paras.length).toBeGreaterThan(50);
    const st = computeStats(paras);
    expect(st.paragraphs).toBeGreaterThan(20);
    expect(st.narration).toBeGreaterThan(20);
    expect(st.words).toBeGreaterThan(1000);
    expect(st.singleRate).toBeLessThan(0.5);
  });

  it('纯对话段被归为 dialogue 并计入连续段数', () => {
    const paras = splitParagraphs(sampleChapter('第十五章', 40));
    expect(paras.filter(p => p.kind === 'dialogue').length).toBe(2);
    expect(computeStats(paras).maxDialogueRun).toBe(2);
  });

  it('内置词表能抓到最明确的指代模糊', () => {
    const p = check('他把这个东西放在桌上。');
    expect(p.some(x => x.ruleId === 'pronoun.banned')).toBe(true);
  });

  it('词表由调用方提供时，用调用方的', () => {
    // 「那里」不在内置词表里——它是某本书的偏好，必须由配置传进来
    expect(check('我把手放在她的膝盖上，那里很凉。').some(x => x.ruleId === 'pronoun.banned')).toBe(false);
    const p = check('我把手放在她的膝盖上，那里很凉。', {
      ...DEFAULT_CONFIG,
      bannedPronouns: ['那里'],
    });
    expect(p.some(x => x.ruleId === 'pronoun.banned')).toBe(true);
  });

  it('代称黑名单默认空，配了才查', () => {
    const text = '他碰了那处。';
    expect(check(text).some(x => x.ruleId === 'organ.blacklist')).toBe(false);
    expect(check(text, { ...DEFAULT_CONFIG, organBlacklist: ['那处'] }).some(x => x.ruleId === 'organ.blacklist')).toBe(true);
  });

  it('干净文本不误报', () => {
    const text = '我把手放在阿青的膝盖上，往里推。阿青的膝盖先是绷了一下，然后慢慢松开。我没有说话，等阿青自己松。';
    const p = check(text);
    expect(p.filter(x => x.ruleId === 'pronoun.banned').length).toBe(0);
  });
});
