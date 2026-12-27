import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DataBankDocument } from '@core/theater/dataBankAndRecap.js';
import { parseDataBankFile } from '@core/theater/dataBank.js';
import { parseCharacterCardBytes } from '@core/tavern/characterCard.js';
import { importTavernPluginText } from '@core/tavern/pluginImporter.js';
import { parseTavernPresetJson } from '@core/tavern/preset.js';
import { parseQuickReplySetJson } from '@core/tavern/quickReply.js';
import { parseRegexScriptsJson } from '@core/tavern/regexPipeline.js';
import { parseWorldBookJson } from '@core/tavern/worldBook.js';
import {
  WORKBENCH_ARTIFACTS,
  WORKSHOP_VIEW_PREF_KEY,
  detectWorkshopImportKind,
  parseWorkshopViewMode,
  type WorkbenchArtifactId,
  type WorkshopViewMode,
} from '@core/tavern/workbench3dLogic.js';
import {
  CollapsibleHeader,
  SlidingSegmented,
  YueSealBadge,
  useSlidingIndicator,
} from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { TavernBentoHub } from './TavernBentoHub.js';
import type { SettingsViewProps } from '@ui/settings/SettingsView.js';
import { TextParameters } from '@ui/settings/TextParameters.js';
import '@ui/settings/settings.css';
import {
  Glyph,
  Studio,
  shelves,
  type Shelf,
  type WorkshopResource,
  type WorkshopProps,
  type WorkshopState,
} from './Workshop.js';
import { CharacterGallery } from './CharacterGallery.js';
import { GlobalVariables, ReplySets } from './ReplySets.js';
import { PresetStudio } from './PresetStudio.js';
import { WorldLibrary } from './WorldLibrary.js';
import { RegexStudio } from './RegexStudio.js';
import { DataLibrary } from './DataLibrary.js';
import { TavernExtensionsCenter } from './TavernExtensionsCenter.js';
import { TavernCompassStudio, type CompassTab } from './TavernCompassStudio.js';
import './workshop.css';

const views = {
  card: CharacterGallery,
  preset: PresetStudio,
  worldbook: WorldLibrary,
  regex: RegexStudio,
  qr: ReplySets,
  bank: DataLibrary,
};
const sections = Object.keys(shelves) as Shelf[];

type LoreSubTab = 'worldbook' | 'bank';
type TuningSubTab = 'preset' | 'regex' | 'qr' | 'params';

function readInitialViewMode(): WorkshopViewMode {
  try {
    return parseWorkshopViewMode(window.localStorage.getItem(WORKSHOP_VIEW_PREF_KEY));
  } catch {
    return 'workbench';
  }
}

function saveViewMode(mode: WorkshopViewMode): void {
  try {
    window.localStorage.setItem(WORKSHOP_VIEW_PREF_KEY, mode);
  } catch {
    // Non-fatal in restricted environments
  }
}

