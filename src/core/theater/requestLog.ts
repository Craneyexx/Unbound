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
  purpose?: '续写' | '重生成' | '记忆补记' | '人物审阅' | '场记复盘' | '情境建议' | '前情润色' | '拆书' | '序幕生成' | '对白归属' | '幕后整理' | '命运裁决' | '成长结算';
  body?: Record<string, unknown>;
  hits?: { lore: string[]; recall: string[]; bank: string[] };
}

export function estimateSingleMessageTokens(content: string): number {
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk * 0.7 + other * 0.28) + 6;
}

/**
 * Rough bilingual token estimator (CJK chars ~ 0.7 token, Latin/ASCII ~ 0.28 token).
 */
export function estimateMessagesTokens(messages: PromptChatMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += estimateSingleMessageTokens(m.content);
  }
  return total;
}

export function formatRequestDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = ((ms % 60_000) / 1000).toFixed(1);
  return `${mins}分${secs}秒`;
}

export interface ParsedLoreHit {
  bookName?: string;
  entryTitle: string;
  keywords: string[];
  positionLabel?: string;
  content: string;
}

const POSITION_LABELS: Record<string, string> = {
  before_char: '角色前',
  after_char: '角色后',
  before_an: '作者注前',
  after_an: '作者注后',
  at_depth: '指定深度',
};

function mapPositionLabel(token: string): string | undefined {
  const trimmed = token.trim();
  if (POSITION_LABELS[trimmed]) return POSITION_LABELS[trimmed];
  if (trimmed.startsWith('at_depth')) {
    const depthMatch = trimmed.match(/(\d+)/);
    return depthMatch ? `深度 ${depthMatch[1]}` : '指定深度';
  }
  return undefined;
}

/**
 * Parses Unbound's formatted lore/worldbook hit strings:
 * `<bookName> · <entryTitle> · 关键词 k1 / k2 · <position> · <content>`
 * Falls back gracefully without dropping any text for legacy/custom formats.
 */
export function parseLoreHitString(raw: string): ParsedLoreHit {
  const parts = raw.split(' · ');
  if (parts.length < 3) {
    return { entryTitle: '命中条目', keywords: [], content: raw.trim() };
  }
  let posIdx = -1;
  for (let i = 1; i < Math.min(parts.length - 1, 5); i += 1) {
    if (mapPositionLabel(parts[i])) {
      posIdx = i;
      break;
    }
  }
  if (posIdx === -1) {
    return {
      bookName: parts[0]?.trim() || undefined,
      entryTitle: parts[1]?.trim() || '命中条目',
      keywords: [],
      content: parts.slice(2).join(' · ').trim(),
    };
  }
  const positionLabel = mapPositionLabel(parts[posIdx]);
  const content = parts.slice(posIdx + 1).join(' · ').trim();
  const header = parts.slice(0, posIdx).map((p) => p.trim()).filter(Boolean);
  let bookName: string | undefined;
  let entryTitle = '命中条目';
  let keywords: string[] = [];

  const kwIdx = header.findIndex((seg) => seg.startsWith('关键词 '));
  if (kwIdx >= 0) {
    keywords = header[kwIdx]
      .replace(/^关键词\s+/, '')
      .split(/\s*\/\s*/)
      .map((k) => k.trim())
      .filter(Boolean);
    header.splice(kwIdx, 1);
  }
  if (header.length >= 2) {
    bookName = header[0];
    entryTitle = header.slice(1).join(' · ');
  } else if (header.length === 1) {
    entryTitle = header[0];
  }
  return { bookName, entryTitle, keywords, positionLabel, content };
}

export function extractSamplingSummary(
  body?: Record<string, unknown>,
): Array<{ label: string; value: string }> {
  if (!body || typeof body !== 'object') return [];
  const chips: Array<{ label: string; value: string }> = [];
  const entries: Array<[string, string]> = [
    ['temperature', 'Temp'],
    ['top_p', 'Top-P'],
    ['top_k', 'Top-K'],
    ['max_tokens', 'Max'],
    ['presence_penalty', 'Presence'],
    ['frequency_penalty', 'Freq'],
    ['reasoning_effort', 'Reasoning'],
  ];
  for (const [key, label] of entries) {
    const val = body[key];
    if (typeof val === 'number' || (typeof val === 'string' && val.trim())) {
      chips.push({ label, value: String(val) });
    }
  }
  const genConfig = body.generationConfig;
  if (genConfig && typeof genConfig === 'object') {
    const tc = (genConfig as Record<string, unknown>).thinkingConfig;
    if (tc && typeof tc === 'object') {
      const tcObj = tc as Record<string, unknown>;
      if (typeof tcObj.thinkingLevel === 'string' && tcObj.thinkingLevel.trim()) {
        chips.push({ label: 'Thinking', value: tcObj.thinkingLevel.trim() });
      } else if (typeof tcObj.thinkingBudget === 'number') {
        chips.push({ label: 'Thinking', value: String(tcObj.thinkingBudget) });
      }
    }
  }
  if (typeof body.stream === 'boolean') {
    chips.push({ label: 'Stream', value: body.stream ? '流式' : '非流式' });
  }
  return chips;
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
        .replace(/\bsk-[\w-]{12,}/g, '[已隐藏]')
        .replace(/__UB_VAULT_REF__[^\s"']+__/g, '[已隐藏]');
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
