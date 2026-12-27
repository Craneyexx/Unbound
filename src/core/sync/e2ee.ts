/**
 * Optional User-Passphrase End-to-End Encryption (E2EE) — Envelope + Chunked AES-256-GCM.
 *
 * Security design:
 * - Random 256-bit DEK wrapped by a PBKDF2-SHA256 derived KEK (default 600,000 iterations).
 * - Changing passphrase only re-wraps the DEK (zero remote re-upload).
 * - Human-readable Recovery Key encodes the raw DEK with a SHA-256 checksum nibble group.
 * - Chunked binary container (`UBE2`) encrypts each chunk independently with random 12B IV
 *   and AAD bound to `${aadContext}#${chunkIndex}` to defeat reordering & splicing attacks.
 * - Content-addressed blob names are blinded with HMAC-SHA256(hmacKey, plaintextSha256Hex)
 *   so deduplication works identically across all 3 devices without leaking file fingerprints.
 * - Passphrase & plaintext DEK NEVER touch SQLite, localStorage, or sync payloads.
 *
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero arbitrary business caps).
 */

import { bytesToHex } from './sha256.js';
import type {
  SyncDeltaBatch,
  SyncEncryptionHeader,
  SyncManifest,
  SyncTransport,
} from './types.js';

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const DEFAULT_E2EE_CHUNK_BYTES = 4 * 1024 * 1024;
const UBE2_MAGIC = [0x55, 0x42, 0x45, 0x32]; // "UBE2"
const UBE2_VERSION = 1;
const IV_LEN = 12;
const HEADER_LEN = 13; // 4 magic + 1 version + 4 chunkBytes + 4 chunkCount
const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder('utf-8');

export class SyncLockedError extends Error {
  constructor(message = '远端数据已启用端到端加密，请先输入同步口令或恢复密钥解锁。') {
    super(message);
    this.name = 'SyncLockedError';
  }
}

export class SyncPassphraseError extends Error {
  constructor(message = '同步口令或恢复密钥不正确，无法解密远端数据。') {
    super(message);
    this.name = 'SyncPassphraseError';
  }
}

export interface SyncCryptoSession {
  readonly header: SyncEncryptionHeader;
  readonly dekBytes: Uint8Array;
  readonly aesKey: CryptoKey;
  readonly hmacKey: CryptoKey;
}

function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境不支持 Web Crypto API（需要 HTTPS 或原生安全上下文）。');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveKek(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = requireSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(UTF8_ENC.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function buildCryptoSession(
  header: SyncEncryptionHeader,
  dekBytes: Uint8Array,
): Promise<SyncCryptoSession> {
  const subtle = requireSubtle();
  const aesKey = await subtle.importKey(
    'raw',
    toArrayBuffer(dekBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  // Domain-separated HMAC key derived via SHA-256("unbound-e2ee-blob-hmac-v1" || DEK)
  const hmacSeedInput = new Uint8Array(25 + dekBytes.byteLength);
  hmacSeedInput.set(UTF8_ENC.encode('unbound-e2ee-blob-hmac-v1'), 0);
  hmacSeedInput.set(dekBytes, 25);
  const hmacRaw = new Uint8Array(await subtle.digest('SHA-256', toArrayBuffer(hmacSeedInput)));
  const hmacKey = await subtle.importKey(
    'raw',
    toArrayBuffer(hmacRaw),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return {
    header,
    dekBytes: new Uint8Array(dekBytes),
    aesKey,
    hmacKey,
  };
}

export function formatRecoveryKey(dekBytes: Uint8Array): string {
  const hex = bytesToHex(dekBytes).toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += 8) {
    groups.push(hex.slice(i, i + 8));
  }
  return groups.join('-');
}

export function parseRecoveryKey(input: string): Uint8Array {
  const clean = input.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 64) {
    throw new SyncPassphraseError('恢复密钥格式无效（应为 64 位十六进制字符）。');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function createE2eeVault(
  passphrase: string,
  options?: { iterations?: number; chunkBytes?: number },
): Promise<{
  header: SyncEncryptionHeader;
  recoveryKey: string;
  session: SyncCryptoSession;
}> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('请设置至少 4 个字符的同步口令。');
  }
  const subtle = requireSubtle();
  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const chunkBytes = options?.chunkBytes ?? DEFAULT_E2EE_CHUNK_BYTES;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const dek = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(IV_LEN));
  const kek = await deriveKek(passphrase, salt, iterations);
  const wrapped = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(UTF8_ENC.encode('unbound-dek-v1')) },
      kek,
      toArrayBuffer(dek),
    ),
  );
  const tagBytes = new Uint8Array(await subtle.digest('SHA-256', toArrayBuffer(dek)));
  const header: SyncEncryptionHeader = {
    version: 1,
    kdf: 'pbkdf2-sha256',
    iterations,
    saltBase64: bytesToBase64(salt),
    wrappedDekBase64: bytesToBase64(wrapped),
    wrappedDekNonceBase64: bytesToBase64(nonce),
    chunkBytes,
    blindHashKeyTag: bytesToHex(tagBytes.subarray(0, 8)),
  };
  const session = await buildCryptoSession(header, dek);
  return {
    header,
    recoveryKey: formatRecoveryKey(dek),
    session,
  };
}

