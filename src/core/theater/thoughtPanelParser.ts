/**
 * Unified Thinking Stream, Inner Thought & Preset Thought-Panel Parser.
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero artificial length caps).
 * Aligned with YueJing's `StoryTextFormatting.swift` (`StoryThinkingExtractor`,
 * `StoryProseInlineParser`) & `StoryRegexThoughtPanels.swift`:
 * 1. Extracts all model/preset reasoning blocks (`<think>`, `<thinking>`, `<thought_process>`,
 *    `<think_nya>`, `<think_nya~>`, `<report_nya>`, `<report_nya~>`, `<reflection>`,
 *    `<inner_thought>`) while strictly ignoring fenced code blocks, `<script>`, `<style>`,
 *    `<code>`, `<pre>`, `<UpdateVariable>`, and `<JSONPatch>`.
 * 2. During live SSE streaming (`allowUnclosed: true`), captures unclosed thought blocks and
 *    withholds partial trailing opening tag prefixes (`<thi`, `<thought_pr`) so raw tags never
 *    flash in visible prose or cause scroll jumps.
 * 3. Parses inline `<thought>...</thought>` and `<inner>...</inner>` spans inside prose paragraphs
 *    into structured editorial inner-thought runs.
 * 4. Extracts preset regex-generated HTML thought panels ONLY when the HTML originated from a
 *    reasoning/thought block (never promoting ordinary prose or raw model HTML).
 */

import {
  applyRegexPipeline,
  REGEX_PLACEMENT,
  type TavernRegexScript,
} from '@core/tavern/regexPipeline.js';
import { extractTurnSegments } from './frontendCardDetector.js';

export interface ThoughtExtractionResult {
  thinking: string;
  prose: string;
  isStreamingThinking: boolean;
  thoughtTagsUsed: string[];
}

export type ProseInlineSpan =
  | { kind: 'plain'; text: string }
  | { kind: 'innerThought'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'boldItalic'; text: string };

export interface TurnThoughtView {
  /** Combined plain-text reasoning (native `reasoning_content` + extracted thought tags). */
  reasoningText: string;
  /** Cleaned visible narrative prose with all thought blocks & `<game>` sentinels removed. */
  visibleProse: string;
  /** True when the stream is currently inside an unclosed thought block. */
  isStreamingThinking: boolean;
  /** Preset regex HTML panels strictly derived from thought blocks (rendered lazily on demand). */
  presetPanels: Array<{ html: string; label: string }>;
  /** Total character count of reasoning content. */
  charCount: number;
  /** Which thought sources contributed (`native`, `tag`, `preset-panel`). */
  sources: Array<'native' | 'tag' | 'preset-panel'>;
}

const THOUGHT_OPENINGS = [
  '<think>',
  '<thinking>',
  '<thought_process>',
  '<think_nya>',
  '<think_nya~>',
  '<report_nya>',
  '<report_nya~>',
  '<reflection>',
  '<inner_thought>',
];

const MAX_OPENING_LEN = Math.max(...THOUGHT_OPENINGS.map((t) => t.length));

