/**
 * Act Numbering & Clean Recap Prose Digest (Pure TS).
 *
 * Rules:
 * - Only `assistant` narrative turns increment act numbers (`第 1 幕`, `第 2 幕`, ...).
 * - User turns represent player actions (`你的行动` / Persona name) and never consume an act number.
 * - Recap prose cleaning strips `<think>`, `<details>` inner monologue/collapse panels,
 *   raw HTML tags, scripts/styles, fenced code blocks, `[img: ...]` tags, and protocol tails
 *   without imposing any artificial cap on the stored full clean text.
 */

import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';

/**
 * Returns true when a turn is the initial opening prologue (index 0, assistant, explicitly marked
 * `isOpening: true` or carrying a legacy `*_opening` turn ID). Opening prologues display as `序幕`
 * and do NOT consume `第 1 幕`.
 */
export function isOpeningTurn(
  turn: Pick<ChatTurnMessage, 'id' | 'role' | 'isOpening'> | undefined,
  index: number,
): boolean {
  if (!turn || index !== 0 || turn.role !== 'assistant') return false;
  return turn.isOpening === true || /_opening$/.test(turn.id);
}

export function countNarrativeActs(
  messages: ReadonlyArray<Pick<ChatTurnMessage, 'id' | 'role' | 'isOpening'>>,
): number {
  let count = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m.role === 'assistant' && !isOpeningTurn(m, i)) count += 1;
  }
  return count;
}

export function getNarrativeActNumber(
  messages: ReadonlyArray<Pick<ChatTurnMessage, 'id' | 'role' | 'isOpening'>>,
  index: number,
): number | null {
  if (index < 0 || index >= messages.length) return null;
  if (messages[index].role !== 'assistant') return null;
  if (isOpeningTurn(messages[index], index)) return null;
  let act = 0;
  for (let i = 0; i <= index; i += 1) {
    const m = messages[i];
    if (m.role === 'assistant' && !isOpeningTurn(m, i)) act += 1;
  }
  return act;
}

function decodeMinimalHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

/**
 * Strips non-narrative markup (`<think>`, `<details>`, `<summary>`, HTML cards/tags,
 * fenced code blocks, protocol tails, `[img: ...]`) while preserving natural paragraphs.
 */
export function cleanRecapProse(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n?/g, '\n');

  // 1. Cut Unbound / YueJing trailing protocol blocks
  text = text.replace(/(?:^|\n)<(?:UB|YJ)_(?:MEMORY|RECALL)_V1>\n[\s\S]*$/i, '');

  // 2. Remove think / reasoning tags (including unclosed trailing tag)
  text = text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '\n');
  text = text.replace(/<thought_process\b[^>]*>[\s\S]*?<\/thought_process>/gi, '\n');
  text = text.replace(/<think\b[^>]*>[\s\S]*$/gi, '');

  // 3. Remove embedded style/script/comments/fenced code blocks
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/```[\s\S]*?```/g, '\n');

  // 4. Remove <details> collapsible panels (inner monologue, status summaries, preset cards)
  // Loop handles simple nested <details> blocks.
  for (let i = 0; i < 4; i += 1) {
    const next = text.replace(/<details\b[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/gi, '\n');
    if (next === text) break;
    text = next;
  }
  // Remove stray/unclosed <details> or <summary> markup
  text = text.replace(/<summary\b[^>]*>[\s\S]*?<\/summary>/gi, '');
  text = text.replace(/<details\b[^>]*>[\s\S]*$/gi, '');
  text = text.replace(/<\/?(?:details|summary)\b[^>]*>/gi, '');

  // 5. Remove SillyTavern/Unbound inline image tags & option wrappers
  text = text.replace(/\[img\s*:[^\]]*\]/gi, '');
  text = text.replace(/<(?:options|choices)\b[^>]*>[\s\S]*?<\/(?:options|choices)>/gi, '');

  // 6. Preserve paragraph breaks for block-level tags, then strip remaining raw HTML tags
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(?:p|div|li|h[1-6]|blockquote|tr|section|article)>/gi, '\n\n');
  text = text.replace(/<[^>]+>/g, '');

  text = decodeMinimalHtmlEntities(text);

  // 7. Normalize paragraph spacing without losing line breaks
  const paragraphs = text
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter((line) => line.length > 0 && !/^---+$/.test(line))
        .join('\n'),
    )
    .filter(Boolean);

  return paragraphs.join('\n\n').trim();
}

export interface RecapDigestResult {
  digest: string;
  fullCleanText: string;
  isTruncated: boolean;
}

/**
 * Produces a concise, readable 2–3 sentence digest ending cleanly at sentence boundaries
 * while retaining the entire cleaned narrative in `fullCleanText` for on-demand expansion.
 */
export function extractRecapDigest(raw: string, targetChars = 150): RecapDigestResult {
  const fullCleanText = cleanRecapProse(raw);
  if (!fullCleanText) {
    return { digest: '', fullCleanText: '', isTruncated: false };
  }

  const singleLine = fullCleanText.replace(/\s*\n+\s*/g, ' ').trim();
  if (singleLine.length <= targetChars + 40) {
    return { digest: singleLine, fullCleanText, isTruncated: false };
  }

  const sentenceBoundaryRe = /[。！？!?]/g;
  const maxScan = Math.min(singleLine.length, targetChars + 110);
  const windowText = singleLine.slice(0, maxScan);
  let bestEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = sentenceBoundaryRe.exec(windowText)) !== null) {
    let end = match.index + 1;
    // Include closing quote right after sentence punctuation so quotes stay balanced
    if (singleLine[end] === '”' || singleLine[end] === '」' || singleLine[end] === '"') {
      end += 1;
    }
    if (end >= Math.min(80, targetChars * 0.55)) {
      bestEnd = end;
      if (end >= targetChars) break;
    }
  }

  if (bestEnd > 0 && bestEnd < singleLine.length) {
    return {
      digest: singleLine.slice(0, bestEnd).trim(),
      fullCleanText,
      isTruncated: true,
    };
  }

  // Fallback: break at nearest comma/semicolon near targetChars, else clean slice
  const fallbackSlice = singleLine.slice(0, targetChars + 24);
  const lastComma = Math.max(
    fallbackSlice.lastIndexOf('，'),
    fallbackSlice.lastIndexOf('；'),
    fallbackSlice.lastIndexOf('、'),
    fallbackSlice.lastIndexOf(' '),
  );
  const cut = lastComma >= Math.floor(targetChars * 0.65) ? lastComma : targetChars;
  return {
    digest: `${singleLine.slice(0, cut).trim()}…`,
    fullCleanText,
    isTruncated: true,
  };
}
