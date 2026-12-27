import { describe, expect, it, vi } from 'vitest';
import {
  chatProfiles,
  ModelProfileStore,
  vaultKeyForProfile,
  type ModelProfile,
  type RoutePurpose,
} from '@core/ai/modelProfiles.js';
import { streamWithFallbackRouting } from '@core/ai/client.js';
import type {
  SecretVaultPort,
  StoragePort,
  StorageRecord,
  StreamHttpCallbacks,
  StreamHttpPort,
  StreamHttpRequest,
} from '@core/ports/index.js';
import { resolveCinemaImageProfile } from '@core/theater/cinemaDirector.js';

function route(id: string, purpose?: RoutePurpose): ModelProfile {
  return {
    id,
    ...(purpose && { purpose }),
    label: id,
    provider: 'openai',
    baseUrl: 'https://' + id + '.invalid/v1',
    model: id,
    approvedCleartextBaseUrl: null,
    enabled: true,
    priority: 0,
    updatedAt: 1,
  };
}

// Keep metadata and secrets in distinct stores. The simulated native failure
// can occur before the write, or after persistence but before the bridge reply.
function setup() {
  const rows = new Map<string, StorageRecord>();
  const secrets = new Map<string, string>();
  const failure = { at: '' };
  const storage: StoragePort = {
    backendKind: 'memory',
    async init() {},
    async put(collection, id, payload) {
      if (failure.at === 'metadata') throw new Error('metadata failed');
      const row = { collection, id, payload, updatedAt: Date.now() };
      rows.set(collection + '/' + id, row);
      if (failure.at === 'reply') throw new Error('reply lost');
      return row;
    },
    async get(collection, id) {
      return rows.get(collection + '/' + id) ?? null;
    },
    async list(collection) {
      return [...rows.values()].filter((row) => row.collection === collection);
    },
    async count(collection) {
      return (await this.list(collection)).length;
    },
    async remove(collection, id) {
      rows.delete(collection + '/' + id);
    },
  };
  const vault: SecretVaultPort = {
    async getInfo() {
      return { backendKind: 'memory', hardwareBacked: false };
    },
    async getSecret(key) {
      return secrets.get(key) ?? null;
    },
    async setSecret(key, value) {
      if (failure.at === 'vault') throw new Error('vault failed');
      secrets.set(key, value);
    },
    async deleteSecret(key) {
      secrets.delete(key);
    },
    async listKeys() {
      return [...secrets.keys()];
    },
  };
  const reopen = () => new ModelProfileStore(storage, vault);
  return { store: reopen(), reopen, storage, secrets, failure };
}

