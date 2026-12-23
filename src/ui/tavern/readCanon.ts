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
  return withEpub(bytes, async (count, read) => {
    const chunks: CanonPassageChunk[] = [];
    const {chapterIndex, readAnchor, openingAnchor} = handoff;
    if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || chapterIndex >= count) return chunks;
    for (let i = 0; i <= chapterIndex; i++) {
      if (!current()) return [];
      const anchor = i === chapterIndex ? readAnchor ?? openingAnchor : undefined;
      if (i === chapterIndex && (anchor?.format !== 'epub' || anchor.chapterIndex !== i)) break;
      const text = await read(i, anchor?.format === 'epub' ? anchor : undefined);
      for (const chunk of chunkCanonText(text, i, i === chapterIndex ? handoff.chapterTitle : '第 ' + (i+1) + ' 节'))
        chunks.push(chunk);
    }
    return chunks;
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
