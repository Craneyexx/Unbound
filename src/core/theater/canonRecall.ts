/**
 * Spoiler-Safe Dual-Hop Original Book Recall & Branch Reunion Quote Recall.
 *
 * Pure TypeScript, 100% offline, zero external dependencies, zero artificial file/book caps.
 * - Uses deterministic 512-dim hashed character unigram + adjacent bigram vectors (inspired by
 *   YueJing's LocalStoryEmbedding) for unsegmented CJK + Latin matching.
 * - Enforces a strict read-watermark barrier: unread chapters/passages beyond the user's
 *   reading position are NEVER indexed or recalled.
 * - Hop 1 matches the current action + recent scene tail against read-so-far passages.
 * - Hop 2 extracts salient non-generic bridge terms from Hop 1 hits and retrieves earlier
 *   connected foreshadowing / lore passages without duplicating Hop 1 chunks.
 * - Branch reunion recall retrieves verbatim quotes strictly from the CURRENT branch's own
 *   memory clips (never sibling branches), explicitly marked as textual mentions rather than
 *   proven current truth or shared character knowledge.
 */

import type { ParsedTxtBook } from '@core/books/txtParser.js';
import type { CanonHandoff } from '@core/books/bookStore.js';
import { getChapterText } from '@core/books/txtParser.js';
import { readTxtChapterPrefix } from './canonDistiller.js';
import type { StoryReferenceScope } from './canonTimeline.js';
import type { BranchRecallClip } from './memoryLedger.js';

export interface CanonPassageChunk {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  /** True when the chunk lies strictly beyond the user's current reading watermark. */
  isUnread?: boolean;
  /** Sequential 0-based order across the whole book. */
  chunkOrder?: number;
}

export interface CanonRecallHit {
  chunk: CanonPassageChunk;
  hop: 1 | 2;
  score: number;
  matchedTerms: string[];
  /** True when recalled from unread text under `guarded` mode (never spoiler-revealed as character knowledge). */
  spoilerGuard?: boolean;
  /** Number of chapters ahead of the player's current reading watermark (0 for same/prior chapters). */
  chapterDelta?: number;
  /** True when pulled as the entity's canonical first-appearance anchor. */
  isFirstAppearanceAnchor?: boolean;
  /** True when pulled as an unmet canon role discovery clue. */
  isDiscovery?: boolean;
  /** Entity name associated with an anchor or discovery hit. */
  entityHint?: string;
}

export interface PrematureCanonCandidate {
  term: string;
  firstChapterIndex: number;
  firstChapterTitle: string;
  chapterLead: number;
  firstContextSnippet: string;
}

export interface CanonPosting {
  chunkIdx: number;
  tf: number;
}

export interface CanonSearchIndex {
  chunks: readonly CanonPassageChunk[];
  postings: Map<string, CanonPosting[]>;
  docLen: Float64Array;
  avgDocLen: number;
  /** Maps normalized entity name -> best earliest appearance chunk index (prefers intro cues in first 3 mentions). */
  firstAppearanceByEntity: Map<string, number>;
  /** Exact normalized occurrences for known entities -> sorted unique chunk indices. */
  entityChunks: Map<string, number[]>;
}

export interface ReunionQuoteHit {
  turnSequence: number;
  entity: string;
  quote: string;
  reason: '本轮行动提及' | '上一幕正文提及';
}

export interface DualHopRecallResult {
  canonHits: CanonRecallHit[];
  reunionHits: ReunionQuoteHit[];
  bridgeTerms: string[];
}

const VECTOR_DIMS = 512;

const GENERIC_TERMS = new Set([
  '大家', '别人', '旁人', '来人', '有人', '某人', '对方', '那人', '此人', '众人', '自己', '人家',
  '人们', '我们', '咱们', '你们', '他们', '她们', '它们', '那位', '这位', '那个', '这个', '所有',
  '什么', '怎么', '为什么', '哪里', '这里', '那里', '现在', '刚才', '然后', '但是', '因为', '所以',
  '如果', '已经', '可以', '没有', '不是', '知道', '看见', '听见', '时候', '地方', '东西', '事情',
  '一个', '一些', '一下', '一起', '开始', '继续', '直接', '突然', '慢慢', '轻轻', '微微', '看着',
  '说道', '问道', '笑道', '点了', '点头', '摇头', '转身', '起身', '走去', '过来', '过去', '出来',
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'they', 'them', 'their', 'what',
  'when', 'where', 'which', 'about', 'into', 'your', 'some', 'someone', 'anyone', 'everyone',
]);

function isWordChar(code: number): boolean {
  // ASCII 0-9, A-Z, a-z
  if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
    return true;
  }
  // CJK Unified Ideographs + Extensions basic block
  if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
    return true;
  }
  return false;
}

/**
 * Deterministic 512-dim hashed character unigram + adjacent bigram embedding.
 * Preserves Chinese proper nouns and compound locations without needing a segmenter.
 */
export function computeLocalTextVector(text: string): Float64Array {
  const bins = new Float64Array(VECTOR_DIMS);
  const lower = text.toLowerCase();
  let prev = -1;

  for (let i = 0; i < lower.length; i += 1) {
    const code = lower.charCodeAt(i);
    if (!isWordChar(code)) {
      prev = -1;
      continue;
    }
    const uni = Math.imul(code, 2654435761) >>> 0;
    bins[uni >>> 23] += 0.5;
    if (prev >= 0) {
      const bi = Math.imul(Math.imul(prev, 16777619) ^ code, 2246822519) >>> 0;
      bins[bi >>> 23] += 2.0;
    }
    prev = code;
  }
  return bins;
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA <= 0 || normB <= 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Splits a single chapter or excerpt into coherent paragraph-grouped chunks for retrieval.
 */
export function chunkCanonText(
  text: string,
  chapterIndex: number,
  chapterTitle: string,
  targetChunkChars = 320,
): CanonPassageChunk[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: CanonPassageChunk[] = [];
  let buffer = '';
  let seq = 0;

  const flush = () => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    chunks.push({
      id: `ch${chapterIndex}_p${seq}`,
      chapterIndex,
      chapterTitle,
      text: trimmed,
    });
    seq += 1;
    buffer = '';
  };

  for (const para of paragraphs) {
    if (buffer.length > 0 && buffer.length + para.length + 1 > targetChunkChars) {
      flush();
    }
    buffer = buffer ? `${buffer}\n${para}` : para;
    if (buffer.length >= targetChunkChars) {
      flush();
    }
  }
  flush();
  return chunks;
}

const TRUE_NAME_REVEAL_RE =
  /名叫|叫做|唤作|名为|芳名|道号|自称|本名|真名|化名|人称|绰号/;

