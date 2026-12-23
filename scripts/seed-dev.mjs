/**
 * 生成开发用示例库 data/dev.db。内容中性，够跑通「按章纲写一章」。
 * 所有内容均为中性示例数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../packages/store/src/index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'data', 'dev.db');
if (fs.existsSync(FILE)) { fs.rmSync(FILE, { force: true }); for (const s of ['-wal', '-shm']) fs.rmSync(FILE + s, { force: true }); }

const store = openStore({ file: FILE });
const db = store.raw();
const now = Date.now();

const HAN = /[\u4e00-\u9fa5]/g;
const words = (s) => (s.match(HAN) || []).length;

db.prepare('INSERT INTO projects (id,name,author,intro,created_at,updated_at) VALUES (?,?,?,?,?,?)')
  .run('proj_demo', '示例书', 'demo', '开发用示例数据，不是任何人的书稿', now, now);

const chapters = [
  {
    title: '第一章　修表铺', plans: ['老周收了个学徒，学徒第一天就拆坏一只怀表', '阿青把表装回去，多出一颗螺丝', '老周没骂他，只说留着'],
    paras: [
      '修表铺开在街角，门脸只有两扇玻璃。老周坐在柜台后面，眼睛上夹着一只寸镜，一天到晚不动地方。柜台里摆着十几只旧表，都停在不同的时刻。',
      '阿青推门进来的时候带进一阵风，柜台上的铜摆晃了两下。老周没有抬头，只说把手洗了，柜子里有活儿。阿青站在原地看了一会儿，看见那些表壳上都有划痕。',
      '第一只怀表是黄铜的，壳子开合有点涩。阿青拿螺丝刀撬开后盖，齿轮咬得很紧，他不敢用力，撬了半个下午。老周在旁边喝了三回水，一次也没有过来看。',
      '天黑之前阿青把表装回去了，桌上多出一颗螺丝。他把螺丝捏在手心，抬头看老周。老周摘下寸镜，说螺丝留着，明天再拆一回。',
    ],
  },
  {
    title: '第二章　雨天的客人', plans: [],
    paras: [
      '下雨的下午没有人来。老周把卷帘门拉到一半，屋里暗下来，只有柜台上的台灯亮着。阿青在里屋擦零件，铜锈的味道混着雨水的气味从门缝里钻进来。',
      '一个女人推门进来，收着伞，伞尖在地上滴出一小片水。她把一只表放在柜台上，说走不动了，问能修吗。老周打开后盖看了很久，说游丝断了，要配。',
      '女人问要多久。老周说三天。女人点头，从口袋里摸出几张票子放在柜台上，说够了就先收着。她走的时候雨小了，脚步很轻，伞也没有再撑开。',
      '阿青从里屋出来，看见那只表还开着后盖。他问能不能修，老周说游丝没有现成的，得自己卷。阿青说我来卷，老周看了他一眼，把镊子递过去。',
    ],
  },
  {
    title: '第三章　卷游丝', plans: [],
    paras: [
      '游丝细得像头发，阿青一碰就弹开。他试了十几回，每一回都断在同一个地方。老周在旁边看着，一句话也不说，只是把断掉的那一截捡起来，放在小盒子里。',
      '到第二天下午，阿青的手不抖了。他把游丝绕过镊子尖，一点一点收，收成一个比小拇指甲还小的圈。老周接过去看了看，说可以了，又递回来让他自己装。',
      '装好之后表还是不走。阿青把表贴在耳朵上听，什么也没有听见。他坐了很久，忽然想起后盖上那颗多出来的螺丝，翻出来比对，发现尺寸不对。',
      '老周说那只表本来就不是原配。阿青问那要不要紧。老周说不要紧，表还是那块表，走不走得准是另一回事。他把表扣上，摇了三下，秒针动了。',
    ],
  },
];

const insCh = db.prepare('INSERT INTO chapters (id,project_id,title,ord,status,word_count,current_version_id) VALUES (?,?,?,?,?,?,?)');
const insVer = db.prepare('INSERT INTO chapter_versions (id,chapter_id,content,note,created_at) VALUES (?,?,?,?,?)');

chapters.forEach((c, i) => {
  const id = 'ch_demo' + (i + 1);
  const ver = 'ver_demo' + (i + 1);
  const text = c.paras.join(String.fromCharCode(10, 10));
  insCh.run(id, 'proj_demo', c.title, i + 1, 'draft', words(text), ver);
  insVer.run(ver, id, text, 'seed', now);
  if (c.plans.length) {
    const ins = db.prepare('INSERT INTO chapter_plans (chapter_id, ord, summary, done) VALUES (?,?,?,?)');
    c.plans.forEach((s, k) => ins.run(id, k, s, 0));
  }
});

const chars = [
  { id: 'char_demo1', name: '阿青', level: 2, talent: '手稳', skills: [['手艺', 2], ['眼力', 1]] },
  { id: 'char_demo2', name: '老周', level: 6, talent: '寸镜', skills: [['手艺', 6], ['耐心', 5], ['眼力', 4]] },
  { id: 'char_demo3', name: '小满', level: 1, talent: '记性好', skills: [['眼力', 1]] },
];
const insChar = db.prepare('INSERT INTO characters (id,project_id,name,level,talent,note,on_stage) VALUES (?,?,?,?,?,?,?)');
const insSk = db.prepare('INSERT INTO skills (id,project_id,name,category,level_min,level_max,rarity,note) VALUES (?,?,?,?,?,?,?,?)');
const insLink = db.prepare('INSERT INTO character_skills (character_id,skill_id,level) VALUES (?,?,?)');
const skillDefs = [['手艺', '技艺', 1, 10, '常'], ['眼力', '感知', 1, 10, '常'], ['耐心', '性情', 1, 10, '常']];
skillDefs.forEach((s, i) => insSk.run('sk_demo' + i, 'proj_demo', s[0], s[1], s[2], s[3], s[4], ''));
chars.forEach((c) => {
  insChar.run(c.id, 'proj_demo', c.name, c.level, c.talent, null, 0);
  c.skills.forEach(([name, lv]) => {
    const idx = skillDefs.findIndex((s) => s[0] === name);
    if (idx >= 0) insLink.run(c.id, 'sk_demo' + idx, lv);
  });
});

const insLore = db.prepare('INSERT INTO lore_entries (id,project_id,category,title,body_md,tags,ord) VALUES (?,?,?,?,?,?,?)');
insLore.run('lore_demo1', 'proj_demo', '地理', '街角', '修表铺所在的街角，两边是布店和药铺。', '地理,街', 0);
insLore.run('lore_demo2', 'proj_demo', '行当', '修表的规矩', '表壳开后盖要垫布，螺丝按大小分格放，拆下来的零件不许混。', '行当,规矩', 1);

const wf = {
  schemaVersion: '1.0',
  id: 'wf_demo',
  name: '示例：续写一段',
  nodes: [
    { id: 'a', type: 'readChapter', version: '1', params: {}, position: { x: 40, y: 40 } },
    { id: 'b', type: 'display', version: '1', params: {}, position: { x: 280, y: 40 } },
  ],
  edges: [{ from: { node: 'a', port: 'text' }, to: { node: 'b', port: 'text' } }],
};
db.prepare('INSERT INTO workflows (id,project_id,name,graph_json,created_at,updated_at) VALUES (?,?,?,?,?,?)')
  .run('wf_demo', 'proj_demo', wf.name, JSON.stringify(wf), now, now);

db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('baseUrl', 'https://opencode.ai/inference/go/v1');
db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('model', 'deepseek-v4.1-flash');

store.close();
console.log('已生成 data/dev.db：3 章 / 9 条章纲 / 3 人物 / 3 技能 / 2 条设定');
console.log('提示：示例库不含写作规则；真实使用请给每本书写 rules.json（见 /api/rules）');
