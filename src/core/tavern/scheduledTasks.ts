/**
 * XiaobaiX / LittleWhiteBox scheduled tasks runtime & persistence store.
 * Supports 4 scopes:
 *   - global: standalone user tasks active across all stories
 *   - preset: embedded tasks extracted from prompt_order[*].xiaobai_ext / extensions.xiaobai_ext / LittleWhiteBox
 *             (auto-linked to the active global preset)
 *   - character: tasks bound to a character card ID
 *   - session: tasks bound to a specific story/branch session ID
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 * Defaults ON with zero confirmation popups (Stage 7E Section 1.5).
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import type { StoragePort } from '@core/ports/index.js';
import { normalizeRegexScript, type TavernRegexScript } from './regexPipeline.js';
import { readVariablePath } from './variablePath.js';

export type ScheduledTaskScope = 'global' | 'preset' | 'character' | 'session';
export type ScheduledTaskFloorType = 'all' | 'user' | 'assistant';
export type ScheduledTaskFloorDisplayRange = 5 | 10 | 20 | 'all';
export type CodeBlockCollapseMode = 'all' | 'frontend_only' | 'none';

export interface XiaobaiTaskMessage {
  role: 'system' | 'user' | 'assistant';
  text: string;
}

export interface XiaobaiScheduledTask {
  id: string;
  name: string;
  scope: ScheduledTaskScope;
  /** Preset ID, character card ID, or session ID when scope !== 'global'. */
  ownerId?: string;
  commands: string;
  interval: number;
  floorType: ScheduledTaskFloorType;
  triggerTiming: string;
  disabled: boolean;
  buttonActivated: boolean;
  autoEnabled: boolean;
  extractRegex: string;
  scaffold: XiaobaiTaskMessage[];
  specialIndex?: number;
  specialRoleType?: 'system' | 'user' | 'assistant';
  historyDepth?: number;
  includeWorldInfo: boolean;
  userPrefEnabled: boolean;
  userPrefRole: 'system' | 'user' | 'assistant';
  userPrefBefore: string;
  userPrefAfter: string;
  userPrefInsertAt?: number;
  userPrefText: string;
  cleanAnchors: string[];
  cleanBlockTags: string[];
  cleanStripComments: boolean;
  raw?: Record<string, unknown>;
  updatedAt: number;
}

export interface XiaobaiRuntimePrefs {
  masterEnabled: boolean;
  inlineHtmlRenderEnabled: boolean;
  /** Number of latest visible turns to render HTML cards on (0 = all turns). */
  renderDepth: number;
  /** Skip hidden/system turns from HTML card rendering and depth counting. */
  ignoreHiddenFloors: boolean;
  /** Controls code block folding in Theater (`all` / `frontend_only` / `none`). */
  codeBlockCollapseMode: CodeBlockCollapseMode;
  /** Render HTML cards live while streaming when true; defer until complete when false. */
  allowStreamingHtmlRender: boolean;
  floorDisplayRange: ScheduledTaskFloorDisplayRange;
  /** Per preset-embedded task enable/disable overrides keyed by `${presetId}:${taskId}`. */
  presetTaskOverrides: Record<string, boolean>;
  /** Master switch for TavernHelper (JS-Slash-Runner) script host (global + preset scripts). */
  tavernHelperEnabled: boolean;
  /** Allow external https: images/fonts/styles/CDN scripts & proxied fetch inside sandboxed host. */
  allowExternalCdn: boolean;
  /** Show script quick-button strip above Theater composer (still accessible in Floating Bookmark Orb). */
  showScriptButtonsBar: boolean;
  /** Record detailed TavernHelper RPC calls into runtime logs for debugging. */
  verboseScriptLogs: boolean;
}

export interface ScheduledTaskRunLog {
  id: string;
  taskId: string;
  taskName: string;
  scope: ScheduledTaskScope;
  sessionId?: string;
  trigger: string;
  status: 'ok' | 'skipped' | 'error';
  summary: string;
  createdAt: number;
}

export const DEFAULT_TASK_EXTRACT_REGEX =
  '/\\[([^\\s\\[\\]\\/]+)(?:\\s[^\\[\\]]*?)?\\]([\\s\\S]*?)\\[\\/\\1\\]/g';

