/**
 * Branch-Isolated Continuity Memory Ledger & Lossless Repair Engine.
 *
 * Design invariants (aligned with YueJing StoryMemoryProtocol / StoryMemoryRepair & Unbound Charter):
 * 1. Saved story prose is immutable source of truth; memory ledger entries are derived and rebuildable.
 * 2. Extraction or repair failure NEVER loses or mutates saved story prose — the turn stays `pending`
 *    until locally recovered or explicitly repaired by the user.
 * 3. Every accepted memory fact MUST carry a verbatim `evidence` quote present in the visible prose
 *    of that turn (excluding `<think>`, fenced code/HTML panels, and quoted dialogue unless verified).
 * 4. Current state is always projected in ascending original `turnSequence` order — NEVER by repair
 *    timestamp — so repairing an older turn cannot overwrite a newer turn's state change.
 * 5. Remote model repair ALWAYS builds a transparent preview first (URL, model, exact messages) and
 *    only sends after explicit user confirmation; never silently auto-retries paid network requests.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';

export type MemoryFactKind = 'possession' | 'agreement' | 'knowledge' | 'location' | 'fact';

export interface BranchMemoryFact {
  kind: MemoryFactKind;
  subject: string;
  value: string;
  evidence: string;
  turnId: string;
  turnSequence: number;
  source: 'inline-protocol' | 'local-recovery' | 'remote-repair';
}

export interface BranchRecallClip {
  entity: string;
  quote: string;
  turnId: string;
  turnSequence: number;
}

export type TurnMemoryStatus = 'done' | 'pending';

export interface TurnMemoryRecord {
  turnId: string;
  turnSequence: number;
  status: TurnMemoryStatus;
  facts: BranchMemoryFact[];
  recallClips: BranchRecallClip[];
  /** Partial verified facts projected for next prompt ONLY (does NOT close a `pending` turn). */
  partialFacts?: BranchMemoryFact[];
  failureReason?: string;
  updatedAt: number;
}

export interface SessionMemoryLedger {
  revision: number;
  turns: Record<string, TurnMemoryRecord>;
}

export interface ProjectedMemoryState {
  currentFacts: Array<{ slotKey: string; fact: BranchMemoryFact }>;
  historicalFacts: BranchMemoryFact[];
  pendingRecords: TurnMemoryRecord[];
  allRecallClips: BranchRecallClip[];
}

export interface MemoryRepairPreview {
  sessionId: string;
  turnId: string;
  turnSequence: number;
  ledgerRevision: number;
  endpointUrl: string;
  model: string;
  provider: ModelProfile['provider'];
  isCleartextHttp: boolean;
  messages: PromptChatMessage[];
  sourceProse: string;
}

export const MEMORY_MARKER_UB = '\n<UB_MEMORY_V1>\n';
export const MEMORY_MARKER_YJ = '\n<YJ_MEMORY_V1>\n';
export const RECALL_MARKER_UB = '\n<UB_RECALL_V1>\n';
export const RECALL_MARKER_YJ = '\n<YJ_RECALL_V1>\n';

const ALL_MARKERS = [
  MEMORY_MARKER_UB,
  MEMORY_MARKER_YJ,
  RECALL_MARKER_UB,
  RECALL_MARKER_YJ,
];

const VALID_KINDS = new Set<MemoryFactKind>([
  'possession',
  'agreement',
  'knowledge',
  'location',
  'fact',
]);

const NEGATION_OR_HYPOTHETICAL_RE =
  /(?:没有|并未|未曾|拒绝|否认|怀疑|听说|据说|传言|传闻|仿佛|似乎|也许|或许|可能|假如|如果|若是|打算|准备|想要|差点|险些|假装|谎称)/;

const NEGATED_TRANSFER_RE =
  /(?:(?:并非|并不是)[^，,。！？；;\r\n]*?|从未|不曾|尚未|未能|没能|没|未|不)(?:真的|亲手|实际)*(?:把|拿着|从[^，,。！？；;\r\n]*手里接过|接过|收起|交给|还给|递给)/;

export function createEmptyMemoryLedger(): SessionMemoryLedger {
  return { revision: 0, turns: {} };
}

/**
 * Strips complete OR partial trailing `<UB_MEMORY_V1>` / `<YJ_MEMORY_V1>` / `<UB_RECALL_V1>`
 * markers during live SSE streaming so raw protocol tokens never flash in story prose.
 */
