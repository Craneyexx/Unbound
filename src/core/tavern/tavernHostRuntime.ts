/**
 * TavernHelper (JS-Slash-Runner) / SillyTavern / Twintails unified host runtime.
 *
 * Implements:
 * - Pure global runtime scope resolution (Stage 7E Section 1.7):
 *   standalone plugins stay globally enabled across preset switches;
 *   preset-embedded regex, SPreset, helper scripts, and XiaobaiX scheduled tasks
 *   automatically link/unlink when the active global preset changes.
 * - Branch-isolated RPC dispatcher for `TavernHelper` & `SillyTavern` APIs:
 *   events, dynamic script buttons, chat messages CRUD, variables CRUD, preset read/update,
 *   worldbook read/update, character data, STscript `triggerSlash`, `toastr`, and
 *   credential-free host-proxied `generate` / `generateRaw` (API Keys NEVER enter iframe).
 * - Self-contained sandbox bootstrap script providing virtual `localStorage`, lightweight
 *   `jQuery` (`$` / `jQuery`), mini-lodash (`_`), `TavernHelper`, `SillyTavern.getContext()`,
 *   and backwards-compatible `UnboundCardBridge`.
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import type { TavernCharacterCard } from './characterCard.js';
import type { ChatTurnMessage } from './chatJsonl.js';
import type { InstalledTavernPlugin, TavernScriptButton } from './pluginImporter.js';
import {
  getPresetEmbeddedRegexScripts,
  type TavernPreset,
  type TavernHelperScriptEntry,
} from './preset.js';
import type { TavernRegexScript } from './regexPipeline.js';
import { stripConnectionCredentials } from './sanitize.js';
import {
  extractPresetScheduledTasks,
  isTaskEffectivelyEnabled,
  type XiaobaiRuntimePrefs,
  type XiaobaiScheduledTask,
} from './scheduledTasks.js';
import { extractSPresetConfig, type SPresetConfig } from './spresetEngine.js';
import {
  flattenVariablesMap,
  hydrateVariablesMap,
  writeVariablePath,
} from './variablePath.js';
import type { TavernWorldBook } from './worldBook.js';

export const TAVERN_HOST_EVENTS = {
  MESSAGE_SENT: 'MESSAGE_SENT',
  MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
  GENERATION_STARTED: 'GENERATION_STARTED',
  GENERATION_ENDED: 'GENERATION_ENDED',
  CHAT_CHANGED: 'CHAT_CHANGED',
} as const;

export type TavernHostEventName =
  (typeof TAVERN_HOST_EVENTS)[keyof typeof TAVERN_HOST_EVENTS];

export interface TavernActiveButton {
  id: string;
  scriptId: string;
  scriptName: string;
  name: string;
  visible: boolean;
  source: 'global-plugin' | 'preset-script';
}

export interface TavernRuntimeLogEntry {
  id: string;
  source: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  createdAt: number;
}

export interface TavernExecutableScript {
  id: string;
  name: string;
  content: string;
  styleContent?: string;
  source: 'global-plugin' | 'preset-script';
  buttons: TavernScriptButton[];
  buttonsEnabled: boolean;
  data: Record<string, unknown>;
}

export interface ActiveTavernRuntimeScope {
  globalPlugins: InstalledTavernPlugin[];
  presetHelperScripts: TavernExecutableScript[];
  allActiveScripts: TavernExecutableScript[];
  presetRegexScripts: TavernRegexScript[];
  presetSPreset: SPresetConfig;
  presetTasks: XiaobaiScheduledTask[];
  activeTasks: XiaobaiScheduledTask[];
  registeredButtons: TavernActiveButton[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function flattenPresetHelperScripts(rawPreset: Record<string, unknown> | undefined): TavernHelperScriptEntry[] {
  const ext = isObject(rawPreset?.extensions) ? rawPreset.extensions : undefined;
  const helper = isObject(ext?.tavern_helper) ? ext.tavern_helper : undefined;
  const rawScripts = Array.isArray(helper?.scripts) ? helper.scripts : [];

  const walk = (items: unknown[], parentEnabled: boolean): TavernHelperScriptEntry[] => {
    const out: TavernHelperScriptEntry[] = [];
    items.forEach((item, idx) => {
      if (!isObject(item)) return;
      const itemEnabled =
        parentEnabled && item.enabled !== false && item.enable !== false;
      if (Array.isArray(item.scripts)) {
        out.push(...walk(item.scripts, itemEnabled));
        return;
      }
      if (Array.isArray(item.children)) {
        out.push(...walk(item.children, itemEnabled));
        return;
      }
      const content = typeof item.content === 'string' ? item.content : '';
      const rawId = typeof item.id === 'string' ? item.id.trim() : '';
      const rawName = typeof item.name === 'string' ? item.name.trim() : '';
      const id = rawId || `preset_helper_${rawName || idx}`;
      const name = rawName || id;
      let button: TavernHelperScriptEntry['button'];
      if (isObject(item.button)) {
        const rawButtons = Array.isArray(item.button.buttons) ? item.button.buttons : [];
        button = {
          enabled: item.button.enabled !== false,
          buttons: rawButtons
            .map((b) => {
              if (typeof b === 'string' && b.trim()) return { name: b.trim(), visible: true };
              if (isObject(b) && typeof b.name === 'string' && b.name.trim()) {
                return { name: b.name.trim(), visible: b.visible !== false };
              }
              return null;
            })
            .filter((b): b is TavernScriptButton => Boolean(b)),
        };
      }
      out.push({
        id,
        name,
        content,
        enabled: itemEnabled,
        button,
        data: isObject(item.data) ? item.data : undefined,
        info: typeof item.info === 'string' ? item.info : undefined,
        raw: item,
      });
    });
    return out;
  };

  return walk(rawScripts, true);
}

/**
 * Computes the live Tavern runtime scope strictly following Stage 7E Section 1.7:
 * - Standalone plugins/scripts are pure global (unaffected by preset switching).
 * - Preset-embedded regex, SPreset, helper scripts, and XiaobaiX tasks follow
 *   the active GLOBAL preset automatically.
 * - Character & session tasks apply when their matching card/session is active.
 */
export function computeActiveRuntimeScope(params: {
  plugins: readonly InstalledTavernPlugin[];
  activeGlobalPreset: TavernPreset | null | undefined;
  characterCard?: TavernCharacterCard | null;
  customTasks: readonly XiaobaiScheduledTask[];
  xiaobaiPrefs: XiaobaiRuntimePrefs;
  sessionId?: string | null;
  pureTavernMode?: boolean;
}): ActiveTavernRuntimeScope {
  const { plugins, activeGlobalPreset, characterCard, customTasks, xiaobaiPrefs, sessionId } =
    params;

  // `extensionManifest` plugins run in the real SillyTavern Extension Host (`TavernExtensionHostPanel`),
  // not the standalone TavernHelper script host (`TavernScriptHost`).
  const globalPlugins = plugins.filter(
    (p) => p.enabled && p.format !== 'extensionManifest' && p.scriptContent.trim().length > 0,
  );
  const presetRaw = activeGlobalPreset?.raw;
  const presetSPreset = extractSPresetConfig(presetRaw);

  const presetHelperEntries = flattenPresetHelperScripts(presetRaw);
  const presetHelperScripts: TavernExecutableScript[] = presetHelperEntries
    .filter((entry) => entry.enabled && entry.content.trim().length > 0)
    .map((entry) => ({
      id: `${activeGlobalPreset?.id ?? 'preset'}:${entry.id}`,
      name: entry.name,
      content: entry.content,
      source: 'preset-script',
      buttons: entry.button?.buttons ?? [],
      buttonsEnabled: entry.button?.enabled ?? true,
      data: entry.data ?? {},
    }));

  const globalExecutable: TavernExecutableScript[] = globalPlugins.map((p) => ({
    id: p.id,
    name: p.name,
    content: p.scriptContent,
    styleContent: p.styleContent,
    source: 'global-plugin',
    buttons: p.buttons,
    buttonsEnabled: p.buttonsEnabled,
    data: p.data,
  }));

  const allActiveScripts = [...globalExecutable, ...presetHelperScripts];

  const presetRegexScripts = getPresetEmbeddedRegexScripts(activeGlobalPreset);

  const presetTasks = activeGlobalPreset
    ? extractPresetScheduledTasks(presetRaw, activeGlobalPreset.id)
    : [];

  const relevantCustomTasks = customTasks.filter((t) => {
    if (t.scope === 'global') return true;
    if (t.scope === 'character') return Boolean(characterCard?.id && t.ownerId === characterCard.id);
    if (t.scope === 'session') return Boolean(sessionId && t.ownerId === sessionId);
    if (t.scope === 'preset') return Boolean(activeGlobalPreset?.id && t.ownerId === activeGlobalPreset.id);
    return false;
  });

  const activeTasks = [...presetTasks, ...relevantCustomTasks].filter((t) =>
    isTaskEffectivelyEnabled(t, xiaobaiPrefs),
  );

  const registeredButtons: TavernActiveButton[] = [];
  for (const script of allActiveScripts) {
    if (!script.buttonsEnabled) continue;
    for (const btn of script.buttons) {
      if (!btn.visible || !btn.name.trim()) continue;
      registeredButtons.push({
        id: `${script.id}::${btn.name}`,
        scriptId: script.id,
        scriptName: script.name,
        name: btn.name,
        visible: true,
        source: script.source,
      });
    }
  }

  return {
    globalPlugins,
    presetHelperScripts,
    allActiveScripts,
    presetRegexScripts,
    presetSPreset,
    presetTasks,
    activeTasks,
    registeredButtons,
  };
}

export interface TavernHostRpcRequest {
  reqId: string;
  method: string;
  args: unknown[];
  scriptId?: string;
}

