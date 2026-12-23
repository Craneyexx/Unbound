import type { BookFormat, BookReadAnchor } from '@core/books/bookStore.js';

// Find characters that have already crossed the upper edge of the reading area.
// Probe single glyphs, never measure or copy an entire chapter on the scroll path.
function passedOffset(text: Text, top: number): number {
  const range = text.ownerDocument.createRange();
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const at = Math.ceil((lo + hi) / 2);
    range.setStart(text, at - 1);
    range.setEnd(text, at);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom <= top) lo = at;
    else hi = at - 1;
  }
  return lo;
}

function txtAnchor(section: HTMLElement, chapterIndex: number, top: number): BookReadAnchor | null {
  // The chapter title is the first element. The following children are the text paragraphs.
  const rows = section.children;
  if (rows.length < 2 || rows[0].localName !== 'h2') return null;
  let lo = 1;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (rows[mid].getBoundingClientRect().top <= top) lo = mid;
    else hi = mid - 1;
  }
  const row = rows[lo];
  const node = row.firstChild;
  if (row.localName !== 'p' || !node || node.nodeType !== 3) return null;
  const rect = row.getBoundingClientRect();
  if (rect.height <= 0 || rect.top > top) return null;
  const text = node as Text;
  const offset = rect.bottom <= top ? text.length : passedOffset(text, top);
  if (lo === 1 && offset === 0) return null;
  return {
    format: 'txt',
    chapterIndex,
    paragraphIndex: lo - 1,
    offset,
    textLength: text.length,
  };
}

function epubAnchor(chapterIndex: number, text: Text, offset: number): BookReadAnchor | null {
  const body = text.ownerDocument.body;
  if (!body || !body.contains(text)) return null;
  const path: number[] = [];
  let node: Node = text;
  while (node !== body) {
    const parent = node.parentNode;
    if (!parent) return null;
    const index = Array.prototype.indexOf.call(parent.childNodes, node);
    if (index < 0) return null;
    path.push(index);
    node = parent;
  }
  return {
    format: 'epub',
    chapterIndex,
    path: path.reverse(),
    offset,
    textLength: text.length,
  };
}

// A fully visible block can be a Range endpoint. Foliate uses (element, 0)
// at the start of such a block. Walk backwards from there, never into the new
// paragraph. The very first block has no previous text and stays unread.
function pageBoundary(chapterIndex: number, node: Node, offset: number): BookReadAnchor | null {
  if (node.nodeType === 3 && offset > 0) return epubAnchor(chapterIndex, node as Text, offset);
  const doc = node.ownerDocument;
  if (offset !== 0 || !doc?.body || !doc.body.contains(node)) return null;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  walker.currentNode = node;
  for (let prior = walker.previousNode(); prior; prior = walker.previousNode()) {
    if (!prior.nodeValue?.trim()) continue;
    if (
      prior.parentElement?.closest(
        'script,style,template,noscript,nav,svg,[hidden],[aria-hidden="true"]',
      )
    )
      continue;
    return epubAnchor(chapterIndex, prior as Text, prior.nodeValue.length);
  }
  return null;
}

export function pageStartAnchor(chapterIndex: number, range?: Range): BookReadAnchor | null {
  return range ? pageBoundary(chapterIndex, range.startContainer, range.startOffset) : null;
}

/** Foliate supplies a visible range. Its end can seed a first-page opening,
 * but its start is the only boundary suitable for read progress. */
export function pageOpeningAnchor(chapterIndex: number, range?: Range): BookReadAnchor | null {
  return range ? pageBoundary(chapterIndex, range.endContainer, range.endOffset) : null;
}

/** Used only on explicit handoff when no text has crossed the top edge yet.
 * Stop at the bottom of the first screen of this chapter, never a preloaded chapter. */
export function firstScreenAnchor(
  container: HTMLElement | null,
  format: BookFormat,
  chapterIndex: number,
): BookReadAnchor | null {
  if (!container) return null;
  const section = container.querySelector<HTMLElement>(`[data-section-index="${chapterIndex}"]`);
  const viewport = container.getBoundingClientRect();
  if (!section || section.getBoundingClientRect().top < viewport.top) return null;
  if (format === 'txt') return txtAnchor(section, chapterIndex, viewport.bottom);

  const frame = section.querySelector('iframe');
  const doc = frame?.contentDocument;
  if (!frame || !doc?.body) return null;
  const bottom = Math.min(viewport.bottom - frame.getBoundingClientRect().top, frame.clientHeight);
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let last: Text | null = null;
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!rect.height || !rect.width) continue;
    if (rect.top >= bottom) break;
    last = node as Text;
    offset = rect.bottom <= bottom ? last.length : passedOffset(last, bottom);
    if (rect.bottom > bottom) break;
  }
  return last ? epubAnchor(chapterIndex, last, offset) : null;
}

/** Called only when a throttled progress record is written, never on every scroll event. */
export function scrolledReadAnchor(
  container: HTMLElement | null,
  format: BookFormat,
  chapterIndex: number,
): BookReadAnchor | null {
  if (!container || container.scrollTop <= 0) return null;
  try {
    const section = container.querySelector<HTMLElement>(`[data-section-index="${chapterIndex}"]`);
    if (!section) return null;
    const top = container.getBoundingClientRect().top;
    if (format === 'txt') return txtAnchor(section, chapterIndex, top);

    const frame = section.querySelector('iframe');
    const doc = frame?.contentDocument;
    if (!frame || !doc?.body) return null;
    const y = top - frame.getBoundingClientRect().top;
    if (y <= 0 || y >= frame.clientHeight) return null;

    if (doc.caretRangeFromPoint) {
      const probeXs = [frame.clientWidth / 2, frame.clientWidth * 0.25, frame.clientWidth * 0.75];
      const probeYs = [y, y + 6, y - 6, y + 16, y - 16, y + 28];
      for (const py of probeYs) {
        if (py < 0 || py >= frame.clientHeight) continue;
        for (const px of probeXs) {
          const caret = doc.caretRangeFromPoint(px, py);
          if (caret?.startContainer.nodeType === 3) {
            const text = caret.startContainer as Text;
            if (text.nodeValue?.trim()) {
              return epubAnchor(chapterIndex, text, passedOffset(text, y));
            }
          }
        }
      }
    }

    // Fallback: walk text nodes to find the last visible text crossing line y (handles paragraph gaps)
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    let best: Text | null = null;
    let bestOffset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue?.trim()) continue;
      if (
        node.parentElement?.closest(
          'script,style,template,noscript,nav,svg,[hidden],[aria-hidden="true"]',
        )
      ) {
        continue;
      }
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (!rect.height || !rect.width) continue;
      if (rect.top > y) break;
      best = node as Text;
      bestOffset = rect.bottom <= y ? best.length : passedOffset(best, y);
      if (rect.bottom > y) break;
    }
    return best ? epubAnchor(chapterIndex, best, bestOffset) : null;
  } catch {
    // A loading/cross-origin frame or a disappearing layout never prevents progress writes.
    return null;
  }
}
