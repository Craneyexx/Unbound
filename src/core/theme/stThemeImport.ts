/**
 * SillyTavern Theme JSON & Unbound Theme Pack Importer / Exporter.
 *
 * Permissively maps standard SillyTavern UI theme keys (`main_text_color`, `quote_text_color`,
 * `blur_tint_color`, `chat_tint_color`, `smart_theme_color`, `custom_css`, etc.) and Unbound
 * theme export files onto `ThemeOverrides` without rejecting unknown fields.
 */

import { BUILTIN_THEMES, type BuiltinThemeId, type ThemeOverrides, type ThemeTokens } from './tokens.js';
import { stripConnectionCredentials } from '../tavern/sanitize.js';

export interface ParsedThemeImport {
  name: string;
  source: 'sillytavern-theme' | 'unbound-theme';
  presetId?: BuiltinThemeId;
  overrides: ThemeOverrides;
  appliedKeys: string[];
  /** Unrecognized values travel with the file. They never become active CSS tokens. */
  raw: Record<string, unknown>;
}

const VALID_CSS_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.\s,%/-]+\)|hsla?\(\s*[\d.\s,%/-]+\))$/;

function pickColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_CSS_COLOR_RE.test(trimmed)) return undefined;
  return trimmed;
}

/** A theme is imported as local data. Retain external references for round trips,
 * but do not activate a stylesheet which would make its own network requests. */
