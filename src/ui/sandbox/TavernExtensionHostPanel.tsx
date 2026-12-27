/**
 * TavernExtensionHostPanel (Stage 7E+) — Seamless SillyTavern Browser Extension Host.
 *
 * Mounts enabled `extensionManifest` plugins (with fetched `scriptContent` + `styleContent`
 * + sibling `bundleFiles`) inside an auto-height, borderless `<iframe sandbox="allow-scripts">`
 * providing `#extensions_settings`, `#extensions_settings2`, `#extensionsMenu`, offline
 * jQuery 3.7.1 + Lodash 4.18.1, literal resolved `--SmartTheme*` tokens, open external
 * network proxying (`proxyFetch` via Unbound `StreamHttpPort`), and full bidirectional sync
 * with Unbound's render settings, global scripts, active preset, worldbooks, and variables.
 *
 * Security model:
 *   - SillyTavern-compatible same-process iframe (`sandbox="allow-scripts allow-same-origin"`).
 *   - Plaintext API Keys NEVER enter WebView/browser JS — Keychain/KeyStore & dev proxy inject
 *     secrets natively with strict origin binding.
 */

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FONTAWESOME_CSS_INLINE,
  JQUERY_RAW,
  LODASH_RAW,
} from './offlineVendorAssets.js';
import { useTheme } from '@app/ThemeProvider.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { InstalledTavernPlugin } from '@core/tavern/pluginImporter.js';
import { currentPresetFields, type TavernPreset } from '@core/tavern/preset.js';
import type { XiaobaiRuntimePrefs } from '@core/tavern/scheduledTasks.js';
import {
  buildStExtensionHostBaseCss,
  buildStExtensionHostBootstrapScript,
  ST_EXTENSION_HOST_DOM_HTML,
  tokensToSmartThemeCssVars,
} from '@core/tavern/stExtensionHostRuntime.js';
import { rewriteExtensionModuleSource } from '@core/tavern/stHostModuleRewriter.js';
import {
  extractTavernHelperSyncDelta,
  seedTavernHelperExtensionSettings,
} from '@core/tavern/tavernHelperSync.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';

