import type { CanonHandoff } from '@core/books/bookStore.js';
import { WorkshopRecords } from '@core/tavern/workshopRecords.js';
import type { FilePort, StoragePort } from '@core/ports/index.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { DEFAULT_UNBOUND_PRESET, type TavernPreset } from '@core/tavern/preset.js';
import {
  currentQuickReplySet,
  recoverLegacyReplies,
  type QuickReplySet,
} from '@core/tavern/quickReply.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { TavernWorldBook } from '@core/tavern/worldBook.js';
import type { CastDossier, StoryInteractionMode } from './castDossier.js';
import type { CanonDivergenceProfile } from './canonTimeline.js';
import type { ProtagonistBuildProfile } from './characterBuild.js';
import { canFollowDistilled } from './canonDistiller.js';
import type { CinemaDirectorConfig } from './cinemaDirector.js';
import type { ContinuityLedgerState } from './continuityLedger.js';
import type { FateBranchMomentum, FateDiceConfig, FateRollOutcome, SceneTension } from './fateDice.js';
import type { SessionMemoryLedger } from './memoryLedger.js';
import type { ProgressionState } from './progressionEngine.js';
import type { StoryReadingDensity, StoryWorldMotif } from './storyVisualTheme.js';
import type { CharacterVisualSheet, WorldVisualProfile } from './visualConsistency.js';