export function themeLoadsResources(css: string): boolean {
  const normalized = css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\(?:\r\n|[\n\r\f])/g, '')
    .replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex, char) =>
      hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char,
    );
  return /@import\b|image-set\s*\(|\burl\s*\((?!\s*['"]?(?:data:|#))/i.test(normalized);
}

/**
 * Estimates perceived luminance (0..1) of hex/rgb colors to choose matching day/night base preset.
 */
function estimateLuminance(color: string): number | null {
  const hex = /^#([0-9a-fA-F]{6})$/.exec(color);
  if (hex) {
    const r = parseInt(hex[1].slice(0, 2), 16) / 255;
    const g = parseInt(hex[1].slice(2, 4), 16) / 255;
    const b = parseInt(hex[1].slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color);
  if (rgb) {
    const r = Number(rgb[1]) / 255;
    const g = Number(rgb[2]) / 255;
    const b = Number(rgb[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return null;
}

/**
 * Parses either a SillyTavern `.json` theme file or an `unbound.theme.v1` JSON pack.
 */
export function parseThemeImportJson(rawJson: string, fallbackName = '自定义主题'): ParsedThemeImport {
  const cleaned = rawJson.charCodeAt(0) === 0xfeff ? rawJson.slice(1) : rawJson;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('主题文件不是有效的 JSON 格式。');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('主题文件必须是 JSON 对象。');
  }

  const obj = stripConnectionCredentials(parsed as Record<string, unknown>).value;
  const appliedKeys: string[] = [];

  // Native Unbound theme format
  if (obj.format === 'unbound.theme.v1') {
    const rawOv =
      obj.overrides && typeof obj.overrides === 'object'
        ? (obj.overrides as Record<string, unknown>)
        : {};
    const overrides: ThemeOverrides = {};
    for (const [key, sample] of Object.entries(BUILTIN_THEMES.paper)) {
      if (['name', 'id', 'subtitle'].includes(key)) continue;
      const value = rawOv[key];
      if (typeof value !== typeof sample) continue;
      if (key === 'colorScheme' && value !== 'light' && value !== 'dark') continue;
      if (typeof value === 'string' && key !== 'customCss' && !value.trim()) continue;
      if (typeof value === 'number' && (!Number.isFinite(value) || value < 0)) continue;
      Object.assign(overrides, { [key]: value });
      appliedKeys.push(key);
    }

    const presetId: BuiltinThemeId | undefined =
      obj.presetId === 'paper' || obj.presetId === 'ink-night' || obj.presetId === 'clear'
        ? obj.presetId : undefined;
    return {
      name: (typeof obj.name === 'string' && obj.name.trim()) || fallbackName,
      source: 'unbound-theme',
      raw: obj,
      presetId,
      overrides,
      appliedKeys,
    };
  }

  // SillyTavern Theme JSON mapping
  const overrides: ThemeOverrides = {};
  const mainText = pickColor(obj.main_text_color);
  const italicsText = pickColor(obj.italics_text_color);
  const quoteText = pickColor(obj.quote_text_color);
  const blurTint = pickColor(obj.blur_tint_color);
  const chatTint = pickColor(obj.chat_tint_color);
  const botBubble = pickColor(obj.bot_mes_blur_tint_color);
  const borderCol = pickColor(obj.border_color ?? obj.shadow_color);

  if (mainText) {
    overrides.textPrimary = mainText;
    appliedKeys.push('main_text_color');
  }
  if (italicsText) {
    overrides.textSecondary = italicsText;
    appliedKeys.push('italics_text_color');
  }
  if (quoteText) {
    overrides.accentPrimary = quoteText;
    appliedKeys.push('quote_text_color');
  }
  if (chatTint) {
    overrides.bgCanvas = chatTint;
    appliedKeys.push('chat_tint_color');
  }
  if (botBubble || blurTint) {
    overrides.bgSurface = botBubble ?? blurTint;
    overrides.bgElevated = blurTint ?? botBubble;
    appliedKeys.push(botBubble ? 'bot_mes_blur_tint_color' : 'blur_tint_color');
  }
  if (borderCol) {
    overrides.borderSubtle = borderCol;
    appliedKeys.push('border_color');
  }
  if (typeof obj.custom_css === 'string' && obj.custom_css.trim()) {
    overrides.customCss = obj.custom_css;
    appliedKeys.push('custom_css');
  }

  // Infer day/night base preset from canvas or text luminance
  let inferredPreset: BuiltinThemeId | undefined;
  const bgLum = overrides.bgCanvas ? estimateLuminance(overrides.bgCanvas) : null;
  if (bgLum !== null) {
    inferredPreset = bgLum < 0.42 ? 'ink-night' : 'paper';
  } else if (overrides.textPrimary) {
    const txtLum = estimateLuminance(overrides.textPrimary);
    if (txtLum !== null) inferredPreset = txtLum > 0.6 ? 'ink-night' : 'paper';
  }

  return {
    name: (typeof obj.name === 'string' && obj.name.trim()) || fallbackName,
    source: 'sillytavern-theme',
    raw: obj,
    presetId: inferredPreset,
    overrides,
    appliedKeys,
  };
}

export function exportUnboundThemeJson(
  name: string,
  presetId: BuiltinThemeId,
  tokens: ThemeTokens,
  raw?: Record<string, unknown>,
): string {
  const source = stripConnectionCredentials(raw ?? {}).value;
  const overrides = Object.fromEntries(
    Object.entries(tokens).filter(([key]) => !['name', 'id', 'subtitle'].includes(key)),
  );
  const prior = source.overrides;
  return JSON.stringify(
    {
      ...source,
      ...('custom_css' in source ? { custom_css: tokens.customCss } : {}),
      format: 'unbound.theme.v1',
      name,
      presetId,
      overrides: {
        ...(typeof prior === 'object' && prior && !Array.isArray(prior) ? prior : {}),
        ...overrides,
      },
    },
    null,
    2,
  );
}

/** Native SillyTavern field names keep the theme usable outside this app. */
export function exportTavernThemeJson(tokens: ThemeTokens, raw?: Record<string, unknown>): string {
  const source = stripConnectionCredentials(raw ?? {}).value;
  if (source.format === 'unbound.theme.v1') {
    delete source.format;
    delete source.presetId;
    delete source.overrides;
  }
  return JSON.stringify({
    ...source,
    name: source.name || tokens.name,
    main_text_color: tokens.textPrimary,
    italics_text_color: tokens.textSecondary,
    quote_text_color: tokens.accentPrimary,
    chat_tint_color: tokens.bgCanvas,
    bot_mes_blur_tint_color: tokens.bgSurface,
    blur_tint_color: tokens.bgElevated,
    border_color: tokens.borderSubtle,
    custom_css: tokens.customCss,
  }, null, 2);
}