describe('Stage 4 · durable route settings and vault isolation', () => {
  it('opens old profiles and upgrades them without exposing secrets or orphaning a legacy key', async () => {
    const { store, storage, secrets, reopen } = setup();
    const legacy = route('legacy');
    await storage.put('model_profiles', legacy.id, { ...legacy });
    secrets.set(vaultKeyForProfile(legacy.id), 'legacy-secret');
    expect(chatProfiles(await store.listProfiles())).toEqual([legacy]);
    expect(await store.getProfileApiKey(legacy.id, legacy)).toBe('legacy-secret');
    const edited = await store.saveProfile({ ...legacy, label: '文字', keepExistingKey: true });
    expect(edited.purpose).toBe('chat');
    expect(await reopen().getProfileApiKey(legacy.id, edited)).toBe('legacy-secret');
    await store.saveProfile({ ...edited, apiKey: 'next-secret' });
    expect([...secrets.values()]).toEqual(['next-secret']);
    expect(JSON.stringify(await storage.list('model_profiles'))).not.toContain('secret');
    expect(JSON.stringify(await store.listProfiles())).not.toMatch(/secret|slot|apiKey/);
    await store.deleteProfile(legacy.id);
    expect(await reopen().listProfiles()).toEqual([]);
    expect(secrets.size).toBe(0);
  });

  it('keeps three independent credentials and never enables an embedding profile on save', async () => {
    const { store, reopen, secrets } = setup();
    const profiles = [route('text'), route('picture', 'image'), route('semantic', 'embedding')];
    for (const p of profiles) {
      await store.saveProfile({ ...p, baseUrl: profiles[0].baseUrl, apiKey: 'test-' + p.id });
    }
    expect((await store.listProfiles()).find((p) => p.id === 'semantic')?.enabled).toBe(false);
    await store.setEnabled('semantic', true);
    const all = await reopen().listProfiles();
    expect(chatProfiles(all).map((r) => r.id)).toEqual(['text']);
    for (const p of all) expect(await store.getProfileApiKey(p.id, p)).toBe('test-' + p.id);
    expect(secrets.size).toBe(3);
  });

  it('serializes competing embedding permissions and revokes permission on every edit', async () => {
    const { store, reopen } = setup();
    await store.saveProfile(route('a', 'embedding'));
    await store.saveProfile(route('b', 'embedding'));
    await Promise.all([store.setEnabled('a', true), store.setEnabled('b', true)]);
    const enabled = (await reopen().listProfiles()).filter((p) => p.enabled);
    expect(enabled.map((p) => p.id)).toEqual(['b']);
    await store.saveProfile({ ...enabled[0], model: 'new-model' });
    expect((await reopen().listProfiles()).every((p) => !p.enabled)).toBe(true);
    await expect(store.getProfileApiKey('b', enabled[0])).rejects.toThrow();
  });

  it('requires fresh HTTP approval for a different path, even on the same host and port', async () => {
    const { store, reopen } = setup();
    const baseUrl = 'http://127.0.0.1:5050/a';
    const profile = { ...route('lan'), baseUrl, approvedCleartextBaseUrl: baseUrl };
    await store.saveProfile({ ...profile, apiKey: 'local-secret' });
    const changed = { ...profile, baseUrl: 'http://127.0.0.1:5050/b', keepExistingKey: true };
    await expect(store.saveProfile(changed)).rejects.toThrow(/明文/);
    expect(await reopen().getProfileApiKey('lan')).toBe('local-secret');
    const inactive = await store.saveProfile({ ...changed, enabled: false });
    expect(inactive.approvedCleartextBaseUrl).toBeNull();
    expect(await reopen().getProfileApiKey('lan')).toBeNull();
    await expect(store.setEnabled('lan', true)).rejects.toThrow(/明文/);
    await store.saveProfile({ ...changed, approvedCleartextBaseUrl: changed.baseUrl });
    expect((await store.listProfiles())[0]).toMatchObject({
      enabled: true,
      baseUrl: changed.baseUrl,
    });
    expect(await store.getProfileApiKey('lan')).toBeNull();
  });

  it.each([
    { baseUrl: 'https://other.invalid/v1' },
    { provider: 'gemini' as const },
    { purpose: 'image' as const },
    { purpose: 'embedding' as const },
  ])('does not carry credentials across a route identity change %o', async (patch) => {
    const { store, secrets } = setup();
    const old = await store.saveProfile({ ...route('a'), apiKey: 'local-secret' });
    await store.saveProfile({ ...old, ...patch, keepExistingKey: true });
    expect(secrets.size).toBe(0);
    expect(await store.getProfileApiKey(old.id)).toBeNull();
    await expect(store.getProfileApiKey(old.id, old)).rejects.toThrow();
  });

  it.each(['metadata', 'vault'])(
    'preserves the previous endpoint and key on %s failure',
    async (step) => {
      const { store, reopen, secrets, failure } = setup();
      const previous = await store.saveProfile({ ...route('a'), apiKey: 'local-secret' });
      failure.at = step;
      await expect(
        store.saveProfile({
          ...previous,
          baseUrl: 'https://other.invalid/v1',
          apiKey: 'new-secret',
        }),
      ).rejects.toThrow();
      expect(await reopen().listProfiles()).toEqual([previous]);
      expect(await reopen().getProfileApiKey('a', previous)).toBe('local-secret');
      expect([...secrets.values()]).toEqual(['local-secret']);
    },
  );

  it('does not delete a newly committed credential if only the bridge reply was lost', async () => {
    const { store, reopen, failure } = setup();
    const previous = await store.saveProfile({ ...route('a'), apiKey: 'local-secret' });
    failure.at = 'reply';
    await store
      .saveProfile({
        ...previous,
        baseUrl: 'https://other.invalid/v1',
        apiKey: 'new-secret',
      })
      .catch(() => undefined);
    const [record] = await reopen().listProfiles();
    expect(record.baseUrl).toBe('https://other.invalid/v1');
    expect(await reopen().getProfileApiKey('a', record)).toBe('new-secret');
    await expect(store.getProfileApiKey('a', previous)).rejects.toThrow();
  });

  it('reorders atomically without rewriting secrets and rejects duplicate or unknown ids', async () => {
    const { store, reopen, secrets, failure } = setup();
    for (const id of ['first', 'second', 'third']) {
      await store.saveProfile({ ...route(id), apiKey: 'secret-' + id });
    }
    const keys = [...secrets.entries()];
    const order = ['third', 'first', 'second'];
    await store.reorder(order);
    expect((await reopen().listProfiles()).map((p) => [p.id, p.priority])).toEqual(
      order.map((id, index) => [id, index]),
    );
    await expect(store.reorder(['first', 'first'])).rejects.toThrow();
    await expect(store.reorder(['missing'])).rejects.toThrow();
    failure.at = 'metadata';
    await expect(store.reorder([...order].reverse())).rejects.toThrow();
    expect((await reopen().listProfiles()).map((p) => p.id)).toEqual(order);
    expect([...secrets.entries()]).toEqual(keys);
  });

  it('persists independent opt-ins while automatic fallback, people extraction, and chronicler start disabled', async () => {
    const { store, reopen } = setup();
    expect(await store.getAssistance()).toEqual({
      people: false,
      recap: true,
      fallback: false,
      chronicle: false,
    });
    const desired = { people: true, recap: false, fallback: true, chronicle: true };
    await store.saveAssistance(desired);
    expect(await reopen().getAssistance()).toEqual(desired);
  });
});

