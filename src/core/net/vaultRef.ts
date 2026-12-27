/**
 * Pure-TS opaque credential reference & origin-bound header substitution helpers.
 *
 * Ensures plaintext API Keys NEVER enter browser/WebView JavaScript after being stored:
 * - Native KeyStore (Android) / Keychain (iOS) / Vite Node Dev Vault store `{ v: 1, s: secret, o: allowedOrigin }`.
 * - `vaultGet(slot)` returns an opaque placeholder `__UB_VAULT_REF__<slot>__` instead of plaintext.
 * - Outgoing request dispatchers (`UnboundBridge` Java/Swift and Vite `/__dev_proxy`) resolve
 *   the placeholder natively and ONLY inject the plaintext secret when the target URL origin
 *   matches the bound `allowedOrigin`.
 *
 * Zero React, DOM, or Capacitor imports.
 */

export const VAULT_REF_PREFIX = '__UB_VAULT_REF__';
export const VAULT_REF_SUFFIX = '__';

const VAULT_REF_TOKEN_RE = /__UB_VAULT_REF__([A-Za-z0-9_.:-]+)__/g;
const AUTH_HEADER_NAMES = new Set(['authorization', 'x-goog-api-key', 'x-api-key']);

export interface VaultRecord {
  value: string;
  allowedOrigin: string | null;
}

export function formatVaultRef(key: string): string {
  return `${VAULT_REF_PREFIX}${key}${VAULT_REF_SUFFIX}`;
}

export function parseVaultRef(token: string): string | null {
  if (typeof token !== 'string') return null;
  if (!token.startsWith(VAULT_REF_PREFIX) || !token.endsWith(VAULT_REF_SUFFIX)) {
    return null;
  }
  const inner = token.slice(VAULT_REF_PREFIX.length, token.length - VAULT_REF_SUFFIX.length);
  return inner.length > 0 ? inner : null;
}

export function normalizeVaultOrigin(urlOrOrigin: string | null | undefined): string | null {
  if (typeof urlOrOrigin !== 'string' || !urlOrOrigin.trim()) return null;
  try {
    const parsed = new URL(urlOrOrigin.trim());
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    const hostname = parsed.hostname.toLowerCase();
    const port = parsed.port;
    const isDefaultPort =
      !port || (protocol === 'http:' && port === '80') || (protocol === 'https:' && port === '443');
    return isDefaultPort ? `${protocol}//${hostname}` : `${protocol}//${hostname}:${port}`;
  } catch {
    return null;
  }
}

export function encodeVaultRecord(value: string, allowedOrigin?: string | null): string {
  const normOrigin = normalizeVaultOrigin(allowedOrigin);
  return JSON.stringify({
    v: 1,
    s: value,
    o: normOrigin,
  });
}

export function decodeVaultRecord(raw: string): VaultRecord {
  if (typeof raw !== 'string') {
    return { value: '', allowedOrigin: null };
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && parsed.v === 1 && typeof parsed.s === 'string') {
        const origin =
          typeof parsed.o === 'string' && parsed.o.trim()
            ? normalizeVaultOrigin(parsed.o)
            : null;
        return { value: parsed.s, allowedOrigin: origin };
      }
    } catch {
      // Fall through to legacy plain-string secret.
    }
  }
  return { value: raw, allowedOrigin: null };
}

export type ResolveHeaderVaultRefsResult =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; error: string };

export function resolveHeaderVaultRefs(
  headers: Record<string, string>,
  targetUrl: string,
  lookup: (key: string) => VaultRecord | null,
): ResolveHeaderVaultRefsResult {
  const targetOrigin = normalizeVaultOrigin(targetUrl);
  const out: Record<string, string> = {};

  for (const [name, rawValue] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!AUTH_HEADER_NAMES.has(lower) || typeof rawValue !== 'string' || !rawValue.includes(VAULT_REF_PREFIX)) {
      out[name] = rawValue;
      continue;
    }

    let failure: string | null = null;
    const replaced = rawValue.replace(VAULT_REF_TOKEN_RE, (_match, slot: string) => {
      if (failure) return '';
      const record = lookup(slot);
      if (!record) {
        failure = 'Blocked: unknown credential reference';
        return '';
      }
      if (record.allowedOrigin && record.allowedOrigin !== targetOrigin) {
        failure = 'Blocked: credential origin mismatch';
        return '';
      }
      return record.value;
    });

    if (failure) {
      return { ok: false, error: failure };
    }
    out[name] = replaced;
  }

  return { ok: true, headers: out };
}
