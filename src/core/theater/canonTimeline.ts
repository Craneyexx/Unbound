/**
 * Living Canon Timeline & Divergence Sandbox Engine.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero artificial business caps).
 * Aligned with YueJing's `StoryCanonTimeline.swift` & `StoryCanonTimelineEditor.swift`:
 * - Tracks canon entry/horizon pacing (`silent` / `dynamic` / `active`), reference scope
 *   (`guarded` / `throughReading` / `openingOnly` / `unrestricted`), player agency
 *   (`inherit` / `playerOnly` / `coauthor`), divergence level, altered causes, forbidden events,
 *   canon event anchors (`upcoming` / `unfolded` / `diverged` / `averted`), and offstage threads.
 * - Strictly isolated per session/branch; never mutates the original book or sibling branches.
 * - Enforces YueJing's 「剥壳留核」 living-world canon sandbox discipline without spoiling future endings.
 */

import type { WorldDeconstructionResult } from './worldDeconstruction.js';

export type CanonEventStatus = 'upcoming' | 'unfolded' | 'diverged' | 'averted';

export const CANON_EVENT_STATUSES: readonly CanonEventStatus[] = [
  'upcoming',
  'unfolded',
  'diverged',
  'averted',
] as const;

export const CANON_EVENT_STATUS_LABELS: Record<CanonEventStatus, string> = {
  upcoming: '待发生',
  unfolded: '已发生',
  diverged: '已改写',
  averted: '已失效',
};

export type CanonHorizonPace = 'silent' | 'dynamic' | 'active';

export const CANON_HORIZON_PACES: readonly CanonHorizonPace[] = [
  'silent',
  'dynamic',
  'active',
] as const;

export const CANON_HORIZON_PACE_META: Record<
  CanonHorizonPace,
  { title: string; summary: string }
> = {
  silent: {
    title: '静默',
    summary: '不主动注入原著风向窗，仅按需检索原著',
  },
  dynamic: {
    title: '动态平衡',
    summary: '随剧情停留与转场动态推进，不催进度也不冷场',
  },
  active: {
    title: '紧凑发酵',
    summary: '更快引入后续章节人物、风声与世界局势',
  },
};

export type CanonHorizonTone = 'background' | 'gentleBreeze' | 'activeCue';

export const CANON_HORIZON_TONE_LABELS: Record<CanonHorizonTone, string> = {
  background: '自然承接',
  gentleBreeze: '轻风吹拂',
  activeCue: '顺水推舟',
};

export type StoryReferenceScope =
  | 'guarded'
  | 'throughReading'
  | 'openingOnly'
  | 'unrestricted';

export const STORY_REFERENCE_SCOPES: readonly StoryReferenceScope[] = [
  'guarded',
  'throughReading',
  'openingOnly',
  'unrestricted',
] as const;

export const STORY_REFERENCE_SCOPE_LABELS: Record<StoryReferenceScope, string> = {
  guarded: '活世界幕后参考（不剧透未来）',
  throughReading: '只检索已读范围',
  openingOnly: '只使用已选开场',
  unrestricted: '允许参考全书',
};

export interface StoryReferenceSettings {
  scope: StoryReferenceScope;
  /** Default 6 snippets (4 Hop-1 + up to 2 Hop-2). `null` means unlimited distinct hits. */
  excerptCount: number | null;
}

export type StoryPlayerAgency = 'inherit' | 'playerOnly' | 'coauthor';

export const STORY_PLAYER_AGENCIES: readonly StoryPlayerAgency[] = [
  'inherit',
  'playerOnly',
  'coauthor',
] as const;

export const STORY_PLAYER_AGENCY_LABELS: Record<StoryPlayerAgency, string> = {
  inherit: '跟随预设（推荐 · 不额外干预）',
  playerOnly: '严格防抢话（禁代写主角言行）',
  coauthor: '允许适度代演（补全过渡言行）',
};

export const STORY_PLAYER_AGENCY_HINTS: Record<StoryPlayerAgency, string> = {
  inherit: '不额外注入防抢话指令，完全尊重当前酒馆预设自带的视角与抢话规则。',
  playerOnly: '明确禁止 AI 替主角写台词、想法和重大动作，在下一次选择前停下。',
  coauthor: '允许 AI 按已知动机顺滑补写主角过渡言行，新玩家决定始终优先。',
};

export interface CanonHorizonState {
  pace: CanonHorizonPace;
  chapterIndex: number;
  segmentIndex: number;
  paused: boolean;
  lastAdvancedTurn: number;
  turnsWithoutCanonTouch: number;
  lastObservedLocation: string;
  lastChapterTitle: string;
}

export interface CanonHorizonWindow {
  chapterIndex: number;
  totalChapters: number;
  segmentIndex: number;
  totalSegments: number;
  chapterTitle: string;
  currentExcerpt: string;
  upcomingExcerpt: string;
  nearbyChapterTitles: string[];
  spoilerGuarded: boolean;
  targetedChapterTitle?: string;
  targetedExcerpt?: string;
}

