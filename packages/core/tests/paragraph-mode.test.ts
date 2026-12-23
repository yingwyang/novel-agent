import { describe, it, expect } from 'vitest';
import { check, DEFAULT_CONFIG, type ParagraphMode } from '../src/rules.ts';

const run = (text: string, mode: ParagraphMode, rhythmRun = 3) =>
  check(text, { ...DEFAULT_CONFIG, paragraphMode: mode, rhythmRun }).filter(p => p.ruleId.startsWith('paragraph'));

describe('段落句数模式', () => {
  it('strict：3–6 句，1 句和 7 句都报', () => {
    expect(run('一句话。', 'strict').length).toBe(1);
    expect(run('一二三四五六七。'.repeat(1), 'strict').length).toBeLessThanOrEqual(1);
    const seven = '他走了。他停下。他回头。他看见。他没有说话。他继续走。他消失。';
    expect(run(seven, 'strict').length).toBe(1);
  });

  it('relaxed：1–8 句，1 句和 7 句都不报', () => {
    expect(run('一句话。', 'relaxed').length).toBe(0);
    const seven = '他走了。他停下。他回头。他看见。他没有说话。他继续走。他消失。';
    expect(run(seven, 'relaxed').length).toBe(0);
  });

  it('relaxed：9 句才报', () => {
    const nine = '他走了。他停下。他回头。他看见。他没有说话。他继续走。他消失。他回头。他又走。';
    expect(run(nine, 'relaxed').length).toBe(1);
  });

  it('rhythm：单独一段 1 句不报', () => {
    const text = '他走了。' + String.fromCharCode(10, 10) + '这是一段足够长的叙述，包含三个句子。第二句在这里。第三句结束这一段。';
    expect(run(text, 'rhythm').length).toBe(0);
  });

  it('rhythm：连续 3 段都 ≤2 句时报一次', () => {
    const short = '他走了。';
    const text = [short, short, short].join(String.fromCharCode(10, 10));
    const ps = run(text, 'rhythm', 3);
    expect(ps.length).toBe(1);
    expect(ps[0].message).toContain('连续 3 段');
  });

  it('rhythm：连续 2 段不报（未达阈值）', () => {
    const short = '他走了。';
    const text = [short, short].join(String.fromCharCode(10, 10));
    expect(run(text, 'rhythm', 3).length).toBe(0);
  });

  it('rhythm：长段打断连续计数', () => {
    const short = '他走了。';
    const long = '这是一段足够长的叙述，包含三个句子。第二句在这里。第三句结束这一段。';
    const text = [short, short, long, short, short].join(String.fromCharCode(10, 10));
    expect(run(text, 'rhythm', 3).length).toBe(0);
  });

  it('默认配置是 rhythm 模式', () => {
    expect(DEFAULT_CONFIG.paragraphMode).toBe('rhythm');
  });

  it('真实正文：strict 噪音远大于 relaxed', () => {
    // 造 10 段 2 句的文本
    const two = '他走了。她没动。';
    const text = Array.from({ length: 10 }, () => two).join(String.fromCharCode(10, 10));
    const strict = run(text, 'strict');
    const relaxed = run(text, 'relaxed');
    expect(strict.length).toBe(10);
    expect(relaxed.length).toBe(0);
  });
});