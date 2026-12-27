/**
 * SettingsView — Streamlined "书斋设置" Sanctuary (Clean Editorial Split & Paper Swatch Selector).
 *
 * Structure:
 * 1. CollapsibleHeader ("书斋设置", generous breathing space, frosted sticky eyebrow on scroll).
 * 2. Compact 3-Realm Paper Swatch Quick Bar (mobile root only, zero duplicate desktop chrome).
 * 3. YueJing-inspired "今日展卷记录" Hourglass Medallion Card driven by real `ReadingTimeStore`.
 * 4. 4 Focused Global Control Modules with `YueSealBadge` + `YuePaper` specular rim:
 *    - 书斋外观与光影 (`settings-appearance`)
 *    - 阅读与空间手感 (`settings-reading-craft`)
 *    - 密钥保险箱与开放归档 (`settings-vault-archive`)
 *    - 本机诊断与关于 (`settings-diagnostics`)
 * 5. Dedicated "酒馆工坊 · 模型与创作配置" Shortcut Card (1-tap deep-link into workshop modules).
 * 6. Quiet archival colophon (`UnboundMark` + local-first privacy oath).
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import type { ModelProfile, ModelProfileStore } from '@core/ai/modelProfiles.js';
import type { BookRecord } from '@core/books/bookStore.js';
import {
  DEFAULT_READER_PREFERENCES,
  getReaderPaperTheme,
  ReaderPreferencesStore,
  type ReaderPreferences,
} from '@core/books/readerPreferences.js';
import {
  type ReadingTimeLedgerData,
  type ReadingTimeStore,
} from '@core/books/readingTimeLedger.js';
import type { AppRuntimePorts, SecretVaultInfo } from '@core/ports/index.js';
import type { SyncSessionController } from '@core/sync/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { WorkbenchArtifactId } from '@core/tavern/workbench3dLogic.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import {
  formatStorageBytes,
  type AppPreferencesStore,
  type TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import type { CinemaGalleryStore } from '@core/theater/cinemaDirector.js';
import type { DataBankStore } from '@core/theater/dataBank.js';
import type { RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import {
  formatReadingHourglass,
  SETTINGS_PRIMARY_SECTIONS,
  type SettingsPrimarySectionId,
} from '@core/theme/settingsSanctuaryLogic.js';
import { BUILTIN_THEME_ORDER, BUILTIN_THEMES, type BuiltinThemeId } from '@core/theme/tokens.js';
import { UnboundMark } from '@ui/components/UnboundMark.js';
import { CollapsibleHeader, YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import { version } from '../../../package.json';
import { Advanced } from './Advanced.js';
import { Appearance } from './Appearance.js';
import { ReadingAndCraftSettings } from './ReadingAndCraftSettings.js';
import { Ink } from './SettingsTools.js';
import { VaultAndArchiveSettings } from './VaultAndArchiveSettings.js';
import './settings.css';

export interface SettingsViewProps {
  runtime: AppRuntimePorts;
  dataBankStore: DataBankStore;
  requestLogStore?: RequestLogStore;
  activeSessionId?: string | null;
  profileStore: ModelProfileStore;
  workspace: TavernWorkspaceStore;
  cinemaStore: CinemaGalleryStore;
  appPreferencesStore: AppPreferencesStore;
  readingTimeStore?: ReadingTimeStore;
  isDesktop?: boolean;
  profiles: ModelProfile[];
  books: BookRecord[];
  sessions: TheaterSession[];
  presets: TavernPreset[];
  cards: TavernCharacterCard[];
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  quickReplySets: QuickReplySet[];
  globalVars: Record<string, string>;
  tavernCompat?: TavernCompatPreferences;
  onUpdateTavernCompat?: (patch: Partial<TavernCompatPreferences>) => Promise<TavernCompatPreferences>;
  onProfilesChanged: () => Promise<void>;
  onWorkspaceReload: () => Promise<void>;
  onBooksReload?: () => Promise<void>;
  onAppPreferencesChanged?: () => void;
  onOpenWorkshop?: (artifact: WorkbenchArtifactId, subTab?: string) => void;
  syncController?: SyncSessionController;
}

const EMPTY_LEDGER: ReadingTimeLedgerData = {
  totalSeconds: 0,
  byDay: {},
  byBook: {},
  updatedAt: 0,
};

function vaultLabel(kind?: SecretVaultInfo['backendKind']): string {
  switch (kind) {
    case 'ios-keychain':
      return 'iOS Keychain';
    case 'android-keystore':
      return 'Android KeyStore';
    case 'windows-credential-manager':
      return 'Windows 凭据库';
    case 'web-dev-isolated':
      return '开发态隔离库';
    default:
      return '安全密钥库';
  }
}

function prefs3dLabel(mode: 'full' | 'lite'): string {
  return mode === 'lite' ? '轻量静雅' : '精雕 3D';
}

export function SettingsView(props: SettingsViewProps) {
  const [page, select] = useState<SettingsPrimarySectionId | null>(null);
  const [navDir, setNavDir] = useState<'none' | 'push' | 'pop'>('none');
  const [prefsTick, setPrefsTick] = useState(0);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPreferences>(DEFAULT_READER_PREFERENCES);
  const [readingLedger, setReadingLedger] = useState<ReadingTimeLedgerData>(EMPTY_LEDGER);
  const [galleryStats, setGalleryStats] = useState<{ count: number; bytes: number }>({
    count: 0,
    bytes: 0,
  });
  const [vaultInfo, setVaultInfo] = useState<SecretVaultInfo>();

  const content = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLButtonElement | null>(null);
  const restoreByKeyboard = useRef(false);
  const { presetId, setPresetId, tokens, persistenceProblem } = useTheme();
  const { prefs: feedbackPrefs } = useFeedback();

  const readerPrefsStore = useMemo(
    () => new ReaderPreferencesStore(props.runtime.storage),
    [props.runtime.storage],
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([
      readerPrefsStore.load().catch(() => DEFAULT_READER_PREFERENCES),
      props.readingTimeStore?.load().catch(() => EMPTY_LEDGER) ?? Promise.resolve(EMPTY_LEDGER),
      props.cinemaStore.listShots().catch(() => []),
      props.runtime.vault.getInfo().catch(() => undefined),
    ]).then(([rd, ledger, shots, vInfo]) => {
      if (!alive) return;
      setReaderPrefs(rd);
      setReadingLedger(ledger);
      setGalleryStats({
        count: shots.length,
        bytes: shots.reduce((sum, s) => sum + (s.byteSize || 0), 0),
      });
      if (vInfo) setVaultInfo(vInfo);
    });
    return () => {
      alive = false;
    };
  }, [props.cinemaStore, props.readingTimeStore, props.runtime.vault, readerPrefsStore, prefsTick]);

  const active: SettingsPrimarySectionId = page ?? 'appearance';
  const activeSpec =
    SETTINGS_PRIMARY_SECTIONS.find((s) => s.id === active) ?? SETTINGS_PRIMARY_SECTIONS[0];

  const chatRoute = props.profiles.find((p) => (p.purpose ?? 'chat') === 'chat' && p.enabled);
  const imageRoute = props.profiles.find((p) => p.purpose === 'image' && p.enabled);
  const bookBytes = props.books.reduce((sum, b) => sum + (b.fileSize || 0), 0);
  const totalBytes = bookBytes + galleryStats.bytes;
  const enabledRulesCount =
    props.worldBooks.filter((w) => w.enabled).length +
    props.regexScripts.filter((r) => !r.disabled).length;
  const readerPaper = getReaderPaperTheme(readerPrefs.themeId);
  const hourglass = useMemo(() => formatReadingHourglass(readingLedger), [readingLedger]);

  const summaries: Record<SettingsPrimarySectionId, string> = {
    appearance: `${tokens.name} · ${tokens.readingFontSizePx}px · 圆角 ${tokens.radiusCardPx}`,
    'reading-craft': `${readerPaper.name} ${readerPrefs.fontSizePx}px · ${prefs3dLabel(feedbackPrefs.sanctuary3dMode)}${feedbackPrefs.reducedMotion ? ' · 减动效' : ''}`,
    'vault-archive': `${vaultLabel(vaultInfo?.backendKind)} · ${props.sessions.length} 局存档 · 阅境互通`,
    diagnostics: `${props.books.length} 册藏书 · ${formatStorageBytes(totalBytes)} · v${version}`,
  };

  const workshopSummary = chatRoute
    ? `主力 ${chatRoute.model}${imageRoute ? ' · 生图 ' + imageRoute.model : ''}`
    : `模型路由、采样参数与酒馆规则 · ${props.presets.length} 预设 / ${enabledRulesCount} 规则`;

  useLayoutEffect(() => {
    const main = content.current?.closest('main');
    if (main) main.scrollTop = 0;
    if (page) {
      content.current?.focus({ preventScroll: true });
    } else if (restoreByKeyboard.current) {
      restoreByKeyboard.current = false;
      restore.current?.focus({ preventScroll: true });
    }
  }, [page]);

  const handlePrefsChanged = () => {
    setPrefsTick((n) => n + 1);
    props.onAppPreferencesChanged?.();
  };

  const handleSelectQuickTheme = (id: BuiltinThemeId) => {
    if (id !== presetId) {
      tactile.jadeChime();
      setPresetId(id);
    } else {
      tactile.tap();
    }
  };

  return (
    <div
      className="ub-container prefs"
      data-detail={!!page}
      data-nav-dir={navDir}
      data-testid="settings-root"
    >
      <div className={`pref-index ${!page && navDir === 'pop' ? 'ub-pop-back-enter' : ''}`}>
        <CollapsibleHeader
          title="书斋设置"
          subtitle="三境光影 · 空间手感与本机总控"
          testId="settings-collapsible-header"
          mobileOnlySticky
          collapsedTrailing={<span className="pref-version-pill ub-mono">v{version}</span>}
          actions={<span className="pref-version-pill ub-mono">v{version}</span>}
        />

        {/* 1. Sleek Single-Layer 3-Realm Glazed Swatch Selector (mobile / single-column root only; zero nested boxes) */}
        <section
          className="pref-realm-strip ub-yue-paper"
          aria-label="三境外观切换"
          data-testid="settings-realm-strip"
          data-active-realm={presetId}
        >
          <div className="pref-realm-strip-head">
            <span className="pref-realm-strip-kicker">三境光影</span>
            <small className="pref-realm-strip-active">
              {tokens.name} · {tokens.subtitle.split(' · ')[0]}
            </small>
          </div>
          <div className="pref-realm-pills" role="group" aria-label="快捷切换三境主题">
            {BUILTIN_THEME_ORDER.map((id) => {
              const swatch = BUILTIN_THEMES[id];
              const selected = id === presetId;
              return (
                <button
                  key={id}
                  type="button"
                  className={`pref-realm-pill ${selected ? 'is-selected' : ''}`}
                  data-testid={`settings-quick-realm-${id}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectQuickTheme(id)}
                >
                  <span
                    className="pref-realm-orb"
                    style={{
                      background: swatch.bgCanvas,
                      borderColor: selected ? swatch.accentPrimary : swatch.borderStrong,
                    }}
                    aria-hidden="true"
                  >
                    <i
                      className="pref-realm-orb-core"
                      style={{ background: swatch.accentPrimary }}
                    />
                  </span>
                  <span className="pref-realm-copy">
                    <strong className="pref-realm-name">{swatch.name}</strong>
                    <small className="pref-realm-sub">{swatch.subtitle.split(' · ')[0]}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. YueJing-Aligned "今日展卷记录" Precision Hourglass Medallion Card */}
        <section
          className="pref-hourglass ub-yue-paper"
          aria-label="今日展卷记录"
          data-testid="settings-reading-hourglass"
          data-has-activity={hourglass.hasTodayActivity ? 'true' : 'false'}
        >
          <div className="pref-hourglass-medallion" aria-hidden="true">
            <span className="pref-hourglass-ring" />
            <Ink name="hourglass" size={19} />
          </div>
          <div className="pref-hourglass-copy">
            <span className="pref-hourglass-kicker">今日展卷记录</span>
            <strong className="pref-hourglass-headline" data-testid="settings-hourglass-headline">
              {hourglass.headline}
            </strong>
            <small className="pref-hourglass-subline">{hourglass.subline}</small>
            <div className="pref-hourglass-stats">
              <span>
                <b>{props.books.length}</b> 册藏书
              </span>
              <span>
                <b>{props.sessions.length}</b> 局剧场
              </span>
              <span>
                <b>{galleryStats.count}</b> 画廊
              </span>
              <span className="ub-mono">{formatStorageBytes(totalBytes)}</span>
            </div>
          </div>
          <span
            className={`pref-hourglass-seal-dot ${hourglass.hasTodayActivity ? 'is-lit' : ''}`}
            aria-hidden="true"
          />
        </section>

        {/* 3. YueJing-Aligned 4 Primary Global App Control Modules */}
        <nav aria-label="书斋设置目录" className="pref-nav-groups" data-testid="settings-primary-list">
          <div className="pref-nav-group">
            <span className="pref-nav-group-label">书斋总控</span>
            <div className="pref-nav-card ub-yue-paper">
              {SETTINGS_PRIMARY_SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  aria-current={active === sec.id ? 'page' : undefined}
                  data-testid={sec.testId}
                  onClick={(e) => {
                    tactile.tap();
                    restore.current = e.currentTarget;
                    setNavDir('push');
                    select(sec.id);
                  }}
                >
                  <YueSealBadge
                    tone={sec.tone}
                    selected={active === sec.id}
                    size={36}
                    testId={`settings-seal-${sec.id}`}
                  >
                    <Ink name={sec.id} size={17} />
                  </YueSealBadge>
                  <span className="pref-nav-text">
                    <strong>{sec.title}</strong>
                    <small>{summaries[sec.id]}</small>
                  </span>
                  <Ink name="next" size={14} />
                </button>
              ))}
            </div>
          </div>
        </nav>

        {/* 4. Tavern Workshop Creation & Model Configuration Direct Shortcut Card */}
        {props.onOpenWorkshop && (
          <section
            className="pref-workshop-card ub-yue-paper"
            aria-label="酒馆工坊 · 模型与创作配置"
            data-testid="settings-workshop-shortcut"
          >
            <button
              type="button"
              className="pref-workshop-lead"
              data-testid="settings-go-workshop-compass"
              onClick={() => {
                tactile.select();
                props.onOpenWorkshop?.('compass', 'routes');
              }}
            >
              <YueSealBadge tone="cinnabar" size={38} selected>
                <Ink name="compass" size={18} />
              </YueSealBadge>
              <span className="pref-nav-text">
                <strong>酒馆工坊 · 模型与创作配置</strong>
                <small>{workshopSummary}</small>
              </span>
              <span className="pref-workshop-go">
                直达
                <Ink name="next" size={13} />
              </span>
            </button>
            <div className="pref-workshop-chips" role="group" aria-label="快捷前往工坊模块">
              <button
                type="button"
                className="pref-workshop-chip"
                data-testid="settings-go-workshop-cinema"
                onClick={() => {
                  tactile.select();
                  props.onOpenWorkshop?.('compass', 'cinema');
                }}
              >
                生图导演
              </button>
              <button
                type="button"
                className="pref-workshop-chip"
                data-testid="settings-go-workshop-tuning"
                onClick={() => {
                  tactile.select();
                  props.onOpenWorkshop?.('tuning', 'params');
                }}
              >
                采样参数
              </button>
              <button
                type="button"
                className="pref-workshop-chip"
                data-testid="settings-go-workshop-extensions"
                onClick={() => {
                  tactile.select();
                  props.onOpenWorkshop?.('extensions');
                }}
              >
                酒馆规则与扩展
              </button>
            </div>
          </section>
        )}

        {/* 5. Understated Archival Colophon (inspired by YueJing) */}
        <footer className="pref-colophon" aria-label="未完版权与隐私声明">
          <UnboundMark size={24} />
          <div className="pref-colophon-copy">
            <strong>未完 · 纸墨书斋</strong>
            <small>原书只读保留 · 密钥仅存本机 · 零云端追踪</small>
          </div>
        </footer>

        {persistenceProblem && (
          <p className="pref-error" role="alert">
            {persistenceProblem}
          </p>
        )}
      </div>

      <div
        key={page ? `detail-${page}` : 'detail-default'}
        className={`pref-content ${page && navDir === 'push' ? 'ub-push-enter' : ''}`}
        ref={content}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !e.nativeEvent.isComposing &&
            !window.matchMedia('(min-width: 1080px)').matches
          ) {
            restoreByKeyboard.current = true;
            setNavDir('pop');
            select(null);
          }
        }}
      >
        <header className="pref-title">
          <button
            type="button"
            className="pref-mobile-only pref-quiet"
            data-testid="settings-back"
            aria-label="返回书斋设置"
            onClick={(e) => {
              tactile.tap();
              restoreByKeyboard.current = e.detail === 0;
              setNavDir('pop');
              select(null);
            }}
          >
            <Ink name="back" size={20} />
          </button>
          <h2 className="ub-editorial-heading">{activeSpec.title}</h2>
        </header>

        {active === 'appearance' && <Appearance />}
        {active === 'reading-craft' && (
          <ReadingAndCraftSettings {...props} onAppPreferencesChanged={handlePrefsChanged} />
        )}
        {active === 'vault-archive' && (
          <VaultAndArchiveSettings
            {...props}
            vaultInfo={vaultInfo}
            syncController={props.syncController}
            onOpenWorkshop={props.onOpenWorkshop}
          />
        )}
        {active === 'diagnostics' && (
          <Advanced
            runtime={props.runtime}
            requestLogStore={props.requestLogStore}
            sessions={props.sessions}
            activeSessionId={props.activeSessionId}
            booksCount={props.books.length}
            sessionsCount={props.sessions.length}
            galleryCount={galleryStats.count}
            totalBytes={totalBytes}
          />
        )}
      </div>
    </div>
  );
}
