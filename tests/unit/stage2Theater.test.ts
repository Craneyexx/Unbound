import { describe, expect, it } from 'vitest';
import { parseChatJsonl, serializeChatJsonl } from '@core/tavern/chatJsonl.js';
import {
  changeTurn,
  parseSuggestedActions,
  suggestionMessages,
  makeRepairSnapshot,
  matchesRepair,
} from '@core/theater/stageActions.js';
import {
  evaluateTurnMemory,
  projectBranchMemoryState,
  upsertTurnMemoryRecord,
  validateModelMemoryPayload,
} from '@core/theater/memoryLedger.js';
import { buildBranchFamilyTree, forkSessionAtTurn } from '@core/theater/branchGraph.js';
import { type TheaterSession, TavernWorkspaceStore } from '@core/theater/sessionStore.js';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import type { StoragePort } from '@core/ports/index.js';
import { parseWorldBookJson, serializeWorldBookJson } from '@core/tavern/worldBook.js';
import { parseRegexScriptsJson } from '@core/tavern/regexPipeline.js';
import { scrubReport } from '@core/theater/requestLog.js';

const prose = '阿宁从我手里接过了铜钥匙。';
const other = '阿宁把铜钥匙还给了我。';
const profile: ModelProfile = {
  id: 'p',
  label: '本地',
  provider: 'openai',
  baseUrl: 'https://example.org/v1',
  model: 'm',
  enabled: true,
  priority: 0,
  approvedCleartextBaseUrl: null,
  updatedAt: 1,
};
function story(): TheaterSession {
  const { record } = evaluateTurnMemory({
    turnId: 'a',
    turnSequence: 1,
    rawResponse: prose + '\n<UB_MEMORY_V1>\nbad',
  });
  return {
    id: 's',
    title: '渡口',
    userName: '旅客',
    characterName: '阿宁',
    presetId: 'x',
    characterCardId: null,
    persona: '',
    enabledWorldBookIds: [],
    canon: null,
    localVars: {},
    messages: [
      {
        id: 'a',
        role: 'assistant',
        name: '阿宁',
        content: prose,
        swipes: [prose, other],
        swipeIndex: 0,
        createdAt: 0,
      },
    ],
    createdAt: 1,
    updatedAt: 1,
    memoryLedger: upsertTurnMemoryRecord(undefined, record),
  };
}
describe('阶段 2 · 剧场存档与请求边界', () => {
  it('traverses deep lineages, a missing parent and a cycle without dropping branches', () => {
    const root = story();
    const chain = Array.from({ length: 12000 }, (_, i) => ({
      ...root,
      id: String(i),
      parentSessionId: String(i - 1),
    }));
    const tree = buildBranchFamilyTree(chain, '11999');
    expect(tree).toHaveLength(chain.length);
    expect(tree[0]).toMatchObject({ depth: 0, session: { id: '0' } });
    expect(tree[11999]).toMatchObject({ depth: 11999, isCurrent: true });
    chain[0].parentSessionId = '11999';
    expect(buildBranchFamilyTree(chain, '555')).toHaveLength(chain.length);
  });
  it('keeps drafts independent of slow session writes and only clears the selected draft', async () => {
    const db = new Map<string, Record<string, unknown>>();
    const store = new TavernWorkspaceStore({
      put: async (c: string, k: string, v: Record<string, unknown>) => {
        await Promise.resolve();
        db.set(c + k, v);
      },
      get: async (c: string, k: string) => ({ payload: db.get(c + k) }),
      remove: async (c: string, k: string) => {
        db.delete(c + k);
      },
    } as unknown as StoragePort);
    const value = '  原稿  \n\n  ' + '灯'.repeat(25000);
    await Promise.all([
      store.writeDraft('s', '旧'),
      store.writeDraft('s', value),
      store.writeDraft('other', '另一局'),
    ]);
    expect(await store.readDraft('s')).toBe(value);
    await store.writeDraft('other', '');
    expect(await store.readDraft('s')).toBe(value);
    expect(await store.readDraft('other')).toBe('');
  });
  it('switches facts with swipes, restores the exact verified record, isolates a fork and invalidates edits', () => {
    const s = story();
    const first = s.memoryLedger!.turns.a;
    const next = changeTurn(s, 'a', { swipe: 1 });
    expect(projectBranchMemoryState(next.memoryLedger).currentFacts[0].fact.value).toBe('我');
    expect(changeTurn(next, 'a', { swipe: 0 }).memoryLedger!.turns.a).toEqual(first);
    const fork = forkSessionAtTurn(next, 0);
    const edited = changeTurn(fork, 'a', { edit: '天亮了。' });
    expect(projectBranchMemoryState(edited.memoryLedger).currentFacts).toHaveLength(0);
    expect(next.messages[0].content).toBe(other);
    expect(changeTurn(edited, 'a', { delete: true }).memoryLedger!.turns).toEqual({});
    expect(s.messages[0].content).toBe(prose);
  });
  it('rejects same-model different endpoint, changed text without revision, and a different branch', () => {
    const s = story(),
      preview = makeRepairSnapshot(s, 'a', profile)!;
    expect(matchesRepair(preview, s, profile)).toBe(true);
    expect(matchesRepair(preview, s, { ...profile, baseUrl: 'https://other.org' })).toBe(false);
    expect(matchesRepair(preview, forkSessionAtTurn(s, 0), profile)).toBe(false);
    expect(
      matchesRepair(preview, { ...s, messages: [{ ...s.messages[0], content: other }] }, profile),
    ).toBe(false);
  });
  it.each([{ enableMemoryLedger: false }, { pureTavernMode: true }])(
    'retires facts without collecting new ones and restores the original swipe under %o',
    (mode) => {
      const s = { ...story(), ...mode, polishedRecap: '渡口前情' };
      s.messages[0] = { ...s.messages[0], reasoning: '第一版思路', speakerCastId: 'cast-1' };
      const original = evaluateTurnMemory({
        turnId: 'a',
        turnSequence: 1,
        rawResponse:
          prose +
          '\n<UB_MEMORY_V1>\n' +
          JSON.stringify([
            { kind: 'possession', subject: '铜钥匙', value: '阿宁', evidence: prose },
          ]) +
          '\n<UB_RECALL_V1>\n' +
          JSON.stringify([{ entity: '阿宁', quote: prose }]),
      }).record;
      s.memoryLedger = upsertTurnMemoryRecord(s.memoryLedger, original);
      expect(changeTurn(s, 'a', { edit: prose })).toBe(s);
      const fresh = evaluateTurnMemory({ turnId: 'a', turnSequence: 1, rawResponse: other }).record;
      for (const change of [
        { append: other, record: fresh },
        { swipe: 1 },
        { edit: other },
      ] as const) {
        const next = changeTurn(s, 'a', change);
        expect(next.messages[0].content).toBe(other);
        expect(next.messages[0].speakerCastId).toBe('cast-1');
        expect(next.memoryLedger!.turns.a).toBeUndefined();
        expect(next.memoryLedger!.revision).toBe(s.memoryLedger.revision + 1);
        expect(next.polishedRecap).toBeUndefined();
        if ('edit' in change) continue;
        const fork = forkSessionAtTurn(JSON.parse(JSON.stringify(next)) as TheaterSession, 0);
        const back = changeTurn(fork, 'a', { swipe: 0 });
        expect(back.memoryLedger!.turns.a).toEqual(original);
        expect(back.messages[0].reasoning).toBe('第一版思路');
        expect(
          changeTurn(back, 'a', { swipe: next.messages[0].swipeIndex }).memoryLedger!.turns.a,
        ).toBeUndefined();
      }
      expect(s.memoryLedger.turns.a).toEqual(original);
    },
  );
  it('exports only the selected reasoning and retains unrelated JSONL extensions', () => {
    const chat = parseChatJsonl(
      JSON.stringify({
        name: '甲',
        mes: '第一版',
        swipes: ['第一版', '第二版'],
        swipe_id: 0,
        extra: { reasoning: '第一版思路', plugin: { flag: 7 } },
        thirdParty: ['未识别字段'],
      }),
    );
    const first = chat.messages[0],
      s = { ...story(), messages: chat.messages, memoryLedger: undefined };
    const roundtrip = (session: TheaterSession) =>
      parseChatJsonl(serializeChatJsonl({ ...chat, messages: session.messages })).messages[0];
    const otherSwipe = changeTurn(s, first.id, { swipe: 1 });
    const restored = roundtrip(otherSwipe);
    expect(restored.reasoning).toBeUndefined();
    expect(restored.extra).toEqual({ plugin: { flag: 7 } });
    expect(restored.unknownFields?.thirdParty).toEqual(['未识别字段']);
    expect(roundtrip(changeTurn(otherSwipe, first.id, { swipe: 0 })).reasoning).toBe('第一版思路');
    expect(
      roundtrip(changeTurn(s, first.id, { append: '第三版', reasoning: '第三版思路' })).reasoning,
    ).toBe('第三版思路');
  });
  it('keeps the speaker identity and byline attached to the right swipe after a rename', () => {
    const s = story();
    const next = changeTurn(s, 'a', {
      append: '新的答复',
      speakerCastId: 'cast-1',
      speakerName: '宁舟',
    });
    expect(next.messages[0]).toMatchObject({ name: '宁舟', speakerCastId: 'cast-1' });
    const unseen = changeTurn(next, 'a', { swipe: 1 });
    expect(unseen.messages[0].name).toBe('阿宁');
    expect(unseen.messages[0].speakerCastId).toBeUndefined();
    const back = changeTurn(JSON.parse(JSON.stringify(next)) as TheaterSession, 'a', { swipe: 0 });
    expect(back.messages[0].name).toBe('阿宁');
    expect(back.messages[0].speakerCastId).toBeUndefined();
    const selected = changeTurn(back, 'a', { swipe: 2 });
    expect(selected.messages[0]).toMatchObject({ name: '宁舟', speakerCastId: 'cast-1' });
    expect(changeTurn(selected, 'a', { edit: '改一处' }).messages[0]).toMatchObject({
      name: '宁舟',
      speakerCastId: 'cast-1',
    });
  });
  it('holds reversed handovers and negated evidence for review without suppressing independent facts', () => {
    const check = (
      visibleProse: string,
      evidence: string,
      value: string,
      kind = 'possession',
      subject = '铜钥匙',
    ) =>
      validateModelMemoryPayload({
        turnId: 'a',
        turnSequence: 1,
        visibleProse,
        source: 'remote-repair',
        rawJson: JSON.stringify([{ kind, subject, value, evidence }]),
      }).ok;
    expect(check(other, other, '阿宁')).toBe(false);
    expect(check(prose, prose, '我')).toBe(false);
    expect(check(other, other, '我')).toBe(true);
    expect(check(prose, prose, '阿宁')).toBe(true);
    expect(check('阿宁并未把铜钥匙还给我。', '把铜钥匙还给我。', '我')).toBe(false);
    expect(check('阿宁没有把铜钥匙还给我。', '铜钥匙还给我。', '我')).toBe(false);
    expect(check('阿宁没有把铜钥匙还给我。', '还给我。', '我')).toBe(false);
    expect(check('阿宁没从我手里接过了铜钥匙。', '从我手里接过了铜钥匙。', '阿宁')).toBe(false);
    expect(check('并非' + other, other, '我')).toBe(false);
    expect(check('并非' + other, '并非' + other, '我')).toBe(false);
    expect(check('听说' + other, other, '我')).toBe(false);
    expect(check('并非' + other + '后来，' + other, other, '我')).toBe(true);
    expect(
      check(
        '星舰并未返航，机械臂把芯片递给了导航员。',
        '机械臂把芯片递给了导航员。',
        '导航员',
        'possession',
        '芯片',
      ),
    ).toBe(true);
    expect(check('航标已熄灭。', '航标已熄灭。', '已熄灭', 'fact', '航标')).toBe(true);
    expect(check('火箭未能发射。', '火箭未能发射。', '未能发射', 'fact', '火箭')).toBe(true);
    const reversed = evaluateTurnMemory({
      turnId: 'a',
      turnSequence: 1,
      rawResponse:
        other +
        '\n<UB_MEMORY_V1>\n' +
        JSON.stringify([{ kind: 'possession', subject: '铜钥匙', value: '阿宁', evidence: other }]),
    });
    expect(reversed.record.status).toBe('pending');
    expect(reversed.record.facts).toHaveLength(0);
    expect(reversed.record.partialFacts?.map((f) => f.value)).toEqual(['我']);
    const denied = evaluateTurnMemory({
      turnId: 'a',
      turnSequence: 1,
      rawResponse: '阿宁没把铜钥匙交给我。',
    });
    expect(denied.record.facts).toHaveLength(0);
  });
  it('suggestions use visible prose only, parse distinct choices and do not submit the draft', () => {
    const s = story();
    s.messages[0].content =
      '<think>private</think>' + prose + '<html><script>hidden()</script></html>';
    const text = JSON.stringify(suggestionMessages(s));
    expect(text).toContain(prose);
    expect(text).not.toMatch(/private|hidden/);
    expect(parseSuggestedActions('["开门","  开门","问好"]')).toEqual(['开门', '问好']);
    expect(parseSuggestedActions('1. 等一刻\n2. 关上门')).toEqual(['等一刻', '关上门']);
  });
  it('round-trips extension fields through both world book export paths and removes credentials from regex imports', () => {
    const book = parseWorldBookJson(
      '{"name":"雾海","extensions":{"__proto__":{"kept":true},"future":8},"entries":{"2":{"uid":91,"comment":"雾海","key":["渡口"],"metadata":{"flag":4,"api_key":"HIDE"},"content":"舟"}}}',
    );
    const serialized = serializeWorldBookJson(book);
    const copy = JSON.parse(serialized);
    expect(copy.extensions.future).toBe(8);
    expect(Object.keys(copy.extensions)).toContain('__proto__');
    expect(copy.extensions.__proto__).toEqual({ kept: true });
    expect(serialized).not.toContain('HIDE');
    expect(parseWorldBookJson(serialized).entries[0].raw).toMatchObject({
      uid: 91,
      metadata: { flag: 4 },
      content: '舟',
    });
    const scripts = parseRegexScriptsJson(
      '{"findRegex":"夜","extensions":{"plugin":[1,2],"Proxy-Authorization":"Basic HIDE"}}',
    );
    expect(JSON.stringify(scripts)).not.toContain('HIDE');
    expect(scripts[0].raw.extensions).toEqual({ plugin: [1, 2] });
  });
  it('does not persist secrets in log payloads or jsonl while preserving unknown chat extensions', () => {
    const raw = [
      {
        user_name: '你',
        foo: 5,
        chat_metadata: { scene: '河畔', variables: { day: 1 }, api_key: 'secret1' },
      },
      {
        name: '他',
        mes: '望向河对岸。',
        unknown: { b: 2 },
        extra: { authorization: 'secret2', 'Proxy-Authorization': 'Basic secret3', custom: [3] },
      },
    ]
      .map((o) => JSON.stringify(o))
      .join('\n');
    const chat = parseChatJsonl(raw);
    const out = serializeChatJsonl({ ...chat, headerExtra: chat.header });
    expect(out).not.toMatch(/secret1|secret2|secret3/);
    expect(out).toContain('"scene":"河畔"');
    expect(out).toContain('"unknown":{"b":2}');
    expect(out).toContain('"custom":[3]');
    expect(
      JSON.stringify(
        scrubReport({
          basic: 'Authorization: Basic HIDE==',
          proxy: 'Proxy-Authorization: Basic HIDE2==',
          note: 'Authorization: Bearer my-private-key',
          headers: { 'x-api-key': 'HIDE' },
          nested: { api_key: 'HIDE' },
          path: 'https://example.org/v1?token=HIDE',
          content: 'keep untouched',
        }),
      ),
    ).not.toMatch(/HIDE|my-private-key/);
  });
});

