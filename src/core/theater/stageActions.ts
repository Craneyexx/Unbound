import type { PromptChatMessage } from '@core/ai/client.js';
import { deriveGeminiStreamUrl } from '@core/ai/client.js';
import type { ModelProfile } from '@core/ai/modelProfiles.js';
import { deriveOpenAIChatUrl } from '@core/net/endpointPolicy.js';
import {
  buildMemoryRepairPreview,
  evaluateTurnMemory,
  extractVisibleNarrativeProse,
  upsertTurnMemoryRecord,
  type TurnMemoryRecord,
} from './memoryLedger.js';
import { extractTurnSegments } from './frontendCardDetector.js';
import type { TheaterSession } from './sessionStore.js';

export function chatEndpoint(profile: ModelProfile) {
  return profile.provider === 'gemini'
    ? deriveGeminiStreamUrl(profile.baseUrl, profile.model)
    : deriveOpenAIChatUrl(profile.baseUrl);
}

export function visibleText(content: string) {
  return extractVisibleNarrativeProse(
    extractTurnSegments(content)
      .filter((s) => s.kind === 'prose')
      .map((s) => s.text)
      .join('\n'),
  )
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
}

export function suggestionMessages(session: TheaterSession): PromptChatMessage[] {
  const last = [...session.messages].reverse().find((m) => m.role === 'assistant');
  return [
    {
      role: 'system',
      content:
        '请为当前玩家拟几种不同的下一步行动。每项是一句能直接说出的话或做出的动作。仅根据下文已揭晓的线索，不将传闻当事实，不代写行动结果。只输出由非空单行字符串组成的 JSON 数组。',
    },
    {
      role: 'user',
      content:
        '玩家：' +
        session.userName +
        '\n当前情境：' +
        (last ? visibleText(last.content) : session.characterName),
    },
  ];
}

export function parseSuggestedActions(raw: string): string[] {
  const clean = raw
    .trim()
    .replace(/^~~~(?:json)?\s*|~~~$/gi, '')
    .replace(/^\x60{3}(?:json)?\s*|\x60{3}$/gi, '')
    .trim();
  let choices: unknown[];
  try {
    const data = JSON.parse(clean);
    const payload = Array.isArray(data) ? data : (data?.choices ?? data?.suggestions);
    choices = Array.isArray(payload) ? payload : [];
  } catch {
    if (/^[\[{]/.test(clean)) return [];
    choices = clean.split(/\r?\n/).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.、)）])\s*/, ''));
  }
  return Array.from(
    new Set(
      choices
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter((x) => x && !/[\r\n]/.test(x)),
    ),
  );
}

export function makeRepairSnapshot(session: TheaterSession, id: string, profile: ModelProfile) {
  const rec = session.memoryLedger?.turns[id];
  const turn = session.messages.find((m) => m.id === id);
  if (!turn || rec?.status !== 'pending') return null;
  const preview = buildMemoryRepairPreview({
    sessionId: session.id,
    turn: { ...turn, content: visibleText(turn.content) },
    turnSequence: rec.turnSequence,
    profile,
    ledgerRevision: session.memoryLedger!.revision,
  });
  return {
    ...preview,
    endpointUrl: chatEndpoint(profile),
    profileId: profile.id,
    original: turn.content,
    swipe: turn.swipeIndex,
  };
}
export type RepairSnapshot = NonNullable<ReturnType<typeof makeRepairSnapshot>>;
export function matchesRepair(p: RepairSnapshot, s: TheaterSession, profile: ModelProfile) {
  const turn = s.messages.find((m) => m.id === p.turnId);
  return (
    p.sessionId === s.id &&
    p.profileId === profile.id &&
    profile.enabled &&
    p.endpointUrl === chatEndpoint(profile) &&
    p.model === profile.model &&
    p.provider === profile.provider &&
    s.memoryLedger?.revision === p.ledgerRevision &&
    s.memoryLedger.turns[p.turnId]?.status === 'pending' &&
    turn?.content === p.original &&
    turn.swipeIndex === p.swipe
  );
}

function renumber(record: TurnMemoryRecord, turnSequence: number): TurnMemoryRecord {
  if (turnSequence === record.turnSequence) return record;
  return {
    ...record,
    turnSequence,
    facts: record.facts.map((f) => ({ ...f, turnSequence })),
    partialFacts: record.partialFacts?.map((f) => ({ ...f, turnSequence })),
    recallClips: record.recallClips.map((q) => ({ ...q, turnSequence })),
  };
}

// Explicitly editing a variable claims it even when the new value happens
// to match another opening. Keep this private ownership information on the turn.
export function withEditedVariables(
  session: TheaterSession,
  localVars: Record<string, string>,
  keys: string[],
): TheaterSession {
  let messages = session.messages;
  for (const [i, turn] of session.messages.entries()) {
    if (!turn.openingVariables) continue;
    const claimed = keys.filter(
      (k) =>
        !turn.openingVariableOverrides?.includes(k) &&
        turn.openingVariables!.some((row) => Object.prototype.hasOwnProperty.call(row, k)),
    );
    if (!claimed.length) continue;
    if (messages === session.messages) messages = messages.slice();
    messages[i] = {
      ...turn,
      openingVariableOverrides: [
        ...new Set([...(turn.openingVariableOverrides ?? []), ...claimed]),
      ],
    };
  }
  return { ...session, localVars, messages };
}

