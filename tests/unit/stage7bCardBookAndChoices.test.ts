import { describe, expect, it } from 'vitest';
import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import {
  ActionTemplateStore,
  BUILT_IN_ACTION_TEMPLATES,
  insertActionTemplateIntoDraft,
  suggestTemplateTitleFromDraft,
} from '@core/theater/actionTemplates.js';
import {
  applyCastBondShift,
  describeFavorabilityDelta,
  FAVORABILITY_TIER_META,
  formatCastBondPromptLine,
  getCastFavorabilityTier,
  getRecentBondShift,
  removeCastBondHistoryEntry,
  stepFavorabilityTier,
} from '@core/theater/castBondLogic.js';
import {
  cloneCastListForFork,
  createCastDossier,
  formatCastDossierPromptBlock,
} from '@core/theater/castDossier.js';
import {
  extractTurnChoiceBlock,
  personalizeChoiceList,
} from '@core/theater/choiceBlockParser.js';
import {
  applyCastReviewResult,
  buildCastReviewMessages,
  formatCastReviewSummaryMessage,
  parseCastReviewJson,
} from '@core/theater/castReview.js';
import {
  applyPersonaToSession,
  formatPersonaPromptText,
  PersonaStore,
  unbindSessionPersona,
} from '@core/theater/personaStore.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';

function createMemoryStorage(): StoragePort {
  const cols = new Map<string, Map<string, StorageRecord>>();
  return {
    backendKind: 'memory',
    async init() {},
    async get(collection, id) {
      return cols.get(collection)?.get(id) ?? null;
    },
    async put(collection, id, payload) {
      let col = cols.get(collection);
      if (!col) {
        col = new Map();
        cols.set(collection, col);
      }
      const record: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      col.set(id, record);
      return record;
    },
    async remove(collection, id) {
      cols.get(collection)?.delete(id);
    },
    async list(collection) {
      return Array.from(cols.get(collection)?.values() ?? []);
    },
    async count(collection) {
      return cols.get(collection)?.size ?? 0;
    },
  };
}

function makeDummySession(): TheaterSession {
  const now = Date.now();
  return {
    id: 'session_7b_test',
    title: '测试剧场',
    userName: '你',
    characterName: '林素衣',
    persona: '',
    presetId: DEFAULT_UNBOUND_PRESET.id,
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    messages: [],
    localVars: {},
    createdAt: now,
    updatedAt: now,
  };
}

describe('Stage 7B — Cast Dynamic Bond & Favorability Logic', () => {
  it('steps tiers safely within bounds and records chronological bond shifts', () => {
    expect(stepFavorabilityTier('hostile', -1)).toBe('hostile');
    expect(stepFavorabilityTier('stranger', 2)).toBe('trusted');
    expect(stepFavorabilityTier('intimate', 3)).toBe('intimate');
    expect(describeFavorabilityDelta('wary', 'friendly')).toContain('升温');
    expect(describeFavorabilityDelta('trusted', 'wary')).toContain('降温');

    const base = createCastDossier({ name: '林素衣', roleTag: '同行调查员' });
    expect(getCastFavorabilityTier(base)).toBe('stranger');
    expect(formatCastBondPromptLine(base)).toBe('');

    const shifted1 = applyCastBondShift(base, {
      nextTier: 'friendly',
      reason: '在浓雾走廊中替她挡下异响试探',
      impression: '冷静可靠，关键时刻不乱阵脚',
      turnIndex: 3,
      now: 1000,
    });
    expect(shifted1.favorabilityTier).toBe('friendly');
    expect(shifted1.bondHistory).toHaveLength(1);
    expect(getRecentBondShift(shifted1)?.reason).toBe('在浓雾走廊中替她挡下异响试探');

    const shifted2 = applyCastBondShift(shifted1, {
      nextTier: 'trusted',
      reason: '把真正的旧钥匙交给她保管',
      impression: '可以托付后背的搭档',
      turnIndex: 7,
      now: 2000,
    });
    expect(shifted2.bondHistory).toHaveLength(2);
    expect(shifted2.bondHistory?.[0].currentTier).toBe('trusted');
    expect(shifted2.bondHistory?.[1].currentTier).toBe('friendly');

    const promptBlock = formatCastDossierPromptBlock([shifted2], 'roleplay');
    expect(promptBlock).toContain('对主角好感羁绊：信任');
    expect(promptBlock).toContain('可以托付后背的搭档');
    expect(promptBlock).toContain('第 7 幕');

    // Fork cloning isolates bondHistory completely
    const cloned = cloneCastListForFork([shifted2]);
    cloned[0].bondHistory![0].reason = '已修改分支原因';
    expect(shifted2.bondHistory?.[0].reason).toBe('把真正的旧钥匙交给她保管');

    // Remove single history item
    const cleaned = removeCastBondHistoryEntry(shifted2, shifted2.bondHistory![0].id);
    expect(cleaned.bondHistory).toHaveLength(1);
    expect(FAVORABILITY_TIER_META[cleaned.favorabilityTier!].displayTitle).toBe('信任');
  });
});

