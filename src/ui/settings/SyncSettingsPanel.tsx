/**
 * SyncSettingsPanel (Slices C & D) — Unified Cross-Platform Sync UI embedded inside
 * Settings -> 密钥保险箱与开放归档 (keeps Stage 6E 4-module top-level layout untouched).
 *
 * Supports:
 * - WebDAV (Jianguoyun / Alist / NAS) via native UnboundBridge / Tauri reqwest (zero CORS)
 * - LAN Direct (Windows Tauri built-in Rust host + phone 1-tap pairing code + Vault Bearer token)
 * - Cloudflare R2 (zero-dependency free Worker proxy + Vault Bearer token, zero client SigV4)
 * - Optional Passphrase E2EE (Envelope DEK + chunked AES-256-GCM + Recovery Key + HMAC-blinded dedup)
 * - Auto-sync (startup / foreground / debounced write) & granular sync scope switches
 */

import { useEffect, useState } from 'react';
import { isTauriRuntime } from '@adapters/tauri/detect.js';
import {
  getLanSyncHostStatus,
  rotateLanSyncToken,
  startLanSyncHost,
  stopLanSyncHost,
  type LanSyncHostStatus,
} from '@adapters/tauri/tauriLanSync.js';
import { normalizeEndpointUrl } from '@core/net/endpointPolicy.js';
import {
  BearerHttpSyncTransport,
  clearBearerSyncToken,
  clearWebDavCredentials,
  createDefaultBearerSyncConfig,
  DEFAULT_LAN_VAULT_SLOT,
  DEFAULT_R2_VAULT_SLOT,
  DEFAULT_WEBDAV_SYNC_CONFIG,
  parseLanPairingCode,
  storeBearerSyncToken,
  storeWebDavCredentials,
  WebDavSyncTransport,
  type BearerSyncConfig,
  type SyncChannelId,
  type SyncSchedulerSnapshot,
  type SyncSessionController,
  type WebDavSyncConfig,
} from '@core/sync/index.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { FolioSwitch, SlidingSegmented, YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Ink } from './SettingsTools.js';

type SyncChannelTab = 'webdav' | 'lan' | 'r2';

export interface SyncSettingsPanelProps {
  controller?: SyncSessionController;
  onSyncPulled?: () => Promise<void>;
}

const INITIAL_SNAP: SyncSchedulerSnapshot = {
  phase: 'idle',
  lastSyncedAt: null,
  lastReport: null,
  lastError: null,
  activeConflicts: [],
};

function tabToChannel(tab: SyncChannelTab): SyncChannelId {
  if (tab === 'lan') return 'lan-direct';
  if (tab === 'r2') return 'r2-worker';
  return 'webdav';
}

function channelToTab(ch: SyncChannelId): SyncChannelTab {
  if (ch === 'lan-direct') return 'lan';
  if (ch === 'r2-worker') return 'r2';
  return 'webdav';
}

function formatTime(ts: number | null): string {
  if (!ts) return '尚未同步';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return new Date(ts).toISOString();
  }
}

