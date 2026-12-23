import type { ModelProfile, ModelProfileStore } from '@core/ai/modelProfiles.js';
import type { StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';
import { usesChatHistory } from '@core/tavern/promptLayout.js';
import {
  cosineSimilarity,
  embeddingEndpoint,
  fetchOpenAIEmbeddings,
  visibleBankParagraphs,
} from './dataBankAndRecap.js';
import {
  assembleTheaterPrompt,
  canonCandidates,
  type AssembledPromptResult,
  type AssemblePromptInput,
} from './promptAssembler.js';
import { assistanceText } from './assistanceText.js';

interface RecallContext {
  http: StreamHttpPort;
  profileStore: Pick<ModelProfileStore, 'listProfiles' | 'getProfileApiKey'>;
  current: () => boolean;
  onAbortReady?: (cancel: () => void) => void;
  onSend?: () => void;
}

function currentAction(input: AssemblePromptInput): string {
  const last = input.history[input.history.length - 1];
  if (
    input.pureTavernMode ||
    last?.role !== 'user' ||
    (input.generationType && input.generationType !== 'normal') ||
    !usesChatHistory(input.preset, input.generationType)
  )
    return '';
  return assistanceText(last.content);
}

const MAX_EMBEDDING_CACHE_ENTRIES = 2000;
const cachesByTransport = new WeakMap<StreamHttpPort, Map<string, number[]>>();

function getTransportCache(http: StreamHttpPort): Map<string, number[]> {
  let cache = cachesByTransport.get(http);
  if (!cache) {
    cache = new Map<string, number[]>();
    cachesByTransport.set(http, cache);
  }
  return cache;
}

function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${text.length}`;
}

function makeCacheKey(profile: ModelProfile, endpoint: string, text: string): string {
  return `${profile.id}\0${profile.updatedAt}\0${endpoint}\0${profile.model}\0${hashText(text)}`;
}

function getCachedVector(cache: Map<string, number[]>, key: string): number[] | undefined {
  const vec = cache.get(key);
  if (!vec) return undefined;
  // Refresh LRU order
  cache.delete(key);
  cache.set(key, vec);
  return vec;
}

function setCachedVector(cache: Map<string, number[]>, key: string, vec: number[]): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_EMBEDDING_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, vec);
}

export function clearSemanticRecallCache(http?: StreamHttpPort): void {
  if (http) cachesByTransport.delete(http);
}

function passages(input: AssemblePromptInput): string[] {
  const texts = new Set<string>();
  for (const chunk of canonCandidates(input, true)) texts.add(chunk.text);
  for (const doc of input.dataBankDocs ?? []) {
    for (const paragraph of visibleBankParagraphs(doc, input.sessionId)) texts.add(paragraph);
  }
  return Array.from(texts);
}

/** Called only for a fresh player action. Authorisation is stored separately
 * from the chat route. No preview, retry or background job calls this function.
 * The transport receives neither previous messages nor document metadata. */
export async function assembleWithRecall(
  input: AssemblePromptInput,
  context: RecallContext,
): Promise<AssembledPromptResult | null> {
  if (!context.current()) return null;
  const query = currentAction(input);
  if (!query) return assembleTheaterPrompt(input);

  let cancelled = false;
  let pending: StreamHttpHandle | undefined;
  let signal!: () => void;
  const cancelledPromise = new Promise<null>((resolve) => {
    signal = () => resolve(null);
  });
  const active = () => !cancelled && context.current();
  const abort = (handle: StreamHttpHandle) => {
    void handle.abort().catch(() => undefined);
  };
  context.onAbortReady?.(() => {
    if (cancelled) return;
    cancelled = true;
    signal();
    if (pending) abort(pending);
  });

  let profile: ModelProfile | undefined;
  let sent = false;
  let retrieval: AssembledPromptResult['retrieval'];
  let scores: Map<string, number> | undefined;
  const rank = async () => {
    const profiles = await context.profileStore.listProfiles();
    if (!active()) return;
    profile = profiles.find((p) => p.enabled && p.purpose === 'embedding');
    if (!profile) return;
    const endpoint = embeddingEndpoint(profile);
    if (!endpoint) throw new Error();
    const texts = passages(input);
    if (!texts.length) return;
    const apiKey = await context.profileStore.getProfileApiKey(profile.id, profile);
    if (!active()) return;

    const cache = getTransportCache(context.http);
    const allUnique = [query, ...texts.filter((t) => t !== query)];
    const vectorsByText = new Map<string, number[]>();
    const missing: string[] = [];
    for (const item of allUnique) {
      const cached = getCachedVector(cache, makeCacheKey(profile, endpoint, item));
      if (cached) {
        vectorsByText.set(item, cached);
      } else {
        missing.push(item);
      }
    }

    if (missing.length > 0) {
      const fetched = await fetchOpenAIEmbeddings({
        http: context.http,
        profile,
        apiKey,
        inputs: missing,
        isCancelled: () => !active(),
        onSend() {
          sent = true;
          context.onSend?.();
        },
        onHandle(handle) {
          // Switching tabs can invalidate the turn while the native bridge starts.
          if (active()) pending = handle;
          else abort(handle);
        },
      });
      if (!active()) return;
      for (let i = 0; i < missing.length; i++) {
        const text = missing[i];
        const vec = fetched[i];
        vectorsByText.set(text, vec);
        setCachedVector(cache, makeCacheKey(profile, endpoint, text), vec);
      }
    }

    const queryVec = vectorsByText.get(query);
    if (!queryVec) throw new Error();
    scores = new Map(
      texts.map((text) => [text, cosineSimilarity(queryVec, vectorsByText.get(text)!)]),
    );
    retrieval = { mode: 'semantic', sent, model: profile.model };
  };
  try {
    await Promise.race([rank(), cancelledPromise]);
  } catch {
    // Never expose a provider body/URL, retry the batch, or block narration.
    scores = undefined;
    retrieval = {
      mode: 'fallback',
      model: profile?.model ?? '',
      sent,
      reason: sent
        ? '向量服务未返回可用结果，已用本机检索。请检查路线和模型。'
        : '无法确认向量路线或凭据，已用本机检索。请在设置中核对授权。',
    };
  } finally {
    pending = undefined;
  }
  if (!active()) return null;
  // Run the preset and its macros exactly once, regardless of transport errors.
  const result = assembleTheaterPrompt(input, scores);
  if (retrieval) result.retrieval = retrieval;
  return result;
}
