/**
 * Splits a turn's text into standard narrative prose segments and interactive HTML frontend
 * card blocks (SillyTavern status bars / mini UI widgets) that must be isolated inside a
 * restricted `<iframe sandbox="allow-scripts">` without `allow-same-origin`.
 */

export type TurnContentSegment =
  | { kind: 'prose'; text: string }
  | { kind: 'html-card'; html: string; label: string };

export type ProseDetailsPart =
  | { kind: 'text'; text: string }
  | { kind: 'details'; summary: string; body: string; defaultOpen: boolean };

const HTML_FENCE_RE = /```(?:html|htm)\s*\r?\n([\s\S]*?)```/gi;
const RAW_HTML_DOC_RE = /(<!doctype\s+html[\s\S]*?<\/html>|<html[\s\S]*?<\/html>)/gi;
const BLOCK_OPEN_RE = /<(div|section|article|table|details)(?:\s[^>]*?)?>/gi;
const DETAILS_OPEN_RE = /<details(?:\s([^>]*?))?>/gi;
const SUMMARY_BLOCK_RE = /<summary(?:\s[^>]*?)?>([\s\S]*?)<\/summary>/i;

/**
 * Splits a narrative prose segment into plain text chunks and balanced `<details>`
 * disclosure blocks (such as preset regex output `<details><summary>背景剧情</summary>...</details>`).
 */
