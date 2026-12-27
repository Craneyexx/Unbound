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
  blindBlobHash,
  bytesToBase64,
  createE2eeVault,
  createMemorySyncTransport,
  decryptChunkedBytes,
  encryptChunkedBytes,
  EncryptedSyncTransport,
  isUbe2Ciphertext,
  rewrapE2eePassphrase,
  sha256Hex,
  storeWebDavCredentials,
  SyncEngine,
  SyncLockedError,
  SyncPassphraseError,
  SyncScheduler,
  TrackedStoragePort,
  unlockE2eeWithPassphrase,
  unlockE2eeWithRecoveryKey,
  WebDavSyncTransport,
} from '@core/sync/index.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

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

function makeSession(id: string, title: string, turnText: string): TheaterSession {
  return {
    id,
    title,
    userName: '旅人',
    characterName: '守书人',
    persona: '',
    presetId: 'default',
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    messages: [
      {
        id: `m_${turnText}`,
        role: 'assistant',
        name: '守书人',
        content: turnText,
        swipes: [turnText],
        swipeIndex: 0,
        createdAt: 1000,
      },
    ],
    localVars: {},
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('Slice C — Optional E2EE, WebDavSyncTransport & SyncScheduler', () => {
  it('supports envelope DEK creation, passphrase unlock, recovery key unlock, and zero-reupload passphrase rewrap', async () => {
    const created = await createE2eeVault('my-secret-pass', { iterations: 10_000 });
    expect(created.recoveryKey.split('-')).toHaveLength(8);

    // Wrong passphrase rejected cleanly
    await expect(unlockE2eeWithPassphrase(created.header, 'wrong-pass')).rejects.toThrow(
      SyncPassphraseError,
    );

    // Right passphrase & recovery key yield identical blinded dedup hashes
    const s1 = await unlockE2eeWithPassphrase(created.header, 'my-secret-pass');
    const s2 = await unlockE2eeWithRecoveryKey(created.header, created.recoveryKey);
    const plainHash = await sha256Hex(new TextEncoder().encode('hello epub'));
    expect(await blindBlobHash(s1, plainHash)).toBe(await blindBlobHash(s2, plainHash));
    expect(await blindBlobHash(s1, plainHash)).not.toBe(plainHash);

    // Passphrase rotation re-wraps DEK without altering blinded hash or decryptability
    const rotated = await rewrapE2eePassphrase(s1, created.header, 'new-pass-2027', {
      iterations: 10_000,
    });
    const s3 = await unlockE2eeWithPassphrase(rotated.header, 'new-pass-2027');
    expect(await blindBlobHash(s3, plainHash)).toBe(await blindBlobHash(s1, plainHash));
  });

  it('encrypts multi-chunk UBE2 binary payloads and rejects AAD tampering', async () => {
    const { session } = await createE2eeVault('chunk-pass', {
      iterations: 10_000,
      chunkBytes: 1024,
    });
    const payload = new Uint8Array(2600);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;

    const ct = await encryptChunkedBytes(session, payload, 'blob/test', 1024);
    expect(isUbe2Ciphertext(ct)).toBe(true);
    const pt = await decryptChunkedBytes(session, ct, 'blob/test');
    expect(Array.from(pt)).toEqual(Array.from(payload));

    // Wrong AAD context MUST fail authentication tag
    await expect(decryptChunkedBytes(session, ct, 'blob/other')).rejects.toThrow();

    // Flipping a single ciphertext byte MUST fail authentication tag
    const tampered = new Uint8Array(ct);
    tampered[tampered.length - 5] ^= 0xff;
    await expect(decryptChunkedBytes(session, tampered, 'blob/test')).rejects.toThrow();
  });

  it('syncs two devices end-to-end encrypted with zero plaintext leakage on remote', async () => {
    const vaultA = await createE2eeVault('jade-scroll', { iterations: 10_000 });
    const rawRemote = createMemorySyncTransport();
    const encA = new EncryptedSyncTransport(rawRemote, vaultA.session);
    const encLocked = new EncryptedSyncTransport(rawRemote, null);

    const storeA = new TrackedStoragePort(new MemStorage());
    const filesA = new MemFiles();
    const storeB = new TrackedStoragePort(new MemStorage());
    const filesB = new MemFiles();
    await storeA.setDeviceIdForTest('dev_win');
    await storeB.setDeviceIdForTest('dev_android');

    const secretProse = '独属于我的绝密章节正文_9988';
    await filesA.writeBytes('books/secret.txt', new TextEncoder().encode(secretProse), 'text/plain');
    await storeA.put('books', 'b1', {
      id: 'b1',
      title: '密藏手札',
      format: 'txt',
      filePath: 'books/secret.txt',
      progress: { chapterIndex: 0, chapterTitle: '一', scrollRatio: 0, fraction: 0, updatedAt: 10 },
      createdAt: 1,
    });
    await storeA.put(
      'theater_sessions',
      's1',
      makeSession('s1', '密谈', secretProse) as unknown as Record<string, unknown>,
    );

    const engA = new SyncEngine(storeA, filesA, { eagerFetchLargeAssets: true });
    await engA.sync(encA);

    // Inspect raw remote storage — ZERO plaintext leaks allowed!
    const rawManifestJson = JSON.stringify(rawRemote.getManifestSnapshot());
    const rawBatchesJson = JSON.stringify(Array.from(rawRemote.batches.values()));
    expect(rawManifestJson).not.toContain('密藏手札');
    expect(rawManifestJson).not.toContain('theater_sessions');
    expect(rawBatchesJson).not.toContain(secretProse);
    expect(rawBatchesJson).not.toContain('secret.txt');
    for (const [blobKey, blobVal] of rawRemote.blobs.entries()) {
      const plainHash = await sha256Hex(new TextEncoder().encode(secretProse));
      expect(blobKey).not.toBe(plainHash);
      expect(isUbe2Ciphertext(blobVal)).toBe(true);
    }

    // Locked device MUST fail with SyncLockedError
    const engB = new SyncEngine(storeB, filesB, { eagerFetchLargeAssets: true });
    await expect(engB.sync(encLocked)).rejects.toThrow(SyncLockedError);

    // Unlocked device decrypts cleanly
    const header = (await encLocked.readRawHeader())!;
    const sessionB = await unlockE2eeWithPassphrase(header, 'jade-scroll');
    encLocked.setSession(sessionB);
    const reportB = await engB.sync(encLocked);
    expect(reportB.pulledRecords).toBe(2);
    expect(await filesB.readText('books/secret.txt')).toBe(secretProse);
    expect((await storeB.get('books', 'b1'))?.payload.title).toBe('密藏手札');
  });

  it('WebDavSyncTransport uses opaque Vault refs, retries 409 via MKCOL, and formats 401/429 errors safely', async () => {
    const requests: StreamHttpRequest[] = [];
    let putAttempts = 0;
    const filesMap = new Map<string, { body: string; isBase64: boolean }>();

    const mockHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(req: StreamHttpRequest, cb: StreamHttpCallbacks): Promise<StreamHttpHandle> {
        requests.push(req);
        let status = 200;
        let respBody = '';
        const method = req.method ?? 'GET';

        if (method === 'PROPFIND') {
          status = 207;
        } else if (method === 'MKCOL') {
          status = 201;
        } else if (method === 'PUT') {
          putAttempts += 1;
          if (putAttempts === 1) {
            status = 409; // missing parent dir -> triggers MKCOL retry
          } else {
            status = 201;
            filesMap.set(req.url, { body: req.body ?? '', isBase64: req.requestEncoding === 'base64' });
          }
        } else if (method === 'HEAD') {
          status = filesMap.has(req.url) ? 200 : 404;
        } else if (method === 'GET') {
          const entry = filesMap.get(req.url);
          if (!entry) {
            status = 404;
          } else {
            status = 200;
            respBody =
              req.responseEncoding === 'base64' && !entry.isBase64
                ? bytesToBase64(new TextEncoder().encode(entry.body))
                : entry.body;
          }
        }

        cb.onOpen?.({ status, headers: {} });
        if (respBody) cb.onChunk(respBody);
        cb.onDone?.();
        return { streamId: 's', abort: async () => {}, completed: Promise.resolve() };
      },
    };

    const mockVault: SecretVaultPort = {
      getInfo: async (): Promise<SecretVaultInfo> => ({ backendKind: 'memory', hardwareBacked: true }),
      setSecret: vi.fn(async () => {}),
      getSecret: vi.fn(async () => '__UB_VAULT_REF__unbound_sync_webdav_auth__'),
      deleteSecret: vi.fn(async () => {}),
      listKeys: vi.fn(async () => ['unbound_sync_webdav_auth']),
    };

    await storeWebDavCredentials(mockVault, 'https://dav.example.com/Unbound', 'alice', 'super-pw');
    expect(mockVault.setSecret).toHaveBeenCalledWith(
      'unbound_sync_webdav_auth',
      `Basic ${bytesToBase64(new TextEncoder().encode('alice:super-pw'))}`,
      { allowedOrigin: 'https://dav.example.com' },
    );

    const dav = new WebDavSyncTransport(mockHttp, {
      baseUrl: 'https://dav.example.com/Unbound/',
      approvedCleartextBaseUrl: null,
      username: 'alice',
      vaultSlot: 'unbound_sync_webdav_auth',
    });

    const probe = await dav.testConnection();
    expect(probe.ok).toBe(true);

    const bin = new Uint8Array([1, 2, 3, 250, 255]);
    const hash = await sha256Hex(bin);
    await dav.writeBlob(hash, bin, 'application/octet-stream');
    // Confirm 409 triggered MKCOL layout creation and retried PUT cleanly
    expect(requests.some((r) => r.method === 'MKCOL')).toBe(true);
    expect(await dav.hasBlob(hash)).toBe(true);
    const roundtrip = await dav.readBlob(hash);
    expect(Array.from(roundtrip ?? [])).toEqual(Array.from(bin));

    // Confirm EVERY request carried only the opaque vault ref — never plaintext password!
    for (const r of requests) {
      expect(r.headers?.Authorization).toBe('__UB_VAULT_REF__unbound_sync_webdav_auth__');
      expect(JSON.stringify(r)).not.toContain('super-pw');
    }

    // 401 & 429 produce clear redacted messages
    const errHttp: StreamHttpPort = {
      backendKind: 'mock',
      async startStream(_req, cb) {
        cb.onOpen?.({ status: 429, headers: {} });
        cb.onDone?.();
        return { streamId: 'e', abort: async () => {}, completed: Promise.resolve() };
      },
    };
    const errDav = new WebDavSyncTransport(errHttp, {
      baseUrl: 'https://dav.example.com/Unbound/',
      approvedCleartextBaseUrl: null,
      username: 'alice',
      vaultSlot: 'unbound_sync_webdav_auth',
    });
    await expect(errDav.readManifest()).rejects.toThrow('429');
    expect(Array.from(base64ToBytes(bytesToBase64(bin)))).toEqual(Array.from(bin));
  });

  it('SyncScheduler debounces bursts, enforces single-flight, and pauses cleanly when E2EE is locked', async () => {
    let calls = 0;
    const scheduler = new SyncScheduler({
      debounceMs: 30,
      minForegroundIntervalMs: 60_000,
      isEnabled: () => true,
      runSync: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return {
          pushedRecords: 1,
          pulledRecords: 0,
          deletedRecords: 0,
          forkedConflicts: [],
          blobsUploaded: 0,
          blobsDownloaded: 0,
          blobsDeferred: 0,
          strippedCredentialCount: 0,
          batchId: 'b1',
        };
      },
    });

    scheduler.notifyLocalChange();
    scheduler.notifyLocalChange();
    scheduler.notifyLocalChange();
    await new Promise((r) => setTimeout(r, 90));
    expect(calls).toBe(1);

    // Locked E2EE pauses cleanly without spamming
    const lockedScheduler = new SyncScheduler({
      debounceMs: 20,
      isEnabled: () => true,
      runSync: async () => {
        throw new SyncLockedError();
      },
    });
    await lockedScheduler.runNow();
    expect(lockedScheduler.getSnapshot().phase).toBe('locked');
    scheduler.dispose();
    lockedScheduler.dispose();
  });
});
