import { describe, expect, it, vi } from 'vitest';

const listeners = new Map<string, (ev: any) => void>();
const startStreamMock = vi.fn(async (_opts: unknown) => ({ streamId: 'mock' }));
const abortStreamMock = vi.fn(async (_opts: unknown) => undefined);

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('unbound-bridge', () => ({
  UnboundBridge: {
    addListener: vi.fn(async (eventName: string, handler: (ev: any) => void) => {
      listeners.set(eventName, handler);
      return { remove: async () => undefined };
    }),
    startStream: (opts: unknown) => startStreamMock(opts),
    abortStream: (opts: unknown) => abortStreamMock(opts),
  },
}));

import { UnboundBridgeStreamAdapter } from '../../src/adapters/bridge/unboundBridgeAdapter.js';

describe('Batch A P0 bridge abort settlement', () => {
  it('settles completed immediately on abort even if native emits no streamDone', async () => {
    listeners.clear();
    startStreamMock.mockClear();
    abortStreamMock.mockClear();

    const adapter = new UnboundBridgeStreamAdapter();
    let doneCount = 0;
    const handle = await adapter.startStream(
      { url: 'http://127.0.0.1:9999/v1/chat/completions', method: 'POST', body: '{}' },
      {
        onChunk: () => undefined,
        onDone: () => {
          doneCount += 1;
        },
      },
    );

    await handle.abort();
    await Promise.race([
      handle.completed,
      new Promise((_, reject) => setTimeout(() => reject(new Error('completed hung')), 200)),
    ]);

    expect(doneCount).toBe(1);
    expect(abortStreamMock).toHaveBeenCalledWith({ streamId: handle.streamId });

    // A late streamDone from native must not invoke onDone twice.
    listeners.get('streamDone')?.({ streamId: handle.streamId });
    expect(doneCount).toBe(1);
  });
});
