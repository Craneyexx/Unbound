import { WebPlugin } from '@capacitor/core';
import type {
  NativeStreamRequest,
  NativeVaultInfo,
  UnboundBridgePlugin,
} from './definitions.js';



/**
 * Web fallback used in local browser development.
 * Routes cross-origin streams through Vite's same-origin `/__dev_proxy` middleware
 * so SSE streaming works identically without browser CORS blocks.
 */
export class UnboundBridgeWeb extends WebPlugin implements UnboundBridgePlugin {
  private readonly keys = new Map<string, string>();
  private readonly controllers = new Map<string, AbortController>();

  async startStream(options: NativeStreamRequest): Promise<{ streamId: string }> {
    const { streamId, url, method = 'GET', headers = {}, body } = options;
    const controller = new AbortController();
    this.controllers.set(streamId, controller);

    const isSameOrigin =
      typeof window !== 'undefined' &&
      new URL(url, window.location.href).origin === window.location.origin;

    const fetchUrl = isSameOrigin
      ? url
      : `/__dev_proxy?target=${encodeURIComponent(url)}`;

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
          body,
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
    return {
      backend: 'web-dev-isolated',
      hardwareBacked: false,
    };
  }

  async vaultSet(options: { key: string; value: string }): Promise<void> {
    this.keys.set(options.key, options.value);
  }
  async vaultGet(options: { key: string }) {
    return { value: this.keys.get(options.key) ?? null };
  }
  async vaultDelete(options: { key: string }) {
    this.keys.delete(options.key);
  }
  async vaultListKeys() {
    return { keys: Array.from(this.keys.keys()).sort() };
  }
}
