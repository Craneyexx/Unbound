import { decodeTxtBytes } from '@core/books/txtParser.js';
import type { FilePort, StoragePort } from '@core/ports/index.js';
import { stripConnectionCredentials } from '@core/tavern/sanitize.js';

export interface DataBankDocument {
  id: string;
  title: string;
  content: string;
  scope: 'global' | 'session';
  sessionId?: string | null;
  enabled: boolean;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** Read failure for a private file. Never save this placeholder over the original. */
  unavailable?: boolean;
  [extra: string]: unknown;
}

export interface DataBankSnippetHit {
  docId: string;
  title: string;
  excerpt: string;
  score: number;
  paragraphIndex: number;
  matchedTerms: string[];
}

const collection = 'story_data_bank';
const fileKind = 'unbound.bank.document.v1';
const missingText = '没有可用的资料正文。请选择包含文字的 TXT、Markdown 或资料 JSON。';

function uniqueName(): string {
  return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
}

export function createDataBankDocument(): DataBankDocument {
  const now = Date.now();
  return {
    id: 'db_' + uniqueName(),
    title: '',
    content: '',
    scope: 'global',
    sessionId: null,
    enabled: true,
    tags: [],
    createdAt: now,
    updatedAt: now,
  };
}

function distinctTags(tags: unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of tags) {
    if (typeof item !== 'string') continue;
    const tag = item.trim();
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

export function parseDataBankTags(raw: string): string[] {
  return distinctTags(raw.split(/[,，、;；\r\n]+/));
}

function documentFields(source: Record<string, unknown>, fallbackTitle: string) {
  const scope =
    source.scope === 'global' || (source.scope == null && !source.sessionId)
      ? ('global' as const)
      : ('session' as const);
  const sessionId =
    scope === 'session' && typeof source.sessionId === 'string' && source.sessionId.trim()
      ? source.sessionId
      : null;
  return {
    scope,
    sessionId,
    title:
      typeof source.title === 'string' && source.title.trim() ? source.title.trim() : fallbackTitle,
    tags: Array.isArray(source.tags)
      ? distinctTags(source.tags)
      : typeof source.tags === 'string'
        ? parseDataBankTags(source.tags)
        : [],
    enabled: source.enabled !== false,
  };
}

/** An import is a new draft. No file path or record ID from a third party is followed. */
export function parseDataBankFile(fileName: string, bytes: Uint8Array): DataBankDocument {
  const name = fileName.split(/[\\/]/).pop() || '';
  const fallbackTitle = name.replace(/\.(?:txt|md|markdown|json)$/i, '').trim() || '未命名资料';
  const { text } = decodeTxtBytes(bytes);
  if (!text.trim() || text.includes('\0')) throw new Error(missingText);
  const draft = createDataBankDocument();
  if (!/\.json$/i.test(name)) return { ...draft, title: fallbackTitle, content: text };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON parser messages can contain arbitrary excerpts of a private document.
    throw new Error('资料 JSON 无法解析。请检查文件格式，或改用 TXT、Markdown。');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(missingText);
  const source = stripConnectionCredentials(parsed as Record<string, unknown>).value;
  if (typeof source.content !== 'string' || !source.content.trim()) throw new Error(missingText);
  delete source.unavailable;
  return {
    ...source,
    ...draft,
    ...documentFields(source, fallbackTitle),
    content: source.content,
  };
}

function cleanDocument(doc: DataBankDocument): DataBankDocument {
  if (doc.unavailable) throw new Error('无法读取原资料，请重新打开资料库后重试。');
  if (!doc.title.trim() || !doc.content.trim()) throw new Error('请填写资料标题和正文。');
  const docFields = documentFields(doc, '');
  if (docFields.scope === 'session' && !docFields.sessionId)
    throw new Error('请选择资料所属的会话。');
  return stripConnectionCredentials({ ...doc, ...docFields }).value;
}

export function serializeDataBankDocument(doc: DataBankDocument): string {
  return JSON.stringify(cleanDocument(doc), null, 2);
}

/** The pointer is owned by the storage row. A document's extension fields are data only. */
function privatePath(row?: Record<string, unknown>): string | undefined {
  if (!row || row.fileKind !== fileKind || typeof row.content === 'string') return;
  const path = row.contentPath;
  return typeof path === 'string' && /^bank\/[a-z0-9_]+\.json$/.test(path) ? path : undefined;
}

// JSON objects are unordered. Keep array order (including user tags) and
// compare nested extensions by value, independent of serializer key order.
function comparableDocument({ id, updatedAt, ...fields }: DataBankDocument) {
  return JSON.stringify(fields, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const node = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(node)
        .sort()
        .map((k) => [k, node[k]]),
    );
  });
}

