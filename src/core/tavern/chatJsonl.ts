/**
 * Standard SillyTavern `.jsonl` chat import & export.
 * Compatible with SillyTavern and YueJing exported `.jsonl` archives.
 * Preserves swipes, swipe_id, extra metadata, and variables verbatim.
 */

import { stripConnectionCredentials } from './sanitize.js';

export interface ChatTurnMessage {
  unknownFields?: Record<string, unknown>;
  originalSendDate?: unknown;
  id: string;
  role: 'user' | 'assistant' | 'system';
  name: string;
  /** Local cast identity for regenerating a turn after a rename. */
  speakerCastId?: string;
  content: string;
  reasoning?: string;
  swipes: string[];
  /** A card's alternate openings may initialize different local variables.
   * Keep this private metadata out of standard chat JSONL exports. */
  openingVariables?: Record<string,string>[];
  /** Overridden or removed since the opening. Never reapply from another Swipe. */
  openingVariableOverrides?: string[];
  swipeIndex: number;
  createdAt: number;
  /** When true, turn stays visible in transcript but is omitted from outgoing AI prompts and WorldBook scans. */
  hiddenFromAi?: boolean;
  /** When true, marks the initial opening prologue so act numbering starts at `第 1 幕` on the first reply. */
  isOpening?: boolean;
  /** Optional AI-attributed speaker tags keyed by exact spoken quote text (never mutates saved prose). */
  dialogueSpeakers?: Array<{ quote: string; speaker: string }>;
  extra?: Record<string, unknown>;
}

export interface ImportedJsonlChat {
  userName: string;
  characterName: string;
  header: Record<string, unknown>;
  messages: ChatTurnMessage[];
  variables: Record<string, string>;
}