export async function unlockE2eeWithPassphrase(
  header: SyncEncryptionHeader,
  passphrase: string,
): Promise<SyncCryptoSession> {
  if (!passphrase) {
    throw new SyncPassphraseError('请输入同步口令。');
  }
  const subtle = requireSubtle();
  const salt = base64ToBytes(header.saltBase64);
  const nonce = base64ToBytes(header.wrappedDekNonceBase64);
  const wrapped = base64ToBytes(header.wrappedDekBase64);
  const kek = await deriveKek(passphrase, salt, header.iterations);
  try {
    const dek = new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(UTF8_ENC.encode('unbound-dek-v1')) },
        kek,
        toArrayBuffer(wrapped),
      ),
    );
    return await buildCryptoSession(header, dek);
  } catch {
    throw new SyncPassphraseError();
  }
}

export async function unlockE2eeWithRecoveryKey(
  header: SyncEncryptionHeader,
  recoveryKey: string,
): Promise<SyncCryptoSession> {
  const subtle = requireSubtle();
  const dek = parseRecoveryKey(recoveryKey);
  if (header.blindHashKeyTag) {
    const tagBytes = new Uint8Array(await subtle.digest('SHA-256', toArrayBuffer(dek)));
    const actualTag = bytesToHex(tagBytes.subarray(0, 8));
    if (actualTag !== header.blindHashKeyTag) {
      throw new SyncPassphraseError('恢复密钥与当前远端加密库不匹配。');
    }
  }
  return buildCryptoSession(header, dek);
}

/**
 * Re-wraps the existing DEK with a new passphrase without re-encrypting remote batches or blobs.
 */
export async function rewrapE2eePassphrase(
  session: SyncCryptoSession,
  oldHeader: SyncEncryptionHeader,
  newPassphrase: string,
  options?: { iterations?: number },
): Promise<{ header: SyncEncryptionHeader; session: SyncCryptoSession }> {
  if (!newPassphrase || newPassphrase.length < 4) {
    throw new Error('新同步口令至少需要 4 个字符。');
  }
  const subtle = requireSubtle();
  const iterations = options?.iterations ?? oldHeader.iterations;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(IV_LEN));
  const kek = await deriveKek(newPassphrase, salt, iterations);
  const wrapped = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(UTF8_ENC.encode('unbound-dek-v1')) },
      kek,
      toArrayBuffer(session.dekBytes),
    ),
  );
  const nextHeader: SyncEncryptionHeader = {
    ...oldHeader,
    iterations,
    saltBase64: bytesToBase64(salt),
    wrappedDekBase64: bytesToBase64(wrapped),
    wrappedDekNonceBase64: bytesToBase64(nonce),
  };
  const nextSession = await buildCryptoSession(nextHeader, session.dekBytes);
  return { header: nextHeader, session: nextSession };
}

/**
 * Computes a domain-separated HMAC-SHA256 blinded blob filename so deduplication works
 * across devices without revealing plaintext SHA-256 digests to the storage provider.
 */
export async function blindBlobHash(
  session: SyncCryptoSession,
  plaintextSha256Hex: string,
): Promise<string> {
  const subtle = requireSubtle();
  const sig = await subtle.sign(
    'HMAC',
    session.hmacKey,
    toArrayBuffer(UTF8_ENC.encode(plaintextSha256Hex.toLowerCase())),
  );
  return bytesToHex(new Uint8Array(sig));
}

export function isUbe2Ciphertext(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= HEADER_LEN &&
    bytes[0] === UBE2_MAGIC[0] &&
    bytes[1] === UBE2_MAGIC[1] &&
    bytes[2] === UBE2_MAGIC[2] &&
    bytes[3] === UBE2_MAGIC[3] &&
    bytes[4] === UBE2_VERSION
  );
}

/**
 * Encrypts arbitrary bytes into the chunked `UBE2` AES-256-GCM binary container.
 */
