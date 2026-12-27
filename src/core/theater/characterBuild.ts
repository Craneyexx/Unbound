/**
 * Stage 7A — Pure-TS Protagonist Character Build Engine.
 *
 * Clean TypeScript port of YueJing's `StoryCharacterAttributes.swift` & `StoryCharacterBuild.swift`:
 * - 6-dimension attributes (30-point balanced baseline, 1..10 scores, presets, random roll, narrative anchors)
 * - 4 difficulty tiers & transparent point ledger (budget, attribute/trait/keepsake/realm/ticket costs, flaw returns, misfortune compensation)
 * - Single-roll blind box ("抽一次给一个") for traits & keepsakes with flaw ticket refund + misfortune bonus
 * - 6-axis bipolar personality compass, starting realm, opening companion
 * - Zero React/DOM/Capacitor/Three.js imports and zero arbitrary business caps
 */

import type { CastDossier } from './castDossier.js';

export type AttributeKey = 'grace' | 'martial' | 'wit' | 'eloquence' | 'resolve' | 'fortune';

export const ATTRIBUTE_KEYS: readonly AttributeKey[] = [
  'grace',
  'martial',
  'wit',
  'eloquence',
  'resolve',
  'fortune',
] as const;

export interface AttributeMeta {
  key: AttributeKey;
  title: string;
  detail: string;
  high: string;
  low: string;
}

export const ATTRIBUTE_META: Record<AttributeKey, AttributeMeta> = {
  grace: {
    key: 'grace',
    title: '风骨',
    detail: '容仪气度、初见印象与吸引力',
    high: '初次见面的人容易先注意到他的气度，陌生人愿意多听两句；但这不保证对方的立场。',
    low: '给人的第一印象平淡或不易亲近，旁人不会自动给予额外信任。',
  },
  martial: {
    key: 'martial',
    title: '身手',
    detail: '体魄敏捷、实战反应与抗击打',
    high: '遇到近身冲突时反应利落，能抢到先手或全身而退；仍受伤势、人数与地形限制。',
    low: '正面冲突吃亏明显，受伤和体力消耗应真实体现，不能写成轻松压制。',
  },
  wit: {
    key: 'wit',
    title: '心智',
    detail: '洞察细节、识破伪装与临危推演',
    high: '常能先一步发现细节矛盾和伪装，会在危机里快速推演；信息不足时同样会判断失误。',
    low: '容易漏掉细节或被表象带偏，需要旁人提醒或事后才发现破绽。',
  },
  eloquence: {
    key: 'eloquence',
    title: '口才',
    detail: '言辞交涉、套话试探与亲和说服',
    high: '擅长措辞、套话与安抚，谈判容易得到回应；谎言一旦与证据冲突仍会被识破。',
    low: '表达直白或笨拙，说服和试探不会自然成功，容易让场面僵住。',
  },
  resolve: {
    key: 'resolve',
    title: '意志',
    detail: '抗压韧性、抵御威压诱惑与逆境定力',
    high: '面对威压、诱惑与长期消耗时有定力，不会轻易改口；这也可能让他固执。',
    low: '遭遇施压或诱惑时容易动摇，需要外力支撑才能坚持立场。',
  },
  fortune: {
    key: 'fortune',
    title: '福缘',
    detail: '误打误撞遇贵人、逢凶化吉与关键机运',
    high: '偶尔会在关键时刻遇到可用的人或转机；运气只提供机会，不抹去代价。',
    low: '机缘稀薄，不宜让关键帮助或好运无故出现，成败多靠自身准备。',
  },
};

export function attributeTierLabel(score: number): string {
  if (score <= 2) return '短板';
  if (score <= 4) return '略弱';
  if (score === 5) return '寻常';
  if (score <= 7) return '擅长';
  return '卓绝';
}

export interface CharacterAttributes {
  enabled: boolean;
  scores: Record<AttributeKey, number>;
}

export const ATTRIBUTE_TOTAL_BUDGET = 30;
export const ATTRIBUTE_MIN_SCORE = 1;
export const ATTRIBUTE_MAX_SCORE = 10;

export function createAttributes(
  values: Partial<Record<AttributeKey, number>> | number = 5,
  enabled = true,
): CharacterAttributes {
  const scores = {} as Record<AttributeKey, number>;
  for (const key of ATTRIBUTE_KEYS) {
    const raw = typeof values === 'number' ? values : (values[key] ?? 5);
    scores[key] = Math.max(ATTRIBUTE_MIN_SCORE, Math.min(ATTRIBUTE_MAX_SCORE, Math.round(raw)));
  }
  return { enabled, scores };
}

export function createBalancedAttributes(enabled = true): CharacterAttributes {
  return createAttributes(5, enabled);
}

export interface AttributePreset {
  id: string;
  name: string;
  attributes: CharacterAttributes;
}

export const ATTRIBUTE_PRESETS: readonly AttributePreset[] = [
  { id: 'balanced', name: '均衡', attributes: createAttributes({ grace: 5, martial: 5, wit: 5, eloquence: 5, resolve: 5, fortune: 5 }) },
  { id: 'sword', name: '清冷剑骨', attributes: createAttributes({ grace: 7, martial: 8, wit: 5, eloquence: 2, resolve: 6, fortune: 2 }) },
  { id: 'strategist', name: '玲珑谋士', attributes: createAttributes({ grace: 4, martial: 2, wit: 9, eloquence: 8, resolve: 4, fortune: 3 }) },
  { id: 'iron', name: '孤勇铁骨', attributes: createAttributes({ grace: 3, martial: 8, wit: 4, eloquence: 2, resolve: 9, fortune: 4 }) },
  { id: 'wanderer', name: '红尘游侠', attributes: createAttributes({ grace: 5, martial: 7, wit: 4, eloquence: 5, resolve: 3, fortune: 6 }) },
];

