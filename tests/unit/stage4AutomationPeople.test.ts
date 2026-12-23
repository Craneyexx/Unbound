import { describe, expect, it } from 'vitest';
import { createCastDossier, type CastDossier } from '@core/theater/castDossier.js';
import { adoptPerson, suggestPeople } from '@core/theater/peopleSuggestions.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function stage(content: string, castDossiers: CastDossier[] = []): TheaterSession {
  return {
    id: 'branch',
    title: '此岸',
    userName: '林熙',
    characterName: '叙事者',
    persona: '',
    presetId: 'p',
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    messages: [
      {
        id: 'reply',
        role: 'assistant',
        name: '叙事者',
        content,
        swipes: [content, '其他候选人走来。'],
        swipeIndex: 0,
        createdAt: 1,
        reasoning: '思考中有人走来。',
      },
    ],
    localVars: {},
    createdAt: 0,
    updatedAt: 1,
    castDossiers,
  };
}

describe('Stage 4 · local people suggestions from committed visible prose', () => {
  it('uses verbatim evidence and only adds a dossier after explicit acceptance', () => {
    const prose = '林汐身穿青色风衣，走进大厅。';
    const session = stage(prose);
    const [draft] = suggestPeople(session);
    expect(draft).toMatchObject({
      name: '林汐',
      evidence: prose,
      appearance: { outfit: '青色风衣' },
    });
    expect(session.castDossiers).toHaveLength(0);
    const next = adoptPerson(session, draft);
    expect(next.castDossiers).toMatchObject([
      {
        name: '林汐',
        origin: 'story',
        appearance: { outfit: '青色风衣', locked: true },
      },
    ]);
    expect(next.messages).toBe(session.messages);
    expect(session.castDossiers).toHaveLength(0);
    expect(suggestPeople(next)).toHaveLength(0);
    expect(() => adoptPerson(next, draft)).toThrow();
  });

  it('keeps all supported fields separate and stops at the next explicit subject', () => {
    const session = stage(
      '林汐走进大厅，身披大衣，发色是暗红色，瞳色呈灰蓝，脸上有雀斑，身形修长，手持纸伞，颜晖穿着衬衫。',
    );
    const [first, second] = suggestPeople(session);
    expect(first.appearance).toEqual({
      hair: '暗红色',
      eyes: '灰蓝',
      face: '雀斑',
      build: '修长',
      outfit: '大衣',
      props: '纸伞',
    });
    expect(second.name).toBe('颜晖');
    expect(second.appearance).toEqual({ outfit: '衬衫' });
  });

  it('matches unambiguous aliases, preserves locked blank fields and changes only accepted unlocked values', () => {
    const person = createCastDossier({
      name: '林汐',
      aliases: ['小汐'],
      appearance: {
        hair: '乌黑',
        outfit: '旧衣',
        fieldLocks: { outfit: false },
      },
    });
    const session = stage('小汐换上深蓝外套，发色变成银白。林汐手持旧地图。', [person]);
    const drafts = suggestPeople(session);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ name: '林汐', castId: person.id, locked: ['hair', 'props'] });
    expect(drafts[0].evidence).toContain('林汐手持旧地图。');
    const next = adoptPerson(session, drafts[0]);
    expect(next.castDossiers).toMatchObject([
      {
        id: person.id,
        appearance: { hair: '乌黑', outfit: '深蓝外套', props: '' },
      },
    ]);
    expect(person.appearance.outfit).toBe('旧衣');
    expect(next.castDossiers![0].appearance.fieldLocks).toEqual(person.appearance.fieldLocks);
  });

  it('never updates an all-locked appearance, even if a forged change is passed in', () => {
    const session = stage('林汐换上了红色外套。', [createCastDossier({ name: '林汐' })]);
    const [hint] = suggestPeople(session);
    expect(hint.locked).toEqual(['outfit']);
    expect(() => adoptPerson(session, { ...hint, locked: [] })).toThrow(/锁定/);
    expect(session.castDossiers![0].appearance.outfit).toBe('');
  });

  it('does not create duplicates or select one of two people with the same name or alias', () => {
    const duplicate = createCastDossier({ name: '林汐' });
    for (const second of [
      createCastDossier({ name: '林汐' }),
      createCastDossier({ name: '安', aliases: ['林汐'] }),
    ]) {
      expect(suggestPeople(stage('林汐穿着黑外套。', [duplicate, second]))).toEqual([]);
    }
  });

  it('avoids unseen candidates, optional protocols, reasoning, code, frontend HTML, and hearsay', () => {
    const session = stage(
      [
        '<think>隐名走来。</think>',
        '<html><body>卡片名走来。</body></html>',
        '\x60\x60\x60html\n<div>禁名走来。</div>\n\x60\x60\x60',
        '<script>无名。隐藏人走进大厅。</script>',
        '如果燕青现身，陆音身披黑斗篷。听说石安身穿礼服。',
        '“陈紫穿着棉服。”他换上了衬衣。林熙走进大厅。众人走来。',
        '林汐推门进来。',
        '<UB_MEMORY_V1>',
        '林逸穿着蓝衫。',
      ].join('\n'),
    );
    expect(suggestPeople(session).map((s) => s.name)).toEqual(['林汐']);
    expect(JSON.stringify(suggestPeople(session))).not.toMatch(/禁名|隐名|隐藏人|林逸/);
  });

  it('keeps an established name containing a conjunction and separates movement from clothing', () => {
    const person = createCastDossier({ name: '山和', appearance: { locked: false } });
    const session = stage('山和穿着白衬衣走进大厅。', [person]);
    expect(suggestPeople(session)).toMatchObject([
      { castId: person.id, appearance: { outfit: '白衬衣' } },
    ]);
  });

  it.each([
    ['“我叫林汐。”', '林汐'],
    ['我叫林汐。', '林汐'],
    ['【林汐】说道：“前面通行。”', '林汐'],
    ['Maya Rivera wore a raincoat.', 'Maya Rivera'],
    ['我叫' + '𠀀'.repeat(160) + '。', '𠀀'.repeat(160)],
  ])('recognizes a named speaker without clipping the name in %s', (prose, name) => {
    expect(suggestPeople(stage(prose)).map((p) => p.name)).toEqual([name]);
  });

  it('rejects stale, disabled, dismissed and wrong-branch suggestions', () => {
    const session = stage('林汐换上深蓝外套。');
    const [proposal] = suggestPeople(session);
    expect(suggestPeople(JSON.parse(JSON.stringify(session)))[0].id).toBe(proposal.id);
    const message = session.messages[0];
    for (const patch of [
      { id: 'sibling' },
      { enableCast: false },
      { pureTavernMode: true },
      { ignoredPeople: [proposal.id] },
      { messages: [{ ...message, swipeIndex: 1 }] },
      { messages: [{ ...message, content: message.content + '有变。' }] },
      { messages: [...session.messages, { ...message, id: 'later' }] },
      { messages: [{ ...message, role: 'user' as const }] },
    ])
      expect(() => adoptPerson({ ...session, ...patch }, proposal)).toThrow();
    expect(suggestPeople({ ...session, pureTavernMode: true })).toEqual([]);
    expect(suggestPeople({ ...session, enableCast: false })).toEqual([]);
    expect(suggestPeople({ ...session, messages: [{ ...message, id: 'x_opening' }] })).toEqual([]);
    expect(
      suggestPeople({ ...session, messages: [{ ...message, openingVariables: [{}] }] }),
    ).toEqual([]);
  });

  it('protects a concurrent appearance edit even when its timestamp is unchanged', () => {
    const person = createCastDossier({ name: '林汐', appearance: { locked: false } });
    const session = stage('林汐换上深蓝外套。', [person]);
    const [proposal] = suggestPeople(session);
    const edited = { ...person, appearance: { ...person.appearance, outfit: '手动改过' } };
    expect(() => adoptPerson({ ...session, castDossiers: [edited] }, proposal)).toThrow(/改变/);
  });
});
