/**
 * Multi-Cast Group Theater Speaker Routing & Prompt Focus.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports).
 * Enables addressing a specific present Cast Dossier member or cycling speakers in turn
 * while respecting each character's locked appearance, outfit, and private knowledge.
 */

import {
  canSpeak,
  describeAppearanceCompact,
  describeAppearanceLock,
  type CastDossier,
} from './castDossier.js';

export function getPresentCastMembers(cast: CastDossier[] | undefined): CastDossier[] {
  if (!cast || cast.length === 0) return [];
  return cast.filter(canSpeak);
}

/**
 * Cycles to the next present cast member (for one-tap "轮流接戏").
 */
export function pickNextGroupSpeakerId(
  cast: CastDossier[] | undefined,
  currentSpeakerId: string | null | undefined,
): string | null {
  const present = getPresentCastMembers(cast);
  if (present.length === 0) return null;
  if (!currentSpeakerId) return present[0].id;
  const idx = present.findIndex((c) => c.id === currentSpeakerId);
  if (idx === -1) return present[0].id;
  return present[(idx + 1) % present.length].id;
}

/**
 * Formats a focused speaker directive when the user explicitly addresses a cast member on stage.
 */
export function formatFocusedSpeakerPromptBlock(
  cast: CastDossier[] | undefined,
  activeSpeakerCastId: string | null | undefined,
): string {
  if (!activeSpeakerCastId || !cast || cast.length === 0) return '';
  const speaker = cast.find((c) => c.id === activeSpeakerCastId);
  if (!speaker || !canSpeak(speaker)) return '';

  const lines: string[] = [
    `【群聊舞台 · 本轮指定主讲角色：${speaker.name}${speaker.roleTag ? `（${speaker.roleTag}）` : ''}】`,
    `请以「${speaker.name}」为本幕主要回应视角，严格保持其性格、口吻、立场与已知情报边界；其余在场角色可自然配合，不可让不在场角色凭空现身或知晓未亲历的秘密。`,
  ];
  const app = describeAppearanceCompact(speaker.appearance);
  if (app) {
    const lock = describeAppearanceLock(speaker.appearance);
    lines.push(`该角色外貌穿搭${lock ? '（' + lock + '）' : ''}：${app}`);
  }
  return lines.join('\n');
}
