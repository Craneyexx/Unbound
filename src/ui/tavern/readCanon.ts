import type { BookReadAnchor, BookRecord, BookStore, CanonHandoff } from '@core/books/bookStore.js';
import { chunkCanonText, type CanonPassageChunk } from '@core/theater/canonRecall.js';
import type { ParsedTxtBook } from '@core/books/txtParser.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import {
  distillEpubBook,
  distillTxtBook,
  limitCanonToHandoff,
  parseCanonTxt,
  readPrefix,
  readTxtChapterPrefix,
} from '@core/theater/canonDistiller.js';
import {
  extractWorldSnippetsFromText,
  inferWorldGenre,
  sampleChapterTitles,
  type WorldDeconstructionContext,
} from '@core/theater/worldDeconstruction.js';
import type { FoliateBook } from 'foliate-js/view.js';

export { canonScopeLabel } from '@core/theater/canonDistiller.js';

type EpubAnchor = Extract<BookReadAnchor, { format: 'epub' }>;

/** Extract plain text without opening a URL, mounting HTML or evaluating book scripts. */
function plainText(root: DocumentFragment | Element): string {
  for (const element of root.querySelectorAll(
    'head,title,script,style,template,noscript,iframe,object,embed,nav,svg,[hidden],[aria-hidden="true"]',
  ))
    element.remove();
  for (const element of root.querySelectorAll('[style]')) {
    const style = element.getAttribute('style') ?? '';
    if (/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(style)) element.remove();
  }
  for (const element of root.querySelectorAll('p,br,li,div,h1,h2,h3,h4,h5,h6,blockquote,pre,tr')) {
    element.after('\n');
  }
  return root.textContent?.trim() ?? '';
}

function readXhtml(text: string, anchor?: EpubAnchor): string {
  const source = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  const body = source.body ?? source.querySelector('body');
  if (!body || source.querySelector('parsererror')) {
    // Some EPUBs contain HTML rather than well-formed XHTML. A detached template
    // keeps resource references inert. Its repaired node paths are not reliable.
    if (anchor) return '';
    const template = document.createElement('template');
    template.innerHTML = text;
    return plainText(template.content);
  }
  if (!anchor) return plainText(body);
  return epubPrefix(body, anchor);
}

// A live reader must keep its document intact. Only the fragment before the
// verified caret is cloned and stripped of inactive / hidden elements.
function epubPrefix(body: Element, anchor: EpubAnchor): string {
  if (
    !Array.isArray(anchor.path) ||
    !Number.isInteger(anchor.offset) ||
    anchor.offset < 0 ||
    anchor.offset > anchor.textLength
  )
    return '';
  let node: Node = body;
  for (const index of anchor.path) {
    if (!Number.isInteger(index) || index < 0 || !node.childNodes[index]) return '';
    node = node.childNodes[index];
  }
  if (node.nodeType !== 3 || node.nodeValue?.length !== anchor.textLength) return '';
  const range = body.ownerDocument.createRange();
  range.setStart(body, 0);
  range.setEnd(node, readPrefix(node.nodeValue, anchor.offset).length);
  return plainText(range.cloneContents());
}

type ReadSection = (index: number, anchor?: EpubAnchor) => Promise<string>;

async function withEpub<T>(
  bytes: Uint8Array,
  use: (count: number, readSection: ReadSection) => Promise<T>,
): Promise<T> {
  const { makeBook } = await import('foliate-js/view.js');
  // The EPUB ZIP loader looks up entry names only in the selected local archive.
  // Avoid section.load(), which also processes external stylesheets and media.
  type LocalEpub = FoliateBook & { loadText: (entry: string) => Promise<string | null> };
  let parsed: LocalEpub;
  try {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error();
    parsed = (await makeBook(
      new File([new Uint8Array(bytes)], 'book.epub', {
        type: 'application/epub+zip',
      }),
    )) as LocalEpub;
  } catch {
    throw new Error('无法打开这本 EPUB。请检查文件是否完整，且未加密。');
  }
  try {
    const sections = parsed.sections ?? [];
    const readSection = async (index: number, anchor?: EpubAnchor) => {
      const entry = sections[index];
      if (entry?.linear === 'no') return '';
      try {
        if (!entry?.id) throw new Error();
        const text = await parsed.loadText(entry.id);
        if (text === null) throw new Error();
        return readXhtml(text, anchor);
      } catch {
        throw new Error(`无法提取 EPUB 第 ${index + 1} 节的文字。请在阅读器中核对原书。`);
      }
    };
    return await use(sections.length, readSection);
  } finally {
    parsed.destroy?.();
  }
}

