/**
 * TheaterLobby — YueJing-Aligned Compact Story Hub (「文学剧场」大厅).
 *
 * Clean, calm, scroll-short 4-tier hierarchy modeled after YueJing's `StoryHubView`:
 * 1. Primary Launch Action ("开启新故事" from Bookshelf) + Twin Compact Actions ("角色卡或空白开局" | "导入聊天").
 * 2. "继续游玩" — Focused single latest session card (cover/seal, title, turns, relative time, 1-tap enter).
 * 3. Subtle single-line Model & Preset status bar (1-tap jump to Workshop/Settings configuration).
 * 4. "其他故事" — Clean compact list of remaining local sessions.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BookRecord } from '@core/books/bookStore.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { CollapsibleHeader, YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { branchTitle } from './StageRecords.js';
import { Icon } from './StageUI.js';

export interface TheaterLobbyProps {
  sessions: TheaterSession[];
  activeSessionId: string | null;
  books: BookRecord[];
  coverUrlMap: Record<string, string>;
  cards: TavernCharacterCard[];
  hasConfiguredModel?: boolean;
  activePresetName?: string;
  busy?: boolean;
  onEnterSession: (id: string) => void;
  onCreateFreeSession: () => void;
  onCreateGroupSession?: () => void;
  onOpenBookPicker: () => void;
  onOpenCardPicker: () => void;
  onOpenImportBranches: () => void;
  onOpenConfigure?: () => void;
  onDeleteSession?: (id: string) => Promise<void>;
  onRenameSession?: (session: TheaterSession, nextTitle: string) => Promise<void>;
}

function formatRelativeStamp(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

function getSessionExcerptPreview(session: TheaterSession): string {
  const last = [...session.messages].reverse().find((m) => m.content.trim());
  if (last) {
    const cleaned = last.content
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/<UB_MEMORY_V1>[\s\S]*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned.length > 64 ? `${cleaned.slice(0, 64)}…` : cleaned;
  }
  if (session.canon?.excerpt) {
    const cleaned = session.canon.excerpt.replace(/\s+/g, ' ').trim();
    return cleaned.length > 64 ? `${cleaned.slice(0, 64)}…` : cleaned;
  }
  return '新卷已备妥，点入即可续写第一幕。';
}

export const TheaterLobby: React.FC<TheaterLobbyProps> = ({
  sessions,
  activeSessionId,
  books,
  coverUrlMap,
  cards,
  hasConfiguredModel,
  activePresetName,
  busy = false,
  onEnterSession,
  onCreateFreeSession,
  onCreateGroupSession,
  onOpenBookPicker,
  onOpenCardPicker,
  onOpenImportBranches,
  onOpenConfigure,
  onDeleteSession,
  onRenameSession,
}) => {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | null>(null);
  const [openMenuDropUp, setOpenMenuDropUp] = useState(false);
  const [confirmDeleteSession, setConfirmDeleteSession] = useState<TheaterSession | null>(null);
  const [renameTarget, setRenameTarget] = useState<TheaterSession | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [mutating, setMutating] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!openMenuSessionId) return;
    const handleClick = () => setOpenMenuSessionId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuSessionId(null);
    };
    document.addEventListener('click', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenuSessionId]);

  useEffect(() => {
    if (!confirmDeleteSession && !renameTarget) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mutating) {
        setConfirmDeleteSession(null);
        setRenameTarget(null);
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [confirmDeleteSession, renameTarget, mutating]);

  const hasSessionMenu = Boolean(onDeleteSession || onRenameSession);

  const handleConfirmDelete = async () => {
    if (!confirmDeleteSession || !onDeleteSession || mutating) return;
    const target = confirmDeleteSession;
    setMutating(true);
    setActionNotice(null);
    try {
      await onDeleteSession(target.id);
      setConfirmDeleteSession(null);
      setActionNotice(`已删除「${branchTitle(target).base}」。`);
    } catch {
      setActionNotice('删除未完成，请检查本机存储后重试。');
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmRename = async () => {
    const trimmed = renameValue.trim();
    if (!renameTarget || !onRenameSession || !trimmed || mutating) return;
    const target = renameTarget;
    setMutating(true);
    setActionNotice(null);
    try {
      await onRenameSession(target, trimmed);
      setRenameTarget(null);
      setActionNotice(`已重命名为「${trimmed}」。`);
    } catch {
      setActionNotice('重命名未保存，请检查本机存储后重试。');
    } finally {
      setMutating(false);
    }
  };

  const renderSessionMenu = (session: TheaterSession) => {
    if (!hasSessionMenu) return null;
    const isOpen = openMenuSessionId === session.id;
    const displayName = branchTitle(session).base;
    return (
      <div className="ub-book-menu-anchor st-lobby-menu-anchor" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="ub-book-more-btn st-lobby-more-btn"
          aria-label={`管理故事：${displayName}`}
          aria-expanded={isOpen}
          data-testid={`btn-lobby-session-more-${session.id}`}
          disabled={busy || mutating}
          onClick={(e) => {
            e.stopPropagation();
            if (isOpen) {
              setOpenMenuSessionId(null);
            } else {
              tactile.tap();
              const rect = e.currentTarget.getBoundingClientRect();
              setOpenMenuDropUp(window.innerHeight - rect.bottom < 220);
              setOpenMenuSessionId(session.id);
            }
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>

        {isOpen && (
          <div
            className={`ub-popover-menu ${openMenuDropUp ? 'is-dropup' : ''}`}
            role="menu"
            data-testid="lobby-session-more-menu"
          >
            <button
              type="button"
              role="menuitem"
              className="ub-popover-item"
              onClick={() => {
                setOpenMenuSessionId(null);
                tactile.page();
                onEnterSession(session.id);
              }}
            >
              进入故事
            </button>
            {onRenameSession && (
              <button
                type="button"
                role="menuitem"
                className="ub-popover-item"
                data-testid="menu-lobby-session-rename"
                onClick={() => {
                  setOpenMenuSessionId(null);
                  setActionNotice(null);
                  setRenameTarget(session);
                  setRenameValue(session.title);
                }}
              >
                重命名
              </button>
            )}
            {onDeleteSession && (
              <>
                <div className="ub-popover-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="ub-popover-item is-danger"
                  data-testid="menu-lobby-session-delete"
                  onClick={() => {
                    setOpenMenuSessionId(null);
                    setActionNotice(null);
                    setConfirmDeleteSession(session);
                  }}
                >
                  删除故事
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions],
  );

  const bookMap = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const leadSession = useMemo(() => {
    if (activeSessionId) {
      const found = sortedSessions.find((s) => s.id === activeSessionId);
      if (found) return found;
    }
    return sortedSessions[0] ?? null;
  }, [activeSessionId, sortedSessions]);

  const otherSessions = useMemo(
    () => (leadSession ? sortedSessions.filter((s) => s.id !== leadSession.id) : sortedSessions),
    [leadSession, sortedSessions],
  );

  const leadBook = leadSession?.canon ? bookMap.get(leadSession.canon.bookId) ?? null : null;
  const leadTitle = leadSession ? branchTitle(leadSession) : null;

  const modelStatusLabel =
    hasConfiguredModel === undefined
      ? '本机模型就绪'
      : hasConfiguredModel
        ? '主对话已配置'
        : '主对话未配置';
  const presetStatusLabel = activePresetName ? `预设：${activePresetName}` : '默认预设';

  return (
    <div className="st-lobby-scroll" ref={scrollRef} data-testid="theater-lobby">
      <div className="ub-container st-lobby-container">
        <CollapsibleHeader
          title="文学剧场"
          subtitle={
            sessions.length > 0
              ? `${sessions.length} 卷故事存档 · 选一卷即可入戏`
              : '从藏书阁原著、角色卡或空白书卷开启故事'
          }
          scrollContainerRef={scrollRef}
          testId="theater-lobby-header"
        />

        {/* 1. Primary Action Row (YueJing StoryHubView Pattern) */}
        <section className="st-hub-actions" aria-label="开启故事">
          <button
            type="button"
            className="st-hub-primary-card ub-yue-paper"
            data-testid="btn-lobby-start-book"
            disabled={busy}
            onClick={() => {
              tactile.tap();
              onOpenBookPicker();
            }}
          >
            <YueSealBadge tone="jade" size={42} selected>
              <Icon name="bank" size={19} />
            </YueSealBadge>
            <div className="st-hub-primary-copy">
              <strong>开启新故事</strong>
              <small>
                {books.length > 0
                  ? `四步穿书建卡 · AI 拆书 · ${books.length} 卷藏书`
                  : '四步穿书建卡 · 六维属性与单抽盲盒'}
              </small>
            </div>
            <span className="st-hub-primary-cta">
              建卡入戏
              <Icon name="next" size={14} />
            </span>
          </button>

          <div className="st-hub-twin-row">
            <button
              type="button"
              className="st-hub-twin-card ub-yue-paper"
              data-testid={cards.length > 0 ? 'btn-lobby-start-card' : 'btn-lobby-new-free'}
              disabled={busy}
              onClick={() => {
                tactile.tap();
                if (cards.length > 0) onOpenCardPicker();
                else onCreateFreeSession();
              }}
            >
              <YueSealBadge tone="gilt" size={34}>
                <Icon name="deck" size={16} />
              </YueSealBadge>
              <div className="st-hub-twin-copy">
                <strong>角色与自由开局</strong>
                <small>{cards.length > 0 ? `${cards.length} 张角色卡 · 自由对话` : '自由对话与群聊'}</small>
              </div>
            </button>

            <button
              type="button"
              className="st-hub-twin-card ub-yue-paper"
              data-testid="btn-lobby-import-jsonl"
              disabled={busy}
              onClick={() => {
                tactile.tap();
                onOpenImportBranches();
              }}
            >
              <YueSealBadge tone="azure" size={34}>
                <Icon name="branches" size={16} />
              </YueSealBadge>
              <div className="st-hub-twin-copy">
                <strong>导入聊天</strong>
                <small>JSONL 存档与分支</small>
              </div>
            </button>
          </div>
          {onCreateGroupSession && (
            <button
              type="button"
              className="st-hub-twin-card ub-yue-paper"
              data-testid="btn-lobby-start-group"
              disabled={busy}
              onClick={() => {
                tactile.tap();
                onCreateGroupSession();
              }}
              style={{ marginTop: 10, width: '100%' }}
            >
              <YueSealBadge tone="cinnabar" size={34}>
                <Icon name="cast" size={16} />
              </YueSealBadge>
              <div className="st-hub-twin-copy">
                <strong>多角色群聊</strong>
                <small>点名主讲 · 轮换与排轮次对话</small>
              </div>
            </button>
          )}
        </section>

        {actionNotice && (
          <p className="st-lobby-notice" role="status" data-testid="lobby-action-notice">
            {actionNotice}
          </p>
        )}

        {/* 2. Continue Playing — Focused Latest Session */}
        {leadSession && leadTitle && (
          <section className="st-lobby-section" aria-label="继续游玩">
            <div className="st-hub-sec-head">
              <h3 className="ub-section-label">继续游玩</h3>
              {cards.length > 0 && (
                <button
                  type="button"
                  className="st-hub-inline-link"
                  data-testid="btn-lobby-start-free"
                  disabled={busy}
                  onClick={() => {
                    tactile.tap();
                    onCreateFreeSession();
                  }}
                >
                  + 空白新局
                </button>
              )}
            </div>
            <div
              className={`st-hub-continue-card ub-yue-paper ${openMenuSessionId === leadSession.id ? 'is-menu-open' : ''}`}
            >
              <button
                type="button"
                className="st-hub-continue-main"
                data-testid="theater-lobby-hero"
                disabled={busy || mutating}
                onClick={() => {
                  tactile.page();
                  onEnterSession(leadSession.id);
                }}
              >
                <div className="st-lobby-hero-visual">
                  {leadSession.canon ? (
                    <BookCoverArtwork
                      title={leadSession.canon.bookTitle}
                      author={leadSession.canon.author || leadBook?.author || ''}
                      format={leadBook?.format ?? 'epub'}
                      coverUrl={coverUrlMap[leadSession.canon.bookId]}
                      size="sm"
                      isReading
                      disableTestId
                    />
                  ) : (
                    <YueSealBadge tone="jade" size={44} selected>
                      <Icon name="memory" size={20} />
                    </YueSealBadge>
                  )}
                </div>

                <div className="st-lobby-hero-info">
                  <div className="st-lobby-hero-badges">
                    <strong className="st-hub-continue-title">{leadTitle.base}</strong>
                    {leadTitle.label && <span className="st-branch-folio-tag">分支</span>}
                  </div>
                  <p className="st-lobby-hero-meta">
                    <span>第 {leadSession.messages.length} 幕</span>
                    <span aria-hidden="true">·</span>
                    <span>{leadSession.castDossiers?.length ?? 0} 位人物</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeStamp(leadSession.updatedAt)}</span>
                  </p>
                  <p className="st-lobby-hero-excerpt">{getSessionExcerptPreview(leadSession)}</p>
                </div>

                <span className="st-hub-continue-go" data-testid="btn-lobby-continue-lead">
                  继续
                  <Icon name="next" size={14} />
                </span>
              </button>
              {renderSessionMenu(leadSession)}
            </div>
          </section>
        )}

        {/* 3. Subtle Single-Line Model & Preset Status Bar (YueJing hubStatusRow) */}
        {onOpenConfigure && (
          <button
            type="button"
            className="st-hub-status-row"
            data-testid="theater-hub-status-row"
            onClick={() => {
              tactile.tap();
              onOpenConfigure();
            }}
          >
            <i
              className={`st-hub-status-dot ${hasConfiguredModel ? 'is-ready' : ''}`}
              aria-hidden="true"
            />
            <span className="st-hub-status-text">
              {modelStatusLabel} · {presetStatusLabel}
            </span>
            <Icon name="next" size={15} />
          </button>
        )}

        {/* 4. Other Saved Stories — Compact List */}
        {otherSessions.length > 0 && (
          <section className="st-lobby-section" aria-label="其他故事">
            <h3 className="ub-section-label">其他故事（{otherSessions.length}）</h3>
            <div className="st-lobby-list">
              {otherSessions.map((item) => {
                const parsed = branchTitle(item);
                const itemBook = item.canon ? bookMap.get(item.canon.bookId) ?? null : null;
                return (
                  <div
                    key={item.id}
                    className={`st-lobby-item ub-yue-paper ${openMenuSessionId === item.id ? 'is-menu-open' : ''}`}
                  >
                    <button
                      type="button"
                      className="st-lobby-item-main"
                      data-testid="theater-lobby-session-item"
                      data-session-id={item.id}
                      disabled={busy || mutating}
                      onClick={() => {
                        tactile.page();
                        onEnterSession(item.id);
                      }}
                    >
                      <div className="st-lobby-item-thumb">
                        {item.canon ? (
                          <BookCoverArtwork
                            title={item.canon.bookTitle}
                            author={item.canon.author || itemBook?.author || ''}
                            format={itemBook?.format ?? 'epub'}
                            coverUrl={coverUrlMap[item.canon.bookId]}
                            size="sm"
                            disableTestId
                          />
                        ) : (
                          <YueSealBadge tone={item.characterCardId ? 'gilt' : 'azure'} size={36}>
                            <Icon name={item.characterCardId ? 'cast' : 'memory'} size={16} />
                          </YueSealBadge>
                        )}
                      </div>
                      <div className="st-lobby-item-body">
                        <div className="st-lobby-item-title-row">
                          <strong>{parsed.base}</strong>
                          {parsed.label && <span className="st-branch-folio-tag">分支</span>}
                        </div>
                        <p className="st-lobby-item-sub">
                          <span>{item.messages.length} 幕</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.canon ? `原著《${item.canon.bookTitle}》` : item.characterName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeStamp(item.updatedAt)}</span>
                        </p>
                      </div>
                      {!hasSessionMenu && <Icon name="next" size={15} />}
                    </button>
                    {renderSessionMenu(item)}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {sessions.length === 0 && (
          <div className="st-lobby-empty-note ub-yue-paper">
            <p>书案尚空。点上方「开启新故事」选一卷原著，或以角色卡 / `.jsonl` 存档开启旅程。</p>
          </div>
        )}
      </div>

      {confirmDeleteSession &&
        createPortal(
          <div
            className="ub-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="删除故事确认"
            data-testid="lobby-delete-session-modal"
            onClick={() => {
              if (!mutating) setConfirmDeleteSession(null);
            }}
          >
            <div className="ub-modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 className="ub-card-title">
                删除「{branchTitle(confirmDeleteSession).base}」？
              </h3>
              <p className="ub-muted" style={{ marginTop: 8 }}>
                共 {confirmDeleteSession.messages.length} 幕。将删除本故事的正文、角色手牌、连续性账本与专属剧照，不影响藏书阁原著与酒馆预设/角色卡。此操作无法撤销。
              </p>
              {sessions.some((s) => s.parentSessionId === confirmDeleteSession.id) && (
                <p className="ub-muted" style={{ marginTop: 6 }}>
                  由此故事派生出的分支会保留为独立存档。
                </p>
              )}
              <div className="ub-modal-actions" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost ub-btn-pill"
                  disabled={mutating}
                  onClick={() => setConfirmDeleteSession(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ub-btn ub-btn-seal ub-btn-pill"
                  data-testid="btn-lobby-confirm-delete-session"
                  disabled={mutating}
                  onClick={() => void handleConfirmDelete()}
                >
                  {mutating ? '删除中…' : '确认删除'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {renameTarget &&
        createPortal(
          <div
            className="ub-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="重命名故事"
            data-testid="lobby-rename-session-modal"
            onClick={() => {
              if (!mutating) setRenameTarget(null);
            }}
          >
            <div className="ub-modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 className="ub-card-title">重命名故事</h3>
              <input
                type="text"
                className="ub-input"
                aria-label="新故事名称"
                data-testid="input-lobby-rename-session"
                value={renameValue}
                readOnly={mutating}
                autoFocus
                style={{ width: '100%', marginTop: 12 }}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && renameValue.trim()) {
                    void handleConfirmRename();
                  }
                }}
              />
              <div className="ub-modal-actions" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost ub-btn-pill"
                  disabled={mutating}
                  onClick={() => setRenameTarget(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ub-btn ub-btn-primary ub-btn-pill"
                  data-testid="btn-lobby-confirm-rename-session"
                  disabled={mutating || !renameValue.trim()}
                  onClick={() => void handleConfirmRename()}
                >
                  {mutating ? '保存中…' : '保存名称'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