export function TavernHubView(props: WorkshopProps) {
  const [viewMode, setViewMode] = useState<WorkshopViewMode>(() => readInitialViewMode());
  const [activeArtifact, setActiveArtifact] = useState<WorkbenchArtifactId | null>(null);
  const [navDir, setNavDir] = useState<'none' | 'push' | 'pop'>('none');
  const [loreTab, setLoreTab] = useState<LoreSubTab>('worldbook');
  const [tuningTab, setTuningTab] = useState<TuningSubTab>('preset');
  const [compassTab, setCompassTab] = useState<CompassTab>('routes');
  const [compassTabNonce, setCompassTabNonce] = useState(0);
  const lastNavNonceRef = useRef<number>(0);
  const [shelf, select] = useState<Shelf>('card');
  const [queries, setQueries] = useState<Partial<Record<Shelf, string>>>({});
  const [variables, openVariables] = useState(false);
  const [docs, setDocs] = useState<DataBankDocument[]>([]);
  const [bankState, setBankState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pureTavernDefault, setPureTavernDefault] = useState(false);
  const [prefsTick, setPrefsTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [bankPending, setBankPending] = useState(false);
  const pending = bankPending || props.change?.phase === 'stale';
  const failedRefresh = '已写入本机，列表更新失败。请仅重新读取。';
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const gate = useRef(false);
  const visible = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const shelvesRef = useRef<HTMLDivElement>(null);
  const modeToggleRef = useRef<HTMLDivElement>(null);

  const effectiveShelf: Shelf = useMemo(() => {
    if (viewMode === 'list') return shelf;
    if (activeArtifact === 'cards') return 'card';
    if (activeArtifact === 'lore') return loreTab;
    if (activeArtifact === 'tuning') {
      return tuningTab === 'params' ? 'preset' : tuningTab;
    }
    return shelf;
  }, [activeArtifact, loreTab, shelf, tuningTab, viewMode]);

  const shelfPill = useSlidingIndicator(
    shelvesRef,
    '[aria-selected="true"]',
    `${viewMode}:${shelf}`,
  );
  const modePill = useSlidingIndicator(
    modeToggleRef,
    '[aria-pressed="true"]',
    viewMode,
  );

  const query = queries[effectiveShelf] ?? '';
  function setQuery(text: string) {
    setQueries((q) => ({ ...q, [effectiveShelf]: text }));
  }

  const refresh = useCallback(
    async (resource: WorkshopResource) => {
      if (resource === 'bank') {
        const documents = await props.dataBankStore.listDocuments();
        setDocs(documents);
        setBankState('ready');
      } else await props.onReload(resource);
    },
    [props.dataBankStore, props.onReload],
  );

  useEffect(() => {
    let live = true;
    void props.dataBankStore.listDocuments().then(
      (list) => {
        if (live) {
          setDocs(list);
          setBankState('ready');
        }
      },
      () => {
        if (live) setBankState('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [props.dataBankStore]);

  useEffect(() => {
    if (props.tavernCompat) {
      setPureTavernDefault(props.tavernCompat.defaultPureTavernMode);
      return;
    }
    let live = true;
    void props.appPreferencesStore
      .loadTavernCompat()
      .then((compat) => {
        if (live) setPureTavernDefault(compat.defaultPureTavernMode);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [props.appPreferencesStore, props.tavernCompat, prefsTick]);

  useLayoutEffect(() => {
    visible.current = true;
    return () => {
      visible.current = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const retry = async () => {
    if (!pending || gate.current) return;
    gate.current = true;
    try {
      if (bankPending) {
        await refresh('bank');
        setBankPending(false);
      } else if (!(await props.retryChange())) throw new Error();
      setError('');
    } catch {
      setError('仍无法读取本机资料，请检查存储空间后重试。');
    } finally {
      gate.current = false;
    }
  };

  // A completed native write and its refresh are different operations. If the
  // latter fails, only the read may be retried. Keep the editor on write failure.
  const write: WorkshopState['write'] = async (resource, action, success) => {
    if (!visible.current || gate.current || pending || props.change) return false;
    gate.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    const shared = resource === 'bank' || resource === 'start' ? undefined : resource;
    if (shared) props.onChangeStatus({ resource: shared, phase: 'writing' });
    let stale = false;
    try {
      await action();
      if (resource !== 'start') {
        try {
          await refresh(resource);
        } catch {
          stale = true;
          if (!shared) setBankPending(true);
          setError(failedRefresh);
          return true;
        }
        if (visible.current && success) setNotice(success);
      }
      return true;
    } catch {
      if (resource === 'regex') {
        try {
          await refresh(resource);
        } catch {
          stale = true;
        }
      }
      setError(
        resource === 'regex'
          ? '正则更新未完成，请核对已写入的规则和存储空间。'
          : '本机保存失败，请检查可用空间后重试。未发出网络请求。',
      );
      return false;
    } finally {
      if (shared) props.onChangeStatus(stale ? { resource: shared, phase: 'stale' } : undefined);
      gate.current = false;
      setBusy(false);
    }
  };

  function reloadBank() {
    setBankState('loading');
    void refresh('bank').catch(() => setBankState('failed'));
  }

  const state: WorkshopState = {
    ...props,
    docs,
    shelf: effectiveShelf,
    query,
    setQuery,
    busy: busy || importing || bankPending || !!props.change,
    error: error || (pending ? failedRefresh : ''),
    reloadBank,
    setImporting,
    report: (message) => {
      if (!pending) setError(message);
    },
    write,
    reloadPending: !!pending,
    retry,
  };

  const counts: Record<Shelf, number> = {
    card: props.cards.length,
    preset: props.presets.length,
    worldbook: props.worldBooks.length,
    regex: props.regexScripts.length,
    qr: props.quickReplySets.length,
    bank: docs.length,
  };

  const activeChatModel = useMemo(
    () => props.profiles.find((p) => (p.purpose ?? 'chat') === 'chat' && p.enabled)?.model,
    [props.profiles],
  );

  const workbenchCounts = useMemo(
    () => ({
      cards: props.cards.length,
      worldBooks: props.worldBooks.length,
      bankDocs: docs.length,
      presets: props.presets.length,
      regexScripts: props.regexScripts.length,
      quickReplies: props.quickReplySets.length,
      enabledRoutes: props.profiles.filter((p) => p.enabled).length,
      activeChatModel,
      pureTavernDefault,
    }),
    [
      activeChatModel,
      docs.length,
      props.cards.length,
      props.presets.length,
      props.profiles,
      props.quickReplySets.length,
      props.regexScripts.length,
      props.worldBooks.length,
      pureTavernDefault,
    ],
  );

  const settingsBridgeProps: SettingsViewProps = useMemo(
    () => ({
      runtime: props.runtime,
      dataBankStore: props.dataBankStore,
      requestLogStore: props.requestLogStore,
      activeSessionId: props.activeSessionId,
      profileStore: props.profileStore,
      workspace: props.workspace,
      cinemaStore: props.cinemaStore,
      appPreferencesStore: props.appPreferencesStore,
      profiles: props.profiles,
      books: props.books,
      sessions: props.sessions,
      presets: props.presets,
      cards: props.cards,
      worldBooks: props.worldBooks,
      regexScripts: props.regexScripts,
      quickReplySets: props.quickReplySets,
      globalVars: props.globalVars,
      tavernCompat: props.tavernCompat,
      onUpdateTavernCompat: props.onUpdateTavernCompat,
      onProfilesChanged: props.onProfilesChanged,
      onWorkspaceReload: props.onWorkspaceReload,
      onAppPreferencesChanged: () => setPrefsTick((t) => t + 1),
    }),
    [
      props.activeSessionId,
      props.appPreferencesStore,
      props.books,
      props.cards,
      props.cinemaStore,
      props.dataBankStore,
      props.globalVars,
      props.onProfilesChanged,
      props.onUpdateTavernCompat,
      props.onWorkspaceReload,
      props.presets,
      props.profileStore,
      props.profiles,
      props.quickReplySets,
      props.regexScripts,
      props.requestLogStore,
      props.runtime,
      props.sessions,
      props.tavernCompat,
      props.workspace,
      props.worldBooks,
    ],
  );

  const switchingLocked =
    busy || importing || props.change?.phase === 'writing' || props.change?.phase === 'retrying';

  const scrollMainTop = () => {
    const main = root.current?.closest('main');
    if (main) main.scrollTop = 0;
  };

  useEffect(() => {
    const target = props.navigationTarget;
    if (!target || target.nonce === lastNavNonceRef.current) return;
    lastNavNonceRef.current = target.nonce;
    setViewMode('workbench');
    setNavDir('push');
    setActiveArtifact(target.artifact);
    setError('');
    setNotice('');
    if (target.artifact === 'compass') {
      const sub: CompassTab =
        target.subTab === 'cinema' || target.subTab === 'connect' || target.subTab === 'logs'
          ? target.subTab
          : 'routes';
      setCompassTab(sub);
      setCompassTabNonce((n) => n + 1);
    } else if (target.artifact === 'tuning') {
      const sub: TuningSubTab =
        target.subTab === 'regex' || target.subTab === 'qr' || target.subTab === 'params'
          ? target.subTab
          : 'preset';
      setTuningTab(sub);
    } else if (target.artifact === 'lore') {
      const sub: LoreSubTab = target.subTab === 'bank' ? 'bank' : 'worldbook';
      setLoreTab(sub);
    }
    const main = root.current?.closest('main');
    if (main) main.scrollTop = 0;
    props.onNavigationTargetConsumed?.();
  }, [props.navigationTarget, props.onNavigationTargetConsumed]);

  const changeViewMode = (nextMode: WorkshopViewMode) => {
    if (switchingLocked || nextMode === viewMode) return;
    tactile.select();
    setViewMode(nextMode);
    saveViewMode(nextMode);
    setNavDir('none');
    if (nextMode === 'workbench') {
      setActiveArtifact(null);
    }
    setError('');
    setNotice('');
    scrollMainTop();
  };

  const openArtifact = (id: WorkbenchArtifactId) => {
    if (switchingLocked) return;
    if (id === 'compass') {
      setCompassTab('routes');
      setCompassTabNonce((n) => n + 1);
    }
    setNavDir('push');
    setActiveArtifact(id);
    setError('');
    setNotice('');
    scrollMainTop();
  };

  const closeArtifact = () => {
    if (switchingLocked) return;
    tactile.tap();
    setNavDir('pop');
    setActiveArtifact(null);
    setError('');
    scrollMainTop();
  };

  const change = (id: Shelf) => {
    if (switchingLocked || id === shelf) return;
    tactile.select();
    select(id);
    setError('');
    setNotice('');
    scrollMainTop();
  };

  const handleQuickImportFile = async (file: File) => {
    if (switchingLocked) return;
    setImporting(true);
    setError('');
    try {
      const lower = file.name.toLowerCase();
      const textSample = lower.endsWith('.png') ? undefined : await file.text();
      const target = detectWorkshopImportKind(file.name, textSample);

      if (target === 'card') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const card = parseCharacterCardBytes(file.name, bytes);
        const ok = await write(
          'card',
          () => props.workspace.saveCharacterCard(card),
          `已收入角色卡「${card.name}」`,
        );
        if (ok) {
          setNavDir('push');
          setActiveArtifact('cards');
        }
      } else if (target === 'worldbook' && textSample !== undefined) {
        const wb = parseWorldBookJson(textSample, file.name.replace(/\.json$/i, ''));
        const ok = await write(
          'worldbook',
          () => props.workspace.saveWorldBook(wb),
          `已收入世界书「${wb.name}」`,
        );
        if (ok) {
          setLoreTab('worldbook');
          setNavDir('push');
          setActiveArtifact('lore');
        }
      } else if (target === 'plugin' && textSample !== undefined && props.onSavePlugin) {
        const imported = importTavernPluginText(textSample, file.name);
        for (const p of imported) {
          await props.onSavePlugin(p);
        }
        setNotice(`已全局安装 ${imported.length} 个插件/脚本`);
        setNavDir('push');
        setActiveArtifact('extensions');
      } else if (target === 'preset' && textSample !== undefined) {
        const preset = parseTavernPresetJson(textSample, file.name.replace(/\.json$/i, ''));
        const ok = await write(
          'preset',
          () => props.workspace.savePreset(preset),
          `已收入预设「${preset.name}」`,
        );
        if (ok) {
          setTuningTab('preset');
          setNavDir('push');
          setActiveArtifact('tuning');
        }
      } else if (target === 'regex' && textSample !== undefined) {
        const list = parseRegexScriptsJson(textSample);
        const ok = await write(
          'regex',
          async () => {
            for (const rule of list) {
              await props.workspace.saveRegexScript(rule);
            }
          },
          `已收入 ${list.length} 条正则规则`,
        );
        if (ok) {
          setTuningTab('regex');
          setNavDir('push');
          setActiveArtifact('tuning');
        }
      } else if (target === 'qr' && textSample !== undefined) {
        const qr = parseQuickReplySetJson(textSample, file.name.replace(/\.json$/i, ''));
        const ok = await write(
          'qr',
          () => props.workspace.saveQuickReplySet(qr),
          `已收入快捷回复「${qr.name}」`,
        );
        if (ok) {
          setTuningTab('qr');
          setNavDir('push');
          setActiveArtifact('tuning');
        }
      } else {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = parseDataBankFile(file.name, bytes);
        const ok = await write(
          'bank',
          () => props.dataBankStore.saveDocument(doc),
          `已收入资料「${doc.title}」`,
        );
        if (ok) {
          setLoreTab('bank');
          setNavDir('push');
          setActiveArtifact('lore');
        }
      }
    } catch {
      setError('未能识别该本地文件格式，可进入对应器物分区手动导入。未发出网络请求。');
    } finally {
      setImporting(false);
    }
  };

  const renderShelfBody = (targetShelf: Shelf) => {
    const TargetView = views[targetShelf];
    const targetMissing =
      targetShelf === 'bank' ? undefined : props.workspace.missingRecords(targetShelf);
    return (
      <>
        {targetMissing && targetMissing.size > 0 && (
          <div role="alert" className="wk-alert" data-testid="missing-workshop">
            {Array.from(targetMissing.values()).join('、')} 暂不可读，已保留原件。请检查本机存储。
            <button
              className="ub-btn"
              disabled={busy}
              onClick={() =>
                void refresh(targetShelf).catch(() => setError('列表读取失败，请稍后重试。'))
              }
            >
              重新读取
            </button>
          </div>
        )}
        {targetShelf === 'bank' && bankState !== 'ready' ? (
          bankState === 'loading' ? (
            <p>正在读取资料…</p>
          ) : (
            <div className="wk-alert" role="alert">
              资料库读取失败，其他分区仍可使用。
              <button className="ub-btn" onClick={reloadBank}>
                重新读取
              </button>
            </div>
          )
        ) : (
          <TargetView />
        )}
      </>
    );
  };

  const activeSpec = activeArtifact ? WORKBENCH_ARTIFACTS[activeArtifact] : null;
  const collapsedTrailingLabel =
    viewMode === 'list'
      ? shelves[shelf]
      : activeSpec
        ? activeSpec.moduleTitle
        : '工坊总览';

  return (
    <Studio.Provider value={state}>
      <div
        className={`wk wk-hub ${viewMode === 'workbench' ? 'is-workbench-mode' : 'is-list-mode'}`}
        ref={root}
        data-testid="tavern-workshop"
        data-workshop-mode={viewMode}
        data-active-artifact={activeArtifact ?? ''}
        onClickCapture={(event) => {
          // WebKit does not normally focus tapped buttons. Capture the actual
          // invoker before a portal mounts so closing it restores keyboard focus.
          const button = event.target instanceof Element ? event.target.closest('button') : null;
          if (button && !button.disabled && document.activeElement !== button)
            button.focus({ preventScroll: true });
        }}
      >
        <CollapsibleHeader
          title="酒馆工坊"
          headingLevel={2}
          testId="workshop-collapsible-header"
          subtitle={
            <span className="wk-head-sub">
              {counts.card} 卡 · {counts.worldbook} 世界书 · {counts.preset} 预设
            </span>
          }
          collapsedTrailing={
            <span className="wk-head-sub">{collapsedTrailingLabel}</span>
          }
          actions={
            <div className="wk-header-controls">
              <div
                ref={modeToggleRef}
                role="group"
                aria-label="工坊视图切换"
                className="wk-mode-toggle"
                data-testid="workshop-view-toggle"
                data-sliding-ready={modePill.ready ? 'true' : 'false'}
              >
                {modePill.ready && (
                  <span
                    aria-hidden="true"
                    className="ub-seg-pill wk-mode-toggle-pill"
                    style={{
                      width: `${modePill.width}px`,
                      height: `${modePill.height}px`,
                      transform: `translate3d(${modePill.x}px, ${modePill.y}px, 0)`,
                    }}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={viewMode === 'workbench'}
                  data-testid="workshop-view-workbench"
                  disabled={switchingLocked}
                  onClick={() => changeViewMode('workbench')}
                >
                  总览
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  data-testid="workshop-view-list"
                  disabled={switchingLocked}
                  onClick={() => changeViewMode('list')}
                >
                  清单
                </button>
              </div>
              <button
                type="button"
                className="wk-vars-btn"
                data-testid="workshop-vars"
                disabled={state.busy}
                onClick={() => {
                  tactile.tap();
                  setError('');
                  openVariables(true);
                }}
              >
                <Glyph name="vars" size={15} />
                <span>全局变量</span>
                {Object.keys(props.globalVars).length > 0 && (
                  <em className="wk-vars-count">{Object.keys(props.globalVars).length}</em>
                )}
              </button>
            </div>
          }
        />

        {notice && (
          <div className="wk-notice" role="status" data-testid="tavern-notice">
            <Glyph name="check" />
            {notice}
          </div>
        )}

        {viewMode === 'workbench' ? (
          activeArtifact === null ? (
            <div className={navDir === 'pop' ? 'ub-pop-back-enter' : ''}>
              {error && (
                <div role="alert" className="wk-alert" style={{ marginBottom: 14 }}>
                  {error}
                </div>
              )}
              <TavernBentoHub
                cards={props.cards.map((c) => ({
                  id: c.id,
                  name: c.name,
                  specVersion: c.specVersion,
                  avatarDataUrl: c.avatarDataUrl,
                }))}
                counts={workbenchCounts}
                onOpenArtifact={openArtifact}
                onQuickImportFile={handleQuickImportFile}
                importing={importing}
                busy={state.busy}
              />
            </div>
          ) : (
            <section
              className={`wk-module-stage ${navDir === 'push' ? 'ub-push-enter' : ''}`}
              data-testid={`workshop-module-${activeArtifact}`}
              aria-label={activeSpec?.moduleTitle}
            >
              <div className="wk-module-bar ub-yue-paper">
                <button
                  type="button"
                  className="wk-module-back"
                  data-testid="btn-workbench-back"
                  disabled={switchingLocked}
                  onClick={closeArtifact}
                >
                  <Glyph name="back" size={16} />
                  <span>返回工坊</span>
                </button>
                {activeSpec && (
                  <div className="wk-module-heading">
                    <YueSealBadge tone={activeSpec.sealTone} size={32} selected>
                      <Glyph
                        name={
                          activeArtifact === 'cards'
                            ? 'card'
                            : activeArtifact === 'lore'
                              ? 'worldbook'
                              : activeArtifact === 'tuning'
                                ? 'preset'
                                : activeArtifact === 'extensions'
                                  ? 'scan'
                                  : 'pin'
                        }
                        size={15}
                      />
                    </YueSealBadge>
                    <div className="wk-module-heading-text">
                      <h3>{activeSpec.moduleTitle}</h3>
                      <small>{activeSpec.name}</small>
                    </div>
                  </div>
                )}
              </div>

              {activeArtifact === 'cards' && (
                <div className="wk-page">{renderShelfBody('card')}</div>
              )}

              {activeArtifact === 'lore' && (
                <div className="wk-page">
                  <div className="wk-module-subnav">
                    <SlidingSegmented<LoreSubTab>
                      label="典籍与资料切换"
                      value={loreTab}
                      options={[
                        {
                          value: 'worldbook',
                          label: `世界书 (${counts.worldbook})`,
                          testId: 'lore-subtab-worldbook',
                        },
                        {
                          value: 'bank',
                          label: `参考资料库 (${bankState === 'ready' ? counts.bank : '…'})`,
                          testId: 'lore-subtab-bank',
                        },
                      ]}
                      onChange={(next) => {
                        setLoreTab(next);
                        setError('');
                      }}
                    />
                  </div>
                  {renderShelfBody(loreTab)}
                </div>
              )}

              {activeArtifact === 'tuning' && (
                <div className="wk-page">
                  <div className="wk-module-subnav">
                    <SlidingSegmented<TuningSubTab>
                      label="调律与规则切换"
                      value={tuningTab}
                      options={[
                        { value: 'preset', label: '预设', testId: 'tuning-subtab-preset' },
                        { value: 'regex', label: '正则', testId: 'tuning-subtab-regex' },
                        { value: 'qr', label: '快捷回复', testId: 'tuning-subtab-qr' },
                        { value: 'params', label: '采样参数', testId: 'tuning-subtab-params' },
                      ]}
                      onChange={(next) => {
                        setTuningTab(next);
                        setError('');
                      }}
                    />
                  </div>
                  {tuningTab === 'params' ? (
                    <div className="prefs wk-settings-embed" data-testid="workshop-tuning-params-host">
                      <TextParameters {...settingsBridgeProps} />
                    </div>
                  ) : (
                    renderShelfBody(tuningTab)
                  )}
                </div>
              )}

              {activeArtifact === 'extensions' && (
                <TavernExtensionsCenter
                  settingsProps={settingsBridgeProps}
                  installedPlugins={props.installedPlugins}
                  extensionSettings={props.tavernExtensionSettings}
                  virtualStorage={props.tavernVirtualStorage}
                  onSaveExtensionSettings={props.onSaveExtensionSettings}
                  onSaveVirtualStorage={props.onSaveVirtualStorage}
                  customTasks={props.customTasks}
                  xiaobaiPrefs={props.xiaobaiPrefs}
                  runtimeLogs={props.runtimeLogs}
                  taskRunLogs={props.taskRunLogs}
                  onSavePlugin={props.onSavePlugin}
                  onDeletePlugin={props.onDeletePlugin}
                  onSaveTask={props.onSaveTask}
                  onDeleteTask={props.onDeleteTask}
                  onUpdateXiaobaiPrefs={props.onUpdateXiaobaiPrefs}
                  onRunTask={props.onRunTask}
                  onClearLogs={props.onClearRuntimeLogs}
                />
              )}

              {activeArtifact === 'compass' && (
                <TavernCompassStudio
                  settingsProps={settingsBridgeProps}
                  initialTab={compassTab}
                  tabNonce={compassTabNonce}
                />
              )}
            </section>
          )
        ) : (
          <>
            <div
              ref={shelvesRef}
              role="tablist"
              aria-label="工坊分区"
              className="wk-shelves"
              data-sliding-ready={shelfPill.ready ? 'true' : 'false'}
            >
              {shelfPill.ready && (
                <span
                  aria-hidden="true"
                  className="ub-seg-pill wk-shelves-pill"
                  style={{
                    width: `${shelfPill.width}px`,
                    height: `${shelfPill.height}px`,
                    transform: `translate3d(${shelfPill.x}px, ${shelfPill.y}px, 0)`,
                  }}
                />
              )}
              {sections.map((id, index) => (
                <button
                  role="tab"
                  aria-selected={id === shelf}
                  aria-controls="workshop-page"
                  tabIndex={id === shelf ? 0 : -1}
                  id={'workshop-tab-' + id}
                  data-testid={'workshop-' + id}
                  key={id}
                  aria-label={shelves[id]}
                  aria-disabled={switchingLocked}
                  onClick={() => change(id)}
                  onKeyDown={(event) => {
                    if (switchingLocked) return;
                    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                    if (!step && event.key !== 'Home' && event.key !== 'End') return;
                    event.preventDefault();
                    const next =
                      sections[
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? sections.length - 1
                            : (index + step + sections.length) % sections.length
                      ];
                    change(next);
                    document.getElementById('workshop-tab-' + next)?.focus({ preventScroll: true });
                  }}
                >
                  <Glyph name={id} />
                  {shelves[id]}
                  <small>{id === 'bank' && bankState !== 'ready' ? '…' : counts[id]}</small>
                </button>
              ))}
            </div>
            <section
              id="workshop-page"
              role="tabpanel"
              aria-labelledby={'workshop-tab-' + shelf}
              className="wk-page"
            >
              {renderShelfBody(shelf)}
            </section>
          </>
        )}

        {variables && <GlobalVariables close={() => openVariables(false)} />}
      </div>
    </Studio.Provider>
  );
}
