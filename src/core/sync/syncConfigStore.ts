/**
 * Sync configuration store & runtime controller coordinating:
 * - Persisted non-secret configs for `webdav`, `lan-direct`, and `r2-worker` inside `sync_config`
 * - Optional in-memory E2EE `SyncCryptoSession` (never persisted as plaintext)
 * - Active channel selection (`active_channel`)
 * - `SyncScheduler` (auto-sync on startup/foreground/local-write debounce)
 * - On-demand lazy blob fetch helper (`ensureLocalBlob`)
 *
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports).
 */

import type { FilePort, SecretVaultPort, StreamHttpPort } from '@core/ports/index.js';
import {
  createE2eeVault,
  EncryptedSyncTransport,
  SyncLockedError,
  unlockE2eeWithPassphrase,
  unlockE2eeWithRecoveryKey,
  type SyncCryptoSession,
} from './e2ee.js';
import {
  BearerHttpSyncTransport,
  createDefaultBearerSyncConfig,
  DEFAULT_LAN_VAULT_SLOT,
  DEFAULT_R2_VAULT_SLOT,
  type BearerSyncConfig,
} from './httpSyncTransport.js';
import { SYNC_CONFIG_COL } from './registry.js';
import { SyncEngine } from './syncEngine.js';
import { SyncScheduler } from './syncScheduler.js';
import type { TrackedStoragePort } from './trackedStorage.js';
import {
  DEFAULT_SYNC_SCOPE,
  type SyncEncryptionHeader,
  type SyncRunReport,
  type SyncScopeConfig,
  type SyncTransport,
} from './types.js';
import {
  DEFAULT_WEBDAV_SYNC_CONFIG,
  DEFAULT_WEBDAV_VAULT_SLOT,
  WebDavSyncTransport,
  type WebDavSyncConfig,
} from './webdavTransport.js';

export type SyncChannelId = 'webdav' | 'lan-direct' | 'r2-worker';

const ACTIVE_CHANNEL_ID = 'active_channel';
const WEBDAV_CONFIG_ID = 'webdav';
const LAN_CONFIG_ID = 'lan_direct';
const R2_CONFIG_ID = 'r2_worker';

function normalizeScope(raw?: unknown): SyncScopeConfig {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    includeBooks: s.includeBooks !== false,
    includeDrafts: s.includeDrafts !== false,
    includeModelProfiles: s.includeModelProfiles !== false,
    includeDeconstructionCache: s.includeDeconstructionCache !== false,
    eagerFetchCoversAndPreviews: s.eagerFetchCoversAndPreviews !== false,
    eagerFetchLargeAssets: s.eagerFetchLargeAssets === true,
  };
}

export function normalizeWebDavSyncConfig(raw?: Record<string, unknown> | null): WebDavSyncConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_WEBDAV_SYNC_CONFIG, scope: { ...DEFAULT_SYNC_SCOPE } };
  }
  return {
    enabled: raw.enabled === true,
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '',
    approvedCleartextBaseUrl:
      typeof raw.approvedCleartextBaseUrl === 'string' && raw.approvedCleartextBaseUrl.trim()
        ? raw.approvedCleartextBaseUrl.trim()
        : null,
    username: typeof raw.username === 'string' ? raw.username.trim() : '',
    vaultSlot:
      typeof raw.vaultSlot === 'string' && raw.vaultSlot.trim()
        ? raw.vaultSlot.trim()
        : DEFAULT_WEBDAV_VAULT_SLOT,
    autoSync: raw.autoSync !== false,
    e2eeEnabled: raw.e2eeEnabled === true,
    scope: normalizeScope(raw.scope),
  };
}

