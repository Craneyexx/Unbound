import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  cinemaImageMime,
  type CinemaGalleryStore,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import { usesNativePicker } from '@adapters/capacitor/exportCopy.js';
import { exportFile } from '@ui/components/exportFile.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { CinemaTarget } from './CinemaStudio.js';

const iconPaths = {
  camera: 'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  film: 'M3 3h18v18H3z M7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10',
  back: 'M14.5 5 7.5 12l7 7',
  next: 'M9.5 5l7 7-7 7',
  close: 'M5 5l14 14M19 5 5 19',
  copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  zoom: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5M8 10.5h5M10.5 8v5',
  retake: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  image: 'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.01',
  settings: 'M4 6h6m4 0h6M10 4v4m4 4h6M4 12h6m4-2v4M4 18h3m4 0h9M7 16v4',
  location: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  check: 'm4 12 5 5L20 6',
  plus: 'M5 12h14M12 5v14',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  frame: 'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M9 12h6m-3-3v6',
  portrait: 'M17 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM4 21a8 6 0 0 1 16 0',
};

export function CinemaIcon({ name, size = 18 }: { name: keyof typeof iconPaths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export function shotCaption(shot: CinemaShotRecord) {
  return shot.origin === 'cast-portrait'
    ? (shot.targetCastNames.join('、') || '人物') + ' · 定妆'
    : '第 ' + (shot.turnSequence ?? '—') + ' 幕';
}

/** The gallery and the lightbox must number the same set, even after a swipe. */
export function cinemaReelKey(shot: CinemaShotRecord) {
  const id = shot.origin === 'scene-shot' ? shot.turnId : shot.targetCastIds[0];
  return shot.origin + '/' + (id || shot.id);
}

interface ShotProps {
  shot: CinemaShotRecord;
  store: CinemaGalleryStore;
}

/** Only read visible thumbnails. On a long transcript, do not retain every Base64 string. */
export function ShotPicture({
  shot,
  store,
  testId,
  onRatio,
  mistReveal = false,
}: ShotProps & {
  testId?: string;
  onRatio?: (value: number) => void;
  mistReveal?: boolean;
}) {
  const node = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [source, setSource] = useState<{ path: string; url: string | null } | null>(null);
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  useEffect(() => {
    const element = node.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: '160px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    if (visible) {
      void store
        .readPreview(shot)
        .then((result) => {
          if (!active) return;
          if (!result) {
            setSource({ path: shot.filePath, url: null });
            return;
          }
          const mime = cinemaImageMime(result.bytes);
          objectUrl = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: mime }));
          setSource({ path: shot.filePath, url: objectUrl });
        })
        .catch(() => {
          if (active) setSource({ path: shot.filePath, url: null });
        });
    } else {
      setSource(null);
    }
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [store, shot, visible]);
  const url = source?.path === shot.filePath ? source.url : undefined;
  const isLoaded = loadedPath === shot.filePath;
  return (
    <span
      ref={node}
      className={'ub-cin-picture' + (mistReveal ? ' is-mist-stage' : '')}
      data-loaded={isLoaded ? 'true' : 'false'}
    >
      {url ? (
        <img
          src={url}
          alt={shotCaption(shot)}
          data-testid={testId}
          className={mistReveal ? 'ub-cin-mist-img' + (isLoaded ? ' is-revealed' : '') : undefined}
          onLoad={({ currentTarget: img }) => {
            setLoadedPath(shot.filePath);
            if (onRatio && img.naturalWidth > 0 && img.naturalHeight > 0) {
              onRatio(img.naturalWidth / img.naturalHeight);
            }
          }}
          onError={() => setSource({ path: shot.filePath, url: null })}
        />
      ) : (
        <span className="ub-cin-missing">
          <CinemaIcon name="image" size={22} />
          {url === null ? '图片不可用' : null}
        </span>
      )}
    </span>
  );
}

