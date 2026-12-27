import { normalizeRegexScript, type TavernRegexScript } from './regexPipeline.js';
import { stripConnectionCredentials } from './sanitize.js';
import {
  extractPresetScheduledTasks,
  extractPresetXiaobaiRegexBindings,
  type XiaobaiScheduledTask,
} from './scheduledTasks.js';
import {
  extractSPresetConfig,
  parseExcludeBodyKeys,
  parsePromptPostProcessingMode,
  type PromptPostProcessingMode,
  type SPresetConfig,
} from './spresetEngine.js';

export type PresetPromptRole = 'system' | 'user' | 'assistant';

export interface TavernHelperScriptEntry {
  id: string;
  name: string;
  content: string;
  enabled: boolean;
  button?: {
    enabled: boolean;
    buttons: Array<{ name: string; visible: boolean }>;
  };
  data?: Record<string, unknown>;
  info?: string;
  raw: Record<string, unknown>;
}

export interface TavernPresetPrompt {
  identifier: string;
  name: string;
  role: PresetPromptRole;
  content: string;
  enabled: boolean;
  marker?: boolean;
  system_prompt?: boolean;
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  [extra: string]: unknown;
}

export interface TavernSamplingParams {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  top_a?: number;
  min_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  max_tokens?: number;
  seed?: number;
  stop?: string[];
  [extra: string]: unknown;
}

export interface TavernPreset {
  id: string;
  name: string;
  source: 'builtin' | 'imported';
  prompts: TavernPresetPrompt[];
  order: Array<{ identifier: string; enabled: boolean; [extra: string]: unknown }>;
  /** Index in raw.prompt_order. Body edits are shared, order and switches are per group. */
  selectedOrderIndex?: number;
  sampling: TavernSamplingParams;
  customIncludeBody?: Record<string, unknown>;
  /** Sanitized original JSON preserved verbatim for lossless round-trip & unknown field passthrough */
  raw: Record<string, unknown>;
  strippedCredentialKeys: string[];
  updatedAt: number;
}

export const DEFAULT_UNBOUND_PRESET: TavernPreset = {
  id: 'unbound-default-preset',
  name: '未完 · 通用叙事预设',
  source: 'builtin',
  prompts: [
    {
      identifier: 'main',
      name: '核心叙事准则',
      role: 'system',
      enabled: true,
      content: [
        '你是「未完（Unbound）」互动叙事引擎。',
        '1. 世界观自适应：严格遵循当前原著摘录、角色卡与世界书所确立的题材、时代、力量体系、语言风格与物理规律，不强行套用无关题材套路。',
        '2. 零 OOC 与人物弧光：所有角色保持既定性格、立场、记忆、外貌穿搭与说话方式；角色只知道自己合理获知的信息。',
        '3. 承接用户行动：忠实回应 {{user}} 的选择与细节，推进具体可感的场景、动作、对话与因果后果，不替 {{user}} 擅自决定重大意愿。',
        '4. 留白与推进并重：用沉浸式文学质感描写当下，在自然转折处留出可继续介入的空间。',
      ].join('\n'),
    },
    {
      identifier: 'worldInfoBefore',
      name: '世界书（角色前）',
      role: 'system',
      enabled: true,
      marker: true,
      content: '',
    },
    {
      identifier: 'charDescription',
      name: '角色/原著设定',
      role: 'system',
      enabled: true,
      marker: true,
      content: '',
    },
    {
      identifier: 'personaDescription',
      name: '玩家身份设定',
      role: 'system',
      enabled: true,
      marker: true,
      content: '',
    },
    {
      identifier: 'worldInfoAfter',
      name: '世界书（角色后）',
      role: 'system',
      enabled: true,
      marker: true,
      content: '',
    },
    {
      identifier: 'chatHistory',
      name: '对话历史',
      role: 'system',
      enabled: true,
      marker: true,
      content: '',
    },
    {
      identifier: 'jailbreak',
      name: '叙事收束提醒',
      role: 'system',
      enabled: true,
      content: '直接输出故事正文，保持上下文连续与人物一致性。',
    },
  ],
  order: [
    { identifier: 'main', enabled: true },
    { identifier: 'worldInfoBefore', enabled: true },
    { identifier: 'charDescription', enabled: true },
    { identifier: 'personaDescription', enabled: true },
    { identifier: 'worldInfoAfter', enabled: true },
    { identifier: 'chatHistory', enabled: true },
    { identifier: 'jailbreak', enabled: true },
  ],
  sampling: {
    temperature: 0.85,
    top_p: 0.95,
  },
  raw: {},
  strippedCredentialKeys: [],
  updatedAt: 0,
};