export function totalAllocatedAttributes(attrs: CharacterAttributes): number {
  return ATTRIBUTE_KEYS.reduce((sum, key) => sum + (attrs.scores[key] ?? 5), 0);
}

export function rollRandomAttributes(
  totalBudget = ATTRIBUTE_TOTAL_BUDGET,
  rng: () => number = Math.random,
): CharacterAttributes {
  const minTotal = ATTRIBUTE_KEYS.length * ATTRIBUTE_MIN_SCORE;
  const maxTotal = ATTRIBUTE_KEYS.length * ATTRIBUTE_MAX_SCORE;
  const clamped = Math.max(minTotal, Math.min(maxTotal, Math.round(totalBudget)));
  const values = ATTRIBUTE_KEYS.map(() => ATTRIBUTE_MIN_SCORE);
  let remaining = clamped - minTotal;
  while (remaining > 0) {
    const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * values.length);
    if (values[idx] < ATTRIBUTE_MAX_SCORE) {
      values[idx] += 1;
      remaining -= 1;
    }
  }
  const scores = {} as Record<AttributeKey, number>;
  ATTRIBUTE_KEYS.forEach((key, idx) => {
    scores[key] = values[idx];
  });
  return { enabled: true, scores };
}

export function adjustAttribute(
  attrs: CharacterAttributes,
  key: AttributeKey,
  delta: number,
  budgetRemaining: number | null,
): CharacterAttributes {
  const current = attrs.scores[key] ?? 5;
  const next = current + delta;
  if (next < ATTRIBUTE_MIN_SCORE || next > ATTRIBUTE_MAX_SCORE) return attrs;
  if (delta > 0 && budgetRemaining !== null && delta > budgetRemaining) return attrs;
  return {
    ...attrs,
    scores: {
      ...attrs.scores,
      [key]: next,
    },
  };
}

export function formatAttributeSummaryLine(attrs: CharacterAttributes): string {
  return ATTRIBUTE_KEYS.map((key) => `${ATTRIBUTE_META[key].title}${attrs.scores[key]}`).join('、');
}

export function formatAttributeNarrativeAnchors(attrs: CharacterAttributes): string[] {
  if (!attrs.enabled) return [];
  if (ATTRIBUTE_KEYS.every((key) => attrs.scores[key] === 5)) {
    return ['全项 5/10·寻常：按普通人水准随剧情常理发展，不加额外光环也不无故短板。'];
  }
  const lines: string[] = [];
  let hasAverage = false;
  for (const key of ATTRIBUTE_KEYS) {
    const score = attrs.scores[key];
    const meta = ATTRIBUTE_META[key];
    const tier = attributeTierLabel(score);
    if (score <= 2) {
      lines.push(`${meta.title} ${score}/10·${tier}（吃亏明显）：${meta.low}`);
    } else if (score <= 4) {
      lines.push(`${meta.title} ${score}/10·${tier}：日常勉强应付，遇行家或高压易露怯吃力。`);
    } else if (score === 5) {
      hasAverage = true;
    } else if (score <= 7) {
      lines.push(`${meta.title} ${score}/10·${tier}：高于常人，细节更稳但非碾压。`);
    } else {
      const note = score >= 9 ? '（尤甚）' : '';
      lines.push(`${meta.title} ${score}/10·${tier}${note}：${meta.high}`);
    }
  }
  if (hasAverage) {
    lines.push('其余寻常项（5/10）：按普通人水准随剧情常理发展。');
  }
  let strong: AttributeKey = ATTRIBUTE_KEYS[0];
  let weak: AttributeKey = ATTRIBUTE_KEYS[0];
  for (const key of ATTRIBUTE_KEYS) {
    if (attrs.scores[key] > attrs.scores[strong]) strong = key;
    if (attrs.scores[key] < attrs.scores[weak]) weak = key;
  }
  if (attrs.scores[strong] > attrs.scores[weak]) {
    lines.push(
      `相对倾向：相比「${ATTRIBUTE_META[weak].title}」，更习惯倚重「${ATTRIBUTE_META[strong].title}」破局，遇前者考验时易谨慎避让或吃亏。`,
    );
  }
  return lines;
}

// --- Difficulty & Tiers ---

export type CharacterDifficulty = 'hard' | 'normal' | 'breeze' | 'unlimited';

export interface DifficultyMeta {
  id: CharacterDifficulty;
  title: string;
  subtitle: string;
  pointBudget: number | null;
}

export const DIFFICULTY_ORDER: readonly CharacterDifficulty[] = [
  'hard',
  'normal',
  'breeze',
  'unlimited',
] as const;

export const DIFFICULTY_META: Record<CharacterDifficulty, DifficultyMeta> = {
  hard: { id: 'hard', title: '困难', subtitle: '24点 · 步步为营', pointBudget: 24 },
  normal: { id: 'normal', title: '普通', subtitle: '36点 · 有舍有得', pointBudget: 36 },
  breeze: { id: 'breeze', title: '小爽', subtitle: '52点 · 顺风开局', pointBudget: 52 },
  unlimited: { id: 'unlimited', title: '超爽', subtitle: '∞点 · 自由畅玩', pointBudget: null },
};

