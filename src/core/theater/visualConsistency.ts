/**
 * Anti-Face-Swap Layered Visual Consistency & World Visual Anchor Engine (Stage 7C).
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero arbitrary caps).
 * Ported cleanly from YueJing's `StoryCharacterVisualSheet.swift`:
 * 1. World Visual Anchor (`WorldVisualProfile`): universal by default (`general`),
 *    optional genre aesthetic anchors + custom world visual tokens.
 * 2. Adaptive Layered Character Visual Sheet (`CharacterVisualSheet`):
 *    - Core recognizable identity (`appearanceTokens`: face/hair/eyes/marks) is always locked.
 *    - Standing outfit (`outfitTokens`) yields automatically when the scene prompt describes
 *      a plot costume change, disguise, or battle damage (`allowSceneOutfitOverride`).
 *    - Signature weapon/props (`weaponAndPropsTokens`) respects `weaponCarryMode`:
 *      `contextual` (yields in unarmed casual scenes or when holding another weapon),
 *      `always` (permanent talisman/pendant/gear), or `manualOnly` (only when mentioned).
 * 3. Deterministic anti-face-swap fingerprint for tracking identity/style stability.
 */

import type { CastDossier } from './castDossier.js';
import type { ProtagonistBuildProfile } from './characterBuild.js';
import type { ImagePromptLanguage, ImageStylePreset } from './imageStylePresets.js';

export type WorldVisualGenre =
  | 'general'
  | 'xianxia'
  | 'wuxia'
  | 'mystery'
  | 'urban'
  | 'fantasy'
  | 'scifi'
  | 'historical';

export interface WorldVisualGenreMeta {
  id: WorldVisualGenre;
  label: string;
  zhTokens: string;
  enTokens: string;
  writingGuidance: string;
}

export const WORLD_VISUAL_GENRES: Record<WorldVisualGenre, WorldVisualGenreMeta> = {
  general: {
    id: 'general',
    label: '通用（随原著）',
    zhTokens: '',
    enTokens: '',
    writingGuidance: '',
  },
  xianxia: {
    id: 'xianxia',
    label: '东方仙侠',
    zhTokens: '东方古典仙侠世界观，云海青峰、飞檐道观、素雅交领汉服与玉器符器质感',
    enTokens: 'Eastern xianxia aesthetic, misty mountain peaks, classical timber pavilions, traditional flowing hanfu robes and jade ornaments',
    writingGuidance: '场景建筑、器物与服饰遵循东方古典仙侠审美，避免混入西式盔甲或现代工业元素。',
  },
  wuxia: {
    id: 'wuxia',
    label: '古风江湖',
    zhTokens: '传统中式武侠江湖气韵，青砖驿道、茶肆竹林、朴素布衣侠装与冷兵器质感',
    enTokens: 'Chinese wuxia atmosphere, weathered stone inns, bamboo groves, natural linen martial robes and traditional forged steel blades',
    writingGuidance: '坚持写实武侠质地与传统中式服化，克制过度夸张的发光特效。',
  },
  mystery: {
    id: 'mystery',
    label: '悬疑诡谲',
    zhTokens: '克制压抑的暗调悬疑氛围，潮湿雾气、低饱和冷暖对比、真实生活化现代或民国街景与室内幽光',
    enTokens: 'restrained atmospheric noir mystery, damp fog, low-saturation chiaroscuro, realistic lived-in streets and tense dim interior lighting',
    writingGuidance: '优先用自然暗影、雾气与现实空间营造紧张感，避免鲜艳卡通光效破坏悬疑氛围。',
  },
  urban: {
    id: 'urban',
    label: '现代都市',
    zhTokens: '当代真实都市质感，现代建筑街区、生活化日常穿搭与自然街灯室内光影',
    enTokens: 'contemporary urban realism, modern city streets and interiors, natural everyday clothing and authentic ambient street lighting',
    writingGuidance: '保持现代服饰、交通与生活细节真实自然，不擅自加入古装或魔幻元素。',
  },
  fantasy: {
    id: 'fantasy',
    label: '西幻史诗',
    zhTokens: '古典西方奇幻世界观，石砌穹顶城堡、林间遗迹、精工毛呢与皮甲纹饰',
    enTokens: 'classic high-fantasy aesthetic, stone vaulted citadels, ancient woodland ruins, tailored wool cloaks and weathered leathercraft',
    writingGuidance: '服饰与建筑保持欧洲古典奇幻工艺质感，比例克制耐看。',
  },
  scifi: {
    id: 'scifi',
    label: '星际科幻',
    zhTokens: '硬核科幻工业美术，精密金属舱壁、全息冷光面板、利落机能宇航服与深空星光',
    enTokens: 'grounded sci-fi concept art, brushed alloy bulkheads, crisp holographic telemetry, tailored technical suits and deep-space illumination',
    writingGuidance: '突出工业设计细节、光影反射与宇航/机能材质，避免陈旧奇幻装饰。',
  },
  historical: {
    id: 'historical',
    label: '古典历史',
    zhTokens: '考究古典历史剧质感，传统木构庭院、素雅丝绸麻布衣冠、自然烛火与天光',
    enTokens: 'period historical drama authenticity, traditional timber courtyards, historically grounded silk and linen attire, natural candlelight and daylight',
    writingGuidance: '严格贴合对应朝代或历史时期的建筑器物与衣冠形制。',
  },
};

