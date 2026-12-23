import { describe, it, expect } from 'vitest';
import { diffLines, diffStat } from '../src/diff.ts';

describe('diff', () => {
  it('完全相同', () => {
    const ops = diffLines('a\nb\nc', 'a\nb\nc');
    expect(ops.every(o => o.type === 'same')).toBe(true);
    expect(ops.length).toBe(3);
  });

  it('新增一行', () => {
    const ops = diffLines('a\nc', 'a\nb\nc');
    const s = diffStat(ops);
    expect(s.add).toBe(1);
    expect(s.del).toBe(0);
    expect(s.same).toBe(2);
  });

  it('删除一行', () => {
    const ops = diffLines('a\nb\nc', 'a\nc');
    const s = diffStat(ops);
    expect(s.del).toBe(1);
    expect(s.add).toBe(0);
  });

  it('替换一行', () => {
    const ops = diffLines('a\nb', 'a\nx');
    const s = diffStat(ops);
    expect(s.add).toBe(1);
    expect(s.del).toBe(1);
  });
});