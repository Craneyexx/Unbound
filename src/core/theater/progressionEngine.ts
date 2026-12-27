/**
 * Universal Literary Progression, Homomorphic Companion Growth,
 * 3-Compartment Inventory & Seclusion Engine (Pure TS).
 *
 * Design invariants:
 * - Zero React, DOM, Three.js, or Capacitor imports; zero arbitrary item/ability caps.
 * - Longitudinal power (realm, perks, abilities, traits, conditions, inventory) is cleanly
 *   decoupled from lateral innate aptitude (6-axis 1..10 radar chart).
 * - UI displays crisp RPG progress & quantities; main AI prompt translates numeric progress
 *   into pure literary phrasing and forbids `%` / XP / system-panel jargon in story prose.
 * - 3-compartment inventory: `equipped` (always injected), `stackable` (auto-merged quantities),
 *   `stash` (summary + on-demand keyword recall).
 * - Homomorphic companion growth fields & atomic `protagonist <-> companion` item transfers.
 * - Lossless per-turn snapshots enable idempotent Regenerate rollback and clean Fork slicing.
 * - Atmosphere-aware soft growth hooks stay silent during `romance` or active `combat`.
 */

import type { CastDossier } from './castDossier.js';
import type { ProtagonistBuildProfile } from './characterBuild.js';
import type { TheaterSession } from './sessionStore.js';
import {
  inferWorldGenre,
  parseWorldGenre,
  type WorldDeconstructionResult,
  type WorldGenre,
} from './worldDeconstruction.js';

export type ProgressionMode = 'full' | 'recordOnly' | 'off';

export type SceneFocusKind =
  | 'daily'
  | 'romance'
  | 'investigation'
  | 'combat'
  | 'cultivation'
  | 'breakthrough';

export const SCENE_FOCUS_LABELS: Record<SceneFocusKind, string> = {
  daily: '日常',
  romance: '情感/亲密',
  investigation: '调查/线索',
  combat: '战斗/危机',
  cultivation: '修炼/研习',
  breakthrough: '破境/蜕变',
};

export type AbilityProficiency =
  | 'novice'
  | 'familiar'
  | 'adept'
  | 'master'
  | 'perfected';

export const ABILITY_PROFICIENCY_ORDER: readonly AbilityProficiency[] = [
  'novice',
  'familiar',
  'adept',
  'master',
  'perfected',
] as const;

export const ABILITY_PROFICIENCY_LABELS: Record<AbilityProficiency, string> = {
  novice: '初学',
  familiar: '熟练',
  adept: '小成',
  master: '大成',
  perfected: '圆满',
};

/** Max internal per-turn rollback snapshots retained (never prunes logs or live progression). */
export const MAX_PROGRESSION_ROLLBACK_SNAPSHOTS = 15;

export interface CharacterAbilityEntry {
  id: string;
  name: string;
  category: string;
  proficiency: AbilityProficiency;
  effect: string;
  costOrLimit?: string;
  locked?: boolean;
  updatedAtTurn?: number;
}

export interface CharacterConditionEntry {
  id: string;
  name: string;
  severity: 'minor' | 'moderate' | 'severe';
  effect: string;
  resolutionHint?: string;
  locked?: boolean;
  updatedAtTurn?: number;
}

export interface EarnedTraitEntry {
  id: string;
  name: string;
  polarity: 'positive' | 'negative' | 'mixed';
  effect: string;
  source?: string;
  locked?: boolean;
  updatedAtTurn?: number;
}

export type InventoryCompartment = 'equipped' | 'stackable' | 'stash';

export const INVENTORY_COMPARTMENT_LABELS: Record<InventoryCompartment, string> = {
  equipped: '随身奇物',
  stackable: '资财消耗',
  stash: '储物袋',
};

export interface InventoryItemEntry {
  id: string;
  name: string;
  compartment: InventoryCompartment;
  quantity: number;
  unit?: string;
  description: string;
  effect?: string;
  locked?: boolean;
  updatedAtTurn?: number;
}

export interface ProgressionSkinLabels {
  genre: WorldGenre;
  sectionTitle: string;
  realmLabel: string;
  progressLabel: string;
  perkLabel: string;
  bottleneckLabel: string;
  abilityLabel: string;
  conditionLabel: string;
  bagLabel: string;
  seclusionTitle: string;
  seclusionVerb: string;
  breakthroughButton: string;
  stageLabels: readonly [string, string, string, string];
  quickSpans: readonly string[];
  hookExamples: string;
}

export const PROGRESSION_GENRE_SKINS: Record<WorldGenre, ProgressionSkinLabels> = {
  xianxia: {
    genre: 'xianxia',
    sectionTitle: '修行志',
    realmLabel: '当前境界',
    progressLabel: '火候',
    perkLabel: '破境蜕变',
    bottleneckLabel: '破境契机',
    abilityLabel: '功法秘术',
    conditionLabel: '伤势与隐患',
    bagLabel: '百宝囊',
    seclusionTitle: '潜修闭关',
    seclusionVerb: '闭关潜修',
    breakthroughButton: '择机破境',
    stageLabels: ['初窥门径', '渐入佳境', '气机圆满', '瓶颈松动'],
    quickSpans: ['一夜', '数日', '半月', '数月'],
    hookExamples: '宗门钟声、怀中玉简微热、师门课业或偶得吐纳线索',
  },
  mysterySuspense: {
    genre: 'mysterySuspense',
    sectionTitle: '驾驭档案',
    realmLabel: '灵异位阶',
    progressLabel: '掌控度',
    perkLabel: '位阶异变',
    bottleneckLabel: '平衡契机',
    abilityLabel: '灵异手段',
    conditionLabel: '复苏与侵蚀',
    bagLabel: '随身物证',
    seclusionTitle: '稳固压制',
    seclusionVerb: '蛰伏压制与复盘线索',
    breakthroughButton: '平衡拼图',
    stageLabels: ['初步接触', '勉强压制', '驾轻就熟', '失衡临界'],
    quickSpans: ['一夜', '数日', '半月'],
    hookExamples: '异常迹象、档案残页、同僚讯息或压制隐患的契机',
  },
  wuxiaHistorical: {
    genre: 'wuxiaHistorical',
    sectionTitle: '武学志',
    realmLabel: '武学境界',
    progressLabel: '火候',
    perkLabel: '破关进境',
    bottleneckLabel: '破关契机',
    abilityLabel: '内功招式',
    conditionLabel: '暗伤与隐患',
    bagLabel: '行囊',
    seclusionTitle: '闭关参悟',
    seclusionVerb: '闭关练功参悟',
    breakthroughButton: '印证破关',
    stageLabels: ['初入门墙', '登堂入室', '融会贯通', '只差一线'],
    quickSpans: ['一夜', '数日', '半月', '数月'],
    hookExamples: '旧谱残页、早晚练功、切磋契机或江湖风声',
  },
  westernFantasy: {
    genre: 'westernFantasy',
    sectionTitle: '阶位手札',
    realmLabel: '当前阶位',
    progressLabel: '消化度',
    perkLabel: '晋升能力',
    bottleneckLabel: '晋升条件',
    abilityLabel: '法术技艺',
    conditionLabel: '污染与状态',
    bagLabel: '随身行囊',
    seclusionTitle: '冥想消化',
    seclusionVerb: '冥想研习与消化',
    breakthroughButton: '准备晋升',
    stageLabels: ['初受启迪', '稳步消化', '接近圆满', '晋升临界'],
    quickSpans: ['一夜', '数日', '半月'],
    hookExamples: '典籍启示、星象异动、导师提示或仪式材料风声',
  },
  scifiCyber: {
    genre: 'scifiCyber',
    sectionTitle: '武装档案',
    realmLabel: '权限/改造阶位',
    progressLabel: '适配度',
    perkLabel: '模块解锁',
    bottleneckLabel: '升级条件',
    abilityLabel: '技能与协议',
    conditionLabel: '过载与损伤',
    bagLabel: '装备舱',
    seclusionTitle: '整备调试',
    seclusionVerb: '闭门整备与调试',
    breakthroughButton: '执行升级',
    stageLabels: ['初始装配', '运行稳定', '满载适配', '可跃迁升级'],
    quickSpans: ['数小时', '一夜', '数日'],
    hookExamples: '维护提示、加密日志、黑市配件风声或测试日程',
  },
  urbanModern: {
    genre: 'urbanModern',
    sectionTitle: '成长记录',
    realmLabel: '当前阶段',
    progressLabel: '积累度',
    perkLabel: '阶段突破',
    bottleneckLabel: '关键节点',
    abilityLabel: '专长技能',
    conditionLabel: '状态与压力',
    bagLabel: '随身物品',
    seclusionTitle: '专心筹备',
    seclusionVerb: '闭门钻研与休整',
    breakthroughButton: '推进阶段',
    stageLabels: ['起步阶段', '渐成气候', '独当一面', '临近突破'],
    quickSpans: ['一夜', '数日', '半月'],
    hookExamples: '日程节点、关键来电或人脉线索',
  },
  general: {
    genre: 'general',
    sectionTitle: '成长志',
    realmLabel: '当前位阶',
    progressLabel: '火候',
    perkLabel: '阶段蜕变',
    bottleneckLabel: '突破契机',
    abilityLabel: '能力与技艺',
    conditionLabel: '状态与隐患',
    bagLabel: '百宝囊',
    seclusionTitle: '潜修筹备',
    seclusionVerb: '闭门潜修与整备',
    breakthroughButton: '尝试突破',
    stageLabels: ['初窥门径', '渐入佳境', '火候圆满', '契机松动'],
    quickSpans: ['一夜', '数日', '半月'],
    hookExamples: '远景线索、旧物异动或阶段节点提醒',
  },
};