export interface WorldVisualProfile {
  enabled: boolean;
  genreOverride: WorldVisualGenre | null;
  customWorldTokens: string;
}

export const DEFAULT_WORLD_VISUAL_PROFILE: WorldVisualProfile = {
  enabled: true,
  genreOverride: null,
  customWorldTokens: '',
};

export type WeaponCarryMode = 'contextual' | 'always' | 'manualOnly';

export const WEAPON_CARRY_MODE_META: Record<
  WeaponCarryMode,
  { label: string; hint: string }
> = {
  contextual: {
    label: '随剧情场景（推荐）',
    hint: '战斗或常规场景自动带入武器；饮茶/就寝/换持他器时自动让步，绝不强行亮剑',
  },
  always: {
    label: '始终携带',
    hint: '适合贴身玉佩、护符、眼镜、义肢等不离身配饰与器物',
  },
  manualOnly: {
    label: '仅画面明提时',
    hint: '仅当本镜头原文明确提及该器物时才补充其外观细节',
  },
};

export interface CharacterVisualSheet {
  id: string;
  name: string;
  aliases: string[];
  isProtagonist: boolean;
  /** Core recognizable facial/hair/eye/mark identity. Always kept consistent across scenes. */
  appearanceTokens: string;
  /** Standing outfit. Yields automatically when scene prompt describes costume change/damage. */
  outfitTokens: string;
  /** Signature weapon / artifact / props. Controlled by `weaponCarryMode`. */
  weaponAndPropsTokens: string;
  allowSceneOutfitOverride: boolean;
  weaponCarryMode: WeaponCarryMode;
  locked: boolean;
  referencePortraitPath?: string | null;
  lastChangeNote?: string;
  updatedAt: number;
}

export interface VisualConsistencyResult {
  prompt: string;
  appliedNames: string[];
  /** Characters whose outfit or weapon dynamically yielded to scene cues. */
  sceneAdaptedNames: string[];
  fingerprints: Record<string, string>;
}

const GENRE_SCORING_RULES: ReadonlyArray<{
  genre: Exclude<WorldVisualGenre, 'general'>;
  keywords: readonly string[];
}> = [
  {
    genre: 'scifi',
    keywords: ['星舰', '机甲', '赛博', '量子', '太空', '轨道', '星际', '光年', '空间站', '舰桥'],
  },
  {
    genre: 'mystery',
    keywords: ['诡异', '灵异', '旧日', '克苏鲁', '复苏', '雾港', '悬疑', '凶案', '调查员', '厉鬼', '诡域'],
  },
  {
    genre: 'xianxia',
    keywords: ['修仙', '灵气', '金丹', '筑基', '元婴', '仙宗', '剑修', '飞升', '道友', '法宝', '丹田', '炼气'],
  },
  {
    genre: 'wuxia',
    keywords: ['江湖', '武林', '客栈', '剑客', '镖局', '大侠', '刀光', '内力', '掌门', '轻功'],
  },
  {
    genre: 'historical',
    keywords: ['朝堂', '皇宫', '王爷', '尚书', '陛下', '太后', '殿下', '大明', '大唐', '大宋', '丞相'],
  },
  {
    genre: 'fantasy',
    keywords: ['魔法', '魔导', '精灵', '公爵', '圣殿', '骑士', '巨龙', '城堡', '魔力', '魔杖'],
  },
  {
    genre: 'urban',
    keywords: ['写字楼', '地铁', '公寓', '大学', '咖啡馆', '都市', '便利店', '霓虹街区', '办公室'],
  },
];

