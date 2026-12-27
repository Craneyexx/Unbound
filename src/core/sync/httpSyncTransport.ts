/**
 * Unified Bearer-Authenticated REST SyncTransport shared by:
 * - Slice D: Windows Tauri LAN Direct Sync Host (`lan-direct`)
 * - Slice E: Cloudflare R2 Worker Proxy (`r2-worker`)
 *
 * Protocol (identical across LAN host & CF Worker):
 *   GET  /health
 *   GET  /manifest.json         | PUT /manifest.json
 *   GET  /batches/<id>.json     | PUT /batches/<id>.json
 *   HEAD /blobs/<64hex>         | GET /blobs/<64hex> | PUT /blobs/<64hex>
 *
 * Security Red Line:
 * - Bearer tokens are stored in `SecretVaultPort` bound to `allowedOrigin` and injected
 *   natively via `Authorization: Bearer __UB_VAULT_REF__<slot>__`.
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

export const DEFAULT_LAN_VAULT_SLOT = 'unbound_sync_lan_token';
export const DEFAULT_R2_VAULT_SLOT = 'unbound_sync_r2_token';

export interface BearerSyncConfig {
  enabled: boolean;
  baseUrl: string;
  approvedCleartextBaseUrl: string | null;
  vaultSlot: string;
  autoSync: boolean;
  e2eeEnabled: boolean;
  scope: SyncScopeConfig;
}

export function createDefaultBearerSyncConfig(vaultSlot: string): BearerSyncConfig {
  return {
    enabled: false,
    baseUrl: '',
    approvedCleartextBaseUrl: null,
    vaultSlot,
    autoSync: true,
    e2eeEnabled: false,
    scope: { ...DEFAULT_SYNC_SCOPE },
  };
}

export function formatLanPairingCode(url: string, token: string): string {
  const cleanUrl = url.replace(/\/+$/, '');
  return `unbound-lan://pair?url=${encodeURIComponent(cleanUrl)}&token=${encodeURIComponent(token.trim())}`;
}

export function parseLanPairingCode(raw: string): { url: string; token: string } {
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('unbound-lan://')) {
    throw new Error('配对码格式无效，应以 unbound-lan://pair? 开头。');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('配对码无法解析，请确认已完整复制。');
  }
  const url = (parsed.searchParams.get('url') ?? '').trim();
  const token = (parsed.searchParams.get('token') ?? '').trim();
  if (!url || !token) {
    throw new Error('配对码缺少地址或配对令牌。');
  }
  const checked = normalizeEndpointUrl(url);
  if (!checked.ok) {
    throw new Error(`配对码中的地址无效：${checked.message}`);
  }
  return { url: checked.endpoint.baseUrl, token };
}

export async function storeBearerSyncToken(
  vault: SecretVaultPort,
  baseUrl: string,
  token: string,
  vaultSlot: string,
): Promise<void> {
  const checked = normalizeEndpointUrl(baseUrl);
  if (!checked.ok) throw new Error(checked.message);
  const allowedOrigin = normalizeVaultOrigin(checked.endpoint.baseUrl);
  await vault.setSecret(vaultSlot, token.trim(), { allowedOrigin });
}

export async function clearBearerSyncToken(
  vault: SecretVaultPort,
  vaultSlot: string,
): Promise<void> {
  await vault.deleteSecret(vaultSlot);
}

function describeBearerFailure(status: number, context: string, modeLabel: string): string {
  if (status === 401) {
    return `${context}：配对令牌或访问密钥无效（401），请重新复制${modeLabel}令牌。`;
  }
  if (status === 403) {
    return `${context}：无权访问（403），请核对服务端访问权限。`;
  }
  if (status === 404) {
    return `${context}：未找到远端同步资源（404）。`;
  }
  if (status === 429) {
    return `${context}：请求过于频繁（429），请稍后重试。`;
  }
  if (status >= 500) {
    return `${context}：远端同步服务异常（HTTP ${status}）。`;
  }
  return `${context}：未预期的响应状态（HTTP ${status}）。`;
}

export class BearerHttpSyncTransport implements SyncTransport {
  readonly kind: 'lan-direct' | 'r2-worker';
  private readonly normalizedBaseUrl: string;
  private readonly vaultSlot: string;
  private readonly timeoutMs: number;
  private readonly modeLabel: string;

  constructor(
    kind: 'lan-direct' | 'r2-worker',
    private readonly http: StreamHttpPort,
    config: Pick<BearerSyncConfig, 'baseUrl' | 'approvedCleartextBaseUrl' | 'vaultSlot'>,
    options?: { timeoutMs?: number },
  ) {
    const checked = normalizeEndpointUrl(config.baseUrl);
    if (!checked.ok) {
      throw new Error(checked.message);
    }
    if (!isCleartextApproved(checked.endpoint, config.approvedCleartextBaseUrl)) {
      throw new Error('局域网或明文 HTTP 同步地址需先勾选安全确认后再连接。');
    }
    this.kind = kind;
    this.normalizedBaseUrl = checked.endpoint.baseUrl.replace(/\/+$/, '');
    this.vaultSlot =
      config.vaultSlot || (kind === 'lan-direct' ? DEFAULT_LAN_VAULT_SLOT : DEFAULT_R2_VAULT_SLOT);
    this.timeoutMs = options?.timeoutMs ?? 60_000;
    this.modeLabel = kind === 'lan-direct' ? '局域网直连' : 'Cloudflare R2';
  }

  private urlFor(relPath: string): string {
    const clean = relPath.replace(/^\/+/, '');
    return `${this.normalizedBaseUrl}/${clean}`;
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
  ): Promise<{ status: number; body: string }> {
    let status = 0;
    const chunks: string[] = [];
    let streamError: Error | null = null;

    const handle = await this.http.startStream(
      {
        url: this.urlFor(relPath),
        method,
        headers: {
          ...(options?.headers ?? {}),
          Authorization: `Bearer ${formatVaultRef(this.vaultSlot)}`,
        },
        body: options?.body,
        requestEncoding: options?.requestEncoding ?? 'utf8',
        responseEncoding: options?.responseEncoding ?? 'utf8',
        timeoutMs: this.timeoutMs,
      },
      {
        onOpen: (ev) => {
          status = ev.status;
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
    return { status, body: chunks.join('') };
  }

  async testConnection(): Promise<{ ok: boolean; status: number; message: string }> {
    try {
      const res = await this.request('GET', 'health');
      if (res.status === 200) {
        try {
          const parsed = JSON.parse(res.body) as { ok?: boolean; app?: string };
          if (parsed?.ok === true && parsed?.app === 'unbound-sync') {
            return { ok: true, status: 200, message: `${this.modeLabel}连接正常，握手通过。` };
          }
        } catch {
          // fall through
        }
        return {
          ok: false,
          status: 200,
          message: `目标地址返回了非 Unbound 同步协议响应，请核对 ${this.modeLabel} 地址。`,
        };
      }
      return {
        ok: false,
        status: res.status,
        message: describeBearerFailure(res.status, '连接测试', this.modeLabel),
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        message:
          err instanceof Error
            ? `连接失败：${err.message}`
            : `无法连接到${this.modeLabel}服务，请确认同一 Wi-Fi 及防火墙放行。`,
      };
    }
  }

  async readManifest(): Promise<SyncManifest | null> {
    const res = await this.request('GET', 'manifest.json');
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '读取同步清单', this.modeLabel));
    }
    return JSON.parse(res.body) as SyncManifest;
  }

  async writeManifest(manifest: SyncManifest): Promise<void> {
    const res = await this.request('PUT', 'manifest.json', {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(manifest),
      requestEncoding: 'utf8',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '写入同步清单', this.modeLabel));
    }
  }

  async readDeltaBatch(batchId: string): Promise<SyncDeltaBatch | null> {
    const res = await this.request('GET', `batches/${encodeURIComponent(batchId)}.json`);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '读取增量批次', this.modeLabel));
    }
    return JSON.parse(res.body) as SyncDeltaBatch;
  }

  async writeDeltaBatch(batch: SyncDeltaBatch): Promise<void> {
    const res = await this.request('PUT', `batches/${encodeURIComponent(batch.batchId)}.json`, {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(batch),
      requestEncoding: 'utf8',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '上传增量批次', this.modeLabel));
    }
  }

  async hasBlob(hash: string): Promise<boolean> {
    const res = await this.request('HEAD', `blobs/${encodeURIComponent(hash)}`);
    if (res.status === 200 || res.status === 204) return true;
    if (res.status === 404) return false;
    throw new Error(describeBearerFailure(res.status, '检查远端文件', this.modeLabel));
  }

  async readBlob(hash: string): Promise<Uint8Array | null> {
    const res = await this.request('GET', `blobs/${encodeURIComponent(hash)}`, {
      responseEncoding: 'base64',
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '下载远端文件', this.modeLabel));
    }
    return base64ToBytes(res.body);
  }

  async writeBlob(hash: string, bytes: Uint8Array, mimeType = 'application/octet-stream'): Promise<void> {
    const res = await this.request('PUT', `blobs/${encodeURIComponent(hash)}`, {
      headers: { 'Content-Type': mimeType },
      body: bytesToBase64(bytes),
      requestEncoding: 'base64',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(describeBearerFailure(res.status, '上传去重文件', this.modeLabel));
    }
  }
}
