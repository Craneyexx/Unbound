import { useLayoutEffect, useRef, useState } from 'react';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import { usesChatHistory } from '@core/tavern/promptLayout.js';
import { usesWorldBook } from '@core/theater/sessionStore.js';
import { chatProfiles } from '@core/ai/modelProfiles.js';
import { readEpubCanonChunks } from '@ui/tavern/readCanon.js';
import { assembleWithRecall } from '@core/theater/semanticRecall.js';
import { assembleTheaterPrompt, type AssemblePromptInput } from '@core/theater/promptAssembler.js';
import { buildSpoilerSafeTxtChunks, type CanonPassageChunk } from '@core/theater/canonRecall.js';
import { parseCanonTxt } from '@core/theater/canonDistiller.js';
import {
  advanceFateMomentum,
  createInitialFateMomentum,
  DEFAULT_FATE_DICE_CONFIG,
  isTrivialRoutineAction,
  rollInlineFateOutcome,
  type FateRollOutcome,
} from '@core/theater/fateDice.js';
import { getPresentCastMembers } from '@core/theater/groupTheater.js';
import { splitInlineThinkTags } from '@core/theater/frontendCardDetector.js';
import {
  evaluateTurnMemory,
  splitCompletedResponseProtocol,
  sliceMemoryLedgerForFork,
  stripStreamingProtocolTail,
  upsertTurnMemoryRecord,
} from '@core/theater/memoryLedger.js';
import { changeTurn } from '@core/theater/stageActions.js';
import type { DataBankDocument } from '@core/theater/dataBankAndRecap.js';
import type { TheaterViewProps } from './TheaterView.js';
import { StageRequestError, useStageRequest } from './useStageRequest.js';

export function useStageDraft(
  app: TheaterViewProps,
  s: TheaterSession | null,
  notice: (s: string) => void,
) {
  const key = s?.id ?? '@opening';
  const keyRef = useRef(key);
  keyRef.current = key;
  const edits = useRef(new Map<string, number>());
  const version = edits.current.get(key) ?? 0;
  const [value, setValue] = useState<{ id: string; text: string }>();
  useLayoutEffect(() => {
    let active = true;
    void app.workspace.readDraft(key).then(
      (text) => {
        if (active && keyRef.current === key) setValue({ id: key, text });
      },
      () => {
        if (active && keyRef.current === key) {
          notice('草稿读取失败，请重新进入本局，原稿仍在本机。');
        }
      },
    );
    return () => {
      active = false;
    };
  }, [app.workspace, key]);
  const writeForKey = (targetKey: string, text: string) => {
    edits.current.set(targetKey, (edits.current.get(targetKey) ?? 0) + 1);
    setValue((prev) => (keyRef.current === targetKey ? { id: targetKey, text } : prev));
    void app.workspace
      .writeDraft(targetKey, text)
      .catch(() => notice('草稿暂未保存，请复制保留并检查本机空间。'));
  };
  const setDraft = (text: string) => {
    writeForKey(key, text);
  };
  const clearSubmitted = () => {
    if ((edits.current.get(key) ?? 0) === version) {
      writeForKey(key, '');
    }
  };
  return {
    draft: value?.id === key ? value.text : '',
    ready: value?.id === key,
    setDraft,
    clearSubmitted,
  };
}

// The promise only resolves to log success and never holds model credentials.
export type UnsavedTurn = {
  base: TheaterSession;
  next: TheaterSession;
  content: string;
  turnId: string;
  turnSequence: number;
  rawResponse: string;
  memoryEnabled: boolean;
  logged: Promise<boolean>;
  globalVarsPatch?: Record<string, string>;
};

type Operation = { sessionId?: string; cancel?: () => void; vectorSent?: boolean };

