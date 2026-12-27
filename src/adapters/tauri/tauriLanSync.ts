/**
 * Safe Tauri v2 frontend bridge for the built-in Rust LAN Sync Host.
 * Zero top-level `@tauri-apps/api` imports so Web / Android / iOS bundles stay unaffected.
 */
import { isTauriRuntime, tauriInvoke } from './detect.js';

export interface LanSyncHostStatus {
  running: boolean;
  port: number | null;
  lanIp: string;
  url: string | null;
  loopbackUrl: string | null;
  token: string | null;
  pairingCode: string | null;
  repoDir: string;
}

export async function startLanSyncHost(port?: number): Promise<LanSyncHostStatus> {
  return tauriInvoke<LanSyncHostStatus>('lan_sync_start', { port: port ?? null });
}

export async function stopLanSyncHost(): Promise<LanSyncHostStatus> {
  return tauriInvoke<LanSyncHostStatus>('lan_sync_stop');
}

export async function getLanSyncHostStatus(): Promise<LanSyncHostStatus> {
  return tauriInvoke<LanSyncHostStatus>('lan_sync_status');
}

export async function rotateLanSyncToken(): Promise<LanSyncHostStatus> {
  return tauriInvoke<LanSyncHostStatus>('lan_sync_rotate_token');
}

export async function onLanSyncRemoteUpdated(callback: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('unbound://lan-sync-updated', () => {
    callback();
  });
}
