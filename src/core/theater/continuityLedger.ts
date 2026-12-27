/**
 * Branch-Isolated Story Continuity Ledger, State Anchor & Contradiction Guard.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero artificial business caps).
 * Aligned with YueJing's `StoryContinuityLedger.swift`:
 * - Tracks 4 structured continuity fact categories (`establishedFact`, `characterBelief`,
 *   `causalAttribution`, `relationshipShift`) with per-fact locking and irreversible-fact guard.
 * - Detects contradictions against locked/causal/irreversible facts instead of silently
 *   overwriting them, preserving both existing truth and rejected candidate for manual arbitration.
 * - Maintains a live `StoryStateAnchor` (time, location, present characters, key items,
 *   visited locations, met characters) with `manuallyEditedFields` protection against auto overwrite
 *   and `StateTransitionSignal` detection.
 * - Retains historical revisions so `sliceContinuityLedgerForFork` restores prior values cleanly
 *   when branching from an earlier turn.
 */

export type ContinuityFactKind =
  | 'establishedFact'
  | 'characterBelief'
  | 'causalAttribution'
  | 'relationshipShift';

export const CONTINUITY_FACT_KINDS: readonly ContinuityFactKind[] = [
  'establishedFact',
  'characterBelief',
  'causalAttribution',
  'relationshipShift',
] as const;

export const CONTINUITY_FACT_KIND_LABELS: Record<ContinuityFactKind, string> = {
  establishedFact: '已确立事实',
  characterBelief: '角色已知/猜到',
  causalAttribution: '事件真实因果',
  relationshipShift: '关系立场变化',
};

export interface ContinuityFact {
  id: string;
  kind: ContinuityFactKind;
  subject: string;
  detail: string;
  turnSequence?: number;
  locked: boolean;
  automaticTurn?: number;
  effectiveTurnIndex: number;
  updatedAt: number;
}

export interface ContinuityContradiction {
  id: string;
  subject: string;
  kind: ContinuityFactKind;
  existingFact: ContinuityFact;
  rejectedCandidate: ContinuityFact;
  turnIndex: number;
  reason: string;
  detectedAt: number;
}

export interface StateTransitionSignal {
  turnIndex: number;
  newlyVisitedLocation?: string;
  newlyMetCharacters: string[];
}

export type EditableAnchorField =
  | 'currentTime'
  | 'currentLocation'
  | 'presentCharacters'
  | 'keyItems';

export interface StoryStateAnchor {
  effectiveTurnIndex: number;
  currentTime: string;
  currentLocation: string;
  presentCharacters: string[];
  keyItems: string[];
  visitedLocations: string[];
  metCharacters: string[];
  manuallyEditedFields: EditableAnchorField[];
  lastTransitionSignal?: StateTransitionSignal;
}

export interface ContinuityLedgerDelta {
  facts?: Array<
    Omit<ContinuityFact, 'id' | 'updatedAt' | 'effectiveTurnIndex'> & {
      id?: string;
      updatedAt?: number;
      effectiveTurnIndex?: number;
    }
  >;
  currentTime?: string;
  currentLocation?: string;
  /** `undefined` means omitted; empty array explicitly clears list. */
  presentCharacters?: string[];
  keyItems?: string[];
  effectiveTurnIndex?: number;
}

export interface TimelineAnachronismAlert {
  id: string;
  term: string;
  reason: string;
  evidence: string;
  suggestedRedline: string;
  firstChapterIndex?: number;
  firstChapterTitle?: string;
  chapterLead?: number;
  turnIndex: number;
  detectedAt: number;
}

export interface ContinuityLedgerState {
  facts: ContinuityFact[];
  /** Superseded revisions retained so earlier forks recover prior values instead of losing them. */
  history: ContinuityFact[];
  stateAnchor: StoryStateAnchor;
  anchorHistory: StoryStateAnchor[];
  contradictions: ContinuityContradiction[];
  /** Suspected premature late-stage canon mentions awaiting user review / one-click redline. */
  anachronisms?: TimelineAnachronismAlert[];
}

export interface ContinuityMergeReport {
  ledger: ContinuityLedgerState;
  addedContradictions: ContinuityContradiction[];
  transitionSignal: StateTransitionSignal;
}

const IRREVERSIBLE_KEYWORDS = [
  '不可逆',
  '永久',
  '已死',
  '死亡',
  '身亡',
  '已故',
  '身死',
  '已毁',
  '摧毁',
  '彻底碎裂',
  'irreversible',
  'destroyed',
  'died',
  ' dead',
];

const BACKGROUND_PROPS = new Set([
  '桌子',
  '椅子',
  '桌椅',
  '茶杯',
  '茶桌',
  '木桌',
  '木椅',
  '背景摆设',
  'table',
  'chair',
  'cup',
  'teacup',
]);

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function parseLooseContinuityKind(raw?: string | null): ContinuityFactKind {
  const lower = (raw ?? '').trim().toLowerCase();
  if (
    lower.includes('belief') ||
    lower.includes('know') ||
    lower.includes('认知') ||
    lower.includes('猜') ||
    lower.includes('知情')
  ) {
    return 'characterBelief';
  }
  if (
    lower.includes('caus') ||
    lower.includes('reason') ||
    lower.includes('因果') ||
    lower.includes('原因') ||
    lower.includes('真相')
  ) {
    return 'causalAttribution';
  }
  if (
    lower.includes('relat') ||
    lower.includes('关系') ||
    lower.includes('立场') ||
    lower.includes('态度')
  ) {
    return 'relationshipShift';
  }
  return 'establishedFact';
}

