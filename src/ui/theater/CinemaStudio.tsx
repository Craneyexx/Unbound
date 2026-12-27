import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ModelProfile, ModelProfileStore } from '@core/ai/modelProfiles.js';
import type { StoragePort, StreamHttpHandle, StreamHttpPort } from '@core/ports/index.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import {
  describeAppearanceCompact,
  describeAppearanceLock,
  type CastDossier,
} from '@core/theater/castDossier.js';
import {
  CINEMA_FRAMING,
  CINEMA_SCOPE_META,
  DEFAULT_CINEMA_CONFIG,
  CinemaError,
  buildCinemaImageBody,
  buildCinemaRetakeComposition,
  buildDirectedRetakePrompt,
  buildZeroOocDirectorBrief,
  cinemaImageMime,
  cinemaSourceOptions,
  cinemaTurnVersion,
  deriveOpenAIImagesUrl,
  findUnportraitedCastQueue,
  formatCinemaLocationText,
  generateDirectorImageBytes,
  portraitCameraSettings,
  resolveCinemaImageProfile,
  withCinemaLocation,
  withoutCinemaLocation,
  type CinemaDirectorConfig,
  type CinemaFraming,
  type CinemaGalleryStore,
  type CinemaRetakeAction,
  type CinemaScope,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import {
  BUILTIN_IMAGE_STYLE_PRESETS,
  findImageStylePreset,
  ImageStylePresetStore,
  type ImageStylePreset,
} from '@core/theater/imageStylePresets.js';
import {
  inferWorldVisualGenre,
  projectSessionVisualSheets,
} from '@core/theater/visualConsistency.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { compressImageBytesForGallery } from '@ui/utils/imageCompress.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { CinemaIcon, ShotButton, ShotPicture, cinemaReelKey, shotCaption } from './CinemaMedia.js';
import { CinemaRetakeSheet } from './CinemaRetakeSheet.js';
import './cinemaStudio.css';
import './cinema7c.css';

export { InlineShots } from './CinemaMedia.js';

type ShootTarget =
  | { kind: 'scene'; turnId: string }
  | { kind: 'inline-tag'; turnId: string; tagIndex: number; tagPrompt: string }
  | { kind: 'portrait'; castId: string }
  | { kind: 'retake'; shotId: string };

export type CinemaTarget =
  | ShootTarget
  | { kind: 'settings'; returnTo?: ShootTarget }
  | { kind: 'gallery' }
  | { kind: 'lightbox'; shotId: string };

interface StudioProps {
  session: TheaterSession;
  save: (session: TheaterSession) => Promise<void>;
  target: CinemaTarget;
  store: CinemaGalleryStore;
  storage: StoragePort;
  profiles: ModelProfile[];
  profileStore: ModelProfileStore;
  http: StreamHttpPort;
  shots: CinemaShotRecord[];
  getDisplayText: (turn: ChatTurnMessage) => string;
  onRefresh: () => Promise<void>;
  onTarget: (next: CinemaTarget) => void;
  onOpenVisualAnchor?: () => void;
  onCaptured: () => void;
  onSettings: () => void;
  onDirtyChange?: (value: boolean) => void;
}

function useStudioGuard(
  onDirtyChange: StudioProps['onDirtyChange'],
  dirty: boolean,
  active = true,
) {
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    report.current?.(dirty);
    return () => report.current?.(false);
  }, [dirty, active]);
  const leave = (navigate: () => void, alsoDiscardShot = false) => {
    if (dirty || alsoDiscardShot) {
      setPendingNav(() => navigate);
      return;
    }
    report.current?.(false);
    navigate();
  };
  const confirmBar = pendingNav ? (
    <div className="st-notice" role="alertdialog" aria-label="确认离开摄影棚">
      <p>放弃尚未保存的摄影棚修改？</p>
      <div className="st-row">
        <button type="button" className="ub-btn ub-btn-ghost" onClick={() => setPendingNav(null)}>
          继续编辑
        </button>
        <button
          type="button"
          className="ub-btn st-danger"
          data-testid="btn-confirm-cinema-leave"
          onClick={() => {
            const goNext = pendingNav;
            setPendingNav(null);
            report.current?.(false);
            goNext();
          }}
        >
          放弃并离开
        </button>
      </div>
    </div>
  ) : null;
  return { leave, confirmBar };
}

const FRAME_SIZES = {
  '1024x1024': '方幅',
  '1024x1792': '竖幅',
  '1792x1024': '横幅',
};

function settingsFor(session: TheaterSession): CinemaDirectorConfig {
  return { ...DEFAULT_CINEMA_CONFIG, ...session.cinemaConfig };
}

function locationText(config: CinemaDirectorConfig) {
  const found = config.locations?.find((place) => place.id === config.selectedLocationId);
  return found ? formatCinemaLocationText(found) : '';
}

