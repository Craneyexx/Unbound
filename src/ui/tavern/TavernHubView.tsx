import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DataBankDocument } from '@core/theater/dataBankAndRecap.js';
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
import { useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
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

export function TavernHubView(props: WorkshopProps) {
  const [shelf, select] = useState<Shelf>('card');
  const [queries, setQueries] = useState<Partial<Record<Shelf, string>>>({});
  const [variables, openVariables] = useState(false);
  const [docs, setDocs] = useState<DataBankDocument[]>([]);
  const [bankState, setBankState] = useState<'loading' | 'ready' | 'failed'>('loading');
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
  const shelfPill = useSlidingIndicator(shelvesRef, '[aria-selected="true"]', shelf);
  const query = queries[shelf] ?? '';
  function setQuery(text: string) {
    setQueries((q) => ({ ...q, [shelf]: text }));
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
    shelf,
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
  const Page = views[shelf];
  const missing = shelf === 'bank' ? undefined : props.workspace.missingRecords(shelf);
  // A stale list must block writes and sends until a fresh read, but should
  // never trap a reader inside that shelf while storage is unavailable.
  const switchingLocked =
    busy || importing || props.change?.phase === 'writing' || props.change?.phase === 'retrying';
  const change = (id: Shelf) => {
    if (switchingLocked || id === shelf) return;
    tactile.select();
    select(id);
    setError('');
    setNotice('');
    const main = root.current?.closest('main');
    if (main) main.scrollTop = 0;
  };
  return (
    <Studio.Provider value={state}>
      <div
        className="wk wk-hub"
        ref={root}
        data-testid="tavern-workshop"
        onClickCapture={(event) => {
          // WebKit does not normally focus tapped buttons. Capture the actual
          // invoker before a portal mounts so closing it restores keyboard focus.
          const button = event.target instanceof Element ? event.target.closest('button') : null;
          if (button && !button.disabled && document.activeElement !== button)
            button.focus({ preventScroll: true });
        }}
      >
        <header className="wk-head">
          <div className="wk-head-title">
            <h2 className="ub-editorial-heading">酒馆工坊</h2>
            <span className="wk-head-sub">
              {counts.card} 卡 · {counts.preset} 预设 · {counts.worldbook} 世界书
            </span>
          </div>
          <button
            className="wk-vars-btn"
            data-testid="workshop-vars"
            disabled={state.busy}
            onClick={() => {
              tactile.tap();
              setError('');
              openVariables(true);
            }}
          >
            <Glyph name="vars" size={16} />
            <span>全局变量</span>
            {Object.keys(props.globalVars).length > 0 && (
              <em className="wk-vars-count">{Object.keys(props.globalVars).length}</em>
            )}
          </button>
        </header>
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
        {notice && (
          <div className="wk-notice" role="status" data-testid="tavern-notice">
            <Glyph name="check" />
            {notice}
          </div>
        )}
        <section
          id="workshop-page"
          role="tabpanel"
          aria-labelledby={'workshop-tab-' + shelf}
          className="wk-page"
        >
          {missing && missing.size > 0 && (
            <div role="alert" className="wk-alert" data-testid="missing-workshop">
              {Array.from(missing.values()).join('、')} 暂不可读，已保留原件。请检查本机存储。
              <button
                className="ub-btn"
                disabled={busy}
                onClick={() =>
                  void refresh(shelf).catch(() => setError('列表读取失败，请稍后重试。'))
                }
              >
                重新读取
              </button>
            </div>
          )}
          {shelf === 'bank' && bankState !== 'ready' ? (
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
            <Page />
          )}
        </section>
        {variables && <GlobalVariables close={() => openVariables(false)} />}
      </div>
    </Studio.Provider>
  );
}