// Keep the established opening excerpt sizes. These are display excerpts only,
// independent of distillation and of the full read-so-far TXT recall index.
function openingTail(text: string, target: number) {
  const start = Math.max(0, text.length - target);
  return text.slice(start && /[\uDC00-\uDFFF]/.test(text[start]) ? start + 1 : start).trim();
}

export function txtOpening(
  parsed: ParsedTxtBook,
  chapterIndex: number,
  anchor?: BookReadAnchor | null,
): string {
  const chapter = parsed.chapters[chapterIndex];
  if (!chapter) return '';
  const previous = parsed.text.slice(Math.max(0, chapter.startOffset - 3400), chapter.startOffset);
  const partial = readTxtChapterPrefix(parsed, chapterIndex, anchor);
  return openingTail(previous + '\n' + partial, 3400);
}

export function epubOpening(
  body: Element | null | undefined,
  chapterIndex: number,
  anchor: BookReadAnchor | null,
): string {
  if (!body || anchor?.format !== 'epub' || anchor.chapterIndex !== chapterIndex) return '';
  return openingTail(epubPrefix(body, anchor), 3600);
}

/** A shelf shortcut has no visible text of its own. Use only the saved marker
 * or an already completed preceding chapter, even if the whole book is local. */
export async function shelfOpening(book: BookRecord, bookStore: BookStore): Promise<string> {
  const { chapterIndex, readAnchor } = book.progress;
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || (!chapterIndex && !readAnchor))
    return '';
  const bytes = await bookStore.readBookBytes(book);
  if (!bytes) return '';
  if (book.format === 'txt')
    return txtOpening(parseCanonTxt(bytes, book.encoding), chapterIndex, readAnchor);
  return withEpub(bytes, async (count, read) => {
    if (chapterIndex >= count) return '';
    const partial =
      readAnchor?.format === 'epub' && readAnchor.chapterIndex === chapterIndex
        ? await read(chapterIndex, readAnchor)
        : '';
    return openingTail(partial || (chapterIndex > 0 ? await read(chapterIndex - 1) : ''), 3600);
  });
}

export async function readEpubCanonChunks(bytes: Uint8Array, handoff: CanonHandoff, current: () => boolean) {
  const res = await readWholeBookEpubCanonChunks(bytes, handoff, current, false);
  return res.chunks;
}

/**
 * Extracts EPUB chunks with explicit `isUnread` watermarking:
 * - Sections `0..chapterIndex` (respecting mid-chapter `readAnchor`) get `isUnread: false`.
 * - When `includeUnread` is true (`guarded` / `unrestricted`), subsequent sections get `isUnread: true`.
 */
