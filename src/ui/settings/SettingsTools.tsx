import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '@app/ThemeProvider.js';
import { useSheetDragDismiss } from '@ui/components/primitives/index.js';

const strokes = {
  appearance: 'M4 20q3-1 2-4a3 3 0 1 1 5 3q-2 3-7 1ZM9 14l9-11q3-2 3 2l-9 11',
  'reading-craft': 'M3 5q4-2 9 1 5-3 9-1v14q-4-2-9 0-5-2-9 0ZM12 6v13',
  'vault-archive': 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  diagnostics: 'M4 3v11m0 4v3M12 3v4m0 4v10M20 3v9m0 4v5M2 16a2 2 0 1 0 4 0a2 2 0 0 0-4 0M10 9a2 2 0 1 0 4 0a2 2 0 0 0-4 0M18 14a2 2 0 1 0 4 0a2 2 0 0 0-4 0',
  hourglass: 'M6 3h12M6 21h12M7.5 3v3.2a4.5 4.5 0 0 0 1.8 3.6L12 12l2.7-2.2a4.5 4.5 0 0 0 1.8-3.6V3M7.5 21v-3.2a4.5 4.5 0 0 1 1.8-3.6L12 12l2.7 2.2a4.5 4.5 0 0 1 1.8 3.6V21',
  compass: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17ZM15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3Z',
  routes: 'M6 8v8M6 14q0-4 5-4h4q3 0 3-2M3 5a3 3 0 1 0 6 0a3 3 0 0 0-6 0M15 5a3 3 0 1 0 6 0a3 3 0 0 0-6 0M3 19a3 3 0 1 0 6 0a3 3 0 0 0-6 0',
  'text-params': 'M4 6h16M4 12h10M4 18h14M17 10v4m-2-2h4',
  cinema: 'M3 7h18v12H3ZM7 7l2-3h6l2 3M12 10.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
  reader: 'M3 5q4-2 9 1 5-3 9-1v14q-4-2-9 0-5-2-9 0ZM12 6v13',
  feedback: 'M11 5L6 9H3v6h3l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12',
  archive: 'M3 4h18v4H3ZM5 8v12h14V8M10 12h4',
  tavern: 'M12 3l9 4.5-9 4.5-9-4.5ZM3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5',
  advanced: 'M4 3v11m0 4v3M12 3v4m0 4v10M20 3v9m0 4v5M2 16a2 2 0 1 0 4 0a2 2 0 0 0-4 0M10 9a2 2 0 1 0 4 0a2 2 0 0 0-4 0M18 14a2 2 0 1 0 4 0a2 2 0 0 0-4 0',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M5 5l14 14M5 19 19 5',
  check: 'M4 12l5 5 11-11',
  up: 'M5 13l7-7 7 7M12 6v14',
  down: 'M5 11l7 7 7-7M12 18V4',
  edit: 'M4 20l1-5L17 3l4 4L9 19Z M14 6l4 4',
  remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  add: 'M5 12h14M12 5v14',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  import: 'M4 14v6h16v-6M12 3v12m-5-5 5 5 5-5',
  volume: 'M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07',
};

export function Ink({ name, size = 18 }: { name: keyof typeof strokes; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={strokes[name]} />
    </svg>
  );
}

/**
 * Functional live typography & surface specimen for Appearance settings.
 * Displays real active theme tokens, live serif size, and corner radius —
 * zero decorative slogans, zero floating moons or dashed rings.
 */
export function PaperSample() {
  const { tokens } = useTheme();
  return (
    <div className="pref-specimen" data-testid="appearance-specimen">
      <div className="pref-specimen-meta">
        <span className="pref-specimen-tag">
          <i aria-hidden="true" />
          {tokens.name} · {tokens.subtitle}
        </span>
        <span className="ub-mono pref-specimen-specs">
          {tokens.readingFontSizePx}px · R{tokens.radiusCardPx}
        </span>
      </div>
      <p className="ub-prose pref-specimen-line">
        雨落青石阶，装帧棉纸映出清晰宋体字迹。
      </p>
    </div>
  );
}

/**
 * Native-grade modal/bottom sheet with downward swipe-to-dismiss damping.
 * WebView 91 compatible (predates showModal()), keeping editors within visualViewport.
 */
export function SettingsSheet({
  title,
  children,
  actions,
  dismiss,
  busy = false,
  compact = false,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  dismiss: () => void;
  busy?: boolean;
  compact?: boolean;
}) {
  const id = useId();
  const sheet = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const close = useRef(() => {});
  close.current = () => {
    if (!busy) dismiss();
  };

  const drag = useSheetDragDismiss({
    onDismiss: () => close.current(),
    disabled: busy,
    scrollContainerRef: scroll,
  });

  useLayoutEffect(() => {
    const modal = sheet.current!;
    const shade = modal.parentElement!;
    const previous = document.activeElement;
    const root = document.getElementById('root');
    modal.focus({ preventScroll: true });
    root?.setAttribute('aria-hidden', 'true');
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport) return;
      shade.style.height = viewport.height + 'px';
      shade.style.top = viewport.offsetTop + 'px';
      shade.style.left = viewport.offsetLeft + 'px';
      shade.style.width = viewport.width + 'px';
      shade.dataset.short = String(viewport.height < 420);
      const el = document.activeElement;
      const body = scroll.current;
      if (!el || !body?.contains(el)) return;
      const field = el.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      if (field.bottom > bounds.bottom) body.scrollTop += field.bottom - bounds.bottom + 6;
      else if (field.top < bounds.top) body.scrollTop += field.top - bounds.top - 6;
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(
        modal.querySelectorAll<HTMLElement>(
          'button:enabled,input:enabled,textarea:enabled,select:enabled,summary',
        ),
      ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
      const first = items[0];
      const last = items[items.length - 1];
      if (
        document.activeElement === modal ||
        !modal.contains(document.activeElement) ||
        document.activeElement === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    document.addEventListener('keydown', key);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      document.removeEventListener('keydown', key);
      root?.removeAttribute('aria-hidden');
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="pref-shade"
      style={{ opacity: drag.backdropOpacity }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          close.current();
        }
      }}
    >
      <section
        ref={sheet}
        className="prefs pref-sheet"
        style={drag.sheetStyle}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={id}
        data-compact={compact}
        data-testid="settings-sheet"
      >
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-sheet-handle" aria-hidden="true" />
          <header>
            <h2 className="ub-editorial-heading" id={id}>
              {title}
            </h2>
            <button
              className="pref-quiet"
              data-testid="settings-close"
              aria-label="关闭"
              disabled={busy}
              onClick={dismiss}
            >
              <Ink name="close" />
            </button>
          </header>
        </div>
        <div className="pref-scroll" ref={scroll}>
          {children}
        </div>
        <footer>{actions}</footer>
      </section>
    </div>,
    document.body,
  );
}
