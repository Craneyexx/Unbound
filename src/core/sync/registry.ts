/**
 * Sync Collection Registry, Logical Dereferencing (WorkshopRecords / DataBankStore),
 * Credential Redaction (zero API Keys in sync payloads), and Binary Asset Reference Extraction.
 * Pure TypeScript (zero React/DOM/Capacitor/Tauri imports, zero artificial business caps).
 */

import type { FilePort, StoragePort } from '@core/ports/index.js';
import { stripConnectionCredentials } from '@core/tavern/sanitize.js';
import type { SyncBlobKind, SyncScopeConfig } from './types.js';
import type { TrackedStoragePort } from './trackedStorage.js';

export const SYNC_META_COL = 'sync_meta';
export const SYNC_TOMBSTONES_COL = 'sync_tombstones';
export const SYNC_BLOBS_COL = 'sync_blobs';
export const SYNC_CONFIG_COL = 'sync_config';

export const INTERNAL_SYNC_COLLECTIONS = new Set<string>([
  SYNC_META_COL,
  SYNC_TOMBSTONES_COL,
  SYNC_BLOBS_COL,
  SYNC_CONFIG_COL,
]);

export const WORKSHOP_MANAGED_COLLECTIONS = new Set<string>([
  'tavern_presets',
  'tavern_cards',
  'tavern_worldbooks',
  'tavern_regex',
  'tavern_quick_replies',
  'tavern_plugins',
]);

export const CORE_SYNC_COLLECTIONS = new Set<string>([
  'theater_sessions',
  'books',
  'book_bookmarks',
  'user_fonts',
  'book_font_prefs',
  'cinema_shots',
  'user_personas',
  'protagonist_templates',
  'theater_action_templates',
  'image_style_presets',
  'tavern_state',
  'tavern_globals',
  'tavern_scheduled_tasks',
  'story_data_bank',
  ...WORKSHOP_MANAGED_COLLECTIONS,
]);

export const SYNCABLE_SETTING_IDS = new Set<string>([
  'theme_v1',
  'reader_prefs_v1',
  'cinema_defaults_v1',
  'tavern_compat_v1',
  'xiaobai_runtime_v1',
  'image_style_selected_v1',
  'tts_settings_v1',
  'tavern_extension_settings_v1',
  'tavern_virtual_storage_v1',
  'reading_time_ledger_v1',
]);

const CREDENTIAL_SANITIZED_SETTINGS = new Set<string>([
  'tavern_extension_settings_v1',
  'tavern_virtual_storage_v1',
]);

const DATA_BANK_FILE_KIND = 'unbound.bank.document.v1';
const WORKSHOP_INLINE_THRESHOLD_BYTES = 1024 * 1024; // placement threshold only, matches WorkshopRecords

/**
 * Determines whether a `(collection, id)` pair is tracked for sync change logs & tombstones.
 */
export function isTrackedForSync(collection: string, id: string): boolean {
  if (!collection || !id) return false;
  if (INTERNAL_SYNC_COLLECTIONS.has(collection)) return false;
  if (collection === 'theater_state' || collection === 'm0_probe') return false;
  if (collection.startsWith('theater_requests:')) return false;
  if (collection === 'settings') {
    return SYNCABLE_SETTING_IDS.has(id);
  }
  if (
    collection === 'theater_drafts' ||
    collection === 'model_profiles' ||
    collection === 'model_options' ||
    collection === 'world_deconstruction_cache'
  ) {
    return true;
  }
  return CORE_SYNC_COLLECTIONS.has(collection);
}

/**
 * Checks whether a tracked `(collection, id)` is included in the current sync scope.
 */
export function isIncludedInScope(
  collection: string,
  id: string,
  scope: SyncScopeConfig,
): boolean {
  if (!isTrackedForSync(collection, id)) return false;
  if (collection === 'theater_drafts') return scope.includeDrafts;
  if (collection === 'model_profiles' || collection === 'model_options') {
    return scope.includeModelProfiles;
  }
  if (collection === 'world_deconstruction_cache') {
    return scope.includeDeconstructionCache;
  }
  if (collection === 'books' || collection === 'book_bookmarks' || collection === 'book_font_prefs') {
    return scope.includeBooks;
  }
  return true;
}