function toRole(raw: unknown): PresetPromptRole {
  if (raw === 'user' || raw === 'assistant' || raw === 'system') return raw;
  return 'system';
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

type Fields = Record<string, unknown>;
type OrderGroup = { index: number; characterId: string; rows: unknown[] };

const slotNames = new Map([
  ['worldInfoBefore', '世界书（角色前）'],
  ['charDescription', '角色描述'],
  ['charPersonality', '角色性格'],
  ['scenario', '场景设定'],
  ['personaDescription', '玩家身份'],
  ['worldInfoAfter', '世界书（角色后）'],
  ['dialogueExamples', '对话示例'],
  ['chatHistory', '对话历史'],
]);

function isObject(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function slot(identifier: string): TavernPresetPrompt {
  return {
    identifier,
    name: slotNames.get(identifier) ?? identifier,
    role: 'system',
    content: '',
    enabled: true,
    marker: true,
  };
}

function orderGroups(raw: Fields): OrderGroup[] {
  if (!Array.isArray(raw.prompt_order)) return [];
  const groups: OrderGroup[] = [];
  raw.prompt_order.forEach((item, index) => {
    if (isObject(item) && Array.isArray(item.order)) {
      groups.push({ index, characterId: String(item.character_id ?? index), rows: item.order });
    }
  });
  return groups;
}

function defaultGroup(groups: OrderGroup[]): OrderGroup | undefined {
  return groups.find((g) => g.characterId === '100001') ?? groups[groups.length - 1];
}

function readSwitch(value: unknown, fallback: boolean): boolean {
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  return fallback;
}

function readOrder(rows: unknown[], definitions?: TavernPresetPrompt[]): TavernPreset['order'] {
  const defaults = new Map(definitions?.map((p) => [p.identifier, p.enabled]));
  return rows
    .filter(isObject)
    .filter((o) => o.identifier != null && String(o.identifier).trim())
    .map((o) => {
      const identifier = String(o.identifier);
      return { ...o, identifier, enabled: readSwitch(o.enabled, defaults.get(identifier) ?? true) };
    });
}

function groupWithEdits(preset: TavernPreset): unknown[] {
  // Merge by identifier so previously saved versions (whose order omitted extra
  // fields) also retain author metadata when switching groups or exporting.
  const groups = orderGroups(preset.raw);
  const selected =
    groups.find((g) => g.index === preset.selectedOrderIndex) ?? defaultGroup(groups);
  const original: unknown[] = Array.isArray(preset.raw.prompt_order) ? preset.raw.prompt_order : [];
  const flat = !selected && Array.isArray(preset.raw.prompt_order);
  const rows = selected?.rows ?? (flat ? original : []);
  const previous = new Map(readOrder(rows).map((row) => [row.identifier, row]));
  const order: unknown[] = preset.order.map((row) => ({ ...previous.get(row.identifier), ...row }));
  // Non-prompt rows are opaque extension data, never executable prompts.
  rows.forEach((row, i) => {
    if (!isObject(row) || row.identifier == null || !String(row.identifier).trim())
      order.splice(i, 0, row);
  });
  if (flat) return order;
  const result = [...original];
  if (selected) result[selected.index] = { ...(original[selected.index] as Fields), order };
  else result.push({ character_id: 100001, order });
  return result;
}

export function listPresetOrderGroups(preset: TavernPreset) {
  const groups = orderGroups(preset.raw);
  if (!groups.length) {
    return [{ index: 0, characterId: '100001', selected: true, count: preset.order.length }];
  }
  const active = groups.find((g) => g.index === preset.selectedOrderIndex) ?? defaultGroup(groups);
  return groups.map((g) => ({
    index: g.index,
    characterId: g.characterId,
    selected: g === active,
    count: g === active ? preset.order.length : readOrder(g.rows).length,
  }));
}

export function selectPresetOrderGroup(preset: TavernPreset, index: number): TavernPreset {
  const groups = orderGroups(preset.raw);
  const next = groups.find((g) => g.index === index);
  const current = groups.find((g) => g.index === preset.selectedOrderIndex) ?? defaultGroup(groups);
  if (!next || current === next) return preset;
  return {
    ...preset,
    raw: { ...preset.raw, prompt_order: groupWithEdits(preset) },
    selectedOrderIndex: index,
    order: readOrder(next.rows, preset.prompts),
    updatedAt: Date.now(),
  };
}

export function createTavernPreset(name: string): TavernPreset {
  const prompts: TavernPresetPrompt[] = [
    { identifier: 'main', name: '主系统提示', role: 'system', content: '', enabled: true },
    slot('worldInfoBefore'),
    slot('charDescription'),
    slot('charPersonality'),
    slot('scenario'),
    slot('personaDescription'),
    slot('worldInfoAfter'),
    slot('dialogueExamples'),
    { identifier: 'authorNote', name: '作者注', role: 'system', content: '', enabled: true },
    slot('chatHistory'),
    { identifier: 'jailbreak', name: '历史后指令', role: 'system', content: '', enabled: true },
  ];
  return {
    id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    source: 'imported',
    prompts,
    raw: {},
    sampling: {},
    order: prompts.map(({ identifier, enabled }) => ({ identifier, enabled })),
    strippedCredentialKeys: [],
    updatedAt: Date.now(),
  };
}

export function addPresetPrompt(
  preset: TavernPreset,
  prompt: Pick<TavernPresetPrompt, 'name' | 'role' | 'content'>,
): TavernPreset {
  const taken = new Set([...preset.prompts, ...preset.order].map((item) => item.identifier));
  let identifier = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  while (taken.has(identifier)) identifier += '_';
  return {
    ...preset,
    prompts: [...preset.prompts, { ...prompt, identifier, enabled: true }],
    order: [...preset.order, { identifier, enabled: true }],
    updatedAt: Date.now(),
  };
}

export function setPresetPromptAssigned(
  preset: TavernPreset,
  identifier: string,
  assigned: boolean,
): TavernPreset {
  if (preset.order.some((row) => row.identifier === identifier) === assigned) return preset;
  if (!preset.prompts.some((item) => item.identifier === identifier)) return preset;
  return {
    ...preset,
    order: assigned
      ? [...preset.order, { identifier, enabled: false }]
      : preset.order.filter((row) => row.identifier !== identifier),
    updatedAt: Date.now(),
  };
}

export function deletePresetPrompt(preset: TavernPreset, identifier: string): TavernPreset {
  if (!preset.prompts.some((item) => item.identifier === identifier)) return preset;
  return {
    ...preset,
    prompts: preset.prompts.filter((item) => item.identifier !== identifier),
    order: preset.order.filter((row) => row.identifier !== identifier),
    updatedAt: Date.now(),
  };
}

const samplingFields = {
  temperature: ['temperature', 'temp'],
  top_p: ['top_p', 'topP'],
  top_k: ['top_k', 'topK'],
  frequency_penalty: ['frequency_penalty', 'freq_pen', 'frequencyPenalty'],
  presence_penalty: ['presence_penalty', 'pres_pen', 'presencePenalty'],
  max_tokens: ['openai_max_tokens', 'max_tokens', 'max_response_tokens', 'maxOutputTokens'],
} as const;

function readSampling(source: Fields): TavernSamplingParams {
  const sampling: TavernSamplingParams = {};
  for (const [key, aliases] of Object.entries(samplingFields)) {
    const value = aliases
      .map((alias) => asFiniteNumber(source[alias]))
      .find((n) => n !== undefined);
    if (value === undefined) continue;
    if (key === 'max_tokens') {
      if (value >= 1) sampling.max_tokens = Math.floor(value);
    } else sampling[key] = value;
  }
  const topA = asFiniteNumber(source.top_a);
  const minP = asFiniteNumber(source.min_p);
  const rep = asFiniteNumber(source.repetition_penalty ?? source.rep_pen);
  const seed = asFiniteNumber(source.seed);
  if (topA !== undefined) sampling.top_a = topA;
  if (minP !== undefined) sampling.min_p = minP;
  if (rep !== undefined) sampling.repetition_penalty = rep;
  if (seed !== undefined && seed >= 0) sampling.seed = Math.floor(seed);
  if (Array.isArray(source.stop))
    sampling.stop = source.stop.filter((s): s is string => typeof s === 'string');
  return sampling;
}

function readPrompts(source: Fields): TavernPresetPrompt[] {
  const definitions = Array.isArray(source.prompts) ? source.prompts.filter(isObject) : [];
  const prompts = definitions.map((item, idx): TavernPresetPrompt => {
    const identifier =
      (typeof item.identifier === 'string' && item.identifier.trim()) ||
      typeof item.identifier === 'number'
        ? String(item.identifier)
        : `prompt_${idx}`;
    const content = typeof item.content === 'string' ? item.content : '';
    return {
      ...item,
      identifier,
      name:
        (typeof item.name === 'string' && item.name.trim()) ||
        slotNames.get(identifier) ||
        identifier,
      role: toRole(item.role),
      content,
      enabled: readSwitch(item.enabled, true),
      marker: readSwitch(item.marker, false) || (slotNames.has(identifier) && !content.trim()),
      forbid_overrides: readSwitch(item.forbid_overrides, false),
      injection_position: asFiniteNumber(item.injection_position),
      injection_depth: asFiniteNumber(item.injection_depth),
      injection_order: asFiniteNumber(item.injection_order),
    };
  });
  if (!prompts.length) {
    const main = [source.main_prompt, source.system_prompt].find(
      (p): p is string => typeof p === 'string' && !!p,
    );
    if (main) {
      prompts.push({
        identifier: 'main',
        name: '主系统提示',
        role: 'system',
        content: main,
        enabled: true,
      });
    }
    prompts.push(
      slot('worldInfoBefore'),
      slot('charDescription'),
      slot('personaDescription'),
      slot('worldInfoAfter'),
      slot('chatHistory'),
    );
  }
  return prompts;
}

export function parseTavernPresetJson(
  rawInput: string,
  fallbackName = '导入的酒馆预设',
): TavernPreset {
  const parsed: unknown = JSON.parse(rawInput.replace(/^\uFEFF/, ''));
  if (!isObject(parsed)) throw new Error('预设 JSON 顶层必须是对象。');
  const { value: raw, strippedKeys } = stripConnectionCredentials(parsed);
  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    (typeof raw.preset_name === 'string' && raw.preset_name.trim()) ||
    fallbackName;
  const prompts = readPrompts(raw);
  const groups = orderGroups(raw);
  const selected =
    groups.find((g) => g.index === raw.unbound_selected_order) ?? defaultGroup(groups);
  const rows = selected?.rows ?? (Array.isArray(raw.prompt_order) ? raw.prompt_order : undefined);
  const order = rows
    ? readOrder(rows, prompts)
    : prompts.map(({ identifier, enabled }) => ({ identifier, enabled }));

  // Some exports reference built-in slots exclusively in prompt_order.
  const defined = new Set(prompts.map((p) => p.identifier));
  const includeSlot = (id: string) => {
    if (!defined.has(id) && slotNames.has(id)) {
      prompts.push(slot(id));
      defined.add(id);
    }
  };
  for (const row of order) includeSlot(row.identifier);
  for (const group of groups) {
    for (const row of readOrder(group.rows)) includeSlot(row.identifier);
  }
  // Keep the implicit history of old, flat presets editable. An explicit order
  // with a disabled/removed history marker, even an empty order, is intentional.
  if (!defined.has('chatHistory')) {
    includeSlot('chatHistory');
    if (!rows) order.push({ identifier: 'chatHistory', enabled: true });
  }

  let customIncludeBody: Fields | undefined;
  if (typeof raw.custom_include_body === 'string' && raw.custom_include_body.trim()) {
    try {
      const parsedBody: unknown = JSON.parse(raw.custom_include_body);
      if (isObject(parsedBody)) customIncludeBody = stripConnectionCredentials(parsedBody).value;
    } catch {
      // Unknown custom syntax remains author data. It is never evaluated as code.
    }
  } else if (isObject(raw.custom_include_body)) customIncludeBody = raw.custom_include_body;
  return {
    id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    source: 'imported',
    prompts,
    order,
    selectedOrderIndex: selected?.index,
    sampling: readSampling(raw),
    customIncludeBody,
    raw,
    strippedCredentialKeys: strippedKeys,
    updatedAt: Date.now(),
  };
}

function exportedDefinitions(preset: TavernPreset): unknown[] {
  const source = preset.raw.prompts;
  if (!Array.isArray(source)) return preset.prompts;
  const originals = source.filter(isObject);
  const baseline = readPrompts(preset.raw);
  // Slot order is independent of definition order. When an author uses a
  // new representation for a known field, keep it until that field is edited.
  const definitions: unknown[] = preset.prompts.map((prompt, i) => {
    if (!originals[i] || baseline[i]?.identifier !== prompt.identifier) return prompt;
    const edits = Object.entries(prompt).filter(([key, value]) => value !== baseline[i][key]);
    return { ...originals[i], identifier: prompt.identifier, ...Object.fromEntries(edits) };
  });
  source.forEach((raw, idx) => {
    if (!isObject(raw)) definitions.splice(idx, 0, raw);
  });
  return definitions;
}

export function currentPresetFields(preset: TavernPreset): Fields {
  const out: Fields = { ...preset.raw, name: preset.name, prompt_order: groupWithEdits(preset) };
  if (typeof out.preset_name === 'string') out.preset_name = preset.name;
  const main = preset.prompts.find((p) => p.identifier === 'main');
  for (const key of ['main_prompt', 'system_prompt']) {
    if (main && typeof out[key] === 'string' && !Array.isArray(preset.raw.prompts))
      out[key] = main.content;
  }
  out.prompts = exportedDefinitions(preset);
  const groups = orderGroups(preset.raw);
  if (
    preset.selectedOrderIndex !== undefined &&
    (preset.selectedOrderIndex !== defaultGroup(groups)?.index || 'unbound_selected_order' in out)
  ) {
    out.unbound_selected_order = preset.selectedOrderIndex;
  }
  const initial = readSampling(preset.raw);
  for (const [key, aliases] of Object.entries(samplingFields)) {
    const value = preset.sampling[key];
    if (value === undefined && initial[key] === undefined) continue;
    for (const alias of aliases) {
      if (value === undefined) delete out[alias];
      else if (alias === aliases[0] || alias === key || alias in out) out[alias] = value;
    }
  }
  if (preset.customIncludeBody) {
    const clean = stripConnectionCredentials(preset.customIncludeBody).value;
    if (typeof out.custom_include_body === 'string') {
      const body = JSON.stringify(clean);
      try {
        if (JSON.stringify(JSON.parse(out.custom_include_body)) !== body)
          out.custom_include_body = body;
      } catch {
        out.custom_include_body = body;
      }
    } else out.custom_include_body = clean;
  }
  return stripConnectionCredentials(out).value;
}

export function serializeTavernPresetJson(preset: TavernPreset): string {
  return JSON.stringify(currentPresetFields(preset), null, 2);
}

export function togglePresetPromptOrder(preset: TavernPreset, identifier: string): TavernPreset {
  // A shared definition must not leak its switch to another character's list.
  return {
    ...preset,
    order: preset.order.map((row) =>
      row.identifier === identifier ? { ...row, enabled: !row.enabled } : row,
    ),
    updatedAt: Date.now(),
  };
}

export function movePresetPromptOrder(
  preset: TavernPreset,
  identifier: string,
  delta: -1 | 1,
): TavernPreset {
  const idx = preset.order.findIndex((row) => row.identifier === identifier);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= preset.order.length) return preset;
  const order = [...preset.order];
  const [moved] = order.splice(idx, 1);
  order.splice(targetIdx, 0, moved);
  return { ...preset, order, updatedAt: Date.now() };
}

/**
 * Pure Stage 7E extraction helpers — work on both newly imported and previously saved
 * presets because `preset.raw` retains the sanitized original JSON verbatim.
 */
export function getPresetSPresetConfig(preset: TavernPreset | null | undefined): SPresetConfig {
  return extractSPresetConfig(preset?.raw);
}

export function getPresetScheduledTasks(
  preset: TavernPreset | null | undefined,
): XiaobaiScheduledTask[] {
  if (!preset) return [];
  return extractPresetScheduledTasks(preset.raw, preset.id);
}

export function getPresetEmbeddedRegexScripts(
  preset: TavernPreset | null | undefined,
): TavernRegexScript[] {
  if (!preset) return [];
  const rawExt = isObject(preset.raw?.extensions) ? preset.raw.extensions : undefined;
  const baseRows = Array.isArray(rawExt?.regex_scripts) ? rawExt.regex_scripts : [];
  const spreset = extractSPresetConfig(preset.raw);
  const xbRows = extractPresetXiaobaiRegexBindings(preset.raw);

  const seen = new Set<string>();
  const out: TavernRegexScript[] = [];
  const push = (rx: TavernRegexScript) => {
    if (!rx.findRegex || seen.has(rx.id)) return;
    seen.add(rx.id);
    out.push(rx);
  };

  baseRows.forEach((item, idx) => {
    if (!isObject(item)) return;
    push(normalizeRegexScript(item, `${preset.id}_rx_${idx}`));
  });
  for (const rx of spreset.regexBindingScripts) push(rx);
  for (const rx of xbRows) push(rx);
  return out;
}

export function getPresetEmbeddedHelperScripts(
  preset: TavernPreset | null | undefined,
): TavernHelperScriptEntry[] {
  const rawExt = isObject(preset?.raw?.extensions) ? preset!.raw.extensions : undefined;
  const helper = isObject(rawExt?.tavern_helper) ? rawExt.tavern_helper : undefined;
  const scripts = Array.isArray(helper?.scripts) ? helper.scripts : [];

  const flatten = (items: unknown[], inheritedEnabled: boolean): TavernHelperScriptEntry[] => {
    const out: TavernHelperScriptEntry[] = [];
    items.forEach((item, idx) => {
      if (!isObject(item)) return;
      const active = inheritedEnabled && item.enabled !== false && item.enable !== false;
      if (Array.isArray(item.scripts)) {
        out.push(...flatten(item.scripts, active));
        return;
      }
      if (Array.isArray(item.children)) {
        out.push(...flatten(item.children, active));
        return;
      }
      const content = typeof item.content === 'string' ? item.content : '';
      const rawId = typeof item.id === 'string' ? item.id.trim() : '';
      const rawName = typeof item.name === 'string' ? item.name.trim() : '';
      const id = rawId || `helper_${rawName || idx}`;
      const name = rawName || id;
      let button: TavernHelperScriptEntry['button'];
      if (isObject(item.button)) {
        const rows = Array.isArray(item.button.buttons) ? item.button.buttons : [];
        button = {
          enabled: item.button.enabled !== false,
          buttons: rows
            .map((b) => {
              if (typeof b === 'string' && b.trim()) return { name: b.trim(), visible: true };
              if (isObject(b) && typeof b.name === 'string' && b.name.trim()) {
                return { name: b.name.trim(), visible: b.visible !== false };
              }
              return null;
            })
            .filter((b): b is { name: string; visible: boolean } => Boolean(b)),
        };
      }
      out.push({
        id,
        name,
        content,
        enabled: active,
        button,
        data: isObject(item.data) ? item.data : undefined,
        info: typeof item.info === 'string' ? item.info : undefined,
        raw: item,
      });
    });
    return out;
  };

  return flatten(scripts, true);
}

export function getPresetPostProcessing(
  preset: TavernPreset | null | undefined,
): PromptPostProcessingMode {
  if (!preset) return '';
  const spreset = extractSPresetConfig(preset.raw);
  if (spreset.forcedPostProcessing?.enabled && spreset.forcedPostProcessing.mode) {
    return spreset.forcedPostProcessing.mode;
  }
  const direct = parsePromptPostProcessingMode(
    preset.raw?.custom_prompt_post_processing ?? preset.raw?.prompt_post_processing,
  );
  return direct ?? '';
}

export function getPresetCustomExcludeBody(
  preset: TavernPreset | null | undefined,
): string[] {
  if (!preset) return [];
  const spreset = extractSPresetConfig(preset.raw);
  const direct = parseExcludeBodyKeys(preset.raw?.custom_exclude_body);
  const fromSp = spreset.finalRequestProcessing?.enabled
    ? spreset.finalRequestProcessing.excludeKeys
    : [];
  return Array.from(new Set([...direct, ...fromSp]));
}

export function getPresetExtensionNamespaces(preset: TavernPreset | null | undefined): string[] {
  const ext = isObject(preset?.raw?.extensions) ? preset!.raw.extensions : undefined;
  return ext ? Object.keys(ext) : [];
}

export function getPresetOrderGroupMeta(preset: TavernPreset) {
  const groups = orderGroups(preset.raw);
  return groups.map((g) => ({
    index: g.index,
    characterId: g.characterId,
    orderCount: readOrder(g.rows).length,
    hasXiaobaiExt: Boolean(
      Array.isArray(preset.raw.prompt_order) &&
        isObject(preset.raw.prompt_order[g.index]) &&
        isObject((preset.raw.prompt_order[g.index] as Fields).xiaobai_ext),
    ),
  }));
}
