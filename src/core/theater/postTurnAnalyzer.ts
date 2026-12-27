/**
 * 3-in-1 Unified Post-Turn Auxiliary Analyzer (Pure TS).
 *
 * Replaces 3 redundant `summary` model calls per turn (Cast Review + Story Chronicler +
 * Speaker Attribution) with ONE compact, fault-isolated JSON call:
 * 1. `cast`: new/departed characters, appearance updates & favorability shifts.
 * 2. `chronicle`: scene anchor (time/location/present/items), established facts, semantic conflicts,
 *    and canon timeline / offstage thread updates.
 * 3. `dialogueSpeakers`: per-turn spoken quote attribution `{ [turnId]: [{ quote, speaker }] }`,
 *    automatically piggybacking up to 1 immediately preceding untagged assistant turn at zero extra
 *    cost whenever a previous turn timed out or failed!
 *
 * Zero React, DOM, Three.js, or Capacitor imports.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { cleanRecapProse, isOpeningTurn } from './actNumbering.js';
import {
  applyCastReviewResult,
  formatCastReviewSummaryMessage,
  parseCastReviewJson,
  type ApplyCastReviewSummary,
  type CastReviewResult,
} from './castReview.js';
import {
  createDefaultDivergenceProfile,
  normalizeDivergenceProfile,
} from './canonTimeline.js';
import type { PrematureCanonCandidate } from './canonRecall.js';
import { normalizeContinuityLedger } from './continuityLedger.js';
import { extractSpokenQuoteRanges } from './proseChunker.js';
import {
  recordSceneFocusTurn,
  SCENE_FOCUS_LABELS,
  type SceneFocusKind,
} from './progressionEngine.js';
import type { SceneTension } from './fateDice.js';
import type { TheaterSession } from './sessionStore.js';
import {
  parseSpeakerAttributionJson,
  type DialogueSpeakerTag,
} from './speakerAttribution.js';
import {
  applyStoryChroniclerResult,
  formatStoryChroniclerSummary,
  parseStoryChroniclerJson,
  type ApplyStoryChroniclerSummary,
  type StoryChroniclerOutput,
} from './storyChronicler.js';

export interface PostTurnAnalyzerScope {
  includeCast: boolean;
  includeChronicle: boolean;
  includeSpeakers: boolean;
}

export interface UnifiedPostTurnParsed {
  cast: CastReviewResult | null;
  chronicle: StoryChroniclerOutput | null;
  dialogueSpeakersByTurn: Record<string, DialogueSpeakerTag[]>;
  sceneTension?: SceneTension | null;
  sceneFocus?: SceneFocusKind | null;
  hasProgressionEvent?: boolean;
}

export interface ApplyUnifiedPostTurnResult {
  nextSession: TheaterSession;
  castSummary: ApplyCastReviewSummary | null;
  chronicleSummary: ApplyStoryChroniclerSummary | null;
  speakersTaggedCount: number;
  anachronismsDetected: number;
  summaryMessage: string;
  compactSummaryMessage: string;
  hasConflicts: boolean;
  hasAnachronisms: boolean;
  sceneTension?: SceneTension | null;
  sceneFocus?: SceneFocusKind | null;
  hasProgressionEvent: boolean;
}

/**
 * Returns the primary assistant turn plus up to `maxLookback - 1` immediately preceding
 * assistant turns that contain spoken quotes yet still lack `dialogueSpeakers` tags
 * (zero-cost piggyback recovery after an earlier auxiliary timeout/failure).
 */
