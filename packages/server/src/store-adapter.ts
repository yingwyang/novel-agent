import type { DataSource, Chapter, Character, Skill, LoreEntry, OutlineNode, Term } from '@novel-agent/core';
import type { Store } from '@novel-agent/store';

/**
 * store → core 的 DataSource 接口。
 *
 * 这是整个系统里**唯一**的一处适配：core 定义抽象，store 给实现，
 * 服务把两者接起来。别的地方不许再写第二份 DataSource。
 */
export type MemorySink = (file: string, text: string, mode: 'append' | 'overwrite') => void;

export function storeToDataSource(store: Store, memorySink?: MemorySink): DataSource {
  return {
    async getChapter(id: string): Promise<Chapter | null> {
      const c = store.getChapter(id);
      return c ? { id: c.id, title: c.title, content: c.content, ord: c.ord } : null;
    },

    async getPrevChapters(chapterId: string, maxChars: number): Promise<string> {
      const list = store.bootstrap().chapters;
      const i = list.findIndex((c) => c.id === chapterId);
      if (i <= 0) return '';
      // 取前两章，够 composeContext 裁剪用；不要全书拼接
      const picks = list.slice(Math.max(0, i - 2), i);
      const texts: string[] = [];
      for (const c of picks) {
        const full = store.getChapter(c.id);
        if (full) texts.push(full.content);
      }
      return texts.join(String.fromCharCode(10)).slice(-maxChars);
    },

    async getCharacters(selector: string): Promise<Character[]> {
      return store.getCharacters(selector === 'on_stage' ? 'on_stage' : 'all') as unknown as Character[];
    },

    async getSkillsFor(characters: Character[]): Promise<Skill[]> {
      return store.getSkillsFor(characters as unknown as never[]) as unknown as Skill[];
    },

    async getLore(tags: string[]): Promise<LoreEntry[]> {
      return store.getLore(Array.isArray(tags) ? tags : []) as unknown as LoreEntry[];
    },

    async getOutline(chapterId: string): Promise<OutlineNode | null> {
      const plans = store.getPlans(chapterId);
      if (!plans.length) return null;
      return { id: chapterId, title: '章纲', body: '', plan: plans };
    },

    async getGlossary(): Promise<Term[]> {
      // 术语表不在这一版的数据模型里；readStyle 会退回内置规则
      return [];
    },

    async writeChapter(chapterId: string, text: string, mode: 'append' | 'replace'): Promise<void> {
      if (mode === 'replace') store.saveChapter(chapterId, text, 'workflow');
      else store.appendChapter(chapterId, text);
    },

    async appendParagraph(chapterId: string, text: string, separator?: string) {
      const r = store.appendChapter(chapterId, text, separator);
      return { totalWords: r.totalWords };
    },

    async markPlanDone(chapterId: string, index: number): Promise<void> {
      store.markPlanDone(chapterId, index);
    },

    async writeMemory(file: string, text: string, mode: 'append' | 'overwrite'): Promise<void> {
      // 实际写入由 server 注入的 memorySink 完成——adapter 只认识 db，不碰文件系统
      if (!memorySink) throw new Error('当前宿主未配置文件记忆');
      memorySink(file, text, mode);
    },
  };
}