export function defaultAttributesForDifficulty(difficulty: CharacterDifficulty): CharacterAttributes {
  switch (difficulty) {
    case 'hard':
      return createAttributes(3);
    case 'breeze':
      return createAttributes({ grace: 6, martial: 6, wit: 6, eloquence: 5, resolve: 5, fortune: 5 });
    case 'normal':
    case 'unlimited':
    default:
      return createBalancedAttributes();
  }
}

export type TraitTier = 'flaw' | 'common' | 'fine' | 'rare' | 'legendary';

export const TRAIT_TIER_META: Record<TraitTier, { title: string; order: number }> = {
  legendary: { title: '绝品', order: 0 },
  rare: { title: '珍品', order: 1 },
  fine: { title: '良品', order: 2 },
  common: { title: '凡品', order: 3 },
  flaw: { title: '负向短板', order: 4 },
};

export interface CharacterTrait {
  id: string;
  name: string;
  tier: TraitTier;
  /** Negative for `flaw` (points returned), positive for beneficial traits. */
  cost: number;
  category: string;
  summary: string;
  promptRule: string;
}

export function traitBonusPoints(trait: CharacterTrait): number {
  return trait.tier === 'flaw' ? Math.max(0, -trait.cost) : 0;
}

export function traitSpentPoints(trait: CharacterTrait): number {
  return trait.tier === 'flaw' ? 0 : Math.max(0, trait.cost);
}

export type KeepsakeTier = 'common' | 'treasured' | 'relic';

export const KEEPSAKE_TIER_META: Record<KeepsakeTier, { title: string; order: number }> = {
  relic: { title: '异宝', order: 0 },
  treasured: { title: '秘宝', order: 1 },
  common: { title: '凡物', order: 2 },
};

export interface CharacterKeepsake {
  id: string;
  name: string;
  tier: KeepsakeTier;
  cost: number;
  description: string;
  promptRule: string;
}

export interface CharacterRealmOption {
  id: string;
  name: string;
  cost: number;
  summary: string;
  promptRule: string;
}

// --- Point Ledger & Blind Box Engine ---

export const BUILD_ROLL_COST = 3;
export const MAX_NEGATIVE_TRAITS = 2;

export interface CharacterBuildLedger {
  difficulty: CharacterDifficulty;
  baseBudget: number | null;
  realmSpent: number;
  attributeSpent: number;
  pickedTraitSpent: number;
  pickedKeepsakeSpent: number;
  rollTicketsSpent: number;
  negativeBonus: number;
  misfortuneCompensation: number;
  remainingPoints: number | null;
}

export interface BuildLedgerInput {
  difficulty: CharacterDifficulty;
  attributes: CharacterAttributes;
  pickedTraits: readonly CharacterTrait[];
  rolledTraits?: readonly CharacterTrait[];
  pickedKeepsakes: readonly CharacterKeepsake[];
  rolledKeepsakes?: readonly CharacterKeepsake[];
  rollTicketsSpent?: number;
  misfortuneCompensation?: number;
  realmSpent?: number;
}

export function computeBuildLedger(input: BuildLedgerInput): CharacterBuildLedger {
  const rolledTraits = input.rolledTraits ?? [];
  const baseBudget = DIFFICULTY_META[input.difficulty].pointBudget;
  const attributeSpent = input.attributes.enabled ? totalAllocatedAttributes(input.attributes) : 0;
  const pickedTraitSpent = input.pickedTraits.reduce((sum, t) => sum + traitSpentPoints(t), 0);
  const pickedKeepsakeSpent = input.pickedKeepsakes.reduce((sum, k) => sum + Math.max(0, k.cost), 0);
  const negativeBonus = [...input.pickedTraits, ...rolledTraits].reduce(
    (sum, t) => sum + traitBonusPoints(t),
    0,
  );
  const rollTicketsSpent =
    input.difficulty === 'unlimited' ? 0 : Math.max(0, input.rollTicketsSpent ?? 0);
  const misfortuneCompensation =
    input.difficulty === 'unlimited' ? 0 : Math.max(0, input.misfortuneCompensation ?? 0);
  const realmSpent = Math.max(0, input.realmSpent ?? 0);

  const remainingPoints =
    baseBudget === null
      ? null
      : baseBudget +
        negativeBonus +
        misfortuneCompensation -
        attributeSpent -
        pickedTraitSpent -
        pickedKeepsakeSpent -
        rollTicketsSpent -
        realmSpent;

  return {
    difficulty: input.difficulty,
    baseBudget,
    realmSpent,
    attributeSpent,
    pickedTraitSpent,
    pickedKeepsakeSpent,
    rollTicketsSpent,
    negativeBonus,
    misfortuneCompensation,
    remainingPoints,
  };
}

export function canAddTrait(
  trait: CharacterTrait,
  currentPicked: readonly CharacterTrait[],
  currentRolled: readonly CharacterTrait[],
  ledger: CharacterBuildLedger,
): boolean {
  const all = [...currentPicked, ...currentRolled];
  if (all.some((item) => item.id === trait.id)) return false;
  if (trait.tier === 'flaw') {
    return all.filter((item) => item.tier === 'flaw').length < MAX_NEGATIVE_TRAITS;
  }
  return ledger.remainingPoints === null || ledger.remainingPoints >= traitSpentPoints(trait);
}

