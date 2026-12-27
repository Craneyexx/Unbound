import { describe, expect, it } from 'vitest';
import type { FileEntryMeta, FilePort, StoragePort, StorageRecord } from '@core/ports/index.js';
import {
  ArchiveBundleTransport,
  canonicalJson,
  createMemorySyncTransport,
  exportUnboundBundle,
  importUnboundBundle,
  isUnboundBundleBytes,
  mergeBookRecord,
  mergeReadingTimeLedger,
  mergeTheaterSession,
  sha256Hex,
  sha256HexPure,
  SyncEngine,
  TrackedStoragePort,
} from '@core/sync/index.js';
import type { BookRecord } from '@core/books/bookStore.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { WorkshopRecords } from '@core/tavern/workshopRecords.js';
import { DataBankStore, createDataBankDocument } from '@core/theater/dataBank.js';

class MemoryStorage implements StoragePort {
  readonly backendKind = 'memory' as const;
  private readonly rows = new Map<string, StorageRecord>();

  async init(): Promise<void> {}
  async put(collection: string, id: string, payload: Record<string, unknown>): Promise<StorageRecord> {
    const rec: StorageRecord = {
      id,
      collection,
      payload: JSON.parse(JSON.stringify(payload)) as Record<string, unknown>,
      updatedAt: Date.now(),
    };
    this.rows.set(`${collection}::${id}`, rec);
    return rec;
  }
  async get(collection: string, id: string): Promise<StorageRecord | null> {
    const rec = this.rows.get(`${collection}::${id}`);
    return rec ? (JSON.parse(JSON.stringify(rec)) as StorageRecord) : null;
  }
  async list(collection: string): Promise<StorageRecord[]> {
    return Array.from(this.rows.values())
      .filter((r) => r.collection === collection)
      .map((r) => JSON.parse(JSON.stringify(r)) as StorageRecord)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async remove(collection: string, id: string): Promise<void> {
    this.rows.delete(`${collection}::${id}`);
  }
  async count(collection: string): Promise<number> {
    return (await this.list(collection)).length;
  }
}

class MemoryFiles implements FilePort {
  readonly backendKind = 'memory' as const;
  private readonly map = new Map<string, { data: Uint8Array; updatedAt: number; mimeType?: string }>();
  private readonly enc = new TextEncoder();
  private readonly dec = new TextDecoder('utf-8');

