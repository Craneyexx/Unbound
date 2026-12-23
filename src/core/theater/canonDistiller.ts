import type { BookReadAnchor, BookRecord, CanonHandoff } from '@core/books/bookStore.js';
import { getChapterText, parseTxtBook, type ParsedTxtBook } from '@core/books/txtParser.js';
import type { TavernWorldBook, WorldBookEntry } from '@core/tavern/worldBook.js';

const noText = '还没有可确认的已读正文。请先在阅读器中向下翻过一段正文，再回来提炼。';
const positionChanged = '阅读位置与当前书籍不一致。请重新打开书籍，读过一段后再试。';

function checkedAnchor(
  anchor: BookReadAnchor | null | undefined,
  format: BookRecord['format'],
  chapterIndex: number,
) {
  if (
    !anchor ||
    anchor.format !== format ||
    anchor.chapterIndex !== chapterIndex ||
    !Number.isInteger(anchor.offset) ||
    !Number.isInteger(anchor.textLength) ||
    anchor.offset < 0 ||
    anchor.offset > anchor.textLength
  )
    return null;
  const path = anchor.format === 'txt' ? [anchor.paragraphIndex] : anchor.path;
  if (!Array.isArray(path) || !path.length || !path.every((n) => Number.isInteger(n) && n >= 0))
    return null;
  return anchor;
}

function currentAnchor(book: BookRecord) {
  return checkedAnchor(book.progress.readAnchor, book.format, book.progress.chapterIndex);
}

/** Compare paragraph / DOM positions only within the same chapter of the same book. */
function earlierAnchor(a: BookReadAnchor | null, b: BookReadAnchor | null) {
  if (!a || !b) return null;
  const left = a.format === 'txt' ? [a.paragraphIndex] : a.path;
  const right = b.format === 'txt' ? [b.paragraphIndex] : b.path;
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? a : b;
  }
  // A text node cannot be the parent of another text node.
  if (left.length !== right.length || a.textLength !== b.textLength) return null;
  return a.offset <= b.offset ? a : b;
}

/** A saved distillation remains a reference to its original reading boundary.
 * Never infer a match from a display name, percentage, or the opening screen. */
export function canFollowDistilled(wb: TavernWorldBook, handoff: CanonHandoff | null): boolean {
  if (wb.raw.source !== 'unbound-book-distiller') return true;
  const origin = wb.raw.unbound_origin as Partial<CanonHandoff> | undefined;
  if (
    !handoff ||
    !origin ||
    !origin.bookId ||
    origin.bookId !== handoff.bookId ||
    origin.encoding !== handoff.encoding ||
    !Number.isInteger(handoff.chapterIndex) ||
    typeof origin.chapterIndex !== 'number' ||
    !Number.isInteger(origin.chapterIndex) ||
    origin.chapterIndex < 0 ||
    origin.chapterIndex > handoff.chapterIndex
  )
    return false;
  if (origin.chapterIndex < handoff.chapterIndex || origin.readAnchor === null) return true;
  const format = handoff.readAnchor?.format;
  if (format !== 'txt' && format !== 'epub') return false;
  const limit = checkedAnchor(handoff.readAnchor, format, handoff.chapterIndex);
  const end = checkedAnchor(origin.readAnchor, format, handoff.chapterIndex);
  return !!end && earlierAnchor(end, limit) === end;
}

/** Opening text from a legacy session can include the entire current chapter.
 * Never reuse it as evidence. A missing handoff marker means chapter start. */
export function limitCanonToHandoff(book: BookRecord, handoff: CanonHandoff): BookRecord {
  if (
    book.id !== handoff.bookId ||
    !Number.isInteger(handoff.chapterIndex) ||
    handoff.chapterIndex < 0 ||
    (handoff.encoding && book.encoding && handoff.encoding !== book.encoding)
  ) {
    throw new Error('本局切入位置与原书不一致。请在工坊检查原著与阅读进度。');
  }
  if (book.progress.chapterIndex < handoff.chapterIndex) return book;
  const progress = {
    ...book.progress,
    chapterIndex: handoff.chapterIndex,
    chapterTitle: handoff.chapterTitle,
    readAnchor: handoff.readAnchor ?? null,
  };
  const fixed = currentAnchor({ ...book, progress });
  progress.readAnchor =
    book.progress.chapterIndex === handoff.chapterIndex
      ? earlierAnchor(currentAnchor(book), fixed)
      : fixed;
  return { ...book, progress };
}

export function canonScopeLabel(book: BookRecord): string {
  const { chapterIndex, chapterTitle } = book.progress;
  if (currentAnchor(book)) return `截至「${chapterTitle}」已翻过的文字`;
  if (chapterIndex > 0) return `仅取「${chapterTitle}」之前的完整章节`;
  return '暂无可确认的已读正文，请先向下翻过一段';
}