export function canRemovePickedTrait(
  trait: CharacterTrait,
  ledger: CharacterBuildLedger,
): boolean {
  if (trait.tier !== 'flaw') return true;
  return ledger.remainingPoints === null || ledger.remainingPoints >= traitBonusPoints(trait);
}

export function canAddPickedKeepsake(
  item: CharacterKeepsake,
  currentPicked: readonly CharacterKeepsake[],
  currentRolled: readonly CharacterKeepsake[],
  ledger: CharacterBuildLedger,
): boolean {
  if ([...currentPicked, ...currentRolled].some((k) => k.id === item.id)) return false;
  return ledger.remainingPoints === null || ledger.remainingPoints >= Math.max(0, item.cost);
}

export interface TraitRollOffer {
  candidate: CharacterTrait;
  chargedTickets: number;
}

export interface KeepsakeRollOffer {
  candidate: CharacterKeepsake;
  chargedTickets: number;
}

function drawWeighted<T, Tier extends string>(
  groups: Partial<Record<Tier, T[]>>,
  weights: readonly (readonly [Tier, number])[],
  rng: () => number,
): T | null {
  const available = weights.filter(([tier]) => (groups[tier]?.length ?? 0) > 0);
  const total = available.reduce((sum, [, w]) => sum + w, 0);
  if (total <= 0) return null;
  let ticket = Math.floor(Math.max(0, Math.min(0.999999, rng())) * total);
  for (const [tier, weight] of available) {
    if (ticket < weight) {
      const pool = groups[tier]!;
      const pickIdx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * pool.length);
      return pool[pickIdx] ?? null;
    }
    ticket -= weight;
  }
  return null;
}

/**
 * Single-roll blind box for traits ("抽一次给一个"):
 * - Costs 3 points (0 in unlimited mode)
 * - 15% chance of drawing a flaw when negativeCount < 2; otherwise weighted 58/28/11/3 across common/fine/rare/legendary
 */
export function rollSingleTrait(options: {
  excludingIds: ReadonlySet<string>;
  negativeCount: number;
  ledger: CharacterBuildLedger;
  catalog: readonly CharacterTrait[];
  rng?: () => number;
}): TraitRollOffer | null {
  const rng = options.rng ?? Math.random;
  const charge = options.ledger.difficulty === 'unlimited' ? 0 : BUILD_ROLL_COST;
  if (options.ledger.remainingPoints !== null && options.ledger.remainingPoints < charge) {
    return null;
  }
  const groups: Partial<Record<TraitTier, CharacterTrait[]>> = {};
  for (const trait of options.catalog) {
    if (options.excludingIds.has(trait.id)) continue;
    (groups[trait.tier] ??= []).push(trait);
  }
  const tierCount = Object.keys(groups).length;
  if (tierCount === 0) return null;

  let candidate: CharacterTrait | null = null;
  const flaws = groups.flaw;
  if (
    options.negativeCount < MAX_NEGATIVE_TRAITS &&
    flaws &&
    flaws.length > 0 &&
    (tierCount === 1 || Math.floor(Math.max(0, Math.min(0.999999, rng())) * 100) < 15)
  ) {
    const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * flaws.length);
    candidate = flaws[idx] ?? null;
  } else {
    candidate = drawWeighted(
      groups,
      [
        ['common', 58],
        ['fine', 28],
        ['rare', 11],
        ['legendary', 3],
      ],
      rng,
    );
  }
  if (!candidate) return null;
  return { candidate, chargedTickets: charge };
}

export function acceptRolledTrait(options: {
  trait: CharacterTrait;
  difficulty: CharacterDifficulty;
  negativeCount: number;
  chargedTickets: number;
}): { accepted: boolean; ticketRefund: number; misfortuneBonus: number } {
  if (options.trait.tier === 'flaw') {
    if (options.negativeCount >= MAX_NEGATIVE_TRAITS) {
      return { accepted: false, ticketRefund: 0, misfortuneBonus: 0 };
    }
    const ticketRefund = options.difficulty === 'unlimited' ? 0 : options.chargedTickets;
    const misfortuneBonus = options.difficulty === 'unlimited' ? 0 : 1;
    return { accepted: true, ticketRefund, misfortuneBonus };
  }
  return { accepted: true, ticketRefund: 0, misfortuneBonus: 0 };
}

/**
 * Single-roll blind box for keepsakes ("抽一次给一个"):
 * - Costs 3 points (0 in unlimited mode)
 * - Weighted 62/30/8 across common/treasured/relic
 */
export function rollSingleKeepsake(options: {
  excludingIds: ReadonlySet<string>;
  pool: readonly CharacterKeepsake[];
  ledger: CharacterBuildLedger;
  rng?: () => number;
}): KeepsakeRollOffer | null {
  const rng = options.rng ?? Math.random;
  const charge = options.ledger.difficulty === 'unlimited' ? 0 : BUILD_ROLL_COST;
  if (options.ledger.remainingPoints !== null && options.ledger.remainingPoints < charge) {
    return null;
  }
  const groups: Partial<Record<KeepsakeTier, CharacterKeepsake[]>> = {};
  for (const item of options.pool) {
    if (options.excludingIds.has(item.id)) continue;
    (groups[item.tier] ??= []).push(item);
  }
  const candidate = drawWeighted(
    groups,
    [
      ['common', 62],
      ['treasured', 30],
      ['relic', 8],
    ],
    rng,
  );
  if (!candidate) return null;
  return { candidate, chargedTickets: charge };
}