export function stripStreamingProtocolTail(rawText: string): string {
  let cutIndex = rawText.length;

  for (const marker of ALL_MARKERS) {
    const idx = rawText.indexOf(marker);
    if (idx !== -1 && idx < cutIndex) {
      cutIndex = idx;
    }
  }

  // Also check bare markers at start of string (without leading LF)
  for (const bare of ['<UB_MEMORY_V1>', '<YJ_MEMORY_V1>', '<UB_RECALL_V1>', '<YJ_RECALL_V1>']) {
    const idx = rawText.indexOf(bare);
    if (idx !== -1 && idx < cutIndex) {
      cutIndex = idx;
    }
  }

  // Guard partial trailing prefix like `\n<UB_MEM` during token-by-token streaming
  const candidate = rawText.slice(0, cutIndex);
  for (const marker of [...ALL_MARKERS, '<UB_MEMORY_V1>', '<YJ_MEMORY_V1>']) {
    const maxCheck = Math.min(marker.length - 1, candidate.length);
    for (let len = maxCheck; len >= 2; len -= 1) {
      if (candidate.endsWith(marker.slice(0, len))) {
        return candidate.slice(0, candidate.length - len);
      }
    }
  }

  return candidate;
}

/**
 * Splits a completed model response into visible prose, optional memory JSON block,
 * and optional recall clips JSON block.
 */
export function splitCompletedResponseProtocol(rawText: string): {
  visibleProse: string;
  memoryRaw: string | null;
  recallRaw: string | null;
} {
  const memMatch = /(?:^|\r?\n)<(?:UB|YJ)_MEMORY_V1>\r?\n([\s\S]*)$/.exec(rawText);
  if (!memMatch) {
    const recallOnly = /(?:^|\r?\n)<(?:UB|YJ)_RECALL_V1>\r?\n([\s\S]*)$/.exec(rawText);
    if (!recallOnly) {
      return { visibleProse: rawText, memoryRaw: null, recallRaw: null };
    }
    return {
      visibleProse: rawText.slice(0, recallOnly.index).trimEnd(),
      memoryRaw: null,
      recallRaw: recallOnly[1].trim(),
    };
  }

  const visibleProse = rawText.slice(0, memMatch.index).trimEnd();
  const tail = memMatch[1];
  const recallMatch = /(?:^|\r?\n)<(?:UB|YJ)_RECALL_V1>\r?\n([\s\S]*)$/.exec(tail);
  if (!recallMatch) {
    return {
      visibleProse,
      memoryRaw: tail.trim(),
      recallRaw: null,
    };
  }

  return {
    visibleProse,
    memoryRaw: tail.slice(0, recallMatch.index).trim(),
    recallRaw: recallMatch[1].trim(),
  };
}

/**
 * Strips `<think>...</think>`, fenced code/HTML blocks, and HTML comments so evidence
 * validation only matches genuine visible narrative prose.
 */
