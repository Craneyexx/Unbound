/**
 * Unified cross-platform sync protocol v2 types (Windows / Android / iOS).
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero arbitrary business caps).
 */

export const SYNC_MANIFEST_FORMAT = 'unbound.sync.manifest.v2' as const;
export const SYNC_DELTA_FORMAT = 'unbound.sync.delta.v2' as const;

export type SyncBlobKind =
  | 'book'
  | 'cover'
  | 'font'
  | 'cinema'
  | 'cinema_preview'
  | 'portrait';

export interface SyncBlobRef {
  hash: string;
  size: number;
  mimeType?: string;
  logicalPath: string;
  kind: SyncBlobKind;
}

/**
 * Reserved envelope header for optional passphrase E2EE (Slice C).
 * Stored in manifest & delta batches so turning on E2EE never requires schema migration.
 */
export interface SyncEncryptionHeader {
  version: 1;
  kdf: 'pbkdf2-sha256';
  iterations: number;
  saltBase64: string;
  wrappedDekBase64: string;
  wrappedDekNonceBase64: string;
  chunkBytes: number;
  blindHashKeyTag?: string;
}

export interface SyncEntityRecord {
  collection: string;
  id: string;
  rev: string;
  baseRev: string | null;
  updatedAt: number;
  deviceId: string;
  deleted: boolean;
  payload?: Record<string, unknown>;
  blobs?: SyncBlobRef[];
}

export interface SyncDeltaBatch {
  format: typeof SYNC_DELTA_FORMAT;
  batchId: string;
  deviceId: string;
  createdAt: number;
  records: SyncEntityRecord[];
  encryption?: SyncEncryptionHeader | null;
}

export interface SyncManifestIndexEntry {
  collection: string;
  id: string;
  rev: string;
  updatedAt: number;
  deviceId: string;
  deleted: boolean;
  batchId: string;
}

export interface SyncManifestBatchMeta {
  batchId: string;
  deviceId: string;
  createdAt: number;
  recordCount: number;
}

export interface SyncManifest {
  format: typeof SYNC_MANIFEST_FORMAT;
  syncId: string;
  updatedAt: number;
  deviceId: string;
  encryption?: SyncEncryptionHeader | null;
  index: Record<string, SyncManifestIndexEntry>;
  batches: SyncManifestBatchMeta[];
}

export type SyncTransportKind =
  | 'archive-bundle'
  | 'webdav'
  | 'lan-direct'
  | 'r2-worker'
  | 'memory';

export interface SyncTransport {
  readonly kind: SyncTransportKind;
  readManifest(): Promise<SyncManifest | null>;
  writeManifest(manifest: SyncManifest): Promise<void>;
  readDeltaBatch(batchId: string): Promise<SyncDeltaBatch | null>;
  writeDeltaBatch(batch: SyncDeltaBatch): Promise<void>;
  hasBlob(hash: string): Promise<boolean>;
  readBlob(hash: string): Promise<Uint8Array | null>;
  writeBlob(hash: string, bytes: Uint8Array, mimeType?: string): Promise<void>;
}

export interface SyncScopeConfig {
  includeBooks: boolean;
  includeDrafts: boolean;
  includeModelProfiles: boolean;
  includeDeconstructionCache: boolean;
  eagerFetchCoversAndPreviews: boolean;
  eagerFetchLargeAssets: boolean;
}

export const DEFAULT_SYNC_SCOPE: SyncScopeConfig = {
  includeBooks: true,
  includeDrafts: true,
  includeModelProfiles: true,
  includeDeconstructionCache: true,
  eagerFetchCoversAndPreviews: true,
  eagerFetchLargeAssets: false,
};

export interface SyncConflictNotice {
  collection: string;
  originalId: string;
  forkedId: string;
  title: string;
  forkFromTurnIndex: number;
  reason: string;
}

export interface SyncRunReport {
  pushedRecords: number;
  pulledRecords: number;
  deletedRecords: number;
  forkedConflicts: SyncConflictNotice[];
  blobsUploaded: number;
  blobsDownloaded: number;
  blobsDeferred: number;
  strippedCredentialCount: number;
  batchId: string | null;
}

export interface SyncMetaRecord {
  collection: string;
  id: string;
  dirty: boolean;
  lastSyncedRev: string | null;
  lastSyncedAt: number | null;
  localUpdatedAt: number;
  deviceId: string;
}

export interface SyncTombstoneRecord {
  collection: string;
  id: string;
  deletedAt: number;
  baseRev: string | null;
  deviceId: string;
}

export interface SyncBlobIndexEntry {
  logicalPath: string;
  hash: string;
  size: number;
  mimeType?: string;
  kind: SyncBlobKind;
  presentLocally: boolean;
  updatedAt: number;
}
