/**
 * Stage 7A (Refined Craft) — 4-Step Transmigration Character Creation Studio.
 *
 * - Step 1: Hardcover Book Hero Stage + Chapter Entry-Point Picker (Ch1 default / Reading Progress / Custom Chapter)
 *           + AI Deconstruction Intel Card (explicitly showing assigned deconstruction model & thinking effort)
 *           + Character Crest & Template Store
 * - Step 2: Graduated Bipolar Personality Compass + Live Archetype Summary + Optional Initial Relationship
 * - Step 3: Race, Origin, Starting Realm & Opening Companion
 * - Step 4: Sticky Gilded Ledger Pill Bar + Difficulty + Live 6-Axis SVG Radar + Single-Roll Blind Box 3D Flip + Opening Stream
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  chatProfiles,
  DEFAULT_FEATURE_ROUTING,
  reasoningEffortLabel,
  resolveFeatureProfiles,
  type FeatureModelRouting,
  type ModelProfile,
  type ModelProfileStore,
} from '@core/ai/modelProfiles.js';
import type { BookRecord, BookStore, CanonHandoff } from '@core/books/bookStore.js';
import type { AppRuntimePorts } from '@core/ports/index.js';
import type { RequestLogStore } from '@core/theater/requestLog.js';
import type { TavernWorkspaceStore } from '@core/theater/sessionStore.js';
import {
  acceptRolledTrait,
  adjustAttribute,
  ATTRIBUTE_KEYS,
  ATTRIBUTE_META,
  ATTRIBUTE_PRESETS,
  attributeTierLabel,
  BUILD_ROLL_COST,
  canAddPickedKeepsake,
  canAddTrait,
  canRemovePickedTrait,
  compassAxisBiasRatio,
  computeBuildLedger,
  createDefaultOpeningCompanion,
  createDefaultPersonalityCompass,
  defaultAttributesForDifficulty,
  DIFFICULTY_META,
  DIFFICULTY_ORDER,
  formatCompassAnchorLines,
  KEEPSAKE_TIER_META,
  MAX_NEGATIVE_TRAITS,
  normalizeCompassToSliderScore,
  PERSONALITY_AXES,
  rollRandomAttributes,
  rollSingleKeepsake,
  rollSingleTrait,
  totalAllocatedAttributes,
  TRAIT_TIER_META,
  upgradeLegacyCompassToPercent,
  type CharacterAttributes,
  type CharacterDifficulty,
  type CharacterKeepsake,
  type CharacterRealmOption,
  type CharacterTrait,
  type KeepsakeTier,
  type OpeningCompanion,
  type PersonalityAxisKey,
  type PersonalityCompass,
  type ProtagonistBuildProfile,
  type StoryRoleKind,
  type TraitTier,
} from '@core/theater/characterBuild.js';
import { DEFAULT_UNBOUND_PRESET, type TavernPreset } from '@core/tavern/preset.js';
import { BUILTIN_TRAIT_CATALOG, TRAIT_CATEGORIES } from '@core/theater/traitCatalog.js';
import { BUILTIN_KEEPSAKE_CATALOG } from '@core/theater/keepsakeCatalog.js';
import {
  buildDeconstructionPromptMessages,
  buildOfflineDeconstruction,
  parseDeconstructionResponse,
  toTavernWorldBook,
  WORLD_GENRE_LABELS,
  WorldDeconstructionCacheStore,
  type WorldDeconstructionResult,
} from '@core/theater/worldDeconstruction.js';
import {
  CharacterTemplateStore,
  type ProtagonistTemplate,
} from '@core/theater/characterTemplateStore.js';
import {
  listBookChapters,
  readBookChapterExcerpt,
  readBookDeconstructionContext,
  shelfOpening,
  type BookChapterOption,
} from '@ui/tavern/readCanon.js';
import { BookCoverArtwork } from '@ui/components/BookCoverArtwork.js';
import { AnimatedNumber } from '@ui/components/AnimatedNumber.js';
import { SlidingSegmented, YueSealBadge } from '@ui/components/primitives/index.js';
import {
  createInkFieldBackdropScene,
  SanctuaryViewport,
  type InkFieldAccent,
  type InkFieldParams,
} from '@ui/sanctuary3d/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import { useStageRequest } from './useStageRequest.js';
import { AttributeRadarSvg } from './AttributeRadarSvg.js';
import { BuildRollCardStage, type BlindBoxRevealItem } from './BuildRollCardStage.js';
import './storyWizard.css';

export interface StoryLaunchWizardProps {
  runtime: AppRuntimePorts;
  bookStore: BookStore;
  books: BookRecord[];
  coverUrlMap: Record<string, string>;
  workspace: TavernWorkspaceStore;
  profileStore: ModelProfileStore;
  requestLogStore: RequestLogStore;
  profiles: ModelProfile[];
  /** Optional currently active global Tavern preset for optional opening style reference. */
  activePreset?: TavernPreset | null;
  initialBookId?: string | null;
  onBooksChanged?: () => Promise<void>;
  onReloadWorldBooks?: () => Promise<void>;
  onQuickStartBook?: (book: BookRecord) => void;
  onOpenModelConfig?: () => void;
  onLaunchSession: (launch: {
    book: BookRecord | null;
    handoff: CanonHandoff | null;
    profile: ProtagonistBuildProfile;
    customOpening: string;
    worldSummary?: string;
    streamAiOpening?: {
      enabled: boolean;
      presetStyleReference?: string;
      presetName?: string;
    };
  }) => Promise<unknown>;
  onClose: () => void;
}

type WizardStep = 0 | 1 | 2 | 3;
type Step4SubTab = 'attributes' | 'traits' | 'keepsakes';
type ChapterEntryMode = 'start' | 'progress' | 'custom';

interface DifficultyDraftSnapshot {
  attributes: CharacterAttributes;
  pickedTraits: CharacterTrait[];
  rolledTraits: CharacterTrait[];
  pickedKeepsakes: CharacterKeepsake[];
  rolledKeepsakes: CharacterKeepsake[];
  selectedRealm: CharacterRealmOption | null;
  rollTicketsSpent: number;
  misfortuneCompensation: number;
}

const AUTO_DECON_STORAGE_COL = 'settings';
const AUTO_DECON_STORAGE_ID = 'wizard_auto_deconstruct_v1';

const STEP_META: readonly {
  step: WizardStep;
  shortTitle: string;
  title: string;
  forgeCaption: string;
}[] = [
  { step: 0, shortTitle: '身份', title: '选书与铸印', forgeCaption: '星门初启 · 择书定印' },
  { step: 1, shortTitle: '性情', title: '性情罗盘', forgeCaption: '六轴映照 · 塑形魂骨' },
  { step: 2, shortTitle: '出身', title: '种族与出身', forgeCaption: '血脉位阶 · 锚定因果' },
  { step: 3, shortTitle: '整备', title: '筋骨与奇物', forgeCaption: '熔铸筋骨 · 落笔开篇' },
];

const ENTRY_HOOK_INSPIRATIONS = [
  '身处偏远师门，有照拂我的师长与古灵精怪的同门',
  '独自在边城客栈落脚，打算先打听本地风声',
  '隐姓埋名蛰伏基层，低调发育再择机入局主线',
  '与原著主角萍水相逢于微末，欲改写既定宿命',
  '怀揣一桩未竟旧约，特意踏入此刻的旋涡中心',
];

const BIAS_QUICK_TAGS = [
  '对合眼缘之人温柔偏爱',
  '谁敢坏事重拳出击',
  '护短且极记仇',
  '嘴硬心软吃软不吃硬',
];

const RELATIONSHIP_PRESETS = ['陌生偶遇', '同门故旧', '欢喜冤家', '临时债主', '潜在宿敌'];
const GENDER_PRESETS = ['男', '女', '双性', '不限', '其他'];

function splitChipLabel(raw: string): { short: string; detail: string } {
  const m = raw.match(/^([^（(]+?)\s*[（(]([^）)]+)[）)]$/);
  if (m) return { short: m[1].trim(), detail: m[2].trim() };
  return { short: raw.trim(), detail: '' };
}

function continuousReadoutLabel(
  score: number,
  leftLabel: string,
  rightLabel: string,
): string {
  const clamped = Math.max(-100, Math.min(100, Math.round(score)));
  if (clamped === 0) return '均衡 0';
  if (clamped < 0) return `${leftLabel} ${clamped}`;
  return `${rightLabel} +${clamped}`;
}

interface ContinuousTensionSliderProps {
  axisKey: PersonalityAxisKey;
  leftLabel: string;
  rightLabel: string;
  enabled: boolean;
  value: number;
  onToggle: () => void;
  onChange: (val: number, clientRatioX?: number) => void;
}

const ContinuousTensionSlider: React.FC<ContinuousTensionSliderProps> = ({
  axisKey,
  leftLabel,
  rightLabel,
  enabled,
  value,
  onToggle,
  onChange,
}) => {
  const [dragging, setDragging] = useState(false);
  const score = Number.isFinite(value)
    ? Math.max(-100, Math.min(100, Math.round(value)))
    : 0;
  const pct = ((score + 100) / 200) * 100;
  const beamLeft = Math.min(50, pct);
  const beamWidth = Math.abs(pct - 50);
  const tone = !enabled || Math.abs(score) < 5 ? 'neutral' : score < 0 ? 'jade' : 'cinnabar';

  return (
    <div
      className={`wiz-slider-row ${enabled ? 'is-on' : 'is-muted'} is-${tone} ${dragging ? 'is-dragging' : ''}`}
      data-testid={`compass-axis-${axisKey}`}
      data-dragging={dragging ? 'true' : 'false'}
    >
      <div className="wiz-slider-head">
        <button
          type="button"
          className={`wiz-slider-pole ${enabled && score < 0 ? 'is-lit' : ''}`}
          data-testid={`compass-pole-left-${axisKey}`}
          onClick={() => {
            tactile.select();
            const next = score === -75 ? -100 : -75;
            onChange(next, (next + 100) / 200);
          }}
        >
          {leftLabel}
        </button>

        <div className="wiz-slider-mid">
          <button
            type="button"
            className="wiz-slider-readout"
            data-testid={`compass-value-${axisKey}`}
            title="双击归零"
            onDoubleClick={() => {
              tactile.tap();
              onChange(0, 0.5);
            }}
          >
            {enabled ? continuousReadoutLabel(score, leftLabel, rightLabel) : '已忽略'}
          </button>
          <button
            type="button"
            className="wiz-tension-mute"
            aria-pressed={enabled}
            aria-label={`${enabled ? '停用' : '启用'}${leftLabel}与${rightLabel}轴`}
            onClick={() => {
              tactile.tap();
              onToggle();
            }}
          >
            {enabled ? '忽略' : '启用'}
          </button>
        </div>

        <button
          type="button"
          className={`wiz-slider-pole is-right ${enabled && score > 0 ? 'is-lit' : ''}`}
          data-testid={`compass-pole-right-${axisKey}`}
          onClick={() => {
            tactile.select();
            const next = score === 75 ? 100 : 75;
            onChange(next, (next + 100) / 200);
          }}
        >
          {rightLabel}
        </button>
      </div>

      <div className="wiz-slider-track">
        <div className="wiz-slider-groove" aria-hidden="true">
          <span className="wiz-slider-tick" style={{ left: '0%' }} />
          <span className="wiz-slider-tick" style={{ left: '25%' }} />
          <span className="wiz-slider-center-tick" />
          <span className="wiz-slider-tick" style={{ left: '75%' }} />
          <span className="wiz-slider-tick" style={{ left: '100%' }} />
          {enabled && beamWidth > 0 && (
            <span
              className="wiz-slider-beam"
              style={{ left: `${beamLeft}%`, width: `${beamWidth}%` }}
            />
          )}
        </div>
        {enabled && (
          <span
            className="wiz-slider-thumb"
            style={{ left: `${pct}%` }}
            aria-hidden="true"
          />
        )}
        <input
          type="range"
          min={-100}
          max={100}
          step={1}
          value={score}
          className="wiz-slider-input"
          aria-label={`${leftLabel}到${rightLabel}数值`}
          data-testid={`compass-slider-${axisKey}`}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          onDoubleClick={() => {
            tactile.tap();
            onChange(0, 0.5);
          }}
          onChange={(e) => {
            const next = Number(e.target.value);
            onChange(next, (next + 100) / 200);
          }}
        />
      </div>
    </div>
  );
};

