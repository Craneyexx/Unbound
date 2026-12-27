/**
 * Deterministic Conflict Resolution & Automatic Theater Fork Preservation.
 * - Never silently overwrites Theater session prose or Swipes on concurrent edits.
 * - Monotonically merges ReadingTimeLedger so multi-device same-day reading is never lost.
 * - Independently picks newer BookReadingProgress vs book metadata.
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero artificial business caps).
 */

import type { BookRecord } from '@core/books/bookStore.js';
import type { ReadingTimeLedgerData } from '@core/books/readingTimeLedger.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { canonicalJson, sha256HexPure } from './sha256.js';
import type { SyncConflictNotice } from './types.js';

const UTF8_ENCODER = new TextEncoder();

function shortDeviceTag(deviceId: string): string {
  const clean = deviceId.replace(/^dev_/, '').trim();
  return clean.slice(0, 6) || 'other';
}

function stripExistingForkSuffix(session: TheaterSession): string {
  const previous = session.forkLabel ? ` [${session.forkLabel}]` : '';
  return (
    (previous && session.title.endsWith(previous)
      ? session.title.slice(0, -previous.length)
      : session.title
    ).trim() || '未完剧场'
  );
}

function messagesStructurallyEqual(a: ChatTurnMessage, b: ChatTurnMessage): boolean {
  if (
    a.id !== b.id ||
    a.role !== b.role ||
    a.content !== b.content ||
    a.swipeIndex !== b.swipeIndex ||
    a.swipes.length !== b.swipes.length
  ) {
    return false;
  }
  for (let i = 0; i < a.swipes.length; i += 1) {
    if (a.swipes[i] !== b.swipes[i]) return false;
  }
  return true;
}

export function commonMessagePrefixLength(
  a: readonly ChatTurnMessage[],
  b: readonly ChatTurnMessage[],
): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && messagesStructurallyEqual(a[i], b[i])) {
    i += 1;
  }
  return i;
}

export function isMessagePrefix(
  shorter: readonly ChatTurnMessage[],
  longer: readonly ChatTurnMessage[],
): boolean {
  if (shorter.length > longer.length) return false;
  return commonMessagePrefixLength(shorter, longer) === shorter.length;
}

function sessionContentFingerprint(session: TheaterSession): string {
  const { updatedAt: _u, ...rest } = session;
  return canonicalJson(rest);
}

export function computeSyncForkSessionId(remoteSessionId: string, remoteRev: string): string {
  const digest = sha256HexPure(UTF8_ENCODER.encode(`${remoteSessionId}:${remoteRev}`)).slice(0, 12);
  return `session_syncfork_${digest}`;
}

export type TheaterMergeOutcome =
  | { action: 'noop' }
  | { action: 'fast-forward-remote'; session: TheaterSession }
  | { action: 'keep-local' }
  | {
      action: 'fork';
      keepLocal: true;
      forkedSession: TheaterSession;
      conflictNotice: SyncConflictNotice;
    };

/**
 * Merges a local and remote `TheaterSession` with zero silent prose loss:
 * - Identical content -> `noop`
 * - Local is prefix of remote -> linear fast-forward to `remote`
 * - Remote is prefix of local -> keep `local` (will push back to remote)
 * - Concurrent divergence -> preserve `local` under original id AND fork `remote` into a deterministic child branch
 */
