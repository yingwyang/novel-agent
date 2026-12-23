// 示例 1：库调用 —— 检查一段文本
// 运行：node --experimental-strip-types examples/01-check.ts
import { check, splitParagraphs, computeStats } from '@novel-agent/core';

const text = '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来，放在自己腿上。';

const problems = check(text);
const stats = computeStats(splitParagraphs(text));

console.log('单句段占比：' + (stats.singleRate * 100).toFixed(1) + '%');
console.log('问题数：' + problems.length);
for (const p of problems) {
  console.log('  [' + p.severity + '] ' + p.ruleId + ' — ' + p.message);
}
