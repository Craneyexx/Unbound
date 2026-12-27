import { describe, expect, it, vi } from 'vitest';
import { ModelProfileStore } from '../../src/core/ai/modelProfiles.js';
import {
  decodeVaultRecord,
  encodeVaultRecord,
  formatVaultRef,
  normalizeVaultOrigin,
  parseVaultRef,
  resolveHeaderVaultRefs,
} from '../../src/core/net/vaultRef.js';
import type { SecretVaultPort, StoragePort, StorageRecord } from '../../src/core/ports/index.js';

function makeMemoryStorage(): StoragePort {
  const map = new Map<string, StorageRecord>();
  return {
    backendKind: 'memory',
    async init() {},
    async put(collection, id, payload) {
      const rec: StorageRecord = { id, collection, payload, updatedAt: Date.now() };
      map.set(`${collection}:${id}`, rec);
      return rec;
    },
    async get(collection, id) {
      return map.get(`${collection}:${id}`) ?? null;
    },
    async list(collection) {
      return Array.from(map.values()).filter((r) => r.collection === collection);
    },
    async remove(collection, id) {
      map.delete(`${collection}:${id}`);
    },
    async count(collection) {
      return (await this.list(collection)).length;
    },
  };
}

describe('Opaque Vault References & Origin-Bound Header Injection', () => {
  it('formats and parses opaque credential reference tokens cleanly', () => {
    const slot = 'model_profile:main:12345:abc';
    const ref = formatVaultRef(slot);
    expect(ref).toBe('__UB_VAULT_REF__model_profile:main:12345:abc__');
    expect(parseVaultRef(ref)).toBe(slot);
    expect(parseVaultRef('__UB_VAULT_REF____')).toBeNull();
    expect(parseVaultRef('sk-plain-key')).toBeNull();
  });

  it('normalizes HTTP/HTTPS origins and strips default ports', () => {
    expect(normalizeVaultOrigin('https://api.example.com:443/v1/chat/completions')).toBe(
      'https://api.example.com',
    );
    expect(normalizeVaultOrigin('HTTP://192.168.1.10:80/v1')).toBe('http://192.168.1.10');
    expect(normalizeVaultOrigin('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434');
    expect(normalizeVaultOrigin('ftp://files.example.com')).toBeNull();
    expect(normalizeVaultOrigin('not-a-url')).toBeNull();
  });

  it('encodes/decodes v1 origin-bound records and supports legacy plaintext entries', () => {
    const encoded = encodeVaultRecord('sk-real-secret-999', 'https://api.openai.com/v1');
    expect(decodeVaultRecord(encoded)).toEqual({
      value: 'sk-real-secret-999',
      allowedOrigin: 'https://api.openai.com',
    });

    const legacy = decodeVaultRecord('sk-legacy-plain');
    expect(legacy).toEqual({
      value: 'sk-legacy-plain',
      allowedOrigin: null,
    });
  });

  it('allows matching origins and strictly blocks mismatched origins and unknown refs', () => {
    const store = new Map<string, string>([
      ['slot_ok', encodeVaultRecord('sk-secret-xyz', 'https://api.openai.com/v1')],
      ['slot_legacy', 'sk-legacy-free'],
    ]);
    const lookup = (k: string) => {
      const raw = store.get(k);
      return raw ? decodeVaultRecord(raw) : null;
    };

    const allowed = resolveHeaderVaultRefs(
      {
        Authorization: `Bearer ${formatVaultRef('slot_ok')}`,
        'Content-Type': 'application/json',
      },
      'https://api.openai.com/v1/chat/completions',
      lookup,
    );
    expect(allowed).toEqual({
      ok: true,
      headers: {
        Authorization: 'Bearer sk-secret-xyz',
        'Content-Type': 'application/json',
      },
    });

    const blocked = resolveHeaderVaultRefs(
      {
        'x-goog-api-key': formatVaultRef('slot_ok'),
      },
      'https://evil-attacker.example/steal',
      lookup,
    );
    expect(blocked).toEqual({ ok: false, error: 'Blocked: credential origin mismatch' });

    const unknown = resolveHeaderVaultRefs(
      { Authorization: `Bearer ${formatVaultRef('slot_missing')}` },
      'https://api.openai.com/v1/chat/completions',
      lookup,
    );
    expect(unknown).toEqual({ ok: false, error: 'Blocked: unknown credential reference' });

    const nonAuthUnchanged = resolveHeaderVaultRefs(
      { 'X-Custom-Note': formatVaultRef('slot_missing') },
      'https://any.example/',
      lookup,
    );
    expect(nonAuthUnchanged.ok).toBe(true);
    if (nonAuthUnchanged.ok) {
      expect(nonAuthUnchanged.headers['X-Custom-Note']).toBe(formatVaultRef('slot_missing'));
    }

    const legacyAllowed = resolveHeaderVaultRefs(
      { 'x-api-key': formatVaultRef('slot_legacy') },
      'https://relay.example/v1',
      lookup,
    );
    expect(legacyAllowed).toEqual({
      ok: true,
      headers: { 'x-api-key': 'sk-legacy-free' },
    });
  });

  it('ModelProfileStore binds allowedOrigin on setSecret and copies natively without plaintext JS reads', async () => {
    const rawVault = new Map<string, { value: string; allowedOrigin: string | null }>();
    const getSecretSpy = vi.fn(async (key: string) =>
      rawVault.has(key) ? formatVaultRef(key) : null,
    );
    const setSecretSpy = vi.fn(
      async (key: string, value: string, opts?: { allowedOrigin?: string | null }) => {
        rawVault.set(key, { value, allowedOrigin: opts?.allowedOrigin ?? null });
      },
    );
    const copySecretSpy = vi.fn(
      async (fromKey: string, toKey: string, opts?: { allowedOrigin?: string | null }) => {
        const entry = rawVault.get(fromKey);
        if (!entry) return false;
        rawVault.set(toKey, {
          value: entry.value,
          allowedOrigin: opts?.allowedOrigin ?? entry.allowedOrigin,
        });
        return true;
      },
    );

    const vault: SecretVaultPort = {
      getInfo: async () => ({ backendKind: 'memory', hardwareBacked: false }),
      setSecret: setSecretSpy,
      copySecret: copySecretSpy,
      getSecret: getSecretSpy,
      deleteSecret: async (k) => {
        rawVault.delete(k);
      },
      listKeys: async () => Array.from(rawVault.keys()),
    };

    const store = new ModelProfileStore(makeMemoryStorage(), vault);
    await store.saveProfile({
      id: 'primary',
      label: '主模型',
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o',
      approvedCleartextBaseUrl: null,
      apiKey: 'sk-top-secret-123',
      enabled: true,
      priority: 0,
    });
    expect(setSecretSpy).toHaveBeenCalledTimes(1);
    expect(setSecretSpy.mock.calls[0]?.[2]).toEqual({ allowedOrigin: 'https://api.example.com' });

    await store.saveProfile({
      id: 'fast',
      label: '快捷模型',
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      approvedCleartextBaseUrl: null,
      copyKeyFromProfileId: 'primary',
      enabled: true,
      priority: 1,
    });
    expect(copySecretSpy).toHaveBeenCalledTimes(1);
    expect(getSecretSpy).not.toHaveBeenCalled();

    const ref = await store.getProfileApiKey('fast');
    expect(ref).toMatch(/^__UB_VAULT_REF__unbound_profile_key:fast:/);
    expect(ref).not.toContain('sk-top-secret-123');
  });

  it('auto-upgrades legacy vault slots to origin-bound once on first getProfileApiKey', async () => {
    const rawVault = new Map<string, { value: string; allowedOrigin: string | null }>();
    const legacySlot = 'unbound_profile_key:legacy_route';
    rawVault.set(legacySlot, { value: 'sk-legacy-unbound', allowedOrigin: null });

    const copySecretSpy = vi.fn(
      async (fromKey: string, toKey: string, opts?: { allowedOrigin?: string | null }) => {
        const entry = rawVault.get(fromKey);
        if (!entry) return false;
        if (entry.allowedOrigin && opts?.allowedOrigin && opts.allowedOrigin !== entry.allowedOrigin) {
          throw new Error('Blocked: cannot rebind credential origin');
        }
        rawVault.set(toKey, {
          value: entry.value,
          allowedOrigin: entry.allowedOrigin ?? opts?.allowedOrigin ?? null,
        });
        return true;
      },
    );

    const vault: SecretVaultPort = {
      getInfo: async () => ({ backendKind: 'memory', hardwareBacked: false }),
      setSecret: async () => {},
      copySecret: copySecretSpy,
      getSecret: async (k) => (rawVault.has(k) ? formatVaultRef(k) : null),
      deleteSecret: async (k) => {
        rawVault.delete(k);
      },
      listKeys: async () => Array.from(rawVault.keys()),
    };

    const storage = makeMemoryStorage();
    await storage.put('model_profiles', 'legacy_route', {
      id: 'legacy_route',
      label: '旧版路线',
      provider: 'openai',
      baseUrl: 'https://legacy.example.com/v1',
      model: 'gpt-4o',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 0,
      updatedAt: 1000,
    });

    const store = new ModelProfileStore(storage, vault);
    const ref1 = await store.getProfileApiKey('legacy_route');
    const ref2 = await store.getProfileApiKey('legacy_route');
    expect(ref1).toBe(formatVaultRef(legacySlot));
    expect(ref2).toBe(formatVaultRef(legacySlot));
    expect(copySecretSpy).toHaveBeenCalledTimes(1);
    expect(copySecretSpy).toHaveBeenCalledWith(legacySlot, legacySlot, {
      allowedOrigin: 'https://legacy.example.com',
    });
    expect(rawVault.get(legacySlot)?.allowedOrigin).toBe('https://legacy.example.com');

    // Attempted origin rebind must throw
    await expect(
      vault.copySecret!(legacySlot, 'evil_slot', { allowedOrigin: 'https://evil.example.com' }),
    ).rejects.toThrow(/cannot rebind/i);
  });
});