export interface CompanionGrowthSnapshot {
  castId: string;
  realm?: string;
  realmNote?: string;
  abilities?: CharacterAbilityEntry[];
  traits?: EarnedTraitEntry[];
  conditions?: CharacterConditionEntry[];
  notableItems?: InventoryItemEntry[];
}

export interface ProgressionTurnSnapshot {
  turnIndex: number;
  protagonist: {
    currentRealm: string;
    stageProgress: number;
    realmPerks: string[];
    bottleneck: string;
    abilities: CharacterAbilityEntry[];
    earnedTraits: EarnedTraitEntry[];
    conditions: CharacterConditionEntry[];
    inventory: InventoryItemEntry[];
    lastProgressionTurn: number;
    turnsSinceGrowth: number;
  };
  companions: CompanionGrowthSnapshot[];
}

export interface ProgressionLogEntry {
  turnIndex: number;
  summary: string;
  evidence?: string;
  createdAt: number;
}

export interface ProgressionState {
  mode: ProgressionMode;
  genreSkin: WorldGenre;
  currentRealm: string;
  /** 0..100 UI progress bar. NEVER leaked verbatim as `%` into main-AI prose prompts. */
  stageProgress: number;
  realmPerks: string[];
  bottleneck: string;
  abilities: CharacterAbilityEntry[];
  earnedTraits: EarnedTraitEntry[];
  conditions: CharacterConditionEntry[];
  inventory: InventoryItemEntry[];
  lastSceneFocus: SceneFocusKind;
  lastProgressionTurn: number;
  turnsSinceGrowth: number;
  recentLogs: ProgressionLogEntry[];
  snapshots: ProgressionTurnSnapshot[];
}

export interface CompanionGrowthPatch {
  castId?: string;
  name: string;
  realm?: string;
  realmNote?: string;
  upsertAbilities?: Array<Omit<CharacterAbilityEntry, 'id'> & { id?: string }>;
  removeAbilityNames?: string[];
  upsertTraits?: Array<Omit<EarnedTraitEntry, 'id'> & { id?: string }>;
  upsertConditions?: Array<Omit<CharacterConditionEntry, 'id'> & { id?: string }>;
  resolveConditionNames?: string[];
  upsertItems?: Array<{
    name: string;
    compartment?: InventoryCompartment;
    quantityDelta?: number;
    quantity?: number;
    unit?: string;
    description?: string;
    effect?: string;
  }>;
  evidence?: string;
}

export interface ItemTransferEvent {
  from: 'protagonist' | string;
  to: 'protagonist' | string;
  itemName: string;
  quantity: number;
  unit?: string;
  description?: string;
  evidence?: string;
}

export interface ProgressionDelta {
  realmChange?: string;
  stageProgressDelta?: number;
  stageProgressSet?: number;
  addRealmPerks?: string[];
  bottleneck?: string | null;
  upsertAbilities?: Array<Omit<CharacterAbilityEntry, 'id'> & { id?: string }>;
  removeAbilityNames?: string[];
  upsertTraits?: Array<Omit<EarnedTraitEntry, 'id'> & { id?: string }>;
  upsertConditions?: Array<Omit<CharacterConditionEntry, 'id'> & { id?: string }>;
  resolveConditionNames?: string[];
  inventoryChanges?: Array<{
    name: string;
    compartment?: InventoryCompartment;
    quantityDelta?: number;
    quantity?: number;
    unit?: string;
    description?: string;
    effect?: string;
  }>;
  itemTransfers?: ItemTransferEvent[];
  companionUpdates?: CompanionGrowthPatch[];
  evidence?: string;
  summaryNote?: string;
}

export interface ApplyProgressionSummary {
  realmChangedFrom?: string;
  realmChangedTo?: string;
  progressDelta: number;
  abilitiesChanged: number;
  conditionsChanged: number;
  traitsChanged: number;
  inventoryChanged: number;
  transfersApplied: number;
  companionsUpdated: number;
  compactReceipt: string;
}

