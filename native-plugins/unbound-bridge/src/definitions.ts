import type { PluginListenerHandle } from '@capacitor/core';

export interface NativeStreamRequest {
  streamId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  requestEncoding?: 'utf8' | 'base64';
  responseEncoding?: 'utf8' | 'base64';
  timeoutMs?: number;
}

export interface NativeStreamOpenEvent {
  streamId: string;
  status: number;
  headers: Record<string, string>;
}

export interface NativeStreamChunkEvent {
  streamId: string;
  chunk: string;
}

export interface NativeStreamDoneEvent {
  streamId: string;
}

export interface NativeStreamErrorEvent {
  streamId: string;
  message: string;
}

export interface NativeVaultInfo {
  backend: 'ios-keychain' | 'android-keystore' | 'web-dev-isolated';
  hardwareBacked: boolean;
}

export interface UnboundBridgePlugin {
  startStream(options: NativeStreamRequest): Promise<{ streamId: string }>;
  abortStream(options: { streamId: string }): Promise<void>;
  exportCopy?(options: { token: string; name: string; mime: string }): Promise<{ saved: boolean }>;
  vaultInfo(): Promise<NativeVaultInfo>;
  vaultSet(options: {
    key: string;
    value: string;
    allowedOrigin?: string | null;
  }): Promise<void>;
  vaultCopy(options: {
    fromKey: string;
    toKey: string;
    allowedOrigin?: string | null;
  }): Promise<{ copied: boolean }>;
  vaultGet(options: { key: string }): Promise<{ value: string | null }>;
  vaultDelete(options: { key: string }): Promise<void>;
  vaultListKeys(): Promise<{ keys: string[] }>;

  addListener(
    eventName: 'streamOpen',
    listenerFunc: (event: NativeStreamOpenEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'streamChunk',
    listenerFunc: (event: NativeStreamChunkEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'streamDone',
    listenerFunc: (event: NativeStreamDoneEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'streamError',
    listenerFunc: (event: NativeStreamErrorEvent) => void,
  ): Promise<PluginListenerHandle>;
}
