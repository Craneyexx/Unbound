/**
 * Transparent `StoragePort` wrapper that tracks dirty records and deletion tombstones
 * inside the same underlying database (zero SQLite / IndexedDB / Tauri schema migrations).
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports).
 */

import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import {
  isTrackedForSync,
  SYNC_BLOBS_COL,
  SYNC_CONFIG_COL,
  SYNC_META_COL,
  SYNC_TOMBSTONES_COL,
} from './registry.js';
import type {
  SyncBlobIndexEntry,
  SyncMetaRecord,
  SyncTombstoneRecord,
} from './types.js';

export function syncEntityKey(collection: string, id: string): string {
  return `${collection}::${id}`;
}

function generateDeviceId(): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `dev_${random}`;
}

export class TrackedStoragePort implements StoragePort {
  private deviceIdCache: string | null = null;
  private deviceIdInit: Promise<string> | null = null;
  private readonly changeListeners = new Set<() => void>();

  constructor(private readonly inner: StoragePort) {}

  onLocalChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private notifyLocalChange(): void {
    for (const fn of this.changeListeners) {
      fn();
    }
  }

  get backendKind() {
    return this.inner.backendKind;
  }

  get rawStorage(): StoragePort {
    return this.inner;
  }

  async init(): Promise<void> {
    await this.inner.init();
    await this.getDeviceId();
  }

  async getDeviceId(): Promise<string> {
    if (this.deviceIdCache) return this.deviceIdCache;
    if (!this.deviceIdInit) {
      this.deviceIdInit = (async () => {
        const existing = await this.inner.get(SYNC_CONFIG_COL, 'device');
        const id = existing?.payload?.deviceId;
        if (typeof id === 'string' && id.trim()) {
          this.deviceIdCache = id.trim();
          return this.deviceIdCache;
        }
        const created = generateDeviceId();
        await this.inner.put(SYNC_CONFIG_COL, 'device', {
          deviceId: created,
          createdAt: Date.now(),
        });
        this.deviceIdCache = created;
        return created;
      })();
    }
    return this.deviceIdInit;
  }

  /**
   * Used by tests or initial setup to pin a deterministic device identity.
   */
  async setDeviceIdForTest(deviceId: string): Promise<void> {
    this.deviceIdCache = deviceId;
    this.deviceIdInit = Promise.resolve(deviceId);
    await this.inner.put(SYNC_CONFIG_COL, 'device', {
      deviceId,
      createdAt: Date.now(),
    });
  }

  async put(
    collection: string,
    id: string,
    payload: Record<string, unknown>,
  ): Promise<StorageRecord> {
    const saved = await this.inner.put(collection, id, payload);
    if (isTrackedForSync(collection, id)) {
      const key = syncEntityKey(collection, id);
      const prevMeta = await this.getMeta(collection, id);
      const deviceId = await this.getDeviceId();
      const meta: SyncMetaRecord = {
        collection,
        id,
        dirty: true,
        lastSyncedRev: prevMeta?.lastSyncedRev ?? null,
        lastSyncedAt: prevMeta?.lastSyncedAt ?? null,
        localUpdatedAt: saved.updatedAt,
        deviceId,
      };
      await this.inner.put(SYNC_META_COL, key, meta as unknown as Record<string, unknown>);
      await this.inner.remove(SYNC_TOMBSTONES_COL, key);
      this.notifyLocalChange();
    }
    return saved;
  }

  async get(collection: string, id: string): Promise<StorageRecord | null> {
    return this.inner.get(collection, id);
  }

  async list(collection: string): Promise<StorageRecord[]> {
    return this.inner.list(collection);
  }

  async remove(collection: string, id: string): Promise<void> {
    const tracked = isTrackedForSync(collection, id);
    let prevMeta: SyncMetaRecord | null = null;
    if (tracked) {
      prevMeta = await this.getMeta(collection, id);
    }
    await this.inner.remove(collection, id);
    if (tracked) {
      const key = syncEntityKey(collection, id);
      const deviceId = await this.getDeviceId();
      const tombstone: SyncTombstoneRecord = {
        collection,
        id,
        deletedAt: Date.now(),
        baseRev: prevMeta?.lastSyncedRev ?? null,
        deviceId,
      };
      await this.inner.put(
        SYNC_TOMBSTONES_COL,
        key,
        tombstone as unknown as Record<string, unknown>,
      );
      await this.inner.remove(SYNC_META_COL, key);
      this.notifyLocalChange();
    }
  }

  async count(collection: string): Promise<number> {
    return this.inner.count(collection);
  }