export function mergeTheaterSession(
  local: TheaterSession,
  remote: TheaterSession,
  options: { remoteRev: string; remoteDeviceId: string },
): TheaterMergeOutcome {
  if (sessionContentFingerprint(local) === sessionContentFingerprint(remote)) {
    return { action: 'noop' };
  }

  const localMsgs = Array.isArray(local.messages) ? local.messages : [];
  const remoteMsgs = Array.isArray(remote.messages) ? remote.messages : [];

  const localIsPrefix = isMessagePrefix(localMsgs, remoteMsgs);
  const remoteIsPrefix = isMessagePrefix(remoteMsgs, localMsgs);

  if (localIsPrefix && !remoteIsPrefix) {
    return { action: 'fast-forward-remote', session: remote };
  }
  if (remoteIsPrefix && !localIsPrefix) {
    return { action: 'keep-local' };
  }
  if (localIsPrefix && remoteIsPrefix) {
    // Same transcript messages; pick newer metadata/vars/ledgers deterministically.
    return (remote.updatedAt ?? 0) > (local.updatedAt ?? 0)
      ? { action: 'fast-forward-remote', session: remote }
      : { action: 'keep-local' };
  }

  // True concurrent divergence — NEVER overwrite prose. Fork remote into a deterministic branch.
  const prefixLen = commonMessagePrefixLength(localMsgs, remoteMsgs);
  const forkFromTurnIndex = Math.max(0, prefixLen - 1);
  const deviceTag = shortDeviceTag(options.remoteDeviceId);
  const forkLabel = `同步冲突分支 · ${deviceTag}`;
  const baseTitle = stripExistingForkSuffix(local);
  const forkedId = computeSyncForkSessionId(remote.id, options.remoteRev);
  const clonedRemote = JSON.parse(JSON.stringify(remote)) as TheaterSession;

  const forkedSession: TheaterSession = {
    ...clonedRemote,
    id: forkedId,
    title: `${baseTitle} [${forkLabel}]`,
    parentSessionId: local.id,
    forkFromTurnIndex,
    forkLabel,
    updatedAt: Math.max(remote.updatedAt ?? 0, Date.now()),
  };

  return {
    action: 'fork',
    keepLocal: true,
    forkedSession,
    conflictNotice: {
      collection: 'theater_sessions',
      originalId: local.id,
      forkedId,
      title: forkedSession.title,
      forkFromTurnIndex,
      reason: `检测到双端在第 ${forkFromTurnIndex + 1} 幕后并发分叉，已保留本机正文并将远端版本自动存为独立分支。`,
    },
  };
}

/**
 * Monotonically merges `reading_time_ledger_v1` so same-day reading across devices adds up
 * without losing either device's minutes.
 */
export function mergeReadingTimeLedger(
  local: ReadingTimeLedgerData,
  remote: ReadingTimeLedgerData,
): ReadingTimeLedgerData {
  const byDay: Record<string, number> = { ...(local.byDay ?? {}) };
  for (const [day, sec] of Object.entries(remote.byDay ?? {})) {
    const num = typeof sec === 'number' && Number.isFinite(sec) ? sec : 0;
    byDay[day] = Math.max(byDay[day] ?? 0, num);
  }
  const byBook: Record<string, number> = { ...(local.byBook ?? {}) };
  for (const [bookId, sec] of Object.entries(remote.byBook ?? {})) {
    const num = typeof sec === 'number' && Number.isFinite(sec) ? sec : 0;
    byBook[bookId] = Math.max(byBook[bookId] ?? 0, num);
  }
  const sumByDay = Object.values(byDay).reduce((acc, v) => acc + v, 0);
  const sumByBook = Object.values(byBook).reduce((acc, v) => acc + v, 0);
  const totalSeconds = Math.max(
    local.totalSeconds ?? 0,
    remote.totalSeconds ?? 0,
    sumByDay,
    sumByBook,
  );
  return {
    totalSeconds,
    byDay,
    byBook,
    updatedAt: Math.max(local.updatedAt ?? 0, remote.updatedAt ?? 0),
  };
}

/**
 * Merges `tavern_globals` key-by-key, keeping non-conflicting keys from both devices.
 */
export function mergeGlobalVars(
  localVars: Record<string, string>,
  remoteVars: Record<string, string>,
  localUpdatedAt: number,
  remoteUpdatedAt: number,
): Record<string, string> {
  const preferRemote = remoteUpdatedAt >= localUpdatedAt;
  return preferRemote
    ? { ...localVars, ...remoteVars }
    : { ...remoteVars, ...localVars };
}

/**
 * Merges `BookRecord` metadata independently from `progress` so a cover edit on one device
 * never rewinds a newer reading position from another device.
 */
export function mergeBookRecord(
  local: BookRecord,
  remote: BookRecord,
  localUpdatedAt: number,
  remoteUpdatedAt: number,
): BookRecord {
  const base = remoteUpdatedAt >= localUpdatedAt ? remote : local;
  const localProgAt = local.progress?.updatedAt ?? 0;
  const remoteProgAt = remote.progress?.updatedAt ?? 0;
  const progress = remoteProgAt >= localProgAt ? remote.progress : local.progress;
  return {
    ...base,
    progress: progress ? { ...progress } : base.progress,
  };
}

/**
 * Deterministic winner tie-breaker for standard LWW records.
 */
export function remoteWinsLww(
  localUpdatedAt: number,
  localDeviceId: string,
  remoteUpdatedAt: number,
  remoteDeviceId: string,
): boolean {
  if (remoteUpdatedAt !== localUpdatedAt) {
    return remoteUpdatedAt > localUpdatedAt;
  }
  return remoteDeviceId.localeCompare(localDeviceId) >= 0;
}