/**
 * Multi-signal weighted genre inference (title hits weigh 3, distinct excerpt hits weigh 1).
 * Prevents a single stray word in a chapter excerpt from misclassifying the entire world.
 */
export function inferWorldVisualGenre(title: string, excerpt = ''): WorldVisualGenre {
  const cleanTitle = title.trim();
  const sampleExcerpt = excerpt.slice(0, 1200);
  let bestGenre: WorldVisualGenre = 'general';
  let bestScore = 0;

  for (const rule of GENRE_SCORING_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (cleanTitle.includes(kw)) score += 3;
      else if (sampleExcerpt.includes(kw)) score += 1;
    }
    if (score >= 2 && score > bestScore) {
      bestScore = score;
      bestGenre = rule.genre;
    }
  }
  return bestGenre;
}

export function resolveEffectiveWorldGenre(
  inferredGenre: WorldVisualGenre,
  profile?: WorldVisualProfile | null,
): WorldVisualGenre {
  if (profile?.genreOverride) return profile.genreOverride;
  return inferredGenre;
}

export function resolveWorldAnchorTokens(
  inferredGenre: WorldVisualGenre,
  profile: WorldVisualProfile | null | undefined,
  language: ImagePromptLanguage = 'zh',
): string {
  if (profile && profile.enabled === false) return '';
  const genre = resolveEffectiveWorldGenre(inferredGenre, profile);
  const meta = WORLD_VISUAL_GENRES[genre];
  const base = (language === 'zh' ? meta.zhTokens : meta.enTokens).trim();
  const custom = (profile?.customWorldTokens ?? '').trim();
  if (!base && !custom) return '';
  if (!custom) return base;
  if (!base) return custom;
  if (base.toLowerCase().includes(custom.toLowerCase())) return base;
  return `${base}${language === 'zh' ? '，' : ', '}${custom}`;
}

export function applyWorldVisualAnchor(
  basePrompt: string,
  inferredGenre: WorldVisualGenre,
  profile: WorldVisualProfile | null | undefined,
  language: ImagePromptLanguage = 'zh',
): { prompt: string; appliedLabel: string | null } {
  const trimmed = basePrompt.trim();
  const tokens = resolveWorldAnchorTokens(inferredGenre, profile, language);
  if (!tokens) return { prompt: trimmed, appliedLabel: null };
  const effective = resolveEffectiveWorldGenre(inferredGenre, profile);
  const label = effective !== 'general' ? WORLD_VISUAL_GENRES[effective].label : '自定义世界观';
  if (trimmed.toLowerCase().includes(tokens.toLowerCase())) {
    return { prompt: trimmed, appliedLabel: label };
  }
  const sep = language === 'zh' ? '。' : ', ';
  return {
    prompt: trimmed ? `${trimmed}${sep}${tokens}` : tokens,
    appliedLabel: label,
  };
}

/**
 * Pure-TS deterministic 64-bit hex fingerprint for anti-face-swap identity tracking.
 * Zero Node `crypto` or WebCrypto async dependency.
 */
