/**
 * Universal SillyTavern plugin & JS-Slash-Runner (TavernHelper) script importer.
 * Supports:
 *   - Single or batched `type: "script"` JSON (incl. 3 MB+ Twintails packages, zero truncation)
 *   - `{ scripts: [...] }` wrapper (with nested folders inheriting parent `enabled`)
 *   - SillyTavern extension `manifest.json` (`js`, `display_name`/`name`, `requires`)
 *   - Declarative plugin specs / tool declarations
 *   - Standalone `.js` / `.mjs` scripts
 *   - Remote GitHub repo / blob / raw URL resolution
 *
 * Uses `WorkshopRecords(storage, files)` so 3 MB+ script packages automatically
 * offload to native `FilePort` without ever hitting SQLite cursor limits.
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import type { FilePort, StoragePort } from '@core/ports/index.js';
import { WorkshopRecords } from './workshopRecords.js';
import { stripConnectionCredentials } from './sanitize.js';

export type TavernPluginFormat =
  | 'tavernHelperScript'
  | 'extensionManifest'
  | 'declarativeSpec'
  | 'toolDeclarations'
  | 'rawScript';

export type TavernPluginCompatibilityTier =
  | 'builtinRuntime'
  | 'nativeDeclarative'
  | 'scriptHostCompatible'
  | 'partialWithNetworkProxy'
  | 'manifestPendingScript'
  | 'desktopNodeOnly';

export type TavernBuiltinSuiteId = 'tavern-helper' | 'xiaobaix';

export interface TavernPluginSettingField {
  id: string;
  label: string;
  description?: string;
  type: 'boolean' | 'string' | 'number' | 'select';
  options?: Array<{ label: string; value: string }>;
}

export interface TavernPluginCompanionAssets {
  scriptContent?: string;
  styleContent?: string;
  bundleFiles?: Record<string, string>;
}

export interface TavernScriptButton {
  name: string;
  visible: boolean;
}

export interface InstalledTavernPlugin {
  id: string;
  name: string;
  format: TavernPluginFormat;
  tier: TavernPluginCompatibilityTier;
  /** Pure global scope (Stage 7E Section 1.7): standalone plugins apply globally across all stories. */
  scope: 'global';
  /** Defaults ON upon import (Stage 7E Section 1.5). */
  enabled: boolean;
  /** Raw JavaScript source code (never stripped by JSON credential sanitizer). */
  scriptContent: string;
  /** Optional stylesheet fetched alongside a manifest.json extension. */
  styleContent?: string;
  /** Relative sibling module & asset files bundled with a manifest.json extension. */
  bundleFiles?: Record<string, string>;
  /** Manifest version string when declared. */
  manifestVersion?: string;
  /** Manifest author string when declared. */
  manifestAuthor?: string;
  /** Relative JS entry declared inside manifest.json. */
  manifestEntry?: string;
  /** Relative CSS entry declared inside manifest.json. */
  manifestCss?: string;
  /** Non-sensitive declarative settings fields extracted from manifest.json. */
  settingsSchema?: TavernPluginSettingField[];
  /** Legacy metadata retained for safe deserialization. */
  builtinSuite?: TavernBuiltinSuiteId;
  sourceBytes: number;
  buttonsEnabled: boolean;
  buttons: TavernScriptButton[];
  data: Record<string, unknown>;
  info?: string;
  detectedApis: string[];
  /** Honest diagnostics for desktop Node-only or raw ST Express APIs. */
  unsupportedFeatures: string[];
  sourceUrl?: string;
  rawMeta?: Record<string, unknown>;
  installedAt: number;
  updatedAt: number;
}

const KNOWN_SUPPORTED_APIS = [
  'TavernHelper',
  'SillyTavern',
  'eventOn',
  'eventOnce',
  'eventEmit',
  'eventRemoveListener',
  'eventMakeFirst',
  'tavern_events',
  'getButtonEvent',
  'getScriptButtons',
  'replaceScriptButtons',
  'appendInexistentScriptButtons',
  'getChatMessages',
  'setChatMessages',
  'createChatMessages',
  'deleteChatMessages',
  'getVariables',
  'replaceVariables',
  'insertOrAssignVariables',
  'updateVariablesWith',
  'getPreset',
  'getPresetNames',
  'replacePreset',
  'updatePresetWith',
  'getWorldbook',
  'getWorldbookNames',
  'replaceWorldbook',
  'createWorldbookEntries',
  'getCharData',
  'triggerSlash',
  'generate',
  'generateRaw',
  'stopGenerationById',
  'toastr',
] as const;

