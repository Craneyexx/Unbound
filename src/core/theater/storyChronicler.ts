/**
 * Stage 7D — Background AI Story Chronicler (Pure TS).
 *
 * Designed to run strictly on the user's configured `summary` (fast/auxiliary) model AFTER
 * story prose is safely persisted — NEVER interfering with the main AI's prompt or token budget:
 * 1. Updates `StoryStateAnchor` (time, location, present characters, key carried items) while
 *    strictly honoring user `manuallyEditedFields` protection.
 * 2. Extracts structured continuity facts (`establishedFact`, `characterBelief`, `causalAttribution`,
 *    `relationshipShift`) with mandatory verbatim/grounded prose evidence (ignoring dialogue hearsay).
 * 3. Detects SEMANTIC contradictions against existing locked/protected facts (catching alias/paraphrase
 *    retcons like "那面铜镜" vs locked "青铜古镜") by referencing exact `existingFactId`.
 * 4. Dynamically tracks Living Canon Timeline divergence (`alteredCauses`, 4-state `eventTransitions`
 *    by exact `eventId`, `offstageUpdates`, and semantic `horizonSignal: 'advance' | 'hold'`).
 * 5. Partial-section fault isolation: malformed entries in one section never discard valid updates
 *    in sibling sections.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import { assistanceText } from './assistanceText.js';
import {
  computeHorizonAdvanceDecision,
  createDefaultDivergenceProfile,
  didLocationChange,
  mergeOffstageThreads,
  normalizeCanonEventStatus,
  normalizeDivergenceProfile,
  recordAlteredCauses,
  type CanonEventStatus,
} from './canonTimeline.js';
import {
  mergeContinuityDelta,
  normalizeContinuityLedger,
  parseLooseContinuityKind,
  recordSemanticContradiction,
  recordTimelineAnachronisms,
  type ContinuityFactKind,
  type ContinuityLedgerDelta,
} from './continuityLedger.js';
import type { PrematureCanonCandidate } from './canonRecall.js';
import { upsertTurnMemoryRecord } from './memoryLedger.js';
import type { TheaterSession } from './sessionStore.js';

export interface ChroniclerFactCandidate {
  kind: ContinuityFactKind;
  subject: string;
  detail: string;
  evidence: string;
  irreversible?: boolean;
}

export interface ChroniclerSemanticConflict {
  existingFactId: string;
  candidateDetail: string;
  reason: string;
  evidence: string;
}

export interface ChroniclerEventTransition {
  eventId: string;
  status: CanonEventStatus;
  note?: string;
}

export interface ChroniclerOffstageUpdate {
  id?: string;
  actorName: string;
  goal: string;
  progress: string;
  revealThrough: string;
  resolved: boolean;
}

export interface ChroniclerAnachronismAlert {
  term: string;
  reason: string;
  evidence: string;
  suggestedRedline: string;
  firstChapterIndex?: number;
  firstChapterTitle?: string;
  chapterLead?: number;
}

export interface StoryChroniclerOutput {
  stateAnchor?: {
    currentTime?: string;
    currentLocation?: string;
    presentCharacters?: string[];
    keyItems?: string[];
  };
  continuityFacts: ChroniclerFactCandidate[];
  semanticConflicts: ChroniclerSemanticConflict[];
  timelineAnachronisms?: ChroniclerAnachronismAlert[];
  canonUpdates?: {
    alteredCauses: string[];
    eventTransitions: ChroniclerEventTransition[];
    offstageUpdates: ChroniclerOffstageUpdate[];
    horizonSignal: 'advance' | 'hold' | null;
  };
}

export interface ApplyStoryChroniclerSummary {
  anchorUpdated: boolean;
  factsMerged: number;
  conflictsDetected: number;
  anachronismsDetected?: number;
  causesAdded: number;
  eventsUpdated: number;
  offstageUpdated: boolean;
  horizonAdvanced: boolean;
  memoryTurnsSettled?: number;
}

function asCleanString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function asStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

/**
 * Builds a concise, ID-grounded prompt for the `summary` auxiliary model.
 */
