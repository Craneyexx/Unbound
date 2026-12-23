import { normalizeEndpointUrl, isCleartextApproved } from '@core/net/endpointPolicy.js';
import type { SecretVaultPort, StoragePort } from '@core/ports/index.js';

export type AiProviderKind = 'openai' | 'gemini';
export type RoutePurpose = 'chat' | 'image' | 'embedding';
export interface ModelProfile {
  id: string;
  label: string;
  provider: AiProviderKind;
  purpose?: RoutePurpose;
  baseUrl: string;
  model: string;
  approvedCleartextBaseUrl: string | null;
  enabled: boolean;
  priority: number;
  updatedAt: number;
}
export interface AssistanceSettings {
  people: boolean;
  recap: boolean;
  fallback: boolean;
}

const COLLECTION = 'model_profiles';
const OPTIONS = 'model_options';
const DEFAULTS: AssistanceSettings = { people: false, recap: true, fallback: false };
type RecordWithSlot = ModelProfile & { slot?: string | null };
type ProfileInput = Omit<ModelProfile, 'updatedAt'> & { apiKey?: string; keepExistingKey?: boolean };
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

export class ModelProfileStore {
  private pending = Promise.resolve();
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
    return options ? { people: options.people === true, recap: options.recap !== false,
      fallback: options.fallback === true } : { ...DEFAULTS };
  }

  async saveAssistance({people, recap, fallback}: AssistanceSettings) {
    await this.serial(() => this.storage.put(OPTIONS, 'assistance', { people, recap, fallback }));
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
        throw new Error('生图与向量路线需要 OpenAI 兼容协议。');
      const profile: ModelProfile = {
        id: input.id, purpose,
        label: input.label.trim() || input.model.trim() || '未命名路线',
        provider: input.provider, baseUrl, model: input.model.trim(),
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
      const secret = input.apiKey?.trim();
      const slot = secret ? vaultKeyForProfile(profile.id) + ':' + profile.updatedAt + ':' + Math.random().toString(36).slice(2)
        : keep && previous ? previous : null;
      if (slot && secret) await this.vault.setSecret(slot, secret);
      try {
        await this.storage.put(COLLECTION, profile.id, { ...profile, slot });
      } catch (error) {
        // A reply can be lost after the SQLite transaction has committed.
        // Only reclaim a staged credential when it is known to be unreferenced.
        const current = await this.storage.get(COLLECTION, profile.id).catch(() => undefined);
        if (current === undefined) throw error;
        if (!current || current.payload.updatedAt !== profile.updatedAt || current.payload.slot !== slot) {
          if (slot && secret) await this.vault.deleteSecret(slot).catch(() => {});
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