const DESKTOP_ONLY_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\brequire\s*\(\s*['"](?:fs|path|child_process|os|net|http|https)['"]\s*\)/, label: 'Node.js 本地模块 (require)' },
  { pattern: /\bprocess\.env\b/, label: 'Node.js 环境变量 (process.env)' },
  { pattern: /\bchild_process\b/, label: '桌面端进程调用 (child_process)' },
  { pattern: /\/api\/plugins\//, label: 'SillyTavern 桌面服务端插件路由 (/api/plugins/)' },
];

const NETWORK_HOOK_PATTERNS = [
  /\bwindow\.fetch\b/,
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /twintailPlugin/,
];

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asBool(value: unknown, fallback: boolean): boolean {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return fallback;
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function detectPluginCapabilities(source: string): {
  detectedApis: string[];
  unsupportedFeatures: string[];
  hasNetworkHook: boolean;
} {
  if (!source) {
    return { detectedApis: [], unsupportedFeatures: [], hasNetworkHook: false };
  }
  const detectedApis = KNOWN_SUPPORTED_APIS.filter((api) => source.includes(api));
  const unsupportedFeatures: string[] = [];
  for (const item of DESKTOP_ONLY_PATTERNS) {
    if (item.pattern.test(source)) {
      unsupportedFeatures.push(item.label);
    }
  }
  const hasNetworkHook = NETWORK_HOOK_PATTERNS.some((rx) => rx.test(source));
  return { detectedApis, unsupportedFeatures, hasNetworkHook };
}

const SENSITIVE_SCHEMA_FLAGS = ['private', 'sensitive', 'hidden', 'writeOnly', 'secret'] as const;
const SENSITIVE_SCHEMA_TYPES = new Set(['password', 'secret', 'hidden', 'credential', 'permission']);

export function detectBuiltinSuite(
  meta: Record<string, unknown> | undefined,
  fallbackName = '',
  sourceUrl?: string,
): TavernBuiltinSuiteId | undefined {
  const candidates = [
    typeof meta?.display_name === 'string' ? meta.display_name : '',
    typeof meta?.name === 'string' ? meta.name : '',
    typeof meta?.id === 'string' ? meta.id : '',
    typeof meta?.homePage === 'string' ? meta.homePage : '',
    typeof meta?.homepage === 'string' ? meta.homepage : '',
    fallbackName,
    sourceUrl ?? '',
  ]
    .join(' ')
    .toLowerCase();

  if (
    candidates.includes('js-slash-runner') ||
    candidates.includes('tavernhelper') ||
    candidates.includes('tavern-helper') ||
    candidates.includes('tavern_helper') ||
    candidates.includes('酒馆助手')
  ) {
    return 'tavern-helper';
  }
  if (
    candidates.includes('littlewhitebox') ||
    candidates.includes('xiaobaix') ||
    candidates.includes('小白x')
  ) {
    return 'xiaobaix';
  }
  return undefined;
}

function normalizeSettingField(
  entry: Record<string, unknown>,
  fallbackKey?: string,
): TavernPluginSettingField | null {
  const rawId =
    (typeof entry.id === 'string' && entry.id.trim()) ||
    (typeof fallbackKey === 'string' && fallbackKey.trim()) ||
    (typeof entry.key === 'string' && entry.key.trim()) ||
    '';
  if (!rawId) return null;
  const rawType = String(entry.type ?? entry.format ?? '').trim().toLowerCase();
  const keyLower = rawId.toLowerCase();
  if (
    SENSITIVE_SCHEMA_FLAGS.some((flag) => entry[flag] === true) ||
    SENSITIVE_SCHEMA_TYPES.has(rawType) ||
    keyLower.includes('apikey') ||
    keyLower.includes('api_key') ||
    keyLower.includes('password') ||
    keyLower.includes('secret') ||
    keyLower.includes('token')
  ) {
    return null;
  }
  const label =
    (typeof entry.label === 'string' && entry.label.trim()) ||
    (typeof entry.title === 'string' && entry.title.trim()) ||
    rawId;
  const description =
    typeof entry.description === 'string' && entry.description.trim()
      ? entry.description.trim()
      : undefined;

  if (Array.isArray(entry.enum) && entry.enum.length > 0) {
    const options = entry.enum
      .map((val) => ({ label: String(val), value: String(val) }))
      .filter((o) => o.value.length > 0);
    if (options.length > 0) {
      return { id: rawId, label, description, type: 'select', options };
    }
  }
  if (Array.isArray(entry.options) && entry.options.length > 0) {
    const options = entry.options
      .map((opt) =>
        isObject(opt) && 'value' in opt
          ? { label: String(opt.label ?? opt.value), value: String(opt.value) }
          : { label: String(opt), value: String(opt) },
      )
      .filter((o) => o.value.length > 0);
    if (options.length > 0) {
      return { id: rawId, label, description, type: 'select', options };
    }
  }
  if (rawType === 'boolean' || rawType === 'bool' || rawType === 'checkbox' || rawType === 'toggle') {
    return { id: rawId, label, description, type: 'boolean' };
  }
  if (rawType === 'number' || rawType === 'integer' || rawType === 'int' || rawType === 'float') {
    return { id: rawId, label, description, type: 'number' };
  }
  return { id: rawId, label, description, type: 'string' };
}

function extractSettingsSchema(obj: Record<string, unknown>): TavernPluginSettingField[] | undefined {
  const schema = isObject(obj.settings_schema)
    ? obj.settings_schema
    : isObject(obj.settingsSchema)
      ? obj.settingsSchema
      : isObject(obj.settings)
        ? obj.settings
        : undefined;
  if (!schema) return undefined;
  const out: TavernPluginSettingField[] = [];
  if (Array.isArray(schema.fields)) {
    for (const row of schema.fields) {
      if (!isObject(row)) continue;
      const field = normalizeSettingField(row);
      if (field) out.push(field);
    }
  } else if (isObject(schema.properties)) {
    for (const key of Object.keys(schema.properties).sort()) {
      const entry = schema.properties[key];
      if (!isObject(entry)) continue;
      const field = normalizeSettingField(entry, key);
      if (field) out.push(field);
    }
  }
  return out.length > 0 ? out : undefined;
}

function classifyTier(
  format: TavernPluginFormat,
  scriptContent: string,
  unsupportedFeatures: string[],
  hasNetworkHook: boolean,
  builtinSuite?: TavernBuiltinSuiteId,
): TavernPluginCompatibilityTier {
  if (builtinSuite) return 'builtinRuntime';
  if (format === 'extensionManifest' && !scriptContent.trim()) {
    return 'manifestPendingScript';
  }
  if (unsupportedFeatures.length > 0 && !scriptContent.includes('TavernHelper')) {
    return 'desktopNodeOnly';
  }
  if (format === 'declarativeSpec' || format === 'toolDeclarations') {
    return scriptContent ? 'scriptHostCompatible' : 'nativeDeclarative';
  }
  if (hasNetworkHook) return 'partialWithNetworkProxy';
  return 'scriptHostCompatible';
}

function extractButtons(rawButton: unknown): {
  buttonsEnabled: boolean;
  buttons: TavernScriptButton[];
} {
  if (!isObject(rawButton)) return { buttonsEnabled: true, buttons: [] };
  const buttonsEnabled = asBool(rawButton.enabled, true);
  const rows = Array.isArray(rawButton.buttons) ? rawButton.buttons : [];
  const buttons: TavernScriptButton[] = [];
  for (const row of rows) {
    if (typeof row === 'string' && row.trim()) {
      buttons.push({ name: row.trim(), visible: true });
    } else if (isObject(row) && typeof row.name === 'string' && row.name.trim()) {
      buttons.push({ name: row.name.trim(), visible: asBool(row.visible, true) });
    }
  }
  return { buttonsEnabled, buttons };
}

function isHelperScriptObject(obj: Record<string, unknown>): boolean {
  if (typeof obj.type === 'string' && obj.type.toLowerCase() === 'script') return true;
  return (
    typeof obj.content === 'string' &&
    ('button' in obj || 'data' in obj || 'export_with' in obj || 'info' in obj || 'id' in obj)
  );
}

function flattenScriptFolder(
  items: unknown[],
  inheritedEnabled = true,
): Array<{ obj: Record<string, unknown>; enabled: boolean }> {
  const out: Array<{ obj: Record<string, unknown>; enabled: boolean }> = [];
  for (const item of items) {
    if (!isObject(item)) continue;
    const active = inheritedEnabled && asBool(item.enabled ?? item.enable, true);
    if (Array.isArray(item.scripts)) {
      out.push(...flattenScriptFolder(item.scripts, active));
    } else if (Array.isArray(item.children)) {
      out.push(...flattenScriptFolder(item.children, active));
    } else {
      out.push({ obj: item, enabled: active });
    }
  }
  return out;
}

function buildFromHelperObject(
  obj: Record<string, unknown>,
  fallbackName: string,
  index: number,
  sourceUrl?: string,
): InstalledTavernPlugin {
  const content = typeof obj.content === 'string' ? obj.content : '';
  const metaCopy: Record<string, unknown> = { ...obj };
  delete metaCopy.content;
  const sanitizedMeta = stripConnectionCredentials(metaCopy).value;

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = rawName || fallbackName || `酒馆脚本 #${index + 1}`;
  const id =
    rawId ||
    `plugin_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 7)}`;
  const { buttonsEnabled, buttons } = extractButtons(obj.button);
  const { detectedApis, unsupportedFeatures, hasNetworkHook } = detectPluginCapabilities(content);
  const now = Date.now();
  return {
    id,
    name,
    format: 'tavernHelperScript',
    tier: classifyTier('tavernHelperScript', content, unsupportedFeatures, hasNetworkHook),
    scope: 'global',
    // Stage 7E Section 1.5: imported plugins default ON unless explicitly disabled in user controls.
    enabled: asBool(obj.enabled ?? obj.enable, true),
    scriptContent: content,
    sourceBytes: utf8ByteLength(content),
    buttonsEnabled,
    buttons,
    data: isObject(sanitizedMeta.data) ? sanitizedMeta.data : {},
    info: typeof obj.info === 'string' ? obj.info : undefined,
    detectedApis,
    unsupportedFeatures,
    sourceUrl,
    rawMeta: sanitizedMeta,
    installedAt: now,
    updatedAt: now,
  };
}

function buildFromManifestOrDeclarative(
  obj: Record<string, unknown>,
  fallbackName: string,
  sourceUrl?: string,
  companionAssets?: TavernPluginCompanionAssets,
): InstalledTavernPlugin {
  const sanitized = stripConnectionCredentials(obj).value;
  const isManifest = typeof sanitized.js === 'string';
  const manifestEntry = isManifest ? String(sanitized.js).trim() : undefined;
  const manifestCss =
    isManifest && typeof sanitized.css === 'string' && sanitized.css.trim()
      ? sanitized.css.trim()
      : undefined;
  const manifestVersion =
    typeof sanitized.version === 'string' && sanitized.version.trim()
      ? sanitized.version.trim()
      : undefined;
  const manifestAuthor =
    typeof sanitized.author === 'string' && sanitized.author.trim()
      ? sanitized.author.trim()
      : undefined;
  const format: TavernPluginFormat = isManifest
    ? 'extensionManifest'
    : 'rules' in sanitized
      ? 'declarativeSpec'
      : 'toolDeclarations';
  const name =
    (typeof sanitized.display_name === 'string' && sanitized.display_name.trim()) ||
    (typeof sanitized.name === 'string' && sanitized.name.trim()) ||
    fallbackName ||
    '未命名扩展';
  const id =
    (typeof sanitized.id === 'string' && sanitized.id.trim()) ||
    `ext_${name.replace(/[^a-zA-Z0-9_\u4e00-\u9fff-]+/g, '_')}_${Date.now()}`;
  const scriptContent =
    companionAssets?.scriptContent !== undefined
      ? companionAssets.scriptContent
      : typeof sanitized.content === 'string'
        ? sanitized.content
        : '';
  const styleContent = companionAssets?.styleContent;
  const bundleFiles = companionAssets?.bundleFiles;
  const settingsSchema = extractSettingsSchema(sanitized);

  const now = Date.now();
  const caps = detectPluginCapabilities(scriptContent);
  const unsupported = [...caps.unsupportedFeatures];
  const bundleExtraBytes = bundleFiles
    ? Object.values(bundleFiles).reduce((sum, v) => sum + utf8ByteLength(v), 0)
    : 0;
  const info =
    typeof sanitized.description === 'string' && sanitized.description.trim()
      ? sanitized.description.trim()
      : isManifest && !scriptContent.trim()
        ? `已解析扩展清单（入口：${manifestEntry || '未声明'}）。点击「拉取完整扩展包」或补传入口 JS 文件，即可在原生扩展宿主中渲染其设置界面。`
        : undefined;
  return {
    id,
    name,
    format,
    tier: classifyTier(format, scriptContent, unsupported, caps.hasNetworkHook),
    scope: 'global',
    enabled: asBool(sanitized.enabled, true),
    scriptContent,
    styleContent,
    bundleFiles,
    manifestVersion,
    manifestAuthor,
    manifestEntry,
    manifestCss,
    settingsSchema,
    sourceBytes:
      utf8ByteLength((scriptContent || JSON.stringify(sanitized)) + (styleContent ?? '')) +
      bundleExtraBytes,
    buttonsEnabled: true,
    buttons: [],
    data: sanitized,
    info,
    detectedApis: caps.detectedApis,
    unsupportedFeatures: unsupported,
    sourceUrl,
    rawMeta: sanitized,
    installedAt: now,
    updatedAt: now,
  };
}

/**
 * Upgrades previously stored plugin records on read so legacy misclassified
 * `extensionManifest` entries (including `desktopNodeOnly` or placeholder
 * `builtinRuntime` records with empty `scriptContent`) cleanly become
 * `manifestPendingScript` and can fetch their full native UI bundle in 1 click.
 */
export function normalizeInstalledPlugin(plugin: InstalledTavernPlugin): InstalledTavernPlugin {
  if (plugin.format !== 'extensionManifest') return plugin;
  const meta = isObject(plugin.rawMeta) ? plugin.rawMeta : plugin.data;
  const manifestEntry =
    plugin.manifestEntry ??
    (typeof meta?.js === 'string' && meta.js.trim() ? meta.js.trim() : undefined);
  const manifestCss =
    plugin.manifestCss ??
    (typeof meta?.css === 'string' && meta.css.trim() ? meta.css.trim() : undefined);
  const manifestVersion =
    plugin.manifestVersion ??
    (typeof meta?.version === 'string' && meta.version.trim() ? meta.version.trim() : undefined);
  const manifestAuthor =
    plugin.manifestAuthor ??
    (typeof meta?.author === 'string' && meta.author.trim() ? meta.author.trim() : undefined);
  const settingsSchema =
    plugin.settingsSchema ?? (isObject(meta) ? extractSettingsSchema(meta) : undefined);

  if (
    !plugin.scriptContent.trim() &&
    (plugin.tier === 'desktopNodeOnly' || plugin.tier === 'builtinRuntime')
  ) {
    const cleanedDiag = plugin.unsupportedFeatures.filter(
      (msg) => !msg.startsWith('外部脚本入口') && !msg.startsWith('外部脚本入口:'),
    );
    return {
      ...plugin,
      tier: 'manifestPendingScript',
      builtinSuite: undefined,
      manifestEntry,
      manifestCss,
      manifestVersion,
      manifestAuthor,
      settingsSchema,
      detectedApis: [],
      unsupportedFeatures: cleanedDiag,
      info: `已解析扩展清单（入口：${manifestEntry || '未声明'}）。点击「拉取完整扩展包」或补传入口 JS 文件，即可在原生扩展宿主中渲染其设置界面。`,
    };
  }

  return plugin;
}

/**
 * Imports any local SillyTavern plugin/script file (`.json`, `.js`, `.mjs`) with zero
 * artificial size caps and without corrupting JavaScript `content`.
 */
export function importTavernPluginText(
  rawText: string,
  fileName: string,
  sourceUrl?: string,
  companionAssets?: TavernPluginCompanionAssets,
): InstalledTavernPlugin[] {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const lower = fileName.trim().toLowerCase();
  const baseName = fileName.replace(/\.(json|js|mjs)$/i, '').trim() || '酒馆脚本';
  const trimmed = cleaned.trim();

  if (!trimmed) {
    throw new Error('插件文件内容为空。');
  }

  if (lower.endsWith('.js') || lower.endsWith('.mjs') || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    const caps = detectPluginCapabilities(cleaned);
    const now = Date.now();
    return [
      {
        id: `script_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: baseName,
        format: 'rawScript',
        tier: classifyTier('rawScript', cleaned, caps.unsupportedFeatures, caps.hasNetworkHook),
        scope: 'global',
        enabled: true,
        scriptContent: cleaned,
        sourceBytes: utf8ByteLength(cleaned),
        buttonsEnabled: true,
        buttons: [],
        data: {},
        detectedApis: caps.detectedApis,
        unsupportedFeatures: caps.unsupportedFeatures,
        sourceUrl,
        installedAt: now,
        updatedAt: now,
      },
    ];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('JSON 解析失败，请确认文件编码为 UTF-8 且格式完整。');
  }

  if (Array.isArray(parsed)) {
    const flattened = flattenScriptFolder(parsed);
    if (!flattened.length) throw new Error('脚本数组为空。');
    return flattened.map(({ obj, enabled }, idx) => {
      const plugin = buildFromHelperObject(obj, `${baseName} #${idx + 1}`, idx, sourceUrl);
      return { ...plugin, enabled };
    });
  }

  if (!isObject(parsed)) {
    throw new Error('插件 JSON 顶层必须是对象或脚本数组。');
  }

  if (isHelperScriptObject(parsed)) {
    return [buildFromHelperObject(parsed, baseName, 0, sourceUrl)];
  }

  if (Array.isArray(parsed.scripts) && parsed.scripts.length > 0) {
    const flattened = flattenScriptFolder(parsed.scripts);
    return flattened.map(({ obj, enabled }, idx) => {
      const plugin = buildFromHelperObject(obj, `${baseName} #${idx + 1}`, idx, sourceUrl);
      return { ...plugin, enabled };
    });
  }

  if ('prompts' in parsed && 'prompt_order' in parsed) {
    throw new Error('该文件是酒馆对话预设（Preset），请前往「调律与规则 → 预设」导入。');
  }

  if (
    typeof parsed.js === 'string' ||
    'rules' in parsed ||
    'tools' in parsed
  ) {
    return [buildFromManifestOrDeclarative(parsed, baseName, sourceUrl, companionAssets)];
  }

  throw new Error('未能识别为酒馆助手脚本包 (type="script")、扩展 manifest.json 或 .js 脚本。');
}

export interface ResolvedRemotePluginTarget {
  kind: 'github-repo' | 'direct-file';
  fetchUrl: string;
  fileName: string;
}

export function resolveRemotePluginCandidates(inputUrl: string): ResolvedRemotePluginTarget[] {
  const trimmed = inputUrl.trim();
  if (!trimmed) throw new Error('请输入 GitHub 仓库地址或插件直链。');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('地址格式无效，请以 https:// 或 http:// 开头。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('仅支持 https:// 或 http:// 地址。');
  }

  const hostLower = url.hostname.toLowerCase();
  if (hostLower === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const owner = parts[0];
      const cleanRepo = parts[1].replace(/\.git$/i, '');
      // GitHub blob URL -> raw.githubusercontent.com
      if (parts.length >= 5 && parts[2] === 'blob') {
        const rest = parts.slice(3).join('/');
        const fileName = parts[parts.length - 1] || `${cleanRepo}.json`;
        return [
          {
            kind: 'direct-file',
            fetchUrl: `https://raw.githubusercontent.com/${owner}/${cleanRepo}/${rest}`,
            fileName,
          },
        ];
      }
      // GitHub tree URL -> raw .../branch[/subpath]/manifest.json
      if (parts.length >= 4 && parts[2] === 'tree') {
        const rest = parts.slice(3).join('/');
        return [
          {
            kind: 'github-repo',
            fetchUrl: `https://raw.githubusercontent.com/${owner}/${cleanRepo}/${rest}/manifest.json`,
            fileName: `${cleanRepo}-manifest.json`,
          },
        ];
      }
      // GitHub repo root -> try main, then master
      if (parts.length === 2) {
        return ['main', 'master'].map((branch) => ({
          kind: 'github-repo',
          fetchUrl: `https://raw.githubusercontent.com/${owner}/${cleanRepo}/${branch}/manifest.json`,
          fileName: `${cleanRepo}-manifest.json`,
        }));
      }
    }
  }

  const fileName = url.pathname.split('/').pop() || 'remote-plugin.json';
  return [
    {
      kind: 'direct-file',
      fetchUrl: url.toString(),
      fileName,
    },
  ];
}

export function resolveRemotePluginUrl(inputUrl: string): ResolvedRemotePluginTarget {
  return resolveRemotePluginCandidates(inputUrl)[0];
}

/**
 * Safely resolves a relative JS/CSS entry path declared inside `manifest.json`
 * against the fetched manifest URL (http/https only, blocks path traversal above root).
 */
export function resolveRelativeAssetUrl(
  manifestUrl: string,
  relativePath: string,
): string | null {
  const rel = relativePath.trim();
  if (!rel || rel.includes('\\') || rel.includes('\0')) return null;
  let base: URL;
  try {
    base = new URL(manifestUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
  let resolved: URL;
  try {
    resolved = new URL(rel, base);
  } catch {
    return null;
  }
  if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
  // Block escaping to a different host via protocol-relative URLs when authored as relative path
  if (rel.startsWith('//')) return null;
  if (!rel.startsWith('http://') && !rel.startsWith('https://') && resolved.origin !== base.origin) {
    return null;
  }
  const decodedSegments = resolved.pathname
    .split('/')
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });
  if (decodedSegments.some((seg) => seg === '..')) return null;
  return resolved.toString();
}

export function formatPluginBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function pluginTierLabel(tier: TavernPluginCompatibilityTier): string {
  switch (tier) {
    case 'builtinRuntime':
      return '内置运行时';
    case 'nativeDeclarative':
      return '原生规则';
    case 'scriptHostCompatible':
      return '原生扩展 / 脚本';
    case 'partialWithNetworkProxy':
      return '含网络代理接口';
    case 'manifestPendingScript':
      return '待拉取扩展包';
    case 'desktopNodeOnly':
      return '仅桌面端 Node';
  }
}

const PLUGINS_COL = 'tavern_plugins';

export class TavernPluginStore {
  private readonly library: WorkshopRecords;

  constructor(storage: StoragePort, files?: FilePort) {
    this.library = new WorkshopRecords(storage, files);
  }

  async listPlugins(): Promise<InstalledTavernPlugin[]> {
    const list = await this.library.list<InstalledTavernPlugin>(PLUGINS_COL);
    return list.map(normalizeInstalledPlugin).sort((a, b) => a.installedAt - b.installedAt);
  }

  async savePlugin(plugin: InstalledTavernPlugin): Promise<InstalledTavernPlugin> {
    const updated = { ...plugin, updatedAt: Date.now() };
    await this.library.save(PLUGINS_COL, updated);
    return updated;
  }

  async deletePlugin(id: string): Promise<void> {
    await this.library.remove(PLUGINS_COL, id);
  }

  missing(): ReadonlyMap<string, string> {
    return this.library.missing(PLUGINS_COL);
  }
}