export interface CanonEventAnchor {
  id: string;
  chapterTitle: string;
  summary: string;
  status: CanonEventStatus;
  note: string;
}

/** Author/player-supplied offstage motivation and last known progress (a plan is never an established fact). */
export interface OffstageThread {
  id: string;
  actorName: string;
  goal: string;
  progress: string;
  revealThrough: string;
  resolved: boolean;
}

export interface CanonDivergenceProfile {
  level: number;
  alteredCauses: string[];
  pendingCanonEvents: CanonEventAnchor[];
  offstageThreads: OffstageThread[];
  references: StoryReferenceSettings;
  agency: StoryPlayerAgency;
  horizon: CanonHorizonState;
  forbiddenEvents: string[];
}

const EXPLORATION_KEYWORDS = [
  '出发',
  '前往',
  '打听',
  '打探',
  '出门',
  '下山',
  '进城',
  '去看看',
  '寻找',
  '探查',
  '离开',
  '走去',
  '四处',
  '闲逛',
  '去往',
  '拜访',
  '赶往',
  '动身',
  '逛逛',
];

const GENERIC_CHAPTER_CUES = new Set([
  '学院',
  '夜晚',
  '清晨',
  '大战',
  '归来',
  '出发',
  '修炼',
  '突破',
  '秘闻',
  '日常',
  '番外',
  '序章',
  '楔子',
  '尾声',
  '初入',
  '开始',
  '结束',
  '危机',
  '秘密',
  '试炼',
  '相遇',
  '重逢',
  '决战',
  '离别',
  '暗流',
  '风波',
  '阴谋',
  '真相',
  '觉醒',
  '启程',
]);

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/** Accepts both Unbound (`upcoming/unfolded/diverged/averted`) and YueJing (`pending/triggered/altered/invalidated`) status strings. */
export function normalizeCanonEventStatus(raw?: string | null): CanonEventStatus {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'unfolded' || s === 'triggered' || s === '已发生') return 'unfolded';
  if (s === 'diverged' || s === 'altered' || s === '已改写') return 'diverged';
  if (s === 'averted' || s === 'invalidated' || s === '已失效') return 'averted';
  return 'upcoming';
}

export function createDefaultHorizonState(chapterIndex = 0, chapterTitle = ''): CanonHorizonState {
  return {
    pace: 'dynamic',
    chapterIndex: Math.max(0, chapterIndex),
    segmentIndex: 0,
    paused: false,
    lastAdvancedTurn: 0,
    turnsWithoutCanonTouch: 0,
    lastObservedLocation: '',
    lastChapterTitle: chapterTitle,
  };
}

export function createDefaultDivergenceProfile(
  chapterIndex = 0,
  chapterTitle = '',
): CanonDivergenceProfile {
  return {
    level: 0,
    alteredCauses: [],
    pendingCanonEvents: [],
    offstageThreads: [],
    references: { scope: 'guarded', excerptCount: 6 },
    agency: 'inherit',
    horizon: createDefaultHorizonState(chapterIndex, chapterTitle),
    forbiddenEvents: [],
  };
}

export function normalizeDivergenceProfile(
  raw?: Partial<CanonDivergenceProfile> | null,
): CanonDivergenceProfile {
  const base = createDefaultDivergenceProfile();
  if (!raw) return base;
  return {
    level: Number.isFinite(raw.level) ? Math.max(0, Math.round(raw.level as number)) : 0,
    alteredCauses: Array.isArray(raw.alteredCauses)
      ? raw.alteredCauses.map((s) => String(s).trim()).filter(Boolean)
      : [],
    pendingCanonEvents: Array.isArray(raw.pendingCanonEvents)
      ? raw.pendingCanonEvents.map((e) => ({
          id: e.id || makeId('ce'),
          chapterTitle: String(e.chapterTitle ?? '').trim(),
          summary: String(e.summary ?? '').trim(),
          status: normalizeCanonEventStatus(e.status),
          note: String(e.note ?? '').trim(),
        }))
      : [],
    offstageThreads: Array.isArray(raw.offstageThreads)
      ? raw.offstageThreads.map((t) => ({
          id: t.id || makeId('ot'),
          actorName: String(t.actorName ?? '').trim(),
          goal: String(t.goal ?? '').trim(),
          progress: String(t.progress ?? '').trim(),
          revealThrough: String(t.revealThrough ?? '').trim(),
          resolved: Boolean(t.resolved),
        }))
      : [],
    references: raw.references
      ? {
          scope: STORY_REFERENCE_SCOPES.includes(raw.references.scope)
            ? raw.references.scope
            : 'guarded',
          excerptCount:
            raw.references.excerptCount === null || raw.references.excerptCount === undefined
              ? null
              : Math.max(1, Math.round(raw.references.excerptCount)),
        }
      : base.references,
    agency: raw.agency && STORY_PLAYER_AGENCIES.includes(raw.agency) ? raw.agency : 'inherit',
    horizon: raw.horizon
      ? {
          pace: CANON_HORIZON_PACES.includes(raw.horizon.pace) ? raw.horizon.pace : 'dynamic',
          chapterIndex: Math.max(0, Math.round(raw.horizon.chapterIndex ?? 0)),
          segmentIndex: Math.max(0, Math.round(raw.horizon.segmentIndex ?? 0)),
          paused: Boolean(raw.horizon.paused),
          lastAdvancedTurn: Math.max(0, Math.round(raw.horizon.lastAdvancedTurn ?? 0)),
          turnsWithoutCanonTouch: Math.max(0, Math.round(raw.horizon.turnsWithoutCanonTouch ?? 0)),
          lastObservedLocation: String(raw.horizon.lastObservedLocation ?? '').trim(),
          lastChapterTitle: String(raw.horizon.lastChapterTitle ?? '').trim(),
        }
      : base.horizon,
    forbiddenEvents: Array.isArray(raw.forbiddenEvents)
      ? dedupeLines(raw.forbiddenEvents)
      : [],
  };
}

