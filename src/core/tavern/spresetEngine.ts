/**
 * SPreset (extensions.SPreset) & SillyTavern prompt post-processing engine.
 * Supports:
 * - MacroNest (iterative nested macro expansion)
 * - ChatSquash (merging messages with configurable separator/prefix/suffix)
 * - RegexBinding (embedded regex rule mirror)
 * - OutputPreprocessing (regex/strip/trim rules on assistant output)
 * - ForcedPostProcessing & custom_prompt_post_processing (merge/semi/strict/single)
 * - FinalRequestProcessing (custom_include_body / custom_exclude_body)
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import { normalizeRegexScript, type TavernRegexScript } from './regexPipeline.js';
import { stripConnectionCredentials } from './sanitize.js';

export type PromptPostProcessingMode =
  | ''
  | 'merge'
  | 'merge_tools'
  | 'semi'
  | 'semi_tools'
  | 'strict'
  | 'strict_tools'
  | 'single';

export interface SPresetChatSquashConfig {
  enabled: boolean;
  separator: string;
  prefix: string;
  suffix: string;
  mergeAllToSystem?: boolean;
  raw?: Record<string, unknown>;
}

export interface SPresetOutputRule {
  enabled: boolean;
  findRegex?: string;
  replaceString?: string;
  stripTags?: string[];
  trim?: boolean;
}

export interface SPresetOutputPreprocessingConfig {
  enabled: boolean;
  stripThinkTags?: boolean;
  trim?: boolean;
  script?: string;
  rules: SPresetOutputRule[];
  regexScripts: TavernRegexScript[];
  raw?: Record<string, unknown>;
}

export interface SPresetForcedPostProcessingConfig {
  enabled: boolean;
  mode: PromptPostProcessingMode;
}

export interface SPresetFinalRequestConfig {
  enabled: boolean;
  script?: string;
  excludeKeys: string[];
  includeBody?: Record<string, unknown>;
  raw?: Record<string, unknown>;
}

export interface SPresetConfig {
  present: boolean;
  macroNest: boolean;
  chatSquash: SPresetChatSquashConfig | null;
  regexBindingScripts: TavernRegexScript[];
  outputPreprocessing: SPresetOutputPreprocessingConfig | null;
  forcedPostProcessing: SPresetForcedPostProcessingConfig | null;
  finalRequestProcessing: SPresetFinalRequestConfig | null;
  /** All sub-module names under extensions.SPreset whose enabled flag is true (or active config). */
  enabledFeatureKeys: string[];
  /** Total sub-module keys declared under extensions.SPreset. */
  declaredFeatureKeys: string[];
  raw: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asBool(value: unknown, fallback = false): boolean {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function parsePromptPostProcessingMode(raw: unknown): PromptPostProcessingMode | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') return null;
  const norm = raw.trim().toLowerCase();
  switch (norm) {
    case '':
    case 'none':
      return '';
    case 'merge':
      return 'merge';
    case 'merge_tools':
      return 'merge_tools';
    case 'semi':
      return 'semi';
    case 'semi_tools':
      return 'semi_tools';
    case 'strict':
      return 'strict';
    case 'strict_tools':
      return 'strict_tools';
    case 'single':
      return 'single';
    default:
      return null;
  }
}

export function promptPostProcessingLabel(mode: PromptPostProcessingMode): string {
  switch (mode) {
    case '':
      return '保持原样';
    case 'merge':
      return '合并同角色 (merge)';
    case 'merge_tools':
      return '合并同角色·工具 (merge_tools)';
    case 'semi':
      return '半严格交替 (semi)';
    case 'semi_tools':
      return '半严格·工具 (semi_tools)';
    case 'strict':
      return '严格交替 (strict)';
    case 'strict_tools':
      return '严格·工具 (strict_tools)';
    case 'single':
      return '单用户消息 (single)';
  }
}

