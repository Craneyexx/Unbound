/**
 * Stage 7B — Protagonist 3D Collectible Card Book & Supporting Cast Dynamic Bonds.
 *
 * - Tactile 3D-flipping collectible protagonist card (front portrait/emblem + foil sheen,
 *   back 6-axis SVG radar chart, equipped traits by tier, keepsakes, starting realm,
 *   personality compass, and background/entry hook).
 * - In-session micro-adjustment for protagonist identity & 6-axis attributes (syncs fortune to Fate Dice).
 * - Save current protagonist as reusable template or apply saved templates (`CharacterTemplateStore`).
 * - Supporting cast dynamic bond cards with 6-tier favorability badges, impression notes,
 *   and chronological bond shift history (`castBondLogic`).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { AppRuntimePorts } from '@core/ports/index.js';
import { countNarrativeActs } from '@core/theater/actNumbering.js';
import {
  applyCastBondShift,
  describeFavorabilityDelta,
  FAVORABILITY_TIER_META,
  FAVORABILITY_TIER_ORDER,
  getCastFavorabilityTier,
  getRecentBondShift,
  type FavorabilityTier,
} from '@core/theater/castBondLogic.js';
import {
  canSpeak,
  PRESENCE_LABELS,
  sortCastForDisplay,
  type CastDossier,
} from '@core/theater/castDossier.js';
import {
  adjustAttribute,
  allEquippedKeepsakes,
  allEquippedTraits,
  ATTRIBUTE_KEYS,
  ATTRIBUTE_META,
  ATTRIBUTE_PRESETS,
  attributeTierLabel,
  createBalancedAttributes,
  createDefaultPersonalityCompass,
  DIFFICULTY_META,
  formatCompassAnchorLines,
  KEEPSAKE_TIER_META,
  PERSONALITY_AXES,
  rollRandomAttributes,
  totalAllocatedAttributes,
  TRAIT_TIER_META,
  type CharacterAttributes,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import {
  CharacterTemplateStore,
  type ProtagonistTemplate,
} from '@core/theater/characterTemplateStore.js';
import { DEFAULT_FATE_DICE_CONFIG } from '@core/theater/fateDice.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { bytesToDataUrl, compressImageBytesForGallery } from '@ui/utils/imageCompress.js';
import { AttributeRadarSvg } from './AttributeRadarSvg.js';
import { CastEmblem, CastIcon, type GetPortrait } from './CastStudio.js';
import { ProgressionPanel } from './ProgressionPanel.js';
import { Icon } from './StageUI.js';
import type { RunAiCastReviewOutcome } from './useCastReview.js';
import './cardBook.css';

export interface ProtagonistCardBookProps {
  session: TheaterSession;
  runtime: AppRuntimePorts;
  getPortrait: GetPortrait;
  hasModel?: boolean;
  onRunAiReview?: () => Promise<RunAiCastReviewOutcome>;
  onRunProgressionSettlement?: () => Promise<{ ok: boolean; message: string }>;
  onOpenSeclusion?: () => void;
  onSaveSession: (next: TheaterSession) => Promise<void>;
  onOpenDeck?: () => void;
  onOpenCast?: (castId?: string) => void;
  onOpenCodex?: (targetId?: string) => void;
  onSelectSpeaker?: (castId: string | null) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function createSessionFallbackProfile(session: TheaterSession): ProtagonistBuildProfile {
  return {
    roleKind: session.canon ? 'original' : 'original',
    name: session.userName.trim() || '主角',
    gender: '',
    age: '',
    appearanceNote: '',
    initialRelationship: '',
    worldGenre: '',
    race: '',
    origin: '',
    identity: session.persona.trim().split('\n')[0] ?? '',
    personalityNote: '',
    background: session.persona.trim(),
    entryHook: '',
    difficulty: 'normal',
    attributes: createBalancedAttributes(true),
    realm: null,
    pickedTraits: [],
    rolledTraits: [],
    pickedKeepsakes: [],
    rolledKeepsakes: [],
    rollTicketsSpent: 0,
    misfortuneCompensation: 0,
    personalityCompass: createDefaultPersonalityCompass(),
    companion: null,
    portraitFilePath: null,
  };
}

export const ProtagonistCardBook: React.FC<ProtagonistCardBookProps> = ({
  session,
  runtime,
  getPortrait,
  hasModel = false,
  onRunAiReview,
  onRunProgressionSettlement,
  onOpenSeclusion,
  onSaveSession,
  onOpenDeck,
  onOpenCast,
  onOpenCodex,
  onSelectSpeaker,
  onDirtyChange,
}) => {
  const templateStore = useMemo(() => new CharacterTemplateStore(runtime.storage), [runtime.storage]);
  const initialProfile = useMemo(
    () => session.protagonistProfile ?? createSessionFallbackProfile(session),
    [session],
  );

  const [draftProfile, setDraftProfile] = useState<ProtagonistBuildProfile>(initialProfile);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cardBookTab, setCardBookTab] = useState<'card' | 'growth'>('card');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Portrait upload & cached preview
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  const portraitInputRef = useRef<HTMLInputElement>(null);

  // Reusable templates & secondary toolbar disclosure state
  const [templates, setTemplates] = useState<ProtagonistTemplate[]>([]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateLabel, setTemplateLabel] = useState('');

  // Supporting cast bond editor state
  const [expandedCastId, setExpandedCastId] = useState<string | null>(null);
  const [editingBondCastId, setEditingBondCastId] = useState<string | null>(null);
  const [bondTierDraft, setBondTierDraft] = useState<FavorabilityTier>('stranger');
  const [bondImpressionDraft, setBondImpressionDraft] = useState('');
  const [bondReasonDraft, setBondReasonDraft] = useState('');
  const [savingBondId, setSavingBondId] = useState<string | null>(null);
  const [scanningCast, setScanningCast] = useState(false);

  // 3D pointer tilt state
  const cardWrapRef = useRef<HTMLDivElement>(null);
  const tiltRafRef = useRef<number | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });

  useEffect(() => {
    setDraftProfile(session.protagonistProfile ?? createSessionFallbackProfile(session));
    setDirty(false);
  }, [session.id, session.protagonistProfile]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  // Load protagonist portrait bytes if persisted in FilePort
  useEffect(() => {
    let active = true;
    const path = draftProfile.portraitFilePath?.trim();
    if (!path) {
      setPortraitUrl(null);
      return;
    }
    void runtime.files
      .readBytes(path)
      .then((bytes) => {
        if (!active || !bytes) return;
        const mime = /\.png$/i.test(path)
          ? 'image/png'
          : /\.webp$/i.test(path)
            ? 'image/webp'
            : 'image/jpeg';
        setPortraitUrl(bytesToDataUrl(bytes, mime));
      })
      .catch(() => {
        if (active) setPortraitUrl(null);
      });
    return () => {
      active = false;
    };
  }, [draftProfile.portraitFilePath, runtime.files]);

  // Load saved protagonist templates
  const refreshTemplates = useCallback(async () => {
    try {
      const list = await templateStore.listTemplates();
      setTemplates(list);
    } catch {
      // Non-fatal
    }
  }, [templateStore]);

  useEffect(() => {
    void refreshTemplates();
  }, [refreshTemplates]);

  useEffect(() => {
    return () => {
      if (tiltRafRef.current !== null) cancelAnimationFrame(tiltRafRef.current);
    };
  }, []);

  const updateDraft = (updater: (prev: ProtagonistBuildProfile) => ProtagonistBuildProfile) => {
    setDraftProfile((prev) => updater(prev));
    setDirty(true);
    setFeedback('');
    setError('');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isFlipped || e.pointerType !== 'mouse') return;
    const el = cardWrapRef.current;
    if (!el || tiltRafRef.current !== null) return;
    const clientX = e.clientX;
    const clientY = e.clientY;
    tiltRafRef.current = requestAnimationFrame(() => {
      tiltRafRef.current = null;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height - 0.5) * 2));
      setTilt({
        rx: Number((-ny * 5).toFixed(2)),
        ry: Number((nx * 6).toFixed(2)),
        gx: Math.round(50 + nx * 36),
        gy: Math.round(45 + ny * 34),
        active: true,
      });
    });
  };

  const resetTilt = () => {
    if (tiltRafRef.current !== null) {
      cancelAnimationFrame(tiltRafRef.current);
      tiltRafRef.current = null;
    }
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  };

  const handleFlip = () => {
    tactile.cardFlip();
    resetTilt();
    setIsFlipped((prev) => !prev);
  };

  const handlePortraitUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = new Uint8Array(await file.arrayBuffer());
      const { bytes, mimeType } = await compressImageBytesForGallery(
        raw,
        file.type || 'image/jpeg',
        1024,
        0.84,
      );
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      const relPath = `portraits/protagonist_${session.id}_${Date.now()}.${ext}`;
      await runtime.files.writeBytes(relPath, bytes);
      const nextProfile: ProtagonistBuildProfile = {
        ...draftProfile,
        portraitFilePath: relPath,
      };
      setDraftProfile(nextProfile);
      setPortraitUrl(bytesToDataUrl(bytes, mimeType));
      await onSaveSession({
        ...session,
        protagonistProfile: nextProfile,
      });
      setDirty(false);
      tactile.confirm();
      setFeedback('主角定妆照已更新。');
    } catch {
      setError('定妆照保存失败，请确认图片格式与本机空间。');
    }
  };

  const handleClearPortrait = async () => {
    const nextProfile: ProtagonistBuildProfile = {
      ...draftProfile,
      portraitFilePath: null,
    };
    setDraftProfile(nextProfile);
    setPortraitUrl(null);
    try {
      await onSaveSession({
        ...session,
        protagonistProfile: nextProfile,
      });
      setDirty(false);
      tactile.tap();
      setFeedback('已恢复精装纹章卡面。');
    } catch {
      setError('未能清除定妆照，请稍后重试。');
    }
  };

  const handleSaveProfile = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const cleanName = draftProfile.name.trim() || session.userName || '主角';
      const normalized: ProtagonistBuildProfile = {
        ...draftProfile,
        name: cleanName,
      };
      const nextFortune = normalized.attributes.enabled
        ? Math.max(1, Math.min(10, Math.round(normalized.attributes.scores.fortune)))
        : (session.fateDiceConfig?.fortune ?? DEFAULT_FATE_DICE_CONFIG.fortune);
      const nextPersona =
        [normalized.identity.trim(), normalized.appearanceNote.trim()].filter(Boolean).join('；') ||
        session.persona;

      await onSaveSession({
        ...session,
        userName: cleanName,
        persona: nextPersona,
        protagonistProfile: normalized,
        fateDiceConfig: {
          ...(session.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG),
          fortune: nextFortune,
        },
      });
      setDraftProfile(normalized);
      setDirty(false);
      setIsEditing(false);
      tactile.confirm();
      setFeedback('主角档案已写入本局，下一次续写与因果骰即时生效。');
    } catch {
      setError('主角档案保存失败，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    if (savingTemplate) return;
    setSavingTemplate(true);
    setError('');
    try {
      const label = templateLabel.trim() || draftProfile.name.trim() || '主角卡模板';
      await templateStore.saveTemplate(draftProfile, { label });
      setTemplateLabel('');
      await refreshTemplates();
      tactile.confirm();
      setFeedback(`已将「${label}」存为可复用主角模板。`);
    } catch {
      setError('模板保存失败，请检查本机存储。');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleApplyTemplate = (tpl: ProtagonistTemplate) => {
    tactile.select();
    setDraftProfile(JSON.parse(JSON.stringify(tpl.profile)) as ProtagonistBuildProfile);
    setDirty(true);
    setIsEditing(true);
    setShowTemplates(false);
    setFeedback(`已载入模板「${tpl.label}」，请点击「保存本局微调」生效。`);
  };

  const handleDeleteTemplate = async (id: string) => {
    await templateStore.deleteTemplate(id);
    await refreshTemplates();
    tactile.tap();
  };

  const openBondEditor = (person: CastDossier) => {
    tactile.tap();
    if (expandedCastId === person.id) {
      setExpandedCastId(null);
      setEditingBondCastId(null);
      return;
    }
    setExpandedCastId(person.id);
    setEditingBondCastId(null);
    setBondTierDraft(getCastFavorabilityTier(person));
    setBondImpressionDraft(person.favorabilityImpression ?? '');
    setBondReasonDraft('');
  };

  const handleSaveBondShift = async (person: CastDossier) => {
    if (savingBondId) return;
    setSavingBondId(person.id);
    setError('');
    try {
      const updatedPerson = applyCastBondShift(person, {
        nextTier: bondTierDraft,
        impression: bondImpressionDraft,
        reason: bondReasonDraft,
        turnIndex: Math.max(1, countNarrativeActs(session.messages)),
      });
      const nextCast = (session.castDossiers ?? []).map((item) =>
        item.id === person.id ? updatedPerson : item,
      );
      await onSaveSession({
        ...session,
        castDossiers: nextCast,
      });
      setBondReasonDraft('');
      setExpandedCastId(null);
      setEditingBondCastId(null);
      tactile.confirm();
      setFeedback(
        `已记录「${person.name}」的羁绊变动：${FAVORABILITY_TIER_META[getCastFavorabilityTier(updatedPerson)].displayTitle}。`,
      );
    } catch {
      setError('配角羁绊保存失败，请检查本机空间。');
    } finally {
      setSavingBondId(null);
    }
  };

  const equippedTraits = useMemo(() => allEquippedTraits(draftProfile), [draftProfile]);
  const equippedKeepsakes = useMemo(() => allEquippedKeepsakes(draftProfile), [draftProfile]);
  const compassLines = useMemo(
    () => formatCompassAnchorLines(draftProfile.personalityCompass),
    [draftProfile.personalityCompass],
  );
  const cast = useMemo(
    () => sortCastForDisplay(session.castDossiers ?? [], session.activeSpeakerCastId),
    [session.castDossiers, session.activeSpeakerCastId],
  );
  const castEnabled = !session.pureTavernMode && session.enableCast !== false;
  const [bondScope, setBondScope] = useState<'all' | 'present'>('all');
  const [bondSearch, setBondSearch] = useState('');
  const presentBondCount = useMemo(
    () => cast.filter((p) => p.lifeStatus !== 'deceased' && p.presence === 'present').length,
    [cast],
  );
  const visibleBondCast = useMemo(() => {
    const q = bondSearch.trim().toLowerCase();
    return cast.filter((p) => {
      if (bondScope === 'present' && (p.lifeStatus === 'deceased' || p.presence !== 'present')) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)) ||
        p.roleTag.toLowerCase().includes(q)
      );
    });
  }, [cast, bondScope, bondSearch]);
  const totalAttrPoints = totalAllocatedAttributes(draftProfile.attributes);
  const protagonistInitial = (draftProfile.name.trim() || '主').slice(0, 1);

  const cardTiltStyle = {
    '--cb-glare-x': `${tilt.gx}%`,
    '--cb-glare-y': `${tilt.gy}%`,
    transform:
      tilt.active && !isFlipped
        ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(-2px)`
        : undefined,
  } as CSSProperties;

  return (
    <div className="cb-root" data-testid="protagonist-card-book">
      {error && (
        <p className="cb-banner is-error" role="alert">
          {error}
        </p>
      )}
      {feedback && (
        <p className="cb-banner is-success" role="status" data-testid="cardbook-feedback">
          {feedback}
        </p>
      )}

      {!session.pureTavernMode && (
        <div className="pg-cardbook-seg" role="tablist" aria-label="主角卡册与成长志">
          <button
            type="button"
            role="tab"
            data-testid="cardbook-tab-card"
            aria-selected={cardBookTab === 'card'}
            onClick={() => {
              tactile.select();
              setCardBookTab('card');
            }}
          >
            主角卡册
          </button>
          <button
            type="button"
            role="tab"
            data-testid="cardbook-tab-growth"
            aria-selected={cardBookTab === 'growth'}
            onClick={() => {
              tactile.select();
              setCardBookTab('growth');
            }}
          >
            成长志与百宝囊
          </button>
        </div>
      )}

      {cardBookTab === 'growth' && !session.pureTavernMode ? (
        <ProgressionPanel
          session={session}
          hasModel={hasModel}
          onSaveSession={onSaveSession}
          onRunSettlement={onRunProgressionSettlement}
          onOpenSeclusion={onOpenSeclusion}
        />
      ) : (
        <>
      {/* Protagonist 3D Collectible Card Stage */}
      <section className="cb-hero-section" aria-label="主角 3D 收藏卡">
        <div
          ref={cardWrapRef}
          className="cb-card-stage"
          onPointerMove={handlePointerMove}
          onPointerLeave={resetTilt}
        >
          <div
            className={`cb-card-shell ${tilt.active && !isFlipped ? 'is-tilting' : ''}`}
            style={cardTiltStyle}
          >
            <div
              className={`cb-card-flipper ${isFlipped ? 'is-flipped' : ''}`}
              data-testid="protagonist-3d-card"
              data-flipped={isFlipped ? 'true' : 'false'}
            >
              {/* FRONT FACE */}
              <div className="cb-card-face cb-card-front" aria-hidden={isFlipped}>
                <button
                  type="button"
                  className="cb-card-front-btn"
                  data-testid="btn-flip-protagonist-card"
                  aria-label="翻转查看主角六维与特质"
                  onClick={handleFlip}
                >
                  {portraitUrl ? (
                    <img
                      src={portraitUrl}
                      alt={`${draftProfile.name}定妆照`}
                      className="cb-card-portrait-img"
                      data-testid="protagonist-portrait-img"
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
                        <polygon points="90,26 145,58 145,122 90,154 35,122 35,58" opacity="0.48" />
                        <polygon points="90,42 132,66 132,114 90,138 48,114 48,66" opacity="0.32" />
                      </svg>
                      <span className="cb-card-initial" aria-hidden="true">
                        {protagonistInitial}
                      </span>
                    </div>
                  )}

                  <span className="cb-card-sheen" aria-hidden="true" />
                  <span className="cb-card-top-meta">
                    <span className="cb-card-ribbon">主角收藏卡</span>
                    <span className="cb-card-difficulty">
                      {DIFFICULTY_META[draftProfile.difficulty].title}
                      {draftProfile.realm ? ` · ${draftProfile.realm.name}` : ''}
                    </span>
                  </span>

                  <span className="cb-card-caption">
                    <strong>{draftProfile.name || '未命名主角'}</strong>
                    <span className="cb-card-subtitle">
                      {[
                        draftProfile.identity ||
                          (draftProfile.roleKind === 'canon' ? '原著角色视角' : '原创穿书者'),
                        draftProfile.race,
                        draftProfile.origin,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="cb-card-flip-cue">
                      <CastIcon name="flip" size={13} />
                      轻点翻面查看六维雷达、特质与随身物
                    </span>
                  </span>
                </button>
              </div>

              {/* BACK FACE */}
              <div
                className="cb-card-face cb-card-back"
                aria-hidden={!isFlipped}
                data-testid="protagonist-card-back"
              >
                <div className="cb-back-head">
                  <div>
                    <h3>{draftProfile.name || '未命名主角'}</h3>
                    <small>
                      {[
                        draftProfile.gender,
                        draftProfile.age,
                        draftProfile.realm?.name,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '主角档案背面'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="cb-back-flip-btn"
                    data-testid="btn-flip-protagonist-front"
                    onClick={handleFlip}
                  >
                    <CastIcon name="flip" size={14} />
                    返回正面
                  </button>
                </div>

                <div className="cb-back-scroll">
                  {draftProfile.attributes.enabled && (
                    <div className="cb-back-radar-box">
                      <div className="cb-back-section-title">
                        <span>六维雷达面板</span>
                        <small>总计 {totalAttrPoints} 点</small>
                      </div>
                      <div className="cb-back-radar-center">
                        <AttributeRadarSvg attributes={draftProfile.attributes} size={186} />
                      </div>
                      <div className="cb-attr-mini-grid">
                        {ATTRIBUTE_KEYS.map((key) => {
                          const score = draftProfile.attributes.scores[key];
                          return (
                            <span
                              key={key}
                              className={`cb-attr-mini-pill ${score >= 8 ? 'is-high' : score <= 2 ? 'is-low' : ''}`}
                            >
                              {ATTRIBUTE_META[key].title} {score} · {attributeTierLabel(score)}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {equippedTraits.length > 0 && (
                    <div className="cb-back-block">
                      <div className="cb-back-section-title">
                        <span>已装备特质</span>
                        <small>{equippedTraits.length} 项</small>
                      </div>
                      <div className="cb-chip-wrap">
                        {equippedTraits.map((trait) => (
                          <span
                            key={trait.id}
                            className={`cb-tier-chip is-trait-${trait.tier}`}
                            title={trait.summary}
                          >
                            {TRAIT_TIER_META[trait.tier].title} · {trait.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {equippedKeepsakes.length > 0 && (
                    <div className="cb-back-block">
                      <div className="cb-back-section-title">
                        <span>随身奇物</span>
                        <small>{equippedKeepsakes.length} 件</small>
                      </div>
                      <div className="cb-chip-wrap">
                        {equippedKeepsakes.map((item) => (
                          <span
                            key={item.id}
                            className={`cb-tier-chip is-keepsake-${item.tier}`}
                            title={item.description}
                          >
                            {KEEPSAKE_TIER_META[item.tier].title} · {item.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="cb-back-block">
                    <div className="cb-back-section-title">
                      <span>性情罗盘</span>
                      <small>{compassLines.length > 0 ? '已定调' : '均衡中庸'}</small>
                    </div>
                    <div className="cb-compass-bars">
                      {PERSONALITY_AXES.map((axis) => {
                        const setting = draftProfile.personalityCompass.axes[axis.key];
                        const val = setting?.enabled ? setting.value : 0;
                        const pct = ((val + 2) / 4) * 100;
                        return (
                          <div key={axis.key} className="cb-compass-row">
                            <span>{axis.leftLabel}</span>
                            <div className="cb-compass-track" aria-hidden="true">
                              <i style={{ left: `${pct}%` }} />
                            </div>
                            <span>{axis.rightLabel}</span>
                          </div>
                        );
                      })}
                    </div>
                    {draftProfile.personalityNote && (
                      <p className="cb-back-note">{draftProfile.personalityNote}</p>
                    )}
                  </div>

                  {(draftProfile.appearanceNote ||
                    draftProfile.background ||
                    draftProfile.entryHook) && (
                    <div className="cb-back-block">
                      <div className="cb-back-section-title">
                        <span>身世与初印象</span>
                      </div>
                      {draftProfile.appearanceNote && (
                        <p className="cb-back-note">
                          <strong>外貌：</strong>
                          {draftProfile.appearanceNote}
                        </p>
                      )}
                      {draftProfile.background && (
                        <p className="cb-back-note">
                          <strong>身世：</strong>
                          {draftProfile.background}
                        </p>
                      )}
                      {draftProfile.entryHook && (
                        <p className="cb-back-note">
                          <strong>入局契机：</strong>
                          {draftProfile.entryHook}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Action Toolbar below Protagonist Card (clean 2 primary + expandable more) */}
        <div className="cb-toolbar cb-toolbar-compact">
          <button
            type="button"
            className="ub-btn ub-btn-primary ub-btn-pill"
            data-testid="btn-cardbook-toggle-flip"
            onClick={handleFlip}
          >
            <CastIcon name="flip" size={15} />
            {isFlipped ? '查看正面' : '翻看六维'}
          </button>
          <button
            type="button"
            className={`ub-btn ub-btn-pill ${isEditing ? 'ub-btn-primary' : 'ub-btn-ghost'}`}
            data-testid="btn-cardbook-edit"
            onClick={() => {
              tactile.tap();
              setIsEditing((prev) => !prev);
            }}
          >
            <CastIcon name="edit" size={15} />
            {isEditing ? '收起微调' : '局内微调'}
          </button>
          <button
            type="button"
            className={`ub-btn ub-btn-pill ub-btn-ghost ${showMoreActions ? 'is-active' : ''}`}
            data-testid="btn-cardbook-more-actions"
            aria-expanded={showMoreActions}
            onClick={() => {
              tactile.tap();
              setShowMoreActions((prev) => !prev);
            }}
          >
            {showMoreActions ? '收起 ▴' : '更多 ▾'}
          </button>
          <input
            ref={portraitInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void handlePortraitUpload(e)}
          />
        </div>
        {showMoreActions && (
          <div className="cb-toolbar-secondary" data-testid="cardbook-more-actions-row">
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              data-testid="btn-cardbook-upload-portrait"
              onClick={() => portraitInputRef.current?.click()}
            >
              <Icon name="cinema" size={15} />
              {portraitUrl ? '更换定妆照' : '上传定妆照'}
            </button>
            {portraitUrl && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                onClick={() => void handleClearPortrait()}
              >
                还原纹章
              </button>
            )}
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              data-testid="btn-cardbook-templates"
              onClick={() => {
                tactile.tap();
                setShowTemplates((prev) => !prev);
              }}
            >
              模板库（{templates.length}）
            </button>
            {onOpenCodex && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-cardbook-open-codex"
                onClick={() => {
                  tactile.tap();
                  onOpenCodex('__protagonist__');
                }}
              >
                <Icon name="codex" size={15} />
                角色志
              </button>
            )}
            {onOpenDeck && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-cardbook-open-deck"
                onClick={() => {
                  tactile.tap();
                  onOpenDeck();
                }}
              >
                <Icon name="deck" size={15} />
                3D 手牌
              </button>
            )}
          </div>
        )}
      </section>

      {/* Template Save & Reuse Panel */}
      {showTemplates && (
        <section className="cb-panel ub-yue-paper" data-testid="cardbook-templates-panel">
          <div className="cb-panel-head">
            <h4>主角模板收藏与复用</h4>
            <small>跨原著复用同一主角设定</small>
          </div>
          <div className="cb-template-save-row">
            <input
              className="ub-input"
              data-testid="input-cardbook-template-label"
              value={templateLabel}
              onChange={(e) => setTemplateLabel(e.target.value)}
              placeholder={`模板名（默认：${draftProfile.name || '主角卡模板'}）`}
            />
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-cardbook-save-template"
              disabled={savingTemplate}
              onClick={() => void handleSaveAsTemplate()}
            >
              {savingTemplate ? '保存中…' : '存为模板'}
            </button>
          </div>
          {templates.length === 0 ? (
            <p className="cb-muted">还没有保存过主角模板。点击上方「存为模板」即可收藏当前主角。</p>
          ) : (
            <div className="cb-template-list">
              {templates.map((tpl) => (
                <div key={tpl.id} className="cb-template-item" data-testid="cardbook-template-item">
                  <div className="cb-template-copy">
                    <strong>{tpl.label}</strong>
                    <small>
                      {tpl.profile.name}
                      {tpl.profile.identity ? ` · ${tpl.profile.identity}` : ''}
                      {tpl.profile.realm ? ` · ${tpl.profile.realm.name}` : ''}
                    </small>
                  </div>
                  <div className="cb-template-actions">
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      data-testid="btn-apply-cardbook-template"
                      onClick={() => handleApplyTemplate(tpl)}
                    >
                      套用
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost cb-danger-text"
                      aria-label={`删除模板 ${tpl.label}`}
                      onClick={() => void handleDeleteTemplate(tpl.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* In-session Micro-Adjustment Editor */}
      {isEditing && (
        <section className="cb-panel ub-yue-paper" data-testid="cardbook-editor">
          <div className="cb-panel-head">
            <h4>主角局内微调</h4>
            <small>随剧情成长随时修正属性与身份细节</small>
          </div>

          <div className="cb-form-grid">
            <label>
              主角姓名
              <input
                className="ub-input"
                data-testid="input-cardbook-name"
                value={draftProfile.name}
                onChange={(e) => updateDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </label>
            <label>
              身份定位
              <input
                className="ub-input"
                data-testid="input-cardbook-identity"
                value={draftProfile.identity}
                onChange={(e) => updateDraft((p) => ({ ...p, identity: e.target.value }))}
                placeholder="例如：档案室值夜人 / 外门剑修"
              />
            </label>
            <label>
              性别
              <input
                className="ub-input"
                value={draftProfile.gender}
                onChange={(e) => updateDraft((p) => ({ ...p, gender: e.target.value }))}
              />
            </label>
            <label>
              年龄
              <input
                className="ub-input"
                value={draftProfile.age}
                onChange={(e) => updateDraft((p) => ({ ...p, age: e.target.value }))}
              />
            </label>
            <label className="cb-form-full">
              外貌印象
              <input
                className="ub-input"
                value={draftProfile.appearanceNote}
                onChange={(e) => updateDraft((p) => ({ ...p, appearanceNote: e.target.value }))}
                placeholder="发色、衣着、气度或辨识特征"
              />
            </label>
            <label className="cb-form-full">
              身世与当前处境
              <textarea
                className="ub-textarea"
                rows={2}
                value={draftProfile.background}
                onChange={(e) => updateDraft((p) => ({ ...p, background: e.target.value }))}
              />
            </label>
          </div>

          {/* 6-Axis Attribute Micro-Adjuster */}
          <div className="cb-attr-editor">
            <div className="cb-attr-editor-head">
              <strong>六维属性（当前总计 {totalAttrPoints} 点）</strong>
              <div className="cb-attr-presets">
                <button
                  type="button"
                  className="cb-mini-chip"
                  onClick={() => {
                    tactile.select();
                    updateDraft((p) => ({
                      ...p,
                      attributes: createBalancedAttributes(true),
                    }));
                  }}
                >
                  均衡
                </button>
                <button
                  type="button"
                  className="cb-mini-chip"
                  onClick={() => {
                    tactile.select();
                    updateDraft((p) => ({
                      ...p,
                      attributes: rollRandomAttributes(30),
                    }));
                  }}
                >
                  随机摇点
                </button>
                {ATTRIBUTE_PRESETS.slice(1, 4).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="cb-mini-chip"
                    onClick={() => {
                      tactile.select();
                      updateDraft((p) => ({
                        ...p,
                        attributes: { ...preset.attributes, scores: { ...preset.attributes.scores } },
                      }));
                    }}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="cb-attr-rows">
              {ATTRIBUTE_KEYS.map((key) => {
                const score = draftProfile.attributes.scores[key];
                const meta = ATTRIBUTE_META[key];
                const updateAttr = (delta: number) => {
                  tactile.select();
                  updateDraft((p) => ({
                    ...p,
                    attributes: adjustAttribute(p.attributes, key, delta, null) as CharacterAttributes,
                  }));
                };
                return (
                  <div key={key} className="cb-attr-row">
                    <div className="cb-attr-row-info">
                      <strong>{meta.title}</strong>
                      <span className={`cb-attr-tier-badge ${score >= 8 ? 'is-high' : score <= 2 ? 'is-low' : ''}`}>
                        {attributeTierLabel(score)}
                      </span>
                    </div>
                    <div className="cb-attr-stepper">
                      <button
                        type="button"
                        aria-label={`减少${meta.title}`}
                        data-testid={`btn-cardbook-attr-dec-${key}`}
                        disabled={score <= 1}
                        onClick={() => updateAttr(-1)}
                      >
                        −
                      </button>
                      <span className="cb-attr-score" data-testid={`val-cardbook-attr-${key}`}>
                        {score}
                      </span>
                      <button
                        type="button"
                        aria-label={`增加${meta.title}`}
                        data-testid={`btn-cardbook-attr-inc-${key}`}
                        disabled={score >= 10}
                        onClick={() => updateAttr(1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="cb-editor-footer">
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              onClick={() => {
                setDraftProfile(initialProfile);
                setDirty(false);
                setIsEditing(false);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-cardbook-save-profile"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
            >
              {saving ? '保存中…' : '保存本局微调'}
            </button>
          </div>
        </section>
      )}

      {/* Supporting Cast Dynamic Bonds Section */}
      <section className="cb-bonds-section" aria-label="配角动态羁绊">
        <div className="cb-section-head">
          <div>
            <h4>配角动态羁绊（{cast.length}）</h4>
            <small>随剧情推进由 AI 或手动记录好感阶梯与近期关系变动，按分支严格隔离</small>
          </div>
          <div className="cb-section-head-actions">
            {onRunAiReview && !session.pureTavernMode && session.enableCast !== false && session.messages.length > 0 && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-cardbook-ai-review"
                disabled={scanningCast || !hasModel}
                onClick={async () => {
                  if (scanningCast) return;
                  tactile.tap();
                  setScanningCast(true);
                  setError('');
                  setFeedback('');
                  try {
                    const out = await onRunAiReview();
                    if (out.ok) {
                      tactile.confirm();
                      setFeedback(out.message);
                    } else {
                      setError(out.message);
                    }
                  } finally {
                    setScanningCast(false);
                  }
                }}
              >
                <Icon name="spark" size={14} />
                {scanningCast ? '识别中…' : 'AI 识别人物'}
              </button>
            )}
            {onOpenCast && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-cardbook-manage-cast"
                onClick={() => onOpenCast()}
              >
                <Icon name="plus" size={14} />
                人物工作室
              </button>
            )}
          </div>
        </div>

        {cast.length === 0 ? (
          <div className="cb-empty-bonds ub-yue-paper">
            <p>本局尚无配角入册。可在人物工作室新建人物，或由剧情推进自动纳入羁绊档案。</p>
            {onOpenCast && (
              <button
                type="button"
                className="ub-btn ub-btn-primary"
                onClick={() => onOpenCast()}
              >
                前往添加配角
              </button>
            )}
          </div>
        ) : (
          <>
            {cast.length >= 6 && (
              <div className="cb-bond-filter-bar" data-testid="cardbook-bond-filter-bar">
                <div className="cb-bond-scope-pills" role="group" aria-label="羁绊筛选">
                  <button
                    type="button"
                    aria-pressed={bondScope === 'present'}
                    onClick={() => {
                      tactile.select();
                      setBondScope('present');
                    }}
                  >
                    在场 ({presentBondCount})
                  </button>
                  <button
                    type="button"
                    aria-pressed={bondScope === 'all'}
                    onClick={() => {
                      tactile.select();
                      setBondScope('all');
                    }}
                  >
                    全部 ({cast.length})
                  </button>
                </div>
                <input
                  type="search"
                  className="ub-input cb-bond-search"
                  value={bondSearch}
                  placeholder="搜姓名或别名…"
                  onChange={(e) => setBondSearch(e.target.value)}
                />
              </div>
            )}
            <div className="cb-bonds-list">
              {visibleBondCast.map((person) => {
              const tier = getCastFavorabilityTier(person);
              const meta = FAVORABILITY_TIER_META[tier];
              const latestShift = getRecentBondShift(person);
              const expanded = expandedCastId === person.id;
              const isSpeaker =
                castEnabled && session.activeSpeakerCastId === person.id && canSpeak(person);
              return (
                <article
                  key={person.id}
                  className="cb-bond-card ub-yue-paper"
                  data-testid="cardbook-bond-item"
                  data-cast-name={person.name}
                  data-favorability={tier}
                >
                  <button
                    type="button"
                    className="cb-bond-compact-head"
                    data-testid="btn-cardbook-edit-bond"
                    aria-expanded={expanded}
                    onClick={() => openBondEditor(person)}
                  >
                    <CastEmblem person={person} getPortrait={getPortrait} />
                    <div className="cb-bond-copy">
                      <div className="cb-bond-name-row">
                        <strong>{person.name}</strong>
                        <span
                          className={`cb-favor-badge is-tone-${meta.tone}`}
                          data-testid="cardbook-favor-badge"
                        >
                          {meta.displayTitle}
                        </span>
                        {person.realm && (
                          <span className="cb-speaker-pill" data-testid="cardbook-cast-realm">
                            {person.realm}
                          </span>
                        )}
                        {isSpeaker && <span className="cb-speaker-pill">主讲</span>}
                      </div>
                      <small className="cb-bond-oneline" data-testid={latestShift ? 'cardbook-latest-shift' : undefined}>
                        {person.favorabilityImpression
                          ? person.favorabilityImpression
                          : latestShift
                            ? `${latestShift.turnIndex > 0 ? `第 ${latestShift.turnIndex} 幕 · ` : ''}${latestShift.reason}`
                            : `${person.roleTag || '配角'} · ${PRESENCE_LABELS[person.presence]}`}
                      </small>
                    </div>
                    <span className="cb-bond-expand-chevron" aria-hidden="true">
                      {expanded ? '▴' : '▾'}
                    </span>
                  </button>

                  {expanded && (
                    <div className="cb-bond-editor" data-testid="cardbook-bond-editor">
                      <div className="cb-bond-actions cb-bond-actions-inside">
                        {onSelectSpeaker && castEnabled && canSpeak(person) && (
                          <button
                            type="button"
                            className="ub-btn ub-btn-ghost"
                            onClick={() => {
                              tactile.confirm();
                              onSelectSpeaker(isSpeaker ? null : person.id);
                            }}
                          >
                            {isSpeaker ? '恢复全员' : '点名接戏'}
                          </button>
                        )}
                        {onOpenCast && (
                          <button
                            type="button"
                            className="ub-btn ub-btn-ghost"
                            onClick={() => onOpenCast(person.id)}
                          >
                            详细档案
                          </button>
                        )}
                        <button
                          type="button"
                          className={`ub-btn ub-btn-pill ${editingBondCastId === person.id ? '' : 'ub-btn-primary'}`}
                          style={{ marginLeft: 'auto', minHeight: 32, padding: '4px 12px', fontSize: 12 }}
                          data-testid="btn-cardbook-open-bond-form"
                          onClick={() => {
                            tactile.tap();
                            if (editingBondCastId === person.id) {
                              setEditingBondCastId(null);
                            } else {
                              setBondTierDraft(getCastFavorabilityTier(person));
                              setBondImpressionDraft(person.favorabilityImpression ?? '');
                              setBondReasonDraft('');
                              setEditingBondCastId(person.id);
                            }
                          }}
                        >
                          {editingBondCastId === person.id ? '收起编辑' : '调整羁绊'}
                        </button>
                      </div>

                      {editingBondCastId !== person.id ? (
                        <div className="cb-bond-read-summary">
                          {person.favorabilityImpression && (
                            <p className="cb-bond-impression">{person.favorabilityImpression}</p>
                          )}
                          {latestShift && (
                            <p className="cb-bond-shift-line">
                              <span>
                                {latestShift.turnIndex > 0 ? `第 ${latestShift.turnIndex} 幕` : '最近'}
                                {' · '}
                                {describeFavorabilityDelta(
                                  latestShift.previousTier,
                                  latestShift.currentTier,
                                )}
                              </span>
                              ：{latestShift.reason}
                            </p>
                          )}
                          {(person.realm ||
                            (person.abilities && person.abilities.length > 0) ||
                            (person.notableItems && person.notableItems.length > 0)) && (
                            <p className="cb-bond-shift-line">
                              <span>位阶与随身</span>：
                              {[
                                person.realm,
                                person.abilities && person.abilities.length > 0
                                  ? `功法 ${person.abilities.map((a) => a.name).join('、')}`
                                  : '',
                                person.notableItems && person.notableItems.length > 0
                                  ? `随身 ${person.notableItems.map((it) => `${it.name}×${it.quantity}`).join('、')}`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                          {person.bondHistory && person.bondHistory.length > 0 && (
                            <div className="cb-bond-history">
                              <h5>近期羁绊轨迹（{person.bondHistory.length}）</h5>
                              <ul>
                                {person.bondHistory.slice(0, 8).map((entry) => (
                                  <li key={entry.id}>
                                    <strong>
                                      {entry.turnIndex > 0 ? `第 ${entry.turnIndex} 幕` : '初始'} ·{' '}
                                      {FAVORABILITY_TIER_META[entry.currentTier].displayTitle}
                                    </strong>
                                    <span>{entry.reason}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="cb-bond-tier-picker" role="radiogroup" aria-label="好感阶梯">
                            {FAVORABILITY_TIER_ORDER.map((tierId) => {
                              const item = FAVORABILITY_TIER_META[tierId];
                              const selected = bondTierDraft === tierId;
                              return (
                                <button
                                  key={tierId}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  data-testid={`btn-bond-tier-${tierId}`}
                                  className={`cb-tier-pill is-tone-${item.tone} ${selected ? 'is-selected' : ''}`}
                                  onClick={() => {
                                    tactile.select();
                                    setBondTierDraft(tierId);
                                  }}
                                >
                                  {item.displayTitle}
                                </button>
                              );
                            })}
                          </div>
                          <p className="cb-muted">
                            {FAVORABILITY_TIER_META[bondTierDraft].promptDescription}
                          </p>
                          <label className="cb-bond-field">
                            对主角的当前印象
                            <input
                              className="ub-input"
                              data-testid="input-bond-impression"
                              value={bondImpressionDraft}
                              onChange={(e) => setBondImpressionDraft(e.target.value)}
                              placeholder="例如：冷静克制，危急关头值得托付"
                            />
                          </label>
                          <label className="cb-bond-field">
                            本次关系变动原因
                            <input
                              className="ub-input"
                              data-testid="input-bond-reason"
                              value={bondReasonDraft}
                              onChange={(e) => setBondReasonDraft(e.target.value)}
                              placeholder="例如：在三楼走廊替她挡下了试探"
                            />
                          </label>
                          <div className="cb-editor-footer">
                            <button
                              type="button"
                              className="ub-btn ub-btn-ghost"
                              onClick={() => setEditingBondCastId(null)}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="ub-btn ub-btn-primary"
                              data-testid="btn-save-bond-shift"
                              disabled={savingBondId === person.id}
                              onClick={() => void handleSaveBondShift(person)}
                            >
                              {savingBondId === person.id ? '记录中…' : '记录羁绊变动'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            </div>
          </>
        )}
      </section>
      {!session.pureTavernMode && cardBookTab === 'card' && null}
        </>
      )}
    </div>
  );
};
