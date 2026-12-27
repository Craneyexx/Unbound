/**
 * Stage 7B — Supporting Cast Dynamic Favorability & Bond History Logic (Pure TS).
 *
 * Clean TypeScript port of YueJing's `StoryFavorabilityTier` & `StoryFavorabilityShiftSignal`:
 * - 6-tier favorability ladder (敌对 → 戒备 → 陌生 → 友善 → 信任 → 亲密)
 * - Structured bond shift history strictly isolated to each session/branch
 * - Anti-OOC prompt formatting (omitted in pureTavernMode by caller)
 * - Zero React/DOM/Capacitor/Three.js imports and zero arbitrary business caps
 */

import type { CastDossier } from './castDossier.js';

export type FavorabilityTier =
  | 'hostile'
  | 'wary'
  | 'stranger'
  | 'friendly'
  | 'trusted'
  | 'intimate';

export type FavorabilityTone = 'danger' | 'warn' | 'neutral' | 'jade' | 'accent' | 'gold';

export interface FavorabilityTierMeta {
  id: FavorabilityTier;
  level: number;
  displayTitle: string;
  promptDescription: string;
  tone: FavorabilityTone;
}

export const FAVORABILITY_TIER_ORDER: readonly FavorabilityTier[] = [
  'hostile',
  'wary',
  'stranger',
  'friendly',
  'trusted',
  'intimate',
] as const;

export const FAVORABILITY_TIER_META: Record<FavorabilityTier, FavorabilityTierMeta> = {
  hostile: {
    id: 'hostile',
    level: 0,
    displayTitle: '敌对',
    promptDescription: '主动抵触对方，不愿配合甚至暗中设防或反制',
    tone: 'danger',
  },
  wary: {
    id: 'wary',
    level: 1,
    displayTitle: '戒备',
    promptDescription: '保持明显距离，言辞谨慎试探，不轻信对方说辞',
    tone: 'warn',
  },
  stranger: {
    id: 'stranger',
    level: 2,
    displayTitle: '陌生',
    promptDescription: '尚未建立交情，以常理礼数或处境立场应对',
    tone: 'neutral',
  },
  friendly: {
    id: 'friendly',
    level: 3,
    displayTitle: '友善',
    promptDescription: '愿意自然交谈，并在力所能及的范围内提供帮助',
    tone: 'jade',
  },
  trusted: {
    id: 'trusted',
    level: 4,
    displayTitle: '信任',
    promptDescription: '愿意托付要事、共享关键线索，关键时刻会站在对方一边',
    tone: 'accent',
  },
  intimate: {
    id: 'intimate',
    level: 5,
    displayTitle: '亲密',
    promptDescription: '彼此深厚亲近，真切关切对方安危与心意',
    tone: 'gold',
  },
};

export interface FavorabilityShiftRecord {
  id: string;
  previousTier: FavorabilityTier;
  currentTier: FavorabilityTier;
  reason: string;
  impression: string;
  turnIndex: number;
  createdAt: number;
}

export function isFavorabilityTier(value: unknown): value is FavorabilityTier {
  return (
    value === 'hostile' ||
    value === 'wary' ||
    value === 'stranger' ||
    value === 'friendly' ||
    value === 'trusted' ||
    value === 'intimate'
  );
}

export function getCastFavorabilityTier(
  person: Pick<CastDossier, 'favorabilityTier'>,
): FavorabilityTier {
  return isFavorabilityTier(person.favorabilityTier) ? person.favorabilityTier : 'stranger';
}

export function stepFavorabilityTier(
  current: FavorabilityTier,
  delta: number,
): FavorabilityTier {
  const idx = FAVORABILITY_TIER_ORDER.indexOf(current);
  const base = idx < 0 ? 2 : idx;
  const next = Math.max(0, Math.min(FAVORABILITY_TIER_ORDER.length - 1, base + Math.round(delta)));
  return FAVORABILITY_TIER_ORDER[next];
}

export function compareFavorabilityTiers(a: FavorabilityTier, b: FavorabilityTier): number {
  return FAVORABILITY_TIER_META[a].level - FAVORABILITY_TIER_META[b].level;
}

