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
  recallBranchReunionQuotes,
  runDualHopCanonRecall,
  type CanonPassageChunk,
  type DualHopRecallResult,
} from './canonRecall.js';
import {
  formatCastDossierPromptBlock,
  type CastDossier,
  type StoryInteractionMode,
} from './castDossier.js';
import {
  formatDataBankPromptBlock,
  searchDataBankSnippets,
  type DataBankDocument,
  type DataBankSnippetHit,
} from './dataBankAndRecap.js';
import type { FateRollOutcome } from './fateDice.js';
import { splitInlineThinkTags } from './frontendCardDetector.js';
import { formatFocusedSpeakerPromptBlock } from './groupTheater.js';
import {
  formatMemoryLedgerPromptBlock,
  INLINE_MEMORY_PROTOCOL_INSTRUCTION,
  projectBranchMemoryState,
  type SessionMemoryLedger,
} from './memoryLedger.js';

export type { WorldBookInjection } from '@core/tavern/promptLayout.js';

export interface AssemblePromptInput {
  preset: TavernPreset;
  characterCard?: TavernCharacterCard | null;
  canon?: CanonHandoff | null;
  /** Pre-sliced spoiler-safe chunks strictly at or before `canon.chapterIndex`. */
  canonChunks?: CanonPassageChunk[];
  pureTavernMode?: boolean;
  generationType?: string;
  enableCanonRecall?: boolean;
  enableMemoryLedger?: boolean;
  memoryLedger?: SessionMemoryLedger;
  interactionMode?: StoryInteractionMode;
  castDossiers?: CastDossier[];
  activeSpeakerCastId?: string | null;
  fateOutcome?: FateRollOutcome | null;
  dataBankDocs?: DataBankDocument[];
  sessionId?: string;
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  history: ChatTurnMessage[];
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

/** The book adapter slices the final chapter at the fixed position before
 * chunking. An empty slice means no passage, never a licence to reuse an old
 * (possibly unbounded) excerpt. Only verified openings can go to a second service. */
export function canonCandidates(input: AssemblePromptInput, remote = false): CanonPassageChunk[] {
  const canon = input.canon;
  if (
    !canon ||
    input.pureTavernMode ||
    input.enableCanonRecall === false ||
    !Number.isInteger(canon.chapterIndex) ||
    canon.chapterIndex < 0
  )
    return [];
  if (input.canonChunks)
    return input.canonChunks.filter(
      (c) =>
        Number.isInteger(c.chapterIndex) &&
        c.chapterIndex >= 0 &&
        c.chapterIndex <= canon.chapterIndex &&
        c.text.trim(),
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
  const history = input.history.map((turn) =>
    turn.role === 'assistant' && /<think>/i.test(turn.content)
      ? { ...turn, content: splitInlineThinkTags(turn.content).content }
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

  // Dual-hop spoiler-safe canon recall + branch reunion quotes (strictly isolated to current branch)
  let recallResult: DualHopRecallResult = {
    canonHits: [],
    reunionHits: [],
    bridgeTerms: [],
  };
  let recallBlock = '';
  if (allowCanonRecall) {
    const chunks = canonCandidates(input);
    const queryText = [lastUserMessage, lastCharMessage].filter(Boolean).join('\n');
    const canonDualHop =
      activeCanon && chunks.length > 0
        ? runDualHopCanonRecall({
            chunks,
            maxChapterIndex: activeCanon.chapterIndex,
            queryText,
            semanticScores,
          })
        : { canonHits: [], bridgeTerms: [] };

    const projectedClips = allowMemoryLedger
      ? projectBranchMemoryState(input.memoryLedger).allRecallClips
      : [];
    const reunionHits = recallBranchReunionQuotes({
      clips: projectedClips,
      recentCutoffSequence: Math.max(1, input.history.length - 8),
      actionText: lastUserMessage,
      lastSceneTail: lastCharMessage,
    });

    recallResult = {
      canonHits: canonDualHop.canonHits,
      reunionHits,
      bridgeTerms: canonDualHop.bridgeTerms,
    };
    recallBlock = formatRecallPromptBlock(activeCanon?.bookTitle ?? null, recallResult);
  }

  // Branch-isolated continuity memory ledger + optional inline recording protocol
  let memoryBlock = '';
  let memoryFactCount = 0;
  if (allowMemoryLedger) {
    const projected = projectBranchMemoryState(input.memoryLedger);
    memoryFactCount = projected.currentFacts.length;
    const ledgerText = formatMemoryLedgerPromptBlock(input.memoryLedger, history);
    memoryBlock = [ledgerText, INLINE_MEMORY_PROTOCOL_INSTRUCTION].filter(Boolean).join('\n\n');
  }

  // Slice 3: Cast dossiers (appearance/outfit anti-OOC lock + relationships) & Inline Fate Dice
  const castBlock =
    enhanced &&
    ((input.castDossiers && input.castDossiers.length > 0) ||
      (input.interactionMode && input.interactionMode !== 'roleplay'))
      ? formatCastDossierPromptBlock(input.castDossiers, input.interactionMode ?? 'roleplay')
      : '';
  const speakerBlock =
    enhanced && input.activeSpeakerCastId
      ? formatFocusedSpeakerPromptBlock(input.castDossiers, input.activeSpeakerCastId)
      : '';
  const fateBlock = enhanced && input.fateOutcome ? input.fateOutcome.promptGuidance : '';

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
    ...layoutTavernMessages({ ...input, history }, macroCtx, [
      recallBlock,
      formatDataBankPromptBlock(dataBankHits),
      castBlock,
      speakerBlock,
      memoryBlock,
      fateBlock,
    ]),
    recallResult,
    dataBankHits,
    memoryFactCount,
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
