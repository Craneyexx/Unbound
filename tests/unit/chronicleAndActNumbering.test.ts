import { describe, expect, it } from 'vitest';
import {
  cleanRecapProse,
  countNarrativeActs,
  extractRecapDigest,
  getNarrativeActNumber,
} from '@core/theater/actNumbering.js';
import { buildSessionRecapTimeline } from '@core/theater/dataBankAndRecap.js';
import {
  createEmptyMemoryLedger,
  evaluateTurnMemory,
  markPendingTurnsLocallySettled,
  upsertTurnMemoryRecord,
} from '@core/theater/memoryLedger.js';
import { applyStoryChroniclerResult } from '@core/theater/storyChronicler.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

function makeMsg(id: string, role: ChatTurnMessage['role'], content: string, name = '叙述'): ChatTurnMessage {
  return {
    id,
    role,
    name,
    content,
    swipes: [content],
    swipeIndex: 0,
    createdAt: 1,
  };
}

describe('actNumbering & clean recap digest', () => {
  it('counts only assistant narrative turns as acts while user actions return null', () => {
    const msgs: ChatTurnMessage[] = [
      makeMsg('m1', 'assistant', '第一幕正文', '叙事者'),
      makeMsg('m2', 'user', '我推开门', '月'),
      makeMsg('m3', 'assistant', '第二幕正文', '叙事者'),
      makeMsg('m4', 'user', '我观察窗外', '月'),
      makeMsg('m5', 'assistant', '第三幕正文', '叙事者'),
    ];
    expect(countNarrativeActs(msgs)).toBe(3);
    expect(getNarrativeActNumber(msgs, 0)).toBe(1);
    expect(getNarrativeActNumber(msgs, 1)).toBeNull();
    expect(getNarrativeActNumber(msgs, 2)).toBe(2);
    expect(getNarrativeActNumber(msgs, 3)).toBeNull();
    expect(getNarrativeActNumber(msgs, 4)).toBe(3);
    expect(getNarrativeActNumber(msgs, -1)).toBeNull();
    expect(getNarrativeActNumber(msgs, 99)).toBeNull();
  });

  it('strips <details>, <summary>, <think>, [img: ...], HTML cards, and protocol tails cleanly', () => {
    const raw = [
      '<think>内部推理草稿</think>',
      '教室里的灯猛地暗了下去。',
      '<details><summary>内心-王珊珊</summary>刚才灯爆掉吓得我手都凉了。</details>',
      '杨间压低声音说：“别去开门。”[img: dark hallway rain]',
      '<div class="card"><button>点击</button></div>',
      '窗外的夜雾贴到了四楼防盗窗外。',
      '\n<UB_MEMORY_V1>\n[{"kind":"fact","subject":"灯光","value":"熄灭","evidence":"灯猛地暗了下去。"}]',
    ].join('\n');

    const cleaned = cleanRecapProse(raw);
    expect(cleaned).not.toContain('<details>');
    expect(cleaned).not.toContain('内心-王珊珊');
    expect(cleaned).not.toContain('吓得我手都凉了');
    expect(cleaned).not.toContain('内部推理草稿');
    expect(cleaned).not.toContain('[img:');
    expect(cleaned).not.toContain('<div');
    expect(cleaned).not.toContain('UB_MEMORY_V1');
    expect(cleaned).toContain('教室里的灯猛地暗了下去。');
    expect(cleaned).toContain('杨间压低声音说：“别去开门。”');
    expect(cleaned).toContain('窗外的夜雾贴到了四楼防盗窗外。');
  });

  it('produces a readable short digest while preserving full cleaned text for expansion', () => {
    const longProse =
      '高三（七）班的教室陷入了近乎浓稠的灰暗。窗外的大昌市原本亮着成片的霓虹与路灯，此刻却被一层厚得化不开的夜雾死死捂住，只有些许惨淡的暗红色霓虹晕开在雾气深处，勉强透过蒙尘的玻璃窗，在课桌与人影之间投出大片模糊的灰影。整栋教学楼的灯光早已熄灭，前排几个男生举起了手机，惨白的手电筒光束在黑板与天花板之间乱晃，照得飘浮的粉笔灰清晰可见，也照得前排几张年轻的脸庞明暗不定。“喂，停电了啊！是不是电闸跳了？”靠门那边有人扯着嗓子喊了一声，声音在闷热的教室里撞出些微回音。';
    const digest = extractRecapDigest(longProse, 120);
    expect(digest.isTruncated).toBe(true);
    expect(digest.digest.length).toBeLessThan(longProse.length);
    expect(digest.fullCleanText).toContain('撞出些微回音');
    expect(/[。！？!?…][”」"]?$/.test(digest.digest)).toBe(true);
  });

  it('buildSessionRecapTimeline assigns actNumber only to assistant turns and labels user turns as 你的行动', () => {
    const recap = buildSessionRecapTimeline('测试书', [
      makeMsg('m1', 'assistant', '教室灯灭。<details><summary>内心</summary>秘密</details>', '叙事者'),
      makeMsg('m2', 'user', '我拿出手机照向后门', '月'),
      makeMsg('m3', 'assistant', '后门玻璃外空无一人。', '叙事者'),
    ]);
    expect(recap.totalActs).toBe(2);
    expect(recap.totalTurns).toBe(3);
    expect(recap.milestones[0].actNumber).toBe(1);
    expect(recap.milestones[0].summary).not.toContain('<details>');
    expect(recap.milestones[1].actNumber).toBeNull();
    expect(recap.milestones[2].actNumber).toBe(2);
    expect(recap.markdownSummary).toContain('第 1 幕');
    expect(recap.markdownSummary).toContain('你的行动（月）');
    expect(recap.markdownSummary).toContain('第 2 幕');
  });
});

describe('third-party preset memory auto-archiving & chronicler sync', () => {
  it('marks prose without <UB_MEMORY_V1> as done when expectProtocolTail=false', () => {
    const literaryProse = '阿宁说：“听说明早要封馆。”杨间把铜钥匙交给了你。';
    const thirdParty = evaluateTurnMemory({
      rawResponse: literaryProse,
      turnId: 't_tp',
      turnSequence: 1,
      expectProtocolTail: false,
    });
    expect(thirdParty.record.status).toBe('done');
    expect(thirdParty.record.failureReason).toBeUndefined();

    // Explicit malformed protocol tail MUST still stay pending for safety
    const malformed = evaluateTurnMemory({
      rawResponse: '阿宁从我手里接过了铜钥匙。\n<UB_MEMORY_V1>\n{bad_json',
      turnId: 't_mal',
      turnSequence: 2,
      expectProtocolTail: false,
    });
    expect(malformed.record.status).toBe('pending');
  });

  it('settles legacy pending memory turns via helper and via applyStoryChroniclerResult', () => {
    const msg = makeMsg('t_old', 'assistant', '林晚把青铜钥交给了沈青。', '叙事者');
    const pendingLedger = upsertTurnMemoryRecord(createEmptyMemoryLedger(), {
      turnId: 't_old',
      turnSequence: 1,
      status: 'pending',
      facts: [],
      partialFacts: [
        {
          kind: 'possession',
          subject: '青铜钥',
          value: '沈青',
          evidence: '林晚把青铜钥交给了沈青。',
          turnId: 't_old',
          turnSequence: 1,
          source: 'local-recovery',
        },
      ],
      recallClips: [],
      failureReason: '旧版待补记',
      updatedAt: 1,
    });

    const settled = markPendingTurnsLocallySettled(pendingLedger, [msg]);
    expect(settled.settledCount).toBe(1);
    expect(settled.ledger.turns['t_old'].status).toBe('done');
    expect(settled.ledger.turns['t_old'].facts[0].subject).toBe('青铜钥');

    const session: TheaterSession = {
      id: 's1',
      title: '测试局',
      userName: '月',
      characterName: '叙事者',
      persona: '',
      presetId: 'imported-meow',
      characterCardId: null,
      worldBookPolicy: 'all',
      enabledWorldBookIds: [],
      canon: null,
      messages: [msg],
      localVars: {},
      memoryLedger: pendingLedger,
      createdAt: 1,
      updatedAt: 1,
    };

    const res = applyStoryChroniclerResult(
      session,
      { continuityFacts: [], semanticConflicts: [] },
      { turnIndex: 1 },
    );
    expect(res.summary.memoryTurnsSettled).toBe(1);
    expect(res.nextSession.memoryLedger?.turns['t_old'].status).toBe('done');
    expect(res.nextSession.memoryLedger?.turns['t_old'].facts[0].value).toBe('沈青');
  });
});