  // --- Remote sync bypasses (NEVER trigger dirty echo) ---

  async applyRemotePut(
    collection: string,
    id: string,
    payload: Record<string, unknown>,
    rev: string,
    remoteUpdatedAt: number,
  ): Promise<void> {
    await this.inner.put(collection, id, payload);
    if (isTrackedForSync(collection, id)) {
      const key = syncEntityKey(collection, id);
      const deviceId = await this.getDeviceId();
      const meta: SyncMetaRecord = {
        collection,
        id,
        dirty: false,
        lastSyncedRev: rev,
        lastSyncedAt: Date.now(),
        localUpdatedAt: remoteUpdatedAt,
        deviceId,
      };
      await this.inner.put(SYNC_META_COL, key, meta as unknown as Record<string, unknown>);
      await this.inner.remove(SYNC_TOMBSTONES_COL, key);
    }
  }

  async applyRemoteDelete(
    collection: string,
    id: string,
    deletedAt: number,
    remoteDeviceId: string,
  ): Promise<void> {
    const key = syncEntityKey(collection, id);
    const prevMeta = await this.getMeta(collection, id);
    await this.inner.remove(collection, id);
    if (isTrackedForSync(collection, id)) {
      const tombstone: SyncTombstoneRecord = {
        collection,
        id,
        deletedAt,
        baseRev: prevMeta?.lastSyncedRev ?? null,
        deviceId: remoteDeviceId,
      };
      await this.inner.put(
        SYNC_TOMBSTONES_COL,
        key,
        tombstone as unknown as Record<string, unknown>,
      );
      await this.inner.remove(SYNC_META_COL, key);
      this.notifyLocalChange();
    }
  }

  async markRecordSynced(
    collection: string,
    id: string,
    rev: string,
    syncedAt: number,
    localUpdatedAt?: number,
  ): Promise<void> {
    const key = syncEntityKey(collection, id);
    const prev = await this.getMeta(collection, id);
    const deviceId = await this.getDeviceId();
    const meta: SyncMetaRecord = {
      collection,
      id,
      dirty: false,
      lastSyncedRev: rev,
      lastSyncedAt: syncedAt,
      localUpdatedAt: localUpdatedAt ?? prev?.localUpdatedAt ?? syncedAt,
      deviceId,
    };
    await this.inner.put(SYNC_META_COL, key, meta as unknown as Record<string, unknown>);
  }

  async clearTombstone(collection: string, id: string): Promise<void> {
    await this.inner.remove(SYNC_TOMBSTONES_COL, syncEntityKey(collection, id));
  }

  async getMeta(collection: string, id: string): Promise<SyncMetaRecord | null> {
    const rec = await this.inner.get(SYNC_META_COL, syncEntityKey(collection, id));
    return rec ? (rec.payload as unknown as SyncMetaRecord) : null;
  }

  async listAllMeta(): Promise<SyncMetaRecord[]> {
    const rows = await this.inner.list(SYNC_META_COL);
    return rows.map((r) => r.payload as unknown as SyncMetaRecord);
  }

  async listDirtyMeta(): Promise<SyncMetaRecord[]> {
    const all = await this.listAllMeta();
    return all.filter((m) => m.dirty);
  }

  async getTombstone(collection: string, id: string): Promise<SyncTombstoneRecord | null> {
    const rec = await this.inner.get(SYNC_TOMBSTONES_COL, syncEntityKey(collection, id));
    return rec ? (rec.payload as unknown as SyncTombstoneRecord) : null;
  }

  async listTombstones(): Promise<SyncTombstoneRecord[]> {
    const rows = await this.inner.list(SYNC_TOMBSTONES_COL);
    return rows.map((r) => r.payload as unknown as SyncTombstoneRecord);
  }

  async upsertBlobIndex(entry: SyncBlobIndexEntry): Promise<void> {
    await this.inner.put(
      SYNC_BLOBS_COL,
      entry.logicalPath,
      entry as unknown as Record<string, unknown>,
    );
  }

  async getBlobIndex(logicalPath: string): Promise<SyncBlobIndexEntry | null> {
    const rec = await this.inner.get(SYNC_BLOBS_COL, logicalPath);
    return rec ? (rec.payload as unknown as SyncBlobIndexEntry) : null;
  }

  async listBlobIndex(): Promise<SyncBlobIndexEntry[]> {
    const rows = await this.inner.list(SYNC_BLOBS_COL);
    return rows.map((r) => r.payload as unknown as SyncBlobIndexEntry);
  }
}
