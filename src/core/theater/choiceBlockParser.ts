/**
 * Stage 7B — Interactive Choice Block Parser (`<options>` / `<choices>` / `<small>` & numbered tails).
 *
 * Clean TypeScript port of YueJing's `StoryActionProjection.swift` choice block extraction:
 * - Non-destructive: never mutates persisted message content; returns clean display prose + extracted choices.
 * - Ignores fenced code blocks, inline code, HTML comments, `<think>` / `<UpdateVariable>` / `<JSONPatch>` blocks,
 *   and interactive HTML cards (`<button>`, `<input>`, `<script>`, etc.) so Tavern frontend cards stay 100% intact.
 * - Supports `<options>`, `<choices>`, `<small>`, and trailing numbered choice lists.
 * - Personalizes `{{user}}` / `<user>` / `{{char}}` / `<char>` placeholders cleanly.
 * - Zero React/DOM/Capacitor imports and zero arbitrary business caps.
 */

export type ChoiceBlockSourceKind = 'tag' | 'numbered' | 'none';

export interface ParsedChoiceBlock {
  /** Prose with extracted pure-choice `<options>`/`<choices>`/`<small>` blocks removed (numbered tails stay in prose). */
  prose: string;
  /** Extracted deduplicated single-line actionable choices. */
  choices: string[];
  /** Optional heading/hint lines found inside the option block (e.g. "请选择下一步行动："). */
  tips: string | null;
  /** How choices were extracted. */
  sourceKind: ChoiceBlockSourceKind;
}

export interface ExtractChoiceBlockOptions {
  /** Whether to also scan trailing numbered lines when no explicit tag block is present. Default true. */
  allowTrailingNumbered?: boolean;
  /** Optional personalization replacements for `{{user}}` / `<user>` / `{{char}}` / `<char>`. */
  userName?: string;
  characterName?: string;
}

interface TextRange {
  start: number;
  end: number;
}

