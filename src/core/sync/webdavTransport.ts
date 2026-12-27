/**
 * WebDAV SyncTransport (Jianguoyun / Alist / Nextcloud / NAS).
 * Routes all requests through `StreamHttpPort` so native Android (OkHttp), iOS (URLSession),
 * Windows (Tauri reqwest), and Web Dev Proxy bypass WebView CORS cleanly.
 *
 * Security Red Line:
 * - Passwords are NEVER stored in SQLite/localStorage or returned as plaintext to JS.
 * - Credentials are stored in `SecretVaultPort` bound to `allowedOrigin` and injected natively
 *   via `Authorization: __UB_VAULT_REF__<slot>__`.
 *
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero arbitrary business caps).
 */

import { isCleartextApproved, normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import { formatVaultRef, normalizeVaultOrigin } from '@core/net/vaultRef.js';
import type { SecretVaultPort, StreamHttpMethod, StreamHttpPort } from '@core/ports/index.js';
import { base64ToBytes, bytesToBase64 } from './e2ee.js';
import {
  DEFAULT_SYNC_SCOPE,
  type SyncDeltaBatch,
  type SyncManifest,
  type SyncScopeConfig,
  type SyncTransport,
} from './types.js';

export const DEFAULT_WEBDAV_VAULT_SLOT = 'unbound_sync_webdav_auth';

export interface WebDavSyncConfig {
  enabled: boolean;
  baseUrl: string;
  approvedCleartextBaseUrl: string | null;
  username: string;
  vaultSlot: string;
  autoSync: boolean;
  e2eeEnabled: boolean;
  scope: SyncScopeConfig;
}

export const DEFAULT_WEBDAV_SYNC_CONFIG: WebDavSyncConfig = {
  enabled: false,
  baseUrl: '',
  approvedCleartextBaseUrl: null,
  username: '',
  vaultSlot: DEFAULT_WEBDAV_VAULT_SLOT,
  autoSync: true,
  e2eeEnabled: false,
  scope: { ...DEFAULT_SYNC_SCOPE },
};

export interface WebDavConnectionCheckResult {
  ok: boolean;
  status: number;
  message: string;
}

interface HttpResult {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function encodeUtf8Base64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

export function normalizeWebDavBaseUrl(rawUrl: string): string {
  const checked = normalizeEndpointUrl(rawUrl);
  if (!checked.ok) {
    throw new Error(checked.message);
  }
  return checked.endpoint.baseUrl.endsWith('/')
    ? checked.endpoint.baseUrl
    : `${checked.endpoint.baseUrl}/`;
}

export async function storeWebDavCredentials(
  vault: SecretVaultPort,
  baseUrl: string,
  username: string,
  password: string,
  vaultSlot = DEFAULT_WEBDAV_VAULT_SLOT,
): Promise<void> {
  const norm = normalizeWebDavBaseUrl(baseUrl);
  const allowedOrigin = normalizeVaultOrigin(norm);
  const basic = `Basic ${encodeUtf8Base64(`${username}:${password}`)}`;
  await vault.setSecret(vaultSlot, basic, { allowedOrigin });
}

export async function clearWebDavCredentials(
  vault: SecretVaultPort,
  vaultSlot = DEFAULT_WEBDAV_VAULT_SLOT,
): Promise<void> {
  await vault.deleteSecret(vaultSlot);
}

function describeHttpFailure(status: number, context: string): string {
  if (status === 401) {
    return `${context}：认证失败（401），请核对 WebDAV 用户名与应用专用密码。`;
  }
  if (status === 403) {
    return `${context}：权限不足（403），请确认账号对该目录有读写权限。`;
  }
  if (status === 404) {
    return `${context}：目标路径不存在（404），请核对服务器目录地址。`;
  }
  if (status === 409) {
    return `${context}：上级目录尚不存在（409）。`;
  }
  if (status === 429) {
    return `${context}：请求过于频繁（429），请稍后再试（坚果云免费版建议开启自动防抖）。`;
  }
  if (status >= 500) {
    return `${context}：远端服务器异常（HTTP ${status}）。`;
  }
  return `${context}：未预期的响应状态（HTTP ${status}）。`;
}

export class WebDavSyncTransport implements SyncTransport {
  readonly kind = 'webdav' as const;
  private readonly normalizedBaseUrl: string;
  private readonly vaultSlot: string;
  private readonly hasAuth: boolean;
  private readonly timeoutMs: number;
  private layoutReady = false;

  constructor(
    private readonly http: StreamHttpPort,
    config: Pick<
      WebDavSyncConfig,
      'baseUrl' | 'approvedCleartextBaseUrl' | 'username' | 'vaultSlot'
    >,
    options?: { hasAuth?: boolean; timeoutMs?: number },
  ) {
    const checked = normalizeEndpointUrl(config.baseUrl);
    if (!checked.ok) {
      throw new Error(checked.message);
    }
    if (!isCleartextApproved(checked.endpoint, config.approvedCleartextBaseUrl)) {
      throw new Error('局域网或明文 HTTP WebDAV 地址需先勾选确认后再连接。');
    }
    this.normalizedBaseUrl = checked.endpoint.baseUrl.endsWith('/')
      ? checked.endpoint.baseUrl
      : `${checked.endpoint.baseUrl}/`;
    this.vaultSlot = config.vaultSlot || DEFAULT_WEBDAV_VAULT_SLOT;
    this.hasAuth = options?.hasAuth ?? Boolean(config.username?.trim());
    this.timeoutMs = options?.timeoutMs ?? 60_000;
  }

  private urlFor(relPath: string): string {
    const clean = relPath.replace(/^\/+/, '');
    return `${this.normalizedBaseUrl}${clean}`;
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    if (this.hasAuth) {
      headers.Authorization = formatVaultRef(this.vaultSlot);
    }
    return headers;
  }

  private async request(
    method: StreamHttpMethod,
    relPath: string,
    options?: {
      headers?: Record<string, string>;
      body?: string;
      requestEncoding?: 'utf8' | 'base64';
      responseEncoding?: 'utf8' | 'base64';
    },
  ): Promise<HttpResult> {
    let status = 0;
    let respHeaders: Record<string, string> = {};
    const chunks: string[] = [];
    let streamError: Error | null = null;

    const handle = await this.http.startStream(
      {
        url: this.urlFor(relPath),
        method,
        headers: this.buildHeaders(options?.headers),
        body: options?.body,
        requestEncoding: options?.requestEncoding ?? 'utf8',
        responseEncoding: options?.responseEncoding ?? 'utf8',
        timeoutMs: this.timeoutMs,
      },
      {
        onOpen: (ev) => {
          status = ev.status;
          respHeaders = ev.headers ?? {};
        },
        onChunk: (chunk) => {
          chunks.push(chunk);
        },
        onError: (err) => {
          streamError = err;
        },
      },
    );
    await handle.completed;
    if (streamError) {
      throw streamError;
    }
    return {
      status,
      headers: respHeaders,
      body: chunks.join(''),
    };
  }

  private async mkcol(relDir: string): Promise<void> {
    const dir = relDir ? `${relDir.replace(/^\/+|\/+$/g, '')}/` : '';
    const res = await this.request('MKCOL', dir);
    // 201 Created, 200/204 OK, 301/405/409 already exists across WebDAV servers
    if (
      res.status === 200 ||
      res.status === 201 ||
      res.status === 204 ||
      res.status === 301 ||
      res.status === 405
    ) {
      return;
    }
    if (res.status === 409 && !dir) {
      throw new Error(describeHttpFailure(res.status, '创建远端同步根目录失败'));
    }
    if (res.status >= 400 && res.status !== 409) {
      throw new Error(describeHttpFailure(res.status, `创建远端目录 ${dir || '/'} 失败`));
    }
  }

  async ensureRemoteLayout(): Promise<void> {
    if (this.layoutReady) return;
    await this.mkcol('');
    await this.mkcol('batches');
    await this.mkcol('blobs');
    this.layoutReady = true;
  }

  async testConnection(): Promise<WebDavConnectionCheckResult> {
    try {
      const res = await this.request('PROPFIND', '', {
        headers: { Depth: '0' },
      });
      if (res.status === 207 || res.status === 200 || res.status === 204) {
        return { ok: true, status: res.status, message: 'WebDAV 连接正常，目录可访问。' };
      }
      if (res.status === 404) {
        // Directory does not exist yet — try creating it cleanly.
        await this.ensureRemoteLayout();
        return { ok: true, status: 201, message: 'WebDAV 连接成功，已自动初始化远端同步目录。' };
      }
      if (res.status === 405 || res.status === 501) {
        // Fallback probe for minimal WebDAV gateways rejecting PROPFIND
        const head = await this.request('HEAD', 'manifest.json');
        if (head.status === 200 || head.status === 404) {
          return { ok: true, status: head.status, message: 'WebDAV 连接正常（HEAD 探针通过）。' };
        }
        return { ok: false, status: head.status, message: describeHttpFailure(head.status, '连接测试') };
      }
      return { ok: false, status: res.status, message: describeHttpFailure(res.status, '连接测试') };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        message: err instanceof Error ? `连接失败：${err.message}` : '连接失败，请检查网络与服务地址。',
      };
    }
  }

  async readManifest(): Promise<SyncManifest | null> {
    const res = await this.request('GET', 'manifest.json');
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeHttpFailure(res.status, '读取同步清单'));
    }
    return JSON.parse(res.body) as SyncManifest;
  }

  async writeManifest(manifest: SyncManifest): Promise<void> {
    await this.putTextWithRetry('manifest.json', JSON.stringify(manifest), 'application/json; charset=utf-8', '写入同步清单');
  }

  async readDeltaBatch(batchId: string): Promise<SyncDeltaBatch | null> {
    const res = await this.request('GET', `batches/${encodeURIComponent(batchId)}.json`);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeHttpFailure(res.status, '读取增量批次'));
    }
    return JSON.parse(res.body) as SyncDeltaBatch;
  }

  async writeDeltaBatch(batch: SyncDeltaBatch): Promise<void> {
    await this.putTextWithRetry(
      `batches/${encodeURIComponent(batch.batchId)}.json`,
      JSON.stringify(batch),
      'application/json; charset=utf-8',
      '上传增量批次',
    );
  }

  async hasBlob(hash: string): Promise<boolean> {
    const res = await this.request('HEAD', `blobs/${encodeURIComponent(hash)}`);
    if (res.status === 200 || res.status === 204) return true;
    if (res.status === 404) return false;
    throw new Error(describeHttpFailure(res.status, '检查远端文件'));
  }

  async readBlob(hash: string): Promise<Uint8Array | null> {
    const res = await this.request('GET', `blobs/${encodeURIComponent(hash)}`, {
      responseEncoding: 'base64',
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeHttpFailure(res.status, '下载远端文件'));
    }
    return base64ToBytes(res.body);
  }

  async writeBlob(hash: string, bytes: Uint8Array, mimeType = 'application/octet-stream'): Promise<void> {
    const rel = `blobs/${encodeURIComponent(hash)}`;
    const encoded = bytesToBase64(bytes);
    let res = await this.request('PUT', rel, {
      headers: { 'Content-Type': mimeType },
      body: encoded,
      requestEncoding: 'base64',
    });
    if (res.status === 409) {
      this.layoutReady = false;
      await this.ensureRemoteLayout();
      res = await this.request('PUT', rel, {
        headers: { 'Content-Type': mimeType },
        body: encoded,
        requestEncoding: 'base64',
      });
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeHttpFailure(res.status, '上传去重文件'));
    }
  }

  private async putTextWithRetry(
    relPath: string,
    text: string,
    contentType: string,
    label: string,
  ): Promise<void> {
    let res = await this.request('PUT', relPath, {
      headers: { 'Content-Type': contentType },
      body: text,
      requestEncoding: 'utf8',
    });
    if (res.status === 409) {
      this.layoutReady = false;
      await this.ensureRemoteLayout();
      res = await this.request('PUT', relPath, {
        headers: { 'Content-Type': contentType },
        body: text,
        requestEncoding: 'utf8',
      });
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeHttpFailure(res.status, label));
    }
  }
}