export function buildStoryChroniclerMessages(
  session: TheaterSession,
  options?: { maxRecentTurns?: number; anachronismCandidates?: readonly PrematureCanonCandidate[] },
): PromptChatMessage[] {
  const recentLimit = Math.max(1, options?.maxRecentTurns ?? 3);
  const recentTurns = session.messages.slice(-recentLimit).map((turn, idx, arr) => ({
    turnSequence: session.messages.length - arr.length + idx + 1,
    role: turn.role,
    speaker: turn.name,
    text: assistanceText(turn.content),
  }));

  const ledger = normalizeContinuityLedger(session.continuityLedger);
  const hasCanon = Boolean(session.canon || session.canonDivergence);
  const divergence = hasCanon
    ? normalizeDivergenceProfile(
        session.canonDivergence ??
          createDefaultDivergenceProfile(
            session.canon?.chapterIndex ?? 0,
            session.canon?.chapterTitle ?? '',
          ),
      )
    : null;

  const system = [
    '你是交互式小说的【AI 剧情场记与连续性核查器】（由独立摘要模型在后台运行，绝不续写剧情）。',
    '请仅基于提供的最新正文、现有账本与时间线快照，输出一个严格合法的 JSON 对象（不要输出解释或多余文字）。',
    '',
    '严格铁律：',
    '1. 忠实于叙述正文：严禁把人物对话引号内的吹嘘、撒谎、传闻或假设当成既成事实；每条 continuityFacts 与 semanticConflicts 必须附带来自正文的简短原句依据 evidence。',
    '2. 场景状态锚点（stateAnchor）：仅当本幕明确推进了时间、切换了地点、有角色到场/离场或主角/关键人物随身获得/失去重要物品时才填对应字段；没变化的字段直接省略。随身物品只记剧情关键物（钥匙、密笺、武器、法宝、证件等），绝不记桌椅茶杯等环境摆设。',
    '3. 结构化连续性事实（continuityFacts）：kind 只能是 establishedFact（已确立事实）、characterBelief（某角色已知/目睹/猜到的真相）、causalAttribution（事件真实因果）、relationshipShift（关系立场实质变化）。严格去重瘦身：时间、地点、在场人与随身物品清单已由 stateAnchor 单独维护，严禁重复记入「场景时间与地点」「当前位置」「随身携带清单」；一次性岔路路标、环境景物描写也不要入账；仅记录跨幕仍生效的重要事件、知情状态、因果与关系变动；更新同一主体时务必沿用 existingFacts 里已有的 subject 名称以便原位覆盖。无新增明确变化则输出 []。',
    '4. 语义级吃书冲突核查（semanticConflicts）：逐条核对输入中的 existingFacts（含别名、同义指代，例如锁定的“青铜古镜已彻底碎裂”与新幕“那面铜镜完好挂在墙上”）。一旦发现新幕正文与已有事实矛盾，严禁在 continuityFacts 覆盖它，必须通过 existingFactId 记入 semanticConflicts！',
    '5. 原著时间线与暗线（canonUpdates，仅当输入含 canonContext 时填写）：',
    '   - alteredCauses：仅记录本幕新产生的、不可逆改写原著前提的因果（每条简短明确，无则 []）；',
    '   - eventTransitions：仅当输入 pendingCanonEvents 中某事件在本幕明确变为 unfolded（已发生）/ diverged（已改写）/ averted（前提已毁、永久失效）时，按精确 eventId 报告；',
    '   - offstageUpdates：仅当本幕明确体现场外人物的新进展、新线索或已收束（resolved: true）时更新；',
    '   - horizonSignal：若本幕明显转场、推进阶段或开启新探索填 "advance"；若仍在原场景细聊/对峙填 "hold"；不确定填 null。',
    '6. 原著时间线超前核查（timelineAnachronisms，仅当输入含 canonContext 时填写）：结合 currentChapterIndex 与 anachronismCandidates（若有，来自本地全书首次出现章节探测），检查本幕正文是否把后期才建造/购置/成立/获得的地点、房产、势力、职位、称号、境界或核心异变提前写进了当前早期章节。务必区分：① 本来就存在只是原著晚提到的固有地理/老势力（不误报，放行）；② 确实在当前阶段尚未建造/尚未入住/尚未获得/尚未发生的后期状态（填入 timelineAnachronisms，附 reason、evidence 原句与 concise suggestedRedline）。无超前则输出 []。',
    '',
    'JSON Schema（缺失或无变化的字段可省略或留空数组）：',
    '{"stateAnchor":{"currentTime":"","currentLocation":"","presentCharacters":[],"keyItems":[]},"continuityFacts":[{"kind":"establishedFact","subject":"","detail":"","evidence":"","irreversible":false}],"semanticConflicts":[{"existingFactId":"","candidateDetail":"","reason":"","evidence":""}],"timelineAnachronisms":[{"term":"","reason":"","evidence":"","suggestedRedline":""}],"canonUpdates":{"alteredCauses":[],"eventTransitions":[{"eventId":"","status":"averted","note":""}],"offstageUpdates":[{"id":"","actorName":"","goal":"","progress":"","revealThrough":"","resolved":false}],"horizonSignal":null}}',
  ].join('\n');

  const payload: Record<string, unknown> = {
    protagonist: session.protagonistProfile?.name?.trim() || session.userName.trim() || '主角',
    currentStateAnchor: {
      currentTime: ledger.stateAnchor.currentTime,
      currentLocation: ledger.stateAnchor.currentLocation,
      presentCharacters: ledger.stateAnchor.presentCharacters,
      keyItems: ledger.stateAnchor.keyItems,
      manuallyProtectedFields: ledger.stateAnchor.manuallyEditedFields,
    },
    existingFacts: ledger.facts.map((f) => ({
      id: f.id,
      kind: f.kind,
      subject: f.subject,
      detail: f.detail,
      locked: f.locked,
    })),
    recentTurns,
  };

  if (divergence) {
    payload.canonContext = {
      bookTitle: session.canon?.bookTitle ?? session.title,
      currentChapterIndex: session.canon?.chapterIndex ?? divergence.horizon.chapterIndex,
      currentChapterTitle:
        divergence.horizon.lastChapterTitle || session.canon?.chapterTitle || '',
      alteredCauses: divergence.alteredCauses,
      pendingCanonEvents: divergence.pendingCanonEvents.map((e) => ({
        id: e.id,
        chapterTitle: e.chapterTitle,
        summary: e.summary,
        status: e.status,
        note: e.note,
      })),
      offstageThreads: divergence.offstageThreads
        .filter((t) => !t.resolved)
        .map((t) => ({
          id: t.id,
          actorName: t.actorName,
          goal: t.goal,
          progress: t.progress,
          revealThrough: t.revealThrough,
        })),
      ...(options?.anachronismCandidates && options.anachronismCandidates.length > 0
        ? { anachronismCandidates: options.anachronismCandidates }
        : {}),
    };
  }

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

function extractBalancedJsonObject(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return cleaned.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Tolerantly parses the summary AI's JSON output with per-section fault isolation.
 */
export function parseStoryChroniclerJson(raw: string): StoryChroniclerOutput {
  const empty: StoryChroniclerOutput = {
    continuityFacts: [],
    semanticConflicts: [],
  };
  const jsonText = extractBalancedJsonObject(raw);
  if (!jsonText) return empty;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
  const obj = parsed as Record<string, unknown>;

  // 1. State Anchor (optional)
  let stateAnchor: StoryChroniclerOutput['stateAnchor'];
  if (obj.stateAnchor && typeof obj.stateAnchor === 'object' && !Array.isArray(obj.stateAnchor)) {
    const sa = obj.stateAnchor as Record<string, unknown>;
    const currentTime = asCleanString(sa.currentTime);
    const currentLocation = asCleanString(sa.currentLocation);
    const presentCharacters = asStringArray(sa.presentCharacters);
    const keyItems = asStringArray(sa.keyItems);
    if (
      currentTime ||
      currentLocation ||
      (presentCharacters && presentCharacters.length > 0) ||
      (keyItems && keyItems.length > 0)
    ) {
      stateAnchor = {
        ...(currentTime ? { currentTime } : {}),
        ...(currentLocation ? { currentLocation } : {}),
        ...(presentCharacters && presentCharacters.length > 0 ? { presentCharacters } : {}),
        ...(keyItems && keyItems.length > 0 ? { keyItems } : {}),
      };
    }
  }

  // 2. Continuity Facts (section-isolated)
  const continuityFacts: ChroniclerFactCandidate[] = [];
  if (Array.isArray(obj.continuityFacts)) {
    for (const item of obj.continuityFacts) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const subject = asCleanString(row.subject);
      const detail = asCleanString(row.detail);
      const evidence = asCleanString(row.evidence);
      if (!subject || !detail) continue;
      continuityFacts.push({
        kind: parseLooseContinuityKind(asCleanString(row.kind)),
        subject,
        detail,
        evidence,
        irreversible: row.irreversible === true,
      });
    }
  }

  // 3. Semantic Conflicts (section-isolated)
  const semanticConflicts: ChroniclerSemanticConflict[] = [];
  if (Array.isArray(obj.semanticConflicts)) {
    for (const item of obj.semanticConflicts) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const existingFactId = asCleanString(row.existingFactId);
      const candidateDetail = asCleanString(row.candidateDetail);
      if (!existingFactId || !candidateDetail) continue;
      semanticConflicts.push({
        existingFactId,
        candidateDetail,
        reason: asCleanString(row.reason) || 'AI 场记检测到语义冲突',
        evidence: asCleanString(row.evidence),
      });
    }
  }

  // 4. Timeline Anachronisms (section-isolated)
  const timelineAnachronisms: ChroniclerAnachronismAlert[] = [];
  if (Array.isArray(obj.timelineAnachronisms)) {
    for (const item of obj.timelineAnachronisms) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const term = asCleanString(row.term);
      if (!term) continue;
      timelineAnachronisms.push({
        term,
        reason: asCleanString(row.reason) || '疑似把原著后期地点/身份/事件提前带入当前章节',
        evidence: asCleanString(row.evidence),
        suggestedRedline:
          asCleanString(row.suggestedRedline) ||
          `当前进度下「${term}」尚未出现/尚未成立，不得提前登场`,
      });
    }
  }

  // 5. Canon Updates (section-isolated)
  let canonUpdates: StoryChroniclerOutput['canonUpdates'];
  if (obj.canonUpdates && typeof obj.canonUpdates === 'object' && !Array.isArray(obj.canonUpdates)) {
    const cu = obj.canonUpdates as Record<string, unknown>;
    const alteredCauses = asStringArray(cu.alteredCauses) ?? [];

    const eventTransitions: ChroniclerEventTransition[] = [];
    if (Array.isArray(cu.eventTransitions)) {
      for (const item of cu.eventTransitions) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const eventId = asCleanString(row.eventId);
        const statusRaw = asCleanString(row.status);
        if (!eventId || !statusRaw) continue;
        eventTransitions.push({
          eventId,
          status: normalizeCanonEventStatus(statusRaw),
          note: asCleanString(row.note) || undefined,
        });
      }
    }

    const offstageUpdates: ChroniclerOffstageUpdate[] = [];
    if (Array.isArray(cu.offstageUpdates)) {
      for (const item of cu.offstageUpdates) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const actorName = asCleanString(row.actorName);
        const goal = asCleanString(row.goal);
        if (!actorName || !goal) continue;
        offstageUpdates.push({
          id: asCleanString(row.id) || undefined,
          actorName,
          goal,
          progress: asCleanString(row.progress),
          revealThrough: asCleanString(row.revealThrough),
          resolved: row.resolved === true,
        });
      }
    }

    const rawSignal = asCleanString(cu.horizonSignal).toLowerCase();
    const horizonSignal: 'advance' | 'hold' | null =
      rawSignal === 'advance' ? 'advance' : rawSignal === 'hold' ? 'hold' : null;

    if (
      alteredCauses.length > 0 ||
      eventTransitions.length > 0 ||
      offstageUpdates.length > 0 ||
      horizonSignal !== null
    ) {
      canonUpdates = {
        alteredCauses,
        eventTransitions,
        offstageUpdates,
        horizonSignal,
      };
    }
  }

  return {
    stateAnchor,
    continuityFacts,
    semanticConflicts,
    timelineAnachronisms,
    canonUpdates,
  };
}

