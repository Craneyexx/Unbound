/**
 * Core platform port abstractions.
 * Everything inside `src/core/` MUST stay pure TypeScript with zero React, DOM, or Capacitor imports.
 */

export type StorageBackendKind = 'capacitor-sqlite' | 'tauri-sqlite' | 'web-indexeddb' | 'memory';

export interface StorageRecord {
  id: string;
  collection: string;
  payload: Record<string, unknown>;
  updatedAt: number;
}

export interface StoragePort {
  readonly backendKind: StorageBackendKind;
  init(): Promise<void>;
  put(collection: string, id: string, payload: Record<string, unknown>): Promise<StorageRecord>;
  get(collection: string, id: string): Promise<StorageRecord | null>;
  list(collection: string): Promise<StorageRecord[]>;
  remove(collection: string, id: string): Promise<void>;
  count(collection: string): Promise<number>;
}

export type FileBackendKind = 'capacitor-filesystem' | 'tauri-filesystem' | 'web-indexeddb' | 'memory';

export interface FileEntryMeta {
  path: string;
  size: number;
  updatedAt: number;
  mimeType?: string;
}

export interface FilePort {
  readonly backendKind: FileBackendKind;
  init(): Promise<void>;
  writeBytes(path: string, data: Uint8Array, mimeType?: string): Promise<FileEntryMeta>;
  readBytes(path: string): Promise<Uint8Array | null>;
  writeText(path: string, text: string, mimeType?: string): Promise<FileEntryMeta>;
  readText(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
  list(prefix?: string): Promise<FileEntryMeta[]>;
}

export type StreamHttpBackendKind = 'capacitor-unbound-bridge' | 'tauri-native' | 'web-dev-proxy' | 'mock';

export type StreamHttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'MKCOL'
  | 'PROPFIND'
  | 'OPTIONS';

export interface StreamHttpRequest {
  url: string;
  method?: StreamHttpMethod;
  headers?: Record<string, string>;
  body?: string;
  /** Default `'utf8'` for JSON/XML/text; `'base64'` for binary uploads (e.g. WebDAV blobs). */
  requestEncoding?: 'utf8' | 'base64';
  /** Default `'utf8'` for text/SSE/JSON; `'base64'` for binary audio/media/blob endpoints. */
  responseEncoding?: 'utf8' | 'base64';
  timeoutMs?: number;
}

export interface StreamHttpOpenEvent {
  status: number;
  headers: Record<string, string>;
}

export interface StreamHttpCallbacks {
  onOpen?: (event: StreamHttpOpenEvent) => void;
  onChunk: (chunk: string) => void;
  onDone?: () => void;
  onError?: (error: Error) => void;
}

export interface StreamHttpHandle {
  readonly streamId: string;
  abort(): Promise<void>;
  readonly completed: Promise<void>;
}

export interface StreamHttpPort {
  readonly backendKind: StreamHttpBackendKind;
  startStream(request: StreamHttpRequest, callbacks: StreamHttpCallbacks): Promise<StreamHttpHandle>;
}

export type SecretVaultBackendKind =
  | 'ios-keychain'
  | 'android-keystore'
  | 'windows-credential-manager'
  | 'web-dev-isolated'
  | 'memory';

export interface SecretVaultInfo {
  backendKind: SecretVaultBackendKind;
  hardwareBacked: boolean;
  warning?: string;
}

export interface SecretVaultPort {
  getInfo(): Promise<SecretVaultInfo>;
  setSecret(key: string, value: string, options?: { allowedOrigin?: string | null }): Promise<void>;
  copySecret?(
    fromKey: string,
    toKey: string,
    options?: { allowedOrigin?: string | null },
  ): Promise<boolean>;
  getSecret(key: string): Promise<string | null>;
  deleteSecret(key: string): Promise<void>;
  listKeys(): Promise<string[]>;
}

export interface AppRuntimePorts {
  storage: StoragePort;
  files: FilePort;
  http: StreamHttpPort;
  vault: SecretVaultPort;
  syncTracker?: import('@core/sync/trackedStorage.js').TrackedStoragePort;
}
