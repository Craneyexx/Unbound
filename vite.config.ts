import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const VAULT_REF_PREFIX = '__UB_VAULT_REF__';
const VAULT_REF_SUFFIX = '__';
const VAULT_REF_TOKEN_RE = /__UB_VAULT_REF__([A-Za-z0-9_.:-]+)__/g;
const AUTH_HEADER_NAMES = new Set(['authorization', 'x-goog-api-key', 'x-api-key']);

function normalizeVaultOrigin(urlOrOrigin: string | URL | null | undefined): string | null {
  if (!urlOrOrigin) return null;
  try {
    const parsed = urlOrOrigin instanceof URL ? urlOrOrigin : new URL(String(urlOrOrigin).trim());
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

function encodeVaultRecord(value: string, allowedOrigin?: string | null): string {
  return JSON.stringify({
    v: 1,
    s: value,
    o: normalizeVaultOrigin(allowedOrigin),
  });
}

function decodeVaultRecord(raw: string): { value: string; allowedOrigin: string | null } {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && parsed.v === 1 && typeof parsed.s === 'string') {
        const origin = typeof parsed.o === 'string' ? normalizeVaultOrigin(parsed.o) : null;
        return { value: parsed.s, allowedOrigin: origin };
      }
    } catch {
      // Fall through to legacy plain string.
    }
  }
  return { value: raw, allowedOrigin: null };
}

function resolveDevProxyVaultHeaders(
  headers: Headers,
  targetUrl: URL,
): { ok: true } | { ok: false; error: string } {
  const targetOrigin = normalizeVaultOrigin(targetUrl);
  let vaultMap: Record<string, string> | null = null;
  for (const [key, value] of Array.from(headers.entries())) {
    if (!AUTH_HEADER_NAMES.has(key.toLowerCase()) || !value.includes(VAULT_REF_PREFIX)) {
      continue;
    }
    if (vaultMap === null) {
      vaultMap = readDevVaultMap(devVaultDir());
    }
    let failure: string | null = null;
    const resolved = value.replace(VAULT_REF_TOKEN_RE, (_m, slot: string) => {
      if (failure) return '';
      if (!Object.prototype.hasOwnProperty.call(vaultMap!, slot)) {
        failure = 'Blocked: unknown credential reference';
        return '';
      }
      const record = decodeVaultRecord(vaultMap![slot]);
      if (record.allowedOrigin && record.allowedOrigin !== targetOrigin) {
        failure = 'Blocked: credential origin mismatch';
        return '';
      }
      return record.value;
    });
    if (failure) return { ok: false, error: failure };
    headers.set(key, resolved);
  }
  return { ok: true };
}

