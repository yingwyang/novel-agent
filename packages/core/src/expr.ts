// 极简表达式求值器：供 retry 的 stopWhen 使用
// 支持：字面量（数字/字符串/true/false/null）、路径（a.b.c）、
//      操作符（=== !== == != > < >= <= && || !）、括号、数组 .length
// 语法错误一律抛异常，不静默返回 false

export class ExprError extends Error {
  position: number;
  constructor(message: string, position: number) {
    super('表达式错误（位置 ' + position + '）：' + message);
    this.name = 'ExprError';
    this.position = position;
  }
}

type Token =
  | { kind: 'num'; value: number; pos: number }
  | { kind: 'str'; value: string; pos: number }
  | { kind: 'ident'; value: string; pos: number }
  | { kind: 'op'; value: string; pos: number }
  | { kind: 'eof'; pos: number };

const OPS = ['===', '!==', '>=', '<=', '==', '!=', '&&', '||', '>', '<', '!', '(', ')', '.', ','];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }

    // 字符串
    if (c === String.fromCharCode(39) || c === '"') {
      const quote = c;
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== quote) { s += src[j]; j++; }
      if (j >= src.length) throw new ExprError('字符串没有闭合', i);
      out.push({ kind: 'str', value: s, pos: i });
      i = j + 1;
      continue;
    }

    // 数字
    if (/[0-9]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ kind: 'num', value: Number(src.slice(i, j)), pos: i });
      i = j;
      continue;
    }

    // 标识符
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
      out.push({ kind: 'ident', value: src.slice(i, j), pos: i });
      i = j;
      continue;
    }

    // 操作符
    const op = OPS.find(o => src.startsWith(o, i));
    if (op) { out.push({ kind: 'op', value: op, pos: i }); i += op.length; continue; }

    throw new ExprError('无法识别的字符 ' + JSON.stringify(c), i);
  }
  out.push({ kind: 'eof', pos: src.length });
  return out;
}

type Expr =
  | { k: 'lit'; v: unknown }
  | { k: 'path'; parts: string[] }
  | { k: 'not'; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr };

class Parser {
  tokens: Token[];
  i = 0;
  src: string;
  constructor(src: string) {
    this.src = src;
    this.tokens = tokenize(src);
  }
  peek(): Token { return this.tokens[this.i]; }
  next(): Token { return this.tokens[this.i++]; }
  expectOp(v: string): Token {
    const t = this.next();
    if (t.kind !== 'op' || t.value !== v) throw new ExprError('期望 ' + v, t.pos);
    return t;
  }

  parse(): Expr {
    const e = this.or();
    const t = this.peek();
    if (t.kind !== 'eof') throw new ExprError('多余的内容', t.pos);
    return e;
  }

  or(): Expr {
    let l = this.and();
    while (this.peek().kind === 'op' && (this.peek() as any).value === '||') {
      this.next();
      l = { k: 'bin', op: '||', l, r: this.and() };
    }
    return l;
  }

  and(): Expr {
    let l = this.cmp();
    while (this.peek().kind === 'op' && (this.peek() as any).value === '&&') {
      this.next();
      l = { k: 'bin', op: '&&', l, r: this.cmp() };
    }
    return l;
  }

  cmp(): Expr {
    let l = this.unary();
    const cmpOps = ['===', '!==', '==', '!=', '>=', '<=', '>', '<'];
    while (this.peek().kind === 'op' && cmpOps.includes((this.peek() as any).value)) {
      const op = (this.next() as any).value;
      l = { k: 'bin', op, l, r: this.unary() };
    }
    return l;
  }

  unary(): Expr {
    const t = this.peek();
    if (t.kind === 'op' && t.value === '!') { this.next(); return { k: 'not', e: this.unary() }; }
    return this.primary();
  }

  primary(): Expr {
    const t = this.next();
    if (t.kind === 'num') return { k: 'lit', v: t.value };
    if (t.kind === 'str') return { k: 'lit', v: t.value };
    if (t.kind === 'ident') {
      if (t.value === 'true') return { k: 'lit', v: true };
      if (t.value === 'false') return { k: 'lit', v: false };
      if (t.value === 'null') return { k: 'lit', v: null };
      const parts = [t.value];
      while (this.peek().kind === 'op' && (this.peek() as any).value === '.') {
        this.next();
        const n = this.next();
        if (n.kind !== 'ident') throw new ExprError('点号后应为标识符', n.pos);
        parts.push(n.value);
      }
      return { k: 'path', parts };
    }
    if (t.kind === 'op' && t.value === '(') {
      const e = this.or();
      this.expectOp(')');
      return e;
    }
    throw new ExprError('这里不应该出现 ' + JSON.stringify((t as any).value ?? '结尾'), t.pos);
  }
}

function lookup(scope: Record<string, unknown>, parts: string[]): unknown {
  let cur: unknown = scope;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

function truthy(v: unknown): boolean {
  if (v === undefined || v === null || v === false) return false;
  if (v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function evalExpr(e: Expr, scope: Record<string, unknown>): unknown {
  switch (e.k) {
    case 'lit': return e.v;
    case 'path': return lookup(scope, e.parts);
    case 'not': return !truthy(evalExpr(e.e, scope));
    case 'bin': {
      if (e.op === '&&') return truthy(evalExpr(e.l, scope)) && truthy(evalExpr(e.r, scope));
      if (e.op === '||') return truthy(evalExpr(e.l, scope)) || truthy(evalExpr(e.r, scope));
      const a = evalExpr(e.l, scope);
      const b = evalExpr(e.r, scope);
      switch (e.op) {
        case '===': return a === b;
        case '!==': return a !== b;
        case '==': return a == b; // eslint-disable-line eqeqeq
        case '!=': return a != b; // eslint-disable-line eqeqeq
        case '>': return Number(a) > Number(b);
        case '<': return Number(a) < Number(b);
        case '>=': return Number(a) >= Number(b);
        case '<=': return Number(a) <= Number(b);
      }
      throw new ExprError('未知操作符 ' + e.op, 0);
    }
  }
}

/** 求值并返回布尔；语法错误抛 ExprError */
export function evalCondition(expr: string, scope: Record<string, unknown>): boolean {
  const src = expr.trim();
  if (!src) throw new ExprError('表达式为空', 0);
  const ast = new Parser(src).parse();
  return truthy(evalExpr(ast, scope));
}