describe('阶段 2 · 跨版本存档', () => {
  it('preserves dates, untouched structured variables and a literal branch title, isolating extension data on fork', () => {
    const source = [
      {
        character_name: '阿宁',
        user_name: '我',
        create_date: '2022-02-10',
        chat_metadata: {
          variables: {
            weather: { rainy: true },
            keys: ['铜钥匙'],
            count: 7,
            flag: true,
            time: '3',
            edited: 1,
          },
          plugin: [8],
        },
      },
      { name: '阿宁', send_date: '2022-02-11', mes: prose, extensions: { story: [1] } },
    ];
    const chat = parseChatJsonl(source.map((x) => JSON.stringify(x)).join('\n'));
    const session = {
      ...story(),
      title: '灯下 [分支录]',
      chatHeader: chat.header,
      localVars: chat.variables,
      messages: chat.messages,
    };
    const child = forkSessionAtTurn(session, 0);
    expect(child.title).toContain('灯下 [分支录]');
    expect(child.chatHeader?.chat_metadata).not.toBe(session.chatHeader.chat_metadata);
    expect(child.messages[0].unknownFields?.extensions).not.toBe(
      session.messages[0].unknownFields?.extensions,
    );
    const [head, turn] = serializeChatJsonl({
      ...child,
      variables: { ...child.localVars, edited: '已编辑' },
      headerExtra: child.chatHeader,
    })
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(head.create_date).toBe('2022-02-10');
    expect(turn.send_date).toBe('2022-02-11');
    expect(head.chat_metadata.variables).toEqual({
      ...source[0].chat_metadata?.variables,
      edited: '已编辑',
    });
  });
});