export function createEmptyStateAnchor(): StoryStateAnchor {
  return {
    effectiveTurnIndex: 0,
    currentTime: '',
    currentLocation: '',
    presentCharacters: [],
    keyItems: [],
    visitedLocations: [],
    metCharacters: [],
    manuallyEditedFields: [],
  };
}

export function createEmptyContinuityLedger(): ContinuityLedgerState {
  return {
    facts: [],
    history: [],
    stateAnchor: createEmptyStateAnchor(),
    anchorHistory: [],
    contradictions: [],
  };
}

export function normalizeContinuityLedger(
  raw?: Partial<ContinuityLedgerState> | null,
): ContinuityLedgerState {
  if (!raw) return createEmptyContinuityLedger();
  const baseAnchor = createEmptyStateAnchor();
  const anchorRaw = raw.stateAnchor;
  const stateAnchor: StoryStateAnchor = anchorRaw
    ? {
        effectiveTurnIndex: Number.isFinite(anchorRaw.effectiveTurnIndex)
          ? Math.max(0, anchorRaw.effectiveTurnIndex)
          : 0,
        currentTime: typeof anchorRaw.currentTime === 'string' ? anchorRaw.currentTime : '',
        currentLocation:
          typeof anchorRaw.currentLocation === 'string' ? anchorRaw.currentLocation : '',
        presentCharacters: Array.isArray(anchorRaw.presentCharacters)
          ? dedupeStrings(anchorRaw.presentCharacters)
          : [],
        keyItems: Array.isArray(anchorRaw.keyItems) ? dedupeStrings(anchorRaw.keyItems) : [],
        visitedLocations: Array.isArray(anchorRaw.visitedLocations)
          ? dedupeStrings(anchorRaw.visitedLocations)
          : [],
        metCharacters: Array.isArray(anchorRaw.metCharacters)
          ? dedupeStrings(anchorRaw.metCharacters)
          : [],
        manuallyEditedFields: Array.isArray(anchorRaw.manuallyEditedFields)
          ? [...new Set(anchorRaw.manuallyEditedFields)]
          : [],
        lastTransitionSignal: anchorRaw.lastTransitionSignal
          ? {
              turnIndex: anchorRaw.lastTransitionSignal.turnIndex,
              newlyVisitedLocation: anchorRaw.lastTransitionSignal.newlyVisitedLocation,
              newlyMetCharacters: [...(anchorRaw.lastTransitionSignal.newlyMetCharacters ?? [])],
            }
          : undefined,
      }
    : baseAnchor;

  return {
    facts: Array.isArray(raw.facts) ? raw.facts.map((f) => ({ ...f })) : [],
    history: Array.isArray(raw.history) ? raw.history.map((f) => ({ ...f })) : [],
    stateAnchor,
    anchorHistory: Array.isArray(raw.anchorHistory)
      ? raw.anchorHistory.map((a) => ({
          ...a,
          presentCharacters: [...(a.presentCharacters ?? [])],
          keyItems: [...(a.keyItems ?? [])],
          visitedLocations: [...(a.visitedLocations ?? [])],
          metCharacters: [...(a.metCharacters ?? [])],
          manuallyEditedFields: [...(a.manuallyEditedFields ?? [])],
          lastTransitionSignal: a.lastTransitionSignal
            ? {
                ...a.lastTransitionSignal,
                newlyMetCharacters: [...(a.lastTransitionSignal.newlyMetCharacters ?? [])],
              }
            : undefined,
        }))
      : [],
    contradictions: Array.isArray(raw.contradictions)
      ? raw.contradictions.map((c) => ({
          ...c,
          existingFact: { ...c.existingFact },
          rejectedCandidate: { ...c.rejectedCandidate },
        }))
      : [],
    anachronisms: Array.isArray(raw.anachronisms)
      ? raw.anachronisms
          .filter((a) => a && typeof a.term === 'string' && a.term.trim())
          .map((a) => ({ ...a }))
      : [],
  };
}

export function cloneContinuityLedger(
  raw?: ContinuityLedgerState | null,
): ContinuityLedgerState | undefined {
  if (!raw) return undefined;
  return normalizeContinuityLedger(raw);
}

export function isProtectedContinuityFact(fact: ContinuityFact): boolean {
  if (fact.locked || fact.kind === 'causalAttribution') return true;
  const lower = fact.detail.toLowerCase();
  return IRREVERSIBLE_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()));
}

function anchorsEqual(a: StoryStateAnchor, b: StoryStateAnchor): boolean {
  return (
    a.effectiveTurnIndex === b.effectiveTurnIndex &&
    a.currentTime === b.currentTime &&
    a.currentLocation === b.currentLocation &&
    a.presentCharacters.join('\u0000') === b.presentCharacters.join('\u0000') &&
    a.keyItems.join('\u0000') === b.keyItems.join('\u0000') &&
    a.visitedLocations.join('\u0000') === b.visitedLocations.join('\u0000') &&
    a.metCharacters.join('\u0000') === b.metCharacters.join('\u0000') &&
    a.manuallyEditedFields.join('\u0000') === b.manuallyEditedFields.join('\u0000')
  );
}