function attachDevStreamMiddleware(
  middlewares: { use: (route: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => void },
): void {
  // Real incremental SSE mock endpoint for M0 diagnostic & Playwright E2E tests
  middlewares.use('/__dev_mock_sse', (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const delayMs = Math.max(10, Math.min(500, Number(reqUrl.searchParams.get('delayMs') ?? '45') || 45));

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const segments = [
      '纸页微微卷起，',
      '装订线悄然松开。',
      '「未完」的流式通道已经打通——',
      '每一句叙事都将逐字落下，',
      '不被缓存阻断，也不受既定结局束缚。',
    ];

    let index = 0;
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
      }
    });

    const timer = setInterval(() => {
      if (closed) {
        clearInterval(timer);
        return;
      }
      if (index < segments.length) {
        const payload = JSON.stringify({
          id: 'unbound-mock-stream',
          choices: [{ delta: { content: segments[index] }, finish_reason: null }],
        });
        res.write(`data: ${payload}\n\n`);
        index += 1;
      } else {
        clearInterval(timer);
        res.write('data: [DONE]\n\n');
        res.end();
      }
    }, delayMs);
  });

  // Minimal valid PCM WAV mock endpoint for local TTS preview & E2E verification
  middlewares.use('/__dev_mock_tts', async (req, res) => {
    await readRequestBody(req);
    const sampleRate = 8000;
    const numSamples = 1600; // 0.2s soft sine tone
    const dataSize = numSamples * 2;
    const buf = Buffer.alloc(44 + dataSize);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataSize, 40);
    for (let i = 0; i < numSamples; i += 1) {
      const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 2800);
      buf.writeInt16LE(sample, 44 + i * 2);
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.end(buf);
  });

  // Same-origin streaming reverse proxy for Windows browser dev preview (bypasses CORS cleanly)
  middlewares.use('/__dev_proxy', async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const target = reqUrl.searchParams.get('target');
      if (!target) {
        res.statusCode = 400;
        res.end('Missing target parameter');
        return;
      }

      let targetUrl: URL;
      try {
        targetUrl = new URL(target);
      } catch {
        res.statusCode = 400;
        res.end('Invalid target URL');
        return;
      }

      if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
        res.statusCode = 400;
        res.end('Only http and https targets are supported');
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      const forwardHeaders = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        const lower = key.toLowerCase();
        if (
          lower === 'host' ||
          lower === 'origin' ||
          lower === 'referer' ||
          lower === 'connection' ||
          lower === 'content-length' ||
          lower === 'accept-encoding'
        ) {
          continue;
        }
        if (Array.isArray(value)) {
          forwardHeaders.set(key, value.join(', '));
        } else if (typeof value === 'string') {
          forwardHeaders.set(key, value);
        }
      }

      const authCheck = resolveDevProxyVaultHeaders(forwardHeaders, targetUrl);
      if (!authCheck.ok) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(authCheck.error);
        return;
      }

      const body =
        method === 'GET' || method === 'HEAD' ? undefined : await readRequestBody(req);

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const upstream = await fetch(targetUrl, {
        method,
        headers: forwardHeaders,
        body: body ? new Uint8Array(body) : undefined,
        redirect: 'manual',
        signal: abortController.signal,
      });

      res.statusCode = upstream.status;
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (
          lower === 'transfer-encoding' ||
          lower === 'content-encoding' ||
          lower === 'content-length' ||
          lower === 'connection'
        ) {
          return;
        }
        res.setHeader(key, value);
      });
      res.flushHeaders();

      if (!upstream.body) {
        res.end();
        return;
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          res.write(Buffer.from(value));
        }
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(err instanceof Error ? err.message : 'Proxy stream error');
      } else {
        res.end();
      }
    }
  });
}

function devVaultDir(): string {
  const localAppData = process.env.LOCALAPPDATA;
  return localAppData
    ? path.join(localAppData, 'UnboundDevVault')
    : path.join(os.homedir(), '.unbound-dev-vault');
}

function loadOrCreateMasterKey(dir: string): Buffer {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(dir, 'master.key');
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath);
    if (raw.length === 32) return raw;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  return key;
}