export interface TavernHostRpcResponse {
  reqId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface TavernHostRpcHandlers {
  getMessages: () => ChatTurnMessage[];
  setMessages: (next: ChatTurnMessage[]) => Promise<void> | void;
  getVariables: () => { local: Record<string, string>; global: Record<string, string> };
  setVariables: (scope: 'chat' | 'global', next: Record<string, string>) => Promise<void> | void;
  getPresets: () => TavernPreset[];
  getActivePreset: () => TavernPreset | null;
  savePreset: (next: TavernPreset) => Promise<void> | void;
  getWorldBooks: () => TavernWorldBook[];
  saveWorldBook: (next: TavernWorldBook) => Promise<void> | void;
  getCharacterCard: () => TavernCharacterCard | null;
  getRegexScripts?: () => TavernRegexScript[];
  getModelList?: () => string[];
  getScriptButtons: (scriptId?: string) => TavernScriptButton[];
  setScriptButtons: (scriptId: string, buttons: TavernScriptButton[]) => void;
  triggerSlash: (command: string) => Promise<string> | string;
  toast: (level: 'info' | 'success' | 'warning' | 'error', message: string, title?: string) => void;
  generate: (params: Record<string, unknown>) => Promise<string>;
  stopGeneration?: (id?: string) => void;
  getPluginStorage?: (scriptId: string) => Record<string, string>;
  setPluginStorage?: (scriptId: string, key: string, value: string | null) => void;
  log?: (entry: Omit<TavernRuntimeLogEntry, 'id' | 'createdAt'>) => void;
}

function messageToHelperShape(msg: ChatTurnMessage, idx: number) {
  return {
    message_id: idx,
    name: msg.name,
    role: msg.role,
    is_user: msg.role === 'user',
    is_system: msg.role === 'system',
    message: msg.content,
    mes: msg.content,
    swipe_id: msg.swipeIndex,
    swipes: msg.swipes,
    data: msg.extra ?? {},
  };
}

/**
 * Pure RPC dispatcher handling all `TavernHelper` / `SillyTavern` host calls.
 * Enforces branch isolation and NEVER exposes raw API keys from native vault.
 */
export function createHostRpcDispatcher(handlers: TavernHostRpcHandlers) {
  return async (req: TavernHostRpcRequest): Promise<TavernHostRpcResponse> => {
    const scriptId = req.scriptId ?? 'unknown';
    const args = Array.isArray(req.args) ? req.args : [];
    try {
      switch (req.method) {
        case 'getChatMessages': {
          const all = handlers.getMessages();
          const rangeSpec = args[0];
          if (typeof rangeSpec === 'number' && Number.isInteger(rangeSpec)) {
            const idx = rangeSpec < 0 ? all.length + rangeSpec : rangeSpec;
            return {
              reqId: req.reqId,
              ok: true,
              result: all[idx] ? [messageToHelperShape(all[idx], idx)] : [],
            };
          }
          if (typeof rangeSpec === 'string' && /^\d+-\d+$/.test(rangeSpec.trim())) {
            const [s, e] = rangeSpec.split('-').map(Number);
            const slice = all
              .slice(Math.max(0, s), Math.min(all.length, e + 1))
              .map((m, i) => messageToHelperShape(m, s + i));
            return { reqId: req.reqId, ok: true, result: slice };
          }
          return {
            reqId: req.reqId,
            ok: true,
            result: all.map((m, i) => messageToHelperShape(m, i)),
          };
        }

        case 'setChatMessages': {
          const updates = Array.isArray(args[0]) ? args[0] : [];
          const next = handlers.getMessages().map((m) => ({ ...m }));
          for (const u of updates) {
            if (!isObject(u)) continue;
            const id = Number(u.message_id);
            if (!Number.isInteger(id) || id < 0 || id >= next.length) continue;
            const content =
              typeof u.message === 'string'
                ? u.message
                : typeof u.mes === 'string'
                  ? u.mes
                  : next[id].content;
            const swipes = Array.isArray(u.swipes)
              ? u.swipes.filter((s): s is string => typeof s === 'string')
              : next[id].swipes.map((sw, si) => (si === next[id].swipeIndex ? content : sw));
            next[id] = {
              ...next[id],
              name: typeof u.name === 'string' ? u.name : next[id].name,
              content,
              swipes: swipes.length ? swipes : [content],
              extra: isObject(u.data) ? { ...next[id].extra, ...u.data } : next[id].extra,
            };
          }
          await handlers.setMessages(next);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'createChatMessages': {
          const items = Array.isArray(args[0]) ? args[0] : [];
          const next = [...handlers.getMessages()];
          const now = Date.now();
          for (let i = 0; i < items.length; i += 1) {
            const raw = items[i];
            if (!isObject(raw)) continue;
            const role: ChatTurnMessage['role'] =
              raw.role === 'user' || raw.role === 'system' || raw.role === 'assistant'
                ? raw.role
                : raw.is_user === true
                  ? 'user'
                  : raw.is_system === true
                    ? 'system'
                    : 'assistant';
            const content = typeof raw.message === 'string' ? raw.message : typeof raw.mes === 'string' ? raw.mes : '';
            next.push({
              id: `msg_th_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
              role,
              name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : role === 'user' ? '你' : '叙事者',
              content,
              swipes: [content],
              swipeIndex: 0,
              createdAt: now + i,
              extra: isObject(raw.data) ? raw.data : undefined,
            });
          }
          await handlers.setMessages(next);
          return { reqId: req.reqId, ok: true, result: next.length };
        }

        case 'deleteChatMessages': {
          const ids = new Set(
            (Array.isArray(args[0]) ? args[0] : [args[0]]).map((n) => Number(n)).filter(Number.isInteger),
          );
          const next = handlers.getMessages().filter((_, idx) => !ids.has(idx));
          await handlers.setMessages(next);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'getVariables': {
          const opts = isObject(args[0]) ? args[0] : {};
          const scope = opts.type === 'global' ? 'global' : 'chat';
          const vars = handlers.getVariables();
          return {
            reqId: req.reqId,
            ok: true,
            result: hydrateVariablesMap(scope === 'global' ? vars.global : vars.local),
          };
        }

        case 'replaceVariables': {
          const obj = isObject(args[0]) ? args[0] : {};
          const opts = isObject(args[1]) ? args[1] : {};
          const scope: 'chat' | 'global' = opts.type === 'global' ? 'global' : 'chat';
          await handlers.setVariables(scope, flattenVariablesMap(obj));
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'insertOrAssignVariables': {
          const patch = isObject(args[0]) ? args[0] : {};
          const opts = isObject(args[1]) ? args[1] : {};
          const scope: 'chat' | 'global' = opts.type === 'global' ? 'global' : 'chat';
          const cur = handlers.getVariables();
          const next: Record<string, string> = {
            ...(scope === 'global' ? cur.global : cur.local),
          };
          for (const [k, v] of Object.entries(patch)) {
            writeVariablePath(k, v, next);
          }
          await handlers.setVariables(scope, next);
          return { reqId: req.reqId, ok: true, result: hydrateVariablesMap(next) };
        }

        case 'getPresetNames':
          return {
            reqId: req.reqId,
            ok: true,
            result: handlers.getPresets().map((p) => p.name),
          };

        case 'getPreset': {
          const targetName = typeof args[0] === 'string' ? args[0] : 'in_use';
          const preset =
            targetName === 'in_use' || targetName === 'current' || !targetName
              ? handlers.getActivePreset()
              : handlers.getPresets().find((p) => p.name === targetName || p.id === targetName) ?? null;
          if (!preset) return { reqId: req.reqId, ok: true, result: null };
          return {
            reqId: req.reqId,
            ok: true,
            result: {
              name: preset.name,
              prompts: preset.prompts,
              order: preset.order,
              sampling: preset.sampling,
              settings: preset.sampling,
              extensions: isObject(preset.raw?.extensions) ? preset.raw.extensions : {},
            },
          };
        }

        case 'replacePreset': {
          const targetName = typeof args[0] === 'string' ? args[0] : 'in_use';
          const payload = isObject(args[1]) ? args[1] : {};
          const base =
            targetName === 'in_use' || targetName === 'current' || !targetName
              ? handlers.getActivePreset()
              : handlers.getPresets().find((p) => p.name === targetName || p.id === targetName) ?? null;
          if (!base) {
            return { reqId: req.reqId, ok: false, error: `未找到预设：${targetName}` };
          }
          const cleanPayload = stripConnectionCredentials(payload).value;
          const nextRaw: Record<string, unknown> =
            Array.isArray(cleanPayload.prompts) || Array.isArray(cleanPayload.prompt_order)
              ? {
                  ...(base.raw ?? {}),
                  ...cleanPayload,
                  extensions:
                    isObject(cleanPayload.extensions)
                      ? cleanPayload.extensions
                      : base.raw?.extensions,
                }
              : base.raw;
          let nextOrder = Array.isArray(cleanPayload.order)
            ? (cleanPayload.order as TavernPreset['order'])
            : base.order;
          if (!Array.isArray(cleanPayload.order) && Array.isArray(cleanPayload.prompt_order)) {
            const rawOrders = cleanPayload.prompt_order as Array<{
              character_id?: number;
              order?: Array<{ identifier: string; enabled: boolean; [extra: string]: unknown }>;
            }>;
            const picked =
              (typeof base.selectedOrderIndex === 'number'
                ? rawOrders[base.selectedOrderIndex]
                : undefined) ??
              rawOrders.find((e) => Number(e?.character_id) === 100001) ??
              rawOrders.find((e) => Number(e?.character_id) === 100000) ??
              rawOrders[0];
            if (picked && Array.isArray(picked.order)) {
              nextOrder = picked.order.map((item) => ({ ...item, enabled: Boolean(item.enabled) }));
            }
          }
          const updated: TavernPreset = {
            ...base,
            prompts: Array.isArray(cleanPayload.prompts)
              ? (cleanPayload.prompts as TavernPreset['prompts'])
              : base.prompts,
            order: nextOrder,
            sampling: isObject(cleanPayload.sampling)
              ? { ...base.sampling, ...cleanPayload.sampling }
              : base.sampling,
            raw: nextRaw,
            updatedAt: Date.now(),
          };
          await handlers.savePreset(updated);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'getWorldbookNames':
          return {
            reqId: req.reqId,
            ok: true,
            result: handlers.getWorldBooks().map((w) => w.name),
          };

        case 'getWorldbook': {
          const name = typeof args[0] === 'string' ? args[0] : '';
          const wb = handlers.getWorldBooks().find((w) => w.name === name || w.id === name);
          return { reqId: req.reqId, ok: true, result: wb?.entries ?? [] };
        }

        case 'replaceWorldbook': {
          const name = typeof args[0] === 'string' ? args[0] : '';
          const entries = Array.isArray(args[1]) ? (args[1] as TavernWorldBook['entries']) : [];
          const wb = handlers.getWorldBooks().find((w) => w.name === name || w.id === name);
          if (!wb) return { reqId: req.reqId, ok: false, error: `未找到世界书：${name}` };
          await handlers.saveWorldBook({ ...wb, entries, updatedAt: Date.now() });
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'createWorldbookEntries': {
          const name = typeof args[0] === 'string' ? args[0] : '';
          const newRows = Array.isArray(args[1]) ? args[1] : [];
          const wb = handlers.getWorldBooks().find((w) => w.name === name || w.id === name);
          if (!wb) return { reqId: req.reqId, ok: false, error: `未找到世界书：${name}` };
          const additions = newRows.filter(isObject).map((r, i) => ({
            uid: String(r.uid ?? `th_${Date.now()}_${i}`),
            comment: String(r.comment ?? r.name ?? ''),
            content: typeof r.content === 'string' ? r.content : '',
            keys: Array.isArray(r.keys)
              ? r.keys.map(String)
              : Array.isArray(r.key)
                ? r.key.map(String)
                : [],
            secondaryKeys: [],
            enabled: r.enabled !== false && r.disable !== true,
            constant: r.constant === true,
            selective: false,
            selectiveLogic: 'AND_ANY' as const,
            caseSensitive: false,
            matchWholeWords: false,
            order: typeof r.order === 'number' ? r.order : 100,
            position: 'before_char' as const,
            depth: 4,
            role: 'system' as const,
            raw: r,
          }));
          await handlers.saveWorldBook({
            ...wb,
            entries: [...wb.entries, ...additions],
            updatedAt: Date.now(),
          });
          return { reqId: req.reqId, ok: true, result: additions };
        }

        case 'getCharData': {
          const card = handlers.getCharacterCard();
          if (!card) return { reqId: req.reqId, ok: true, result: null };
          return {
            reqId: req.reqId,
            ok: true,
            result: {
              name: card.name,
              description: card.description,
              personality: card.personality,
              scenario: card.scenario,
              first_mes: card.firstMes,
              mes_example: card.mesExample,
              tags: card.tags,
            },
          };
        }

        case 'getScriptButtons':
          return {
            reqId: req.reqId,
            ok: true,
            result: handlers.getScriptButtons(scriptId),
          };

        case 'replaceScriptButtons': {
          const rawButtons = Array.isArray(args[0]) ? args[0] : [];
          const normalized: TavernScriptButton[] = rawButtons
            .map((b) => {
              if (typeof b === 'string' && b.trim()) return { name: b.trim(), visible: true };
              if (isObject(b) && typeof b.name === 'string' && b.name.trim()) {
                return { name: b.name.trim(), visible: b.visible !== false };
              }
              return null;
            })
            .filter((b): b is TavernScriptButton => Boolean(b));
          handlers.setScriptButtons(scriptId, normalized);
          return { reqId: req.reqId, ok: true, result: normalized };
        }

        case 'appendInexistentScriptButtons': {
          const rawButtons = Array.isArray(args[0]) ? args[0] : [];
          const cur = handlers.getScriptButtons(scriptId);
          const names = new Set(cur.map((b) => b.name));
          const merged = [...cur];
          for (const b of rawButtons) {
            const btn =
              typeof b === 'string' && b.trim()
                ? { name: b.trim(), visible: true }
                : isObject(b) && typeof b.name === 'string' && b.name.trim()
                  ? { name: b.name.trim(), visible: b.visible !== false }
                  : null;
            if (btn && !names.has(btn.name)) {
              names.add(btn.name);
              merged.push(btn);
            }
          }
          handlers.setScriptButtons(scriptId, merged);
          return { reqId: req.reqId, ok: true, result: merged };
        }

        case 'triggerSlash': {
          const cmd = typeof args[0] === 'string' ? args[0] : '';
          const res = await handlers.triggerSlash(cmd);
          return { reqId: req.reqId, ok: true, result: res };
        }

        case 'toastr': {
          const level =
            args[0] === 'success' || args[0] === 'warning' || args[0] === 'error'
              ? args[0]
              : 'info';
          const msg = typeof args[1] === 'string' ? args[1] : String(args[1] ?? '');
          const title = typeof args[2] === 'string' ? args[2] : undefined;
          handlers.toast(level, msg, title);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'generate':
        case 'generateRaw': {
          const params = isObject(args[0]) ? args[0] : { prompt: String(args[0] ?? '') };
          const text = await handlers.generate({ ...params, __raw: req.method === 'generateRaw' });
          return { reqId: req.reqId, ok: true, result: text };
        }

        case 'getTavernRegexes':
          return {
            reqId: req.reqId,
            ok: true,
            result: handlers.getRegexScripts?.() ?? [],
          };

        case 'replaceTavernRegexes':
          return {
            reqId: req.reqId,
            ok: true,
            result: true,
          };

        case 'getModelList':
          return {
            reqId: req.reqId,
            ok: true,
            result: handlers.getModelList?.() ?? [],
          };

        case 'stopGenerationById':
          handlers.stopGeneration?.(typeof args[0] === 'string' ? args[0] : undefined);
          return { reqId: req.reqId, ok: true, result: true };

        case 'storageSet': {
          const k = typeof args[0] === 'string' ? args[0] : '';
          const v = args[1] === null || args[1] === undefined ? null : String(args[1]);
          if (k) handlers.setPluginStorage?.(scriptId, k, v);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'storageClear': {
          handlers.setPluginStorage?.(scriptId, '__ALL__', null);
          return { reqId: req.reqId, ok: true, result: true };
        }

        case 'log': {
          const level = args[0] === 'warn' || args[0] === 'error' ? args[0] : 'info';
          const message = String(args[1] ?? '');
          handlers.log?.({ source: scriptId, level, message });
          return { reqId: req.reqId, ok: true, result: true };
        }

        default:
          return {
            reqId: req.reqId,
            ok: true,
            result: undefined,
          };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      handlers.log?.({ source: scriptId, level: 'error', message: `${req.method}: ${msg}` });
      return { reqId: req.reqId, ok: false, error: msg };
    }
  };
}

/**
 * Generates the self-contained sandbox bootstrap script injected into both
 * `SandboxedHtmlCard` and `TavernScriptHost`. Never exposes host storage or API keys.
 */
/**
 * Rewrites `window.top` and `window.parent` ONLY inside `<script>...</script>` blocks of
 * sandboxed frontend cards so SillyTavern HTML widgets (like option/summary cards) access
 * Unbound's safe virtual parent bridge instead of throwing cross-origin `SecurityError`.
 */
export function rewriteCardParentAccess(html: string): string {
  if (!html || !/<script\b/i.test(html)) return html;
  return html.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (_, open: string, body: string, close: string) => {
      const rewritten = body
        .replace(/\bwindow\.top\b/g, 'window.__ubTop')
        .replace(/\bwindow\.parent\b/g, 'window.__ubParent');
      return `${open}${rewritten}${close}`;
    },
  );
}

/**
 * Rewrites `window.top` / `window.parent` inside preset/plugin scripts executed in
 * `TavernScriptHost` so scripts expecting a same-origin SillyTavern host frame operate
 * cleanly against the script host's own `window` instead of throwing `SecurityError`.
 */
export function rewriteScriptParentAccess(code: string): string {
  if (!code) return code;
  return code
    .replace(/\b(?:window|self|globalThis)\.(?:top|parent)\b/g, 'window');
}

export function buildTavernBridgeBootstrapScript(options: {
  cardId: string;
  initialVars: Record<string, string>;
  initialLocalStorage?: Record<string, string>;
  initialExtensionSettings?: Record<string, unknown>;
  initialDraft?: string;
  initialColorScheme?: 'light' | 'dark';
  virtualParentBridge?: boolean;
  redefineWindowParent?: boolean;
  maxSafeHeightPx?: number;
  charName?: string;
  userName?: string;
  scriptId?: string;
}): string {
  const safeCardId = JSON.stringify(options.cardId);
  const safeScriptId = JSON.stringify(options.scriptId ?? options.cardId);
  const safeVarsJson = JSON.stringify(JSON.stringify(options.initialVars)).replace(/</g, '\\u003c');
  const safeLsJson = JSON.stringify(JSON.stringify(options.initialLocalStorage ?? {})).replace(
    /</g,
    '\\u003c',
  );
  const safeExtSettingsJson = JSON.stringify(
    JSON.stringify(options.initialExtensionSettings ?? {}),
  ).replace(/</g, '\\u003c');
  const safeInitialDraft = JSON.stringify(options.initialDraft ?? '').replace(/</g, '\\u003c');
  const safeColorScheme = JSON.stringify(options.initialColorScheme ?? 'light');
  const enableVirtualParent = options.virtualParentBridge === true;
  const redefineWindowParent = options.redefineWindowParent === true;
  const safeCharName = JSON.stringify(options.charName ?? '叙事者').replace(/</g, '\\u003c');
  const safeUserName = JSON.stringify(options.userName ?? '你').replace(/</g, '\\u003c');
  const maxH = options.maxSafeHeightPx ?? 16384;

  return `(function() {
  var UB_HOST_PARENT = window.parent;
  var CARD_ID = ${safeCardId};
  try {
    Object.defineProperty(window, '__ubPostHost', {
      value: function(msg, transfer) {
        if (msg && typeof msg === 'object' && msg.cardId === CARD_ID) {
          UB_HOST_PARENT.postMessage(msg, '*', transfer);
        }
      },
      enumerable: false,
      configurable: false
    });
  } catch (_) {}
  if (${redefineWindowParent ? 'true' : 'false'}) {
    try {
      Object.defineProperty(window, 'parent', { value: window, writable: true, configurable: true });
    } catch (_) {}
  }
  var DEFAULT_SCRIPT_ID = ${safeScriptId};
  var VARS = JSON.parse(${safeVarsJson});
  var LS_DATA = JSON.parse(${safeLsJson});
  var CHAR_NAME = ${safeCharName};
  var USER_NAME = ${safeUserName};
  var CURRENT_SCRIPT_ID = DEFAULT_SCRIPT_ID;
  var UB_COLOR_SCHEME = ${safeColorScheme};
  var UB_DRAFT_TEXT = ${safeInitialDraft};
  if (!window.__ubExtensionSettings || typeof window.__ubExtensionSettings !== 'object') {
    window.__ubExtensionSettings = JSON.parse(${safeExtSettingsJson});
  }
  if (!Array.isArray(window.__ubChatMessages)) window.__ubChatMessages = [];
  if (!window.__ubChatMetadata || typeof window.__ubChatMetadata !== 'object') window.__ubChatMetadata = {};

  // Anti-accident guard: keep Capacitor's JS global shadowed on the card's own window
  // so SillyTavern widgets/scripts never accidentally call native plugins directly.
  // NOTE: Do NOT defineProperty on window.androidBridge — it is a native Chromium
  // GinJavaBridgeObject on Android WebView 91 where redefining it triggers a V8/Gin
  // CrRendererMain SIGSEGV during subsequent GC/frame cycles. Plaintext API Keys are
  // already isolated at the native Java/Swift vault layer with strict origin binding.
  try {
    Object.defineProperty(window, 'Capacitor', { value: undefined, writable: true, configurable: true });
  } catch (_) {}

  // Virtual localStorage & sessionStorage (isolates third-party cards from host browser storage)
  var SESSION_DATA = Object.create(null);
  var virtualStorage = {
    getItem: function(k) { var sk = String(k); return Object.prototype.hasOwnProperty.call(LS_DATA, sk) ? LS_DATA[sk] : null; },
    setItem: function(k, v) {
      var sk = String(k), sv = String(v == null ? '' : v);
      LS_DATA[sk] = sv;
      rpcFire('storageSet', [sk, sv]);
    },
    removeItem: function(k) {
      var sk = String(k);
      delete LS_DATA[sk];
      rpcFire('storageSet', [sk, null]);
    },
    clear: function() { LS_DATA = {}; rpcFire('storageClear', []); },
    key: function(i) { var keys = Object.keys(LS_DATA); return keys[i] !== undefined ? keys[i] : null; },
    get length() { return Object.keys(LS_DATA).length; }
  };
  var virtualSessionStorage = {
    getItem: function(k) { var sk = String(k); return Object.prototype.hasOwnProperty.call(SESSION_DATA, sk) ? SESSION_DATA[sk] : null; },
    setItem: function(k, v) { SESSION_DATA[String(k)] = String(v == null ? '' : v); },
    removeItem: function(k) { delete SESSION_DATA[String(k)]; },
    clear: function() { SESSION_DATA = Object.create(null); },
    key: function(i) { var keys = Object.keys(SESSION_DATA); return keys[i] !== undefined ? keys[i] : null; },
    get length() { return Object.keys(SESSION_DATA).length; }
  };
  try {
    Object.defineProperty(window, 'localStorage', { value: virtualStorage, configurable: true });
  } catch (_) {}
  try {
    Object.defineProperty(window, 'sessionStorage', { value: virtualSessionStorage, configurable: true });
  } catch (_) {}

  // Unconditional in-memory IndexedDB isolation so third-party cards never collide with host DB
  var needsIdbFallback = true;
  if (needsIdbFallback) {
    var idbDatabases = Object.create(null);
    function makeIdbRequest(run) {
      var req = {
        result: undefined,
        error: null,
        readyState: 'pending',
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        addEventListener: function(t, fn) {
          if (t === 'success') req.onsuccess = fn;
          else if (t === 'error') req.onerror = fn;
          else if (t === 'upgradeneeded') req.onupgradeneeded = fn;
        },
        removeEventListener: function() {}
      };
      Promise.resolve().then(function() { run(req); });
      return req;
    }
    function makeStore(storeMap) {
      return {
        get: function(k) { return makeIdbRequest(function(r) { r.readyState = 'done'; r.result = storeMap.has(k) ? storeMap.get(k) : undefined; if (r.onsuccess) r.onsuccess({ target: r }); }); },
        put: function(v, k) {
          return makeIdbRequest(function(r) {
            var key = k !== undefined ? k : (v && v.id !== undefined ? v.id : String(storeMap.size + 1));
            storeMap.set(key, v); r.readyState = 'done'; r.result = key;
            if (r.onsuccess) r.onsuccess({ target: r });
          });
        },
        add: function(v, k) {
          return makeIdbRequest(function(r) {
            var key = k !== undefined ? k : (v && v.id !== undefined ? v.id : String(storeMap.size + 1));
            storeMap.set(key, v); r.readyState = 'done'; r.result = key;
            if (r.onsuccess) r.onsuccess({ target: r });
          });
        },
        delete: function(k) { return makeIdbRequest(function(r) { storeMap.delete(k); r.readyState = 'done'; if (r.onsuccess) r.onsuccess({ target: r }); }); },
        clear: function() { return makeIdbRequest(function(r) { storeMap.clear(); r.readyState = 'done'; if (r.onsuccess) r.onsuccess({ target: r }); }); },
        getAll: function() { return makeIdbRequest(function(r) { r.readyState = 'done'; r.result = Array.from(storeMap.values()); if (r.onsuccess) r.onsuccess({ target: r }); }); },
        getAllKeys: function() { return makeIdbRequest(function(r) { r.readyState = 'done'; r.result = Array.from(storeMap.keys()); if (r.onsuccess) r.onsuccess({ target: r }); }); },
        count: function() { return makeIdbRequest(function(r) { r.readyState = 'done'; r.result = storeMap.size; if (r.onsuccess) r.onsuccess({ target: r }); }); },
        openCursor: function() {
          return makeIdbRequest(function(r) {
            var entries = Array.from(storeMap.entries());
            var idx = 0;
            function step() {
              r.readyState = 'done';
              if (idx >= entries.length) { r.result = null; if (r.onsuccess) r.onsuccess({ target: r }); return; }
              var pair = entries[idx++];
              r.result = { key: pair[0], primaryKey: pair[0], value: pair[1], continue: function() { Promise.resolve().then(step); } };
              if (r.onsuccess) r.onsuccess({ target: r });
            }
            step();
          });
        },
        createIndex: function() { return {}; },
        index: function() { return makeStore(storeMap); }
      };
    }
    var fakeIdb = {
      open: function(name) {
        var dbName = String(name || 'default');
        return makeIdbRequest(function(r) {
          var isNew = !idbDatabases[dbName];
          var dbStores = idbDatabases[dbName] || (idbDatabases[dbName] = Object.create(null));
          var db = {
            name: dbName,
            version: 1,
            objectStoreNames: {
              contains: function(sn) { return Boolean(dbStores[sn]); },
              get length() { return Object.keys(dbStores).length; }
            },
            createObjectStore: function(sn) { if (!dbStores[sn]) dbStores[sn] = new Map(); return makeStore(dbStores[sn]); },
            deleteObjectStore: function(sn) { delete dbStores[sn]; },
            transaction: function() {
              var tx = {
                objectStore: function(sn) { if (!dbStores[sn]) dbStores[sn] = new Map(); return makeStore(dbStores[sn]); },
                oncomplete: null, onerror: null, onabort: null,
                abort: function() {}
              };
              Promise.resolve().then(function() { if (tx.oncomplete) tx.oncomplete({ target: tx }); });
              return tx;
            },
            close: function() {}
          };
          r.result = db;
          if (isNew && r.onupgradeneeded) r.onupgradeneeded({ target: r });
          r.readyState = 'done';
          if (r.onsuccess) r.onsuccess({ target: r });
        });
      },
      deleteDatabase: function(name) {
        return makeIdbRequest(function(r) {
          delete idbDatabases[String(name || 'default')];
          r.readyState = 'done';
          if (r.onsuccess) r.onsuccess({ target: r });
        });
      }
    };
    try {
      Object.defineProperty(window, 'indexedDB', { value: fakeIdb, configurable: true });
    } catch (_) {}
  }

  var pendingRpc = Object.create(null);
  var rpcCounter = 0;
  function rpcCall(method, args, scriptIdOverride) {
    return new Promise(function(resolve, reject) {
      var reqId = CARD_ID + ':rpc:' + (++rpcCounter);
      pendingRpc[reqId] = { resolve: resolve, reject: reject };
      UB_HOST_PARENT.postMessage({
        type: 'unbound:rpc',
        cardId: CARD_ID,
        reqId: reqId,
        method: method,
        args: args || [],
        scriptId: scriptIdOverride || CURRENT_SCRIPT_ID
      }, '*');
    });
  }
  function rpcFire(method, args, scriptIdOverride) {
    UB_HOST_PARENT.postMessage({
      type: 'unbound:rpc',
      cardId: CARD_ID,
      reqId: '',
      method: method,
      args: args || [],
      scriptId: scriptIdOverride || CURRENT_SCRIPT_ID
    }, '*');
  }

  var listeners = Object.create(null);
  var lastListeners = Object.create(null);
  var tavern_events = Object.freeze({
    MESSAGE_SENT: 'MESSAGE_SENT',
    MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
    GENERATION_STARTED: 'GENERATION_STARTED',
    GENERATION_STOPPED: 'GENERATION_STOPPED',
    GENERATION_ENDED: 'GENERATION_ENDED',
    CHAT_CHANGED: 'CHAT_CHANGED',
    CHAT_COMPLETION_PROMPT_READY: 'CHAT_COMPLETION_PROMPT_READY',
    CHAT_COMPLETION_SETTINGS_READY: 'CHAT_COMPLETION_SETTINGS_READY',
    GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
    GENERATE_AFTER_DATA: 'GENERATE_AFTER_DATA',
    STREAM_TOKEN_RECEIVED: 'STREAM_TOKEN_RECEIVED',
    STREAM_REASONING_DONE: 'STREAM_REASONING_DONE',
    CHARACTER_MESSAGE_RENDERED: 'CHARACTER_MESSAGE_RENDERED',
    WORLD_INFO_ACTIVATED: 'WORLD_INFO_ACTIVATED',
    WORLDINFO_ENTRIES_LOADED: 'WORLDINFO_ENTRIES_LOADED',
    PRESET_CHANGED: 'PRESET_CHANGED',
    OAI_PRESET_CHANGED_AFTER: 'oai_preset_changed_after',
    SETTINGS_UPDATED: 'settings_updated'
  });
  function normalizeEvt(name) {
    var s = String(name || '');
    var up = s.toUpperCase();
    return Object.prototype.hasOwnProperty.call(tavern_events, up) ? up : s;
  }
  function eventOn(name, fn) {
    if (typeof fn !== 'function') return;
    var k = normalizeEvt(name);
    if (!listeners[k]) listeners[k] = [];
    listeners[k].push(fn);
  }
  function eventMakeFirst(name, fn) {
    if (typeof fn !== 'function') return;
    var k = normalizeEvt(name);
    if (!listeners[k]) listeners[k] = [];
    listeners[k].unshift(fn);
  }
  function eventMakeLast(name, fn) {
    if (typeof fn !== 'function') return;
    var k = normalizeEvt(name);
    if (!lastListeners[k]) lastListeners[k] = [];
    lastListeners[k].push(fn);
  }
  function eventOnce(name, fn) {
    if (typeof fn !== 'function') return;
    var k = normalizeEvt(name);
    var wrap = function() {
      eventRemoveListener(k, wrap);
      return fn.apply(null, arguments);
    };
    eventOn(k, wrap);
  }
  function eventRemoveListener(name, fn) {
    var k = normalizeEvt(name);
    if (listeners[k]) {
      if (typeof fn === 'function') listeners[k] = listeners[k].filter(function(f) { return f !== fn; });
      else listeners[k] = [];
    }
    if (lastListeners[k]) {
      if (typeof fn === 'function') lastListeners[k] = lastListeners[k].filter(function(f) { return f !== fn; });
      else lastListeners[k] = [];
    }
  }
  function eventClearEvent(name) {
    var k = normalizeEvt(name);
    delete listeners[k];
    delete lastListeners[k];
  }
  function eventClearAll() {
    listeners = Object.create(null);
    lastListeners = Object.create(null);
  }
  function eventOnButton(name, fn) {
    return eventOn(getButtonEvent(name), fn);
  }
  function eventEmit(name) {
    var k = normalizeEvt(name);
    var args = Array.prototype.slice.call(arguments, 1);
    var list = (listeners[k] || []).concat(lastListeners[k] || []);
    for (var i = 0; i < list.length; i++) {
      try { list[i].apply(null, args); } catch (err) {
        rpcFire('log', ['error', k + ': ' + (err && err.message ? err.message : String(err))]);
      }
    }
  }
  function eventEmitAndWait(name) {
    var k = normalizeEvt(name);
    var args = Array.prototype.slice.call(arguments, 1);
    var list = (listeners[k] || []).concat(lastListeners[k] || []);
    var chain = Promise.resolve();
    for (var i = 0; i < list.length; i++) {
      (function(fn) {
        chain = chain.then(function() {
          try { return fn.apply(null, args); } catch (err) {
            rpcFire('log', ['error', k + ': ' + (err && err.message ? err.message : String(err))]);
          }
        });
      })(list[i]);
    }
    return chain;
  }
  function getButtonEvent(name) { return 'button:' + String(name || ''); }

  function hydrateVars() {
    var out = {};
    var keys = Object.keys(VARS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], raw = VARS[k];
      if (typeof raw === 'string' && ((raw.charAt(0) === '{' && raw.charAt(raw.length - 1) === '}') || (raw.charAt(0) === '[' && raw.charAt(raw.length - 1) === ']'))) {
        try { out[k] = JSON.parse(raw); continue; } catch (_) {}
      }
      out[k] = raw;
    }
    return out;
  }

  var TavernHelper = {
    getChatMessages: function(range) { return rpcCall('getChatMessages', [range]); },
    setChatMessages: function(msgs, opts) { return rpcCall('setChatMessages', [msgs, opts]); },
    createChatMessages: function(msgs, opts) { return rpcCall('createChatMessages', [msgs, opts]); },
    deleteChatMessages: function(ids, opts) { return rpcCall('deleteChatMessages', [ids, opts]); },
    getVariables: function(opts) {
      if (opts && opts.type === 'global') return rpcCall('getVariables', [opts]);
      return Promise.resolve(hydrateVars());
    },
    replaceVariables: function(obj, opts) {
      if (!opts || opts.type !== 'global') {
        var next = {};
        if (obj && typeof obj === 'object') {
          Object.keys(obj).forEach(function(k) {
            var v = obj[k];
            next[k] = typeof v === 'string' ? v : JSON.stringify(v);
          });
        }
        VARS = next;
      }
      return rpcCall('replaceVariables', [obj, opts]);
    },
    insertOrAssignVariables: function(patch, opts) {
      if ((!opts || opts.type !== 'global') && patch && typeof patch === 'object') {
        Object.keys(patch).forEach(function(k) {
          var v = patch[k];
          VARS[k] = typeof v === 'string' ? v : JSON.stringify(v);
        });
      }
      return rpcCall('insertOrAssignVariables', [patch, opts]);
    },
    updateVariablesWith: function(fn, opts) {
      return TavernHelper.getVariables(opts).then(function(cur) {
        var next = fn(cur) || cur;
        return TavernHelper.replaceVariables(next, opts);
      });
    },
    getPresetNames: function() { return rpcCall('getPresetNames', []); },
    getPreset: function(name) { return rpcCall('getPreset', [name]); },
    getLoadedPresetName: function() { return String(window.__ubPresetName || (window.oai_settings && window.oai_settings.preset_settings_openai) || 'default'); },
    replacePreset: function(name, data) { return rpcCall('replacePreset', [name, data]); },
    setPreset: function(name, data) { return rpcCall('replacePreset', [name, data]); },
    updatePresetWith: function(name, fn) {
      return TavernHelper.getPreset(name).then(function(cur) {
        var next = fn(cur) || cur;
        return TavernHelper.replacePreset(name, next);
      });
    },
    getWorldbookNames: function() { return rpcCall('getWorldbookNames', []); },
    getGlobalWorldbookNames: function() { return rpcCall('getWorldbookNames', []); },
    getCharWorldbookNames: function() { return Promise.resolve({ primary: null, additional: [] }); },
    getCurrentCharPrimaryLorebook: function() { return Promise.resolve(null); },
    getChatWorldbookName: function() { return Promise.resolve(null); },
    rebindCharWorldbooks: function() { return Promise.resolve(true); },
    rebindGlobalWorldbooks: function() { return Promise.resolve(true); },
    rebindChatWorldbook: function() { return Promise.resolve(true); },
    getWorldbook: function(name) { return rpcCall('getWorldbook', [name]); },
    getLorebookEntries: function(name) { return rpcCall('getWorldbook', [name]); },
    replaceWorldbook: function(name, entries) { return rpcCall('replaceWorldbook', [name, entries]); },
    setLorebookEntries: function(name, entries) { return rpcCall('replaceWorldbook', [name, entries]); },
    createWorldbookEntries: function(name, entries) { return rpcCall('createWorldbookEntries', [name, entries]); },
    createLorebookEntries: function(name, entries) { return rpcCall('createWorldbookEntries', [name, entries]); },
    updateWorldbookWith: function(name, fn) {
      return TavernHelper.getWorldbook(name).then(function(cur) {
        var next = fn(Array.isArray(cur) ? cur : []) || cur;
        return TavernHelper.replaceWorldbook(name, next);
      });
    },
    getTavernRegexes: function() { return rpcCall('getTavernRegexes', []); },
    replaceTavernRegexes: function(list) { return rpcCall('replaceTavernRegexes', [list]); },
    updateTavernRegexesWith: function(fn) {
      return TavernHelper.getTavernRegexes().then(function(cur) {
        var next = fn(Array.isArray(cur) ? cur : []) || cur;
        return TavernHelper.replaceTavernRegexes(next);
      });
    },
    formatAsTavernRegexedString: function(text) { return String(text == null ? '' : text); },
    getScriptTrees: function() { return []; },
    updateScriptTreesWith: function(fn) { return typeof fn === 'function' ? fn([]) : []; },
    getModelList: function() { return rpcCall('getModelList', []); },
    getLastMessageId: function() {
      var list = window.__ubChatMessages || [];
      return list.length > 0 ? list.length - 1 : -1;
    },
    getCurrentMessageId: function() {
      var list = window.__ubChatMessages || [];
      return list.length > 0 ? list.length - 1 : -1;
    },
    refreshOneMessage: function() { return Promise.resolve(); },
    substitudeMacros: function(text) { return hostSubstituteParams(text); },
    substituteMacros: function(text) { return hostSubstituteParams(text); },
    injectPrompts: function(list) {
      if (!Array.isArray(list)) return;
      list.forEach(function(item) {
        if (!item || !item.id) return;
        setExtensionPrompt(item.id, item.content == null ? '' : item.content, typeof item.position === 'number' ? item.position : 1, typeof item.depth === 'number' ? item.depth : 4);
      });
    },
    uninjectPrompts: function(ids) {
      if (!Array.isArray(ids)) return;
      ids.forEach(function(id) {
        if (id != null) delete extensionPromptsStore[String(id)];
      });
    },
    getCharData: function() { return rpcCall('getCharData', []); },
    getScriptButtons: function() { return rpcCall('getScriptButtons', []); },
    replaceScriptButtons: function(btns) { return rpcCall('replaceScriptButtons', [btns]); },
    appendInexistentScriptButtons: function(btns) { return rpcCall('appendInexistentScriptButtons', [btns]); },
    triggerSlash: function(cmd) { return rpcCall('triggerSlash', [cmd]); },
    generate: function(params) { return rpcCall('generate', [params]); },
    generateRaw: function(params) { return rpcCall('generateRaw', [params]); },
    stopGenerationById: function(id) { return rpcCall('stopGenerationById', [id]); },
    stopAllGeneration: function() { return rpcCall('stopGenerationById', ['*']); },
    eventOn: eventOn,
    eventOnce: eventOnce,
    eventEmit: eventEmit,
    eventRemoveListener: eventRemoveListener,
    eventMakeFirst: eventMakeFirst,
    eventMakeLast: eventMakeLast,
    eventClearEvent: eventClearEvent,
    eventClearAll: eventClearAll,
    eventOnButton: eventOnButton,
    tavern_events: tavern_events,
    getButtonEvent: getButtonEvent
  };

  var toastr = {
    info: function(m, t) { rpcFire('toastr', ['info', m, t]); },
    success: function(m, t) { rpcFire('toastr', ['success', m, t]); },
    warning: function(m, t) { rpcFire('toastr', ['warning', m, t]); },
    error: function(m, t) { rpcFire('toastr', ['error', m, t]); }
  };

  function saveExtSettingsHost() {
    UB_HOST_PARENT.postMessage({
      type: 'unbound:save-ext-settings',
      cardId: CARD_ID,
      extensionSettings: window.__ubExtensionSettings || {}
    }, '*');
  }
  var saveSettingsTimer = null;
  function saveSettingsDebounced() {
    if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
    saveSettingsTimer = setTimeout(function() {
      saveSettingsTimer = null;
      if (${enableVirtualParent ? 'true' : 'false'}) {
        saveExtSettingsHost();
        return;
      }
      var curSettings = window.oai_settings || { prompts: [], prompt_order: [] };
      var curName = window.__ubPresetName || curSettings.preset_settings_openai || 'default';
      rpcCall('replacePreset', [curName, curSettings]).catch(function() {});
    }, 200);
  }
  function createHostPresetManager() {
    function activeName() {
      var curSettings = window.oai_settings || {};
      return String(window.__ubPresetName || curSettings.preset_settings_openai || 'default');
    }
    return {
      getSelectedPresetName: activeName,
      getCurrentPresetName: activeName,
      getSelectedPreset: function() { return window.oai_settings || { prompts: [], prompt_order: [] }; },
      getPresetSettings: function() { return window.oai_settings || { prompts: [], prompt_order: [] }; },
      getCompletionPresetByName: function() { return window.oai_settings || null; },
      getPresetList: function() {
        var name = activeName();
        var map = {};
        map[name] = 0;
        return { presets: [window.oai_settings || {}], preset_names: map, settings: window.oai_settings || {} };
      },
      savePreset: function(name, data) {
        var target = data || window.oai_settings || {};
        return rpcCall('replacePreset', [name || activeName(), target]);
      }
    };
  }
  var extensionPromptsStore = Object.create(null);
  function setExtensionPrompt(key, value, position, depth) {
    var k = String(key || '').trim();
    if (!k) return;
    if (value == null || value === '') {
      delete extensionPromptsStore[k];
      return;
    }
    extensionPromptsStore[k] = {
      value: String(value),
      position: typeof position === 'number' ? position : 1,
      depth: typeof depth === 'number' ? depth : 4
    };
  }
  window.setExtensionPrompt = setExtensionPrompt;
  var registeredFunctionTools = Object.create(null);
  var registeredFunctionToolsList = [];
  function syncToolList() {
    registeredFunctionToolsList.length = 0;
    Object.keys(registeredFunctionTools).forEach(function(k) {
      registeredFunctionToolsList.push(registeredFunctionTools[k]);
    });
  }
  function registerFunctionTool(spec) {
    if (!spec || typeof spec !== 'object') return false;
    var toolName = String(spec.name || (spec.function && spec.function.name) || '').trim();
    if (!toolName) return false;
    var fnSrc = spec.function && typeof spec.function === 'object' ? spec.function : spec;
    var def = Object.assign({}, spec, {
      name: toolName,
      description: typeof spec.description === 'string' ? spec.description : (typeof fnSrc.description === 'string' ? fnSrc.description : ''),
      parameters: spec.parameters && typeof spec.parameters === 'object' ? spec.parameters : (fnSrc.parameters && typeof fnSrc.parameters === 'object' ? fnSrc.parameters : { type: 'object', properties: {} }),
      toFunctionOpenAI: function() {
        return {
          type: 'function',
          function: {
            name: this.name,
            description: this.description || '',
            parameters: this.parameters || { type: 'object', properties: {} }
          }
        };
      }
    });
    Object.defineProperty(def, 'function', {
      get: function() { return def.toFunctionOpenAI().function; },
      enumerable: true,
      configurable: true
    });
    registeredFunctionTools[toolName] = def;
    syncToolList();
    return true;
  }
  function unregisterFunctionTool(name) {
    if (!name) return false;
    delete registeredFunctionTools[String(name)];
    syncToolList();
    return true;
  }
  function canPerformToolCalls() {
    return true;
  }
  var hostToolManager = {
    tools: registeredFunctionToolsList,
    registerFunctionTool: registerFunctionTool,
    unregisterFunctionTool: unregisterFunctionTool,
    canPerformToolCalls: canPerformToolCalls,
    isToolCallingSupported: canPerformToolCalls
  };
  function ensureExtSettings() {
    var es = window.__ubExtensionSettings || (window.__ubExtensionSettings = {});
    if (!Array.isArray(es.disabledExtensions)) es.disabledExtensions = [];
    var curPreset = String(window.__ubPresetName || (window.oai_settings && window.oai_settings.preset_settings_openai) || 'default');
    if (!es.preset_allowed_regex || typeof es.preset_allowed_regex !== 'object') {
      es.preset_allowed_regex = {};
    }
    var oaiAllowed = Array.isArray(es.preset_allowed_regex.openai) ? es.preset_allowed_regex.openai : (es.preset_allowed_regex.openai = []);
    if (curPreset && oaiAllowed.indexOf(curPreset) === -1) oaiAllowed.push(curPreset);
    return es;
  }
  var hostPresetManager = createHostPresetManager();
  var hostEventSource = { on: eventOn, once: eventOnce, emit: eventEmit, removeListener: eventRemoveListener };
  var hostPowerUser = {};
  function hostSubstituteParams(t) {
    return String(t == null ? '' : t)
      .replace(/\\{\\{user\\}\\}/gi, USER_NAME)
      .replace(/\\{\\{char\\}\\}/gi, CHAR_NAME);
  }
  function hostExecuteSlashCommands(cmd) { return rpcCall('triggerSlash', [cmd]); }
  var SillyTavern = {
    saveSettingsDebounced: saveSettingsDebounced,
    getContext: function() {
      if (!window.oai_settings || typeof window.oai_settings !== 'object') {
        window.oai_settings = { prompts: [], prompt_order: [] };
      }
      return {
        name1: USER_NAME,
        name2: CHAR_NAME,
        characters: [{ name: CHAR_NAME, avatar: '', data: { name: CHAR_NAME } }],
        chat: window.__ubChatMessages || [],
        chatMetadata: window.__ubChatMetadata || (window.__ubChatMetadata = {}),
        saveMetadata: function() { return Promise.resolve(); },
        saveMetadataDebounced: function() {},
        saveChat: function() { return Promise.resolve(); },
        reloadCurrentChat: function() { return Promise.resolve(); },
        streamingProcessor: null,
        getRequestHeaders: function() { return { 'Content-Type': 'application/json', 'X-CSRF-Token': 'unbound-local' }; },
        addOneMessage: function(m) { return rpcCall('createChatMessages', [[m]]); },
        stopGeneration: function() { return rpcCall('stopGenerationById', ['*']); },
        updateMessageBlock: function() { return Promise.resolve(); },
        extensionPrompts: extensionPromptsStore,
        setExtensionPrompt: setExtensionPrompt,
        registerFunctionTool: registerFunctionTool,
        unregisterFunctionTool: unregisterFunctionTool,
        canPerformToolCalls: canPerformToolCalls,
        isToolCallingSupported: canPerformToolCalls,
        ToolManager: hostToolManager,
        powerUserSettings: hostPowerUser,
        substituteParams: hostSubstituteParams,
        substituteParamsExtended: hostSubstituteParams,
        mainApi: 'openai',
        chatId: window.__ubSessionId || '',
        characterId: 0,
        groupId: null,
        getCurrentChatId: function() { return window.__ubSessionId || ''; },
        chatCompletionSettings: window.oai_settings,
        extensionSettings: ensureExtSettings(),
        saveSettingsDebounced: saveSettingsDebounced,
        getPresetManager: function() { return hostPresetManager; },
        eventSource: hostEventSource,
        eventTypes: tavern_events,
        event_types: tavern_events,
        executeSlashCommands: hostExecuteSlashCommands,
        TavernHelper: TavernHelper
      };
    },
    get extensionSettings() { return ensureExtSettings(); },
    registerFunctionTool: registerFunctionTool,
    unregisterFunctionTool: unregisterFunctionTool,
    canPerformToolCalls: canPerformToolCalls,
    isToolCallingSupported: canPerformToolCalls,
    ToolManager: hostToolManager,
    get characters() { return [{ name: CHAR_NAME, avatar: '', data: { name: CHAR_NAME } }]; },
    characterId: 0,
    groupId: null,
    getRequestHeaders: function() { return { 'Content-Type': 'application/json', 'X-CSRF-Token': 'unbound-local' }; },
    reloadCurrentChat: function() { return Promise.resolve(); },
    saveChat: function() { return Promise.resolve(); },
    saveMetadata: function() { return Promise.resolve(); },
    streamingProcessor: null,
    addOneMessage: function(m) { return rpcCall('createChatMessages', [[m]]); },
    stopGeneration: function() { return rpcCall('stopGenerationById', ['*']); },
    updateMessageBlock: function() { return Promise.resolve(); },
    substituteParamsExtended: hostSubstituteParams,
    get chat() { return window.__ubChatMessages || []; },
    get chatMetadata() { return window.__ubChatMetadata || (window.__ubChatMetadata = {}); },
    get chatCompletionSettings() { return window.oai_settings || (window.oai_settings = { prompts: [], prompt_order: [] }); },
    extensionPrompts: extensionPromptsStore,
    eventSource: hostEventSource,
    eventTypes: tavern_events,
    event_types: tavern_events,
    getPresetManager: function() { return hostPresetManager; },
    setExtensionPrompt: setExtensionPrompt,
    substituteParams: hostSubstituteParams,
    get name1() { return USER_NAME; },
    get name2() { return CHAR_NAME; },
    mainApi: 'openai',
    get chatId() { return window.__ubSessionId || ''; },
    powerUserSettings: hostPowerUser,
    TavernHelper: TavernHelper,
    executeSlashCommands: hostExecuteSlashCommands
  };
  if (!window.eventSource) window.eventSource = hostEventSource;
  if (!window.event_types) window.event_types = tavern_events;
  if (!window.saveSettingsDebounced) window.saveSettingsDebounced = saveSettingsDebounced;
  if (!window.power_user) window.power_user = hostPowerUser;
  if (!window.ToolManager) window.ToolManager = hostToolManager;
  if (!window.getTavernVersion) window.getTavernVersion = function() { return '1.13.5'; };
  if (!window.getTavernHelperVersion) window.getTavernHelperVersion = function() { return '4.13.2'; };
  if (!TavernHelper.getTavernVersion) TavernHelper.getTavernVersion = window.getTavernVersion;
  if (!TavernHelper.getTavernHelperVersion) TavernHelper.getTavernHelperVersion = window.getTavernHelperVersion;
  try {
    if (!Object.prototype.hasOwnProperty.call(window, 'extension_settings')) {
      Object.defineProperty(window, 'extension_settings', {
        get: function() { return window.__ubExtensionSettings || (window.__ubExtensionSettings = {}); },
        configurable: true
      });
    }
    if (!Object.prototype.hasOwnProperty.call(window, 'chat_metadata')) {
      Object.defineProperty(window, 'chat_metadata', {
        get: function() { return window.__ubChatMetadata || (window.__ubChatMetadata = {}); },
        configurable: true
      });
    }
    if (!Object.prototype.hasOwnProperty.call(window, 'chat')) {
      Object.defineProperty(window, 'chat', {
        get: function() { return window.__ubChatMessages || []; },
        configurable: true
      });
    }
  } catch (_) {}

  // Virtual /api/backends/* fetch intercept + SSE replay state (TavernScriptHost only)
  var activeFetchIntercept = null;
  var interceptStreams = Object.create(null);
  var UB_BASE_FETCH = null;
  var textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function encodeSse(text) {
    return textEncoder ? textEncoder.encode(text) : text;
  }

  // Local offline tokenizer, version shim, and virtual SillyTavern backend fetch interceptor
  if (typeof window.fetch === 'function' && !window.__ubFetchWrapped) {
    window.__ubFetchWrapped = true;
    var nativeFetch = window.fetch.bind(window);
    var wrappedFetch = function(input, init) {
      var reqUrl = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
      if (/\\/api\\/tokenizers\\//.test(reqUrl)) {
        var rawText = '';
        if (init && typeof init.body === 'string') {
          try {
            var parsed = JSON.parse(init.body);
            if (typeof parsed === 'string') rawText = parsed;
            else if (parsed && typeof parsed.text === 'string') rawText = parsed.text;
            else rawText = JSON.stringify(parsed);
          } catch (_) { rawText = init.body; }
        }
        var cjk = (rawText.match(/[\\u4e00-\\u9fff\\u3000-\\u303f\\uff00-\\uffef]/g) || []).length;
        var other = Math.max(0, rawText.length - cjk);
        var count = Math.max(0, Math.ceil(cjk * 1.5 + other / 4));
        return Promise.resolve(new Response(JSON.stringify({ count: count, ids: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }));
      }
      if (/^\\/version(?:\\?|$)/.test(reqUrl)) {
        return Promise.resolve(new Response(JSON.stringify({ pkgVersion: '1.13.5' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }));
      }
      if (/\\/csrf-token(?:\\?|$)/.test(reqUrl)) {
        return Promise.resolve(new Response(JSON.stringify({ token: 'unbound-local' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }));
      }
      if (${enableVirtualParent ? 'false' : 'true'}) {
        if (/\\/api\\/backends\\/chat-completions\\/status(?:\\?|$)/i.test(reqUrl)) {
          return Promise.resolve(new Response(JSON.stringify({ status: 'ok' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }));
        }
        if (/\\/api\\/backends\\/(?:chat-completions|text-completions)\\/generate(?:\\?|$)/i.test(reqUrl)) {
          var pending = activeFetchIntercept;
          if (pending && !pending.resolved) {
            pending.resolved = true;
            var interceptedBody = null;
            try {
              var bodyRaw = init && init.body != null ? init.body : (input && typeof input.body === 'string' ? input.body : null);
              if (typeof bodyRaw === 'string') interceptedBody = JSON.parse(bodyRaw);
              else if (bodyRaw && typeof bodyRaw === 'object') interceptedBody = bodyRaw;
            } catch (_) {
              interceptedBody = null;
            }
            var streamReqId = pending.reqId;
            UB_HOST_PARENT.postMessage({
              type: 'unbound:fetch-intercept-result',
              cardId: CARD_ID,
              reqId: streamReqId,
              ok: true,
              body: interceptedBody
            }, '*');
            if (typeof ReadableStream !== 'undefined') {
              var sseStream = new ReadableStream({
                start: function(controller) {
                  interceptStreams[streamReqId] = controller;
                },
                cancel: function() {
                  delete interceptStreams[streamReqId];
                }
              });
              return Promise.resolve(new Response(sseStream, {
                status: 200,
                headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
              }));
            }
            return Promise.resolve(new Response('data: [DONE]\\n\\n', {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
            }));
          }
          return Promise.resolve(new Response(JSON.stringify({ error: 'No active generation' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }));
        }
      }
      return nativeFetch(input, init);
    };
    UB_BASE_FETCH = wrappedFetch;
    window.fetch = wrappedFetch;
  }

  // Safe virtual parent/top bridge for SandboxedHtmlCard HTML widgets (option cards, summaries, etc.)
  if (${enableVirtualParent ? 'true' : 'false'}) {
    var virtualTextarea = document.createElement('textarea');
    virtualTextarea.value = UB_DRAFT_TEXT;
    virtualTextarea.addEventListener('input', function() {
      UB_DRAFT_TEXT = String(virtualTextarea.value == null ? '' : virtualTextarea.value);
      UB_HOST_PARENT.postMessage({ type: 'unbound:set-draft', cardId: CARD_ID, text: UB_DRAFT_TEXT }, '*');
    });
    virtualTextarea.addEventListener('change', function() {
      UB_DRAFT_TEXT = String(virtualTextarea.value == null ? '' : virtualTextarea.value);
      UB_HOST_PARENT.postMessage({ type: 'unbound:set-draft', cardId: CARD_ID, text: UB_DRAFT_TEXT }, '*');
    });
    var virtualSendBtn = {
      disabled: false,
      click: function() {
        var text = String(virtualTextarea.value == null ? '' : virtualTextarea.value);
        UB_HOST_PARENT.postMessage({ type: 'unbound:send-draft', cardId: CARD_ID, text: text }, '*');
        // Reset card-local mirror immediately so a later change event cannot re-populate host draft.
        virtualTextarea.value = '';
        UB_DRAFT_TEXT = '';
      }
    };
    var virtualParentDoc = {
      getElementById: function(id) {
        if (id === 'send_textarea') return virtualTextarea;
        if (id === 'send_but') return virtualSendBtn;
        return null;
      },
      querySelector: function(sel) {
        if (sel === '#send_textarea') return virtualTextarea;
        if (sel === '#send_but') return virtualSendBtn;
        return null;
      },
      querySelectorAll: function() { return []; }
    };
    var virtualTop = {
      SillyTavern: SillyTavern,
      TavernHelper: TavernHelper,
      localStorage: virtualStorage,
      CatGodOracle: { theme: UB_COLOR_SCHEME },
      Event: window.Event,
      document: virtualParentDoc,
      postMessage: function(m) {
        if (m && typeof m === 'object' && m.type === 'resizeIframe') {
          setTimeout(postHeight, 10);
        }
      }
    };
    window.__ubTop = virtualTop;
    window.__ubParent = virtualTop;
    window.__ubVirtualTextarea = virtualTextarea;
  }

  // Lightweight jQuery ($) shim for common SillyTavern HTML card interactions
  function MiniJQ(input) {
    var els = [];
    if (!input) els = [];
    else if (typeof input === 'string') {
      var trimmed = input.trim();
      if (trimmed.charAt(0) === '<') {
        var tpl = document.createElement('div');
        tpl.innerHTML = trimmed;
        els = Array.prototype.slice.call(tpl.children);
      } else {
        try { els = Array.prototype.slice.call(document.querySelectorAll(trimmed)); } catch (_) { els = []; }
      }
    } else if (input === document || input === window || input.nodeType) {
      els = [input];
    } else if (Array.isArray(input) || (typeof input.length === 'number' && input.length >= 0)) {
      els = Array.prototype.slice.call(input);
    }
    var obj = {
      length: els.length,
      0: els[0],
      get: function(i) { return i === undefined ? els : els[i]; },
      each: function(fn) { els.forEach(function(el, idx) { fn.call(el, idx, el); }); return obj; },
      on: function(evt, selOrFn, fn) {
        var handler = typeof selOrFn === 'function' ? selOrFn : fn;
        var selector = typeof selOrFn === 'string' ? selOrFn : null;
        els.forEach(function(el) {
          if (!el.addEventListener || !handler) return;
          el.addEventListener(evt, function(e) {
            if (!selector) return handler.call(el, e);
            var target = e.target && e.target.closest ? e.target.closest(selector) : null;
            if (target) handler.call(target, e);
          });
        });
        return obj;
      },
      off: function() { return obj; },
      click: function(fn) { return fn ? obj.on('click', fn) : (els[0] && els[0].click && els[0].click(), obj); },
      text: function(v) {
        if (v === undefined) return els[0] ? els[0].textContent : '';
        els.forEach(function(el) { el.textContent = String(v); }); return obj;
      },
      html: function(v) {
        if (v === undefined) return els[0] ? els[0].innerHTML : '';
        els.forEach(function(el) { el.innerHTML = String(v); }); return obj;
      },
      val: function(v) {
        if (v === undefined) return els[0] ? els[0].value : '';
        els.forEach(function(el) { el.value = String(v); }); return obj;
      },
      attr: function(k, v) {
        if (v === undefined) return els[0] && els[0].getAttribute ? els[0].getAttribute(k) : null;
        els.forEach(function(el) { if (el.setAttribute) el.setAttribute(k, String(v)); }); return obj;
      },
      addClass: function(c) { els.forEach(function(el) { if (el.classList) c.split(/\\s+/).forEach(function(x) { if (x) el.classList.add(x); }); }); return obj; },
      removeClass: function(c) { els.forEach(function(el) { if (el.classList) c.split(/\\s+/).forEach(function(x) { if (x) el.classList.remove(x); }); }); return obj; },
      toggleClass: function(c) { els.forEach(function(el) { if (el.classList) el.classList.toggle(c); }); return obj; },
      css: function(k, v) {
        els.forEach(function(el) {
          if (!el.style) return;
          if (typeof k === 'object') Object.keys(k).forEach(function(p) { el.style[p] = k[p]; });
          else el.style[k] = v;
        });
        return obj;
      },
      show: function() { els.forEach(function(el) { if (el.style) el.style.display = ''; }); return obj; },
      hide: function() { els.forEach(function(el) { if (el.style) el.style.display = 'none'; }); return obj; },
      toggle: function() { els.forEach(function(el) { if (el.style) el.style.display = el.style.display === 'none' ? '' : 'none'; }); return obj; },
      append: function(child) {
        els.forEach(function(el) {
          if (!el.appendChild) return;
          if (typeof child === 'string') el.insertAdjacentHTML('beforeend', child);
          else if (child && child.nodeType) el.appendChild(child);
        });
        return obj;
      },
      empty: function() { els.forEach(function(el) { el.innerHTML = ''; }); return obj; },
      remove: function() { els.forEach(function(el) { if (el.parentNode) el.parentNode.removeChild(el); }); return obj; },
      find: function(sel) { return els[0] && els[0].querySelectorAll ? MiniJQ(els[0].querySelectorAll(sel)) : MiniJQ([]); },
      ready: function(fn) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
        else fn();
        return obj;
      }
    };
    return obj;
  }
  function $(arg) {
    if (typeof arg === 'function') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arg, { once: true });
      else arg();
      return MiniJQ(document);
    }
    return MiniJQ(arg);
  }

  // Mini lodash (_) helper subset
  var _ = {
    get: function(obj, path, def) {
      var parts = Array.isArray(path) ? path : String(path || '').split('.');
      var cur = obj;
      for (var i = 0; i < parts.length; i++) {
        if (cur == null) return def;
        cur = cur[parts[i]];
      }
      return cur === undefined ? def : cur;
    },
    set: function(obj, path, val) {
      if (!obj || typeof obj !== 'object') return obj;
      var parts = Array.isArray(path) ? path : String(path || '').split('.');
      var cur = obj;
      for (var i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
        cur = cur[parts[i]];
      }
      cur[parts[parts.length - 1]] = val;
      return obj;
    },
    cloneDeep: function(v) { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; } },
    isEqual: function(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return a === b; } },
    debounce: function(fn, wait) {
      var t;
      return function() {
        var ctx = this, a = arguments;
        clearTimeout(t);
        t = setTimeout(function() { fn.apply(ctx, a); }, wait || 100);
      };
    },
    throttle: function(fn, wait) {
      var last = 0;
      return function() {
        var now = Date.now();
        if (now - last >= (wait || 100)) { last = now; fn.apply(this, arguments); }
      };
    }
  };

  window.TavernHelper = TavernHelper;
  window.SillyTavern = SillyTavern;
  window.toastr = toastr;
  window.eventOn = eventOn;
  window.eventOnce = eventOnce;
  window.eventEmit = eventEmit;
  window.eventRemoveListener = eventRemoveListener;
  window.eventMakeFirst = eventMakeFirst;
  window.eventMakeLast = eventMakeLast;
  window.eventClearEvent = eventClearEvent;
  window.eventClearAll = eventClearAll;
  window.eventOnButton = eventOnButton;
  window.tavern_events = tavern_events;
  window.getButtonEvent = getButtonEvent;
  window.getScriptId = function() { return CURRENT_SCRIPT_ID; };
  window.getScriptButtons = TavernHelper.getScriptButtons;
  window.replaceScriptButtons = TavernHelper.replaceScriptButtons;
  window.appendInexistentScriptButtons = TavernHelper.appendInexistentScriptButtons;
  window.getChatMessages = TavernHelper.getChatMessages;
  window.setChatMessages = TavernHelper.setChatMessages;
  window.createChatMessages = TavernHelper.createChatMessages;
  window.deleteChatMessages = TavernHelper.deleteChatMessages;
  window.getVariables = TavernHelper.getVariables;
  window.replaceVariables = TavernHelper.replaceVariables;
  window.insertOrAssignVariables = TavernHelper.insertOrAssignVariables;
  window.updateVariablesWith = TavernHelper.updateVariablesWith;
  window.getPreset = TavernHelper.getPreset;
  window.getPresetNames = TavernHelper.getPresetNames;
  window.getLoadedPresetName = TavernHelper.getLoadedPresetName;
  window.replacePreset = TavernHelper.replacePreset;
  window.setPreset = TavernHelper.setPreset;
  window.updatePresetWith = TavernHelper.updatePresetWith;
  window.getWorldbook = TavernHelper.getWorldbook;
  window.getWorldbookNames = TavernHelper.getWorldbookNames;
  window.getGlobalWorldbookNames = TavernHelper.getGlobalWorldbookNames;
  window.getCharWorldbookNames = TavernHelper.getCharWorldbookNames;
  window.getCurrentCharPrimaryLorebook = TavernHelper.getCurrentCharPrimaryLorebook;
  window.getChatWorldbookName = TavernHelper.getChatWorldbookName;
  window.rebindCharWorldbooks = TavernHelper.rebindCharWorldbooks;
  window.rebindGlobalWorldbooks = TavernHelper.rebindGlobalWorldbooks;
  window.rebindChatWorldbook = TavernHelper.rebindChatWorldbook;
  window.replaceWorldbook = TavernHelper.replaceWorldbook;
  window.createWorldbookEntries = TavernHelper.createWorldbookEntries;
  window.getLorebookEntries = TavernHelper.getLorebookEntries;
  window.createLorebookEntries = TavernHelper.createLorebookEntries;
  window.setLorebookEntries = TavernHelper.setLorebookEntries;
  window.updateWorldbookWith = TavernHelper.updateWorldbookWith;
  window.getTavernRegexes = TavernHelper.getTavernRegexes;
  window.replaceTavernRegexes = TavernHelper.replaceTavernRegexes;
  window.updateTavernRegexesWith = TavernHelper.updateTavernRegexesWith;
  window.formatAsTavernRegexedString = TavernHelper.formatAsTavernRegexedString;
  window.getScriptTrees = TavernHelper.getScriptTrees;
  window.updateScriptTreesWith = TavernHelper.updateScriptTreesWith;
  window.getModelList = TavernHelper.getModelList;
  window.getLastMessageId = TavernHelper.getLastMessageId;
  window.getCurrentMessageId = TavernHelper.getCurrentMessageId;
  window.refreshOneMessage = TavernHelper.refreshOneMessage;
  window.substitudeMacros = TavernHelper.substitudeMacros;
  window.substituteMacros = TavernHelper.substituteMacros;
  window.injectPrompts = TavernHelper.injectPrompts;
  window.uninjectPrompts = TavernHelper.uninjectPrompts;
  window.getCharData = TavernHelper.getCharData;
  window.triggerSlash = TavernHelper.triggerSlash;
  window.generate = TavernHelper.generate;
  window.generateRaw = TavernHelper.generateRaw;
  window.stopGenerationById = TavernHelper.stopGenerationById;
  window.stopAllGeneration = TavernHelper.stopAllGeneration;
  if (!window.$) window.$ = $;
  if (!window.jQuery) window.jQuery = $;
  if (!window._) window._ = _;

  // Unbound Host MessageChannel (theme hot-push, vars sync, RPC replies, script events, taskjs execution)
  var updates = new MessageChannel();
  updates.port1.onmessage = function(event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'unbound:theme' && msg.cssVars) {
      var rootStyle = document.documentElement.style;
      var entries = Object.entries(msg.cssVars);
      for (var i = 0; i < entries.length; i++) {
        rootStyle.setProperty(entries[i][0], entries[i][1]);
      }
      if (msg.colorScheme) {
        UB_COLOR_SCHEME = msg.colorScheme === 'dark' ? 'dark' : 'light';
        rootStyle.colorScheme = msg.colorScheme;
        try { document.documentElement.dataset.theme = UB_COLOR_SCHEME; } catch (_) {}
        if (window.__ubTop && window.__ubTop.CatGodOracle) {
          window.__ubTop.CatGodOracle.theme = UB_COLOR_SCHEME;
        }
        try {
          window.dispatchEvent(new CustomEvent('unbound:theme', { detail: { theme: UB_COLOR_SCHEME } }));
          window.postMessage({ type: 'unbound:theme', theme: UB_COLOR_SCHEME }, '*');
          window.postMessage({ type: 'catgod-oracle:theme', theme: UB_COLOR_SCHEME }, '*');
        } catch (_) {}
      }
      return;
    }
    if (msg.type === 'unbound:run-prompt-ready') {
      var prMessages = Array.isArray(msg.messages) ? msg.messages.slice() : [];
      var prList = [];
      Promise.resolve().then(function() {
        var afterCmdListeners = (listeners['GENERATION_AFTER_COMMANDS'] || []).slice();
        var promptReadyListeners = (listeners['CHAT_COMPLETION_PROMPT_READY'] || []).slice();
        var evtPayload = { chat: prMessages, dryRun: false };
        var chain = Promise.resolve();
        afterCmdListeners.forEach(function(fn) {
          chain = chain.then(function() { try { return fn(prMessages, false); } catch (_) {} });
        });
        promptReadyListeners.forEach(function(fn) {
          chain = chain.then(function() { try { return fn(evtPayload); } catch (_) {} });
        });
        return chain.then(function() {
          Object.keys(extensionPromptsStore).forEach(function(k) {
            var item = extensionPromptsStore[k];
            if (item && item.value) {
              prList.push({ key: k, value: item.value, position: item.position, depth: item.depth });
            }
          });
          UB_HOST_PARENT.postMessage({
            type: 'unbound:prompt-ready-result',
            cardId: CARD_ID,
            reqId: msg.reqId || '',
            ok: true,
            messages: Array.isArray(evtPayload.chat) ? evtPayload.chat : prMessages,
            extensionPrompts: prList
          }, '*');
        });
      }).catch(function() {
        UB_HOST_PARENT.postMessage({
          type: 'unbound:prompt-ready-result',
          cardId: CARD_ID,
          reqId: msg.reqId || '',
          ok: false
        }, '*');
      });
      return;
    }
    if (msg.type === 'unbound:draft-sync') {
      UB_DRAFT_TEXT = typeof msg.text === 'string' ? msg.text : '';
      if (window.__ubVirtualTextarea) window.__ubVirtualTextarea.value = UB_DRAFT_TEXT;
      return;
    }
    if (msg.type === 'unbound:chat-sync') {
      if (Array.isArray(msg.messages)) {
        window.__ubChatMessages = msg.messages;
      }
      if (msg.chatMetadata && typeof msg.chatMetadata === 'object') {
        window.__ubChatMetadata = msg.chatMetadata;
      }
      return;
    }
    if (msg.type === 'unbound:run-fetch-intercept') {
      var fiReqId = msg.reqId || '';
      var mutableBody = Object.assign({}, msg.body || {});
      var hasSettingsListeners = Boolean(
        (listeners['CHAT_COMPLETION_SETTINGS_READY'] && listeners['CHAT_COMPLETION_SETTINGS_READY'].length) ||
        (lastListeners['CHAT_COMPLETION_SETTINGS_READY'] && lastListeners['CHAT_COMPLETION_SETTINGS_READY'].length)
      );
      var hasFetchWrapper = Boolean(UB_BASE_FETCH && window.fetch !== UB_BASE_FETCH);
      if (!hasSettingsListeners && !hasFetchWrapper) {
        UB_HOST_PARENT.postMessage({
          type: 'unbound:fetch-intercept-result',
          cardId: CARD_ID,
          reqId: fiReqId,
          ok: true,
          skipped: true
        }, '*');
        return;
      }
      var settingsChain = hasSettingsListeners
        ? eventEmitAndWait('CHAT_COMPLETION_SETTINGS_READY', mutableBody)
        : Promise.resolve();
      settingsChain.then(function() {
        if (!hasFetchWrapper) {
          UB_HOST_PARENT.postMessage({
            type: 'unbound:fetch-intercept-result',
            cardId: CARD_ID,
            reqId: fiReqId,
            ok: true,
            body: mutableBody
          }, '*');
          return;
        }
        var pendingFi = { reqId: fiReqId, resolved: false };
        activeFetchIntercept = pendingFi;
        try {
          Promise.resolve(window.fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mutableBody)
          })).then(function() {
            if (!pendingFi.resolved) {
              pendingFi.resolved = true;
              if (activeFetchIntercept === pendingFi) activeFetchIntercept = null;
              UB_HOST_PARENT.postMessage({
                type: 'unbound:fetch-intercept-result',
                cardId: CARD_ID,
                reqId: fiReqId,
                ok: true,
                body: mutableBody
              }, '*');
            }
          }, function(err) {
            if (!pendingFi.resolved) {
              pendingFi.resolved = true;
              if (activeFetchIntercept === pendingFi) activeFetchIntercept = null;
              UB_HOST_PARENT.postMessage({
                type: 'unbound:fetch-intercept-result',
                cardId: CARD_ID,
                reqId: fiReqId,
                ok: false,
                error: err && err.message ? err.message : String(err)
              }, '*');
            }
          });
        } catch (err) {
          if (!pendingFi.resolved) {
            pendingFi.resolved = true;
            if (activeFetchIntercept === pendingFi) activeFetchIntercept = null;
            UB_HOST_PARENT.postMessage({
              type: 'unbound:fetch-intercept-result',
              cardId: CARD_ID,
              reqId: fiReqId,
              ok: false,
              error: err && err.message ? err.message : String(err)
            }, '*');
          }
        }
      });
      return;
    }
    if (msg.type === 'unbound:fetch-stream-chunk') {
      var chunkCtrl = interceptStreams[msg.reqId || ''];
      if (chunkCtrl) {
        var deltaObj = {};
        if (typeof msg.contentDelta === 'string' && msg.contentDelta) deltaObj.content = msg.contentDelta;
        if (typeof msg.reasoningDelta === 'string' && msg.reasoningDelta) deltaObj.reasoning_content = msg.reasoningDelta;
        if (deltaObj.content || deltaObj.reasoning_content) {
          try {
            var chunkPayload = JSON.stringify({
              id: 'ub_' + (msg.reqId || 'stream'),
              object: 'chat.completion.chunk',
              model: msg.model || 'unbound',
              choices: [{ index: 0, delta: deltaObj, finish_reason: null }]
            });
            chunkCtrl.enqueue(encodeSse('data: ' + chunkPayload + '\\n\\n'));
          } catch (_) {
            delete interceptStreams[msg.reqId || ''];
          }
        }
      }
      return;
    }
    if (msg.type === 'unbound:fetch-stream-end') {
      var endId = msg.reqId || '';
      var endCtrl = interceptStreams[endId];
      if (activeFetchIntercept && activeFetchIntercept.reqId === endId) activeFetchIntercept = null;
      if (endCtrl) {
        delete interceptStreams[endId];
        try {
          if (msg.error) {
            endCtrl.enqueue(encodeSse('data: ' + JSON.stringify({ error: { message: String(msg.error) } }) + '\\n\\n'));
          } else {
            var finishPayload = {
              id: 'ub_' + (endId || 'stream'),
              object: 'chat.completion.chunk',
              model: msg.model || 'unbound',
              choices: [{ index: 0, delta: {}, finish_reason: msg.finishReason || 'stop' }]
            };
            if (typeof msg.promptTokens === 'number' || typeof msg.completionTokens === 'number') {
              finishPayload.usage = {
                prompt_tokens: Number(msg.promptTokens || 0),
                completion_tokens: Number(msg.completionTokens || 0),
                total_tokens: Number(msg.promptTokens || 0) + Number(msg.completionTokens || 0)
              };
            }
            endCtrl.enqueue(encodeSse('data: ' + JSON.stringify(finishPayload) + '\\n\\n'));
          }
          endCtrl.enqueue(encodeSse('data: [DONE]\\n\\n'));
          endCtrl.close();
        } catch (_) {}
      }
      return;
    }
    if (msg.type === 'unbound:run-final-request') {
      try {
        var frFn = new Function('return (' + String(msg.script || '') + ')')();
        Promise.resolve(typeof frFn === 'function' ? frFn({ request: msg.request }) : msg.request).then(function(out) {
          UB_HOST_PARENT.postMessage({
            type: 'unbound:final-request-result',
            cardId: CARD_ID,
            reqId: msg.reqId || '',
            ok: true,
            result: out && typeof out === 'object' ? out : msg.request
          }, '*');
        }, function(err) {
          UB_HOST_PARENT.postMessage({
            type: 'unbound:final-request-result',
            cardId: CARD_ID,
            reqId: msg.reqId || '',
            ok: false,
            error: err && err.message ? err.message : String(err)
          }, '*');
        });
      } catch (err) {
        UB_HOST_PARENT.postMessage({
          type: 'unbound:final-request-result',
          cardId: CARD_ID,
          reqId: msg.reqId || '',
          ok: false,
          error: err && err.message ? err.message : String(err)
        }, '*');
      }
      return;
    }
    if (msg.type === 'unbound:run-output-preprocess') {
      try {
        var opFn = new Function('return (' + String(msg.script || '') + ')')();
        Promise.resolve(typeof opFn === 'function' ? opFn({ buffer: String(msg.buffer || ''), final: true, state: {} }) : { output: String(msg.buffer || '') }).then(function(res) {
          var outStr = res && typeof res === 'object' && typeof res.output === 'string' ? res.output : (typeof res === 'string' ? res : String(msg.buffer || ''));
          UB_HOST_PARENT.postMessage({
            type: 'unbound:output-preprocess-result',
            cardId: CARD_ID,
            reqId: msg.reqId || '',
            ok: true,
            output: outStr
          }, '*');
        }, function(err) {
          UB_HOST_PARENT.postMessage({
            type: 'unbound:output-preprocess-result',
            cardId: CARD_ID,
            reqId: msg.reqId || '',
            ok: false,
            error: err && err.message ? err.message : String(err)
          }, '*');
        });
      } catch (err) {
        UB_HOST_PARENT.postMessage({
          type: 'unbound:output-preprocess-result',
          cardId: CARD_ID,
          reqId: msg.reqId || '',
          ok: false,
          error: err && err.message ? err.message : String(err)
        }, '*');
      }
      return;
    }
    if (msg.type === 'unbound:preset-sync') {
      if (typeof msg.presetName === 'string') window.__ubPresetName = msg.presetName;
      if (msg.raw && typeof msg.raw === 'object') {
        var baseSettings = window.oai_settings && typeof window.oai_settings === 'object' ? window.oai_settings : {};
        Object.keys(baseSettings).forEach(function(k) { delete baseSettings[k]; });
        Object.assign(baseSettings, msg.raw);
        if (typeof msg.presetName === 'string' && !baseSettings.preset_settings_openai) {
          baseSettings.preset_settings_openai = msg.presetName;
        }
        window.oai_settings = baseSettings;
      }
      eventEmit('oai_preset_changed_after', msg.presetName || '');
      eventEmit('settings_updated');
      return;
    }
    if (msg.type === 'unbound:session-sync') {
      window.__ubSessionId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
      eventEmit('CHAT_CHANGED', window.__ubSessionId);
      return;
    }
    function ubIsElemVisible(el) {
      if (!el || el.hidden) return false;
      try {
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity || '1') <= 0.05) return false;
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch (_) {
        return false;
      }
    }
    function ubTriggerTap(el) {
      if (!el) return false;
      var target = el;
      try {
        var innerBtn = el.querySelector && el.querySelector('button, [role="button"]');
        if (innerBtn && ubIsElemVisible(innerBtn)) target = innerBtn;
      } catch (_) {}
      try {
        if (typeof PointerEvent !== 'undefined') {
          target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
          target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
        }
      } catch (_) {}
      try {
        if (typeof target.click === 'function') target.click();
        else target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
      } catch (_) {
        return false;
      }
    }
    if (msg.type === 'unbound:open-floating') {
      try {
        // 1. If a large floating panel is already open, do not toggle it closed.
        var kidsOpen = document.body ? document.body.children : [];
        for (var pi = 0; pi < kidsOpen.length; pi++) {
          var pel = kidsOpen[pi];
          if (pel.shadowRoot) {
            var sOpenDlg = pel.shadowRoot.querySelector('.pop.is-open, [role="dialog"].is-open');
            if (sOpenDlg && ubIsElemVisible(sOpenDlg)) return;
            var sCandidates = pel.shadowRoot.querySelectorAll('.pop, [role="dialog"], [id*="panel"], [class*="panel"]');
            for (var sci = 0; sci < sCandidates.length; sci++) {
              if (ubIsElemVisible(sCandidates[sci])) {
                var sr = sCandidates[sci].getBoundingClientRect();
                if (sr.width > 180 && sr.height > 150) return;
              }
            }
          }
        }
        var openLightPanels = document.querySelectorAll('[id*="console"], [class*="console"], [id*="panel"], [class*="panel"], [id*="backdrop"], [class*="backdrop"], [role="dialog"]');
        for (var lpi = 0; lpi < openLightPanels.length; lpi++) {
          var lpe = openLightPanels[lpi];
          if (!ubIsElemVisible(lpe)) continue;
          var lpcs = window.getComputedStyle(lpe);
          var lpr = lpe.getBoundingClientRect();
          if (lpcs.position === 'fixed' && lpr.width > 180 && lpr.height > 150) return;
        }
        // 2. Prefer Shadow DOM floating orb button
        for (var oi = 0; oi < kidsOpen.length; oi++) {
          var oel = kidsOpen[oi];
          if (oel.shadowRoot) {
            var sOrb = oel.shadowRoot.querySelector('button.ball, .ball, [data-floating-orb], button[class*="orb"], button[class*="fab"], [role="button"], button');
            if (sOrb && ubIsElemVisible(sOrb) && ubTriggerTap(sOrb)) return;
          }
        }
        // 3. Deep scan light DOM for fixed floating orb/fab triggers (nested roots supported)
        var orbNodes = document.querySelectorAll('button, [role="button"], [id*="orb"], [class*="orb"], [id*="fab"], [class*="fab"]');
        for (var ni = 0; ni < orbNodes.length; ni++) {
          var node = orbNodes[ni];
          if (!ubIsElemVisible(node)) continue;
          var ncs = window.getComputedStyle(node);
          if (ncs.position !== 'fixed') continue;
          var nr = node.getBoundingClientRect();
          if (nr.width >= 20 && nr.width <= 110 && nr.height >= 20 && nr.height <= 110) {
            if (ubTriggerTap(node)) return;
          }
        }
        // 4. Fallback: duck-typed controller or first #extensionsMenu item
        if (window.CatGodOracle && typeof window.CatGodOracle.open === 'function') {
          window.CatGodOracle.open();
          return;
        }
        var extItem = document.querySelector('#extensionsMenu .list-group-item, #extensionsMenu button, #extensionsMenu > *');
        if (extItem && ubTriggerTap(extItem)) return;
      } catch (_) {}
      return;
    }
    if (msg.type === 'unbound:close-floating') {
      try {
        var kidsClose = document.body ? document.body.children : [];
        for (var ci = 0; ci < kidsClose.length; ci++) {
          var cel = kidsClose[ci];
          if (cel.shadowRoot) {
            var scrim = cel.shadowRoot.querySelector('.scrim.is-on');
            if (scrim && typeof scrim.click === 'function') { scrim.click(); return; }
            var sClose = cel.shadowRoot.querySelector('[class*="close"], [aria-label*="关闭"], [title*="关闭"]');
            if (sClose && ubIsElemVisible(sClose) && typeof sClose.click === 'function') { sClose.click(); return; }
          }
        }
        var closeBtn = document.querySelector('[class*="close"], [aria-label*="关闭"], [title*="关闭"], .wc-close');
        if (closeBtn && ubIsElemVisible(closeBtn) && ubTriggerTap(closeBtn)) return;
        var backdrop = document.querySelector('[id*="backdrop"], [class*="backdrop"]');
        if (backdrop && ubIsElemVisible(backdrop) && ubTriggerTap(backdrop)) return;
        if (window.CatGodOracle && typeof window.CatGodOracle.close === 'function') {
          window.CatGodOracle.close();
          return;
        }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      } catch (_) {}
      return;
    }
    if (msg.type === 'unbound:vars' && msg.vars) {
      VARS = msg.vars;
      return;
    }
    if (msg.type === 'unbound:rpc-reply' && msg.reqId && pendingRpc[msg.reqId]) {
      var p = pendingRpc[msg.reqId];
      delete pendingRpc[msg.reqId];
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error || 'RPC failed'));
      return;
    }
    if (msg.type === 'unbound:event' && msg.eventName) {
      var prevId = CURRENT_SCRIPT_ID;
      if (msg.scriptId) CURRENT_SCRIPT_ID = msg.scriptId;
      try { eventEmit(msg.eventName, msg.payload); } finally { CURRENT_SCRIPT_ID = prevId; }
      return;
    }
    if (msg.type === 'unbound:exec-script') {
      var savedId = CURRENT_SCRIPT_ID;
      CURRENT_SCRIPT_ID = msg.scriptId || DEFAULT_SCRIPT_ID;
      try {
        var AsyncFn = Object.getPrototypeOf(async function() {}).constructor;
        var fn = new AsyncFn(msg.code || '');
        var ret = fn();
        Promise.resolve(ret).then(function(val) {
          if (msg.execId) {
            UB_HOST_PARENT.postMessage({
              type: 'unbound:exec-result',
              cardId: CARD_ID,
              execId: msg.execId,
              ok: true,
              result: val === undefined ? '' : (typeof val === 'string' ? val : JSON.stringify(val))
            }, '*');
          }
        }, function(err) {
          if (msg.execId) {
            UB_HOST_PARENT.postMessage({
              type: 'unbound:exec-result',
              cardId: CARD_ID,
              execId: msg.execId,
              ok: false,
              error: err && err.message ? err.message : String(err)
            }, '*');
          }
        });
      } catch (err) {
        if (msg.execId) {
          UB_HOST_PARENT.postMessage({
            type: 'unbound:exec-result',
            cardId: CARD_ID,
            execId: msg.execId,
            ok: false,
            error: err && err.message ? err.message : String(err)
          }, '*');
        }
      } finally {
        CURRENT_SCRIPT_ID = savedId;
      }
      return;
    }
    if (msg.type === 'unbound:clear-ui') {
      var root = document.getElementById('__ub_card_root');
      if (root) root.innerHTML = '';
      return;
    }
    if (msg.type === 'unbound:remeasure') {
      lastPostedH = 0;
      lastPostedW = 0;
      schedulePostHeight();
      return;
    }
    VARS = msg;
  };
  UB_HOST_PARENT.postMessage({
    type: 'unbound:resize',
    cardId: CARD_ID,
    innerWidth: Math.round(window.innerWidth || 0),
    innerHeight: Math.round(window.innerHeight || 0)
  }, '*', [updates.port2]);

  var lastPostedH = 0;
  var lastPostedW = 0;
  var heightRafId = 0;
  var childResizeObserver = null;
  var observedKids = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  function measureVisibleHeight(container) {
    if (!container) return 0;
    var rootRect = container.getBoundingClientRect();
    var rootTop = rootRect.top;
    var rootH = rootRect.height;
    var maxBottom = rootH;
    var kids = container.children;
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (!kid || kid.nodeType !== 1) continue;
      try {
        var cs = window.getComputedStyle(kid);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') {
          continue;
        }
      } catch (_) {}
      var r = kid.getBoundingClientRect();
      var relBottom = r.bottom - rootTop;
      if (relBottom > maxBottom) maxBottom = relBottom;
    }
    return Math.ceil(Math.max(rootH, maxBottom) + 6);
  }
  function measureRootHeight() {
    var root = document.getElementById('__ub_card_root');
    if (root) {
      return measureVisibleHeight(root);
    }
    if (!document.body) return 0;
    return measureVisibleHeight(document.body);
  }
  function observeDirectChildren(container) {
    if (!childResizeObserver || !container || !container.children) return;
    var kids = container.children;
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (!kid || kid.nodeType !== 1) continue;
      if (observedKids && observedKids.has(kid)) continue;
      try {
        childResizeObserver.observe(kid);
        if (observedKids) observedKids.add(kid);
      } catch (_) {}
    }
  }
  function postHeight() {
    heightRafId = 0;
    var h = Math.min(${maxH}, Math.max(48, measureRootHeight()));
    var iw = Math.round(window.innerWidth || 0);
    if ((h > 0 && Math.abs(h - lastPostedH) >= 1) || Math.abs(iw - lastPostedW) >= 2) {
      lastPostedH = h;
      lastPostedW = iw;
      UB_HOST_PARENT.postMessage({
        type: 'unbound:resize',
        cardId: CARD_ID,
        height: h,
        innerWidth: iw,
        innerHeight: Math.round(window.innerHeight || 0)
      }, '*');
    }
  }
  function schedulePostHeight() {
    if (heightRafId) return;
    if (typeof requestAnimationFrame === 'function') {
      heightRafId = requestAnimationFrame(postHeight);
    } else {
      heightRafId = setTimeout(postHeight, 16);
    }
  }
  window.UnboundCardBridge = Object.freeze({
    getVars: function() { return Object.fromEntries(Object.entries(VARS)); },
    getVar: function(k) { return Object.prototype.hasOwnProperty.call(VARS, k) ? VARS[k] : ''; },
    setVar: function(key, value) {
      Object.defineProperty(VARS, String(key), { value: String(value), writable: true, enumerable: true, configurable: true });
      UB_HOST_PARENT.postMessage({ type: 'unbound:setvar', cardId: CARD_ID, key: String(key), value: String(value) }, '*');
    },
    suggestAction: function(text) {
      UB_HOST_PARENT.postMessage({ type: 'unbound:draft', cardId: CARD_ID, text: String(text) }, '*');
    },
    triggerSlash: TavernHelper.triggerSlash,
    TavernHelper: TavernHelper
  });
  function bindObserver() {
    postHeight();
    var target = document.getElementById('__ub_card_root') || document.body;
    if (typeof ResizeObserver !== 'undefined') {
      childResizeObserver = new ResizeObserver(schedulePostHeight);
      if (target) childResizeObserver.observe(target);
      if (document.documentElement) childResizeObserver.observe(document.documentElement);
      observeDirectChildren(target);
    }
    if (typeof MutationObserver !== 'undefined' && target) {
      new MutationObserver(function() {
        observeDirectChildren(target);
        schedulePostHeight();
      }).observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    window.addEventListener('resize', schedulePostHeight);
    document.addEventListener('toggle', schedulePostHeight, true);
    document.addEventListener('transitionend', schedulePostHeight, true);
    document.addEventListener('animationend', schedulePostHeight, true);
    document.addEventListener('load', schedulePostHeight, true);
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(schedulePostHeight);
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindObserver, { once: true });
  } else {
    bindObserver();
  }
  window.addEventListener('load', function() {
    schedulePostHeight();
  });
  setTimeout(schedulePostHeight, 60);
  setTimeout(schedulePostHeight, 240);
  setTimeout(schedulePostHeight, 650);
})();`;
}