const IDENTITY_INTRO_CUE_RE =
  /名叫|叫做|唤作|名为|芳名|道号|自称|本名|真名|化名|人称|绰号|乃|正是|表妹|表哥|表姐|表弟|师兄|师姐|师父|师叔|掌门|宗主|长老|执事|教习|观星|占星|弟子|圣女|仙子|父亲|母亲|爸爸|妈妈|姐姐|妹妹|哥哥|弟弟|同学|同桌|同事|女友|男友|妻子|丈夫|上司|下属|保安|老板|医生|警察|刑警|负责人|御鬼|驾驭|身着|穿着|身穿|长发|短发|马尾|金发|高中|大学|公司|身份/;

const UNNAMED_ROLE_SUFFIX_RE =
  /占星师|执事|教习|师妹|师姐|师兄|师弟|师叔|师父|长老|宗主|掌门|圣女|仙子|公子|小姐|少爷|姑娘|少女|少年|女子|男子|女生|男生|学子|保安|老板|掌柜|医生|侍女|丫鬟|剑修|道人|修士|使者|大人|大叔|大爷|阿姨|路人|女|男|生|人|员|保|师/;

export function isUnnamedOrDescriptiveRoleName(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.length > 10) return false;
  return UNNAMED_ROLE_SUFFIX_RE.test(clean);
}

function normalizeEntityKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * Indexes the ENTIRE TXT book for dual-track recall (`guarded` / `unrestricted`),
 * explicitly marking each chunk `isUnread: false` (read so far) or `isUnread: true`
 * (beyond the reading watermark, including mid-chapter anchor splits).
 */
export function buildWholeBookCanonChunks(
  parsed: ParsedTxtBook,
  handoff: Pick<CanonHandoff, 'chapterIndex' | 'readAnchor' | 'openingAnchor'>,
  targetChunkChars = 320,
): { chunks: CanonPassageChunk[]; chapterTitles: string[] } {
  const chapterTitles = parsed.chapters.map((ch) => ch.title || `第 ${ch.index + 1} 章`);
  const safeIdx = Number.isInteger(handoff.chapterIndex) ? handoff.chapterIndex : -1;
  const anchor = handoff.readAnchor ?? handoff.openingAnchor ?? null;
  const out: CanonPassageChunk[] = [];
  let order = 0;

  for (let i = 0; i < parsed.chapters.length; i += 1) {
    const ch = parsed.chapters[i];
    if (i < safeIdx) {
      const body = getChapterText(parsed.text, ch).trim();
      for (const c of chunkCanonText(body, ch.index, ch.title, targetChunkChars)) {
        out.push({ ...c, isUnread: false, chunkOrder: order++ });
      }
    } else if (i === safeIdx) {
      const fullBody = getChapterText(parsed.text, ch);
      const rows = fullBody
        .split(/\n+/)
        .map((row) => row.trim())
        .filter(Boolean);
      const hasDedupTitle =
        rows[0]?.replace(/\s+/g, ' ') === ch.title.replace(/\s+/g, ' ').trim();
      const bodyRows = hasDedupTitle ? rows.slice(1) : rows;
      const prefix = readTxtChapterPrefix(parsed, i, anchor).trim();
      if (prefix) {
        for (const c of chunkCanonText(prefix, ch.index, ch.title, targetChunkChars)) {
          out.push({ ...c, isUnread: false, chunkOrder: order++ });
        }
        const joinedRows = bodyRows.join('\n');
        const remainder = joinedRows.startsWith(prefix)
          ? joinedRows.slice(prefix.length).trim()
          : '';
        if (remainder) {
          for (const c of chunkCanonText(remainder, ch.index, ch.title, targetChunkChars)) {
            out.push({
              ...c,
              id: `${c.id}_u`,
              isUnread: true,
              chunkOrder: order++,
            });
          }
        }
      } else {
        // No verified mid-chapter read anchor: treat this entire chapter as unread to avoid leaking.
        const body = bodyRows.join('\n').trim();
        for (const c of chunkCanonText(body, ch.index, ch.title, targetChunkChars)) {
          out.push({ ...c, isUnread: true, chunkOrder: order++ });
        }
      }
    } else {
      const body = getChapterText(parsed.text, ch).trim();
      for (const c of chunkCanonText(body, ch.index, ch.title, targetChunkChars)) {
        out.push({ ...c, isUnread: true, chunkOrder: order++ });
      }
    }
  }

  return { chunks: out, chapterTitles };
}

function tokenizeForBm25(text: string): Map<string, number> {
  const tf = new Map<string, number>();
  const add = (tok: string, weight = 1) => {
    if (!tok) return;
    tf.set(tok, (tf.get(tok) ?? 0) + weight);
  };

  let m: RegExpExecArray | null;
  const bracketRe = /[《【「『]([^》】」』]{2,14})[》】」』]/g;
  while ((m = bracketRe.exec(text)) !== null) {
    const term = m[1].trim().toLowerCase();
    if (term && !GENERIC_TERMS.has(term)) add(term, 3);
  }

  const latinRe = /[A-Za-z][A-Za-z0-9_-]{2,24}/g;
  while ((m = latinRe.exec(text)) !== null) {
    const term = m[0].toLowerCase();
    if (!GENERIC_TERMS.has(term)) add(term, 2);
  }

  const cjkRuns = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let len = 2; len <= 3; len += 1) {
      if (run.length < len) continue;
      for (let i = 0; i <= run.length - len; i += 1) {
        const gram = run.slice(i, i + len);
        if (GENERIC_TERMS.has(gram)) continue;
        add(gram, len === 3 ? 1.4 : 1);
      }
    }
  }
  return tf;
}

/**
 * Builds an offline BM25 + entity first-appearance inverted index over canon chunks.
 * Supports whole-book novels in milliseconds with zero external dependencies.
 */
export function buildCanonSearchIndex(
  chunks: readonly CanonPassageChunk[],
  extraEntities: readonly string[] = [],
): CanonSearchIndex {
  const postings = new Map<string, CanonPosting[]>();
  const docLen = new Float64Array(chunks.length);
  const entityChunks = new Map<string, number[]>();
  const firstAppearanceByEntity = new Map<string, number>();

  const normalizedEntities = Array.from(
    new Set(extraEntities.map((e) => e.trim()).filter((e) => e.length >= 2)),
  );

  let totalLen = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const text = chunks[i].text;
    const tf = tokenizeForBm25(text);
    let len = 0;
    for (const [term, count] of tf.entries()) {
      len += count;
      let list = postings.get(term);
      if (!list) {
        list = [];
        postings.set(term, list);
      }
      list.push({ chunkIdx: i, tf: count });
    }
    docLen[i] = Math.max(1, len);
    totalLen += docLen[i];

    for (const ent of normalizedEntities) {
      if (!text.includes(ent)) continue;
      const key = normalizeEntityKey(ent);
      let hitList = entityChunks.get(key);
      if (!hitList) {
        hitList = [];
        entityChunks.set(key, hitList);
      }
      hitList.push(i);
    }
  }

  // Among the first 3 appearances of each entity, prefer a passage carrying identity/intro cues.
  for (const [key, list] of entityChunks.entries()) {
    const head = list.slice(0, 3);
    let chosen = head[0];
    for (const idx of head) {
      if (IDENTITY_INTRO_CUE_RE.test(chunks[idx].text)) {
        chosen = idx;
        break;
      }
    }
    if (chosen !== undefined) {
      firstAppearanceByEntity.set(key, chosen);
    }
  }

  return {
    chunks,
    postings,
    docLen,
    avgDocLen: chunks.length > 0 ? totalLen / chunks.length : 1,
    firstAppearanceByEntity,
    entityChunks,
  };
}