describe('Stage 7B — Quick Action Templates & Draft Insertion', () => {
  it('preserves original draft bytes on append, avoids duplicate lines, and supports replace', () => {
    const rawDraft = '  先停在门口听动静  ';
    const tpl = BUILT_IN_ACTION_TEMPLATES[0].text;
    const appended = insertActionTemplateIntoDraft(tpl, rawDraft, 'append');
    expect(appended.startsWith(rawDraft)).toBe(true);
    expect(appended).toBe(`${rawDraft}\n${tpl}`);

    // Re-inserting exact same template is idempotent
    expect(insertActionTemplateIntoDraft(tpl, appended, 'append')).toBe(appended);

    // Substring match must NOT be treated as duplicate
    const subDraft = '观察对方的神情';
    const withFull = insertActionTemplateIntoDraft(tpl, subDraft, 'append');
    expect(withFull).toBe(`${subDraft}\n${tpl}`);

    // Replace mode replaces cleanly
    expect(insertActionTemplateIntoDraft(tpl, rawDraft, 'replace')).toBe(tpl);
    expect(suggestTemplateTitleFromDraft('  推开虚掩的旧木门，先看地上的脚印  ')).toContain('推开虚掩的旧木门');
  });

  it('persists custom favorites via StoragePort without arbitrary length caps', async () => {
    const store = new ActionTemplateStore(createMemoryStorage());
    const longInstruction = '【长指令测试】' + '细写风声与雨意。'.repeat(120);
    const saved = await store.saveFavorite({
      title: '长氛围慢写',
      text: longInstruction,
    });
    expect(saved.text).toBe(longInstruction);

    const all = await store.listAll();
    expect(all[0].id).toBe(saved.id);
    expect(all.length).toBe(BUILT_IN_ACTION_TEMPLATES.length + 1);

    await store.deleteFavorite(saved.id);
    expect(await store.listFavorites()).toHaveLength(0);
  });
});

describe('Stage 7B — Multi-Persona Management & Per-Session Binding', () => {
  it('stores personas, enforces single default, and applies isolated binding to a session', async () => {
    const store = new PersonaStore(createMemoryStorage());
    const p1 = await store.savePersona({
      name: '沈砚',
      title: '档案室值夜人',
      description: '随身带一只停在三点零五分的怀表，习惯用铅笔记录异常。',
      appearance: '黑框眼镜、深灰长风衣',
      isDefault: true,
    });
    const p2 = await store.savePersona({
      name: '陆轻舟',
      title: '游方剑客',
      description: '寡言少语，剑鞘缠着旧红绳。',
      isDefault: true,
    });

    const list = await store.listPersonas();
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe(p2.id);
    expect(list[0].isDefault).toBe(true);
    expect(list.find((item) => item.id === p1.id)?.isDefault).toBe(false);

    const session = makeDummySession();
    const bound = applyPersonaToSession(session, p1);
    expect(bound.activePersonaId).toBe(p1.id);
    expect(bound.userName).toBe('沈砚');
    expect(bound.persona).toBe(formatPersonaPromptText(p1));
    expect(session.userName).toBe('你');

    const detached = unbindSessionPersona(bound);
    expect(detached.activePersonaId).toBeNull();
    expect(detached.userName).toBe('沈砚');

    await store.deletePersona(p2.id);
    expect(await store.listPersonas()).toHaveLength(1);
  });
});

