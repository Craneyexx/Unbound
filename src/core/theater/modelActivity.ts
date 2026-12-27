/**
 * Pure TypeScript Theater Model Activity Registry & Pill Summarizer.
 *
 * Strictly zero React/DOM/Capacitor imports.
 * Drives the non-blocking inline activity pill + popover in StageComposer:
 * - 0px footprint when idle
 * - Real-time model short name + phase while running
 * - 2.5s auto-fade flash on success
 * - Persistent amber/vermilion indicator on failure with explicit retry classification
 * - Session-isolated so switching stories never leaks stale task alerts
 */

export type ModelActivityKind =
  | 'narration'
  | 'opening'
  | 'decision'
  | 'embedding'
  | 'post_turn'
  | 'progression'
  | 'cinema'
  | 'tts';

export type ModelActivityStatus = 'running' | 'done' | 'degraded' | 'error';

export type ModelActivityRetryMode =
  | 'none'
  | 'post_turn'
  | 'progression'
  | 'narration_resume'
  | 'narration_save_only'
  | 'opening'
  | 'cinema'
  | 'tts';

export interface ModelActivityItem {
  id: string;
  sessionId: string;
  kind: ModelActivityKind;
  title: string;
  phase: string;
  modelName: string;
  routeLabel: string;
  status: ModelActivityStatus;
  startedAt: number;
  endedAt?: number;
  detail?: string;
  errorMessage?: string;
  requestSent?: boolean;
  retryMode: ModelActivityRetryMode;
  retryPayload?: Record<string, unknown>;
  /** Keeps a `degraded` warning pill visible (e.g. continuity conflict / timeline anachronism) until dismissed or resolved. */
  persistentWarning?: boolean;
  dismissed?: boolean;
}

export interface ActivityPillSummary {
  visible: boolean;
  tone: 'running' | 'success' | 'warning' | 'error';
  fullLabel: string;
  compactLabel: string;
  activeCount: number;
  failedCount: number;
  hasDegraded: boolean;
}

export interface ActivityPopoverGroups {
  active: ModelActivityItem[];
  recent: ModelActivityItem[];
}

export const DEFAULT_ACTIVITY_FLASH_MS = 2500;
const MAX_STORED_PER_SESSION = 24;