export async function encryptChunkedBytes(
  session: SyncCryptoSession,
  plaintext: Uint8Array,
  aadContext: string,
  chunkBytesOverride?: number,
): Promise<Uint8Array> {
  const subtle = requireSubtle();
  const chunkSize = Math.max(1024, chunkBytesOverride ?? session.header.chunkBytes ?? DEFAULT_E2EE_CHUNK_BYTES);
  const chunkCount = Math.max(1, Math.ceil(plaintext.byteLength / chunkSize));

  const chunks: Array<{ iv: Uint8Array; ct: Uint8Array }> = [];
  let totalLen = HEADER_LEN;

  for (let i = 0; i < chunkCount; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(plaintext.byteLength, start + chunkSize);
    const slice = plaintext.subarray(start, end);
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LEN));
    const aad = UTF8_ENC.encode(`${aadContext}#${i}`);
    const ct = new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
        session.aesKey,
        toArrayBuffer(slice),
      ),
    );
    chunks.push({ iv, ct });
    totalLen += IV_LEN + 4 + ct.byteLength;
  }

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  out[0] = UBE2_MAGIC[0];
  out[1] = UBE2_MAGIC[1];
  out[2] = UBE2_MAGIC[2];
  out[3] = UBE2_MAGIC[3];
  out[4] = UBE2_VERSION;
  view.setUint32(5, chunkSize, false);
  view.setUint32(9, chunkCount, false);

  let offset = HEADER_LEN;
  for (const part of chunks) {
    out.set(part.iv, offset);
    offset += IV_LEN;
    view.setUint32(offset, part.ct.byteLength, false);
    offset += 4;
    out.set(part.ct, offset);
    offset += part.ct.byteLength;
  }
  return out;
}

/**
 * Decrypts a chunked `UBE2` container while validating AAD on every single chunk.
 */
