import type { FileEntryMeta, FilePort } from '@core/ports/index.js';
import { tauriInvoke } from './detect.js';

interface FileEntryMetaDto {
  path: string;
  size: number;
  updatedAt: number;
  mimeType?: string | null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toMeta(dto: FileEntryMetaDto): FileEntryMeta {
  return {
    path: dto.path,
    size: Number(dto.size),
    updatedAt: Number(dto.updatedAt),
    ...(dto.mimeType ? { mimeType: dto.mimeType } : {}),
  };
}

export class TauriFileAdapter implements FilePort {
  readonly backendKind = 'tauri-filesystem' as const;

  async init(): Promise<void> {
    // Files root directory is prepared during Tauri app setup.
  }

  async writeBytes(path: string, data: Uint8Array, mimeType?: string): Promise<FileEntryMeta> {
    const dto = await tauriInvoke<FileEntryMetaDto>('file_write_bytes', {
      path,
      dataBase64: bytesToBase64(data),
      mimeType: mimeType ?? null,
    });
    return toMeta(dto);
  }

  async readBytes(path: string): Promise<Uint8Array | null> {
    const base64 = await tauriInvoke<string | null>('file_read_bytes', { path });
    return typeof base64 === 'string' ? base64ToBytes(base64) : null;
  }

  async writeText(
    path: string,
    text: string,
    mimeType = 'text/plain; charset=utf-8',
  ): Promise<FileEntryMeta> {
    const dto = await tauriInvoke<FileEntryMetaDto>('file_write_text', {
      path,
      text,
      mimeType,
    });
    return toMeta(dto);
  }

  async readText(path: string): Promise<string | null> {
    const text = await tauriInvoke<string | null>('file_read_text', { path });
    return typeof text === 'string' ? text : null;
  }

  async exists(path: string): Promise<boolean> {
    return Boolean(await tauriInvoke<boolean>('file_exists', { path }));
  }

  async remove(path: string): Promise<void> {
    await tauriInvoke<void>('file_remove', { path });
  }

  async list(prefix = ''): Promise<FileEntryMeta[]> {
    const rows = await tauriInvoke<FileEntryMetaDto[]>('file_list', { prefix });
    return rows.map(toMeta);
  }
}

export async function tauriExportCopy(blob: Blob, name: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type.split(';')[0] || 'application/octet-stream';
  const result = await tauriInvoke<{ saved: boolean }>('file_export_dialog', {
    name,
    dataBase64: bytesToBase64(bytes),
    mime,
  });
  return result.saved ? '已保存副本' : '已取消保存';
}
