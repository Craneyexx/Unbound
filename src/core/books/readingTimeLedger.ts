/**
 * Local Offline Reading Time Ledger (ported from YueJing's ReadingTimeLedger).
 * Pure TypeScript (zero React/DOM/Capacitor imports).
 */

import type { StoragePort } from '@core/ports/index.js';

export interface ReadingTimeLedgerData {
  totalSeconds: number;
  byDay: Record<string, number>;
  byBook: Record<string, number>;
  updatedAt: number;
}

export interface ReadingTimeSummary {
  todayMinutes: number;
  totalMinutes: number;
  streakDays: number;
  byBookMinutes: Record<string, number>;
}

const COLLECTION = 'settings';
const RECORD_ID = 'reading_time_ledger_v1';

export function formatDayKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeReadingTimeSummary(
  data: ReadingTimeLedgerData,
  nowMs = Date.now(),
): ReadingTimeSummary {
  const todayKey = formatDayKey(nowMs);
  const todaySec = data.byDay[todayKey] ?? 0;

  const todayDate = new Date(nowMs);
  const baseY = todayDate.getFullYear();
  const baseM = todayDate.getMonth();
  const baseD = todayDate.getDate();

  let streakDays = 0;
  for (let i = 0; i < 365; i += 1) {
    const k = formatDayKey(new Date(baseY, baseM, baseD - i).getTime());
    if ((data.byDay[k] ?? 0) >= 30) {
      streakDays += 1;
    } else if (i > 0) {
      break;
    }
  }

  const byBookMinutes: Record<string, number> = {};
  for (const [bookId, sec] of Object.entries(data.byBook)) {
    byBookMinutes[bookId] = Math.floor(sec / 60);
  }

  return {
    todayMinutes: Math.floor(todaySec / 60),
    totalMinutes: Math.floor(data.totalSeconds / 60),
    streakDays,
    byBookMinutes,
  };
}

export class ReadingTimeStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: StoragePort) {}

  async load(): Promise<ReadingTimeLedgerData> {
    const rec = await this.storage.get(COLLECTION, RECORD_ID);
    const p = rec?.payload as Partial<ReadingTimeLedgerData> | undefined;
    return {
      totalSeconds: typeof p?.totalSeconds === 'number' ? p.totalSeconds : 0,
      byDay: p?.byDay && typeof p.byDay === 'object' ? { ...p.byDay } : {},
      byBook: p?.byBook && typeof p.byBook === 'object' ? { ...p.byBook } : {},
      updatedAt: typeof p?.updatedAt === 'number' ? p.updatedAt : Date.now(),
    };
  }

  async recordSeconds(bookId: string, deltaSeconds: number, nowMs = Date.now()): Promise<ReadingTimeLedgerData> {
    const task = this.writeQueue.then(async () => {
      const clamped = Math.max(0, Math.min(3600, Math.round(deltaSeconds)));
      const data = await this.load();
      if (clamped === 0) return data;

      const dayKey = formatDayKey(nowMs);
      data.totalSeconds += clamped;
      data.byDay[dayKey] = (data.byDay[dayKey] ?? 0) + clamped;
      data.byBook[bookId] = (data.byBook[bookId] ?? 0) + clamped;
      data.updatedAt = nowMs;

      await this.storage.put(COLLECTION, RECORD_ID, data as unknown as Record<string, unknown>);
      return data;
    });
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async getSummary(nowMs = Date.now()): Promise<ReadingTimeSummary> {
    const data = await this.load();
    return computeReadingTimeSummary(data, nowMs);
  }
}