function applyAnchorDelta(
  previous: StoryStateAnchor,
  delta: ContinuityLedgerDelta,
  turn: number,
  manual: boolean,
): { anchor: StoryStateAnchor; signal: StateTransitionSignal } {
  const anchor: StoryStateAnchor = {
    ...previous,
    presentCharacters: [...previous.presentCharacters],
    keyItems: [...previous.keyItems],
    visitedLocations: [...previous.visitedLocations],
    metCharacters: [...previous.metCharacters],
    manuallyEditedFields: [...previous.manuallyEditedFields],
    lastTransitionSignal: previous.lastTransitionSignal
      ? {
          ...previous.lastTransitionSignal,
          newlyMetCharacters: [...previous.lastTransitionSignal.newlyMetCharacters],
        }
      : undefined,
  };
  const signal: StateTransitionSignal = { turnIndex: turn, newlyMetCharacters: [] };
  if (turn < anchor.effectiveTurnIndex) {
    return { anchor, signal };
  }

  const manualSet = new Set<EditableAnchorField>(anchor.manuallyEditedFields);

  const canWrite = (field: EditableAnchorField): boolean => manual || !manualSet.has(field);

  if (delta.currentTime !== undefined && canWrite('currentTime')) {
    anchor.currentTime = delta.currentTime.trim();
    if (manual) manualSet.add('currentTime');
  }
  if (delta.currentLocation !== undefined && canWrite('currentLocation')) {
    anchor.currentLocation = delta.currentLocation.trim();
    if (manual) manualSet.add('currentLocation');
  }
  if (delta.presentCharacters !== undefined && canWrite('presentCharacters')) {
    anchor.presentCharacters = dedupeStrings(delta.presentCharacters);
    if (manual) manualSet.add('presentCharacters');
  }
  if (delta.keyItems !== undefined && canWrite('keyItems')) {
    const cleaned = dedupeStrings(delta.keyItems).filter(
      (item) => manual || !BACKGROUND_PROPS.has(item.toLowerCase()),
    );
    anchor.keyItems = cleaned;
    if (manual) manualSet.add('keyItems');
  }

  anchor.manuallyEditedFields = [...manualSet];

  if (
    anchor.currentLocation &&
    !anchor.visitedLocations.some((v) => normKey(v) === normKey(anchor.currentLocation))
  ) {
    signal.newlyVisitedLocation = anchor.currentLocation;
    anchor.visitedLocations.push(anchor.currentLocation);
  }

  const knownMet = new Set(anchor.metCharacters.map((m) => normKey(m)));
  const newlyMet = anchor.presentCharacters.filter((name) => !knownMet.has(normKey(name)));
  if (newlyMet.length > 0) {
    signal.newlyMetCharacters = newlyMet;
    anchor.metCharacters.push(...newlyMet);
  }

  if (signal.newlyVisitedLocation || signal.newlyMetCharacters.length > 0) {
    anchor.lastTransitionSignal = signal;
  }

  if (!anchorsEqual(previous, anchor)) {
    anchor.effectiveTurnIndex = turn;
  }

  return { anchor, signal };
}

function recordHistory(
  prevFacts: ContinuityFact[],
  nextFacts: ContinuityFact[],
  prevHistory: ContinuityFact[],
): ContinuityFact[] {
  const currentTurns = new Map<string, number>();
  for (const f of nextFacts) {
    const cur = currentTurns.get(f.id);
    currentTurns.set(f.id, cur === undefined ? f.effectiveTurnIndex : Math.max(cur, f.effectiveTurnIndex));
  }
  const filtered = prevHistory.filter((item) => {
    const threshold = currentTurns.get(item.id);
    return threshold === undefined ? true : item.effectiveTurnIndex < threshold;
  });
  for (const old of prevFacts) {
    const threshold = currentTurns.get(old.id);
    if (threshold !== undefined && old.effectiveTurnIndex < threshold) {
      filtered.push({ ...old });
    }
  }
  return filtered;
}

function recordAnchorHistory(
  prevAnchor: StoryStateAnchor,
  nextAnchor: StoryStateAnchor,
  prevHistory: StoryStateAnchor[],
): StoryStateAnchor[] {
  if (anchorsEqual(prevAnchor, nextAnchor)) return prevHistory;
  const list = [...prevHistory];
  if (
    list.length === 0 &&
    (prevAnchor.currentTime ||
      prevAnchor.currentLocation ||
      prevAnchor.presentCharacters.length > 0 ||
      prevAnchor.keyItems.length > 0)
  ) {
    list.push({ ...prevAnchor });
  }
  if (list.length > 0 && list[list.length - 1].effectiveTurnIndex === nextAnchor.effectiveTurnIndex) {
    list[list.length - 1] = { ...nextAnchor };
  } else if (
    list.length === 0 ||
    nextAnchor.effectiveTurnIndex >= list[list.length - 1].effectiveTurnIndex
  ) {
    list.push({ ...nextAnchor });
  }
  return list;
}

/**
 * Merges incoming automatic continuity facts and state anchor updates into the ledger.
 * Protected facts (locked, causalAttribution, or irreversible keywords) are NEVER silently
 * overwritten; conflicting candidates are captured in `contradictions` for explicit user review.
 */
export const DEFAULT_CONTINUITY_ACTIVE_WINDOW = 8;

