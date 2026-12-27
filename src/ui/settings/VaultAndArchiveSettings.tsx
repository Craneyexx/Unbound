/**
 * VaultAndArchiveSettings (Stage 6E) — Module 3: "密钥保险箱与开放归档".
 *
 * Combines Local Secret Vault status (Android KeyStore / iOS Keychain / dev isolated store)
 * + 1-tap shortcut into Tavern Workshop's Astral Compass (Model Routes & API Keys)
 * + Open JSON / Portable ZIP Archive Export & Import + YueJing interoperability.
 */

import type { SecretVaultInfo } from '@core/ports/index.js';
import type { SyncSessionController } from '@core/sync/index.js';
import type { WorkbenchArtifactId } from '@core/tavern/workbench3dLogic.js';
import { YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { OpenArchive } from './OpenArchive.js';
import { Ink } from './SettingsTools.js';
import { SyncSettingsPanel } from './SyncSettingsPanel.js';
import type { SettingsViewProps } from './SettingsView.js';

function describeVaultBackend(kind?: SecretVaultInfo['backendKind']): string {
  switch (kind) {
    case 'ios-keychain':
      return 'iOS Keychain';
    case 'android-keystore':
      return 'Android KeyStore';
    case 'windows-credential-manager':
      return 'Windows 凭据库';
    case 'web-dev-isolated':
      return '开发态隔离库';
    default:
      return '本机安全密钥库';
  }
}

export function VaultAndArchiveSettings(
  props: SettingsViewProps & {
    vaultInfo?: SecretVaultInfo;
    syncController?: SyncSessionController;
    onOpenWorkshop?: (artifact: WorkbenchArtifactId, subTab?: string) => void;
  },
) {
  const { vaultInfo, syncController, profiles, onOpenWorkshop, onWorkspaceReload, onProfilesChanged, onBooksReload } = props;
  const chatCount = profiles.filter((p) => (p.purpose ?? 'chat') === 'chat').length;
  const imageCount = profiles.filter((p) => p.purpose === 'image').length;
  const embedCount = profiles.filter((p) => p.purpose === 'embedding').length;

  return (
    <div className="pref-groups" data-testid="vault-archive-section">
      <section className="pref-card pref-stack pref-vault-card" data-testid="vault-status-card">
        <div className="pref-vault-head">
          <YueSealBadge tone="gilt" size={38} selected>
            <Ink name="lock" size={18} />
          </YueSealBadge>
          <div className="pref-vault-copy">
            <h3>本机密钥保险箱</h3>
            <small>
              {describeVaultBackend(vaultInfo?.backendKind)}
              {vaultInfo?.hardwareBacked ? ' · 硬件加密' : ' · 本机隔离'}
            </small>
          </div>
          <span className="pref-vault-pill">永不明文导出</span>
        </div>

        <p className="ub-muted" style={{ margin: 0 }}>
          全部 API 密钥仅存于设备系统密钥库，绝不写入浏览器缓存或开放归档包。修改模型端点地址时不会静默带走旧密钥。
        </p>

        <div className="pref-metric-grid">
          <div className="pref-metric-cell">
            <strong>{chatCount}</strong>
            <small>文字对话路线</small>
          </div>
          <div className="pref-metric-cell">
            <strong>{imageCount}</strong>
            <small>生图导演路线</small>
          </div>
          <div className="pref-metric-cell">
            <strong>{embedCount}</strong>
            <small>向量检索路线</small>
          </div>
        </div>

        {onOpenWorkshop && (
          <div className="pref-vault-actions">
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-vault-open-compass"
              onClick={() => {
                tactile.select();
                onOpenWorkshop('compass', 'routes');
              }}
            >
              <Ink name="compass" size={16} />
              前往工坊 · 管理模型与密钥
            </button>
          </div>
        )}
      </section>

      <SyncSettingsPanel
        controller={syncController}
        onSyncPulled={async () => {
          await Promise.all([
            onWorkspaceReload(),
            onProfilesChanged(),
            onBooksReload ? onBooksReload() : Promise.resolve(),
          ]);
        }}
      />

      <OpenArchive {...props} />
    </div>
  );
}