export const DEFAULT_XIAOBAI_RUNTIME_PREFS: XiaobaiRuntimePrefs = {
  masterEnabled: true,
  inlineHtmlRenderEnabled: true,
  renderDepth: 0,
  ignoreHiddenFloors: false,
  codeBlockCollapseMode: 'frontend_only',
  allowStreamingHtmlRender: false,
  floorDisplayRange: 'all',
  presetTaskOverrides: {},
  tavernHelperEnabled: true,
  allowExternalCdn: true,
  showScriptButtonsBar: true,
  verboseScriptLogs: false,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asRole(raw: unknown): 'system' | 'user' | 'assistant' {
  if (raw === 'user' || raw === 'assistant' || raw === 'system') return raw;
  return 'system';
}

function asFloorType(raw: unknown): ScheduledTaskFloorType {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'user' || s === 'player' || s === 'human') return 'user';
  if (s === 'assistant' || s === 'ai' || s === 'char' || s === 'character') return 'assistant';
  return 'all';
}

function asBool(raw: unknown, fallback: boolean): boolean {
  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false') return false;
  return fallback;
}

function asInt(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.floor(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.floor(n);
  }
  return fallback;
}

export function isTaskJsCommand(commands: string): boolean {
  const trimmed = commands.trim();
  return /<<taskjs>>[\s\S]*?<\/taskjs>>/i.test(trimmed) || /^<<taskjs>>/i.test(trimmed);
}

export function extractTaskJsBody(commands: string): string | null {
  const match = /<<taskjs>>([\s\S]*?)<\/taskjs>>/i.exec(commands);
  if (match) return match[1].trim();
  const alt = /<<taskjs>>([\s\S]*?)<<\/taskjs>>/i.exec(commands);
  if (alt) return alt[1].trim();
  return null;
}

export function normalizeScheduledTask(
  row: Record<string, unknown>,
  scope: ScheduledTaskScope,
  ownerId?: string,
  fallbackIndex = 0,
): XiaobaiScheduledTask | null {
  const rawId = typeof row.id === 'string' ? row.id.trim() : '';
  const rawName = typeof row.name === 'string' ? row.name.trim() : '';
  const id = rawId || rawName || `task_${scope}_${fallbackIndex}`;
  const name = rawName || id;
  if (!id) return null;

  const xObj = isObject(row.x) ? row.x : {};
  const box =
    (isObject(xObj.LittleWhiteBox) ? xObj.LittleWhiteBox : undefined) ??
    (isObject(row['x.LittleWhiteBox']) ? (row['x.LittleWhiteBox'] as Record<string, unknown>) : undefined) ??
    (isObject(row.LittleWhiteBox) ? row.LittleWhiteBox : undefined) ??
    {};
  const tpl = isObject(box.tpl) ? box.tpl : isObject(box.tplRaw) ? box.tplRaw : {};
  const pref = isObject(box.userPref) ? box.userPref : {};
  const clean = isObject(box.clean) ? box.clean : {};

  const scaffoldRaw = Array.isArray(tpl.scaffold) ? tpl.scaffold : [];
  const scaffold: XiaobaiTaskMessage[] = scaffoldRaw
    .filter(isObject)
    .filter((m) => typeof m.text === 'string')
    .map((m) => ({ role: asRole(m.role), text: m.text as string }));

  const disabled = asBool(row.disabled, false);

  return {
    id,
    name,
    scope,
    ownerId,
    commands: typeof row.commands === 'string' ? row.commands : '',
    interval: Math.max(0, asInt(row.interval, 1)),
    floorType: asFloorType(row.floorType),
    triggerTiming:
      typeof row.triggerTiming === 'string' && row.triggerTiming.trim()
        ? row.triggerTiming.trim()
        : 'after_ai',
    disabled,
    buttonActivated: asBool(row.buttonActivated, false),
    autoEnabled: asBool(box.autoEnabled, !disabled),
    extractRegex:
      typeof box.extractRegex === 'string' && box.extractRegex.trim()
        ? box.extractRegex
        : DEFAULT_TASK_EXTRACT_REGEX,
    scaffold,
    specialIndex:
      tpl.specialIndex !== undefined ? asInt(tpl.specialIndex, 0) : undefined,
    specialRoleType:
      tpl.specialRoleType !== undefined ? asRole(tpl.specialRoleType) : undefined,
    historyDepth:
      tpl.historyDepth !== undefined ? Math.max(0, asInt(tpl.historyDepth, 8)) : undefined,
    includeWorldInfo: asBool(tpl.includeWorldInfo, false),
    userPrefEnabled: asBool(pref.enabled, false),
    userPrefRole: asRole(pref.role ?? 'user'),
    userPrefBefore: typeof pref.before === 'string' ? pref.before : '',
    userPrefAfter: typeof pref.after === 'string' ? pref.after : '',
    userPrefInsertAt:
      pref.insertAt !== undefined ? asInt(pref.insertAt, scaffold.length) : undefined,
    userPrefText: typeof pref.text === 'string' ? pref.text : '',
    cleanAnchors: Array.isArray(clean.anchors)
      ? clean.anchors.filter((a): a is string => typeof a === 'string')
      : [],
    cleanBlockTags: Array.isArray(clean.blockTags)
      ? clean.blockTags.filter((t): t is string => typeof t === 'string')
      : [],
    cleanStripComments: asBool(clean.stripComments, false),
    raw: row,
    updatedAt: Date.now(),
  };
}