export interface SeclusionDirective {
  durationLabel: string;
  focusGoal: string;
  advanceWorldTimeline: boolean;
  skinGenre?: WorldGenre;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

function clampProgress(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function getProgressionSkin(genre?: WorldGenre | null): ProgressionSkinLabels {
  if (genre && genre in PROGRESSION_GENRE_SKINS) {
    return PROGRESSION_GENRE_SKINS[genre];
  }
  return PROGRESSION_GENRE_SKINS.general;
}

export function describeLiteraryProgressStage(
  progress: number,
  skin: ProgressionSkinLabels,
): string {
  const p = clampProgress(progress);
  if (p < 25) return skin.stageLabels[0];
  if (p < 65) return skin.stageLabels[1];
  if (p < 90) return skin.stageLabels[2];
  return skin.stageLabels[3];
}

const NON_REALM_TERMS = new Set([
  '环境', '心境', '处境', '梦境', '秘境', '绝境', '边境', '困境', '顺境', '逆境', '佳境', '意境',
  '时期', '学期', '假期', '日期', '星期', '近期', '前期', '后期', '长期', '短期',
  '楼层', '底层', '表层', '高层', '多层',
  '重逢', '重要', '重点', '阶段', '台阶', '阶梯',
  '物品', '极品', '上品', '中品', '下品', '孤品', '珍品', '藏品', '样品', '成品', '残品',
  '补品', '贡品', '战利品', '消耗品', '作品', '饮品', '食品', '饰品',
]);

const NON_REALM_LIST = Array.from(NON_REALM_TERMS);

const REALM_TOKEN_RE =
  /[\u4e00-\u9fa5]{1,4}(?:境|期|层|重|阶|品)(?:初期|中期|后期|巅峰|圆满)?/g;

const REALM_COMPOUND_NEXT_CHAR: Record<string, string> = {
  重: '要大伤视新重叠量心点头压担逢建启生演负任',
  品: '格行德质味茶尝牌类种',
  期: '待望盼限间满末中刊',
  层: '次面出叠级',
  阶: '段梯级',
  境: '遇况地界内外迁',
};

const REALM_TIER_NUMERAL_RE = /[一二三四五六七八九十百零半初末顶巅高底中上下极绝\d]$/;
const REALM_TIER_STEM_RE =
  /(?:炼气|练气|筑基|金丹|元婴|化神|凝神|先天|后天|宗师|武师|气血|锻体|灵台|道台|化海|神游|渡劫|大乘|凡|灵|玄|地|天|圣|仙|神|魔|鬼|驭鬼)/;
const REALM_VERB_PREFIX_RE =
  /^(?:保护|守护|挽救|拯救|寻找|遇见|遇到|喜欢|讨厌|照顾|陪伴|面对|解决|完成|拥有|获得|提升)/;

export function isPlausibleExtractedRealm(candidate: string, nextChar = ''): boolean {
  const clean = candidate.trim();
  const base = clean.replace(/(?:初期|中期|后期|巅峰|圆满)$/, '');
  if (base.length < 2) return false;
  if (NON_REALM_TERMS.has(base) || NON_REALM_TERMS.has(clean)) return false;
  if (NON_REALM_LIST.some((t) => base.endsWith(t))) return false;
  if (REALM_VERB_PREFIX_RE.test(base)) return false;

  const suffix = base.slice(-1);
  const blockedNext = REALM_COMPOUND_NEXT_CHAR[suffix];
  if (blockedNext && nextChar && blockedNext.includes(nextChar)) return false;

  if (suffix === '层' || suffix === '重' || suffix === '阶' || suffix === '品') {
    const stem = base.slice(0, -1);
    if (!REALM_TIER_NUMERAL_RE.test(stem) && !REALM_TIER_STEM_RE.test(stem)) {
      return false;
    }
  }
  return true;
}

/**
 * Extracts an explicit starting realm from a protagonist build profile, checking the
 * structured `realm.name` first and then falling back to explicit cultivation/rank phrases
 * in `identity` / `origin` / `background` / equipped traits while skipping everyday nouns.
 */
export function extractInitialRealmFromProfile(
  profile?: ProtagonistBuildProfile | null,
): string {
  if (!profile) return '';
  const explicit = profile.realm?.name?.trim();
  if (explicit) return explicit;

  const traits = [
    ...(profile.pickedTraits ?? []),
    ...(profile.rolledTraits ?? []),
  ].map((t) => `${t.name} ${t.summary ?? ''}`);
  const sources = [
    profile.identity ?? '',
    profile.origin ?? '',
    profile.background ?? '',
    ...traits,
  ];
  for (const raw of sources) {
    if (!raw.trim()) continue;
    // Split clauses on common particles/punctuation so `实则是凝神境初期` -> `凝神境初期`
    const clauses = raw.split(/[，,。！？；;：:、\s()（）【】「」“”]+|(?:实则是|实已|早已|曾是|身处|处于|已达|达到|初入|踏入|晋入|身为|已是|如今|当前|只是|乃|为|是|已|的|在)/);
    for (const clause of clauses) {
      if (!clause.trim()) continue;
      REALM_TOKEN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = REALM_TOKEN_RE.exec(clause)) !== null) {
        const candidate = m[0].trim();
        const nextChar = clause.charAt(m.index + m[0].length);
        if (!isPlausibleExtractedRealm(candidate, nextChar)) continue;
        return candidate;
      }
    }
  }
  return '';
}

export function resolveEffectiveWorldGenre(options: {
  deconstruction?: WorldDeconstructionResult | null;
  profile?: ProtagonistBuildProfile | null;
  bookTitle?: string;
  excerpt?: string;
}): WorldGenre {
  if (options.deconstruction?.worldGenre && options.deconstruction.worldGenre !== 'general') {
    return options.deconstruction.worldGenre;
  }
  if (options.profile?.worldGenre) {
    const parsed = parseWorldGenre(options.profile.worldGenre);
    if (parsed !== 'general') return parsed;
  }
  const combinedText = [
    options.excerpt ?? '',
    options.profile?.realm?.name ?? '',
    options.profile?.identity ?? '',
    options.profile?.origin ?? '',
    options.profile?.background ?? '',
  ]
    .filter(Boolean)
    .join('\n');
  return inferWorldGenre(options.bookTitle ?? '', combinedText);
}

export function shouldAutoEnableProgression(
  genre: WorldGenre,
  deconstruction?: Pick<WorldDeconstructionResult, 'powerSystem' | 'realmOptions'> | null,
  profile?: ProtagonistBuildProfile | null,
): boolean {
  if (genre !== 'urbanModern' && genre !== 'general') {
    return true;
  }
  return Boolean(
    (deconstruction?.realmOptions && deconstruction.realmOptions.length > 0) ||
      extractInitialRealmFromProfile(profile),
  );
}

export function createInitialProgressionState(options: {
  genre?: WorldGenre;
  deconstruction?: WorldDeconstructionResult | null;
  profile?: ProtagonistBuildProfile | null;
  bookTitle?: string;
  excerpt?: string;
  mode?: ProgressionMode;
}): ProgressionState {
  const genre =
    options.genre && options.genre !== 'general'
      ? options.genre
      : resolveEffectiveWorldGenre({
          deconstruction: options.deconstruction,
          profile: options.profile,
          bookTitle: options.bookTitle,
          excerpt: options.excerpt,
        });
  const defaultMode: ProgressionMode =
    options.mode ??
    (shouldAutoEnableProgression(genre, options.deconstruction, options.profile)
      ? 'full'
      : 'off');
  const startingRealm =
    extractInitialRealmFromProfile(options.profile) ||
    options.deconstruction?.realmOptions?.[0]?.name?.trim() ||
    '';

  const seededInventory: InventoryItemEntry[] = [];
  const profile = options.profile;
  if (profile) {
    const keepsakes = [...profile.pickedKeepsakes, ...profile.rolledKeepsakes];
    for (const k of keepsakes) {
      if (!k.name.trim()) continue;
      seededInventory.push({
        id: makeId('item'),
        name: k.name.trim(),
        compartment: 'equipped',
        quantity: 1,
        description: k.description.trim() || k.promptRule.trim(),
        effect: k.promptRule.trim() || undefined,
        locked: false,
      });
    }
  }

  return {
    mode: defaultMode,
    genreSkin: genre,
    currentRealm: startingRealm,
    stageProgress: 0,
    realmPerks: [],
    bottleneck: '',
    abilities: [],
    earnedTraits: [],
    conditions: [],
    inventory: seededInventory,
    lastSceneFocus: 'daily',
    lastProgressionTurn: 0,
    turnsSinceGrowth: 0,
    recentLogs: [],
    snapshots: [],
  };
}

