import { describe, expect, it } from 'vitest';
import {
  deriveGeminiDecisionsUrl,
  evaluateFateWithGeminiDecision2,
  parseGeminiDecisionResponse,
  parseOpenAIDecisionResponse,
} from '../../src/core/ai/decisionClient.js';
import type { ModelProfile } from '../../src/core/ai/modelProfiles.js';
import type { StreamHttpPort } from '../../src/core/ports/index.js';
import {
  advanceFateMomentum,
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  evaluateFateTrigger,
  rollInlineFateOutcome,
} from '../../src/core/theater/fateDice.js';

function makeGeminiProfile(baseUrl = 'https://generativelanguage.googleapis.com'): ModelProfile {
  return {
    id: 'gem_1',
    label: 'Gemini 官方',
    provider: 'gemini',
    purpose: 'chat',
    baseUrl,
    model: 'gemini-2.5-flash',
    approvedCleartextBaseUrl: null,
    enabled: true,
    priority: 1,
    updatedAt: 1,
  };
}

function makeMockHttp(opts: {
  status?: number;
  body?: string;
  delayMs?: number;
  capture?: (url: string, headers: Record<string, string>, body: string) => void;
}): StreamHttpPort {
  return {
    backendKind: 'mock',
    async startStream(req, callbacks) {
      opts.capture?.(req.url, req.headers ?? {}, req.body ?? '');
      let aborted = false;
      const completed = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (aborted) {
            resolve();
            return;
          }
          callbacks.onOpen?.({ status: opts.status ?? 200, headers: {} });
          if (opts.body) callbacks.onChunk(opts.body);
          callbacks.onDone?.();
          resolve();
        }, opts.delayMs ?? 0);
        if (aborted) clearTimeout(timer);
      });
      return {
        streamId: 'mock_dec',
        async abort() {
          aborted = true;
        },
        completed,
      };
    },
  };
}