/**
 * Returns every collection that should be scanned during a full snapshot export.
 */
export function listSyncableCollections(scope: SyncScopeConfig): string[] {
  const out = new Set<string>(CORE_SYNC_COLLECTIONS);
  out.add('settings');
  if (!scope.includeBooks) {
    out.delete('books');
    out.delete('book_bookmarks');
    out.delete('book_font_prefs');
  }
  if (scope.includeDrafts) out.add('theater_drafts');
  if (scope.includeModelProfiles) {
    out.add('model_profiles');
    out.add('model_options');
  }
  if (scope.includeDeconstructionCache) {
    out.add('world_deconstruction_cache');
  }
  return Array.from(out).sort();
}

export function isSafeRelativeAssetPath(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\\') || trimmed.includes('\0') || trimmed.startsWith('/')) {
    return false;
  }
  if (/^[a-zA-Z]:/.test(trimmed)) return false;
  const parts = trimmed.split('/');
  return parts.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function workshopFilePathFor(collection: string, payload: Record<string, unknown>): string | undefined {
  const raw = payload.workshopFile;
  if (
    typeof raw === 'string' &&
    /^workshop\/[a-z_]+\/[a-z0-9_]+\.json$/.test(raw) &&
    raw.startsWith(`workshop/${collection}/`)
  ) {
    return raw;
  }
  return undefined;
}

function dataBankFilePathFor(payload: Record<string, unknown>): string | undefined {
  if (payload.fileKind !== DATA_BANK_FILE_KIND || typeof payload.content === 'string') {
    return undefined;
  }
  const raw = payload.contentPath;
  if (typeof raw === 'string' && /^bank\/[a-z0-9_]+\.json$/.test(raw)) {
    return raw;
  }
  return undefined;
}

const SENSITIVE_MODEL_PROFILE_KEYS = new Set([
  'slot',
  'apikey',
  'api_key',
  'secret',
  'token',
  'accesstoken',
  'access_token',
  'password',
  'authorization',
  'headers',
  'authheader',
  'bearertoken',
  'bearer_token',
]);

/**
 * Redacts a `model_profiles` record for sync:
 * Preserves `baseUrl` / `provider` / `model` / `label` / routing metadata,
 * while strictly stripping `slot`, `approvedCleartextBaseUrl`, and any credential fields.
 */
export function sanitizeModelProfileForSync(
  raw: Record<string, unknown>,
): { payload: Record<string, unknown>; strippedCount: number } {
  const out: Record<string, unknown> = {};
  let strippedCount = 0;
  for (const [k, v] of Object.entries(raw)) {
    const lower = k.toLowerCase();
    if (SENSITIVE_MODEL_PROFILE_KEYS.has(lower)) {
      if (v !== null && v !== undefined && v !== '') strippedCount += 1;
      continue;
    }
    if (k === 'approvedCleartextBaseUrl') {
      out.approvedCleartextBaseUrl = null;
      continue;
    }
    out[k] = v;
  }
  if (!('approvedCleartextBaseUrl' in out)) {
    out.approvedCleartextBaseUrl = null;
  }
  return { payload: out, strippedCount };
}

/**
 * Dereferences externalized `WorkshopRecords` / `DataBankStore` payloads and redacts secrets.
 */
