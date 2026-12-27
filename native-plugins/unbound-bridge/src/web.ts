import { WebPlugin } from '@capacitor/core';
import type {
  NativeStreamRequest,
  NativeVaultInfo,
  UnboundBridgePlugin,
} from './definitions.js';

/**
 * Web fallback used in local browser development.
 * Routes cross-origin streams through Vite's same-origin `/__dev_proxy` middleware
 * so SSE streaming works identically without browser CORS blocks, and persists
 * dev-only credentials inside Vite's loopback AES-256-GCM `/__dev_vault` when
 * running under `npm run dev` (never using localStorage, and falling back to
 * isolated in-memory Map in `vite preview` / Playwright tests).
 */
export class UnboundBridgeWeb extends WebPlugin implements UnboundBridgePlugin {
  private readonly keys = new Map<string, string>();
  private readonly controllers = new Map<string, AbortController>();
  private devVaultAvailable: boolean | null = null;

  private async callDevVault<T>(payload: Record<string, unknown>): Promise<T | null> {
    if (
      this.devVaultAvailable === false ||
      typeof window === 'undefined' ||
      (window as unknown as { __UNBOUND_DEV_VAULT__?: boolean }).__UNBOUND_DEV_VAULT__ !== true
    ) {
      return null;
    }
    try {
      const res = await fetch('/__dev_vault', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Unbound-Dev-Vault': '1',
        },
        body: JSON.stringify(payload),
        credentials: 'omit',
      });
      if (!res.ok) {
        if (res.status === 404 || res.status === 403) this.devVaultAvailable = false;
        return null;
      }
      this.devVaultAvailable = true;
      return (await res.json()) as T;
    } catch {
      this.devVaultAvailable = false;
      return null;
    }
  }

  async startStream(options: NativeStreamRequest): Promise<{ streamId: string }> {
    const { streamId, url, method = 'GET', headers = {}, body, requestEncoding = 'utf8' } = options;
    const controller = new AbortController();
    this.controllers.set(streamId, controller);

    const isSameOrigin =
      typeof window !== 'undefined' &&
      new URL(url, window.location.href).origin === window.location.origin;

    const fetchUrl = isSameOrigin
      ? url
      : `/__dev_proxy?target=${encodeURIComponent(url)}`;

    let fetchBody: BodyInit | undefined;
    if (body !== undefined && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
      if (requestEncoding === 'base64') {
        const binary = atob(body);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        fetchBody = bytes;
      } else {
        fetchBody = body;
      }
    }

    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs ?? 300_000);
    void (async () => {
      try {
        const response = await fetch(fetchUrl, {
          method,
          headers,
          body: fetchBody,
          signal: controller.signal,
          redirect: 'error',
          credentials: 'omit',
        });

        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key.toLowerCase()] = value;
        });

        this.notifyListeners('streamOpen', {
          streamId,
          status: response.status,
          headers: responseHeaders,
        });

        if (options.responseEncoding === 'base64') {
          const buf = new Uint8Array(await response.arrayBuffer());
          if (buf.byteLength > 0) {
            const CHUNK = 24576; // multiple of 3 so concatenated base64 chunks remain valid
            for (let offset = 0; offset < buf.byteLength; offset += CHUNK) {
              const slice = buf.subarray(offset, Math.min(offset + CHUNK, buf.byteLength));
              let binary = '';
              for (let i = 0; i < slice.length; i += 1) {
                binary += String.fromCharCode(slice[i]);
              }
              this.notifyListeners('streamChunk', { streamId, chunk: btoa(binary) });
            }
          }
          this.notifyListeners('streamDone', { streamId });
          return;
        }

        if (!response.body) {
          const text = await response.text();
          if (text) {
            this.notifyListeners('streamChunk', { streamId, chunk: text });
          }
          this.notifyListeners('streamDone', { streamId });
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            const chunk = decoder.decode(value, { stream: true });
            if (chunk) {
              this.notifyListeners('streamChunk', { streamId, chunk });
            }
          }
        }

        const tail = decoder.decode();
        if (tail) {
          this.notifyListeners('streamChunk', { streamId, chunk: tail });
        }

        this.notifyListeners('streamDone', { streamId });
      } catch (err) {
        if (timedOut) {
          this.notifyListeners('streamError', { streamId, message: '请求超时' });
        } else if (controller.signal.aborted) {
          this.notifyListeners('streamDone', { streamId });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          this.notifyListeners('streamError', { streamId, message });
        }
      } finally {
        clearTimeout(timer);
        this.controllers.delete(streamId);
      }
    })();

    return { streamId };
  }

  async abortStream(options: { streamId: string }): Promise<void> {
    const controller = this.controllers.get(options.streamId);
    if (controller) {
      controller.abort();
      this.controllers.delete(options.streamId);
    }
  }

  async vaultInfo(): Promise<NativeVaultInfo> {
    const ping = await this.callDevVault<{ persistent?: boolean }>({ action: 'ping' });
    return {
      backend: 'web-dev-isolated',
      hardwareBacked: Boolean(ping?.persistent),
    };
  }

  async vaultSet(options: {
    key: string;
    value: string;
    allowedOrigin?: string | null;
  }): Promise<void> {
    const remote = await this.callDevVault<{ ok?: boolean }>({
      action: 'set',
      key: options.key,
      value: options.value,
      allowedOrigin: options.allowedOrigin ?? null,
    });
    if (!remote) {
      this.keys.set(options.key, options.value);
    } else {
      // Never retain plaintext in browser memory when dev vault persists it server-side.
      this.keys.delete(options.key);
    }
  }
  async vaultCopy(options: {
    fromKey: string;
    toKey: string;
    allowedOrigin?: string | null;
  }): Promise<{ copied: boolean }> {
    const remote = await this.callDevVault<{ copied?: boolean }>({
      action: 'copy',
      fromKey: options.fromKey,
      toKey: options.toKey,
      allowedOrigin: options.allowedOrigin ?? null,
    });
    if (remote) {
      return { copied: Boolean(remote.copied) };
    }
    const existing = this.keys.get(options.fromKey);
    if (existing === undefined) return { copied: false };
    this.keys.set(options.toKey, existing);
    return { copied: true };
  }
  async vaultGet(options: { key: string }) {
    const remote = await this.callDevVault<{ value: string | null }>({
      action: 'get',
      key: options.key,
    });
    if (remote) {
      return { value: remote.value };
    }
    return { value: this.keys.get(options.key) ?? null };
  }
  async vaultDelete(options: { key: string }): Promise<void> {
    this.keys.delete(options.key);
    await this.callDevVault({ action: 'delete', key: options.key });
  }
  async vaultListKeys() {
    const remote = await this.callDevVault<{ keys: string[] }>({ action: 'list' });
    if (remote && Array.isArray(remote.keys)) {
      return { keys: remote.keys };
    }
    return { keys: Array.from(this.keys.keys()).sort() };
  }
}