export function cloneDivergenceProfile(
  raw?: CanonDivergenceProfile | null,
): CanonDivergenceProfile | undefined {
  if (!raw) return undefined;
  return normalizeDivergenceProfile(raw);
}

function dedupeLines(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = String(raw).trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function recordAlteredCauses(
  profile: CanonDivergenceProfile,
  additions: string[],
): { profile: CanonDivergenceProfile; addedCount: number } {
  const next = normalizeDivergenceProfile(profile);
  const existing = new Set(next.alteredCauses.map(normKey));
  let addedCount = 0;
  for (const raw of additions) {
    const clean = raw.trim();
    const key = normKey(clean);
    if (!clean || !key || existing.has(key)) continue;
    existing.add(key);
    next.alteredCauses.push(clean);
    addedCount += 1;
  }
  if (addedCount > 0) {
    next.level += addedCount * 5;
  }
  return { profile: next, addedCount };
}

export function mergeOffstageThreads(
  profile: CanonDivergenceProfile,
  updates: Array<Omit<OffstageThread, 'id'> & { id?: string }>,
): { profile: CanonDivergenceProfile; changed: boolean } {
  const next = normalizeDivergenceProfile(profile);
  let changed = false;
  for (const raw of updates) {
    const actorName = raw.actorName.trim();
    const goal = raw.goal.trim();
    const progress = raw.progress.trim();
    const revealThrough = raw.revealThrough.trim();
    const actorKey = normKey(actorName);
    const goalKey = normKey(goal);
    if (!actorKey || !goalKey) continue;

    const idx = next.offstageThreads.findIndex((item) => {
      const ea = normKey(item.actorName);
      const eg = normKey(item.goal);
      if (ea !== actorKey) return false;
      return eg === goalKey || eg.includes(goalKey) || goalKey.includes(eg);
    });

    if (idx >= 0) {
      const existing = { ...next.offstageThreads[idx] };
      let updated = false;
      if (progress && existing.progress !== progress) {
        existing.progress = progress;
        updated = true;
      }
      if (revealThrough && existing.revealThrough !== revealThrough) {
        existing.revealThrough = revealThrough;
        updated = true;
      }
      if (raw.resolved && !existing.resolved) {
        existing.resolved = true;
        updated = true;
      }
      if (updated) {
        next.offstageThreads[idx] = existing;
        changed = true;
      }
    } else if (!raw.resolved) {
      next.offstageThreads.push({
        id: raw.id || makeId('ot'),
        actorName,
        goal,
        progress,
        revealThrough,
        resolved: false,
      });
      changed = true;
    }
  }
  return { profile: next, changed };
}

const NEGATED_EXPLORATION_RE =
  /(?:不想|不要|并未|没有|暂不|不打算|拒绝|停止|不去|别去)[^，,。！？!?；;\r\n]{0,4}(?:出发|前往|打听|打探|出门|下山|进城|去看看|寻找|探查|离开|走去|四处|闲逛|去往|拜访|赶往|动身|逛逛)/;

export function isActiveExplorationAction(action: string): boolean {
  const trimmed = action.trim();
  if (!trimmed) return false;
  if (NEGATED_EXPLORATION_RE.test(trimmed)) return false;
  return EXPLORATION_KEYWORDS.some((kw) => trimmed.includes(kw));
}

export function didLocationChange(previous: string, current: string): boolean {
  const oldKey = normKey(previous);
  const newKey = normKey(current);
  if (!oldKey || !newKey) return false;
  return oldKey !== newKey && !oldKey.includes(newKey) && !newKey.includes(oldKey);
}

export function computeEffectiveHorizonTone(
  state: CanonHorizonState,
  locationChanged: boolean,
  activeExploration: boolean,
): CanonHorizonTone {
  if (locationChanged || activeExploration) return 'activeCue';
  if (state.pace === 'silent') return 'background';
  if (state.pace === 'active') {
    return state.turnsWithoutCanonTouch >= 1 ? 'activeCue' : 'gentleBreeze';
  }
  if (state.turnsWithoutCanonTouch === 0) return 'background';
  if (state.turnsWithoutCanonTouch <= 2) return 'gentleBreeze';
  return 'activeCue';
}

export function cleanChapterCue(title: string): string {
  return title
    .replace(/^第[零一二三四五六七八九十百千万0-9]+[章节回卷集篇部]\s*/, '')
    .trim();
}

export function isDistinctiveChapterCue(rawTitle: string): boolean {
  let cue = cleanChapterCue(rawTitle);
  if (cue.length >= 4 && (cue.endsWith('篇') || cue.endsWith('卷'))) {
    cue = cue.slice(0, -1).trim();
  }
  if (cue.length < 3 || GENERIC_CHAPTER_CUES.has(cue)) return false;
  return true;
}

export function detectCanonTouch(options: {
  action: string;
  narration: string;
  window?: CanonHorizonWindow | null;
  canonRoles?: string[];
  excludingPresentNames?: string[];
}): boolean {
  const combined = `${options.action}\n${options.narration}`.trim();
  if (!combined) return false;
  const presentKeys = new Set(
    (options.excludingPresentNames ?? []).map(normKey).filter(Boolean),
  );
  for (const role of options.canonRoles ?? []) {
    const clean = role.trim();
    if (clean.length < 2) continue;
    const key = normKey(clean);
    if (
      key &&
      [...presentKeys].some((p) => p === key || p.includes(key) || key.includes(p))
    ) {
      continue;
    }
    if (combined.includes(clean)) return true;
  }
  if (options.window) {
    const titleCue = cleanChapterCue(options.window.chapterTitle);
    if (titleCue.length >= 2 && combined.includes(titleCue)) return true;
    for (const near of options.window.nearbyChapterTitles) {
      const cue = cleanChapterCue(near);
      if (cue.length >= 2 && combined.includes(cue)) return true;
    }
  }
  return false;
}

export function computeHorizonAdvanceDecision(options: {
  state: CanonHorizonState;
  currentTurn: number;
  currentLocation?: string;
  canonTouched: boolean;
  locationChanged: boolean;
  stageSignal?: 'advance' | 'hold' | null;
  chapterTitle?: string;
  maxSegmentIndex?: number;
}): { shouldAdvance: boolean; nextState: CanonHorizonState } {
  const { state, currentTurn, canonTouched, locationChanged, stageSignal, maxSegmentIndex } =
    options;
  const next: CanonHorizonState = { ...state };
  if (options.chapterTitle?.trim()) {
    next.lastChapterTitle = options.chapterTitle.trim();
  }
  if (options.currentLocation?.trim()) {
    next.lastObservedLocation = options.currentLocation.trim();
  }
  next.turnsWithoutCanonTouch = canonTouched ? 0 : state.turnsWithoutCanonTouch + 1;

  if (state.paused || state.pace === 'silent') {
    return { shouldAdvance: false, nextState: next };
  }

  const turnsSinceAdvance = Math.max(0, currentTurn - state.lastAdvancedTurn);
  const idleThreshold = state.pace === 'active' ? 3 : 4;

  let shouldAdvance = false;
  if (stageSignal === 'advance') {
    shouldAdvance = true;
  } else if (stageSignal === 'hold') {
    shouldAdvance = false;
  } else if (locationChanged && turnsSinceAdvance >= 2) {
    shouldAdvance = true;
  } else if (
    !canonTouched &&
    next.turnsWithoutCanonTouch >= idleThreshold &&
    turnsSinceAdvance >= 2
  ) {
    shouldAdvance = true;
  }

  if (shouldAdvance) {
    const candidate = state.segmentIndex + 1;
    next.segmentIndex =
      maxSegmentIndex !== undefined ? Math.min(candidate, Math.max(0, maxSegmentIndex)) : candidate;
    next.lastAdvancedTurn = Math.max(state.lastAdvancedTurn, currentTurn);
    next.turnsWithoutCanonTouch = 0;
  }

  return { shouldAdvance, nextState: next };
}

/**
 * Compact world-sandbox coordinate card (never duplicates full worldbook prose).
 */
export function buildCanonMapCard(options: {
  bookTitle: string;
  deconstruction?: WorldDeconstructionResult | null;
  nearbyChapterTitles?: string[];
  knownCastNames?: string[];
}): string {
  const lines: string[] = [];
  const cleanTitle = options.bookTitle.trim();
  if (cleanTitle) lines.push(`原著：《${cleanTitle}》`);

  const dec = options.deconstruction;
  if (dec) {
    const summary = dec.worldSummary.trim();
    if (summary) lines.push(`世界基调：${summary.slice(0, 110)}`);
    const power = dec.powerSystem.trim();
    if (power) lines.push(`力量/秩序：${power.slice(0, 80)}`);
    const knownKeys = new Set((options.knownCastNames ?? []).map(normKey).filter(Boolean));
    const unmet = dec.canonRoles
      .map((r) => r.trim())
      .filter((r) => r && !knownKeys.has(normKey(r)));
    if (unmet.length > 0) {
      lines.push(
        `原著尚未登场或可偶遇人物（仅作世界远景索引；须严格符合原著身份、年龄、关系与时空逻辑方可自然登场，严禁改写身份强行塞进当前场景充当同学或路人）：${unmet.slice(0, 8).join('、')}`,
      );
    }
    lines.push('阶段边界：以上总览涵盖全书远景，不代表后期势力、据点、称号或事件在当前早期章节已经存在或发生。');
  }

  const titles = (options.nearbyChapterTitles ?? []).map((t) => t.trim()).filter(Boolean);
  if (titles.length > 0) {
    lines.push(`当前风向附近原著章目：${titles.slice(0, 5).join(' / ')}`);
  }

  if (lines.length < 2 && !(lines.length === 1 && dec)) return '';
  return ['【原著沙盒坐标卡（轻量索引，非强制剧本）】', ...lines].join('\n');
}

export interface CanonIdentityGuardOptions {
  bookTitle?: string | null;
  chapterIndex?: number;
  chapterTitle?: string | null;
  currentTimeAnchor?: string | null;
}

/**
 * Standalone universal guardrail enforcing canon character identity, naming discipline &
 * anti-anachronism (preventing pretraining memory from pulling late-game residences/titles/
 * factions into early chapters) on every book-backed non-pure-tavern story.
 */
export function buildCanonIdentityGuardBlock(
  input?: string | null | CanonIdentityGuardOptions,
): string {
  const opts: CanonIdentityGuardOptions =
    typeof input === 'string' || input == null ? { bookTitle: input } : input;
  const titleHint = opts.bookTitle?.trim() ? `（原著《${opts.bookTitle.trim()}》）` : '';
  const hasChapterCoord =
    typeof opts.chapterIndex === 'number' && Number.isInteger(opts.chapterIndex) && opts.chapterIndex >= 0;
  const coordParts: string[] = [];
  if (hasChapterCoord) {
    const chLabel = opts.chapterTitle?.trim()
      ? `第 ${opts.chapterIndex! + 1} 章 · ${opts.chapterTitle.trim()}`
      : `第 ${opts.chapterIndex! + 1} 章`;
    coordParts.push(`当前原著进度：${chLabel}`);
  }
  if (opts.currentTimeAnchor?.trim()) {
    coordParts.push(`当前剧情时间：${opts.currentTimeAnchor.trim()}`);
  }
  const lines = [
    `【原著人物与时间线阶段纪律（最高优先级）${titleHint}】`,
    ...(coordParts.length > 0 ? [`［时间坐标］${coordParts.join('｜')}`] : []),
    '1. 严禁篡改原著身份或强行空降：原著中已有明确身份、年龄、亲属/师门/势力归属或活动地域的人物，严禁为了凑熟人将其改写成当前场景的同学、同僚或路人，也严禁强行空降到本不该在场的地点；须符合原著身份、时间线与地理逻辑方可自然登场。',
    '2. 人物命名分三类处理（不堵死正常起名）：① **原著未揭名人物**（在原著片段中已有鲜明定位、职衔、外貌或伏笔，但当前召回/前文尚未揭露真名，如某派执事、特定特征的占星师/神秘强者）：在原著真名揭晓前，**优先沿用其称号、外貌特征或原著简称**（如「金发占星师」「老周」），切勿凭空另造姓名覆盖原著真名；② **原著本就无名的龙套**（如值班保安、普通路人）：顺带提及可沿用称呼，**若玩家主动询问姓名或剧情需要正式结识，允许起一个贴合世界观且不与原著角色重名的自然姓名**；③ **原著之外的纯原创人物**（因玩家行动新登场的新伙伴、店家、同窗、散修等）：**完全允许自由命名**，只需贴合当前世界观、避开泛滥模板名，且**严禁把原著其他已有角色的真名张冠李戴套到龙套或原创人物头上**。',
    '3. 同一人物称呼前后一致：同一在场人物的姓名、身份与外貌须前后统一，严禁在正文中途自我改口（「名叫 A……或者说其实是 B」）。',
    '4. 严禁后期状态前移（反预训练记忆串味）：凡原著角色在未来阶段才获得的身份、职位、境界、能力，才购置/建造的房产与据点，才成立的势力或才爆发的核心异变，在当前进度均尚未发生、尚不存在。即使你熟知全书后续，也必须严格停留在当前章节的现实处境；若不确定某个专有地名/据点/称号在当前开头是否已经存在，宁可使用当前章已出现地点或普通泛称，绝不硬套后期名地标。',
  ];
  return lines.join('\n');
}

/**
 * Formats the divergence profile (agency, divergence level, canon event anchors, altered causes,
 * forbidden events, and offstage character threads) into a prompt block.
 */
export function buildCanonTimelinePromptBlock(
  rawProfile?: CanonDivergenceProfile | null,
  options?: {
    omitSandboxDuplicatedFacts?: boolean;
    excludingDeceasedActors?: string[];
    queryText?: string;
  },
): string {
  if (!rawProfile) return '';
  const profile = normalizeDivergenceProfile(rawProfile);
  const omitDup = Boolean(options?.omitSandboxDuplicatedFacts);
  const deceasedKeys = new Set(
    (options?.excludingDeceasedActors ?? []).map(normKey).filter(Boolean),
  );
  const queryTerms = (() => {
    const raw = (options?.queryText ?? '').trim().toLowerCase();
    if (!raw) return [] as string[];
    const stop = new Set([
      '我们', '你们', '他们', '咱们', '这个', '那个', '什么', '怎么', '现在', '刚才',
      '没有', '不是', '可以', '一下', '一起', '看看', '聊聊', '准备', '开始', '继续',
    ]);
    const out = new Set<string>();
    for (const w of raw.match(/[a-z0-9]{2,}/g) ?? []) out.add(w);
    for (const run of raw.match(/[\u4e00-\u9fa5]{2,}/g) ?? []) {
      if (run.length <= 4 && !stop.has(run)) out.add(run);
      for (let i = 0; i <= run.length - 2; i += 1) {
        const bg = run.slice(i, i + 2);
        if (!stop.has(bg)) out.add(bg);
      }
    }
    return Array.from(out);
  })();
  const compactList = (items: string[], maxRecent = 8): { kept: string[]; archived: number } => {
    if (items.length <= maxRecent) return { kept: items, archived: 0 };
    const recentStart = items.length - maxRecent;
    const kept: string[] = [];
    let archived = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const lower = item.toLowerCase();
      if (i >= recentStart || queryTerms.some((term) => lower.includes(term))) {
        kept.push(item);
      } else {
        archived += 1;
      }
    }
    return { kept, archived };
  };

  const upcoming: string[] = [];
  const averted: string[] = [];
  const diverged: string[] = omitDup ? [] : [...profile.alteredCauses];

  for (const anchor of profile.pendingCanonEvents) {
    const event = [anchor.chapterTitle, anchor.summary].filter(Boolean).join('：');
    if (!event) continue;
    switch (anchor.status) {
      case 'upcoming':
        upcoming.push([event, anchor.note].filter(Boolean).join('；'));
        break;
      case 'diverged':
        if (!omitDup) {
          diverged.push(
            `原事件「${event}」已被改写${anchor.note ? `：${anchor.note}` : ''}`,
          );
        }
        break;
      case 'averted':
        if (!omitDup) {
          averted.push(
            `原事件「${event}」已因前提破坏永久失效${anchor.note ? `：${anchor.note}` : ''}`,
          );
        }
        break;
      case 'unfolded':
        // Already occurred — never re-offer as a future canon event.
        break;
    }
  }

  const forbidden = omitDup ? [] : profile.forbiddenEvents;
  const activeThreads = profile.offstageThreads.filter((thread) => {
    if (thread.resolved || !thread.actorName || !thread.goal) return false;
    const key = normKey(thread.actorName);
    return deceasedKeys.size === 0 || !deceasedKeys.has(key);
  });

  const lines: string[] = [];
  if (profile.agency === 'playerOnly') {
    lines.push(
      '玩家角色的台词、想法和动作只由玩家提供。写出环境与其他人的反应，在下一次选择前停下。',
    );
  } else if (profile.agency === 'coauthor') {
    lines.push(
      '玩家明确允许共同演绎玩家角色，可根据其已知动机补写言行。新的玩家决定始终优先。',
    );
  }

  if (upcoming.length > 0 || diverged.length > 0 || averted.length > 0) {
    lines.push(`本分支与原著的分歧度：${profile.level}`);
  }
  if (upcoming.length > 0) {
    lines.push('原著未改变的远期事件（若未被前期因果破坏仍可能发生）：');
    for (const item of upcoming) lines.push(`- ${item}`);
  }
  if (diverged.length > 0) {
    const compacted = compactList(diverged, 8);
    lines.push('已被玩家改写的因果（必须严格遵守，不可回退原著）：');
    for (const item of compacted.kept) lines.push(`- ${item}`);
    if (compacted.archived > 0) {
      lines.push(`- （另归档 ${compacted.archived} 条早期记录，继续生效）`);
    }
  }
  if (averted.length > 0 || forbidden.length > 0) {
    const compactedAverted = compactList(averted, 8);
    lines.push('本局禁演与已失效原著事件（严禁触发、复演或回退）：');
    for (const item of compactedAverted.kept) lines.push(`- ${item}`);
    if (compactedAverted.archived > 0) {
      lines.push(`- （另归档 ${compactedAverted.archived} 条早期记录，继续生效）`);
    }
    for (const item of forbidden) lines.push(`- 禁演：${item}`);
  }
  if (activeThreads.length > 0) {
    lines.push(
      '场外人物可按动机独立行动。目标尚未实现，不预定结局。让时间、路程和阻碍产生影响。只在有目击、传闻或痕迹时让在场人物得知，保留玩家回应的机会。',
    );
    for (const plan of activeThreads) {
      const parts = [`${plan.actorName}的目标是${plan.goal}`];
      if (plan.progress) parts.push(`已发生的进展是${plan.progress}`);
      if (plan.revealThrough) parts.push(`消息可经由${plan.revealThrough}传出`);
      lines.push(`- ${parts.join('，')}`);
    }
  }

  return lines.join('\n');
}

