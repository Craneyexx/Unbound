import type {
  SecretVaultInfo,
  SecretVaultPort,
  StreamHttpCallbacks,
  StreamHttpHandle,
  StreamHttpPort,
  StreamHttpRequest,
} from '@core/ports/index.js';
import { tauriInvoke } from './detect.js';

interface PendingStream {
  callbacks: StreamHttpCallbacks;
  resolveDone: () => void;
  settled: boolean;
}

interface StreamOpenPayload {
  streamId: string;
  status: number;
  headers: Record<string, string>;
}

interface StreamChunkPayload {
  streamId: string;
  chunk: string;
}

interface StreamDonePayload {
  streamId: string;
}

interface StreamErrorPayload {
  streamId: string;
  message: string;
}

let streamSeq = 0;

export class TauriStreamHttpAdapter implements StreamHttpPort {
  readonly backendKind = 'tauri-native' as const;
  private readonly pending = new Map<string, PendingStream>();
  private listenersReady: Promise<void> | null = null;

  private ensureListeners(): Promise<void> {
    if (!this.listenersReady) {
      this.listenersReady = (async () => {
        const { listen } = await import('@tauri-apps/api/event');
        await listen<StreamOpenPayload>('unbound://stream-open', (ev) => {
          const entry = this.pending.get(ev.payload.streamId);
          entry?.callbacks.onOpen?.({
            status: ev.payload.status,
            headers: ev.payload.headers ?? {},
          });
        });
        await listen<StreamChunkPayload>('unbound://stream-chunk', (ev) => {
          const entry = this.pending.get(ev.payload.streamId);
          entry?.callbacks.onChunk(ev.payload.chunk);
        });
        await listen<StreamDonePayload>('unbound://stream-done', (ev) => {
          const entry = this.pending.get(ev.payload.streamId);
          if (!entry || entry.settled) return;
          entry.settled = true;
          this.pending.delete(ev.payload.streamId);
          entry.callbacks.onDone?.();
          entry.resolveDone();
        });
        await listen<StreamErrorPayload>('unbound://stream-error', (ev) => {
          const entry = this.pending.get(ev.payload.streamId);
          if (!entry || entry.settled) return;
          entry.settled = true;
          this.pending.delete(ev.payload.streamId);
          entry.callbacks.onError?.(new Error(ev.payload.message || 'Stream error'));
          entry.resolveDone();
        });
      })();
    }
    return this.listenersReady;
  }

  async startStream(
    request: StreamHttpRequest,
    callbacks: StreamHttpCallbacks,
  ): Promise<StreamHttpHandle> {
    await this.ensureListeners();
    streamSeq += 1;
    const streamId = `ub_tauri_stream_${Date.now()}_${streamSeq}`;

    let resolveDone!: () => void;
    const completed = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    this.pending.set(streamId, {
      callbacks,
      resolveDone,
      settled: false,
    });

    try {
      await tauriInvoke<{ streamId: string }>('http_start_stream', {
        request: {
          streamId,
          url: request.url,
          method: request.method ?? 'GET',
          headers: request.headers ?? {},
          body: request.body ?? null,
          requestEncoding: request.requestEncoding ?? 'utf8',
          responseEncoding: request.responseEncoding ?? 'utf8',
          timeoutMs: request.timeoutMs ?? 300_000,
        },
      });
    } catch (err) {
      const entry = this.pending.get(streamId);
      if (entry && !entry.settled) {
        entry.settled = true;
        this.pending.delete(streamId);
        const error = err instanceof Error ? err : new Error(String(err));
        entry.callbacks.onError?.(error);
        entry.resolveDone();
      }
    }

    return {
      streamId,
      completed,
      abort: async () => {
        const entry = this.pending.get(streamId);
        if (entry && !entry.settled) {
          entry.settled = true;
          this.pending.delete(streamId);
          entry.callbacks.onDone?.();
          entry.resolveDone();
        }
        try {
          await tauriInvoke<void>('http_abort_stream', { streamId });
        } catch {
          // Stream already finished; ignore abort error.
        }
      },
    };
  }
}

export class TauriSecretVaultAdapter implements SecretVaultPort {
  async getInfo(): Promise<SecretVaultInfo> {
    const info = await tauriInvoke<{ backend: 'windows-credential-manager'; hardwareBacked: boolean }>(
      'vault_info',
    );
    return {
      backendKind: info.backend,
      hardwareBacked: info.hardwareBacked,
    };
  }

  async setSecret(
    key: string,
    value: string,
    options?: { allowedOrigin?: string | null },
  ): Promise<void> {
    await tauriInvoke<void>('vault_set', {
      key,
      value,
      allowedOrigin: options?.allowedOrigin ?? null,
    });
  }

  async copySecret(
    fromKey: string,
    toKey: string,
    options?: { allowedOrigin?: string | null },
  ): Promise<boolean> {
    const res = await tauriInvoke<{ copied: boolean }>('vault_copy', {
      fromKey,
      toKey,
      allowedOrigin: options?.allowedOrigin ?? null,
    });
    return Boolean(res.copied);
  }

  async getSecret(key: string): Promise<string | null> {
    const res = await tauriInvoke<{ value: string | null }>('vault_get', { key });
    return res.value ?? null;
  }

  async deleteSecret(key: string): Promise<void> {
    await tauriInvoke<void>('vault_delete', { key });
  }

  async listKeys(): Promise<string[]> {
    const res = await tauriInvoke<{ keys: string[] }>('vault_list_keys');
    return res.keys ?? [];
  }
}
