/**
 * Bidirectional sync helpers between SillyTavern `extension_settings.tavern_helper`
 * (used by JS-Slash-Runner / TavernHelper) and Unbound's native stores:
 *   - `XiaobaiRuntimePrefs` (render enabled, depth, ignore hidden, code collapse, streaming, global script toggle)
 *   - `InstalledTavernPlugin[]` (global standalone script entries synced by ID)
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import {
  detectPluginCapabilities,
  utf8ByteLength,
  type InstalledTavernPlugin,
  type TavernScriptButton,
} from './pluginImporter.js';
import type { TavernPreset } from './preset.js';
import type { CodeBlockCollapseMode, XiaobaiRuntimePrefs } from './scheduledTasks.js';

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asBool(value: unknown, fallback: boolean): boolean {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return fallback;
}

function toThScriptEntry(plugin: InstalledTavernPlugin): Record<string, unknown> {
  return {
    id: plugin.id,
    type: 'script',
    name: plugin.name,
    enabled: plugin.enabled,
    content: plugin.scriptContent,
    info: plugin.info ?? '',
    button: {
      enabled: plugin.buttonsEnabled,
      buttons: plugin.buttons.map((b) => ({ name: b.name, visible: b.visible })),
    },
    data: plugin.data ?? {},
  };
}

function fromThScriptEntry(
  row: Record<string, unknown>,
  existing?: InstalledTavernPlugin,
): InstalledTavernPlugin | null {
  const rawId = typeof row.id === 'string' ? row.id.trim() : '';
  const rawName = typeof row.name === 'string' ? row.name.trim() : '';
  const id = rawId || existing?.id || '';
  if (!id) return null;
  const content = typeof row.content === 'string' ? row.content : existing?.scriptContent ?? '';
  const name = rawName || existing?.name || id;
  const enabled = asBool(row.enabled, existing?.enabled ?? true);
  const rawBtn = isObject(row.button) ? row.button : undefined;
  const buttonsEnabled = rawBtn ? asBool(rawBtn.enabled, true) : (existing?.buttonsEnabled ?? true);
  const buttons: TavernScriptButton[] = rawBtn && Array.isArray(rawBtn.buttons)
    ? rawBtn.buttons
        .map((b) => {
          if (typeof b === 'string' && b.trim()) return { name: b.trim(), visible: true };
          if (isObject(b) && typeof b.name === 'string' && b.name.trim()) {
            return { name: b.name.trim(), visible: asBool(b.visible, true) };
          }
          return null;
        })
        .filter((b): b is TavernScriptButton => Boolean(b))
    : (existing?.buttons ?? []);

  const caps = detectPluginCapabilities(content);
  const tier =
    caps.unsupportedFeatures.length > 0 && !content.includes('TavernHelper')
      ? 'desktopNodeOnly'
      : caps.hasNetworkHook
        ? 'partialWithNetworkProxy'
        : 'scriptHostCompatible';
  const now = Date.now();
  return {
    id,
    name,
    format: existing?.format ?? 'tavernHelperScript',
    tier,
    scope: 'global',
    enabled,
    scriptContent: content,
    sourceBytes: utf8ByteLength(content),
    buttonsEnabled,
    buttons,
    data: isObject(row.data) ? row.data : (existing?.data ?? {}),
    info: typeof row.info === 'string' ? row.info : existing?.info,
    detectedApis: caps.detectedApis,
    unsupportedFeatures: caps.unsupportedFeatures,
    sourceUrl: existing?.sourceUrl,
    rawMeta: existing?.rawMeta,
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
  };
}

function isStandaloneScriptPlugin(p: InstalledTavernPlugin): boolean {
  return p.format === 'tavernHelperScript' || p.format === 'rawScript';
}

/**
 * Seeds `extension_settings.tavern_helper` from Unbound's persisted runtime prefs,
 * global standalone script plugins, and active global preset name before booting the
 * Extension Host iframe. Preserves any unknown fields already stored by JS-Slash-Runner.
 */
export function seedTavernHelperExtensionSettings(
  extSettings: Record<string, unknown>,
  prefs: XiaobaiRuntimePrefs,
  plugins: readonly InstalledTavernPlugin[],
  activeGlobalPreset?: TavernPreset | null,
): Record<string, unknown> {
  const existingTh = isObject(extSettings.tavern_helper) ? extSettings.tavern_helper : {};
  const existingRender = isObject(existingTh.render) ? existingTh.render : {};
  const existingScript = isObject(existingTh.script) ? existingTh.script : {};
  const existingEnabled = isObject(existingScript.enabled) ? existingScript.enabled : {};

  const existingPresetsList = Array.isArray(existingEnabled.presets)
    ? existingEnabled.presets.filter((x): x is string => typeof x === 'string')
    : [];
  const nextPresetsList = new Set(existingPresetsList);
  if (activeGlobalPreset?.name) {
    nextPresetsList.add(activeGlobalPreset.name);
  }

  // Merge Unbound's standalone global script plugins by ID (authoritative source of truth)
  const standalonePlugins = plugins.filter(isStandaloneScriptPlugin);
  const existingScripts = Array.isArray(existingScript.scripts)
    ? existingScript.scripts.filter(isObject)
    : [];
  const mergedScripts: Record<string, unknown>[] = standalonePlugins.map(toThScriptEntry);
  const knownIds = new Set(standalonePlugins.map((p) => p.id));
  for (const row of existingScripts) {
    const rid = typeof row.id === 'string' ? row.id.trim() : '';
    if (rid && !knownIds.has(rid) && row.type === 'folder') {
      mergedScripts.push(row);
    }
  }

  return {
    ...extSettings,
    tavern_helper: {
      ...existingTh,
      render: {
        ...existingRender,
        enabled: prefs.inlineHtmlRenderEnabled,
        depth: prefs.renderDepth,
        depth_ignore_hidden: prefs.ignoreHiddenFloors,
        collapse_code_block: prefs.codeBlockCollapseMode,
        allow_streaming: prefs.allowStreamingHtmlRender,
      },
      script: {
        ...existingScript,
        enabled: {
          ...existingEnabled,
          global: prefs.tavernHelperEnabled,
          presets: Array.from(nextPresetsList),
        },
        scripts: mergedScripts,
      },
    },
  };
}