export function shortModelDisplayName(modelName: string): string {
  const trimmed = modelName.trim();
  if (!trimmed) return '';
  const cleaned = trimmed
    .replace(/^publishers\/[^/]+\/models\//i, '')
    .replace(/^models\//i, '');
  const parts = cleaned.split('/');
  return parts[parts.length - 1] || cleaned;
}

export function formatActivityElapsed(
  startedAt: number,
  endedAt: number | undefined,
  now: number,
): string {
  const ms = Math.max(0, (endedAt ?? now) - startedAt);
  if (ms < 10_000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function upsertModelActivity(
  list: readonly ModelActivityItem[],
  item: ModelActivityItem,
): ModelActivityItem[] {
  const existingIdx = list.findIndex((entry) => entry.id === item.id);
  const next =
    existingIdx >= 0
      ? list.map((entry, idx) => (idx === existingIdx ? item : entry))
      : [item, ...list];
  return trimPerSession(next, item.sessionId);
}

export function patchModelActivity(
  list: readonly ModelActivityItem[],
  id: string,
  patch: Partial<ModelActivityItem>,
): ModelActivityItem[] {
  let changed = false;
  const next = list.map((entry) => {
    if (entry.id !== id) return entry;
    changed = true;
    return { ...entry, ...patch };
  });
  return changed ? next : [...list];
}

export function dismissModelActivity(
  list: readonly ModelActivityItem[],
  id: string,
): ModelActivityItem[] {
  return patchModelActivity(list, id, { dismissed: true });
}

export function clearFinishedActivities(
  list: readonly ModelActivityItem[],
  sessionId: string,
): ModelActivityItem[] {
  return list.filter((entry) => entry.sessionId !== sessionId || entry.status === 'running');
}

function trimPerSession(
  list: readonly ModelActivityItem[],
  sessionId: string,
): ModelActivityItem[] {
  let kept = 0;
  return list.filter((entry) => {
    if (entry.sessionId !== sessionId) return true;
    if (entry.status === 'running' || (entry.status === 'error' && !entry.dismissed)) {
      return true;
    }
    kept += 1;
    return kept <= MAX_STORED_PER_SESSION;
  });
}

export function getSessionActivities(
  list: readonly ModelActivityItem[],
  sessionId: string,
): ModelActivityItem[] {
  if (!sessionId) return [];
  return list.filter((entry) => entry.sessionId === sessionId);
}

export function getRecentPopoverActivities(
  list: readonly ModelActivityItem[],
  sessionId: string,
): ActivityPopoverGroups {
  const scoped = getSessionActivities(list, sessionId);
  const active: ModelActivityItem[] = [];
  const finished: ModelActivityItem[] = [];

  for (const item of scoped) {
    if (item.dismissed) continue;
    if (item.status === 'running') active.push(item);
    else finished.push(item);
  }

  active.sort((a, b) => b.startedAt - a.startedAt);
  finished.sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));

  return {
    active,
    recent: finished.slice(0, 3),
  };
}

export function isRetryableActivity(item: ModelActivityItem): boolean {
  if (item.status !== 'error') return false;
  return item.retryMode !== 'none';
}

export function retryButtonLabel(item: ModelActivityItem): string {
  switch (item.retryMode) {
    case 'post_turn':
      return '重跑整理';
    case 'progression':
      return '重跑成长结算';
    case 'narration_save_only':
      return '仅重试本机保存';
    case 'narration_resume':
      return '重试续写';
    case 'opening':
      return '重试序幕';
    case 'cinema':
      return '重试生图';
    case 'tts':
      return '重试朗读';
    default:
      return '';
  }
}

export function summarizeActivityPill(
  list: readonly ModelActivityItem[],
  sessionId: string,
  now: number,
  successFlashMs = DEFAULT_ACTIVITY_FLASH_MS,
): ActivityPillSummary {
  const scoped = getSessionActivities(list, sessionId).filter((entry) => !entry.dismissed);
  if (scoped.length === 0) {
    return {
      visible: false,
      tone: 'running',
      fullLabel: '',
      compactLabel: '',
      activeCount: 0,
      failedCount: 0,
      hasDegraded: false,
    };
  }

  const active = scoped
    .filter((entry) => entry.status === 'running')
    .sort((a, b) => b.startedAt - a.startedAt);
  const errors = scoped
    .filter((entry) => entry.status === 'error')
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));
  const degraded = scoped.filter((entry) => entry.status === 'degraded');

  if (active.length > 0) {
    const lead = active[0];
    const displayModel = shortModelDisplayName(lead.modelName) || lead.routeLabel || lead.title;
    const phase = lead.phase || lead.title;
    if (active.length === 1) {
      return {
        visible: true,
        tone: 'running',
        fullLabel: `${displayModel} · ${phase}`,
        compactLabel: phase,
        activeCount: 1,
        failedCount: errors.length,
        hasDegraded: degraded.length > 0,
      };
    }
    return {
      visible: true,
      tone: 'running',
      fullLabel: `${active.length} 项 · ${lead.title}`,
      compactLabel: `${active.length} 项`,
      activeCount: active.length,
      failedCount: errors.length,
      hasDegraded: degraded.length > 0,
    };
  }

  if (errors.length > 0) {
    const leadErr = errors[0];
    return {
      visible: true,
      tone: 'error',
      fullLabel:
        errors.length === 1 ? `${leadErr.title}未完成` : `${errors.length} 项未完成`,
      compactLabel: `${errors.length} 失败`,
      activeCount: 0,
      failedCount: errors.length,
      hasDegraded: degraded.length > 0,
    };
  }

  const persistentWarnings = scoped
    .filter((entry) => entry.status === 'degraded' && entry.persistentWarning)
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));

  if (persistentWarnings.length > 0) {
    const leadWarn = persistentWarnings[0];
    return {
      visible: true,
      tone: 'warning',
      fullLabel: leadWarn.detail || `${leadWarn.title}待确认`,
      compactLabel: '待确认',
      activeCount: 0,
      failedCount: 0,
      hasDegraded: true,
    };
  }

  const recentDone = scoped
    .filter(
      (entry) =>
        (entry.status === 'done' || entry.status === 'degraded') &&
        typeof entry.endedAt === 'number' &&
        now - entry.endedAt < successFlashMs,
    )
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));

  if (recentDone.length > 0) {
    const lead = recentDone[0];
    const isDegraded = lead.status === 'degraded';
    return {
      visible: true,
      tone: isDegraded ? 'warning' : 'success',
      fullLabel: lead.detail
        ? isDegraded
          ? lead.detail
          : `✓ ${lead.detail}`
        : isDegraded
          ? `${lead.title}已降级本地`
          : `✓ ${lead.title}完成`,
      compactLabel: isDegraded ? '已降级' : '✓ 已完成',
      activeCount: 0,
      failedCount: 0,
      hasDegraded: isDegraded,
    };
  }

  return {
    visible: false,
    tone: 'running',
    fullLabel: '',
    compactLabel: '',
    activeCount: 0,
    failedCount: 0,
    hasDegraded: degraded.length > 0,
  };
}
