import { describe, it, expect } from 'vitest';
import { evalCondition, ExprError } from '../src/expr.ts';

const scope = {
  pass: true,
  fail: false,
  score: 85,
  problems: [{ a: 1 }, { a: 2 }],
  empty: [],
  text: 'hello',
  result: { pass: false, attempts: 2, nested: { deep: 7 } },
};

describe('表达式求值', () => {
  it('布尔路径', () => {
    expect(evalCondition('pass', scope)).toBe(true);
    expect(evalCondition('fail', scope)).toBe(false);
  });

  it('取反', () => {
    expect(evalCondition('!pass', scope)).toBe(false);
    expect(evalCondition('!fail', scope)).toBe(true);
  });

  it('数组长度比较', () => {
    expect(evalCondition('problems.length === 2', scope)).toBe(true);
    expect(evalCondition('problems.length === 0', scope)).toBe(false);
    expect(evalCondition('empty.length === 0', scope)).toBe(true);
    expect(evalCondition('problems.length > 1', scope)).toBe(true);
  });

  it('嵌套路径', () => {
    expect(evalCondition('result.attempts === 2', scope)).toBe(true);
    expect(evalCondition('result.nested.deep > 5', scope)).toBe(true);
    expect(evalCondition('result.pass', scope)).toBe(false);
  });

  it('逻辑与或', () => {
    expect(evalCondition('pass && score > 80', scope)).toBe(true);
    expect(evalCondition('pass && score > 90', scope)).toBe(false);
    expect(evalCondition('fail || score > 80', scope)).toBe(true);
    expect(evalCondition('fail || score > 90', scope)).toBe(false);
  });

  it('括号改变优先级', () => {
    expect(evalCondition('(fail || pass) && score > 80', scope)).toBe(true);
    expect(evalCondition('fail || (pass && score > 90)', scope)).toBe(false);
  });

  it('字符串比较', () => {
    expect(evalCondition("text === 'hello'", scope)).toBe(true);
    expect(evalCondition('text !== \"world\"', scope)).toBe(true);
  });

  it('字面量', () => {
    expect(evalCondition('true', scope)).toBe(true);
    expect(evalCondition('false', scope)).toBe(false);
    expect(evalCondition('1', scope)).toBe(true);
  });

  it('语法错误抛异常而不是静默 false', () => {
    expect(() => evalCondition('pass =', scope)).toThrow(ExprError);
    expect(() => evalCondition('pass &&', scope)).toThrow(ExprError);
    expect(() => evalCondition('(pass', scope)).toThrow(ExprError);
    expect(() => evalCondition('', scope)).toThrow(ExprError);
    expect(() => evalCondition('@bad', scope)).toThrow(ExprError);
  });

  it('未定义的路径取到 undefined → false', () => {
    expect(evalCondition('notexist', scope)).toBe(false);
    expect(evalCondition('a.b.c', scope)).toBe(false);
  });
});