/**
 * Extracts all XiaobaiX / LittleWhiteBox scheduled tasks from a SillyTavern preset raw JSON:
 * scans ALL `prompt_order[*].xiaobai_ext.scheduledTasks` (including `character_id: 100000`
 * in Meowssiah-2.1.9-3.json), plus `extensions.xiaobai_ext.scheduledTasks` and
 * `extensions.LittleWhiteBox.scheduledTasks`. Deduplicates by task ID.
 */
export function extractPresetScheduledTasks(
  rawPreset: Record<string, unknown> | undefined,
  presetId: string,
): XiaobaiScheduledTask[] {
  if (!rawPreset) return [];
  const sources: Record<string, unknown>[] = [];
  if (Array.isArray(rawPreset.prompt_order)) {
    for (const group of rawPreset.prompt_order) {
      if (isObject(group) && isObject(group.xiaobai_ext)) {
        sources.push(group.xiaobai_ext);
      }
      if (isObject(group) && isObject(group.LittleWhiteBox)) {
        sources.push(group.LittleWhiteBox);
      }
    }
  }
  const ext = isObject(rawPreset.extensions) ? rawPreset.extensions : undefined;
  if (ext) {
    if (isObject(ext.xiaobai_ext)) sources.push(ext.xiaobai_ext);
    if (isObject(ext.LittleWhiteBox)) sources.push(ext.LittleWhiteBox);
  }

  const seen = new Set<string>();
  const out: XiaobaiScheduledTask[] = [];
  for (const src of sources) {
    const arr = Array.isArray(src.scheduledTasks) ? src.scheduledTasks : [];
    arr.forEach((item, idx) => {
      if (!isObject(item)) return;
      const task = normalizeScheduledTask(item, 'preset', presetId, idx);
      if (!task || seen.has(task.id)) return;
      seen.add(task.id);
      out.push(task);
    });
  }
  return out;
}

/**
 * Extracts regex bindings embedded inside `prompt_order[*].xiaobai_ext.regexBindings`
 * or `extensions.xiaobai_ext.regexBindings`.
 */
export function extractPresetXiaobaiRegexBindings(
  rawPreset: Record<string, unknown> | undefined,
): TavernRegexScript[] {
  if (!rawPreset) return [];
  const sources: Record<string, unknown>[] = [];
  if (Array.isArray(rawPreset.prompt_order)) {
    for (const group of rawPreset.prompt_order) {
      if (isObject(group) && isObject(group.xiaobai_ext)) {
        sources.push(group.xiaobai_ext);
      }
    }
  }
  const ext = isObject(rawPreset.extensions) ? rawPreset.extensions : undefined;
  if (ext && isObject(ext.xiaobai_ext)) {
    sources.push(ext.xiaobai_ext);
  }

  const seen = new Set<string>();
  const out: TavernRegexScript[] = [];
  for (const src of sources) {
    const bindings = src.regexBindings;
    const rows = Array.isArray(bindings)
      ? bindings
      : isObject(bindings) && Array.isArray(bindings.regexes)
        ? bindings.regexes
        : [];
    rows.forEach((item, idx) => {
      if (!isObject(item)) return;
      const rx = normalizeRegexScript(item, `xb_rx_${idx}`);
      if (!rx.findRegex || seen.has(rx.id)) return;
      seen.add(rx.id);
      out.push(rx);
    });
  }
  return out;
}