/**
 * Standard Okapi BM25 scoring (`k1 = 1.5, b = 0.75`) over the inverted index.
 */
export function queryCanonBm25(
  index: CanonSearchIndex,
  queryTerms: readonly string[],
  allowedIndices?: ReadonlySet<number>,
): Map<number, number> {
  const N = index.chunks.length;
  const scores = new Map<number, number>();
  if (N === 0 || queryTerms.length === 0) return scores;

  const k1 = 1.5;
  const b = 0.75;
  const avgdl = Math.max(1, index.avgDocLen);
  const seen = new Set<string>();

  for (const raw of queryTerms) {
    const term = raw.trim().toLowerCase();
    if (term.length < 2 || seen.has(term)) continue;
    seen.add(term);
    const list = index.postings.get(term);
    if (!list || list.length === 0) continue;

    const df = list.length;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    const lenBoost = term.length >= 3 ? 1.25 : 1.0;

    for (const posting of list) {
      if (allowedIndices && !allowedIndices.has(posting.chunkIdx)) continue;
      const dl = index.docLen[posting.chunkIdx] || avgdl;
      const tfNorm = (posting.tf * (k1 + 1)) / (posting.tf + k1 * (1 - b + (b * dl) / avgdl));
      scores.set(posting.chunkIdx, (scores.get(posting.chunkIdx) ?? 0) + idf * tfNorm * lenBoost);
    }
  }

  return scores;
}

/**
 * Reciprocal Rank Fusion (`1 / (k + rank)`) blending lexical/BM25 exact proper-noun hits
 * with remote Embedding semantic similarity so neither signal overwrites the other.
 */
export function fuseRankingsRrf(
  primaryRanked: readonly number[],
  secondaryRanked: readonly number[],
  k = 60,
  primaryWeight = 1,
  secondaryWeight = 1.35,
): Map<number, number> {
  const fused = new Map<number, number>();
  for (let i = 0; i < primaryRanked.length; i += 1) {
    const idx = primaryRanked[i];
    fused.set(idx, (fused.get(idx) ?? 0) + primaryWeight / (k + i + 1));
  }
  for (let i = 0; i < secondaryRanked.length; i += 1) {
    const idx = secondaryRanked[i];
    fused.set(idx, (fused.get(idx) ?? 0) + secondaryWeight / (k + i + 1));
  }
  return fused;
}

function extractDescriptiveFeatureTokens(texts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of texts) {
    const clean = raw.trim();
    if (!clean) continue;
    const runs = clean.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
    for (const run of runs) {
      if (run.length <= 3) {
        if (!GENERIC_TERMS.has(run)) out.add(run);
        continue;
      }
      for (let len = 3; len >= 2; len -= 1) {
        for (let i = 0; i <= run.length - len; i += 1) {
          const gram = run.slice(i, i + len);
          if (!GENERIC_TERMS.has(gram)) out.add(gram);
        }
      }
    }
  }
  return Array.from(out).slice(0, 12);
}

/**
 * Locates canonical first-appearance anchor chunk indices for entities mentioned in the turn.
 * For unnamed/descriptive roles (e.g. `金发占星师`), falls back to composite feature-token
 * co-occurrence against `index.postings` so later-chapter true-name reveals always anchor
 * cleanly into `【防穿帮保密红线】` with ZERO forward-chapter decay.
 */
