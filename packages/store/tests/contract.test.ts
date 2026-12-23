import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openStore, type Store } from '../src/index.ts';

let s: Store;

beforeEach(() => {
  s = openStore({ file: ':memory:' });
  const db = s.raw();
  db.prepare('INSERT INTO projects (id,name,author,intro,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run('p1', '测试项目', '', '', 1, 1);
  db.prepare('INSERT INTO chapters (id,project_id,title,ord,status,word_count,current_version_id) VALUES (?,?,?,?,?,?,?)')
    .run('c1', 'p1', '第一章', 1, 'draft', 0, null);
  db.prepare('INSERT INTO chapters (id,project_id,title,ord,status,word_count,current_version_id) VALUES (?,?,?,?,?,?,?)')
    .run('c2', 'p1', '第二章', 2, 'draft', 0, null);
});

afterEach(() => { s.close(); });

describe('store · 结构', () => {
  it('新库建出 11 张表，user_version=2', () => {
    const db = s.raw();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r: any) => r.name).sort();
    expect(tables).toEqual([
      'chapter_plans', 'chapter_versions', 'chapters', 'character_skills', 'characters',
      'lore_entries', 'projects', 'settings', 'skills', 'workflow_runs', 'workflows',
    ]);
    expect(db.pragma('user_version', { simple: true })).toBe(2);   // v2 加了 role/age/state
  });

  it('废弃表不再存在', () => {
    const db = s.raw();
    for (const t of ['volumes', 'outlines', 'glossary', 'rule_sets']) {
      expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)).toBeUndefined();
    }
  });

  it('人物卡有 role / age / state 三个工作流要用的字段', () => {
    const cols = (s.raw().prepare('PRAGMA table_info(characters)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('role');
    expect(cols).toContain('age');
    expect(cols).toContain('state');
  });

  it('chapter_versions 有 (chapter_id, created_at) 索引', () => {
    const idx = s.raw().prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_versions_chapter'").get();
    expect(idx).toBeTruthy();
  });
});

describe('store · 章节', () => {
  it('保存章节写入版本并回填字数', () => {
    const r = s.saveChapter('c1', '他站在桥中间。');
    expect(r.words).toBe(6);
    const ch = s.getChapter('c1')!;
    expect(ch.content).toBe('他站在桥中间。');
    expect(ch.word_count).toBe(6);
    expect(s.versions('c1')).toHaveLength(1);
  });

  it('追加会累积内容并新建版本', () => {
    s.saveChapter('c1', '第一段。');
    s.appendChapter('c1', '第二段。');
    const ch = s.getChapter('c1')!;
    expect(ch.content).toBe('第一段。' + String.fromCharCode(10, 10) + '第二段。');
    expect(s.versions('c1')).toHaveLength(2);
  });

  it('追加到不存在的章节要报错，不能静默成功', () => {
    expect(() => s.appendChapter('nope', 'x')).toThrow(/章节不存在/);
  });

  it('追加空文本要报错', () => {
    expect(() => s.appendChapter('c1', '   ')).toThrow(/追加内容为空/);
  });

  it('保存到不存在的章节要报错', () => {
    expect(() => s.saveChapter('nope', 'x')).toThrow(/章节不存在/);
  });

  it('回滚产生新版本，内容回到旧版', () => {
    const v1 = s.saveChapter('c1', '旧文本。');
    s.saveChapter('c1', '新文本。');
    const ch = s.restore('c1', v1.versionId);
    expect(ch.content).toBe('旧文本。');
    expect(s.versions('c1')).toHaveLength(3);   // 旧 + 新 + 回滚
  });

  it('回滚不存在的版本要报错', () => {
    expect(() => s.restore('c1', 'nope')).toThrow(/版本不存在/);
  });

  it('版本按时间倒序，最多 50 条', () => {
    for (let i = 0; i < 55; i++) s.saveChapter('c1', 'v' + i);
    expect(s.versions('c1')).toHaveLength(50);
  });
});

describe('store · 章纲', () => {
  it('设置与读取章纲', () => {
    s.setPlans('c1', [{ summary: 'a', done: false }, { summary: 'b', done: true }]);
    expect(s.getPlans('c1')).toEqual([{ summary: 'a', done: false }, { summary: 'b', done: true }]);
  });

  it('勾掉一段', () => {
    s.setPlans('c1', [{ summary: 'a', done: false }]);
    s.markPlanDone('c1', 0);
    expect(s.getPlans('c1')[0].done).toBe(true);
  });

  it('给不存在的章节设章纲要报错', () => {
    expect(() => s.setPlans('nope', [])).toThrow(/章节不存在/);
  });
});

