import type { CanonHandoff } from '@core/books/bookStore.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { MacroContext } from '@core/tavern/macros.js';
import { DEFAULT_UNBOUND_PRESET, type TavernPreset } from '@core/tavern/preset.js';
import {
  layoutTavernMessages,
  usesChatHistory,
  type TavernLayout,
} from '@core/tavern/promptLayout.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import {
  chunkCanonText,
  formatRecallPromptBlock,
  isUnnamedOrDescriptiveRoleName,
  recallBranchReunionQuotes,
  runDualHopCanonRecall,
  type CanonPassageChunk,
  type CanonSearchIndex,
  type DualHopRecallResult,
} from './canonRecall.js';
import {
  buildCanonHorizonPromptBlock,
  buildCanonIdentityGuardBlock,
  buildCanonTimelinePromptBlock,
  type CanonDivergenceProfile,
  type CanonHorizonTone,
  type CanonHorizonWindow,
} from './canonTimeline.js';
import {
  formatCastDossierPromptBlock,
  type CastDossier,
  type StoryInteractionMode,
} from './castDossier.js';
import {
  buildContinuityPromptBlock,
  type ContinuityLedgerState,
} from './continuityLedger.js';
import {
  formatProtagonistPromptBlock,
  type ProtagonistBuildProfile,
} from './characterBuild.js';
import {
  formatDataBankPromptBlock,
  searchDataBankSnippets,
  type DataBankDocument,
  type DataBankSnippetHit,
} from './dataBankAndRecap.js';
import type { FateRollOutcome } from './fateDice.js';
import { formatFocusedSpeakerPromptBlock } from './groupTheater.js';
import {
  formatMemoryLedgerPromptBlock,
  projectBranchMemoryState,
  type SessionMemoryLedger,
} from './memoryLedger.js';
import {
  buildSeclusionActionPromptBlock,
  formatProgressionPromptBlock,
  type ProgressionState,
  type SeclusionDirective,
} from './progressionEngine.js';
import { extractThoughtAndProse } from './thoughtPanelParser.js';
import {
  buildVisualConsistencyPromptGuidance,
  inferWorldVisualGenre,
  type CharacterVisualSheet,
  type WorldVisualProfile,
} from './visualConsistency.js';

export type { WorldBookInjection } from '@core/tavern/promptLayout.js';

export interface AssemblePromptInput {
  preset: TavernPreset;
  characterCard?: TavernCharacterCard | null;
  canon?: CanonHandoff | null;
  /** Pre-sliced canon chunks (read-only for `throughReading`; whole-book with `isUnread` markers for `guarded`/`unrestricted`). */
  canonChunks?: CanonPassageChunk[];
  /** Optional pre-built BM25 + first-appearance entity inverted index over `canonChunks`. */
  canonSearchIndex?: CanonSearchIndex;
  knownCanonRoles?: string[];
  deceasedCanonNames?: string[];
  discoveryRoles?: string[];
  allowDiscovery?: boolean;
  discoveryTurnSeed?: number;
  pureTavernMode?: boolean;
  generationType?: string;
  enableCanonRecall?: boolean;
  enableMemoryLedger?: boolean;
  memoryLedger?: SessionMemoryLedger;
  continuityLedger?: ContinuityLedgerState | null;
  canonDivergence?: CanonDivergenceProfile | null;
  canonHorizonWindow?: CanonHorizonWindow | null;
  canonHorizonTone?: CanonHorizonTone;
  canonMapCard?: string;
  interactionMode?: StoryInteractionMode;
  castDossiers?: CastDossier[];
  protagonistProfile?: ProtagonistBuildProfile | null;
  progression?: ProgressionState;
  seclusionDirective?: SeclusionDirective | null;
  visualSheets?: CharacterVisualSheet[];
  worldVisualProfile?: WorldVisualProfile;
  worldTitle?: string | null;
  activeSpeakerCastId?: string | null;
  fateOutcome?: FateRollOutcome | null;
  dataBankDocs?: DataBankDocument[];
  sessionId?: string;
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  history: ChatTurnMessage[];
  /** Optional context token budget (`null` = unlimited). */
  contextTokenBudget?: number | null;
  userName: string;
  characterName: string;
  persona?: string;
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
}