export async function readLogicalPayload(
  _storage: StoragePort,
  files: FilePort,
  collection: string,
  id: string,
  rowPayload: Record<string, unknown>,
): Promise<{ payload: Record<string, unknown>; strippedCount: number } | null> {
  let payload: Record<string, unknown> = rowPayload;

  if (WORKSHOP_MANAGED_COLLECTIONS.has(collection)) {
    const externalPath = workshopFilePathFor(collection, rowPayload);
    if (externalPath) {
      const text = await files.readText(externalPath);
      if (!text) return null;
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || parsed.id !== id) return null;
      payload = { ...parsed };
      delete payload.workshopFile;
    } else {
      payload = { ...rowPayload };
      delete payload.workshopFile;
    }
  } else if (collection === 'story_data_bank') {
    const externalPath = dataBankFilePathFor(rowPayload);
    if (externalPath) {
      const text = await files.readText(externalPath);
      if (!text) return null;
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || parsed.id !== id) return null;
      payload = { ...parsed, ...rowPayload, content: parsed.content };
      delete payload.contentPath;
      delete payload.fileKind;
    } else {
      payload = { ...rowPayload };
      delete payload.contentPath;
      delete payload.fileKind;
    }
  }

  if (collection === 'model_profiles') {
    return sanitizeModelProfileForSync(payload);
  }

  if (collection === 'settings' && CREDENTIAL_SANITIZED_SETTINGS.has(id)) {
    const sanitized = stripConnectionCredentials(payload);
    return {
      payload: sanitized.value as Record<string, unknown>,
      strippedCount: sanitized.strippedKeys.length,
    };
  }

  // Defensive strip for workshop creative assets (presets/cards/worldbooks/regex/QR)
  // while preserving raw plugin script source code untouched.
  if (
    collection === 'tavern_presets' ||
    collection === 'tavern_cards' ||
    collection === 'tavern_worldbooks' ||
    collection === 'tavern_regex' ||
    collection === 'tavern_quick_replies'
  ) {
    const sanitized = stripConnectionCredentials(payload);
    return {
      payload: sanitized.value as Record<string, unknown>,
      strippedCount: sanitized.strippedKeys.length,
    };
  }

  return { payload, strippedCount: 0 };
}