function PortraitQueueStrip({
  session,
  shots,
  onShootPortrait,
  onDismiss,
}: {
  session: TheaterSession;
  shots: readonly CinemaShotRecord[];
  onShootPortrait: (castId: string) => void;
  onDismiss: (castId: string) => void;
}) {
  const queue = useMemo(
    () =>
      findUnportraitedCastQueue(
        session.castDossiers,
        shots,
        session.cinemaConfig?.dismissedPortraitQueueIds,
      ),
    [session.castDossiers, session.cinemaConfig?.dismissedPortraitQueueIds, shots],
  );
  if (queue.length === 0) return null;
  return (
    <section className="ub-cin-queue" data-testid="cinema-portrait-queue">
      <div className="ub-cin-queue-head">
        <strong>待定妆人物（{queue.length}）</strong>
        <small>仅在点开拍摄后手动生成，绝不自动扣费</small>
      </div>
      <div className="ub-cin-queue-row">
        {queue.map((person) => (
          <div key={person.id} className="ub-cin-queue-card" data-testid={`portrait-queue-item-${person.id}`}>
            <div className="ub-cin-queue-person">
              <span className="ub-cin-queue-seal" aria-hidden="true">
                {person.name.trim().slice(0, 1) || '人'}
              </span>
              <div className="ub-cin-queue-meta">
                <strong>{person.name}</strong>
                <small>{person.roleTag || (person.presence === 'present' ? '当前在场' : '档案人物')}</small>
              </div>
            </div>
            <div className="ub-cin-queue-btns">
              <button
                type="button"
                className="ub-btn ub-btn-primary"
                data-testid={`btn-queue-shoot-${person.id}`}
                onClick={() => {
                  tactile.select();
                  onShootPortrait(person.id);
                }}
              >
                拍定妆照
              </button>
              <button
                type="button"
                className="ub-cin-link"
                data-testid={`btn-queue-dismiss-${person.id}`}
                onClick={() => {
                  tactile.tap();
                  onDismiss(person.id);
                }}
              >
                暂不需要
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface ConfigFields {
  config: CinemaDirectorConfig;
  onChange: (next: CinemaDirectorConfig) => void;
}

function CameraSelectors({
  config,
  onChange,
  portrait = false,
}: ConfigFields & { portrait?: boolean }) {
  return (
    <div className="ub-cin-selectors">
      <label>
        <span>
          画幅 <span className="ub-cin-resolution">{config.imageSize.replace('x', '×')}</span>
        </span>
        <select
          className="ub-select"
          data-testid="cinema-size"
          value={config.imageSize}
          onChange={(e) =>
            onChange({ ...config, imageSize: e.target.value as CinemaDirectorConfig['imageSize'] })
          }
        >
          {Object.entries(FRAME_SIZES).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
      </label>
      <label>
        景别
        <select
          className="ub-select"
          data-testid="cinema-framing"
          value={config.framing}
          onChange={(e) => onChange({ ...config, framing: e.target.value as CinemaFraming })}
        >
          {Object.entries(CINEMA_FRAMING).map(([key, meta]) => (
            <option key={key} value={key}>
              {meta.label}
            </option>
          ))}
        </select>
      </label>
      {!portrait && (
        <label>
          原文范围
          <select
            className="ub-select"
            data-testid="cinema-scope"
            value={config.scope}
            onChange={(e) => onChange({ ...config, scope: e.target.value as CinemaScope })}
          >
            {Object.entries(CINEMA_SCOPE_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function CameraDiagram({ config }: { config: CinemaDirectorConfig }) {
  const [width, height] =
    config.imageSize === '1024x1024'
      ? [86, 86]
      : config.imageSize === '1792x1024'
        ? [154, 88]
        : [56, 98];
  const scale = { wide: 0.55, medium: 1, close: 1.65, detail: 2.7 }[config.framing ?? 'medium'];
  return (
    <div className="ub-cin-guide">
      <svg aria-hidden="true" viewBox="0 0 200 120" fill="none">
        <svg
          x={(200 - width) / 2}
          y={(120 - height) / 2}
          width={width}
          height={height}
          overflow="hidden"
        >
          <rect width="100%" height="100%" fill="currentColor" opacity=".07" />
          <path
            d={`M${width / 3} 0v${height}M${(2 * width) / 3} 0v${height}M0 ${height / 3}h${width}M0 ${(2 * height) / 3}h${width}`}
            stroke="currentColor"
            strokeDasharray="2 3"
            opacity=".4"
          />
          <g transform={`translate(${width / 2} ${height / 2}) scale(${scale})`}>
            <circle cx="0" cy="-5" r="16" fill="currentColor" opacity=".22" />
            <circle cx="0" cy="-5" r="16" stroke="currentColor" strokeWidth=".7" />
            <path
              d="M-9 8Q-8 16-15 17Q-36 21-36 36L-38 72H38L36 36Q36 21 15 17Q8 16 9 8Q0 15-9 8"
              fill="currentColor"
              opacity=".22"
            />
            <path
              d="M-9 8Q-8 16-15 17Q-36 21-36 36L-38 72M9 8Q8 16 15 17Q36 21 36 36L38 72"
              stroke="currentColor"
              strokeWidth=".7"
            />
          </g>
          <path
            d={`M1 11V1H11 M${width - 11} 1h10v10 M1 ${height - 11}v10h10 M${width - 11} ${height - 1}h10v-10`}
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </svg>
      <div>
        <strong>
          {FRAME_SIZES[config.imageSize]} · {CINEMA_FRAMING[config.framing ?? 'medium'].label}
        </strong>
        <p>{CINEMA_FRAMING[config.framing ?? 'medium'].direction}</p>
        <small>{CINEMA_SCOPE_META[config.scope].detail}</small>
      </div>
    </div>
  );
}

function Locations({
  config,
  onChange,
  input,
  setInput,
}: ConfigFields & { input: string; setInput: (value: string) => void }) {
  const [nameInput, setNameInput] = useState('');
  const [atmoInput, setAtmoInput] = useState('');
  const rows = [...(config.locations ?? [])].sort(
    (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0),
  );
  return (
    <div className="ub-cin-archive" data-testid="cinema-location-archive">
      <p className="ub-cin-description">
        记下可复用的场景地点与光影氛围。选中的地点只用于之后的分镜，定妆照和旧图保持原样。
      </p>
      <form
        className="ub-cin-archive-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!input.trim() && !nameInput.trim()) return;
          onChange(
            withCinemaLocation(config, input, {
              name: nameInput,
              atmosphere: atmoInput,
            }),
          );
          setInput('');
          setNameInput('');
          setAtmoInput('');
        }}
      >
        <div className="ub-cin-archive-pair">
          <input
            className="ub-input"
            aria-label="地点名称"
            data-testid="input-cinema-location-name"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="地点简称（如：渡口栈桥）"
          />
          <input
            className="ub-input"
            aria-label="光影氛围"
            data-testid="input-cinema-location-atmo"
            value={atmoInput}
            onChange={(e) => setAtmoInput(e.target.value)}
            placeholder="光影氛围（如：冷雨暖灯）"
          />
        </div>
        <div className="ub-cin-add">
          <input
            className="ub-input"
            aria-label="地点与环境"
            data-testid="input-cinema-location"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="景物细节，如：朝西的一排旧灯笼与青石台阶"
          />
          <button
            className="ub-btn"
            disabled={!input.trim() && !nameInput.trim()}
            type="submit"
            data-testid="btn-add-location"
          >
            <CinemaIcon name="plus" size={15} />
            加入
          </button>
        </div>
      </form>
      <div className="ub-cin-places">
        <button
          className="ub-cin-place"
          type="button"
          aria-pressed={!config.selectedLocationId}
          data-testid="cinema-location-none"
          onClick={() => onChange({ ...config, selectedLocationId: null })}
        >
          <CinemaIcon name="frame" />
          只按原文取景
          {!config.selectedLocationId && <CinemaIcon name="check" />}
        </button>
        {rows.map((place) => (
          <div key={place.id} className="ub-cin-place-row">
            <button
              className="ub-cin-place"
              type="button"
              data-testid="cinema-location-item"
              aria-pressed={config.selectedLocationId === place.id}
              onClick={() => onChange({ ...config, selectedLocationId: place.id })}
            >
              <CinemaIcon name="location" />
              <span className="ub-cin-place-label">
                {place.name && <strong>{place.name}</strong>}
                <span>{place.text}</span>
                {place.atmosphere && <small>氛围：{place.atmosphere}</small>}
              </span>
              {config.selectedLocationId === place.id && <CinemaIcon name="check" />}
            </button>
            <button
              type="button"
              className="ub-cin-link"
              aria-label={place.pinned ? '取消置顶' : '置顶地点'}
              data-testid="btn-pin-location"
              onClick={() =>
                onChange({
                  ...config,
                  locations: (config.locations ?? []).map((item) =>
                    item.id === place.id ? { ...item, pinned: !item.pinned } : item,
                  ),
                })
              }
            >
              {place.pinned ? '已顶' : '置顶'}
            </button>
            <button
              type="button"
              className="ub-cin-link"
              aria-label={'从地点库移除' + (place.name || place.text)}
              data-testid="btn-delete-location"
              onClick={() => onChange(withoutCinemaLocation(config, place.id))}
            >
              <CinemaIcon name="trash" size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function CinemaSettings({
  target,
  pendingShot,
  session,
  shots,
  save,
  onTarget,
  profiles,
  onSettings,
  onDirtyChange,
}: StudioProps & { pendingShot?: boolean }) {
  const returnTo = target.kind === 'settings' ? target.returnTo : undefined;
  const [config, setConfig] = useState(() => settingsFor(session));
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [input, setInput] = useState('');
  const { leave, confirmBar } = useStudioGuard(
    onDirtyChange,
    !!input.trim() || JSON.stringify(config) !== JSON.stringify(settingsFor(session)),
  );
  const [locations, setLocations] = useState(false);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const profile = resolveCinemaImageProfile(profiles, config.imageProfileId);
  const change = (next: CinemaDirectorConfig) => {
    setConfig(next);
    setNotice('');
  };
  const saveConfig = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const next = withCinemaLocation(config, input);
      await save({ ...session, cinemaConfig: next });
      if (!mounted.current) return;
      setInput('');
      setConfig(next);
      onDirtyChange?.(false);
      setNotice('已保存本局导演设置');
    } catch {
      setNotice('导演设置未保存，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  };
  const available = profiles.filter(
    (p) => p.enabled && p.provider === 'openai' && p.purpose !== 'embedding' && p.purpose !== 'tts',
  );
  return (
    <div className="ub-cin" data-testid="cinema-settings">
      <div className="ub-cin-nav">
        <SlidingSegmented
          label="摄影棚分栏"
          className="ub-cin-tabs"
          variant="pill"
          value={locations ? 'locations' : 'camera'}
          onChange={(v) => setLocations(v === 'locations')}
          options={[
            { value: 'camera', label: '镜头与质感', testId: 'cinema-tab-camera' },
            { value: 'locations', label: '地点库', testId: 'cinema-tab-locations' },
          ]}
        />
        <button
          type="button"
          className="ub-cin-link"
          disabled={saving}
          data-testid={returnTo ? 'btn-return-to-shoot' : undefined}
          onClick={() => leave(() => onTarget(returnTo ?? { kind: 'gallery' }))}
        >
          <CinemaIcon name={returnTo ? 'back' : 'image'} />
          {returnTo ? '返回拍摄' : '画廊'}
        </button>
      </div>
      {confirmBar}
      <PortraitQueueStrip
        session={session}
        shots={shots}
        onShootPortrait={(castId) => leave(() => onTarget({ kind: 'portrait', castId }))}
        onDismiss={(castId) => {
          const prev = settingsFor(session);
          const nextDismissed = Array.from(
            new Set([...(prev.dismissedPortraitQueueIds ?? []), castId]),
          );
          const nextCfg = { ...prev, dismissedPortraitQueueIds: nextDismissed };
          setConfig((c) => ({ ...c, dismissedPortraitQueueIds: nextDismissed }));
          void save({ ...session, cinemaConfig: nextCfg });
        }}
      />
      <fieldset disabled={saving} className="ub-cin-form">
        {locations ? (
          <Locations
            config={config}
            onChange={change}
            input={input}
            setInput={(v) => {
              setInput(v);
              setNotice('');
            }}
          />
        ) : (
          <>
            <CameraDiagram config={config} />
            <CameraSelectors config={config} onChange={change} />
            <label>
              画面质感偏好
              <textarea
                className="ub-textarea"
                rows={2}
                data-testid="cinema-style"
                value={config.stylePreference}
                placeholder="留空跟随原文，也可填写光线、色调或笔触"
                onChange={(e) => change({ ...config, stylePreference: e.target.value })}
              />
            </label>
            <div className="ub-cin-route">
              <label>
                生图路线
                <select
                  className="ub-select"
                  data-testid="cinema-image-profile"
                  value={config.imageProfileId ?? ''}
                  onChange={(e) => change({ ...config, imageProfileId: e.target.value || null })}
                >
                  <option value="">
                    跟随首选路线{!config.imageProfileId && profile ? ' · ' + profile.model : ''}
                  </option>
                  {config.imageProfileId && !profile && (
                    <option value={config.imageProfileId}>已绑定的路线不可用</option>
                  )}
                  {available.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · {p.model}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ub-cin-enable">
                <input
                  type="checkbox"
                  data-testid="cinema-enabled"
                  checked={config.enabled}
                  onChange={(e) => change({ ...config, enabled: e.target.checked })}
                />
                启用拍摄
              </label>
            </div>
            {!profile && (
              <small>
                请选用支持生图的 OpenAI 兼容路线。
                <button
                  type="button"
                  className="ub-cin-link"
                  data-testid="btn-cinema-configure-route"
                  onClick={() => leave(onSettings, pendingShot)}
                >
                  去配置
                </button>
              </small>
            )}
          </>
        )}
      </fieldset>
      <div className="ub-cin-actions">
        <span role="status" data-testid="cinema-notice">
          {notice || (locations ? '保存后应用到本局' : '仅在点击开拍时联网')}
        </span>
        <button
          className="ub-btn ub-btn-primary ub-btn-pill"
          type="button"
          disabled={saving}
          data-testid="btn-save-cinema"
          onClick={() => void saveConfig()}
        >
          {saving ? '保存中…' : '保存设置'}
        </button>
      </div>
    </div>
  );
}

function CinemaGallery({ shots, onTarget, store, session, save, onRefresh }: StudioProps) {
  const [filter, setFilter] = useState<'all' | CinemaShotRecord['origin']>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const list = shots.filter((s) => filter === 'all' || s.origin === filter);
  const groups = new Map<string, CinemaShotRecord[]>();
  for (const shot of list) {
    const key = cinemaReelKey(shot);
    const collection = groups.get(key) ?? [];
    collection.push(shot);
    groups.set(key, collection);
  }
  const deleteSingleShot = async (shot: CinemaShotRecord) => {
    if (deletingId) return;
    setDeletingId(shot.id);
    try {
      await store.deleteShot(shot);
      if (shot.origin === 'cast-portrait') {
        const affected = (session.castDossiers ?? []).some(
          (c) => c.portraitFilePath === shot.filePath,
        );
        if (affected) {
          const fallback = shots.find(
            (other) =>
              other.id !== shot.id &&
              other.origin === 'cast-portrait' &&
              other.targetCastIds[0] === shot.targetCastIds[0],
          );
          await save({
            ...session,
            castDossiers: (session.castDossiers ?? []).map((c) =>
              c.portraitFilePath === shot.filePath
                ? { ...c, portraitFilePath: fallback?.filePath ?? null, updatedAt: Date.now() }
                : c,
            ),
          });
        }
      }
      await onRefresh();
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };
  return (
    <div className="ub-cin" data-testid="cinema-gallery-section">
      <div className="ub-cin-nav">
        <SlidingSegmented
          label="画廊筛选"
          className="ub-cin-tabs"
          variant="pill"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: '全部', testId: 'cinema-filter-all' },
            { value: 'scene-shot', label: '分镜', testId: 'cinema-filter-scene-shot' },
            { value: 'cast-portrait', label: '定妆', testId: 'cinema-filter-cast-portrait' },
          ]}
        />
        <button
          type="button"
          className="ub-cin-link"
          onClick={() => onTarget({ kind: 'settings' })}
        >
          <CinemaIcon name="settings" />
          设置
        </button>
      </div>
      <PortraitQueueStrip
        session={session}
        shots={shots}
        onShootPortrait={(castId) => onTarget({ kind: 'portrait', castId })}
        onDismiss={(castId) => {
          const prev = settingsFor(session);
          const nextDismissed = Array.from(
            new Set([...(prev.dismissedPortraitQueueIds ?? []), castId]),
          );
          void save({
            ...session,
            cinemaConfig: { ...prev, dismissedPortraitQueueIds: nextDismissed },
          });
        }}
      />
      {!list.length && (
        <div className="ub-cin-empty">
          <CinemaIcon name="film" size={42} />
          <h3>{shots.length ? '这一类还没有照片' : '本局还未开拍'}</h3>
          <p>从幕尾的镜头取景，或在人物工作室里拍摄定妆照。</p>
        </div>
      )}
      <div className="ub-cin-reels">
        {Array.from(groups, ([id, group]) => {
          const first = group[0];
          const person =
            first.origin === 'cast-portrait'
              ? session.castDossiers?.find((c) => c.id === first.targetCastIds[0])
              : null;
          const singlePortrait = first.origin === 'cast-portrait' && group.length === 1;
          const portraitLink = person && (
            <button
              type="button"
              className="ub-cin-link"
              onClick={() => onTarget({ kind: 'portrait', castId: person.id })}
            >
              去定妆
            </button>
          );
          return (
            <section className="ub-cin-reel" key={id} data-kind={first.origin}>
              <div>
                <h3>{person ? person.name + ' · 定妆' : shotCaption(first)}</h3>
                <small>{group.length} 张</small>
                {!singlePortrait && portraitLink}
              </div>
              <div className="ub-cin-grid">
                {group.map((shot, index) => (
                  <article
                    key={shot.id}
                    className={singlePortrait ? 'ub-cin-solo-portrait' : undefined}
                  >
                    <ShotButton
                      shot={shot}
                      store={store}
                      className="ub-cin-thumbnail"
                      type="button"
                      data-testid="cinema-gallery-shot"
                      data-origin={shot.origin}
                      onClick={() => onTarget({ kind: 'lightbox', shotId: shot.id })}
                    >
                      <span>
                        {person?.portraitFilePath === shot.filePath
                          ? '已采用'
                          : '第 ' + (group.length - index) + ' 版'}
                      </span>
                    </ShotButton>
                    {singlePortrait && (
                      <div>
                        {shot.imported ? (
                          <p>本机选图</p>
                        ) : (
                          shot.composition && (
                            <p>
                              {FRAME_SIZES[shot.composition.imageSize]} ·{' '}
                              {CINEMA_FRAMING[shot.composition.framing]?.label}
                            </p>
                          )
                        )}
                        {shot.pixelSize && (
                          <small>
                            {shot.pixelSize.width} × {shot.pixelSize.height}
                          </small>
                        )}
                        {portraitLink}
                      </div>
                    )}
                    <div className="st-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {shot.origin === 'scene-shot' && (
                        <button
                          type="button"
                          className="ub-cin-link"
                          data-testid="btn-gallery-retake"
                          onClick={() => onTarget({ kind: 'retake', shotId: shot.id })}
                        >
                          <CinemaIcon name="retake" size={15} />
                          重拍
                        </button>
                      )}
                      {confirmDeleteId === shot.id ? (
                        <>
                          <button
                            type="button"
                            className="ub-cin-link"
                            disabled={deletingId === shot.id}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="ub-cin-link st-danger"
                            data-testid="btn-confirm-gallery-delete"
                            disabled={deletingId === shot.id}
                            onClick={() => void deleteSingleShot(shot)}
                          >
                            {deletingId === shot.id ? '删除中…' : '确认删'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="ub-cin-link st-danger"
                          data-testid="btn-gallery-delete"
                          disabled={!!deletingId}
                          onClick={() => setConfirmDeleteId(shot.id)}
                        >
                          <CinemaIcon name="trash" size={15} />
                          删除
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Decode before indexing a result. Local photos are re-encoded without location/EXIF metadata. */
async function decodePicture(source: Blob, fromPhotos: boolean) {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new CinemaError('无法读取图片尺寸。');
    const pixelSize = { width: image.naturalWidth, height: image.naturalHeight };
    if (!fromPhotos) return { blob: source, pixelSize };
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new CinemaError('无法处理照片，请检查设备可用内存。');
    context.drawImage(image, 0, 0);
    const type = source.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new CinemaError('照片处理失败。'))),
        type,
        0.94,
      );
    });
    return { blob, pixelSize };
  } catch {
    throw new CinemaError('图片无法解码，请检查原图格式和可用内存。');
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface ShootJob {
  handle?: StreamHttpHandle;
  dispatched: boolean;
}

/** A canceled operation may finish at the network or disk layer. Never apply its late result. */
function useProduction(props: StudioProps) {
  const job = useRef<ShootJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [candidate, setCandidate] = useState<string>();
  const { session, store, onRefresh, onCaptured, http, profiles, profileStore } = props;
  const live = useRef(session);
  live.current = session;
  const abort = () => {
    const ticket = job.current;
    job.current = null;
    if (ticket?.handle) void ticket.handle.abort().catch(() => undefined);
    return ticket;
  };
  useLayoutEffect(
    () => () => {
      abort();
    },
    [],
  );
  const cancel = () => {
    const ticket = abort();
    setBusy(false);
    setNotice(
      unsaved
        ? '已停止重试，原图仍暂存在本页。'
        : ticket?.dispatched
          ? '已停止接收。请求已发出，服务可能计费。原图保留。'
          : '已取消，未发送请求。',
    );
  };
  type ShotInput = Parameters<CinemaGalleryStore['saveShot']>[0];
  // Keep a paid result in this sheet until the local write succeeds or the user discards it.
  const [unsaved, setUnsaved] = useState<ShotInput>();
  const capture = async (
    input: Omit<ShotInput, 'sessionId' | 'bytes' | 'mimeType'>,
    file?: File,
  ) => {
    if (job.current) return;
    const ticket: ShootJob = { dispatched: false };
    job.current = ticket;
    const current = () => {
      if (job.current !== ticket || live.current.id !== session.id) return false;
      if (input.origin === 'scene-shot' && input.turnId) {
        if (!live.current.messages.some((m) => m.id === input.turnId)) return false;
      }
      if (input.origin === 'cast-portrait' && input.targetCastIds?.length) {
        const castList = live.current.castDossiers ?? [];
        if (!input.targetCastIds.every((id) => castList.some((c) => c.id === id))) return false;
      }
      return true;
    };
    setBusy(true);
    setNotice(unsaved ? '正在重试本机保存…' : file ? '正在处理本机照片…' : '正在核对生图路线…');
    let failure = file ? '无法读取这张照片，请重新选择。' : '无法读取路线或密钥，请核对设置。';
    try {
      let bytes: Uint8Array;
      let mimeType: string;
      let pixelSize: CinemaShotRecord['pixelSize'];
      if (unsaved) {
        bytes = unsaved.bytes;
        mimeType = unsaved.mimeType;
      } else if (file) {
        const clean = await decodePicture(file, true);
        if (!current()) return;
        bytes = new Uint8Array(await clean.blob.arrayBuffer());
        mimeType = clean.blob.type;
        pixelSize = clean.pixelSize;
      } else {
        const config = settingsFor(session);
        const profile = resolveCinemaImageProfile(profiles, config.imageProfileId);
        if (!config.enabled || !profile) throw new CinemaError('请先启用拍摄并核对生图路线。');
        const apiKey = await profileStore.getProfileApiKey(profile.id, profile);
        if (!current()) return;
        const latest = resolveCinemaImageProfile(
          await profileStore.listProfiles(),
          config.imageProfileId,
        );
        if (!current()) return;
        if (
          !latest ||
          latest.id !== profile.id ||
          latest.model !== profile.model ||
          latest.baseUrl !== profile.baseUrl ||
          latest.approvedCleartextBaseUrl !== profile.approvedCleartextBaseUrl ||
          latest.updatedAt !== profile.updatedAt
        ) {
          throw new CinemaError('生图路线已变更，请重新打开摄影棚后核对。');
        }
        failure = '未收到完整图片，请检查网络和模型服务。';
        const image = await generateDirectorImageBytes({
          http,
          profile: latest,
          apiKey,
          prompt: input.prompt,
          size: input.composition?.imageSize,
          current,
          onHandle: (handle) => {
            ticket.handle = handle;
          },
          onDispatch: () => {
            ticket.dispatched = true;
            setNotice('已请求一张。停止接收仍可能计费。');
          },
        });
        if (!current()) return;
        ticket.handle = undefined;
        bytes = image.bytes;
        mimeType = image.mimeType;
        const decoded = await decodePicture(
          new Blob([new Uint8Array(bytes)], { type: mimeType }),
          false,
        );
        pixelSize = decoded.pixelSize;
      }
      if (!current()) return;
      setNotice('正在存入本机画廊…');
      const payload = unsaved ?? { ...input, sessionId: session.id, bytes, mimeType, pixelSize };
      let saved: CinemaShotRecord;
      try {
        const preview = await compressImageBytesForGallery(bytes, mimeType, 640);
        if (!current()) return;
        saved = await store.saveShot({ ...payload, preview, current });
      } catch {
        if (current()) setUnsaved(payload);
        throw new CinemaError('原图暂存在本页，请腾出空间后重试保存。');
      }
      if (!current()) return;
      setUnsaved(undefined);
      failure = '图片已保存，画廊刷新失败。请重开画廊查看，无需重新拍摄。';
      await onRefresh();
      if (!current()) return;
      if (saved.origin === 'cast-portrait') {
        setCandidate(saved.id);
        setNotice('已存为候选照，采用后才替换当前定妆。');
      } else {
        props.onDirtyChange?.(false);
        onCaptured();
      }
    } catch (err) {
      if (!current()) return;
      const state = unsaved
        ? '本次重试未联网。'
        : ticket.dispatched
          ? '请求已发出，未重试。'
          : '未发送请求。';
      setNotice((err instanceof CinemaError ? err.message : failure) + state);
    } finally {
      if (job.current === ticket) {
        if (!current()) setNotice('本局资料已变化，请重新核对后再拍。原有照片保留。');
        job.current = null;
        setBusy(false);
      }
    }
  };
  return {
    capture,
    busy,
    notice,
    setNotice,
    cancel,
    candidate,
    setCandidate,
    retrySave: !!unsaved,
  };
}

function PortraitReview({
  person,
  photos,
  selected,
  setSelected,
  onAdopt,
  onView,
  store,
  busy,
  onUpload,
}: {
  person: CastDossier;
  photos: CinemaShotRecord[];
  selected?: string;
  setSelected: (id: string) => void;
  onAdopt: (shot: CinemaShotRecord) => void;
  onView: (id: string) => void;
  store: CinemaGalleryStore;
  busy: boolean;
  onUpload: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const chosen =
    photos.find((photo) => photo.id === selected) ??
    photos.find((photo) => photo.filePath === person.portraitFilePath) ??
    photos[0];
  const isCurrent = !!chosen && chosen.filePath === person.portraitFilePath;
  return (
    <div className="ub-cin-review">
      <div className="ub-cin-portrait">
        {chosen ? (
          <ShotButton
            shot={chosen}
            store={store}
            imageTestId="cast-portrait-img"
            className="ub-cin-thumbnail"
            type="button"
            disabled={busy}
            aria-label="查看定妆原图"
            onClick={() => onView(chosen.id)}
          >
            <span>{isCurrent ? '已采用' : '候选照'}</span>
          </ShotButton>
        ) : (
          <div className="ub-cin-silhouette">
            <CinemaIcon name="portrait" size={54} />
          </div>
        )}
        <div>
          <h3>{person.name}</h3>
          <p>
            {describeAppearanceCompact(person.appearance) || '还未填写外貌资料，可先选用本机照片。'}
          </p>
          {describeAppearanceLock(person.appearance) && (
            <small>{describeAppearanceLock(person.appearance)}</small>
          )}
          <div className="ub-cin-portrait-actions">
            {chosen && !isCurrent && (
              <button
                type="button"
                className="ub-btn ub-btn-primary ub-btn-pill"
                disabled={busy}
                data-testid="btn-adopt-portrait"
                onClick={() => onAdopt(chosen)}
              >
                采用这张
              </button>
            )}
            <input
              type="file"
              accept="image/*"
              hidden
              ref={input}
              data-testid="input-portrait-file"
              onChange={(e) => {
                const photo = e.target.files?.[0];
                e.target.value = '';
                if (photo) onUpload(photo);
              }}
            />
            <button
              type="button"
              className="ub-cin-link"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <CinemaIcon name="image" />
              本机选图
            </button>
          </div>
        </div>
      </div>
      {photos.length > 1 && (
        <div className="ub-cin-history" aria-label="定妆历史">
          {photos.map((photo, index) => (
            <button
              type="button"
              className="ub-cin-thumbnail"
              key={photo.id}
              disabled={busy}
              aria-label={
                '第 ' +
                (photos.length - index) +
                ' 版' +
                (photo.filePath === person.portraitFilePath ? '，已采用' : '')
              }
              aria-pressed={chosen?.id === photo.id}
              data-testid="portrait-version"
              onClick={() => setSelected(photo.id)}
            >
              <ShotPicture store={store} shot={photo} />
              {photo.filePath === person.portraitFilePath && (
                <span>
                  <CinemaIcon name="check" size={13} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      <small>照片保存在本机。开拍只发送文字档案，不上传已有照片。</small>
    </div>
  );
}

type CameraAdjustments = Partial<
  Pick<CinemaDirectorConfig, 'scope' | 'imageSize' | 'framing' | 'selectedLocationId'>
>;

function Shoot({
  target,
  editingSettings,
  ...props
}: Omit<StudioProps, 'target'> & {
  target: ShootTarget;
  editingSettings: boolean;
}) {
  const { session, profiles, store, storage, shots, onTarget, onOpenVisualAnchor, onSettings, save } = props;
  const castId = target.kind === 'portrait' ? target.castId : undefined;
  const inlineTag = target.kind === 'inline-tag' ? target : null;
  const [stylePresets, setStylePresets] = useState<ImageStylePreset[]>([
    ...BUILTIN_IMAGE_STYLE_PRESETS,
  ]);
  const [selectedStyleId, setSelectedStyleId] = useState<string>(
    () => session.cinemaConfig?.stylePresetId ?? 'default',
  );
  const [retakeAction, setRetakeAction] = useState<CinemaRetakeAction>('recompose');
  const [retakeMomentIdx, setRetakeMomentIdx] = useState<number>(0);

  useEffect(() => {
    let alive = true;
    const presetStore = new ImageStylePresetStore(storage);
    void presetStore.listAllPresets().then((all) => {
      if (alive) setStylePresets(all);
    });
    return () => {
      alive = false;
    };
  }, [storage]);

  const [adjustments, setAdjustments] = useState<CameraAdjustments>({});
  // A trip to director settings can change the route and style. Keep only explicit shot edits
  // over those live settings so the preview and dispatched request always use the same model.
  const defaults = useMemo(() => {
    const base = settingsFor(session);
    const camera = castId ? portraitCameraSettings(session.id, castId, shots) : {};
    return { ...base, ...camera };
  }, [session, castId, shots]);
  const config = useMemo(() => {
    const next = { ...defaults, ...adjustments };
    if (
      next.selectedLocationId &&
      !next.locations?.some((place) => place.id === next.selectedLocationId)
    ) {
      next.selectedLocationId = null;
    }
    return next;
  }, [defaults, adjustments]);
  const [excerptIndex, chooseExcerpt] = useState<number>();
  const setExcerptIndex = (index: number) => {
    setAdjustments((prev) => ({ ...prev, scope: config.scope }));
    chooseExcerpt(index);
  };
  const [note, setNote] = useState('');
  const [adopting, setAdopting] = useState(false);
  const job = useProduction({ ...props, target });
  const activeSession = useRef<TheaterSession | null>(session);
  activeSession.current = session;
  useLayoutEffect(() => {
    activeSession.current = session;
    return () => {
      activeSession.current = null;
    };
  }, [session]);
  const busy = job.busy || adopting || job.retrySave;
  const { leave, confirmBar: shootConfirmBar } = useStudioGuard(
    props.onDirtyChange,
    busy || !!note.trim(),
    !editingSettings,
  );
  const original = target.kind === 'retake' ? shots.find((s) => s.id === target.shotId) : null;
  const person = castId ? session.castDossiers?.find((c) => c.id === castId) : null;
  const portraits = person
    ? shots.filter((s) => s.origin === 'cast-portrait' && s.targetCastIds.includes(person.id))
    : [];
  const turnId =
    target.kind === 'scene' || target.kind === 'inline-tag'
      ? target.turnId
      : (original?.turnId ?? null);
  const turnIndex = session.messages.findIndex((m) => m.id === turnId);
  const turn = session.messages[turnIndex];
  const prose = useMemo(
    () => (turn ? props.getDisplayText(turn) : ''),
    [turn, props.getDisplayText],
  );
  const moments = useMemo(() => cinemaSourceOptions(prose, config.scope), [prose, config.scope]);
  const retakeFragments = useMemo(
    () => cinemaSourceOptions(prose, 'fragment').excerpts,
    [prose],
  );
  const currentMoment = excerptIndex ?? moments.preferred;
  const visualSheets = useMemo(
    () =>
      session.pureTavernMode
        ? []
        : projectSessionVisualSheets({
            userName: session.userName,
            protagonistProfile: session.protagonistProfile,
            castDossiers: session.castDossiers,
            storedSheets: session.visualSheets,
          }),
    [session],
  );
  const worldProfile = session.worldVisualProfile ?? config.worldVisualProfile ?? null;
  const worldTitle = session.canon?.bookTitle ?? session.title;
  const worldGenre = useMemo(
    () => inferWorldVisualGenre(worldTitle, session.canon?.excerpt ?? prose),
    [prose, session.canon?.excerpt, worldTitle],
  );
  const activeStylePreset = useMemo(
    () => findImageStylePreset(stylePresets, selectedStyleId),
    [selectedStyleId, stylePresets],
  );
  const promptLanguage = config.promptLanguage ?? 'zh';
  const promptData = useMemo(
    () =>
      buildZeroOocDirectorBrief({
        prose,
        inlineTagPrompt: inlineTag?.tagPrompt,
        scope: config.scope,
        cast: session.castDossiers ?? [],
        stylePreference: config.stylePreference,
        stylePreset: activeStylePreset,
        promptLanguage,
        visualSheets,
        worldProfile,
        worldGenre,
        worldTitle,
        portraitForCastId: castId,
        excerptIndex,
        framing: config.framing,
        location: locationText(config),
      }),
    [
      prose,
      inlineTag?.tagPrompt,
      config,
      session.castDossiers,
      activeStylePreset,
      promptLanguage,
      visualSheets,
      worldProfile,
      worldGenre,
      worldTitle,
      castId,
      excerptIndex,
    ],
  );
  const directedRetake = useMemo(
    () =>
      original
        ? buildDirectedRetakePrompt({
            original,
            action: retakeAction,
            note,
            stylePreset: activeStylePreset,
            allStylePresets: stylePresets,
            promptLanguage,
            visualSheets,
            worldProfile,
            worldGenre,
            momentExcerpt:
              retakeAction === 'moment'
                ? retakeFragments[Math.min(retakeMomentIdx, Math.max(0, retakeFragments.length - 1))]
                : undefined,
          })
        : null,
    [
      original,
      retakeAction,
      note,
      activeStylePreset,
      stylePresets,
      promptLanguage,
      visualSheets,
      worldProfile,
      worldGenre,
      retakeFragments,
      retakeMomentIdx,
    ],
  );
  const profile = resolveCinemaImageProfile(profiles, config.imageProfileId);
  const composition = original
    ? buildCinemaRetakeComposition(original, note, config.imageSize, {
        retakeAction,
        stylePresetId: activeStylePreset.id,
        sourceExcerpt:
          retakeAction === 'moment'
            ? retakeFragments[Math.min(retakeMomentIdx, Math.max(0, retakeFragments.length - 1))]
            : undefined,
      })
    : {
        framing: config.framing ?? 'medium',
        location: person ? '' : locationText(config),
        imageSize: config.imageSize,
        sourceExcerpt: promptData.sourceExcerpt,
        sourceVersion: turn ? cinemaTurnVersion(turn) : undefined,
        stylePreference: config.stylePreference,
        stylePresetId: activeStylePreset.id,
        ...(inlineTag
          ? { inlineTagIndex: inlineTag.tagIndex, inlineTagPrompt: inlineTag.tagPrompt }
          : {}),
      };
  const prompt = directedRetake ? directedRetake.prompt : promptData.prompt;
  const activeAppliedNames = directedRetake
    ? directedRetake.appliedVisualNames
    : (promptData.appliedVisualNames ?? []);
  const activeAdaptedNames = directedRetake
    ? directedRetake.sceneAdaptedNames
    : (promptData.sceneAdaptedNames ?? []);
  const activeWorldLabel = directedRetake
    ? directedRetake.appliedWorldLabel
    : (promptData.appliedWorldLabel ?? null);
  // Leaving the whole theater unmounts the shot. Returning from nested settings does not.
  const pendingShot =
    !!note.trim() ||
    currentMoment !== moments.preferred ||
    (Object.keys(adjustments) as (keyof CameraAdjustments)[]).some(
      (key) => config[key] !== defaults[key],
    ) ||
    portraits.some((p) => p.id === job.candidate && p.filePath !== person?.portraitFilePath);
  if (editingSettings) {
    return (
      <CinemaSettings
        {...props}
        target={{ kind: 'settings', returnTo: target }}
        pendingShot={pendingShot}
      />
    );
  }
  const shoot = (file?: File) =>
    job.capture(
      {
        turnId,
        turnSequence: original ? original.turnSequence : turnIndex >= 0 ? turnIndex + 1 : null,
        origin: person ? 'cast-portrait' : 'scene-shot',
        scope: original?.scope ?? config.scope,
        targetCastIds: original?.targetCastIds ?? promptData.includedCast.map((c) => c.id),
        targetCastNames: original?.targetCastNames ?? promptData.includedCast.map((c) => c.name),
        prompt: file ? '本机选图，未向模型发送照片。' : prompt,
        imported: !!file,
        composition: file ? undefined : composition,
      },
      file,
    );
  const adopt = async (shot: CinemaShotRecord) => {
    if (busy || !person || shot.sessionId !== session.id || !shot.targetCastIds.includes(person.id))
      return;
    setAdopting(true);
    try {
      const bytes = await store.readShotBytes(shot);
      if (!bytes) throw new CinemaError('找不到这张照片的原图，请检查归档附件。');
      await decodePicture(
        new Blob([new Uint8Array(bytes)], { type: cinemaImageMime(bytes) }),
        false,
      );
      if (activeSession.current !== session) return;
      await save({
        ...session,
        castDossiers: session.castDossiers?.map((item) =>
          item.id === person.id
            ? { ...item, portraitFilePath: shot.filePath, updatedAt: Date.now() }
            : item,
        ),
      });
      job.setNotice('已采用这张定妆照，历史版本仍可随时切换。');
    } catch (err) {
      job.setNotice(err instanceof CinemaError ? err.message : '照片未能采用，请检查本机存储。');
    } finally {
      setAdopting(false);
    }
  };
  if (
    (target.kind === 'portrait' && !person) ||
    ((target.kind === 'scene' || target.kind === 'inline-tag') && !turn) ||
    (target.kind === 'retake' && original?.origin !== 'scene-shot')
  ) {
    return <p>本局资料已变化，请关闭后重新选择。</p>;
  }
  const noSource = (target.kind === 'scene' || target.kind === 'inline-tag') && !promptData.sourceExcerpt;
  const onConfig = (next: CinemaDirectorConfig) => {
    const changes = { ...adjustments };
    if (config.scope !== next.scope) {
      changes.scope = next.scope;
      chooseExcerpt(undefined);
    }
    if (next.imageSize !== config.imageSize) changes.imageSize = next.imageSize;
    if (next.framing !== config.framing) changes.framing = next.framing;
    if (next.selectedLocationId !== config.selectedLocationId)
      changes.selectedLocationId = next.selectedLocationId;
    setAdjustments(changes);
  };
  return (
    <div className="ub-cin" data-testid="cinema-shoot-panel">
      <div className="ub-cin-nav">
        <span className="ub-cin-tag">
          <CinemaIcon name={person ? 'portrait' : original ? 'retake' : 'frame'} />
          {person
            ? '人物定妆'
            : original
              ? shotCaption(original) + ' · 定向重拍'
              : inlineTag
                ? `第 ${turnIndex + 1} 幕 · [img] 指令 #${inlineTag.tagIndex + 1}`
                : '第 ' + (turnIndex + 1) + ' 幕'}
        </span>
        <div className="st-row" style={{ gap: 4 }}>
          {onOpenVisualAnchor && (
            <button
              type="button"
              className="ub-cin-link"
              disabled={busy}
              data-testid="btn-cinema-visual-anchor"
              onClick={() => leave(onOpenVisualAnchor, pendingShot)}
            >
              画风与防换脸
            </button>
          )}
          <button
            type="button"
            className="ub-cin-link"
            disabled={busy}
            data-testid="btn-cinema-settings"
            onClick={() => onTarget({ kind: 'settings', returnTo: target })}
          >
            <CinemaIcon name="settings" size={16} />
            导演设置
          </button>
        </div>
      </div>
      {person && (
        <PortraitReview
          person={person}
          photos={portraits}
          selected={job.candidate}
          setSelected={job.setCandidate}
          onAdopt={(shot) => void adopt(shot)}
          onUpload={(file) => void shoot(file)}
          busy={busy}
          onView={(shotId) => onTarget({ kind: 'lightbox', shotId })}
          store={store}
        />
      )}
      {original ? (
        <CinemaRetakeSheet
          original={original}
          store={store}
          action={retakeAction}
          onActionChange={setRetakeAction}
          stylePresets={stylePresets}
          selectedStyleId={selectedStyleId}
          onSelectStyleId={setSelectedStyleId}
          note={note}
          onNoteChange={setNote}
          momentExcerpts={retakeFragments}
          selectedMomentIndex={retakeMomentIdx}
          onSelectMomentIndex={setRetakeMomentIdx}
          appliedVisualNames={activeAppliedNames}
          sceneAdaptedNames={activeAdaptedNames}
          appliedWorldLabel={activeWorldLabel}
          busy={busy}
        />
      ) : (
        <fieldset disabled={busy} className="ub-cin-form">
          {!person && (
            <div className="ub-cin-source">
              {!inlineTag && moments.excerpts.length > 1 && (
                <div className="ub-cin-moment">
                  <span>取景位置</span>
                  <button
                    type="button"
                    className="ub-cin-link"
                    aria-label="上一个瞬间"
                    disabled={currentMoment === 0}
                    onClick={() => setExcerptIndex(currentMoment - 1)}
                  >
                    <CinemaIcon name="back" size={16} />
                  </button>
                  <select
                    className="ub-select"
                    aria-label="取景位置"
                    data-testid="cinema-moment"
                    value={currentMoment}
                    onChange={(e) => setExcerptIndex(Number(e.target.value))}
                  >
                    {moments.excerpts.map((_, i) => (
                      <option key={i} value={i}>
                        第 {i + 1} {config.scope === 'fragment' ? '段' : '句'} /{' '}
                        {moments.excerpts.length}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ub-cin-link"
                    aria-label="下一个瞬间"
                    disabled={currentMoment === moments.excerpts.length - 1}
                    onClick={() => setExcerptIndex(currentMoment + 1)}
                  >
                    <CinemaIcon name="next" size={16} />
                  </button>
                </div>
              )}
              <details open key={(inlineTag ? 'tag' : config.scope) + currentMoment}>
                <summary>
                  {inlineTag
                    ? '来自正文 [img: ...] 分镜指令（已自动挂载世界观与防换脸锚点）'
                    : noSource
                      ? '取景原文'
                      : CINEMA_SCOPE_META[config.scope].detail}
                </summary>
                <blockquote data-testid="cinema-source-excerpt">
                  {promptData.sourceExcerpt || '本幕没有可取景的可见正文。'}
                </blockquote>
              </details>
            </div>
          )}

          {(activeWorldLabel || activeAppliedNames.length > 0) && (
            <div className="ub-img-tag-anchors" data-testid="cinema-consistency-badges">
              {activeWorldLabel && <span className="ub-7c-pill">世界观：{activeWorldLabel}</span>}
              {activeAppliedNames.map((n) => (
                <span key={n} className="ub-7c-pill">
                  防换脸锁定：{n}
                </span>
              ))}
              {activeAdaptedNames.map((n) => (
                <span key={n} className="ub-7c-pill is-warm">
                  装束随剧情：{n}
                </span>
              ))}
            </div>
          )}

          <div className="ub-7c-stack" style={{ gap: 6 }}>
            <span className="ub-7c-kicker">画风预设（{activeStylePreset.name}）</span>
            <div className="ub-7c-style-strip" role="group" aria-label="画风预设快选">
              {stylePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="ub-7c-style-chip"
                  data-testid={`shoot-style-chip-${preset.id}`}
                  aria-pressed={selectedStyleId === preset.id}
                  disabled={busy}
                  onClick={() => {
                    tactile.select();
                    setSelectedStyleId(preset.id);
                  }}
                >
                  <span
                    className="ub-7c-swatch-dot"
                    style={{
                      background: `linear-gradient(135deg, ${preset.swatch[0]}, ${preset.swatch[1]})`,
                    }}
                    aria-hidden="true"
                  />
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          <CameraSelectors config={config} onChange={onConfig} portrait={!!person || !!inlineTag} />
          {!person && !!config.locations?.length && (
            <label>
              场景地点
              <select
                className="ub-select"
                data-testid="cinema-shot-location"
                value={config.selectedLocationId ?? ''}
                onChange={(e) =>
                  onConfig({ ...config, selectedLocationId: e.target.value || null })
                }
              >
                <option value="">只按原文取景</option>
                {config.locations.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.text}
                  </option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
      )}
      {config.enabled && profile ? (
        <details className="ub-cin-request" data-testid="cinema-request">
          <summary>
            核对本次请求 · {profile.model}
            {person && (
              <span data-testid="cinema-portrait-framing">
                {FRAME_SIZES[composition.imageSize]} · {CINEMA_FRAMING[composition.framing].label}
              </span>
            )}
          </summary>
          <p>{deriveOpenAIImagesUrl(profile.baseUrl)}</p>
          <pre>
            {JSON.stringify(
              buildCinemaImageBody(profile.model, prompt, composition.imageSize),
              null,
              2,
            )}
          </pre>
        </details>
      ) : (
        <div className="ub-cin-route-note">
          {config.enabled ? '生图路线不可用，请核对配置。' : '拍摄已关闭，可在导演设置中开启。'}
          {config.enabled && (
            <button
              type="button"
              className="ub-cin-link"
              data-testid="btn-cinema-configure-route"
              onClick={() => leave(onSettings, pendingShot)}
              disabled={busy}
            >
              去配置
            </button>
          )}
        </div>
      )}
      {shootConfirmBar}
      {shootConfirmBar}
      <div className="ub-cin-actions">
        <span data-testid="cinema-notice" role="status">
          {job.notice ||
            (profile && config.enabled
              ? (profile.baseUrl.startsWith('http:') ? '明文 HTTP · ' : '') + '仅请求一张，可能计费'
              : '未发送请求')}
        </span>
        {job.busy ? (
          <button
            type="button"
            className="ub-btn"
            data-testid="btn-cancel-shoot"
            onClick={job.cancel}
          >
            停止拍摄
          </button>
        ) : job.retrySave ? (
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-retry-cinema-save"
            onClick={() => void shoot()}
          >
            重试本机保存
          </button>
        ) : (
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-shoot"
            disabled={!config.enabled || !profile || !prompt || noSource || busy}
            onClick={() => void shoot()}
          >
            <CinemaIcon name="camera" /> {person ? '拍摄候选照' : original ? '确认重拍' : '开拍'}
          </button>
        )}
      </div>
    </div>
  );
}

export function CinemaStudio(props: StudioProps) {
  const { session, target } = props;
  const shots = useMemo(
    () => props.shots.filter((s) => s.sessionId === session.id),
    [props.shots, session.id],
  );
  // The stage mounts its lightbox above this sheet so the candidate and scroll position survive.
  if (target.kind === 'lightbox') return null;
  if (target.kind === 'gallery') return <CinemaGallery key={session.id} {...props} shots={shots} />;
  const shooting = target.kind === 'settings' ? target.returnTo : target;
  if (!shooting) return <CinemaSettings key={session.id} {...props} />;
  return (
    <Shoot
      key={session.id + JSON.stringify(shooting)}
      {...props}
      shots={shots}
      target={shooting}
      editingSettings={target.kind === 'settings'}
    />
  );
}