export interface TheaterSession {
  id: string;
  title: string;
  userName: string;
  characterName: string;
  persona: string;
  /** Stage 7B: Bound UserPersona ID for this session/branch (null = freeform session identity). */
  activePersonaId?: string | null;
  presetId: string;
  characterCardId: string | null;
  enabledWorldBookIds: string[];
  /** New sessions follow the workshop until the player explicitly picks a subset. */
  worldBookPolicy?: 'all' | 'selected';
  /** When true, respects original SillyTavern preset & card verbatim without Unbound canon/memory/dice injections. */
  pureTavernMode?: boolean;
  /** Independent toggle for spoiler-safe dual-hop book recall & reunion quote recall (default true unless pureTavernMode). */
  enableCanonRecall?: boolean;
  /** Independent toggle for branch-isolated continuity memory ledger (default true unless pureTavernMode). */
  enableMemoryLedger?: boolean;
  /** Non-destructive branch lineage metadata. */
  parentSessionId?: string | null;
  forkFromTurnIndex?: number | null;
  forkLabel?: string;
  /** Derived continuity memory ledger strictly isolated to this branch. */
  memoryLedger?: SessionMemoryLedger;
  /** Stage 7D: Branch-isolated structured continuity ledger, state anchor & contradiction guard. */
  continuityLedger?: ContinuityLedgerState;
  /** Stage 7D: Branch-isolated living canon timeline, offstage threads & divergence sandbox. */
  canonDivergence?: CanonDivergenceProfile;
  /** Slice 3: Interaction mode & universal-worldview cast dossiers with anti-OOC locks. */
  interactionMode?: StoryInteractionMode;
  castDossiers?: CastDossier[];
  /** Stage 7A: Protagonist character build profile (6-axis attributes, traits, keepsakes, compass, realm). */
  protagonistProfile?: ProtagonistBuildProfile | null;
  /** Literary Progression, Companion Growth & 3-Compartment Inventory state (branch-isolated). */
  progression?: ProgressionState;
  /** M3 Phase 3: Active group-theater focused speaker cast ID (`null` = narrator / full ensemble). */
  activeSpeakerCastId?: string | null;
  /** YueJing 2.0 Story World Visual Motif & Reading Density per session. */
  worldMotif?: StoryWorldMotif | 'auto';
  readingDensity?: StoryReadingDensity;
  /** Slice 3: Per-branch inline fate dice configuration & elastic momentum state. */
  fateDiceConfig?: FateDiceConfig;
  fateMomentum?: FateBranchMomentum;
  lastFateOutcome?: FateRollOutcome | null;
  lastSceneTension?: SceneTension;
  /** Slice 4: Zero-OOC film director configuration for scene shots & cast portraits. */
  cinemaConfig?: CinemaDirectorConfig;
  /** Stage 7C: Anti-face-swap layered visual sheets & world visual anchor (branch-isolated). */
  visualSheets?: CharacterVisualSheet[];
  worldVisualProfile?: WorldVisualProfile;
  canon: CanonHandoff | null;
  messages: ChatTurnMessage[];
  chatHeader?: Record<string, unknown>;
  dialogueLayering?: boolean;
  enableCast?: boolean;
  /** Plan A: Explicit opt-in for multi-character group chat speaker & round controls in the composer. */
  groupChatMode?: boolean;
  /** The recap is a reader's aid, never a source of story facts. */
  polishedRecap?: string;
  ignoredPeople?: string[];
  /** Captures verified evidence and reasoning for inactive candidates only. */
  candidateHistory?: Record<
    string,
    Record<
      number,
      {
        memory?: import('./memoryLedger.js').TurnMemoryRecord;
        reasoning?: string;
        speakerCastId?: string;
        speakerName?: string;
        dialogueSpeakers?: import('./speakerAttribution.js').DialogueSpeakerTag[];
      }
    >
  >;
  localVars: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

const SESSIONS_COL = 'theater_sessions';
const PRESETS_COL = 'tavern_presets';
const CARDS_COL = 'tavern_cards';
const WORLDBOOKS_COL = 'tavern_worldbooks';
const REGEX_COL = 'tavern_regex';
const QUICK_REPLY_COL = 'tavern_quick_replies';
const GLOBAL_VARS_COL = 'tavern_globals';

export interface WorldBookScopeMeta {
  kind: 'global' | 'canon-deconstruction' | 'canon-distill';
  boundBookId?: string;
  boundBookTitle?: string;
}

export function getWorldBookScopeMeta(book: TavernWorldBook): WorldBookScopeMeta {
  const source = book.raw?.source;
  if (source === 'unbound-world-deconstruction') {
    return {
      kind: 'canon-deconstruction',
      boundBookId:
        typeof book.raw?.bookId === 'string' && book.raw.bookId.trim()
          ? book.raw.bookId.trim()
          : undefined,
      boundBookTitle:
        typeof book.raw?.bookTitle === 'string' && book.raw.bookTitle.trim()
          ? book.raw.bookTitle.trim()
          : undefined,
    };
  }
  if (source === 'unbound-book-distiller') {
    const origin = book.raw?.unbound_origin as { bookId?: unknown } | undefined;
    return {
      kind: 'canon-distill',
      boundBookId:
        typeof origin?.bookId === 'string' && origin.bookId.trim()
          ? origin.bookId.trim()
          : undefined,
    };
  }
  return { kind: 'global' };
}

export function usesWorldBook(session: TheaterSession, book: TavernWorldBook | string): boolean {
  const id = typeof book === 'string' ? book : book.id;
  if (session.worldBookPolicy === 'selected') return session.enabledWorldBookIds.includes(id);
  if (
    !session.worldBookPolicy &&
    session.enabledWorldBookIds.length &&
    !session.enabledWorldBookIds.includes(id)
  )
    return false;
  // Only the missing-file check has just an id. It must conservatively require a retry.
  if (typeof book === 'string') return true;
  const scope = getWorldBookScopeMeta(book);
  if (scope.kind === 'canon-deconstruction') {
    if (session.pureTavernMode || !session.canon) return false;
    if (scope.boundBookId) return session.canon.bookId === scope.boundBookId;
    if (scope.boundBookTitle) return session.canon.bookTitle.trim() === scope.boundBookTitle;
    return false;
  }
  if (scope.kind !== 'canon-distill') return true;
  return (
    !session.pureTavernMode &&
    session.enableCanonRecall !== false &&
    canFollowDistilled(book, session.canon)
  );
}

// A preferences edit can claim variables on an opening while another operation
// appends a turn. Replay just those claims, never the stale transcript, and
// never resurrect an opening removed by a later action.
function mergeOpeningClaims(
  before: ChatTurnMessage[],
  edited: ChatTurnMessage[],
  latest: ChatTurnMessage[],
) {
  if (edited.length !== before.length) return edited;
  const additions = new Map<string, string[]>();
  for (const [index, turn] of edited.entries()) {
    const old = before[index];
    if (old === turn) continue;
    if (!turn.openingVariableOverrides || turn.id !== old.id) return edited;
    const keys = new Set([...Object.keys(old), ...Object.keys(turn)] as (keyof ChatTurnMessage)[]);
    for (const key of keys) {
      if (key !== 'openingVariableOverrides' && old[key] !== turn[key]) return edited;
    }
    additions.set(turn.id, turn.openingVariableOverrides);
  }
  return latest.map((turn) => {
    const more = additions.get(turn.id);
    return more
      ? {
          ...turn,
          openingVariableOverrides: [
            ...new Set([...(turn.openingVariableOverrides ?? []), ...more]),
          ],
        }
      : turn;
  });
}

export class TavernWorkspaceStore {
  private library: WorkshopRecords;
  constructor(
    private readonly storage: StoragePort,
    files?: FilePort,
  ) {
    this.library = new WorkshopRecords(storage, files);
  }

