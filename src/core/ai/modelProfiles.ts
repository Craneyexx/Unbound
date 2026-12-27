import { normalizeEndpointUrl, isCleartextApproved } from '@core/net/endpointPolicy.js';
import { normalizeVaultOrigin } from '@core/net/vaultRef.js';
import type { SecretVaultPort, StoragePort } from '@core/ports/index.js';

export type AiProviderKind = 'openai' | 'gemini';
export type RoutePurpose = 'chat' | 'image' | 'embedding' | 'tts';
export type ReasoningEffort = 'default' | 'none' | 'low' | 'medium' | 'high' | 'xhigh';
export type FeatureModelRole = 'chat' | 'deconstruction' | 'summary' | 'suggestions';

export const REASONING_EFFORT_OPTIONS: readonly {
  value: ReasoningEffort;
  label: string;
  hint: string;
}[] = [
  { value: 'default', label: 'Default（默认跟随）', hint: '不附带思考强度参数，由接口默认策略决定' },
  { value: 'none', label: 'None（关闭思考）', hint: '直出正文/JSON，速度最快（适合拆书与快速模型）' },
  { value: 'low', label: 'Low（轻度）', hint: '简短推演，兼顾响应速度与逻辑连贯' },
  { value: 'medium', label: 'Medium（标准）', hint: '推荐：正文叙事与人物推理平衡' },
  { value: 'high', label: 'High（深度）', hint: '长线伏笔、复杂智斗与精雕文笔' },
  { value: 'xhigh', label: 'XHigh（极限）', hint: '最高推理预算，耗时更长（需较大 max_tokens 配额）' },
] as const;

export function reasoningEffortLabel(effort?: ReasoningEffort): string {
  switch (effort) {
    case 'none':
      return 'Thinking: None';
    case 'low':
      return 'Thinking: Low';
    case 'medium':
      return 'Thinking: Medium';
    case 'high':
      return 'Thinking: High';
    case 'xhigh':
      return 'Thinking: XHigh';
    default:
      return 'Thinking: Default';
  }
}

export interface FeatureModelRouting {
  chatProfileId: string | null;
  deconstructionProfileId: string | null;
  summaryProfileId: string | null;
  suggestionsProfileId: string | null;
  /** Optional Gemini native route for Decision 2 smart fate adjudication (`null` = local zero-latency). */
  decisionProfileId?: string | null;
  /** Optional decision model name (defaults to `gemini-decision-2`). */
  decisionModel?: string | null;
}

export const DEFAULT_FEATURE_ROUTING: FeatureModelRouting = {
  chatProfileId: null,
  deconstructionProfileId: null,
  summaryProfileId: null,
  suggestionsProfileId: null,
  decisionProfileId: null,
  decisionModel: 'gemini-decision-2',
};

export const FEATURE_MODEL_ROLE_META: Record<
  FeatureModelRole,
  { key: keyof FeatureModelRouting; title: string; detail: string }
> = {
  chat: {
    key: 'chatProfileId',
    title: '正文续写（主对话）',
    detail: '剧场核心叙事与重生成所使用的首选文字模型',
  },
  deconstruction: {
    key: 'deconstructionProfileId',
    title: 'AI 拆书与序幕',
    detail: '穿书建卡第 1 步世界情报拆书与第 4 步流式序幕生成',
  },
  summary: {
    key: 'summaryProfileId',
    title: '摘要、场记与人物审阅',
    detail: '后台 AI 场记（连续性账本/状态锚点/时间线偏离）、人物审阅、记忆补记与前情润色（推荐快速低价模型，不占主 AI 额度）',
  },
  suggestions: {
    key: 'suggestionsProfileId',
    title: 'AI 情境建议',
    detail: '剧场内点击 AI 情境建议生成下一幕备选行动',
  },
};

export interface ModelProfile {
  id: string;
  label: string;
  provider: AiProviderKind;
  purpose?: RoutePurpose;
  baseUrl: string;
  /** When true, send requests to `baseUrl` verbatim without appending standard API paths. */
  exactEndpoint?: boolean;
  model: string;
  reasoningEffort?: ReasoningEffort;
  approvedCleartextBaseUrl: string | null;
  enabled: boolean;
  priority: number;
  updatedAt: number;
}
export interface AssistanceSettings {
  people: boolean;
  recap: boolean;
  fallback: boolean;
  /** Stage 7D: Background AI Story Chronicler (continuity ledger, state anchor, semantic conflicts & canon timeline via summary model). */
  chronicle?: boolean;
}

