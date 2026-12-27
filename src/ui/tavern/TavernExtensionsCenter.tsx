/**
 * TavernExtensionsCenter (Stage 6D + Stage 7E+ real native extension host) —
 * "磨砂琉璃扩展魔方" Module Workspace.
 *
 * Mounts real SillyTavern browser extensions (`manifest.json` + ES module `js` + `css`
 * + sibling modules) inside `TavernExtensionHostPanel` so every extension renders its
 * OWN genuine native settings UI inside `#extensions_settings`, while keeping all
 * Stage 6D compatibility slot cards and `TavernCompatSettings` live-synced.
 *
 * Generic UI copy intentionally avoids referencing any third-party plugin/preset brand names.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
} from '@core/theater/appPreferences.js';
import {
  detectPluginCapabilities,
  formatPluginBytes,
  importTavernPluginText,
  pluginTierLabel,
  resolveRelativeAssetUrl,
  resolveRemotePluginCandidates,
  utf8ByteLength,
  type InstalledTavernPlugin,
  type TavernPluginCompatibilityTier,
  type TavernPluginSettingField,
} from '@core/tavern/pluginImporter.js';
import {
  getPresetEmbeddedHelperScripts,
  getPresetEmbeddedRegexScripts,
  getPresetScheduledTasks,
  getPresetSPresetConfig,
} from '@core/tavern/preset.js';
import {
  DEFAULT_XIAOBAI_RUNTIME_PREFS,
  type ScheduledTaskFloorDisplayRange,
  type ScheduledTaskRunLog,
  type XiaobaiRuntimePrefs,
  type XiaobaiScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import { discoverRelativeImports } from '@core/tavern/stHostModuleRewriter.js';
import type { TavernRuntimeLogEntry } from '@core/tavern/tavernHostRuntime.js';
import { parseWorldBookJson } from '@core/tavern/worldBook.js';
import {
  WORKSHOP_EXTENSION_SLOTS,
  type WorkshopExtensionSlotSpec,
} from '@core/tavern/workbench3dLogic.js';
import {
  FolioSwitch,
  SlidingSegmented,
  YueSealBadge,
  type YueSealTone,
} from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { TavernExtensionHostPanel } from '@ui/sandbox/TavernExtensionHostPanel.js';
import type { SettingsViewProps } from '@ui/settings/SettingsView.js';
import { TavernCompatSettings } from '@ui/settings/TavernCompatSettings.js';
import { ScheduledTasksSheet } from './ScheduledTasksSheet.js';
import '@ui/settings/settings.css';
import './tavern7e.css';

type ExtensionsSubTab = 'plugins' | 'tasks' | 'logs';

export interface TavernExtensionsCenterProps {
  settingsProps: SettingsViewProps;
  installedPlugins?: InstalledTavernPlugin[];
  extensionSettings?: Record<string, unknown>;
  virtualStorage?: Record<string, string>;
  onSaveExtensionSettings?: (next: Record<string, unknown>) => Promise<void>;
  onSaveVirtualStorage?: (next: Record<string, string>) => Promise<void>;
  customTasks?: XiaobaiScheduledTask[];
  xiaobaiPrefs?: XiaobaiRuntimePrefs;
  runtimeLogs?: TavernRuntimeLogEntry[];
  taskRunLogs?: ScheduledTaskRunLog[];
  onSavePlugin?: (plugin: InstalledTavernPlugin) => Promise<void>;
  onDeletePlugin?: (id: string) => Promise<void>;
  onSaveTask?: (task: XiaobaiScheduledTask) => Promise<void>;
  onDeleteTask?: (id: string) => Promise<void>;
  onUpdateXiaobaiPrefs?: (patch: Partial<XiaobaiRuntimePrefs>) => Promise<void>;
  onRunTask?: (task: XiaobaiScheduledTask) => Promise<void>;
  onClearLogs?: () => void;
}

const SLOT_TONES: Record<WorkshopExtensionSlotSpec['id'], YueSealTone> = {
  'prompt-hook': 'jade',
  'stage-widget': 'azure',
  'slash-command': 'gilt',
  'theme-skin': 'cinnabar',
  'node-backend': 'ink',
};

const FLOOR_RANGE_OPTIONS: Array<{
  value: string;
  label: string;
  parsed: ScheduledTaskFloorDisplayRange;
}> = [
  { value: 'all', label: '全部幕次', parsed: 'all' },
  { value: '5', label: '近 5 幕', parsed: 5 },
  { value: '10', label: '近 10 幕', parsed: 10 },
  { value: '20', label: '近 20 幕', parsed: 20 },
];

function tierPillClass(tier: TavernPluginCompatibilityTier): string {
  switch (tier) {
    case 'builtinRuntime':
      return 'is-jade';
    case 'manifestPendingScript':
      return 'is-gilt';
    case 'desktopNodeOnly':
      return 'is-cinnabar';
    default:
      return 'is-azure';
  }
}

function isHtmlPayload(text: string): boolean {
  const head = text.trim().slice(0, 256).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

function SlotGlyph({ id }: { id: WorkshopExtensionSlotSpec['id'] }) {
  switch (id) {
    case 'prompt-hook':
      return (
        <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 7h14M5 12h10M5 17h7" />
          <circle cx="18" cy="15.5" r="2.5" />
        </svg>
      );
    case 'stage-widget':
      return (
        <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M3 9h18M9 14h6" />
        </svg>
      );
    case 'slash-command':
      return (
        <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 18 14 6" />
          <path d="M14 14h6M14 18h4" />
        </svg>
      );
    case 'theme-skin':
      return (
        <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 4a8 8 0 0 0 0 16" fill="currentColor" fillOpacity="0.16" />
        </svg>
      );
    case 'node-backend':
      return (
        <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="6" rx="1.5" />
          <rect x="4" y="14" width="16" height="6" rx="1.5" />
          <path d="M8 7h.01M8 17h.01" />
        </svg>
      );
  }
}

export const TavernExtensionsCenter: React.FC<TavernExtensionsCenterProps> = ({
  settingsProps,
  installedPlugins = [],
  extensionSettings = {},
  virtualStorage = {},
  onSaveExtensionSettings,
  onSaveVirtualStorage,
  customTasks = [],
  xiaobaiPrefs = DEFAULT_XIAOBAI_RUNTIME_PREFS,
  runtimeLogs = [],
  taskRunLogs = [],
  onSavePlugin,
  onDeletePlugin,
  onSaveTask,
  onDeleteTask,
  onUpdateXiaobaiPrefs,
  onRunTask,
  onClearLogs,
}) => {
  const readyManifestExtensions = useMemo(
    () =>
      installedPlugins.filter(
        (p) => p.enabled && p.format === 'extensionManifest' && p.scriptContent.trim().length > 0,
      ),
    [installedPlugins],
  );
  const hostSectionRef = useRef<HTMLElement | null>(null);
  const [subTab, setSubTab] = useState<ExtensionsSubTab>('plugins');
  const [hostPanelOpen, setHostPanelOpen] = useState(readyManifestExtensions.length > 0);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [expandedPluginIds, setExpandedPluginIds] = useState<Record<string, boolean>>({});
  const [fetchingPluginId, setFetchingPluginId] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (readyManifestExtensions.length > 0) {
      setHostPanelOpen(true);
    }
  }, [readyManifestExtensions.length]);

  const globalPresetId = resolveGlobalPresetId(
    settingsProps.tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
    settingsProps.presets,
  );
  const activeGlobalPreset = useMemo(
    () => settingsProps.presets.find((p) => p.id === globalPresetId) ?? settingsProps.presets[0] ?? null,
    [globalPresetId, settingsProps.presets],
  );
  const presetSPreset = useMemo(
    () => getPresetSPresetConfig(activeGlobalPreset),
    [activeGlobalPreset],
  );
  const presetRegex = useMemo(
    () => getPresetEmbeddedRegexScripts(activeGlobalPreset),
    [activeGlobalPreset],
  );
  const presetHelperScripts = useMemo(
    () => getPresetEmbeddedHelperScripts(activeGlobalPreset),
    [activeGlobalPreset],
  );
  const presetTasks = useMemo(
    () => getPresetScheduledTasks(activeGlobalPreset),
    [activeGlobalPreset],
  );

  const activeSession = useMemo(
    () => settingsProps.sessions.find((s) => s.id === settingsProps.activeSessionId) ?? null,
    [settingsProps.activeSessionId, settingsProps.sessions],
  );
  const activeCard = useMemo(
    () => settingsProps.cards.find((c) => c.id === activeSession?.characterCardId) ?? null,
    [activeSession?.characterCardId, settingsProps.cards],
  );

  const chatMessagesForHost = useMemo(
    () =>
      (activeSession?.messages ?? []).map((m) => ({
        name: m.name || (m.role === 'user' ? activeSession?.userName || '你' : activeCard?.name || '角色'),
        is_user: m.role === 'user',
        is_system: m.role === 'system',
        mes: m.content,
        send_date: m.createdAt,
      })),
    [activeCard?.name, activeSession],
  );

  const fetchTextViaRuntime = (url: string): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      let body = '';
      let status = 200;
      void settingsProps.runtime.http
        .startStream(
          {
            url,
            method: 'GET',
            headers: { Accept: 'application/json, text/plain, text/css, */*' },
            timeoutMs: 45_000,
          },
          {
            onOpen: (ev) => {
              status = ev.status;
            },
            onChunk: (chunk) => {
              body += chunk;
            },
            onDone: () => {
              if (status >= 200 && status < 300) resolve(body);
              else reject(new Error(`拉取失败（HTTP ${status}）`));
            },
            onError: (e) => reject(e),
          },
        )
        .catch(reject);
    });

  const fetchManifestBundle = async (
    manifestUrl: string,
    manifestObj: Record<string, unknown>,
  ): Promise<{ scriptContent: string; styleContent?: string; bundleFiles: Record<string, string> }> => {
    const jsEntry = typeof manifestObj.js === 'string' ? manifestObj.js.trim() : '';
    if (!jsEntry) {
      throw new Error('manifest.json 未声明有效的 js 入口路径。');
    }
    const jsUrl = resolveRelativeAssetUrl(manifestUrl, jsEntry);
    if (!jsUrl) {
      throw new Error(`无法解析扩展入口路径：${jsEntry}`);
    }
    const jsText = await fetchTextViaRuntime(jsUrl);
    if (isHtmlPayload(jsText)) {
      throw new Error('manifest.json 指向的 JS 入口返回了网页（HTML），未完成加载。');
    }

    let styleContent: string | undefined;
    if (typeof manifestObj.css === 'string' && manifestObj.css.trim()) {
      const cssUrl = resolveRelativeAssetUrl(manifestUrl, manifestObj.css.trim());
      if (cssUrl) {
        try {
          const cssText = await fetchTextViaRuntime(cssUrl);
          if (!isHtmlPayload(cssText)) styleContent = cssText;
        } catch {
          // Optional stylesheet failure does not block JS extension loading
        }
      }
    }

    // Fetch relative sibling JS modules discovered inside entry (e.g. ../lib/jsoneditor.js)
    const bundleFiles: Record<string, string> = {};
    const siblingSpecs = discoverRelativeImports(jsText);
    for (const spec of siblingSpecs) {
      const sibUrl = resolveRelativeAssetUrl(jsUrl, spec);
      if (!sibUrl) continue;
      try {
        const sibText = await fetchTextViaRuntime(sibUrl);
        if (!isHtmlPayload(sibText)) {
          bundleFiles[spec.trim().split(/[?#]/, 1)[0]] = sibText;
        }
      } catch {
        // Optional sibling fallback handled safely by host runtime
      }
    }

    // Fetch optional i18n JSON files declared in manifest.i18n
    if (manifestObj.i18n && typeof manifestObj.i18n === 'object' && !Array.isArray(manifestObj.i18n)) {
      const seenPaths = new Set<string>();
      for (const relPath of Object.values(manifestObj.i18n as Record<string, unknown>)) {
        if (typeof relPath !== 'string' || !relPath.trim()) continue;
        const clean = relPath.trim();
        if (seenPaths.has(clean)) continue;
        seenPaths.add(clean);
        const i18nUrl = resolveRelativeAssetUrl(manifestUrl, clean);
        if (!i18nUrl) continue;
        try {
          const jsonText = await fetchTextViaRuntime(i18nUrl);
          if (!isHtmlPayload(jsonText)) bundleFiles[clean] = jsonText;
        } catch {
          // Optional i18n file failure does not block mount
        }
      }
    }

    return { scriptContent: jsText, styleContent, bundleFiles };
  };

  const openHostPanelAndScroll = () => {
    setSubTab('plugins');
    setHostPanelOpen(true);
    window.setTimeout(() => {
      hostSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  const handleImportPluginFile = async (file: File) => {
    if (!onSavePlugin) return;
    setError('');
    setNotice('');
    try {
      const text = await file.text();
      const imported = importTavernPluginText(text, file.name);
      for (const p of imported) {
        await onSavePlugin(p);
      }
      tactile.confirm();
      if (imported.some((p) => p.tier === 'manifestPendingScript')) {
        setNotice('已导入扩展清单（manifest.json）。点击该卡片上的「拉取完整扩展包」或补传入口 JS 文件，即可在原生扩展宿主中加载其设置界面。');
      } else {
        setNotice(
          `已安装 ${imported.length} 个全局扩展/脚本（${imported.map((i) => i.name).join('、')}），默认启用且全剧场生效。`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '插件导入失败，请核对文件格式。');
    }
  };

  const handleAttachManifestScript = async (plugin: InstalledTavernPlugin, file: File) => {
    if (!onSavePlugin) return;
    setError('');
    setNotice('');
    try {
      const content = await file.text();
      const caps = detectPluginCapabilities(content);
      const nextTier: TavernPluginCompatibilityTier =
        caps.unsupportedFeatures.length > 0 && !content.includes('TavernHelper')
          ? 'desktopNodeOnly'
          : caps.hasNetworkHook
            ? 'partialWithNetworkProxy'
            : 'scriptHostCompatible';
      await onSavePlugin({
        ...plugin,
        scriptContent: content,
        sourceBytes: utf8ByteLength(content + (plugin.styleContent ?? '')),
        tier: nextTier,
        detectedApis: caps.detectedApis,
        unsupportedFeatures: caps.unsupportedFeatures,
        info: `已载入入口脚本「${file.name}」，可点击「打开原生设置」在扩展宿主中查看。`,
      });
      setHostPanelOpen(true);
      tactile.confirm();
      setNotice(`已为「${plugin.name}」载入 ${file.name}，原生扩展面板已展开。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '补传脚本失败，请检查文件编码。');
    }
  };

  const handleFetchBundleForPlugin = async (plugin: InstalledTavernPlugin) => {
    if (!onSavePlugin || fetchingPluginId) return;
    const rawMeta = plugin.rawMeta ?? plugin.data;
    const sourceCandidate =
      plugin.sourceUrl ||
      (typeof rawMeta?.homePage === 'string' ? rawMeta.homePage : '') ||
      (typeof rawMeta?.homepage === 'string' ? rawMeta.homepage : '');
    if (!sourceCandidate.trim()) {
      setError(`「${plugin.name}」缺少仓库地址（homePage），请粘贴仓库链接到上方「远端安装」或补传本地入口 JS。`);
      return;
    }
    setError('');
    setNotice('');
    setFetchingPluginId(plugin.id);
    try {
      const candidates = resolveRemotePluginCandidates(sourceCandidate);
      let manifestText = '';
      let manifestUrl = candidates[0].fetchUrl;
      let lastErr: unknown;
      for (const c of candidates) {
        try {
          const text = await fetchTextViaRuntime(c.fetchUrl);
          if (isHtmlPayload(text)) throw new Error('地址返回的是 HTML 网页，请提供仓库地址或 raw manifest.json 链接。');
          manifestText = text;
          manifestUrl = c.fetchUrl;
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!manifestText) {
        throw lastErr instanceof Error ? lastErr : new Error('未能获取到 manifest.json。');
      }
      const manifestObj = JSON.parse(manifestText) as Record<string, unknown>;
      const bundle = await fetchManifestBundle(manifestUrl, manifestObj);
      const caps = detectPluginCapabilities(bundle.scriptContent);
      const extraBytes = Object.values(bundle.bundleFiles).reduce(
        (sum, v) => sum + utf8ByteLength(v),
        0,
      );
      const nextTier: TavernPluginCompatibilityTier =
        caps.unsupportedFeatures.length > 0 && !bundle.scriptContent.includes('TavernHelper')
          ? 'desktopNodeOnly'
          : caps.hasNetworkHook
            ? 'partialWithNetworkProxy'
            : 'scriptHostCompatible';

      await onSavePlugin({
        ...plugin,
        scriptContent: bundle.scriptContent,
        styleContent: bundle.styleContent,
        bundleFiles: bundle.bundleFiles,
        sourceUrl: manifestUrl,
        rawMeta: manifestObj,
        manifestVersion:
          typeof manifestObj.version === 'string' ? manifestObj.version : plugin.manifestVersion,
        manifestAuthor:
          typeof manifestObj.author === 'string' ? manifestObj.author : plugin.manifestAuthor,
        sourceBytes:
          utf8ByteLength(bundle.scriptContent + (bundle.styleContent ?? '')) + extraBytes,
        tier: nextTier,
        detectedApis: caps.detectedApis,
        unsupportedFeatures: caps.unsupportedFeatures,
        info: `已完整拉取扩展包（入口 + ${bundle.styleContent ? '样式 + ' : ''}${Object.keys(bundle.bundleFiles).length} 个附属资源）。`,
      });
      setHostPanelOpen(true);
      tactile.confirm();
      setNotice(`已拉取「${plugin.name}」完整扩展包，正在原生扩展宿主面板中挂载其设置界面。`);
      openHostPanelAndScroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取完整扩展包失败，请检查网络或链接。');
    } finally {
      setFetchingPluginId(null);
    }
  };

  const handleInstallRemote = async () => {
    if (!onSavePlugin || remoteBusy) return;
    setError('');
    setNotice('');
    setRemoteBusy(true);
    try {
      const candidates = resolveRemotePluginCandidates(remoteUrl);
      let fetchedText = '';
      let matchedTarget = candidates[0];
      let lastErr: unknown;

      for (const candidate of candidates) {
        try {
          const text = await fetchTextViaRuntime(candidate.fetchUrl);
          if (isHtmlPayload(text)) {
            throw new Error('目标地址返回的是网页（HTML），请改用 Raw 直链或下载后本地导入。');
          }
          fetchedText = text;
          matchedTarget = candidate;
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!fetchedText) {
        throw lastErr instanceof Error ? lastErr : new Error('远端拉取失败，请检查链接或网络。');
      }

      let companionAssets:
        | { scriptContent?: string; styleContent?: string; bundleFiles?: Record<string, string> }
        | undefined;
      let parsedManifest: Record<string, unknown> | null = null;
      const head = fetchedText.trim();
      if (head.startsWith('{')) {
        try {
          const obj = JSON.parse(head) as unknown;
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            const rec = obj as Record<string, unknown>;
            if (typeof rec.js === 'string' && rec.js.trim()) {
              parsedManifest = rec;
            }
          }
        } catch {
          // handled by importTavernPluginText
        }
      }

      if (parsedManifest) {
        companionAssets = await fetchManifestBundle(matchedTarget.fetchUrl, parsedManifest);
      }

      const imported = importTavernPluginText(
        fetchedText,
        matchedTarget.fileName,
        matchedTarget.fetchUrl,
        companionAssets,
      );
      for (const p of imported) {
        await onSavePlugin(p);
      }
      setRemoteUrl('');
      tactile.confirm();
      if (imported.some((p) => p.format === 'extensionManifest' && p.scriptContent.trim())) {
        setHostPanelOpen(true);
        setNotice(`已从远端拉取 ${imported.length} 个扩展并挂载至原生扩展宿主面板。`);
        openHostPanelAndScroll();
      } else {
        setNotice(`已从远端安装 ${imported.length} 个全局脚本。`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '远端拉取失败，请检查链接或网络。');
    } finally {
      setRemoteBusy(false);
    }
  };

  const togglePluginDrawer = (id: string) => {
    tactile.tap();
    setExpandedPluginIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updatePluginSettingField = async (
    plugin: InstalledTavernPlugin,
    field: TavernPluginSettingField,
    value: unknown,
  ) => {
    if (!onSavePlugin) return;
    const prevSettings =
      plugin.data.unboundSettings &&
      typeof plugin.data.unboundSettings === 'object' &&
      !Array.isArray(plugin.data.unboundSettings)
        ? (plugin.data.unboundSettings as Record<string, unknown>)
        : {};
    await onSavePlugin({
      ...plugin,
      data: {
        ...plugin.data,
        unboundSettings: {
          ...prevSettings,
          [field.id]: value,
        },
      },
    });
  };

  return (
    <div className="wk-ext-center" data-testid="workshop-extensions-center">
      {/* Stage 7E Interactive Runtime Sub-Tabs (Primary Top Placement for Mobile & Desktop) */}
      <div className="wk-7e-panel">
        <SlidingSegmented<ExtensionsSubTab>
          label="扩展中心子模块"
          value={subTab}
          onChange={setSubTab}
          options={[
            {
              value: 'plugins',
              label: `扩展 (${installedPlugins.length})`,
              testId: 'ext-subtab-plugins',
            },
            {
              value: 'tasks',
              label: `任务 (${presetTasks.length + customTasks.length})`,
              testId: 'ext-subtab-tasks',
            },
            {
              value: 'logs',
              label: `日志 (${runtimeLogs.length})`,
              testId: 'ext-subtab-logs',
            },
          ]}
        />

        {subTab === 'plugins' && (
          <div className="wk-7e-panel" data-testid="extensions-plugins-panel">
            {/* Local & Remote Import Card */}
            <section className="wk-7e-card">
              <div className="wk-7e-row-between">
                <div>
                  <h4>导入全局扩展 / 脚本包</h4>
                  <p className="wk-7e-meta">
                    支持扩展仓库地址、<code>manifest.json</code>、<code>type=&quot;script&quot;</code> JSON 与 standalone <code>.js / .mjs</code>，零文件大小截断。
                  </p>
                </div>
                <label className="ub-btn ub-btn-primary wk-7e-file-btn">
                  选择本地文件
                  <input
                    type="file"
                    accept=".json,.js,.mjs,application/json,text/javascript"
                    aria-label="导入酒馆插件或脚本"
                    data-testid="input-import-plugin"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportPluginFile(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <div className="wk-7e-remote-row">
                <input
                  className="ub-input"
                  data-testid="input-remote-plugin-url"
                  placeholder="粘贴 GitHub 仓库地址或 raw .json / .js 直链"
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn"
                  data-testid="btn-install-remote-plugin"
                  disabled={remoteBusy || !remoteUrl.trim() || !onSavePlugin}
                  onClick={() => void handleInstallRemote()}
                >
                  {remoteBusy ? '拉取中…' : '远端安装'}
                </button>
              </div>
              {notice && (
                <p className="wk-7e-banner-note" role="status" data-testid="plugin-import-notice">
                  {notice}
                </p>
              )}
              {error && (
                <p className="wk-alert" role="alert">
                  {error}
                </p>
              )}
            </section>

            {/* Seamless SillyTavern Browser Extension Host (zero box-in-box, zero engineering badges) */}
            {readyManifestExtensions.length > 0 && (
              <section
                ref={hostSectionRef}
                data-testid="native-extension-host-section"
              >
                {hostPanelOpen ? (
                  <TavernExtensionHostPanel
                    plugins={installedPlugins}
                    extensionSettings={extensionSettings}
                    virtualStorage={virtualStorage}
                    xiaobaiPrefs={xiaobaiPrefs}
                    activeGlobalPreset={activeGlobalPreset}
                    allPresets={settingsProps.presets}
                    activeCard={activeCard}
                    worldBooks={settingsProps.worldBooks}
                    http={settingsProps.runtime.http}
                    charName={activeCard?.name || activeSession?.characterName || '角色'}
                    userName={activeSession?.userName || '你'}
                    presetName={activeGlobalPreset?.name ?? '默认预设'}
                    worldBookNames={settingsProps.worldBooks.map((w) => w.name)}
                    localVars={activeSession?.localVars ?? {}}
                    globalVars={settingsProps.globalVars}
                    chatMessages={chatMessagesForHost}
                    allowExternalCdn={xiaobaiPrefs.allowExternalCdn}
                    onCollapse={() => setHostPanelOpen(false)}
                    onSaveExtensionSettings={onSaveExtensionSettings ?? (async () => {})}
                    onSaveVirtualStorage={onSaveVirtualStorage ?? (async () => {})}
                    onUpdateXiaobaiPrefs={onUpdateXiaobaiPrefs}
                    onSavePlugin={onSavePlugin}
                    onDeletePlugin={onDeletePlugin}
                    onSavePreset={async (name, data) => {
                      const target =
                        settingsProps.presets.find((p) => p.name === name) ?? activeGlobalPreset;
                      if (!target) return;
                      await settingsProps.workspace.savePreset({
                        ...target,
                        raw: { ...(target.raw ?? {}), ...data },
                      });
                    }}
                    onSaveWorldBook={async (name, data) => {
                      const found = settingsProps.worldBooks.find((w) => w.name === name);
                      if (!found) return;
                      const parsed = parseWorldBookJson(JSON.stringify({ ...data, name }));
                      await settingsProps.workspace.saveWorldBook({
                        ...found,
                        entries: parsed.entries,
                      });
                    }}
                    onSetVariable={async (key, value, scope) => {
                      if (scope === 'global') {
                        await settingsProps.workspace.saveGlobalVars({
                          ...settingsProps.globalVars,
                          [key]: value,
                        });
                        return;
                      }
                      if (activeSession) {
                        await settingsProps.workspace.saveSession({
                          ...activeSession,
                          localVars: { ...activeSession.localVars, [key]: value },
                        });
                      }
                    }}
                    onToast={(_, msg) => setNotice(msg)}
                    onLog={(entry) => {
                      if (entry.level === 'error') {
                        setError(`${entry.source}: ${entry.message}`);
                      }
                    }}
                  />
                ) : (
                  <div className="wk-7e-host-bar">
                    <span className="wk-7e-meta">扩展设置已收起</span>
                    <button
                      type="button"
                      className="ub-mini-btn"
                      data-testid="btn-toggle-native-host-panel"
                      onClick={() => {
                        tactile.tap();
                        setHostPanelOpen(true);
                      }}
                    >
                      展开
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* Installed Standalone Global Plugins */}
            <section className="wk-7e-card">
              <h4>已安装的全局扩展与脚本 ({installedPlugins.length})</h4>
              {installedPlugins.length === 0 ? (
                <p className="wk-7e-meta">
                  尚未安装独立全局扩展。粘贴仓库地址或导入脚本 JSON 后，可在此处统一全局启停、进入原生设置或回滚删除。
                </p>
              ) : (
                <div className="wk-7e-plugin-list">
                  {installedPlugins.map((plugin) => {
                    const isDrawerOpen = Boolean(expandedPluginIds[plugin.id]);
                    const isReadyExtension =
                      plugin.format === 'extensionManifest' && plugin.scriptContent.trim().length > 0;
                    const hasDrawerContent =
                      plugin.buttons.length > 0 ||
                      (plugin.settingsSchema?.length ?? 0) > 0 ||
                      plugin.scriptContent.trim().length > 0 ||
                      Object.keys(plugin.data).length > 0;
                    const storedSchemaValues =
                      plugin.data.unboundSettings &&
                      typeof plugin.data.unboundSettings === 'object' &&
                      !Array.isArray(plugin.data.unboundSettings)
                        ? (plugin.data.unboundSettings as Record<string, unknown>)
                        : {};
                    return (
                      <article
                        key={plugin.id}
                        className={`wk-7e-item ${plugin.enabled ? '' : 'is-disabled'}`}
                        data-testid="installed-plugin-item"
                        data-plugin-id={plugin.id}
                      >
                        <div className="wk-7e-item-head">
                          <div className="wk-7e-chips">
                            <strong>{plugin.name}</strong>
                            {plugin.manifestVersion && (
                              <span className="wk-7e-pill">v{plugin.manifestVersion}</span>
                            )}
                            <span className="wk-7e-pill is-jade">纯全局</span>
                            <span className={`wk-7e-pill ${tierPillClass(plugin.tier)}`}>
                              {pluginTierLabel(plugin.tier)}
                            </span>
                            <span className="wk-7e-pill">{formatPluginBytes(plugin.sourceBytes)}</span>
                          </div>
                          <FolioSwitch
                            checked={plugin.enabled}
                            label={plugin.enabled ? '已启用' : '已停用'}
                            testId={`switch-plugin-${plugin.id}`}
                            onChange={(enabled) => {
                              tactile.toggle(enabled);
                              void onSavePlugin?.({ ...plugin, enabled });
                            }}
                          />
                        </div>

                        {plugin.info && <p className="wk-7e-meta">{plugin.info}</p>}

                        {plugin.buttons.length > 0 && (
                          <div className="wk-7e-chips">
                            {plugin.buttons.map((btn) => (
                              <span key={btn.name} className="wk-7e-pill is-gilt">
                                按钮：{btn.name}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="wk-7e-diag">
                          <div>
                            已识别接口：
                            <code>
                              {plugin.detectedApis.length > 0
                                ? plugin.detectedApis.slice(0, 12).join(', ')
                                : plugin.tier === 'manifestPendingScript'
                                  ? '待拉取入口脚本后分析'
                                  : '无显式 TavernHelper 调用'}
                            </code>
                          </div>
                          {plugin.unsupportedFeatures.length > 0 && (
                            <p className="wk-7e-diag-warn">
                              兼容诊断：{plugin.unsupportedFeatures.join('；')}
                            </p>
                          )}
                        </div>

                        <div className="wk-7e-action-row">
                          {isReadyExtension && (
                            <button
                              type="button"
                              className="ub-btn ub-btn-primary"
                              data-testid={`btn-open-native-ext-settings-${plugin.id}`}
                              onClick={openHostPanelAndScroll}
                            >
                              打开原生设置
                            </button>
                          )}

                          {plugin.tier === 'manifestPendingScript' && (
                            <>
                              <button
                                type="button"
                                className="ub-btn ub-btn-primary"
                                data-testid={`btn-fetch-bundle-${plugin.id}`}
                                disabled={fetchingPluginId === plugin.id}
                                onClick={() => void handleFetchBundleForPlugin(plugin)}
                              >
                                {fetchingPluginId === plugin.id ? '正在拉取…' : '拉取完整扩展包'}
                              </button>
                              <label className="ub-mini-btn wk-7e-file-btn">
                                补传入口 JS{plugin.manifestEntry ? ` (${plugin.manifestEntry})` : ''}
                                <input
                                  type="file"
                                  accept=".js,.mjs,text/javascript"
                                  aria-label="补传扩展入口 JS 文件"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void handleAttachManifestScript(plugin, f);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            </>
                          )}

                          {hasDrawerContent && (
                            <button
                              type="button"
                              className="ub-mini-btn"
                              data-testid={`btn-plugin-settings-${plugin.id}`}
                              aria-expanded={isDrawerOpen}
                              onClick={() => togglePluginDrawer(plugin.id)}
                            >
                              {isDrawerOpen ? '收起详情' : '脚本详情与按钮'}
                            </button>
                          )}

                          <button
                            type="button"
                            className="ub-mini-btn"
                            data-testid={`btn-delete-plugin-${plugin.id}`}
                            onClick={() => void onDeletePlugin?.(plugin.id)}
                          >
                            删除回滚
                          </button>
                        </div>

                        {hasDrawerContent && isDrawerOpen && (
                          <div
                            className="wk-7e-drawer"
                            data-testid={`plugin-settings-drawer-${plugin.id}`}
                          >
                            {plugin.buttons.length > 0 && (
                              <>
                                <div className="wk-7e-btn-row">
                                  <span>显示此脚本全部按钮</span>
                                  <FolioSwitch
                                    checked={plugin.buttonsEnabled}
                                    label={plugin.buttonsEnabled ? '显示' : '隐藏'}
                                    testId={`switch-plugin-buttons-enabled-${plugin.id}`}
                                    onChange={(buttonsEnabled) =>
                                      void onSavePlugin?.({ ...plugin, buttonsEnabled })
                                    }
                                  />
                                </div>
                                <div className="wk-7e-btn-grid">
                                  {plugin.buttons.map((btn, idx) => (
                                    <div key={btn.name} className="wk-7e-btn-row">
                                      <span>按钮：{btn.name}</span>
                                      <FolioSwitch
                                        checked={btn.visible}
                                        label={btn.visible ? '可见' : '隐藏'}
                                        testId={`switch-plugin-btn-${plugin.id}-${idx}`}
                                        onChange={(visible) => {
                                          const nextButtons = plugin.buttons.map((b, i) =>
                                            i === idx ? { ...b, visible } : b,
                                          );
                                          void onSavePlugin?.({ ...plugin, buttons: nextButtons });
                                        }}
                                      />
                                    </div>
                                  ))}
                                </div>
                              </>
                            )}

                            {(plugin.settingsSchema?.length ?? 0) > 0 && (
                              <div className="wk-7e-form-grid">
                                {plugin.settingsSchema!.map((field) => {
                                  const rawVal = storedSchemaValues[field.id];
                                  if (field.type === 'boolean') {
                                    return (
                                      <div key={field.id} className="wk-7e-btn-row">
                                        <span>{field.label}</span>
                                        <FolioSwitch
                                          checked={rawVal === true}
                                          label={rawVal === true ? '开启' : '关闭'}
                                          onChange={(checked) =>
                                            void updatePluginSettingField(plugin, field, checked)
                                          }
                                        />
                                      </div>
                                    );
                                  }
                                  if (field.type === 'select' && field.options) {
                                    return (
                                      <label key={field.id} className="wk-7e-field">
                                        <span>{field.label}</span>
                                        <select
                                          className="ub-select"
                                          value={String(rawVal ?? field.options[0]?.value ?? '')}
                                          onChange={(e) =>
                                            void updatePluginSettingField(
                                              plugin,
                                              field,
                                              e.target.value,
                                            )
                                          }
                                        >
                                          {field.options.map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    );
                                  }
                                  return (
                                    <label key={field.id} className="wk-7e-field">
                                      <span>{field.label}</span>
                                      <input
                                        className="ub-input"
                                        type={field.type === 'number' ? 'number' : 'text'}
                                        placeholder={field.description ?? field.id}
                                        value={rawVal === undefined ? '' : String(rawVal)}
                                        onChange={(e) =>
                                          void updatePluginSettingField(
                                            plugin,
                                            field,
                                            field.type === 'number'
                                              ? Number(e.target.value)
                                              : e.target.value,
                                          )
                                        }
                                      />
                                    </label>
                                  );
                                })}
                              </div>
                            )}

                            {Object.keys(plugin.data).length > 0 && (
                              <div className="wk-7e-code-preview">
                                <div className="wk-7e-row-between">
                                  <span>扩展数据（已剥离敏感凭据字段）</span>
                                  <button
                                    type="button"
                                    className="ub-mini-btn"
                                    onClick={() => void onSavePlugin?.({ ...plugin, data: {} })}
                                  >
                                    重置数据
                                  </button>
                                </div>
                                <pre>
                                  {JSON.stringify(plugin.data, null, 2).slice(0, 2000)}
                                </pre>
                              </div>
                            )}

                            {plugin.scriptContent.trim().length > 0 && (
                              <details className="wk-7e-code-preview">
                                <summary>
                                  源码预览（共 {formatPluginBytes(plugin.sourceBytes)}，仅展示前 4,000 字符）
                                </summary>
                                <pre>{plugin.scriptContent.slice(0, 4000)}</pre>
                              </details>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Active Global Preset Auto-Linked Summary */}
            <section className="wk-7e-card" data-testid="active-preset-linked-card">
              <div className="wk-7e-row-between">
                <div>
                  <h4>当前全局预设自动联动能力</h4>
                  <p className="wk-7e-meta">
                    预设：<strong>{activeGlobalPreset?.name ?? '默认预设'}</strong>（切换全局预设时以下能力自动启停）
                  </p>
                </div>
                <span className="wk-7e-pill is-gilt">自动联动</span>
              </div>
              <div className="wk-7e-chips">
                <span className={`wk-7e-pill ${presetSPreset.present ? 'is-jade' : ''}`}>
                  SPreset：{presetSPreset.present ? `${presetSPreset.enabledFeatureKeys.length} 项启用` : '未包含'}
                </span>
                <span className={`wk-7e-pill ${presetRegex.length > 0 ? 'is-azure' : ''}`}>
                  内嵌正则：{presetRegex.length} 条
                </span>
                <span className={`wk-7e-pill ${presetHelperScripts.length > 0 ? 'is-cinnabar' : ''}`}>
                  内嵌脚本：{presetHelperScripts.length} 个
                </span>
                <span className={`wk-7e-pill ${presetTasks.length > 0 ? 'is-gilt' : ''}`}>
                  定时任务：{presetTasks.length} 条
                </span>
              </div>
              {presetHelperScripts.length > 0 && (
                <div className="wk-7e-preset-summary">
                  <p className="wk-7e-meta">
                    随预设挂载脚本：{presetHelperScripts.map((s) => `${s.name}${s.enabled ? '' : '（已停用）'}`).join(' · ')}
                  </p>
                </div>
              )}
            </section>

            {/* Collapsible Universal Host Runtime Preferences (zero third-party brand names) */}
            <section className="wk-7e-card" data-testid="host-runtime-prefs-card">
              <div className="wk-7e-head">
                <div>
                  <h4>基础运行偏好</h4>
                  <p className="wk-7e-meta">宿主级通用选项（影响脚本运行时与沙盒卡片隔离策略）。</p>
                </div>
                <button
                  type="button"
                  className="ub-mini-btn"
                  data-testid="btn-toggle-host-runtime-prefs"
                  aria-expanded={prefsOpen}
                  onClick={() => {
                    tactile.tap();
                    setPrefsOpen((prev) => !prev);
                  }}
                >
                  {prefsOpen ? '收起' : '展开'}
                </button>
              </div>
              {prefsOpen && (
                <div className="wk-7e-settings-body" data-testid="host-runtime-prefs-body">
                  <FolioSwitch
                    checked={xiaobaiPrefs.tavernHelperEnabled}
                    testId="switch-helper-enabled"
                    label="启用脚本运行时"
                    description="总开关：控制全局脚本与当前全局预设内嵌脚本。"
                    onChange={(tavernHelperEnabled) =>
                      void onUpdateXiaobaiPrefs?.({ tavernHelperEnabled })
                    }
                  />
                  <FolioSwitch
                    checked={xiaobaiPrefs.inlineHtmlRenderEnabled}
                    testId="switch-helper-render-html"
                    label="前端 HTML 卡片内联渲染"
                    description="关闭后剧场内前端卡片折叠为源码预览。"
                    onChange={(inlineHtmlRenderEnabled) =>
                      void onUpdateXiaobaiPrefs?.({ inlineHtmlRenderEnabled })
                    }
                  />
                  <FolioSwitch
                    checked={xiaobaiPrefs.allowExternalCdn}
                    testId="switch-helper-external-cdn"
                    label="允许加载外部 CDN 资源"
                    description="放开 https 图片/字体/样式/脚本 CDN；始终保留无密钥隔离。"
                    onChange={(allowExternalCdn) =>
                      void onUpdateXiaobaiPrefs?.({ allowExternalCdn })
                    }
                  />
                  <FolioSwitch
                    checked={xiaobaiPrefs.showScriptButtonsBar}
                    testId="switch-helper-buttons-bar"
                    label="输入框上方显示脚本快捷按钮条"
                    description="关闭后仍可从剧场悬浮书签耳触发脚本按钮。"
                    onChange={(showScriptButtonsBar) =>
                      void onUpdateXiaobaiPrefs?.({ showScriptButtonsBar })
                    }
                  />
                  <FolioSwitch
                    checked={xiaobaiPrefs.verboseScriptLogs}
                    testId="switch-helper-verbose-logs"
                    label="记录详细接口调用日志"
                    description="调试扩展兼容性时开启，RPC 调用将写入「日志」标签。"
                    onChange={(verboseScriptLogs) =>
                      void onUpdateXiaobaiPrefs?.({ verboseScriptLogs })
                    }
                  />
                  <div className="wk-7e-row-between">
                    <span className="wk-7e-meta">剧场楼层显示范围</span>
                    <select
                      className="ub-select"
                      aria-label="剧场楼层显示范围"
                      data-testid="select-helper-floor-range"
                      value={String(xiaobaiPrefs.floorDisplayRange)}
                      onChange={(e) => {
                        const found = FLOOR_RANGE_OPTIONS.find((o) => o.value === e.target.value);
                        if (found) void onUpdateXiaobaiPrefs?.({ floorDisplayRange: found.parsed });
                      }}
                    >
                      {FLOOR_RANGE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {subTab === 'tasks' && (
          <ScheduledTasksSheet
            presetTasks={presetTasks}
            customTasks={customTasks}
            xiaobaiPrefs={xiaobaiPrefs}
            activeGlobalPreset={activeGlobalPreset}
            activeSession={activeSession}
            activeCard={activeCard}
            runLogs={taskRunLogs}
            onSaveTask={onSaveTask ?? (async () => {})}
            onDeleteTask={onDeleteTask ?? (async () => {})}
            onUpdatePrefs={onUpdateXiaobaiPrefs ?? (async () => {})}
            onRunTask={onRunTask}
          />
        )}

        {subTab === 'logs' && (
          <section className="wk-7e-card" data-testid="extensions-logs-panel">
            <div className="wk-7e-row-between">
              <h4>脚本与任务运行日志</h4>
              {onClearLogs && runtimeLogs.length > 0 && (
                <button type="button" className="ub-mini-btn" onClick={onClearLogs}>
                  清空日志
                </button>
              )}
            </div>
            {runtimeLogs.length === 0 ? (
              <p className="wk-7e-meta">当前尚无扩展运行日志或异常。进入剧场触发按钮/事件后将实时记录。</p>
            ) : (
              <div className="wk-7e-log-list">
                {runtimeLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`wk-7e-log-row ${log.level === 'error' ? 'is-error' : ''}`}
                  >
                    <span className="wk-7e-log-msg">
                      <strong>[{log.source}]</strong> {log.message}
                    </span>
                    <span className="wk-7e-log-time">
                      {new Date(log.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Runtime & Compatibility Architecture Reference */}
      <section className="wk-paper wk-ext-hero">
        <div className="wk-ext-hero-head">
          <YueSealBadge tone="azure" size={40} selected>
            <svg viewBox="0 0 24 24" width={19} height={19} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" />
              <path d="M12 2.8v9.2m0 0 8-4.6m-8 4.6-8-4.6m8 4.6v9.2" />
            </svg>
          </YueSealBadge>
          <div className="wk-fit">
            <h3 className="wk-title">酒馆插件与扩展中心</h3>
            <p className="wk-meta">
              默认放开扩展宿主、STscript、前端 CDN 卡片与定时任务；原生密钥库永不暴露，变量与消息严格分支隔离。
            </p>
          </div>
          <span className="wk-ext-status-pill is-ready">运行时已就绪</span>
        </div>

        <div className="wk-ext-slot-grid" data-testid="workshop-extension-slots">
          {WORKSHOP_EXTENSION_SLOTS.map((slot) => (
            <article
              key={slot.id}
              className="wk-ext-slot-card"
              data-testid={`extension-slot-${slot.id}`}
              data-stage-status={slot.stageStatus}
            >
              <div className="wk-ext-slot-top">
                <YueSealBadge tone={SLOT_TONES[slot.id]} size={34}>
                  <SlotGlyph id={slot.id} />
                </YueSealBadge>
                <div className="wk-fit">
                  <h4>{slot.name}</h4>
                  <code className="wk-ext-api-code">{slot.apiSurface}</code>
                </div>
                <span
                  className={`wk-ext-slot-badge ${
                    slot.stageStatus === 'active-compat' ? 'is-active' : 'is-reserved'
                  }`}
                >
                  {slot.statusLabel}
                </span>
              </div>
              <p className="wk-meta">{slot.description}</p>
              <div className="wk-ext-slot-policy">{slot.sandboxPolicy}</div>
            </article>
          ))}
        </div>
      </section>

      {/* Directly Mounted Shared Tavern Compatibility Rules (100% live-synced with Settings) */}
      <div className="prefs wk-settings-embed" data-testid="workshop-extensions-compat-host">
        <TavernCompatSettings {...settingsProps} />
      </div>
    </div>
  );
};