export function computeVisualIdentityFingerprint(
  sheet: Pick<
    CharacterVisualSheet,
    'name' | 'appearanceTokens' | 'outfitTokens' | 'weaponAndPropsTokens'
  >,
  stylePreset?: Pick<ImageStylePreset, 'id' | 'promptTokens'> | null,
): string {
  const fields = [
    sheet.name,
    sheet.appearanceTokens,
    sheet.outfitTokens,
    sheet.weaponAndPropsTokens,
    stylePreset?.id ?? 'default',
    stylePreset?.promptTokens ?? '',
  ];
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (const field of fields) {
    const clean = field.trim();
    const tagged = `${clean.length}:${clean}|`;
    for (let i = 0; i < tagged.length; i += 1) {
      const code = tagged.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (code + i * 31), 0x85ebca6b) >>> 0;
    }
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function combinedVisualDescriptor(sheet: CharacterVisualSheet): string {
  return [sheet.appearanceTokens, sheet.outfitTokens, sheet.weaponAndPropsTokens]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('，');
}

/**
 * Derives a default layered `CharacterVisualSheet` from an existing `CastDossier`.
 */
export function visualSheetFromCastDossier(dossier: CastDossier): CharacterVisualSheet {
  const identityParts = [
    dossier.appearance.hair ? `发色发型：${dossier.appearance.hair}` : '',
    dossier.appearance.eyes ? `瞳色：${dossier.appearance.eyes}` : '',
    dossier.appearance.face ? `容貌：${dossier.appearance.face}` : '',
    dossier.appearance.build ? `身形：${dossier.appearance.build}` : '',
  ].filter(Boolean);
  return {
    id: dossier.id,
    name: dossier.name,
    aliases: [...dossier.aliases],
    isProtagonist: false,
    appearanceTokens: identityParts.join('，'),
    outfitTokens: dossier.appearance.outfit.trim(),
    weaponAndPropsTokens: dossier.appearance.props.trim(),
    allowSceneOutfitOverride: true,
    weaponCarryMode: 'contextual',
    locked: dossier.appearance.locked !== false,
    referencePortraitPath: dossier.portraitFilePath ?? null,
    updatedAt: dossier.updatedAt,
  };
}

/**
 * Projects a unified list of layered visual sheets from a session's stored `visualSheets`,
 * `protagonistProfile`, and `castDossiers` (explicitly edited visualSheets always win).
 */
export function projectSessionVisualSheets(params: {
  userName: string;
  protagonistProfile?: ProtagonistBuildProfile | null;
  castDossiers?: CastDossier[];
  storedSheets?: CharacterVisualSheet[];
}): CharacterVisualSheet[] {
  const storedById = new Map((params.storedSheets ?? []).map((s) => [s.id, s]));
  const result: CharacterVisualSheet[] = [];
  const usedIds = new Set<string>();

  // 1. Protagonist sheet (if stored or protagonist profile exists)
  const storedProtag =
    storedById.get('protagonist') ??
    (params.storedSheets ?? []).find((s) => s.isProtagonist);
  if (storedProtag) {
    result.push(storedProtag);
    usedIds.add(storedProtag.id);
  } else if (params.protagonistProfile || (params.userName && params.userName !== '你')) {
    const p = params.protagonistProfile;
    const keepsakeNames = [
      ...(p?.pickedKeepsakes ?? []),
      ...(p?.rolledKeepsakes ?? []),
    ]
      .map((k) => k.name)
      .filter(Boolean);
    result.push({
      id: 'protagonist',
      name: p?.name?.trim() || params.userName || '主角',
      aliases: [],
      isProtagonist: true,
      appearanceTokens: p?.appearanceNote?.trim() ?? '',
      outfitTokens: '',
      weaponAndPropsTokens: keepsakeNames.join('、'),
      allowSceneOutfitOverride: true,
      weaponCarryMode: 'contextual',
      locked: true,
      updatedAt: Date.now(),
    });
    usedIds.add('protagonist');
  }

  // 2. Cast dossiers
  for (const dossier of params.castDossiers ?? []) {
    const existing = storedById.get(dossier.id);
    if (existing) {
      result.push({
        ...existing,
        name: existing.name || dossier.name,
        referencePortraitPath: existing.referencePortraitPath ?? dossier.portraitFilePath ?? null,
      });
    } else {
      result.push(visualSheetFromCastDossier(dossier));
    }
    usedIds.add(dossier.id);
  }

  // 3. Any extra custom visual sheets not backed by a cast dossier
  for (const extra of params.storedSheets ?? []) {
    if (!usedIds.has(extra.id)) {
      result.push(extra);
      usedIds.add(extra.id);
    }
  }

  return result;
}

// --- Scene Change Detection Helpers (ported from YueJing StoryCharacterVisualSheet.swift) ---

const OUTFIT_CHANGE_CUES: readonly string[] = [
  'wearing ',
  'dressed in ',
  'clad in ',
  'disguise',
  'disguised',
  'cloak',
  'hooded cloak',
  'night attire',
  'nightwear',
  'sleepwear',
  'wedding dress',
  'wedding robe',
  'ceremonial robe',
  'armor',
  'armour',
  'tattered',
  'torn robe',
  'torn clothes',
  'bloodstained',
  'ragged',
  'formal robe',
  'plain robe',
  'casual clothes',
  'coat',
  'jacket',
  'suit',
  'uniform',
  'gown',
  'hanfu',
  'daoist robe',
  'black robe',
  'white robe',
  'red robe',
  'silk robe',
  'traveling cloak',
  '身着',
  '身穿',
  '穿着',
  '换上',
  '换穿',
  '改穿',
  '披着',
  '一袭',
  '夜行衣',
  '斗篷',
  '蓑衣',
  '战损',
  '衣衫破损',
  '破损',
  '染血',
  '血衣',
  '素衣',
  '丧服',
  '嫁衣',
  '喜服',
  '礼服',
  '官服',
  '伪装',
  '乔装',
  '易容',
  '铠甲',
  '甲胄',
  '便服',
  '常服',
  '睡衣',
  '浴袍',
  '青衫',
  '白衣',
  '黑衣',
  '红衣',
  '紫袍',
  '道袍',
  '长衫',
  '锦衣',
  '衣衫褴褛',
];

const EXPLICIT_WEAR_CUES: readonly string[] = [
  'wearing ',
  'dressed in ',
  'clad in ',
  'changed into ',
  'disguise',
  'disguised',
  'tattered',
  'torn robe',
  'torn clothes',
  'bloodstained',
  'ragged',
  '身着',
  '身穿',
  '穿着',
  '换上',
  '换穿',
  '改穿',
  '披着',
  '一袭',
  '战损',
  '衣衫破损',
  '衣衫褴褛',
  '伪装',
  '乔装',
  '易容',
];

const EXTERNAL_GARMENT_OBJECT_RE =
  /(?:墙上|地上|桌上|架上|柜里|箱中|看着|盯着|望着|挂着|摆着|摊着|拿起|拾起|递来|扔下|烧毁)[^，,。！？!?；;\r\n]{0,8}$/;

const EXPLICIT_UNARMED_CUES: readonly string[] = [
  'unarmed',
  'empty-handed',
  'without weapon',
  'no weapon',
  'weaponless',
  '赤手空拳',
  '未佩剑',
  '未持武器',
  '收起武器',
  '放下武器',
  '解下佩剑',
  '卸下武器',
];

const ARMED_COMBAT_ACTION_CUES: readonly string[] = [
  'draw sword',
  'draws sword',
  'unsheathe',
  'wielding',
  'brandishing',
  'slashes',
  'stabs',
  'parrying',
  'duel',
  'combat',
  'battle',
  'fighting',
  'aiming gun',
  '拔剑',
  '拔刀',
  '出鞘',
  '挥剑',
  '挥刀',
  '持剑',
  '持刀',
  '握剑',
  '执剑',
  '提剑',
  '举枪',
  '举刀',
  '迎战',
  '激战',
  '交锋',
  '缠斗',
  '格挡',
  '刺向',
  '斩向',
  '劈向',
  '斩杀',
  '打斗',
  '搏杀',
  '对峙拔剑',
];

const AMBIENT_CASUAL_VENUE_CUES: readonly string[] = [
  'drinking tea',
  'tea house',
  'teahouse',
  'sipping tea',
  'banquet',
  'dining',
  'sleeping',
  'asleep',
  'in bed',
  'bathing',
  'hot spring',
  'meditating',
  'resting quietly',
  '饮茶',
  '品茶',
  '茶楼',
  '用膳',
  '宴席',
  '沐浴',
  '温泉',
  '就寝',
  '入睡',
  '打坐',
  '疗伤',
  '静坐',
];

const WEAPON_CATEGORY_KEYWORDS: ReadonlyArray<{ category: string; terms: readonly string[] }> = [
  {
    category: 'sword',
    terms: ['sword', 'blade', 'saber', 'sabre', 'katana', '剑', '飞剑', '长剑', '短剑', '佩剑', '刀', '长刀', '弯刀'],
  },
  {
    category: 'spear',
    terms: ['spear', 'halberd', 'lance', 'pike', '枪', '长枪', '戟', '长戟', '矛'],
  },
  {
    category: 'dagger',
    terms: ['dagger', 'knife', 'dirk', '匕首', '短匕', '短刀', '飞刀'],
  },
  {
    category: 'staff',
    terms: ['staff', 'rod', 'cane', 'stick', '杖', '法杖', '长杖', '禅杖', '棍', '长棍'],
  },
  {
    category: 'bow',
    terms: ['bow', 'crossbow', 'arrow', '弓', '长弓', '弩', '箭'],
  },
  {
    category: 'flute',
    terms: ['flute', 'xiao', 'guqin', 'zither', 'lute', '笛', '玉笛', '箫', '古琴', '琵琶'],
  },
  {
    category: 'fan',
    terms: ['fan', 'folding fan', '折扇', '羽扇', '铁扇'],
  },
  {
    category: 'whip',
    terms: ['whip', 'chain', '鞭', '长鞭', '锁链'],
  },
  {
    category: 'hammer',
    terms: ['hammer', 'axe', 'mace', '锤', '战斧', '斧', '锏'],
  },
  {
    category: 'firearm',
    terms: ['pistol', 'rifle', 'revolver', 'shotgun', '手枪', '步枪', '左轮', '霰弹枪'],
  },
  {
    category: 'talisman',
    terms: ['talisman', 'scroll', 'censer', 'gourd', 'umbrella', '符箓', '灵符', '画卷', '香炉', '葫芦', '油纸伞', '铜镜', '宝塔', '阵盘'],
  },
];

export function promptSpecifiesOutfitChange(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  if (EXPLICIT_WEAR_CUES.some((cue) => lower.includes(cue))) return true;
  for (const cue of OUTFIT_CHANGE_CUES) {
    const idx = lower.indexOf(cue);
    if (idx < 0) continue;
    const prefix = prompt.slice(Math.max(0, idx - 16), idx);
    // Do not misread an observed prop garment ("盯着墙上挂着的血衣") as the character's own outfit change
    if (EXTERNAL_GARMENT_OBJECT_RE.test(prefix)) continue;
    return true;
  }
  return false;
}

export function promptHasArmedCombatAction(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return ARMED_COMBAT_ACTION_CUES.some((cue) => lower.includes(cue));
}

export function promptIsUnarmedCasualScene(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  if (EXPLICIT_UNARMED_CUES.some((cue) => lower.includes(cue))) return true;
  // Active armed/combat actions override ambient venue cues (e.g. "在茶楼二层拔剑迎战刺客")
  if (promptHasArmedCombatAction(prompt)) return false;
  return AMBIENT_CASUAL_VENUE_CUES.some((cue) => lower.includes(cue));
}

/**
 * Extracts clauses belonging to a specific character when multiple characters appear in one prompt,
 * preventing one character's costume change or action from leaking onto another character.
 */
function extractCharacterScopeText(
  prompt: string,
  target: CharacterVisualSheet,
  allSheets: readonly CharacterVisualSheet[],
): string {
  if (allSheets.length <= 1) return prompt;
  const clauses = prompt
    .split(/(?<=[。！？!?；;，,\n])/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length <= 1) return prompt;

  const matchesSheet = (clause: string, sheet: CharacterVisualSheet) => {
    const lowerClause = clause.toLowerCase();
    return [sheet.name, ...sheet.aliases]
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .some((term) => lowerClause.includes(term));
  };

  const others = allSheets.filter((s) => s.id !== target.id);
  const owned: string[] = [];
  for (const clause of clauses) {
    const hitsTarget = matchesSheet(clause, target);
    const hitsOther = others.some((o) => matchesSheet(clause, o));
    if (hitsTarget || !hitsOther) {
      owned.push(clause);
    }
  }
  return owned.length > 0 ? owned.join('') : prompt;
}

export function promptMentionsRegisteredWeapon(prompt: string, weaponTokens: string): boolean {
  const lowerPrompt = prompt.toLowerCase();
  const lowerWeapon = weaponTokens.toLowerCase();
  const tokens = lowerWeapon
    .replace(/[，、；;()（）/]/g, ',')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.some((t) => lowerPrompt.includes(t))) return true;
  for (const group of WEAPON_CATEGORY_KEYWORDS) {
    const inWeapon = group.terms.some((term) => lowerWeapon.includes(term));
    if (inWeapon && group.terms.some((term) => lowerPrompt.includes(term))) {
      return true;
    }
  }
  return false;
}