export function findTurnsNeedingSpeakerTags(
  session: TheaterSession,
  primaryTurnId: string,
  maxLookback = 2,
): ChatTurnMessage[] {
  const assistantTurns = session.messages.filter((m) => m.role === 'assistant');
  if (assistantTurns.length === 0) return [];

  const primaryIdx = assistantTurns.findIndex((m) => m.id === primaryTurnId);
  const endIdx = primaryIdx >= 0 ? primaryIdx : assistantTurns.length - 1;
  const targets: ChatTurnMessage[] = [];

  for (let i = endIdx; i >= 0 && targets.length < Math.max(1, maxLookback); i -= 1) {
    const turn = assistantTurns[i];
    const clean = cleanRecapProse(turn.content);
    if (!clean) continue;
    const hasQuotes = extractSpokenQuoteRanges(clean).length > 0;
    if (!hasQuotes) continue;
    const needsTags = !turn.dialogueSpeakers || turn.dialogueSpeakers.length === 0;
    if (i === endIdx || needsTags) {
      targets.push(turn);
    }
  }

  return targets.reverse();
}

function extractTopLevelJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function buildUnifiedPostTurnMessages(
  session: TheaterSession,
  options: {
    scope: PostTurnAnalyzerScope;
    primaryTurnId?: string;
    maxRecentTurns?: number;
    anachronismCandidates?: readonly PrematureCanonCandidate[];
  },
): { messages: PromptChatMessage[]; speakerTargetTurnIds: string[] } {
  const { scope, maxRecentTurns = 3 } = options;
  const primaryId =
    options.primaryTurnId ??
    [...session.messages].reverse().find((m) => m.role === 'assistant')?.id ??
    '';

  const speakerTargets = scope.includeSpeakers
    ? findTurnsNeedingSpeakerTags(session, primaryId, 2)
    : [];
  const speakerTargetTurnIds = speakerTargets.map((t) => t.id);

  const recentSlice = session.messages.slice(-Math.max(1, maxRecentTurns));
  const recentTurnMap = new Map<string, ChatTurnMessage>();
  for (const t of recentSlice) recentTurnMap.set(t.id, t);
  for (const t of speakerTargets) recentTurnMap.set(t.id, t);

  const orderedRecent = session.messages
    .filter((m) => recentTurnMap.has(m.id))
    .map((m, _i, _arr) => {
      const idx = session.messages.findIndex((item) => item.id === m.id);
      return {
        turnId: m.id,
        label: isOpeningTurn(m, idx) ? '序幕' : m.role === 'user' ? '玩家行动' : '正文',
        role: m.role,
        speaker: m.name,
        text: cleanRecapProse(m.content),
      };
    });

  const protagonistName =
    session.protagonistProfile?.name?.trim() || session.userName.trim() || '主角';

  const rules: string[] = [
    '你是交互式小说的【统一幕后场记总管】（运行在独立摘要模型上，绝不续写剧情）。',
    '请仅基于提供的上下文，在一次输出中返回严格合法的单个 JSON 对象（不要输出解释文字或 markdown 外的说明）。',
    '所有启用的字段必须共享同一套规范人物姓名，避免同一角色在不同字段出现不同称呼。',
  ];
  const schemaParts: string[] = [];

  if (scope.includeCast) {
    rules.push(
      '【cast】识别本段实际出场/离场或发生状态与好感变化的人物（排除主角本人、纯路人甲乙、地点、身体部位与代词）。新人物给出简洁准确的姓名（无名角色可用如“前排高马尾女生”“保安大爷”）；已在 knownCast 中的角色请保留原 id 并仅更新有依据的变化，不得编造外貌。若某角色正文仅以特征称呼出现、尚未揭晓真名，严禁凭外部原著记忆提前把未揭示的原著真名写入 name 或 aliases；若同幕正文误现自相矛盾的两个名字指向同一人，只保留正文最终采信的称呼，不得拆成两个重复档案。',
    );
    schemaParts.push(
      '"cast":[{"id":"","name":"","aliases":[],"importance":"major","present":true,"lifeStatus":"alive","roleTag":"","personality":"","speakingStyle":"","goal":"","bio":"","appearance":{"hair":"","eyes":"","face":"","build":"","outfit":"","props":""},"favorabilityTier":"stranger","favorabilityImpression":"","favorabilityReason":"","evidence":""}]',
    );
  }

  if (scope.includeChronicle) {
    rules.push(
      '【chronicle】仅提取叙述正文已确立的变化（严禁把引号内对话传闻/吹嘘当既成事实）：stateAnchor 只填本段明确推进的时间、地点、在场人与关键随身物；continuityFacts 严格去重——严禁重复抄写 stateAnchor 已有时间/地点/在场人/随身清单，也不要记录一次性岔道/路标等临时环境描写，只记跨幕仍生效的重要事实、角色知情、因果与关系变化，并尽量沿用 existingFacts 里已有 subject 以便原位覆盖，每条必附正文原句 evidence；若与 existingFacts 矛盾必须按精确 existingFactId 记入 semanticConflicts；sceneTension 评估本幕结束后的当前局势紧张度：calm（普通对话、日常过渡或仅含轻微伏笔/悬念氛围）、tense（明确的对峙、冲突苗头、强烈怀疑或当场摊牌）或 crisis（正在发生的战斗、追逐或致命危险）；sceneFocus 标记当前戏份重心（daily / romance / investigation / combat / cultivation / breakthrough）；hasProgressionEvent 填 boolean：本幕是否真实发生了修炼、突破、学/练技能、获得或消耗物品、人物间物品交接、伤势/隐患变化、特质觉醒或配角实力变动（纯日常聊天/恋爱互动填 false）。若含 canonContext 则同步更新 canonUpdates，并结合 currentChapterIndex 与 anachronismCandidates（若有）核查 timelineAnachronisms：区分本来就存在只是原著晚提到的固有地理/老势力（不误报），仅把确实在当前章节尚未建造/尚未入住/尚未获得/尚未发生的后期地点/房产/身份/势力/称号/事件记入 timelineAnachronisms，无则 []。',
    );
    schemaParts.push(
      '"chronicle":{"sceneTension":"calm","sceneFocus":"daily","hasProgressionEvent":false,"stateAnchor":{"currentTime":"","currentLocation":"","presentCharacters":[],"keyItems":[]},"continuityFacts":[{"kind":"establishedFact","subject":"","detail":"","evidence":"","irreversible":false}],"semanticConflicts":[{"existingFactId":"","candidateDetail":"","reason":"","evidence":""}],"timelineAnachronisms":[{"term":"","reason":"","evidence":"","suggestedRedline":""}],"canonUpdates":{"alteredCauses":[],"eventTransitions":[{"eventId":"","status":"averted","note":""}],"offstageUpdates":[{"id":"","actorName":"","goal":"","progress":"","revealThrough":"","resolved":false}],"horizonSignal":null}}',
    );
  }

  if (scope.includeSpeakers && speakerTargetTurnIds.length > 0) {
    rules.push(
      `【dialogueSpeakers】针对指定的 turnId（${speakerTargetTurnIds.join('、')}），仅找出正文中由人物张口说出口的台词或传音引号原文并判定真实说话人（严格区分说话人与听话人/被记录或谈论的对象；场景切换如“与此同时/另一边”后严禁沿用上一场景人物；跨段解析他/她；必须跳过写下的字/簿册记录/碑文/信件/纸条/玉简/公告/招牌/屏幕消息/纯心里默念/拟声词/动物叫声/句中强调词如“喵”“汪”“砰”“无服务”“合闸”“咔哒”；尽量复用 cast / knownCast 中的规范姓名；若正文同段先提他名后改口或并列称呼，须按该句紧邻主语与正文最终采信的真实说话人标注，不得套用旧候选的错位名字）。`,
    );
    const keySamples = speakerTargetTurnIds
      .map((id) => `${JSON.stringify(id)}:[{"quote":"台词原文","speaker":"说话人"}]`)
      .join(',');
    schemaParts.push(`"dialogueSpeakers":{${keySamples}}`);
  }

  rules.push(`JSON Schema：{${schemaParts.join(',')}}`);

  const payload: Record<string, unknown> = {
    protagonist: {
      name: protagonistName,
      identity: session.protagonistProfile?.identity || session.persona || '',
    },
    knownCast: (session.castDossiers ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      aliases: p.aliases,
      roleTag: p.roleTag,
      presence: p.presence,
      lifeStatus: p.lifeStatus,
      favorabilityTier: p.favorabilityTier ?? 'stranger',
    })),
    recentTurns: orderedRecent,
  };

  if (scope.includeChronicle) {
    const ledger = normalizeContinuityLedger(session.continuityLedger);
    payload.currentStateAnchor = {
      currentTime: ledger.stateAnchor.currentTime,
      currentLocation: ledger.stateAnchor.currentLocation,
      presentCharacters: ledger.stateAnchor.presentCharacters,
      keyItems: ledger.stateAnchor.keyItems,
    };
    payload.existingFacts = ledger.facts
      .slice(-30)
      .map((f) => ({
        existingFactId: f.id,
        kind: f.kind,
        subject: f.subject,
        detail: f.detail,
        locked: Boolean(f.locked),
      }));

    if (session.canon || session.canonDivergence) {
      const div = normalizeDivergenceProfile(
        session.canonDivergence ??
          createDefaultDivergenceProfile(
            session.canon?.chapterIndex ?? 0,
            session.canon?.chapterTitle ?? '',
          ),
      );
      payload.canonContext = {
        bookTitle: session.canon?.bookTitle ?? '',
        currentChapterIndex: session.canon?.chapterIndex ?? div.horizon.chapterIndex,
        currentChapterTitle: div.horizon.lastChapterTitle || session.canon?.chapterTitle || '',
        alteredCauses: div.alteredCauses,
        pendingCanonEvents: div.pendingCanonEvents.map((ev) => ({
          eventId: ev.id,
          chapterTitle: ev.chapterTitle,
          summary: ev.summary,
          status: ev.status,
          note: ev.note,
        })),
        offstageThreads: div.offstageThreads
          .filter((t) => !t.resolved)
          .map((t) => ({
            id: t.id,
            actorName: t.actorName,
            goal: t.goal,
            progress: t.progress,
          })),
        ...(options.anachronismCandidates && options.anachronismCandidates.length > 0
          ? { anachronismCandidates: options.anachronismCandidates }
          : {}),
      };
    }
  }

  return {
    messages: [
      { role: 'system', content: rules.join('\n\n') },
      { role: 'user', content: JSON.stringify(payload) },
    ],
    speakerTargetTurnIds,
  };
}

