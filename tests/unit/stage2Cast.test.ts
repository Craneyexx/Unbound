import { describe, expect, it } from 'vitest';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { forkSessionAtTurn } from '@core/theater/branchGraph.js';
import {
  APPEARANCE_FIELDS,
  addCastRelationship,
  commitCastDossier,
  createCastDossier,
  describeAppearanceLock,
  isAppearanceLocked,
  removeCastRelationship,
  updateCastAppearance,
} from '@core/theater/castDossier.js';
import {
  formatFocusedSpeakerPromptBlock,
  getPresentCastMembers,
} from '@core/theater/groupTheater.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function sessionFixture(): TheaterSession {
  return {
    id: 'stage-two',
    title: '信号盲区',
    userName: '旅人',
    characterName: '记录员',
    persona: '',
    presetId: DEFAULT_UNBOUND_PRESET.id,
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
    messages: [
      {
        id: 'opening',
        name: '记录员',
        role: 'assistant',
        content: '灯灭了。',
        swipes: ['灯灭了。'],
        swipeIndex: 0,
        createdAt: 1,
      },
    ],
  };
}

describe('阶段 2 人物工作室', () => {
  it('inherits the legacy total lock, keeps locked blanks and protects locks from automatic changes', () => {
    const old = createCastDossier({
      name: '南星',
      appearance: { locked: true, hair: '黑发', outfit: '深蓝外套' },
    });
    expect(old.appearance.fieldLocks).toBeUndefined();
    const partial = updateCastAppearance(old, { fieldLocks: { outfit: false } }, true);
    expect(APPEARANCE_FIELDS.filter((k) => isAppearanceLocked(partial.appearance, k))).toEqual([
      'hair',
      'eyes',
      'build',
      'face',
      'props',
    ]);
    expect(describeAppearanceLock(partial.appearance)).toContain('发色与发型');
    expect(describeAppearanceLock(partial.appearance)).not.toContain('当前穿搭');
    const auto = updateCastAppearance(partial, {
      hair: '短发',
      eyes: '蓝',
      outfit: '雨衣',
      locked: false,
      fieldLocks: { hair: false },
    });
    expect(auto.appearance).toMatchObject({ hair: '黑发', eyes: '', outfit: '雨衣' });
    expect(isAppearanceLocked(auto.appearance, 'hair')).toBe(true);
    const manual = updateCastAppearance(auto, { hair: '短发', locked: true }, true);
    expect(manual.appearance.hair).toBe('短发');
    expect(describeAppearanceLock(manual.appearance)).toBe('已锁定，严禁擅改');
    expect(
      describeAppearanceLock(updateCastAppearance(manual, { locked: false }, true).appearance),
    ).toBe('');
    expect(old.appearance.outfit).toBe('深蓝外套');
  });

  it('retains ID-backed relationships through edits, namesakes and a branch-local rename', () => {
    const target = createCastDossier({ name: '月' });
    const other = createCastDossier({ name: '月' });
    const initial = createCastDossier({ name: '日', appearance: { fieldLocks: { eyes: false } } });
    const rel = {
      targetCastId: target.id,
      targetName: target.name,
      label: '同事',
      note: '共同值夜',
    };
    const first = addCastRelationship(initial, rel);
    const id = first.relationships[0].id;
    const changed = addCastRelationship(first, { ...rel, label: '搭档' }, id);
    expect(changed.relationships).toHaveLength(1);
    expect(changed.relationships[0]).toMatchObject({ id, label: '搭档' });
    expect(addCastRelationship(changed, { ...rel, targetCastId: changed.id })).toBe(changed);
    const named = addCastRelationship(changed, { ...rel, targetCastId: null });
    const parent = { ...sessionFixture(), castDossiers: [named, target, other] };
    const fork = forkSessionAtTurn(parent, 0);
    const updated = commitCastDossier(fork, { ...target, name: '澜', presence: 'away' });
    expect(updated.castDossiers![0].relationships.map((r) => r.targetName)).toEqual(['澜', '月']);
    expect(updated.castDossiers![0].appearance.fieldLocks).not.toBe(
      parent.castDossiers[0].appearance.fieldLocks,
    );
    expect(parent.castDossiers[0].relationships[0].targetName).toBe('月');
    expect(removeCastRelationship(updated.castDossiers![0], id).relationships).toHaveLength(1);
    expect(parent.castDossiers[0].relationships).toHaveLength(2);
  });

  it('passes the branch profile and knowledge boundary to the prompt, respects pure mode and releases an invalid speaker', () => {
    const person = createCastDossier({
      name: '星野',
      roleTag: '导航员',
      personality: '仔细',
      speakingStyle: '报数时慢读',
      goal: '找到失联的航标',
      knownFacts: ['灯灭过一次'],
      knowledgeBoundary: '不知停电原因',
      appearance: { eyes: '深灰', fieldLocks: { outfit: false } },
    });
    const original = {
      ...sessionFixture(),
      castDossiers: [person],
      activeSpeakerCastId: person.id,
    };
    const prompt = (pureTavernMode: boolean) =>
      assembleTheaterPrompt({
        ...original,
        preset: DEFAULT_UNBOUND_PRESET,
        worldBooks: [],
        regexScripts: [],
        history: original.messages,
        pureTavernMode,
        globalVars: {},
      })
        .messages.map((m) => m.content)
        .join('\n');
    const normal = prompt(false);
    const pure = prompt(true);
    for (const term of [
      '仔细',
      '报数时慢读',
      '找到失联的航标',
      '灯灭过一次',
      '不知停电原因',
      '深灰',
      '本轮指定主讲角色',
    ]) {
      expect(normal).toContain(term);
      expect(pure).not.toContain(term);
    }
    for (const invalid of [
      { ...person, presence: 'unknown' as const },
      { ...person, presence: 'away' as const },
      { ...person, lifeStatus: 'deceased' as const },
    ]) {
      const updated = commitCastDossier(original, invalid);
      expect(updated.activeSpeakerCastId).toBeNull();
      expect(getPresentCastMembers(updated.castDossiers)).toEqual([]);
      expect(formatFocusedSpeakerPromptBlock(updated.castDossiers, person.id)).toBe('');
      expect(original.activeSpeakerCastId).toBe(person.id);
    }
  });
});
