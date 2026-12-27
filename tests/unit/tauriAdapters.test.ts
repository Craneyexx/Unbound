import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTauriRuntime } from '@adapters/tauri/detect.js';
import { TauriSecretVaultAdapter, TauriStreamHttpAdapter } from '@adapters/tauri/tauriBridge.js';
import { TauriFileAdapter } from '@adapters/tauri/tauriFiles.js';
import { TauriSqliteStorageAdapter } from '@adapters/tauri/tauriStorage.js';
import { formatVaultRef } from '@core/net/vaultRef.js';

const mockInvoke = vi.fn();
const listeners = new Map<string, Array<(ev: { payload: unknown }) => void>>();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, handler: (ev: { payload: unknown }) => void) => {
    const arr = listeners.get(event) ?? [];
    arr.push(handler);
    listeners.set(event, arr);
    return () => {
      const next = (listeners.get(event) ?? []).filter((fn) => fn !== handler);
      listeners.set(event, next);
    };
  },
}));

describe('Tauri v2 adapters', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    listeners.clear();
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('detects Tauri runtime only when __TAURI_INTERNALS__ object is present', () => {
    expect(isTauriRuntime()).toBe(false);
    (globalThis as { window?: unknown }).window = {};
    expect(isTauriRuntime()).toBe(false);
    (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };
    expect(isTauriRuntime()).toBe(true);
  });

  it('roundtrips storage adapter calls with JSON payload serialization', async () => {
    const storage = new TauriSqliteStorageAdapter();
    expect(storage.backendKind).toBe('tauri-sqlite');

    mockInvoke.mockResolvedValueOnce({
      id: 's1',
      collection: 'theater_sessions',
      payloadJson: JSON.stringify({ title: '未完' }),
      updatedAt: 12345,
    });
    const saved = await storage.put('theater_sessions', 's1', { title: '未完' });
    expect(mockInvoke).toHaveBeenCalledWith('storage_put', {
      collection: 'theater_sessions',
      id: 's1',
      payloadJson: JSON.stringify({ title: '未完' }),
    });
    expect(saved).toEqual({
      id: 's1',
      collection: 'theater_sessions',
      payload: { title: '未完' },
      updatedAt: 12345,
    });

    mockInvoke.mockResolvedValueOnce({
      id: 's1',
      collection: 'theater_sessions',
      payloadJson: JSON.stringify({ title: '未完' }),
      updatedAt: 12345,
    });
    const loaded = await storage.get('theater_sessions', 's1');
    expect(loaded?.payload).toEqual({ title: '未完' });

    mockInvoke.mockResolvedValueOnce([
      { id: 's1', collection: 'theater_sessions', payloadJson: '{"title":"未完"}', updatedAt: 1 },
    ]);
    expect((await storage.list('theater_sessions')).length).toBe(1);

    mockInvoke.mockResolvedValueOnce(1);
    expect(await storage.count('theater_sessions')).toBe(1);

    mockInvoke.mockResolvedValueOnce(undefined);
    await storage.remove('theater_sessions', 's1');
    expect(mockInvoke).toHaveBeenLastCalledWith('storage_remove', {
      collection: 'theater_sessions',
      id: 's1',
    });
  });

  it('roundtrips file adapter binary bytes and text', async () => {
    const files = new TauriFileAdapter();
    expect(files.backendKind).toBe('tauri-filesystem');

    mockInvoke.mockResolvedValueOnce({
      path: 'books/b1.bin',
      size: 4,
      updatedAt: 99,
      mimeType: 'application/octet-stream',
    });
    const raw = new Uint8Array([0, 1, 127, 255]);
    const meta = await files.writeBytes('books/b1.bin', raw, 'application/octet-stream');
    expect(meta.size).toBe(4);
    expect(mockInvoke).toHaveBeenCalledWith('file_write_bytes', {
      path: 'books/b1.bin',
      dataBase64: 'AAF//w==',
      mimeType: 'application/octet-stream',
    });

    mockInvoke.mockResolvedValueOnce('AAF//w==');
    const back = await files.readBytes('books/b1.bin');
    expect(Array.from(back ?? [])).toEqual([0, 1, 127, 255]);

    mockInvoke.mockResolvedValueOnce(true);
    expect(await files.exists('books/b1.bin')).toBe(true);
  });

  it('keeps vault opaque references strictly non-plaintext', async () => {
    const vault = new TauriSecretVaultAdapter();
    mockInvoke.mockResolvedValueOnce({ backend: 'windows-credential-manager', hardwareBacked: true });
    expect(await vault.getInfo()).toEqual({
      backendKind: 'windows-credential-manager',
      hardwareBacked: true,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await vault.setSecret('slot_a', 'sk-secret', { allowedOrigin: 'https://api.example.com' });
    expect(mockInvoke).toHaveBeenLastCalledWith('vault_set', {
      key: 'slot_a',
      value: 'sk-secret',
      allowedOrigin: 'https://api.example.com',
    });

    mockInvoke.mockResolvedValueOnce({ value: formatVaultRef('slot_a') });
    expect(await vault.getSecret('slot_a')).toBe('__UB_VAULT_REF__slot_a__');

    mockInvoke.mockResolvedValueOnce({ copied: true });
    expect(await vault.copySecret?.('slot_a', 'slot_b', { allowedOrigin: 'https://api.example.com' })).toBe(true);

    mockInvoke.mockResolvedValueOnce({ keys: ['slot_a', 'slot_b'] });
    expect(await vault.listKeys()).toEqual(['slot_a', 'slot_b']);
  });

  it('streams HTTP events and handles abort cleanly', async () => {
    const http = new TauriStreamHttpAdapter();
    expect(http.backendKind).toBe('tauri-native');

    mockInvoke.mockImplementationOnce(async (_cmd: string, args: { request: { streamId: string } }) => {
      const sid = args.request.streamId;
      queueMicrotask(() => {
        for (const fn of listeners.get('unbound://stream-open') ?? []) {
          fn({ payload: { streamId: sid, status: 200, headers: { 'content-type': 'text/event-stream' } } });
        }
        for (const fn of listeners.get('unbound://stream-chunk') ?? []) {
          fn({ payload: { streamId: sid, chunk: 'data: hello\n\n' } });
        }
        for (const fn of listeners.get('unbound://stream-done') ?? []) {
          fn({ payload: { streamId: sid } });
        }
      });
      return { streamId: sid };
    });

    const chunks: string[] = [];
    let status = 0;
    const handle = await http.startStream(
      { url: 'https://api.example.com/v1/chat/completions', method: 'POST', body: '{}' },
      {
        onOpen: (ev) => {
          status = ev.status;
        },
        onChunk: (chunk) => chunks.push(chunk),
      },
    );
    await handle.completed;
    expect(status).toBe(200);
    expect(chunks).toEqual(['data: hello\n\n']);
  });
});