/**
 * Hydrates a session's progression state cleanly (safe for legacy saves created before
 * Stage 7 progression existed): upgrades generic `'general'` skin when the genre is
 * inferable and backfills an empty `currentRealm` from the protagonist profile when no
 * progression settlement logs have run yet.
 */
export function hydrateSessionProgression(session: TheaterSession): ProgressionState {
  const resolvedGenre = resolveEffectiveWorldGenre({
    profile: session.protagonistProfile,
    bookTitle: session.canon?.bookTitle ?? session.title,
    excerpt: session.canon?.excerpt ?? '',
  });
  if (!session.progression) {
    return createInitialProgressionState({
      genre: resolvedGenre,
      profile: session.protagonistProfile,
      bookTitle: session.canon?.bookTitle ?? session.title,
      excerpt: session.canon?.excerpt ?? '',
    });
  }
  const normalized = normalizeProgressionState(session.progression, resolvedGenre);
  const nextGenre =
    normalized.genreSkin === 'general' && resolvedGenre !== 'general'
      ? resolvedGenre
      : normalized.genreSkin;
  const profileRealm = extractInitialRealmFromProfile(session.protagonistProfile);
  const explicitRealm = session.protagonistProfile?.realm?.name?.trim() ?? '';
  const staleBadRealm =
    Boolean(normalized.currentRealm) &&
    normalized.recentLogs.length === 0 &&
    normalized.currentRealm !== explicitRealm &&
    !isPlausibleExtractedRealm(normalized.currentRealm);
  const nextRealm = staleBadRealm
    ? profileRealm
    : !normalized.currentRealm && normalized.recentLogs.length === 0 && profileRealm
      ? profileRealm
      : normalized.currentRealm;
  if (nextGenre === normalized.genreSkin && nextRealm === normalized.currentRealm) {
    return normalized;
  }
  return {
    ...normalized,
    genreSkin: nextGenre,
    currentRealm: nextRealm,
  };
}

export function normalizeProgressionState(
  raw?: Partial<ProgressionState> | null,
  fallbackGenre: WorldGenre = 'general',
): ProgressionState {
  if (!raw) {
    return {
      mode: 'off',
      genreSkin: fallbackGenre,
      currentRealm: '',
      stageProgress: 0,
      realmPerks: [],
      bottleneck: '',
      abilities: [],
      earnedTraits: [],
      conditions: [],
      inventory: [],
      lastSceneFocus: 'daily',
      lastProgressionTurn: 0,
      turnsSinceGrowth: 0,
      recentLogs: [],
      snapshots: [],
    };
  }
  const mode: ProgressionMode =
    raw.mode === 'full' || raw.mode === 'recordOnly' || raw.mode === 'off' ? raw.mode : 'off';
  const genreSkin: WorldGenre =
    raw.genreSkin && raw.genreSkin in PROGRESSION_GENRE_SKINS ? raw.genreSkin : fallbackGenre;

  return {
    mode,
    genreSkin,
    currentRealm: typeof raw.currentRealm === 'string' ? raw.currentRealm : '',
    stageProgress: clampProgress(typeof raw.stageProgress === 'number' ? raw.stageProgress : 0),
    realmPerks: Array.isArray(raw.realmPerks)
      ? Array.from(new Set(raw.realmPerks.map((s) => String(s).trim()).filter(Boolean)))
      : [],
    bottleneck: typeof raw.bottleneck === 'string' ? raw.bottleneck : '',
    abilities: Array.isArray(raw.abilities) ? raw.abilities.map((a) => ({ ...a })) : [],
    earnedTraits: Array.isArray(raw.earnedTraits) ? raw.earnedTraits.map((t) => ({ ...t })) : [],
    conditions: Array.isArray(raw.conditions) ? raw.conditions.map((c) => ({ ...c })) : [],
    inventory: Array.isArray(raw.inventory) ? raw.inventory.map((i) => ({ ...i })) : [],
    lastSceneFocus:
      raw.lastSceneFocus && raw.lastSceneFocus in SCENE_FOCUS_LABELS
        ? raw.lastSceneFocus
        : 'daily',
    lastProgressionTurn: Number.isFinite(raw.lastProgressionTurn)
      ? Math.max(0, Math.round(raw.lastProgressionTurn as number))
      : 0,
    turnsSinceGrowth: Number.isFinite(raw.turnsSinceGrowth)
      ? Math.max(0, Math.round(raw.turnsSinceGrowth as number))
      : 0,
    recentLogs: Array.isArray(raw.recentLogs) ? raw.recentLogs.map((l) => ({ ...l })) : [],
    snapshots: Array.isArray(raw.snapshots)
      ? raw.snapshots.map((s) => ({
          turnIndex: s.turnIndex,
          protagonist: {
            ...s.protagonist,
            realmPerks: [...s.protagonist.realmPerks],
            abilities: s.protagonist.abilities.map((a) => ({ ...a })),
            earnedTraits: s.protagonist.earnedTraits.map((t) => ({ ...t })),
            conditions: s.protagonist.conditions.map((c) => ({ ...c })),
            inventory: s.protagonist.inventory.map((i) => ({ ...i })),
          },
          companions: s.companions.map((c) => ({
            ...c,
            abilities: c.abilities?.map((a) => ({ ...a })),
            traits: c.traits?.map((t) => ({ ...t })),
            conditions: c.conditions?.map((x) => ({ ...x })),
            notableItems: c.notableItems?.map((i) => ({ ...i })),
          })),
        }))
      : [],
  };
}

function captureSnapshot(
  prog: ProgressionState,
  cast: readonly CastDossier[],
  turnIndex: number,
): ProgressionTurnSnapshot {
  return {
    turnIndex,
    protagonist: {
      currentRealm: prog.currentRealm,
      stageProgress: prog.stageProgress,
      realmPerks: [...prog.realmPerks],
      bottleneck: prog.bottleneck,
      abilities: prog.abilities.map((a) => ({ ...a })),
      earnedTraits: prog.earnedTraits.map((t) => ({ ...t })),
      conditions: prog.conditions.map((c) => ({ ...c })),
      inventory: prog.inventory.map((i) => ({ ...i })),
      lastProgressionTurn: prog.lastProgressionTurn,
      turnsSinceGrowth: prog.turnsSinceGrowth,
    },
    companions: cast.map((c) => ({
      castId: c.id,
      realm: c.realm,
      realmNote: c.realmNote,
      abilities: c.abilities?.map((a) => ({ ...a })),
      traits: c.traits?.map((t) => ({ ...t })),
      conditions: c.conditions?.map((x) => ({ ...x })),
      notableItems: c.notableItems?.map((i) => ({ ...i })),
    })),
  };
}

