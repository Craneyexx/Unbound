/**
 * Story World Theme & Reading Density Engine (ported from YueJing's StoryVisualStyle).
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero `color-mix()`).
 */

export type StoryWorldMotif =
  | 'plain'
  | 'cloud'
  | 'bamboo'
  | 'court'
  | 'arch'
  | 'orbit'
  | 'mystery';

export type StoryReadingDensity = 'compact' | 'comfortable' | 'relaxed';

export type StoryDialogueStyle = 'script' | 'editorial' | 'plain';

export type StoryFontPreset = 'serif' | 'fangsong' | 'sans';

export type ProseParagraphKind =
  | 'scene-divider'
  | 'list-or-heading'
  | 'dialogue-lead'
  | 'short-beat'
  | 'narrative';

export interface TheaterTypographyPrefs {
  fontSizePx: number;
  firstLineIndent: boolean;
  justifyProse: boolean;
  paperSheet: boolean;
  dialogueStyle: StoryDialogueStyle;
  fontPreset: StoryFontPreset;
  aiSpeakerAttribution: boolean;
}

export const DEFAULT_THEATER_TYPOGRAPHY_PREFS: TheaterTypographyPrefs = {
  fontSizePx: 17.5,
  firstLineIndent: true,
  justifyProse: true,
  paperSheet: true,
  dialogueStyle: 'script',
  fontPreset: 'serif',
  aiSpeakerAttribution: true,
};

export const STORY_DIALOGUE_STYLE_META: Record<StoryDialogueStyle, { label: string }> = {
  script: { label: '台本分块' },
  editorial: { label: '精装书页' },
  plain: { label: '原生平铺' },
};

export const STORY_FONT_PRESET_META: Record<StoryFontPreset, { label: string }> = {
  serif: { label: '文学宋体' },
  fangsong: { label: '书卷仿宋' },
  sans: { label: '清朗无衬线' },
};

export function normalizeTheaterTypographyPrefs(raw: unknown): TheaterTypographyPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THEATER_TYPOGRAPHY_PREFS };
  const obj = raw as Record<string, unknown>;
  const rawSize = typeof obj.fontSizePx === 'number' && Number.isFinite(obj.fontSizePx)
    ? obj.fontSizePx
    : DEFAULT_THEATER_TYPOGRAPHY_PREFS.fontSizePx;
  const clampedSize = Math.round(Math.min(22, Math.max(15, rawSize)) * 2) / 2;
  const dialogueStyle: StoryDialogueStyle =
    obj.dialogueStyle === 'script' || obj.dialogueStyle === 'stage'
      ? 'script'
      : obj.dialogueStyle === 'editorial' || obj.dialogueStyle === 'plain'
        ? obj.dialogueStyle
        : DEFAULT_THEATER_TYPOGRAPHY_PREFS.dialogueStyle;
  const fontPreset: StoryFontPreset =
    obj.fontPreset === 'serif' || obj.fontPreset === 'fangsong' || obj.fontPreset === 'sans'
      ? obj.fontPreset
      : DEFAULT_THEATER_TYPOGRAPHY_PREFS.fontPreset;
  return {
    fontSizePx: clampedSize,
    firstLineIndent: typeof obj.firstLineIndent === 'boolean'
      ? obj.firstLineIndent
      : DEFAULT_THEATER_TYPOGRAPHY_PREFS.firstLineIndent,
    justifyProse: typeof obj.justifyProse === 'boolean'
      ? obj.justifyProse
      : DEFAULT_THEATER_TYPOGRAPHY_PREFS.justifyProse,
    paperSheet: typeof obj.paperSheet === 'boolean'
      ? obj.paperSheet
      : DEFAULT_THEATER_TYPOGRAPHY_PREFS.paperSheet,
    dialogueStyle,
    fontPreset,
    aiSpeakerAttribution:
      typeof obj.aiSpeakerAttribution === 'boolean'
        ? obj.aiSpeakerAttribution
        : DEFAULT_THEATER_TYPOGRAPHY_PREFS.aiSpeakerAttribution,
  };
}

export function resolveTheaterFontFamily(
  preset: StoryFontPreset,
  fallbackReadingFont: string,
  fallbackUiFont?: string,
): string {
  switch (preset) {
    case 'fangsong':
      return '"FangSong", "STFangsong", "Zhuque Fangsong", "Noto Serif SC Variable", "Songti SC", serif';
    case 'sans':
      return (
        fallbackUiFont ||
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif'
      );
    case 'serif':
    default:
      return fallbackReadingFont;
  }
}

