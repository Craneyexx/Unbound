/**
 * Unified Sync Engine coordinating Pull / Merge / Fork / Push / Tombstones / SHA-256 Content-Addressed Blobs.
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero artificial business caps).
 */

import type { BookRecord } from '@core/books/bookStore.js';
import type { ReadingTimeLedgerData } from '@core/books/readingTimeLedger.js';
import type { FilePort } from '@core/ports/index.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import {
  mergeBookRecord,
  mergeGlobalVars,
  mergeReadingTimeLedger,
  mergeTheaterSession,
  remoteWinsLww,
} from './conflictMerge.js';
import {
  deleteLogicalPayload,
  extractEntityFileRefs,
  isIncludedInScope,
  isLightweightBlobKind,
  isSafeRelativeAssetPath,
  listSyncableCollections,
  readLogicalPayload,
  writeLogicalPayload,
} from './registry.js';
import { sha256Hex, sha256Json } from './sha256.js';
import { syncEntityKey, type TrackedStoragePort } from './trackedStorage.js';
import {
  DEFAULT_SYNC_SCOPE,
  SYNC_DELTA_FORMAT,
  SYNC_MANIFEST_FORMAT,
  type SyncBlobRef,
  type SyncDeltaBatch,
  type SyncEntityRecord,
  type SyncManifest,
  type SyncManifestIndexEntry,
  type SyncRunReport,
  type SyncScopeConfig,
  type SyncTransport,
} from './types.js';

