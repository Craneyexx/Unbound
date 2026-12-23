/**
 * Desensitized Model Request Log Inspector (ported from YueJing's StoryRequestLogSheet).
 * Records full assembled messages & telemetry per turn while NEVER storing API keys or auth headers.
 * Pure TypeScript (zero React/DOM/Capacitor imports).
 */

import { stripConnectionCredentials } from '@core/tavern/sanitize.js';
import type { PromptChatMessage } from '@core/ai/client.js';
import type { StoragePort } from '@core/ports/index.js';

export interface TheaterRequestLogEntry {
  id: string;
  createdAt: number;
  sessionId: string;
  endpointUrl: string;
  model: string;
  provider: string;
  messageCount: number;
  estimatedTokens: number;
  activatedLoreCount: number;
  recallHitCount: number;
  memoryFactCount: number;
  durationMs: number;
  status: 'ok' | 'error' | 'aborted';
  errorMessage?: string;
  messages: PromptChatMessage[];
  retrieval?: {mode:'semantic'|'fallback'; model:string; sent:boolean; reason?:string};
  purpose?: '续写' | '重生成' | '记忆补记' | '情境建议' | '前情润色';
  body?: Record<string, unknown>;
  hits?: { lore: string[]; recall: string[]; bank: string[] };
}

/**
 * Rough bilingual token estimator (CJK chars ~ 0.7 token, Latin/ASCII ~ 0.28 token).
 */
export function estimateMessagesTokens(messages: PromptChatMessage[]): number {
  let total = 0;
  for (const m of messages) {
    let cjk = 0;
    let other = 0;
    for (let i = 0; i < m.content.length; i += 1) {
      const code = m.content.charCodeAt(i);
      if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
      else other += 1;
    }
    total += Math.ceil(cjk * 0.7 + other * 0.28) + 6;
  }
  return total;
}

/** Sanitize before persistence, again when opening older logs. Never collect HTTP headers. */
export function scrubReport<T>(value: T, secrets: string[] = []): T {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      let safe = node
        .replace(
          /(\b(?:proxy-)?authorization["']?\s*[:=]\s*["']?Basic\s+)[^\s"',&}]+/gi,
          '$1[已隐藏]',
        )
        .replace(/\bBearer\s+\S+/gi, 'Bearer [已隐藏]')
        .replace(
          /((?:x-api-key|api[_-]?key|token|password|access_token|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi,
          '$1[已隐藏]',
        )
        .replace(/\bsk-[\w-]{12,}/g, '[已隐藏]');
      for (const secret of secrets) if (secret) safe = safe.split(secret).join('[已隐藏]');
      return safe;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object')
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    return node;
  };
  return walk(stripConnectionCredentials(value).value) as T;
}

export function appendRequestLog(
  logs: TheaterRequestLogEntry[],
  entry: TheaterRequestLogEntry,
  keepLatest?: number,
) {
  const next = [scrubReport(entry), ...logs];
  return keepLatest === undefined ? next : next.slice(0, keepLatest);
}

const legacyId = 'theater_request_logs_v1';
const collection = (id: string) => 'theater_requests:' + id;
export class RequestLogStore {
  constructor(private readonly storage: StoragePort) {}
  async listLogs(sessionId?: string): Promise<TheaterRequestLogEntry[]> {
    const old = (await this.storage.get('settings', legacyId))?.payload.items;
    const legacy = Array.isArray(old)
      ? (old as TheaterRequestLogEntry[]).filter((r) => !sessionId || r.sessionId === sessionId)
      : [];
    const ids = sessionId
      ? [sessionId]
      : (await this.storage.list('theater_sessions')).map((s) => s.id);
    const rows = (await Promise.all(ids.map((id) => this.storage.list(collection(id))))).flat();
    return scrubReport([
      ...rows.map((row) => row.payload as unknown as TheaterRequestLogEntry),
      ...legacy,
    ]).sort((a, b) => b.createdAt - a.createdAt);
  }
  async appendLog(entry: TheaterRequestLogEntry, secrets: string[] = []): Promise<void> {
    const safe = scrubReport(entry, secrets);
    await this.storage.put(
      collection(entry.sessionId),
      entry.id,
      safe as unknown as Record<string, unknown>,
    );
  }
  async clearLogs(sessionId?: string): Promise<void> {
    const next = await this.listLogs(sessionId);
    for (const item of next) await this.storage.remove(collection(item.sessionId), item.id);
    const old = (await this.storage.get('settings', legacyId))?.payload.items;
    if (sessionId && Array.isArray(old))
      await this.storage.put('settings', legacyId, {
        items: old.filter((i) => i.sessionId !== sessionId),
      });
    else await this.storage.remove('settings', legacyId);
  }
}