const SCENE_DIVIDER_RE = /^[-—–_=*~·•✦✧◇◈◆❖\s]{3,}$/;
const LIST_OR_HEADING_RE = /^(?:[-*•·▪▸►]\s+|\d{1,3}[.、）)]\s+|#{1,6}\s+|【[^】]{1,24}】[:：])/;
const DIALOGUE_LEAD_RE = /^[“「『"]/;

export function classifyProseParagraph(rawText: string): ProseParagraphKind {
  const trimmed = rawText.trim();
  if (!trimmed) return 'narrative';
  if (SCENE_DIVIDER_RE.test(trimmed) && /[-—–_=*~·•✦✧◇◈◆❖]/.test(trimmed)) {
    return 'scene-divider';
  }
  if (LIST_OR_HEADING_RE.test(trimmed)) {
    return 'list-or-heading';
  }
  if (DIALOGUE_LEAD_RE.test(trimmed)) {
    return 'dialogue-lead';
  }
  if (!trimmed.includes('\n') && trimmed.length <= 24 && !/[“”「」『』"]/.test(trimmed)) {
    return 'short-beat';
  }
  return 'narrative';
}

export interface StoryWorldPalette {
  motif: StoryWorldMotif;
  label: string;
  pageBg: string;
  surfaceBg: string;
  accent: string;
  accentSoft: string;
  seal: string;
  quoteTint: string;
}

export const STORY_READING_DENSITY_META: Record<
  StoryReadingDensity,
  { label: string; paddingX: string; lineHeight: number; paraGap: string }
> = {
  compact: { label: '紧致', paddingX: '14px', lineHeight: 1.72, paraGap: '0.68em' },
  comfortable: { label: '舒适', paddingX: '20px', lineHeight: 1.9, paraGap: '0.94em' },
  relaxed: { label: '宽松', paddingX: '26px', lineHeight: 2.08, paraGap: '1.18em' },
};

export const STORY_WORLD_MOTIF_LABELS: Record<StoryWorldMotif, string> = {
  plain: '随系统',
  cloud: '云岚宣纸',
  bamboo: '江湖麻纸',
  court: '绢黄朱印',
  arch: '羊皮古金',
  orbit: '深靛星图',
  mystery: '雾港铜绿',
};

const LIGHT_MOTIFS: Record<Exclude<StoryWorldMotif, 'plain'>, Omit<StoryWorldPalette, 'motif'>> = {
  cloud: {
    label: '月白宣纸',
    pageBg: '#F1F6F2',
    surfaceBg: '#FAFDFB',
    accent: '#22695D',
    accentSoft: 'rgba(34, 105, 93, 0.12)',
    seal: '#BD4738',
    quoteTint: 'rgba(34, 105, 93, 0.08)',
  },
  bamboo: {
    label: '江湖麻纸',
    pageBg: '#F3EFE3',
    surfaceBg: '#FCFBF7',
    accent: '#9B392A',
    accentSoft: 'rgba(155, 57, 42, 0.12)',
    seal: '#1F6B57',
    quoteTint: 'rgba(155, 57, 42, 0.07)',
  },
  court: {
    label: '绢黄朱印',
    pageBg: '#F8EED8',
    surfaceBg: '#FEF9EE',
    accent: '#92352E',
    accentSoft: 'rgba(146, 53, 46, 0.12)',
    seal: '#B57B2A',
    quoteTint: 'rgba(146, 53, 46, 0.07)',
  },
  arch: {
    label: '羊皮古金',
    pageBg: '#F7F0DE',
    surfaceBg: '#FDF9F0',
    accent: '#79571D',
    accentSoft: 'rgba(121, 87, 29, 0.13)',
    seal: '#9B392A',
    quoteTint: 'rgba(121, 87, 29, 0.08)',
  },
  orbit: {
    label: '冷白星图',
    pageBg: '#EFF5FA',
    surfaceBg: '#FAFDFF',
    accent: '#176583',
    accentSoft: 'rgba(23, 101, 131, 0.12)',
    seal: '#C66A2B',
    quoteTint: 'rgba(23, 101, 131, 0.08)',
  },
  mystery: {
    label: '雾港铜绿',
    pageBg: '#ECF1EC',
    surfaceBg: '#FAFBF8',
    accent: '#216356',
    accentSoft: 'rgba(33, 99, 86, 0.13)',
    seal: '#8A354A',
    quoteTint: 'rgba(33, 99, 86, 0.08)',
  },
};

const DARK_MOTIFS: Record<Exclude<StoryWorldMotif, 'plain'>, Omit<StoryWorldPalette, 'motif'>> = {
  cloud: {
    label: '苍青夜墨',
    pageBg: '#101F21',
    surfaceBg: '#16292C',
    accent: '#8ECFC0',
    accentSoft: 'rgba(142, 207, 192, 0.18)',
    seal: '#E57A69',
    quoteTint: 'rgba(142, 207, 192, 0.11)',
  },
  bamboo: {
    label: '墨竹',
    pageBg: '#151E1B',
    surfaceBg: '#1D2925',
    accent: '#F2937D',
    accentSoft: 'rgba(242, 147, 125, 0.18)',
    seal: '#7ED1B2',
    quoteTint: 'rgba(242, 147, 125, 0.10)',
  },
  court: {
    label: '黛褐朱印',
    pageBg: '#1E1815',
    surfaceBg: '#29211D',
    accent: '#EFA582',
    accentSoft: 'rgba(239, 165, 130, 0.18)',
    seal: '#D9A95B',
    quoteTint: 'rgba(239, 165, 130, 0.10)',
  },
  arch: {
    label: '藏蓝古金',
    pageBg: '#10192A',
    surfaceBg: '#172339',
    accent: '#E3BE7B',
    accentSoft: 'rgba(227, 190, 123, 0.18)',
    seal: '#E06B58',
    quoteTint: 'rgba(227, 190, 123, 0.10)',
  },
  orbit: {
    label: '深靛星图',
    pageBg: '#0E1626',
    surfaceBg: '#142036',
    accent: '#78D7EE',
    accentSoft: 'rgba(120, 215, 238, 0.18)',
    seal: '#F0A05A',
    quoteTint: 'rgba(120, 215, 238, 0.10)',
  },
  mystery: {
    label: '幽海铜绿',
    pageBg: '#101C1D',
    surfaceBg: '#172729',
    accent: '#7AC8B7',
    accentSoft: 'rgba(122, 200, 183, 0.18)',
    seal: '#EC9FB0',
    quoteTint: 'rgba(122, 200, 183, 0.11)',
  },
};

const MOTIF_SCORING_RULES: ReadonlyArray<{
  motif: Exclude<StoryWorldMotif, 'plain'>;
  keywords: readonly string[];
}> = [
  {
    motif: 'orbit',
    keywords: ['星舰', '机甲', '赛博', '量子', '太空', '轨道', '星际', '光年', '空间站', '舰桥'],
  },
  {
    motif: 'mystery',
    keywords: ['诡异', '灵异', '旧日', '克苏鲁', '复苏', '雾港', '悬疑', '凶案', '调查员', '厉鬼', '诡域'],
  },
  {
    motif: 'cloud',
    keywords: ['修仙', '灵气', '金丹', '筑基', '元婴', '仙宗', '剑修', '飞升', '道友', '法宝', '丹田', '炼气'],
  },
  {
    motif: 'bamboo',
    keywords: ['江湖', '武林', '客栈', '剑客', '镖局', '大侠', '刀光', '内力', '掌门', '轻功'],
  },
  {
    motif: 'court',
    keywords: ['朝堂', '皇宫', '王爷', '尚书', '陛下', '太后', '殿下', '府邸', '御书房', '丞相'],
  },
  {
    motif: 'arch',
    keywords: ['魔法', '魔导', '精灵', '公爵', '圣殿', '魔杖', '骑士', '巨龙', '城堡', '魔力'],
  },
];

/**
 * Multi-signal weighted motif inference (title hits weigh 3, distinct excerpt hits weigh 1).
 * Requires either a title match or at least 2 distinct excerpt cues so a single stray word
 * never hijacks the book's visual theme.
 */
export function inferStoryWorldMotif(title: string, excerpt = ''): StoryWorldMotif {
  const cleanTitle = title.trim();
  const sampleExcerpt = excerpt.slice(0, 1200);
  let bestMotif: StoryWorldMotif = 'plain';
  let bestScore = 0;

  for (const rule of MOTIF_SCORING_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (cleanTitle.includes(kw)) score += 3;
      else if (sampleExcerpt.includes(kw)) score += 1;
    }
    if (score >= 2 && score > bestScore) {
      bestScore = score;
      bestMotif = rule.motif;
    }
  }
  return bestMotif;
}

export function resolveStoryWorldPalette(
  motif: StoryWorldMotif | 'auto' | undefined,
  isDark: boolean,
  title: string,
  excerpt = '',
): StoryWorldPalette | null {
  const effective: StoryWorldMotif =
    !motif || motif === 'auto' ? inferStoryWorldMotif(title, excerpt) : motif;
  if (effective === 'plain') return null;
  const table = isDark ? DARK_MOTIFS : LIGHT_MOTIFS;
  return {
    motif: effective,
    ...table[effective],
  };
}