export function parseExcludeBodyKeys(raw: unknown): string[] {
  const protectedKeys = new Set(['model', 'messages']);
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.filter((v): v is string => typeof v === 'string').map((s) => s.trim());
  } else if (typeof raw === 'string') {
    list = raw
      .split(/[,\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return list.filter((k) => k && !protectedKeys.has(k));
}

export function extractSPresetConfig(rawPreset: Record<string, unknown> | undefined): SPresetConfig {
  const extensions = isObject(rawPreset?.extensions) ? rawPreset.extensions : undefined;
  const sp = isObject(extensions?.SPreset) ? extensions.SPreset : undefined;
  if (!sp) {
    return {
      present: false,
      macroNest: false,
      chatSquash: null,
      regexBindingScripts: [],
      outputPreprocessing: null,
      forcedPostProcessing: null,
      finalRequestProcessing: null,
      enabledFeatureKeys: [],
      declaredFeatureKeys: [],
      raw: {},
    };
  }

  const declaredFeatureKeys = Object.keys(sp);
  const enabledFeatureKeys: string[] = [];
  for (const [key, val] of Object.entries(sp)) {
    if (key === 'LogUpload') continue;
    if (val === true) {
      enabledFeatureKeys.push(key);
    } else if (isObject(val)) {
      if (asBool(val.enabled, false)) {
        enabledFeatureKeys.push(key);
      } else if (key === 'RegexBinding' && Array.isArray(val.regexes) && val.regexes.length > 0 && val.enabled !== false) {
        enabledFeatureKeys.push(key);
      }
    }
  }

  const macroNestNode = sp.MacroNest;
  const macroNest =
    macroNestNode === true || (isObject(macroNestNode) && asBool(macroNestNode.enabled, false));

  let chatSquash: SPresetChatSquashConfig | null = null;
  if (isObject(sp.ChatSquash)) {
    const cs = sp.ChatSquash;
    const enabled = asBool(cs.enabled, false);
    const sepFromFlag = asBool(cs.enable_squashed_separator, false)
      ? asString(cs.squashed_separator_string, '\n\n')
      : undefined;
    chatSquash = {
      enabled,
      separator: sepFromFlag ?? asString(cs.separator, '\n\n'),
      prefix: asString(cs.prefix_system ?? cs.prefix, ''),
      suffix: asString(cs.suffix_system ?? cs.suffix, ''),
      mergeAllToSystem: asBool(cs.merge_all_to_system ?? cs.squash_system_messages, false),
      raw: cs,
    };
  }

  let regexBindingScripts: TavernRegexScript[] = [];
  if (isObject(sp.RegexBinding) && Array.isArray(sp.RegexBinding.regexes)) {
    const bindingEnabled = sp.RegexBinding.enabled !== false;
    if (bindingEnabled) {
      regexBindingScripts = sp.RegexBinding.regexes
        .filter(isObject)
        .map((item, idx) => normalizeRegexScript(item, `spreset_rx_${idx}`))
        .filter((rx) => rx.findRegex.length > 0);
    }
  }

  let outputPreprocessing: SPresetOutputPreprocessingConfig | null = null;
  if (isObject(sp.OutputPreprocessing)) {
    const op = sp.OutputPreprocessing;
    const rules: SPresetOutputRule[] = [];
    if (Array.isArray(op.rules)) {
      for (const r of op.rules) {
        if (!isObject(r)) continue;
        rules.push({
          enabled: asBool(r.enabled, true),
          findRegex: typeof r.findRegex === 'string' ? r.findRegex : undefined,
          replaceString: typeof r.replaceString === 'string' ? r.replaceString : undefined,
          stripTags: Array.isArray(r.stripTags)
            ? r.stripTags.filter((t): t is string => typeof t === 'string')
            : undefined,
          trim: typeof r.trim === 'boolean' ? r.trim : undefined,
        });
      }
    }
    const regexScripts = Array.isArray(op.regexes)
      ? op.regexes
          .filter(isObject)
          .map((item, idx) => normalizeRegexScript(item, `spreset_out_${idx}`))
          .filter((rx) => rx.findRegex.length > 0)
      : [];
    outputPreprocessing = {
      enabled: asBool(op.enabled, false),
      stripThinkTags: asBool(op.stripThinkTags ?? op.strip_think, false),
      trim: asBool(op.trim, false),
      script: typeof op.script === 'string' && op.script.trim() ? op.script : undefined,
      rules,
      regexScripts,
      raw: op,
    };
  }

  let forcedPostProcessing: SPresetForcedPostProcessingConfig | null = null;
  if (isObject(sp.ForcedPostProcessing)) {
    const fp = sp.ForcedPostProcessing;
    const parsedMode = parsePromptPostProcessingMode(fp.mode) ?? '';
    forcedPostProcessing = {
      enabled: asBool(fp.enabled, false) && parsedMode !== '',
      mode: parsedMode,
    };
  }

  let finalRequestProcessing: SPresetFinalRequestConfig | null = null;
  if (isObject(sp.FinalRequestProcessing)) {
    const fr = sp.FinalRequestProcessing;
    const excludeKeys = parseExcludeBodyKeys(fr.exclude_keys ?? fr.custom_exclude_body ?? fr.exclude);
    let includeBody: Record<string, unknown> | undefined;
    if (isObject(fr.include_body ?? fr.custom_include_body)) {
      includeBody = stripConnectionCredentials(
        (fr.include_body ?? fr.custom_include_body) as Record<string, unknown>,
      ).value;
    }
    finalRequestProcessing = {
      enabled: asBool(fr.enabled, false),
      script: typeof fr.script === 'string' && fr.script.trim() ? fr.script : undefined,
      excludeKeys,
      includeBody,
      raw: fr,
    };
  }

  return {
    present: true,
    macroNest,
    chatSquash,
    regexBindingScripts,
    outputPreprocessing,
    forcedPostProcessing,
    finalRequestProcessing,
    enabledFeatureKeys,
    declaredFeatureKeys,
    raw: sp,
  };
}

function mergeConsecutiveRoles(
  messages: PromptChatMessage[],
  separator = '\n\n',
): PromptChatMessage[] {
  const result: PromptChatMessage[] = [];
  for (const msg of messages) {
    const last = result[result.length - 1];
    if (last && last.role === msg.role) {
      const combined = !last.content
        ? msg.content
        : !msg.content
          ? last.content
          : `${last.content}${separator}${msg.content}`;
      result[result.length - 1] = { role: last.role, content: combined };
    } else {
      result.push({ role: msg.role, content: msg.content });
    }
  }
  return result;
}

function convertNonLeadingSystemToUser(messages: PromptChatMessage[]): PromptChatMessage[] {
  let seenNonSystem = false;
  return messages.map((msg) => {
    if (msg.role === 'system') {
      if (!seenNonSystem) return msg;
      return { role: 'user', content: msg.content };
    }
    seenNonSystem = true;
    return msg;
  });
}

export function applyPromptPostProcessing(
  messages: PromptChatMessage[],
  mode: PromptPostProcessingMode,
  options?: { separator?: string; strictPlaceholder?: string },
): PromptChatMessage[] {
  if (!messages.length || !mode) return messages;
  const separator = options?.separator ?? '\n\n';
  const strictPlaceholder = options?.strictPlaceholder ?? '[Start a new Chat]';

  switch (mode) {
    case 'single': {
      const joined = messages
        .filter((m) => m.content.length > 0)
        .map((m) => m.content)
        .join(separator);
      return joined ? [{ role: 'user', content: joined }] : [];
    }
    case 'merge':
    case 'merge_tools':
      return mergeConsecutiveRoles(messages, separator);
    case 'semi':
    case 'semi_tools':
      return mergeConsecutiveRoles(convertNonLeadingSystemToUser(messages), separator);
    case 'strict':
    case 'strict_tools': {
      const merged = mergeConsecutiveRoles(convertNonLeadingSystemToUser(messages), separator);
      const firstNonSystem = merged.findIndex((m) => m.role !== 'system');
      if (firstNonSystem >= 0 && merged[firstNonSystem].role === 'assistant') {
        merged.splice(firstNonSystem, 0, { role: 'user', content: strictPlaceholder });
      }
      return merged;
    }
    default:
      return messages;
  }
}

export function applyChatSquash(
  messages: PromptChatMessage[],
  squash: SPresetChatSquashConfig | null | undefined,
): PromptChatMessage[] {
  if (!squash?.enabled || messages.length === 0) return messages;
  const sep = squash.separator ?? '\n\n';
  const prefix = squash.prefix ?? '';
  const suffix = squash.suffix ?? '';

  if (squash.mergeAllToSystem) {
    const joined = messages
      .filter((m) => m.content.length > 0)
      .map((m) => m.content)
      .join(sep);
    return [{ role: 'system', content: `${prefix}${joined}${suffix}` }];
  }

  const merged = mergeConsecutiveRoles(messages, sep);
  if ((prefix || suffix) && merged.length > 0 && merged[0].role === 'system') {
    merged[0] = { role: 'system', content: `${prefix}${merged[0].content}${suffix}` };
  }
  return merged;
}

function compilePattern(pattern: string): RegExp | null {
  if (!pattern) return null;
  if (pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
    const end = pattern.lastIndexOf('/');
    try {
      return new RegExp(pattern.slice(1, end), pattern.slice(end + 1));
    } catch {
      return null;
    }
  }
  try {
    return new RegExp(pattern, 'g');
  } catch {
    return null;
  }
}

export function applyOutputPreprocessing(
  text: string,
  spreset: SPresetConfig | null | undefined,
): string {
  const op = spreset?.outputPreprocessing;
  if (!text || !op?.enabled) return text;
  let out = text;
  if (op.stripThinkTags) {
    out = out.replace(/<think>[\s\S]*?<\/think>/gi, '');
  }
  for (const rule of op.rules) {
    if (!rule.enabled) continue;
    if (rule.findRegex && rule.replaceString !== undefined) {
      const rx = compilePattern(rule.findRegex);
      if (rx) out = out.replace(rx, rule.replaceString);
    }
    if (rule.stripTags?.length) {
      for (const tag of rule.stripTags) {
        if (!tag) continue;
        const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(`<${escaped}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${escaped}>`, 'gi'), '');
      }
    }
    if (rule.trim) out = out.trim();
  }
  for (const rxRule of op.regexScripts) {
    if (rxRule.disabled || !rxRule.findRegex) continue;
    const rx = compilePattern(rxRule.findRegex);
    if (rx) out = out.replace(rx, rxRule.replaceString);
  }
  if (op.trim) out = out.trim();
  return out;
}

/**
 * Strips leftover `<<<|...|>>>` preset plumbing directive markers so menu/stage markers
 * never leak to the model when a preset's FinalRequestProcessing script is absent or fails.
 */
export function stripDirectiveMarkers(text: string): string {
  if (!text || !text.includes('<<<|')) return text;
  return text.replace(/<<<\|[\s\S]*?\|[\s\S]*?>>>/g, '');
}

const PROTECTED_REQUEST_KEYS = new Set(['model', 'messages', 'stream']);

/**
 * Applies FinalRequestProcessing / custom_exclude_body / custom_include_body
 * while strictly safeguarding `model`, `messages`, `stream`, and connection credentials.
 */
export function applyFinalRequestBodyProcessing(
  body: Record<string, unknown>,
  options?: {
    customExcludeBody?: readonly string[];
    customIncludeBody?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...body };
  if (options?.customIncludeBody) {
    const clean = stripConnectionCredentials(options.customIncludeBody).value;
    for (const [k, v] of Object.entries(clean)) {
      if (!PROTECTED_REQUEST_KEYS.has(k)) {
        next[k] = v;
      }
    }
  }
  if (options?.customExcludeBody?.length) {
    for (const rawKey of options.customExcludeBody) {
      const key = rawKey.trim();
      if (key && !PROTECTED_REQUEST_KEYS.has(key)) {
        delete next[key];
      }
    }
  }
  return next;
}