describe('Smart On-Demand Fate Dice Trigger', () => {
  it('skips dice rolls for casual dialogue and single-char false-positive words like 躲躲雨/打招呼/扑哧一笑', () => {
    const casualSamples = [
      '我笑着跟张伟说今晚先回宿舍休息吧，明天再聊。',
      '行啊老杨，就去校门口老刘那吃几串，顺便躲躲雨，绝不拉你通宵。',
      '我冲她打了个招呼，打算先去食堂吃碗面，顺便打圆场。',
      '我扑哧一笑，轻轻打趣她今天怎么这么紧张。',
      '放下手里的烤串，把声音压低了些，顺着他的视线反问过去：“一点防身的小玩意儿，不值得提。”',
    ];
    for (const actionText of casualSamples) {
      expect(
        evaluateFateTrigger({
          actionText,
          sceneTension: 'calm',
          intensity: 'balanced',
        }).shouldRoll,
        actionText,
      ).toBe(false);
    }

    const outcome = rollInlineFateOutcome({
      config: DEFAULT_FATE_DICE_CONFIG,
      momentum: createInitialFateMomentum(),
      actionText: casualSamples[1],
      sceneTension: 'calm',
    });
    expect(outcome.quadrant).toBe('calm');
    expect(outcome.isTrivialCalm).toBe(true);
    expect(outcome.badgeText).toContain('无须掷骰');
  });

  it('always triggers Tier-1 risky/combat/stealth/breakthrough actions even back-to-back (turnsSinceRoll = 0)', () => {
    const samples = [
      '我趁他转身的时候悄悄潜入教室后门偷听',
      '我立刻躲开黑影的偷袭',
      '我决定闭关突破，尝试强行破境',
      'I try to pick the lock before the guard turns back.',
    ];
    for (const actionText of samples) {
      const decision = evaluateFateTrigger({
        actionText,
        sceneTension: 'calm',
        intensity: 'balanced',
        turnsSinceRoll: 0,
      });
      expect(decision.shouldRoll, actionText).toBe(true);
    }
  });

  it('paces Tier-2 soft probing/persuasion/investigation with turnsSinceRoll cooldown & momentum tracking', () => {
    const soft = [
      '尝试套出杨间刚才在走廊听到了什么',
      '试着说服保安大爷把钥匙借给我',
    ];
    for (const actionText of soft) {
      expect(
        evaluateFateTrigger({
          actionText,
          sceneTension: 'calm',
          intensity: 'balanced',
          turnsSinceRoll: 2,
        }).shouldRoll,
        actionText,
      ).toBe(true);
      expect(
        evaluateFateTrigger({
          actionText,
          sceneTension: 'calm',
          intensity: 'balanced',
          turnsSinceRoll: 0,
        }).shouldRoll,
        `${actionText} (cooldown)`,
      ).toBe(false);
    }

    // Restrained mode requires tense + gap >= 2
    expect(
      evaluateFateTrigger({
        actionText: '试着套出他的来意',
        sceneTension: 'calm',
        intensity: 'restrained',
        turnsSinceRoll: 5,
      }).shouldRoll,
    ).toBe(false);
    expect(
      evaluateFateTrigger({
        actionText: '试着套出他的来意',
        sceneTension: 'tense',
        intensity: 'restrained',
        turnsSinceRoll: 2,
      }).shouldRoll,
    ).toBe(true);

    // Momentum tracking resets on roll and increments on calm
    const m0 = createInitialFateMomentum(11);
    const mRolled = advanceFateMomentum(m0, 'smooth', false);
    expect(mRolled.turnsSinceRoll).toBe(0);
    const mCalm1 = advanceFateMomentum(mRolled, 'calm', false);
    expect(mCalm1.turnsSinceRoll).toBe(1);
    const mCalm2 = advanceFateMomentum(mCalm1, 'calm', false);
    expect(mCalm2.turnsSinceRoll).toBe(2);
  });

  it('links sceneTension cleanly without blanket-rolling calm/tense descriptive actions', () => {
    // Active crisis always rolls
    expect(
      evaluateFateTrigger({
        actionText: '我抬起头看向走廊尽头那盏灯。',
        sceneTension: 'crisis',
        intensity: 'balanced',
      }).shouldRoll,
    ).toBe(true);

    // Ordinary descriptive action even in tense atmosphere does NOT roll
    expect(
      evaluateFateTrigger({
        actionText: '我把手机慢慢塞回抽屉，没有接话。',
        sceneTension: 'tense',
        intensity: 'balanced',
      }).shouldRoll,
    ).toBe(false);

    expect(
      evaluateFateTrigger({
        actionText: '好的',
        sceneTension: 'tense',
        intensity: 'balanced',
      }).shouldRoll,
    ).toBe(false);

    // Turbulent long question rolls only when tense AND off cooldown
    expect(
      evaluateFateTrigger({
        actionText: '我们刚才是不是漏掉了什么关于那张纸条的细节？',
        sceneTension: 'calm',
        intensity: 'turbulent',
        turnsSinceRoll: 3,
      }).shouldRoll,
    ).toBe(false);
    expect(
      evaluateFateTrigger({
        actionText: '我们刚才是不是漏掉了什么关于那张纸条的细节？',
        sceneTension: 'tense',
        intensity: 'turbulent',
        turnsSinceRoll: 2,
      }).shouldRoll,
    ).toBe(true);
  });

  it('honors explicit forceRoll override from Gemini Decision 2', () => {
    const forcedSkip = rollInlineFateOutcome({
      config: DEFAULT_FATE_DICE_CONFIG,
      momentum: createInitialFateMomentum(),
      actionText: '我尝试冲上去抢回笔记本',
      forceRoll: false,
    });
    expect(forcedSkip.isTrivialCalm).toBe(true);
    expect(forcedSkip.quadrant).toBe('calm');

    const forcedRoll = rollInlineFateOutcome({
      config: DEFAULT_FATE_DICE_CONFIG,
      momentum: createInitialFateMomentum(),
      actionText: '我笑着打了个招呼',
      forceRoll: true,
      unit: 0.1,
    });
    expect(forcedRoll.isTrivialCalm).toBe(false);
    expect(forcedRoll.quadrant).toBe('smooth');
  });
});

