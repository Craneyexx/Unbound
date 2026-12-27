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
  base64ToBytes,
  BearerHttpSyncTransport,
  bytesToBase64,
  createDefaultBearerSyncConfig,
  createE2eeVault,
  DEFAULT_R2_VAULT_SLOT,
  EncryptedSyncTransport,
  isUbe2Ciphertext,
  storeBearerSyncToken,
  SyncEngine,
  SyncSessionController,
  TrackedStoragePort,
  unlockE2eeWithPassphrase,
} from '@core/sync/index.js';
import worker, { type R2BucketLike, type UnboundR2WorkerEnv } from '../../sync-workers/cloudflare-r2/worker.js';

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

async function toBytes(
  value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string | null,
): Promise<Uint8Array> {
  if (value === null) return new Uint8Array(0);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (typeof value === 'string') return new TextEncoder().encode(value);
  const reader = value.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

function createMockR2Bucket() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  const bucket: R2BucketLike = {
    async head(key: string) {
      return objects.has(key) ? { key, size: objects.get(key)!.bytes.byteLength } : null;
    },
    async get(key: string) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: new Uint8Array(entry.bytes),
        httpMetadata: entry.contentType ? { contentType: entry.contentType } : undefined,
      };
    },
    async put(key, value, options) {
      const bytes = await toBytes(value);
      objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
      return { key, size: bytes.byteLength };
    },
  };
  return { bucket, objects };
}

function createWorkerHttpPort(env: UnboundR2WorkerEnv, realToken: string) {
  const requests: StreamHttpRequest[] = [];
  const headHits: string[] = [];
  const putBlobHits: string[] = [];

  const http: StreamHttpPort = {
    backendKind: 'mock',
    async startStream(req: StreamHttpRequest, cb: StreamHttpCallbacks): Promise<StreamHttpHandle> {
      requests.push(req);
      const headers = new Headers(req.headers ?? {});
      const auth = headers.get('Authorization');
      // Simulate native Vault resolving opaque ref ONLY for matching allowedOrigin
      if (auth === `Bearer __UB_VAULT_REF__${DEFAULT_R2_VAULT_SLOT}__`) {
        headers.set('Authorization', `Bearer ${realToken}`);
      }
      const method = (req.method ?? 'GET').toUpperCase();
      const pathname = new URL(req.url).pathname;
      if (method === 'HEAD' && pathname.startsWith('/blobs/')) headHits.push(pathname);
      if (method === 'PUT' && pathname.startsWith('/blobs/')) putBlobHits.push(pathname);

      let bodyInit: BodyInit | undefined;
      if (method !== 'GET' && method !== 'HEAD' && req.body !== undefined) {
        if (req.requestEncoding === 'base64') {
          const raw = base64ToBytes(req.body);
          bodyInit = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
        } else {
          bodyInit = req.body;
        }
      }

      const response = await worker.fetch(new Request(req.url, { method, headers, body: bodyInit }), env);
      const outHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => {
        outHeaders[k] = v;
      });
      cb.onOpen?.({ status: response.status, headers: outHeaders });

      if (method !== 'HEAD') {
        if (req.responseEncoding === 'base64') {
          const buf = new Uint8Array(await response.arrayBuffer());
          if (buf.byteLength > 0) cb.onChunk(bytesToBase64(buf));
        } else {
          const text = await response.text();
          if (text) cb.onChunk(text);
        }
      }
      cb.onDone?.();
      return { streamId: 'r2', abort: async () => {}, completed: Promise.resolve() };
    },
  };

  return { http, requests, headHits, putBlobHits };
}