/**
 * Applies verified Story Chronicler updates onto `session` immutably, strictly enforcing:
 * - User manual State Anchor field locks (`manuallyEditedFields`)
 * - Locked / causal / irreversible fact protection (never overwritten; routed to contradictions)
 * - Semantic alias conflict recording by exact `existingFactId`
 * - Branch isolation (never mutates original book or sibling branches)
 */
export function applyStoryChroniclerResult(
  session: TheaterSession,
  output: StoryChroniclerOutput,
  options?: {
    turnIndex?: number;
    reviewedTurnIds?: string[];
    anachronismCandidates?: readonly PrematureCanonCandidate[];
  },
): { nextSession: TheaterSession; summary: ApplyStoryChroniclerSummary } {
  const turnIndex = Math.max(0, options?.turnIndex ?? session.messages.length);
  const prevLedger = normalizeContinuityLedger(session.continuityLedger);
  let nextLedger = prevLedger;
  let conflictsDetected = 0;

  // 1. Record AI-detected semantic conflicts first (catches alias/paraphrase retcons!)
  const conflictedFactIds = new Set<string>();
  for (const sc of output.semanticConflicts) {
    const rec = recordSemanticContradiction(nextLedger, {
      existingFactId: sc.existingFactId,
      candidateDetail: sc.candidateDetail,
      reason: sc.reason,
      turnIndex,
    });
    nextLedger = rec.ledger;
    if (rec.added) {
      conflictsDetected += 1;
      conflictedFactIds.add(sc.existingFactId);
    }
  }

  // 2. Merge new facts & state anchor updates through local contradiction & manual-lock guard
  const delta: ContinuityLedgerDelta = {
    effectiveTurnIndex: turnIndex,
    ...(output.stateAnchor?.currentTime ? { currentTime: output.stateAnchor.currentTime } : {}),
    ...(output.stateAnchor?.currentLocation
      ? { currentLocation: output.stateAnchor.currentLocation }
      : {}),
    ...(output.stateAnchor?.presentCharacters
      ? { presentCharacters: output.stateAnchor.presentCharacters }
      : {}),
    ...(output.stateAnchor?.keyItems ? { keyItems: output.stateAnchor.keyItems } : {}),
    facts: output.continuityFacts.map((f) => ({
      kind: f.kind,
      subject: f.subject,
      detail: f.detail,
      turnSequence: turnIndex,
      locked: Boolean(f.irreversible),
    })),
  };

  const merged = mergeContinuityDelta(nextLedger, delta, turnIndex);
  nextLedger = merged.ledger;
  conflictsDetected += merged.addedContradictions.length;

  // 2b. Record suspected timeline anachronisms enriched by local first-appearance candidates
  let anachronismsDetected = 0;
  if (output.timelineAnachronisms && output.timelineAnachronisms.length > 0) {
    const candidateByKey = new Map(
      (options?.anachronismCandidates ?? []).map((c) => [c.term.trim().toLowerCase(), c]),
    );
    const enriched = output.timelineAnachronisms.map((a) => {
      const hit = candidateByKey.get(a.term.trim().toLowerCase());
      return {
        ...a,
        firstChapterIndex: a.firstChapterIndex ?? hit?.firstChapterIndex,
        firstChapterTitle: a.firstChapterTitle ?? hit?.firstChapterTitle,
        chapterLead: a.chapterLead ?? hit?.chapterLead,
      };
    });
    const rec = recordTimelineAnachronisms(nextLedger, enriched, turnIndex);
    nextLedger = rec.ledger;
    anachronismsDetected = rec.addedCount;
  }

  const anchorUpdated =
    JSON.stringify(prevLedger.stateAnchor) !== JSON.stringify(nextLedger.stateAnchor);
  const factsMerged = Math.max(
    0,
    output.continuityFacts.length - merged.addedContradictions.length,
  );

  // 3. Apply Canon Timeline & Horizon updates when present
  let nextDivergence = session.canonDivergence;
  let causesAdded = 0;
  let eventsUpdated = 0;
  let offstageUpdated = false;
  let horizonAdvanced = false;

  if (output.canonUpdates && (session.canon || session.canonDivergence)) {
    let profile = normalizeDivergenceProfile(
      session.canonDivergence ??
        createDefaultDivergenceProfile(
          session.canon?.chapterIndex ?? 0,
          session.canon?.chapterTitle ?? '',
        ),
    );

    if (output.canonUpdates.alteredCauses.length > 0) {
      const res = recordAlteredCauses(profile, output.canonUpdates.alteredCauses);
      profile = res.profile;
      causesAdded = res.addedCount;
    }

    if (output.canonUpdates.eventTransitions.length > 0 && profile.pendingCanonEvents.length > 0) {
      const byId = new Map(output.canonUpdates.eventTransitions.map((t) => [t.eventId, t]));
      profile = {
        ...profile,
        pendingCanonEvents: profile.pendingCanonEvents.map((ev) => {
          const hit = byId.get(ev.id);
          if (!hit) return ev;
          if (hit.status === ev.status && (!hit.note || hit.note === ev.note)) return ev;
          eventsUpdated += 1;
          return {
            ...ev,
            status: hit.status,
            note: hit.note ? (ev.note ? `${ev.note}；${hit.note}` : hit.note) : ev.note,
          };
        }),
      };
    }

    if (output.canonUpdates.offstageUpdates.length > 0) {
      const res = mergeOffstageThreads(profile, output.canonUpdates.offstageUpdates);
      profile = res.profile;
      offstageUpdated = res.changed;
    }

    if (output.canonUpdates.horizonSignal) {
      const curLoc = nextLedger.stateAnchor.currentLocation;
      const adv = computeHorizonAdvanceDecision({
        state: profile.horizon,
        currentTurn: turnIndex,
        currentLocation: curLoc,
        canonTouched: false,
        locationChanged: didLocationChange(profile.horizon.lastObservedLocation, curLoc),
        stageSignal: output.canonUpdates.horizonSignal,
      });
      profile = { ...profile, horizon: adv.nextState };
      horizonAdvanced = adv.shouldAdvance;
    }

    nextDivergence = profile;
  }

  // 4. Sync AI-reviewed turns into memoryLedger so chronicler completion clears stale `pending` flags
  let nextMemoryLedger = session.memoryLedger;
  let memoryTurnsSettled = 0;
  if (session.memoryLedger) {
    const allowedIds = options?.reviewedTurnIds ? new Set(options.reviewedTurnIds) : null;
    for (const rec of Object.values(session.memoryLedger.turns)) {
      if (rec.status !== 'pending') continue;
      if (allowedIds && !allowedIds.has(rec.turnId)) continue;
      const promotedFacts =
        rec.facts.length > 0 ? rec.facts : (rec.partialFacts ?? []);
      nextMemoryLedger = upsertTurnMemoryRecord(nextMemoryLedger, {
        ...rec,
        status: 'done',
        facts: promotedFacts,
        partialFacts: undefined,
        failureReason: undefined,
        updatedAt: Date.now(),
      });
      memoryTurnsSettled += 1;
    }
  }

  const changed =
    anchorUpdated ||
    factsMerged > 0 ||
    conflictsDetected > 0 ||
    anachronismsDetected > 0 ||
    causesAdded > 0 ||
    eventsUpdated > 0 ||
    offstageUpdated ||
    horizonAdvanced ||
    memoryTurnsSettled > 0;

  return {
    nextSession: changed
      ? {
          ...session,
          continuityLedger: nextLedger,
          canonDivergence: nextDivergence,
          memoryLedger: nextMemoryLedger,
        }
      : session,
    summary: {
      anchorUpdated,
      factsMerged,
      conflictsDetected,
      anachronismsDetected,
      causesAdded,
      eventsUpdated,
      offstageUpdated,
      horizonAdvanced,
      memoryTurnsSettled,
    },
  };
}

