import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { useSheetDragDismiss } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

const paths = {
  menu: 'M4 6h16M4 12h12M4 18h16',
  deck: 'm5 19-3-12 4-1m13 13 3-12-4-1M8 3h8v17H8zM12 8l1.8 3-1.8 3-1.8-3z',
  next: 'M9 5l7 7-7 7',
  prev: 'M15 5l-7 7 7 7',
  down: 'M5 9l7 7 7-7',
  close: 'M5 5l14 14M5 19 19 5',
  more: 'M4 12h1m6.5 0h1m6.5 0h1',
  refresh: 'M4 5v5h5M4 10A8 8 0 1 1 5 17',
  cinema: 'M3 7h5l1.5-3h5L16 7h5v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0z',
  gallery: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8h1',
  branches:
    'M7 7v10M7 14c0-5 10 0 10-7M4.5 4.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M14.5 4.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M4.5 19.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  memory: 'M4 5q4-2 8 1 4-3 8-1v14q-4-2-8 1-4-3-8-1zM12 6v14M15 9h2m-2 3h2',
  mode: 'm12 2 10 10-10 10L2 12zM12 7v1m0 4v.2m0 4v1',
  visual: 'M3 19 9 5l6 14M5 15h8m4-8h5m-5 5h5m-5 5h5',
  cast: 'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 20a8 7 0 0 1 16 0m-1-16q5 4 0 8',
  session: 'M9 4H4v16h5M15 4h5v16h-5M9 12h6M12 9v6',
  bank: 'M3 4h4v16H3zM10 4h3v16h-3zM16 5l3-1 3 15-3 1z',
  logs: 'M5 3h10l4 4v14H5zM9 9h3m-3 4h6m-6 4h6',
  recap: 'M3 12a9 9 0 1 0 3-6L3 9m0-5v5h5m4-2v6l3 2',
  spark: 'M10 3q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9M19 2v6m-3-3h6',
  plus: 'M5 12h14M12 5v14',
  send: 'M12 21V4m-7 7 7-7 7 7',
};
export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3.2 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export const sections = {
  branches: '存档与分支',
  memory: '本局记忆',
  recap: '前情提要',
  cast: '人物工作室',
  cinema: '导演摄影棚',
  gallery: '本机画廊',
  mode: '互动与预设',
  visual: '舞台排版',
  bank: '参考资料库',
  session: '本局变量',
  logs: '请求日志',
};
export type Section = keyof typeof sections;
export type Panel = Section | 'menu' | 'suggestions' | 'tools' | 'edit' | 'recovery';

export function StageMenu({
  session,
  onOpen,
  onNew,
  badges,
}: {
  session: TheaterSession | null;
  onOpen: (p: Section) => void;
  onNew: () => void;
  badges?: Partial<Record<Section, number>>;
}) {
  const links = (items: Section[]) =>
    items.map((k) => {
      const count = badges?.[k] ?? 0;
      return (
        <button
          key={k}
          className="st-entry"
          data-testid={'drawer-tab-' + k}
          onClick={() => {
            tactile.tap();
            onOpen(k);
          }}
        >
          <span className="st-entry-icon" aria-hidden="true">
            <Icon name={k} size={19} />
          </span>
          <span className="st-entry-label">{sections[k]}</span>
          {count > 0 && (
            <small className="st-entry-badge" data-testid={'drawer-badge-' + k}>
              {count}
            </small>
          )}
          <Icon name="next" size={14} />
        </button>
      );
    });
  return (
    <>
      <div className="st-menu-heading">
        <span className="st-menu-folio-mark" aria-hidden="true">
          <span className="st-menu-ribbon" />
        </span>
        <div>
          <strong>{session?.title || '未完剧场'}</strong>
          <small className="st-menu-meta">
            {session ? (
              <>
                <span>第 {session.messages.length} 幕</span>
                <span>{session.castDossiers?.length || 0} 位人物</span>
                {session.pureTavernMode && <span>纯酒馆</span>}
              </>
            ) : (
              <span>从空白开局，或导入一份聊天记录</span>
            )}
          </small>
        </div>
        <button
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-new-session"
          onClick={() => {
            tactile.tap();
            onNew();
          }}
        >
          <Icon name="plus" size={16} />
          新建
        </button>
      </div>
      <div className="st-menu-grid">
        {links(
          session ? ['branches', 'recap', 'memory', 'cast', 'cinema', 'gallery'] : ['branches'],
        )}
      </div>
      {session && (
        <>
          <h4 className="st-caption">本局设置</h4>
          <div className="st-menu-grid">{links(['mode', 'visual', 'bank', 'session', 'logs'])}</div>
        </>
      )}
    </>
  );
}