export function extractVisibleNarrativeProse(rawProse: string): string {
  return rawProse
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

/**
 * Removes text inside Chinese or ASCII quotation marks (`“...”`, `「...」`, `"..."`)
 * so unverified dialogue / hearsay inside speech quotes is not mistaken for narrator truth.
 */
function stripQuotedDialogue(prose: string): {
  outsideDialogue: string;
  hadQuotedDialogue: boolean;
  hadUnclosedQuote: boolean;
} {
  const pairs: Array<[string, string]> = [
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
    ['"', '"'],
  ];

  let out = '';
  let i = 0;
  let hadQuotedDialogue = false;
  let unclosed = false;

  while (i < prose.length) {
    const ch = prose[i];
    const pair = pairs.find(([open]) => open === ch);
    if (pair) {
      const closeIdx = prose.indexOf(pair[1], i + 1);
      if (closeIdx === -1) {
        unclosed = true;
        break;
      }
      hadQuotedDialogue = true;
      // Split across closed dialogue boundaries so adjacent narrator sentences stay intact
      out += '\n';
      i = closeIdx + 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return { outsideDialogue: out, hadQuotedDialogue, hadUnclosedQuote: unclosed };
}

/**
 * Deterministic slot key used to project the latest state of each tracked entity/item.
 */
export function memorySlotKey(fact: Pick<BranchMemoryFact, 'kind' | 'subject'>): string {
  return `${fact.kind}:${fact.subject.trim()}`;
}

type LocalFact = Pick<BranchMemoryFact, 'kind' | 'subject' | 'value'>;
const LOCAL_ACTION = /手里接过了?|还给了?|交给了?|递给了?|拿着|接过了?|收起了?|答应|(?:兑现|履行|违背|违反)了与|知道了?|得知了?|发现/;

function entity(text: string): boolean {
  if (/^【[^【】]+】$/.test(text)) return true;
  return /^[\p{L}\p{N}·_ -]+$/u.test(text) && !/或|随后|接着|然后|转身|却又|又把/.test(text);
}

function actor(text: string): boolean {
  if (!entity(text)) return false;
  if (text.startsWith('【')) return true;
  return !/(?:想|打算|将要|告诉|听到|相信|拒绝|不|没|未)$/.test(text);
}

// Match the verb before separating its operands. Repeated 把 or 从 in long
// passages must not cause backtracking through every possible pair of names.
// undefined means unrelated narration, null means the binding needs review.
function localClauseFact(clause: string): LocalFact | null | undefined {
  const action = LOCAL_ACTION.exec(clause);
  if (!action) return;
  const verb = action[0];
  const left = clause.slice(0, action.index).trim();
  const right = clause.slice(action.index + verb.length).trim();
  if (LOCAL_ACTION.test(right)) return null;

  if (verb.startsWith('手里')) {
    const from = left.indexOf('从');
    if (from < 1) return null;
    const receiver = left.slice(0, from).trim();
    const giver = left.slice(from + 1).trim();
    if (!actor(receiver) || !actor(giver) || receiver === giver || !entity(right)) return null;
    return { kind: 'possession', subject: right, value: receiver };
  }
  if (verb.includes('给')) {
    const marker = left.indexOf('把');
    if (marker < 1) return null;
    const giver = left.slice(0, marker).trim();
    const item = left.slice(marker + 1).trim();
    if (!actor(giver) || !entity(item) || !actor(right) || giver === right) return null;
    return { kind: 'possession', subject: item, value: right };
  }
  if (!actor(left) || !right) return null;
  if (verb === '答应') {
    // Require a boundary between the other party and the promise.
    const boundary = right.search(/在|明早|明天|明日|今晚|今夜/);
    if (boundary < 1) return null;
    const other = right.slice(0, boundary).trim();
    if (!actor(other) || left === other) return null;
    return { kind: 'agreement', subject: left + '与' + other + '的约定', value: '已约定：' + right.slice(boundary) };
  }
  if (verb.endsWith('了与')) {
    if (!right.endsWith('的约定')) return null;
    const other = right.slice(0, -'的约定'.length).trim();
    if (!actor(other) || left === other) return null;
    return { kind: 'agreement', subject: left + '与' + other + '的约定',
      value: /^(?:兑现|履行)/.test(verb) ? '已履行' : '已违背' };
  }
  if (/^(?:知道|得知|发现)/.test(verb)) {
    const at = right.indexOf('在');
    if (at < 1 || at === right.length - 1) return;
    return { kind: 'knowledge', subject: left + '知情', value: right };
  }
  if (!entity(right)) return null;
  return { kind: 'possession', subject: right, value: left };
}

/** Only bind complete clauses. Keep the original sentence as verbatim evidence. */
export function extractLocalDeterministicFacts(
  prose: string,
  turnId: string,
  turnSequence: number,
): { facts: BranchMemoryFact[]; hasAmbiguousContext: boolean; unresolvedBinding?: boolean } {
  const visible = extractVisibleNarrativeProse(prose);
  if (!visible) return { facts: [], hasAmbiguousContext: false };

  const { outsideDialogue, hadQuotedDialogue, hadUnclosedQuote } = stripQuotedDialogue(visible);
  if (hadUnclosedQuote) {
    return { facts: [], hasAmbiguousContext: true };
  }

  const slots = new Map<string, BranchMemoryFact | null>();
  let hasAmbiguousContext = hadQuotedDialogue;
  let unresolvedBinding = false;

  // Quoted dialogue was replaced by line breaks, so no sentence joins two
  // separated fragments into invented evidence.
  for (const text of outsideDialogue.split(/[\r\n]|(?<=[。！？!?])/)) {
    const sentence = text.trim();
    if (!sentence) continue;
    if (NEGATION_OR_HYPOTHETICAL_RE.test(sentence) || NEGATED_TRANSFER_RE.test(sentence)) {
      hasAmbiguousContext = true;
      continue;
    }

    for (const clause of sentence.split(/[，,；;。！？!?]/)) {
      const built = localClauseFact(clause);
      if (built === undefined) continue;
      if (built === null) {
        unresolvedBinding = true;
        continue;
      }
      const key = memorySlotKey(built);
      const previous = slots.get(key);
      if (previous !== undefined) {
        if (previous?.value !== built.value) {
          // Two different owners in one turn cannot be projected as a single
          // verified owner while the handover is still awaiting review.
          slots.set(key, null);
          unresolvedBinding = true;
        }
        continue;
      }
      slots.set(key, { ...built, evidence: sentence, turnId, turnSequence, source: 'local-recovery' });
    }
  }

  const facts = Array.from(slots.values()).filter((fact): fact is BranchMemoryFact => fact !== null);
  return { facts, hasAmbiguousContext: hasAmbiguousContext || unresolvedBinding, unresolvedBinding };
}

// A quoted substring can be verbatim yet omit the negation immediately before
// the action. Keep a separate affirmative occurrence of the same words valid.
function hasAffirmativeOccurrence(prose: string, evidence: string, item?: string): boolean {
  for (let at = prose.indexOf(evidence); at !== -1; at = prose.indexOf(evidence, at + 1)) {
    let start = at;
    while (start > 0 && !/[，,。！？!?；;：:\r\n]/.test(prose[start - 1])) start--;
    let prefix = prose.slice(start, at).trimEnd();
    if (item && prefix.endsWith(item)) prefix = prefix.slice(0, -item.length).trimEnd();
    if (/(?:没有|并未|未曾|从未|不曾|并非|并不是|尚未|没能|未能|否认|拒绝|听说|据说|传闻|假如|如果)(?:真的|亲手|实际|把|将)*$/.test(prefix)) continue;
    if (item && NEGATED_TRANSFER_RE.test(prefix + evidence)) continue;
    return true;
  }
  return false;
}

// Reject only an explicit giver claimed as the holder of that very item.
// Free-form descriptions, aliases and other kinds of fact remain untouched.
function reversesTransfer(evidence: string, subject: string, value: string): boolean {
  const clause = evidence.replace(/[。！!.]$/, '').trim();
  if (/[，,；;。！？!?：:\r\n]|随后|接着|之后|却又|又把|收回|拿回/.test(clause)) return false;
  const giving = value + '把' + subject;
  if (clause.startsWith(giving)) {
    const receiver = /^(?:还给|交给|递给)了?(.+)$/.exec(clause.slice(giving.length))?.[1];
    return !!receiver && receiver !== value;
  }
  for (const verb of ['接过', '接过了']) {
    const suffix = '从' + value + '手里' + verb + subject;
    if (!clause.endsWith(suffix)) continue;
    const receiver = clause.slice(0, -suffix.length);
    return !!receiver && receiver !== value;
  }
  return false;
}

/**
 * Validates model-supplied memory JSON strictly against the turn's visible prose:
 * - Every fact's `evidence` MUST appear verbatim inside `visibleProse`.
 * - Rejects malformed JSON, missing required fields, duplicate conflicting slots, or
 *   `[]` when local deterministic extraction proves an unambiguous state change occurred.
 */
export function validateModelMemoryPayload(options: {
  rawJson: string;
  visibleProse: string;
  turnId: string;
  turnSequence: number;
  source: 'inline-protocol' | 'remote-repair';
}): { ok: true; facts: BranchMemoryFact[] } | { ok: false; reason: string } {
  const { rawJson, visibleProse, turnId, turnSequence, source } = options;
  const cleanProse = extractVisibleNarrativeProse(visibleProse);
  const { outsideDialogue } = stripQuotedDialogue(cleanProse);

  let parsed: unknown;
  try {
    // Allow optional fenced ```json ... ``` wrapper from models during repair
    const stripped = rawJson
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    parsed = JSON.parse(stripped);
  } catch {
    return { ok: false, reason: '记忆整理 JSON 语法无效，已保留正文并记为待补记。' };
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, reason: '记忆整理结果不是 JSON 数组，已保留正文并记为待补记。' };
  }

  const facts: BranchMemoryFact[] = [];
  const seenSlots = new Set<string>();

  for (const item of parsed) {
    if (!item || typeof item !== 'object') {
      return { ok: false, reason: '记忆条目格式无效。' };
    }
    const obj = item as Record<string, unknown>;
    const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : 'fact';
    const kind: MemoryFactKind = VALID_KINDS.has(rawKind as MemoryFactKind)
      ? (rawKind as MemoryFactKind)
      : 'fact';
    const subject = typeof obj.subject === 'string' ? obj.subject.trim() : '';
    const value = typeof obj.value === 'string' ? obj.value.trim() : '';
    const evidence = typeof obj.evidence === 'string' ? obj.evidence.trim() : '';

    if (!subject || !value || !evidence) {
      return { ok: false, reason: '记忆条目缺少 subject / value / evidence 必填字段。' };
    }
    if (!cleanProse.includes(evidence)) {
      return {
        ok: false,
        reason: `引文证据未在正文逐字出现：「${evidence.slice(0, 28)}」`,
      };
    }
    if (!outsideDialogue.includes(evidence) && cleanProse.includes(evidence)) {
      return {
        ok: false,
        reason: `引文仅出现在人物对白引号内，不能直接入账为客观现状：「${evidence.slice(0, 28)}」`,
      };
    }
    if (NEGATION_OR_HYPOTHETICAL_RE.test(evidence) ||
        !hasAffirmativeOccurrence(outsideDialogue, evidence, kind === 'possession' ? subject : undefined)) {
      return {
        ok: false,
        reason: `引文含否定/传闻/假设措辞，不能直接记为既成事实：「${evidence.slice(0, 28)}」`,
      };
    }
    if (kind === 'possession' && reversesTransfer(evidence, subject, value)) {
      return { ok: false, reason: '物品归属与引文中的交接方向相反，已保留原文待核对。' };
    }

    const slot = `${kind}:${subject}`;
    if (seenSlots.has(slot)) {
      return { ok: false, reason: `同一幕对槽位「${slot}」出现冲突重复记录。` };
    }
    seenSlots.add(slot);

    facts.push({
      kind,
      subject,
      value,
      evidence,
      turnId,
      turnSequence,
      source,
    });
  }

  // Guard against silent omission: if model claims `[]` while local deterministic grammar clearly proves a fact
  if (facts.length === 0) {
    const localCheck = extractLocalDeterministicFacts(cleanProse, turnId, turnSequence);
    if (localCheck.facts.length > 0) {
      return {
        ok: false,
        reason: `模型返回空记忆数组，但正文包含明确事实变化（如：${localCheck.facts[0].subject} → ${localCheck.facts[0].value}）。`,
      };
    }
  }

  return { ok: true, facts };
}

/**
 * Validates optional `<UB_RECALL_V1>` / `<YJ_RECALL_V1>` recall clips strictly against visible prose.
 * Invalid clips are safely ignored without failing the turn.
 */
export function validateRecallClipsPayload(
  rawJson: string | null,
  visibleProse: string,
  turnId: string,
  turnSequence: number,
): BranchRecallClip[] {
  if (!rawJson) return [];
  const cleanProse = extractVisibleNarrativeProse(visibleProse);
  let parsed: unknown;
  try {
    const stripped = rawJson
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    parsed = JSON.parse(stripped);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const clips: BranchRecallClip[] = [];
  const seen = new Set<string>();
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const entity = typeof obj.entity === 'string' ? obj.entity.trim() : '';
    const quote = typeof obj.quote === 'string' ? obj.quote.trim() : '';
    if (entity.length < 2 || quote.length < 3) continue;
    if (!quote.includes(entity) || !cleanProse.includes(quote)) continue;
    const key = `${entity}::${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clips.push({ entity, quote, turnId, turnSequence });
  }
  return clips;
}

/**
 * Processes a newly completed assistant turn into a derived `TurnMemoryRecord`.
 * Never mutates the saved prose.
 */
export function evaluateTurnMemory(options: {
  rawResponse: string;
  turnId: string;
  turnSequence: number;
  /**
   * Built-in Unbound preset expects `<UB_MEMORY_V1>` tails and flags ambiguous missing tails
   * as `pending`. Third-party SillyTavern presets never emit `<UB_MEMORY_V1>`, so passing
   * `expectProtocolTail: false` archives verified local facts cleanly as `done` without
   * creating perpetual red `待补记` badges.
   */
  expectProtocolTail?: boolean;
}): { visibleProse: string; record: TurnMemoryRecord } {
  const { rawResponse, turnId, turnSequence, expectProtocolTail = true } = options;
  const split = splitCompletedResponseProtocol(rawResponse);
  const visibleProse = split.visibleProse;
  const recallClips = validateRecallClipsPayload(
    split.recallRaw,
    visibleProse,
    turnId,
    turnSequence,
  );
  const now = Date.now();

  if (split.memoryRaw !== null) {
    const validated = validateModelMemoryPayload({
      rawJson: split.memoryRaw,
      visibleProse,
      turnId,
      turnSequence,
      source: 'inline-protocol',
    });
    if (validated.ok) {
      return {
        visibleProse,
        record: {
          turnId,
          turnSequence,
          status: 'done',
          facts: validated.facts,
          recallClips,
          updatedAt: now,
        },
      };
    }

    // Protocol failed -> keep prose intact, compute read-only partial facts for next prompt, stay `pending`
    const localPartial = extractLocalDeterministicFacts(visibleProse, turnId, turnSequence);
    return {
      visibleProse,
      record: {
        turnId,
        turnSequence,
        status: 'pending',
        facts: [],
        partialFacts: localPartial.facts.length > 0 ? localPartial.facts : undefined,
        recallClips,
        failureReason: validated.reason,
        updatedAt: now,
      },
    };
  }

  // No inline protocol emitted -> try conservative local extraction
  const local = extractLocalDeterministicFacts(visibleProse, turnId, turnSequence);
  if (!expectProtocolTail) {
    return {
      visibleProse,
      record: {
        turnId,
        turnSequence,
        status: 'done',
        facts: local.facts.map((f) => ({ ...f, source: 'local-recovery' })),
        recallClips,
        updatedAt: now,
      },
    };
  }

  if (local.facts.length > 0 && !local.hasAmbiguousContext) {
    return {
      visibleProse,
      record: {
        turnId,
        turnSequence,
        status: 'done',
        facts: local.facts,
        recallClips,
        updatedAt: now,
      },
    };
  }

  // Mixed turn (deterministic fact + dialogue/hearsay) -> stay pending while keeping verified partialFacts
  if (local.unresolvedBinding || (local.facts.length > 0 && local.hasAmbiguousContext)) {
    return {
      visibleProse,
      record: {
        turnId,
        turnSequence,
        status: 'pending',
        facts: [],
        partialFacts: local.facts.length ? local.facts : undefined,
        recallClips,
        failureReason: local.unresolvedBinding
          ? '原文中的人物、物品或行动关系尚需核对，待确认补记。'
          : '本幕同时包含已核实事实与未核实传闻/对白，待确认补记。',
        updatedAt: now,
      },
    };
  }

  return {
    visibleProse,
    record: {
      turnId,
      turnSequence,
      status: 'done',
      facts: [],
      recallClips,
      updatedAt: now,
    },
  };
}

/**
 * Commits a `TurnMemoryRecord` into a ledger immutably and bumps `revision`.
 */
export function upsertTurnMemoryRecord(
  ledger: SessionMemoryLedger | undefined,
  record: TurnMemoryRecord,
): SessionMemoryLedger {
  const base = ledger ?? createEmptyMemoryLedger();
  return {
    revision: base.revision + 1,
    turns: {
      ...base.turns,
      [record.turnId]: record,
    },
  };
}

/**
 * Attempts free local-only recovery for `pending` turns in a session ledger.
 * Only closes a `pending` turn if local deterministic extraction produces unambiguous facts
 * with zero ambiguous hearsay/dialogue context. Never closes mixed turns silently.
 */
export function recoverPendingTurnsLocally(
  ledger: SessionMemoryLedger | undefined,
  messages: ChatTurnMessage[],
): { ledger: SessionMemoryLedger; recoveredCount: number } {
  const base = ledger ?? createEmptyMemoryLedger();
  const msgById = new Map(messages.map((m) => [m.id, m]));
  let nextLedger = base;
  let recoveredCount = 0;

  for (const rec of Object.values(base.turns)) {
    if (rec.status !== 'pending') continue;
    const msg = msgById.get(rec.turnId);
    if (!msg) continue;
    const local = extractLocalDeterministicFacts(msg.content, rec.turnId, rec.turnSequence);
    if (local.facts.length > 0 && !local.hasAmbiguousContext) {
      nextLedger = upsertTurnMemoryRecord(nextLedger, {
        ...rec,
        status: 'done',
        facts: local.facts,
        partialFacts: undefined,
        failureReason: undefined,
        updatedAt: Date.now(),
      });
      recoveredCount += 1;
    }
  }

  return { ledger: nextLedger, recoveredCount };
}

/**
 * Quietly archives legacy `pending` turns (e.g., turns recorded under third-party presets
 * before `expectProtocolTail: false` existed) using their verified `partialFacts` or local
 * deterministic facts, marking them `done` so stale red badges can be cleared safely.
 */
export function markPendingTurnsLocallySettled(
  ledger: SessionMemoryLedger | undefined,
  messages: ChatTurnMessage[],
): { ledger: SessionMemoryLedger; settledCount: number } {
  const base = ledger ?? createEmptyMemoryLedger();
  const msgById = new Map(messages.map((m) => [m.id, m]));
  let nextLedger = base;
  let settledCount = 0;

  for (const rec of Object.values(base.turns)) {
    if (rec.status !== 'pending') continue;
    const msg = msgById.get(rec.turnId);
    const localFacts = msg
      ? extractLocalDeterministicFacts(msg.content, rec.turnId, rec.turnSequence).facts
      : [];
    const settledFacts =
      rec.facts.length > 0
        ? rec.facts
        : rec.partialFacts && rec.partialFacts.length > 0
          ? rec.partialFacts
          : localFacts;
    nextLedger = upsertTurnMemoryRecord(nextLedger, {
      ...rec,
      status: 'done',
      facts: settledFacts.map((f) => ({ ...f, source: f.source ?? 'local-recovery' })),
      partialFacts: undefined,
      failureReason: undefined,
      updatedAt: Date.now(),
    });
    settledCount += 1;
  }

  return { ledger: nextLedger, settledCount };
}

/**
 * Projects current branch state strictly by original `turnSequence` ascending (NOT repair time!).
 * Pending turns with `partialFacts` can project newer facts for the next prompt without closing `pending`.
 */
export function projectBranchMemoryState(
  ledger: SessionMemoryLedger | undefined,
): ProjectedMemoryState {
  if (!ledger) {
    return {
      currentFacts: [],
      historicalFacts: [],
      pendingRecords: [],
      allRecallClips: [],
    };
  }

  const ordered = Object.values(ledger.turns).sort((a, b) => a.turnSequence - b.turnSequence);
  const slotMap = new Map<string, BranchMemoryFact>();
  const historicalFacts: BranchMemoryFact[] = [];
  const pendingRecords: TurnMemoryRecord[] = [];
  const allRecallClips: BranchRecallClip[] = [];

  for (const rec of ordered) {
    if (rec.status === 'pending') {
      pendingRecords.push(rec);
    }
    if (rec.recallClips.length > 0) {
      allRecallClips.push(...rec.recallClips);
    }

    const effectiveFacts =
      rec.status === 'done' ? rec.facts : (rec.partialFacts ?? []);

    for (const fact of effectiveFacts) {
      const slot = memorySlotKey(fact);
      const prev = slotMap.get(slot);
      if (prev) {
        historicalFacts.push(prev);
      }
      slotMap.set(slot, fact);
    }
  }

  const currentFacts = [...slotMap.entries()].map(([slotKey, fact]) => ({ slotKey, fact }));

  return {
    currentFacts,
    historicalFacts,
    pendingRecords,
    allRecallClips,
  };
}

/**
 * Slices a parent session's memory ledger strictly to `turnIdsToKeep` (for non-destructive forking).
 */
export function sliceMemoryLedgerForFork(
  ledger: SessionMemoryLedger | undefined,
  keptTurnIds: Set<string>,
): SessionMemoryLedger {
  if (!ledger) return createEmptyMemoryLedger();
  const nextTurns: Record<string, TurnMemoryRecord> = {};
  for (const [turnId, rec] of Object.entries(ledger.turns)) {
    if (keptTurnIds.has(turnId)) {
      nextTurns[turnId] = {
        ...rec,
        facts: rec.facts.map((f) => ({ ...f })),
        partialFacts: rec.partialFacts?.map((f) => ({ ...f })),
        recallClips: rec.recallClips.map((c) => ({ ...c })),
      };
    }
  }
  return {
    revision: ledger.revision,
    turns: nextTurns,
  };
}

/**
 * Formats projected branch memory + older historical transfers + out-of-window pending prose
 * fallback for prompt assembly.
 */
export function formatMemoryLedgerPromptBlock(
  ledger: SessionMemoryLedger | undefined,
  history: ChatTurnMessage[],
  recentWindowCount = 8,
  options?: { skipCurrentFacts?: boolean },
): string {
  const projected = projectBranchMemoryState(ledger);
  const sections: string[] = [];

  if (!options?.skipCurrentFacts && projected.currentFacts.length > 0) {
    const lines = projected.currentFacts.map(
      ({ fact }) =>
        `- [${fact.kind}] ${fact.subject}：${fact.value}（第${fact.turnSequence}幕，证据：「${fact.evidence}」）`,
    );
    sections.push(`【本分支当前已核实事实（按原幕次投影，优先于旧历史）】\n${lines.join('\n')}`);
  }

  if (projected.historicalFacts.length > 0) {
    const lines = projected.historicalFacts.map(
      (f) =>
        `- [历史变更 · 第${f.turnSequence}幕] ${f.subject} 曾为 ${f.value}（旧证据：「${f.evidence}」）`,
    );
    sections.push(
      `【本分支历史变更记录（已被后续幕次覆盖，仅供回引，不可当作现状）】\n${lines.join('\n')}`,
    );
  }

  // Fallback: pending turns that moved outside the recent turn window keep their prose visible
  if (projected.pendingRecords.length > 0 && history.length > recentWindowCount) {
    const recentIds = new Set(history.slice(-recentWindowCount).map((m) => m.id));
    const msgById = new Map(history.map((m) => [m.id, m]));
    const fallbackLines: string[] = [];
    for (const pending of projected.pendingRecords) {
      if (recentIds.has(pending.turnId)) continue;
      const msg = msgById.get(pending.turnId);
      if (!msg?.content.trim()) continue;
      fallbackLines.push(`- 第${pending.turnSequence}幕（待补记原文）：${msg.content.trim()}`);
    }
    if (fallbackLines.length > 0) {
      sections.push(`【待整理旧幕原文回退】\n${fallbackLines.join('\n')}`);
    }
  }

  return sections.join('\n\n').trim();
}

export const INLINE_MEMORY_PROTOCOL_INSTRUCTION = [
  '【可选：本分支连续记忆记账协议】',
  '完成剧情正文后，如本幕发生了明确的物品归属变化、约定成立/履行/违背、关键知情或地点变动，可在正文末尾另起一行输出分隔标记 <UB_MEMORY_V1> 并换行附严格 JSON 数组，例如：',
  '<UB_MEMORY_V1>',
  '[{"kind":"possession","subject":"铜钥匙","value":"阿宁","evidence":"阿宁从我手里接过铜钥匙。"}]',
  '规则：kind 仅限 possession / agreement / knowledge / location / fact；evidence 必须是从上面叙述正文中逐字照抄的肯定整句（不可抄对白引号内传闻、不可含否定或猜测）。无明确变动可省略该段。',
].join('\n');

/**
 * Builds a transparent, user-reviewable remote memory repair preview for a single turn.
 * Never sends any network request on its own.
 */
export function buildMemoryRepairPreview(options: {
  sessionId: string;
  turn: ChatTurnMessage;
  turnSequence: number;
  ledgerRevision: number;
  profile: ModelProfile;
}): MemoryRepairPreview {
  const { sessionId, turn, turnSequence, ledgerRevision, profile } = options;
  const norm = normalizeEndpointUrl(profile.baseUrl);
  const endpointUrl = norm.ok ? norm.endpoint.baseUrl : profile.baseUrl;
  const isCleartextHttp = norm.ok ? norm.endpoint.scheme === 'http' : endpointUrl.startsWith('http://');
  const sourceProse = extractVisibleNarrativeProse(turn.content);

  const messages: PromptChatMessage[] = [
    {
      role: 'system',
      content: [
        '你是严格忠实于原文的故事场记校验器。',
        '请只根据下面提供的单幕正文，提取明确的既成事实变化，并输出严格 JSON 数组（不要输出任何解释或多余文字）。',
        '每条字段：{"kind":"possession|agreement|knowledge|location|fact","subject":"主体/物品","value":"当前归属或状态","evidence":"从正文逐字照抄的肯定叙述整句"}。',
        '禁止编造、禁止采纳引号内人物传闻或否定/猜测句；若正文确无明确变化，输出 []。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `【第 ${turnSequence} 幕正文】\n${sourceProse}`,
    },
  ];

  return {
    sessionId,
    turnId: turn.id,
    turnSequence,
    ledgerRevision,
    endpointUrl,
    model: profile.model,
    provider: profile.provider,
    isCleartextHttp,
    messages,
    sourceProse,
  };
}