export function formatStoryChroniclerSummary(summary: ApplyStoryChroniclerSummary): string {
  const parts: string[] = [];
  if (summary.conflictsDetected > 0) {
    parts.push(`拦截 ${summary.conflictsDetected} 处连续性冲突`);
  }
  if ((summary.anachronismsDetected ?? 0) > 0) {
    parts.push(`发现 ${summary.anachronismsDetected} 处疑似时间线超前`);
  }
  if (summary.factsMerged > 0) {
    parts.push(`登记 ${summary.factsMerged} 条事实`);
  }
  if (summary.anchorUpdated) {
    parts.push('更新场景锚点');
  }
  if (summary.causesAdded > 0) {
    parts.push(`记入 ${summary.causesAdded} 条改写因果`);
  }
  if (summary.eventsUpdated > 0) {
    parts.push(`更新 ${summary.eventsUpdated} 项事件状态`);
  }
  if (summary.offstageUpdated) {
    parts.push('同步场外暗线');
  }
  if (summary.horizonAdvanced) {
    parts.push('推进原著风向');
  }
  if ((summary.memoryTurnsSettled ?? 0) > 0) {
    parts.push(`归档 ${summary.memoryTurnsSettled} 幕记忆`);
  }
  return parts.length > 0 ? `AI 场记完成：${parts.join(' · ')}` : 'AI 场记复盘完成，本幕无新增关键变更。';
}
