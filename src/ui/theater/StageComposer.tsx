import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { getPresentCastMembers, pickNextGroupSpeakerId } from '@core/theater/groupTheater.js';
import { decideDraftChoiceEdit } from '@core/theater/draftChoiceEdit.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import type { QuickReplySet } from '@core/tavern/quickReply.js';
import type { TavernActiveButton } from '@core/tavern/tavernHostRuntime.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';

// Android can resize the layout itself. WebKit can instead pan a smaller visual viewport
// over the layout, so the stage and its portalled sheets need the same visible bounds.
function useStageViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const body = document.body;
    const sync = () => {
      const height = viewport?.height || window.innerHeight;
      const scaleOk = viewport ? Math.abs((viewport.scale || 1) - 1) < 0.02 : false;
      const overlay = !!viewport && height < window.innerHeight - 1 && scaleOk;
      const visible = overlay ? height : window.innerHeight;
      if (visible <= 480 || overlay) body.dataset.stageSize = visible <= 300 ? 'short' : 'compact';
      else delete body.dataset.stageSize;
      if (overlay) {
        body.style.setProperty('--st-view-top', Math.max(0, viewport.offsetTop) + 'px');
        body.style.setProperty('--st-view-height', height + 'px');
      } else {
        body.style.removeProperty('--st-view-top');
        body.style.removeProperty('--st-view-height');
      }
      body.toggleAttribute('data-stage-overlay', overlay);
    };
    sync();
    window.addEventListener('resize', sync);
    viewport?.addEventListener('resize', sync);
    viewport?.addEventListener('scroll', sync);
    return () => {
      window.removeEventListener('resize', sync);
      viewport?.removeEventListener('resize', sync);
      viewport?.removeEventListener('scroll', sync);
      delete body.dataset.stageSize;
      body.removeAttribute('data-stage-overlay');
      body.style.removeProperty('--st-view-top');
      body.style.removeProperty('--st-view-height');
    };
  }, []);
}