function readDevVaultMap(dir: string): Record<string, string> {
  const vaultPath = path.join(dir, 'vault.enc');
  if (!fs.existsSync(vaultPath)) return {};
  try {
    const master = loadOrCreateMasterKey(dir);
    const buf = fs.readFileSync(vaultPath);
    if (buf.length < 28) return {};
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', master, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeDevVaultMap(dir: string, data: Record<string, string>): void {
  const master = loadOrCreateMasterKey(dir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', master, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, tag, ciphertext]);
  const tmpPath = path.join(dir, `vault.enc.${process.pid}.tmp`);
  const vaultPath = path.join(dir, 'vault.enc');
  fs.writeFileSync(tmpPath, payload, { mode: 0o600 });
  fs.renameSync(tmpPath, vaultPath);
}

/**
 * Localhost-only AES-256-GCM encrypted vault for `npm run dev` (127.0.0.1:5173) ONLY.
 * Never mounted in `vite preview` or production builds, never touches browser localStorage,
 * and stores encrypted bytes outside the git repository under %LOCALAPPDATA%\UnboundDevVault.
 */
function attachDevVaultMiddleware(
  middlewares: { use: (route: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => void },
): void {
  const dir = devVaultDir();
  middlewares.use('/__dev_vault', async (req, res) => {
    try {
      const remote = req.socket.remoteAddress ?? '';
      if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
        res.statusCode = 403;
        res.end('Loopback only');
        return;
      }
      if (req.headers['x-unbound-dev-vault'] !== '1') {
        res.statusCode = 403;
        res.end('Missing vault header');
        return;
      }
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
        res.statusCode = 403;
        res.end('Invalid origin');
        return;
      }

      const raw = (await readRequestBody(req)).toString('utf8');
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const action = typeof body.action === 'string' ? body.action : '';
      const key = typeof body.key === 'string' ? body.key : '';
      const value = typeof body.value === 'string' ? body.value : '';

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');

      if (action === 'ping') {
        res.end(JSON.stringify({ ok: true, persistent: true }));
        return;
      }
      if (action === 'get' && key) {
        const map = readDevVaultMap(dir);
        // NEVER return plaintext API keys to browser JS — return an opaque ref placeholder!
        res.end(
          JSON.stringify({
            value: Object.prototype.hasOwnProperty.call(map, key)
              ? `${VAULT_REF_PREFIX}${key}${VAULT_REF_SUFFIX}`
              : null,
          }),
        );
        return;
      }
      if (action === 'set' && key) {
        const map = readDevVaultMap(dir);
        const allowedOrigin = typeof body.allowedOrigin === 'string' ? body.allowedOrigin : null;
        map[key] = encodeVaultRecord(value, allowedOrigin);
        writeDevVaultMap(dir, map);
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (action === 'copy') {
        const fromKey = typeof body.fromKey === 'string' ? body.fromKey : '';
        const toKey = typeof body.toKey === 'string' ? body.toKey : '';
        if (!fromKey || !toKey) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Missing fromKey or toKey' }));
          return;
        }
        const map = readDevVaultMap(dir);
        if (!Object.prototype.hasOwnProperty.call(map, fromKey)) {
          res.end(JSON.stringify({ ok: true, copied: false }));
          return;
        }
        const record = decodeVaultRecord(map[fromKey]);
        const reqOrigin = normalizeVaultOrigin(
          typeof body.allowedOrigin === 'string' ? body.allowedOrigin : null,
        );
        let effectiveOrigin: string | null;
        if (record.allowedOrigin) {
          if (reqOrigin && reqOrigin !== record.allowedOrigin) {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Blocked: cannot rebind credential origin' }));
            return;
          }
          effectiveOrigin = record.allowedOrigin;
        } else {
          effectiveOrigin = reqOrigin;
        }
        map[toKey] = encodeVaultRecord(record.value, effectiveOrigin);
        writeDevVaultMap(dir, map);
        res.end(JSON.stringify({ ok: true, copied: true }));
        return;
      }
      if (action === 'delete' && key) {
        const map = readDevVaultMap(dir);
        delete map[key];
        writeDevVaultMap(dir, map);
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (action === 'list') {
        const map = readDevVaultMap(dir);
        res.end(JSON.stringify({ keys: Object.keys(map).sort() }));
        return;
      }

      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid vault action' }));
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'Dev vault error' }));
    }
  });
}

function unboundDevStreamPlugin(): Plugin {
  return {
    name: 'unbound-dev-stream-proxy',
    configureServer(server) {
      attachDevStreamMiddleware(server.middlewares);
      attachDevVaultMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachDevStreamMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), unboundDevStreamPlugin()],
  build: {
    target: ['es2020', 'chrome89', 'safari16'],
  },
  resolve: {
    alias: {
      '@core': path.resolve(__dirname, 'src/core'),
      '@adapters': path.resolve(__dirname, 'src/adapters'),
      '@ui': path.resolve(__dirname, 'src/ui'),
      '@app': path.resolve(__dirname, 'src/app'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