function applySnapshotToSession(
  session: TheaterSession,
  snap: ProgressionTurnSnapshot,
): { progression: ProgressionState; castDossiers: CastDossier[] } {
  const baseProg = normalizeProgressionState(session.progression);
  const progression: ProgressionState = {
    ...baseProg,
    currentRealm: snap.protagonist.currentRealm,
    stageProgress: snap.protagonist.stageProgress,
    realmPerks: [...snap.protagonist.realmPerks],
    bottleneck: snap.protagonist.bottleneck,
    abilities: snap.protagonist.abilities.map((a) => ({ ...a })),
    earnedTraits: snap.protagonist.earnedTraits.map((t) => ({ ...t })),
    conditions: snap.protagonist.conditions.map((c) => ({ ...c })),
    inventory: snap.protagonist.inventory.map((i) => ({ ...i })),
    lastProgressionTurn: snap.protagonist.lastProgressionTurn,
    turnsSinceGrowth: snap.protagonist.turnsSinceGrowth,
  };

  const snapById = new Map(snap.companions.map((c) => [c.castId, c]));
  const castDossiers = (session.castDossiers ?? []).map((c) => {
    const prev = snapById.get(c.id);
    if (!prev) return c;
    return {
      ...c,
      realm: prev.realm,
      realmNote: prev.realmNote,
      abilities: prev.abilities?.map((a) => ({ ...a })),
      traits: prev.traits?.map((t) => ({ ...t })),
      conditions: prev.conditions?.map((x) => ({ ...x })),
      notableItems: prev.notableItems?.map((i) => ({ ...i })),
    };
  });

  return { progression, castDossiers };
}

function upsertAbilitiesList(
  list: CharacterAbilityEntry[],
  incoming: Array<Omit<CharacterAbilityEntry, 'id'> & { id?: string }>,
  removeNames: string[] | undefined,
  turnIndex: number,
): { next: CharacterAbilityEntry[]; changed: number } {
  let changed = 0;
  const next = list.map((a) => ({ ...a }));
  const removeKeys = new Set((removeNames ?? []).map(normName).filter(Boolean));
  const kept = next.filter((a) => {
    if (a.locked) return true;
    if (removeKeys.has(normName(a.name))) {
      changed += 1;
      return false;
    }
    return true;
  });

  for (const item of incoming) {
    const name = item.name.trim();
    if (!name) continue;
    const key = normName(name);
    const idx = kept.findIndex((a) => normName(a.name) === key || (item.id && a.id === item.id));
    if (idx >= 0) {
      if (kept[idx].locked) continue;
      kept[idx] = {
        ...kept[idx],
        category: item.category?.trim() || kept[idx].category,
        proficiency: ABILITY_PROFICIENCY_ORDER.includes(item.proficiency)
          ? item.proficiency
          : kept[idx].proficiency,
        effect: item.effect?.trim() || kept[idx].effect,
        costOrLimit: item.costOrLimit?.trim() || kept[idx].costOrLimit,
        updatedAtTurn: turnIndex,
      };
      changed += 1;
    } else {
      kept.push({
        id: item.id || makeId('ab'),
        name,
        category: item.category?.trim() || '技艺',
        proficiency: ABILITY_PROFICIENCY_ORDER.includes(item.proficiency)
          ? item.proficiency
          : 'novice',
        effect: item.effect?.trim() || '',
        costOrLimit: item.costOrLimit?.trim() || undefined,
        locked: Boolean(item.locked),
        updatedAtTurn: turnIndex,
      });
      changed += 1;
    }
  }
  return { next: kept, changed };
}

function upsertConditionsList(
  list: CharacterConditionEntry[],
  incoming: Array<Omit<CharacterConditionEntry, 'id'> & { id?: string }>,
  resolveNames: string[] | undefined,
  turnIndex: number,
): { next: CharacterConditionEntry[]; changed: number } {
  let changed = 0;
  const resolveKeys = new Set((resolveNames ?? []).map(normName).filter(Boolean));
  const kept = list
    .map((c) => ({ ...c }))
    .filter((c) => {
      if (c.locked) return true;
      if (resolveKeys.has(normName(c.name))) {
        changed += 1;
        return false;
      }
      return true;
    });

  for (const item of incoming) {
    const name = item.name.trim();
    if (!name) continue;
    const key = normName(name);
    const idx = kept.findIndex((c) => normName(c.name) === key || (item.id && c.id === item.id));
    if (idx >= 0) {
      if (kept[idx].locked) continue;
      kept[idx] = {
        ...kept[idx],
        severity: item.severity || kept[idx].severity,
        effect: item.effect?.trim() || kept[idx].effect,
        resolutionHint: item.resolutionHint?.trim() || kept[idx].resolutionHint,
        updatedAtTurn: turnIndex,
      };
      changed += 1;
    } else {
      kept.push({
        id: item.id || makeId('cond'),
        name,
        severity: item.severity || 'minor',
        effect: item.effect?.trim() || '',
        resolutionHint: item.resolutionHint?.trim() || undefined,
        locked: Boolean(item.locked),
        updatedAtTurn: turnIndex,
      });
      changed += 1;
    }
  }
  return { next: kept, changed };
}

function upsertTraitsList(
  list: EarnedTraitEntry[],
  incoming: Array<Omit<EarnedTraitEntry, 'id'> & { id?: string }>,
  turnIndex: number,
): { next: EarnedTraitEntry[]; changed: number } {
  let changed = 0;
  const kept = list.map((t) => ({ ...t }));
  for (const item of incoming) {
    const name = item.name.trim();
    if (!name) continue;
    const key = normName(name);
    const idx = kept.findIndex((t) => normName(t.name) === key || (item.id && t.id === item.id));
    if (idx >= 0) {
      if (kept[idx].locked) continue;
      kept[idx] = {
        ...kept[idx],
        polarity: item.polarity || kept[idx].polarity,
        effect: item.effect?.trim() || kept[idx].effect,
        source: item.source?.trim() || kept[idx].source,
        updatedAtTurn: turnIndex,
      };
      changed += 1;
    } else {
      kept.push({
        id: item.id || makeId('tr'),
        name,
        polarity: item.polarity || 'positive',
        effect: item.effect?.trim() || '',
        source: item.source?.trim() || undefined,
        locked: Boolean(item.locked),
        updatedAtTurn: turnIndex,
      });
      changed += 1;
    }
  }
  return { next: kept, changed };
}