export interface ContinuityPromptOptions {
  /** Current narrative turn count / anchor index used for Hot/Warm/Cold partitioning. */
  currentTurnIndex?: number;
  /** Latest user action + recent scene tail used to wake up relevant archived facts on demand. */
  queryText?: string;
  /** Active/present character names used to wake up relevant archived facts on demand. */
  activeEntities?: readonly string[];
  /** Number of recent turns kept hot automatically (default `8`). */
  recentWindowTurns?: number;
}

export interface PartitionedContinuityFacts {
  /** Locked, causal, irreversible, or recent-window facts (always injected & visible). */
  hotFacts: ContinuityFact[];
  /** Older unlocked facts woken up by current action/entities/scene context. */
  recalledFacts: ContinuityFact[];
  /** Older unlocked facts kept stored intact but folded out of prompt & main screen until needed. */
  archivedFacts: ContinuityFact[];
}

const ANCHOR_MIRROR_SUBJECTS = new Set([
  '场景时间与地点',
  '时间与地点',
  '当前时间与地点',
  '当前时间',
  '当前地点',
  '当前场景',
  '当前位置',
  '随身物品',
  '随身关键物',
  '携带物品',
  '在场人物',
  '在场角色',
  '场景状态',
]);

const CARRY_ENUMERATION_RE = /身边带着|随身带着|随身携带|携带|拿着|背着|腰间挂着|怀里揣着/;

function isRedundantAnchorMirrorFact(
  candidate: { kind: ContinuityFactKind; subject: string; detail: string; locked?: boolean },
  effectiveAnchor: StoryStateAnchor,
): boolean {
  if (candidate.kind !== 'establishedFact' || candidate.locked) return false;
  const lowerDetail = candidate.detail.toLowerCase();
  if (IRREVERSIBLE_KEYWORDS.some((kw) => lowerDetail.includes(kw.toLowerCase()))) return false;

  const cleanSubj = candidate.subject.replace(/\s+/g, '');
  if (ANCHOR_MIRROR_SUBJECTS.has(cleanSubj)) {
    const hasAnchor = Boolean(
      effectiveAnchor.currentTime.trim() ||
        effectiveAnchor.currentLocation.trim() ||
        effectiveAnchor.presentCharacters.length > 0 ||
        effectiveAnchor.keyItems.length > 0,
    );
    if (hasAnchor) return true;
  }

  // Skip auto-generated inventory mirror prose when 2+ carried items are already tracked in stateAnchor.keyItems
  if (effectiveAnchor.keyItems.length >= 2 && CARRY_ENUMERATION_RE.test(candidate.detail)) {
    let matchedItems = 0;
    for (const item of effectiveAnchor.keyItems) {
      const cleanItem = item.replace(/[《》「」『』]/g, '').trim();
      if (cleanItem.length >= 2 && candidate.detail.includes(cleanItem)) {
        matchedItems += 1;
        if (matchedItems >= 2) return true;
      }
    }
  }

  return false;
}

const ARCHIVE_STOP_GRAMS = new Set([
  '自己', '他们', '她们', '我们', '你们', '这个', '那个', '这里', '那里', '已经', '之前',
  '当时', '现在', '还是', '可以', '没有', '不是', '知道', '看见', '听见', '时候', '地方',
  '事情', '东西', '一个', '一些', '一下', '一起', '开始', '继续', '直接', '突然', '慢慢',
  '轻轻', '微微', '看着', '说道', '问道', '笑道', '然后', '但是', '因为', '所以', '如果',
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '上', '也',
]);

function matchesArchivedDetailQuery(detailLower: string, queryLower: string): boolean {
  const runs = detailLower.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of runs) {
    // Check 3-char grams first (most specific), then 2-char grams if run is short or exact proper cue
    for (let i = 0; i <= run.length - 3; i += 1) {
      const tri = run.slice(i, i + 3);
      if (!ARCHIVE_STOP_GRAMS.has(tri) && queryLower.includes(tri)) {
        return true;
      }
    }
    for (let i = 0; i <= run.length - 2; i += 1) {
      const bi = run.slice(i, i + 2);
      if (!ARCHIVE_STOP_GRAMS.has(bi) && !BACKGROUND_PROPS.has(bi) && queryLower.includes(bi)) {
        return true;
      }
    }
  }
  const latin = detailLower.match(/[a-z0-9_-]{3,}/g) ?? [];
  return latin.some((tok) => queryLower.includes(tok));
}

/**
 * Partitions continuity facts into Hot (locked/causal/irreversible/recent), Recalled
 * (older unlocked facts matching current query or active entities), and Archived (older
 * unlocked facts folded out of active prompt & primary UI screen without deleting any data).
 */