// --- 6-Axis Bipolar Personality Compass ---

export type PersonalityAxisKey =
  | 'speechTone'
  | 'socialBias'
  | 'romanceStance'
  | 'conflictMethod'
  | 'emotionalMask'
  | 'ambitionPace';

export const PERSONALITY_AXES: readonly {
  key: PersonalityAxisKey;
  leftLabel: string;
  rightLabel: string;
}[] = [
  { key: 'speechTone', leftLabel: '端方雅正', rightLabel: '嘴欠逗趣' },
  { key: 'socialBias', leftLabel: '一视同仁', rightLabel: '偏心双标' },
  { key: 'romanceStance', leftLabel: '清心寡欲', rightLabel: '风流多情' },
  { key: 'conflictMethod', leftLabel: '圆融周旋', rightLabel: '暴烈干脆' },
  { key: 'emotionalMask', leftLabel: '深藏不露', rightLabel: '率性张扬' },
  { key: 'ambitionPace', leftLabel: '懒散乐子', rightLabel: '步步算计' },
] as const;

export interface PersonalityAxisSetting {
  enabled: boolean;
  /**
   * Continuous -100..+100 (or legacy -2..2):
   * negative leans leftLabel, positive leans rightLabel, 0 is balanced.
   */
  value: number;
}

export interface PersonalityCompass {
  /**
   * 'percent' means all axis values are continuous integers in [-100, 100].
   * Undefined or 'legacy5' indicates legacy 5-stop detent templates (-2..2).
   */
  scale?: 'legacy5' | 'percent';
  axes: Record<PersonalityAxisKey, PersonalityAxisSetting>;
  biasTargetNote: string;
  signatureCatchphrase: string;
}

export function createDefaultPersonalityCompass(): PersonalityCompass {
  const axes = {} as Record<PersonalityAxisKey, PersonalityAxisSetting>;
  for (const axis of PERSONALITY_AXES) {
    axes[axis.key] = { enabled: true, value: 0 };
  }
  return {
    scale: 'percent',
    axes,
    biasTargetNote: '',
    signatureCatchphrase: '',
  };
}

/**
 * Upgrades a legacy (-2..2) or untagged compass safely onto the continuous [-100, 100] percent scale.
 * Compasses already marked `scale: 'percent'` are NEVER remapped when values pass through -2..2.
 */
export function upgradeLegacyCompassToPercent(compass: PersonalityCompass): PersonalityCompass {
  const allLegacyRange = PERSONALITY_AXES.every((axis) => {
    const val = compass.axes[axis.key]?.value ?? 0;
    return Number.isFinite(val) && Math.abs(val) <= 2;
  });
  const shouldConvertLegacy = compass.scale !== 'percent' && allLegacyRange;
  const axes = {} as Record<PersonalityAxisKey, PersonalityAxisSetting>;
  for (const axis of PERSONALITY_AXES) {
    const prev = compass.axes[axis.key] ?? { enabled: true, value: 0 };
    const nextVal = shouldConvertLegacy
      ? normalizeCompassToSliderScore(prev.value, 'legacy5')
      : normalizeCompassToSliderScore(prev.value, 'percent');
    axes[axis.key] = {
      enabled: prev.enabled,
      value: nextVal,
    };
  }
  return {
    scale: 'percent',
    axes,
    biasTargetNote: compass.biasTargetNote,
    signatureCatchphrase: compass.signatureCatchphrase,
  };
}

/**
 * Normalizes compass values onto the unified -100..100 integer scale.
 * When `scale === 'percent'`, values in -2..2 stay literally -2..2 (never teleported to ±45/±85).
 */
export function normalizeCompassToSliderScore(
  raw: number,
  scale?: 'legacy5' | 'percent',
): number {
  if (!Number.isFinite(raw) || raw === 0) return 0;
  if (scale === 'percent') {
    return Math.max(-100, Math.min(100, Math.round(raw)));
  }
  if (Math.abs(raw) <= 2) {
    const rounded = Math.round(raw);
    if (rounded === -2) return -85;
    if (rounded === -1) return -45;
    if (rounded === 1) return 45;
    if (rounded === 2) return 85;
    return 0;
  }
  return Math.max(-100, Math.min(100, Math.round(raw)));
}

/** Normalized polarity ratio in [-1, 1] for visual ink-field drift. */
export function compassAxisBiasRatio(
  raw: number,
  scale?: 'legacy5' | 'percent',
): number {
  return normalizeCompassToSliderScore(raw, scale) / 100;
}