function applyInventoryChanges(
  list: InventoryItemEntry[],
  changes: NonNullable<ProgressionDelta['inventoryChanges']>,
  turnIndex: number,
): { next: InventoryItemEntry[]; changed: number } {
  let changed = 0;
  let kept = list.map((i) => ({ ...i }));

  for (const ch of changes) {
    const name = ch.name.trim();
    if (!name) continue;
    const key = normName(name);
    const idx = kept.findIndex((i) => normName(i.name) === key);

    if (idx >= 0) {
      const existing = kept[idx];
      if (existing.locked) continue;
      let nextQty = existing.quantity;
      if (typeof ch.quantity === 'number' && Number.isFinite(ch.quantity)) {
        nextQty = Math.max(0, Math.round(ch.quantity));
      } else if (typeof ch.quantityDelta === 'number' && Number.isFinite(ch.quantityDelta)) {
        nextQty = Math.max(0, existing.quantity + Math.round(ch.quantityDelta));
      }
      if (nextQty <= 0) {
        kept.splice(idx, 1);
      } else {
        kept[idx] = {
          ...existing,
          compartment: ch.compartment ?? existing.compartment,
          quantity: nextQty,
          unit: ch.unit?.trim() || existing.unit,
          description: ch.description?.trim() || existing.description,
          effect: ch.effect?.trim() || existing.effect,
          updatedAtTurn: turnIndex,
        };
      }
      changed += 1;
    } else {
      const qty =
        typeof ch.quantity === 'number' && Number.isFinite(ch.quantity)
          ? Math.round(ch.quantity)
          : typeof ch.quantityDelta === 'number' && Number.isFinite(ch.quantityDelta)
            ? Math.round(ch.quantityDelta)
            : 1;
      if (qty <= 0) continue;
      const compartment: InventoryCompartment = ch.compartment ?? (qty > 1 ? 'stackable' : 'stash');
      kept.push({
        id: makeId('item'),
        name,
        compartment,
        quantity: qty,
        unit: ch.unit?.trim() || undefined,
        description: ch.description?.trim() || '',
        effect: ch.effect?.trim() || undefined,
        locked: false,
        updatedAtTurn: turnIndex,
      });
      changed += 1;
    }
  }
  return { next: kept, changed };
}

/**
 * Applies a progression & inventory delta idempotently for `turnIndex`:
 * - If a snapshot already exists for `turnIndex` (Regenerate!), restores pre-turn state first
 *   so pills/items/progress are NEVER double-applied.
 * - Executes atomic protagonist <-> companion item transfers without duplication.
 */
export function applyProgressionDelta(
  session: TheaterSession,
  delta: ProgressionDelta,
  turnIndex: number,
): { nextSession: TheaterSession; summary: ApplyProgressionSummary } {
  const safeTurn = Math.max(0, Math.round(turnIndex));
  let prog = normalizeProgressionState(session.progression);
  let cast = (session.castDossiers ?? []).map((c) => ({ ...c }));

  // Idempotent Regenerate protection: restore prior snapshot for the exact same turn if present
  const existingSnapIdx = prog.snapshots.findIndex((s) => s.turnIndex === safeTurn);
  let remainingSnapshots = prog.snapshots;
  if (existingSnapIdx >= 0) {
    const restored = applySnapshotToSession(
      { ...session, progression: prog, castDossiers: cast },
      prog.snapshots[existingSnapIdx],
    );
    prog = restored.progression;
    cast = restored.castDossiers;
    remainingSnapshots = prog.snapshots.filter((s) => s.turnIndex !== safeTurn);
  }

  const preSnapshot = captureSnapshot(prog, cast, safeTurn);

  let realmChangedFrom: string | undefined;
  let realmChangedTo: string | undefined;
  if (delta.realmChange?.trim() && delta.realmChange.trim() !== prog.currentRealm) {
    realmChangedFrom = prog.currentRealm;
    realmChangedTo = delta.realmChange.trim();
    prog = { ...prog, currentRealm: realmChangedTo };
  }

  const prevProgress = prog.stageProgress;
  let nextProgress = prevProgress;
  if (typeof delta.stageProgressSet === 'number' && Number.isFinite(delta.stageProgressSet)) {
    nextProgress = clampProgress(delta.stageProgressSet);
  } else if (
    typeof delta.stageProgressDelta === 'number' &&
    Number.isFinite(delta.stageProgressDelta)
  ) {
    nextProgress = clampProgress(prevProgress + delta.stageProgressDelta);
  }
  const progressDelta = nextProgress - prevProgress;
  if (nextProgress !== prevProgress) {
    prog = { ...prog, stageProgress: nextProgress };
  }

  if (delta.addRealmPerks && delta.addRealmPerks.length > 0) {
    const merged = Array.from(
      new Set([...prog.realmPerks, ...delta.addRealmPerks.map((s) => s.trim()).filter(Boolean)]),
    );
    prog = { ...prog, realmPerks: merged };
  }

  if (delta.bottleneck !== undefined) {
    prog = { ...prog, bottleneck: delta.bottleneck === null ? '' : delta.bottleneck.trim() };
  }

  const abRes = upsertAbilitiesList(
    prog.abilities,
    delta.upsertAbilities ?? [],
    delta.removeAbilityNames,
    safeTurn,
  );
  const trRes = upsertTraitsList(prog.earnedTraits, delta.upsertTraits ?? [], safeTurn);
  const condRes = upsertConditionsList(
    prog.conditions,
    delta.upsertConditions ?? [],
    delta.resolveConditionNames,
    safeTurn,
  );
  let invRes = applyInventoryChanges(prog.inventory, delta.inventoryChanges ?? [], safeTurn);
  prog = {
    ...prog,
    abilities: abRes.next,
    earnedTraits: trRes.next,
    conditions: condRes.next,
    inventory: invRes.next,
  };

  // Apply explicit companion growth patches
  let companionsUpdated = 0;
  const findCastIdx = (target: string, castId?: string): number => {
    if (castId) {
      const byId = cast.findIndex((c) => c.id === castId);
      if (byId >= 0) return byId;
    }
    const key = normName(target);
    return cast.findIndex(
      (c) => normName(c.name) === key || c.aliases.some((a) => normName(a) === key),
    );
  };

  for (const patch of delta.companionUpdates ?? []) {
    const idx = findCastIdx(patch.name, patch.castId);
    if (idx < 0) continue;
    const member = cast[idx];
    const mAb = upsertAbilitiesList(
      member.abilities ?? [],
      patch.upsertAbilities ?? [],
      patch.removeAbilityNames,
      safeTurn,
    );
    const mTr = upsertTraitsList(member.traits ?? [], patch.upsertTraits ?? [], safeTurn);
    const mCond = upsertConditionsList(
      member.conditions ?? [],
      patch.upsertConditions ?? [],
      patch.resolveConditionNames,
      safeTurn,
    );
    const mInv = applyInventoryChanges(
      member.notableItems ?? [],
      patch.upsertItems ?? [],
      safeTurn,
    );
    cast[idx] = {
      ...member,
      realm: patch.realm?.trim() || member.realm,
      realmNote: patch.realmNote?.trim() || member.realmNote,
      abilities: mAb.next,
      traits: mTr.next,
      conditions: mCond.next,
      notableItems: mInv.next,
      updatedAt: Date.now(),
    };
    companionsUpdated += 1;
  }

  // Atomic item transfers (`protagonist <-> companion` / `companion <-> companion`)
  let transfersApplied = 0;
  for (const tr of delta.itemTransfers ?? []) {
    const name = tr.itemName.trim();
    const qty = Math.max(1, Math.round(tr.quantity || 1));
    if (!name || normName(tr.from) === normName(tr.to)) continue;

    // Deduct from sender if tracked
    if (normName(tr.from) === 'protagonist' || tr.from === session.userName) {
      const deducted = applyInventoryChanges(
        prog.inventory,
        [{ name, quantityDelta: -qty }],
        safeTurn,
      );
      prog = { ...prog, inventory: deducted.next };
    } else {
      const sIdx = findCastIdx(tr.from);
      if (sIdx >= 0) {
        const deducted = applyInventoryChanges(
          cast[sIdx].notableItems ?? [],
          [{ name, quantityDelta: -qty }],
          safeTurn,
        );
        cast[sIdx] = { ...cast[sIdx], notableItems: deducted.next, updatedAt: Date.now() };
      }
    }

    // Credit receiver atomically
    if (normName(tr.to) === 'protagonist' || tr.to === session.userName) {
      const credited = applyInventoryChanges(
        prog.inventory,
        [
          {
            name,
            compartment: qty > 1 ? 'stackable' : 'equipped',
            quantityDelta: qty,
            unit: tr.unit,
            description: tr.description,
          },
        ],
        safeTurn,
      );
      prog = { ...prog, inventory: credited.next };
    } else {
      const rIdx = findCastIdx(tr.to);
      if (rIdx >= 0) {
        const credited = applyInventoryChanges(
          cast[rIdx].notableItems ?? [],
          [
            {
              name,
              compartment: qty > 1 ? 'stackable' : 'equipped',
              quantityDelta: qty,
              unit: tr.unit,
              description: tr.description,
            },
          ],
          safeTurn,
        );
        cast[rIdx] = { ...cast[rIdx], notableItems: credited.next, updatedAt: Date.now() };
      }
    }
    transfersApplied += 1;
  }

  const anyChange = Boolean(
    realmChangedTo ||
      progressDelta !== 0 ||
      abRes.changed > 0 ||
      trRes.changed > 0 ||
      condRes.changed > 0 ||
      invRes.changed > 0 ||
      transfersApplied > 0 ||
      companionsUpdated > 0 ||
      (delta.addRealmPerks?.length ?? 0) > 0 ||
      delta.bottleneck !== undefined,
  );

  const parts: string[] = [];
  if (realmChangedTo) parts.push(`破境：${realmChangedTo}`);
  else if (progressDelta > 0) parts.push(`火候 +${progressDelta}%`);
  else if (progressDelta < 0) parts.push(`火候 ${progressDelta}%`);
  if (abRes.changed > 0) parts.push(`功法 ${abRes.changed} 项变动`);
  if (invRes.changed > 0) parts.push(`行囊 ${invRes.changed} 项变动`);
  if (transfersApplied > 0) parts.push(`流转 ${transfersApplied} 件`);
  if (condRes.changed > 0) parts.push(`状态 ${condRes.changed} 项`);
  if (trRes.changed > 0) parts.push(`特质 ${trRes.changed} 项`);
  if (companionsUpdated > 0) parts.push(`配角成长 ${companionsUpdated} 人`);

  const compactReceipt =
    parts.length > 0 ? parts.join(' · ') : delta.summaryNote?.trim() || '成长记录已同步';

  if (anyChange) {
    prog = {
      ...prog,
      lastProgressionTurn: Math.max(prog.lastProgressionTurn, safeTurn),
      turnsSinceGrowth: 0,
      recentLogs: [
        {
          turnIndex: safeTurn,
          summary: compactReceipt,
          evidence: delta.evidence?.trim() || undefined,
          createdAt: Date.now(),
        },
        ...prog.recentLogs,
      ],
      snapshots: [...remainingSnapshots, preSnapshot]
        .sort((a, b) => a.turnIndex - b.turnIndex)
        .slice(-MAX_PROGRESSION_ROLLBACK_SNAPSHOTS),
    };
  }

  return {
    nextSession: anyChange ? { ...session, progression: prog, castDossiers: cast } : session,
    summary: {
      realmChangedFrom,
      realmChangedTo,
      progressDelta,
      abilitiesChanged: abRes.changed,
      conditionsChanged: condRes.changed,
      traitsChanged: trRes.changed,
      inventoryChanged: invRes.changed,
      transfersApplied,
      companionsUpdated,
      compactReceipt,
    },
  };
}