export interface AssembledPromptResult extends TavernLayout {
  retrieval?: {
    mode: 'semantic' | 'fallback';
    model: string;
    sent: boolean;
    reason?: string;
  };
  recallResult: DualHopRecallResult;
  dataBankHits: DataBankSnippetHit[];
  memoryFactCount: number;
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
}

/**
 * Returns eligible canon chunks for retrieval:
 * - When `remote === true` (third-party Embedding upload): strictly restricts to read chunks
 *   unless user explicitly picked `'unrestricted'`.
 * - When `remote === false` (local retrieval): honors `scope` (`guarded` / `unrestricted` include
 *   unread chunks tagged `isUnread: true` for backstage identity guard without spoiling).
 */
export function canonCandidates(input: AssemblePromptInput, remote = false): CanonPassageChunk[] {
  const canon = input.canon;
  const scope = input.canonDivergence?.references.scope ?? 'throughReading';
  if (
    !canon ||
    input.pureTavernMode ||
    input.enableCanonRecall === false ||
    scope === 'openingOnly' ||
    !Number.isInteger(canon.chapterIndex) ||
    canon.chapterIndex < 0
  )
    return [];
  const allowUnread = remote ? scope === 'unrestricted' : scope === 'guarded' || scope === 'unrestricted';
  if (input.canonChunks)
    return input.canonChunks.filter(
      (c) =>
        Number.isInteger(c.chapterIndex) &&
        c.chapterIndex >= 0 &&
        c.text.trim() &&
        (allowUnread || (!c.isUnread && c.chapterIndex <= canon.chapterIndex)),
    );
  const anchor = canon.readAnchor ?? canon.openingAnchor;
  if (!canon.excerpt || (remote && anchor?.chapterIndex !== canon.chapterIndex)) return [];
  return chunkCanonText(canon.excerpt, canon.chapterIndex, canon.chapterTitle);
}