export function parseScheduledTasksJson(
  rawJson: string,
  scope: ScheduledTaskScope = 'global',
  ownerId?: string,
): XiaobaiScheduledTask[] {
  const parsed: unknown = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  let rows: unknown[] = [];
  if (Array.isArray(parsed)) {
    rows = parsed;
  } else if (isObject(parsed) && Array.isArray(parsed.scheduledTasks)) {
    rows = parsed.scheduledTasks;
  } else if (isObject(parsed)) {
    rows = [parsed];
  } else {
    throw new Error('定时任务 JSON 格式无效。');
  }
  const out: XiaobaiScheduledTask[] = [];
  rows.forEach((item, idx) => {
    if (!isObject(item)) return;
    const t = normalizeScheduledTask(item, scope, ownerId, idx);
    if (t) out.push(t);
  });
  return out;
}

export function serializeScheduledTaskJson(task: XiaobaiScheduledTask): string {
  return JSON.stringify(
    {
      ...(task.raw ?? {}),
      id: task.id,
      name: task.name,
      commands: task.commands,
      interval: task.interval,
      floorType: task.floorType,
      triggerTiming: task.triggerTiming,
      disabled: task.disabled,
      buttonActivated: task.buttonActivated,
      x: {
        ...(isObject(task.raw?.x) ? task.raw.x : {}),
        LittleWhiteBox: {
          autoEnabled: task.autoEnabled,
          extractRegex: task.extractRegex,
          tpl: {
            scaffold: task.scaffold,
            specialIndex: task.specialIndex,
            specialRoleType: task.specialRoleType,
            historyDepth: task.historyDepth,
            includeWorldInfo: task.includeWorldInfo,
          },
          userPref: {
            enabled: task.userPrefEnabled,
            role: task.userPrefRole,
            before: task.userPrefBefore,
            after: task.userPrefAfter,
            insertAt: task.userPrefInsertAt,
            text: task.userPrefText,
          },
          clean: {
            anchors: task.cleanAnchors,
            blockTags: task.cleanBlockTags,
            stripComments: task.cleanStripComments,
          },
        },
      },
    },
    null,
    2,
  );
}

export function isTaskEffectivelyEnabled(
  task: XiaobaiScheduledTask,
  prefs: XiaobaiRuntimePrefs,
): boolean {
  if (!prefs.masterEnabled) return false;
  if (task.scope === 'preset' && task.ownerId) {
    const key = `${task.ownerId}:${task.id}`;
    if (Object.prototype.hasOwnProperty.call(prefs.presetTaskOverrides, key)) {
      return prefs.presetTaskOverrides[key];
    }
  }
  return !task.disabled;
}

export interface TaskTriggerContext {
  timing: 'after_ai' | 'after_user' | 'any_message' | 'chat_changed' | 'manual';
  totalMessages: number;
  userMessages: number;
  assistantMessages: number;
}

export function shouldTriggerScheduledTask(
  task: XiaobaiScheduledTask,
  ctx: TaskTriggerContext,
  prefs: XiaobaiRuntimePrefs = DEFAULT_XIAOBAI_RUNTIME_PREFS,
): boolean {
  if (ctx.timing === 'manual') return true;
  if (!isTaskEffectivelyEnabled(task, prefs)) return false;
  if (!task.autoEnabled || task.buttonActivated) return false;

  const taskTiming = task.triggerTiming.toLowerCase();
  const normalizedTiming = taskTiming === 'after_assistant' ? 'after_ai' : taskTiming;

  if (ctx.timing === 'chat_changed') {
    return normalizedTiming === 'chat_changed' || normalizedTiming === 'plugin_init';
  }

  const timingMatches =
    normalizedTiming === 'any_message' ||
    normalizedTiming === ctx.timing ||
    (normalizedTiming === 'after_ai' && ctx.timing === 'after_ai') ||
    (normalizedTiming === 'after_user' && ctx.timing === 'after_user');

  if (!timingMatches) return false;
  if (task.interval <= 0) return false;

  const count =
    task.floorType === 'user'
      ? ctx.userMessages
      : task.floorType === 'assistant'
        ? ctx.assistantMessages
        : ctx.totalMessages;
  return count > 0 && count % task.interval === 0;
}

