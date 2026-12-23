import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Registry } from '../packages/core/src/registry.ts';
import { coreNodes } from '../packages/core/src/nodes.ts';
import { validateWorkflow } from '../packages/core/src/workflow.ts';

const reg = new Registry();
reg.register(Object.values(coreNodes));
const REC = reg.toRecord();

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../examples/workflows');
let bad = 0;
for (const f of readdirSync(dir).filter(x => x.endsWith('.json'))) {
  const json = JSON.parse(readFileSync(dir + '/' + f, 'utf8'));
  const r = validateWorkflow(json, REC);
  const nested = [];
  // 额外校验嵌套子图
  const walk = (g: any, path: string) => {
    if (!g || !Array.isArray(g.nodes)) return;
    for (const n of g.nodes) {
      if (n.params && n.params.body) walk(n.params.body, path + '/' + n.id);
    }
    const rr = validateWorkflow({ schemaVersion: '1.0', id: 'sub', name: 'sub', nodes: g.nodes, edges: g.edges }, REC);
    if (!rr.ok) nested.push(path + ': ' + rr.errors.join('; '));
  };
  for (const n of json.nodes) if (n.params && n.params.body) walk(n.params.body, n.id);

  const ok = r.ok && nested.length === 0;
  if (!ok) bad++;
  console.log((ok ? '✅' : '❌') + ' ' + f);
  if (!r.ok) for (const e of r.errors) console.log('     ' + e);
  for (const e of nested) console.log('     子图 ' + e);
  if (r.warnings.length) for (const w of r.warnings) console.log('     ⚠ ' + w);
}
console.log(bad === 0 ? '全部通过' : bad + ' 个有问题');