// A portal keeps fixed layers clear of the rail, clipped workspace and mobile dock.
export function StageSheet({
  title,
  onClose,
  onBack,
  backLabel = '返回舞台菜单',
  children,
  compact = false,
  panel,
}: {
  title: string;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  children: ReactNode;
  compact?: boolean;
  panel: Panel;
}) {
  const frame = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const drag = useSheetDragDismiss({
    onDismiss: () => close.current(),
    scrollContainerRef: bodyRef,
  });
  useLayoutEffect(() => {
    const sheet = frame.current;
    if (!sheet) return;
    const previous = document.activeElement;
    const root = document.getElementById('root');
    sheet.focus({ preventScroll: true });
    root?.setAttribute('aria-hidden', 'true');
    // A roster, form or confirmation can replace its focused control without changing panels.
    // Never reclaim focus from a lightbox above this sheet or from a clipboard fallback.
    const restore = () => {
      if (
        sheet.isConnected &&
        !sheet.closest('[aria-hidden="true"]') &&
        (document.activeElement === document.body || root?.contains(document.activeElement))
      ) {
        sheet.focus({ preventScroll: true });
      }
    };
    const changes = new MutationObserver(restore);
    changes.observe(sheet, {
      childList: true,
      subtree: true,
      attributeFilter: ['disabled', 'hidden'],
    });
    root?.addEventListener('focusin', restore);
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || sheet.closest('[aria-hidden="true"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const stops = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, summary, [tabindex="0"]',
        ),
      ).filter((x) => x.tabIndex >= 0 && x.getClientRects().length);
      const last = stops[stops.length - 1],
        first = stops[0];
      if (!sheet.contains(document.activeElement) || document.activeElement === sheet) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      changes.disconnect();
      root?.removeEventListener('focusin', restore);
      document.removeEventListener('keydown', key);
      root?.removeAttribute('aria-hidden');
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (frame.current) {
      frame.current.querySelector('.st-sheet-body')!.scrollTop = 0;
      frame.current.focus({ preventScroll: true });
    }
  }, [panel, title]);
  return createPortal(
    <div
      className="st-shade"
      data-testid="theater-drawer"
      style={{ opacity: drag.backdropOpacity }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={frame}
        className={'st-sheet' + (compact ? ' st-compact' : '')}
        style={drag.sheetStyle}
        data-panel={panel}
      >
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-sheet-handle" aria-hidden="true" />
          <header className="st-sheet-header">
            {onBack && (
              <button
                className="st-icon"
                data-testid="btn-sheet-back"
                aria-label={backLabel}
                onClick={onBack}
              >
                <Icon name="prev" />
              </button>
            )}
            <h2>{title}</h2>
            <button
              className="st-icon"
              data-testid="btn-close-sheet"
              aria-label="关闭"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </header>
        </div>
        <div className="st-sheet-body" ref={bodyRef}>{children}</div>
      </section>
    </div>,
    document.body,
  );
}

export async function saveText(value: string, name: string, type: string): Promise<string> {
  const { exportFile } = await import('@ui/components/exportFile.js');
  return exportFile(new Blob([value], { type: type + ';charset=utf-8' }), name);
}