export function partitionContinuityFacts(
  facts: readonly ContinuityFact[],
  options?: ContinuityPromptOptions,
): PartitionedContinuityFacts {
  const valid = facts.filter((f) => f.subject.trim() && f.detail.trim());
  const windowTurns = Math.max(1, options?.recentWindowTurns ?? DEFAULT_CONTINUITY_ACTIVE_WINDOW);
  const currentTurn = options?.currentTurnIndex;
  const query = (options?.queryText ?? '').trim().toLowerCase();
  const entityTerms = (options?.activeEntities ?? [])
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length >= 2);

  const hotFacts: ContinuityFact[] = [];
  const recalledFacts: ContinuityFact[] = [];
  const archivedFacts: ContinuityFact[] = [];

  for (const fact of valid) {
    const turnPos = fact.turnSequence ?? fact.effectiveTurnIndex;
    const isHot =
      isProtectedContinuityFact(fact) ||
      currentTurn === undefined ||
      currentTurn <= windowTurns ||
      turnPos >= currentTurn - windowTurns ||
      fact.effectiveTurnIndex >= currentTurn - windowTurns;

    if (isHot) {
      hotFacts.push(fact);
      continue;
    }

    const subjLower = fact.subject.trim().toLowerCase();
    const detailLower = fact.detail.trim().toLowerCase();
    const matchesEntity =
      entityTerms.some((e) => subjLower.includes(e) || (e.length >= 2 && detailLower.includes(e)));
    const matchesQuery =
      query.length > 0 &&
      ((subjLower.length >= 2 && query.includes(subjLower)) ||
        matchesArchivedDetailQuery(detailLower, query));

    if (matchesEntity || matchesQuery) {
      recalledFacts.push(fact);
    } else {
      archivedFacts.push(fact);
    }
  }

  return { hotFacts, recalledFacts, archivedFacts };
}

export function isArchivedContinuityFact(
  fact: ContinuityFact,
  options?: ContinuityPromptOptions,
): boolean {
  return partitionContinuityFacts([fact], options).archivedFacts.length === 1;
}

export function mergeContinuityDelta(
  rawLedger: ContinuityLedgerState | undefined,
  delta: ContinuityLedgerDelta,
  effectiveTurnIndex?: number,
): ContinuityMergeReport {
  const base = normalizeContinuityLedger(rawLedger);
  const turn = effectiveTurnIndex ?? delta.effectiveTurnIndex ?? base.stateAnchor.effectiveTurnIndex;
  const now = Date.now();
  const nextFacts = base.facts.map((f) => ({ ...f }));
  const addedContradictions: ContinuityContradiction[] = [];
  const nextContradictions = [...base.contradictions];

  const { anchor: nextAnchor, signal } = applyAnchorDelta(base.stateAnchor, delta, turn, false);

  for (const rawCandidate of delta.facts ?? []) {
    const subject = rawCandidate.subject.trim();
    const detail = rawCandidate.detail.trim();
    if (!subject || !detail) continue;

    // Source deduplication: skip redundant automatic mirrors of stateAnchor fields/inventory.
    if (
      isRedundantAnchorMirrorFact(
        {
          kind: rawCandidate.kind,
          subject,
          detail,
          locked: rawCandidate.locked,
        },
        nextAnchor,
      )
    ) {
      continue;
    }

    const candidateTurn =
      effectiveTurnIndex ??
      (delta.effectiveTurnIndex && delta.effectiveTurnIndex > 0
        ? delta.effectiveTurnIndex
        : rawCandidate.effectiveTurnIndex ?? turn);

    const candidate: ContinuityFact = {
      id: rawCandidate.id || makeId('cf'),
      kind: rawCandidate.kind,
      subject,
      detail,
      turnSequence: rawCandidate.turnSequence,
      locked: rawCandidate.locked ?? false,
      automaticTurn: candidateTurn,
      effectiveTurnIndex: candidateTurn,
      updatedAt: rawCandidate.updatedAt ?? now,
    };

    const matchIndices: number[] = [];
    for (let i = 0; i < nextFacts.length; i += 1) {
      if (
        nextFacts[i].kind === candidate.kind &&
        normKey(nextFacts[i].subject) === normKey(candidate.subject)
      ) {
        matchIndices.push(i);
      }
    }

    // Exact duplicate detail -> skip
    if (matchIndices.some((idx) => normKey(nextFacts[idx].detail) === normKey(candidate.detail))) {
      continue;
    }

    const protectedIdx = matchIndices.find((idx) => isProtectedContinuityFact(nextFacts[idx]));
    if (protectedIdx !== undefined) {
      const existingFact = nextFacts[protectedIdx];
      const alreadyLogged = nextContradictions.some(
        (c) =>
          c.existingFact.id === existingFact.id &&
          normKey(c.rejectedCandidate.detail) === normKey(candidate.detail),
      );
      if (!alreadyLogged) {
        const conflict: ContinuityContradiction = {
          id: makeId('cc'),
          subject: candidate.subject,
          kind: candidate.kind,
          existingFact: { ...existingFact },
          rejectedCandidate: candidate,
          turnIndex: candidate.effectiveTurnIndex,
          reason: existingFact.locked
            ? '与已锁定的连续性事实冲突'
            : existingFact.kind === 'causalAttribution'
              ? '与已确立的事件真实因果冲突'
              : '与不可逆状态事实冲突',
          detectedAt: now,
        };
        addedContradictions.push(conflict);
        nextContradictions.push(conflict);
      }
      continue;
    }

    if (matchIndices.length > 0) {
      const targetIdx = matchIndices[0];
      if (candidate.effectiveTurnIndex < nextFacts[targetIdx].effectiveTurnIndex) {
        continue;
      }
      nextFacts[targetIdx] = {
        ...nextFacts[targetIdx],
        detail: candidate.detail,
        turnSequence: candidate.turnSequence ?? nextFacts[targetIdx].turnSequence,
        effectiveTurnIndex: candidate.effectiveTurnIndex,
        locked: candidate.locked,
        automaticTurn: candidate.automaticTurn,
        updatedAt: candidate.updatedAt,
      };
    } else {
      nextFacts.push(candidate);
    }
  }

  const nextHistory = recordHistory(base.facts, nextFacts, base.history);
  const nextAnchorHistory = recordAnchorHistory(base.stateAnchor, nextAnchor, base.anchorHistory);

  return {
    ledger: {
      facts: nextFacts,
      history: nextHistory,
      stateAnchor: nextAnchor,
      anchorHistory: nextAnchorHistory,
      contradictions: nextContradictions,
      anachronisms: base.anachronisms ? base.anachronisms.map((a) => ({ ...a })) : [],
    },
    addedContradictions,
    transitionSignal: signal,
  };
}

