import { describe, expect, it } from 'vitest';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { searchDataBankSnippets, type DataBankDocument } from '@core/theater/dataBankAndRecap.js';
import {
  evaluateTurnMemory,
  projectBranchMemoryState,
  recoverPendingTurnsLocally,
  upsertTurnMemoryRecord,
} from '@core/theater/memoryLedger.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';

function turn(content: string): ChatTurnMessage {
  return {
    id: 'a',
    name: '叙事者',
    role: 'assistant',
    content,
    swipes: [content],
    swipeIndex: 0,
    createdAt: 1,
  };
}

function evaluate(rawResponse: string) {
  return evaluateTurnMemory({ rawResponse, turnId: 'a', turnSequence: 1 }).record;
}

describe('Stage 2 · full evidence and data bank excerpts', () => {
  const person = '城南茶馆掌柜';
  const item = '旧城区地下三层档案库的铜钥匙';
  it.each([
    ['阿宁把铜钥匙交给了城南茶馆掌柜。', '铜钥匙', person],
    ['雨停了，' + person + '从我手里接过了' + item + '。', item, person],
    ['我把' + item + '还给了' + person + '。', item, person],
    [person + '收起了' + item + '。', item, person],
    [
      '【北方联合考察队驻港临时办事处的联络员】拿着钥匙。',
      '钥匙',
      '【北方联合考察队驻港临时办事处的联络员】',
    ],
  ])('preserves both ends of the transfer in %s', (prose, subject, value) => {
    const record = evaluate(prose);
    expect(record.status).toBe('done');
    expect(record.facts).toMatchObject([{ kind: 'possession', subject, value, evidence: prose }]);
    const pending = evaluate(prose + '\n<UB_MEMORY_V1>\nbad');
    const repaired = recoverPendingTurnsLocally(upsertTurnMemoryRecord(undefined, pending), [
      turn(prose),
    ]);
    expect(repaired.recoveredCount).toBe(1);
    expect(repaired.ledger.turns.a.facts).toEqual(record.facts);
  });

  it('leaves ambiguous ownership pending without projecting a guessed name or losing unrelated facts', () => {
    const unclear = '阿宁把铜钥匙交给了城南茶馆掌柜或他的助手。';
    const pending = evaluate(unclear);
    expect(pending.status).toBe('pending');
    const ledger = upsertTurnMemoryRecord(undefined, pending);
    expect(recoverPendingTurnsLocally(ledger, [turn(unclear)]).recoveredCount).toBe(0);
    expect(projectBranchMemoryState(ledger).currentFacts).toEqual([]);
    const mixed = evaluate('我拿着地图。' + unclear);
    expect(mixed.status).toBe('pending');
    expect(mixed.partialFacts).toMatchObject([{ subject: '地图', value: '我' }]);
  });

  it('keeps complete agreement and knowledge clauses with a clear boundary', () => {
    const place = '渡口以北第一座石桥旁那间已经荒废多年的小木屋里';
    const promise = '在' + place + '会面';
    const story = '阿宁答应' + person + promise + '。' + person + '知道了钥匙在' + place + '。';
    expect(evaluate(story).facts).toMatchObject([
      { kind: 'agreement', subject: '阿宁与' + person + '的约定', value: '已约定：' + promise },
      { kind: 'knowledge', subject: person + '知情', value: '钥匙在' + place },
    ]);
  });

  it('does not project the first owner when two clauses disagree in the same turn', () => {
    const record = evaluate('阿宁把钥匙交给了城南茶馆掌柜，城南茶馆掌柜把钥匙交给了我。');
    expect(record.status).toBe('pending');
    expect(
      projectBranchMemoryState(upsertTurnMemoryRecord(undefined, record)).currentFacts,
    ).toEqual([]);
  });

  it('does not invent a transfer when a long clause contains many unrelated verb fragments', () => {
    expect(evaluate('阿宁' + '把一把伞'.repeat(12000) + '。').facts).toEqual([]);
  });

  it('requires a real hit even on a single-character action and prefers the matching paragraph over a title', () => {
    const doc: DataBankDocument = {
      id: 'note',
      title: '灯',
      content: '无关的前言。\n\n渡口有灯。',
      enabled: true,
      scope: 'global',
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(searchDataBankSnippets([doc], '。', 'a')).toEqual([]);
    expect(searchDataBankSnippets([doc], '雪', 'a')).toEqual([]);
    expect(searchDataBankSnippets([doc], '灯', 'a')[0].excerpt).toBe('渡口有灯。');
  });

  it('passes the actual matching paragraph to the request and its hit report, including the end', () => {
    const paragraph = '旧卷记载。'.repeat(2000) + '🗝️ 霜桥暗号是七盏灯。';
    const doc: DataBankDocument = {
      id: 'atlas',
      title: '旧卷',
      content: '闲话。\r\n\r\n' + paragraph + '\r\n\r\n下卷另述。',
      enabled: true,
      scope: 'session',
      sessionId: 'story',
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const result = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      sessionId: 'story',
      dataBankDocs: [doc],
      worldBooks: [],
      regexScripts: [],
      localVars: {},
      globalVars: {},
      userName: '我',
      characterName: '叙事者',
      history: [{ ...turn('霜桥暗号'), role: 'user' }],
    });
    const excerpt = result.dataBankHits[0].excerpt;
    expect(excerpt.endsWith('🗝️ 霜桥暗号是七盏灯。')).toBe(true);
    expect(excerpt).toBe(paragraph);
    expect(result.messages.some((m) => m.role === 'system' && m.content.includes(paragraph))).toBe(
      true,
    );
  });
});
