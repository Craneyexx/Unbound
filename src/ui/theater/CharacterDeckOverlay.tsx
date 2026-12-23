import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  canSpeak,
  describeAppearanceCompact,
  describeAppearanceLock,
  LIFE_STATUS_LABELS,
  PRESENCE_LABELS,
  relationshipName,
  type CastDossier,
  type CastPresence,
} from '@core/theater/castDossier.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { CastEmblem, CastIcon, type GetPortrait } from './CastStudio.js';
import { Icon } from './StageUI.js';
import './castStudio.css';

interface CharacterDeckOverlayProps {
  session: TheaterSession;
  getPortrait: GetPortrait;
  onSelectSpeaker: (id: string | null) => void;
  onUpdatePresence?: (id: string, presence: CastPresence) => void;
  onEdit: (id: string) => void;
  onDirectPortrait: (id: string) => void;
  onClose: () => void;
}

const PRESENCE_OPTIONS: CastPresence[] = ['present', 'away', 'longAbsent'];

function Back({
  person,
  cast,
  active,
  onUpdatePresence,
}: {
  person: CastDossier;
  cast: CastDossier[];
  active: boolean;
  onUpdatePresence?: (id: string, presence: CastPresence) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !active) return;
    let previous: boolean | undefined;
    const measure = () => {
      const remaining = node.scrollHeight - node.scrollTop - node.clientHeight > 1;
      if (remaining !== previous) setMore(remaining);
      previous = remaining;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    node.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      node.removeEventListener('scroll', measure);
    };
  }, [active, person.id, person.presence]);

  const details = [
    ['身份', person.roleTag],
    ['状态', PRESENCE_LABELS[person.presence] + ' · ' + LIFE_STATUS_LABELS[person.lifeStatus]],
    ['性格', person.personality],
    ['口吻', person.speakingStyle],
    ['立场与目标', person.goal],
    ['背景', person.bio],
    ['已知事实', person.knownFacts.join('\n')],
    ['知情边界与秘密', person.knowledgeBoundary],
    ['外貌', describeAppearanceCompact(person.appearance)],
    ['防 OOC', describeAppearanceLock(person.appearance)],
  ];
  return (
    <div
      className="ub-hand-back"
      aria-hidden={!active}
      data-flipped-face={active ? 'visible' : 'hidden'}
    >
      <div
        ref={viewport}
        tabIndex={active ? 0 : -1}
        role="region"
        aria-label={person.name + '的牌背'}
        className="ub-hand-bio"
        data-testid={active ? 'deck-card-back' : undefined}
      >
        <div>
          <div className="ub-hand-back-head">
            <h3>{person.name}</h3>
            {person.aliases.length > 0 && <p>{person.aliases.join(' / ')}</p>}
            {onUpdatePresence && person.lifeStatus !== 'deceased' && (
              <div
                className="ub-hand-presence-bar"
                role="group"
                aria-label="出场控制"
                data-testid={active ? 'deck-presence-control' : undefined}
              >
                {PRESENCE_OPTIONS.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    tabIndex={active ? 0 : -1}
                    aria-pressed={person.presence === mode}
                    data-testid={active ? 'btn-deck-presence-' + mode : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (person.presence !== mode) {
                        tactile.select();
                        onUpdatePresence(person.id, mode);
                      }
                    }}
                  >
                    {PRESENCE_LABELS[mode]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <dl>
            {details.map(
              ([term, value]) =>
                value && (
                  <div key={term}>
                    <dt>{term}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
            {person.relationships.map((rel) => (
              <div key={rel.id}>
                <dt>对 {relationshipName(rel, cast)}</dt>
                <dd>{[rel.label, rel.trust, rel.note].filter(Boolean).join(' · ')}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {active && more && (
        <div className="ub-hand-more" data-testid="deck-back-more" aria-hidden="true">
          <Icon name="down" size={15} /> 向下查看更多
        </div>
      )}
    </div>
  );
}

/** Keep the center and its nearest neighbours mounted. Rotation reaches every saved identity. */
function cardsInHand(cast: CastDossier[], index: number) {
  const step = (offset: number) => cast[(index + offset + cast.length) % cast.length];
  const visible = [{ person: cast[index], offset: 0 }];
  if (cast.length === 2) visible.push({ person: cast[1 - index], offset: index ? -1 : 1 });
  if (cast.length >= 3) {
    visible.push({ person: step(1), offset: 1 }, { person: step(-1), offset: -1 });
  }
  if (cast.length >= 4) visible.push({ person: step(2), offset: 2 });
  if (cast.length >= 5) visible.push({ person: step(-2), offset: -2 });
  return visible;
}

export function CharacterDeckOverlay({
  session,
  getPortrait,
  onSelectSpeaker,
  onUpdatePresence,
  onEdit,
  onDirectPortrait,
  onClose,
}: CharacterDeckOverlayProps) {
  const cast = session.castDossiers ?? [];
  const castEnabled = !session.pureTavernMode && session.enableCast !== false;
  const [selected, setSelected] = useState(() =>
    castEnabled && cast.some((p) => p.id === session.activeSpeakerCastId && canSpeak(p))
      ? session.activeSpeakerCastId
      : null,
  );
  const [flipped, setFlipped] = useState(false);
  const [fannedIn, setFannedIn] = useState(false);
  const [hoverTilt, setHoverTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  const index = Math.max(
    0,
    cast.findIndex((p) => p.id === selected),
  );
  const person = cast[index];
  const isSpeaker = person?.id === session.activeSpeakerCastId && castEnabled;
  const canCall = person && canSpeak(person) && castEnabled;
  const modal = useRef<HTMLDivElement>(null);
  const fanRef = useRef<HTMLDivElement>(null);
  const hand = useRef<HTMLDivElement>(null);
  const tiltRafRef = useRef<number | null>(null);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    captured: boolean;
    target: HTMLElement;
  } | null>(null);
  const suppressClick = useRef(false);

  // Staggered spring fan-out + archival cardstock brush foley on mount
  useEffect(() => {
    if (cast.length > 0) {
      tactile.cardFan();
    }
    const raf = requestAnimationFrame(() => setFannedIn(true));
    return () => {
      cancelAnimationFrame(raf);
      if (tiltRafRef.current !== null) cancelAnimationFrame(tiltRafRef.current);
    };
  }, [cast.length]);

  function select(id: string) {
    tactile.select();
    setFlipped(false);
    setSelected(id);
  }
  function canStep(offset: number) {
    return cast.length > 2 || (cast.length === 2 && index + offset >= 0 && index + offset < 2);
  }
  function step(offset: number) {
    if (canStep(offset)) select(cast[(index + offset + cast.length) % cast.length].id);
  }
  // Keep keyboard navigation local to this overlay. Focusing the deck must not move the stage.
  const callbacks = useRef({ onClose, step });
  callbacks.current = { onClose, step };
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const root = document.getElementById('root');
    modal.current?.focus({ preventScroll: true });
    root?.setAttribute('aria-hidden', 'true');
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        callbacks.current.onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        callbacks.current.step(e.key === 'ArrowRight' ? 1 : -1);
      } else if (e.key === 'Tab' && modal.current) {
        const stops = Array.from(
          modal.current.querySelectorAll<HTMLElement>(
            'button:enabled:not([tabindex="-1"]),[tabindex="0"]',
          ),
        ).filter((el) => el.getClientRects().length > 0);
        const first = stops[0],
          last = stops[stops.length - 1];
        if (!modal.current.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus({ preventScroll: true });
        } else if (
          e.shiftKey &&
          (document.activeElement === first || document.activeElement === modal.current)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      root?.removeAttribute('aria-hidden');
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);

  const updatePointerTilt = (clientX: number, clientY: number) => {
    const box = fanRef.current;
    if (!box) return;
    if (tiltRafRef.current !== null) return;
    tiltRafRef.current = requestAnimationFrame(() => {
      tiltRafRef.current = null;
      const rect = box.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height - 0.5) * 2));
      setHoverTilt({
        rx: Number((-ny * 5.5).toFixed(2)),
        ry: Number((nx * 6.5).toFixed(2)),
        gx: Math.round(50 + nx * 36),
        gy: Math.round(45 + ny * 34),
        active: true,
      });
    });
  };

  const resetPointerTilt = () => {
    if (tiltRafRef.current !== null) {
      cancelAnimationFrame(tiltRafRef.current);
      tiltRafRef.current = null;
    }
    setHoverTilt({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  };

  const begin = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    suppressClick.current = false;
    if (cast.length < 2) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('.ub-hand-bio')) return;
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, captured: false, target };
    if (hand.current) hand.current.style.transition = 'none';
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current && e.pointerType === 'mouse' && !flipped) {
      updatePointerTilt(e.clientX, e.clientY);
      return;
    }
    const from = drag.current;
    if (!from || from.pointer !== e.pointerId) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy) * 1.15) return;
    if (!from.captured) {
      from.captured = true;
      try {
        from.target.setPointerCapture?.(e.pointerId);
      } catch {
        // Pointer capture may not be supported for synthetic or cancelled pointers
      }
    }
    suppressClick.current = true;
    const travel = canStep(dx < 0 ? 1 : -1) ? 0.52 : 0.12;
    if (hand.current) hand.current.style.transform = 'translate3d(' + dx * travel + 'px, 0, 0)';
    updatePointerTilt(e.clientX, e.clientY);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from || from.pointer !== e.pointerId) return;
    drag.current = null;
    if (hand.current) {
      hand.current.style.transition = '';
      hand.current.style.transform = '';
    }
    resetPointerTilt();
    const dx = e.clientX - from.x;
    if (
      e.type === 'pointerup' &&
      Math.abs(dx) > 36 &&
      Math.abs(dx) > Math.abs(e.clientY - from.y)
    ) {
      suppressClick.current = true;
      step(dx < 0 ? 1 : -1);
    }
  };
  const flip = () => {
    tactile.cardFlip();
    resetPointerTilt();
    setFlipped((prev) => !prev);
  };
  return createPortal(
    <div
      className="ub-hand"
      data-testid="character-deck-overlay"
      role="dialog"
      aria-label="人物手牌"
      aria-modal="true"
      tabIndex={-1}
      ref={modal}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="ub-hand-header">
        <h2>人物手牌</h2>
        <span aria-live="polite">
          {cast.length ? index + 1 : 0} / {cast.length}
        </span>
        <button
          type="button"
          className="ub-hand-round"
          data-testid="btn-close-deck"
          aria-label="收起手牌"
          onClick={() => {
            tactile.sheetClose();
            onClose();
          }}
        >
          <Icon name="close" />
        </button>
      </div>
      {!person ? (
        <p className="ub-hand-empty">手中还没有牌。可在人物工作室新建人物。</p>
      ) : (
        <div className="ub-hand-body">
          <div
            ref={fanRef}
            className={'ub-hand-fan' + (fannedIn ? ' is-fanned' : '')}
            onPointerDown={begin}
            onPointerMove={move}
            onPointerLeave={resetPointerTilt}
            onPointerCancel={end}
            onLostPointerCapture={end}
            onPointerUp={end}
            onClickCapture={(e) => {
              if (suppressClick.current && e.detail !== 0) {
                e.stopPropagation();
                suppressClick.current = false;
              }
            }}
          >
            <div className="ub-hand-track" ref={hand}>
              {cardsInHand(cast, index).map(({ person: p, offset }) => {
                const focused = offset === 0;
                const speaker = canSpeak(p) && castEnabled && session.activeSpeakerCastId === p.id;
                const absOffset = Math.abs(offset);
                const staggerMs = absOffset * 40;
                const liftY = focused && hoverTilt.active && !flipped ? -4 : 0;
                const tiltStr =
                  focused && hoverTilt.active && !flipped
                    ? ` rotateX(${hoverTilt.rx}deg) rotateY(${hoverTilt.ry}deg)`
                    : '';
                const baseTransform = fannedIn
                  ? `translate3d(${offset * 45}%, ${absOffset * 6 + liftY}%, 0) rotate(${offset * 10}deg) scale(${1 - absOffset * 0.08})${tiltStr}`
                  : `translate3d(0%, 10%, 0) rotate(0deg) scale(0.9)`;
                const cardStyle = {
                  zIndex: 4 - absOffset,
                  transform: baseTransform,
                  opacity: fannedIn ? 1 : 0,
                  transitionDelay: fannedIn ? '0ms' : `${staggerMs}ms`,
                  '--card-glare-x': `${hoverTilt.gx}%`,
                  '--card-glare-y': `${hoverTilt.gy}%`,
                  '--card-stagger': `${staggerMs}ms`,
                } as CSSProperties;
                return (
                  <div
                    key={p.id}
                    style={cardStyle}
                    className={
                      'ub-hand-card' +
                      (focused ? ' is-focused' : '') +
                      (focused && hoverTilt.active && !flipped ? ' is-tilting' : '')
                    }
                    data-testid="deck-fan-card"
                    data-offset={offset}
                  >
                    <div
                      className={'ub-hand-flipper' + (focused && flipped ? ' is-flipped' : '')}
                      data-testid={focused ? 'deck-focused-detail' : undefined}
                      data-flipped={focused && flipped ? 'true' : 'false'}
                    >
                      <div className="ub-hand-front" aria-hidden={focused && flipped}>
                        <button
                          type="button"
                          tabIndex={focused && !flipped ? 0 : -1}
                          className="ub-hand-art"
                          aria-label={focused ? '翻面查看' + p.name : '切换到' + p.name}
                          onClick={() => (focused ? flip() : select(p.id))}
                        >
                          <CastEmblem
                            person={p}
                            getPortrait={getPortrait}
                            testId={focused ? 'deck-portrait-img' : undefined}
                          />
                          <span className="ub-hand-sheen" aria-hidden="true" />
                          <span className="ub-hand-ribbon">
                            {speaker
                              ? '主讲'
                              : p.lifeStatus === 'deceased'
                                ? '已离世'
                                : PRESENCE_LABELS[p.presence]}
                          </span>
                          <span className="ub-hand-inscription">
                            <strong>{p.name}</strong>
                            {p.roleTag && <span>{p.roleTag}</span>}
                          </span>
                        </button>
                      </div>
                      {focused && (
                        <Back
                          person={p}
                          cast={cast}
                          active={flipped}
                          onUpdatePresence={onUpdatePresence}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="ub-hand-controls">
            <div className="ub-hand-paging">
              {cast.length > 1 && (
                <button
                  type="button"
                  className="ub-hand-round"
                  data-testid="btn-deck-prev"
                  aria-label="上一位人物"
                  disabled={!canStep(-1)}
                  onClick={() => step(-1)}
                >
                  <Icon name="prev" />
                </button>
              )}
              <button
                type="button"
                className="ub-hand-flip"
                data-testid="btn-deck-flip"
                onClick={flip}
              >
                <CastIcon name="flip" />
                {flipped ? '返回正面' : '翻看档案'}
              </button>
              {cast.length > 1 && (
                <button
                  type="button"
                  className="ub-hand-round"
                  data-testid="btn-deck-next"
                  aria-label="下一位人物"
                  disabled={!canStep(1)}
                  onClick={() => step(1)}
                >
                  <Icon name="next" />
                </button>
              )}
            </div>
            <div className="ub-hand-tags" data-testid="deck-relationship-labels" key={person.id}>
              {describeAppearanceLock(person.appearance) && (
                <span>
                  <CastIcon name="lock" size={13} />
                  外貌锁
                </span>
              )}
              {person.relationships.map((rel) => (
                <span key={rel.id}>
                  {relationshipName(rel, cast)} · {rel.label}
                </span>
              ))}
              {!person.relationships.length && !describeAppearanceLock(person.appearance) && (
                <span>{PRESENCE_LABELS[person.presence]}</span>
              )}
            </div>
            {!canCall && (
              <p className="ub-hand-reason">
                {session.pureTavernMode
                  ? '纯酒馆模式下暂停点名。'
                  : !castEnabled
                    ? '本局已关闭人物增强。'
                    : '只有在场且未离世的人物能接戏。'}
              </p>
            )}
            <div className="ub-hand-actions">
              <button
                type="button"
                data-testid="btn-deck-edit"
                onClick={() => {
                  tactile.tap();
                  onEdit(person.id);
                }}
              >
                <CastIcon name="edit" />
                编辑
              </button>
              <button
                type="button"
                data-testid="btn-deck-call-speaker"
                disabled={!canCall}
                className="ub-hand-call"
                data-speaker={person.name}
                aria-label={
                  isSpeaker
                    ? '取消点名' + person.name + '，恢复全员叙事'
                    : '点名' + person.name + '接戏'
                }
                onClick={() => {
                  tactile.confirm();
                  onSelectSpeaker(isSpeaker ? null : person.id);
                  onClose();
                }}
              >
                <CastIcon name="voice" />
                {isSpeaker ? '恢复全员' : '点名接戏'}
              </button>
              <button
                type="button"
                data-testid="btn-deck-portrait"
                onClick={() => {
                  tactile.tap();
                  onDirectPortrait(person.id);
                }}
              >
                <Icon name="cinema" />
                定妆照
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