export function describeFavorabilityDelta(
  previous: FavorabilityTier,
  current: FavorabilityTier,
): string {
  const diff = compareFavorabilityTiers(current, previous);
  if (diff > 0) return `升温（${FAVORABILITY_TIER_META[previous].displayTitle} → ${FAVORABILITY_TIER_META[current].displayTitle}）`;
  if (diff < 0) return `降温（${FAVORABILITY_TIER_META[previous].displayTitle} → ${FAVORABILITY_TIER_META[current].displayTitle}）`;
  return `维持「${FAVORABILITY_TIER_META[current].displayTitle}」`;
}

export function getRecentBondShift(
  person: Pick<CastDossier, 'bondHistory'>,
): FavorabilityShiftRecord | null {
  const list = person.bondHistory;
  if (!list || list.length === 0) return null;
  return list[0] ?? null;
}

export interface ApplyBondShiftInput {
  nextTier: FavorabilityTier;
  reason?: string;
  impression?: string;
  turnIndex?: number;
  now?: number;
}

/**
 * Applies a dynamic favorability & bond update to a supporting character dossier.
 * Prepends a chronological shift record without arbitrary truncation.
 */
export function applyCastBondShift(
  person: CastDossier,
  input: ApplyBondShiftInput,
): CastDossier {
  const prevTier = getCastFavorabilityTier(person);
  const nextTier = input.nextTier;
  const cleanReason = (input.reason ?? '').trim();
  const cleanImpression =
    input.impression !== undefined
      ? input.impression.trim()
      : (person.favorabilityImpression ?? '').trim();
  const turnIndex = Math.max(0, Math.floor(input.turnIndex ?? person.favorabilityUpdatedAtTurn ?? 0));
  const now = input.now ?? Date.now();

  const tierChanged = prevTier !== nextTier;
  const impressionChanged = cleanImpression !== (person.favorabilityImpression ?? '').trim();
  const hasExplicitNote = cleanReason.length > 0;

  if (!tierChanged && !impressionChanged && !hasExplicitNote) {
    return person;
  }

  const existingHistory = Array.isArray(person.bondHistory) ? person.bondHistory : [];
  const shouldRecordShift = tierChanged || hasExplicitNote || impressionChanged;
  const nextRecord: FavorabilityShiftRecord | null = shouldRecordShift
    ? {
        id: `bond_${now}_${Math.random().toString(36).slice(2, 6)}`,
        previousTier: prevTier,
        currentTier: nextTier,
        reason:
          cleanReason ||
          (tierChanged
            ? describeFavorabilityDelta(prevTier, nextTier)
            : '更新对主角的当前印象'),
        impression: cleanImpression,
        turnIndex,
        createdAt: now,
      }
    : null;

  return {
    ...person,
    favorabilityTier: nextTier,
    favorabilityImpression: cleanImpression,
    favorabilityReason: cleanReason || person.favorabilityReason || '',
    favorabilityUpdatedAtTurn: turnIndex,
    bondHistory: nextRecord ? [nextRecord, ...existingHistory] : existingHistory,
    updatedAt: now,
  };
}

/**
 * Removes a single bond shift entry (e.g., player manual cleanup) without disturbing other history.
 */
export function removeCastBondHistoryEntry(
  person: CastDossier,
  recordId: string,
): CastDossier {
  const existing = person.bondHistory ?? [];
  const filtered = existing.filter((item) => item.id !== recordId);
  if (filtered.length === existing.length) return person;
  return {
    ...person,
    bondHistory: filtered,
    updatedAt: Date.now(),
  };
}

/**
 * Formats a concise anti-OOC prompt line describing this character's current bond toward the protagonist.
 * Returns empty string if the character is still at default neutral stranger with no impression/history.
 */
export function formatCastBondPromptLine(person: CastDossier): string {
  const tier = getCastFavorabilityTier(person);
  const impression = (person.favorabilityImpression ?? '').trim();
  const reason = (person.favorabilityReason ?? '').trim();
  const latest = getRecentBondShift(person);

  if (tier === 'stranger' && !impression && !reason && !latest) {
    return '';
  }

  const meta = FAVORABILITY_TIER_META[tier];
  const parts: string[] = [`${meta.displayTitle}（${meta.promptDescription}）`];
  if (impression) parts.push(`当前印象：${impression}`);
  const note = reason || latest?.reason || '';
  if (note) {
    const turnTag = (person.favorabilityUpdatedAtTurn ?? latest?.turnIndex ?? 0) > 0
      ? `第 ${person.favorabilityUpdatedAtTurn || latest?.turnIndex} 幕`
      : '';
    parts.push(`近期变动${turnTag ? `（${turnTag}）` : ''}：${note}`);
  }
  return parts.join('；');
}