export interface TransportSettings {
  /** true = SSE 流式传输（默认），false = 非流式整包 JSON 返回 */
  streamEnabled: boolean;
  /** 首字超时（秒，仅流式模式下生效）；null 表示不限制（默认 60 秒） */
  firstTokenTimeoutSec: number | null;
  /** 全部超时（秒）；null 表示不限制（默认 null / 不限） */
  totalTimeoutSec: number | null;
}

export const DEFAULT_TRANSPORT_SETTINGS: TransportSettings = {
  streamEnabled: true,
  firstTokenTimeoutSec: 60,
  totalTimeoutSec: null,
};

function normalizeTimeoutSeconds(
  raw: unknown,
  fallback: number | null,
): number | null {
  if (raw === null || raw === 0 || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw <= 0) return null;
    return Math.max(1, Math.round(raw));
  }
  if (typeof raw === 'string') {
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.max(1, Math.round(parsed));
  }
  return fallback;
}

export function normalizeTransportSettings(
  raw?: Partial<TransportSettings> | null,
): TransportSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TRANSPORT_SETTINGS };
  return {
    streamEnabled: raw.streamEnabled !== false,
    firstTokenTimeoutSec:
      'firstTokenTimeoutSec' in raw
        ? normalizeTimeoutSeconds(raw.firstTokenTimeoutSec, DEFAULT_TRANSPORT_SETTINGS.firstTokenTimeoutSec)
        : DEFAULT_TRANSPORT_SETTINGS.firstTokenTimeoutSec,
    totalTimeoutSec:
      'totalTimeoutSec' in raw
        ? normalizeTimeoutSeconds(raw.totalTimeoutSec, DEFAULT_TRANSPORT_SETTINGS.totalTimeoutSec)
        : DEFAULT_TRANSPORT_SETTINGS.totalTimeoutSec,
  };
}

const COLLECTION = 'model_profiles';
const OPTIONS = 'model_options';
const DEFAULTS: AssistanceSettings = { people: false, recap: true, fallback: false, chronicle: false };
type RecordWithSlot = ModelProfile & { slot?: string | null };
type ProfileInput = Omit<ModelProfile, 'updatedAt'> & {
  apiKey?: string;
  keepExistingKey?: boolean;
  /** Securely clones an existing route's vaulted key only when baseUrl & provider match. */
  copyKeyFromProfileId?: string | null;
};
export function vaultKeyForProfile(profileId: string): string {
  return 'unbound_profile_key:' + profileId;
}

function slotOf(record: RecordWithSlot) {
  // Old installations used a fixed key per id. New keys are staged independently.
  return record.slot === undefined ? vaultKeyForProfile(record.id) : record.slot;
}

export function chatProfiles(profiles: ModelProfile[]) {
  return profiles.filter(p => p.enabled && (p.purpose ?? 'chat') === 'chat');
}

export function ttsProfiles(profiles: ModelProfile[]) {
  return profiles.filter(p => p.enabled && p.purpose === 'tts');
}

export function resolveFeatureProfiles(
  profiles: ModelProfile[],
  routing: FeatureModelRouting | null | undefined,
  role: FeatureModelRole,
  allowFallback = false,
): ModelProfile[] {
  const enabled = chatProfiles(profiles);
  if (enabled.length === 0) return [];
  const r = routing ?? DEFAULT_FEATURE_ROUTING;
  const roleId = r[FEATURE_MODEL_ROLE_META[role].key];
  const chatId = r.chatProfileId;
  const primary =
    (roleId ? enabled.find((p) => p.id === roleId) : undefined) ??
    (chatId ? enabled.find((p) => p.id === chatId) : undefined) ??
    enabled[0];
  if (!primary) return [];
  if (!allowFallback) return [primary];
  return [primary, ...enabled.filter((p) => p.id !== primary.id)];
}

export class ModelProfileStore {
  private pending = Promise.resolve();
  private readonly originBoundSlots = new Set<string>();
  constructor(
    private readonly storage: StoragePort,
    private readonly vault: SecretVaultPort,
  ) {}

  private serial<T>(operation: () => Promise<T>) {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  async getAssistance(): Promise<AssistanceSettings> {
    const options = (await this.storage.get(OPTIONS, 'assistance'))?.payload;
    return options
      ? {
          people: options.people === true,
          recap: options.recap !== false,
          fallback: options.fallback === true,
          chronicle: options.chronicle === true,
        }
      : { ...DEFAULTS };
  }

  async saveAssistance({ people, recap, fallback, chronicle = false }: AssistanceSettings) {
    await this.serial(() =>
      this.storage.put(OPTIONS, 'assistance', { people, recap, fallback, chronicle }),
    );
  }

  async getTransportSettings(): Promise<TransportSettings> {
    const raw = (await this.storage.get(OPTIONS, 'transport'))?.payload;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_TRANSPORT_SETTINGS };
    return normalizeTransportSettings(raw as Partial<TransportSettings>);
  }