  missingRecords(kind: 'card' | 'preset' | 'worldbook' | 'regex' | 'qr') {
    return this.library.missing(
      {
        card: CARDS_COL,
        preset: PRESETS_COL,
        worldbook: WORLDBOOKS_COL,
        regex: REGEX_COL,
        qr: QUICK_REPLY_COL,
      }[kind],
    );
  }

  // Drafts never rewrite a session snapshot. Serialize writes so a slower keystroke
  // cannot replace a later edit, including across React unmounts.
  private draftWrites = new Map<string, Promise<void>>();

  async readDraft(id: string): Promise<string> {
    await this.draftWrites.get(id);
    const value = (await this.storage.get('theater_drafts', id))?.payload?.text;
    return typeof value === 'string' ? value : '';
  }

  async writeDraft(id: string, text: string): Promise<void> {
    const write = (this.draftWrites.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (this.draftWrites.get(id) !== write) return;
        if (text) await this.storage.put('theater_drafts', id, { text });
        else await this.storage.remove('theater_drafts', id);
      });
    this.draftWrites.set(id, write);
    try {
      await write;
    } finally {
      if (this.draftWrites.get(id) === write) this.draftWrites.delete(id);
    }
  }

  private pendingSessions = new Map<string, Promise<unknown>>();
  private lastSaved = new Map<string, TheaterSession>();

  private async inSession<T>(id: string, task: () => Promise<T>): Promise<T> {
    const queued = (this.pendingSessions.get(id) ?? Promise.resolve()).catch(() => {}).then(task);
    this.pendingSessions.set(id, queued);
    try {
      return await queued;
    } finally {
      if (this.pendingSessions.get(id) === queued) this.pendingSessions.delete(id);
    }
  }

  async lastSelected(): Promise<string | null> {
    const id = (await this.storage.get('theater_state', 'selected'))?.payload?.id;
    return typeof id === 'string' ? id : null;
  }

  async selectSession(id: string): Promise<void> {
    await this.inSession('@selected', () => this.storage.put('theater_state', 'selected', { id }));
  }

  // --- Sessions ---
  async settleSession(original: TheaterSession): Promise<TheaterSession> {
    await this.pendingSessions.get(original.id);
    return this.lastSaved.get(original.id) ?? original;
  }

  async listSessions(): Promise<TheaterSession[]> {
    const rows = await this.storage.list(SESSIONS_COL);
    return rows.map((r) => r.payload as unknown as TheaterSession);
  }

  async getSession(id: string): Promise<TheaterSession | null> {
    const rec = await this.storage.get(SESSIONS_COL, id);
    return rec ? (rec.payload as unknown as TheaterSession) : null;
  }

  // Components send immutable snapshots. When writes overlap, replay only the
  // caller's edits over the most recent successful write, preserving other fields.
  async saveSession(session: TheaterSession, before?: TheaterSession): Promise<TheaterSession> {
    return this.inSession(session.id, async () => {
      let value = session;
      if (before?.id === session.id) {
        const latest = this.lastSaved.get(session.id) ?? (await this.getSession(session.id));
        if (!latest) throw new Error('存档已移除，请重新选择存档。');
        if (before !== latest) {
          value = { ...latest };
          for (const k of Object.keys(session) as (keyof TheaterSession)[]) {
            if (session[k] !== before[k]) Object.assign(value, { [k]: session[k] });
          }
          if (before.localVars !== session.localVars) {
            if (before.messages !== session.messages && before.messages !== latest.messages) {
              value.messages = mergeOpeningClaims(
                before.messages,
                session.messages,
                latest.messages,
              );
            }
            value.localVars = { ...latest.localVars };
            for (const k of Object.keys(before.localVars)) {
              if (!Object.prototype.hasOwnProperty.call(session.localVars, k))
                delete value.localVars[k];
            }
            for (const [k, v] of Object.entries(session.localVars)) {
              if (before.localVars[k] !== v)
                Object.defineProperty(value.localVars, k, {
                  value: v,
                  enumerable: true,
                  writable: true,
                  configurable: true,
                });
            }
          }
        }
      }
      const updated = { ...value, updatedAt: Date.now() };
      await this.storage.put(
        SESSIONS_COL,
        updated.id,
        updated as unknown as Record<string, unknown>,
      );
      this.lastSaved.set(updated.id, updated);
      return updated;
    });
  }