/**
 * Fault-isolated section-by-section parser: malformed JSON in one section NEVER discards valid
 * results from the other enabled sections.
 */
export function parseUnifiedPostTurnJson(
  raw: string,
  session: TheaterSession,
  targetTurnIds: readonly string[],
  scope: PostTurnAnalyzerScope,
): UnifiedPostTurnParsed {
  const root = extractTopLevelJsonObject(raw);
  const result: UnifiedPostTurnParsed = {
    cast: null,
    chronicle: null,
    dialogueSpeakersByTurn: {},
    sceneTension: null,
  };
  if (!root) return result;

  if (scope.includeCast && root.cast !== undefined) {
    try {
      const protagonistNames = [
        session.protagonistProfile?.name ?? '',
        session.userName ?? '',
      ].filter(Boolean);
      result.cast = parseCastReviewJson(JSON.stringify({ cast: root.cast }), {
        protagonistNames,
      });
    } catch {
      result.cast = null;
    }
  }

  if (scope.includeChronicle) {
    try {
      const chronRaw =
        root.chronicle && typeof root.chronicle === 'object'
          ? (root.chronicle as Record<string, unknown>)
          : null;
      if (chronRaw) {
        result.chronicle = parseStoryChroniclerJson(JSON.stringify(chronRaw));
        const rawTension =
          typeof chronRaw.sceneTension === 'string'
            ? chronRaw.sceneTension
            : typeof root.sceneTension === 'string'
              ? root.sceneTension
              : '';
        const normalizedTension = rawTension.trim().toLowerCase();
        if (
          normalizedTension === 'calm' ||
          normalizedTension === 'tense' ||
          normalizedTension === 'crisis'
        ) {
          result.sceneTension = normalizedTension;
        }
        const rawFocus =
          typeof chronRaw.sceneFocus === 'string'
            ? chronRaw.sceneFocus.trim().toLowerCase()
            : typeof root.sceneFocus === 'string'
              ? root.sceneFocus.trim().toLowerCase()
              : '';
        if (rawFocus && rawFocus in SCENE_FOCUS_LABELS) {
          result.sceneFocus = rawFocus as SceneFocusKind;
        }
        const rawHasProg =
          chronRaw.hasProgressionEvent !== undefined
            ? chronRaw.hasProgressionEvent
            : root.hasProgressionEvent;
        if (typeof rawHasProg === 'boolean') {
          result.hasProgressionEvent = rawHasProg;
        }
      }
    } catch {
      result.chronicle = null;
    }
  }

  if (scope.includeSpeakers && root.dialogueSpeakers !== undefined && targetTurnIds.length > 0) {
    const rawSpk = root.dialogueSpeakers;
    if (Array.isArray(rawSpk)) {
      const primaryId = targetTurnIds[targetTurnIds.length - 1];
      const turn = session.messages.find((m) => m.id === primaryId);
      if (turn) {
        const tags = parseSpeakerAttributionJson(JSON.stringify(rawSpk), turn.content);
        if (tags.length > 0) result.dialogueSpeakersByTurn[primaryId] = tags;
      }
    } else if (rawSpk && typeof rawSpk === 'object') {
      const mapObj = rawSpk as Record<string, unknown>;
      for (const turnId of targetTurnIds) {
        const entry = mapObj[turnId];
        if (!Array.isArray(entry)) continue;
        const turn = session.messages.find((m) => m.id === turnId);
        if (!turn) continue;
        const tags = parseSpeakerAttributionJson(JSON.stringify(entry), turn.content);
        if (tags.length > 0) {
          result.dialogueSpeakersByTurn[turnId] = tags;
        }
      }
    }
  }

  return result;
}

