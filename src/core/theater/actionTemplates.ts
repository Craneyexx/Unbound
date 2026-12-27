/**
 * Stage 7B — Quick Action Templates & User Favorites Store (Pure TS).
 *
 * Clean TypeScript port of YueJing's `StoryActionTemplate.swift`:
 * - Built-in genre-neutral templates across 3 categories (动作神态 / 节奏推进 / 视角细节)
 * - Custom user favorites persisted via `StoragePort`
 * - Strictly local draft editing: supports `append` (preserves original draft prefix bytes,
 *   dedups exact lines without substring false positives) and `replace` modes
 * - Zero React/DOM/Capacitor imports and zero arbitrary business caps
 */

import type { StoragePort } from '@core/ports/index.js';

export type ActionTemplateCategory = 'action' | 'pacing' | 'perspective' | 'favorite';

export type ActionTemplateInsertMode = 'append' | 'replace';

export interface ActionTemplate {
  id: string;
  title: string;
  text: string;
  category: ActionTemplateCategory;
  isBuiltIn: boolean;
  updatedAt?: number;
}

export const ACTION_TEMPLATE_CATEGORY_LABELS: Record<ActionTemplateCategory, string> = {
  favorite: '我的常用收藏',
  action: '动作神态',
  pacing: '节奏推进',
  perspective: '视角细节',
};

export const BUILT_IN_ACTION_TEMPLATES: readonly ActionTemplate[] = [
  {
    id: 'tpl-observe',
    title: '观察微表情',
    text: '（停顿片刻，不动声色地观察对方的神情与细微动作）',
    category: 'action',
    isBuiltIn: true,
  },
  {
    id: 'tpl-probe',
    title: '压低声音追问',
    text: '（压低声音，不动声色地试探追问其中的隐情）',
    category: 'action',
    isBuiltIn: true,
  },
  {
    id: 'tpl-inspect',
    title: '查看状态物件',
    text: '（留意四周动静，并检查随身物件与自身当前状态）',
    category: 'action',
    isBuiltIn: true,
  },
  {
    id: 'tpl-next-morning',
    title: '推进至次日',
    text: '【推进时间至次日清晨，自然衔接当前线索与人物状态】',
    category: 'pacing',
    isBuiltIn: true,
  },
  {
    id: 'tpl-slow-detail',
    title: '放慢细写氛围',
    text: '【放慢叙事节奏，细写环境光影、肢体动作与人物心理活动】',
    category: 'pacing',
    isBuiltIn: true,
  },
  {
    id: 'tpl-leave-space',
    title: '留白待回应',
    text: '（不再多言，静静等待对方先开口回应）',
    category: 'pacing',
    isBuiltIn: true,
  },
  {
    id: 'tpl-other-pov',
    title: '补写他人反应',
    text: '【切入旁观视角，描写在场其他角色此刻的真实神态与内心想法】',
    category: 'perspective',
    isBuiltIn: true,
  },
  {
    id: 'tpl-recap-clues',
    title: '梳理眼前线索',
    text: '（在心中暗自梳理方才听闻与亲见的线索，核对其中疑点）',
    category: 'perspective',
    isBuiltIn: true,
  },
];

/**
 * Pure draft insertion contract for quick action templates:
 * - `replace`: replaces draft with normalized template text.
 * - `append`: preserves the original draft verbatim as a prefix, avoids duplicate line/block
 *   insertion without treating substrings as duplicates.
 */
export function insertActionTemplateIntoDraft(
  templateText: string,
  currentDraft: string,
  mode: ActionTemplateInsertMode,
): string {
  const addition = templateText.trim().replace(/\r\n?/g, '\n');
  if (!addition) return currentDraft;

  if (mode === 'replace') {
    return addition;
  }

  if (currentDraft.length === 0) {
    return addition;
  }

  const existingLines = currentDraft.split(/\r?\n|\r/).map((line) => line.trim());
  const block = addition
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
  const alreadyIncluded = block.includes('\n')
    ? ('\n' + existingLines.join('\n') + '\n').includes('\n' + block + '\n')
    : existingLines.some((line) => line === addition);

  if (alreadyIncluded) {
    return currentDraft;
  }

  const endsWithNewline = currentDraft.endsWith('\n') || currentDraft.endsWith('\r');
  return `${currentDraft}${endsWithNewline ? '' : '\n'}${addition}`;
}

/**
 * Derives a clean default short title from a draft string when saving current draft as favorite.
 */
export function suggestTemplateTitleFromDraft(draft: string): string {
  const singleLine = draft.trim().replace(/\s+/g, ' ');
  if (!singleLine) return '';
  const chars = Array.from(singleLine);
  return chars.length <= 12 ? singleLine : `${chars.slice(0, 12).join('')}…`;
}

const COLLECTION = 'theater_action_templates';

function normalizeFavorite(raw: unknown): ActionTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const text = typeof obj.text === 'string' ? obj.text.trim() : '';
  if (!id || !title || !text) return null;
  return {
    id,
    title,
    text,
    category: 'favorite',
    isBuiltIn: false,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
  };
}

export class ActionTemplateStore {
  constructor(private readonly storage: StoragePort) {}

  async listFavorites(): Promise<ActionTemplate[]> {
    const rows = await this.storage.list(COLLECTION);
    return rows
      .map((r) => normalizeFavorite(r.payload))
      .filter((item): item is ActionTemplate => item !== null)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  async listAll(): Promise<ActionTemplate[]> {
    const favorites = await this.listFavorites();
    return [...favorites, ...BUILT_IN_ACTION_TEMPLATES];
  }

  async saveFavorite(input: {
    id?: string;
    title: string;
    text: string;
  }): Promise<ActionTemplate> {
    const title = input.title.trim();
    const text = input.text.trim();
    if (!title || !text) {
      throw new Error('请填写收藏标题与指令内容。');
    }
    const now = Date.now();
    const id = input.id?.trim() || `tpl_fav_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const record: ActionTemplate = {
      id,
      title,
      text,
      category: 'favorite',
      isBuiltIn: false,
      updatedAt: now,
    };
    await this.storage.put(COLLECTION, id, record as unknown as Record<string, unknown>);
    return record;
  }

  async deleteFavorite(id: string): Promise<void> {
    await this.storage.remove(COLLECTION, id);
  }
}