export interface TavernExtensionHostPanelProps {
  plugins: InstalledTavernPlugin[];
  extensionSettings: Record<string, unknown>;
  virtualStorage: Record<string, string>;
  xiaobaiPrefs: XiaobaiRuntimePrefs;
  activeGlobalPreset?: TavernPreset | null;
  allPresets?: TavernPreset[];
  activeCard?: TavernCharacterCard | null;
  worldBooks?: TavernWorldBook[];
  http?: StreamHttpPort;
  charName: string;
  userName: string;
  presetName: string;
  worldBookNames: string[];
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
  chatMessages: Array<{
    name: string;
    is_user: boolean;
    is_system?: boolean;
    mes: string;
    send_date?: number;
  }>;
  allowExternalCdn?: boolean;
  onCollapse?: () => void;
  onSaveExtensionSettings: (next: Record<string, unknown>) => Promise<void> | void;
  onSaveVirtualStorage: (next: Record<string, string>) => Promise<void> | void;
  onUpdateXiaobaiPrefs?: (patch: Partial<XiaobaiRuntimePrefs>) => Promise<void>;
  onSavePlugin?: (plugin: InstalledTavernPlugin) => Promise<void>;
  onDeletePlugin?: (id: string) => Promise<void>;
  onSavePreset?: (name: string, data: Record<string, unknown>) => Promise<void>;
  onSaveWorldBook?: (name: string, data: Record<string, unknown>) => Promise<void>;
  onSetVariable?: (key: string, value: string, scope: 'chat' | 'global') => Promise<void>;
  onTriggerSlash?: (command: string) => Promise<string>;
  onToast?: (level: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onLog?: (entry: { source: string; level: 'info' | 'warn' | 'error'; message: string }) => void;
}

const HOST_CSP_OPEN =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: https: data:; style-src 'unsafe-inline' https: data: blob:; img-src https: http: data: blob:; font-src https: data: blob:; media-src https: data: blob:; connect-src https: http: data: blob:; form-action 'none'; base-uri 'none';";
const HOST_CSP_LOCAL =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';";

const SIBLING_TOKEN_PREFIX = '__UB_BLOB_SPEC__';
const SIBLING_TOKEN_SUFFIX = '__END__';

function escapeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function normalizeRelativeSpec(spec: string): string {
  return spec.trim().split(/[?#]/, 1)[0];
}

function worldBookToStFormat(wb: TavernWorldBook): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  wb.entries.forEach((e, idx) => {
    const uid = String(e.uid ?? idx);
    entries[uid] = {
      uid: e.uid ?? idx,
      key: e.keys,
      keysecondary: e.secondaryKeys,
      comment: e.comment ?? '',
      content: e.content,
      constant: e.constant,
      selective: e.selective,
      order: e.order,
      position: e.position,
      depth: e.depth,
      disable: !e.enabled,
    };
  });
  return { entries };
}

export const TavernExtensionHostPanel: React.FC<TavernExtensionHostPanelProps> = ({
  plugins,
  extensionSettings,
  virtualStorage,
  xiaobaiPrefs,
  activeGlobalPreset,
  allPresets = [],
  activeCard,
  worldBooks = [],
  http,
  charName,
  userName,
  presetName,
  worldBookNames,
  localVars,
  globalVars,
  chatMessages,
  allowExternalCdn = true,
  onCollapse,
  onSaveExtensionSettings,
  onSaveVirtualStorage,
  onUpdateXiaobaiPrefs,
  onSavePlugin,
  onDeletePlugin,
  onSavePreset,
  onSaveWorldBook,
  onSetVariable,
  onTriggerSlash,
  onToast,
  onLog,
}) => {
  const hostId = useId();
  const { tokens } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const channelRef = useRef<MessagePort | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [autoHeight, setAutoHeight] = useState(320);
  const [bootErrors, setBootErrors] = useState<string[]>([]);
  const frameWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrap = frameWrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    let lastW = Math.round(wrap.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const nw = Math.round(entries[0]?.contentRect?.width ?? wrap.getBoundingClientRect().width);
      if (Math.abs(nw - lastW) >= 1) {
        lastW = nw;
        channelRef.current?.postMessage({ type: 'unbound:remeasure' });
      }
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  const latestRef = useRef({
    plugins,
    xiaobaiPrefs,
    worldBooks,
    http,
    onSaveExtensionSettings,
    onSaveVirtualStorage,
    onUpdateXiaobaiPrefs,
    onSavePlugin,
    onDeletePlugin,
    onSavePreset,
    onSaveWorldBook,
    onSetVariable,
    onTriggerSlash,
    onToast,
    onLog,
  });
  latestRef.current = {
    plugins,
    xiaobaiPrefs,
    worldBooks,
    http,
    onSaveExtensionSettings,
    onSaveVirtualStorage,
    onUpdateXiaobaiPrefs,
    onSavePlugin,
    onDeletePlugin,
    onSavePreset,
    onSaveWorldBook,
    onSetVariable,
    onTriggerSlash,
    onToast,
    onLog,
  };

  const latestThemeRef = useRef(tokens);
  const latestVarsRef = useRef(localVars);
  latestVarsRef.current = localVars;

  const activeExtensions = useMemo(
    () =>
      plugins.filter(
        (p) => p.enabled && p.format === 'extensionManifest' && p.scriptContent.trim().length > 0,
      ),
    [plugins],
  );

  // Snapshot initial state so typing/toggling inside the extension UI never reloads the iframe
  const initialSnapshotRef = useRef({
    seededExtensionSettings: seedTavernHelperExtensionSettings(
      extensionSettings,
      xiaobaiPrefs,
      plugins,
      activeGlobalPreset,
    ),
    virtualStorage,
    charName,
    userName,
    presetName,
    activePresetRaw: activeGlobalPreset ? currentPresetFields(activeGlobalPreset) : undefined,
    activeCardData: activeCard?.raw,
    worldBookNames,
    localVars,
    globalVars,
    chatMessages,
    tokens,
  });

  const hostKey = useMemo(
    () =>
      `${allowExternalCdn ? 'cdn' : 'local'}|${activeGlobalPreset?.id ?? ''}|${activeCard?.id ?? ''}|` +
      activeExtensions
        .map(
          (p) =>
            `${p.id}:${p.scriptContent.length}:${p.styleContent?.length ?? 0}:${Object.keys(p.bundleFiles ?? {}).length}`,
        )
        .join('|'),
    [activeCard?.id, activeExtensions, activeGlobalPreset?.id, allowExternalCdn],
  );

  // Refresh snapshot only when hostKey changes (e.g. preset/extension switch)
  const lastHostKeyRef = useRef(hostKey);
  if (lastHostKeyRef.current !== hostKey) {
    lastHostKeyRef.current = hostKey;
    initialSnapshotRef.current = {
      seededExtensionSettings: seedTavernHelperExtensionSettings(
        extensionSettings,
        xiaobaiPrefs,
        plugins,
        activeGlobalPreset,
      ),
      virtualStorage,
      charName,
      userName,
      presetName,
      activePresetRaw: activeGlobalPreset ? currentPresetFields(activeGlobalPreset) : undefined,
      activeCardData: activeCard?.raw,
      worldBookNames,
      localVars,
      globalVars,
      chatMessages,
      tokens,
    };
  }

  useLayoutEffect(() => {
    latestThemeRef.current = tokens;
    channelRef.current?.postMessage({
      type: 'unbound:theme',
      cssVars: tokensToSmartThemeCssVars(tokens),
      colorScheme: tokens.colorScheme,
    });
  }, [tokens]);

  useLayoutEffect(() => {
    channelRef.current?.postMessage({
      type: 'unbound:vars',
      vars: localVars,
    });
  }, [localVars]);

  useLayoutEffect(() => {
    setBootErrors([]);
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.hostId !== hostId) return;

      if (data.type === 'unbound:host-ready') {
        const port = event.ports[0];
        if (port) {
          channelRef.current?.close();
          channelRef.current = port;
          port.postMessage({
            type: 'unbound:theme',
            cssVars: tokensToSmartThemeCssVars(latestThemeRef.current),
            colorScheme: latestThemeRef.current.colorScheme,
          });
          port.postMessage({ type: 'unbound:vars', vars: latestVarsRef.current });
        }
        return;
      }

      if (data.type === 'unbound:host-height') {
        const h = Number(data.height);
        if (Number.isFinite(h) && h >= 120) {
          const clamped = Math.min(12000, Math.ceil(h));
          setAutoHeight((prev) => (Math.abs(prev - clamped) >= 4 ? clamped : prev));
        }
        return;
      }

      if (data.type === 'unbound:host-status') {
        const errors = Array.isArray(data.errors)
          ? data.errors.map((e) => String(e))
          : [];
        setBootErrors(errors);
        return;
      }

      if (data.type === 'unbound:rpc' && typeof data.method === 'string') {
        const reqId = typeof data.reqId === 'string' ? data.reqId : '';
        const args = Array.isArray(data.args) ? data.args : [];
        const reply = (ok: boolean, result?: unknown, error?: string) => {
          if (reqId && channelRef.current) {
            channelRef.current.postMessage({
              type: 'unbound:rpc-reply',
              reqId,
              ok,
              result,
              error,
            });
          }
        };

        void (async () => {
          const cur = latestRef.current;
          try {
            if (data.method === 'saveExtensionSettings') {
              const next = args[0];
              if (next && typeof next === 'object' && !Array.isArray(next)) {
                const nextObj = next as Record<string, unknown>;
                await cur.onSaveExtensionSettings(nextObj);
                const delta = extractTavernHelperSyncDelta(
                  nextObj,
                  cur.xiaobaiPrefs,
                  cur.plugins,
                );
                if (Object.keys(delta.prefsPatch).length > 0 && cur.onUpdateXiaobaiPrefs) {
                  await cur.onUpdateXiaobaiPrefs(delta.prefsPatch);
                }
                if (cur.onSavePlugin) {
                  for (const plugin of delta.pluginsToUpsert) {
                    await cur.onSavePlugin(plugin);
                  }
                }
                if (cur.onDeletePlugin) {
                  for (const id of delta.pluginIdsToDelete) {
                    await cur.onDeletePlugin(id);
                  }
                }
              }
              reply(true, true);
              return;
            }
            if (data.method === 'saveVirtualStorage') {
              const next = args[0];
              if (next && typeof next === 'object' && !Array.isArray(next)) {
                await cur.onSaveVirtualStorage(next as Record<string, string>);
              }
              reply(true, true);
              return;
            }
            if (data.method === 'savePreset') {
              const presetArgName = String(args[0] ?? '');
              const presetArgData = args[1];
              if (presetArgData && typeof presetArgData === 'object' && !Array.isArray(presetArgData)) {
                await cur.onSavePreset?.(presetArgName, presetArgData as Record<string, unknown>);
              }
              reply(true, true);
              return;
            }
            if (data.method === 'loadWorldInfo') {
              const name = String(args[0] ?? '');
              const found = cur.worldBooks.find((w) => w.name === name);
              reply(true, found ? worldBookToStFormat(found) : { entries: {} });
              return;
            }
            if (data.method === 'saveWorldInfo') {
              const name = String(args[0] ?? '');
              const payload = args[1];
              if (name && payload && typeof payload === 'object' && !Array.isArray(payload)) {
                await cur.onSaveWorldBook?.(name, payload as Record<string, unknown>);
              }
              reply(true, true);
              return;
            }
            if (data.method === 'setVariable') {
              const key = String(args[0] ?? '');
              const value = String(args[1] ?? '');
              const scope = args[2] === 'global' ? 'global' : 'chat';
              if (key) await cur.onSetVariable?.(key, value, scope);
              reply(true, true);
              return;
            }
            if (data.method === 'proxyFetch') {
              if (!allowExternalCdn || !cur.http) {
                reply(false, undefined, 'External network unavailable');
                return;
              }
              const spec = args[0] as
                | { url?: string; method?: string; headers?: Record<string, string>; body?: string }
                | undefined;
              const targetUrl = typeof spec?.url === 'string' ? spec.url : '';
              if (!/^https?:\/\//i.test(targetUrl)) {
                reply(false, undefined, 'Invalid URL');
                return;
              }
              // Forward cleanly via StreamHttpPort without attaching any local API keys
              const result = await new Promise<{
                status: number;
                headers: Record<string, string>;
                body: string;
              }>((resolve, reject) => {
                let status = 200;
                let headers: Record<string, string> = {};
                let body = '';
                void cur.http!
                  .startStream(
                    {
                      url: targetUrl,
                      method: (spec?.method || 'GET').toUpperCase() as
                        | 'GET'
                        | 'POST'
                        | 'PUT'
                        | 'DELETE',
                      headers: spec?.headers ?? {},
                      body: spec?.body,
                      timeoutMs: 30_000,
                    },
                    {
                      onOpen: (ev) => {
                        status = ev.status;
                        headers = ev.headers ?? {};
                      },
                      onChunk: (chunk) => {
                        body += chunk;
                      },
                      onDone: () => resolve({ status, headers, body }),
                      onError: (e) => reject(e),
                    },
                  )
                  .catch(reject);
              });
              reply(true, result);
              return;
            }
            if (data.method === 'triggerSlash') {
              const res = (await cur.onTriggerSlash?.(String(args[0] ?? ''))) ?? '';
              reply(true, res);
              return;
            }
            if (data.method === 'toast') {
              const rawLevel = String(args[0] ?? 'info');
              const level =
                rawLevel === 'success' || rawLevel === 'warning' || rawLevel === 'error'
                  ? rawLevel
                  : 'info';
              cur.onToast?.(level, String(args[1] ?? ''));
              reply(true, true);
              return;
            }
            if (data.method === 'log') {
              const rawLevel = String(args[0] ?? 'info');
              const level = rawLevel === 'error' || rawLevel === 'warn' ? rawLevel : 'info';
              cur.onLog?.({
                source: '扩展宿主',
                level,
                message: String(args[1] ?? ''),
              });
              reply(true, true);
              return;
            }
            reply(true, undefined);
          } catch (err) {
            reply(false, undefined, err instanceof Error ? err.message : String(err));
          }
        })();
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, [allowExternalCdn, hostId, hostKey, activeExtensions.length]);

  const srcDoc = useMemo(() => {
    const snap = initialSnapshotRef.current;
    const cssVars = Object.entries(tokensToSmartThemeCssVars(snap.tokens))
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ');

    const bundleAssets: Record<string, string> = {};
    const styleTags: string[] = [];
    const extPayloads: Array<{
      id: string;
      name: string;
      entryCode: string;
      siblingModules: Record<string, string>;
    }> = [];

    for (const plugin of activeExtensions) {
      if (plugin.styleContent && plugin.styleContent.trim()) {
        styleTags.push(
          `<style data-ext-id=${JSON.stringify(plugin.id)}>${escapeInlineStyle(plugin.styleContent)}</style>`,
        );
      }
      const rawFiles = plugin.bundleFiles ?? {};
      const siblingModules: Record<string, string> = {};
      const siblingKeys = new Set<string>();
      for (const [k, content] of Object.entries(rawFiles)) {
        const lower = k.toLowerCase();
        if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
          siblingKeys.add(normalizeRelativeSpec(k));
        } else {
          bundleAssets[k] = content;
        }
      }
      if (plugin.rawMeta) {
        bundleAssets[`${plugin.id}/manifest.json`] = JSON.stringify(plugin.rawMeta);
        bundleAssets['manifest.json'] = JSON.stringify(plugin.rawMeta);
      }

      const resolveSiblingUrl = (spec: string): string | null => {
        const norm = normalizeRelativeSpec(spec);
        if (!siblingKeys.has(norm)) return null;
        return `${SIBLING_TOKEN_PREFIX}${encodeURIComponent(norm)}${SIBLING_TOKEN_SUFFIX}`;
      };

      for (const [k, content] of Object.entries(rawFiles)) {
        const lower = k.toLowerCase();
        if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
          siblingModules[normalizeRelativeSpec(k)] = rewriteExtensionModuleSource(content, {
            resolveSiblingUrl,
          });
        }
      }

      const entryCode = rewriteExtensionModuleSource(plugin.scriptContent, {
        resolveSiblingUrl,
      });
      extPayloads.push({
        id: plugin.id,
        name: plugin.name,
        entryCode,
        siblingModules,
      });
    }

    const bootstrapJs = escapeInlineScript(
      buildStExtensionHostBootstrapScript({
        hostId,
        extensionSettings: snap.seededExtensionSettings,
        virtualStorage: snap.virtualStorage,
        bundleAssets,
        chatMessages: snap.chatMessages,
        charName: snap.charName,
        userName: snap.userName,
        presetName: snap.presetName,
        activePresetRaw: snap.activePresetRaw,
        allPresetNames: allPresets.map((p) => p.name),
        allPresetsRaw: allPresets.map((p) => ({ name: p.name, raw: currentPresetFields(p) })),
        activeCardData: snap.activeCardData,
        worldBookNames: snap.worldBookNames,
        localVars: snap.localVars,
        globalVars: snap.globalVars,
        allowExternalNetwork: allowExternalCdn,
        colorScheme: snap.tokens.colorScheme,
      }),
    );

    const serializedExts = escapeInlineScript(JSON.stringify(extPayloads));

    return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${allowExternalCdn ? HOST_CSP_OPEN : HOST_CSP_LOCAL}" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<style>
${FONTAWESOME_CSS_INLINE}
</style>
<style>
:root { ${cssVars} color-scheme: ${snap.tokens.colorScheme}; }
${buildStExtensionHostBaseCss()}
</style>
${styleTags.join('\n')}
<script>${escapeInlineScript(JQUERY_RAW)}</script>
<script>${escapeInlineScript(LODASH_RAW)}</script>
<script>${bootstrapJs}</script>
</head><body>
${ST_EXTENSION_HOST_DOM_HTML}
<script type="module">
const HOST_ID = ${JSON.stringify(hostId)};
const EXTS = ${serializedExts};
function replaceTokens(code, blobMap) {
  return code.split('${SIBLING_TOKEN_PREFIX}').map(function(part, idx) {
    if (idx === 0) return part;
    var end = part.indexOf('${SIBLING_TOKEN_SUFFIX}');
    if (end === -1) return '${SIBLING_TOKEN_PREFIX}' + part;
    var key = decodeURIComponent(part.slice(0, end));
    var rest = part.slice(end + ${SIBLING_TOKEN_SUFFIX.length});
    return (blobMap[key] || '') + rest;
  }).join('');
}
try { window.__stInitUiHandlers && window.__stInitUiHandlers(); } catch (_) {}
const errors = [];
let mountedCount = 0;
for (const ext of EXTS) {
  try {
    const blobMap = Object.create(null);
    const sibEntries = Object.entries(ext.siblingModules || {});
    for (const [k, src] of sibEntries) {
      const b = new Blob([src], { type: 'text/javascript;charset=utf-8' });
      blobMap[k] = URL.createObjectURL(b);
    }
    const finalEntry = replaceTokens(ext.entryCode, blobMap);
    const entryBlob = new Blob([finalEntry], { type: 'text/javascript;charset=utf-8' });
    const entryUrl = URL.createObjectURL(entryBlob);
    await import(entryUrl);
    mountedCount += 1;
  } catch (err) {
    errors.push((ext.name || ext.id) + ': ' + (err && err.message ? err.message : String(err)));
  }
}
try {
  const ctx = window.SillyTavern && window.SillyTavern.getContext();
  if (ctx && ctx.eventSource && ctx.event_types) {
    await ctx.eventSource.emit(ctx.event_types.SETTINGS_LOADED);
    await ctx.eventSource.emit(ctx.event_types.EXTENSION_SETTINGS_LOADED);
    await ctx.eventSource.emit(ctx.event_types.APP_READY);
  }
} catch (err) {
  errors.push('APP_READY: ' + (err && err.message ? err.message : String(err)));
}
window.parent.postMessage({ type: 'unbound:host-status', hostId: HOST_ID, mountedCount, errors }, '*');
</script>
</body></html>`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, hostKey]);

  if (activeExtensions.length === 0) return null;

  return (
    <div
      className={`wk-7e-host-shell ${expanded ? 'is-expanded' : ''}`}
      data-testid="native-extension-host-shell"
    >
      <div className="wk-7e-host-bar">
        <span className="wk-7e-meta">扩展设置</span>
        <div className="wk-7e-row">
          <button
            type="button"
            className="ub-mini-btn"
            data-testid="btn-toggle-host-fullscreen"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? '退出全屏' : '全屏'}
          </button>
          {onCollapse && !expanded && (
            <button
              type="button"
              className="ub-mini-btn"
              data-testid="btn-toggle-native-host-panel"
              onClick={onCollapse}
            >
              收起
            </button>
          )}
        </div>
      </div>

      {bootErrors.length > 0 && (
        <div className="wk-7e-diag-warn" role="alert" data-testid="native-extension-host-errors">
          {bootErrors.join('；')}
        </div>
      )}

      <div
        ref={frameWrapRef}
        style={
          expanded
            ? { flex: '1 1 auto', minHeight: '420px', width: '100%' }
            : { width: '100%' }
        }
      >
        <iframe
          ref={iframeRef}
          title="已安装扩展设置"
          data-testid="native-extension-host-iframe"
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          className="wk-7e-host-frame"
          style={expanded ? { height: '100%' } : { height: `${autoHeight}px` }}
        />
      </div>
    </div>
  );
};