function makeUniqueToken(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Persists a remote logical entity into local storage (re-externalizing large workshop/bank
 * records so SQLite cursor rows stay lean, and preserving local Vault slots for matching routes).
 */
export async function writeLogicalPayload(
  trackedStorage: TrackedStoragePort,
  files: FilePort,
  collection: string,
  id: string,
  incoming: Record<string, unknown>,
  rev: string,
  updatedAt: number,
): Promise<void> {
  if (WORKSHOP_MANAGED_COLLECTIONS.has(collection)) {
    const clean = { ...incoming };
    delete clean.workshopFile;
    const prevRow = await trackedStorage.get(collection, id);
    const prevPath = prevRow ? workshopFilePathFor(collection, prevRow.payload) : undefined;
    const json = JSON.stringify(clean);
    const needsExternal =
      Boolean(clean.avatarDataUrl) ||
      (json.length > WORKSHOP_INLINE_THRESHOLD_BYTES / 3 &&
        new TextEncoder().encode(json).length > WORKSHOP_INLINE_THRESHOLD_BYTES);

    if (needsExternal) {
      const nextPath = `workshop/${collection}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.json`;
      await files.writeText(nextPath, json, 'application/json');
      await trackedStorage.applyRemotePut(
        collection,
        id,
        {
          id,
          name: clean.name ?? clean.scriptName,
          workshopFile: nextPath,
        },
        rev,
        updatedAt,
      );
      if (prevPath && prevPath !== nextPath) {
        await files.remove(prevPath).catch(() => undefined);
      }
      return;
    }

    await trackedStorage.applyRemotePut(collection, id, clean, rev, updatedAt);
    if (prevPath) {
      await files.remove(prevPath).catch(() => undefined);
    }
    return;
  }

  if (collection === 'story_data_bank') {
    const clean = { ...incoming };
    delete clean.contentPath;
    delete clean.fileKind;
    const prevRow = await trackedStorage.get(collection, id);
    const prevPath = prevRow ? dataBankFilePathFor(prevRow.payload) : undefined;
    const nextPath = `bank/${makeUniqueToken()}.json`;
    await files.writeText(nextPath, JSON.stringify(clean), 'application/json');
    await trackedStorage.applyRemotePut(
      collection,
      id,
      {
        id,
        title: clean.title,
        scope: clean.scope,
        sessionId: clean.sessionId,
        enabled: clean.enabled,
        tags: clean.tags,
        createdAt: clean.createdAt,
        updatedAt: clean.updatedAt ?? updatedAt,
        fileKind: DATA_BANK_FILE_KIND,
        contentPath: nextPath,
      },
      rev,
      updatedAt,
    );
    if (prevPath && prevPath !== nextPath) {
      await files.remove(prevPath).catch(() => undefined);
    }
    return;
  }

  if (collection === 'model_profiles') {
    const { payload: safeIncoming } = sanitizeModelProfileForSync(incoming);
    const existing = await trackedStorage.get(collection, id);
    const prev = existing?.payload;
    const sameEndpoint =
      prev &&
      prev.provider === safeIncoming.provider &&
      prev.baseUrl === safeIncoming.baseUrl;
    const merged: Record<string, unknown> = {
      ...safeIncoming,
      // Preserve this device's local Keychain/KeyStore slot & cleartext approval when endpoint matches.
      slot: sameEndpoint && typeof prev.slot === 'string' ? prev.slot : null,
      approvedCleartextBaseUrl:
        sameEndpoint && typeof prev.approvedCleartextBaseUrl === 'string'
          ? prev.approvedCleartextBaseUrl
          : null,
    };
    await trackedStorage.applyRemotePut(collection, id, merged, rev, updatedAt);
    return;
  }

  await trackedStorage.applyRemotePut(collection, id, incoming, rev, updatedAt);
}

/**
 * Deletes a logical entity plus any local externalized JSON sidecar file.
 */
export async function deleteLogicalPayload(
  trackedStorage: TrackedStoragePort,
  files: FilePort,
  collection: string,
  id: string,
  deletedAt: number,
  remoteDeviceId: string,
): Promise<void> {
  const prevRow = await trackedStorage.get(collection, id);
  const externalPath = prevRow
    ? WORKSHOP_MANAGED_COLLECTIONS.has(collection)
      ? workshopFilePathFor(collection, prevRow.payload)
      : collection === 'story_data_bank'
        ? dataBankFilePathFor(prevRow.payload)
        : undefined
    : undefined;
  await trackedStorage.applyRemoteDelete(collection, id, deletedAt, remoteDeviceId);
  if (externalPath) {
    await files.remove(externalPath).catch(() => undefined);
  }
}

export interface ExtractedFileRef {
  logicalPath: string;
  kind: SyncBlobKind;
  mimeType?: string;
}

/**
 * Extracts all referenced binary asset paths from a logical entity payload.
 */
export function extractEntityFileRefs(
  collection: string,
  payload: Record<string, unknown>,
): ExtractedFileRef[] {
  const refs: ExtractedFileRef[] = [];
  const seen = new Set<string>();
  const add = (path: unknown, kind: SyncBlobKind, mimeType?: unknown) => {
    if (!isSafeRelativeAssetPath(path) || seen.has(path)) return;
    seen.add(path);
    refs.push({
      logicalPath: path,
      kind,
      ...(typeof mimeType === 'string' && mimeType.trim() ? { mimeType: mimeType.trim() } : {}),
    });
  };

  if (collection === 'books') {
    add(
      payload.filePath,
      'book',
      payload.format === 'epub' ? 'application/epub+zip' : 'text/plain; charset=utf-8',
    );
    add(payload.coverPath, 'cover', payload.coverMimeType);
  } else if (collection === 'user_fonts') {
    add(payload.filePath, 'font', payload.mimeType);
  } else if (collection === 'cinema_shots') {
    add(payload.filePath, 'cinema', payload.mimeType);
    add(payload.previewPath, 'cinema_preview', payload.previewMimeType ?? 'image/jpeg');
  } else if (collection === 'theater_sessions') {
    const profile = payload.protagonistProfile as Record<string, unknown> | null | undefined;
    if (profile && typeof profile === 'object') {
      add(profile.portraitFilePath, 'portrait');
    }
    const cast = payload.castDossiers;
    if (Array.isArray(cast)) {
      for (const member of cast) {
        if (member && typeof member === 'object') {
          add((member as Record<string, unknown>).portraitFilePath, 'portrait');
        }
      }
    }
  } else if (collection === 'protagonist_templates') {
    const profile = payload.profile as Record<string, unknown> | null | undefined;
    if (profile && typeof profile === 'object') {
      add(profile.portraitFilePath, 'portrait');
    }
  }

  return refs;
}

export function isLightweightBlobKind(kind: SyncBlobKind): boolean {
  return kind === 'cover' || kind === 'cinema_preview';
}
