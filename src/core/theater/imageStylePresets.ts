/**
 * Multi-Style Image Preset Catalog & Custom Style Store (Stage 7C).
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero arbitrary business caps).
 * Ported cleanly from YueJing's `StoryImageStylePreset.swift`, supporting bilingual
 * (`zh` / `en`) prompt token composition and duplicate-free style switching.
 */

import type { StoragePort } from '@core/ports/index.js';

export type ImagePromptLanguage = 'zh' | 'en';

export interface ImageStylePreset {
  id: string;
  name: string;
  subtitle: string;
  promptTokens: string;
  chinesePromptTokens: string;
  /** Decorative two-stop gradient swatch colors for UI chips (explicit hex, zero color-mix). */
  swatch: readonly [string, string];
  isBuiltIn: boolean;
}

function builtIn(
  id: string,
  name: string,
  subtitle: string,
  promptTokens: string,
  chinesePromptTokens: string,
  swatch: readonly [string, string],
): ImageStylePreset {
  return {
    id,
    name,
    subtitle,
    promptTokens,
    chinesePromptTokens,
    swatch,
    isBuiltIn: true,
  };
}

export const BUILTIN_IMAGE_STYLE_PRESETS: readonly ImageStylePreset[] = [
  builtIn(
    'default',
    '跟随剧情',
    '不附加画风关键词，忠实原著气质',
    '',
    '',
    ['#1F6B57', '#6AA593'],
  ),
  builtIn(
    'guofeng-ink',
    '国风仙侠水墨',
    '东方水墨与留白意境',
    'fine Chinese guofeng ink painting artwork, graceful dry-brush contours, diluted ink washes, flowing silk elegance, negative space and restrained gold accents',
    '东方新中式水墨丹青画卷意境，枯笔勾勒与淡墨晕染相融，衣袂飘逸留白雅致，点缀克制的金箔与温润矿物色',
    ['#297075', '#C7A35C'],
  ),
  builtIn(
    'cinematic-live',
    '真人电影质感',
    '真实质地与胶片色阶',
    'theatrical live-action cinema storyboard still, crafted costume-design tailoring, expressive 35mm anamorphic lighting, chiaroscuro and authentic atmospheric depth',
    '院线电影分镜剧照艺术质感，精致服化剪裁与垂坠衣料纹理，35毫米电影明暗光影层次与克制景深氛围',
    ['#385C7A', '#D68A4D'],
  ),
  builtIn(
    'painterly-fantasy',
    '厚涂幻想插画',
    '丰富笔触与大气层次',
    'museum-grade painterly concept art illustration, rich sculptural brushwork, chiaroscuro atmospheric light, tactile silk and metal textures and poetic depth',
    '美术馆级厚涂概念美术插画，饱满立体的笔触肌理，讲究明暗对照、空气透视、织物金属质感与戏剧化氛围光影',
    ['#DB8F3D', '#7A47A8'],
  ),
  builtIn(
    'anime-cel',
    '日系赛璐璐动漫',
    '清晰线稿与通透光影',
    'theatrical anime cel animation key-frame illustration, crisp expressive linework, luminous colour fields, translucent hair highlights and clean-edged cinematic shadows',
    '日系剧场版赛璐璐动画原画分镜，干净灵动的细线稿，通透明亮的色块、发丝透光与利落电影级光影层次',
    ['#57A3F5', '#F580AD'],
  ),
  builtIn(
    'watercolor-ln',
    '水彩轻小说',
    '透明水色与柔和笔触',
    'delicate literary light-novel watercolor illustration, translucent glowing washes, graceful pencil linework, soft blooming light and poetic charm',
    '清透水彩轻小说文学插画，轻盈优雅的细铅笔线稿，透明水色晕染与细腻纸纹光晕，充满诗意灵动气息',
    ['#7AC7B8', '#F0BD8F'],
  ),
  builtIn(
    'gothic-oil',
    '哥特暗黑油画',
    '古典暗调与厚重肌理',
    'gallery gothic classical oil painting, rich antique palette, velvet and lace tailoring textures, luminous chiaroscuro and mysterious theatrical elegance',
    '美术馆哥特古典油画作品，沉郁华贵的古董色阶与丝绒蕾丝织物肌理，戏剧性明暗对照与神秘优雅的古典气息',
    ['#8F2E3D', '#C29452'],
  ),
  builtIn(
    'cyberpunk-neon',
    '赛博霓虹都市',
    '冷暖霓虹与雨夜反光',
    'stylized cyberpunk concept art illustration, cyan-amber neon rim lighting, rain-slick reflections, sleek technical-fabric tailoring and deep nocturnal atmosphere',
    '赛博朋克电影概念美术原画，雨夜潮湿反光材质与利落机能织物剪裁，冷青与暖琥珀霓虹轮廓光交错，深邃未来都市氛围',
    ['#29D6F5', '#EB42B8'],
  ),
  builtIn(
    'retro-film',
    '复古胶片纪实',
    '细腻颗粒与暖色光晕',
    '1990s cinema analog film still artwork, subtle grain, warm golden halation, poetic wide-angle framing and nostalgic natural colour response',
    '九十年代复古胶片电影剧照美学，自然胶片颗粒与柔和暖金光晕，富有诗意的电影构图与怀旧克制的色彩层次',
    ['#D17A52', '#6B9485'],
  ),
  builtIn(
    'nextgen-3d-cg',
    '次世代 3D 写实 CG',
    '精细材质与电影渲染',
    'AAA cinematic 3D character and environment concept render, physically based fabric and metal shaders, sculpted lighting and dramatic volumetric atmosphere',
    '次世代电影级 3D 概念美术 CG 渲染，真实物理织物与金属材质反光，雕塑感柔和光影与体积氛围层次',
    ['#3D75B8', '#E0AD61'],
  ),
  builtIn(
    'guofeng-paint',
    '国风厚涂',
    '矿物色层与东方审美',
    'fine Chinese painterly concept illustration, layered mineral pigments, expressive brushwork, graceful silhouettes and luminous oriental aesthetics',
    '东方国风厚涂美术插画，温润敦厚的矿物颜料色层，灵动写意笔触，兼具古典身段气韵与通透立体光影',
    ['#296B5E', '#DE9145'],
  ),
  builtIn(
    'anime-drawn',
    '日系二次元',
    '精致手绘与细腻氛围',
    'refined hand-drawn Japanese anime key-visual illustration, delicate expressive linework, luminous layered colour gradients, captivating gaze and poetic light',
    '精致日系手绘二次元视觉原画，细腻柔和的线条与通透渐层设色，着重灵动眼神、发丝光晕与唯美空气光感',
    ['#A887DB', '#6EBFF5'],
  ),
  builtIn(
    'korean-illustration',
    '韩系唯美插画',
    '清冷精细与通透质感',
    'Korean digital webnovel cover illustration, refined contour lines, luminous translucent palette, graceful poise, glowing rim light and ornate couture tailoring',
    '韩系唯美网文封面级插画，精致利落的轮廓线与通透冷暖设色，优雅仪态、柔美轮廓光与高级精致服化剪裁细节',
    ['#DB8096', '#9994D9'],
  ),
  builtIn(
    'oil-classic',
    '古典油画',
    '层层罩染与大师光影',
    'museum-grade traditional classical oil painting, luminous layered glazes, expressive painterly brushwork, graceful baroque chiaroscuro and woven canvas texture',
    '欧洲美术馆古典油画作品，多层半透明罩染与自然笔触肌理，典雅温润的大师级明暗光影层次与古典肖像气韵',
    ['#6E4A33', '#D1A157'],
  ),
  builtIn(
    'guofeng-cinema',
    '国风电影剧照',
    '东方实景与广角意境',
    'Eastern wuxia and xianxia theatrical cinema still, poetic natural lighting, misty atmospheric depth, flowing silk tailoring and authentic timber and stone textures',
    '东方武侠仙侠电影实景剧照，克制高级的自然天光与薄雾景深，飘逸素雅的丝绸衣袂剪裁、木石与山水质感',
    ['#3B5E54', '#C49A5A'],
  ),
  builtIn(
    'shinkai-light',
    '唯美光影动画',
    '晴空晚霞与细腻丁达尔光',
    'luminous Japanese theatrical anime key-art illustration, radiant dusk sky, drifting light motes, crisp sunlight beams and poetic atmospheric reflections',
    '新海诚式唯美剧场版动画美术原画，通透壮阔的晴空晚霞与飘散光尘，细腻丁达尔光线与水面折射，极具抒情氛围',
    ['#4E8EE0', '#E89268'],
  ),
];