export async function readWholeBookEpubCanonChunks(
  bytes: Uint8Array,
  handoff: CanonHandoff,
  current: () => boolean,
  includeUnread: boolean,
): Promise<{ chunks: CanonPassageChunk[]; chapterTitles: string[] }> {
  return withEpub(bytes, async (count, read) => {
    const chunks: CanonPassageChunk[] = [];
    const chapterTitles: string[] = [];
    const { chapterIndex, readAnchor, openingAnchor } = handoff;
    if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || chapterIndex >= count) {
      return { chunks, chapterTitles };
    }
    const maxIndex = includeUnread ? count - 1 : chapterIndex;
    let order = 0;
    for (let i = 0; i <= maxIndex; i += 1) {
      if (!current()) return { chunks: [], chapterTitles: [] };
      const isUnreadSection = i > chapterIndex;
      const anchor = i === chapterIndex ? readAnchor ?? openingAnchor : undefined;
      if (i === chapterIndex && (anchor?.format !== 'epub' || anchor.chapterIndex !== i)) {
        const fullText = await read(i, undefined).catch(() => '');
        const title = handoff.chapterTitle || `第 ${i + 1} 节`;
        chapterTitles.push(title);
        for (const chunk of chunkCanonText(fullText, i, title)) {
          chunks.push({ ...chunk, id: `${chunk.id}_u`, isUnread: true, chunkOrder: order++ });
        }
        continue;
      }
      const text = await read(i, anchor?.format === 'epub' ? anchor : undefined).catch(() => '');
      const inferredTitle =
        i === chapterIndex
          ? handoff.chapterTitle
          : text
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find((l) => l.length > 0)
              ?.slice(0, 32) || `第 ${i + 1} 节`;
      chapterTitles.push(inferredTitle);
      for (const chunk of chunkCanonText(text, i, inferredTitle)) {
        chunks.push({
          ...chunk,
          id: isUnreadSection ? `${chunk.id}_u` : chunk.id,
          isUnread: isUnreadSection,
          chunkOrder: order++,
        });
      }
      // If we are on the active chapter with a mid-chapter anchor and includeUnread is true,
      // also capture the unread tail of the active chapter as `isUnread: true`.
      if (includeUnread && i === chapterIndex && anchor?.format === 'epub') {
        const fullText = await read(i, undefined).catch(() => '');
        const trimmedPrefix = text.trim();
        const trimmedFull = fullText.trim();
        if (trimmedPrefix && trimmedFull.length > trimmedPrefix.length) {
          const pos = trimmedFull.indexOf(trimmedPrefix);
          const tail = pos >= 0 ? trimmedFull.slice(pos + trimmedPrefix.length).trim() : '';
          if (tail) {
            for (const chunk of chunkCanonText(tail, i, inferredTitle)) {
              chunks.push({ ...chunk, id: `${chunk.id}_u`, isUnread: true, chunkOrder: order++ });
            }
          }
        }
      }
    }
    return { chunks, chapterTitles };
  });
}

export async function readCanon(
  book: Pick<BookRecord, 'id'>,
  bookStore: BookStore,
  handoff?: CanonHandoff,
): Promise<TavernWorldBook> {
  const latest = await bookStore.getBook(book.id);
  if (!latest) throw new Error('书架中已找不到这本书，请重新选择。');
  const limited = handoff ? limitCanonToHandoff(latest, handoff) : latest;
  if (handoff && !limited.progress.chapterIndex && !limited.progress.readAnchor) {
    throw new Error(
      '本局与书架之间没有可确认的已读正文。请在阅读器中读过一段，再从工坊提炼或重新入戏。',
    );
  }
  const bytes = await bookStore.readBookBytes(latest);
  if (!bytes?.length) throw new Error('未找到本机原书，请在书架核对文件。');
  const result =
    limited.format === 'txt'
      ? distillTxtBook(limited, bytes)
      : await withEpub(bytes, (count, read) =>
          distillEpubBook({ ...limited, chapterCount: count }, read, read),
        );
  const current = await bookStore.getBook(book.id);
  if (
    !current ||
    current.progress.updatedAt !== latest.progress.updatedAt ||
    current.encoding !== latest.encoding
  ) {
    throw new Error('原书或阅读进度已改变，请重新提炼。');
  }
  return result;
}

/**
 * Extracts a read-only three-layer deconstruction context (sampled chapter titles,
 * opening prose, and world-setting snippets) without mutating reading progress.
 */
