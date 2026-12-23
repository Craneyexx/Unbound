/**
 * SillyTavern Regex Script pipeline.
 * Supports display-only (markdownOnly), prompt-only (promptOnly), placement filters,
 * min/max message depth, trimStrings, and macro expansion inside regex patterns.
 */

import { stripConnectionCredentials } from './sanitize.js';

export const REGEX_PLACEMENT = {
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const;

export type RegexPlacement = (typeof REGEX_PLACEMENT)[keyof typeof REGEX_PLACEMENT];

export interface TavernRegexScript {
  id: string;
  /** Local execution order. Never exported as a SillyTavern setting. */
  workshopOrder?: number;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: number[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex: number; // 0 = none, 1 = raw, 2 = escaped
  minDepth: number | null;
  maxDepth: number | null;
  raw: Record<string, unknown>;
}

function finite(raw: unknown): number | null {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function flag(raw: unknown): boolean {
  return raw === true || raw === 1 || raw === '1' || raw === 'true';
}

export function normalizeRegexScript(
  input: Record<string, unknown>,
  fallbackId: string,
): TavernRegexScript {
  const raw = stripConnectionCredentials(input).value;
  const placements = Array.isArray(raw.placement)
    ? raw.placement
    : [raw.placement ?? REGEX_PLACEMENT.AI_OUTPUT];
  const trims = Array.isArray(raw.trimStrings)
    ? raw.trimStrings
    : typeof raw.trimStrings === 'string'
      ? raw.trimStrings.split(/\r?\n/)
      : [];
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id) : '';
  const name = raw.scriptName ?? raw.name;
  return {
    id: id.trim() ? id : fallbackId,
    scriptName: typeof name === 'string' ? name : '未命名正则',
    findRegex: typeof raw.findRegex === 'string' ? raw.findRegex : '',
    replaceString: typeof raw.replaceString === 'string' ? raw.replaceString : '',
    trimStrings: trims.filter((value): value is string => typeof value === 'string'),
    placement: placements.map(finite).filter((n): n is number => n !== null),
    disabled: flag(raw.disabled),
    markdownOnly: flag(raw.markdownOnly),
    promptOnly: flag(raw.promptOnly),
    runOnEdit: flag(raw.runOnEdit),
    substituteRegex: finite(raw.substituteRegex) ?? 0,
    minDepth: finite(raw.minDepth),
    maxDepth: finite(raw.maxDepth),
    raw,
  };
}

export function parseRegexScriptsJson(rawJson: string): TavernRegexScript[] {
  const parsed: unknown = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object' && !Array.isArray(item) && 'findRegex' in item),
    )
    .map((item, idx) =>
      normalizeRegexScript(
        item,
        'rx_' + Date.now() + '_' + idx + '_' + Math.random().toString(36).slice(2, 6),
      ),
    );
}

function isDelimited(pattern: string): boolean {
  return pattern.startsWith('/') && pattern.lastIndexOf('/') > 0;
}

// Before the workshop editor, locally created rules stored raw: {} and
// implicitly used /g. Keep those rules stable, including during re-import.
function usesLegacyGlobal(script: TavernRegexScript): boolean {
  return (
    !isDelimited(script.findRegex) &&
    script.raw?.findRegex === undefined &&
    !Object.keys(script.raw ?? {}).length
  );
}

function exportScript(script: TavernRegexScript): Record<string, unknown> {
  return {
    ...script.raw,
    id: script.id,
    scriptName: script.scriptName,
    findRegex:
      usesLegacyGlobal(script) && script.findRegex
        ? '/' + script.findRegex + '/g'
        : script.findRegex,
    replaceString: script.replaceString,
    trimStrings: script.trimStrings,
    placement: script.placement,
    disabled: script.disabled,
    markdownOnly: script.markdownOnly,
    promptOnly: script.promptOnly,
    runOnEdit: script.runOnEdit,
    substituteRegex: script.substituteRegex,
    minDepth: script.minDepth,
    maxDepth: script.maxDepth,
  };
}

/** Never include local ordering metadata or stale copies of the imported rule. */
export function currentRegexScript(rule: TavernRegexScript): TavernRegexScript {
  const raw = stripConnectionCredentials(exportScript(rule)).value;
  return { ...rule, findRegex: String(raw.findRegex), raw };
}

export function serializeRegexScriptsJson(
  scripts: TavernRegexScript | readonly TavernRegexScript[],
): string {
  const value = 'findRegex' in scripts ? exportScript(scripts) : scripts.map(exportScript);
  return JSON.stringify(stripConnectionCredentials(value).value, null, 2);
}

export interface RegexExecutionOptions {
  placement: RegexPlacement;
  mode: 'display' | 'prompt';
  depth?: number;
  expandMacros?: (text: string) => string;
}

/** UTF-16 offsets in this step's input and output. Empty intervals denote insertion/deletion. */
export interface RegexTraceChange {
  beforeStart: number;
  beforeEnd: number;
  afterStart: number;
  afterEnd: number;
}

export interface RegexTraceStep {
  scriptId: string;
  scriptName: string;
  status: 'matched' | 'no-match' | 'skipped' | 'invalid-regex';
  reason?: string;
  before: string;
  after: string;
  /** One interval per match, including a successful match with unchanged text. */
  changes: RegexTraceChange[];
}

export interface RegexTraceResult {
  finalOutput: string;
  steps: RegexTraceStep[];
}

function escapePatternValue(value: string): string {
  // Hyphens need a hex escape to be safe both inside and outside a /u character class.
  return value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/-/g, '\\x2d');
}