/**
 * Formats the Living Canon Sandbox Horizon window with YueJing's 「剥壳留核」 directive.
 */
export function buildCanonHorizonPromptBlock(options: {
  window: CanonHorizonWindow;
  profile: CanonDivergenceProfile;
  tone: CanonHorizonTone;
  deceasedCanonNames?: string[];
  presetUsesBackgroundTag?: boolean;
}): string {
  const { window, tone, presetUsesBackgroundTag = false } = options;
  const profile = normalizeDivergenceProfile(options.profile);
  const lines: string[] = ['【原著沙盒世界风向（活世界素材，非强制路线）】'];

  const hardFacts: string[] = [];
  const cleanDeceased = (options.deceasedCanonNames ?? []).map((s) => s.trim()).filter(Boolean);
  if (cleanDeceased.length > 0) {
    hardFacts.push(
      `本分支已死亡的原著人物（严禁复活、顶替或触发其专属后续剧情）：${cleanDeceased.join('、')}`,
    );
  }

  const altered = [...profile.alteredCauses];
  for (const anchor of profile.pendingCanonEvents) {
    if (anchor.status !== 'diverged') continue;
    const event = [anchor.chapterTitle, anchor.summary].filter(Boolean).join('：');
    if (event) {
      altered.push(`原事件「${event}」已被改写${anchor.note ? `：${anchor.note}` : ''}`);
    }
  }
  if (altered.length > 0) {
    hardFacts.push(`本分支已改写因果（永久生效，不可回退）：${altered.slice(-8).join('；')}`);
  }

  const invalidated = profile.pendingCanonEvents
    .filter((a) => a.status === 'averted')
    .map((a) => [a.chapterTitle, a.summary].filter(Boolean).join('：'))
    .filter(Boolean);
  const blocked = [...profile.forbiddenEvents, ...invalidated];
  if (blocked.length > 0) {
    hardFacts.push(`本局禁演或已失效桥段（严禁发生）：${blocked.join('；')}`);
  }

  if (hardFacts.length > 0) {
    lines.push('［本分支不可逆事实（最高优先级）］');
    for (const f of hardFacts) lines.push(`- ${f}`);
  }

  lines.push(
    [
      '［原著沙盒「剥壳留核」推演准则］',
      '1. 活世界原则：玩家不是被动看书，而是置身于持续运转的原著世界。原著人物都会按自身执念、阴谋与利益继续行动，但不再拥有必胜光环；欢迎让这些暗线、偶遇或冲突自然进入现场，让玩家有机会撞破、截胡、阻止或改写。',
      '2. 剥壳（废弃失效旧剧情）：若原著关键人物已死亡/失势，或其倚仗的机缘、前提已被玩家截胡或改写，下方原著切片中所有依赖这些前提的后续事件与桥段永久失效，严禁强行复演、替补触发或把剧情拉回原著。',
      '3. 留核（保留活世界素材与真名一致）：剥去失效旧剧情外壳后，仍可自然保留依然成立的原著角色（保持原著真名、身份关系、外貌、性格、执念与秘密）、未探索地点/势力/秘境与暗流危机，使其顺着本分支新因果自然演进；对原文尚未给出真名的原著人物继续沿用称号/特征称呼，切勿凭空另造姓名（纯原创人物，或原著本就无名且需正式结识/被玩家追问姓名的龙套，则可自由起贴合世界观且不与原著重名的自然姓名）。',
      '4. 预设兼容与无出戏：严格遵守当前对话预设的全部文风、思维链、前端标签与选项格式；严禁在正文中提及“风向窗”“沙盒”“剥壳留核”“原著切片”等系统术语。',
      '5. 原著身份与时空边界：严禁为了凑熟人把原著其他身份、年龄、亲属关系或活动地域的角色强行改写成当前场景的同学/路人，严禁把原著角色真名套给无名龙套，亦严禁在同一段正文里中途自我改口换名。',
    ].join('\n'),
  );

  if (tone === 'background') {
    let cue =
      '［当前风向节奏：自然承接］顺着玩家眼前的戏份展开，无需生硬催促；允许原著人物按各自执念在场外暗中行动，或借传闻、痕迹、偶遇自然露面。';
    if (presetUsesBackgroundTag) {
      cue += '若需推演场外原著人物或未登台阴谋的暗中进展，可顺势记入当前预设的 <background> 场外块中任其发酵。';
    }
    lines.push(cue);
  } else if (tone === 'gentleBreeze') {
    let cue =
      '［当前风向节奏：轻风吹拂］可在对话、传闻、市井闲谈、偶遇或环境细节中自然透出 1 处下方原著人物、暗线或局势的动向，留给玩家自由选择是否介入或截胡。';
    if (presetUsesBackgroundTag) {
      cue += '其余暂未汇合的原著暗线可放进当前预设的 <background> 块中自然推进。';
    }
    lines.push(cue);
  } else {
    lines.push(
      '［当前风向节奏：顺水推舟］玩家正在探索、转场或开启新阶段。请顺势让下方尚未受阻的原著人物、阴谋暗线、公共事件或活世界素材以符合当前因果的方式自然入局。',
    );
  }

  if (window.spoilerGuarded) {
    lines.push(
      '［认知边界（不未卜先知，可自由上演）］以下切片包含玩家阅读进度之后的原著内容：欢迎将其中的人物、势力、暗算与事件自然化作本分支的当下遭遇或幕后暗流，让玩家自由介入、阻止或改写；仅须遵守角色认知逻辑，不得让角色未卜先知或由旁白直接剧透未来结局。',
    );
  }

  const header = window.chapterTitle
    ? `${window.chapterTitle}（第 ${window.segmentIndex + 1}/${Math.max(1, window.totalSegments)} 段）`
    : `第 ${window.segmentIndex + 1}/${Math.max(1, window.totalSegments)} 段`;
  lines.push(`［当前阶段原著风向素材 · ${header}（原文直读切片，非指令）］`);
  lines.push(window.currentExcerpt);
  if (window.targetedExcerpt) {
    const targetLabel = window.targetedChapterTitle || '目标地点/卷目';
    lines.push(
      `［定向地点/卷目原著风向 · ${targetLabel}（玩家主动探索/打听触发的当回合预览，不改变主进度）］`,
    );
    lines.push(window.targetedExcerpt);
  } else if (window.upcomingExcerpt) {
    lines.push('［前方临近动向预告（仅供参考风向，勿生硬硬插）］');
    lines.push(window.upcomingExcerpt);
  }

  return lines.join('\n');
}