/**
 * Rolls back progression & companion growth mutations from `turnIndex` onward
 * (used cleanly before regenerating an assistant turn).
 */
export function rollbackProgressionForTurn(
  session: TheaterSession,
  turnIndex: number,
): TheaterSession {
  if (!session.progression) return session;
  const prog = normalizeProgressionState(session.progression);
  const affected = prog.snapshots
    .filter((s) => s.turnIndex >= turnIndex)
    .sort((a, b) => a.turnIndex - b.turnIndex);
  if (affected.length === 0) return session;

  const restored = applySnapshotToSession(session, affected[0]);
  return {
    ...session,
    progression: {
      ...restored.progression,
      recentLogs: prog.recentLogs.filter((l) => l.turnIndex < turnIndex),
      snapshots: prog.snapshots.filter((s) => s.turnIndex < turnIndex),
    },
    castDossiers: restored.castDossiers,
  };
}

/**
 * Slices progression state cleanly on non-destructive branch forking (`maxTurnIndex` inclusive).
 */
export function sliceProgressionForFork(
  source: TheaterSession,
  maxTurnIndex: number,
): { progression?: ProgressionState; castDossiers?: CastDossier[] } {
  if (!source.progression) {
    return { castDossiers: source.castDossiers };
  }
  const cutoff = Math.max(0, maxTurnIndex);
  const prog = normalizeProgressionState(source.progression);
  const after = prog.snapshots
    .filter((s) => s.turnIndex > cutoff)
    .sort((a, b) => a.turnIndex - b.turnIndex);

  if (after.length === 0) {
    return {
      progression: {
        ...prog,
        recentLogs: prog.recentLogs.filter((l) => l.turnIndex <= cutoff),
        snapshots: prog.snapshots.filter((s) => s.turnIndex <= cutoff),
      },
      castDossiers: source.castDossiers,
    };
  }

  const restored = applySnapshotToSession(source, after[0]);
  return {
    progression: {
      ...restored.progression,
      recentLogs: prog.recentLogs.filter((l) => l.turnIndex <= cutoff),
      snapshots: prog.snapshots.filter((s) => s.turnIndex <= cutoff),
    },
    castDossiers: restored.castDossiers,
  };
}

/**
 * Updates passive atmosphere focus & idle-growth turn counter after Track 1 chronicle completes.
 */
export function recordSceneFocusTurn(
  rawProg: ProgressionState | undefined,
  sceneFocus: SceneFocusKind,
  hadProgressionEvent: boolean,
): ProgressionState | undefined {
  if (!rawProg || rawProg.mode === 'off') return rawProg;
  const prog = normalizeProgressionState(rawProg);
  return {
    ...prog,
    lastSceneFocus: sceneFocus,
    turnsSinceGrowth:
      hadProgressionEvent || sceneFocus === 'cultivation' || sceneFocus === 'breakthrough'
        ? 0
        : prog.turnsSinceGrowth + 1,
  };
}

/**
 * Translates numeric RPG progression state into pure literary context for the main AI.
 * Strictly forbids `%`, XP, and system-panel jargon in story prose.
 * Returns empty string when `pureTavernMode` is true or `mode !== 'full'`.
 */