describe('Gemini Decision 2 client', () => {
  it('derives the official /v1beta/decisions URL properly', () => {
    expect(deriveGeminiDecisionsUrl('https://generativelanguage.googleapis.com')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/decisions',
    );
    expect(deriveGeminiDecisionsUrl('https://example.com/v1beta/')).toBe(
      'https://example.com/v1beta/decisions',
    );
    expect(deriveGeminiDecisionsUrl('https://example.com/v1')).toBe(
      'https://example.com/v1/decisions',
    );
    expect(deriveGeminiDecisionsUrl('http://127.0.0.1:8317/v1beta/decisions')).toBe(
      'http://127.0.0.1:8317/v1beta/decisions',
    );
  });

  it('sends verbatim exactEndpoint /decisions URL with dual auth headers for custom relays', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    const res = await evaluateFateWithGeminiDecision2({
      http: makeMockHttp({
        status: 200,
        body: JSON.stringify({
          answers: {
            needs_fate_roll: { type: 'noul', noul: 0.9 },
            scene_tension: { type: 'choice', choice: 'crisis' },
          },
        }),
        capture(url, headers) {
          seenUrl = url;
          seenHeaders = headers;
        },
      }),
      profile: {
        ...makeGeminiProfile(),
        id: 'exact_relay',
        label: '自定义决策接口',
        provider: 'openai',
        baseUrl: 'http://127.0.0.1:8317/custom/decisions',
        exactEndpoint: true,
        approvedCleartextBaseUrl: 'http://127.0.0.1:8317/custom/decisions',
        model: 'gemini-decision-2',
      },
      apiKey: 'sk-relay-99',
      actionText: '推开封印门',
      recentContext: '',
    });
    expect(seenUrl).toBe('http://127.0.0.1:8317/custom/decisions');
    expect(seenHeaders['x-goog-api-key']).toBe('sk-relay-99');
    expect(seenHeaders.Authorization).toBe('Bearer sk-relay-99');
    expect(res.ok).toBe(true);
  });

  it('parses noul probability and scene_tension choice accurately', () => {
    const yes = parseGeminiDecisionResponse(
      JSON.stringify({
        answers: {
          needs_fate_roll: { type: 'noul', noul: 0.72, confidence: 0.8 },
          scene_tension: { type: 'choice', choice: 'tense', confidence: 0.9 },
        },
        usageMetadata: { promptTokenCount: 38, candidatesTokenCount: 0, totalTokenCount: 38 },
      }),
    );
    expect(yes).toEqual({
      ok: true,
      shouldRoll: true,
      probability: 0.72,
      sceneTension: 'tense',
    });

    const no = parseGeminiDecisionResponse(
      JSON.stringify({
        answers: {
          needs_fate_roll: { type: 'noul', noul: 0.54 },
          scene_tension: { type: 'choice', choice: 'calm' },
        },
      }),
    );
    expect(no).toEqual({
      ok: true,
      shouldRoll: false,
      probability: 0.54,
      sceneTension: 'calm',
    });

    expect(parseGeminiDecisionResponse('not-json').ok).toBe(false);
    expect(parseGeminiDecisionResponse('{}').ok).toBe(false);
    expect(
      parseGeminiDecisionResponse(
        JSON.stringify({ answers: { needs_fate_roll: { noul: 1.5 } } }),
      ).ok,
    ).toBe(false);
  });

  it('sends x-goog-api-key and handles 200 OK, HTTP 404 relay fallback, and timeout gracefully', async () => {
    let seenUrl = '';
    let seenKey = '';
    let seenBody = '';
    const okRes = await evaluateFateWithGeminiDecision2({
      http: makeMockHttp({
        status: 200,
        body: JSON.stringify({
          answers: {
            needs_fate_roll: { type: 'noul', noul: 0.88 },
            scene_tension: { type: 'choice', choice: 'crisis' },
          },
        }),
        capture(url, headers, body) {
          seenUrl = url;
          seenKey = headers['x-goog-api-key'] ?? '';
          seenBody = body;
        },
      }),
      profile: makeGeminiProfile(),
      apiKey: 'AIzaTestKey123',
      actionText: '我强行撞开反锁的铁门',
      recentContext: '走廊里的灯光突然全部熄灭。',
    });
    expect(seenUrl).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
    expect(seenKey).toBe('AIzaTestKey123');
    expect(JSON.parse(seenBody).model).toBe('gemini-decision-2');
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.shouldRoll).toBe(true);
      expect(okRes.sceneTension).toBe('crisis');
    }

    const unsupported = await evaluateFateWithGeminiDecision2({
      http: makeMockHttp({ status: 404, body: '{"error":"not found"}' }),
      profile: makeGeminiProfile(),
      apiKey: 'AIzaTestKey123',
      actionText: '我试探他',
      recentContext: '',
    });
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.error).toContain('404');
    }

    const timedOut = await evaluateFateWithGeminiDecision2({
      http: makeMockHttp({ delayMs: 600, status: 200, body: '{}' }),
      profile: makeGeminiProfile(),
      apiKey: 'AIzaTestKey123',
      actionText: '我试探他',
      recentContext: '',
      timeoutMs: 200,
    });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) {
      expect(timedOut.error).toContain('超时');
    }
  });

  it('supports OpenAI-compatible chat routes (proxies / local relays) for smart fate decision', async () => {
    const parsedDirect = parseOpenAIDecisionResponse(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '<think>高风险动作</think>\n```json\n{"needs_fate_roll": true, "probability": 0.91, "scene_tension": "tense"}\n```',
            },
          },
        ],
      }),
    );
    expect(parsedDirect).toEqual({
      ok: true,
      shouldRoll: true,
      probability: 0.91,
      sceneTension: 'tense',
    });

    const parsedProxiedGemini = parseOpenAIDecisionResponse(
      JSON.stringify({
        answers: {
          needs_fate_roll: { type: 'noul', noul: 0.3 },
          scene_tension: { type: 'choice', choice: 'calm' },
        },
      }),
    );
    expect(parsedProxiedGemini).toEqual({
      ok: true,
      shouldRoll: false,
      probability: 0.3,
      sceneTension: 'calm',
    });

    let seenUrl = '';
    let seenAuth = '';
    let seenBody = '';
    const res = await evaluateFateWithGeminiDecision2({
      http: makeMockHttp({
        status: 200,
        body: JSON.stringify({
          choices: [
            { message: { content: '{"needs_fate_roll": true, "probability": 0.85, "scene_tension": "crisis"}' } },
          ],
        }),
        capture(url, headers, body) {
          seenUrl = url;
          seenAuth = headers.Authorization ?? '';
          seenBody = body;
        },
      }),
      profile: {
        ...makeGeminiProfile(),
        id: 'openai_relay',
        label: '本地反代',
        provider: 'openai',
        baseUrl: 'http://127.0.0.1:8317/v1',
        approvedCleartextBaseUrl: 'http://127.0.0.1:8317/v1',
        model: 'gemini-decision-2',
      },
      apiKey: 'sk-relay',
      actionText: '我强行撬开铁门',
      recentContext: '背后响起脚步声。',
    });
    expect(seenUrl).toBe('http://127.0.0.1:8317/v1/chat/completions');
    expect(seenAuth).toBe('Bearer sk-relay');
    expect(JSON.parse(seenBody).stream).toBe(false);
    expect(JSON.parse(seenBody).model).toBe('gemini-decision-2');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.shouldRoll).toBe(true);
      expect(res.sceneTension).toBe('crisis');
    }
  });
});
