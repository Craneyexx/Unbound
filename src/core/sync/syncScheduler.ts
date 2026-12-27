/**
 * Auto-sync scheduler with single-flight locking, debounced push on local writes,
 * foreground pull throttling, and clean locked-state pause for E2EE.
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports).
 */

import { SyncLockedError } from './e2ee.js';
import type { SyncConflictNotice, SyncRunReport } from './types.js';

export type SyncSchedulerPhase = 'idle' | 'syncing' | 'ok' | 'locked' | 'error';

export interface SyncSchedulerSnapshot {
  phase: SyncSchedulerPhase;
  lastSyncedAt: number | null;
  lastReport: SyncRunReport | null;
  lastError: string | null;
  activeConflicts: SyncConflictNotice[];
}

export interface SyncSchedulerOptions {
  debounceMs?: number;
  minForegroundIntervalMs?: number;
  runSync: () => Promise<SyncRunReport>;
  isEnabled: () => boolean | Promise<boolean>;
  onPulledChanges?: (report: SyncRunReport) => void | Promise<void>;
}

export class SyncScheduler {
  private readonly debounceMs: number;
  private readonly minForegroundIntervalMs: number;
  private readonly listeners = new Set<(snap: SyncSchedulerSnapshot) => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<SyncRunReport | null> | null = null;
  private pendingRerun = false;

  private snapshot: SyncSchedulerSnapshot = {
    phase: 'idle',
    lastSyncedAt: null,
    lastReport: null,
    lastError: null,
    activeConflicts: [],
  };

  constructor(private readonly options: SyncSchedulerOptions) {
    this.debounceMs = options.debounceMs ?? 8_000;
    this.minForegroundIntervalMs = options.minForegroundIntervalMs ?? 30_000;
  }

  getSnapshot(): SyncSchedulerSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snap: SyncSchedulerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<SyncSchedulerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      fn(this.snapshot);
    }
  }

  setOnPulledChanges(cb: ((report: SyncRunReport) => void | Promise<void>) | undefined): void {
    this.options.onPulledChanges = cb;
  }

  clearConflicts(): void {
    if (this.snapshot.activeConflicts.length > 0) {
      this.emit({ activeConflicts: [] });
    }
  }

  notifyLocalChange(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.triggerIfEnabled();
    }, this.debounceMs);
  }

  notifyForeground(): void {
    const now = Date.now();
    if (
      this.snapshot.lastSyncedAt !== null &&
      now - this.snapshot.lastSyncedAt < this.minForegroundIntervalMs
    ) {
      return;
    }
    void this.triggerIfEnabled();
  }

  private async triggerIfEnabled(): Promise<void> {
    if (this.snapshot.phase === 'locked') return;
    const enabled = await this.options.isEnabled();
    if (!enabled) return;
    await this.runNow().catch(() => undefined);
  }

  runNow(): Promise<SyncRunReport | null> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.inFlight) {
      this.pendingRerun = true;
      return this.inFlight;
    }

    const execute = async (): Promise<SyncRunReport | null> => {
      this.emit({ phase: 'syncing', lastError: null });
      try {
        const report = await this.options.runSync();
        const conflicts = report.forkedConflicts.length
          ? [...this.snapshot.activeConflicts, ...report.forkedConflicts].filter(
              (item, idx, arr) => arr.findIndex((x) => x.forkedId === item.forkedId) === idx,
            )
          : this.snapshot.activeConflicts;
        this.emit({
          phase: 'ok',
          lastSyncedAt: Date.now(),
          lastReport: report,
          lastError: null,
          activeConflicts: conflicts,
        });
        if (
          report.pulledRecords > 0 ||
          report.deletedRecords > 0 ||
          report.forkedConflicts.length > 0
        ) {
          await this.options.onPulledChanges?.(report);
        }
        return report;
      } catch (err) {
        if (err instanceof SyncLockedError) {
          this.emit({
            phase: 'locked',
            lastError: err.message,
          });
          return null;
        }
        const message = err instanceof Error ? err.message : '同步失败，请稍后重试。';
        this.emit({ phase: 'error', lastError: message });
        throw err;
      } finally {
        this.inFlight = null;
        if (this.pendingRerun && this.snapshot.phase !== 'locked') {
          this.pendingRerun = false;
          void this.triggerIfEnabled();
        }
      }
    };

    this.inFlight = execute();
    return this.inFlight;
  }

  dispose(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.listeners.clear();
  }
}