export function formatCompassAnchorLines(compass: PersonalityCompass): string[] {
  const lines: string[] = [];
  const isLegacyScale =
    compass.scale !== 'percent' &&
    PERSONALITY_AXES.every((axis) => {
      const setting = compass.axes[axis.key];
      return !setting?.enabled || (Number.isFinite(setting.value) && Math.abs(setting.value) <= 2);
    });
  for (const axis of PERSONALITY_AXES) {
    const setting = compass.axes[axis.key];
    if (!setting?.enabled) continue;
    const raw = setting.value;
    if (!Number.isFinite(raw) || raw === 0) continue;
    if (isLegacyScale) {
      switch (Math.round(raw)) {
        case -2:
          lines.push(`${axis.leftLabel}（极强）`);
          break;
        case -1:
          lines.push(`${axis.leftLabel}（偏重）`);
          break;
        case 1:
          lines.push(`${axis.rightLabel}（偏重）`);
          break;
        case 2:
          lines.push(`${axis.rightLabel}（极强）`);
          break;
        default:
          break;
      }
      continue;
    }
    const clamped = Math.max(-100, Math.min(100, Math.round(raw)));
    const abs = Math.abs(clamped);
    if (abs < 10) continue;
    const label = clamped < 0 ? axis.leftLabel : axis.rightLabel;
    if (abs < 30) {
      lines.push(`${label}（微倾 · ${abs}）`);
    } else if (abs < 68) {
      lines.push(`${label}（偏重 · ${abs}）`);
    } else {
      lines.push(`${label}（极强 · ${abs}）`);
    }
  }
  const bias = compass.biasTargetNote.trim();
  if (bias) lines.push(`偏心与雷区补充：${bias}`);
  const phrase = compass.signatureCatchphrase.trim();
  if (phrase) lines.push(`灵魂口癖/短句：${phrase}`);
  return lines;
}

// --- Opening Companion ---

export interface OpeningCompanion {
  enabled: boolean;
  name: string;
  gender: string;
  age: string;
  race: string;
  appearance: string;
  personality: string;
  relationshipToPlayer: string;
  roleTag: string;
}

export function createDefaultOpeningCompanion(): OpeningCompanion {
  return {
    enabled: false,
    name: '',
    gender: '',
    age: '',
    race: '',
    appearance: '',
    personality: '',
    relationshipToPlayer: '',
    roleTag: '同行搭子',
  };
}

// --- Protagonist Build Profile ---

export type StoryRoleKind = 'canon' | 'original';

export interface ProtagonistBuildProfile {
  roleKind: StoryRoleKind;
  name: string;
  gender: string;
  age: string;
  appearanceNote: string;
  initialRelationship: string;
  worldGenre: string;
  race: string;
  origin: string;
  identity: string;
  personalityNote: string;
  background: string;
  entryHook: string;
  difficulty: CharacterDifficulty;
  attributes: CharacterAttributes;
  realm: CharacterRealmOption | null;
  pickedTraits: CharacterTrait[];
  rolledTraits: CharacterTrait[];
  pickedKeepsakes: CharacterKeepsake[];
  rolledKeepsakes: CharacterKeepsake[];
  rollTicketsSpent: number;
  misfortuneCompensation: number;
  personalityCompass: PersonalityCompass;
  companion: OpeningCompanion | null;
  /** Stage 7B: Relative FilePort path in Directory.Data for protagonist collectible card portrait. */
  portraitFilePath?: string | null;
  /** Optional AI-polished concise character bio / visual details generated with Act 1 opening. */
  polishedDossier?: string;
  /** Optional raw/extra fields preserved for forward compatibility. */
  extra?: Record<string, unknown>;
}

export function allEquippedTraits(profile: ProtagonistBuildProfile): CharacterTrait[] {
  return [...profile.pickedTraits, ...profile.rolledTraits];
}

export function allEquippedKeepsakes(profile: ProtagonistBuildProfile): CharacterKeepsake[] {
  return [...profile.pickedKeepsakes, ...profile.rolledKeepsakes];
}

/**
 * Formats the protagonist profile into a crisp, universal-worldview narrative & rule block
 * for prompt assembly. Strictly omitted when `pureTavernMode` is enabled.
 */
