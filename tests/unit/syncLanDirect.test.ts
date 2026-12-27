import { describe, expect, it, vi } from 'vitest';
import type {
  FileEntryMeta,
  FilePort,
  SecretVaultInfo,
  SecretVaultPort,
  StoragePort,
  StorageRecord,
  StreamHttpCallbacks,
  StreamHttpHandle,
  StreamHttpPort,
  StreamHttpRequest,
} from '@core/ports/index.js';
import {
  BearerHttpSyncTransport,
  bytesToBase64,
  createDefaultBearerSyncConfig,
  createE2eeVault,
  DEFAULT_LAN_VAULT_SLOT,
  EncryptedSyncTransport,
  formatLanPairingCode,
  isUbe2Ciphertext,
  parseLanPairingCode,
  sha256Hex,
  storeBearerSyncToken,
  SyncEngine,
  SyncSessionController,
  TrackedStoragePort,
} from '@core/sync/index.js';

class MemStorage implements StoragePort {
  readonly backendKind = 'memory' as const;
  private readonly rows = new Map<string, StorageRecord>();
  async init() {}
  async put(collection: string, id: string, payload: Record<string, unknown>) {
    const rec = { id, collection, payload: JSON.parse(JSON.stringify(payload)), updatedAt: Date.now() };
    this.rows.set(`${collection}::${id}`, rec);
    return rec;
  }
  async get(collection: string, id: string) {
    const r = this.rows.get(`${collection}::${id}`);
    return r ? (JSON.parse(JSON.stringify(r)) as StorageRecord) : null;
  }
  async list(collection: string) {
    return Array.from(this.rows.values())
      .filter((r) => r.collection === collection)
      .map((r) => JSON.parse(JSON.stringify(r)) as StorageRecord);
  }
  async remove(collection: string, id: string) {
    this.rows.delete(`${collection}::${id}`);
  }
  async count(collection: string) {
    return (await this.list(collection)).length;
  }
}

class MemFiles implements FilePort {
  readonly backendKind = 'memory' as const;
  private readonly map = new Map<string, Uint8Array>();
  async init() {}
  async writeBytes(path: string, data: Uint8Array, mimeType?: string): Promise<FileEntryMeta> {
    this.map.set(path, new Uint8Array(data));
    return { path, size: data.byteLength, updatedAt: Date.now(), mimeType };
  }
  async readBytes(path: string) {
    const d = this.map.get(path);
    return d ? new Uint8Array(d) : null;
  }
  async writeText(path: string, text: string, mimeType?: string) {
    return this.writeBytes(path, new TextEncoder().encode(text), mimeType);
  }
  async readText(path: string) {
    const d = await this.readBytes(path);
    return d ? new TextDecoder().decode(d) : null;
  }
  async exists(path: string) {
    return this.map.has(path);
  }
  async remove(path: string) {
    this.map.delete(path);
  }
  async list() {
    return Array.from(this.map.entries()).map(([path, data]) => ({
      path,
      size: data.byteLength,
      updatedAt: Date.now(),
    }));
  }
}

function createMockLanHttp() {
  const store = new Map<string, { body: string; isBase64: boolean }>();
  const requests: StreamHttpRequest[] = [];

  const http: StreamHttpPort = {
    backendKind: 'mock',
    async startStream(req: StreamHttpRequest, cb: StreamHttpCallbacks): Promise<StreamHttpHandle> {
      requests.push(req);
      let status = 200;
      let resp = '';
      const method = (req.method ?? 'GET').toUpperCase();
      const pathname = new URL(req.url).pathname;

      if (pathname.endsWith('/health')) {
        status = 200;
        resp = JSON.stringify({ ok: true, app: 'unbound-sync', version: 2, mode: 'lan' });
      } else if (method === 'PUT') {
        status = 201;
        store.set(pathname, { body: req.body ?? '', isBase64: req.requestEncoding === 'base64' });
      } else if (method === 'HEAD') {
        status = store.has(pathname) ? 200 : 404;
      } else if (method === 'GET') {
        const entry = store.get(pathname);
        if (!entry) {
          status = 404;
        } else {
          status = 200;
          resp =
            req.responseEncoding === 'base64' && !entry.isBase64
              ? bytesToBase64(new TextEncoder().encode(entry.body))
              : entry.body;
        }
      }

      cb.onOpen?.({ status, headers: {} });
      if (resp) cb.onChunk(resp);
      cb.onDone?.();
      return { streamId: 'lan', abort: async () => {}, completed: Promise.resolve() };
    },
  };

  return { http, store, requests };
}