export function assembleTheaterPrompt(
  input: AssemblePromptInput,
  semanticScores?: ReadonlyMap<string, number>,
): AssembledPromptResult {
  const localVars = { ...input.localVars };
  const globalVars = { ...input.globalVars };

  // Imported assistant history may still contain inline thought blocks. Neither
  // those nor a separate reasoning field belongs in scans or outgoing history.
  // Turns flagged `hiddenFromAi` are excluded from outgoing prompts, macros & scans.
  const hiddenHistoryCount = input.history.filter((turn) => turn.hiddenFromAi === true).length;
  const history = input.history
    .filter((turn) => !turn.hiddenFromAi)
    .map((turn) =>
      turn.role === 'assistant'
        ? {
            ...turn,
            content: extractThoughtAndProse(turn.content, { allowUnclosed: false }).prose.trimStart(),
          }
        : turn,
    );
  const lastMessage = history[history.length - 1]?.content ?? '';
  const lastUserMessage = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lastCharMessage = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';

  const macroCtx: MacroContext = {
    charName: input.characterCard?.name || input.characterName,
    userName: input.userName,
    persona: input.persona,
    scenario: input.characterCard?.scenario,
    lastMessage,
    lastUserMessage,
    lastCharMessage,
    localVars,
    globalVars,
  };

  const activeCanon = input.pureTavernMode ? null : input.canon;
  const enhanced = !input.pureTavernMode && usesChatHistory(input.preset, input.generationType);
  const allowCanonRecall = enhanced && input.enableCanonRecall !== false;
  const allowMemoryLedger = enhanced && input.enableMemoryLedger !== false;

  // Dual-track whole-book canon recall (BM25 + first-appearance anchors + RRF + entity quotas)
  // + branch reunion quotes (strictly isolated to current branch)
  let recallResult: DualHopRecallResult = {
    canonHits: [],
    reunionHits: [],
    bridgeTerms: [],
  };
  let recallBlock = '';
  const refScope = input.canonDivergence?.references.scope ?? (input.canonChunks?.some((c) => c.isUnread) ? 'guarded' : 'throughReading');
  if (allowCanonRecall) {
    const chunks = canonCandidates(input);
    const queryText = [lastUserMessage, lastCharMessage].filter(Boolean).join('\n');
    const excerptCount = input.canonDivergence?.references.excerptCount;
    const hop1TopK =
      excerptCount === null
        ? Math.max(chunks.length, 1)
        : typeof excerptCount === 'number' && excerptCount >= 1
          ? Math.max(1, Math.ceil((excerptCount * 2) / 3))
          : 4;
    const hop2TopK =
      excerptCount === null
        ? Math.max(chunks.length, 1)
        : typeof excerptCount === 'number' && excerptCount >= 1
          ? Math.max(0, excerptCount - hop1TopK)
          : 2;

    const deceasedSet = new Set(
      (input.deceasedCanonNames ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean),
    );
    const castList = (input.castDossiers ?? []).filter(
      (c) =>
        c.name.trim() &&
        !deceasedSet.has(c.name.trim().toLowerCase()),
    );
    // Prioritize unnamed/descriptive roles first so canonical true names surface cleanly
    const orderedCast = [...castList].sort((a, b) => {
      const aUnnamed = isUnnamedOrDescriptiveRoleName(a.name);
      const bUnnamed = isUnnamedOrDescriptiveRoleName(b.name);
      if (aUnnamed !== bUnnamed) return aUnnamed ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const priorityEntityGroups = orderedCast
      .map((c) =>
        Array.from(new Set([c.name, ...(c.aliases ?? [])].map((s) => s.trim()).filter(Boolean))),
      )
      .filter((g) => g.length > 0);
    const entityDescriptors = new Map<string, string[]>();
    for (const c of orderedCast) {
      const clues = [
        c.roleTag,
        ...(c.aliases ?? []),
        c.appearance?.hair ?? '',
        c.appearance?.outfit ?? '',
        c.appearance?.face ?? '',
      ]
        .map((s) => s.trim())
        .filter(Boolean);
      if (clues.length > 0) {
        entityDescriptors.set(c.name, clues);
      }
    }

    const canonDualHop =
      activeCanon && chunks.length > 0
        ? runDualHopCanonRecall({
            chunks,
            maxChapterIndex: activeCanon.chapterIndex,
            queryText,
            scope: refScope,
            searchIndex: input.canonSearchIndex,
            semanticScores,
            priorityEntityGroups,
            entityDescriptors,
            knownCanonRoles: input.knownCanonRoles,
            deceasedNames: input.deceasedCanonNames,
            discoveryRoles: input.discoveryRoles,
            allowDiscovery: input.allowDiscovery,
            discoveryTurnSeed: input.discoveryTurnSeed,
            hop1TopK,
            hop2TopK,
          })
        : { canonHits: [], bridgeTerms: [] };

    // Deduplicate ordinary (non-spoilerGuard) hits against active horizon slice; NEVER strip spoilerGuard hits!
    const horizonCorpus = input.canonHorizonWindow
      ? [
          input.canonHorizonWindow.currentExcerpt,
          input.canonHorizonWindow.targetedExcerpt || input.canonHorizonWindow.upcomingExcerpt,
        ]
          .filter(Boolean)
          .join('\n')
      : '';
    const dedupedCanonHits = horizonCorpus
      ? canonDualHop.canonHits.filter((hit) => {
          if (hit.spoilerGuard) return true;
          const clean = hit.chunk.text.trim();
          return !clean || !horizonCorpus.includes(clean);
        })
      : canonDualHop.canonHits;

    const projectedClips = allowMemoryLedger
      ? projectBranchMemoryState(input.memoryLedger).allRecallClips
      : [];
    const reunionHits = recallBranchReunionQuotes({
      clips: projectedClips,
      recentCutoffSequence: Math.max(1, history.length - 8),
      actionText: lastUserMessage,
      lastSceneTail: lastCharMessage,
    });

    recallResult = {
      canonHits: dedupedCanonHits,
      reunionHits,
      bridgeTerms: canonDualHop.bridgeTerms,
    };
    recallBlock = formatRecallPromptBlock(activeCanon?.bookTitle ?? null, recallResult, {
      scope: refScope,
      currentChapterIndex: activeCanon?.chapterIndex,
      currentChapterTitle: activeCanon?.chapterTitle,
    });
  }

  // Branch-isolated continuity memory ledger (read-only context for main AI — never inject
  // inline `<UB_MEMORY_V1>` output instructions so main AI keeps 100% token budget for prose!)
  // When Continuity Ledger already carries structured facts, skip duplicate current-facts block.
  const hasStructuredContinuityFacts = Boolean(
    enhanced && input.continuityLedger && input.continuityLedger.facts.length > 0,
  );
  let memoryBlock = '';
  let memoryFactCount = 0;
  if (allowMemoryLedger) {
    const projected = projectBranchMemoryState(input.memoryLedger);
    memoryFactCount = projected.currentFacts.length;
    memoryBlock = formatMemoryLedgerPromptBlock(input.memoryLedger, history, 8, {
      skipCurrentFacts: hasStructuredContinuityFacts,
    });
  }

  // Stage 7A: Protagonist build profile + Live Progression & 3-Compartment Inventory
  // (strictly omitted in pureTavernMode)
  const hasLiveProgression = Boolean(
    enhanced &&
      input.progression &&
      input.progression.mode === 'full' &&
      input.progression.currentRealm.trim(),
  );
  const protagonistBlock =
    enhanced && input.protagonistProfile
      ? formatProtagonistPromptBlock(input.protagonistProfile, { hasLiveProgression })
      : '';
  const progressionBlock =
    enhanced && input.progression
      ? formatProgressionPromptBlock(input.progression, {
          queryText: [lastUserMessage, lastCharMessage].filter(Boolean).join('\n'),
          pureTavernMode: input.pureTavernMode,
        })
      : '';
  const seclusionBlock =
    enhanced && input.seclusionDirective
      ? buildSeclusionActionPromptBlock(input.seclusionDirective)
      : '';

  // Slice 3: Cast dossiers (appearance/outfit anti-OOC lock + relationships) & Inline Fate Dice
  const castBlock =
    enhanced &&
    ((input.castDossiers && input.castDossiers.length > 0) ||
      (input.interactionMode && input.interactionMode !== 'roleplay'))
      ? formatCastDossierPromptBlock(input.castDossiers, input.interactionMode ?? 'roleplay', {
          queryText: [lastUserMessage, lastCharMessage].filter(Boolean).join('\n'),
          activeSpeakerCastId: input.activeSpeakerCastId,
        })
      : '';
  const speakerBlock =
    enhanced && input.activeSpeakerCastId
      ? formatFocusedSpeakerPromptBlock(input.castDossiers, input.activeSpeakerCastId)
      : '';
  const visualGuidanceBlock =
    enhanced && ((input.visualSheets && input.visualSheets.length > 0) || input.worldVisualProfile)
      ? buildVisualConsistencyPromptGuidance(
          input.visualSheets ?? [],
          inferWorldVisualGenre(input.worldTitle ?? input.canon?.bookTitle ?? '', input.canon?.excerpt ?? ''),
          input.worldVisualProfile,
        )
      : '';
  const fateBlock = enhanced && input.fateOutcome ? input.fateOutcome.promptGuidance : '';

  // Stage 7D: Branch-isolated Continuity Ledger & Living Canon Timeline Sandbox (strictly omitted in pureTavernMode)
  const continuityActiveEntities = [
    ...(input.continuityLedger?.stateAnchor.presentCharacters ?? []),
    ...(input.castDossiers ?? []).filter((c) => c.presence === 'present').map((c) => c.name),
  ];
  const continuityBlock =
    enhanced && input.continuityLedger
      ? buildContinuityPromptBlock(input.continuityLedger, {
          currentTurnIndex: Math.max(
            history.length,
            input.continuityLedger.stateAnchor.effectiveTurnIndex,
          ),
          queryText: [lastUserMessage, lastCharMessage].filter(Boolean).join('\n'),
          activeEntities: continuityActiveEntities,
        })
      : '';
  const hasActiveHorizon = Boolean(
    enhanced &&
      input.canonHorizonWindow &&
      input.canonDivergence &&
      input.canonDivergence.horizon.pace !== 'silent',
  );
  const canonTimelineBlock =
    enhanced && input.canonDivergence
      ? buildCanonTimelinePromptBlock(input.canonDivergence, {
          omitSandboxDuplicatedFacts: hasActiveHorizon,
          excludingDeceasedActors: input.deceasedCanonNames,
          queryText: [lastUserMessage, lastCharMessage].filter(Boolean).join('\n'),
        })
      : '';
  const canonHorizonBlock =
    hasActiveHorizon && input.canonHorizonWindow && input.canonDivergence
      ? buildCanonHorizonPromptBlock({
          window: input.canonHorizonWindow,
          profile: input.canonDivergence,
          tone: input.canonHorizonTone ?? 'background',
          deceasedCanonNames: input.deceasedCanonNames,
        })
      : '';
  const canonMapBlock = enhanced && input.canonMapCard ? input.canonMapCard : '';
  const canonIdentityBlock =
    enhanced && activeCanon
      ? buildCanonIdentityGuardBlock({
          bookTitle: activeCanon.bookTitle,
          chapterIndex: activeCanon.chapterIndex,
          chapterTitle: activeCanon.chapterTitle,
          currentTimeAnchor: input.continuityLedger?.stateAnchor.currentTime,
        })
      : '';

  const dataBankHits =
    enhanced && input.dataBankDocs?.length
      ? searchDataBankSnippets(
          input.dataBankDocs,
          lastUserMessage.trim() ? lastUserMessage : lastMessage,
          input.sessionId,
          undefined,
          semanticScores,
        )
      : [];

  return {
    ...layoutTavernMessages(
      { ...input, history, contextTokenBudget: input.contextTokenBudget ?? null },
      macroCtx,
      [
      recallBlock,
      canonIdentityBlock,
      canonMapBlock,
      canonHorizonBlock,
      canonTimelineBlock,
      formatDataBankPromptBlock(dataBankHits),
      protagonistBlock,
      progressionBlock,
      seclusionBlock,
      castBlock,
      speakerBlock,
      visualGuidanceBlock,
      continuityBlock,
      memoryBlock,
      fateBlock,
    ]),
    recallResult,
    dataBankHits,
    memoryFactCount,
    hiddenHistoryCount,
    localVars,
    globalVars,
  };
}

type PreviewOptions = Partial<
  Pick<
    AssemblePromptInput,
    | 'preset'
    | 'regexScripts'
    | 'characterCard'
    | 'userName'
    | 'characterName'
    | 'globalVars'
    | 'localVars'
    | 'persona'
    | 'generationType'
  >
>;

/** A local, side-effect free rehearsal. Each line is one message; the last line
 * is the player's current action. No model, real session or store is touched. */
export function previewWorldBookScan(
  books: TavernWorldBook[],
  lines: string[],
  options: PreviewOptions = {},
): TavernLayout {
  const userName = options.userName ?? '你';
  const characterName = options.characterCard?.name || options.characterName || '叙事者';
  const history = lines.map((content, index): ChatTurnMessage => {
    const role = (lines.length - index) % 2 === 1 ? 'user' : 'assistant';
    return {
      id: String(index),
      role,
      name: role === 'user' ? userName : characterName,
      content,
      swipes: [content],
      swipeIndex: 0,
      createdAt: index,
    };
  });
  const { messages, activatedLore, evidence } = assembleTheaterPrompt({
    ...options,
    preset: options.preset ?? DEFAULT_UNBOUND_PRESET,
    regexScripts: options.regexScripts ?? [],
    worldBooks: books,
    history,
    pureTavernMode: true,
    userName,
    characterName,
    globalVars: options.globalVars ?? {},
    localVars: options.localVars ?? {},
  });
  return { messages, activatedLore, evidence };
}
