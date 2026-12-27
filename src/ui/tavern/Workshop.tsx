import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { BookRecord, BookStore } from '@core/books/bookStore.js';
import type { ModelProfile, ModelProfileStore } from '@core/ai/modelProfiles.js';
import type { AppRuntimePorts } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { InstalledTavernPlugin } from '@core/tavern/pluginImporter.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type {
  ScheduledTaskRunLog,
  XiaobaiRuntimePrefs,
  XiaobaiScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import type { TavernRuntimeLogEntry } from '@core/tavern/tavernHostRuntime.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import type {
  AppPreferencesStore,
  TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import type { CinemaGalleryStore } from '@core/theater/cinemaDirector.js';
import type { TavernWorkspaceStore, TheaterSession } from '@core/theater/sessionStore.js';
import type { WorkbenchArtifactId } from '@core/tavern/workbench3dLogic.js';
import type { DataBankDocument, DataBankStore } from '@core/theater/dataBankAndRecap.js';
import type { RequestLogStore } from '@core/theater/requestLog.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { exportFile } from '@ui/components/exportFile.js';
import { useSheetDragDismiss, useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export const shelves = {
  card: '角色卡',
  preset: '预设',
  worldbook: '世界书',
  regex: '正则',
  qr: '快捷回复',
  bank: '资料库',
};
export type Shelf = keyof typeof shelves;
export type WorkshopResource = Shelf | 'vars';
export type WorkshopChange = {
  resource: Exclude<WorkshopResource, 'bank'>;
  phase: 'writing' | 'stale' | 'retrying';
};

export interface WorkshopNavigationTarget {
  artifact: WorkbenchArtifactId;
  subTab?: string;
  nonce: number;
}

export interface WorkshopProps {
  runtime: AppRuntimePorts;
  profileStore: ModelProfileStore;
  cinemaStore: CinemaGalleryStore;
  appPreferencesStore: AppPreferencesStore;
  profiles: ModelProfile[];
  onProfilesChanged: () => Promise<void>;
  onWorkspaceReload: () => Promise<void>;
  workspace: TavernWorkspaceStore;
  books: BookRecord[];
  bookStore: BookStore;
  sessions: TheaterSession[];
  activeSessionId: string | null;
  dataBankStore: DataBankStore;
  requestLogStore?: RequestLogStore;
  presets: TavernPreset[];
  cards: TavernCharacterCard[];
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  quickReplySets: QuickReplySet[];
  globalVars: Record<string, string>;
  tavernCompat?: TavernCompatPreferences;
  onUpdateTavernCompat?: (patch: Partial<TavernCompatPreferences>) => Promise<TavernCompatPreferences>;
  installedPlugins?: InstalledTavernPlugin[];
  tavernExtensionSettings?: Record<string, unknown>;
  tavernVirtualStorage?: Record<string, string>;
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
  onClearRuntimeLogs?: () => void;
  navigationTarget?: WorkshopNavigationTarget | null;
  onNavigationTargetConsumed?: () => void;
  onReload: (resource: WorkshopResource) => Promise<void>;
  change?: WorkshopChange;
  onChangeStatus: (change: WorkshopChange | undefined) => void;
  retryChange: () => Promise<boolean>;
  onStartSessionWithCard: (
    card: TavernCharacterCard,
    index: number,
    presetId?: string,
  ) => Promise<void>;
}

export interface WorkshopState extends WorkshopProps {
  docs: DataBankDocument[];
  shelf: Shelf;
  query: string;
  setQuery: (text: string) => void;
  busy: boolean;
  error: string;
  report: (message: string) => void;
  write: (
    resource: WorkshopResource | 'start',
    action: () => Promise<unknown>,
    success?: string,
  ) => Promise<boolean>;
  reloadPending: boolean;
  reloadBank: () => void;
  setImporting: (active: boolean) => void;
  retry: () => void;
}

export const Studio = createContext<WorkshopState | null>(null);
export function useWorkshop() {
  const state = useContext(Studio);
  if (!state) throw new Error('工坊尚未就绪。');
  return state;
}

const paths = {
  card: 'M8 3h13v16H8zM5 6H3v15h13M17 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M10 16a4.5 4 0 0 1 9 0',
  preset: 'M3 5h4m4 0h10M3 12h10m4 0h4M3 19h5m4 0h9M7 3v4h4V3zM13 10v4h4v-4zM8 17v4h4v-4z',
  worldbook: 'M3 5q4-2 9 1 5-3 9-1v15q-4-2-9 0-5-2-9 0zM12 6v14M6 9h3m-3 4h3m6-4h3',
  regex: 'M6 4H3v16h3M18 4h3v16h-3M8 16h.1M14 6v9m-4-7 8 5m-8 0 8-5',
  qr: 'M21 13a7 7 0 0 1-7 6H9l-5 3 1-5a8 8 0 0 1-2-5v-1a7 7 0 0 1 7-7h4a7 7 0 0 1 7 7zM8 10h8m-8 4h5',
  bank: 'M3 5h5v15H3zM3 9h5M10 3h4v17h-4zM16 6l4-1 3 14-4 1z',
  vars: 'M8 3C2 3 8 12 2 12c6 0 0 9 6 9M16 3c6 0 0 9 6 9-6 0 0 9-6 9M10 9l4 6m0-6-4 6',
  import: 'M12 16V3M7 8l5-5 5 5M4 14v6h16v-6',
  export: 'M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5',
  plus: 'M5 12h14M12 5v14',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15 15l5 5',
  more: 'M4 12h.2m7.7 0h.2m7.7 0h.2',
  close: 'M6 6l12 12M6 18 18 6',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  edit: 'M4 20l5-1 12-12-4-4L5 15zM14 6l4 4',
  remove: 'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
  up: 'M6 14l6-6 6 6',
  down: 'M6 10l6 6 6-6',
  check: 'M4 12l5 5L20 6',
  scan: 'M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M2 12h20M8 8h8m-8 8h5',
  distill: 'M9 3h6M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 15q2-2 5 0t5 0',
  image: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8h1',
  play: 'M5 12h14m-6-6 6 6-6 6',
  pin: 'M4 4q8-3 16 0v16l-8-5-8 5z',
};
export type SymbolName = keyof typeof paths;

export function Glyph({ name, size = 18 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3.4 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function IconButton({
  name,
  label,
  disabled,
  onClick,
  id,
}: {
  name: SymbolName;
  label: string;
  disabled?: boolean;
  onClick: () => void;
  id?: string;
}) {
  return (
    <button
      type="button"
      className="wk-icon"
      title={label}
      aria-label={label}
      data-testid={id}
      disabled={disabled}
      onClick={() => {
        tactile.tap();
        onClick();
      }}
    >
      <Glyph name={name} />
    </button>
  );
}

export function Switch({
  checked,
  label,
  onChange,
  disabled,
  id,
  compact = false,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      className={'wk-switch' + (compact ? ' is-compact' : '')}
      role="switch"
      aria-label={label}
      title={label}
      aria-checked={checked}
      data-testid={id}
      onClick={() => {
        tactile.toggle(!checked);
        onChange(!checked);
      }}
      disabled={disabled}
    >
      {!compact && <span>{label}</span>}
      <i aria-hidden="true" />
      <span className="wk-sr-only">{checked ? '开' : '关'}</span>
    </button>
  );
}

export function Segments<T extends string>({
  label,
  options,
  selected,
  select,
  id,
}: {
  label: string;
  options: Record<T, ReactNode>;
  selected: T;
  select: (value: T) => void;
  id?: string;
}) {
  const segRef = useRef<HTMLDivElement>(null);
  const pill = useSlidingIndicator(segRef, '[aria-pressed="true"]', `${selected}:${Object.keys(options).length}`);
  return (
    <div
      ref={segRef}
      className="wk-segments"
      role="group"
      aria-label={label}
      data-sliding-ready={pill.ready ? 'true' : 'false'}
    >
      {pill.ready && (
        <span
          aria-hidden="true"
          className="ub-seg-pill wk-segments-pill"
          style={{
            width: `${pill.width}px`,
            height: `${pill.height}px`,
            transform: `translate3d(${pill.x}px, ${pill.y}px, 0)`,
          }}
        />
      )}
      {(Object.keys(options) as T[]).map((k) => (
        <button
          type="button"
          key={k}
          aria-pressed={selected === k}
          data-testid={id && id + '-' + k}
          onClick={() => {
            if (selected !== k) tactile.select();
            select(k);
          }}
        >
          {options[k]}
        </button>
      ))}
    </div>
  );
}

export function matches(query: string, ...parts: (string | readonly string[] | undefined)[]) {
  const key = query.trim().toLowerCase();
  const contains = (p: string) => p.toLowerCase().includes(key);
  return !key || parts.some((p) => (typeof p === 'string' ? contains(p) : p?.some(contains)));
}

export function Search({
  label,
  value,
  setValue,
  id,
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  id?: string;
}) {
  return (
    <div className="wk-search">
      <Glyph name="search" size={19} />
      <input
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        data-testid={id}
        onChange={(e) => setValue(e.target.value)}
      />
      {value && <IconButton name="close" label="清空搜索" onClick={() => setValue('')} />}
    </div>
  );
}

export function Alert() {
  const { error, reloadPending, retry } = useWorkshop();
  return error ? (
    <div role="alert" className="wk-alert">
      {error}
      {reloadPending && (
        <button className="ub-btn" onClick={retry}>
          重新读取
        </button>
      )}
    </div>
  ) : null;
}

export function Empty({ hint, children }: { hint: string; children?: ReactNode }) {
  const { shelf, query, setQuery } = useWorkshop();
  return (
    <div className="wk-empty">
      {query ? (
        <>
          <span className="wk-empty-emblem" aria-hidden="true">
            <Glyph name="search" size={26} />
          </span>
          <h3>没有找到匹配项</h3>
          <button className="wk-link" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </>
      ) : (
        <>
          {children || (
            <span className="wk-empty-emblem" aria-hidden="true">
              <Glyph name={shelf} size={28} />
              <i className="wk-empty-seal" />
            </span>
          )}
          <h3>{shelf === 'bank' ? '还没有参考资料' : '还没有' + shelves[shelf]}</h3>
          <p>{hint}</p>
        </>
      )}
    </div>
  );
}

export function Frame({
  children,
  tools,
  search,
  accept = '.json,application/json',
  onNew,
  onFile,
  newLabel,
}: {
  children: ReactNode;
  tools?: ReactNode;
  search: string;
  accept?: string;
  onNew: () => void;
  onFile: (file: File) => Promise<void>;
  newLabel?: string;
}) {
  const { shelf, busy, query, setQuery, report, setImporting } = useWorkshop();
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const name = shelves[shelf];
  return (
    <>
      <div className="wk-toolbar">
        <Search label={search} id={'search-' + shelf} value={query} setValue={setQuery} />
        <div className="wk-actions">
          <input
            hidden
            disabled={busy || loading}
            type="file"
            accept={accept}
            data-testid={'input-import-' + shelf}
            ref={input}
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (!file || loading || busy) return;
              setLoading(true);
              setImporting(true);
              try {
                await onFile(file);
              } catch {
                report(name + '读取失败。请检查文件格式或重新选择本机文件，未发出请求。');
              } finally {
                setLoading(false);
                setImporting(false);
              }
            }}
          />
          <button
            type="button"
            className="ub-btn ub-btn-pill"
            data-testid={'btn-import-' + shelf}
            aria-label={'导入' + name}
            disabled={busy || loading}
            onClick={() => input.current?.click()}
          >
            <Glyph name="import" size={16} />
            {loading ? '读取中' : '导入'}
          </button>
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid={'new-' + shelf}
            disabled={busy || loading}
            aria-label={newLabel ?? '新建' + name}
            onClick={() => {
              report('');
              onNew();
            }}
          >
            <Glyph name="plus" size={16} />
            {newLabel ?? '新建'}
          </button>
        </div>
      </div>
      {tools && <div className="wk-tools">{tools}</div>}
      <Alert />
      {children}
    </>
  );
}

export function Sheet({
  title,
  children,
  footer,
  close,
  dirty = false,
  size = 'wide',
  back,
  resetKey,
  stable,
  locked = false,
  alert = false,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  close: () => void;
  dirty?: boolean;
  size?: 'wide' | 'normal' | 'small';
  back?: () => void;
  resetKey?: string | number;
  stable?: 'studio' | 'compact';
  locked?: boolean;
  alert?: boolean;
}) {
  const frame = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [discard, setDiscard] = useState(false);
  const closeRef = useRef(close);
  const titleId = useId();
  const { busy: editing, report, reloadPending } = useWorkshop();
  const busy = editing && !reloadPending;
  function dismiss() {
    if (busy || locked) return;
    if (dirty) {
      setDiscard(true);
      return;
    }
    report('');
    close();
  }
  closeRef.current = dismiss;
  const drag = useSheetDragDismiss({
    onDismiss: () => closeRef.current(),
    disabled: busy || locked,
    scrollContainerRef: scroll,
  });
  useLayoutEffect(() => {
    const sheet = frame.current!;
    const layer = sheet.parentElement!;
    const previous = document.activeElement;
    const siblings = Array.from(document.querySelectorAll('#root, .wk-shade')).filter(
      (n) => n !== layer && !n.hasAttribute('aria-hidden'),
    );
    sheet.focus({ preventScroll: true });
    siblings.forEach((n) => n.setAttribute('aria-hidden', 'true'));
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || layer.hasAttribute('aria-hidden')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focus = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:enabled,input:enabled,textarea:enabled,select:enabled,summary,a[href],[tabindex="0"]',
        ),
      ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
      const first = focus[0],
        last = focus[focus.length - 1];
      if (
        !sheet.contains(document.activeElement) ||
        document.activeElement === sheet ||
        (e.shiftKey ? document.activeElement === first : document.activeElement === last)
      ) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport) return;
      layer.style.height = viewport.height + 'px';
      layer.style.setProperty('--wk-viewport-height', viewport.height + 'px');
      layer.style.width = viewport.width + 'px';
      layer.style.top = viewport.offsetTop + 'px';
      layer.style.left = viewport.offsetLeft + 'px';
      layer.dataset.short = String(viewport.height < 430);
      const field = document.activeElement;
      if (
        field instanceof HTMLElement &&
        field.matches('input,textarea,select') &&
        sheet.contains(field)
      ) {
        const viewportBox = scroll.current?.getBoundingClientRect();
        const box = field.getBoundingClientRect();
        if (viewportBox && (box.bottom > viewportBox.bottom || box.top < viewportBox.top))
          field.scrollIntoView({ block: 'nearest' });
      }
    }
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    document.addEventListener('keydown', key);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      document.removeEventListener('keydown', key);
      siblings.forEach((n) => n.removeAttribute('aria-hidden'));
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [resetKey]);
  return createPortal(
    <div
      className="wk-shade"
      style={{ opacity: drag.backdropOpacity }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <section
        className={'wk wk-sheet wk-' + size}
        style={drag.sheetStyle}
        data-height={stable}
        ref={frame}
        role={alert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="workshop-sheet"
      >
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-sheet-handle" aria-hidden="true" />
          <header className="wk-sheet-header">
            {back && <IconButton name="back" label="返回" disabled={busy || locked} onClick={back} />}
            <h2 id={titleId}>{title}</h2>
            <IconButton
              name="close"
              label="关闭"
              id="close-workshop-sheet"
              onClick={dismiss}
              disabled={busy || locked}
            />
          </header>
        </div>
        <div className="wk-body" ref={scroll}>
          {children}
        </div>
        {!alert && <Alert />}
        {footer && <footer className="wk-footer">{footer}</footer>}
      </section>
      {discard && (
        <Confirm
          title="放弃本次修改？"
          detail="尚未保存的编辑会丢失，原件保持不变。"
          action="放弃修改"
          cancel={() => setDiscard(false)}
          accept={() => {
            report('');
            close();
          }}
        />
      )}
    </div>,
    document.body,
  );
}

export function Confirm({
  title,
  detail,
  action,
  cancel,
  accept,
}: {
  title: string;
  detail: string;
  action: string;
  cancel: () => void;
  accept: () => void;
}) {
  return (
    <Sheet
      title={title}
      close={cancel}
      size="small"
      alert
      footer={
        <>
          <button className="ub-btn" onClick={cancel}>
            取消
          </button>
          <button className="ub-btn wk-danger-fill" data-testid="confirm-workshop" onClick={accept}>
            {action}
          </button>
        </>
      }
    >
      <p className="wk-copy">{detail}</p>
    </Sheet>
  );
}

export function DeleteAction({
  name,
  remove,
  detail,
  label,
}: {
  name: string;
  remove: () => void;
  detail?: string;
  label?: string;
}) {
  const [ask, setAsk] = useState(false);
  const { busy } = useWorkshop();
  return (
    <>
      {label ? (
        <button
          className="wk-link wk-danger"
          aria-label={'删除' + name}
          disabled={busy}
          onClick={() => setAsk(true)}
        >
          <Glyph name="remove" size={16} />
          {label}
        </button>
      ) : (
        <IconButton
          label={'删除' + name}
          name="remove"
          onClick={() => setAsk(true)}
          disabled={busy}
        />
      )}
      {ask && (
        <Confirm
          title="确认删除？"
          detail={'将从本机删除「' + name + '」。' + (detail ?? '已保存的对话正文和原文件保留。')}
          action="确认删除"
          cancel={() => setAsk(false)}
          accept={() => {
            setAsk(false);
            remove();
          }}
        />
      )}
    </>
  );
}

export function NameSheet({
  kind,
  close,
  save,
}: {
  kind: 'preset' | 'worldbook';
  close: () => void;
  save: (name: string) => void;
}) {
  const [name, set] = useState('');
  const { busy } = useWorkshop();
  return (
    <Sheet
      title={'新建' + shelves[kind]}
      close={close}
      size="small"
      dirty={!!name}
      footer={
        <button
          className="ub-btn ub-btn-primary"
          data-testid={'btn-create-' + kind}
          disabled={busy || !name.trim()}
          onClick={() => save(name.trim())}
        >
          新建并编辑
        </button>
      }
    >
      <label>
        {shelves[kind]}名称
        <input
          className="ub-input"
          data-testid={'input-new-' + (kind === 'preset' ? 'preset' : 'wb') + '-name'}
          value={name}
          readOnly={busy}
          onChange={(e) => set(e.target.value)}
        />
      </label>
    </Sheet>
  );
}

export function NumberField({
  label,
  value,
  change,
  hint,
  id,
  integer = true,
  min,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  hint?: string;
  id?: string;
  integer?: boolean;
  min?: number;
}) {
  return (
    <label>
      {label}
      <input
        className="ub-input"
        type="text"
        inputMode={min !== undefined && min >= 0 ? (integer ? 'numeric' : 'decimal') : 'text'}
        data-testid={id}
        value={value}
        placeholder={hint}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
export function isNumber(text: string, integer = true, min?: number): boolean {
  const n = Number(text);
  return (
    text.trim() !== '' &&
    Number.isFinite(n) &&
    (!integer || Number.isInteger(n)) &&
    (min === undefined || n >= min)
  );
}

export function ExportAction({
  value,
  name,
  id,
  format = 'JSON',
  disabled,
  markdown,
}: {
  value: () => string;
  name: string;
  id: string;
  format?: string;
  disabled?: boolean;
  markdown?: string;
}) {
  const [original, setText] = useState<string>();
  const [mode, select] = useState<'json' | 'md'>('json');
  const [exportNote, setExportNote] = useState('');
  const md = markdown !== undefined && mode === 'md';
  const text = md ? markdown : original;
  const { report, busy } = useWorkshop();
  return (
    <>
      <IconButton
        label={'导出' + name}
        id={'export-' + id}
        name="export"
        disabled={disabled || busy}
        onClick={() => {
          try {
            select('json');
            setExportNote('');
            setText(value());
          } catch {
            report('无法整理导出内容，请检查原文件或可用空间。');
          }
        }}
      />
      {original !== undefined && text !== undefined && (
        <Sheet
          title={markdown !== undefined ? '导出资料' : '导出 ' + format}
          size="small"
          close={() => {
            setExportNote('');
            setText(undefined);
          }}
          footer={
            <>
              <CopyButton key={mode} value={text} label="一键复制" testId={'btn-copy-' + id} />
              <button
                className="ub-btn ub-btn-primary"
                data-testid={'download-' + id}
                onClick={() => {
                  const blob = new Blob([text], {
                    type: md ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
                  });
                  const fileName = name + (md ? '.md' : '.json');
                  void exportFile(blob, fileName).then(
                    (msg) => setExportNote(msg),
                    () => setExportNote('导出未完成，请改用一键复制或检查本机空间。'),
                  );
                }}
              >
                <Glyph name="export" />
                下载文件
              </button>
            </>
          }
        >
          <strong>{name}</strong>
          {markdown !== undefined && (
            <>
              <Segments
                options={{ json: '完整 JSON', md: 'Markdown' }}
                id="export-format"
                label="导出格式"
                selected={mode}
                select={(next) => {
                  setExportNote('');
                  select(next);
                }}
              />
              <p className="wk-note">
                {md ? '仅导出原文，保留换行与标记。' : '包含正文、标签、适用范围与关联会话编号。'}
              </p>
            </>
          )}
          <p className="wk-note">分享前请核对隐私内容。无法下载时可一键复制。</p>
          {exportNote && (
            <p className="wk-note" role="status" data-testid={'export-status-' + id}>
              {exportNote}
            </p>
          )}
          <details className="wk-details">
            <summary>核对导出内容</summary>
            <pre data-testid="export-body">{text}</pre>
          </details>
        </Sheet>
      )}
    </>
  );
}