export function promptSpecifiesDifferentWeapon(prompt: string, weaponTokens: string): boolean {
  const lowerPrompt = prompt.toLowerCase();
  const lowerWeapon = weaponTokens.toLowerCase();
  const mentioned = WEAPON_CATEGORY_KEYWORDS.filter((g) =>
    g.terms.some((term) => lowerPrompt.includes(term)),
  ).map((g) => g.category);
  if (mentioned.length === 0) return false;
  const registered = new Set(
    WEAPON_CATEGORY_KEYWORDS.filter((g) =>
      g.terms.some((term) => lowerWeapon.includes(term)),
    ).map((g) => g.category),
  );
  return mentioned.every((cat) => !registered.has(cat));
}

export function matchVisualSheetsInPrompt(
  prompt: string,
  sheets: readonly CharacterVisualSheet[],
): CharacterVisualSheet[] {
  const trimmed = prompt.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const hits: Array<{ sheet: CharacterVisualSheet; pos: number; order: number }> = [];

  sheets.forEach((sheet, order) => {
    if (!sheet.locked) return;
    if (!combinedVisualDescriptor(sheet) && !sheet.referencePortraitPath) return;
    const terms = [sheet.name, ...sheet.aliases]
      .map((t) => t.trim())
      .filter(Boolean);
    let bestPos = Number.POSITIVE_INFINITY;
    for (const term of terms) {
      const idx = lower.indexOf(term.toLowerCase());
      if (idx >= 0 && idx < bestPos) bestPos = idx;
    }
    if (Number.isFinite(bestPos)) {
      hits.push({ sheet, pos: bestPos, order });
    }
  });

  hits.sort((a, b) => (a.pos === b.pos ? a.order - b.order : a.pos - b.pos));
  return hits.map((h) => h.sheet);
}