export function normalizeBearerSyncConfig(
  raw: Record<string, unknown> | null | undefined,
  defaultSlot: string,
): BearerSyncConfig {
  if (!raw || typeof raw !== 'object') {
    return createDefaultBearerSyncConfig(defaultSlot);
  }
  return {
    enabled: raw.enabled === true,
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '',
    approvedCleartextBaseUrl:
      typeof raw.approvedCleartextBaseUrl === 'string' && raw.approvedCleartextBaseUrl.trim()
        ? raw.approvedCleartextBaseUrl.trim()
        : null,
    vaultSlot:
      typeof raw.vaultSlot === 'string' && raw.vaultSlot.trim()
        ? raw.vaultSlot.trim()
        : defaultSlot,
    autoSync: raw.autoSync !== false,
    e2eeEnabled: raw.e2eeEnabled === true,
    scope: normalizeScope(raw.scope),
  };
}

export class SyncSessionController {
  readonly engine: SyncEngine;
  readonly scheduler: SyncScheduler;
  private cryptoSession: SyncCryptoSession | null = null;
  private activeChannelCache: SyncChannelId | null = null;
  private cachedWebDav: WebDavSyncConfig | null = null;
  private cachedLan: BearerSyncConfig | null = null;
  private cachedR2: BearerSyncConfig | null = null;
  private remoteHeader: SyncEncryptionHeader | null = null;
  private readonly unsubLocal: () => void;

  constructor(
    private readonly trackedStorage: TrackedStoragePort,
    private readonly files: FilePort,
    private readonly http: StreamHttpPort,
    private readonly vault: SecretVaultPort,
    onPulledChanges?: (report: SyncRunReport) => void | Promise<void>,
  ) {
    this.engine = new SyncEngine(trackedStorage, files);
    this.scheduler = new SyncScheduler({
      isEnabled: async () => {
        const ch = await this.loadActiveChannel();
        const cfg = await this.loadChannelConfig(ch);
        return cfg.enabled && cfg.autoSync && Boolean(cfg.baseUrl);
      },
      runSync: () => this.runSync(),
      onPulledChanges,
    });
    this.unsubLocal = this.trackedStorage.onLocalChange(() => {
      const ch = this.activeChannelCache ?? 'webdav';
      const cfg =
        ch === 'lan-direct'
          ? this.cachedLan
          : ch === 'r2-worker'
            ? this.cachedR2
            : this.cachedWebDav;
      if (cfg?.enabled && cfg.autoSync) {
        this.scheduler.notifyLocalChange();
      }
    });
  }

  get httpPort(): StreamHttpPort {
    return this.http;
  }

  get vaultPort(): SecretVaultPort {
    return this.vault;
  }

  get isUnlocked(): boolean {
    return this.cryptoSession !== null;
  }

  get detectedRemoteEncryption(): SyncEncryptionHeader | null {
    return this.remoteHeader;
  }

  async loadActiveChannel(): Promise<SyncChannelId> {
    if (this.activeChannelCache) return this.activeChannelCache;
    const rec = await this.trackedStorage.rawStorage.get(SYNC_CONFIG_COL, ACTIVE_CHANNEL_ID);
    const val = rec?.payload?.channel;
    this.activeChannelCache =
      val === 'lan-direct' || val === 'r2-worker' || val === 'webdav' ? val : 'webdav';
    return this.activeChannelCache;
  }

  async saveActiveChannel(channel: SyncChannelId): Promise<SyncChannelId> {
    await this.trackedStorage.rawStorage.put(SYNC_CONFIG_COL, ACTIVE_CHANNEL_ID, { channel });
    this.activeChannelCache = channel;
    return channel;
  }

  async loadWebDavConfig(): Promise<WebDavSyncConfig> {
    if (this.cachedWebDav) return this.cachedWebDav;
    const rec = await this.trackedStorage.rawStorage.get(SYNC_CONFIG_COL, WEBDAV_CONFIG_ID);
    this.cachedWebDav = normalizeWebDavSyncConfig(rec?.payload);
    return this.cachedWebDav;
  }

  async saveWebDavConfig(config: WebDavSyncConfig): Promise<WebDavSyncConfig> {
    const normalized = normalizeWebDavSyncConfig(config as unknown as Record<string, unknown>);
    await this.trackedStorage.rawStorage.put(
      SYNC_CONFIG_COL,
      WEBDAV_CONFIG_ID,
      normalized as unknown as Record<string, unknown>,
    );
    this.cachedWebDav = normalized;
    return normalized;
  }

