/**
 * RPG Character Codex Sheet (角色志) — Unified Read-First Character Info Page.
 *
 * Covers BOTH the Protagonist AND all Companions inside one game-like interface:
 * - Top Party Switcher Rail (1-tap switching between Protagonist & Companions)
 * - Hero Banner with Portrait/Crest, Realm Seal, Progress/Favorability visual gauge & Edit toggle
 * - 4 Clean Sub-Tabs: 总览 / 功法与特质 / 储物袋 / 履历与羁绊
 * - Strictly Read-First: zero inputs/selects/textareas unless explicit Edit Mode is active
 *
 * Zero color-mix(), zero 100dvh, zero accent-color: (WebView 91 & iOS 16.6 safe).
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { AppRuntimePorts } from '@core/ports/index.js';
import { countNarrativeActs } from '@core/theater/actNumbering.js';
import {
  applyCastBondShift,
  describeFavorabilityDelta,
  FAVORABILITY_TIER_META,
  FAVORABILITY_TIER_ORDER,
  getCastFavorabilityTier,
  getRecentBondShift,
} from '@core/theater/castBondLogic.js';
import {
  APPEARANCE_FIELDS,
  APPEARANCE_LABELS,
  canSpeak,
  CAST_HEARING_SOURCE_LABELS,
  isAppearanceLocked,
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
  attributeTierLabel,
  createBalancedAttributes,
  createDefaultPersonalityCompass,
  DIFFICULTY_META,
  formatCompassAnchorLines,
  TRAIT_TIER_META,
  type ProtagonistBuildProfile,
} from '@core/theater/characterBuild.js';
import {
  ABILITY_PROFICIENCY_LABELS,
  ABILITY_PROFICIENCY_ORDER,
  describeLiteraryProgressStage,
  getProgressionSkin,
  hydrateSessionProgression,
  INVENTORY_COMPARTMENT_LABELS,
  type AbilityProficiency,
  type CharacterAbilityEntry,
  type CharacterConditionEntry,
  type EarnedTraitEntry,
  type InventoryCompartment,
  type InventoryItemEntry,
  type ProgressionMode,
  type ProgressionState,
} from '@core/theater/progressionEngine.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { bytesToDataUrl } from '@ui/utils/imageCompress.js';
import { AttributeRadarSvg } from './AttributeRadarSvg.js';
import { CastEmblem, type GetPortrait } from './CastStudio.js';
import { Icon } from './StageUI.js';
import type { RunAiCastReviewOutcome } from './useCastReview.js';
import './characterCodex.css';

export const CODEX_PROTAGONIST_ID = '__protagonist__';

type CodexTab = 'overview' | 'skills' | 'bag' | 'chronicle';

const COMPARTMENTS: readonly InventoryCompartment[] = ['equipped', 'stackable', 'stash'];
const PRESENCE_OPTIONS: readonly CastPresence[] = ['present', 'away', 'longAbsent'];

const PROG_MODES: Array<{ id: ProgressionMode; label: string }> = [
  { id: 'full', label: '完整驱动' },
  { id: 'recordOnly', label: '仅记录' },
  { id: 'off', label: '关闭' },
];

export interface CharacterCodexSheetProps {
  session: TheaterSession;
  runtime: AppRuntimePorts;
  getPortrait: GetPortrait;
  initialTargetId?: string | null;
  hasModel?: boolean;
  onSaveSession: (next: TheaterSession) => Promise<void>;
  onRunProgressionSettlement?: () => Promise<{ ok: boolean; message: string }>;
  onRunAiCastReview?: () => Promise<RunAiCastReviewOutcome>;
  onOpenSeclusion?: () => void;
  onOpenCardBook?: () => void;
  onOpenCast?: (castId?: string) => void;
  onDirectPortrait?: (castId: string) => void;
  onSelectSpeaker?: (castId: string | null) => void;
}

function createFallbackProfile(session: TheaterSession): ProtagonistBuildProfile {
  return {
    roleKind: 'original',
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

function proficiencyLevel(p: AbilityProficiency): number {
  const idx = ABILITY_PROFICIENCY_ORDER.indexOf(p);
  return idx >= 0 ? idx + 1 : 1;
}

function compartmentGlyph(compartment: InventoryCompartment): { label: string; cls: string } {
  if (compartment === 'stackable') return { label: '资', cls: 'is-stackable' };
  if (compartment === 'stash') return { label: '储', cls: 'is-stash' };
  return { label: '器', cls: '' };
}

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const CharacterCodexSheet: React.FC<CharacterCodexSheetProps> = ({
  session,
  runtime,
  getPortrait,
  initialTargetId = null,
  hasModel = false,
  onSaveSession,
  onRunProgressionSettlement,
  onRunAiCastReview,
  onOpenSeclusion,
  onOpenCardBook,
  onOpenCast,
  onDirectPortrait,
  onSelectSpeaker,
}) => {
  const cast = useMemo(
    () => sortCastForDisplay(session.castDossiers ?? [], session.activeSpeakerCastId),
    [session.castDossiers, session.activeSpeakerCastId],
  );
  const castEnabled = !session.pureTavernMode && session.enableCast !== false;
  const presentCastCount = useMemo(
    () => cast.filter((p) => p.lifeStatus !== 'deceased' && p.presence === 'present').length,
    [cast],
  );
  const [partyScope, setPartyScope] = useState<'all' | 'present'>('all');
  const [partySearch, setPartySearch] = useState('');
  const [rosterOpen, setRosterOpen] = useState(false);
  const [showAllLogs, setShowAllLogs] = useState(false);
  const visibleCast = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return cast.filter((p) => {
      if (partyScope === 'present' && (p.lifeStatus === 'deceased' || p.presence !== 'present')) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)) ||
        p.roleTag.toLowerCase().includes(q) ||
        (p.realm ?? '').toLowerCase().includes(q)
      );
    });
  }, [cast, partyScope, partySearch]);
  const profile = useMemo(
    () => session.protagonistProfile ?? createFallbackProfile(session),
    [session],
  );
  const prog: ProgressionState = useMemo(() => hydrateSessionProgression(session), [session]);
  const skin = getProgressionSkin(prog.genreSkin);
  const stageText = describeLiteraryProgressStage(prog.stageProgress, skin);

  const [selectedTargetId, setSelectedTargetId] = useState<string>(() => {
    if (
      initialTargetId &&
      initialTargetId !== CODEX_PROTAGONIST_ID &&
      cast.some((p) => p.id === initialTargetId)
    ) {
      return initialTargetId;
    }
    return CODEX_PROTAGONIST_ID;
  });
  const [activeTab, setActiveTab] = useState<CodexTab>('overview');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settling, setSettling] = useState(false);
  const [scanningCast, setScanningCast] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Inventory UI state
  const [activeBag, setActiveBag] = useState<InventoryCompartment>('equipped');
  const [bagSearch, setBagSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // Protagonist portrait preview
  const [protagPortraitUrl, setProtagPortraitUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const path = profile.portraitFilePath?.trim();
    if (!path) {
      setProtagPortraitUrl(null);
      return;
    }
    void runtime.files
      .readBytes(path)
      .then((bytes) => {
        if (!alive || !bytes) return;
        const mime = /\.png$/i.test(path)
          ? 'image/png'
          : /\.webp$/i.test(path)
            ? 'image/webp'
            : 'image/jpeg';
        setProtagPortraitUrl(bytesToDataUrl(bytes, mime));
      })
      .catch(() => {
        if (alive) setProtagPortraitUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [profile.portraitFilePath, runtime.files]);

  // Keep selected companion valid if cast changes
  const selectedCompanion: CastDossier | null = useMemo(() => {
    if (selectedTargetId === CODEX_PROTAGONIST_ID) return null;
    return cast.find((p) => p.id === selectedTargetId) ?? null;
  }, [cast, selectedTargetId]);
  const isProtagonist = !selectedCompanion;

  useEffect(() => {
    setSelectedItemId(null);
    setNotice('');
    setError('');
  }, [selectedTargetId]);

  useEffect(() => {
    if (
      initialTargetId &&
      initialTargetId !== CODEX_PROTAGONIST_ID &&
      cast.some((p) => p.id === initialTargetId)
    ) {
      setSelectedTargetId(initialTargetId);
    } else if (initialTargetId === CODEX_PROTAGONIST_ID) {
      setSelectedTargetId(CODEX_PROTAGONIST_ID);
    }
  }, [initialTargetId, session.id]);

  // Drafts for Edit Mode (Protagonist)
  const [realmDraft, setRealmDraft] = useState(prog.currentRealm);
  const [progressDraft, setProgressDraft] = useState(prog.stageProgress);
  const [bottleneckDraft, setBottleneckDraft] = useState(prog.bottleneck);

  // Drafts for Edit Mode (Companion)
  const [compRealmDraft, setCompRealmDraft] = useState('');
  const [compRealmNoteDraft, setCompRealmNoteDraft] = useState('');
  const [compImpressionDraft, setCompImpressionDraft] = useState('');

  // Shared Inline Add Drafts (Abilities / Traits / Conditions / Items)
  const [abName, setAbName] = useState('');
  const [abProf, setAbProf] = useState<AbilityProficiency>('novice');
  const [abEffect, setAbEffect] = useState('');
  const [trName, setTrName] = useState('');
  const [trPol, setTrPol] = useState<'positive' | 'negative' | 'mixed'>('positive');
  const [trEffect, setTrEffect] = useState('');
  const [condName, setCondName] = useState('');
  const [condEffect, setCondEffect] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState('1');
  const [itemDesc, setItemDesc] = useState('');

  const syncEditDrafts = (target: CastDossier | null) => {
    if (!target) {
      setRealmDraft(prog.currentRealm);
      setProgressDraft(prog.stageProgress);
      setBottleneckDraft(prog.bottleneck);
    } else {
      setCompRealmDraft(target.realm ?? '');
      setCompRealmNoteDraft(target.realmNote ?? '');
      setCompImpressionDraft(target.favorabilityImpression ?? '');
    }
  };

  const handleToggleEdit = () => {
    tactile.tap();
    if (!editing) syncEditDrafts(selectedCompanion);
    setEditing((prev) => !prev);
  };

  const handleSelectTarget = (id: string) => {
    tactile.select();
    setSelectedTargetId(id);
    setEditing(false);
    setBagSearch('');
  };

  const commitSession = async (next: TheaterSession, msg: string) => {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await onSaveSession(next);
      if (msg) setNotice(msg);
    } catch {
      setError('保存失败，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  };

  const commitProg = async (nextProg: ProgressionState, msg: string) => {
    await commitSession({ ...session, progression: nextProg }, msg);
  };

  const commitCompanion = async (
    updater: (p: CastDossier) => CastDossier,
    msg: string,
  ) => {
    if (!selectedCompanion) return;
    const nextCast = cast.map((item) =>
      item.id === selectedCompanion.id ? updater(item) : item,
    );
    await commitSession({ ...session, castDossiers: nextCast }, msg);
  };

  // --- Derived Items & Counts ---
  const equippedTraits = useMemo(() => allEquippedTraits(profile), [profile]);
  const protagKeepsakes = useMemo(() => allEquippedKeepsakes(profile), [profile]);
  const compassLines = useMemo(
    () => formatCompassAnchorLines(profile.personalityCompass),
    [profile.personalityCompass],
  );

  const displayProtagInventory: InventoryItemEntry[] = useMemo(() => {
    if (prog.inventory.length > 0) return prog.inventory;
    return protagKeepsakes.map((k) => ({
      id: `keepsake_${k.id}`,
      name: k.name,
      compartment: 'equipped' as const,
      quantity: 1,
      description: k.description || k.promptRule,
      effect: k.promptRule || undefined,
      locked: false,
    }));
  }, [prog.inventory, protagKeepsakes]);

  const activeItems: InventoryItemEntry[] = useMemo(() => {
    if (!isProtagonist) {
      return selectedCompanion?.notableItems ?? [];
    }
    const q = bagSearch.trim().toLowerCase();
    return displayProtagInventory.filter((item) => {
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          (item.effect ?? '').toLowerCase().includes(q)
        );
      }
      return item.compartment === activeBag;
    });
  }, [isProtagonist, selectedCompanion, displayProtagInventory, activeBag, bagSearch]);

  const inspectedItem: InventoryItemEntry | null = useMemo(() => {
    if (!activeItems.length) return null;
    if (selectedItemId) {
      return activeItems.find((i) => i.id === selectedItemId) ?? activeItems[0];
    }
    return activeItems[0];
  }, [activeItems, selectedItemId]);

  const skillCount = isProtagonist
    ? prog.abilities.length + equippedTraits.length + prog.earnedTraits.length
    : (selectedCompanion?.abilities?.length ?? 0) + (selectedCompanion?.traits?.length ?? 0);

  const bagCount = isProtagonist
    ? displayProtagInventory.length
    : selectedCompanion?.notableItems?.length ?? 0;

  // --- Shared Mutators ---
  const handleAddAbility = async () => {
    const name = abName.trim();
    if (!name) return;
    tactile.tap();
    const entry: CharacterAbilityEntry = {
      id: makeUid('ab'),
      name,
      category: '技艺',
      proficiency: abProf,
      effect: abEffect.trim(),
      locked: false,
    };
    setAbName('');
    setAbEffect('');
    if (isProtagonist) {
      await commitProg({ ...prog, abilities: [...prog.abilities, entry] }, `已登记「${name}」。`);
    } else {
      await commitCompanion(
        (p) => ({ ...p, abilities: [...(p.abilities ?? []), entry], updatedAt: Date.now() }),
        `已为「${selectedCompanion!.name}」添加「${name}」。`,
      );
    }
  };

  const handleCycleAbility = async (ab: CharacterAbilityEntry) => {
    tactile.select();
    const idx = ABILITY_PROFICIENCY_ORDER.indexOf(ab.proficiency);
    const nextProf = ABILITY_PROFICIENCY_ORDER[(idx + 1) % ABILITY_PROFICIENCY_ORDER.length];
    if (isProtagonist) {
      await commitProg(
        {
          ...prog,
          abilities: prog.abilities.map((x) => (x.id === ab.id ? { ...x, proficiency: nextProf } : x)),
        },
        `「${ab.name}」火候调整为${ABILITY_PROFICIENCY_LABELS[nextProf]}。`,
      );
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          abilities: (p.abilities ?? []).map((x) =>
            x.id === ab.id ? { ...x, proficiency: nextProf } : x,
          ),
          updatedAt: Date.now(),
        }),
        `「${ab.name}」火候调整为${ABILITY_PROFICIENCY_LABELS[nextProf]}。`,
      );
    }
  };

  const handleDeleteAbility = async (id: string) => {
    tactile.tap();
    if (isProtagonist) {
      await commitProg(
        { ...prog, abilities: prog.abilities.filter((x) => x.id !== id) },
        '已移除该项功法。',
      );
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          abilities: (p.abilities ?? []).filter((x) => x.id !== id),
          updatedAt: Date.now(),
        }),
        '已移除该项功法。',
      );
    }
  };

  const handleAddTrait = async () => {
    const name = trName.trim();
    if (!name) return;
    tactile.tap();
    const entry: EarnedTraitEntry = {
      id: makeUid('tr'),
      name,
      polarity: trPol,
      effect: trEffect.trim(),
      locked: false,
    };
    setTrName('');
    setTrEffect('');
    if (isProtagonist) {
      await commitProg(
        { ...prog, earnedTraits: [...prog.earnedTraits, entry] },
        `已记录特质「${name}」。`,
      );
    } else {
      await commitCompanion(
        (p) => ({ ...p, traits: [...(p.traits ?? []), entry], updatedAt: Date.now() }),
        `已为「${selectedCompanion!.name}」记录特质「${name}」。`,
      );
    }
  };

  const handleDeleteTrait = async (id: string) => {
    tactile.tap();
    if (isProtagonist) {
      await commitProg(
        { ...prog, earnedTraits: prog.earnedTraits.filter((x) => x.id !== id) },
        '已移除该特质。',
      );
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          traits: (p.traits ?? []).filter((x) => x.id !== id),
          updatedAt: Date.now(),
        }),
        '已移除该特质。',
      );
    }
  };

  const handleAddCondition = async () => {
    const name = condName.trim();
    if (!name) return;
    tactile.tap();
    const entry: CharacterConditionEntry = {
      id: makeUid('cond'),
      name,
      severity: 'minor',
      effect: condEffect.trim(),
      locked: false,
    };
    setCondName('');
    setCondEffect('');
    if (isProtagonist) {
      await commitProg(
        { ...prog, conditions: [...prog.conditions, entry] },
        `已记录状态「${name}」。`,
      );
    } else {
      await commitCompanion(
        (p) => ({ ...p, conditions: [...(p.conditions ?? []), entry], updatedAt: Date.now() }),
        `已记录状态「${name}」。`,
      );
    }
  };

  const handleDeleteCondition = async (id: string) => {
    tactile.tap();
    if (isProtagonist) {
      await commitProg(
        { ...prog, conditions: prog.conditions.filter((x) => x.id !== id) },
        '已解除该状态。',
      );
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          conditions: (p.conditions ?? []).filter((x) => x.id !== id),
          updatedAt: Date.now(),
        }),
        '已解除该状态。',
      );
    }
  };

  const handleAddItem = async () => {
    const name = itemName.trim();
    if (!name) return;
    tactile.tap();
    const qty = Math.max(1, Number.parseInt(itemQty, 10) || 1);
    const entry: InventoryItemEntry = {
      id: makeUid('item'),
      name,
      compartment: isProtagonist ? activeBag : 'equipped',
      quantity: qty,
      description: itemDesc.trim(),
      locked: false,
    };
    setItemName('');
    setItemQty('1');
    setItemDesc('');
    setSelectedItemId(entry.id);
    if (isProtagonist) {
      const baseInv = prog.inventory.length > 0 ? prog.inventory : displayProtagInventory;
      await commitProg({ ...prog, inventory: [...baseInv, entry] }, `已存入「${name}」。`);
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          notableItems: [...(p.notableItems ?? []), entry],
          updatedAt: Date.now(),
        }),
        `已登记随身物「${name}」。`,
      );
    }
  };

  const handleStepItemQty = async (item: InventoryItemEntry, delta: number) => {
    tactile.tap();
    const nextQty = item.quantity + delta;
    if (isProtagonist) {
      const baseInv = prog.inventory.length > 0 ? prog.inventory : displayProtagInventory;
      const nextInv =
        nextQty <= 0 && !item.locked
          ? baseInv.filter((x) => x.id !== item.id)
          : baseInv.map((x) =>
              x.id === item.id ? { ...x, quantity: Math.max(0, nextQty) } : x,
            );
      await commitProg({ ...prog, inventory: nextInv }, '');
    } else {
      await commitCompanion((p) => {
        const list = p.notableItems ?? [];
        const nextList =
          nextQty <= 0 && !item.locked
            ? list.filter((x) => x.id !== item.id)
            : list.map((x) =>
                x.id === item.id ? { ...x, quantity: Math.max(0, nextQty) } : x,
              );
        return { ...p, notableItems: nextList, updatedAt: Date.now() };
      }, '');
    }
  };

  const handleDeleteItem = async (id: string) => {
    tactile.tap();
    if (selectedItemId === id) setSelectedItemId(null);
    if (isProtagonist) {
      const baseInv = prog.inventory.length > 0 ? prog.inventory : displayProtagInventory;
      await commitProg(
        { ...prog, inventory: baseInv.filter((x) => x.id !== id) },
        '已移除该物品。',
      );
    } else {
      await commitCompanion(
        (p) => ({
          ...p,
          notableItems: (p.notableItems ?? []).filter((x) => x.id !== id),
          updatedAt: Date.now(),
        }),
        '已移除该随身物。',
      );
    }
  };

  const handleMoveCompartment = async (item: InventoryItemEntry, comp: InventoryCompartment) => {
    tactile.select();
    const baseInv = prog.inventory.length > 0 ? prog.inventory : displayProtagInventory;
    const nextInv = baseInv.map((x) => (x.id === item.id ? { ...x, compartment: comp } : x));
    await commitProg(
      { ...prog, inventory: nextInv },
      `已移至${INVENTORY_COMPARTMENT_LABELS[comp]}。`,
    );
  };

  const handleToggleItemLock = async (item: InventoryItemEntry) => {
    tactile.tap();
    const baseInv = prog.inventory.length > 0 ? prog.inventory : displayProtagInventory;
    const nextInv = baseInv.map((x) => (x.id === item.id ? { ...x, locked: !x.locked } : x));
    await commitProg({ ...prog, inventory: nextInv }, '已更新锁定状态。');
  };

  const readyToBreak = prog.stageProgress >= 85;
  const activeConditions = isProtagonist
    ? prog.conditions
    : (selectedCompanion?.conditions ?? []);
  const activeAbilities = isProtagonist
    ? prog.abilities
    : (selectedCompanion?.abilities ?? []);

  const compFavorTier = selectedCompanion ? getCastFavorabilityTier(selectedCompanion) : 'stranger';
  const compFavorMeta = FAVORABILITY_TIER_META[compFavorTier];
  const compFavorIdx = FAVORABILITY_TIER_ORDER.indexOf(compFavorTier);
  const compRecentShift = selectedCompanion ? getRecentBondShift(selectedCompanion) : null;
  const compIsSpeaker = Boolean(
    selectedCompanion &&
      castEnabled &&
      session.activeSpeakerCastId === selectedCompanion.id &&
      canSpeak(selectedCompanion),
  );

  const protagInitial = (profile.name.trim() || '主').slice(0, 1);
  const protagRealm = prog.currentRealm || profile.realm?.name || '';

  return (
    <div className="cx-root" data-testid="character-codex-sheet">
      {error && (
        <p className="cx-banner is-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="cx-banner is-success" role="status" data-testid="codex-notice">
          {notice}
        </p>
      )}

      {/* Party Tools (shown automatically once roster grows to 6+) */}
      {cast.length >= 6 && (
        <div className="cx-party-tools" data-testid="codex-party-tools">
          <div className="cx-party-tools-row">
            <div className="cx-scope-pills" role="group" aria-label="人物范围筛选">
              <button
                type="button"
                className="cx-scope-pill"
                data-testid="codex-filter-present"
                aria-pressed={partyScope === 'present'}
                onClick={() => {
                  tactile.select();
                  setPartyScope('present');
                }}
              >
                在场 ({presentCastCount})
              </button>
              <button
                type="button"
                className="cx-scope-pill"
                data-testid="codex-filter-all"
                aria-pressed={partyScope === 'all'}
                onClick={() => {
                  tactile.select();
                  setPartyScope('all');
                }}
              >
                全部 ({cast.length})
              </button>
            </div>
            <input
              type="search"
              className="ub-input cx-party-search"
              data-testid="input-codex-search"
              value={partySearch}
              placeholder="搜姓名、别名或境界…"
              onChange={(e) => setPartySearch(e.target.value)}
            />
            <button
              type="button"
              className="cx-scope-pill is-roster-btn"
              data-testid="btn-codex-roster-grid"
              aria-expanded={rosterOpen}
              onClick={() => {
                tactile.tap();
                setRosterOpen((prev) => !prev);
              }}
            >
              名册 ({visibleCast.length}) {rosterOpen ? '▴' : '▾'}
            </button>
          </div>
          {rosterOpen && (
            <div className="cx-roster-grid" data-testid="codex-roster-grid">
              {visibleCast.length === 0 ? (
                <p className="cx-muted cx-roster-empty">没有符合条件的人物。</p>
              ) : (
                visibleCast.map((p) => {
                  const isSelected = !isProtagonist && selectedCompanion?.id === p.id;
                  const pTier = FAVORABILITY_TIER_META[getCastFavorabilityTier(p)].displayTitle;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`cx-roster-tile ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => {
                        handleSelectTarget(p.id);
                        setRosterOpen(false);
                      }}
                    >
                      <span className="cx-party-avatar">
                        <CastEmblem person={p} getPortrait={getPortrait} />
                        <i
                          className={`cx-presence-dot ${p.lifeStatus === 'deceased' ? 'is-deceased' : p.presence === 'present' ? 'is-present' : ''}`}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="cx-party-copy">
                        <span className="cx-party-name">{p.name}</span>
                        <span className="cx-party-sub">
                          {[p.realm || pTier, p.lifeStatus === 'deceased' ? '已离世' : PRESENCE_LABELS[p.presence]].join(' · ')}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Party Switcher Rail */}
      <nav className="cx-party-rail" role="tablist" aria-label="切换查看角色" data-testid="codex-party-rail">
        <button
          type="button"
          role="tab"
          aria-selected={isProtagonist}
          className="cx-party-chip"
          data-testid="codex-party-protagonist"
          onClick={() => handleSelectTarget(CODEX_PROTAGONIST_ID)}
        >
          <span className="cx-party-avatar">
            {protagPortraitUrl ? (
              <img src={protagPortraitUrl} alt="" />
            ) : (
              <span>{protagInitial}</span>
            )}
          </span>
          <span className="cx-party-copy">
            <span className="cx-party-kicker">主角</span>
            <span className="cx-party-name">{profile.name || '主角'}</span>
            <span className="cx-party-sub">{protagRealm || '尚未定阶'}</span>
          </span>
        </button>

        {visibleCast.map((p) => {
          const isSelected = !isProtagonist && selectedCompanion?.id === p.id;
          const pTier = FAVORABILITY_TIER_META[getCastFavorabilityTier(p)].displayTitle;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className="cx-party-chip"
              data-testid="codex-party-cast"
              data-cast-id={p.id}
              onClick={() => handleSelectTarget(p.id)}
            >
              <span className="cx-party-avatar">
                <CastEmblem person={p} getPortrait={getPortrait} />
                <i
                  className={`cx-presence-dot ${p.lifeStatus === 'deceased' ? 'is-deceased' : p.presence === 'present' ? 'is-present' : ''}`}
                  aria-hidden="true"
                />
              </span>
              <span className="cx-party-copy">
                <span className="cx-party-name">{p.name}</span>
                <span className="cx-party-sub">{p.realm || pTier}</span>
              </span>
            </button>
          );
        })}

        {onOpenCast && (
          <button
            type="button"
            className="cx-party-add"
            data-testid="btn-codex-open-cast-studio"
            onClick={() => {
              tactile.tap();
              onOpenCast();
            }}
          >
            <Icon name="plus" size={14} />
            新人物
          </button>
        )}
      </nav>

      {/* Hero Card */}
      <section className="cx-hero" data-testid="codex-hero">
        <div className="cx-hero-top">
          <div className="cx-hero-portrait">
            {isProtagonist ? (
              protagPortraitUrl ? (
                <img src={protagPortraitUrl} alt={`${profile.name}定妆照`} />
              ) : (
                <div className="cx-hero-crest" aria-hidden="true">
                  {protagInitial}
                </div>
              )
            ) : (
              <CastEmblem
                person={selectedCompanion!}
                getPortrait={getPortrait}
                testId="codex-companion-portrait"
              />
            )}
          </div>

          <div className="cx-hero-main">
            <div className="cx-hero-title-row">
              <h3>{isProtagonist ? profile.name || '主角' : selectedCompanion!.name}</h3>
              {(isProtagonist ? protagRealm : selectedCompanion?.realm) && (
                <span className="cx-seal-badge is-realm" data-testid="codex-hero-realm">
                  {isProtagonist ? protagRealm : selectedCompanion!.realm}
                </span>
              )}
              {!isProtagonist && selectedCompanion && (
                <span
                  className={`cx-seal-badge ${selectedCompanion.presence === 'present' ? 'is-jade' : ''}`}
                >
                  {selectedCompanion.lifeStatus === 'deceased'
                    ? LIFE_STATUS_LABELS.deceased
                    : PRESENCE_LABELS[selectedCompanion.presence]}
                </span>
              )}
              {compIsSpeaker && <span className="cx-seal-badge is-jade">主讲</span>}
            </div>

            <p className="cx-hero-subtitle">
              {isProtagonist
                ? [
                    DIFFICULTY_META[profile.difficulty].title,
                    profile.identity || (profile.roleKind === 'canon' ? '原著角色' : '原创穿书者'),
                    profile.origin,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : [
                    selectedCompanion!.roleTag,
                    selectedCompanion!.aliases.length > 0
                      ? selectedCompanion!.aliases.join(' / ')
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || '配角档案'}
            </p>

            {isProtagonist ? (
              prog.mode === 'off' ? (
                <span className="cx-seal-badge">{skin.sectionTitle} · 已关闭</span>
              ) : (
                <div className="cx-gauge-block">
                  <div className="cx-gauge-head">
                    <span>{skin.sectionTitle} · {skin.progressLabel}</span>
                    <strong className={readyToBreak ? 'is-ready' : ''}>
                      {stageText} · {prog.stageProgress}%
                    </strong>
                  </div>
                  <div
                    className="cx-progress-track"
                    role="progressbar"
                    aria-valuenow={prog.stageProgress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`cx-progress-fill ${readyToBreak ? 'is-ready' : ''}`}
                      style={{ width: `${Math.max(2, prog.stageProgress)}%` }}
                    />
                  </div>
                </div>
              )
            ) : (
              <div className="cx-gauge-block">
                <div className="cx-gauge-head">
                  <span>对主角好感</span>
                  <strong>{compFavorMeta.displayTitle}</strong>
                </div>
                <div className="cx-bond-track" aria-hidden="true">
                  {FAVORABILITY_TIER_ORDER.map((tierId, idx) => (
                    <i
                      key={tierId}
                      className={`cx-bond-pip ${idx <= compFavorIdx ? `is-lit is-tone-${compFavorMeta.tone}` : ''}`}
                    />
                  ))}
                </div>
                <div className="cx-bond-labels" aria-hidden="true">
                  {FAVORABILITY_TIER_ORDER.map((tierId) => (
                    <span
                      key={tierId}
                      className={tierId === compFavorTier ? 'is-current' : ''}
                    >
                      {FAVORABILITY_TIER_META[tierId].displayTitle}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="cx-hero-actions">
          {isProtagonist ? (
            <>
              {prog.mode !== 'off' && !session.pureTavernMode && onOpenSeclusion && (
                <button
                  type="button"
                  className="ub-btn ub-btn-primary ub-btn-pill"
                  onClick={() => {
                    tactile.tap();
                    onOpenSeclusion();
                  }}
                >
                  {readyToBreak ? skin.breakthroughButton : skin.seclusionTitle}
                </button>
              )}
              {onOpenCardBook && (
                <button
                  type="button"
                  className="ub-btn ub-btn-ghost ub-btn-pill"
                  onClick={() => {
                    tactile.tap();
                    onOpenCardBook();
                  }}
                >
                  3D 卡册
                </button>
              )}
            </>
          ) : (
            selectedCompanion && (
              <>
                {onSelectSpeaker && castEnabled && canSpeak(selectedCompanion) && (
                  <button
                    type="button"
                    className="ub-btn ub-btn-primary ub-btn-pill"
                    onClick={() => {
                      tactile.confirm();
                      onSelectSpeaker(compIsSpeaker ? null : selectedCompanion.id);
                    }}
                  >
                    {compIsSpeaker ? '恢复全员' : '点名接戏'}
                  </button>
                )}
                {onDirectPortrait && (
                  <button
                    type="button"
                    className="ub-btn ub-btn-ghost ub-btn-pill"
                    onClick={() => {
                      tactile.tap();
                      onDirectPortrait(selectedCompanion.id);
                    }}
                  >
                    <Icon name="cinema" size={14} />
                    定妆照
                  </button>
                )}
              </>
            )
          )}
          <button
            type="button"
            className={`ub-btn ub-btn-pill cx-edit-btn ${editing ? 'is-active' : 'ub-btn-ghost'}`}
            data-testid="btn-codex-toggle-edit"
            aria-pressed={editing}
            onClick={handleToggleEdit}
          >
            {editing ? '完成编辑' : '编辑'}
          </button>
        </div>
      </section>

      {/* 4 Game Sub-Tabs */}
      <div className="cx-tabs" role="tablist" aria-label="角色志分区">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className="cx-tab"
          data-testid="codex-tab-overview"
          onClick={() => {
            tactile.select();
            setActiveTab('overview');
          }}
        >
          总览
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'skills'}
          className="cx-tab"
          data-testid="codex-tab-skills"
          onClick={() => {
            tactile.select();
            setActiveTab('skills');
          }}
        >
          功法特质
          {skillCount > 0 && <span className="cx-tab-count">{skillCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'bag'}
          className="cx-tab"
          data-testid="codex-tab-bag"
          onClick={() => {
            tactile.select();
            setActiveTab('bag');
          }}
        >
          {isProtagonist ? skin.bagLabel : '储物袋'}
          {bagCount > 0 && <span className="cx-tab-count">{bagCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chronicle'}
          className="cx-tab"
          data-testid="codex-tab-chronicle"
          onClick={() => {
            tactile.select();
            setActiveTab('chronicle');
          }}
        >
          履历羁绊
        </button>
      </div>

      {/* TAB 1: 总览 */}
      {activeTab === 'overview' && (
        <div className="cx-panel" data-testid="codex-panel-overview">
          {isProtagonist ? (
            <>
              {prog.mode === 'off' && !editing && (
                <div className="cx-card">
                  <div className="cx-card-head">
                    <strong>{skin.sectionTitle}尚未开启</strong>
                  </div>
                  <p className="cx-muted">
                    开启后将随剧情自动记录{skin.realmLabel}、{skin.abilityLabel}、{skin.conditionLabel}与三分仓{skin.bagLabel}。
                  </p>
                  <div>
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary ub-btn-pill"
                      onClick={() => void commitProg({ ...prog, mode: 'full' }, `已开启${skin.sectionTitle}。`)}
                    >
                      开启{skin.sectionTitle}与{skin.bagLabel}
                    </button>
                  </div>
                </div>
              )}

              {editing && (
                <div className="cx-edit-box" data-testid="codex-protag-editor">
                  <div className="cx-mode-seg" role="group" aria-label="成长模式">
                    {PROG_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={prog.mode === m.id}
                        disabled={saving}
                        onClick={() => void commitProg({ ...prog, mode: m.id }, `已切换为「${m.label}」。`)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <label className="cx-edit-field">
                    <span>{skin.realmLabel}</span>
                    <input
                      className="ub-input"
                      value={realmDraft}
                      placeholder={`输入${skin.realmLabel}`}
                      onChange={(e) => setRealmDraft(e.target.value)}
                    />
                  </label>
                  <label className="cx-range-row">
                    <span>{skin.progressLabel} {progressDraft}%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={progressDraft}
                      onChange={(e) => setProgressDraft(Number(e.target.value))}
                    />
                  </label>
                  <label className="cx-edit-field">
                    <span>{skin.bottleneckLabel}</span>
                    <input
                      className="ub-input"
                      value={bottleneckDraft}
                      placeholder={`${skin.bottleneckLabel}（可选）`}
                      onChange={(e) => setBottleneckDraft(e.target.value)}
                    />
                  </label>
                  <div className="cx-row-actions">
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary ub-btn-pill"
                      disabled={saving}
                      onClick={() => {
                        tactile.confirm();
                        void commitProg(
                          {
                            ...prog,
                            currentRealm: realmDraft.trim(),
                            stageProgress: Math.max(0, Math.min(100, Math.round(progressDraft))),
                            bottleneck: bottleneckDraft.trim(),
                          },
                          '已更新境界与火候。',
                        );
                      }}
                    >
                      保存境界
                    </button>
                    {onOpenCardBook && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-ghost ub-btn-pill"
                        onClick={() => onOpenCardBook()}
                      >
                        调整六维与定妆照（3D 卡册）
                      </button>
                    )}
                  </div>
                </div>
              )}

              {profile.attributes.enabled && (
                <section className="cx-card">
                  <div className="cx-card-head">
                    <strong>六维属性</strong>
                    <small>先天禀赋（1–10）</small>
                  </div>
                  <div className="cx-stat-layout">
                    <div className="cx-stat-radar">
                      <AttributeRadarSvg attributes={profile.attributes} size={168} />
                    </div>
                    <div className="cx-stat-bars">
                      {ATTRIBUTE_KEYS.map((key) => {
                        const raw = Number(profile.attributes.scores[key]);
                        const score = Number.isFinite(raw) ? Math.max(1, Math.min(10, raw)) : 5;
                        return (
                          <div key={key} className="cx-stat-row">
                            <span className="cx-stat-label">{ATTRIBUTE_META[key].title}</span>
                            <div className="cx-stat-meter" aria-hidden="true">
                              <div
                                className={`cx-stat-fill ${score >= 8 ? 'is-high' : score <= 2 ? 'is-low' : ''}`}
                                style={{ width: `${Math.max(8, score * 10)}%` }}
                              />
                            </div>
                            <span className="cx-stat-val">
                              {score}
                              <small>{attributeTierLabel(score)}</small>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {(prog.bottleneck || prog.realmPerks.length > 0) && (
                <section className="cx-card">
                  <div className="cx-card-head">
                    <strong>{skin.perkLabel}与{skin.bottleneckLabel}</strong>
                  </div>
                  {prog.bottleneck && (
                    <p className="cx-muted">
                      <strong>{skin.bottleneckLabel}：</strong>
                      {prog.bottleneck}
                    </p>
                  )}
                  {prog.realmPerks.length > 0 && (
                    <div className="cx-pill-row">
                      {prog.realmPerks.map((perk, idx) => (
                        <span key={`${perk}_${idx}`} className="cx-seal-badge is-realm">
                          {perk}
                        </span>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {activeConditions.length === 0 ? (
                <div className="cx-status-line">
                  <strong>{skin.conditionLabel}</strong>
                  <span>当前安稳，无伤势或隐患</span>
                </div>
              ) : (
                <section className="cx-card">
                  <div className="cx-card-head">
                    <strong>{skin.conditionLabel}</strong>
                    <small>{activeConditions.length} 项</small>
                  </div>
                  <div className="cx-pill-row">
                    {activeConditions.map((c) => (
                      <span key={c.id} className="cx-cond-chip">
                        {c.name}
                        {c.effect ? ` · ${c.effect}` : ''}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {(compassLines.length > 0 ||
                profile.appearanceNote ||
                profile.background ||
                profile.entryHook) && (
                <details className="cx-fold">
                  <summary>
                    <span>性情、外貌与身世</span>
                    <small>点击展开</small>
                  </summary>
                  <div className="cx-fold-body">
                    <dl className="cx-dl">
                      {compassLines.length > 0 && (
                        <div>
                          <dt>性情罗盘</dt>
                          <dd>{compassLines.join('；')}</dd>
                        </div>
                      )}
                      {profile.appearanceNote && (
                        <div>
                          <dt>外貌初印象</dt>
                          <dd>{profile.appearanceNote}</dd>
                        </div>
                      )}
                      {profile.background && (
                        <div>
                          <dt>身世背景</dt>
                          <dd>{profile.background}</dd>
                        </div>
                      )}
                      {profile.entryHook && (
                        <div>
                          <dt>入局契机</dt>
                          <dd>{profile.entryHook}</dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </details>
              )}
            </>
          ) : (
            selectedCompanion && (
              <>
                {editing && (
                  <div className="cx-edit-box" data-testid="codex-companion-editor">
                    {selectedCompanion.lifeStatus !== 'deceased' && (
                      <div className="cx-mode-seg" role="group" aria-label="出场状态">
                        {PRESENCE_OPTIONS.map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={selectedCompanion.presence === mode}
                            disabled={saving}
                            onClick={() => {
                              tactile.select();
                              void commitCompanion(
                                (p) => ({ ...p, presence: mode, updatedAt: Date.now() }),
                                `已切换为「${PRESENCE_LABELS[mode]}」。`,
                              );
                            }}
                          >
                            {PRESENCE_LABELS[mode]}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="cx-mode-seg" role="group" aria-label="好感阶梯">
                      {FAVORABILITY_TIER_ORDER.map((tierId) => (
                        <button
                          key={tierId}
                          type="button"
                          aria-pressed={compFavorTier === tierId}
                          disabled={saving}
                          onClick={() => {
                            if (compFavorTier === tierId) return;
                            tactile.select();
                            void commitCompanion(
                              (p) =>
                                applyCastBondShift(p, {
                                  nextTier: tierId,
                                  impression: compImpressionDraft.trim() || p.favorabilityImpression || '',
                                  reason: '在角色志手动调整好感阶梯',
                                  turnIndex: Math.max(1, countNarrativeActs(session.messages)),
                                }),
                              `已调整好感为「${FAVORABILITY_TIER_META[tierId].displayTitle}」。`,
                            );
                          }}
                        >
                          {FAVORABILITY_TIER_META[tierId].displayTitle}
                        </button>
                      ))}
                    </div>
                    <label className="cx-edit-field">
                      <span>对主角的当前印象</span>
                      <input
                        className="ub-input"
                        value={compImpressionDraft}
                        placeholder="对主角的当前印象"
                        onChange={(e) => setCompImpressionDraft(e.target.value)}
                      />
                    </label>
                    <label className="cx-edit-field">
                      <span>境界 / 位阶</span>
                      <input
                        className="ub-input"
                        value={compRealmDraft}
                        placeholder="境界 / 位阶（如：炼气四层）"
                        onChange={(e) => setCompRealmDraft(e.target.value)}
                      />
                    </label>
                    <label className="cx-edit-field">
                      <span>位阶备注</span>
                      <input
                        className="ub-input"
                        value={compRealmNoteDraft}
                        placeholder="位阶备注（可选）"
                        onChange={(e) => setCompRealmNoteDraft(e.target.value)}
                      />
                    </label>
                    <div className="cx-row-actions">
                      <button
                        type="button"
                        className="ub-btn ub-btn-primary ub-btn-pill"
                        disabled={saving}
                        onClick={() => {
                          tactile.confirm();
                          void commitCompanion(
                            (p) => ({
                              ...p,
                              realm: compRealmDraft.trim(),
                              realmNote: compRealmNoteDraft.trim(),
                              favorabilityImpression: compImpressionDraft.trim(),
                              updatedAt: Date.now(),
                            }),
                            '已更新配角档案。',
                          );
                        }}
                      >
                        保存修改
                      </button>
                      {onOpenCast && (
                        <button
                          type="button"
                          className="ub-btn ub-btn-ghost ub-btn-pill"
                          onClick={() => onOpenCast(selectedCompanion.id)}
                        >
                          人物工作室（外貌锁 / 关系 / 所闻）
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {(selectedCompanion.favorabilityImpression || compRecentShift) && (
                  <section className="cx-quote-card">
                    <span className="cx-quote-label">当前印象与羁绊</span>
                    {selectedCompanion.favorabilityImpression && (
                      <p className="cx-quote-text">“{selectedCompanion.favorabilityImpression}”</p>
                    )}
                    {compRecentShift && (
                      <p className="cx-quote-sub">
                        {compRecentShift.turnIndex > 0 ? `第 ${compRecentShift.turnIndex} 幕 · ` : ''}
                        {describeFavorabilityDelta(
                          compRecentShift.previousTier,
                          compRecentShift.currentTier,
                        )}
                        ：{compRecentShift.reason}
                      </p>
                    )}
                  </section>
                )}

                {activeConditions.length === 0 ? (
                  <div className="cx-status-line">
                    <strong>状态与隐患</strong>
                    <span>
                      {selectedCompanion.realmNote || '安稳如常，无伤势或异常状态'}
                    </span>
                  </div>
                ) : (
                  <section className="cx-card">
                    <div className="cx-card-head">
                      <strong>状态与隐患</strong>
                      <small>{activeConditions.length} 项</small>
                    </div>
                    <div className="cx-pill-row">
                      {activeConditions.map((c) => (
                        <span key={c.id} className="cx-cond-chip">
                          {c.name}
                          {c.effect ? ` · ${c.effect}` : ''}
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                <div className="cx-info-grid">
                  {selectedCompanion.roleTag && (
                    <div className="cx-info-cell">
                      <small>身份</small>
                      <p>{selectedCompanion.roleTag}</p>
                    </div>
                  )}
                  {selectedCompanion.personality && (
                    <div className="cx-info-cell">
                      <small>性情</small>
                      <p>{selectedCompanion.personality}</p>
                    </div>
                  )}
                  {selectedCompanion.speakingStyle && (
                    <div className="cx-info-cell">
                      <small>口吻</small>
                      <p>{selectedCompanion.speakingStyle}</p>
                    </div>
                  )}
                  {selectedCompanion.goal && (
                    <div className="cx-info-cell">
                      <small>立场与目标</small>
                      <p>{selectedCompanion.goal}</p>
                    </div>
                  )}
                </div>

                {(selectedCompanion.bio ||
                  selectedCompanion.knowledgeBoundary ||
                  APPEARANCE_FIELDS.some((k) => selectedCompanion.appearance[k]?.trim())) && (
                  <details className="cx-fold">
                    <summary>
                      <span>人物背景、外貌与知情边界</span>
                      <small>点击展开</small>
                    </summary>
                    <div className="cx-fold-body">
                      <dl className="cx-dl">
                        {selectedCompanion.bio && (
                          <div>
                            <dt>人物背景</dt>
                            <dd>{selectedCompanion.bio}</dd>
                          </div>
                        )}
                        {APPEARANCE_FIELDS.map((key) => {
                          const val = selectedCompanion.appearance[key]?.trim();
                          if (!val) return null;
                          const locked = isAppearanceLocked(selectedCompanion.appearance, key);
                          return (
                            <div key={key}>
                              <dt>
                                {APPEARANCE_LABELS[key]}
                                {locked ? ' · 已锁' : ''}
                              </dt>
                              <dd>{val}</dd>
                            </div>
                          );
                        })}
                        {selectedCompanion.knowledgeBoundary && (
                          <div>
                            <dt>知情边界</dt>
                            <dd>{selectedCompanion.knowledgeBoundary}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                  </details>
                )}
              </>
            )
          )}
        </div>
      )}

      {/* TAB 2: 功法与特质 */}
      {activeTab === 'skills' && (
        <div className="cx-panel" data-testid="codex-panel-skills">
          <section className="cx-card">
            <div className="cx-card-head">
              <strong>{isProtagonist ? skin.abilityLabel : '功法与手段'}</strong>
              <small>{activeAbilities.length} 项</small>
            </div>
            {activeAbilities.length === 0 ? (
              <div className="cx-empty-card">正文习得或展露功法手段后会自动归档。</div>
            ) : (
              <div className="cx-skill-grid">
                {activeAbilities.map((ab) => {
                  const lvl = proficiencyLevel(ab.proficiency);
                  return (
                    <article key={ab.id} className="cx-skill-card">
                      <div className="cx-skill-top">
                        <span className="cx-skill-name">{ab.name}</span>
                        {ab.category && <span className="cx-trait-tag">{ab.category}</span>}
                      </div>
                      <div className="cx-skill-prof">
                        <span className="cx-prof-pips" aria-hidden="true">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <i key={n} className={n <= lvl ? 'is-lit' : ''} />
                          ))}
                        </span>
                        <span>{ABILITY_PROFICIENCY_LABELS[ab.proficiency] ?? ab.proficiency}</span>
                      </div>
                      {ab.effect && <p className="cx-skill-effect">{ab.effect}</p>}
                      {ab.costOrLimit && <p className="cx-skill-cost">代价：{ab.costOrLimit}</p>}
                      {editing && (
                        <div className="cx-row-actions">
                          <button
                            type="button"
                            className="cx-mini-btn"
                            onClick={() => void handleCycleAbility(ab)}
                          >
                            进阶火候
                          </button>
                          <button
                            type="button"
                            className="cx-mini-btn is-danger"
                            onClick={() => void handleDeleteAbility(ab.id)}
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
            {editing && (
              <div className="cx-inline-form">
                <input
                  className="ub-input"
                  placeholder="功法/技能名"
                  value={abName}
                  onChange={(e) => setAbName(e.target.value)}
                />
                <select
                  className="ub-select"
                  value={abProf}
                  onChange={(e) => setAbProf(e.target.value as AbilityProficiency)}
                >
                  {ABILITY_PROFICIENCY_ORDER.map((p) => (
                    <option key={p} value={p}>
                      {ABILITY_PROFICIENCY_LABELS[p]}
                    </option>
                  ))}
                </select>
                <input
                  className="ub-input cx-wide"
                  placeholder="效果简述（可选）"
                  value={abEffect}
                  onChange={(e) => setAbEffect(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill cx-wide"
                  disabled={saving || !abName.trim()}
                  onClick={() => void handleAddAbility()}
                >
                  + 添加功法
                </button>
              </div>
            )}
          </section>

          <section className="cx-card">
            <div className="cx-card-head">
              <strong>特质</strong>
              <small>
                {isProtagonist
                  ? equippedTraits.length + prog.earnedTraits.length
                  : selectedCompanion?.traits?.length ?? 0}{' '}
                项
              </small>
            </div>
            {(isProtagonist
              ? equippedTraits.length === 0 && prog.earnedTraits.length === 0
              : (selectedCompanion?.traits?.length ?? 0) === 0) ? (
              <div className="cx-empty-card">暂无已登记的特质。</div>
            ) : (
              <div className="cx-trait-grid">
                {isProtagonist &&
                  equippedTraits.map((t) => {
                    const cls =
                      t.tier === 'legendary'
                        ? 'is-gold'
                        : t.tier === 'rare'
                          ? 'is-rare'
                          : t.tier === 'fine'
                            ? 'is-fine'
                            : t.tier === 'flaw'
                              ? 'is-neg'
                              : '';
                    return (
                      <article key={t.id} className={`cx-trait-card ${cls}`}>
                        <div className="cx-trait-head">
                          <strong>{t.name}</strong>
                          <span className="cx-trait-tag">{TRAIT_TIER_META[t.tier].title}</span>
                        </div>
                        {t.summary && <p className="cx-skill-effect">{t.summary}</p>}
                      </article>
                    );
                  })}
                {(isProtagonist ? prog.earnedTraits : (selectedCompanion?.traits ?? [])).map(
                  (t) => {
                    const cls =
                      t.polarity === 'negative'
                        ? 'is-neg'
                        : t.polarity === 'mixed'
                          ? 'is-gold'
                          : '';
                    return (
                      <article key={t.id} className={`cx-trait-card ${cls}`}>
                        <div className="cx-trait-head">
                          <strong>{t.name}</strong>
                          <span className="cx-trait-tag">
                            {t.polarity === 'negative'
                              ? '隐患'
                              : t.polarity === 'mixed'
                                ? '双刃'
                                : '正面'}
                          </span>
                        </div>
                        {t.effect && <p className="cx-skill-effect">{t.effect}</p>}
                        {editing && (
                          <div className="cx-row-actions">
                            <button
                              type="button"
                              className="cx-mini-btn is-danger"
                              onClick={() => void handleDeleteTrait(t.id)}
                            >
                              删除
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  },
                )}
              </div>
            )}
            {editing && (
              <div className="cx-inline-form">
                <input
                  className="ub-input"
                  placeholder="特质名称"
                  value={trName}
                  onChange={(e) => setTrName(e.target.value)}
                />
                <select
                  className="ub-select"
                  value={trPol}
                  onChange={(e) =>
                    setTrPol(e.target.value as 'positive' | 'negative' | 'mixed')
                  }
                >
                  <option value="positive">正面</option>
                  <option value="mixed">双刃</option>
                  <option value="negative">隐患</option>
                </select>
                <input
                  className="ub-input cx-wide"
                  placeholder="效果简述（可选）"
                  value={trEffect}
                  onChange={(e) => setTrEffect(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill cx-wide"
                  disabled={saving || !trName.trim()}
                  onClick={() => void handleAddTrait()}
                >
                  + 添加特质
                </button>
              </div>
            )}
          </section>

          <section className="cx-card">
            <div className="cx-card-head">
              <strong>{isProtagonist ? skin.conditionLabel : '状态与隐患'}</strong>
              <small>{activeConditions.length} 项</small>
            </div>
            {activeConditions.length === 0 ? (
              <p className="cx-muted">当前无伤势、丹毒或异常状态。</p>
            ) : (
              <div className="cx-pill-row">
                {activeConditions.map((c) => (
                  <span key={c.id} className="cx-cond-chip">
                    <span>
                      {c.name}
                      {c.effect ? ` · ${c.effect}` : ''}
                    </span>
                    {editing && (
                      <button
                        type="button"
                        aria-label={`解除 ${c.name}`}
                        onClick={() => void handleDeleteCondition(c.id)}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
            {editing && (
              <div className="cx-inline-form">
                <input
                  className="ub-input"
                  placeholder="新增状态/伤势"
                  value={condName}
                  onChange={(e) => setCondName(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill"
                  disabled={saving || !condName.trim()}
                  onClick={() => void handleAddCondition()}
                >
                  + 记录
                </button>
                <input
                  className="ub-input cx-wide"
                  placeholder="影响简述（可选）"
                  value={condEffect}
                  onChange={(e) => setCondEffect(e.target.value)}
                />
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: 储物袋 (Game Grid + Inspector) */}
      {activeTab === 'bag' && (
        <div className="cx-panel" data-testid="codex-panel-bag">
          <section className="cx-card">
            <div className="cx-card-head">
              <strong>{isProtagonist ? skin.bagLabel : '随身要物与储物袋'}</strong>
              <small>共 {bagCount} 种</small>
            </div>

            {isProtagonist && (
              <div className="cx-bag-bar" role="tablist" aria-label="分仓筛选">
                {COMPARTMENTS.map((comp) => {
                  const cnt = displayProtagInventory.filter((i) => i.compartment === comp).length;
                  return (
                    <button
                      key={comp}
                      type="button"
                      role="tab"
                      className="cx-bag-pill"
                      aria-selected={activeBag === comp && !bagSearch.trim()}
                      onClick={() => {
                        tactile.select();
                        setBagSearch('');
                        setActiveBag(comp);
                        setSelectedItemId(null);
                      }}
                    >
                      {INVENTORY_COMPARTMENT_LABELS[comp]} ({cnt})
                    </button>
                  );
                })}
              </div>
            )}

            {isProtagonist && displayProtagInventory.length >= 6 && (
              <input
                className="ub-input"
                type="search"
                placeholder="搜索物品名或效用…"
                value={bagSearch}
                onChange={(e) => setBagSearch(e.target.value)}
              />
            )}

            {activeItems.length === 0 ? (
              <div className="cx-empty-card">
                {bagSearch.trim()
                  ? '未找到匹配物品。'
                  : isProtagonist
                    ? `${INVENTORY_COMPARTMENT_LABELS[activeBag]}暂空。`
                    : '尚未记录随身要物。剧情提及重要器具或点击右上角「编辑」即可登记。'}
              </div>
            ) : (
              <>
                <div className="cx-item-grid">
                  {activeItems.map((item) => {
                    const glyph = compartmentGlyph(item.compartment);
                    const selected = inspectedItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`cx-item-tile ${selected ? 'is-selected' : ''}`}
                        data-testid="codex-item-tile"
                        onClick={() => {
                          tactile.select();
                          setSelectedItemId(item.id);
                        }}
                      >
                        <div className="cx-item-tile-top">
                          <span className={`cx-item-glyph ${glyph.cls}`} aria-hidden="true">
                            {glyph.label}
                          </span>
                          <span className="cx-qty-badge">
                            ×{item.quantity}
                            {item.unit ?? ''}
                          </span>
                        </div>
                        <span className="cx-item-title">{item.name}</span>
                        {(item.effect || item.description) && (
                          <span className="cx-item-preview">
                            {item.effect || item.description}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {inspectedItem && (
                  <div className="cx-item-inspector" data-testid="codex-item-inspector">
                    <div className="cx-inspector-head">
                      <strong>{inspectedItem.name}</strong>
                      <div className="cx-pill-row">
                        <span className="cx-seal-badge">
                          {INVENTORY_COMPARTMENT_LABELS[inspectedItem.compartment]}
                        </span>
                        <span className="cx-seal-badge is-jade">
                          数量 ×{inspectedItem.quantity}
                          {inspectedItem.unit ?? ''}
                        </span>
                        {inspectedItem.locked && <span className="cx-seal-badge">已锁</span>}
                      </div>
                    </div>
                    {(inspectedItem.effect || inspectedItem.description) ? (
                      <p className="cx-inspector-desc">
                        {inspectedItem.effect && inspectedItem.description && inspectedItem.effect !== inspectedItem.description
                          ? `${inspectedItem.effect}\n${inspectedItem.description}`
                          : inspectedItem.effect || inspectedItem.description}
                      </p>
                    ) : (
                      <p className="cx-muted">暂无详细说明。</p>
                    )}
                    {editing && (
                      <div className="cx-row-actions">
                        <button
                          type="button"
                          className="cx-mini-btn"
                          onClick={() => void handleStepItemQty(inspectedItem, -1)}
                        >
                          −1
                        </button>
                        <button
                          type="button"
                          className="cx-mini-btn"
                          onClick={() => void handleStepItemQty(inspectedItem, 1)}
                        >
                          +1
                        </button>
                        {isProtagonist && (
                          <>
                            <select
                              className="ub-select"
                              style={{ minHeight: 28, padding: '2px 24px 2px 8px', fontSize: 11.5 }}
                              value={inspectedItem.compartment}
                              onChange={(e) =>
                                void handleMoveCompartment(
                                  inspectedItem,
                                  e.target.value as InventoryCompartment,
                                )
                              }
                            >
                              {COMPARTMENTS.map((c) => (
                                <option key={c} value={c}>
                                  {INVENTORY_COMPARTMENT_LABELS[c]}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="cx-mini-btn"
                              onClick={() => void handleToggleItemLock(inspectedItem)}
                            >
                              {inspectedItem.locked ? '解锁' : '锁定'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="cx-mini-btn is-danger"
                          onClick={() => void handleDeleteItem(inspectedItem.id)}
                        >
                          移除
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {!isProtagonist && selectedCompanion?.appearance.props?.trim() && (
              <p className="cx-muted">
                <strong>外貌设定随身物：</strong>
                {selectedCompanion.appearance.props}
              </p>
            )}

            {editing && (
              <div className="cx-inline-form">
                <input
                  className="ub-input"
                  placeholder={
                    isProtagonist
                      ? `存入${INVENTORY_COMPARTMENT_LABELS[activeBag]}…`
                      : '添加随身要物…'
                  }
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                />
                <input
                  className="ub-input cx-qty-input"
                  type="number"
                  min={1}
                  aria-label="数量"
                  value={itemQty}
                  onChange={(e) => setItemQty(e.target.value)}
                />
                <input
                  className="ub-input cx-wide"
                  placeholder="说明或效用（可选）"
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill cx-wide"
                  disabled={saving || !itemName.trim()}
                  onClick={() => void handleAddItem()}
                >
                  + 存入物品
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: 履历与羁绊 */}
      {activeTab === 'chronicle' && (
        <div className="cx-panel" data-testid="codex-panel-chronicle">
          {isProtagonist ? (
            <>
              <section className="cx-card">
                <div className="cx-card-head">
                  <strong>近期结算履历</strong>
                  {onRunProgressionSettlement && prog.mode !== 'off' && !session.pureTavernMode && (
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost ub-btn-pill"
                      style={{ minHeight: 30, padding: '3px 10px', fontSize: 11.5 }}
                      disabled={settling || !hasModel || session.messages.length === 0}
                      onClick={async () => {
                        if (settling) return;
                        tactile.tap();
                        setSettling(true);
                        setNotice('正在同步最新一幕成长…');
                        try {
                          const res = await onRunProgressionSettlement();
                          setNotice(res.message);
                        } finally {
                          setSettling(false);
                        }
                      }}
                    >
                      {settling ? '同步中…' : '同步最新一幕'}
                    </button>
                  )}
                </div>
                {prog.recentLogs.length === 0 ? (
                  <p className="cx-muted">尚无成长结算记录。推进剧情后将自动留痕。</p>
                ) : (
                  <div className="cx-timeline">
                    {(showAllLogs ? prog.recentLogs : prog.recentLogs.slice(0, 10)).map((log, idx) => (
                      <div key={`${log.turnIndex}_${idx}`} className="cx-timeline-item">
                        <strong>第 {log.turnIndex} 幕 · {log.summary}</strong>
                        {log.evidence && <small>依据：「{log.evidence}」</small>}
                      </div>
                    ))}
                    {prog.recentLogs.length > 10 && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-ghost ub-btn-pill cx-logs-toggle"
                        onClick={() => {
                          tactile.tap();
                          setShowAllLogs((v) => !v);
                        }}
                      >
                        {showAllLogs ? '收起早期记录' : `展开全部 ${prog.recentLogs.length} 条记录`}
                      </button>
                    )}
                  </div>
                )}
              </section>

              <section className="cx-card">
                <div className="cx-card-head">
                  <strong>同行人物羁绊（{cast.length}）</strong>
                  {onRunAiCastReview && !session.pureTavernMode && castEnabled && session.messages.length > 0 && (
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost ub-btn-pill"
                      style={{ minHeight: 30, padding: '3px 10px', fontSize: 11.5 }}
                      disabled={scanningCast || !hasModel}
                      onClick={async () => {
                        if (scanningCast) return;
                        tactile.tap();
                        setScanningCast(true);
                        try {
                          const res = await onRunAiCastReview();
                          setNotice(res.message);
                        } finally {
                          setScanningCast(false);
                        }
                      }}
                    >
                      {scanningCast ? '识别中…' : 'AI 识别人物'}
                    </button>
                  )}
                </div>
                {cast.length === 0 ? (
                  <p className="cx-muted">本局尚无配角入册。</p>
                ) : (
                  <div className="cx-timeline">
                    {cast.map((p) => {
                      const tier = getCastFavorabilityTier(p);
                      const meta = FAVORABILITY_TIER_META[tier];
                      const shift = getRecentBondShift(p);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="cx-party-bond-row"
                          onClick={() => handleSelectTarget(p.id)}
                        >
                          <span className="cx-party-avatar">
                            <CastEmblem person={p} getPortrait={getPortrait} />
                          </span>
                          <span className="cx-party-bond-copy">
                            <span className="cx-party-bond-top">
                              <strong>{p.name}</strong>
                              <span className="cx-seal-badge is-jade">{meta.displayTitle}</span>
                            </span>
                            <small>
                              {p.favorabilityImpression ||
                                shift?.reason ||
                                p.roleTag ||
                                PRESENCE_LABELS[p.presence]}
                            </small>
                          </span>
                          <Icon name="next" size={14} />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          ) : (
            selectedCompanion && (
              <>
                <section className="cx-card">
                  <div className="cx-card-head">
                    <strong>羁绊轨迹</strong>
                    <small>{selectedCompanion.bondHistory?.length ?? 0} 条</small>
                  </div>
                  {(selectedCompanion.bondHistory?.length ?? 0) === 0 ? (
                    <p className="cx-muted">暂无羁绊变动记录。</p>
                  ) : (
                    <div className="cx-timeline">
                      {selectedCompanion.bondHistory!.map((entry) => (
                        <div key={entry.id} className="cx-timeline-item">
                          <strong>
                            {entry.turnIndex > 0 ? `第 ${entry.turnIndex} 幕 · ` : '初始 · '}
                            {describeFavorabilityDelta(entry.previousTier, entry.currentTier)}
                          </strong>
                          <small>{entry.reason}</small>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {selectedCompanion.relationships.length > 0 && (
                  <section className="cx-card">
                    <div className="cx-card-head">
                      <strong>人物关系网</strong>
                      <small>{selectedCompanion.relationships.length} 条</small>
                    </div>
                    <div className="cx-timeline">
                      {selectedCompanion.relationships.map((rel) => {
                        const target = rel.targetCastId
                          ? cast.find((p) => p.id === rel.targetCastId)
                          : undefined;
                        if (target) {
                          return (
                            <button
                              key={rel.id}
                              type="button"
                              className="cx-party-bond-row"
                              onClick={() => handleSelectTarget(target.id)}
                            >
                              <span className="cx-party-bond-copy">
                                <span className="cx-party-bond-top">
                                  <strong>对 {relationshipName(rel, cast)}</strong>
                                  <span className="cx-seal-badge">{rel.label}</span>
                                </span>
                                {(rel.trust || rel.note) && (
                                  <small>{[rel.trust, rel.note].filter(Boolean).join(' · ')}</small>
                                )}
                              </span>
                              <Icon name="next" size={14} />
                            </button>
                          );
                        }
                        return (
                          <div key={rel.id} className="cx-timeline-item">
                            <strong>
                              对 {relationshipName(rel, cast)} · {rel.label}
                            </strong>
                            {(rel.trust || rel.note) && (
                              <small>{[rel.trust, rel.note].filter(Boolean).join(' · ')}</small>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {((selectedCompanion.hearingLog?.length ?? 0) > 0 ||
                  selectedCompanion.knownFacts.length > 0) && (
                  <details className="cx-fold">
                    <summary>
                      <span>
                        所闻与已知事实（
                        {(selectedCompanion.hearingLog?.length ?? 0) +
                          selectedCompanion.knownFacts.length}
                        ）
                      </span>
                      <small>点击展开</small>
                    </summary>
                    <div className="cx-fold-body">
                      {selectedCompanion.hearingLog?.map((h) => (
                        <div key={h.id} className="cx-timeline-item">
                          <strong>
                            {CAST_HEARING_SOURCE_LABELS[h.source]}
                            {h.actNumber ? ` · 第 ${h.actNumber} 幕` : ''}
                          </strong>
                          <small>{h.fact}</small>
                        </div>
                      ))}
                      {selectedCompanion.knownFacts.map((fact, idx) => (
                        <div key={idx} className="cx-timeline-item">
                          <small>{fact}</small>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
};