function createId(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export interface SyncOptions {
  scope?: Partial<SyncScopeConfig>;
  mode?: 'push-pull' | 'pull-only' | 'push-only';
  fullSnapshot?: boolean;
}

export class SyncEngine {
  private readonly defaultScope: SyncScopeConfig;

  constructor(
    private readonly trackedStorage: TrackedStoragePort,
    private readonly files: FilePort,
    defaultScope?: Partial<SyncScopeConfig>,
  ) {
    this.defaultScope = { ...DEFAULT_SYNC_SCOPE, ...defaultScope };
  }

  get storage(): TrackedStoragePort {
    return this.trackedStorage;
  }

  private resolveScope(override?: Partial<SyncScopeConfig>): SyncScopeConfig {
    return { ...this.defaultScope, ...override };
  }

  /**
   * Lazy on-demand binary fetch: checks local disk first, otherwise downloads by SHA-256,
   * verifies integrity before writing locally, and updates the blob index.
   */
  async ensureLocalBlob(
    logicalPath: string,
    transport: SyncTransport,
  ): Promise<Uint8Array | null> {
    if (!isSafeRelativeAssetPath(logicalPath)) return null;
    const localBytes = await this.files.readBytes(logicalPath);
    if (localBytes) return localBytes;

    const indexed = await this.trackedStorage.getBlobIndex(logicalPath);
    if (!indexed) return null;

    const remoteBytes = await transport.readBlob(indexed.hash);
    if (!remoteBytes) return null;

    const actualHash = await sha256Hex(remoteBytes);
    if (actualHash !== indexed.hash) {
      throw new Error(`同步校验失败：文件 ${logicalPath} 的 SHA-256 哈希不匹配，已拒绝写入。`);
    }

    await this.files.writeBytes(logicalPath, remoteBytes, indexed.mimeType);
    await this.trackedStorage.upsertBlobIndex({
      ...indexed,
      size: remoteBytes.byteLength,
      presentLocally: true,
      updatedAt: Date.now(),
    });
    return remoteBytes;
  }

  async sync(transport: SyncTransport, options: SyncOptions = {}): Promise<SyncRunReport> {
    const scope = this.resolveScope(options.scope);
    const mode = options.mode ?? 'push-pull';
    const fullSnapshot = Boolean(options.fullSnapshot);
    const deviceId = await this.trackedStorage.getDeviceId();

    const report: SyncRunReport = {
      pushedRecords: 0,
      pulledRecords: 0,
      deletedRecords: 0,
      forkedConflicts: [],
      blobsUploaded: 0,
      blobsDownloaded: 0,
      blobsDeferred: 0,
      strippedCredentialCount: 0,
      batchId: null,
    };

    const existingManifest = await transport.readManifest();
    const manifest: SyncManifest = existingManifest
      ? {
          ...existingManifest,
          index: { ...existingManifest.index },
          batches: [...existingManifest.batches],
        }
      : {
          format: SYNC_MANIFEST_FORMAT,
          syncId: createId('sync'),
          updatedAt: Date.now(),
          deviceId,
          encryption: null,
          index: {},
          batches: [],
        };

    // --- 1. PULL & MERGE ---
    if (mode !== 'push-only' && existingManifest) {
      await this.pullFromManifest(existingManifest, transport, scope, deviceId, report);
    }

    // --- 2. COLLECT & PUSH ---
    if (mode !== 'pull-only') {
      // Switching to a brand-new empty remote (no manifest yet) must seed all local syncable data.
      const seedEmptyRemote = !existingManifest && mode === 'push-pull';
      await this.pushToManifest(
        manifest,
        transport,
        scope,
        deviceId,
        fullSnapshot || seedEmptyRemote,
        !fullSnapshot,
        report,
      );
    }

    return report;
  }

  private async pullFromManifest(
    manifest: SyncManifest,
    transport: SyncTransport,
    scope: SyncScopeConfig,
    localDeviceId: string,
    report: SyncRunReport,
  ): Promise<void> {
    const batchIdsToRead = new Set<string>();
    const targetEntries = new Map<string, SyncManifestIndexEntry>();

    for (const [key, entry] of Object.entries(manifest.index)) {
      if (!isIncludedInScope(entry.collection, entry.id, scope)) continue;
      const localMeta = await this.trackedStorage.getMeta(entry.collection, entry.id);
      const localTombstone = await this.trackedStorage.getTombstone(entry.collection, entry.id);

      // Already synced exact same rev locally and no pending local delete
      if (!entry.deleted && localMeta && localMeta.lastSyncedRev === entry.rev && !localMeta.dirty) {
        continue;
      }
      if (entry.deleted && localTombstone && localTombstone.deletedAt >= entry.updatedAt) {
        continue;
      }
      targetEntries.set(key, entry);
      batchIdsToRead.add(entry.batchId);
    }

    const batchCache = new Map<string, SyncDeltaBatch>();
    for (const batchId of batchIdsToRead) {
      const batch = await transport.readDeltaBatch(batchId);
      if (batch && Array.isArray(batch.records)) {
        batchCache.set(batchId, batch);
      }
    }

    for (const entry of targetEntries.values()) {
      const batch = batchCache.get(entry.batchId);
      const rec = batch?.records.find(
        (r) =>
          r.collection === entry.collection &&
          r.id === entry.id &&
          r.rev === entry.rev,
      );
      if (!rec) continue;

      await this.applyIncomingRecord(rec, transport, scope, localDeviceId, report);
    }
  }

  private async applyIncomingRecord(
    rec: SyncEntityRecord,
    transport: SyncTransport,
    scope: SyncScopeConfig,
    localDeviceId: string,
    report: SyncRunReport,
  ): Promise<void> {
    const localRow = await this.trackedStorage.get(rec.collection, rec.id);
    const localMeta = await this.trackedStorage.getMeta(rec.collection, rec.id);
    const localTombstone = await this.trackedStorage.getTombstone(rec.collection, rec.id);

    // Handle remote tombstone (delete)
    if (rec.deleted) {
      if (!localRow) {
        if (!localTombstone || rec.updatedAt >= localTombstone.deletedAt) {
          await this.trackedStorage.applyRemoteDelete(
            rec.collection,
            rec.id,
            rec.updatedAt,
            rec.deviceId,
          );
        }
        return;
      }
      const localUpdated = localMeta?.localUpdatedAt ?? localRow.updatedAt ?? 0;
      if (rec.updatedAt >= localUpdated) {
        await deleteLogicalPayload(
          this.trackedStorage,
          this.files,
          rec.collection,
          rec.id,
          rec.updatedAt,
          rec.deviceId,
        );
        report.deletedRecords += 1;
      }
      // If local edit is strictly newer than tombstone, keep local so push resurrects it.
      return;
    }

    if (!rec.payload || typeof rec.payload !== 'object') return;

    // Respect newer local deletion tombstone (prevent resurrecting deleted records from stale snapshots)
    if (localTombstone && localTombstone.deletedAt > rec.updatedAt) {
      return;
    }

    const incomingPayload = rec.payload;
    const localLogical = localRow
      ? await readLogicalPayload(
          this.trackedStorage.rawStorage,
          this.files,
          rec.collection,
          rec.id,
          localRow.payload,
        )
      : null;

    if (localLogical && localRow) {
      const localUpdatedAt = localMeta?.localUpdatedAt ?? localRow.updatedAt ?? 0;

      // Special case 1: TheaterSession -> NEVER silently overwrite prose!
      if (rec.collection === 'theater_sessions') {
        const outcome = mergeTheaterSession(
          localLogical.payload as unknown as TheaterSession,
          incomingPayload as unknown as TheaterSession,
          { remoteRev: rec.rev, remoteDeviceId: rec.deviceId },
        );
        if (outcome.action === 'noop') {
          await this.trackedStorage.markRecordSynced(rec.collection, rec.id, rec.rev, Date.now());
          await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
          return;
        }
        if (outcome.action === 'keep-local') {
          return;
        }
        if (outcome.action === 'fork') {
          const existingFork = await this.trackedStorage.get(
            'theater_sessions',
            outcome.forkedSession.id,
          );
          if (!existingFork) {
            // Write via tracked put so the preserved conflict branch propagates back on push.
            await this.trackedStorage.put(
              'theater_sessions',
              outcome.forkedSession.id,
              outcome.forkedSession as unknown as Record<string, unknown>,
            );
            report.forkedConflicts.push(outcome.conflictNotice);
            report.pulledRecords += 1;
          }
          await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
          return;
        }
        // fast-forward-remote
        await writeLogicalPayload(
          this.trackedStorage,
          this.files,
          rec.collection,
          rec.id,
          outcome.session as unknown as Record<string, unknown>,
          rec.rev,
          rec.updatedAt,
        );
        report.pulledRecords += 1;
        await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
        return;
      }

      // Special case 2: ReadingTimeLedger -> monotonic merge so multi-device minutes never drop
      if (rec.collection === 'settings' && rec.id === 'reading_time_ledger_v1') {
        const merged = mergeReadingTimeLedger(
          localLogical.payload as unknown as ReadingTimeLedgerData,
          incomingPayload as unknown as ReadingTimeLedgerData,
        );
        const mergedRev = await sha256Json(merged);
        const localRev = await sha256Json(localLogical.payload);
        if (mergedRev === localRev) {
          await this.trackedStorage.markRecordSynced(rec.collection, rec.id, rec.rev, Date.now());
          return;
        }
        if (mergedRev === rec.rev) {
          await writeLogicalPayload(
            this.trackedStorage,
            this.files,
            rec.collection,
            rec.id,
            merged as unknown as Record<string, unknown>,
            rec.rev,
            merged.updatedAt,
          );
        } else {
          // Combined strictly greater than either side — mark dirty so both sides converge.
          await this.trackedStorage.put(
            rec.collection,
            rec.id,
            merged as unknown as Record<string, unknown>,
          );
        }
        report.pulledRecords += 1;
        return;
      }

      // Special case 3: Global variables -> key-level merge
      if (rec.collection === 'tavern_globals' && rec.id === 'vars') {
        const localVars = (localLogical.payload.vars ?? {}) as Record<string, string>;
        const remoteVars = (incomingPayload.vars ?? {}) as Record<string, string>;
        const mergedVars = mergeGlobalVars(localVars, remoteVars, localUpdatedAt, rec.updatedAt);
        const mergedPayload = { vars: mergedVars };
        const mergedRev = await sha256Json(mergedPayload);
        const localRev = await sha256Json({ vars: localVars });
        if (mergedRev === localRev) {
          await this.trackedStorage.markRecordSynced(rec.collection, rec.id, rec.rev, Date.now());
          return;
        }
        if (mergedRev === rec.rev) {
          await writeLogicalPayload(
            this.trackedStorage,
            this.files,
            rec.collection,
            rec.id,
            mergedPayload,
            rec.rev,
            Math.max(localUpdatedAt, rec.updatedAt),
          );
        } else {
          await this.trackedStorage.put(rec.collection, rec.id, mergedPayload);
        }
        report.pulledRecords += 1;
        return;
      }

      // Special case 4: Books -> merge progress independently from metadata
      if (rec.collection === 'books') {
        const mergedBook = mergeBookRecord(
          localLogical.payload as unknown as BookRecord,
          incomingPayload as unknown as BookRecord,
          localUpdatedAt,
          rec.updatedAt,
        );
        const mergedRev = await sha256Json(mergedBook);
        const localRev = await sha256Json(localLogical.payload);
        if (mergedRev === localRev) {
          await this.trackedStorage.markRecordSynced(rec.collection, rec.id, rec.rev, Date.now());
          await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
          return;
        }
        if (mergedRev === rec.rev) {
          await writeLogicalPayload(
            this.trackedStorage,
            this.files,
            rec.collection,
            rec.id,
            mergedBook as unknown as Record<string, unknown>,
            rec.rev,
            Math.max(localUpdatedAt, rec.updatedAt),
          );
        } else {
          await this.trackedStorage.put(
            rec.collection,
            rec.id,
            mergedBook as unknown as Record<string, unknown>,
          );
        }
        report.pulledRecords += 1;
        await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
        return;
      }

      // Standard record: respect dirty local edits with deterministic LWW tie-breaker
      if (
        localMeta?.dirty &&
        !remoteWinsLww(localUpdatedAt, localDeviceId, rec.updatedAt, rec.deviceId)
      ) {
        return;
      }
    }

    await writeLogicalPayload(
      this.trackedStorage,
      this.files,
      rec.collection,
      rec.id,
      incomingPayload,
      rec.rev,
      rec.updatedAt,
    );
    report.pulledRecords += 1;
    await this.syncIncomingBlobs(rec.blobs, transport, scope, report);
  }

  private async syncIncomingBlobs(
    blobs: SyncBlobRef[] | undefined,
    transport: SyncTransport,
    scope: SyncScopeConfig,
    report: SyncRunReport,
  ): Promise<void> {
    if (!blobs?.length) return;
    for (const ref of blobs) {
      if (!isSafeRelativeAssetPath(ref.logicalPath)) continue;
      const existsLocally = await this.files.exists(ref.logicalPath);
      if (existsLocally) {
        await this.trackedStorage.upsertBlobIndex({
          logicalPath: ref.logicalPath,
          hash: ref.hash,
          size: ref.size,
          mimeType: ref.mimeType,
          kind: ref.kind,
          presentLocally: true,
          updatedAt: Date.now(),
        });
        continue;
      }

      const shouldEagerFetch =
        scope.eagerFetchLargeAssets ||
        (scope.eagerFetchCoversAndPreviews && isLightweightBlobKind(ref.kind));

      if (!shouldEagerFetch) {
        await this.trackedStorage.upsertBlobIndex({
          logicalPath: ref.logicalPath,
          hash: ref.hash,
          size: ref.size,
          mimeType: ref.mimeType,
          kind: ref.kind,
          presentLocally: false,
          updatedAt: Date.now(),
        });
        report.blobsDeferred += 1;
        continue;
      }

      const bytes = await transport.readBlob(ref.hash);
      if (!bytes) {
        await this.trackedStorage.upsertBlobIndex({
          logicalPath: ref.logicalPath,
          hash: ref.hash,
          size: ref.size,
          mimeType: ref.mimeType,
          kind: ref.kind,
          presentLocally: false,
          updatedAt: Date.now(),
        });
        report.blobsDeferred += 1;
        continue;
      }
      const actualHash = await sha256Hex(bytes);
      if (actualHash !== ref.hash) {
        throw new Error(`同步校验失败：文件 ${ref.logicalPath} 的 SHA-256 哈希不匹配，已拒绝写入。`);
      }
      await this.files.writeBytes(ref.logicalPath, bytes, ref.mimeType);
      await this.trackedStorage.upsertBlobIndex({
        logicalPath: ref.logicalPath,
        hash: ref.hash,
        size: bytes.byteLength,
        mimeType: ref.mimeType,
        kind: ref.kind,
        presentLocally: true,
        updatedAt: Date.now(),
      });
      report.blobsDownloaded += 1;
    }
  }

  private async pushToManifest(
    manifest: SyncManifest,
    transport: SyncTransport,
    scope: SyncScopeConfig,
    deviceId: string,
    fullSnapshot: boolean,
    markSynced: boolean,
    report: SyncRunReport,
  ): Promise<void> {
    const recordsToPush: SyncEntityRecord[] = [];
    const uploadedHashesInRun = new Set<string>();

    const candidates: Array<{ collection: string; id: string }> = [];
    const seenCandidates = new Set<string>();
    const addCandidate = (collection: string, id: string) => {
      if (!isIncludedInScope(collection, id, scope)) return;
      const key = syncEntityKey(collection, id);
      if (seenCandidates.has(key)) return;
      seenCandidates.add(key);
      candidates.push({ collection, id });
    };

    if (fullSnapshot) {
      for (const col of listSyncableCollections(scope)) {
        const rows = await this.trackedStorage.list(col);
        for (const row of rows) {
          addCandidate(col, row.id);
        }
      }
    } else {
      const dirtyList = await this.trackedStorage.listDirtyMeta();
      for (const meta of dirtyList) {
        addCandidate(meta.collection, meta.id);
      }
    }

    for (const { collection, id } of candidates) {
      const row = await this.trackedStorage.get(collection, id);
      if (!row) continue;
      const logical = await readLogicalPayload(
        this.trackedStorage.rawStorage,
        this.files,
        collection,
        id,
        row.payload,
      );
      if (!logical) continue;
      report.strippedCredentialCount += logical.strippedCount;

      const fileRefs = extractEntityFileRefs(collection, logical.payload);
      const blobRefs: SyncBlobRef[] = [];
      for (const fRef of fileRefs) {
        const bytes = await this.files.readBytes(fRef.logicalPath);
        if (!bytes) {
          // Preserve known hash reference if this device deferred downloading the large file
          const known = await this.trackedStorage.getBlobIndex(fRef.logicalPath);
          if (known) {
            blobRefs.push({
              hash: known.hash,
              size: known.size,
              mimeType: known.mimeType,
              logicalPath: fRef.logicalPath,
              kind: fRef.kind,
            });
          }
          continue;
        }
        const hash = await sha256Hex(bytes);
        blobRefs.push({
          hash,
          size: bytes.byteLength,
          mimeType: fRef.mimeType,
          logicalPath: fRef.logicalPath,
          kind: fRef.kind,
        });
        await this.trackedStorage.upsertBlobIndex({
          logicalPath: fRef.logicalPath,
          hash,
          size: bytes.byteLength,
          mimeType: fRef.mimeType,
          kind: fRef.kind,
          presentLocally: true,
          updatedAt: Date.now(),
        });

        const shouldUploadBlob =
          fullSnapshot ||
          scope.eagerFetchLargeAssets ||
          isLightweightBlobKind(fRef.kind) ||
          fRef.kind === 'portrait' ||
          fRef.kind === 'book' ||
          fRef.kind === 'font' ||
          fRef.kind === 'cinema';

        if (shouldUploadBlob && !uploadedHashesInRun.has(hash)) {
          const alreadyExists = await transport.hasBlob(hash);
          if (!alreadyExists) {
            await transport.writeBlob(hash, bytes, fRef.mimeType);
            report.blobsUploaded += 1;
          }
          uploadedHashesInRun.add(hash);
        }
      }

      const rev = await sha256Json({
        collection,
        id,
        payload: logical.payload,
        blobs: blobRefs.map((b) => ({ logicalPath: b.logicalPath, hash: b.hash })),
      });
      const key = syncEntityKey(collection, id);
      const remoteEntry = manifest.index[key];
      const localMeta = await this.trackedStorage.getMeta(collection, id);

      if (!fullSnapshot && remoteEntry && !remoteEntry.deleted && remoteEntry.rev === rev) {
        await this.trackedStorage.markRecordSynced(collection, id, rev, Date.now(), row.updatedAt);
        continue;
      }

      recordsToPush.push({
        collection,
        id,
        rev,
        baseRev: localMeta?.lastSyncedRev ?? remoteEntry?.rev ?? null,
        updatedAt: localMeta?.localUpdatedAt ?? row.updatedAt ?? Date.now(),
        deviceId,
        deleted: false,
        payload: logical.payload,
        ...(blobRefs.length > 0 ? { blobs: blobRefs } : {}),
      });
    }

    // Collect tombstones to push
    const tombstones = await this.trackedStorage.listTombstones();
    for (const tomb of tombstones) {
      if (!isIncludedInScope(tomb.collection, tomb.id, scope)) continue;
      const key = syncEntityKey(tomb.collection, tomb.id);
      const remoteEntry = manifest.index[key];
      // Skip if remote already carries this tombstone at same or newer timestamp
      if (remoteEntry?.deleted && remoteEntry.updatedAt >= tomb.deletedAt) continue;
      // Skip if remote has a strictly newer live record (will be pulled instead next time)
      if (remoteEntry && !remoteEntry.deleted && remoteEntry.updatedAt > tomb.deletedAt) continue;

      const rev = await sha256Json({
        collection: tomb.collection,
        id: tomb.id,
        deleted: true,
        deletedAt: tomb.deletedAt,
      });
      recordsToPush.push({
        collection: tomb.collection,
        id: tomb.id,
        rev,
        baseRev: tomb.baseRev,
        updatedAt: tomb.deletedAt,
        deviceId: tomb.deviceId,
        deleted: true,
      });
    }

    if (recordsToPush.length === 0) {
      return;
    }

    const now = Date.now();
    const batchId = createId('batch');
    const batch: SyncDeltaBatch = {
      format: SYNC_DELTA_FORMAT,
      batchId,
      deviceId,
      createdAt: now,
      records: recordsToPush,
      encryption: manifest.encryption ?? null,
    };

    await transport.writeDeltaBatch(batch);

    manifest.updatedAt = now;
    manifest.deviceId = deviceId;
    manifest.batches.push({
      batchId,
      deviceId,
      createdAt: now,
      recordCount: recordsToPush.length,
    });
    for (const rec of recordsToPush) {
      const key = syncEntityKey(rec.collection, rec.id);
      manifest.index[key] = {
        collection: rec.collection,
        id: rec.id,
        rev: rec.rev,
        updatedAt: rec.updatedAt,
        deviceId: rec.deviceId,
        deleted: rec.deleted,
        batchId,
      };
    }

    await transport.writeManifest(manifest);

    // Mark pushed live records as synced
    if (markSynced) {
      for (const rec of recordsToPush) {
        if (!rec.deleted) {
          await this.trackedStorage.markRecordSynced(
            rec.collection,
            rec.id,
            rec.rev,
            now,
            rec.updatedAt,
          );
        }
      }
    }

    report.pushedRecords = recordsToPush.length;
    report.batchId = batchId;
  }
}

/**
 * Pure in-memory `SyncTransport` for unit testing multi-device sync, forks, tombstones, and dedup.
 */
export function createMemorySyncTransport(): SyncTransport & {
  readonly blobs: Map<string, Uint8Array>;
  readonly batches: Map<string, SyncDeltaBatch>;
  getManifestSnapshot(): SyncManifest | null;
} {
  let manifest: SyncManifest | null = null;
  const batches = new Map<string, SyncDeltaBatch>();
  const blobs = new Map<string, Uint8Array>();

  return {
    kind: 'memory',
    blobs,
    batches,
    getManifestSnapshot: () => (manifest ? JSON.parse(JSON.stringify(manifest)) as SyncManifest : null),
    async readManifest() {
      return manifest ? (JSON.parse(JSON.stringify(manifest)) as SyncManifest) : null;
    },
    async writeManifest(next) {
      manifest = JSON.parse(JSON.stringify(next)) as SyncManifest;
    },
    async readDeltaBatch(batchId) {
      const b = batches.get(batchId);
      return b ? (JSON.parse(JSON.stringify(b)) as SyncDeltaBatch) : null;
    },
    async writeDeltaBatch(batch) {
      batches.set(batch.batchId, JSON.parse(JSON.stringify(batch)) as SyncDeltaBatch);
    },
    async hasBlob(hash) {
      return blobs.has(hash);
    },
    async readBlob(hash) {
      const data = blobs.get(hash);
      return data ? new Uint8Array(data) : null;
    },
    async writeBlob(hash, bytes) {
      blobs.set(hash, new Uint8Array(bytes));
    },
  };
}