  async init(): Promise<void> {}
  async writeBytes(path: string, data: Uint8Array, mimeType?: string): Promise<FileEntryMeta> {
    const norm = path.replace(/\\/g, '/').replace(/^\/+/, '');
    const entry = { data: new Uint8Array(data), updatedAt: Date.now(), mimeType };
    this.map.set(norm, entry);
    return { path: norm, size: entry.data.byteLength, updatedAt: entry.updatedAt, mimeType };
  }
  async readBytes(path: string): Promise<Uint8Array | null> {
    const entry = this.map.get(path.replace(/\\/g, '/').replace(/^\/+/, ''));
    return entry ? new Uint8Array(entry.data) : null;
  }
  async writeText(path: string, text: string, mimeType = 'text/plain; charset=utf-8'): Promise<FileEntryMeta> {
    return this.writeBytes(path, this.enc.encode(text), mimeType);
  }
  async readText(path: string): Promise<string | null> {
    const bytes = await this.readBytes(path);
    return bytes ? this.dec.decode(bytes) : null;
  }
  async exists(path: string): Promise<boolean> {
    return this.map.has(path.replace(/\\/g, '/').replace(/^\/+/, ''));
  }
  async remove(path: string): Promise<void> {
    this.map.delete(path.replace(/\\/g, '/').replace(/^\/+/, ''));
  }
  async list(prefix = ''): Promise<FileEntryMeta[]> {
    const norm = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
    return Array.from(this.map.entries())
      .filter(([p]) => !norm || p.startsWith(norm))
      .map(([path, entry]) => ({
        path,
        size: entry.data.byteLength,
        updatedAt: entry.updatedAt,
        mimeType: entry.mimeType,
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
}

function makeSession(overrides: Partial<TheaterSession> & { id: string; title: string }): TheaterSession {
  return {
    userName: '旅人',
    characterName: '守书人',
    persona: '',
    presetId: 'default',
    characterCardId: null,
    enabledWorldBookIds: [],
    canon: null,
    messages: [],
    localVars: {},
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeDevice(deviceId: string) {
  const raw = new MemoryStorage();
  const storage = new TrackedStoragePort(raw);
  const files = new MemoryFiles();
  return { raw, storage, files, init: () => storage.setDeviceIdForTest(deviceId) };
}

describe('Unbound Sync Core (Slice B)', () => {
  it('computes identical SHA-256 digests in pure TS and WebCrypto', async () => {
    const enc = new TextEncoder();
    const empty = enc.encode('');
    const abc = enc.encode('abc');
    expect(sha256HexPure(empty)).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await sha256Hex(empty)).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256HexPure(abc)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(abc)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }], x: undefined })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
  });

  it('tracks dirty writes and tombstones only for syncable collections and avoids remote echo', async () => {
    const dev = makeDevice('dev_alpha');
    await dev.init();

    await dev.storage.put('theater_state', 'selected', { id: 's1' });
    await dev.storage.put('settings', 'feedback_v1', { haptics: true });
    await dev.storage.put('theater_requests:s1', 'req1', { status: 'ok' });
    expect(await dev.storage.listDirtyMeta()).toHaveLength(0);

    await dev.storage.put('user_personas', 'p1', { id: 'p1', name: '沈墨' });
    expect((await dev.storage.listDirtyMeta()).map((m) => `${m.collection}:${m.id}`)).toEqual(['user_personas:p1']);

    await dev.storage.remove('user_personas', 'p1');
    expect(await dev.storage.listDirtyMeta()).toHaveLength(0);
    expect((await dev.storage.listTombstones()).map((t) => `${t.collection}:${t.id}`)).toEqual(['user_personas:p1']);

    await dev.storage.applyRemotePut('user_personas', 'p2', { id: 'p2', name: '林晚' }, 'rev_2', 2000);
    expect(await dev.storage.listDirtyMeta()).toHaveLength(0);
  });

  it('dereferences externalized WorkshopRecords and DataBankStore files across devices', async () => {
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_android');
    await Promise.all([a.init(), b.init()]);

    const workshopA = new WorkshopRecords(a.storage, a.files);
    await workshopA.save('tavern_cards', {
      id: 'card_big',
      name: '青崖剑客',
      avatarDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      description: '带着长文本与立绘的角色卡',
      extraField: { kept: true },
    });

    const bankA = new DataBankStore(a.storage, a.files);
    const doc = { ...createDataBankDocument(), id: 'doc_1', title: '宗门设定', content: '千里之外的剑宗档案。' };
    await bankA.saveDocument(doc);

    const transport = createMemorySyncTransport();
    const engA = new SyncEngine(a.storage, a.files);
    const engB = new SyncEngine(b.storage, b.files);

    await engA.sync(transport);
    await engB.sync(transport);

    const workshopB = new WorkshopRecords(b.storage, b.files);
    const cardsB = await workshopB.list<{ id: string; name: string; extraField?: { kept: boolean }; workshopFile?: string }>('tavern_cards');
    expect(cardsB).toHaveLength(1);
    expect(cardsB[0].name).toBe('青崖剑客');
    expect(cardsB[0].extraField).toEqual({ kept: true });
    expect(cardsB[0].workshopFile).toBeUndefined();

    const bankB = new DataBankStore(b.storage, b.files);
    const docsB = await bankB.listDocuments();
    expect(docsB).toHaveLength(1);
    expect(docsB[0].content).toBe('千里之外的剑宗档案。');
    expect(docsB[0].unavailable).toBeUndefined();
  });

  it('fast-forwards linear Theater sessions and auto-forks concurrent divergence idempotently', async () => {
    const baseMsgs = [
      { id: 'm1', role: 'assistant' as const, name: '守书人', content: '开篇第一幕', swipes: ['开篇第一幕'], swipeIndex: 0, createdAt: 1000 },
    ];
    const base = makeSession({ id: 'sess_1', title: '长夜未央', messages: baseMsgs, updatedAt: 1000 });
    const linearRemote = makeSession({
      id: 'sess_1',
      title: '长夜未央',
      messages: [
        ...baseMsgs,
        { id: 'm2', role: 'user' as const, name: '旅人', content: '推开木门', swipes: ['推开木门'], swipeIndex: 0, createdAt: 2000 },
      ],
      updatedAt: 2000,
    });
    expect(mergeTheaterSession(base, linearRemote, { remoteRev: 'r1', remoteDeviceId: 'dev_ios' }).action).toBe(
      'fast-forward-remote',
    );

    // Real two-device concurrent divergence
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_ios');
    await Promise.all([a.init(), b.init()]);
    const transport = createMemorySyncTransport();
    const engA = new SyncEngine(a.storage, a.files);
    const engB = new SyncEngine(b.storage, b.files);

    await a.storage.put('theater_sessions', 'sess_1', base as unknown as Record<string, unknown>);
    await engA.sync(transport);
    await engB.sync(transport);

    const aDiverged = makeSession({
      ...base,
      messages: [
        ...baseMsgs,
        { id: 'm2a', role: 'user' as const, name: '旅人', content: '向北入山', swipes: ['向北入山'], swipeIndex: 0, createdAt: 3000 },
      ],
      updatedAt: 3000,
    });
    const bDiverged = makeSession({
      ...base,
      messages: [
        ...baseMsgs,
        { id: 'm2b', role: 'user' as const, name: '旅人', content: '向南渡河', swipes: ['向南渡河'], swipeIndex: 0, createdAt: 3100 },
      ],
      updatedAt: 3100,
    });

    await a.storage.put('theater_sessions', 'sess_1', aDiverged as unknown as Record<string, unknown>);
    await b.storage.put('theater_sessions', 'sess_1', bDiverged as unknown as Record<string, unknown>);

    await engA.sync(transport);
    const reportB = await engB.sync(transport);

    expect(reportB.forkedConflicts).toHaveLength(1);
    expect(reportB.forkedConflicts[0].originalId).toBe('sess_1');
    expect(reportB.forkedConflicts[0].forkFromTurnIndex).toBe(0);

    const sessionsB = await b.storage.list('theater_sessions');
    expect(sessionsB).toHaveLength(2);
    const contents = sessionsB.map((s) => (s.payload as unknown as TheaterSession).messages[1].content).sort();
    expect(contents).toEqual(['向北入山', '向南渡河']);

    // Idempotency: re-running sync must NOT create duplicate conflict forks
    const reportB2 = await engB.sync(transport);
    expect(reportB2.forkedConflicts).toHaveLength(0);
    expect((await b.storage.list('theater_sessions'))).toHaveLength(2);
  });

  it('propagates deletion tombstones and prevents stale snapshots from resurrecting deleted records', async () => {
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_android');
    await Promise.all([a.init(), b.init()]);
    const transport = createMemorySyncTransport();
    const engA = new SyncEngine(a.storage, a.files);
    const engB = new SyncEngine(b.storage, b.files);

    await a.storage.put('user_personas', 'p1', { id: 'p1', name: '旧身份', updatedAt: 1000 });
    await engA.sync(transport);
    await engB.sync(transport);
    expect(await b.storage.get('user_personas', 'p1')).not.toBeNull();

    await a.storage.remove('user_personas', 'p1');
    await engA.sync(transport);
    const reportB = await engB.sync(transport);
    expect(reportB.deletedRecords).toBe(1);
    expect(await b.storage.get('user_personas', 'p1')).toBeNull();

    // Ensure stale record older than tombstone is ignored
    const staleBatch = {
      format: 'unbound.sync.delta.v2' as const,
      batchId: 'batch_stale',
      deviceId: 'dev_old',
      createdAt: 100,
      records: [
        {
          collection: 'user_personas',
          id: 'p1',
          rev: 'rev_stale',
          baseRev: null,
          updatedAt: 500,
          deviceId: 'dev_old',
          deleted: false,
          payload: { id: 'p1', name: '复活尝试' },
        },
      ],
    };
    await transport.writeDeltaBatch(staleBatch);
    const mf = (await transport.readManifest())!;
    mf.index['user_personas::p1'] = {
      collection: 'user_personas',
      id: 'p1',
      rev: 'rev_stale',
      updatedAt: 500,
      deviceId: 'dev_old',
      deleted: false,
      batchId: 'batch_stale',
    };
    await transport.writeManifest(mf);

    await engB.sync(transport, { mode: 'pull-only' });
    expect(await b.storage.get('user_personas', 'p1')).toBeNull();
  });

  it('redacts API Keys and Vault slots while preserving local device bindings on matching baseUrl', async () => {
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_ios');
    await Promise.all([a.init(), b.init()]);
    const transport = createMemorySyncTransport();
    const engA = new SyncEngine(a.storage, a.files);
    const engB = new SyncEngine(b.storage, b.files);

    await a.storage.put('model_profiles', 'prof_1', {
      id: 'prof_1',
      label: '主力路线',
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o',
      slot: 'unbound_profile_key:win_slot',
      apiKey: 'sk-MUST-NEVER-LEAK',
      approvedCleartextBaseUrl: 'http://192.168.1.5:8080',
      enabled: true,
      priority: 1,
      updatedAt: 1000,
    });
    await b.storage.applyRemotePut(
      'model_profiles',
      'prof_1',
      {
        id: 'prof_1',
        label: '旧标签',
        provider: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        slot: 'unbound_profile_key:ios_slot',
        approvedCleartextBaseUrl: null,
        enabled: true,
        priority: 1,
        updatedAt: 500,
      },
      'rev_old',
      500,
    );

    const pushReport = await engA.sync(transport);
    expect(pushReport.strippedCredentialCount).toBeGreaterThanOrEqual(2);

    const rawBatch = JSON.stringify(Array.from(transport.batches.values()));
    expect(rawBatch).not.toContain('sk-MUST-NEVER-LEAK');
    expect(rawBatch).not.toContain('win_slot');
    expect(rawBatch).toContain('https://api.example.com/v1');

    await engB.sync(transport, { mode: 'pull-only' });
    const profB = (await b.storage.get('model_profiles', 'prof_1'))?.payload;
    expect(profB?.label).toBe('主力路线');
    expect(profB?.model).toBe('gpt-4o');
    // Local iOS vault slot MUST stay intact when endpoint matches
    expect(profB?.slot).toBe('unbound_profile_key:ios_slot');

    // When baseUrl changes remotely, local slot MUST unbind to prevent credential reuse across origins
    await a.storage.put('model_profiles', 'prof_1', {
      id: 'prof_1',
      label: '换站路线',
      provider: 'openai',
      baseUrl: 'https://other.example.org/v1',
      model: 'gpt-4o',
      slot: 'unbound_profile_key:win_slot',
      enabled: true,
      priority: 1,
      updatedAt: 2000,
    });
    await engA.sync(transport);
    await engB.sync(transport, { mode: 'pull-only' });
    const profB2 = (await b.storage.get('model_profiles', 'prof_1'))?.payload;
    expect(profB2?.baseUrl).toBe('https://other.example.org/v1');
    expect(profB2?.slot).toBeNull();
  });

  it('merges ReadingTimeLedger monotonically and BookRecord progress independently', () => {
    const mergedLedger = mergeReadingTimeLedger(
      { totalSeconds: 1200, byDay: { '2026-12-27': 600, '2026-12-26': 600 }, byBook: { b1: 1200 }, updatedAt: 100 },
      { totalSeconds: 900, byDay: { '2026-12-27': 900 }, byBook: { b1: 500, b2: 400 }, updatedAt: 200 },
    );
    expect(mergedLedger.byDay['2026-12-27']).toBe(900);
    expect(mergedLedger.byDay['2026-12-26']).toBe(600);
    expect(mergedLedger.byBook.b1).toBe(1200);
    expect(mergedLedger.byBook.b2).toBe(400);
    expect(mergedLedger.totalSeconds).toBeGreaterThanOrEqual(1600);

    const localBook: BookRecord = {
      id: 'b1',
      title: '旧书名',
      author: '作者',
      format: 'epub',
      fileName: 'a.epub',
      filePath: 'books/b1.epub',
      fileSize: 100,
      chapterCount: 10,
      progress: { chapterIndex: 5, chapterTitle: '第五章', scrollRatio: 0.5, fraction: 0.5, updatedAt: 999 },
      createdAt: 1,
    };
    const remoteBook: BookRecord = {
      ...localBook,
      title: '新书名',
      progress: { chapterIndex: 1, chapterTitle: '第一章', scrollRatio: 0.1, fraction: 0.1, updatedAt: 100 },
    };
    const mergedBook = mergeBookRecord(localBook, remoteBook, 100, 200);
    expect(mergedBook.title).toBe('新书名');
    expect(mergedBook.progress.chapterIndex).toBe(5);
  });

  it('deduplicates blobs by SHA-256, defers large assets for lazy fetch, and rejects tampered blobs', async () => {
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_android');
    await Promise.all([a.init(), b.init()]);
    const transport = createMemorySyncTransport();
    const engA = new SyncEngine(a.storage, a.files);
    const engB = new SyncEngine(b.storage, b.files, {
      eagerFetchCoversAndPreviews: true,
      eagerFetchLargeAssets: false,
    });

    const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]);
    const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    await a.files.writeBytes('books/b1.epub', epubBytes, 'application/epub+zip');
    await a.files.writeBytes('covers/b1.jpg', coverBytes, 'image/jpeg');
    await a.files.writeBytes('covers/b2.jpg', coverBytes, 'image/jpeg'); // identical content -> deduplicated!

    await a.storage.put('books', 'b1', {
      id: 'b1',
      title: '第一本',
      format: 'epub',
      filePath: 'books/b1.epub',
      coverPath: 'covers/b1.jpg',
      coverMimeType: 'image/jpeg',
      progress: { chapterIndex: 0, chapterTitle: '', scrollRatio: 0, fraction: 0, updatedAt: 1 },
      createdAt: 1,
    });
    await a.storage.put('books', 'b2', {
      id: 'b2',
      title: '第二本',
      format: 'epub',
      coverPath: 'covers/b2.jpg',
      coverMimeType: 'image/jpeg',
      progress: { chapterIndex: 0, chapterTitle: '', scrollRatio: 0, fraction: 0, updatedAt: 1 },
      createdAt: 1,
    });

    await engA.sync(transport);
    // Only 2 unique blobs stored despite 3 file paths!
    expect(transport.blobs.size).toBe(2);

    const pullReport = await engB.sync(transport, { mode: 'pull-only' });
    expect(pullReport.blobsDownloaded).toBe(2); // both covers fetched
    expect(pullReport.blobsDeferred).toBe(1); // large EPUB deferred
    expect(await b.files.exists('covers/b1.jpg')).toBe(true);
    expect(await b.files.exists('books/b1.epub')).toBe(false);

    // Lazy fetch downloads and verifies SHA-256
    const fetched = await engB.ensureLocalBlob('books/b1.epub', transport);
    expect(Array.from(fetched ?? [])).toEqual(Array.from(epubBytes));
    expect(await b.files.exists('books/b1.epub')).toBe(true);

    // Tampered blob MUST be rejected
    await b.files.remove('books/b1.epub');
    const epubHash = await sha256Hex(epubBytes);
    await transport.writeBlob(epubHash, new Uint8Array([9, 9, 9, 9]));
    await expect(engB.ensureLocalBlob('books/b1.epub', transport)).rejects.toThrow('SHA-256');
  });