export function parseChatJsonl(rawText: string): ImportedJsonlChat {
  const cleaned = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    throw new Error('聊天记录文件为空。');
  }

  let header: Record<string, unknown> = {};
  let userName = '你';
  let characterName = '叙事者';
  const variables: Record<string, string> = Object.create(null);
  const messages: ChatTurnMessage[] = [];

  lines.forEach((line, idx) => {
    let obj: Record<string, unknown>;
    try {
      obj = stripConnectionCredentials(JSON.parse(line) as Record<string, unknown>).value;
    } catch {
      throw new Error(`第 ${idx + 1} 行不是有效的 JSON。`);
    }

    // Header row (no `mes` field)
    if (
      idx === 0 &&
      obj.mes === undefined &&
      (obj.chat_metadata !== undefined ||
        obj.user_name !== undefined ||
        obj.character_name !== undefined)
    ) {
      header = obj;
      if (typeof obj.user_name === 'string' && obj.user_name.trim()) {
        userName = obj.user_name.trim();
      }
      if (typeof obj.character_name === 'string' && obj.character_name.trim()) {
        characterName = obj.character_name.trim();
      }
      const meta = obj.chat_metadata as Record<string, unknown> | undefined;
      if (meta?.variables && typeof meta.variables === 'object') {
        for (const [k, v] of Object.entries(meta.variables as Record<string, unknown>)) {
          variables[k] = typeof v === 'string' ? v : JSON.stringify(v);
        }
      }
      return;
    }

    const isUser = obj.is_user === true;
    const isSystem = obj.is_system === true;
    const role: ChatTurnMessage['role'] = isSystem ? 'system' : isUser ? 'user' : 'assistant';
    const mes = typeof obj.mes === 'string' ? obj.mes : '';
    const swipesRaw = Array.isArray(obj.swipes)
      ? obj.swipes.map((s) => (typeof s === 'string' ? s : ''))
      : [mes];
    const swipes = swipesRaw.length > 0 ? swipesRaw : [mes];
    const swipeIdNum = Number(obj.swipe_id ?? 0);
    const swipeIndex =
      Number.isFinite(swipeIdNum) && swipeIdNum >= 0 && swipeIdNum < swipes.length
        ? Math.floor(swipeIdNum)
        : 0;

    const extra =
      obj.extra && typeof obj.extra === 'object'
        ? (obj.extra as Record<string, unknown>)
        : undefined;
    const reasoning = typeof extra?.reasoning === 'string' ? extra.reasoning : undefined;

    const unknownFields = { ...obj };
    for (const field of [
      'name',
      'is_user',
      'is_system',
      'mes',
      'swipes',
      'swipe_id',
      'extra',
      'send_date',
    ])
      delete unknownFields[field];
    messages.push({
      unknownFields,
      originalSendDate: obj.send_date,
      id: `msg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      name:
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : isUser
            ? userName
            : characterName,
      content: swipes[swipeIndex] ?? mes,
      reasoning,
      swipes,
      swipeIndex,
      createdAt: Date.now() + idx,
      ...(extra?.unbound_hidden_from_ai === true ? { hiddenFromAi: true } : {}),
      ...(extra?.unbound_is_opening === true ? { isOpening: true } : {}),
      ...(Array.isArray(extra?.unbound_dialogue_speakers)
        ? {
            dialogueSpeakers: (extra.unbound_dialogue_speakers as Array<Record<string, unknown>>)
              .filter(
                (entry) =>
                  entry &&
                  typeof entry.quote === 'string' &&
                  entry.quote.trim().length > 0 &&
                  typeof entry.speaker === 'string' &&
                  entry.speaker.trim().length > 0,
              )
              .map((entry) => ({
                quote: String(entry.quote),
                speaker: String(entry.speaker),
              })),
          }
        : {}),
      extra,
    });
  });

  if (messages.length === 0) {
    throw new Error('未在该 JSONL 文件中找到有效聊天消息。');
  }

  return { userName, characterName, header, messages, variables };
}

export function serializeChatJsonl(params: {
  userName: string;
  characterName: string;
  messages: ChatTurnMessage[];
  variables: Record<string, string>;
  headerExtra?: Record<string, unknown>;
}): string {
  const encode = (data: unknown) => JSON.stringify(stripConnectionCredentials(data).value);
  const meta = params.headerExtra?.chat_metadata;
  // The editor uses strings. Preserve untouched object/boolean/number variables
  // when writing the original SillyTavern format back out.
  const savedVars =
    meta && typeof meta === 'object' ? (meta as Record<string, unknown>).variables : undefined;
  const variables = Object.fromEntries(
    Object.entries(params.variables).map(([key, value]) => {
      const old =
        savedVars &&
        typeof savedVars === 'object' &&
        Object.prototype.hasOwnProperty.call(savedVars, key)
          ? (savedVars as Record<string, unknown>)[key]
          : undefined;
      return [key, typeof old !== 'string' && JSON.stringify(old) === value ? old : value];
    }),
  );
  const headerLine = encode({
    ...(params.headerExtra ?? {}),
    user_name: params.userName,
    character_name: params.characterName,
    create_date: params.headerExtra?.create_date ?? new Date().toISOString(),
    chat_metadata: {
      ...(meta && typeof meta === 'object' ? meta : {}),
      variables,
    },
  });

  const msgLines = params.messages.map((m) =>
    encode({
      ...m.unknownFields,
      name: m.name,
      is_user: m.role === 'user',
      is_system: m.role === 'system',
      send_date: m.originalSendDate ?? new Date(m.createdAt).toISOString(),
      mes: m.content,
      swipes: m.swipes.length > 0 ? m.swipes : [m.content],
      swipe_id: m.swipeIndex,
      extra: {
        ...(m.extra ?? {}),
        // Imported extra belongs to the original swipe. Never revive that
        // swipe's reasoning when the selected one has none.
        reasoning:
          m.reasoning ?? (typeof m.extra?.reasoning === 'string' ? undefined : m.extra?.reasoning),
        ...(m.hiddenFromAi === true
          ? { unbound_hidden_from_ai: true }
          : { unbound_hidden_from_ai: undefined }),
        ...(m.isOpening === true
          ? { unbound_is_opening: true }
          : { unbound_is_opening: undefined }),
        ...(m.dialogueSpeakers?.length
          ? { unbound_dialogue_speakers: m.dialogueSpeakers }
          : { unbound_dialogue_speakers: undefined }),
      },
    }),
  );

  return [headerLine, ...msgLines].join('\n');
}

export type ChatDependencyKind =
  | 'card'
  | 'worldBook'
  | 'preset'
  | 'regex'
  | 'helper'
  | 'quickReply'
  | 'plugin';

export interface ChatJsonlDependencyItem {
  kind: ChatDependencyKind;
  name: string;
  matched: boolean;
  detail?: string;
}

export interface ChatJsonlDependencyReport {
  traces: ChatJsonlDependencyItem[];
  missingItems: ChatJsonlDependencyItem[];
  matchedItems: ChatJsonlDependencyItem[];
  warnings: string[];
  variableCount: number;
  messageCount: number;
  namedSpeakers: string[];
}

function normalizeName(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Inspects a parsed `.jsonl` chat header/metadata against the user's current
 * workshop assets to report missing or matched cards, worldbooks, presets, and plugins.
 */
export function inspectChatJsonlDependencies(
  chat: ImportedJsonlChat,
  workspace: {
    cards: ReadonlyArray<{ name: string }>;
    worldBooks: ReadonlyArray<{ name: string }>;
    presets: ReadonlyArray<{ name: string }>;
    plugins?: ReadonlyArray<{ name: string }>;
  },
): ChatJsonlDependencyReport {
  const traces: ChatJsonlDependencyItem[] = [];
  const warnings: string[] = [];
  const header = chat.header ?? {};
  const meta =
    header.chat_metadata && typeof header.chat_metadata === 'object'
      ? (header.chat_metadata as Record<string, unknown>)
      : {};

  const cardNames = new Set(workspace.cards.map((c) => normalizeName(c.name)));
  const wbNames = new Set(workspace.worldBooks.map((w) => normalizeName(w.name)));
  const presetNames = new Set(workspace.presets.map((p) => normalizeName(p.name)));
  const pluginNames = new Set((workspace.plugins ?? []).map((p) => normalizeName(p.name)));

  const charName = chat.characterName?.trim();
  if (charName && charName.toLowerCase() !== 'unused' && charName !== '叙事者') {
    const matched = cardNames.has(normalizeName(charName));
    traces.push({
      kind: 'card',
      name: charName,
      matched,
      detail: matched ? '已在角色画廊中找到同名角色卡' : '角色画廊中未找到同名角色卡',
    });
    if (!matched) warnings.push(`缺失角色卡「${charName}」`);
  }

  const worldRefs: string[] = [];
  for (const raw of [header.world_info, header.worldbook, meta.world_info, meta.worldbook, meta.world_books]) {
    if (typeof raw === 'string' && raw.trim()) worldRefs.push(raw.trim());
    else if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string' && item.trim()) worldRefs.push(item.trim());
        else if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string') {
          worldRefs.push(String((item as Record<string, unknown>).name).trim());
        }
      }
    }
  }
  for (const wbName of Array.from(new Set(worldRefs))) {
    const matched = wbNames.has(normalizeName(wbName));
    traces.push({
      kind: 'worldBook',
      name: wbName,
      matched,
      detail: matched ? '已在世界书库中找到同名条目' : '世界书库中未找到同名世界书',
    });
    if (!matched) warnings.push(`缺失世界书「${wbName}」`);
  }

  const presetRefs: string[] = [];
  for (const raw of [header.preset, header.preset_name, meta.preset, meta.preset_name]) {
    if (typeof raw === 'string' && raw.trim()) presetRefs.push(raw.trim());
  }
  for (const pName of Array.from(new Set(presetRefs))) {
    const matched = presetNames.has(normalizeName(pName));
    traces.push({
      kind: 'preset',
      name: pName,
      matched,
      detail: matched ? '已在预设库中找到同名预设' : '预设库中未找到同名预设',
    });
    if (!matched) warnings.push(`缺失预设「${pName}」`);
  }

  if (meta.regex_scripts && Array.isArray(meta.regex_scripts) && meta.regex_scripts.length > 0) {
    traces.push({
      kind: 'regex',
      name: `记录内引用的正则 (${meta.regex_scripts.length})`,
      matched: false,
      detail: '可在工坊「正则」或全局预设中核对',
    });
  }

  if (meta.tavern_helper || meta.scripts) {
    const pluginMatch = pluginNames.size > 0;
    traces.push({
      kind: 'helper',
      name: '酒馆助手 / 脚本状态',
      matched: pluginMatch,
      detail: pluginMatch ? '当前已安装全局插件脚本' : '尚未安装对应全局脚本包',
    });
  }

  const namedSpeakers = Array.from(
    new Set(
      chat.messages
        .filter((m) => m.role === 'assistant' && m.name.trim())
        .map((m) => m.name.trim()),
    ),
  );

  return {
    traces,
    missingItems: traces.filter((t) => !t.matched),
    matchedItems: traces.filter((t) => t.matched),
    warnings,
    variableCount: Object.keys(chat.variables).length,
    messageCount: chat.messages.length,
    namedSpeakers,
  };
}
