import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import { tauriInvoke } from './detect.js';

interface StorageRecordDto {
  id: string;
  collection: string;
  payloadJson: string;
  updatedAt: number;
}

function toRecord(dto: StorageRecordDto): StorageRecord {
  return {
    id: dto.id,
    collection: dto.collection,
    payload: JSON.parse(dto.payloadJson) as Record<string, unknown>,
    updatedAt: Number(dto.updatedAt),
  };
}

export class TauriSqliteStorageAdapter implements StoragePort {
  readonly backendKind = 'tauri-sqlite' as const;

  async init(): Promise<void> {
    // Database is opened during Tauri app setup.
  }

  async put(
    collection: string,
    id: string,
    payload: Record<string, unknown>,
  ): Promise<StorageRecord> {
    const dto = await tauriInvoke<StorageRecordDto>('storage_put', {
      collection,
      id,
      payloadJson: JSON.stringify(payload),
    });
    return {
      id: dto.id,
      collection: dto.collection,
      payload,
      updatedAt: Number(dto.updatedAt),
    };
  }

  async get(collection: string, id: string): Promise<StorageRecord | null> {
    const dto = await tauriInvoke<StorageRecordDto | null>('storage_get', {
      collection,
      id,
    });
    return dto ? toRecord(dto) : null;
  }

  async list(collection: string): Promise<StorageRecord[]> {
    const rows = await tauriInvoke<StorageRecordDto[]>('storage_list', {
      collection,
    });
    return rows.map(toRecord);
  }

  async remove(collection: string, id: string): Promise<void> {
    await tauriInvoke<void>('storage_remove', { collection, id });
  }

  async count(collection: string): Promise<number> {
    const cnt = await tauriInvoke<number>('storage_count', { collection });
    return Number(cnt ?? 0);
  }
}