// Regions where option tags must NEVER be interpreted as interactive choices.
const IGNORED_REGION_RE =
  /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|<!--[\s\S]*?(?:-->|$)|<(code|pre|script|style|UpdateVariable|JSONPatch|json_patch|think(?:ing|_nya~?)?|report_nya~?|thought_process)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|`[^`\r\n]+`/gi;

const CHOICE_TAG_RE = /<(options|choices|small)(?=\s|>)[^>]*>([\s\S]*?)<\/\1\s*>/gi;

const INTERACTIVE_HTML_RE =
  /<(?:button|input|select|textarea|form|script|style|iframe|svg|canvas|table|details)\b|\bon[a-z]+\s*=/i;

const NUMBER_PREFIX_RE =
  /^(?:(?:[0-9]\uFE0F?\u20E3|[\u2460-\u2473]|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]|\d{1,2}\s*[.．、)）]|[（(]\d{1,2}[)）]|\[[0-9]{1,2}\])\s*)+/;

const LETTER_PREFIX_RE = /^(?:[A-Za-z]\s*[.．、)）]|[（(][A-Za-z][)）])\s*/;

const BULLET_PREFIX_RE = /^(?:[-*•·▪▸►➤→]\s+)/;

const HEADING_HINT_RE =
  /^(?:【?小贴士】?|提示|注|说明|可选行动|行动建议|行动选项|接下来|请选择|你可以|选项|下一步|choose|options?)\s*[：:！!]?/i;

const PLACEHOLDER_RE = /<(user|char)>|\{\{(user|char)\}\}/gi;

function computeLiteralRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let cursor = 0;
  IGNORED_REGION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IGNORED_REGION_RE.exec(text)) !== null) {
    if (match.index > cursor) {
      ranges.push({ start: cursor, end: match.index });
    }
    cursor = match.index + match[0].length;
    if (match[0].length === 0) {
      IGNORED_REGION_RE.lastIndex += 1;
    }
  }
  if (cursor < text.length) {
    ranges.push({ start: cursor, end: text.length });
  }
  return ranges;
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function normalizeOptionInnerHtml(inner: string): string | null {
  if (INTERACTIVE_HTML_RE.test(inner)) {
    return null;
  }
  // Convert safe structural/inline formatting tags to line breaks / plain text
  const text = inner
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|option|item|choice)\s*>/gi, '\n')
    .replace(/<(?:p|div|li|ul|ol|tr|h[1-6]|option|item|choice|b|strong|i|em|u|span|font|mark|small)\b[^>]*>/gi, '')
    .replace(/<\/(?:ul|ol|b|strong|i|em|u|span|font|mark|small)\s*>/gi, '');
  return decodeBasicEntities(text);
}

function isHeadingOrTipLine(line: string, isTagged: boolean): boolean {
  if (!line) return true;
  if (/^[-—=_*·]{3,}$/.test(line)) return true;
  if (HEADING_HINT_RE.test(line)) {
    // Only treat as tip/heading if it looks like a prompt header rather than a concrete action sentence
    if (/[：:？?]$/.test(line) || line.length <= 24) return true;
  }
  if (!isTagged && /[：:]$/.test(line) && line.length <= 28) return true;
  return false;
}

function parseOptionLines(
  rawText: string,
  format: 'tagged' | 'small' | 'numbered',
): { choices: string[]; tips: string[] } {
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const choices: string[] = [];
  const tips: string[] = [];
  const seen = new Set<string>();

  if (format === 'numbered') {
    // Scan from the end to find the contiguous trailing numbered list (>= 2 items)
    let endIdx = lines.length - 1;
    while (endIdx >= 0 && /^[-—=_*·]{3,}$/.test(lines[endIdx])) {
      endIdx -= 1;
    }
    const collected: string[] = [];
    for (let i = endIdx; i >= 0; i -= 1) {
      const rawLine = lines[i];
      const numMatch = NUMBER_PREFIX_RE.exec(rawLine);
      if (numMatch) {
        const cleaned = rawLine.slice(numMatch[0].length).trim();
        if (cleaned && !cleaned.includes('<') && !cleaned.includes('>')) {
          collected.unshift(cleaned);
          continue;
        }
      }
      // Allow a single short heading directly above the numbered list, then stop
      if (collected.length >= 2 && isHeadingOrTipLine(rawLine, false)) {
        tips.push(rawLine);
      }
      break;
    }
    if (collected.length < 2) {
      return { choices: [], tips: [] };
    }
    for (const item of collected) {
      if (!seen.has(item)) {
        seen.add(item);
        choices.push(item);
      }
    }
    return { choices, tips };
  }

  for (const rawLine of lines) {
    let line = rawLine;
    const hadNumber = NUMBER_PREFIX_RE.test(line);
    const hadBullet = BULLET_PREFIX_RE.test(line);
    const hadLetter = format === 'tagged' && LETTER_PREFIX_RE.test(line);

    if (!hadNumber && !hadBullet && !hadLetter && isHeadingOrTipLine(line, format === 'tagged')) {
      if (!/^[-—=_*·]{3,}$/.test(line)) {
        tips.push(line);
      }
      continue;
    }

    if (hadNumber) {
      line = line.replace(NUMBER_PREFIX_RE, '').trim();
    } else if (hadBullet) {
      line = line.replace(BULLET_PREFIX_RE, '').trim();
    } else if (hadLetter) {
      line = line.replace(LETTER_PREFIX_RE, '').trim();
    } else if (format === 'small') {
      // Inside <small>, require either explicit list marker or multiple clear choice lines
      // Single non-list lines in <small> are treated as footnotes/captions unless numbered/bulleted
      if (lines.length <= 1) {
        return { choices: [], tips: [] };
      }
    }

    // Strip wrapping markdown bold/italic around entire choice
    line = line.replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1').trim();
    const plain = line.replace(/<(?:user|char)>/gi, '').trim();
    if (!plain || plain.includes('<') || plain.includes('>')) {
      continue;
    }
    if (!seen.has(line)) {
      seen.add(line);
      choices.push(line);
    }
  }

  // For `<small>` without explicit bullets/numbers, require at least 2 options so normal prose footnotes stay untouched
  if (format === 'small' && choices.length < 2) {
    const anyMarked = lines.some((l) => NUMBER_PREFIX_RE.test(l) || BULLET_PREFIX_RE.test(l));
    if (!anyMarked) {
      return { choices: [], tips: [] };
    }
  }

  return { choices, tips };
}

export function personalizeChoiceList(
  choices: readonly string[],
  names?: { userName?: string; characterName?: string },
): string[] {
  const user = names?.userName?.trim() || '你';
  const char = names?.characterName?.trim() || '对方';
  return choices.map((choice) =>
    choice.replace(PLACEHOLDER_RE, (_, tagA: string | undefined, tagB: string | undefined) => {
      const key = (tagA ?? tagB ?? '').toLowerCase();
      return key === 'user' ? user : char;
    }),
  );
}

/**
 * Extracts interactive choices from `<options>` / `<choices>` / `<small>` tags or trailing numbered blocks.
 * Strictly non-destructive: caller keeps persisted message intact and only uses `prose` for rendering.
 */
export function extractTurnChoiceBlock(
  rawText: string,
  options?: ExtractChoiceBlockOptions,
): ParsedChoiceBlock {
  if (!rawText || !rawText.trim()) {
    return { prose: rawText, choices: [], tips: null, sourceKind: 'none' };
  }

  const literalRanges = computeLiteralRanges(rawText);
  const tagMatches: Array<{ start: number; end: number; tag: string; inner: string }> = [];

  for (const range of literalRanges) {
    const slice = rawText.slice(range.start, range.end);
    CHOICE_TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CHOICE_TAG_RE.exec(slice)) !== null) {
      tagMatches.push({
        start: range.start + m.index,
        end: range.start + m.index + m[0].length,
        tag: m[1].toLowerCase(),
        inner: m[2],
      });
    }
  }

  if (tagMatches.length > 0) {
    let prose = '';
    let cursor = 0;
    const allChoices: string[] = [];
    const seen = new Set<string>();
    const allTips: string[] = [];

    for (const match of tagMatches) {
      prose += rawText.slice(cursor, match.start);
      cursor = match.end;

      const normalized = normalizeOptionInnerHtml(match.inner);
      if (normalized === null) {
        // Contains interactive HTML controls — keep original tag verbatim
        prose += rawText.slice(match.start, match.end);
        continue;
      }

      const parsed = parseOptionLines(normalized, match.tag === 'small' ? 'small' : 'tagged');
      if (parsed.choices.length === 0) {
        // No actionable choices found — preserve original tag verbatim
        prose += rawText.slice(match.start, match.end);
        continue;
      }

      for (const item of parsed.choices) {
        if (!seen.has(item)) {
          seen.add(item);
          allChoices.push(item);
        }
      }
      allTips.push(...parsed.tips);
    }

    prose += rawText.slice(cursor);

    if (allChoices.length > 0) {
      const finalChoices =
        options?.userName || options?.characterName
          ? personalizeChoiceList(allChoices, options)
          : allChoices;
      return {
        prose: prose.replace(/\n{3,}/g, '\n\n').trim(),
        choices: finalChoices,
        tips: allTips.length > 0 ? allTips.join(' · ') : null,
        sourceKind: 'tag',
      };
    }
  }

  // Fallback: inspect trailing literal segment for a clean numbered choice list (>= 2 items)
  if (options?.allowTrailingNumbered !== false && literalRanges.length > 0) {
    const tailRange = literalRanges[literalRanges.length - 1];
    if (tailRange.end === rawText.length) {
      const tailText = rawText.slice(tailRange.start);
      const parsed = parseOptionLines(tailText, 'numbered');
      if (parsed.choices.length >= 2) {
        const finalChoices =
          options?.userName || options?.characterName
            ? personalizeChoiceList(parsed.choices, options)
            : parsed.choices;
        return {
          // Keep numbered list visible in prose (never silently delete prose lines!)
          prose: rawText,
          choices: finalChoices,
          tips: parsed.tips.length > 0 ? parsed.tips.join(' · ') : null,
          sourceKind: 'numbered',
        };
      }
    }
  }

  return { prose: rawText, choices: [], tips: null, sourceKind: 'none' };
}
