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
import type { AppRuntimePorts, SecretVaultInfo } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import {
  DEFAULT_CINEMA_PREFERENCES,
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  formatStorageBytes,
  type AppPreferencesStore,
  type CinemaDefaultPreferences,
  type TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import { CINEMA_FRAMING, type CinemaGalleryStore } from '@core/theater/cinemaDirector.js';
import type { DataBankStore } from '@core/theater/dataBank.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import { version } from '../../../package.json';
import { Advanced } from './Advanced.js';
import { Appearance } from './Appearance.js';
import { CinemaDirectorSettings } from './CinemaDirectorSettings.js';
import { FeedbackSettings } from './FeedbackSettings.js';
import { ModelRoutes } from './ModelRoutes.js';
import { OpenArchive } from './OpenArchive.js';
import { ReaderDefaultsSettings } from './ReaderDefaultsSettings.js';
import { Ink } from './SettingsTools.js';
import { TavernCompatSettings } from './TavernCompatSettings.js';
import { TextParameters } from './TextParameters.js';
import './settings.css';

export interface SettingsViewProps {
  runtime: AppRuntimePorts;
  dataBankStore: DataBankStore;
  profileStore: ModelProfileStore;
  workspace: TavernWorkspaceStore;
  cinemaStore: CinemaGalleryStore;
  appPreferencesStore: AppPreferencesStore;
  profiles: ModelProfile[];
  books: BookRecord[];
  sessions: TheaterSession[];
  presets: TavernPreset[];
  cards: TavernCharacterCard[];
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  quickReplySets: QuickReplySet[];
  globalVars: Record<string, string>;
  onProfilesChanged: () => Promise<void>;
  onWorkspaceReload: () => Promise<void>;
  onAppPreferencesChanged?: () => void;
}

const labels = {
  appearance: '外观与主题',
  routes: '模型路由',
  'text-params': '文本参数',
  cinema: '生图导演',
  reader: '阅读默认',
  feedback: '触感与声效',
  archive: '开放归档与阅境互通',
  tavern: '酒馆兼容',
  advanced: '高级与诊断',
} as const;

type Page = keyof typeof labels;

const GROUPS: Array<{ id: string; title: string; items: Page[] }> = [
  { id: 'craft', title: '视觉与手感', items: ['appearance', 'reader', 'feedback'] },
  { id: 'ai', title: '模型与导演', items: ['routes', 'text-params', 'cinema'] },
  { id: 'system', title: '生态与系统', items: ['tavern', 'archive', 'advanced'] },
];

function vaultLabel(kind?: SecretVaultInfo['backendKind']): string {
  switch (kind) {
    case 'ios-keychain':
      return 'iOS Keychain';
    case 'android-keystore':
      return 'Android KeyStore';
    case 'web-dev-isolated':
      return '开发态隔离库';
    default:
      return '安全密钥库';
  }
}

export function SettingsView(props: SettingsViewProps) {
  const [page, select] = useState<Page | null>(null);
  const [prefsTick, setPrefsTick] = useState(0);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPreferences>(DEFAULT_READER_PREFERENCES);
  const [cinemaPrefs, setCinemaPrefs] = useState<CinemaDefaultPreferences>(DEFAULT_CINEMA_PREFERENCES);
  const [tavernCompat, setTavernCompat] = useState<TavernCompatPreferences>(
    DEFAULT_TAVERN_COMPAT_PREFERENCES,
  );
  const [galleryStats, setGalleryStats] = useState<{ count: number; bytes: number }>({
    count: 0,
    bytes: 0,
  });
  const [vaultInfo, setVaultInfo] = useState<SecretVaultInfo>();

  const content = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLButtonElement | null>(null);
  const restoreByKeyboard = useRef(false);
  const { tokens, persistenceProblem } = useTheme();
  const { prefs: feedbackPrefs } = useFeedback();

  const readerPrefsStore = useMemo(
    () => new ReaderPreferencesStore(props.runtime.storage),
    [props.runtime.storage],
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([
      readerPrefsStore.load().catch(() => DEFAULT_READER_PREFERENCES),
      props.appPreferencesStore.loadCinemaDefaults().catch(() => DEFAULT_CINEMA_PREFERENCES),
      props.appPreferencesStore.loadTavernCompat().catch(() => DEFAULT_TAVERN_COMPAT_PREFERENCES),
      props.cinemaStore.listShots().catch(() => []),
      props.runtime.vault.getInfo().catch(() => undefined),
    ]).then(([rd, cin, compat, shots, vInfo]) => {
      if (!alive) return;
      setReaderPrefs(rd);
      setCinemaPrefs(cin);
      setTavernCompat(compat);
      setGalleryStats({
        count: shots.length,
        bytes: shots.reduce((sum, s) => sum + (s.byteSize || 0), 0),
      });
      if (vInfo) setVaultInfo(vInfo);
    });
    return () => {
      alive = false;
    };
  }, [props.appPreferencesStore, props.cinemaStore, props.runtime.vault, readerPrefsStore, prefsTick]);

  const active = page ?? 'appearance';
  const chat = props.profiles.find((p) => (p.purpose ?? 'chat') === 'chat' && p.enabled);
  const imageRoute = props.profiles.find((p) => p.purpose === 'image' && p.enabled);
  const primaryPreset = props.presets[0];
  const bookBytes = props.books.reduce((sum, b) => sum + (b.fileSize || 0), 0);
  const totalBytes = bookBytes + galleryStats.bytes;
  const enabledRulesCount =
    props.worldBooks.filter((w) => w.enabled).length +
    props.regexScripts.filter((r) => !r.disabled).length;
  const readerPaper = getReaderPaperTheme(readerPrefs.themeId);

  const presetParamSummary = (() => {
    if (!primaryPreset) return '默认由服务端决定';
    const parts: string[] = [];
    if (primaryPreset.sampling.temperature !== undefined)
      parts.push('T ' + primaryPreset.sampling.temperature);
    if (primaryPreset.sampling.top_p !== undefined) parts.push('P ' + primaryPreset.sampling.top_p);
    if (primaryPreset.sampling.max_tokens !== undefined)
      parts.push('Max ' + primaryPreset.sampling.max_tokens);
    return parts.length ? `${primaryPreset.name} · ${parts.join(' / ')}` : `${primaryPreset.name} · 服务端默认`;
  })();

  const feedbackSummary = feedbackPrefs.reducedMotion
    ? '已开启减少动态 · 无障碍降级'
    : [
        feedbackPrefs.hapticsEnabled ? '触感开' : '触感关',
        feedbackPrefs.soundEnabled ? '微音效开' : '微音效关',
      ].join(' · ');

  const summaries: Record<Page, string> = {
    appearance: `${tokens.name} · ${tokens.readingFontSizePx}px · 圆角 ${tokens.radiusCardPx}`,
    routes: chat
      ? `对话 ${chat.model}${imageRoute ? ' · 生图 ' + imageRoute.model : ''}`
      : '文字、生图与向量路线',
    'text-params': presetParamSummary,
    cinema: `${cinemaPrefs.enabled ? CINEMA_FRAMING[cinemaPrefs.framing].label : '默认关闭'} · ${cinemaPrefs.imageSize}`,
    reader: `${readerPaper.name} · ${readerPrefs.fontSizePx}px · 行距 ${readerPrefs.lineHeight}`,
    feedback: feedbackSummary,
    archive: `${props.books.length} 册书 · ${props.sessions.length} 局 · ${formatStorageBytes(totalBytes)}`,
    tavern: `${tavernCompat.defaultPureTavernMode ? '纯酒馆默认' : '增强可调'} · ${enabledRulesCount} 项规则启用`,
    advanced: `${vaultLabel(vaultInfo?.backendKind)} · v${version}`,
  };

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

  return (
    <div className="ub-container prefs" data-detail={!!page} data-testid="settings-root">
      <div className="pref-index">
        <header className="pref-index-head">
          <h1 className="ub-editorial-heading">设置</h1>
          <span className="pref-version-pill ub-mono">v{version}</span>
        </header>

        {/* Functional Real-Time Status Digest — zero decorative slogans */}
        <section className="pref-digest" aria-label="本机运行摘要" data-testid="settings-live-digest">
          <div className="pref-digest-item">
            <span
              className="pref-digest-bead"
              style={{ background: tokens.bgCanvas, borderColor: tokens.accentPrimary }}
              aria-hidden="true"
            >
              <i style={{ background: tokens.accentPrimary }} />
            </span>
            <div className="pref-digest-copy">
              <strong>
                {tokens.name} · {tokens.readingFontSizePx}px
              </strong>
              <small>{chat ? chat.model : '未设主力对话模型'}</small>
            </div>
          </div>
          <div className="pref-digest-metrics">
            <span>
              <b>{props.books.length}</b> 藏书
            </span>
            <span>
              <b>{props.sessions.length}</b> 剧场
            </span>
            <span>
              <b>{galleryStats.count}</b> 画廊
            </span>
            <span className="ub-mono">{formatStorageBytes(totalBytes)}</span>
          </div>
        </section>

        <nav aria-label="设置目录" className="pref-nav-groups">
          {GROUPS.map((group) => (
            <div className="pref-nav-group" key={group.id}>
              <span className="pref-nav-group-label">{group.title}</span>
              <div className="pref-nav-card">
                {group.items.map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-current={active === key ? 'page' : undefined}
                    data-testid={'settings-' + key}
                    onClick={(e) => {
                      tactile.tap();
                      restore.current = e.currentTarget;
                      select(key);
                    }}
                  >
                    <span className="pref-nav-badge" data-kind={key}>
                      <Ink name={key} size={17} />
                    </span>
                    <span className="pref-nav-text">
                      <strong>{labels[key]}</strong>
                      <small>{summaries[key]}</small>
                    </span>
                    <Ink name="next" size={14} />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {persistenceProblem && (
          <p className="pref-error" role="alert">
            {persistenceProblem}
          </p>
        )}
      </div>

      <div
        className="pref-content"
        ref={content}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !e.nativeEvent.isComposing &&
            !window.matchMedia('(min-width: 900px)').matches
          ) {
            restoreByKeyboard.current = true;
            select(null);
          }
        }}
      >
        <header className="pref-title">
          <button
            type="button"
            className="pref-mobile-only pref-quiet"
            data-testid="settings-back"
            aria-label="返回设置目录"
            onClick={(e) => {
              tactile.tap();
              restoreByKeyboard.current = e.detail === 0;
              select(null);
            }}
          >
            <Ink name="back" size={20} />
          </button>
          <h2 className="ub-editorial-heading">{labels[active]}</h2>
        </header>

        {active === 'appearance' && <Appearance />}
        {active === 'routes' && <ModelRoutes {...props} />}
        {active === 'text-params' && <TextParameters {...props} />}
        {active === 'cinema' && (
          <CinemaDirectorSettings {...props} onAppPreferencesChanged={handlePrefsChanged} />
        )}
        {active === 'reader' && (
          <ReaderDefaultsSettings {...props} onAppPreferencesChanged={handlePrefsChanged} />
        )}
        {active === 'feedback' && <FeedbackSettings />}
        {active === 'archive' && <OpenArchive {...props} />}
        {active === 'tavern' && (
          <TavernCompatSettings {...props} onAppPreferencesChanged={handlePrefsChanged} />
        )}
        {active === 'advanced' && <Advanced runtime={props.runtime} />}
      </div>
    </div>
  );
}