describe('Stage 7B — Interactive Choice Block Parser (<options> / <small> / numbered)', () => {
  it('extracts <options> and <small> blocks cleanly while stripping only choice blocks from display prose', () => {
    const raw = [
      '雨丝敲打着走廊尽头的破窗，灯光忽明忽暗。',
      '',
      '<options>',
      '请选择下一步行动：',
      '1. 举起手电照向三楼楼梯拐角',
      '2. 压低声音向 {{char}} 确认刚才的敲门次数',
      '3. 让 {{user}} 先退回教室锁好后门',
      '</options>',
    ].join('\n');

    const res = extractTurnChoiceBlock(raw, { userName: '沈砚', characterName: '林素衣' });
    expect(res.sourceKind).toBe('tag');
    expect(res.prose).toBe('雨丝敲打着走廊尽头的破窗，灯光忽明忽暗。');
    expect(res.tips).toBe('请选择下一步行动：');
    expect(res.choices).toEqual([
      '举起手电照向三楼楼梯拐角',
      '压低声音向 林素衣 确认刚才的敲门次数',
      '让 沈砚 先退回教室锁好后门',
    ]);
  });

  it('extracts <small> emoji-numbered blocks and preserves interactive HTML controls verbatim', () => {
    const smallChoices = [
      '她把半截蜡烛递了过来。',
      '<small>提示：注意火苗颜色',
      '1️⃣ 接过蜡烛并检查烛芯',
      '2️⃣ 拒绝接手，请她先走在前面',
      '</small>',
    ].join('\n');
    const parsed = extractTurnChoiceBlock(smallChoices);
    expect(parsed.sourceKind).toBe('tag');
    expect(parsed.prose).toBe('她把半截蜡烛递了过来。');
    expect(parsed.choices).toEqual(['接过蜡烛并检查烛芯', '拒绝接手，请她先走在前面']);
    expect(parsed.tips).toContain('注意火苗颜色');

    const htmlCard = '正文中嵌入卡片：\n<small><button onclick="go()">点击展开状态栏</button></small>';
    const untouched = extractTurnChoiceBlock(htmlCard);
    expect(untouched.choices).toEqual([]);
    expect(untouched.prose).toBe(htmlCard);
  });

  it('ignores tags inside <think>, code fences, and inline code', () => {
    const masked = [
      '<think><options>1. 思考里的假选项\n2. 不该被提取</options></think>',
      '```html\n<options>1. 代码块示例\n2. 也不该提取</options>\n```',
      '正文里提到了 `<small>1. 行内代码</small>`。',
      '真正的剧情到此结束。',
    ].join('\n');
    const res = extractTurnChoiceBlock(masked);
    expect(res.choices).toEqual([]);
    expect(res.sourceKind).toBe('none');
  });

  it('extracts trailing numbered lists without deleting them from prose', () => {
    const raw = [
      '门后传来两声短促的叩响，空气瞬间冷了下来。',
      '可选行动：',
      '1. 贴近门缝倾听外面的脚步声',
      '2. 直接拉开反锁的铁门迎面查看',
    ].join('\n');
    const res = extractTurnChoiceBlock(raw);
    expect(res.sourceKind).toBe('numbered');
    expect(res.prose).toBe(raw);
    expect(res.choices).toEqual([
      '贴近门缝倾听外面的脚步声',
      '直接拉开反锁的铁门迎面查看',
    ]);
    expect(personalizeChoiceList(['询问<char>对<user>的看法'], { userName: '沈砚', characterName: '林素衣' })).toEqual([
      '询问林素衣对沈砚的看法',
    ]);
  });
});