function cleanTaskText(text: string, task: XiaobaiScheduledTask): string {
  let out = text;
  if (task.cleanStripComments) {
    out = out.replace(/<!--[\s\S]*?-->/g, '');
  }
  for (const tag of task.cleanBlockTags) {
    if (!tag) continue;
    const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`<${esc}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${esc}>`, 'gi'), '')
      .replace(new RegExp(`\\[${esc}(?:\\s[^\\]]*)?\\][\\s\\S]*?\\[\\/${esc}\\]`, 'gi'), '');
  }
  for (const anchor of task.cleanAnchors) {
    if (anchor) out = out.split(anchor).join('');
  }
  return out.trim();
}

export function buildScheduledTaskMessages(
  task: XiaobaiScheduledTask,
  ctx: {
    userName: string;
    charName: string;
    description?: string;
    personality?: string;
    scenario?: string;
    persona?: string;
    messages: ReadonlyArray<{ role: 'user' | 'assistant' | 'system'; name?: string; content: string }>;
    worldInfoText?: string;
    localVars: Record<string, string>;
  },
): PromptChatMessage[] {
  const visible = ctx.messages.filter((m) => m.role !== 'system');
  const sliced =
    task.historyDepth !== undefined && task.historyDepth > 0
      ? visible.slice(-task.historyDepth)
      : visible;
  const historyText = sliced
    .map((m) => `${m.name || (m.role === 'user' ? ctx.userName : ctx.charName)}: ${cleanTaskText(m.content, task)}`)
    .join('\n');
  const worldInfo = task.includeWorldInfo ? (ctx.worldInfoText ?? '') : '';

  const slots: XiaobaiTaskMessage[] = [...task.scaffold];
  if (task.specialIndex !== undefined) {
    const idx = Math.max(0, Math.min(task.specialIndex, slots.length));
    slots.splice(idx, 0, {
      role: task.specialRoleType ?? 'system',
      text: task.includeWorldInfo ? '{$worldInfo}\n{$historyN}' : '{$historyN}',
    });
  }
  if (task.userPrefEnabled && task.userPrefText.trim()) {
    const idx = Math.max(0, Math.min(task.userPrefInsertAt ?? slots.length, slots.length));
    slots.splice(idx, 0, {
      role: task.userPrefRole,
      text: [task.userPrefBefore, task.userPrefText, task.userPrefAfter].filter(Boolean).join('\n'),
    });
  }

  const values: Record<string, string> = {
    char: ctx.charName,
    user: ctx.userName,
    description: ctx.description ?? '',
    chardescription: ctx.description ?? '',
    personality: ctx.personality ?? '',
    charpersonality: ctx.personality ?? '',
    scenario: ctx.scenario ?? '',
    charscenario: ctx.scenario ?? '',
    persona: ctx.persona ?? '',
  };

  return slots.map((slot) => {
    const content = slot.text
      .replace(/\{\$(worldInfo|historyN)\}/gi, (_full, key: string) =>
        key.toLowerCase() === 'worldinfo' ? worldInfo : historyText,
      )
      .replace(/\{\{(xbgetvar|getvar)::([^{}]+)\}\}/gi, (_full, _fn: string, path: string) => {
        return readVariablePath(path, ctx.localVars) ?? '';
      })
      .replace(
        /\{\{(char|user|description|chardescription|personality|charpersonality|scenario|charscenario|persona)\}\}/gi,
        (_full, key: string) => values[key.toLowerCase()] ?? '',
      );
    return { role: slot.role, content };
  });
}