/**
 * Manually creates or updates a continuity fact (always clears `automaticTurn`).
 */
export function upsertContinuityFact(
  rawLedger: ContinuityLedgerState | undefined,
  input: {
    id?: string;
    kind: ContinuityFactKind;
    subject: string;
    detail: string;
    turnSequence?: number;
    locked?: boolean;
    effectiveTurnIndex?: number;
  },
): ContinuityLedgerState {
  const base = normalizeContinuityLedger(rawLedger);
  const subject = input.subject.trim();
  const detail = input.detail.trim();
  if (!subject || !detail) return base;

  const now = Date.now();
  const nextFacts = base.facts.map((f) => ({ ...f }));
  const existingIdx = input.id ? nextFacts.findIndex((f) => f.id === input.id) : -1;

  const clean: ContinuityFact = {
    id: input.id || makeId('cf'),
    kind: input.kind,
    subject,
    detail,
    turnSequence: input.turnSequence,
    locked: input.locked ?? true,
    automaticTurn: undefined,
    effectiveTurnIndex:
      input.effectiveTurnIndex ??
      (existingIdx >= 0 ? nextFacts[existingIdx].effectiveTurnIndex : base.stateAnchor.effectiveTurnIndex),
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    nextFacts[existingIdx] = clean;
  } else {
    nextFacts.push(clean);
  }

  return {
    ...base,
    facts: nextFacts,
    history: recordHistory(base.facts, nextFacts, base.history),
  };
}

export function deleteContinuityFact(
  rawLedger: ContinuityLedgerState | undefined,
  factId: string,
): ContinuityLedgerState {
  const base = normalizeContinuityLedger(rawLedger);
  return {
    ...base,
    facts: base.facts.filter((f) => f.id !== factId),
    contradictions: base.contradictions.filter((c) => c.existingFact.id !== factId),
  };
}

/**
 * Records a semantic contradiction flagged by the summary AI (catching alias/paraphrase retcons
 * such as "铜镜" vs locked "青铜古镜") without overwriting the existing fact.
 */
export function recordSemanticContradiction(
  rawLedger: ContinuityLedgerState | undefined,
  input: {
    existingFactId: string;
    candidateDetail: string;
    reason?: string;
    turnIndex: number;
  },
): { ledger: ContinuityLedgerState; added: boolean } {
  const base = normalizeContinuityLedger(rawLedger);
  const existingFact = base.facts.find((f) => f.id === input.existingFactId);
  const cleanDetail = input.candidateDetail.trim();
  if (!existingFact || !cleanDetail) {
    return { ledger: base, added: false };
  }
  if (normKey(existingFact.detail) === normKey(cleanDetail)) {
    return { ledger: base, added: false };
  }
  const alreadyLogged = base.contradictions.some(
    (c) =>
      c.existingFact.id === existingFact.id &&
      normKey(c.rejectedCandidate.detail) === normKey(cleanDetail),
  );
  if (alreadyLogged) {
    return { ledger: base, added: false };
  }
  const now = Date.now();
  const conflict: ContinuityContradiction = {
    id: makeId('cc'),
    subject: existingFact.subject,
    kind: existingFact.kind,
    existingFact: { ...existingFact },
    rejectedCandidate: {
      id: makeId('cf'),
      kind: existingFact.kind,
      subject: existingFact.subject,
      detail: cleanDetail,
      turnSequence: input.turnIndex,
      locked: false,
      automaticTurn: input.turnIndex,
      effectiveTurnIndex: input.turnIndex,
      updatedAt: now,
    },
    turnIndex: input.turnIndex,
    reason: input.reason?.trim() || 'AI 场记检测到与已确立事实语义冲突',
    detectedAt: now,
  };
  return {
    ledger: {
      ...base,
      contradictions: [...base.contradictions, conflict],
    },
    added: true,
  };
}

/**
 * Resolves a detected contradiction explicitly:
 * - `keep-existing`: dismisses the rejected candidate and preserves the locked/existing fact.
 * - `accept-candidate`: updates the existing fact to the candidate's detail (and keeps it locked).
 */
export function resolveContinuityContradiction(
  rawLedger: ContinuityLedgerState | undefined,
  contradictionId: string,
  resolution: 'keep-existing' | 'accept-candidate',
): ContinuityLedgerState {
  const base = normalizeContinuityLedger(rawLedger);
  const conflict = base.contradictions.find((c) => c.id === contradictionId);
  if (!conflict) return base;

  const remaining = base.contradictions.filter((c) => c.id !== contradictionId);
  if (resolution === 'keep-existing') {
    return { ...base, contradictions: remaining };
  }

  const nextFacts = base.facts.map((f) =>
    f.id === conflict.existingFact.id
      ? {
          ...f,
          detail: conflict.rejectedCandidate.detail,
          turnSequence: conflict.rejectedCandidate.turnSequence ?? f.turnSequence,
          effectiveTurnIndex: Math.max(f.effectiveTurnIndex, conflict.turnIndex),
          locked: true,
          automaticTurn: undefined,
          updatedAt: Date.now(),
        }
      : f,
  );

  return {
    ...base,
    facts: nextFacts,
    history: recordHistory(base.facts, nextFacts, base.history),
    contradictions: remaining,
  };
}