export const StoryLaunchWizard: React.FC<StoryLaunchWizardProps> = ({
  runtime,
  bookStore,
  books,
  coverUrlMap,
  workspace,
  profileStore,
  requestLogStore,
  profiles,
  activePreset = null,
  initialBookId,
  onBooksChanged,
  onReloadWorldBooks,
  onQuickStartBook,
  onOpenModelConfig,
  onLaunchSession,
  onClose,
}) => {
  const [step, setStep] = useState<WizardStep>(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const cacheStore = useMemo(() => new WorldDeconstructionCacheStore(runtime.storage), [runtime.storage]);
  const templateStore = useMemo(() => new CharacterTemplateStore(runtime.storage), [runtime.storage]);
  const enabledChat = useMemo(() => chatProfiles(profiles), [profiles]);
  const [featureRouting, setFeatureRouting] = useState<FeatureModelRouting>(DEFAULT_FEATURE_ROUTING);

  useEffect(() => {
    let active = true;
    void profileStore.getFeatureRouting().then(
      (r) => { if (active) setFeatureRouting(r); },
      () => {},
    );
    return () => { active = false; };
  }, [profileStore]);

  const deconModel = useMemo(
    () => resolveFeatureProfiles(profiles, featureRouting, 'deconstruction', false)[0] ?? null,
    [profiles, featureRouting],
  );
  const openingModel = useMemo(
    () => enabledChat[0] ?? deconModel ?? null,
    [enabledChat, deconModel],
  );
  const hasCustomGlobalPreset = Boolean(
    activePreset && activePreset.id !== DEFAULT_UNBOUND_PRESET.id,
  );
  const presetStyleReference = useMemo(() => {
    if (!hasCustomGlobalPreset || !activePreset) return '';
    return activePreset.prompts
      .filter((p) => !p.marker && p.content.trim().length > 0 && (p.identifier === 'main' || p.identifier === 'jailbreak' || p.role === 'system'))
      .map((p) => p.content.trim())
      .join('\n')
      .slice(0, 1200);
  }, [activePreset, hasCustomGlobalPreset]);

  const aiReq = useStageRequest({
    http: runtime.http,
    profileStore,
    requestLogStore,
    profiles: enabledChat,
  });

  // Step 1 state: Book, Chapter Entry Point & Identity
  const [selectedBookId, setSelectedBookId] = useState<string | null>(
    initialBookId ?? books[0]?.id ?? null,
  );
  const [bookPickerOpen, setBookPickerOpen] = useState(books.length === 0);
  const [bookSearch, setBookSearch] = useState('');
  const [importingBook, setImportingBook] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Entry-point control: default to Chapter 1 ("start") so new transmigration never silently jumps to Ch.3!
  const [entryMode, setEntryMode] = useState<ChapterEntryMode>('start');
  const [chapters, setChapters] = useState<BookChapterOption[]>([]);
  const [customChapterIndex, setCustomChapterIndex] = useState(0);

  const [roleKind, setRoleKind] = useState<StoryRoleKind>('original');
  const [roleName, setRoleName] = useState('');
  const [gender, setGender] = useState('');
  const [age, setAge] = useState('');
  const [appearanceNote, setAppearanceNote] = useState('');

  // World Deconstruction state
  const [worldIntel, setWorldIntel] = useState<WorldDeconstructionResult | null>(null);
  const [isDeconstructing, setIsDeconstructing] = useState(false);
  const [deconError, setDeconError] = useState<string | null>(null);
  const [wbNotice, setWbNotice] = useState<string | null>(null);
  const [exportingWb, setExportingWb] = useState(false);
  const [autoDeconstruct, setAutoDeconstruct] = useState(false);
  const autoDeconLoadedRef = useRef(false);
  const autoDeconTriggeredBookRef = useRef<string | null>(null);

  // Templates state
  const [templates, setTemplates] = useState<ProtagonistTemplate[]>([]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  // Step 2 state
  const [compass, setCompass] = useState<PersonalityCompass>(() => createDefaultPersonalityCompass());
  const [adjustedAxes, setAdjustedAxes] = useState<Set<PersonalityAxisKey>>(() => new Set());
  const [initialRelationship, setInitialRelationship] = useState('');

  // Step 3 state
  const [race, setRace] = useState('');
  const [origin, setOrigin] = useState('');
  const [selectedRealm, setSelectedRealm] = useState<CharacterRealmOption | null>(null);
  const [identityNote, setIdentityNote] = useState('');
  const [backgroundNote, setBackgroundNote] = useState('');
  const [entryHook, setEntryHook] = useState('');
  const [companion, setCompanion] = useState<OpeningCompanion>(() => createDefaultOpeningCompanion());

  // Step 4 state
  const [difficulty, setDifficulty] = useState<CharacterDifficulty>('normal');
  const [attributes, setAttributes] = useState<CharacterAttributes>(() =>
    defaultAttributesForDifficulty('normal'),
  );
  const [isRollingAttrs, setIsRollingAttrs] = useState(false);
  const [showLedgerReceipt, setShowLedgerReceipt] = useState(false);

  const [pickedTraits, setPickedTraits] = useState<CharacterTrait[]>([]);
  const [rolledTraits, setRolledTraits] = useState<CharacterTrait[]>([]);
  const [pickedKeepsakes, setPickedKeepsakes] = useState<CharacterKeepsake[]>([]);
  const [rolledKeepsakes, setRolledKeepsakes] = useState<CharacterKeepsake[]>([]);
  const [rollTicketsSpent, setRollTicketsSpent] = useState(0);
  const [misfortuneCompensation, setMisfortuneCompensation] = useState(0);

  const [traitTierFilter, setTraitTierFilter] = useState<TraitTier | null>(null);
  const [traitCategoryFilter, setTraitCategoryFilter] = useState<string | null>(null);
  const [traitQuery, setTraitQuery] = useState('');
  const [traitNotice, setTraitNotice] = useState<string | null>(null);

  const [keepsakeTierFilter, setKeepsakeTierFilter] = useState<KeepsakeTier | null>(null);
  const [keepsakeQuery, setKeepsakeQuery] = useState('');
  const [keepsakeNotice, setKeepsakeNotice] = useState<string | null>(null);

  const [activeReveal, setActiveReveal] = useState<BlindBoxRevealItem | null>(null);
  const rollNonceRef = useRef(0);

  const [customOpening, setCustomOpening] = useState('');
  const [manualOpeningOpen, setManualOpeningOpen] = useState(false);
  const [aiOpeningEnabled, setAiOpeningEnabled] = useState<boolean>(() => Boolean(openingModel));
  const aiOpeningTouchedRef = useRef(false);
  const [step4Tab, setStep4Tab] = useState<Step4SubTab>('attributes');
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [difficultyDrafts, setDifficultyDrafts] = useState<
    Partial<Record<CharacterDifficulty, DifficultyDraftSnapshot>>
  >({});
  const [forgePulseKey, setForgePulseKey] = useState(1);
  const [forgePulseAccent, setForgePulseAccent] = useState<InkFieldAccent | undefined>(undefined);
  const [stepDir, setStepDir] = useState<'fwd' | 'bwd'>('fwd');
  const [customGenderOpen, setCustomGenderOpen] = useState(false);
  const [customAgeOpen, setCustomAgeOpen] = useState(false);
  const [stampPulse, setStampPulse] = useState(0);
  const liveCardRef = useRef<HTMLDivElement | null>(null);
  const rippleStateRef = useRef({
    key: 1,
    x: 0.5,
    y: 0.52,
    burstKey: 0,
    cursorX: 0.5,
    cursorY: 0.5,
    cursorActive: false,
    cursorPulseKey: 0,
  });
  const lastCursorInvalidateRef = useRef(0);

  useEffect(() => {
    if (!aiOpeningTouchedRef.current) {
      setAiOpeningEnabled(Boolean(openingModel));
    }
  }, [openingModel]);

  const handleShellPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    rippleStateRef.current.cursorX = nx;
    rippleStateRef.current.cursorY = ny;
    rippleStateRef.current.cursorActive = true;
    const now = performance.now();
    if (now - lastCursorInvalidateRef.current > 110) {
      lastCursorInvalidateRef.current = now;
      rippleStateRef.current.cursorPulseKey += 1;
      setForgePulseKey((k) => k + 1);
    }
  }, []);

  const handleShellPointerLeave = useCallback(() => {
    rippleStateRef.current.cursorActive = false;
    rippleStateRef.current.cursorPulseKey += 1;
    setForgePulseKey((k) => k + 1);
  }, []);

  const goToStep = useCallback((next: WizardStep) => {
    setStep((prev) => {
      if (next === prev) return prev;
      setStepDir(next > prev ? 'fwd' : 'bwd');
      return next;
    });
    rippleStateRef.current.key += 1;
    rippleStateRef.current.x = next === 0 ? 0.25 : next === 1 ? 0.45 : next === 2 ? 0.65 : 0.8;
    rippleStateRef.current.y = 0.72;
    setForgePulseAccent(next === 2 ? 'gold' : undefined);
    setForgePulseKey((k) => k + 1);
  }, []);

  const bumpForgePulse = useCallback(
    (accent?: InkFieldAccent, opts?: { x?: number; y?: number; burst?: boolean }) => {
      rippleStateRef.current.key += 1;
      if (opts?.x !== undefined) rippleStateRef.current.x = opts.x;
      if (opts?.y !== undefined) rippleStateRef.current.y = opts.y;
      if (opts?.burst) rippleStateRef.current.burstKey += 1;
      setForgePulseAccent(accent);
      setForgePulseKey((k) => k + 1);
    },
    [],
  );

  const handleLiveCardMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = liveCardRef.current;
    if (!el) return;
    if (document.documentElement.dataset.reducedMotion === 'true') return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
    el.style.setProperty('--card-rx', `${(-ny * 5.5).toFixed(2)}deg`);
    el.style.setProperty('--card-ry', `${(nx * 7.5).toFixed(2)}deg`);
    el.style.setProperty('--foil-x', `${(50 + nx * 42).toFixed(1)}%`);
    el.style.setProperty('--foil-y', `${(50 + ny * 42).toFixed(1)}%`);
  }, []);

  const handleLiveCardLeave = useCallback(() => {
    const el = liveCardRef.current;
    if (!el) return;
    el.style.setProperty('--card-rx', '0deg');
    el.style.setProperty('--card-ry', '0deg');
    el.style.setProperty('--foil-x', '50%');
    el.style.setProperty('--foil-y', '50%');
  }, []);

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) ?? null,
    [books, selectedBookId],
  );

  // Load templates & auto-deconstruct preference
  useEffect(() => {
    let active = true;
    void templateStore.listTemplates().then((list) => {
      if (active) setTemplates(list);
    });
    void runtime.storage
      .get(AUTO_DECON_STORAGE_COL, AUTO_DECON_STORAGE_ID)
      .then((rec) => {
        if (active) {
          autoDeconLoadedRef.current = true;
          setAutoDeconstruct(rec?.payload?.enabled === true);
        }
      })
      .catch(() => {
        if (active) autoDeconLoadedRef.current = true;
      });
    return () => { active = false; };
  }, [templateStore, runtime.storage]);

  const handleToggleAutoDeconstruct = (enabled: boolean) => {
    tactile.toggle(enabled);
    setAutoDeconstruct(enabled);
    void runtime.storage
      .put(AUTO_DECON_STORAGE_COL, AUTO_DECON_STORAGE_ID, { enabled })
      .catch(() => {});
  };

  // Load book chapters & world intel on book change
  useEffect(() => {
    let cancelled = false;
    setDeconError(null);
    setWbNotice(null);
    setEntryMode('start');
    setCustomChapterIndex(0);
    if (!selectedBook) {
      setChapters([]);
      setWorldIntel(
        buildOfflineDeconstruction({
          bookTitle: '原创穿书世界',
          chapterTitles: [],
          openingProse: '',
          worldSnippets: [],
          worldGenre: 'general',
        }),
      );
      return;
    }
    void listBookChapters(selectedBook, bookStore)
      .then((list) => {
        if (!cancelled) setChapters(list);
      })
      .catch(() => {
        if (!cancelled) setChapters([{ index: 0, title: '第一章' }]);
      });
    void (async () => {
      const cached = await cacheStore.get(selectedBook.id).catch(() => null);
      if (cancelled) return;
      if (cached) {
        setWorldIntel(cached);
        return;
      }
      const ctx = await readBookDeconstructionContext(selectedBook, bookStore).catch(() => ({
        bookTitle: selectedBook.title,
        chapterTitles: [selectedBook.progress.chapterTitle || '第一章'],
        openingProse: '',
        worldSnippets: [],
        worldGenre: 'general' as const,
      }));
      if (cancelled) return;
      setWorldIntel(buildOfflineDeconstruction(ctx));
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedBook, bookStore, cacheStore]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [step]);

  const ledger = useMemo(
    () =>
      computeBuildLedger({
        difficulty,
        attributes,
        pickedTraits,
        rolledTraits,
        pickedKeepsakes,
        rolledKeepsakes,
        rollTicketsSpent,
        misfortuneCompensation,
        realmSpent: selectedRealm?.cost ?? 0,
      }),
    [
      difficulty,
      attributes,
      pickedTraits,
      rolledTraits,
      pickedKeepsakes,
      rolledKeepsakes,
      rollTicketsSpent,
      misfortuneCompensation,
      selectedRealm,
    ],
  );

  const mergedTraitCatalog = useMemo(() => {
    const seen = new Set<string>();
    const out: CharacterTrait[] = [];
    for (const item of [...(worldIntel?.exclusiveTraits ?? []), ...BUILTIN_TRAIT_CATALOG]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [worldIntel]);

  const mergedKeepsakeCatalog = useMemo(() => {
    const seen = new Set<string>();
    const out: CharacterKeepsake[] = [];
    for (const item of [...(worldIntel?.keepsakes ?? []), ...BUILTIN_KEEPSAKE_CATALOG]) {
      if (!seen.has(item.id) && !seen.has(item.name)) {
        seen.add(item.id);
        seen.add(item.name);
        out.push(item);
      }
    }
    return out;
  }, [worldIntel]);

  const traitCategories = useMemo(() => {
    const list: string[] = [];
    if (worldIntel?.exclusiveTraits.length) list.push('本书专属');
    for (const cat of TRAIT_CATEGORIES) {
      if (!list.includes(cat)) list.push(cat);
    }
    return list;
  }, [worldIntel]);

  const filteredTraits = useMemo(() => {
    const q = traitQuery.trim().toLowerCase();
    return mergedTraitCatalog.filter((t) => {
      if (traitTierFilter && t.tier !== traitTierFilter) return false;
      if (traitCategoryFilter && t.category !== traitCategoryFilter) return false;
      if (q) {
        return (
          t.name.toLowerCase().includes(q) ||
          t.summary.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [mergedTraitCatalog, traitTierFilter, traitCategoryFilter, traitQuery]);

  const filteredKeepsakes = useMemo(() => {
    const q = keepsakeQuery.trim().toLowerCase();
    return mergedKeepsakeCatalog.filter((k) => {
      if (keepsakeTierFilter && k.tier !== keepsakeTierFilter) return false;
      if (q) {
        return (
          k.name.toLowerCase().includes(q) ||
          k.description.toLowerCase().includes(q) ||
          k.promptRule.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [mergedKeepsakeCatalog, keepsakeTierFilter, keepsakeQuery]);

  const ownedTraitIds = useMemo(
    () => new Set([...pickedTraits, ...rolledTraits].map((t) => t.id)),
    [pickedTraits, rolledTraits],
  );
  const ownedKeepsakeIds = useMemo(
    () => new Set([...pickedKeepsakes, ...rolledKeepsakes].map((k) => k.id)),
    [pickedKeepsakes, rolledKeepsakes],
  );
  const negativeTraitCount = useMemo(
    () => [...pickedTraits, ...rolledTraits].filter((t) => t.tier === 'flaw').length,
    [pickedTraits, rolledTraits],
  );

  const compassSummaryLines = useMemo(() => formatCompassAnchorLines(compass), [compass]);

  const resolveSelectedChapterHandoff = useCallback(
    async (book: BookRecord): Promise<CanonHandoff> => {
      const latest = (await bookStore.getBook(book.id).catch(() => null)) ?? book;
      if (entryMode === 'progress' && (latest.progress.chapterIndex > 0 || latest.progress.readAnchor)) {
        const excerpt = await shelfOpening(latest, bookStore).catch(() => '');
        return {
          bookId: latest.id,
          bookTitle: latest.title,
          author: latest.author,
          chapterTitle: latest.progress.chapterTitle || '正文',
          chapterIndex: latest.progress.chapterIndex || 0,
          fraction: latest.progress.fraction || 0,
          readAnchor: latest.progress.readAnchor ?? null,
          encoding: latest.encoding,
          excerpt: excerpt || `当前正在阅读《${latest.title}》的「${latest.progress.chapterTitle || '正文'}」。`,
        };
      }
      const targetIdx = entryMode === 'custom' ? customChapterIndex : 0;
      const { chapterTitle, excerpt } = await readBookChapterExcerpt(latest, bookStore, targetIdx);
      const totalChapters = Math.max(1, chapters.length || latest.chapterCount || 1);
      return {
        bookId: latest.id,
        bookTitle: latest.title,
        author: latest.author,
        chapterTitle,
        chapterIndex: targetIdx,
        fraction: targetIdx / totalChapters,
        readAnchor: null,
        encoding: latest.encoding,
        excerpt: excerpt || `从《${latest.title}》的「${chapterTitle}」推门入书。`,
      };
    },
    [bookStore, chapters.length, customChapterIndex, entryMode],
  );

  const buildCurrentProfile = useCallback((): ProtagonistBuildProfile => {
    return {
      roleKind,
      name: roleName.trim(),
      gender: gender.trim(),
      age: age.trim(),
      appearanceNote: appearanceNote.trim(),
      initialRelationship: initialRelationship.trim(),
      worldGenre: worldIntel?.worldGenre ?? 'general',
      race: race.trim(),
      origin: origin.trim(),
      identity: identityNote.trim(),
      personalityNote: '',
      background: backgroundNote.trim(),
      entryHook: entryHook.trim(),
      difficulty,
      attributes,
      realm: selectedRealm,
      pickedTraits,
      rolledTraits,
      pickedKeepsakes,
      rolledKeepsakes,
      rollTicketsSpent,
      misfortuneCompensation,
      personalityCompass: compass,
      companion: companion.enabled ? companion : null,
    };
  }, [
    roleKind,
    roleName,
    gender,
    age,
    appearanceNote,
    initialRelationship,
    worldIntel,
    race,
    origin,
    identityNote,
    backgroundNote,
    entryHook,
    difficulty,
    attributes,
    selectedRealm,
    pickedTraits,
    rolledTraits,
    pickedKeepsakes,
    rolledKeepsakes,
    rollTicketsSpent,
    misfortuneCompensation,
    compass,
    companion,
  ]);

  // --- Handlers ---

  const handleImportBookFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingBook(true);
    setImportNotice(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const created = await bookStore.importBookFile(file.name, bytes);
      await onBooksChanged?.();
      setSelectedBookId(created.id);
      setBookPickerOpen(false);
      setImportNotice(`已导入并选中《${created.title}》。`);
      tactile.confirm();
    } catch (err) {
      setImportNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImportingBook(false);
    }
  };

  const handleRunAiDeconstruction = useCallback(async () => {
    if (!selectedBook || isDeconstructing) return;
    if (!deconModel) {
      setDeconError('尚未配置已启用的文字模型。你可以继续使用本地推荐，或点上方「去配置」设置拆书模型。');
      return;
    }
    setIsDeconstructing(true);
    setDeconError(null);
    bumpForgePulse('gold');
    try {
      const ctx = await readBookDeconstructionContext(selectedBook, bookStore);
      const fallback = buildOfflineDeconstruction(ctx);
      const messages = buildDeconstructionPromptMessages(ctx);
      const result = await aiReq.run({
        sessionId: `decon_${selectedBook.id}`,
        purpose: '拆书',
        profiles: [deconModel],
        messages,
      });
      if (!result) return;
      const parsed = parseDeconstructionResponse(result.content, fallback);
      await cacheStore.save(selectedBook.id, parsed);
      setWorldIntel(parsed);
      bumpForgePulse('jade');
      tactile.confirm();
    } catch (err) {
      setDeconError(err instanceof Error ? err.message : '拆书请求失败，已保留本地推荐。');
    } finally {
      setIsDeconstructing(false);
    }
  }, [aiReq, bookStore, bumpForgePulse, cacheStore, deconModel, isDeconstructing, selectedBook]);

  // Trigger opt-in auto-deconstruction only when user explicitly enabled it and no cache exists
  useEffect(() => {
    if (!autoDeconstruct || !autoDeconLoadedRef.current || !selectedBook || !deconModel) return;
    if (isDeconstructing) return;
    if (worldIntel?.source === 'model' || worldIntel?.source === 'cache') return;
    if (autoDeconTriggeredBookRef.current === selectedBook.id) return;
    autoDeconTriggeredBookRef.current = selectedBook.id;
    void handleRunAiDeconstruction();
  }, [autoDeconstruct, deconModel, handleRunAiDeconstruction, isDeconstructing, selectedBook, worldIntel?.source]);

  const handleExportWorldBook = async () => {
    if (!worldIntel || exportingWb) return;
    setExportingWb(true);
    setWbNotice(null);
    try {
      const bookTitle = selectedBook?.title ?? '原创穿书世界';
      const bookId = selectedBook?.id ?? `custom_${Date.now()}`;
      const wb = toTavernWorldBook(worldIntel, bookTitle, bookId);
      await workspace.saveWorldBook(wb);
      await onReloadWorldBooks?.();
      setWbNotice(`已写入「${wb.name}」（${wb.entries.length} 条防剧透世界书），工坊与本局可直接联动。`);
      tactile.confirm();
    } catch (err) {
      setWbNotice(`导出世界书失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExportingWb(false);
    }
  };

  const handleSaveTemplate = async () => {
    const profile = buildCurrentProfile();
    if (!profile.name) {
      setTemplateNotice('请先填写角色名再存为模板。');
      return;
    }
    const saved = await templateStore.saveTemplate(profile, { label: profile.name });
    setTemplates(await templateStore.listTemplates());
    setTemplateNotice(`已将「${saved.label}」保存至本地主角模板库。`);
    tactile.confirm();
  };

  const handleApplyTemplate = (tpl: ProtagonistTemplate) => {
    const p = tpl.profile;
    setRoleKind(p.roleKind);
    setRoleName(p.name);
    setGender(p.gender);
    setAge(p.age);
    setAppearanceNote(p.appearanceNote);
    setInitialRelationship(p.initialRelationship);
    setRace(p.race);
    setOrigin(p.origin);
    setSelectedRealm(p.realm);
    setIdentityNote(p.identity);
    setBackgroundNote(p.background);
    setEntryHook(p.entryHook);
    setDifficulty(p.difficulty);
    setAttributes(p.attributes);
    setPickedTraits(p.pickedTraits);
    setRolledTraits(p.rolledTraits);
    setPickedKeepsakes(p.pickedKeepsakes);
    setRolledKeepsakes(p.rolledKeepsakes);
    setRollTicketsSpent(p.rollTicketsSpent);
    setMisfortuneCompensation(p.misfortuneCompensation);
    setCompass(upgradeLegacyCompassToPercent(p.personalityCompass));
    if (p.companion) setCompanion(p.companion);
    setShowTemplates(false);
    setTemplateNotice(`已载入模板「${tpl.label}」，可在后续步骤继续微调。`);
    tactile.confirm();
  };

  const handleDeleteTemplate = async (id: string) => {
    await templateStore.deleteTemplate(id);
    setTemplates(await templateStore.listTemplates());
    tactile.tap();
  };

  const handleSelectDifficulty = (next: CharacterDifficulty) => {
    if (next === difficulty) return;
    tactile.select();
    // Preserve current difficulty's draft build instead of discarding edits
    const snapshot: DifficultyDraftSnapshot = {
      attributes,
      pickedTraits,
      rolledTraits,
      pickedKeepsakes,
      rolledKeepsakes,
      selectedRealm,
      rollTicketsSpent,
      misfortuneCompensation,
    };
    const nextDrafts = { ...difficultyDrafts, [difficulty]: snapshot };
    setDifficultyDrafts(nextDrafts);
    const restored = nextDrafts[next];
    setDifficulty(next);
    if (restored) {
      setAttributes(restored.attributes);
      setPickedTraits(restored.pickedTraits);
      setRolledTraits(restored.rolledTraits);
      setPickedKeepsakes(restored.pickedKeepsakes);
      setRolledKeepsakes(restored.rolledKeepsakes);
      setSelectedRealm(restored.selectedRealm);
      setRollTicketsSpent(restored.rollTicketsSpent);
      setMisfortuneCompensation(restored.misfortuneCompensation);
    } else {
      setAttributes(defaultAttributesForDifficulty(next));
      setPickedTraits([]);
      setRolledTraits([]);
      setPickedKeepsakes([]);
      setRolledKeepsakes([]);
      setSelectedRealm(null);
      setRollTicketsSpent(0);
      setMisfortuneCompensation(0);
    }
    setActiveReveal(null);
    setTraitNotice(null);
    setKeepsakeNotice(null);
    bumpForgePulse(next === 'unlimited' ? 'gold' : 'jade');
  };

  const handleRollRandomAttributes = () => {
    tactile.cardFlip();
    setIsRollingAttrs(true);
    const currentTotal = totalAllocatedAttributes(attributes);
    const availableMax =
      ledger.remainingPoints === null
        ? 36
        : Math.max(12, Math.min(48, currentTotal + Math.max(0, ledger.remainingPoints)));
    const targetBudget = Math.min(
      availableMax,
      difficulty === 'hard' ? 20 : difficulty === 'breeze' ? 36 : 30,
    );
    setAttributes(rollRandomAttributes(targetBudget));
    bumpForgePulse('gold', { x: 0.5, y: 0.52, burst: true });
    window.setTimeout(() => setIsRollingAttrs(false), 380);
  };

  const handleSingleTraitRoll = () => {
    const offer = rollSingleTrait({
      excludingIds: ownedTraitIds,
      negativeCount: negativeTraitCount,
      ledger,
      catalog: mergedTraitCatalog,
    });
    if (!offer) {
      setTraitNotice('剩余点数不足或特质池已抽空，无法开启单抽盲盒。');
      return;
    }
    setRollTicketsSpent((prev) => prev + offer.chargedTickets);
    setTraitNotice(null);
    rollNonceRef.current += 1;
    bumpForgePulse(
      offer.candidate.tier === 'flaw'
        ? 'cinnabar'
        : offer.candidate.tier === 'rare'
          ? 'amethyst'
          : offer.candidate.tier === 'legendary'
            ? 'gold'
            : 'jade',
      { x: 0.5, y: 0.45, burst: true },
    );
    setActiveReveal({
      kind: 'trait',
      item: offer.candidate,
      chargedTickets: offer.chargedTickets,
      rollNonce: rollNonceRef.current,
    });
  };

  const handleSingleKeepsakeRoll = () => {
    const offer = rollSingleKeepsake({
      excludingIds: ownedKeepsakeIds,
      pool: mergedKeepsakeCatalog,
      ledger,
    });
    if (!offer) {
      setKeepsakeNotice('剩余点数不足或奇物池已抽空，无法开启单抽盲盒。');
      return;
    }
    setRollTicketsSpent((prev) => prev + offer.chargedTickets);
    setKeepsakeNotice(null);
    rollNonceRef.current += 1;
    bumpForgePulse(offer.candidate.tier === 'relic' ? 'gold' : 'jade');
    setActiveReveal({
      kind: 'keepsake',
      item: offer.candidate,
      chargedTickets: offer.chargedTickets,
      rollNonce: rollNonceRef.current,
    });
  };

  const handleAcceptReveal = () => {
    if (!activeReveal) return;
    if (activeReveal.kind === 'trait') {
      const settled = acceptRolledTrait({
        trait: activeReveal.item,
        difficulty,
        negativeCount: negativeTraitCount,
        chargedTickets: activeReveal.chargedTickets,
      });
      if (!settled.accepted) {
        setTraitNotice(`负向短板已达上限（${MAX_NEGATIVE_TRAITS} 个），无法再收下。`);
        setActiveReveal(null);
        return;
      }
      setRolledTraits((prev) => [...prev, activeReveal.item]);
      if (settled.ticketRefund > 0) {
        setRollTicketsSpent((prev) => Math.max(0, prev - settled.ticketRefund));
      }
      if (settled.misfortuneBonus > 0) {
        setMisfortuneCompensation((prev) => prev + settled.misfortuneBonus);
        setTraitNotice(
          `抽中短板「${activeReveal.item.name}」：已退回 ${settled.ticketRefund} 点门票，并获得 +${settled.misfortuneBonus} 点厄运补偿！`,
        );
      }
    } else {
      setRolledKeepsakes((prev) => [...prev, activeReveal.item]);
    }
    setActiveReveal(null);
  };

  const handleLaunch = async () => {
    if (launching || !roleName.trim()) return;
    if (ledger.remainingPoints !== null && ledger.remainingPoints < 0) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      const profile = buildCurrentProfile();
      const handoff = selectedBook ? await resolveSelectedChapterHandoff(selectedBook) : null;
      const shouldStreamAi =
        aiOpeningEnabled && Boolean(openingModel) && customOpening.trim().length === 0;
      await onLaunchSession({
        book: selectedBook,
        handoff,
        profile,
        customOpening,
        worldSummary: worldIntel?.worldSummary,
        streamAiOpening: shouldStreamAi
          ? {
              enabled: true,
              presetStyleReference: hasCustomGlobalPreset ? presetStyleReference : undefined,
              presetName: hasCustomGlobalPreset ? activePreset?.name : undefined,
            }
          : { enabled: false },
      });
      tactile.confirm();
      onClose();
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : '开启故事失败，请检查本机存储后重试。');
    } finally {
      setLaunching(false);
    }
  };

  const canAdvanceFromStep1 = roleName.trim().length > 0 && !importingBook;
  const isOverBudget = ledger.remainingPoints !== null && ledger.remainingPoints < 0;
  const canSubmit = canAdvanceFromStep1 && !isOverBudget && !launching;
  const rollCharge = difficulty === 'unlimited' ? 0 : BUILD_ROLL_COST;
  const canRoll = ledger.remainingPoints === null || ledger.remainingPoints >= rollCharge;
  const rollChargeLabel = difficulty === 'unlimited' ? '免费' : `-${rollCharge}点`;

  const visibleBooks = useMemo(() => {
    const q = bookSearch.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q),
    );
  }, [books, bookSearch]);

  const currentStepMeta = STEP_META[step];
  const avgBiasX = useMemo(() => {
    let sum = 0;
    let count = 0;
    for (const axis of PERSONALITY_AXES) {
      const s = compass.axes[axis.key];
      if (s?.enabled) {
        sum += compassAxisBiasRatio(s.value, compass.scale);
        count += 1;
      }
    }
    return count > 0 ? Math.max(-1, Math.min(1, sum / count)) : 0;
  }, [compass]);

  const topCompassPills = useMemo(() => {
    return PERSONALITY_AXES.map((axis) => {
      const setting = compass.axes[axis.key];
      if (!setting?.enabled) return null;
      const score = normalizeCompassToSliderScore(setting.value, compass.scale);
      if (Math.abs(score) < 10) return null;
      return {
        key: axis.key,
        label: score < 0 ? axis.leftLabel : axis.rightLabel,
        score,
        tone: score < 0 ? 'jade' : 'cinnabar',
      };
    })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
      .slice(0, 3);
  }, [compass]);

  const inkParamsRef = useRef<InkFieldParams>({
    roleKind,
    step,
    isDeconstructing,
    biasX: avgBiasX,
    rippleKey: rippleStateRef.current.key,
    rippleX: rippleStateRef.current.x,
    rippleY: rippleStateRef.current.y,
    rippleAccent: forgePulseAccent,
    burstKey: rippleStateRef.current.burstKey,
    cursorX: rippleStateRef.current.cursorX,
    cursorY: rippleStateRef.current.cursorY,
    cursorActive: rippleStateRef.current.cursorActive,
    cursorPulseKey: rippleStateRef.current.cursorPulseKey,
  });
  inkParamsRef.current = {
    roleKind,
    step,
    isDeconstructing,
    biasX: avgBiasX,
    rippleKey: rippleStateRef.current.key,
    rippleX: rippleStateRef.current.x,
    rippleY: rippleStateRef.current.y,
    rippleAccent: forgePulseAccent,
    burstKey: rippleStateRef.current.burstKey,
    cursorX: rippleStateRef.current.cursorX,
    cursorY: rippleStateRef.current.cursorY,
    cursorActive: rippleStateRef.current.cursorActive,
    cursorPulseKey: rippleStateRef.current.cursorPulseKey,
  };
  const inkBackdropFactory = useMemo(() => createInkFieldBackdropScene(inkParamsRef), []);

  const ledgerPillBlock = (
    <>
      <button
        type="button"
        className="wiz-ledger-pill"
        data-testid="wizard-ledger-pill"
        onClick={() => {
          tactile.tap();
          setShowLedgerReceipt((v) => !v);
        }}
      >
        <div className="wiz-ledger-left">
          <span className="wiz-ledger-diff">{DIFFICULTY_META[difficulty].title}</span>
          <span
            className={`wiz-ledger-rem ${isOverBudget ? 'is-over' : ''}`}
            data-testid="wizard-ledger-remaining"
          >
            {ledger.remainingPoints === null ? (
              '∞ 无限点数'
            ) : (
              <>
                剩余 <AnimatedNumber value={ledger.remainingPoints} /> 点
              </>
            )}
          </span>
        </div>
        <span className="wiz-ledger-detail-link">
          {showLedgerReceipt ? '收起明细' : '账本明细'}
        </span>
      </button>

      {showLedgerReceipt && (
        <div className="wiz-ledger-receipt" data-testid="wizard-ledger-receipt">
          <div className="wiz-receipt-row">
            <span>初始难度预算（{DIFFICULTY_META[difficulty].title}）</span>
            <strong>{ledger.baseBudget === null ? '∞ 无限' : `${ledger.baseBudget} 点`}</strong>
          </div>
          <div className="wiz-receipt-row">
            <span>六维属性消耗</span>
            <strong>-{ledger.attributeSpent} 点</strong>
          </div>
          <div className="wiz-receipt-row">
            <span>自选特质消耗</span>
            <strong>-{ledger.pickedTraitSpent} 点</strong>
          </div>
          <div className="wiz-receipt-row">
            <span>自选随身物消耗</span>
            <strong>-{ledger.pickedKeepsakeSpent} 点</strong>
          </div>
          {ledger.realmSpent > 0 && (
            <div className="wiz-receipt-row">
              <span>初始境界 / 位阶消耗</span>
              <strong>-{ledger.realmSpent} 点</strong>
            </div>
          )}
          <div className="wiz-receipt-row">
            <span>单抽盲盒门票（不退券）</span>
            <strong>-{ledger.rollTicketsSpent} 点</strong>
          </div>
          {ledger.negativeBonus > 0 && (
            <div className="wiz-receipt-row">
              <span>负向短板返点</span>
              <strong>+{ledger.negativeBonus} 点</strong>
            </div>
          )}
          {ledger.misfortuneCompensation > 0 && (
            <div className="wiz-receipt-row">
              <span>盲盒短板厄运补偿</span>
              <strong>+{ledger.misfortuneCompensation} 点</strong>
            </div>
          )}
          <div className="wiz-receipt-row is-total">
            <span>当前结余</span>
            <strong>
              {ledger.remainingPoints === null ? '∞ 无限' : `${ledger.remainingPoints} 点`}
            </strong>
          </div>
        </div>
      )}
    </>
  );

  const activeEntryTitle = useMemo(() => {
    if (!selectedBook) return '原创序幕';
    if (entryMode === 'progress') {
      return selectedBook.progress.chapterTitle || `第 ${(selectedBook.progress.chapterIndex || 0) + 1} 章`;
    }
    if (entryMode === 'custom') {
      return chapters[customChapterIndex]?.title || `第 ${customChapterIndex + 1} 章`;
    }
    return chapters[0]?.title || '第 1 章（开篇）';
  }, [chapters, customChapterIndex, entryMode, selectedBook]);

  return (
    <div
      className="wiz-shell"
      data-testid="story-launch-wizard"
      data-wizard-step={step + 1}
      onPointerMove={handleShellPointerMove}
      onPointerLeave={handleShellPointerLeave}
    >
      {/* Full-bleed Ambient Reactive WebGL Ink-Wash & Gold-Leaf Backdrop (0% GPU idle sleep) */}
      <div className="wiz-backdrop" aria-hidden="true" data-testid="wizard-ink-backdrop">
        <SanctuaryViewport
          sceneId="wizard-ink-backdrop"
          createScene={inkBackdropFactory}
          className="wiz-backdrop-canvas"
          ariaLabel=""
          testId="wizard-ink-viewport"
          invalidateKey={forgePulseKey}
          fallback={<div className={`wiz-backdrop-fallback is-${roleKind}`} aria-hidden="true" />}
        />
      </div>

      <input
        ref={importInputRef}
        type="file"
        accept=".txt,.epub"
        hidden
        onChange={handleImportBookFile}
      />

      {/* Editorial Glass Topbar + 4-Step Connected Bookmark Bar */}
      <header className="wiz-topbar">
        <div className="wiz-topbar-inner">
          <div className="wiz-top-row">
            <button
              type="button"
              className="wiz-back-btn"
              data-testid="wizard-btn-close"
              disabled={launching}
              onClick={() => {
                tactile.tap();
                aiReq.cancel();
                onClose();
              }}
            >
              <Icon name="prev" size={14} />
              <span>书案</span>
            </button>

            <div className="wiz-heading">
              <h1>{currentStepMeta.title}</h1>
              <small>
                {selectedBook ? `《${selectedBook.title}》 · ` : '纯原创 · '}第 {step + 1} / 4 步
              </small>
            </div>

            <span
              className={`wiz-intel-pill ${isDeconstructing ? 'is-loading' : ''}`}
              data-testid="wizard-intel-pill"
            >
              {isDeconstructing
                ? '拆书中…'
                : worldIntel?.source === 'model' || worldIntel?.source === 'cache'
                  ? '模型情报'
                  : '本地情报'}
            </span>
          </div>

          <div className="wiz-stepper" role="tablist" aria-label="穿书建卡步骤" data-testid="wizard-stepper">
            {STEP_META.map((item) => {
              const isCurrent = item.step === step;
              const isDone = item.step < step;
              const unlocked = item.step === 0 || canAdvanceFromStep1;
              return (
                <button
                  key={item.step}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  disabled={!unlocked || launching}
                  className={`wiz-step-btn ${isCurrent ? 'is-active' : isDone ? 'is-done' : ''}`}
                  data-testid={`wizard-step-${item.step + 1}`}
                  onClick={() => {
                    tactile.select();
                    goToStep(item.step);
                  }}
                >
                  <span className="wiz-step-num">{isDone ? '✓' : item.step + 1}</span>
                  <span>{item.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Scroll Body */}
      <div className="wiz-body" ref={bodyRef}>
        <div className="wiz-body-inner">
          <div className="wiz-atelier-grid">
            {/* Persistent Living 3D-Tilt Protagonist Folio Card (sticky left on desktop >= 960px, Step 1 crest on mobile) */}
            <aside className={`wiz-atelier-aside ${step === 0 ? 'is-step0' : ''}`}>
              <div
                ref={liveCardRef}
                className={`wiz-live-card is-${roleKind}`}
                onPointerMove={handleLiveCardMove}
                onPointerLeave={handleLiveCardLeave}
                data-testid="wizard-live-nameplate"
              >
                <div className="wiz-live-card-foil" aria-hidden="true" />
                <div className="wiz-live-card-frame" aria-hidden="true" />
                <div className="wiz-live-card-top">
                  <span className="wiz-live-card-tag">
                    {roleKind === 'canon' ? '原著入局' : '原创穿书'}
                  </span>
                  <span className="wiz-live-card-book">
                    {selectedBook ? `《${selectedBook.title}》` : '自由世界'}
                  </span>
                </div>
                <div className="wiz-live-card-main">
                  <span
                    key={`seal-${stampPulse}-${roleKind}`}
                    className={`wiz-live-seal is-${roleKind}`}
                    aria-hidden="true"
                  >
                    {roleName.trim().slice(0, 1) || (roleKind === 'canon' ? '原' : '穿')}
                  </span>
                  <div className="wiz-live-card-copy">
                    <strong>{roleName.trim() || '待定主角之名'}</strong>
                    <small>
                      {[
                        gender,
                        age ? splitChipLabel(age).short : '',
                        appearanceNote.trim(),
                      ]
                        .filter(Boolean)
                        .join(' · ') || '轻填信息，命帖实时落印'}
                    </small>
                  </div>
                </div>

                <div className="wiz-aside-desktop-details">
                  <div className="wiz-aside-radar">
                    <AttributeRadarSvg
                      attributes={attributes}
                      isRolling={isRollingAttrs}
                      size={136}
                      testId=""
                    />
                  </div>

                  <div className="wiz-aside-budget-row">
                    <span>{DIFFICULTY_META[difficulty].title}档 · 结余</span>
                    <strong>
                      {ledger.remainingPoints === null ? (
                        '∞'
                      ) : (
                        <>
                          <AnimatedNumber value={ledger.remainingPoints} /> 点
                        </>
                      )}
                    </strong>
                  </div>

                  {topCompassPills.length > 0 && (
                    <div className="wiz-aside-pills">
                      {topCompassPills.map((pill) => (
                        <span key={pill.key} className={`wiz-aside-pill is-${pill.tone}`}>
                          {pill.label} {pill.score > 0 ? `+${pill.score}` : pill.score}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="wiz-aside-meta-list">
                    {selectedRealm && (
                      <div className="wiz-aside-meta-item">
                        <span>位阶</span>
                        <strong>{selectedRealm.name}</strong>
                      </div>
                    )}
                    <div className="wiz-aside-meta-item">
                      <span>特质</span>
                      <strong>{pickedTraits.length + rolledTraits.length} 项</strong>
                    </div>
                    <div className="wiz-aside-meta-item">
                      <span>奇物</span>
                      <strong>{pickedKeepsakes.length + rolledKeepsakes.length} 件</strong>
                    </div>
                    {companion.enabled && companion.name.trim() && (
                      <div className="wiz-aside-meta-item">
                        <span>同行</span>
                        <strong>{companion.name.trim()}</strong>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </aside>

            <div className="wiz-atelier-main">
          {/* ================= STEP 1: HERO BOOK STAGE + AI INTEL + IDENTITY ================= */}
          {step === 0 && (
            <div key="step-0" className={`wiz-stack wiz-step-pane is-${stepDir}`} data-testid="wizard-pane-step1">
              {/* Featured Hardcover Folio Hero Stage */}
              <section className="wiz-hero-stage" data-testid="wizard-book-hero">
                <div className="wiz-hero-main">
                  <div className="wiz-hero-cover">
                    {selectedBook ? (
                      <BookCoverArtwork
                        title={selectedBook.title}
                        author={selectedBook.author}
                        format={selectedBook.format}
                        coverUrl={coverUrlMap[selectedBook.id]}
                        size="sm"
                        isReading={selectedBook.progress.fraction > 0}
                        disableTestId
                      />
                    ) : (
                      <YueSealBadge tone="gilt" size={52} selected>
                        <Icon name="spark" size={22} />
                      </YueSealBadge>
                    )}
                  </div>
                  <div className="wiz-hero-copy">
                    <span className="wiz-hero-kicker">
                      {WORLD_GENRE_LABELS[worldIntel?.worldGenre ?? 'general']} ·{' '}
                      {selectedBook ? '原著穿书' : '原创世界'}
                    </span>
                    <h2 className="wiz-hero-title">
                      {selectedBook ? `《${selectedBook.title}》` : '纯原创穿书世界'}
                    </h2>
                    <p className="wiz-hero-sub">
                      {selectedBook
                        ? `入书起点：${activeEntryTitle}`
                        : '无需先导入小说，直接带六维角色卡开启自由剧场'}
                    </p>
                  </div>
                </div>

                {/* Chapter Entry-Point Switcher (Ch.1 default / Reading Progress / Custom Chapter) */}
                {selectedBook && (
                  <div className="wiz-entry-panel" data-testid="wizard-chapter-entry">
                    <div className="wiz-entry-head">
                      <span>入书起点章节</span>
                      <small>默认从第 1 章开篇入书，不改动原书阅读进度</small>
                    </div>
                    <div className="wiz-entry-seg">
                      <button
                        type="button"
                        className={`wiz-chip ${entryMode === 'start' ? 'is-active' : ''}`}
                        data-testid="wizard-entry-start"
                        onClick={() => {
                          tactile.select();
                          setEntryMode('start');
                        }}
                      >
                        从第 1 章开篇
                      </button>
                      {(selectedBook.progress.chapterIndex > 0 || selectedBook.progress.fraction > 0) && (
                        <button
                          type="button"
                          className={`wiz-chip ${entryMode === 'progress' ? 'is-active' : ''}`}
                          data-testid="wizard-entry-progress"
                          onClick={() => {
                            tactile.select();
                            setEntryMode('progress');
                          }}
                        >
                          当前进度：{selectedBook.progress.chapterTitle || `第${selectedBook.progress.chapterIndex + 1}章`}
                        </button>
                      )}
                      {chapters.length > 1 && (
                        <button
                          type="button"
                          className={`wiz-chip ${entryMode === 'custom' ? 'is-active' : ''}`}
                          data-testid="wizard-entry-custom"
                          onClick={() => {
                            tactile.select();
                            setEntryMode('custom');
                          }}
                        >
                          自选章节（共 {chapters.length} 章）
                        </button>
                      )}
                    </div>
                    {entryMode === 'custom' && chapters.length > 0 && (
                      <select
                        className="wiz-select"
                        aria-label="选择切入章节"
                        data-testid="wizard-entry-chapter-select"
                        value={customChapterIndex}
                        onChange={(e) => setCustomChapterIndex(Number(e.target.value))}
                      >
                        {chapters.map((ch) => (
                          <option key={ch.index} value={ch.index}>
                            第 {ch.index + 1} 章 · {ch.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div className="wiz-hero-bar">
                  <button
                    type="button"
                    className="wiz-soft-btn"
                    data-testid="wizard-btn-toggle-books"
                    onClick={() => {
                      tactile.tap();
                      setBookPickerOpen((v) => !v);
                    }}
                  >
                    {bookPickerOpen ? '收起书目列表' : `切换书目（${books.length}）`}
                  </button>
                  <button
                    type="button"
                    className="wiz-soft-btn"
                    disabled={importingBook}
                    data-testid="wizard-btn-import-book"
                    onClick={() => importInputRef.current?.click()}
                  >
                    {importingBook ? '导入中…' : '+ 导入新书'}
                  </button>
                  {selectedBook && onQuickStartBook && (
                    <button
                      type="button"
                      className="wiz-soft-btn is-accent"
                      data-testid="wizard-btn-quick-start-book"
                      onClick={() => {
                        tactile.page();
                        onClose();
                        onQuickStartBook(selectedBook);
                      }}
                    >
                      跳过建卡直入
                    </button>
                  )}
                </div>

                {importNotice && <div className="wiz-note-banner">{importNotice}</div>}

                {bookPickerOpen && (
                  <div className="wiz-stack">
                    {books.length > 4 && (
                      <input
                        type="search"
                        className="wiz-input"
                        placeholder="搜索本地书架…"
                        value={bookSearch}
                        onChange={(e) => setBookSearch(e.target.value)}
                      />
                    )}
                    <div className="wiz-book-list">
                      {visibleBooks.map((book) => {
                        const selected = selectedBookId === book.id;
                        const pct = Math.round((book.progress.fraction || 0) * 100);
                        return (
                          <button
                            key={book.id}
                            type="button"
                            className={`wiz-book-row ${selected ? 'is-selected' : ''}`}
                            data-testid="wizard-book-item"
                            data-book-id={book.id}
                            aria-pressed={selected}
                            onClick={() => {
                              tactile.select();
                              setSelectedBookId(book.id);
                              setBookPickerOpen(false);
                            }}
                          >
                            <BookCoverArtwork
                              title={book.title}
                              author={book.author}
                              format={book.format}
                              coverUrl={coverUrlMap[book.id]}
                              size="sm"
                              isReading={pct > 0}
                              disableTestId
                            />
                            <div className="wiz-book-copy">
                              <strong>{book.title}</strong>
                              <small>
                                {book.progress.chapterTitle || '第一章'}
                                {pct > 0 ? ` · 已读 ${pct}%` : ''}
                              </small>
                            </div>
                            <span className="wiz-tier-pill tier-fine">{selected ? '已选' : '选择'}</span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className={`wiz-book-row ${selectedBookId === null ? 'is-selected' : ''}`}
                        data-testid="wizard-book-original"
                        aria-pressed={selectedBookId === null}
                        onClick={() => {
                          tactile.select();
                          setSelectedBookId(null);
                          setBookPickerOpen(false);
                        }}
                      >
                        <YueSealBadge tone="gilt" size={38} selected={selectedBookId === null}>
                          <Icon name="spark" size={17} />
                        </YueSealBadge>
                        <div className="wiz-book-copy">
                          <strong>纯原创穿书世界（不绑定原著）</strong>
                          <small>不依赖本地原著，直接带六维角色卡开启自由剧场</small>
                        </div>
                        <span className="wiz-tier-pill tier-common">
                          {selectedBookId === null ? '已选' : '选择'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Airy Editorial World Intel Folio (zero nested box-in-box clutter) */}
              <section className="wiz-card wiz-intel-folio ub-yue-paper" data-testid="wizard-world-intel-card">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-gilt" aria-hidden="true" />
                    世界卷宗 · {WORLD_GENRE_LABELS[worldIntel?.worldGenre ?? 'general']}
                  </h2>
                  {selectedBook && (
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary wiz-intel-cta"
                      disabled={isDeconstructing}
                      data-testid="wizard-btn-deconstruct"
                      onClick={() => void handleRunAiDeconstruction()}
                    >
                      {isDeconstructing ? '拆书中…' : '模型拆书'}
                    </button>
                  )}
                </div>

                {worldIntel && (
                  <>
                    <p className="wiz-intel-summary" data-testid="wizard-intel-summary">
                      {worldIntel.worldSummary}
                    </p>
                    <p className="wiz-intel-line">
                      <strong>体系：</strong>
                      {worldIntel.powerSystem}
                    </p>
                    {worldIntel.exclusiveTraits.length > 0 && (
                      <div className="wiz-intel-unlock-row">
                        <small>
                          已解锁 {worldIntel.exclusiveTraits.length} 特质 · {worldIntel.keepsakes.length} 奇物
                        </small>
                        {worldIntel.worldBookDrafts.length > 0 && (
                          <button
                            type="button"
                            className="wiz-soft-btn is-accent"
                            disabled={exportingWb}
                            data-testid="wizard-btn-export-worldbook"
                            onClick={() => void handleExportWorldBook()}
                          >
                            {exportingWb
                              ? '写入中…'
                              : `存为世界书（${worldIntel.worldBookDrafts.length}）`}
                          </button>
                        )}
                      </div>
                    )}
                    {wbNotice && (
                      <div className="wiz-note-banner" data-testid="wizard-worldbook-notice">
                        {wbNotice}
                      </div>
                    )}
                  </>
                )}

                {deconError && (
                  <div className="wiz-error-banner" role="alert" data-testid="wizard-decon-error">
                    <span>{deconError}</span>
                    {deconModel && (
                      <div>
                        <button
                          type="button"
                          className="wiz-soft-btn"
                          onClick={() => void handleRunAiDeconstruction()}
                        >
                          重试拆书
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="wiz-hairline-footer">
                  <div className="wiz-model-line" data-testid="wizard-decon-model-strip">
                    <span>
                      拆书模型：
                      <strong>
                        {deconModel
                          ? `${deconModel.label}${deconModel.label !== deconModel.model ? ` (${deconModel.model})` : ''} · ${reasoningEffortLabel(deconModel.reasoningEffort)}`
                          : '未配置文字模型（本地推荐）'}
                      </strong>
                    </span>
                    {onOpenModelConfig && (
                      <button
                        type="button"
                        className="wiz-model-link"
                        data-testid="wizard-btn-open-model-config"
                        onClick={() => {
                          tactile.tap();
                          onOpenModelConfig();
                        }}
                      >
                        调整 →
                      </button>
                    )}
                  </div>
                  {selectedBook && (
                    <label className="wiz-auto-row" data-testid="wizard-toggle-auto-decon">
                      <span>
                        <strong>选书自动联网拆书</strong>
                        <small>默认关闭，无缓存时触发</small>
                      </span>
                      <input
                        type="checkbox"
                        checked={autoDeconstruct}
                        onChange={(e) => handleToggleAutoDeconstruct(e.target.checked)}
                      />
                    </label>
                  )}
                </div>
              </section>

              {/* Character Identity Card */}
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-seal" aria-hidden="true" />
                    主角铸印
                  </h2>
                  <div className="wiz-book-actions">
                    <button
                      type="button"
                      className="wiz-soft-btn"
                      data-testid="wizard-btn-toggle-templates"
                      onClick={() => {
                        tactile.tap();
                        setShowTemplates((v) => !v);
                      }}
                    >
                      载入模板{templates.length > 0 ? `（${templates.length}）` : ''}
                    </button>
                    <button
                      type="button"
                      className="wiz-soft-btn"
                      data-testid="wizard-btn-save-template"
                      onClick={() => void handleSaveTemplate()}
                    >
                      存为模板
                    </button>
                  </div>
                </div>

                {templateNotice && (
                  <div className="wiz-note-banner" data-testid="wizard-template-notice">
                    {templateNotice}
                  </div>
                )}

                {showTemplates && (
                  <div className="wiz-template-box" data-testid="wizard-template-drawer">
                    {templates.length === 0 ? (
                      <p className="wiz-muted">
                        暂无已存主角模板。填好角色信息后点「存为模板」，下次开新书可一键复用。
                      </p>
                    ) : (
                      templates.map((tpl) => (
                        <div key={tpl.id} className="wiz-template-item" data-testid="wizard-template-item">
                          <div className="wiz-template-copy">
                            <strong>{tpl.label}</strong>
                            <small>
                              {DIFFICULTY_META[tpl.profile.difficulty].title} ·{' '}
                              {tpl.profile.race || '未定种族'} ·{' '}
                              {tpl.profile.pickedTraits.length + tpl.profile.rolledTraits.length} 特质
                            </small>
                          </div>
                          <button
                            type="button"
                            className="ub-btn ub-btn-primary"
                            data-testid="wizard-btn-apply-template"
                            onClick={() => handleApplyTemplate(tpl)}
                          >
                            载入
                          </button>
                          <button
                            type="button"
                            className="wiz-soft-btn"
                            aria-label={`删除模板 ${tpl.label}`}
                            onClick={() => void handleDeleteTemplate(tpl.id)}
                          >
                            删除
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}

                <div className="wiz-role-grid">
                    <button
                      type="button"
                      className={`wiz-role-opt ${roleKind === 'canon' ? 'is-selected' : ''}`}
                      data-testid="wizard-role-canon"
                      onClick={() => {
                        tactile.select();
                        setRoleKind('canon');
                        setStampPulse((n) => n + 1);
                        bumpForgePulse('jade', { x: 0.3, y: 0.42, burst: true });
                      }}
                    >
                      <strong>原著角色</strong>
                      <small>以原书已有角色视角展开</small>
                    </button>
                    <button
                      type="button"
                      className={`wiz-role-opt is-original ${roleKind === 'original' ? 'is-selected' : ''}`}
                      data-testid="wizard-role-original"
                      onClick={() => {
                        tactile.select();
                        setRoleKind('original');
                        setStampPulse((n) => n + 1);
                        bumpForgePulse('cinnabar', { x: 0.7, y: 0.42, burst: true });
                      }}
                    >
                      <strong>原创穿书者</strong>
                      <small>以全新身份闯入故事因果</small>
                    </button>
                </div>

                {roleKind === 'canon' && worldIntel && worldIntel.canonRoles.length > 0 && (
                  <div className="wiz-field">
                    <span className="wiz-field-label">拆书推荐原著角色</span>
                    <div className="wiz-chips">
                      {worldIntel.canonRoles.map((canonName) => (
                        <button
                          key={canonName}
                          type="button"
                          className={`wiz-chip ${roleName.trim() === canonName ? 'is-active' : ''}`}
                          onClick={() => {
                            tactile.select();
                            setRoleName(canonName);
                            setStampPulse((n) => n + 1);
                            bumpForgePulse('jade', { x: 0.5, y: 0.5 });
                          }}
                        >
                          {canonName}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="wiz-field">
                  <label className="wiz-field-label" htmlFor="wiz-role-name">
                    角色名（必填）
                  </label>
                  <div className="wiz-ink-wrap">
                    <input
                      id="wiz-role-name"
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-rolename"
                      placeholder="落笔定名，如：沈惊蛰、林夜、杨间…"
                      value={roleName}
                      onChange={(e) => {
                        setRoleName(e.target.value);
                        bumpForgePulse(roleKind === 'original' ? 'cinnabar' : 'jade', { x: 0.5, y: 0.45 });
                      }}
                    />
                  </div>
                </div>

                <div className="wiz-field">
                  <span className="wiz-field-label">性别（选填）</span>
                  <div className="wiz-chips">
                    {GENDER_PRESETS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        className={`wiz-chip ${gender === opt ? 'is-active' : ''}`}
                        onClick={() => {
                          tactile.select();
                          setGender(gender === opt ? '' : opt);
                          setCustomGenderOpen(false);
                          bumpForgePulse(roleKind === 'original' ? 'cinnabar' : 'jade');
                        }}
                      >
                        {opt}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`wiz-chip is-dashed ${customGenderOpen || (gender && !GENDER_PRESETS.includes(gender)) ? 'is-active' : ''}`}
                      onClick={() => {
                        tactile.tap();
                        setCustomGenderOpen((v) => !v);
                      }}
                    >
                      + 自定义
                    </button>
                  </div>
                  {(customGenderOpen || (gender && !GENDER_PRESETS.includes(gender))) && (
                    <div className="wiz-ink-wrap wiz-inline-reveal">
                      <input
                        type="text"
                        className="wiz-input wiz-ink-input"
                        placeholder="输入自定义性别…"
                        value={gender}
                        onChange={(e) => setGender(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                <div className="wiz-field">
                  <span className="wiz-field-label">年龄段（选填）</span>
                  {(() => {
                    const rawAges = worldIntel?.ageSuggestions.length
                      ? worldIntel.ageSuggestions
                      : ['少年', '青年', '壮年', '神秘莫测'];
                    const parsedAges = rawAges.map((raw) => ({ raw, ...splitChipLabel(raw) }));
                    const selectedAgeMeta = parsedAges.find((a) => a.raw === age || a.short === age);
                    const isCustomAge = Boolean(age && !selectedAgeMeta);
                    return (
                      <>
                        <div className="wiz-chips">
                          {parsedAges.map((item) => {
                            const active = age === item.raw || age === item.short;
                            return (
                              <button
                                key={item.raw}
                                type="button"
                                className={`wiz-chip ${active ? 'is-active' : ''}`}
                                onClick={() => {
                                  tactile.select();
                                  setAge(active ? '' : item.short);
                                  setCustomAgeOpen(false);
                                  bumpForgePulse('gold');
                                }}
                              >
                                {item.short}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className={`wiz-chip is-dashed ${customAgeOpen || isCustomAge ? 'is-active' : ''}`}
                            onClick={() => {
                              tactile.tap();
                              setCustomAgeOpen((v) => !v);
                            }}
                          >
                            + 自定义
                          </button>
                        </div>
                        {selectedAgeMeta?.detail && (
                          <small className="wiz-chip-flavor">{selectedAgeMeta.detail}</small>
                        )}
                        {(customAgeOpen || isCustomAge) && (
                          <div className="wiz-ink-wrap wiz-inline-reveal">
                            <input
                              type="text"
                              className="wiz-input wiz-ink-input"
                              placeholder="如：18岁、二十出头、不详…"
                              value={age}
                              onChange={(e) => setAge(e.target.value)}
                            />
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div className="wiz-field">
                  <label className="wiz-field-label" htmlFor="wiz-appearance">
                    外貌初印象（选填）
                  </label>
                  <div className="wiz-ink-wrap">
                    <input
                      id="wiz-appearance"
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-appearance"
                      placeholder="如：黑发冷眼、玄色劲装、腰悬断纹旧玉…"
                      value={appearanceNote}
                      onChange={(e) => setAppearanceNote(e.target.value)}
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* ================= STEP 2: MAGNETIC TENSION RAILS COMPASS ================= */}
          {step === 1 && (
            <div key="step-1" className={`wiz-stack wiz-step-pane is-${stepDir}`} data-testid="wizard-pane-step2">
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar" aria-hidden="true" />
                    双极性情天平
                  </h2>
                  <span className="wiz-tier-pill tier-fine">
                    已拨 {adjustedAxes.size} / {PERSONALITY_AXES.length} 轴
                  </span>
                </div>

                {compassSummaryLines.length > 0 ? (
                  <div className="wiz-compass-preview">
                    <strong className="wiz-compass-preview-title">当前人设画像：</strong>
                    {compassSummaryLines.map((line, i) => (
                      <span key={`${line}_${i}`} className="wiz-compass-item">
                        {i > 0 ? '· ' : ''}
                        {line}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="wiz-muted">
                    按住拖动或轻点磁吸拨轨，拉出有反差感的戏感人设；背景水墨会随性情偏移。
                  </p>
                )}

                <div className="wiz-tension-list">
                  {PERSONALITY_AXES.map((axis) => {
                    const setting = compass.axes[axis.key];
                    return (
                      <ContinuousTensionSlider
                        key={axis.key}
                        axisKey={axis.key}
                        leftLabel={axis.leftLabel}
                        rightLabel={axis.rightLabel}
                        enabled={setting.enabled}
                        value={setting.value}
                        onToggle={() => {
                          setCompass((prev) => ({
                            ...prev,
                            scale: 'percent',
                            axes: {
                              ...prev.axes,
                              [axis.key]: { ...setting, enabled: !setting.enabled },
                            },
                          }));
                          setAdjustedAxes((prev) => new Set(prev).add(axis.key));
                        }}
                        onChange={(val, ratioX) => {
                          setCompass((prev) => ({
                            ...prev,
                            scale: 'percent',
                            axes: {
                              ...prev.axes,
                              [axis.key]: { enabled: true, value: val },
                            },
                          }));
                          setAdjustedAxes((prev) => new Set(prev).add(axis.key));
                          bumpForgePulse(Math.abs(val) < 5 ? 'gold' : val < 0 ? 'jade' : 'cinnabar', {
                            x: ratioX ?? (val + 100) / 200,
                            y: 0.55,
                          });
                        }}
                      />
                    );
                  })}
                </div>

                <div className="wiz-field">
                  <span className="wiz-field-label">偏心与雷区补充（选填）</span>
                  <div className="wiz-chips">
                    {BIAS_QUICK_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={`wiz-chip ${compass.biasTargetNote.includes(tag) ? 'is-active' : ''}`}
                        onClick={() => {
                          tactile.select();
                          setCompass((prev) => {
                            if (prev.biasTargetNote.includes(tag)) return prev;
                            const clean = prev.biasTargetNote.trim();
                            return {
                              ...prev,
                              biasTargetNote: clean ? `${clean}；${tag}` : tag,
                            };
                          });
                          bumpForgePulse('cinnabar');
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  <div className="wiz-ink-wrap">
                    <input
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-bias"
                      placeholder="写下你的双标偏好或绝对不能碰的雷区…"
                      value={compass.biasTargetNote}
                      onChange={(e) =>
                        setCompass((prev) => ({ ...prev, biasTargetNote: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="wiz-field">
                  <label className="wiz-field-label" htmlFor="wiz-catchphrase">
                    灵魂口癖 / 一句话概括（选填）
                  </label>
                  <div className="wiz-ink-wrap">
                    <input
                      id="wiz-catchphrase"
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-catchphrase"
                      placeholder="如：遇事不决先算账、表面笑嘻嘻心里记小本本…"
                      value={compass.signatureCatchphrase}
                      onChange={(e) =>
                        setCompass((prev) => ({ ...prev, signatureCatchphrase: e.target.value }))
                      }
                    />
                  </div>
                </div>
              </section>

              {/* Restored YueJing StorySetupStageAndGoalCard (NO 4 anti-OOC questions!) */}
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-gilt" aria-hidden="true" />
                    背景与入局目标（选填）
                  </h2>
                </div>
                <p className="wiz-muted">
                  可写开局身处何地、身边人际或近期心愿；留空则顺着所选原著起点自然入场。
                </p>
                <div className="wiz-chips-scroll">
                  {ENTRY_HOOK_INSPIRATIONS.map((idea) => {
                    const included = entryHook.includes(idea);
                    return (
                      <button
                        key={idea}
                        type="button"
                        className={`wiz-chip ${included ? 'is-active' : ''}`}
                        onClick={() => {
                          tactile.select();
                          if (included) return;
                          const trimmed = entryHook.trim();
                          setEntryHook(trimmed ? `${trimmed}；${idea}` : idea);
                        }}
                      >
                        {idea.length > 14 ? `${idea.slice(0, 14)}…` : idea}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  className="wiz-textarea"
                  data-testid="wizard-input-entry-hook"
                  placeholder="例：在苍梧偏峰随师长修行，立志三年内跻身宗门剑榜…"
                  value={entryHook}
                  onChange={(e) => setEntryHook(e.target.value)}
                />
              </section>

              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-seal" aria-hidden="true" />
                    可选初见关系（不填则按原著自然展开）
                  </h2>
                </div>
                <div className="wiz-chips">
                  {RELATIONSHIP_PRESETS.map((rel) => (
                    <button
                      key={rel}
                      type="button"
                      className={`wiz-chip ${initialRelationship === rel ? 'is-active' : ''}`}
                      onClick={() => {
                        tactile.select();
                        setInitialRelationship(initialRelationship === rel ? '' : rel);
                      }}
                    >
                      {rel}
                    </button>
                  ))}
                </div>
                <div className="wiz-ink-wrap">
                  <input
                    type="text"
                    className="wiz-input wiz-ink-input"
                    placeholder="自定义与原著人物的初见关系…"
                    value={initialRelationship}
                    onChange={(e) => setInitialRelationship(e.target.value)}
                  />
                </div>
              </section>
            </div>
          )}

          {/* ================= STEP 3: RACE, ORIGIN, REALM & COMPANION ================= */}
          {step === 2 && (
            <div key="step-2" className={`wiz-stack wiz-step-pane is-${stepDir}`} data-testid="wizard-pane-step3">
              {worldIntel && worldIntel.realmOptions.length > 0 && ledgerPillBlock}
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar" aria-hidden="true" />
                    种族血脉与开局出身
                  </h2>
                </div>

                <div className="wiz-field">
                  <span className="wiz-field-label">种族 / 血脉（点选或自填）</span>
                  {(() => {
                    const parsedRaces = (worldIntel?.races ?? ['普通人', '外来异客']).map((raw) => ({
                      raw,
                      ...splitChipLabel(raw),
                    }));
                    const activeRace = parsedRaces.find(
                      (r) => r.raw === race || r.short === race,
                    );
                    return (
                      <>
                        <div className="wiz-chips">
                          {parsedRaces.map((item) => {
                            const selected = race === item.raw || race === item.short;
                            return (
                              <button
                                key={item.raw}
                                type="button"
                                className={`wiz-chip ${selected ? 'is-active' : ''}`}
                                onClick={() => {
                                  tactile.select();
                                  setRace(selected ? '' : item.short);
                                }}
                              >
                                {item.short}
                              </button>
                            );
                          })}
                        </div>
                        {activeRace?.detail && (
                          <small className="wiz-chip-flavor">{activeRace.detail}</small>
                        )}
                      </>
                    );
                  })()}
                  <div className="wiz-ink-wrap">
                    <input
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-race"
                      placeholder="自定义种族或血脉…"
                      value={race}
                      onChange={(e) => setRace(e.target.value)}
                    />
                  </div>
                </div>

                <div className="wiz-field">
                  <span className="wiz-field-label">开局出身背景</span>
                  {(() => {
                    const parsedOrigins = (worldIntel?.origins ?? ['初来此地的旅人', '本地居民']).map(
                      (raw) => ({ raw, ...splitChipLabel(raw) }),
                    );
                    const activeOrigin = parsedOrigins.find(
                      (o) => o.raw === origin || o.short === origin,
                    );
                    return (
                      <>
                        <div className="wiz-chips">
                          {parsedOrigins.map((item) => {
                            const selected = origin === item.raw || origin === item.short;
                            return (
                              <button
                                key={item.raw}
                                type="button"
                                className={`wiz-chip ${selected ? 'is-active' : ''}`}
                                onClick={() => {
                                  tactile.select();
                                  setOrigin(selected ? '' : item.short);
                                }}
                              >
                                {item.short}
                              </button>
                            );
                          })}
                        </div>
                        {activeOrigin?.detail && (
                          <small className="wiz-chip-flavor">{activeOrigin.detail}</small>
                        )}
                      </>
                    );
                  })()}
                  <div className="wiz-ink-wrap">
                    <input
                      type="text"
                      className="wiz-input wiz-ink-input"
                      data-testid="wizard-input-origin"
                      placeholder="自定义出身或社会身份…"
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                    />
                  </div>
                </div>

                {worldIntel && worldIntel.realmOptions.length > 0 && (
                  <div className="wiz-field">
                    <span className="wiz-field-label">
                      初始境界 / 位阶（消耗建卡点数，可在第 4 步调整难度）
                    </span>
                    <div className="wiz-realm-grid">
                      <button
                        type="button"
                        className={`wiz-realm-card ${selectedRealm === null ? 'is-selected' : ''}`}
                        data-testid="wizard-realm-none"
                        onClick={() => {
                          tactile.select();
                          setSelectedRealm(null);
                          bumpForgePulse('jade');
                        }}
                      >
                        <div className="wiz-realm-head">
                          <strong>随缘留空</strong>
                          <span className="wiz-realm-cost">0 点</span>
                        </div>
                        <span className="wiz-catalog-item-desc">不额外指定初始位阶，顺着原著自然铺开</span>
                      </button>
                      {worldIntel.realmOptions.map((realm) => {
                        const selected = selectedRealm?.id === realm.id;
                        const deltaNeeded = Math.max(0, realm.cost - (selectedRealm?.cost ?? 0));
                        const affordable =
                          difficulty === 'unlimited' ||
                          selected ||
                          ledger.remainingPoints === null ||
                          ledger.remainingPoints >= deltaNeeded;
                        return (
                          <button
                            key={realm.id}
                            type="button"
                            disabled={!affordable}
                            className={`wiz-realm-card ${selected ? 'is-selected' : ''}`}
                            data-testid={`wizard-realm-${realm.id}`}
                            onClick={() => {
                              if (!affordable) return;
                              tactile.select();
                              setSelectedRealm(selected ? null : realm);
                              bumpForgePulse('gold');
                            }}
                          >
                            <div className="wiz-realm-head">
                              <strong>{realm.name}</strong>
                              <span className="wiz-realm-cost">
                                {realm.cost === 0 ? '0 点' : `-${realm.cost} 点`}
                              </span>
                            </div>
                            <span className="wiz-catalog-item-desc">
                              {affordable ? realm.summary : `剩余点数不足（还需 ${deltaNeeded} 点）`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="wiz-field">
                  <label className="wiz-field-label" htmlFor="wiz-identity">
                    补充身世或入局契机（选填）
                  </label>
                  <textarea
                    id="wiz-identity"
                    className="wiz-textarea"
                    placeholder="写下你的隐藏过往、入局瞬间或这一趟最想查清的事…"
                    value={backgroundNote}
                    onChange={(e) => setBackgroundNote(e.target.value)}
                  />
                </div>
              </section>

              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-gilt" aria-hidden="true" />
                    开局同行伙伴（选填）
                  </h2>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={companion.enabled}
                    data-testid="wizard-toggle-companion"
                    className={`wiz-chip ${companion.enabled ? 'is-active' : ''}`}
                    onClick={() => {
                      tactile.select();
                      setCompanion((prev) => ({ ...prev, enabled: !prev.enabled }));
                    }}
                  >
                    {companion.enabled ? '已启用同行' : '+ 带一位同行搭子'}
                  </button>
                </div>
                <p className="wiz-muted">
                  开启后将在开局自动入队，并写入本局人物手牌与提示词，随时可展开 3D 手牌查看。
                </p>

                {companion.enabled && (
                  <div className="wiz-stack">
                    <div className="wiz-field-row">
                      <div className="wiz-ink-wrap">
                        <input
                          type="text"
                          className="wiz-input wiz-ink-input"
                          data-testid="wizard-companion-name"
                          placeholder="伙伴名字"
                          value={companion.name}
                          onChange={(e) =>
                            setCompanion((prev) => ({ ...prev, name: e.target.value }))
                          }
                        />
                      </div>
                      <div className="wiz-ink-wrap">
                        <input
                          type="text"
                          className="wiz-input wiz-ink-input"
                          placeholder="与主角关系（如：师妹、债主）"
                          value={companion.relationshipToPlayer}
                          onChange={(e) =>
                            setCompanion((prev) => ({
                              ...prev,
                              relationshipToPlayer: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                    <div className="wiz-field-row">
                      <div className="wiz-ink-wrap">
                        <input
                          type="text"
                          className="wiz-input wiz-ink-input"
                          placeholder="性别 / 年龄"
                          value={companion.gender}
                          onChange={(e) =>
                            setCompanion((prev) => ({ ...prev, gender: e.target.value }))
                          }
                        />
                      </div>
                      <div className="wiz-ink-wrap">
                        <input
                          type="text"
                          className="wiz-input wiz-ink-input"
                          placeholder="种族 / 定位"
                          value={companion.race}
                          onChange={(e) =>
                            setCompanion((prev) => ({ ...prev, race: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                    <div className="wiz-ink-wrap">
                      <input
                        type="text"
                        className="wiz-input wiz-ink-input"
                        placeholder="外貌印象（如：白衣执伞、左眼下有泪痣）"
                        value={companion.appearance}
                        onChange={(e) =>
                          setCompanion((prev) => ({ ...prev, appearance: e.target.value }))
                        }
                      />
                    </div>
                    <div className="wiz-ink-wrap">
                      <input
                        type="text"
                        className="wiz-input wiz-ink-input"
                        placeholder="性格特点（如：嘴毒心热、遇事极稳）"
                        value={companion.personality}
                        onChange={(e) =>
                          setCompanion((prev) => ({ ...prev, personality: e.target.value }))
                        }
                      />
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ================= STEP 4: 3-TAB FORGE WORKBENCH (筋骨 / 特质 / 奇物) ================= */}
          {step === 3 && (
            <div key="step-3" className={`wiz-stack wiz-step-pane is-${stepDir}`} data-testid="wizard-pane-step4">
              {ledgerPillBlock}

              <div className="wiz-build-summary" data-testid="wizard-build-summary">
                <div className="wiz-build-summary-main">
                  <strong>
                    {roleName.trim() || '未命名主角'}
                    {selectedRealm ? ` · ${selectedRealm.name}` : ''}
                  </strong>
                  <small>
                    {selectedBook ? `《${selectedBook.title}》` : '原创世界'} ·{' '}
                    {[race, origin].filter(Boolean).join(' / ') || '出身随缘'} · 特质{' '}
                    {pickedTraits.length + rolledTraits.length} · 奇物{' '}
                    {pickedKeepsakes.length + rolledKeepsakes.length}
                    {companion.enabled && companion.name.trim() ? ` · 同行 ${companion.name.trim()}` : ''}
                  </small>
                </div>
                <div className="wiz-summary-actions">
                  <button
                    type="button"
                    className={`wiz-soft-btn ${customOpening.trim() ? 'is-accent' : ''}`}
                    data-testid="wizard-btn-toggle-manual-opening"
                    onClick={() => {
                      tactile.tap();
                      setManualOpeningOpen((v) => !v);
                    }}
                  >
                    {customOpening.trim() ? '已手写序幕' : '手写序幕'}
                  </button>
                  <button
                    type="button"
                    className="wiz-soft-btn"
                    data-testid="wizard-btn-save-template-step4"
                    onClick={() => void handleSaveTemplate()}
                  >
                    存模板
                  </button>
                </div>
              </div>

              {(manualOpeningOpen || customOpening.trim()) && (
                <div className="wiz-card ub-yue-paper wiz-inline-reveal" data-testid="wizard-manual-opening-box">
                  <div className="wiz-card-head">
                    <span className="wiz-field-label">自定义手写序幕（选填 · 填写后优先覆盖 AI 编撰）</span>
                    {customOpening.trim() && (
                      <button
                        type="button"
                        className="wiz-model-link"
                        onClick={() => setCustomOpening('')}
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <textarea
                    className="wiz-textarea"
                    rows={4}
                    data-testid="wizard-textarea-opening"
                    placeholder="留空则直接进入剧场并由开启按钮旁的开关决定是否 AI 流式编撰第一幕…"
                    value={customOpening}
                    onChange={(e) => setCustomOpening(e.target.value)}
                  />
                </div>
              )}

              {templateNotice && (
                <div className="wiz-note-banner" data-testid="wizard-template-notice-step4">
                  {templateNotice}
                </div>
              )}

              <SlidingSegmented<Step4SubTab>
                label="整备分页"
                className="wiz-step4-tabs"
                value={step4Tab}
                onChange={(next) => {
                  tactile.select();
                  setStep4Tab(next);
                  bumpForgePulse(next === 'keepsakes' ? 'gold' : next === 'traits' ? 'amethyst' : 'jade');
                }}
                options={[
                  { value: 'attributes', label: '筋骨', testId: 'wizard-tab-attributes' },
                  {
                    value: 'traits',
                    label: `特质${pickedTraits.length + rolledTraits.length ? ` (${pickedTraits.length + rolledTraits.length})` : ''}`,
                    testId: 'wizard-tab-traits',
                  },
                  {
                    value: 'keepsakes',
                    label: `奇物${pickedKeepsakes.length + rolledKeepsakes.length ? ` (${pickedKeepsakes.length + rolledKeepsakes.length})` : ''}`,
                    testId: 'wizard-tab-keepsakes',
                  },
                ]}
              />

              {step4Tab === 'attributes' && (
              <>
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-gilt" aria-hidden="true" />
                    开局难度档位
                  </h2>
                  <span className="wiz-muted">切换难度会保留各档整备进度</span>
                </div>
                <div className="wiz-diff-grid">
                  {DIFFICULTY_ORDER.map((diffId) => {
                    const meta = DIFFICULTY_META[diffId];
                    const selected = difficulty === diffId;
                    return (
                      <button
                        key={diffId}
                        type="button"
                        className={`wiz-diff-btn ${selected ? 'is-selected' : ''}`}
                        data-testid={`wizard-difficulty-${diffId}`}
                        aria-pressed={selected}
                        onClick={() => handleSelectDifficulty(diffId)}
                      >
                        <strong>{meta.title}</strong>
                        <small>{meta.pointBudget === null ? '∞ 点' : `${meta.pointBudget} 点`}</small>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar" aria-hidden="true" />
                    六维属性（已用{' '}
                    <AnimatedNumber value={attributes.enabled ? totalAllocatedAttributes(attributes) : 0} /> 点）
                  </h2>
                  <button
                    type="button"
                    className="wiz-soft-btn"
                    data-testid="wizard-btn-roll-attrs"
                    onClick={handleRollRandomAttributes}
                  >
                    <span className={`wiz-prism-spin ${isRollingAttrs ? 'is-spinning' : ''}`}>◈</span>
                    随机投点
                  </button>
                </div>

                <div className="wiz-chips-scroll">
                  {ATTRIBUTE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="wiz-chip"
                      data-testid={`wizard-attr-preset-${preset.id}`}
                      onClick={() => {
                        tactile.select();
                        setAttributes(preset.attributes);
                      }}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>

                <div className="wiz-attr-layout">
                  <AttributeRadarSvg attributes={attributes} isRolling={isRollingAttrs} />

                  <div className="wiz-attr-rows">
                    {ATTRIBUTE_KEYS.map((key) => {
                      const meta = ATTRIBUTE_META[key];
                      const score = attributes.scores[key];
                      const canInc =
                        score < 10 &&
                        (ledger.remainingPoints === null || ledger.remainingPoints >= 1);
                      const canDec = score > 1;
                      return (
                        <div key={key} className="wiz-attr-row" data-testid={`wizard-attr-${key}`}>
                          <div className="wiz-attr-info">
                            <strong>
                              {meta.title}
                              <span className="wiz-attr-tier">{attributeTierLabel(score)}</span>
                            </strong>
                            <small>{meta.detail}</small>
                          </div>
                          <div className="wiz-attr-stepper">
                            <button
                              type="button"
                              className="wiz-stepper-btn"
                              aria-label={`降低${meta.title}`}
                              data-testid={`wizard-attr-dec-${key}`}
                              disabled={!canDec}
                              onClick={() => {
                                tactile.tap();
                                setAttributes((prev) =>
                                  adjustAttribute(prev, key, -1, ledger.remainingPoints),
                                );
                              }}
                            >
                              -
                            </button>
                            <span className="wiz-attr-score" data-testid={`wizard-attr-val-${key}`}>
                              {score}
                            </span>
                            <button
                              type="button"
                              className="wiz-stepper-btn"
                              aria-label={`提高${meta.title}`}
                              data-testid={`wizard-attr-inc-${key}`}
                              disabled={!canInc}
                              onClick={() => {
                                tactile.tap();
                                setAttributes((prev) =>
                                  adjustAttribute(prev, key, 1, ledger.remainingPoints),
                                );
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
              </>
              )}

              {/* Traits */}
              {step4Tab === 'traits' && (
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-seal" aria-hidden="true" />
                    分级特质（{mergedTraitCatalog.length} 项 · 短板最多 {MAX_NEGATIVE_TRAITS} 个）
                  </h2>
                </div>
                <p className="wiz-muted">
                  自选可随时退点；单抽盲盒「抽一次给一个」（固定 {BUILD_ROLL_COST} 点，抽中短板退券并 +1 厄运补偿）。
                </p>

                {traitNotice && (
                  <div className="wiz-note-banner" data-testid="wizard-trait-notice">
                    {traitNotice}
                  </div>
                )}

                {(pickedTraits.length > 0 || rolledTraits.length > 0) && (
                  <div className="wiz-equipped-row" data-testid="wizard-equipped-traits">
                    {pickedTraits.map((tr) => {
                      const canRemove = canRemovePickedTrait(tr, ledger);
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          className="wiz-equipped-chip"
                          onClick={() => {
                            if (!canRemove) {
                              setTraitNotice(`需先腾出 ${Math.abs(tr.cost)} 点余额再卸下短板「${tr.name}」。`);
                              return;
                            }
                            tactile.tap();
                            setPickedTraits((prev) => prev.filter((item) => item.id !== tr.id));
                            setTraitNotice(null);
                          }}
                        >
                          <span className={`wiz-tier-pill tier-${tr.tier}`}>
                            {TRAIT_TIER_META[tr.tier].title}
                          </span>
                          <span>{tr.name} ×</span>
                        </button>
                      );
                    })}
                    {rolledTraits.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        className="wiz-equipped-chip"
                        onClick={() => {
                          tactile.tap();
                          setRolledTraits((prev) => prev.filter((item) => item.id !== tr.id));
                          setTraitNotice(`已卸下盲盒特质「${tr.name}」（原盲盒门票不退还）。`);
                        }}
                      >
                        <span className={`wiz-tier-pill tier-${tr.tier}`}>盲盒</span>
                        <span>{tr.name} ×</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="wiz-blindbox-bar">
                  <button
                    type="button"
                    className="wiz-blindbox-roll-btn"
                    disabled={!canRoll}
                    data-testid="wizard-btn-roll-trait"
                    onClick={handleSingleTraitRoll}
                  >
                    单抽特质盲盒（{rollChargeLabel}）
                  </button>
                </div>

                {activeReveal?.kind === 'trait' && (
                  <BuildRollCardStage
                    reveal={activeReveal}
                    canRollAgain={canRoll}
                    rollChargeLabel={rollChargeLabel}
                    onAccept={handleAcceptReveal}
                    onRollAgain={handleSingleTraitRoll}
                    onDiscard={() => setActiveReveal(null)}
                  />
                )}

                <div className="wiz-chips-scroll">
                  <button
                    type="button"
                    className={`wiz-chip ${traitTierFilter === null ? 'is-active' : ''}`}
                    onClick={() => setTraitTierFilter(null)}
                  >
                    全部品阶
                  </button>
                  {(['legendary', 'rare', 'fine', 'common', 'flaw'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`wiz-chip ${traitTierFilter === tier ? 'is-active' : ''}`}
                      onClick={() => setTraitTierFilter(tier)}
                    >
                      {TRAIT_TIER_META[tier].title}
                    </button>
                  ))}
                </div>

                <div className="wiz-chips-scroll">
                  <button
                    type="button"
                    className={`wiz-chip is-gilt ${traitCategoryFilter === null ? 'is-active' : ''}`}
                    onClick={() => setTraitCategoryFilter(null)}
                  >
                    全部分类
                  </button>
                  {traitCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`wiz-chip is-gilt ${traitCategoryFilter === cat ? 'is-active' : ''}`}
                      onClick={() => setTraitCategoryFilter(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <input
                  type="search"
                  className="wiz-input"
                  placeholder="搜索特质名、同人梗或分类…"
                  value={traitQuery}
                  onChange={(e) => setTraitQuery(e.target.value)}
                />

                <div className="wiz-catalog-list">
                  {filteredTraits.slice(0, 60).map((trait) => {
                    const isPicked = pickedTraits.some((t) => t.id === trait.id);
                    const isRolled = rolledTraits.some((t) => t.id === trait.id);
                    const addable = canAddTrait(trait, pickedTraits, rolledTraits, ledger);
                    const removable = isPicked && canRemovePickedTrait(trait, ledger);
                    return (
                      <button
                        key={trait.id}
                        type="button"
                        className={`wiz-catalog-item ${isPicked || isRolled ? 'is-owned' : ''}`}
                        data-testid={`wizard-trait-item-${trait.id}`}
                        disabled={!isPicked && !addable}
                        onClick={() => {
                          if (isPicked) {
                            if (removable) {
                              tactile.tap();
                              setPickedTraits((prev) => prev.filter((item) => item.id !== trait.id));
                              setTraitNotice(null);
                            } else {
                              setTraitNotice(`需先腾出 ${Math.abs(trait.cost)} 点余额再卸下短板「${trait.name}」。`);
                            }
                          } else if (!isRolled && addable) {
                            tactile.select();
                            setPickedTraits((prev) => [...prev, trait]);
                            setTraitNotice(null);
                          }
                        }}
                      >
                        <div className="wiz-catalog-item-main">
                          <div className="wiz-catalog-item-head">
                            <span className={`wiz-tier-pill tier-${trait.tier}`}>
                              {TRAIT_TIER_META[trait.tier].title}
                            </span>
                            <strong>{trait.name}</strong>
                            <span className="wiz-catalog-item-cat">{trait.category}</span>
                          </div>
                          <span className="wiz-catalog-item-desc">{trait.summary}</span>
                        </div>
                        <span
                          className={`wiz-catalog-cost ${
                            isPicked || isRolled ? 'is-owned' : trait.tier === 'flaw' ? 'is-bonus' : ''
                          }`}
                        >
                          {isPicked || isRolled
                            ? '已装'
                            : trait.tier === 'flaw'
                              ? `+${Math.abs(trait.cost)}点`
                              : `-${trait.cost}点`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
              )}

              {/* Keepsakes */}
              {step4Tab === 'keepsakes' && (
              <section className="wiz-card ub-yue-paper">
                <div className="wiz-card-head">
                  <h2 className="wiz-card-title">
                    <span className="wiz-title-bar is-gilt" aria-hidden="true" />
                    开局随身物 / 奇物（{mergedKeepsakeCatalog.length} 件）
                  </h2>
                </div>

                {keepsakeNotice && <div className="wiz-note-banner">{keepsakeNotice}</div>}

                {(pickedKeepsakes.length > 0 || rolledKeepsakes.length > 0) && (
                  <div className="wiz-equipped-row" data-testid="wizard-equipped-keepsakes">
                    {pickedKeepsakes.map((ks) => (
                      <button
                        key={ks.id}
                        type="button"
                        className="wiz-equipped-chip"
                        onClick={() => {
                          tactile.tap();
                          setPickedKeepsakes((prev) => prev.filter((item) => item.id !== ks.id));
                        }}
                      >
                        <span className={`wiz-tier-pill tier-${ks.tier}`}>
                          {KEEPSAKE_TIER_META[ks.tier].title}
                        </span>
                        <span>{ks.name} ×</span>
                      </button>
                    ))}
                    {rolledKeepsakes.map((ks) => (
                      <button
                        key={ks.id}
                        type="button"
                        className="wiz-equipped-chip"
                        onClick={() => {
                          tactile.tap();
                          setRolledKeepsakes((prev) => prev.filter((item) => item.id !== ks.id));
                          setKeepsakeNotice(`已卸下盲盒奇物「${ks.name}」（原盲盒门票不退还）。`);
                        }}
                      >
                        <span className={`wiz-tier-pill tier-${ks.tier}`}>盲盒</span>
                        <span>{ks.name} ×</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="wiz-blindbox-bar">
                  <button
                    type="button"
                    className="wiz-blindbox-roll-btn"
                    disabled={!canRoll}
                    data-testid="wizard-btn-roll-keepsake"
                    onClick={handleSingleKeepsakeRoll}
                  >
                    单抽奇物盲盒（{rollChargeLabel}）
                  </button>
                </div>

                {activeReveal?.kind === 'keepsake' && (
                  <BuildRollCardStage
                    reveal={activeReveal}
                    canRollAgain={canRoll}
                    rollChargeLabel={rollChargeLabel}
                    onAccept={handleAcceptReveal}
                    onRollAgain={handleSingleKeepsakeRoll}
                    onDiscard={() => setActiveReveal(null)}
                  />
                )}

                <div className="wiz-chips-scroll">
                  <button
                    type="button"
                    className={`wiz-chip ${keepsakeTierFilter === null ? 'is-active' : ''}`}
                    onClick={() => setKeepsakeTierFilter(null)}
                  >
                    全部品阶
                  </button>
                  {(['relic', 'treasured', 'common'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`wiz-chip ${keepsakeTierFilter === tier ? 'is-active' : ''}`}
                      onClick={() => setKeepsakeTierFilter(tier)}
                    >
                      {KEEPSAKE_TIER_META[tier].title}
                    </button>
                  ))}
                </div>

                <input
                  type="search"
                  className="wiz-input"
                  placeholder="搜索随身物、奇物或作品梗…"
                  value={keepsakeQuery}
                  onChange={(e) => setKeepsakeQuery(e.target.value)}
                />

                <div className="wiz-catalog-list">
                  {filteredKeepsakes.slice(0, 60).map((ks) => {
                    const isPicked = pickedKeepsakes.some((item) => item.id === ks.id);
                    const isRolled = rolledKeepsakes.some((item) => item.id === ks.id);
                    const addable = canAddPickedKeepsake(ks, pickedKeepsakes, rolledKeepsakes, ledger);
                    return (
                      <button
                        key={ks.id}
                        type="button"
                        className={`wiz-catalog-item ${isPicked || isRolled ? 'is-owned' : ''}`}
                        data-testid={`wizard-keepsake-item-${ks.id}`}
                        disabled={!isPicked && !isRolled && !addable}
                        onClick={() => {
                          if (isPicked) {
                            tactile.tap();
                            setPickedKeepsakes((prev) => prev.filter((item) => item.id !== ks.id));
                          } else if (isRolled) {
                            tactile.tap();
                            setRolledKeepsakes((prev) => prev.filter((item) => item.id !== ks.id));
                          } else if (addable) {
                            tactile.select();
                            setPickedKeepsakes((prev) => [...prev, ks]);
                          }
                        }}
                      >
                        <div className="wiz-catalog-item-main">
                          <div className="wiz-catalog-item-head">
                            <span className={`wiz-tier-pill tier-${ks.tier}`}>
                              {KEEPSAKE_TIER_META[ks.tier].title}
                            </span>
                            <strong>{ks.name}</strong>
                          </div>
                          <span className="wiz-catalog-item-desc">{ks.description}</span>
                        </div>
                        <span className={`wiz-catalog-cost ${isPicked || isRolled ? 'is-owned' : ''}`}>
                          {isPicked || isRolled ? '已带' : `-${ks.cost}点`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
              )}

              {launchError && (
                <div className="wiz-error-banner" role="alert">
                  {launchError}
                </div>
              )}
            </div>
          )}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Action Bar */}
      <footer className="wiz-bottombar">
        <div className="wiz-bottombar-inner">
          {step === 0 && !roleName.trim() && (
            <p className="wiz-bottom-hint">填写角色名后即可进入下一步，或点上方「跳过建卡直入」快速开局。</p>
          )}
          {step === 3 && isOverBudget && (
            <p className="wiz-bottom-hint">
              当前点数透支（{ledger.remainingPoints} 点），请微调属性/装备或切换更高难度档位。
            </p>
          )}

          {step === 3 && (
            <div className="wiz-launch-mode-row">
              <label
                className={`wiz-ai-opening-toggle ${aiOpeningEnabled && openingModel && !customOpening.trim() ? 'is-on' : ''} ${!openingModel ? 'is-disabled' : ''}`}
                data-testid="wizard-toggle-ai-opening"
              >
                <input
                  type="checkbox"
                  checked={aiOpeningEnabled && Boolean(openingModel) && !customOpening.trim()}
                  disabled={!openingModel || Boolean(customOpening.trim())}
                  onChange={(e) => {
                    aiOpeningTouchedRef.current = true;
                    tactile.toggle(e.target.checked);
                    setAiOpeningEnabled(e.target.checked);
                  }}
                />
                <span className="wiz-ai-opening-pill-ui" aria-hidden="true">
                  <span className="wiz-ai-opening-spark">✦</span>
                  <span>AI 编撰第一幕</span>
                  <span className="wiz-ai-opening-dot" />
                </span>
              </label>
              <span className="wiz-launch-mode-hint">
                {customOpening.trim()
                  ? '已填写手写序幕，开局将直接使用手写内容'
                  : !openingModel
                    ? '未配置文字模型，将使用本地拼装序幕'
                    : aiOpeningEnabled
                      ? hasCustomGlobalPreset && activePreset
                        ? `默认沿用「${activePreset.name}」文风 · 入场流式落笔，可随时跳过`
                        : '入场实时流式落笔 · 可随时跳过改用本地序幕'
                      : '将使用本地即时拼装序幕（零消耗）'}
              </span>
            </div>
          )}

          <div className="wiz-bottom-actions">
            {step > 0 && (
              <button
                type="button"
                className="ub-btn ub-btn-ghost wiz-bottom-prev"
                data-testid="wizard-btn-prev"
                disabled={launching}
                onClick={() => {
                  tactile.tap();
                  goToStep(Math.max(0, step - 1) as WizardStep);
                }}
              >
                上一步
              </button>
            )}

            {step < 3 ? (
              <button
                type="button"
                className="ub-btn ub-btn-primary wiz-bottom-next"
                data-testid="wizard-btn-next"
                disabled={step === 0 ? !canAdvanceFromStep1 : false}
                onClick={() => {
                  tactile.page();
                  goToStep(Math.min(3, step + 1) as WizardStep);
                }}
              >
                下一步：{STEP_META[step + 1].title}
              </button>
            ) : (
              <button
                type="button"
                className="ub-btn ub-btn-primary wiz-bottom-next"
                data-testid="wizard-btn-launch"
                disabled={!canSubmit}
                onClick={() => void handleLaunch()}
              >
                {launching ? '正在落卷入戏…' : '开启穿书故事'}
              </button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
};
