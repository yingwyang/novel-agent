import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/index.ts';
import type { Char, LoreEntry } from '../api/index.ts';

/**
 * 构思板块：Idea 是长期资产——人物、世界观、章纲、记忆。
 * 和「工作流」（怎么做）分开：这里改一次，所有章节与后续运行都受益。
 */
type Kind = 'char' | 'lore' | 'plan' | 'memory';

const KIND_LABEL: Record<Kind, string> = {
  char: '人物',
  lore: '世界观',
  plan: '章纲',
  memory: '记忆',
};

type ChapterLite = { id: string; title: string; ord: number };

export default function IdeaView({ chapters, currentChapterId }: {
  chapters: ChapterLite[]; currentChapterId: string;
}) {
  const [kind, setKind] = useState<Kind>('char');
  const [chars, setChars] = useState<Char[]>([]);
  const [lore, setLore] = useState<LoreEntry[]>([]);
  const [plans, setPlans] = useState<{ summary: string; done: boolean }[]>([]);
  const [memFiles, setMemFiles] = useState<{ name: string; size: number }[]>([]);
  const [memName, setMemName] = useState('');
  const [memBody, setMemBody] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [planChapter, setPlanChapter] = useState(currentChapterId);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const flash = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  const reload = useCallback(() => {
    api.characters?.().then(setChars).catch(() => setChars([]));
    api.lore?.().then(setLore).catch(() => setLore([]));
    api.memoryFiles?.().then((r) => setMemFiles(r)).catch(() => setMemFiles([]));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  useEffect(() => {
    if (kind !== 'plan' || !planChapter) return;
    api.planGet(planChapter)
      .then((rows) => setPlans(rows.map((r) => ({ summary: r.summary, done: !!r.done }))))
      .catch(() => setPlans([]));
  }, [kind, planChapter]);

  /* ── 选中项 → 草稿 ─────────────────────────────── */
  useEffect(() => {
    setDraft({});
    if (kind === 'char' && selId) {
      const c = chars.find((x) => x.id === selId);
      if (c) setDraft({
        name: c.name, level: c.level, talent: c.talent || '', note: (c as any).note || '',
        role: (c as any).role || '', age: (c as any).age ?? '', state: (c as any).state || '',
        skills: (c.skills || []).map((s) => s.name + ':' + s.level).join(' '),
      });
    }
    if (kind === 'lore' && selId) {
      const l = lore.find((x) => x.id === selId);
      if (l) setDraft({ category: l.category, title: l.title, body_md: l.body_md, tags: l.tags });
    }
    if (kind === 'memory' && selId) {
      api.readMemory?.(selId).then((txt) => { setMemName(selId); setMemBody(txt); }).catch(() => setMemBody(''));
    }
  }, [kind, selId, chars, lore]);

  const list = useMemo(() => {
    if (kind === 'char') return chars.map((c) => ({ id: c.id, title: c.name, meta: 'Lv' + c.level }));
    if (kind === 'lore') return lore.map((l) => ({ id: l.id, title: l.title, meta: l.category }));
    if (kind === 'memory') return memFiles.map((m) => ({ id: m.name, title: m.name.replace(/\.md$/, ''), meta: Math.round(m.size / 100) / 10 + 'k' }));
    if (kind === 'plan') return plans.map((p, i) => ({ id: 'p' + i, title: p.summary, meta: p.done ? '✓' : '' }));
    return [];
  }, [kind, chars, lore, memFiles, plans]);

  /* ── 保存 ──────────────────────────────────────── */
  const save = useCallback(async () => {
    setBusy(true);
    try {
      if (kind === 'char') {
        const skills = String(draft.skills || '')
          .split(/[,，\s]+/).filter(Boolean)
          .map((s) => {
            const [name, lv] = s.split(':');
            return { name: name.trim(), level: Number(lv) || 1 };
          });
        await api.saveCharacter?.({
          id: selId || undefined,
          name: String(draft.name || '').trim() || '未命名',
          level: Number(draft.level) || 1,
          talent: String(draft.talent || ''),
          note: String(draft.note || ''),
          role: String(draft.role || ''),
          age: draft.age === '' || draft.age === undefined ? undefined : Number(draft.age),
          state: String(draft.state || ''),
          skills,
        });
        reload();
        flash('已保存');
      } else if (kind === 'lore') {
        await api.saveLore?.({
          id: selId || undefined,
          category: String(draft.category || '未分类'),
          title: String(draft.title || '').trim() || '未命名',
          body_md: String(draft.body_md || ''),
          tags: String(draft.tags || ''),
        });
        reload();
        flash('已保存');
      } else if (kind === 'memory') {
        await api.saveMemoryFile?.(memName || 'notes.md', memBody);
        reload();
        flash('已保存');
      } else if (kind === 'plan') {
        await api.planSet(planChapter, plans);
        flash('章纲已保存');
      }
    } catch (e) {
      flash('保存失败：' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [kind, draft, selId, memName, memBody, planChapter, plans, reload, flash]);

  const remove = useCallback(async () => {
    if (!selId) return;
    if (!window.confirm('确定删除？')) return;
    setBusy(true);
    try {
      if (kind === 'char') await api.deleteCharacter?.(selId);
      if (kind === 'lore') await api.deleteLore?.(selId);
      setSelId(null);
      reload();
      flash('已删除');
    } catch (e) {
      flash('删除失败：' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [kind, selId, reload, flash]);

  const addNew = useCallback(() => {
    setSelId(null);
    setDraft(kind === 'char' ? { name: '', level: 1, talent: '', note: '', role: '', age: '', state: '', skills: '' }
      : kind === 'lore' ? { category: '未分类', title: '', body_md: '', tags: '' }
      : kind === 'memory' ? { name: '' }
      : {});
    if (kind === 'memory') { setMemName('notes.md'); setMemBody(''); }
  }, [kind]);

  return (
    <div className="idea">
      <aside className="idea-left">
        <div className="idea-kinds">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setSelId(null); }}>
              {KIND_LABEL[k]}
              {k === 'char' ? ' (' + chars.length + ')' : k === 'lore' ? ' (' + lore.length + ')' : k === 'memory' ? ' (' + memFiles.length + ')' : ''}
            </button>
          ))}
        </div>

        {kind === 'plan' && (
          <select className="wfsel" style={{ margin: '6px 8px' }} value={planChapter} onChange={(e) => setPlanChapter(e.target.value)}>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        )}

        <div className="idea-list">
          {kind !== 'plan' && (
            <button className="idea-add" onClick={addNew}>＋ 新建{KIND_LABEL[kind]}</button>
          )}
          {list.map((it) => (
            <div
              key={it.id}
              className={'idea-item' + (selId === it.id ? ' active' : '')}
              onClick={() => { setSelId(it.id); if (kind === 'memory') setMemName(it.id); }}
            >
              <span className="idea-title">{it.title}</span>
              <span className="idea-meta">{it.meta}</span>
            </div>
          ))}
          {list.length === 0 && <div className="empty">还没有{KIND_LABEL[kind]}</div>}
        </div>
      </aside>

      <main className="idea-main">
        {(kind === 'char' || kind === 'lore') && (
          <div className="idea-form">
            {kind === 'char' && (
              <>
                <label>名字<input value={String(draft.name ?? '')} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
                <label>等级<input type="number" value={String(draft.level ?? 1)} onChange={(e) => setDraft({ ...draft, level: Number(e.target.value) })} /></label>
                <label>身份 / 关系<input value={String(draft.role ?? '')} onChange={(e) => setDraft({ ...draft, role: e.target.value })} placeholder="父亲 / 货郎 / 村长 / 学徒" /></label>
                <label>年龄<input type="number" value={String(draft.age ?? '')} onChange={(e) => setDraft({ ...draft, age: e.target.value === '' ? '' : Number(e.target.value) })} placeholder="写正文时的硬约束" /></label>
                <label>当前状态<input value={String(draft.state ?? '')} onChange={(e) => setDraft({ ...draft, state: e.target.value })} placeholder="在哪、知道什么、和主角什么关系" /></label>
                <label>天赋<input value={String(draft.talent ?? '')} onChange={(e) => setDraft({ ...draft, talent: e.target.value })} /></label>
                <label>备注<textarea rows={2} value={String(draft.note ?? '')} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
                <label>技能（名字:等级，空格分隔）<textarea rows={2} value={String(draft.skills ?? '')} onChange={(e) => setDraft({ ...draft, skills: e.target.value })} placeholder="斧术:5 剑术:4" /></label>
              </>
            )}
            {kind === 'lore' && (
              <>
                <label>分类<input value={String(draft.category ?? '')} onChange={(e) => setDraft({ ...draft, category: e.target.value })} placeholder="地理 / 行当 / 势力" /></label>
                <label>标题<input value={String(draft.title ?? '')} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
                <label>正文<textarea rows={8} value={String(draft.body_md ?? '')} onChange={(e) => setDraft({ ...draft, body_md: e.target.value })} /></label>
                <label>标签（逗号分隔）<input value={String(draft.tags ?? '')} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="地理,镇" /></label>
              </>
            )}
            <div className="idea-actions">
              <button className="btn on" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
              {selId && <button className="btn" onClick={remove} disabled={busy}>删除</button>}
              {toast && <span className="hint">{toast}</span>}
            </div>
          </div>
        )}

        {kind === 'plan' && (
          <div className="idea-form">
            <label>章纲（一行一段，工作流的「读段落清单」读这里）
              <textarea
                rows={14}
                value={plans.map((p) => p.summary).join(String.fromCharCode(10))}
                onChange={(e) => setPlans(e.target.value.split(String.fromCharCode(10)).map((s) => ({ summary: s, done: false })).filter((p) => p.summary.trim()))}
              />
            </label>
            <div className="idea-actions">
              <button className="btn on" onClick={save} disabled={busy}>保存章纲</button>
              <span className="hint">{plans.length} 段</span>
              {toast && <span className="hint">{toast}</span>}
            </div>
          </div>
        )}

        {kind === 'memory' && (
          <div className="idea-form">
            <label>文件名<input value={memName} onChange={(e) => setMemName(e.target.value)} placeholder="notes.md" /></label>
            <label>内容（对话与工作流共用的上下文）
              <textarea rows={16} value={memBody} onChange={(e) => setMemBody(e.target.value)} />
            </label>
            <div className="idea-actions">
              <button className="btn on" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
              {toast && <span className="hint">{toast}</span>}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
