/**
 * Wave 4 Pure-TS Gameplay & Knowledge Engines (ported from YueJing):
 * 1. StoryDataBank (independent reference documents with local spoiler-safe retrieval)
 * 2. RecapTimeline (branch-isolated story recap & milestone timeline builder)
 * 3. Book-to-WorldBook Distiller (spoiler-safe offline extraction of canon entities -> WorldBook)
 * 4. Optional External /v1/embeddings Vector Similarity Helper (graceful fallback to offline recall)
 *
 * Pure TypeScript: zero React, DOM, or Capacitor imports; zero artificial business caps.
 */

import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { isCleartextApproved, normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import type { StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { extractRecapDigest } from './actNumbering.js';
import { projectBranchMemoryState, type SessionMemoryLedger } from './memoryLedger.js';

// ============================================================================
// 1. Story Data Bank (资料库)
// ============================================================================

export * from './dataBank.js';

// ============================================================================
// 2. Branch Recap Timeline (前情提要时间轴)
// ============================================================================

export interface RecapMilestone {
  turnSequence: number;
  /** 1-based act number counting ONLY `assistant` narrative turns (`null` for user/system). */
  actNumber: number | null;
  /** 0-based index in `session.messages` used when jumping back to this turn. */
  messageIndex: number;
  turnId: string;
  role: 'user' | 'assistant' | 'system';
  speaker: string;
  /** Concise cleaned digest (no raw `<details>`, HTML tags, or 3,000-word walls). */
  summary: string;
  /** Full cleaned narrative text available for on-demand expansion. */
  fullText: string;
  isTruncated: boolean;
  verifiedFacts: string[];
}

export interface SessionRecapTimeline {
  totalTurns: number;
  totalActs: number;
  verifiedFactCount: number;
  pendingCount: number;
  milestones: RecapMilestone[];
  markdownSummary: string;
}

export function buildSessionRecapTimeline(
  title: string,
  messages: ChatTurnMessage[],
  ledger?: SessionMemoryLedger,
): SessionRecapTimeline {
  const projected = projectBranchMemoryState(ledger);
  const factsByTurn = new Map<string, string[]>();
  for (const { fact } of projected.currentFacts) {
    const arr = factsByTurn.get(fact.turnId) ?? [];
    arr.push(`${fact.subject} → ${fact.value}`);
    factsByTurn.set(fact.turnId, arr);
  }

  let actCounter = 0;
  const milestones: RecapMilestone[] = messages.map((m, idx) => {
    const isAssistant = m.role === 'assistant';
    if (isAssistant) actCounter += 1;
    const { digest, fullCleanText, isTruncated } = extractRecapDigest(m.content, isAssistant ? 150 : 120);
    return {
      turnSequence: idx + 1,
      actNumber: isAssistant ? actCounter : null,
      messageIndex: idx,
      turnId: m.id,
      role: m.role,
      speaker: m.name,
      summary: digest || '（空幕）',
      fullText: fullCleanText || '（空幕）',
      isTruncated,
      verifiedFacts: factsByTurn.get(m.id) ?? [],
    };
  });

  const mdLines = [
    `# 前情提要 · ${title}`,
    `- 共 ${actCounter} 幕（${messages.length} 条记录） · 已核实记忆 ${projected.currentFacts.length} 条`,
    '',
    ...milestones.map((ms) => {
      const factTail =
        ms.verifiedFacts.length > 0 ? `\n  - 记忆变更：${ms.verifiedFacts.join('；')}` : '';
      const heading =
        ms.actNumber !== null
          ? `第 ${ms.actNumber} 幕 · **${ms.speaker}**`
          : `你的行动（${ms.speaker}）`;
      return `${heading}：${ms.summary}${factTail}`;
    }),
  ];

  return {
    totalTurns: messages.length,
    totalActs: actCounter,
    verifiedFactCount: projected.currentFacts.length,
    pendingCount: projected.pendingRecords.length,
    milestones,
    markdownSummary: mdLines.join('\n'),
  };
}

// ============================================================================
// 3. Offline Spoiler-Safe Book-to-WorldBook Distiller (原著蒸馏世界书)
// ============================================================================

export * from './canonDistiller.js';

// ============================================================================
// 4. Optional External /v1/embeddings Vector Similarity Helper
// ============================================================================

export { cosineSimilarity } from './canonRecall.js';

export function deriveEmbeddingUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/embeddings$/i.test(base)) return base;
  return base + (/\/v\d+$/i.test(base) ? '/embeddings' : '/v1/embeddings');
}