  async loadLanConfig(): Promise<BearerSyncConfig> {
    if (this.cachedLan) return this.cachedLan;
    const rec = await this.trackedStorage.rawStorage.get(SYNC_CONFIG_COL, LAN_CONFIG_ID);
    this.cachedLan = normalizeBearerSyncConfig(rec?.payload, DEFAULT_LAN_VAULT_SLOT);
    return this.cachedLan;
  }

  async saveLanConfig(config: BearerSyncConfig): Promise<BearerSyncConfig> {
    const normalized = normalizeBearerSyncConfig(
      config as unknown as Record<string, unknown>,
      DEFAULT_LAN_VAULT_SLOT,
    );
    await this.trackedStorage.rawStorage.put(
      SYNC_CONFIG_COL,
      LAN_CONFIG_ID,
      normalized as unknown as Record<string, unknown>,
    );
    this.cachedLan = normalized;
    return normalized;
  }

  async loadR2Config(): Promise<BearerSyncConfig> {
    if (this.cachedR2) return this.cachedR2;
    const rec = await this.trackedStorage.rawStorage.get(SYNC_CONFIG_COL, R2_CONFIG_ID);
    this.cachedR2 = normalizeBearerSyncConfig(rec?.payload, DEFAULT_R2_VAULT_SLOT);
    return this.cachedR2;
  }

  async saveR2Config(config: BearerSyncConfig): Promise<BearerSyncConfig> {
    const normalized = normalizeBearerSyncConfig(
      config as unknown as Record<string, unknown>,
      DEFAULT_R2_VAULT_SLOT,
    );
    await this.trackedStorage.rawStorage.put(
      SYNC_CONFIG_COL,
      R2_CONFIG_ID,
      normalized as unknown as Record<string, unknown>,
    );
    this.cachedR2 = normalized;
    return normalized;
  }

  private async loadChannelConfig(ch: SyncChannelId): Promise<WebDavSyncConfig | BearerSyncConfig> {
    if (ch === 'lan-direct') return this.loadLanConfig();
    if (ch === 'r2-worker') return this.loadR2Config();
    return this.loadWebDavConfig();
  }

  async hasStoredWebDavSecret(vaultSlot = DEFAULT_WEBDAV_VAULT_SLOT): Promise<boolean> {
    const token = await this.vault.getSecret(vaultSlot);
    return Boolean(token);
  }

  async hasStoredSecret(vaultSlot: string): Promise<boolean> {
    const token = await this.vault.getSecret(vaultSlot);
    return Boolean(token);
  }

  private async buildRawTransport(channel: SyncChannelId): Promise<{
    raw: SyncTransport;
    scope: SyncScopeConfig;
    e2eeEnabled: boolean;
  }> {
    if (channel === 'lan-direct') {
      const cfg = await this.loadLanConfig();
      if (!cfg.baseUrl) throw new Error('请先填写并保存局域网同步宿主地址。');
      return {
        raw: new BearerHttpSyncTransport('lan-direct', this.http, cfg),
        scope: cfg.scope,
        e2eeEnabled: cfg.e2eeEnabled,
      };
    }
    if (channel === 'r2-worker') {
      const cfg = await this.loadR2Config();
      if (!cfg.baseUrl) throw new Error('请先填写并保存 Cloudflare R2 Worker 地址。');
      return {
        raw: new BearerHttpSyncTransport('r2-worker', this.http, cfg),
        scope: cfg.scope,
        e2eeEnabled: cfg.e2eeEnabled,
      };
    }
    const cfg = await this.loadWebDavConfig();
    if (!cfg.baseUrl) throw new Error('尚未配置 WebDAV 服务器地址。');
    const hasSecret = await this.hasStoredSecret(cfg.vaultSlot);
    return {
      raw: new WebDavSyncTransport(this.http, cfg, { hasAuth: hasSecret }),
      scope: cfg.scope,
      e2eeEnabled: cfg.e2eeEnabled,
    };
  }

