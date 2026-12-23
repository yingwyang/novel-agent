/**
 * 人物卡体检：把名字里的括号描述拆到 role，标出导入垃圾。
 * 默认只打印预览；加 --apply 才写库。
 *
 * 用法：node --experimental-strip-types scripts/fix-character-cards.mjs [--apply] [库路径]
 */
import { openStore } from '../packages/store/src/index.ts';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbPath = args.find((a) => a.endsWith('.db')) || process.env.NOVEL_DB || 'data/dev.db';

const JUNK = /^(主角持有|其他人持有|待定道具|未分类|道具|待定)/;
const PAREN = /^(.+?)[（(]([^）)]+)[）)]\s*$/;
/** 从描述里抽年龄：「十四」「二十三四」「15 岁」 */
const CN_NUM = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function parseAge(text) {
  const cn = /([零一二三四五六七八九十百]+)/.exec(text);
  if (cn) {
    const s = cn[1];
    if (s === '十') return 10;
    const ten = s.indexOf('十');
    if (ten >= 0) {
      const hi = ten === 0 ? 1 : (CN_NUM[s[0]] ?? 0);
      const lo = ten === s.length - 1 ? 0 : (CN_NUM[s[ten + 1]] ?? 0);
      return hi * 10 + lo;
    }
    if (s.length === 1 && CN_NUM[s] !== undefined) return CN_NUM[s];
  }
  const ar = /(\d{1,3})\s*岁?/.exec(text);
  return ar ? Number(ar[1]) : null;
}

const s = openStore({ file: dbPath });
const cs = s.getCharacters('all');

const plan = [];
for (const c of cs) {
  const raw = String(c.name || '').trim();
  const m = PAREN.exec(raw);
  const junk = JUNK.test(raw);
  const newName = m ? m[1].trim() : raw;
  // 身份里把年龄片段剥掉，只留真身份：「十四，贵族女，学院篇角色」→「贵族女，学院篇角色」
  const cleanRole = (t) => String(t)
    .split(/[，,、]/)
    .map((x) => x.trim())
    .filter((x) => x && !/^[零一二三四五六七八九十百\d\s岁]+$/.test(x))
    .join('，');
  const newRole = m ? (c.role || cleanRole(m[2])) : c.role;
  const newAge = m && !c.age ? parseAge(m[2]) : c.age;
  const changed = newName !== raw || (m && !c.role);
  if (junk || changed) {
    plan.push({ id: c.id, raw, newName, newRole: newRole || null, newAge: newAge || null, junk, changed });
  }
}

console.log('库:', dbPath);
console.log('人物总数:', cs.length, '｜需要处理:', plan.length);
console.log('');
for (const p of plan) {
  if (p.junk) {
    console.log('  [疑似垃圾] ' + p.raw + '   ← 建议删除（不是人名）');
  } else {
    console.log('  [拆分] ' + p.raw + ' → 名字「' + p.newName + '」' +
      (p.newRole ? ' 身份「' + p.newRole + '」' : ' 身份（空）') +
      (p.newAge ? ' 年龄 ' + p.newAge : ''));
  }
}

if (!apply) {
  console.log('');
  console.log('这是预览。确认后加 --apply 执行（垃圾项不会自动删，需要你在构思页手动删）');
} else {
  let n = 0;
  for (const p of plan) {
    if (p.junk) continue;
    const c = cs.find((x) => x.id === p.id);
    if (!c) continue;
    s.saveCharacter({
      id: c.id, name: p.newName, level: c.level,
      talent: c.talent || undefined, note: c.note || undefined,
      role: p.newRole || undefined, age: p.newAge || c.age || undefined, state: c.state || undefined,
    });
    s.setCharacterSkills(c.id, (c.skills || []).map((k) => ({ name: k.name, level: k.level })));
    n++;
  }
  console.log('');
  console.log('已改写', n, '条；垃圾项请手动删');
}
s.close();
