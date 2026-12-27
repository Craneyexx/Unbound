/**
 * Offline `.unbound` Backup Bundle Transport (`unbound.sync.manifest.v2` store-mode ZIP).
 * Reuses `simpleZip.ts` with SHA-256 content-addressed deduplication under `blobs/<sha256>`.
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero artificial business caps).
 */

import {
  createStoreZipBytes,
  isZipMagic,
  readStoreZipEntries,
  type ZipEntry,
} from '@core/archive/simpleZip.js';
import type { SyncEngine } from './syncEngine.js';
import {
  SYNC_DELTA_FORMAT,
  SYNC_MANIFEST_FORMAT,
  type SyncDeltaBatch,
  type SyncManifest,
  type SyncRunReport,
  type SyncTransport,
} from './types.js';

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8');
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export class ArchiveBundleTransport implements SyncTransport {
  readonly kind = 'archive-bundle' as const;
  private manifest: SyncManifest | null = null;
  private readonly batches = new Map<string, SyncDeltaBatch>();
  private readonly blobs = new Map<string, Uint8Array>();

  async readManifest(): Promise<SyncManifest | null> {
    return this.manifest ? (JSON.parse(JSON.stringify(this.manifest)) as SyncManifest) : null;
  }

  async writeManifest(manifest: SyncManifest): Promise<void> {
    this.manifest = JSON.parse(JSON.stringify(manifest)) as SyncManifest;
  }

  async readDeltaBatch(batchId: string): Promise<SyncDeltaBatch | null> {
    const batch = this.batches.get(batchId);
    return batch ? (JSON.parse(JSON.stringify(batch)) as SyncDeltaBatch) : null;
  }

  async writeDeltaBatch(batch: SyncDeltaBatch): Promise<void> {
    this.batches.set(batch.batchId, JSON.parse(JSON.stringify(batch)) as SyncDeltaBatch);
  }

  async hasBlob(hash: string): Promise<boolean> {
    return this.blobs.has(hash);
  }

  async readBlob(hash: string): Promise<Uint8Array | null> {
    const data = this.blobs.get(hash);
    return data ? new Uint8Array(data) : null;
  }

  async writeBlob(hash: string, bytes: Uint8Array): Promise<void> {
    if (!SHA256_RE.test(hash)) {
      throw new Error('无效的内容寻址哈希标识。');
    }
    this.blobs.set(hash, new Uint8Array(bytes));
  }

  toZipBytes(): Uint8Array {
    const entries: ZipEntry[] = [];
    if (!this.manifest) {
      throw new Error('同步备份包缺少 manifest.json 清单。');
    }
    entries.push({
      name: 'manifest.json',
      data: UTF8_ENCODER.encode(JSON.stringify(this.manifest, null, 2)),
    });
    for (const [batchId, batch] of this.batches.entries()) {
      entries.push({
        name: `batches/${batchId}.json`,
        data: UTF8_ENCODER.encode(JSON.stringify(batch)),
      });
    }
    for (const [hash, bytes] of this.blobs.entries()) {
      entries.push({
        name: `blobs/${hash}`,
        data: bytes,
      });
    }
    return createStoreZipBytes(entries);
  }

  static fromZipBytes(bytes: Uint8Array): ArchiveBundleTransport {
    if (!isZipMagic(bytes)) {
      throw new Error('不是有效的 .unbound 同步备份包。');
    }
    const entries = readStoreZipEntries(bytes);
    const transport = new ArchiveBundleTransport();
    let manifestFound = false;

    for (const entry of entries) {
      const name = entry.name.replace(/\\/g, '/');
      if (!name || name.startsWith('/') || name.includes('..') || name.includes('\0')) {
        throw new Error('备份包内包含不安全的文件路径，已拒绝导入。');
      }
      if (name === 'manifest.json') {
        const parsed = JSON.parse(UTF8_DECODER.decode(entry.data)) as SyncManifest;
        if (!parsed || parsed.format !== SYNC_MANIFEST_FORMAT || !parsed.index) {
          throw new Error('备份包清单格式无效或版本不受支持。');
        }
        transport.manifest = parsed;
        manifestFound = true;
      } else if (name.startsWith('batches/') && name.endsWith('.json')) {
        const id = name.slice('batches/'.length, -'.json'.length);
        if (!SAFE_SEGMENT_RE.test(id)) {
          throw new Error('备份包内批次标识无效。');
        }
        const parsed = JSON.parse(UTF8_DECODER.decode(entry.data)) as SyncDeltaBatch;
        if (!parsed || parsed.format !== SYNC_DELTA_FORMAT || !Array.isArray(parsed.records)) {
          throw new Error('备份包内增量批次格式无效。');
        }
        transport.batches.set(id, parsed);
      } else if (name.startsWith('blobs/')) {
        const hash = name.slice('blobs/'.length);
        if (!SHA256_RE.test(hash)) {
          throw new Error('备份包内内容块哈希路径无效。');
        }
        transport.blobs.set(hash, entry.data);
      }
    }

    if (!manifestFound || !transport.manifest) {
      throw new Error('备份包缺少 manifest.json 清单文件。');
    }
    return transport;
  }
}

/**
 * Fast probe to distinguish a v2 `.unbound` sync bundle from legacy `unbound.archive.v1` ZIPs.
 */
export function isUnboundBundleBytes(bytes: Uint8Array): boolean {
  if (!isZipMagic(bytes)) return false;
  try {
    const entries = readStoreZipEntries(bytes);
    const manifest = entries.find((e) => e.name === 'manifest.json');
    if (!manifest) return false;
    const parsed = JSON.parse(UTF8_DECODER.decode(manifest.data)) as { format?: unknown };
    return parsed?.format === SYNC_MANIFEST_FORMAT;
  } catch {
    return false;
  }
}

/**
 * Exports a full or incremental `.unbound` bundle containing all tracked collections
 * and deduplicated SHA-256 blobs (strictly zero API Keys).
 */
export async function exportUnboundBundle(
  engine: SyncEngine,
  options: { includeLargeAssets?: boolean; incrementalOnly?: boolean } = {},
): Promise<{ bytes: Uint8Array; report: SyncRunReport }> {
  const includeLarge = options.includeLargeAssets !== false;
  const fullSnapshot = !options.incrementalOnly;
  const transport = new ArchiveBundleTransport();
  const report = await engine.sync(transport, {
    mode: 'push-only',
    fullSnapshot,
    scope: {
      eagerFetchLargeAssets: includeLarge,
      eagerFetchCoversAndPreviews: true,
    },
  });
  if (!report.batchId) {
    const deviceId = await engine.storage.getDeviceId();
    await transport.writeManifest({
      format: SYNC_MANIFEST_FORMAT,
      syncId: `sync_empty_${Date.now().toString(36)}`,
      updatedAt: Date.now(),
      deviceId,
      encryption: null,
      index: {},
      batches: [],
    });
  }
  return { bytes: transport.toZipBytes(), report };
}

/**
 * Imports and merges an `.unbound` bundle through the unified `SyncEngine`.
 */
export async function importUnboundBundle(
  engine: SyncEngine,
  bytes: Uint8Array,
): Promise<SyncRunReport> {
  const transport = ArchiveBundleTransport.fromZipBytes(bytes);
  return engine.sync(transport, {
    mode: 'pull-only',
    scope: {
      eagerFetchLargeAssets: true,
      eagerFetchCoversAndPreviews: true,
    },
  });
}