/**
 * Applies a manual edit to the Story State Anchor and marks edited fields as manually protected
 * so subsequent automatic deltas will not silently clobber user corrections.
 */
export function applyManualStateAnchorEdit(
  rawLedger: ContinuityLedgerState | undefined,
  effectiveTurnIndex: number,
  patch: {
    currentTime?: string;
    currentLocation?: string;
    presentCharacters?: string[];
    keyItems?: string[];
  },
): ContinuityLedgerState {
  const base = normalizeContinuityLedger(rawLedger);
  const { anchor } = applyAnchorDelta(base.stateAnchor, patch, effectiveTurnIndex, true);
  return {
    ...base,
    stateAnchor: anchor,
    anchorHistory: recordAnchorHistory(base.stateAnchor, anchor, base.anchorHistory),
  };
}

/**
 * Records suspected timeline anachronisms detected by the summary AI (optionally enriched
 * by the local whole-book first-appearance index). Deduplicates by normalized term.
 */
export function recordTimelineAnachronisms(
  rawLedger: ContinuityLedgerState | undefined,
  items: ReadonlyArray<{
    term: string;
    reason?: string;
    evidence?: string;
    suggestedRedline?: string;
    firstChapterIndex?: number;
    firstChapterTitle?: string;
    chapterLead?: number;
  }>,
  turnIndex: number,
): { ledger: ContinuityLedgerState; addedCount: number } {
  const base = normalizeContinuityLedger(rawLedger);
  const existing = base.anachronisms ? base.anachronisms.map((a) => ({ ...a })) : [];
  const seenTerms = new Set(existing.map((a) => normKey(a.term)));
  let addedCount = 0;
  const now = Date.now();

  for (const item of items) {
    const term = item.term.trim();
    const key = normKey(term);
    if (!term || seenTerms.has(key)) continue;
    // Skip if user already locked a timeline redline for this term
    const alreadyRedlined = base.facts.some(
      (f) => f.locked && f.subject.includes('时间线红线') && normKey(f.subject).includes(key),
    );
    if (alreadyRedlined) continue;
    seenTerms.add(key);
    existing.push({
      id: makeId('ta'),
      term,
      reason: item.reason?.trim() || '疑似把原著后期地点/身份/事件提前带入当前章节',
      evidence: item.evidence?.trim() || '',
      suggestedRedline:
        item.suggestedRedline?.trim() ||
        `当前进度下「${term}」尚未出现/尚未成立，不得提前登场或作为既成事实`,
      firstChapterIndex: item.firstChapterIndex,
      firstChapterTitle: item.firstChapterTitle,
      chapterLead: item.chapterLead,
      turnIndex: Math.max(0, turnIndex),
      detectedAt: now,
    });
    addedCount += 1;
  }

  if (addedCount === 0) return { ledger: base, addedCount: 0 };
  return {
    ledger: {
      ...base,
      anachronisms: existing,
    },
    addedCount,
  };
}

export function dismissTimelineAnachronism(
  rawLedger: ContinuityLedgerState | undefined,
  alertId: string,
): ContinuityLedgerState {
  const base = normalizeContinuityLedger(rawLedger);
  return {
    ...base,
    anachronisms: (base.anachronisms ?? []).filter((a) => a.id !== alertId),
  };
}

/**
 * Promotes a timeline anachronism alert into a locked continuity redline fact and returns
 * the concise `redlineText` so callers can also append it to `canonDivergence.forbiddenEvents`.
 */
export function promoteAnachronismToRedline(
  rawLedger: ContinuityLedgerState | undefined,
  alertId: string,
  turnIndex?: number,
): { ledger: ContinuityLedgerState; redlineText: string | null } {
  const base = normalizeContinuityLedger(rawLedger);
  const target = (base.anachronisms ?? []).find((a) => a.id === alertId);
  if (!target) return { ledger: base, redlineText: null };

  const redlineText = target.suggestedRedline.trim()
    ? target.suggestedRedline.trim()
    : `当前进度下「${target.term}」尚未出现/尚未成立，严禁提前出现`;
  const withoutAlert: ContinuityLedgerState = {
    ...base,
    anachronisms: (base.anachronisms ?? []).filter((a) => a.id !== alertId),
  };
  const nextLedger = upsertContinuityFact(withoutAlert, {
    kind: 'establishedFact',
    subject: `时间线红线 · ${target.term}`,
    detail: redlineText,
    locked: true,
    turnSequence: turnIndex ?? target.turnIndex,
    effectiveTurnIndex: turnIndex ?? target.turnIndex,
  });
  return { ledger: nextLedger, redlineText };
}

/**
 * Slices continuity ledger and state anchor strictly through `maxTurnIndex` (inclusive)
 * for non-destructive branch forking:
 * - Facts updated after `maxTurnIndex` recover their latest historical revision <= `maxTurnIndex`.
 * - Facts created strictly after `maxTurnIndex` are excluded.
 * - Contradictions are cleared on the fresh child branch.
 * - Anachronism alerts retain only those detected on or before `maxTurnIndex`.
 */