const THOUGHT_TOKEN_RE =
  /`{3,}|<!--\s*<\/think>\s*-->|<\/?game>|<\/?(?:thinking|think|thought_process|think_nya~?|report_nya~?|reflection|inner_thought)\s*>|(<!--[\s\S]*?-->|<(script|style|code|pre|UpdateVariable|JSONPatch|json_patch)(?:\s[^>]*)?>[\s\S]*?<\/\2\s*>)/gi;

const HTML_TEMPLATE_RE =
  /<(?:!doctype|html|template|div|section|style|main|header|footer|table|svg|details)\b/i;

function normalizeTagName(rawTag: string): { closing: boolean; name: string } {
  const lower = rawTag.trim().toLowerCase();
  const closing = lower.startsWith('</');
  const inner = lower
    .slice(closing ? 2 : 1, -1)
    .trim()
    .replace(/~+$/g, '');
  return { closing, name: inner };
}

/**
 * Extracts thought/reasoning blocks from `raw` while preserving fenced code blocks and
 * embedded script/style/variable payloads intact.
 */
export function extractThoughtAndProse(
  raw: string,
  options?: { allowUnclosed?: boolean; stripGameTags?: boolean },
): ThoughtExtractionResult {
  const allowUnclosed = options?.allowUnclosed ?? false;
  const stripGameTags = options?.stripGameTags ?? true;
  if (!raw) {
    return { thinking: '', prose: '', isStreamingThinking: false, thoughtTagsUsed: [] };
  }

  let cursor = 0;
  let prose = '';
  const parts: string[] = [];
  const tagsUsed = new Set<string>();
  let opening: { name: string; start: number; contentStart: number } | null = null;
  let nesting = 0;
  let fence = 0;

  const appendThought = (slice: string) => {
    const trimmed = slice.trim();
    if (trimmed) parts.push(trimmed);
  };

  THOUGHT_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = THOUGHT_TOKEN_RE.exec(raw)) !== null) {
    // Group 1 matches opaque blocks (HTML comments, <script>, <style>, <code>, <UpdateVariable>, etc.)
    if (match[1] !== undefined) continue;

    const token = match[0];
    const start = match.index;
    const end = start + token.length;

    if (token.startsWith('`')) {
      if (fence === 0) fence = token.length;
      else if (token.length >= fence) fence = 0;
      continue;
    }
    if (fence > 0) continue;

    const lower = token.toLowerCase();
    if (lower === '<game>' || lower === '</game>' || lower.startsWith('<!--')) {
      if (
        lower.startsWith('<!--') &&
        opening &&
        (opening.name === 'think' ||
          opening.name === 'think_nya' ||
          opening.name === 'report_nya') &&
        nesting === 1
      ) {
        prose += raw.slice(cursor, opening.start);
        appendThought(raw.slice(opening.contentStart, start));
        tagsUsed.add(opening.name);
        opening = null;
        nesting = 0;
        cursor = end;
      } else if (!opening && (stripGameTags || lower.startsWith('<!--'))) {
        prose += raw.slice(cursor, start);
        cursor = end;
      }
      continue;
    }

    const { closing, name } = normalizeTagName(token);
    if (closing) {
      if (!opening || opening.name !== name) continue;
      nesting -= 1;
      if (nesting > 0) continue;
      prose += raw.slice(cursor, opening.start);
      appendThought(raw.slice(opening.contentStart, start));
      tagsUsed.add(opening.name);
      opening = null;
      cursor = end;
    } else if (opening) {
      if (opening.name === name) nesting += 1;
    } else {
      nesting = 1;
      opening = { name, start, contentStart: end };
    }
  }

  if (allowUnclosed && opening) {
    prose += raw.slice(cursor, opening.start);
    appendThought(raw.slice(opening.contentStart));
    tagsUsed.add(opening.name);
    return {
      thinking: parts.join('\n\n'),
      prose,
      isStreamingThinking: true,
      thoughtTagsUsed: [...tagsUsed],
    };
  }

  let tail = raw.slice(cursor);
  if (allowUnclosed && fence === 0) {
    const lastLt = tail.lastIndexOf('<');
    if (lastLt !== -1) {
      const candidate = tail.slice(lastLt).toLowerCase();
      if (
        candidate.length < MAX_OPENING_LEN &&
        THOUGHT_OPENINGS.some((open) => open.startsWith(candidate))
      ) {
        tail = tail.slice(0, lastLt);
      }
    }
  }

  prose += tail;
  return {
    thinking: parts.join('\n\n'),
    prose,
    isStreamingThinking: false,
    thoughtTagsUsed: [...tagsUsed],
  };
}

