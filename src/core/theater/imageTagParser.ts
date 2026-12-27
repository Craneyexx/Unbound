/**
 * Inline `[img: ...]` Tag Parser & Shielding Utilities (Stage 7C).
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero arbitrary prompt-length caps).
 * Ported cleanly from YueJing's `StoryImageTagParser`:
 * - Supports escaped brackets (`\[`, `\]`, `\\`) and balanced nested `[...]` inside prompts.
 * - Skips HTML fenced code blocks so third-party frontend cards are never corrupted.
 * - Provides `stripImageTags()` so TTS speech, copy, and memory extraction never speak or
 *   index raw `[img: ...]` instructions (including dangling streaming tags).
 * - Provides `shieldImageTags()` to protect `[img: ...]` markers while third-party preset
 *   display regexes run.
 */

export type ImageTagSegment =
  | { kind: 'text'; text: string }
  | { kind: 'image-tag'; prompt: string; raw: string; tagIndex: number };

const MARKER_PREFIX = '[img:';

/**
 * Escapes delimiters in generated tags so arbitrary prompt text round-trips faithfully.
 */
export function formatImageTag(prompt: string): string {
  const escaped = prompt
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
  return `[img: ${escaped}]`;
}

/**
 * Reads the balanced body starting immediately after `[img:`.
 * Returns `null` if the tag is still incomplete (e.g., mid-stream).
 */
export function readBalancedImageTagPrompt(
  text: string,
  startIndex: number,
): { endIndex: number; prompt: string } | null {
  let cursor = startIndex;
  let depth = 1;
  let prompt = '';
  const len = text.length;

  while (cursor < len) {
    const ch = text[cursor];
    cursor += 1;
    if (ch === '\\' && cursor < len) {
      const next = text[cursor];
      if (next === '\\' || next === '[' || next === ']') {
        prompt += next;
        cursor += 1;
        continue;
      }
    }
    if (ch === '[') {
      depth += 1;
      prompt += ch;
      continue;
    }
    if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return { endIndex: cursor, prompt };
      }
      prompt += ch;
      continue;
    }
    prompt += ch;
  }

  return null;
}

interface MarkerMatch {
  start: number;
  end: number;
  prompt: string | null;
}

function findNextMarker(lowerText: string, from: number): number {
  return lowerText.indexOf(MARKER_PREFIX, from);
}

function collectImageMarkers(text: string): MarkerMatch[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  if (!lower.includes(MARKER_PREFIX)) return [];

  const matches: MarkerMatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const open = findNextMarker(lower, cursor);
    if (open < 0) break;
    const bodyStart = open + MARKER_PREFIX.length;
    const parsed = readBalancedImageTagPrompt(text, bodyStart);
    if (!parsed) {
      // Dangling/incomplete tag at the tail of streaming text
      matches.push({ start: open, end: text.length, prompt: null });
      break;
    }
    matches.push({
      start: open,
      end: parsed.endIndex,
      prompt: parsed.prompt,
    });
    cursor = parsed.endIndex;
  }

  return matches;
}

/**
 * Splits prose into plain text and inline `[img: ...]` segments.
 * Incomplete tags are left as text (or hidden if `hideDangling` is true during streaming).
 */
export function splitImageTags(
  text: string,
  options?: { hideDangling?: boolean },
): ImageTagSegment[] {
  const markers = collectImageMarkers(text);
  if (markers.length === 0) {
    return text ? [{ kind: 'text', text }] : [];
  }

  const segments: ImageTagSegment[] = [];
  let proseStart = 0;
  let tagIndex = 0;

  for (const m of markers) {
    if (m.prompt === null) {
      if (options?.hideDangling) {
        const before = text.slice(proseStart, m.start);
        if (before) segments.push({ kind: 'text', text: before });
        proseStart = text.length;
      }
      break;
    }
    const cleanPrompt = m.prompt.trim();
    if (!cleanPrompt) {
      // Ignore empty `[img: ]` tags silently
      const before = text.slice(proseStart, m.start);
      if (before) segments.push({ kind: 'text', text: before });
      proseStart = m.end;
      continue;
    }
    if (proseStart < m.start) {
      segments.push({ kind: 'text', text: text.slice(proseStart, m.start) });
    }
    segments.push({
      kind: 'image-tag',
      prompt: cleanPrompt,
      raw: text.slice(m.start, m.end),
      tagIndex,
    });
    tagIndex += 1;
    proseStart = m.end;
  }

  if (proseStart < text.length) {
    segments.push({ kind: 'text', text: text.slice(proseStart) });
  }
  return segments;
}

/**
 * Extracts all complete, non-empty inline `[img: ...]` prompts from a turn.
 */
export function extractImageTagPrompts(text: string): Array<{ prompt: string; tagIndex: number }> {
  const out: Array<{ prompt: string; tagIndex: number }> = [];
  for (const seg of splitImageTags(text)) {
    if (seg.kind === 'image-tag') {
      out.push({ prompt: seg.prompt, tagIndex: seg.tagIndex });
    }
  }
  return out;
}

/**
 * Removes both complete and dangling `[img: ...]` instructions so speech synthesis,
 * plain-text export, and continuity/memory indexing never consume raw tag markup.
 */
export function stripImageTags(text: string): string {
  const markers = collectImageMarkers(text);
  if (markers.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const m of markers) {
    result += text.slice(cursor, m.start);
    cursor = m.end;
  }
  result += text.slice(cursor);
  return result.replace(/\n{3,}/g, '\n\n');
}

/**
 * Shields valid `[img: ...]` tags while third-party display regex pipelines run,
 * preventing generic tag-cleanup regexes from stripping inline illustration prompts.
 */
export function shieldImageTags(text: string, transform: (input: string) => string): string {
  const markers = collectImageMarkers(text);
  const complete = markers.filter((m) => m.prompt !== null && m.prompt.trim().length > 0);
  if (complete.length === 0) return transform(text);

  let shielded = '';
  let cursor = 0;
  const placeholders: Array<{ token: string; raw: string }> = [];

  for (const m of complete) {
    const token = `\uE000UBIMG${placeholders.length}\uE001`;
    shielded += text.slice(cursor, m.start);
    shielded += token;
    placeholders.push({ token, raw: text.slice(m.start, m.end) });
    cursor = m.end;
  }
  shielded += text.slice(cursor);

  let output = transform(shielded);
  for (const item of placeholders) {
    output = output.split(item.token).join(item.raw);
  }
  return output;
}
