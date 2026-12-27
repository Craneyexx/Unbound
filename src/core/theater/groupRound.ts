/**
 * Multi-Cast Group Round Scheduler (Stage 7C).
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero arbitrary participant caps).
 * Ported cleanly from YueJing's `StoryGroupRound.swift` and extended with:
 * - Sequential (`sequential`), Random Shuffle (`random`), and Directed Roster (`directed`) modes.
 * - First-step-only player action consumption (subsequent speakers never duplicate user text).
 * - Strict branch/turn-count verification before advancing (`canAdvanceGroupRound` & `acceptGroupRoundStep`),
 *   so switching branches, editing history, or aborting safely pauses the round.
 */

import { canSpeak, type CastDossier } from './castDossier.js';
import type { TheaterSession } from './sessionStore.js';

export type GroupRoundMode = 'sequential' | 'random' | 'directed';

export const GROUP_ROUND_MODE_META: Record<
  GroupRoundMode,
  { label: string; detail: string }
> = {
  sequential: {
    label: '顺序接龙',
    detail: '按下方排定的顺序依次发言，每人一轮，后发言者能看到前面已落盘的回复。',
  },
  random: {
    label: '随机轮次',
    detail: '对所选在场角色洗牌生成本轮不重复发言顺序，适合群像突发互动。',
  },
  directed: {
    label: '点名排程',
    detail: '自由编排精确发言队列（支持同一角色在同轮多次接话或插话）。',
  },
};

export interface GroupRoundQueueItem {
  castId: string;
  name: string;
}

export interface GroupRoundStep {
  roundId: string;
  castId: string;
  name: string;
  position: number;
  total: number;
  /** Only populated on the first step if the player opted to send their draft action first. */
  playerAction: string | null;
}

export interface GroupRoundState {
  id: string;
  sessionId: string;
  mode: GroupRoundMode;
  queue: GroupRoundQueueItem[];
  completedCount: number;
  firstAction: string | null;
  autoAdvance: boolean;
  paused: boolean;
  expectedTurnCount: number;
  expectedLastTurnId: string | null;
  createdAt: number;
}

/**
 * Deterministic Fisher-Yates shuffle when a seed/rng is supplied (for reproducible tests & UI preview).
 */
export function shuffleQueueItems<T>(
  items: readonly T[],
  rng: () => number = Math.random,
): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function createGroupRound(params: {
  session: TheaterSession;
  mode: GroupRoundMode;
  orderedCastIds: readonly string[];
  firstAction?: string | null;
  autoAdvance?: boolean;
  rng?: () => number;
}): GroupRoundState {
  const { session, mode, orderedCastIds, firstAction, autoAdvance = false, rng } = params;
  if (!orderedCastIds.length) {
    throw new Error('请至少选择 1 位在场角色参与本轮群聊。');
  }

  const presentMap = new Map<string, CastDossier>();
  for (const person of session.castDossiers ?? []) {
    if (canSpeak(person)) {
      presentMap.set(person.id, person);
    }
  }

  const resolved: GroupRoundQueueItem[] = [];
  const seen = new Set<string>();
  for (const id of orderedCastIds) {
    const member = presentMap.get(id);
    if (!member) {
      throw new Error('所选名单中包含已离场或不可发言的角色，请重新核对。');
    }
    if (mode !== 'directed' && seen.has(id)) {
      continue;
    }
    seen.add(id);
    resolved.push({ castId: member.id, name: member.name });
  }

  if (resolved.length === 0) {
    throw new Error('当前没有可发言的在场角色。');
  }

  const queue = mode === 'random' ? shuffleQueueItems(resolved, rng) : resolved;
  const trimmedAction = firstAction?.trim() || null;
  const lastTurn = session.messages[session.messages.length - 1];

  return {
    id: `ground_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sessionId: session.id,
    mode,
    queue,
    completedCount: 0,
    firstAction: trimmedAction,
    autoAdvance,
    paused: false,
    expectedTurnCount: session.messages.length,
    expectedLastTurnId: lastTurn?.id ?? null,
    createdAt: Date.now(),
  };
}

export function isGroupRoundComplete(round: GroupRoundState): boolean {
  return round.completedCount >= round.queue.length;
}

export function getNextGroupRoundStep(round: GroupRoundState): GroupRoundStep | null {
  if (isGroupRoundComplete(round)) return null;
  const item = round.queue[round.completedCount];
  if (!item) return null;
  return {
    roundId: round.id,
    castId: item.castId,
    name: item.name,
    position: round.completedCount + 1,
    total: round.queue.length,
    playerAction: round.completedCount === 0 ? round.firstAction : null,
  };
}

export function canAdvanceGroupRound(
  round: GroupRoundState,
  session: TheaterSession | null | undefined,
): boolean {
  if (!session || isGroupRoundComplete(round)) return false;
  if (session.id !== round.sessionId) return false;
  if (session.messages.length !== round.expectedTurnCount) return false;
  const lastId = session.messages[session.messages.length - 1]?.id ?? null;
  if (lastId !== round.expectedLastTurnId) return false;
  const next = getNextGroupRoundStep(round);
  if (!next) return false;
  const member = (session.castDossiers ?? []).find((c) => c.id === next.castId);
  return Boolean(member && canSpeak(member));
}

/**
 * Advances the round ONLY after verifying the expected turn was durably appended to the same session.
 */
export function acceptGroupRoundStep(
  round: GroupRoundState,
  step: GroupRoundStep,
  updatedSession: TheaterSession,
  insertedAssistantTurnId: string,
): GroupRoundState {
  const expected = getNextGroupRoundStep(round);
  if (!expected || expected.roundId !== step.roundId || expected.position !== step.position) {
    throw new Error('群聊轮次状态已过期，已自动暂停。');
  }
  if (updatedSession.id !== round.sessionId) {
    throw new Error('已切换故事分支，群聊轮次已自动暂停。');
  }
  const minDelta = step.playerAction ? 2 : 1;
  if (updatedSession.messages.length < round.expectedTurnCount + minDelta) {
    throw new Error('未检测到新落盘的回复，群聊轮次已暂停。');
  }
  const last = updatedSession.messages[updatedSession.messages.length - 1];
  if (!last || last.id !== insertedAssistantTurnId || last.role !== 'assistant') {
    throw new Error('最新回复与本轮预期不符，群聊轮次已暂停。');
  }

  return {
    ...round,
    completedCount: round.completedCount + 1,
    expectedTurnCount: updatedSession.messages.length,
    expectedLastTurnId: last.id,
  };
}

export function pauseGroupRound(round: GroupRoundState): GroupRoundState {
  return { ...round, paused: true, autoAdvance: false };
}

export function skipGroupRoundStep(round: GroupRoundState): GroupRoundState {
  if (isGroupRoundComplete(round)) return round;
  return { ...round, completedCount: round.completedCount + 1 };
}