const INLINE_SPAN_RE =
  /(?<!`)`([^`]+)`(?!`)|<(thought|inner)>([\s\S]*?)<\/\2\s*>|(?<!\*)(\*{1,3})(?![\s*])([^*]*?\S)(?<!\*)\4(?!\*)/gi;

/**
 * Parses inline `<thought>...</thought>`, `<inner>...</inner>`, backtick inner monologue,
 * and bold/italic emphasis outside fenced code blocks.
 */
export function parseProseInlineSpans(paragraph: string): ProseInlineSpan[] {
  if (!paragraph) return [];
  const result: ProseInlineSpan[] = [];
  let plain = '';

  const flush = () => {
    if (plain) {
      result.push({ kind: 'plain', text: plain });
      plain = '';
    }
  };

  const parseSegment = (segment: string) => {
    INLINE_SPAN_RE.lastIndex = 0;
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_SPAN_RE.exec(segment)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const thoughtText = m[1] ?? m[3];
      const stars = m[4];
      const emphText = m[5];

      let span: ProseInlineSpan | null = null;
      if (thoughtText !== undefined) {
        span = { kind: 'innerThought', text: thoughtText };
      } else if (stars && emphText !== undefined) {
        if (stars.length === 3) span = { kind: 'boldItalic', text: emphText };
        else if (stars.length === 2) span = { kind: 'bold', text: emphText };
        else span = { kind: 'italic', text: emphText };
      }
      if (!span) continue;

      plain += segment.slice(cursor, start);
      flush();
      result.push(span);
      cursor = end;
    }
    plain += segment.slice(cursor);
  };

  // Respect fenced code spans
  const fenceRe = /`{3,}/g;
  let cursor = 0;
  let activeFence = 0;
  let fm: RegExpExecArray | null;
  while ((fm = fenceRe.exec(paragraph)) !== null) {
    const start = fm.index;
    const end = start + fm[0].length;
    if (activeFence === 0) {
      parseSegment(paragraph.slice(cursor, start));
      cursor = start;
      activeFence = fm[0].length;
    } else if (fm[0].length >= activeFence) {
      plain += paragraph.slice(cursor, end);
      cursor = end;
      activeFence = 0;
    }
  }
  if (activeFence === 0) {
    parseSegment(paragraph.slice(cursor));
  } else {
    plain += paragraph.slice(cursor);
  }
  flush();
  return result;
}

/**
 * Strips inline `<thought>` / `<inner>` wrapper tags while keeping their inner text readable
 * (used for TTS narration and plain-text copy).
 */
export function stripInlineThoughtTags(text: string): string {
  return text.replace(/<\/?(?:thought|inner)\s*>/gi, '');
}

/**
 * Checks whether a display regex script acts as an HTML template transformer for thought blocks.
 */
export function isThoughtPanelTemplateScript(script: TavernRegexScript): boolean {
  if (script.disabled || script.markdownOnly === false) return false;
  if (!script.replaceString || !script.replaceString.includes('<')) return false;
  return HTML_TEMPLATE_RE.test(script.replaceString);
}

/**
 * Extracts preset HTML thought panels generated by display regex scripts strictly from thought
 * blocks (never promoting ordinary prose or raw model HTML into thought panels).
 */
export function extractPresetThoughtPanels(options: {
  rawReasoning?: string;
  rawContent: string;
  regexScripts: TavernRegexScript[];
  depth: number;
  expandMacros?: (text: string) => string;
}): Array<{ html: string; label: string }> {
  const { rawReasoning, rawContent, regexScripts, depth, expandMacros } = options;
  const htmlScripts = regexScripts.filter(isThoughtPanelTemplateScript);
  if (htmlScripts.length === 0) return [];

  const extracted = extractThoughtAndProse(rawContent, { allowUnclosed: false });
  const thoughtSources: string[] = [];

  if (extracted.thinking) {
    // Reconstruct a clean tagged thought block for regex matching without exposing prose
    const tag = extracted.thoughtTagsUsed[0] || 'think';
    thoughtSources.push(`<${tag}>\n${extracted.thinking}\n</${tag}>`);
  }
  if (rawReasoning?.trim()) {
    thoughtSources.push(`<think>\n${rawReasoning.trim()}\n</think>`);
  }

  if (thoughtSources.length === 0) return [];

  const panels: Array<{ html: string; label: string }> = [];
  const seen = new Set<string>();

  for (const src of thoughtSources) {
    // Try both REASONING and AI_OUTPUT placements because tavern presets often place
    // `<think>...</think>` visual templates under AI_OUTPUT display regexes.
    for (const placement of [REGEX_PLACEMENT.REASONING, REGEX_PLACEMENT.AI_OUTPUT]) {
      const transformed = applyRegexPipeline(src, htmlScripts, {
        placement,
        mode: 'display',
        depth,
        expandMacros,
      });
      if (transformed === src) continue;
      let foundInSegments = false;
      for (const seg of extractTurnSegments(transformed)) {
        if (seg.kind !== 'html-card') continue;
        const key = seg.html.trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        foundInSegments = true;
        panels.push({ html: seg.html, label: seg.label || '预设思考面板' });
      }
      if (!foundInSegments && HTML_TEMPLATE_RE.test(transformed)) {
        const key = transformed.trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          panels.push({ html: key, label: '预设思考面板' });
        }
      }
    }
  }

  return panels;
}

/**
 * Builds the unified display view for a turn's thinking stream, inner thought panels, and visible prose.
 */
export function combineTurnThoughtView(options: {
  rawReasoning?: string;
  rawContent: string;
  streaming: boolean;
  regexScripts?: TavernRegexScript[];
  depth?: number;
  expandMacros?: (text: string) => string;
}): TurnThoughtView {
  const { rawReasoning, rawContent, streaming, regexScripts = [], depth = 0, expandMacros } =
    options;
  const split = extractThoughtAndProse(rawContent, { allowUnclosed: streaming });

  const nativeTrimmed = (rawReasoning ?? '').trim();
  const tagTrimmed = split.thinking.trim();
  const combinedParts: string[] = [];
  const sources: Array<'native' | 'tag' | 'preset-panel'> = [];

  if (nativeTrimmed) {
    combinedParts.push(nativeTrimmed);
    sources.push('native');
  }
  if (tagTrimmed && tagTrimmed !== nativeTrimmed) {
    combinedParts.push(tagTrimmed);
    sources.push('tag');
  }

  const presetPanels =
    !streaming && regexScripts.length > 0
      ? extractPresetThoughtPanels({
          rawReasoning: nativeTrimmed,
          rawContent,
          regexScripts,
          depth,
          expandMacros,
        })
      : [];

  if (presetPanels.length > 0) {
    sources.push('preset-panel');
  }

  const reasoningText = combinedParts.join('\n\n');
  return {
    reasoningText,
    visibleProse: split.prose,
    isStreamingThinking: streaming && (split.isStreamingThinking || (!split.prose.trim() && Boolean(nativeTrimmed))),
    presetPanels,
    charCount: reasoningText.length,
    sources,
  };
}