describe('Slice D — LAN Direct Sync & Multi-Channel Controller', () => {
  it('formats and parses unbound-lan pairing codes strictly', () => {
    const code = formatLanPairingCode('http://192.168.1.88:47832/', 'abc123token');
    expect(code.startsWith('unbound-lan://pair?')).toBe(true);
    expect(parseLanPairingCode(code)).toEqual({
      url: 'http://192.168.1.88:47832',
      token: 'abc123token',
    });
    expect(() => parseLanPairingCode('https://evil.example.com')).toThrow();
    expect(() => parseLanPairingCode('unbound-lan://pair?url=http://192.168.1.1')).toThrow();
  });

  it('syncs over BearerHttpSyncTransport with opaque Vault refs and optional E2EE', async () => {
    const { http, store, requests } = createMockLanHttp();
    const mockVault: SecretVaultPort = {
      getInfo: async (): Promise<SecretVaultInfo> => ({ backendKind: 'memory', hardwareBacked: true }),
      setSecret: vi.fn(async () => {}),
      getSecret: vi.fn(async () => `__UB_VAULT_REF__${DEFAULT_LAN_VAULT_SLOT}__`),
      deleteSecret: vi.fn(async () => {}),
      listKeys: vi.fn(async () => [DEFAULT_LAN_VAULT_SLOT]),
    };

    await storeBearerSyncToken(mockVault, 'http://192.168.1.88:47832', 'secret-lan-token', DEFAULT_LAN_VAULT_SLOT);
    expect(mockVault.setSecret).toHaveBeenCalledWith(
      DEFAULT_LAN_VAULT_SLOT,
      'secret-lan-token',
      { allowedOrigin: 'http://192.168.1.88:47832' },
    );

    const lan = new BearerHttpSyncTransport('lan-direct', http, {
      baseUrl: 'http://192.168.1.88:47832',
      approvedCleartextBaseUrl: 'http://192.168.1.88:47832',
      vaultSlot: DEFAULT_LAN_VAULT_SLOT,
    });

    const health = await lan.testConnection();
    expect(health.ok).toBe(true);

    // Full encrypted LAN sync roundtrip
    const vault = await createE2eeVault('lan-pass', { iterations: 10_000 });
    const encLan = new EncryptedSyncTransport(lan, vault.session);

    const devA = new TrackedStoragePort(new MemStorage());
    const filesA = new MemFiles();
    await devA.setDeviceIdForTest('dev_win');
    await filesA.writeBytes('books/novel.txt', new TextEncoder().encode('局域网千兆正文'), 'text/plain');
    await devA.put('books', 'b1', {
      id: 'b1',
      title: '高速书库',
      format: 'txt',
      filePath: 'books/novel.txt',
      progress: { chapterIndex: 0, chapterTitle: '一', scrollRatio: 0, fraction: 0, updatedAt: 1 },
      createdAt: 1,
    });
    const engA = new SyncEngine(devA, filesA, { eagerFetchLargeAssets: true });
    await engA.sync(encLan);

    // Every request must send opaque Vault ref, NEVER plaintext token
    for (const r of requests) {
      expect(r.headers?.Authorization).toBe(`Bearer __UB_VAULT_REF__${DEFAULT_LAN_VAULT_SLOT}__`);
      expect(JSON.stringify(r)).not.toContain('secret-lan-token');
    }

    // Stored blob on LAN host is UBE2 ciphertext
    const blobEntries = Array.from(store.entries()).filter(([k]) => k.includes('/blobs/'));
    expect(blobEntries).toHaveLength(1);
    expect(blobEntries[0][1].isBase64).toBe(true);
    const decoded = Uint8Array.from(atob(blobEntries[0][1].body), (c) => c.charCodeAt(0));
    expect(isUbe2Ciphertext(decoded)).toBe(true);
    expect(await sha256Hex(decoded)).not.toBe(await sha256Hex(new TextEncoder().encode('局域网千兆正文')));
  });

  it('keeps WebDAV and LAN Direct configs isolated inside SyncSessionController', async () => {
    const tracked = new TrackedStoragePort(new MemStorage());
    const files = new MemFiles();
    const { http } = createMockLanHttp();
    const vault: SecretVaultPort = {
      getInfo: async () => ({ backendKind: 'memory', hardwareBacked: true }),
      setSecret: async () => {},
      getSecret: async () => null,
      deleteSecret: async () => {},
      listKeys: async () => [],
    };
    const ctrl = new SyncSessionController(tracked, files, http, vault);
    await ctrl.saveWebDavConfig({
      enabled: true,
      baseUrl: 'https://dav.example.com/unbound/',
      approvedCleartextBaseUrl: null,
      username: 'alice',
      vaultSlot: 'unbound_sync_webdav_auth',
      autoSync: true,
      e2eeEnabled: false,
      scope: createDefaultBearerSyncConfig(DEFAULT_LAN_VAULT_SLOT).scope,
    });
    await ctrl.saveLanConfig({
      ...createDefaultBearerSyncConfig(DEFAULT_LAN_VAULT_SLOT),
      enabled: true,
      baseUrl: 'http://192.168.1.9:47832',
      approvedCleartextBaseUrl: 'http://192.168.1.9:47832',
    });
    await ctrl.saveActiveChannel('lan-direct');

    expect(await ctrl.loadActiveChannel()).toBe('lan-direct');
    expect((await ctrl.loadWebDavConfig()).baseUrl).toBe('https://dav.example.com/unbound/');
    expect((await ctrl.loadLanConfig()).baseUrl).toBe('http://192.168.1.9:47832');
    ctrl.dispose();
  });
});