export function useNarration(
  app: TheaterViewProps,
  session: TheaterSession | null,
  readDocs: () => Promise<DataBankDocument[]>,
  notice: (s: string) => void,
) {
  const { bookStore, books, onSaveSession } = app;
  const api = useStageRequest({ ...app, http: app.runtime.http });
  const [pending, setPending] = useState<ChatTurnMessage>();
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [retryError, setRetryError] = useState('');
  const operation = useRef<Operation | null>(null);
  const canonCache = useRef<{ key: string; chunks: CanonPassageChunk[] } | null>(null);
  async function canon(s: TheaterSession, current: () => boolean) {
    if (!s.canon || s.pureTavernMode || s.enableCanonRecall === false) return;
    const book = books.find((b) => b.id === s.canon!.bookId);
    if (!book) return;
    const encoding = s.canon.encoding ?? book.encoding;
    const key = JSON.stringify([
      book.id, encoding, s.canon.chapterIndex, s.canon.readAnchor, s.canon.openingAnchor,
    ]);
    if (canonCache.current?.key === key) return canonCache.current.chunks;
    const bytes = await bookStore.readBookBytes(book);
    if (!bytes) return;
    const chunks = book.format === 'txt'
      ? buildSpoilerSafeTxtChunks(parseCanonTxt(bytes, encoding), s.canon)
      : await readEpubCanonChunks(bytes, s.canon, current);
    if (!current()) return;
    canonCache.current = { key, chunks };
    return chunks;
  }
  useLayoutEffect(() => {
    const current = operation.current;
    if (current && current.sessionId !== session?.id) {
      current.cancel?.();
      operation.current = null;
      api.cancel();
      setPending(undefined);
      setBusy(false);
      setCommitting(false);
    }
    setRetryError('');
  }, [session?.id]);
  useLayoutEffect(
    () => () => {
      operation.current?.cancel?.();
      operation.current = null;
    },
    [],
  );
  // Only the first write is retried. If it commits, a failure in derived
  // memory, variables or logs must never cause another model request.
  async function persist(turn: UnsavedTurn, token: Operation, retry = false) {
    const { base, next, turnId, turnSequence, memoryEnabled, rawResponse, globalVarsPatch } = turn;
    const current = () => operation.current === token;
    try {
      await onSaveSession(next, base);
    } catch {
      app.rememberTurn(base.id, turn);
      if (current()) {
        notice('');
        if (retry) setRetryError('仍未能保存，请检查本机空间，或先复制正文。');
      }
      return;
    }
    if (retry) app.rememberTurn(base.id, null);
    try {
      let needsRepair = false;
      if (memoryEnabled) {
        const { record } = evaluateTurnMemory({ turnId, turnSequence, rawResponse });
        needsRepair = record.status === 'pending';
        await onSaveSession(
          { ...next, memoryLedger: upsertTurnMemoryRecord(next.memoryLedger, record) },
          next,
        );
      }
      if (globalVarsPatch && Object.keys(globalVarsPatch).length > 0) {
        const latestGlobal = await app.workspace.getGlobalVars().catch(() => app.globalVars);
        await app.onSaveGlobalVars({ ...latestGlobal, ...globalVarsPatch });
      }
      const logged = await turn.logged;
      if (current())
        notice(
          !logged ? '正文已保存，日志写入失败。' : needsRepair ? '正文已保存 · 记忆待补记' : '',
        );
    } catch {
      if (current()) notice('正文已保存，衍生记录未能同步。请检查本机空间。');
    }
  }
  const retry = async () => {
    const turn = app.recovery;
    if (operation.current || !session || !turn || turn.base.id !== session.id) return;
    const token = { sessionId: session.id };
    operation.current = token;
    setBusy(true);
    setCommitting(true);
    setRetryError('');
    try {
      const latest = await app.workspace.settleSession(session);
      if (operation.current !== token) return;
      if (
        latest.messages !== turn.base.messages &&
        JSON.stringify(latest.messages) !== JSON.stringify(turn.base.messages)
      ) {
        setRetryError('本局正文已有变化。为保留新内容，请先复制这份回复。');
        return;
      }
      await persist(turn, token, true);
    } catch {
      if (operation.current === token) setRetryError('本局读取失败，请先复制这份回复。');
    } finally {
      if (operation.current === token) {
        operation.current = null;
        setCommitting(false);
        setBusy(false);
      }
    }
  };
  const discard = () => {
    if (!app.recovery || operation.current) return;
    app.rememberTurn(app.recovery.base.id, null);
    setRetryError('');
  };

  const abort = () => {
    if (committing) return;
    const job = operation.current;
    job?.cancel?.();
    operation.current = null;
    api.cancel();
    setPending(undefined);
    setBusy(false);
    notice('已停止，原行动与已保存的正文均已保留。' + (job?.vectorSent ? '向量检索已交给服务，可能计费。' : ''));
  };
  async function generate(
    options:
      | {
          text: string;
          onSaved: () => void;
          preRolledOutcome?: FateRollOutcome | null;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        }
      | {
          target: ChatTurnMessage;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        }
      | {
          resume: true;
          onFateRolled?: (outcome: FateRollOutcome, source: 'auto' | 'manual') => void;
        },
  ) {
    if (operation.current || app.recovery) return;
    if (app.workshopChange) {
      notice('工坊资料尚未更新，未发出请求。请重读后再续写。');
      return;
    }
    const enabled = chatProfiles(app.profiles);
    if (!enabled.length) {
      notice('请先在设置中启用模型，未发出请求。');
      return;
    }
    const token: Operation = { sessionId: session?.id };
    operation.current = token;
    const current = () => operation.current === token;
    setBusy(true);
    notice('准备本幕…');
    let frame = 0,
      sent = false;
    try {
      if ('text' in options) setCommitting(true);
      const {fallback} = await app.profileStore.getAssistance();
      if (!current()) return;
      const profiles = fallback ? enabled : [enabled[0]];
      const initial = session
        ? await app.workspace.settleSession(session)
        : await app.onCreateFreeSession(
            'text' in options ? { draft: options.text, send: true } : undefined,
          );
      if (!current()) return;
      if (!session) {
        token.sessionId = initial.id;
        app.onSelectSession(initial.id);
      }
      const preset = app.presets.find((p) => p.id === initial.presetId);
      const card = app.cards.find((c) => c.id === initial.characterCardId);
      if (!preset || app.workspace.missingRecords('preset').has(initial.presetId) ||
          (initial.characterCardId && !card)) {
        notice('绑定的预设或角色卡不可用，未发出请求。请在工坊重新读取，或在本局设置中重新选择。');
        return;
      }
      const generationType = 'target' in options ? 'regenerate' : 'normal';
      const enhanced = !initial.pureTavernMode && usesChatHistory(preset, generationType);
      let docs: DataBankDocument[] = [];
      if (enhanced) {
        try { docs = await readDocs(); }
        catch {
          if (current()) notice('参考资料库读取失败，未发出请求。请在本局资料库重新读取。');
          return;
        }
        if (!current()) return;
      }
      if (app.workspace.missingRecords('regex').size ||
          Array.from(app.workspace.missingRecords('worldbook').keys()).some(id => usesWorldBook(initial,id))) {
        notice('工坊规则或关联世界书读取失败，未发出请求。请在工坊重新读取。');
        return;
      }
      let base = initial;
      if (session && 'text' in options) {
        const text = options.text;
        const user: ChatTurnMessage = {
          id: 'msg_' + Date.now() + '_user',
          role: 'user',
          name: initial.userName,
          content: text,
          swipes: [text],
          swipeIndex: 0,
          createdAt: Date.now(),
        };
        base = { ...initial, messages: [...initial.messages, user], polishedRecap: undefined };
        await onSaveSession(base);
        if (!current()) return;
      }
      if ('text' in options) options.onSaved();
      setCommitting(false);
      const target =
        'target' in options ? initial.messages.find((m) => m.id === options.target.id) : undefined;
      if ('target' in options && !target) return;
      const index = target
        ? base.messages.findIndex((m) => m.id === target.id)
        : base.messages.length;
      if (index < 0) return;
      const history = base.messages.slice(0, index);
      const memoryLedger = target
        ? sliceMemoryLedgerForFork(base.memoryLedger, new Set(history.map((m) => m.id)))
        : base.memoryLedger;
      const canonChunks = enhanced ? await canon(base, current) : undefined;
      if (!current()) return;
      const config = base.fateDiceConfig ?? DEFAULT_FATE_DICE_CONFIG;
      const momentum = base.fateMomentum ?? createInitialFateMomentum();
      const action = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
      const preRolled =
        'text' in options &&
        options.preRolledOutcome &&
        config.mode === 'hybrid' &&
        !isTrivialRoutineAction(action)
          ? options.preRolledOutcome
          : null;
      const outcome =
        enhanced && config.enabled
          ? (preRolled ?? rollInlineFateOutcome({ config, momentum, actionText: action }))
          : null;
      if (outcome && outcome.mode === 'hybrid' && !outcome.isTrivialCalm) {
        options.onFateRolled?.(outcome, preRolled ? 'manual' : 'auto');
      }
      const cast = base.pureTavernMode || base.enableCast === false ? [] : base.castDossiers;
      const present = getPresentCastMembers(cast);
      const sameName = target ? present.filter((person) => person.name === target.name) : [];
      const speaker =
        target && !target.speakerCastId
          ? sameName.length === 1
            ? sameName[0]
            : undefined
          : present.find(
              (person) => person.id === (target?.speakerCastId ?? base.activeSpeakerCastId),
            );
      const input: AssemblePromptInput = {
        generationType,
        preset,
        characterCard: card,
        canon: base.canon,
        canonChunks,
        pureTavernMode: base.pureTavernMode,
        enableCanonRecall: base.enableCanonRecall,
        enableMemoryLedger: base.enableMemoryLedger,
        memoryLedger,
        interactionMode: base.interactionMode ?? 'roleplay',
        castDossiers: cast,
        activeSpeakerCastId: speaker?.id,
        fateOutcome: outcome,
        dataBankDocs: docs,
        sessionId: base.id,
        worldBooks: app.worldBooks.filter((w) => w.enabled && usesWorldBook(base, w)),
        regexScripts: app.regexScripts,
        history,
        userName: base.userName,
        characterName: base.characterName,
        persona: base.persona,
        localVars: base.localVars,
        globalVars: app.globalVars,
      };
      const assembled = ('text' in options || 'resume' in options) && enhanced
        ? await assembleWithRecall(input, {
            http: app.runtime.http, profileStore: app.profileStore, current,
            onAbortReady: stop => { token.cancel = stop; if (!current()) stop(); },
            onSend: () => { token.vectorSent = true; if (current()) notice('正在检索 · 向量路线'); },
          })
        : assembleTheaterPrompt(input);
      if (!current() || !assembled) return;
      token.cancel = undefined;
      if (!assembled.messages.some(message => message.content.trim())) {
        notice('预设没有生成可用消息，未发出请求。请在工坊检查历史槽位与条目开关，已保存的发言仍在本局。');
        return;
      }
      const placeholder: ChatTurnMessage = {
        id: target?.id ?? 'msg_' + Date.now() + '_ai',
        role: 'assistant',
        speakerCastId: speaker?.id,
        name: speaker?.name || target?.name || card?.name || base.characterName,
        content: '',
        swipes: [''],
        swipeIndex: 0,
        createdAt: Date.now(),
      };
      setPending(placeholder);
      let raw = '';
      let rawReasoning = '';
      let routeLabel = '';
      let proseStarted = false;
      const result = await api.run({
        sessionId: base.id,
        purpose: target ? '重生成' : '续写',
        profiles,
        assembled,
        messages: assembled.messages,
        sampling: preset.sampling,
        customBody: preset.customIncludeBody,
        onRoute: (p) => {
          routeLabel = p.label;
          notice('正在落笔 · ' + p.label);
        },
        onDelta: (delta) => {
          if (!current()) return;
          raw += delta.content;
          rawReasoning += delta.reasoning;
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            if (!current()) return;
            const openThinkMatch = raw.match(/<think>([\s\S]*)$/i);
            const inlineSplit = splitInlineThinkTags(raw);
            const liveContent = stripStreamingProtocolTail(
              inlineSplit.content.replace(/<think>[\s\S]*$/i, ''),
            );
            const liveReasoning = [
              rawReasoning,
              inlineSplit.reasoning,
              openThinkMatch && !/<\/think>/i.test(openThinkMatch[1]) ? openThinkMatch[1] : '',
            ]
              .filter(Boolean)
              .join('\n\n')
              .trim();
            if (!liveContent.trim() && liveReasoning) {
              notice('思考中（' + liveReasoning.length + ' 字）…');
            } else if (liveContent.trim() && !proseStarted && routeLabel) {
              proseStarted = true;
              notice('正在落笔 · ' + routeLabel);
            }
            setPending({
              ...placeholder,
              content: liveContent,
              reasoning: liveReasoning || undefined,
            });
          });
        },
      });
      if (!current() || !result) return;
      sent = true;
      cancelAnimationFrame(frame);
      const split = splitInlineThinkTags(result.content);
      const reasoning =
        [result.reasoning, split.reasoning].filter(Boolean).join('\n\n') || undefined;
      const content = splitCompletedResponseProtocol(split.content).visibleProse;
      if (!content.trim()) {
        notice('请求已发出，未收到有效正文。原有记录未改动。');
        return;
      }
      setCommitting(true);
      const withVars = {
        ...base,
        localVars: assembled.localVars,
        polishedRecap: undefined,
        fateMomentum: outcome
          ? advanceFateMomentum(momentum, outcome.quadrant, outcome.wonderOffered)
          : base.fateMomentum,
        lastFateOutcome: outcome ?? base.lastFateOutcome,
      };
      const memoryEnabled = enhanced && base.enableMemoryLedger !== false;
      // Persist visible prose with a recoverable marker before processing any facts.
      const pendingRecord = {
        turnId: placeholder.id,
        turnSequence: index + 1,
        status: 'pending' as const,
        facts: [],
        recallClips: [],
        updatedAt: Date.now(),
      };
      const next = target
        ? changeTurn(withVars, target.id, {
            append: content,
            reasoning,
            speakerCastId: speaker?.id,
            speakerName: speaker?.name,
            record: memoryEnabled ? pendingRecord : undefined,
          })
        : {
            ...withVars,
            messages: [...base.messages, { ...placeholder, content, swipes: [content], reasoning }],
            memoryLedger: memoryEnabled
              ? upsertTurnMemoryRecord(base.memoryLedger, pendingRecord)
              : base.memoryLedger,
          };
      const globalVarsPatch: Record<string, string> = {};
      for (const [k, v] of Object.entries(assembled.globalVars)) {
        if (app.globalVars[k] !== v) globalVarsPatch[k] = v;
      }
      await persist(
        {
          base,
          next,
          content,
          turnId: placeholder.id,
          turnSequence: index + 1,
          memoryEnabled,
          rawResponse: split.content,
          logged: result.logged,
          globalVarsPatch: Object.keys(globalVarsPatch).length ? globalVarsPatch : undefined,
        },
        token,
      );
    } catch (e) {
      if (current())
        notice(
          sent
            ? '请求已发出，回复处理失败，原记录仍在。'
            : token.vectorSent
              ? '向量请求已交给服务，可能计费。' +
                (e instanceof StageRequestError ? e.message : '本幕未完成，请核对路线。')
              : e instanceof StageRequestError
                ? e.message
                : '准备失败，尚未发送。请检查原著、预设和存储权限。',
        );
    } finally {
      cancelAnimationFrame(frame);
      if (current()) {
        operation.current = null;
        setBusy(false);
        setCommitting(false);
        setPending(undefined);
      }
    }
  }
  return {
    busy,
    committing,
    pending: operation.current?.sessionId === session?.id ? pending : undefined,
    abort,
    generate,
    retry,
    retryError,
    discard,
  };
}