export function effectiveStyleTokens(
  preset: ImageStylePreset | null | undefined,
  language: ImagePromptLanguage = 'zh',
): string {
  if (!preset) return '';
  if (language === 'zh') {
    const zh = preset.chinesePromptTokens.trim();
    return zh || preset.promptTokens.trim();
  }
  return preset.promptTokens.trim() || preset.chinesePromptTokens.trim();
}

export function findImageStylePreset(
  presets: readonly ImageStylePreset[],
  id: string | null | undefined,
): ImageStylePreset {
  if (id) {
    const found = presets.find((p) => p.id === id);
    if (found) return found;
  }
  return presets[0] ?? BUILTIN_IMAGE_STYLE_PRESETS[0];
}

/**
 * Strips a known leading style token prefix (zh or en) so switching styles on retake
 * replaces the previous style cleanly without stacking duplicates.
 */
export function stripKnownStyleTokens(
  rawPrompt: string,
  presets: readonly ImageStylePreset[],
): { matchedStyleId: string | null; basePrompt: string } {
  const trimmed = rawPrompt.trim();
  if (!trimmed) return { matchedStyleId: null, basePrompt: '' };

  const candidates: Array<{ id: string; tokens: string }> = [];
  for (const preset of presets) {
    const en = preset.promptTokens.trim();
    const zh = preset.chinesePromptTokens.trim();
    if (en) candidates.push({ id: preset.id, tokens: en });
    if (zh && zh !== en) candidates.push({ id: preset.id, tokens: zh });
  }
  candidates.sort((a, b) => b.tokens.length - a.tokens.length);

  const lower = trimmed.toLowerCase();
  for (const candidate of candidates) {
    if (lower.startsWith(candidate.tokens.toLowerCase())) {
      const remainder = trimmed
        .slice(candidate.tokens.length)
        .replace(/^[\s,，。;；]+/, '')
        .trim();
      return { matchedStyleId: candidate.id, basePrompt: remainder };
    }
  }
  return { matchedStyleId: null, basePrompt: trimmed };
}