export function sliceContinuityLedgerForFork(
  rawLedger: ContinuityLedgerState | undefined,
  maxTurnIndex: number,
): ContinuityLedgerState | undefined {
  if (!rawLedger) return undefined;
  const base = normalizeContinuityLedger(rawLedger);
  const cutoff = Math.max(0, maxTurnIndex);

  const priorById = new Map<string, ContinuityFact>();
  for (const h of base.history) {
    if (h.effectiveTurnIndex > cutoff) continue;
    const prev = priorById.get(h.id);
    if (!prev || h.effectiveTurnIndex >= prev.effectiveTurnIndex) {
      priorById.set(h.id, { ...h });
    }
  }

  const slicedFacts: ContinuityFact[] = [];
  for (const f of base.facts) {
    if (f.effectiveTurnIndex <= cutoff) {
      slicedFacts.push({ ...f });
    } else {
      const prior = priorById.get(f.id);
      if (prior) slicedFacts.push(prior);
    }
  }

  const selectedTurns = new Map(slicedFacts.map((f) => [f.id, f.effectiveTurnIndex]));
  const slicedHistory = base.history
    .filter((h) => {
      if (h.effectiveTurnIndex > cutoff) return false;
      const t = selectedTurns.get(h.id);
      return t === undefined ? false : h.effectiveTurnIndex < t;
    })
    .map((h) => ({ ...h }));

  const slicedAnchorHistory = base.anchorHistory
    .filter((a) => a.effectiveTurnIndex <= cutoff)
    .map((a) => ({
      ...a,
      presentCharacters: [...a.presentCharacters],
      keyItems: [...a.keyItems],
      visitedLocations: [...a.visitedLocations],
      metCharacters: [...a.metCharacters],
      manuallyEditedFields: [...a.manuallyEditedFields],
    }));

  const slicedAnchor =
    base.stateAnchor.effectiveTurnIndex <= cutoff
      ? { ...base.stateAnchor }
      : slicedAnchorHistory.length > 0
        ? { ...slicedAnchorHistory[slicedAnchorHistory.length - 1] }
        : createEmptyStateAnchor();

  return {
    facts: slicedFacts,
    history: slicedHistory,
    stateAnchor: slicedAnchor,
    anchorHistory: slicedAnchorHistory,
    contradictions: [],
    anachronisms: (base.anachronisms ?? [])
      .filter((a) => a.turnIndex <= cutoff)
      .map((a) => ({ ...a })),
  };
}

/**
 * Formats the continuity ledger + live state anchor into a high-priority anti-retcon prompt block.
 * Supports Hot/Warm/Cold tiered projection so long stories stay crisp without dropping locked,
 * causal, irreversible, recent, or context-relevant facts.
 * Returns empty string if no state anchor fields and no continuity facts exist.
 */
export function buildContinuityPromptBlock(
  rawLedger?: ContinuityLedgerState | null,
  options?: ContinuityPromptOptions,
): string {
  if (!rawLedger) return '';
  const ledger = normalizeContinuityLedger(rawLedger);
  const lines: string[] = [];

  const anchor = ledger.stateAnchor;
  const anchorPairs: Array<[string, string]> = [
    ['时间', anchor.currentTime.trim()],
    ['地点', anchor.currentLocation.trim()],
    ['在场角色', anchor.presentCharacters.join('、')],
    ['随身物品', anchor.keyItems.join('、')],
  ];
  const populatedAnchor = anchorPairs.filter(([, val]) => val.length > 0);
  if (populatedAnchor.length > 0) {
    lines.push('[当前场景与随身状态锚点（State Anchor）]');
    for (const [label, val] of populatedAnchor) {
      lines.push(`${label}：${val}`);
    }
  }

  const effectiveOpts: ContinuityPromptOptions = options
    ? {
        ...options,
        currentTurnIndex: options.currentTurnIndex ?? ledger.stateAnchor.effectiveTurnIndex,
      }
    : { currentTurnIndex: undefined };
  const partitioned = partitionContinuityFacts(ledger.facts, effectiveOpts);
  const activeFacts = [...partitioned.hotFacts, ...partitioned.recalledFacts];
  if (activeFacts.length > 0) {
    lines.push('[已确立事实与角色认知（防吃书红线）] 严禁推翻或吃书');
    lines.push(
      '以下记录均为前文已实际发生且已确立的事实、真实因果及各角色已知或已猜到的真相。凡角色在前文已经知晓、目睹或猜到的信息，后续严禁退回“不知情”或编造相互矛盾的解释，除非剧情中明确上演新的误导或反转事件。',
    );
    for (const kind of CONTINUITY_FACT_KINDS) {
      const group = activeFacts.filter((f) => f.kind === kind);
      if (group.length === 0) continue;
      lines.push(`· ${CONTINUITY_FACT_KIND_LABELS[kind]}：`);
      for (const item of group) {
        const seqTag = item.turnSequence ? `（第${item.turnSequence}幕）` : '';
        const lockTag = item.locked ? ' [锁]' : '';
        lines.push(`  - [${item.subject}]${seqTag}${lockTag}：${item.detail}`);
      }
    }
  }

  return lines.join('\n');
}