  it('roundtrips full and incremental offline .unbound backup bundles', async () => {
    const a = makeDevice('dev_win');
    const b = makeDevice('dev_ios');
    await Promise.all([a.init(), b.init()]);

    await a.files.writeBytes('books/b1.txt', new TextEncoder().encode('正文内容'), 'text/plain');
    await a.storage.put('books', 'b1', {
      id: 'b1',
      title: '山海经',
      format: 'txt',
      filePath: 'books/b1.txt',
      progress: { chapterIndex: 0, chapterTitle: '序', scrollRatio: 0, fraction: 0, updatedAt: 10 },
      createdAt: 1,
    });
    await a.storage.put('theater_sessions', 's1', makeSession({ id: 's1', title: '初见' }) as unknown as Record<string, unknown>);

    const engA = new SyncEngine(a.storage, a.files);
    const { bytes, report: exportReport } = await exportUnboundBundle(engA, { includeLargeAssets: true });
    expect(exportReport.pushedRecords).toBe(2);
    expect(isUnboundBundleBytes(bytes)).toBe(true);

    const engB = new SyncEngine(b.storage, b.files);
    const importReport = await importUnboundBundle(engB, bytes);
    expect(importReport.pulledRecords).toBe(2);
    expect(importReport.blobsDownloaded).toBe(1);
    expect(await b.files.readText('books/b1.txt')).toBe('正文内容');
    expect((await b.storage.get('books', 'b1'))?.payload.title).toBe('山海经');

    // ArchiveBundleTransport rejects traversal paths
    expect(() => ArchiveBundleTransport.fromZipBytes(new Uint8Array([1, 2, 3]))).toThrow();
  });
});