describe('Stage 4 · independent camera routing', () => {
  const text = route('text');
  const picture = route('image', 'image');
  const vector = route('semantic', 'embedding');
  const standby = route('second-image', 'image');
  it('prefers dedicated image routes by order, honors an explicit binding and preserves legacy selection', () => {
    const profiles = [text, vector, picture, standby];
    expect(resolveCinemaImageProfile(profiles, null)).toEqual(picture);
    expect(resolveCinemaImageProfile(profiles, standby.id)).toEqual(standby);
    expect(resolveCinemaImageProfile([text, vector], null)).toEqual(text);
    expect(resolveCinemaImageProfile(profiles, text.id)).toEqual(text);
  });
  it('does not leak image requests to embeddings, missing bindings, disabled routes or unsupported providers', () => {
    const profiles = [text, vector, { ...picture, enabled: false }];
    for (const id of [null, vector.id, picture.id, 'missing']) {
      expect(resolveCinemaImageProfile(profiles, id)).toBeNull();
    }
    expect(resolveCinemaImageProfile([{ ...text, provider: 'gemini' }], text.id)).toBeNull();
    expect(resolveCinemaImageProfile([{ ...picture, model: ' ' }], null)).toBeNull();
  });
});

async function send(reject: (callbacks: StreamHttpCallbacks) => void) {
  const requests: StreamHttpRequest[] = [];
  const callbacks = {
    fallbackOnHttpRejectionOnly: true,
    onDelta: vi.fn(),
    onComplete: vi.fn(),
    onError: vi.fn(),
    onRouteFallback: vi.fn(),
  };
  const http: StreamHttpPort = {
    backendKind: 'mock',
    async startStream(request, stream) {
      requests.push(request);
      if (requests.length === 1) reject(stream);
      else {
        stream.onOpen?.({ status: 200, headers: {} });
        stream.onChunk('data: {"choices":[{"delta":{"content":"备用回复"}}]}\n\n');
        stream.onDone?.();
      }
      return { streamId: 'test', abort: async () => {}, completed: Promise.resolve() };
    },
  };
  const routes = [
    route('semantic', 'embedding'),
    route('primary'),
    route('image', 'image'),
    { ...route('disabled'), enabled: false },
    route('backup', 'chat'),
  ];
  await streamWithFallbackRouting(
    http,
    routes.map((profile) => ({ profile, apiKey: 'test-' + profile.id })),
    [{ role: 'user', content: '在吗' }],
    undefined,
    undefined,
    callbacks,
  ).completed;
  return { requests, ...callbacks };
}

describe('Stage 4 · fallback only on verified HTTP rejection', () => {
  it.each([429, 500, 503, 599])('uses only the next chat route for HTTP %i', async (status) => {
    const run = await send((s) => {
      s.onOpen?.({ status, headers: {} });
      s.onChunk('private error body');
      s.onDone?.();
    });
    expect(run.requests.map((r) => [r.url, r.headers?.Authorization])).toEqual([
      ['https://primary.invalid/v1/chat/completions', 'Bearer test-primary'],
      ['https://backup.invalid/v1/chat/completions', 'Bearer test-backup'],
    ]);
    expect(run.onRouteFallback).toHaveBeenCalledTimes(1);
    expect(run.onRouteFallback.mock.calls[0][2]).not.toContain('private');
    expect(run.onComplete).toHaveBeenCalledTimes(1);
    expect(run.onError).not.toHaveBeenCalled();
  });
  it.each([200, 302, 400, 401, 403, 404, 408])('does not switch on HTTP %i', async (status) => {
    const run = await send((s) => {
      s.onOpen?.({ status, headers: {} });
      s.onDone?.();
    });
    expect(run.requests).toHaveLength(1);
    expect(run.onRouteFallback).not.toHaveBeenCalled();
    expect(run.onError).toHaveBeenCalledTimes(1);
  });
  it.each(['timeout', 'HTTP 503，模型服务返回错误状态。'])(
    'does not infer status or replay an ambiguous transport failure from %s',
    async (message) => {
      const run = await send((s) => s.onError?.(new Error(message)));
      expect(run.requests).toHaveLength(1);
      expect(run.onRouteFallback).not.toHaveBeenCalled();
      expect(run.onError).toHaveBeenCalledTimes(1);
    },
  );
});