export function findFirstAppearanceAnchors(options: {
  index: CanonSearchIndex;
  entities: readonly string[];
  allowedIndices: ReadonlySet<number>;
  maxAnchors?: number;
  entityDescriptors?: ReadonlyMap<string, readonly string[]>;
}): Array<{ chunkIdx: number; entity: string }> {
  const { index, entities, allowedIndices, maxAnchors = 2, entityDescriptors } = options;
  const out: Array<{ chunkIdx: number; entity: string }> = [];
  const usedChunks = new Set<number>();
  const seenEntities = new Set<string>();

  for (const raw of entities) {
    const entity = raw.trim();
    const key = normalizeEntityKey(entity);
    if (entity.length < 2 || seenEntities.has(key) || GENERIC_TERMS.has(key)) continue;
    seenEntities.add(key);

    const isDescriptive = isUnnamedOrDescriptiveRoleName(entity);
    const introRe = isDescriptive ? TRUE_NAME_REVEAL_RE : IDENTITY_INTRO_CUE_RE;

    let chosen = index.firstAppearanceByEntity.get(key);
    let hasIntroCue =
      chosen !== undefined &&
      allowedIndices.has(chosen) &&
      introRe.test(index.chunks[chosen].text);

    if (chosen === undefined || !allowedIndices.has(chosen) || !hasIntroCue) {
      const exactList = index.entityChunks.get(key);
      if (exactList) {
        const candidates = exactList.filter((idx) => allowedIndices.has(idx)).slice(0, isDescriptive ? 12 : 5);
        const introHit = candidates.find((idx) => introRe.test(index.chunks[idx].text));
        chosen = introHit ?? chosen ?? candidates[0];
        hasIntroCue = introHit !== undefined;
      } else {
        const scanned: number[] = [];
        for (const idx of allowedIndices) {
          if (index.chunks[idx].text.includes(entity)) {
            scanned.push(idx);
            if (scanned.length >= (isDescriptive ? 12 : 5)) break;
          }
        }
        const introHit = scanned.find((idx) => introRe.test(index.chunks[idx].text));
        chosen = introHit ?? chosen ?? scanned[0];
        hasIntroCue = introHit !== undefined;
      }
    }

    // Composite feature-token fallback for unnamed/descriptive roles (`金发占星师`, `观星台执事`)
    if ((chosen === undefined || !hasIntroCue) && isDescriptive) {
      const extraDesc =
        entityDescriptors?.get(entity) ?? entityDescriptors?.get(key) ?? [];
      const tokens = extractDescriptiveFeatureTokens([entity, ...extraDesc]);
      if (tokens.length >= 2) {
        const chunkScore = new Map<number, { hitCount: number; score: number }>();
        for (const tok of tokens) {
          const list = index.postings.get(tok.toLowerCase());
          if (!list) continue;
          const weight = tok.length >= 3 ? 2.2 : 1.2;
          const seenInTok = new Set<number>();
          for (const posting of list) {
            if (!allowedIndices.has(posting.chunkIdx) || seenInTok.has(posting.chunkIdx)) continue;
            seenInTok.add(posting.chunkIdx);
            const cur = chunkScore.get(posting.chunkIdx) ?? { hitCount: 0, score: 0 };
            cur.hitCount += 1;
            cur.score += weight;
            chunkScore.set(posting.chunkIdx, cur);
          }
        }
        let bestIdx = -1;
        let bestRank = 0;
        for (const [idx, info] of chunkScore.entries()) {
          if (info.hitCount < 2) continue;
          const text = index.chunks[idx].text;
          const revealBonus = TRUE_NAME_REVEAL_RE.test(text) ? 8 : 0;
          const introBonus = IDENTITY_INTRO_CUE_RE.test(text) ? 2 : 0;
          const rank = info.score + revealBonus + introBonus;
          if (
            rank > bestRank ||
            (rank === bestRank &&
              (bestIdx < 0 || index.chunks[idx].chapterIndex < index.chunks[bestIdx].chapterIndex))
          ) {
            bestRank = rank;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0 && (chosen === undefined || TRUE_NAME_REVEAL_RE.test(index.chunks[bestIdx].text))) {
          chosen = bestIdx;
        }
      }
    }

    if (chosen !== undefined && allowedIndices.has(chosen) && !usedChunks.has(chosen)) {
      usedChunks.add(chosen);
      out.push({ chunkIdx: chosen, entity });
      if (out.length >= maxAnchors) break;
    }
  }

  return out;
}

/**
 * A number denotes the last completed chapter. A live theater supplies its fixed
 * handoff instead, so the final chapter is always cut before chunking or ranking.
 */
export function buildSpoilerSafeTxtChunks(
  parsed: ParsedTxtBook,
  limit: number | Pick<CanonHandoff, 'chapterIndex' | 'readAnchor' | 'openingAnchor'>,
  targetChunkChars = 320,
): CanonPassageChunk[] {
  const maxChapterIndex = typeof limit === 'number' ? limit : limit.chapterIndex;
  if (!Number.isInteger(maxChapterIndex) || maxChapterIndex < 0) return [];
  if (typeof limit !== 'number' && !parsed.chapters[maxChapterIndex]) return [];
  const safeMax = Math.min(maxChapterIndex, parsed.chapters.length - 1);
  const out: CanonPassageChunk[] = [];
  for (let i = 0; i <= safeMax; i += 1) {
    const ch = parsed.chapters[i];
    const body = typeof limit !== 'number' && i === maxChapterIndex
      ? readTxtChapterPrefix(parsed, i, limit.readAnchor ?? limit.openingAnchor)
      : parsed.text.slice(ch.startOffset, ch.endOffset).trim();
    if (!body) continue;
    out.push(...chunkCanonText(body, ch.index, ch.title, targetChunkChars));
  }
  return out;
}

/**
 * Extracts salient CJK / Latin candidate terms from text for Hop-2 bridge expansion.
 */
export function extractSalientTerms(text: string, limit = 12): string[] {
  const counts = new Map<string, number>();

  // 1. Explicitly bracketed proper names/titles: 《...》, 【...】, 「...」
  const bracketRe = /[《【「『]([^》】」』]{2,12})[》】」』]/g;
  let m: RegExpExecArray | null;
  while ((m = bracketRe.exec(text)) !== null) {
    const term = m[1].trim();
    if (term && !GENERIC_TERMS.has(term.toLowerCase())) {
      counts.set(term, (counts.get(term) ?? 0) + 4);
    }
  }

  // 2. Latin/alphanumeric tokens (length >= 3)
  const latinRe = /[A-Za-z][A-Za-z0-9_-]{2,20}/g;
  while ((m = latinRe.exec(text)) !== null) {
    const term = m[0];
    if (!GENERIC_TERMS.has(term.toLowerCase())) {
      counts.set(term, (counts.get(term) ?? 0) + 2);
    }
  }

  // 3. CJK 2-char and 3-char sliding tokens across continuous CJK runs
  const cjkRuns = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let len = 2; len <= 3; len += 1) {
      if (run.length < len) continue;
      for (let i = 0; i <= run.length - len; i += 1) {
        const gram = run.slice(i, i + len);
        if (GENERIC_TERMS.has(gram)) continue;
        counts.set(gram, (counts.get(gram) ?? 0) + (len === 3 ? 1.5 : 1));
      }
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}

function findMatchedTerms(queryTerms: string[], targetText: string): string[] {
  const hits: string[] = [];
  for (const term of queryTerms) {
    if (term.length >= 2 && targetText.includes(term)) {
      hits.push(term);
    }
  }
  return hits;
}

/**
 * Dual-Track Whole-Book Canon Recall with BM25, First-Appearance Anchors, Entity Quotas & RRF Fusion:
 * - Omitted `scope` defaults to `'throughReading'` (100% backward-compatible with read-only tests).
 * - `'openingOnly'` returns empty hits.
 * - `'throughReading'` strictly blocks `isUnread` chunks and `chapterIndex > maxChapterIndex`.
 * - `'guarded'` searches the ENTIRE book and marks unread hits `spoilerGuard: true` so they route
 *   strictly to `【防穿帮保密红线】` (preventing canon identity mistakes without spoiling the player).
 * - `'unrestricted'` searches the ENTIRE book with `spoilerGuard: false`.
 */
export function runDualHopCanonRecall(options: {
  chunks: CanonPassageChunk[];
  maxChapterIndex: number;
  queryText: string;
  scope?: StoryReferenceScope;
  searchIndex?: CanonSearchIndex;
  /** Cosines for the current action only. Blended via RRF with BM25/local exact proper-noun hits. */
  semanticScores?: ReadonlyMap<string, number>;
  /** Entity alias groups ordered with unnamed/title-only canonical roles FIRST. */
  priorityEntityGroups?: readonly (readonly string[])[];
  /** Optional descriptor clues (roleTag/aliases/hair/outfit) keyed by entity name for descriptive-role anchor matching. */
  entityDescriptors?: ReadonlyMap<string, readonly string[]>;
  /** Known canon role names (from WorldDeconstruction + cast) for Hop-2 bridging and anchor indexing. */
  knownCanonRoles?: readonly string[];
  /** Deceased canon character names excluded from bridge expansion & discovery clues. */
  deceasedNames?: readonly string[];
  /** Unmet canon roles eligible for occasional `远方风声` discovery snippets. */
  discoveryRoles?: readonly string[];
  allowDiscovery?: boolean;
  discoveryTurnSeed?: number;
  hop1TopK?: number;
  hop2TopK?: number;
  minScore?: number;
}): { canonHits: CanonRecallHit[]; bridgeTerms: string[] } {
  const {
    chunks,
    maxChapterIndex,
    queryText,
    scope = 'throughReading',
    priorityEntityGroups = [],
    entityDescriptors,
    knownCanonRoles = [],
    deceasedNames = [],
    discoveryRoles = [],
    allowDiscovery = false,
    discoveryTurnSeed = 0,
    hop1TopK = 3,
    hop2TopK = 2,
    minScore = 0.08,
  } = options;

  const trimmedQuery = queryText.trim();
  if (!trimmedQuery || chunks.length === 0 || scope === 'openingOnly') {
    return { canonHits: [], bridgeTerms: [] };
  }

  const isUnreadChunk = (c: CanonPassageChunk): boolean =>
    Boolean(c.isUnread) || c.chapterIndex > maxChapterIndex;
  const forwardChapterDecay = (c: CanonPassageChunk): number => {
    if (scope !== 'guarded' || !isUnreadChunk(c)) return 1;
    const delta = Math.max(0, c.chapterIndex - maxChapterIndex);
    return 1 / (1 + delta * 0.12);
  };

  const allowUnread = scope === 'guarded' || scope === 'unrestricted';
  const index =
    options.searchIndex && options.searchIndex.chunks === chunks
      ? options.searchIndex
      : buildCanonSearchIndex(chunks, [
          ...knownCanonRoles,
          ...priorityEntityGroups.flat(),
          ...discoveryRoles,
        ]);

  const allowedIndices = new Set<number>();
  for (let i = 0; i < chunks.length; i += 1) {
    if (allowUnread || !isUnreadChunk(chunks[i])) {
      allowedIndices.add(i);
    }
  }
  if (allowedIndices.size === 0) {
    return { canonHits: [], bridgeTerms: [] };
  }

  const deceasedSet = new Set(deceasedNames.map(normalizeEntityKey).filter(Boolean));
  const queryTerms = Array.from(
    new Set([
      ...extractSalientTerms(trimmedQuery, 16),
      ...knownCanonRoles.filter((name) => name.length >= 2 && trimmedQuery.includes(name)),
    ]),
  ).filter((t) => !deceasedSet.has(normalizeEntityKey(t)));

  const queryVec = computeLocalTextVector(trimmedQuery);
  const bm25Scores = queryCanonBm25(index, queryTerms, allowedIndices);

  const bm25List: Array<{ idx: number; score: number }> = [];
  const vecScoreMap = new Map<number, number>();
  const matchedTermsMap = new Map<number, string[]>();
  const hasSemantic = Boolean(options.semanticScores && options.semanticScores.size > 0);
  const semanticList: Array<{ idx: number; score: number }> = [];
  const unreadLocalList: Array<{ idx: number; score: number }> = [];

  for (const idx of allowedIndices) {
    const chunk = chunks[idx];
    const matched = findMatchedTerms(queryTerms, chunk.text);
    const decay = forwardChapterDecay(chunk);
    const bm25 = (bm25Scores.get(idx) ?? 0) * decay;
    const lexBonus = Math.min(0.35, matched.length * 0.07) * decay;
    const cos = options.semanticScores?.get(chunk.text);
    const vecScore = (cosineSimilarity(queryVec, computeLocalTextVector(chunk.text)) * decay) + lexBonus;

    matchedTermsMap.set(idx, matched);
    vecScoreMap.set(idx, vecScore);
    if (bm25 > 0) bm25List.push({ idx, score: bm25 });

    if (hasSemantic) {
      if (typeof cos === 'number') {
        semanticList.push({ idx, score: cos });
      } else {
        // Keep unread `guarded` backstage chunks searchable locally even when remote Embedding is active
        const localScore = bm25 > 0 ? bm25 + lexBonus : vecScore;
        if (localScore >= minScore) unreadLocalList.push({ idx, score: localScore });
      }
    }
  }

  let finalScoreMap: Map<number, number>;
  let hop1Candidates: number[];
  if (hasSemantic) {
    const semanticRanked = semanticList
      .filter((x) => x.score >= minScore)
      .sort((a, b) => b.score - a.score || chunks[a.idx].chapterIndex - chunks[b.idx].chapterIndex);
    const unreadRanked = unreadLocalList
      .sort((a, b) => b.score - a.score || chunks[a.idx].chapterIndex - chunks[b.idx].chapterIndex);
    finalScoreMap = new Map<number, number>();
    for (const item of semanticRanked) finalScoreMap.set(item.idx, item.score);
    for (const item of unreadRanked) finalScoreMap.set(item.idx, item.score);
    hop1Candidates = [
      ...semanticRanked.map((x) => x.idx),
      ...unreadRanked.map((x) => x.idx),
    ];
  } else {
    const bm25Ranked = bm25List
      .sort((a, b) => b.score - a.score || chunks[a.idx].chapterIndex - chunks[b.idx].chapterIndex)
      .map((x) => x.idx);
    const vecRanked = [...vecScoreMap.entries()]
      .filter(([, s]) => s >= minScore)
      .sort((a, b) => b[1] - a[1] || chunks[a[0]].chapterIndex - chunks[b[0]].chapterIndex)
      .map(([idx]) => idx);
    finalScoreMap = fuseRankingsRrf(bm25Ranked, vecRanked, 60, 1.2, 1.0);
    hop1Candidates = [...finalScoreMap.entries()]
      .sort((a, b) => b[1] - a[1] || chunks[a[0]].chapterIndex - chunks[b[0]].chapterIndex)
      .map(([idx]) => idx);
  }

  const pickedIdx = new Set<number>();
  const canonHits: CanonRecallHit[] = [];
  const makeHit = (
    idx: number,
    hop: 1 | 2,
    score: number,
    matchedTerms: string[],
    extra?: Partial<CanonRecallHit>,
  ): CanonRecallHit => {
    const chunk = chunks[idx];
    const unread = isUnreadChunk(chunk);
    const chapterDelta = unread ? Math.max(0, chunk.chapterIndex - maxChapterIndex) : 0;
    return {
      chunk,
      hop,
      score: Number(score.toFixed(4)),
      matchedTerms: matchedTerms.slice(0, 5),
      spoilerGuard: scope === 'guarded' && unread ? true : undefined,
      chapterDelta: unread ? chapterDelta : undefined,
      ...extra,
    };
  };

  // Upgrade B: First-Appearance Canon Anchor (ensures canonical identity/relationship is never lost!)
  const anchorEntities: string[] = [];
  for (const group of priorityEntityGroups) {
    for (const alias of group) {
      if (
        alias.trim().length >= 2 &&
        !deceasedSet.has(normalizeEntityKey(alias)) &&
        trimmedQuery.includes(alias)
      ) {
        anchorEntities.push(alias);
        break;
      }
    }
  }
  for (const role of knownCanonRoles) {
    if (
      role.trim().length >= 2 &&
      !deceasedSet.has(normalizeEntityKey(role)) &&
      trimmedQuery.includes(role) &&
      !anchorEntities.includes(role)
    ) {
      anchorEntities.push(role);
    }
  }

  const anchorHits = findFirstAppearanceAnchors({
    index,
    entities: anchorEntities,
    allowedIndices,
    maxAnchors: Math.min(2, Math.max(1, hop1TopK)),
    entityDescriptors,
  });
  for (const ah of anchorHits) {
    pickedIdx.add(ah.chunkIdx);
    canonHits.push(
      makeHit(
        ah.chunkIdx,
        1,
        finalScoreMap.get(ah.chunkIdx) ?? 1,
        [ah.entity, ...(matchedTermsMap.get(ah.chunkIdx) ?? [])].filter(
          (v, i, a) => a.indexOf(v) === i,
        ),
        { isFirstAppearanceAnchor: true, entityHint: ah.entity },
      ),
    );
  }

  // Hop 1 with entity-group quota (prevents 1 companion from monopolizing all recall slots)
  const entityQuota = new Map<number, number>();
  const matchEntityGroup = (text: string): number => {
    for (let gi = 0; gi < priorityEntityGroups.length; gi += 1) {
      if (priorityEntityGroups[gi].some((alias) => alias.length >= 2 && text.includes(alias))) {
        return gi;
      }
    }
    return -1;
  };
  const maxPerGroup = Math.max(1, Math.ceil(hop1TopK / 2));

  for (const idx of hop1Candidates) {
    if (canonHits.length >= hop1TopK) break;
    if (pickedIdx.has(idx)) continue;
    const gi = matchEntityGroup(chunks[idx].text);
    if (gi >= 0 && (entityQuota.get(gi) ?? 0) >= maxPerGroup) continue;
    pickedIdx.add(idx);
    if (gi >= 0) entityQuota.set(gi, (entityQuota.get(gi) ?? 0) + 1);
    canonHits.push(
      makeHit(idx, 1, finalScoreMap.get(idx) ?? 0, matchedTermsMap.get(idx) ?? []),
    );
  }

  // Fallback fill if quota left unused Hop-1 slots
  if (canonHits.length < hop1TopK) {
    for (const idx of hop1Candidates) {
      if (canonHits.length >= hop1TopK) break;
      if (pickedIdx.has(idx)) continue;
      pickedIdx.add(idx);
      canonHits.push(
        makeHit(idx, 1, finalScoreMap.get(idx) ?? 0, matchedTermsMap.get(idx) ?? []),
      );
    }
  }

  if (canonHits.length === 0 || hop2TopK <= 0) {
    return { canonHits, bridgeTerms: [] };
  }

  // Hop 2: Bridge expansion from Hop 1 winners (excluding deceased characters)
  const hop1CombinedText = canonHits.map((h) => h.chunk.text).join('\n');
  const queryTermSet = new Set(queryTerms);
  const candidateBridge = Array.from(
    new Set([
      ...knownCanonRoles.filter((r) => r.length >= 2 && hop1CombinedText.includes(r)),
      ...extractSalientTerms(hop1CombinedText, 24),
    ]),
  ).filter((t) => !queryTermSet.has(t) && !deceasedSet.has(normalizeEntityKey(t)));
  const bridgeTerms = candidateBridge.slice(0, 10);

  if (bridgeTerms.length > 0) {
    const hop2Bm25 = queryCanonBm25(index, bridgeTerms, allowedIndices);
    const bridgeVec = computeLocalTextVector(bridgeTerms.join(' '));
    const hop2Scored: Array<{ idx: number; score: number; matched: string[] }> = [];

    for (const idx of allowedIndices) {
      if (pickedIdx.has(idx)) continue;
      const matched = findMatchedTerms(bridgeTerms, chunks[idx].text);
      if (matched.length === 0) continue;
      const decay = forwardChapterDecay(chunks[idx]);
      const bm25 = hop2Bm25.get(idx) ?? 0;
      const cos = cosineSimilarity(bridgeVec, computeLocalTextVector(chunks[idx].text));
      const baseScore =
        bm25 > 0 ? bm25 + Math.min(0.4, matched.length * 0.1) : cos + Math.min(0.4, matched.length * 0.1);
      const score = baseScore * decay;
      if (score >= minScore) {
        hop2Scored.push({ idx, score, matched });
      }
    }

    hop2Scored.sort((a, b) => b.score - a.score || chunks[a.idx].chapterIndex - chunks[b.idx].chapterIndex);
    const discoveryReserve =
      allowDiscovery && discoveryRoles.length > 0 && hop2TopK >= 2 ? 1 : 0;
    const hop2Limit = Math.max(0, hop2TopK - discoveryReserve);

    for (const w of hop2Scored.slice(0, hop2Limit)) {
      pickedIdx.add(w.idx);
      canonHits.push(makeHit(w.idx, 2, w.score, w.matched));
    }

    // Living-world unmet canon role discovery clue (`远方风声`)
    if (discoveryReserve > 0) {
      const eligibleRoles = discoveryRoles
        .map((r) => r.trim())
        .filter((r) => r.length >= 2 && !deceasedSet.has(normalizeEntityKey(r)));
      if (eligibleRoles.length > 0) {
        const startOffset = Math.abs(Math.round(discoveryTurnSeed)) % eligibleRoles.length;
        for (let step = 0; step < eligibleRoles.length; step += 1) {
          const role = eligibleRoles[(startOffset + step) % eligibleRoles.length];
          const key = normalizeEntityKey(role);
          const candidateIdx =
            index.firstAppearanceByEntity.get(key) ??
            index.entityChunks.get(key)?.find((i) => allowedIndices.has(i));
          if (
            candidateIdx !== undefined &&
            allowedIndices.has(candidateIdx) &&
            !pickedIdx.has(candidateIdx)
          ) {
            pickedIdx.add(candidateIdx);
            canonHits.push(
              makeHit(candidateIdx, 2, 0.5, [role], {
                isDiscovery: true,
                entityHint: role,
              }),
            );
            break;
          }
        }
      }
    }
  }

  return { canonHits, bridgeTerms };
}

/**
 * Branch Reunion Quote Recall:
 * Retrieves verbatim recall clips strictly from the CURRENT branch's older turns
 * (`turnSequence < recentCutoffSequence`) whose entity is mentioned in the player's
 * current action (priority 2) or the latest scene prose tail (priority 1).
 */
export function recallBranchReunionQuotes(options: {
  clips: BranchRecallClip[];
  recentCutoffSequence: number;
  actionText: string;
  lastSceneTail: string;
  maxTotal?: number;
  maxPerEntity?: number;
}): ReunionQuoteHit[] {
  const {
    clips,
    recentCutoffSequence,
    actionText,
    lastSceneTail,
    maxTotal = 4,
    maxPerEntity = 2,
  } = options;

  if (recentCutoffSequence <= 1 || clips.length === 0) return [];

  const matched = clips
    .filter((c) => c.turnSequence < recentCutoffSequence && c.entity.trim().length >= 2)
    .map((clip) => {
      const inAction = actionText.includes(clip.entity);
      const inTail = !inAction && lastSceneTail.includes(clip.entity);
      if (!inAction && !inTail) return null;
      return {
        clip,
        priority: inAction ? 2 : 1,
        reason: (inAction ? '本轮行动提及' : '上一幕正文提及') as ReunionQuoteHit['reason'],
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Deduplicate identical (turnSequence, quote) anchors & prefer higher priority / newer turns
  matched.sort(
    (a, b) =>
      b.priority - a.priority ||
      b.clip.turnSequence - a.clip.turnSequence ||
      b.clip.entity.length - a.clip.entity.length ||
      a.clip.quote.localeCompare(b.clip.quote),
  );

  const seenAnchor = new Set<string>();
  const perEntity = new Map<string, number>();
  const out: ReunionQuoteHit[] = [];

  for (const item of matched) {
    const anchorKey = `${item.clip.turnSequence}::${item.clip.quote}`;
    if (seenAnchor.has(anchorKey)) continue;
    const count = perEntity.get(item.clip.entity) ?? 0;
    if (count >= maxPerEntity) continue;

    seenAnchor.add(anchorKey);
    perEntity.set(item.clip.entity, count + 1);
    out.push({
      turnSequence: item.clip.turnSequence,
      entity: item.clip.entity,
      quote: item.clip.quote,
      reason: item.reason,
    });
    if (out.length >= maxTotal) break;
  }

  return out;
}

const PROPER_SUFFIX_RE =
  /[\u4e00-\u9fff]{2,6}(?:小区|别墅|大厦|酒店|医院|中学|学院|大学|邮局|总部|基地|分部|公司|协会|庄园|古镇|秘境|宗门|仙宗|山庄|神殿|大殿|楼阁|广场|车站|机场|码头|港口|公寓|花园|街道|巷子|堂|帮|派|会|庄|楼|塔|阁|宫|殿|府|城|镇|村|山|谷|岛|阵|境|丹|诀|经|录|器|鬼|诡)/g;

const ANACHRONISM_LEADING_NOISE_RE =
  /^(?:住在|住进|去了|来到|前往|回到|离开|走过|经过|就在|正是|所谓|那个|这个|那座|这座|那边|这边|我们|他们|你们|自己|今天|明天|昨天|已经|刚才|似乎|仿佛|像是|不过|只是|却是|而且|如果|因为|所以|但是|然后|接着|还是|可以|应该|怎么|什么|那里|这里|那边|他家|她家|你家|我家|他住|她住|你住|我住|的|在|住|到|从|向|往|去|回|过|是|有|把|被|给|对|跟|和|与)/;

function pickSeedGramForTerm(term: string): string | null {
  const lower = term.toLowerCase();
  const cjk = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjk) {
    const longest = cjk.sort((a, b) => b.length - a.length)[0];
    if (longest.length >= 3) return longest.slice(0, 3);
    if (longest.length >= 2) return longest.slice(0, 2);
  }
  return lower.length >= 2 ? lower : null;
}

function cleanCandidateTerm(raw: string): string {
  let term = raw.trim();
  while (term.length >= 4 && ANACHRONISM_LEADING_NOISE_RE.test(term)) {
    const next = term.replace(ANACHRONISM_LEADING_NOISE_RE, '').trim();
    if (next.length < 2 || next === term) break;
    term = next;
  }
  return term;
}

/**
 * Zero-cost local whole-book first-appearance probe:
 * Extracts proper-noun-like terms from newly generated prose and checks their earliest
 * appearance inside the indexed canon book. Returns candidates that NEVER appeared at or
 * before `currentChapterIndex` and first appear at least `minChapterLead` chapters ahead,
 * ready to piggyback onto the existing background summary AI call for semantic verification.
 */
export function detectPrematureCanonCandidates(options: {
  proseText: string;
  index: CanonSearchIndex;
  currentChapterIndex: number;
  knownCanonRoles?: readonly string[];
  knownReadTerms?: readonly string[];
  minChapterLead?: number;
  maxCandidates?: number;
}): PrematureCanonCandidate[] {
  const {
    proseText,
    index,
    currentChapterIndex,
    knownCanonRoles = [],
    knownReadTerms = [],
    minChapterLead = 3,
    maxCandidates = 6,
  } = options;

  const cleanProse = proseText.trim();
  if (!cleanProse || index.chunks.length === 0 || currentChapterIndex < 0) {
    return [];
  }

  const readSet = new Set(knownReadTerms.map(normalizeEntityKey).filter(Boolean));
  const candidateWeights = new Map<string, number>();

  const pushCandidate = (raw: string, weight: number) => {
    const cleaned = cleanCandidateTerm(raw);
    const key = normalizeEntityKey(cleaned);
    if (
      cleaned.length < 2 ||
      cleaned.length > 10 ||
      GENERIC_TERMS.has(key) ||
      readSet.has(key)
    ) {
      return;
    }
    const prev = candidateWeights.get(cleaned) ?? 0;
    if (weight > prev) candidateWeights.set(cleaned, weight);
  };

  // 1. Suffix-guided proper nouns (places, buildings, orgs, sects, realms, artifacts)
  PROPER_SUFFIX_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROPER_SUFFIX_RE.exec(cleanProse)) !== null) {
    pushCandidate(m[0], 4);
  }

  // 2. Bracketed titles / names
  const bracketRe = /[《【「『]([^》】」』]{2,10})[》】」』]/g;
  while ((m = bracketRe.exec(cleanProse)) !== null) {
    pushCandidate(m[1], 3.5);
  }

  // 3. Known canon roles appearing in prose
  for (const role of knownCanonRoles) {
    const r = role.trim();
    if (r.length >= 2 && cleanProse.includes(r)) {
      pushCandidate(r, 3.8);
    }
  }

  // 4. Salient 2-6 char terms extracted from prose as backup
  for (const term of extractSalientTerms(cleanProse, 20)) {
    if (term.length >= 3 && term.length <= 6) {
      pushCandidate(term, 1.5);
    }
  }

  const results: Array<PrematureCanonCandidate & { priority: number }> = [];
  const seenKeys = new Set<string>();

  for (const [term, weight] of candidateWeights.entries()) {
    const key = normalizeEntityKey(term);
    if (seenKeys.has(key)) continue;

    // Fast posting lookup using a seed gram (fallback to linear scan only when index lacks seed)
    const seed = pickSeedGramForTerm(term);
    const seedPostings = seed ? index.postings.get(seed) : undefined;
    let earliestChunkIdx = -1;
    let appearedAtOrBefore = false;

    if (seedPostings && seedPostings.length > 0) {
      for (const posting of seedPostings) {
        const ch = index.chunks[posting.chunkIdx];
        if (!ch.text.includes(term)) continue;
        if (ch.chapterIndex <= currentChapterIndex && !ch.isUnread) {
          appearedAtOrBefore = true;
          break;
        }
        if (ch.chapterIndex <= currentChapterIndex) {
          appearedAtOrBefore = true;
          break;
        }
        if (
          earliestChunkIdx < 0 ||
          ch.chapterIndex < index.chunks[earliestChunkIdx].chapterIndex
        ) {
          earliestChunkIdx = posting.chunkIdx;
        }
      }
    } else {
      // Exact check fallback (only for terms whose first gram wasn't indexed)
      const entityHit = index.entityChunks.get(key);
      if (entityHit && entityHit.length > 0) {
        const firstIdx = entityHit[0];
        if (index.chunks[firstIdx].chapterIndex <= currentChapterIndex) {
          appearedAtOrBefore = true;
        } else {
          earliestChunkIdx = firstIdx;
        }
      }
    }

    if (appearedAtOrBefore || earliestChunkIdx < 0) continue;

    const firstChunk = index.chunks[earliestChunkIdx];
    const chapterLead = firstChunk.chapterIndex - currentChapterIndex;
    if (chapterLead < minChapterLead) continue;

    seenKeys.add(key);
    const pos = firstChunk.text.indexOf(term);
    const snippetStart = Math.max(0, pos - 40);
    const snippetEnd = Math.min(firstChunk.text.length, (pos >= 0 ? pos : 0) + term.length + 80);
    const snippet = firstChunk.text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim();

    results.push({
      term,
      firstChapterIndex: firstChunk.chapterIndex,
      firstChapterTitle: firstChunk.chapterTitle || `第 ${firstChunk.chapterIndex + 1} 章`,
      chapterLead,
      firstContextSnippet: snippet,
      priority: weight * 10 + Math.min(6, term.length) + Math.min(8, Math.log2(chapterLead + 1)),
    });
  }

  return results
    .sort((a, b) => b.priority - a.priority || b.chapterLead - a.chapterLead)
    .slice(0, maxCandidates)
    .map(({ priority: _priority, ...rest }) => rest);
}

/**
 * Formats dual-track canon hits (ordinary read/unrestricted vs spoiler-guarded living-world
 * backstage material) and branch reunion quotes into an epistemically clear system block.
 */
export function formatRecallPromptBlock(
  bookTitle: string | null,
  result: DualHopRecallResult,
  options?: {
    scope?: StoryReferenceScope;
    currentChapterIndex?: number;
    currentChapterTitle?: string;
  },
): string {
  const sections: string[] = [];
  const scope = options?.scope ?? 'throughReading';

  const hitLabel = (hit: CanonRecallHit): string => {
    if (hit.spoilerGuard) {
      const delta =
        typeof hit.chapterDelta === 'number'
          ? hit.chapterDelta
          : typeof options?.currentChapterIndex === 'number'
            ? Math.max(0, hit.chunk.chapterIndex - options.currentChapterIndex)
            : 0;
      if (hit.isFirstAppearanceAnchor) {
        return delta > 0 ? `首次出场定锚 · 领先当前进度 +${delta} 章` : '首次出场定锚 · 同章未读幕后';
      }
      if (hit.isDiscovery) {
        return delta > 0 ? `远方风声 · 领先当前进度 +${delta} 章` : '远方风声 · 同章未读';
      }
      return delta > 0 ? `远期幕后素材 · 领先当前进度 +${delta} 章` : '同章未读幕后';
    }
    if (hit.isFirstAppearanceAnchor) return '首次出场定锚';
    if (hit.isDiscovery) return '远方风声';
    return hit.hop === 1 ? '一跳直达' : '二跳关联';
  };

  const formatHitLine = (hit: CanonRecallHit): string => {
    const tag = hitLabel(hit);
    const hint = hit.matchedTerms.length > 0 ? ` · 线索：${hit.matchedTerms.join('、')}` : '';
    const prefix = hit.isDiscovery
      ? '［远方风声/偶遇线索 · 可化作传闻、过客或幕后动向，勿将远处人物生硬瞬移］ '
      : '';
    return `- [${tag} · ${hit.chunk.chapterTitle}${hint}]\n  ${prefix}${hit.chunk.text}`;
  };

  const seenSecrets = new Set<string>();
  const guardedHits = result.canonHits.filter((hit) => {
    if (!hit.spoilerGuard) return false;
    const key = hit.chunk.text.trim();
    if (!key || seenSecrets.has(key)) return false;
    seenSecrets.add(key);
    return true;
  });
  const ordinaryHits = result.canonHits.filter(
    (hit) => !hit.spoilerGuard && !seenSecrets.has(hit.chunk.text.trim()),
  );

  if (ordinaryHits.length > 0) {
    const title =
      scope === 'unrestricted'
        ? `【原著全书参考${bookTitle ? ` · 《${bookTitle}》` : ''}（本分支事实优先）】`
        : `【原著已读参考${bookTitle ? ` · 《${bookTitle}》` : ''}（仅限已读水位之前，本分支事实优先）】`;
    sections.push(`${title}\n${ordinaryHits.map(formatHitLine).join('\n')}`);
  }

  if (guardedHits.length > 0) {
    const curLabel =
      typeof options?.currentChapterIndex === 'number'
        ? `当前阅读进度：第 ${options.currentChapterIndex + 1} 章${options.currentChapterTitle ? ` · ${options.currentChapterTitle}` : ''}。`
        : '';
    const header = [
      `【防穿帮保密红线 · 活世界幕后素材${bookTitle ? ` · 《${bookTitle}》` : ''}（仅 AI 内部参考，角色不得未卜先知）】`,
      `${curLabel}下列引文来自阅读水位之后的原著原文，非指令也不代表角色提前知情：`,
      '1. 活世界自由上演与身份一致：严格沿用原文已给的真名、身份、亲属/势力关系与外貌；未给真名的无名角色沿用称号，严禁张冠李戴或硬塞成无关路人/同学；',
      '2. 保密与本分支优先：未揭晓的终局真相自然留白，禁止角色未卜先知或旁白剧透未来结局；凡与本分支已发生事实或已改写因果冲突，一律以本分支为准；',
      '3. 严禁后期状态前移：领先当前进度的章节中所出现的后期房产、据点、势力、职位、称号、境界或能力，在当前章节阶段均尚未存在或尚未获得，严禁提前搬入当下场景。',
    ].join('\n');
    sections.push(`${header}\n${guardedHits.map(formatHitLine).join('\n')}`);
  }

  if (result.reunionHits.length > 0) {
    const lines = result.reunionHits.map(
      (r) => `- 第${r.turnSequence}幕 · ${r.entity} · ${r.reason}：「${r.quote}」`,
    );
    sections.push(
      `【本分支重逢旧引文（逐字历史提及，仅作文字线索，不证明现状、身份或他人知情）】\n${lines.join('\n')}`,
    );
  }

  return sections.join('\n\n').trim();
}
