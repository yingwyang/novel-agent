// 行级 diff：LCS 回溯，纯函数
export type DiffOp = { type: 'same' | 'add' | 'del'; text: string; aLine?: number; bLine?: number };

export function diffLines(aText: string, bText: string): DiffOp[] {
  const A = aText.split('\n');
  const B = bText.split('\n');
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) {
    return [{ type: 'same', text: '(文本过长，跳过逐行对比)' }];
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { ops.push({ type: 'same', text: A[i], aLine: i + 1, bLine: j + 1 }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: 'del', text: A[i], aLine: i + 1 }); i++; }
    else { ops.push({ type: 'add', text: B[j], bLine: j + 1 }); j++; }
  }
  while (i < n) { ops.push({ type: 'del', text: A[i], aLine: i + 1 }); i++; }
  while (j < m) { ops.push({ type: 'add', text: B[j], bLine: j + 1 }); j++; }
  return ops;
}

export function diffStat(ops: DiffOp[]): { add: number; del: number; same: number } {
  let add = 0, del = 0, same = 0;
  for (const o of ops) {
    if (o.type === 'add') add++;
    else if (o.type === 'del') del++;
    else same++;
  }
  return { add, del, same };
}