/**
 * Applies adaptive layered anti-face-swap consistency to an image prompt:
 * 1. Core recognizable facial/hair/eye identity (`appearanceTokens`) is ALWAYS injected.
 * 2. Standing outfit yields automatically when the scene prompt describes a costume change/damage.
 * 3. Standing weapon yields in unarmed casual scenes or when the prompt specifies a different weapon.
 */
export function applyLayeredVisualConsistency(
  basePrompt: string,
  sheets: readonly CharacterVisualSheet[],
  options?: {
    explicitIds?: readonly string[];
    language?: ImagePromptLanguage;
    stylePreset?: Pick<ImageStylePreset, 'id' | 'promptTokens'> | null;
  },
): VisualConsistencyResult {
  const trimmedBase = basePrompt.trim();
  const language = options?.language ?? 'zh';
  const explicitSet = new Set(options?.explicitIds ?? []);
  const matched = matchVisualSheetsInPrompt(trimmedBase, sheets);

  const ordered: CharacterVisualSheet[] = [];
  const seen = new Set<string>();
  for (const s of sheets) {
    if (explicitSet.has(s.id) && combinedVisualDescriptor(s) && !seen.has(s.id)) {
      seen.add(s.id);
      ordered.push(s);
    }
  }
  for (const s of matched) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      ordered.push(s);
    }
  }

  if (ordered.length === 0) {
    return {
      prompt: trimmedBase,
      appliedNames: [],
      sceneAdaptedNames: [],
      fingerprints: {},
    };
  }

  const lowerBase = trimmedBase.toLowerCase();

  const blocks: string[] = [];
  const appliedNames: string[] = [];
  const sceneAdaptedNames: string[] = [];
  const fingerprints: Record<string, string> = {};

  for (const sheet of ordered) {
    const scopeText = extractCharacterScopeText(trimmedBase, sheet, ordered);
    const sceneHasOutfitCue = promptSpecifiesOutfitChange(scopeText);
    const sceneIsUnarmed = promptIsUnarmedCasualScene(scopeText);
    const parts: string[] = [];
    let yieldedToScene = false;

    const appearance = sheet.appearanceTokens.trim();
    if (appearance && !lowerBase.includes(appearance.toLowerCase())) {
      parts.push(appearance);
    }

    const outfit = sheet.outfitTokens.trim();
    if (outfit) {
      if (sheet.allowSceneOutfitOverride && sceneHasOutfitCue) {
        yieldedToScene = true;
      } else if (!lowerBase.includes(outfit.toLowerCase())) {
        parts.push(outfit);
      }
    }

    const weapon = sheet.weaponAndPropsTokens.trim();
    if (weapon) {
      const mentionsOwnWeapon = promptMentionsRegisteredWeapon(scopeText, weapon);
      const specifiesOtherWeapon = promptSpecifiesDifferentWeapon(scopeText, weapon);
      let includeWeapon = false;
      if (sheet.weaponCarryMode === 'always') {
        includeWeapon = true;
      } else if (sheet.weaponCarryMode === 'manualOnly') {
        includeWeapon = mentionsOwnWeapon && !specifiesOtherWeapon;
      } else {
        // contextual: explicit weapon mention or active combat keeps registered weapon even in casual venues
        if (specifiesOtherWeapon || (sceneIsUnarmed && !mentionsOwnWeapon)) {
          includeWeapon = false;
          yieldedToScene = true;
        } else {
          includeWeapon = true;
        }
      }
      if (includeWeapon && !lowerBase.includes(weapon.toLowerCase())) {
        parts.push(weapon);
      }
    }

    appliedNames.push(sheet.name);
    fingerprints[sheet.id] = computeVisualIdentityFingerprint(sheet, options?.stylePreset);
    if (yieldedToScene) {
      sceneAdaptedNames.push(sheet.name);
    }

    if (parts.length > 0) {
      const descriptor = parts.join(language === 'zh' ? '，' : ', ');
      const suffix = yieldedToScene
        ? language === 'zh'
          ? '（保持五官容貌一致，服饰与器物服从本镜头描述）'
          : ' (keep recognizable face; follow scene outfit/props)'
        : '';
      blocks.push(
        language === 'zh'
          ? `${sheet.name}（${descriptor}）${suffix}`
          : `${sheet.name} (${descriptor})${suffix}`,
      );
    }
  }

  if (blocks.length === 0) {
    return { prompt: trimmedBase, appliedNames, sceneAdaptedNames, fingerprints };
  }

  const constraintText = blocks.join(language === 'zh' ? '；' : '; ');
  const finalPrompt = trimmedBase
    ? language === 'zh'
      ? `${trimmedBase}。${constraintText}`
      : `${trimmedBase}, ${constraintText}`
    : constraintText;

  return {
    prompt: finalPrompt,
    appliedNames,
    sceneAdaptedNames,
    fingerprints,
  };
}