/** UTF-16 caret offsets must not split a surrogate pair at the reading boundary. */
export function readPrefix(text: string, offset: number): string {
  const boundary = /[\uD800-\uDBFF]/.test(text.charAt(offset - 1)) ? offset - 1 : offset;
  return text.slice(0, boundary);
}

function buildFromReadSections(
  book: BookRecord,
  before: string[],
  partial: string,
): TavernWorldBook {
  const paragraphs = [...before, partial]
    .join('\n')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const excerpt = paragraphs.pop();
  if (!excerpt) throw new Error(noText);
  // Only the last passage becomes a constant anchor. Prior passages contribute
  // keyword-triggered evidence instead of attaching a whole novel to every turn.
  const hasPartial = !!partial.trim();
  const scope = hasPartial
    ? canonScopeLabel(book)
    : `仅取「${book.progress.chapterTitle}」之前的完整章节`;
  const wb = distillBookExcerptToWorldBook({
    bookTitle: book.title,
    chapterTitle: book.progress.chapterTitle,
    excerpt,
    extraParagraphs: paragraphs,
    scope,
  });
  wb.raw.unbound_origin = {
    bookId: book.id,
    chapterIndex: book.progress.chapterIndex,
    encoding: book.encoding,
    readAnchor: hasPartial ? currentAnchor(book) : null,
  };
  return wb;
}

export function readTxtChapterPrefix(
  parsed: ParsedTxtBook,
  chapterIndex: number,
  anchor?: BookReadAnchor | null,
): string {
  const chapter = parsed.chapters[chapterIndex];
  if (
    !chapter ||
    anchor?.format !== 'txt' ||
    anchor.chapterIndex !== chapterIndex ||
    !Number.isInteger(anchor.paragraphIndex) ||
    anchor.paragraphIndex < 0 ||
    !Number.isInteger(anchor.offset) ||
    anchor.offset < 0 ||
    anchor.offset > anchor.textLength
  )
    return '';
  // Mirrors the TXT renderer's title de-duplication and paragraph normalization.
  // A legacy whole-container scroll ratio cannot identify a chapter-local offset.
  const rows = getChapterText(parsed.text, chapter)
    .split(/\n+/)
    .map((row) => row.trim())
    .filter(Boolean);
  if (rows[0]?.replace(/\s+/g, ' ') === chapter.title.replace(/\s+/g, ' ').trim()) rows.shift();
  const paragraph = rows[anchor.paragraphIndex];
  if (!paragraph || paragraph.length !== anchor.textLength) return '';
  return [...rows.slice(0, anchor.paragraphIndex), readPrefix(paragraph, anchor.offset)].join('\n');
}

export function parseCanonTxt(bytes: Uint8Array, encoding?: string): ParsedTxtBook {
  return parseTxtBook(
    bytes,
    encoding === 'utf-8-bom' || encoding === 'utf-8-lossy' ? undefined : encoding,
  );
}

export function distillTxtBook(book: BookRecord, bytes: Uint8Array): TavernWorldBook {
  const { chapterIndex } = book.progress;
  if (book.format !== 'txt' || !Number.isInteger(chapterIndex) || chapterIndex < 0)
    throw new Error(positionChanged);
  const parsed = parseCanonTxt(bytes, book.encoding);
  const chapter = parsed.chapters[chapterIndex];
  if (!chapter) throw new Error(positionChanged);
  const before = parsed.text.slice(0, chapter.startOffset);
  const partial = readTxtChapterPrefix(parsed, chapterIndex, currentAnchor(book));
  return buildFromReadSections(book, [before], partial);
}

type EpubAnchor = Extract<BookReadAnchor, { format: 'epub' }>;

/** Keep full-section loading separate so a reader without a position can never
 * accidentally hand back the entire current chapter as a partial excerpt. */
export async function distillEpubBook(
  book: BookRecord,
  readSection: (index: number) => Promise<string>,
  readPartial?: (index: number, anchor: EpubAnchor) => Promise<string>,
): Promise<TavernWorldBook> {
  const { chapterIndex, readAnchor } = book.progress;
  if (
    book.format !== 'epub' ||
    !Number.isInteger(chapterIndex) ||
    chapterIndex < 0 ||
    chapterIndex >= book.chapterCount
  )
    throw new Error(positionChanged);
  const anchor = currentAnchor(book);
  if (readAnchor && readAnchor.chapterIndex !== chapterIndex) throw new Error(positionChanged);
  const before: string[] = [];
  for (let index = 0; index < chapterIndex; index++) before.push(await readSection(index));
  const partial =
    anchor?.format === 'epub' && readPartial ? await readPartial(chapterIndex, anchor) : '';
  return buildFromReadSections(book, before, partial);
}

const stop = new Set([
  '时候',
  '什么',
  '没有',
  '自己',
  '他们',
  '我们',
  '你们',
  '这里',
  '那里',
  '这个',
  '那个',
  '因为',
  '所以',
  '但是',
  '如果',
  '已经',
  '知道',
  '看着',
  '说道',
  '突然',
  '心中',
  '眼神',
  '目光',
  '声音',
  '时间',
  '世界',
  '地方',
  '一个',
  '一次',
  'The',
  'Then',
  'She',
  'They',
]);