export function StageComposer({
  onReturn,
  activeSession,
  onSaveSession,
  composerRef,
  draft,
  setDraft,
  ready,
  pendingAppendChoice,
  setPendingAppendChoice,
  handleSelectDraftChoice,
  streaming,
  committing,
  abortGeneration,
  onSend,
  onGoSettings,
  enabledProfileCount,
  choices,
  enabledQuickReplies,
  expanded,
  toggle,
  ai,
  onAi,
  onLocal,
  onOpenTemplates,
  onOpenGroupRound,
  scriptButtons = [],
  onTriggerScriptButton,
  activitySlot,
}: {
  onReturn?: () => void;
  activeSession: TheaterSession | null;
  onSaveSession: (s: TheaterSession) => Promise<void>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  setDraft: (v: string) => void;
  ready: boolean;
  pendingAppendChoice: string | null;
  setPendingAppendChoice: (v: string | null) => void;
  handleSelectDraftChoice: (v: string, confirmed?: boolean) => void;
  streaming: boolean;
  committing: boolean;
  abortGeneration: () => void;
  onSend: () => void;
  onGoSettings: () => void;
  enabledProfileCount: number;
  choices: string[];
  enabledQuickReplies: QuickReplySet['items'];
  expanded: boolean;
  toggle: () => void;
  ai: boolean;
  onAi: () => void;
  onLocal: () => void;
  onOpenTemplates?: () => void;
  onOpenGroupRound?: () => void;
  scriptButtons?: TavernActiveButton[];
  onTriggerScriptButton?: (btn: TavernActiveButton) => void;
  activitySlot?: ReactNode;
}) {
  useStageViewport();
  const presentCastMembers = getPresentCastMembers(activeSession?.castDossiers);
  const activeSpeakerCast = presentCastMembers.find(
    (c) => c.id === activeSession?.activeSpeakerCastId,
  );
  const voices = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const box = voices.current;
    const active = box?.querySelector<HTMLElement>('.is-active');
    if (!box || !active) return;
    const reveal = () => {
      const root = box.getBoundingClientRect(),
        chip = active.getBoundingClientRect();
      if (chip.left < root.left || chip.width > root.width)
        box.scrollLeft += Math.floor(chip.left - root.left - 2);
      else if (chip.right > root.right) box.scrollLeft += Math.ceil(chip.right - root.right + 4);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(box);
    observer.observe(active);
    return () => observer.disconnect();
  }, [
    activeSpeakerCast?.id,
    activeSession?.id,
    activeSession?.enableCast,
    activeSession?.pureTavernMode,
    streaming,
    presentCastMembers.length,
  ]);
  useLayoutEffect(() => {
    const box = strip.current;
    if (!expanded || !box) return;
    const updateArrows = () => {
      const left = box.scrollLeft > 1,
        right = box.scrollWidth - box.clientWidth - box.scrollLeft > 1;
      setArrows((old) => (old.left === left && old.right === right ? old : { left, right }));
    };
    box.scrollLeft = 0;
    updateArrows();
    const observer = new ResizeObserver(updateArrows);
    observer.observe(box);
    box.addEventListener('scroll', updateArrows, { passive: true });
    return () => {
      box.removeEventListener('scroll', updateArrows);
      observer.disconnect();
    };
  }, [expanded, choices, enabledQuickReplies]);
  const step = (direction: 1 | -1) => {
    const box = strip.current;
    if (!box) return;
    const children = Array.from(box.children);
    const start = box.getBoundingClientRect().left;
    const target = (direction === 1 ? children : children.reverse()).find(
      (c) => (c.getBoundingClientRect().left - start) * direction > 3,
    );
    if (target) box.scrollLeft += target.getBoundingClientRect().left - start - 2;
    else box.scrollLeft = direction === 1 ? box.scrollWidth : 0;
  };
  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 2 + 'px';
    };
    resize();
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
    };
  }, [draft, composerRef]);
  return (
    <footer className="st-composer">
      <div className="st-composer-inner">
        <div className="st-quick-row">
          <button
            className="st-text st-quick-trigger"
            aria-expanded={expanded}
            data-testid="btn-toggle-suggestions"
            onClick={() => {
              tactile.tap();
              toggle();
            }}
          >
            <Icon name="spark" size={15} />
            {ai ? '情境建议' : '行动建议'}
            <Icon name="down" size={13} />
          </button>
          {onReturn && (
            <button
              className="st-text st-return"
              aria-label="回看保护中，回到最新"
              data-testid="btn-to-bottom"
              onClick={() => {
                tactile.tap();
                if (expanded && document.body.dataset.stageSize) toggle();
                onReturn();
              }}
            >
              <Icon name="down" size={15} />
              <span>回到</span>最新
            </button>
          )}
          {activeSession &&
            !streaming &&
            activeSession.groupChatMode === true &&
            activeSession.enableCast !== false &&
            !activeSession.pureTavernMode &&
            presentCastMembers.length > 0 && (
              <div
                className="ub-speaker-strip"
                data-testid="group-speaker-strip"
                role="group"
                aria-label="接戏主讲"
              >
                <span className="ub-muted">主讲</span>
                <div className="st-voices" ref={voices}>
                  <button
                    type="button"
                    className={`ub-speaker-chip ${!activeSpeakerCast ? 'is-active' : ''}`}
                    data-testid="speaker-chip-all"
                    aria-label="全员叙事"
                    aria-pressed={!activeSpeakerCast}
                    onClick={() => {
                      tactile.select();
                      void onSaveSession({ ...activeSession, activeSpeakerCastId: null });
                    }}
                  >
                    <span>
                      全员<span className="st-ensemble-suffix">叙事</span>
                    </span>
                  </button>
                  {presentCastMembers.map((person) => {
                    const active = activeSpeakerCast?.id === person.id;
                    return (
                      <button
                        key={person.id}
                        type="button"
                        className={`ub-speaker-chip ${active ? 'is-active' : ''}`}
                        data-testid="speaker-chip"
                        aria-pressed={active}
                        data-cast-name={person.name}
                        onClick={() => {
                          tactile.select();
                          void onSaveSession({
                            ...activeSession,
                            activeSpeakerCastId: active ? null : person.id,
                          });
                        }}
                      >
                        {active ? '● ' : ''}
                        {person.name}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="ub-speaker-chip st-cycle"
                  data-testid="btn-cycle-speaker"
                  aria-label="轮换主讲"
                  title="轮换主讲"
                  onClick={() => {
                    tactile.select();
                    const nextId = pickNextGroupSpeakerId(
                      activeSession.castDossiers,
                      activeSession.activeSpeakerCastId,
                    );
                    void onSaveSession({ ...activeSession, activeSpeakerCastId: nextId });
                  }}
                >
                  <Icon name="refresh" size={15} />
                  <span>轮换</span>
                </button>
                {onOpenGroupRound && presentCastMembers.length >= 2 && (
                  <button
                    type="button"
                    className="ub-speaker-chip st-cycle"
                    data-testid="btn-open-group-round"
                    aria-label="安排群聊轮次"
                    title="安排多角色群聊轮次"
                    onClick={() => {
                      tactile.tap();
                      onOpenGroupRound();
                    }}
                  >
                    <Icon name="groupRound" size={15} />
                    <span>排轮次</span>
                  </button>
                )}
              </div>
            )}
          {activitySlot}
        </div>
        {scriptButtons.length > 0 && (
          <div
            className="st-script-btn-strip"
            data-testid="stage-script-btn-strip"
            role="toolbar"
            aria-label="插件与预设脚本按钮"
          >
            {scriptButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                className={`st-script-chip ${btn.source === 'preset-script' ? 'is-preset' : ''}`}
                data-testid="stage-script-button"
                data-button-name={btn.name}
                onClick={() => {
                  tactile.tap();
                  onTriggerScriptButton?.(btn);
                }}
              >
                {btn.name}
              </button>
            ))}
          </div>
        )}
        <div className="st-options">
          {pendingAppendChoice && (
            <div className="ub-append-banner" data-testid="draft-append-banner">
              <span>已有草稿，追加「{pendingAppendChoice}」？</span>
              <button
                className="ub-btn ub-btn-primary"
                data-testid="btn-confirm-append-draft"
                onClick={() => handleSelectDraftChoice(pendingAppendChoice, true)}
              >
                追加到末尾
              </button>
              <button
                className="st-text"
                data-testid="btn-cancel-append-draft"
                onClick={() => setPendingAppendChoice(null)}
              >
                取消
              </button>
            </div>
          )}
          {expanded && (
            <div className="st-inspiration">
              <div className="st-row">
                {ai ? (
                  <button className="st-text" onClick={onLocal}>
                    本地建议
                  </button>
                ) : (
                  <small>本地建议</small>
                )}
                <button
                  className="st-text"
                  data-testid="btn-ai-suggestions"
                  disabled={streaming}
                  onClick={onAi}
                >
                  <Icon name="spark" size={14} />
                  {ai ? '重新拟写' : 'AI 情境建议'}
                </button>
                {onOpenTemplates && (
                  <button
                    type="button"
                    className="st-text"
                    data-testid="btn-open-action-templates"
                    onClick={() => {
                      tactile.tap();
                      onOpenTemplates();
                    }}
                  >
                    <Icon name="templates" size={14} />
                    快捷模板
                  </button>
                )}
                {(arrows.left || arrows.right) && (
                  <div className="st-suggest-nav">
                    <button
                      className="st-icon"
                      aria-label="向前查看建议"
                      disabled={!arrows.left}
                      onClick={() => step(-1)}
                    >
                      <Icon name="prev" size={16} />
                    </button>
                    <button
                      className="st-icon"
                      aria-label="向后查看建议"
                      disabled={!arrows.right}
                      onClick={() => step(1)}
                    >
                      <Icon name="next" size={16} />
                    </button>
                  </div>
                )}
              </div>
              <div ref={strip} className="ub-chip-scroll" data-testid="action-suggestions-strip">
                {enabledQuickReplies.map((qr, i) => {
                  const alreadyAdded =
                    decideDraftChoiceEdit(draft, qr.message, false, 'quickReply').kind === 'focus';
                  return (
                    <button
                      key={qr.id + '_' + i}
                      type="button"
                      className={`ub-chip ub-chip-qr ${alreadyAdded ? 'is-selected' : ''}`}
                      data-testid="quick-reply-chip"
                      title={qr.title || qr.message}
                      aria-label={alreadyAdded ? `${qr.label}（已加入行动草稿）` : qr.label}
                      onClick={() => handleSelectDraftChoice(qr.message, false)}
                    >
                      {alreadyAdded ? '✓ ' : ''}
                      {qr.label}
                    </button>
                  );
                })}

                {choices.map((choice) => {
                  const alreadyAdded = decideDraftChoiceEdit(draft, choice, false).kind === 'focus';
                  return (
                    <button
                      key={choice}
                      type="button"
                      className={`ub-chip ${alreadyAdded ? 'is-selected' : ''}`}
                      data-testid="action-suggestion-chip"
                      aria-label={alreadyAdded ? `${choice}（已加入行动草稿）` : choice}
                      onClick={() => handleSelectDraftChoice(choice, false)}
                    >
                      {alreadyAdded ? '✓ ' : ''}
                      {choice}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="st-writing">
          <textarea
            rows={1}
            aria-label="行动草稿"
            ref={composerRef}
            className="ub-composer-input"
            data-testid="input-theater-action"
            disabled={!ready}
            readOnly={streaming && !activeSession}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="写下你的行动或台词…"
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229 &&
                !window.matchMedia('(pointer:coarse)').matches
              ) {
                e.preventDefault();
                onSend();
              }
            }}
          />
          {streaming ? (
            <button
              className="ub-btn"
              data-testid="btn-abort-stream"
              disabled={committing}
              onClick={abortGeneration}
            >
              {committing ? '保存中' : '中止'}
            </button>
          ) : enabledProfileCount ? (
            <button
              className="st-send"
              aria-label="发送"
              disabled={!ready || !draft.trim()}
              data-testid="btn-send-action"
              onClick={onSend}
            >
              <Icon name="send" size={21} />
            </button>
          ) : (
            <button
              className="ub-btn ub-btn-primary ub-btn-pill"
              data-testid="btn-configure-model-inline"
              onClick={onGoSettings}
            >
              去配置
            </button>
          )}
        </div>
      </div>
    </footer>
  );
}