describe('Slice E — Cloudflare R2 Worker Proxy & E2EE Sync', () => {
  it('enforces SYNC_TOKEN (503/401), binding check (503), and path validation (400)', async () => {
    const { bucket } = createMockR2Bucket();

    const noToken = await worker.fetch(new Request('https://r2.example.workers.dev/health'), {
      UNBOUND_BUCKET: bucket,
    });
    expect(noToken.status).toBe(503);

    const noBucket = await worker.fetch(
      new Request('https://r2.example.workers.dev/health', {
        headers: { Authorization: 'Bearer secret-xyz' },
      }),
      { SYNC_TOKEN: 'secret-xyz' },
    );
    expect(noBucket.status).toBe(503);

    const env: UnboundR2WorkerEnv = { UNBOUND_BUCKET: bucket, SYNC_TOKEN: 'secret-xyz' };

    const missingAuth = await worker.fetch(new Request('https://r2.example.workers.dev/health'), env);
    expect(missingAuth.status).toBe(401);

    const wrongAuth = await worker.fetch(
      new Request('https://r2.example.workers.dev/health', {
        headers: { Authorization: 'Bearer wrong-token' },
      }),
      env,
    );
    expect(wrongAuth.status).toBe(401);

    const okHealth = await worker.fetch(
      new Request('https://r2.example.workers.dev/health', {
        headers: { Authorization: 'Bearer secret-xyz' },
      }),
      env,
    );
    expect(okHealth.status).toBe(200);
    expect(await okHealth.json()).toEqual({
      ok: true,
      app: 'unbound-sync',
      version: 2,
      mode: 'r2',
    });

    const badBatch = await worker.fetch(
      new Request('https://r2.example.workers.dev/batches/..%2Fsecret.json', {
        headers: { Authorization: 'Bearer secret-xyz' },
      }),
      env,
    );
    expect(badBatch.status).toBe(400);

    const badHashUpper = await worker.fetch(
      new Request(`https://r2.example.workers.dev/blobs/${'A'.repeat(64)}`, {
        headers: { Authorization: 'Bearer secret-xyz' },
      }),
      env,
    );
    expect(badHashUpper.status).toBe(400);

    const badHashShort = await worker.fetch(
      new Request('https://r2.example.workers.dev/blobs/deadbeef', {
        headers: { Authorization: 'Bearer secret-xyz' },
      }),
      env,
    );
    expect(badHashShort.status).toBe(400);
  });

  it('runs 2-device E2EE sync, HEAD dedup, lazy blob fetch, and theater auto-fork through worker.js', async () => {
    const token = 'r2-ultra-secret-token-9001';
    const workerUrl = 'https://unbound-sync.example.workers.dev';
    const { bucket, objects } = createMockR2Bucket();
    const env: UnboundR2WorkerEnv = { UNBOUND_BUCKET: bucket, SYNC_TOKEN: token };
    const { http, requests, headHits, putBlobHits } = createWorkerHttpPort(env, token);

    const mockVault: SecretVaultPort = {
      getInfo: async (): Promise<SecretVaultInfo> => ({ backendKind: 'memory', hardwareBacked: true }),
      setSecret: vi.fn(async () => {}),
      getSecret: vi.fn(async () => `__UB_VAULT_REF__${DEFAULT_R2_VAULT_SLOT}__`),
      deleteSecret: vi.fn(async () => {}),
      listKeys: vi.fn(async () => [DEFAULT_R2_VAULT_SLOT]),
    };

    await storeBearerSyncToken(mockVault, workerUrl, token, DEFAULT_R2_VAULT_SLOT);
    expect(mockVault.setSecret).toHaveBeenCalledWith(DEFAULT_R2_VAULT_SLOT, token, {
      allowedOrigin: workerUrl,
    });

    const rawR2 = new BearerHttpSyncTransport('r2-worker', http, {
      baseUrl: workerUrl,
      approvedCleartextBaseUrl: null,
      vaultSlot: DEFAULT_R2_VAULT_SLOT,
    });
    expect((await rawR2.testConnection()).ok).toBe(true);

    // Device A: create encrypted vault, book blob, and theater session
    const vaultA = await createE2eeVault('r2-passphrase', { iterations: 10_000 });
    const encA = new EncryptedSyncTransport(rawR2, vaultA.session);

    const devA = new TrackedStoragePort(new MemStorage());
    const filesA = new MemFiles();
    await devA.setDeviceIdForTest('dev_win');

    const bookBytes = new TextEncoder().encode('第1章 云端绝密正文_R2_SECRET_8821');
    await filesA.writeBytes('books/cloud.txt', bookBytes, 'text/plain');
    await devA.put('books', 'b1', {
      id: 'b1',
      title: '云端密卷',
      format: 'txt',
      filePath: 'books/cloud.txt',
      progress: { chapterIndex: 0, chapterTitle: '第1章', scrollRatio: 0, fraction: 0, updatedAt: 10 },
      createdAt: 10,
    });
    const baseSession = {
      id: 's1',
      title: '夜雨茶楼',
      messages: [
        { id: 'm1', role: 'user', name: '我', swipes: ['推门而入'], swipeIndex: 0, createdAt: 10 },
        { id: 'm2', role: 'assistant', name: '林晚', swipes: ['烛火微晃'], swipeIndex: 0, createdAt: 20 },
      ],
      createdAt: 10,
      updatedAt: 20,
    };
    await devA.put('theater_sessions', 's1', baseSession);

    const engA = new SyncEngine(devA, filesA, { eagerFetchLargeAssets: false });
    const repA1 = await engA.sync(encA);
    expect(repA1.blobsUploaded).toBe(1);
    expect(putBlobHits).toHaveLength(1);

    // Inspect R2 bucket: zero plaintext leaks, manifest encrypted, blob is UBE2
    const manifestObj = JSON.parse(new TextDecoder().decode(objects.get('manifest.json')!.bytes));
    expect(manifestObj.format).toBe('unbound.sync.manifest.v2');
    expect(manifestObj.encryption?.version).toBe(1);
    expect(Object.keys(manifestObj.index || {})).toHaveLength(0);
    for (const [k, v] of objects.entries()) {
      const text = new TextDecoder().decode(v.bytes);
      expect(text).not.toContain('云端密卷');
      expect(text).not.toContain('R2_SECRET_8821');
      expect(text).not.toContain('夜雨茶楼');
      expect(text).not.toContain(token);
      if (k.startsWith('blobs/')) {
        expect(isUbe2Ciphertext(v.bytes)).toBe(true);
      }
    }

    // Device B: unlock with same passphrase, pull metadata while deferring large EPUB/TXT blob
    const sessionB = await unlockE2eeWithPassphrase(manifestObj.encryption, 'r2-passphrase');
    const encB = new EncryptedSyncTransport(rawR2, sessionB);
    const devB = new TrackedStoragePort(new MemStorage());
    const filesB = new MemFiles();
    await devB.setDeviceIdForTest('dev_ios');
    const engB = new SyncEngine(devB, filesB, { eagerFetchLargeAssets: false });

    const repB1 = await engB.sync(encB);
    expect(repB1.pulledRecords).toBeGreaterThanOrEqual(2);
    expect(repB1.blobsDeferred).toBe(1);
    expect(await filesB.exists('books/cloud.txt')).toBe(false);

    // On-demand lazy blob fetch decrypts & verifies SHA-256
    const lazyBytes = await engB.ensureLocalBlob('books/cloud.txt', encB);
    expect(lazyBytes).not.toBeNull();
    expect(new TextDecoder().decode(lazyBytes!)).toBe('第1章 云端绝密正文_R2_SECRET_8821');
    expect(await filesB.exists('books/cloud.txt')).toBe(true);

    // Concurrent theater fork preservation
    await devA.put('theater_sessions', 's1', {
      ...baseSession,
      messages: [
        ...baseSession.messages,
        { id: 'm3a', role: 'assistant', name: '林晚', swipes: ['分支A正文'], swipeIndex: 0, createdAt: 30 },
      ],
      updatedAt: 30,
    });
    await devB.put('theater_sessions', 's1', {
      ...baseSession,
      messages: [
        ...baseSession.messages,
        { id: 'm3b', role: 'assistant', name: '林晚', swipes: ['分支B正文'], swipeIndex: 0, createdAt: 35 },
      ],
      updatedAt: 35,
    });

    await engA.sync(encA);
    const repB2 = await engB.sync(encB);
    expect(repB2.forkedConflicts.length).toBe(1);
    const sessionsB = await devB.rawStorage.list('theater_sessions');
    expect(sessionsB.length).toBe(2);
    const joined = JSON.stringify(sessionsB);
    expect(joined).toContain('分支A正文');
    expect(joined).toContain('分支B正文');

    // HEAD dedup: re-sync A must NOT re-upload the unchanged blob
    await engA.sync(encA);
    expect(headHits.length).toBeGreaterThanOrEqual(1);
    expect(putBlobHits).toHaveLength(1);

    // Every outgoing request carried opaque Vault ref, never plaintext SYNC_TOKEN
    for (const r of requests) {
      expect(r.headers?.Authorization).toBe(`Bearer __UB_VAULT_REF__${DEFAULT_R2_VAULT_SLOT}__`);
      expect(JSON.stringify(r)).not.toContain(token);
    }
  });

  it('persists R2 config independently inside SyncSessionController', async () => {
    const tracked = new TrackedStoragePort(new MemStorage());
    const files = new MemFiles();
    const { bucket } = createMockR2Bucket();
    const { http } = createWorkerHttpPort({ UNBOUND_BUCKET: bucket, SYNC_TOKEN: 't' }, 't');
    const vault: SecretVaultPort = {
      getInfo: async () => ({ backendKind: 'memory', hardwareBacked: true }),
      setSecret: async () => {},
      getSecret: async () => null,
      deleteSecret: async () => {},
      listKeys: async () => [],
    };
    const ctrl = new SyncSessionController(tracked, files, http, vault);
    await ctrl.saveR2Config({
      ...createDefaultBearerSyncConfig(DEFAULT_R2_VAULT_SLOT),
      enabled: true,
      baseUrl: 'https://unbound-sync.example.workers.dev',
    });
    await ctrl.saveActiveChannel('r2-worker');
    expect(await ctrl.loadActiveChannel()).toBe('r2-worker');
    expect((await ctrl.loadR2Config()).baseUrl).toBe('https://unbound-sync.example.workers.dev');
    expect((await ctrl.loadWebDavConfig()).baseUrl).toBe('');
    expect((await ctrl.loadLanConfig()).baseUrl).toBe('');
    ctrl.dispose();
  });
});
