/**
 * Zero-OOC Film Director Image Generation & Local Compressed Gallery Store.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports).
 * - Inherits YueJing's core zero-OOC director principles:
 *   1. Select an actual paragraph, scene, full turn or highlight from visible narration.
 *   2. Strict appearance/outfit lock: only cast members actually present or mentioned in the
 *      selected prose enter the prompt, using their locked appearance & outfit verbatim.
 *   3. Generated images NEVER write back into story facts, memory ledger, or cast bio.
 *   4. Uses `StreamHttpPort` (`UnboundBridge` on native, `/__dev_proxy` on web) so LAN HTTP
 *      image proxies and cloud OpenAI `/images/generations` work without WebView CORS blocks.
 *   5. Compressed binary images are stored in `FilePort` (`Directory.Data` under `cinema/...`),
 *      while lightweight metadata lives in `StoragePort` (`cinema_shots`).
 */

import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { isCleartextApproved, normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import type { FilePort, StoragePort, StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import {
  describeAppearanceCompact,
  describeAppearanceLock,
  type CastDossier,
} from './castDossier.js';
import { assistanceText } from './assistanceText.js';
import {
  composeStyledImagePrompt,
  stripKnownStyleTokens,
  type ImagePromptLanguage,
  type ImageStylePreset,
} from './imageStylePresets.js';
import type { TheaterSession } from './sessionStore.js';
import {
  applyLayeredVisualConsistency,
  applyWorldVisualAnchor,
  inferWorldVisualGenre,
  type CharacterVisualSheet,
  type WorldVisualGenre,
  type WorldVisualProfile,
} from './visualConsistency.js';

export type CinemaScope = 'fragment' | 'scene' | 'throughMoment' | 'highlight';
export type CinemaFraming = 'wide' | 'medium' | 'close' | 'detail';
export type CinemaRetakeAction =
  | 'recompose'
  | 'style'
  | 'correctIdentity'
  | 'moment'
  | 'firstPerson'
  | 'custom';

export const CINEMA_RETAKE_ACTION_META: Record<
  CinemaRetakeAction,
  { label: string; hint: string; directive: string }
> = {
  recompose: {
    label: '换个机位构图',
    hint: '保持同一剧情瞬间与人物，调整镜头角度、景深与空间层次。',
    directive: '保留原镜头人物与剧情瞬间，重新设计更具电影张力的构图角度与纵深光影。',
  },
  style: {
    label: '更换画风重拍',
    hint: '只切换下方所选画风与渲染媒介，人物五官与剧情构图严格保留。',
    directive: '保持人物辨识核与本镜头动作构图不变，严格按新指定的画风媒介重新渲染。',
  },
  correctIdentity: {
    label: '修正人物长相（防换脸）',
    hint: '强化人物分层辨识核锁定，按已确认五官/发色/瞳色重绘，纠正换脸。',
    directive:
      '严格以已锁定的角色辨识核（五官、发色、瞳色、标志特征）为最高优先级重绘人物面部，杜绝换脸或漂移；服饰与器物服从本幕剧情。',
  },
  moment: {
    label: '改拍本幕另一段',
    hint: '从同一幕正文中挑选另一段或另一句作为新的取景依据。',
    directive: '改以新选定的本幕正文段落为取景核心，仍遵守人物辨识核与世界观视觉锚点。',
  },
  firstPerson: {
    label: '切换主观第一人称',
    hint: '以在场观察者的第一人称视线望向画面主体，增强临场代入感。',
    directive:
      '改用沉浸式第一人称主观视角（POV）构图，让画面主体自然望向或面对镜头方向，增强临场代入感。',
  },
  custom: {
    label: '自由导演微调',
    hint: '在原镜头基础上按下方导演补充说明定向调整光线、神态或细节。',
    directive: '在不违背原文事实与已锁定人物辨识核的前提下，落实导演补充微调要求。',
  },
};

export interface CinemaLocation {
  id: string;
  text: string;
  name?: string;
  atmosphere?: string;
  pinned?: boolean;
}

export function formatCinemaLocationText(loc: CinemaLocation): string {
  const parts: string[] = [];
  if (loc.name?.trim()) parts.push(loc.name.trim());
  if (loc.text?.trim()) parts.push(loc.text.trim());
  if (loc.atmosphere?.trim()) parts.push(`光影氛围：${loc.atmosphere.trim()}`);
  return parts.join('，');
}

/**
 * Computes alive cast members who still lack an adopted portrait (present members first),
 * excluding any cast IDs the player explicitly dismissed from the queue.
 * Strictly read-only — never triggers paid image generation automatically.
 */
export function findUnportraitedCastQueue(
  cast: readonly CastDossier[] | undefined,
  shots: readonly CinemaShotRecord[],
  dismissedIds?: readonly string[],
): CastDossier[] {
  if (!cast || cast.length === 0) return [];
  const dismissed = new Set(dismissedIds ?? []);
  const shotPortraitCastIds = new Set<string>();
  for (const shot of shots) {
    if (shot.origin === 'cast-portrait') {
      for (const id of shot.targetCastIds ?? []) {
        shotPortraitCastIds.add(id);
      }
    }
  }
  return cast
    .filter((person) => {
      if (person.lifeStatus === 'deceased') return false;
      if (dismissed.has(person.id)) return false;
      if (person.portraitFilePath) return false;
      if (shotPortraitCastIds.has(person.id)) return false;
      return true;
    })
    .sort((a, b) => {
      const aPresent = a.presence === 'present' ? 0 : 1;
      const bPresent = b.presence === 'present' ? 0 : 1;
      return aPresent - bPresent;
    });
}

export const CINEMA_FRAMING: Record<CinemaFraming, { label: string; direction: string }> = {
  wide: { label: '远景', direction: '交代环境、空间层次和主体所处的位置。' },
  medium: { label: '中景', direction: '平衡主体、动作与周围环境，保持清楚的空间关系。' },
  close: { label: '近景', direction: '突出主体神态或动作，保留可辨认的环境线索。' },
  detail: { label: '特写', direction: '聚焦这一刻的关键细节，避免凭空添加道具。' },
};

const PORTRAIT_DIRECTIONS: Record<CinemaFraming, string> = {
  wide: '让人物全身入画，保留完整衣着轮廓。',
  medium: '以半身入画，呈现人物姿态与衣着。',
  close: '以头肩为主，保留完整发型和肩颈轮廓，突出人物神态。',
  detail: '聚焦人物面容，呈现已有的五官特征和神态。',
};

export interface CinemaDirectorConfig {
  enabled: boolean;
  scope: CinemaScope;
  stylePreference: string;
  /** Stage 7C: Selected multi-style preset ID (`default` or any built-in/custom preset). */
  stylePresetId?: string | null;
  /** Stage 7C: Prompt language for style & visual anchor tokens (`zh` | `en`). */
  promptLanguage?: ImagePromptLanguage;
  /** Stage 7C: Optional world visual anchor override stored alongside director config. */
  worldVisualProfile?: WorldVisualProfile;
  /** A bound route that went missing must never silently fall back to a different model. */
  imageProfileId: string | null;
  imageSize: '1024x1024' | '1024x1792' | '1792x1024';
  framing?: CinemaFraming;
  locations?: CinemaLocation[];
  selectedLocationId?: string | null;
  /** Cast IDs dismissed by the user from the manual portrait prompt queue. */
  dismissedPortraitQueueIds?: string[];
}

export interface CinemaComposition {
  imageSize: CinemaDirectorConfig['imageSize'];
  framing: CinemaFraming;
  sourceExcerpt: string;
  /** Identity of the selected swipe and its unmodified source, independent of display rules. */
  sourceVersion?: string;
  location: string;
  stylePreference: string;
  stylePresetId?: string;
  retakeOf?: string;
  retakeAction?: CinemaRetakeAction;
  retakeNote?: string;
  inlineTagIndex?: number;
  inlineTagPrompt?: string;
}

export interface CinemaShotRecord {
  id: string;
  sessionId: string;
  turnId: string | null;
  turnSequence: number | null;
  origin: 'scene-shot' | 'cast-portrait';
  scope: CinemaScope;
  targetCastIds: string[];
  targetCastNames: string[];
  prompt: string;
  filePath: string;
  mimeType: string;
  byteSize: number;
  /** The returned image can have different proportions than the requested canvas. */
  pixelSize?: { width: number; height: number };
  createdAt: number;
  composition?: CinemaComposition;
  consistencySummary?: {
    appliedNames: string[];
    sceneAdaptedNames: string[];
    worldLabel?: string | null;
    stylePresetName?: string | null;
  };
  previewPath?: string;
  previewMimeType?: string;
  imported?: boolean;
}

export interface BuiltDirectorBrief {
  prompt: string;
  includedCast: CastDossier[];
  sourceExcerpt: string;
  scope: CinemaScope;
  origin: 'scene-shot' | 'cast-portrait';
  appliedVisualNames?: string[];
  sceneAdaptedNames?: string[];
  appliedWorldLabel?: string | null;
}

export const DEFAULT_CINEMA_CONFIG: CinemaDirectorConfig = {
  enabled: true,
  scope: 'scene',
  stylePreference: '自然电影光影，细腻出版插画质感，忠实原著世界观与时代服饰',
  imageProfileId: null,
  imageSize: '1024x1024',
  framing: 'medium',
  locations: [],
  selectedLocationId: null,
};

/** Use only this person's last successful sitting, never another cast member or a scene. */
export function portraitCameraSettings(
  sessionId: string,
  castId: string,
  shots: readonly CinemaShotRecord[],
): Pick<CinemaComposition, 'imageSize' | 'framing'> {
  let latest: CinemaShotRecord | undefined;
  for (const shot of shots) {
    if (
      shot.sessionId === sessionId &&
      shot.origin === 'cast-portrait' &&
      !shot.imported &&
      shot.targetCastIds.includes(castId) &&
      shot.composition &&
      (!latest || shot.createdAt > latest.createdAt)
    )
      latest = shot;
  }
  return {
    imageSize: latest?.composition?.imageSize ?? '1024x1792',
    framing: latest?.composition?.framing ?? 'close',
  };
}

export const CINEMA_SCOPE_META: Record<CinemaScope, { title: string; detail: string }> = {
  fragment: {
    title: '片段',
    detail: '选一段正文，默认取本幕最后一段。',
  },
  scene: {
    title: '智能同场',
    detail: '从最后一处转场开始，保留同一场景的前后文。',
  },
  throughMoment: {
    title: '整幕',
    detail: '带入本幕全部可见叙述和对白。',
  },
  highlight: {
    title: '高光时刻',
    detail: '从正文中挑出动作或情绪鲜明的一句，可手动改选。',
  },
};

export function resolveCinemaImageProfile(
  profiles: ModelProfile[],
  imageProfileId: string | null,
): ModelProfile | null {
  const route = imageProfileId
    ? profiles.find((profile) => profile.id === imageProfileId)
    : profiles.some(p => p.purpose === 'image')
      ? profiles.find(p => p.purpose === 'image' && p.enabled)
      : profiles.find(p => p.enabled && (p.purpose ?? 'chat') === 'chat');
  return route?.enabled &&
    route.purpose !== 'embedding' &&
    route.purpose !== 'tts' &&
    route.provider === 'openai' &&
    route.model.trim()
    ? route
    : null;
}

export function withCinemaLocation(
  config: CinemaDirectorConfig,
  text: string,
  extra?: { name?: string; atmosphere?: string; pinned?: boolean },
): CinemaDirectorConfig {
  const value = text.trim();
  const name = extra?.name?.trim() || undefined;
  const atmosphere = extra?.atmosphere?.trim() || undefined;
  if (!value && !name) return config;
  const locations = config.locations ?? [];
  const known = locations.find(
    (place) => place.text === value && (place.name || undefined) === name,
  );
  if (known) {
    const updated = extra
      ? locations.map((place) =>
          place.id === known.id
            ? { ...place, name: name ?? place.name, atmosphere: atmosphere ?? place.atmosphere, pinned: extra.pinned ?? place.pinned }
            : place,
        )
      : locations;
    return { ...config, locations: updated, selectedLocationId: known.id };
  }
  const place: CinemaLocation = {
    id: `place_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    text: value || name || '',
    ...(name ? { name } : {}),
    ...(atmosphere ? { atmosphere } : {}),
    ...(extra?.pinned ? { pinned: true } : {}),
  };
  return { ...config, locations: [...locations, place], selectedLocationId: place.id };
}

export function withoutCinemaLocation(
  config: CinemaDirectorConfig,
  id: string,
): CinemaDirectorConfig {
  return {
    ...config,
    locations: config.locations?.filter((place) => place.id !== id),
    selectedLocationId: config.selectedLocationId === id ? null : config.selectedLocationId,
  };
}

export function deriveOpenAIImagesUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/images\/generations$/i.test(clean)) return clean;
  if (/\/chat\/completions$/i.test(clean)) {
    return clean.replace(/\/chat\/completions$/i, '/images/generations');
  }
  if (/\/v\d+$/i.test(clean)) return `${clean}/images/generations`;
  return `${clean}/v1/images/generations`;
}

const SCENE_BREAK = /^[-*=~·—]{3,}$/;

/** Do not send a card's source, reasoning or hidden controls to an image endpoint. */
export function cinemaSourceOptions(
  rawProse: string,
  scope: CinemaScope,
): { excerpts: string[]; preferred: number } {
  const visible = assistanceText(rawProse)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
  if (!visible) return { excerpts: [], preferred: 0 };
  if (scope === 'throughMoment') return { excerpts: [visible], preferred: 0 };
  const lines = visible
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const paragraphs = lines.filter((line) => !SCENE_BREAK.test(line));
  if (!paragraphs.length) return { excerpts: [], preferred: 0 };
  if (scope === 'scene') {
    const end = lines.lastIndexOf(paragraphs[paragraphs.length - 1]);
    let start = end;
    while (start > 0 && !SCENE_BREAK.test(lines[start - 1])) start -= 1;
    return { excerpts: [lines.slice(start, end + 1).join('\n\n')], preferred: 0 };
  }
  if (scope === 'fragment') return { excerpts: paragraphs, preferred: paragraphs.length - 1 };

  // Only rank verbatim source sentences, never invent a scene or truncate what was chosen.
  const excerpts = paragraphs.flatMap((p) =>
    (p.match(/[^。？！?!…]+[。？！?!…]*[”」』’"]*|[。？！?!…]+/g) ?? [p])
      .map((sentence) => sentence.trim())
      .filter(Boolean),
  );
  let preferred = 0;
  let bestScore = -1;
  excerpts.forEach((sentence, index) => {
    const beat =
      /忽然|突然|蓦然|刹那|瞬间|终于|猛地|第一次|最后一次|转身|回头|抬眼|停下|一瞬|倏地/.test(
        sentence,
      );
    const motion = /推|拉|递|接|映|照|落|闪|奔|笑|泪|凝|望|握|举|抱|吻|碎|开|冲|跃|颤/.test(
      sentence,
    );
    const score = (beat ? 3 : 0) + (motion ? 2 : 0) + (/[！!]/.test(sentence) ? 1 : 0);
    if (score >= bestScore) {
      bestScore = score;
      preferred = index;
    }
  });
  return { excerpts, preferred };
}

export function selectCinemaSourceExcerpt(
  rawProse: string,
  scope: CinemaScope,
  excerptIndex?: number,
): string {
  const { excerpts, preferred } = cinemaSourceOptions(rawProse, scope);
  return excerpts[excerptIndex ?? preferred] ?? '';
}

// Keep a compact revision identifier rather than another copy of the raw text. In particular,
// text hidden by display rules must never become part of an image prompt or archive attachment.
const versions = new WeakMap<ChatTurnMessage, { text: string; swipe: number; version: string }>();
export function cinemaTurnVersion(turn: ChatTurnMessage): string {
  const { content: text, swipeIndex: swipe } = turn;
  const prior = versions.get(turn);
  if (prior && prior.text === text && prior.swipe === swipe) return prior.version;
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0;
  }
  const version = ['v1', swipe, text.length, a, b].join('.');
  versions.set(turn, { text, swipe, version });
  return version;
}

/** The caller scopes the gallery to its session. Unmatched shots remain in that gallery. */
export function matchesCinemaShotForTurn(shot: CinemaShotRecord, turn: ChatTurnMessage): boolean {
  if (shot.origin !== 'scene-shot' || shot.turnId !== turn.id || turn.role !== 'assistant') {
    return false;
  }
  const version = shot.composition?.sourceVersion;
  if (version) return version === cinemaTurnVersion(turn);

  // Older archives only kept the visible excerpt, sometimes inside the original prompt.
  // A shared sentence is insufficient evidence for choosing between two different swipes.
  const excerpt =
    shot.composition?.sourceExcerpt ||
    /【本镜原文依据[^】]*】\s*([\s\S]*?)(?=\n\n【|\n\n硬性导演守则|$)/.exec(shot.prompt)?.[1];
  if (!excerpt?.trim()) return turn.swipes.length <= 1;
  const clean = (text: string) => text.trim().replace(/\s+/g, ' ');
  const needle = clean(excerpt);
  const contains = (text: string) =>
    clean(selectCinemaSourceExcerpt(text, 'throughMoment')).includes(needle);
  return (
    contains(turn.content) &&
    !turn.swipes.some((other, index) => index !== turn.swipeIndex && contains(other))
  );
}

/**
 * Selects only cast members actually mentioned in `excerpt` or marked `present` (for scenes),
 * or the exact target cast member (for `cast-portrait`).
 */
function resolveRelevantCast(
  cast: CastDossier[],
  excerpt: string,
  portraitForCastId?: string | null,
): CastDossier[] {
  if (portraitForCastId) {
    const exact = cast.find((c) => c.id === portraitForCastId);
    return exact ? [exact] : [];
  }
  return cast.filter((c) => {
    const names = [c.name, ...c.aliases].filter(Boolean);
    const mentioned = names.some((n) => excerpt.includes(n));
    return mentioned || c.presence === 'present';
  });
}

/**
 * Builds a strict zero-OOC director prompt for either a story scene shot or a character portrait.
 * Never fabricates genre tropes or alters locked appearance/outfit attributes.
 */
export function buildZeroOocDirectorBrief(options: {
  prose: string;
  scope: CinemaScope;
  cast: CastDossier[];
  stylePreference?: string;
  stylePreset?: ImageStylePreset | null;
  promptLanguage?: ImagePromptLanguage;
  visualSheets?: readonly CharacterVisualSheet[];
  worldProfile?: WorldVisualProfile | null;
  worldGenre?: WorldVisualGenre;
  inlineTagPrompt?: string;
  excerptIndex?: number;
  framing?: CinemaFraming;
  location?: string;
  worldTitle?: string | null;
  portraitForCastId?: string | null;
}): BuiltDirectorBrief {
  const origin: 'scene-shot' | 'cast-portrait' = options.portraitForCastId
    ? 'cast-portrait'
    : 'scene-shot';
  const cleanInlinePrompt = options.inlineTagPrompt?.trim() ?? '';
  const sourceExcerpt =
    origin === 'cast-portrait'
      ? ''
      : cleanInlinePrompt || selectCinemaSourceExcerpt(options.prose, options.scope, options.excerptIndex);
  const includedCast = resolveRelevantCast(options.cast, sourceExcerpt, options.portraitForCastId);
  const lang: ImagePromptLanguage = options.promptLanguage ?? 'zh';

  const lines: string[] = [];

  if (origin === 'cast-portrait' && !includedCast.length) {
    return { prompt: '', includedCast, sourceExcerpt, scope: options.scope, origin };
  }
  if (origin === 'cast-portrait') {
    const target = includedCast[0];
    const appText = describeAppearanceCompact(target.appearance);
    lines.push(`【角色定妆照 · 严格零 OOC】`);
    if (options.worldTitle) lines.push(`作品/世界背景：《${options.worldTitle}》`);
    lines.push(`主角：${target.name}${target.roleTag ? `（${target.roleTag}）` : ''}`);
    if (appText) {
      lines.push(`人物外貌与穿搭：${appText}`);
    }
    const lock = describeAppearanceLock(target.appearance);
    if (lock) lines.push(`外貌与穿搭${lock}`);
    if (target.bio) lines.push(`人物气质参考：${target.bio}`);
    lines.push(
      '只绘制这位人物的定妆肖像，忠实还原已揭晓的外貌和衣着。背景干净，无文字水印，不添加未设定的物件或饰品。',
    );
  } else {
    lines.push(
      cleanInlinePrompt
        ? '【正文分镜指令直拍 · 严格防换脸与零 OOC】'
        : '【电影导演分镜 · 严格忠实原文与零 OOC】',
    );
    if (options.worldTitle) lines.push(`作品/世界背景：《${options.worldTitle}》`);
    if (sourceExcerpt) {
      lines.push(
        cleanInlinePrompt
          ? `【本镜分镜描述（来自正文 [img: ...] 标签）】\n${sourceExcerpt}`
          : `【本镜原文依据（只绘制已发生的可见画面，不自行加戏）】\n${sourceExcerpt}`,
      );
    }
    if (includedCast.length > 0 && !(options.visualSheets && options.visualSheets.length > 0)) {
      const castLines = includedCast.map((c) => {
        const app = describeAppearanceCompact(c.appearance);
        const lock = describeAppearanceLock(c.appearance);
        return `- ${c.name}：${app || '按原文外貌与衣着如实呈现'}${lock ? '【外貌穿搭' + lock + '】' : ''}`;
      });
      lines.push(
        `【人物外貌参考】只绘制此刻确实在镜头内的人物，不把提及、回忆、离场或画外人物画进现场。\n${castLines.join('\n')}`,
      );
    }
    lines.push(
      '硬性导演守则：严格保持原文时代背景、服饰与人物外貌一致；不擅自把人物改为无关题材装束；画面不含文字气泡或水印。',
    );
  }

  let appliedVisualNames: string[] = [];
  let sceneAdaptedNames: string[] = [];
  if (options.visualSheets && options.visualSheets.length > 0) {
    const layered = applyLayeredVisualConsistency(sourceExcerpt || lines.join('\n'), options.visualSheets, {
      explicitIds: options.portraitForCastId ? [options.portraitForCastId] : undefined,
      language: lang,
      stylePreset: options.stylePreset,
    });
    appliedVisualNames = layered.appliedNames;
    sceneAdaptedNames = layered.sceneAdaptedNames;
    if (layered.appliedNames.length > 0) {
      const injectedTail = layered.prompt.slice((sourceExcerpt || lines.join('\n')).length).replace(/^[。.,;\s]+/, '').trim();
      if (injectedTail) {
        lines.push(`【分层防换脸辨识核锁定】${injectedTail}`);
      }
    }
  }

  let appliedWorldLabel: string | null = null;
  const effectiveGenre =
    options.worldGenre ?? inferWorldVisualGenre(options.worldTitle ?? '', sourceExcerpt);
  const worldAnchored = applyWorldVisualAnchor('', effectiveGenre, options.worldProfile, lang);
  if (worldAnchored.prompt) {
    appliedWorldLabel = worldAnchored.appliedLabel;
    lines.push(`【世界观视觉锚点 · ${appliedWorldLabel ?? '自定义'}】${worldAnchored.prompt}`);
  }

  if (options.framing) {
    const framing = CINEMA_FRAMING[options.framing];
    const direction =
      origin === 'cast-portrait' ? PORTRAIT_DIRECTIONS[options.framing] : framing.direction;
    lines.push(`【景别】${framing.label}。${direction}`);
  }
  if (origin === 'scene-shot' && options.location?.trim()) {
    lines.push(`【场景地点锚点】${options.location.trim()}。如与原文有冲突，以原文为准。`);
  }
  if (options.stylePreference?.trim()) {
    lines.push(`【画面质感偏好（服从原文与外貌锁定）】${options.stylePreference.trim()}`);
  }

  let finalPrompt = lines.join('\n\n');
  if (options.stylePreset && options.stylePreset.id !== 'default') {
    finalPrompt = composeStyledImagePrompt(finalPrompt, options.stylePreset, lang);
  }

  return {
    prompt: finalPrompt,
    includedCast,
    sourceExcerpt,
    scope: options.scope,
    origin,
    appliedVisualNames,
    sceneAdaptedNames,
    appliedWorldLabel,
  };
}

/** Reuse the historical brief exactly, including its original scope, cast and scenery. */
export function buildCinemaRetakePrompt(original: CinemaShotRecord, note: string): string {
  const detail = note.trim();
  if (!detail) return original.prompt;
  return [
    original.prompt,
    '【重拍微调】' + detail,
    '仅在不改变原文事实、时代、外貌与穿搭的前提下调整本镜。任何冲突都以原文和已锁定资料为准。',
  ].join('\n\n');
}

/**
 * Stage 7C: Directed retake prompt builder supporting 6 retake actions, clean style swapping,
 * anti-face-swap identity reinforcement, and alternate moment selection.
 */
export function buildDirectedRetakePrompt(options: {
  original: CinemaShotRecord;
  action: CinemaRetakeAction;
  note?: string;
  stylePreset?: ImageStylePreset | null;
  allStylePresets?: readonly ImageStylePreset[];
  promptLanguage?: ImagePromptLanguage;
  visualSheets?: readonly CharacterVisualSheet[];
  worldProfile?: WorldVisualProfile | null;
  worldGenre?: WorldVisualGenre;
  momentExcerpt?: string;
}): {
  prompt: string;
  appliedVisualNames: string[];
  sceneAdaptedNames: string[];
  appliedWorldLabel: string | null;
} {
  const lang: ImagePromptLanguage = options.promptLanguage ?? 'zh';
  const actionMeta = CINEMA_RETAKE_ACTION_META[options.action];
  const stripped = options.allStylePresets?.length
    ? stripKnownStyleTokens(options.original.prompt, options.allStylePresets).basePrompt
    : options.original.prompt;

  const blocks: string[] = [];
  if (options.action === 'moment' && options.momentExcerpt?.trim()) {
    blocks.push(
      `【电影导演定向重拍 · 改拍本幕瞬间】\n【新选原文依据】\n${options.momentExcerpt.trim()}`,
    );
  } else {
    blocks.push(stripped);
  }

  blocks.push(`【定向重拍指令 · ${actionMeta.label}】${actionMeta.directive}`);

  let appliedVisualNames: string[] = [];
  let sceneAdaptedNames: string[] = [];
  if (options.visualSheets && options.visualSheets.length > 0) {
    const contextText =
      options.action === 'moment' && options.momentExcerpt?.trim()
        ? options.momentExcerpt.trim()
        : options.original.composition?.sourceExcerpt || stripped;
    const layered = applyLayeredVisualConsistency(contextText, options.visualSheets, {
      explicitIds:
        options.action === 'correctIdentity' ? options.original.targetCastIds : undefined,
      language: lang,
      stylePreset: options.stylePreset,
    });
    appliedVisualNames = layered.appliedNames;
    sceneAdaptedNames = layered.sceneAdaptedNames;
    if (layered.appliedNames.length > 0) {
      const injectedTail = layered.prompt.slice(contextText.length).replace(/^[。.,;\s]+/, '').trim();
      if (injectedTail) {
        blocks.push(
          options.action === 'correctIdentity'
            ? `【强制防换脸辨识核校准】${injectedTail}`
            : `【分层人物视觉锚点】${injectedTail}`,
        );
      }
    }
  }

  let appliedWorldLabel: string | null = null;
  if (options.worldProfile && options.worldGenre) {
    const worldAnchored = applyWorldVisualAnchor('', options.worldGenre, options.worldProfile, lang);
    if (worldAnchored.prompt && !stripped.includes(worldAnchored.prompt)) {
      appliedWorldLabel = worldAnchored.appliedLabel;
      blocks.push(`【世界观视觉锚点 · ${appliedWorldLabel ?? '自定义'}】${worldAnchored.prompt}`);
    }
  }

  const detail = options.note?.trim();
  if (detail) {
    blocks.push(`【导演补充说明】${detail}`);
  }
  blocks.push(
    '仅在不违背原文事实与已锁定人物辨识核的前提下完成本次重拍，原图保留在版本列表。',
  );

  let finalPrompt = blocks.join('\n\n');
  if (options.stylePreset && options.stylePreset.id !== 'default') {
    finalPrompt = composeStyledImagePrompt(finalPrompt, options.stylePreset, lang);
  }

  return {
    prompt: finalPrompt,
    appliedVisualNames,
    sceneAdaptedNames,
    appliedWorldLabel,
  };
}

/** A re-shoot from the gallery belongs to the photographed text, even after a swipe or edit. */
export function buildCinemaRetakeComposition(
  original: CinemaShotRecord,
  note: string,
  fallbackSize: CinemaDirectorConfig['imageSize'],
  extra?: {
    retakeAction?: CinemaRetakeAction;
    stylePresetId?: string;
    sourceExcerpt?: string;
  },
): CinemaComposition {
  const prior: CinemaComposition = original.composition ?? {
    imageSize: fallbackSize,
    framing: 'medium',
    location: '',
    sourceExcerpt: '',
    stylePreference: '',
  };
  return {
    ...prior,
    ...(extra?.sourceExcerpt !== undefined ? { sourceExcerpt: extra.sourceExcerpt } : {}),
    ...(extra?.stylePresetId !== undefined ? { stylePresetId: extra.stylePresetId } : {}),
    ...(extra?.retakeAction !== undefined ? { retakeAction: extra.retakeAction } : {}),
    retakeOf: original.id,
    retakeNote: note.trim() || undefined,
  };
}

export class CinemaError extends Error {}

// Decode without depending on a particular platform's Base64 globals or Node's Buffer.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const base64Values = new Int16Array(128).fill(-1);
for (let i = 0; i < alphabet.length; i += 1) base64Values[alphabet.charCodeAt(i)] = i;
function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
    .replace(/={1,2}$/, '');
  const invalid = '图片编码不完整，请检查服务返回的 b64_json。';
  if (!clean || clean.length % 4 === 1) throw new CinemaError(invalid);
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let carry = 0;
  let position = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    const digit = base64Values[code];
    if (digit === undefined || digit < 0) throw new CinemaError(invalid);
    carry = (carry << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[position++] = (carry >>> bits) & 255;
    }
  }
  return out;
}

/** Gallery exports also use the byte signature, never a MIME string supplied by a ZIP. */
export function cinemaImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  ) {
    return 'image/webp';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  throw new CinemaError('无法识别图像格式，请检查原图或生图服务。');
}

export function buildCinemaImageBody(model: string, prompt: string, size: string) {
  return { model, prompt, n: 1, size, response_format: 'b64_json' };
}

/**
 * Calls an OpenAI-compatible `/images/generations` endpoint via `StreamHttpPort` (zero CORS on native).
 */
export async function generateDirectorImageBytes(options: {
  http: StreamHttpPort;
  profile: ModelProfile;
  apiKey: string | null;
  prompt: string;
  size?: string;
  onHandle?: (handle: StreamHttpHandle) => void;
  onDispatch?: () => void;
  current?: () => boolean;
}): Promise<{ bytes: Uint8Array; mimeType: string; revisedPrompt?: string }> {
  const { http, profile, apiKey, prompt, size = '1024x1024' } = options;
  const norm = normalizeEndpointUrl(profile.baseUrl);
  if (!norm.ok) throw new CinemaError(norm.message);
  if (!profile.enabled || profile.provider !== 'openai' || !profile.model.trim()) {
    throw new CinemaError('请选择已启用且支持生图的 OpenAI 兼容路线。');
  }
  if (!prompt.trim()) throw new CinemaError('缺少可用的镜头描述。');
  if (!isCleartextApproved(norm.endpoint, profile.approvedCleartextBaseUrl)) {
    throw new CinemaError('请在设置中核对并确认这条明文 HTTP 生图路线。');
  }

  const url = deriveOpenAIImagesUrl(norm.endpoint.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  let statusCode = 0;
  let bodyText = '';
  let failed = false;
  if (options.current && !options.current()) throw new CinemaError('拍摄已取消。');
  options.onDispatch?.();
  const handle = await http.startStream(
    {
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(buildCinemaImageBody(profile.model, prompt, size)),
      timeoutMs: 120_000,
    },
    {
      onOpen: (ev) => {
        statusCode = ev.status;
      },
      onChunk: (chunk) => {
        if (!options.current || options.current()) bodyText += chunk;
      },
      onError: () => {
        failed = true;
      },
    },
  );
  if (options.current && !options.current()) {
    void handle.completed.catch(() => undefined);
    await handle.abort().catch(() => undefined);
    throw new CinemaError('拍摄已取消。');
  }
  options.onHandle?.(handle);
  await handle.completed;
  if (options.current && !options.current()) throw new CinemaError('拍摄已取消。');
  if (failed) throw new CinemaError('生图连接中断，请检查网络和服务状态。');
  if (statusCode < 200 || statusCode >= 300) {
    throw new CinemaError(`生图接口返回 HTTP ${statusCode}，请检查模型、凭据和画幅。`);
  }

  let first: { b64_json?: string; url?: string; revised_prompt?: string } | undefined;
  try {
    first = JSON.parse(bodyText)?.data?.[0];
  } catch {
    throw new CinemaError('图片响应不是完整的 JSON，请检查模型服务。');
  }
  if (!first) {
    throw new CinemaError('生图接口未返回有效图片数据，请检查响应格式。');
  }

  const encoded = first.b64_json || (first.url?.startsWith('data:') ? first.url : '');
  if (encoded) {
    const bytes = base64ToUint8Array(encoded);
    return {
      bytes,
      mimeType: cinemaImageMime(bytes),
      revisedPrompt: first.revised_prompt,
    };
  }

  throw new CinemaError('没有收到图片数据。请使用返回 b64_json 的服务，不会自动访问外链。');
}

const CINEMA_COL = 'cinema_shots';

function isGalleryPath(path: string) {
  return (
    typeof path === 'string' &&
    path.startsWith('cinema/') &&
    !path.includes('\\') &&
    path.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

// A fork owns its own gallery row. The immutable file and thumbnail can be shared without
// retaining other candidates, the old session's private prompt, or its story metadata.
function missingPortraitReferences(
  sessions: readonly TheaterSession[],
  shots: readonly CinemaShotRecord[],
): CinemaShotRecord[] {
  const byPath = new Map<string, CinemaShotRecord[]>();
  for (const shot of shots) {
    if (shot.origin !== 'cast-portrait' || !isGalleryPath(shot.filePath)) continue;
    const group = byPath.get(shot.filePath) ?? [];
    group.push(shot);
    byPath.set(shot.filePath, group);
  }
  const result: CinemaShotRecord[] = [];
  for (const session of sessions) {
    if (!session.parentSessionId) continue;
    for (const person of session.castDossiers ?? []) {
      const path = person.portraitFilePath;
      if (!path) continue;
      const photos = byPath.get(path)?.filter((shot) => shot.targetCastIds?.includes(person.id));
      if (!photos?.length || photos.some((shot) => shot.sessionId === session.id)) continue;
      // A pre-upgrade fork may still point to a grandparent's adopted portrait.
      const original =
        photos.find((shot) => shot.sessionId === session.parentSessionId) ?? photos[0];
      result.push({
        id: 'shot_ref_' + JSON.stringify([session.id, person.id, path]),
        sessionId: session.id,
        origin: 'cast-portrait',
        turnId: null,
        turnSequence: null,
        scope: original.scope,
        targetCastIds: [person.id],
        targetCastNames: [person.name],
        prompt: '分叉时沿用的人物定妆照。',
        filePath: path,
        mimeType: original.mimeType,
        byteSize: original.byteSize,
        pixelSize: original.pixelSize,
        createdAt: original.createdAt,
        previewPath: original.previewPath,
        previewMimeType: original.previewMimeType,
        imported: original.imported,
      });
    }
  }
  return result;
}

/** Keep all variants in live galleries, plus adopted references missing in older forks. */
export function reachableCinemaShots(
  sessions: readonly TheaterSession[],
  shots: readonly CinemaShotRecord[],
): CinemaShotRecord[] {
  const ids = new Set(sessions.map((s) => s.id));
  return [
    ...shots.filter((shot) => ids.has(shot.sessionId) && isGalleryPath(shot.filePath)),
    ...missingPortraitReferences(sessions, shots),
  ];
}

/**
 * Originals and optional compact previews live in private storage. The manifest only
 * requires the original, so old archives and ZIP roundtrips can still render previews.
 */
export class CinemaGalleryStore {
  constructor(
    private readonly storage: StoragePort,
    private readonly files: FilePort,
  ) {}

  async listShots(sessionId?: string): Promise<CinemaShotRecord[]> {
    const rows = await this.storage.list(CINEMA_COL);
    const all = rows.map((r) => r.payload as unknown as CinemaShotRecord);
    return (sessionId ? all.filter((s) => s.sessionId === sessionId) : all).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  async inheritAdoptedPortraits(
    parent: TheaterSession,
    child: TheaterSession,
  ): Promise<TheaterSession> {
    if (child.parentSessionId !== parent.id || parent.id === child.id) {
      throw new CinemaError('分支来源已变化，请重新核对存档。');
    }
    const adopted = new Map(
      parent.castDossiers?.map((person) => [person.id, person.portraitFilePath] as const),
    );
    const people = child.castDossiers?.filter(
      (p) => p.portraitFilePath && adopted.get(p.id) === p.portraitFilePath,
    );
    if (!people?.length) return child;
    const references = missingPortraitReferences(
      [{ ...child, castDossiers: people }],
      await this.listShots(),
    );
    const created: string[] = [];
    try {
      for (const row of references) {
        await this.storage.put(CINEMA_COL, row.id, row as unknown as Record<string, unknown>);
        created.push(row.id);
      }
      return child;
    } catch (err) {
      // Roll back only this attempt's rows. No shared image file is touched.
      await Promise.all(
        created.map((id) => this.storage.remove(CINEMA_COL, id).catch(() => undefined)),
      );
      throw err;
    }
  }

  async saveShot(input: {
    sessionId: string;
    turnId: string | null;
    turnSequence: number | null;
    origin: 'scene-shot' | 'cast-portrait';
    scope: CinemaScope;
    targetCastIds: string[];
    targetCastNames: string[];
    prompt: string;
    bytes: Uint8Array;
    mimeType: string;
    pixelSize?: CinemaShotRecord['pixelSize'];
    preview?: { bytes: Uint8Array; mimeType: string };
    composition?: CinemaComposition;
    imported?: boolean;
    current?: () => boolean;
  }): Promise<CinemaShotRecord> {
    const now = Date.now();
    const id = `shot_${now}_${Math.random().toString(36).slice(2)}`;
    const ext =
      input.mimeType.includes('jpeg') || input.mimeType.includes('jpg')
        ? 'jpg'
        : input.mimeType.includes('webp')
          ? 'webp'
          : input.mimeType.includes('gif')
            ? 'gif'
            : 'png';
    const directory = 'cinema/' + encodeURIComponent(input.sessionId);
    const filePath = `${directory}/${id}.${ext}`;
    if (!isGalleryPath(filePath)) throw new CinemaError('存档目录异常，无法保存图片。');
    const previewPath = `${directory}/${id}.preview.jpg`;

    const record: CinemaShotRecord = {
      id,
      sessionId: input.sessionId,
      turnId: input.turnId,
      turnSequence: input.turnSequence,
      origin: input.origin,
      scope: input.scope,
      targetCastIds: [...input.targetCastIds],
      targetCastNames: [...input.targetCastNames],
      prompt: input.prompt,
      filePath,
      mimeType: input.mimeType,
      byteSize: input.bytes.byteLength,
      pixelSize: input.pixelSize,
      createdAt: now,
      composition: input.composition,
      imported: input.imported,
    };

    const assertCurrent = () => {
      if (input.current && !input.current()) throw new CinemaError('本次拍摄已取消。');
    };
    assertCurrent();
    try {
      await this.files.writeBytes(filePath, input.bytes, input.mimeType);
      assertCurrent();
      if (input.preview && input.preview.bytes.byteLength < input.bytes.byteLength) {
        try {
          await this.files.writeBytes(previewPath, input.preview.bytes, input.preview.mimeType);
          record.previewPath = previewPath;
          record.previewMimeType = input.preview.mimeType;
        } catch {
          // An optional thumbnail must never cost the user a successfully generated image.
          await this.files.remove(previewPath).catch(() => undefined);
        }
      }
      assertCurrent();
      await this.storage.put(CINEMA_COL, id, record as unknown as Record<string, unknown>);
      if (input.current && !input.current()) {
        await this.storage.remove(CINEMA_COL, id);
        throw new CinemaError('本次拍摄已取消。');
      }
      return record;
    } catch (err) {
      await this.files.remove(filePath).catch(() => undefined);
      if (record.previewPath) await this.files.remove(record.previewPath).catch(() => undefined);
      throw err;
    }
  }

  async readShotBytes(record: Pick<CinemaShotRecord, 'filePath'>): Promise<Uint8Array | null> {
    if (!isGalleryPath(record.filePath)) return null;
    return this.files.readBytes(record.filePath);
  }

  async readPreview(
    record: CinemaShotRecord,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    if (record.previewPath && isGalleryPath(record.previewPath)) {
      const preview = await this.files.readBytes(record.previewPath).catch(() => null);
      if (preview) return { bytes: preview, mimeType: record.previewMimeType || 'image/jpeg' };
    }
    const bytes = await this.readShotBytes(record);
    return bytes ? { bytes, mimeType: record.mimeType } : null;
  }

  async deleteShot(
    record: Pick<CinemaShotRecord, 'id' | 'filePath' | 'previewPath'>,
  ): Promise<void> {
    await this.storage.remove(CINEMA_COL, record.id);
    const remaining = await this.listShots();
    for (const path of [record.filePath, record.previewPath]) {
      if (!path || !isGalleryPath(path)) continue;
      if (remaining.some((shot) => shot.filePath === path || shot.previewPath === path)) continue;
      await this.files.remove(path);
    }
  }
}