export function embeddingEndpoint(profile: ModelProfile): string | null {
  if (
    !profile.enabled ||
    profile.purpose !== 'embedding' ||
    profile.provider !== 'openai' ||
    !profile.model.trim()
  )
    return null;
  const parsed = normalizeEndpointUrl(profile.baseUrl);
  if (!parsed.ok || !isCleartextApproved(parsed.endpoint, profile.approvedCleartextBaseUrl))
    return null;
  return deriveEmbeddingUrl(parsed.endpoint.baseUrl);
}

// A partial or reordered batch cannot be zipped by position. Accept ordered
// unindexed OpenAI-compatible responses only if every index was omitted.
function decodeVectors(raw: string, count: number): number[][] {
  const invalid = new Error('向量响应不完整或格式异常。');
  let data: unknown;
  try {
    data = JSON.parse(raw)?.data;
  } catch {
    throw invalid;
  }
  if (!Array.isArray(data) || data.length !== count) throw invalid;
  const unindexed = data.every((item) => item?.index === undefined);
  const vectors: number[][] = [];
  let dimensions = 0;
  for (const [position, item] of data.entries()) {
    const index = unindexed ? position : item?.index;
    if (!Number.isInteger(index) || index < 0 || index >= count || vectors[index]) throw invalid;
    const vector: unknown = item?.embedding;
    if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) throw invalid;
    if (dimensions && dimensions !== vector.length) throw invalid;
    dimensions = vector.length;
    const norm = vector.reduce((sum, component) => sum + component * component, 0);
    if (!Number.isFinite(norm) || !norm) throw invalid;
    vectors[index] = vector;
  }
  return vectors;
}

export const EMBEDDING_BATCH_SIZE = 24;

async function fetchSingleEmbeddingBatch(params: {
  http: StreamHttpPort;
  url: string;
  model: string;
  headers: Record<string, string>;
  inputs: string[];
  onHandle: (handle: StreamHttpHandle) => void;
}): Promise<number[][]> {
  let bodyText = '';
  let statusCode = 0;
  let interrupted = false;
  const body = JSON.stringify({ model: params.model, input: params.inputs });
  const handle = await params.http.startStream(
    {
      url: params.url,
      method: 'POST',
      headers: params.headers,
      body,
      timeoutMs: 30_000,
    },
    {
      onOpen: (ev) => {
        statusCode = ev.status;
      },
      onChunk: (chunk) => {
        bodyText += chunk;
      },
      onError: () => {
        interrupted = true;
      },
    },
  );
  params.onHandle(handle);
  await handle.completed;
  if (interrupted) throw new Error('向量请求中断。');
  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`Embedding 请求失败（HTTP ${statusCode}）`);
  }
  return decodeVectors(bodyText, params.inputs.length);
}

export async function fetchOpenAIEmbeddings(params: {
  http: StreamHttpPort;
  profile: ModelProfile;
  apiKey: string | null;
  inputs: string[];
  onSend: () => void;
  onHandle: (handle: StreamHttpHandle) => void;
  isCancelled?: () => boolean;
  batchSize?: number;
}): Promise<number[][]> {
  const url = embeddingEndpoint(params.profile);
  if (!url) throw new Error('向量路线未启用或未确认地址。');
  if (!params.inputs.length) return [];
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const batchSize = Math.max(1, params.batchSize ?? EMBEDDING_BATCH_SIZE);
  const allVectors: number[][] = [];
  let sentNotified = false;

  for (let offset = 0; offset < params.inputs.length; offset += batchSize) {
    if (params.isCancelled?.()) {
      throw new Error('向量请求已取消。');
    }
    const batch = params.inputs.slice(offset, offset + batchSize);
    if (!sentNotified) {
      sentNotified = true;
      params.onSend();
    }
    const batchVectors = await fetchSingleEmbeddingBatch({
      http: params.http,
      url,
      model: params.profile.model,
      headers,
      inputs: batch,
      onHandle: params.onHandle,
    });
    allVectors.push(...batchVectors);
  }
  return allVectors;
}