/**
 * Formats visual anchor guidance for the chat prompt assembler so AI-emitted `[img: ...]` tags
 * obey anti-face-swap identity locking & dynamic outfit/weapon rules.
 * Strictly omitted in pureTavernMode.
 */
export function buildVisualConsistencyPromptGuidance(
  sheets: readonly CharacterVisualSheet[],
  inferredGenre: WorldVisualGenre,
  worldProfile?: WorldVisualProfile | null,
): string {
  const sections: string[] = [];

  const worldEnabled = worldProfile?.enabled !== false;
  const resolvedGenre = resolveEffectiveWorldGenre(inferredGenre, worldProfile);
  const customWorld = (worldProfile?.customWorldTokens ?? '').trim();
  if (worldEnabled && (resolvedGenre !== 'general' || customWorld)) {
    const worldLines = [
      '【插画世界观与文化审美锚点（仅用于生成 [img: ...] 画面描述，不影响正文风格）】',
    ];
    const guide = WORLD_VISUAL_GENRES[resolvedGenre].writingGuidance;
    if (guide) worldLines.push(guide);
    if (customWorld) worldLines.push(`本局补充世界观视觉词：${customWorld}`);
    sections.push(worldLines.join('\n'));
  }

  const active = sheets.filter((s) => s.locked && combinedVisualDescriptor(s).length > 0);
  if (active.length > 0) {
    const lines = [
      '【角色形象与动态演变视觉约束（用于生成 [img: ...] 画面描述）】',
      '描绘下列出场角色时，请在 [img: ...] 中写明角色名，并遵守“辨识核稳定、装束随剧情”原则：',
      '1) 不变辨识核（五官/发色/瞳色/标志印记）保持跨幕可辨识一致；',
      '2) 服饰与武器以本幕最新剧情为准：若本幕已换装、战损、乔装、换持新器或处于饮茶/就寝等日常无械状态，如实按最新剧情描绘，不要画回旧衣或强行亮出未持有的武器；',
      '3) 未在本幕出场的角色不要写入画面。',
    ];
    for (const sheet of active) {
      const roleTag = sheet.isProtagonist ? '主角' : '配角';
      const aliasPart = sheet.aliases.length > 0 ? `（别名：${sheet.aliases.join('/')}）` : '';
      const details: string[] = [];
      if (sheet.appearanceTokens.trim()) details.push(`辨识核：${sheet.appearanceTokens.trim()}`);
      if (sheet.outfitTokens.trim()) {
        const hint = sheet.allowSceneOutfitOverride ? '常驻服饰（换装按剧情优先）' : '固定服饰';
        details.push(`${hint}：${sheet.outfitTokens.trim()}`);
      }
      if (sheet.weaponAndPropsTokens.trim()) {
        const hint =
          sheet.weaponCarryMode === 'always'
            ? '常随身配饰/武器'
            : sheet.weaponCarryMode === 'manualOnly'
              ? '武器外观参考'
              : '常用武器/配饰（按场景持用）';
        details.push(`${hint}：${sheet.weaponAndPropsTokens.trim()}`);
      }
      lines.push(`- ${roleTag} ${sheet.name}${aliasPart}：${details.join('；')}`);
    }
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}