export function SyncSettingsPanel({ controller, onSyncPulled }: SyncSettingsPanelProps) {
  const isDesktopHost = isTauriRuntime();
  const [channel, setChannel] = useState<SyncChannelTab>('webdav');
  const [config, setConfig] = useState<WebDavSyncConfig>(DEFAULT_WEBDAV_SYNC_CONFIG);
  const [urlInput, setUrlInput] = useState('');
  const [userInput, setUserInput] = useState('');
  const [passInput, setPassInput] = useState('');
  const [cleartextOk, setCleartextOk] = useState(false);
  const [hasStoredPass, setHasStoredPass] = useState(false);

  // LAN Direct states
  const [lanConfig, setLanConfig] = useState<BearerSyncConfig>(() =>
    createDefaultBearerSyncConfig(DEFAULT_LAN_VAULT_SLOT),
  );
  const [lanPairInput, setLanPairInput] = useState('');
  const [lanUrlInput, setLanUrlInput] = useState('');
  const [lanTokenInput, setLanTokenInput] = useState('');
  const [lanCleartextOk, setLanCleartextOk] = useState(false);
  const [hasStoredLanToken, setHasStoredLanToken] = useState(false);
  const [lanHostStatus, setLanHostStatus] = useState<LanSyncHostStatus | null>(null);

  // Cloudflare R2 Worker states
  const [r2Config, setR2Config] = useState<BearerSyncConfig>(() =>
    createDefaultBearerSyncConfig(DEFAULT_R2_VAULT_SLOT),
  );
  const [r2UrlInput, setR2UrlInput] = useState('');
  const [r2TokenInput, setR2TokenInput] = useState('');
  const [r2CleartextOk, setR2CleartextOk] = useState(false);
  const [hasStoredR2Token, setHasStoredR2Token] = useState(false);

  const [snap, setSnap] = useState<SyncSchedulerSnapshot>(INITIAL_SNAP);

  // E2EE states
  const [e2eePass, setE2eePass] = useState('');
  const [e2eeConfirm, setE2eeConfirm] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [generatedRecovery, setGeneratedRecovery] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!controller) return;
    const unsub = controller.scheduler.subscribe(setSnap);
    void (async () => {
      const [activeCh, cfg, lCfg, rCfg] = await Promise.all([
        controller.loadActiveChannel(),
        controller.loadWebDavConfig(),
        controller.loadLanConfig(),
        controller.loadR2Config(),
      ]);
      setChannel(channelToTab(activeCh));
      setConfig(cfg);
      setUrlInput(cfg.baseUrl);
      setUserInput(cfg.username);
      setCleartextOk(Boolean(cfg.approvedCleartextBaseUrl));
      setHasStoredPass(await controller.hasStoredWebDavSecret(cfg.vaultSlot));

      setLanConfig(lCfg);
      setLanUrlInput(lCfg.baseUrl);
      setLanCleartextOk(Boolean(lCfg.approvedCleartextBaseUrl));
      setHasStoredLanToken(await controller.hasStoredSecret(lCfg.vaultSlot));

      setR2Config(rCfg);
      setR2UrlInput(rCfg.baseUrl);
      setR2CleartextOk(Boolean(rCfg.approvedCleartextBaseUrl));
      setHasStoredR2Token(await controller.hasStoredSecret(rCfg.vaultSlot));
      setUnlocked(controller.isUnlocked);

      if (isDesktopHost) {
        try {
          setLanHostStatus(await getLanSyncHostStatus());
        } catch {
          // ignore probe error
        }
      }
    })();
    return unsub;
  }, [controller, isDesktopHost]);

  if (!controller) return null;

  const endpointCheck = urlInput.trim() ? normalizeEndpointUrl(urlInput) : null;
  const needsCleartext = Boolean(endpointCheck?.ok && endpointCheck.endpoint.requiresCleartextApproval);
  const savedEndpoint = config.baseUrl ? normalizeEndpointUrl(config.baseUrl) : null;
  const sameSavedOrigin =
    endpointCheck?.ok &&
    savedEndpoint?.ok &&
    endpointCheck.endpoint.baseUrl === savedEndpoint.endpoint.baseUrl;

  const lanEndpointCheck = lanUrlInput.trim() ? normalizeEndpointUrl(lanUrlInput) : null;
  const lanNeedsCleartext = Boolean(
    lanEndpointCheck?.ok && lanEndpointCheck.endpoint.requiresCleartextApproval,
  );
  const savedLanEndpoint = lanConfig.baseUrl ? normalizeEndpointUrl(lanConfig.baseUrl) : null;
  const sameSavedLanOrigin =
    lanEndpointCheck?.ok &&
    savedLanEndpoint?.ok &&
    lanEndpointCheck.endpoint.baseUrl === savedLanEndpoint.endpoint.baseUrl;

  const r2EndpointCheck = r2UrlInput.trim() ? normalizeEndpointUrl(r2UrlInput) : null;
  const r2NeedsCleartext = Boolean(
    r2EndpointCheck?.ok && r2EndpointCheck.endpoint.requiresCleartextApproval,
  );
  const savedR2Endpoint = r2Config.baseUrl ? normalizeEndpointUrl(r2Config.baseUrl) : null;
  const sameSavedR2Origin =
    r2EndpointCheck?.ok &&
    savedR2Endpoint?.ok &&
    r2EndpointCheck.endpoint.baseUrl === savedR2Endpoint.endpoint.baseUrl;

  const e2eeEnabled = config.e2eeEnabled || lanConfig.e2eeEnabled || r2Config.e2eeEnabled;
  const activeScope =
    channel === 'lan' ? lanConfig.scope : channel === 'r2' ? r2Config.scope : config.scope;
  const activeAutoSync =
    channel === 'lan' ? lanConfig.autoSync : channel === 'r2' ? r2Config.autoSync : config.autoSync;

  async function switchChannel(tab: SyncChannelTab) {
    setChannel(tab);
    setNotice('');
    setErrorMsg('');
    if (!controller) return;
    await controller.saveActiveChannel(tabToChannel(tab));
  }

  async function saveConfig(nextOverride?: Partial<WebDavSyncConfig>): Promise<WebDavSyncConfig | null> {
    if (!controller) return null;
    setErrorMsg('');
    setNotice('');
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl) {
      setErrorMsg('请先填写 WebDAV 服务器目录地址。');
      return null;
    }
    const parsed = normalizeEndpointUrl(trimmedUrl);
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return null;
    }
    if (parsed.endpoint.requiresCleartextApproval && !cleartextOk) {
      setErrorMsg('局域网或明文 HTTP 地址须先勾选安全确认后再保存。');
      return null;
    }

    const baseWithSlash = parsed.endpoint.baseUrl.endsWith('/')
      ? parsed.endpoint.baseUrl
      : `${parsed.endpoint.baseUrl}/`;
    const approved = parsed.endpoint.requiresCleartextApproval ? parsed.endpoint.baseUrl : null;
    const trimmedUser = userInput.trim();
    const vaultSlot = config.vaultSlot;

    if (passInput) {
      await storeWebDavCredentials(controller.vaultPort, baseWithSlash, trimmedUser, passInput, vaultSlot);
      setHasStoredPass(true);
      setPassInput('');
    } else if (!sameSavedOrigin && hasStoredPass) {
      await clearWebDavCredentials(controller.vaultPort, vaultSlot);
      setHasStoredPass(false);
    }

    const next: WebDavSyncConfig = {
      ...config,
      ...nextOverride,
      enabled: nextOverride?.enabled ?? true,
      baseUrl: baseWithSlash,
      approvedCleartextBaseUrl: approved,
      username: trimmedUser,
      vaultSlot,
    };
    const saved = await controller.saveWebDavConfig(next);
    await controller.saveActiveChannel('webdav');
    setConfig(saved);
    setUrlInput(saved.baseUrl);
    setCleartextOk(Boolean(saved.approvedCleartextBaseUrl));
    setNotice('WebDAV 同步配置已保存（密码仅存于本机系统密钥库）。');
    tactile.confirm();
    return saved;
  }

  async function saveLanConfigFromForm(
    overrideUrl?: string,
    overrideToken?: string,
    overrideCleartext?: boolean,
  ): Promise<BearerSyncConfig | null> {
    if (!controller) return null;
    setErrorMsg('');
    setNotice('');
    const trimmedUrl = (overrideUrl ?? lanUrlInput).trim();
    if (!trimmedUrl) {
      setErrorMsg('请先填写或粘贴局域网宿主地址。');
      return null;
    }
    const parsed = normalizeEndpointUrl(trimmedUrl);
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return null;
    }
    const allowClear = overrideCleartext ?? lanCleartextOk;
    if (parsed.endpoint.requiresCleartextApproval && !allowClear) {
      setErrorMsg('局域网明文 HTTP 地址须先勾选安全确认后再保存。');
      return null;
    }

    const baseUrl = parsed.endpoint.baseUrl.replace(/\/+$/, '');
    const approved = parsed.endpoint.requiresCleartextApproval ? parsed.endpoint.baseUrl : null;
    const vaultSlot = lanConfig.vaultSlot;
    const tokenToStore = (overrideToken ?? lanTokenInput).trim();
    const prevParsed = lanConfig.baseUrl ? normalizeEndpointUrl(lanConfig.baseUrl) : null;
    const isSameOrigin = prevParsed?.ok && prevParsed.endpoint.baseUrl === parsed.endpoint.baseUrl;

    if (tokenToStore) {
      await storeBearerSyncToken(controller.vaultPort, baseUrl, tokenToStore, vaultSlot);
      setHasStoredLanToken(true);
      setLanTokenInput('');
    } else if (!isSameOrigin && hasStoredLanToken) {
      await clearBearerSyncToken(controller.vaultPort, vaultSlot);
      setHasStoredLanToken(false);
    }

    const next: BearerSyncConfig = {
      ...lanConfig,
      enabled: true,
      baseUrl,
      approvedCleartextBaseUrl: approved,
      vaultSlot,
      e2eeEnabled: e2eeEnabled,
    };
    const saved = await controller.saveLanConfig(next);
    await controller.saveActiveChannel('lan-direct');
    setLanConfig(saved);
    setLanUrlInput(saved.baseUrl);
    setLanCleartextOk(Boolean(saved.approvedCleartextBaseUrl));
    setNotice('局域网直连配置已保存（配对令牌仅存于本机系统密钥库）。');
    tactile.confirm();
    return saved;
  }

  async function saveR2ConfigFromForm(): Promise<BearerSyncConfig | null> {
    if (!controller) return null;
    setErrorMsg('');
    setNotice('');
    const trimmedUrl = r2UrlInput.trim();
    if (!trimmedUrl) {
      setErrorMsg('请先填写 Cloudflare R2 Worker 地址。');
      return null;
    }
    const parsed = normalizeEndpointUrl(trimmedUrl);
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return null;
    }
    if (parsed.endpoint.requiresCleartextApproval && !r2CleartextOk) {
      setErrorMsg('明文 HTTP 地址须先勾选安全确认后再保存。');
      return null;
    }

    const baseUrl = parsed.endpoint.baseUrl.replace(/\/+$/, '');
    const approved = parsed.endpoint.requiresCleartextApproval ? parsed.endpoint.baseUrl : null;
    const vaultSlot = r2Config.vaultSlot;
    const tokenToStore = r2TokenInput.trim();
    const prevParsed = r2Config.baseUrl ? normalizeEndpointUrl(r2Config.baseUrl) : null;
    const isSameOrigin = prevParsed?.ok && prevParsed.endpoint.baseUrl === parsed.endpoint.baseUrl;

    if (tokenToStore) {
      await storeBearerSyncToken(controller.vaultPort, baseUrl, tokenToStore, vaultSlot);
      setHasStoredR2Token(true);
      setR2TokenInput('');
    } else if (!isSameOrigin && hasStoredR2Token) {
      await clearBearerSyncToken(controller.vaultPort, vaultSlot);
      setHasStoredR2Token(false);
    }

    const next: BearerSyncConfig = {
      ...r2Config,
      enabled: true,
      baseUrl,
      approvedCleartextBaseUrl: approved,
      vaultSlot,
      e2eeEnabled,
    };
    const saved = await controller.saveR2Config(next);
    await controller.saveActiveChannel('r2-worker');
    setR2Config(saved);
    setR2UrlInput(saved.baseUrl);
    setR2CleartextOk(Boolean(saved.approvedCleartextBaseUrl));
    setNotice('Cloudflare R2 配置已保存（SYNC_TOKEN 仅存于本机系统密钥库）。');
    tactile.confirm();
    return saved;
  }

  function handleParsePairingCode() {
    setErrorMsg('');
    setNotice('');
    try {
      const { url, token } = parseLanPairingCode(lanPairInput);
      setLanUrlInput(url);
      setLanTokenInput(token);
      setLanCleartextOk(url.startsWith('http://'));
      setLanPairInput('');
      setNotice('已解析配对码，请核对地址并点击「测试连接」或「立即同步」。');
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '配对码解析失败。');
    }
  }

  async function handleStartLanHost() {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const st = await startLanSyncHost();
      setLanHostStatus(st);
      if (st.loopbackUrl && st.token) {
        const saved = await saveLanConfigFromForm(st.loopbackUrl, st.token, true);
        if (saved) {
          setNotice(
            `局域网同步宿主已启动（${st.url}）。请把下方配对码复制给手机端粘贴连接。首次开启若被防火墙拦截，请允许专用网络访问。`,
          );
        }
      }
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '启动局域网宿主失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleStopLanHost() {
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      setLanHostStatus(await stopLanSyncHost());
      setNotice('已停止本机局域网同步宿主。');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '停止局域网宿主失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleRotateLanToken() {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const st = await rotateLanSyncToken();
      setLanHostStatus(st);
      if (st.loopbackUrl && st.token) {
        await saveLanConfigFromForm(st.loopbackUrl, st.token, true);
      }
      setNotice('已重置配对令牌，请重新向手机端粘贴最新配对码。');
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '重置配对令牌失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestWebDav() {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const saved = await saveConfig();
      if (!saved) return;
      const hasSecret = await controller.hasStoredWebDavSecret(saved.vaultSlot);
      const transport = new WebDavSyncTransport(controller.httpPort, saved, { hasAuth: hasSecret });
      const res = await transport.testConnection();
      if (res.ok) {
        setNotice(res.message);
        tactile.confirm();
      } else {
        setErrorMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '连接测试失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestLan() {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const saved = await saveLanConfigFromForm();
      if (!saved) return;
      const transport = new BearerHttpSyncTransport('lan-direct', controller.httpPort, saved);
      const res = await transport.testConnection();
      if (res.ok) {
        setNotice(res.message);
        tactile.confirm();
      } else {
        setErrorMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '局域网连接测试失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestR2() {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const saved = await saveR2ConfigFromForm();
      if (!saved) return;
      const transport = new BearerHttpSyncTransport('r2-worker', controller.httpPort, saved);
      const res = await transport.testConnection();
      if (res.ok) {
        setNotice(res.message);
        tactile.confirm();
      } else {
        setErrorMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cloudflare R2 连接测试失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncNow(targetTab: SyncChannelTab) {
    if (!controller || busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      if (targetTab === 'webdav') {
        if (urlInput.trim() && (urlInput.trim() !== config.baseUrl || passInput || userInput.trim() !== config.username)) {
          const saved = await saveConfig();
          if (!saved) return;
        }
        await controller.saveActiveChannel('webdav');
      } else if (targetTab === 'lan') {
        if (lanUrlInput.trim() && (lanUrlInput.trim() !== lanConfig.baseUrl || lanTokenInput)) {
          const saved = await saveLanConfigFromForm();
          if (!saved) return;
        }
        await controller.saveActiveChannel('lan-direct');
      } else {
        if (r2UrlInput.trim() && (r2UrlInput.trim() !== r2Config.baseUrl || r2TokenInput)) {
          const saved = await saveR2ConfigFromForm();
          if (!saved) return;
        }
        await controller.saveActiveChannel('r2-worker');
      }

      const report = await controller.scheduler.runNow();
      if (!report) {
        setErrorMsg(controller.scheduler.getSnapshot().lastError ?? '远端已加密，请先解锁同步口令。');
        return;
      }
      await onSyncPulled?.();
      const forkText = report.forkedConflicts.length
        ? `；检测到 ${report.forkedConflicts.length} 处剧场并发分叉，已自动存为独立分支保留双方正文。`
        : '。';
      setNotice(
        `同步完成：推送 ${report.pushedRecords} 条、拉取 ${report.pulledRecords} 条、删除 ${report.deletedRecords} 条、上传 ${report.blobsUploaded} / 下载 ${report.blobsDownloaded} / 延迟 ${report.blobsDeferred} 个资源${forkText}`,
      );
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '同步未完成，请核对网络与服务状态。');
    } finally {
      setBusy(false);
    }
  }

  async function handleEnableE2ee() {
    if (!controller || busy) return;
    setErrorMsg('');
    setNotice('');
    if (e2eePass.length < 4) {
      setErrorMsg('同步口令至少需要 4 个字符。');
      return;
    }
    if (e2eePass !== e2eeConfirm) {
      setErrorMsg('两次输入的同步口令不一致。');
      return;
    }
    setBusy(true);
    try {
      const { recoveryKey } = await controller.enableNewE2ee(e2eePass);
      setGeneratedRecovery(recoveryKey);
      setUnlocked(true);
      setConfig((prev) => ({ ...prev, e2eeEnabled: true }));
      setLanConfig((prev) => ({ ...prev, e2eeEnabled: true }));
      setR2Config((prev) => ({ ...prev, e2eeEnabled: true }));
      setE2eePass('');
      setE2eeConfirm('');
      setNotice('已开启可选端到端加密，请务必妥善保存下方恢复密钥（忘记口令只能通过恢复密钥找回）。');
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '开启端到端加密失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlockPassphrase() {
    if (!controller || busy) return;
    setErrorMsg('');
    setNotice('');
    setBusy(true);
    try {
      await controller.unlockWithPassphrase(e2eePass);
      setUnlocked(true);
      setE2eePass('');
      setNotice('端到端加密已解锁，现在可以立即同步。');
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '解锁失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlockRecovery() {
    if (!controller || busy) return;
    setErrorMsg('');
    setNotice('');
    setBusy(true);
    try {
      await controller.unlockWithRecoveryKey(recoveryInput);
      setUnlocked(true);
      setRecoveryInput('');
      setNotice('已通过恢复密钥解锁端到端加密。');
      tactile.confirm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复密钥校验失败。');
    } finally {
      setBusy(false);
    }
  }

  async function updateScope(patch: Partial<WebDavSyncConfig['scope']>) {
    if (!controller) return;
    const nextScope = { ...activeScope, ...patch };
    const [savedDav, savedLan, savedR2] = await Promise.all([
      controller.saveWebDavConfig({ ...config, scope: nextScope }),
      controller.saveLanConfig({ ...lanConfig, scope: nextScope }),
      controller.saveR2Config({ ...r2Config, scope: nextScope }),
    ]);
    setConfig(savedDav);
    setLanConfig(savedLan);
    setR2Config(savedR2);
  }

  async function updateAutoSync(autoSync: boolean) {
    if (!controller) return;
    const [savedDav, savedLan, savedR2] = await Promise.all([
      controller.saveWebDavConfig({ ...config, autoSync }),
      controller.saveLanConfig({ ...lanConfig, autoSync }),
      controller.saveR2Config({ ...r2Config, autoSync }),
    ]);
    setConfig(savedDav);
    setLanConfig(savedLan);
    setR2Config(savedR2);
  }

  const phaseLabel =
    snap.phase === 'syncing'
      ? '同步中…'
      : snap.phase === 'ok'
        ? '已同步'
        : snap.phase === 'locked'
          ? '待解锁口令'
          : snap.phase === 'error'
            ? '同步异常'
            : '待配置';

  const anyEnabled = config.enabled || lanConfig.enabled || r2Config.enabled;

  return (
    <section className="pref-card pref-stack" data-testid="sync-settings-panel">
      <div className="pref-vault-head">
        <YueSealBadge tone="azure" size={38} selected={anyEnabled}>
          <Ink name="archive" size={18} />
        </YueSealBadge>
        <div className="pref-vault-copy">
          <h3>三端云同步</h3>
          <small>
            {phaseLabel} · 上次：{formatTime(snap.lastSyncedAt)}
          </small>
        </div>
        <span className="pref-vault-pill">
          {e2eeEnabled ? (unlocked ? 'E2EE 已解锁' : 'E2EE 已锁定') : 'HTTPS / 明文'}
        </span>
      </div>

      <SlidingSegmented<SyncChannelTab>
        label="同步通道切换"
        value={channel}
        onChange={(t) => void switchChannel(t)}
        options={[
          { value: 'webdav', label: 'WebDAV', testId: 'sync-tab-webdav' },
          { value: 'lan', label: '局域网', testId: 'sync-tab-lan' },
          { value: 'r2', label: 'CF R2', testId: 'sync-tab-r2' },
        ]}
      />

      {channel === 'webdav' && (
        <div className="pref-stack">
          <p className="ub-muted" style={{ margin: 0 }}>
            支持坚果云、Alist、Nextcloud 与自建 NAS。凭据仅存于系统安全密钥库，原生直连无跨域限制；剧场双端分叉时自动保留双方正文。
          </p>

          <label className="pref-stack" style={{ gap: 4 }}>
            <small>WebDAV 目录地址</small>
            <input
              type="url"
              className="ub-input"
              data-testid="sync-webdav-url"
              placeholder="例如 https://dav.jianguoyun.com/dav/Unbound/"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
          </label>

          <div className="pref-exports">
            <label className="pref-stack" style={{ gap: 4 }}>
              <small>用户名（无需认证可留空）</small>
              <input
                type="text"
                className="ub-input"
                data-testid="sync-webdav-user"
                value={userInput}
                onChange={(e) => setUserInput(e.target.value)}
              />
            </label>
            <label className="pref-stack" style={{ gap: 4 }}>
              <small>{hasStoredPass && sameSavedOrigin ? '密码（留空保留原密码）' : '应用专用密码'}</small>
              <input
                type="password"
                className="ub-input"
                data-testid="sync-webdav-pass"
                placeholder={hasStoredPass && sameSavedOrigin ? '已安全保存于密钥库' : '填写 WebDAV 密码'}
                value={passInput}
                onChange={(e) => setPassInput(e.target.value)}
              />
            </label>
          </div>

          {needsCleartext && (
            <label
              className="pref-check"
              data-testid="sync-webdav-cleartext-wrap"
              style={{ display: 'flex', alignItems: 'flex-start', gap: 8, lineHeight: 1.45 }}
            >
              <input
                type="checkbox"
                data-testid="sync-webdav-cleartext"
                style={{ marginTop: 3, flexShrink: 0 }}
                checked={cleartextOk}
                onChange={(e) => setCleartextOk(e.target.checked)}
              />
              <span>确认通过局域网/明文 HTTP 连接该地址（仅限可信 Wi-Fi）</span>
            </label>
          )}

          <div className="pref-exports">
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-save-webdav"
              disabled={busy}
              onClick={() => void saveConfig()}
            >
              保存配置
            </button>
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-test"
              disabled={busy}
              onClick={() => void handleTestWebDav()}
            >
              测试连接
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-sync-now"
              disabled={busy}
              onClick={() => void handleSyncNow('webdav')}
            >
              {busy || snap.phase === 'syncing' ? '同步中…' : '立即同步'}
            </button>
          </div>
        </div>
      )}

      {channel === 'lan' && (
        <div className="pref-stack" data-testid="sync-lan-section">
          {isDesktopHost && (
            <div className="pref-note pref-stack" data-testid="sync-lan-host-box">
              <div className="pref-split">
                <strong>Windows 本机局域网同步宿主</strong>
                <small>{lanHostStatus?.running ? `运行中 · ${lanHostStatus.url}` : '未开启'}</small>
              </div>
              <p className="ub-muted" style={{ margin: 0 }}>
                开启后，同一 Wi-Fi / Tailscale 下的手机端粘贴配对码即可千兆直连互传大书与画廊，不经过任何云端。
              </p>
              <div className="pref-exports">
                {lanHostStatus?.running ? (
                  <>
                    <button
                      type="button"
                      className="ub-btn"
                      data-testid="btn-lan-host-rotate"
                      disabled={busy}
                      onClick={() => void handleRotateLanToken()}
                    >
                      重置令牌
                    </button>
                    <button
                      type="button"
                      className="ub-btn"
                      data-testid="btn-lan-host-stop"
                      disabled={busy}
                      onClick={() => void handleStopLanHost()}
                    >
                      停止服务
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ub-btn ub-btn-primary"
                    data-testid="btn-lan-host-start"
                    disabled={busy}
                    onClick={() => void handleStartLanHost()}
                  >
                    开启局域网同步服务
                  </button>
                )}
              </div>
              {lanHostStatus?.running && lanHostStatus.pairingCode && (
                <div className="pref-stack" style={{ gap: 6 }}>
                  <small>手机端配对码（请勿公开泄露）：</small>
                  <code className="ub-mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>
                    {lanHostStatus.pairingCode}
                  </code>
                  <CopyButton
                    testId="btn-copy-lan-pairing"
                    label="复制配对码"
                    value={async () => lanHostStatus.pairingCode ?? ''}
                  />
                </div>
              )}
            </div>
          )}

          <p className="ub-muted" style={{ margin: 0 }}>
            在同一 Wi-Fi 或 Tailscale 下粘贴 Windows 电脑端生成的配对码，即可直连千兆互传；配对令牌仅存于本机系统密钥库。
          </p>

          <div className="pref-stack" style={{ gap: 6 }}>
            <small>一键粘贴配对码（unbound-lan://pair?...）</small>
            <div className="pref-exports">
              <input
                type="text"
                className="ub-input"
                data-testid="sync-lan-pair-input"
                placeholder="粘贴电脑端复制的配对码"
                value={lanPairInput}
                onChange={(e) => setLanPairInput(e.target.value)}
              />
              <button
                type="button"
                className="ub-btn"
                data-testid="btn-sync-lan-parse"
                disabled={busy || !lanPairInput.trim()}
                onClick={handleParsePairingCode}
              >
                解析填入
              </button>
            </div>
          </div>

          <label className="pref-stack" style={{ gap: 4 }}>
            <small>局域网宿主地址</small>
            <input
              type="url"
              className="ub-input"
              data-testid="sync-lan-url"
              placeholder="例如 http://192.168.1.8:47832"
              value={lanUrlInput}
              onChange={(e) => setLanUrlInput(e.target.value)}
            />
          </label>

          <label className="pref-stack" style={{ gap: 4 }}>
            <small>
              {hasStoredLanToken && sameSavedLanOrigin ? '配对令牌（留空保留原令牌）' : '配对令牌（Bearer Token）'}
            </small>
            <input
              type="password"
              className="ub-input"
              data-testid="sync-lan-token"
              placeholder={hasStoredLanToken && sameSavedLanOrigin ? '已安全保存于密钥库' : '填写或解析配对令牌'}
              value={lanTokenInput}
              onChange={(e) => setLanTokenInput(e.target.value)}
            />
          </label>

          {lanNeedsCleartext && (
            <label
              className="pref-check"
              style={{ display: 'flex', alignItems: 'flex-start', gap: 8, lineHeight: 1.45 }}
            >
              <input
                type="checkbox"
                data-testid="sync-lan-cleartext"
                style={{ marginTop: 3, flexShrink: 0 }}
                checked={lanCleartextOk}
                onChange={(e) => setLanCleartextOk(e.target.checked)}
              />
              <span>确认通过局域网明文 HTTP 连接该主机（仅限可信 Wi-Fi）</span>
            </label>
          )}

          <div className="pref-exports">
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-save-lan"
              disabled={busy}
              onClick={() => void saveLanConfigFromForm()}
            >
              保存配置
            </button>
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-test-lan"
              disabled={busy}
              onClick={() => void handleTestLan()}
            >
              测试连接
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-sync-now-lan"
              disabled={busy}
              onClick={() => void handleSyncNow('lan')}
            >
              {busy || snap.phase === 'syncing' ? '同步中…' : '立即同步'}
            </button>
          </div>
        </div>
      )}

      {channel === 'r2' && (
        <div className="pref-stack" data-testid="sync-r2-section">
          <p className="ub-muted" style={{ margin: 0 }}>
            通过自部署 Cloudflare R2 免费 Worker 代理三端同步（10 GB 免费存储、零下行流量费）。客户端无需 AWS / SigV4 密钥，仅使用可随时轮换的 <code>SYNC_TOKEN</code>（存于本机系统密钥库）。
          </p>

          <label className="pref-stack" style={{ gap: 4 }}>
            <small>Worker 访问地址</small>
            <input
              type="url"
              className="ub-input"
              data-testid="sync-r2-url"
              placeholder="例如 https://unbound-sync.your-name.workers.dev"
              value={r2UrlInput}
              onChange={(e) => setR2UrlInput(e.target.value)}
            />
          </label>

          <label className="pref-stack" style={{ gap: 4 }}>
            <small>
              {hasStoredR2Token && sameSavedR2Origin ? 'SYNC_TOKEN（留空保留原令牌）' : 'SYNC_TOKEN（Bearer 访问密钥）'}
            </small>
            <input
              type="password"
              className="ub-input"
              data-testid="sync-r2-token"
              placeholder={hasStoredR2Token && sameSavedR2Origin ? '已安全保存于密钥库' : '填写 Worker Secret SYNC_TOKEN'}
              value={r2TokenInput}
              onChange={(e) => setR2TokenInput(e.target.value)}
            />
          </label>

          {r2NeedsCleartext && (
            <label
              className="pref-check"
              style={{ display: 'flex', alignItems: 'flex-start', gap: 8, lineHeight: 1.45 }}
            >
              <input
                type="checkbox"
                data-testid="sync-r2-cleartext"
                style={{ marginTop: 3, flexShrink: 0 }}
                checked={r2CleartextOk}
                onChange={(e) => setR2CleartextOk(e.target.checked)}
              />
              <span>确认通过明文 HTTP 连接该测试 Worker 地址（仅限本地联调）</span>
            </label>
          )}

          <div className="pref-exports">
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-save-r2"
              disabled={busy}
              onClick={() => void saveR2ConfigFromForm()}
            >
              保存配置
            </button>
            <button
              type="button"
              className="ub-btn"
              data-testid="btn-sync-test-r2"
              disabled={busy}
              onClick={() => void handleTestR2()}
            >
              测试连接
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-sync-now-r2"
              disabled={busy}
              onClick={() => void handleSyncNow('r2')}
            >
              {busy || snap.phase === 'syncing' ? '同步中…' : '立即同步'}
            </button>
          </div>

          <details>
            <summary>5 分钟免费部署 Worker 指引</summary>
            <div className="pref-stack" style={{ marginTop: 8, gap: 6 }}>
              <small>1. 在 Cloudflare 控制台新建私有 R2 存储桶（如 <code>unbound-sync</code>）。</small>
              <small>2. 新建 Worker，粘贴项目目录 <code>sync-workers/cloudflare-r2/worker.js</code> 全部内容并部署。</small>
              <small>3. 在 Worker Settings → Bindings 添加 R2 绑定，变量名填 <code>UNBOUND_BUCKET</code>。</small>
              <small>4. 在 Variables and Secrets 添加 Secret，变量名填 <code>SYNC_TOKEN</code>（32 位以上随机字符串）。</small>
              <small>5. 回到此处填入 Worker 地址与令牌，建议同时开启下方端到端加密（E2EE）。</small>
            </div>
          </details>
        </div>
      )}

      <section className="pref-stack" data-testid="sync-e2ee-section">
            <div className="pref-split">
              <div>
                <strong>可选端到端加密（E2EE · AES-256-GCM）</strong>
                <p className="ub-muted" style={{ margin: 0 }}>
                  开启后远端仅存放分片密文与盲化去重哈希；忘记口令需使用恢复密钥。
                </p>
              </div>
              {e2eeEnabled && unlocked && (
                <button
                  type="button"
                  className="ub-btn"
                  data-testid="btn-sync-lock-e2ee"
                  onClick={() => {
                    controller.lockE2ee();
                    setUnlocked(false);
                    setNotice('已锁定内存中的加密会话。');
                  }}
                >
                  立即锁定
                </button>
              )}
            </div>

            {!unlocked && (
              <div className="pref-stack" style={{ gap: 8 }}>
                <div className="pref-exports">
                  <input
                    type="password"
                    className="ub-input"
                    data-testid="sync-e2ee-pass"
                    placeholder={e2eeEnabled ? '输入同步口令解锁' : '设置新同步口令（≥4 字符）'}
                    value={e2eePass}
                    onChange={(e) => setE2eePass(e.target.value)}
                  />
                  {!e2eeEnabled && (
                    <input
                      type="password"
                      className="ub-input"
                      data-testid="sync-e2ee-confirm"
                      placeholder="再次确认口令"
                      value={e2eeConfirm}
                      onChange={(e) => setE2eeConfirm(e.target.value)}
                    />
                  )}
                </div>
                <div className="pref-exports">
                  {e2eeEnabled || snap.phase === 'locked' ? (
                    <button
                      type="button"
                      className="ub-btn ub-btn-primary"
                      data-testid="btn-sync-unlock-e2ee"
                      disabled={busy}
                      onClick={() => void handleUnlockPassphrase()}
                    >
                      口令解锁
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ub-btn"
                      data-testid="btn-sync-enable-e2ee"
                      disabled={busy}
                      onClick={() => void handleEnableE2ee()}
                    >
                      开启并生成恢复密钥
                    </button>
                  )}
                </div>
                {(e2eeEnabled || snap.phase === 'locked') && (
                  <div className="pref-exports">
                    <input
                      type="text"
                      className="ub-input"
                      data-testid="sync-e2ee-recovery-input"
                      placeholder="或输入恢复密钥解锁（XXXX-XXXX-...）"
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="ub-btn"
                      data-testid="btn-sync-unlock-recovery"
                      disabled={busy}
                      onClick={() => void handleUnlockRecovery()}
                    >
                      恢复密钥解锁
                    </button>
                  </div>
                )}
              </div>
            )}

            {generatedRecovery && (
              <div className="pref-note pref-stack" data-testid="sync-recovery-key-box">
                <small>请立即保存你的恢复密钥（仅展示一次）：</small>
                <code className="ub-mono" style={{ wordBreak: 'break-all' }}>{generatedRecovery}</code>
                <CopyButton
                  testId="btn-copy-recovery-key"
                  label="复制恢复密钥"
                  value={async () => generatedRecovery}
                />
              </div>
            )}
          </section>

          <details>
            <summary>自动同步与范围偏好</summary>
            <div className="pref-stack" style={{ marginTop: 8, gap: 10 }}>
              <FolioSwitch
                label="启动/切回前台与修改后自动防抖同步"
                checked={activeAutoSync}
                onChange={(v) => void updateAutoSync(v)}
              />
              <FolioSwitch
                label="同步书库与阅读进度"
                checked={activeScope.includeBooks}
                onChange={(v) => void updateScope({ includeBooks: v })}
              />
              <FolioSwitch
                label="同步剧场未发送草稿"
                checked={activeScope.includeDrafts}
                onChange={(v) => void updateScope({ includeDrafts: v })}
              />
              <FolioSwitch
                label="同步非敏感模型路线（绝不同步 API Key）"
                checked={activeScope.includeModelProfiles}
                onChange={(v) => void updateScope({ includeModelProfiles: v })}
              />
              <FolioSwitch
                label="同步 AI 拆书缓存"
                checked={activeScope.includeDeconstructionCache}
                onChange={(v) => void updateScope({ includeDeconstructionCache: v })}
              />
              <FolioSwitch
                label="大文件（EPUB/字体/原图）自动全量拉取"
                checked={activeScope.eagerFetchLargeAssets}
                onChange={(v) => void updateScope({ eagerFetchLargeAssets: v })}
              />
            </div>
          </details>

      {(notice || errorMsg || snap.lastError) && (
        <p
          role="status"
          className={errorMsg || snap.lastError ? 'pref-error' : 'pref-note'}
          data-testid="sync-status-banner"
        >
          {errorMsg || snap.lastError || notice}
        </p>
      )}

      {snap.activeConflicts.length > 0 && (
        <div className="pref-note pref-stack" data-testid="sync-conflict-list">
          <strong>已自动分叉保留 {snap.activeConflicts.length} 个剧场冲突分支</strong>
          {snap.activeConflicts.map((c) => (
            <small key={c.forkedId}>
              • {c.title}：{c.reason}
            </small>
          ))}
          <button
            type="button"
            className="ub-btn"
            onClick={() => controller.scheduler.clearConflicts()}
          >
            知道了
          </button>
        </div>
      )}
    </section>
  );
}
