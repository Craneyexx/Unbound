import { Capacitor } from '@capacitor/core';
import { UnboundBridgeStreamAdapter, UnboundBridgeVaultAdapter } from '@adapters/bridge/unboundBridgeAdapter.js';
import { CapacitorFileAdapter } from '@adapters/capacitor/nativeFiles.js';
import { CapacitorSqliteStorageAdapter } from '@adapters/capacitor/sqliteStorage.js';
import { isTauriRuntime } from '@adapters/tauri/detect.js';
import { TauriSecretVaultAdapter, TauriStreamHttpAdapter } from '@adapters/tauri/tauriBridge.js';
import { TauriFileAdapter } from '@adapters/tauri/tauriFiles.js';
import { TauriSqliteStorageAdapter } from '@adapters/tauri/tauriStorage.js';
import { IndexedDbFileAdapter } from '@adapters/web/indexedDbFiles.js';
import { IndexedDbStorageAdapter } from '@adapters/web/indexedDbStorage.js';
import type { AppRuntimePorts } from '@core/ports/index.js';
import { TrackedStoragePort } from '@core/sync/trackedStorage.js';

let cachedRuntime: AppRuntimePorts | null = null;

export async function getRuntimePorts(): Promise<AppRuntimePorts> {
  if (cachedRuntime) return cachedRuntime;

  let runtime: AppRuntimePorts;
  if (isTauriRuntime()) {
    const tracked = new TrackedStoragePort(new TauriSqliteStorageAdapter());
    runtime = {
      storage: tracked,
      syncTracker: tracked,
      files: new TauriFileAdapter(),
      http: new TauriStreamHttpAdapter(),
      vault: new TauriSecretVaultAdapter(),
    };
  } else if (Capacitor.isNativePlatform()) {
    const tracked = new TrackedStoragePort(new CapacitorSqliteStorageAdapter());
    runtime = {
      storage: tracked,
      syncTracker: tracked,
      files: new CapacitorFileAdapter(),
      http: new UnboundBridgeStreamAdapter(),
      vault: new UnboundBridgeVaultAdapter(),
    };
  } else {
    const tracked = new TrackedStoragePort(new IndexedDbStorageAdapter());
    runtime = {
      storage: tracked,
      syncTracker: tracked,
      files: new IndexedDbFileAdapter(),
      http: new UnboundBridgeStreamAdapter(),
      vault: new UnboundBridgeVaultAdapter(),
    };
  }

  await Promise.all([runtime.storage.init(), runtime.files.init()]);

  cachedRuntime = runtime;
  return cachedRuntime;
}