export async function readBookDeconstructionContext(
  book: BookRecord,
  bookStore: BookStore,
): Promise<WorldDeconstructionContext> {
  const bytes = await bookStore.readBookBytes(book);
  if (!bytes?.length) {
    return {
      bookTitle: book.title,
      chapterTitles: [book.progress.chapterTitle || '第一章'],
      openingProse: '',
      worldSnippets: [],
      worldGenre: inferWorldGenre(book.title),
    };
  }

  if (book.format === 'txt') {
    const parsed = parseCanonTxt(bytes, book.encoding);
    const allTitles = parsed.chapters.map((c) => c.title).filter(Boolean);
    const chapterTitles = sampleChapterTitles(allTitles, 28, 12);
    const openingProse = parsed.text.slice(0, 6000).trim();
    const snippetSource = parsed.text.slice(0, 96000);
    const worldSnippets = extractWorldSnippetsFromText(snippetSource, 18);
    const worldGenre = inferWorldGenre(book.title, openingProse, chapterTitles);
    return {
      bookTitle: book.title,
      chapterTitles,
      openingProse,
      worldSnippets,
      worldGenre,
    };
  }

  return withEpub(bytes, async (count, readSection) => {
    const chapterTitles: string[] = [];
    let collected = '';
    const snippetBuf: string[] = [];
    const maxSections = Math.min(count, 8);
    for (let i = 0; i < maxSections; i++) {
      const text = await readSection(i).catch(() => '');
      if (!text.trim()) continue;
      const firstLine = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? `第 ${i + 1} 节`;
      chapterTitles.push(firstLine.slice(0, 40));
      if (collected.length < 6000) {
        collected += (collected ? '\n' : '') + text.slice(0, 6000 - collected.length);
      }
      snippetBuf.push(text.slice(0, 8000));
    }
    const sampledTitles = sampleChapterTitles(
      chapterTitles.length > 0 ? chapterTitles : [book.progress.chapterTitle || '开篇'],
      28,
      12,
    );
    const worldSnippets = extractWorldSnippetsFromText(snippetBuf.join('\n'), 18);
    const worldGenre = inferWorldGenre(book.title, collected, sampledTitles);
    return {
      bookTitle: book.title,
      chapterTitles: sampledTitles,
      openingProse: collected.trim(),
      worldSnippets,
      worldGenre,
    };
  });
}

export interface BookChapterOption {
  index: number;
  title: string;
}

/**
 * Lists chapters for a local TXT or EPUB book without mutating reading progress.
 */
export async function listBookChapters(
  book: BookRecord,
  bookStore: BookStore,
): Promise<BookChapterOption[]> {
  const bytes = await bookStore.readBookBytes(book);
  if (!bytes?.length) {
    return [{ index: 0, title: book.progress.chapterTitle || '第一章' }];
  }
  if (book.format === 'txt') {
    const parsed = parseCanonTxt(bytes, book.encoding);
    return parsed.chapters.map((ch, idx) => ({
      index: idx,
      title: ch.title || `第 ${idx + 1} 章`,
    }));
  }
  return withEpub(bytes, async (count, readSection) => {
    const out: BookChapterOption[] = [];
    const cap = Math.min(count, 200);
    for (let i = 0; i < cap; i++) {
      const text = await readSection(i).catch(() => '');
      const firstLine = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      out.push({
        index: i,
        title: firstLine ? firstLine.slice(0, 36) : `第 ${i + 1} 节`,
      });
    }
    return out.length > 0 ? out : [{ index: 0, title: book.progress.chapterTitle || '开篇' }];
  });
}

/**
 * Extracts a spoiler-safe opening excerpt at any chosen chapter index without touching `book.progress`.
 */
export async function readBookChapterExcerpt(
  book: BookRecord,
  bookStore: BookStore,
  chapterIndex: number,
): Promise<{ chapterTitle: string; excerpt: string }> {
  const bytes = await bookStore.readBookBytes(book);
  if (!bytes?.length) {
    return {
      chapterTitle: book.progress.chapterTitle || '第一章',
      excerpt: '',
    };
  }
  if (book.format === 'txt') {
    const parsed = parseCanonTxt(bytes, book.encoding);
    const idx = Math.max(0, Math.min(parsed.chapters.length - 1, Math.floor(chapterIndex)));
    const ch = parsed.chapters[idx];
    const body = ch ? parsed.text.slice(ch.startOffset, ch.endOffset).trim() : parsed.text.slice(0, 2400).trim();
    return {
      chapterTitle: ch?.title || `第 ${idx + 1} 章`,
      excerpt: body.slice(0, 2800),
    };
  }
  return withEpub(bytes, async (count, readSection) => {
    const idx = Math.max(0, Math.min(Math.max(0, count - 1), Math.floor(chapterIndex)));
    const text = (await readSection(idx).catch(() => '')).trim();
    const firstLine = text.split(/\r?\n/).find((l) => l.trim())?.trim();
    return {
      chapterTitle: firstLine ? firstLine.slice(0, 36) : `第 ${idx + 1} 节`,
      excerpt: text.slice(0, 2800),
    };
  });
}