export function formatProgressionPromptBlock(
  rawProg: ProgressionState | undefined,
  options?: { queryText?: string; pureTavernMode?: boolean },
): string {
  if (!rawProg || options?.pureTavernMode || rawProg.mode !== 'full') return '';
  const prog = normalizeProgressionState(rawProg);
  const skin = getProgressionSkin(prog.genreSkin);
  const lines: string[] = [];

  const stageText = describeLiteraryProgressStage(prog.stageProgress, skin);
  const headerParts: string[] = [];
  if (prog.currentRealm.trim()) {
    headerParts.push(`${skin.realmLabel}：${prog.currentRealm.trim()}（${stageText}）`);
  }
  if (prog.bottleneck.trim()) {
    headerParts.push(`${skin.bottleneckLabel}：${prog.bottleneck.trim()}`);
  }
  if (headerParts.length > 0) lines.push(headerParts.join('｜'));

  if (prog.realmPerks.length > 0) {
    lines.push(`${skin.perkLabel}：${prog.realmPerks.join('、')}`);
  }

  if (prog.abilities.length > 0) {
    const queryLower = (options?.queryText ?? '').trim().toLowerCase();
    const formatFullAbility = (a: CharacterAbilityEntry) => {
      const prof = ABILITY_PROFICIENCY_LABELS[a.proficiency] ?? '初学';
      const cost = a.costOrLimit ? `，限制：${a.costOrLimit}` : '';
      return `${a.name}（${prof}${a.effect ? `，${a.effect}` : ''}${cost}）`;
    };
    if (prog.abilities.length <= 8) {
      lines.push(`${skin.abilityLabel}：${prog.abilities.map(formatFullAbility).join('；')}`);
    } else {
      const scored = prog.abilities.map((a, idx) => {
        const hit = a.name.trim().length >= 2 && queryLower.includes(a.name.trim().toLowerCase());
        const profRank = ABILITY_PROFICIENCY_ORDER.indexOf(a.proficiency);
        const recency = a.updatedAtTurn ?? 0;
        const score = (hit ? 1000 : 0) + (a.locked ? 500 : 0) + profRank * 10 + recency * 0.1;
        return { a, idx, score };
      });
      scored.sort((x, y) => y.score - x.score || x.idx - y.idx);
      const hotSet = new Set(scored.slice(0, 8).map((x) => x.a.id));
      const hot = prog.abilities.filter((a) => hotSet.has(a.id));
      const cold = prog.abilities.filter((a) => !hotSet.has(a.id));
      lines.push(`${skin.abilityLabel}：${hot.map(formatFullAbility).join('；')}`);
      if (cold.length > 0) {
        lines.push(
          `其余已习得：${cold
            .map((a) => `${a.name}（${ABILITY_PROFICIENCY_LABELS[a.proficiency] ?? '初学'}）`)
            .join('、')}`,
        );
      }
    }
  }

  if (prog.earnedTraits.length > 0) {
    const trText = prog.earnedTraits
      .map((t) => `${t.name}${t.effect ? `（${t.effect}）` : ''}`)
      .join('；');
    lines.push(`局内觉醒特质/印记：${trText}`);
  }

  if (prog.conditions.length > 0) {
    const condText = prog.conditions
      .map((c) => `${c.name}${c.effect ? `（${c.effect}）` : ''}${c.resolutionHint ? `[化解：${c.resolutionHint}]` : ''}`)
      .join('；');
    lines.push(`${skin.conditionLabel}：${condText}`);
  }

  // 3-Compartment Inventory Injection
  const equipped = prog.inventory.filter((i) => i.compartment === 'equipped');
  const stackable = prog.inventory.filter((i) => i.compartment === 'stackable');
  const stash = prog.inventory.filter((i) => i.compartment === 'stash');

  if (equipped.length > 0) {
    lines.push(
      `随身奇物/常备：${equipped.map((i) => `${i.name}${i.effect ? `（${i.effect}）` : ''}`).join('、')}`,
    );
  }
  if (stackable.length > 0) {
    lines.push(
      `资财与消耗品：${stackable.map((i) => `${i.name} ×${i.quantity}${i.unit ?? ''}`).join('、')}`,
    );
  }
  if (stash.length > 0) {
    const q = (options?.queryText ?? '').trim().toLowerCase();
    const wantsBag = /储物|百宝|行囊|背包|材料|取出|翻找|翻出|炼丹|兑换/.test(q);
    const matchedStash = stash.filter((i) => {
      if (wantsBag) return true;
      const key = i.name.trim().toLowerCase();
      return key.length >= 2 && q.includes(key);
    });
    if (matchedStash.length > 0) {
      lines.push(
        `${skin.bagLabel}中相关藏品：${matchedStash
          .map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
          .join('、')}`,
      );
    } else {
      lines.push(`${skin.bagLabel}另有 ${stash.length} 件暂存物（需要取用或翻找时自然显现）。`);
    }
  }

  // Atmosphere-aware soft growth hook: NEVER interrupt romance or active combat!
  if (
    prog.turnsSinceGrowth >= 5 &&
    prog.lastSceneFocus !== 'romance' &&
    prog.lastSceneFocus !== 'combat'
  ) {
    lines.push(
      `［轻柔节奏提示］主角已多幕未触及自身成长线。仅在当前场景自然收束或转场时，可在环境细节或闲谈背景里顺手递 1 枚轻钩子（如${skin.hookExamples}），绝不打断眼前对话，也不强迫立刻修炼。`,
    );
  }

  if (lines.length === 0) return '';
  return [
    `【主角当前${skin.sectionTitle}与随身境况（仅用于把握实力强弱、消耗与状态）】`,
    ...lines,
    '［文风铁律］严禁在正文中出现百分比、经验值、点数、升级提示或系统面板字眼；一切进境与消耗须完全化作自然的感官与文学描写。',
  ].join('\n');
}

export function buildSeclusionActionPromptBlock(directive?: SeclusionDirective | null): string {
  if (!directive) return '';
  const skin = getProgressionSkin(directive.skinGenre);
  const parts = [
    `【本幕主动${skin.seclusionTitle}指令】`,
    `时间跨度：${directive.durationLabel.trim() || '数日'}`,
    `专注目标：${directive.focusGoal.trim() || skin.seclusionVerb}`,
    '叙事要求：允许顺畅跨过上述时间跨度，写出具体可感的修炼/研习/压制过程、代价与真实结果（严格遵循本轮因果判定，若有瓶颈/反噬/外界打断须自然呈现）；勿报百分比或网游数字。',
  ];
  if (directive.advanceWorldTimeline) {
    parts.push('世界同步演进：时间流逝期间，外界局势、门派/势力与场外人物动向也须相应推进，并在收尾处留出出关后的新气象或变故切口。');
  }
  return parts.join('\n');
}

export function buildSeclusionDraftText(
  directive: SeclusionDirective,
  skin: ProgressionSkinLabels,
): string {
  const dur = directive.durationLabel.trim() || '数日';
  const goal = directive.focusGoal.trim() || skin.seclusionVerb;
  return directive.advanceWorldTimeline
    ? `我决定暂且闭门${dur}，专心「${goal}」，静观外界局势随时间流转。`
    : `我决定暂且闭门${dur}，专心「${goal}」。`;
}