  async deleteSession(id: string): Promise<void> {
    await this.inSession(id, async () => {
      await this.storage.remove(SESSIONS_COL, id);
      this.lastSaved.delete(id);
      await this.writeDraft(id, '');
    });
  }

  // --- Presets ---
  async listPresets(): Promise<TavernPreset[]> {
    const stored = await this.library.list<TavernPreset>(PRESETS_COL);
    const customDefault = stored.find((p) => p.id === DEFAULT_UNBOUND_PRESET.id);
    const others = stored.filter((p) => p.id !== DEFAULT_UNBOUND_PRESET.id);
    return [customDefault ?? DEFAULT_UNBOUND_PRESET, ...others];
  }

  async savePreset(preset: TavernPreset): Promise<TavernPreset> {
    return this.library.save(PRESETS_COL, preset);
  }

  async deletePreset(id: string): Promise<void> {
    if (id === DEFAULT_UNBOUND_PRESET.id) return;
    await this.library.remove(PRESETS_COL, id);
  }

  // --- Character Cards ---
  async listCharacterCards(): Promise<TavernCharacterCard[]> {
    return this.library.list<TavernCharacterCard>(CARDS_COL);
  }

  async saveCharacterCard(card: TavernCharacterCard): Promise<TavernCharacterCard> {
    return this.library.save(CARDS_COL, card);
  }

  async deleteCharacterCard(id: string): Promise<void> {
    await this.library.remove(CARDS_COL, id);
  }

  // --- World Books ---
  async listWorldBooks(): Promise<TavernWorldBook[]> {
    return this.library.list<TavernWorldBook>(WORLDBOOKS_COL);
  }

  async saveWorldBook(wb: TavernWorldBook): Promise<TavernWorldBook> {
    return this.library.save(WORLDBOOKS_COL, wb);
  }

  async deleteWorldBook(id: string): Promise<void> {
    await this.library.remove(WORLDBOOKS_COL, id);
  }

  // --- Regex Scripts ---
  async listRegexScripts(): Promise<TavernRegexScript[]> {
    const items = await this.library.list<TavernRegexScript>(REGEX_COL);
    const order = (await this.storage.get('tavern_state', 'regex_order'))?.payload.ids;
    if (!Array.isArray(order))
      return items.sort((a, b) => (a.workshopOrder ?? -1) - (b.workshopOrder ?? -1));
    const index = new Map(order.map((id, i) => [id, i]));
    return items.sort(
      (a, b) =>
        (index.get(a.id) ?? order.length) - (index.get(b.id) ?? order.length) ||
        (a.workshopOrder ?? -1) - (b.workshopOrder ?? -1),
    );
  }

  async saveRegexOrder(ids: string[]): Promise<void> {
    await this.storage.put('tavern_state', 'regex_order', { ids });
  }

  async saveRegexScript(script: TavernRegexScript): Promise<TavernRegexScript> {
    return this.library.save(REGEX_COL, script);
  }

  async deleteRegexScript(id: string): Promise<void> {
    await this.library.remove(REGEX_COL, id);
  }

  // --- Quick Replies ---
  async listQuickReplySets(): Promise<QuickReplySet[]> {
    const sets = await this.library.list<QuickReplySet>(QUICK_REPLY_COL);
    return sets.map(recoverLegacyReplies);
  }

  async saveQuickReplySet(set: QuickReplySet): Promise<QuickReplySet> {
    return this.library.save(QUICK_REPLY_COL, currentQuickReplySet(set));
  }

  async deleteQuickReplySet(id: string): Promise<void> {
    await this.library.remove(QUICK_REPLY_COL, id);
  }

  // --- Global Variables ---
  async getGlobalVars(): Promise<Record<string, string>> {
    const rec = await this.storage.get(GLOBAL_VARS_COL, 'vars');
    if (!rec || !rec.payload || typeof rec.payload.vars !== 'object') return {};
    return { ...(rec.payload.vars as Record<string, string>) };
  }

  async saveGlobalVars(vars: Record<string, string>): Promise<void> {
    await this.storage.put(GLOBAL_VARS_COL, 'vars', { vars });
  }
}