function compileExtractRegex(spec: string): RegExp | null {
  let pattern = spec;
  let flags = 'g';
  if (spec.startsWith('/') && spec.lastIndexOf('/') > 0) {
    const end = spec.lastIndexOf('/');
    pattern = spec.slice(1, end);
    flags = spec.slice(end + 1);
    if (!flags.includes('g')) flags += 'g';
  }
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

export function extractTaggedVariablesFromTaskOutput(
  output: string,
  task: Pick<XiaobaiScheduledTask, 'name' | 'extractRegex'>,
): Record<string, string> {
  const rx =
    compileExtractRegex(task.extractRegex) ?? compileExtractRegex(DEFAULT_TASK_EXTRACT_REGEX);
  if (!rx || !output) return {};
  const result: Record<string, string> = {};
  let match: RegExpExecArray | null;
  while ((match = rx.exec(output)) !== null) {
    const tag = (match[1] ?? '').trim();
    const val = (match[2] ?? '').trim();
    if (tag) {
      result[`${task.name}.${tag}`] = val;
    }
    if (match[0].length === 0) rx.lastIndex += 1;
  }
  return result;
}

export function normalizeXiaobaiRuntimePrefs(raw: unknown): XiaobaiRuntimePrefs {
  if (!isObject(raw)) return { ...DEFAULT_XIAOBAI_RUNTIME_PREFS, presetTaskOverrides: {} };
  const range = raw.floorDisplayRange;
  const floorDisplayRange: ScheduledTaskFloorDisplayRange =
    range === 5 || range === 10 || range === 20 || range === 'all' ? range : 'all';
  const presetTaskOverrides: Record<string, boolean> = {};
  if (isObject(raw.presetTaskOverrides)) {
    for (const [k, v] of Object.entries(raw.presetTaskOverrides)) {
      if (typeof v === 'boolean') presetTaskOverrides[k] = v;
    }
  }
  const rawCollapse = raw.codeBlockCollapseMode;
  const codeBlockCollapseMode: CodeBlockCollapseMode =
    rawCollapse === 'all' || rawCollapse === 'frontend_only' || rawCollapse === 'none'
      ? rawCollapse
      : 'frontend_only';
  const rawDepth = typeof raw.renderDepth === 'number' ? raw.renderDepth : Number(raw.renderDepth);
  const renderDepth = Number.isFinite(rawDepth) && rawDepth >= 0 ? Math.floor(rawDepth) : 0;
  return {
    masterEnabled: asBool(raw.masterEnabled, true),
    inlineHtmlRenderEnabled: asBool(raw.inlineHtmlRenderEnabled, true),
    renderDepth,
    ignoreHiddenFloors: asBool(raw.ignoreHiddenFloors, false),
    codeBlockCollapseMode,
    allowStreamingHtmlRender: asBool(raw.allowStreamingHtmlRender, false),
    floorDisplayRange,
    presetTaskOverrides,
    tavernHelperEnabled: asBool(raw.tavernHelperEnabled, true),
    allowExternalCdn: asBool(raw.allowExternalCdn, true),
    showScriptButtonsBar: asBool(raw.showScriptButtonsBar, true),
    verboseScriptLogs: asBool(raw.verboseScriptLogs, false),
  };
}

const TASKS_COL = 'tavern_scheduled_tasks';
const PREFS_COL = 'settings';
const PREFS_ID = 'xiaobai_runtime_v1';

export class ScheduledTaskStore {
  constructor(private readonly storage: StoragePort) {}

  async listTasks(): Promise<XiaobaiScheduledTask[]> {
    const rows = await this.storage.list(TASKS_COL);
    return rows.map((r) => r.payload as unknown as XiaobaiScheduledTask);
  }

  async saveTask(task: XiaobaiScheduledTask): Promise<XiaobaiScheduledTask> {
    const updated = { ...task, updatedAt: Date.now() };
    await this.storage.put(TASKS_COL, updated.id, updated as unknown as Record<string, unknown>);
    return updated;
  }

  async deleteTask(id: string): Promise<void> {
    await this.storage.remove(TASKS_COL, id);
  }

  async loadPrefs(): Promise<XiaobaiRuntimePrefs> {
    const rec = await this.storage.get(PREFS_COL, PREFS_ID);
    return normalizeXiaobaiRuntimePrefs(rec?.payload);
  }

  async savePrefs(prefs: XiaobaiRuntimePrefs): Promise<XiaobaiRuntimePrefs> {
    const normalized = normalizeXiaobaiRuntimePrefs(prefs);
    await this.storage.put(
      PREFS_COL,
      PREFS_ID,
      normalized as unknown as Record<string, unknown>,
    );
    return normalized;
  }
}