export function composeStyledImagePrompt(
  basePrompt: string,
  style: ImageStylePreset | null | undefined,
  language: ImagePromptLanguage = 'zh',
): string {
  const cleanBase = basePrompt.trim();
  const tokens = effectiveStyleTokens(style, language);
  if (!tokens) return cleanBase;
  if (cleanBase.toLowerCase().includes(tokens.toLowerCase())) return cleanBase;
  if (!cleanBase) return tokens;
  const separator = language === 'zh' ? '。' : ', ';
  return `${tokens}${separator}${cleanBase}`;
}

export function createCustomImageStylePreset(input: {
  id?: string;
  name: string;
  subtitle?: string;
  promptTokens: string;
  chinesePromptTokens?: string;
  swatch?: readonly [string, string];
}): ImageStylePreset {
  const name = input.name.trim();
  if (!name) throw new Error('请填写自定义画风名称。');
  const en = input.promptTokens.trim();
  const zh = (input.chinesePromptTokens ?? '').trim();
  if (!en && !zh) throw new Error('请至少填写中文或英文画风提示词。');
  const id =
    input.id?.trim() ||
    `custom_style_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (BUILTIN_IMAGE_STYLE_PRESETS.some((p) => p.id === id)) {
    throw new Error('自定义画风 ID 不可与内置画风冲突。');
  }
  return {
    id,
    name,
    subtitle: (input.subtitle ?? '').trim() || '自定义画风预设',
    promptTokens: en || zh,
    chinesePromptTokens: zh || en,
    swatch: input.swatch ?? ['#B5653B', '#2F6F60'],
    isBuiltIn: false,
  };
}

const CUSTOM_STYLES_COL = 'image_style_presets';
const SETTINGS_COL = 'settings';
const SELECTED_STYLE_REC = 'image_style_selected_v1';

export class ImageStylePresetStore {
  constructor(private readonly storage: StoragePort) {}

  async listCustomPresets(): Promise<ImageStylePreset[]> {
    const rows = await this.storage.list(CUSTOM_STYLES_COL);
    const out: ImageStylePreset[] = [];
    for (const r of rows) {
      const p = r.payload as Partial<ImageStylePreset>;
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') continue;
      out.push({
        id: p.id,
        name: p.name,
        subtitle: typeof p.subtitle === 'string' ? p.subtitle : '自定义画风预设',
        promptTokens: typeof p.promptTokens === 'string' ? p.promptTokens : '',
        chinesePromptTokens: typeof p.chinesePromptTokens === 'string' ? p.chinesePromptTokens : '',
        swatch:
          Array.isArray(p.swatch) && p.swatch.length === 2
            ? ([String(p.swatch[0]), String(p.swatch[1])] as const)
            : (['#B5653B', '#2F6F60'] as const),
        isBuiltIn: false,
      });
    }
    return out;
  }

  async listAllPresets(): Promise<ImageStylePreset[]> {
    const custom = await this.listCustomPresets();
    return [...BUILTIN_IMAGE_STYLE_PRESETS, ...custom];
  }

  async saveCustomPreset(preset: ImageStylePreset): Promise<ImageStylePreset> {
    if (preset.isBuiltIn || BUILTIN_IMAGE_STYLE_PRESETS.some((b) => b.id === preset.id)) {
      throw new Error('内置画风不可覆盖，请另存为自定义画风。');
    }
    const clean = createCustomImageStylePreset(preset);
    await this.storage.put(
      CUSTOM_STYLES_COL,
      clean.id,
      clean as unknown as Record<string, unknown>,
    );
    return clean;
  }

  async deleteCustomPreset(id: string): Promise<void> {
    if (BUILTIN_IMAGE_STYLE_PRESETS.some((b) => b.id === id)) return;
    await this.storage.remove(CUSTOM_STYLES_COL, id);
    const selected = await this.getSelectedStyleId();
    if (selected === id) {
      await this.setSelectedStyleId('default');
    }
  }

  async getSelectedStyleId(): Promise<string> {
    const rec = await this.storage.get(SETTINGS_COL, SELECTED_STYLE_REC);
    const id = rec?.payload?.styleId;
    return typeof id === 'string' && id.trim() ? id.trim() : 'default';
  }

  async setSelectedStyleId(styleId: string): Promise<string> {
    const all = await this.listAllPresets();
    const resolved = all.some((p) => p.id === styleId) ? styleId : 'default';
    await this.storage.put(SETTINGS_COL, SELECTED_STYLE_REC, { styleId: resolved });
    return resolved;
  }
}