export function applyUnifiedPostTurnResult(
  session: TheaterSession,
  parsed: UnifiedPostTurnParsed,
  options: {
    scope: PostTurnAnalyzerScope;
    turnIndex: number;
    now?: number;
    anachronismCandidates?: readonly PrematureCanonCandidate[];
  },
): ApplyUnifiedPostTurnResult {
  const now = options.now ?? Date.now();
  let working = session;
  let castSummary: ApplyCastReviewSummary | null = null;
  let chronicleSummary: ApplyStoryChroniclerSummary | null = null;
  let speakersTaggedCount = 0;
  const msgParts: string[] = [];

  if (options.scope.includeCast && parsed.cast && parsed.cast.cast.length > 0) {
    const castApplied = applyCastReviewResult(working, parsed.cast, {
      now,
      turnIndex: options.turnIndex,
    });
    working = castApplied.nextSession;
    castSummary = castApplied.summary;
    const summaryText = formatCastReviewSummaryMessage(castApplied.summary);
    if (
      castSummary.added.length > 0 ||
      castSummary.updated.length > 0 ||
      castSummary.bondShifts.length > 0
    ) {
      msgParts.push(summaryText);
    }
  }

  if (options.scope.includeChronicle && parsed.chronicle) {
    const chronApplied = applyStoryChroniclerResult(working, parsed.chronicle, {
      turnIndex: options.turnIndex,
      anachronismCandidates: options.anachronismCandidates,
    });
    working = chronApplied.nextSession;
    chronicleSummary = chronApplied.summary;
    if (chronSummaryHasChanges(chronApplied.summary)) {
      msgParts.push(formatStoryChroniclerSummary(chronApplied.summary));
    }
  }

  if (options.scope.includeSpeakers) {
    const tagEntries = Object.entries(parsed.dialogueSpeakersByTurn);
    if (tagEntries.length > 0) {
      let messagesChanged = false;
      const nextMessages = working.messages.map((msg) => {
        const incoming = parsed.dialogueSpeakersByTurn[msg.id];
        if (!incoming || incoming.length === 0) return msg;
        speakersTaggedCount += incoming.length;
        messagesChanged = true;
        return { ...msg, dialogueSpeakers: incoming };
      });
      if (messagesChanged) {
        working = { ...working, messages: nextMessages };
        msgParts.push(`识别 ${speakersTaggedCount} 句台词说话人`);
      }
    }
  }

  if (parsed.sceneTension) {
    working = { ...working, lastSceneTension: parsed.sceneTension };
  }
  const hasProgressionEvent = Boolean(parsed.hasProgressionEvent);
  if (working.progression && working.progression.mode !== 'off') {
    const nextProg = recordSceneFocusTurn(
      working.progression,
      parsed.sceneFocus ?? 'daily',
      hasProgressionEvent,
    );
    if (nextProg) {
      working = { ...working, progression: nextProg };
    }
  }

  const compactParts: string[] = [];
  if (castSummary) {
    if (castSummary.added.length > 0) compactParts.push(`+${castSummary.added.length} 人物`);
    else if (castSummary.updated.length > 0 || castSummary.bondShifts.length > 0) {
      compactParts.push(`${castSummary.updated.length + castSummary.bondShifts.length} 人物变动`);
    }
  }
  const hasConflicts = Boolean(chronicleSummary && chronicleSummary.conflictsDetected > 0);
  const anachronismsDetected = chronicleSummary?.anachronismsDetected ?? 0;
  const hasAnachronisms = anachronismsDetected > 0;
  if (chronicleSummary) {
    if (chronicleSummary.factsMerged > 0) {
      compactParts.push(`${chronicleSummary.factsMerged} 事实`);
    }
    if (chronicleSummary.conflictsDetected > 0) {
      compactParts.push(`⚠️ ${chronicleSummary.conflictsDetected} 冲突`);
    }
    if (anachronismsDetected > 0) {
      compactParts.push(`⚠️ ${anachronismsDetected} 处时间线超前`);
    }
  }
  if (speakersTaggedCount > 0) {
    compactParts.push(`${speakersTaggedCount} 句台词`);
  }
  const compactSummaryMessage =
    compactParts.length > 0
      ? `幕后已整理 · ${compactParts.join(' · ')}`
      : parsed.sceneTension || (chronicleSummary && chronSummaryHasChanges(chronicleSummary))
        ? '幕后已整理'
        : '幕后已整理，暂无新增变化';

  return {
    nextSession: working,
    castSummary,
    chronicleSummary,
    speakersTaggedCount,
    anachronismsDetected,
    summaryMessage: msgParts.join(' · ') || '已完成幕后整理，暂无新增变化。',
    compactSummaryMessage,
    hasConflicts,
    hasAnachronisms,
    sceneTension: parsed.sceneTension ?? null,
    sceneFocus: parsed.sceneFocus ?? null,
    hasProgressionEvent,
  };
}

function chronSummaryHasChanges(s: ApplyStoryChroniclerSummary): boolean {
  return (
    s.conflictsDetected > 0 ||
    (s.anachronismsDetected ?? 0) > 0 ||
    s.factsMerged > 0 ||
    s.anchorUpdated ||
    s.causesAdded > 0 ||
    s.eventsUpdated > 0 ||
    s.offstageUpdated
  );
}
