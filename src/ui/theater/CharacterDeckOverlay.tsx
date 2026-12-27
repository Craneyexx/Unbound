import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { FilePort } from '@core/ports/index.js';
import {
  FAVORABILITY_TIER_META,
  FAVORABILITY_TIER_ORDER,
  getCastFavorabilityTier,
  getRecentBondShift,
  type FavorabilityTier,
} from '@core/theater/castBondLogic.js';
import {
  canSpeak,
  describeAppearanceLock,
  LIFE_STATUS_LABELS,
  PRESENCE_LABELS,
  relationshipName,
  sortCastForDisplay,
  type CastDossier,
  type CastPresence,
} from '@core/theater/castDossier.js';
import {
  allEquippedKeepsakes,
  allEquippedTraits,
  ATTRIBUTE_KEYS,
  ATTRIBUTE_META,
  DIFFICULTY_META,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import {
  ABILITY_PROFICIENCY_LABELS,
  hydrateSessionProgression,
  type ProgressionState,
} from '@core/theater/progressionEngine.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { bytesToDataUrl } from '@ui/utils/imageCompress.js';
import { AttributeRadarSvg } from './AttributeRadarSvg.js';
import { CastEmblem, CastIcon, type GetPortrait } from './CastStudio.js';
import { Icon } from './StageUI.js';
import './castStudio.css';
import './cardBook.css';

const PROTAGONIST_CARD_ID = '__protagonist__';

type DeckCardEntry =
  | { kind: 'protagonist'; id: typeof PROTAGONIST_CARD_ID; profile: ProtagonistBuildProfile }
  | { kind: 'cast'; id: string; person: CastDossier };

interface CharacterDeckOverlayProps {
  session: TheaterSession;
  files?: FilePort;
  getPortrait: GetPortrait;
  onSelectSpeaker: (id: string | null) => void;
  onUpdatePresence?: (id: string, presence: CastPresence) => void;
  onUpdateBondTier?: (id: string, tier: FavorabilityTier) => void;
  onOpenCardBook?: () => void;
  onOpenCodex?: (targetId: string) => void;
  onEdit: (id: string) => void;
  onDirectPortrait: (id: string) => void;
  onClose: () => void;
}

const PRESENCE_OPTIONS: CastPresence[] = ['present', 'away', 'longAbsent'];

function ProtagonistBack({
  profile,
  progression,
  active,
  onOpenCodex,
}: {
  profile: ProtagonistBuildProfile;
  progression: ProgressionState;
  active: boolean;
  onOpenCodex?: () => void;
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
  }, [active, profile, progression]);

  const traits = allEquippedTraits(profile);
  const keepsakes = allEquippedKeepsakes(profile);
  const realmName = progression.currentRealm || profile.realm?.name || '';
  const invItems = progression.inventory.length > 0 ? progression.inventory : keepsakes.map((k) => ({ id: k.id, name: k.name, quantity: 1 }));

  return (
    <div
      className={`ub-hand-back${onOpenCodex ? ' has-cta' : ''}`}
      aria-hidden={!active}
      data-flipped-face={active ? 'visible' : 'hidden'}
    >
      <div className="ub-hand-back-scroll-wrap">
        <div
          ref={viewport}
          tabIndex={active ? 0 : -1}
          role="region"
          aria-label={`${profile.name || '主角'}的主角收藏卡背面`}
          className="ub-hand-bio"
          data-testid={active ? 'deck-card-back' : undefined}
        >
          <div className="ub-hand-bio-inner">
            <div className="ub-hand-back-head">
              <h3>{profile.name || '主角'}</h3>
              <div className="ub-hand-back-meta">
                <span>{DIFFICULTY_META[profile.difficulty].title}</span>
                {realmName && <span className="is-realm">{realmName}</span>}
                {profile.identity && <span>{profile.identity}</span>}
              </div>
            </div>

            {profile.attributes.enabled && (
              <div className="ub-hand-protag-radar">
                <AttributeRadarSvg attributes={profile.attributes} size={146} />
                <div className="ub-hand-attr-grid">
                  {ATTRIBUTE_KEYS.map((key) => (
                    <span
                      key={key}
                      className={`ub-hand-pill${profile.attributes.scores[key] >= 8 ? ' is-realm-pill' : ''}`}
                    >
                      {ATTRIBUTE_META[key].title} {profile.attributes.scores[key]}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {progression.abilities.length > 0 && (
              <div className="ub-hand-cluster">
                <span className="ub-hand-cluster-label">功法</span>
                <div className="ub-hand-pill-grid">
                  {progression.abilities.map((a) => (
                    <span key={a.id} className="ub-hand-pill is-ability">
                      {a.name} · {ABILITY_PROFICIENCY_LABELS[a.proficiency] ?? a.proficiency}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {(traits.length > 0 || progression.earnedTraits.length > 0) && (
              <div className="ub-hand-cluster">
                <span className="ub-hand-cluster-label">特质</span>
                <div className="ub-hand-pill-grid">
                  {traits.map((t) => (
                    <span
                      key={t.id}
                      className={`ub-hand-pill${t.tier === 'flaw' ? ' is-trait-neg' : ' is-trait-pos'}`}
                    >
                      {t.name}
                    </span>
                  ))}
                  {progression.earnedTraits.map((t) => (
                    <span
                      key={t.id}
                      className={`ub-hand-pill${t.polarity === 'negative' ? ' is-trait-neg' : t.polarity === 'mixed' ? ' is-realm-pill' : ' is-trait-pos'}`}
                    >
                      {t.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {progression.conditions.length > 0 && (
              <div className="ub-hand-cluster">
                <span className="ub-hand-cluster-label">状态</span>
                <div className="ub-hand-pill-grid">
                  {progression.conditions.map((c) => (
                    <span key={c.id} className="ub-hand-pill is-cond">
                      {c.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {invItems.length > 0 && (
              <div className="ub-hand-cluster">
                <span className="ub-hand-cluster-label">随身</span>
                <div className="ub-hand-pill-grid">
                  {invItems.map((it) => (
                    <span key={it.id} className="ub-hand-pill is-item">
                      {it.name} ×{it.quantity}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        {active && more && (
          <div className="ub-hand-more" data-testid="deck-back-more" aria-hidden="true">
            <Icon name="down" size={14} /> 向下查看更多
          </div>
        )}
      </div>
      {onOpenCodex && (
        <div className="ub-hand-cta-dock">
          <button
            type="button"
            tabIndex={active ? 0 : -1}
            className="ub-hand-codex-cta"
            data-testid={active ? 'btn-deck-open-codex' : undefined}
            onClick={(e) => {
              e.stopPropagation();
              tactile.tap();
              onOpenCodex();
            }}
          >
            展开完整角色志 →
          </button>
        </div>
      )}
    </div>
  );
}

function Back({
  person,
  cast,
  active,
  onUpdatePresence,
  onUpdateBondTier,
  onOpenCodex,
}: {
  person: CastDossier;
  cast: CastDossier[];
  active: boolean;
  onUpdatePresence?: (id: string, presence: CastPresence) => void;
  onUpdateBondTier?: (id: string, tier: FavorabilityTier) => void;
  onOpenCodex?: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [quickEdit, setQuickEdit] = useState(false);
  useEffect(() => {
    setQuickEdit(false);
  }, [person.id, active]);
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
  }, [active, person.id, person.presence, person.favorabilityTier, quickEdit]);

  const favorTier = getCastFavorabilityTier(person);
  const favorMeta = FAVORABILITY_TIER_META[favorTier];
  const favorIdx = FAVORABILITY_TIER_ORDER.indexOf(favorTier);
  const recentShift = getRecentBondShift(person);
  const canQuickEdit = Boolean((onUpdatePresence && person.lifeStatus !== 'deceased') || onUpdateBondTier);

  const teaserText =
    person.favorabilityImpression?.trim() ||
    (recentShift
      ? `${recentShift.turnIndex > 0 ? `第${recentShift.turnIndex}幕 · ` : ''}${recentShift.reason}`
      : '') ||
    person.personality?.trim() ||
    person.goal?.trim() ||
    person.bio?.trim() ||
    '';

  const abilities = person.abilities ?? [];
  const traits = person.traits ?? [];
  const conditions = person.conditions ?? [];
  const notableItems = person.notableItems ?? [];
  const hasClusters =
    abilities.length > 0 ||
    traits.length > 0 ||
    conditions.length > 0 ||
    notableItems.length > 0 ||
    person.relationships.length > 0;

  return (
    <div
      className={`ub-hand-back${onOpenCodex ? ' has-cta' : ''}`}
      aria-hidden={!active}
      data-flipped-face={active ? 'visible' : 'hidden'}
    >
      <div className="ub-hand-back-scroll-wrap">
        <div
          ref={viewport}
          tabIndex={active ? 0 : -1}
          role="region"
          aria-label={person.name + '的牌背'}
          className="ub-hand-bio"
          data-testid={active ? 'deck-card-back' : undefined}
        >
          <div className="ub-hand-bio-inner">
            <div className="ub-hand-back-head">
              <div className="ub-hand-back-title-row">
                <h3>{person.name}</h3>
                {canQuickEdit && (
                  <button
                    type="button"
                    tabIndex={active ? 0 : -1}
                    className="ub-hand-quick-btn"
                    aria-pressed={quickEdit}
                    data-testid={active ? 'btn-deck-toggle-quick-edit' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      tactile.tap();
                      setQuickEdit((prev) => !prev);
                    }}
                  >
                    {quickEdit ? '完成' : '调整'}
                  </button>
                )}
              </div>
              {person.aliases.length > 0 && (
                <p className="ub-hand-aliases">{person.aliases.join(' / ')}</p>
              )}
              <div className="ub-hand-back-meta">
                <span>
                  {person.lifeStatus === 'deceased'
                    ? LIFE_STATUS_LABELS.deceased
                    : PRESENCE_LABELS[person.presence]}
                </span>
                {person.realm && <span className="is-realm">{person.realm}</span>}
                {person.roleTag && <span className="is-role">{person.roleTag}</span>}
              </div>

              {/* Visual 6-segment favorability pip meter */}
              <div
                className="ub-hand-bond-meter"
                aria-label={`对主角好感：${favorMeta.displayTitle}`}
              >
                <div className="ub-hand-bond-meter-head">
                  <span>好感</span>
                  <strong className={`is-tone-${favorMeta.tone}`}>{favorMeta.displayTitle}</strong>
                </div>
                <div className="ub-hand-bond-pips" aria-hidden="true">
                  {FAVORABILITY_TIER_ORDER.map((tierId, idx) => (
                    <i
                      key={tierId}
                      className={idx <= favorIdx ? `is-lit is-tone-${favorMeta.tone}` : ''}
                    />
                  ))}
                </div>
              </div>

              {quickEdit && onUpdatePresence && person.lifeStatus !== 'deceased' && (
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
              {quickEdit && onUpdateBondTier && (
                <div
                  className="ub-hand-bond-bar"
                  role="group"
                  aria-label="好感阶梯"
                  data-testid={active ? 'deck-bond-control' : undefined}
                >
                  {FAVORABILITY_TIER_ORDER.map((tierId) => (
                    <button
                      key={tierId}
                      type="button"
                      tabIndex={active ? 0 : -1}
                      aria-pressed={favorTier === tierId}
                      data-testid={active ? `btn-deck-bond-${tierId}` : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (favorTier !== tierId) {
                          tactile.select();
                          onUpdateBondTier(person.id, tierId);
                        }
                      }}
                    >
                      {FAVORABILITY_TIER_META[tierId].displayTitle}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {teaserText && <p className="ub-hand-quote">{teaserText}</p>}

            {hasClusters ? (
              <div className="ub-hand-clusters">
                {abilities.length > 0 && (
                  <div className="ub-hand-cluster">
                    <span className="ub-hand-cluster-label">功法</span>
                    <div className="ub-hand-pill-grid">
                      {abilities.map((a) => (
                        <span key={a.id} className="ub-hand-pill is-ability">
                          {a.name} · {ABILITY_PROFICIENCY_LABELS[a.proficiency] ?? a.proficiency}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {traits.length > 0 && (
                  <div className="ub-hand-cluster">
                    <span className="ub-hand-cluster-label">特质</span>
                    <div className="ub-hand-pill-grid">
                      {traits.map((t) => (
                        <span
                          key={t.id}
                          className={`ub-hand-pill${t.polarity === 'negative' ? ' is-trait-neg' : t.polarity === 'mixed' ? ' is-realm-pill' : ' is-trait-pos'}`}
                        >
                          {t.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {conditions.length > 0 && (
                  <div className="ub-hand-cluster">
                    <span className="ub-hand-cluster-label">状态</span>
                    <div className="ub-hand-pill-grid">
                      {conditions.map((c) => (
                        <span key={c.id} className="ub-hand-pill is-cond">
                          {c.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {notableItems.length > 0 && (
                  <div className="ub-hand-cluster">
                    <span className="ub-hand-cluster-label">随身</span>
                    <div className="ub-hand-pill-grid">
                      {notableItems.map((it) => (
                        <span key={it.id} className="ub-hand-pill is-item">
                          {it.name} ×{it.quantity}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {person.relationships.length > 0 && (
                  <div className="ub-hand-cluster">
                    <span className="ub-hand-cluster-label">关系</span>
                    <div className="ub-hand-pill-grid">
                      {person.relationships.map((rel) => (
                        <span key={rel.id} className="ub-hand-pill">
                          {relationshipName(rel, cast)} · {rel.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              !teaserText && (
                <p className="ub-hand-empty-hint">暂无更多档案，点下方展开查看或补录。</p>
              )
            )}
          </div>
        </div>
        {active && more && (
          <div className="ub-hand-more" data-testid="deck-back-more" aria-hidden="true">
            <Icon name="down" size={14} /> 向下查看更多
          </div>
        )}
      </div>
      {onOpenCodex && (
        <div className="ub-hand-cta-dock">
          <button
            type="button"
            tabIndex={active ? 0 : -1}
            className="ub-hand-codex-cta"
            data-testid={active ? 'btn-deck-open-codex' : undefined}
            onClick={(e) => {
              e.stopPropagation();
              tactile.tap();
              onOpenCodex();
            }}
          >
            展开完整角色志 →
          </button>
        </div>
      )}
    </div>
  );
}

/** Keep the center and its nearest neighbours mounted. Rotation reaches every saved identity. */
function cardsInHand(entries: DeckCardEntry[], index: number) {
  const step = (offset: number) => entries[(index + offset + entries.length) % entries.length];
  const visible = [{ entry: entries[index], offset: 0 }];
  if (entries.length === 2) visible.push({ entry: entries[1 - index], offset: index ? -1 : 1 });
  if (entries.length >= 3) {
    visible.push({ entry: step(1), offset: 1 }, { entry: step(-1), offset: -1 });
  }
  if (entries.length >= 4) visible.push({ entry: step(2), offset: 2 });
  if (entries.length >= 5) visible.push({ entry: step(-2), offset: -2 });
  return visible;
}

export function CharacterDeckOverlay({
  session,
  files,
  getPortrait,
  onSelectSpeaker,
  onUpdatePresence,
  onUpdateBondTier,
  onOpenCardBook,
  onOpenCodex,
  onEdit,
  onDirectPortrait,
  onClose,
}: CharacterDeckOverlayProps) {
  const cast = useMemo(
    () => sortCastForDisplay(session.castDossiers ?? [], session.activeSpeakerCastId),
    [session.castDossiers, session.activeSpeakerCastId],
  );
  const presentCastCount = useMemo(
    () => cast.filter((p) => p.lifeStatus !== 'deceased' && p.presence === 'present').length,
    [cast],
  );
  const showDeckScopeToggle = cast.length >= 4 && presentCastCount > 0 && presentCastCount < cast.length;
  const [deckScope, setDeckScope] = useState<'all' | 'present'>('all');
  const protagonistProfile = session.protagonistProfile ?? null;
  const hydratedProgression = useMemo(() => hydrateSessionProgression(session), [session]);
  const entries = useMemo<DeckCardEntry[]>(() => {
    const list: DeckCardEntry[] = [];
    if (protagonistProfile) {
      list.push({ kind: 'protagonist', id: PROTAGONIST_CARD_ID, profile: protagonistProfile });
    }
    const filtered =
      showDeckScopeToggle && deckScope === 'present'
        ? cast.filter((p) => p.lifeStatus !== 'deceased' && p.presence === 'present')
        : cast;
    for (const p of filtered) {
      list.push({ kind: 'cast', id: p.id, person: p });
    }
    return list;
  }, [cast, protagonistProfile, showDeckScopeToggle, deckScope]);

  const castEnabled = !session.pureTavernMode && session.enableCast !== false;
  const [selected, setSelected] = useState<string | null>(() => {
    if (castEnabled && cast.some((p) => p.id === session.activeSpeakerCastId && canSpeak(p))) {
      return session.activeSpeakerCastId ?? null;
    }
    return entries[0]?.id ?? null;
  });
  const [flipped, setFlipped] = useState(false);
  const [fannedIn, setFannedIn] = useState(false);
  const [hoverTilt, setHoverTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  const [protagPortraitUrl, setProtagPortraitUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const path = protagonistProfile?.portraitFilePath?.trim();
    if (!path || !files) {
      setProtagPortraitUrl(null);
      return;
    }
    void files
      .readBytes(path)
      .then((bytes) => {
        if (!active || !bytes) return;
        const mime = /\.png$/i.test(path)
          ? 'image/png'
          : /\.webp$/i.test(path)
            ? 'image/webp'
            : 'image/jpeg';
        setProtagPortraitUrl(bytesToDataUrl(bytes, mime));
      })
      .catch(() => {
        if (active) setProtagPortraitUrl(null);
      });
    return () => {
      active = false;
    };
  }, [files, protagonistProfile?.portraitFilePath]);

  const index = Math.max(
    0,
    entries.findIndex((item) => item.id === selected),
  );
  const focusedEntry = entries[index];
  const person = focusedEntry?.kind === 'cast' ? focusedEntry.person : null;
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
    if (entries.length > 0) {
      tactile.cardFan();
    }
    const raf = requestAnimationFrame(() => setFannedIn(true));
    return () => {
      cancelAnimationFrame(raf);
      if (tiltRafRef.current !== null) cancelAnimationFrame(tiltRafRef.current);
    };
  }, [entries.length]);

  function select(id: string) {
    tactile.select();
    setFlipped(false);
    setSelected(id);
  }
  function canStep(offset: number) {
    return (
      entries.length > 2 || (entries.length === 2 && index + offset >= 0 && index + offset < 2)
    );
  }
  function step(offset: number) {
    if (canStep(offset)) select(entries[(index + offset + entries.length) % entries.length].id);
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
    if (entries.length < 2) return;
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
          {entries.length ? index + 1 : 0} / {entries.length}
        </span>
        {showDeckScopeToggle && (
          <button
            type="button"
            className="ub-hand-scope-toggle"
            data-testid="btn-deck-scope-toggle"
            aria-pressed={deckScope === 'present'}
            onClick={() => {
              tactile.select();
              setFlipped(false);
              setDeckScope((prev) => (prev === 'present' ? 'all' : 'present'));
            }}
          >
            {deckScope === 'present' ? `在场 ${presentCastCount}` : `全部 ${cast.length}`}
          </button>
        )}
        {onOpenCardBook && (
          <button
            type="button"
            className="ub-hand-cardbook-shortcut"
            data-testid="btn-deck-open-cardbook"
            onClick={() => {
              tactile.tap();
              onClose();
              onOpenCardBook();
            }}
          >
            <Icon name="cardBook" size={14} />
            卡册
          </button>
        )}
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
      {!focusedEntry ? (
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
              {cardsInHand(entries, index).map(({ entry, offset }) => {
                const focused = offset === 0;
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

                if (entry.kind === 'protagonist') {
                  const prof = entry.profile;
                  return (
                    <div
                      key={entry.id}
                      style={cardStyle}
                      className={
                        'ub-hand-card ub-hand-protag-card' +
                        (focused ? ' is-focused' : '') +
                        (focused && hoverTilt.active && !flipped ? ' is-tilting' : '')
                      }
                      data-testid="deck-fan-card"
                      data-card-kind="protagonist"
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
                            aria-label={focused ? '翻面查看主角收藏卡' : '切换到主角收藏卡'}
                            onClick={() => (focused ? flip() : select(entry.id))}
                          >
                            {protagPortraitUrl ? (
                              <img
                                src={protagPortraitUrl}
                                alt={`${prof.name || '主角'}定妆照`}
                                className="cb-card-portrait-img"
                                data-testid={focused ? 'deck-portrait-img' : undefined}
                              />
                            ) : (
                              <div className="cb-card-crest-bg">
                                <svg
                                  className="cb-card-crest-svg"
                                  viewBox="0 0 180 180"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="0.8"
                                  aria-hidden="true"
                                >
                                  <circle cx="90" cy="90" r="68" strokeDasharray="2 4" />
                                  <circle cx="90" cy="90" r="56" />
                                  <polygon
                                    points="90,26 145,58 145,122 90,154 35,122 35,58"
                                    opacity="0.48"
                                  />
                                </svg>
                                <span className="cb-card-initial" aria-hidden="true">
                                  {(prof.name.trim() || '主').slice(0, 1)}
                                </span>
                              </div>
                            )}
                            <span className="ub-hand-sheen" aria-hidden="true" />
                            <span className="ub-hand-ribbon">主角</span>
                            {prof.realm && (
                              <span className="ub-hand-favor-pill">{prof.realm.name}</span>
                            )}
                            <span className="ub-hand-inscription">
                              <strong>{prof.name || '未命名主角'}</strong>
                              <span>
                                {prof.identity ||
                                  (prof.roleKind === 'canon' ? '原著角色' : '穿书主角')}
                              </span>
                            </span>
                          </button>
                        </div>
                        {focused && (
                          <ProtagonistBack
                            profile={prof}
                            progression={hydratedProgression}
                            active={flipped}
                            onOpenCodex={
                              onOpenCodex
                                ? () => {
                                    onClose();
                                    onOpenCodex(PROTAGONIST_CARD_ID);
                                  }
                                : undefined
                            }
                          />
                        )}
                      </div>
                    </div>
                  );
                }

                const p = entry.person;
                const speaker = canSpeak(p) && castEnabled && session.activeSpeakerCastId === p.id;
                const favorTier = getCastFavorabilityTier(p);
                const showFavorPill =
                  favorTier !== 'stranger' || Boolean(p.bondHistory && p.bondHistory.length > 0);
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
                    data-card-kind="cast"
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
                          {showFavorPill && (
                            <span
                              className="ub-hand-favor-pill"
                              data-testid={focused ? 'deck-favor-pill' : undefined}
                            >
                              {FAVORABILITY_TIER_META[favorTier].displayTitle}
                            </span>
                          )}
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
                          onUpdateBondTier={onUpdateBondTier}
                          onOpenCodex={
                            onOpenCodex
                              ? () => {
                                  onClose();
                                  onOpenCodex(p.id);
                                }
                              : undefined
                          }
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
              {entries.length > 1 && (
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
              {entries.length > 1 && (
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

            {focusedEntry.kind === 'protagonist' ? (
              <>
                <div className="ub-hand-tags" data-testid="deck-relationship-labels">
                  <span>{DIFFICULTY_META[focusedEntry.profile.difficulty].title}开局</span>
                  {focusedEntry.profile.realm && <span>{focusedEntry.profile.realm.name}</span>}
                  <span>特质 {allEquippedTraits(focusedEntry.profile).length}</span>
                  <span>奇物 {allEquippedKeepsakes(focusedEntry.profile).length}</span>
                </div>
                <div className="ub-hand-actions">
                  {onOpenCardBook && (
                    <button
                      type="button"
                      className="ub-hand-call"
                      data-testid="btn-deck-protag-cardbook"
                      onClick={() => {
                        tactile.confirm();
                        onClose();
                        onOpenCardBook();
                      }}
                    >
                      <Icon name="cardBook" size={16} />
                      进入主角卡册与微调
                    </button>
                  )}
                </div>
              </>
            ) : (
              person && (
                <>
                  <div
                    className="ub-hand-tags"
                    data-testid="deck-relationship-labels"
                    key={person.id}
                  >
                    {getCastFavorabilityTier(person) !== 'stranger' && (
                      <span>
                        好感 · {FAVORABILITY_TIER_META[getCastFavorabilityTier(person)].displayTitle}
                      </span>
                    )}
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
                    {!person.relationships.length &&
                      !describeAppearanceLock(person.appearance) &&
                      getCastFavorabilityTier(person) === 'stranger' && (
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
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
