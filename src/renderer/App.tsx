import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { check, DEFAULT_CONFIG, groupProblems, RULE_CATALOG } from '@novel-agent/core';
import type { Problem, RuleConfig } from '@novel-agent/core';
import WorkflowView from './WorkflowView.tsx';
import IdeaView from './IdeaView.tsx';
import { diffLines, diffStat } from '@novel-agent/core';
import type { DiffOp } from '@novel-agent/core';
import { api, isIpc } from '../api/index.ts';
import type { Chapter, Char, Data, Version, BookMeta } from '../api/index.ts';

/** 书库：工作区里每本书一个卡片 */
function Shelf({ books, root, onPick, onCreate, busy }: {
  books: BookMeta[]; root: string; busy: boolean;
  onPick: (dir: string) => void; onCreate: (name: string) => void;
}) {
  const [name, setName] = React.useState('');
  const [open, setOpen] = React.useState(false);
  return (
    <div className="shelf">
      <div className="shelf-inner">
        <div className="shelf-head">
          <h1>书库</h1>
          <span className="shelf-root">{root}</span>
        </div>
        <div className="shelf-grid">
          {books.map((b) => (
            <button key={b.dir} className="bookcard" onClick={() => onPick(b.dir)} disabled={busy}>
              <div className="bk-name">{b.name}</div>
              <div className="bk-meta">{b.chapters} 章 · {b.words.toLocaleString()} 字 · {b.characters} 人</div>
              <div className="bk-dir">{b.dir}</div>
            </button>
          ))}
          {open ? (
            <div className="bookcard new">
              <input
                autoFocus value={name} placeholder="书名"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { onCreate(name.trim()); setName(''); setOpen(false); } if (e.key === 'Escape') setOpen(false); }}
              />
              <div className="bk-actions">
                <button className="btn" disabled={!name.trim() || busy} onClick={() => { onCreate(name.trim()); setName(''); setOpen(false); }}>创建</button>
                <button className="btn" onClick={() => setOpen(false)}>取消</button>
              </div>
              <div className="bk-dir">会建在工作区下，带 sessions / memory / workflows</div>
            </div>
          ) : (
            <button className="bookcard new" onClick={() => setOpen(true)} disabled={busy}>
              <div className="bk-name">＋ 新建小说</div>
              <div className="bk-meta">按命名顺序排列</div>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const LS_KEY = 'novel-agent-drafts-v1';

function loadDrafts(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { return {}; }
}

function renderWithMarks(text: string, problems: Problem[]) {
  const sorted = problems.filter(p => p.severity !== 'info').sort((a, b) => a.from - b.from);
  const nodes: React.ReactNode[] = [];
  let cursor = 0; let k = 0;
  for (const p of sorted) {
    if (p.from < cursor || p.to > text.length || p.from >= p.to) continue;
    if (p.from > cursor) nodes.push(text.slice(cursor, p.from));
    nodes.push(<mark key={'m' + (k++)} data-sev={p.severity} data-pi={p.from} title={p.message}>{text.slice(p.from, p.to)}</mark>);
    cursor = p.to;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

export default function App() {
  const [data, setData] = useState<Data | null>(null);
  const [cur, setCur] = useState(0);
  const [tab, setTab] = useState<'check' | 'ctx' | 'history' | 'gen' | 'plan' | 'chat'>('plan');
  const [showErrOnly, setShowErrOnly] = useState(false);
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [toast, setToast] = useState('');
  const [diffOps, setDiffOps] = useState<DiffOp[] | null>(null);
  const [diffTitle, setDiffTitle] = useState('');
  const [plans, setPlans] = useState<{ summary: string; done: boolean }[]>([]);
  const [planDraft, setPlanDraft] = useState('');
  const saveTimer = useRef<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [backups, setBackups] = useState<{ file: string; date: string; size: number }[]>([]);
  const [view, setView] = useState<'idea' | 'write' | 'flow'>('write');
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [aiPrompt, setAiPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genText, setGenText] = useState('');
  const [genErr, setGenErr] = useState('');
  const [disabledRules, setDisabledRules] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('novel-agent-disabled-rules') || '[]'); } catch { return []; }
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [bookRules, setBookRules] = useState<Record<string, unknown>>({});
  const [leftTab, setLeftTab] = useState<'file' | 'outline'>('file');
  const [leftOpen, setLeftOpen] = useState(true);
  const [chatMsgs, setChatMsgs] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatting, setChatting] = useState(false);
  const [chatCtx, setChatCtx] = useState<{ chars: number; memory: boolean } | null>(null);
  const [shelf, setShelf] = useState<BookMeta[] | null>(null);
  const [shelfRoot, setShelfRoot] = useState('');
  const [bookBusy, setBookBusy] = useState(false);

  const enterBook = useCallback((dir: string) => {
    api.setBook?.(dir);
    setBookBusy(true);
    api.getSettings().then(setCfg).catch(() => {});
    api.getRules?.().then((r) => setBookRules(r.rules || {})).catch(() => setBookRules({}));
    api.bootstrap()
      .then((d) => { setData(d); setCur(0); setShelf(null); })
      .catch((e) => setToast('打开失败：' + (e instanceof Error ? e.message : String(e))))
      .finally(() => setBookBusy(false));
  }, []);

  const createBook = useCallback((name: string) => {
    setBookBusy(true);
    api.createBook?.(name)
      .then((m) => { setToast('已创建 ' + m.dir); enterBook(m.dir); })
      .catch((e) => setToast('创建失败：' + (e instanceof Error ? e.message : String(e))))
      .finally(() => setBookBusy(false));
  }, [enterBook]);

  useEffect(() => {
    setDrafts(loadDrafts());
    const empty: Data = { project: { name: '载入失败', words: 0 }, chapters: [], characters: [], skills: [] };
    const fromFile = () => fetch('./data.json')
      .then(r => (r.ok ? r.json() : null))
      .then(d => setData(d || empty))
      .catch(() => setData(empty));

    // 多书模式：先列书库让用户选；只有一本就直接进
    if (api.books) {
      api.books()
        .then((r) => {
          setShelfRoot(r.root);
          if (r.books.length === 1) enterBook(r.books[0].dir);
          else if (r.books.length === 0) setShelf([]);
          else setShelf(r.books);
        })
        .catch(() => { api.bootstrap().then(setData).catch(fromFile); });
    } else {
      api.getSettings().then(setCfg).catch(() => {});
      api.bootstrap().then(setData).catch(() => { setToast('读库失败，退回静态导出'); fromFile(); });
    }
  }, [enterBook]);

  useEffect(() => {
    if (!showSettings || !api) return;
    api.backupList().then(setBackups).catch(() => setBackups([]));
  }, [showSettings]);

  const ch = data?.chapters[cur];
  const content = ch ? (drafts[ch.id] ?? ch.content) : '';
  const dirty = !!(ch && drafts[ch.id] !== undefined);
  // 书的规则 > 全局设置 > 内置默认。写作偏好是书的数据，不是代码常量。
  const ruleCfg = useMemo<RuleConfig>(() => {
    const r = bookRules as Partial<RuleConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...r,
      paragraphMode: r.paragraphMode || (cfg.paragraphMode as any) || DEFAULT_CONFIG.paragraphMode,
      rhythmRun: Number(r.rhythmRun ?? cfg.rhythmRun) || DEFAULT_CONFIG.rhythmRun,
      disabled: disabledRules.length ? disabledRules : (r.disabled as string[] | undefined) || [],
    };
  }, [cfg.paragraphMode, cfg.rhythmRun, disabledRules, bookRules]);

  const toggleRule = useCallback((id: string) => {
    setDisabledRules((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem('novel-agent-disabled-rules', JSON.stringify(next)); } catch { /* 忽略 */ }
      return next;
    });
  }, []);
  const problems = useMemo(() => (ch ? check(content, ruleCfg) : []), [ch, content, ruleCfg]);
  const errs = useMemo(() => problems.filter(p => p.severity === 'error'), [problems]);
  const warns = useMemo(() => problems.filter(p => p.severity === 'warn'), [problems]);
  const shown = showErrOnly ? errs : problems;

  const sendChat = useCallback(async () => {
    const text = chatInput.trim();
    if (!text || !api.chat || chatting) return;
    const history = [...chatMsgs, { role: 'user' as const, content: text }];
    setChatMsgs([...history, { role: 'assistant', content: '' }]);
    setChatInput('');
    setChatting(true);
    try {
      await api.chat({
        chapterId: ch?.id,
        messages: history,
        maxTokens: 1500,
        onContext: (c) => setChatCtx(c),
        onToken: (t) => {
          setChatMsgs((prev) => {
            const next = prev.slice();
            const last = next[next.length - 1];
            if (last && last.role === 'assistant') next[next.length - 1] = { role: 'assistant', content: last.content + t };
            return next;
          });
        },
      });
    } catch (e) {
      setChatMsgs((prev) => {
        const next = prev.slice();
        const last = next[next.length - 1];
        if (last && last.role === 'assistant' && !last.content) {
          next[next.length - 1] = { role: 'assistant', content: '（失败）' + (e instanceof Error ? e.message : String(e)) };
        }
        return next;
      });
    } finally {
      setChatting(false);
    }
  }, [chatInput, chatMsgs, chatting, ch, api]);

  const refreshVersions = useCallback(async (id: string) => {
    if (!api) return;
    try { setVersions(await api.versions(id)); } catch { setVersions([]); }
  }, []);

  useEffect(() => {
    if (tab === 'history' && ch) refreshVersions(ch.id);
  }, [tab, ch, refreshVersions]);

  useEffect(() => {
    if (!api || !ch) { setPlans([]); setPlanDraft(''); return; }
    api.planGet(ch.id).then(rows => {
      setPlans(rows.map(r => ({ summary: r.summary, done: !!r.done })));
      setPlanDraft(rows.map(r => r.summary).join('\n'));
    }).catch(() => {});
  }, [ch, api]);

  const savePlan = useCallback(async () => {
    if (!api || !ch) return;
    const lines = planDraft.split('\n').map(s => s.trim()).filter(Boolean);
    const next = lines.map((s, i) => ({ summary: s, done: plans[i]?.done || false }));
    await api.planSet(ch.id, next);
    setPlans(next);
    setToast('章纲已保存');
    window.setTimeout(() => setToast(''), 1500);
  }, [api, ch, planDraft, plans]);

  const togglePlan = useCallback(async (i: number) => {
    if (!api || !ch) return;
    const next = plans.map((p, k) => k === i ? { ...p, done: !p.done } : p);
    setPlans(next);
    await api.planSet(ch.id, next);
  }, [api, ch, plans]);

  const onEdit = useCallback((v: string) => {
    if (!ch) return;
    const id = ch.id;
    const next = { ...drafts, [id]: v };
    setDrafts(next);
    if (api) {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      setSaving(true);
      saveTimer.current = window.setTimeout(async () => {
        try {
          await api.saveChapter(id, v, 'edit');
          // 落库成功：正文回写进内存视图，并清掉草稿标记。
          // 不清的话，下次启动 localStorage 的旧草稿会盖住库里内容。
          setData(d => (d ? {
            ...d,
            chapters: d.chapters.map(c => (c.id === id
              ? { ...c, content: v, words: (v.match(/[一-龥]/g) || []).length }
              : c))
          } : d));
          setDrafts(d => { const n = { ...d }; delete n[id]; return n; });
          setSaved(true);
          window.setTimeout(() => setSaved(false), 1200);
          if (tab === 'history') refreshVersions(id);
        } catch (e) { console.error(e); } finally { setSaving(false); }
      }, 800);
    } else {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1200);
    }
  }, [ch, drafts, tab, refreshVersions]);

  const doGenerate = useCallback(async () => {
    if (!api || !ch || generating) return;
    setGenerating(true); setGenErr(''); setGenText('');
    const prevText = content.slice(-3000);
    const chars = (data?.characters || []).slice(0, 6).map(c =>
      c.name + ' Lv' + c.level + (c.talent ? ' ' + c.talent : '') + '｜' + (c.skills || []).map(s => s.name + 'Lv' + s.level).join(' ')
    ).join('\n');
    const system = [
      '你是一部中文长篇小说的写作助手。',
      '硬规则：每段 3-6 句；禁止单句成段；禁用指代词（这个/那个/它/里面/她的/我的）；对话必须包在叙述里不许单独成行；器官直写全名不替代。',
      '风格：第一人称「我」，直白、具体、有画面，不写心理总结。'
    ].join('\n');
    const user = [
      '【本章前文】' + prevText,
      '',
      '【出场人物】' + (chars || '(无)'),
      '',
      '【任务】接着前文写下面这一段：' + (aiPrompt || '按当前情节自然推进，写 250-400 字')
    ].join('\n');
    const off = api.onChunk((d) => { setGenText(t => t + d); });
    try {
      const r = await api.generate({ system, user, maxTokens: 900 });
      setGenText(r.text || '');
    } catch (e) {
      setGenErr(String((e as Error).message || e));
    } finally {
      off(); setGenerating(false);
    }
  }, [api, ch, content, aiPrompt, generating, data]);

  const acceptGen = useCallback(() => {
    if (!genText || !ch) return;
    const merged = content + (content.endsWith('\n') ? '' : '\n\n') + genText.trim();
    onEdit(merged);
    setGenText(''); setAiPrompt('');
    setMode('preview');
  }, [genText, ch, content, onEdit]);

  const hits = useMemo(() => {
    const key = q.trim();
    if (!key || !data) return [] as { ci: number; title: string; snippet: string; pos: number }[];
    const out: { ci: number; title: string; snippet: string; pos: number }[] = [];
    data.chapters.forEach((c, ci) => {
      let i = 0;
      while (out.length < 60) {
        i = c.content.indexOf(key, i);
        if (i < 0) break;
        out.push({
          ci, title: c.title, pos: i,
          snippet: c.content.slice(Math.max(0, i - 18), i + key.length + 22).replace(/\n/g, ' '),
        });
        i += key.length;
      }
    });
    return out;
  }, [q, data]);

  const gotoHit = useCallback((h: { ci: number; pos: number }) => {
    setCur(h.ci);
    setSearchOpen(false);
    window.setTimeout(() => {
      const marks = Array.from(document.querySelectorAll('mark[data-pi]')) as HTMLElement[];
      const near = marks.find(m => Number(m.dataset.pi) >= h.pos);
      if (near) near.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 300);
  }, []);

  const jump = useCallback((from: number) => {
    const el = document.querySelector('mark[data-pi="' + from + '"]');
    if (el) (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  const openDiff = useCallback(async (vid: string, label: string) => {
    if (!api || !ch) return;
    const row = await api.versionContent(vid);
    if (!row) return;
    setDiffOps(diffLines(row.content, content));
    setDiffTitle(label);
  }, [api, ch, content]);

  const doRestore = useCallback(async (vid: string) => {
    if (!api || !ch) return;
    if (!window.confirm('回滚到这个版本？当前内容会作为新版本保留。')) return;
    try {
      const r = await api.restore(ch.id, vid);
      const id = ch.id;
      const next = { ...drafts };
      delete next[id];
      setDrafts(next);
      setData(d => (d ? {
        ...d,
        chapters: d.chapters.map(c => (c.id === id ? { ...c, content: r.content, words: r.words } : c))
      } : d));
      setToast('已回滚，' + r.words + ' 字');
      window.setTimeout(() => setToast(''), 2000);
      refreshVersions(ch.id);
    } catch (e) { console.error(e); }
  }, [ch, drafts, refreshVersions]);

  if (shelf !== null) {
    return (
      <Shelf
        books={shelf}
        root={shelfRoot}
        busy={bookBusy}
        onPick={enterBook}
        onCreate={createBook}
      />
    );
  }

  if (!data) return <div className="loading">{bookBusy ? '正在打开…' : '载入中…'}</div>;

  const words = content.replace(/[^\u4e00-\u9fa5]/g, '').length;

  return (
    <div className="app">
      <header className="top">
        <span className="proj">{data.project.name}</span>
        {api.books && (
          <button
            className="mini"
            style={{ float: 'none', marginLeft: 10 }}
            onClick={() => { api.books!().then(r => { setShelfRoot(r.root); setShelf(r.books); }).catch(() => {}); }}
          >书库</button>
        )}
        <div className="searchwrap">
          <input
            className="searchbox"
            placeholder="搜索全书  ⌘K"
            value={q}
            onChange={e => { setQ(e.target.value); setSearchOpen(true); }}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
          />
          {searchOpen && q.trim() && (
            <div className="searchres">
              <div className="hint" style={{ padding: '6px 10px' }}>{hits.length} 处匹配</div>
              {hits.slice(0, 20).map((h, i) => (
                <div key={i} className="sres" onMouseDown={() => gotoHit(h)}>
                  <div className="srt">{h.title}</div>
                  <div className="srs">…{h.snippet}…</div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="viewswitch">
          <button className={view === 'idea' ? 'on' : ''} onClick={() => setView('idea')}>构思</button>
          <button className={view === 'write' ? 'on' : ''} onClick={() => setView('write')}>写作</button>
          <button className={view === 'flow' ? 'on' : ''} onClick={() => setView('flow')}>工作流</button>
        </div>
        <div className="top-right">
          {toast && <span className="saved">{toast}</span>}
          {saving && <span className="dirty">保存中…</span>}
          {saved && <span className="saved">{api ? '已存库' : '已保存'}</span>}
          {dirty && <span className="dirty">草稿</span>}
          <span className="words">{words} 字</span>
          <button className={'btn' + (mode === 'edit' ? ' on' : '')} onClick={() => setMode(mode === 'edit' ? 'preview' : 'edit')}>
            {mode === 'edit' ? '完成' : '编辑'}
          </button>
          <button className="btn" onClick={() => setShowSettings(true)}>设置</button>
        </div>
      </header>
      {view === 'flow' ? (
        <WorkflowView chapters={data.chapters} characters={data.characters} currentChapterId={ch?.id || ''} />
      ) : view === 'idea' ? (
        <IdeaView chapters={data.chapters} currentChapterId={ch?.id || ''} />
      ) : (
      <div className="body">
        <aside className={'left' + (leftOpen ? '' : ' collapsed')}>
          <div className="left-head">
            {leftOpen && (
              <div className="left-tabs">
                <button className={leftTab === 'file' ? 'on' : ''} onClick={() => setLeftTab('file')}>文件</button>
                <button className={leftTab === 'outline' ? 'on' : ''} onClick={() => setLeftTab('outline')}>大纲</button>
              </div>
            )}
            <button className="left-toggle" title={leftOpen ? '收起侧栏' : '展开侧栏'} onClick={() => setLeftOpen(v => !v)}>
              {leftOpen ? '‹' : '›'}
            </button>
          </div>

          {leftOpen && leftTab === 'file' && (
            <div className="left-body">
              {data.chapters.map((c, i) => {
                const isDraft = drafts[c.id] !== undefined;
                return (
                  <div key={c.id} className={'fitem' + (i === cur ? ' active' : '')} onClick={() => setCur(i)} title={c.title}>
                    <span className="ficon">§</span>
                    <span className="fname">{c.title}</span>
                    <span className="fmeta">
                      {c.words}
                      {isDraft ? <b className="dft">✎</b> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {leftOpen && leftTab === 'outline' && (
            <div className="left-body">
              {!ch && <div className="empty">没有章节</div>}
              {ch && content.split(/\n\s*\n/).filter(Boolean).map((p, i) => (
                <div
                  key={i}
                  className="oitem"
                  onClick={() => {
                    const el = document.querySelectorAll('.content, .editor')[0];
                    el?.scrollIntoView({ block: 'start' });
                  }}
                  title={p}
                >
                  <span className="onum">{i + 1}</span>
                  <span className="otext">{p.slice(0, 40)}</span>
                </div>
              ))}
              {ch && plans.length > 0 && (
                <>
                  <div className="sec">章纲</div>
                  {plans.map((p, i) => (
                    <div key={'p' + i} className={'oitem plan' + (p.done ? ' done' : '')}>
                      <span className="onum">{p.done ? '✓' : '·'}</span>
                      <span className="otext">{p.summary}</span>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </aside>
        <main className="center">
          <article className="paper">
            <h1>{ch?.title}</h1>
            {mode === 'edit' ? (
              <textarea className="editor" value={content} onChange={e => onEdit(e.target.value)} spellCheck={false} />
            ) : (
              <div className="content">{renderWithMarks(content, shown)}</div>
            )}
          </article>
        </main>
        <aside className="right">
          <div className="tabs">
            <button className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}>章纲</button>
            <button className={tab === 'check' ? 'on' : ''} onClick={() => setTab('check')}>检查</button>
            <button className={tab === 'ctx' ? 'on' : ''} onClick={() => setTab('ctx')}>上下文</button>
            <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>历史</button>

            {api.chat && <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>对话</button>}
          </div>
          {tab === 'chat' && (
            <div className="panel chatpanel">
              <div className="chatctx">
                {chatCtx
                  ? '上下文 ' + chatCtx.chars + ' 字' + (chatCtx.memory ? ' · 含记忆' : ' · 无记忆')
                  : '发送后显示上下文来源'}
              </div>
              <div className="chatmsgs">
                {chatMsgs.length === 0 && (
                  <div className="empty">
                    和工作流共用同一份上下文：人物、memory/ 摘要、当前章末尾。<br />
                    问「这段怎么改」「阿青现在什么状态」都行。
                  </div>
                )}
                {chatMsgs.map((m, i) => (
                  <div key={i} className={'cm ' + m.role}>
                    <div className="cm-role">
                      {m.role === 'user' ? '我' : '助手'}
                      {m.role === 'assistant' && m.content && api.saveMemory && (
                        <button
                          className="cm-save"
                          title="写进本书 memory/，以后对话和工作流都会读到"
                          onClick={async () => {
                            try {
                              const r = await api.saveMemory!(m.content, 'chat-notes.md');
                              setToast('已存为记忆：' + r.file);
                              window.setTimeout(() => setToast(''), 1800);
                              api.getRules?.();  // 触发一次刷新
                            } catch (e) {
                              setToast('存失败：' + (e instanceof Error ? e.message : String(e)));
                            }
                          }}
                        >存为记忆</button>
                      )}
                    </div>
                    <div className="cm-body">{m.content || (chatting && i === chatMsgs.length - 1 ? '…' : '')}</div>
                  </div>
                ))}
              </div>
              <div className="chatinput">
                <textarea
                  value={chatInput}
                  placeholder="问点什么…  Enter 发送，Shift+Enter 换行"
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
                  }}
                />
                <div className="row end">
                  {chatMsgs.length > 0 && (
                    <button className="btn" onClick={() => { setChatMsgs([]); setChatCtx(null); }}>清空</button>
                  )}
                  <button className="btn on" disabled={chatting || !chatInput.trim()} onClick={sendChat}>
                    {chatting ? '生成中…' : '发送'}
                  </button>
                </div>
              </div>
            </div>
          )}
          {tab === 'plan' && (
            <div className="panel">
              <div className="sec">章纲（一行一段）</div>
              <textarea
                className="plantext"
                placeholder={'1. 河里凿冰，她先开口\n2. 之后几天她总在附近出现\n3. 谷仓碰头'}
                value={planDraft}
                onChange={e => setPlanDraft(e.target.value)}
              />
              <div className="row">
                <button className="btn" onClick={savePlan}>保存章纲</button>
                <span className="hint">{plans.filter(p => p.done).length}/{plans.length} 已完成</span>
              </div>
              {plans.length > 0 && (
                <>
                  <div className="sec">清单</div>
                  <div className="plist">
                    {plans.map((p, i) => (
                      <label key={i} className={'pitem' + (p.done ? ' done' : '')}>
                        <input type="checkbox" checked={p.done} onChange={() => togglePlan(i)} />
                        <span>{p.summary}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {tab === 'check' && (
            <div className="panel">
              <div className="insp-head">
                <span className="insp-count">问题 <b>{shown.length}</b></span>
                <span className="bad">✕ {errs.length}</span>
                <span className="warn">▲ {warns.length}</span>
                <label className="insp-filter">
                  <input type="checkbox" checked={showErrOnly} onChange={e => setShowErrOnly(e.target.checked)} />
                  只看错误
                </label>
              </div>

              {(() => {
                const grouped = groupProblems(shown);
                const byId = new Map(grouped.map((g) => [g.ruleId, g]));
                // 始终渲染全部规则：关掉的规则也要能在这里重新打开
                return RULE_CATALOG.map((meta) => {
                  const g = byId.get(meta.id);
                  const items = g ? g.items : [];
                  const off = disabledRules.includes(meta.id);
                  const open = !collapsedGroups[meta.id];
                  const sev = g ? g.severity : meta.severity;
                  return { meta, items, off, open, sev };
                }).sort((a, b) => {
                  if (!!b.items.length !== !!a.items.length) return b.items.length ? 1 : -1;
                  if (a.sev !== b.sev) return a.sev === 'error' ? -1 : 1;
                  return b.items.length - a.items.length;
                });
              })().map(({ meta, items, off, open, sev }) => (
                <div key={meta.id} className={'insp-group' + (off ? ' off' : '') + (items.length ? '' : ' zero')}>
                  <div className="insp-ghead">
                    <button
                      className="insp-caret"
                      onClick={() => setCollapsedGroups((p) => ({ ...p, [meta.id]: open }))}
                      disabled={!items.length}
                    >{items.length ? (open ? '▾' : '▸') : '·'}</button>
                    <span className={'insp-sev ' + sev}>{sev === 'error' ? '✕' : '▲'}</span>
                    <span className="insp-label" title={meta.hint}>{meta.label}</span>
                    <span className="insp-n">{items.length}</span>
                    <input
                      type="checkbox"
                      className="insp-toggle"
                      checked={!off}
                      title={off ? '已关闭这条规则' : '关闭这条规则'}
                      onChange={() => toggleRule(meta.id)}
                    />
                  </div>
                  {open && items.length > 0 && (
                    <ul className="insp-items">
                      {items.slice(0, 40).map((p, i) => (
                        <li key={i} onClick={() => jump(p.from)} title={p.message}>
                          <span className="insp-msg">{p.message}</span>
                        </li>
                      ))}
                      {items.length > 40 && <li className="insp-more">还有 {items.length - 40} 条…</li>}
                    </ul>
                  )}
                </div>
              ))}
              {shown.length === 0 && <div className="empty">没有发现问题</div>}

              <div className="insp-foot">
                已关 {disabledRules.length} 条规则
                {disabledRules.length > 0 && (
                  <button className="mini" style={{ float: 'none', marginLeft: 6 }} onClick={() => { setDisabledRules([]); localStorage.removeItem('novel-agent-disabled-rules'); }}>
                    全开
                  </button>
                )}
              </div>
            </div>
          )}
          {tab === 'ctx' && (
            <div className="panel">
              <div className="sec">人物</div>
              {data.characters.slice(0, 10).map(c => (
                <div key={c.id} className="card">
                  <div className="cname">{c.name}<span className="lv">Lv{c.level}</span></div>
                  {c.talent && <div className="tal">{c.talent}</div>}
                  <div className="skl">{(c.skills || []).map(s => s.name + 'Lv' + s.level).join(' · ')}</div>
                </div>
              ))}
            </div>
          )}
          {tab === 'history' && (
            <div className="panel">
              <div className="sec">版本（{versions.length}）</div>
              <ul className="list">
                {versions.map(v => (
                  <li key={v.id}>
                    <span className="rid">{fmtTime(v.created_at)} · {v.len} 字符</span>
                    <span className="msg">{v.note || '(无备注)'}</span>
                    <button className="mini" onClick={() => doRestore(v.id)}>回滚</button>
                    <button className="mini" onClick={() => openDiff(v.id, fmtTime(v.created_at) + ' → 当前')}>对比</button>
                  </li>
                ))}
              </ul>
              {versions.length === 0 && <div className="empty">{api ? '还没有历史版本' : '浏览器模式不支持版本历史'}</div>}
            </div>
          )}
        </aside>
      </div>
      )}
      {diffOps && (
        <div className="modal" onClick={() => setDiffOps(null)}>
          <div className="dialog wide" onClick={e => e.stopPropagation()}>
            <h3>差异 · {diffTitle}</h3>
            <div className="dstats">
              <span className="dadd">+{diffStat(diffOps).add}</span>
              <span className="ddel">−{diffStat(diffOps).del}</span>
              <span className="hint">{diffStat(diffOps).same} 行未变</span>
            </div>
            <div className="diffbox">
              {diffOps.filter(o => o.type !== 'same' || o.text.trim()).map((o, i) => (
                <div key={i} className={'dline ' + o.type}>
                  <span className="dmark">{o.type === 'add' ? '+' : o.type === 'del' ? '−' : ' '}</span>
                  <span className="dtext">{o.text || '(空行)'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {showSettings && (
        <div className="modal" onClick={() => setShowSettings(false)}>
          <div className="dialog" onClick={e => e.stopPropagation()}>
            <h3>模型设置</h3>
            <label>接口地址
              <input value={cfg.baseUrl || ''} placeholder="https://api.deepseek.com/v1"
                onChange={e => setCfg({ ...cfg, baseUrl: e.target.value })} />
            </label>
            <label>模型
              <input value={cfg.model || ''} placeholder="deepseek-chat"
                onChange={e => setCfg({ ...cfg, model: e.target.value })} />
            </label>
            <label>API Key
              <input type="password" value={cfg.apiKey || ''}
                placeholder={cfg.apiKeySet === '1' ? '已保存（留空则不修改）' : 'sk-...'}
                onChange={e => setCfg({ ...cfg, apiKey: e.target.value })} />
            </label>
            <label>段落检查模式
              <select value={cfg.paragraphMode || 'rhythm'}
                onChange={e => setCfg({ ...cfg, paragraphMode: e.target.value })}>
                <option value="rhythm">节奏（连续 3 段都短才提示，推荐）</option>
                <option value="relaxed">宽松（1–8 句）</option>
                <option value="strict">严格（3–6 句）</option>
              </select>
            </label>
            <div style={{ marginTop: 12, borderTop: '1px solid #E5E0D8', paddingTop: 10 }}>
              <div style={{ fontSize: 12, color: '#8A8070', marginBottom: 6 }}>
                数据备份（每天首次启动自动备份，保留 7 份）
              </div>
              {backups.length === 0 ? (
                <div style={{ fontSize: 12, color: '#AAA' }}>暂无备份</div>
              ) : (
                <div style={{ maxHeight: 120, overflow: 'auto' }}>
                  {backups.map(b => (
                    <div key={b.file} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 0' }}>
                      <span style={{ flex: 1 }}>{b.date}</span>
                      <span style={{ color: '#8A8070' }}>{(b.size / 1024).toFixed(0)}KB</span>
                      <button className="btn" style={{ fontSize: 11, padding: '2px 8px' }}
                        onClick={async () => {
                          if (!api) return;
                          if (!confirm('从 ' + b.date + ' 的备份恢复？当前进度会先存一份 pre-restore 副本。')) return;
                          const r = await api.backupRestore(b.file);
                          if (r.ok) {
                            alert('已恢复。安全副本：' + r.safety + '，点确定后重新载入。');
                            window.location.reload();
                          } else {
                            alert('恢复失败：' + r.error);
                          }
                        }}>恢复</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="row end">
              <button className="btn" onClick={() => setShowSettings(false)}>取消</button>
              <button className="btn on" onClick={async () => {
                if (!api) return;
                const payload: Record<string, string> = {};
                if (cfg.baseUrl) payload.baseUrl = cfg.baseUrl;
                if (cfg.model) payload.model = cfg.model;
                if (cfg.apiKey) payload.apiKey = cfg.apiKey;
                await api.setSettings(payload);
                setCfg(await api.getSettings());
                setShowSettings(false);
              }}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}