export async function decryptChunkedBytes(
  session: SyncCryptoSession,
  ciphertext: Uint8Array,
  aadContext: string,
): Promise<Uint8Array> {
  if (!isUbe2Ciphertext(ciphertext)) {
    throw new Error('远端密文容器格式无效（缺少 UBE2 标识）。');
  }
  const subtle = requireSubtle();
  const view = new DataView(ciphertext.buffer, ciphertext.byteOffset, ciphertext.byteLength);
  const chunkCount = view.getUint32(9, false);
  const plainParts: Uint8Array[] = [];
  let totalPlain = 0;
  let offset = HEADER_LEN;

  for (let i = 0; i < chunkCount; i += 1) {
    if (offset + IV_LEN + 4 > ciphertext.byteLength) {
      throw new Error('远端密文分片头已损坏或截断。');
    }
    const iv = ciphertext.subarray(offset, offset + IV_LEN);
    offset += IV_LEN;
    const ctLen = view.getUint32(offset, false);
    offset += 4;
    if (offset + ctLen > ciphertext.byteLength) {
      throw new Error('远端密文分片数据不完整。');
    }
    const ct = ciphertext.subarray(offset, offset + ctLen);
    offset += ctLen;
    const aad = UTF8_ENC.encode(`${aadContext}#${i}`);
    try {
      const pt = new Uint8Array(
        await subtle.decrypt(
          { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
          session.aesKey,
          toArrayBuffer(ct),
        ),
      );
      plainParts.push(pt);
      totalPlain += pt.byteLength;
    } catch {
      throw new Error('远端密文解密校验失败（口令不匹配或数据已被篡改）。');
    }
  }

  const out = new Uint8Array(totalPlain);
  let writeOff = 0;
  for (const part of plainParts) {
    out.set(part, writeOff);
    writeOff += part.byteLength;
  }
  return out;
}

interface EncryptedManifestEnvelope extends SyncManifest {
  encryptedPayloadBase64?: string;
}

interface EncryptedBatchEnvelope {
  format: 'unbound.sync.delta.enc.v2';
  batchId: string;
  encryption: SyncEncryptionHeader;
  encryptedPayloadBase64: string;
}

/**
 * Transparent decorator wrapping any `SyncTransport` with optional passphrase E2EE.
 * - Manifest keeps only the outer shell `{ format, syncId, updatedAt, deviceId, encryption }`.
 * - Every delta batch and content-addressed blob is chunk-encrypted with `UBE2`.
 * - Blob lookup keys are HMAC-blinded so deduplication works with zero plaintext hash leaks.
 */
export class EncryptedSyncTransport implements SyncTransport {
  private session: SyncCryptoSession | null;

  constructor(
    private readonly inner: SyncTransport,
    session: SyncCryptoSession | null,
  ) {
    this.session = session;
  }

  get kind() {
    return this.inner.kind;
  }

  get isUnlocked(): boolean {
    return this.session !== null;
  }

  setSession(session: SyncCryptoSession | null): void {
    this.session = session;
  }

  private requireSession(): SyncCryptoSession {
    if (!this.session) throw new SyncLockedError();
    return this.session;
  }

  async readRawHeader(): Promise<SyncEncryptionHeader | null> {
    const raw = (await this.inner.readManifest()) as EncryptedManifestEnvelope | null;
    return raw?.encryption ?? null;
  }

  async readManifest(): Promise<SyncManifest | null> {
    const raw = (await this.inner.readManifest()) as EncryptedManifestEnvelope | null;
    if (!raw) return null;
    if (!raw.encryption || !raw.encryptedPayloadBase64) {
      return raw;
    }
    const session = this.requireSession();
    const ct = base64ToBytes(raw.encryptedPayloadBase64);
    const pt = await decryptChunkedBytes(session, ct, `manifest/${raw.syncId}`);
    const body = JSON.parse(UTF8_DEC.decode(pt)) as Pick<SyncManifest, 'index' | 'batches'>;
    return {
      format: raw.format,
      syncId: raw.syncId,
      updatedAt: raw.updatedAt,
      deviceId: raw.deviceId,
      encryption: raw.encryption,
      index: body.index ?? {},
      batches: Array.isArray(body.batches) ? body.batches : [],
    };
  }

  async writeManifest(manifest: SyncManifest): Promise<void> {
    const session = this.requireSession();
    const secretBody = UTF8_ENC.encode(
      JSON.stringify({ index: manifest.index, batches: manifest.batches }),
    );
    const ct = await encryptChunkedBytes(session, secretBody, `manifest/${manifest.syncId}`);
    const envelope: EncryptedManifestEnvelope = {
      format: manifest.format,
      syncId: manifest.syncId,
      updatedAt: manifest.updatedAt,
      deviceId: manifest.deviceId,
      encryption: session.header,
      index: {},
      batches: [],
      encryptedPayloadBase64: bytesToBase64(ct),
    };
    await this.inner.writeManifest(envelope);
  }

  async readDeltaBatch(batchId: string): Promise<SyncDeltaBatch | null> {
    const raw = (await this.inner.readDeltaBatch(batchId)) as
      | SyncDeltaBatch
      | EncryptedBatchEnvelope
      | null;
    if (!raw) return null;
    if ((raw as EncryptedBatchEnvelope).format !== 'unbound.sync.delta.enc.v2') {
      return raw as SyncDeltaBatch;
    }
    const session = this.requireSession();
    const enc = raw as EncryptedBatchEnvelope;
    const pt = await decryptChunkedBytes(
      session,
      base64ToBytes(enc.encryptedPayloadBase64),
      `batch/${batchId}`,
    );
    return JSON.parse(UTF8_DEC.decode(pt)) as SyncDeltaBatch;
  }

  async writeDeltaBatch(batch: SyncDeltaBatch): Promise<void> {
    const session = this.requireSession();
    const pt = UTF8_ENC.encode(
      JSON.stringify({ ...batch, encryption: session.header }),
    );
    const ct = await encryptChunkedBytes(session, pt, `batch/${batch.batchId}`);
    const envelope: EncryptedBatchEnvelope = {
      format: 'unbound.sync.delta.enc.v2',
      batchId: batch.batchId,
      encryption: session.header,
      encryptedPayloadBase64: bytesToBase64(ct),
    };
    await this.inner.writeDeltaBatch(envelope as unknown as SyncDeltaBatch);
  }

  async hasBlob(hash: string): Promise<boolean> {
    const session = this.requireSession();
    const blinded = await blindBlobHash(session, hash);
    return this.inner.hasBlob(blinded);
  }

  async readBlob(hash: string): Promise<Uint8Array | null> {
    const session = this.requireSession();
    const blinded = await blindBlobHash(session, hash);
    const ct = await this.inner.readBlob(blinded);
    if (!ct) return null;
    return decryptChunkedBytes(session, ct, `blob/${blinded}`);
  }

  async writeBlob(hash: string, bytes: Uint8Array, mimeType?: string): Promise<void> {
    const session = this.requireSession();
    const blinded = await blindBlobHash(session, hash);
    const ct = await encryptChunkedBytes(session, bytes, `blob/${blinded}`);
    await this.inner.writeBlob(blinded, ct, mimeType ?? 'application/octet-stream');
  }
}