  async saveTransportSettings(next: TransportSettings): Promise<TransportSettings> {
    const normalized = normalizeTransportSettings(next);
    await this.serial(() =>
      this.storage.put(OPTIONS, 'transport', normalized as unknown as Record<string, unknown>),
    );
    return normalized;
  }

  async getFeatureRouting(): Promise<FeatureModelRouting> {
    const raw = (await this.storage.get(OPTIONS, 'feature_routing'))?.payload;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_FEATURE_ROUTING };
    const pick = (k: keyof FeatureModelRouting) =>
      typeof raw[k] === 'string' && (raw[k] as string).trim() ? (raw[k] as string).trim() : null;
    return {
      chatProfileId: pick('chatProfileId'),
      deconstructionProfileId: pick('deconstructionProfileId'),
      summaryProfileId: pick('summaryProfileId'),
      suggestionsProfileId: pick('suggestionsProfileId'),
      decisionProfileId: pick('decisionProfileId'),
      decisionModel: pick('decisionModel') ?? 'gemini-decision-2',
    };
  }

  async saveFeatureRouting(routing: FeatureModelRouting): Promise<FeatureModelRouting> {
    const normalized: FeatureModelRouting = {
      chatProfileId: routing.chatProfileId || null,
      deconstructionProfileId: routing.deconstructionProfileId || null,
      summaryProfileId: routing.summaryProfileId || null,
      suggestionsProfileId: routing.suggestionsProfileId || null,
      decisionProfileId: routing.decisionProfileId || null,
      decisionModel: routing.decisionModel?.trim() || 'gemini-decision-2',
    };
    await this.serial(() =>
      this.storage.put(OPTIONS, 'feature_routing', normalized as unknown as Record<string, unknown>),
    );
    return normalized;
  }

  private async read(id: string) {
    return (await this.storage.get(COLLECTION, id))?.payload as unknown as RecordWithSlot | undefined;
  }

  async listProfiles(): Promise<ModelProfile[]> {
    await this.pending;
    const records = await this.storage.list(COLLECTION);
    const order = (await this.storage.get(OPTIONS, 'order'))?.payload.ids;
    const rank = new Map<string, number>(Array.isArray(order) ? order.map((id,i) => [id,i]) : []);
    return records.map(r => {
      const {slot: _privateSlot, ...p} = r.payload as unknown as RecordWithSlot;
      return p;
    }).sort((a,b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
      || a.priority - b.priority || b.updatedAt - a.updatedAt)
      .map((p,priority) => ({...p, priority}));
  }

  // A single ordered record avoids half-applied swaps if the disk fills.
  async reorder(ids: string[]): Promise<void> {
    await this.serial(async () => {
      const current = (await this.storage.list(COLLECTION)).map(r=>r.id);
      const selected = new Set(ids);
      if (selected.size !== ids.length || ids.some(id => !current.includes(id)))
        throw new Error('路线列表已变化，请刷新后重排。');
      await this.storage.put(OPTIONS, 'order', { ids: [...ids, ...current.filter(id=>!selected.has(id))] });
    });
  }

  saveProfile(input: ProfileInput): Promise<ModelProfile> {
    return this.serial(async () => {
      const norm = normalizeEndpointUrl(input.baseUrl);
      if (!norm.ok) throw new Error(norm.message);
      const {baseUrl, requiresCleartextApproval} = norm.endpoint;
      const existing = await this.read(input.id);
      const purpose = input.purpose ?? existing?.purpose ?? 'chat';
      if (purpose !== 'chat' && input.provider !== 'openai')
        throw new Error('生图、语音与向量路线需要 OpenAI 兼容协议。');
      const profile: ModelProfile = {
        id: input.id, purpose,
        label: input.label.trim() || input.model.trim() || '未命名路线',
        provider: input.provider, baseUrl, model: input.model.trim(),
        ...(input.exactEndpoint ? { exactEndpoint: true } : {}),
        ...(input.reasoningEffort && input.reasoningEffort !== 'default'
          ? { reasoningEffort: input.reasoningEffort }
          : {}),
        approvedCleartextBaseUrl: requiresCleartextApproval && input.approvedCleartextBaseUrl === baseUrl
          ? baseUrl : null,
        enabled: purpose !== 'embedding' && input.enabled,
        priority: input.priority,
        updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
      };
      if (profile.enabled && !isCleartextApproved(norm.endpoint, profile.approvedCleartextBaseUrl))
        throw new Error('请先确认明文地址。');
      const previous = existing && slotOf(existing);
      const keep = existing && existing.baseUrl === baseUrl && existing.provider === input.provider
        && (existing.purpose ?? 'chat') === purpose && (input.apiKey === undefined || input.keepExistingKey);
      const allowedOrigin = normalizeVaultOrigin(baseUrl);
      let secret = input.apiKey?.trim() ?? '';
      let copiedFromSourceSlot: string | null = null;
      if (!secret && !keep && input.copyKeyFromProfileId) {
        const source = await this.read(input.copyKeyFromProfileId);
        if (source && source.baseUrl === baseUrl && source.provider === input.provider) {
          const sourceSlot = slotOf(source);
          if (sourceSlot) {
            copiedFromSourceSlot = sourceSlot;
          }
        }
      }
      const needsNewSlot = Boolean(secret || copiedFromSourceSlot);
      const slot = needsNewSlot
        ? vaultKeyForProfile(profile.id) + ':' + profile.updatedAt + ':' + Math.random().toString(36).slice(2)
        : keep && previous ? previous : null;
      if (slot && secret) {
        await this.vault.setSecret(slot, secret, { allowedOrigin });
      } else if (slot && copiedFromSourceSlot) {
        if (this.vault.copySecret) {
          const copied = await this.vault.copySecret(copiedFromSourceSlot, slot, { allowedOrigin });
          if (!copied) {
            secret = '';
          }
        } else {
          secret = (await this.vault.getSecret(copiedFromSourceSlot))?.trim() ?? '';
          if (secret) await this.vault.setSecret(slot, secret, { allowedOrigin });
        }
      }
      const stagedSecret = Boolean(slot && (secret || (copiedFromSourceSlot && this.vault.copySecret)));
      try {
        await this.storage.put(COLLECTION, profile.id, { ...profile, slot });
      } catch (error) {
        // A reply can be lost after the SQLite transaction has committed.
        // Only reclaim a staged credential when it is known to be unreferenced.
        const current = await this.storage.get(COLLECTION, profile.id).catch(() => undefined);
        if (current === undefined) throw error;
        if (!current || current.payload.updatedAt !== profile.updatedAt || current.payload.slot !== slot) {
          if (stagedSecret && slot) await this.vault.deleteSecret(slot).catch(() => {});
          throw error;
        }
      }
      if (previous && previous !== slot) await this.vault.deleteSecret(previous);
      return profile;
    });
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.serial(async () => {
      const record = await this.read(id);
      if (!record) throw new Error('路线已删除，请刷新。');
      const norm = normalizeEndpointUrl(record.baseUrl);
      if (enabled && (!norm.ok || !isCleartextApproved(norm.endpoint,record.approvedCleartextBaseUrl)))
        throw new Error('请先编辑并确认明文地址。');
      const write = (p:RecordWithSlot, value:boolean) =>
        this.storage.put(COLLECTION, p.id, { ...p, enabled:value, updatedAt:Math.max(Date.now(), p.updatedAt+1) });
      if (enabled && record.purpose === 'embedding') {
        for (const entry of await this.storage.list(COLLECTION)) {
          const other = entry.payload as unknown as RecordWithSlot;
          if (other.id !== id && other.purpose === 'embedding' && other.enabled) await write(other,false);
        }
      }
      await write(record,enabled);
    });
  }

  getProfileApiKey(profileId: string, expected?: ModelProfile): Promise<string | null> {
    return this.serial(async () => {
      const p = await this.read(profileId);
      if (expected && (!p || !p.enabled || p.id !== expected.id || p.updatedAt !== expected.updatedAt
        || p.baseUrl !== expected.baseUrl || p.model !== expected.model || p.purpose !== expected.purpose
        || p.provider !== expected.provider)) throw new Error('路线已变化，请重新核对。');
      const slot = p && slotOf(p);
      if (p && slot && !this.originBoundSlots.has(slot) && this.vault.copySecret) {
        const allowedOrigin = normalizeVaultOrigin(p.baseUrl);
        if (allowedOrigin) {
          await this.vault.copySecret(slot, slot, { allowedOrigin }).catch(() => false);
        }
        this.originBoundSlots.add(slot);
      }
      return slot ? this.vault.getSecret(slot) : null;
    });
  }

  async deleteProfile(profileId: string): Promise<void> {
    await this.serial(async () => {
      const p = await this.read(profileId);
      await this.storage.remove(COLLECTION, profileId);
      const slot = p && slotOf(p);
      if (slot) await this.vault.deleteSecret(slot);
    });
  }
}