/** Reserve space before lazy loading. A legacy archive may only provide dimensions on decode. */
export function ShotButton({
  shot,
  store,
  imageTestId,
  mistReveal = false,
  children,
  ...props
}: ShotProps &
  ButtonHTMLAttributes<HTMLButtonElement> & { imageTestId?: string; mistReveal?: boolean }) {
  const [measured, setMeasured] = useState<{ id: string; ratio: number }>();
  const size = shot.pixelSize;
  const actual = size && size.width > 0 && size.height > 0 ? size.width / size.height : undefined;
  const ratio =
    actual ??
    (measured?.id === shot.id ? measured.ratio : undefined) ??
    (shot.origin === 'scene-shot' ? 3 / 2 : 2 / 3);
  return (
    <button
      type="button"
      {...props}
      style={{ '--cin-ratio': ratio, '--cin-height': 100 / ratio + '%' } as CSSProperties}
    >
      <ShotPicture
        shot={shot}
        store={store}
        testId={imageTestId}
        mistReveal={mistReveal}
        onRatio={
          actual || measured?.id === shot.id
            ? undefined
            : (next) => setMeasured({ id: shot.id, ratio: next })
        }
      />
      {children}
    </button>
  );
}

export function InlineShots({
  shots,
  reel = shots,
  store,
  onTarget,
  disabled = false,
}: {
  shots: CinemaShotRecord[];
  reel?: CinemaShotRecord[];
  store: CinemaGalleryStore;
  onTarget: (target: CinemaTarget) => void;
  disabled?: boolean;
}) {
  const [selected, setSelected] = useState<{ first: string; id: string } | null>(null);
  const first = shots[0]?.id;
  if (!first) return null;
  const index =
    selected?.first === first
      ? Math.max(
          0,
          shots.findIndex((s) => s.id === selected.id),
        )
      : 0;
  const shot = shots[index];
  const version = reel.length - reel.indexOf(shot);
  const step = (offset: number) => {
    tactile.select();
    setSelected({ first, id: shots[(index + offset + shots.length) % shots.length].id });
  };
  return (
    <figure className="ub-cin-inline" data-testid="turn-cinema-shot" data-shot-id={shot.id}>
      <ShotButton
        shot={shot}
        store={store}
        mistReveal
        className="ub-cin-still"
        type="button"
        aria-label={'查看原图，' + shotCaption(shot)}
        data-testid="btn-open-lightbox"
        onClick={() => {
          tactile.tap();
          onTarget({ kind: 'lightbox', shotId: shot.id });
        }}
      />
      <figcaption className="ub-cin-caption-quiet">
        {shots.length > 1 ? (
          <span className="ub-cin-step">
            <button
              type="button"
              aria-label="上一张分镜"
              data-testid="btn-shot-prev"
              onClick={() => step(1)}
            >
              <CinemaIcon name="back" size={14} />
            </button>
            <span aria-live="polite" data-testid="shot-version">
              第 {version} 版
            </span>
            <button
              type="button"
              aria-label="下一张分镜"
              data-testid="btn-shot-next"
              onClick={() => step(-1)}
            >
              <CinemaIcon name="next" size={14} />
            </button>
          </span>
        ) : (
          <span className="ub-cin-caption-label">
            {reel.length > 1 ? '第 ' + version + ' 版' : '本幕分镜'}
          </span>
        )}
        <button
          type="button"
          className="ub-cin-link ub-cin-retake-quiet"
          data-testid="btn-retake-shot"
          disabled={disabled}
          onClick={() => {
            tactile.tap();
            onTarget({ kind: 'retake', shotId: shot.id });
          }}
        >
          <CinemaIcon name="retake" size={14} /> 重拍
        </button>
      </figcaption>
    </figure>
  );
}

function pngBlob(img: HTMLImageElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context || !canvas.width || !canvas.height) return reject(new Error('decode'));
    context.drawImage(img, 0, 0);
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), 'image/png');
  });
}

async function copyImage(img: HTMLImageElement, blob: Blob) {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      // Give WebKit the promise in the click handler, before user activation expires.
      const png = blob.type === 'image/png' ? blob : pngBlob(img);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return '图片已复制';
    } catch {
      // Fall through to guidance without flooding clipboard with multi-MB base64 strings
    }
  }
  return '当前环境不支持直接复制图片，请点击「导出原图」保存。';
}