export function formatProtagonistPromptBlock(
  profile: ProtagonistBuildProfile,
  options?: { hasLiveProgression?: boolean },
): string {
  const lines: string[] = [];
  const kindLabel = profile.roleKind === 'canon' ? '原著角色视角' : '原创穿书者';
  const basics = [
    profile.name.trim() ? `姓名：${profile.name.trim()}` : '',
    `来源：${kindLabel}`,
    profile.gender.trim() ? `性别：${profile.gender.trim()}` : '',
    profile.age.trim() ? `年龄：${profile.age.trim()}` : '',
    profile.race.trim() ? `种族/血脉：${profile.race.trim()}` : '',
    profile.origin.trim() ? `开局出身：${profile.origin.trim()}` : '',
  ].filter(Boolean);

  lines.push(`【主角人物档案】`);
  if (basics.length) lines.push(basics.join(' ｜ '));
  if (profile.appearanceNote.trim()) lines.push(`外貌初印象：${profile.appearanceNote.trim()}`);
  if (profile.initialRelationship.trim()) {
    lines.push(`与原著人物初见关系：${profile.initialRelationship.trim()}`);
  }
  if (profile.identity.trim()) lines.push(`身份定位：${profile.identity.trim()}`);
  if (profile.background.trim()) lines.push(`身世背景：${profile.background.trim()}`);
  if (profile.entryHook.trim()) lines.push(`入局契机：${profile.entryHook.trim()}`);
  if (profile.polishedDossier?.trim()) {
    lines.push(`人物小传润色：${profile.polishedDossier.trim()}`);
  }

  if (profile.realm && !options?.hasLiveProgression) {
    lines.push(
      `初始境界/位阶：${profile.realm.name}（${profile.realm.summary}；边界：${profile.realm.promptRule}）`,
    );
  }

  const compassLines = formatCompassAnchorLines(profile.personalityCompass);
  if (profile.personalityNote.trim()) compassLines.push(profile.personalityNote.trim());
  if (compassLines.length > 0) {
    lines.push(`性情罗盘：${compassLines.join('；')}`);
  }

  if (profile.attributes.enabled) {
    lines.push(`六维基线（${formatAttributeSummaryLine(profile.attributes)}）：`);
    for (const anchor of formatAttributeNarrativeAnchors(profile.attributes)) {
      lines.push(`- ${anchor}`);
    }
  }

  const traits = allEquippedTraits(profile);
  if (traits.length > 0) {
    lines.push('已装备特质（叙事必须忠实体现优势与短板）：');
    for (const trait of traits) {
      const rule = trait.promptRule.trim() || trait.summary.trim();
      lines.push(`- [${TRAIT_TIER_META[trait.tier].title}] ${trait.name}：${rule}`);
    }
  }

  const keepsakes = allEquippedKeepsakes(profile);
  if (keepsakes.length > 0) {
    lines.push('开局随身物/奇物（已持有，按其边界自然发挥作用）：');
    for (const item of keepsakes) {
      const rule = item.promptRule.trim() || item.description.trim();
      lines.push(`- [${KEEPSAKE_TIER_META[item.tier].title}] ${item.name}：${rule}`);
    }
  }

  if (profile.companion?.enabled && profile.companion.name.trim()) {
    const c = profile.companion;
    const desc = [
      c.name.trim(),
      c.roleTag.trim() || '同行搭子',
      c.gender.trim(),
      c.age.trim(),
      c.race.trim(),
      c.relationshipToPlayer.trim() ? `关系：${c.relationshipToPlayer.trim()}` : '',
      c.appearance.trim() ? `外貌：${c.appearance.trim()}` : '',
      c.personality.trim() ? `性格：${c.personality.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push(`开局同行伙伴：${desc}`);
  }

  return lines.join('\n');
}

/**
 * Concise numerical summary passed to Fate Dice causal guidance so rolls reflect
 * protagonist strengths, flaws, traits, and keepsakes directly.
 */
export function formatProtagonistFateContext(profile: ProtagonistBuildProfile): string {
  const parts: string[] = [];
  if (profile.attributes.enabled) {
    const highs = ATTRIBUTE_KEYS.filter((k) => profile.attributes.scores[k] >= 7).map(
      (k) => `${ATTRIBUTE_META[k].title}${profile.attributes.scores[k]}`,
    );
    const lows = ATTRIBUTE_KEYS.filter((k) => profile.attributes.scores[k] <= 3).map(
      (k) => `${ATTRIBUTE_META[k].title}${profile.attributes.scores[k]}`,
    );
    if (highs.length) parts.push(`属性强项：${highs.join('、')}`);
    if (lows.length) parts.push(`属性短板：${lows.join('、')}`);
    parts.push(`福缘基线：${profile.attributes.scores.fortune}/10`);
  }
  const traits = allEquippedTraits(profile);
  if (traits.length) {
    parts.push(
      `生效特质：${traits
        .map((t) => `${t.name}(${t.tier === 'flaw' ? '短板' : TRAIT_TIER_META[t.tier].title})`)
        .join('、')}`,
    );
  }
  const keepsakes = allEquippedKeepsakes(profile);
  if (keepsakes.length) {
    parts.push(`随身奇物：${keepsakes.map((k) => k.name).join('、')}`);
  }
  if (profile.realm) {
    parts.push(`初始位阶：${profile.realm.name}`);
  }
  return parts.join('；');
}

/**
 * Converts an enabled OpeningCompanion into an initial present CastDossier
 * so the companion immediately appears in the session's cast roster & 3D deck.
 */
export function buildOpeningCompanionDossier(
  companion: OpeningCompanion | null | undefined,
  now = Date.now(),
): CastDossier | null {
  if (!companion?.enabled || !companion.name.trim()) return null;
  const personalityParts = [
    companion.personality.trim(),
    companion.gender.trim() ? `性别：${companion.gender.trim()}` : '',
    companion.age.trim() ? `年龄：${companion.age.trim()}` : '',
    companion.race.trim() ? `种族：${companion.race.trim()}` : '',
  ].filter(Boolean);

  return {
    id: `cast_companion_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: companion.name.trim(),
    aliases: [],
    roleTag: companion.roleTag.trim() || '同行搭子',
    origin: 'player',
    lifeStatus: 'alive',
    presence: 'present',
    bio: personalityParts.join(' · ') || '由穿书建卡向导自动建档的开局同行伙伴。',
    personality: companion.personality.trim() || undefined,
    appearance: {
      hair: '',
      eyes: '',
      face: companion.appearance.trim(),
      build: '',
      outfit: '',
      props: '',
      locked: Boolean(companion.appearance.trim()),
    },
    portraitFilePath: null,
    knownFacts: ['自开局便与主角结伴同行。'],
    relationships: companion.relationshipToPlayer.trim()
      ? [
          {
            id: `rel_companion_${now}`,
            targetName: '主角',
            label: companion.relationshipToPlayer.trim(),
            note: '开局同行关系',
          },
        ]
      : [],
    updatedAt: now,
  };
}

/**
 * Local offline opening composer when the player wants an immediate opening preview
 * without invoking a remote model.
 */
export function composeOfflineOpeningProse(options: {
  bookTitle: string;
  chapterTitle: string;
  excerpt: string;
  profile: ProtagonistBuildProfile;
  worldSummary?: string;
}): string {
  const { bookTitle, chapterTitle, excerpt, profile, worldSummary } = options;
  const name = profile.name.trim() || '你';
  const roleDesc = [profile.race.trim(), profile.origin.trim(), profile.realm?.name]
    .filter(Boolean)
    .join(' · ');
  const traits = allEquippedTraits(profile);
  const keepsakes = allEquippedKeepsakes(profile);
  const lines: string[] = [];

  lines.push(`【入卷序幕 · 《${bookTitle}》 · ${chapterTitle || '开篇'}】`);
  if (worldSummary?.trim()) {
    lines.push(worldSummary.trim());
  }
  const cleanExcerpt = excerpt.replace(/\s+/g, ' ').trim();
  if (cleanExcerpt) {
    lines.push(`原著此际：${cleanExcerpt.length > 220 ? `${cleanExcerpt.slice(0, 220)}…` : cleanExcerpt}`);
  }
  const intro = roleDesc
    ? `此刻，你以「${name}」（${roleDesc}）的身份落足于此。`
    : `此刻，你以「${name}」的身份落足于此。`;
  const detailParts: string[] = [intro];
  if (profile.appearanceNote.trim()) {
    detailParts.push(`周身气象：${profile.appearanceNote.trim()}。`);
  }
  if (keepsakes.length > 0) {
    detailParts.push(`随身携着${keepsakes.map((k) => `「${k.name}」`).join('、')}，触手微凉。`);
  }
  if (traits.length > 0) {
    detailParts.push(`身上最鲜明的印记莫过于${traits.slice(0, 3).map((t) => `「${t.name}」`).join('、')}。`);
  }
  if (profile.companion?.enabled && profile.companion.name.trim()) {
    detailParts.push(
      `身侧站着与你同行的「${profile.companion.name.trim()}」${
        profile.companion.relationshipToPlayer.trim()
          ? `（${profile.companion.relationshipToPlayer.trim()}）`
          : ''
      }，正等着你先开口。`,
    );
  }
  lines.push(detailParts.join(''));
  lines.push('风声未歇，眼前这一幕正等你落笔改写。');
  return lines.join('\n\n');
}

/**
 * Parses an AI opening response that may optionally lead with `<dossier>...</dossier>`
 * (and/or inline `<think>...</think>` reasoning blocks) into clean visible Act 1 prose
 * and a concise polished protagonist dossier.
 */
export function parseOpeningWithDossier(raw: string): {
  opening: string;
  polishedDossier: string | null;
} {
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
  const match = withoutThink.match(/<dossier>([\s\S]*?)<\/dossier>/i);
  if (match) {
    const polished = match[1].trim();
    const opening = withoutThink.replace(match[0], '').trim();
    return {
      opening,
      polishedDossier: polished.length > 0 ? polished : null,
    };
  }
  return {
    opening: withoutThink.replace(/<dossier>[\s\S]*$/i, '').trim(),
    polishedDossier: null,
  };
}

/**
 * Builds system/user messages for streaming an immersive custom opening inside Step 4.
 */
export function buildOpeningGenerationMessages(options: {
  bookTitle: string;
  chapterTitle: string;
  excerpt: string;
  profile: ProtagonistBuildProfile;
  worldSummary?: string;
  /** Optional style hint extracted from active global Tavern preset when user opts in. */
  styleReference?: string;
  /** When true, invites the model to emit an optional `<dossier>...</dossier>` bio polish first. */
  includeDossier?: boolean;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const { bookTitle, chapterTitle, excerpt, profile, worldSummary, styleReference, includeDossier } =
    options;
  const rules = [
    '你是一位顶尖交互式小说开场导演，负责为玩家撰写贴合原著文风与角色设定的沉浸式第一幕开场白。',
    '要求：',
    '1. 严格不剧透后续反转与结局，仅依托当前切入章氛围与已给原著片段自然展开。',
    '2. 忠实融入主角身份、外貌初印象、性情罗盘、初始位阶、随身物与开局同行伙伴，绝不凭空拔高实力或出现“系统面板/点数/骰子”等出戏字眼。',
    '3. 用第二人称或贴合网文沉浸叙事，以细腻的环境感官细节切入，并在结尾留下一个清晰的当下情境与互动切口，等待玩家接戏。',
  ];
  if (includeDossier) {
    rules.push(
      '4. 可选：在正文最前面先输出一段简短的人物小传与造型细节润色（2–4句，贴合当前世界观，不擅改玩家已填设定），用 <dossier>...</dossier> 标签包裹，紧接着空一行输出第一幕正文。',
      '5. 除可选的 <dossier> 标签外，直接输出正文，不要输出任何解释或标题外废话。',
    );
  } else {
    rules.push('4. 直接输出正文，不要输出任何解释或标题外废话。');
  }
  const system = rules.join('\n');

  const user = [
    `原著：《${bookTitle}》 · ${chapterTitle || '开篇'}`,
    worldSummary?.trim() ? `世界概览：${worldSummary.trim()}` : '',
    styleReference?.trim()
      ? `参考文风与叙事偏好（来自当前全局预设，请融入笔触但不要照搬元指令）：\n${styleReference.trim().slice(0, 1200)}`
      : '',
    excerpt.trim() ? `切入点原文片段：\n${excerpt.trim().slice(0, 2600)}` : '',
    formatProtagonistPromptBlock(profile),
    '请直接开始撰写第一幕沉浸开场白：',
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