export class DataBankStore {
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: StoragePort,
    private readonly files?: FilePort,
  ) {}

  // A list racing a replacement must either see the old pair or the new pair.
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async read(id: string, row: Record<string, unknown>): Promise<DataBankDocument> {
    const metadata = {
      ...documentFields(row, '未命名资料'),
      id,
      createdAt: Number(row.createdAt) || 0,
      updatedAt: Number(row.updatedAt) || 0,
    };
    // Keep older, inline SQLite / IndexedDB records readable without rewriting them.
    if (typeof row.content === 'string') {
      return { ...stripConnectionCredentials(row).value, ...metadata, content: row.content };
    }
    const path = privatePath(row);
    if (path && this.files) {
      try {
        const json = await this.files.readText(path);
        const source = json && (JSON.parse(json) as Record<string, unknown>);
        if (source && source.id === id && typeof source.content === 'string') {
          return {
            ...stripConnectionCredentials(source).value,
            ...metadata,
            content: source.content,
          };
        }
      } catch {
        // The other documents stay usable, and this record remains recoverable on disk.
      }
    }
    return { ...metadata, content: '', enabled: false, unavailable: true };
  }

  listDocuments(): Promise<DataBankDocument[]> {
    return this.run(async () => {
      const rows = await this.storage.list(collection);
      const docs: DataBankDocument[] = [];
      for (const row of rows) docs.push(await this.read(row.id, row.payload));
      return docs.sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }

  saveDocument(doc: DataBankDocument): Promise<DataBankDocument> {
    return this.run(async () => {
      const saved = { ...cleanDocument(doc), updatedAt: Date.now() };
      if (!this.files) {
        await this.storage.put(collection, saved.id, saved);
        return saved;
      }
      const previous = await this.storage.get(collection, saved.id);
      const oldPath = privatePath(previous?.payload);
      // Write a fresh file first. A failed replacement can never truncate the previous draft.
      const contentPath = 'bank/' + uniqueName() + '.json';
      const { id, title, scope, sessionId, enabled, tags, createdAt, updatedAt } = saved;
      try {
        await this.files.writeText(contentPath, JSON.stringify(saved), 'application/json');
        await this.storage.put(collection, id, {
          id,
          title,
          scope,
          sessionId,
          enabled,
          tags,
          createdAt,
          updatedAt,
          fileKind,
          contentPath,
        });
      } catch (error) {
        // A bridge reply can fail after SQLite committed. Only remove a known orphan.
        const current = await this.storage.get(collection, id).catch(() => undefined);
        if (current === undefined) throw error;
        if (privatePath(current?.payload) !== contentPath) {
          await this.files.remove(contentPath).catch(() => undefined);
          throw error;
        }
      }
      if (oldPath && oldPath !== contentPath)
        await this.files.remove(oldPath).catch(() => undefined);
      return saved;
    });
  }

  deleteDocument(id: string): Promise<void> {
    return this.run(async () => {
      const previous = await this.storage.get(collection, id);
      await this.storage.remove(collection, id);
      const path = privatePath(previous?.payload);
      if (path && this.files) await this.files.remove(path).catch(() => undefined);
    });
  }

  /** Archive references may rejoin only the session they were saved with.
   * A divergent note on this device is kept, never overwritten on ID collision. */
  async restoreDocuments(
    documents: DataBankDocument[],
    sessionIds: ReadonlySet<string>,
  ): Promise<number> {
    if (!documents.length) return 0;
    const existing = await this.listDocuments();
    const saved = new Map(existing.map((doc) => [doc.id, doc]));
    let added = 0;
    for (const source of documents) {
      if (
        !source ||
        typeof source.title !== 'string' ||
        typeof source.content !== 'string' ||
        typeof source.id !== 'string' ||
        !source.id ||
        source.unavailable
      )
        throw new Error('归档中的参考资料缺少正文或编号，未覆盖本机资料。');
      const doc = cleanDocument(source);
      if (doc.scope === 'session' && !sessionIds.has(doc.sessionId!)) doc.enabled = false;
      // The same archive can be restored more than once. Compare the effective
      // scope and the extension data, ignoring only local identity / write time.
      const comparison = saved.has(doc.id) ? comparableDocument(doc) : undefined;
      let copy = 0;
      while (saved.has(doc.id)) {
        const previous = saved.get(doc.id)!;
        if (!previous.unavailable && comparableDocument(previous) === comparison) break;
        doc.id = source.id + '_restored_' + ++copy;
      }
      if (saved.has(doc.id)) continue;
      saved.set(doc.id, await this.saveDocument(doc));
      added++;
    }
    return added;
  }
}

const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Iterate by code point so a supplementary Han character is never split in two. */
function visitTerms(
  text: string,
  query: ReadonlySet<string> | undefined,
  visit: (term: string, start: number, end: number) => void,
) {
  let previous = '';
  let word = '';
  let offset = 0;
  const finishWord = () => {
    if (word) visit(word.toLowerCase(), offset - word.length, offset);
    word = '';
  };
  for (const ch of text) {
    if (eastAsian.test(ch)) {
      finishWord();
      if (previous) visit(previous + ch, offset - previous.length, offset + ch.length);
      if (query?.has(ch)) visit(ch, offset, offset + ch.length);
      previous = ch;
    } else {
      previous = '';
      if (/[\p{L}\p{N}]/u.test(ch)) word += ch;
      else finishWord();
    }
    offset += ch.length;
  }
  finishWord();
}

// Reuse the recall tokenizer for highlights. Preserve the source punctuation,
// including supplementary characters, and merge overlapping Han word pairs.
export function dataBankHighlightRanges(text: string, terms: readonly string[]) {
  const query = new Set(terms);
  const spans: { start: number; end: number }[] = [];
  visitTerms(text, query, (term, start, end) => {
    if (!query.has(term)) return;
    const previous = spans[spans.length - 1];
    if (previous && previous.end >= start) previous.end = end;
    else spans.push({ start, end });
  });
  return spans;
}

function queryTerms(query: string): Set<string> {
  const terms = new Set<string>();
  visitTerms(query, undefined, (term) => terms.add(term));
  if (terms.size === 0) {
    for (const ch of query.toLowerCase()) if (eastAsian.test(ch)) terms.add(ch);
  }
  return terms;
}

function score(matches: Set<string>): number {
  let sum = 0;
  for (const term of matches) sum += term.length >= 3 ? 2 : 1;
  return sum;
}

/** Shared by the local preview, remote request and final prompt. A document
 * with no verifiable session binding is never treated as global. */
export function visibleBankParagraphs(
  doc: DataBankDocument,
  sessionId: string | null | undefined,
): string[] {
  if (!doc.enabled || doc.unavailable || !doc.content.trim()) return [];
  if (
    doc.scope !== 'global' &&
    !(doc.scope === 'session' && sessionId && sessionId === doc.sessionId)
  )
    return [];
  return doc.content
    .split(/(?:\r\n|\n|\r(?!\n))(?:[ \t　]*(?:\r\n|\n|\r(?!\n)))+/u)
    .filter((p) => p.trim());
}

export function searchDataBankSnippets(
  docs: DataBankDocument[],
  query: string,
  sessionId: string | null | undefined,
  maxHits?: number,
  semanticScores?: ReadonlyMap<string, number>,
): DataBankSnippetHit[] {
  const terms = queryTerms(query);
  if (!terms.size && !semanticScores) return [];
  const hits: DataBankSnippetHit[] = [];
  const nearest: DataBankSnippetHit[] = [];
  let strongest = 0;
  function matched(text: string) {
    const result = new Set<string>();
    visitTerms(text, terms, (term) => {
      if (terms.has(term)) result.add(term);
    });
    return result;
  }
  for (const doc of docs) {
    const paragraphs = visibleBankParagraphs(doc, sessionId);
    if (!paragraphs.length) continue;
    const metadata = matched([doc.title, ...doc.tags].join('\n'));
    const before = hits.length;
    paragraphs.forEach((excerpt, paragraphIndex) => {
      const matches = matched(excerpt);
      const similarity = semanticScores?.get(excerpt);
      // Keep every explicit match. The nearest positive passage (including
      // ties) can also surface synonyms with no lexical overlap. Do not inject
      // an entire notebook simply because most vectors have positive cosine.
      if (similarity !== undefined && similarity > strongest) {
        nearest.length = 0;
        strongest = similarity;
      }
      if (!matches.size) {
        if (similarity === strongest && strongest > 0)
          nearest.push({
            docId: doc.id,
            title: doc.title,
            paragraphIndex,
            excerpt,
            score: similarity,
            matchedTerms: [],
          });
        return;
      }
      for (const term of metadata) matches.add(term);
      hits.push({
        docId: doc.id,
        title: doc.title,
        paragraphIndex,
        excerpt,
        score: similarity ?? score(matches),
        matchedTerms: [...matches],
      });
    });
    // For an exact title/tag-only hit, the opening paragraph is the introduction.
    // When the body matches, avoid adding an unrelated introduction to the prompt.
    if (hits.length === before && metadata.size && paragraphs.length) {
      hits.push({
        docId: doc.id,
        title: doc.title,
        paragraphIndex: 0,
        excerpt: paragraphs[0],
        score: semanticScores?.get(paragraphs[0]) ?? score(metadata),
        matchedTerms: [...metadata],
      });
    }
  }
  if (nearest.length) {
    const included = new Set(hits.filter((h) => h.paragraphIndex === 0).map((h) => h.docId));
    for (const hit of nearest) {
      if (hit.paragraphIndex !== 0 || !included.has(hit.docId)) hits.push(hit);
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return maxHits === undefined ? hits : hits.slice(0, Math.max(0, maxHits));
}

export function formatDataBankPromptBlock(hits: DataBankSnippetHit[]): string {
  if (hits.length === 0) return '';
  const lines = hits.map((h) => `- 【${h.title}】${h.excerpt}`);
  return `【参考资料库摘录（按当前话题召回）】\n${lines.join('\n')}`;
}