export interface TavernHelperSyncDelta {
  prefsPatch: Partial<XiaobaiRuntimePrefs>;
  pluginsToUpsert: InstalledTavernPlugin[];
  pluginIdsToDelete: string[];
}

function flattenThScripts(rawList: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const item of rawList) {
    if (!isObject(item)) continue;
    if (item.type === 'folder' && Array.isArray(item.value)) {
      out.push(...flattenThScripts(item.value));
    } else if (Array.isArray(item.scripts)) {
      out.push(...flattenThScripts(item.scripts));
    } else {
      out.push(item);
    }
  }
  return out;
}

/**
 * Extracts real changes from an updated `extension_settings` object emitted by
 * `saveSettingsDebounced()` so render toggles and global script edits take effect
 * immediately inside Unbound's Theater and persist in Unbound's native stores.
 */
export function extractTavernHelperSyncDelta(
  nextExtSettings: Record<string, unknown>,
  prevPrefs: XiaobaiRuntimePrefs,
  prevPlugins: readonly InstalledTavernPlugin[],
): TavernHelperSyncDelta {
  const prefsPatch: Partial<XiaobaiRuntimePrefs> = {};
  const pluginsToUpsert: InstalledTavernPlugin[] = [];
  const pluginIdsToDelete: string[] = [];

  const th = isObject(nextExtSettings.tavern_helper) ? nextExtSettings.tavern_helper : null;
  if (!th) {
    return { prefsPatch, pluginsToUpsert, pluginIdsToDelete };
  }

  if (isObject(th.render)) {
    const r = th.render;
    if (typeof r.enabled === 'boolean' && r.enabled !== prevPrefs.inlineHtmlRenderEnabled) {
      prefsPatch.inlineHtmlRenderEnabled = r.enabled;
    }
    if (typeof r.depth === 'number' && Number.isFinite(r.depth)) {
      const normalized = Math.max(0, Math.floor(r.depth));
      if (normalized !== prevPrefs.renderDepth) {
        prefsPatch.renderDepth = normalized;
      }
    }
    if (
      typeof r.depth_ignore_hidden === 'boolean' &&
      r.depth_ignore_hidden !== prevPrefs.ignoreHiddenFloors
    ) {
      prefsPatch.ignoreHiddenFloors = r.depth_ignore_hidden;
    }
    if (
      r.collapse_code_block === 'all' ||
      r.collapse_code_block === 'frontend_only' ||
      r.collapse_code_block === 'none'
    ) {
      const mode: CodeBlockCollapseMode = r.collapse_code_block;
      if (mode !== prevPrefs.codeBlockCollapseMode) {
        prefsPatch.codeBlockCollapseMode = mode;
      }
    }
    if (
      typeof r.allow_streaming === 'boolean' &&
      r.allow_streaming !== prevPrefs.allowStreamingHtmlRender
    ) {
      prefsPatch.allowStreamingHtmlRender = r.allow_streaming;
    }
  }

  if (isObject(th.script)) {
    if (isObject(th.script.enabled) && typeof th.script.enabled.global === 'boolean') {
      if (th.script.enabled.global !== prevPrefs.tavernHelperEnabled) {
        prefsPatch.tavernHelperEnabled = th.script.enabled.global;
      }
    }

    if (Array.isArray(th.script.scripts)) {
      const prevStandalone = prevPlugins.filter(isStandaloneScriptPlugin);
      const prevById = new Map(prevStandalone.map((p) => [p.id, p]));
      const nextRows = flattenThScripts(th.script.scripts);
      const seenIds = new Set<string>();

      for (const row of nextRows) {
        const rid = typeof row.id === 'string' ? row.id.trim() : '';
        if (!rid) continue;
        seenIds.add(rid);
        const existing = prevById.get(rid);
        const converted = fromThScriptEntry(row, existing);
        if (!converted) continue;
        if (!existing) {
          pluginsToUpsert.push(converted);
          continue;
        }
        const changed =
          converted.name !== existing.name ||
          converted.enabled !== existing.enabled ||
          converted.scriptContent !== existing.scriptContent ||
          converted.buttonsEnabled !== existing.buttonsEnabled ||
          JSON.stringify(converted.buttons) !== JSON.stringify(existing.buttons) ||
          JSON.stringify(converted.data) !== JSON.stringify(existing.data);
        if (changed) {
          pluginsToUpsert.push(converted);
        }
      }

      for (const prev of prevStandalone) {
        if (!seenIds.has(prev.id)) {
          pluginIdsToDelete.push(prev.id);
        }
      }
    }
  }

  return { prefsPatch, pluginsToUpsert, pluginIdsToDelete };
}