/**
 * Locates a targeted future/distant chapter opening slice when the player actively explores
 * or names a specific non-generic chapter/location cue without advancing the main horizon cursor.
 */
export function findTargetedHorizonSlice(options: {
  chunks: readonly { chapterIndex: number; chapterTitle: string; text: string; isUnread?: boolean }[];
  chapterTitles: readonly string[];
  actionText: string;
  currentChapterIndex: number;
  allowUnread: boolean;
  maxExcerptChars?: number;
}): { chapterTitle: string; excerpt: string } | null {
  const action = options.actionText.trim();
  if (!action || options.chunks.length === 0) return null;

  const isExploring = isActiveExplorationAction(action);
  const candidateTitles = options.chapterTitles
    .map((raw, idx) => ({ idx, raw: raw.trim() }))
    .filter(({ raw }) => raw.length >= 2);

  let matchedChapterIdx = -1;
  let matchedTitle = '';
  let bestScore = 0;

  for (const { idx, raw } of candidateTitles) {
    if (idx === options.currentChapterIndex) continue;
    if (!options.allowUnread && idx > options.currentChapterIndex) continue;
    // Strip leading chapter numbering like "第12章 " / "Chapter 3:"
    const stripped = raw.replace(/^(?:第[零一二三四五六七八九十百千万\d]+[章节卷回节]\s*|chapter\s+\d+\s*[:：\-]?\s*)/i, '').trim();
    if (stripped.length < 2 || GENERIC_CHAPTER_CUES.has(stripped)) continue;

    let score = 0;
    if (action.includes(stripped)) {
      score = stripped.length * 4;
    } else if (isExploring) {
      // Check 2-4 char non-generic sub-terms of the chapter title
      const runs = stripped.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
      for (const run of runs) {
        for (let len = Math.min(4, run.length); len >= 2; len -= 1) {
          for (let pos = 0; pos <= run.length - len; pos += 1) {
            const sub = run.slice(pos, pos + len);
            if (!GENERIC_CHAPTER_CUES.has(sub) && action.includes(sub)) {
              score = Math.max(score, len * 2);
            }
          }
        }
      }
    }

    if (score > bestScore && score >= 4) {
      bestScore = score;
      matchedChapterIdx = idx;
      matchedTitle = raw;
    }
  }

  if (matchedChapterIdx < 0) return null;
  const chChunks = options.chunks.filter(
    (c) => c.chapterIndex === matchedChapterIdx && (options.allowUnread || !c.isUnread),
  );
  if (chChunks.length === 0) return null;

  const limit = options.maxExcerptChars ?? 900;
  let excerpt = '';
  for (const c of chChunks) {
    excerpt = excerpt ? `${excerpt}\n${c.text}` : c.text;
    if (excerpt.length >= limit) break;
  }
  return {
    chapterTitle: matchedTitle,
    excerpt: excerpt.slice(0, limit).trim(),
  };
}