function compilePattern(
  source: string,
  substituteRegex: number,
  expand?: (value: string) => string,
  legacyGlobal = false,
): RegExp | null {
  const end = isDelimited(source) ? source.lastIndexOf('/') : -1;
  let body = end > 0 ? source.slice(1, end) : source;
  const flags = end > 0 ? source.slice(end + 1) : legacyGlobal ? 'g' : '';
  if (expand && (substituteRegex === 1 || substituteRegex === 2)) {
    body = body.replace(/\{\{[^{}]+\}\}/g, (token) => {
      const value = expand(token);
      return substituteRegex === 2 ? escapePatternValue(value) : value;
    });
  }
  // A missing macro on its own must not turn into a match at every offset.
  if (!body && end !== 1) return null;
  try {
    return new RegExp(body, flags);
  } catch {
    return null;
  }
}

const invalidPattern = '正则表达式或修饰符无效，请检查括号、转义和末尾标记';

export function regexPatternError(findRegex: string, substituteRegex = 0): string | null {
  if (!findRegex) return '请填写查找正则';
  // A real name may not be available until the player chooses a conversation.
  return compilePattern(findRegex, substituteRegex, () => '示例') ? null : invalidPattern;
}

function skipReason(script: TavernRegexScript, options: RegexExecutionOptions): string | undefined {
  if (script.disabled) return '已停用';
  if (!script.findRegex) return '正则为空';
  if (!script.placement.includes(options.placement)) return '作用域不匹配';
  if (options.mode === 'display' && script.promptOnly && !script.markdownOnly) {
    return '仅限提示词管线';
  }
  if (options.mode === 'prompt' && script.markdownOnly && !script.promptOnly) {
    return '仅限显示管线';
  }
  const { depth } = options;
  const { minDepth, maxDepth } = script;
  if (depth !== undefined) {
    if (minDepth !== null && minDepth >= -1 && depth < minDepth) {
      return '深度 ' + depth + ' < minDepth ' + minDepth;
    }
    if (maxDepth !== null && maxDepth >= 0 && depth > maxDepth) {
      return '深度 ' + depth + ' > maxDepth ' + maxDepth;
    }
  }
}