async function exportImage(shot: CinemaShotRecord, blob: Blob, url: string) {
  const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1];
  const filename =
    shotCaption(shot).replace(/[\\/:*?"<>|]/g, '_') + '-' + shot.createdAt + '.' + ext;
  if (usesNativePicker()) return exportFile(blob, filename);
  if (navigator.share && navigator.canShare && typeof File !== 'undefined') {
    const share = { files: [new File([blob], filename, { type: blob.type })] };
    if (navigator.canShare(share)) {
      try {
        await navigator.share(share);
        return '已交给系统分享';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return '已取消分享';
      }
    }
  }
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return '已请求下载。若系统未响应，可点「复制图片」。';
}

export function CinemaLightbox({
  shot,
  shots,
  store,
  onClose,
  onSelectShot,
  onRetake,
  onDeleteShot,
}: ShotProps & {
  shots: readonly CinemaShotRecord[];
  onClose: () => void;
  onSelectShot?: (shotId: string) => void;
  onRetake?: (shotId: string) => void;
  onDeleteShot?: (shot: CinemaShotRecord) => Promise<void>;
}) {
  const reel = useMemo(() => {
    const key = cinemaReelKey(shot);
    return shots.filter(
      (item) => item.sessionId === shot.sessionId && cinemaReelKey(item) === key,
    );
  }, [shots, shot]);
  const reelIndex = reel.findIndex((item) => item.id === shot.id);
  const version = reelIndex < 0 ? null : reel.length - reelIndex;
  const canStepVariant = !!onSelectShot && reel.length > 1 && reelIndex >= 0;
  const stepVariant = (delta: 1 | -1) => {
    if (!canStepVariant || !onSelectShot) return;
    const next = reel[(reelIndex + delta + reel.length) % reel.length];
    if (next) {
      tactile.select();
      onSelectShot(next.id);
    }
  };
  const wrap = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [data, setData] = useState<{ bytes: Uint8Array; mimeType: string } | null>();
  const close = useRef(onClose);
  close.current = onClose;
  const stepRef = useRef(stepVariant);
  stepRef.current = stepVariant;
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [swipeX, setSwipeX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [notice, setNotice] = useState('');
  const [size, setSize] = useState('');
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const zoom = scale > 1.05;
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);
  const panStartRef = useRef<{
    id: number;
    x: number;
    y: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressImageClickRef = useRef(false);

  const resetTransform = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setSwipeX(0);
    setIsDragging(false);
  };

  useEffect(() => {
    setConfirmDelete(false);
    setNotice('');
    setSize('');
    setChromeVisible(true);
    resetTransform();
    let current = true;
    void store
      .readShotBytes(shot)
      .then((bytes) => {
        if (current) setData(bytes ? { bytes, mimeType: cinemaImageMime(bytes) } : null);
      })
      .catch(() => {
        if (current) setData(null);
      });
    return () => {
      current = false;
    };
  }, [shot, store]);
  const [source, setSource] = useState<{ blob: Blob; url: string } | null>(null);
  const backdropDownRef = useRef(false);
  useEffect(() => {
    if (!data) {
      setSource(null);
      return;
    }
    const blob = new Blob([new Uint8Array(data.bytes)], { type: data.mimeType });
    const url = URL.createObjectURL(blob);
    setSource({ blob, url });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [data]);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    wrap.current?.querySelector('button')?.focus({ preventScroll: true });
    const backgrounds = Array.from(document.querySelectorAll<HTMLElement>('#root, .st-shade')).map(
      (node) => ({ node, hidden: node.getAttribute('aria-hidden') }),
    );
    for (const { node } of backgrounds) node.setAttribute('aria-hidden', 'true');
    function onKey(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepRef.current(1);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepRef.current(-1);
        return;
      }
      if (event.key !== 'Tab' || !wrap.current) return;
      const buttons = Array.from(wrap.current.querySelectorAll('button:not(:disabled)'));
      const active = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = (active + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault();
      event.stopPropagation();
      (buttons[next] as HTMLButtonElement)?.focus({ preventScroll: true });
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      for (const { node, hidden } of backgrounds) {
        if (hidden === null) node.removeAttribute('aria-hidden');
        else node.setAttribute('aria-hidden', hidden);
      }
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);

  const toggleZoom = () => {
    tactile.tap();
    if (zoom) {
      resetTransform();
    } else {
      setScale(2.1);
      setPan({ x: 0, y: 0 });
      setSwipeX(0);
    }
  };

  const handleLensPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!source) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = { dist: Math.max(12, dist), startScale: scale };
      panStartRef.current = null;
      setIsDragging(true);
      suppressImageClickRef.current = true;
      return;
    }
    if (pointersRef.current.size === 1 && e.button === 0) {
      panStartRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        originX: pan.x,
        originY: pan.y,
        moved: false,
      };
    }
  };

  const handleLensPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const nextScale = Math.max(1, Math.min(4, pinchRef.current.startScale * (dist / pinchRef.current.dist)));
      setScale(nextScale);
      if (nextScale <= 1.02) setPan({ x: 0, y: 0 });
      return;
    }

    const start = panStartRef.current;
    if (!start || start.id !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 8) return;
    start.moved = true;
    suppressImageClickRef.current = true;
    setIsDragging(true);

    if (scale > 1.05) {
      const limitX = Math.max(120, window.innerWidth * 0.45 * (scale - 1));
      const limitY = Math.max(120, window.innerHeight * 0.45 * (scale - 1));
      setPan({
        x: Math.max(-limitX, Math.min(limitX, start.originX + dx)),
        y: Math.max(-limitY, Math.min(limitY, start.originY + dy)),
      });
    } else if (canStepVariant && Math.abs(dx) > Math.abs(dy)) {
      setSwipeX(dx * 0.65);
    }
  };

  const handleLensPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    const start = panStartRef.current;
    if (start && start.id === e.pointerId) {
      panStartRef.current = null;
      const dx = e.clientX - start.x;
      if (scale <= 1.05 && canStepVariant && Math.abs(dx) > 54) {
        stepVariant(dx < 0 ? -1 : 1);
      }
      setSwipeX(0);
      setIsDragging(false);
    }
    if (scale < 1.04) {
      setScale(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const transfer = async (copy: boolean) => {
    if (!source || !image.current || pending) return;
    setPending(true);
    try {
      setNotice(
        copy
          ? await copyImage(image.current, source.blob)
          : await exportImage(shot, source.blob, source.url),
      );
    } catch {
      setNotice(
        copy ? '系统未允许复制，可尝试导出原图或长按图片。' : '系统未允许下载，可尝试复制图片。',
      );
    } finally {
      setPending(false);
    }
  };
  const handleDelete = async () => {
    if (!onDeleteShot || pending) return;
    setPending(true);
    try {
      const remaining = reel.filter((item) => item.id !== shot.id);
      await onDeleteShot(shot);
      if (remaining.length > 0 && onSelectShot) {
        onSelectShot(remaining[0].id);
      } else {
        onClose();
      }
    } catch {
      setNotice('删除未完成，请检查本机存储。');
      setConfirmDelete(false);
    } finally {
      setPending(false);
    }
  };

  const imgTransformStyle: CSSProperties = {
    transform: `translate3d(${pan.x + swipeX}px, ${pan.y}px, 0) scale(${scale})`,
    transition: isDragging ? 'none' : undefined,
  };

  return createPortal(
    <div
      className={'ub-cin-lightbox' + (chromeVisible ? '' : ' is-chrome-hidden')}
      ref={wrap}
      role="dialog"
      aria-modal="true"
      aria-label="原图预览"
      data-testid="cinema-lightbox"
      data-zoom-scale={scale.toFixed(2)}
      onPointerDown={(event) => {
        backdropDownRef.current =
          event.target === event.currentTarget ||
          (event.target instanceof Element && event.target.classList.contains('ub-cin-lens'));
      }}
      onClick={(event) => {
        const isBackdrop =
          event.target === event.currentTarget ||
          (event.target instanceof Element && event.target.classList.contains('ub-cin-lens'));
        if (backdropDownRef.current && isBackdrop && !suppressImageClickRef.current) {
          onClose();
        }
        backdropDownRef.current = false;
        suppressImageClickRef.current = false;
      }}
    >
      <header className="ub-cin-lightbox-bar">
        <span>{shotCaption(shot)}</span>
        {version && (
          <small data-testid="cinema-lightbox-version">
            第 {version} 版 / 共 {reel.length} 版
          </small>
        )}
        {canStepVariant && (
          <span className="ub-cin-lightbox-step">
            <button
              type="button"
              aria-label="上一版变体"
              data-testid="btn-lightbox-prev"
              onClick={() => stepVariant(1)}
            >
              <CinemaIcon name="back" size={18} />
            </button>
            <button
              type="button"
              aria-label="下一版变体"
              data-testid="btn-lightbox-next"
              onClick={() => stepVariant(-1)}
            >
              <CinemaIcon name="next" size={18} />
            </button>
          </span>
        )}
        <button
          type="button"
          aria-label="关闭原图"
          data-testid="btn-close-lightbox"
          onClick={onClose}
        >
          <CinemaIcon name="close" size={22} />
        </button>
      </header>
      <div
        className={'ub-cin-lens' + (zoom ? ' is-zoomed' : '')}
        onPointerDown={handleLensPointerDown}
        onPointerMove={handleLensPointerMove}
        onPointerUp={handleLensPointerUp}
        onPointerCancel={handleLensPointerUp}
      >
        {source ? (
          <img
            ref={image}
            alt={shotCaption(shot)}
            src={source.url}
            style={imgTransformStyle}
            draggable={false}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressImageClickRef.current) {
                suppressImageClickRef.current = false;
                return;
              }
              setChromeVisible((prev) => !prev);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              toggleZoom();
            }}
            onLoad={(event) =>
              setSize(event.currentTarget.naturalWidth + ' × ' + event.currentTarget.naturalHeight)
            }
            onError={() => setData(null)}
          />
        ) : (
          <p>{data === undefined ? '正在读取原图…' : '本机没有可用原图，请核对归档附件。'}</p>
        )}
      </div>
      <footer className="ub-cin-lightbox-bar">
        <div role="status">
          {notice || size}
          {canStepVariant && !notice ? ' · 左右滑动切换版本' : ''}
        </div>
        <section>
          <button
            disabled={!size || !source}
            type="button"
            aria-pressed={zoom}
            data-testid="btn-lightbox-zoom"
            onClick={toggleZoom}
          >
            <CinemaIcon name="zoom" /> {zoom ? '适应屏幕' : '放大'}
          </button>
          {onRetake && shot.origin === 'scene-shot' && (
            <button
              disabled={pending}
              type="button"
              data-testid="btn-lightbox-retake"
              onClick={() => {
                tactile.tap();
                onRetake(shot.id);
              }}
            >
              <CinemaIcon name="retake" /> 重拍
            </button>
          )}
          <button
            disabled={!source || !size || pending}
            type="button"
            data-testid="btn-copy-image"
            onClick={() => void transfer(true)}
          >
            <CinemaIcon name="copy" />
            复制图片
          </button>
          <button
            disabled={!source || !size || pending}
            type="button"
            data-testid="btn-export-image"
            onClick={() => void transfer(false)}
          >
            <CinemaIcon name="download" />
            导出原图
          </button>
          {onDeleteShot &&
            (confirmDelete ? (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirmDelete(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  data-testid="btn-confirm-delete-shot"
                  disabled={pending}
                  onClick={() => void handleDelete()}
                >
                  <CinemaIcon name="trash" /> 确认删除
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid="btn-lightbox-delete"
                disabled={pending}
                onClick={() => setConfirmDelete(true)}
              >
                <CinemaIcon name="trash" /> 删除
              </button>
            ))}
        </section>
      </footer>
    </div>,
    document.body,
  );
}