export function splitProseDetailsBlocks(text: string): ProseDetailsPart[] {
  if (!text || !/<details(?:\s|>)/i.test(text)) {
    return text.trim() ? [{ kind: 'text', text }] : [];
  }
  const parts: ProseDetailsPart[] = [];
  let cursor = 0;
  DETAILS_OPEN_RE.lastIndex = 0;
  let openMatch: RegExpExecArray | null;
  while ((openMatch = DETAILS_OPEN_RE.exec(text)) !== null) {
    const start = openMatch.index;
    const openTag = openMatch[0];
    const attrs = openMatch[1] ?? '';
    const defaultOpen = /\bopen(?:\s*=|\s|$)/i.test(attrs);
    const tokenRe = /<(\/?)details(?:\s[^>]*?)?>/gi;
    tokenRe.lastIndex = start;
    let depth = 0;
    let closeStart = -1;
    let closeEnd = -1;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(text)) !== null) {
      if (m[0].endsWith('/>')) continue;
      if (m[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          closeStart = m.index;
          closeEnd = m.index + m[0].length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (closeEnd <= start) continue;

    const before = text.slice(cursor, start);
    if (before.trim()) parts.push({ kind: 'text', text: before });

    const inner = text.slice(start + openTag.length, closeStart);
    const sumMatch = SUMMARY_BLOCK_RE.exec(inner);
    let summary = '展开内容';
    let body = inner;
    if (sumMatch) {
      const stripped = sumMatch[1].replace(/<[^>]+>/g, '').trim();
      if (stripped) summary = stripped;
      body = (inner.slice(0, sumMatch.index) + inner.slice(sumMatch.index + sumMatch[0].length)).trim();
    } else {
      body = inner.trim();
    }
    parts.push({ kind: 'details', summary, body, defaultOpen });
    cursor = closeEnd;
    DETAILS_OPEN_RE.lastIndex = closeEnd;
  }
  const tail = text.slice(cursor);
  if (tail.trim()) parts.push({ kind: 'text', text: tail });
  return parts;
}

function findBalancedHtmlBlocks(text: string): Array<{ start: number; end: number; html: string }> {
  const blocks: Array<{ start: number; end: number; html: string }> = [];
  BLOCK_OPEN_RE.lastIndex = 0;
  let openMatch: RegExpExecArray | null;
  while ((openMatch = BLOCK_OPEN_RE.exec(text)) !== null) {
    const tag = openMatch[1].toLowerCase();
    const start = openMatch.index;
    const tagRe = new RegExp(`<(\\/?)${tag}(?:\\s[^>]*?)?>`, 'gi');
    tagRe.lastIndex = start;
    let depth = 0;
    let end = -1;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(text)) !== null) {
      const full = m[0];
      if (full.endsWith('/>')) continue;
      if (m[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          end = m.index + full.length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (end > start) {
      let blockStart = start;
      let blockEnd = end;
      const snippet = text.slice(start, end).trim();
      if (tag !== 'details' || looksLikeFrontendCard(snippet)) {
        // Attach immediately preceding <style>...</style> blocks so CSS never leaks into prose
        let lead = text.slice(0, blockStart);
        while (true) {
          const styleMatch = /(?:\s|<!--[\s\S]*?-->)*(<style\b[^>]*>[\s\S]*?<\/style>)\s*$/i.exec(lead);
          if (!styleMatch) break;
          const styleStart = lead.length - styleMatch[0].length;
          // If there was a previous block already ending past styleStart, stop expanding
          const prevBlock = blocks[blocks.length - 1];
          if (prevBlock && styleStart < prevBlock.end) break;
          blockStart = lead.lastIndexOf(styleMatch[1]);
          lead = text.slice(0, blockStart);
        }
        // Attach immediately following <script>...</script> blocks paired with the widget
        let rest = text.slice(blockEnd);
        while (true) {
          const scriptMatch = /^\s*(<script\b[^>]*>[\s\S]*?<\/script>)/i.exec(rest);
          if (!scriptMatch) break;
          blockEnd += scriptMatch[0].length;
          rest = text.slice(blockEnd);
        }
        blocks.push({ start: blockStart, end: blockEnd, html: text.slice(blockStart, blockEnd).trim() });
      }
      BLOCK_OPEN_RE.lastIndex = Math.max(end, blockEnd);
    }
  }
  return blocks;
}

/**
 * Removes orphan closing structural HTML tags (such as a stray `</details>` left behind
 * after a preset display regex wraps or splits a widget block) when no matching opening
 * tag exists inside the same prose segment.
 */
export function stripOrphanClosingTags(prose: string): string {
  if (!prose || !prose.includes('</')) return prose;
  const STRUCTURAL_TAGS = ['details', 'summary', 'div', 'section', 'article'];
  let result = prose;
  for (const tag of STRUCTURAL_TAGS) {
    const openRe = new RegExp(`<${tag}(?:\\s[^>]*?)?>`, 'gi');
    const closeRe = new RegExp(`<\\/${tag}\\s*>`, 'gi');
    const opens = (result.match(openRe) ?? []).length;
    if (opens === 0) {
      result = result.replace(closeRe, '');
    } else {
      // Remove only trailing excess closing tags beyond open count
      let seenOpen = 0;
      const tokenRe = new RegExp(`(<${tag}(?:\\s[^>]*?)?>)|(<\\/${tag}\\s*>)`, 'gi');
      result = result.replace(tokenRe, (full, isOpen) => {
        if (isOpen) {
          seenOpen += 1;
          return full;
        }
        if (seenOpen > 0) {
          seenOpen -= 1;
          return full;
        }
        return '';
      });
    }
  }
  return result;
}

function splitInlineHtmlBlocks(text: string): TurnContentSegment[] {
  const blocks = findBalancedHtmlBlocks(text);
  if (!blocks.length) {
    const cleaned = stripOrphanClosingTags(text);
    return cleaned.trim() ? [{ kind: 'prose', text: cleaned }] : [];
  }
  const out: TurnContentSegment[] = [];
  let cursor = 0;
  for (const b of blocks) {
    const before = stripOrphanClosingTags(text.slice(cursor, b.start));
    if (before.trim()) out.push({ kind: 'prose', text: before });
    out.push({ kind: 'html-card', html: b.html, label: '交互前端卡片（沙盒隔离）' });
    cursor = b.end;
  }
  const tail = stripOrphanClosingTags(text.slice(cursor));
  if (tail.trim()) out.push({ kind: 'prose', text: tail });
  return out;
}

function looksLikeFrontendCard(snippet: string): boolean {
  const lower = snippet.toLowerCase();
  return (
    lower.includes('<style') ||
    lower.includes('<script') ||
    lower.includes('<!doctype') ||
    lower.includes('<html') ||
    lower.includes('<div') ||
    lower.includes('<table') ||
    lower.includes('<svg')
  );
}

export function extractTurnSegments(rawText: string): TurnContentSegment[] {
  if (!rawText) return [];

  const segments: TurnContentSegment[] = [];
  let cursor = 0;

  // First pass: fenced ```html ... ``` blocks (recursively scan surrounding text for inline HTML cards)
  HTML_FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_FENCE_RE.exec(rawText)) !== null) {
    const before = rawText.slice(cursor, match.index);
    if (before.trim()) {
      segments.push(...splitInlineHtmlBlocks(before));
    }
    const code = match[1].trim();
    if (looksLikeFrontendCard(code)) {
      segments.push({ kind: 'html-card', html: code, label: '交互前端卡片（沙盒隔离）' });
    } else {
      segments.push(...splitInlineHtmlBlocks(match[0]));
    }
    cursor = match.index + match[0].length;
  }

  const remaining = rawText.slice(cursor);
  if (segments.length > 0) {
    if (remaining.trim()) {
      segments.push(...splitInlineHtmlBlocks(remaining));
    }
    return segments;
  }

  // Second pass: raw standalone <!doctype html> / <html> documents emitted directly by regex scripts
  RAW_HTML_DOC_RE.lastIndex = 0;
  let docCursor = 0;
  let docMatch: RegExpExecArray | null;
  while ((docMatch = RAW_HTML_DOC_RE.exec(rawText)) !== null) {
    const before = rawText.slice(docCursor, docMatch.index);
    if (before.trim()) {
      segments.push(...splitInlineHtmlBlocks(before));
    }
    segments.push({
      kind: 'html-card',
      html: docMatch[1].trim(),
      label: '交互前端卡片（沙盒隔离）',
    });
    docCursor = docMatch.index + docMatch[0].length;
  }

  if (segments.length > 0) {
    const tail = rawText.slice(docCursor);
    if (tail.trim()) segments.push(...splitInlineHtmlBlocks(tail));
    return segments;
  }

  // Third pass: balanced standalone HTML block widgets (<div>/<section>/<table>/<details>)
  // commonly emitted directly by SillyTavern preset display regex scripts.
  if (/<(?:div|section|article|table|details)(?:\s[^>]*?)?>/i.test(rawText)) {
    return splitInlineHtmlBlocks(rawText);
  }

  const cleanedPlain = stripOrphanClosingTags(rawText);
  return cleanedPlain.trim() ? [{ kind: 'prose', text: cleanedPlain }] : [];
}

/**
 * Extracts inline `<think>...</think>` blocks if a model embeds reasoning inside content.
 */
export function splitInlineThinkTags(rawText: string): { reasoning: string; content: string } {
  const thoughts: string[] = [];
  const cleaned = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner: string) => {
    const t = inner.trim();
    if (t) thoughts.push(t);
    return '';
  });
  return {
    reasoning: thoughts.join('\n\n'),
    content: cleaned.trimStart(),
  };
}
