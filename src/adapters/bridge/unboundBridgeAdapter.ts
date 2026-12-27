import { Capacitor } from '@capacitor/core';
import type {
  SecretVaultInfo,
  SecretVaultPort,
  StreamHttpCallbacks,
  StreamHttpHandle,
  StreamHttpPort,
  StreamHttpRequest,
} from '@core/ports/index.js';
import { UnboundBridge } from 'unbound-bridge';

interface PendingStream {
  callbacks: StreamHttpCallbacks;
  resolveDone: () => void;
  settled: boolean;
}

let streamSeq = 0;

export class UnboundBridgeStreamAdapter implements StreamHttpPort {
  readonly backendKind = Capacitor.isNativePlatform()
    ? ('capacitor-unbound-bridge' as const)
    : ('web-dev-proxy' as const);

  private readonly pending = new Map<string, PendingStream>();
  private listenersReady: Promise<void> | null = null;

  private ensureListeners(): Promise<void> {
    if (!this.listenersReady) {
      this.listenersReady = (async () => {
        await UnboundBridge.addListener('streamOpen', (ev) => {
          const entry = this.pending.get(ev.streamId);
          entry?.callbacks.onOpen?.({ status: ev.status, headers: ev.headers ?? {} });
        });
        await UnboundBridge.addListener('streamChunk', (ev) => {
          const entry = this.pending.get(ev.streamId);
          entry?.callbacks.onChunk(ev.chunk);
        });
        await UnboundBridge.addListener('streamDone', (ev) => {
          const entry = this.pending.get(ev.streamId);
          if (!entry || entry.settled) return;
          entry.settled = true;
          this.pending.delete(ev.streamId);
          entry.callbacks.onDone?.();
          entry.resolveDone();
        });
        await UnboundBridge.addListener('streamError', (ev) => {
          const entry = this.pending.get(ev.streamId);
          if (!entry || entry.settled) return;
          entry.settled = true;
          this.pending.delete(ev.streamId);
          entry.callbacks.onError?.(new Error(ev.message || 'Stream error'));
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
    const streamId = `ub_stream_${Date.now()}_${streamSeq}`;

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
      await UnboundBridge.startStream({
        streamId,
        url: request.url,
        method: request.method ?? 'GET',
        headers: request.headers ?? {},
        body: request.body,
        requestEncoding: request.requestEncoding,
        responseEncoding: request.responseEncoding,
        timeoutMs: request.timeoutMs,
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
          await UnboundBridge.abortStream({ streamId });
        } catch {
          // Stream already settled locally; ignore bridge cancel errors.
        }
      },
    };
  }
}

export class UnboundBridgeVaultAdapter implements SecretVaultPort {
  async getInfo(): Promise<SecretVaultInfo> {
    const info = await UnboundBridge.vaultInfo();
    return {
      backendKind: info.backend,
      hardwareBacked: info.hardwareBacked,
      warning: info.backend !== 'web-dev-isolated'
        ? undefined
        : info.hardwareBacked
          ? '当前为本机开发模式：密钥已采用 AES-256-GCM 加密保存于本机用户目录，刷新或重启均保留，真机安装后自动切换为 iOS Keychain / Android KeyStore。'
          : '当前为浏览器内存预览模式：密钥仅在页面内存，真机安装后将自动切换为 iOS Keychain / Android KeyStore。',
    };
  }

  async setSecret(
    key: string,
    value: string,
    options?: { allowedOrigin?: string | null },
  ): Promise<void> {
    await UnboundBridge.vaultSet({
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
    const res = await UnboundBridge.vaultCopy({
      fromKey,
      toKey,
      allowedOrigin: options?.allowedOrigin ?? null,
    });
    return Boolean(res.copied);
  }

  async getSecret(key: string): Promise<string | null> {
    const res = await UnboundBridge.vaultGet({ key });
    return res.value ?? null;
  }

  async deleteSecret(key: string): Promise<void> {
    await UnboundBridge.vaultDelete({ key });
  }

  async listKeys(): Promise<string[]> {
    const res = await UnboundBridge.vaultListKeys();
    return res.keys ?? [];
  }
}