function substitute(
  text: string,
  regex: RegExp,
  script: TavernRegexScript,
  expand?: RegexExecutionOptions['expandMacros'],
  changes?: RegexTraceChange[],
): string {
  const template = script.replaceString;
  const literal = !template.includes('$') && !template.includes('{{');
  if (!changes && literal) return text.replace(regex, template);

  let delta = 0;
  let trims: string[] | undefined;
  const clean = (captured: unknown): string => {
    if (typeof captured !== 'string') return '';
    trims ??= script.trimStrings
      .map((t) => (expand && t.includes('{{') ? expand(t) : t))
      .filter(Boolean);
    let value = captured;
    for (const trim of trims) value = value.split(trim).join('');
    return value;
  };
  return text.replace(regex, (match: string, ...args: unknown[]) => {
    // Replace callbacks append offset, full input and (only for named captures)
    // groups. Never let a missing $2 accidentally disclose the entire message.
    const tail = args[args.length - 1];
    const groups = typeof tail === 'object' ? (args.pop() as Record<string, string>) : undefined;
    args.pop();
    const offset = args.pop() as number;

    // Interpret only tokens from the template. Text coming from a capture or a
    // variable is data, even if it resembles a macro, $1 or a JS substitution.
    const replacement = literal
      ? template
      : template.replace(
          /\{\{([^{}]+)\}\}|\$(\d+)|\$<([^>]+)>/g,
          (token, macro?: string, number?: string, name?: string) => {
            if (macro !== undefined) {
              if (macro.trim().toLowerCase() === 'match') return clean(match);
              return expand ? expand(token) : token;
            }
            if (name !== undefined) return clean(groups?.[name]);
            const index = Number(number);
            return clean(index === 0 ? match : args[index - 1]);
          },
        );
    if (changes) {
      const start = offset + delta;
      changes.push({
        beforeStart: offset,
        beforeEnd: offset + match.length,
        afterStart: start,
        afterEnd: start + replacement.length,
      });
      delta += replacement.length - match.length;
    }
    return replacement;
  });
}

function evaluate(
  input: string,
  scripts: readonly TavernRegexScript[],
  options: RegexExecutionOptions,
  steps?: RegexTraceStep[],
): string {
  let output = input;
  for (const script of scripts) {
    const before = output;
    const changes: RegexTraceChange[] | undefined = steps ? [] : undefined;
    let reason = skipReason(script, options) ?? (before ? undefined : '输入文本为空');
    let status: RegexTraceStep['status'] = 'skipped';
    if (!reason) {
      try {
        const regex = compilePattern(
          script.findRegex,
          script.substituteRegex,
          options.expandMacros,
          usesLegacyGlobal(script),
        );
        if (!regex) {
          status = 'invalid-regex';
          reason = invalidPattern;
        } else {
          output = substitute(before, regex, script, options.expandMacros, changes);
          status = changes?.length ? 'matched' : 'no-match';
          if (status === 'matched' && output === before) reason = '已命中，结果与原文相同';
        }
      } catch (error) {
        // A device can exhaust its regex stack or maximum string length. A
        // display rule must never take down the rest of the transcript.
        if (!(error instanceof RangeError)) throw error;
        if (changes) changes.length = 0;
        status = 'invalid-regex';
        reason = '替换超出当前设备的处理能力，保留本步原文';
      }
    }
    if (steps && changes) {
      steps.push({
        scriptId: script.id,
        scriptName: script.scriptName,
        status,
        reason,
        before,
        after: output,
        changes,
      });
    }
  }
  return output;
}

export function traceRegexPipeline(
  input: string,
  scripts: readonly TavernRegexScript[],
  options: RegexExecutionOptions,
): RegexTraceResult {
  const steps: RegexTraceStep[] = [];
  const finalOutput = evaluate(input, scripts, options, steps);
  return { finalOutput, steps };
}

export function applyRegexPipeline(
  input: string,
  scripts: readonly TavernRegexScript[],
  options: RegexExecutionOptions,
): string {
  return evaluate(input, scripts, options);
}