describe('Stage 7B — AI Cast Review & Dynamic Bond Sync (YueJing StoryCastReview Parity)', () => {
  it('filters invalid locations/protagonist/minor extras, preserves locked appearance, upgrades true name, and records bond shifts', () => {
    const existing = createCastDossier({
      name: '红衣少女',
      roleTag: '未知来客',
      origin: 'story',
      appearance: {
        hair: '及腰黑发',
        outfit: '旧式暗红风衣',
        locked: true,
      },
    });
    const session: TheaterSession = {
      ...makeDummySession(),
      userName: '沈砚',
      castDossiers: [existing],
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          name: '叙事者',
          content:
            '前门走进来的不是班主任，而是拿着一摞理综模拟卷的王珊珊。杨间手持手机，神情沉静。红衣少女低声道出自己真名其实是林素衣。',
          swipes: [
            '前门走进来的不是班主任，而是拿着一摞理综模拟卷的王珊珊。杨间手持手机，神情沉静。红衣少女低声道出自己真名其实是林素衣。',
          ],
          swipeIndex: 0,
          createdAt: 1000,
        },
      ],
    };

    const msgs = buildCastReviewMessages(session);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].content).toContain('严禁误报');
    expect(msgs[1].content).toContain('红衣少女');

    const rawAiJson = [
      '<think>核对出场角色与好感变动</think>',
      '```json',
      JSON.stringify({
        cast: [
          { name: '前门', importance: 'major', present: true },
          { name: '沈砚', importance: 'major', present: true },
          { name: '围观路人', importance: 'minor', present: true },
          {
            name: '杨间',
            importance: 'major',
            present: true,
            roleTag: '高三学生',
            personality: '沉静警觉',
            appearance: { props: '手机' },
            favorabilityTier: 'wary',
            favorabilityImpression: '保持审慎观察',
            favorabilityReason: '初见试探尚未卸下防备',
          },
          {
            id: existing.id,
            name: '林素衣',
            importance: 'major',
            present: true,
            appearance: { outfit: '试图篡改已锁定穿搭' },
            favorabilityTier: 'trusted',
            favorabilityImpression: '愿意报出真名托付线索',
            favorabilityReason: '主动向主角揭示真名',
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseCastReviewJson(rawAiJson, { protagonistNames: ['沈砚'] });
    // "前门" & protagonist "沈砚" must be filtered out
    expect(parsed.cast.map((c) => c.name)).toEqual(['围观路人', '杨间', '林素衣']);

    const { nextSession, summary } = applyCastReviewResult(session, parsed, {
      turnIndex: 1,
      now: 5000,
    });

    // Minor extra "围观路人" skipped; "杨间" created; "红衣少女" upgraded in-place to "林素衣"
    expect(summary.added).toEqual(['杨间']);
    expect(summary.updated).toEqual(['林素衣']);
    expect(summary.bondShifts).toHaveLength(2);
    expect(formatCastReviewSummaryMessage(summary)).toContain('新建 杨间');

    const lin = nextSession.castDossiers!.find((p) => p.id === existing.id)!;
    expect(lin.name).toBe('林素衣');
    expect(lin.aliases).toContain('红衣少女');
    // Locked appearance MUST remain untouched (anti-OOC iron rule)
    expect(lin.appearance.outfit).toBe('旧式暗红风衣');
    expect(lin.favorabilityTier).toBe('trusted');
    expect(lin.bondHistory?.[0].reason).toBe('主动向主角揭示真名');

    const yang = nextSession.castDossiers!.find((p) => p.name === '杨间')!;
    expect(yang.appearance.props).toBe('手机');
    expect(yang.favorabilityTier).toBe('wary');
  });
});