describe('store · 人物与技能', () => {
  beforeEach(() => {
    const db = s.raw();
    db.prepare('INSERT INTO characters (id,project_id,name,level,talent,note,on_stage) VALUES (?,?,?,?,?,?,?)').run('ch1', 'p1', '甲', 5, null, null, 0);
    db.prepare('INSERT INTO characters (id,project_id,name,level,talent,note,on_stage) VALUES (?,?,?,?,?,?,?)').run('ch2', 'p1', '乙', 3, null, null, 1);
    db.prepare('INSERT INTO skills (id,project_id,name,category,level_min,level_max,rarity,note) VALUES (?,?,?,?,?,?,?,?)').run('s1', 'p1', '斧术', '武技', 1, 10, '常', '');
    db.prepare('INSERT INTO skills (id,project_id,name,category,level_min,level_max,rarity,note) VALUES (?,?,?,?,?,?,?,?)').run('s2', 'p1', '读心', '法术', 1, 5, '稀', '');
    db.prepare('INSERT INTO character_skills (character_id,skill_id,level) VALUES (?,?,?)').run('ch1', 's1', 5);
  });

  it('all 返回全部并挂上技能', () => {
    const list = s.getCharacters('all');
    expect(list).toHaveLength(2);
    const a = list.find((x) => x.name === '甲')!;
    expect(a.skills).toEqual([{ name: '斧术', level: 5 }]);
  });

  it('on_stage 只返回标记的', () => {
    const list = s.getCharacters('on_stage');
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('乙');
  });

  it('整表都没标记时 on_stage 回退全部', () => {
    s.raw().prepare('UPDATE characters SET on_stage=0').run();
    expect(s.getCharacters('on_stage')).toHaveLength(2);
  });

  it('getSkillsFor 带人物时只返回其技能', () => {
    const a = s.getCharacters('all').find((x) => x.name === '甲')!;
    const sk = s.getSkillsFor([a]);
    expect(sk.map((x) => x.name)).toEqual(['斧术']);
  });

  it('getSkillsFor 空数组返回全部技能', () => {
    expect(s.getSkillsFor([])).toHaveLength(2);
  });
});

describe('store · 设定', () => {
  it('无 tags 返回全部，有 tags 按逗号字段过滤', () => {
    const db = s.raw();
    const ins = db.prepare('INSERT INTO lore_entries (id,project_id,category,title,body_md,tags,ord) VALUES (?,?,?,?,?,?,?)');
    ins.run('l1', 'p1', '地理', '河谷', '正文', '地理,北方', 0);
    ins.run('l2', 'p1', '宗教', '祭司', '正文', '宗教', 1);
    expect(s.getLore([])).toHaveLength(2);
    expect(s.getLore(['北方']).map((x) => x.title)).toEqual(['河谷']);
  });
});

describe('store · 工作流', () => {
  it('新建 / 更新 / 读取 / 删除', () => {
    const wf = s.saveWorkflow({ name: 'A', graph: { nodes: [], edges: [] } });
    expect(s.getWorkflows()).toHaveLength(1);
    const updated = s.saveWorkflow({ id: wf.id, name: 'A2', graph: { nodes: [], edges: [] } });
    expect(updated.name).toBe('A2');
    s.deleteWorkflow(wf.id);
    expect(s.getWorkflows()).toHaveLength(0);
  });

  it('更新不存在的工作流要报错', () => {
    expect(() => s.saveWorkflow({ id: 'nope', name: 'x', graph: {} })).toThrow(/工作流不存在/);
  });

  it('运行记录 upsert', () => {
    const row = {
      id: 'r1', workflow_id: 'w1', chapter_id: 'c1', status: 'running',
      started_at: 1, finished_at: null, cache_json: null, error: null,
    };
    s.recordRun(row);
    s.recordRun({ ...row, status: 'done', finished_at: 2 });
    const r = s.raw().prepare('SELECT status, finished_at FROM workflow_runs WHERE id=?').get('r1') as any;
    expect(r.status).toBe('done');
    expect(r.finished_at).toBe(2);
  });
});

describe('store · 设置', () => {
  it('往返读写', () => {
    s.setSettings({ model: 'm1', baseUrl: 'u1' });
    expect(s.getSettings()).toEqual({ model: 'm1', baseUrl: 'u1' });
    s.setSettings({ model: 'm2' });
    expect(s.getSettings().model).toBe('m2');
    expect(s.getSettings().baseUrl).toBe('u1');
  });
});

describe('store · 迁移幂等', () => {
  it('重复 migrate 不报错也不改行数', () => {
    s.saveChapter('c1', '文本。');
    const before = s.versions('c1').length;
    expect(s.migrate().applied).toEqual([]);       // 已是最新，不再执行
    expect(s.versions('c1')).toHaveLength(before);
  });
});
