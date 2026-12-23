// 示例 3：别的语言/工具怎么调 HTTP 服务
// 先启动服务：node --experimental-strip-types scripts/serve.ts 8788
// 运行：node examples/03-http.mjs
const BASE = 'http://127.0.0.1:8788';

const health = await (await fetch(BASE + '/api/health')).json();
console.log('服务状态：' + JSON.stringify(health));

const dirty = '我把手放在她的膝盖上，那里很凉。阿青没有说话。我把手收回来。';
const r = await (await fetch(BASE + '/api/check', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ text: dirty }),
})).json();

console.log('检查结果：' + JSON.stringify(r.summary));
for (const p of r.problems) console.log('  ' + p.message);