// Variables set by an opening belong to that variant. A later edit or model
// update wins over the original value, including a deliberate deletion.
function selectOpeningVariables(
  session: TheaterSession,
  turn: TheaterSession['messages'][number],
  index: number,
) {
  const snapshots = turn.openingVariables;
  if (!snapshots || index === turn.swipeIndex)
    return { vars: session.localVars, overrides: turn.openingVariableOverrides };
  const before = snapshots[turn.swipeIndex] ?? {};
  const after = snapshots[index] ?? {};
  const vars = { ...session.localVars };
  const overrides = new Set(turn.openingVariableOverrides);
  const read = (source: Record<string, string>, key: string) =>
    Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (overrides.has(key)) continue;
    if (read(vars, key) !== read(before, key)) {
      overrides.add(key);
      continue;
    }
    const value = read(after, key);
    if (value === undefined) delete vars[key];
    else
      Object.defineProperty(vars, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
  }
  return { vars, overrides: overrides.size ? [...overrides] : undefined };
}

// Keep verified records with their own swipe. The active ledger must always
// describe exactly the prose selected on stage, even after a reload or a fork.
export function changeTurn(
  s: TheaterSession,
  id: string,
  change:
    | { swipe: number }
    | { edit: string }
    | { delete: true }
    | {
        append: string;
        reasoning?: string;
        record?: TurnMemoryRecord;
        speakerCastId?: string;
        speakerName?: string;
      },
): TheaterSession {
  const index = s.messages.findIndex((m) => m.id === id);
  if (index < 0) return s;
  const old = s.messages[index];
  if (
    ('edit' in change && change.edit === old.content) ||
    ('swipe' in change && change.swipe === old.swipeIndex)
  )
    return s;
  const messages = [...s.messages];
  const history = { ...s.candidateHistory };
  const ledger = s.memoryLedger;
  const base = { ...s, messages, candidateHistory: history, polishedRecap: undefined };
  if ('delete' in change) {
    base.localVars = selectOpeningVariables(s, old, -1).vars;
    delete history[id];
    messages.splice(index, 1);
    if (!ledger) return base;
    const turns: Record<string, TurnMemoryRecord> = {};
    messages.forEach((m, i) => {
      const rec = ledger.turns[m.id];
      if (rec) turns[m.id] = renumber(rec, i + 1);
    });
    return { ...base, memoryLedger: { revision: ledger.revision + 1, turns } };
  }
  const swipes = [...old.swipes];
  if ('append' in change) swipes.push(change.append);
  const selected =
    'append' in change ? swipes.length - 1 : 'swipe' in change ? change.swipe : old.swipeIndex;
  if (swipes[selected] === undefined) return s;
  const opening = selectOpeningVariables(s, old, selected);
  base.localVars = opening.vars;
  const snapshots = { ...history[id] };
  if (selected !== old.swipeIndex)
    snapshots[old.swipeIndex] = {
      memory: ledger?.turns[id],
      reasoning: old.reasoning,
      speakerCastId: old.speakerCastId,
      speakerName: old.name,
    };
  if ('edit' in change) swipes[selected] = change.edit;
  const reasoning =
    'append' in change
      ? change.reasoning
      : 'edit' in change
        ? old.reasoning
        : snapshots[selected]?.reasoning;
  const content = swipes[selected];
  const previous = 'swipe' in change ? snapshots[selected] : undefined;
  const name =
    'append' in change ? (change.speakerName ?? old.name) : (previous?.speakerName ?? old.name);
  const speakerCastId =
    'append' in change
      ? (change.speakerCastId ?? old.speakerCastId)
      : previous?.speakerName !== undefined
        ? previous.speakerCastId
        : old.speakerCastId;
  if ('append' in change && (name !== old.name || speakerCastId !== old.speakerCastId)) {
    // An imported alternative may never have been opened, so it has no
    // snapshot yet. Record its original byline before changing the speaker.
    old.swipes.forEach((_, i) => {
      if (snapshots[i]?.speakerName === undefined) {
        snapshots[i] = { ...snapshots[i], speakerCastId: old.speakerCastId, speakerName: old.name };
      }
    });
  }
  messages[index] = {
    ...old,
    ...(opening.overrides && { openingVariableOverrides: opening.overrides }),
    content,
    swipeIndex: selected,
    swipes,
    reasoning,
    name,
    speakerCastId,
  };
  const memoryEnabled = !s.pureTavernMode && s.enableMemoryLedger !== false;
  const memory =
    'swipe' in change
      ? snapshots[selected]?.memory
      : 'append' in change && memoryEnabled
        ? change.record
        : undefined;
  delete snapshots[selected];
  history[id] = snapshots;
  if (old.role !== 'assistant') return base;
  // Disabling collection still allows a previous swipe to restore its own
  // evidence. A new or edited swipe must never inherit the old prose's facts.
  if (!memoryEnabled && !memory) {
    if (!ledger?.turns[id]) return base;
    const turns = { ...ledger.turns };
    delete turns[id];
    return { ...base, memoryLedger: { revision: ledger.revision + 1, turns } };
  }
  const replacement = memory
    ? renumber(memory, index + 1)
    : evaluateTurnMemory({ rawResponse: content, turnId: id, turnSequence: index + 1 }).record;
  return { ...base, memoryLedger: upsertTurnMemoryRecord(ledger, replacement) };
}