/** Keep marked proper names intact, including long names. For unsegmented
 * prose, repeated adjacent Han characters with differing surroundings are
 * candidate triggers. This is an offline concordance, never a model summary. */
function visitCandidates(
  line: string,
  visit: (term: string, left: string, right: string, marked: boolean) => void,
) {
  for (const match of line.matchAll(/[《【「]([\p{L}\p{N}· .'-]+)[》】」]/gu)) {
    const name = match[1].trim();
    if (name) visit(name, '', '', true);
  }
  for (const word of line.match(/\b[A-Z][a-zA-Z'-]+\b/g) ?? []) {
    if (!stop.has(word)) visit(word, '', '', false);
  }
  for (const run of line.match(/\p{Script=Han}+/gu) ?? []) {
    for (const part of run.split(/[的了在是和与向从把被将又也都不很就还]/)) {
      if (!part || /^第[零〇一二三四五六七八九十百千万两]+[章节回卷幕]$/.test(part)) continue;
      const chars = Array.from(part);
      if (chars.length > 3) visit(part, '', '', false);
      for (const n of [3, 2]) {
        for (let i = 0; i <= chars.length - n; i++) {
          const term = chars.slice(i, i + n).join('');
          if (!stop.has(term)) visit(term, chars[i - 1] ?? '', chars[i + n] ?? '', false);
        }
      }
    }
  }
}

function keyedPassages(text: string) {
  const sentences = text.match(/[^。！？!?\r\n]+[。！？!?]*/gu) ?? [];
  const signals = new Map<
    string,
    { count: number; left: string; right: string; marked: boolean }
  >();
  for (const sentence of sentences) {
    visitCandidates(sentence, (term, left, right, marked) => {
      const existing = signals.get(term);
      if (!existing) {
        signals.set(term, { count: 1, left, right, marked });
        return;
      }
      existing.count++;
      if (existing.left !== left) existing.left = '';
      if (existing.right !== right) existing.right = '';
      if (marked) existing.marked = true;
    });
  }
  for (const [term, item] of signals) {
    if (!item.marked && (item.count < 2 || item.left || item.right)) signals.delete(term);
  }
  // A source sentence can contain multiple people. Keep all its trigger names
  // together, without duplicating the sentence once per name in the request.
  const groups = new Map<string, { keys: string[]; passages: Set<string> }>();
  for (const sentence of sentences) {
    const keys = new Set<string>();
    visitCandidates(sentence, (term) => {
      if (signals.has(term)) keys.add(term);
    });
    if (!keys.size) continue;
    const sorted = [...keys].sort();
    const id = JSON.stringify(sorted);
    const group = groups.get(id) ?? { keys: sorted, passages: new Set<string>() };
    group.passages.add(sentence.trim());
    groups.set(id, group);
  }
  return groups.values();
}

export function distillBookExcerptToWorldBook(params: {
  bookTitle: string;
  chapterTitle: string;
  excerpt: string;
  extraParagraphs?: string[];
  scope?: string;
}): TavernWorldBook {
  const { bookTitle, chapterTitle, excerpt, extraParagraphs = [] } = params;
  const scope = params.scope ?? `截至「${chapterTitle}」`;
  const source = [...extraParagraphs, excerpt].join('\n').trim();
  if (!source) throw new Error(noText);
  const now = Date.now();
  const anchor: WorldBookEntry = {
    uid: `distill_anchor_${now}`,
    keys: [bookTitle],
    secondaryKeys: [],
    comment: `《${bookTitle}》已读摘录 · ${scope}`,
    content: `原著《${bookTitle}》已读摘录（${scope}）。请勿剧透后续情节。\n${excerpt}`,
    enabled: true,
    constant: true,
    selective: false,
    selectiveLogic: 'AND_ANY',
    order: 80,
    position: 'before_char',
    depth: 4,
    role: 'system',
    caseSensitive: false,
    matchWholeWords: false,
    raw: {},
  };
  const entries: WorldBookEntry[] = [anchor];
  for (const { keys, passages } of keyedPassages(source)) {
    entries.push({
      ...anchor,
      uid: `distill_${now}_${entries.length}`,
      keys,
      secondaryKeys: [],
      constant: false,
      raw: {},
      order: 99 + entries.length,
      comment: `原著要素 · ${keys.join('、')}`,
      content: `《${bookTitle}》已读原文\n${[...passages].join('\n')}`,
    });
  }
  return {
    id: `wb_distill_${now}_${Math.random().toString(36).slice(2)}`,
    name: `《${bookTitle}》蒸馏世界书（${chapterTitle}）`,
    enabled: true,
    scanDepth: 6,
    entries,
    raw: { source: 'unbound-book-distiller', chapterTitle, distillScope: scope },
    updatedAt: now,
  };
}