  async runSync(channelOverride?: SyncChannelId): Promise<SyncRunReport> {
    const channel = channelOverride ?? (await this.loadActiveChannel());
    const { raw, scope, e2eeEnabled } = await this.buildRawTransport(channel);

    // Inspect remote manifest encryption header first so we never overwrite an encrypted repo with plaintext.
    const remoteProbe = (await raw.readManifest()) as { encryption?: SyncEncryptionHeader | null } | null;
    if (remoteProbe?.encryption) {
      this.remoteHeader = remoteProbe.encryption;
      if (!this.cryptoSession) {
        throw new SyncLockedError();
      }
      return this.engine.sync(new EncryptedSyncTransport(raw, this.cryptoSession), { scope });
    }

    if (e2eeEnabled) {
      if (!this.cryptoSession) {
        throw new SyncLockedError('已开启端到端加密，请先设置或解锁同步口令。');
      }
      return this.engine.sync(new EncryptedSyncTransport(raw, this.cryptoSession), { scope });
    }

    return this.engine.sync(raw, { scope });
  }

  runWebDavSync(): Promise<SyncRunReport> {
    return this.runSync('webdav');
  }

  runLanSync(): Promise<SyncRunReport> {
    return this.runSync('lan-direct');
  }

  runR2Sync(): Promise<SyncRunReport> {
    return this.runSync('r2-worker');
  }

  async enableNewE2ee(passphrase: string): Promise<{ recoveryKey: string; header: SyncEncryptionHeader }> {
    const created = await createE2eeVault(passphrase);
    this.cryptoSession = created.session;
    this.remoteHeader = created.header;
    const [dav, lan, r2] = await Promise.all([
      this.loadWebDavConfig(),
      this.loadLanConfig(),
      this.loadR2Config(),
    ]);
    await Promise.all([
      this.saveWebDavConfig({ ...dav, e2eeEnabled: true }),
      this.saveLanConfig({ ...lan, e2eeEnabled: true }),
      this.saveR2Config({ ...r2, e2eeEnabled: true }),
    ]);
    return { recoveryKey: created.recoveryKey, header: created.header };
  }

  async unlockWithPassphrase(passphrase: string): Promise<void> {
    const header = this.remoteHeader ?? (await this.fetchRemoteEncryptionHeader());
    if (!header) {
      throw new Error('远端尚未发现加密清单，请直接创建新的同步口令。');
    }
    this.cryptoSession = await unlockE2eeWithPassphrase(header, passphrase);
    this.remoteHeader = header;
  }

  async unlockWithRecoveryKey(recoveryKey: string): Promise<void> {
    const header = this.remoteHeader ?? (await this.fetchRemoteEncryptionHeader());
    if (!header) {
      throw new Error('远端尚未发现加密清单。');
    }
    this.cryptoSession = await unlockE2eeWithRecoveryKey(header, recoveryKey);
    this.remoteHeader = header;
  }

  lockE2ee(): void {
    this.cryptoSession = null;
  }

  private async fetchRemoteEncryptionHeader(): Promise<SyncEncryptionHeader | null> {
    const channel = await this.loadActiveChannel();
    const { raw } = await this.buildRawTransport(channel);
    const meta = (await raw.readManifest()) as { encryption?: SyncEncryptionHeader | null } | null;
    this.remoteHeader = meta?.encryption ?? null;
    return this.remoteHeader;
  }

  async ensureLocalBlob(logicalPath: string): Promise<Uint8Array | null> {
    const local = await this.files.readBytes(logicalPath);
    if (local) return local;
    const channel = await this.loadActiveChannel();
    const cfg = await this.loadChannelConfig(channel);
    if (!cfg.enabled || !cfg.baseUrl) return null;
    const { raw, e2eeEnabled } = await this.buildRawTransport(channel);
    const transport = e2eeEnabled && this.cryptoSession
      ? new EncryptedSyncTransport(raw, this.cryptoSession)
      : raw;
    return this.engine.ensureLocalBlob(logicalPath, transport);
  }

  dispose(): void {
    this.unsubLocal();
    this.scheduler.dispose();
  }
}
